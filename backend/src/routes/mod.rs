pub mod meta;
pub mod posts;
pub mod threads;

use axum::extract::DefaultBodyLimit;
use axum::http::{Request, Response};
use axum::middleware;
use axum::routing::{get, post};
use axum::Router;
use std::sync::Arc;
use std::time::Duration;
use tower_http::trace::TraceLayer;

use crate::config::Config;
use crate::error::{AppError, AppResult};
use crate::security;
use crate::state::AppState;
use crate::ws;

/// Los ids de ruta deben ser enteros positivos. Cualquier otra cosa es un 404
/// con el sobre de error del contrato, nunca un 400 en texto plano de Axum.
pub fn parse_id(raw: &str) -> AppResult<u32> {
    raw.parse::<u32>()
        .ok()
        .filter(|id| *id > 0)
        .ok_or(AppError::NotFound)
}

/// Rutas de la API v1. Todas cuelgan de `/api/v1`, que es lo único que el
/// proxy reenvía al backend.
pub fn api_router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/healthz", get(meta::healthz))
        .route("/readyz", get(meta::readyz))
        .route("/threads", get(threads::list_threads).post(threads::create_thread))
        .route("/threads/{id}", get(threads::get_thread))
        .route("/threads/{id}/posts", post(posts::create_reply))
        .route("/posts/{id}", get(posts::get_post))
        .route("/rooms", get(meta::rooms))
        .route("/stats", get(meta::stats))
        .route("/ws", get(ws::ws_handler))
}

/// Router completo con límites de cuerpo, cabeceras de seguridad y trazas
/// mínimas (método, clase de ruta, estado y latencia; nunca IP ni User-Agent).
pub fn router(state: Arc<AppState>, config: &Config) -> Router {
    let api = api_router().with_state(state);

    let trace = TraceLayer::new_for_http()
        .make_span_with(|request: &Request<_>| {
            // Clase de ruta, no la ruta real: los ids no entran en los logs.
            let class = security::route_class(request.uri().path());
            tracing::info_span!("http", method = %request.method(), route = class)
        })
        .on_response(|response: &Response<_>, latency: Duration, _span: &tracing::Span| {
            tracing::info!(
                status = response.status().as_u16(),
                latency_ms = latency.as_millis() as u64,
                "request"
            );
        });

    Router::new()
        .nest("/api/v1", api)
        .layer(DefaultBodyLimit::max(config.max_body_bytes))
        .layer(middleware::from_fn(security::security_headers))
        .layer(trace)
}
