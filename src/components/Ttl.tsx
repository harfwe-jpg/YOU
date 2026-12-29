import { TTL_SECONDS } from "../types";
import {
  TTL_COLORS,
  formatCountdown,
  ringLabel,
  ttlPercent,
  ttlTone,
} from "../lib/format";
import { cn } from "../utils/cn";

interface TtlRingProps {
  expiresAt: number;
  now: number;
  size?: number;
  showExact?: boolean;
  className?: string;
}

/** Anillo de cuenta atrás. El texto exacto HH:MM:SS va debajo, en mono. */
export function TtlRing({
  expiresAt,
  now,
  size = 56,
  showExact = true,
  className,
}: TtlRingProps) {
  const remaining = Math.max(0, expiresAt - now);
  const tone = ttlTone(remaining);
  const color = TTL_COLORS[tone];
  const stroke = size >= 64 ? 2.5 : 2;
  const radius = (size - stroke) / 2 - 1;
  const circumference = 2 * Math.PI * radius;
  const percent = ttlPercent(remaining);

  return (
    <div className={cn("flex shrink-0 flex-col items-center gap-1", className)}>
      <div className="relative" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          aria-hidden="true"
          className="block"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(237,236,228,0.1)"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={circumference * (1 - percent)}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className="transition-[stroke-dashoffset,stroke] duration-700 ease-linear"
          />
        </svg>
        <span
          className="absolute inset-0 grid place-items-center font-mono text-[11px] font-medium tabular-nums"
          style={{ color }}
        >
          {ringLabel(remaining)}
        </span>
      </div>
      {showExact && (
        <span
          className="font-mono text-[9.5px] leading-none tracking-[0.02em] text-bone-muted tabular-nums"
          aria-hidden="true"
        >
          {formatCountdown(remaining)}
        </span>
      )}
      <span className="sr-only">
        Tiempo restante antes de la purga: {formatCountdown(remaining)}
      </span>
    </div>
  );
}

/** Barra lineal de TTL para la cabecera del hilo y la vista previa. */
export function TtlBar({
  expiresAt,
  now,
  className,
}: {
  expiresAt: number;
  now: number;
  className?: string;
}) {
  const remaining = Math.max(0, expiresAt - now);
  const percent = ttlPercent(remaining);
  const color = TTL_COLORS[ttlTone(remaining)];

  return (
    <div
      className={cn("h-[3px] w-full overflow-hidden rounded-full bg-bone/10", className)}
      role="progressbar"
      aria-label="Tiempo de vida restante"
      aria-valuemin={0}
      aria-valuemax={TTL_SECONDS}
      aria-valuenow={Math.min(TTL_SECONDS, remaining)}
    >
      <div
        className="h-full rounded-full transition-[width,background-color] duration-700 ease-linear"
        style={{ width: `${percent * 100}%`, backgroundColor: color }}
      />
    </div>
  );
}
