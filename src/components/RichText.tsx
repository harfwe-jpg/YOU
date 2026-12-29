import { Fragment, type MouseEvent } from "react";
import { parseInline } from "../lib/text";
import { useApp } from "../state/AppStore";
import { cn } from "../utils/cn";

interface RichTextProps {
  body: string;
  /** Si se pasa, el click en una cita se delega en quien conoce el hilo actual. */
  onJump?: (id: number) => void;
  className?: string;
  clamp?: boolean;
}

/**
 * Texto plano + citas «>>N». Nunca usa dangerouslySetInnerHTML ni interpreta
 * HTML: cada carácter del cuerpo es un nodo de texto de React (escape por
 * construcción). Las citas son los únicos elementos activos.
 */
export function RichText({ body, onJump, className, clamp = false }: RichTextProps) {
  const app = useApp();
  const lines = body.split("\n");

  const handleCiteClick = (event: MouseEvent<HTMLButtonElement>, id: number) => {
    // Evita que el enlace estirado de la tarjeta capture el click.
    event.stopPropagation();
    if (onJump) onJump(id);
    else app.openPreview({ kind: "post", id });
  };

  return (
    <p
      className={cn(
        "whitespace-pre-wrap break-words",
        clamp && "line-clamp-2",
        className
      )}
    >
      {lines.map((line, lineIndex) => (
        <Fragment key={lineIndex}>
          {parseInline(line).map((segment, segmentIndex) => {
            if (segment.type === "text") {
              return <Fragment key={segmentIndex}>{segment.value}</Fragment>;
            }

            const state = app.postState(segment.id);
            const tone =
              state === "active"
                ? "border-lime/25 bg-lime/[0.08] text-lime hover:bg-lime hover:text-ink"
                : state === "gone"
                  ? "border-coral/30 bg-coral/[0.08] text-coral hover:bg-coral hover:text-ink"
                  : "border-sky/30 bg-sky/[0.08] text-sky hover:bg-sky hover:text-ink";

            const label =
              state === "active"
                ? `Ver la voz #${segment.id} en la vista previa`
                : state === "gone"
                  ? `La voz #${segment.id} expiró (410)`
                  : `La voz #${segment.id} no existe (404)`;

            return (
              <button
                key={segmentIndex}
                type="button"
                title={label}
                aria-label={label}
                className={cn(
                  "relative z-10 mx-[1px] inline-flex translate-y-[-1px] cursor-pointer items-baseline rounded-[5px] border px-[5px] py-0 align-baseline font-mono text-[0.82em] leading-[1.45] tracking-[-0.01em] transition-colors duration-150",
                  tone
                )}
                onMouseEnter={() => app.hoverPreview({ kind: "post", id: segment.id })}
                onMouseLeave={app.cancelHover}
                onFocus={() => app.hoverPreview({ kind: "post", id: segment.id })}
                onBlur={app.cancelHover}
                onClick={(event) => handleCiteClick(event, segment.id)}
              >
                {segment.value}
              </button>
            );
          })}
          {lineIndex < lines.length - 1 ? "\n" : null}
        </Fragment>
      ))}
    </p>
  );
}
