#!/usr/bin/env node
/**
 * Embebe wasm/you-graph/target/wasm32-unknown-unknown/release/you_graph.wasm
 * como base64 en src/engine/you_graph_wasm.ts.
 *
 * El bundle de esta demo es un único HTML (vite-plugin-singlefile), así que
 * el .wasm no puede servirse como asset externo: viaja dentro del JS.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const wasmPath = path.join(
  root,
  "wasm",
  "you-graph",
  "target",
  "wasm32-unknown-unknown",
  "release",
  "you_graph.wasm"
);
const outPath = path.join(root, "src", "engine", "you_graph_wasm.ts");

if (!existsSync(wasmPath)) {
  console.error(`[embed-wasm] No existe ${wasmPath}. Ejecuta antes: cargo build --target wasm32-unknown-unknown --release`);
  process.exit(1);
}

const wasm = readFileSync(wasmPath);
const base64 = wasm.toString("base64");
const banner = `// Archivo generado por scripts/embed-wasm.mjs a partir de wasm/you-graph.
// No editar a mano: ejecuta \`bash scripts/build-wasm.sh\` para regenerarlo.
`;
const content = `${banner}export const YOU_GRAPH_WASM_BASE64 =\n  "${base64}";\n`;
writeFileSync(outPath, content, "utf8");
console.log(`[embed-wasm] ${wasm.length} bytes -> ${base64.length} chars base64 -> ${path.relative(root, outPath)}`);
