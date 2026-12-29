import { useEffect, useState } from "react";
import { isRoomSlug, type RoomSlug } from "./types";

/**
 * Enrutador mínimo por hash.
 *
 * La demo se sirve como un único HTML (vite-plugin-singlefile), así que las
 * rutas viven tras `#/` para funcionar en cualquier hosting estático sin
 * fallback del servidor. En producción con nginx las mismas vistas se sirven
 * en `/`, `/desahogo`, `/ideas`, `/dudas`, `/random`, `/hilo/:id` y `/sistema`.
 */
export type Route =
  | { name: "feed"; room: RoomSlug | null }
  | { name: "thread"; id: number }
  | { name: "system" }
  | { name: "notFound" };

export function parseHash(hash: string): Route {
  const withoutHash = hash.startsWith("#") ? hash.slice(1) : hash;
  const path = withoutHash.split("?")[0] ?? "";
  const parts = path.split("/").filter(Boolean);

  if (parts.length === 0) return { name: "feed", room: null };

  if (parts.length === 1) {
    const only = parts[0]!;
    if (isRoomSlug(only)) return { name: "feed", room: only };
    if (only === "sistema") return { name: "system" };
    return { name: "notFound" };
  }

  if (parts.length === 2 && parts[0] === "hilo") {
    const raw = parts[1]!;
    const id = Number(raw);
    if (/^\d{1,12}$/.test(raw) && Number.isSafeInteger(id) && id > 0) {
      return { name: "thread", id };
    }
  }

  return { name: "notFound" };
}

export function routeKeyOf(route: Route): string {
  switch (route.name) {
    case "feed":
      return `feed:${route.room ?? "all"}`;
    case "thread":
      return `thread:${route.id}`;
    case "system":
      return "system";
    case "notFound":
      return "404";
  }
}

export function navigate(path: string): void {
  const target = path.startsWith("#") ? path : `#${path}`;
  if (window.location.hash !== target) window.location.hash = target;
}

export function useRoute(): Route {
  const [hash, setHash] = useState<string>(() => window.location.hash);
  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  return parseHash(hash);
}
