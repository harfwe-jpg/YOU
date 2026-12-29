//! TTL: la única regla que no admite excepciones.

use std::time::{SystemTime, UNIX_EPOCH};

/// 24 horas, en segundos. Es el valor que se pasa a `SETEX`/`EXPIRE` en Redis.
pub const TTL_SECONDS: i64 = 86_400;

pub fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0)
}

/// Marca de expiración de algo que nace en `created_at`.
pub fn expiry_for(created_at: i64) -> i64 {
    created_at + TTL_SECONDS
}

/// Segundos restantes; nunca negativo.
pub fn remaining(expires_at: i64, now: i64) -> i64 {
    (expires_at - now).clamp(0, TTL_SECONDS)
}

pub fn is_expired(expires_at: i64, now: i64) -> bool {
    expires_at <= now
}

/// Fase TTL: 0 = queda más de 1 h, 1 = aviso (< 1 h), 2 = crítico (<= 10 min), 3 = agotado.
/// Debe coincidir con `ttl_phase` del crate WASM y con `src/lib/format.ts`.
pub fn phase(remaining_secs: i64) -> u8 {
    if remaining_secs <= 0 {
        3
    } else if remaining_secs <= 600 {
        2
    } else if remaining_secs <= 3_600 {
        1
    } else {
        0
    }
}

/// Un post nunca puede sobrevivir a su hilo.
pub fn clamp_to_parent(expires_at: i64, parent_expires_at: i64) -> i64 {
    expires_at.min(parent_expires_at)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ttl_is_exactly_24_hours() {
        assert_eq!(TTL_SECONDS, 24 * 60 * 60);
        assert_eq!(expiry_for(1_000), 87_400);
    }

    #[test]
    fn remaining_never_goes_negative() {
        assert_eq!(remaining(100, 50), 50);
        assert_eq!(remaining(40, 50), 0);
        assert_eq!(remaining(i64::MAX, 0), TTL_SECONDS);
    }

    #[test]
    fn phase_thresholds_match_wasm_and_ts() {
        assert_eq!(phase(3_601), 0);
        assert_eq!(phase(3_600), 1);
        assert_eq!(phase(601), 1);
        assert_eq!(phase(600), 2);
        assert_eq!(phase(1), 2);
        assert_eq!(phase(0), 3);
        assert_eq!(phase(-5), 3);
    }

    #[test]
    fn posts_die_with_their_thread() {
        assert_eq!(clamp_to_parent(2_000, 1_500), 1_500);
        assert_eq!(clamp_to_parent(1_500, 2_000), 1_500);
    }

    #[test]
    fn expiry_is_strictly_greater_than_now() {
        assert!(is_expired(100, 100));
        assert!(!is_expired(101, 100));
    }
}
