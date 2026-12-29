import { useMemo } from "react";
import { BookOpen, LayoutGrid } from "lucide-react";
import {
  ROOM_INFO,
  ROOM_SLUGS,
  type RoomSlug,
} from "../types";
import type { Route } from "../routes";
import {
  TTL_COLORS,
  formatCountdown,
  formatNumber,
  remainingSeconds,
  ttlTone,
} from "../lib/format";
import { buildCitationGraph } from "../lib/metrics";
import { useApp } from "../state/AppStore";
import { cn } from "../utils/cn";

/* ------------------------------------------------------------------ */
/* Cabecera                                                            */
/* ------------------------------------------------------------------ */

export function TopBar({ routeName }: { routeName: Route["name"] }) {
  const app = useApp();
  const boardActive = routeName === "feed" || routeName === "thread";
  const systemActive = routeName === "system";
  const activeCount = app.threads.filter((thread) => thread.expires_at > app.now).length;

  function closeTransient() {
    app.closePreview();
    if (app.focusMode) app.setFocusMode(false);
  }

  return (
    <header className="glass sticky top-0 z-40">
      <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-3 px-5 sm:px-8">
        <a
          href="#/"
          onClick={closeTransient}
          className="inline-flex shrink-0 items-baseline rounded-sm"
          aria-label="¿you? — ir al tablero"
        >
          <span className="font-display text-[1.7rem] font-semibold leading-none tracking-[-0.05em] text-bone">
            <span className="text-lime">¿</span>you<span className="text-lime">?</span>
          </span>
          <sup className="ml-2 hidden font-mono text-[8.5px] font-medium uppercase tracking-[0.2em] text-bone-muted sm:inline">
            2027
          </sup>
        </a>

        {app.focusMode ? (
          <>
            <span className="kicker hidden items-center gap-2 text-lime sm:inline-flex">
              <BookOpen size={13} strokeWidth={1.8} aria-hidden="true" />
              Lectura enfocada
            </span>
            <button
              type="button"
              className="btn-line px-3.5 py-2 text-[11px]"
              onClick={() => app.setFocusMode(false)}
            >
              Salir del foco
              <kbd className="rounded border border-line px-1 font-mono text-[9px] text-bone-muted">
                Esc
              </kbd>
            </button>
          </>
        ) : (
          <>
            <nav
              className="hidden items-center gap-1 md:flex"
              aria-label="Navegación principal"
            >
              <a
                href="#/"
                onClick={closeTransient}
                aria-current={boardActive ? "page" : undefined}
                className={cn(
                  "rounded-full px-3.5 py-2 font-mono text-[10px] uppercase tracking-[0.16em] transition-colors",
                  boardActive
                    ? "bg-bone/[0.07] text-bone"
                    : "text-bone-muted hover:text-bone"
                )}
              >
                Tablero
              </a>
              <a
                href="#/sistema"
                onClick={closeTransient}
                aria-current={systemActive ? "page" : undefined}
                className={cn(
                  "rounded-full px-3.5 py-2 font-mono text-[10px] uppercase tracking-[0.16em] transition-colors",
                  systemActive
                    ? "bg-bone/[0.07] text-bone"
                    : "text-bone-muted hover:text-bone"
                )}
              >
                Sistema
              </a>
            </nav>

            <div className="flex items-center gap-3 sm:gap-4">
              <a
                href="#/sistema"
                onClick={closeTransient}
                aria-current={systemActive ? "page" : undefined}
                className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-muted transition-colors hover:text-bone md:hidden"
              >
                Sistema
              </a>
              <span
                className="hidden items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-muted xl:inline-flex"
                title="Los datos de esta demo viven en tu pestaña y se purgan a las 24 h"
              >
                <span className="dot-live" aria-hidden="true" />
                {activeCount} {activeCount === 1 ? "hilo vivo" : "hilos vivos"}
              </span>
              <span
                className="inline-flex items-center gap-2 rounded-full border border-line px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-dim"
                title="Demo local: lo que escribes no sale de esta pestaña"
              >
                <span className="dot-live" aria-hidden="true" />
                Demo local
              </span>
            </div>
          </>
        )}
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Salas en móvil / tablet                                             */
/* ------------------------------------------------------------------ */

export function MobileRooms({ activeRoom }: { activeRoom: RoomSlug | null | undefined }) {
  return (
    <nav
      aria-label="Salas"
      className="sticky top-16 z-30 border-b border-line bg-ink/88 backdrop-blur-xl xl:hidden"
    >
      <div className="mx-auto flex max-w-[1400px] items-center gap-2 overflow-x-auto px-5 py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-8">
        <a
          href="#/"
          className="chip"
          data-active={activeRoom === null}
          aria-current={activeRoom === null ? "page" : undefined}
        >
          <LayoutGrid size={11} strokeWidth={1.9} aria-hidden="true" />
          Todo
        </a>
        {ROOM_SLUGS.map((slug) => {
          const info = ROOM_INFO[slug];
          const active = activeRoom === slug;
          return (
            <a
              key={slug}
              href={`#/${slug}`}
              className="chip"
              data-active={active}
              aria-current={active ? "page" : undefined}
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: active ? "#080907" : info.accent }}
              />
              /{slug}
            </a>
          );
        })}
      </div>
    </nav>
  );
}

/* ------------------------------------------------------------------ */
/* Rail izquierdo                                                      */
/* ------------------------------------------------------------------ */

export function LeftRail({ activeRoom }: { activeRoom: RoomSlug | null | undefined }) {
  const app = useApp();
  const active = app.threads.filter((thread) => thread.expires_at > app.now);
  const sessionSeconds = Math.max(0, app.now - app.sessionStartedAt);

  const counts = new Map<RoomSlug, number>();
  for (const slug of ROOM_SLUGS) counts.set(slug, 0);
  for (const thread of active) counts.set(thread.room, (counts.get(thread.room) ?? 0) + 1);

  return (
    <div className="space-y-8">
      <section>
        <p className="kicker">Salas</p>
        <nav className="mt-3 space-y-0.5" aria-label="Salas del tablero">
          <a
            href="#/"
            aria-current={activeRoom === null ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px] transition-colors",
              activeRoom === null
                ? "bg-bone/[0.07] text-bone"
                : "text-bone-dim hover:bg-bone/[0.04] hover:text-bone"
            )}
          >
            <LayoutGrid size={14} strokeWidth={1.8} aria-hidden="true" />
            <span className="flex-1">Todos los hilos</span>
            <span className="font-mono text-[10px] text-bone-muted tabular-nums">{active.length}</span>
          </a>
          {ROOM_SLUGS.map((slug) => {
            const info = ROOM_INFO[slug];
            const isActive = activeRoom === slug;
            return (
              <a
                key={slug}
                href={`#/${slug}`}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px] transition-colors",
                  isActive
                    ? "bg-bone/[0.07] text-bone"
                    : "text-bone-dim hover:bg-bone/[0.04] hover:text-bone"
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: info.accent }}
                />
                <span className="flex-1 font-mono text-[12px] tracking-[0.02em]">/{slug}</span>
                <span className="font-mono text-[10px] text-bone-muted tabular-nums">
                  {counts.get(slug) ?? 0}
                </span>
              </a>
            );
          })}
        </nav>
      </section>

      <section>
        <p className="kicker">Tu sesión</p>
        <div className="mt-3 rounded-2xl border border-line bg-bone/[0.02] p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">
              Anónimo
            </span>
            <span className="dot-live" aria-hidden="true" />
          </div>
          <p className="mt-2.5 text-[12.5px] leading-[1.65] text-bone-muted">
            Sin cuenta, sin cookies, sin nombre. Lo que escribas vive hasta que
            le toque morir.
          </p>
          <div className="mt-3.5 flex items-center justify-between border-t border-line pt-3 font-mono text-[9.5px] text-bone-muted">
            <span>En esta pestaña</span>
            <span className="text-bone-dim tabular-nums">
              {formatCountdown(sessionSeconds)}
            </span>
          </div>
        </div>
      </section>

      <section>
        <p className="kicker">Atajos</p>
        <dl className="mt-3 space-y-2.5 text-[12px] text-bone-muted">
          <div className="flex items-center justify-between gap-3">
            <dt>Buscar en hilos activos</dt>
            <dd>
              <kbd className="rounded border border-line bg-bone/[0.03] px-1.5 py-0.5 font-mono text-[9px] text-bone-dim">
                /
              </kbd>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt>Cerrar vista previa / foco</dt>
            <dd>
              <kbd className="rounded border border-line bg-bone/[0.03] px-1.5 py-0.5 font-mono text-[9px] text-bone-dim">
                Esc
              </kbd>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt>Publicar</dt>
            <dd>
              <kbd className="rounded border border-line bg-bone/[0.03] px-1.5 py-0.5 font-mono text-[9px] text-bone-dim">
                ⌘/Ctrl + ↵
              </kbd>
            </dd>
          </div>
        </dl>
      </section>

      <p className="kicker text-[9px] leading-[1.8] tracking-[0.12em]">
        0 cookies · 0 analítica · 0 peticiones a terceros
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Rail derecho                                                        */
/* ------------------------------------------------------------------ */

function PulseStat({ value, label }: { value: number; label: string }) {
  return (
    <div className="bg-ink-soft px-4 py-3.5">
      <p className="font-display text-[2rem] font-medium leading-none tracking-[-0.03em] text-bone">
        {formatNumber(value)}
      </p>
      <p className="kicker mt-2 text-[9px]">{label}</p>
    </div>
  );
}

const HOUSE_RULES = [
  "Todo nace con fecha de muerte: 24 horas, ni un segundo más. Cuando toca, se borra de verdad.",
  "Nadie tiene nombre. No hay cuentas, ni perfiles, ni historial que seguir.",
  "El HTML no se ejecuta. El texto se lee; no se interpreta.",
];

export function RightRail() {
  const app = useApp();
  const active = app.threads.filter((thread) => thread.expires_at > app.now);
  const graph = useMemo(
    () => buildCitationGraph(app.threads, app.engine),
    [app.threads, app.engine]
  );

  const totalVoices = active.reduce((total, thread) => total + thread.posts.length, 0);
  const totalReplies = active.reduce((total, thread) => total + thread.reply_count, 0);

  const roomCounts = ROOM_SLUGS.map((slug) => ({
    slug,
    count: active.filter((thread) => thread.room === slug).length,
  }));
  const maxRoomCount = Math.max(1, ...roomCounts.map((room) => room.count));

  const nextDeaths = active
    .slice()
    .sort((a, b) => a.expires_at - b.expires_at || a.id - b.id)
    .slice(0, 3);

  return (
    <div className="space-y-8">
      <section aria-label="Pulso del tablero">
        <div className="flex items-center justify-between gap-3">
          <p className="kicker inline-flex items-center gap-2">
            <span className="dot-live" aria-hidden="true" />
            Pulso del tablero
          </p>
          <span className="kicker text-[9px]">ahora</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line">
          <PulseStat value={active.length} label="Hilos vivos" />
          <PulseStat value={totalVoices} label="Voces activas" />
          <PulseStat value={totalReplies} label="Respuestas" />
          <PulseStat value={graph.processed} label="Citas resueltas" />
        </div>
      </section>

      <section>
        <p className="kicker">Salas</p>
        <div className="mt-3.5 space-y-3">
          {roomCounts.map(({ slug, count }) => {
            const info = ROOM_INFO[slug];
            return (
              <a key={slug} href={`#/${slug}`} className="group block">
                <div className="flex items-center justify-between gap-3 font-mono text-[10.5px]">
                  <span className="inline-flex items-center gap-2 text-bone-dim transition-colors group-hover:text-bone">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: info.accent }}
                    />
                    /{slug}
                  </span>
                  <span className="text-bone-muted tabular-nums transition-colors group-hover:text-bone">
                    {count}
                  </span>
                </div>
                <div className="mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-bone/[0.07]">
                  <div
                    className="h-full rounded-full transition-[width] duration-700"
                    style={{
                      width: `${(count / maxRoomCount) * 100}%`,
                      backgroundColor: info.accent,
                    }}
                  />
                </div>
              </a>
            );
          })}
        </div>
      </section>

      <section>
        <p className="kicker">A punto de irse</p>
        {nextDeaths.length === 0 ? (
          <p className="mt-3 text-[12.5px] leading-relaxed text-bone-muted">
            No queda nada por expirar. El tablero está en silencio.
          </p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {nextDeaths.map((thread) => {
              const remaining = remainingSeconds(thread.expires_at, app.now);
              return (
                <a
                  key={thread.id}
                  href={`#/hilo/${thread.id}`}
                  className="block rounded-2xl border border-line bg-bone/[0.018] p-3.5 transition-colors hover:border-line-strong hover:bg-bone/[0.035]"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[9.5px] uppercase tracking-[0.12em]">
                    <span className="text-bone-muted">
                      #{thread.id} · /{thread.room}
                    </span>
                    <span
                      className="tabular-nums"
                      style={{ color: TTL_COLORS[ttlTone(remaining)] }}
                    >
                      {formatCountdown(remaining)}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-2 font-display text-[1.02rem] font-medium leading-[1.25] tracking-[-0.01em] text-bone">
                    {thread.title}
                  </p>
                </a>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <p className="kicker">Reglas de la casa</p>
        <ol className="mt-3.5 space-y-3.5">
          {HOUSE_RULES.map((rule, index) => (
            <li key={rule} className="flex gap-3">
              <span className="font-mono text-[10px] leading-[1.7] text-lime">
                0{index + 1}
              </span>
              <p className="text-[12.5px] leading-[1.65] text-bone-dim">{rule}</p>
            </li>
          ))}
        </ol>
        <a
          href="#/sistema"
          className="link-underline mt-4 inline-flex font-mono text-[10px] uppercase tracking-[0.14em] text-bone-muted"
        >
          Cómo funciona el sistema
        </a>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pie                                                                 */
/* ------------------------------------------------------------------ */

export function Footer() {
  return (
    <footer className="mt-16 border-t border-line">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-6 px-5 py-9 sm:flex-row sm:items-start sm:justify-between sm:px-8">
        <div className="max-w-sm">
          <span className="font-display text-[1.4rem] font-semibold leading-none tracking-[-0.05em] text-bone">
            <span className="text-lime">¿</span>you<span className="text-lime">?</span>
          </span>
          <p className="mt-3 text-[12.5px] leading-[1.7] text-bone-muted">
            Un tablero para decir y olvidar. Esta demo vive entera en tu
            pestaña; aun así, todo se purga a las 24 horas.
          </p>
        </div>
        <nav
          aria-label="Enlaces del pie"
          className="flex max-w-md flex-wrap gap-x-5 gap-y-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-muted"
        >
          <a href="#/" className="transition-colors hover:text-bone">
            Tablero
          </a>
          <a href="#/sistema" className="transition-colors hover:text-bone">
            Sistema
          </a>
          <a href="#/hilo/1044" className="transition-colors hover:text-coral">
            Ejemplo 410
          </a>
          <a href="#/hilo/99999" className="transition-colors hover:text-sky">
            Ejemplo 404
          </a>
        </nav>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-[1400px] flex-wrap justify-between gap-2 px-5 py-4 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-muted/70 sm:px-8">
          <span>© 2027 ¿you? · sin cuentas · sin cookies · sin analítica</span>
          <span>TTL 86 400 s · purga física</span>
        </div>
      </div>
    </footer>
  );
}
