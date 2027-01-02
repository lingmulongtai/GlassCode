import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { formatPercent, formatTokens, formatUsd, makeWindow } from "@t3tools/shared/usageFormat";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, T, useGT, Var } from "gt-react-native";
import { useMemo, type ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetGlassRoot } from "../../components/ui/SheetGlassRoot";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import {
  environmentThreadDetails,
  environmentThreads,
  environmentThreadShells,
} from "../../state/threads";
import { useUsage } from "../../state/usage";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { KNOWN_BASE_MODEL_RATES } from "../usage/usagePriceOverrides";
import { useUsageLimitEstimates } from "../usage/useUsageLimitEstimates";
import { computeThreadContextHud, formatCountdownMmSs } from "./threadContextHud";
import {
  aggregateThreadTokenUsage,
  buildModelRateMapFromUsageSummary,
  estimateThreadLimitShares,
} from "./threadTokenUsage";

export type ThreadUsageRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
};

const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();

function UsageGlassCard(props: { readonly className?: string; readonly children: ReactNode }) {
  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="content"
        cornerRadius={24}
        blurRadius={18}
        refraction={0.18}
        className={props.className}
      >
        {props.children}
      </GlassSurface>
    );
  }
  return (
    <View className={cn("rounded-[24px] border-continuous bg-grouped-card", props.className)}>
      {props.children}
    </View>
  );
}

function StatTile(props: {
  readonly label: string;
  readonly value: string;
  readonly subline: string;
  readonly isDark: boolean;
}) {
  return (
    <View
      className="min-w-0 flex-1 gap-1 rounded-2xl px-3.5 py-3"
      style={{
        borderCurve: "continuous",
        backgroundColor: props.isDark ? "rgba(255, 255, 255, 0.055)" : "rgba(15, 23, 42, 0.045)",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: props.isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.08)",
      }}
    >
      <Text className="text-xs font-t3-medium text-foreground-muted" numberOfLines={1}>
        {props.label}
      </Text>
      <Text className="text-lg font-t3-bold tabular-nums text-foreground" numberOfLines={1}>
        {props.value}
      </Text>
      <Text className="text-xs tabular-nums text-foreground-secondary" numberOfLines={1}>
        {props.subline}
      </Text>
    </View>
  );
}

export function ThreadUsageSheet({ route }: StaticScreenProps<ThreadUsageRouteParams>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const locale = useFormattingLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const { environmentId, threadId } = route.params;
  const threadRef = scopeThreadRef(environmentId, threadId);
  const threadStateResult = useAtomValue(environmentThreads.stateAtom(environmentId, threadId));
  const threadState = AsyncResult.isSuccess(threadStateResult) ? threadStateResult.value : null;
  const threadShell = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  const detail = useAtomValue(environmentThreadDetails.threadAtom(threadRef));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);

  const now = useNowMinuteMs();
  const usageWindow = useMemo(() => makeWindow(30), []);
  const selectedEnvironmentIds = useMemo(() => new Set([environmentId]), [environmentId]);
  const { selectedEnvironments } = useUsage(
    usageWindow,
    selectedEnvironmentIds,
    NO_HIDDEN_PROVIDERS,
    true,
  );

  const selectedPresentations = useMemo(() => {
    const filtered = new Map([...presentations].filter(([id]) => id === environmentId));
    return filtered.size > 0 ? filtered : presentations;
  }, [environmentId, presentations]);

  const pools = useMemo(
    () => collectLimitPools(collectLimitAccounts(selectedPresentations), now),
    [now, selectedPresentations],
  );

  const { poolWindowEstimates } = useUsageLimitEstimates({
    pools,
    selectedEnvironmentIds,
    now,
    active: pools.length > 0,
  });

  const rateMap = useMemo(() => {
    const buckets = selectedEnvironments.flatMap((env) => env.summary?.buckets ?? []);
    return buildModelRateMapFromUsageSummary({
      buckets,
      priceOverrides: serverConfig?.settings.usagePriceOverrides,
      modelAliases: serverConfig?.settings.usageModelAliases,
      fallbackBaseRates: KNOWN_BASE_MODEL_RATES,
    });
  }, [
    selectedEnvironments,
    serverConfig?.settings.usageModelAliases,
    serverConfig?.settings.usagePriceOverrides,
  ]);

  const fallbackModel =
    threadShell?.modelSelection.model ?? detail?.projection.thread.modelSelection.model ?? null;

  const summary = useMemo(
    () =>
      aggregateThreadTokenUsage({
        providerTurns: detail?.projection.providerTurns ?? [],
        fallbackModel,
        rateMap,
      }),
    [detail?.projection.providerTurns, fallbackModel, rateMap],
  );

  const providerDriver = useMemo(() => {
    const instanceId =
      threadShell?.runtime?.providerInstanceId ??
      threadShell?.modelSelection.instanceId ??
      detail?.projection.thread.modelSelection.instanceId ??
      null;
    if (instanceId === null) return null;
    return (
      serverConfig?.providers.find((provider) => provider.instanceId === instanceId)?.driver ??
      serverConfig?.settings.providerInstances[instanceId]?.driver ??
      (isProviderDriverKind(instanceId) ? instanceId : null)
    );
  }, [
    detail?.projection.thread.modelSelection.instanceId,
    serverConfig,
    threadShell?.modelSelection.instanceId,
    threadShell?.runtime?.providerInstanceId,
  ]);

  const contextHud = useMemo(
    () =>
      computeThreadContextHud({
        modelId: fallbackModel,
        providerDriver,
        nowMs: now,
        turns: (detail?.projection.providerTurns ?? []).map((turn) => ({
          startedAt: turn.startedAt ? DateTime.formatIso(turn.startedAt) : null,
          completedAt: turn.completedAt ? DateTime.formatIso(turn.completedAt) : null,
          inputTokens: turn.turnTokenUsage?.inputTokens ?? null,
          outputTokens: turn.turnTokenUsage?.outputTokens ?? null,
          cachedInputTokens: turn.turnTokenUsage?.cachedInputTokens ?? null,
          cacheCreationTokens: turn.turnTokenUsage?.cacheCreationTokens ?? null,
        })),
      }),
    [detail?.projection.providerTurns, fallbackModel, now, providerDriver],
  );

  const limitShares = useMemo(
    () =>
      estimateThreadLimitShares({
        summary,
        providerDriver,
        pools,
        poolWindowEstimates,
      }),
    [poolWindowEstimates, pools, providerDriver, summary],
  );

  const isLoadingDetail =
    detail === null &&
    (threadState === null ||
      threadState.status === "empty" ||
      threadState.status === "synchronizing");
  const threadTitle = threadShell?.title ?? detail?.projection.thread.title;

  const coverageText =
    summary.totalTurns === 0 || summary.measuredTurns === 0
      ? gt`No token data yet`
      : gt`${{ measured: summary.measuredTurns }}/${{ total: summary.totalTurns }} turns measured`;

  const cachedSubline =
    summary.cachedInputTokens > 0
      ? gt`Cached ${{ tokens: formatTokens(summary.cachedInputTokens, locale) }} (${{ percent: Math.round(summary.cacheHitRate * 100) }}%)`
      : summary.cacheCreationTokens > 0
        ? gt`Cache write ${{ tokens: formatTokens(summary.cacheCreationTokens, locale) }}`
        : gt`Uncached input`;

  const primaryLimitShare = limitShares[0] ?? null;
  const outputSubline =
    summary.reasoningTokens > 0
      ? gt`Reasoning ${{ tokens: formatTokens(summary.reasoningTokens, locale) }} (${{ percent: Math.round((summary.reasoningTokens / Math.max(1, summary.outputTokens)) * 100) }}%)`
      : primaryLimitShare !== null
        ? gt`~${{ percent: formatPercent(primaryLimitShare.share, 1, locale) }} of ${{ window: primaryLimitShare.windowLabel }}`
        : gt`Completion tokens`;

  return (
    <SheetGlassRoot>
      <SheetHeader
        title={gt({ context: "sheet title for per-thread token usage" })`Usage`}
        subtitle={threadTitle}
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-4 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 20 }}
        >
          {isLoadingDetail ? (
            <View className="items-center justify-center py-12">
              <AppActivityIndicator />
            </View>
          ) : (
            <>
              {/* Hero Token & Cost Card */}
              <UsageGlassCard className="gap-4 p-4">
                <View className="flex-row items-center justify-between gap-2">
                  <View className="flex-row items-center gap-2">
                    <View
                      className="size-7 items-center justify-center rounded-xl"
                      style={{
                        borderCurve: "continuous",
                        backgroundColor: isDark
                          ? "rgba(52, 211, 153, 0.16)"
                          : "rgba(5, 150, 105, 0.12)",
                      }}
                    >
                      <SymbolView
                        name="chart.bar.xaxis"
                        size={14}
                        tintColorClassName="accent-adaptive-emerald-700-300"
                        type="monochrome"
                      />
                    </View>
                    <Text className="text-sm font-t3-semibold text-foreground-secondary">
                      <T>Thread usage</T>
                    </Text>
                  </View>
                  <View
                    className="rounded-full px-2.5 py-1"
                    style={{
                      backgroundColor: isDark
                        ? "rgba(255, 255, 255, 0.08)"
                        : "rgba(15, 23, 42, 0.06)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.09)",
                    }}
                  >
                    <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
                      {coverageText}
                    </Text>
                  </View>
                </View>

                <View className="flex-row items-center justify-between gap-3">
                  <View className="flex-row items-baseline gap-1.5">
                    <Text
                      className="text-3xl font-t3-bold tabular-nums text-foreground"
                      adjustsFontSizeToFit
                      numberOfLines={1}
                    >
                      {formatTokens(summary.totalTokens, locale)}
                    </Text>
                    <Text className="text-base font-t3-medium text-foreground-muted">
                      <T>tok</T>
                    </Text>
                  </View>
                  {summary.estimatedCostUsd !== null ? (
                    <View
                      className="rounded-full px-3 py-1"
                      style={{
                        backgroundColor: isDark
                          ? "rgba(52, 211, 153, 0.16)"
                          : "rgba(5, 150, 105, 0.12)",
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: isDark
                          ? "rgba(52, 211, 153, 0.32)"
                          : "rgba(5, 150, 105, 0.28)",
                      }}
                    >
                      <Text className="text-sm font-t3-semibold tabular-nums text-adaptive-emerald-700-300">
                        {`~${formatUsd(summary.estimatedCostUsd, locale)}`}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View className="flex-row gap-2.5">
                  <StatTile
                    label={gt`Input & cache`}
                    value={formatTokens(summary.inputTokens, locale)}
                    subline={cachedSubline}
                    isDark={isDark}
                  />
                  <StatTile
                    label={gt({ context: "output tokens" })`Output`}
                    value={formatTokens(summary.outputTokens, locale)}
                    subline={outputSubline}
                    isDark={isDark}
                  />
                </View>

                {summary.otherTokens > 0 ? (
                  <Text className="text-xs text-foreground-muted">
                    <T>
                      Includes <Var>{formatTokens(summary.otherTokens, locale)}</Var> tokens from
                      subagents or compaction.
                    </T>
                  </Text>
                ) : null}
              </UsageGlassCard>

              {/* Context Window, Prompt Cache TTL & Throughput HUD */}
              <UsageGlassCard className="gap-3 p-4">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-sm font-t3-semibold text-foreground-secondary">
                    {gt`Context & cache HUD`}
                  </Text>
                  <View className="flex-row items-center gap-1.5">
                    {contextHud.tokensPerSecond !== null ? (
                      <View className="rounded-full bg-subtle px-2.5 py-0.5">
                        <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
                          {gt`${{ speed: contextHud.tokensPerSecond }} tok/s`}
                        </Text>
                      </View>
                    ) : null}
                    <View
                      className="rounded-full px-2.5 py-0.5"
                      style={{
                        backgroundColor: contextHud.promptCacheWarm
                          ? "rgba(52, 211, 153, 0.16)"
                          : "rgba(255, 255, 255, 0.08)",
                      }}
                    >
                      <Text
                        className={cn(
                          "text-xs font-t3-semibold tabular-nums",
                          contextHud.promptCacheWarm
                            ? "text-adaptive-emerald-700-300"
                            : "text-foreground-muted",
                        )}
                      >
                        {contextHud.promptCacheWarm
                          ? gt`Cache warm · ${{ ttl: formatCountdownMmSs(contextHud.promptCacheTtlRemainingMs) }}`
                          : gt`Cache cold`}
                      </Text>
                    </View>
                  </View>
                </View>

                <View className="gap-1.5">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-xs text-foreground-muted">
                      {gt`Context window (${{ used: formatTokens(contextHud.contextUsedTokens, locale) }} / ${{ max: formatTokens(contextHud.contextWindowTokens, locale) }})`}
                    </Text>
                    <Text
                      className={cn(
                        "text-xs font-t3-semibold tabular-nums",
                        contextHud.isContextNearLimit ? "text-amber-400" : "text-foreground",
                      )}
                    >
                      {`${contextHud.contextUsedPercent}%`}
                    </Text>
                  </View>
                  <View className="h-2 overflow-hidden rounded-full bg-subtle">
                    <View
                      className="h-full rounded-full"
                      style={{
                        width: `${contextHud.contextUsedPercent}%`,
                        backgroundColor: contextHud.isContextNearLimit ? "#F59E0B" : "#60A5FA",
                      }}
                    />
                  </View>
                </View>
              </UsageGlassCard>

              {/* Empty Token Data Guidance */}
              {summary.measuredTurns === 0 ? (
                <UsageGlassCard className="flex-row items-start gap-3 p-4">
                  <SymbolView
                    name="info.circle"
                    size={16}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                  <Text className="min-w-0 flex-1 text-sm leading-relaxed text-foreground-muted">
                    <T>
                      Token counters appear once a completed provider turn reports usage for this
                      thread.
                    </T>
                  </Text>
                </UsageGlassCard>
              ) : null}

              {/* Limit Impact Card */}
              {limitShares.length > 0 ? (
                <UsageGlassCard className="gap-3.5 p-4">
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-2">
                      <SymbolView
                        name="gauge.medium"
                        size={15}
                        tintColorClassName="accent-foreground-secondary"
                        type="monochrome"
                      />
                      <Text className="text-sm font-t3-semibold text-foreground">
                        <T>Limit impact</T>
                      </Text>
                    </View>
                    <Text className="text-xs text-foreground-muted">
                      <T>Estimated share</T>
                    </Text>
                  </View>

                  <View className="gap-3">
                    {limitShares.slice(0, 2).map((item) => {
                      const fillPercent =
                        item.share <= 0 ? 0 : Math.min(100, Math.max(2, item.share * 100));
                      return (
                        <View key={`${item.driver}:${item.windowId}`} className="gap-1.5">
                          <View className="flex-row items-baseline justify-between gap-2">
                            <Text
                              className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                              numberOfLines={1}
                            >
                              {item.windowLabel}
                            </Text>
                            <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
                              {gt`~${{ percent: formatPercent(item.share, 1, locale) }} of limit`}
                            </Text>
                          </View>
                          <View
                            className="h-2 overflow-hidden rounded-full"
                            style={{
                              backgroundColor: isDark
                                ? "rgba(255, 255, 255, 0.09)"
                                : "rgba(15, 23, 42, 0.08)",
                            }}
                          >
                            <View
                              className="h-full rounded-full bg-adaptive-emerald-600-400"
                              style={{ width: `${fillPercent}%` }}
                            />
                          </View>
                          <View className="flex-row items-center justify-between gap-2">
                            <Text className="text-xs tabular-nums text-foreground-muted">
                              {gt`${{ used: formatTokens(item.matchingTokens, locale) }} of ~${{ capacity: formatTokens(item.windowEstimatedTotalTokens, locale) }} est.`}
                            </Text>
                            <Text className="text-xs tabular-nums text-foreground-muted">
                              {gt`${{ remaining: item.windowRemainingPercent }}% left now`}
                            </Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </UsageGlassCard>
              ) : null}

              {/* By Model Breakdown Card */}
              {summary.byModel.length > 0 ? (
                <UsageGlassCard className="overflow-hidden">
                  <View className="flex-row items-center justify-between border-b border-border-subtle px-4 py-3">
                    <Text className="text-sm font-t3-semibold text-foreground">
                      <T>By model</T>
                    </Text>
                    <Text className="text-xs text-foreground-muted">
                      {gt`${plural(
                        { count: summary.byModel.length },
                        {
                          one: part`${{ count: summary.byModel.length }} model`,
                          other: part`${{ count: summary.byModel.length }} models`,
                        },
                      )}`}
                    </Text>
                  </View>
                  {summary.byModel.map((row, index) => {
                    const isLast = index === summary.byModel.length - 1;
                    const modelTitle = row.isUnknown ? gt`Unknown model` : row.displayName;
                    const turnsLabel = gt`${plural(
                      { count: row.turns },
                      {
                        one: part`${{ count: row.turns }} turn`,
                        other: part`${{ count: row.turns }} turns`,
                      },
                    )}`;
                    return (
                      <View
                        key={row.modelKey}
                        className={cn(
                          "flex-row items-center gap-3 px-4 py-3",
                          !isLast && "border-b border-border-subtle",
                        )}
                      >
                        <View className="min-w-0 flex-1 gap-0.5">
                          <View className="flex-row items-center gap-2">
                            <Text
                              className="shrink text-sm font-t3-semibold text-foreground"
                              numberOfLines={1}
                            >
                              {modelTitle}
                            </Text>
                            <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">
                              {turnsLabel}
                            </Text>
                          </View>
                          <Text
                            className="text-xs tabular-nums text-foreground-muted"
                            numberOfLines={1}
                          >
                            {gt`In ${{ input: formatTokens(row.inputTokens, locale) }} · Out ${{ output: formatTokens(row.outputTokens, locale) }}`}
                          </Text>
                        </View>
                        <View className="items-end gap-0.5">
                          <Text className="text-sm font-t3-bold tabular-nums text-foreground">
                            {formatTokens(row.totalTokens, locale)}
                          </Text>
                          {row.estimatedCostUsd !== null ? (
                            <Text className="text-xs font-t3-medium tabular-nums text-adaptive-emerald-700-300">
                              {`~${formatUsd(row.estimatedCostUsd, locale)}`}
                            </Text>
                          ) : (
                            <Text className="text-xs tabular-nums text-foreground-muted">
                              {formatPercent(row.tokenShare, 0, locale)}
                            </Text>
                          )}
                        </View>
                      </View>
                    );
                  })}
                </UsageGlassCard>
              ) : null}

              {/* Honest Unmeasured Turns Note */}
              {summary.unmeasuredTurns > 0 && summary.measuredTurns > 0 ? (
                <UsageGlassCard className="flex-row items-start gap-2.5 px-4 py-3">
                  <SymbolView
                    name="info.circle"
                    size={15}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                  <Text className="min-w-0 flex-1 text-xs leading-relaxed text-foreground-muted">
                    {gt`${plural(
                      { count: summary.unmeasuredTurns },
                      {
                        one: part`${{ count: summary.unmeasuredTurns }} turn in this thread (interrupted, running, or older) did not report token counters. Totals reflect the ${{ measured: summary.measuredTurns }} measured turns.`,
                        other: part`${{ count: summary.unmeasuredTurns }} turns in this thread (interrupted, running, or older) did not report token counters. Totals reflect the ${{ measured: summary.measuredTurns }} measured turns.`,
                      },
                    )}`}
                  </Text>
                </UsageGlassCard>
              ) : null}

              {summary.hasUnpricedModels && summary.estimatedCostUsd !== null ? (
                <Text className="px-2 text-xs text-foreground-muted">
                  <T>Estimated cost excludes models without configured or observed API pricing.</T>
                </Text>
              ) : null}
            </>
          )}
        </ScrollView>
      </ScreenContent>
    </SheetGlassRoot>
  );
}
