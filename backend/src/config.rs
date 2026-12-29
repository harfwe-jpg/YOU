use std::time::Duration;

/// Configuración del proceso. Se carga de entorno; los valores por defecto son
/// los de la demo y no contienen secretos.
#[derive(Debug, Clone)]
pub struct Config {
    pub bind_addr: String,
    pub repo: RepoKind,
    pub redis_url: String,
    pub purge_interval: Duration,
    pub rate_max: usize,
    pub rate_window: Duration,
    pub cooldown: Duration,
    pub max_body_bytes: usize,
    pub log_json: bool,
    /// Sal efímera para el hash de la clave de rate limit. Se rota al reiniciar.
    pub rate_hash_salt: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RepoKind {
    Memory,
    Redis,
}

impl Config {
    pub fn from_env() -> Self {
        fn var(name: &str) -> Option<String> {
            std::env::var(name).ok().filter(|value| !value.trim().is_empty())
        }
        let repo = match var("YOU_REPO").unwrap_or_else(|| "memory".into()).as_str() {
            "redis" => RepoKind::Redis,
            _ => RepoKind::Memory,
        };
        let rate_max = var("YOU_RATE_MAX")
            .and_then(|value| value.parse().ok())
            .unwrap_or(6);
        let rate_window_secs = var("YOU_RATE_WINDOW_SECS")
            .and_then(|value| value.parse().ok())
            .unwrap_or(60u64);
        let salt = var("YOU_RATE_SALT").unwrap_or_else(random_salt);

        Self {
            bind_addr: var("YOU_BIND").unwrap_or_else(|| "0.0.0.0:8080".into()),
            repo,
            redis_url: var("REDIS_URL").unwrap_or_else(|| "redis://redis:6379/0".into()),
            purge_interval: Duration::from_secs(
                var("YOU_PURGE_SECS").and_then(|v| v.parse().ok()).unwrap_or(30),
            ),
            rate_max,
            rate_window: Duration::from_secs(rate_window_secs),
            cooldown: Duration::from_secs(5),
            max_body_bytes: var("YOU_MAX_BODY")
                .and_then(|v| v.parse().ok())
                .unwrap_or(16 * 1024),
            log_json: var("YOU_LOG_JSON").map(|v| v == "1").unwrap_or(false),
            rate_hash_salt: salt,
        }
    }

    /// Configuración determinista para pruebas (unitarias e integración).
    pub fn for_tests() -> Self {
        Self {
            bind_addr: "127.0.0.1:0".into(),
            repo: RepoKind::Memory,
            redis_url: String::new(),
            purge_interval: Duration::from_millis(50),
            rate_max: 6,
            rate_window: Duration::from_secs(60),
            cooldown: Duration::from_millis(0),
            max_body_bytes: 16 * 1024,
            log_json: false,
            rate_hash_salt: "tests".into(),
        }
    }
}

/// Sal aleatoria (32 hex) que solo vive en la memoria del proceso.
pub fn random_salt() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}
