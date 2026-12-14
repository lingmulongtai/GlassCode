import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("../features/home/home-launch-splash", () => ({
  isLaunchSplashHidden: () => true,
  subscribeLaunchSplashHidden: () => () => {},
}));
vi.mock("../lib/afterInteractions", () => ({
  runAfterInteractions: (fn: () => void) => {
    fn();
    return { cancel: () => {} };
  },
}));
vi.mock("./threads", () => ({
  startOpeningEnvironmentThread: () => {},
}));

import { selectThreadsToPrewarm } from "./use-prewarm-visible-threads";

const env = EnvironmentId.make("env-1");

function thread(
  id: string,
  updatedAt: string,
  opts?: {
    archivedAt?: string | null;
    deletedAt?: string | null;
    pinnedAt?: string | null;
    settledAt?: string | null;
  },
) {
  return {
    environmentId: env,
    id: ThreadId.make(id),
    updatedAt,
    archivedAt: opts?.archivedAt ?? null,
    deletedAt: opts?.deletedAt ?? null,
    pinnedAt: opts?.pinnedAt ?? null,
    settledAt: opts?.settledAt ?? null,
  };
}

it("selects top pinned and recently updated active threads while skipping archived and deleted ones", () => {
  const picked = selectThreadsToPrewarm([
    thread("archived", "2026-12-14T10:00:00Z", { archivedAt: "2026-12-14T10:00:00Z" }),
    thread("deleted", "2026-12-14T10:00:00Z", { deletedAt: "2026-12-14T10:00:00Z" }),
    thread("settled", "2026-12-14T09:50:00Z", { settledAt: "2026-12-14T09:50:00Z" }),
    thread("older-active", "2026-12-14T09:00:00Z"),
    thread("newest-active", "2026-12-14T09:30:00Z"),
    thread("pinned-active", "2026-12-14T08:00:00Z", { pinnedAt: "2026-12-14T08:00:00Z" }),
  ]);

  expect(picked.map((item) => item.id)).toEqual([
    ThreadId.make("pinned-active"),
    ThreadId.make("newest-active"),
  ]);
});
