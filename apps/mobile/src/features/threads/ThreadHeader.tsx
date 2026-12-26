import { useNavigation } from "@react-navigation/native";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { View } from "react-native";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  threadTitleSnoozes,
  threadTitleActions,
  threadTitleDeadline,
} from "@t3tools/client-runtime/state/thread-list";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import * as Dialog from "../../components/ui/Dialog";
import { environmentPresentations } from "../../state/presentation";
import { shellEnvironment } from "../../state/shell";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../state/session";
import { useNowAfter } from "../../lib/clock";
import { useThreadListActions } from "../home/useThreadListActions";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { useThreadListNow } from "./use-thread-list-now";
import { useAtomCommand } from "../../state/use-atom-command";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { AppBar } from "../../components/ui/AppBar";
import type {
  AppBarAction,
  AppBarMenu,
  AppBarMenuItem,
  HeaderActionAnchorRect,
} from "../../components/ui/AppBar.types";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";

interface ThreadHeaderConfig {
  readonly snoozePresets: ServerConfig["settings"]["snoozePresets"];
  readonly hasDevinEditor: boolean;
  readonly environmentLabel: string;
}

function sameThreadHeaderConfig(
  left: ThreadHeaderConfig | null,
  right: ThreadHeaderConfig | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.snoozePresets === right.snoozePresets &&
    left.hasDevinEditor === right.hasDevinEditor &&
    left.environmentLabel === right.environmentLabel
  );
}

const threadHeaderConfigAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ThreadHeaderConfig | null => {
    const config =
      get(environmentPresentations.presentationAtom(environmentId))?.serverConfig ?? null;
    if (config === null) return null;
    return {
      snoozePresets: config.settings.snoozePresets,
      hasDevinEditor: config.availableEditors.includes("devin"),
      environmentLabel: config.environment.label,
    };
  }).pipe(
    Atom.withEquality(sameThreadHeaderConfig),
    Atom.withLabel(`mobile:thread-header-config:${environmentId}`),
  ),
);

export function ThreadHeader(props: {
  readonly thread?: EnvironmentThreadShell;
  readonly title: string;
  readonly subtitle: string;
  readonly subtitleAccent?: boolean;
  readonly gitControls: ThreadGitControlsProps;
  readonly machineSwitch?: {
    readonly label: string;
    readonly machineKind: EnvironmentMachineKind;
    readonly statusDotColor?: string | undefined;
    readonly selected?: boolean;
    readonly trailingIcon?: AppSymbolName | null | undefined;
    readonly updateBadge?: boolean | undefined;
    readonly updateInProgress?: boolean | undefined;
    readonly accessibilityLabel?: string;
    readonly onPress: (anchor?: HeaderActionAnchorRect) => void;
  } | null;
  readonly threadMenu?: AppBarMenu | null;
  readonly activityMenu?: AppBarMenu | null;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly isTemporaryChat?: boolean;
  readonly onDeleteTemporaryChat?: (() => void) | undefined;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const headerConfig = useAtomValue(threadHeaderConfigAtom(environmentId));
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const thread = !denied && headerConfig ? props.thread : undefined;
  const triage = useThreadListActions();
  const [customFor, setCustomFor] = useState<string | null>(null);
  const listNow = useThreadListNow(thread ? [thread] : []);
  const gateNow = useNowAfter(threadTitleDeadline(thread ?? null));
  const now = new Date(Math.max(Date.parse(listNow), gateNow)).toISOString();
  const menu = thread && threadTitleActions(thread, now);
  const snoozeKey = thread && menu?.snooze ? `${environmentId}:${thread.id}` : null;
  if (customFor !== null && customFor !== snoozeKey) setCustomFor(null);
  const titleMenu: AppBarMenuItem[] = [];
  if (thread && menu && headerConfig) {
    const pin = menu.pin;
    titleMenu.push({
      id: pin,
      ...(pin === "pinThread"
        ? { title: gt({ context: "verb, thread action" })`Pin`, icon: "pin" }
        : { title: gt({ context: "verb, thread action" })`Unpin`, icon: "pin.slash" }),
      onPress: () => void triage[pin](thread),
    });
    if (snoozeKey) {
      const date = new Date(now);
      const choices = threadTitleSnoozes(date, headerConfig.snoozePresets, m);
      titleMenu.push({
        id: `${snoozeKey}:${date.toDateString()}`,
        title: gt`Snooze until`,
        icon: "clock",
        items: [
          ...choices.map(({ pick, ...item }) => ({
            ...item,
            onPress: () => {
              const until = pick();
              if (until) void triage.snoozeThread(thread, until);
              else
                Dialog.alert(
                  gt`Could not snooze thread`,
                  gt`That snooze time has passed. Choose another time.`,
                );
            },
          })),
          {
            id: "custom",
            title: gt({ context: "custom snooze time" })`Custom…`,
            onPress: () => setCustomFor(snoozeKey),
          },
        ],
      });
    }
    const id = menu.primary;
    const action =
      id === "unsnoozeThread"
        ? { title: gt`Wake thread`, icon: "clock" }
        : id === "unsettleThread"
          ? {
              title: gt({ context: "verb, thread action" })`Un-settle`,
              icon: "arrow.uturn.backward",
            }
          : { title: gt({ context: "verb, thread action" })`Settle`, icon: "checkmark" };
    titleMenu.push({ id, ...action, onPress: () => void triage[id](thread) });
  }
  const galleryEnvironmentId = props.thread
    ? String(props.thread.environmentId)
    : String(props.gitControls.environmentId);
  const galleryThreadId = props.thread
    ? String(props.thread.id)
    : String(props.gitControls.threadId);
  if (!props.draft && galleryEnvironmentId.length > 0 && galleryThreadId.length > 0) {
    titleMenu.push(
      {
        id: "thread-overview",
        title: gt`Overview`,
        icon: "square.grid.2x2",
        onPress: () => {
          navigation.navigate("ThreadOverview", {
            environmentId: EnvironmentId.make(galleryEnvironmentId),
            threadId: ThreadId.make(galleryThreadId),
          });
        },
      },
      {
        id: "thread-artifacts",
        title: gt`Artifacts`,
        icon: "doc.text",
        onPress: () => {
          navigation.navigate("ThreadArtifacts", {
            environmentId: EnvironmentId.make(galleryEnvironmentId),
            threadId: ThreadId.make(galleryThreadId),
          });
        },
      },
      {
        id: "media-links-docs",
        title: gt`Media, links & docs`,
        icon: "photo",
        onPress: () => {
          navigation.navigate("ThreadMediaGallery", {
            environmentId: galleryEnvironmentId,
            threadId: galleryThreadId,
          });
        },
      },
      {
        id: "thread-usage",
        title: gt({ context: "menu item for per-thread token usage" })`Usage`,
        icon: "chart.bar.xaxis",
        onPress: () => {
          navigation.navigate("ThreadUsage", {
            environmentId: EnvironmentId.make(galleryEnvironmentId),
            threadId: ThreadId.make(galleryThreadId),
          });
        },
      },
    );
  }
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const collapseWorkspaceControls = props.threadMenu != null || props.machineSwitch != null;
  const actions: AppBarAction[] = [];
  if (props.machineSwitch) {
    actions.push({
      id: "machine-switch",
      accessibilityLabel:
        props.machineSwitch.accessibilityLabel ??
        gt`Running on ${{ machine: props.machineSwitch.label }}. View performance and switch machine`,
      label: props.machineSwitch.label,
      icon: ENVIRONMENT_MACHINE_SYMBOLS[props.machineSwitch.machineKind],
      statusDotColor: props.machineSwitch.statusDotColor,
      selected: props.machineSwitch.selected,
      trailingIcon: props.machineSwitch.trailingIcon,
      updateBadge: props.machineSwitch.updateBadge,
      updateInProgress: props.machineSwitch.updateInProgress,
      separateBackground: true,
      onPress: props.machineSwitch.onPress,
    });
  }
  if (props.isTemporaryChat && props.onDeleteTemporaryChat) {
    actions.push({
      id: "delete-temporary-chat",
      accessibilityLabel: gt`Delete temporary chat`,
      icon: "trash",
      separateBackground: true,
      onPress: props.onDeleteTemporaryChat,
    });
  }
  if (props.hasThreadCwd) {
    actions.push({
      accessibilityLabel: filesVisible ? gt`Close files` : gt`Open files`,
      icon: "folder",
      selected: filesVisible,
      disabled: !props.gitControls.canOpenFiles,
      separateBackground: false,
      ...(collapseWorkspaceControls ? { wideOnly: true } : {}),
      onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
    });
  }
  if (props.cwd && headerConfig?.hasDevinEditor) {
    actions.push({
      accessibilityLabel: gt`Open in ${{ editor: "Devin" }}`,
      icon: "desktopcomputer",
      subtitle: headerConfig.environmentLabel,
      overflowOnly: true,
      disabled: !canOperate,
      onPress: async () => {
        if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
          return;
        const result = await openInEditor({
          environmentId,
          input: { cwd: props.cwd, editor: "devin" },
        });
        if (AsyncResult.isFailure(result)) {
          Dialog.alert(gt`Open in ${{ editor: "Devin" }}`, atomCommandFailureMessage(result, m));
        }
      },
    });
  }
  const hideTemporaryGitAndTerminalMenus =
    props.isTemporaryChat === true &&
    props.gitControls.currentBranch === null &&
    !props.gitControls.tracksRepositories;
  const visibleGitMenu = hideTemporaryGitAndTerminalMenus ? null : gitMenu;
  const visibleTerminalMenu = hideTemporaryGitAndTerminalMenus ? null : terminalMenu;
  const mergedGitMenu =
    visibleGitMenu && props.activityMenu
      ? { ...visibleGitMenu, items: [...props.activityMenu.items, ...visibleGitMenu.items] }
      : (visibleGitMenu ?? props.activityMenu ?? null);
  const menus = [
    mergedGitMenu && collapseWorkspaceControls
      ? { ...mergedGitMenu, wideOnly: true }
      : mergedGitMenu,
    visibleTerminalMenu && collapseWorkspaceControls
      ? { ...visibleTerminalMenu, wideOnly: true }
      : visibleTerminalMenu,
    props.threadMenu ?? null,
  ].filter((menu): menu is AppBarMenu => menu != null);

  const bar = (
    <AppBar
      title={props.title}
      titleMenu={{ items: titleMenu, paneWidth: panes.contentPaneWidth }}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      onBackToList={goBack}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt`Return to chat`,
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={actions}
      menus={menus}
      hideBottomBorder
    />
  );
  if (!thread || !customFor || customFor !== snoozeKey) return bar;
  return (
    <>
      {bar}
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 1 }}>
        <CustomSnoozeSheet
          onClose={() => setCustomFor(null)}
          onSnooze={(until) => void triage.snoozeThread(thread, until)}
        />
      </View>
    </>
  );
}
