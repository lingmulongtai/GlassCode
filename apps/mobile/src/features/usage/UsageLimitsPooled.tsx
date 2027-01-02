import {
  saveMobilePreferences,
  usageLimitsShowOtherModelsAtom,
  usageLimitsShowUsedAtom,
} from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  accountWindowEstimateKey,
  poolWindowEstimateKey,
  type LimitWindowTokenEstimate,
} from "@t3tools/shared/usageLimitEstimates";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  elapsedShare,
  limitPageWindows,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type LimitAccount,
  type LimitPace,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
} from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react-native";
import { type ReactNode, use, useEffect, useId, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useNowMinuteMs } from "../../lib/clock";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassUsageSkeleton } from "../../components/ui/GlassSkeleton";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Defs, Path, Pattern, Rect, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { ProviderIcon } from "../../components/ProviderIcon";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { MessageResolver } from "../../i18n/messages";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import {
  LimitTokenEstimateBreakdown,
  refillLabel,
  remainingTokensLabel,
  ResetCredits,
  resetLabels,
  TokenEstimatePill,
} from "./UsageLimitsSection";
import {
  formatShortDurationHoursMinutes,
  projectQuotaBurnRate,
  recommendPoolFailover,
} from "./quotaBurnRate";
import { useUsageLimitEstimates } from "./useUsageLimitEstimates";
import { usageProviderKind, useProviderColors } from "./usageProviders";
import {
  computePaceTickFraction,
  computePaceTickX,
  paceBadgePalette,
  resolveQuotaBarColors,
} from "./usageVisualHelpers";

const PACE_LABEL = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
} as const;

function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName) return account.displayName;
  if (!account.email) return providerClients.get(account.driver)?.label ?? account.driver;
  return (
    emailInitials(account.email) || resolve(msg({ context: "fallback account name" })`Account`)
  );
}

function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function accountHue(email: string) {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

// Same hashed hue as the web account chip, so an account keeps its color across clients.
function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  return (
    <View
      className="size-5 items-center justify-center rounded-full"
      style={{ backgroundColor: `hsl(${hue}, 45%, 82%)` }}
    >
      <Text className="text-[9px] font-t3-bold" style={{ color: `hsl(${hue}, 45%, 28%)` }}>
        {emailInitials(email)}
      </Text>
    </View>
  );
}

function PaceBadge({
  pace,
  usedPercent,
}: {
  readonly pace: LimitPace;
  readonly usedPercent: number;
}) {
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const palette = paceBadgePalette(pace, usedPercent, themeAppearance);

  return (
    <View
      className="shrink-0 flex-row items-center gap-1 rounded-full px-2 py-0.5"
      style={{
        backgroundColor: palette.bg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: palette.border,
      }}
    >
      <View className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: palette.dot }} />
      <Text numberOfLines={1} className="text-xs font-t3-medium" style={{ color: palette.text }}>
        {m(PACE_LABEL[pace])}
      </Text>
    </View>
  );
}

// Same gap-and-tick as the Limits rows; labeled pooled bars use edge notches to stay off text.
function PaceGap({
  tickFraction,
  children,
  notched = false,
}: {
  readonly tickFraction: number | null;
  readonly children: ReactNode;
  readonly notched?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const tickX = computePaceTickX(tickFraction, width, 3);
  return (
    <View
      collapsable={false}
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {tickX === null || notched
        ? children
        : (
            [
              [0, tickX - 3],
              [tickX + 3, width],
            ] as const
          ).map(([start, end]) => (
            <View
              key={start}
              collapsable={false}
              className="absolute top-0 bottom-0 overflow-hidden"
              style={{ left: start, width: Math.max(0, end - start) }}
            >
              <View
                collapsable={false}
                className="absolute top-0 bottom-0"
                style={{ left: -start, width }}
              >
                {children}
              </View>
            </View>
          ))}
      {tickX !== null && notched ? (
        (["top", "bottom"] as const).map((edge) => (
          <View
            key={edge}
            className={
              edge === "top"
                ? "absolute top-0 h-1.5 w-0.5 rounded-b-full bg-foreground/85"
                : "absolute bottom-0 h-1.5 w-0.5 rounded-t-full bg-foreground/85"
            }
            style={{ left: tickX - 1 }}
          />
        ))
      ) : tickX !== null ? (
        <View
          className="absolute top-0 bottom-0 w-0.5 rounded-full bg-foreground"
          style={{ left: tickX - 1 }}
        />
      ) : null}
    </View>
  );
}

function AccountSegment({
  remaining,
  color,
  refillPercent,
  solid = false,
  overageAllowed = false,
}: {
  readonly remaining: number;
  readonly color: string;
  readonly refillPercent: number;
  readonly solid?: boolean;
  readonly overageAllowed?: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const { themeAppearance } = useAppearancePreferences();
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const patternId = useId().replace(/:/g, "");
  const [size, setSize] = useState({ width: 0, height: 0 });

  const displayPercent = usageLimitDisplayPercent(remaining, showUsed);
  const targetFraction = Math.max(0, Math.min(1, displayPercent / 100));
  const barColors = resolveQuotaBarColors({
    providerColor: color,
    remainingPercent: overageAllowed ? 100 : remaining,
    appearance: themeAppearance,
  });
  const fillFraction = useSharedValue(reduceMotion ? targetFraction : 0);
  const revealedRef = useRef(Boolean(reduceMotion));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- grows quota bar left-to-right on mount once laid out and animates smoothly on live updates
  useEffect(() => {
    if (reduceMotion) {
      revealedRef.current = true;
      fillFraction.set(targetFraction);
      return;
    }
    if (size.width <= 0) return;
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
  }, [animationSpeed, fillFraction, reduceMotion, size.width, targetFraction]);

  const barWidth = size.width;
  const animatedFillStyle = useAnimatedStyle(() => {
    const scale = fillFraction.value < 0 ? 0 : fillFraction.value > 1 ? 1 : fillFraction.value;
    const translateX = ((scale - 1) * barWidth) / 2;
    return {
      transform: [{ translateX }, { scaleX: scale }],
    };
  }, [barWidth]);

  const fillColor = solid ? barColors.fill : barColors.subtleFill;

  return (
    <View
      collapsable={false}
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        );
      }}
    >
      {size.width > 0 && size.height > 0 ? (
        <>
          <Animated.View
            style={[
              {
                position: "absolute",
                left: 0,
                top: 0,
                width: size.width,
                height: size.height,
                backgroundColor: fillColor,
                opacity: solid ? (Platform.OS === "android" ? 1 : 0.94) : 1,
              },
              animatedFillStyle,
            ]}
          />
          {!solid ? (
            <Animated.View
              style={[
                {
                  position: "absolute",
                  left: 0,
                  bottom: 0,
                  width: size.width,
                  height: 2.5,
                  backgroundColor: barColors.fill,
                },
                animatedFillStyle,
              ]}
            />
          ) : null}
          {refillPercent > 0 ? (
            // Numeric canvas dimensions clear Android SVG geometry cached before a segment resized.
            // The shapes are numeric too: iOS resolves percentages against the canvas size it first drew.
            <Svg
              width={size.width}
              height={size.height}
              style={StyleSheet.absoluteFill}
              accessible={false}
            >
              <Defs>
                <Pattern id={patternId} width={6} height={6} patternUnits="userSpaceOnUse">
                  <Path
                    d="M-1 1L1 -1M0 6L6 0M5 7L7 5"
                    stroke={barColors.hatchStroke}
                    strokeWidth={1.1}
                    opacity={0.62}
                  />
                </Pattern>
              </Defs>
              <Rect
                x={
                  (size.width *
                    (showUsed
                      ? Math.max(0, 100 - remaining - refillPercent)
                      : 100 - Math.min(100 - remaining, refillPercent))) /
                  100
                }
                width={(size.width * Math.min(100 - remaining, refillPercent)) / 100}
                height={size.height}
                fill={`url(#${patternId})`}
              />
            </Svg>
          ) : null}
        </>
      ) : reduceMotion ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: `${displayPercent}%`,
            backgroundColor: fillColor,
          }}
        />
      ) : null}
    </View>
  );
}

function windowKindSymbol(kind: LimitPoolWindow["kind"]): AppSymbolName {
  switch (kind) {
    case "session":
      return "clock";
    case "weekly":
    case "monthly":
      return "calendar.badge.clock";
    default:
      return "gauge.medium";
  }
}

function PoolWindowRow({
  pool,
  color,
  now,
  environmentIds,
  label,
  heading,
  accountLabel,
  description,
  estimate = null,
  wide,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
  readonly label?: string | null;
  readonly heading?: ReactNode;
  readonly accountLabel: string;
  readonly description?: string;
  readonly estimate?: LimitWindowTokenEstimate | null;
  readonly wide: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const formattingLocale = useFormattingLocale();
  const [barWidth, setBarWidth] = useState(0);
  // Each segment needs room for its account, percent and reset to label itself.
  const segmentWidth = barWidth / Math.max(pool.columns.length, 1);
  const inlineLabels = wide && segmentWidth >= 96;
  const inlineReset = wide && segmentWidth >= 150;
  const inlineName = wide && segmentWidth >= 220;
  // Numbers only map segments to legend rows, so a single account needs none.
  const numbered = pool.columns.length > 1;
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  const openAccount = (account: LimitAccount) =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: account.key,
      windowId: pool.id,
      windowKind: pool.kind,
      environmentIds,
    });
  const single = pool.columns.length === 1 ? pool.members[0] : undefined;
  const refill = nextRefill
    ? refillLabel(nextRefill.member.window, now, nextRefill.restoresPercent, m)
    : null;
  const singleReset = single ? resetLabels(single.window, now, m) : null;
  const reset = refill ?? singleReset?.full ?? null;
  const resetDuration = refill ? refill.replace(/^↻\s*/, "") : (singleReset?.compact ?? null);
  const tokenEstimate = estimate ? remainingTokensLabel(estimate, formattingLocale, m) : null;
  const timeLeft = single ? paceRemainingPercent(single.window, now) : null;
  const singleTickFraction = single
    ? computePaceTickFraction(elapsedShare(single.window, now), showUsed)
    : null;
  const displayQuotaValue = showUsed
    ? usageLimitDisplayPercent(pool.remainingPercent, true)
    : pool.remainingPercent;
  const quotaLabel = showUsed
    ? gt`${{ used: displayQuotaValue }}% used`
    : gt`${{ remaining: pool.remainingPercent }}% left`;
  const overageAllowed =
    pool.members.length > 0 &&
    pool.members.every((member) => member.window.overageAllowed === true);
  const isDangerQuota = pool.remainingPercent <= 10 && !overageAllowed;
  const summary = (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        {heading ??
          (label !== null ? (
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <View className="size-6 shrink-0 items-center justify-center rounded-lg bg-subtle-strong">
                <SymbolView
                  name={windowKindSymbol(pool.kind)}
                  size={13}
                  tintColorClassName="accent-foreground-muted"
                />
              </View>
              <Text
                numberOfLines={2}
                className="min-w-0 flex-1 text-sm font-t3-semibold text-foreground"
              >
                {label ?? pool.label}
              </Text>
            </View>
          ) : null)}
        <View className="shrink-0 flex-row items-center gap-1.5">
          <View className="flex-row items-baseline gap-0.5">
            <RollingNumber
              value={displayQuotaValue}
              formatted={`${displayQuotaValue}`}
              align="right"
              slideDistance={12}
              className={
                isDangerQuota
                  ? "text-xl font-t3-bold text-danger-foreground"
                  : "text-xl font-t3-bold text-foreground"
              }
            />
            <Text
              className={
                isDangerQuota
                  ? "text-xs font-t3-medium text-danger-foreground/80"
                  : "text-xs font-t3-medium text-foreground-muted"
              }
            >
              {showUsed ? (
                <T context="consumed usage percentage">% used</T>
              ) : (
                <T context="remaining usage percentage">% left</T>
              )}
            </Text>
          </View>
          {single ? (
            <SymbolView
              name="chevron.right"
              size={12}
              tintColorClassName="accent-foreground-tertiary"
            />
          ) : null}
        </View>
      </View>
      {description ? <Text className="text-sm text-foreground-muted">{description}</Text> : null}
      {single ? (
        <View className="h-2.5">
          <PaceGap tickFraction={singleTickFraction}>
            <View className="absolute inset-0 overflow-hidden rounded-full bg-subtle">
              <AccountSegment
                remaining={pool.remainingPercent}
                color={normalizeProviderAccentColor(single.account.accentColor) ?? color}
                refillPercent={single.window.resetsAt ? single.refillPercent : 0}
                solid
                overageAllowed={single.window.overageAllowed === true}
              />
            </View>
          </PaceGap>
        </View>
      ) : null}
      {estimate || resetDuration || pool.pace ? (
        <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          {estimate ? (
            <TokenEstimatePill
              estimate={estimate}
              locale={formattingLocale}
              overageAllowed={overageAllowed}
            />
          ) : resetDuration ? (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name="arrow.clockwise"
                size={12}
                tintColorClassName="accent-foreground-muted"
              />
              <Text className="text-xs font-t3-semibold tabular-nums text-foreground-muted">
                {resetDuration}
              </Text>
            </View>
          ) : null}
          {(estimate && resetDuration) || pool.pace ? (
            <View className="ms-auto shrink-0 flex-row items-center gap-1.5">
              {estimate && resetDuration ? (
                <View className="flex-row items-center gap-1">
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-foreground-muted"
                  />
                  <Text className="text-xs font-t3-semibold tabular-nums text-foreground-muted">
                    {resetDuration}
                  </Text>
                </View>
              ) : null}
              {pool.pace ? <PaceBadge pace={pool.pace} usedPercent={pool.usedPercent} /> : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
  if (single) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          accountLabel,
          label === null ? null : (label ?? pool.label),
          description,
          quotaLabel,
          timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
          reset,
          tokenEstimate,
          pool.pace && m(PACE_LABEL[pool.pace]),
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={gt`Show account details`}
        onPress={() => openAccount(single.account)}
        className="min-h-[44px] justify-center active:opacity-60"
      >
        {summary}
      </Pressable>
    );
  }
  const bar = (
    <View
      className="flex-row gap-1"
      onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
    >
      {pool.columns.map((member, index) => {
        if (!member.window)
          return (
            <View
              key={member.account.key}
              className={wide ? "h-9 min-w-0 flex-1" : "h-7 min-w-0 flex-1"}
            />
          );
        const { account, window } = member;
        const remaining = remainingPercent(window);
        const used = usageLimitDisplayPercent(remaining, true);
        const timeLeft = paceRemainingPercent(window, now);
        const tickFraction = computePaceTickFraction(elapsedShare(window, now), showUsed);
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const resetsIn = resetLabels(window, now, m)?.compact;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              showUsed
                ? timeLeft === null
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used`
                  : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ timeLeft }}% of the window left`
                : timeLeft === null
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left`
                  : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ timeLeft }}% of the window left`
            }
            accessibilityHint={gt`Show account details`}
            onPress={() => openAccount(account)}
            className={wide ? "h-9 min-w-0 flex-1 rounded-md" : "h-7 min-w-0 flex-1 rounded-md"}
          >
            <PaceGap tickFraction={tickFraction} notched>
              <View className="absolute inset-0 rounded-md bg-subtle" />
              <View className="absolute inset-0 overflow-hidden rounded-md">
                <AccountSegment
                  remaining={remaining}
                  color={normalizeProviderAccentColor(account.accentColor) ?? color}
                  refillPercent={window.resetsAt ? member.refillPercent : 0}
                  overageAllowed={window.overageAllowed === true}
                />
              </View>
            </PaceGap>
            {inlineLabels ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 flex-row items-center justify-between gap-2 overflow-hidden rounded-md px-2"
              >
                <View className="min-w-0 shrink flex-row items-center gap-1.5">
                  {account.email ? <AccountChip email={account.email} /> : null}
                  {account.email && !(account.displayName && inlineName) ? null : (
                    <Text
                      numberOfLines={1}
                      className="min-w-0 shrink text-xs font-t3-medium text-foreground"
                    >
                      {accountName(account, m)}
                    </Text>
                  )}
                  <RollingNumber
                    value={usageLimitDisplayPercent(remainingPercent(window), showUsed)}
                    formatted={`${usageLimitDisplayPercent(remainingPercent(window), showUsed)}%`}
                    slideDistance={10}
                    className="text-sm font-t3-bold text-foreground"
                  />
                </View>
                {inlineReset && (resetsIn || credits) ? (
                  <View className="shrink-0 flex-row items-center gap-1 rounded bg-grouped-card/85 px-1.5 py-0.5 android:border android:border-border-subtle android:bg-subtle-strong ios:border ios:border-border-subtle ios:bg-subtle-strong">
                    {resetsIn ? (
                      <>
                        <SymbolView
                          name="arrow.clockwise"
                          size={11}
                          tintColorClassName="accent-foreground-muted"
                        />
                        <Text className="text-xs tabular-nums text-foreground-muted">
                          {resetsIn}
                        </Text>
                      </>
                    ) : null}
                    {credits ? (
                      <>
                        <SymbolView name="ticket" size={12} tintColorClassName="accent-icon" />
                        <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                          {credits}
                        </Text>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : numbered ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 items-center justify-center overflow-hidden rounded-md"
              >
                <Text
                  numberOfLines={1}
                  className="max-w-full shrink text-xs font-t3-medium tabular-nums text-foreground"
                >
                  {index + 1}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
  const legend = (
    <View>
      {pool.columns.map(({ account, window }, index) => {
        if (!window) return null;
        const segmentColor = normalizeProviderAccentColor(account.accentColor) ?? color;
        const remaining = remainingPercent(window);
        const used = usageLimitDisplayPercent(remaining, true);
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const reset = resetLabels(window, now, m);
        const resetsIn = reset?.full;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              showUsed
                ? resetsIn && credits
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ resetsIn }}, ${plural(
                      { credits },
                      {
                        one: part`${{ credits }} reset credit banked`,
                        other: part`${{ credits }} reset credits banked`,
                      },
                    )}`
                  : resetsIn
                    ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ resetsIn }}`
                    : credits
                      ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${plural(
                          { credits },
                          {
                            one: part`${{ credits }} reset credit banked`,
                            other: part`${{ credits }} reset credits banked`,
                          },
                        )}`
                      : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used`
                : resetsIn && credits
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ resetsIn }}, ${plural(
                      { credits },
                      {
                        one: part`${{ credits }} reset credit banked`,
                        other: part`${{ credits }} reset credits banked`,
                      },
                    )}`
                  : resetsIn
                    ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ resetsIn }}`
                    : credits
                      ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${plural(
                          { credits },
                          {
                            one: part`${{ credits }} reset credit banked`,
                            other: part`${{ credits }} reset credits banked`,
                          },
                        )}`
                      : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left`
            }
            accessibilityHint={gt`Show account details`}
            onPress={() => openAccount(account)}
            className="min-h-[44px] flex-row items-center gap-2 active:opacity-60"
          >
            <View className="relative size-5 items-center justify-center overflow-hidden rounded-md bg-subtle-strong">
              <View
                pointerEvents="none"
                className="absolute inset-0"
                style={{ backgroundColor: segmentColor }}
              />
              {numbered ? (
                <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                  {index + 1}
                </Text>
              ) : null}
            </View>
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
            >
              {accountName(account, m)}
            </Text>
            <RollingNumber
              value={usageLimitDisplayPercent(remainingPercent(window), showUsed)}
              formatted={`${usageLimitDisplayPercent(remainingPercent(window), showUsed)}%`}
              align="right"
              slideDistance={10}
              className="text-sm font-t3-medium text-foreground"
            />
            <View className="flex-row items-center gap-1">
              {resetsIn ? (
                <>
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-foreground-muted"
                  />
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {reset?.compact}
                  </Text>
                </>
              ) : null}
              {credits ? (
                <>
                  {resetsIn ? <Text className="text-xs text-foreground-tertiary">·</Text> : null}
                  <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                  <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                    {credits}
                  </Text>
                </>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
  if (wide) {
    return (
      <View className="flex-row items-center gap-6">
        <View className="w-44 gap-1">{summary}</View>
        <View className="min-w-0 flex-1 gap-1">
          {bar}
          {inlineLabels ? null : legend}
        </View>
      </View>
    );
  }
  return (
    <View className="gap-2">
      {summary}
      {bar}
      {legend}
    </View>
  );
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  wide = false,
  loading = false,
  active = true,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
  readonly loading?: boolean;
  readonly active?: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const tabActive = (use(NativeWorkspaceTabActivityContext)?.active ?? true) && active;
  const showOtherModels = useAtomValue(usageLimitsShowOtherModelsAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    tabActive,
  );
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const pools = collectLimitPools(collectLimitAccounts(selected), now);
  const { poolWindowEstimates } = useUsageLimitEstimates({
    pools,
    selectedEnvironmentIds,
    now,
    active: tabActive,
  });
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const notices = collectLimitNotices(selected, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const colors = useProviderColors();
  const { themeAppearance } = useAppearancePreferences();
  const fallbackHttpColor = themeAppearance === "dark" ? "#60a5fa" : "#2563eb";
  const providersByInstanceId = new Map(
    [...selected.values()].flatMap((presentation) =>
      (presentation.serverConfig?.providers ?? []).map(
        (provider) => [provider.instanceId, provider] as const,
      ),
    ),
  );
  const gt = useGT();
  return (
    <View className="gap-4">
      {pools.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        Platform.OS === "android" || Platform.OS === "ios" ? (
          loading ? (
            <GlassUsageSkeleton />
          ) : (
            <EmptyState
              variant="plain"
              title={gt({ context: "usage view tab, subscription limits" })`Limits`}
              detail={
                selected.size === 0
                  ? gt`Select an environment to see limits.`
                  : gt`No provider on the selected environments reports subscription limits.`
              }
            />
          )
        ) : (
          <Text className="py-12 text-center text-base text-foreground-muted">
            {selected.size === 0
              ? gt`Select an environment to see limits.`
              : gt`No provider on the selected environments reports subscription limits.`}
          </Text>
        )
      ) : null}
      {quotaSources.map((source) => (
        <LimitsCard key={source.key} className="gap-3 p-4">
          <Text className="text-base font-t3-medium text-foreground">{source.label}</Text>
          {source.quotaAccounts?.map((account) => {
            const linkedProvider = account.providerInstanceId
              ? providersByInstanceId.get(account.providerInstanceId)
              : undefined;
            const kind = linkedProvider ? usageProviderKind(linkedProvider.driver) : null;
            const accountColor =
              normalizeProviderAccentColor(linkedProvider?.accentColor) ??
              (kind ? colors[kind] : fallbackHttpColor);
            return (
              <View key={account.id} className="gap-2">
                <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
                {account.windows.map((window) => {
                  const remaining = remainingPercent(window);
                  const displayedQuota = usageLimitDisplayPercent(remaining, showUsed);
                  const quotaText = showUsed
                    ? gt`${{ used: displayedQuota }}% used`
                    : gt`${{ remaining }}% left`;
                  const reset = resetLabels(window, now, m);
                  return (
                    <View key={window.id} className="gap-1.5">
                      <View className="flex-row justify-between gap-3">
                        <Text className="shrink text-sm text-foreground-muted">{window.label}</Text>
                        <View className="flex-row items-center">
                          <RollingNumber
                            value={displayedQuota}
                            formatted={quotaText}
                            align="right"
                            slideDistance={10}
                            className="text-sm text-foreground-muted"
                          />
                          {reset ? (
                            <Text className="text-sm tabular-nums text-foreground-muted">
                              {` · ${reset.compact}`}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      <View className="h-2 overflow-hidden rounded-full bg-subtle">
                        <AccountSegment
                          remaining={remaining}
                          color={accountColor}
                          refillPercent={0}
                          solid
                        />
                      </View>
                    </View>
                  );
                })}
              </View>
            );
          })}
        </LimitsCard>
      ))}
      {pools.map((pool) => {
        const { windows, hasOtherModels } = limitPageWindows(pool, showOtherModels);
        const single = pool.accounts.length === 1 ? pool.accounts[0] : undefined;
        const provider = providerClients.get(pool.driver)?.label ?? pool.driver;
        const account = single && accountName(single, m);
        const count = single?.limits.resetCredits?.availableCount ?? 0;
        const credits =
          count > 0
            ? gt`${plural({ count }, { one: part`${{ count }} reset credit banked`, other: part`${{ count }} reset credits banked` })}`
            : undefined;
        const accountLabel = [provider, account === provider ? null : account, credits]
          .filter(Boolean)
          .join(", ");
        const heading = (
          <View className="min-w-0 grow shrink flex-row items-center gap-2.5">
            <View className="size-8 shrink-0 items-center justify-center rounded-xl bg-subtle-strong">
              <ProviderIcon provider={pool.driver} size={18} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-t3-bold text-foreground">{provider}</Text>
              {account && account !== provider ? (
                <Text numberOfLines={1} className="text-xs text-foreground-muted">
                  {account}
                </Text>
              ) : null}
            </View>
            {count > 0 ? (
              <View className="flex-row items-center gap-1" accessible accessibilityLabel={credits}>
                <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                <Text className="text-sm font-t3-medium tabular-nums text-foreground">{count}</Text>
              </View>
            ) : null}
            {hasOtherModels ? (
              // Android presses the menu's own wrapper, so the margins must sit outside it.
              <View className="-my-[13px] -me-[13px] android:-my-[15px] android:-me-[15px]">
                <Menu
                  actions={[
                    {
                      id: "other-models",
                      title: gt`Other models`,
                      state: showOtherModels ? "on" : "off",
                    },
                  ]}
                  isAnchoredToRight
                  onPressAction={() =>
                    void savePreferences({ usageLimitsShowOtherModels: !showOtherModels })
                  }
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`More actions`}
                    className="size-[44px] items-center justify-center active:opacity-60 android:size-[48px]"
                  >
                    <SymbolView name="ellipsis" size={18} tintColorClassName="accent-icon" />
                  </Pressable>
                </Menu>
              </View>
            ) : null}
          </View>
        );
        const rows = windows.map((window) => ({
          window,
          details:
            pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined,
        }));
        const inlineHeading = rows.length === 1 && rows[0]?.details?.label === null;
        const primaryWindow = rows[0]?.window;
        const poolHeadroom =
          primaryWindow && primaryWindow.members.length > 0
            ? Math.round(
                primaryWindow.members.reduce(
                  (sum, member) => sum + remainingPercent(member.window),
                  0,
                ) / primaryWindow.members.length,
              )
            : null;
        const primaryMemberWindow = primaryWindow?.members[0]?.window;
        const inferredWindowDurationMs =
          primaryMemberWindow?.kind === "session"
            ? 5 * 3_600_000
            : primaryMemberWindow?.kind === "weekly"
              ? 7 * 24 * 3_600_000
              : primaryMemberWindow?.kind === "monthly"
                ? 30 * 24 * 3_600_000
                : null;
        const burnProjection =
          poolHeadroom !== null
            ? projectQuotaBurnRate({
                remainingPercent: poolHeadroom,
                resetAtMs: primaryMemberWindow?.resetsAt
                  ? Date.parse(primaryMemberWindow.resetsAt)
                  : null,
                windowDurationMs: inferredWindowDurationMs,
                nowMs: now,
              })
            : null;
        const failoverRec =
          primaryWindow && primaryWindow.members.length >= 2
            ? recommendPoolFailover(
                primaryWindow.members.map((member) => ({
                  accountKey: member.account.key,
                  label: accountName(member.account, m),
                  remainingPercent: remainingPercent(member.window),
                  resetAtMs: member.window.resetsAt ? Date.parse(member.window.resetsAt) : null,
                })),
              )
            : null;
        return (
          <LimitsCard key={pool.driver} className="gap-3 p-4">
            {inlineHeading ? null : heading}
            {burnProjection?.isLowQuotaWarning ||
            burnProjection?.willExhaustBeforeReset ||
            failoverRec ? (
              <View className="flex-row flex-wrap items-center gap-1.5">
                {burnProjection?.isLowQuotaWarning ? (
                  <View
                    className="flex-row items-center gap-1 rounded-full px-2.5 py-0.5"
                    style={{
                      backgroundColor: "rgba(245, 158, 11, 0.16)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: "rgba(245, 158, 11, 0.45)",
                    }}
                  >
                    <SymbolView name="exclamationmark.triangle" size={11} tintColor="#F59E0B" />
                    <Text className="text-[11px] font-t3-semibold text-amber-400">
                      {gt`Low quota · ${{ remaining: burnProjection.remainingPercent }}% left`}
                    </Text>
                  </View>
                ) : null}
                {burnProjection?.willExhaustBeforeReset &&
                burnProjection.timeUntilExhaustionMs !== null &&
                burnProjection.burnRatePerHour !== null ? (
                  <View className="rounded-full bg-subtle px-2.5 py-0.5">
                    <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
                      {gt`Est. empty in ${{ eta: formatShortDurationHoursMinutes(burnProjection.timeUntilExhaustionMs) }} (${{ rate: burnProjection.burnRatePerHour }}%/h)`}
                    </Text>
                  </View>
                ) : null}
                {failoverRec ? (
                  <View
                    className="rounded-full px-2.5 py-0.5"
                    style={{
                      backgroundColor: failoverRec.failoverNeeded
                        ? "rgba(52, 211, 153, 0.16)"
                        : "rgba(255, 255, 255, 0.08)",
                    }}
                  >
                    <Text
                      className={
                        failoverRec.failoverNeeded
                          ? "text-[11px] font-t3-semibold text-emerald-400"
                          : "text-[11px] font-t3-medium text-foreground-muted"
                      }
                    >
                      {failoverRec.failoverNeeded
                        ? gt`Failover ready: ${{ account: failoverRec.recommendedLabel }} (${{ pct: failoverRec.recommendedRemainingPercent }}%)`
                        : gt`Healthiest pool account: ${{ account: failoverRec.recommendedLabel }}`}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            {rows.map(({ window, details }, rowIndex) => (
              <View
                key={`${window.kind}:${window.id}`}
                className={rowIndex > 0 ? "border-t border-border-subtle pt-3" : undefined}
              >
                <PoolWindowRow
                  pool={window}
                  color={colors[usageProviderKind(pool.driver) ?? "codex"]}
                  now={now}
                  environmentIds={
                    selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds]
                  }
                  heading={inlineHeading ? heading : null}
                  accountLabel={accountLabel}
                  label={details?.label}
                  description={details?.description}
                  estimate={
                    poolWindowEstimates.get(
                      poolWindowEstimateKey(pool.driver, window.id, window.members.length),
                    ) ?? null
                  }
                  wide={wide}
                />
              </View>
            ))}
          </LimitsCard>
        );
      })}
      {externalLinks.map((link) => (
        <ExternalUsageCard key={`${link.driver}:${link.url}`}>
          <Text className="text-base font-t3-medium text-foreground">{link.label}</Text>
          <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text className="text-sm text-foreground-muted">{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-11 justify-center"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-medium text-primary">
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </ExternalUsageCard>
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <LimitsWarningBanner notices={notices} failedLabels={failedLabels} />
      ) : null}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const params = route.params;
  const accountKey = params?.accountKey ?? "";
  const windowId = params?.windowId ?? "";
  const windowKind = params?.windowKind ?? "weekly";
  const environmentIds = params?.environmentIds ?? null;
  const now = useNowMinuteMs();
  const selectedIds = Array.isArray(environmentIds)
    ? new Set(environmentIds.map((id) => EnvironmentId.make(id)))
    : null;
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const pools = collectLimitPools(accounts, now);
  const pool = pools
    .find((candidate) => candidate.driver === account?.driver)
    ?.windows.find((candidate) => candidate.id === windowId && candidate.kind === windowKind);
  const window = pool?.members.find((member) => member.account.key === accountKey)?.window;
  const { accountWindowEstimates, poolWindowEstimates } = useUsageLimitEstimates({
    pools,
    selectedEnvironmentIds: selectedIds,
    now,
    active: isFocused && Boolean(account && window),
  });
  const estimate =
    account && window
      ? (accountWindowEstimates.get(
          accountWindowEstimateKey(account.key, window.kind, window.id),
        ) ??
        (pool
          ? poolWindowEstimates.get(
              poolWindowEstimateKey(account.driver, pool.id, pool.members.length),
            )
          : undefined) ??
        null)
      : null;
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const accountPace = window ? paceOf(window, now) : null;
  const accountTickFraction = window
    ? computePaceTickFraction(elapsedShare(window, now), showUsed)
    : null;
  const reset = pool?.resets.find((candidate) => candidate.member.account.key === accountKey);
  const colors = useProviderColors();
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !window ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-3">
                <View className="size-10 shrink-0 items-center justify-center rounded-xl bg-subtle-strong">
                  <ProviderIcon provider={account.driver} size={22} />
                </View>
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <LimitsCard className="gap-3 p-4">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-sm font-t3-medium text-foreground">{window.label}</Text>
                {accountPace ? (
                  <PaceBadge pace={accountPace} usedPercent={window.usedPercent} />
                ) : null}
              </View>
              <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                {showUsed ? (
                  <T>
                    <Var>{usageLimitDisplayPercent(remainingPercent(window), true)}</Var>% used
                  </T>
                ) : (
                  <T>
                    <Var>{remainingPercent(window)}</Var>% left
                  </T>
                )}
              </Text>
              <View className="h-2.5">
                <PaceGap tickFraction={accountTickFraction}>
                  <View className="absolute inset-0 overflow-hidden rounded-full bg-subtle">
                    <AccountSegment
                      remaining={remainingPercent(window)}
                      color={
                        normalizeProviderAccentColor(account.accentColor) ??
                        colors[usageProviderKind(account.driver) ?? "codex"]
                      }
                      refillPercent={
                        window.resetsAt
                          ? (pool?.members.find((member) => member.account.key === accountKey)
                              ?.refillPercent ?? 0)
                          : 0
                      }
                      solid
                      overageAllowed={window.overageAllowed === true}
                    />
                  </View>
                </PaceGap>
              </View>
              {window.resetsAt ? (
                <Text selectable className="text-sm text-foreground-muted">
                  <T>
                    Resets{" "}
                    <Var>
                      {new Date(window.resetsAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </Var>
                  </T>
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  {showUsed ? (
                    <T>
                      Even pace: <Var>{usageLimitDisplayPercent(evenPace, true)}</Var>% used by now
                    </T>
                  ) : (
                    <T>
                      Even pace: <Var>{evenPace}</Var>% left by now
                    </T>
                  )}
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Restores <Var>{reset.restoresPercent}</Var>% of the pool
                  </T>
                </Text>
              ) : null}
            </LimitsCard>
            {estimate ? (
              <LimitsCard className="p-4">
                <LimitTokenEstimateBreakdown
                  estimate={estimate}
                  overageAllowed={window.overageAllowed === true}
                />
              </LimitsCard>
            ) : null}
            <LimitsCard className="gap-2 p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt({ context: "heading for environments signed in to the account" })`Signed in`
                  : gt({ context: "heading for where account limits come from" })`Source`}
              </Text>
              {account.environments.length ? (
                [
                  ...new Map(account.environments.map((env) => [env.environmentId, env])).values(),
                ].map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </LimitsCard>
            {account.redeem && account.limits.resetCredits ? (
              <LimitsCard className="gap-3 p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              </LimitsCard>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function LimitsWarningBanner(props: {
  readonly notices: readonly string[];
  readonly failedLabels: readonly string[];
}) {
  const body = (
    <>
      <SymbolView
        name="exclamationmark.triangle"
        size={16}
        tintColorClassName="accent-warning-foreground"
      />
      <View className="min-w-0 flex-1 gap-0.5">
        {props.notices.map((notice) => (
          <Text key={notice} className="text-sm font-t3-medium text-warning-foreground">
            {notice}
          </Text>
        ))}
        {props.failedLabels.length > 0 ? (
          <Text className="text-sm font-t3-medium text-warning-foreground">
            <T>
              <Var>{props.failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
              known values.
            </T>
          </Text>
        ) : null}
      </View>
    </>
  );

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return <GlassLimitsWarningBanner>{body}</GlassLimitsWarningBanner>;
  }

  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3.5 py-3"
    >
      {body}
    </View>
  );
}

function GlassLimitsWarningBanner(props: { readonly children: ReactNode }) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <GlassSurface
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={16}
      blurRadius={16}
      refraction={0.18}
      tintColor={isDark ? "rgba(255, 185, 0, 0.16)" : "rgba(187, 77, 0, 0.10)"}
      rimColor={isDark ? "rgba(255, 185, 0, 0.34)" : "rgba(187, 77, 0, 0.24)"}
      className="flex-row items-start gap-2 px-3.5 py-3"
    >
      {props.children}
    </GlassSurface>
  );
}

function LimitsCard(props: { readonly className: string; readonly children: ReactNode }) {
  return Platform.OS === "android" || Platform.OS === "ios" ? (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      blurRadius={16}
      refraction={0.18}
      className={props.className}
    >
      {props.children}
    </GlassSurface>
  ) : (
    <View className={`rounded-[24px] border-continuous bg-grouped-card ${props.className}`}>
      {props.children}
    </View>
  );
}

/** Over the wallpaper a bare outline is unreadable, so Android and iOS give the card the same glass. */
export function ExternalUsageCard(props: { readonly children: ReactNode }) {
  return Platform.OS === "android" || Platform.OS === "ios" ? (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      blurRadius={16}
      refraction={0.18}
      className="gap-3 p-4"
    >
      {props.children}
    </GlassSurface>
  ) : (
    <View className="gap-3 rounded-xl border border-border-subtle p-4">{props.children}</View>
  );
}
