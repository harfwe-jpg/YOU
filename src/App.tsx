import { useEffect, type ReactNode } from "react";
import { AppProvider, useApp } from "./state/AppStore";
import { routeKeyOf, useRoute } from "./routes";
import {
  Footer,
  LeftRail,
  MobileRooms,
  RightRail,
  TopBar,
} from "./components/Chrome";
import { PreviewOverlay, PreviewPanel } from "./components/PreviewPanel";
import { FeedPage } from "./pages/FeedPage";
import { ThreadPage } from "./pages/ThreadPage";
import { SystemPage } from "./pages/SystemPage";
import type { RoomSlug } from "./types";
import { cn } from "./utils/cn";

function RouteNotFound() {
  return (
    <div className="mx-auto max-w-xl px-2 py-14 text-center sm:py-24">
      <p className="kicker">HTTP 404 · NOT FOUND</p>
      <h1 className="display-soft mt-4 font-display text-[3rem] font-medium leading-[0.95] tracking-[-0.035em] text-bone sm:text-[4rem]">
        Esta página nunca{" "}
        <em className="font-light italic text-bone/85">existió.</em>
      </h1>
      <p className="mx-auto mt-5 max-w-md text-[14px] leading-[1.78] text-bone-dim">
        Puede que el enlace esté mal escrito. Aquí no hay nada que purgar.
      </p>
      <a href="#/" className="btn-lime mt-7">
        Volver al tablero
      </a>
    </div>
  );
}

function Shell() {
  const app = useApp();
  const route = useRoute();
  const currentKey = routeKeyOf(route);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [currentKey]);

  // Esc: primero cierra la vista previa; si no hay, sale del modo lectura.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (app.preview) {
        app.closePreview();
        return;
      }
      if (app.focusMode) app.setFocusMode(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [app.preview, app.focusMode]);

  let content: ReactNode;
  switch (route.name) {
    case "feed":
      content = <FeedPage key={route.room ?? "home"} room={route.room} />;
      break;
    case "thread":
      content = <ThreadPage key={route.id} id={route.id} />;
      break;
    case "system":
      content = <SystemPage />;
      break;
    default:
      content = <RouteNotFound />;
  }

  let activeRoom: RoomSlug | null | undefined;
  if (route.name === "feed") activeRoom = route.room;
  else if (route.name === "thread") activeRoom = app.getThread(route.id)?.room;

  const showRoomsBar =
    !app.focusMode && (route.name === "feed" || route.name === "thread");
  const isSystemLayout = !app.focusMode && route.name === "system";
  const showPreviewOverlay =
    app.preview !== null && (app.focusMode || !app.isDesktop);

  return (
    <div className="flex min-h-screen flex-col">
      <TopBar routeName={route.name} />

      {showRoomsBar && <MobileRooms activeRoom={activeRoom} />}

      {app.focusMode ? (
        <main className="mx-auto w-full max-w-[860px] flex-1 px-5 py-7 sm:px-8 sm:py-10">
          {content}
        </main>
      ) : isSystemLayout ? (
        <main className="mx-auto w-full max-w-[1120px] flex-1 px-5 py-6 sm:px-8 sm:py-10">
          {content}
        </main>
      ) : (
        <div className="mx-auto w-full max-w-[1400px] flex-1 px-5 py-2 sm:px-8 sm:py-4">
          <div className="grid gap-x-8 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[208px_minmax(0,1fr)_300px]">
            <aside className="hidden xl:block">
              <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pb-10 pr-1">
                <LeftRail activeRoom={activeRoom} />
              </div>
            </aside>

            <main className="min-w-0">{content}</main>

            <aside className="hidden lg:block">
              <div
                className={cn(
                  "sticky top-[7.25rem] xl:top-24",
                  app.preview
                    ? ""
                    : "max-h-[calc(100vh-8rem)] overflow-y-auto pb-10 pr-1"
                )}
              >
                {app.preview ? (
                  <PreviewPanel className="max-h-[calc(100vh-7.5rem)]" />
                ) : (
                  <RightRail />
                )}
              </div>
            </aside>
          </div>
        </div>
      )}

      {!app.focusMode && <Footer />}

      {showPreviewOverlay && <PreviewOverlay />}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
