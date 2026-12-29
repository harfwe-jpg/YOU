//! Defensas HTTP: cabeceras estrictas, extracción tipada de JSON, bucket
//! anónimo para el rate limit y clasificación de rutas para los logs.

use axum::extract::rejection::JsonRejection;
use axum::extract::{ConnectInfo, FromRequest, FromRequestParts, Json, Request};
use axum::http::request::Parts;
use axum::http::{header, HeaderName, HeaderValue};
use axum::middleware::Next;
use axum::response::Response;
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};
use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::Arc;

use crate::error::AppError;
use crate::state::AppState;

/// Cabeceras de seguridad de la API. El proxy añade las de la SPA (CSP con
/// hash del módulo, HSTS, etc.); estas viajan con cada respuesta del backend
/// para que la API sea segura incluso si se expone sin proxy.
pub const API_HEADERS: [(&str, &str); 6] = [
    (
        "content-security-policy",
        "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    ),
    ("x-content-type-options", "nosniff"),
    ("referrer-policy", "no-referrer"),
    ("x-frame-options", "DENY"),
    ("cross-origin-resource-policy", "same-origin"),
    ("permissions-policy", "interest-cohort=(), browsing-topics=(), camera=(), microphone=(), geolocation=()"),
];

/// Middleware: cabeceras de seguridad + `Cache-Control: no-store`.
/// No toca el cuerpo ni lee headers del cliente: no hay nada que filtrar.
pub async fn security_headers(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    for (name, value) in API_HEADERS {
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_bytes(name.as_bytes()),
            HeaderValue::from_str(value),
        ) {
            headers.insert(name, value);
        }
    }
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// `Json<T>` con errores uniformes en el contrato (`ApiErrorBody`).
///
/// - JSON mal formado, campos desconocidos o tipos incorrectos → 422.
/// - Cuerpo por encima de `DefaultBodyLimit` → 413.
///
/// Los mensajes son genéricos a propósito: no se reenvía el detalle de serde
/// (podría reflejar fragmentos del cuerpo en la respuesta).
pub struct ApiJson<T>(pub T);

impl<S, T> FromRequest<S> for ApiJson<T>
where
    S: Send + Sync,
    T: DeserializeOwned,
{
    type Rejection = AppError;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Json::<T>::from_request(request, state).await {
            Ok(Json(value)) => Ok(ApiJson(value)),
            Err(rejection) => Err(map_rejection(rejection)),
        }
    }
}

fn map_rejection(rejection: JsonRejection) -> AppError {
    match rejection {
        JsonRejection::BytesRejection(_) => AppError::PayloadTooLarge,
        JsonRejection::MissingJsonContentType(_) => {
            AppError::validation("content_type", "Se esperaba Content-Type: application/json.")
        }
        JsonRejection::JsonSyntaxError(_) => AppError::validation("body", "JSON inválido."),
        JsonRejection::JsonDataError(_) => {
            AppError::validation("body", "Cuerpo inválido: revisa los campos enviados.")
        }
        _ => AppError::validation("body", "Cuerpo inválido."),
    }
}

/// Bucket anónimo para el rate limit: SHA-256(sal efímera ‖ IP vista por el
/// proxy ‖ IP de la conexión). Nunca se guarda la IP ni se registra el hash.
pub struct ClientBucket(pub [u8; 32]);

impl FromRequestParts<Arc<AppState>> for ClientBucket {
    type Rejection = Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let mut hasher = Sha256::new();
        hasher.update(state.rate_salt.as_bytes());

        // nginx añade la IP real al final de X-Forwarded-For. Se toma la última
        // entrada (la que fija el proxy) y nunca se confía en el resto.
        if let Some(value) = parts.headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
            if let Some(last) = value.rsplit(',').next() {
                hasher.update(last.trim().as_bytes());
            }
        }

        // Si no hay proxy (tests, ejecución directa), la IP de la conexión.
        if let Some(ConnectInfo(addr)) = parts.extensions.get::<ConnectInfo<SocketAddr>>() {
            hasher.update(addr.ip().to_string().as_bytes());
        } else {
            hasher.update(b"sin-connect-info");
        }

        let digest = hasher.finalize();
        let mut bucket = [0u8; 32];
        bucket.copy_from_slice(&digest);
        Ok(ClientBucket(bucket))
    }
}

/// Clasificación de rutas para logs: solo la plantilla, nunca ids ni query.
pub fn route_class(path: &str) -> &'static str {
    let trimmed = path.trim_end_matches('/');
    match trimmed {
        "/api/v1/threads" => "threads",
        "/api/v1/rooms" => "rooms",
        "/api/v1/stats" => "stats",
        "/api/v1/ws" => "ws",
        "/api/v1/healthz" => "healthz",
        "/api/v1/readyz" => "readyz",
        other => {
            if other.starts_with("/api/v1/threads/") && other.ends_with("/posts") {
                "thread_posts"
            } else if other.starts_with("/api/v1/threads/") {
                "thread"
            } else if other.starts_with("/api/v1/posts/") {
                "post"
            } else {
                "other"
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_headers_are_the_hardening_baseline() {
        let names: Vec<&str> = API_HEADERS.iter().map(|(name, _)| *name).collect();
        assert!(names.contains(&"content-security-policy"));
        assert!(names.contains(&"x-content-type-options"));
        assert!(names.contains(&"referrer-policy"));
        assert!(names.contains(&"x-frame-options"));
    }

    #[test]
    fn csp_forbids_everything_by_default() {
        let (_, csp) = API_HEADERS[0];
        assert!(csp.starts_with("default-src 'none'"));
        assert!(csp.contains("frame-ancestors 'none'"));
    }

    #[test]
    fn route_classes_hide_identifiers() {
        assert_eq!(route_class("/api/v1/threads/4102"), "thread");
        assert_eq!(route_class("/api/v1/threads/4102/posts"), "thread_posts");
        assert_eq!(route_class("/api/v1/posts/4102"), "post");
        assert_eq!(route_class("/api/v1/threads"), "threads");
        assert_eq!(route_class("/api/v1/threads?room=x"), "other");
    }
}
