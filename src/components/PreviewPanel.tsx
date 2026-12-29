import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, Eye, MessageCircle, Pin, Quote, X } from "lucide-react";
import { ROOM_INFO, type Post, type Thread } from "../types";
import {
  TTL_COLORS,
  formatCountdown,
  formatTime,
  remainingSeconds,
  timeAgo,
  ttlTone,
} from "../lib/format";
import { computeThreadMetrics } from "../lib/metrics";
import { useApp } from "../state/AppStore";
import { cn } from "../utils/cn";
import { RoomTag } from "./RoomTag";
import { RichText } from "./RichText";
import { TtlBar } from "./Ttl";

/* ------------------------------------------------------------------ */
/* Piezas internas                                                     */
/* ------------------------------------------------------------------ */

function PreviewSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-3">
      <span className="sr-only">Cargando vista previa…</span>
      <div className="skeleton h-2.5 w-24" />
      <div className="skeleton h-7 w-4/5" />
      <div className="space-y-2 pt-1">
        <div className="skeleton h-3 w-full" />
        <div className="skeleton h-3 w-full" />
        <div className="skeleton h-3 w-3/5" />
      </div>
      <div className="skeleton h-20 w-full rounded-xl" />
      <div className="skeleton h-9 w-full rounded-full" />
    </div>
  );
}

function PreviewError({ code }: { code: 404 | 410 }) {
  const gone = code === 410;
  const color = gone ? TTL_COLORS[2] : "#9cc1ff";
  return (
    <div role="status" className="fade-in">
      <p className="kicker" style={{ color }}>
        HTTP {code} · {gone ? "GONE" : "NOT FOUND"}
      </p>
      <div className="mt-4 flex items-end gap-3">
        <span
          className="font-display text-[3.6rem] font-semibold leading-[0.8] tracking-[-0.04em]"
          style={{ color }}
        >
          {code}
        </span>
        <h3 className="font-display text-[1.55rem] leading-[1.02] tracking-[-0.02em] text-bone">
          {gone ? (
            <>
              Esto existió.
              <br />
              <em className="font-light italic">Ya no.</em>
            </>
          ) : (
            <>
              Nadie escribió
              <br />
              <em className="font-light italic">esto.</em>
            </>
          )}
        </h3>
      </div>
      <p className="mt-4 text-[13.5px] leading-[1.7] text-bone-dim">
        {gone
          ? "El TTL de 24 h se cumplió y la purga fue física. No hay archivo, no hay copia, no hay botón para recuperarlo."
          : "El número no pertenece a ninguna voz activa ni a ninguna voz que alguna vez existiera."}
      </p>
      <div className="mt-5 rounded-xl border border-line bg-ink/40 px-3.5 py-3 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-muted">
        TTL 86 400 s · purga física · sin copia
      </div>
      {gone && (
        <p className="mt-3 text-[12px] leading-relaxed text-bone-muted">
          La cita apunta al vacío. Es lo más honesto que tiene este tablero.
        </p>
      )}
    </div>
  );
}

function MiniStat({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="min-w-0 border-r border-line px-3 py-2.5 last:border-r-0">
      <span className="kicker flex items-center gap-1.5 text-[9px]">
        {icon}
        {label}
      </span>
      <span className="mt-1 block font-mono text-[15px] text-bone tabular-nums">{value}</span>
    </div>
  );
}

function ThreadTtlCard({ thread, now }: { thread: Thread; now: number }) {
  const remaining = remainingSeconds(thread.expires_at, now);
  const tone = ttlTone(remaining);
  const color = TTL_COLORS[tone];
  return (
    <div className="rounded-xl border border-line bg-ink/40 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <span className="kicker">Le quedan</span>
        <span
          className="font-mono text-[1.35rem] leading-none tracking-[-0.02em] tabular-nums"
          style={{ color }}
        >
          {formatCountdown(remaining)}
        </span>
      </div>
      <TtlBar expiresAt={thread.expires_at} now={now} className="mt-3" />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[9.5px] text-bone-muted">
        <span>Muere a las {formatTime(thread.expires_at)}</span>
        <span>24 h desde su apertura</span>
      </div>
    </div>
  );
}

function ThreadPreview({ thread }: { thread: Thread }) {
  const app = useApp();
  const op = thread.posts[0];
  const metrics = computeThreadMetrics(thread, app.engine, app.now);

  return (
    <div className="fade-in">
      <div className="flex items-center justify-between gap-3 font-mono text-[10px] uppercase tracking-[0.14em]">
        <span className="text-bone-muted">
          Hilo <span className="text-bone">#{thread.id}</span>
        </span>
        <RoomTag room={thread.room} />
      </div>

      <h3 className="mt-3 font-display text-[1.7rem] font-medium leading-[1.05] tracking-[-0.022em] text-bone">
        <a
          href={`#/hilo/${thread.id}`}
          className="decoration-bone/30 underline-offset-[6px] hover:underline"
          onClick={app.closePreview}
        >
          {thread.title}
        </a>
      </h3>

      <RichText body={op.body} className="mt-3 text-[14px] leading-[1.72] text-bone-dim" />

      <div className="mt-4 flex overflow-hidden rounded-xl border border-line bg-ink/30">
        <MiniStat
          icon={<MessageCircle size={11} strokeWidth={1.8} aria-hidden="true" />}
          label="Respuestas"
          value={String(thread.reply_count)}
        />
        <MiniStat
          icon={<Quote size={11} strokeWidth={1.8} aria-hidden="true" />}
          label="Citas"
          value={String(metrics.citations)}
        />
        <MiniStat
          icon={<Eye size={11} strokeWidth={1.8} aria-hidden="true" />}
          label="Tensión"
          value={String(Math.round(metrics.tension))}
        />
      </div>

      <div className="mt-4">
        <ThreadTtlCard thread={thread} now={app.now} />
      </div>

      <p className="mt-3 font-mono text-[10px] text-bone-muted">
        Abierto {timeAgo(thread.created_at, app.now)} · última voz{" "}
        {timeAgo(thread.last_activity_at, app.now, true)}
      </p>

      <a
        href={`#/hilo/${thread.id}`}
        className="btn-lime mt-4 w-full"
        onClick={app.closePreview}
      >
        Abrir hilo
        <ArrowUpRight size={15} strokeWidth={2} aria-hidden="true" />
      </a>
    </div>
  );
}

function PostPreview({ post, thread }: { post: Post; thread: Thread }) {
  const app = useApp();
  const accent = ROOM_INFO[thread.room].accent;

  return (
    <div className="fade-in">
      <div className="flex items-center justify-between gap-3 font-mono text-[10px] uppercase tracking-[0.14em]">
        <span className="text-bone-muted">
          {post.is_op ? "Apertura" : "Respuesta"}{" "}
          <span className="tabular-nums" style={{ color: accent }}>
            #{post.id}
          </span>
        </span>
        <RoomTag room={post.room} />
      </div>

      <a
        href={`#/hilo/${thread.id}`}
        className="mt-2.5 block font-display text-[1.08rem] font-medium leading-[1.25] tracking-[-0.01em] text-bone-dim decoration-bone/25 underline-offset-[5px] transition-colors hover:text-bone hover:underline"
        onClick={app.closePreview}
      >
        En «{thread.title}»
      </a>

      <blockquote
        className="mt-4 border-l-2 pl-3.5"
        style={{ borderColor: `${accent}66` }}
      >
        <RichText body={post.body} className="text-[14px] leading-[1.75] text-bone" />
      </blockquote>

      <p className="mt-3.5 font-mono text-[10px] tracking-[0.04em] text-bone-muted">
        Escrita {timeAgo(post.created_at, app.now)} · muere con el hilo
      </p>

      <div className="mt-4">
        <ThreadTtlCard thread={thread} now={app.now} />
      </div>

      <a
        href={`#/hilo/${thread.id}`}
        className="btn-line mt-4 w-full"
        onClick={app.closePreview}
      >
        Ver en su hilo
        <ArrowUpRight size={15} strokeWidth={1.9} aria-hidden="true" />
      </a>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

export function PreviewPanel({ className }: { className?: string }) {
  const app = useApp();
  const target = app.preview?.target ?? null;
  const targetKey = target ? `${target.kind}:${target.id}` : "";
  const [settledKey, setSettledKey] = useState("");

  // Simula el tiempo de resolución de una vista previa real (fetch corto).
  // Si el target no cambia (p. ej. llega un ranking nuevo), no parpadea.
  useEffect(() => {
    if (!targetKey) return;
    setSettledKey("");
    const timer = window.setTimeout(() => setSettledKey(targetKey), 170);
    return () => window.clearTimeout(timer);
  }, [targetKey]);

  if (!app.preview || !target) return null;

  const loading = settledKey !== targetKey;
  const pinned = app.preview.pinned;

  let body: ReactNode = null;
  if (!loading) {
    if (target.kind === "thread") {
      const thread = app.getThread(target.id);
      const state = app.threadState(target.id);
      body = thread
        ? <ThreadPreview thread={thread} />
        : <PreviewError code={state === "gone" ? 410 : 404} />;
    } else {
      const resolved = app.getPost(target.id);
      const state = app.postState(target.id);
      body = resolved ? (
        <PostPreview post={resolved.post} thread={resolved.thread} />
      ) : (
        <PreviewError code={state === "gone" ? 410 : 404} />
      );
    }
  }

  return (
    <section
      aria-label="Vista previa"
      onMouseEnter={() => app.setPanelHover(true)}
      onMouseLeave={() => app.setPanelHover(false)}
      className={cn(
        "panel-solid flex min-h-0 flex-col overflow-hidden rounded-2xl shadow-panel",
        className
      )}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
        <span className="kicker inline-flex items-center gap-2 text-bone-dim">
          <Eye size={13} strokeWidth={1.8} aria-hidden="true" />
          Vista previa
          {pinned && (
            <span className="inline-flex items-center gap-1 rounded-full border border-lime/25 bg-lime/[0.08] px-1.5 py-0.5 text-[9px] tracking-[0.1em] text-lime">
              <Pin size={9} strokeWidth={2} aria-hidden="true" />
              Fijada
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={app.closePreview}
          aria-label="Cerrar vista previa"
          className="grid h-7 w-7 cursor-pointer place-items-center rounded-full border border-line text-bone-muted transition-colors hover:border-line-strong hover:text-bone"
        >
          <X size={14} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5">
        {loading ? <PreviewSkeleton /> : body}
      </div>

      <footer className="shrink-0 border-t border-line px-4 py-2.5">
        <p className="kicker text-[9px] tracking-[0.12em]">
          Sin recarga · resuelto en tu navegador
        </p>
      </footer>
    </section>
  );
}

/**
 * Envoltorio para cuando la vista previa no cabe en la columna lateral:
 * - móvil/tablet: hoja inferior con backdrop;
 * - modo lectura enfocada en escritorio: panel flotante arriba-derecha.
 */
export function PreviewOverlay() {
  const app = useApp();
  if (!app.preview) return null;

  const floating = app.isDesktop && app.focusMode;
  if (floating) {
    return (
      <div className="float-in fixed right-6 top-24 z-50 hidden w-[380px] lg:block">
        <PreviewPanel className="max-h-[calc(100vh-8rem)]" />
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Vista previa"
    >
      <button
        type="button"
        aria-label="Cerrar vista previa"
        className="fade-in absolute inset-0 cursor-default bg-black/65 backdrop-blur-[3px]"
        onClick={app.closePreview}
      />
      <div className="sheet-up relative flex w-full max-w-lg flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl">
        <PreviewPanel className="max-h-[84vh] rounded-b-none rounded-t-2xl sm:rounded-2xl" />
      </div>
    </div>
  );
}
