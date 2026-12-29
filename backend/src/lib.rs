//! Núcleo de ¿you?: un tablero anónimo donde todo se borra en 24 horas.
//!
//! Reglas que el código hace cumplir (no son comentarios decorativos):
//! - TTL fijo de 86 400 s con purga física; no existe endpoint de archivo.
//! - Cero identidad: ni cuentas, ni cookies, ni IP/User-Agent en logs.
//! - El contenido es texto plano; nunca se interpreta como HTML.
//! - La única diferencia entre «existió y se purgó» y «nunca existió» es un
//!   contador de secuencia sin contenido.

pub mod config;
pub mod error;
pub mod models;
pub mod ranking;
pub mod rate_limit;
pub mod repo;
pub mod routes;
pub mod sanitize;
pub mod security;
pub mod state;
pub mod ttl;
pub mod workers;
pub mod ws;

use axum::Router;
use std::sync::Arc;

/// Construye la aplicación completa (API + WebSocket) lista para servir o testear.
pub async fn build_router(state: Arc<AppState>, config: &Config) -> Router {
    routes::router(state, config)
}

pub use config::Config;
pub use state::AppState;
