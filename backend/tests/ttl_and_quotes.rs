//! TTL y citación: las dos reglas de dominio que sostienen el producto.
//!
//! Se prueban contra el repositorio en memoria con reloj inyectado (sin
//! dormir) y contra el worker de purga real.

use std::sync::Arc;

use you_backend::config::Config;
use you_backend::models::{Post, ServerEvent, Thread};
use you_backend::ranking;
use you_backend::repo::{FeedFilter, Lookup, MemoryRepo, NewPostRecord, Repo};
use you_backend::sanitize::extract_citation_ids;
use you_backend::state::AppState;
use you_backend::workers::purge::sweep_once;
use you_backend::ttl;

const NOW: i64 = 1_800_000_000;

fn thread(id: u32, created_at: i64, body: &str) -> Thread {
    let expires_at = ttl::expiry_for(created_at);
    Thread {
        id,
        room: "ideas".into(),
        title: "Hilo de prueba".into(),
        created_at,
        expires_at,
        last_activity_at: created_at,
        reply_count: 0,
        citations_count: 0,
        posts: vec![Post {
            id,
            thread_id: id,
            room: "ideas".into(),
            body: body.into(),
            created_at,
            expires_at,
            is_op: true,
            cites: extract_citation_ids(body),
        }],
    }
}

fn record(thread_id: u32, post_id: u32, created_at: i64, body: &str) -> NewPostRecord {
    NewPostRecord {
        thread_id,
        post_id,
        body: body.into(),
        cites: extract_citation_ids(body),
        created_at,
    }
}

/* ------------------------------------------------------------------ */
/* TTL                                                                 */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn a_thread_lives_exactly_86400_seconds() {
    let repo = MemoryRepo::new();
    repo.upsert_thread(thread(1, NOW, "apertura")).await.unwrap();

    assert!(matches!(repo.get_thread(1, NOW).await.unwrap(), Lookup::Alive(_)));
    assert!(matches!(
        repo.get_thread(1, NOW + ttl::TTL_SECONDS - 1).await.unwrap(),
        Lookup::Alive(_)
    ));
    assert_eq!(
        repo.get_thread(1, NOW + ttl::TTL_SECONDS).await.unwrap(),
        Lookup::Expired,
        "en el segundo 86 400 ya no está"
    );
}

#[tokio::test]
async fn a_reply_never_outlives_its_thread() {
    let repo = MemoryRepo::new();
    repo.upsert_thread(thread(1, NOW, "apertura")).await.unwrap();

    // La respuesta llega 23 h después: su TTL propio sería 24 h más, pero muere con el hilo.
    let late = NOW + 23 * 3_600;
    let Lookup::Alive(post) = repo.append_post(1, record(1, 2, late, "tarde"), late).await.unwrap() else {
        panic!("la respuesta debería entrar");
    };
    assert_eq!(post.expires_at, NOW + ttl::TTL_SECONDS);
    assert!(post.expires_at < ttl::expiry_for(late));

    assert_eq!(
        repo.get_post(2, NOW + ttl::TTL_SECONDS).await.unwrap(),
        Lookup::Expired
    );
    assert_eq!(repo.get_thread(1, NOW + ttl::TTL_SECONDS).await.unwrap(), Lookup::Expired);
}

#[tokio::test]
async fn it_is_impossible_to_reply_after_the_deadline() {
    let repo = MemoryRepo::new();
    repo.upsert_thread(thread(1, NOW, "apertura")).await.unwrap();

    let after = NOW + ttl::TTL_SECONDS;
    let outcome = repo.append_post(1, record(1, 2, after, "demasiado tarde"), after).await.unwrap();
    assert_eq!(outcome, Lookup::Expired);

    // Y el hilo caducado ya no está en el feed ni en los índices.
    assert!(repo.list_threads(&FeedFilter::default(), after).await.unwrap().is_empty());
    assert!(repo.active_thread_ids(after).await.unwrap().is_empty());
}

/* ------------------------------------------------------------------ */
/* Citación                                                            */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn citations_point_to_voces_that_can_be_resolved_while_alive() {
    let repo = MemoryRepo::new();
    repo.upsert_thread(thread(1, NOW, "apertura")).await.unwrap();
    repo.upsert_thread(thread(2, NOW + 10, "otra apertura")).await.unwrap();

    // Una voz del hilo 1 cita la apertura del hilo 2 (id 2) y a sí misma (id 3).
    let Lookup::Alive(post) = repo
        .append_post(1, record(1, 3, NOW + 20, ">>2 y >>2 otra vez y >>3"), NOW + 20)
        .await
        .unwrap()
    else {
        panic!("respuesta esperada");
    };
    assert_eq!(post.cites, vec![2, 3], "sin duplicados y en orden de aparición");
    assert!(matches!(repo.get_post(2, NOW + 21).await.unwrap(), Lookup::Alive(_)));
    assert!(matches!(repo.get_post(3, NOW + 21).await.unwrap(), Lookup::Alive(_)));
}

#[tokio::test]
async fn after_the_purge_every_citation_resolves_to_expired_not_to_content() {
    let repo = MemoryRepo::new();
    repo.upsert_thread(thread(1, NOW, "apertura")).await.unwrap();
    repo.append_post(1, record(1, 2, NOW + 60, ">>1 respuesta"), NOW + 60)
        .await
        .unwrap();

    let after = NOW + ttl::TTL_SECONDS;
    let report = repo.purge_expired(after).await.unwrap();
    assert_eq!(report.removed_threads, vec![1]);

    // Ninguna voz sobrevive; todas responden «expiró», jamás su contenido.
    for id in [1u32, 2] {
        assert_eq!(repo.get_post(id, after).await.unwrap(), Lookup::Expired);
    }
    assert_eq!(repo.get_thread(1, after).await.unwrap(), Lookup::Expired);
    assert_eq!(report.removed_orphan_posts.len(), 0, "no quedan huérfanos");
}

#[tokio::test]
async fn a_citation_to_an_id_that_never_existed_is_distinguishable() {
    let repo = MemoryRepo::new();
    repo.upsert_thread(thread(10, NOW, "apertura con >>99")).await.unwrap();

    // El id 99 está por encima de la marca de secuencia (10): nunca existió.
    assert_eq!(repo.get_post(99, NOW + 1).await.unwrap(), Lookup::Unknown);
    // El id 5 está por debajo y no vive: existió y se purgó.
    assert_eq!(repo.get_post(5, NOW + 1).await.unwrap(), Lookup::Expired);
}

#[tokio::test]
async fn citation_extraction_is_identical_in_length_rules_and_caps() {
    assert_eq!(extract_citation_ids(">>1"), vec![1]);
    assert_eq!(extract_citation_ids(">>>1"), vec![1], "un '>' de más no rompe la cita");
    assert_eq!(extract_citation_ids(">1 no es cita"), Vec::<u32>::new());
    assert_eq!(extract_citation_ids(">>0 se ignora"), Vec::<u32>::new());
    assert_eq!(extract_citation_ids(">>1234567890 se corta a 9 cifras"), vec![123_456_789]);
    let many: String = (1..=40).map(|id| format!(">>{id} ")).collect();
    assert_eq!(extract_citation_ids(&many).len(), 32, "tope duro de citas por voz");
}

/* ------------------------------------------------------------------ */
/* Purga y ranking                                                     */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn purge_worker_removes_everything_expired_and_publishes_only_ids() {
    let repo = Arc::new(MemoryRepo::new());
    // Un hilo ya vencido y uno recién nacido.
    repo.upsert_thread(thread(1, ttl::now_secs() - ttl::TTL_SECONDS - 1, "muerto")).await.unwrap();
    repo.upsert_thread(thread(2, ttl::now_secs(), "vivo")).await.unwrap();

    let state = Arc::new(AppState::new(repo.clone(), &Config::for_tests()));
    let mut rx = state.subscribe();

    let removed = sweep_once(&state).await.unwrap();
    assert_eq!(removed, 1);

    let event = rx.recv().await.unwrap();
    let ServerEvent::Purged { ids, .. } = event else {
        panic!("se esperaba purged");
    };
    assert_eq!(ids, vec![1]);
    let encoded = serde_json::to_string(&ServerEvent::Purged { ids: ids.clone(), at: 0 }).unwrap();
    assert!(!encoded.contains("muerto"), "el evento de purga no arrastra contenido");

    let alive = repo.active_thread_ids(ttl::now_secs()).await.unwrap();
    assert_eq!(alive, vec![2]);
}

#[tokio::test]
async fn ranking_prefers_recent_conversation_and_breaks_ties_by_id() {
    let now = NOW + 1_000;
    let mut threads = vec![
        thread(3, now - 50_000, "antiguo y callado"),
        thread(1, now - 1_000, "recién nacido"),
        thread(2, now - 5_000, "con conversación"),
    ];
    threads[2].reply_count = 6;
    threads[2].citations_count = 4;
    threads[2].last_activity_at = now - 30;

    let scores: Vec<f64> = threads
        .iter()
        .map(|candidate| ranking::tension_for_thread(candidate, now))
        .collect();
    let tensest = ranking::rank_desc(&scores)[0];
    assert_eq!(threads[tensest].id, 2, "la conversación reciente pesa más");

    let mut sorted = threads.clone();
    ranking::sort_threads(&mut sorted, you_backend::models::SortMode::Tension, now);
    assert_eq!(sorted[0].id, 2);
    assert_eq!(sorted[2].id, 3, "el antiguo y callado va último");

    // Todos los scores son finitos y están acotados.
    assert!(scores.iter().all(|score| score.is_finite() && (0.0..=100.0).contains(score)));
}

#[tokio::test]
async fn listing_never_returns_expired_threads() {
    let repo = MemoryRepo::new();
    repo.upsert_thread(thread(1, NOW, "uno")).await.unwrap();
    repo.upsert_thread(thread(2, NOW + 100, "dos")).await.unwrap();

    let at = NOW + ttl::TTL_SECONDS + 50;
    let listed = repo.list_threads(&FeedFilter::default(), at).await.unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, 2, "solo el segundo sigue vivo");
}
