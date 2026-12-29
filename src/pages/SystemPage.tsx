import type { ReactNode } from "react";
import {
  ArrowUpRight,
  Cpu,
  Database,
  Globe,
  Server,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { formatCountdown, formatNumber, remainingSeconds } from "../lib/format";
import { useApp } from "../state/AppStore";

/* ------------------------------------------------------------------ */
/* Piezas                                                              */
/* ------------------------------------------------------------------ */

function SectionHeading({
  index,
  title,
  note,
}: {
  index: string;
  title: string;
  note: string;
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-10">
      <div className="flex items-baseline gap-4">
        <span className="font-mono text-[10px] tracking-[0.16em] text-lime">{index}</span>
        <h2 className="font-display text-[1.9rem] font-medium leading-none tracking-[-0.025em] text-bone sm:text-[2.2rem]">
          {title}
        </h2>
      </div>
      <p className="max-w-md text-[12.5px] leading-[1.68] text-bone-muted sm:text-right">
        {note}
      </p>
    </div>
  );
}

function InfoCard({
  icon,
  kicker,
  title,
  children,
}: {
  icon?: ReactNode;
  kicker?: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-line bg-bone/[0.02] p-5 sm:p-6">
      {(icon || kicker) && (
        <div className="mb-3 flex items-center gap-2 text-bone-muted">
          {icon}
          {kicker && <span className="kicker">{kicker}</span>}
        </div>
      )}
      <h3 className="font-display text-[1.35rem] font-medium leading-[1.15] tracking-[-0.015em] text-bone">
        {title}
      </h3>
      <div className="mt-2.5 text-[13px] leading-[1.72] text-bone-dim">{children}</div>
    </div>
  );
}

const ENDPOINTS: { method: string; path: string; detail: string }[] = [
  { method: "GET", path: "/api/v1/threads", detail: "Lista activa. room, sort, q, limit → { items }" },
  { method: "POST", path: "/api/v1/threads", detail: "Abre hilo → 201 Thread · 422 · 429" },
  { method: "GET", path: "/api/v1/threads/{id}", detail: "Hilo completo → 200 · 404 · 410" },
  { method: "POST", path: "/api/v1/threads/{id}/posts", detail: "Responde → 201 Post · 410 · 429" },
  { method: "GET", path: "/api/v1/posts/{id}", detail: "Voz y su hilo → { post, thread } · 404 · 410" },
  { method: "GET", path: "/api/v1/rooms", detail: "Salas y recuentos activos" },
  { method: "GET", path: "/api/v1/stats", detail: "Pulso agregado, sin identificadores" },
  { method: "GET", path: "/api/v1/ws", detail: "Eventos: hello · thread_created · post_created · purged" },
  { method: "GET", path: "/api/v1/healthz · readyz", detail: "Sonda de vida y de dependencia (Redis)" },
];

const THREAD_JSON = `{
  "id": 4102,
  "room": "desahogo",
  "title": "Escribo esto desde el baño de la oficina",
  "created_at": 1799999820,
  "expires_at": 1800086220,
  "last_activity_at": 1800001200,
  "reply_count": 4,
  "citations_count": 6,
  "posts": [
    {
      "id": 4102, "thread_id": 4102, "room": "desahogo",
              "body": "…", "created_at": 1799999820,
              "expires_at": 1800086220, "is_op": true,
              "cites": []
            }
  ]
}`;

const ERROR_JSON = `{
  "error": {
    "code": "EXPIRED",
    "message": "Este hilo ya no existe.",
    "fields": { "body": "opcional, solo en 422" }
  }
}`;

const CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; font-src 'self'; connect-src 'self' ws: wss:; " +
  "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

const COMMANDS = `# 1 · Motor Rust → WebAssembly y base64 embebida
bash scripts/build-wasm.sh

# 2 · Backend: pruebas unitarias, de integración y concurrencia
cargo test --manifest-path backend/Cargo.toml
cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings

# 3 · Frontend
npm ci && npm run build

# 4 · Stack completo (proxy + backend + redis efímero)
docker compose -f infra/docker-compose.yml --env-file infra/.env up --build`;

const TREE = `¿you?/
├── src/                       SPA React 19 + TS estricto
│   ├── engine/                cargador WASM + base64 generada
│   ├── state/AppStore.tsx     TTL, purga, rate-limit, vista previa
│   ├── pages/                 feed, hilo, sistema
│   └── components/            citas, TTL, compositores, panel
├── wasm/you-graph/            crate Rust → wasm32-unknown-unknown
│   └── src/lib.rs             tension, activity, ttl, ranks, grafo, extract
├── backend/                   axum + tokio + serde + redis
│   ├── src/
│   │   ├── models.rs · ttl.rs · sanitize.rs · ranking.rs · error.rs
│   │   ├── repo/{mod,memory,redis}.rs
│   │   ├── routes/{mod,threads,posts,meta}.rs · ws.rs
│   │   ├── workers/purge.rs · rate_limit.rs · security.rs
│   │   └── main.rs · lib.rs · config.rs · state.rs
│   └── tests/                 api_smoke · ttl_and_quotes · rate_limit_concurrency
├── contracts/                 openapi.yaml + JSON Schemas
├── infra/                     docker-compose.yml · Dockerfile.backend
│   └── proxy/nginx.conf       CSP, headers, access_log off
├── scripts/                   build-wasm.sh · embed-wasm.mjs
└── docs/                      arquitectura · contratos · operación`;

const LIFECYCLE = [
  {
    time: "00:00:00",
    title: "Nace",
    text: "Se valida tamaño y texto plano, se extraen las citas >>N y el hilo se guarda como agregado con expires_at = created_at + 86 400.",
  },
  {
    time: "23:00:00",
    title: "Avisa",
    text: "El anillo pasa a ámbar; a los diez minutos, a coral. La cuenta atrás no se esconde: forma parte del mensaje.",
  },
  {
    time: "24:00:00",
    title: "Muere",
    text: "Redis borra la clave por TTL nativo. El worker barre el índice cada 30 s, verifica que no queden huérfanos y la API responde 410.",
  },
  {
    time: "después",
    title: "Solo queda el número",
    text: "La marca de secuencia distingue «existió y se purgó» (410) de «nunca existió» (404). No hay tombstone con contenido ni copia.",
  },
];

/* ------------------------------------------------------------------ */
/* Página                                                              */
/* ------------------------------------------------------------------ */

export function SystemPage() {
  const app = useApp();
  const activeThreads = app.threads.filter((thread) => thread.expires_at > app.now);
  const totalVoices = activeThreads.reduce((total, thread) => total + thread.posts.length, 0);
  const nextDeath = activeThreads
    .slice()
    .sort((a, b) => a.expires_at - b.expires_at || a.id - b.id)[0];
  const nextIn = nextDeath ? remainingSeconds(nextDeath.expires_at, app.now) : null;
  const usingWasm = app.engine.mode === "wasm";

  return (
    <div className="pb-12">
      <header className="pb-4 pt-2 sm:pt-6">
        <p className="kicker">
          Expediente técnico
          <span className="mx-2 text-bone-muted/40">/</span>
          v1.0
          <span className="mx-2 text-bone-muted/40">/</span>
          edición 2027
        </p>
        <h1 className="display-soft mt-5 max-w-[20ch] font-display text-[2.7rem] font-medium leading-[0.94] tracking-[-0.04em] text-bone sm:text-[3.9rem] xl:text-[4.4rem]">
          Todo lo que ves desaparece.
          <br />
          <em className="font-light italic text-bone/85">
            También lo que lo hace funcionar.
          </em>
        </h1>

        <div className="mt-7 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <p className="max-w-2xl text-[15px] leading-[1.82] text-bone-dim">
            ¿you? no es un foro con temporizador. Es un sistema diseñado
            alrededor de una única certeza: nada de lo que se publica debe
            seguir existiendo dentro de 24 horas. Sin cuentas ni rastreo, la
            honestidad no se pide: se garantiza con el diseño. Lo que estás
            leyendo ahora mismo es la demo local; el backend, el módulo WASM y
            el proxy reproducibles viven en este repositorio.
          </p>
          <div className="flex max-w-sm flex-wrap gap-2 self-start font-mono text-[9.5px] uppercase tracking-[0.12em] text-bone-muted lg:justify-end lg:self-end">
            {["Rust · Axum · Tokio", "Redis TTL 86 400 s", "WASM sin bindgen", "TypeScript estricto", "nginx sin access_log"].map(
              (item) => (
                <span key={item} className="rounded-full border border-line px-2.5 py-1">
                  {item}
                </span>
              )
            )}
          </div>
        </div>
      </header>

      {/* 01 — mapa ------------------------------------------------------ */}
      <section className="mt-14">
        <SectionHeading
          index="01"
          title="Mapa del sistema"
          note="Cuatro piezas y ninguna sabe quién eres. La única identidad es el contenido, y tiene fecha de caducidad."
        />
        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <InfoCard icon={<Globe size={16} strokeWidth={1.7} aria-hidden="true" />} kicker="Cliente" title="SPA tipada + WASM">
            React 19 y TypeScript estricto. El módulo Rust calcula ranking, TTL
            y grafo de citas; si el runtime no lo permite, entra un motor TS con
            las mismas fórmulas.
          </InfoCard>
          <InfoCard icon={<ShieldCheck size={16} strokeWidth={1.7} aria-hidden="true" />} kicker="Borde" title="nginx sin access_log">
            TLS, CSP estricta, nosniff y Referrer-Policy: no-referrer. Sirve la
            SPA y hace de proxy para <code className="font-mono text-[11.5px]">/api</code> y
            el WebSocket. Ni una línea de IP o User-Agent.
          </InfoCard>
          <InfoCard icon={<Server size={16} strokeWidth={1.7} aria-hidden="true" />} kicker="Núcleo" title="Axum + Tokio + Serde">
            API REST y WebSocket tipadas. Rate-limit en memoria por ventana
            deslizante. Worker de purga cada 30 s. Log estructurado con método,
            estado y duración; nada más.
          </InfoCard>
          <InfoCard icon={<Database size={16} strokeWidth={1.7} aria-hidden="true" />} kicker="Olvido" title="Redis con TTL nativo">
            Cada hilo es un agregado JSON con <code className="font-mono text-[11.5px]">SETEX</code>.
            El índice ZSET y el contador de secuencia también caducan. Sin
            adjuntos en esta fase; sin claves eternas.
          </InfoCard>
        </div>
        <div className="mt-4 rounded-2xl border border-line bg-bone/[0.015] px-5 py-4 text-[12.5px] leading-[1.75] text-bone-muted">
          <span className="text-bone-dim">Regla de resolución:</span> un id ausente por
          debajo de la marca de secuencia es <span className="font-mono text-coral">410 Gone</span>;
          por encima, <span className="font-mono text-sky">404 Not Found</span>. No se
          guarda ningún registro del contenido purgado: solo un contador que se
          desvanece tras 48 h sin actividad.
        </div>
      </section>

      {/* 02 — contratos ------------------------------------------------- */}
      <section className="mt-14">
        <SectionHeading
          index="02"
          title="Un contrato, tres implementaciones"
          note="Los mismos nombres snake_case en TypeScript, Rust y los JSON Schema de contracts/. Nada se valida dos veces con reglas distintas."
        />
        <div className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)]">
          <div className="overflow-hidden rounded-2xl border border-line">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line">
                    <th className="px-4 py-3 font-mono text-[9.5px] font-medium uppercase tracking-[0.16em] text-bone-muted">Método</th>
                    <th className="px-4 py-3 font-mono text-[9.5px] font-medium uppercase tracking-[0.16em] text-bone-muted">Ruta</th>
                    <th className="px-4 py-3 font-mono text-[9.5px] font-medium uppercase tracking-[0.16em] text-bone-muted">Contrato</th>
                  </tr>
                </thead>
                <tbody>
                  {ENDPOINTS.map((endpoint) => (
                    <tr key={endpoint.path} className="border-b border-line last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-3 align-top font-mono text-[10px] tracking-[0.08em]">
                        <span className={endpoint.method === "GET" ? "text-lime" : endpoint.method === "POST" ? "text-amber" : "text-sky"}>
                          {endpoint.method}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 align-top font-mono text-[11px] text-bone">
                        {endpoint.path}
                      </td>
                      <td className="px-4 py-3 align-top text-[12px] leading-[1.55] text-bone-muted">
                        {endpoint.detail}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <p className="kicker mb-2">Thread · 200 OK</p>
              <pre className="codeblock">{THREAD_JSON}</pre>
            </div>
            <div>
              <p className="kicker mb-2">Error uniforme · 4xx / 5xx</p>
              <pre className="codeblock">{ERROR_JSON}</pre>
            </div>
            <p className="text-[12px] leading-[1.7] text-bone-muted">
              La demo marca tus propios posts como{" "}
              <code className="font-mono text-[11px]">local</code>; la API nunca
              envía ese campo. Los contratos completos viven en{" "}
              <code className="font-mono text-[11px]">contracts/openapi.yaml</code>.
            </p>
          </div>
        </div>
      </section>

      {/* 03 — ciclo de vida -------------------------------------------- */}
      <section className="mt-14">
        <SectionHeading
          index="03"
          title="Un día entero, y ni un segundo más"
          note="El TTL es la única regla que no admite excepciones. No hay «destacar», «archivar» ni «recuperar»."
        />
        <div className="mt-6 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
          {LIFECYCLE.map((phase) => (
            <div key={phase.time} className="bg-ink-soft p-5 sm:p-6">
              <p className="font-mono text-[10px] tracking-[0.16em] text-lime">{phase.time}</p>
              <h3 className="mt-3 font-display text-[1.35rem] font-medium leading-none tracking-[-0.015em] text-bone">
                {phase.title}
              </h3>
              <p className="mt-3 text-[12.5px] leading-[1.72] text-bone-muted">{phase.text}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-3">
          <div className="bg-ink px-5 py-4">
            <p className="kicker text-[9px]">En esta pestaña</p>
            <p className="mt-1.5 font-mono text-[13px] text-bone tabular-nums">
              {activeThreads.length} hilos · {formatNumber(totalVoices)} voces
            </p>
          </div>
          <div className="bg-ink px-5 py-4">
            <p className="kicker text-[9px]">Próxima muerte</p>
            <p className="mt-1.5 font-mono text-[13px] text-bone tabular-nums">
              #{nextDeath?.id ?? "—"} · {nextIn === null ? "nada esperando" : formatCountdown(nextIn)}
            </p>
          </div>
          <div className="bg-ink px-5 py-4">
            <p className="kicker text-[9px]">Reloj</p>
            <p className="mt-1.5 font-mono text-[13px] text-bone tabular-nums">
              {formatCountdown(nextIn ?? 0)} hasta la próxima purga
            </p>
          </div>
        </div>
      </section>

      {/* 04 — seguridad ------------------------------------------------- */}
      <section className="mt-14">
        <SectionHeading
          index="04"
          title="Seguridad sin rastrear"
          note="Defensa por diseño, no por oscuridad: si algo funciona, puede auditarse; si algo sobra, no se recoge."
        />
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <InfoCard icon={<ShieldCheck size={16} strokeWidth={1.7} aria-hidden="true" />} kicker="Cabeceras" title="CSP que no se negocia">
            <pre className="codeblock whitespace-pre-wrap break-words text-[10.5px] leading-[1.75]">{CSP_HEADER}</pre>
            <p className="mt-3">
              <span className="font-mono text-[11px]">style-src</span> admite estilos
              en línea porque React pinta los anillos TTL y los acentos de sala
              con atributos <span className="font-mono text-[11px]">style</span>; los scripts,
              nunca. El build multi-asset usa{" "}
              <span className="font-mono text-[11px]">script-src 'self'</span>; para la
              demo de un solo archivo,{" "}
              <span className="font-mono text-[11px]">scripts/csp-hash.sh</span> calcula el
              SHA-256 del módulo embebido.
            </p>
          </InfoCard>
          <InfoCard kicker="Trazas" title="Cero logs de IP y User-Agent">
            nginx: <span className="font-mono text-[11px]">access_log off</span>; los errores
            tampoco incluyen los headers de la petición. El backend registra
            método, estado y duración, nada de rutas con ids ni cuerpos. El
            limitador solo maneja un hash efímero de la IP del proxy con sal
            rotativa; vive en memoria durante la ventana y se descarta.
          </InfoCard>
          <InfoCard kicker="XSS" title="El contenido es texto, no plantilla">
            No hay <span className="font-mono text-[11px]">innerHTML</span> en el cliente.
            El servidor valida texto plano, elimina caracteres de control y
            overrides bidi, limita a 1.200 caracteres y devuelve JSON. React
            escapa por construcción; las citas <span className="font-mono text-[11px]">&gt;&gt;N</span> se
            convierten en botones, nunca en HTML.
          </InfoCard>
          <InfoCard kicker="Abuso" title="Límite corto, memoria corta">
            Ventana deslizante de 60 s con 6 envíos por cubo anónimo y cooldown
            de 5 s en el cliente. Al pasarse, 429 con{" "}
            <span className="font-mono text-[11px]">Retry-After</span>. El compose usa una
            réplica; para escalar, el limitador se respalda en Redis con TTL.
            Cuerpo máximo 16 KiB.
          </InfoCard>
        </div>
      </section>

      {/* 05 — motor ------------------------------------------------------ */}
      <section className="mt-14">
        <SectionHeading
          index="05"
          title="El motor vive en tu navegador"
          note="17 KB de Rust compilado a wasm32-unknown-unknown, sin wasm-bindgen ni dependencias, embebidos en base64 dentro del bundle."
        />
        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
          <div className="rounded-2xl border border-line bg-bone/[0.02] p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-3">
              <span
                className="inline-flex items-center gap-2 rounded-full border border-line px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-[0.13em]"
                style={{ color: usingWasm ? "#d7ff5b" : "#ffb648" }}
              >
                <span className="dot-live" aria-hidden="true" />
                {usingWasm ? "WASM activo" : "Motor TS (respaldo)"}
              </span>
              <span className="kicker text-[9px]">
                {app.engine.mode} · ABI C · alloc/dealloc propios
              </span>
            </div>
            <p className="mt-4 text-[13px] leading-[1.75] text-bone-dim">
              El módulo expone ocho funciones puras. La web las llama pasando
              arrays por puntero en su propia memoria y recoge el resultado sin
              serialización:
            </p>
            <ul className="mt-4 grid gap-x-6 gap-y-2 font-mono text-[11px] text-bone-dim sm:grid-cols-2">
              {[
                "thread_tension()",
                "activity_score()",
                "rank_desc()",
                "ttl_remaining()",
                "ttl_phase()",
                "citation_degrees()",
                "extract_citations()",
                "ttl_seconds()",
              ].map((name) => (
                <li key={name} className="flex items-center gap-2">
                  <span className="h-1 w-1 rounded-full bg-lime" aria-hidden="true" />
                  {name}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[12.5px] leading-[1.72] text-bone-muted">
              Si el navegador bloquea WASM o la carga falla, la SPA usa un motor
              TypeScript con exactamente las mismas fórmulas. Las tres copias
              (WASM, TS y <span className="font-mono text-[11px]">backend/src/ranking.rs</span>)
              están cubiertas por pruebas.
            </p>
          </div>

          <div>
            <div className="mb-2 flex items-center gap-2">
              <Terminal size={14} strokeWidth={1.8} aria-hidden="true" className="text-bone-muted" />
              <p className="kicker">Construir y ejecutar</p>
            </div>
            <pre className="codeblock">{COMMANDS}</pre>
            <p className="mt-3 text-[12px] leading-[1.7] text-bone-muted">
              La demo ya lleva el <span className="font-mono text-[11px]">.wasm</span> embebido.
              Para regenerar la base64 tras tocar Rust:{" "}
              <span className="font-mono text-[11px]">bash scripts/build-wasm.sh</span>.
            </p>
          </div>
        </div>
      </section>

      {/* 06 — mapa de archivos ------------------------------------------ */}
      <section className="mt-14">
        <SectionHeading
          index="06"
          title="Árbol del repositorio"
          note="Un vistazo deliberadamente incompleto: los detalles están en docs/ y en contracts/."
        />
        <pre className="codeblock mt-6">{TREE}</pre>
        <div className="mt-6 flex flex-col items-start justify-between gap-5 rounded-2xl border border-line bg-bone/[0.02] p-5 sm:flex-row sm:items-center sm:p-6">
          <div>
            <p className="kicker flex items-center gap-2 text-lime">
              <Cpu size={13} strokeWidth={1.8} aria-hidden="true" />
              Fin del expediente
            </p>
            <p className="mt-2 font-display text-[1.5rem] font-medium leading-tight tracking-[-0.015em] text-bone">
              Lo que sigue vivo, está al otro lado.
            </p>
          </div>
          <a href="#/" className="btn-lime">
            Volver al tablero
            <ArrowUpRight size={15} strokeWidth={2} aria-hidden="true" />
          </a>
        </div>
      </section>
    </div>
  );
}
