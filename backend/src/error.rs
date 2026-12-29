use crate::models::ApiErrorBody;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use std::collections::BTreeMap;

/// Errores de dominio. `NotFound` y `Expired` son estados de primera clase:
/// la diferencia entre 404 y 410 es la única memoria que conserva el sistema.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("validación: {0:?}")]
    Validation(BTreeMap<String, String>),
    #[error("no encontrado")]
    NotFound,
    #[error("expirado")]
    Expired,
    #[error("demasiadas peticiones")]
    RateLimited,
    #[error("carga demasiado grande")]
    PayloadTooLarge,
    #[error("repositorio no disponible")]
    Unavailable,
}

impl AppError {
    pub fn validation(field: &str, message: &str) -> Self {
        let mut fields = BTreeMap::new();
        fields.insert(field.to_string(), message.to_string());
        Self::Validation(fields)
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::NotFound => "NOT_FOUND",
            Self::Expired => "EXPIRED",
            Self::RateLimited => "RATE_LIMITED",
            Self::PayloadTooLarge => "PAYLOAD_TOO_LARGE",
            Self::Unavailable => "INTERNAL_ERROR",
        }
    }

    pub fn status(&self) -> StatusCode {
        match self {
            Self::Validation(_) => StatusCode::UNPROCESSABLE_ENTITY,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Expired => StatusCode::GONE,
            Self::RateLimited => StatusCode::TOO_MANY_REQUESTS,
            Self::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = self.status();
        let body = match &self {
            Self::Validation(fields) => {
                let first = fields.values().next().cloned().unwrap_or_default();
                ApiErrorBody::with_fields("VALIDATION_ERROR", first, fields.clone())
            }
            Self::NotFound => ApiErrorBody::new("NOT_FOUND", "Eso no existe."),
            Self::Expired => {
                ApiErrorBody::new("EXPIRED", "Esto existió. El TTL de 24 h se cumplió y se purgó.")
            }
            Self::RateLimited => {
                ApiErrorBody::new("RATE_LIMITED", "Demasiadas voces seguidas. Espera un poco.")
            }
            Self::PayloadTooLarge => {
                ApiErrorBody::new("PAYLOAD_TOO_LARGE", "La petición no cabe en este tablero.")
            }
            Self::Unavailable => {
                ApiErrorBody::new("INTERNAL_ERROR", "El almacén efímero no responde.")
            }
        };

        let mut response = (status, Json(body)).into_response();
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        if matches!(self, Self::RateLimited) {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from_static("30"));
        }
        response
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_codes_are_the_contract() {
        assert_eq!(AppError::NotFound.status(), StatusCode::NOT_FOUND);
        assert_eq!(AppError::Expired.status(), StatusCode::GONE);
        assert_eq!(AppError::validation("title", "x").status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(AppError::RateLimited.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(AppError::PayloadTooLarge.status(), StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(AppError::Unavailable.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[test]
    fn error_codes_are_stable_strings() {
        assert_eq!(AppError::Expired.code(), "EXPIRED");
        assert_eq!(AppError::NotFound.code(), "NOT_FOUND");
        assert_eq!(AppError::validation("body", "x").code(), "VALIDATION_ERROR");
    }
}
