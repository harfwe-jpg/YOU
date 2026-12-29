use axum::extract::{Path, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use std::sync::Arc;

use crate::error::{AppError, AppResult};
use crate::models::{NewReply, PostWithThread, ServerEvent};
use crate::repo::{Lookup, NewPostRecord};
use crate::routes::threads::rate_gate;
use crate::sanitize;
use crate::security::{ApiJson, ClientBucket};
use crate::state::AppState;
use crate::ttl;

/// POST /api/v1/threads/{id}/posts
///
/// Comprueba que el hilo siga vivo antes de reservar un id (así no se
/// consumen ids en envíos imposibles) y añade la voz al agregado. La respuesta
/// hereda el TTL del hilo: nunca lo sobrevive.
pub async fn create_reply(
    State(state): State<Arc<AppState>>,
    ClientBucket(bucket): ClientBucket,
    Path(raw_thread_id): Path<String>,
    ApiJson(payload): ApiJson<NewReply>,
) -> AppResult<Response> {
    let thread_id = crate::routes::parse_id(&raw_thread_id)?;
    let clean = sanitize::validate_reply(&payload.body).map_err(AppError::Validation)?;
    rate_gate(&state, &bucket)?;

    let now = ttl::now_secs();

    // 1. ¿Existe y sigue vivo? (410 frente a 404 antes de reservar nada).
    match state
        .repo
        .get_thread(thread_id, now)
        .await
        .map_err(|_| AppError::Unavailable)?
    {
        Lookup::Alive(_) => {}
        Lookup::Expired => return Err(AppError::Expired),
        Lookup::Unknown => return Err(AppError::NotFound),
    }

    // 2. Id secuencial global.
    let post_id = state.repo.next_id().await;
    if post_id == 0 {
        return Err(AppError::Unavailable);
    }

    // 3. Inserción atómica dentro del agregado.
    let record = NewPostRecord {
        thread_id,
        post_id,
        body: clean.body,
        cites: clean.cites,
        created_at: now,
    };

    match state
        .repo
        .append_post(thread_id, record, now)
        .await
        .map_err(|_| AppError::Unavailable)?
    {
        Lookup::Alive(post) => {
            state.publish(ServerEvent::PostCreated {
                thread_id,
                post: post.clone(),
                last_activity_at: post.created_at,
            });
            let mut response = (StatusCode::CREATED, Json(post.clone())).into_response();
            if let Ok(location) = HeaderValue::from_str(&format!("/api/v1/posts/{}", post.id)) {
                response.headers_mut().insert(header::LOCATION, location);
            }
            Ok(response)
        }
        Lookup::Expired => Err(AppError::Expired),
        Lookup::Unknown => Err(AppError::NotFound),
    }
}

/// GET /api/v1/posts/{id} → { post, thread } · 404 · 410
///
/// Es la resolución que usa el cliente para las citas `>>N` y la vista previa.
pub async fn get_post(
    State(state): State<Arc<AppState>>,
    Path(raw_id): Path<String>,
) -> AppResult<Json<PostWithThread>> {
    let id = crate::routes::parse_id(&raw_id)?;
    let now = ttl::now_secs();
    match state
        .repo
        .get_post(id, now)
        .await
        .map_err(|_| AppError::Unavailable)?
    {
        Lookup::Alive((post, thread)) => Ok(Json(PostWithThread { post, thread })),
        Lookup::Expired => Err(AppError::Expired),
        Lookup::Unknown => Err(AppError::NotFound),
    }
}
