import { useAtomValue } from "@effect/atom-react";
import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@t3tools/client-runtime/model-traits";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig as T3ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";
import { resolveModelPreferences } from "@t3tools/shared/serverSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import {
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import {
  AndroidAnchoredMenuContent,
  AndroidAnchoredMenuGlass,
  AndroidAnchoredMenuSurface,
  type AndroidAnchoredMenuCloseReason,
} from "../../components/ui/AndroidAnchoredMenuMotion.android";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EnergyGlow } from "../../components/ui/EnergyGlow";
import { GLASS_MORPH_CONSTANTS } from "../../components/ui/glassMorph";
import { IosAnchoredPopoverSurface } from "../../components/ui/IosAnchoredPopoverSurface";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { cn } from "../../lib/cn";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuTransformOrigin,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { buildModelOptions, serverConfigForCwd, type ModelOption } from "../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import { WindowHingeContext } from "../../native/window-hinge-context";
import { mobilePreferencesAtom } from "../../state/preferences";
import {
  comboMatchesSelections,
  comboMatchesSelectionsExact,
  compareModelKey,
  formatCompareSelectionEffortSummary,
} from "../compare/compareLogic";
import { MAX_PARALLEL_COMPARE_MODELS, type SavedModelCombo } from "../compare/compareMode.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  classifyOptionPillEffect,
  EFFORT_PALETTE,
  FAST_ENERGY_COLORS,
  ULTRACODE_RAINBOW_COLORS,
  type OptionPillEffectKind,
} from "./effortEnergy";
import { EffortSparkBurst, EffortStepBar, resolveEffortBarStopIndex } from "./EffortStepBar";
import { selectableChoices } from "./thread-settings-options";

export { resolveEffortBarStopIndex };

const SCREEN_MARGIN = 12;
const ANCHOR_GAP = Platform.OS === "ios" ? 6 : 8;
const POPOVER_DESIRED_WIDTH = 312;
const POPOVER_CORNER_RADIUS =
  Platform.OS === "ios" ? 24 : GLASS_MORPH_CONSTANTS.defaultMenuCornerRadius;
const ALL_MODELS_HIGHLIGHT_KEY = "__all_models__";
const FALLBACK_MODEL_LIMIT = 6;
const PILL_BORDER_WIDTH = 1.5;
const PILL_SWEEP_WIDTH = 52;
const FAST_STREAKS = [
  { topRatio: 0.24, width: 22, delay: 0 },
  { topRatio: 0.52, width: 30, delay: 0.1 },
  { topRatio: 0.78, width: 18, delay: 0.18 },
] as const;

const EMPTY_MODEL_FAVORITES: ReadonlyArray<{
  readonly provider: ProviderInstanceId;
  readonly model: string;
}> = [];
const EMPTY_COMPARE_MODELS: ReadonlyArray<ModelSelection> = [];
const EMPTY_SAVED_COMBOS: ReadonlyArray<SavedModelCombo> = [];

function mergeActiveCompareOptions(
  models: ReadonlyArray<ModelOption>,
  allOptions: ReadonlyArray<ModelOption>,
  activeCompareModels: ReadonlyArray<ModelSelection>,
): ReadonlyArray<ModelOption> {
  if (activeCompareModels.length < 2) {
    return models;
  }
  const seenKeys = new Set(models.map((option) => compareModelKey(option.selection)));
  const extras: ModelOption[] = [];
  for (const selection of activeCompareModels) {
    const key = compareModelKey(selection);
    if (seenKeys.has(key)) continue;
    const match = allOptions.find((option) => compareModelKey(option.selection) === key);
    if (match) {
      seenKeys.add(key);
      extras.push(match);
    }
  }
  return extras.length > 0 ? [...models, ...extras] : models;
}

let nextPopoverSessionId = 0;

function allocatePopoverSessionId() {
  nextPopoverSessionId += 1;
  return nextPopoverSessionId;
}

type AnchorSnapshot = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly keyboardWasVisible: boolean;
};

type OverlayFrame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type PopoverState =
  | { readonly phase: "closed"; readonly sessionId: number }
  | { readonly phase: "pending"; readonly sessionId: number }
  | {
      readonly phase: "open" | "closing";
      readonly sessionId: number;
      readonly anchor: AnchorSnapshot;
      readonly overlay: OverlayFrame | null;
      readonly closeReason: AndroidAnchoredMenuCloseReason;
      readonly highlightedKey: string | null;
    };

export type QuickPopoverModelsResolution = {
  readonly allOptions: ReadonlyArray<ModelOption>;
  readonly models: ReadonlyArray<ModelOption>;
  readonly hasFavorites: boolean;
};

function isAvailableQuickModel(option: ModelOption): boolean {
  if (option.isUnavailable || option.isHidden) {
    return false;
  }
  return !option.providerSubProviders?.some(
    (subProvider) =>
      subProvider.name === option.subtitle && subProvider.unavailableReason !== undefined,
  );
}

/**
 * Resolves the compact quick-popover model list: available user favorites (in order) plus the
 * active model if not favorited, falling back to active + default models per provider (up to 6).
 */
export function resolveQuickPopoverModels(input: {
  readonly serverConfig: T3ServerConfig | null | undefined;
  readonly cwd: string | null;
  readonly currentModelSelection: ModelSelection | null;
  readonly lockedProviderInstanceId?: ModelSelection["instanceId"];
  readonly projectId: ProjectId | null;
  readonly legacyFavorites?: ReadonlyArray<{
    readonly provider: ProviderInstanceId;
    readonly model: string;
  }>;
}): QuickPopoverModelsResolution {
  const allOptions = buildModelOptions(
    serverConfigForCwd(input.serverConfig, input.cwd),
    input.currentModelSelection,
    input.lockedProviderInstanceId,
    input.projectId,
  );
  const optionByKey = new Map<string, ModelOption>();
  for (const option of allOptions) {
    optionByKey.set(option.key, option);
  }

  const currentKey = input.currentModelSelection
    ? `${input.currentModelSelection.instanceId}:${input.currentModelSelection.model}`
    : null;
  const currentOption = currentKey ? (optionByKey.get(currentKey) ?? null) : null;

  const favorites = resolveModelPreferences(
    input.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    { favorites: input.legacyFavorites ?? EMPTY_MODEL_FAVORITES },
  ).favorites;

  const favoriteModels: ModelOption[] = [];
  const seenFavoriteKeys = new Set<string>();
  for (const favorite of favorites) {
    const key = `${favorite.provider}:${favorite.model}`;
    const option = optionByKey.get(key);
    if (!option || !isAvailableQuickModel(option) || seenFavoriteKeys.has(key)) {
      continue;
    }
    seenFavoriteKeys.add(key);
    favoriteModels.push(option);
  }

  if (favoriteModels.length > 0) {
    const models =
      currentOption && !seenFavoriteKeys.has(currentOption.key)
        ? [currentOption, ...favoriteModels]
        : favoriteModels;
    return { allOptions, models, hasFavorites: true };
  }

  const fallback: ModelOption[] = [];
  const seenFallbackKeys = new Set<string>();
  const pushFallback = (option: ModelOption | undefined | null) => {
    if (!option || seenFallbackKeys.has(option.key) || fallback.length >= FALLBACK_MODEL_LIMIT) {
      return;
    }
    seenFallbackKeys.add(option.key);
    fallback.push(option);
  };

  pushFallback(currentOption);

  const providersInOrder: string[] = [];
  const providerOptions = new Map<string, ModelOption[]>();
  for (const option of allOptions) {
    if (!isAvailableQuickModel(option)) {
      continue;
    }
    const existing = providerOptions.get(option.providerKey);
    if (existing) {
      existing.push(option);
    } else {
      providersInOrder.push(option.providerKey);
      providerOptions.set(option.providerKey, [option]);
    }
  }

  for (const providerKey of providersInOrder) {
    if (fallback.length >= FALLBACK_MODEL_LIMIT) {
      break;
    }
    const candidates = providerOptions.get(providerKey) ?? [];
    const defaultCandidate =
      candidates.find((option) => option.isDefault) ??
      candidates.find((option) => !option.isLegacy) ??
      candidates[0];
    pushFallback(defaultCandidate);
  }

  for (const option of allOptions) {
    if (fallback.length >= FALLBACK_MODEL_LIMIT) {
      break;
    }
    if (!option.isLegacy && isAvailableQuickModel(option)) {
      pushFallback(option);
    }
  }

  return { allOptions, models: fallback, hasFavorites: false };
}

/** Applies a quick-popover select or boolean option change via the shared trait pipeline. */
export function resolveQuickOptionChange(input: {
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly prompt: string;
  readonly id: string;
  readonly value: string | boolean;
}): {
  readonly options: ReadonlyArray<ProviderOptionSelection>;
  readonly nextPrompt: string | null;
} | null {
  const descriptor = input.descriptors.find((entry) => entry.id === input.id);
  if (!descriptor) {
    return null;
  }
  if (descriptor.type === "select") {
    if (typeof input.value !== "string") {
      return null;
    }
    const promptTraits = getPromptControlledTraits(input.descriptors, input.prompt);
    const change = getTraitSelectChange(
      { ...promptTraits, descriptors: input.descriptors },
      descriptor,
      input.prompt,
      input.value,
    );
    if (!change) {
      return null;
    }
    return {
      options: change.modelOptions ?? [],
      nextPrompt: change.prompt !== input.prompt ? change.prompt : null,
    };
  }
  const next = applyProviderOptionSelection(input.descriptors, {
    id: input.id,
    value: input.value,
  });
  if (!next) {
    return null;
  }
  return { options: next, nextPrompt: null };
}

function booleanDescriptorIcon(descriptor: {
  readonly id: string;
  readonly label: string;
}): AppSymbolName {
  const haystack = `${descriptor.id} ${descriptor.label}`.toLowerCase();
  if (haystack.includes("fast") || haystack.includes("speed")) {
    return { ios: "bolt.fill", android: "bolt" };
  }
  if (haystack.includes("ultra") || haystack.includes("think")) {
    return "brain";
  }
  return "slider.horizontal.3";
}

function ProviderMark(props: { readonly option: ModelOption; readonly size?: number }) {
  const size = props.size ?? 16;
  const badge = props.option.providerBadge;
  if (badge?.showBadge) {
    return (
      <ProviderInstanceIcon
        iconUrl={props.option.providerIconUrl}
        provider={props.option.providerDriver}
        displayName={badge.displayName}
        accentColor={badge.accentColor}
        showBadge
        surfaceClassName="border-popover"
        size={size}
      />
    );
  }
  return (
    <ProviderIcon
      iconUrl={props.option.providerIconUrl}
      provider={props.option.providerDriver}
      size={size}
    />
  );
}

function FastSpeedStreak(props: {
  readonly progress: ReturnType<typeof useSharedValue<number>>;
  readonly pillWidth: ReturnType<typeof useSharedValue<number>>;
  readonly top: number;
  readonly width: number;
  readonly delay: number;
  readonly color: string;
}) {
  const { progress, pillWidth, top, width, delay, color } = props;
  const streakStyle = useAnimatedStyle(() => {
    const raw = progress.value;
    if (raw <= delay || raw >= 1) {
      return { opacity: 0, transform: [{ translateX: -width }] };
    }
    const local = Math.min(1, (raw - delay) / (1 - delay));
    const travel = pillWidth.value + width * 1.4;
    const opacity = local < 0.2 ? local / 0.2 : Math.max(0, 1 - (local - 0.2) / 0.8);
    return {
      opacity: opacity * 0.9,
      transform: [{ translateX: -width + local * travel }],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: 0,
          top,
          width,
          height: 2,
          borderRadius: 999,
          backgroundColor: color,
        },
        streakStyle,
      ]}
    />
  );
}

export function reconcilePendingOptionToggle(
  pendingActive: boolean | null,
  committedActive: boolean,
): { readonly active: boolean; readonly nextPending: boolean | null } {
  if (pendingActive !== null && pendingActive === committedActive) {
    return { active: committedActive, nextPending: null };
  }
  return { active: pendingActive ?? committedActive, nextPending: pendingActive };
}

export function BooleanOptionPill(props: {
  readonly descriptor: Extract<ProviderOptionDescriptor, { type: "boolean" }>;
  readonly active: boolean;
  readonly isDark: boolean;
  readonly reduceMotion: boolean;
  readonly running: boolean;
  readonly primaryTextColor: string;
  readonly onToggle: (nextValue: boolean) => void;
  readonly onTriggerPopoverWash: (peakOpacity: number) => void;
}) {
  // Saving a toggle re-renders the whole composer, so the pill shows the new state first.
  const animationSpeed = useAppAnimationSpeed();
  const [pendingActive, setPendingActive] = useState<boolean | null>(null);
  const { active, nextPending } = reconcilePendingOptionToggle(pendingActive, props.active);
  if (nextPending !== pendingActive) {
    setPendingActive(nextPending);
  }
  const toggle = (nextActive: boolean) => {
    setPendingActive(nextActive);
    requestAnimationFrame(() => props.onToggle(nextActive));
  };
  const effectKind: OptionPillEffectKind = classifyOptionPillEffect(props.descriptor);
  const gradientUid = useId().replaceAll(":", "");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const pillWidthSv = useSharedValue(0);
  const iconScale = useSharedValue(1);
  const iconTranslateX = useSharedValue(0);
  const iconRotateDeg = useSharedValue(0);
  const sweepProgress = useSharedValue(0);
  const streakProgress = useSharedValue(0);
  const burstProgress = useSharedValue(0);
  const burstOriginX = useSharedValue(0);
  const burstCount = useSharedValue(10);
  const burstReach = useSharedValue(34);
  const burstRingRadius = useSharedValue(26);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs measured pill dimensions into UI-thread worklets for sweeps and bursts
  useLayoutEffect(() => {
    pillWidthSv.set(size.width);
    burstOriginX.set(size.width / 2);
  }, [burstOriginX, pillWidthSv, size.width]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels one-shot pill animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(iconScale);
      cancelAnimation(iconTranslateX);
      cancelAnimation(iconRotateDeg);
      cancelAnimation(sweepProgress);
      cancelAnimation(streakProgress);
      cancelAnimation(burstProgress);
    },
    [burstProgress, iconRotateDeg, iconScale, iconTranslateX, streakProgress, sweepProgress],
  );

  const iconStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: iconTranslateX.value },
      { scale: iconScale.value },
      { rotate: `${iconRotateDeg.value}deg` },
    ],
  }));

  const sweepStyle = useAnimatedStyle(() => {
    const p = sweepProgress.value;
    if (p <= 0 || p >= 1) {
      return { opacity: 0, transform: [{ translateX: -PILL_SWEEP_WIDTH }] };
    }
    const travel = pillWidthSv.value + PILL_SWEEP_WIDTH;
    return {
      opacity: p < 0.18 ? p / 0.18 : Math.max(0, 1 - (p - 0.18) / 0.82),
      transform: [{ translateX: -PILL_SWEEP_WIDTH + p * travel }],
    };
  });

  const handlePress = () => {
    const nextActive = !active;
    if (!nextActive) {
      void Haptics.selectionAsync();
      toggle(false);
      return;
    }

    if (effectKind === "ultracode") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      if (!props.reduceMotion) {
        cancelAnimation(iconScale);
        iconScale.set(
          withSequence(
            withTiming(1.32, {
              duration: scaleAnimationDuration(130, animationSpeed),
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
            withSpring(
              1,
              scaleSpringConfig(
                {
                  damping: 12,
                  stiffness: 320,
                  mass: 0.65,
                  reduceMotion: ReduceMotion.Never,
                },
                animationSpeed,
              ),
            ),
          ),
        );
        cancelAnimation(sweepProgress);
        sweepProgress.set(0);
        sweepProgress.set(
          withTiming(1, {
            duration: scaleAnimationDuration(460, animationSpeed),
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        burstOriginX.set(size.width / 2);
        burstCount.set(10);
        burstReach.set(34);
        burstRingRadius.set(26);
        cancelAnimation(burstProgress);
        burstProgress.set(0);
        burstProgress.set(
          withTiming(1, {
            duration: scaleAnimationDuration(550, animationSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        props.onTriggerPopoverWash(0.18);
      }
    } else if (effectKind === "fast") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      if (!props.reduceMotion) {
        cancelAnimation(iconScale);
        iconScale.set(
          withSequence(
            withTiming(1.3, {
              duration: scaleAnimationDuration(90, animationSpeed),
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(0.94, {
              duration: scaleAnimationDuration(80, animationSpeed),
              easing: Easing.inOut(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
            withSpring(
              1,
              scaleSpringConfig(
                {
                  damping: 14,
                  stiffness: 340,
                  mass: 0.6,
                  reduceMotion: ReduceMotion.Never,
                },
                animationSpeed,
              ),
            ),
          ),
        );
        cancelAnimation(iconTranslateX);
        iconTranslateX.set(
          withSequence(
            withTiming(-2.5, {
              duration: scaleAnimationDuration(45, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(3, {
              duration: scaleAnimationDuration(55, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(-2, {
              duration: scaleAnimationDuration(50, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(1.5, {
              duration: scaleAnimationDuration(45, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(0, {
              duration: scaleAnimationDuration(55, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
          ),
        );
        cancelAnimation(iconRotateDeg);
        iconRotateDeg.set(
          withSequence(
            withTiming(-12, {
              duration: scaleAnimationDuration(55, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(10, {
              duration: scaleAnimationDuration(65, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(-6, {
              duration: scaleAnimationDuration(55, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(0, {
              duration: scaleAnimationDuration(75, animationSpeed),
              reduceMotion: ReduceMotion.Never,
            }),
          ),
        );
        cancelAnimation(streakProgress);
        streakProgress.set(0);
        streakProgress.set(
          withTiming(1, {
            duration: scaleAnimationDuration(380, animationSpeed),
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          }),
        );
      }
    } else {
      void Haptics.selectionAsync();
    }

    toggle(true);
  };

  const isSpecialActive = active && effectKind !== "default";
  const sweepGradId = `pill-sweep-${gradientUid}`;
  const iconTintColor =
    active && effectKind === "ultracode"
      ? props.isDark
        ? "#FFFFFF"
        : "#7E22CE"
      : active && effectKind === "fast"
        ? props.isDark
          ? EFFORT_PALETTE.fastYellow
          : "#B45309"
        : active
          ? props.primaryTextColor
          : undefined;

  return (
    <View
      style={{ position: "relative" }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0 && (width !== size.width || height !== size.height)) {
          setSize({ width, height });
        }
      }}
    >
      {isSpecialActive ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { borderRadius: 999, overflow: "hidden" }]}
        >
          <EnergyGlow
            colors={effectKind === "ultracode" ? ULTRACODE_RAINBOW_COLORS : FAST_ENERGY_COLORS}
            variant="ring-fill"
            cornerRadius={999}
            strokeWidth={PILL_BORDER_WIDTH}
            glowWidth={effectKind === "ultracode" ? 3.5 : 2.5}
            fillAlpha={
              effectKind === "ultracode" ? (props.isDark ? 0.22 : 0.16) : props.isDark ? 0.2 : 0.16
            }
            periodMs={effectKind === "ultracode" ? 2400 : 2200}
            running={props.running && !props.reduceMotion}
          />

          {effectKind === "ultracode" && size.height > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                {
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: 0,
                  width: PILL_SWEEP_WIDTH,
                },
                sweepStyle,
              ]}
            >
              <Svg width={PILL_SWEEP_WIDTH} height={size.height}>
                <Defs>
                  <LinearGradient id={sweepGradId} x1="0" y1="0" x2="1" y2="0">
                    <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                    <Stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.68" />
                    <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                  </LinearGradient>
                </Defs>
                <Rect
                  x={0}
                  y={0}
                  width={PILL_SWEEP_WIDTH}
                  height={size.height}
                  fill={`url(#${sweepGradId})`}
                />
              </Svg>
            </Animated.View>
          ) : null}

          {effectKind === "fast" && size.height > 0
            ? FAST_STREAKS.map((streak, index) => (
                <FastSpeedStreak
                  key={streak.topRatio}
                  progress={streakProgress}
                  pillWidth={pillWidthSv}
                  top={Math.round(size.height * streak.topRatio)}
                  width={streak.width}
                  delay={streak.delay}
                  color={index === 1 ? "#FFFFFF" : EFFORT_PALETTE.fastYellow}
                />
              ))
            : null}
        </View>
      ) : null}

      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={props.descriptor.label}
        accessibilityState={{ checked: active }}
        onPress={handlePress}
        style={{ borderWidth: PILL_BORDER_WIDTH }}
        className={cn(
          "min-h-[32px] flex-row items-center gap-1.5 rounded-full px-2.5 py-1 active:opacity-75",
          isSpecialActive
            ? "border-transparent bg-transparent"
            : active
              ? "border-primary/50 bg-primary/20"
              : "border-border/40 bg-subtle/60",
        )}
      >
        <Animated.View style={iconStyle}>
          <SymbolView
            name={booleanDescriptorIcon(props.descriptor)}
            size={13}
            tintColor={iconTintColor}
            tintColorClassName={iconTintColor ? undefined : "accent-icon-muted"}
            type="monochrome"
          />
        </Animated.View>
        <Text
          className={cn(
            "text-xs font-t3-medium",
            active && effectKind === "default" ? "text-primary-text" : "text-foreground",
          )}
          style={
            active && effectKind === "fast"
              ? { color: props.isDark ? "#FFE07D" : "#92400E" }
              : active && effectKind === "ultracode"
                ? { color: props.isDark ? "#FFFFFF" : "#6B21A8" }
                : undefined
          }
          numberOfLines={1}
        >
          {props.descriptor.label}
        </Text>
      </Pressable>

      {effectKind === "ultracode" ? (
        <EffortSparkBurst
          originX={burstOriginX}
          originY={size.height > 0 ? size.height / 2 : 16}
          progress={burstProgress}
          count={burstCount}
          reach={burstReach}
          ringRadius={burstRingRadius}
          palette={[EFFORT_PALETTE.magenta, EFFORT_PALETTE.warmGold, "#FFFFFF"]}
        />
      ) : null}
    </View>
  );
}

export type ComposerModelQuickPopoverProps = {
  readonly serverConfig: T3ServerConfig | null;
  readonly cwd: string | null;
  readonly projectId: ProjectId | null;
  readonly currentModelSelection: ModelSelection;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly lockedProviderInstanceId?: ModelSelection["instanceId"];
  readonly prompt: string;
  readonly onChangePrompt: (value: string) => void;
  readonly onSelectModel: (option: ModelOption) => void;
  readonly onUpdateModelOptions: (
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
  readonly onOpenFullSettings: () => void;
  readonly onOpenChange?: (open: boolean) => void;
  readonly compareModels?: ReadonlyArray<ModelSelection>;
  readonly onToggleCompareModel?: (option: ModelOption) => void;
  readonly onUpdateCompareModelOptions?: (
    selection: ModelSelection,
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
  readonly onClearCompareModels?: () => void;
  readonly savedCombos?: ReadonlyArray<SavedModelCombo>;
  readonly onSelectSavedCombo?: (combo: SavedModelCombo) => void;
  readonly onSaveCurrentCombo?: () => void;
  readonly onDeleteSavedCombo?: (comboId: string) => void;
  readonly compareWorktreeIsolated?: boolean;
  readonly canIsolateCompareWorktrees?: boolean;
  readonly onToggleCompareWorktreeIsolated?: () => void;
  readonly className?: string;
  readonly children: (open: () => void) => ReactNode;
};

export function ComposerModelQuickPopover(props: ComposerModelQuickPopoverProps) {
  const gt = useGT();
  const { themeAppearance, themeVariables: colors, effortColors } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const isAndroid = Platform.OS === "android";
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { scale, menuItemHeight } = useAndroidControlSizing();
  const reduceMotion = useReduceMotionEnabled();
  const animationSpeed = useAppAnimationSpeed();
  const windowHinge = use(WindowHingeContext);
  const washGradientId = `popover-energy-wash-${useId().replaceAll(":", "")}`;
  const energyWashOpacity = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels popover energy wash animation on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(energyWashOpacity);
    },
    [energyWashOpacity],
  );

  const triggerPopoverWash = useCallback(
    (peakOpacity: number) => {
      if (reduceMotion) return;
      cancelAnimation(energyWashOpacity);
      energyWashOpacity.set(
        withSequence(
          withTiming(peakOpacity, {
            duration: scaleAnimationDuration(210, animationSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
          withTiming(0, {
            duration: scaleAnimationDuration(490, animationSpeed),
            easing: Easing.inOut(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        ),
      );
    },
    [animationSpeed, energyWashOpacity, reduceMotion],
  );

  const energyWashStyle = useAnimatedStyle(() => ({
    opacity: energyWashOpacity.value,
  }));

  const preferences = useAtomValue(mobilePreferencesAtom);
  const legacyFavorites = AsyncResult.isSuccess(preferences)
    ? (preferences.value.modelFavorites ?? EMPTY_MODEL_FAVORITES)
    : EMPTY_MODEL_FAVORITES;

  const [menu, setMenu] = useState<PopoverState>({ phase: "closed", sessionId: 0 });
  const [focusedCompareKey, setFocusedCompareKey] = useState<string | null>(null);
  const isMenuActive = menu.phase !== "closed";
  const notifyOpenChange = useEffectEvent((open: boolean) => {
    props.onOpenChange?.(open);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notifies the composer slot when the quick popover opens or closes so it subscribes to live draft text only while open
  useEffect(() => {
    notifyOpenChange(isMenuActive);
  }, [isMenuActive]);
  const anchor = menu.phase === "open" || menu.phase === "closing" ? menu.anchor : null;
  const overlay =
    menu.phase === "open" || menu.phase === "closing"
      ? (menu.overlay ??
        (!isAndroid && windowWidth > 0 && windowHeight > 0
          ? { x: 0, y: 0, width: windowWidth, height: windowHeight }
          : null))
      : null;
  // State, not a ref: `open` reaches render-prop children, and the compiler bails out on ref reads.
  const [anchorNode, setAnchorNode] = useState<ViewInstance | null>(null);
  const overlayRef = useRef<ViewInstance>(null);

  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const keyboardHeight = useKeyboardState((state) => state.height);

  const close = useCallback(
    (reason: AndroidAnchoredMenuCloseReason = "dismiss", highlightedKey: string | null = null) => {
      const nextSessionId = allocatePopoverSessionId();
      setMenu((current) => {
        if (current.phase === "closed" || current.phase === "closing") return current;
        if (current.phase === "pending") {
          return { phase: "closed", sessionId: nextSessionId };
        }
        const hasResolvedOverlay =
          current.overlay !== null ||
          (Platform.OS !== "android" && windowWidth > 0 && windowHeight > 0);
        if (!hasResolvedOverlay) {
          return { phase: "closed", sessionId: nextSessionId };
        }
        return {
          ...current,
          phase: "closing",
          sessionId: nextSessionId,
          closeReason: reason,
          highlightedKey,
        };
      });
    },
    [windowHeight, windowWidth],
  );
  const dismissPopover = useCallback(() => {
    close("dismiss", null);
  }, [close]);

  const finishClose = useCallback((closingSessionId: number) => {
    setMenu((current) =>
      current.phase === "closing" && current.sessionId === closingSessionId
        ? { phase: "closed", sessionId: closingSessionId }
        : current,
    );
  }, []);

  const shouldCloseForKeyboardDismiss =
    menu.phase === "open" && menu.anchor.keyboardWasVisible && !keyboardVisible;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses an open popover pinned above the keyboard once the OS hides the soft keyboard
  useEffect(() => {
    if (!shouldCloseForKeyboardDismiss) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        close();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [close, shouldCloseForKeyboardDismiss]);

  const open = () => {
    if (anchorNode === null) return;
    if (Platform.OS === "ios") void Haptics.selectionAsync();
    cancelAnimation(energyWashOpacity);
    energyWashOpacity.set(0);
    const requestSessionId = allocatePopoverSessionId();
    setMenu((current) =>
      current.phase === "closed" || current.phase === "pending"
        ? { phase: "pending", sessionId: requestSessionId }
        : {
            ...current,
            phase: "open",
            sessionId: requestSessionId,
            closeReason: "dismiss",
            highlightedKey: null,
          },
    );
    anchorNode.measureInWindow((x, y, width, height) => {
      setMenu((current) => {
        if (current.sessionId !== requestSessionId) return current;
        return {
          phase: "open",
          sessionId: requestSessionId,
          anchor: { x, y, width, height, keyboardWasVisible: keyboardVisible },
          overlay: current.phase === "open" || current.phase === "closing" ? current.overlay : null,
          closeReason: "dismiss",
          highlightedKey: null,
        };
      });
    });
  };

  const measureOverlay = () => {
    overlayRef.current?.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) return;
      setMenu((current) =>
        current.phase === "closed" || current.phase === "pending"
          ? current
          : { ...current, overlay: { x, y, width, height } },
      );
    });
  };

  useHardwareBack(menu.phase === "open", () => {
    close();
    return true;
  });

  const { allOptions, models, hasFavorites } = resolveQuickPopoverModels({
    serverConfig: props.serverConfig,
    cwd: props.cwd,
    currentModelSelection: props.currentModelSelection,
    lockedProviderInstanceId: props.lockedProviderInstanceId,
    projectId: props.projectId,
    legacyFavorites,
  });

  const activeCompareModels =
    props.compareModels && props.compareModels.length >= 2
      ? props.compareModels
      : EMPTY_COMPARE_MODELS;
  const isCompareActive = activeCompareModels.length >= 2;
  const activeCompareKeys = new Set(
    activeCompareModels.map((selection) => compareModelKey(selection)),
  );
  const activeCompareByKey = new Map(
    activeCompareModels.map((selection) => [compareModelKey(selection), selection]),
  );
  const atMaxCompareModels = activeCompareModels.length >= MAX_PARALLEL_COMPARE_MODELS;
  const displayedModels = mergeActiveCompareOptions(models, allOptions, activeCompareModels);
  const visibleSavedCombos =
    props.savedCombos && props.savedCombos.length > 0 && props.onSelectSavedCombo
      ? props.savedCombos
      : EMPTY_SAVED_COMBOS;
  const matchingSavedCombo =
    isCompareActive && props.savedCombos
      ? (props.savedCombos.find((combo) => comboMatchesSelections(combo, activeCompareModels)) ??
        null)
      : null;
  const matchingSavedComboExact =
    matchingSavedCombo !== null &&
    comboMatchesSelectionsExact(
      matchingSavedCombo,
      activeCompareModels,
      props.compareWorktreeIsolated,
    );

  const focusedCompareSelection = isCompareActive
    ? (activeCompareModels.find((selection) => compareModelKey(selection) === focusedCompareKey) ??
      activeCompareModels[0]!)
    : null;
  const focusedCompareModelKey = focusedCompareSelection
    ? compareModelKey(focusedCompareSelection)
    : null;
  const effectiveOptionsSelection = focusedCompareSelection ?? props.currentModelSelection;
  const effectiveOptionsModelOption =
    allOptions.find(
      (option) => compareModelKey(option.selection) === compareModelKey(effectiveOptionsSelection),
    ) ?? null;
  const effectiveReportedSelection =
    isCompareActive &&
    compareModelKey(effectiveOptionsSelection) !== compareModelKey(props.currentModelSelection)
      ? null
      : props.reportedModelSelection;
  const effectiveTraitPrompt = isCompareActive ? "" : props.prompt;

  const descriptors = resolveProviderOptionDescriptors({
    capabilities: effectiveOptionsModelOption?.capabilities,
    selections: effectiveOptionsSelection.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, effectiveTraitPrompt);
  const primarySelectDescriptor = promptTraits.primarySelectDescriptor;
  const primarySelectChoices = primarySelectDescriptor
    ? selectableChoices(primarySelectDescriptor)
    : [];
  const showsEffortBar = primarySelectDescriptor !== null && primarySelectChoices.length >= 2;
  const primarySelectCurrentValue = primarySelectDescriptor
    ? getProviderOptionCurrentValue(
        primarySelectDescriptor,
        effectiveOptionsSelection,
        effectiveReportedSelection,
      )
    : undefined;
  const primarySelectActiveIndex = (() => {
    if (!showsEffortBar) return 0;
    const matched = primarySelectChoices.findIndex(
      (choice) => choice.id === primarySelectCurrentValue,
    );
    if (matched >= 0) return matched;
    const defaultIndex = primarySelectChoices.findIndex((choice) => choice.isDefault);
    return defaultIndex >= 0 ? defaultIndex : 0;
  })();
  const primarySelectValueLabel = primarySelectDescriptor
    ? promptTraits.ultrathinkPromptControlled
      ? "Ultrathink"
      : (getProviderOptionCurrentLabel(
          primarySelectDescriptor,
          effectiveOptionsSelection,
          effectiveReportedSelection,
        ) ??
        primarySelectChoices[primarySelectActiveIndex]?.label ??
        "")
    : "";

  const booleanDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "boolean" }> =>
      descriptor.type === "boolean",
  );
  const extraSelectDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "select" }> =>
      descriptor.type === "select" &&
      descriptor.id !== primarySelectDescriptor?.id &&
      selectableChoices(descriptor).length >= 2,
  );
  const hasOptionPills = booleanDescriptors.length > 0 || extraSelectDescriptors.length > 0;
  const showsCompareOptionTargetBar =
    isCompareActive && props.onUpdateCompareModelOptions !== undefined;

  const applyOption = (id: string, value: string | boolean) => {
    if (menu.phase !== "open") return;
    if (isCompareActive && focusedCompareSelection && props.onUpdateCompareModelOptions) {
      const resolved = resolveQuickOptionChange({
        descriptors,
        prompt: "",
        id,
        value,
      });
      if (!resolved) return;
      props.onUpdateCompareModelOptions(focusedCompareSelection, resolved.options);
      return;
    }
    const resolved = resolveQuickOptionChange({
      descriptors,
      prompt: props.prompt,
      id,
      value,
    });
    if (!resolved) {
      return;
    }
    if (resolved.nextPrompt !== null) {
      props.onChangePrompt(resolved.nextPrompt);
    }
    props.onUpdateModelOptions(resolved.options);
  };

  const handlePressModel = (option: ModelOption) => {
    if (menu.phase !== "open") return;
    const optionKey = compareModelKey(option.selection);
    if (isCompareActive && activeCompareKeys.has(optionKey)) {
      void Haptics.selectionAsync();
      setFocusedCompareKey(optionKey);
      return;
    }
    const isSelected =
      option.selection.instanceId === props.currentModelSelection.instanceId &&
      option.selection.model === props.currentModelSelection.model;
    if (isSelected && !isCompareActive) {
      close("select", option.key);
      return;
    }
    void Haptics.selectionAsync();
    props.onSelectModel(option);
  };

  const handleToggleCompareModel = (option: ModelOption) => {
    if (menu.phase !== "open" || !props.onToggleCompareModel) return;
    void Haptics.selectionAsync();
    const optionKey = compareModelKey(option.selection);
    if (!activeCompareKeys.has(optionKey)) {
      setFocusedCompareKey(optionKey);
    }
    props.onToggleCompareModel(option);
  };

  const handleSelectSavedCombo = (combo: SavedModelCombo) => {
    if (menu.phase !== "open" || !props.onSelectSavedCombo) return;
    void Haptics.selectionAsync();
    props.onSelectSavedCombo(combo);
    close("select", `__saved_combo__:${combo.id}`);
  };

  const handleOpenFullSettings = () => {
    if (menu.phase !== "open") return;
    void Haptics.selectionAsync();
    close("select", ALL_MODELS_HIGHLIGHT_KEY);
    props.onOpenFullSettings();
  };

  const local =
    anchor === null || overlay === null
      ? null
      : {
          x: anchor.x - overlay.x,
          y: anchor.y - overlay.y,
          width: anchor.width,
          height: anchor.height,
        };
  const { left, width: menuWidth } =
    local === null || overlay === null
      ? { left: 0, width: POPOVER_DESIRED_WIDTH }
      : deriveMenuHorizontalPlacement({
          anchorX: local.x,
          anchorWidth: local.width,
          overlayWidth: overlay.width,
          desiredWidth: POPOVER_DESIRED_WIDTH,
          margin: SCREEN_MARGIN,
          hinge: windowHinge && { x: windowHinge.x - overlay.x, width: windowHinge.width },
        });
  const verticalPlacement =
    local === null || overlay === null
      ? null
      : deriveMenuVerticalPlacement({
          anchorY: local.y,
          anchorHeight: local.height,
          overlayHeight: overlay.height,
          keyboardInset: keyboardVisible ? keyboardHeight : Math.max(insets.bottom, 12),
          gap: ANCHOR_GAP,
          margin: SCREEN_MARGIN,
          topMargin: Math.max(SCREEN_MARGIN, insets.top + 8),
          minHeight: Math.round(160 * scale),
        });
  const origin =
    local === null || verticalPlacement === null
      ? null
      : deriveMenuTransformOrigin({
          anchorX: local.x,
          anchorY: local.y,
          anchorWidth: local.width,
          anchorHeight: local.height,
          menuLeft: left,
          menuWidth,
          verticalPlacement,
        });

  const primaryColor = colors["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const primaryTextColor = colors["--color-primary-text"] ?? primaryColor;
  const popoverSurfaceColor = colors["--color-card"] ?? (isDark ? "#121826" : "#FFFFFF");
  const compareButtonBorderColor = isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(0, 0, 0, 0.14)";
  const compareButtonFillColor = isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.03)";
  const compareCheckedFillColor = themeColorWithAlpha(primaryColor, isDark ? 0.28 : 0.18);
  const compareCheckedBorderColor = themeColorWithAlpha(primaryColor, isDark ? 0.55 : 0.42);
  const pressedFill = isDark ? "rgba(3, 6, 14, 0.48)" : "rgba(0, 0, 0, 0.06)";
  const highlightFill = isDark ? "rgba(255, 255, 255, 0.18)" : "rgba(0, 0, 0, 0.09)";
  const selectedFill = themeColorWithAlpha(primaryColor, isDark ? 0.22 : 0.14);
  const dividerColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.10)";
  const rowMinHeight = Math.max(40, Math.round(menuItemHeight * 0.84));
  const modelsMaxHeight = verticalPlacement
    ? Math.min(
        visibleSavedCombos.length > 0 ? 190 : 220,
        Math.floor(verticalPlacement.maxHeight * (visibleSavedCombos.length > 0 ? 0.4 : 0.48)),
      )
    : visibleSavedCombos.length > 0
      ? 190
      : 220;
  const highlightedKey =
    menu.phase === "open" || menu.phase === "closing" ? menu.highlightedKey : null;
  const canToggleFavoriteCombo = matchingSavedComboExact
    ? props.onDeleteSavedCombo !== undefined
    : props.onSaveCurrentCombo !== undefined;

  const popoverBody = (
    <View style={{ width: menuWidth, paddingVertical: 6 }}>
      {visibleSavedCombos.length > 0 ? (
        <>
          <View className="px-3 pb-1 pt-1.5">
            <Text className="text-2xs font-t3-semibold uppercase tracking-wider text-foreground-muted">
              {gt`Saved combos`}
            </Text>
          </View>
          <ScrollView
            style={{ maxHeight: 112 }}
            bounces={false}
            nestedScrollEnabled
            keyboardShouldPersistTaps="always"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 6, paddingBottom: 4 }}
          >
            {visibleSavedCombos.map((combo) => {
              const comboHighlightKey = `__saved_combo__:${combo.id}`;
              const isComboSelected =
                isCompareActive && comboMatchesSelections(combo, activeCompareModels);
              const isComboHighlighted = highlightedKey === comboHighlightKey;
              const stackedEntries = combo.models.slice(0, 3);
              return (
                <View
                  key={combo.id}
                  style={{
                    minHeight: 36,
                    borderRadius: 12,
                    borderCurve: "continuous",
                    flexDirection: "row",
                    alignItems: "center",
                    backgroundColor: isComboHighlighted
                      ? highlightFill
                      : isComboSelected
                        ? selectedFill
                        : "transparent",
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={combo.name}
                    accessibilityState={{ selected: isComboSelected }}
                    onPress={() => handleSelectSavedCombo(combo)}
                    style={({ pressed }) => ({
                      flex: 1,
                      minWidth: 0,
                      minHeight: 36,
                      borderRadius: 12,
                      borderCurve: "continuous",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingLeft: 10,
                      paddingRight: props.onDeleteSavedCombo ? 4 : 10,
                      paddingVertical: 6,
                      backgroundColor: pressed ? pressedFill : "transparent",
                    })}
                  >
                    <View className="shrink-0 flex-row items-center">
                      {stackedEntries.map((entry, index) => (
                        <View
                          key={`${combo.id}:${compareModelKey(entry.selection)}`}
                          style={{
                            width: 18,
                            height: 18,
                            borderRadius: 999,
                            borderWidth: 1.5,
                            borderColor: popoverSurfaceColor,
                            backgroundColor: popoverSurfaceColor,
                            alignItems: "center",
                            justifyContent: "center",
                            marginLeft: index > 0 ? -5 : 0,
                            zIndex: stackedEntries.length - index,
                          }}
                        >
                          <ProviderIcon
                            iconUrl={entry.providerIconUrl}
                            provider={entry.providerDriver}
                            size={12}
                          />
                        </View>
                      ))}
                    </View>
                    <Text
                      className={cn(
                        "min-w-0 flex-1 text-xs font-t3-medium",
                        isComboSelected ? "text-primary-text" : "text-foreground",
                      )}
                      numberOfLines={1}
                    >
                      {combo.name}
                    </Text>
                    {combo.worktreeIsolated ? (
                      <SymbolView
                        name="arrow.triangle.branch"
                        size={12}
                        tintColor={isComboSelected ? primaryTextColor : undefined}
                        tintColorClassName={isComboSelected ? undefined : "accent-icon-muted"}
                        type="monochrome"
                      />
                    ) : null}
                    <View className="shrink-0 rounded-full bg-subtle/80 px-1.5 py-0.5">
                      <Text
                        className="text-2xs font-t3-semibold text-foreground-muted"
                        numberOfLines={1}
                      >
                        {gt`${{ count: combo.models.length }}x`}
                      </Text>
                    </View>
                  </Pressable>
                  {props.onDeleteSavedCombo ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Delete saved combo ${{ name: combo.name }}`}
                      hitSlop={6}
                      onPress={() => {
                        if (menu.phase !== "open") return;
                        void Haptics.selectionAsync();
                        props.onDeleteSavedCombo?.(combo.id);
                      }}
                      style={({ pressed }) => ({
                        width: 28,
                        height: 28,
                        marginRight: 4,
                        borderRadius: 999,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: pressed ? 0.55 : 0.78,
                      })}
                    >
                      <SymbolView
                        name="xmark"
                        size={11}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                        weight="semibold"
                      />
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </ScrollView>
          <View
            style={{
              height: StyleSheet.hairlineWidth,
              backgroundColor: dividerColor,
              marginVertical: 4,
              marginHorizontal: 12,
            }}
          />
        </>
      ) : null}

      {isCompareActive ? (
        <View
          className="mx-2 mb-1.5 mt-1 gap-1.5 rounded-xl px-2.5 py-2"
          style={{
            borderWidth: 1,
            borderColor: compareCheckedBorderColor,
            backgroundColor: selectedFill,
          }}
        >
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
              <SymbolView
                name="square.split.2x1"
                size={13}
                tintColor={primaryTextColor}
                type="monochrome"
              />
              <Text
                className="min-w-0 flex-1 text-xs font-t3-semibold text-primary-text"
                numberOfLines={1}
              >
                {gt`Parallel compare (${{ count: activeCompareModels.length }}/${{ max: MAX_PARALLEL_COMPARE_MODELS }})`}
              </Text>
            </View>
            <View className="shrink-0 flex-row items-center gap-1.5">
              {canToggleFavoriteCombo ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    matchingSavedComboExact
                      ? gt`Remove saved combo`
                      : matchingSavedCombo !== null
                        ? gt`Update saved combo`
                        : gt`Save model combo`
                  }
                  accessibilityState={{ selected: matchingSavedComboExact }}
                  hitSlop={4}
                  onPress={() => {
                    if (menu.phase !== "open") return;
                    void Haptics.selectionAsync();
                    if (matchingSavedComboExact && matchingSavedCombo !== null) {
                      props.onDeleteSavedCombo?.(matchingSavedCombo.id);
                    } else {
                      props.onSaveCurrentCombo?.();
                    }
                  }}
                  style={({ pressed }) => ({
                    width: 26,
                    height: 26,
                    borderRadius: 999,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor: matchingSavedComboExact
                      ? compareCheckedBorderColor
                      : compareButtonBorderColor,
                    backgroundColor: matchingSavedComboExact
                      ? compareCheckedFillColor
                      : compareButtonFillColor,
                    opacity: pressed ? 0.68 : 1,
                  })}
                >
                  <SymbolView
                    name={matchingSavedComboExact ? "star.fill" : "star"}
                    size={12}
                    tintColor={matchingSavedComboExact ? primaryTextColor : undefined}
                    tintColorClassName={matchingSavedComboExact ? undefined : "accent-icon-muted"}
                    type="monochrome"
                  />
                </Pressable>
              ) : null}
              {props.onClearCompareModels ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt({
                    context: "verb, clear parallel compare selection",
                  })`Clear`}
                  hitSlop={4}
                  onPress={() => {
                    if (menu.phase !== "open") return;
                    void Haptics.selectionAsync();
                    props.onClearCompareModels?.();
                  }}
                  className="rounded-full bg-subtle/80 px-2 py-1 active:opacity-70"
                >
                  <Text
                    className="text-2xs font-t3-semibold text-foreground-muted"
                    numberOfLines={1}
                  >
                    {gt({ context: "verb, clear parallel compare selection" })`Clear`}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          {props.canIsolateCompareWorktrees && props.onToggleCompareWorktreeIsolated ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel={gt`Worktrees`}
              accessibilityState={{ checked: props.compareWorktreeIsolated === true }}
              onPress={() => {
                if (menu.phase !== "open") return;
                void Haptics.selectionAsync();
                props.onToggleCompareWorktreeIsolated?.();
              }}
              style={{ borderWidth: 1 }}
              className={cn(
                "min-h-[26px] flex-row items-center gap-1.5 self-start rounded-full px-2.5 py-0.5 active:opacity-75",
                props.compareWorktreeIsolated
                  ? "border-primary/50 bg-primary/20"
                  : "border-border/40 bg-subtle/60",
              )}
            >
              <SymbolView
                name="arrow.triangle.branch"
                size={12}
                tintColor={props.compareWorktreeIsolated ? primaryTextColor : undefined}
                tintColorClassName={props.compareWorktreeIsolated ? undefined : "accent-icon-muted"}
                type="monochrome"
              />
              <Text
                className={cn(
                  "text-xs font-t3-medium",
                  props.compareWorktreeIsolated ? "text-primary-text" : "text-foreground-muted",
                )}
                numberOfLines={1}
              >
                {gt`Worktrees`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View className="px-3 pb-1 pt-1.5">
        <Text className="text-2xs font-t3-semibold uppercase tracking-wider text-foreground-muted">
          {hasFavorites
            ? gt({ context: "section heading for favorite models" })`Favorites`
            : gt`Model`}
        </Text>
      </View>

      <ScrollView
        style={{ maxHeight: modelsMaxHeight }}
        bounces={false}
        nestedScrollEnabled
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 6, paddingBottom: 4 }}
      >
        {displayedModels.map((option) => {
          const selected =
            option.selection.instanceId === props.currentModelSelection.instanceId &&
            option.selection.model === props.currentModelSelection.model;
          const disabled = option.isUnavailable === true || option.isHidden === true;
          const highlighted = highlightedKey === option.key;
          const optionCompareKey = compareModelKey(option.selection);
          const compareSelection = activeCompareByKey.get(optionCompareKey) ?? null;
          const inCompare = isCompareActive && compareSelection !== null;
          const isCompareFocused = inCompare && focusedCompareModelKey === optionCompareKey;
          const rowHighlighted = isCompareActive ? inCompare : selected;
          const showsCompareToggle = props.onToggleCompareModel !== undefined && !disabled;
          const compareToggleChecked = inCompare;
          const compareAddDisabled = !compareToggleChecked && atMaxCompareModels;
          const compareEffortBadge = compareSelection
            ? formatCompareSelectionEffortSummary(compareSelection, option.capabilities)
            : null;

          if (!showsCompareToggle) {
            return (
              <Pressable
                key={option.key}
                accessibilityRole="menuitem"
                accessibilityLabel={option.label}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => handlePressModel(option)}
                style={({ pressed }) => ({
                  minHeight: rowMinHeight,
                  borderRadius: 14,
                  borderCurve: "continuous",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  opacity: disabled ? 0.45 : 1,
                  backgroundColor: highlighted
                    ? highlightFill
                    : pressed
                      ? pressedFill
                      : selected
                        ? selectedFill
                        : "transparent",
                })}
              >
                <View className="shrink-0">
                  <ProviderMark option={option} size={16} />
                </View>
                <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                  <Text
                    className="min-w-0 shrink text-sm font-t3-medium text-foreground"
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
                  {compareEffortBadge ? (
                    <View
                      className="shrink-0 rounded-full px-1.5 py-0.5"
                      style={{
                        borderWidth: 1,
                        borderColor: isCompareFocused
                          ? compareCheckedBorderColor
                          : compareButtonBorderColor,
                        backgroundColor: isCompareFocused
                          ? compareCheckedFillColor
                          : compareButtonFillColor,
                      }}
                    >
                      <Text
                        className={cn(
                          "text-2xs font-t3-semibold",
                          isCompareFocused ? "text-primary-text" : "text-foreground-muted",
                        )}
                        numberOfLines={1}
                      >
                        {compareEffortBadge}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {selected ? (
                  <SymbolView
                    name="checkmark"
                    size={15}
                    tintColor={primaryTextColor}
                    type="monochrome"
                    weight="semibold"
                  />
                ) : null}
              </Pressable>
            );
          }

          return (
            <View
              key={option.key}
              style={{
                minHeight: rowMinHeight,
                borderRadius: 14,
                borderCurve: "continuous",
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: highlighted
                  ? highlightFill
                  : rowHighlighted
                    ? selectedFill
                    : "transparent",
              }}
            >
              <Pressable
                accessibilityRole="menuitem"
                accessibilityLabel={option.label}
                accessibilityState={{ selected: rowHighlighted, disabled }}
                disabled={disabled}
                onPress={() => handlePressModel(option)}
                style={({ pressed }) => ({
                  flex: 1,
                  minWidth: 0,
                  minHeight: rowMinHeight,
                  borderRadius: 14,
                  borderCurve: "continuous",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingLeft: 10,
                  paddingRight: 6,
                  paddingVertical: 7,
                  backgroundColor: pressed ? pressedFill : "transparent",
                })}
              >
                <View className="shrink-0">
                  <ProviderMark option={option} size={16} />
                </View>
                <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                  <Text
                    className="min-w-0 shrink text-sm font-t3-medium text-foreground"
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
                  {compareEffortBadge ? (
                    <View
                      className="shrink-0 rounded-full px-1.5 py-0.5"
                      style={{
                        borderWidth: 1,
                        borderColor: isCompareFocused
                          ? compareCheckedBorderColor
                          : compareButtonBorderColor,
                        backgroundColor: isCompareFocused
                          ? compareCheckedFillColor
                          : compareButtonFillColor,
                      }}
                    >
                      <Text
                        className={cn(
                          "text-2xs font-t3-semibold",
                          isCompareFocused ? "text-primary-text" : "text-foreground-muted",
                        )}
                        numberOfLines={1}
                      >
                        {compareEffortBadge}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
              <View className="shrink-0 pr-2">
                {selected && !isCompareActive ? (
                  <View
                    style={{
                      width: 28,
                      height: 28,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <SymbolView
                      name="checkmark"
                      size={15}
                      tintColor={primaryTextColor}
                      type="monochrome"
                      weight="semibold"
                    />
                  </View>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      compareToggleChecked
                        ? gt`Remove ${{ model: option.label }} from parallel compare`
                        : gt`Add ${{ model: option.label }} to parallel compare`
                    }
                    accessibilityState={{
                      selected: compareToggleChecked,
                      disabled: compareAddDisabled,
                    }}
                    disabled={compareAddDisabled}
                    hitSlop={4}
                    onPress={() => handleToggleCompareModel(option)}
                    style={({ pressed }) => ({
                      width: 28,
                      height: 28,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: compareToggleChecked
                        ? compareCheckedBorderColor
                        : compareButtonBorderColor,
                      backgroundColor: compareToggleChecked
                        ? compareCheckedFillColor
                        : compareButtonFillColor,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: compareAddDisabled ? 0.35 : pressed ? 0.68 : 1,
                    })}
                  >
                    <SymbolView
                      name={compareToggleChecked ? "checkmark" : "plus"}
                      size={13}
                      tintColor={compareToggleChecked ? primaryTextColor : undefined}
                      tintColorClassName={compareToggleChecked ? undefined : "accent-icon-muted"}
                      type="monochrome"
                      weight="semibold"
                    />
                  </Pressable>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {showsCompareOptionTargetBar ? (
        <>
          <View
            style={{
              height: StyleSheet.hairlineWidth,
              backgroundColor: dividerColor,
              marginVertical: 4,
              marginHorizontal: 12,
            }}
          />
          <View className="gap-1.5 px-3 pb-1 pt-0.5">
            <Text className="text-2xs font-t3-semibold uppercase tracking-wider text-foreground-muted">
              {gt`Reasoning per model`}
            </Text>
            <ScrollView
              horizontal
              bounces={false}
              nestedScrollEnabled
              keyboardShouldPersistTaps="always"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, paddingVertical: 1 }}
            >
              {activeCompareModels.map((selection) => {
                const key = compareModelKey(selection);
                const matched = allOptions.find(
                  (candidate) => compareModelKey(candidate.selection) === key,
                );
                const active = key === focusedCompareModelKey;
                const summary = formatCompareSelectionEffortSummary(
                  selection,
                  matched?.capabilities,
                );
                const label = matched?.shortName ?? matched?.label ?? selection.model;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityLabel={summary ? `${label}, ${summary}` : label}
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setFocusedCompareKey(key);
                    }}
                    style={({ pressed }) => ({
                      minHeight: 28,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: active ? compareCheckedBorderColor : compareButtonBorderColor,
                      backgroundColor: active ? compareCheckedFillColor : compareButtonFillColor,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: 9,
                      paddingVertical: 4,
                      opacity: pressed ? 0.72 : 1,
                    })}
                  >
                    <ProviderIcon
                      iconUrl={matched?.providerIconUrl}
                      provider={matched?.providerDriver ?? selection.instanceId}
                      size={12}
                    />
                    <Text
                      className={cn(
                        "max-w-[96px] text-xs font-t3-semibold",
                        active ? "text-primary-text" : "text-foreground",
                      )}
                      numberOfLines={1}
                    >
                      {label}
                    </Text>
                    {summary ? (
                      <Text
                        className={cn(
                          "text-2xs font-t3-medium",
                          active ? "text-primary-text" : "text-foreground-muted",
                        )}
                        numberOfLines={1}
                      >
                        {`· ${summary}`}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
          {!showsEffortBar && !hasOptionPills ? (
            <View className="px-3 pb-1.5 pt-0.5">
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {gt`No reasoning options for this model`}
              </Text>
            </View>
          ) : null}
        </>
      ) : null}

      {showsEffortBar && primarySelectDescriptor ? (
        <>
          {!showsCompareOptionTargetBar ? (
            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: dividerColor,
                marginVertical: 4,
                marginHorizontal: 12,
              }}
            />
          ) : null}
          <EffortStepBar
            key={compareModelKey(effectiveOptionsSelection)}
            descriptor={primarySelectDescriptor}
            choices={primarySelectChoices}
            activeIndex={primarySelectActiveIndex}
            currentValueLabel={primarySelectValueLabel}
            ultrathinkPromptControlled={promptTraits.ultrathinkPromptControlled}
            disabled={promptTraits.ultrathinkInBodyText}
            isDark={isDark}
            reduceMotion={reduceMotion}
            running={menu.phase === "open"}
            effortColors={effortColors}
            onTopStopReached={() => triggerPopoverWash(0.28)}
            onSelectIndex={(index) => {
              const choice = primarySelectChoices[index];
              if (choice) {
                applyOption(primarySelectDescriptor.id, choice.id);
              }
            }}
          />
        </>
      ) : null}

      {hasOptionPills ? (
        <>
          {!showsCompareOptionTargetBar || showsEffortBar ? (
            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: dividerColor,
                marginVertical: 4,
                marginHorizontal: 12,
              }}
            />
          ) : null}
          <View className="flex-row flex-wrap gap-2 px-3 py-1.5">
            {booleanDescriptors.map((descriptor) => (
              <BooleanOptionPill
                key={`${compareModelKey(effectiveOptionsSelection)}:${descriptor.id}`}
                descriptor={descriptor}
                active={descriptor.currentValue === true}
                isDark={isDark}
                reduceMotion={reduceMotion}
                running={menu.phase === "open"}
                primaryTextColor={primaryTextColor}
                onToggle={(nextValue) => applyOption(descriptor.id, nextValue)}
                onTriggerPopoverWash={triggerPopoverWash}
              />
            ))}

            {extraSelectDescriptors.map((descriptor) => {
              const choices = selectableChoices(descriptor);
              const currentValue = getProviderOptionCurrentValue(
                descriptor,
                effectiveOptionsSelection,
                effectiveReportedSelection,
              );
              const currentIndex = Math.max(
                0,
                choices.findIndex((choice) => choice.id === currentValue),
              );
              const currentChoice = choices[currentIndex];
              const isNonDefault =
                currentChoice !== undefined &&
                currentChoice.isDefault !== true &&
                currentChoice.id !== "default";
              const nextChoice = choices[(currentIndex + 1) % choices.length];
              return (
                <Pressable
                  key={descriptor.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${descriptor.label}: ${currentChoice?.label ?? ""}`}
                  accessibilityState={{ selected: isNonDefault }}
                  onPress={() => {
                    if (!nextChoice) return;
                    void Haptics.selectionAsync();
                    applyOption(descriptor.id, nextChoice.id);
                  }}
                  style={{ borderWidth: PILL_BORDER_WIDTH }}
                  className={cn(
                    "min-h-[32px] flex-row items-center gap-1.5 rounded-full px-2.5 py-1 active:opacity-75",
                    isNonDefault
                      ? "border-primary/50 bg-primary/20"
                      : "border-border/40 bg-subtle/60",
                  )}
                >
                  <SymbolView
                    name={booleanDescriptorIcon(descriptor)}
                    size={13}
                    tintColor={isNonDefault ? primaryTextColor : undefined}
                    tintColorClassName={isNonDefault ? undefined : "accent-icon-muted"}
                    type="monochrome"
                  />
                  <Text
                    className={cn(
                      "text-xs font-t3-medium",
                      isNonDefault ? "text-primary-text" : "text-foreground",
                    )}
                    numberOfLines={1}
                  >
                    {currentChoice
                      ? `${descriptor.label}: ${currentChoice.label}`
                      : descriptor.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}

      <View
        style={{
          height: StyleSheet.hairlineWidth,
          backgroundColor: dividerColor,
          marginVertical: 4,
          marginHorizontal: 12,
        }}
      />
      <View style={{ paddingHorizontal: 6 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Thread settings`}
          onPress={handleOpenFullSettings}
          style={({ pressed }) => ({
            minHeight: rowMinHeight,
            borderRadius: 14,
            borderCurve: "continuous",
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: 10,
            paddingVertical: 7,
            backgroundColor:
              highlightedKey === ALL_MODELS_HIGHLIGHT_KEY
                ? highlightFill
                : pressed
                  ? pressedFill
                  : "transparent",
          })}
        >
          <SymbolView
            name="slider.horizontal.3"
            size={15}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <Text className="min-w-0 flex-1 text-sm font-t3-medium text-foreground" numberOfLines={1}>
            {gt`All models`}
          </Text>
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {gt`Thread settings`}
          </Text>
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </Pressable>
      </View>
    </View>
  );

  const energyWashOverlay = (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { borderRadius: POPOVER_CORNER_RADIUS, overflow: "hidden" },
        energyWashStyle,
      ]}
    >
      <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
        <Defs>
          <LinearGradient id={washGradientId} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0%" stopColor={effortColors[1]} stopOpacity="0.82" />
            <Stop offset="52%" stopColor={effortColors[2]} stopOpacity="0.94" />
            <Stop offset="100%" stopColor={effortColors[3]} stopOpacity="0.92" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill={`url(#${washGradientId})`} />
      </Svg>
    </Animated.View>
  );

  return (
    <>
      <View ref={setAnchorNode} collapsable={false} className={props.className}>
        {props.children(open)}
      </View>

      {anchor === null ? null : (
        <OverlayPortal>
          <View
            ref={overlayRef}
            collapsable={false}
            pointerEvents={menu.phase === "closing" ? "none" : "auto"}
            className="absolute inset-0"
            onLayout={measureOverlay}
          >
            <Pressable accessible={false} className="absolute inset-0" onPress={dismissPopover} />
            {local === null ||
            overlay === null ||
            origin === null ||
            verticalPlacement === null ||
            (menu.phase !== "open" && menu.phase !== "closing") ? null : isAndroid ? (
              <AndroidAnchoredMenuSurface
                phase={menu.phase}
                sessionId={menu.sessionId}
                levelKey="model-quick-popover"
                closeReason={menu.closeReason}
                highlightedActionKey={menu.highlightedKey}
                anchor={local}
                overlayHeight={overlay.height}
                menuLeft={left}
                menuWidth={menuWidth}
                verticalPlacement={verticalPlacement}
                origin={origin}
                cornerRadius={POPOVER_CORNER_RADIUS}
                reduceMotion={reduceMotion}
                onCloseComplete={finishClose}
              >
                <AndroidAnchoredMenuGlass
                  tuningGroup="containers"
                  backdropChannel="beneath"
                  forceNested={false}
                  glassEffectStyle="clear"
                  cornerRadius={POPOVER_CORNER_RADIUS}
                  tintColor={isDark ? "rgba(18, 24, 38, 0.36)" : "rgba(255, 255, 255, 0.62)"}
                  fallbackColor={isDark ? "rgba(18, 24, 38, 0.86)" : "rgba(255, 255, 255, 0.92)"}
                  rimColor={isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.44)"}
                  shadeColor={null}
                  selectionWashColor={
                    isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.24)"
                  }
                  blurRadius={20}
                  refraction={0.18}
                >
                  {energyWashOverlay}
                  <AndroidAnchoredMenuContent>{popoverBody}</AndroidAnchoredMenuContent>
                </AndroidAnchoredMenuGlass>
              </AndroidAnchoredMenuSurface>
            ) : (
              <IosAnchoredPopoverSurface
                phase={menu.phase}
                sessionId={menu.sessionId}
                anchor={local}
                overlayHeight={overlay.height}
                menuLeft={left}
                menuWidth={menuWidth}
                verticalPlacement={verticalPlacement}
                cornerRadius={POPOVER_CORNER_RADIUS}
                surfaceOverlay={energyWashOverlay}
                isDark={isDark}
                reduceMotion={reduceMotion}
                onCloseComplete={finishClose}
              >
                {popoverBody}
              </IosAnchoredPopoverSurface>
            )}
          </View>
        </OverlayPortal>
      )}
    </>
  );
}
