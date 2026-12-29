import { TTL_SECONDS } from "../types";
import { extractCitationIds } from "../lib/text";
import { YOU_GRAPH_WASM_BASE64 } from "./you_graph_wasm";

/**
 * Motor de cálculo de ¿you?.
 *
 * - `wasm`: el crate Rust `wasm/you-graph` compilado a wasm32-unknown-unknown.
 * - `ts`: implementación equivalente (mismas fórmulas) usada mientras carga
 *   el módulo o si el navegador/runtime no permite instanciarlo.
 *
 * Las fórmulas están duplicadas a propósito en Rust y TS; cualquier cambio
 * debe reflejarse en ambos sitios (y en backend/src/ranking.rs).
 */

export type EngineMode = "wasm" | "ts";

export interface ThreadScoreArgs {
  replies: number;
  recent: number;
  citations: number;
  ageSecs: number;
  expiresInSecs: number;
}

export interface CitationDegrees {
  out: Uint32Array;
  in: Uint32Array;
  processed: number;
}

export interface Engine {
  mode: EngineMode;
  tension(args: ThreadScoreArgs): number;
  activity(replies: number, lastActivitySecsAgo: number): number;
  ttlRemaining(expiresAt: number, now: number): number;
  ttlPhase(remainingSecs: number): number;
  rankDesc(scores: number[]): number[];
  citationDegrees(from: number[], to: number[], nodeCount: number): CitationDegrees;
  extractCitations(text: string): number[];
}

/* ------------------------------------------------------------------ */
/* Implementación TypeScript (respaldo y referencia de las fórmulas)   */
/* ------------------------------------------------------------------ */

function tsTension({ replies, recent, citations, ageSecs, expiresInSecs }: ThreadScoreArgs): number {
  const ageHours = Math.max(0, ageSecs) / 3600;
  const base = (recent * 3.0 + replies * 1.1 + citations * 1.6) * 2.2;
  const decay = 1 / (1 + ageHours * 0.12);
  const urgency =
    expiresInSecs < 3600 ? (1 - Math.max(0, expiresInSecs) / 3600) * 6.0 : 0;
  return Math.min(100, Math.max(0, base * decay + urgency));
}

function tsActivity(replies: number, lastActivitySecsAgo: number): number {
  return (replies * 2.0 + 4.0) / (1 + Math.max(0, lastActivitySecsAgo) / 3600);
}

function tsTtlPhase(remaining: number): number {
  if (remaining <= 0) return 3;
  if (remaining <= 600) return 2;
  if (remaining <= 3600) return 1;
  return 0;
}

function tsRankDesc(scores: number[]): number[] {
  return scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.index);
}

function tsCitationDegrees(from: number[], to: number[], nodeCount: number): CitationDegrees {
  const out = new Uint32Array(nodeCount);
  const inDeg = new Uint32Array(nodeCount);
  let processed = 0;
  const edgeCount = Math.min(from.length, to.length);
  for (let i = 0; i < edgeCount; i += 1) {
    const source = from[i]!;
    const target = to[i]!;
    if (source >= 0 && source < nodeCount && target >= 0 && target < nodeCount) {
      out[source] += 1;
      inDeg[target] += 1;
      processed += 1;
    }
  }
  return { out, in: inDeg, processed };
}

export const fallbackEngine: Engine = {
  mode: "ts",
  tension: tsTension,
  activity: tsActivity,
  ttlRemaining: (expiresAt, now) => Math.max(0, expiresAt - now),
  ttlPhase: tsTtlPhase,
  rankDesc: tsRankDesc,
  citationDegrees: tsCitationDegrees,
  extractCitations: extractCitationIds,
};

/* ------------------------------------------------------------------ */
/* Implementación WASM (ABI C mínima, sin wasm-bindgen)                */
/* ------------------------------------------------------------------ */

interface WasmExports {
  memory: WebAssembly.Memory;
  alloc(bytes: number): number;
  dealloc(ptr: number, bytes: number): void;
  thread_tension(
    replies: number,
    recentReplies: number,
    citations: number,
    ageSecs: number,
    expiresInSecs: number
  ): number;
  activity_score(replies: number, lastActivitySecsAgo: number): number;
  ttl_remaining(expiresAt: number, now: number): number;
  ttl_phase(remainingSecs: number): number;
  ttl_seconds(): number;
  rank_desc(scoresPtr: number, len: number, outPtr: number): number;
  citation_degrees(
    edgesPtr: number,
    edgeCount: number,
    nodeCount: number,
    outPtr: number
  ): number;
  extract_citations(textPtr: number, textLen: number, outPtr: number, outCap: number): number;
}

function wasmRankDesc(ex: WasmExports, scores: number[]): number[] {
  const n = scores.length;
  if (n === 0) return [];
  const scoreBytes = Math.max(4, n * 4);
  const outBytes = Math.max(4, n * 4);
  const scorePtr = ex.alloc(scoreBytes);
  const outPtr = ex.alloc(outBytes);
  if (scorePtr === 0 || outPtr === 0) throw new Error("wasm alloc failed");
  try {
    new Float32Array(ex.memory.buffer, scorePtr, n).set(scores);
    ex.rank_desc(scorePtr, n, outPtr);
    return Array.from(new Uint32Array(ex.memory.buffer, outPtr, n));
  } finally {
    ex.dealloc(scorePtr, scoreBytes);
    ex.dealloc(outPtr, outBytes);
  }
}

function wasmCitationDegrees(
  ex: WasmExports,
  from: number[],
  to: number[],
  nodeCount: number
): CitationDegrees {
  const edgeCount = Math.min(from.length, to.length);
  if (nodeCount === 0) {
    return { out: new Uint32Array(0), in: new Uint32Array(0), processed: 0 };
  }
  if (edgeCount === 0) {
    return {
      out: new Uint32Array(nodeCount),
      in: new Uint32Array(nodeCount),
      processed: 0,
    };
  }
  const edgeBytes = Math.max(4, edgeCount * 8);
  const outBytes = Math.max(4, nodeCount * 8);
  const edgePtr = ex.alloc(edgeBytes);
  const outPtr = ex.alloc(outBytes);
  if (edgePtr === 0 || outPtr === 0) throw new Error("wasm alloc failed");
  try {
    const edges = new Uint32Array(ex.memory.buffer, edgePtr, edgeCount * 2);
    for (let i = 0; i < edgeCount; i += 1) {
      edges[i * 2] = from[i]!;
      edges[i * 2 + 1] = to[i]!;
    }
    const processed = ex.citation_degrees(edgePtr, edgeCount, nodeCount, outPtr);
    const raw = new Uint32Array(ex.memory.buffer, outPtr, nodeCount * 2);
    const out = raw.slice(0, nodeCount);
    const inDeg = raw.slice(nodeCount, nodeCount * 2);
    return { out, in: inDeg, processed };
  } finally {
    ex.dealloc(edgePtr, edgeBytes);
    ex.dealloc(outPtr, outBytes);
  }
}

function wasmExtractCitations(ex: WasmExports, text: string): number[] {
  if (text.length === 0) return [];
  const encoded = new TextEncoder().encode(text);
  const cap = 256;
  const textBytes = Math.max(4, encoded.length);
  const outBytes = cap * 4;
  const textPtr = ex.alloc(textBytes);
  const outPtr = ex.alloc(outBytes);
  if (textPtr === 0 || outPtr === 0) throw new Error("wasm alloc failed");
  try {
    new Uint8Array(ex.memory.buffer, textPtr, encoded.length).set(encoded);
    const count = ex.extract_citations(textPtr, encoded.length, outPtr, cap);
    return Array.from(new Uint32Array(ex.memory.buffer, outPtr, count));
  } finally {
    ex.dealloc(textPtr, textBytes);
    ex.dealloc(outPtr, outBytes);
  }
}

function createWasmEngine(ex: WasmExports): Engine {
  return {
    mode: "wasm",
    tension: (args) =>
      ex.thread_tension(
        args.replies,
        args.recent,
        args.citations,
        args.ageSecs,
        args.expiresInSecs
      ),
    activity: (replies, ago) => ex.activity_score(replies, ago),
    ttlRemaining: (expiresAt, now) => ex.ttl_remaining(expiresAt, now),
    ttlPhase: (remaining) => ex.ttl_phase(remaining),
    rankDesc: (scores) => wasmRankDesc(ex, scores),
    citationDegrees: (from, to, nodeCount) => wasmCitationDegrees(ex, from, to, nodeCount),
    extractCitations: (text) => wasmExtractCitations(ex, text),
  };
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function loadEngine(): Promise<Engine> {
  if (YOU_GRAPH_WASM_BASE64.length === 0) return fallbackEngine;
  try {
    const bytes = decodeBase64(YOU_GRAPH_WASM_BASE64);
    const module = await WebAssembly.compile(bytes.buffer as ArrayBuffer);
    const instance = await WebAssembly.instantiate(module, {});
    const ex = instance.exports as unknown as WasmExports;
    if (typeof ex.thread_tension !== "function" || !(ex.memory instanceof WebAssembly.Memory)) {
      return fallbackEngine;
    }
    if (ex.ttl_seconds() !== TTL_SECONDS) return fallbackEngine;
    return createWasmEngine(ex);
  } catch (error) {
    // Sin datos del usuario: solo el fallo del cargador.
    console.warn("[¿you?] WASM no disponible; se usa el motor TS equivalente.", error);
    return fallbackEngine;
  }
}

let enginePromise: Promise<Engine> | null = null;

/** Idempotente: instancia el módulo una sola vez por pestaña. */
export function initEngine(): Promise<Engine> {
  if (!enginePromise) enginePromise = loadEngine();
  return enginePromise;
}
