import { LIMITS } from "../types";

/**
 * Normalización y validación de texto plano.
 *
 * El contenido NUNCA se interpreta como HTML: se almacena como texto, se
 * devuelve como JSON y se pinta con nodos de texto de React (escape por
 * construcción). Aquí solo eliminamos caracteres de control, sobreescrituras
 * bidireccionales y espacios sobrantes. El backend aplica las mismas reglas.
 */

const STRIP_CONTROLS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200D\u2060-\u2064\uFEFF\u202A-\u202E\u2066-\u2069]/g;

export function countChars(value: string): number {
  return Array.from(value).length;
}

export function normalizeTitle(raw: string): string {
  return raw.replace(/\r\n?/g, " ").replace(STRIP_CONTROLS, "").replace(/\s+/g, " ").trim();
}

export function normalizeBody(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(STRIP_CONTROLS, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type FieldErrors = Record<string, string>;

export type DraftResult<T> =
  | { ok: true; value: T }
  | { ok: false; fields: FieldErrors; message: string };

export function validateThreadDraft(raw: { title: string; body: string }): DraftResult<{
  title: string;
  body: string;
}> {
  const title = normalizeTitle(raw.title);
  const body = normalizeBody(raw.body);
  const fields: FieldErrors = {};
  const titleLength = countChars(title);
  const bodyLength = countChars(body);

  if (titleLength === 0) fields.title = "Ponle un título, aunque sea uno malo.";
  else if (titleLength > LIMITS.title) fields.title = `Máximo ${LIMITS.title} caracteres en el título.`;

  if (bodyLength === 0) fields.body = "Escribe algo antes de que se borre.";
  else if (bodyLength < 2) fields.body = "Con una sola letra no se entiende nada.";
  else if (bodyLength > LIMITS.body) fields.body = `Máximo ${LIMITS.body} caracteres. Lo que sobra, no cabe.`;

  const first = Object.values(fields)[0];
  if (first) return { ok: false, fields, message: first };
  return { ok: true, value: { title, body } };
}

export function validateReplyDraft(raw: { body: string }): DraftResult<{ body: string }> {
  const body = normalizeBody(raw.body);
  const bodyLength = countChars(body);
  let error: string | undefined;
  if (bodyLength === 0) error = "Escribe algo antes de que se borre.";
  else if (bodyLength < 2) error = "Con una sola letra no se entiende nada.";
  else if (bodyLength > LIMITS.body) error = `Máximo ${LIMITS.body} caracteres. Lo que sobra, no cabe.`;
  if (error) return { ok: false, fields: { body: error }, message: error };
  return { ok: true, value: { body } };
}

export type TextSegment = { type: "text"; value: string };
export type CiteSegment = { type: "cite"; value: string; id: number };
export type InlineSegment = TextSegment | CiteSegment;

const CITE_RE = />>(\d{1,9})/g;

/** Trocea una línea en texto y citas «>>N». Lo que no es cita se deja tal cual. */
export function parseInline(line: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let cursor = 0;
  CITE_RE.lastIndex = 0;
  let match = CITE_RE.exec(line);
  while (match) {
    if (match.index > cursor) {
      segments.push({ type: "text", value: line.slice(cursor, match.index) });
    }
    segments.push({ type: "cite", value: match[0], id: Number(match[1]) });
    cursor = match.index + match[0].length;
    match = CITE_RE.exec(line);
  }
  if (cursor < line.length) segments.push({ type: "text", value: line.slice(cursor) });
  return segments;
}

/** Ids citados, sin duplicados y en orden de aparición. */
export function extractCitationIds(body: string): number[] {
  const ids: number[] = [];
  CITE_RE.lastIndex = 0;
  let match = CITE_RE.exec(body);
  while (match) {
    const id = Number(match[1]);
    if (!ids.includes(id)) ids.push(id);
    match = CITE_RE.exec(body);
  }
  return ids;
}

/** Escapado defensivo para cualquier salida que sí sea HTML (p. ej. correos/errores). */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
