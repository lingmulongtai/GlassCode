import { useGT } from "gt-react-native";
import { useEffect, useMemo, useState } from "react";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import type { WorkspacePaneLayout } from "../../lib/layout";
import { resolveInspectorResizeBounds } from "./tablet-pane-sizing";
import { WORKSPACE_PANE_SPRING, WORKSPACE_PANE_TIMING } from "./workspace-pane-animation";
import { WorkspacePaneDivider } from "./workspace-pane-divider";
import { InspectorPanes } from "./inspector-host";
import type { InspectorContent } from "./inspector-panes";

/** Pass layout props to avoid an import cycle with AdaptiveWorkspaceLayout. */
export function WorkspaceInspectorPane(props: {
  readonly renderedInspectorWidth: SharedValue<number>;
  readonly availableWidth: number;
  readonly active?: boolean;
  readonly onClose: () => void;
  readonly onClosed?: () => void;
  readonly onResizeActiveChange?: (active: boolean) => void;
  readonly panes: WorkspacePaneLayout;
  readonly content: InspectorContent | undefined;
  readonly setAuxiliaryPaneWidth: (width: number) => void;
  readonly onResetAuxiliaryPaneWidth?: () => void;
}) {
  const gt = useGT();
  const { panes, setAuxiliaryPaneWidth, renderedInspectorWidth } = props;
  const inspectorWidth = panes.auxiliaryPaneWidth;
  const inspectorSupported = props.content !== undefined && inspectorWidth !== null;
  const inspectorVisible =
    inspectorSupported && panes.auxiliaryPaneVisible && (props.active ?? true);
  const [resizing, setResizing] = useState(false);

  const bounds = useMemo(
    () => resolveInspectorResizeBounds({ availableWidth: props.availableWidth }),
    [props.availableWidth],
  );
  const inspectorProgress = useSharedValue(inspectorVisible ? 1 : 0);
  const animationSpeed = useAppAnimationSpeed();

  const onClosed = props.onClosed;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the Reanimated inspector progress and width shared values when visibility or width changes
  useEffect(() => {
    inspectorProgress.set(
      withTiming(
        inspectorVisible ? 1 : 0,
        {
          ...WORKSPACE_PANE_TIMING,
          duration: scaleAnimationDuration(WORKSPACE_PANE_TIMING.duration, animationSpeed),
        },
        (finished) => {
          if (finished === true && !inspectorVisible && onClosed !== undefined) {
            runOnJS(onClosed)();
          }
        },
      ),
    );
    if (resizing) return;
    const targetWidth = inspectorVisible ? (inspectorWidth ?? 0) : 0;
    renderedInspectorWidth.set(
      withSpring(targetWidth, scaleSpringConfig(WORKSPACE_PANE_SPRING, animationSpeed)),
    );
  }, [
    animationSpeed,
    inspectorProgress,
    inspectorVisible,
    inspectorWidth,
    onClosed,
    renderedInspectorWidth,
    resizing,
  ]);

  const inspectorStyle = useAnimatedStyle(
    () => ({
      opacity: inspectorProgress.value,
      transform: [{ translateX: (1 - inspectorProgress.value) * 24 }],
      width: renderedInspectorWidth.value,
    }),
    [],
  );

  // Track renderedInspectorWidth 1:1 on the UI thread down to minWidth, clipping cleanly during collapse preview.
  const inspectorContentAnimatedStyle = useAnimatedStyle(
    () => ({
      width: Math.max(bounds.minWidth, renderedInspectorWidth.value),
    }),
    [bounds.minWidth],
  );

  const handleDragActiveChange = (active: boolean) => {
    setResizing(active);
    props.onResizeActiveChange?.(active);
  };

  return (
    <>
      {inspectorVisible ? (
        <WorkspacePaneDivider
          testID="workspace-inspector-divider"
          accessibilityLabel={gt`Resize detail pane`}
          currentWidth={inspectorWidth ?? bounds.defaultWidth}
          renderedWidth={renderedInspectorWidth}
          bounds={bounds}
          resizeDirection={-1}
          collapsible
          onDragActiveChange={handleDragActiveChange}
          onCommitWidth={setAuxiliaryPaneWidth}
          onResetWidth={props.onResetAuxiliaryPaneWidth}
          onCollapse={props.onClose}
        />
      ) : null}
      {inspectorSupported ? (
        <Animated.View
          className="shrink-0 overflow-hidden"
          accessibilityElementsHidden={!inspectorVisible}
          collapsable={false}
          importantForAccessibility={inspectorVisible ? "auto" : "no-hide-descendants"}
          pointerEvents={inspectorVisible ? "auto" : "none"}
          style={inspectorStyle}
        >
          <Animated.View className="flex-1" style={inspectorContentAnimatedStyle}>
            <InspectorPanes content={props.content} onClose={props.onClose} />
          </Animated.View>
        </Animated.View>
      ) : null}
    </>
  );
}
