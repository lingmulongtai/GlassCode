import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { environmentIdsKey, resetCreditFailureText } from "@t3tools/client-runtime/state/usage";
import * as Dialog from "../../components/ui/Dialog";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ProviderConsumeResetCreditOutcome,
  ProviderConsumeResetCreditInput,
  ServerProviderResetCredits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import type { LimitWindowTokenEstimate } from "@t3tools/shared/usageLimitEstimates";
import {
  type ResetCreditChoice,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  resetCountdown,
} from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice, resetCreditChoices } from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, use, useContext, useEffect, useRef, useState } from "react";
import * as Atom from "effect/reactivity/Atom";
import { Pressable, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { ProviderIcon } from "../../components/ProviderIcon";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { type MessageResolver } from "../../i18n/messages";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useNowMinuteMs } from "../../lib/clock";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import {
  limitsAutoRefreshSetAtom,
  limitsRefreshFailuresAtom,
  refreshEnvironmentLimits,
} from "./usageLimitsRefresh";
import { usageProviderKind, useProviderColors } from "./usageProviders";

const PACE_LABEL = {
  ahead: msg("ahead of pace"),
  on: msg("on pace"),
  under: msg("under pace"),
} as const;

type Driver = ServerProvider["driver"];

function useBarColor(driver: Driver): string | null {
  const colors = useProviderColors();
  const kind = usageProviderKind(driver);
  return kind ? colors[kind] : null;
}

function AnimatedQuotaBarFill(props: {
  readonly barWidth: number;
  readonly fillFraction: SharedValue<number>;
  readonly fillColorClassName: string;
  readonly fillColorOverride: { readonly backgroundColor: string } | null;
}) {
  const { barWidth, fillFraction } = props;
  const animatedFillStyle = useAnimatedStyle(() => {
    const scale = fillFraction.value < 0 ? 0 : fillFraction.value > 1 ? 1 : fillFraction.value;
    const translateX = ((scale - 1) * barWidth) / 2;
    return {
      transform: [{ translateX }, { scaleX: scale }],
    };
  }, [barWidth, fillFraction]);

  return (
    <Animated.View
      className={`h-full rounded-full ${props.fillColorClassName}`}
      style={[{ width: barWidth }, props.fillColorOverride, animatedFillStyle]}
    />
  );
}

function QuotaBarTrack(props: {
  readonly barWidth: number;
  readonly displayed: number;
  readonly reduceMotion: boolean;
  readonly fillFraction: SharedValue<number>;
  readonly fillColorClassName: string;
  readonly fillColorOverride: { readonly backgroundColor: string } | null;
}) {
  return (
    <View
      className="h-1.5 overflow-hidden rounded-full bg-subtle"
      style={props.barWidth > 0 ? { width: props.barWidth } : undefined}
    >
      {props.barWidth > 0 ? (
        <AnimatedQuotaBarFill
          barWidth={props.barWidth}
          fillFraction={props.fillFraction}
          fillColorClassName={props.fillColorClassName}
          fillColorOverride={props.fillColorOverride}
        />
      ) : props.reduceMotion ? (
        <View
          className={`h-full rounded-full ${props.fillColorClassName}`}
          style={[{ width: `${props.displayed}%` }, props.fillColorOverride]}
        />
      ) : null}
    </View>
  );
}

function WindowRow(props: {
  readonly window: ServerProviderUsageWindow;
  readonly color: string | null;
  readonly now: number;
  readonly estimate?: LimitWindowTokenEstimate | null;
}) {
  const { window, now, estimate = null } = props;
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const tick = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  const pace = paceOf(window, now);
  const gt = useGT();
  const m = useMessages();
  const formattingLocale = useFormattingLocale();
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const resetsIn = resetLabels(window, now, m)?.full;
  const [barWidth, setBarWidth] = useState(0);
  const targetFraction = Math.max(0, Math.min(1, displayed / 100));
  const fillFraction = useSharedValue(reduceMotion ? targetFraction : 0);
  const revealedRef = useRef(Boolean(reduceMotion));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- grows quota bar left-to-right on mount once laid out and animates smoothly on live updates
  useEffect(() => {
    if (reduceMotion) {
      revealedRef.current = true;
      fillFraction.set(targetFraction);
      return;
    }
    if (barWidth <= 0) return;
    const duration = scaleAnimationDuration(revealedRef.current ? 320 : 460, animationSpeed);
    revealedRef.current = true;
    fillFraction.set(
      withTiming(targetFraction, {
        duration,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      }),
    );
    return () => {
      cancelAnimation(fillFraction);
    };
  }, [animationSpeed, barWidth, fillFraction, reduceMotion, targetFraction]);

  const tickX =
    tick === null || barWidth < 6
      ? null
      : Math.min(Math.max((barWidth * tick) / 100, 3), barWidth - 3);
  const overageAllowed = window.overageAllowed === true;
  const fillColorClassName =
    remaining <= 10 && !overageAllowed
      ? "bg-red-500"
      : remaining <= 30 && !overageAllowed
        ? "bg-amber-500"
        : "bg-foreground";
  const fillColorOverride =
    (remaining > 30 || overageAllowed) && props.color ? { backgroundColor: props.color } : null;
  const quotaLabel = showUsed ? gt`${{ used: displayed }}% used` : gt`${{ remaining }}% left`;
  const reducedMotionEnabled = Boolean(reduceMotion);

  return (
    <View className="gap-1">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="text-sm text-foreground">{window.label}</Text>
        <RollingNumber
          value={displayed}
          formatted={quotaLabel}
          align="right"
          slideDistance={10}
          className="text-sm font-t3-medium text-foreground"
        />
      </View>
      <View
        className="h-3 justify-center"
        onLayout={(event) => {
          const nextWidth = event.nativeEvent.layout.width;
          setBarWidth((previous) => (Math.abs(previous - nextWidth) < 0.5 ? previous : nextWidth));
        }}
      >
        {tickX === null ? (
          <QuotaBarTrack
            barWidth={barWidth}
            displayed={displayed}
            reduceMotion={reducedMotionEnabled}
            fillFraction={fillFraction}
            fillColorClassName={fillColorClassName}
            fillColorOverride={fillColorOverride}
          />
        ) : (
          <View className="h-1.5">
            {/* Clip the same full-width bar so neither fill proportions nor corner radii change. */}
            {(
              [
                [0, tickX - 3],
                [tickX + 3, barWidth],
              ] as const
            ).map(([start, end]) => (
              <View
                key={start}
                className="absolute top-0 bottom-0 overflow-hidden"
                style={{ left: start, width: Math.max(0, end - start) }}
              >
                <View style={{ marginLeft: -start }}>
                  <QuotaBarTrack
                    barWidth={barWidth}
                    displayed={displayed}
                    reduceMotion={reducedMotionEnabled}
                    fillFraction={fillFraction}
                    fillColorClassName={fillColorClassName}
                    fillColorOverride={fillColorOverride}
                  />
                </View>
              </View>
            ))}
          </View>
        )}
        {tickX !== null ? (
          <View
            className="absolute top-px bottom-px w-0.5 rounded-full bg-foreground"
            style={{ left: tickX - 1 }}
          />
        ) : null}
      </View>
      {pace || resetsIn || estimate ? (
        <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          {estimate ? (
            <TokenEstimatePill
              estimate={estimate}
              locale={formattingLocale}
              overageAllowed={overageAllowed}
            />
          ) : pace ? (
            <Text className="text-xs text-foreground-tertiary">{m(PACE_LABEL[pace])}</Text>
          ) : null}
          <View className="ms-auto shrink-0 flex-row items-center gap-2">
            {estimate && pace ? (
              <Text className="text-xs text-foreground-tertiary">{m(PACE_LABEL[pace])}</Text>
            ) : null}
            {resetsIn ? (
              <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
                {resetsIn}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function AccountInstanceLabel({ value }: { readonly value: string }) {
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  if (!value.includes("@")) {
    return (
      <Text className="shrink text-xs text-foreground-tertiary" numberOfLines={1}>
        · {value}
      </Text>
    );
  }
  return (
    <Pressable
      className="shrink active:opacity-60"
      accessibilityRole="button"
      accessibilityLabel={revealed ? gt`Hide account label` : gt`Reveal account label`}
      onPress={() => setRevealed((current) => !current)}
    >
      <Text className="text-xs text-foreground-tertiary" numberOfLines={1}>
        · {revealed ? value : "••••••@••••••"}
      </Text>
    </Pressable>
  );
}

export function AccountLimits(props: {
  readonly driver: Driver;
  readonly accentColor?: string | undefined;
  readonly label: string;
  readonly instanceLabel: string;
  readonly detail: string | undefined;
  readonly limits: ServerProvider["usageLimits"];
  readonly now: number;
  readonly first: boolean;
  readonly dense?: boolean;
  readonly windowEstimates?: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly trailing?: ReactNode;
  readonly footer?: ReactNode;
}) {
  const { limits, now, dense = false } = props;
  const providerColor = useBarColor(props.driver);
  const color = normalizeProviderAccentColor(props.accentColor) ?? providerColor;
  const m = useMessages();
  if (!limits) return null;
  const notice = limitsNotice(limits, m);
  const externalUsage = limits.externalUsage;
  const padding = dense ? "px-4 py-3" : "p-4";
  return (
    <View
      className={
        props.first ? `gap-3 ${padding}` : `gap-3 border-t border-border-subtle ${padding}`
      }
    >
      <View className="flex-row items-center gap-2">
        <ProviderIcon provider={props.driver} size={16} />
        <View className="min-w-0 flex-1 flex-row items-baseline gap-2">
          <Text className="text-base font-t3-medium text-foreground">{props.label}</Text>
          {props.instanceLabel !== props.label ? (
            <AccountInstanceLabel key={props.instanceLabel} value={props.instanceLabel} />
          ) : null}
          {props.detail ? (
            <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
              · {props.detail}
            </Text>
          ) : null}
        </View>
        {props.trailing}
      </View>
      {notice ? (
        <Text className="text-sm text-foreground-muted">{notice}</Text>
      ) : (
        <View className="gap-3">
          {limits.windows.map((window) => (
            <WindowRow
              key={window.id}
              window={window}
              color={color}
              now={now}
              estimate={props.windowEstimates?.get(window.id) ?? null}
            />
          ))}
        </View>
      )}
      {externalUsage ? (
        <Pressable
          accessibilityRole="link"
          className="min-h-11 justify-center"
          onPress={() => void tryOpenExternalUrl(externalUsage.url)}
        >
          <Text className="text-sm font-t3-medium text-primary">
            <T>Manage usage</T>
          </Text>
        </Pressable>
      ) : null}
      {props.footer}
    </View>
  );
}

const OUTCOME_TEXT: Record<ProviderConsumeResetCreditOutcome, string> = {
  reset: msg("Reset applied. Your windows have cleared."),
  nothingToReset: msg("Nothing to reset right now."),
  noCredit: msg("No reset credit left."),
  alreadyRedeemed: msg("That credit was already redeemed."),
};

export function ResetCredits(props: {
  readonly environmentId: EnvironmentId;
  readonly input: ProviderConsumeResetCreditInput;
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
  readonly dense?: boolean;
}) {
  const { environmentId, input, credits, now, dense = false } = props;
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const consume = useAtomCommand(serverEnvironment.consumeResetCredit, {
    reportFailure: false,
  });
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const gt = useGT();
  const m = useMessages();
  if (dense && credits.availableCount === 0 && status === null) return null;

  const redeem = async (choice: ResetCreditChoice) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setBusyKey(choice.key);
    setStatus(null);
    const result = await consume({ environmentId, input: choice.input });
    setBusyKey(null);
    if (result._tag === "Success") {
      setStatus(result.value.warning ?? m(OUTCOME_TEXT[result.value.outcome]));
      return;
    }
    setStatus(resetCreditFailureText(result, m));
  };

  const confirm = (choice: ResetCreditChoice) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    Dialog.alert(m(msg("Use a reset credit?")), choice.confirmDescription, [
      { text: m(msg("Cancel")), style: "cancel" },
      { text: m(msg("Use credit")), onPress: () => void redeem(choice) },
    ]);
  };

  return (
    <View className="gap-1">
      {resetCreditChoices(credits, input, now, false, m).map((choice) => (
        <View key={choice.key} className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
          <Text className="text-xs tabular-nums text-foreground-tertiary">{choice.summary}</Text>
          {choice.availableCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busyKey !== null || !canManageProviders }}
              disabled={busyKey !== null || !canManageProviders}
              onPress={() => confirm(choice)}
              className={
                dense
                  ? "rounded-full bg-subtle-strong px-2.5 py-1 disabled:opacity-[0.45]"
                  : "min-h-[44px] justify-center rounded-full bg-subtle-strong px-3 py-1.5 disabled:opacity-[0.45]"
              }
            >
              <Text
                className={
                  dense
                    ? "text-xs font-t3-medium text-foreground"
                    : "text-sm font-t3-medium text-foreground"
                }
              >
                {busyKey === choice.key
                  ? gt({ context: "reset credit is being used" })`Using…`
                  : choice.actionLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      {!canManageProviders ? (
        <Text className="text-xs text-foreground-tertiary">
          <T>This connection cannot manage provider accounts.</T>
        </Text>
      ) : null}
      {status ? <Text className="text-sm text-foreground">{status}</Text> : null}
    </View>
  );
}

const IDLE_ATOM = Atom.make(undefined);

export function useRefreshLimits(
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null = null,
  active = false,
) {
  const registry = useContext(RegistryContext);
  // A retained Usage tab stays mounted while another tab is shown; it holds still until shown.
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsAtom,
    tabActive,
  );
  const now = useNowMinuteMs(tabActive);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const selected = [...presentations].filter(
    ([environmentId]) =>
      selectedEnvironmentIds === null || selectedEnvironmentIds.has(environmentId),
  );
  const connectedIds = selected
    .filter(([, presentation]) => presentation.connection.phase === "connected")
    .map(([environmentId]) => environmentId);
  const connectedKey = environmentIdsKey(connectedIds);
  useAtomMount(
    active && tabActive && connectedKey !== "" ? limitsAutoRefreshSetAtom(connectedKey) : IDLE_ATOM,
  );
  const failedIds = new Set(
    useAtomValue(limitsRefreshFailuresAtom(environmentIdsKey(selected.map(([id]) => id)))),
  );
  const failedLabels = selected
    .filter(([environmentId]) => failedIds.has(environmentId))
    .map(([, presentation]) => presentation.entry.target.label);

  const refresh = () =>
    Promise.all(
      connectedIds.map((environmentId) => refreshEnvironmentLimits(registry, environmentId)),
    );
  // Android RefreshControl needs a true-to-false cycle to stop, even with nothing to probe.
  const refreshManually = async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    await refresh().finally(() => {
      refreshingRef.current = false;
      setRefreshing(false);
    });
  };
  return {
    now,
    refreshing,
    failedLabels,
    refresh: refreshManually,
  };
}

export function resetLabels(
  window: ServerProviderUsageWindow,
  now: number,
  resolve: MessageResolver,
): { readonly full: string; readonly compact: string } | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  if (countdown.kind === "now") {
    const full = resolve(msg({ context: "usage limit" })`resets now`);
    return { full, compact: full };
  }
  if (countdown.kind === "momentarily") {
    const momentarily = resolve(msg("Resets momentarily"));
    return { full: momentarily, compact: momentarily };
  }
  const duration = formatDuration(countdown.ms, resolve);
  return { full: resolve(msg`resets in ${{ duration }}`), compact: duration };
}

export function refillLabel(
  window: ServerProviderUsageWindow,
  now: number,
  percent: number,
  resolve: MessageResolver,
): string | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  if (countdown.kind === "now") {
    return resolve(msg({ context: "usage limit refill" })`↻ +${{ percent }}% now`);
  }
  if (countdown.kind === "momentarily") {
    return resolve(msg`↻ +${{ percent }}% Resets momentarily`);
  }
  return resolve(
    msg({
      context: "usage limit refill",
    })`↻ +${{ percent }}% in ${{ duration: formatDuration(countdown.ms, resolve) }}`,
  );
}

export function remainingTokensLabel(
  estimate: LimitWindowTokenEstimate,
  locale: string,
  resolve: MessageResolver,
): string {
  if (estimate.blockedByWeekly) {
    return resolve(
      msg({ context: "estimated remaining usage tokens" })`0 tok left (Blocked by weekly)`,
    );
  }
  const basisModels = estimate.basisModels ?? [];
  const primaryModel = basisModels[0];
  const extraCount = Math.max(0, basisModels.length - 1);
  const modelSuffix = primaryModel
    ? extraCount > 0
      ? ` (${primaryModel.displayName} +${extraCount})`
      : ` (${primaryModel.displayName})`
    : "";
  if (estimate.estimatedRemainingTokens === 0) {
    return `${resolve(msg({ context: "estimated remaining usage tokens" })`0 tok left`)}${modelSuffix}`;
  }
  return `${resolve(
    msg({
      context: "estimated remaining usage tokens",
    })`~${{ tokens: formatTokens(estimate.estimatedRemainingTokens, locale) }} tok left`,
  )}${modelSuffix}`;
}

export function TokenEstimatePill({
  estimate,
  locale,
  overageAllowed = false,
}: {
  readonly estimate: LimitWindowTokenEstimate;
  readonly locale: string;
  readonly overageAllowed?: boolean;
}) {
  const gt = useGT();
  const isBlocked = Boolean(estimate.blockedByWeekly);
  const isZero = isBlocked || estimate.estimatedRemainingTokens === 0;
  const isDanger = isBlocked || (estimate.estimatedRemainingTokens === 0 && !overageAllowed);
  const countText =
    estimate.estimatedRemainingTokens === 0
      ? "0"
      : `~${formatTokens(estimate.estimatedRemainingTokens, locale)}`;
  const basisModels = estimate.basisModels ?? [];
  const primaryModel = basisModels[0];
  const extraCount = Math.max(0, basisModels.length - 1);
  const tagText = isBlocked
    ? gt({ context: "session limit blocked by weekly quota" })`(Blocked by weekly)`
    : primaryModel
      ? extraCount > 0
        ? `(${primaryModel.displayName} +${extraCount})`
        : `(${primaryModel.displayName})`
      : null;

  return (
    <View
      className={
        isDanger
          ? "min-w-0 shrink flex-row items-center gap-1 rounded-lg border border-danger-border bg-danger px-2 py-1"
          : isZero
            ? "min-w-0 shrink flex-row items-center gap-1 rounded-lg border border-border-subtle bg-subtle-strong px-2 py-1"
            : "min-w-0 shrink flex-row items-center gap-1 rounded-lg border border-adaptive-blue-300-a50-blue-400-a28 bg-adaptive-blue-50-blue-400-a14 px-2 py-1"
      }
    >
      <SymbolView
        name={isBlocked ? "slash.circle" : { ios: "bolt.fill", android: "bolt" }}
        size={12}
        tintColorClassName={
          isDanger
            ? "accent-danger-foreground"
            : isZero
              ? "accent-foreground-muted"
              : "accent-adaptive-blue-600-400"
        }
      />
      <Text numberOfLines={1} className="min-w-0 shrink text-xs tabular-nums">
        <Text
          className={
            isDanger
              ? "text-xs font-t3-bold tabular-nums text-danger-foreground"
              : "text-xs font-t3-bold tabular-nums text-foreground"
          }
        >
          {countText}
        </Text>
        <Text
          className={
            isDanger
              ? "text-xs font-t3-medium text-danger-foreground/85"
              : "text-xs font-t3-medium text-foreground-muted"
          }
        >
          {" "}
          {gt({ context: "abbreviated token unit" })`tok`}
        </Text>
        {tagText ? (
          <Text
            className={
              isDanger ? "text-xs text-danger-foreground/80" : "text-xs text-foreground-muted"
            }
          >
            {" "}
            {tagText}
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

function EstimateStatTile({
  label,
  value,
  sublabel,
}: {
  readonly label: string;
  readonly value: string;
  readonly sublabel: string | null;
}) {
  return (
    <View className="flex-1 gap-0.5 rounded-xl border border-border-subtle bg-subtle-strong px-3 py-2.5">
      <Text className="text-2xs font-t3-medium text-foreground-muted">{label}</Text>
      <Text className="text-sm font-t3-bold tabular-nums text-foreground">{value}</Text>
      {sublabel ? (
        <Text className="text-2xs tabular-nums text-foreground-tertiary">{sublabel}</Text>
      ) : null}
    </View>
  );
}

export function LimitTokenEstimateBreakdown({
  estimate,
  overageAllowed = false,
}: {
  readonly estimate: LimitWindowTokenEstimate;
  readonly overageAllowed?: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const isBlocked = Boolean(estimate.blockedByWeekly);
  const isZero = isBlocked || estimate.estimatedRemainingTokens === 0;
  const isDanger = isBlocked || (estimate.estimatedRemainingTokens === 0 && !overageAllowed);
  const remainingCount =
    estimate.estimatedRemainingTokens === 0
      ? "0"
      : `~${formatTokens(estimate.estimatedRemainingTokens, locale)}`;
  const sourceLabel = isBlocked
    ? gt({ context: "token estimate source" })`Weekly limit`
    : estimate.source === "live"
      ? gt({ context: "token estimate source" })`Live`
      : estimate.source === "blended"
        ? gt({ context: "token estimate source" })`Blended`
        : gt({ context: "token estimate source" })`Past windows`;
  const sourcePillClass = isBlocked
    ? "rounded-full border border-danger-border bg-danger px-2 py-0.5"
    : estimate.source === "live"
      ? "rounded-full border border-adaptive-blue-300-a50-blue-400-a28 bg-adaptive-blue-50-blue-400-a14 px-2 py-0.5"
      : "rounded-full border border-border-subtle bg-subtle-strong px-2 py-0.5";
  const sourceTextClass = isBlocked
    ? "text-2xs font-t3-semibold text-danger-foreground"
    : estimate.source === "live"
      ? "text-2xs font-t3-semibold text-adaptive-blue-600-400"
      : "text-2xs font-t3-semibold text-foreground-muted";
  const remainingApiValue =
    estimate.estimatedRemainingCostUsd !== null && estimate.estimatedRemainingCostUsd > 0
      ? gt({
          context: "estimated API cost value remaining",
        })`≈ ${{ cost: formatUsd(estimate.estimatedRemainingCostUsd, locale) }} left`
      : null;
  const usedTokens = gt({
    context: "usage window token count",
  })`${{ tokens: formatTokens(estimate.windowUsedTokens, locale) }} tok`;
  const usedCostSublabel =
    estimate.windowUsedCostUsd !== null && estimate.windowUsedCostUsd > 0
      ? gt({
          context: "recorded API cost value used",
        })`${{ cost: formatUsd(estimate.windowUsedCostUsd, locale) }} used`
      : null;
  const capacityTokens = gt({
    context: "estimated token count",
  })`~${{ tokens: formatTokens(estimate.estimatedTotalTokens, locale) }} tok`;
  const totalCostSublabel =
    estimate.estimatedTotalCostUsd !== null && estimate.estimatedTotalCostUsd > 0
      ? gt({
          context: "estimated API cost value total",
        })`≈ ${{ cost: formatUsd(estimate.estimatedTotalCostUsd, locale) }} total`
      : null;
  const showStatGrid = estimate.windowUsedTokens > 0 || estimate.estimatedTotalTokens > 0;

  return (
    <View className="gap-3">
      <View className="gap-1.5">
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-1.5">
            <SymbolView
              name={isBlocked ? "slash.circle" : { ios: "bolt.fill", android: "bolt" }}
              size={14}
              tintColorClassName={
                isDanger
                  ? "accent-danger-foreground"
                  : isZero
                    ? "accent-foreground-muted"
                    : "accent-adaptive-blue-600-400"
              }
            />
            <Text className="text-xs font-t3-semibold text-foreground-muted">
              {gt`Estimated remaining`}
            </Text>
          </View>
          <View className={sourcePillClass}>
            <Text className={sourceTextClass}>{sourceLabel}</Text>
          </View>
        </View>
        <View className="flex-row flex-wrap items-baseline justify-between gap-2">
          <View className="flex-row items-baseline gap-1">
            <Text
              className={
                isDanger
                  ? "text-3xl font-t3-bold tabular-nums text-danger-foreground"
                  : "text-3xl font-t3-bold tabular-nums text-foreground"
              }
            >
              {remainingCount}
            </Text>
            <Text className="text-sm font-t3-medium text-foreground-muted">
              {gt({ context: "abbreviated token unit" })`tok`}
            </Text>
          </View>
          {remainingApiValue ? (
            <View className="rounded-full bg-adaptive-emerald-500-a12-a16 px-2.5 py-1">
              <Text className="text-xs font-t3-semibold tabular-nums text-adaptive-emerald-700-300">
                {remainingApiValue}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {showStatGrid ? (
        <View className="flex-row gap-2">
          <EstimateStatTile
            label={gt`Window used`}
            value={usedTokens}
            sublabel={usedCostSublabel}
          />
          {estimate.estimatedTotalTokens > 0 ? (
            <EstimateStatTile
              label={gt`Est. capacity`}
              value={capacityTokens}
              sublabel={totalCostSublabel}
            />
          ) : null}
        </View>
      ) : isBlocked ? (
        <Text className="text-xs text-foreground-muted">
          <T>Blocked until the weekly limit resets.</T>
        </Text>
      ) : null}
      {(estimate.basisModels?.length ?? 0) > 0 ? (
        <View className="gap-2 border-t border-border-subtle pt-3">
          <View className="flex-row items-center gap-1.5">
            <SymbolView name="cpu" size={13} tintColorClassName="accent-foreground-muted" />
            <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Basis models`}</Text>
          </View>
          <View className="flex-row flex-wrap gap-1.5">
            {(estimate.basisModels ?? []).map((basis) => (
              <View
                key={basis.model}
                className="flex-row items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle-strong px-2 py-1"
              >
                <Text className="text-xs font-t3-semibold text-foreground">
                  {basis.displayName}
                </Text>
                {basis.tokens > 0 ? (
                  <Text className="text-2xs font-t3-medium tabular-nums text-foreground-muted">
                    {Math.round(basis.share * 100)}%
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}
