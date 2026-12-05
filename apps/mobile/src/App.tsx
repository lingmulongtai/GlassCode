import { installPermissionUpdateNotice } from "./features/connection/permissionUpdateNotice";
import { installComposerAttachmentUploads } from "./state/composer-attachment-uploads";
import { installThreadOutboxDelivery } from "./state/threadOutboxDelivery";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import { requireNativeModule } from "expo";
import { useLocale } from "gt-react-native";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StatusBar, Text as RNText, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  CommonActions,
  NavigationContainerRefContext,
  createPathConfigForStaticNavigation,
  createStaticNavigation,
  getActionFromState,
  getStateFromPath,
  type NavigationAction,
  type NavigationState,
} from "@react-navigation/native";
import { pipe } from "effect/Function";
import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";

import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { ProjectChipIconRasterizer } from "./native/ProjectChipIconImages";
import { ThreadArrangementHost } from "./features/threads/ThreadArrangementSheet";
import * as Dialog from "./components/ui/Dialog";
import { CloudAuthProvider } from "./features/cloud/CloudAuthProvider";
import { prepareNativeShowcaseCapture } from "./features/showcase/nativeShowcaseScene";
import { installShowcaseCapture } from "./features/showcase/ShowcaseCaptureCoordinator";
import {
  presentPendingIncomingShare,
  pruneIncomingShareImports,
  startIncomingShareInbox,
} from "./features/sharing/IncomingShareProvider";
import {
  installAgentNotificationNavigation,
  setAgentNotificationPathname,
} from "./features/agent-awareness/notificationNavigation";
import {
  installAppShortcuts,
  republishAppShortcuts,
  recordAppShortcutNavigationState,
} from "./features/shortcuts/appShortcutsRuntime";
import {
  AppearancePreferencesProvider,
  installAppearanceRuntime,
  useAppearancePreferences,
} from "./features/settings/appearance/AppearancePreferencesProvider";
import {
  forwardAsciiAnimalsTap,
  isAsciiAnimalsOccludingRoute,
  setAsciiAnimalsRouteOccluded,
} from "./features/liquid-glass/AsciiAnimalsBackdrop";
import { GlassWallpaperBackdrop } from "./features/liquid-glass/GlassWallpaperBackdrop";
import { LiquidGlassProvider } from "./features/liquid-glass/LiquidGlassProvider";
import { RootStack, rootPathnameFromState, workspaceLocationFromState } from "./Stack";
import { I18nProvider } from "./i18n/I18nProvider";
import { DEFAULT_LOCALE } from "./i18n/locales";
import { appAtomRegistry } from "./state/atom-registry";
import { subscribeComposerDraftModelReconciliation } from "./state/use-composer-drafts";
import { environmentThreadShells, threadEnvironment } from "./state/threads";
import { environmentShell, shellCachesReadAtom } from "./state/shell";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import { shouldHandleAppLink, restoreDraftLinkState } from "./lib/appLinking";
import { hasCloudPublicConfig } from "./features/cloud/publicConfig";
import { takeScheduledTaskNewLink } from "./features/settings/scheduled-task-editor-state";
import {
  pairingFormLinkAction,
  startDevAutoConnect,
  withoutPairingTarget,
} from "./features/connection/devAutoConnect";
import {
  resolvePendingNewTaskPromptLink,
  takeNewTaskPromptLink,
} from "./features/prompt-links/newTaskPromptLink";
import {
  resolvePendingThreadPromptLink,
  takeThreadPromptLink,
} from "./features/prompt-links/threadPromptLink";
import {
  disposeOnFoundationReplace,
  type FoundationHotModule,
} from "./lib/foundation-fast-refresh";
import { runAfterInteractions, type ScheduledIdleTask } from "./lib/afterInteractions";
import { useMobileNavigationTheme } from "./lib/useMobileNavigationTheme";
import { installMinuteTickAppStatePause } from "./lib/clock";
import { installUiRuntimeMemoryWarningGc } from "./lib/useUiRuntimeMemoryWarningGc";
import { SubscriptionUsageCoordinator } from "./widgets/SubscriptionUsageCoordinator";
import { ConnectDeviceApprovalCoordinator } from "./features/connection/ConnectDeviceApprovalCoordinator";
import { installSubscriptionUsageRefresh } from "./widgets/useSubscriptionUsage";
import { installLocalThreadNotifications } from "./features/agent-awareness/localThreadNotifications";
import { installUsageNotifications } from "./features/agent-awareness/usageNotifications";
import { GlobalVoiceInputControl } from "./features/voice-input/GlobalVoiceInputControl";
import {
  launchSplashHomeRowsPending,
  markLaunchSplashHidden,
  settleLaunchSplashHomeRows,
  splashCanHide,
  useLaunchSplashHomeRowsPending,
} from "./features/home/home-launch-splash";
import {
  restoreSettingsLinkState,
  settingsLinkAction,
} from "./features/settings/settings-navigation";
import {
  hydrateWorkspaceSelections,
  launchWorkspaceURL,
  recordWorkspaceSelections,
  settingsLinkPage,
} from "./features/layout/workspace/workspace-selection-store";
import { workspaceDetailLinkAction } from "./features/layout/workspace/workspace-detail-selection";
import { NativeLayoutMetricsProvider } from "./native/native-layout-metrics";
import {
  attachRootNavigation,
  flushRootNavigationQueue,
  linkToRootPath,
  rootNavigationContainerFallback,
  rootNavigationRef,
} from "./lib/rootNavigation";
import { pruneNewTaskFlowStates } from "./features/threads/new-task-flow-state";
import { pruneNewTaskBranchCheckouts } from "./features/threads/NewTaskDraftRouteScreen";
import { installAppUpdateChecks } from "./features/updates/app-updates";
import { installGlassCodeAutoUpdater } from "./features/updates/glasscode-auto-updater";
import { perfProbe } from "./features/development/perf-probe-hooks";

import "../global.css";

if (process.env.EXPO_PUBLIC_SHOWCASE === "1") {
  prepareNativeShowcaseCapture();
}

void SplashScreen.preventAutoHideAsync().catch(() => {});
void hydrateWorkspaceSelections();

const linkingConfig = {
  initialRouteName: "Home",
  screens: createPathConfigForStaticNavigation(RootStack, { initialRouteName: "Home" }) ?? {},
} as const;

function getAppStateFromPath(path: string, options: Parameters<typeof getStateFromPath>[1]) {
  return pipe(
    getStateFromPath(path, options),
    (state) => restoreDraftLinkState(state, path),
    (state) => restoreSettingsLinkState(state, settingsLinkPage()),
    takeThreadPromptLink,
    takeNewTaskPromptLink,
    withoutPairingTarget,
    startDevAutoConnect,
    takeScheduledTaskNewLink,
  );
}

const appLinking = {
  prefixes: [
    Linking.createURL("/"),
    "glasscode://",
    "glasscode-dev://",
    "glasscode-preview://",
    "t3code://",
    "t3code-dev://",
    "t3code-preview://",
    DEFAULT_HOSTED_APP_URL,
  ],
  config: { initialRouteName: "Home" },
  filter: (url: string) => shouldHandleAppLink(url, hasCloudPublicConfig()),
  getInitialURL: async () => (await Linking.getInitialURL()) ?? (await launchWorkspaceURL()),
  getActionFromState: (
    state: Parameters<typeof getActionFromState>[0],
    options: Parameters<typeof getActionFromState>[1],
  ): ReturnType<typeof getActionFromState> => {
    const current = rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined;
    return (
      // Our router handles the selection; React Navigation's type only lists its own actions.
      (workspaceDetailLinkAction(state) as ReturnType<typeof getActionFromState>) ??
      pairingFormLinkAction(state, current) ??
      settingsLinkAction(state, current) ??
      getActionFromState(state, options)
    );
  },
  getStateFromPath: getAppStateFromPath,
};

function appLinkAction(href: string): NavigationAction {
  const state = getAppStateFromPath(href, linkingConfig);
  if (!state) throw new Error(`Failed to parse the href to a navigation state (${href}).`);
  return appLinking.getActionFromState(state, linkingConfig) ?? CommonActions.reset(state);
}

function linkToAppPath(href: string): void {
  linkToRootPath(href, appLinkAction);
}

const Navigation = createStaticNavigation(RootStack);

function handleNavigationStateChange(state: NavigationState | undefined): void {
  recordWorkspaceSelections(state);
  presentPendingIncomingShare();
  resolvePendingNewTaskPromptLink(state);
  resolvePendingThreadPromptLink(state);
  if (!state) {
    setAsciiAnimalsRouteOccluded(false);
    return;
  }
  const activeRouteName = state.routes[state.index]?.name;
  setAsciiAnimalsRouteOccluded(isAsciiAnimalsOccludingRoute(activeRouteName));
  // A launch that opens another route has no Home rows for the splash to wait for.
  if (activeRouteName !== "Home") settleLaunchSplashHomeRows();
  setAgentNotificationPathname(workspaceLocationFromState(state).pathname);
  recordAppShortcutNavigationState(state);
  pruneNewTaskFlowStates(state);
  pruneNewTaskBranchCheckouts(state);
  pruneIncomingShareImports(state);
}

function handleNavigationReady(): void {
  handleNavigationStateChange(rootNavigationRef.getRootState());
  flushRootNavigationQueue();
}

declare const module: { readonly hot?: FoundationHotModule } | undefined;

let deferredServicesStarted = false;
let appServicesDisposed = false;
let deferredServicesHandle: ScheduledIdleTask | null = null;
const deferredServiceDisposers: Array<() => void> = [];

function scheduleDeferredAppServices(): void {
  if (deferredServicesStarted || appServicesDisposed) return;
  deferredServicesStarted = true;
  deferredServicesHandle = runAfterInteractions(() => {
    deferredServicesHandle = null;
    if (appServicesDisposed) return;
    deferredServiceDisposers.push(
      installSubscriptionUsageRefresh(),
      installUsageNotifications(),
      installAppShortcuts(linkToAppPath),
      installAppUpdateChecks(),
    );
  });
}

const appServiceDisposers = [
  installUiRuntimeMemoryWarningGc(),
  installMinuteTickAppStatePause(),
  subscribeComposerDraftModelReconciliation({
    registry: appAtomRegistry,
    threadShellAtom: environmentThreadShells.threadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    shellStateAtom: environmentShell.stateAtom,
    pendingThreadIdsAtom: threadEnvironment.pendingThreadIdsAtom,
  }),
  installAppearanceRuntime(),
  installPermissionUpdateNotice(),
  installThreadOutboxDelivery(),
  installComposerAttachmentUploads(),
  startIncomingShareInbox(),
  installAgentNotificationNavigation(linkToAppPath),
  installLocalThreadNotifications(),
  installGlassCodeAutoUpdater(),
  installShowcaseCapture(rootPathnameFromState),
  () => {
    appServicesDisposed = true;
    deferredServicesHandle?.cancel();
    deferredServicesHandle = null;
    for (const dispose of deferredServiceDisposers.splice(0)) dispose();
  },
];
disposeOnFoundationReplace(typeof module === "undefined" ? undefined : module.hot, () => {
  for (const dispose of appServiceDisposers) dispose();
});

// Cached shells are local reads that end in a fraction of this time; the limit keeps a failed
// read, or a list that does not lay out, from holding the splash screen.
const SPLASH_WAIT_MS = 1_500;
// Absolute upper bound so a delayed preference load can never hold the native splash screen forever.
const SPLASH_FAILSAFE_MS = 3_500;

const LAUNCH_ERROR_TITLE = "GlassCode startup error";
const LAUNCH_ERROR_RETRY = "Try again";

class LaunchErrorBoundary extends Component<
  { readonly children: ReactNode },
  { readonly error: Error | null }
> {
  override state: { readonly error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch() {
    settleLaunchSplashHomeRows();
    void SplashScreen.hide();
  }

  override render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error.message || String(this.state.error);
    const appVersion = Constants.expoConfig?.version;
    const heading = appVersion ? `${LAUNCH_ERROR_TITLE} (v${appVersion})` : LAUNCH_ERROR_TITLE;
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: "#0B1020",
          justifyContent: "center",
          padding: 24,
          gap: 12,
        }}
      >
        <RNText style={{ color: "#FFFFFF", fontSize: 18, fontWeight: "700" }}>{heading}</RNText>
        <RNText selectable style={{ color: "#CBD5E1", fontSize: 13 }}>
          {message}
        </RNText>
        <Pressable
          accessibilityRole="button"
          onPress={() => this.setState({ error: null })}
          style={{
            alignSelf: "flex-start",
            marginTop: 8,
            borderRadius: 999,
            backgroundColor: "#2563EB",
            paddingHorizontal: 18,
            paddingVertical: 10,
          }}
        >
          <RNText style={{ color: "#FFFFFF", fontSize: 14, fontWeight: "600" }}>
            {LAUNCH_ERROR_RETRY}
          </RNText>
        </Pressable>
      </View>
    );
  }
}

function SplashScreenCoordinator() {
  const { isReady } = useAppearancePreferences();
  const shellCachesRead = useAtomValue(shellCachesReadAtom);
  const homeRowsPending = useLaunchSplashHomeRowsPending();
  const [waitEnded, setWaitEnded] = useState(false);
  const [failsafeEnded, setFailsafeEnded] = useState(false);
  const hidden = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the limit on how long the native splash screen waits for cached shells and their rows
  useEffect(() => {
    const timer = setTimeout(() => setWaitEnded(true), SPLASH_WAIT_MS);
    const failsafe = setTimeout(() => setFailsafeEnded(true), SPLASH_FAILSAFE_MS);
    return () => {
      clearTimeout(timer);
      clearTimeout(failsafe);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the native splash screen once preferences have loaded and the cached rows are laid out
  useEffect(() => {
    const canHide =
      failsafeEnded ||
      splashCanHide({
        preferencesReady: isReady,
        shellCachesRead,
        // Home holds the splash in a layout effect of the commit that gives it rows. That can be
        // this commit, after this render read the store.
        homeRowsPending: homeRowsPending || launchSplashHomeRowsPending(),
        waitEnded,
      });
    if (!canHide || hidden.current) return;
    hidden.current = true;
    settleLaunchSplashHomeRows();
    markLaunchSplashHidden();
    void SplashScreen.hide();
    scheduleDeferredAppServices();
  }, [isReady, shellCachesRead, homeRowsPending, waitEnded, failsafeEnded]);

  return null;
}

function QuickActionsLanguage() {
  const locale = useLocale();
  // Shortcuts published before the catalog loaded are English.
  const publishedLocale = useRef(DEFAULT_LOCALE);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the launcher keeps quick action titles from the last publish, so a language switch republishes them
  useEffect(() => {
    if (Platform.OS !== "android" || publishedLocale.current === locale) return;
    publishedLocale.current = locale;
    republishAppShortcuts();
  }, [locale]);
  return null;
}

export default function App() {
  return (
    <LaunchErrorBoundary>
      <RegistryContext.Provider value={appAtomRegistry}>
        <CloudAuthProvider>
          <AppearancePreferencesProvider>
            <LiquidGlassProvider>
              <I18nProvider>
                <AppContent />
              </I18nProvider>
            </LiquidGlassProvider>
          </AppearancePreferencesProvider>
        </CloudAuthProvider>
      </RegistryContext.Provider>
    </LaunchErrorBoundary>
  );
}

function AppContent() {
  const { asciiAnimalsEnabled, themeAppearance } = useAppearancePreferences();
  const navigationTheme = useMobileNavigationTheme();
  const asciiTapStartRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly t: number;
  } | null>(null);
  const lastAsciiTapMsRef = useRef(0);
  const captureTouches = Boolean(asciiAnimalsEnabled || perfProbe);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- matches the Android navigation bar to the app theme, as StatusBar does for the status bar
  useEffect(() => {
    if (Platform.OS !== "android") return;
    void requireNativeModule<{ setNavigationBarStyle(light: boolean): Promise<void> }>(
      "T3NativeControls",
    ).setNavigationBarStyle(themeAppearance === "light");
  }, [themeAppearance]);

  const touchCaptureProps = captureTouches
    ? {
        onTouchStartCapture: (event: {
          readonly nativeEvent: { readonly pageX: number; readonly pageY: number };
        }) => {
          perfProbe?.touchStart();
          if (!asciiAnimalsEnabled) return;
          const touch = event.nativeEvent;
          asciiTapStartRef.current = { x: touch.pageX, y: touch.pageY, t: Date.now() };
        },
        onTouchEndCapture: (event: {
          readonly nativeEvent: { readonly pageX: number; readonly pageY: number };
        }) => {
          perfProbe?.touchEnd();
          if (!asciiAnimalsEnabled) return;
          const start = asciiTapStartRef.current;
          asciiTapStartRef.current = null;
          if (!start) return;
          const touch = event.nativeEvent;
          const dx = touch.pageX - start.x;
          const dy = touch.pageY - start.y;
          const now = Date.now();
          if (
            Math.hypot(dx, dy) <= 12 &&
            now - start.t <= 450 &&
            now - lastAsciiTapMsRef.current >= 60
          ) {
            lastAsciiTapMsRef.current = now;
            forwardAsciiAnimalsTap(touch.pageX, touch.pageY);
          }
        },
        onTouchCancelCapture: () => {
          asciiTapStartRef.current = null;
          perfProbe?.touchEnd();
        },
      }
    : undefined;

  return (
    <NavigationContainerRefContext value={rootNavigationContainerFallback}>
      <SplashScreenCoordinator />
      <QuickActionsLanguage />
      <SubscriptionUsageCoordinator />
      <ConnectDeviceApprovalCoordinator />
      <GestureHandlerRootView className="flex-1" {...touchCaptureProps}>
        <KeyboardProvider statusBarTranslucent>
          <SafeAreaProvider>
            <GlassWallpaperBackdrop />
            <StatusBar
              barStyle={
                Platform.OS === "android"
                  ? "light-content"
                  : themeAppearance === "dark"
                    ? "light-content"
                    : "dark-content"
              }
            />
            {/* native-stack needs the theme's dark flag to select dark native headers. */}
            <GlobalVoiceInputControl>
              <NativeLayoutMetricsProvider>
                <Navigation
                  ref={attachRootNavigation}
                  linking={appLinking}
                  onReady={handleNavigationReady}
                  theme={navigationTheme}
                  onStateChange={handleNavigationStateChange}
                />
                <ThreadArrangementHost />
                <ProjectChipIconRasterizer />
              </NativeLayoutMetricsProvider>
            </GlobalVoiceInputControl>
            <OverlayPortalHost />
            <Dialog.Host />
          </SafeAreaProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </NavigationContainerRefContext>
  );
}
