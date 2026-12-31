import { useAtomValue } from "@effect/atom-react";
import { composerModelMentionsToPlainText } from "@t3tools/client-runtime/composer-model-mentions";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  makeQueuedRunsAtom,
  queuedRunEditBlockedReason,
} from "@t3tools/client-runtime/queued-run-edit";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { queuedRunMoves } from "@t3tools/client-runtime/state/thread-workflows";
import {
  resolveUserMessagePresentation,
  withoutVoiceReferences,
} from "@t3tools/client-runtime/user-message";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import * as Atom from "effect/reactivity/Atom";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { msg, part, plural, T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { Menu } from "../../components/ui/Menu";
import { assetImageSource } from "../../lib/assetImageSource";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useAssetUrl } from "../../state/assets";
import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShell } from "../../state/entities";
import { useModelMentions } from "../../state/model-mentions";
import type { ActivePreSendMachineUpdate } from "../../state/pre-send-machine-update";
import { useEnvironmentQuery } from "../../state/query";
import {
  beginQueuedRunEdit,
  isQueuedRunEditSaving,
  useQueuedRunEdit,
  useQueuedRunEditSaving,
} from "../../state/queued-run-edit";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import { voiceInputAtom } from "../voice-input/VoiceInputProvider";
import type { VoiceProcessingJobSnapshot } from "../voice-input/voiceInputSession";
import {
  DashedPendingActionButton,
  DashedPendingBubble,
  DashedPendingStatus,
} from "./DashedPendingBubble";
import { GuestMessageName } from "./guestMessageStyle";
import {
  isVisibleVoicePendingJob,
  resolveVisibleQueuedRuns,
  resolveVoicePendingPresentation,
} from "./threadPendingFeedModel";
import {
  buildCancelQueuedRunCommand,
  REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL,
  resolveThreadQueueRowControls,
} from "./threadQueueControlPresentation";
import { useMissingWorkspace } from "./useThreadWorkspace";

const THUMBNAIL_LIMIT = 3;

type QueueTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
type QueueAction = "steer" | "edit" | "moveUp" | "moveDown" | "remove";

type QueuedRunMessage = NonNullable<
  NonNullable<
    ReturnType<typeof environmentThreadDetails.queueWorkflowAtom> extends Atom.Atom<infer T>
      ? T
      : never
  >["queuedRuns"][number]["message"]
>;

function InlineQueuedRunSender(props: {
  readonly environmentId: EnvironmentId;
  readonly message: QueuedRunMessage;
}) {
  const gt = useGT();
  const presentation = resolveUserMessagePresentation(props.message);
  const { attribution, scheduledTaskId, guestName } = presentation;
  const senderThreadId = attribution === "agent" ? props.message.senderThreadId : undefined;
  const linkedSender = attribution === "agent" ? props.message.linkedSender : undefined;
  const senderShell = useQuietThreadShell(
    linkedSender ?? (senderThreadId ? scopeThreadRef(props.environmentId, senderThreadId) : null),
  );
  const tasks = useEnvironmentQuery(
    scheduledTaskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );

  if (guestName !== undefined) {
    return <GuestMessageName name={guestName} />;
  }
  if (attribution === "t3code") {
    return (
      <Text className="mb-1 pr-1 font-t3-medium text-2xs text-foreground-muted">
        <T>Sent by T3 Code</T>
      </Text>
    );
  }
  const sender =
    attribution === "automation"
      ? {
          icon: "calendar.badge.clock" as const,
          label:
            tasks.data?.tasks.find((task) => task.id === scheduledTaskId)?.title ?? gt`Automation`,
        }
      : attribution === "agent"
        ? {
            icon: "bubble.left.and.bubble.right" as const,
            label: senderShell?.title.trim() || linkedSender?.title.trim() || gt`Agent`,
          }
        : null;
  if (sender === null) return null;
  return (
    <View className="mb-1 flex-row items-center gap-1 pr-1">
      <SymbolView
        name={sender.icon}
        size={11}
        weight="medium"
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
      <Text
        numberOfLines={1}
        className="min-w-0 shrink font-t3-medium text-2xs text-foreground-muted"
      >
        {sender.label}
      </Text>
    </View>
  );
}

function queueAttachmentResource(attachment: ChatAttachment) {
  return {
    _tag: "attachment",
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
    disposition: "inline",
  } as const;
}

function queueImagePreview(environmentId: EnvironmentId, attachment: ChatAttachment) {
  const resource = queueAttachmentResource(attachment);
  return {
    kind: "image",
    environmentId,
    resource,
    name: attachment.name,
    mimeType: attachment.mimeType,
    actionsSource: {
      name: attachment.name,
      mimeType: attachment.mimeType,
      environmentId,
      resource,
    },
  } as const;
}

function InlineQueueAttachmentThumbnail(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
  readonly onPress: () => void;
}) {
  const resource = queueAttachmentResource(props.attachment);
  const url = useAssetUrl(props.environmentId, resource);
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={gt`Open ${{ name: props.attachment.name }}`}
      hitSlop={4}
      onPress={props.onPress}
      className="active:opacity-70"
    >
      {url === null ? (
        <View className="size-10 rounded-lg bg-subtle" />
      ) : (
        <Image
          source={assetImageSource(props.environmentId, resource, url)}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ width: 40, height: 40, borderRadius: 8 }}
          accessibilityIgnoresInvertColors
        />
      )}
    </Pressable>
  );
}

function InlineQueueAttachments(props: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  if (props.attachments.length === 0) return null;
  const images = props.attachments.filter((attachment) => attachment.mimeType.startsWith("image/"));
  const gallery = images.map((attachment) => queueImagePreview(props.environmentId, attachment));
  const shown = images.slice(0, THUMBNAIL_LIMIT);
  const nonImageCount = props.attachments.length - images.length;
  const overflowImages = images.length - shown.length;

  return (
    <View className="flex-row flex-wrap items-center gap-1.5">
      {shown.map((attachment) => (
        <InlineQueueAttachmentThumbnail
          key={attachment.id}
          environmentId={props.environmentId}
          attachment={attachment}
          onPress={() =>
            props.onPressPreview({
              ...queueImagePreview(props.environmentId, attachment),
              gallery,
            })
          }
        />
      ))}
      {overflowImages > 0 ? (
        <View className="h-10 min-w-10 items-center justify-center rounded-lg bg-subtle px-2">
          <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
            +{overflowImages}
          </Text>
        </View>
      ) : null}
      {nonImageCount > 0 ? (
        <View className="flex-row items-center gap-1 rounded-full border border-border-subtle px-2 py-0.5">
          <SymbolView
            name="paperclip"
            size={11}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
          <Text className="text-xs text-foreground-muted">
            {gt`${plural(
              { count: nonImageCount },
              {
                one: part`${{ count: nonImageCount }} file`,
                other: part`${{ count: nonImageCount }} files`,
              },
            )}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Renders server-queued follow-up turns inline at the bottom of the mobile chat feed using the
 * dashed, unfilled pending-turn style with compact Send now / Edit / Remove controls underneath.
 */
export function ThreadInlineQueuedRuns(props: {
  readonly target: QueueTarget;
  readonly bubbleMaxWidth: number | `${number}%`;
  readonly onCancelQueuedRunEdit: () => void;
}) {
  const { target } = props;
  const gt = useGT();
  const m = useMessages();
  const workflow = useAtomValue(environmentThreadDetails.queueWorkflowAtom(target));
  const threadShell = useQuietThreadShell(target);
  const workspaceMissing = useMissingWorkspace(threadShell) !== null;
  const threadKey = scopedThreadKey(target.environmentId, target.threadId);
  const editing = useQueuedRunEdit(threadKey);
  const isSavingEdit = useQueuedRunEditSaving(threadKey);
  const pendingRequests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(target));
  const editBlockedReason = queuedRunEditBlockedReason(
    { openQuestionCount: pendingRequests?.userInputs.length ?? 0 },
    m,
  );
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun, "promote queued message");
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun, "remove queued message");
  const reorder = useAtomCommand(threadEnvironment.reorderQueuedRun, "reorder queued message");
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue, "resume queue");
  const resumeHeldQueue = useAtomCommand(threadEnvironment.resumeThreadQueue, {
    label: "resume queue",
    reportFailure: false,
  });
  const [resuming, setResuming] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [busyRunId, setBusyRunId] = useState<RunId | null>(null);
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const busyRef = useRef(false);

  const queuedRuns = workflow?.queuedRuns ?? [];
  const mentionedModels = useModelMentions(
    target.environmentId,
    queuedRuns.map(({ text }) => text).join("\n"),
  );
  const canOperate = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);

  if (queuedRuns.length === 0) return null;

  const movesFor = (index: number) => (canOperate ? queuedRunMoves(queuedRuns, index, m) : []);
  const { visible, collapsible } = resolveVisibleQueuedRuns(queuedRuns, showAll);

  const act = async (runId: RunId, action: QueueAction) => {
    if (busyRef.current) return;
    const index = queuedRuns.findIndex(({ run }) => run.id === runId);
    if (index < 0) return;
    if (action === "edit") {
      if (editBlockedReason !== null || isSavingEdit || isQueuedRunEditSaving(threadKey)) return;
      const entry = queuedRuns[index]!;
      void Haptics.selectionAsync();
      beginQueuedRunEdit(
        threadKey,
        {
          runId,
          messageId: entry.messageId,
          originalText: entry.text,
          modelSelection: entry.message?.followsThreadSelection
            ? (appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(target))?.projection
                .thread.modelSelection ?? entry.run.modelSelection)
            : entry.run.modelSelection,
          followsThreadSelection: entry.message?.followsThreadSelection === true,
          existingAttachments: entry.attachments,
          ...(entry.context ? { context: entry.context } : {}),
        },
        makeQueuedRunsAtom({
          threadId: target.threadId,
          snapshot: threadEnvironment.snapshotAtom(target.environmentId),
          detailStatus: environmentThreadDetails.statusAtom(target),
          runs: Atom.make(
            (get) => get(environmentThreadDetails.quietThreadAtom(target))?.projection.runs ?? null,
          ),
        }),
      );
      return;
    }
    const beforeRunId = movesFor(index).find(({ id }) => id === action)?.beforeRunId;
    if (action !== "steer" && action !== "remove" && beforeRunId === undefined) return;
    if (action === "steer" && workspaceMissing) return;
    busyRef.current = true;
    setBusyRunId(runId);
    void Haptics.selectionAsync();
    const result =
      beforeRunId !== undefined
        ? await reorder({
            ...target,
            input: { threadId: target.threadId, runId, beforeRunId },
          })
        : action === "remove"
          ? await cancel(buildCancelQueuedRunCommand({ ...target, runId }))
          : workflow?.canSendNow
            ? await resume({ ...target, input: { threadId: target.threadId, runId } })
            : workflow?.activeRun && workflow.canPromoteToSteer
              ? await promote({
                  ...target,
                  input: {
                    threadId: target.threadId,
                    queuedRunId: runId,
                    targetRunId: workflow.activeRun.id,
                  },
                })
              : null;
    busyRef.current = false;
    setBusyRunId(null);
    if (action !== "remove" && result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        beforeRunId !== undefined
          ? m(msg`Could not save the queued message`)
          : m(msg`Could not send queued message`),
        errorDisplayMessage(error, m) ?? m(msg`Try again.`),
      );
    }
  };

  const handleResumeHeldQueue = async () => {
    if (workspaceMissing || busyRef.current) return;
    busyRef.current = true;
    setResuming(true);
    const result = await resumeHeldQueue({
      ...target,
      input: { threadId: target.threadId },
    });
    busyRef.current = false;
    setResuming(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(gt`Could not resume queue`, errorDisplayMessage(error, m) ?? gt`Try again.`);
      }
      return;
    }
    armAgentAwarenessLiveActivityForLocalWork({
      environmentId: target.environmentId,
      threadTitle: threadShell?.title ?? "",
      projectTitle:
        appAtomRegistry.get(environmentServerConfigsAtom).get(target.environmentId)?.environment
          .label ?? "T3 Code",
    });
  };

  return (
    <View testID="thread-inline-queued-runs" className="mt-1">
      {workflow?.isHeld ? (
        <View className="mb-2 flex-row items-center justify-end gap-2 pr-0.5">
          <Text className="text-xs text-foreground-muted">
            <T>Queue paused</T>
          </Text>
          <DashedPendingActionButton
            icon="play.fill"
            iconSize={11}
            label={gt`Resume queue`}
            accessibilityLabel={gt`Resume queue`}
            tone="primary"
            disabled={workspaceMissing || resuming || busyRunId !== null}
            onPress={() => void handleResumeHeldQueue()}
          />
        </View>
      ) : null}

      {visible.map(
        (
          { run, text, attachments, context, message, startsOwnTurn, stopBlocksPromotion },
          index,
        ) => {
          const controls = resolveThreadQueueRowControls({
            busy: busyRunId !== null,
            canPromoteToSteer:
              !workspaceMissing &&
              (workflow?.canPromoteToSteer ?? false) &&
              !stopBlocksPromotion &&
              (!startsOwnTurn || workflow?.promoteSkipsCompaction === true),
            canSendNow: !workspaceMissing && workflow?.canSendNow === true,
            editBlocked: editBlockedReason !== null,
            isEditing: editing?.runId === run.id,
            isSavingEdit,
            isGuestMessage: context?.guest !== undefined,
            text: withoutVoiceReferences(text, context, attachments),
          });
          const displayText =
            composerModelMentionsToPlainText(
              controls.displayText,
              (source) => mentionedModels.find((model) => model.source === source)?.label,
            ) || (attachments.length > 0 ? "" : gt`Queued message`);
          const isGuest = context?.guest !== undefined;
          const canShowSend = workflow?.canPromoteToSteer === true || workflow?.canSendNow === true;

          return (
            <DashedPendingBubble
              key={run.id}
              testID={`inline-queued-run-${run.id}`}
              tone={controls.isEditing ? "editing" : isGuest ? "guest" : "default"}
              maxWidth={props.bubbleMaxWidth}
              header={
                message ? (
                  <InlineQueuedRunSender environmentId={target.environmentId} message={message} />
                ) : null
              }
              footer={
                controls.isEditing ? (
                  <>
                    <Text className="px-1 font-t3-medium text-xs text-foreground">
                      <T>Editing in the composer</T>
                    </Text>
                    <DashedPendingActionButton
                      label={gt`Cancel`}
                      accessibilityLabel={gt`Cancel editing queued message`}
                      disabled={isSavingEdit}
                      onPress={props.onCancelQueuedRunEdit}
                    />
                  </>
                ) : (
                  <>
                    {canShowSend ? (
                      <DashedPendingActionButton
                        icon="arrow.up"
                        iconSize={13}
                        label={gt`Send now`}
                        accessibilityLabel={gt`Send now, queued message ${{ number: index + 1 }}`}
                        disabled={!controls.canSend}
                        onPress={() => void act(run.id, "steer")}
                      />
                    ) : null}
                    <DashedPendingActionButton
                      icon="pencil"
                      iconSize={14}
                      accessibilityLabel={gt`Edit queued message`}
                      accessibilityHint={
                        controls.canEdit
                          ? gt`Opens this message in the composer for editing`
                          : (editBlockedReason ?? undefined)
                      }
                      disabled={!controls.canEdit}
                      onPress={() => void act(run.id, "edit")}
                    />
                    <DashedPendingActionButton
                      icon="xmark"
                      iconSize={14}
                      accessibilityLabel={m(REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL)}
                      disabled={!controls.canDismiss}
                      onPress={() => void act(run.id, "remove")}
                    />
                  </>
                )
              }
            >
              <Menu
                accessibilityLabel={gt`Actions for queued message ${{ number: index + 1 }}`}
                shouldOpenOnLongPress
                actions={[
                  ...(canShowSend
                    ? [
                        {
                          id: "steer",
                          title: gt`Send now`,
                          attributes: { disabled: !controls.canSend },
                          image: "arrow.up",
                        },
                      ]
                    : []),
                  ...movesFor(index).map(({ id, title, beforeRunId }) => ({
                    id,
                    title,
                    image: id === "moveUp" ? "chevron.up" : "chevron.down",
                    attributes: {
                      disabled: resuming || busyRunId !== null || beforeRunId === undefined,
                    },
                  })),
                  {
                    id: "edit",
                    title: gt({ context: "verb, menu action" })`Edit`,
                    attributes: { disabled: !controls.canEdit },
                    image: "pencil",
                  },
                  {
                    id: "remove",
                    title: gt({ context: "verb, menu action" })`Remove`,
                    attributes: { disabled: !controls.canDismiss, destructive: true },
                  },
                ]}
                onPressAction={({ nativeEvent }) =>
                  void act(run.id, nativeEvent.event as QueueAction)
                }
              >
                <View className="gap-2">
                  <InlineQueueAttachments
                    environmentId={target.environmentId}
                    attachments={attachments}
                    onPressPreview={setPreviewFile}
                  />
                  {displayText.length > 0 ? (
                    <Text
                      selectable
                      className={
                        controls.isEditing
                          ? "text-base text-foreground"
                          : "text-base text-foreground-muted"
                      }
                    >
                      {displayText}
                    </Text>
                  ) : null}
                </View>
              </Menu>
            </DashedPendingBubble>
          );
        },
      )}

      {collapsible ? (
        <View className="mb-2 flex-row justify-end pr-0.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              showAll
                ? gt`Show fewer`
                : gt`${plural(
                    { count: queuedRuns.length },
                    {
                      one: part`Show all ${{ count: queuedRuns.length }} queued`,
                      other: part`Show all ${{ count: queuedRuns.length }} queued`,
                    },
                  )}`
            }
            hitSlop={8}
            onPress={() => setShowAll((value) => !value)}
            className="min-h-[28px] flex-row items-center gap-1 px-1.5 active:opacity-70"
          >
            <Text className="font-t3-medium text-xs text-foreground-muted">
              {showAll
                ? gt`Show fewer`
                : gt`${plural(
                    { count: queuedRuns.length },
                    {
                      one: part`Show all ${{ count: queuedRuns.length }} queued`,
                      other: part`Show all ${{ count: queuedRuns.length }} queued`,
                    },
                  )}`}
            </Text>
            <SymbolView
              name={showAll ? "chevron.up" : "chevron.down"}
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>
        </View>
      ) : null}

      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </View>
  );
}

/**
 * Renders an in-flight "Update and send" draft as a dashed pending user bubble with live update /
 * reconnect status and an inline cancel control underneath.
 */
export function ThreadInlinePreSendUpdateBubble(props: {
  readonly activeUpdate: ActivePreSendMachineUpdate;
  readonly stageLabel: string;
  readonly bubbleMaxWidth: number | `${number}%`;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const { activeUpdate } = props;
  const nonImageAttachments = Math.max(
    0,
    activeUpdate.attachmentCount - activeUpdate.imagePreviewUris.length,
  );
  const bodyText =
    activeUpdate.previewText.length > 0
      ? activeUpdate.previewText
      : activeUpdate.attachmentCount > 0
        ? ""
        : gt`Queued message`;

  return (
    <DashedPendingBubble
      testID="thread-inline-presend-update"
      tone="default"
      maxWidth={props.bubbleMaxWidth}
      footer={
        <>
          <DashedPendingStatus label={props.stageLabel} busy />
          <DashedPendingActionButton
            icon="xmark"
            iconSize={14}
            accessibilityLabel={gt`Cancel`}
            onPress={props.onCancel}
          />
        </>
      }
    >
      <View className="gap-2">
        {activeUpdate.imagePreviewUris.length > 0 || nonImageAttachments > 0 ? (
          <View className="flex-row flex-wrap items-center gap-1.5">
            {activeUpdate.imagePreviewUris.map((uri) => (
              <Image
                key={uri}
                source={{ uri }}
                contentFit="cover"
                style={{ width: 40, height: 40, borderRadius: 8 }}
                accessibilityIgnoresInvertColors
              />
            ))}
            {nonImageAttachments > 0 ? (
              <View className="flex-row items-center gap-1 rounded-full border border-border-subtle px-2 py-0.5">
                <SymbolView
                  name="paperclip"
                  size={11}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text className="text-xs text-foreground-muted">
                  {gt`${plural(
                    { count: nonImageAttachments },
                    {
                      one: part`${{ count: nonImageAttachments }} file`,
                      other: part`${{ count: nonImageAttachments }} files`,
                    },
                  )}`}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {bodyText.length > 0 ? (
          <Text selectable className="text-base text-foreground-muted">
            {bodyText}
          </Text>
        ) : null}
      </View>
    </DashedPendingBubble>
  );
}

/**
 * Renders voice-input processing waits (transcribing, cleaning up, sending, or recoverable error)
 * in the same dashed pending-turn style with compact Skip / Retry / Cancel actions underneath.
 */
export function ThreadInlineVoicePendingBubbles(props: {
  readonly jobs: ReadonlyArray<VoiceProcessingJobSnapshot>;
  readonly foregroundPhase?: "transcribing" | "post-processing" | null;
  readonly foregroundPreviewText?: string | null;
  readonly sendQueued?: boolean;
  readonly bubbleMaxWidth: number | `${number}%`;
  readonly onSkipCleanup: (jobId: string) => void;
  readonly onRetry: (jobId: string) => void;
  readonly onCancel: (jobId: string) => void;
  readonly onDismiss: (jobId: string) => void;
  readonly onSkipForegroundCleanup?: () => void;
  readonly onCancelForeground?: () => void;
}) {
  const gt = useGT();
  const { session } = useAtomValue(voiceInputAtom);
  const visibleJobs = props.jobs.filter(isVisibleVoicePendingJob);
  const firstJob = visibleJobs[0];
  const silenceJobId =
    firstJob && firstJob.phase === "error" && firstJob.errorCode === "no-speech"
      ? firstJob.id
      : null;
  const silenceNote = silenceJobId !== null ? (firstJob?.error ?? null) : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses quiet no-speech job note and announces once on VoiceOver
  useEffect(() => {
    if (silenceJobId === null || silenceNote === null || !session.showSilenceNote(silenceJobId)) {
      return;
    }
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(silenceNote);
  }, [session, silenceJobId, silenceNote]);

  const showForegroundFallback = visibleJobs.length === 0 && props.foregroundPhase != null;
  if (visibleJobs.length === 0 && !showForegroundFallback) return null;

  return (
    <View testID="thread-inline-voice-pending" className="mt-1">
      {visibleJobs.map((job) => {
        const model = resolveVoicePendingPresentation({
          job,
          sendQueued: props.sendQueued,
        });
        const statusLabel = model.isError
          ? (job.error ?? gt`Could not transcribe this recording.`)
          : model.isCleaningUp
            ? model.willAutoSend
              ? gt`Cleaning up · Will send…`
              : gt`Cleaning up…`
            : model.isSending
              ? gt`Sending…`
              : model.willAutoSend
                ? gt`Transcribing · Will send…`
                : gt`Transcribing…`;

        return (
          <DashedPendingBubble
            key={job.id}
            testID={`inline-voice-job-${job.id}`}
            tone={model.isError && !model.heardNothing ? "error" : "default"}
            maxWidth={props.bubbleMaxWidth}
            footer={
              <>
                <DashedPendingStatus
                  label={statusLabel}
                  busy={!model.isError}
                  tone={model.isError && !model.heardNothing ? "error" : "muted"}
                />
                {model.canSkipCleanup ? (
                  <DashedPendingActionButton
                    label={gt`Skip`}
                    accessibilityLabel={gt`Skip transcript cleanup`}
                    onPress={() => props.onSkipCleanup(job.id)}
                  />
                ) : null}
                {model.canRetry ? (
                  <DashedPendingActionButton
                    icon="arrow.clockwise"
                    iconSize={12}
                    label={gt`Retry`}
                    accessibilityLabel={gt`Retry dictation`}
                    onPress={() => props.onRetry(job.id)}
                  />
                ) : null}
                {model.canCancelOrDismiss ? (
                  <DashedPendingActionButton
                    icon="xmark"
                    iconSize={14}
                    accessibilityLabel={
                      model.isError ? gt`Dismiss voice input error` : gt`Cancel dictation`
                    }
                    onPress={() =>
                      model.isError ? props.onDismiss(job.id) : props.onCancel(job.id)
                    }
                  />
                ) : null}
              </>
            }
          >
            {model.previewText !== null ? (
              <Text selectable className="text-base text-foreground-muted">
                {model.previewText}
              </Text>
            ) : (
              <View className="flex-row items-center gap-2">
                <SymbolView
                  name="waveform"
                  size={15}
                  tintColorClassName={
                    model.isError && !model.heardNothing
                      ? "accent-danger-foreground"
                      : "accent-foreground-muted"
                  }
                  type="monochrome"
                />
                <Text
                  className={
                    model.isError && !model.heardNothing
                      ? "text-base text-danger-foreground"
                      : "text-base text-foreground-muted"
                  }
                >
                  {statusLabel}
                </Text>
              </View>
            )}
          </DashedPendingBubble>
        );
      })}

      {showForegroundFallback ? (
        <DashedPendingBubble
          testID="inline-voice-foreground"
          tone="default"
          maxWidth={props.bubbleMaxWidth}
          footer={
            <>
              <DashedPendingStatus
                label={
                  props.foregroundPhase === "post-processing"
                    ? props.sendQueued
                      ? gt`Cleaning up · Will send…`
                      : gt`Cleaning up…`
                    : props.sendQueued
                      ? gt`Transcribing · Will send…`
                      : gt`Transcribing…`
                }
                busy
              />
              {props.foregroundPhase === "post-processing" && props.onSkipForegroundCleanup ? (
                <DashedPendingActionButton
                  label={gt`Skip`}
                  accessibilityLabel={gt`Skip transcript cleanup`}
                  onPress={props.onSkipForegroundCleanup}
                />
              ) : null}
              {props.onCancelForeground ? (
                <DashedPendingActionButton
                  icon="xmark"
                  iconSize={14}
                  accessibilityLabel={gt`Cancel dictation`}
                  onPress={props.onCancelForeground}
                />
              ) : null}
            </>
          }
        >
          {props.foregroundPreviewText?.trim() ? (
            <Text selectable className="text-base text-foreground-muted">
              {props.foregroundPreviewText.trim()}
            </Text>
          ) : (
            <View className="flex-row items-center gap-2">
              <SymbolView
                name="waveform"
                size={15}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
              <Text className="text-base text-foreground-muted">
                {props.foregroundPhase === "post-processing" ? gt`Cleaning up…` : gt`Transcribing…`}
              </Text>
            </View>
          )}
        </DashedPendingBubble>
      ) : null}
    </View>
  );
}
