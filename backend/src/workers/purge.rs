use std::sync::Arc;
use std::time::Duration;

use crate::models::ServerEvent;
use crate::repo::DynRepo;
use crate::state::AppState;
use crate::ttl;

/// Ejecuta una pasada de purga. Devuelve cuántos hilos se eliminaron.
///
/// La fuente de verdad del borrado es el TTL: en Redis cada clave caduca sola;
/// en memoria la expiración es perezosa. Este barrido añade dos garantías:
/// 1. Retira del índice todo miembro cuyo agregado ya no exista o haya expirado.
/// 2. Comprueba que ningún post vivo apunte a un hilo ausente.
pub async fn sweep_once(state: &Arc<AppState>) -> Result<usize, String> {
    let now = ttl::now_secs();
    let report = state.repo.purge_expired(now).await?;

    if !report.is_empty() {
        let mut ids = report.removed_threads.clone();
        ids.extend(report.removed_orphan_posts.iter().copied());
        ids.sort_unstable();
        ids.dedup();
        state.publish(ServerEvent::Purged { ids: ids.clone(), at: now });
        // Solo métricas agregadas: ni contenido ni identificadores.
        tracing::info!(
            purged_threads = report.removed_threads.len(),
            purged_orphans = report.removed_orphan_posts.len(),
            "purge"
        );
    }

    Ok(report.removed_threads.len() + report.removed_orphan_posts.len())
}

/// Bucle del worker. Se cancela limpiamente al recibir la señal de apagado.
pub async fn run(state: Arc<AppState>, interval: Duration, mut shutdown: tokio::sync::watch::Receiver<bool>) {
    let mut ticker = tokio::time::interval(interval);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    // El primer tick de `interval` es inmediato: no esperamos al primer periodo.
    loop {
        tokio::select! {
            _ = shutdown.changed() => {
                if *shutdown.borrow() {
                    tracing::info!("purge worker: apagando");
                    break;
                }
            }
            _ = ticker.tick() => {
                if let Err(error) = sweep_once(&state).await {
                    tracing::warn!(reason = %error, "purge worker: pasada fallida");
                }
            }
        }
    }
}

/// Verificación de integridad para `/readyz` y tests: ¿queda algún huérfano?
pub async fn orphan_count(repo: &DynRepo) -> Result<usize, String> {
    let now = ttl::now_secs();
    let ids = repo.active_thread_ids(now).await?;
    let mut orphans = 0usize;
    for id in ids {
        if matches!(repo.get_thread(id, now).await?, crate::repo::Lookup::Expired | crate::repo::Lookup::Unknown) {
            orphans += 1;
        }
    }
    Ok(orphans)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;
    use crate::models::{Post, Thread};
    use crate::repo::{MemoryRepo, Repo};

    fn thread(id: u32, created_at: i64) -> Thread {
        Thread {
            id,
            room: "ideas".into(),
            title: "t".into(),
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
    async fn sweep_purges_expired_threads_and_publishes_ids_only() {
        let repo = Arc::new(MemoryRepo::new());
        let past = ttl::now_secs() - ttl::TTL_SECONDS - 5;
        repo.upsert_thread(thread(1, past)).await.unwrap();

        let state = Arc::new(AppState::new(repo.clone(), &Config::for_tests()));
        let mut rx = state.subscribe();

        let removed = sweep_once(&state).await.unwrap();
        assert_eq!(removed, 1);

        let event = rx.recv().await.unwrap();
        match event {
            ServerEvent::Purged { ids, .. } => assert_eq!(ids, vec![1]),
            other => panic!("evento inesperado: {other:?}"),
        }
        assert_eq!(repo.get_thread(1, ttl::now_secs()).await.unwrap(), crate::repo::Lookup::Expired);
    }

    #[tokio::test]
    async fn sweep_is_silent_when_nothing_expired() {
        let repo = Arc::new(MemoryRepo::new());
        repo.upsert_thread(thread(1, ttl::now_secs())).await.unwrap();
        let state = Arc::new(AppState::new(repo, &Config::for_tests()));
        let mut rx = state.subscribe();

        assert_eq!(sweep_once(&state).await.unwrap(), 0);
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn orphan_check_is_zero_for_healthy_state() {
        let repo = Arc::new(MemoryRepo::new());
        repo.upsert_thread(thread(1, ttl::now_secs())).await.unwrap();
        let dyn_repo: crate::repo::DynRepo = repo.clone();
        assert_eq!(orphan_count(&dyn_repo).await.unwrap(), 0);
    }
}
