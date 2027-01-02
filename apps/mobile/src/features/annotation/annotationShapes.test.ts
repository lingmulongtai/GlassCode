import { describe, expect, it } from "vite-plus/test";

import {
  assertFailClosedRedaction,
  buildLocalPreviewContextPrompt,
  classifyPenStroke,
  FailClosedRedactionError,
  summarizeAnnotationShapes,
  type Point2D,
} from "./annotationShapes";

describe("annotationShapes", () => {
  it("recognizes closed loops as circles, straight drags as arrows, and zigzags as strikethroughs", () => {
    const circlePts: Point2D[] = Array.from({ length: 24 }, (_, i) => {
      const a = (i / 23) * Math.PI * 2;
      return { x: 100 + Math.cos(a) * 40, y: 100 + Math.sin(a) * 40 };
    });
    const circle = classifyPenStroke({
      id: "s1",
      points: circlePts,
      tool: "pen",
      color: "#F43F5E",
    });
    expect(circle?.kind).toBe("circle");

    const arrow = classifyPenStroke({
      id: "s2",
      points: [
        { x: 10, y: 10 },
        { x: 50, y: 40 },
        { x: 100, y: 80 },
      ],
      tool: "pen",
      color: "#F43F5E",
    });
    expect(arrow?.kind).toBe("arrow");

    const strike = classifyPenStroke({
      id: "s3",
      points: [
        { x: 10, y: 50 },
        { x: 90, y: 52 },
        { x: 15, y: 55 },
        { x: 95, y: 53 },
      ],
      tool: "pen",
      color: "#F43F5E",
    });
    expect(strike?.kind).toBe("strikethrough");

    const redact = classifyPenStroke({
      id: "s4",
      points: [
        { x: 20, y: 20 },
        { x: 120, y: 60 },
      ],
      tool: "redact",
      color: "#000000",
    });
    expect(redact?.kind).toBe("redact");
    expect(summarizeAnnotationShapes([circle!, arrow!, strike!, redact!])).toContain(
      "1 redacted region",
    );
  });

  it("enforces fail-closed redaction when blackout boxes exist on an image", () => {
    const redactShape = classifyPenStroke({
      id: "r1",
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 40 },
      ],
      tool: "redact",
      color: "#000000",
    })!;

    expect(() =>
      assertFailClosedRedaction({
        shapes: [redactShape],
        originalUri: "file:///orig.png",
        compositedUri: null,
      }),
    ).toThrow(FailClosedRedactionError);

    expect(() =>
      assertFailClosedRedaction({
        shapes: [redactShape],
        originalUri: "file:///orig.png",
        compositedUri: "file:///orig.png",
      }),
    ).toThrow(FailClosedRedactionError);

    expect(() =>
      assertFailClosedRedaction({
        shapes: [redactShape],
        originalUri: "file:///orig.png",
        compositedUri: "file:///redacted.png",
      }),
    ).not.toThrow();
  });

  it("builds structured Local Preview context prompt with URL, viewport, and console errors", () => {
    const prompt = buildLocalPreviewContextPrompt({
      url: "http://localhost:5173/dashboard",
      viewport: "tablet",
      consoleErrors: ["TypeError: undefined is not a function"],
      note: "Sidebar overlaps chart on 768px",
    });
    expect(prompt).toContain("http://localhost:5173/dashboard");
    expect(prompt).toContain("tablet (768px)");
    expect(prompt).toContain("TypeError: undefined is not a function");
    expect(prompt).toContain("Sidebar overlaps chart");
  });
});
