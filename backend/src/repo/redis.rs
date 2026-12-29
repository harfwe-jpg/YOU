//! Repositorio Redis: TTL nativo, sin claves eternas.
//!
//! Esquema de claves (prefijo `you:`):
//! - `you:seq`          INCR. Marca de secuencia global. Vive 48 h desde el
//!                      último uso; al desaparecer, los ids antiguos pasan a
//!                      ser «desconocidos» (404) en lugar de «expirados» (410).
//! - `you:alive`        ZSET { id → expires_at }. Índice de hilos vivos para
//!                      listar y para que el worker detecte miembros huérfanos.
//! - `you:thread:{id}`  STRING JSON del agregado, con EX = 86 400 desde su
//!                      creación. Redis lo borra aunque el proceso muera.
//! - `you:post:{id}`    STRING con el id del hilo al que pertenece la voz, con
//!                      el mismo EX (o el que le quede al hilo). Permite
//!                      resolver `>>N` en O(1) y caduca solo.
//!
//! Las respuestas se añaden con compare-and-set sobre `reply_count` mediante un
//! script Lua: nunca se escribe JSON desde Lua (evita el infierno de `cjson`
//! con arrays vacíos) y dos escrituras simultáneas no se pisan.

use async_trait::async_trait;
use redis::aio::ConnectionManager;
use redis::{AsyncCommands, Script};

use crate::models::{Post, StatsResponse, Thread};
use crate::ranking;

use super::{
    fold_for_search, thread_matches, FeedFilter, Lookup, NewPostRecord, PurgeReport, Repo,
};

pub const KEY_SEQ: &str = "you:seq";
pub const KEY_ALIVE: &str = "you:alive";
pub const SEQ_IDLE_TTL: i64 = 48 * 60 * 60;
const APPEND_ATTEMPTS: usize = 8;

pub fn thread_key(id: u32) -> String {
    format!("you:thread:{id}")
}

pub fn post_key(id: u32) -> String {
    format!("you:post:{id}")
}

/// CAS: solo escribe si el `reply_count` almacenado coincide con el esperado.
const CAS_APPEND: &str = r#"
local raw = redis.call('GET', KEYS[1])
if not raw then return 'MISSING' end
local current = string.match(raw, '"reply_count":(%d+)')
if current ~= ARGV[1] then return 'CONFLICT' end
if current == nil then return 'CONFLICT' end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return 'OK'
"#;

pub struct RedisRepo {
    conn: ConnectionManager,
    seq_ttl: i64,
}

impl RedisRepo {
    pub async fn connect(url: &str) -> Result<Self, String> {
        let client = redis::Client::open(url).map_err(|error| error.to_string())?;
        let manager = ConnectionManager::new(client)
            .await
            .map_err(|error| error.to_string())?;
        Ok(Self {
            conn: manager,
            seq_ttl: SEQ_IDLE_TTL,
        })
    }

    fn ttl_for(expires_at: i64, now: i64) -> i64 {
        expires_at.saturating_sub(now).clamp(1, 86_400)
    }

}

/// Lee el agregado. `None` si la clave ya caducó en Redis.
async fn read_thread(conn: &mut ConnectionManager, id: u32) -> Result<Option<Thread>, String> {
    let raw: Option<String> = conn
        .get(thread_key(id))
        .await
        .map_err(|error| error.to_string())?;
    match raw {
        None => Ok(None),
        Some(json) => serde_json::from_str(&json)
            .map(Some)
            .map_err(|_| "thread corrupto en Redis; se ignora".to_string()),
    }
}

/// Escribe agregado + índice + claves de post en un MULTI/EXEC con EX por clave.
async fn write_thread(
    conn: &mut ConnectionManager,
    thread: &Thread,
    now: i64,
) -> Result<(), String> {
    let json = serde_json::to_string(thread).map_err(|error| error.to_string())?;
    let ttl = RedisRepo::ttl_for(thread.expires_at, now);
    let mut pipe = redis::pipe();
    pipe.atomic();
    pipe.set_ex(thread_key(thread.id), json, ttl as u64);
    pipe.zadd(KEY_ALIVE, thread.id, thread.expires_at);
    for post in &thread.posts {
        pipe.set_ex(
            post_key(post.id),
            thread.id.to_string(),
            RedisRepo::ttl_for(post.expires_at, now) as u64,
        );
    }
    pipe.query_async::<()>(conn)
        .await
        .map_err(|error| error.to_string())
}

/// Marca de secuencia: `INCR` + expiración deslizante de 48 h.
async fn bump_sequence(conn: &mut ConnectionManager, seq_ttl: i64) -> u32 {
    let result: Result<i64, _> = redis::cmd("INCR").arg(KEY_SEQ).query_async(conn).await;
    match result {
        Ok(value) => {
            let _: Result<bool, _> = conn.expire(KEY_SEQ, seq_ttl).await;
            value.max(1) as u32
        }
        Err(_) => 0,
    }
}

async fn read_sequence(conn: &mut ConnectionManager) -> u32 {
    let value: Result<Option<i64>, _> = conn.get(KEY_SEQ).await;
    value.ok().flatten().unwrap_or(0).max(0) as u32
}

#[async_trait]
impl Repo for RedisRepo {
    fn kind(&self) -> &'static str {
        "redis"
    }

    async fn next_id(&self) -> u32 {
        let mut conn = self.conn.clone();
        bump_sequence(&mut conn, self.seq_ttl).await
    }

    async fn sequence(&self) -> u32 {
        let mut conn = self.conn.clone();
        read_sequence(&mut conn).await
    }

    async fn upsert_thread(&self, thread: Thread) -> Result<(), String> {
        let now = crate::ttl::now_secs();
        let mut conn = self.conn.clone();
        write_thread(&mut conn, &thread, now).await
    }

    async fn get_thread(&self, id: u32, now: i64) -> Result<Lookup<Thread>, String> {
        let mut conn = self.conn.clone();
        match read_thread(&mut conn, id).await? {
            Some(thread) if thread.expires_at > now => Ok(Lookup::Alive(thread)),
            Some(_) => {
                // Redis aún no lo ha borrado (margen de milisegundos): lo borramos nosotros.
                let _: Result<(), _> = conn.del(thread_key(id)).await;
                let _: Result<(), _> = conn.zrem(KEY_ALIVE, id).await;
                Ok(Lookup::Expired)
            }
            None => {
                if id <= read_sequence(&mut conn).await {
                    Ok(Lookup::Expired)
                } else {
                    Ok(Lookup::Unknown)
                }
            }
        }
    }

    async fn get_post(&self, id: u32, now: i64) -> Result<Lookup<(Post, Thread)>, String> {
        let mut conn = self.conn.clone();
        let owner: Option<String> = conn
            .get(post_key(id))
            .await
            .map_err(|error| error.to_string())?;

        let Some(owner) = owner else {
            return Ok(if id <= read_sequence(&mut conn).await {
                Lookup::Expired
            } else {
                Lookup::Unknown
            });
        };

        let thread_id: u32 = owner.parse().map_err(|_| "post corrupto en Redis".to_string())?;
        let Some(thread) = read_thread(&mut conn, thread_id).await? else {
            let _: Result<(), _> = conn.del(post_key(id)).await;
            return Ok(Lookup::Expired);
        };
        if thread.expires_at <= now {
            return Ok(Lookup::Expired);
        }
        match thread.posts.iter().find(|post| post.id == id) {
            Some(post) => Ok(Lookup::Alive((post.clone(), thread))),
            None => {
                let _: Result<(), _> = conn.del(post_key(id)).await;
                Ok(Lookup::Expired)
            }
        }
    }

    async fn append_post(
        &self,
        thread_id: u32,
        record: NewPostRecord,
        now: i64,
    ) -> Result<Lookup<Post>, String> {
        let mut conn = self.conn.clone();

        for _ in 0..APPEND_ATTEMPTS {
            let Some(mut thread) = read_thread(&mut conn, thread_id).await? else {
                return Ok(if thread_id <= read_sequence(&mut conn).await {
                    Lookup::Expired
                } else {
                    Lookup::Unknown
                });
            };
            if thread.expires_at <= now {
                let _: Result<(), _> = conn.del(thread_key(thread_id)).await;
                let _: Result<(), _> = conn.zrem(KEY_ALIVE, thread_id).await;
                return Ok(Lookup::Expired);
            }

            let expected = thread.reply_count;
            let post = Post {
                id: record.post_id,
                thread_id,
                room: thread.room.clone(),
                body: record.body.clone(),
                created_at: record.created_at,
                expires_at: crate::ttl::clamp_to_parent(
                    crate::ttl::expiry_for(record.created_at),
                    thread.expires_at,
                ),
                is_op: false,
                cites: record.cites.clone(),
            };

            thread.reply_count += 1;
            thread.citations_count += post.cites.len() as u32;
            thread.last_activity_at = thread.last_activity_at.max(post.created_at);
            thread.posts.push(post.clone());

            let json = serde_json::to_string(&thread).map_err(|error| error.to_string())?;
            let ttl = Self::ttl_for(thread.expires_at, now);

            let outcome: String = Script::new(CAS_APPEND)
                .key(thread_key(thread_id))
                .arg(expected)
                .arg(json)
                .arg(ttl)
                .invoke_async(&mut conn)
                .await
                .map_err(|error| error.to_string())?;

            match outcome.as_str() {
                "OK" => {
                    let _: Result<(), _> = conn
                        .set_ex(post_key(post.id), thread_id.to_string(), ttl as u64)
                        .await;
                    return Ok(Lookup::Alive(post));
                }
                "CONFLICT" => continue,
                _ => {
                    return Ok(if thread_id <= read_sequence(&mut conn).await {
                        Lookup::Expired
                    } else {
                        Lookup::Unknown
                    });
                }
            }
        }

        Err("no se pudo añadir la respuesta tras varios intentos".into())
    }

    async fn list_threads(&self, filter: &FeedFilter, now: i64) -> Result<Vec<Thread>, String> {
        let mut conn = self.conn.clone();
        let ids: Vec<u32> = conn
            .zrangebyscore(KEY_ALIVE, now as f64, f64::INFINITY)
            .await
            .map_err(|error| error.to_string())?;
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let keys: Vec<String> = ids.iter().map(|id| thread_key(*id)).collect();
        let raws: Vec<Option<String>> = redis::cmd("MGET")
            .arg(&keys)
            .query_async(&mut conn)
            .await
            .map_err(|error| error.to_string())?;

        // Miembros del ZSET sin hilo: huérfanos que el worker retirará. Aquí solo se ignoran.
        let folded = filter
            .query
            .as_deref()
            .map(fold_for_search)
            .unwrap_or_default();

        let mut threads: Vec<Thread> = raws
            .into_iter()
            .flatten()
            .filter_map(|json| serde_json::from_str::<Thread>(&json).ok())
            .filter(|thread| thread.expires_at > now)
            .filter(|thread| {
                filter
                    .room
                    .as_deref()
                    .map(|room| thread.room == room)
                    .unwrap_or(true)
            })
            .filter(|thread| thread_matches(thread, &folded))
            .collect();

        ranking::sort_threads(&mut threads, filter.sort, now);
        let offset = filter.offset.min(threads.len());
        let limit = if filter.limit == 0 { 50 } else { filter.limit };
        Ok(threads.into_iter().skip(offset).take(limit).collect())
    }

    async fn active_thread_ids(&self, now: i64) -> Result<Vec<u32>, String> {
        let mut conn = self.conn.clone();
        conn.zrangebyscore(KEY_ALIVE, now as f64, f64::INFINITY)
            .await
            .map_err(|error| error.to_string())
    }

    /// Purga física en Redis: los datos ya han caducado solos (EX por clave).
    /// El worker retira del índice los miembros cuyo hilo ya no existe y
    /// devuelve los ids para emitir `purged`.
    async fn purge_expired(&self, now: i64) -> Result<PurgeReport, String> {
        let mut conn = self.conn.clone();
        let mut removed_threads: Vec<u32> = Vec::new();

        let stale: Vec<u32> = conn
            .zrangebyscore(KEY_ALIVE, f64::NEG_INFINITY, (now - 1) as f64)
            .await
            .map_err(|error| error.to_string())?;
        for id in stale {
            let _: Result<(), _> = conn.zrem(KEY_ALIVE, id).await;
            let _: Result<(), _> = conn.del(thread_key(id)).await;
            removed_threads.push(id);
        }

        // Verificación de huérfanos: miembros vivos del índice sin agregado.
        let indexed: Vec<u32> = conn
            .zrangebyscore(KEY_ALIVE, now as f64, f64::INFINITY)
            .await
            .map_err(|error| error.to_string())?;
        if !indexed.is_empty() {
            let keys: Vec<String> = indexed.iter().map(|id| thread_key(*id)).collect();
            let raws: Vec<Option<String>> = redis::cmd("MGET")
                .arg(&keys)
                .query_async(&mut conn)
                .await
                .map_err(|error| error.to_string())?;
            for (id, raw) in indexed.iter().zip(raws.into_iter()) {
                if raw.is_none() {
                    let _: Result<(), _> = conn.zrem(KEY_ALIVE, *id).await;
                    removed_threads.push(*id);
                }
            }
        }

        removed_threads.sort_unstable();
        removed_threads.dedup();
        Ok(PurgeReport {
            removed_threads,
            removed_orphan_posts: Vec::new(),
        })
    }

    async fn stats(&self, now: i64) -> Result<StatsResponse, String> {
        // A escala de demo (cientos de hilos) basta con leer los agregados vivos.
        let threads = self
            .list_threads(
                &FeedFilter {
                    limit: 100_000,
                    ..Default::default()
                },
                now,
            )
            .await?;
        Ok(StatsResponse {
            active_threads: threads.len(),
            active_posts: threads.iter().map(|thread| thread.posts.len()).sum(),
            citations: threads.iter().map(|thread| thread.citations_count as usize).sum(),
            next_expiry_at: threads.iter().map(|thread| thread.expires_at).min(),
            server_time: now,
            ttl_seconds: crate::ttl::TTL_SECONDS,
            repo: "redis",
        })
    }
}
