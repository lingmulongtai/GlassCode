import { describe, expect, it } from "vite-plus/test";

import { createDeviceFloatProcessStore, reduceDeviceFloatMode } from "./deviceFloatState";

describe("deviceFloatState reducer", () => {
  it("handles explicit mode transitions", () => {
    expect(
      reduceDeviceFloatMode("closed", {
        type: "sessions_changed",
        hasPreviews: true,
        hasUnseenOpenSession: true,
      }),
    ).toBe("pip");
    expect(
      reduceDeviceFloatMode("closed", {
        type: "sessions_changed",
        hasPreviews: true,
        hasUnseenOpenSession: false,
      }),
    ).toBe("closed");
    expect(reduceDeviceFloatMode("pip", { type: "stash" })).toBe("stashed");
    expect(reduceDeviceFloatMode("stashed", { type: "unstash" })).toBe("pip");
    expect(reduceDeviceFloatMode("pip", { type: "maximize" })).toBe("full");
    expect(reduceDeviceFloatMode("full", { type: "minimize_to_pip" })).toBe("pip");
    expect(reduceDeviceFloatMode("full", { type: "close" })).toBe("closed");
    expect(reduceDeviceFloatMode("closed", { type: "reopen" })).toBe("pip");
    expect(
      reduceDeviceFloatMode("full", {
        type: "sessions_changed",
        hasPreviews: false,
        hasUnseenOpenSession: false,
      }),
    ).toBe("closed");
  });
});

describe("deviceFloatProcessStore close memory and embedded tracking", () => {
  const threadA = "env-1:thread-a";
  const threadB = "env-1:thread-b";
  const session1 = JSON.stringify(["local", "emu-5554", "2026-12-17T00:00:00Z"]);
  const session2 = JSON.stringify(["local", "emu-5554", "2026-12-17T00:05:00Z"]);
  const sessionOtherDevice = JSON.stringify(["remote", "iphone-16", "2026-12-17T00:01:00Z"]);

  it("opens pip automatically, remembers closing per thread + session, and re-opens on new session", () => {
    const store = createDeviceFloatProcessStore();
    expect(store.isExplicitlyClosed(threadA)).toBe(false);

    // First time seeing an open device session -> pip
    expect(store.syncSessions(threadA, [session1])).toBe("pip");
    expect(store.isExplicitlyClosed(threadA)).toBe(false);

    // User closes the PiP window -> closed, remembered for session1
    expect(store.dispatch(threadA, { type: "close" }, [session1])).toBe("closed");
    expect(store.isExplicitlyClosed(threadA)).toBe(true);
    expect(store.getClosedSessions(threadA).has(session1)).toBe(true);

    // Re-entering thread with the same session stays closed
    expect(store.syncSessions(threadA, [session1])).toBe("closed");

    // Different thread is unaffected
    expect(store.syncSessions(threadB, [session1])).toBe("pip");

    // A newly opened device session on threadA brings the window back automatically
    expect(store.syncSessions(threadA, [session1, sessionOtherDevice])).toBe("pip");

    // Closing again records both active sessions
    expect(store.dispatch(threadA, { type: "close" }, [session1, sessionOtherDevice])).toBe(
      "closed",
    );
    expect(store.syncSessions(threadA, [session1, sessionOtherDevice])).toBe("closed");

    // Pressing the pill reopens and clears the close memory
    expect(store.dispatch(threadA, { type: "reopen" }, [session1, sessionOtherDevice])).toBe("pip");
    expect(store.getClosedSessions(threadA).size).toBe(0);

    // Closing session1, then device restarts with a fresh openedAt (session2) -> reopens automatically
    store.dispatch(threadA, { type: "close" }, [session1]);
    expect(store.syncSessions(threadA, [])).toBe("closed");
    expect(store.syncSessions(threadA, [session2])).toBe("pip");
  });

  it("tracks embedded inspector panes independently per thread", () => {
    const store = createDeviceFloatProcessStore();
    expect(store.isEmbeddedActive(threadA)).toBe(false);
    const release = store.registerEmbedded(threadA);
    expect(store.isEmbeddedActive(threadA)).toBe(true);
    expect(store.isEmbeddedActive(threadB)).toBe(false);
    release();
    release(); // idempotent
    expect(store.isEmbeddedActive(threadA)).toBe(false);
  });
});
