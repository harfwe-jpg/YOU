import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CornerDownRight,
  MessageCircle,
  Quote,
  TimerOff,
} from "lucide-react";
import { ROOM_INFO, type Post } from "../types";
import {
  TTL_COLORS,
  formatCountdown,
  formatTime,
  plural,
  timeAgo,
  ttlTone,
} from "../lib/format";
import { computeThreadMetrics } from "../lib/metrics";
import { useApp } from "../state/AppStore";
import { ReplyComposer } from "../components/Composer";
import { RichText } from "../components/RichText";
import { RoomTag } from "../components/RoomTag";
import { TtlBar } from "../components/Ttl";
import { cn } from "../utils/cn";

/* ------------------------------------------------------------------ */
/* Estados 410 / 404                                                    */
/* ------------------------------------------------------------------ */

function GoneState({ code }: { code: 404 | 410 }) {
  const gone = code === 410;
  const color = gone ? TTL_COLORS[2] : "#9cc1ff";
  const rows: [string, string][] = gone
    ? [
        ["Contenido", "Borrado físicamente"],
        ["Copia de seguridad", "No existe"],
        ["Archivo histórico", "No existe"],
        ["TTL", "86 400 s"],
      ]
    : [
        ["Contenido", "Nunca existió"],
        ["Coincidencia", "Ninguna"],
        ["Sugerencia", "Vuelve al tablero"],
        ["HTTP", "404 Not Found"],
      ];

  return (
    <div className="mx-auto max-w-2xl pb-10 pt-8 sm:pb-16 sm:pt-14">
      <p className="kicker inline-flex items-center gap-2" style={{ color }}>
        <TimerOff size={13} strokeWidth={1.8} aria-hidden="true" />
        HTTP {code} · {gone ? "GONE" : "NOT FOUND"}
      </p>
      <h1 className="display-soft mt-5 font-display text-[3.1rem] font-medium leading-[0.94] tracking-[-0.04em] text-bone sm:text-[4.6rem]">
        {gone ? (
          <>
            Esto existió.
            <br />
            <em className="font-light italic text-bone/85">Ya no.</em>
          </>
        ) : (
          <>
            Nadie escribió
            <br />
            <em className="font-light italic text-bone/85">esto.</em>
          </>
        )}
      </h1>
      <p className="mt-6 max-w-lg text-[15px] leading-[1.82] text-bone-dim">
        {gone
          ? "El TTL de 24 h se cumplió y la purga fue física. No hay archivo, no hay copia, no hay botón para recuperarlo. La cita apunta al vacío."
          : "El número no pertenece a ninguna voz activa ni a ninguna voz que alguna vez existiera. Puede que nunca haya existido o que el enlace esté mal escrito."}
      </p>

      <dl className="mt-8 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="bg-ink-soft px-4 py-4">
            <dt className="kicker text-[9px]">{label}</dt>
            <dd className="mt-1.5 font-mono text-[11.5px] text-bone-dim">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-8 flex flex-wrap gap-3">
        <a href="#/" className="btn-lime">
          Volver al tablero
          <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
        </a>
        <a href="#/sistema" className="btn-line">
          Cómo funciona
        </a>
      </div>

      {gone && (
        <p className="kicker mt-8 text-[9px] leading-[1.8] tracking-[0.12em]">
          Si querías leerlo, llegaste tarde. Es lo único irreversible de este sitio.
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Publicación (OP o respuesta)                                         */
/* ------------------------------------------------------------------ */

interface PostCardProps {
  post: Post;
  isOp: boolean;
  accent: string;
  now: number;
  flash: boolean;
  onQuote(id: number): void;
  onJump(id: number): void;
}

function PostCard({ post, isOp, accent, now, flash, onQuote, onJump }: PostCardProps) {
  return (
    <article
      id={`p-${post.id}`}
      className="scroll-mt-28 border-b border-line py-6 first:pt-0"
    >
      <div
        className={cn(
          "-mx-3 rounded-xl px-3 py-1 sm:-mx-4 sm:px-4",
          flash && "flash-target"
        )}
      >
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] uppercase tracking-[0.13em] text-bone-muted">
          <span
            className="tabular-nums"
            style={{ color: isOp ? accent : undefined }}
          >
            #{post.id}
          </span>
          <span className="text-bone-muted/40">/</span>
          <span>{isOp ? "Apertura anónima" : "Anónimo"}</span>
          {post.local && (
            <span className="rounded-full border border-lime/30 bg-lime/10 px-1.5 py-0.5 text-[9px] tracking-[0.1em] text-lime">
              Tú
            </span>
          )}
          <span className="text-bone-muted/40">/</span>
          <span>{timeAgo(post.created_at, now)}</span>
        </header>

        <RichText
          body={post.body}
          onJump={onJump}
          className={cn(
            "mt-3 text-bone",
            isOp
              ? "text-[16.5px] leading-[1.82] sm:text-[17.5px]"
              : "text-[15px] leading-[1.78]"
          )}
        />

        <footer className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono text-[10px] tracking-[0.04em] text-bone-muted">
          <button
            type="button"
            onClick={() => onQuote(post.id)}
            className="inline-flex cursor-pointer items-center gap-1.5 transition-colors hover:text-lime"
          >
            <CornerDownRight size={12} strokeWidth={1.9} aria-hidden="true" />
            Citar
          </button>
          {post.cites.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <Quote size={11} strokeWidth={1.8} aria-hidden="true" />
              cita {post.cites.length} {plural(post.cites.length, "voz", "voces")}
            </span>
          )}
          <span>Vive hasta las {formatTime(post.expires_at)}</span>
        </footer>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Página                                                              */
/* ------------------------------------------------------------------ */

export function ThreadPage({ id }: { id: number }) {
  const app = useApp();
  const thread = app.getThread(id);
  const state = app.threadState(id);

  const [replyDraft, setReplyDraft] = useState("");
  const [flashId, setFlashId] = useState<number | null>(null);
  const flashTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    };
  }, []);

  function flashPost(postId: number) {
    setFlashId(postId);
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => {
      setFlashId((current) => (current === postId ? null : current));
      flashTimer.current = null;
    }, 1900);
  }

  /** Cita dentro del hilo: salta y resalta. Fuera (o expirada): vista previa. */
  function jumpOrPreview(targetId: number) {
    const resolved = app.getPost(targetId);
    if (thread && resolved && resolved.thread.id === thread.id) {
      flashPost(targetId);
      document
        .getElementById(`p-${targetId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    app.openPreview({ kind: "post", id: targetId });
  }

  function quote(postId: number) {
    setReplyDraft((current) => {
      const separator = current.length === 0 || current.endsWith("\n") ? "" : "\n";
      return `${current}${separator}>>${postId} `;
    });
    window.setTimeout(() => {
      const box = document.getElementById("reply-box");
      if (box instanceof HTMLTextAreaElement) {
        box.focus({ preventScroll: true });
        box.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 40);
  }

  function handlePosted(postId: number) {
    flashPost(postId);
    setReplyDraft("");
    window.setTimeout(() => {
      document
        .getElementById(`p-${postId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
  }

  if (!thread) {
    const code: 404 | 410 = state === "missing" ? 404 : 410;
    return <GoneState code={code} />;
  }

  const accent = ROOM_INFO[thread.room].accent;
  const op = thread.posts[0];
  const replies = thread.posts.slice(1);
  const metrics = computeThreadMetrics(thread, app.engine, app.now);
  const remaining = Math.max(0, thread.expires_at - app.now);
  const color = TTL_COLORS[ttlTone(remaining)];

  return (
    <div className="pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a
          href={`#/${thread.room}`}
          className="kicker inline-flex items-center gap-2 transition-colors hover:text-bone"
        >
          <ArrowLeft size={13} strokeWidth={1.8} aria-hidden="true" />
          Volver a /{thread.room}
        </a>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim tabular-nums">
            <MessageCircle size={12} strokeWidth={1.8} aria-hidden="true" />
            {thread.reply_count} {plural(thread.reply_count, "respuesta", "respuestas")}
          </span>
          <button
            type="button"
            className="btn-line px-3.5 py-2 text-[11px]"
            onClick={() => app.setFocusMode(!app.focusMode)}
            aria-pressed={app.focusMode}
          >
            <BookOpen size={14} strokeWidth={1.8} aria-hidden="true" />
            {app.focusMode ? "Salir del foco" : "Lectura enfocada"}
          </button>
        </div>
      </div>

      <header className="mt-6 border-b border-line pb-7">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-muted">
          <span className="tabular-nums" style={{ color: accent }}>
            Hilo #{thread.id}
          </span>
          <span className="text-bone-muted/40">/</span>
          <RoomTag room={thread.room} />
          <span className="text-bone-muted/40">/</span>
          <span>{timeAgo(thread.created_at, app.now)}</span>
          {thread.local && (
            <span className="rounded-full border border-lime/30 bg-lime/10 px-1.5 py-0.5 text-[9px] tracking-[0.1em] text-lime">
              Tu voz
            </span>
          )}
        </div>

        <h1 className="display-soft mt-4 max-w-[26ch] font-display text-[2.25rem] font-medium leading-[1.0] tracking-[-0.03em] text-bone sm:text-[3rem]">
          {thread.title}
        </h1>

        <div className="mt-6 grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="min-w-0">
            <TtlBar expiresAt={thread.expires_at} now={app.now} />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-muted">
              <span>Nació {timeAgo(thread.created_at, app.now, true)}</span>
              <span>Muere a las {formatTime(thread.expires_at)}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 sm:justify-end">
            <div className="text-right">
              <p className="kicker">Tensión</p>
              <p className="mt-1 font-mono text-[15px] text-bone tabular-nums">
                {Math.round(metrics.tension)}
                <span className="text-bone-muted">/100</span>
              </p>
            </div>
            <div className="h-10 w-px bg-line" aria-hidden="true" />
            <div className="text-right">
              <p className="kicker">Le quedan</p>
              <p
                className="mt-0.5 font-mono text-[1.5rem] leading-none tracking-[-0.02em] tabular-nums"
                style={{ color }}
              >
                {formatCountdown(remaining)}
              </p>
            </div>
          </div>
        </div>
      </header>

      <section className="pt-7" aria-label="Publicaciones del hilo">
        <PostCard
          post={op}
          isOp
          accent={accent}
          now={app.now}
          flash={flashId === op.id}
          onQuote={quote}
          onJump={jumpOrPreview}
        />
        {replies.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            isOp={false}
            accent={accent}
            now={app.now}
            flash={flashId === post.id}
            onQuote={quote}
            onJump={jumpOrPreview}
          />
        ))}
      </section>

      <div className="mt-7">
        <ReplyComposer
          threadId={thread.id}
          value={replyDraft}
          onChange={setReplyDraft}
          onPosted={handlePosted}
        />
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <a
          href={`#/${thread.room}`}
          className="kicker inline-flex items-center gap-2 transition-colors hover:text-bone"
        >
          <ArrowLeft size={12} strokeWidth={1.8} aria-hidden="true" />
          Más hilos en /{thread.room}
        </a>
        <span className="kicker">El hilo no se prorroga</span>
      </div>
    </div>
  );
}
