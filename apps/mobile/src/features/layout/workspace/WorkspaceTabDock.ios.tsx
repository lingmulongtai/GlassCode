import { selectedNavigationTab, visibleNavigationTabs } from "./navigation-tab-order";
import { requireNativeView } from "expo";
import { use } from "react";
import { useGT, useMessages } from "gt-react-native";
import { View, useWindowDimensions, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { useRegisterFloatingOverlayChrome } from "../../../lib/floatingOverlayChrome";
import { nativeSidebarColumnWidth } from "../../../lib/layout";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import {
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useHiddenNavigationTabs,
} from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useFloatingWorkspaceTabs, useSidebarWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { useWorkspaceCompose } from "./useWorkspaceCompose";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";

const NativeSidebarTabBar = requireNativeView<
  ViewProps & {
    tabs: readonly string[];
    selectedTab: string;
    tabLabels: Readonly<Record<string, string>>;
    selectedColor: string;
    appearance: string;
    showsCompose: boolean;
    composeLabel: string;
    compact?: boolean;
    onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
    onCompose: () => void;
  }
>("T3NativeControls", "SidebarTabBar");

/**
 * The workspace tab bar wherever it's drawn. A sidebar column hosts it so it slides with the
 * column. A page uses that same width, or the whole window when the split is collapsed.
 */
export function WorkspaceTabDock(props: { readonly placement: "column" | "window" }) {
  const workspace = useWorkspaceTabs()!;
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const tabs = [...visibleNavigationTabs(order, hidden), "settings" as const];
  const selectTab = useSelectWorkspaceTab();
  const gt = useGT();
  const m = useMessages();
  const tabLabels = Object.fromEntries(
    tabs.map((tab) => [tab, tab === "settings" ? gt`Settings` : m(WORKSPACE_TAB_LABELS[tab])]),
  );
  const { colors, colorScheme } = useControlTheme();
  const compose = useWorkspaceCompose();
  // Floating tabs carry compose beside them, and keep its room when it's gone so the tabs hold still.
  const compact = useFloatingWorkspaceTabs();
  // A split view keeps compose in its sidebar, beside the tabs, and never in the detail column.
  const sidebarPicker = useSidebarWorkspaceTabs() === "picker";
  const sidebarCompose = sidebarPicker || (deviceType === "pad" && layout.usesSplitView);
  const onCompose = compact || sidebarCompose ? compose?.onPress : undefined;
  const showsCompose = onCompose !== undefined;
  // UITabBar (~56pt above bottom safe area) plus optional 56pt floating compose button 16pt above it.
  const tabBarBottom = Math.max(insets.bottom, 0) + 56;
  const composeTop = tabBarBottom + 16 + 56;
  const isLeftSidebarDock = props.placement === "column" || layout.usesSplitView;
  useRegisterFloatingOverlayChrome(
    tabActive,
    isLeftSidebarDock
      ? {
          bottomHeight: 0,
          bottomLeftHeight: showsCompose ? composeTop : tabBarBottom,
        }
      : {
          bottomHeight: tabBarBottom,
          bottomRightHeight: showsCompose ? composeTop : tabBarBottom,
        },
  );
  const width =
    props.placement === "column"
      ? undefined
      : layout.usesSplitView
        ? nativeSidebarColumnWidth(layout)
        : windowWidth;
  // UIKit loses accessible names when updating nil-titled items in place.
  const tabBarKey = tabs.map((tab) => `${tab}=${tabLabels[tab]}`).join(":");
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        height: 204,
        ...(width === undefined ? { right: 0 } : { width }),
      }}
    >
      <NativeSidebarTabBar
        key={tabBarKey}
        tabs={tabs}
        selectedTab={selectedNavigationTab(
          order,
          workspace.state.selectedTab,
          workspace.settingsOpen,
          hidden,
        )}
        tabLabels={tabLabels}
        selectedColor={colors["--color-primary"]}
        appearance={colorScheme}
        showsCompose={showsCompose}
        composeLabel={compose?.label ?? ""}
        compact={compact}
        onCompose={() => onCompose?.()}
        onSelectionChange={({ nativeEvent }) => {
          const tab = tabs.find((candidate) => candidate === nativeEvent.tab);
          if (tab) selectTab(tab);
        }}
        // Keep the full-width tab bar stable while the floating compose button sits above it.
        style={{
          position: "absolute",
          bottom: 0,
          left: compact ? 8 : 0,
          maxWidth: layout.variant === "medium" && !sidebarCompose ? 280 : undefined,
          right: compact ? 8 : 0,
          height: 204,
        }}
      />
    </View>
  );
}
