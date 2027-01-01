import {
  EnvironmentId,
  HomeWidgetId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { HomeWidget, HomeWidgetElement } from "@t3tools/contracts/homeWidget";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-react-native";
import { describe, expect, it, vi } from "vite-plus/test";

import type { MobileThemeVariables } from "../lib/mobileTheme";
import {
  createHomeWidgetActionHandler,
  createHomeWidgetNativeBridge,
  homeWidgetEditInput,
  homeWidgetEntries,
  homeWidgetKey,
  homeWidgetPayloadWidgets,
  homeWidgetText,
  mergeHomeWidgetCache,
  reconcileHomeWidgetEditsPass,
  summarizeHomeWidget,
  unsyncedHomeWidgetEdits,
  type HomeWidgetActionCatalogSnapshot,
  type T3AndroidHomeWidgetsNativeModule,
} from "./homeWidgetsModel";
import { createWidgetTheme } from "./widgetTheme";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");
const WIDGET_1 = HomeWidgetId.make("widget-1");
const WIDGET_2 = HomeWidgetId.make("widget-2");
const THREAD_1 = ThreadId.make("thread-1");
const TASK_1 = ScheduledTaskId.make("task-1");

function makeWidget(overrides: Partial<HomeWidget> = {}): HomeWidget {
  return {
    id: WIDGET_1,
    title: "Release Checklist",
    elements: [
      { type: "text", text: "Ship v2.5", style: "title" },
      {
        type: "list",
        toggleable: true,
        items: [{ text: "Build APK" }, { text: "Tag release", done: true }],
      },
      { type: "counter", label: "Bugs left", value: 3, step: 1 },
      { type: "gauge", label: "CI", value: 0.75 },
    ],
    threadId: THREAD_1,
    createdAt: "2026-12-20T08:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
    ...overrides,
  };
}

describe("homeWidgets", () => {
  it("converts widgets into native snapshot entries and merges caches across environments", () => {
    const widgetA = makeWidget();
    const widgetB = makeWidget({
      id: WIDGET_2,
      title: "Build Queue",
      threadId: undefined,
      updatedAt: "2026-12-20T10:30:00.000Z",
    });

    const entriesA = homeWidgetEntries(ENV_A, "Mac Studio", [widgetA]);
    expect(entriesA).toEqual([
      {
        key: "env-a/widget-1",
        widgetId: WIDGET_1,
        environmentId: ENV_A,
        threadId: THREAD_1,
        title: "Release Checklist",
        environmentLabel: "Mac Studio",
        elements: widgetA.elements,
        link: "/threads/env-a/thread-1",
        updatedAt: "2026-12-20T09:00:00.000Z",
      },
    ]);

    const initialCache = mergeHomeWidgetCache({}, new Set([ENV_A, ENV_B]), [
      { environmentId: ENV_A, label: "Mac Studio", widgets: [widgetA] },
      { environmentId: ENV_B, label: "Linux Box", widgets: [widgetB] },
    ]);
    // Offline environment (widgets: null) keeps cached widgets; removed catalog env drops out.
    const nextCache = mergeHomeWidgetCache(initialCache, new Set([ENV_A]), [
      { environmentId: ENV_A, label: "Mac Studio", widgets: null },
    ]);
    expect(Object.keys(nextCache)).toEqual(["env-a"]);
    expect(nextCache["env-a"]).toHaveLength(1);

    // Payload widgets sort newest updatedAt first.
    const sorted = homeWidgetPayloadWidgets(initialCache);
    expect(sorted.map((entry) => entry.key)).toEqual([
      homeWidgetKey(ENV_B, WIDGET_2),
      homeWidgetKey(ENV_A, WIDGET_1),
    ]);
  });

  it("uses trine branding in widget copy and summarizes all element types", () => {
    const text = homeWidgetText(mSource);
    expect(text.empty).toContain("trine");
    expect(text.empty).not.toContain("T3 Code");
    expect(text.updated).toBe("Updated {time}");

    const summary = summarizeHomeWidget(
      makeWidget({
        elements: [
          { type: "text", text: "Deploy ready" },
          { type: "gauge", label: "Tests", value: 0.9 },
          { type: "counter", label: "Retries", value: 2 },
          {
            type: "row",
            items: [
              { type: "text", text: "PR #42" },
              {
                type: "button",
                label: "Ship",
                action: { type: "url", url: "https://example.com" },
              },
            ],
          },
        ],
      }),
    );
    expect(summary).toBe("Deploy ready · Tests 90% · Retries 2 · PR #42 · Ship");
  });

  it("encodes and reconciles checklist toggles and counter edits safely", () => {
    const elements: ReadonlyArray<HomeWidgetElement> = [
      {
        type: "list",
        toggleable: true,
        items: [{ text: "Ship" }, { text: "Verify", done: true }],
      },
      { type: "counter", label: "Coffees", value: 4, step: 1 },
    ];

    const rawEdit = {
      rev: 3,
      items: {
        "0.0": { text: "Ship", done: false },
        "0.1": { text: "Verify", done: false },
        "0.9": { text: "Moved item", done: true },
        bad: { text: "Ignore", done: true },
      },
      counters: {
        "1": { label: "Coffees", value: 5 },
        "2": { label: "Renamed", value: 9 },
      },
    };

    const parsed = homeWidgetEditInput(rawEdit);
    expect(parsed.items).toHaveLength(3);
    expect(parsed.counters).toHaveLength(2);

    // Without exceptShown: keeps matching elements (even if value matches current snapshot).
    const allMatching = unsyncedHomeWidgetEdits(elements, rawEdit, false);
    expect(allMatching.items).toEqual([
      { element: 0, item: 0, text: "Ship", done: false },
      { element: 0, item: 1, text: "Verify", done: false },
    ]);
    expect(allMatching.counters).toEqual([{ element: 1, label: "Coffees", value: 5 }]);

    // With exceptShown: an unchecked tap on an item with no done flag counts as already landed.
    const pendingOnly = unsyncedHomeWidgetEdits(elements, rawEdit, true);
    expect(pendingOnly.items).toEqual([{ element: 0, item: 1, text: "Verify", done: false }]);
    expect(pendingOnly.counters).toEqual([{ element: 1, label: "Coffees", value: 5 }]);

    // Once counter snapshot matches edited value, counter edit is considered landed too.
    const landedCounter = unsyncedHomeWidgetEdits(
      elements,
      { rev: 4, counters: { "1": { label: "Coffees", value: 4 } } },
      true,
    );
    expect(landedCounter.counters).toEqual([]);
  });

  it("falls back gracefully when the Android native module is absent", async () => {
    const bridge = createHomeWidgetNativeBridge(() => null);
    expect(await bridge.syncNativeHomeWidgets("{}")).toBe(false);
    expect(await bridge.requestPinNativeHomeWidget("env-a/widget-1")).toBe(false);
    expect(await bridge.consumeNativeHomeWidgetEdits()).toBe("{}");
    expect(await bridge.getPinnedNativeHomeWidgetKeys()).toEqual([]);
    expect(await bridge.canPinNativeHomeWidgets()).toBe(false);
    expect(bridge.subscribeNativeHomeWidgetActions(() => {})).toBeTypeOf("function");
  });

  it("delegates to the T3AndroidWidgets native bridge and attaches onHomeWidgetAction synchronously", async () => {
    const syncSpy = vi.fn(async () => {});
    const pinSpy = vi.fn(async () => true);
    const consumeSpy = vi.fn(async () => '{"env-a/widget-1":{"rev":1}}');
    const pinnedSpy = vi.fn(async () => ["env-a/widget-1"]);
    const canPinSpy = vi.fn(async () => true);
    let nativeHandler: ((event: { readonly envelopeJson: string }) => void) | null = null;
    const removeSpy = vi.fn();
    const addListenerSpy = vi.fn(
      (
        _eventName: "onHomeWidgetAction",
        listener: (event: { readonly envelopeJson: string }) => void,
      ) => {
        nativeHandler = listener;
        return { remove: removeSpy };
      },
    );

    const mod: T3AndroidHomeWidgetsNativeModule = {
      syncHomeWidgets: syncSpy,
      requestPinHomeWidget: pinSpy,
      consumeHomeWidgetEdits: consumeSpy,
      getPinnedHomeWidgetKeys: pinnedSpy,
      canPinHomeWidgets: canPinSpy,
      addListener: addListenerSpy,
    };
    const bridge = createHomeWidgetNativeBridge(() => mod);

    expect(await bridge.syncNativeHomeWidgets('{"widgets":[]}')).toBe(true);
    expect(syncSpy).toHaveBeenCalledWith('{"widgets":[]}');
    expect(await bridge.requestPinNativeHomeWidget("env-a/widget-1")).toBe(true);
    expect(pinSpy).toHaveBeenCalledWith("env-a/widget-1");
    expect(await bridge.consumeNativeHomeWidgetEdits()).toBe('{"env-a/widget-1":{"rev":1}}');
    expect(await bridge.getPinnedNativeHomeWidgetKeys()).toEqual(["env-a/widget-1"]);
    expect(await bridge.canPinNativeHomeWidgets()).toBe(true);

    // Subscribing registers synchronously before any pending-action drain so cold-start events land.
    const received: string[] = [];
    const unsubscribe = bridge.subscribeNativeHomeWidgetActions((envelope) => {
      received.push(envelope);
    });
    expect(addListenerSpy).toHaveBeenCalledTimes(1);
    expect(addListenerSpy).toHaveBeenCalledWith("onHomeWidgetAction", expect.any(Function));
    nativeHandler!({ envelopeJson: '{"id":"act-1"}' });
    expect(received).toEqual(['{"id":"act-1"}']);
    unsubscribe();
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it("cleans up pending edits when server returns applied: 0 after a prior network drop", async () => {
    const key = homeWidgetKey(ENV_A, WIDGET_1);
    const widget = makeWidget({
      elements: [
        {
          type: "list",
          toggleable: true,
          items: [{ text: "Build APK", done: false }],
        },
      ],
      updatedAt: "2026-12-20T09:00:00.000Z",
    });
    const confirmFrom = new Map<string, string | null>();
    const removed: Array<{ keys: ReadonlyArray<string>; revs: ReadonlyArray<number> }> = [];
    const removeEdits = async (keys: ReadonlyArray<string>, revs: ReadonlyArray<number>) => {
      removed.push({ keys, revs });
    };
    const edits = {
      [key]: {
        rev: 2,
        items: { "0.0": { text: "Build APK", done: true } },
      },
    };

    // Pass 1: mutation hits server, but response drops on the network -> confirmFrom[key] = null.
    const cacheBefore = mergeHomeWidgetCache({}, new Set([ENV_A]), [
      { environmentId: ENV_A, label: "Mac Studio", widgets: [widget] },
    ]);
    await reconcileHomeWidgetEditsPass({
      cache: cacheBefore,
      liveEnvironments: new Set([ENV_A]),
      edits,
      confirmFrom,
      applyEdits: async () => ({ ok: false }),
      removeEdits,
    });
    expect(confirmFrom.get(key)).toBeNull();
    expect(removed).toEqual([]);

    // Pass 2: live snapshot arrives already reflecting done: true; retry gets { applied: 0 }.
    const updatedWidget = makeWidget({
      elements: [
        {
          type: "list",
          toggleable: true,
          items: [{ text: "Build APK", done: true }],
        },
      ],
      updatedAt: "2026-12-20T09:01:00.000Z",
    });
    const cacheAfter = mergeHomeWidgetCache({}, new Set([ENV_A]), [
      { environmentId: ENV_A, label: "Mac Studio", widgets: [updatedWidget] },
    ]);
    const applySpy = vi.fn(async () => ({ ok: true as const, applied: 0, updatedAt: undefined }));
    await reconcileHomeWidgetEditsPass({
      cache: cacheAfter,
      liveEnvironments: new Set([ENV_A]),
      edits,
      confirmFrom,
      applyEdits: applySpy,
      removeEdits,
    });

    expect(applySpy).toHaveBeenCalledTimes(1);
    expect(confirmFrom.has(key)).toBe(false);
    expect(removed).toEqual([{ keys: [key], revs: [2] }]);
  });

  it("preserves secondary text hierarchy in createWidgetTheme when GlassCode dark tokens coincide", () => {
    const makePalette = (overrides: Record<string, string>) =>
      ({
        "--color-card": "#182033",
        "--color-foreground": "#FFFFFF",
        "--color-foreground-secondary": "#FFFFFF",
        "--color-foreground-muted": "#FFFFFF",
        "--color-danger-foreground": "#FF8A84",
        ...overrides,
      }) as unknown as MobileThemeVariables;

    const glassTheme = createWidgetTheme("dark", {
      light: makePalette({
        "--color-card": "#FFFFFF",
        "--color-foreground": "#000000",
        "--color-foreground-secondary": "#000000",
        "--color-foreground-muted": "#000000",
      }),
      dark: makePalette({}),
    });
    expect(glassTheme.dark.secondary).not.toBe(glassTheme.dark.foreground);
    expect(glassTheme.dark.secondary).toBe("#B8C4DA");
    expect(glassTheme.light.secondary).not.toBe(glassTheme.light.foreground);
    expect(glassTheme.light.secondary).toBe("#475569");

    const mutedFallback = createWidgetTheme("dark", {
      light: makePalette({
        "--color-foreground": "#111827",
        "--color-foreground-secondary": "#111827",
        "--color-foreground-muted": "#64748B",
      }),
      dark: makePalette({
        "--color-foreground": "#FFFFFF",
        "--color-foreground-secondary": "#FFFFFF",
        "--color-foreground-muted": "#94A3B8",
      }),
    });
    expect(mutedFallback.dark.secondary).toBe("#94A3B8");
    expect(mutedFallback.light.secondary).toBe("#64748B");
  });

  it("waits for cold-start readiness, deduplicates action ids, and alerts on failures", async () => {
    const registry = AtomRegistry.make();
    const catalogValueAtom = Atom.make<HomeWidgetActionCatalogSnapshot>({
      isReady: false,
      entries: new Map(),
    });
    const shellCachesReadAtom = Atom.make(false);
    const threadShellAtom = Atom.make<{ readonly id: string } | null>(null);
    const envShellStatusAtom = Atom.make({ status: "idle" });
    const connectionPhaseAtom = Atom.make("disconnected");

    const openedThreads: Array<{ environmentId: string; threadId: string }> = [];
    const sentMessages: Array<{ environmentId: string; threadId: string; text: string }> = [];
    const runTasks: Array<{ environmentId: string; taskId: string }> = [];
    const alerts: Array<{ title: string; message: string }> = [];
    let nextSendResult: { readonly ok: true } | { readonly ok: false; readonly reason: string } = {
      ok: true,
    };
    let nextTaskResult:
      | { readonly ok: true }
      | { readonly ok: false; readonly interrupted?: boolean; readonly reason: string } = {
      ok: true,
    };

    const handler = createHomeWidgetActionHandler({
      registry,
      catalogValueAtom,
      shellCachesReadAtom,
      threadShellAtom: () => threadShellAtom,
      environmentShellStatusAtom: () => envShellStatusAtom,
      connectionPhaseAtom: () => connectionPhaseAtom,
      openThread: (environmentId, threadId) => openedThreads.push({ environmentId, threadId }),
      sendMessage: async (input) => {
        sentMessages.push(input);
        return nextSendResult;
      },
      runScheduledTask: async (input) => {
        runTasks.push(input);
        return nextTaskResult;
      },
      alert: (title, message) => alerts.push({ title, message }),
      resolveMessage: mSource,
      readinessTimeoutMs: 50,
    });

    const promptEnvelope = JSON.stringify({
      id: "cold-prompt-1",
      request: {
        action: "sendMessage",
        environmentId: ENV_A,
        threadId: THREAD_1,
        text: "Run checks",
      },
    });
    const first = handler.handleEnvelope(promptEnvelope);
    const duplicate = handler.handleEnvelope(promptEnvelope);
    expect(openedThreads).toEqual([{ environmentId: ENV_A, threadId: THREAD_1 }]);
    expect(sentMessages).toHaveLength(0);

    registry.set(catalogValueAtom, {
      isReady: true,
      entries: new Map([[ENV_A, { enabled: true }]]),
    });
    registry.set(shellCachesReadAtom, true);
    registry.set(threadShellAtom, { id: THREAD_1 });
    await Promise.all([first, duplicate]);
    expect(sentMessages).toEqual([
      { environmentId: ENV_A, threadId: THREAD_1, text: "Run checks" },
    ]);
    expect(alerts).toEqual([]);

    // Failed send surfaces user-visible alert.
    nextSendResult = { ok: false, reason: "This thread is no longer available." };
    await handler.handleEnvelope(
      JSON.stringify({
        id: "cold-prompt-2",
        request: {
          action: "sendMessage",
          environmentId: ENV_A,
          threadId: THREAD_1,
          text: "Second try",
        },
      }),
    );
    expect(alerts).toEqual([
      { title: "Could not send the message.", message: "This thread is no longer available." },
    ]);
    alerts.length = 0;

    // runScheduledTask waits for connection and alerts if disconnected on timeout.
    await handler.handleEnvelope(
      JSON.stringify({
        id: "task-timeout-1",
        request: {
          action: "runScheduledTask",
          environmentId: ENV_A,
          taskId: TASK_1,
        },
      }),
    );
    expect(runTasks).toHaveLength(0);
    expect(alerts).toEqual([
      { title: "Could not run task", message: "This environment is not connected." },
    ]);
    alerts.length = 0;

    // runScheduledTask proceeds once connected and alerts on server failure.
    nextTaskResult = { ok: false, reason: "Task failed on host." };
    const taskPending = handler.handleEnvelope(
      JSON.stringify({
        id: "task-run-2",
        request: {
          action: "runScheduledTask",
          environmentId: ENV_A,
          taskId: TASK_1,
        },
      }),
    );
    registry.set(connectionPhaseAtom, "connected");
    await taskPending;
    expect(runTasks).toEqual([{ environmentId: ENV_A, taskId: TASK_1 }]);
    expect(alerts).toEqual([{ title: "Could not run task", message: "Task failed on host." }]);
    registry.dispose();
  });
});
