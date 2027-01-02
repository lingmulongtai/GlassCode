import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { createContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Platform, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import { ThreebotBotDetailSheet } from "./ThreebotBotDetailSheet";
import { ThreebotCompanionStudioSheet } from "./ThreebotCompanionStudioSheet";
import { DEFAULT_THREEBOT_APPEARANCE, type ThreebotAppearanceSpec } from "./threebotAppearance";
import { computeCaptainAuraIntensity, resolveCaptainWaveState } from "./threebotCaptains";
import {
  clampThreebotCompanionSize,
  matchThreebotCompanionForThread,
  THREEBOT_COMPANION_DEFAULT_SIZE,
  THREEBOT_COMPANION_MAX_SIZE,
  THREEBOT_COMPANION_MIN_SIZE,
} from "./threebotModel";
import {
  computeHomePipBounds,
  computeThreadPipSnapTarget,
  pickNextThreebotTapReaction,
  rubberBandClamp,
  type ThreebotTapReaction,
} from "./threebotPhysics";
import { triggerThreebotTapMotion } from "./threebotTapMotion";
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

const GESTURE_TAP_GUARD_MS = 240;
const PIP_SPRING = { damping: 20, stiffness: 240, mass: 0.9 } as const;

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
  const gateway = useThreebotGateway({
    enabled: options.enabled,
    autoProbe: false,
    includeThreadShells: false,
    includeRoutines: false,
  });
  // Match synchronously against live or cached gateway bots on frame 0 so opening a Threebot
  // thread never flashes regular non-bubble layout while the gateway refreshes.
  const matchedBot =
    options.enabled && gateway.bots.length > 0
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
        topClearance: orbSize + 36,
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
 * Muse / Dot-inspired floating companion inside a Threebot thread. Starts centered beneath the
 * Thread header, supports unrestricted iOS PiP damped drag + left/center/right edge snapping,
 * pinch-to-resize, randomized multi-expression tap reactions, and long-press Look Studio.
 */
export function ThreebotThreadCompanionOverlay(props: {
  readonly topOffset: number;
  readonly bottomClearance?: number;
  readonly containerWidth?: number | undefined;
  readonly containerHeight?: number | undefined;
  readonly activeThreadBusy: boolean;
  readonly gateway: ReturnType<typeof useThreebotGateway>;
  readonly companion: EnrichedThreebotBot;
  readonly onQuickReply?: (prompt: string) => void;
}) {
  const gt = useGT();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const boundsWidth =
    typeof props.containerWidth === "number" && props.containerWidth > 0
      ? props.containerWidth
      : windowWidth;
  const boundsHeight =
    typeof props.containerHeight === "number" && props.containerHeight > 0
      ? props.containerHeight
      : windowHeight;
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { gateway, companion } = props;

  const [localOrbSize, setLocalOrbSize] = useState<number | null>(null);
  const [localAppearance, setLocalAppearance] = useState<ThreebotAppearanceSpec | null>(null);
  const [activeReaction, setActiveReaction] = useState<ThreebotTapReaction | null>(null);
  const [pullGaze, setPullGaze] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);
  const [detailBot, setDetailBot] = useState<EnrichedThreebotBot | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReactionIdRef = useRef<string | null>(null);
  const lastGestureEndMsRef = useRef(0);
  const dockSlotRef = useRef<"left" | "center" | "right">("center");

  const defaultOrbSize = THREEBOT_COMPANION_DEFAULT_SIZE;
  const orbSize = clampThreebotCompanionSize(
    localOrbSize ?? gateway.config?.companionSize,
    defaultOrbSize,
  );
  const pillWidth = Math.max(orbSize, 92);
  const totalHeight = orbSize + 24;
  const appearance =
    localAppearance ??
    companion.bot.appearance ??
    gateway.config?.companionAppearance ??
    DEFAULT_THREEBOT_APPEARANCE;
  const botName = companion.bot.name || companion.bot.slug || gt`Bot`;
  const effectiveActivity = props.activeThreadBusy ? "working" : companion.activity;
  const captainWaveState = resolveCaptainWaveState({
    activity: effectiveActivity,
    activeThreadCount: gateway.activeWorkingCount + (props.activeThreadBusy ? 1 : 0),
    quietHoursActive: gateway.quietHoursActive,
  });
  const captainAuraIntensity = computeCaptainAuraIntensity(
    gateway.activeWorkingCount + (props.activeThreadBusy ? 1 : 0),
    effectiveActivity,
  );

  const pipBounds = computeHomePipBounds({
    windowWidth: boundsWidth,
    windowHeight: boundsHeight,
    orbSize: pillWidth,
    topOffset: props.topOffset,
    bottomClearance: (props.bottomClearance ?? 120) + Math.max(0, totalHeight - pillWidth),
    edgeInset: 10,
  });
  const initialCenterX = (pipBounds.minX + pipBounds.maxX) * 0.5;

  const committedSizeSv = useSharedValue(orbSize);
  const pinchStartSizeSv = useSharedValue(orbSize);
  const liveScaleSv = useSharedValue(1);
  const anchorOffsetYSv = useSharedValue(0);
  const posXSv = useSharedValue(initialCenterX);
  const posYSv = useSharedValue(pipBounds.minY);
  const panStartXSv = useSharedValue(initialCenterX);
  const panStartYSv = useSharedValue(pipBounds.minY);
  const minXSv = useSharedValue(pipBounds.minX);
  const maxXSv = useSharedValue(pipBounds.maxX);
  const minYSv = useSharedValue(pipBounds.minY);
  const maxYSv = useSharedValue(pipBounds.maxY);
  const squishXSv = useSharedValue(1);
  const squishYSv = useSharedValue(1);
  const hopYSv = useSharedValue(0);
  const rotateDegSv = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs committed orb size and viewport PiP bounds into Reanimated shared values
  useLayoutEffect(() => {
    committedSizeSv.set(orbSize);
    minXSv.set(pipBounds.minX);
    maxXSv.set(pipBounds.maxX);
    minYSv.set(pipBounds.minY);
    maxYSv.set(pipBounds.maxY);
    if (dockSlotRef.current === "center") {
      posXSv.set((pipBounds.minX + pipBounds.maxX) * 0.5);
      posYSv.set(pipBounds.minY);
    } else {
      const targetX = dockSlotRef.current === "left" ? pipBounds.minX : pipBounds.maxX;
      posXSv.set(targetX);
      posYSv.set(Math.max(pipBounds.minY, Math.min(pipBounds.maxY, posYSv.value)));
    }
  }, [
    committedSizeSv,
    maxXSv,
    maxYSv,
    minXSv,
    minYSv,
    orbSize,
    pipBounds.maxX,
    pipBounds.maxY,
    pipBounds.minX,
    pipBounds.minY,
    posXSv,
    posYSv,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears active reaction timeout on unmount
  useEffect(
    () => () => {
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    },
    [],
  );

  const playTapReaction = () => {
    const next = pickNextThreebotTapReaction(lastReactionIdRef.current);
    lastReactionIdRef.current = next.id;
    setActiveReaction(next);
    triggerThreebotTapMotion(next.motion, {
      squishX: squishXSv,
      squishY: squishYSv,
      hopY: hopYSv,
      rotateDeg: rotateDegSv,
    });
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = setTimeout(() => {
      setActiveReaction((current) => (current?.id === next.id ? null : current));
    }, next.durationMs);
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
    triggerThreebotTapMotion("pulse", {
      squishX: squishXSv,
      squishY: squishYSv,
      hopY: hopYSv,
      rotateDeg: rotateDegSv,
    });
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

  const handleDockSettled = useEffectEvent((slot: "left" | "center" | "right") => {
    dockSlotRef.current = slot;
    lastGestureEndMsRef.current = Date.now();
    setPullGaze(null);
    void Haptics.selectionAsync();
  });

  const handleTap = useEffectEvent(() => {
    if (Date.now() - lastGestureEndMsRef.current < GESTURE_TAP_GUARD_MS) return;
    void Haptics.selectionAsync();
    playTapReaction();
  });

  const handleLongPress = useEffectEvent(() => {
    if (Date.now() - lastGestureEndMsRef.current < GESTURE_TAP_GUARD_MS) return;
    void Haptics.selectionAsync();
    triggerThreebotTapMotion("squish", {
      squishX: squishXSv,
      squishY: squishYSv,
      hopY: hopYSv,
      rotateDeg: rotateDegSv,
    });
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

  const panGesture = createPanGesture()
    .minPointers(1)
    .maxPointers(1)
    .minDistance(6)
    .onStart(() => {
      cancelAnimation(posXSv);
      cancelAnimation(posYSv);
      cancelAnimation(squishXSv);
      cancelAnimation(squishYSv);
      panStartXSv.set(posXSv.value);
      panStartYSv.set(posYSv.value);
    })
    .onUpdate((event) => {
      const rawX = panStartXSv.value + event.translationX;
      const rawY = panStartYSv.value + event.translationY;
      const nextX = rubberBandClamp(rawX, minXSv.value, maxXSv.value, 220);
      const nextY = rubberBandClamp(rawY, minYSv.value, maxYSv.value, 260);
      posXSv.set(nextX);
      posYSv.set(nextY);
      const vxStretch = Math.min(0.08, Math.abs(event.velocityX) / 8000);
      const vyStretch = Math.min(0.08, Math.abs(event.velocityY) / 8000);
      squishXSv.set(1 + vxStretch - vyStretch * 0.45);
      squishYSv.set(1 + vyStretch - vxStretch * 0.45);
      const gazeX = Math.max(-0.55, Math.min(0.55, event.velocityX / 1100));
      const gazeY = Math.max(-0.48, Math.min(0.48, event.velocityY / 1100));
      runOnJS(updatePullGaze)(gazeX, gazeY);
    })
    .onEnd((event) => {
      const target = computeThreadPipSnapTarget({
        x: posXSv.value,
        y: posYSv.value,
        vx: event.velocityX,
        vy: event.velocityY,
        bounds: {
          minX: minXSv.value,
          maxX: maxXSv.value,
          minY: minYSv.value,
          maxY: maxYSv.value,
        },
      });
      posXSv.set(withSpring(target.x, PIP_SPRING));
      posYSv.set(withSpring(target.y, PIP_SPRING));
      squishXSv.set(withSpring(1, { damping: 14, stiffness: 260 }));
      squishYSv.set(withSpring(1, { damping: 14, stiffness: 260 }));
      runOnJS(handleDockSettled)(target.slot);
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
    panGesture,
    longPressGesture,
    tapGesture,
  );

  const animatedOrbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: posXSv.value },
      { translateY: posYSv.value + anchorOffsetYSv.value + hopYSv.value },
      { rotate: `${rotateDegSv.value}deg` },
      { scaleX: liveScaleSv.value * squishXSv.value },
      { scaleY: liveScaleSv.value * squishYSv.value },
    ],
  }));

  return (
    <>
      <Animated.View
        pointerEvents="box-none"
        style={[
          {
            position: "absolute",
            top: 0,
            left: 0,
            width: pillWidth,
            alignItems: "center",
            zIndex: 82,
          },
          animatedOrbStyle,
        ]}
      >
        <GestureDetector gesture={companionGesture}>
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={botName}
            accessibilityHint={gt`Tap to interact, drag to reposition, long press to customize companion`}
            style={{ alignItems: "center" }}
          >
            <TamaBotOrb
              baseUrl={gateway.config?.baseUrl}
              cookieHeader={gateway.cookieHeader}
              bot={companion.bot}
              appearance={appearance}
              activity={effectiveActivity}
              waveState={captainWaveState}
              auraIntensity={captainAuraIntensity}
              expressionOverride={activeReaction?.expression}
              gazeOffset={pullGaze}
              size={orbSize}
            />
            <GlassSurface
              pointerEvents="none"
              tuningGroup="controls"
              backdropChannel="content"
              forceNested={false}
              sampleSiblingScopes
              cornerRadius={999}
              blurRadius={6}
              refraction={0.34}
              dispersion={0.32}
              bendReachScale={1.6}
              shaderRimShine={0.22}
              tintColor={isDark ? "rgba(14, 18, 30, 0.34)" : "rgba(255, 255, 255, 0.56)"}
              fallbackColor={isDark ? "rgba(20, 24, 36, 0.84)" : "rgba(255, 255, 255, 0.90)"}
              rimColor={isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(15, 23, 42, 0.14)"}
              style={{
                marginTop: -9,
                paddingHorizontal: 13,
                paddingVertical: 4,
                ...(Platform.OS === "ios"
                  ? {
                      shadowColor: "#000000",
                      shadowOffset: { width: 0, height: 3 },
                      shadowOpacity: 0.22,
                      shadowRadius: 6,
                    }
                  : { elevation: 3 }),
              }}
            >
              <Text
                numberOfLines={1}
                className="font-t3-semibold text-xs text-foreground"
                style={{ maxWidth: 160 }}
              >
                {botName}
              </Text>
            </GlassSurface>
          </View>
        </GestureDetector>
      </Animated.View>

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
            quietHours={gateway.config.quietHours}
            escalationLadderEnabled={gateway.config.escalationLadderEnabled}
            onChangeQuietHours={(next) => {
              void gateway.updateLocalOptions({ quietHours: next });
            }}
            onChangeEscalationLadder={(enabled) => {
              void gateway.updateLocalOptions({ escalationLadderEnabled: enabled });
            }}
            onQuickReply={props.onQuickReply}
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
            onSetMainBot={gateway.setMainBot}
            onDeleteBot={gateway.deleteBot}
            fetchOpenTasks={gateway.fetchBotOpenTasks}
            updateOpenTask={gateway.updateBotOpenTask}
            fetchMemory={gateway.fetchBotMemory}
            saveMemory={gateway.saveBotMemory}
            tidyMemory={gateway.tidyBotMemory}
            fetchInstructions={gateway.fetchBotInstructions}
            saveInstructions={gateway.saveBotInstructions}
          />
        </>
      ) : null}
    </>
  );
}
