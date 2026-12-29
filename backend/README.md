# you-backend — API de ¿you?

Axum 0.8 + Tokio + Serde + Redis. API REST tipada y WebSocket de solo lectura. Sin sesiones,
sin cookies, sin logs de IP/User-Agent.

## Arranque

```bash
# En memoria (sin dependencias externas)
YOU_REPO=memory YOU_BIND=127.0.0.1:8080 RUST_LOG=info cargo run

# Con Redis (TTL nativo)
YOU_REPO=redis REDIS_URL=redis://127.0.0.1:6379/0 YOU_BIND=127.0.0.1:8080 cargo run
```

Variables:

| Variable | Defecto | Notas |
| --- | --- | --- |
| `YOU_BIND` | `0.0.0.0:8080` | Dirección de escucha. |
| `YOU_REPO` | `memory` | `memory` o `redis`. |
| `REDIS_URL` | `redis://redis:6379/0` | Solo con `YOU_REPO=redis`. |
| `YOU_PURGE_SECS` | `30` | Periodo del worker de purga. |
| `YOU_RATE_MAX` | `6` | Envíos por ventana y cubo anónimo. |
| `YOU_RATE_WINDOW_SECS` | `60` | Ventana deslizante. |
| `YOU_MAX_BODY` | `16384` | Límite de cuerpo HTTP (bytes). |
| `YOU_LOG_JSON` | `0` | `1` para logs JSON. |
| `YOU_RATE_SALT` | aleatoria | Sal efímera del hash de rate limit. |
| `RUST_LOG` | `info` | Se fuerza `tower_http=warn,hyper=warn,rustls=warn` por defecto. |

## Endpoints (bajo `/api/v1`)

| Método | Ruta | Éxito | Errores |
| --- | --- | --- | --- |
| GET | `/threads?room=&sort=&q=&limit=&offset=` | 200 `FeedResponse` | 422, 503 |
| POST | `/threads` | 201 `Thread` + `Location` | 413, 422, 429, 503 |
| GET | `/threads/{id}` | 200 `Thread` | 404, 410, 503 |
| POST | `/threads/{id}/posts` | 201 `Post` + `Location` | 404, 410, 413, 422, 429, 503 |
| GET | `/posts/{id}` | 200 `{ post, thread }` | 404, 410, 503 |
| GET | `/rooms` | 200 `RoomsResponse` | 503 |
| GET | `/stats` | 200 `Stats` | 503 |
| GET | `/ws` | 101 WebSocket | 400 |
| GET | `/healthz`, `/readyz` | 200 `Health` | 503 |

`404` = nunca existió · `410` = existió y se purgó · `sort ∈ {recent, activity, tension, expiring}`.

## Mapa de pruebas

```bash
cargo test            # 74 pruebas
cargo test --lib      # 48 unitarias: ttl, sanitize, ranking, repositores, rate limit, purga, error, models, security
cargo test --test api_smoke               # 12: salud/cabeceras, ciclo de vida, 404/410, validación, 413, XSS, 429, feed, salas/stats, ids/query mal formados
cargo test --test ttl_and_quotes          # 10: TTL exacto, herencia de TTL, citas, purga, ranking
cargo test --test rate_limit_concurrency  # 4: carrera de 64 hilos, cubos, ids concurrentes, respuestas en paralelo
```

Las pruebas de API usan el router real con `tower::ServiceExt::oneshot` y `Config::for_tests()`.
Las de TTL inyectan el reloj en el repositorio, así que no duermen.

## Notas de implementación

- `Repo` (`src/repo/mod.rs`) abstrae el almacenamiento. `Lookup::{Alive, Expired, Unknown}` es
  el contrato que permite distinguir 410 de 404.
- `RedisRepo` usa `SETEX` por clave, `MULTI/EXEC` para escrituras de agregado, `INCR` para la
  secuencia y un script Lua de compare-and-set para añadir respuestas.
- `MemoryRepo` expira de forma perezosa y acepta semillas de prueba (`insert_for_test`,
  `insert_orphan_for_test`).
- `ApiJson<T>` convierte cualquier rechazo de `Json` en el sobre `{"error": …}` del contrato.
- `security.rs` añade las cabeceras de la API y calcula el bucket anónimo
  (`SHA-256(sal ‖ IP del proxy)`).
- `route_class()` garantiza que los logs solo contengan clases de ruta.
