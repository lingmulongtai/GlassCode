import { useAtomValue } from "@effect/atom-react";
import {
  connectionRouteId,
  connectionRoutes,
  type ConnectionRouteKind,
} from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Device from "expo-device";
import * as Haptics from "expo-haptics";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Menu } from "../../components/ui/Menu";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ConnectionStatusDot } from "./ConnectionStatusDot";
import { DeviceHardwareIllustration } from "./DeviceHardwareIllustration";
import { environmentStatusText } from "./environmentStatusText";
import {
  resolveDeviceHardwareIcon,
  summarizeEnvironmentRoutes,
  type DeviceHardwareIconId,
} from "./machineFleetModel";

function routeKindIcon(kind: ConnectionRouteKind | null): AppSymbolName {
  switch (kind) {
    case "tailnet":
      return "point.3.connected.trianglepath.dotted";
    case "lan":
      return "wifi";
    case "loopback":
      return "desktopcomputer";
    case "relay":
      return "cloud";
    case "vpn":
      return { ios: "lock.shield", android: "lock" };
    case "public":
      return "globe";
    case "ssh":
      return "terminal";
    default:
      return "desktopcomputer";
  }
}

export function RemoteMachineTileCard(props: {
  readonly environment: ConnectedEnvironmentSummary;
  readonly iconOverride?: DeviceHardwareIconId | null;
  readonly onPress: () => void;
  readonly onOpenDetails: () => void;
  readonly onReconnect: (environmentId: EnvironmentId) => void;
  readonly onSetEnabled: (environmentId: EnvironmentId, enabled: boolean) => void;
  readonly onSetPinned: (environmentId: EnvironmentId, pinned: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const serverConfig = useAtomValue(
    serverEnvironment.configValueAtom(props.environment.environmentId),
  );
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const entry = catalog.entries.get(props.environment.environmentId);
  const prepared = useAtomValue(
    environmentSession.preparedConnectionValueAtom(props.environment.environmentId),
  );

  const unsupported = props.environment.connectionState === "unsupported";
  const enabled = props.environment.isEnabled && !unsupported;
  const connected = enabled && props.environment.connectionState === "connected";
  const retrying =
    enabled &&
    (props.environment.connectionState === "connecting" ||
      props.environment.connectionState === "reconnecting");
  const hasError = enabled && props.environment.connectionError !== null;

  const routes = entry ? connectionRoutes(entry) : [];
  const activeRouteId =
    connected && Option.isSome(prepared) ? connectionRouteId(prepared.value.target) : null;
  const routeSummary = summarizeEnvironmentRoutes(routes, activeRouteId);

  const hardwareKind = resolveDeviceHardwareIcon({
    override: props.iconOverride,
    serverConfig,
    environmentLabel: props.environment.environmentLabel,
  });

  const subtitle = !enabled
    ? m(msg({ context: "environment is switched off" })`Off`)
    : hasError
      ? (environmentStatusText(
          {
            phase: props.environment.connectionState,
            error: props.environment.connectionError,
            ...(props.environment.i18nConnectionError === undefined
              ? {}
              : { i18nError: props.environment.i18nConnectionError }),
            traceId: props.environment.connectionErrorTraceId,
          },
          m,
        ) ?? gt`Connection error`)
      : retrying
        ? gt`Connecting…`
        : routeSummary.automaticPreference === "tailscale"
          ? gt`Tailscale first`
          : routeSummary.automaticPreference === "local"
            ? gt`Local first`
            : routeSummary.primaryKind === "relay"
              ? gt`T3 Connect`
              : routeSummary.primaryKind === "vpn"
                ? gt`VPN`
                : routeSummary.primaryKind === "ssh"
                  ? gt`SSH`
                  : routeSummary.primaryKind === "public"
                    ? gt`Public`
                    : connected
                      ? gt`Connected`
                      : gt`Offline`;

  const subtitleIcon = routeKindIcon(routeSummary.activeKind ?? routeSummary.primaryKind);

  const cardInner = (
    <View className="flex-1" style={{ minHeight: 168 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${{ machine: props.environment.environmentLabel }}, ${{ status: subtitle }}`}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onPress();
        }}
        className="flex-1 justify-between px-3.5 pb-3 pt-3 active:opacity-80"
      >
        <View className="flex-row items-center justify-between">
          <ConnectionStatusDot
            state={enabled || unsupported ? props.environment.connectionState : "available"}
            pulse={retrying}
            size={8}
          />
          {props.environment.isPinned ? (
            <View
              className="size-6 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.06)",
              }}
            >
              <SymbolView
                name="pin"
                size={11}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </View>
          ) : (
            <View className="size-6" />
          )}
        </View>

        <View className="items-center justify-center py-0.5">
          <DeviceHardwareIllustration
            kind={hardwareKind}
            size={92}
            connected={connected}
            isDark={isDark}
          />
        </View>

        <View className="flex-row items-end justify-between gap-1.5">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              className="text-[15px] font-t3-bold leading-tight text-foreground"
              numberOfLines={1}
            >
              {props.environment.environmentLabel}
            </Text>
            <View className="flex-row items-center gap-1">
              {enabled && !hasError ? (
                <SymbolView
                  name={subtitleIcon}
                  size={11}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
              ) : null}
              <Text
                className={cn(
                  "min-w-0 flex-1 text-[11px] font-t3-medium",
                  hasError ? "text-danger-foreground" : "text-foreground-muted",
                )}
                numberOfLines={1}
              >
                {subtitle}
              </Text>
            </View>
          </View>

          <View className="size-7" />
        </View>
      </Pressable>

      {/* Sibling outside the card Pressable so tapping the menu trigger never fires the card onPress. */}
      <View pointerEvents="box-none" style={{ position: "absolute", right: 14, bottom: 12 }}>
        <Menu
          actions={[
            {
              id: "details",
              title: gt`Details & updates`,
            },
            {
              id: "pin",
              title: props.environment.isPinned ? gt`Unpin` : gt`Pin to top`,
            },
            ...(enabled
              ? [
                  {
                    id: "reconnect",
                    title: gt`Reconnect`,
                  },
                ]
              : []),
            {
              id: "toggle",
              title: enabled ? gt`Disable` : gt`Enable`,
            },
          ]}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "details") {
              props.onOpenDetails();
            } else if (nativeEvent.event === "pin") {
              props.onSetPinned(props.environment.environmentId, !props.environment.isPinned);
            } else if (nativeEvent.event === "reconnect") {
              props.onReconnect(props.environment.environmentId);
            } else if (nativeEvent.event === "toggle") {
              props.onSetEnabled(props.environment.environmentId, !enabled);
            }
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`More options for ${{ machine: props.environment.environmentLabel }}`}
            hitSlop={6}
            className="size-7 items-center justify-center rounded-full active:opacity-70"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.06)",
            }}
          >
            <SymbolView
              name="ellipsis"
              size={13}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </Pressable>
        </Menu>
      </View>
    </View>
  );

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={22}
        blurRadius={18}
        refraction={0.2}
        shadeColor={Platform.OS === "android" && isDark ? "rgba(10, 13, 22, 0.52)" : undefined}
        rimColor={isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.55)"}
        className="overflow-hidden"
      >
        {cardInner}
      </GlassSurface>
    );
  }

  return (
    <View
      collapsable={false}
      className="overflow-hidden rounded-[22px] border border-border-subtle bg-grouped-card"
    >
      {cardInner}
    </View>
  );
}

export function ThisDeviceTileCard(props: {
  readonly iconOverride?: DeviceHardwareIconId | null;
  readonly onPress: () => void;
  readonly onOpenSettings: () => void;
  readonly onToggleEnabled: (enabled: boolean) => void;
}) {
  const gt = useGT();
  const host = useMobileHostState();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const enabled = host.config.enabled;
  const hardwareKind = resolveDeviceHardwareIcon({
    override: props.iconOverride,
    isLocalMobileHost: true,
    mobileHostDeviceKind: host.config.deviceKind,
    mobilePlatformOs: Platform.OS,
    deviceModelName: Device.modelName,
    deviceModelId: Device.modelId,
    deviceDesignName: Device.designName,
    deviceBrand: Device.brand,
    deviceManufacturer: Device.manufacturer,
    environmentLabel: host.config.deviceName,
  });

  const subtitle = enabled
    ? host.configuredProviderCount > 0
      ? gt`${plural(
          { count: host.configuredProviderCount },
          {
            one: part`${{ count: host.configuredProviderCount }} provider`,
            other: part`${{ count: host.configuredProviderCount }} providers`,
          },
        )}`
      : gt`On-device`
    : gt`Off`;

  const dotColor = enabled ? (isDark ? "#34d399" : "#059669") : isDark ? "#71717a" : "#9ca3af";

  const cardInner = (
    <View className="flex-1" style={{ minHeight: 168 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${{ machine: host.config.deviceName }}, ${{ status: subtitle }}`}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onPress();
        }}
        className="flex-1 justify-between px-3.5 pb-3 pt-3 active:opacity-80"
      >
        <View className="flex-row items-center justify-between">
          <View
            style={{
              width: 16,
              height: 16,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: dotColor,
              }}
            />
          </View>
          <View
            className="rounded-full px-2 py-0.5"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.06)",
            }}
          >
            <Text className="text-[10px] font-t3-semibold text-foreground-muted">
              {gt`This device`}
            </Text>
          </View>
        </View>

        <View className="items-center justify-center py-0.5">
          <DeviceHardwareIllustration
            kind={hardwareKind}
            size={92}
            connected={enabled}
            isDark={isDark}
          />
        </View>

        <View className="flex-row items-end justify-between gap-1.5">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              className="text-[15px] font-t3-bold leading-tight text-foreground"
              numberOfLines={1}
            >
              {host.config.deviceName}
            </Text>
            <View className="flex-row items-center gap-1">
              <SymbolView
                name={host.config.deviceKind === "tablet" ? "ipad" : "iphone"}
                size={11}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
              <Text
                className="min-w-0 flex-1 text-[11px] font-t3-medium text-foreground-muted"
                numberOfLines={1}
              >
                {subtitle}
              </Text>
            </View>
          </View>

          <View className="size-7" />
        </View>
      </Pressable>

      {/* Sibling outside the card Pressable so tapping the menu trigger never fires the card onPress. */}
      <View pointerEvents="box-none" style={{ position: "absolute", right: 14, bottom: 12 }}>
        <Menu
          actions={[
            {
              id: "settings",
              title: gt`On-device settings`,
            },
            {
              id: "toggle",
              title: enabled ? gt`Disable on-device host` : gt`Enable on-device host`,
            },
          ]}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "settings") {
              props.onOpenSettings();
            } else if (nativeEvent.event === "toggle") {
              props.onToggleEnabled(!enabled);
            }
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`More options for ${{ machine: host.config.deviceName }}`}
            hitSlop={6}
            className="size-7 items-center justify-center rounded-full active:opacity-70"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.06)",
            }}
          >
            <SymbolView
              name="ellipsis"
              size={13}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </Pressable>
        </Menu>
      </View>
    </View>
  );

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={22}
        blurRadius={18}
        refraction={0.2}
        shadeColor={Platform.OS === "android" && isDark ? "rgba(10, 13, 22, 0.52)" : undefined}
        rimColor={isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.55)"}
        className="overflow-hidden"
      >
        {cardInner}
      </GlassSurface>
    );
  }

  return (
    <View
      collapsable={false}
      className="overflow-hidden rounded-[22px] border border-border-subtle bg-grouped-card"
    >
      {cardInner}
    </View>
  );
}
