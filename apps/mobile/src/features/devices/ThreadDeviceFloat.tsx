import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  StyleSheet,
  useWindowDimensions,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAppForeground, useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { useFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";
import type { DeviceFloatPreference } from "../../persistence/mobile-preferences";
import { deviceEnvironment } from "../../state/device";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { DeviceFloatPipControls, DeviceFloatStashTab } from "./DeviceFloatPipControls";
import { DeviceMockupFrame } from "./DeviceMockupFrame";
import type { DeviceStreamRef, DeviceStreamStateSnapshot } from "./DeviceStreamWebView";
import {
  DeviceViewerBottomBar,
  DeviceViewerTopBar,
  OpenDeviceStream,
  useDeviceFramePreference,
  useDeviceViewerMenuItems,
} from "./DeviceViewerChrome";
import {
  clampFloatSize,
  computeContainRect,
  computeCornerPosition,
  computeFloatBounds,
  computeFloatSizeLimits,
  computeFullVideoRect,
  computeNextPresetScale,
  computeStashTabTop,
  cornerSide,
  DEFAULT_DEVICE_ASPECT,
  normalizeDeviceAspect,
  resolveFloatWidth,
  resolveResizeHandleCorner,
  scaleFromWidth,
  type FloatCorner,
  type FloatSize,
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
  const windowDims = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const floatingChrome = useFloatingOverlayChrome();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));

  const threadKey = deviceFloatThreadKey(props.environmentId, props.threadId);
  const mode = useDeviceFloatMode(props.environmentId, props.threadId);
  const embeddedActive = useIsEmbeddedDevicePreviewActive(props.environmentId, props.threadId);

  const preferences = useAtomValue(mobilePreferencesAtom);
  const savedFloat = AsyncResult.isSuccess(preferences) ? preferences.value.deviceFloat : undefined;
  const persistPreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const deviceFrame = useDeviceFramePreference();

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

  const [containerSize, setContainerSize] = useState<FloatSize | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const preview = selectedThreadDevicePreview(previews, selectedKey);
  const activePreviewKey = preview?.key ?? null;
  const [trackedPreviewKey, setTrackedPreviewKey] = useState<string | null>(activePreviewKey);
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
  const [portraitScale, setPortraitScale] = useState<number | null>(
    savedFloat?.portraitScale ?? null,
  );
  const [landscapeScale, setLandscapeScale] = useState<number | null>(
    savedFloat?.landscapeScale ?? null,
  );
  const [legacyWidth, setLegacyWidth] = useState<number | null>(savedFloat?.width ?? null);
  const [stashSide, setStashSide] = useState<StashSide>(
    cornerSide(savedFloat?.corner ?? "top-right"),
  );
  const [stashTop, setStashTop] = useState<number | null>(null);

  if (trackedPreviewKey !== activePreviewKey) {
    setTrackedPreviewKey(activePreviewKey);
    setInputConnected(false);
    setStreamState({ status: "connecting", hasShownFrame: false, error: null });
    setAspect(DEFAULT_DEVICE_ASPECT);
  }

  const hydratedPrefRef = useRef(savedFloat !== undefined);
  const userModifiedRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates saved PiP corner and scales once when async preferences load unless the user already interacted
  useEffect(() => {
    if (hydratedPrefRef.current || savedFloat === undefined) return;
    hydratedPrefRef.current = true;
    if (userModifiedRef.current) return;
    setCorner(savedFloat.corner);
    setPortraitScale(savedFloat.portraitScale ?? null);
    setLandscapeScale(savedFloat.landscapeScale ?? null);
    setLegacyWidth(savedFloat.width ?? null);
    setStashSide(cornerSide(savedFloat.corner));
  }, [savedFloat]);

  // Keep the window mounted briefly while shrinking/fading into closed or sliding out to stashed.
  const [retainedVisible, setRetainedVisible] = useState(mode === "pip" || mode === "full");
  if ((mode === "pip" || mode === "full") && !retainedVisible) setRetainedVisible(true);

  const streamRef = useRef<DeviceStreamRef>(null);
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the controls auto-hide timeout on unmount
  useLayoutEffect(
    () => () => {
      if (hideControlsTimer.current !== null) clearTimeout(hideControlsTimer.current);
    },
    [],
  );

  const screenWidth = containerSize?.width ?? windowDims.width;
  const screenHeight = containerSize?.height ?? windowDims.height;

  const leftInset = Math.max(safeInsets.left, props.leftInset ?? 0);
  const rightInset = Math.max(safeInsets.right, props.rightInset ?? 0);
  const topInset = Math.max(safeInsets.top, props.topInset, floatingChrome.topHeight);
  const keyboardOffset = props.keyboardOffset ?? safeInsets.bottom;
  const bottomInset =
    keyboardHeight > 0
      ? Math.max(
          Math.max(0, props.bottomInset - keyboardOffset) + keyboardHeight,
          floatingChrome.bottomHeight,
        )
      : Math.max(safeInsets.bottom, props.bottomInset, floatingChrome.bottomHeight);

  const bounds = computeFloatBounds({
    screenWidth,
    screenHeight,
    topInset,
    bottomInset,
    leftInset,
    rightInset,
  });
  const limits = computeFloatSizeLimits(bounds, aspect);
  const suppressedForTightBounds = mode === "pip" && limits.tooTightForPip;
  if (suppressedForTightBounds && controlsVisible) setControlsVisible(false);
  const desiredWidth = resolveFloatWidth(
    {
      ...(portraitScale !== null ? { portraitScale } : {}),
      ...(landscapeScale !== null ? { landscapeScale } : {}),
      ...(legacyWidth !== null ? { width: legacyWidth } : {}),
    },
    aspect,
    limits,
  );
  const pipSize = clampFloatSize(desiredWidth, aspect, limits);
  const restingCornerPos = computeCornerPosition(corner, pipSize, bounds);
  const handleCorner = resolveResizeHandleCorner(corner, pipSize.width, bounds);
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

  const persistCornerOnly = (nextCorner: FloatCorner) => {
    const patch: DeviceFloatPreference = {
      corner: nextCorner,
      ...(portraitScale !== null ? { portraitScale } : {}),
      ...(landscapeScale !== null ? { landscapeScale } : {}),
      ...(portraitScale === null && landscapeScale === null && legacyWidth !== null
        ? { width: legacyWidth }
        : {}),
    };
    void persistPreferences({ deviceFloat: patch });
  };

  const persistOrientationScale = (
    nextCorner: FloatCorner,
    nextScale: number,
    targetAspect: number,
  ) => {
    const clampedScale = Math.round(Math.max(0, Math.min(1, nextScale)) * 10_000) / 10_000;
    const nextPortrait = targetAspect < 1 ? clampedScale : portraitScale;
    const nextLandscape = targetAspect >= 1 ? clampedScale : landscapeScale;
    setPortraitScale(nextPortrait);
    setLandscapeScale(nextLandscape);
    setLegacyWidth(null);
    const patch: DeviceFloatPreference = {
      corner: nextCorner,
      ...(nextPortrait !== null ? { portraitScale: nextPortrait } : {}),
      ...(nextLandscape !== null ? { landscapeScale: nextLandscape } : {}),
    };
    void persistPreferences({ deviceFloat: patch });
  };

  const commitStash = (
    side: StashSide,
    nextCorner: FloatCorner,
    currentY: number,
    currentH: number,
  ) => {
    userModifiedRef.current = true;
    hideControls();
    void Haptics.selectionAsync();
    setCorner(nextCorner);
    setStashSide(side);
    setStashTop(computeStashTabTop(currentY, currentH, bounds));
    persistCornerOnly(nextCorner);
    deviceFloatStore.dispatch(threadKey, { type: "stash" }, sessionSignatures);
  };

  const motion = useDeviceFloatMotion({
    mode,
    retainedVisible,
    suppressed: suppressedForTightBounds,
    pipSize,
    restingCornerPos,
    corner,
    handleCorner,
    stashSide,
    fullVideoRect,
    containRect,
    bounds,
    limits,
    aspect,
    screenWidth,
    screenHeight,
    reduceMotion,
    controlsVisible,
    onMarkInteracting: (active) => {
      if (active) {
        userModifiedRef.current = true;
        hideControls();
      }
    },
    onCommitCorner: (nextCorner) => {
      userModifiedRef.current = true;
      setCorner(nextCorner);
      setStashSide(cornerSide(nextCorner));
      persistCornerOnly(nextCorner);
    },
    onCommitResize: (nextCorner, nextScale) => {
      userModifiedRef.current = true;
      setCorner(nextCorner);
      setStashSide(cornerSide(nextCorner));
      persistOrientationScale(nextCorner, nextScale, aspect);
    },
    onCommitStash: commitStash,
    onLimitHit: () => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    onToggleControls: () => {
      if (controlsVisible) {
        hideControls();
      } else {
        setControlsVisible(true);
        scheduleAutoHide();
      }
    },
    onDoubleTapSize: () => {
      userModifiedRef.current = true;
      hideControls();
      const currentScale = scaleFromWidth(pipSize.width, limits);
      const nextScale = computeNextPresetScale(currentScale);
      persistOrientationScale(corner, nextScale, aspect);
    },
    onHideFinished: () => setRetainedVisible(false),
  });

  const handleContainerLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setContainerSize((prev) =>
        prev !== null && Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5
          ? prev
          : { width, height },
      );
    }
  };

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
    setAspect(nextAspect);
  };
  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    switch (event.nativeEvent.actionName) {
      case "activate":
      case "maximize":
        handleMaximize();
        break;
      case "minimize":
        commitStash(cornerSide(corner), corner, restingCornerPos.y, pipSize.height);
        break;
      case "close":
        handleClose();
        break;
      case "larger": {
        userModifiedRef.current = true;
        const nextWidth = Math.min(limits.maxWidth, pipSize.width + 36);
        const nextScale = scaleFromWidth(nextWidth, limits);
        persistOrientationScale(corner, nextScale, aspect);
        break;
      }
      case "smaller": {
        userModifiedRef.current = true;
        const nextWidth = Math.max(limits.minWidth, pipSize.width - 36);
        const nextScale = scaleFromWidth(nextWidth, limits);
        persistOrientationScale(corner, nextScale, aspect);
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
    deviceFrame,
  });

  if (!focused || embeddedActive || !preview) return null;

  const showWindow =
    !suppressedForTightBounds && (mode === "pip" || mode === "full" || retainedVisible);
  const shouldMountStream =
    foreground &&
    !suppressedForTightBounds &&
    (mode === "pip" || mode === "full" || (mode === "stashed" && retainedVisible));
  const isFull = mode === "full";
  const resolvedStashTop = computeStashTabTop(
    stashTop ?? restingCornerPos.y,
    pipSize.height,
    bounds,
  );

  return (
    <OverlayPortal>
      <View
        pointerEvents={isFull ? "auto" : "box-none"}
        style={StyleSheet.absoluteFill}
        onLayout={handleContainerLayout}
      >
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
            deviceFrameEnabled={deviceFrame.enabled}
            onToggleDeviceFrame={deviceFrame.onToggle}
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
                mode === "pip" ? gt`${{ device: preview.name }}, small window` : undefined
              }
              accessibilityActions={
                mode === "pip"
                  ? [
                      { name: "maximize", label: gt`Show device full screen` },
                      { name: "minimize", label: gt`Minimize to edge` },
                      { name: "close", label: gt`Close small window` },
                      { name: "larger", label: gt`Make small window larger` },
                      { name: "smaller", label: gt`Make small window smaller` },
                    ]
                  : undefined
              }
              onAccessibilityAction={mode === "pip" ? handleAccessibilityAction : undefined}
              pointerEvents={mode === "closed" || mode === "stashed" ? "none" : "auto"}
              style={[
                {
                  position: "absolute",
                  left: 0,
                  top: 0,
                  backgroundColor:
                    isFull && deviceFrame.enabled
                      ? "transparent"
                      : themeVariables["--color-sheet-solid"],
                  overflow: isFull && deviceFrame.enabled ? "visible" : undefined,
                  shadowColor: "#000000",
                  shadowOffset: { width: 0, height: 6 },
                  shadowOpacity: isFull && deviceFrame.enabled ? 0 : 0.4,
                  shadowRadius: 14,
                  elevation: isFull && deviceFrame.enabled ? 0 : 10,
                },
                motion.frameStyle,
              ]}
            >
              <Animated.View
                style={[
                  {
                    flex: 1,
                    overflow: isFull && deviceFrame.enabled ? "visible" : "hidden",
                    backgroundColor:
                      isFull && deviceFrame.enabled
                        ? "transparent"
                        : themeVariables["--color-sheet-solid"],
                  },
                  motion.innerFrameStyle,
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
                    <DeviceMockupFrame
                      enabled={isFull && deviceFrame.enabled}
                      finish={deviceFrame.finish}
                      platform={preview.session.platform}
                      deviceName={preview.name}
                      aspect={aspect}
                      containerWidth={fullVideoRect.width}
                      containerHeight={fullVideoRect.height}
                    >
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
                    </DeviceMockupFrame>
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
                      windowHeight={pipSize.height}
                      side={cornerSide(corner)}
                      deviceCount={previews.length}
                      streamState={streamState}
                      resizeHandleCorner={handleCorner}
                      resizeGesture={motion.gestures.resize}
                      resizeHandleStyle={motion.resizeHandleStyle}
                      onClose={handleClose}
                      onMaximize={handleMaximize}
                      onStash={() =>
                        commitStash(cornerSide(corner), corner, restingCornerPos.y, pipSize.height)
                      }
                      onNextDevice={handleNextDevice}
                      onRetry={() => streamRef.current?.retry()}
                    />
                  </>
                ) : null}
              </Animated.View>
              {!(isFull && deviceFrame.enabled) ? (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      borderWidth: 1,
                      borderColor: PIP_BORDER_COLOR,
                    },
                    motion.borderStyle,
                  ]}
                />
              ) : null}
            </Animated.View>
          </GestureDetector>
        ) : null}

        {mode === "stashed" ? (
          <DeviceFloatStashTab
            side={stashSide}
            top={resolvedStashTop}
            deviceName={preview.name}
            leftInset={leftInset}
            rightInset={rightInset}
            onUnstash={() =>
              deviceFloatStore.dispatch(threadKey, { type: "unstash" }, sessionSignatures)
            }
          />
        ) : null}
      </View>
    </OverlayPortal>
  );
}
