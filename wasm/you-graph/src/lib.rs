//! Motor de ¿you? para el navegador.
//!
//! Sin wasm-bindgen ni dependencias: ABI C mínima para que el bundle pueda
//! instanciar el módulo con `WebAssembly.instantiate(bytes, {})` y llamar a
//! las funciones directamente.
//!
//! Responsabilidades:
//! - Grafo de citas `>>N` (extracción y grados).
//! - Ranking por actividad y tensión.
//! - Contadores/estado TTL.
//!
//! Las fórmulas son las mismas que `src/engine/engine.ts` y
//! `backend/src/ranking.rs`. Si se cambia una, hay que cambiar las tres.

use std::alloc::{alloc as raw_alloc, dealloc as raw_dealloc, Layout};
use std::slice;

/// TTL no negociable: 24 h.
pub const TTL_SECONDS: f64 = 86_400.0;

// ---------------------------------------------------------------------------
// Memoria para arrays que JS necesita pasar por puntero.
// ---------------------------------------------------------------------------

/// Reserva `bytes` alineados a 8. JS debe llamar a `dealloc` con el mismo tamaño.
#[no_mangle]
pub extern "C" fn alloc(bytes: usize) -> *mut u8 {
    let size = bytes.max(8);
    match Layout::from_size_align(size, 8) {
        Ok(layout) => unsafe { raw_alloc(layout) },
        Err(_) => std::ptr::null_mut(),
    }
}

/// Libera un bloque reservado con `alloc`.
///
/// # Safety
/// `ptr` debe proceder de `alloc(bytes)` y no haberse liberado antes.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, bytes: usize) {
    if ptr.is_null() {
        return;
    }
    let size = bytes.max(8);
    if let Ok(layout) = Layout::from_size_align(size, 8) {
        raw_dealloc(ptr, layout);
    }
}

// ---------------------------------------------------------------------------
// TTL
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn ttl_seconds() -> f64 {
    TTL_SECONDS
}

/// Segundos restantes; nunca negativo.
#[no_mangle]
pub extern "C" fn ttl_remaining(expires_at: f64, now: f64) -> f64 {
    (expires_at - now).max(0.0).min(TTL_SECONDS)
}

/// 0 = queda más de 1 h, 1 = aviso (< 1 h), 2 = crítico (<= 10 min), 3 = agotado.
#[no_mangle]
pub extern "C" fn ttl_phase(remaining_secs: f64) -> u32 {
    if remaining_secs <= 0.0 {
        3
    } else if remaining_secs <= 600.0 {
        2
    } else if remaining_secs <= 3600.0 {
        1
    } else {
        0
    }
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

/// Tensión 0..100. Prioriza conversación reciente, respuestas y citas,
/// con una decadencia suave por antigüedad y un empujón Near-Death.
#[no_mangle]
pub extern "C" fn thread_tension(
    replies: u32,
    recent_replies: u32,
    citations: u32,
    age_secs: f64,
    expires_in_secs: f64,
) -> f32 {
    let age_hours = age_secs.max(0.0) / 3600.0;
    let base = (f64::from(recent_replies) * 3.0
        + f64::from(replies) * 1.1
        + f64::from(citations) * 1.6)
        * 2.2;
    let decay = 1.0 / (1.0 + age_hours * 0.12);
    let urgency = if expires_in_secs < 3600.0 {
        (1.0 - expires_in_secs.max(0.0) / 3600.0) * 6.0
    } else {
        0.0
    };
    (base * decay + urgency).clamp(0.0, 100.0) as f32
}

/// Puntuación de actividad: respuestas ponderadas por lo reciente del último
/// movimiento. Sirve para ordenar el feed por «Actividad».
#[no_mangle]
pub extern "C" fn activity_score(replies: u32, last_activity_secs_ago: f64) -> f32 {
    let score = (f64::from(replies) * 2.0 + 4.0) / (1.0 + last_activity_secs_ago.max(0.0) / 3600.0);
    score as f32
}

/// Ordena índices 0..len por score descendente. Escribe `len` posiciones.
///
/// # Safety
/// `scores` debe apuntar a `len` f32 y `out` a `len` u32 válidos.
#[no_mangle]
pub unsafe extern "C" fn rank_desc(scores: *const f32, len: usize, out: *mut u32) -> usize {
    if scores.is_null() || out.is_null() || len == 0 {
        return 0;
    }
    let scores = slice::from_raw_parts(scores, len);
    let out = slice::from_raw_parts_mut(out, len);
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = i as u32;
    }
    // Inserción: n es pequeño (número de hilos activos por sala).
    for i in 1..len {
        let mut j = i;
        while j > 0 && scores[out[j - 1] as usize] < scores[out[j] as usize] {
            out.swap(j - 1, j);
            j -= 1;
        }
    }
    len
}

// ---------------------------------------------------------------------------
// Grafo de citas
// ---------------------------------------------------------------------------

/// Grados de un grafo dirigido.
/// `edges` son pares (from_index, to_index) sobre 0..node_count.
/// `out` recibe `2 * node_count` u32: primero grados de salida, luego de entrada.
/// Devuelve el número de aristas válidas procesadas.
///
/// # Safety
/// `edges` debe apuntar a `edge_count * 2` u32 y `out` a `node_count * 2` u32.
#[no_mangle]
pub unsafe extern "C" fn citation_degrees(
    edges: *const u32,
    edge_count: usize,
    node_count: usize,
    out: *mut u32,
) -> u32 {
    if edges.is_null() || out.is_null() || node_count == 0 {
        return 0;
    }
    let edges = slice::from_raw_parts(edges, edge_count.saturating_mul(2));
    let out = slice::from_raw_parts_mut(out, node_count.saturating_mul(2));
    for slot in out.iter_mut() {
        *slot = 0;
    }
    let mut processed = 0u32;
    for edge in edges.chunks_exact(2) {
        let from = edge[0] as usize;
        let to = edge[1] as usize;
        if from < node_count && to < node_count {
            out[from] = out[from].saturating_add(1);
            out[node_count + to] = out[node_count + to].saturating_add(1);
            processed = processed.saturating_add(1);
        }
    }
    processed
}

/// Extrae ids de referencias `>>N` de un texto UTF-8.
/// Acepta de 1 a 9 dígitos; devuelve ids únicos en orden de aparición.
/// Escribe como máximo `out_cap` u32 y devuelve cuántos ha escrito.
///
/// # Safety
/// `text` debe apuntar a `text_len` bytes y `out` a `out_cap` u32.
#[no_mangle]
pub unsafe extern "C" fn extract_citations(
    text: *const u8,
    text_len: usize,
    out: *mut u32,
    out_cap: usize,
) -> u32 {
    if text.is_null() || out.is_null() || out_cap == 0 {
        return 0;
    }
    let bytes = slice::from_raw_parts(text, text_len);
    let out = slice::from_raw_parts_mut(out, out_cap);
    let mut count = 0usize;
    let mut i = 0usize;

    while i + 2 < bytes.len() && count < out_cap {
        if bytes[i] == b'>' && bytes[i + 1] == b'>' && bytes[i + 2].is_ascii_digit() {
            let mut j = i + 2;
            let mut value = 0u32;
            let mut digits = 0u32;
            while j < bytes.len() && bytes[j].is_ascii_digit() && digits < 9 {
                value = value.saturating_mul(10).saturating_add(u32::from(bytes[j] - b'0'));
                j += 1;
                digits += 1;
            }
            if digits > 0 {
                let mut seen = false;
                for existing in out.iter().take(count) {
                    if *existing == value {
                        seen = true;
                        break;
                    }
                }
                if !seen {
                    out[count] = value;
                    count += 1;
                }
            }
            i = j;
        } else {
            i += 1;
        }
    }
    count as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ttl_window_is_24_hours() {
        assert_eq!(ttl_remaining(100.0 + TTL_SECONDS, 100.0), TTL_SECONDS);
        assert_eq!(ttl_remaining(50.0, 100.0), 0.0);
    }

    #[test]
    fn ttl_phase_thresholds() {
        assert_eq!(ttl_phase(3601.0), 0);
        assert_eq!(ttl_phase(3600.0), 1);
        assert_eq!(ttl_phase(601.0), 1);
        assert_eq!(ttl_phase(600.0), 2);
        assert_eq!(ttl_phase(1.0), 2);
        assert_eq!(ttl_phase(0.0), 3);
    }

    #[test]
    fn tension_is_bounded() {
        let calm = thread_tension(0, 0, 0, 0.0, 86_400.0);
        let busy = thread_tension(400, 100, 300, 60.0, 10.0);
        assert!(calm >= 0.0 && calm < 1.0);
        assert!(busy <= 100.0 && busy > 50.0);
    }

    #[test]
    fn extraction_dedupes_and_ignores_overflow() {
        let text = b">>12 y >>12, luego >>3456789012 y >>7";
        let mut out = [0u32; 8];
        let n = unsafe { extract_citations(text.as_ptr(), text.len(), out.as_mut_ptr(), out.len()) };
        assert_eq!(&out[..n as usize], &[12, 345_678_901, 7]);
    }

    #[test]
    fn degrees_count_both_sides() {
        let edges = [0u32, 1, 0, 2, 2, 0, 9, 9];
        let mut out = [0u32; 6];
        let processed = unsafe { citation_degrees(edges.as_ptr(), 4, 3, out.as_mut_ptr()) };
        assert_eq!(processed, 3);
        assert_eq!(&out[..3], &[2, 0, 1]); // salida
        assert_eq!(&out[3..], &[1, 1, 1]); // entrada
    }
}
