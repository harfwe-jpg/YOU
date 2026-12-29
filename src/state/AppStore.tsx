import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  LIMITS,
  TTL_SECONDS,
  type Post,
  type PostState,
  type PreviewTarget,
  type RoomSlug,
  type Thread,
  type ThreadState,
} from "../types";
import { buildSeed } from "../seed";
import { fallbackEngine, initEngine, type Engine } from "../engine/engine";
import {
  extractCitationIds,
  validateReplyDraft,
  validateThreadDraft,
  type FieldErrors,
} from "../lib/text";

/* ------------------------------------------------------------------ */
/* Store del tablero                                                   */
/* ------------------------------------------------------------------ */

interface ForumState {
  /** Último id asignado. Si un id falta y es <= seqLast, se consideró purgado (410). */
  seqLast: number;
  threads: Record<number, Thread>;
}

type ForumAction =
  | { type: "add_thread"; thread: Thread; lastId: number }
  | { type: "add_reply"; threadId: number; post: Post; lastId: number }
  | { type: "purge"; now: number };

function createInitialForum(): ForumState {
  const seed = buildSeed(Math.floor(Date.now() / 1000));
  return { seqLast: seed.seqLast, threads: seed.threads };
}

function forumReducer(state: ForumState, action: ForumAction): ForumState {
  switch (action.type) {
    case "add_thread":
      return {
        seqLast: Math.max(state.seqLast, action.lastId),
        threads: { ...state.threads, [action.thread.id]: action.thread },
      };

    case "add_reply": {
      const thread = state.threads[action.threadId];
      if (!thread) return state;
      const posts = [...thread.posts, action.post];
      const updated: Thread = {
        ...thread,
        posts,
        reply_count: thread.reply_count + 1,
        citations_count: thread.citations_count + action.post.cites.length,
        last_activity_at: Math.max(thread.last_activity_at, action.post.created_at),
      };
      return {
        seqLast: Math.max(state.seqLast, action.lastId),
        threads: { ...state.threads, [thread.id]: updated },
      };
    }

    case "purge": {
      let changed = false;
      const threads: Record<number, Thread> = {};
      for (const thread of Object.values(state.threads)) {
        if (thread.expires_at <= action.now) {
          // Purga física: el hilo y sus respuestas salen del mapa. No hay archivo.
          changed = true;
          continue;
        }
        const alivePosts = thread.posts.filter((post) => post.expires_at > action.now);
        if (alivePosts.length !== thread.posts.length) {
          changed = true;
          if (alivePosts.length === 0) continue;
          threads[thread.id] = {
            ...thread,
            posts: alivePosts,
            reply_count: alivePosts.filter((post) => !post.is_op).length,
            last_activity_at: Math.max(...alivePosts.map((post) => post.created_at)),
          };
        } else {
          threads[thread.id] = thread;
        }
      }
      return changed ? { seqLast: state.seqLast, threads } : state;
    }
  }
}

export type PublishResult =
  | { ok: true; id: number }
  | { ok: false; message: string; fields?: FieldErrors };

interface PreviewState {
  target: PreviewTarget;
  pinned: boolean;
}

export interface AppContextValue {
  now: number;
  engine: Engine;
  threads: Thread[];
  seqLast: number;
  sessionStartedAt: number;

  createThread(input: { room: RoomSlug; title: string; body: string }): PublishResult;
  createReply(input: { threadId: number; body: string }): PublishResult;

  getThread(id: number): Thread | null;
  getPost(id: number): { post: Post; thread: Thread } | null;
  threadState(id: number): ThreadState;
  postState(id: number): PostState;

  /** Segundos que faltan para poder volver a publicar (cooldown anti-doble-envío). */
  publishCooldown: number;

  preview: PreviewState | null;
  hoverPreview(target: PreviewTarget): void;
  cancelHover(): void;
  /** El panel avisa cuando el puntero entra/sale para no cerrarse solo. */
  setPanelHover(hovering: boolean): void;
  openPreview(target: PreviewTarget): void;
  closePreview(): void;

  focusMode: boolean;
  setFocusMode(next: boolean): void;

  isDesktop: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window === "undefined" ? true : window.matchMedia(query).matches
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [forum, dispatch] = useReducer(forumReducer, null, createInitialForum);
  const [now, setNow] = useState<number>(() => Math.floor(Date.now() / 1000));
  const [engine, setEngine] = useState<Engine>(fallbackEngine);
  const sessionStartedAtRef = useRef<number>(now);

  const seqRef = useRef<number>(forum.seqLast);
  const stateRef = useRef<ForumState>(forum);
  stateRef.current = forum;

  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [focus, setFocus] = useState(false);
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const panelHoveredRef = useRef(false);
  const postTimesRef = useRef<number[]>([]);

  /* Reloj compartido: 1 tick por segundo, re-alineado al volver a la pestaña. */
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    const id = window.setInterval(tick, 1000);
    const onVisibility = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  /* Carga única del motor WASM; si falla, el motor TS ya está activo. */
  useEffect(() => {
    let cancelled = false;
    void initEngine().then((loaded) => {
      if (!cancelled) setEngine(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /* Purga perezosa: cada segundo se elimina lo que ha cruzado su TTL. */
  useEffect(() => {
    dispatch({ type: "purge", now });
  }, [now]);

  /* Al cambiar de ruta: cerrar vista previa y salir del foco. */
  useEffect(() => {
    const onHashChange = () => {
      clearPreviewTimers();
      panelHoveredRef.current = false;
      setPreview(null);
      setFocus(false);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const threads = useMemo(() => Object.values(forum.threads), [forum.threads]);

  /* ---------------------------------------------------------------- */
  /* Búsquedas y estados                                               */
  /* ---------------------------------------------------------------- */

  function getThread(id: number): Thread | null {
    const thread = forum.threads[id];
    return thread && thread.expires_at > now ? thread : null;
  }

  function getPost(id: number): { post: Post; thread: Thread } | null {
    if (!Number.isInteger(id) || id < 1) return null;
    for (const thread of Object.values(forum.threads)) {
      if (thread.expires_at <= now) continue;
      const post = thread.posts.find((candidate) => candidate.id === id);
      if (post) return { post, thread };
    }
    return null;
  }

  function threadState(id: number): ThreadState {
    if (!Number.isInteger(id) || id < 1) return "missing";
    const thread = forum.threads[id];
    if (thread) return thread.expires_at > now ? "active" : "gone";
    // ¿El id existe como respuesta activa de otro hilo? Entonces no es un hilo.
    for (const candidate of Object.values(forum.threads)) {
      if (candidate.posts.some((post) => post.id === id)) return "missing";
    }
    return id <= forum.seqLast ? "gone" : "missing";
  }

  function postState(id: number): PostState {
    if (!Number.isInteger(id) || id < 1) return "missing";
    for (const thread of Object.values(forum.threads)) {
      const post = thread.posts.find((candidate) => candidate.id === id);
      if (post) return thread.expires_at > now ? "active" : "gone";
    }
    return id <= forum.seqLast ? "gone" : "missing";
  }

  /* ---------------------------------------------------------------- */
  /* Rate limit en memoria (misma ventana que el backend)              */
  /* ---------------------------------------------------------------- */

  function rateCheck(t: number): { ok: true } | { ok: false; message: string } {
    const recent = postTimesRef.current.filter((x) => t - x < LIMITS.rateWindowSecs);
    postTimesRef.current = recent;

    const last = recent[recent.length - 1];
    if (last !== undefined && t - last < LIMITS.cooldownSecs) {
      const wait = Math.max(1, Math.ceil(LIMITS.cooldownSecs - (t - last)));
      return { ok: false, message: `Respira: podrás publicar otra vez en ${wait} s.` };
    }
    if (recent.length >= LIMITS.rateMax) {
      const oldest = recent[0]!;
      const wait = Math.max(1, Math.ceil(LIMITS.rateWindowSecs - (t - oldest)));
      return {
        ok: false,
        message: `Máximo ${LIMITS.rateMax} voces por minuto. Vuelve a intentarlo en ${wait} s.`,
      };
    }
    return { ok: true };
  }

  function registerPost(t: number) {
    postTimesRef.current = [
      ...postTimesRef.current.filter((x) => t - x < LIMITS.rateWindowSecs),
      t,
    ];
  }

  /* ---------------------------------------------------------------- */
  /* Publicación                                                       */
  /* ---------------------------------------------------------------- */

  function createThread(input: { room: RoomSlug; title: string; body: string }): PublishResult {
    const draft = validateThreadDraft(input);
    if (!draft.ok) return { ok: false, message: draft.message, fields: draft.fields };

    const t = Math.floor(Date.now() / 1000);
    const gate = rateCheck(t);
    if (!gate.ok) return { ok: false, message: gate.message };

    const id = seqRef.current + 1;
    seqRef.current = id;

    const expiresAt = t + TTL_SECONDS;
    const cites = extractCitationIds(draft.value.body);
    const op: Post = {
      id,
      thread_id: id,
      room: input.room,
      body: draft.value.body,
      created_at: t,
      expires_at: expiresAt,
      is_op: true,
      cites,
      local: true,
    };
    const thread: Thread = {
      id,
      room: input.room,
      title: draft.value.title,
      created_at: t,
      expires_at: expiresAt,
      last_activity_at: t,
      reply_count: 0,
      citations_count: cites.length,
      posts: [op],
      local: true,
    };

    registerPost(t);
    dispatch({ type: "add_thread", thread, lastId: id });
    return { ok: true, id };
  }

  function createReply(input: { threadId: number; body: string }): PublishResult {
    const draft = validateReplyDraft(input);
    if (!draft.ok) return { ok: false, message: draft.message, fields: draft.fields };

    const t = Math.floor(Date.now() / 1000);
    const thread = stateRef.current.threads[input.threadId];
    if (!thread || thread.expires_at <= t) {
      return { ok: false, message: "Este hilo ya no existe. La purga fue física." };
    }

    const gate = rateCheck(t);
    if (!gate.ok) return { ok: false, message: gate.message };

    const id = seqRef.current + 1;
    seqRef.current = id;

    const cites = extractCitationIds(draft.value.body);
    const post: Post = {
      id,
      thread_id: thread.id,
      room: thread.room,
      body: draft.value.body,
      created_at: t,
      expires_at: Math.min(t + TTL_SECONDS, thread.expires_at),
      is_op: false,
      cites,
      local: true,
    };

    registerPost(t);
    dispatch({ type: "add_reply", threadId: thread.id, post, lastId: id });
    return { ok: true, id };
  }

  /* ---------------------------------------------------------------- */
  /* Vista previa (hover / click)                                      */
  /* ---------------------------------------------------------------- */

  // `clearPreviewTimers` y `scheduleClose` se definen como funciones
  // (no se capturan en efectos) para no depender del orden de render.
  function clearPreviewTimers() {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }

  /**
   * Cierre diferido: da margen a que el puntero viaje desde la cita hasta el
   * panel. Si entra en el panel, `setPanelHover(true)` lo cancela.
   */
  function scheduleClose(delay = 220) {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      if (panelHoveredRef.current) return;
      setPreview((current) => (current && !current.pinned ? null : current));
    }, delay);
  }

  function cancelHover() {
    // Salir de una cita: se cancela una apertura pendiente y se programa el
    // cierre. Si el puntero entra en el panel antes, el cierre no ocurre.
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    if (preview && !preview.pinned) scheduleClose();
  }

  function hoverPreview(target: PreviewTarget) {
    // En móvil o en modo foco no hay hover: se abre con click.
    if (!isDesktop || focus || preview?.pinned || panelHoveredRef.current) return;
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (openTimer.current !== null) window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null;
      setPreview((current) => (current?.pinned ? current : { target, pinned: false }));
    }, 180);
  }

  function setPanelHover(hovering: boolean) {
    panelHoveredRef.current = hovering;
    if (hovering) {
      if (closeTimer.current !== null) {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      return;
    }
    // Al salir del panel, la vista previa no fijada se recoge sola.
    scheduleClose(160);
  }

  function openPreview(target: PreviewTarget) {
    clearPreviewTimers();
    panelHoveredRef.current = false;
    setPreview({ target, pinned: true });
  }

  function closePreview() {
    clearPreviewTimers();
    panelHoveredRef.current = false;
    setPreview(null);
  }

  function setFocusMode(next: boolean) {
    if (next) {
      clearPreviewTimers();
      panelHoveredRef.current = false;
      setPreview((current) => (current && !current.pinned ? null : current));
    }
    setFocus(next);
  }

  const lastPostAt = postTimesRef.current[postTimesRef.current.length - 1];
  const publishCooldown =
    lastPostAt === undefined
      ? 0
      : Math.min(
          LIMITS.cooldownSecs,
          Math.max(0, Math.ceil(lastPostAt + LIMITS.cooldownSecs - now))
        );

  const value: AppContextValue = {
    now,
    engine,
    threads,
    seqLast: forum.seqLast,
    sessionStartedAt: sessionStartedAtRef.current,
    createThread,
    createReply,
    getThread,
    getPost,
    threadState,
    postState,
    publishCooldown,
    preview,
    hoverPreview,
    cancelHover,
    setPanelHover,
    openPreview,
    closePreview,
    focusMode: focus,
    setFocusMode,
    isDesktop,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp debe usarse dentro de <AppProvider>");
  return context;
}
