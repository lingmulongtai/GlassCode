import { useAtomValue } from "@effect/atom-react";
import {
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabelText,
  connectionRoutes,
  type ConnectionRoute,
  type ConnectionRouteKind,
} from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Device from "expo-device";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ConnectionStatusDot } from "./ConnectionStatusDot";
import { DeviceHardwareIllustration } from "./DeviceHardwareIllustration";
import { environmentStatusText } from "./environmentStatusText";
import {
  buildRouteOrderForPreference,
  buildRouteOrderPromotingId,
  DEVICE_HARDWARE_ICON_IDS,
  resolveDeviceHardwareIcon,
  summarizeEnvironmentRoutes,
  type DeviceHardwareIconId,
} from "./machineFleetModel";

export type SelectedMachineTarget =
  | { readonly kind: "this_device" }
  | { readonly kind: "remote"; readonly environment: ConnectedEnvironmentSummary };

function routeSymbol(kind: ConnectionRouteKind): AppSymbolName {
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
  }
}

function SheetCard(props: { readonly isDark: boolean; readonly children: ReactNode }) {
  return (
    <View
      className="overflow-hidden rounded-[22px]"
      style={{
        backgroundColor: props.isDark ? "rgba(255, 255, 255, 0.075)" : "rgba(15, 23, 42, 0.045)",
        borderWidth: 1,
        borderColor: props.isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.08)",
      }}
    >
      {props.children}
    </View>
  );
}

function ActionRow(props: {
  readonly icon: AppSymbolName;
  readonly iconBg: string;
  readonly label: string;
  readonly subtitle?: string | null;
  readonly disabled?: boolean;
  readonly separated?: boolean;
  readonly isDark: boolean;
  readonly onPress: () => void;
}) {
  return (
    <View>
      {props.separated ? (
        <View
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: props.isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
            marginLeft: 60,
          }}
        />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        disabled={props.disabled}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onPress();
        }}
        className="flex-row items-center gap-3.5 px-4 py-3 active:opacity-75 disabled:opacity-45"
      >
        <View
          className="size-9 items-center justify-center rounded-[11px]"
          style={{ backgroundColor: props.iconBg }}
        >
          <SymbolView name={props.icon} size={18} tintColor="#FFFFFF" type="monochrome" />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-[15px] font-t3-semibold text-foreground" numberOfLines={1}>
            {props.label}
          </Text>
          {props.subtitle ? (
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {props.subtitle}
            </Text>
          ) : null}
        </View>
        <SymbolView
          name="chevron.right"
          size={13}
          tintColorClassName="accent-chevron"
          type="monochrome"
          weight="semibold"
        />
      </Pressable>
    </View>
  );
}

function HardwareIconPicker(props: {
  readonly currentOverride: DeviceHardwareIconId;
  readonly isDark: boolean;
  readonly onSelect: (iconId: DeviceHardwareIconId) => void;
}) {
  const gt = useGT();
  const labels: Readonly<Record<DeviceHardwareIconId, string>> = {
    auto: gt`Auto`,
    macbook: gt`MacBook Pro`,
    macStudio: gt`Mac Studio`,
    macMini: gt`Mac mini`,
    imac: gt`iMac`,
    proArtP16: gt`ProArt P16`,
    windowsLaptop: gt`Win Laptop`,
    windowsDesktop: gt`Desktop PC`,
    linuxServer: gt`Server`,
    iphone: gt`iPhone`,
    galaxyS25Ultra: gt`S25 Ultra`,
    androidPhone: gt`Android`,
    galaxyTabS11Ultra: gt`Tab S11 Ultra`,
    tablet: gt`iPad / Tablet`,
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
    >
      {DEVICE_HARDWARE_ICON_IDS.map((iconId) => {
        const selected = props.currentOverride === iconId;
        return (
          <Pressable
            key={iconId}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onSelect(iconId);
            }}
            className="items-center gap-1 rounded-2xl border px-2.5 py-2 active:opacity-75"
            style={{
              minWidth: 70,
              borderColor: selected
                ? props.isDark
                  ? "rgba(96, 165, 250, 0.72)"
                  : "rgba(37, 99, 235, 0.56)"
                : props.isDark
                  ? "rgba(255, 255, 255, 0.10)"
                  : "rgba(15, 23, 42, 0.08)",
              backgroundColor: selected
                ? props.isDark
                  ? "rgba(59, 130, 246, 0.22)"
                  : "rgba(37, 99, 235, 0.10)"
                : props.isDark
                  ? "rgba(255, 255, 255, 0.04)"
                  : "rgba(15, 23, 42, 0.03)",
            }}
          >
            {iconId === "auto" ? (
              <View className="size-9 items-center justify-center">
                <SymbolView
                  name="checkmark.shield"
                  size={20}
                  tintColorClassName={selected ? "accent-primary" : "accent-foreground-muted"}
                  type="monochrome"
                />
              </View>
            ) : (
              <DeviceHardwareIllustration kind={iconId} size={42} connected isDark={props.isDark} />
            )}
            <Text
              className={cn(
                "text-[11px] font-t3-medium",
                selected ? "text-foreground" : "text-foreground-muted",
              )}
              numberOfLines={1}
            >
              {labels[iconId]}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function MachineActionSheet(props: {
  readonly target: SelectedMachineTarget | null;
  readonly deviceIcons: Readonly<Record<string, DeviceHardwareIconId>>;
  readonly onClose: () => void;
  readonly onSetDeviceIcon: (environmentKey: string, iconId: DeviceHardwareIconId) => void;
  readonly onStartNewChat: (environmentId: EnvironmentId) => void;
  readonly onOpenAgentBoard: (environmentId: EnvironmentId) => void;
  readonly onOpenLiveDesktop: (environmentId: EnvironmentId) => void;
  readonly onOpenSystemMonitor: (environmentId: EnvironmentId) => void;
  readonly onOpenDetails: (environmentId: EnvironmentId) => void;
  readonly onOpenMobileHostSettings: () => void;
  readonly onAddRoute: (environmentId: EnvironmentId) => void;
  readonly onReconnect: (environmentId: EnvironmentId) => void;
  readonly onSetEnabled: (environmentId: EnvironmentId, enabled: boolean) => void;
  readonly onSetPinned: (environmentId: EnvironmentId, pinned: boolean) => void;
  readonly onToggleMobileHostEnabled: (enabled: boolean) => void;
}) {
  const host = useMobileHostState();
  const [presented, setPresented] = useState<{
    readonly open: boolean;
    readonly mounted: boolean;
    readonly session: number;
    readonly target: SelectedMachineTarget | null;
  }>({
    open: props.target !== null,
    mounted: props.target !== null,
    session: 0,
    target: props.target,
  });
  const sheetOpen = props.target !== null;
  if (
    presented.open !== sheetOpen ||
    (props.target !== null && presented.target !== props.target)
  ) {
    setPresented({
      open: sheetOpen,
      mounted: presented.mounted || sheetOpen,
      session: !presented.open && sheetOpen ? presented.session + 1 : presented.session,
      target: props.target ?? presented.target,
    });
  }

  const pendingActionRef = useRef<{
    readonly session: number;
    readonly run: () => void;
  } | null>(null);
  const closedSessionRef = useRef<number | null>(null);

  const requestClose = (then?: () => void) => {
    if (!sheetOpen || pendingActionRef.current?.session === presented.session) return;
    pendingActionRef.current = then ? { session: presented.session, run: then } : null;
    props.onClose();
  };

  const handleSheetShown = () => {
    if (pendingActionRef.current !== null && pendingActionRef.current.session < presented.session) {
      pendingActionRef.current = null;
    }
  };

  const handleSheetClosed = () => {
    const closingSession = presented.session;
    if (closedSessionRef.current === closingSession) return;
    closedSessionRef.current = closingSession;
    setPresented((current) =>
      current.session === closingSession ? { ...current, mounted: false } : current,
    );
    const pending = pendingActionRef.current;
    if (pending !== null && pending.session === closingSession) {
      pendingActionRef.current = null;
      if (props.target !== null) {
        props.onClose();
      }
      pending.run();
      return;
    }
    if (pending !== null && pending.session < closingSession) {
      pendingActionRef.current = null;
    }
    if (props.target !== null) {
      props.onClose();
    }
  };

  const activeTarget = props.target ?? presented.target;
  if (!presented.mounted || activeTarget === null) return null;

  const title =
    activeTarget.kind === "this_device"
      ? host.config.deviceName
      : activeTarget.environment.environmentLabel;

  return (
    <Sheet
      key={presented.session}
      open={sheetOpen}
      title={title}
      onShown={handleSheetShown}
      onClose={handleSheetClosed}
    >
      {activeTarget.kind === "this_device" ? (
        <ThisDeviceSheetContent
          deviceIcons={props.deviceIcons}
          onRequestClose={requestClose}
          onSetDeviceIcon={props.onSetDeviceIcon}
          onStartNewChat={props.onStartNewChat}
          onOpenAgentBoard={props.onOpenAgentBoard}
          onOpenMobileHostSettings={props.onOpenMobileHostSettings}
          onToggleMobileHostEnabled={props.onToggleMobileHostEnabled}
        />
      ) : (
        <RemoteMachineSheetContent
          environment={activeTarget.environment}
          deviceIcons={props.deviceIcons}
          onRequestClose={requestClose}
          onSetDeviceIcon={props.onSetDeviceIcon}
          onStartNewChat={props.onStartNewChat}
          onOpenAgentBoard={props.onOpenAgentBoard}
          onOpenLiveDesktop={props.onOpenLiveDesktop}
          onOpenSystemMonitor={props.onOpenSystemMonitor}
          onOpenDetails={props.onOpenDetails}
          onAddRoute={props.onAddRoute}
          onReconnect={props.onReconnect}
          onSetEnabled={props.onSetEnabled}
          onSetPinned={props.onSetPinned}
        />
      )}
    </Sheet>
  );
}

function ThisDeviceSheetContent(props: {
  readonly deviceIcons: Readonly<Record<string, DeviceHardwareIconId>>;
  readonly onRequestClose: (then?: () => void) => void;
  readonly onSetDeviceIcon: (environmentKey: string, iconId: DeviceHardwareIconId) => void;
  readonly onStartNewChat: (environmentId: EnvironmentId) => void;
  readonly onOpenAgentBoard: (environmentId: EnvironmentId) => void;
  readonly onOpenMobileHostSettings: () => void;
  readonly onToggleMobileHostEnabled: (enabled: boolean) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const host = useMobileHostState();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [pickingIcon, setPickingIcon] = useState(false);

  const envId = host.config.environmentId;
  const envKey = String(envId);
  const currentOverride = props.deviceIcons[envKey] ?? "auto";
  const hardwareKind = resolveDeviceHardwareIcon({
    override: currentOverride,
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

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        paddingHorizontal: 18,
        paddingTop: 12,
        paddingBottom: Math.max(insets.bottom, 20) + 18,
        gap: 14,
      }}
    >
      <SheetCard isDark={isDark}>
        <View className="flex-row items-center gap-4 px-4 py-4">
          <DeviceHardwareIllustration
            kind={hardwareKind}
            size={84}
            connected={host.config.enabled}
            isDark={isDark}
          />
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-lg font-t3-bold text-foreground" numberOfLines={1}>
              {host.config.deviceName}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={2}>
              {host.config.enabled
                ? gt`On-device host · ${{ count: host.configuredProviderCount }} configured`
                : gt`On-device hosting is off`}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPickingIcon((prev) => !prev)}
              className="mt-1 self-start rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.07)",
              }}
            >
              <Text className="text-[11px] font-t3-semibold text-foreground-muted">
                {pickingIcon ? gt`Hide icon picker` : gt`Change icon`}
              </Text>
            </Pressable>
          </View>
        </View>
        {pickingIcon ? (
          <View className="px-3 pb-3">
            <HardwareIconPicker
              currentOverride={currentOverride}
              isDark={isDark}
              onSelect={(iconId) => props.onSetDeviceIcon(envKey, iconId)}
            />
          </View>
        ) : null}
      </SheetCard>

      <SheetCard isDark={isDark}>
        <ActionRow
          icon="plus.bubble"
          iconBg="#2563EB"
          label={gt`New chat`}
          subtitle={host.config.enabled ? gt`Start an on-device thread` : gt`Enable hosting first`}
          disabled={!host.config.enabled}
          isDark={isDark}
          onPress={() => props.onRequestClose(() => props.onStartNewChat(envId))}
        />
        <ActionRow
          icon="bubble.left.and.bubble.right"
          iconBg="#7C3AED"
          label={gt`Agent Board`}
          subtitle={
            host.config.enabled
              ? gt`Multi-agent discussion on this device`
              : gt`Enable hosting first`
          }
          disabled={!host.config.enabled}
          separated
          isDark={isDark}
          onPress={() => props.onRequestClose(() => props.onOpenAgentBoard(envId))}
        />
        <ActionRow
          icon="gearshape"
          iconBg="#475569"
          label={gt`On-device host settings`}
          subtitle={gt`Providers, LAN pairing, and power mode`}
          separated
          isDark={isDark}
          onPress={() => props.onRequestClose(() => props.onOpenMobileHostSettings())}
        />
      </SheetCard>

      <SheetCard isDark={isDark}>
        <View className="flex-row items-center justify-between gap-3 px-4 py-3">
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-t3-semibold text-foreground">
              <T>Enable on-device hosting</T>
            </Text>
            <Text className="text-xs text-foreground-muted">
              <T>Run chats and Agent Board discussions without a PC</T>
            </Text>
          </View>
          <ThemedSwitch
            accessibilityLabel={gt`Enable on-device hosting`}
            disabled={host.busy}
            value={host.config.enabled}
            onValueChange={props.onToggleMobileHostEnabled}
          />
        </View>
      </SheetCard>
    </ScrollView>
  );
}

function RemoteMachineSheetContent(props: {
  readonly environment: ConnectedEnvironmentSummary;
  readonly deviceIcons: Readonly<Record<string, DeviceHardwareIconId>>;
  readonly onRequestClose: (then?: () => void) => void;
  readonly onSetDeviceIcon: (environmentKey: string, iconId: DeviceHardwareIconId) => void;
  readonly onStartNewChat: (environmentId: EnvironmentId) => void;
  readonly onOpenAgentBoard: (environmentId: EnvironmentId) => void;
  readonly onOpenLiveDesktop: (environmentId: EnvironmentId) => void;
  readonly onOpenSystemMonitor: (environmentId: EnvironmentId) => void;
  readonly onOpenDetails: (environmentId: EnvironmentId) => void;
  readonly onAddRoute: (environmentId: EnvironmentId) => void;
  readonly onReconnect: (environmentId: EnvironmentId) => void;
  readonly onSetEnabled: (environmentId: EnvironmentId, enabled: boolean) => void;
  readonly onSetPinned: (environmentId: EnvironmentId, pinned: boolean) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [pickingIcon, setPickingIcon] = useState(false);

  const envId = props.environment.environmentId;
  const envKey = String(envId);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(envId));
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const entry = catalog.entries.get(envId);
  const prepared = useAtomValue(environmentSession.preparedConnectionValueAtom(envId));
  const reorderRoutes = useAtomCommand(environmentCatalog.reorderRoutes, "route reorder");

  const unsupported = props.environment.connectionState === "unsupported";
  const enabled = props.environment.isEnabled && !unsupported;
  const connected = enabled && props.environment.connectionState === "connected";
  const retrying =
    enabled &&
    (props.environment.connectionState === "connecting" ||
      props.environment.connectionState === "reconnecting");

  const routes: readonly ConnectionRoute[] = entry ? connectionRoutes(entry) : [];
  const activeRouteId =
    connected && Option.isSome(prepared) ? connectionRouteId(prepared.value.target) : null;
  const summary = summarizeEnvironmentRoutes(routes, activeRouteId);

  const currentOverride = props.deviceIcons[envKey] ?? "auto";
  const hardwareKind = resolveDeviceHardwareIcon({
    override: currentOverride,
    serverConfig,
    environmentLabel: props.environment.environmentLabel,
  });

  const platformLine = serverConfig
    ? `${serverConfig.environment.platform.os} · ${serverConfig.environment.platform.arch}`
    : null;
  const statusText = !enabled
    ? messages(msg({ context: "environment is switched off" })`Off`)
    : (environmentStatusText(
        {
          phase: props.environment.connectionState,
          error: props.environment.connectionError,
          ...(props.environment.i18nConnectionError === undefined
            ? {}
            : { i18nError: props.environment.i18nConnectionError }),
          traceId: props.environment.connectionErrorTraceId,
        },
        messages,
      ) ?? (connected ? gt`Connected` : gt`Offline`));

  const handleSelectRoutePriority = (nextIds: readonly string[]) => {
    void Haptics.selectionAsync();
    void reorderRoutes({ environmentId: envId, routeIds: nextIds }).then((result) => {
      if (result._tag === "Success" && enabled) {
        props.onReconnect(envId);
      }
    });
  };

  const automaticPreferenceLabel =
    summary.automaticPreference === "tailscale"
      ? gt`Tailscale first`
      : summary.automaticPreference === "local"
        ? gt`Local first`
        : gt`Primary route first`;

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        paddingHorizontal: 18,
        paddingTop: 12,
        paddingBottom: Math.max(insets.bottom, 20) + 18,
        gap: 14,
      }}
    >
      <SheetCard isDark={isDark}>
        <View className="flex-row items-center gap-4 px-4 py-4">
          <DeviceHardwareIllustration
            kind={hardwareKind}
            size={84}
            connected={connected}
            isDark={isDark}
          />
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-center gap-1.5">
              <ConnectionStatusDot
                state={enabled || unsupported ? props.environment.connectionState : "available"}
                pulse={retrying}
                size={8}
              />
              <Text
                className="min-w-0 flex-1 text-lg font-t3-bold text-foreground"
                numberOfLines={1}
              >
                {props.environment.environmentLabel}
              </Text>
            </View>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {[statusText, platformLine].filter(Boolean).join(" · ")}
            </Text>
            {summary.primaryAddress ? (
              <Text className="font-mono text-[11px] text-foreground-muted" numberOfLines={1}>
                {summary.primaryAddress}
              </Text>
            ) : null}
            <View className="mt-1 flex-row flex-wrap items-center gap-2">
              <Pressable
                accessibilityRole="button"
                onPress={() => setPickingIcon((prev) => !prev)}
                className="rounded-full px-2.5 py-1 active:opacity-70"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.07)",
                }}
              >
                <Text className="text-[11px] font-t3-semibold text-foreground-muted">
                  {pickingIcon ? gt`Hide icon picker` : gt`Change icon`}
                </Text>
              </Pressable>
              {enabled && !connected ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onReconnect(envId);
                  }}
                  className="rounded-full px-2.5 py-1 active:opacity-70"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(59, 130, 246, 0.24)"
                      : "rgba(37, 99, 235, 0.12)",
                  }}
                >
                  <Text
                    className="text-[11px] font-t3-semibold"
                    style={{ color: isDark ? "#93C5FD" : "#1D4ED8" }}
                  >
                    {gt`Reconnect`}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
        {pickingIcon ? (
          <View className="px-3 pb-3">
            <HardwareIconPicker
              currentOverride={currentOverride}
              isDark={isDark}
              onSelect={(iconId) => props.onSetDeviceIcon(envKey, iconId)}
            />
          </View>
        ) : null}
      </SheetCard>

      <SheetCard isDark={isDark}>
        <ActionRow
          icon="plus.bubble"
          iconBg="#2563EB"
          label={gt`New chat`}
          subtitle={connected ? gt`Open a fresh thread on this machine` : gt`Connect first`}
          disabled={!connected}
          isDark={isDark}
          onPress={() => props.onRequestClose(() => props.onStartNewChat(envId))}
        />
        <ActionRow
          icon="bubble.left.and.bubble.right"
          iconBg="#7C3AED"
          label={gt`Agent Board`}
          subtitle={connected ? gt`Autonomous multi-agent & overnight builds` : gt`Connect first`}
          disabled={!connected}
          separated
          isDark={isDark}
          onPress={() => props.onRequestClose(() => props.onOpenAgentBoard(envId))}
        />
        <ActionRow
          icon="desktopcomputer"
          iconBg="#059669"
          label={gt`Live Desktop`}
          subtitle={connected ? gt`Stream displays, windows, or Parsec` : gt`Connect first`}
          disabled={!connected}
          separated
          isDark={isDark}
          onPress={() => props.onRequestClose(() => props.onOpenLiveDesktop(envId))}
        />
        <ActionRow
          icon="cpu"
          iconBg="#D97706"
          label={gt`System monitor`}
          subtitle={connected ? gt`Live CPU, memory, and disk telemetry` : gt`Connect first`}
          disabled={!connected}
          separated
          isDark={isDark}
          onPress={() => props.onRequestClose(() => props.onOpenSystemMonitor(envId))}
        />
        <ActionRow
          icon="gearshape"
          iconBg="#475569"
          label={gt`Environment details & updates`}
          subtitle={gt`Server version, providers, and permissions`}
          separated
          isDark={isDark}
          onPress={() => props.onRequestClose(() => props.onOpenDetails(envId))}
        />
      </SheetCard>

      {routes.length > 0 ? (
        <View className="gap-2">
          <Text className="px-1 text-xs font-t3-semibold uppercase tracking-wider text-foreground-muted">
            <T>Connection route</T>
          </Text>
          <SheetCard isDark={isDark}>
            <Pressable
              accessibilityRole="button"
              disabled={!(summary.hasTailscaleRoute && summary.hasLocalRoute)}
              onPress={() => {
                const nextPref =
                  summary.automaticPreference === "tailscale" ? "local" : "tailscale";
                handleSelectRoutePriority(buildRouteOrderForPreference(routes, nextPref));
              }}
              className="flex-row items-center gap-3 px-4 py-3 active:opacity-75 disabled:opacity-90"
            >
              <View
                className="size-8 items-center justify-center rounded-lg"
                style={{
                  backgroundColor: isDark ? "rgba(59, 130, 246, 0.22)" : "rgba(37, 99, 235, 0.12)",
                }}
              >
                <SymbolView
                  name="arrow.triangle.2.circlepath"
                  size={15}
                  tintColor={isDark ? "#93C5FD" : "#2563EB"}
                  type="monochrome"
                />
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-t3-semibold text-foreground">
                  <T>Automatic</T>
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {automaticPreferenceLabel}
                </Text>
              </View>
              {summary.hasTailscaleRoute && summary.hasLocalRoute ? (
                <View
                  className="rounded-full px-2.5 py-1"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.10)"
                      : "rgba(15, 23, 42, 0.06)",
                  }}
                >
                  <Text className="text-[11px] font-t3-semibold text-foreground-muted">
                    {summary.automaticPreference === "tailscale"
                      ? gt`Prefer Local`
                      : gt`Prefer Tailscale`}
                  </Text>
                </View>
              ) : null}
            </Pressable>

            {routes.map((route, index) => {
              const id = connectionRouteId(route.target);
              const kind = connectionRouteKind(route);
              const label = connectionRouteLabelText(route, messages);
              const address = connectionRouteAddress(route);
              const isActive = id === activeRouteId;
              const isPrimary = index === 0;
              return (
                <View key={id}>
                  <View
                    style={{
                      height: StyleSheet.hairlineWidth,
                      backgroundColor: isDark
                        ? "rgba(255, 255, 255, 0.09)"
                        : "rgba(15, 23, 42, 0.08)",
                      marginLeft: 56,
                    }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Prioritize ${{ route: label }}`}
                    onPress={() => {
                      if (!isPrimary) {
                        handleSelectRoutePriority(buildRouteOrderPromotingId(routes, id));
                      } else if (enabled && !connected) {
                        props.onReconnect(envId);
                      }
                    }}
                    className="flex-row items-center gap-3 px-4 py-3 active:opacity-75"
                  >
                    <View
                      className="size-8 items-center justify-center rounded-lg"
                      style={{
                        backgroundColor: isActive
                          ? isDark
                            ? "rgba(52, 211, 153, 0.18)"
                            : "rgba(5, 150, 105, 0.12)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.08)"
                            : "rgba(15, 23, 42, 0.05)",
                      }}
                    >
                      <SymbolView
                        name={routeSymbol(kind)}
                        size={15}
                        tintColor={isActive ? (isDark ? "#34D399" : "#059669") : undefined}
                        tintColorClassName={isActive ? undefined : "accent-foreground-muted"}
                        type="monochrome"
                      />
                    </View>
                    <View className="min-w-0 flex-1 gap-0.5">
                      <View className="flex-row items-center gap-1.5">
                        <Text
                          className="text-sm font-t3-semibold text-foreground"
                          numberOfLines={1}
                        >
                          {label}
                        </Text>
                        {isActive ? (
                          <View
                            className="rounded-full px-1.5 py-0.5"
                            style={{
                              backgroundColor: isDark
                                ? "rgba(52, 211, 153, 0.18)"
                                : "rgba(5, 150, 105, 0.12)",
                            }}
                          >
                            <Text
                              className="text-[10px] font-t3-semibold"
                              style={{ color: isDark ? "#34D399" : "#059669" }}
                            >
                              {gt`Active`}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      {address ? (
                        <Text
                          className="font-mono text-[11px] text-foreground-muted"
                          numberOfLines={1}
                        >
                          {address}
                        </Text>
                      ) : null}
                    </View>
                    {isPrimary ? (
                      <SymbolView
                        name="checkmark"
                        size={15}
                        tintColor={isDark ? "#60A5FA" : "#2563EB"}
                        type="monochrome"
                        weight="semibold"
                      />
                    ) : null}
                  </Pressable>
                </View>
              );
            })}

            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.08)",
                marginLeft: 56,
              }}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => props.onRequestClose(() => props.onAddRoute(envId))}
              className="flex-row items-center gap-3 px-4 py-3 active:opacity-75"
            >
              <View
                className="size-8 items-center justify-center rounded-lg"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)",
                }}
              >
                <SymbolView
                  name="plus"
                  size={15}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
              </View>
              <Text className="text-sm font-t3-semibold text-foreground">
                <T>Add another route</T>
              </Text>
            </Pressable>
          </SheetCard>
        </View>
      ) : null}

      <SheetCard isDark={isDark}>
        <View className="flex-row items-center justify-between gap-3 px-4 py-3">
          <Text className="text-sm font-t3-semibold text-foreground">
            <T>Pin to top</T>
          </Text>
          <ThemedSwitch
            accessibilityLabel={gt`Pin ${{ machine: props.environment.environmentLabel }}`}
            value={props.environment.isPinned}
            onValueChange={(next) => props.onSetPinned(envId, next)}
          />
        </View>
        <View
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.08)",
            marginLeft: 16,
          }}
        />
        <View className="flex-row items-center justify-between gap-3 px-4 py-3">
          <Text className="text-sm font-t3-semibold text-foreground">
            <T>Enable connection</T>
          </Text>
          <ThemedSwitch
            accessibilityLabel={gt`Enable ${{ machine: props.environment.environmentLabel }}`}
            disabled={unsupported}
            value={enabled}
            onValueChange={(next) => props.onSetEnabled(envId, next)}
          />
        </View>
      </SheetCard>
    </ScrollView>
  );
}
