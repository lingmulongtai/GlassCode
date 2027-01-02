import { useEnvironmentSymbol } from "../../state/environmentSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ChatGptUsageSummary } from "./ChatGptUsageSummary";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@t3tools/contracts/usage";
import { type RouteProp, useIsFocused, useNavigation, useRoute } from "@react-navigation/native";
import { toggleUsageProvider } from "@t3tools/client-runtime/state/usage";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
  usageProgress,
} from "@t3tools/client-runtime/state/usage-progress";
import {
  isCompatibleUsageContractVersion,
  splitOutputTokens,
  type DailyTotals,
  type MergedUsage,
  type ModelTotals,
} from "@t3tools/shared/usageMerge";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatPercent,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { formatCacheSavings, formatUsageContractMismatch } from "@t3tools/shared/usageFormatCopy";
import { usageSourceMessages } from "@t3tools/shared/usageFormat";
import {
  msg,
  T,
  useGT,
  useLocale,
  useMessages,
  Var,
  plural,
  part,
  type Msg,
} from "gt-react-native";
import { memo, use, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Platform,
  Pressable,
  View,
  type ScrollViewInstance,
  type ViewInstance,
} from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import * as Reanimated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import {
  getRememberedWorkspaceSection,
  setRememberedWorkspaceSection,
  useRegisterWorkspaceSectionNavigation,
} from "../layout/workspace/workspace-section-navigation";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { WallpaperAttributionFooter } from "../liquid-glass/WallpaperAttributionFooter";

import { CompactBrandTitle } from "../../components/CompactBrandTitle";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassUsageSkeleton } from "../../components/ui/GlassSkeleton";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { RowPressable } from "../../components/ui/RowPressable";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import { dispatchRootStackReset, rootStackState } from "../../lib/root-stack-reset";
import { AppText as Text } from "../../components/ui/AppText";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { cn } from "../../lib/cn";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { MessageResolver } from "../../i18n/messages";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useDeviceType } from "../../native/native-layout-metrics";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import { useWrappedUnopened } from "../../state/wrapped-notice";
import { SettingsSection } from "../settings/components/SettingsSection";
import { usageAxisDayLabel, usageAxisHourLabel } from "./usageAxisLabels";
import type { UsageAccessPrompt } from "@t3tools/client-runtime/state/usage-access";
import { UsageAccessCard } from "./UsageAccessCard";
import { UsageDailyChart } from "./UsageDailyChart";
import { computeShareBarWidths, type UsageChartScrubPoint } from "./usageVisualHelpers";
import { toggleUsageEnvironment } from "./usageEnvironmentSelection";
import { useRefreshLimits } from "./UsageLimitsSection";
import { SystemMonitorSection } from "./SystemMonitorSection";
import { UsageLimitsSection } from "./UsageLimitsPooled";
import { UsageModelPricesSheet, useUsagePriceTargets } from "./UsageModelPricesSheet";
import {
  collectCustomModels,
  describeModelPricing,
  isUsageModelUnpriced,
  type UsagePriceTarget,
} from "./usagePriceOverrides";
import type { UsageChartMetric } from "./usageChartData";
import {
  PROVIDER_LABEL,
  PROVIDER_ORDER,
  useProviderColors,
  useUsageMixColors,
} from "./usageProviders";

type UsageView = UsageChartMetric | "limits" | "system";
const VIEW_OPTIONS = [
  { value: "cost", label: msg({ context: "usage view tab" })`Cost` },
  { value: "tokens", label: msg({ context: "usage view tab" })`Tokens` },
  { value: "limits", label: msg({ context: "usage view tab, subscription limits" })`Limits` },
  { value: "system", label: msg({ context: "usage view tab, live computer stats" })`System` },
] as const satisfies readonly { value: UsageView; label: string | Msg }[];

const WINDOW_OPTIONS = [
  {
    value: 1,
    label: msg({ context: "short label for the past 24 hours" })`24h`,
    accessibilityLabel: msg("Past 24 hours"),
  },
  {
    value: 7,
    label: msg({ context: "short label for the past 7 days" })`7d`,
    accessibilityLabel: msg("Past 7 days"),
  },
  {
    value: 30,
    label: msg({ context: "short label for the past 30 days" })`30d`,
    accessibilityLabel: msg("Past 30 days"),
  },
  {
    value: 90,
    label: msg({ context: "short label for the past 90 days" })`90d`,
    accessibilityLabel: msg("Past 90 days"),
  },
  {
    value: 0,
    label: msg({ context: "short label for all recorded usage history" })`All`,
    accessibilityLabel: msg("All recorded history"),
  },
] as const;

const CHART_HEIGHT = 156;
const WIDE_CHART_HEIGHT = 260;
// Below this the page keeps the phone's single column.
const WIDE_WIDTH = 600;
const MAX_CONTENT_WIDTH = 1080;
const HAS_REANIMATED_WORKLET_HOOKS = (() => {
  try {
    return (
      typeof Reanimated.useSharedValue === "function" &&
      typeof Reanimated.useAnimatedStyle === "function" &&
      typeof Reanimated.withTiming === "function" &&
      typeof Reanimated.withDelay === "function" &&
      typeof Reanimated.cancelAnimation === "function"
    );
  } catch {
    return false;
  }
})();
const providerLabel = (provider: UsageProviderKind) => PROVIDER_LABEL[provider];

export interface UsageRouteParams {
  readonly tab?: "usage" | "limits" | "system";
  readonly environmentId?: EnvironmentId;
}

function usageViewForTabParam(tabParam: string | undefined): UsageView {
  if (tabParam === "usage") return "cost";
  if (tabParam === "system") return "system";
  return "limits";
}

export function UsageRouteScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
  readonly route?: { readonly params?: UsageRouteParams | undefined };
}) {
  const route = useRoute<RouteProp<{ Usage: UsageRouteParams | undefined }, "Usage">>();
  const params = props.route?.params ?? route.params;
  return (
    <UsageScreen
      workspace={props.workspace}
      headerTrailing={props.headerTrailing}
      tabParam={params?.tab}
      initialEnvironmentId={params?.environmentId}
    />
  );
}

function UsageScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
  readonly tabParam: string | undefined;
  readonly initialEnvironmentId?: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const isWrappedUnopened = useWrappedUnopened();
  const navigation = useNavigation();
  const m = useMessages();
  const viewOptions = VIEW_OPTIONS.map((option) => ({ ...option, label: m(option.label) }));
  const windowOptions = WINDOW_OPTIONS.map((option) => ({
    ...option,
    label: m(option.label),
    accessibilityLabel: m(option.accessibilityLabel),
  }));
  const insets = useSafeAreaInsets();
  const deviceType = useDeviceType();
  const { layout: workspaceLayout } = useAdaptiveWorkspaceLayout();
  const workspaceControls = useWorkspaceTabControls();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const headerOnly = tabActivity?.headerOnly === true;
  const tabActive = tabActivity?.active ?? true;
  const usesSidebarSections =
    (Platform.OS === "android" || (Platform.OS === "ios" && deviceType === "pad")) &&
    workspaceLayout.usesSplitView &&
    props.workspace === true;
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const [selection, setSelection] = useState(() => {
    const remembered = props.tabParam ? undefined : getRememberedWorkspaceSection("usage");
    const initialView: UsageView =
      remembered === "cost" ||
      remembered === "tokens" ||
      remembered === "limits" ||
      remembered === "system"
        ? remembered
        : usageViewForTabParam(props.tabParam);
    return {
      params: props.tabParam,
      view: initialView,
    };
  });
  if (selection.params !== props.tabParam) {
    const nextView = usageViewForTabParam(props.tabParam);
    setSelection({
      params: props.tabParam,
      view: nextView,
    });
  }
  const { view } = selection;
  const [scrubPoint, setScrubPoint] = useState<UsageChartScrubPoint | null>(null);
  const [systemScrubActive, setSystemScrubActive] = useState(false);
  const setView = (nextView: UsageView) => {
    setRememberedWorkspaceSection("usage", nextView);
    setScrubPoint(null);
    setSystemScrubActive(false);
    setSelection({ params: props.tabParam, view: nextView });
  };
  const selectSectionView = (nextView: UsageView) => {
    setView(nextView);
    if (props.workspace && typeof navigation.getParent === "function") {
      const rootState = rootStackState(navigation);
      if (rootState && rootState.index > 0) {
        const homeIndex = rootState.routes.findIndex((candidate) => candidate.name === "Home");
        const topName = rootState.routes[rootState.index]?.name;
        if (homeIndex >= 0 && homeIndex < rootState.index && topName === "SettingsUsageAccount") {
          dispatchRootStackReset(navigation, rootState, {
            ...rootState,
            index: homeIndex,
            routes: rootState.routes.slice(0, homeIndex + 1),
          });
        }
      }
    }
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
  };
  const revealInScroll = (target: ViewInstance) => {
    const content = scrollViewRef.current?.getInnerViewRef();
    if (!content) return;
    target.measureLayout(content, (_x, y) => {
      scrollViewRef.current?.scrollTo({
        y: Math.max(0, y - glassHeaderTopInset - 12),
        animated: true,
      });
    });
  };
  const [measuredWidth, setWidth] = useState(0);
  // A workspace pane knows its width in the render that resizes it; measuring lags a frame.
  const width = useWorkspaceSettledContentWidth() ?? measuredWidth;
  const wide = width >= WIDE_WIDTH;
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: 30,
    window: makeWindow(30),
  }));
  const { days: windowDays, window } = windowSelection;
  const isPast24Hours = windowDays === 1;
  const isAllTime = windowDays === 0;
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(null);
  const [hiddenProviders, setHiddenProviders] = useState<ReadonlySet<UsageProviderKind>>(
    () => new Set(),
  );
  const [priceSheet, setPriceSheet] = useState<{
    readonly open: boolean;
    readonly initialModel: {
      readonly model: string;
      readonly provider?: UsageProviderKind;
    } | null;
  }>({ open: false, initialModel: null });
  const { merged, environments, selectedEnvironments, isPending, refresh } = useUsage(
    window,
    selectedEnvironmentIds,
    hiddenProviders,
    !headerOnly,
  );
  const priceTargets = useUsagePriceTargets();
  const selectedPriceTargets =
    selectedEnvironmentIds === null
      ? priceTargets
      : priceTargets.filter((target) => selectedEnvironmentIds.has(target.environmentId));
  const unpricedModels = merged.models.filter(isUsageModelUnpriced);
  const unpricedTokensTotal = unpricedModels.reduce((sum, entry) => sum + entry.totalTokens, 0);
  const customModels = collectCustomModels(selectedPriceTargets);
  const handleSelectModel = (entry: ModelTotals) => {
    setPriceSheet({
      open: true,
      initialModel: { model: entry.model, provider: entry.provider },
    });
  };
  const isFocused = useIsFocused();
  const appActive = useAppActive();
  const animationSpeed = useAppAnimationSpeed();
  const limits = useRefreshLimits(
    selectedEnvironmentIds,
    isFocused && tabActive && view === "limits" && !headerOnly,
  );
  // Skipped records mostly come from agents rewriting their own logs (Codex compaction); the
  // warning is noise the user cannot act on, so only real read failures are shown.
  const sourceMessages = usageSourceMessages(
    selectedEnvironments.flatMap((environment) => environment.summary?.sources ?? []),
    () => "",
  ).filter(Boolean);
  const canReadDiagnostics = selectedEnvironments.some(
    (environment) => environment.canReadDiagnostics,
  );
  const accessPrompts: UsageAccessPrompt[] = selectedEnvironments.flatMap((environment) =>
    environment.accessRequests.map((request) => ({
      ...request,
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
    })),
  );

  let earliestActiveDay: string | null = null;
  for (const entry of merged.daily) {
    if (
      (entry.totalTokens > 0 || entry.costUsd > 0) &&
      (earliestActiveDay === null || entry.day < earliestActiveDay)
    ) {
      earliestActiveDay = entry.day;
    }
  }
  const displaySinceDay = isAllTime
    ? earliestActiveDay !== null && earliestActiveDay <= window.untilDay
      ? earliestActiveDay
      : makeWindow(30).sinceDay
    : window.sinceDay;

  const days = enumerateDays(displaySinceDay, window.untilDay);
  const chartDays =
    isPast24Hours && window.sinceTime !== undefined && window.untilTime !== undefined
      ? enumerateHourStarts(window.sinceTime, window.untilTime)
      : days;
  const chartTotals: readonly DailyTotals[] = isPast24Hours
    ? merged.hourly.map((hour) => ({
        day: hour.hourStart,
        costUsd: hour.costUsd,
        totalTokens: hour.totalTokens,
        byProvider: hour.byProvider,
      }))
    : merged.daily;

  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const refreshingRef = useRef(false);
  const showingLimits = view === "limits";
  const showingSystem = view === "system";
  const metric: UsageChartMetric = view === "tokens" ? "tokens" : "cost";
  const progress = usageProgress(
    selectedEnvironments,
    {
      refreshing: refreshingUsage,
      providerLabel,
    },
    m,
  );
  const selectWindow = (days: number) => {
    setScrubPoint(null);
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  const refreshWindow = () => {
    if (refreshingRef.current) return;
    const nextWindow = makeWindow(windowDays, undefined, isPast24Hours ? "hour" : "day");
    if (
      nextWindow.sinceDay !== window.sinceDay ||
      nextWindow.untilDay !== window.untilDay ||
      nextWindow.sinceTime !== window.sinceTime ||
      nextWindow.untilTime !== window.untilTime
    ) {
      setWindowSelection({ days: windowDays, window: nextWindow });
    }
    refreshingRef.current = true;
    setRefreshingUsage(true);
    void refresh(nextWindow).finally(() => {
      refreshingRef.current = false;
      setRefreshingUsage(false);
    });
  };

  const chart = {
    merged,
    days: chartDays,
    daily: chartTotals,
    metric,
    sinceDay: displaySinceDay,
    untilDay: window.untilDay,
    isPast24Hours,
    timeZone: window.timeZone,
    scrubPoint,
    onScrubPointChange: setScrubPoint,
  };

  const showEnvironmentFilter = environments.length > 0 || selectedEnvironmentIds !== null;
  const hideProviderFilter = showingLimits || showingSystem;
  const providerGroup = {
    id: "providers",
    title: gt`Providers`,
    items: [null, ...PROVIDER_ORDER].map((provider) => ({
      id: `provider:${provider ?? "all"}`,
      title: provider === null ? gt`All providers` : PROVIDER_LABEL[provider],
      selected: provider === null ? hiddenProviders.size === 0 : !hiddenProviders.has(provider),
      onPress: () => setHiddenProviders((hidden) => toggleUsageProvider(hidden, provider)),
    })),
  };
  const pricesMenuSubtitle =
    unpricedModels.length > 0
      ? gt`${plural(
          { count: unpricedModels.length },
          {
            one: part`${{ count: unpricedModels.length }} unpriced`,
            other: part`${{ count: unpricedModels.length }} unpriced`,
          },
        )}`
      : customModels.length > 0
        ? gt`${plural(
            { count: customModels.length },
            {
              one: part`${{ count: customModels.length }} custom`,
              other: part`${{ count: customModels.length }} custom`,
            },
          )}`
        : gt`Custom prices & mappings`;
  const pricesGroup = {
    id: "prices",
    inline: true,
    items: [
      {
        id: "prices:manage",
        title: gt`Model prices`,
        subtitle: pricesMenuSubtitle,
        icon: "tag",
        onPress: () => setPriceSheet({ open: true, initialModel: null }),
      },
    ],
  };
  const symbolOf = useEnvironmentSymbol();
  const filterMenu = {
    title: hideProviderFilter ? gt`Filter usage environments` : gt`Filters`,
    icon:
      selectedEnvironmentIds === null && (hideProviderFilter || hiddenProviders.size === 0)
        ? ("line.3.horizontal.decrease" as const)
        : ("line.3.horizontal.decrease.circle.fill" as const),
    items: [
      {
        id: "all",
        title: gt`All environments`,
        selected: selectedEnvironmentIds === null,
        onPress: () => setSelectedEnvironmentIds(null),
      },
      ...environments.map((environment) => ({
        id: `environment:${environment.environmentId}`,
        title: environment.label,
        icon: symbolOf(environment.environmentId),
        subtitle: usageEnvironmentStatus(environment, refreshingUsage, m),
        selected:
          selectedEnvironmentIds === null || selectedEnvironmentIds.has(environment.environmentId),
        onPress: () =>
          setSelectedEnvironmentIds((selected) =>
            toggleUsageEnvironment(selected, environments, environment.environmentId),
          ),
      })),
      ...(hideProviderFilter ? [] : [providerGroup]),
      ...(!hideProviderFilter && environments.length > 0 ? [pricesGroup] : []),
    ],
  };

  const formattingLocale = useFormattingLocale();
  const activeSectionTitle =
    viewOptions.find((option) => option.value === view)?.label ??
    gt({ context: "screen title" })`Usage`;

  useRegisterWorkspaceSectionNavigation(
    "usage",
    usesSidebarSections
      ? {
          title: gt({ context: "screen title" })`Usage`,
          groups: [
            {
              id: "usage-sections",
              title: gt`Sections`,
              items: [
                {
                  id: "cost",
                  label: viewOptions[0]?.label ?? gt({ context: "usage view tab" })`Cost`,
                  subtitle:
                    !isPending && canReadDiagnostics && selectedEnvironments.length > 0
                      ? formatUsd(merged.costUsd, formattingLocale)
                      : gt`Spend & daily breakdown`,
                  icon: "chart.bar.xaxis",
                  selected: view === "cost",
                  onPress: () => selectSectionView("cost"),
                },
                {
                  id: "tokens",
                  label: viewOptions[1]?.label ?? gt({ context: "usage view tab" })`Tokens`,
                  subtitle:
                    !isPending && canReadDiagnostics && selectedEnvironments.length > 0
                      ? formatTokens(merged.totalTokens, formattingLocale)
                      : gt`Processed token volume`,
                  icon: "list.number",
                  selected: view === "tokens",
                  onPress: () => selectSectionView("tokens"),
                },
                {
                  id: "limits",
                  label:
                    viewOptions[2]?.label ??
                    gt({ context: "usage view tab, subscription limits" })`Limits`,
                  subtitle: gt`Subscription quotas`,
                  icon: "clock",
                  selected: view === "limits",
                  onPress: () => selectSectionView("limits"),
                },
                {
                  id: "system",
                  label:
                    viewOptions[3]?.label ??
                    gt({ context: "usage view tab, live computer stats" })`System`,
                  subtitle:
                    environments.length > 0
                      ? gt`${plural(
                          { count: environments.length },
                          {
                            one: part`${{ count: environments.length }} environment`,
                            other: part`${{ count: environments.length }} environments`,
                          },
                        )}`
                      : gt`Live computer stats`,
                  icon: "desktopcomputer",
                  selected: view === "system",
                  onPress: () => selectSectionView("system"),
                },
              ],
            },
          ],
        }
      : null,
  );

  const usageRootTitle = gt({ context: "screen title" })`Usage`;

  return (
    <SettingsScreen
      title={usesSidebarSections ? activeSectionTitle : usageRootTitle}
      titleContent={
        props.workspace && !usesSidebarSections ? (
          <CompactBrandTitle
            allowFontScaling={Platform.OS === "ios"}
            label={usageRootTitle}
            accessibilityLabel={usageRootTitle}
            fit
          />
        ) : undefined
      }
      menus={showEnvironmentFilter ? [filterMenu] : undefined}
      trailing={props.headerTrailing}
      workspaceRoot={props.workspace}
    >
      {headerOnly ? null : (
        <ScrollView
          ref={scrollViewRef}
          scrollEnabled={!(showingSystem && systemScrubActive)}
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="px-5 pt-4"
          contentContainerStyle={{
            paddingBottom:
              usesSidebarSections && Platform.OS === "ios"
                ? Math.max(insets.bottom, 18) + 18
                : Math.max(
                    Math.max(insets.bottom, 18) + 18,
                    workspaceControls?.bottomClearance ?? 0,
                  ),
          }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          refreshControl={
            !showingSystem && (showingLimits || canReadDiagnostics) ? (
              <RefreshControl
                refreshing={showingLimits ? limits.refreshing : refreshingUsage}
                onRefresh={showingLimits ? () => void limits.refresh() : refreshWindow}
                progressViewOffset={
                  Platform.OS === "android" && glassHeaderTopInset > 0
                    ? glassHeaderTopInset
                    : undefined
                }
              />
            ) : undefined
          }
        >
          <View className="w-full gap-4 self-center" style={{ maxWidth: MAX_CONTENT_WIDTH }}>
            {selectedEnvironmentIds !== null ||
            (!hideProviderFilter && hiddenProviders.size > 0) ? (
              <View className="flex-row flex-wrap items-center gap-2">
                {selectedEnvironmentIds !== null ? (
                  <View className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card/80 px-3 py-1">
                    <SymbolView name="desktopcomputer" size={12} tintColorClassName="accent-icon" />
                    <Text className="text-xs font-t3-medium text-foreground">
                      {gt`${{ count: selectedEnvironmentIds.size }}/${{ total: environments.length }} environments`}
                    </Text>
                  </View>
                ) : null}
                {!hideProviderFilter && hiddenProviders.size > 0 ? (
                  <View className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card/80 px-3 py-1">
                    <SymbolView
                      name="line.3.horizontal.decrease"
                      size={12}
                      tintColorClassName="accent-icon"
                    />
                    <Text className="text-xs font-t3-medium text-foreground">
                      {gt`${{ count: PROVIDER_ORDER.length - hiddenProviders.size }} providers`}
                    </Text>
                  </View>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setSelectedEnvironmentIds(null);
                    setHiddenProviders(new Set());
                  }}
                  className="rounded-full bg-subtle px-3 py-1 active:opacity-70"
                >
                  <Text className="text-xs font-t3-semibold text-primary">{gt`Clear filters`}</Text>
                </Pressable>
              </View>
            ) : null}
            <WrappedBanner
              unopened={isWrappedUnopened}
              onPress={() =>
                (navigation as { navigate: (name: string) => void }).navigate("Wrapped")
              }
            />
            {usesSidebarSections ? (
              showingLimits || showingSystem ? null : (
                <View className="w-full max-w-[460px]">
                  <SegmentedControl
                    options={windowOptions}
                    selected={windowDays}
                    onSelect={selectWindow}
                    size="compact"
                  />
                </View>
              )
            ) : wide ? (
              showingLimits || showingSystem ? (
                <View className="w-full max-w-[420px] self-center">
                  <SegmentedControl
                    options={viewOptions}
                    selected={view}
                    onSelect={setView}
                    size="compact"
                    role="tab"
                  />
                </View>
              ) : (
                <View className="flex-row items-center gap-3">
                  <SegmentedControl
                    options={windowOptions}
                    selected={windowDays}
                    onSelect={selectWindow}
                    size="compact"
                    className="flex-1"
                  />
                  <SegmentedControl
                    options={viewOptions}
                    selected={view}
                    onSelect={setView}
                    size="compact"
                    role="tab"
                    className="flex-1"
                  />
                </View>
              )
            ) : (
              <SegmentedControl
                options={viewOptions}
                selected={view}
                onSelect={setView}
                role="tab"
              />
            )}
            <Animated.View
              key={
                Platform.OS === "android"
                  ? undefined
                  : showingSystem
                    ? "system"
                    : showingLimits
                      ? "limits"
                      : "usage"
              }
              entering={
                Platform.OS === "android"
                  ? undefined
                  : FadeIn.duration(scaleAnimationDuration(160, animationSpeed)).reduceMotion(
                      ReduceMotion.System,
                    )
              }
              className="gap-4"
            >
              {showingSystem ? (
                <SystemMonitorSection
                  environments={
                    selectedEnvironments.length > 0 ? selectedEnvironments : environments
                  }
                  active={isFocused && tabActive && appActive && !headerOnly}
                  wide={wide}
                  initialEnvironmentId={props.initialEnvironmentId}
                  onScrubActiveChange={setSystemScrubActive}
                  onRevealDetail={revealInScroll}
                />
              ) : accessPrompts.length > 0 ? (
                <UsageAccessCard prompts={accessPrompts} />
              ) : showingLimits ? (
                <UsageLimitsSection
                  now={limits.now}
                  failedLabels={limits.failedLabels}
                  selectedEnvironmentIds={selectedEnvironmentIds}
                  wide={wide}
                  loading={limits.refreshing}
                  active={isFocused && tabActive && !headerOnly}
                />
              ) : (
                <>
                  {wide || usesSidebarSections ? null : (
                    <SegmentedControl
                      options={windowOptions}
                      selected={windowDays}
                      onSelect={selectWindow}
                      size="compact"
                    />
                  )}
                  {hiddenProviders.has("codex") ? null : (
                    <ChatGptUsageSummary selectedEnvironmentIds={selectedEnvironmentIds} />
                  )}
                  {merged.duplicateSources.length > 0 ? (
                    <Text className="text-sm text-foreground-muted">
                      <T>
                        Counted once across environments sharing a transcript directory:{" "}
                        <Var>{merged.duplicateSources.join(", ")}</Var>
                      </T>
                    </Text>
                  ) : null}
                  {isPending ? (
                    Platform.OS === "android" || Platform.OS === "ios" ? (
                      <GlassUsageSkeleton message={gt`Scanning provider transcripts…`} />
                    ) : (
                      <Text className="py-16 text-center text-base text-foreground-muted">
                        <T>Scanning provider transcripts…</T>
                      </Text>
                    )
                  ) : selectedEnvironments.length === 0 ? (
                    Platform.OS === "android" || Platform.OS === "ios" ? (
                      <EmptyState
                        variant="plain"
                        title={gt({ context: "screen title" })`Usage`}
                        detail={
                          environments.length === 0
                            ? gt`Connect an environment to see usage.`
                            : gt`Select an environment to see usage.`
                        }
                      />
                    ) : (
                      <Text className="py-16 text-center text-base text-foreground-muted">
                        {environments.length === 0
                          ? gt`Connect an environment to see usage.`
                          : gt`Select an environment to see usage.`}
                      </Text>
                    )
                  ) : !canReadDiagnostics ? (
                    Platform.OS === "android" || Platform.OS === "ios" ? (
                      <GlassSurface
                        tuningGroup="containers"
                        backdropChannel="wallpaper"
                        cornerRadius={24}
                        blurRadius={16}
                        refraction={0.18}
                        className="gap-2 p-6"
                      >
                        {selectedEnvironments.map((environment) => (
                          <Text
                            key={environment.environmentId}
                            className="text-center text-base text-foreground-secondary"
                          >
                            {selectedEnvironments.length > 1 ? `${environment.label}: ` : null}
                            {environment.error}
                          </Text>
                        ))}
                      </GlassSurface>
                    ) : (
                      <View className="gap-2 py-16">
                        {selectedEnvironments.map((environment) => (
                          <Text
                            key={environment.environmentId}
                            className="text-center text-base text-foreground-muted"
                          >
                            {selectedEnvironments.length > 1 ? `${environment.label}: ` : null}
                            {environment.error}
                          </Text>
                        ))}
                      </View>
                    )
                  ) : hiddenProviders.size > 0 &&
                    merged.providers.length === 0 &&
                    sourceMessages.length === 0 &&
                    progress.label === null ? (
                    Platform.OS === "android" || Platform.OS === "ios" ? (
                      <EmptyState
                        variant="plain"
                        title={gt({ context: "screen title" })`Usage`}
                        detail={gt`No activity matches these filters.`}
                      />
                    ) : (
                      <Text className="py-16 text-center text-base text-foreground-muted">
                        <T>No activity matches these filters.</T>
                      </Text>
                    )
                  ) : (
                    <>
                      {sourceMessages.map((message) => (
                        <Text key={message} className="text-sm text-foreground-muted">
                          {message}
                        </Text>
                      ))}
                      <UsageUpdating dimmed={progress.dimmed} label={progress.label}>
                        {wide ? (
                          <View className="flex-row gap-6">
                            {Platform.OS === "android" || Platform.OS === "ios" ? (
                              <GlassSurface
                                tuningGroup="containers"
                                backdropChannel="wallpaper"
                                cornerRadius={24}
                                blurRadius={16}
                                refraction={0.18}
                                className="w-72 gap-4 p-4"
                              >
                                <UsageSummary
                                  merged={merged}
                                  metric={metric}
                                  scrubPoint={scrubPoint}
                                  isPast24Hours={isPast24Hours}
                                  timeZone={window.timeZone}
                                />
                                <UsageRows entries={merged.providers} metric={metric} />
                              </GlassSurface>
                            ) : (
                              <View className="w-72 gap-4 rounded-[24px] border-continuous bg-grouped-card p-4">
                                <UsageSummary
                                  merged={merged}
                                  metric={metric}
                                  scrubPoint={scrubPoint}
                                  isPast24Hours={isPast24Hours}
                                  timeZone={window.timeZone}
                                />
                                <UsageRows entries={merged.providers} metric={metric} />
                              </View>
                            )}
                            <View className="min-w-0 flex-1">
                              <ChartCard
                                {...chart}
                                height={WIDE_CHART_HEIGHT}
                                fill
                                title={
                                  isPast24Hours
                                    ? metric === "cost"
                                      ? gt`Hourly cost`
                                      : gt`Hourly processed tokens`
                                    : metric === "cost"
                                      ? gt`Daily cost`
                                      : gt`Daily processed tokens`
                                }
                              />
                            </View>
                          </View>
                        ) : (
                          <ChartCard {...chart} height={CHART_HEIGHT} />
                        )}
                        <TotalsSection
                          merged={merged}
                          isPast24Hours={isPast24Hours}
                          columns={width >= 1040 ? 6 : wide ? 3 : 2}
                        />
                        <BreakdownSection merged={merged} metric={metric} wide={wide} />
                        {merged.models.length > 0 ? (
                          <SettingsSection
                            title={gt`By model`}
                            trailing={
                              environments.length > 0 &&
                              unpricedModels.length === 0 &&
                              customModels.length > 0 ? (
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={gt`Model prices`}
                                  hitSlop={8}
                                  onPress={() => setPriceSheet({ open: true, initialModel: null })}
                                  className="rounded-full bg-primary/10 px-3 py-1 active:opacity-70"
                                >
                                  <Text className="text-xs font-t3-medium text-primary-text">
                                    {gt`Model prices`}
                                  </Text>
                                </Pressable>
                              ) : undefined
                            }
                          >
                            {unpricedModels.length > 0 && environments.length > 0
                              ? (() => {
                                  const unpricedTitle = gt`${plural(
                                    { count: unpricedModels.length },
                                    {
                                      one: part`${{ count: unpricedModels.length }} unpriced model`,
                                      other: part`${{ count: unpricedModels.length }} unpriced models`,
                                    },
                                  )}`;
                                  const unpricedSubtitle = gt`${{
                                    tokens: tokenLabel(
                                      unpricedTokensTotal,
                                      formatTokens(unpricedTokensTotal, formattingLocale),
                                      m,
                                    ),
                                  }} · Tap to set prices or mappings`;
                                  return (
                                    <RowPressable
                                      accessibilityRole="button"
                                      accessibilityLabel={`${unpricedTitle}, ${unpricedSubtitle}`}
                                      onPress={() =>
                                        setPriceSheet({ open: true, initialModel: null })
                                      }
                                      className="flex-row items-center gap-3 border-b border-border-subtle px-4 py-3 active:opacity-70"
                                    >
                                      <SymbolView
                                        name="tag"
                                        size={18}
                                        tintColorClassName="accent-primary-text"
                                      />
                                      <View className="min-w-0 flex-1 gap-0.5">
                                        <Text
                                          className="text-sm font-t3-semibold text-foreground"
                                          numberOfLines={1}
                                        >
                                          {unpricedTitle}
                                        </Text>
                                        <Text
                                          className="text-xs tabular-nums text-foreground-muted"
                                          numberOfLines={2}
                                        >
                                          {unpricedSubtitle}
                                        </Text>
                                      </View>
                                      <View className="flex-row items-center gap-1.5">
                                        <View className="rounded-full bg-primary/15 px-3 py-1.5">
                                          <Text className="text-xs font-t3-semibold text-primary-text">
                                            {gt`Fix prices`}
                                          </Text>
                                        </View>
                                        <SymbolView
                                          name="chevron.right"
                                          size={13}
                                          tintColorClassName="accent-primary-text"
                                        />
                                      </View>
                                    </RowPressable>
                                  );
                                })()
                              : null}
                            <View className={environments.length > 0 ? "px-4 py-2.5" : "p-4"}>
                              <UsageRows
                                entries={merged.models}
                                metric={metric}
                                columns={wide ? 2 : 1}
                                onSelectModel={
                                  environments.length > 0 ? handleSelectModel : undefined
                                }
                                priceTargets={selectedPriceTargets}
                              />
                            </View>
                          </SettingsSection>
                        ) : null}
                      </UsageUpdating>
                    </>
                  )}
                </>
              )}
            </Animated.View>
          </View>
          <WallpaperAttributionFooter />
        </ScrollView>
      )}
      {!headerOnly && priceSheet.open ? (
        <UsageModelPricesSheet
          usage={environments}
          models={merged.models}
          initialSelectedEnvironmentIds={selectedEnvironmentIds}
          initialModel={priceSheet.initialModel}
          onClose={() => setPriceSheet({ open: false, initialModel: null })}
        />
      ) : null}
    </SettingsScreen>
  );
}

function WrappedBanner({
  unopened,
  onPress,
}: {
  readonly unopened: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const content = (
    <>
      <View className="flex-1 gap-0.5 pr-3">
        <View className="flex-row items-center gap-1.5">
          <Text className="text-xs font-t3-semibold text-primary">
            <T>Wrapped 2026</T>
          </Text>
          {unopened ? <View className="size-2 rounded-full bg-primary" /> : null}
        </View>
        <Text className="text-base font-t3-medium text-foreground">
          <T>See your year across connected machines</T>
        </Text>
      </View>
      <SymbolView name="chevron.right" size={13} tintColorClassName="accent-foreground-tertiary" />
    </>
  );

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open Wrapped 2026`}
        onPress={onPress}
        className="active:opacity-80"
      >
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={24}
          blurRadius={16}
          refraction={0.18}
          className="flex-row items-center justify-between px-4 py-3.5"
        >
          {content}
        </GlassSurface>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open Wrapped 2026`}
      onPress={onPress}
      className="flex-row items-center justify-between rounded-[24px] border-continuous bg-grouped-card px-4 py-3.5 active:opacity-80"
    >
      {content}
    </Pressable>
  );
}

function AnimatedUsageUpdatingBody({
  dimmed,
  reduceMotion,
  fadeMs,
  delayMs,
  children,
}: {
  readonly dimmed: boolean;
  readonly reduceMotion: boolean;
  readonly fadeMs: number;
  readonly delayMs: number;
  readonly children: ReactNode;
}) {
  const opacity = Reanimated.useSharedValue(dimmed ? 0.5 : 1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates usage content opacity during refreshes via Reanimated scaled by app animation speed
  useEffect(() => {
    const target = dimmed ? 0.5 : 1;
    if (reduceMotion) {
      opacity.set(target);
      return;
    }
    const timing = Reanimated.withTiming(target, {
      duration: fadeMs,
      easing: Reanimated.Easing.out(Reanimated.Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
    // The delay keeps a quick refresh from flashing the content.
    opacity.set(dimmed ? Reanimated.withDelay(delayMs, timing) : timing);
    return () => {
      Reanimated.cancelAnimation(opacity);
    };
  }, [delayMs, dimmed, fadeMs, opacity, reduceMotion]);

  const animatedStyle = Reanimated.useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <Animated.View style={animatedStyle} className="gap-6" accessibilityState={{ busy: dimmed }}>
      {children}
    </Animated.View>
  );
}

function UsageUpdating({
  dimmed,
  label,
  children,
}: {
  readonly dimmed: boolean;
  readonly label: string | null;
  readonly children: ReactNode;
}) {
  const reduceMotion = useReduceMotionEnabled();
  const animationSpeed = useAppAnimationSpeed();
  const fadeMs = scaleAnimationDuration(150, animationSpeed);
  const delayMs = scaleAnimationDuration(150, animationSpeed);

  return (
    <View>
      {HAS_REANIMATED_WORKLET_HOOKS ? (
        <AnimatedUsageUpdatingBody
          dimmed={dimmed}
          reduceMotion={reduceMotion}
          fadeMs={fadeMs}
          delayMs={delayMs}
        >
          {children}
        </AnimatedUsageUpdatingBody>
      ) : (
        <View
          style={{ opacity: dimmed ? 0.5 : 1 }}
          className="gap-6"
          accessibilityState={{ busy: dimmed }}
        >
          {children}
        </View>
      )}
      {label !== null ? (
        <Animated.View
          entering={FadeIn.delay(delayMs).duration(fadeMs).reduceMotion(ReduceMotion.System)}
          accessibilityLiveRegion="polite"
          pointerEvents="none"
          className="absolute right-4 top-4 h-5 max-w-[55%] flex-row items-center gap-1.5"
        >
          <AppActivityIndicator size="small" colorClassName="accent-adaptive-sky-600-400" />
          <Text className="shrink text-sm text-adaptive-sky-600-400" numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const ChartCard = memo(function ChartCard(props: {
  readonly merged: MergedUsage;
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly isPast24Hours: boolean;
  readonly timeZone: string;
  readonly height: number;
  readonly scrubPoint?: UsageChartScrubPoint | null;
  readonly onScrubPointChange?: (point: UsageChartScrubPoint | null) => void;
  /** Replaces the summary when it sits beside the chart. */
  readonly title?: string;
  /** Grows the chart past `height` to match a taller neighbouring column. */
  readonly fill?: boolean;
}) {
  const { merged, metric } = props;
  const locale = useLocale();
  const hasActivity = props.daily.some((period) => period.totalTokens > 0);
  const [fillHeight, setFillHeight] = useState(0);
  const height = props.fill ? Math.max(fillHeight, props.height) : props.height;
  const chart = hasActivity ? (
    <UsageDailyChart
      days={props.days}
      daily={props.daily}
      metric={metric}
      height={height}
      isPast24Hours={props.isPast24Hours}
      timeZone={props.timeZone}
      onScrubPointChange={props.onScrubPointChange}
    />
  ) : (
    <View style={{ height }} className="items-center justify-center">
      <Text className="text-base text-foreground-muted">
        <T>No activity in this window.</T>
      </Text>
    </View>
  );

  const cardContent = (
    <>
      {props.title ? (
        <Text className="text-sm font-t3-medium text-foreground">{props.title}</Text>
      ) : (
        <UsageSummary
          merged={merged}
          metric={metric}
          scrubPoint={props.scrubPoint}
          isPast24Hours={props.isPast24Hours}
          timeZone={props.timeZone}
        />
      )}

      {props.fill ? (
        // Absolute so the measured slot can shrink again when the neighbour gets shorter.
        <View
          className="flex-1"
          style={{ minHeight: props.height }}
          onLayout={(event) => setFillHeight(event.nativeEvent.layout.height)}
        >
          <View className="absolute inset-0">{chart}</View>
        </View>
      ) : (
        chart
      )}

      <View className="flex-row items-center justify-between">
        <Text className="text-xs text-foreground-tertiary">
          {props.isPast24Hours
            ? usageAxisHourLabel(props.days[0] ?? "", locale, props.timeZone)
            : usageAxisDayLabel(props.sinceDay, locale)}
        </Text>
        <Text className="text-xs text-foreground-tertiary">
          {props.isPast24Hours
            ? usageAxisHourLabel(props.days[props.days.length - 1] ?? "", locale, props.timeZone)
            : usageAxisDayLabel(props.untilDay, locale)}
        </Text>
      </View>
      {props.title ? null : <UsageRows entries={merged.providers} metric={metric} />}
    </>
  );

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        blurRadius={16}
        refraction={0.18}
        className={cn("gap-4 p-4", props.fill && "flex-1")}
      >
        {cardContent}
      </GlassSurface>
    );
  }

  return (
    <View
      className={`gap-4 rounded-[24px] border-continuous bg-grouped-card p-4${props.fill ? " flex-1" : ""}`}
    >
      {cardContent}
    </View>
  );
});

function sessionLabel(count: number, locale: string, resolve: MessageResolver) {
  const formatted = formatCount(count, locale);
  return resolve(
    msg`${plural({ count }, { one: part`${{ formatted }} session`, other: part`${{ formatted }} sessions` })}`,
  );
}

function tokenLabel(count: number, tokens: string, resolve: MessageResolver) {
  return resolve(
    msg`${plural({ count }, { one: part`${{ tokens }} token`, other: part`${{ tokens }} tokens` })}`,
  );
}

const UsageSummary = memo(function UsageSummary({
  merged,
  metric,
  scrubPoint = null,
  isPast24Hours = false,
  timeZone,
}: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
  readonly scrubPoint?: UsageChartScrubPoint | null;
  readonly isPast24Hours?: boolean;
  readonly timeZone?: string;
}) {
  const m = useMessages();
  const gt = useGT();
  const uiLocale = useLocale();
  const locale = useFormattingLocale();
  const sessions = sessionLabel(merged.sessions, locale, m);
  const displayedCost = scrubPoint ? scrubPoint.costUsd : merged.costUsd;
  const displayedTokens = scrubPoint ? scrubPoint.totalTokens : merged.totalTokens;
  const scrubPeriod = scrubPoint
    ? isPast24Hours
      ? usageAxisHourLabel(scrubPoint.day, uiLocale, timeZone)
      : scrubPoint.endDay !== scrubPoint.day
        ? `${usageAxisDayLabel(scrubPoint.day, uiLocale)} – ${usageAxisDayLabel(scrubPoint.endDay, uiLocale)}`
        : usageAxisDayLabel(scrubPoint.day, uiLocale)
    : null;
  const subtitle = scrubPoint
    ? metric === "cost"
      ? `${scrubPeriod} · ${tokenLabel(scrubPoint.totalTokens, formatTokens(scrubPoint.totalTokens, locale), m)}`
      : `${scrubPeriod} · ${formatUsd(scrubPoint.costUsd, locale)}`
    : `${sessions}${metric === "cost" ? ` · ${gt`API estimate`}` : ""}`;

  const heroValue = metric === "cost" ? displayedCost : displayedTokens;
  const heroFormatted =
    metric === "cost" ? formatUsd(displayedCost, locale) : formatTokens(displayedTokens, locale);
  const subtitleValue = scrubPoint
    ? metric === "cost"
      ? scrubPoint.totalTokens
      : scrubPoint.costUsd
    : merged.sessions;

  return (
    <View
      accessible
      accessibilityLabel={
        metric === "tokens"
          ? `${tokenLabel(displayedTokens, formatCount(displayedTokens, locale), m)}, ${scrubPoint ? subtitle : sessions}`
          : undefined
      }
      className="gap-0.5"
    >
      <RollingNumber
        value={heroValue}
        formatted={heroFormatted}
        slideDistance={22}
        className="text-4xl font-t3-bold text-foreground"
        adjustsFontSizeToFit
        numberOfLines={1}
      />
      <RollingNumber
        value={subtitleValue}
        formatted={subtitle}
        slideDistance={10}
        className="text-sm text-foreground-muted"
        numberOfLines={1}
      />
    </View>
  );
});

const UsageRows = memo(function UsageRows({
  entries,
  metric,
  columns = 1,
  onSelectModel,
  priceTargets,
}: {
  readonly entries: MergedUsage["providers"] | MergedUsage["models"];
  readonly metric: UsageChartMetric;
  readonly columns?: 1 | 2;
  readonly onSelectModel?: (entry: ModelTotals) => void;
  readonly priceTargets?: readonly UsagePriceTarget[];
}) {
  const colors = useProviderColors();
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const cost = metric === "cost";
  const ordered = useMemo(
    () =>
      // Hermes lacks toSorted.
      [...entries].sort((a, b) =>
        cost
          ? b.costUsd - a.costUsd || b.totalTokens - a.totalTokens
          : b.totalTokens - a.totalTokens || b.costUsd - a.costUsd,
      ),
    [cost, entries],
  );
  if (entries.length === 0) return null;
  const isInteractive = onSelectModel !== undefined;
  return (
    <View className={cn("flex-row flex-wrap", isInteractive ? "gap-y-1.5" : "gap-y-4")}>
      {ordered.map((entry, index) => {
        const { provider } = entry;
        const model = "model" in entry;
        const tappable = model && onSelectModel !== undefined;
        const unpriced = model && isUsageModelUnpriced(entry);
        const pricingStatus =
          model && priceTargets !== undefined
            ? describeModelPricing(priceTargets, entry.model)
            : ({ kind: "automatic" } as const);
        const pricingTag =
          pricingStatus.kind === "alias"
            ? gt({ context: "model pricing status" })`Mapped`
            : pricingStatus.kind === "price"
              ? gt({ context: "model pricing status" })`Custom`
              : pricingStatus.kind === "mixed"
                ? gt({ context: "model pricing status across environments" })`Mixed`
                : null;
        const amount = unpriced
          ? gt({ context: "model with no known price" })`Unpriced`
          : formatUsd(entry.costUsd, locale);
        const tokens = formatTokens(entry.totalTokens, locale);
        const share =
          cost && unpriced
            ? null
            : formatPercent(cost ? entry.costShare : entry.tokenShare, undefined, locale);
        const name = model ? entry.model : PROVIDER_LABEL[provider];
        const detail = model ? PROVIDER_LABEL[provider] : sessionLabel(entry.sessions, locale, m);
        const spokenTokens = tokenLabel(
          entry.totalTokens,
          formatCount(entry.totalTokens, locale),
          m,
        );
        const accessibilityLabel = [
          name,
          detail,
          pricingTag,
          cost ? amount : spokenTokens,
          share && (cost ? gt`${{ share }} of cost` : gt`${{ share }} of tokens`),
          cost ? spokenTokens : amount,
        ]
          .filter(Boolean)
          .join(", ");
        const rowContent = (
          <>
            <ProviderIcon provider={provider === "claude" ? "claudeAgent" : provider} size={20} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-base font-t3-medium text-foreground" numberOfLines={2}>
                {name}
              </Text>
              <View className="flex-row items-center gap-1.5">
                {model ? null : (
                  <View
                    className="size-2 rounded-full"
                    style={{ backgroundColor: colors[provider] }}
                  />
                )}
                {share ? (
                  <RollingNumber
                    value={cost ? entry.costShare : entry.tokenShare}
                    formatted={share}
                    slideDistance={10}
                    className="text-sm text-foreground-muted"
                  />
                ) : null}
                <Text
                  className="shrink text-sm tabular-nums text-foreground-muted"
                  numberOfLines={1}
                >
                  {share
                    ? `· ${[detail, pricingTag].filter(Boolean).join(" · ")}`
                    : [detail, pricingTag].filter(Boolean).join(" · ")}
                </Text>
              </View>
            </View>
            <View className="max-w-[46%] items-end gap-0.5">
              <RollingNumber
                value={cost ? (unpriced ? null : entry.costUsd) : entry.totalTokens}
                formatted={cost ? amount : tokens}
                align="right"
                slideDistance={12}
                className={cn(
                  "text-base font-t3-medium",
                  cost && unpriced && tappable ? "text-primary-text" : "text-foreground",
                )}
              />
              <RollingNumber
                value={cost ? entry.totalTokens : unpriced ? null : entry.costUsd}
                formatted={cost ? tokenLabel(entry.totalTokens, tokens, m) : amount}
                align="right"
                slideDistance={10}
                className={cn(
                  "text-sm",
                  !cost && unpriced && tappable
                    ? "font-t3-medium text-primary-text"
                    : "text-foreground-muted",
                )}
              />
            </View>
            {tappable ? (
              <SymbolView
                name="chevron.right"
                size={13}
                tintColorClassName={unpriced ? "accent-primary-text" : "accent-foreground-tertiary"}
              />
            ) : null}
          </>
        );
        if (model && onSelectModel !== undefined) {
          return (
            <View
              key={`${provider}:${entry.model}`}
              className={columns === 1 ? "w-full" : index % 2 === 0 ? "w-1/2 pr-2" : "w-1/2 pl-2"}
            >
              <RowPressable
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                accessibilityHint={gt`Edit model price or mapping`}
                onPress={() => onSelectModel(entry)}
                className={cn(
                  "flex-row items-center gap-3 rounded-xl px-2 py-1.5 active:opacity-70",
                  columns === 1 && "-mx-2",
                )}
              >
                {rowContent}
              </RowPressable>
            </View>
          );
        }
        return (
          <View
            key={model ? `${provider}:${entry.model}` : provider}
            accessible
            accessibilityLabel={accessibilityLabel}
            className={cn(
              "flex-row items-center gap-3",
              columns === 1 ? "w-full" : index % 2 === 0 ? "w-1/2 pr-4" : "w-1/2 pl-4",
            )}
          >
            {rowContent}
          </View>
        );
      })}
    </View>
  );
});

const TotalsSection = memo(function TotalsSection(props: {
  readonly merged: MergedUsage;
  readonly isPast24Hours: boolean;
  readonly columns: number;
}) {
  const { merged } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const activePeriods = (props.isPast24Hours ? merged.hourly : merged.daily).filter(
    (period) => period.totalTokens > 0,
  ).length;
  const periodAverage = activePeriods === 0 ? 0 : merged.totalTokens / activePeriods;
  const observedInput = merged.uncachedInputTokens + merged.cachedInputTokens;
  const cachedShare = observedInput === 0 ? 0 : merged.cachedInputTokens / observedInput;
  const { thinking } = splitOutputTokens(merged);

  return (
    <SettingsSection title={gt`Totals`}>
      <View className="flex-row flex-wrap gap-y-5 px-2 py-4">
        <MetricCell
          columns={props.columns}
          label={gt`Processed tokens`}
          numericValue={merged.totalTokens}
          value={formatTokens(merged.totalTokens, locale)}
          detail={
            props.isPast24Hours
              ? gt`${{ tokens: formatTokens(periodAverage, locale) }} per active hour`
              : gt`${{ tokens: formatTokens(periodAverage, locale) }} per active day`
          }
        />
        <MetricCell
          columns={props.columns}
          label={gt`Cache savings`}
          numericValue={
            merged.costQuality.cacheSavingsStatus === "complete"
              ? merged.costQuality.cacheSavingsUsd
              : null
          }
          value={formatCacheSavings(merged.costQuality, m, locale)}
          detail={
            merged.costQuality.cacheSavingsStatus === "complete" && merged.costUsd > 0
              ? gt`${{
                  ratio: new Intl.NumberFormat(locale, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  }).format(merged.costQuality.cacheSavingsUsd / merged.costUsd),
                }}x the raw cost`
              : gt({
                  context: "detail under the cache savings amount, compared with full input prices",
                })`vs full input rates`
          }
        />
        <MetricCell
          columns={props.columns}
          label={gt`Cached input`}
          numericValue={merged.cachedInputTokens}
          value={formatTokens(merged.cachedInputTokens, locale)}
          detail={gt`${{ share: formatPercent(cachedShare, undefined, locale) }} of observed input`}
        />
        <MetricCell
          columns={props.columns}
          label={gt`Uncached input`}
          numericValue={merged.uncachedInputTokens}
          value={formatTokens(merged.uncachedInputTokens, locale)}
          detail={gt`${plural(
            { n: merged.cacheCreationTokens },
            {
              one: part`${{ tokens: formatTokens(merged.cacheCreationTokens, locale) }} token written to cache`,
              other: part`${{ tokens: formatTokens(merged.cacheCreationTokens, locale) }} tokens written to cache`,
            },
          )}`}
        />
        <MetricCell
          columns={props.columns}
          label={gt({ context: "output tokens" })`Output`}
          numericValue={merged.outputTokens}
          value={formatTokens(merged.outputTokens, locale)}
          detail={
            thinking > 0 ? gt`incl. ${{ tokens: formatTokens(thinking, locale) }} reasoning` : null
          }
        />
        <MetricCell
          columns={props.columns}
          label={gt({ context: "share of usage records with no known price" })`Unpriced`}
          numericValue={merged.costQuality.unpricedShare}
          value={formatPercent(merged.costQuality.unpricedShare, undefined, locale)}
          detail={gt({
            context: "detail under a percentage of usage records that have no known price",
          })`of records, excluded from cost`}
        />
      </View>
    </SettingsSection>
  );
});

const BreakdownSection = memo(function BreakdownSection(props: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
  readonly wide: boolean;
}) {
  const tokens = props.metric === "tokens";
  const { categoryCost, speedCost } = props.merged;
  const { thinking, otherOutput } = splitOutputTokens(props.merged);
  const colors = useUsageMixColors();
  const gt = useGT();
  const locale = useFormattingLocale();
  const byType = [
    {
      label: gt({ context: "input tokens" })`Input`,
      value: tokens ? props.merged.uncachedInputTokens : categoryCost.input,
      color: colors.input,
    },
    {
      label: gt`Cache read`,
      value: tokens ? props.merged.cachedInputTokens : categoryCost.cacheRead,
      color: colors.cacheRead,
    },
    {
      label: gt`Cache write`,
      value: tokens ? props.merged.cacheCreationTokens : categoryCost.cacheWrite,
      color: colors.cacheWrite,
    },
    {
      label: gt`Thinking`,
      value: tokens ? thinking : 0,
      color: colors.other,
    },
    {
      label: tokens && thinking > 0 ? gt`Other output` : gt({ context: "output tokens" })`Output`,
      value: tokens ? otherOutput : categoryCost.output,
      color: colors.output,
    },
    // Reported cost with no rates to split it, or from older servers. Below a
    // cent it is rounding, not usage.
    {
      label: gt({ context: "cost category" })`Other`,
      value: !tokens && categoryCost.unsplit >= 0.005 ? categoryCost.unsplit : 0,
      color: colors.other,
    },
  ];
  const bySpeed = [
    {
      label: gt({ context: "model speed tier" })`Standard`,
      value: speedCost.standard,
      color: colors.standard,
    },
    {
      label: gt({ context: "model speed tier" })`Fast`,
      value: speedCost.fast,
      color: colors.fast,
    },
    {
      label: gt({ context: "model speed tier" })`Ultrafast`,
      value: speedCost.ultrafast,
      color: colors.ultrafast,
    },
  ];
  if (tokens ? props.merged.totalTokens <= 0 : props.merged.costUsd <= 0) return null;

  return (
    <SettingsSection
      title={
        tokens
          ? gt({ context: "usage view tab" })`Tokens`
          : gt({ context: "section heading" })`Cost`
      }
    >
      <View className={props.wide ? "flex-row" : undefined}>
        <View className={props.wide ? "min-w-0 flex-1" : undefined}>
          <ShareBar label={gt`By type`} segments={byType} metric={props.metric} />
        </View>
        {!tokens && speedCost.fast + speedCost.ultrafast > 0 ? (
          <View
            className={
              props.wide
                ? "min-w-0 flex-1 border-l border-border-subtle"
                : "border-t border-border-subtle"
            }
          >
            <ShareBar
              label={gt`By speed`}
              segments={bySpeed}
              metric="cost"
              aside={gt`${{ cost: formatUsd(speedCost.premium, locale) }} premium`}
              asideValue={speedCost.premium}
            />
          </View>
        ) : null}
      </View>
    </SettingsSection>
  );
});

function AnimatedShareBarSegment({
  width,
  marginLeft,
  color,
  reduceMotion,
  durationMs,
}: {
  readonly width: number;
  readonly marginLeft: number;
  readonly color: string;
  readonly reduceMotion: boolean;
  readonly durationMs: number;
}) {
  const animatedWidth = Reanimated.useSharedValue(width);
  const animatedMarginLeft = Reanimated.useSharedValue(marginLeft);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates share-bar segment geometry via Reanimated scaled by app animation speed
  useEffect(() => {
    if (reduceMotion) {
      animatedWidth.set(width);
      animatedMarginLeft.set(marginLeft);
      return;
    }
    const config = {
      duration: durationMs,
      easing: Reanimated.Easing.out(Reanimated.Easing.cubic),
      reduceMotion: ReduceMotion.System,
    };
    animatedWidth.set(Reanimated.withTiming(width, config));
    animatedMarginLeft.set(Reanimated.withTiming(marginLeft, config));
    return () => {
      Reanimated.cancelAnimation(animatedWidth);
      Reanimated.cancelAnimation(animatedMarginLeft);
    };
  }, [animatedMarginLeft, animatedWidth, durationMs, marginLeft, reduceMotion, width]);

  const segmentStyle = Reanimated.useAnimatedStyle(() => ({
    width: animatedWidth.value,
    marginLeft: animatedMarginLeft.value,
  }));

  return (
    <Animated.View
      className="h-full rounded-sm"
      style={[{ backgroundColor: color }, segmentStyle]}
    />
  );
}

function ShareBar(props: {
  readonly metric: UsageChartMetric;
  readonly label: string;
  readonly segments: readonly { label: string; value: number; color: string }[];
  readonly aside?: string;
  readonly asideValue?: number;
}) {
  const locale = useFormattingLocale();
  const reduceMotion = useReduceMotionEnabled();
  const animationSpeed = useAppAnimationSpeed();
  const segmentDurationMs = scaleAnimationDuration(280, animationSpeed);
  const [trackWidth, setTrackWidth] = useState(0);
  const visible = props.segments.filter((segment) => segment.value > 0);
  const total = visible.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0) return null;

  const widths = computeShareBarWidths(
    props.segments.map((segment) => segment.value),
    trackWidth,
    2,
  );
  const firstPositiveIndex = widths.findIndex((segmentWidth) => segmentWidth > 0);

  return (
    <View className="gap-3 p-4">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="text-sm text-foreground-muted">{props.label}</Text>
        {props.aside ? (
          <RollingNumber
            value={props.asideValue}
            formatted={props.aside}
            align="right"
            slideDistance={10}
            className="text-sm text-foreground-muted"
          />
        ) : null}
      </View>
      <View
        className="h-2.5 flex-row overflow-hidden rounded-full bg-subtle"
        onLayout={(event) => {
          const nextWidth = event.nativeEvent.layout.width;
          if (Math.abs(nextWidth - trackWidth) > 0.5) setTrackWidth(nextWidth);
        }}
      >
        {trackWidth > 0
          ? props.segments.map((segment, index) => {
              const segmentWidth = widths[index] ?? 0;
              const marginLeft =
                segmentWidth > 0 && firstPositiveIndex >= 0 && index > firstPositiveIndex ? 2 : 0;
              return HAS_REANIMATED_WORKLET_HOOKS ? (
                <AnimatedShareBarSegment
                  key={segment.label}
                  width={segmentWidth}
                  marginLeft={marginLeft}
                  color={segment.color}
                  reduceMotion={reduceMotion}
                  durationMs={segmentDurationMs}
                />
              ) : (
                <View
                  key={segment.label}
                  className="h-full rounded-sm"
                  style={{
                    width: segmentWidth,
                    marginLeft,
                    backgroundColor: segment.color,
                  }}
                />
              );
            })
          : visible.map((segment, index) => (
              <View
                key={segment.label}
                className="h-full rounded-sm"
                // Grow by percent share: flex-grow values summing under 1 leave part of the track empty.
                style={{
                  flex: (segment.value / total) * 100,
                  marginLeft: index > 0 ? 2 : 0,
                  backgroundColor: segment.color,
                }}
              />
            ))}
      </View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5">
        {visible.map((segment) => (
          <View key={segment.label} className="flex-row items-center gap-1.5">
            <View className="size-2 rounded-sm" style={{ backgroundColor: segment.color }} />
            <Text className="text-sm text-foreground-muted">{segment.label}</Text>
            <RollingNumber
              value={segment.value}
              formatted={
                props.metric === "tokens"
                  ? formatTokens(segment.value, locale)
                  : formatUsd(segment.value, locale)
              }
              slideDistance={10}
              className="text-sm text-foreground"
            />
          </View>
        ))}
      </View>
    </View>
  );
}

function MetricCell(props: {
  readonly label: string;
  readonly numericValue?: number | null;
  readonly value: string;
  readonly detail: string | null;
  readonly columns: number;
}) {
  return (
    <View accessible className="gap-0.5 px-2" style={{ width: `${100 / props.columns}%` }}>
      <Text className="text-sm text-foreground-muted">{props.label}</Text>
      <RollingNumber
        value={props.numericValue}
        formatted={props.value}
        slideDistance={14}
        className="text-xl font-t3-medium text-foreground"
      />
      {props.detail ? (
        <Text className="text-xs text-foreground-tertiary">{props.detail}</Text>
      ) : null}
    </View>
  );
}

function usageEnvironmentStatus(
  environment: EnvironmentUsageStatus,
  refreshing: boolean,
  resolve: MessageResolver,
): string {
  if (
    environment.summary &&
    !isCompatibleUsageContractVersion(environment.summary.contractVersion, USAGE_CONTRACT_VERSION)
  ) {
    return formatUsageContractMismatch(
      environment.label,
      {
        direction:
          environment.summary.contractVersion < USAGE_CONTRACT_VERSION
            ? "serverBehind"
            : "clientBehind",
      },
      resolve,
    );
  }
  if (environment.error)
    return environment.summary
      ? resolve(msg`${{ error: environment.error }} Showing saved totals.`)
      : environment.error;
  if (!environment.isConnected)
    return environment.summary
      ? resolve(msg("Disconnected · showing saved usage"))
      : resolve(msg("Waiting for connection…"));
  const progress = usageEnvironmentProgress(environment, refreshing);
  if (progress.phase === "loading") return resolve(msg("Loading usage…"));
  if (progress.phase === "stale") return resolve(msg("Updating usage…"));
  if (progress.phase === "partway")
    return updatingProvidersLabel(progress.providers, providerLabel, resolve);
  return resolve(msg("Usage up to date"));
}
