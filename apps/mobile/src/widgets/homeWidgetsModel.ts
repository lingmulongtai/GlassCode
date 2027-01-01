import {
  EnvironmentId,
  HomeWidgetId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { HomeWidgetElement, type HomeWidget } from "@t3tools/contracts/homeWidget";
import * as Schema from "effect/Schema";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import type { WidgetTheme } from "./widgetTheme";

/** Serialized representation of an agent-authored widget synced to Android HomeWidgetProvider. */
export const HomeWidgetEntry = Schema.Struct({
  key: Schema.String,
  widgetId: Schema.optionalKey(HomeWidgetId),
  environmentId: Schema.optionalKey(EnvironmentId),
  threadId: Schema.optionalKey(ThreadId),
  title: Schema.String,
  environmentLabel: Schema.String,
  elements: Schema.Array(HomeWidgetElement),
  link: Schema.optionalKey(Schema.String),
  updatedAt: Schema.String,
});
export type HomeWidgetEntry = typeof HomeWidgetEntry.Type;

/** Last known widgets per environment, so an offline host's widgets remain on the Home Screen. */
export const HomeWidgetCache = Schema.Record(Schema.String, Schema.Array(HomeWidgetEntry));
export type HomeWidgetCache = typeof HomeWidgetCache.Type;

export interface EnvironmentHomeWidgets {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** `null` while unknown (connecting or disconnected): preserve cached widgets. */
  readonly widgets: ReadonlyArray<HomeWidget> | null;
}

export interface HomeWidgetLocalizedText {
  readonly empty: string;
  readonly deleted: string;
  readonly updated: string;
  readonly chooseWidget: string;
}

export interface HomeWidgetNativePayload {
  readonly theme: WidgetTheme;
  readonly text: HomeWidgetLocalizedText;
  readonly widgets: ReadonlyArray<HomeWidgetEntry>;
}

/** Taps on interactive widgets the server has not yet confirmed, keyed by `homeWidgetKey`. */
export const HomeWidgetEdits = Schema.Record(
  Schema.String,
  Schema.Struct({
    /** Incremented on every tap so removal skips entries tapped again mid-sync. */
    rev: Schema.Number,
    items: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Struct({ text: Schema.String, done: Schema.Boolean })),
    ),
    counters: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Struct({ label: Schema.String, value: Schema.Number })),
    ),
  }),
);
export type HomeWidgetEdits = typeof HomeWidgetEdits.Type;

export const HomeWidgetActionEnvelope = Schema.Struct({
  id: Schema.String,
  request: Schema.Union([
    Schema.Struct({
      action: Schema.Literal("sendMessage"),
      environmentId: EnvironmentId,
      threadId: ThreadId,
      text: Schema.String,
    }),
    Schema.Struct({
      action: Schema.Literal("runScheduledTask"),
      environmentId: EnvironmentId,
      taskId: ScheduledTaskId,
    }),
  ]),
});
export type HomeWidgetActionEnvelope = typeof HomeWidgetActionEnvelope.Type;

const decodeActionEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(HomeWidgetActionEnvelope),
);

export interface HomeWidgetActionEvent {
  readonly envelopeJson: string;
}

export interface T3AndroidHomeWidgetsNativeModule {
  syncHomeWidgets?(json: string): Promise<void>;
  requestPinHomeWidget?(widgetKey: string): Promise<boolean>;
  readHomeWidgetEdits?(): Promise<string>;
  removeHomeWidgetEdits?(keys: string[], revs: number[]): Promise<void>;
  consumeHomeWidgetEdits?(): Promise<string>;
  getPinnedHomeWidgetKeys?(): Promise<string[]>;
  canPinHomeWidgets?(): Promise<boolean>;
  consumePendingHomeWidgetActions?(): Promise<string[]>;
  addListener?(
    eventName: "onHomeWidgetAction",
    listener: (event: HomeWidgetActionEvent) => void,
  ): { remove(): void };
}

export function homeWidgetKey(environmentId: EnvironmentId, widgetId: string): string {
  return `${environmentId}/${widgetId}`;
}

export function homeWidgetEntries(
  environmentId: EnvironmentId,
  label: string,
  widgets: ReadonlyArray<HomeWidget>,
): ReadonlyArray<HomeWidgetEntry> {
  return widgets.map((widget) => ({
    key: homeWidgetKey(environmentId, widget.id),
    widgetId: widget.id,
    environmentId,
    ...(widget.threadId === undefined ? {} : { threadId: widget.threadId }),
    title: widget.title,
    environmentLabel: label,
    elements: widget.elements,
    ...(widget.threadId === undefined
      ? {}
      : {
          link: `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(widget.threadId)}`,
        }),
    updatedAt: widget.updatedAt,
  }));
}

/** Environments removed from the catalog drop out; unknown ones retain their cached widgets. */
export function mergeHomeWidgetCache(
  cache: HomeWidgetCache,
  catalog: ReadonlySet<EnvironmentId>,
  environments: ReadonlyArray<EnvironmentHomeWidgets>,
): HomeWidgetCache {
  const next: Record<string, ReadonlyArray<HomeWidgetEntry>> = {};
  for (const [environmentId, entries] of Object.entries(cache)) {
    if (catalog.has(environmentId as EnvironmentId)) next[environmentId] = entries;
  }
  for (const { environmentId, label, widgets } of environments) {
    if (widgets !== null) next[environmentId] = homeWidgetEntries(environmentId, label, widgets);
  }
  return next;
}

export function homeWidgetText(resolve: MessageResolver): HomeWidgetLocalizedText {
  return {
    empty: resolve(msg("Ask an agent in trine to make a widget")),
    deleted: resolve(msg("This widget was deleted. Tap to choose another.")),
    updated: resolve(msg`Updated ${{ time: "{time}" }}`),
    chooseWidget: resolve(msg("Choose a widget")),
  };
}

export function homeWidgetPayloadWidgets(cache: HomeWidgetCache): ReadonlyArray<HomeWidgetEntry> {
  return Object.values(cache)
    .flat()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function homeWidgetEditInput(edit: HomeWidgetEdits[string]) {
  const items = Object.entries(edit.items ?? {}).flatMap(([path, { text, done }]) => {
    const [element, item] = path.split(".").map(Number);
    return Number.isInteger(element) && Number.isInteger(item)
      ? [{ element: element!, item: item!, text, done }]
      : [];
  });
  const counters = Object.entries(edit.counters ?? {}).flatMap(([path, { label, value }]) => {
    const element = Number(path);
    return Number.isInteger(element) && Number.isInteger(value) ? [{ element, label, value }] : [];
  });
  return { items, counters };
}

/**
 * Returns the taps the server would still apply. Taps on moved or renamed elements are dropped,
 * and when `exceptShown` is true, values already reflected in the live snapshot count as landed.
 */
export function unsyncedHomeWidgetEdits(
  elements: ReadonlyArray<HomeWidgetElement>,
  edit: HomeWidgetEdits[string],
  exceptShown: boolean,
) {
  const { items, counters } = homeWidgetEditInput(edit);
  return {
    items: items.filter(({ element, item, text, done }) => {
      const list = elements[element];
      const shown =
        list?.type === "list" && list.toggleable === true ? list.items[item] : undefined;
      return shown?.text === text && !(exceptShown && (shown.done ?? false) === done);
    }),
    counters: counters.filter(({ element, label, value }) => {
      const counter = elements[element];
      return (
        counter?.type === "counter" &&
        counter.label === label &&
        !(exceptShown && counter.value === value)
      );
    }),
  };
}

export function summarizeHomeWidget(widget: HomeWidget): string {
  const describe = (element: HomeWidgetElement): string => {
    switch (element.type) {
      case "text":
        return element.text;
      case "gauge":
        return `${element.label} ${element.valueText ?? `${Math.round(element.value * 100)}%`}`;
      case "button":
        return element.label;
      case "counter":
        return `${element.label} ${element.value}`;
      case "list":
        return element.items.map((item) => item.text).join(", ");
      case "row":
        return element.items.map(describe).join(" · ");
    }
  };
  return widget.elements.map(describe).join(" · ");
}

export type HomeWidgetApplyEditsOutcome =
  | { readonly ok: false }
  | { readonly ok: true; readonly applied: number; readonly updatedAt?: string | undefined };

export interface HomeWidgetEditReconcileInput {
  readonly cache: HomeWidgetCache;
  readonly liveEnvironments: ReadonlySet<string>;
  readonly edits: HomeWidgetEdits;
  readonly confirmFrom: Map<string, string | null>;
  readonly applyEdits: (request: {
    readonly environmentId: EnvironmentId;
    readonly widgetId: HomeWidgetId;
    readonly items: ReturnType<typeof unsyncedHomeWidgetEdits>["items"];
    readonly counters: ReturnType<typeof unsyncedHomeWidgetEdits>["counters"];
  }) => Promise<HomeWidgetApplyEditsOutcome>;
  readonly removeEdits: (keys: ReadonlyArray<string>, revs: ReadonlyArray<number>) => Promise<void>;
}

/**
 * Reconciles pending checklist/counter taps against the latest cached snapshots and server state,
 * removing edits once confirmed or reported as already reflected (`applied === 0`).
 */
export async function reconcileHomeWidgetEditsPass(
  input: HomeWidgetEditReconcileInput,
): Promise<void> {
  const entries = new Map(homeWidgetPayloadWidgets(input.cache).map((entry) => [entry.key, entry]));
  const confirmed = new Map<string, number>();

  for (const [key, edit] of Object.entries(input.edits)) {
    const entry = entries.get(key);
    if (entry === undefined) {
      if (input.liveEnvironments.has(key.slice(0, key.lastIndexOf("/")))) {
        confirmed.set(key, edit.rev);
      }
      continue;
    }
    const from = input.confirmFrom.get(key);
    const caughtUp = from === undefined || (from !== null && entry.updatedAt >= from);
    if (caughtUp) input.confirmFrom.delete(key);
    const fresh =
      caughtUp &&
      entry.environmentId !== undefined &&
      input.liveEnvironments.has(entry.environmentId);
    const unsynced = unsyncedHomeWidgetEdits(entry.elements, edit, fresh);

    if (unsynced.items.length === 0 && unsynced.counters.length === 0) {
      if (fresh) confirmed.set(key, edit.rev);
      continue;
    }
    if (entry.widgetId === undefined || entry.environmentId === undefined) continue;

    const outcome = await input.applyEdits({
      environmentId: entry.environmentId,
      widgetId: entry.widgetId,
      ...unsynced,
    });
    if (!outcome.ok) {
      input.confirmFrom.set(key, null);
    } else if (outcome.updatedAt !== undefined) {
      input.confirmFrom.set(key, outcome.updatedAt);
    } else {
      input.confirmFrom.delete(key);
      // Server returned applied === 0 (already reflected or superseded) and will not emit a new
      // snapshot for this edit, so clean up this revision instead of stranding it natively.
      confirmed.set(key, edit.rev);
    }
  }

  if (confirmed.size > 0) {
    await input.removeEdits([...confirmed.keys()], [...confirmed.values()]);
  }
}

export function createHomeWidgetNativeBridge(
  getModule: () => T3AndroidHomeWidgetsNativeModule | null,
) {
  return {
    async syncNativeHomeWidgets(payloadJson: string): Promise<boolean> {
      const mod = getModule();
      if (!mod?.syncHomeWidgets) return false;
      await mod.syncHomeWidgets(payloadJson);
      return true;
    },

    async requestPinNativeHomeWidget(widgetKey: string): Promise<boolean> {
      const mod = getModule();
      if (!mod?.requestPinHomeWidget) return false;
      try {
        return await mod.requestPinHomeWidget(widgetKey);
      } catch {
        return false;
      }
    },

    async readNativeHomeWidgetEdits(): Promise<string | null> {
      const mod = getModule();
      if (mod?.readHomeWidgetEdits) {
        try {
          return await mod.readHomeWidgetEdits();
        } catch {
          return null;
        }
      }
      if (mod?.consumeHomeWidgetEdits) {
        try {
          return await mod.consumeHomeWidgetEdits();
        } catch {
          return null;
        }
      }
      return null;
    },

    async removeNativeHomeWidgetEdits(
      keys: ReadonlyArray<string>,
      revs: ReadonlyArray<number>,
    ): Promise<void> {
      if (keys.length === 0) return;
      const mod = getModule();
      if (!mod?.removeHomeWidgetEdits) return;
      try {
        await mod.removeHomeWidgetEdits([...keys], [...revs]);
      } catch {
        // Non-fatal: the next pass will reconcile once the host is responsive.
      }
    },

    async consumeNativeHomeWidgetEdits(): Promise<string> {
      const mod = getModule();
      if (!mod?.consumeHomeWidgetEdits) return "{}";
      try {
        return await mod.consumeHomeWidgetEdits();
      } catch {
        return "{}";
      }
    },

    async getPinnedNativeHomeWidgetKeys(): Promise<ReadonlyArray<string>> {
      const mod = getModule();
      if (!mod?.getPinnedHomeWidgetKeys) return [];
      try {
        const keys = await mod.getPinnedHomeWidgetKeys();
        return Array.isArray(keys) ? keys : [];
      } catch {
        return [];
      }
    },

    async canPinNativeHomeWidgets(): Promise<boolean> {
      const mod = getModule();
      if (!mod?.canPinHomeWidgets) return false;
      try {
        return await mod.canPinHomeWidgets();
      } catch {
        return false;
      }
    },

    async consumePendingNativeHomeWidgetActions(): Promise<ReadonlyArray<string>> {
      const mod = getModule();
      if (!mod?.consumePendingHomeWidgetActions) return [];
      try {
        const actions = await mod.consumePendingHomeWidgetActions();
        return Array.isArray(actions) ? actions : [];
      } catch {
        return [];
      }
    },

    subscribeNativeHomeWidgetActions(listener: (envelopeJson: string) => void): () => void {
      const mod = getModule();
      if (!mod?.addListener) return () => {};
      const subscription = mod.addListener("onHomeWidgetAction", (event) => {
        if (event?.envelopeJson) listener(event.envelopeJson);
      });
      return () => {
        subscription.remove();
      };
    },
  };
}

const DEFAULT_ACTION_READINESS_TIMEOUT_MS = 12_000;
const MAX_HANDLED_ACTION_IDS = 200;

export interface HomeWidgetActionCatalogSnapshot {
  readonly isReady: boolean;
  readonly entries: ReadonlyMap<EnvironmentId, { readonly enabled: boolean }>;
}

export interface HomeWidgetActionHandlerDeps {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly catalogValueAtom: Atom.Atom<HomeWidgetActionCatalogSnapshot>;
  readonly shellCachesReadAtom: Atom.Atom<boolean>;
  readonly threadShellAtom: (ref: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => Atom.Atom<unknown>;
  readonly environmentShellStatusAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<{ readonly status: string }>;
  readonly connectionPhaseAtom: (environmentId: EnvironmentId) => Atom.Atom<string | undefined>;
  readonly openThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly sendMessage: (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly text: string;
  }) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
  readonly runScheduledTask: (input: {
    readonly environmentId: EnvironmentId;
    readonly taskId: ScheduledTaskId;
  }) => Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly interrupted?: boolean; readonly reason: string }
  >;
  readonly alert: (title: string, message: string) => void;
  readonly resolveMessage: MessageResolver;
  readonly readinessTimeoutMs?: number;
}

function waitForAtomCondition(
  registry: AtomRegistry.AtomRegistry,
  atoms: ReadonlyArray<Atom.Atom<unknown>>,
  check: () => boolean,
  timeoutMs: number,
): Promise<boolean> {
  if (check()) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const unsubscribes: Array<() => void> = [];
    const finish = (ready: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const unsubscribe of unsubscribes) unsubscribe();
      resolve(ready);
    };
    const onUpdate = () => {
      if (check()) finish(true);
    };
    const timer = setTimeout(() => finish(check()), timeoutMs);
    for (const atom of atoms) {
      unsubscribes.push(registry.subscribe(atom, onUpdate));
    }
    if (check()) finish(true);
  });
}

export function createHomeWidgetActionHandler(deps: HomeWidgetActionHandlerDeps) {
  const handledActionIds = new Set<string>();
  const timeoutMs = deps.readinessTimeoutMs ?? DEFAULT_ACTION_READINESS_TIMEOUT_MS;

  const markHandled = (id: string): boolean => {
    if (handledActionIds.has(id)) return false;
    handledActionIds.add(id);
    if (handledActionIds.size > MAX_HANDLED_ACTION_IDS) {
      const oldest = handledActionIds.values().next().value;
      if (oldest !== undefined) handledActionIds.delete(oldest);
    }
    return true;
  };

  return {
    resetHandledIds(): void {
      handledActionIds.clear();
    },

    async handleEnvelope(envelopeJson: string): Promise<void> {
      const decoded = decodeActionEnvelope(envelopeJson);
      if (decoded._tag === "None") return;
      if (!markHandled(decoded.value.id)) return;
      const { request } = decoded.value;

      if (request.action === "sendMessage") {
        deps.openThread(request.environmentId, request.threadId);
        const text = request.text.trim();
        if (text.length === 0) return;

        const ref = { environmentId: request.environmentId, threadId: request.threadId };
        const threadShellAtom = deps.threadShellAtom(ref);
        const envShellAtom = deps.environmentShellStatusAtom(request.environmentId);
        const connectionPhaseAtom = deps.connectionPhaseAtom(request.environmentId);
        await waitForAtomCondition(
          deps.registry,
          [
            deps.catalogValueAtom,
            deps.shellCachesReadAtom,
            threadShellAtom,
            envShellAtom,
            connectionPhaseAtom,
          ],
          () => {
            const catalog = deps.registry.get(deps.catalogValueAtom);
            if (!catalog.isReady) return false;
            if (catalog.entries.get(request.environmentId)?.enabled !== true) return true;
            if (!deps.registry.get(deps.shellCachesReadAtom)) return false;
            if (deps.registry.get(threadShellAtom) !== null) return true;
            return deps.registry.get(envShellAtom).status === "live";
          },
          timeoutMs,
        );

        const result = await deps.sendMessage({
          environmentId: request.environmentId,
          threadId: request.threadId,
          text,
        });
        if (!result.ok) {
          deps.alert(deps.resolveMessage(msg("Could not send the message.")), result.reason);
        }
        return;
      }

      if (request.action === "runScheduledTask") {
        const connectionPhaseAtom = deps.connectionPhaseAtom(request.environmentId);
        const ready = await waitForAtomCondition(
          deps.registry,
          [deps.catalogValueAtom, connectionPhaseAtom],
          () => {
            const catalog = deps.registry.get(deps.catalogValueAtom);
            if (!catalog.isReady) return false;
            if (catalog.entries.get(request.environmentId)?.enabled !== true) return true;
            return deps.registry.get(connectionPhaseAtom) === "connected";
          },
          timeoutMs,
        );
        const catalog = deps.registry.get(deps.catalogValueAtom);
        const phase = deps.registry.get(connectionPhaseAtom);
        if (!ready || !catalog.isReady || phase !== "connected") {
          deps.alert(
            deps.resolveMessage(msg("Could not run task")),
            deps.resolveMessage(msg("This environment is not connected.")),
          );
          return;
        }

        const outcome = await deps.runScheduledTask({
          environmentId: request.environmentId,
          taskId: request.taskId,
        });
        if (!outcome.ok && outcome.interrupted !== true) {
          deps.alert(deps.resolveMessage(msg("Could not run task")), outcome.reason);
        }
      }
    },
  };
}
