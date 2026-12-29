use tokio::sync::broadcast;

use crate::config::Config;
use crate::models::ServerEvent;
use crate::rate_limit::RateLimiter;
use crate::repo::DynRepo;

/// Estado compartido por los handlers. No hay sesiones, ni usuarios, ni
/// almacenes por petición: solo el repositorio, el limitador y el canal de
/// eventos del WebSocket.
pub struct AppState {
    pub repo: DynRepo,
    pub limiter: RateLimiter,
    pub events: broadcast::Sender<ServerEvent>,
    /// Sal efímera (16 bytes hex) para derivar la clave del rate limit.
    pub rate_salt: String,
}

impl AppState {
    pub fn new(repo: DynRepo, config: &Config) -> Self {
        let (events, _) = broadcast::channel(256);
        Self {
            repo,
            limiter: RateLimiter::new(config.rate_max, config.rate_window, config.cooldown),
            events,
            rate_salt: config.rate_hash_salt.clone(),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ServerEvent> {
        self.events.subscribe()
    }

    /// Difunde un evento a los clientes conectados. Sin oyentes no es un error.
    pub fn publish(&self, event: ServerEvent) {
        let _ = self.events.send(event);
    }
}
