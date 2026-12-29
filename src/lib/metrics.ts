import type { Thread, ThreadMetrics, FeedSort, TtlTone } from "../types";
import type { Engine } from "../engine/engine";
import { ttlTone } from "./format";

/**
 * Métricas derivadas de un hilo. La tensión y la actividad se delegan en el
 * motor (WASM o TS) para que el orden sea el mismo que usaría el backend.
 */
export function computeThreadMetrics(
  thread: Thread,
  engine: Engine,
  nowSeconds: number
): ThreadMetrics {
  const replies = thread.reply_count;
  const recentReplies = thread.posts.filter(
    (post) => !post.is_op && post.created_at >= nowSeconds - 3600
  ).length;
  const ageSecs = Math.max(0, nowSeconds - thread.created_at);
  const remaining = Math.max(0, thread.expires_at - nowSeconds);
  const lastActivityAgo = Math.max(0, nowSeconds - thread.last_activity_at);

  const tension = engine.tension({
    replies,
    recent: recentReplies,
    citations: thread.citations_count,
    ageSecs,
    expiresInSecs: remaining,
  });
  const activity = engine.activity(replies, lastActivityAgo);

  return {
    replies,
    recent_replies: recentReplies,
    citations: thread.citations_count,
    tension,
    activity,
    remaining_secs: remaining,
    tone: ttlTone(remaining) as TtlTone,
  };
}

export function buildMetricsMap(
  threads: Thread[],
  engine: Engine,
  nowSeconds: number
): Map<number, ThreadMetrics> {
  const map = new Map<number, ThreadMetrics>();
  for (const thread of threads) map.set(thread.id, computeThreadMetrics(thread, engine, nowSeconds));
  return map;
}

/** Ordena una copia. Recientes/Por morir = comparación directa; Actividad/Tensión = ranking del motor. */
export function sortThreads(
  threads: Thread[],
  metrics: Map<number, ThreadMetrics>,
  engine: Engine,
  sort: FeedSort
): Thread[] {
  const list = threads.slice();
  if (sort === "recent") {
    list.sort((a, b) => b.created_at - a.created_at || b.id - a.id);
    return list;
  }
  if (sort === "expiring") {
    list.sort((a, b) => a.expires_at - b.expires_at || a.id - b.id);
    return list;
  }
  const scores = list.map((thread) => {
    const metric = metrics.get(thread.id);
    if (!metric) return 0;
    return sort === "activity" ? metric.activity : metric.tension;
  });
  const order = engine.rankDesc(scores);
  if (order.length !== list.length) {
    return list.sort((a, b) => (metrics.get(b.id)?.tension ?? 0) - (metrics.get(a.id)?.tension ?? 0));
  }
  return order.map((index) => list[index]!);
}

export interface CitationGraph {
  /** Aristas resueltas contra posts activos. */
  processed: number;
  inDegree: Map<number, number>;
  /** Ids que cita cada post (incluya o no el destino, esté activo o no). */
  citationsByPost: Map<number, number[]>;
}

/**
 * Construye el grafo de citas de todos los posts activos y pide al motor los
 * grados de entrada/salida. Es la misma operación que expone el export
 * `citation_degrees` del módulo WASM.
 */
export function buildCitationGraph(
  threads: Thread[],
  engine: Engine,
  nowSeconds?: number
): CitationGraph {
  const active = nowSeconds === undefined
    ? threads
    : threads.filter((thread) => thread.expires_at > nowSeconds);
  const posts = active.flatMap((thread) => thread.posts);
  const indexById = new Map<number, number>();
  posts.forEach((post, index) => indexById.set(post.id, index));

  const citationsByPost = new Map<number, number[]>();
  const from: number[] = [];
  const to: number[] = [];

  for (const post of posts) {
    const cited = engine.extractCitations(post.body);
    citationsByPost.set(post.id, cited);
    const sourceIndex = indexById.get(post.id)!;
    for (const targetId of cited) {
      const targetIndex = indexById.get(targetId);
      if (targetIndex !== undefined) {
        from.push(sourceIndex);
        to.push(targetIndex);
      }
    }
  }

  if (posts.length === 0) {
    return { processed: 0, inDegree: new Map(), citationsByPost };
  }

  const degrees = engine.citationDegrees(from, to, posts.length);
  const inDegree = new Map<number, number>();
  posts.forEach((post, index) => inDegree.set(post.id, degrees.in[index] ?? 0));
  return { processed: degrees.processed, inDegree, citationsByPost };
}
