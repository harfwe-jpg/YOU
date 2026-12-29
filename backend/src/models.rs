//! Modelos y DTOs. Los nombres JSON son snake_case y coinciden con
//! `src/types.ts`, `contracts/openapi.yaml` y los JSON Schema de `contracts/`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const ROOMS: [&str; 4] = ["desahogo", "ideas", "dudas", "random"];

pub fn is_room(value: &str) -> bool {
    ROOMS.contains(&value)
}

/// agregado del hilo. Es la unidad de almacenamiento y de purga.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Thread {
    pub id: u32,
    pub room: String,
    pub title: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub last_activity_at: i64,
    pub reply_count: u32,
    pub citations_count: u32,
    pub posts: Vec<Post>,
}

/// Voz individual. `cites` son ids de voces referenciadas con `>>N`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Post {
    pub id: u32,
    pub thread_id: u32,
    pub room: String,
    pub body: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub is_op: bool,
    pub cites: Vec<u32>,
}

impl Thread {
    pub fn op(&self) -> Option<&Post> {
        self.posts.first()
    }

    pub fn alive(&self, now: i64) -> bool {
        self.expires_at > now
    }

    /// Último id utilizado en este agregado.
    pub fn max_post_id(&self) -> u32 {
        self.posts.iter().map(|post| post.id).max().unwrap_or(self.id)
    }
}

// ---------------------------------------------------------------------------
// Cabeceras de petición (texto plano, límites estrictos)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewThread {
    pub room: String,
    pub title: String,
    pub body: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewReply {
    pub body: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct FeedQuery {
    pub room: Option<String>,
    pub sort: Option<String>,
    pub q: Option<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SortMode {
    #[default]
    Recent,
    Activity,
    Tension,
    Expiring,
}

impl SortMode {
    pub fn parse(value: Option<&str>) -> Self {
        match value.unwrap_or("recent") {
            "activity" => Self::Activity,
            "tension" => Self::Tension,
            "expiring" => Self::Expiring,
            _ => Self::Recent,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Recent => "recent",
            Self::Activity => "activity",
            Self::Tension => "tension",
            Self::Expiring => "expiring",
        }
    }
}

// ---------------------------------------------------------------------------
// Respuestas
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct FeedResponse {
    pub items: Vec<Thread>,
    pub sort: &'static str,
    pub server_time: i64,
    pub ttl_seconds: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct PostWithThread {
    pub post: Post,
    pub thread: Thread,
}

#[derive(Debug, Clone, Serialize)]
pub struct RoomEntry {
    pub slug: &'static str,
    pub name: &'static str,
    pub tagline: &'static str,
    pub active_threads: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct RoomsResponse {
    pub rooms: Vec<RoomEntry>,
    pub server_time: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct StatsResponse {
    pub active_threads: usize,
    pub active_posts: usize,
    pub citations: usize,
    pub next_expiry_at: Option<i64>,
    pub server_time: i64,
    pub ttl_seconds: i64,
    pub repo: &'static str,
}

/// Eventos del WebSocket. `purged` no lleva contenido: solo ids.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerEvent {
    Hello {
        now: i64,
        ttl_seconds: i64,
        active_threads: usize,
    },
    ThreadCreated {
        thread: Thread,
    },
    PostCreated {
        thread_id: u32,
        post: Post,
        last_activity_at: i64,
    },
    Purged {
        ids: Vec<u32>,
        at: i64,
    },
    Pong {
        now: i64,
    },
    Error {
        code: &'static str,
        message: &'static str,
    },
}

/// Mensajes entrantes del WebSocket.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientEvent {
    Ping,
}

/// Cuerpo uniforme de error.
#[derive(Debug, Clone, Serialize)]
pub struct ApiErrorBody {
    pub error: ErrorPayload,
}

#[derive(Debug, Clone, Serialize)]
pub struct ErrorPayload {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub fields: BTreeMap<String, String>,
}

impl ApiErrorBody {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            error: ErrorPayload {
                code,
                message: message.into(),
                fields: BTreeMap::new(),
            },
        }
    }

    pub fn with_fields(
        code: &'static str,
        message: impl Into<String>,
        fields: BTreeMap<String, String>,
    ) -> Self {
        Self {
            error: ErrorPayload {
                code,
                message: message.into(),
                fields,
            },
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub repo: &'static str,
    pub ttl_seconds: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rooms_are_the_four_canonical_ones() {
        assert_eq!(ROOMS, ["desahogo", "ideas", "dudas", "random"]);
        assert!(is_room("dudas"));
        assert!(!is_room("Dudas"));
        assert!(!is_room("general"));
    }

    #[test]
    fn unknown_header_fields_are_rejected() {
        let payload = serde_json::json!({ "room": "dudas", "title": "t", "body": "b", "author": "yo" });
        assert!(serde_json::from_value::<NewThread>(payload).is_err());
    }

    #[test]
    fn thread_json_is_snake_case() {
        let thread = Thread {
            id: 1,
            room: "ideas".into(),
            title: "t".into(),
            created_at: 10,
            expires_at: 86_410,
            last_activity_at: 12,
            reply_count: 1,
            citations_count: 1,
            posts: vec![Post {
                id: 1,
                thread_id: 1,
                room: "ideas".into(),
                body: ">>2".into(),
                created_at: 10,
                expires_at: 86_410,
                is_op: true,
                cites: vec![2],
            }],
        };
        let value = serde_json::to_value(&thread).unwrap();
        assert!(value.get("reply_count").is_some());
        assert!(value["posts"][0].get("is_op").is_some());
        assert!(value.get("replyCount").is_none());
    }

    #[test]
    fn server_events_are_tagged_with_type() {
        let event = ServerEvent::Pong { now: 1 };
        let value = serde_json::to_value(&event).unwrap();
        assert_eq!(value["type"], "pong");
    }
}
