//! Abstracción de almacenamiento efímero.
//!
//! `MemoryRepo` (tests y demo) y `RedisRepo` (producción) implementan el mismo
//! trait. El dominio no conoce a Redis: solo pide «guarda esto 86 400 s»,
//! «lista lo vivo» y «devuelve el siguiente id». El worker de purga usa
//! `active_ids` + `purge_expired` para detectar y eliminar huérfanos.

pub mod memory;
pub mod redis;

use async_trait::async_trait;
use std::sync::Arc;

use crate::models::{Post, SortMode, StatsResponse, Thread};

pub use memory::MemoryRepo;
pub use redis::RedisRepo;

/// Resultado de una lectura puntual: distingue «ya no está» de «nunca estuvo».
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Lookup<T> {
    Alive(T),
    /// El id está por debajo de la marca de secuencia y ya no vive → 410.
    Expired,
    /// El id no pertenece a nada ni perteneció → 404.
    Unknown,
}

#[derive(Debug, Clone)]
pub struct NewPostRecord {
    pub thread_id: u32,
    pub post_id: u32,
    pub body: String,
    pub cites: Vec<u32>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct FeedFilter {
    pub room: Option<String>,
    pub sort: SortMode,
    pub query: Option<String>,
    pub limit: usize,
    pub offset: usize,
}

/// Ids devueltos por la purga (para el evento `purged` y las métricas).
#[derive(Debug, Clone, Default)]
pub struct PurgeReport {
    pub removed_threads: Vec<u32>,
    pub removed_orphan_posts: Vec<u32>,
}

impl PurgeReport {
    pub fn is_empty(&self) -> bool {
        self.removed_threads.is_empty() && self.removed_orphan_posts.is_empty()
    }
}

#[async_trait]
pub trait Repo: Send + Sync {
    fn kind(&self) -> &'static str;

    /// Reserva el siguiente id secuencial global. Nunca reutiliza ids.
    async fn next_id(&self) -> u32;

    /// Último id reservado. Base para distinguir 410 de 404.
    async fn sequence(&self) -> u32;

    /// Persiste el agregado completo con TTL nativo (24 h desde su creación).
    async fn upsert_thread(&self, thread: Thread) -> Result<(), String>;

    /// Lee un hilo vivo.
    async fn get_thread(&self, id: u32, now: i64) -> Result<Lookup<Thread>, String>;

    /// Lee un post vivo y su hilo.
    async fn get_post(&self, id: u32, now: i64) -> Result<Lookup<(Post, Thread)>, String>;

    /// Añade una respuesta al agregado y refresca su TTL al de la creación.
    async fn append_post(
        &self,
        thread_id: u32,
        op: NewPostRecord,
        now: i64,
    ) -> Result<Lookup<Post>, String>;

    /// Hilos vivos filtrados y ordenados.
    async fn list_threads(&self, filter: &FeedFilter, now: i64) -> Result<Vec<Thread>, String>;

    /// Ids de hilos vivos (para la verificación de huérfanos del worker).
    async fn active_thread_ids(&self, now: i64) -> Result<Vec<u32>, String>;

    /// Purga física: elimina todo lo que haya cruzado su TTL. Devuelve lo eliminado.
    async fn purge_expired(&self, now: i64) -> Result<PurgeReport, String>;

    /// Agregados para `/stats` (sin identificadores).
    async fn stats(&self, now: i64) -> Result<StatsResponse, String>;
}

pub type DynRepo = Arc<dyn Repo>;

/// Filtro de texto local: minúsculas, sin acentos, sobre título y cuerpos.
pub fn fold_for_search(value: &str) -> String {
    value
        .to_lowercase()
        .chars()
        .map(|ch| match ch {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            other => other,
        })
        .collect()
}

/// Coincidencia de búsqueda sobre lo que sigue vivo.
pub fn thread_matches(thread: &Thread, folded_query: &str) -> bool {
    if folded_query.is_empty() {
        return true;
    }
    if fold_for_search(&thread.title).contains(folded_query) {
        return true;
    }
    thread
        .posts
        .iter()
        .any(|post| fold_for_search(&post.body).contains(folded_query))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folding_ignores_accents_and_case() {
        assert_eq!(fold_for_search("¿QUÉ pasó en la MAÑANA?"), "¿que paso en la manana?");
    }

    #[test]
    fn purge_report_empty_detection() {
        let mut report = PurgeReport::default();
        assert!(report.is_empty());
        report.removed_threads.push(1);
        assert!(!report.is_empty());
    }
}
