import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import { ThreebotBotDetailSheet } from "./ThreebotBotDetailSheet";
import { ThreebotCreateBotSheet, ThreebotGatewayConnectSheet } from "./ThreebotGatewaySheet";
import {
  clampThreebotCompanionSize,
  selectPrimaryThreebotCompanion,
  THREEBOT_COMPANION_DEFAULT_SIZE,
  THREEBOT_COMPANION_MAX_SIZE,
  THREEBOT_COMPANION_MIN_SIZE,
} from "./threebotModel";
import type {
  EnrichedThreebotBot,
  ThreebotDraftContent,
  ThreebotNeedsYouItem,
  ThreebotReviewedAction,
} from "./threebotTypes";
import { useThreebotGateway } from "./useThreebotGateway";

function DraftReviewModal(props: {
  readonly item: ThreebotNeedsYouItem | null;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly onClose: () => void;
  readonly onDecide: (
    draft: ThreebotReviewedAction,
    decision: "send" | "decline" | "edit",
    content?: ThreebotDraftContent,
  ) => Promise<unknown>;
  readonly onOpenChat: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  if (!props.item) return null;
  return <DraftReviewModalInner key={props.item.id} {...props} item={props.item} />;
}

function DraftReviewModalInner(props: {
  readonly item: ThreebotNeedsYouItem;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly onClose: () => void;
  readonly onDecide: (
    draft: ThreebotReviewedAction,
    decision: "send" | "decline" | "edit",
    content?: ThreebotDraftContent,
  ) => Promise<unknown>;
  readonly onOpenChat: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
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
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={props.onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        className="flex-1 justify-end"
        style={{ backgroundColor: isDark ? "rgba(2, 6, 16, 0.72)" : "rgba(15, 23, 42, 0.45)" }}
      >
        <Pressable
          className="flex-1"
          onPress={props.onClose}
          accessibilityLabel={gt`Close sheet`}
        />
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={28}
          blurRadius={20}
          refraction={0.14}
          shadeColor={isDark ? "rgba(12, 16, 28, 0.94)" : "rgba(248, 250, 252, 0.96)"}
          rimColor={isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)"}
          className="mx-3 mb-3 p-5"
          style={{ paddingBottom: Math.max(insets.bottom, 18), gap: 14 }}
        >
          <View className="flex-row items-center gap-3">
            <TamaBotOrb
              baseUrl={props.baseUrl}
              cookieHeader={props.cookieHeader}
              bot={props.item.bot?.bot}
              activity="needs_you"
              size={42}
            />
            <View className="min-w-0 flex-1">
              <Text className="font-t3-bold text-base text-foreground" numberOfLines={1}>
                {draft
                  ? gt`Send to ${{ recipient: props.item.recipient ?? "" }}`
                  : gt`${{ name: props.item.bot?.bot.name ?? "Bot" }} needs your input`}
              </Text>
              {props.item.bot ? (
                <Text className="text-xs text-foreground-muted">{props.item.bot.bot.name}</Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close`}
              onPress={props.onClose}
              hitSlop={10}
              className="h-9 w-9 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
              }}
            >
              <SymbolView name="xmark" size={16} tintColorClassName="accent-foreground" />
            </Pressable>
          </View>

          {editing && draft ? (
            <TextInput
              value={editedText}
              onChangeText={setEditedText}
              multiline
              textAlignVertical="top"
              className="min-h-[110px] rounded-2xl p-3.5 text-sm leading-5"
              style={{
                color: isDark ? "#FFFFFF" : "#0F172A",
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.14)",
              }}
            />
          ) : (
            <Text
              className="rounded-2xl px-3.5 py-3 text-sm leading-5 text-foreground"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
              }}
            >
              {props.item.preview ?? gt`Waiting for your review.`}
            </Text>
          )}

          {error ? <Text className="text-xs text-danger">{error}</Text> : null}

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
                    onPress={() =>
                      runDecision("edit", { ...draft.content, text: editedText.trim() })
                    }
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
        </GlassSurface>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function CompanionQuickSheet(props: {
  readonly visible: boolean;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly gatewayLabel: string | null;
  readonly companion: EnrichedThreebotBot | null;
  readonly bots: ReadonlyArray<EnrichedThreebotBot>;
  readonly orbSize: number;
  readonly defaultOrbSize: number;
  readonly onChangeSize: (nextSize: number | null) => void;
  readonly onClose: () => void;
  readonly onOpenChat: (item: EnrichedThreebotBot) => void;
  readonly onSelectPrimary: (slug: string) => void;
  readonly onInspectBot: (item: EnrichedThreebotBot) => void;
  readonly onCreateBot: () => void;
  readonly onOpenGateway: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  if (!props.visible || !props.companion) return null;

  const active = props.companion;
  const activeName = active.bot.name || active.bot.slug || "Bot";

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={props.onClose}
    >
      <View
        className="flex-1 justify-end"
        style={{ backgroundColor: isDark ? "rgba(2, 6, 16, 0.68)" : "rgba(15, 23, 42, 0.42)" }}
      >
        <Pressable
          className="flex-1"
          onPress={props.onClose}
          accessibilityLabel={gt`Close sheet`}
        />
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={28}
          blurRadius={20}
          refraction={0.14}
          shadeColor={isDark ? "rgba(12, 16, 28, 0.94)" : "rgba(248, 250, 252, 0.96)"}
          rimColor={isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)"}
          className="mx-3 mb-3 p-5"
          style={{ paddingBottom: Math.max(insets.bottom, 18), gap: 14 }}
        >
          <View className="flex-row items-center gap-3">
            <TamaBotOrb
              baseUrl={props.baseUrl}
              cookieHeader={props.cookieHeader}
              bot={active.bot}
              activity={active.activity}
              size={44}
            />
            <View className="min-w-0 flex-1">
              <Text className="font-t3-bold text-base text-foreground" numberOfLines={1}>
                {activeName}
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {active.bot.label || props.gatewayLabel || gt`Threebot companion`}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close`}
              onPress={props.onClose}
              hitSlop={10}
              className="h-9 w-9 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
              }}
            >
              <SymbolView name="xmark" size={16} tintColorClassName="accent-foreground" />
            </Pressable>
          </View>

          <View className="flex-row flex-wrap items-center gap-2">
            {active.canOpenChat ? (
              <Button
                tone="primary"
                size="compact"
                icon="text.bubble"
                label={gt`Open chat`}
                onPress={() => {
                  props.onClose();
                  props.onOpenChat(active);
                }}
              />
            ) : null}
            <Button
              tone="secondary"
              size="compact"
              icon="slider.horizontal.3"
              label={gt`Edit bot`}
              onPress={() => {
                props.onClose();
                props.onInspectBot(active);
              }}
            />
          </View>

          {props.bots.length > 1 ? (
            <View style={{ gap: 8 }}>
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {gt`Switch companion`}
              </Text>
              <ScrollView
                style={{ maxHeight: 220 }}
                contentContainerStyle={{ gap: 6 }}
                showsVerticalScrollIndicator={false}
              >
                {props.bots.map((item, index) => {
                  const isSelected = item.bot.slug === active.bot.slug;
                  const itemKey = item.bot.slug || item.bot.name || `bot-${index}`;
                  const itemName = item.bot.name || item.bot.slug || "Bot";
                  return (
                    <Pressable
                      key={itemKey}
                      accessibilityRole="button"
                      accessibilityLabel={itemName}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        props.onSelectPrimary(item.bot.slug);
                        props.onClose();
                      }}
                      className="flex-row items-center gap-3 rounded-2xl px-3 py-2.5 active:opacity-80"
                      style={{
                        backgroundColor: isSelected
                          ? isDark
                            ? "rgba(255, 255, 255, 0.11)"
                            : "rgba(15, 23, 42, 0.08)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.04)"
                            : "rgba(15, 23, 42, 0.03)",
                      }}
                    >
                      <TamaBotOrb
                        baseUrl={props.baseUrl}
                        cookieHeader={props.cookieHeader}
                        bot={item.bot}
                        activity={item.activity}
                        size={32}
                      />
                      <View className="min-w-0 flex-1">
                        <Text className="font-t3-medium text-sm text-foreground" numberOfLines={1}>
                          {itemName}
                        </Text>
                        {item.bot.label ? (
                          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                            {item.bot.label}
                          </Text>
                        ) : null}
                      </View>
                      {isSelected ? (
                        <SymbolView
                          name="checkmark"
                          size={15}
                          tintColorClassName="accent-foreground"
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          <View
            className="flex-row items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
            }}
          >
            <View className="min-w-0 flex-1">
              <Text className="text-xs font-t3-medium text-foreground">
                {gt`Icon size · ${{ size: `${props.orbSize}pt` }}`}
              </Text>
              <Text className="text-[11px] text-foreground-muted">
                {gt`Pinch the floating icon to resize`}
              </Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              {props.orbSize !== props.defaultOrbSize ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Reset icon size`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onChangeSize(null);
                  }}
                  className="rounded-full px-2.5 py-1 active:opacity-75"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.09)"
                      : "rgba(15, 23, 42, 0.07)",
                  }}
                >
                  <Text className="text-[11px] font-t3-medium text-foreground">{gt`Reset`}</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Smaller icon`}
                disabled={props.orbSize <= THREEBOT_COMPANION_MIN_SIZE}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onChangeSize(clampThreebotCompanionSize(props.orbSize - 6));
                }}
                className="h-8 w-8 items-center justify-center rounded-full active:opacity-75"
                style={{
                  opacity: props.orbSize <= THREEBOT_COMPANION_MIN_SIZE ? 0.35 : 1,
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.07)",
                }}
              >
                <SymbolView name="minus" size={14} tintColorClassName="accent-foreground" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Larger icon`}
                disabled={props.orbSize >= THREEBOT_COMPANION_MAX_SIZE}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onChangeSize(clampThreebotCompanionSize(props.orbSize + 6));
                }}
                className="h-8 w-8 items-center justify-center rounded-full active:opacity-75"
                style={{
                  opacity: props.orbSize >= THREEBOT_COMPANION_MAX_SIZE ? 0.35 : 1,
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.07)",
                }}
              >
                <SymbolView name="plus" size={14} tintColorClassName="accent-foreground" />
              </Pressable>
            </View>
          </View>

          <View
            className="flex-row items-center justify-between pt-1"
            style={{
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
            }}
          >
            <Button
              tone="text"
              size="compact"
              icon="plus"
              label={gt`New Bot`}
              onPress={() => {
                props.onClose();
                props.onCreateBot();
              }}
            />
            <Button
              tone="text"
              size="compact"
              icon="bolt.circle"
              label={gt`Gateway`}
              onPress={() => {
                props.onClose();
                props.onOpenGateway();
              }}
            />
          </View>
        </GlassSurface>
      </View>
    </Modal>
  );
}

const FLOATING_ORB_SHADOW = StyleSheet.create({
  shell: {
    borderRadius: 999,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.42,
    shadowRadius: 12,
    elevation: 8,
  },
});

const PINCH_TAP_GUARD_MS = 260;

function createPinchGesture() {
  return Gesture.Pinch();
}

/**
 * Floating personal Threebot companion orb pinned below the Chats header's Search & Filter
 * buttons. Stays exclusive to the Chats list, follows scroll, supports pinch-to-resize, and
 * stays invisible when no Threebot gateway is configured or detected.
 */
export function HomeThreebotDock(props: {
  readonly visible: boolean;
  readonly topOffset: number;
  readonly rightOffset?: number;
  readonly defaultSize?: number;
}) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const { connectedEnvironments } = useRemoteConnections();

  const gateway = useThreebotGateway({ enabled: props.visible, autoProbe: true });

  const defaultOrbSize = props.defaultSize ?? THREEBOT_COMPANION_DEFAULT_SIZE;
  const [localOrbSize, setLocalOrbSize] = useState<number | null>(null);
  const orbSize = clampThreebotCompanionSize(
    localOrbSize ?? gateway.config?.companionSize,
    defaultOrbSize,
  );

  const [winkingSlug, setWinkingSlug] = useState<string | null>(null);
  const winkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPinchEndMsRef = useRef(0);
  const [gatewaySheetOpen, setGatewaySheetOpen] = useState(false);
  const [createBotOpen, setCreateBotOpen] = useState(false);
  const [companionSheetOpen, setCompanionSheetOpen] = useState(false);
  const [managedBot, setManagedBot] = useState<EnrichedThreebotBot | null>(null);
  const [reviewItem, setReviewItem] = useState<ThreebotNeedsYouItem | null>(null);
  const [quickConnecting, setQuickConnecting] = useState(false);

  const committedSizeSv = useSharedValue(orbSize);
  const pinchStartSizeSv = useSharedValue(orbSize);
  const liveScaleSv = useSharedValue(1);
  const anchorOffsetXSv = useSharedValue(0);
  const anchorOffsetYSv = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors committed orb diameter into Reanimated shared values for pinch gestures
  useLayoutEffect(() => {
    committedSizeSv.set(orbSize);
  }, [committedSizeSv, orbSize]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the brief tap wink timeout on unmount
  useEffect(
    () => () => {
      if (winkTimerRef.current) clearTimeout(winkTimerRef.current);
    },
    [],
  );

  const markPinchEnded = useEffectEvent(() => {
    lastPinchEndMsRef.current = Date.now();
  });

  const applyOrbSize = useEffectEvent((nextSize: number | null) => {
    const resolved =
      nextSize === null ? null : clampThreebotCompanionSize(nextSize, defaultOrbSize);
    setLocalOrbSize(resolved);
    if (gateway.config) {
      void gateway.updateLocalOptions({ companionSize: resolved });
    }
  });

  const commitPinchSize = useEffectEvent((nextSize: number) => {
    lastPinchEndMsRef.current = Date.now();
    void Haptics.selectionAsync();
    applyOrbSize(nextSize);
  });

  const isPinchTapGuarded = () => Date.now() - lastPinchEndMsRef.current < PINCH_TAP_GUARD_MS;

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
      anchorOffsetXSv.set(-delta);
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
      runOnJS(markPinchEnded)();
    });

  const orbAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: anchorOffsetXSv.value },
      { translateY: anchorOffsetYSv.value },
      { scale: liveScaleSv.value },
    ],
  }));

  const detectedHost = gateway.probedSuggestions.find((item) => item.probe?.reachable) ?? null;
  const primaryCompanion = selectPrimaryThreebotCompanion(
    gateway.bots,
    gateway.config?.primaryBotSlug,
  );
  const otherBotNeedsAttention =
    primaryCompanion !== null &&
    primaryCompanion.activity !== "needs_you" &&
    gateway.needsYouItems.length > 0;

  const openBotChat = (environmentId: EnvironmentId, threadId: ThreadId) => {
    selectDetail({
      name: "Thread",
      params: { environmentId, threadId },
    });
  };

  const triggerWink = (slug: string) => {
    setWinkingSlug(slug);
    if (winkTimerRef.current) clearTimeout(winkTimerRef.current);
    winkTimerRef.current = setTimeout(() => {
      setWinkingSlug((current) => (current === slug ? null : current));
    }, 320);
  };

  const handleBotPress = (item: EnrichedThreebotBot) => {
    void Haptics.selectionAsync();
    triggerWink(item.bot.slug);

    const pendingDraftItem = gateway.needsYouItems.find(
      (entry) => entry.kind === "reviewed_draft" && entry.bot?.bot.slug === item.bot.slug,
    );
    if (pendingDraftItem) {
      setReviewItem(pendingDraftItem);
      return;
    }

    if (item.canOpenChat && item.resolvedEnvironmentId && item.resolvedThreadId) {
      openBotChat(item.resolvedEnvironmentId, item.resolvedThreadId);
      return;
    }

    setManagedBot(item);
  };

  const handleOneTapPair = () => {
    if (!detectedHost || quickConnecting) return;
    void Haptics.selectionAsync();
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

  if (!props.visible) return null;

  const isConnected = gateway.phase === "connected";
  const showAutoConnectOrb = gateway.phase === "unconfigured" && detectedHost !== null;
  const showReconnectOrb =
    gateway.config !== null && (gateway.phase === "auth_required" || gateway.phase === "error");

  if (!isConnected && !showAutoConnectOrb && !showReconnectOrb) {
    return null;
  }

  const rightOffset = props.rightOffset ?? 16;

  return (
    <>
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: props.topOffset,
          right: rightOffset,
          zIndex: 8,
        }}
      >
        <GestureDetector gesture={pinchGesture}>
          <Animated.View style={orbAnimatedStyle}>
            {showAutoConnectOrb && detectedHost ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Connect Threebot on ${{ host: detectedHost.label }}`}
                onPress={() => {
                  if (isPinchTapGuarded()) return;
                  handleOneTapPair();
                }}
                onLongPress={() => {
                  if (isPinchTapGuarded()) return;
                  void Haptics.selectionAsync();
                  setGatewaySheetOpen(true);
                }}
                hitSlop={6}
                style={FLOATING_ORB_SHADOW.shell}
                className="active:opacity-80"
              >
                <View className="relative">
                  <TamaBotOrb expressionOverride="happy" size={orbSize} />
                  {quickConnecting ? (
                    <View className="absolute inset-0 items-center justify-center rounded-full bg-black/50">
                      <AppActivityIndicator size="small" color="#FFFFFF" />
                    </View>
                  ) : null}
                </View>
              </Pressable>
            ) : showReconnectOrb ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Reconnect Threebot gateway`}
                onPress={() => {
                  if (isPinchTapGuarded()) return;
                  void Haptics.selectionAsync();
                  setGatewaySheetOpen(true);
                }}
                onLongPress={() => {
                  if (isPinchTapGuarded()) return;
                  void Haptics.selectionAsync();
                  setGatewaySheetOpen(true);
                }}
                hitSlop={6}
                style={FLOATING_ORB_SHADOW.shell}
                className="active:opacity-80"
              >
                <TamaBotOrb activity="needs_you" size={orbSize} />
              </Pressable>
            ) : isConnected && primaryCompanion ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  primaryCompanion.bot.name || primaryCompanion.bot.slug || gt`Bot`
                }
                accessibilityHint={gt`Tap to open chat, long press to switch or manage companion`}
                onPress={() => {
                  if (isPinchTapGuarded()) return;
                  handleBotPress(primaryCompanion);
                }}
                onLongPress={() => {
                  if (isPinchTapGuarded()) return;
                  void Haptics.selectionAsync();
                  setCompanionSheetOpen(true);
                }}
                hitSlop={6}
                style={FLOATING_ORB_SHADOW.shell}
                className="active:opacity-80"
              >
                <View className="relative">
                  <TamaBotOrb
                    baseUrl={gateway.config?.baseUrl}
                    cookieHeader={gateway.cookieHeader}
                    bot={primaryCompanion.bot}
                    activity={primaryCompanion.activity}
                    winking={winkingSlug === primaryCompanion.bot.slug}
                    size={orbSize}
                  />
                  {otherBotNeedsAttention ? (
                    <View
                      pointerEvents="none"
                      style={{
                        position: "absolute",
                        top: 2,
                        right: 2,
                        width: 11,
                        height: 11,
                        borderRadius: 999,
                        backgroundColor: "#F59E0B",
                        borderWidth: 2,
                        borderColor: "#05070D",
                      }}
                    />
                  ) : null}
                </View>
              </Pressable>
            ) : isConnected ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`New Bot`}
                onPress={() => {
                  if (isPinchTapGuarded()) return;
                  void Haptics.selectionAsync();
                  setCreateBotOpen(true);
                }}
                onLongPress={() => {
                  if (isPinchTapGuarded()) return;
                  void Haptics.selectionAsync();
                  setGatewaySheetOpen(true);
                }}
                hitSlop={6}
                style={FLOATING_ORB_SHADOW.shell}
                className="active:opacity-80"
              >
                <TamaBotOrb expressionOverride="happy" size={orbSize} />
              </Pressable>
            ) : null}
          </Animated.View>
        </GestureDetector>
      </View>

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
        onCreate={gateway.createBot}
      />

      {gateway.config ? (
        <>
          <CompanionQuickSheet
            visible={companionSheetOpen}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            gatewayLabel={gateway.config.label ?? null}
            companion={primaryCompanion}
            bots={gateway.bots}
            orbSize={orbSize}
            defaultOrbSize={defaultOrbSize}
            onChangeSize={applyOrbSize}
            onClose={() => setCompanionSheetOpen(false)}
            onOpenChat={handleBotPress}
            onSelectPrimary={(slug) => {
              void gateway.updateLocalOptions({ primaryBotSlug: slug });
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
            onDeleteBot={gateway.deleteBot}
            fetchMemory={gateway.fetchBotMemory}
            saveMemory={gateway.saveBotMemory}
            fetchInstructions={gateway.fetchBotInstructions}
            saveInstructions={gateway.saveBotInstructions}
          />
          <DraftReviewModal
            item={reviewItem}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            onClose={() => setReviewItem(null)}
            onDecide={gateway.decideDraft}
            onOpenChat={openBotChat}
          />
        </>
      ) : null}
    </>
  );
}
