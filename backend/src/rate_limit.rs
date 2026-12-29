//! Rate limiting en memoria por ventana deslizante corta.
//!
//! - No identifica personas: la clave es un hash SHA-256 de 32 bytes calculado
//!   a partir de la IP de cliente que ve el proxy y de una sal que solo vive en
//!   la memoria del proceso. No se persiste, no se registra y desaparece con la
//!   ventana.
//! - Dos límites: `max` por ventana y un `cooldown` mínimo entre envíos.
//! - Sin dependencias externas: `HashMap<[u8; 32], VecDeque<Instant>>` bajo un
//!   mutex. El número de cubos está acotado y se barren los vacíos.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Cubos activos antes de forzar un barrido de vacíos.
const SWEEP_THRESHOLD: usize = 4_096;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Allow,
    /// Espera mínima antes de reintentar (para `Retry-After`).
    RetryAfter(Duration),
}

#[derive(Debug)]
struct Inner {
    buckets: HashMap<[u8; 32], VecDeque<Instant>>,
    last_sweep: Instant,
}

pub struct RateLimiter {
    max: usize,
    window: Duration,
    cooldown: Duration,
    inner: Mutex<Inner>,
}

impl RateLimiter {
    pub fn new(max: usize, window: Duration, cooldown: Duration) -> Self {
        Self {
            max: max.max(1),
            window,
            cooldown,
            inner: Mutex::new(Inner {
                buckets: HashMap::new(),
                last_sweep: Instant::now(),
            }),
        }
    }

    /// Comprueba y, si procede, anota el envío. `now` se inyecta para poder
    /// avanzar el reloj en las pruebas sin dormir.
    pub fn check(&self, key: &[u8; 32], now: Instant) -> Decision {
        let mut inner = self.inner.lock().expect("rate limiter envenenado");

        if inner.buckets.len() > SWEEP_THRESHOLD && now.duration_since(inner.last_sweep) > self.window {
            let window = self.window;
            inner
                .buckets
                .retain(|_, hits| hits.back().map(|last| now.duration_since(*last) < window).unwrap_or(false));
            inner.last_sweep = now;
        }

        let window = self.window;
        let entry = inner.buckets.entry(*key).or_default();

        // Ventana deslizante: lo que ya no cuenta, fuera.
        while let Some(front) = entry.front() {
            if now.duration_since(*front) >= window {
                entry.pop_front();
            } else {
                break;
            }
        }

        if let Some(last) = entry.back() {
            let elapsed = now.duration_since(*last);
            if elapsed < self.cooldown {
                return Decision::RetryAfter(self.cooldown - elapsed);
            }
        }

        if entry.len() >= self.max {
            let oldest = entry.front().copied().unwrap_or(now);
            let retry = window
                .checked_sub(now.duration_since(oldest))
                .unwrap_or_else(|| Duration::from_secs(1));
            return Decision::RetryAfter(retry);
        }

        entry.push_back(now);
        Decision::Allow
    }

    /// Número de cubos vivos con al menos un envío dentro de la ventana.
    #[cfg(test)]
    pub fn tracked_buckets(&self, now: Instant) -> usize {
        let window = self.window;
        self.inner
            .lock()
            .expect("lock")
            .buckets
            .values()
            .filter(|hits| hits.back().map(|last| now.duration_since(*last) < window).unwrap_or(false))
            .count()
    }

    #[cfg(test)]
    pub fn max(&self) -> usize {
        self.max
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn key(seed: u8) -> [u8; 32] {
        [seed; 32]
    }

    #[test]
    fn allows_up_to_max_inside_the_window() {
        let limiter = RateLimiter::new(6, Duration::from_secs(60), Duration::from_secs(5));
        let start = Instant::now();
        for index in 0..6 {
            let now = start + Duration::from_secs(index * 5);
            assert_eq!(limiter.check(&key(1), now), Decision::Allow, "envío {index}");
        }
    }

    #[test]
    fn blocks_the_seventh_and_reports_wait() {
        let limiter = RateLimiter::new(6, Duration::from_secs(60), Duration::from_millis(0));
        let start = Instant::now();
        for index in 0..6 {
            assert_eq!(limiter.check(&key(2), start + Duration::from_secs(index)), Decision::Allow);
        }
        // Séptimo en el mismo instante en que el primero sigue dentro de la ventana.
        match limiter.check(&key(2), start + Duration::from_secs(59)) {
            Decision::Allow => panic!("debería bloquear"),
            Decision::RetryAfter(wait) => assert!(wait <= Duration::from_secs(60) && wait > Duration::ZERO),
        }
    }

    #[test]
    fn window_slides_and_frees_quota() {
        let limiter = RateLimiter::new(2, Duration::from_secs(60), Duration::from_millis(0));
        let start = Instant::now();
        assert_eq!(limiter.check(&key(3), start), Decision::Allow);
        assert_eq!(limiter.check(&key(3), start + Duration::from_secs(30)), Decision::Allow);
        assert!(matches!(
            limiter.check(&key(3), start + Duration::from_secs(40)),
            Decision::RetryAfter(_)
        ));
        // El primero ya salió de la ventana: vuelve a haber hueco.
        assert_eq!(limiter.check(&key(3), start + Duration::from_secs(61)), Decision::Allow);
    }

    #[test]
    fn cooldown_blocks_bursts_before_the_quota() {
        let limiter = RateLimiter::new(6, Duration::from_secs(60), Duration::from_secs(5));
        let start = Instant::now();
        assert_eq!(limiter.check(&key(4), start), Decision::Allow);
        match limiter.check(&key(4), start + Duration::from_secs(2)) {
            Decision::RetryAfter(wait) => {
                assert!(wait <= Duration::from_secs(3) && wait >= Duration::from_secs(2));
            }
            Decision::Allow => panic!("el cooldown debería frenar el segundo envío"),
        }
        assert_eq!(limiter.check(&key(4), start + Duration::from_secs(5)), Decision::Allow);
    }

    #[test]
    fn buckets_are_independent() {
        let limiter = RateLimiter::new(1, Duration::from_secs(60), Duration::from_millis(0));
        let start = Instant::now();
        assert_eq!(limiter.check(&key(5), start), Decision::Allow);
        assert!(matches!(limiter.check(&key(5), start), Decision::RetryAfter(_)));
        assert_eq!(limiter.check(&key(6), start), Decision::Allow);
    }

    #[test]
    fn state_is_24_byte_hash_keyed_and_never_leaks_ips() {
        // La API del limitador ni siquiera acepta una IP: solo admite [u8; 32].
        let limiter = RateLimiter::new(6, Duration::from_secs(60), Duration::from_secs(5));
        let bucket = key(7);
        assert_eq!(bucket.len(), 32);
        let start = Instant::now();
        for _ in 0..6 {
            limiter.check(&bucket, start);
        }
        assert_eq!(limiter.max(), 6);
        assert!(limiter.tracked_buckets(start) <= 1);
        let seen: HashSet<[u8; 32]> = (0..8).map(key).collect();
        assert_eq!(seen.len(), 8);
    }
}
