import { ROOM_INFO, type RoomSlug } from "../types";
import { cn } from "../utils/cn";

export function RoomTag({ room, className }: { room: RoomSlug; className?: string }) {
  const info = ROOM_INFO[room];
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}>
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: info.accent }}
      />
      <span style={{ color: info.accent }}>/{info.slug}</span>
    </span>
  );
}
