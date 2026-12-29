import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Search, Wind, X } from "lucide-react";
import {
  ROOM_INFO,
  type FeedSort,
  type QuickFilter,
  type RoomSlug,
  type Thread,
} from "../types";
import { buildMetricsMap, sortThreads } from "../lib/metrics";
import { useApp } from "../state/AppStore";
import { ThreadCard } from "../components/ThreadCard";
import { ThreadComposer } from "../components/Composer";
import { cn } from "../utils/cn";

const SORT_OPTIONS: { value: FeedSort; label: string }[] = [
  { value: "recent", label: "Recientes" },
  { value: "activity", label: "Actividad" },
  { value: "tension", label: "Tensión" },
  { value: "expiring", label: "Por morir" },
];

const QUICK_OPTIONS: { value: QuickFilter; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "unanswered", label: "Sin responder" },
  { value: "conversation", label: "Con conversación" },
  { value: "dying", label: "Por expirar" },
];

function fold(value: string): string {
  return value
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function haystack(thread: Thread): string {
  return fold([thread.title, ...thread.posts.map((post) => post.body)].join(" "));
}

function matchesQuick(thread: Thread, quick: QuickFilter, now: number): boolean {
  if (quick === "all") return true;
  if (quick === "unanswered") return thread.reply_count === 0;
  if (quick === "conversation") return thread.reply_count >= 3;
  return Math.max(0, thread.expires_at - now) <= 7200;
}

export function FeedPage({ room }: { room: RoomSlug | null }) {
  const app = useApp();
  const [sort, setSort] = useState<FeedSort>("recent");
  const [quick, setQuick] = useState<QuickFilter>("all");
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(8);
  const searchRef = useRef<HTMLInputElement>(null);

  const activeThreads = useMemo(
    () => app.threads.filter((thread) => thread.expires_at > app.now),
    [app.threads, app.now]
  );

  const roomThreads = useMemo(
    () => (room ? activeThreads.filter((thread) => thread.room === room) : activeThreads),
    [activeThreads, room]
  );

  const foldedQuery = fold(query.trim());

  const baseThreads = useMemo(() => {
    if (!foldedQuery) return roomThreads;
    return roomThreads.filter((thread) => haystack(thread).includes(foldedQuery));
  }, [roomThreads, foldedQuery]);

  const quickCounts = useMemo<Record<QuickFilter, number>>(
    () => ({
      all: baseThreads.length,
      unanswered: baseThreads.filter((thread) => matchesQuick(thread, "unanswered", app.now)).length,
      conversation: baseThreads.filter((thread) => matchesQuick(thread, "conversation", app.now)).length,
      dying: baseThreads.filter((thread) => matchesQuick(thread, "dying", app.now)).length,
    }),
    [baseThreads, app.now]
  );

  const quickThreads = useMemo(
    () => baseThreads.filter((thread) => matchesQuick(thread, quick, app.now)),
    [baseThreads, quick, app.now]
  );

  const metrics = useMemo(
    () => buildMetricsMap(quickThreads, app.engine, app.now),
    [quickThreads, app.engine, app.now]
  );

  const sorted = useMemo(
    () => sortThreads(quickThreads, metrics, app.engine, sort),
    [quickThreads, metrics, app.engine, sort]
  );

  // El más caliente del feed actual (sin depender del orden elegido).
  const hotId = useMemo(() => {
    let bestId: number | null = null;
    let bestScore = 0;
    for (const thread of quickThreads) {
      const score = metrics.get(thread.id)?.tension ?? 0;
      if (score > bestScore) {
        bestScore = score;
        bestId = thread.id;
      }
    }
    return bestScore >= 35 ? bestId : null;
  }, [quickThreads, metrics]);

  const visibleThreads = sorted.slice(0, visibleCount);

  useEffect(() => {
    setVisibleCount(8);
  }, [sort, query, quick, room]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || target?.isContentEditable) return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const hasLocalFilters = query.trim().length > 0 || quick !== "all";
  const clearFilters = () => {
    setQuery("");
    setQuick("all");
  };

  const roomInfo = room ? ROOM_INFO[room] : null;
  const accent = roomInfo?.accent ?? "#d7ff5b";

  let emptyTitle = "Nada que leer con esos filtros.";
  let emptyCopy = "Quita algún filtro o asómate a otra sala. Lo que no está, ya no existe.";
  if (activeThreads.length === 0) {
    emptyTitle = "El tablero está en silencio.";
    emptyCopy = "Todo lo que había ya expiró. Escribe la primera voz y empieza la cuenta atrás.";
  } else if (foldedQuery) {
    emptyTitle = "Nada coincide.";
    emptyCopy = "Prueba con otra palabra. Solo buscamos en lo que sigue vivo.";
  }

  return (
    <div className="pb-4">
      {roomInfo ? (
        <section className="relative overflow-hidden pb-7 pt-7 sm:pb-8 sm:pt-9">
          <div className="relative z-10">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="kicker inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: accent }}
                />
                Sala /{roomInfo.slug}
              </p>
              <a
                href="#/"
                className="kicker inline-flex items-center gap-1.5 transition-colors hover:text-bone"
              >
                <ArrowLeft size={12} strokeWidth={1.8} aria-hidden="true" />
                Volver al tablero
              </a>
            </div>
            <h1 className="display-soft mt-4 font-display text-[2.8rem] font-medium leading-[0.95] tracking-[-0.04em] text-bone sm:text-[3.7rem]">
              {roomInfo.name}
              <span style={{ color: accent }}>.</span>
            </h1>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
              <p className="max-w-xl text-[14.5px] leading-[1.72] text-bone-dim">
                {roomInfo.description}
              </p>
              <p className="shrink-0 font-display text-[1.05rem] italic text-bone-muted sm:pb-1">
                «{roomInfo.tagline}»
              </p>
            </div>
          </div>
        </section>
      ) : (
        <section className="relative overflow-hidden pb-7 pt-7 sm:pb-8 sm:pt-10">
          <div className="hero-grid" aria-hidden="true" />
          <span className="hero-mark hidden sm:block" aria-hidden="true">
            ¿?
          </span>
          <div className="relative z-10">
            <p className="kicker flex flex-wrap items-center gap-2">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-lime"
              />
              Tablero abierto
              <span className="text-bone-muted/40">/</span>
              edición 2027
            </p>
            <div className="mt-5 flex flex-col gap-6 xl:flex-row xl:items-end xl:justify-between xl:gap-10">
              <h1 className="display-soft max-w-[15ch] font-display text-[2.7rem] font-medium leading-[0.96] tracking-[-0.038em] text-bone sm:text-[3.7rem] xl:text-[4rem]">
                Lo que pasa,
                <br />
                <em className="font-light italic text-bone/85">mientras pasa.</em>
              </h1>
              <div className="max-w-[19rem] xl:pb-1.5">
                <p className="text-[14px] leading-[1.75] text-bone-dim sm:text-[15px]">
                  Un tablero anónimo donde todo se borra en 24 horas. Sin
                  cuentas. Sin rastro. Sin segunda oportunidad.
                </p>
                <div className="mt-4 flex flex-wrap gap-2 font-mono text-[9.5px] uppercase tracking-[0.12em] text-bone-muted">
                  <span className="rounded-full border border-line px-2.5 py-1">
                    TTL 86 400 s
                  </span>
                  <span className="rounded-full border border-line px-2.5 py-1">
                    0 cookies
                  </span>
                  <span className="rounded-full border border-line px-2.5 py-1">
                    Purga física
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      <ThreadComposer key={room ?? "home"} defaultRoom={room ?? "desahogo"} />

      <section className="mt-10 sm:mt-12" aria-label="Hilos activos">
        <div className="border-b border-line pb-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="kicker flex items-center gap-2">
                <span className="dot-live" aria-hidden="true" />
                En directo
              </p>
              <h2 className="mt-2 font-display text-[1.9rem] font-medium leading-none tracking-[-0.02em] text-bone">
                Hilos activos{" "}
                <span className="font-sans text-[12px] font-normal tracking-normal text-bone-muted tabular-nums">
                  ({baseThreads.length})
                </span>
              </h2>
            </div>

            <div
              role="group"
              aria-label="Ordenar hilos"
              className="flex flex-wrap items-center gap-1 rounded-2xl border border-line bg-ink-soft/60 p-1 sm:rounded-full"
            >
              {SORT_OPTIONS.map((option) => {
                const active = option.value === sort;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setSort(option.value)}
                    aria-pressed={active}
                    className={cn(
                      "cursor-pointer rounded-full px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.11em] transition-colors",
                      active
                        ? "bg-bone text-ink"
                        : "text-bone-muted hover:text-bone"
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="kicker mr-1 hidden sm:inline">Filtros</span>
              {QUICK_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="chip"
                  data-active={quick === option.value}
                  aria-pressed={quick === option.value}
                  onClick={() => setQuick(option.value)}
                >
                  {option.label}
                  <span className="tabular-nums opacity-60">{quickCounts[option.value]}</span>
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-[262px]">
              <Search
                size={14}
                strokeWidth={1.8}
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-bone-muted"
              />
              <input
                ref={searchRef}
                type="text"
                inputMode="search"
                autoComplete="off"
                spellCheck="false"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar en lo que sigue vivo…"
                aria-label="Buscar hilos activos"
                className="field py-2 pl-9 pr-11 text-[13px] placeholder:text-[12.5px]"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2.5 top-1/2 grid h-6 w-6 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-bone-muted transition-colors hover:bg-bone/[0.06] hover:text-bone"
                >
                  <X size={13} strokeWidth={1.9} aria-hidden="true" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-line px-1.5 py-0.5 font-mono text-[9px] text-bone-muted sm:block">
                  /
                </kbd>
              )}
            </div>
          </div>
        </div>

        {sorted.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-line px-6 py-12 text-center">
            <Wind
              size={22}
              strokeWidth={1.5}
              aria-hidden="true"
              className="mx-auto text-bone-muted"
            />
            <h3 className="mt-4 font-display text-[1.9rem] font-medium leading-tight tracking-[-0.02em] text-bone">
              {emptyTitle}
            </h3>
            <p className="mx-auto mt-2 max-w-sm text-[13.5px] leading-[1.7] text-bone-dim">
              {emptyCopy}
            </p>
            {hasLocalFilters && activeThreads.length > 0 && (
              <button type="button" onClick={clearFilters} className="btn-line mt-6">
                Quitar filtros
              </button>
            )}
          </div>
        ) : (
          <div className="mt-1">
            {visibleThreads.map((thread) => (
              <ThreadCard
                key={thread.id}
                thread={thread}
                metrics={metrics.get(thread.id)!}
                now={app.now}
                hot={thread.id === hotId}
              />
            ))}
          </div>
        )}

        {sorted.length > visibleThreads.length && (
          <button
            type="button"
            className="btn-line mt-7 w-full"
            onClick={() => setVisibleCount((count) => count + 8)}
          >
            Ver {Math.min(8, sorted.length - visibleThreads.length)} hilos más
          </button>
        )}

        {sorted.length > 0 && visibleThreads.length >= sorted.length && (
          <p className="kicker mt-7 text-center text-[9px] tracking-[0.14em]">
            Fin de lo que sigue vivo · lo demás ya se borró
          </p>
        )}
      </section>
    </div>
  );
}
