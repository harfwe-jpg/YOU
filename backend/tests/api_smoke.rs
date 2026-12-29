//! Smoke test de la API v1 sobre el router real con repositorio en memoria.
//!
//! Cada test construye su propio estado (ids desde 1, limitador propio). El
//! reloj de la API es el del sistema; para los casos de expiración se siembran
//! hilos ya vencidos a través de `MemoryRepo::insert_for_test`.

use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;
use you_backend::config::Config;
use you_backend::models::{Post, Thread};
use you_backend::repo::MemoryRepo;
use you_backend::state::AppState;
use you_backend::{build_router, ttl};

fn test_config() -> Config {
    Config::for_tests()
}

async fn app_with(config: Config) -> (Router, Arc<MemoryRepo>) {
    let repo = Arc::new(MemoryRepo::new());
    let state = Arc::new(AppState::new(repo.clone(), &config));
    let app = build_router(state, &config).await;
    (app, repo)
}

async fn app() -> (Router, Arc<MemoryRepo>) {
    app_with(test_config()).await
}

fn expired_thread(id: u32) -> Thread {
    let created_at = ttl::now_secs() - ttl::TTL_SECONDS - 60;
    Thread {
        id,
        room: "desahogo".into(),
        title: "Esto existió".into(),
        created_at,
        expires_at: ttl::expiry_for(created_at),
        last_activity_at: created_at,
        reply_count: 0,
        citations_count: 0,
        posts: vec![Post {
            id,
            thread_id: id,
            room: "desahogo".into(),
            body: "ya no".into(),
            created_at,
            expires_at: ttl::expiry_for(created_at),
            is_op: true,
            cites: vec![],
        }],
    }
}

fn json_request(method: &str, uri: &str, body: Value) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, axum::http::HeaderMap, Value) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, headers, value)
}

async fn get(app: &Router, uri: &str) -> (StatusCode, Value) {
    let (status, _headers, value) = send(
        app,
        Request::builder().uri(uri).body(Body::empty()).unwrap(),
    )
    .await;
    (status, value)
}

async fn create_thread(app: &Router, room: &str, title: &str, body: &str) -> (StatusCode, Value) {
    let (status, _headers, value) = send(
        app,
        json_request("POST", "/api/v1/threads", json!({ "room": room, "title": title, "body": body })),
    )
    .await;
    (status, value)
}

/* ------------------------------------------------------------------ */
/* 1 · Salud y endurecimiento                                          */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn health_endpoints_are_json_and_hardened() {
    let (app, _repo) = app().await;
    let (status, headers, value) = send(
        &app,
        Request::builder().uri("/api/v1/healthz").body(Body::empty()).unwrap(),
    )
    .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(value["status"], "ok");
    assert_eq!(value["ttl_seconds"], 86_400);
    assert_eq!(value["repo"], "memory");

    assert_eq!(headers.get("x-content-type-options").unwrap(), "nosniff");
    assert_eq!(headers.get("referrer-policy").unwrap(), "no-referrer");
    assert_eq!(headers.get(header::CACHE_CONTROL).unwrap(), "no-store");
    let csp = headers.get("content-security-policy").unwrap().to_str().unwrap();
    assert!(csp.starts_with("default-src 'none'"));
    assert!(csp.contains("frame-ancestors 'none'"));
    assert!(headers.get(header::SET_COOKIE).is_none(), "la API no emite cookies");

    let (ready_status, ready) = get(&app, "/api/v1/readyz").await;
    assert_eq!(ready_status, StatusCode::OK);
    assert_eq!(ready["status"], "ready");
}

/* ------------------------------------------------------------------ */
/* 2 · Ciclo de vida de un hilo                                        */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn create_thread_is_201_with_location_and_86400_ttl() {
    let (app, _repo) = app().await;
    let (status, headers, thread) = send(
        &app,
        json_request(
            "POST",
            "/api/v1/threads",
            json!({ "room": "dudas", "title": "  ¿Se puede?  ", "body": "Pregunta de prueba." }),
        ),
    )
    .await;

    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(headers.get(header::LOCATION).unwrap(), "/api/v1/threads/1");

    assert_eq!(thread["id"], 1);
    assert_eq!(thread["room"], "dudas");
    assert_eq!(thread["title"], "¿Se puede?", "el título se normaliza");
    assert_eq!(thread["reply_count"], 0);
    assert_eq!(thread["citations_count"], 0);
    assert_eq!(thread["posts"][0]["id"], 1);
    assert_eq!(thread["posts"][0]["is_op"], true);
    assert_eq!(thread["posts"][0]["thread_id"], 1);
    assert_eq!(
        thread["expires_at"].as_i64().unwrap() - thread["created_at"].as_i64().unwrap(),
        86_400,
        "el TTL es siempre 24 h"
    );
    assert!(thread.get("local").is_none(), "la API no devuelve marcas de cliente");

    // El hilo se puede leer y aparece en el feed.
    let (status, fetched) = get(&app, "/api/v1/threads/1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(fetched["title"], "¿Se puede?");

    let (status, feed) = get(&app, "/api/v1/threads").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(feed["ttl_seconds"], 86_400);
    assert_eq!(feed["items"].as_array().unwrap().len(), 1);
    assert_eq!(feed["items"][0]["id"], 1);
}

#[tokio::test]
async fn reply_is_201_inherits_the_thread_deadline_and_resolves_as_post() {
    let (app, _repo) = app().await;
    let (_, thread) = create_thread(&app, "ideas", "Idea", "Cuerpo de la idea.").await;
    let op_expires = thread["expires_at"].as_i64().unwrap();

    let (status, headers, post) = send(
        &app,
        json_request("POST", "/api/v1/threads/1/posts", json!({ "body": ">>1 respuesta con cita" })),
    )
    .await;

    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(headers.get(header::LOCATION).unwrap(), "/api/v1/posts/2");
    assert_eq!(post["id"], 2);
    assert_eq!(post["thread_id"], 1);
    assert_eq!(post["is_op"], false);
    assert_eq!(post["cites"], json!([1]));
    assert_eq!(post["expires_at"].as_i64().unwrap(), op_expires, "la voz muere con el hilo");

    let (_, thread_after) = get(&app, "/api/v1/threads/1").await;
    assert_eq!(thread_after["reply_count"], 1);
    assert_eq!(thread_after["citations_count"], 1);
    assert_eq!(thread_after["posts"].as_array().unwrap().len(), 2);

    // Resolución de citas: /posts/{id} devuelve la voz y su hilo.
    let (status, resolved) = get(&app, "/api/v1/posts/2").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(resolved["post"]["id"], 2);
    assert_eq!(resolved["thread"]["id"], 1);
    assert_eq!(resolved["post"]["cites"], json!([1]));
}

/* ------------------------------------------------------------------ */
/* 3 · 404 frente a 410                                                */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn unknown_ids_are_404_and_purged_ids_are_410() {
    let (app, repo) = app().await;
    create_thread(&app, "random", "Vivo", "Sigo aquí.").await;

    let (status, body) = get(&app, "/api/v1/threads/9999").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "NOT_FOUND");

    let (status, body) = get(&app, "/api/v1/posts/9999").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "NOT_FOUND");

    // Un hilo que existió y cruzó su TTL: 410 en hilo y en sus voces.
    repo.insert_for_test(expired_thread(5));
    let (status, body) = get(&app, "/api/v1/threads/5").await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(body["error"]["code"], "EXPIRED");
    assert_eq!(body["error"]["message"], "Esto existió. El TTL de 24 h se cumplió y se purgó.");

    let (status, body) = get(&app, "/api/v1/posts/5").await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(body["error"]["code"], "EXPIRED");

    // Responder a un hilo purgado es 410, no 404 ni 500.
    let (status, _h, body) = send(
        &app,
        json_request("POST", "/api/v1/threads/5/posts", json!({ "body": "tarde" })),
    )
    .await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(body["error"]["code"], "EXPIRED");

    // Nada de lo purgado se puede recuperar: no hay endpoint de archivo.
    let (status, _) = get(&app, "/api/v1/threads/5/history").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

/* ------------------------------------------------------------------ */
/* 4 · Validación y límites                                            */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn invalid_payloads_are_422_with_field_errors() {
    let (app, _repo) = app().await;

    let (status, body) = create_thread(&app, "dudas", "", "cuerpo").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_ERROR");
    assert!(body["error"]["fields"]["title"].is_string());

    let (status, body) = create_thread(&app, "general", "t", "cuerpo").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["fields"]["room"].is_string());

    let (status, body) = create_thread(&app, "dudas", &"x".repeat(91), "cuerpo").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["fields"]["title"].is_string());

    let (status, body) = create_thread(&app, "dudas", "t", "x").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["fields"]["body"].is_string());

    let (status, body) = create_thread(&app, "dudas", "t", &"á".repeat(1_201)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["fields"]["body"].is_string());

    // Campo desconocido: deny_unknown_fields.
    let (status, _h, body) = send(
        &app,
        json_request("POST", "/api/v1/threads", json!({ "room": "dudas", "title": "t", "body": "cuerpo", "author": "yo" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_ERROR");

    // JSON roto y content-type incorrecto también son 422 de contrato.
    let (status, _h, body) = send(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/threads")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{ no es json"))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_ERROR");

    let (status, _h, body) = send(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/threads")
            .header(header::CONTENT_TYPE, "text/plain")
            .body(Body::from("hola"))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_ERROR");

    // Nada de lo rechazado ha creado hilos.
    let (_, feed) = get(&app, "/api/v1/threads").await;
    assert_eq!(feed["items"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn bodies_over_the_limit_are_413() {
    let mut config = test_config();
    config.max_body_bytes = 512;
    let (app, _repo) = app_with(config).await;

    let (status, _h, body) = send(
        &app,
        json_request("POST", "/api/v1/threads", json!({ "room": "dudas", "title": "t", "body": "x".repeat(900) })),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(body["error"]["code"], "PAYLOAD_TOO_LARGE");
}

#[tokio::test]
async fn xss_payloads_are_stored_as_plain_text_never_as_markup() {
    let (app, _repo) = app().await;
    let payload = "<script>alert('x')</script> <img src=x onerror=alert(1)> >>7";

    let (status, thread) = create_thread(&app, "random", "<b>título</b>", payload).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(thread["posts"][0]["body"], payload, "se guarda literal: no se interpreta ni se maquilla");
    assert_eq!(thread["posts"][0]["cites"], json!([7]));
    assert_eq!(thread["title"], "<b>título</b>");

    // La respuesta viaja como JSON (nunca text/html).
    let (_, headers, _) = send(
        &app,
        Request::builder().uri("/api/v1/threads/1").body(Body::empty()).unwrap(),
    )
    .await;
    let content_type = headers.get(header::CONTENT_TYPE).unwrap().to_str().unwrap();
    assert!(content_type.starts_with("application/json"));
}

/* ------------------------------------------------------------------ */
/* 5 · Rate limit                                                      */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn rate_limit_returns_429_after_the_quota() {
    let mut config = test_config();
    config.rate_max = 2;
    config.cooldown = std::time::Duration::from_millis(0);
    let (app, _repo) = app_with(config).await;

    let (first, _) = create_thread(&app, "random", "uno", "primer envío").await;
    let (second, _) = create_thread(&app, "random", "dos", "segundo envío").await;
    assert_eq!(first, StatusCode::CREATED);
    assert_eq!(second, StatusCode::CREATED);

    let (status, headers, body) = send(
        &app,
        json_request("POST", "/api/v1/threads", json!({ "room": "random", "title": "tres", "body": "tercer envío" })),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["error"]["code"], "RATE_LIMITED");
    assert_eq!(headers.get(header::RETRY_AFTER).unwrap(), "30");

    // El límite frena la escritura, no la lectura.
    let (status, feed) = get(&app, "/api/v1/threads").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(feed["items"].as_array().unwrap().len(), 2);
}

/* ------------------------------------------------------------------ */
/* 6 · Feed, salas y pulso                                             */
/* ------------------------------------------------------------------ */

#[tokio::test]
async fn feed_filters_sorts_and_rejects_bad_params() {
    let mut config = test_config();
    config.rate_max = 100;
    config.cooldown = std::time::Duration::from_millis(0);
    let (app, _repo) = app_with(config).await;

    create_thread(&app, "dudas", "¿Las personas cambian?", "Una duda existencial.").await;
    create_thread(&app, "ideas", "Archivo de borradores", "Cosas que no enviamos.").await;
    create_thread(&app, "random", "Frase de tres palabras", "Tú siempre igual.").await;
    send(&app, json_request("POST", "/api/v1/threads/1/posts", json!({ "body": ">>2 y >>3" }))).await;
    send(&app, json_request("POST", "/api/v1/threads/1/posts", json!({ "body": "segunda respuesta" }))).await;

    let (_, feed) = get(&app, "/api/v1/threads?room=dudas").await;
    let items = feed["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["room"], "dudas");

    let (_, feed) = get(&app, "/api/v1/threads?q=personas").await;
    assert_eq!(feed["items"].as_array().unwrap().len(), 1);

    let (_, feed) = get(&app, "/api/v1/threads?q=bla").await;
    assert_eq!(feed["items"].as_array().unwrap().len(), 0);

    for sort in ["recent", "activity", "tension", "expiring"] {
        let (status, feed) = get(&app, &format!("/api/v1/threads?sort={sort}")).await;
        assert_eq!(status, StatusCode::OK, "sort={sort}");
        assert_eq!(feed["sort"], sort);
        assert_eq!(feed["items"].as_array().unwrap().len(), 3);
    }

    let (_, feed) = get(&app, "/api/v1/threads?sort=tension&limit=1").await;
    assert_eq!(feed["items"].as_array().unwrap().len(), 1);

    let (status, body) = get(&app, "/api/v1/threads?sort=caos").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["fields"]["sort"].is_string());

    let (status, body) = get(&app, "/api/v1/threads?room=general").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["fields"]["room"].is_string());

    let (status, body) = get(&app, &format!("/api/v1/threads?q={}", "a".repeat(81))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["fields"]["q"].is_string());
}

#[tokio::test]
async fn rooms_and_stats_aggregate_without_identifiers() {
    let (app, _repo) = app().await;
    create_thread(&app, "desahogo", "Uno", "Cuerpo uno.").await;

    let (status, rooms) = get(&app, "/api/v1/rooms").await;
    assert_eq!(status, StatusCode::OK);
    let rooms = rooms["rooms"].as_array().unwrap();
    assert_eq!(rooms.len(), 4);
    assert_eq!(rooms[0]["slug"], "desahogo");
    assert_eq!(rooms[0]["active_threads"], 1);
    assert_eq!(rooms[1]["active_threads"], 0);

    let (status, stats) = get(&app, "/api/v1/stats").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stats["active_threads"], 1);
    assert_eq!(stats["active_posts"], 1);
    assert_eq!(stats["citations"], 0);
    assert_eq!(stats["ttl_seconds"], 86_400);

    let raw = stats.to_string().to_lowercase();
    for forbidden in ["127.0.0.1", "socket", "user-agent", "forwarded", "ip"] {
        assert!(!raw.contains(forbidden), "stats no debe contener «{forbidden}»");
    }
}

#[tokio::test]
async fn requests_without_json_are_rejected_and_unknown_routes_404() {
    let (app, _repo) = app().await;

    let (status, _) = get(&app, "/api/v1/nada").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _h, body) = send(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/threads")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_ERROR");
}

#[tokio::test]
async fn malformed_ids_and_query_are_json_errors_not_plain_400() {
    let (app, _repo) = app().await;
    create_thread(&app, "ideas", "Vivo", "Cuerpo vivo.").await;

    // Id no numérico o cero: 404 con sobre de contrato (no un 400 de texto).
    for uri in ["/api/v1/threads/abc", "/api/v1/threads/0", "/api/v1/posts/abc", "/api/v1/posts/0"] {
        let (status, headers, body) = send(
            &app,
            Request::builder().uri(uri).body(Body::empty()).unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert_eq!(body["error"]["code"], "NOT_FOUND", "{uri}");
        assert!(headers.get(header::CONTENT_TYPE).unwrap().to_str().unwrap().starts_with("application/json"));
    }

    // Query mal tipada: 422 de contrato.
    let (status, body) = get(&app, "/api/v1/threads?limit=abc").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_ERROR");

    let (status, body) = get(&app, "/api/v1/threads?offset=-4").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_ERROR");

    // Un id enorme tampoco rompe nada.
    let (status, _) = get(&app, "/api/v1/threads/99999999999999999999").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
