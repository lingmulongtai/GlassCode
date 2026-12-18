import type { EnvironmentMachineKind } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { AppBar } from "../../components/ui/AppBar";
import type {
  AppBarAction,
  AppBarMenu,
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

export function ThreadHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly gitControls: ThreadGitControlsProps;
  readonly machineSwitch?: {
    readonly label: string;
    readonly machineKind: EnvironmentMachineKind;
    readonly statusDotColor?: string | undefined;
    readonly selected?: boolean;
    readonly trailingIcon?: AppSymbolName | null | undefined;
    readonly accessibilityLabel?: string;
    readonly onPress: (anchor?: HeaderActionAnchorRect) => void;
  } | null;
  readonly threadMenu?: AppBarMenu | null;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane, startNewTask } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const collapseWorkspaceControls = props.threadMenu != null;
  const actions: AppBarAction[] = [
    ...(props.machineSwitch
      ? [
          {
            accessibilityLabel:
              props.machineSwitch.accessibilityLabel ??
              gt("Running on {machine}. View performance and switch machine", {
                machine: props.machineSwitch.label,
              }),
            label: props.machineSwitch.label,
            icon: ENVIRONMENT_MACHINE_SYMBOLS[props.machineSwitch.machineKind],
            statusDotColor: props.machineSwitch.statusDotColor,
            selected: props.machineSwitch.selected,
            trailingIcon: props.machineSwitch.trailingIcon,
            separateBackground: true,
            onPress: props.machineSwitch.onPress,
          } satisfies AppBarAction,
        ]
      : []),
    ...(props.hasThreadCwd
      ? [
          {
            accessibilityLabel: filesVisible ? gt("Close files") : gt("Open files"),
            icon: "folder",
            selected: filesVisible,
            disabled: !props.gitControls.canOpenFiles,
            separateBackground: false,
            ...(collapseWorkspaceControls ? { wideOnly: true } : {}),
            onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
          } satisfies AppBarAction,
        ]
      : []),
  ];
  const menus = [
    gitMenu && collapseWorkspaceControls ? { ...gitMenu, wideOnly: true } : gitMenu,
    terminalMenu && collapseWorkspaceControls ? { ...terminalMenu, wideOnly: true } : terminalMenu,
    props.threadMenu ?? null,
  ].filter((menu): menu is AppBarMenu => menu !== null);

  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      onBackToList={goBack}
      onCompose={props.draft ? undefined : startNewTask}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt("Return to chat"),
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
}
