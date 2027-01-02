import { installPermissionUpdateNotice } from "./features/connection/permissionUpdateNotice";
import { installMobileHostRuntime } from "./features/mobile-host/mobileHostController";
import { installTamaCompanionRuntime } from "./features/tama-companion/tamaCompanionController";
import { installComposerAttachmentUploads } from "./state/composer-attachment-uploads";
import { installThreadOutboxDelivery } from "./state/threadOutboxDelivery";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import { requireNativeModule } from "expo";
import { useLocale } from "gt-react-native";
import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Platform, Pressable, StatusBar, Text as RNText, View } from "react-native";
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
import * as Function from "effect/Function";
import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";

import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { ProjectChipIconRasterizer } from "./native/ProjectChipIconImages";
import { ThreadArrangementHost } from "./features/threads/ThreadArrangementSheet";
import * as Dialog from "./components/ui/Dialog";
import { useAuth } from "@clerk/expo";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { subscribeMovedThreadDrafts } from "@t3tools/client-runtime/state/peerLinks";
import { environmentCatalog } from "./connection/catalog";
import { AccountSheetHost } from "./features/layout/account-presentation";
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
  useAsciiAnimalsOccluded,
} from "./features/liquid-glass/AsciiAnimalsBackdrop";
import { useAsciiAnimalsSettings } from "./features/liquid-glass/useAsciiAnimalsSettings";
import { GlassWallpaperBackdrop } from "./features/liquid-glass/GlassWallpaperBackdrop";
import { LiquidGlassProvider } from "./features/liquid-glass/LiquidGlassProvider";
import { installAgentThreadRowLayout } from "./features/threads/agentThreadRowLayout";
import { RootStack, rootPathnameFromState, workspaceLocationFromState } from "./Stack";
import { I18nProvider } from "./i18n/I18nProvider";
import { appAtomRegistry } from "./state/atom-registry";
import {
  moveComposerDraftContent,
  subscribeComposerDraftModelReconciliation,
  unsentComposerDraftKeysAtom,
} from "./state/use-composer-drafts";
import {
  environmentThreadShells,
  foregroundReturnsAtom,
  installIdleThreadPages,
  threadEnvironment,
} from "./state/threads";
import { environmentShell, shellCachesReadAtom } from "./state/shell";
import { LaunchRevealOverlay } from "./components/ui/LaunchRevealOverlay";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import { useControlTheme } from "./components/ui/useControlTheme";
import { preloadWelcomeArt } from "./components/ui/WelcomeIntro";
import {
  consumeInitialAppURL,
  restoreDraftLinkState,
  shouldHandleAppLink,
  takeCachedAndroidNotificationPath,
} from "./lib/appLinking";
import { consumeAndroidLaunchIntent } from "./native/androidLaunchIntent";
import { hasCloudPublicConfig } from "./features/cloud/publicConfig";
import { WelcomeAfterSignOut } from "./features/connection/WelcomeRouteScreen";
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
import {
  holdLaunchSplashForWelcome,
  launchSplashWelcomeHeld,
  markLaunchSplashHidden as markWelcomeLaunchSplashHidden,
  useLaunchSplashWelcomeHeld,
} from "./lib/launch-splash";
import { useMobileNavigationTheme } from "./lib/useMobileNavigationTheme";
import { installMinuteTickAppStatePause } from "./lib/clock";
import { installUiRuntimeMemoryWarningGc } from "./lib/useUiRuntimeMemoryWarningGc";
import { SubscriptionUsageCoordinator } from "./widgets/SubscriptionUsageCoordinator";
import { HomeWidgetSyncCoordinator } from "./widgets/HomeWidgetSyncCoordinator";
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
  markWorkspaceThreadReopened,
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
  whenRootNavigationReady,
} from "./lib/rootNavigation";
import { pruneNewTaskFlowStates } from "./features/threads/new-task-flow-state";
import { pruneNewTaskBranchCheckouts } from "./features/threads/NewTaskDraftRouteScreen";
import { installAppUpdateChecks } from "./features/updates/app-updates";
import { installGlassCodeAutoUpdater } from "./features/updates/glasscode-auto-updater";
import { GlassCodeUpdateSheetHost } from "./features/updates/GlassCodeUpdateSheetHost";
import { TamaFirmwareUpdateSheetHost } from "./features/tama-companion/TamaFirmwareUpdateSheetHost";
import { GlobalFileTransferBannerHost } from "./components/GlobalFileTransferBannerHost";
import { TailscalePromptHost } from "./features/connection/TailscalePromptHost";
import { installStoreUpdateChecks } from "./features/app-store/storeUpdate";
import { enableIdleFrames } from "./lib/idleFrames";
import { markLaunchSettled } from "./lib/launchSettled";
import { perfProbe } from "./features/development/perf-probe-hooks";

import "../global.css";

if (process.env.EXPO_PUBLIC_SHOWCASE === "1") {
  prepareNativeShowcaseCapture();
}

void hydrateWorkspaceSelections();

const linkingConfig = {
  initialRouteName: "Home",
  screens: createPathConfigForStaticNavigation(RootStack, { initialRouteName: "Home" }) ?? {},
} as const;

function getAppStateFromPath(path: string, options: Parameters<typeof getStateFromPath>[1]) {
  return Function.pipe(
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
  ...(Platform.OS === "android" && {
    subscribe(listener: (url: string) => void) {
      const subscription = Linking.addEventListener("url", ({ url }) => {
        if (rootNavigationRef.isReady()) takeCachedAndroidNotificationPath(Linking, url);
        listener(url);
      });
      return () => subscription.remove();
    },
  }),
  getInitialURL: async () =>
    (await consumeInitialAppURL({
      getInitialURL: () => Linking.getInitialURL(),
      clearInitialURL: () => Linking.clearInitialURL(),
      consumeNativeLaunchIntent: () => consumeAndroidLaunchIntent("url"),
      cloudConfigured: hasCloudPublicConfig(),
      isAndroid: Platform.OS === "android",
    })) ?? (await launchWorkspaceURL()),
  getActionFromState: (
    state: Parameters<typeof getActionFromState>[0],
    options: Parameters<typeof getActionFromState>[1],
  ): ReturnType<typeof getActionFromState> => {
    const current = rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined;
    const selection = workspaceDetailLinkAction(state);
    // A link to a chat is a choice of that chat, also when the app had reopened that same chat.
    if (selection?.payload.detail.name === "Thread") markWorkspaceThreadReopened(undefined);
    return (
      // Our router handles the selection; React Navigation's type only lists its own actions.
      (selection as ReturnType<typeof getActionFromState>) ??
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
  if (Platform.OS === "android") {
    // Expo caches a tap even when the URL event arrives before navigation mounts.
    const path = takeCachedAndroidNotificationPath(Linking);
    if (path) linkToAppPath(path);
  }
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
      installStoreUpdateChecks(),
    );
  });
}

/** Counts returns from the background, not Control Center or the app switcher. */
function installForegroundReturns(): () => void {
  let backgrounded = AppState.currentState === "background";
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "background") backgrounded = true;
    if (state !== "active" || !backgrounded) return;
    backgrounded = false;
    appAtomRegistry.update(foregroundReturnsAtom, (count) => count + 1);
  });
  return () => subscription.remove();
}
const appServiceDisposers = [
  installUiRuntimeMemoryWarningGc(),
  installMinuteTickAppStatePause(),
  installForegroundReturns(),
  subscribeComposerDraftModelReconciliation({
    registry: appAtomRegistry,
    threadShellAtom: environmentThreadShells.threadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    shellStateAtom: environmentShell.stateAtom,
    pendingThreadIdsAtom: threadEnvironment.pendingThreadIdsAtom,
  }),
  subscribeMovedThreadDrafts({
    registry: appAtomRegistry,
    draftKeysAtom: unsentComposerDraftKeysAtom,
    threadShellAtom: environmentThreadShells.quietThreadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    catalogValueAtom: environmentCatalog.catalogValueAtom,
    move: (from, to) => moveComposerDraftContent(scopedThreadKey(from), scopedThreadKey(to)),
  }),
  installAppearanceRuntime(),
  (() => {
    try {
      return installMobileHostRuntime();
    } catch (error) {
      console.error("[MobileHost] Startup install failed:", error);
      return () => {};
    }
  })(),
  (() => {
    try {
      return installTamaCompanionRuntime();
    } catch (error) {
      console.error("[TamaCompanion] Startup install failed:", error);
      return () => {};
    }
  })(),
  installAgentThreadRowLayout(),
  installPermissionUpdateNotice(),
  installThreadOutboxDelivery(),
  installIdleThreadPages(),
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
// Bundled images decode in a few frames; Welcome must open before the splash hold ends.
const WELCOME_PRELOAD_MS = 1_500;

const LAUNCH_ERROR_TITLE = "trine startup error";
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
    markLaunchSplashHidden();
    markWelcomeLaunchSplashHidden();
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

function ConnectLaunch() {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const empty = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) =>
    catalog.isReady ? catalog.entries.size === 0 : undefined,
  );
  const pending = !isSignedIn && (empty === undefined || (empty && !isLoaded));
  const decided = useRef(false);
  const { colorScheme } = useControlTheme();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Choose the first route once, even when account restoration outlasts the native splash.
  useLayoutEffect(() => {
    if (decided.current || pending) return;
    decided.current = true;
    if (!empty || isSignedIn) return;
    whenRootNavigationReady(() => {
      // A notification or link already chose its own destination.
      const routes = rootNavigationRef.getRootState()?.routes;
      if (routes?.length !== 1 || routes[0]?.name !== "Home") return;
      holdLaunchSplashForWelcome();
      // Welcome opens over the splash, so its first frame must already hold the decoded artwork.
      void Promise.race([
        preloadWelcomeArt(colorScheme).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, WELCOME_PRELOAD_MS)),
      ]).then(() => {
        const current = rootNavigationRef.getRootState()?.routes;
        if (current?.length === 1 && current[0]?.name === "Home") {
          rootNavigationRef.navigate("Welcome");
        }
      });
    });
  }, [colorScheme, pending, empty, isSignedIn]);

  return <SplashScreenCoordinator welcomePending={pending} />;
}

function SplashScreenCoordinator({
  welcomePending = false,
}: {
  readonly welcomePending?: boolean;
}) {
  const { isReady } = useAppearancePreferences();
  const shellCachesRead = useAtomValue(shellCachesReadAtom);
  const homeRowsPending = useLaunchSplashHomeRowsPending();
  const [waitEnded, setWaitEnded] = useState(false);
  const [failsafeEnded, setFailsafeEnded] = useState(false);
  const welcomeHeld = useLaunchSplashWelcomeHeld();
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
    if (!canHide || hidden.current || (!failsafeEnded && welcomePending && !waitEnded)) return;
    // Launch chose Welcome in a layout effect of this commit; wait for it to draw frame 0.
    if (!failsafeEnded && (welcomeHeld || launchSplashWelcomeHeld())) return;
    hidden.current = true;
    settleLaunchSplashHomeRows();
    markLaunchSplashHidden();
    markWelcomeLaunchSplashHidden();
    void SplashScreen.hide();
    scheduleDeferredAppServices();
    // hide() lets Android draw. Give the first frame a chance to paint before other startup work.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        markLaunchSettled();
        enableIdleFrames();
      }),
    );
  }, [
    isReady,
    shellCachesRead,
    homeRowsPending,
    waitEnded,
    failsafeEnded,
    welcomeHeld,
    welcomePending,
  ]);

  return null;
}

function QuickActionsLanguage() {
  const locale = useLocale();
  const publishedLocale = useRef<string | undefined>(undefined);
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
  const ascii = useAsciiAnimalsSettings();
  const asciiOccluded = useAsciiAnimalsOccluded();
  const navigationTheme = useMobileNavigationTheme();
  const asciiTapStartRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly t: number;
  } | null>(null);
  const lastAsciiTapMsRef = useRef(0);
  const asciiTapActive =
    ascii.isReady && ascii.settings.enabled && ascii.settings.tapInteraction && !asciiOccluded;
  const captureTouches = Boolean(asciiTapActive || perfProbe);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- matches the Android navigation bar to the dark app theme, as StatusBar does for the status bar
  useEffect(() => {
    if (Platform.OS !== "android") return;
    void requireNativeModule<{ setNavigationBarStyle(light: boolean): Promise<void> }>(
      "T3NativeControls",
    ).setNavigationBarStyle(false);
  }, []);

  const touchCaptureProps = captureTouches
    ? {
        onTouchStartCapture: (event: {
          readonly nativeEvent: { readonly pageX: number; readonly pageY: number };
        }) => {
          perfProbe?.touchStart();
          if (!asciiTapActive) return;
          const touch = event.nativeEvent;
          asciiTapStartRef.current = { x: touch.pageX, y: touch.pageY, t: Date.now() };
        },
        onTouchEndCapture: (event: {
          readonly nativeEvent: { readonly pageX: number; readonly pageY: number };
        }) => {
          perfProbe?.touchEnd();
          if (!asciiTapActive) return;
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
      {hasCloudPublicConfig() ? <ConnectLaunch /> : <SplashScreenCoordinator />}
      <QuickActionsLanguage />
      <SubscriptionUsageCoordinator />
      <HomeWidgetSyncCoordinator />
      <ConnectDeviceApprovalCoordinator />
      <GestureHandlerRootView className="flex-1" {...touchCaptureProps}>
        <KeyboardProvider statusBarTranslucent>
          <SafeAreaProvider>
            <GlassWallpaperBackdrop />
            <StatusBar barStyle="light-content" />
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
                <AccountSheetHost />
                <ProjectChipIconRasterizer />
              </NativeLayoutMetricsProvider>
            </GlobalVoiceInputControl>
            <OverlayPortalHost />
            <GlobalFileTransferBannerHost />
            <TailscalePromptHost />
            <GlassCodeUpdateSheetHost />
            <TamaFirmwareUpdateSheetHost />
            <Dialog.Host />
            {hasCloudPublicConfig() ? <WelcomeAfterSignOut /> : null}
            <LaunchRevealOverlay />
          </SafeAreaProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </NavigationContainerRefContext>
  );
}
