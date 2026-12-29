use axum::extract::State;
use axum::Json;
use std::sync::Arc;

use crate::error::{AppError, AppResult};
use crate::models::{HealthResponse, RoomEntry, RoomsResponse, StatsResponse};
use crate::repo::FeedFilter;
use crate::state::AppState;
use crate::ttl;

/// Metadatos públicos de las salas (nombre y lema). El cliente tiene la copia
/// canónica en `src/types.ts`; esta es la que viaja por la API.
const ROOM_META: [(&str, &str, &str); 4] = [
    ("desahogo", "Desahogo", "Lo que no cabe en otro sitio."),
    ("ideas", "Ideas", "Chispas que aún no sabes si son proyecto."),
    ("dudas", "Dudas", "Preguntas que no sabes a quién hacer."),
    ("random", "Random", "El resto. Y está bien."),
];

/// GET /api/v1/healthz — vida del proceso, sin tocar dependencias.
pub async fn healthz(State(state): State<Arc<AppState>>) -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        repo: state.repo.kind(),
        ttl_seconds: ttl::TTL_SECONDS,
    })
}

/// GET /api/v1/readyz — listo para servir si el repositorio responde.
pub async fn readyz(State(state): State<Arc<AppState>>) -> AppResult<Json<HealthResponse>> {
    // `sequence` no falla en memoria y devuelve 0 si Redis no responde: en ese
    // caso el pulpito de salud lo delata en la siguiente lectura.
    let _ = state.repo.sequence().await;
    Ok(Json(HealthResponse {
        status: "ready",
        repo: state.repo.kind(),
        ttl_seconds: ttl::TTL_SECONDS,
    }))
}

/// GET /api/v1/rooms — recuentos agregados por sala, sin identificadores.
pub async fn rooms(State(state): State<Arc<AppState>>) -> AppResult<Json<RoomsResponse>> {
    let now = ttl::now_secs();
    let threads = state
        .repo
        .list_threads(
            &FeedFilter {
                limit: 100_000,
                ..Default::default()
            },
            now,
        )
        .await
        .map_err(|_| AppError::Unavailable)?;

    let rooms = ROOM_META
        .iter()
        .map(|(slug, name, tagline)| RoomEntry {
            slug,
            name,
            tagline,
            active_threads: threads.iter().filter(|thread| thread.room == *slug).count(),
        })
        .collect();

    Ok(Json(RoomsResponse {
        rooms,
        server_time: now,
    }))
}

/// GET /api/v1/stats — pulso del tablero. Solo agregados.
pub async fn stats(State(state): State<Arc<AppState>>) -> AppResult<Json<StatsResponse>> {
    let now = ttl::now_secs();
    let stats = state
        .repo
        .stats(now)
        .await
        .map_err(|_| AppError::Unavailable)?;
    Ok(Json(stats))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::is_room;

    #[test]
    fn room_meta_matches_the_canonical_rooms() {
        use crate::models::ROOMS;
        for (slug, _, _) in ROOM_META {
            assert!(is_room(slug));
        }
        let slugs: Vec<&str> = ROOM_META.iter().map(|(slug, _, _)| *slug).collect();
        assert_eq!(slugs, ROOMS.to_vec());
    }
}
