# ¿you? (edición 2027)

Tablero de publicaciones **anónimas y efímeras**: dinámica de imageboard (hilos, numeración
secuencial, citas cruzadas `>>N`), interfaz editorial contemporánea y **borrado físico estricto
a las 24 horas**.

> Lo que pasa, mientras pasa. Sin cuentas. Sin rastro. Sin segunda oportunidad.

Este repositorio contiene la base completa y compilable: SPA tipada + motor **WASM real** (Rust),
API **Axum/Tokio/Serde**, almacenamiento efímero intercambiable (memoria/Redis), proxy nginx sin
logs, contratos y pruebas.

---

## 1 · Reglas no negociables (y dónde las garantiza el código)

| Regla | Dónde se cumple |
| --- | --- |
| Cero cuentas, correos, perfiles, cookies de seguimiento ni analítica | API sin sesiones (`backend/src/routes/*`), `no-store`, `SET_COOKIE` inexistente (probado en `api_smoke.rs`), SPA sin terceros ni almacenamiento |
| Efímero real: TTL 86 400 s y purga física | `backend/src/ttl.rs`, `SETEX` por clave en `repo/redis.rs`, expiración perezosa en `repo/memory.rs`, worker en `workers/purge.rs`, purga en cliente al cruzar `expires_at` (`src/state/AppStore.tsx`) |
| Sin archivos históricos | No existe endpoint de historial/restauración; `purged` lleva solo ids; Redis sin RDB/AOF |
| Sin «seguridad por oscuridad» | Tipado estricto, sanitización, CSP con hash, `access_log off`, logs sin IP/UA, contratos públicos |
| El HTML no se ejecuta | El contenido es texto plano en JSON; React lo pinta como nodos de texto; único HTML permitido: el de la SPA |

## 2 · Stack

- **Backend**: Rust · Axum 0.8 · Tokio · Serde · `redis` 0.27 (feature `tokio-comp`).
  REST tipada + WebSocket de solo lectura. `async-trait` para el repositorio.
- **Almacenamiento efímero**: trait `Repo` con dos implementaciones: `MemoryRepo` (pruebas/demo,
  reloj inyectado) y `RedisRepo` (TTL nativo + CAS con Lua + índice ZSET).
- **Frontend**: React 19 · TypeScript estricto · Tailwind CSS v4 · `lucide-react` ·
  fuentes variables locales (Fraunces, Inter, JetBrains Mono) · **sin peticiones a terceros**.
- **Motor WASM**: crate Rust `wasm/you-graph` → `wasm32-unknown-unknown`, **sin wasm-bindgen**
  (ABI C mínima, 17 KB), embebido en base64 dentro del bundle.
- **Infra**: Docker Compose (nginx + backend + Redis efímero), Dockerfiles multi-etapa, proxy
  con CSP y cabeceras de seguridad.

## 3 · Árbol de carpetas

```text
.
├── index.html                      # documento raíz de la SPA
├── package.json / vite.config.ts / tsconfig.json
├── src/                            # FRONTEND (TS estricto)
│   ├── main.tsx · App.tsx          # entrada y carcasa (layouts, atajos, rutas)
│   ├── routes.ts                   # enrutador por hash (funciona en HTML único)
│   ├── types.ts                    # contratos TS espejo de Rust/OpenAPI
│   ├── seed.ts                     # semilla editorial de la demo local (74 voces)
│   ├── index.css                   # tokens, tipografías, capa editorial
│   ├── engine/
│   │   ├── engine.ts               # cargador WASM + motor TS de respaldo (mismas fórmulas)
│   │   └── you_graph_wasm.ts       # base64 generada (no editar a mano)
│   ├── lib/{format,text,metrics}.ts
│   ├── state/AppStore.tsx          # reloj, purga, rate-limit, vista previa, hilos
│   ├── components/                 # Chrome, ThreadCard, RichText, Ttl, Composer, PreviewPanel…
│   ├── pages/                      # FeedPage, ThreadPage, SystemPage
│   └── utils/cn.ts
├── wasm/you-graph/                 # MOTOR (Rust → WASM)
│   ├── Cargo.toml
│   └── src/lib.rs                  # tension, activity, rank_desc, ttl*, grafo, extract
├── backend/                        # API (Rust)
│   ├── Cargo.toml / Cargo.lock
│   ├── src/
│   │   ├── main.rs · lib.rs · config.rs · state.rs · error.rs
│   │   ├── models.rs · ttl.rs · sanitize.rs · ranking.rs
│   │   ├── repo/{mod,memory,redis}.rs
│   │   ├── routes/{mod,threads,posts,meta}.rs · ws.rs
│   │   ├── workers/purge.rs · rate_limit.rs · security.rs
│   └── tests/{api_smoke,ttl_and_quotes,rate_limit_concurrency}.rs
├── contracts/                      # CONTRATOS
│   ├── openapi.yaml
│   ├── schemas/{thread,event,error,requests}.schema.json
│   └── README.md
├── infra/                          # INFRA
│   ├── docker-compose.yml
│   ├── Dockerfile.backend · Dockerfile.web
│   ├── .env.example
│   └── proxy/nginx.conf · proxy/snippets/security-headers.conf
├── scripts/
│   ├── build-wasm.sh · embed-wasm.mjs
│   └── csp-hash.mjs                # CSP con hash SHA-256 del módulo inline
└── docs/ARCHITECTURE.md
```

## 4 · Qué es la demo que se sirve

`npm run build` produce **un único `dist/index.html`** (todo inline: JS, CSS, fuentes y WASM).
Esa demo funciona **sin backend**:

- Los hilos iniciales son una **semilla editorial local** (`src/seed.ts`) con marcas de tiempo
  relativas: cada hilo caduca a las 24 h de abrirlo y se purga de verdad del estado al cruzar su
  `expires_at`.
- Lo que publicas vive solo en tu pestaña (se pierde al recargar) y se rige por las mismas reglas:
  TTL 86 400 s, citas `>>N`, rate limit en memoria (6 envíos/min, cooldown de 5 s).
- El motor **WASM real** se instancia al cargar; si el entorno lo bloquea, entra un motor TS con
  las mismas fórmulas.
- Los estados `410`/`404` se demuestran con los enlaces del pie: `#/hilo/1044` (voz citada que
  expiró) y `#/hilo/99999` (nunca existió).
- `/sistema` (`#/sistema`) documenta y demuestra el expediente técnico (contratos, CSP, TTL, motor).

Rutas de la demo: `#/`, `#/desahogo`, `#/ideas`, `#/dudas`, `#/random`, `#/hilo/:id`, `#/sistema`.
En producción con nginx las mismas vistas viven en `/`, `/desahogo`, …, `/hilo/:id`, `/sistema`.

## 5 · Comandos exactos

```bash
# --- Frontend (SPA + WASM ya embebido) -------------------------------------
npm ci
npm run dev            # desarrollo en http://localhost:5173
npm run build          # → dist/index.html (HTML único: JS, CSS, fuentes y WASM)
npx tsc --noEmit       # TypeScript estricto (0 errores)

# --- Motor WASM (opcional; regenera el base64 embebido) --------------------
rustup target add wasm32-unknown-unknown
bash scripts/build-wasm.sh
cargo test --manifest-path wasm/you-graph/Cargo.toml

# --- Backend ---------------------------------------------------------------
cargo test  --manifest-path backend/Cargo.toml          # 74 pruebas
cargo build --manifest-path backend/Cargo.toml --release

# Ejecución local en memoria (sin Redis):
YOU_REPO=memory YOU_BIND=127.0.0.1:8080 RUST_LOG=info \
  ./backend/target/release/you-backend

# Ejecución con Redis:
YOU_REPO=redis REDIS_URL=redis://127.0.0.1:6379/0 YOU_BIND=127.0.0.1:8080 \
  ./backend/target/release/you-backend

# --- Stack completo (proxy + backend + redis efímero) ----------------------
# La imagen web compila la SPA y genera el snippet CSP con hash en su build.
cp infra/.env.example infra/.env
docker compose -f infra/docker-compose.yml --env-file infra/.env up --build
# → http://localhost:8080

# --- Verificación rápida de la API ----------------------------------------
curl -s http://localhost:8080/api/v1/healthz
curl -s -X POST http://localhost:8080/api/v1/threads \
  -H 'Content-Type: application/json' \
  -d '{"room":"dudas","title":"¿Se puede?","body":"Primera pregunta."}'
curl -s -i http://localhost:8080/api/v1/threads/1        # 200 / 410 / 404
```

> Nota: este entorno de generación no tenía Docker ni acceso a un daemon, así que
> `infra/` se entrega como código reproducible no ejecutado aquí. Rust (backend + WASM) y
> TypeScript sí se han compilado y probado de verdad.

## 6 · Entregables

1. **Árbol completo** — sección 3 y `docs/ARCHITECTURE.md`.
2. **Contratos y proxy** — `contracts/openapi.yaml`, `contracts/schemas/*.json`,
   `contracts/README.md`, `infra/proxy/nginx.conf` (logs desactivados de forma explícita).
3. **Backend** — `backend/src/*` y `backend/tests/*`: modelos, TTL, endpoints REST + WS,
   worker de purga, rate limit, repositorio Redis/memoria.
4. **WASM + frontend** — `wasm/you-graph/src/lib.rs`, `src/**` (TS estricto + CSS).
5. **Pruebas y comandos** — sección 5. Suite: 48 unitarias + 12 de API + 10 de TTL/citas +
   4 de concurrencia en backend; 5 en el crate WASM; QA de navegador (Chromium headless) sobre
   la demo: hover de citas, vista previa, publicación, XSS como texto, 410/404, modo foco, móvil.

## 7 · Decisiones de diseño destacadas

- **404 vs 410**: un id ausente por debajo de la marca de secuencia global «existió y se purgó»
  (410); por encima, «nunca existió» (404). No se guarda contenido de lo purgado.
- **Borrado físico**: Redis elimina la clave por `EX`; el índice ZSET y las claves `you:post:{id}`
  caducan con el hilo. El worker cada 30 s retira miembros huérfanos del índice y publica
  `purged` con ids. En memoria, leer algo caducado ya lo borra.
- **Respuestas que no sobreviven al hilo**: `expires_at = min(created_at + 86400, hilo.expires_at)`.
- **Sin identidad en logs**: nginx `access_log off`; el backend registra método, clase de ruta,
  estado y latencia. El rate limit usa un `SHA-256(sal efímera ‖ IP del proxy)` que no se
  persiste ni se registra.
- **CSP**: `default-src 'self'; script-src 'self' 'sha256-…'; object-src 'none'; base-uri 'none';
  frame-ancestors 'none'`. El hash se calcula en el build (`scripts/csp-hash.mjs`).
- **Concurrencia**: `INCR` para ids (únicos y consecutivos, probado con 64 escritores), `MULTI/EXEC`
  para escrituras de agregado y `CAS` en Lua para añadir respuestas sin perder actualizaciones.

## 8 · Fuera de alcance en esta fase

- **Adjuntos**: no existen en esta entrega; el modelo (`Post`, `Thread`) y el almacenamiento
  están preparados para añadir un campo `attachment` con su propia clave `you:blob:{id}` y el
  mismo TTL, más validación de tipo/tamaño y `Content-Disposition: attachment`.
- **Escalado horizontal del rate limit**: hoy es memoria por proceso (una réplica en compose).
  Para N réplicas, respaldarlo en Redis (`INCR` + `EXPIRE` en ventana fija/deslizante) es un
  cambio local en `backend/src/rate_limit.rs` (el trait de decisión ya está aislado).
- **HTTPS**: el proxy escucha en :80 para la demo; en producción, añadir el bloque TLS y HSTS.
