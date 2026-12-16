import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View, type AccessibilityActionEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAppForeground, useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { deviceEnvironment } from "../../state/device";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { DeviceFloatPipControls, DeviceFloatStashTab } from "./DeviceFloatPipControls";
import type { DeviceStreamRef, DeviceStreamStateSnapshot } from "./DeviceStreamWebView";
import {
  DeviceViewerBottomBar,
  DeviceViewerTopBar,
  OpenDeviceStream,
  useDeviceViewerMenuItems,
} from "./DeviceViewerChrome";
import {
  clampFloatSize,
  computeAspectChangeWidth,
  computeContainRect,
  computeCornerPosition,
  computeFloatBounds,
  computeFloatSizeLimits,
  computeFullVideoRect,
  computeStashTabTop,
  cornerSide,
  DEFAULT_DEVICE_ASPECT,
  normalizeDeviceAspect,
  type FloatCorner,
  type StashSide,
} from "./deviceFloatLayout";
import {
  deviceFloatStore,
  deviceFloatThreadKey,
  deviceSessionSignature,
  useDeviceFloatMode,
  useIsEmbeddedDevicePreviewActive,
} from "./deviceFloatState";
import { selectedThreadDevicePreview, threadDevicePreviews } from "./threadDevicePreviews";
import { useDeviceFloatMotion } from "./useDeviceFloatMotion";

const PIP_BORDER_COLOR = "rgba(255, 255, 255, 0.18)";
const PIP_CONTROLS_AUTO_HIDE_MS = 3_000;

export interface ThreadDeviceFloatProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly keyboardOffset?: number;
  readonly leftInset?: number;
  readonly rightInset?: number;
}

export function ThreadDeviceFloat(props: ThreadDeviceFloatProps) {
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const reduceMotion = useReduceMotionEnabled();
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));

  const threadKey = deviceFloatThreadKey(props.environmentId, props.threadId);
  const mode = useDeviceFloatMode(props.environmentId, props.threadId);
  const embeddedActive = useIsEmbeddedDevicePreviewActive(props.environmentId, props.threadId);

  const preferences = useAtomValue(mobilePreferencesAtom);
  const savedFloat = AsyncResult.isSuccess(preferences) ? preferences.value.deviceFloat : undefined;
  const persistPreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });

  const state = useEnvironmentQuery(
    deviceEnvironment.state({ environmentId: props.environmentId, input: {} }),
  );
  const previews = threadDevicePreviews(state.data, props.threadId);
  const sessionSignatures = previews.map(deviceSessionSignature);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles open device sessions against the per-process close memory store
  useEffect(() => {
    if (state.data === null) return;
    deviceFloatStore.syncSessions(
      threadKey,
      threadDevicePreviews(state.data, props.threadId).map(deviceSessionSignature),
    );
  }, [state.data, props.threadId, threadKey]);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const preview = selectedThreadDevicePreview(previews, selectedKey);
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [inputConnected, setInputConnected] = useState(false);
  const [streamState, setStreamState] = useState<DeviceStreamStateSnapshot>({
    status: "connecting",
    hasShownFrame: false,
    error: null,
  });
  const [controlsVisible, setControlsVisible] = useState(false);
  const [aspect, setAspect] = useState(DEFAULT_DEVICE_ASPECT);
  const [corner, setCorner] = useState<FloatCorner>(savedFloat?.corner ?? "top-right");
  const [preferredWidth, setPreferredWidth] = useState<number | null>(savedFloat?.width ?? null);
  const [stashSide, setStashSide] = useState<StashSide>(
    cornerSide(savedFloat?.corner ?? "top-right"),
  );
  const [stashTop, setStashTop] = useState<number | null>(null);
  const [hydratedPref, setHydratedPref] = useState(savedFloat !== undefined);

  if (!hydratedPref && savedFloat !== undefined) {
    setHydratedPref(true);
    setCorner(savedFloat.corner);
    setPreferredWidth(savedFloat.width);
    setStashSide(cornerSide(savedFloat.corner));
  }

  // Keep the window mounted briefly while shrinking/fading into the closed state.
  const [retainedVisible, setRetainedVisible] = useState(mode === "pip" || mode === "full");
  if ((mode === "pip" || mode === "full") && !retainedVisible) setRetainedVisible(true);
  if (mode === "stashed" && retainedVisible) setRetainedVisible(false);

  const streamRef = useRef<DeviceStreamRef>(null);
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the controls auto-hide timeout on unmount
  useLayoutEffect(
    () => () => {
      if (hideControlsTimer.current !== null) clearTimeout(hideControlsTimer.current);
    },
    [],
  );

  const leftInset = Math.max(safeInsets.left, props.leftInset ?? 0);
  const rightInset = Math.max(safeInsets.right, props.rightInset ?? 0);
  const topInset = Math.max(safeInsets.top, props.topInset);
  const keyboardOffset = props.keyboardOffset ?? safeInsets.bottom;
  const bottomInset =
    keyboardHeight > 0
      ? Math.max(0, props.bottomInset - keyboardOffset) + keyboardHeight
      : Math.max(safeInsets.bottom, props.bottomInset);

  const bounds = computeFloatBounds({
    screenWidth,
    screenHeight,
    topInset,
    bottomInset,
    leftInset,
    rightInset,
  });
  const limits = computeFloatSizeLimits(screenWidth, bounds, aspect);
  const pipSize = clampFloatSize(preferredWidth ?? limits.defaultWidth, aspect, limits);
  const restingCornerPos = computeCornerPosition(corner, pipSize, bounds);
  const fullVideoRect = computeFullVideoRect({
    screenWidth,
    screenHeight,
    topInset: safeInsets.top,
    bottomInset: safeInsets.bottom,
    leftInset: safeInsets.left,
    rightInset: safeInsets.right,
  });
  const containRect = computeContainRect(
    { width: fullVideoRect.width, height: fullVideoRect.height },
    aspect,
  );

  const clearAutoHide = () => {
    if (hideControlsTimer.current !== null) {
      clearTimeout(hideControlsTimer.current);
      hideControlsTimer.current = null;
    }
  };
  const hideControls = () => {
    clearAutoHide();
    setControlsVisible(false);
  };
  const scheduleAutoHide = () => {
    clearAutoHide();
    hideControlsTimer.current = setTimeout(() => {
      hideControlsTimer.current = null;
      setControlsVisible(false);
    }, PIP_CONTROLS_AUTO_HIDE_MS);
  };
  const saveFloatPreference = (nextCorner: FloatCorner, nextWidth: number) => {
    void persistPreferences({
      deviceFloat: { corner: nextCorner, width: Math.round(nextWidth) },
    });
  };

  const commitStash = (side: StashSide, currentY: number, currentH: number) => {
    hideControls();
    void Haptics.selectionAsync();
    setStashSide(side);
    setStashTop(computeStashTabTop(currentY, currentH, bounds));
    deviceFloatStore.dispatch(threadKey, { type: "stash" }, sessionSignatures);
  };

  const motion = useDeviceFloatMotion({
    mode,
    retainedVisible,
    pipSize,
    restingCornerPos,
    fullVideoRect,
    containRect,
    bounds,
    limits,
    aspect,
    screenWidth,
    reduceMotion,
    onMarkInteracting: (active) => {
      if (active) clearAutoHide();
    },
    onCommitCornerAndSize: (nextCorner, nextWidth) => {
      setCorner(nextCorner);
      setPreferredWidth(nextWidth);
      setStashSide(cornerSide(nextCorner));
      saveFloatPreference(nextCorner, nextWidth);
    },
    onCommitStash: commitStash,
    onToggleControls: () => {
      if (controlsVisible) hideControls();
      else {
        setControlsVisible(true);
        scheduleAutoHide();
      }
    },
    onDoubleTapSize: () => {
      hideControls();
      const nextWidth =
        Math.abs(pipSize.width - limits.maxWidth) < 12 ? limits.defaultWidth : limits.maxWidth;
      setPreferredWidth(nextWidth);
      saveFloatPreference(corner, nextWidth);
    },
    onCloseFinished: () => setRetainedVisible(false),
  });

  const handleMaximize = () => {
    hideControls();
    void Haptics.selectionAsync();
    deviceFloatStore.dispatch(threadKey, { type: "maximize" }, sessionSignatures);
  };
  const handleMinimizeToPip = () => {
    hideControls();
    deviceFloatStore.dispatch(threadKey, { type: "minimize_to_pip" }, sessionSignatures);
  };
  const handleClose = () => {
    hideControls();
    deviceFloatStore.dispatch(threadKey, { type: "close" }, sessionSignatures);
  };
  const handleNextDevice = () => {
    if (previews.length <= 1 || !preview) return;
    scheduleAutoHide();
    const next =
      previews[(previews.findIndex((entry) => entry.key === preview.key) + 1) % previews.length];
    if (next) setSelectedKey(next.key);
  };
  const handleScreen = (nextScreen: { readonly width: number; readonly height: number }) => {
    const nextAspect = normalizeDeviceAspect(nextScreen.width, nextScreen.height);
    if (Math.abs(nextAspect - aspect) < 0.005) return;
    const nextLimits = computeFloatSizeLimits(screenWidth, bounds, nextAspect);
    setAspect(nextAspect);
    setPreferredWidth(computeAspectChangeWidth(pipSize.width, aspect, nextAspect, nextLimits));
  };
  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    switch (event.nativeEvent.actionName) {
      case "activate":
      case "maximize":
        handleMaximize();
        break;
      case "minimize":
        commitStash(cornerSide(corner), restingCornerPos.y, pipSize.height);
        break;
      case "close":
        handleClose();
        break;
      case "larger": {
        const nextWidth = Math.min(limits.maxWidth, pipSize.width + 36);
        setPreferredWidth(nextWidth);
        saveFloatPreference(corner, nextWidth);
        break;
      }
      case "smaller": {
        const nextWidth = Math.max(limits.minWidth, pipSize.width - 36);
        setPreferredWidth(nextWidth);
        saveFloatPreference(corner, nextWidth);
        break;
      }
    }
  };

  useHardwareBack(focused && !embeddedActive && mode === "full", () => {
    handleMinimizeToPip();
    return true;
  });

  const menuItems = useDeviceViewerMenuItems({
    environmentId: props.environmentId,
    stateData: state.data,
    previews,
    preview,
    inputConnected,
    streamRef,
    onSelectKey: setSelectedKey,
    onReloadStream: () => {
      setInputConnected(false);
      setStreamState({ status: "connecting", hasShownFrame: false, error: null });
      setStreamAttempt((attempt) => attempt + 1);
    },
    includeHardwareKeysInMenu: false,
  });

  if (!focused || embeddedActive || !preview) return null;

  const showWindow = mode === "pip" || mode === "full" || retainedVisible;
  const shouldMountStream = foreground && (mode === "pip" || mode === "full");
  const isFull = mode === "full";
  const resolvedStashTop = computeStashTabTop(
    stashTop ?? restingCornerPos.y,
    pipSize.height,
    bounds,
  );

  return (
    <OverlayPortal>
      <View pointerEvents={isFull ? "auto" : "box-none"} style={StyleSheet.absoluteFill}>
        <Animated.View
          pointerEvents={isFull ? "auto" : "none"}
          accessibilityElementsHidden={!isFull}
          importantForAccessibility={isFull ? "auto" : "no-hide-descendants"}
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: themeVariables["--color-sheet-solid"] },
            motion.backdropStyle,
          ]}
        >
          <DeviceViewerTopBar
            title={preview.name}
            topInset={safeInsets.top}
            menuItems={menuItems}
            onClose={handleClose}
            onMinimizeToPip={handleMinimizeToPip}
          />
          <View className="flex-1" pointerEvents="none" />
          <DeviceViewerBottomBar
            platform={preview.session.platform}
            bottomInset={safeInsets.bottom}
            inputConnected={inputConnected}
            onBack={() => streamRef.current?.back()}
            onHome={() => streamRef.current?.home()}
            onAppSwitcher={() => streamRef.current?.appSwitcher()}
            onRotate={() => streamRef.current?.rotate()}
          />
        </Animated.View>

        {showWindow ? (
          <GestureDetector gesture={motion.gestures.dragPinch}>
            <Animated.View
              accessible={mode === "pip"}
              accessibilityLabel={
                mode === "pip" ? gt("{device}, small window", { device: preview.name }) : undefined
              }
              accessibilityActions={
                mode === "pip"
                  ? [
                      { name: "maximize", label: gt("Show device full screen") },
                      { name: "minimize", label: gt("Minimize to edge") },
                      { name: "close", label: gt("Close small window") },
                      { name: "larger", label: gt("Make small window larger") },
                      { name: "smaller", label: gt("Make small window smaller") },
                    ]
                  : undefined
              }
              onAccessibilityAction={mode === "pip" ? handleAccessibilityAction : undefined}
              pointerEvents={mode === "closed" ? "none" : "auto"}
              style={[
                {
                  position: "absolute",
                  overflow: "hidden",
                  backgroundColor: themeVariables["--color-sheet-solid"],
                  borderColor: PIP_BORDER_COLOR,
                  shadowColor: "#000000",
                  shadowOffset: { width: 0, height: 6 },
                  shadowOpacity: 0.4,
                  shadowRadius: 14,
                  elevation: 10,
                },
                motion.frameStyle,
              ]}
            >
              <Animated.View
                pointerEvents={isFull ? "auto" : "none"}
                style={[
                  {
                    position: "absolute",
                    left: 0,
                    top: 0,
                    width: fullVideoRect.width,
                    height: fullVideoRect.height,
                  },
                  motion.webViewTransformStyle,
                ]}
              >
                {shouldMountStream ? (
                  <OpenDeviceStream
                    key={`${preview.key}:${streamAttempt}`}
                    environmentId={props.environmentId}
                    preview={preview}
                    streamRef={streamRef}
                    interactive={isFull}
                    hideOverlay={!isFull}
                    onInputConnected={async (connected) => setInputConnected(connected)}
                    onScreen={handleScreen}
                    onStreamStateChange={setStreamState}
                  />
                ) : null}
              </Animated.View>

              {mode === "pip" ? (
                <>
                  <GestureDetector gesture={motion.gestures.tap}>
                    <View style={StyleSheet.absoluteFill} />
                  </GestureDetector>
                  <DeviceFloatPipControls
                    visible={controlsVisible}
                    reduceMotion={reduceMotion}
                    windowWidth={pipSize.width}
                    side={cornerSide(corner)}
                    deviceCount={previews.length}
                    streamState={streamState}
                    onClose={handleClose}
                    onMaximize={handleMaximize}
                    onStash={() =>
                      commitStash(cornerSide(corner), restingCornerPos.y, pipSize.height)
                    }
                    onNextDevice={handleNextDevice}
                    onRetry={() => streamRef.current?.retry()}
                  />
                </>
              ) : null}
            </Animated.View>
          </GestureDetector>
        ) : null}

        {mode === "stashed" ? (
          <DeviceFloatStashTab
            side={stashSide}
            top={resolvedStashTop}
            deviceName={preview.name}
            onUnstash={() =>
              deviceFloatStore.dispatch(threadKey, { type: "unstash" }, sessionSignatures)
            }
          />
        ) : null}
      </View>
    </OverlayPortal>
  );
}
