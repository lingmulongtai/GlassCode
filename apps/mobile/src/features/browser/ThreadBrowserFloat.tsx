import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId, PreviewSessionSnapshot, ThreadId } from "@t3tools/contracts";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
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

import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppForeground } from "../../lib/appState";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { browserTabTitle } from "./browserTabs";
import { PreviewStreamWebView } from "./PreviewStreamWebView";
import { useThreadServerBrowserTabs } from "../../state/preview";
import { usePreparedConnection } from "../../state/session";

const PLAYER_LONG_SIDE = 184;
const PLAYER_CORNER_RADIUS = 16;
const PLAYER_START_RATIO = 0.68;
const PLAYER_START_RADIUS = 22;
const PLAYER_ENTERING = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const PLAYER_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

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

const ANDROID_FLOAT_RESIZE_SPRING = {
  damping: 28,
  stiffness: 320,
  mass: 0.85,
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

interface ThreadBrowserFloatProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Whether the environment serves browser tabs. */
  readonly enabled: boolean;
  readonly top: number;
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
      top={props.top}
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
  readonly top: number;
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
        top={props.top}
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
      top={props.top}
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
  readonly top: number;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onExited?: () => void;
}) {
  const isAndroid = Platform.OS === "android";
  const reduceMotion = useReducedMotion();
  const { themeVariables } = useAppearancePreferences();
  const gt = useGT();
  const resolveMessage = useMessages();
  const prepared = usePreparedConnection(props.environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const aspect = Math.min(Math.max(viewport ? viewport.width / viewport.height : 16 / 10, 0.5), 2);
  const width = aspect >= 1 ? PLAYER_LONG_SIDE : Math.round(PLAYER_LONG_SIDE * aspect);
  const height = Math.round(width / aspect);
  const background = themeVariables["--color-sheet-solid"];

  const progress = useSharedValue(isAndroid ? 0 : 1);
  const targetWidthSv = useSharedValue(width);
  const targetHeightSv = useSharedValue(height);
  const reduceMotionSv = useSharedValue(reduceMotion);
  const onExitedRef = useRef(props.onExited);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps exit callback and reduce-motion flag synced for UI-thread worklets
  useLayoutEffect(() => {
    onExitedRef.current = props.onExited;
    reduceMotionSv.set(reduceMotion);
  }, [props.onExited, reduceMotion, reduceMotionSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active float geometry animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(progress);
      cancelAnimation(targetWidthSv);
      cancelAnimation(targetHeightSv);
    },
    [progress, targetHeightSv, targetWidthSv],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- morphs Android floating preview frame size on viewport aspect changes
  useEffect(() => {
    if (!isAndroid) return;
    if (reduceMotion) {
      targetWidthSv.set(width);
      targetHeightSv.set(height);
      return;
    }
    targetWidthSv.set(withSpring(width, ANDROID_FLOAT_RESIZE_SPRING));
    targetHeightSv.set(withSpring(height, ANDROID_FLOAT_RESIZE_SPRING));
  }, [height, isAndroid, reduceMotion, targetHeightSv, targetWidthSv, width]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Android top-right geometry morph entrance and reverse exit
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

  const androidFrameStyle = useAnimatedStyle(() => {
    const raw = progress.value;
    const clamped01 = Math.max(0, Math.min(1, raw));
    const targetW = targetWidthSv.value;
    const targetH = targetHeightSv.value;
    if (reduceMotionSv.value) {
      return {
        width: targetW,
        height: targetH,
        borderRadius: PLAYER_CORNER_RADIUS,
        opacity: clamped01,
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
    const currentRadius =
      PLAYER_START_RADIUS + (PLAYER_CORNER_RADIUS - PLAYER_START_RADIUS) * clamped01;
    return {
      width: currentW,
      height: currentH,
      borderRadius: Math.min(currentRadius, Math.min(currentW, currentH) * 0.5),
      opacity: Math.max(0, Math.min(1, clamped01 / 0.25)),
    };
  });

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

  if (isAndroid) {
    return (
      <Animated.View
        pointerEvents={props.open ? "auto" : "none"}
        className="absolute right-3 z-30 overflow-hidden border border-border shadow-md shadow-black/20"
        style={[{ top: props.top, backgroundColor: background }, androidFrameStyle]}
      >
        {/* Keep the WebView pinned at its target size inside the morphing clip to avoid per-frame reflow. */}
        <View style={{ position: "absolute", top: 0, right: 0, width, height }}>
          {innerContent}
        </View>
      </Animated.View>
    );
  }

  return (
    <Animated.View
      entering={PLAYER_ENTERING}
      exiting={PLAYER_EXITING}
      className="absolute right-3 z-30 overflow-hidden rounded-2xl border border-border shadow-md shadow-black/20"
      style={{ top: props.top, width, height, backgroundColor: background }}
    >
      {innerContent}
    </Animated.View>
  );
}
