import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { emitNetworkChangedWakeup } from "../../connection/platform";
import type { TailscalePromptMode } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsSection } from "../settings/components/SettingsSection";
import {
  attemptTailscaleConnect,
  getTailscaleVpnStatus,
  openAndroidVpnSettings,
  openTailscaleApp,
  subscribeTailscaleVpnStatus,
  type TailscaleVpnStatus,
} from "./tailscaleVpn";

const TAILSCALE_PROMPT_OPTIONS: ReadonlyArray<{
  readonly value: TailscalePromptMode;
  readonly label: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    value: "prompt",
    label: msg`Ask when Tailscale is off`,
    description: msg`Show a quick banner when Tailscale environments cannot connect.`,
  },
  {
    value: "auto",
    label: msg`Try connecting automatically`,
    description: msg`Attempt to turn Tailscale on when opening ${{ product: "trine" }}, and show a banner if manual approval is needed.`,
  },
  {
    value: "off",
    label: msg({ context: "tailscale prompt mode" })`Off`,
    description: msg`Do not check Tailscale status or show prompts.`,
  },
];

function AndroidTailscalePromptSettings() {
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const selectedMode: TailscalePromptMode = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.tailscalePromptMode ?? "prompt")
    : "prompt";

  const [vpnStatus, setVpnStatus] = useState<TailscaleVpnStatus | null>(null);
  const [connecting, setConnecting] = useState(false);
  const mountedRef = useRef(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to live Android Tailscale VPN status while the settings section is mounted
  useEffect(() => {
    mountedRef.current = true;
    let active = true;

    const refresh = () => {
      void getTailscaleVpnStatus().then((status) => {
        if (active) setVpnStatus(status);
      });
    };

    refresh();
    const unsubscribeVpn = subscribeTailscaleVpnStatus((status) => {
      if (active) setVpnStatus(status);
    });
    const appStateSubscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") refresh();
    });

    return () => {
      mountedRef.current = false;
      active = false;
      unsubscribeVpn();
      appStateSubscription.remove();
    };
  }, []);

  const statusLabel =
    vpnStatus === null
      ? gt`Checking…`
      : !vpnStatus.installed
        ? gt`Not installed`
        : vpnStatus.tailscaleActive
          ? gt`Connected`
          : vpnStatus.otherVpnActive
            ? gt`Another VPN active`
            : gt`Off`;

  const handleTurnOnPress = () => {
    if (connecting) return;
    setConnecting(true);
    void attemptTailscaleConnect().then((outcome) => {
      if (!mountedRef.current) return;
      setConnecting(false);
      if (outcome === "connected") {
        emitNetworkChangedWakeup();
        void getTailscaleVpnStatus().then((status) => {
          if (mountedRef.current) setVpnStatus(status);
        });
        return;
      }
      if (outcome === "needs-app") {
        if (mountedRef.current && AppState.currentState === "active") {
          void openTailscaleApp();
        }
        return;
      }
      void getTailscaleVpnStatus().then((status) => {
        if (mountedRef.current) setVpnStatus(status);
      });
    });
  };

  return (
    <View className="mt-5 gap-3">
      <SettingsSection title={gt`Tailscale VPN`}>
        <View className="min-h-14 gap-2.5 px-4 py-3">
          <View className="flex-row items-center gap-3">
            <View className="size-6 items-center justify-center">
              {connecting ? (
                <AppActivityIndicator size="small" />
              ) : vpnStatus?.tailscaleActive ? (
                <SymbolView
                  name="checkmark.circle.fill"
                  size={20}
                  tintColor={isDark ? "#34d399" : "#16a34a"}
                  type="monochrome"
                />
              ) : vpnStatus?.otherVpnActive ? (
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
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              )}
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text textRole="body" className="text-foreground">
                {gt`Status`}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {statusLabel}
              </Text>
            </View>
            {vpnStatus !== null && !vpnStatus.installed ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Install Tailscale`}
                onPress={() => void openTailscaleApp()}
                className="min-h-[34px] items-center justify-center rounded-full border border-border-subtle bg-subtle px-3.5 py-1.5 active:opacity-75"
              >
                <Text textRole="caption" className="font-t3-semibold text-foreground">
                  {gt`Install Tailscale`}
                </Text>
              </Pressable>
            ) : vpnStatus !== null && !vpnStatus.tailscaleActive && !vpnStatus.otherVpnActive ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Turn on`}
                accessibilityState={{ disabled: connecting, busy: connecting }}
                disabled={connecting}
                onPress={handleTurnOnPress}
                className="min-h-[34px] items-center justify-center rounded-full bg-primary px-3.5 py-1.5 active:opacity-75"
              >
                <Text textRole="caption" className="font-t3-semibold text-primary-foreground">
                  {connecting ? gt`Turning on…` : gt`Turn on`}
                </Text>
              </Pressable>
            ) : null}
          </View>
          {vpnStatus !== null && !vpnStatus.tailscaleActive && vpnStatus.otherVpnActive ? (
            <View className="flex-row flex-wrap items-center gap-2 pl-9">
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
            </View>
          ) : null}
        </View>
        {TAILSCALE_PROMPT_OPTIONS.map((option) => (
          <ListChoiceRow
            key={option.value}
            label={m(option.label)}
            description={m(option.description)}
            selected={preferencesReady && selectedMode === option.value}
            separated
            disabled={!preferencesReady}
            onPress={() => {
              void savePreferences({ tailscalePromptMode: option.value });
            }}
          />
        ))}
      </SettingsSection>
    </View>
  );
}

export function TailscalePromptSettings() {
  if (Platform.OS !== "android") return null;
  return <AndroidTailscalePromptSettings />;
}
