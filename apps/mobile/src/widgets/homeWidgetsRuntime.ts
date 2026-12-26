import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";

import * as Dialog from "../components/ui/Dialog";
import { environmentCatalog } from "../connection/catalog";
import { selectWorkspaceDetail } from "../features/layout/workspace/workspace-detail-selection";
import { m, type MessageResolver } from "../i18n/messages";
import { rootNavigationRef, whenRootNavigationReady } from "../lib/rootNavigation";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentPresentations } from "../state/presentation";
import { sendThreadComposerDraft } from "../state/send-thread-composer-draft";
import { serverEnvironment } from "../state/server";
import { environmentShell, shellCachesReadAtom } from "../state/shell";
import { environmentThreadShells, startOpeningEnvironmentThread } from "../state/threads";
import {
  createHomeWidgetActionHandler,
  HomeWidgetCache,
  HomeWidgetEdits,
  homeWidgetPayloadWidgets,
  homeWidgetText,
  mergeHomeWidgetCache,
  readNativeHomeWidgetEdits,
  reconcileHomeWidgetEditsPass,
  removeNativeHomeWidgetEdits,
  syncNativeHomeWidgets,
  type EnvironmentHomeWidgets,
} from "./homeWidgets";
import type { WidgetTheme } from "./widgetTheme";

const CACHE_FILE_NAME = "glasscode-home-widgets.json";

const decodeCache = Schema.decodeUnknownOption(Schema.fromJsonString(HomeWidgetCache));
const encodeCache = Schema.encodeSync(Schema.fromJsonString(HomeWidgetCache));
const decodeEdits = Schema.decodeUnknownOption(Schema.fromJsonString(HomeWidgetEdits));

/** Every catalog environment, with its live widgets once a connected one has responded. */
export interface HomeWidgetSources {
  readonly catalog: ReadonlySet<EnvironmentId>;
  readonly environments: ReadonlyArray<EnvironmentHomeWidgets>;
}

/** A server older than Home Screen widgets rejects the RPC with an unknown request tag defect. */
export function isUnsupportedHomeWidgetsServer(cause: Cause.Cause<unknown>): boolean {
  return cause.reasons.some((reason) => {
    if (!Cause.isDieReason(reason)) return false;
    const defect = reason.defect;
    const message = Predicate.hasProperty(defect, "message") ? defect.message : defect;
    return typeof message === "string" && message.startsWith("Unknown request tag");
  });
}

export const homeWidgetSourcesAtom = Atom.make((get): HomeWidgetSources => {
  const catalog = new Set<EnvironmentId>();
  const environments: EnvironmentHomeWidgets[] = [];
  for (const [environmentId, presentation] of get(environmentPresentations.presentationsAtom)) {
    catalog.add(environmentId);
    if (presentation.connection.phase !== "connected") continue;
    const result = get(serverEnvironment.homeWidgetsLive({ environmentId, input: {} }));
    const widgets = AsyncResult.isSuccess(result)
      ? result.value.widgets
      : AsyncResult.isFailure(result) && isUnsupportedHomeWidgetsServer(result.cause)
        ? []
        : null;
    environments.push({ environmentId, label: presentation.entry.target.label, widgets });
  }
  return { catalog, environments };
}).pipe(
  Atom.withEquality(
    (left: HomeWidgetSources, right: HomeWidgetSources) =>
      left.catalog.size === right.catalog.size &&
      [...left.catalog].every((id) => right.catalog.has(id)) &&
      JSON.stringify(left.environments) === JSON.stringify(right.environments),
  ),
  Atom.withLabel("mobile:home-widget-sources"),
);

let cache: HomeWidgetCache | undefined;
let lastCacheJson: string | undefined;
let lastPublishedPayloadJson: string | undefined;
let cacheLoadPromise: Promise<HomeWidgetCache> | undefined;
let cacheWrite = Promise.resolve();

async function loadCache(): Promise<HomeWidgetCache> {
  if (cache !== undefined) return cache;
  if (cacheLoadPromise !== undefined) return cacheLoadPromise;
  cacheLoadPromise = (async () => {
    let raw: string | undefined;
    try {
      const { File, Paths } = await import("expo-file-system");
      const file = new File(Paths.cache, CACHE_FILE_NAME);
      if (file.exists) {
        raw = await file.text();
      }
    } catch {
      raw = undefined;
    }
    const decoded = raw === undefined ? undefined : decodeCache(raw);
    cache = decoded?._tag === "Some" ? decoded.value : {};
    lastCacheJson = raw;
    return cache;
  })();
  return cacheLoadPromise;
}

async function persistCache(json: string): Promise<void> {
  const { File, Paths } = await import("expo-file-system");
  const file = new File(Paths.cache, CACHE_FILE_NAME);
  file.write(json);
}

/** Environments whose live list has loaded, so missing entries represent real deletions. */
let liveEnvironments: ReadonlySet<string> = new Set();

export async function publishHomeWidgets(
  sources: HomeWidgetSources,
  theme: WidgetTheme,
  resolve: MessageResolver = m,
): Promise<void> {
  const currentCache = await loadCache();
  cache = mergeHomeWidgetCache(currentCache, sources.catalog, sources.environments);
  liveEnvironments = new Set(
    sources.environments.flatMap(({ environmentId, widgets }) =>
      widgets === null ? [] : [environmentId],
    ),
  );
  const cacheJson = encodeCache(cache);
  if (cacheJson !== lastCacheJson) {
    lastCacheJson = cacheJson;
    cacheWrite = cacheWrite
      .then(() => persistCache(cacheJson))
      .catch(() => {
        if (lastCacheJson === cacheJson) lastCacheJson = undefined;
      });
  }
  const payloadJson = JSON.stringify({
    theme,
    text: homeWidgetText(resolve),
    widgets: homeWidgetPayloadWidgets(cache),
  });
  if (payloadJson !== lastPublishedPayloadJson) {
    const synced = await syncNativeHomeWidgets(payloadJson);
    if (synced) {
      lastPublishedPayloadJson = payloadJson;
    }
  }
  await syncHomeWidgetEdits();
}

let syncing = false;
let syncAgain = false;
/**
 * Per key, the oldest widget version containing our last sent edits, as reported by the server.
 * `null` after a failed send whose mutation may still have reached the server.
 */
const confirmFrom = new Map<string, string | null>();

/**
 * Drains pending checklist toggles and counter steps from the native Home Screen widget store
 * and applies them on each widget's server environment.
 */
export async function syncHomeWidgetEdits(): Promise<void> {
  if (syncing) {
    syncAgain = true;
    return;
  }
  syncing = true;
  try {
    do {
      syncAgain = false;
      await syncHomeWidgetEditsOnce();
    } while (syncAgain);
  } finally {
    syncing = false;
  }
}

async function syncHomeWidgetEditsOnce(): Promise<void> {
  if (cache === undefined) return;
  const raw = await readNativeHomeWidgetEdits();
  if (!raw || raw === "{}") return;
  const edits = decodeEdits(raw);
  if (edits._tag === "None") return;

  await reconcileHomeWidgetEditsPass({
    cache,
    liveEnvironments,
    edits: edits.value,
    confirmFrom,
    applyEdits: async ({ environmentId, widgetId, items, counters }) => {
      const outcome = await runAtomCommand(
        appAtomRegistry,
        serverEnvironment.applyHomeWidgetEdits,
        { environmentId, input: { id: widgetId, items, counters } },
        { label: serverEnvironment.applyHomeWidgetEdits.label, reportFailure: false },
      );
      if (outcome._tag === "Failure") {
        return { ok: false };
      }
      return {
        ok: true,
        applied: outcome.value.applied,
        updatedAt: outcome.value.updatedAt,
      };
    },
    removeEdits: removeNativeHomeWidgetEdits,
  });
}

const actionHandler = createHomeWidgetActionHandler({
  registry: appAtomRegistry,
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  shellCachesReadAtom,
  threadShellAtom: (ref) => environmentThreadShells.threadShellAtom(ref),
  environmentShellStatusAtom: (environmentId) => environmentShell.stateValueAtom(environmentId),
  connectionPhaseAtom: (environmentId) =>
    environmentPresentations.connectionPhaseAtom(environmentId),
  openThread: (environmentId, threadId) => {
    startOpeningEnvironmentThread(environmentId, threadId);
    whenRootNavigationReady(() => {
      rootNavigationRef.dispatch(
        selectWorkspaceDetail({
          name: "Thread",
          params: {
            environmentId: String(environmentId),
            threadId: String(threadId),
          },
        }),
      );
    });
  },
  sendMessage: ({ environmentId, threadId, text }) =>
    sendThreadComposerDraft({
      environmentId,
      threadId,
      detachedDraft: { text, attachments: [] },
      resolve: m,
    }),
  runScheduledTask: async ({ environmentId, taskId }) => {
    const outcome = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.runScheduledTaskNow,
      { environmentId, input: { id: taskId } },
      { label: serverEnvironment.runScheduledTaskNow.label, reportFailure: true },
    );
    if (outcome._tag === "Failure") {
      return {
        ok: false,
        interrupted: isAtomCommandInterrupted(outcome),
        reason: atomCommandFailureMessage(outcome, m),
      };
    }
    return { ok: true };
  },
  alert: (title, message) => Dialog.alert(title, message),
  resolveMessage: m,
});

/** Handles interactive `prompt` and `runTask` button taps forwarded from Android home widgets. */
export async function handleHomeWidgetActionEnvelope(envelopeJson: string): Promise<void> {
  await actionHandler.handleEnvelope(envelopeJson);
}
