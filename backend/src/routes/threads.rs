use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use std::sync::Arc;
use std::time::Instant;

use crate::error::{AppError, AppResult};
use crate::models::{
    is_room, FeedQuery, FeedResponse, NewThread, Post, ServerEvent, SortMode, Thread,
};
use crate::rate_limit::Decision;
use crate::repo::{FeedFilter, Lookup};
use crate::sanitize;
use crate::security::{ApiJson, ClientBucket};
use crate::state::AppState;
use crate::ttl;

pub const MAX_LIMIT: usize = 100;
pub const DEFAULT_LIMIT: usize = 30;

/// Aplica el rate limit anónimo. El retardo se traduce en 429 genérico; el
/// valor exacto de `Retry-After` no se expone para no dar pistas al abuso.
pub fn rate_gate(state: &AppState, bucket: &[u8; 32]) -> AppResult<()> {
    match state.limiter.check(bucket, Instant::now()) {
        Decision::Allow => Ok(()),
        Decision::RetryAfter(_) => Err(AppError::RateLimited),
    }
}

/// GET /api/v1/threads?room=&sort=&q=&limit=&offset=
pub async fn list_threads(
    State(state): State<Arc<AppState>>,
    query: Result<Query<FeedQuery>, QueryRejection>,
) -> AppResult<Json<FeedResponse>> {
    // `?limit=abc` no es un 400 de Axum: es un 422 con el sobre del contrato.
    let Query(query) = query
        .map_err(|_| AppError::validation("query", "Parámetros de consulta inválidos."))?;
    let now = ttl::now_secs();

    if let Some(room) = query.room.as_deref() {
        if !is_room(room) {
            return Err(AppError::validation("room", "Sala desconocida."));
        }
    }

    if let Some(sort) = query.sort.as_deref() {
        if !matches!(sort, "recent" | "activity" | "tension" | "expiring") {
            return Err(AppError::validation(
                "sort",
                "Orden no soportado: usa recent, activity, tension o expiring.",
            ));
        }
    }

    let search = query
        .q
        .as_deref()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if let Some(text) = search.as_deref() {
        if text.chars().count() > 80 {
            return Err(AppError::validation("q", "La búsqueda es demasiado larga."));
        }
    }

    let sort = SortMode::parse(query.sort.as_deref());
    let filter = FeedFilter {
        room: query.room.as_deref().map(|room| room.to_string()),
        sort,
        query: search,
        limit: query.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT),
        offset: query.offset.unwrap_or(0).min(10_000),
    };

    let items = state
        .repo
        .list_threads(&filter, now)
        .await
        .map_err(|_| AppError::Unavailable)?;

    Ok(Json(FeedResponse {
        items,
        sort: sort.as_str(),
        server_time: now,
        ttl_seconds: ttl::TTL_SECONDS,
    }))
}

/// POST /api/v1/threads
///
/// Orden de comprobaciones: validación (422) → rate limit (429) → reserva de
/// id → persistencia con TTL 86 400 s → evento WS → 201 + Location.
pub async fn create_thread(
    State(state): State<Arc<AppState>>,
    ClientBucket(bucket): ClientBucket,
    ApiJson(payload): ApiJson<NewThread>,
) -> AppResult<Response> {
    let clean = sanitize::validate_new_thread(&payload.room, &payload.title, &payload.body)
        .map_err(AppError::Validation)?;

    rate_gate(&state, &bucket)?;

    let now = ttl::now_secs();
    let id = state.repo.next_id().await;
    if id == 0 {
        return Err(AppError::Unavailable);
    }

    let expires_at = ttl::expiry_for(now);
    let cites = clean.cites;
    let op = Post {
        id,
        thread_id: id,
        room: clean.room.clone(),
        body: clean.body,
        created_at: now,
        expires_at,
        is_op: true,
        cites: cites.clone(),
    };
    let thread = Thread {
        id,
        room: clean.room,
        title: clean.title,
        created_at: now,
        expires_at,
        last_activity_at: now,
        reply_count: 0,
        citations_count: cites.len() as u32,
        posts: vec![op],
    };

    state
        .repo
        .upsert_thread(thread.clone())
        .await
        .map_err(|_| AppError::Unavailable)?;

    state.publish(ServerEvent::ThreadCreated { thread: thread.clone() });

    let mut response = (StatusCode::CREATED, Json(thread)).into_response();
    if let Ok(location) = HeaderValue::from_str(&format!("/api/v1/threads/{id}")) {
        response.headers_mut().insert(header::LOCATION, location);
    }
    Ok(response)
}

/// GET /api/v1/threads/{id} → 200 · 404 · 410
pub async fn get_thread(
    State(state): State<Arc<AppState>>,
    Path(raw_id): Path<String>,
) -> AppResult<Json<Thread>> {
    let id = crate::routes::parse_id(&raw_id)?;
    let now = ttl::now_secs();
    match state
        .repo
        .get_thread(id, now)
        .await
        .map_err(|_| AppError::Unavailable)?
    {
        Lookup::Alive(thread) => Ok(Json(thread)),
        Lookup::Expired => Err(AppError::Expired),
        Lookup::Unknown => Err(AppError::NotFound),
    }
}
