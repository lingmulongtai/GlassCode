import { useAtomValue } from "@effect/atom-react";
import { isDirectUploadConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ATTACHMENT_UPLOADS_PER_ENVIRONMENT,
  attachmentUploadError,
  createAttachmentUploadRegistry,
} from "@t3tools/client-runtime/state/attachment-uploads";
import { verifyPersistedAttachmentUpload } from "@t3tools/client-runtime/state/attachments";
import * as Atom from "effect/reactivity/Atom";

import {
  discardResumableAttachmentUploadSession,
  uploadComposerAttachment,
} from "../lib/attachmentUpload";
import { retainComposerAttachmentFileForPreview } from "../lib/composerAttachmentPreviewRetention";
import {
  isFileBackedComposerAttachment,
  type DraftComposerAttachment,
} from "../lib/composerImages";
import {
  composerAttachmentUploadKey,
  composerDraftEnvironmentId,
  canUploadComposerAttachment,
  type ComposerAttachmentUploadPhase,
  type ComposerAttachmentUploadState,
} from "../lib/composerAttachmentUploadQueue";
import { appAtomRegistry } from "./atom-registry";
import { assetEnvironment } from "./assets";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import {
  flattenQueuedThreadMessages,
  threadOutboxManager,
  modifyThreadOutboxMessage,
  type QueuedThreadMessage,
} from "./thread-outbox";
import { editingQueuedMessageIdsAtom } from "./use-thread-outbox";
import {
  detachedVoiceAttachmentSourcesAtom,
  setDetachedVoiceAttachmentUpload,
  type DetachedVoiceAttachmentSource,
} from "./detached-voice-attachments";
import {
  ComposerDraftPersistenceError,
  type ComposerDraft,
  composerDraftsAtom,
  composerDraftUploadSourcesAtom,
  ensureComposerDraftsLoaded,
  flushComposerDrafts,
  setComposerDraftAttachmentUpload,
} from "./use-composer-drafts";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "./session";
import { workspaceConnections } from "./workspace";

const isComposerDraftPersistenceError = Schema.is(ComposerDraftPersistenceError);

export {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
} from "../lib/composerAttachmentUploadQueue";

export const composerAttachmentUploadsAtom = Atom.make<
  Readonly<Record<string, ComposerAttachmentUploadState>>
>({}).pipe(Atom.keepAlive);

function toUploadPhase(state: ComposerAttachmentUploadState): ComposerAttachmentUploadPhase {
  switch (state.status) {
    case "queued":
      return state.retrying ? { status: "queued", retrying: true } : { status: "queued" };
    case "uploading":
      return state.retrying ? { status: "uploading", retrying: true } : { status: "uploading" };
    case "ready":
      return state;
    case "failed":
      return state;
  }
}

function sameUploadPhase(
  a: ComposerAttachmentUploadPhase | undefined,
  b: ComposerAttachmentUploadPhase | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.status !== b.status) return false;
  if (
    (a.status === "queued" || a.status === "uploading") &&
    (b.status === "queued" || b.status === "uploading")
  ) {
    return a.retrying === b.retrying;
  }
  if (a.status === "failed" && b.status === "failed") {
    return a.reason === b.reason;
  }
  return true;
}

function sameUploadPhases(
  a: Readonly<Record<string, ComposerAttachmentUploadPhase>>,
  b: Readonly<Record<string, ComposerAttachmentUploadPhase>>,
): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!sameUploadPhase(a[key], b[key])) return false;
  }
  return true;
}

function sameUploadState(
  a: ComposerAttachmentUploadState | undefined,
  b: ComposerAttachmentUploadState | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.status !== b.status) return false;
  if (a.status === "uploading" && b.status === "uploading") {
    return a.progress === b.progress && a.retrying === b.retrying;
  }
  if (a.status === "queued" && b.status === "queued") {
    return a.retrying === b.retrying;
  }
  if (a.status === "failed" && b.status === "failed") {
    return a.reason === b.reason;
  }
  return true;
}

/**
 * Coarse phase map without numeric progress, so composer chrome and the text input do not
 * re-render on upload progress ticks.
 */
export const composerAttachmentUploadPhasesAtom = Atom.make((get) => {
  const states = get(composerAttachmentUploadsAtom);
  const phases: Record<string, ComposerAttachmentUploadPhase> = {};
  for (const [key, state] of Object.entries(states)) {
    phases[key] = toUploadPhase(state);
  }
  return phases as Readonly<Record<string, ComposerAttachmentUploadPhase>>;
}).pipe(Atom.withEquality(sameUploadPhases));

const uploadStateAtom = Atom.family((key: string) =>
  Atom.map(composerAttachmentUploadsAtom, (states) => states[key]).pipe(
    Atom.withEquality(sameUploadState),
  ),
);
const hasActiveUploadAtom = Atom.family((key: string) =>
  Atom.map(composerAttachmentUploadPhasesAtom, (phases) => {
    const phase = phases[key];
    return phase !== undefined && phase.status !== "ready";
  }),
);
let uploadQueue: ReturnType<typeof createComposerUploadRegistry> | null = null;

export function useComposerAttachmentUploadPhases() {
  return useAtomValue(composerAttachmentUploadPhasesAtom);
}

export function useComposerAttachmentUploadState(
  environmentId: EnvironmentId | undefined,
  attachmentId: string,
) {
  return useAtomValue(
    uploadStateAtom(environmentId ? composerAttachmentUploadKey(environmentId, attachmentId) : ""),
  );
}

export function useComposerAttachmentHasActiveUpload(
  environmentId: EnvironmentId | undefined,
  attachmentId: string,
): boolean {
  return useAtomValue(
    hasActiveUploadAtom(
      environmentId ? composerAttachmentUploadKey(environmentId, attachmentId) : "",
    ),
  );
}

export function retryComposerAttachmentUpload(environmentId: EnvironmentId, attachmentId: string) {
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
  uploadQueue?.retry(composerAttachmentUploadKey(environmentId, attachmentId));
}

type ComposerAttachmentUploadRequest = {
  readonly environmentId: EnvironmentId;
  readonly attachment: DraftComposerAttachment;
};

export function composerAttachmentUploadRequests(input: {
  readonly drafts: Readonly<Record<string, Pick<ComposerDraft, "attachments" | "project">>>;
  readonly detachedAttachments?: ReadonlyArray<DetachedVoiceAttachmentSource>;
  readonly queuedMessagesByThreadKey: Parameters<typeof flattenQueuedThreadMessages>[0];
  /** An edited message's attachments upload through its editor draft. */
  readonly editingQueuedMessageIds: Readonly<Record<string, true>>;
  /** Every environment the client knows, so a draft key never resolves to a shorter connected prefix. */
  readonly knownEnvironmentIds: Iterable<EnvironmentId>;
  readonly connectedEnvironmentIds: ReadonlySet<EnvironmentId>;
  /** Their running uploads go on. */
  readonly disconnectedEnvironmentIds?: ReadonlySet<EnvironmentId>;
  /**
   * Environments transiently reconnecting with a live prepared HTTP base URL and operate scope:
   * keep already-active uploads running across brief WebSocket hiccups instead of aborting them.
   */
  readonly reconnectingEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly activeUploadKeys?: ReadonlySet<string>;
  readonly operableEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly directEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly serverConfigs: ReadonlyMap<
    EnvironmentId,
    Parameters<typeof canUploadComposerAttachment>[1]
  >;
}): ReadonlyArray<ComposerAttachmentUploadRequest> {
  const queued = flattenQueuedThreadMessages(input.queuedMessagesByThreadKey);
  const uploadable = (
    environmentId: EnvironmentId | null,
    attachments: ReadonlyArray<DraftComposerAttachment>,
  ): ReadonlyArray<ComposerAttachmentUploadRequest> => {
    if (environmentId === null) return [];
    const disconnected = input.disconnectedEnvironmentIds?.has(environmentId) ?? false;
    const connected = input.connectedEnvironmentIds.has(environmentId);
    const operable = input.operableEnvironmentIds.has(environmentId);
    const reconnecting =
      !connected && (input.reconnectingEnvironmentIds?.has(environmentId) ?? false);
    if (!disconnected && (!operable || (!connected && !reconnecting))) return [];
    const direct = input.directEnvironmentIds?.has(environmentId) ?? false;
    return attachments
      .filter(
        (attachment) =>
          disconnected ||
          (canUploadComposerAttachment(
            attachment,
            input.serverConfigs.get(environmentId),
            direct,
          ) &&
            (connected ||
              (input.activeUploadKeys?.has(
                composerAttachmentUploadKey(environmentId, attachment.id),
              ) ??
                false))),
      )
      .map((attachment) => ({ environmentId, attachment }));
  };
  return [
    ...Object.entries(input.drafts).flatMap(([key, draft]) =>
      uploadable(
        composerDraftEnvironmentId(key, input.knownEnvironmentIds, queued, draft),
        draft.attachments,
      ),
    ),
    ...(input.detachedAttachments ?? []).flatMap((source) =>
      uploadable(source.environmentId, source.attachments),
    ),
    // Sending mid-upload hands the attachment to the outbox; requesting it here keeps that
    // upload running instead of aborting it for the outbox to start over.
    ...queued.flatMap((message) =>
      input.editingQueuedMessageIds[message.messageId]
        ? []
        : uploadable(
            message.environmentId,
            message.attachments.filter(
              (attachment) => attachment.uploadedAttachmentId === undefined,
            ),
          ),
    ),
  ];
}

function withUploadedAttachment(
  message: QueuedThreadMessage,
  uploaded: DraftComposerAttachment,
): QueuedThreadMessage | null {
  const awaiting = (attachment: DraftComposerAttachment) =>
    attachment.id === uploaded.id && attachment.uploadedAttachmentId === undefined;
  if (!message.attachments.some(awaiting)) return null;
  return {
    ...message,
    attachments: message.attachments.map((attachment) =>
      awaiting(attachment) ? uploaded : attachment,
    ),
  };
}

const recordQueuedAttachmentUpload = Effect.fn("ComposerAttachments.recordQueuedUpload")(function* (
  environmentId: EnvironmentId,
  uploaded: DraftComposerAttachment,
) {
  const editing = appAtomRegistry.get(editingQueuedMessageIdsAtom);
  const holders = flattenQueuedThreadMessages(
    appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
  ).filter(
    (message) =>
      message.environmentId === environmentId &&
      !editing[message.messageId] &&
      withUploadedAttachment(message, uploaded) !== null,
  );
  yield* Effect.forEach(
    holders,
    (message) =>
      Effect.tryPromise({
        // An editor that opened meanwhile owns the message; its draft records the upload.
        try: () =>
          modifyThreadOutboxMessage(message.messageId, (current) =>
            appAtomRegistry.get(editingQueuedMessageIdsAtom)[current.messageId]
              ? null
              : withUploadedAttachment(current, uploaded),
          ),
        catch: attachmentUploadError,
      }),
    { concurrency: "unbounded", discard: true },
  );
});

// Each connected or transiently reconnecting environment's session is read here so a granted
// or revoked operate scope re-syncs the queue without aborting active HTTP transfers on WS blips.
const composerAttachmentUploadRequestsAtom = Atom.make((get) => {
  const environments = get(workspaceConnections.environmentsAtom);
  const connected = environments.filter(
    (environment) => environment.connectionState === "connected",
  );
  const serverConfigs = get(environmentServerConfigsAtom);
  const reconnecting = environments.filter(
    (environment) =>
      environment.isEnabled &&
      (environment.connectionState === "reconnecting" ||
        environment.connectionState === "connecting") &&
      Option.isSome(get(environmentSession.preparedConnectionValueAtom(environment.environmentId))),
  );
  const operableEnvironmentIds = new Set<EnvironmentId>();
  const directEnvironmentIds = new Set<EnvironmentId>();
  for (const { environmentId } of [...connected, ...reconnecting]) {
    if (
      sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthOrchestrationOperateScope,
      )
    ) {
      operableEnvironmentIds.add(environmentId);
    }
    const preparedConnection = Option.getOrNull(
      get(environmentSession.preparedConnectionValueAtom(environmentId)),
    );
    if (
      isDirectUploadConnection(
        preparedConnection,
        serverConfigs.get(environmentId)?.environment.capabilities.fileAttachments?.tailscalePeer,
      )
    ) {
      directEnvironmentIds.add(environmentId);
    }
  }
  const activeUploadKeys = new Set<string>();
  for (const [key, phase] of Object.entries(
    appAtomRegistry.get(composerAttachmentUploadPhasesAtom),
  )) {
    if (phase.status === "uploading" || phase.status === "queued" || phase.status === "ready") {
      activeUploadKeys.add(key);
    }
  }
  // A switched off environment is "available" and stops its uploads.
  const disconnected = new Set(
    environments
      .filter(({ connectionState }) => !["connected", "available"].includes(connectionState))
      .map((environment) => environment.environmentId),
  );
  const requests = composerAttachmentUploadRequests({
    drafts: get(composerDraftUploadSourcesAtom),
    detachedAttachments: Object.values(get(detachedVoiceAttachmentSourcesAtom)),
    queuedMessagesByThreadKey: get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
    editingQueuedMessageIds: get(editingQueuedMessageIdsAtom),
    knownEnvironmentIds: environments.map((environment) => environment.environmentId),
    connectedEnvironmentIds: new Set(connected.map((environment) => environment.environmentId)),
    disconnectedEnvironmentIds: disconnected,
    reconnectingEnvironmentIds: new Set(
      reconnecting.map((environment) => environment.environmentId),
    ),
    activeUploadKeys,
    operableEnvironmentIds,
    directEnvironmentIds,
    serverConfigs,
  });
  return { requests, disconnected };
}).pipe(Atom.withLabel("mobile:composer-attachment-upload-requests"));

/** Saves a finished upload's id on every draft and queued message holding the attachment. */
const recordComposerAttachmentUpload = Effect.fn("ComposerAttachments.recordUpload")(function* (
  request: ComposerAttachmentUploadRequest,
  uploadedId: string,
) {
  const { environmentId, attachment } = request;
  const uploaded: DraftComposerAttachment = {
    ...attachment,
    uploadedAttachmentId: uploadedId,
    uploadEnvironmentId: environmentId,
  };
  const queued = flattenQueuedThreadMessages(
    appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
  );
  const knownEnvironmentIds = appAtomRegistry
    .get(workspaceConnections.environmentsAtom)
    .map((environment) => environment.environmentId);
  let draftsChanged = false;
  for (const [key, draft] of Object.entries(appAtomRegistry.get(composerDraftsAtom))) {
    if (
      composerDraftEnvironmentId(key, knownEnvironmentIds, queued, draft) === environmentId &&
      draft.attachments.some((candidate) => candidate.id === attachment.id)
    ) {
      draftsChanged = setComposerDraftAttachmentUpload(key, uploaded) || draftsChanged;
    }
  }
  setDetachedVoiceAttachmentUpload(environmentId, uploaded);
  yield* recordQueuedAttachmentUpload(environmentId, uploaded);
  if (!draftsChanged) return;
  // A failed draft save only costs a re-upload after restart; the outbox saves its own references.
  yield* Effect.tryPromise({ try: () => flushComposerDrafts(), catch: attachmentUploadError }).pipe(
    Effect.catchIf(
      (error) => isComposerDraftPersistenceError(error.cause),
      (error) =>
        Effect.logWarning(
          "[composer-attachments] could not save the uploaded reference",
          error.cause,
        ),
    ),
  );
});

const createComposerUploadRegistry = () =>
  createAttachmentUploadRegistry<ComposerAttachmentUploadRequest>({
    key: (request) => composerAttachmentUploadKey(request.environmentId, request.attachment.id),
    environmentId: (request) => request.environmentId,
    concurrencyPerEnvironment: ATTACHMENT_UPLOADS_PER_ENVIRONMENT,
    address: ({ environmentId }) =>
      Option.getOrUndefined(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
      )?.httpBaseUrl,
    onChange: (states) => appAtomRegistry.set(composerAttachmentUploadsAtom, states),
    // The file stays on disk while its upload reads it, even if its draft lets go meanwhile.
    upload: ({ environmentId, attachment }, reportProgress) =>
      Effect.acquireUseRelease(
        Effect.sync(() =>
          isFileBackedComposerAttachment(attachment)
            ? retainComposerAttachmentFileForPreview(attachment)
            : undefined,
        ),
        () =>
          uploadComposerAttachment(environmentId, attachment, reportProgress, {
            resumable:
              appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))?.environment
                .capabilities.resumableAttachmentUploads === true,
          }),
        (release) => Effect.sync(() => release?.()),
      ),
    onUploaded: recordComposerAttachmentUpload,
  });

function composerAttachmentUploads() {
  uploadQueue ??= createComposerUploadRegistry();
  return uploadQueue;
}

/** Every send uploads through here, so it joins the composer's upload of the same attachment. */
export const uploadComposerAttachmentShared = Effect.fn("ComposerAttachments.uploadForSend")(
  function* (environmentId: EnvironmentId, attachment: DraftComposerAttachment) {
    const uploads = composerAttachmentUploads();
    const request = { environmentId, attachment };
    const key = composerAttachmentUploadKey(environmentId, attachment.id);
    // An upload that finished earlier can outlive the server's pending-upload sweep.
    const finishedEarlier = uploads.status(key)?.status === "ready";
    const uploadedId = yield* uploads.upload(request);
    if (!finishedEarlier) return uploadedId;
    const verification = yield* verifyPersistedAttachmentUpload({
      registry: appAtomRegistry,
      createAssetUrl: assetEnvironment.createUrl,
      environmentId,
      attachmentId: uploadedId,
    });
    if (verification.status === "verified") return uploadedId;
    if (verification.status === "failed") return yield* attachmentUploadError(verification.error);
    // Starting over verifies the saved id again and uploads the bytes when it is gone.
    uploads.restart(key);
    return yield* uploads.upload(request);
  },
);

/**
 * Uploads draft and queued attachments to their environment as soon as it is connected and
 * operable. The queue follows the requests atom for its whole lifetime.
 */
export function createComposerAttachmentUploadWorker(
  requestsAtom: Atom.Atom<{
    readonly requests: ReadonlyArray<ComposerAttachmentUploadRequest>;
    readonly disconnected: ReadonlySet<EnvironmentId>;
  }> = composerAttachmentUploadRequestsAtom,
) {
  ensureComposerDraftsLoaded();
  const queue = composerAttachmentUploads();
  let previousRequests: ReadonlyArray<ComposerAttachmentUploadRequest> = [];
  const collectReferencedIds = () => {
    const ids = new Set<string>();
    for (const draft of Object.values(appAtomRegistry.get(composerDraftUploadSourcesAtom))) {
      for (const attachment of draft.attachments) ids.add(attachment.id);
    }
    for (const source of Object.values(appAtomRegistry.get(detachedVoiceAttachmentSourcesAtom))) {
      for (const attachment of source.attachments) ids.add(attachment.id);
    }
    for (const message of flattenQueuedThreadMessages(
      appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
    )) {
      for (const attachment of message.attachments) ids.add(attachment.id);
    }
    return ids;
  };
  const unsubscribe = appAtomRegistry.subscribe(
    requestsAtom,
    ({ requests, disconnected }) => {
      const nextKeys = new Set(
        requests.map((request) =>
          composerAttachmentUploadKey(request.environmentId, request.attachment.id),
        ),
      );
      if (previousRequests.length > 0) {
        const dropped = previousRequests.filter(
          (request) =>
            !nextKeys.has(
              composerAttachmentUploadKey(request.environmentId, request.attachment.id),
            ),
        );
        if (dropped.length > 0) {
          const stillReferenced = collectReferencedIds();
          for (const request of dropped) {
            if (!stillReferenced.has(request.attachment.id)) {
              discardResumableAttachmentUploadSession(request.environmentId, request.attachment.id);
            }
          }
        }
      }
      previousRequests = requests;
      queue.sync(requests, disconnected);
    },
    { immediate: true },
  );
  // Automatically retry failed uploads when an environment reconnects so paused resumable
  // uploads pick up right where they left off without requiring a manual tap.
  let previouslyConnected = new Set(
    appAtomRegistry
      .get(workspaceConnections.environmentsAtom)
      .filter((environment) => environment.connectionState === "connected")
      .map((environment) => environment.environmentId),
  );
  const unsubscribeConnections = appAtomRegistry.subscribe(
    workspaceConnections.environmentsAtom,
    (environments) => {
      const nextConnected = new Set(
        environments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId),
      );
      const reconnected = new Set<EnvironmentId>();
      for (const environmentId of nextConnected) {
        if (!previouslyConnected.has(environmentId)) {
          reconnected.add(environmentId);
        }
      }
      previouslyConnected = nextConnected;
      if (reconnected.size === 0) return;
      for (const request of previousRequests) {
        if (!reconnected.has(request.environmentId)) continue;
        const key = composerAttachmentUploadKey(request.environmentId, request.attachment.id);
        if (queue.status(key)?.status === "failed") {
          queue.retry(key);
        }
      }
    },
  );
  return {
    queue,
    dispose: () => {
      unsubscribe();
      unsubscribeConnections();
      queue.dispose();
      if (uploadQueue === queue) uploadQueue = null;
    },
  };
}

export function installComposerAttachmentUploads(): () => void {
  return createComposerAttachmentUploadWorker().dispose;
}
