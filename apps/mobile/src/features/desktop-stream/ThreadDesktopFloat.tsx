import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  DesktopCaptureSource,
  DesktopStreamModifiers,
  DesktopStreamMouseButton,
  DesktopStreamPlatform,
} from "@t3tools/contracts/desktopStream";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Keyboard,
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

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAppForeground, useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { useFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";
import { uuidv4 } from "../../lib/uuid";
import type { DeviceFloatPreference } from "../../persistence/mobile-preferences";
import { desktopStreamEnvironment, useDesktopStreamAccess } from "../../state/desktopStream";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { DeviceFloatPipControls, DeviceFloatStashTab } from "../devices/DeviceFloatPipControls";
import {
  clampFloatSize,
  computeContainRect,
  computeCornerPosition,
  computeFloatBounds,
  computeFloatSizeLimits,
  computeNextPresetScale,
  computeStashTabTop,
  cornerSide,
  floatOrientationKey,
  normalizeDeviceAspect,
  resolveFloatWidth,
  resolveResizeHandleCorner,
  scaleFromWidth,
  type FloatCorner,
  type FloatRect,
  type FloatSize,
  type StashSide,
} from "../devices/deviceFloatLayout";
import { useDeviceFloatMotion } from "../devices/useDeviceFloatMotion";
import {
  DESKTOP_FULL_BUDGET,
  DESKTOP_PIP_BUDGET,
  type DesktopPointerMode,
  type DesktopStreamBudget,
} from "./desktop-stream-document";
import {
  desktopFloatStore,
  useDesktopFloatState,
  type DesktopFloatMode,
  type DesktopFloatSnapshot,
} from "./desktopFloatState";
import {
  DesktopStreamWebView,
  type DesktopStreamRef,
  type DesktopStreamStateSnapshot,
} from "./DesktopStreamWebView";
import { DesktopViewerChrome } from "./DesktopViewerChrome";
import { openParsecHybrid } from "./parsecLauncher";

const DEFAULT_DESKTOP_ASPECT = 16 / 9;
const PIP_BORDER_COLOR = "rgba(255, 255, 255, 0.18)";
const PIP_CONTROLS_AUTO_HIDE_MS = 3_000;
const KEYBOARD_ACCESSORY_RESERVE = 104;

export interface ThreadDesktopFloatProps {
  readonly environmentId: EnvironmentId;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly keyboardOffset?: number;
  readonly leftInset?: number;
  readonly rightInset?: number;
}

function initialSourceAspect(source: DesktopCaptureSource | null): number {
  if (source === null) return DEFAULT_DESKTOP_ASPECT;
  if (source.bounds.width > 0 && source.bounds.height > 0) {
    return normalizeDeviceAspect(source.bounds.width, source.bounds.height);
  }
  return DEFAULT_DESKTOP_ASPECT;
}

function OpenDesktopStream({
  environmentId,
  source,
  streamRef,
  budget,
  interactive,
  pointerMode,
  buttonOverride,
  modifiers,
  hideOverlay,
  onScreen,
  onCanOperateChange,
  onZoomChange,
  onStreamStateChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly source: DesktopCaptureSource;
  readonly streamRef: React.RefObject<DesktopStreamRef | null>;
  readonly budget: DesktopStreamBudget;
  readonly interactive: boolean;
  readonly pointerMode: DesktopPointerMode;
  readonly buttonOverride: DesktopStreamMouseButton | null;
  readonly modifiers: DesktopStreamModifiers;
  readonly hideOverlay: boolean;
  readonly onScreen: (screen: { readonly width: number; readonly height: number }) => void;
  readonly onCanOperateChange: (canOperate: boolean) => void;
  readonly onZoomChange: (scale: number) => void;
  readonly onStreamStateChange: (state: DesktopStreamStateSnapshot) => void;
}) {
  const gt = useGT();
  const [viewer] = useState(uuidv4);
  const { access, error, refresh } = useDesktopStreamAccess(environmentId, viewer);

  if (access) {
    return (
      <DesktopStreamWebView
        ref={streamRef}
        access={access}
        kind={source.kind}
        sourceId={source.id}
        sourceTitle={source.title}
        budget={budget}
        interactive={interactive}
        pointerMode={pointerMode}
        buttonOverride={buttonOverride}
        modifiers={modifiers}
        hideOverlay={hideOverlay}
        background="#000000"
        onUnauthorized={refresh}
        onScreen={onScreen}
        onCanOperateChange={onCanOperateChange}
        onZoomChange={onZoomChange}
        onStreamStateChange={onStreamStateChange}
      />
    );
  }

  if (hideOverlay) {
    return <View className="flex-1" style={{ backgroundColor: "#000000" }} />;
  }

  return (
    <View
      className="flex-1 items-center justify-center gap-4 px-6"
      style={{ backgroundColor: "#000000" }}
    >
      {error ? (
        <>
          <AppText selectable className="text-center text-sm text-foreground-muted">
            {error}
          </AppText>
          <View className="items-center">
            <Button label={gt`Retry`} tone="secondary" onPress={refresh} />
          </View>
        </>
      ) : (
        <>
          <AppActivityIndicator color="#ffffff" />
          <AppText className="text-sm text-foreground-muted">
            {gt`Connecting to PC screen…`}
          </AppText>
        </>
      )}
    </View>
  );
}

export function ThreadDesktopFloat(props: ThreadDesktopFloatProps) {
  const snapshot = useDesktopFloatState();
  const matchesEnvironment = snapshot.environmentId === props.environmentId;
  const activeSource = matchesEnvironment ? snapshot.activeSource : null;
  const mode = matchesEnvironment ? snapshot.mode : "closed";
  const wantsVisible = activeSource !== null && (mode === "pip" || mode === "full");
  const isOpen = activeSource !== null && mode !== "closed";
  const [retainingClose, setRetainingClose] = useState(wantsVisible);
  if (wantsVisible && !retainingClose) {
    setRetainingClose(true);
  } else if (!activeSource && retainingClose) {
    setRetainingClose(false);
  }

  if (!activeSource || (!isOpen && !retainingClose)) {
    return null;
  }

  return (
    <ThreadDesktopFloatBody
      {...props}
      snapshot={snapshot}
      activeSource={activeSource}
      mode={mode}
      onHideFinished={() => setRetainingClose(false)}
    />
  );
}

function ThreadDesktopFloatBody(
  props: ThreadDesktopFloatProps & {
    readonly snapshot: DesktopFloatSnapshot;
    readonly activeSource: DesktopCaptureSource;
    readonly mode: DesktopFloatMode;
    readonly onHideFinished: () => void;
  },
) {
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const reduceMotion = useReduceMotionEnabled();
  const gt = useGT();
  const windowDims = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const floatingChrome = useFloatingOverlayChrome();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));

  const { snapshot, activeSource, mode, onHideFinished } = props;

  const preferences = useAtomValue(mobilePreferencesAtom);
  const savedFloat = AsyncResult.isSuccess(preferences) ? preferences.value.deviceFloat : undefined;
  const persistPreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const focusWindow = useAtomCommand(desktopStreamEnvironment.focusWindow, {
    reportFailure: false,
  });

  const activeSourceKey = activeSource ? `${activeSource.kind}:${activeSource.id}` : null;
  const [trackedSourceKey, setTrackedSourceKey] = useState<string | null>(activeSourceKey);
  const [containerSize, setContainerSize] = useState<FloatSize | null>(null);
  const [streamState, setStreamState] = useState<DesktopStreamStateSnapshot>({
    status: "connecting",
    hasShownFrame: false,
    error: null,
  });
  const [canOperate, setCanOperate] = useState(true);
  const [pointerMode, setPointerMode] = useState<DesktopPointerMode>("trackpad");
  const [zoomScale, setZoomScale] = useState(1);
  const [buttonOverride, setButtonOverride] = useState<DesktopStreamMouseButton | null>(null);
  const [modifiers, setModifiers] = useState<DesktopStreamModifiers>({});
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const [shortcutBarExpanded, setShortcutBarExpanded] = useState(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [aspect, setAspect] = useState(() => initialSourceAspect(activeSource));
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

  if (trackedSourceKey !== activeSourceKey) {
    setTrackedSourceKey(activeSourceKey);
    setStreamState({ status: "connecting", hasShownFrame: false, error: null });
    setCanOperate(true);
    setZoomScale(1);
    setButtonOverride(null);
    setModifiers({});
    setKeyboardFocused(false);
    setChromeHidden(false);
    setAspect(initialSourceAspect(activeSource));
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

  const [retainedVisible, setRetainedVisible] = useState(mode === "pip" || mode === "full");
  if ((mode === "pip" || mode === "full") && !retainedVisible) setRetainedVisible(true);

  const streamRef = useRef<DesktopStreamRef>(null);
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevKeyboardHeightRef = useRef(0);

  const prevModeRef = useRef(mode);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses any background chat composer keyboard when entering fullscreen PC viewer
  useEffect(() => {
    const prev = prevModeRef.current;
    prevModeRef.current = mode;
    if (prev !== "full" && mode === "full" && !keyboardFocused && keyboardHeight > 0) {
      Keyboard.dismiss();
    }
  }, [keyboardFocused, keyboardHeight, mode]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears keyboardFocused when the native soft keyboard is dismissed externally
  useEffect(() => {
    const prev = prevKeyboardHeightRef.current;
    prevKeyboardHeightRef.current = keyboardHeight;
    if (prev > 0 && keyboardHeight === 0 && keyboardFocused) {
      streamRef.current?.blurKeyboard();
      setKeyboardFocused(false);
    }
  }, [keyboardFocused, keyboardHeight]);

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
  // Keep the WebView height fixed at screenHeight so opening the soft keyboard never resizes
  // Chromium WebView (which steals focus back from the native keyboard dock on Android).
  const fullVideoRect: FloatRect = {
    x: 0,
    y: 0,
    width: Math.max(1, screenWidth),
    height: Math.max(1, screenHeight),
  };
  const topChromeSafe = safeInsets.top + 58;
  const keyboardVisibleBottom = Math.max(
    topChromeSafe + 120,
    screenHeight - keyboardHeight - KEYBOARD_ACCESSORY_RESERVE,
  );
  const keyboardVideoOffsetY =
    mode === "full" && keyboardHeight > 0
      ? Math.min(0, (topChromeSafe + keyboardVisibleBottom) / 2 - screenHeight / 2)
      : 0;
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
    const orientationKey = floatOrientationKey(targetAspect);
    const nextPortrait = orientationKey === "portraitScale" ? clampedScale : portraitScale;
    const nextLandscape = orientationKey === "landscapeScale" ? clampedScale : landscapeScale;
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
    desktopFloatStore.dispatch({ type: "stash" });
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
    onHideFinished: () => {
      setRetainedVisible(false);
      onHideFinished();
    },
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
    setChromeHidden(false);
    void Haptics.selectionAsync();
    desktopFloatStore.dispatch({ type: "maximize" });
  };

  const handleMinimizeToPip = () => {
    hideControls();
    streamRef.current?.blurKeyboard();
    streamRef.current?.resetZoom();
    setZoomScale(1);
    setKeyboardFocused(false);
    setChromeHidden(false);
    desktopFloatStore.dispatch({ type: "minimize_to_pip" });
  };

  const handleClose = () => {
    hideControls();
    streamRef.current?.blurKeyboard();
    streamRef.current?.resetZoom();
    setZoomScale(1);
    setKeyboardFocused(false);
    setButtonOverride(null);
    setModifiers({});
    desktopFloatStore.dispatch({ type: "close" });
  };

  const handleResetZoom = () => {
    streamRef.current?.resetZoom();
    setZoomScale(1);
  };

  const handlePingCursor = () => {
    streamRef.current?.pingCursor();
  };

  const handleSwitchSource = () => {
    hideControls();
    desktopFloatStore.openSourceSheet(props.environmentId);
  };

  const handleOpenParsec = () => {
    void Haptics.selectionAsync();
    void openParsecHybrid({
      parsecInfo: desktopFloatStore.getHostParsecInfo(props.environmentId),
    });
  };

  const handleFocusSource = () => {
    if (!activeSource) return;
    streamRef.current?.focusSource();
    if (activeSource.kind === "window") {
      void focusWindow({
        environmentId: props.environmentId,
        input: { sourceId: activeSource.id },
      });
    }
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

  useHardwareBack(focused && mode === "full" && !snapshot.sourceSheetOpen, () => {
    handleMinimizeToPip();
    return true;
  });

  if (!focused || !activeSource) return null;

  const cachedHostPlatform = snapshot.hostPlatformByEnvironment[String(props.environmentId)];
  const hostPlatform: DesktopStreamPlatform =
    cachedHostPlatform ??
    (activeSource.appName === "macOS"
      ? "darwin"
      : activeSource.appName === "Windows"
        ? "win32"
        : activeSource.bundleId
          ? "darwin"
          : "other");

  const isFull = mode === "full";
  const showWindow =
    !suppressedForTightBounds && (mode === "pip" || mode === "full" || retainedVisible);
  const shouldMountStream =
    foreground &&
    !suppressedForTightBounds &&
    (mode === "pip" || mode === "full" || (mode === "stashed" && retainedVisible));
  const resolvedStashTop = computeStashTabTop(
    stashTop ?? restingCornerPos.y,
    pipSize.height,
    bounds,
  );
  const activeBudget = isFull ? DESKTOP_FULL_BUDGET : DESKTOP_PIP_BUDGET;

  if (!showWindow && mode !== "stashed") return null;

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
          style={[StyleSheet.absoluteFill, { backgroundColor: "#000000" }, motion.backdropStyle]}
        />

        {showWindow ? (
          <GestureDetector gesture={motion.gestures.dragPinch}>
            <Animated.View
              accessible={mode === "pip"}
              accessibilityLabel={
                mode === "pip" ? gt`${{ source: activeSource.title }}, small window` : undefined
              }
              accessibilityActions={
                mode === "pip"
                  ? [
                      { name: "maximize", label: gt`Show PC screen full screen` },
                      { name: "minimize", label: gt`Minimize to edge` },
                      { name: "close", label: gt`Close PC screen` },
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
                  backgroundColor: "#000000",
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
                style={[
                  {
                    flex: 1,
                    overflow: "hidden",
                    backgroundColor: "#000000",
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
                    <View
                      style={{
                        flex: 1,
                        transform: [{ translateY: keyboardVideoOffsetY }],
                      }}
                    >
                      <OpenDesktopStream
                        key={`${activeSource.kind}:${activeSource.id}`}
                        environmentId={props.environmentId}
                        source={activeSource}
                        streamRef={streamRef}
                        budget={activeBudget}
                        interactive={isFull}
                        pointerMode={pointerMode}
                        buttonOverride={buttonOverride}
                        modifiers={modifiers}
                        hideOverlay={!isFull}
                        onScreen={handleScreen}
                        onCanOperateChange={setCanOperate}
                        onZoomChange={setZoomScale}
                        onStreamStateChange={setStreamState}
                      />
                    </View>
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
                      deviceCount={2}
                      streamState={streamState}
                      resizeHandleCorner={handleCorner}
                      resizeGesture={motion.gestures.resize}
                      resizeHandleStyle={motion.resizeHandleStyle}
                      closeLabel={gt`Close PC screen`}
                      maximizeLabel={gt`Show PC screen full screen`}
                      stashLabel={gt`Minimize to edge`}
                      nextLabel={gt`Switch window or display`}
                      retryLabel={gt`Reconnect`}
                      onClose={handleClose}
                      onMaximize={handleMaximize}
                      onStash={() =>
                        commitStash(cornerSide(corner), corner, restingCornerPos.y, pipSize.height)
                      }
                      onNextDevice={handleSwitchSource}
                      onRetry={() => streamRef.current?.retry()}
                    />
                  </>
                ) : null}
              </Animated.View>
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
            </Animated.View>
          </GestureDetector>
        ) : null}

        {isFull ? (
          <DesktopViewerChrome
            source={activeSource}
            hostPlatform={hostPlatform}
            topInset={safeInsets.top}
            bottomInset={safeInsets.bottom}
            leftInset={safeInsets.left}
            rightInset={safeInsets.right}
            canOperate={canOperate}
            pointerMode={pointerMode}
            zoomScale={zoomScale}
            buttonOverride={buttonOverride}
            modifiers={modifiers}
            keyboardFocused={keyboardFocused}
            keyboardVisible={keyboardHeight > 0}
            shortcutBarExpanded={shortcutBarExpanded}
            chromeHidden={chromeHidden}
            onMinimizeToPip={handleMinimizeToPip}
            onSwitchSource={handleSwitchSource}
            onTogglePointerMode={() =>
              setPointerMode((current) => (current === "trackpad" ? "direct" : "trackpad"))
            }
            onOpenParsec={handleOpenParsec}
            onClose={handleClose}
            onToggleChromeHidden={() => setChromeHidden((current) => !current)}
            onToggleShortcutBar={() => setShortcutBarExpanded((current) => !current)}
            onToggleButtonOverride={(button) =>
              setButtonOverride((current) => (current === button ? null : button))
            }
            onToggleModifier={(mod) =>
              setModifiers((current) => ({ ...current, [mod]: !current[mod] }))
            }
            onToggleKeyboard={() => {
              if (keyboardFocused) {
                Keyboard.dismiss();
                streamRef.current?.blurKeyboard();
                setKeyboardFocused(false);
              } else {
                setKeyboardFocused(true);
              }
            }}
            onFocusSource={handleFocusSource}
            onResetZoom={handleResetZoom}
            onPingCursor={handlePingCursor}
            onSendShortcutKey={(key, keyModifiers) => {
              streamRef.current?.sendKey(key, keyModifiers);
            }}
            onSendText={(text) => {
              streamRef.current?.sendText(text);
            }}
          />
        ) : null}

        {mode === "stashed" ? (
          <DeviceFloatStashTab
            side={stashSide}
            top={resolvedStashTop}
            deviceName={activeSource.title}
            accessibilityLabel={gt`Show ${{ source: activeSource.title }} small window`}
            leftInset={leftInset}
            rightInset={rightInset}
            onUnstash={() => desktopFloatStore.dispatch({ type: "unstash" })}
          />
        ) : null}
      </View>
    </OverlayPortal>
  );
}
