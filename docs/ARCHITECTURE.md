# Arquitectura de ¿you? (edición 2027)

Documento de trabajo para quien vaya a mantener o auditar el sistema. Resume el modelo de
datos, el ciclo de vida TTL, la seguridad aplicada, el motor WASM, la resiliencia y los
límites conocidos.

## 1 · Principios

1. **El olvido es la característica principal**, no una tarea de mantenimiento. Todo el diseño
   empuja en la misma dirección: nada debe seguir existiendo a las 24 h.
2. **No recoger es más fuerte que proteger.** No hay cuentas que cifrar, ni IPs que hashear en
   base de datos, ni analítica que anonimizar.
3. **La seguridad es verificable.** CSP, cabeceras, límites y saneado están en el código y en
   las pruebas; no dependen de que nadie descubra cómo funciona.
4. **Los estados de error son parte de la historia.** `410 Gone` es una decisión de producto,
   no un detalle de implementación.

## 2 · Vista de componentes

```text
Navegador
  SPA React 19 + TS estricto ── motor WASM (ranking, TTL, grafo de citas)
        │  fetch JSON (/api/v1/*)      WebSocket (/api/v1/ws, solo lectura)
        ▼
  nginx (proxy)  ── CSP con hash, cabeceras, access_log off, TLS en producción
        │  /api/  (solo este prefijo)
        ▼
  you-backend (Axum)
    ├── seguridad: cabeceras, ApiJson, bucket anónimo, rate limit en memoria
    ├── dominio: TTL, saneado, ranking, errores (404/410)
    ├── Repo (trait)
    │     ├── MemoryRepo  (pruebas / demo sin Redis)
    │     └── RedisRepo   (TTL nativo, CAS, índice ZSET)
    └── workers::purge    (cada YOU_PURGE_SECS)
        ▼
  Redis efímero (sin RDB/AOF, red interna)
```

## 3 · Modelo de datos y almacenamiento

Un hilo es un **agregado**: `Thread { id, room, title, created_at, expires_at, last_activity_at,
reply_count, citations_count, posts[] }`. La respuesta es un `Post` dentro del agregado.

| Clave Redis | Tipo | TTL |
| --- | --- | --- |
| `you:thread:{id}` | STRING JSON del agregado | `expires_at - now` (≤ 86 400 s), fijado al crear |
| `you:post:{post_id}` | STRING con el id del hilo | el que le quede al hilo |
| `you:alive` | ZSET `{ thread_id → expires_at }` | sin TTL; se purga por barrido |
| `you:seq` | STRING contador (`INCR`) | 48 h deslizantes desde el último uso |

Decisiones:

- **Un solo agregado por hilo** simplifica la purga: borrar el hilo borra consigo mismas sus
  respuestas. Las claves por post existen para resolver `>>N` en O(1) y caducan igual.
- **`INCR` para ids**: secuenciales, globales, monótonos y sin reutilización. Nunca se guarda
  qué contenido tenía un id.
- **CAS con Lua** para añadir respuestas: el script compara `reply_count` y solo escribe si
  coincide; el JSON se serializa en Rust (no en Lua) para evitar sorpresas de `cjson` con
  arrays vacíos. Hasta 8 reintentos por petición.
- **Repo en memoria** con reloj inyectado: la expiración es perezosa (leer algo caducado lo
  borra) y permite a las pruebas cruzar las 24 h sin esperar.
- **`MemoryRepo` y `RedisRepo`** comparten semántica: `Lookup::{Alive, Expired, Unknown}`.
  `Expired` ⇔ había vida antes; `Unknown` ⇔ nunca la hubo.

### Sobrevivir a Redis

Redis no persiste (`--save "" --appendonly no`). Si el contenedor se recrea, no queda nada,
incluida la marca de secuencia: los ids antiguos pasan a responder `404` en lugar de `410`.
Es una pérdida intencional y documentada (el sistema no tiene forma de recordar sin contenido).

## 4 · Ciclo de vida y purga

```text
t=0        POST /threads → 201 · expires_at = t + 86 400 · EX = 86 400
t∈(0,86 400) cualquier lectura comprueba expires_at > now
t=86 400   Redis borra la clave · el repo en memoria la descarta al leer
cada 30 s  worker: barre índice, retira miembros sin agregado, publica {purged, ids[]}
```

El worker (`backend/src/workers/purge.rs`):

1. `repo.purge_expired(now)` → en memoria elimina hilos vencidos y huérfanos; en Redis retira del
   ZSET los miembros caducados o sin agregado.
2. Si hay algo, publica `ServerEvent::Purged { ids, at }` (solo ids) y registra contadores
   agregados (`purged_threads`, `purged_orphans`).
3. `orphan_count()` está disponible para pruebas e integraciones.

No hay «destacar», «archivar» ni «prorrogar». El hilo no extiende su TTL al recibir respuestas:
`expires_at` se fija al crear. Lo único que se hereda es el TTL de la respuesta, que se recorta
al del hilo.

## 5 · API: 404 frente a 410

| Situación | HTTP | `error.code` |
| --- | --- | --- |
| El id no pertenece a nada ni perteneció | 404 | `NOT_FOUND` |
| El id existió y su TTL se cumplió | 410 | `EXPIRED` |
| Cuerpo inválido, campo desconocido, JSON roto, content-type incorrecto | 422 | `VALIDATION_ERROR` |
| Cuerpo por encima de `YOU_MAX_BODY` | 413 | `PAYLOAD_TOO_LARGE` |
| Ventana de rate limit agotada o cooldown | 429 | `RATE_LIMITED` + `Retry-After` |
| Almacén no disponible | 503 | `INTERNAL_ERROR` |

La diferencia 404/410 se apoya en `id <= sequence()`. La marca de secuencia es lo único que
sobrevive al contenido y se desvanece sola en Redis tras 48 h sin actividad.

Todas las respuestas de la API son `application/json` con `Cache-Control: no-store`; las
cabeceras de seguridad de la API las añade el backend (`security_headers`) y el proxy las
sustituye por las suyas (mismas políticas) para la SPA.

## 6 · Seguridad aplicada

### 6.1 XSS

- El contenido viaja y se guarda como texto plano. El servidor **no escapa HTML** porque no lo
  interpreta: `sanitize.rs` elimina caracteres de control, espacios de ancho cero, marcas de
  formato invisibles y overrides bidi (`U+202A..U+202E`, `U+2066..U+2069`), colapsa saltos de
  línea y recorta.
- El cliente no usa `dangerouslySetInnerHTML` ni `innerHTML` en ningún punto: cada carácter es
  un nodo de texto de React. Las citas `>>N` se convierten en `<button>` (elemento permitido,
  con texto controlado).
- Los rechazos de `Json<T>` no reflejan fragmentos del cuerpo ni detalles de serde.
- Las pruebas fijan el contrato: `xss_payloads_are_stored_as_plain_text_never_as_markup`
  (backend) y la QA de navegador (la SPA pinta `<script>` como texto y no abre diálogos).

### 6.2 CSP y cabeceras

API (`backend/src/security.rs`):

```text
default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
X-Frame-Options: DENY
Cross-Origin-Resource-Policy: same-origin
Permissions-Policy: interest-cohort=(), browsing-topics=(), camera=(), microphone=(), geolocation=()
Cache-Control: no-store
```

SPA (`infra/proxy/snippets/security-headers.conf` + `csp.conf` generada):

```text
default-src 'self'; script-src 'self' 'sha256-<hash del módulo inline>';
style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self';
connect-src 'self' ws: wss:; media-src 'none'; object-src 'none';
base-uri 'none'; frame-ancestors 'none'; form-action 'self'
```

`style-src` admite estilos en línea porque React pinta los anillos TTL, los acentos de sala y
las barras de progreso con atributos `style`; los scripts nunca se permiten en línea sin hash.
`scripts/csp-hash.mjs` calcula el SHA-256 del contenido exacto del `<script type="module">`
inline del bundle único y escribe el snippet que consume nginx.

### 6.3 Registros y rastros

- nginx: `access_log off; error_log /dev/stderr warn;`, `server_tokens off`. No se define ningún
  formato de log que incluya `$remote_addr`, `$http_user_agent`, `$request` ni `$args`.
- Backend: `TraceLayer` con span `{method, route}` donde `route` es la **clase** de ruta
  (`thread`, `thread_posts`, `post`, `threads`, `rooms`, `stats`, `ws`, `healthz`), nunca la ruta
  con ids ni la query. En respuesta: `status`, `latency_ms`. Los eventos propios (`purge`,
  `purged_threads`) son contadores agregados.
- El limitador recibe solo `[u8; 32]` (un SHA-256 con sal efímera de 128 bits generada al
  arrancar). La IP no se guarda, no se serializa y no aparece en ningún log.
- La API no emite cookies ni las lee. No hay `Set-Cookie` en ninguna respuesta (probado).

### 6.4 Límites y abuso

- `DefaultBodyLimit` = `YOU_MAX_BODY` (16 KiB por defecto) → 413 con sobre de contrato.
- Título ≤ 90, cuerpo 2..1 200 caracteres (Unicode), 32 citas por voz, `limit` de feed ≤ 100,
  `q` ≤ 80, `offset` ≤ 10 000, `max_message_size` del WS = 4 KiB.
- `deny_unknown_fields` en todos los cuerpos: cualquier campo extra (p. ej. `author`) → 422.
- Rate limit anónimo: ventana deslizante de 60 s con 6 envíos y cooldown de 5 s. La comprobación
  es atómica por cubo (mutex); bajo carrera de 64 hilos con cuota 5 pasan exactamente 5.
- El rate limit solo frena escrituras (`POST`); las lecturas no se limitan en esta fase.

### 6.5 Modelo de amenazas (resumen)

| Amenaza | Mitigación | Límite conocido |
| --- | --- | --- |
| XSS almacenado | Texto plano + nodos de texto + CSP sin inline no firmado | — |
| Fuga de identidad por logs | `access_log off`, logs por clase de ruta, hash efímero | El proxy ve la IP para el bucket; no la escribe |
| Correlación temporal | Sin cuentas ni cookies; TTL corto | Un observador de red podría correlacionar tamaños/tiempos (fuera de alcance) |
| Spam / flooding | Cuota por cubo + cooldown + cuerpo máximo | Tras NAT compartido, la cuota es compartida |
| Doxxing en contenido | No hay identidades que filtrar; el texto es responsabilidad de quien escribe | Sin moderación automática en esta fase |
| Congelación de datos por un operador | Redis sin persistencia; memoria en el proceso | Quien controle la máquina puede volcar la memoria: no es un modelo de amenaza cubierto |
| Fuerza bruta de ids | Ids secuenciales públicos; no revelan contenido | — |
| Abuso del WebSocket | Solo lectura, mensajes ≤ 4 KiB, heartbeat, `broadcast` con lag acotado | — |

## 7 · Motor WASM (`wasm/you-graph`)

- Crate `cdylib` sin dependencias (`std` solamente), `opt-level = "z"`, LTO, `strip`.
- ABI C: `alloc`, `dealloc` y funciones puras. El cliente reserva buffers en la memoria lineal
  (`WebAssembly.Memory`), escribe `Uint32Array`/`Float32Array` y lee el resultado; cero
  serialización.
- Exportes: `ttl_seconds`, `ttl_remaining`, `ttl_phase`, `thread_tension`, `activity_score`,
  `rank_desc`, `citation_degrees`, `extract_citations`.
- `extract_citations` acepta de 1 a 9 cifras por cita, admite `>>>N`, ignora `>>0`, deduplica y
  se detiene al llenar el buffer (`out_cap`).
- El respaldo TS (`src/engine/engine.ts`) replica las mismas fórmulas y el mismo contrato de
  extracción; el backend las replica en `ranking.rs` y `sanitize.rs`. Las tres copias están
  fijadas por pruebas (valores esperados idénticos, con tolerancia f32 en WASM).
- Si `WebAssembly` no está disponible, la carga falla, la versión del módulo no coincide
  (`ttl_seconds() != 86400`) o la instancia no expone la ABI esperada, la SPA usa el motor TS.

## 8 · Frontend

- **Estado**: un único `AppProvider` con un reloj compartido (1 tick/s, realineado al volver a
  la pestaña), purga perezosa en cada tick, rate limit local y vista previa. No hay estado
  persistido (ni `localStorage`, ni cookies, ni `sessionStorage`).
- **Rutas**: `#/`, `#/:sala`, `#/hilo/:id`, `#/sistema`. Enrutador propio de ~60 líneas para que
  el bundle único funcione colgado de cualquier ruta sin fallback del servidor. En producción
  nginx sirve el HTML en cualquier ruta y el cliente decide.
- **Vista previa**: `hoverPreview` (180 ms de gracia) y `openPreview` (fijada con click). El
  cierre por hover se difiere 220 ms y se cancela si el puntero entra en el panel
  (`setPanelHover`). Resuelve citas contra el estado local, sin peticiones. En móvil y en foco
  se muestra como hoja inferior o panel flotante.
- **Estados explícitos**: carga (esqueleto de 170 ms al resolver una vista previa), error de
  validación por campo, rate limit con cuenta atrás, expiración `410` y ausencia `404`, tanto en
  la página de hilo como en la vista previa.
- **Accesibilidad**: foco visible, `aria-pressed`/`aria-current`, roles `dialog`,
  `progressbar` con valores, `Esc` para cerrar vista previa o salir del foco, `/` para buscar,
  `Ctrl/⌘+Enter` para publicar, `prefers-reduced-motion`.
- **Diseño**: oscuro editorial. Fraunces (display, con ejes `SOFT`/`WONK`), Inter (texto),
  JetBrains Mono (etiquetas); verde lima como único acento de acción, coral/ámbar para el TTL y
  los estados críticos, acentos por sala. Sin imágenes externas ni peticiones a terceros.

## 9 · Resiliencia

- **Apagado ordenado**: señal `SIGINT`/`SIGTERM` → `graceful_shutdown` del servidor → se detiene
  el worker de purga.
- **Dependencia caída**: si Redis no responde al arrancar, el proceso sale con código 1 y un log
  sin datos de usuario; si cae en caliente, los endpoints devuelven `503 INTERNAL_ERROR` con
  sobre de contrato.
- **Lecturas caducadas**: Redis puede conservar una clave milisegundos después del plazo; el
  repo la borra al leerla. Nunca se sirve contenido con `expires_at <= now`.
- **WebSocket**: canal `broadcast` de 256; si un cliente se atrasa, recibe `error: LAGGED` y se
  le invita a reconectar; heartbeats cada 25 s.
- **Idempotencia**: no hay operaciones de escritura idempotentes por diseño (cada POST crea una
  voz nueva); el cooldown de 5 s evita el doble envío accidental.

## 10 · Operación

- Variables: `YOU_BIND`, `YOU_REPO` (`memory|redis`), `REDIS_URL`, `YOU_PURGE_SECS`,
  `YOU_RATE_MAX`, `YOU_RATE_WINDOW_SECS`, `YOU_MAX_BODY`, `YOU_LOG_JSON`, `RUST_LOG`,
  `YOU_RATE_SALT` (opcional; si falta se genera una sal aleatoria).
- Sondas: `/api/v1/healthz` (vida) y `/api/v1/readyz` (repositorio accesible).
- El compose no publica Redis ni el backend; solo el proxy. Ambos corren con `read_only: true`,
  `tmpfs` para temporales, `cap_drop: [ALL]` y `no-new-privileges`. Redis vive en una red
  `internal` sin salida.
- Registro de cambios de contrato: ver `contracts/README.md`.

## 11 · Deuda y siguientes pasos

1. Adjuntos (con su propio TTL y validación estricta) — no incluidos en esta fase.
2. Rate limit distribuido en Redis para varias réplicas.
3. Bloque TLS + HSTS en el proxy (la demo sirve HTTP).
4. Moderación reactiva (borrado por id) sin introducir identidades.
5. Exportes del WASM para vecinos en el grafo (hoy solo grados de entrada/salida y aristas
   resueltas).
