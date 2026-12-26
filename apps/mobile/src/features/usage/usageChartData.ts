import type { UsageProviderKind } from "@t3tools/contracts/usage";
import type { DailyTotals } from "@t3tools/shared/usageMerge";

import { PROVIDER_ORDER } from "./usageProviders";

export type UsageChartMetric = "cost" | "tokens";
export const MAX_USAGE_CHART_BARS = 90;

export interface UsageChartDay {
  readonly day: string;
  readonly values: readonly { readonly provider: UsageProviderKind; readonly value: number }[];
  readonly total: number;
}

export function buildChartDays(
  days: readonly string[],
  daily: readonly DailyTotals[],
  metric: UsageChartMetric,
): readonly UsageChartDay[] {
  const byDay = new Map(daily.map((totals) => [totals.day, totals]));
  const perDay = days.map((day) => {
    const totals = byDay.get(day);
    const values = PROVIDER_ORDER.map((provider) => {
      const entry = totals?.byProvider.get(provider);
      const value = entry === undefined ? 0 : metric === "cost" ? entry.costUsd : entry.totalTokens;
      return { provider, value };
    });
    return {
      day,
      values,
      total: values.reduce((sum, entry) => sum + entry.value, 0),
    };
  });

  if (perDay.length <= MAX_USAGE_CHART_BARS) {
    return perDay;
  }

  const bucketSize = Math.ceil(perDay.length / MAX_USAGE_CHART_BARS);
  const bucketed: UsageChartDay[] = [];
  for (let start = 0; start < perDay.length; start += bucketSize) {
    const slice = perDay.slice(start, start + bucketSize);
    const first = slice[0];
    if (!first) continue;
    const values = PROVIDER_ORDER.map((provider, providerIndex) => ({
      provider,
      value: slice.reduce((sum, entry) => sum + (entry.values[providerIndex]?.value ?? 0), 0),
    }));
    bucketed.push({
      day: first.day,
      values,
      total: values.reduce((sum, entry) => sum + entry.value, 0),
    });
  }
  return bucketed;
}
