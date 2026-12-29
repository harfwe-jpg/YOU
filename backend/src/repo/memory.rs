//! Repositorio en memoria con expiración perezosa.
//!
//! Es el usado por las pruebas de integración, concurrencia y TTL: el reloj se
//! inyecta en cada operación (`now`), de modo que los tests pueden cruzar las
//! 24 h sin esperar. La semántica imita a Redis: un `BTreeMap` de hilos con su
//! `expires_at` y un contador de secuencia que solo caduca con el proceso.

use async_trait::async_trait;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicI64, AtomicU32, Ordering};
use std::sync::RwLock;

use crate::models::{Post, StatsResponse, Thread};
use crate::ranking;
use crate::ttl;

use super::{
    fold_for_search, thread_matches, FeedFilter, Lookup, NewPostRecord, PurgeReport, Repo,
};

#[derive(Debug, Default)]
struct Inner {
    threads: BTreeMap<u32, Thread>,
    /// Post que han quedado sin hilo (no debería ocurrir; el worker los caza).
    orphans: BTreeMap<u32, Post>,
}

pub struct MemoryRepo {
    inner: RwLock<Inner>,
    seq: AtomicU32,
    /// Primer instante de vida del proceso. La marca de secuencia no se hereda.
    born_at: AtomicI64,
}

impl Default for MemoryRepo {
    fn default() -> Self {
        Self::new()
    }
}

impl MemoryRepo {
    pub fn new() -> Self {
        Self {
            inner: RwLock::new(Inner::default()),
            seq: AtomicU32::new(0),
            born_at: AtomicI64::new(0),
        }
    }

    /// Semilla para tests: hilo ya existente con su `expires_at`.
    pub fn insert_for_test(&self, thread: Thread) {
        let mut inner = self.inner.write().expect("lock");
        self.seq.fetch_max(thread.max_post_id(), Ordering::SeqCst);
        inner.threads.insert(thread.id, thread);
    }

    /// Inyecta un post huérfano (sin hilo). Solo para probar el barrido del worker.
    pub fn insert_orphan_for_test(&self, post: Post) {
        self.inner.write().expect("lock").orphans.insert(post.id, post);
    }

    fn note_birth(&self, now: i64) {
        if self.born_at.load(Ordering::SeqCst) == 0 {
            self.born_at.store(now, Ordering::SeqCst);
        }
    }

    /// Borra los hilos expirados antes de leer. Devuelve los eliminados.
    fn collect_expired(inner: &mut Inner, now: i64) -> Vec<u32> {
        let expired: Vec<u32> = inner
            .threads
            .iter()
            .filter(|(_, thread)| ttl::is_expired(thread.expires_at, now))
            .map(|(id, _)| *id)
            .collect();
        for id in &expired {
            inner.threads.remove(id);
        }
        expired
    }
}

#[async_trait]
impl Repo for MemoryRepo {
    fn kind(&self) -> &'static str {
        "memory"
    }

    async fn next_id(&self) -> u32 {
        self.seq.fetch_add(1, Ordering::SeqCst) + 1
    }

    async fn sequence(&self) -> u32 {
        self.seq.load(Ordering::SeqCst)
    }

    async fn upsert_thread(&self, thread: Thread) -> Result<(), String> {
        self.note_birth(thread.created_at);
        let mut inner = self.inner.write().map_err(|_| "lock poisoned".to_string())?;
        self.seq.fetch_max(thread.max_post_id(), Ordering::SeqCst);
        inner.threads.insert(thread.id, thread);
        Ok(())
    }

    async fn get_thread(&self, id: u32, now: i64) -> Result<Lookup<Thread>, String> {
        let mut inner = self.inner.write().map_err(|_| "lock poisoned".to_string())?;
        if let Some(thread) = inner.threads.get(&id) {
            if ttl::is_expired(thread.expires_at, now) {
                // Purga perezosa: leer algo caducado es ya borrarlo.
                inner.threads.remove(&id);
                return Ok(Lookup::Expired);
            }
            return Ok(Lookup::Alive(thread.clone()));
        }
        let born = self.born_at.load(Ordering::SeqCst);
        if id <= self.seq.load(Ordering::SeqCst) && (born == 0 || born <= now) {
            Ok(Lookup::Expired)
        } else {
            Ok(Lookup::Unknown)
        }
    }

    async fn get_post(&self, id: u32, now: i64) -> Result<Lookup<(Post, Thread)>, String> {
        let mut inner = self.inner.write().map_err(|_| "lock poisoned".to_string())?;
        Self::collect_expired(&mut inner, now);
        for thread in inner.threads.values() {
            if let Some(post) = thread.posts.iter().find(|post| post.id == id) {
                return Ok(Lookup::Alive((post.clone(), thread.clone())));
            }
        }
        if inner.orphans.contains_key(&id) || id <= self.seq.load(Ordering::SeqCst) {
            Ok(Lookup::Expired)
        } else {
            Ok(Lookup::Unknown)
        }
    }

    async fn append_post(
        &self,
        thread_id: u32,
        record: NewPostRecord,
        now: i64,
    ) -> Result<Lookup<Post>, String> {
        let mut inner = self.inner.write().map_err(|_| "lock poisoned".to_string())?;
        let Some(thread) = inner.threads.get_mut(&thread_id) else {
            return Ok(if thread_id <= self.seq.load(Ordering::SeqCst) {
                Lookup::Expired
            } else {
                Lookup::Unknown
            });
        };
        if ttl::is_expired(thread.expires_at, now) {
            inner.threads.remove(&thread_id);
            return Ok(Lookup::Expired);
        }

        let post = Post {
            id: record.post_id,
            thread_id,
            room: thread.room.clone(),
            body: record.body,
            created_at: record.created_at,
            expires_at: ttl::clamp_to_parent(ttl::expiry_for(record.created_at), thread.expires_at),
            is_op: false,
            cites: record.cites,
        };

        self.seq.fetch_max(post.id, Ordering::SeqCst);
        thread.reply_count += 1;
        thread.citations_count += post.cites.len() as u32;
        thread.last_activity_at = thread.last_activity_at.max(post.created_at);
        thread.posts.push(post.clone());
        Ok(Lookup::Alive(post))
    }

    async fn list_threads(&self, filter: &FeedFilter, now: i64) -> Result<Vec<Thread>, String> {
        let mut inner = self.inner.write().map_err(|_| "lock poisoned".to_string())?;
        Self::collect_expired(&mut inner, now);

        let folded = filter
            .query
            .as_deref()
            .map(fold_for_search)
            .unwrap_or_default();

        let mut threads: Vec<Thread> = inner
            .threads
            .values()
            .filter(|thread| {
                filter
                    .room
                    .as_deref()
                    .map(|room| thread.room == room)
                    .unwrap_or(true)
            })
            .filter(|thread| thread_matches(thread, &folded))
            .cloned()
            .collect();

        ranking::sort_threads(&mut threads, filter.sort, now);

        let offset = filter.offset.min(threads.len());
        let limit = if filter.limit == 0 { 50 } else { filter.limit };
        Ok(threads.into_iter().skip(offset).take(limit).collect())
    }

    async fn active_thread_ids(&self, now: i64) -> Result<Vec<u32>, String> {
        let inner = self.inner.read().map_err(|_| "lock poisoned".to_string())?;
        Ok(inner
            .threads
            .values()
            .filter(|thread| thread.alive(now))
            .map(|thread| thread.id)
            .collect())
    }

    async fn purge_expired(&self, now: i64) -> Result<PurgeReport, String> {
        let mut inner = self.inner.write().map_err(|_| "lock poisoned".to_string())?;
        let removed_threads = Self::collect_expired(&mut inner, now);

        // Huérfanos: posts sin hilo o con TTL propio vencido.
        let orphans: Vec<u32> = inner
            .orphans
            .iter()
            .filter(|(_, post)| ttl::is_expired(post.expires_at, now))
            .map(|(id, _)| *id)
            .collect();
        for id in &orphans {
            inner.orphans.remove(id);
        }

        // Higiene: ningún hilo vivo puede contener un post con expires_at vencido.
        for thread in inner.threads.values_mut() {
            thread.posts.retain(|post| !ttl::is_expired(post.expires_at, now));
        }

        Ok(PurgeReport {
            removed_threads,
            removed_orphan_posts: orphans,
        })
    }

    async fn stats(&self, now: i64) -> Result<StatsResponse, String> {
        let inner = self.inner.read().map_err(|_| "lock poisoned".to_string())?;
        let alive: Vec<&Thread> = inner
            .threads
            .values()
            .filter(|thread| thread.alive(now))
            .collect();
        Ok(StatsResponse {
            active_threads: alive.len(),
            active_posts: alive.iter().map(|thread| thread.posts.len()).sum(),
            citations: alive.iter().map(|thread| thread.citations_count as usize).sum(),
            next_expiry_at: alive.iter().map(|thread| thread.expires_at).min(),
            server_time: now,
            ttl_seconds: ttl::TTL_SECONDS,
            repo: "memory",
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Thread;

    const NOW: i64 = 1_800_000_000;

    fn thread(id: u32, created_at: i64) -> Thread {
        Thread {
            id,
            room: "ideas".into(),
            title: "Un hilo".into(),
            created_at,
            expires_at: ttl::expiry_for(created_at),
            last_activity_at: created_at,
            reply_count: 0,
            citations_count: 0,
            posts: vec![Post {
                id,
                thread_id: id,
                room: "ideas".into(),
                body: "apertura".into(),
                created_at,
                expires_at: ttl::expiry_for(created_at),
                is_op: true,
                cites: vec![],
            }],
        }
    }

    #[tokio::test]
    async fn ids_are_sequential_and_never_reused() {
        let repo = MemoryRepo::new();
        let first = repo.next_id().await;
        let second = repo.next_id().await;
        assert_eq!((first, second), (1, 2));
        assert_eq!(repo.sequence().await, 2);
    }

    #[tokio::test]
    async fn reading_after_ttl_returns_expired() {
        let repo = MemoryRepo::new();
        repo.upsert_thread(thread(1, NOW)).await.unwrap();

        assert!(matches!(repo.get_thread(1, NOW + 86_399).await.unwrap(), Lookup::Alive(_)));
        assert_eq!(repo.get_thread(1, NOW + 86_400).await.unwrap(), Lookup::Expired);
        // Purga perezosa: ya no está en memoria.
        assert_eq!(repo.active_thread_ids(NOW + 86_400).await.unwrap(), Vec::<u32>::new());
    }

    #[tokio::test]
    async fn unknown_ids_above_sequence_are_not_found() {
        let repo = MemoryRepo::new();
        repo.upsert_thread(thread(1, NOW)).await.unwrap();
        assert_eq!(repo.get_thread(99, NOW).await.unwrap(), Lookup::Unknown);
    }

    #[tokio::test]
    async fn replies_never_outlive_their_thread() {
        let repo = MemoryRepo::new();
        repo.upsert_thread(thread(1, NOW)).await.unwrap();
        let record = NewPostRecord {
            thread_id: 1,
            post_id: 2,
            body: "respuesta".into(),
            cites: vec![1],
            created_at: NOW + 80_000,
        };
        let Lookup::Alive(post) = repo.append_post(1, record, NOW + 80_000).await.unwrap() else {
            panic!("debería haberse añadido");
        };
        assert_eq!(post.expires_at, NOW + 86_400, "el post muere con el hilo, no 24 h después");

        let report = repo.purge_expired(NOW + 86_400).await.unwrap();
        assert_eq!(report.removed_threads, vec![1]);
        assert_eq!(repo.get_post(2, NOW + 86_400).await.unwrap(), Lookup::Expired);
    }

    #[tokio::test]
    async fn purge_removes_orphans_and_reports_them() {
        let repo = MemoryRepo::new();
        repo.insert_orphan_for_test(Post {
            id: 7,
            thread_id: 999,
            room: "random".into(),
            body: "huérfano".into(),
            created_at: NOW,
            expires_at: ttl::expiry_for(NOW),
            is_op: false,
            cites: vec![],
        });
        let early = repo.purge_expired(NOW + 10).await.unwrap();
        assert!(early.is_empty());
        let late = repo.purge_expired(NOW + 86_400).await.unwrap();
        assert_eq!(late.removed_orphan_posts, vec![7]);
    }

    #[tokio::test]
    async fn list_filters_by_room_and_text() {
        let repo = MemoryRepo::new();
        let mut a = thread(1, NOW);
        a.room = "dudas".into();
        a.title = "¿Las personas cambian?".into();
        let mut b = thread(2, NOW + 1);
        b.room = "random".into();
        b.title = "Frase de tres palabras".into();
        repo.upsert_thread(a).await.unwrap();
        repo.upsert_thread(b).await.unwrap();

        let by_room = repo
            .list_threads(
                &FeedFilter {
                    room: Some("dudas".into()),
                    ..Default::default()
                },
                NOW + 2,
            )
            .await
            .unwrap();
        assert_eq!(by_room.len(), 1);
        assert_eq!(by_room[0].id, 1);

        let by_text = repo
            .list_threads(
                &FeedFilter {
                    query: Some("PERSONAS".into()),
                    ..Default::default()
                },
                NOW + 2,
            )
            .await
            .unwrap();
        assert_eq!(by_text.len(), 1);
        assert_eq!(by_text[0].id, 1);
    }

    #[tokio::test]
    async fn stats_never_expose_identifiers() {
        let repo = MemoryRepo::new();
        repo.upsert_thread(thread(1, NOW)).await.unwrap();
        let stats = repo.stats(NOW + 1).await.unwrap();
        assert_eq!(stats.active_threads, 1);
        assert_eq!(stats.active_posts, 1);
        assert_eq!(stats.ttl_seconds, 86_400);
        let json = serde_json::to_string(&stats).unwrap();
        assert!(!json.contains("127.0.0.1"));
        assert!(!json.contains("actor"));
    }
}
