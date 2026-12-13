import { useAtomValue } from "@effect/atom-react";
import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@t3tools/client-runtime/model-traits";
import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";
import { resolveModelPreferences } from "@t3tools/shared/serverSettings";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import {
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type ViewInstance,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import { runOnJS } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import {
  AndroidAnchoredMenuContent,
  AndroidAnchoredMenuGlass,
  AndroidAnchoredMenuSurface,
  type AndroidAnchoredMenuCloseReason,
} from "../../components/ui/AndroidAnchoredMenuMotion.android";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GLASS_MORPH_CONSTANTS } from "../../components/ui/glassMorph";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { cn } from "../../lib/cn";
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
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { selectableChoices } from "./thread-settings-options";

const SCREEN_MARGIN = 12;
const ANCHOR_GAP = 8;
const POPOVER_DESIRED_WIDTH = 312;
const POPOVER_CORNER_RADIUS = GLASS_MORPH_CONSTANTS.defaultMenuCornerRadius;
const ALL_MODELS_HIGHLIGHT_KEY = "__all_models__";
const FALLBACK_MODEL_LIMIT = 6;
const EFFORT_THUMB_SIZE = 20;
const EFFORT_THUMB_RADIUS = EFFORT_THUMB_SIZE / 2;
const EFFORT_TRACK_HEIGHT = 6;
const EFFORT_TOUCH_HEIGHT = 36;

const EMPTY_MODEL_FAVORITES: ReadonlyArray<{
  readonly provider: ProviderInstanceId;
  readonly model: string;
}> = [];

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

/** Maps a horizontal touch coordinate along the effort track to a clamped stop index. */
export function resolveEffortBarStopIndex(x: number, width: number, stopCount: number): number {
  if (stopCount <= 1 || !Number.isFinite(width) || width <= 0 || !Number.isFinite(x)) {
    return 0;
  }
  const clampedRatio = Math.min(1, Math.max(0, x / width));
  return Math.min(stopCount - 1, Math.max(0, Math.round(clampedRatio * (stopCount - 1))));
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

function EffortStepBar(props: {
  readonly descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>;
  readonly choices: ReadonlyArray<
    Extract<ProviderOptionDescriptor, { type: "select" }>["options"][number]
  >;
  readonly activeIndex: number;
  readonly currentValueLabel: string;
  readonly ultrathinkPromptControlled: boolean;
  readonly disabled: boolean;
  readonly primaryColor: string;
  readonly isDark: boolean;
  readonly onSelectIndex: (index: number) => void;
}) {
  const [barWidth, setBarWidth] = useState(0);
  const lastCommittedIndexRef = useRef<number | null>(null);
  const stopCount = props.choices.length;
  const safeActiveIndex = Math.min(Math.max(0, props.activeIndex), Math.max(0, stopCount - 1));
  const activeRatio =
    stopCount > 1 ? (props.ultrathinkPromptControlled ? 1 : safeActiveIndex / (stopCount - 1)) : 0;
  const innerTrackWidth = Math.max(0, barWidth - EFFORT_THUMB_SIZE);

  const commitStopIndex = useEffectEvent((nextIndex: number, forceCommit: boolean) => {
    if (props.disabled || stopCount <= 1) {
      return;
    }
    const clamped = Math.min(stopCount - 1, Math.max(0, nextIndex));
    if (
      !forceCommit &&
      (lastCommittedIndexRef.current === clamped || clamped === safeActiveIndex)
    ) {
      return;
    }
    if (clamped === safeActiveIndex && !props.ultrathinkPromptControlled) {
      lastCommittedIndexRef.current = clamped;
      return;
    }
    lastCommittedIndexRef.current = clamped;
    void Haptics.selectionAsync();
    props.onSelectIndex(clamped);
  });

  const handleTrackTouch = useEffectEvent((x: number, isStartOrTap: boolean) => {
    if (innerTrackWidth <= 0) {
      return;
    }
    if (isStartOrTap) {
      lastCommittedIndexRef.current = null;
    }
    const nextIndex = resolveEffortBarStopIndex(
      x - EFFORT_THUMB_RADIUS,
      innerTrackWidth,
      stopCount,
    );
    commitStopIndex(nextIndex, isStartOrTap);
  });

  const resetCommitTracker = useEffectEvent(() => {
    lastCommittedIndexRef.current = null;
  });

  const [barGesture] = useState(() => {
    const pan = Gesture.Pan()
      .minDistance(2)
      .failOffsetY([-20, 20])
      .onStart((event) => {
        runOnJS(handleTrackTouch)(event.x, true);
      })
      .onUpdate((event) => {
        runOnJS(handleTrackTouch)(event.x, false);
      })
      .onFinalize(() => {
        runOnJS(resetCommitTracker)();
      });
    const tap = Gesture.Tap().onEnd((event) => {
      runOnJS(handleTrackTouch)(event.x, true);
    });
    return Gesture.Race(pan, tap);
  });

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (props.disabled) return;
    if (event.nativeEvent.actionName === "increment" && safeActiveIndex < stopCount - 1) {
      commitStopIndex(safeActiveIndex + 1, true);
    } else if (event.nativeEvent.actionName === "decrement" && safeActiveIndex > 0) {
      commitStopIndex(safeActiveIndex - 1, true);
    }
  };

  const trackBackground = props.isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.11)";
  const inactiveDotColor = props.isDark ? "rgba(255, 255, 255, 0.36)" : "rgba(0, 0, 0, 0.24)";
  const thumbBg = props.isDark ? "#F8FAFC" : "#FFFFFF";
  const thumbBorder = props.isDark ? "rgba(255, 255, 255, 0.45)" : "rgba(0, 0, 0, 0.14)";

  return (
    <View className={cn("px-3 py-2", props.disabled && "opacity-55")}>
      <View className="mb-1 flex-row items-center justify-between gap-2">
        <Text className="text-xs font-t3-medium text-foreground-muted" numberOfLines={1}>
          {props.descriptor.label}
        </Text>
        <Text
          className="text-xs font-t3-semibold"
          style={{ color: props.primaryColor }}
          numberOfLines={1}
        >
          {props.currentValueLabel}
        </Text>
      </View>

      <GestureDetector gesture={barGesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={props.descriptor.label}
          accessibilityValue={{
            min: 0,
            max: stopCount - 1,
            now: safeActiveIndex,
            text: props.currentValueLabel,
          }}
          accessibilityState={{ disabled: props.disabled }}
          accessibilityActions={[
            { name: "decrement", label: props.choices[Math.max(0, safeActiveIndex - 1)]?.label },
            {
              name: "increment",
              label: props.choices[Math.min(stopCount - 1, safeActiveIndex + 1)]?.label,
            },
          ]}
          onAccessibilityAction={handleAccessibilityAction}
          collapsable={false}
          onLayout={(event) => {
            const width = event.nativeEvent.layout.width;
            if (width > 0 && width !== barWidth) {
              setBarWidth(width);
            }
          }}
          style={{
            height: EFFORT_TOUCH_HEIGHT,
            justifyContent: "center",
            paddingHorizontal: EFFORT_THUMB_RADIUS,
          }}
        >
          <View
            style={{
              height: EFFORT_TRACK_HEIGHT,
              borderRadius: 999,
              backgroundColor: trackBackground,
              justifyContent: "center",
            }}
          >
            <View
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: `${activeRatio * 100}%`,
                borderRadius: 999,
                backgroundColor: props.primaryColor,
              }}
            />
            {props.choices.map((choice, index) => {
              const ratio = stopCount > 1 ? index / (stopCount - 1) : 0;
              const filled = props.ultrathinkPromptControlled || index <= safeActiveIndex;
              return (
                <View
                  key={choice.id}
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: `${ratio * 100}%`,
                    width: 4,
                    height: 4,
                    marginLeft: -2,
                    borderRadius: 999,
                    backgroundColor: filled ? "rgba(255, 255, 255, 0.72)" : inactiveDotColor,
                  }}
                />
              );
            })}
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: `${activeRatio * 100}%`,
                marginLeft: -EFFORT_THUMB_RADIUS,
                width: EFFORT_THUMB_SIZE,
                height: EFFORT_THUMB_SIZE,
                borderRadius: EFFORT_THUMB_RADIUS,
                backgroundColor: thumbBg,
                borderWidth: 1,
                borderColor: thumbBorder,
                shadowColor: "#000000",
                shadowOpacity: props.isDark ? 0.35 : 0.18,
                shadowRadius: 4,
                shadowOffset: { width: 0, height: 1 },
                elevation: 3,
              }}
            />
          </View>
        </View>
      </GestureDetector>

      <View className="mt-0.5 flex-row items-center justify-between gap-1">
        {props.choices.map((choice, index) => {
          const selected = !props.ultrathinkPromptControlled && index === safeActiveIndex;
          return (
            <Pressable
              key={choice.id}
              accessibilityRole="button"
              accessibilityLabel={`${props.descriptor.label}: ${choice.label}`}
              accessibilityState={{ selected, disabled: props.disabled }}
              disabled={props.disabled}
              onPress={() => commitStopIndex(index, true)}
              className="min-w-0 flex-1 items-center py-0.5 active:opacity-65"
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                className={cn(
                  "text-2xs",
                  selected ? "font-t3-semibold text-foreground" : "text-foreground-muted",
                )}
              >
                {choice.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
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
  readonly className?: string;
  readonly children: (open: () => void) => ReactNode;
};

export function ComposerModelQuickPopover(props: ComposerModelQuickPopoverProps) {
  const gt = useGT();
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const isAndroid = Platform.OS === "android";
  const insets = useSafeAreaInsets();
  const { scale, menuItemHeight } = useAndroidControlSizing();
  const reduceMotion = useReduceMotionEnabled();
  const windowHinge = use(WindowHingeContext);

  const preferences = useAtomValue(mobilePreferencesAtom);
  const legacyFavorites = AsyncResult.isSuccess(preferences)
    ? (preferences.value.modelFavorites ?? EMPTY_MODEL_FAVORITES)
    : EMPTY_MODEL_FAVORITES;

  const [menu, setMenu] = useState<PopoverState>({ phase: "closed", sessionId: 0 });
  const anchor = menu.phase === "open" || menu.phase === "closing" ? menu.anchor : null;
  const overlay = menu.phase === "open" || menu.phase === "closing" ? menu.overlay : null;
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
        if (current.phase === "pending" || current.overlay === null) {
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
    [],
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

  const currentModelOption =
    allOptions.find(
      (option) =>
        option.selection.instanceId === props.currentModelSelection.instanceId &&
        option.selection.model === props.currentModelSelection.model,
    ) ?? null;

  const descriptors = resolveProviderOptionDescriptors({
    capabilities: currentModelOption?.capabilities,
    selections: props.currentModelSelection.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, props.prompt);
  const primarySelectDescriptor = promptTraits.primarySelectDescriptor;
  const primarySelectChoices = primarySelectDescriptor
    ? selectableChoices(primarySelectDescriptor)
    : [];
  const showsEffortBar = primarySelectDescriptor !== null && primarySelectChoices.length >= 2;
  const primarySelectCurrentValue = primarySelectDescriptor
    ? getProviderOptionCurrentValue(
        primarySelectDescriptor,
        props.currentModelSelection,
        props.reportedModelSelection,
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
          props.currentModelSelection,
          props.reportedModelSelection,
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

  const applyOption = (id: string, value: string | boolean) => {
    if (menu.phase !== "open") return;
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
    const isSelected =
      option.selection.instanceId === props.currentModelSelection.instanceId &&
      option.selection.model === props.currentModelSelection.model;
    if (isSelected) {
      close("select", option.key);
      return;
    }
    void Haptics.selectionAsync();
    props.onSelectModel(option);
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
  const pressedFill = isDark ? "rgba(3, 6, 14, 0.48)" : "rgba(0, 0, 0, 0.06)";
  const highlightFill = isDark ? "rgba(255, 255, 255, 0.18)" : "rgba(0, 0, 0, 0.09)";
  const selectedFill = themeColorWithAlpha(primaryColor, isDark ? 0.22 : 0.14);
  const dividerColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.10)";
  const rowMinHeight = Math.max(40, Math.round(menuItemHeight * 0.84));
  const modelsMaxHeight = verticalPlacement
    ? Math.min(220, Math.floor(verticalPlacement.maxHeight * 0.48))
    : 220;
  const highlightedKey =
    menu.phase === "open" || menu.phase === "closing" ? menu.highlightedKey : null;

  const popoverBody = (
    <AndroidAnchoredMenuContent>
      <View style={{ width: menuWidth, paddingVertical: 6 }}>
        <View className="px-3 pb-1 pt-1.5">
          <Text className="text-2xs font-t3-semibold uppercase tracking-wider text-foreground-muted">
            {hasFavorites
              ? gt("Favorites", { $context: "section heading for favorite models" })
              : gt("Model")}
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
          {models.map((option) => {
            const selected =
              option.selection.instanceId === props.currentModelSelection.instanceId &&
              option.selection.model === props.currentModelSelection.model;
            const disabled = option.isUnavailable === true || option.isHidden === true;
            const highlighted = highlightedKey === option.key;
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
                <View className="min-w-0 flex-1">
                  <Text
                    className={cn(
                      "text-sm text-foreground",
                      selected ? "font-t3-semibold" : "font-t3-medium",
                    )}
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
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
          })}
        </ScrollView>

        {showsEffortBar && primarySelectDescriptor ? (
          <>
            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: dividerColor,
                marginVertical: 4,
                marginHorizontal: 12,
              }}
            />
            <EffortStepBar
              descriptor={primarySelectDescriptor}
              choices={primarySelectChoices}
              activeIndex={primarySelectActiveIndex}
              currentValueLabel={primarySelectValueLabel}
              ultrathinkPromptControlled={promptTraits.ultrathinkPromptControlled}
              disabled={promptTraits.ultrathinkInBodyText}
              primaryColor={primaryTextColor}
              isDark={isDark}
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
            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: dividerColor,
                marginVertical: 4,
                marginHorizontal: 12,
              }}
            />
            <View className="flex-row flex-wrap gap-2 px-3 py-1.5">
              {booleanDescriptors.map((descriptor) => {
                const active = descriptor.currentValue === true;
                return (
                  <Pressable
                    key={descriptor.id}
                    accessibilityRole="switch"
                    accessibilityLabel={descriptor.label}
                    accessibilityState={{ checked: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      applyOption(descriptor.id, !active);
                    }}
                    className={cn(
                      "min-h-[32px] flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-75",
                      active ? "border-primary/50 bg-primary/20" : "border-border/40 bg-subtle/60",
                    )}
                  >
                    <SymbolView
                      name={booleanDescriptorIcon(descriptor)}
                      size={13}
                      tintColor={active ? primaryTextColor : undefined}
                      tintColorClassName={active ? undefined : "accent-icon-muted"}
                      type="monochrome"
                    />
                    <Text
                      className={cn(
                        "text-xs",
                        active
                          ? "font-t3-semibold text-primary-text"
                          : "font-t3-medium text-foreground",
                      )}
                      numberOfLines={1}
                    >
                      {descriptor.label}
                    </Text>
                  </Pressable>
                );
              })}

              {extraSelectDescriptors.map((descriptor) => {
                const choices = selectableChoices(descriptor);
                const currentValue = getProviderOptionCurrentValue(
                  descriptor,
                  props.currentModelSelection,
                  props.reportedModelSelection,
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
                    className={cn(
                      "min-h-[32px] flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-75",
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
                        "text-xs",
                        isNonDefault
                          ? "font-t3-semibold text-primary-text"
                          : "font-t3-medium text-foreground",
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
            accessibilityLabel={gt("Thread settings")}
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
            <Text
              className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
              numberOfLines={1}
            >
              {gt("All models")}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {gt("Thread settings")}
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
    </AndroidAnchoredMenuContent>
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
            (menu.phase !== "open" && menu.phase !== "closing") ? null : (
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
                {isAndroid ? (
                  <AndroidAnchoredMenuGlass
                    tuningGroup="containers"
                    backdropChannel="content"
                    forceNested={false}
                    cornerRadius={POPOVER_CORNER_RADIUS}
                    tintColor={isDark ? "rgba(22, 26, 38, 0.56)" : "rgba(255, 255, 255, 0.76)"}
                    fallbackColor={isDark ? "rgba(18, 22, 34, 0.90)" : "rgba(255, 255, 255, 0.94)"}
                    rimColor={isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(0, 0, 0, 0.10)"}
                    selectionWashColor={
                      isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.24)"
                    }
                    blurRadius={20}
                    refraction={0.26}
                  >
                    {popoverBody}
                  </AndroidAnchoredMenuGlass>
                ) : (
                  <AndroidAnchoredMenuGlass
                    animateCornerRadius={false}
                    cornerRadius={POPOVER_CORNER_RADIUS}
                    fallbackClassName="bg-popover"
                  >
                    {popoverBody}
                  </AndroidAnchoredMenuGlass>
                )}
              </AndroidAnchoredMenuSurface>
            )}
          </View>
        </OverlayPortal>
      )}
    </>
  );
}
