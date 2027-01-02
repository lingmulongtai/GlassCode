import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { formatBytes } from "../../lib/formatBytes";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { environmentIdentitiesAtom, environmentPresentations } from "../../state/presentation";
import { useThreebotStoreState } from "../threebot/threebotStore";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import {
  connectTamaDevice,
  disconnectTamaDevice,
  forgetTamaDevice,
  reconnectSavedTamaDevice,
  refreshTamaBleStatus,
  requestTamaBlePermissions,
  setTamaAutoCheckFirmwareUpdates,
  setTamaAutoReconnect,
  setTamaEnvironmentScope,
  setTamaKeepAliveInBackground,
  setTamaVoiceModel,
  setTamaVoiceTarget,
  startTamaScan,
  stopTamaScan,
  syncTamaNow,
  useTamaCompanionState,
} from "./tamaCompanionController";
import { getTamaThreebotVoiceInfo } from "./tamaVoiceSession";
import {
  abortTamaFirmwareUpdate,
  checkForTamaFirmwareUpdate,
  showTamaFirmwareUpdateSheet,
  startTamaFirmwareUpdate,
  useTamaFirmwareUpdateState,
} from "./tamaFirmwareUpdater";

function formatRelativeSync(timestamp: number | null, nowMs: number): string {
  if (!timestamp) return "-";
  const sec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (sec < 5) return "0s";
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m`;
}

function rssiBars(rssi: number): string {
  if (rssi >= -62) return "●●●";
  if (rssi >= -78) return "●●○";
  return "●○○";
}

export function SettingsTamaCompanionRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const state = useTamaCompanionState();
  const firmware = useTamaFirmwareUpdateState();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const identities = useAtomValue(environmentIdentitiesAtom);
  useThreebotStoreState();
  const threebotVoice = getTamaThreebotVoiceInfo();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh native BLE adapter/permission status on screen mount and stop active scan on exit
  useEffect(() => {
    void refreshTamaBleStatus();
    void syncTamaNow();
    return () => {
      void stopTamaScan();
    };
  }, []);

  const isAndroid = Platform.OS === "android";
  const isConnected = state.ble.state === "connected";
  const [syncClockMs, setSyncClockMs] = useState<number>(() => state.stats.lastSyncedAt ?? 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks a lightweight 1s display clock while connected so relative sync age stays live
  useEffect(() => {
    if (!isConnected) return;
    const timer = setInterval(() => setSyncClockMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isConnected]);
  const isConnecting = state.ble.state === "connecting" || state.ble.state === "reconnecting";
  const hasSavedDevice = Boolean(state.config.deviceId);
  const isOtaBusy =
    firmware.phase === "downloading" ||
    firmware.phase === "flashing" ||
    firmware.phase === "verifying" ||
    firmware.phase === "rebooting";
  const otaPercent = Math.max(0, Math.min(100, Math.round(firmware.progress * 100)));
  const otaSpeedLabel =
    firmware.bytesPerSecond > 0
      ? `${Math.max(1, Math.round(firmware.bytesPerSecond / 1024))} KB/s`
      : "";
  const identityLabelById = new Map(
    identities.map((identity) => [identity.environmentId, identity.label]),
  );
  const environments = [...presentations.entries()].map(([environmentId, presentation]) => ({
    environmentId,
    label:
      identityLabelById.get(environmentId) ??
      presentation.serverConfig?.environment.label ??
      environmentId,
    connected: presentation.connection.phase === "connected",
  }));

  const statusLabel = isConnected
    ? gt`Connected`
    : state.ble.state === "reconnecting"
      ? gt`Reconnecting`
      : state.ble.state === "connecting"
        ? gt`Connecting`
        : hasSavedDevice
          ? gt`Disconnected`
          : gt`Not paired`;

  const statusToneClass = isConnected
    ? "text-emerald-400"
    : isConnecting
      ? "text-amber-400"
      : "text-foreground-muted";

  return (
    <SettingsScreen title={gt`Tama3code`}>
      <ScrollView
        contentContainerClassName="gap-4 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 96 }}
      >
        <SettingsSection>
          <View className="p-4">
            <View className="flex-row items-center justify-between gap-3">
              <View className="flex-row items-center gap-3 flex-1">
                <View className="h-11 w-11 items-center justify-center rounded-2xl bg-primary/15">
                  <SymbolView name="robot" size={22} tintColor="#6E9BFF" />
                </View>
                <View className="flex-1">
                  <Text className="text-base font-semibold text-foreground">
                    {state.config.deviceName ?? gt`Tama3code`}
                  </Text>
                  <Text className={cn("text-xs font-medium", statusToneClass)}>
                    {isConnected && firmware.deviceInfo
                      ? gt`${{ status: statusLabel }} · v${{ version: firmware.deviceInfo.fw }}`
                      : isConnected && state.ble.mtu > 23
                        ? gt`${{ status: statusLabel }} (MTU ${{ mtu: state.ble.mtu }})`
                        : statusLabel}
                  </Text>
                </View>
              </View>
              {isConnecting ? <AppActivityIndicator size="small" /> : null}
            </View>

            {isConnected ? (
              <View className="mt-3 flex-row flex-wrap gap-x-4 gap-y-1 border-t border-border/40 pt-3">
                <Text className="text-xs text-foreground-muted">
                  {gt`Limits`}: {state.stats.providerCount}
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {gt`Chats`}: {state.stats.threadCount}
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {gt`PRs`}: {state.stats.prCount}
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {gt`Synced`}:{" "}
                  {formatRelativeSync(
                    state.stats.lastSyncedAt,
                    Math.max(syncClockMs, state.stats.lastSyncedAt ?? 0),
                  )}
                </Text>
              </View>
            ) : null}

            {state.ble.error ? (
              <Text className="mt-2 text-xs text-red-400">{state.ble.error}</Text>
            ) : null}

            {!isAndroid ? (
              <Text className="mt-3 text-xs text-foreground-muted">
                {gt`Tama3code Bluetooth pairing is currently supported on Android first. iOS CoreBluetooth support will follow in the next phase.`}
              </Text>
            ) : null}
          </View>
        </SettingsSection>

        {isAndroid ? (
          <SettingsSection
            title={gt`Bluetooth Pairing`}
            footer={gt`Open Settings → Bluetooth setup on your Tama3code device, then tap Scan. No Wi-Fi hotspot or PC bridge required.`}
          >
            <View className="gap-3 p-3.5">
              {!state.ble.bluetoothEnabled && state.ble.supported ? (
                <Text className="text-xs text-amber-400">
                  {gt`Bluetooth is turned off. Enable Bluetooth on your phone to connect.`}
                </Text>
              ) : null}

              {!state.ble.permissionsGranted ? (
                <View className="gap-2.5">
                  <Text className="text-xs text-foreground-muted">
                    {gt`Allow Bluetooth access to discover and pair with Tama3code nearby.`}
                  </Text>
                  <Button
                    fullWidth
                    tone="primary"
                    label={gt`Grant Bluetooth Permission`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      void requestTamaBlePermissions();
                    }}
                  />
                </View>
              ) : (
                <View className="flex-row gap-2">
                  <View className="flex-1">
                    <Button
                      fullWidth
                      label={state.ble.scanning ? gt`Stop Scan` : gt`Scan Nearby`}
                      tone={state.ble.scanning ? "secondary" : "primary"}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (state.ble.scanning) {
                          void stopTamaScan();
                        } else {
                          void startTamaScan();
                        }
                      }}
                    />
                  </View>
                  {hasSavedDevice ? (
                    <View className="flex-1">
                      <Button
                        fullWidth
                        label={isConnected || isConnecting ? gt`Disconnect` : gt`Reconnect`}
                        tone="secondary"
                        onPress={() => {
                          void Haptics.selectionAsync();
                          if (isConnected || isConnecting) {
                            void disconnectTamaDevice();
                          } else {
                            void reconnectSavedTamaDevice();
                          }
                        }}
                      />
                    </View>
                  ) : null}
                </View>
              )}

              {state.ble.scanning ? (
                <View className="flex-row items-center gap-2 pt-1">
                  <AppActivityIndicator size="small" />
                  <Text className="text-xs text-foreground-muted">
                    {gt`Scanning for Tama3code devices over BLE…`}
                  </Text>
                </View>
              ) : null}

              {state.discoveredDevices.length > 0 ? (
                <View className="gap-2 pt-1">
                  {state.discoveredDevices.map((device) => {
                    const selected = state.config.deviceId === device.id;
                    return (
                      <Pressable
                        key={device.id}
                        accessibilityRole="button"
                        className={cn(
                          "flex-row items-center justify-between rounded-2xl border px-3.5 py-3",
                          selected
                            ? "border-primary/60 bg-primary/10"
                            : "border-border/50 bg-card/50",
                        )}
                        onPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          void connectTamaDevice(device);
                        }}
                      >
                        <View className="flex-1 pr-2">
                          <Text className="text-sm font-semibold text-foreground">
                            {device.name}
                          </Text>
                          <Text className="text-xs text-foreground-muted">{device.id}</Text>
                        </View>
                        <View className="items-end">
                          <Text className="text-xs font-medium text-primary">
                            {selected && isConnected ? gt`Connected` : gt`Connect`}
                          </Text>
                          <Text className="text-[11px] text-foreground-muted">
                            {rssiBars(device.rssi)} {device.rssi} dBm
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </View>
          </SettingsSection>
        ) : null}

        {isAndroid ? (
          <SettingsSection
            title={gt`Firmware Updates`}
            footer={gt`Checks GitHub Releases automatically when Tama3code connects and flashes verified firmware wirelessly over Bluetooth.`}
          >
            <SettingsSwitchRow
              label={gt`Auto-check`}
              subtitle={gt`Check and notify when Tama3code connects`}
              value={state.config.autoCheckFirmwareUpdates}
              onValueChange={(value) => {
                void setTamaAutoCheckFirmwareUpdates(value);
              }}
            />

            <View className="gap-3 border-t border-border/40 p-3.5">
              <View className="flex-row items-center justify-between gap-2">
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-medium text-foreground">
                    {firmware.deviceInfo
                      ? gt`Installed: v${{ version: firmware.deviceInfo.fw }}`
                      : isConnected
                        ? gt`Reading device firmware…`
                        : gt`Connect Tama3code to check firmware`}
                  </Text>
                  <Text className="text-xs text-foreground-muted">
                    {firmware.phase === "checking"
                      ? gt`Checking for updates…`
                      : firmware.phase === "up-to-date"
                        ? gt`Up to date`
                        : firmware.phase === "complete" && firmware.completedVersion
                          ? gt`Updated to v${{ version: firmware.completedVersion }}`
                          : firmware.availableUpdate
                            ? gt`v${{ version: firmware.availableUpdate.version }} available`
                            : firmware.deviceInfo
                              ? firmware.deviceInfo.ota
                                ? gt`Wireless BLE OTA ready (${{ slot: firmware.deviceInfo.slot }})`
                                : gt`Legacy flash layout (one-time USB flash needed for OTA)`
                              : gt`Wireless BLE OTA`}
                  </Text>
                </View>
                {firmware.phase === "checking" || isOtaBusy ? (
                  <AppActivityIndicator size="small" />
                ) : null}
              </View>

              {firmware.phase === "flashing" ? (
                <View className="gap-1.5">
                  <View className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <View
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${otaPercent}%` }}
                    />
                  </View>
                  <Text className="text-xs text-foreground-muted">
                    {otaSpeedLabel
                      ? gt`Flashing ${{ percent: otaPercent }}% · ${{ sent: formatBytes(firmware.bytesSent) }} / ${{ total: formatBytes(firmware.totalBytes) }} · ${{ speed: otaSpeedLabel }}`
                      : gt`Flashing ${{ percent: otaPercent }}% · ${{ sent: formatBytes(firmware.bytesSent) }} / ${{ total: formatBytes(firmware.totalBytes) }}`}
                  </Text>
                </View>
              ) : firmware.phase === "downloading" ? (
                <Text className="text-xs text-foreground-muted">
                  {gt`Downloading and verifying SHA-256…`}
                </Text>
              ) : firmware.phase === "verifying" ? (
                <Text className="text-xs text-foreground-muted">
                  {gt`Verifying firmware on Tama3code…`}
                </Text>
              ) : firmware.phase === "rebooting" ? (
                <Text className="text-xs text-foreground-muted">
                  {gt`Rebooting Tama3code into new firmware…`}
                </Text>
              ) : firmware.phase === "usb-required" && firmware.availableUpdate ? (
                <Text className="text-xs text-amber-400">
                  {gt`Flash v${{ version: firmware.availableUpdate.version }} once over USB to enable dual-OTA partitions. Future updates will install wirelessly from trine.`}
                </Text>
              ) : firmware.phase === "error" && firmware.errorMessage ? (
                <Text className="text-xs text-red-400">{firmware.errorMessage}</Text>
              ) : null}

              <View className="flex-row gap-2">
                {firmware.phase === "downloading" || firmware.phase === "flashing" ? (
                  <View className="flex-1">
                    <Button
                      fullWidth
                      tone="secondary"
                      label={gt`Cancel Update`}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        void abortTamaFirmwareUpdate();
                      }}
                    />
                  </View>
                ) : firmware.phase === "usb-required" && firmware.availableUpdate ? (
                  <View className="flex-1">
                    <Button
                      fullWidth
                      tone="primary"
                      label={gt`View Release`}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        void tryOpenExternalUrl(firmware.availableUpdate!.releasePageUrl);
                      }}
                    />
                  </View>
                ) : firmware.availableUpdate ? (
                  <>
                    <View className="flex-1">
                      <Button
                        fullWidth
                        tone="primary"
                        label={gt`Update to v${{ version: firmware.availableUpdate.version }}`}
                        disabled={!isConnected || isOtaBusy}
                        onPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                          void startTamaFirmwareUpdate();
                        }}
                      />
                    </View>
                    <View className="flex-1">
                      <Button
                        fullWidth
                        tone="secondary"
                        label={gt`Details`}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          showTamaFirmwareUpdateSheet();
                        }}
                      />
                    </View>
                  </>
                ) : (
                  <View className="flex-1">
                    <Button
                      fullWidth
                      tone="secondary"
                      label={gt`Check for Firmware Update`}
                      disabled={!isConnected || firmware.phase === "checking" || isOtaBusy}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        void checkForTamaFirmwareUpdate({ reason: "manual" });
                      }}
                    />
                  </View>
                )}
              </View>
            </View>
          </SettingsSection>
        ) : null}

        <SettingsSection
          title={gt`Voice Destination`}
          footer={gt`Choose where voice messages from Tama3code are sent when speaking outside a chat detail screen.`}
        >
          <View className="divide-y divide-border/40">
            <EnvironmentChoiceRow
              label={gt`Default Bot (trine)`}
              subtitle={
                threebotVoice.primaryBot
                  ? gt`Sends to ${{ name: threebotVoice.primaryBot.name }}`
                  : gt`No Bot configured yet. Falls back to latest chat.`
              }
              selected={state.config.targetThreadId === "bot"}
              onPress={() => {
                void Haptics.selectionAsync();
                void setTamaVoiceTarget("bot");
              }}
            />
            {threebotVoice.bots.length > 1
              ? threebotVoice.bots.map((bot) => (
                  <EnvironmentChoiceRow
                    key={`bot:${bot.slug}`}
                    label={gt`Bot: ${{ name: bot.name }}`}
                    subtitle={bot.primary ? gt`Primary Bot` : gt`Threebot Bot`}
                    selected={state.config.targetThreadId === `bot:${bot.slug}`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      void setTamaVoiceTarget(`bot:${bot.slug}`);
                    }}
                  />
                ))
              : null}
            <EnvironmentChoiceRow
              label={gt`Latest active chat (Auto)`}
              subtitle={gt`Most recently updated main thread across synced environments`}
              selected={state.config.targetThreadId === "latest"}
              onPress={() => {
                void Haptics.selectionAsync();
                void setTamaVoiceTarget("latest");
              }}
            />
            {state.recentThreads.slice(0, 5).map((thread) => {
              const subtitle =
                thread.e && thread.p
                  ? `${thread.e} · ${thread.p}`
                  : thread.e || thread.p || gt`Chat`;
              return (
                <EnvironmentChoiceRow
                  key={thread.id}
                  label={thread.t || gt`(untitled)`}
                  subtitle={subtitle}
                  selected={state.config.targetThreadId === thread.id}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void setTamaVoiceTarget(thread.id);
                  }}
                />
              );
            })}
          </View>
        </SettingsSection>

        <SettingsSection
          title={gt`Voice Model`}
          footer={gt`Choose which model runs voice prompts from Tama3code. Auto picks a strong model from the provider with the most quota headroom.`}
        >
          <View className="divide-y divide-border/40">
            <EnvironmentChoiceRow
              label={gt`Auto (Best available)`}
              subtitle={
                state.autoBestModel
                  ? state.autoBestModel.remainingPercent !== null
                    ? gt`Currently picks ${{ provider: state.autoBestModel.providerLabel }} ${{ model: state.autoBestModel.label }} (${{ percent: state.autoBestModel.remainingPercent }}% left)`
                    : gt`Currently picks ${{ provider: state.autoBestModel.providerLabel }} ${{ model: state.autoBestModel.label }}`
                  : gt`Automatically selects the best model with available quota`
              }
              selected={state.config.voiceModelSelection === "auto"}
              onPress={() => {
                void Haptics.selectionAsync();
                void setTamaVoiceModel("auto");
              }}
            />
            <EnvironmentChoiceRow
              label={gt`Thread default`}
              subtitle={gt`Keep the target chat or Bot's existing model`}
              selected={state.config.voiceModelSelection === "thread"}
              onPress={() => {
                void Haptics.selectionAsync();
                void setTamaVoiceModel("thread");
              }}
            />
            {state.modelChoices.map((choice) => {
              const subtitle =
                choice.remainingPercent !== null
                  ? gt`${{ provider: choice.providerLabel }} · ${{ percent: choice.remainingPercent }}% left`
                  : choice.providerLabel;
              return (
                <EnvironmentChoiceRow
                  key={choice.id}
                  label={choice.label}
                  subtitle={subtitle}
                  selected={state.config.voiceModelSelection === choice.id}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void setTamaVoiceModel(choice.id);
                  }}
                />
              );
            })}
          </View>
        </SettingsSection>

        <SettingsSection
          title={gt`Synced Environment`}
          footer={gt`Choose which T3 Code environment feeds usage limits, chats, and pull requests to Tama3code.`}
        >
          <View className="divide-y divide-border/40">
            <EnvironmentChoiceRow
              label={gt`All connected environments (Auto)`}
              subtitle={gt`Aggregates limits, recent chats, and open PRs across connected machines`}
              selected={state.config.environmentId === null}
              onPress={() => {
                void Haptics.selectionAsync();
                void setTamaEnvironmentScope(null);
              }}
            />
            {environments.map((env) => (
              <EnvironmentChoiceRow
                key={env.environmentId}
                label={env.label}
                subtitle={env.connected ? gt`Connected` : gt`Offline`}
                selected={state.config.environmentId === env.environmentId}
                onPress={() => {
                  void Haptics.selectionAsync();
                  void setTamaEnvironmentScope(env.environmentId as EnvironmentId);
                }}
              />
            ))}
          </View>
        </SettingsSection>

        {isAndroid ? (
          <SettingsSection
            title={gt`Connection`}
            footer={gt`Background keep-alive uses a silent notification so Tama3code keeps receiving agent updates even when your phone screen is off.`}
          >
            <SettingsSwitchRow
              label={gt`Auto-reconnect`}
              subtitle={gt`Automatically reconnect to your saved Tama3code when nearby`}
              value={state.config.autoReconnect}
              onValueChange={(value) => {
                void setTamaAutoReconnect(value);
              }}
            />
            <SettingsSwitchRow
              label={gt`Keep connected in background`}
              subtitle={gt`Run a silent Android foreground service while linked`}
              value={state.config.keepAliveInBackground}
              onValueChange={(value) => {
                void setTamaKeepAliveInBackground(value);
              }}
            />
          </SettingsSection>
        ) : null}

        {isAndroid && hasSavedDevice ? (
          <SettingsSection title={gt`Actions`}>
            <View className="flex-row gap-2 p-3.5">
              <View className="flex-1">
                <Button
                  fullWidth
                  label={gt`Sync Now`}
                  tone="secondary"
                  disabled={!isConnected}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void syncTamaNow(true);
                  }}
                />
              </View>
              <View className="flex-1">
                <Button
                  fullWidth
                  label={gt`Forget Device`}
                  tone="danger"
                  onPress={() => {
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                    void forgetTamaDevice();
                  }}
                />
              </View>
            </View>
          </SettingsSection>
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}

function EnvironmentChoiceRow(props: {
  readonly label: string;
  readonly subtitle: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: props.selected }}
      className="flex-row items-center justify-between px-4 py-3"
      onPress={props.onPress}
    >
      <View className="flex-1 pr-3">
        <Text className="text-sm font-medium text-foreground">{props.label}</Text>
        <Text className="text-xs text-foreground-muted">{props.subtitle}</Text>
      </View>
      <View
        className={cn(
          "h-5 w-5 items-center justify-center rounded-full border",
          props.selected ? "border-primary bg-primary" : "border-foreground-muted/50",
        )}
      >
        {props.selected ? <View className="h-2 w-2 rounded-full bg-white" /> : null}
      </View>
    </Pressable>
  );
}
