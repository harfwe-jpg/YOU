//! Saneado de texto plano.
//!
//! No existe «escapar HTML» porque el contenido nunca llega a un parser HTML:
//! se eliminan caracteres de control y de sobreescritura bidireccional, se
//! normalizan saltos de línea y se aplican límites duros. La defensa contra
//! XSS es arquitectónica: JSON + nodos de texto en el cliente + CSP estricta.

use crate::models::is_room;
use std::collections::BTreeMap;

pub const TITLE_MAX: usize = 90;
pub const BODY_MAX: usize = 1_200;
pub const BODY_MIN: usize = 2;
pub const MAX_CITATIONS: usize = 32;

/// Caracteres de control C0/C1, espacios de ancho cero, marcas de formato
/// invisibles y overrides bidi (evitan «spoofing» visual del texto).
fn is_forbidden(ch: char) -> bool {
    matches!(
        ch as u32,
        0x0000..=0x0008
            | 0x000B
            | 0x000C
            | 0x000E..=0x001F
            | 0x007F..=0x009F
            | 0x200B..=0x200D
            | 0x2060..=0x2064
            | 0xFEFF
            | 0x202A..=0x202E
            | 0x2066..=0x2069
    )
}

fn strip_controls(value: &str) -> String {
    value.chars().filter(|ch| !is_forbidden(*ch)).collect()
}

pub fn normalize_title(raw: &str) -> String {
    let cleaned = strip_controls(&raw.replace("\r\n", " ").replace('\r', " "));
    cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .to_string()
}

pub fn normalize_body(raw: &str) -> String {
    let cleaned = strip_controls(&raw.replace("\r\n", "\n").replace('\r', "\n"));
    let mut lines: Vec<String> = cleaned
        .split('\n')
        .map(|line| line.trim_end_matches([' ', '\t']).to_string())
        .collect();

    // Colapsa tres o más saltos en dos.
    let mut collapsed: Vec<String> = Vec::with_capacity(lines.len());
    let mut blank_run = 0usize;
    for line in lines.drain(..) {
        if line.is_empty() {
            blank_run += 1;
            if blank_run > 1 {
                continue;
            }
        } else {
            blank_run = 0;
        }
        collapsed.push(line);
    }
    while collapsed.first().map(|line| line.is_empty()).unwrap_or(false) {
        collapsed.remove(0);
    }
    while collapsed.last().map(|line| line.is_empty()).unwrap_or(false) {
        collapsed.pop();
    }
    // Recorte final (incluidos espacios iniciales) para que el conteo de
    // caracteres coincida exactamente con la validación del cliente.
    collapsed.join("\n").trim().to_string()
}

pub fn char_count(value: &str) -> usize {
    value.chars().count()
}

/// Extrae los ids de `>>N`: 1..9 dígitos, sin duplicados, en orden de aparición
/// y con un máximo duro. Es la misma regla que `extract_citations` del WASM y
/// `extractCitationIds` de TypeScript.
pub fn extract_citation_ids(body: &str) -> Vec<u32> {
    let bytes = body.as_bytes();
    let mut ids: Vec<u32> = Vec::new();
    let mut index = 0usize;

    while index + 2 < bytes.len() {
        if bytes[index] == b'>' && bytes[index + 1] == b'>' && bytes[index + 2].is_ascii_digit() {
            let mut cursor = index + 2;
            let mut value: u32 = 0;
            let mut digits = 0;
            while cursor < bytes.len() && bytes[cursor].is_ascii_digit() && digits < 9 {
                value = value
                    .saturating_mul(10)
                    .saturating_add(u32::from(bytes[cursor] - b'0'));
                cursor += 1;
                digits += 1;
            }
            if digits > 0 && value > 0 && ids.len() < MAX_CITATIONS && !ids.contains(&value) {
                ids.push(value);
            }
            index = cursor;
        } else {
            index += 1;
        }
    }
    ids
}

// ---------------------------------------------------------------------------
// Validación
// ---------------------------------------------------------------------------

pub type FieldErrors = BTreeMap<String, String>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CleanThread {
    pub room: String,
    pub title: String,
    pub body: String,
    pub cites: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CleanPost {
    pub body: String,
    pub cites: Vec<u32>,
}

fn validate_body(raw: &str, fields: &mut FieldErrors) -> Option<String> {
    let body = normalize_body(raw);
    let length = char_count(&body);
    if length == 0 {
        fields.insert("body".into(), "Escribe algo antes de que se borre.".into());
        return None;
    }
    if length < BODY_MIN {
        fields.insert("body".into(), "Con una sola letra no se entiende nada.".into());
        return None;
    }
    if length > BODY_MAX {
        fields.insert(
            "body".into(),
            format!("Máximo {BODY_MAX} caracteres. Lo que sobra, no cabe."),
        );
        return None;
    }
    Some(body)
}

pub fn validate_new_thread(room: &str, title: &str, body: &str) -> Result<CleanThread, FieldErrors> {
    let mut fields = FieldErrors::new();

    let room = room.trim().to_string();
    if !is_room(&room) {
        fields.insert("room".into(), "Sala desconocida.".into());
    }

    let title = normalize_title(title);
    let title_len = char_count(&title);
    if title_len == 0 {
        fields.insert("title".into(), "Ponle un título, aunque sea uno malo.".into());
    } else if title_len > TITLE_MAX {
        fields.insert(
            "title".into(),
            format!("Máximo {TITLE_MAX} caracteres en el título."),
        );
    }

    let clean_body = validate_body(body, &mut fields);

    match clean_body {
        Some(body) if fields.is_empty() => {
            let cites = extract_citation_ids(&body);
            Ok(CleanThread {
                room,
                title,
                body,
                cites,
            })
        }
        _ => Err(fields),
    }
}

pub fn validate_reply(body: &str) -> Result<CleanPost, FieldErrors> {
    let mut fields = FieldErrors::new();
    match validate_body(body, &mut fields) {
        Some(body) if fields.is_empty() => {
            let cites = extract_citation_ids(&body);
            Ok(CleanPost { body, cites })
        }
        _ => Err(fields),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_collapses_whitespace_and_drops_controls() {
        assert_eq!(normalize_title("  hola \n  mundo\u{200B}  "), "hola mundo");
        assert_eq!(normalize_title("\t\t"), "");
    }

    #[test]
    fn title_removes_bidi_overrides() {
        let spoofed = "normal\u{202E}txt.exe";
        assert_eq!(normalize_title(spoofed), "normaltxt.exe");
    }

    #[test]
    fn body_keeps_paragraphs_but_not_a_void() {
        let raw = "uno\n\n\n\ndos   \n";
        assert_eq!(normalize_body(raw), "uno\n\ndos");
    }

    #[test]
    fn html_is_not_escaped_but_never_interpreted() {
        // Se almacena literal: la defensa es no interpretarlo jamás.
        let raw = "<script>alert(1)</script>";
        let clean = normalize_body(raw);
        assert_eq!(clean, raw);
    }

    #[test]
    fn body_limits_are_enforced_by_chars_not_bytes() {
        let long = "á".repeat(BODY_MAX + 1);
        let err = validate_reply(&long).unwrap_err();
        assert!(err.contains_key("body"));

        let ok = "á".repeat(BODY_MAX);
        let clean = validate_reply(&ok).unwrap();
        assert_eq!(char_count(&clean.body), BODY_MAX);
    }

    #[test]
    fn one_char_body_is_rejected() {
        assert!(validate_reply("x").is_err());
        assert!(validate_reply(" x ").is_err());
        assert!(validate_reply("xy").is_ok());
    }

    #[test]
    fn citations_are_deduped_ordered_and_capped() {
        let body = ">>12 y >>12, luego >>007 y >>3456789012 y >>7";
        assert_eq!(extract_citation_ids(body), vec![12, 7, 345_678_901]);
        let many: String = (1..=40).map(|id| format!(">>{id} ")).collect();
        assert_eq!(extract_citation_ids(&many).len(), MAX_CITATIONS);
    }

    #[test]
    fn unknown_room_is_rejected() {
        let err = validate_new_thread("general", "t", "cuerpo").unwrap_err();
        assert!(err.contains_key("room"));
        assert!(validate_new_thread("dudas", "t", "cuerpo").is_ok());
    }
}
