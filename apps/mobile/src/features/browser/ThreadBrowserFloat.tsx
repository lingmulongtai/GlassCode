import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAppForeground } from "../../lib/appState";
import { useFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";
import { useThreadServerBrowserTabs } from "../../state/preview";
import { usePreparedConnection } from "../../state/session";
import {
  computeCornerPosition,
  computeFloatBounds,
  computePanPosition,
  FLOAT_MIN_AVAILABLE_HEIGHT,
  resolveNearestCorner,
  type FloatBounds,
  type FloatCorner,
  type FloatPoint,
  type FloatSize,
} from "../devices/deviceFloatLayout";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { browserTabTitle } from "./browserTabs";
import { PreviewStreamWebView } from "./PreviewStreamWebView";

const PLAYER_LONG_SIDE = 184;
const PLAYER_CORNER_RADIUS = 16;
const PLAYER_START_RATIO = 0.68;
const PLAYER_START_RADIUS = 22;
const MAX_SNAP_VELOCITY = 1400;
const PLAYER_ENTERING = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const PLAYER_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

const SNAP_SPRING = {
  damping: 32,
  stiffness: 320,
  mass: 0.9,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

const BOUNDS_SPRING = {
  damping: 26,
  stiffness: 300,
  mass: 0.85,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

const ANDROID_FLOAT_OPEN_SPRING = {
  damping: 26,
  stiffness: 340,
  mass: 0.85,
  overshootClamping: false,
  reduceMotion: ReduceMotion.Never,
} as const;

const ANDROID_FLOAT_CLOSE_SPRING = {
  damping: 30,
  stiffness: 400,
  mass: 0.8,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

const ANDROID_FLOAT_REDUCED_OPEN = {
  duration: 140,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

const ANDROID_FLOAT_REDUCED_CLOSE = {
  duration: 110,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

function createPanGesture() {
  return Gesture.Pan();
}

interface BrowserFloatLayoutSnapshot {
  readonly bounds: FloatBounds;
  readonly size: FloatSize;
  readonly corner: FloatCorner;
  readonly reduceMotion: boolean;
}

export interface ThreadBrowserFloatProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Whether the environment serves browser tabs. */
  readonly enabled: boolean;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly keyboardOffset?: number;
  readonly leftInset?: number;
  readonly rightInset?: number;
  readonly onOpen: (tabId: string) => void;
}

export function ThreadBrowserFloat(props: ThreadBrowserFloatProps) {
  if (!props.enabled) return null;
  return <ThreadBrowserFloatObserver {...props} />;
}

function ThreadBrowserFloatObserver(props: ThreadBrowserFloatProps) {
  // Read here rather than by the thread screen, so a list read re-renders only the float.
  const { tabs, loaded } = useThreadServerBrowserTabs(props);
  const [tabId, setTabId] = useState<string | null>(null);
  // The reveal requests already seen, so only a tab revealed after the first
  // list pops the player.
  const [seen, setSeen] = useState<{
    readonly tabs: ReadonlyArray<PreviewSessionSnapshot>;
    readonly reveals: ReadonlyMap<string, string | undefined>;
  } | null>(null);
  if (loaded && seen?.tabs !== tabs) {
    setSeen({
      tabs,
      reveals: new Map(tabs.map((tab) => [tab.tabId, tab.revealRequest?.id])),
    });
    const previous = seen?.reveals;
    const opened =
      previous === undefined
        ? undefined
        : tabs.findLast(
            (tab) =>
              tab.reveal === true &&
              (tab.revealRequest
                ? previous.get(tab.tabId) !== tab.revealRequest.id
                : !previous.has(tab.tabId)),
          );
    if (opened !== undefined) setTabId(opened.tabId);
  }
  const selectedTab = tabId !== null ? (tabs.find((entry) => entry.tabId === tabId) ?? null) : null;
  // Keep the Android float mounted until its reverse geometry morph finishes.
  const [androidRetained, setAndroidRetained] = useState(selectedTab !== null);
  if (Platform.OS === "android" && selectedTab !== null && !androidRetained) {
    setAndroidRetained(true);
  }

  if (selectedTab === null && (Platform.OS !== "android" || !androidRetained)) {
    return null;
  }

  const onOpen = props.onOpen;
  const open = () => {
    if (tabId === null) return;
    setTabId(null);
    onOpen(tabId);
  };
  const close = () => setTabId(null);

  return (
    <ActiveThreadBrowserFloat
      environmentId={props.environmentId}
      threadId={props.threadId}
      selectedTab={selectedTab}
      topInset={props.topInset}
      bottomInset={props.bottomInset}
      keyboardOffset={props.keyboardOffset}
      leftInset={props.leftInset}
      rightInset={props.rightInset}
      onOpen={open}
      onClose={close}
      onAndroidExited={() => setAndroidRetained(false)}
    />
  );
}

function ActiveThreadBrowserFloat(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly selectedTab: PreviewSessionSnapshot | null;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly keyboardOffset?: number;
  readonly leftInset?: number;
  readonly rightInset?: number;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onAndroidExited: () => void;
}) {
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const activeTab = focused ? props.selectedTab : null;

  // Keep the Android float mounted until its reverse geometry morph finishes.
  const [retainedTab, setRetainedTab] = useState<PreviewSessionSnapshot | null>(activeTab);
  if (Platform.OS === "android") {
    if (activeTab !== null && retainedTab !== activeTab) {
      setRetainedTab(activeTab);
    }
  }

  if (Platform.OS !== "android") {
    if (!activeTab) return null;
    return (
      <FloatingBrowserPlayer
        environmentId={props.environmentId}
        threadId={props.threadId}
        tab={activeTab}
        open
        live={foreground}
        topInset={props.topInset}
        bottomInset={props.bottomInset}
        keyboardOffset={props.keyboardOffset}
        leftInset={props.leftInset}
        rightInset={props.rightInset}
        onOpen={props.onOpen}
        onClose={props.onClose}
      />
    );
  }

  if (!retainedTab) return null;
  const isOpen = activeTab !== null && activeTab.tabId === retainedTab.tabId;
  return (
    <FloatingBrowserPlayer
      environmentId={props.environmentId}
      threadId={props.threadId}
      tab={retainedTab}
      open={isOpen}
      live={foreground && isOpen}
      topInset={props.topInset}
      bottomInset={props.bottomInset}
      keyboardOffset={props.keyboardOffset}
      leftInset={props.leftInset}
      rightInset={props.rightInset}
      onOpen={props.onOpen}
      onClose={props.onClose}
      onExited={() => {
        if (!isOpen) {
          setRetainedTab(null);
          if (props.selectedTab === null) {
            props.onAndroidExited();
          }
        }
      }}
    />
  );
}

function FloatingBrowserPlayer(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tab: PreviewSessionSnapshot;
  readonly open: boolean;
  readonly live: boolean;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly keyboardOffset?: number;
  readonly leftInset?: number;
  readonly rightInset?: number;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onExited?: () => void;
}) {
  const isAndroid = Platform.OS === "android";
  const reduceMotion = Boolean(useReducedMotion());
  const { themeVariables } = useAppearancePreferences();
  const gt = useGT();
  const resolveMessage = useMessages();
  const windowDims = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const floatingChrome = useFloatingOverlayChrome();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const prepared = usePreparedConnection(props.environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const [containerSize, setContainerSize] = useState<FloatSize | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const [corner, setCorner] = useState<FloatCorner>("top-right");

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
  const availW = Math.max(1, bounds.right - bounds.left);
  const availH = Math.max(1, bounds.bottom - bounds.top);
  const tooTightForPip = availH < FLOAT_MIN_AVAILABLE_HEIGHT || availW < FLOAT_MIN_AVAILABLE_HEIGHT;

  const aspect = Math.min(Math.max(viewport ? viewport.width / viewport.height : 16 / 10, 0.5), 2);
  const desiredWidth = aspect >= 1 ? PLAYER_LONG_SIDE : Math.round(PLAYER_LONG_SIDE * aspect);
  const maxFitWidth = Math.max(1, Math.min(availW, availH * aspect));
  const width = Math.max(1, Math.min(desiredWidth, Math.floor(maxFitWidth)));
  const height = Math.max(1, Math.min(Math.round(width / aspect), Math.floor(availH)));
  const restingPos = computeCornerPosition(corner, { width, height }, bounds);
  const background = themeVariables["--color-sheet-solid"];

  const interactingRef = useRef(false);
  const hasPlacedRef = useRef(false);
  const pendingReconcileRef = useRef(false);
  const prevViewportRef = useRef({ width: screenWidth, height: screenHeight });
  const lastCommittedPosRef = useRef<FloatPoint | null>(null);
  const latestTargetRef = useRef({
    pos: restingPos,
    width,
    height,
    reduceMotion,
  });

  const progress = useSharedValue(isAndroid ? 0 : 1);
  const posX = useSharedValue(restingPos.x);
  const posY = useSharedValue(restingPos.y);
  const targetWidthSv = useSharedValue(width);
  const targetHeightSv = useSharedValue(height);
  const panStart = useSharedValue({ x: restingPos.x, y: restingPos.y });
  const draggingSv = useSharedValue(false);
  const layoutSv = useSharedValue<BrowserFloatLayoutSnapshot>({
    bounds,
    size: { width, height },
    corner,
    reduceMotion,
  });
  const onExitedRef = useRef(props.onExited);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps exit callback and layout snapshot synced for UI-thread worklets
  useLayoutEffect(() => {
    onExitedRef.current = props.onExited;
    latestTargetRef.current = {
      pos: restingPos,
      width,
      height,
      reduceMotion,
    };
    layoutSv.set({
      bounds,
      size: { width, height },
      corner,
      reduceMotion,
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active float geometry animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(progress);
      cancelAnimation(posX);
      cancelAnimation(posY);
      cancelAnimation(targetWidthSv);
      cancelAnimation(targetHeightSv);
    },
    [posX, posY, progress, targetHeightSv, targetWidthSv],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- smoothly springs browser PiP frame and position when bounds, keyboard, composer, or aspect change
  useEffect(() => {
    const viewportChanged =
      prevViewportRef.current.width !== screenWidth ||
      prevViewportRef.current.height !== screenHeight;
    prevViewportRef.current = { width: screenWidth, height: screenHeight };

    if (interactingRef.current) {
      pendingReconcileRef.current = true;
      return;
    }

    const committed = lastCommittedPosRef.current;
    if (
      committed !== null &&
      !viewportChanged &&
      Math.abs(committed.x - restingPos.x) < 0.5 &&
      Math.abs(committed.y - restingPos.y) < 0.5
    ) {
      lastCommittedPosRef.current = null;
      if (reduceMotion) {
        targetWidthSv.set(width);
        targetHeightSv.set(height);
      } else {
        targetWidthSv.set(withSpring(width, BOUNDS_SPRING));
        targetHeightSv.set(withSpring(height, BOUNDS_SPRING));
      }
      return;
    }
    lastCommittedPosRef.current = null;

    if (!hasPlacedRef.current || reduceMotion || viewportChanged) {
      hasPlacedRef.current = true;
      posX.set(restingPos.x);
      posY.set(restingPos.y);
      targetWidthSv.set(width);
      targetHeightSv.set(height);
      return;
    }

    posX.set(withSpring(restingPos.x, BOUNDS_SPRING));
    posY.set(withSpring(restingPos.y, BOUNDS_SPRING));
    targetWidthSv.set(withSpring(width, BOUNDS_SPRING));
    targetHeightSv.set(withSpring(height, BOUNDS_SPRING));
  }, [
    height,
    posX,
    posY,
    reduceMotion,
    restingPos.x,
    restingPos.y,
    screenHeight,
    screenWidth,
    targetHeightSv,
    targetWidthSv,
    width,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Android corner geometry morph entrance and reverse exit
  useLayoutEffect(() => {
    if (!isAndroid) return;
    cancelAnimation(progress);
    const notifyExited = () => onExitedRef.current?.();
    if (props.open) {
      if (reduceMotion) {
        progress.set(withTiming(1, ANDROID_FLOAT_REDUCED_OPEN));
      } else {
        progress.set(withSpring(1, ANDROID_FLOAT_OPEN_SPRING));
      }
      return;
    }
    const onComplete = (finished?: boolean) => {
      "worklet";
      if (finished) runOnJS(notifyExited)();
    };
    if (reduceMotion) {
      progress.set(withTiming(0, ANDROID_FLOAT_REDUCED_CLOSE, onComplete));
    } else {
      progress.set(withSpring(0, ANDROID_FLOAT_CLOSE_SPRING, onComplete));
    }
  }, [isAndroid, progress, props.open, reduceMotion]);

  const markInteracting = useEffectEvent((active: boolean) => {
    interactingRef.current = active;
  });

  const commitCorner = useEffectEvent((nextCorner: FloatCorner, x: number, y: number) => {
    lastCommittedPosRef.current = { x, y };
    setCorner(nextCorner);
  });

  const finishInteraction = useEffectEvent((didCommit: boolean) => {
    interactingRef.current = false;
    const shouldReconcile =
      !didCommit || (pendingReconcileRef.current && lastCommittedPosRef.current === null);
    pendingReconcileRef.current = false;
    if (!shouldReconcile) return;
    const latest = latestTargetRef.current;
    lastCommittedPosRef.current = null;
    if (latest.reduceMotion) {
      posX.set(latest.pos.x);
      posY.set(latest.pos.y);
      targetWidthSv.set(latest.width);
      targetHeightSv.set(latest.height);
    } else {
      posX.set(withSpring(latest.pos.x, BOUNDS_SPRING));
      posY.set(withSpring(latest.pos.y, BOUNDS_SPRING));
      targetWidthSv.set(withSpring(latest.width, BOUNDS_SPRING));
      targetHeightSv.set(withSpring(latest.height, BOUNDS_SPRING));
    }
  });

  const [panGesture] = useState(() =>
    createPanGesture()
      .minDistance(8)
      .maxPointers(1)
      .onStart(() => {
        "worklet";
        draggingSv.set(true);
        cancelAnimation(posX);
        cancelAnimation(posY);
        panStart.set({ x: posX.value, y: posY.value });
        runOnJS(markInteracting)(true);
      })
      .onUpdate((event) => {
        "worklet";
        if (!draggingSv.value) return;
        const layout = layoutSv.value;
        const next = computePanPosition({
          rawX: panStart.value.x + event.translationX,
          rawY: panStart.value.y + event.translationY,
          size: layout.size,
          bounds: layout.bounds,
        });
        posX.set(next.x);
        posY.set(next.y);
      })
      .onEnd((event, success) => {
        "worklet";
        if (!draggingSv.value) return;
        const layout = layoutSv.value;
        if (!success) {
          const fallback = computeCornerPosition(layout.corner, layout.size, layout.bounds);
          if (layout.reduceMotion) {
            posX.set(fallback.x);
            posY.set(fallback.y);
          } else {
            posX.set(withSpring(fallback.x, SNAP_SPRING));
            posY.set(withSpring(fallback.y, SNAP_SPRING));
          }
          return;
        }
        const vx = Math.max(-MAX_SNAP_VELOCITY, Math.min(MAX_SNAP_VELOCITY, event.velocityX));
        const vy = Math.max(-MAX_SNAP_VELOCITY, Math.min(MAX_SNAP_VELOCITY, event.velocityY));
        const nextCorner = resolveNearestCorner(
          { x: posX.value, y: posY.value },
          { x: vx, y: vy },
          layout.size,
          layout.bounds,
          layout.corner,
        );
        const target = computeCornerPosition(nextCorner, layout.size, layout.bounds);
        if (layout.reduceMotion) {
          posX.set(target.x);
          posY.set(target.y);
        } else {
          posX.set(withSpring(target.x, { ...SNAP_SPRING, velocity: vx }));
          posY.set(withSpring(target.y, { ...SNAP_SPRING, velocity: vy }));
        }
        runOnJS(commitCorner)(nextCorner, target.x, target.y);
      })
      .onFinalize((_event, success) => {
        "worklet";
        if (draggingSv.value) {
          draggingSv.set(false);
          runOnJS(finishInteraction)(Boolean(success));
        }
      }),
  );

  const androidFrameStyle = useAnimatedStyle(() => {
    const raw = progress.value;
    const clamped01 = Math.max(0, Math.min(1, raw));
    const targetW = targetWidthSv.value;
    const targetH = targetHeightSv.value;
    const layout = layoutSv.value;
    if (layout.reduceMotion) {
      return {
        width: targetW,
        height: targetH,
        borderRadius: PLAYER_CORNER_RADIUS,
        opacity: clamped01,
        transform: [{ translateX: posX.value }, { translateY: posY.value }],
      };
    }
    const morphT = Math.max(0, Math.min(1.04, raw));
    const currentW = Math.max(
      1,
      targetW * (PLAYER_START_RATIO + (1 - PLAYER_START_RATIO) * morphT),
    );
    const currentH = Math.max(
      1,
      targetH * (PLAYER_START_RATIO + (1 - PLAYER_START_RATIO) * morphT),
    );
    const isRight = layout.corner === "top-right" || layout.corner === "bottom-right";
    const isBottom = layout.corner === "bottom-left" || layout.corner === "bottom-right";
    const offsetX = isRight ? targetW - currentW : 0;
    const offsetY = isBottom ? targetH - currentH : 0;
    const currentRadius =
      PLAYER_START_RADIUS + (PLAYER_CORNER_RADIUS - PLAYER_START_RADIUS) * clamped01;
    return {
      width: currentW,
      height: currentH,
      borderRadius: Math.min(currentRadius, Math.min(currentW, currentH) * 0.5),
      opacity: Math.max(0, Math.min(1, clamped01 / 0.25)),
      transform: [{ translateX: posX.value + offsetX }, { translateY: posY.value + offsetY }],
    };
  });

  const iosFrameStyle = useAnimatedStyle(() => ({
    width: targetWidthSv.value,
    height: targetHeightSv.value,
    transform: [{ translateX: posX.value }, { translateY: posY.value }],
  }));

  const handleContainerLayout = (event: LayoutChangeEvent) => {
    const { width: nextW, height: nextH } = event.nativeEvent.layout;
    if (nextW > 0 && nextH > 0) {
      setContainerSize((prev) =>
        prev !== null && Math.abs(prev.width - nextW) < 0.5 && Math.abs(prev.height - nextH) < 0.5
          ? prev
          : { width: nextW, height: nextH },
      );
    }
  };

  if (tooTightForPip) return null;

  const innerContent = (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open browser, ${{ title: browserTabTitle(props.tab, resolveMessage) }}`}
        accessibilityHint={gt`Opens the browser tab full screen`}
        onPress={props.onOpen}
        className="flex-1"
      >
        <View pointerEvents="none" className="flex-1">
          <PreviewStreamWebView
            environmentId={props.environmentId}
            threadId={props.threadId}
            tabId={props.tab.tabId}
            pdfUri={
              props.tab.navStatus._tag === "Success"
                ? previewPdfAssetUrl(props.tab.navStatus.url, httpBaseUrl)
                : null
            }
            interactive={false}
            background={background}
            compact
            paused={!props.live}
            onViewport={setViewport}
            onGone={props.onClose}
          />
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Close floating preview`}
        hitSlop={8}
        onPress={props.onClose}
        className="absolute right-1.5 top-1.5 size-6 items-center justify-center rounded-full bg-black/55"
      >
        <SymbolView name="xmark" size={11} tintColor="#ffffff" type="monochrome" />
      </Pressable>
    </>
  );

  return (
    <OverlayPortal>
      <View
        pointerEvents="box-none"
        style={StyleSheet.absoluteFill}
        onLayout={handleContainerLayout}
      >
        <GestureDetector gesture={panGesture}>
          {isAndroid ? (
            <Animated.View
              pointerEvents={props.open ? "auto" : "none"}
              className="absolute left-0 top-0 z-30 overflow-hidden border border-border shadow-md shadow-black/20"
              style={[{ backgroundColor: background }, androidFrameStyle]}
            >
              {/* Keep the WebView pinned at its target size inside the morphing clip to avoid per-frame reflow. */}
              <View style={{ position: "absolute", top: 0, right: 0, width, height }}>
                {innerContent}
              </View>
            </Animated.View>
          ) : (
            <Animated.View
              entering={PLAYER_ENTERING}
              exiting={PLAYER_EXITING}
              className="absolute left-0 top-0 z-30 overflow-hidden rounded-2xl border border-border shadow-md shadow-black/20"
              style={[{ backgroundColor: background }, iosFrameStyle]}
            >
              {innerContent}
            </Animated.View>
          )}
        </GestureDetector>
      </View>
    </OverlayPortal>
  );
}
