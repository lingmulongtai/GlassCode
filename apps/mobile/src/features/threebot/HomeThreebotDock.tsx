import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Platform, StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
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

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import { ThreebotBotDetailSheet } from "./ThreebotBotDetailSheet";
import { ThreebotCompanionStudioSheet } from "./ThreebotCompanionStudioSheet";
import { ThreebotCreateBotSheet, ThreebotGatewayConnectSheet } from "./ThreebotGatewaySheet";
import { ThreebotGlassCard, ThreebotGlassSheet } from "./ThreebotGlassSheet";
import { DEFAULT_THREEBOT_APPEARANCE, type ThreebotAppearanceSpec } from "./threebotAppearance";
import { computeCaptainAuraIntensity, resolveCaptainWaveState } from "./threebotCaptains";
import {
  clampThreebotCompanionSize,
  selectPrimaryThreebotCompanion,
  THREEBOT_COMPANION_DEFAULT_SIZE,
  THREEBOT_COMPANION_MAX_SIZE,
  THREEBOT_COMPANION_MIN_SIZE,
} from "./threebotModel";
import {
  computeHomePipBounds,
  computeHomePipSnapTarget,
  pickNextThreebotTapReaction,
  resolveHomePipPosition,
  rubberBandClamp,
  type ThreebotTapReaction,
} from "./threebotPhysics";
import { triggerThreebotTapMotion } from "./threebotTapMotion";
import type {
  EnrichedThreebotBot,
  ThreebotCompanionDockAnchor,
  ThreebotDraftContent,
  ThreebotNeedsYouItem,
  ThreebotReviewedAction,
} from "./threebotTypes";
import { useThreebotGateway } from "./useThreebotGateway";

function DraftReviewModal(props: {
  readonly item: ThreebotNeedsYouItem | null;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly appearance: ThreebotAppearanceSpec;
  readonly onClose: () => void;
  readonly onDecide: (
    draft: ThreebotReviewedAction,
    decision: "send" | "decline" | "edit",
    content?: ThreebotDraftContent,
  ) => Promise<unknown>;
  readonly onOpenChat: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const [lastItem, setLastItem] = useState<ThreebotNeedsYouItem | null>(props.item);
  if (props.item && props.item !== lastItem) {
    setLastItem(props.item);
  }
  const activeItem = props.item ?? lastItem;
  if (!activeItem) return null;
  return (
    <DraftReviewModalInner
      key={activeItem.id}
      {...props}
      visible={props.item !== null}
      item={activeItem}
    />
  );
}

function DraftReviewModalInner(props: {
  readonly visible: boolean;
  readonly item: ThreebotNeedsYouItem;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly appearance: ThreebotAppearanceSpec;
  readonly onClose: () => void;
  readonly onDecide: (
    draft: ThreebotReviewedAction,
    decision: "send" | "decline" | "edit",
    content?: ThreebotDraftContent,
  ) => Promise<unknown>;
  readonly onOpenChat: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const draft = props.item.reviewedAction;

  const [editing, setEditing] = useState(false);
  const [editedText, setEditedText] = useState(draft ? draft.content.text : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runDecision = (
    decision: "send" | "decline" | "edit",
    nextContent?: ThreebotDraftContent,
  ) => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    void props.onDecide(draft, decision, nextContent).then(
      () => {
        setBusy(false);
        if (decision !== "edit") {
          props.onClose();
        } else {
          setEditing(false);
        }
      },
      (caught: unknown) => {
        setBusy(false);
        setError(caught instanceof Error ? caught.message : gt`Action failed.`);
      },
    );
  };

  return (
    <ThreebotGlassSheet
      visible={props.visible}
      onClose={props.onClose}
      title={
        draft
          ? gt`Send to ${{ recipient: props.item.recipient ?? "" }}`
          : gt`${{ name: props.item.bot?.bot.name ?? "Bot" }} needs your input`
      }
      subtitle={props.item.bot?.bot.name}
      detents={[0.48, 0.78]}
      footer={
        <View className="flex-row flex-wrap items-center gap-2">
          {draft ? (
            editing ? (
              <>
                <Button
                  tone="primary"
                  size="compact"
                  label={gt`Save edit`}
                  loading={busy}
                  disabled={!editedText.trim()}
                  onPress={() => runDecision("edit", { ...draft.content, text: editedText.trim() })}
                />
                <Button
                  tone="text"
                  size="compact"
                  label={gt`Cancel`}
                  onPress={() => {
                    setEditedText(draft.content.text);
                    setEditing(false);
                  }}
                />
              </>
            ) : (
              <>
                <Button
                  tone="primary"
                  size="compact"
                  icon="checkmark"
                  label={gt`Send`}
                  loading={busy}
                  onPress={() => runDecision("send")}
                />
                <Button
                  tone="secondary"
                  size="compact"
                  icon="pencil"
                  label={gt`Edit`}
                  disabled={busy}
                  onPress={() => setEditing(true)}
                />
                <Button
                  tone="secondary"
                  size="compact"
                  icon="xmark"
                  label={gt`Not yet`}
                  disabled={busy}
                  onPress={() => runDecision("decline")}
                />
              </>
            )
          ) : null}
          {props.item.bot?.canOpenChat &&
          props.item.bot.resolvedEnvironmentId &&
          props.item.bot.resolvedThreadId ? (
            <Button
              tone={draft ? "text" : "primary"}
              size="compact"
              icon="text.bubble"
              label={gt`Open chat`}
              onPress={() => {
                props.onClose();
                props.onOpenChat(
                  props.item.bot!.resolvedEnvironmentId!,
                  props.item.bot!.resolvedThreadId!,
                );
              }}
            />
          ) : null}
        </View>
      }
    >
      <ThreebotGlassCard className="flex-row items-center gap-3 px-4 py-3">
        <TamaBotOrb
          baseUrl={props.baseUrl}
          cookieHeader={props.cookieHeader}
          bot={props.item.bot?.bot}
          appearance={props.appearance}
          activity="needs_you"
          size={44}
        />
        <View className="min-w-0 flex-1">
          <Text className="font-t3-semibold text-sm text-foreground" numberOfLines={1}>
            {props.item.bot?.bot.name ?? gt`Bot`}
          </Text>
          {props.item.recipient ? (
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {props.item.recipient}
            </Text>
          ) : null}
        </View>
      </ThreebotGlassCard>

      {editing && draft ? (
        <TextInput
          value={editedText}
          onChangeText={setEditedText}
          multiline
          textAlignVertical="top"
          className="min-h-[120px] rounded-2xl p-3.5 text-sm leading-5"
          style={{
            color: isDark ? "#FFFFFF" : "#0F172A",
            backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.14)",
          }}
        />
      ) : (
        <ThreebotGlassCard className="p-4">
          <Text className="text-sm leading-5 text-foreground">
            {props.item.preview ?? gt`Waiting for your review.`}
          </Text>
        </ThreebotGlassCard>
      )}

      {error ? <Text className="text-xs text-danger">{error}</Text> : null}
    </ThreebotGlassSheet>
  );
}

const FLOATING_ORB_SHADOW = StyleSheet.create({
  shell:
    Platform.OS === "ios"
      ? {
          borderRadius: 999,
          shadowColor: "#4C2EFF",
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.36,
          shadowRadius: 12,
        }
      : {
          borderRadius: 999,
        },
});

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

/**
 * Floating personal Threebot companion orb on Chats. Supports unrestricted iOS PiP damped drag
 * with velocity edge-snapping (persisted), pinch-to-resize, randomized multi-expression tap
 * reactions, tap-to-open-chat, and long-press Look Studio & companion switching.
 */
export function HomeThreebotDock(props: {
  readonly visible: boolean;
  readonly topOffset: number;
  readonly rightOffset?: number;
  readonly bottomClearance?: number;
  readonly defaultSize?: number;
  readonly containerWidth?: number | undefined;
  readonly containerHeight?: number | undefined;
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
  const selectDetail = useSelectWorkspaceDetail();
  const { connectedEnvironments } = useRemoteConnections();

  const gateway = useThreebotGateway({
    enabled: props.visible,
    autoProbe: true,
    includeRoutines: false,
  });

  const defaultOrbSize = props.defaultSize ?? THREEBOT_COMPANION_DEFAULT_SIZE;
  const [localOrbSize, setLocalOrbSize] = useState<number | null>(null);
  const [localAppearance, setLocalAppearance] = useState<ThreebotAppearanceSpec | null>(null);
  const [localDock, setLocalDock] = useState<ThreebotCompanionDockAnchor | null>(null);
  const orbSize = clampThreebotCompanionSize(
    localOrbSize ?? gateway.config?.companionSize,
    defaultOrbSize,
  );
  const effectiveDock = localDock ?? gateway.config?.companionDock ?? null;

  const detectedHost = gateway.probedSuggestions.find((item) => item.probe?.reachable) ?? null;
  const primaryCompanion = selectPrimaryThreebotCompanion(
    gateway.bots,
    gateway.config?.primaryBotSlug,
  );
  const appearance =
    localAppearance ??
    primaryCompanion?.bot.appearance ??
    gateway.config?.companionAppearance ??
    DEFAULT_THREEBOT_APPEARANCE;

  const [activeReaction, setActiveReaction] = useState<ThreebotTapReaction | null>(null);
  const [pullGaze, setPullGaze] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReactionIdRef = useRef<string | null>(null);
  const lastGestureEndMsRef = useRef(0);
  const [gatewaySheetOpen, setGatewaySheetOpen] = useState(false);
  const [createBotOpen, setCreateBotOpen] = useState(false);
  const [companionSheetOpen, setCompanionSheetOpen] = useState(false);
  const [managedBot, setManagedBot] = useState<EnrichedThreebotBot | null>(null);
  const [reviewItem, setReviewItem] = useState<ThreebotNeedsYouItem | null>(null);
  const [quickConnecting, setQuickConnecting] = useState(false);

  const edgeInset = props.rightOffset ?? 14;
  const pipBounds = computeHomePipBounds({
    windowWidth: boundsWidth,
    windowHeight: boundsHeight,
    orbSize,
    topOffset: props.topOffset,
    bottomClearance: props.bottomClearance ?? 116,
    edgeInset,
  });
  const restingPos = resolveHomePipPosition(effectiveDock, pipBounds);

  const committedSizeSv = useSharedValue(orbSize);
  const pinchStartSizeSv = useSharedValue(orbSize);
  const liveScaleSv = useSharedValue(1);
  const anchorOffsetXSv = useSharedValue(0);
  const anchorOffsetYSv = useSharedValue(0);
  const dockedSideSv = useSharedValue<"left" | "right">(restingPos.side);
  const posXSv = useSharedValue(restingPos.x);
  const posYSv = useSharedValue(restingPos.y);
  const panStartXSv = useSharedValue(restingPos.x);
  const panStartYSv = useSharedValue(restingPos.y);
  const minXSv = useSharedValue(pipBounds.minX);
  const maxXSv = useSharedValue(pipBounds.maxX);
  const minYSv = useSharedValue(pipBounds.minY);
  const maxYSv = useSharedValue(pipBounds.maxY);
  const squishXSv = useSharedValue(1);
  const squishYSv = useSharedValue(1);
  const hopYSv = useSharedValue(0);
  const rotateDegSv = useSharedValue(0);
  const morphFlashSv = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors committed orb diameter and safe PiP bounds into Reanimated shared values
  useLayoutEffect(() => {
    committedSizeSv.set(orbSize);
    minXSv.set(pipBounds.minX);
    maxXSv.set(pipBounds.maxX);
    minYSv.set(pipBounds.minY);
    maxYSv.set(pipBounds.maxY);
    dockedSideSv.set(restingPos.side);
    posXSv.set(restingPos.x);
    posYSv.set(restingPos.y);
  }, [
    committedSizeSv,
    dockedSideSv,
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
    restingPos.side,
    restingPos.x,
    restingPos.y,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the brief tap reaction timeout on unmount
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

  const triggerSkinMorphPulse = () => {
    triggerThreebotTapMotion("pulse", {
      squishX: squishXSv,
      squishY: squishYSv,
      hopY: hopYSv,
      rotateDeg: rotateDegSv,
    });
    morphFlashSv.set(
      withSequence(withTiming(1, { duration: 130 }), withTiming(0, { duration: 300 })),
    );
  };

  const markGestureEnded = useEffectEvent(() => {
    lastGestureEndMsRef.current = Date.now();
    setPullGaze(null);
  });

  const updatePullGaze = useEffectEvent((gx: number, gy: number) => {
    setPullGaze({ x: gx, y: gy });
  });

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
    triggerSkinMorphPulse();
    if (gateway.config) {
      void gateway.updateLocalOptions({ companionAppearance: next });
    }
  });

  const commitPinchSize = useEffectEvent((nextSize: number) => {
    lastGestureEndMsRef.current = Date.now();
    void Haptics.selectionAsync();
    applyOrbSize(nextSize);
  });

  const commitPipDock = useEffectEvent((side: "left" | "right", yRatio: number) => {
    lastGestureEndMsRef.current = Date.now();
    setPullGaze(null);
    void Haptics.selectionAsync();
    const nextDock: ThreebotCompanionDockAnchor = { side, yRatio };
    setLocalDock(nextDock);
    if (gateway.config) {
      void gateway.updateLocalOptions({ companionDock: nextDock });
    }
  });

  const isGestureTapGuarded = () => Date.now() - lastGestureEndMsRef.current < GESTURE_TAP_GUARD_MS;

  const openBotChat = (environmentId: EnvironmentId, threadId: ThreadId) => {
    selectDetail({
      name: "Thread",
      params: { environmentId, threadId },
    });
  };

  const handleBotPress = (item: EnrichedThreebotBot) => {
    void Haptics.selectionAsync();
    playTapReaction();

    if (item.canOpenChat && item.resolvedEnvironmentId && item.resolvedThreadId) {
      openBotChat(item.resolvedEnvironmentId, item.resolvedThreadId);
      return;
    }

    const pendingDraftItem = gateway.needsYouItems.find(
      (entry) => entry.kind === "reviewed_draft" && entry.bot?.bot.slug === item.bot.slug,
    );
    if (pendingDraftItem) {
      setReviewItem(pendingDraftItem);
      return;
    }

    setCompanionSheetOpen(true);
  };

  const handleOneTapPair = () => {
    if (!detectedHost || quickConnecting) return;
    void Haptics.selectionAsync();
    playTapReaction();
    setQuickConnecting(true);
    void gateway
      .configureGateway({
        url: detectedHost.url,
        label: detectedHost.label,
        environmentId: detectedHost.environmentId,
      })
      .then(
        () => {
          setQuickConnecting(false);
        },
        () => {
          setQuickConnecting(false);
          setGatewaySheetOpen(true);
        },
      );
  };

  const handleOrbTap = useEffectEvent(() => {
    if (isGestureTapGuarded()) return;
    if (gateway.phase === "unconfigured" && detectedHost) {
      handleOneTapPair();
      return;
    }
    if (
      gateway.config !== null &&
      (gateway.phase === "auth_required" || gateway.phase === "error")
    ) {
      void Haptics.selectionAsync();
      playTapReaction();
      setGatewaySheetOpen(true);
      return;
    }
    if (gateway.phase === "connected" && primaryCompanion) {
      handleBotPress(primaryCompanion);
      return;
    }
    if (gateway.phase === "connected") {
      void Haptics.selectionAsync();
      playTapReaction();
      setCreateBotOpen(true);
    }
  });

  const handleOrbLongPress = useEffectEvent(() => {
    if (isGestureTapGuarded()) return;
    void Haptics.selectionAsync();
    triggerThreebotTapMotion("squish", {
      squishX: squishXSv,
      squishY: squishYSv,
      hopY: hopYSv,
      rotateDeg: rotateDegSv,
    });
    if (gateway.phase === "connected" && primaryCompanion) {
      setCompanionSheetOpen(true);
      return;
    }
    setGatewaySheetOpen(true);
  });

  const pinchGesture = createPinchGesture()
    .hitSlop(24)
    .onStart(() => {
      cancelAnimation(liveScaleSv);
      cancelAnimation(anchorOffsetXSv);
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
      const delta = (visualSize - base) / 2;
      anchorOffsetXSv.set(dockedSideSv.value === "left" ? delta : -delta);
      anchorOffsetYSv.set(delta);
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
        anchorOffsetXSv.set(0);
        anchorOffsetYSv.set(0);
        runOnJS(commitPinchSize)(nextSize);
        return;
      }
      const spring = { damping: 18, stiffness: 260 };
      liveScaleSv.set(withSpring(1, spring));
      anchorOffsetXSv.set(withSpring(0, spring));
      anchorOffsetYSv.set(withSpring(0, spring));
      runOnJS(markGestureEnded)();
    });

  // Unrestricted iOS PiP damped drag: tracks finger smoothly across the viewport, rubber-bands
  // past screen margins, projects momentum on release, and docks softly onto left/right edges.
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
      const target = computeHomePipSnapTarget({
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
      dockedSideSv.set(target.side);
      posXSv.set(withSpring(target.x, PIP_SPRING));
      posYSv.set(withSpring(target.y, PIP_SPRING));
      squishXSv.set(withSpring(1, { damping: 14, stiffness: 260 }));
      squishYSv.set(withSpring(1, { damping: 14, stiffness: 260 }));
      runOnJS(commitPipDock)(target.side, target.yRatio);
    });

  const longPressGesture = createLongPressGesture()
    .minDuration(420)
    .maxDistance(10)
    .onStart(() => {
      runOnJS(handleOrbLongPress)();
    });

  const tapGesture = createTapGesture()
    .maxDistance(10)
    .onEnd((_event, success) => {
      if (success) {
        runOnJS(handleOrbTap)();
      }
    });

  const companionGesture = createCompanionGesture(
    pinchGesture,
    panGesture,
    longPressGesture,
    tapGesture,
  );

  const orbAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: posXSv.value + anchorOffsetXSv.value },
      { translateY: posYSv.value + anchorOffsetYSv.value + hopYSv.value },
      { rotate: `${rotateDegSv.value}deg` },
      { scaleX: liveScaleSv.value * squishXSv.value },
      { scaleY: liveScaleSv.value * squishYSv.value },
    ],
  }));

  const morphSheenStyle = useAnimatedStyle(() => ({
    opacity: morphFlashSv.value * 0.65,
  }));

  const otherBotNeedsAttention =
    primaryCompanion !== null &&
    primaryCompanion.activity !== "needs_you" &&
    gateway.needsYouItems.length > 0;

  if (!props.visible) return null;

  const isConnected = gateway.phase === "connected";
  const showAutoConnectOrb = gateway.phase === "unconfigured" && detectedHost !== null;
  const showReconnectOrb =
    gateway.config !== null && (gateway.phase === "auth_required" || gateway.phase === "error");

  if (!isConnected && !showAutoConnectOrb && !showReconnectOrb) {
    return null;
  }

  const orbAccessibilityLabel =
    showAutoConnectOrb && detectedHost
      ? gt`Connect Threebot on ${{ host: detectedHost.label }}`
      : showReconnectOrb
        ? gt`Reconnect Threebot gateway`
        : isConnected && primaryCompanion
          ? primaryCompanion.bot.name || primaryCompanion.bot.slug || gt`Bot`
          : gt`New Bot`;

  return (
    <>
      <Animated.View
        style={[
          {
            position: "absolute",
            top: 0,
            left: 0,
            zIndex: 8,
          },
          FLOATING_ORB_SHADOW.shell,
          orbAnimatedStyle,
        ]}
      >
        <GestureDetector gesture={companionGesture}>
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={orbAccessibilityLabel}
            accessibilityHint={
              isConnected && primaryCompanion
                ? gt`Tap to open chat, drag to reposition, long press to switch or manage companion`
                : undefined
            }
          >
            {showAutoConnectOrb && detectedHost ? (
              <View className="relative">
                <TamaBotOrb
                  appearance={appearance}
                  expressionOverride={activeReaction?.expression ?? "happy"}
                  gazeOffset={pullGaze}
                  size={orbSize}
                />
                {quickConnecting ? (
                  <View className="absolute inset-0 items-center justify-center rounded-full bg-black/45">
                    <AppActivityIndicator size="small" color="#FFFFFF" />
                  </View>
                ) : null}
              </View>
            ) : showReconnectOrb ? (
              <TamaBotOrb
                appearance={appearance}
                activity="needs_you"
                expressionOverride={activeReaction?.expression}
                gazeOffset={pullGaze}
                size={orbSize}
              />
            ) : isConnected && primaryCompanion ? (
              <View className="relative">
                <TamaBotOrb
                  baseUrl={gateway.config?.baseUrl}
                  cookieHeader={gateway.cookieHeader}
                  bot={primaryCompanion.bot}
                  appearance={appearance}
                  activity={primaryCompanion.activity}
                  waveState={resolveCaptainWaveState({
                    activity: primaryCompanion.activity,
                    activeThreadCount: gateway.activeWorkingCount,
                    quietHoursActive: gateway.quietHoursActive,
                  })}
                  auraIntensity={computeCaptainAuraIntensity(
                    gateway.activeWorkingCount,
                    primaryCompanion.activity,
                  )}
                  expressionOverride={activeReaction?.expression}
                  gazeOffset={pullGaze}
                  size={orbSize}
                />
                <Animated.View
                  pointerEvents="none"
                  style={[
                    {
                      position: "absolute",
                      inset: 4,
                      borderRadius: 999,
                      backgroundColor: "#FFFFFF",
                    },
                    morphSheenStyle,
                  ]}
                />
                {otherBotNeedsAttention ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      top: 4,
                      right: 4,
                      width: 11,
                      height: 11,
                      borderRadius: 999,
                      backgroundColor: "#F59E0B",
                      borderWidth: 2,
                      borderColor: "#1B124A",
                    }}
                  />
                ) : null}
              </View>
            ) : isConnected ? (
              <TamaBotOrb
                appearance={appearance}
                expressionOverride={activeReaction?.expression ?? "happy"}
                gazeOffset={pullGaze}
                size={orbSize}
              />
            ) : null}
          </View>
        </GestureDetector>
      </Animated.View>

      <ThreebotGatewayConnectSheet
        visible={gatewaySheetOpen}
        onClose={() => setGatewaySheetOpen(false)}
        config={gateway.config}
        suggestions={gateway.suggestions}
        connectedEnvironments={connectedEnvironments}
        onConnect={gateway.configureGateway}
        onDisconnect={gateway.disconnectGateway}
      />

      <ThreebotCreateBotSheet
        visible={createBotOpen}
        onClose={() => setCreateBotOpen(false)}
        machines={gateway.machines}
        connectedEnvironments={connectedEnvironments}
        gatewayEnvironmentId={gateway.resolvedGatewayEnvironmentId}
        gatewayLabel={gateway.config?.label ?? null}
        onCreate={gateway.createBot}
        fetchAdoptableProjects={gateway.fetchAdoptableProjects}
        onAdoptProject={gateway.adoptProjectAsBot}
      />

      {gateway.config ? (
        <>
          <ThreebotCompanionStudioSheet
            visible={companionSheetOpen}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            gatewayLabel={gateway.config.label ?? null}
            companion={primaryCompanion}
            bots={gateway.bots}
            appearance={appearance}
            orbSize={orbSize}
            defaultOrbSize={defaultOrbSize}
            quietHours={gateway.config.quietHours}
            escalationLadderEnabled={gateway.config.escalationLadderEnabled}
            onChangeQuietHours={(next) => {
              void gateway.updateLocalOptions({ quietHours: next });
            }}
            onChangeEscalationLadder={(enabled) => {
              void gateway.updateLocalOptions({ escalationLadderEnabled: enabled });
            }}
            onChangeAppearance={applyAppearance}
            onChangeSize={applyOrbSize}
            onClose={() => setCompanionSheetOpen(false)}
            onOpenChat={handleBotPress}
            onSelectPrimary={(slug) => {
              void gateway.setMainBot(slug);
            }}
            onInspectBot={(item) => setManagedBot(item)}
            onCreateBot={() => setCreateBotOpen(true)}
            onOpenGateway={() => setGatewaySheetOpen(true)}
          />
          <ThreebotBotDetailSheet
            bot={managedBot}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            onClose={() => setManagedBot(null)}
            onOpenChat={
              managedBot?.canOpenChat &&
              managedBot.resolvedEnvironmentId &&
              managedBot.resolvedThreadId
                ? () => openBotChat(managedBot.resolvedEnvironmentId!, managedBot.resolvedThreadId!)
                : undefined
            }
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
          <DraftReviewModal
            item={reviewItem}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            appearance={appearance}
            onClose={() => setReviewItem(null)}
            onDecide={gateway.decideDraft}
            onOpenChat={openBotChat}
          />
        </>
      ) : null}
    </>
  );
}
