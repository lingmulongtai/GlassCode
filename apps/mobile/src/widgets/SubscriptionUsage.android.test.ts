import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@expo/ui/jetpack-compose", () => ({
  Box: "Box",
  Button: "Button",
  Column: "Column",
  Image: "Image",
  Row: "Row",
  Spacer: "Spacer",
  Text: "Text",
  getMaterialColors: () => ({
    surface: "#111111",
    onSurface: "#ffffff",
    onSurfaceVariant: "#aaaaaa",
    surfaceVariant: "#222222",
    error: "#ff4444",
  }),
}));

vi.mock("@expo/ui/jetpack-compose/modifiers", () => {
  const mod =
    (name: string) =>
    (...args: unknown[]) => ({ name, args });
  return {
    background: mod("background"),
    cornerRadius: mod("cornerRadius"),
    fillMaxSize: mod("fillMaxSize"),
    fillMaxWidth: mod("fillMaxWidth"),
    height: mod("height"),
    padding: mod("padding"),
    paddingAll: mod("paddingAll"),
    size: mod("size"),
    width: mod("width"),
  };
});

vi.mock("expo-widgets", () => ({
  createWidget: (_name: string, layout: unknown) => layout,
}));

import { SubscriptionUsage } from "./SubscriptionUsage.android";
import { buildSubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

const checkedAt = "2026-09-05T12:00:00.000Z";
const now = Date.parse(checkedAt);

function collectGlanceViolations(node: unknown, violations: number[] = []): number[] {
  if (!node || typeof node !== "object") return violations;
  if (Array.isArray(node)) {
    for (const item of node) collectGlanceViolations(item, violations);
    return violations;
  }
  const el = node as { type?: unknown; props?: { children?: unknown } };
  const rawChildren = el.props?.children;
  const flatChildren = (Array.isArray(rawChildren) ? rawChildren : rawChildren ? [rawChildren] : [])
    .flat(Infinity)
    .filter((child) => child !== null && child !== undefined && child !== false);
  if ((el.type === "Column" || el.type === "Row") && flatChildren.length > 10) {
    violations.push(flatChildren.length);
  }
  for (const child of flatChildren) collectGlanceViolations(child, violations);
  return violations;
}

describe("SubscriptionUsage.android", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders header mark, Usage title, Updated time, reset duration, low red percent, pace arrow, and respects Glance limits", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const presentations = new Map([
      [
        EnvironmentId.make("env-1"),
        {
          entry: { target: { label: "Local" } },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("codex-1"),
                driver: ProviderDriverKind.make("codex"),
                enabled: true,
                installed: true,
                version: null,
                status: "ready" as const,
                auth: { status: "authenticated" as const, email: "a@example.com" },
                checkedAt,
                models: [],
                slashCommands: [],
                skills: [],
                usageLimits: {
                  checkedAt,
                  windows: [
                    {
                      id: "session",
                      kind: "session" as const,
                      label: "Session",
                      usedPercent: 92,
                      resetsAt: "2026-09-05T14:15:00.000Z",
                      windowDurationMins: 300,
                    },
                    {
                      id: "weekly",
                      kind: "weekly" as const,
                      label: "Weekly",
                      usedPercent: 30,
                      resetsAt: "2026-09-08T12:00:00.000Z",
                      windowDurationMins: 10_080,
                    },
                  ],
                },
              },
              {
                instanceId: ProviderInstanceId.make("claude-1"),
                driver: ProviderDriverKind.make("claudeAgent"),
                enabled: true,
                installed: true,
                version: null,
                status: "ready" as const,
                auth: { status: "authenticated" as const, email: "b@example.com" },
                checkedAt,
                models: [],
                slashCommands: [],
                skills: [],
                usageLimits: {
                  checkedAt,
                  windows: [
                    {
                      id: "session",
                      kind: "session" as const,
                      label: "Session",
                      usedPercent: 45,
                      resetsAt: "2026-09-05T13:30:00.000Z",
                      windowDurationMins: 300,
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    ]);

    const snapshot = buildSubscriptionUsageSnapshot(
      presentations,
      "glasscode://settings/usage?tab=limits",
      Infinity,
    );

    const tree = SubscriptionUsage(snapshot, {
      colorScheme: "dark",
      width: 320,
      height: 260,
      configuration: undefined,
    });
    expect(collectGlanceViolations(tree)).toEqual([]);

    const serialized = JSON.stringify(tree);
    expect(serialized).toContain("open-app");
    expect(serialized).toContain("agent_activity_mark");
    expect(serialized).toContain('"Usage"');
    expect(serialized).toContain("Updated ");
    expect(serialized).toContain("Codex");
    expect(serialized).toContain("Claude");
    expect(serialized).toContain("resets in 2h 15m");
    expect(serialized).toContain("8%");
    expect(serialized).toContain("#ff4444");
    expect(serialized).toContain(" ↗");
  });

  it("renders overflow note when windows exceed small widget capacity", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const windows = Array.from({ length: 10 }, (_, index) => ({
      id: `w-${index}`,
      kind: index === 0 ? ("session" as const) : ("weekly" as const),
      label: `Window ${index}`,
      usedPercent: 20,
      resetsAt: "2026-09-05T15:00:00.000Z",
    }));
    const presentations = new Map([
      [
        EnvironmentId.make("env-1"),
        {
          entry: { target: { label: "Local" } },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("codex-1"),
                driver: ProviderDriverKind.make("codex"),
                enabled: true,
                installed: true,
                version: null,
                status: "ready" as const,
                auth: { status: "authenticated" as const, email: "a@example.com" },
                checkedAt,
                models: [],
                slashCommands: [],
                skills: [],
                usageLimits: { checkedAt, windows },
              },
            ],
          },
        },
      ],
    ]);

    const snapshot = buildSubscriptionUsageSnapshot(
      presentations,
      "glasscode://settings/usage?tab=limits",
      6,
    );
    const small = SubscriptionUsage(snapshot, {
      colorScheme: "light",
      width: 180,
      height: 130,
      configuration: undefined,
    });
    expect(collectGlanceViolations(small)).toEqual([]);
    expect(JSON.stringify(small)).toContain("more in GlassCode");
  });

  it("handles undefined props before first publish and preserves windows after expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now + 60 * 60_000);

    const beforeFirstPublish = SubscriptionUsage(
      undefined as unknown as Parameters<typeof SubscriptionUsage>[0],
      {
        colorScheme: "dark",
        width: 250,
        height: 180,
        configuration: undefined,
      },
    );
    expect(collectGlanceViolations(beforeFirstPublish)).toEqual([]);
    expect(JSON.stringify(beforeFirstPublish)).toContain('"Usage"');

    const snapshot = buildSubscriptionUsageSnapshot(
      new Map([
        [
          EnvironmentId.make("env-1"),
          {
            entry: { target: { label: "Local" } },
            serverConfig: {
              providers: [
                {
                  instanceId: ProviderInstanceId.make("antigravity-1"),
                  driver: ProviderDriverKind.make("antigravity"),
                  enabled: true,
                  installed: true,
                  version: null,
                  status: "ready" as const,
                  auth: { status: "authenticated" as const, email: "a@example.com" },
                  checkedAt,
                  models: [],
                  slashCommands: [],
                  skills: [],
                  usageLimits: {
                    checkedAt,
                    windows: [
                      {
                        id: "session",
                        kind: "session" as const,
                        label: "Session",
                        usedPercent: 25,
                        resetsAt: "2026-09-05T15:00:00.000Z",
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      ]),
      "glasscode://settings/usage?tab=limits",
    );

    const staleTree = SubscriptionUsage(snapshot, {
      colorScheme: "dark",
      width: 320,
      height: 200,
      configuration: undefined,
    });
    const serialized = JSON.stringify(staleTree);
    expect(serialized).toContain("Antigravity");
    expect(serialized).toContain("75%");
  });
});
