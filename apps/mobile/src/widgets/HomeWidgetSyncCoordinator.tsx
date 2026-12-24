import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react-native";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { subscribeAppActive } from "../lib/appState";
import {
  consumePendingNativeHomeWidgetActions,
  subscribeNativeHomeWidgetActions,
} from "./homeWidgets";
import {
  handleHomeWidgetActionEnvelope,
  homeWidgetSourcesAtom,
  publishHomeWidgets,
  syncHomeWidgetEdits,
} from "./homeWidgetsRuntime";
import { createWidgetTheme } from "./widgetTheme";

const INITIAL_PUBLISH_DELAY_MS = 600;
const PUBLISH_DEBOUNCE_MS = 200;

function AndroidHomeWidgetSubscriber() {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const {
    themeMode,
    themeVariablesByAppearance,
    isReady: appearanceReady,
  } = useAppearancePreferences();
  const resolve = useMessages();
  const homeWidgetSources = useAtomValue(homeWidgetSourcesAtom);
  const hasPublishedOnceRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes agent-made widget snapshots to the native Android HomeWidgetProvider
  useEffect(() => {
    if (!catalog.isReady || !appearanceReady) return;
    const delay = hasPublishedOnceRef.current ? PUBLISH_DEBOUNCE_MS : INITIAL_PUBLISH_DELAY_MS;
    const timer = setTimeout(() => {
      hasPublishedOnceRef.current = true;
      const widgetTheme = createWidgetTheme(themeMode, themeVariablesByAppearance);
      void publishHomeWidgets(homeWidgetSources, widgetTheme, resolve).catch((error: unknown) => {
        console.warn("Could not sync agent home widgets", error);
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [
    catalog.isReady,
    appearanceReady,
    homeWidgetSources,
    themeMode,
    themeVariablesByAppearance,
    resolve,
  ]);

  return null;
}

function AndroidHomeWidgetSyncCoordinator() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drains pending Android home widget checklist/counter edits and button actions
  useEffect(() => {
    const drainActions = () => {
      void consumePendingNativeHomeWidgetActions()
        .then(async (envelopes) => {
          for (const envelope of envelopes) {
            await handleHomeWidgetActionEnvelope(envelope);
          }
        })
        .catch((error: unknown) => {
          console.warn("Could not process pending home widget actions", error);
        });
    };
    const unsubscribeActions = subscribeNativeHomeWidgetActions((envelope) => {
      void handleHomeWidgetActionEnvelope(envelope).catch((error: unknown) => {
        console.warn("Could not execute home widget action", error);
      });
    });
    drainActions();
    const unsubscribeActive = subscribeAppActive(() => {
      void syncHomeWidgetEdits();
      drainActions();
    });
    return () => {
      unsubscribeActions();
      unsubscribeActive();
    };
  }, []);

  // Keep the Android widget catalog populated even before any widget is pinned so
  // HomeWidgetConfigureActivity and in-app pinning can read widgets on first placement.
  return <AndroidHomeWidgetSubscriber />;
}

/**
 * Keeps agent-made Home Screen widgets synced with connected environments and drains
 * interactive checklist toggles, counter steps, and button actions back to the server.
 */
export function HomeWidgetSyncCoordinator() {
  if (Platform.OS !== "android") return null;
  return <AndroidHomeWidgetSyncCoordinator />;
}
