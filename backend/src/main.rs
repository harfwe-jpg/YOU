//! ¿you? — API anónima y efímera.
//!
//! Arranque:
//! 1. Configuración por entorno (sin secretos por defecto).
//! 2. Repositorio efímero: memoria (tests/demo) o Redis (TTL nativo).
//! 3. Worker de purga cada YOU_PURGE_SECS (30 s por defecto).
//! 4. Servidor Axum con conexión TCP real (para el bucket anónimo del rate
//!    limit) y apagado ordenado.
//!
//! Logs: solo nivel `info`, con método, clase de ruta, estado y latencia.
//! Nunca se registran IPs, User-Agent, cabeceras, cuerpos ni query strings.

use std::net::SocketAddr;
use std::sync::Arc;

use tokio::net::TcpListener;
use tokio::sync::watch;
use tracing_subscriber::EnvFilter;

use you_backend::config::{Config, RepoKind};
use you_backend::repo::{DynRepo, MemoryRepo, RedisRepo};
use you_backend::state::AppState;
use you_backend::{build_router, workers};

#[tokio::main]
async fn main() {
    let config = Config::from_env();
    init_tracing(&config);

    let repo: DynRepo = match config.repo {
        RepoKind::Memory => Arc::new(MemoryRepo::new()),
        RepoKind::Redis => match RedisRepo::connect(&config.redis_url).await {
            Ok(repo) => Arc::new(repo),
            Err(reason) => {
                // `reason` es un error de conexión de redis-rs: no contiene datos de usuario.
                tracing::error!(kind = "redis_connect", detail = %reason, "no se pudo abrir el almacén efímero");
                std::process::exit(1);
            }
        },
    };

    let state = Arc::new(AppState::new(repo, &config));

    // Worker de purga: cancela con la misma señal que el servidor.
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let purge_handle = tokio::spawn(workers::purge::run(
        state.clone(),
        config.purge_interval,
        shutdown_rx,
    ));

    let app = build_router(state.clone(), &config).await;

    let listener = match TcpListener::bind(&config.bind_addr).await {
        Ok(listener) => listener,
        Err(error) => {
            tracing::error!(kind = "bind_failed", detail = %error, "no se pudo abrir el puerto");
            std::process::exit(1);
        }
    };

    let local_addr = listener.local_addr().ok();
    tracing::info!(
        repo = state.repo.kind(),
        bind = local_addr.map(|addr| addr.to_string()).unwrap_or_default(),
        purge_secs = config.purge_interval.as_secs(),
        rate_max = config.rate_max,
        rate_window_secs = config.rate_window.as_secs(),
        "you-backend escuchando"
    );

    let server = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal());

    if let Err(error) = server.await {
        tracing::error!(kind = "serve_failed", detail = %error, "el servidor terminó con error");
    }

    let _ = shutdown_tx.send(true);
    let _ = purge_handle.await;
    tracing::info!("apagado limpio");
}

fn init_tracing(config: &Config) {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,tower_http=warn,hyper=warn,rustls=warn"));
    let builder = tracing_subscriber::fmt().with_env_filter(filter);
    if config.log_json {
        let _ = builder.json().flatten_event(true).try_init();
    } else {
        let _ = builder.try_init();
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut stream) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            stream.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
    tracing::info!("señal de apagado recibida");
}
