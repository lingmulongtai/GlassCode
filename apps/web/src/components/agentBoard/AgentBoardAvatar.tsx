import { CheckIcon, ClockIcon, PencilIcon } from "lucide-react";

import { cn } from "~/lib/utils";

const SEAT_COLORS = [
  "#bda3ff",
  "#78c4ff",
  "#ff9ebc",
  "#ffbf69",
  "#67e0c0",
  "#e1eb86",
  "#90e4ff",
  "#e5abff",
] as const;

const HATS = [
  "M8 7V5h3V2h2v3h3v2 M10 1h4v3h-4z",
  "M4 8V2h2v2h2v2h8V4h2V2h2v6",
  "M5 7V4h2v2h2V2h2v4h2V2h2v4h2V4h2v3",
  "M5 7V5h3V3h8v2h3v2h3v2H4V7",
  "M11 7V4H8V3H6V1h5v2h2V1h5v2h-2v1h-3v3",
] as const;

const EYES = [
  "M8 10h2v3H8z M14 10h2v3h-2z",
  "M7 10h3v3H8v-1H7z M14 10h3v2h-1v1h-2z",
  "M7 12v-2h1V9h2v1h1v2H9v-1H8v1z M13 12v-2h1V9h2v1h1v2h-2v-1h-1v1z",
  "M7 10h3v3H7z M14 10h3v3h-3z",
  "M7 11h4v2H7z M13 11h4v2h-4z",
] as const;

function seatAccentColor(index: number): string {
  return SEAT_COLORS[Math.abs(index) % SEAT_COLORS.length] ?? SEAT_COLORS[0];
}

export function AgentBoardAvatar({
  index,
  size = "md",
  mark,
  live = false,
  dimmed = false,
}: {
  readonly index: number;
  readonly size?: "sm" | "md" | "lg";
  readonly mark?: "active" | "done" | "writer" | null;
  readonly live?: boolean;
  readonly dimmed?: boolean;
}) {
  const color = seatAccentColor(index);
  const kind = Math.abs(index) % HATS.length;
  const sizeClass =
    size === "lg"
      ? "size-12 rounded-full"
      : size === "sm"
        ? "size-7 rounded-lg"
        : "size-9 rounded-xl";
  const svgClass = size === "lg" ? "size-10" : size === "sm" ? "size-5" : "size-7";

  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-grid shrink-0 place-content-center border border-border/60 bg-muted/80 dark:bg-card",
        sizeClass,
        dimmed && "opacity-50",
      )}
      style={{
        borderColor: live ? color : undefined,
        boxShadow: live ? `0 0 0 2px var(--color-background), 0 0 0 3.5px ${color}` : undefined,
        backgroundColor: `color-mix(in srgb, ${color} 14%, var(--color-card))`,
      }}
    >
      <svg viewBox="0 0 24 24" shapeRendering="crispEdges" fill={color} className={svgClass}>
        <path d={HATS[kind]} />
        <path d="M5 6h14v1h2v3h2v4h-2v1h-2v1h-2v1h2v3h-2v-1h-1v3h-3v-2h-2v2H8v-3H7v1H5v-3h2v-1H5v-1H3v-1H1v-4h2V7h2z" />
        <path
          fill="var(--color-foreground)"
          opacity="0.22"
          d="M5 6h14v1H5z M3 7h2v3H3z M8 16h8v1H8z"
        />
        <path
          fill="var(--color-background)"
          opacity="0.35"
          d="M3 13h2v1h14v-1h2v2h-2v1H5v-1H3z M9 17h6v2H9z M5 19h2v1H5z M17 19h2v1h-2z"
        />
        <path fill="var(--color-background)" opacity="0.82" d="M6 8h12v1h1v4h-1v1H6v-1H5V9h1z" />
        <path d={`${EYES[kind]} M11 17h2v1h-2z`} />
      </svg>
      {mark ? (
        <span
          className="absolute -right-0.5 -bottom-0.5 inline-flex size-4 items-center justify-center rounded-full text-background ring-2 ring-background"
          style={{ backgroundColor: color }}
        >
          {mark === "active" ? (
            <ClockIcon className="size-2.5" />
          ) : mark === "writer" ? (
            <PencilIcon className="size-2.5" />
          ) : (
            <CheckIcon className="size-2.5" />
          )}
        </span>
      ) : null}
    </span>
  );
}
