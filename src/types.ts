/**
 * Contratos compartidos de ¿you? (edición 2027).
 *
 * Los nombres de campo JSON son siempre snake_case y coinciden con
 * backend/src/models.rs, contracts/openapi.yaml y el crate WASM.
 */

export const ROOM_SLUGS = ["desahogo", "ideas", "dudas", "random"] as const;
export type RoomSlug = (typeof ROOM_SLUGS)[number];

export interface RoomInfo {
  slug: RoomSlug;
  name: string;
  tagline: string;
  description: string;
  accent: string;
}

export const ROOM_INFO: Record<RoomSlug, RoomInfo> = {
  desahogo: {
    slug: "desahogo",
    name: "Desahogo",
    tagline: "Lo que no cabe en otro sitio.",
    description:
      "Confesiones, cansancio y cosas dichas a las once y media de la noche. Aquí se escucha antes de opinar.",
    accent: "#ff7a5c",
  },
  ideas: {
    slug: "ideas",
    name: "Ideas",
    tagline: "Chispas que aún no sabes si son proyecto.",
    description:
      "Inventos improbables, manifiestos a medio escribir y preguntas del tipo «¿esto ya existe?».",
    accent: "#d7ff5b",
  },
  dudas: {
    slug: "dudas",
    name: "Dudas",
    tagline: "Preguntas que no sabes a quién hacer.",
    description:
      "Dudas propias y ajenas. Aquí nadie promete tener la razón, solo pensarla contigo.",
    accent: "#9cc1ff",
  },
  random: {
    slug: "random",
    name: "Random",
    tagline: "El resto. Y está bien.",
    description:
      "Humor, rarezas y confesiones que no necesitan sala propia. La válvula de escape del tablero.",
    accent: "#c9a7ff",
  },
};

export function isRoomSlug(value: string): value is RoomSlug {
  return (ROOM_SLUGS as readonly string[]).includes(value);
}

/** TTL no negociable: 24 horas, en segundos. */
export const TTL_SECONDS = 86_400;

export const LIMITS = {
  title: 90,
  body: 1_200,
  rateMax: 6,
  rateWindowSecs: 60,
  cooldownSecs: 5,
} as const;

export type TtlTone = 0 | 1 | 2 | 3;

export interface Post {
  id: number;
  thread_id: number;
  room: RoomSlug;
  body: string;
  created_at: number;
  expires_at: number;
  is_op: boolean;
  cites: number[];
  /** Solo existe en la demo local; la API no devuelve identidad de autor. */
  local?: boolean;
}

export interface Thread {
  id: number;
  room: RoomSlug;
  title: string;
  created_at: number;
  expires_at: number;
  last_activity_at: number;
  reply_count: number;
  citations_count: number;
  posts: Post[];
  local?: boolean;
}

export interface ThreadMetrics {
  replies: number;
  recent_replies: number;
  citations: number;
  tension: number;
  activity: number;
  remaining_secs: number;
  tone: TtlTone;
}

export type FeedSort = "recent" | "activity" | "tension" | "expiring";
export type QuickFilter = "all" | "unanswered" | "conversation" | "dying";

export type PreviewTarget = { kind: "thread" | "post"; id: number };

export type ThreadState = "active" | "gone" | "missing";
export type PostState = "active" | "gone" | "missing";

/** Cuerpo de error uniforme de la API (4xx/5xx). */
export interface ApiErrorBody {
  error: {
    code: "VALIDATION_ERROR" | "NOT_FOUND" | "EXPIRED" | "RATE_LIMITED" | "PAYLOAD_TOO_LARGE" | "INTERNAL_ERROR";
    message: string;
    fields?: Record<string, string>;
  };
}

export type ServerEvent =
  | { type: "hello"; now: number; ttl_seconds: number }
  | { type: "thread_created"; thread: Thread }
  | { type: "post_created"; thread_id: number; post: Post; last_activity_at: number }
  | { type: "purged"; ids: number[]; at: number }
  | { type: "pong"; now: number };

export interface Stats {
  active_threads: number;
  active_posts: number;
  citations: number;
  next_expiry_at: number | null;
  server_time: number;
  ttl_seconds: number;
}
