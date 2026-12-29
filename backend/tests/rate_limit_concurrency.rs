//! Concurrencia del rate limiter y de la secuencia de ids.
//!
//! - Limitador: 64 hilos compiten por 5 permisos; exactamente 5 pasan.
//! - Secuencia: 64 escrituras concurrentes sobre el mismo `AppState` producen
//!   ids únicos y consecutivos (1..=64), sin duplicados ni huecos.

use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Barrier};
use std::time::{Duration, Instant};

use you_backend::config::Config;
use you_backend::models::{Post, Thread};
use you_backend::rate_limit::{Decision, RateLimiter};
use you_backend::repo::{MemoryRepo, Repo};
use you_backend::state::AppState;
use you_backend::ttl;

fn bucket(seed: u8) -> [u8; 32] {
    [seed; 32]
}

#[test]
fn only_the_quota_passes_when_many_threads_race() {
    let max = 5usize;
    let racers = 64usize;
    let limiter = Arc::new(RateLimiter::new(max, Duration::from_secs(60), Duration::from_millis(0)));
    let barrier = Arc::new(Barrier::new(racers));
    let allowed = Arc::new(AtomicUsize::new(0));
    let denied = Arc::new(AtomicUsize::new(0));

    let mut handles = Vec::with_capacity(racers);
    for _ in 0..racers {
        let limiter = limiter.clone();
        let barrier = barrier.clone();
        let allowed = allowed.clone();
        let denied = denied.clone();
        handles.push(std::thread::spawn(move || {
            let key = bucket(9);
            barrier.wait();
            // Todos compiten por el mismo cubo en el mismo instante.
            let now = Instant::now();
            match limiter.check(&key, now) {
                Decision::Allow => {
                    allowed.fetch_add(1, Ordering::SeqCst);
                }
                Decision::RetryAfter(_) => {
                    denied.fetch_add(1, Ordering::SeqCst);
                }
            }
        }));
    }
    for handle in handles {
        handle.join().unwrap();
    }

    assert_eq!(allowed.load(Ordering::SeqCst), max, "ni uno más que la cuota");
    assert_eq!(denied.load(Ordering::SeqCst), racers - max);
}

#[test]
fn different_buckets_do_not_starve_each_other() {
    let limiter = Arc::new(RateLimiter::new(3, Duration::from_secs(60), Duration::from_millis(0)));
    let barrier = Arc::new(Barrier::new(16));
    let allowed = Arc::new(AtomicUsize::new(0));

    let mut handles = Vec::new();
    for index in 0..16u8 {
        let limiter = limiter.clone();
        let barrier = barrier.clone();
        let allowed = allowed.clone();
        handles.push(std::thread::spawn(move || {
            barrier.wait();
            // Ocho cubos distintos: dos hilos por cubo, cuota de sobra.
            if limiter.check(&bucket(index % 8), Instant::now()) == Decision::Allow {
                allowed.fetch_add(1, Ordering::SeqCst);
            }
        }));
    }
    for handle in handles {
        handle.join().unwrap();
    }
    assert_eq!(allowed.load(Ordering::SeqCst), 16);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_writes_yield_unique_sequential_ids() {
    let config = Config::for_tests();
    let repo = Arc::new(MemoryRepo::new());
    let state = Arc::new(AppState::new(repo.clone(), &config));

    let writers = 64usize;
    let barrier = Arc::new(tokio::sync::Barrier::new(writers));
    let mut handles = Vec::with_capacity(writers);

    for index in 0..writers {
        let state = state.clone();
        let barrier = barrier.clone();
        handles.push(tokio::spawn(async move {
            // El limitador no interviene aquí: se prueba la sección crítica de ids.
            let id = state.repo.next_id().await;
            let now = ttl::now_secs() + index as i64;
            let thread = Thread {
                id,
                room: "ideas".into(),
                title: format!("hilo {id}"),
                created_at: now,
                expires_at: ttl::expiry_for(now),
                last_activity_at: now,
                reply_count: 0,
                citations_count: 0,
                posts: vec![Post {
                    id,
                    thread_id: id,
                    room: "ideas".into(),
                    body: "apertura".into(),
                    created_at: now,
                    expires_at: ttl::expiry_for(now),
                    is_op: true,
                    cites: vec![],
                }],
            };
            barrier.wait().await;
            state.repo.upsert_thread(thread).await.unwrap();
            id
        }));
    }

    let mut ids = Vec::with_capacity(writers);
    for handle in handles {
        ids.push(handle.await.unwrap());
    }

    ids.sort_unstable();
    let unique: HashSet<u32> = ids.iter().copied().collect();
    assert_eq!(unique.len(), writers, "sin ids duplicados");
    assert_eq!(ids, (1..=writers as u32).collect::<Vec<_>>(), "consecutivos y sin huecos");

    let stored = state.repo.active_thread_ids(ttl::now_secs() - 10_000).await.unwrap();
    assert_eq!(stored.len(), writers);

    // El hilo listado en el feed conserva los ids reservados.
    let listed = state
        .repo
        .list_threads(&you_backend::repo::FeedFilter { limit: 1_000, ..Default::default() }, ttl::now_secs() - 10_000)
        .await
        .unwrap();
    let listed_ids: HashSet<u32> = listed.iter().map(|thread| thread.id).collect();
    assert_eq!(listed_ids.len(), writers);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parallel_replies_to_one_thread_do_not_lose_updates() {
    let repo = Arc::new(MemoryRepo::new());
    let now = ttl::now_secs();
    let thread = Thread {
        id: 1,
        room: "dudas".into(),
        title: "concurrido".into(),
        created_at: now,
        expires_at: ttl::expiry_for(now),
        last_activity_at: now,
        reply_count: 0,
        citations_count: 0,
        posts: vec![Post {
            id: 1,
            thread_id: 1,
            room: "dudas".into(),
            body: "apertura".into(),
            created_at: now,
            expires_at: ttl::expiry_for(now),
            is_op: true,
            cites: vec![],
        }],
    };
    repo.upsert_thread(thread).await.unwrap();

    let replies = 40usize;
    let mut handles = Vec::new();
    for _ in 0..replies {
        let repo = repo.clone();
        handles.push(tokio::spawn(async move {
            let post_id = repo.next_id().await;
            repo.append_post(
                1,
                you_backend::repo::NewPostRecord {
                    thread_id: 1,
                    post_id,
                    body: ">>1 respuesta".into(),
                    cites: vec![1],
                    created_at: now + 1,
                },
                now + 1,
            )
            .await
            .unwrap()
        }));
    }
    for handle in handles {
        handle.await.unwrap();
    }

    let stored = repo.get_thread(1, now + 2).await.unwrap();
    let you_backend::repo::Lookup::Alive(stored) = stored else {
        panic!("el hilo debería seguir vivo");
    };
    assert_eq!(stored.reply_count as usize, replies);
    assert_eq!(stored.posts.len(), replies + 1, "ninguna respuesta se pierde");
    let unique: HashSet<u32> = stored.posts.iter().map(|post| post.id).collect();
    assert_eq!(unique.len(), replies + 1, "ids de respuesta únicos");
}
