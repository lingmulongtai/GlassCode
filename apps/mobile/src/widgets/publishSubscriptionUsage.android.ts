import { requireOptionalNativeModule } from "expo";
import { publishNativeUsageSnapshot } from "./androidWidgetBridge";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

let latestUsageSnapshot: SubscriptionUsageSnapshot | null = null;

export function getLatestAndroidUsageSnapshot(): SubscriptionUsageSnapshot | null {
  return latestUsageSnapshot;
}

export async function publishSubscriptionUsage(snapshot: SubscriptionUsageSnapshot) {
  const enriched: SubscriptionUsageSnapshot = {
    ...snapshot,
    publishedAt: snapshot.publishedAt ?? Date.now(),
    ...(snapshot.url ? { openUrls: { "*": snapshot.url } } : {}),
  };
  if (enriched.providers.length > 0 || latestUsageSnapshot === null) {
    latestUsageSnapshot = enriched;
  }

  const publishedNatively = await publishNativeUsageSnapshot(enriched);
  if (publishedNatively) return;

  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./SubscriptionUsage");
  widget.updateSnapshot(enriched);
  // Legacy fallback: alarms re-render snapshots at expiry when native Glance module is unavailable.
  requireOptionalNativeModule<{ schedule: (name: string, deadlines: number[]) => void }>(
    "T3WidgetExpiry",
  )?.schedule(
    "SubscriptionUsage",
    snapshot.providers.map((provider) => provider.expiresAt).filter((at) => at > 0),
  );
}
