import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, type TextInputInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import {
  AppText as Text,
  AppTextInput,
  PLAIN_INPUT_CLASS_NAME,
  PLAIN_INPUT_LINE_STYLE,
} from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SecretTextInput } from "../../components/ui/SecretTextInput";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { resetRootStack, rootStackState } from "../../lib/root-stack-reset";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import type { TestMobileProviderConnectionResult } from "./llmStreamClient";
import {
  openMobileHostAccessibilitySettings,
  refreshMobileHostRuntimeStatus,
  regenerateMobileHostPairingCode,
  saveMobileHostProviderConfig,
  setMobileHostEnabled,
  setMobileHostLanServerEnabled,
  setMobileHostPhoneAutomation,
  testMobileHostProvider,
  updateMobileHostDeviceMeta,
  useMobileHostState,
  type MobileHostLanPairingUrl,
} from "./mobileHostController";
import { QrCodeSvg } from "./QrCodeSvg";
import {
  MOBILE_HOST_MODEL_PRESETS,
  MOBILE_HOST_PROVIDER_IDS,
  MOBILE_HOST_PROVIDER_META,
  getMobileHostSelectedModelSlug,
  isMobileHostProviderConfigured,
  type MobileHostApprovalMode,
  type MobileHostDeviceKind,
  type MobileHostProviderConfig,
  type MobileHostProviderId,
} from "./types";

const PROVIDER_DISPLAY_LABELS: Readonly<Record<MobileHostProviderId, string | Msg>> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic",
  openrouter: "OpenRouter",
  custom: msg("Custom (OpenAI-compatible)"),
};

async function copyUrlWithHaptics(url: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(url);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    return true;
  } catch {
    return false;
  }
}

function parsePortNumber(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function SettingsMobileHostRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList>>();
  const insets = useSafeAreaInsets();
  const isDark = useAppearancePreferences().themeAppearance === "dark";
  const host = useMobileHostState();

  const [deviceNameDraft, setDeviceNameDraft] = useState<string | null>(null);
  const [portDraft, setPortDraft] = useState<string | null>(null);
  const [expandedProvider, setExpandedProvider] = useState<MobileHostProviderId | null>(null);
  const [copiedIp, setCopiedIp] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const portInputRef = useRef<TextInputInstance | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes native Accessibility, network, and server status when opening this settings screen
  useEffect(() => {
    void refreshMobileHostRuntimeStatus();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the copy feedback timer and tracks unmount so async callbacks do not update an unmounted screen
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const deviceNameValue = deviceNameDraft ?? host.config.deviceName;
  const portValue = portDraft ?? String(host.config.port);

  const enabled = host.config.enabled;
  const isAndroid = Platform.OS === "android";
  const lanRunning = host.serverStatus.running;
  const activePort = host.serverStatus.port || host.config.port;
  const deviceIcon = host.config.deviceKind === "tablet" ? "ipad" : "iphone";
  const emeraldColor = isDark ? "#34d399" : "#059669";
  const amberColor = isDark ? "#fbbf24" : "#d97706";

  const commitDeviceName = (rawValue: string) => {
    const trimmed = rawValue.trim();
    setDeviceNameDraft(null);
    if (!trimmed) return;
    if (trimmed !== host.config.deviceName) {
      void updateMobileHostDeviceMeta({ deviceName: trimmed });
    }
  };

  const commitPortChange = (rawValue: string) => {
    const parsed = parsePortNumber(rawValue, host.config.port);
    setPortDraft(null);
    if (parsed !== host.config.port) {
      void setMobileHostLanServerEnabled(host.config.remoteAccessEnabled || lanRunning, parsed);
    }
  };

  const handleCopyPairingUrl = (entry: MobileHostLanPairingUrl) => {
    void copyUrlWithHaptics(entry.url).then((ok) => {
      if (!ok || !mountedRef.current) return;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
      setCopiedIp(entry.ip);
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedIp((current) => (current === entry.ip ? null : current));
      }, 2000);
    });
  };

  const handleStartChatting = () => {
    const state = rootStackState(navigation);
    const hasWelcome = state?.routes.some((route) => route.name === "Welcome") ?? false;
    if (hasWelcome) {
      resetRootStack(navigation, (current) => {
        const home = current.routes.find((route) => route.name === "Home") ?? { name: "Home" };
        const routes = [home, { name: "NewTaskProject" as const }];
        return { ...current, index: routes.length - 1, routes };
      });
      return;
    }
    navigation.navigate("NewTaskProject");
  };

  const handleRegenerateCodePress = () => {
    void Dialog.confirm({
      title: gt`Regenerate pairing code?`,
      message: gt`Existing paired devices stay connected, but the current QR code and pairing links will stop working.`,
      confirmText: gt`Regenerate`,
      onConfirm: () => {
        void regenerateMobileHostPairingCode();
      },
    });
  };

  const approvalDescription =
    host.config.approvalMode === "smart"
      ? gt`Asks for confirmation before sending messages, buying, deleting, or uninstalling.`
      : host.config.approvalMode === "always"
        ? gt`Asks for confirmation before every tap, text input, or app launch.`
        : gt`Runs phone control actions automatically without confirmation prompts.`;

  const heroContent = (
    <View className="gap-3.5 p-4">
      <View className="flex-row items-center gap-3">
        <View className="size-11 items-center justify-center rounded-2xl bg-subtle">
          <SymbolView
            name={deviceIcon}
            size={22}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <Text
              className="min-w-0 flex-shrink text-lg font-t3-bold text-foreground"
              numberOfLines={1}
            >
              {host.config.deviceName}
            </Text>
            <View
              className="rounded-full px-2.5 py-0.5"
              style={{
                backgroundColor: enabled
                  ? isDark
                    ? "rgba(52, 211, 153, 0.18)"
                    : "rgba(5, 150, 105, 0.14)"
                  : isDark
                    ? "rgba(255, 255, 255, 0.10)"
                    : "rgba(15, 23, 42, 0.08)",
              }}
            >
              <Text
                textRole="caption"
                className="font-t3-semibold"
                style={{ color: enabled ? emeraldColor : undefined }}
              >
                {enabled ? gt`Active` : gt`Off`}
              </Text>
            </View>
          </View>
          <Text textRole="footnote" className="text-foreground-muted">
            {enabled
              ? gt`Running on-device environment locally`
              : gt`Turn on to chat and run tools directly on this device`}
          </Text>
        </View>
        <ThemedSwitch
          accessibilityLabel={gt`Enable on-device hosting`}
          disabled={host.busy}
          value={enabled}
          onValueChange={(next) => {
            void setMobileHostEnabled(next);
          }}
        />
      </View>

      <View className="flex-row flex-wrap items-center gap-2">
        <StatusChip
          icon="key"
          label={
            host.configuredProviderCount > 0
              ? gt`${plural(
                  { count: host.configuredProviderCount },
                  {
                    one: part`${{ count: host.configuredProviderCount }} provider ready`,
                    other: part`${{ count: host.configuredProviderCount }} providers ready`,
                  },
                )}`
              : gt`No providers yet`
          }
          tone={host.configuredProviderCount > 0 ? "success" : "muted"}
          isDark={isDark}
        />
        {isAndroid ? (
          <StatusChip
            icon={host.accessibilityEnabled ? "checkmark.shield" : "hand.raised"}
            label={host.accessibilityEnabled ? gt`Phone control ready` : gt`Accessibility off`}
            tone={host.accessibilityEnabled ? "success" : "warning"}
            isDark={isDark}
          />
        ) : null}
        {isAndroid && lanRunning ? (
          <StatusChip
            icon="wifi"
            label={gt`LAN :${{ port: activePort }}`}
            tone="success"
            isDark={isDark}
          />
        ) : null}
      </View>

      {host.error ? (
        <Text textRole="footnote" className="text-danger-foreground">
          {host.error}
        </Text>
      ) : null}

      {enabled && host.configuredProviderCount > 0 ? (
        <View className="pt-0.5">
          <Button
            size="compact"
            tone="primary"
            icon="plus.bubble"
            label={gt`Start chatting`}
            onPress={handleStartChatting}
          />
        </View>
      ) : null}
    </View>
  );

  return (
    <SettingsScreen title={gt`This device`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 20) + 24,
        }}
      >
        {Platform.OS === "android" || Platform.OS === "ios" ? (
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="wallpaper"
            cornerRadius={26}
            blurRadius={22}
            refraction={0.22}
            className="overflow-hidden"
          >
            {heroContent}
          </GlassSurface>
        ) : (
          <View className="overflow-hidden rounded-[26px] bg-grouped-card">{heroContent}</View>
        )}

        <SettingsSection title={gt`Device identity`} separated>
          <ListInputRow
            label={gt`Name`}
            accessibilityLabel={gt`Device name`}
            placeholder={gt`My phone`}
            value={deviceNameValue}
            onChangeText={setDeviceNameDraft}
            onSubmit={commitDeviceName}
            onEndEditing={commitDeviceName}
            returnKeyType="done"
          />
          <View className="gap-2.5 px-4 py-3.5">
            <Text textRole="body" className="text-foreground">
              {gt`Device type`}
            </Text>
            <SegmentedControl<MobileHostDeviceKind>
              variant="card"
              size="compact"
              selected={host.config.deviceKind}
              options={[
                { value: "phone", label: gt({ context: "machine type" })`Phone` },
                { value: "tablet", label: gt({ context: "machine type" })`Tablet` },
              ]}
              onSelect={(deviceKind) => {
                void updateMobileHostDeviceMeta({ deviceKind });
              }}
            />
          </View>
        </SettingsSection>

        <SettingsSection
          title={gt`AI providers`}
          footer={gt`Direct API keys are stored encrypted on this device so you can chat without a computer.`}
          separated
        >
          {MOBILE_HOST_PROVIDER_IDS.map((providerId) => (
            <ProviderConfigRow
              key={providerId}
              providerId={providerId}
              config={host.config.providers[providerId]}
              hasSavedKey={host.apiKeyPresence[providerId]}
              expanded={expandedProvider === providerId}
              isDark={isDark}
              onToggleExpand={() =>
                setExpandedProvider((current) => (current === providerId ? null : providerId))
              }
            />
          ))}
        </SettingsSection>

        <SettingsSection title={gt`Phone control`} separated>
          {isAndroid ? (
            <>
              <View className="gap-2.5 px-4 py-3.5">
                <View className="flex-row items-center gap-3">
                  <View className="size-6 items-center justify-center">
                    <SymbolView
                      name={
                        host.accessibilityEnabled
                          ? "checkmark.circle.fill"
                          : "exclamationmark.triangle"
                      }
                      size={20}
                      tintColor={host.accessibilityEnabled ? emeraldColor : amberColor}
                      type="monochrome"
                    />
                  </View>
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text textRole="body" className="text-foreground">
                      {gt`Accessibility service`}
                    </Text>
                    <Text textRole="footnote" className="text-foreground-muted">
                      {host.accessibilityEnabled ? gt`Enabled` : gt`Not enabled`}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open Accessibility settings`}
                    onPress={() => {
                      void openMobileHostAccessibilitySettings();
                    }}
                    className="min-h-[34px] items-center justify-center rounded-full border border-border-subtle bg-subtle px-3.5 py-1.5 active:opacity-75"
                  >
                    <Text textRole="caption" className="font-t3-semibold text-foreground">
                      {gt`Open settings`}
                    </Text>
                  </Pressable>
                </View>
                <Text textRole="footnote" className="leading-relaxed text-foreground-muted">
                  {gt`Enable GlassCode Phone Control in Android Accessibility settings so the agent can read screens, capture screenshots, and tap controls.`}
                </Text>
              </View>
              <SettingsSwitchRow
                label={gt`Enable phone control tools`}
                subtitle={gt`Expose screen inspection, screenshots, taps, and app launch tools to agents running on this device.`}
                value={host.config.phoneAutomationEnabled}
                onValueChange={(nextEnabled) => {
                  void setMobileHostPhoneAutomation({ enabled: nextEnabled });
                }}
              />
              <View className="gap-2.5 px-4 py-3.5">
                <Text textRole="body" className="text-foreground">
                  {gt`Action safety`}
                </Text>
                <SegmentedControl<MobileHostApprovalMode>
                  variant="card"
                  size="compact"
                  selected={host.config.approvalMode}
                  options={[
                    { value: "smart", label: gt({ context: "phone control safety mode" })`Smart` },
                    { value: "always", label: gt`Always ask` },
                    { value: "auto", label: gt({ context: "phone control safety mode" })`Auto` },
                  ]}
                  onSelect={(approvalMode) => {
                    void setMobileHostPhoneAutomation({ approvalMode });
                  }}
                />
                <Text textRole="footnote" className="leading-relaxed text-foreground-muted">
                  {approvalDescription}
                </Text>
              </View>
            </>
          ) : (
            <View className="flex-row items-start gap-3 px-4 py-3.5">
              <View className="mt-0.5 size-6 items-center justify-center">
                <SymbolView
                  name="info.circle"
                  size={20}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </View>
              <Text
                textRole="footnote"
                className="min-w-0 flex-1 leading-relaxed text-foreground-muted"
              >
                {gt`On-device chat and opening URLs work natively on iOS. Cross-app screen automation is restricted by iOS and requires Android.`}
              </Text>
            </View>
          )}
        </SettingsSection>

        <SettingsSection
          title={gt`Share over LAN and Tailscale`}
          footer={
            isAndroid
              ? gt`A persistent Android notification keeps the server active in the background and includes a quick Stop button.`
              : undefined
          }
          separated
        >
          {isAndroid ? (
            <>
              <SettingsSwitchRow
                label={gt`Host server (LAN / Tailscale)`}
                subtitle={
                  lanRunning
                    ? gt`Running on port ${{ port: activePort }} · ${plural(
                        { count: host.serverStatus.clientCount },
                        {
                          one: part`${{ count: host.serverStatus.clientCount }} client connected`,
                          other: part`${{ count: host.serverStatus.clientCount }} clients connected`,
                        },
                      )}`
                    : gt`Let another phone, iPad, Mac, or PC pair with this device over Wi-Fi or Tailscale.`
                }
                disabled={host.busy}
                value={lanRunning || host.config.remoteAccessEnabled}
                onValueChange={(nextEnabled) => {
                  const targetPort = parsePortNumber(portValue, host.config.port);
                  setPortDraft(null);
                  void setMobileHostLanServerEnabled(nextEnabled, targetPort);
                }}
              />
              <Pressable
                accessible={false}
                onPress={() => portInputRef.current?.focus()}
                className="min-h-14 flex-row items-center gap-3 px-4 py-3"
              >
                <Text
                  textRole="body"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  className="w-28 text-foreground"
                >
                  {gt`Port`}
                </Text>
                <AppTextInput
                  ref={portInputRef}
                  accessibilityLabel={gt`Server port`}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect={false}
                  importantForAutofill="no"
                  spellCheck={false}
                  textContentType="none"
                  keyboardType="number-pad"
                  placeholder="3774"
                  value={portValue}
                  onChangeText={setPortDraft}
                  onSubmitEditing={(event) => commitPortChange(event.nativeEvent.text)}
                  onEndEditing={(event) => commitPortChange(event.nativeEvent.text)}
                  returnKeyType="done"
                  className={cn(PLAIN_INPUT_CLASS_NAME, "flex-1")}
                  style={PLAIN_INPUT_LINE_STYLE}
                  textAlignVertical="center"
                />
              </Pressable>
              {lanRunning ? (
                host.primaryPairingUrl ? (
                  <View className="gap-4 px-4 py-4">
                    <QrCodeSvg
                      value={host.primaryPairingUrl}
                      size={200}
                      accessibilityLabel={gt`Pairing QR code for this device`}
                    />
                    <Text
                      textRole="footnote"
                      className="text-center leading-relaxed text-foreground-muted"
                    >
                      {gt`Scan from another phone, iPad, Mac, or PC in Add Environment.`}
                    </Text>

                    <View className="gap-2.5">
                      {host.lanPairingUrls.map((entry) => {
                        const copied = copiedIp === entry.ip;
                        return (
                          <View
                            key={`${entry.kind}:${entry.ip}`}
                            className="flex-row items-center gap-3 rounded-2xl border border-border-subtle bg-subtle px-3.5 py-2.5"
                          >
                            <View className="min-w-0 flex-1 gap-0.5">
                              <Text textRole="caption" className="font-t3-bold text-foreground">
                                {entry.kind === "tailscale" ? gt`Tailscale` : gt`LAN`}
                              </Text>
                              <Text
                                textRole="footnote"
                                className="text-foreground-muted"
                                numberOfLines={1}
                                ellipsizeMode="middle"
                                selectable
                              >
                                {`http://${entry.ip}:${activePort}`}
                              </Text>
                            </View>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={gt`Copy ${{ network: entry.kind === "tailscale" ? gt`Tailscale` : gt`LAN` }} pairing link`}
                              onPress={() => handleCopyPairingUrl(entry)}
                              className="min-h-[34px] flex-row items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 active:opacity-75"
                            >
                              <SymbolView
                                name={copied ? "checkmark" : "doc.on.doc"}
                                size={13}
                                tintColorClassName="accent-primary-foreground"
                                type="monochrome"
                              />
                              <Text
                                textRole="caption"
                                className="font-t3-semibold text-primary-foreground"
                              >
                                {copied ? gt`Copied` : gt`Copy link`}
                              </Text>
                            </Pressable>
                          </View>
                        );
                      })}
                    </View>

                    <View className="flex-row items-center justify-between gap-3 pt-1">
                      <View className="min-w-0 flex-1">
                        <Text textRole="caption" className="text-foreground-muted">
                          {gt`Pairing code`}
                        </Text>
                        <Text
                          textRole="footnote"
                          className="font-t3-semibold text-foreground"
                          selectable
                        >
                          {host.config.pairingCode}
                        </Text>
                      </View>
                      <Button
                        size="compact"
                        tone="secondary"
                        icon="arrow.clockwise"
                        label={gt`Regenerate code`}
                        onPress={handleRegenerateCodePress}
                      />
                    </View>
                  </View>
                ) : (
                  <View className="flex-row items-start gap-3 px-4 py-3.5">
                    <View className="mt-0.5 size-6 items-center justify-center">
                      <SymbolView
                        name="wifi.slash"
                        size={19}
                        tintColorClassName="accent-warning-foreground"
                        type="monochrome"
                      />
                    </View>
                    <Text
                      textRole="footnote"
                      className="min-w-0 flex-1 leading-relaxed text-foreground-muted"
                    >
                      {gt`Connect to Wi-Fi or turn on Tailscale to share this device on your network.`}
                    </Text>
                  </View>
                )
              ) : null}
            </>
          ) : (
            <View className="flex-row items-start gap-3 px-4 py-3.5">
              <View className="mt-0.5 size-6 items-center justify-center">
                <SymbolView
                  name="info.circle"
                  size={20}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </View>
              <Text
                textRole="footnote"
                className="min-w-0 flex-1 leading-relaxed text-foreground-muted"
              >
                {gt`On-device loopback works locally on iOS. Background LAN and Tailscale server hosting requires Android.`}
              </Text>
            </View>
          )}
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

function StatusChip(props: {
  readonly icon: "key" | "checkmark.shield" | "hand.raised" | "wifi";
  readonly label: string;
  readonly tone: "success" | "warning" | "muted";
  readonly isDark: boolean;
}) {
  const accentColor =
    props.tone === "success"
      ? props.isDark
        ? "#34d399"
        : "#059669"
      : props.tone === "warning"
        ? props.isDark
          ? "#fbbf24"
          : "#d97706"
        : undefined;
  const chipBg =
    props.tone === "success"
      ? props.isDark
        ? "rgba(52, 211, 153, 0.14)"
        : "rgba(5, 150, 105, 0.12)"
      : props.tone === "warning"
        ? props.isDark
          ? "rgba(251, 191, 36, 0.15)"
          : "rgba(217, 119, 6, 0.12)"
        : props.isDark
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(15, 23, 42, 0.06)";

  return (
    <View
      className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
      style={{ backgroundColor: chipBg }}
    >
      <SymbolView
        name={props.icon}
        size={13}
        tintColor={accentColor}
        tintColorClassName={accentColor ? undefined : "accent-foreground-muted"}
        type="monochrome"
      />
      <Text
        textRole="caption"
        className="font-t3-medium text-foreground-muted"
        style={accentColor ? { color: accentColor } : undefined}
      >
        {props.label}
      </Text>
    </View>
  );
}

function ProviderConfigRow(props: {
  readonly providerId: MobileHostProviderId;
  readonly config: MobileHostProviderConfig;
  readonly hasSavedKey: boolean;
  readonly expanded: boolean;
  readonly isDark: boolean;
  readonly onToggleExpand: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const meta = MOBILE_HOST_PROVIDER_META[props.providerId];
  const presets = MOBILE_HOST_MODEL_PRESETS[props.providerId];
  const configured = isMobileHostProviderConfigured(props.config);
  const selectedModel = getMobileHostSelectedModelSlug(props.config);
  const displayName = m(PROVIDER_DISPLAY_LABELS[props.providerId]);

  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState<string | null>(null);
  const [customModelDraft, setCustomModelDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestMobileProviderConnectionResult | null>(null);

  const baseUrlValue = baseUrlDraft ?? props.config.baseUrl ?? meta.defaultBaseUrl;
  const customModelValue = customModelDraft ?? props.config.customModel ?? "";

  const emeraldColor = props.isDark ? "#34d399" : "#059669";

  const handleSave = () => {
    if (saving) return;
    setSaving(true);
    setTestResult(null);
    const trimmedKey = apiKeyDraft.trim();
    const trimmedUrl = baseUrlValue.trim();
    const trimmedModel = customModelValue.trim();
    void saveMobileHostProviderConfig(props.providerId, {
      ...(trimmedKey.length > 0 ? { apiKey: trimmedKey } : {}),
      baseUrl: trimmedUrl,
      customModelSlug: trimmedModel,
    }).finally(() => {
      setApiKeyDraft("");
      setBaseUrlDraft(null);
      setCustomModelDraft(null);
      setSaving(false);
    });
  };

  const handleClearKey = () => {
    if (saving) return;
    setSaving(true);
    setTestResult(null);
    void saveMobileHostProviderConfig(props.providerId, { clearApiKey: true }).finally(() => {
      setApiKeyDraft("");
      setSaving(false);
    });
  };

  const handleSelectPreset = (slug: string) => {
    setCustomModelDraft(null);
    setTestResult(null);
    void saveMobileHostProviderConfig(props.providerId, { defaultModel: slug });
  };

  const handleTest = () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    const trimmedKey = apiKeyDraft.trim();
    const trimmedUrl = baseUrlValue.trim();
    const trimmedModel = customModelValue.trim();
    void testMobileHostProvider(props.providerId, {
      ...(trimmedKey.length > 0 ? { apiKey: trimmedKey } : {}),
      ...(trimmedUrl.length > 0 ? { baseUrl: trimmedUrl } : {}),
      ...(trimmedModel.length > 0 ? { model: trimmedModel } : {}),
    })
      .then((result) => {
        setTestResult(result);
      })
      .finally(() => {
        setTesting(false);
      });
  };

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          props.expanded
            ? gt`Collapse ${{ provider: displayName }}`
            : gt`Configure ${{ provider: displayName }}`
        }
        accessibilityState={{ expanded: props.expanded }}
        onPress={props.onToggleExpand}
        className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:opacity-70"
      >
        <View
          style={{
            width: 10,
            height: 10,
            borderRadius: 5,
            backgroundColor: meta.accentColor,
          }}
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="font-t3-medium text-foreground" numberOfLines={1}>
            {displayName}
          </Text>
          <Text textRole="caption" className="text-foreground-muted" numberOfLines={1}>
            {selectedModel}
          </Text>
        </View>
        <View
          className="rounded-full px-2.5 py-0.5"
          style={{
            backgroundColor: configured
              ? props.isDark
                ? "rgba(52, 211, 153, 0.16)"
                : "rgba(5, 150, 105, 0.12)"
              : props.isDark
                ? "rgba(255, 255, 255, 0.08)"
                : "rgba(15, 23, 42, 0.06)",
          }}
        >
          <Text
            textRole="caption"
            className="font-t3-semibold text-foreground-muted"
            style={configured ? { color: emeraldColor } : undefined}
          >
            {configured ? gt`Ready` : gt`Not set`}
          </Text>
        </View>
        <View style={{ transform: [{ rotate: props.expanded ? "180deg" : "0deg" }] }}>
          <SymbolView
            name="chevron.down"
            size={13}
            tintColorClassName="accent-chevron"
            type="monochrome"
            weight="semibold"
          />
        </View>
      </Pressable>

      {props.expanded ? (
        <View className="gap-3.5 px-4 pb-4 pt-1">
          <View className="bg-border-subtle" style={{ height: StyleSheet.hairlineWidth }} />

          <View className="gap-1.5">
            <View className="flex-row items-center justify-between gap-2">
              <Text textRole="caption" className="font-t3-semibold text-foreground-muted">
                {props.providerId === "custom" ? gt`API key (optional)` : gt`API key`}
              </Text>
              {props.hasSavedKey ? (
                <Text textRole="caption" style={{ color: emeraldColor }}>
                  {gt`Saved in secure storage`}
                </Text>
              ) : null}
            </View>
            <SecretTextInput
              accessibilityLabel={gt`${{ provider: displayName }} API key`}
              placeholder={props.hasSavedKey ? gt`Saved in secure storage` : gt`Paste API key`}
              value={apiKeyDraft}
              editable={!saving}
              onChangeText={(next) => {
                setApiKeyDraft(next);
                setTestResult(null);
              }}
              saving={saving}
              onSubmitEditing={handleSave}
            />
          </View>

          <View className="gap-1.5">
            <Text textRole="caption" className="font-t3-semibold text-foreground-muted">
              {props.providerId === "custom" ? gt`Base URL` : gt`Base URL (optional)`}
            </Text>
            <AppTextInput
              accessibilityLabel={gt`${{ provider: displayName }} base URL`}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder={meta.defaultBaseUrl}
              value={baseUrlValue}
              onChangeText={(next) => {
                setBaseUrlDraft(next);
                setTestResult(null);
              }}
              onSubmitEditing={handleSave}
            />
          </View>

          {props.providerId !== "custom" ? (
            <View className="gap-2">
              <Text textRole="caption" className="font-t3-semibold text-foreground-muted">
                {gt`Default model`}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {presets.map((preset) => {
                  const active = selectedModel === preset.slug;
                  return (
                    <Pressable
                      key={preset.slug}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => handleSelectPreset(preset.slug)}
                      className={cn(
                        "rounded-full border px-3 py-1.5 active:opacity-75",
                        active ? "border-primary bg-primary" : "border-border-subtle bg-subtle",
                      )}
                    >
                      <Text
                        textRole="caption"
                        className={cn(
                          "font-t3-medium",
                          active ? "text-primary-foreground" : "text-foreground",
                        )}
                      >
                        {preset.shortName ?? preset.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View className="gap-1.5">
            <Text textRole="caption" className="font-t3-semibold text-foreground-muted">
              {gt`Custom model ID`}
            </Text>
            <AppTextInput
              accessibilityLabel={gt`${{ provider: displayName }} custom model ID`}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={selectedModel || gt`Enter model ID`}
              value={customModelValue}
              onChangeText={(next) => {
                setCustomModelDraft(next);
                setTestResult(null);
              }}
              onSubmitEditing={handleSave}
            />
          </View>

          <View className="flex-row flex-wrap items-center gap-2 pt-0.5">
            <Button
              size="compact"
              tone="primary"
              loading={saving}
              label={gt`Save`}
              onPress={handleSave}
            />
            <Button
              size="compact"
              tone="secondary"
              loading={testing}
              label={testing ? gt`Testing…` : gt`Test connection`}
              onPress={handleTest}
            />
            {props.hasSavedKey ? (
              <Button
                size="compact"
                tone="danger"
                disabled={saving}
                label={gt`Clear`}
                onPress={handleClearKey}
              />
            ) : null}
          </View>

          {testResult ? (
            <View className="flex-row items-start gap-2 pt-0.5">
              <View className="mt-0.5">
                <SymbolView
                  name={testResult.ok ? "checkmark.circle.fill" : "exclamationmark.circle"}
                  size={16}
                  tintColor={testResult.ok ? emeraldColor : undefined}
                  tintColorClassName={testResult.ok ? undefined : "accent-danger-foreground"}
                  type="monochrome"
                />
              </View>
              <Text
                selectable
                textRole="footnote"
                className={cn(
                  "min-w-0 flex-1",
                  testResult.ok ? "text-foreground" : "text-danger-foreground",
                )}
                style={testResult.ok ? { color: emeraldColor } : undefined}
              >
                {testResult.ok
                  ? gt`Connected · ${{ ms: testResult.latencyMs }} ms`
                  : testResult.error}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
