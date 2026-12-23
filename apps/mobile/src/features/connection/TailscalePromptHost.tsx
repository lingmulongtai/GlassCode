import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { part, plural, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "../../components/ui/GlassSurface";
import { useBarInset } from "../../components/ui/useBarInset";
import { environmentCatalog } from "../../connection/catalog";
import { emitNetworkChangedWakeup } from "../../connection/platform";
import { useFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import type { TailscalePromptMode } from "../../persistence/mobile-preferences";
import { useFileTransfers } from "../../state/file-transfers";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { useThreadUndoNotice } from "../home/thread-undo-notice";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  attemptTailscaleConnect,
  evaluateTailscaleRequirement,
  getTailscaleVpnStatus,
  openAndroidVpnSettings,
  openTailscaleApp,
  subscribeTailscaleVpnStatus,
  type TailscaleVpnStatus,
} from "./tailscaleVpn";

const ANDROID_FLOATING_DARK_TINT = "rgba(22, 26, 38, 0.62)";
const ANDROID_FLOATING_LIGHT_TINT = "rgba(248, 250, 255, 0.82)";
const ANDROID_FLOATING_DARK_FALLBACK = "rgba(18, 22, 34, 0.94)";
const ANDROID_FLOATING_LIGHT_FALLBACK = "rgba(255, 255, 255, 0.96)";
const ANDROID_FLOATING_DARK_RIM = "rgba(255, 255, 255, 0.22)";
const ANDROID_FLOATING_LIGHT_RIM = "rgba(0, 0, 0, 0.10)";
const TAILSCALE_BANNER_MAX_WIDTH = 400;
const TAILSCALE_PROMPT_DEBOUNCE_MS = 900;

function AndroidTailscalePromptHost(props: {
  readonly promptMode: Exclude<TailscalePromptMode, "off">;
}) {
  const { promptMode } = props;
  const gt = useGT();
  const barInset = useBarInset();
  const floatingChrome = useFloatingOverlayChrome();
  const topInset = Math.max(barInset, floatingChrome.topHeight);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const networkStatus = useAtomValue(environmentCatalog.networkStatusValueAtom);
  const workspaceEnvironments = useWorkspaceEnvironments();
  const fileTransfers = useFileTransfers();
  const threadUndoNotice = useThreadUndoNotice();

  const [vpnStatus, setVpnStatus] = useState<TailscaleVpnStatus | null>(null);
  const [foregroundSession, setForegroundSession] = useState(0);
  const [dismissedSession, setDismissedSession] = useState<number | null>(null);
  const [fallbackSession, setFallbackSession] = useState<number | null>(null);
  const [debouncedKey, setDebouncedKey] = useState<string | null>(null);
  const [manualConnecting, setManualConnecting] = useState(false);

  const wasBackgroundRef = useRef(AppState.currentState === "background");
  const foregroundSessionRef = useRef(0);
  const dismissedSessionRef = useRef<number | null>(null);
  const autoTriedSessionRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime so in-flight Tailscale connect callbacks skip state updates after unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to Android Tailscale VPN status and refreshes on foreground returns while prompt checks are enabled
  useEffect(() => {
    let active = true;

    const applyVpnStatus = (status: TailscaleVpnStatus | null) => {
      setVpnStatus(status);
      if (status?.tailscaleActive) {
        setDebouncedKey(null);
      }
    };

    const refreshStatus = () => {
      void getTailscaleVpnStatus().then((status) => {
        if (active) applyVpnStatus(status);
      });
    };

    refreshStatus();
    const unsubscribeVpn = subscribeTailscaleVpnStatus((status) => {
      if (active) applyVpnStatus(status);
    });
    const appStateSubscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background") {
        wasBackgroundRef.current = true;
        return;
      }
      if (nextState !== "active") return;
      if (wasBackgroundRef.current) {
        wasBackgroundRef.current = false;
        const nextSession = foregroundSessionRef.current + 1;
        foregroundSessionRef.current = nextSession;
        setForegroundSession(nextSession);
      }
      refreshStatus();
    });

    return () => {
      active = false;
      unsubscribeVpn();
      appStateSubscription.remove();
    };
  }, []);

  const runtimeStates = new Map(
    workspaceEnvironments.map((environment) => [environment.environmentId, environment] as const),
  );
  const requirement = catalog.isReady
    ? evaluateTailscaleRequirement({
        entries: [...catalog.entries.values()],
        runtimeStates,
        vpnStatus,
        networkStatus,
      })
    : {
        needsTailscale: false,
        affectedEnvironmentIds: [],
        affectedLabels: [],
        otherVpnActive: Boolean(vpnStatus?.otherVpnActive),
      };

  const debounceKey = requirement.needsTailscale ? String(foregroundSession) : null;
  if (debounceKey === null && debouncedKey !== null) {
    setDebouncedKey(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces showing the banner so fast LAN connections settle without flashing
  useEffect(() => {
    if (debounceKey === null) return;
    const timer = setTimeout(() => {
      setDebouncedKey(debounceKey);
    }, TAILSCALE_PROMPT_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [debounceKey]);

  const debouncedReady = debounceKey !== null && debouncedKey === debounceKey;

  const isDismissed = dismissedSession === foregroundSession;
  const shouldAutoConnect =
    promptMode === "auto" &&
    debouncedReady &&
    requirement.needsTailscale &&
    !requirement.otherVpnActive &&
    !isDismissed;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers one silent Tailscale connect attempt per foreground session in auto mode
  useEffect(() => {
    if (!shouldAutoConnect) return;
    if (autoTriedSessionRef.current === foregroundSession) return;
    autoTriedSessionRef.current = foregroundSession;

    const session = foregroundSession;
    void attemptTailscaleConnect().then((outcome) => {
      if (!mountedRef.current) return;
      if (outcome === "connected") {
        emitNetworkChangedWakeup();
        void getTailscaleVpnStatus().then((status) => {
          if (mountedRef.current) setVpnStatus(status);
        });
        return;
      }
      if (outcome === "needs-app") {
        setFallbackSession(session);
        return;
      }
      if (outcome === "other-vpn") {
        void getTailscaleVpnStatus().then((status) => {
          if (mountedRef.current) setVpnStatus(status);
        });
      }
    });
  }, [shouldAutoConnect, foregroundSession]);

  const isFallback = fallbackSession === foregroundSession;
  const isOtherVpn = requirement.otherVpnActive;
  const hasBlockingBanner = fileTransfers.length > 0 || threadUndoNotice !== null;
  const shouldShowBanner =
    debouncedReady &&
    requirement.needsTailscale &&
    !isDismissed &&
    !hasBlockingBanner &&
    (promptMode === "prompt" || isOtherVpn || isFallback);

  const bannerPhase = !shouldShowBanner
    ? "hidden"
    : isOtherVpn
      ? "other-vpn"
      : manualConnecting
        ? "connecting"
        : isFallback
          ? "fallback"
          : "prompt";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes Android live glass sampling when the floating Tailscale banner appears or changes phase
  useEffect(() => {
    if (bannerPhase !== "hidden") {
      pulseNativeGlassBackdrop(360);
    }
  }, [bannerPhase]);

  if (!shouldShowBanner) return null;

  const title = isOtherVpn
    ? gt`Another VPN is active`
    : manualConnecting
      ? gt`Turning on Tailscale…`
      : isFallback
        ? gt`Tap to open Tailscale`
        : gt`Tailscale is off`;

  const subtitle =
    requirement.affectedLabels.length === 1
      ? gt`Required to reach ${{ environment: requirement.affectedLabels[0]! }}`
      : gt`${plural(
          { count: requirement.affectedLabels.length },
          {
            one: part`Required to reach ${{ count: requirement.affectedLabels.length }} environment`,
            other: part`Required to reach ${{ count: requirement.affectedLabels.length }} environments`,
          },
        )}`;

  const handleDismissPress = () => {
    dismissedSessionRef.current = foregroundSession;
    setDismissedSession(foregroundSession);
  };

  const handleTurnOnPress = () => {
    if (manualConnecting) return;
    const session = foregroundSession;
    setManualConnecting(true);
    void attemptTailscaleConnect().then((outcome) => {
      if (!mountedRef.current) return;
      setManualConnecting(false);
      if (outcome === "connected") {
        emitNetworkChangedWakeup();
        void getTailscaleVpnStatus().then((status) => {
          if (mountedRef.current) setVpnStatus(status);
        });
        return;
      }
      if (outcome === "needs-app") {
        setFallbackSession(session);
        if (
          mountedRef.current &&
          session === foregroundSessionRef.current &&
          dismissedSessionRef.current !== session &&
          AppState.currentState === "active"
        ) {
          void openTailscaleApp();
        }
        return;
      }
      if (outcome === "other-vpn") {
        void getTailscaleVpnStatus().then((status) => {
          if (mountedRef.current) setVpnStatus(status);
        });
      }
    });
  };

  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      className="absolute inset-x-4 z-[94] items-center"
      style={{ top: topInset + 8 }}
    >
      <View
        className="w-full"
        style={{ maxWidth: TAILSCALE_BANNER_MAX_WIDTH }}
        pointerEvents="box-none"
      >
        <GlassSurface
          backdropChannel="content"
          forceNested={false}
          cornerRadius={22}
          blurRadius={18}
          refraction={0.22}
          tintColor={isDark ? ANDROID_FLOATING_DARK_TINT : ANDROID_FLOATING_LIGHT_TINT}
          fallbackColor={isDark ? ANDROID_FLOATING_DARK_FALLBACK : ANDROID_FLOATING_LIGHT_FALLBACK}
          rimColor={isDark ? ANDROID_FLOATING_DARK_RIM : ANDROID_FLOATING_LIGHT_RIM}
          shadeColor={isDark ? ANDROID_DARK_FLOATING_GLASS_SHADE : undefined}
          className="px-3.5 py-3"
        >
          <View className="gap-2.5">
            <View className="flex-row items-center gap-2.5">
              {manualConnecting ? (
                <AppActivityIndicator size="small" />
              ) : isOtherVpn ? (
                <SymbolView
                  name="exclamationmark.triangle"
                  size={20}
                  tintColorClassName="accent-warning-foreground"
                  type="monochrome"
                />
              ) : (
                <SymbolView
                  name="point.3.connected.trianglepath.dotted"
                  size={20}
                  tintColorClassName="accent-primary-text"
                  type="monochrome"
                />
              )}
              <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
                <Text
                  textRole="footnote"
                  numberOfLines={1}
                  className="font-t3-semibold text-foreground"
                >
                  {title}
                </Text>
                <Text textRole="caption" numberOfLines={1} className="text-foreground-secondary">
                  {subtitle}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Dismiss Tailscale prompt`}
                hitSlop={6}
                onPress={handleDismissPress}
                className="h-7 w-7 items-center justify-center rounded-full active:opacity-70"
              >
                <SymbolView
                  name="xmark"
                  size={14}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </Pressable>
            </View>

            <View className="flex-row flex-wrap items-center gap-2">
              {isOtherVpn || isFallback ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open Tailscale`}
                    onPress={() => void openTailscaleApp()}
                    className="min-h-[34px] items-center justify-center rounded-full bg-primary px-3.5 py-1.5 active:opacity-75"
                  >
                    <Text textRole="caption" className="font-t3-semibold text-primary-foreground">
                      {gt`Open Tailscale`}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`VPN settings`}
                    onPress={() => void openAndroidVpnSettings()}
                    className="min-h-[34px] items-center justify-center rounded-full border border-border-subtle bg-subtle px-3.5 py-1.5 active:opacity-75"
                  >
                    <Text textRole="caption" className="font-t3-semibold text-foreground">
                      {gt`VPN settings`}
                    </Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Turn on Tailscale`}
                  accessibilityState={{ disabled: manualConnecting, busy: manualConnecting }}
                  disabled={manualConnecting}
                  onPress={handleTurnOnPress}
                  className="min-h-[34px] items-center justify-center rounded-full bg-primary px-3.5 py-1.5 active:opacity-75"
                >
                  <Text textRole="caption" className="font-t3-semibold text-primary-foreground">
                    {manualConnecting ? gt`Turning on…` : gt`Turn on Tailscale`}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </GlassSurface>
      </View>
    </View>
  );
}

function AndroidTailscalePromptGate() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferencesResult)) return null;
  const promptMode: TailscalePromptMode = preferencesResult.value.tailscalePromptMode ?? "prompt";
  if (promptMode === "off") return null;
  return <AndroidTailscalePromptHost promptMode={promptMode} />;
}

export function TailscalePromptHost() {
  if (Platform.OS !== "android") return null;
  return <AndroidTailscalePromptGate />;
}
