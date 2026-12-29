import { useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, CornerDownRight, PenLine, Send, Timer, TriangleAlert } from "lucide-react";
import { LIMITS, ROOM_INFO, ROOM_SLUGS, type RoomSlug } from "../types";
import { countChars, normalizeBody, normalizeTitle, type FieldErrors } from "../lib/text";
import { useApp } from "../state/AppStore";
import { cn } from "../utils/cn";

function submitOnChord(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
}

/* ------------------------------------------------------------------ */
/* Hilo nuevo                                                          */
/* ------------------------------------------------------------------ */

export function ThreadComposer({ defaultRoom }: { defaultRoom: RoomSlug }) {
  const app = useApp();
  const [room, setRoom] = useState<RoomSlug>(defaultRoom);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldErrors>({});

  const accent = ROOM_INFO[room].accent;
  const titleCount = countChars(normalizeTitle(title));
  const bodyCount = countChars(normalizeBody(body));
  const cooling = app.publishCooldown > 0;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    const result = app.createThread({ room, title, body });
    if (!result.ok) {
      setError(result.message);
      setFields(result.fields ?? {});
      return;
    }
    setTitle("");
    setBody("");
    window.location.hash = `#/hilo/${result.id}`;
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="panel relative overflow-hidden"
      aria-label="Abrir un hilo nuevo"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-[2px]"
        style={{ background: `linear-gradient(180deg, ${accent}, transparent 78%)` }}
      />

      <div className="px-5 pb-5 pt-5 sm:px-6 sm:pb-6 sm:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="kicker inline-flex items-center gap-2 text-bone-dim">
            <PenLine size={13} strokeWidth={1.8} aria-hidden="true" />
            Nueva voz
          </span>
          <span className="kicker hidden items-center gap-1.5 sm:inline-flex">
            <Timer size={12} strokeWidth={1.8} aria-hidden="true" />
            Nace con 24 h · muere sí o sí
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="kicker mr-1">Va a</span>
          {ROOM_SLUGS.map((slug) => {
            const info = ROOM_INFO[slug];
            const active = slug === room;
            return (
              <button
                key={slug}
                type="button"
                className="chip"
                data-active={active}
                style={
                  active
                    ? { backgroundColor: info.accent, borderColor: info.accent, color: "#080907" }
                    : undefined
                }
                aria-pressed={active}
                onClick={() => {
                  setRoom(slug);
                  setError(null);
                }}
              >
                /{slug}
              </button>
            );
          })}
        </div>

        <label htmlFor="thread-title" className="sr-only">
          Título del hilo
        </label>
        <input
          id="thread-title"
          name="title"
          type="text"
          autoComplete="off"
          spellCheck="true"
          className="field mt-3.5 font-display text-[1.12rem] tracking-[-0.01em] placeholder:font-sans placeholder:text-[0.86rem] placeholder:tracking-normal"
          placeholder="Titula esto sin exagerar."
          value={title}
          aria-invalid={Boolean(fields.title)}
          onChange={(event) => {
            setTitle(event.target.value);
            setError(null);
            setFields((current) => ({ ...current, title: "" }));
          }}
          onKeyDown={submitOnChord}
        />
        <div className="mt-1 flex justify-end">
          <span
            className={cn(
              "font-mono text-[9.5px] tabular-nums",
              titleCount > LIMITS.title ? "text-coral" : "text-bone-muted"
            )}
          >
            {titleCount} / {LIMITS.title}
          </span>
        </div>

        <label htmlFor="thread-body" className="sr-only">
          Texto del hilo
        </label>
        <textarea
          id="thread-body"
          name="body"
          rows={4}
          className="field mt-1 min-h-[118px] resize-y text-[14.5px] leading-[1.7]"
          placeholder="¿Qué pasa? Escribe como si nadie te conociera. Porque es así."
          value={body}
          aria-invalid={Boolean(fields.body)}
          onChange={(event) => {
            setBody(event.target.value);
            setError(null);
            setFields((current) => ({ ...current, body: "" }));
          }}
          onKeyDown={submitOnChord}
        />

        {error && (
          <p
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-coral/30 bg-coral/[0.07] px-3 py-2.5 text-[12.5px] leading-relaxed text-coral"
          >
            <TriangleAlert size={15} strokeWidth={1.9} className="mt-[2px] shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span
              className={cn(
                "font-mono text-[10px] tabular-nums",
                bodyCount > LIMITS.body ? "text-coral" : "text-bone-muted"
              )}
            >
              {bodyCount} / {LIMITS.body}
            </span>
            <span className="kicker tracking-[0.12em]">
              Texto plano · el HTML no se ejecuta
            </span>
          </div>
          <button
            type="submit"
            className="btn-lime"
            disabled={cooling}
            title={cooling ? "Espera unos segundos antes de publicar otra vez" : "Publicar (Ctrl/⌘ + Enter)"}
          >
            {cooling ? (
              <>
                <Timer size={14} strokeWidth={2} aria-hidden="true" />
                Espera {app.publishCooldown} s
              </>
            ) : (
              <>
                Publicar voz
                <ArrowUp size={14} strokeWidth={2.2} aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Respuesta rápida                                                    */
/* ------------------------------------------------------------------ */

interface ReplyComposerProps {
  threadId: number;
  value: string;
  onChange(value: string): void;
  onPosted(id: number): void;
}

export function ReplyComposer({ threadId, value, onChange, onPosted }: ReplyComposerProps) {
  const app = useApp();
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldErrors>({});
  const bodyCount = countChars(normalizeBody(value));
  const cooling = app.publishCooldown > 0;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    const result = app.createReply({ threadId, body: value });
    if (!result.ok) {
      setError(result.message);
      setFields(result.fields ?? {});
      return;
    }
    onChange("");
    onPosted(result.id);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="panel relative overflow-hidden"
      aria-label="Responder en este hilo"
    >
      <div className="px-5 pb-5 pt-5 sm:px-6 sm:pb-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="kicker inline-flex items-center gap-2 text-bone-dim">
            <CornerDownRight size={13} strokeWidth={1.8} aria-hidden="true" />
            Respuesta rápida
          </span>
          <span className="kicker">Muere con el hilo · {LIMITS.body} caracteres máx.</span>
        </div>

        <label htmlFor="reply-box" className="sr-only">
          Tu respuesta
        </label>
        <textarea
          id="reply-box"
          name="reply"
          rows={3}
          className="field mt-4 min-h-[98px] resize-y text-[14.5px] leading-[1.7]"
          placeholder="Responde sin nombre. Si quieres citar una voz, escribe >> y su número."
          value={value}
          aria-invalid={Boolean(fields.body)}
          onChange={(event) => {
            onChange(event.target.value);
            setError(null);
            setFields({});
          }}
          onKeyDown={submitOnChord}
        />

        {error && (
          <p
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-coral/30 bg-coral/[0.07] px-3 py-2.5 text-[12.5px] leading-relaxed text-coral"
          >
            <TriangleAlert size={15} strokeWidth={1.9} className="mt-[2px] shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span
              className={cn(
                "font-mono text-[10px] tabular-nums",
                bodyCount > LIMITS.body ? "text-coral" : "text-bone-muted"
              )}
            >
              {bodyCount} / {LIMITS.body}
            </span>
            <span className="kicker tracking-[0.12em]">Sin cuenta · sin historial</span>
          </div>
          <button
            type="submit"
            className="btn-lime"
            disabled={cooling}
            title={cooling ? "Espera unos segundos antes de publicar otra vez" : "Publicar respuesta (Ctrl/⌘ + Enter)"}
          >
            {cooling ? (
              <>
                <Timer size={14} strokeWidth={2} aria-hidden="true" />
                Espera {app.publishCooldown} s
              </>
            ) : (
              <>
                Publicar respuesta
                <Send size={13} strokeWidth={2} aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
