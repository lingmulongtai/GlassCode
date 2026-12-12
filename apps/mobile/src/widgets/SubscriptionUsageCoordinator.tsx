import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useLocale, useMessages } from "gt-react-native";
import * as Linking from "expo-linking";
import { useEffect, useEffectEvent } from "react";
import { Platform } from "react-native";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { environmentCatalog } from "../connection/catalog";
import { environmentPresentations } from "../state/presentation";
import { republishAgentActivityWidget } from "./publishAgentActivityWidget";
import { publishSubscriptionUsage } from "./publishSubscriptionUsage";
import {
  buildSubscriptionUsageSnapshot,
  type SubscriptionUsageSnapshot,
  type SubscriptionUsageText,
  type WidgetLimitAccount,
} from "./subscriptionUsageSnapshot";
import { createWidgetTheme } from "./widgetTheme";
import type { MessageResolver } from "../i18n/messages";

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

export function SubscriptionUsageCoordinator() {
  const {
    themeMode,
    themeAppearance,
    themeVariablesByAppearance,
    isReady: appearanceReady,
  } = useAppearancePreferences();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const resolve = useMessages();
  const locale = useLocale();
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
  return null;
}
