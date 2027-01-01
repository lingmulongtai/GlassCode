import { useRoute } from "@react-navigation/native";
import { use, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AppBarProps } from "../../../components/ui/AppBar.types";
import { AppBar } from "../../../components/ui/AppBar";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
  useHasHostedGlassHeaderOverlay,
} from "../../../components/ui/GlassHeaderOverlayContext";
import { usePaneRole } from "../../../components/ui/Pane";
import { RoutedFormSheetContext } from "../../../components/ui/RoutedFormSheetContext";
import { ScreenContent as SettingsScreenContent } from "../../../components/ui/ScreenContent";
import { SheetGlassRoot } from "../../../components/ui/SheetGlassRoot";
import { useAdaptiveWorkspaceLayout } from "../../layout/adaptive-workspace-context";
import { useWorkspaceTabControls } from "../../layout/workspace/WorkspaceTabsContext";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { useCompactWorkspaceTabs } from "../../layout/workspace/useSystemWorkspaceTabBar";
import { useSettingsPageBack } from "../useSettingsPageBack";
import {
  ScreenScrollViewBottomInset,
  ScreenScrollViewMaxWidth,
  ScreenScrollViewSurface,
} from "../../../components/ui/ScreenScrollView";

export { SettingsScreenContent };

export function SettingsScreen(
  props: Pick<
    AppBarProps,
    | "title"
    | "titleContent"
    | "subtitle"
    | "actions"
    | "refresh"
    | "trailing"
    | "search"
    | "menus"
    | "guardBack"
    | "confirm"
  > & {
    readonly children: ReactNode;
    readonly workspaceRoot?: boolean;
    readonly avoidsKeyboard?: boolean;
  },
) {
  const route = useRoute();
  const { layout } = useAdaptiveWorkspaceLayout();
  const inSidebar = usePaneRole() === "sidebar";
  const workspace = useWorkspaceTabControls();
  const deviceType = useDeviceType();
  const compactTabs = useCompactWorkspaceTabs();
  const back = useSettingsPageBack();
  const insets = useSafeAreaInsets();
  const inFormSheet = use(RoutedFormSheetContext);
  const hostedOverlay = useHasHostedGlassHeaderOverlay();
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const [measuredAppBarHeight, setMeasuredAppBarHeight] = useState(0);
  const cover = deviceType === "duo-folded";
  // Opened as a workspace tab, the Settings list has nothing to go back to.
  const workspaceRoot = props.workspaceRoot || (workspace !== null && route.name === "Settings");

  const surfaceClassName =
    Platform.OS === "android" || Platform.OS === "ios"
      ? "bg-transparent"
      : workspaceRoot || cover
        ? "bg-screen"
        : "bg-sheet";

  const appBar = (
    <AppBar
      title={props.title}
      titleContent={props.titleContent}
      subtitle={props.subtitle}
      actions={props.actions}
      refresh={props.refresh}
      search={props.search}
      trailing={props.trailing}
      menus={props.menus}
      confirm={props.confirm}
      onBack={workspaceRoot ? undefined : back}
      guardBack={props.guardBack}
      hideBottomBorder
    />
  );

  const detailMaxWidth =
    (Platform.OS === "android" || Platform.OS === "ios") &&
    layout.usesSplitView &&
    !inSidebar &&
    !props.workspaceRoot
      ? 760
      : null;

  const appBarInset =
    measuredAppBarHeight > 0 ? measuredAppBarHeight : Math.max(insets.top, 12) + 84;

  const body = (
    <ScreenScrollViewBottomInset value={deviceType === "pad" || compactTabs ? 80 : 0}>
      <ScreenScrollViewMaxWidth value={detailMaxWidth}>
        <ScreenScrollViewSurface value={surfaceClassName}>
          <SettingsScreenContent avoidsKeyboard={props.avoidsKeyboard ?? Boolean(props.search)}>
            {props.children}
          </SettingsScreenContent>
        </ScreenScrollViewSurface>
      </ScreenScrollViewMaxWidth>
    </ScreenScrollViewBottomInset>
  );

  if (Platform.OS === "android" && !hostedOverlay) {
    if (inFormSheet) {
      return (
        <SheetGlassRoot>
          {appBar}
          {body}
        </SheetGlassRoot>
      );
    }
    const headerInset = measuredHeaderHeight > 0 ? measuredHeaderHeight : appBarInset;
    const overlayContent = (
      <>
        {body}
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 }}
          onLayout={(event) => {
            const next = Math.round(event.nativeEvent.layout.height);
            if (next > 0 && next !== measuredHeaderHeight) setMeasuredHeaderHeight(next);
          }}
        >
          <View
            pointerEvents="box-none"
            onLayout={(event) => {
              const next = Math.round(event.nativeEvent.layout.height);
              if (next > 0 && next !== measuredAppBarHeight) setMeasuredAppBarHeight(next);
            }}
          >
            {appBar}
          </View>
        </View>
      </>
    );
    return (
      <GlassHeaderOverlayHostedContext value={true}>
        <GlassHeaderTopInsetContext value={headerInset}>
          <View collapsable={false} className="flex-1 bg-transparent">
            {overlayContent}
          </View>
        </GlassHeaderTopInsetContext>
      </GlassHeaderOverlayHostedContext>
    );
  }

  return (
    <View collapsable={false} className={`flex-1 ${surfaceClassName}`}>
      {appBar}
      {body}
    </View>
  );
}
