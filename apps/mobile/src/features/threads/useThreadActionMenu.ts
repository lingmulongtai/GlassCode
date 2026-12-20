import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useMemo, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { environmentCatalog } from "../../connection/catalog";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import { useLinkedEnvironmentsStatus } from "../../state/threadHandoff";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadCanArchive } from "../home/threadArchive";
import { openSettings } from "../settings/settings-navigation";
import { useOpenProjectSettings } from "../settings/settings-environment-filter";
import {
  buildMobileThreadActionMenu,
  canMarkLatestRunUnread,
  type MobileThreadActionMenuState,
} from "./threadActionMenu";
import { resolveThreadListSnoozeMenuSelection } from "./threadList";
import type { ThreadMoveDestination } from "./threadOrder";
import { canTurnThreadIntoProject, turnThreadIntoProject } from "./turnThreadIntoProject";
import { useCanShareWithGuest } from "./useCanShareWithGuest";

export interface UseThreadActionMenuOptions {
  readonly thread: EnvironmentThreadShell;
  readonly project: EnvironmentProject | null;
  readonly isTemporaryChat?: boolean;
  readonly layout: MobileThreadActionMenuState["layout"];
  readonly isSettled: boolean;
  readonly isSnoozed: boolean;
  readonly canSnoozeNow: boolean;
  readonly snoozePresets: ReadonlyArray<SnoozePreset>;
  readonly snoozePresetSettings: ReadonlyArray<SnoozePresetSetting> | undefined;
  readonly supports: MobileThreadActionMenuState["supports"];
  readonly projectFilter?: {
    readonly label: string;
    readonly isActive: boolean;
    readonly onToggle: () => void;
  } | null;
  readonly reorder?: MobileThreadActionMenuState["reorder"];
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => unknown;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => void;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => void;
  readonly onSetThreadAutoSettle: (thread: EnvironmentThreadShell, enabled: boolean) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onMoveThread?: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => void;
}

export function useThreadActionMenu(options: UseThreadActionMenuOptions): {
  readonly menuActions: MenuAction[];
  readonly selectAction: (eventId: string) => void;
  readonly handleMenuAction: (event: { readonly nativeEvent: { readonly event: string } }) => void;
  readonly customSnoozeOpen: boolean;
  readonly closeCustomSnooze: () => void;
  readonly handleCustomSnooze: (snoozedUntil: string) => void;
  readonly canOperateThread: boolean;
  readonly canTriageThread: boolean;
} {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const openProjectSettings = useOpenProjectSettings();
  const { thread, project } = options;

  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const operateDenied = useEnvironmentScopeDenied(
    thread.environmentId,
    AuthOrchestrationOperateScope,
  );
  const canTriageThread = !operateDenied;
  const canShareWithGuest = useCanShareWithGuest(thread.environmentId);
  const linksStatus = useLinkedEnvironmentsStatus(thread.environmentId);
  const hasMultipleEnvironments = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalog) => catalog.entries.size >= 2,
  );
  const canContinueElsewhere =
    threadCanStartHandoff(thread.handoff) &&
    !operateDenied &&
    linksStatus.supported &&
    (linksStatus.enabled || hasMultipleEnvironments);
  const isTemporaryChat = options.isTemporaryChat === true;
  const canTurnIntoProject = !isTemporaryChat && canTurnThreadIntoProject(thread);
  const markThreadUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });

  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  // Recycling changes identity without remounting; clear local sheet state on thread switch.
  const threadIdentity = `${thread.environmentId}:${thread.id}`;
  const [boundIdentity, setBoundIdentity] = useState(threadIdentity);
  if (boundIdentity !== threadIdentity) {
    setBoundIdentity(threadIdentity);
    setCustomSnoozeOpen(false);
  }

  const copyPath = thread.worktreePath ?? project?.workspaceRoot ?? null;
  const canOpenProjectSettings = !isTemporaryChat && project !== null && !project.isScratch;
  const isRunning = !threadCanArchive(thread.runtime);
  const isRegeneratingTitle = thread.titleRegeneration != null;

  const menuActions = useMemo<MenuAction[]>(
    () =>
      buildMobileThreadActionMenu(
        {
          layout: options.layout,
          isTemporaryChat,
          canOperate: canOperateThread,
          canTriage: canTriageThread,
          branch: thread.branch,
          copyPath,
          isPinned: thread.pinnedAt != null,
          isSettled: options.isSettled,
          autoSettleEnabled: thread.autoSettleDisabledAt == null,
          isSnoozed: options.isSnoozed,
          canSnoozeNow: options.canSnoozeNow,
          isRegeneratingTitle,
          isRunning,
          hasCompletedRun: canMarkLatestRunUnread(thread.latestRun),
          supports: options.supports,
          snoozePresets: options.snoozePresets,
          canShareWithGuest,
          canContinueElsewhere,
          canTurnIntoProject,
          canOpenProjectSettings,
          projectFilter: options.projectFilter
            ? { label: options.projectFilter.label, isActive: options.projectFilter.isActive }
            : null,
          reorder: options.reorder ?? null,
        },
        m,
      ),
    [
      canContinueElsewhere,
      canOpenProjectSettings,
      canOperateThread,
      canShareWithGuest,
      canTriageThread,
      canTurnIntoProject,
      copyPath,
      isRegeneratingTitle,
      isRunning,
      isTemporaryChat,
      m,
      options.canSnoozeNow,
      options.isSettled,
      options.isSnoozed,
      options.layout,
      options.projectFilter,
      options.reorder,
      options.snoozePresets,
      options.supports,
      thread.autoSettleDisabledAt,
      thread.branch,
      thread.latestRun,
      thread.pinnedAt,
    ],
  );

  const {
    onNewThreadOnBranch,
    onPinThread,
    onUnpinThread,
    onSettleThread,
    onUnsettleThread,
    onSnoozeThread,
    onUnsnoozeThread,
    onRenameThread,
    onRegenerateThreadTitle,
    onSetThreadAutoSettle,
    onArchiveThread,
    onDeleteThread,
    onMoveThread,
    projectFilter,
    snoozePresets,
    snoozePresetSettings,
  } = options;

  const selectAction = useCallback(
    (eventId: string) => {
      switch (eventId) {
        case "new-thread-on-branch":
          onNewThreadOnBranch(thread);
          return;
        case "pin":
          onPinThread(thread);
          return;
        case "unpin":
          onUnpinThread(thread);
          return;
        case "settle":
          onSettleThread(thread);
          return;
        case "unsettle":
          onUnsettleThread(thread);
          return;
        case "unsnooze":
          onUnsnoozeThread(thread);
          return;
        case "auto-settle:enabled":
          onSetThreadAutoSettle(thread, true);
          return;
        case "auto-settle:disabled":
          onSetThreadAutoSettle(thread, false);
          return;
        case "arrange":
          appAtomRegistry.set(threadArrangementOpenAtom, true);
          return;
        case "move-up":
          onMoveThread?.(thread, "up");
          return;
        case "move-down":
          onMoveThread?.(thread, "down");
          return;
        case "archive":
          onArchiveThread(thread);
          return;
        case "rename":
          onRenameThread(thread);
          return;
        case "regenerate-title":
          onRegenerateThreadTitle(thread);
          return;
        case "turn-into-project":
          if (!isTemporaryChat) void turnThreadIntoProject(thread);
          return;
        case "mark-unread":
          void markThreadUnread({
            environmentId: thread.environmentId,
            input: { threadId: thread.id },
          });
          return;
        case "filter-by-project":
          projectFilter?.onToggle();
          return;
        case "copy-path":
          if (copyPath) copyTextWithHaptic(copyPath, { target: "thread-path" });
          return;
        case "copy-branch":
          if (thread.branch) copyTextWithHaptic(thread.branch, { target: "thread-branch" });
          return;
        case "copy-thread": {
          const target = threadChipCopyTarget(
            { environmentId: thread.environmentId, threadId: thread.id },
            thread.title,
            undefined,
            m,
          );
          void copyThreadReference(target).then((didCopy) => {
            if (!didCopy) Dialog.alert(target.failureTitle, gt`Try copying this thread again.`);
          });
          return;
        }
        case "copy-thread-id":
          copyTextWithHaptic(thread.id, { target: "thread-id" });
          return;
        case "project-settings":
          if (project && !project.isScratch && !isTemporaryChat) {
            openProjectSettings(project);
            openSettings(navigation, "SettingsProjectOverview");
          }
          return;
        case "share-guest":
          navigation.navigate("ThreadGuestShare", {
            environmentId: thread.environmentId,
            threadId: thread.id,
          });
          return;
        case "continue-elsewhere":
          navigation.navigate("ThreadHandoff", {
            environmentId: thread.environmentId,
            threadId: thread.id,
          });
          return;
        case "delete":
          onDeleteThread(thread);
          return;
        case "snooze:custom":
          setCustomSnoozeOpen(true);
          return;
        default: {
          const snoozeSelection = resolveThreadListSnoozeMenuSelection(
            {
              event: eventId,
              displayedPresets: snoozePresets,
              now: new Date(),
              presets: snoozePresetSettings,
            },
            m,
          );
          if (snoozeSelection._tag === "selected") {
            onSnoozeThread(thread, snoozeSelection.preset.snoozedUntil);
          } else if (snoozeSelection._tag === "expired") {
            Dialog.alert(
              gt`Could not snooze thread`,
              gt`That snooze time has passed. Choose another time.`,
            );
          }
        }
      }
    },
    [
      copyPath,
      gt,
      isTemporaryChat,
      m,
      markThreadUnread,
      navigation,
      onArchiveThread,
      onDeleteThread,
      onMoveThread,
      onNewThreadOnBranch,
      onPinThread,
      onRegenerateThreadTitle,
      onRenameThread,
      onSetThreadAutoSettle,
      onSettleThread,
      onSnoozeThread,
      onUnpinThread,
      onUnsettleThread,
      onUnsnoozeThread,
      openProjectSettings,
      project,
      projectFilter,
      snoozePresetSettings,
      snoozePresets,
      thread,
    ],
  );

  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      selectAction(nativeEvent.event);
    },
    [selectAction],
  );

  const closeCustomSnooze = useCallback(() => setCustomSnoozeOpen(false), []);
  const handleCustomSnooze = useCallback(
    (snoozedUntil: string) => onSnoozeThread(thread, snoozedUntil),
    [onSnoozeThread, thread],
  );

  return {
    menuActions,
    selectAction,
    handleMenuAction,
    customSnoozeOpen,
    closeCustomSnooze,
    handleCustomSnooze,
    canOperateThread,
    canTriageThread,
  };
}
