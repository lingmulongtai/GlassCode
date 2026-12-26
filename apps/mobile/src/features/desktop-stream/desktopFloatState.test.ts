import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesktopCaptureSource, DesktopParsecInfo } from "@t3tools/contracts/desktopStream";
import { describe, expect, it, vi } from "vite-plus/test";

import { createDesktopFloatStore, reduceDesktopFloatMode } from "./desktopFloatState";

const env1 = EnvironmentId.make("env-1");
const env2 = EnvironmentId.make("env-2");

const displaySource: DesktopCaptureSource = {
  id: "1",
  kind: "display",
  title: "Built-in Retina Display",
  appName: "macOS",
  bounds: { x: 0, y: 0, width: 2056, height: 1329 },
  isPrimary: true,
  displayIndex: 0,
};

const blenderSource: DesktopCaptureSource = {
  id: "42",
  kind: "window",
  title: "Blender — character_rig.blend",
  appName: "Blender",
  bounds: { x: 100, y: 80, width: 1920, height: 1080 },
  isBlender: true,
};

describe("reduceDesktopFloatMode", () => {
  it("guards source-dependent transitions when no source is selected", () => {
    expect(reduceDesktopFloatMode("closed", { type: "maximize" }, false)).toBe("closed");
    expect(reduceDesktopFloatMode("closed", { type: "reopen" }, false)).toBe("closed");
    expect(reduceDesktopFloatMode("stashed", { type: "unstash" }, false)).toBe("stashed");
  });

  it("handles valid mode transitions when a source is active", () => {
    expect(reduceDesktopFloatMode("closed", { type: "reopen" }, true)).toBe("pip");
    expect(reduceDesktopFloatMode("pip", { type: "stash" }, true)).toBe("stashed");
    expect(reduceDesktopFloatMode("stashed", { type: "unstash" }, true)).toBe("pip");
    expect(reduceDesktopFloatMode("pip", { type: "maximize" }, true)).toBe("full");
    expect(reduceDesktopFloatMode("full", { type: "minimize_to_pip" }, true)).toBe("pip");
    expect(reduceDesktopFloatMode("full", { type: "close" }, true)).toBe("closed");
  });
});

describe("createDesktopFloatStore", () => {
  it("opens source sheet, launches PiP by default, preserves full mode on switch, and caches Parsec info", () => {
    const store = createDesktopFloatStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    expect(store.getSnapshot()).toEqual({
      mode: "closed",
      environmentId: null,
      activeSource: null,
      sourceSheetOpen: false,
      sourceSheetEnvironmentId: null,
      hostPlatformByEnvironment: {},
    });

    store.openSourceSheet(env1);
    expect(store.getSnapshot().sourceSheetOpen).toBe(true);
    expect(store.getSnapshot().sourceSheetEnvironmentId).toBe(env1);
    expect(listener).toHaveBeenCalledTimes(1);

    // Calling openSourceSheet again for the same env is a no-op (referential stability)
    const prevSnap = store.getSnapshot();
    store.openSourceSheet(env1);
    expect(store.getSnapshot()).toBe(prevSnap);
    expect(listener).toHaveBeenCalledTimes(1);

    // Selecting a source from closed defaults to PiP and closes the sheet
    expect(store.selectSource(env1, blenderSource)).toBe("pip");
    expect(store.getSnapshot().mode).toBe("pip");
    expect(store.getSnapshot().activeSource).toEqual(blenderSource);
    expect(store.getSnapshot().sourceSheetOpen).toBe(false);

    // Expand to full, then switch source -> stays in full
    expect(store.dispatch({ type: "maximize" })).toBe("full");
    store.openSourceSheet(env1);
    expect(store.selectSource(env1, displaySource)).toBe("full");
    expect(store.getSnapshot().mode).toBe("full");
    expect(store.getSnapshot().activeSource).toEqual(displaySource);

    // Explicit preferredMode overrides current mode
    expect(store.selectSource(env1, blenderSource, "pip")).toBe("pip");
    expect(store.selectSource(env1, displaySource, "full")).toBe("full");

    // Stash / unstash / close lifecycle
    expect(store.dispatch({ type: "minimize_to_pip" })).toBe("pip");
    expect(store.dispatch({ type: "stash" })).toBe("stashed");
    expect(store.dispatch({ type: "unstash" })).toBe("pip");
    expect(store.dispatch({ type: "close" })).toBe("closed");

    // Host Parsec info & OS platform cache
    const parsec: DesktopParsecInfo = {
      installed: true,
      hostName: "StudioMac",
      deepLinkUrl: "parsec://",
    };
    store.setHostParsecInfo(env1, parsec);
    expect(store.getHostParsecInfo(env1)).toEqual(parsec);
    expect(store.getHostParsecInfo(env2)).toBeNull();

    store.setHostPlatform(env1, "darwin");
    expect(store.getHostPlatform(env1)).toBe("darwin");
    expect(store.getSnapshot().hostPlatformByEnvironment[String(env1)]).toBe("darwin");
    expect(store.getHostPlatform(env2)).toBeNull();

    // Setting the same platform again preserves snapshot referential stability
    const snapAfterPlatform = store.getSnapshot();
    const callsBeforeRepeat = listener.mock.calls.length;
    store.setHostPlatform(env1, "darwin");
    expect(store.getSnapshot()).toBe(snapAfterPlatform);
    expect(listener).toHaveBeenCalledTimes(callsBeforeRepeat);

    store.setHostPlatform(env2, "win32");
    expect(store.getHostPlatform(env2)).toBe("win32");

    store.reset();
    expect(store.getSnapshot().mode).toBe("closed");
    expect(store.getSnapshot().activeSource).toBeNull();
    expect(store.getHostParsecInfo(env1)).toBeNull();
    expect(store.getHostPlatform(env1)).toBeNull();
    expect(store.getSnapshot().hostPlatformByEnvironment).toEqual({});

    unsubscribe();
  });
});
