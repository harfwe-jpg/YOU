//! Ranking por actividad y tensión.
//!
//! Las fórmulas están duplicadas a propósito en `wasm/you-graph/src/lib.rs`
//! (navegador) y `src/engine/engine.ts` (respaldo TS). Cambiar una es cambiar
//! las tres; el test `ranking_matches_wasm_formula` fija los valores.

use crate::models::{SortMode, Thread};
use crate::ttl;

/// Tensión 0..100: conversación reciente, respuestas y citas, con decaimiento
/// suave por antigüedad y un empujón «near-death» en la última hora.
pub fn thread_tension(
    replies: u32,
    recent_replies: u32,
    citations: u32,
    age_secs: i64,
    expires_in_secs: i64,
) -> f64 {
    let age_hours = age_secs.max(0) as f64 / 3600.0;
    let base = (recent_replies as f64 * 3.0 + replies as f64 * 1.1 + citations as f64 * 1.6) * 2.2;
    let decay = 1.0 / (1.0 + age_hours * 0.12);
    let urgency = if expires_in_secs < 3_600 {
        (1.0 - expires_in_secs.max(0) as f64 / 3600.0) * 6.0
    } else {
        0.0
    };
    (base * decay + urgency).clamp(0.0, 100.0)
}

/// Actividad: respuestas ponderadas por lo reciente del último movimiento.
pub fn activity_score(replies: u32, last_activity_secs_ago: i64) -> f64 {
    (replies as f64 * 2.0 + 4.0) / (1.0 + last_activity_secs_ago.max(0) as f64 / 3600.0)
}

pub fn tension_for_thread(thread: &Thread, now: i64) -> f64 {
    let recent_replies = thread
        .posts
        .iter()
        .filter(|post| !post.is_op && post.created_at >= now - 3_600)
        .count() as u32;
    let age_secs = (now - thread.created_at).max(0);
    let expires_in = ttl::remaining(thread.expires_at, now);
    thread_tension(
        thread.reply_count,
        recent_replies,
        thread.citations_count,
        age_secs,
        expires_in,
    )
}

pub fn activity_for_thread(thread: &Thread, now: i64) -> f64 {
    activity_score(thread.reply_count, (now - thread.last_activity_at).max(0))
}

/// Ordena in-place. Empates: el id más bajo primero (determinista y estable
/// entre el backend, el WASM y el respaldo TS).
pub fn sort_threads(threads: &mut [Thread], mode: SortMode, now: i64) {
    match mode {
        SortMode::Recent => threads.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        }),
        SortMode::Expiring => threads.sort_by(|a, b| {
            a.expires_at
                .cmp(&b.expires_at)
                .then_with(|| a.id.cmp(&b.id))
        }),
        SortMode::Activity => {
            // Se parte de un orden canónico por id para que los empates no
            // dependan del orden de almacenamiento (BTreeMap, ZSET o memoria).
            threads.sort_by_key(|thread| thread.id);
            let scores: Vec<f64> = threads
                .iter()
                .map(|thread| activity_for_thread(thread, now))
                .collect();
            apply_order(threads, &rank_desc(&scores));
        }
        SortMode::Tension => {
            threads.sort_by_key(|thread| thread.id);
            let scores: Vec<f64> = threads
                .iter()
                .map(|thread| tension_for_thread(thread, now))
                .collect();
            apply_order(threads, &rank_desc(&scores));
        }
    }
}

/// Índices ordenados por score descendente; en empate, índice menor primero.
pub fn rank_desc(scores: &[f64]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..scores.len()).collect();
    order.sort_by(|a, b| {
        scores[*b]
            .partial_cmp(&scores[*a])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.cmp(b))
    });
    order
}

fn apply_order(threads: &mut [Thread], order: &[usize]) {
    let snapshot: Vec<Thread> = threads.to_vec();
    for (target, source) in order.iter().enumerate() {
        if let Some(thread) = snapshot.get(*source) {
            threads[target] = thread.clone();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Post;

    fn sample_thread(id: u32, replies: u32, citations: u32, created_ago: i64, now: i64) -> Thread {
        let created_at = now - created_ago;
        let mut posts = vec![Post {
            id,
            thread_id: id,
            room: "ideas".into(),
            body: "apertura".into(),
            created_at,
            expires_at: ttl::expiry_for(created_at),
            is_op: true,
            cites: vec![],
        }];
        for index in 0..replies {
            posts.push(Post {
                id: id + 1 + index,
                thread_id: id,
                room: "ideas".into(),
                body: "respuesta".into(),
                created_at: created_at + 60 * (index as i64 + 1),
                expires_at: ttl::expiry_for(created_at),
                is_op: false,
                cites: vec![],
            });
        }
        Thread {
            id,
            room: "ideas".into(),
            title: "t".into(),
            created_at,
            expires_at: ttl::expiry_for(created_at),
            last_activity_at: posts.last().map(|post| post.created_at).unwrap_or(created_at),
            reply_count: replies,
            citations_count: citations,
            posts,
        }
    }

    #[test]
    fn ranking_matches_wasm_formula() {
        // Valores idénticos a los del crate `you-graph` (f32) con tolerancia.
        let calm = thread_tension(0, 0, 0, 0, 86_400);
        assert!((calm - 0.0).abs() < 1e-6);

        let busy = thread_tension(400, 100, 300, 60, 10);
        let expected: f64 =
            (100.0 * 3.0 + 400.0 * 1.1 + 300.0 * 1.6) * 2.2 / (1.0 + (60.0 / 3600.0) * 0.12)
            + (1.0 - 10.0 / 3600.0) * 6.0;
        assert!((busy - expected.min(100.0)).abs() < 1e-6);
        assert!(busy <= 100.0);
    }

    #[test]
    fn tension_is_bounded_and_rewards_recent_activity() {
        let quiet = thread_tension(2, 0, 0, 40_000, 46_400);
        let alive = thread_tension(2, 2, 0, 40_000, 46_400);
        assert!(alive > quiet);
        assert!((0.0..=100.0).contains(&quiet));
        assert!((0.0..=100.0).contains(&alive));
    }

    #[test]
    fn near_death_window_adds_urgency() {
        let without = thread_tension(0, 0, 0, 0, 3_601);
        let with = thread_tension(0, 0, 0, 0, 1_800);
        assert!(with > without);
    }

    #[test]
    fn activity_decays_with_time() {
        assert!(activity_score(5, 0) > activity_score(5, 3_600));
        assert!((activity_score(0, 0) - 4.0).abs() < 1e-9);
    }

    #[test]
    fn ties_break_by_lower_id_and_order_is_preserved() {
        let now = 1_000_000;
        let mut threads = vec![
            sample_thread(3, 1, 0, 100, now),
            sample_thread(2, 1, 0, 100, now),
            sample_thread(1, 1, 0, 100, now),
        ];
        sort_threads(&mut threads, SortMode::Tension, now);
        let ids: Vec<u32> = threads.iter().map(|thread| thread.id).collect();
        assert_eq!(ids, vec![1, 2, 3]);
    }

    #[test]
    fn expiring_sorts_by_deadline_and_recent_by_birth() {
        let now = 2_000_000;
        let mut threads = vec![
            sample_thread(10, 0, 0, 3_000, now),
            sample_thread(11, 0, 0, 1_000, now),
            sample_thread(12, 0, 0, 2_000, now),
        ];
        sort_threads(&mut threads, SortMode::Expiring, now);
        assert_eq!(threads.iter().map(|t| t.id).collect::<Vec<_>>(), vec![10, 12, 11]);

        sort_threads(&mut threads, SortMode::Recent, now);
        assert_eq!(threads.iter().map(|t| t.id).collect::<Vec<_>>(), vec![11, 12, 10]);
    }

    #[test]
    fn rank_desc_is_stable_for_equal_scores() {
        assert_eq!(rank_desc(&[1.0, 3.0, 3.0, 2.0]), vec![1, 2, 3, 0]);
        assert!(rank_desc(&[]).is_empty());
    }
}
