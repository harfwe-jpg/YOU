import { Eye, Flame, MessageCircle, Quote } from "lucide-react";
import { ROOM_INFO, type Thread, type ThreadMetrics } from "../types";
import { timeAgo, plural } from "../lib/format";
import { useApp } from "../state/AppStore";
import { RoomTag } from "./RoomTag";
import { RichText } from "./RichText";
import { TtlRing } from "./Ttl";

interface ThreadCardProps {
  thread: Thread;
  metrics: ThreadMetrics;
  now: number;
  /** Es el hilo con más tensión del feed en este momento. */
  hot: boolean;
}

function TensionMeter({ value }: { value: number }) {
  const active = Math.max(0, Math.min(5, Math.round(value / 20)));
  const color = value >= 55 ? "#ff6b4a" : value >= 30 ? "#ffb648" : "#d7ff5b";
  return (
    <span className="inline-flex items-end gap-[2px]" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((index) => (
        <span
          key={index}
          className="w-[3px] rounded-[1px]"
          style={{
            height: 5 + index * 2,
            backgroundColor: index < active ? color : "rgba(237,236,228,0.13)",
          }}
        />
      ))}
    </span>
  );
}

export function ThreadCard({ thread, metrics, now, hot }: ThreadCardProps) {
  const app = useApp();
  const op = thread.posts[0];
  const accent = ROOM_INFO[thread.room].accent;

  return (
    <article className="group relative border-b border-line">
      <div className="card-hover relative -mx-1 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 rounded-xl px-1 py-5 sm:-mx-2 sm:gap-x-6 sm:px-2 sm:py-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-muted">
            <span className="tabular-nums" style={{ color: accent }}>
              #{thread.id}
            </span>
            <span className="text-bone-muted/40">/</span>
            <RoomTag room={thread.room} />
            {hot && (
              <span className="inline-flex items-center gap-1 rounded-full border border-coral/30 bg-coral/10 px-1.5 py-0.5 text-[9px] tracking-[0.12em] text-coral">
                <Flame size={10} strokeWidth={2} aria-hidden="true" />
                Ardiendo
              </span>
            )}
            {thread.local && (
              <span className="rounded-full border border-lime/30 bg-lime/10 px-1.5 py-0.5 text-[9px] tracking-[0.12em] text-lime">
                Tu voz
              </span>
            )}
          </div>

          <h3 className="mt-2.5 font-display text-[1.42rem] font-medium leading-[1.1] tracking-[-0.015em] text-bone sm:text-[1.62rem]">
            <a
              href={`#/hilo/${thread.id}`}
              className="rounded-sm decoration-bone/30 underline-offset-[6px] after:absolute after:inset-0 after:z-0 after:content-[''] group-hover:underline"
            >
              {thread.title}
            </a>
          </h3>

          <RichText
            body={op.body}
            clamp
            className="mt-2 text-[14.5px] leading-[1.68] text-bone-dim sm:text-[15px]"
          />

          <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-[10.5px] tracking-[0.03em] text-bone-muted">
            <span className="inline-flex items-center gap-1.5 text-bone-dim">
              <MessageCircle size={13} strokeWidth={1.8} aria-hidden="true" />
              {thread.reply_count === 0
                ? "Sin respuestas"
                : `${thread.reply_count} ${plural(thread.reply_count, "respuesta", "respuestas")}`}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Quote size={12} strokeWidth={1.8} aria-hidden="true" />
              {metrics.citations} {plural(metrics.citations, "cita", "citas")}
            </span>
            <span
              className="inline-flex items-center gap-2"
              title={`Tensión ${Math.round(metrics.tension)} de 100`}
            >
              <TensionMeter value={metrics.tension} />
              <span>Tensión {Math.round(metrics.tension)}</span>
            </span>
            <span title={`Último movimiento ${timeAgo(thread.last_activity_at, now)}`}>
              {timeAgo(thread.created_at, now, true)}
            </span>
          </div>
        </div>

        <div className="relative z-10 flex flex-col items-end justify-between gap-3">
          <TtlRing expiresAt={thread.expires_at} now={now} size={52} />
          <button
            type="button"
            onClick={() => app.openPreview({ kind: "thread", id: thread.id })}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line-strong bg-ink/50 px-2.5 py-1.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-bone-dim transition-colors hover:border-lime/40 hover:text-lime"
            aria-label={`Ojear el hilo #${thread.id} sin salir del tablero`}
          >
            <Eye size={13} strokeWidth={1.8} aria-hidden="true" />
            <span className="hidden sm:inline">Ojear</span>
          </button>
        </div>
      </div>
    </article>
  );
}
