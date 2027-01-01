import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { createContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import { ThreebotBotDetailSheet } from "./ThreebotBotDetailSheet";
import { ThreebotCompanionStudioSheet } from "./ThreebotCompanionStudioSheet";
import { DEFAULT_THREEBOT_APPEARANCE, type ThreebotAppearanceSpec } from "./threebotAppearance";
import {
  clampThreebotCompanionSize,
  matchThreebotCompanionForThread,
  THREEBOT_COMPANION_DEFAULT_SIZE,
  THREEBOT_COMPANION_MAX_SIZE,
  THREEBOT_COMPANION_MIN_SIZE,
} from "./threebotModel";
import type { EnrichedThreebotBot } from "./threebotTypes";
import { useThreebotGateway } from "./useThreebotGateway";

export interface ThreebotCompanionFeedContextValue {
  readonly enabled: boolean;
  readonly botName: string;
  readonly topClearance: number;
}

export const ThreebotCompanionFeedContext = createContext<ThreebotCompanionFeedContextValue | null>(
  null,
);

const GESTURE_TAP_GUARD_MS = 260;

function createPinchGesture() {
  return Gesture.Pinch();
}

function createPanGesture() {
  return Gesture.Pan();
}

function createLongPressGesture() {
  return Gesture.LongPress();
}

function createTapGesture() {
  return Gesture.Tap();
}

function createCompanionGesture(
  pinch: ReturnType<typeof Gesture.Pinch>,
  pan: ReturnType<typeof Gesture.Pan>,
  longPress: ReturnType<typeof Gesture.LongPress>,
  tap: ReturnType<typeof Gesture.Tap>,
) {
  return Gesture.Race(pinch, pan, longPress, tap);
}

export function useThreebotThreadCompanion(options: {
  readonly enabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gateway = useThreebotGateway({ enabled: options.enabled, autoProbe: false });
  const matchedBot =
    options.enabled && gateway.phase === "connected"
      ? matchThreebotCompanionForThread(gateway.bots, options.environmentId, options.threadId)
      : null;

  const orbSize = clampThreebotCompanionSize(
    gateway.config?.companionSize,
    THREEBOT_COMPANION_DEFAULT_SIZE,
  );
  const botName = matchedBot ? matchedBot.bot.name || matchedBot.bot.slug || "Bot" : "";

  const feedContextValue: ThreebotCompanionFeedContextValue | null = matchedBot
    ? {
        enabled: true,
        botName,
        topClearance: orbSize + 34,
      }
    : null;

  return {
    gateway,
    matchedBot,
    botName,
    orbSize,
    feedContextValue,
  } as const;
}

/**
 * Muse / Dot-inspired centered floating companion pinned cleanly beneath the Thread header.
 * Tracks header height automatically, shows the bot's floating name pill, and supports tap wink,
 * magnetic droplet pull, pinch-to-resize, and long-press Look Studio customization.
 */
export function ThreebotThreadCompanionOverlay(props: {
  readonly topOffset: number;
  readonly activeThreadBusy: boolean;
  readonly gateway: ReturnType<typeof useThreebotGateway>;
  readonly companion: EnrichedThreebotBot;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { gateway, companion } = props;

  const [localOrbSize, setLocalOrbSize] = useState<number | null>(null);
  const [localAppearance, setLocalAppearance] = useState<ThreebotAppearanceSpec | null>(null);
  const [winking, setWinking] = useState(false);
  const [pullGaze, setPullGaze] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);
  const [detailBot, setDetailBot] = useState<EnrichedThreebotBot | null>(null);
  const winkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastGestureEndMsRef = useRef(0);

  const defaultOrbSize = THREEBOT_COMPANION_DEFAULT_SIZE;
  const orbSize = clampThreebotCompanionSize(
    localOrbSize ?? gateway.config?.companionSize,
    defaultOrbSize,
  );
  const appearance =
    localAppearance ??
    companion.bot.appearance ??
    gateway.config?.companionAppearance ??
    DEFAULT_THREEBOT_APPEARANCE;
  const botName = companion.bot.name || companion.bot.slug || gt`Bot`;
  const effectiveActivity = props.activeThreadBusy ? "working" : companion.activity;

  const committedSizeSv = useSharedValue(orbSize);
  const pinchStartSizeSv = useSharedValue(orbSize);
  const liveScaleSv = useSharedValue(1);
  const anchorOffsetYSv = useSharedValue(0);
  const pullXSv = useSharedValue(0);
  const pullYSv = useSharedValue(0);
  const squishXSv = useSharedValue(1);
  const squishYSv = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs committed orb size into Reanimated shared values for pinch gestures
  useLayoutEffect(() => {
    committedSizeSv.set(orbSize);
  }, [committedSizeSv, orbSize]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears wink timeout on unmount
  useEffect(
    () => () => {
      if (winkTimerRef.current) clearTimeout(winkTimerRef.current);
    },
    [],
  );

  const triggerSquish = () => {
    squishXSv.set(
      withSequence(
        withTiming(1.14, { duration: 90 }),
        withSpring(1, { damping: 11, stiffness: 260 }),
      ),
    );
    squishYSv.set(
      withSequence(
        withTiming(0.86, { duration: 90 }),
        withSpring(1, { damping: 11, stiffness: 260 }),
      ),
    );
  };

  const applyOrbSize = useEffectEvent((nextSize: number | null) => {
    const resolved =
      nextSize === null ? null : clampThreebotCompanionSize(nextSize, defaultOrbSize);
    setLocalOrbSize(resolved);
    if (gateway.config) {
      void gateway.updateLocalOptions({ companionSize: resolved });
    }
  });

  const applyAppearance = useEffectEvent((next: ThreebotAppearanceSpec) => {
    setLocalAppearance(next);
    triggerSquish();
    if (gateway.config) {
      void gateway.updateLocalOptions({ companionAppearance: next });
    }
  });

  const markGestureEnded = useEffectEvent(() => {
    lastGestureEndMsRef.current = Date.now();
    setPullGaze(null);
  });

  const updatePullGaze = useEffectEvent((gx: number, gy: number) => {
    setPullGaze({ x: gx, y: gy });
  });

  const commitPinchSize = useEffectEvent((nextSize: number) => {
    lastGestureEndMsRef.current = Date.now();
    void Haptics.selectionAsync();
    applyOrbSize(nextSize);
  });

  const handlePullRelease = useEffectEvent(() => {
    lastGestureEndMsRef.current = Date.now();
    setPullGaze(null);
    void Haptics.selectionAsync();
  });

  const handleTap = useEffectEvent(() => {
    if (Date.now() - lastGestureEndMsRef.current < GESTURE_TAP_GUARD_MS) return;
    void Haptics.selectionAsync();
    triggerSquish();
    setWinking(true);
    if (winkTimerRef.current) clearTimeout(winkTimerRef.current);
    winkTimerRef.current = setTimeout(() => setWinking(false), 320);
  });

  const handleLongPress = useEffectEvent(() => {
    if (Date.now() - lastGestureEndMsRef.current < GESTURE_TAP_GUARD_MS) return;
    void Haptics.selectionAsync();
    triggerSquish();
    setStudioOpen(true);
  });

  const pinchGesture = createPinchGesture()
    .hitSlop(24)
    .onStart(() => {
      cancelAnimation(liveScaleSv);
      cancelAnimation(anchorOffsetYSv);
      pinchStartSizeSv.set(committedSizeSv.value);
    })
    .onUpdate((event) => {
      const raw = pinchStartSizeSv.value * event.scale;
      const visualSize =
        raw < THREEBOT_COMPANION_MIN_SIZE
          ? Math.max(36, THREEBOT_COMPANION_MIN_SIZE - (THREEBOT_COMPANION_MIN_SIZE - raw) * 0.22)
          : raw > THREEBOT_COMPANION_MAX_SIZE
            ? Math.min(
                108,
                THREEBOT_COMPANION_MAX_SIZE + (raw - THREEBOT_COMPANION_MAX_SIZE) * 0.22,
              )
            : raw;
      const base = Math.max(1, committedSizeSv.value);
      liveScaleSv.set(visualSize / base);
      anchorOffsetYSv.set((visualSize - base) / 2);
    })
    .onEnd((event, success) => {
      const nextSize = Math.round(
        Math.min(
          THREEBOT_COMPANION_MAX_SIZE,
          Math.max(THREEBOT_COMPANION_MIN_SIZE, pinchStartSizeSv.value * event.scale),
        ),
      );
      if (success && nextSize !== Math.round(committedSizeSv.value)) {
        committedSizeSv.set(nextSize);
        liveScaleSv.set(1);
        anchorOffsetYSv.set(0);
        runOnJS(commitPinchSize)(nextSize);
        return;
      }
      const spring = { damping: 18, stiffness: 260 };
      liveScaleSv.set(withSpring(1, spring));
      anchorOffsetYSv.set(withSpring(0, spring));
      runOnJS(markGestureEnded)();
    });

  const pullGesture = createPanGesture()
    .minPointers(1)
    .maxPointers(1)
    .minDistance(8)
    .onStart(() => {
      cancelAnimation(pullXSv);
      cancelAnimation(pullYSv);
      cancelAnimation(squishXSv);
      cancelAnimation(squishYSv);
    })
    .onUpdate((event) => {
      const maxPull = 18;
      const tx = Math.max(-maxPull, Math.min(maxPull, event.translationX * 0.34));
      const ty = Math.max(-maxPull, Math.min(maxPull, event.translationY * 0.34));
      pullXSv.set(tx);
      pullYSv.set(ty);
      squishXSv.set(1 + Math.abs(tx) * 0.008 - Math.abs(ty) * 0.004);
      squishYSv.set(1 + Math.abs(ty) * 0.008 - Math.abs(tx) * 0.004);
      runOnJS(updatePullGaze)(
        Math.max(-0.55, Math.min(0.55, tx / maxPull)),
        Math.max(-0.48, Math.min(0.48, ty / maxPull)),
      );
    })
    .onEnd(() => {
      const jellySpring = { damping: 11, stiffness: 220 };
      pullXSv.set(withSpring(0, jellySpring));
      pullYSv.set(withSpring(0, jellySpring));
      squishXSv.set(withSpring(1, jellySpring));
      squishYSv.set(withSpring(1, jellySpring));
      runOnJS(handlePullRelease)();
    });

  const longPressGesture = createLongPressGesture()
    .minDuration(420)
    .maxDistance(10)
    .onStart(() => {
      runOnJS(handleLongPress)();
    });

  const tapGesture = createTapGesture()
    .maxDistance(10)
    .onEnd((_event, success) => {
      if (success) {
        runOnJS(handleTap)();
      }
    });

  const companionGesture = createCompanionGesture(
    pinchGesture,
    pullGesture,
    longPressGesture,
    tapGesture,
  );

  const animatedOrbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: pullXSv.value },
      { translateY: anchorOffsetYSv.value + pullYSv.value },
      { scaleX: liveScaleSv.value * squishXSv.value },
      { scaleY: liveScaleSv.value * squishYSv.value },
    ],
  }));

  return (
    <>
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: props.topOffset,
          left: 0,
          right: 0,
          alignItems: "center",
          zIndex: 82,
        }}
      >
        <GestureDetector gesture={companionGesture}>
          <Animated.View
            accessible
            accessibilityRole="button"
            accessibilityLabel={botName}
            accessibilityHint={gt`Tap to interact, long press to customize companion`}
            style={[{ alignItems: "center" }, animatedOrbStyle]}
          >
            <TamaBotOrb
              baseUrl={gateway.config?.baseUrl}
              cookieHeader={gateway.cookieHeader}
              bot={companion.bot}
              appearance={appearance}
              activity={effectiveActivity}
              winking={winking}
              gazeOffset={pullGaze}
              size={orbSize}
            />
            <View
              pointerEvents="none"
              style={{
                marginTop: -9,
                paddingHorizontal: 13,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: isDark ? "rgba(26, 28, 38, 0.90)" : "rgba(255, 255, 255, 0.92)",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.10)",
                ...(Platform.OS === "ios"
                  ? {
                      shadowColor: "#000000",
                      shadowOffset: { width: 0, height: 3 },
                      shadowOpacity: 0.28,
                      shadowRadius: 6,
                    }
                  : { elevation: 4 }),
              }}
            >
              <Text
                numberOfLines={1}
                className="font-t3-semibold text-xs text-foreground"
                style={{ maxWidth: 160 }}
              >
                {botName}
              </Text>
            </View>
          </Animated.View>
        </GestureDetector>
      </View>

      {gateway.config ? (
        <>
          <ThreebotCompanionStudioSheet
            visible={studioOpen}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            gatewayLabel={gateway.config.label ?? null}
            companion={companion}
            bots={gateway.bots}
            appearance={appearance}
            orbSize={orbSize}
            defaultOrbSize={defaultOrbSize}
            showOpenChat={false}
            onChangeAppearance={applyAppearance}
            onChangeSize={applyOrbSize}
            onClose={() => setStudioOpen(false)}
            onInspectBot={(item) => setDetailBot(item)}
          />
          <ThreebotBotDetailSheet
            bot={detailBot}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            onClose={() => setDetailBot(null)}
            onUpdateBot={gateway.updateBot}
            onDeleteBot={gateway.deleteBot}
            fetchMemory={gateway.fetchBotMemory}
            saveMemory={gateway.saveBotMemory}
            fetchInstructions={gateway.fetchBotInstructions}
            saveInstructions={gateway.saveBotInstructions}
          />
        </>
      ) : null}
    </>
  );
}
