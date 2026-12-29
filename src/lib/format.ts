import { TTL_SECONDS, type TtlTone } from "../types";

/** Colores canónicos del semáforo TTL (los mismos que usa el sistema de diseño). */
export const TTL_COLORS: Record<TtlTone, string> = {
  0: "#d7ff5b", // > 1 h: queda tiempo
  1: "#ffb648", // <= 1 h: aviso
  2: "#ff6b4a", // <= 10 min: crítica
  3: "#7f8379", // agotado
};

export function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Cuenta atrás exacta HH:MM:SS. El TTL máximo son 24 h. */
export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/** Etiqueta corta para el anillo TTL. */
export function ringLabel(remainingSeconds: number): string {
  const safe = Math.max(0, Math.floor(remainingSeconds));
  if (safe >= 3600) return `${Math.floor(safe / 3600)}h`;
  if (safe >= 60) return `${Math.floor(safe / 60)}m`;
  return `${safe}s`;
}

export function ttlTone(remainingSeconds: number): TtlTone {
  if (remainingSeconds <= 0) return 3;
  if (remainingSeconds <= 600) return 2;
  if (remainingSeconds <= 3600) return 1;
  return 0;
}

export function ttlPercent(remainingSeconds: number): number {
  return Math.min(1, Math.max(0, remainingSeconds / TTL_SECONDS));
}

const TIME_FORMAT = new Intl.DateTimeFormat("es-ES", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const NUMBER_FORMAT = new Intl.NumberFormat("es-ES");

/** Hora local del navegador, p. ej. «03:12». */
export function formatTime(epochSeconds: number): string {
  return TIME_FORMAT.format(new Date(epochSeconds * 1000));
}

export function formatNumber(value: number): string {
  return NUMBER_FORMAT.format(value);
}

/**
 * Tiempo transcurrido en lenguaje natural. `brief` acorta a «hace 3 h»
 * para las tarjetas del feed.
 */
export function timeAgo(epochSeconds: number, nowSeconds: number, brief = false): string {
  const diff = Math.max(0, nowSeconds - epochSeconds);
  if (diff < 45) return "ahora mismo";
  if (diff < 3600) {
    const minutes = Math.floor(diff / 60);
    return `hace ${minutes} min`;
  }
  const hours = Math.floor(diff / 3600);
  const minutes = Math.floor((diff % 3600) / 60);
  if (brief || minutes === 0) return `hace ${hours} h`;
  return `hace ${hours} h ${minutes} min`;
}

export function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? singular : pluralForm;
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Para `value` del atributo <progress> / anillos SVG. */
export function remainingSeconds(expiresAt: number, nowSeconds: number): number {
  return Math.max(0, expiresAt - nowSeconds);
}
