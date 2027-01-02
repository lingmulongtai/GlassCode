import * as Schema from "effect/Schema";

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export type AnnotationTool = "pen" | "redact";

export type AnnotationShape =
  | {
      readonly id: string;
      readonly kind: "circle";
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
      readonly color: string;
      readonly strokeWidth: number;
    }
  | {
      readonly id: string;
      readonly kind: "arrow";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly color: string;
      readonly strokeWidth: number;
    }
  | {
      readonly id: string;
      readonly kind: "strikethrough";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly color: string;
      readonly strokeWidth: number;
    }
  | {
      readonly id: string;
      readonly kind: "freehand";
      readonly points: readonly Point2D[];
      readonly color: string;
      readonly strokeWidth: number;
    }
  | {
      readonly id: string;
      readonly kind: "redact";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };

export class FailClosedRedactionError extends Schema.TaggedError<FailClosedRedactionError>()(
  "FailClosedRedactionError",
  { reason: Schema.optional(Schema.String) },
) {
  override get message(): string {
    return this.reason ?? "fail_closed_redaction";
  }
}

export const isFailClosedRedactionError = Schema.is(FailClosedRedactionError);

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function boundsOf(points: readonly Point2D[]) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/** Classifies a single-pen stroke into circle, arrow, strikethrough, freehand, or blackout box. */
export function classifyPenStroke(input: {
  readonly id: string;
  readonly points: readonly Point2D[];
  readonly tool: AnnotationTool;
  readonly color: string;
  readonly strokeWidth?: number;
}): AnnotationShape | null {
  const { id, points, tool, color } = input;
  const strokeWidth = input.strokeWidth ?? 3.5;
  if (points.length < 2) return null;

  const box = boundsOf(points);

  if (tool === "redact") {
    const pad = 8;
    return {
      id,
      kind: "redact",
      x: Math.max(0, box.minX - pad),
      y: Math.max(0, box.minY - pad),
      width: Math.max(24, box.width + pad * 2),
      height: Math.max(18, box.height + pad * 2),
    };
  }

  const first = points[0]!;
  const last = points[points.length - 1]!;
  const endToEnd = dist(first, last);
  const diag = Math.hypot(box.width, box.height);
  let pathLen = 0;
  for (let i = 1; i < points.length; i += 1) {
    pathLen += dist(points[i - 1]!, points[i]!);
  }
  if (pathLen < 12) return null;

  // 1. Closed loop -> circle / ellipse highlight
  if (
    points.length >= 8 &&
    diag >= 28 &&
    box.width >= 18 &&
    box.height >= 18 &&
    endToEnd <= diag * 0.36 &&
    pathLen >= diag * 1.9
  ) {
    return {
      id,
      kind: "circle",
      cx: (box.minX + box.maxX) * 0.5,
      cy: (box.minY + box.maxY) * 0.5,
      rx: Math.max(12, box.width * 0.5),
      ry: Math.max(12, box.height * 0.5),
      color,
      strokeWidth,
    };
  }

  // 2. Horizontal zigzag -> strikethrough
  let horizontalReversals = 0;
  let lastDir = 0;
  for (let i = 1; i < points.length; i += 1) {
    const dx = points[i]!.x - points[i - 1]!.x;
    if (Math.abs(dx) < 4) continue;
    const dir = dx > 0 ? 1 : -1;
    if (lastDir !== 0 && dir !== lastDir) {
      horizontalReversals += 1;
    }
    lastDir = dir;
  }
  if (horizontalReversals >= 2 && box.width >= 36 && box.height <= box.width * 0.55) {
    const midY = (box.minY + box.maxY) * 0.5;
    return {
      id,
      kind: "strikethrough",
      x1: box.minX,
      y1: midY,
      x2: box.maxX,
      y2: midY,
      color,
      strokeWidth,
    };
  }

  // 3. Nearly straight stroke -> arrow
  if (endToEnd >= 28 && pathLen / endToEnd <= 1.24) {
    return {
      id,
      kind: "arrow",
      x1: first.x,
      y1: first.y,
      x2: last.x,
      y2: last.y,
      color,
      strokeWidth,
    };
  }

  return {
    id,
    kind: "freehand",
    points,
    color,
    strokeWidth,
  };
}

/**
 * Fail-closed redaction gate: if the user placed any blackout redaction boxes on an image,
 * refuses to proceed unless a verified composited output URI distinct from the original exists.
 */
export function assertFailClosedRedaction(input: {
  readonly shapes: ReadonlyArray<AnnotationShape>;
  readonly originalUri: string | null;
  readonly compositedUri: string | null;
}): void {
  const hasRedactions = input.shapes.some((shape) => shape.kind === "redact");
  if (!hasRedactions) return;
  if (!input.originalUri) return;
  if (!input.compositedUri || input.compositedUri === input.originalUri) {
    throw new FailClosedRedactionError({});
  }
}

export function summarizeAnnotationShapes(shapes: ReadonlyArray<AnnotationShape>): string {
  if (shapes.length === 0) return "";
  const counts: Record<AnnotationShape["kind"], number> = {
    circle: 0,
    arrow: 0,
    strikethrough: 0,
    freehand: 0,
    redact: 0,
  };
  for (const s of shapes) {
    counts[s.kind] += 1;
  }
  const parts: string[] = [];
  if (counts.circle > 0) parts.push(`${counts.circle} circle${counts.circle > 1 ? "s" : ""}`);
  if (counts.arrow > 0) parts.push(`${counts.arrow} arrow${counts.arrow > 1 ? "s" : ""}`);
  if (counts.strikethrough > 0)
    parts.push(`${counts.strikethrough} strikethrough${counts.strikethrough > 1 ? "s" : ""}`);
  if (counts.freehand > 0)
    parts.push(`${counts.freehand} sketch${counts.freehand > 1 ? "es" : ""}`);
  if (counts.redact > 0)
    parts.push(`${counts.redact} redacted region${counts.redact > 1 ? "s" : ""}`);
  return parts.join(", ");
}

export type PreviewViewportPreset = "phone" | "tablet" | "desktop";

export function previewViewportWidthPx(preset: PreviewViewportPreset): number | null {
  if (preset === "phone") return 390;
  if (preset === "tablet") return 768;
  return null;
}

export function buildLocalPreviewContextPrompt(input: {
  readonly url: string;
  readonly viewport: PreviewViewportPreset;
  readonly consoleErrors?: ReadonlyArray<string>;
  readonly shapes?: ReadonlyArray<AnnotationShape>;
  readonly note?: string;
}): string {
  const width = previewViewportWidthPx(input.viewport);
  const vpLabel =
    input.viewport === "desktop" ? "Desktop (100%)" : `${input.viewport} (${width}px)`;
  const lines: string[] = [`[Local Preview] URL: ${input.url} · Viewport: ${vpLabel}`];
  const shapeSummary = summarizeAnnotationShapes(input.shapes ?? []);
  if (shapeSummary) {
    lines.push(`Annotations: ${shapeSummary}`);
  }
  const errors = (input.consoleErrors ?? []).filter((e) => e.trim().length > 0).slice(0, 5);
  if (errors.length > 0) {
    lines.push(`Console / load issues:\n${errors.map((e) => `- ${e.trim()}`).join("\n")}`);
  }
  if (input.note?.trim()) {
    lines.push(`Note: ${input.note.trim()}`);
  }
  return lines.join("\n");
}
