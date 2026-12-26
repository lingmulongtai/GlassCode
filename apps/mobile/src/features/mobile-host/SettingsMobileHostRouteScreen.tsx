import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, type TextInputInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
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
  cancelMobileHostProviderOAuth,
  completeMobileHostProviderOAuthCode,
  openMobileHostAccessibilitySettings,
  refreshMobileHostRuntimeStatus,
  regenerateMobileHostPairingCode,
  saveMobileHostProviderConfig,
  setMobileHostEnabled,
  setMobileHostLanServerEnabled,
  setMobileHostPhoneAutomation,
  signOutMobileHostProviderOAuth,
  startMobileHostProviderOAuth,
  testMobileHostProvider,
  updateMobileHostDeviceMeta,
  useMobileHostState,
  type MobileHostActiveOAuthFlow,
  type MobileHostLanPairingUrl,
} from "./mobileHostController";
import { QrCodeSvg } from "./QrCodeSvg";
import {
  MOBILE_HOST_PROVIDER_IDS,
  MOBILE_HOST_PROVIDER_META,
  getMobileHostEffectiveAuthMode,
  getMobileHostSelectedModelSlug,
  hasMobileHostOAuthCredential,
  isMobileHostProviderConfigured,
  resolveMobileHostProviderModels,
  type MobileHostApprovalMode,
  type MobileHostAuthMode,
  type MobileHostDeviceKind,
  type MobileHostProviderConfig,
  type MobileHostProviderId,
} from "./types";

const MAX_VISIBLE_MODEL_CHIPS = 12;

const PROVIDER_DISPLAY_LABELS: Readonly<Record<MobileHostProviderId, string | Msg>> = {
  openai: "OpenAI / ChatGPT",
  anthropic: "Anthropic Claude",
  copilot: "GitHub Copilot",
  gemini: "Google Gemini",
  xai: "xAI Grok",
  kimi: "Kimi Code",
  openrouter: "OpenRouter",
  custom: msg("Custom (OpenAI-compatible)"),
};

async function copyTextWithHaptics(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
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
    void copyTextWithHaptics(entry.url).then((ok) => {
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
          footer={gt`Connect AI subscriptions (ChatGPT, Claude, Copilot, SuperGrok, Kimi, OpenRouter) or direct API keys. Credentials stay encrypted on this device.`}
          separated
        >
          {MOBILE_HOST_PROVIDER_IDS.map((providerId) => (
            <ProviderConfigRow
              key={providerId}
              providerId={providerId}
              config={host.config.providers[providerId]}
              hasSavedKey={host.apiKeyPresence[providerId]}
              hasSavedOAuth={host.oauthPresence[providerId]}
              activeOAuthFlow={
                host.activeOAuthFlow?.providerId === providerId ? host.activeOAuthFlow : null
              }
              oauthError={
                host.oauthError?.providerId === providerId ? host.oauthError.message : null
              }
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
                          className="font-mono font-t3-semibold text-foreground"
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.75}
                          selectable
                        >
                          {host.config.pairingCode}
                        </Text>
                      </View>
                      <View className="shrink-0">
                        <Button
                          size="compact"
                          tone="secondary"
                          icon="arrow.clockwise"
                          label={gt`Regenerate code`}
                          onPress={handleRegenerateCodePress}
                        />
                      </View>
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
  readonly hasSavedOAuth: boolean;
  readonly activeOAuthFlow: MobileHostActiveOAuthFlow | null;
  readonly oauthError: string | null;
  readonly expanded: boolean;
  readonly isDark: boolean;
  readonly onToggleExpand: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const meta = MOBILE_HOST_PROVIDER_META[props.providerId];
  const effectiveAuthMode = getMobileHostEffectiveAuthMode(props.config);
  const configured = isMobileHostProviderConfigured(props.config);
  const hasOAuth = props.hasSavedOAuth || hasMobileHostOAuthCredential(props.config);
  const configuredViaOAuth = configured && effectiveAuthMode === "oauth" && hasOAuth;
  const displayName = m(PROVIDER_DISPLAY_LABELS[props.providerId]);

  const [authModeOverride, setAuthModeOverride] = useState<MobileHostAuthMode | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState<string | null>(null);
  const [customModelDraft, setCustomModelDraft] = useState<string | null>(null);
  const [enterpriseDomainDraft, setEnterpriseDomainDraft] = useState("");
  const [pkceCodeDraft, setPkceCodeDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [oauthStarting, setOauthStarting] = useState(false);
  const [oauthSubmitting, setOauthSubmitting] = useState(false);
  const [oauthSigningOut, setOauthSigningOut] = useState(false);
  const [localOAuthError, setLocalOAuthError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestMobileProviderConnectionResult | null>(null);

  const defaultUnconfiguredMode: MobileHostAuthMode =
    meta.supportsOAuth && !props.hasSavedKey && props.config.authMode === undefined
      ? "oauth"
      : effectiveAuthMode;
  const activeAuthMode: MobileHostAuthMode = meta.oauthOnly
    ? "oauth"
    : !meta.supportsOAuth
      ? "apiKey"
      : props.activeOAuthFlow !== null
        ? "oauth"
        : (authModeOverride ?? defaultUnconfiguredMode);

  const previewConfig: MobileHostProviderConfig =
    activeAuthMode === props.config.authMode
      ? props.config
      : { ...props.config, authMode: activeAuthMode };
  const resolvedModels = resolveMobileHostProviderModels(previewConfig);
  const selectedModel = getMobileHostSelectedModelSlug(previewConfig);
  const visibleModels = (() => {
    if (resolvedModels.length <= MAX_VISIBLE_MODEL_CHIPS) return resolvedModels;
    const top = resolvedModels.slice(0, MAX_VISIBLE_MODEL_CHIPS);
    if (top.some((model) => model.slug === selectedModel)) return top;
    const activePreset = resolvedModels.find((model) => model.slug === selectedModel);
    return activePreset ? [activePreset, ...top.slice(0, MAX_VISIBLE_MODEL_CHIPS - 1)] : top;
  })();
  const hiddenModelCount = Math.max(0, resolvedModels.length - visibleModels.length);

  const baseUrlValue = baseUrlDraft ?? props.config.baseUrl ?? meta.defaultBaseUrl;
  const customModelValue = customModelDraft ?? props.config.customModel ?? "";
  const hasUnsavedCustomModel =
    customModelDraft !== null && customModelDraft.trim() !== (props.config.customModel ?? "");

  const emeraldColor = props.isDark ? "#34d399" : "#059669";
  const amberColor = props.isDark ? "#fbbf24" : "#d97706";

  const oauthCredential = props.config.oauth ?? null;
  const oauthAccountHint = configuredViaOAuth
    ? oauthCredential?.email?.trim() ||
      oauthCredential?.enterpriseDomain?.trim() ||
      oauthCredential?.accountLabel?.trim() ||
      null
    : null;
  const headerSubtitle = [selectedModel, oauthAccountHint].filter(Boolean).join(" · ");

  const statusBadge = props.activeOAuthFlow
    ? { label: gt`Signing in…`, tone: "warning" as const }
    : configuredViaOAuth
      ? {
          label: props.providerId === "openrouter" ? gt`Signed in` : gt`Subscription`,
          tone: "success" as const,
        }
      : configured
        ? {
            label: props.providerId === "custom" ? gt`Ready` : gt`API key`,
            tone: "success" as const,
          }
        : { label: gt`Not set`, tone: "muted" as const };

  const statusBadgeBg =
    statusBadge.tone === "success"
      ? props.isDark
        ? "rgba(52, 211, 153, 0.16)"
        : "rgba(5, 150, 105, 0.12)"
      : statusBadge.tone === "warning"
        ? props.isDark
          ? "rgba(251, 191, 36, 0.16)"
          : "rgba(217, 119, 6, 0.12)"
        : props.isDark
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(15, 23, 42, 0.06)";
  const statusBadgeColor =
    statusBadge.tone === "success"
      ? emeraldColor
      : statusBadge.tone === "warning"
        ? amberColor
        : undefined;

  const signInButtonLabel = (() => {
    switch (props.providerId) {
      case "openai":
        return gt`Sign in with ChatGPT`;
      case "anthropic":
        return gt`Sign in with Claude Pro / Max`;
      case "copilot":
        return gt`Sign in with GitHub Copilot`;
      case "xai":
        return gt`Sign in with SuperGrok`;
      case "kimi":
        return gt`Sign in with Kimi Code`;
      case "openrouter":
        return gt`Sign in with OpenRouter`;
      case "gemini":
      case "custom":
        return gt`Sign in`;
    }
  })();

  const subscriptionTitle = meta.subscriptionLabel ?? displayName;
  const discoveredCount = oauthCredential?.discoveredModels?.length ?? 0;
  const connectedDetails = (() => {
    if (!oauthCredential) return null;
    const parts: Array<string> = [];
    const email = oauthCredential.email?.trim();
    const enterpriseDomain = oauthCredential.enterpriseDomain?.trim();
    const accountLabel = oauthCredential.accountLabel?.trim();
    if (email) parts.push(email);
    if (enterpriseDomain) parts.push(enterpriseDomain);
    if (accountLabel && accountLabel !== email && accountLabel !== subscriptionTitle) {
      parts.push(accountLabel);
    }
    if (discoveredCount > 0) {
      parts.push(
        gt`${plural(
          { count: discoveredCount },
          {
            one: part`${{ count: discoveredCount }} model available`,
            other: part`${{ count: discoveredCount }} models available`,
          },
        )}`,
      );
    }
    return parts.length > 0 ? parts.join(" · ") : gt`Signed in on this device`;
  })();

  const combinedOAuthError = props.oauthError ?? localOAuthError;

  const handleSelectAuthMode = (nextMode: MobileHostAuthMode) => {
    if (nextMode === "apiKey" && props.activeOAuthFlow !== null) {
      cancelMobileHostProviderOAuth();
    }
    setAuthModeOverride(nextMode);
    setTestResult(null);
    setLocalOAuthError(null);
    void saveMobileHostProviderConfig(props.providerId, { authMode: nextMode }).finally(() => {
      setAuthModeOverride(null);
    });
  };

  const handleSave = () => {
    if (saving) return;
    setSaving(true);
    setTestResult(null);
    const trimmedKey = apiKeyDraft.trim();
    const trimmedUrl = baseUrlValue.trim();
    const trimmedModel = customModelValue.trim();
    void saveMobileHostProviderConfig(
      props.providerId,
      activeAuthMode === "oauth"
        ? { customModelSlug: trimmedModel }
        : {
            authMode: "apiKey",
            ...(trimmedKey.length > 0 ? { apiKey: trimmedKey } : {}),
            baseUrl: trimmedUrl,
            customModelSlug: trimmedModel,
          },
    ).finally(() => {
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
    const trimmedKey = activeAuthMode === "apiKey" ? apiKeyDraft.trim() : "";
    const trimmedUrl = activeAuthMode === "apiKey" ? baseUrlValue.trim() : "";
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

  const openOpenRouterAuthSession = (authorizeUrl: string, callbackUrl: string) => {
    void WebBrowser.openAuthSessionAsync(authorizeUrl, callbackUrl)
      .then((sessionResult) => {
        if (sessionResult.type !== "success" || !sessionResult.url) return;
        setOauthSubmitting(true);
        setLocalOAuthError(null);
        return completeMobileHostProviderOAuthCode("openrouter", sessionResult.url)
          .then((completed) => {
            if (!completed.ok) {
              setLocalOAuthError(
                completed.error ?? gt`Could not complete OpenRouter sign-in. Try pasting the code.`,
              );
              return;
            }
            setPkceCodeDraft("");
            return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
              () => undefined,
            );
          })
          .finally(() => {
            setOauthSubmitting(false);
          });
      })
      .catch(() => {
        // Keep the manual paste fallback card open if the browser session fails to redirect back.
      });
  };

  const handleStartOAuth = () => {
    if (oauthStarting || props.providerId === "gemini" || props.providerId === "custom") return;
    const providerId = props.providerId;
    setOauthStarting(true);
    setTestResult(null);
    setLocalOAuthError(null);
    setPkceCodeDraft("");
    const options =
      providerId === "copilot" && enterpriseDomainDraft.trim().length > 0
        ? { enterpriseDomain: enterpriseDomainDraft.trim() }
        : providerId === "openrouter"
          ? { callbackUrl: Linking.createURL("oauth/openrouter") }
          : undefined;
    void startMobileHostProviderOAuth(providerId, options)
      .then((result) => {
        if (!result.ok || !result.flow) {
          setLocalOAuthError(result.error ?? gt`Could not start sign-in. Try again.`);
          return;
        }
        if (result.flow.kind === "pkce_redirect") {
          openOpenRouterAuthSession(result.flow.authorizeUrl, result.flow.callbackUrl);
        } else if (result.flow.kind === "pkce_copy_code") {
          return WebBrowser.openBrowserAsync(result.flow.authorizeUrl)
            .then(() => undefined)
            .catch(() => {
              setLocalOAuthError(gt`Could not open the sign-in page.`);
            });
        }
      })
      .catch((caught: unknown) => {
        setLocalOAuthError(
          caught instanceof Error && caught.message.length > 0
            ? caught.message
            : gt`Could not start sign-in. Try again.`,
        );
      })
      .finally(() => {
        setOauthStarting(false);
      });
  };

  const handleCopyCodeAndOpenBrowser = () => {
    if (props.activeOAuthFlow?.kind !== "device_code") return;
    const { userCode, verificationUri, verificationUriComplete } = props.activeOAuthFlow;
    const targetUrl = verificationUriComplete ?? verificationUri;
    setLocalOAuthError(null);
    void copyTextWithHaptics(userCode)
      .then(() => WebBrowser.openBrowserAsync(targetUrl))
      .catch(() => {
        setLocalOAuthError(gt`Could not open the sign-in page.`);
      });
  };

  const handleReopenPkceBrowser = () => {
    if (!props.activeOAuthFlow) return;
    setLocalOAuthError(null);
    if (props.activeOAuthFlow.kind === "pkce_redirect") {
      openOpenRouterAuthSession(
        props.activeOAuthFlow.authorizeUrl,
        props.activeOAuthFlow.callbackUrl,
      );
      return;
    }
    if (props.activeOAuthFlow.kind === "pkce_copy_code") {
      const url = props.activeOAuthFlow.authorizeUrl;
      void WebBrowser.openBrowserAsync(url).catch(() => {
        setLocalOAuthError(gt`Could not open the sign-in page.`);
      });
    }
  };

  const handleSubmitPkceCode = () => {
    if (
      oauthSubmitting ||
      !props.activeOAuthFlow ||
      (props.activeOAuthFlow.kind !== "pkce_copy_code" &&
        props.activeOAuthFlow.kind !== "pkce_redirect")
    ) {
      return;
    }
    const flowProviderId = props.activeOAuthFlow.providerId;
    const draftValue = pkceCodeDraft.trim();
    const resolveCode = draftValue
      ? Promise.resolve(draftValue)
      : Clipboard.getStringAsync()
          .then((clip) => {
            const trimmed = clip.trim();
            if (trimmed) setPkceCodeDraft(trimmed);
            return trimmed;
          })
          .catch(() => "");

    void resolveCode.then((rawValue) => {
      if (!rawValue) {
        setLocalOAuthError(gt`Copy the authorization code first, then tap Paste & connect.`);
        return;
      }
      setOauthSubmitting(true);
      setLocalOAuthError(null);
      return completeMobileHostProviderOAuthCode(flowProviderId, rawValue)
        .then((completed) => {
          if (!completed.ok) {
            setLocalOAuthError(
              completed.error ?? gt`Could not verify that sign-in code. Try again.`,
            );
            return;
          }
          setPkceCodeDraft("");
          return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
            () => undefined,
          );
        })
        .finally(() => {
          setOauthSubmitting(false);
        });
    });
  };

  const handleCancelOAuth = () => {
    setLocalOAuthError(null);
    setPkceCodeDraft("");
    cancelMobileHostProviderOAuth();
  };

  const handleSignOutOAuth = () => {
    if (oauthSigningOut) return;
    void Dialog.confirm({
      title: gt`Sign out of ${{ provider: displayName }}?`,
      message: gt`Saved subscription credentials for ${{ provider: displayName }} will be removed from this device.`,
      confirmText: gt`Sign out`,
      destructive: true,
      onConfirm: () => {
        setOauthSigningOut(true);
        setTestResult(null);
        setLocalOAuthError(null);
        void signOutMobileHostProviderOAuth(props.providerId).finally(() => {
          setOauthSigningOut(false);
        });
      },
    });
  };

  const pkceFlow =
    props.activeOAuthFlow?.kind === "pkce_copy_code" ||
    props.activeOAuthFlow?.kind === "pkce_redirect"
      ? props.activeOAuthFlow
      : null;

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
          className="size-8 items-center justify-center rounded-xl"
          style={{
            backgroundColor: props.isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)",
          }}
        >
          <ProviderIcon provider={`mobile_${props.providerId}`} size={20} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="font-t3-medium text-foreground" numberOfLines={1}>
            {displayName}
          </Text>
          <Text textRole="caption" className="text-foreground-muted" numberOfLines={1}>
            {headerSubtitle}
          </Text>
        </View>
        <View className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: statusBadgeBg }}>
          <Text
            textRole="caption"
            className="font-t3-semibold text-foreground-muted"
            style={statusBadgeColor ? { color: statusBadgeColor } : undefined}
          >
            {statusBadge.label}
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

          {meta.supportsOAuth && !meta.oauthOnly ? (
            <SegmentedControl<MobileHostAuthMode>
              variant="card"
              size="compact"
              selected={activeAuthMode}
              options={[
                {
                  value: "oauth",
                  label: props.providerId === "openrouter" ? gt`Browser login` : gt`Subscription`,
                },
                { value: "apiKey", label: gt`API key` },
              ]}
              onSelect={handleSelectAuthMode}
            />
          ) : null}

          {activeAuthMode === "oauth" ? (
            <View className="gap-3">
              {hasOAuth && oauthCredential && !props.activeOAuthFlow ? (
                <>
                  <View
                    className="gap-1.5 rounded-2xl border px-3.5 py-3"
                    style={{
                      backgroundColor: props.isDark
                        ? "rgba(52, 211, 153, 0.12)"
                        : "rgba(5, 150, 105, 0.08)",
                      borderColor: props.isDark
                        ? "rgba(52, 211, 153, 0.28)"
                        : "rgba(5, 150, 105, 0.22)",
                    }}
                  >
                    <View className="flex-row items-center gap-2.5">
                      <SymbolView
                        name="checkmark.circle.fill"
                        size={18}
                        tintColor={emeraldColor}
                        type="monochrome"
                      />
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text
                          textRole="footnote"
                          className="font-t3-semibold text-foreground"
                          numberOfLines={1}
                        >
                          {subscriptionTitle}
                        </Text>
                        {connectedDetails ? (
                          <Text
                            textRole="caption"
                            className="text-foreground-muted"
                            numberOfLines={2}
                          >
                            {connectedDetails}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  </View>

                  <View className="flex-row flex-wrap items-center gap-2">
                    <Button
                      size="compact"
                      tone="secondary"
                      loading={testing}
                      label={testing ? gt`Testing…` : gt`Test connection`}
                      onPress={handleTest}
                    />
                    <Button
                      size="compact"
                      tone="danger"
                      icon="rectangle.portrait.and.arrow.right"
                      loading={oauthSigningOut}
                      label={gt`Sign out`}
                      onPress={handleSignOutOAuth}
                    />
                  </View>
                </>
              ) : props.activeOAuthFlow?.kind === "device_code" ? (
                <View className="gap-3 rounded-2xl border border-border-subtle bg-subtle p-3.5">
                  <View className="gap-1">
                    <Text textRole="caption" className="font-t3-semibold text-foreground-muted">
                      {gt`Enter this code in your browser`}
                    </Text>
                    <View
                      className="items-center rounded-xl border border-border-subtle px-3 py-3"
                      style={{
                        backgroundColor: props.isDark
                          ? "rgba(0, 0, 0, 0.25)"
                          : "rgba(255, 255, 255, 0.72)",
                      }}
                    >
                      <Text
                        selectable
                        className="font-mono font-t3-bold text-foreground"
                        style={{ fontSize: 22, lineHeight: 28, letterSpacing: 2 }}
                      >
                        {props.activeOAuthFlow.userCode}
                      </Text>
                    </View>
                    <Text
                      textRole="caption"
                      className="text-foreground-muted"
                      numberOfLines={1}
                      ellipsizeMode="middle"
                      selectable
                    >
                      {props.activeOAuthFlow.verificationUri}
                    </Text>
                  </View>

                  <Button
                    size="compact"
                    tone="primary"
                    icon="arrow.up.right"
                    fullWidth
                    label={gt`Copy code & open browser`}
                    onPress={handleCopyCodeAndOpenBrowser}
                  />

                  <View className="flex-row items-center gap-2.5">
                    <AppActivityIndicator size="small" animating />
                    <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
                      {props.activeOAuthFlow.status === "completing"
                        ? gt`Finishing sign-in…`
                        : gt`Waiting for sign-in confirmation…`}
                    </Text>
                  </View>

                  <Button
                    size="compact"
                    tone="secondary"
                    label={gt`Cancel`}
                    onPress={handleCancelOAuth}
                  />
                </View>
              ) : pkceFlow ? (
                <View className="gap-3 rounded-2xl border border-border-subtle bg-subtle p-3.5">
                  <Text textRole="footnote" className="leading-relaxed text-foreground-muted">
                    {pkceFlow.kind === "pkce_copy_code"
                      ? gt`Finish signing in on claude.ai, copy the code shown, then paste it below.`
                      : gt`Finish signing in on OpenRouter. If the app does not open automatically, paste the callback URL or code below.`}
                  </Text>

                  <AppTextInput
                    accessibilityLabel={
                      pkceFlow.kind === "pkce_copy_code"
                        ? gt`Authorization code`
                        : gt`Callback URL or code`
                    }
                    autoCapitalize="none"
                    autoComplete="off"
                    autoCorrect={false}
                    importantForAutofill="no"
                    spellCheck={false}
                    placeholder={
                      pkceFlow.kind === "pkce_copy_code"
                        ? "code#state"
                        : gt`Paste callback URL or code`
                    }
                    value={pkceCodeDraft}
                    editable={!oauthSubmitting && pkceFlow.status !== "completing"}
                    onChangeText={(next) => {
                      setPkceCodeDraft(next);
                      setLocalOAuthError(null);
                    }}
                    onSubmitEditing={() => {
                      void handleSubmitPkceCode();
                    }}
                    returnKeyType="done"
                  />

                  <View className="flex-row flex-wrap items-center gap-2">
                    <Button
                      size="compact"
                      tone="primary"
                      icon="doc.on.clipboard"
                      loading={oauthSubmitting || pkceFlow.status === "completing"}
                      label={
                        oauthSubmitting || pkceFlow.status === "completing"
                          ? gt`Connecting…`
                          : gt`Paste & connect`
                      }
                      onPress={() => {
                        void handleSubmitPkceCode();
                      }}
                    />
                    <Button
                      size="compact"
                      tone="secondary"
                      icon="arrow.up.right"
                      disabled={oauthSubmitting || pkceFlow.status === "completing"}
                      label={gt`Reopen browser`}
                      onPress={handleReopenPkceBrowser}
                    />
                    <Button
                      size="compact"
                      tone="secondary"
                      disabled={oauthSubmitting}
                      label={gt`Cancel`}
                      onPress={handleCancelOAuth}
                    />
                  </View>
                </View>
              ) : (
                <>
                  {props.providerId === "copilot" ? (
                    <View className="gap-1.5">
                      <Text textRole="caption" className="font-t3-semibold text-foreground-muted">
                        {gt`GitHub Enterprise domain (optional)`}
                      </Text>
                      <AppTextInput
                        accessibilityLabel={gt`GitHub Enterprise domain`}
                        autoCapitalize="none"
                        autoComplete="off"
                        autoCorrect={false}
                        keyboardType="url"
                        placeholder="company.ghe.com"
                        value={enterpriseDomainDraft}
                        editable={!oauthStarting}
                        onChangeText={(next) => {
                          setEnterpriseDomainDraft(next);
                          setLocalOAuthError(null);
                        }}
                        onSubmitEditing={() => {
                          void handleStartOAuth();
                        }}
                        returnKeyType="done"
                      />
                      <Text textRole="caption" className="text-foreground-muted">
                        {gt`Leave blank for GitHub.com.`}
                      </Text>
                    </View>
                  ) : null}

                  <Button
                    size="compact"
                    tone="primary"
                    icon="person.crop.circle"
                    loading={oauthStarting}
                    label={oauthStarting ? gt`Starting sign-in…` : signInButtonLabel}
                    onPress={() => {
                      void handleStartOAuth();
                    }}
                  />
                </>
              )}

              {combinedOAuthError ? (
                <View className="flex-row items-start gap-2">
                  <View className="mt-0.5">
                    <SymbolView
                      name="exclamationmark.circle"
                      size={16}
                      tintColorClassName="accent-danger-foreground"
                      type="monochrome"
                    />
                  </View>
                  <Text
                    accessibilityRole="alert"
                    selectable
                    textRole="footnote"
                    className="min-w-0 flex-1 text-danger-foreground"
                  >
                    {combinedOAuthError}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : (
            <>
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
                {props.providerId === "gemini" ? (
                  <Text textRole="caption" className="leading-relaxed text-foreground-muted">
                    {gt`Google Gemini models can also be used via a GitHub Copilot subscription without a separate Gemini API key.`}
                  </Text>
                ) : null}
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
            </>
          )}

          {props.providerId !== "custom" ? (
            <View className="gap-2">
              <Text textRole="caption" className="font-t3-semibold text-foreground-muted">
                {gt`Default model`}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {visibleModels.map((preset) => {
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
              {hiddenModelCount > 0 ? (
                <Text textRole="caption" className="text-foreground-muted">
                  {gt`${plural(
                    { count: hiddenModelCount },
                    {
                      one: part`${{ count: hiddenModelCount }} more model available via Custom model ID below.`,
                      other: part`${{ count: hiddenModelCount }} more models available via Custom model ID below.`,
                    },
                  )}`}
                </Text>
              ) : null}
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

          {activeAuthMode === "apiKey" ? (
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
          ) : hasUnsavedCustomModel ? (
            <View className="flex-row flex-wrap items-center gap-2 pt-0.5">
              <Button
                size="compact"
                tone="primary"
                loading={saving}
                label={gt`Save model`}
                onPress={handleSave}
              />
            </View>
          ) : null}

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
