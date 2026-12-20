import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useLocale, useMessages } from "gt-react-native";
import * as Linking from "expo-linking";
import { useEffect, useEffectEvent } from "react";
import { AppRegistry, Platform } from "react-native";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { environmentCatalog } from "../connection/catalog";
import { m, type MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentPresentations } from "../state/presentation";
import {
  isAndroidWidgetsNativeAvailable,
  refreshNativeWidget,
  subscribeAndroidWidgetRefreshRequests,
  syncNativeWidgetAppContext,
} from "./androidWidgetBridge";
import { republishAgentActivityWidget } from "./publishAgentActivityWidget";
import { publishSubscriptionUsage } from "./publishSubscriptionUsage";
import {
  buildSubscriptionUsageSnapshot,
  type SubscriptionUsageSnapshot,
  type SubscriptionUsageText,
  type WidgetLimitAccount,
} from "./subscriptionUsageSnapshot";
import { useSubscriptionUsageWidgetInstalled } from "./subscriptionUsageWidgetPresence";
import { triggerImmediateSubscriptionUsageRefresh } from "./useSubscriptionUsage";
import { createWidgetTheme } from "./widgetTheme";

const ANDROID_HEADLESS_WIDGET_REFRESH_TASK = "GlassCodeWidgetRefresh";
let headlessTaskRegistered = false;

function registerAndroidWidgetHeadlessRefreshTask(): void {
  if (headlessTaskRegistered || Platform.OS !== "android") return;
  if (typeof AppRegistry?.registerHeadlessTask !== "function") return;
  headlessTaskRegistered = true;
  AppRegistry.registerHeadlessTask(
    ANDROID_HEADLESS_WIDGET_REFRESH_TASK,
    () => async (data?: { kind?: string; appWidgetId?: number }) => {
      try {
        await triggerImmediateSubscriptionUsageRefresh();
        const usageSnapshot = buildSubscriptionUsageSnapshot(
          appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom),
          Linking.createURL("settings/usage", { queryParams: { tab: "limits" } }),
          Infinity,
          m,
        );
        await publishSubscriptionUsage(usageSnapshot);
        await republishAgentActivityWidget(m);
        if (typeof data?.appWidgetId === "number" && data.appWidgetId > 0) {
          await refreshNativeWidget(data.appWidgetId, data.kind === "usage" ? "usage" : "agents");
        }
      } catch (error: unknown) {
        console.warn("Headless Android widget refresh failed", error);
      }
    },
  );
}

registerAndroidWidgetHeadlessRefreshTask();

function areWidgetAccountsEqual(
  left: ReadonlyArray<WidgetLimitAccount> | undefined,
  right: ReadonlyArray<WidgetLimitAccount> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.name !== b.name ||
      a.color !== b.color ||
      a.remaining !== b.remaining ||
      a.refill !== b.refill ||
      a.resetsAt !== b.resetsAt ||
      a.reset !== b.reset ||
      a.durationMs !== b.durationMs
    ) {
      return false;
    }
  }
  return true;
}

function areSubscriptionUsageTextEqual(
  left: SubscriptionUsageText | undefined,
  right: SubscriptionUsageText | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (
    left.usageTitle !== right.usageTitle ||
    left.updated !== right.updated ||
    left.resetsIn !== right.resetsIn ||
    left.resetsAt !== right.resetsAt ||
    left.refresh !== right.refresh ||
    left.noSessionLimit !== right.noSessionLimit ||
    left.noWeeklyLimit !== right.noWeeklyLimit ||
    left.subscriptionRemaining !== right.subscriptionRemaining ||
    left.percentLeft !== right.percentLeft ||
    left.windowPercentLeft !== right.windowPercentLeft ||
    left.left !== right.left ||
    left.used !== right.used ||
    left.notApplicable !== right.notApplicable ||
    left.openApp !== right.openApp ||
    left.noLimits !== right.noLimits ||
    left.asOf !== right.asOf ||
    left.tapToConnect !== right.tapToConnect ||
    left.providerAccessibility !== right.providerAccessibility ||
    left.windowAccessibility !== right.windowAccessibility
  ) {
    return false;
  }
  const leftKeys = Object.keys(left.moreInApp);
  const rightKeys = Object.keys(right.moreInApp);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (left.moreInApp[key] !== right.moreInApp[key]) return false;
  }
  return true;
}

function areSubscriptionUsageSnapshotsEqual(
  left: SubscriptionUsageSnapshot,
  right: SubscriptionUsageSnapshot,
): boolean {
  if (left === right) return true;
  if (
    left.checkedAt !== right.checkedAt ||
    left.url !== right.url ||
    left.providers.length !== right.providers.length
  ) {
    return false;
  }
  for (let p = 0; p < left.providers.length; p += 1) {
    const lp = left.providers[p]!;
    const rp = right.providers[p]!;
    if (
      lp.driver !== rp.driver ||
      lp.name !== rp.name ||
      lp.detail !== rp.detail ||
      lp.expiresAt !== rp.expiresAt ||
      lp.totalWindows !== rp.totalWindows ||
      lp.colors?.light !== rp.colors?.light ||
      lp.colors?.dark !== rp.colors?.dark ||
      lp.windows.length !== rp.windows.length
    ) {
      return false;
    }
    for (let w = 0; w < lp.windows.length; w += 1) {
      const lw = lp.windows[w]!;
      const rw = rp.windows[w]!;
      if (
        lw.kind !== rw.kind ||
        lw.label !== rw.label ||
        lw.remaining !== rw.remaining ||
        lw.reset !== rw.reset ||
        !areWidgetAccountsEqual(lw.accounts, rw.accounts)
      ) {
        return false;
      }
    }
  }
  return areSubscriptionUsageTextEqual(left.text, right.text);
}

// Isolate quota changes from the much busier thread/config presentation stream.
// One atom per UI language, so a language switch republishes the widget's copy.
const snapshotAtoms = new Map<string, ReturnType<typeof makeSnapshotAtom>>();

function makeSnapshotAtom(resolve: MessageResolver) {
  return Atom.make((get) =>
    buildSubscriptionUsageSnapshot(
      get(environmentPresentations.presentationsWithProvidersAtom),
      Linking.createURL("settings/usage", { queryParams: { tab: "limits" } }),
      Platform.OS === "android" ? Infinity : 6,
      resolve,
    ),
  ).pipe(Atom.withEquality(areSubscriptionUsageSnapshotsEqual));
}

function snapshotAtom(locale: string, resolve: MessageResolver) {
  let atom = snapshotAtoms.get(locale);
  if (atom === undefined) {
    atom = makeSnapshotAtom(resolve);
    snapshotAtoms.set(locale, atom);
  }
  return atom;
}

function SubscriptionUsagePublisher({
  locale,
  resolve,
}: {
  readonly locale: string;
  readonly resolve: MessageResolver;
}) {
  const {
    themeMode,
    themeAppearance,
    themeVariablesByAppearance,
    isReady: appearanceReady,
  } = useAppearancePreferences();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const snapshot = useAtomValue(snapshotAtom(locale, resolve));
  const androidAppearance = Platform.OS === "android" ? themeAppearance : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes subscription usage and theme to the native home screen widget
  useEffect(() => {
    if (!catalog.isReady || !appearanceReady) return;
    void Promise.resolve()
      .then(() =>
        publishSubscriptionUsage({
          ...snapshot,
          theme: createWidgetTheme(themeMode, themeVariablesByAppearance),
        }),
      )
      .catch((error: unknown) => {
        console.warn("Could not update subscription usage widget", error);
      });
  }, [
    catalog.isReady,
    appearanceReady,
    snapshot,
    themeMode,
    themeVariablesByAppearance,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Android stores resolved colors; System appearance changes must republish them.
    androidAppearance,
  ]);
  return null;
}

export function SubscriptionUsageCoordinator() {
  const {
    themeMode,
    themeAppearance,
    themeVariablesByAppearance,
    isReady: appearanceReady,
  } = useAppearancePreferences();
  const resolve = useMessages();
  const locale = useLocale();
  const widgetInstalled = useSubscriptionUsageWidgetInstalled();
  const androidAppearance = Platform.OS === "android" ? themeAppearance : null;
  const republishActivity = useEffectEvent(() => {
    const widgetTheme = appearanceReady
      ? createWidgetTheme(themeMode, themeVariablesByAppearance)
      : undefined;
    republishAgentActivityWidget(resolve, widgetTheme).catch((error: unknown) => {
      console.warn("Could not update agent activity widget", error);
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- republishes the agent activity widget's copy and Android theme
  useEffect(
    () => republishActivity(),
    [
      // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the widget's copy and Android colors follow UI language and appearance.
      locale,
      appearanceReady,
      themeMode,
      themeVariablesByAppearance,
      androidAppearance,
    ],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs app deep-link scheme and primary accent color to native Android widgets
  useEffect(() => {
    if (Platform.OS !== "android" || !appearanceReady) return;
    const rawUrl = Linking.createURL("/");
    const scheme = rawUrl.split("://")[0] || "glasscode";
    const accentHex = themeVariablesByAppearance[themeAppearance]["--color-primary"];
    void syncNativeWidgetAppContext(scheme, accentHex).catch(() => {});
  }, [appearanceReady, themeAppearance, themeVariablesByAppearance]);

  const handleWidgetRefreshRequest = useEffectEvent(() => {
    void triggerImmediateSubscriptionUsageRefresh()
      .then(async () => {
        const widgetTheme = appearanceReady
          ? createWidgetTheme(themeMode, themeVariablesByAppearance)
          : undefined;
        const freshSnapshot = buildSubscriptionUsageSnapshot(
          appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom),
          Linking.createURL("settings/usage", { queryParams: { tab: "limits" } }),
          Infinity,
          resolve,
        );
        await publishSubscriptionUsage({
          ...freshSnapshot,
          publishedAt: Date.now(),
          ...(widgetTheme ? { theme: widgetTheme } : {}),
        });
        await republishAgentActivityWidget(resolve, widgetTheme);
      })
      .catch((error: unknown) => {
        console.warn("Could not refresh Android widgets on demand", error);
      });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- responds to native tap-to-refresh events emitted by Android home-screen widgets
  useEffect(() => {
    if (Platform.OS !== "android") return;
    return subscribeAndroidWidgetRefreshRequests(() => {
      handleWidgetRefreshRequest();
    });
  }, []);

  // Native Glance widgets on Android also rely on cached snapshots for Settings previews.
  const shouldPublishUsage =
    widgetInstalled || (Platform.OS === "android" && isAndroidWidgetsNativeAvailable());
  if (!shouldPublishUsage) return null;
  return <SubscriptionUsagePublisher locale={locale} resolve={resolve} />;
}
