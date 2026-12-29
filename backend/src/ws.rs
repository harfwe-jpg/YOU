//! WebSocket de solo lectura para el pulso del tablero.
//!
//! - El servidor envía `hello`, `thread_created`, `post_created` y `purged`.
//! - El cliente solo puede mandar `{"type":"ping"}`; no se aceptan escrituras
//!   por WS (todo lo que crea contenido pasa por REST y su rate limit).
//! - `purged` lleva ids, nunca contenido: el borrado no se puede reconstruir.

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::Response;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast::error::RecvError;
use tokio::time::MissedTickBehavior;

use crate::models::{ClientEvent, ServerEvent};
use crate::state::AppState;
use crate::ttl;

const HEARTBEAT: Duration = Duration::from_secs(25);

pub async fn ws_handler(
    upgrade: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
) -> Response {
    upgrade
        .max_message_size(4 * 1024)
        .max_frame_size(4 * 1024)
        .on_upgrade(move |socket| client_loop(socket, state))
}

async fn send_event(socket: &mut WebSocket, event: &ServerEvent) -> Result<(), ()> {
    let text = serde_json::to_string(event).map_err(|_| ())?;
    socket
        .send(Message::Text(text.into()))
        .await
        .map_err(|_| ())
}

async fn client_loop(mut socket: WebSocket, state: Arc<AppState>) {
    let now = ttl::now_secs();
    let active_threads = state
        .repo
        .active_thread_ids(now)
        .await
        .map(|ids| ids.len())
        .unwrap_or(0);

    let hello = ServerEvent::Hello {
        now,
        ttl_seconds: ttl::TTL_SECONDS,
        active_threads,
    };
    if send_event(&mut socket, &hello).await.is_err() {
        return;
    }

    let mut events = state.subscribe();
    let mut heartbeat = tokio::time::interval(HEARTBEAT);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Delay);
    heartbeat.tick().await; // el primer tick es inmediato; lo consumimos.

    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    None | Some(Err(_)) | Some(Ok(Message::Close(_))) => break,
                    Some(Ok(Message::Text(text))) => {
                        match serde_json::from_str::<ClientEvent>(&text) {
                            Ok(ClientEvent::Ping) => {
                                if send_event(&mut socket, &ServerEvent::Pong { now: ttl::now_secs() }).await.is_err() {
                                    break;
                                }
                            }
                            Err(_) => {
                                let error = ServerEvent::Error { code: "BAD_EVENT", message: "Solo se admite {\"type\":\"ping\"}." };
                                if send_event(&mut socket, &error).await.is_err() {
                                    break;
                                }
                            }
                        }
                    }
                    Some(Ok(_)) => {}
                }
            }
            event = events.recv() => {
                match event {
                    Ok(event) => {
                        if send_event(&mut socket, &event).await.is_err() {
                            break;
                        }
                    }
                    Err(RecvError::Lagged(_)) => {
                        let error = ServerEvent::Error { code: "LAGGED", message: "Demasiados eventos; reconecta." };
                        if send_event(&mut socket, &error).await.is_err() {
                            break;
                        }
                    }
                    Err(RecvError::Closed) => break,
                }
            }
            _ = heartbeat.tick() => {
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
            }
        }
    }
}
