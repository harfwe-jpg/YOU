#!/usr/bin/env node
/**
 * Genera dist/csp-snippet.conf con la CSP de la SPA.
 *
 * El bundle de esta demo (vite-plugin-singlefile) es un único index.html con
 * un <script type="module"> inline. Para no abrir la CSP a 'unsafe-inline',
 * se calcula el SHA-256 del contenido exacto de cada script inline y se
 * declara como hash en `script-src`.
 *
 * Uso:
 *   npm run build && node scripts/csp-hash.mjs
 *   (infra/Dockerfile.web lo ejecuta en la etapa de build)
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const htmlPath = path.join(root, "dist", "index.html");

let html;
try {
  html = readFileSync(htmlPath, "utf8");
} catch {
  console.error("[csp-hash] no existe dist/index.html; ejecuta antes: npm run build");
  process.exit(1);
}

const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1] ?? "")
  .filter((content) => content.trim().length > 0);

if (scripts.length === 0) {
  console.warn("[csp-hash] no se encontraron scripts inline; se usará script-src 'self'");
}

const hashes = scripts.map((content) => {
  const digest = createHash("sha256").update(content, "utf8").digest("base64");
  return `'sha256-${digest}'`;
});

const scriptSrc = ["'self'", ...hashes].join(" ");

const csp = [
  "default-src 'self'",
  `script-src ${scriptSrc}`,
  // React pinta anillos TTL y acentos con atributos style; los scripts, nunca.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' ws: wss:",
  "media-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const snippet = [
  "# Generado por scripts/csp-hash.mjs — no editar a mano.",
  `# Scripts inline detectados: ${scripts.length} · hashes: ${hashes.length}`,
  `add_header Content-Security-Policy "${csp}" always;`,
  "",
].join("\n");

writeFileSync(path.join(root, "dist", "csp-snippet.conf"), snippet, "utf8");
console.log(
  `[csp-hash] ${scripts.length} script(s) inline → ${hashes.length} hash(es); snippet en dist/csp-snippet.conf`
);
for (const hash of hashes) console.log(`  ${hash}`);
