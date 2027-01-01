import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { GatewayUrlSuggestion } from "./threebotModel";
import type { ThreebotCreateBotInput, ThreebotGatewayConfig } from "./threebotTypes";

const BOT_COLOR_PALETTE = [
  "#6E9BFF",
  "#A97EFE",
  "#34D399",
  "#F59E0B",
  "#F43F5E",
  "#38BDF8",
  "#FB7185",
  "#94A3B8",
] as const;

const BOT_SHAPES = ["circle", "rounded", "diamond", "hex", "squircle"] as const;

function SheetBackdrop(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: string;
  readonly children: React.ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  return (
    <Modal
      visible={props.visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={props.onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        className="flex-1 justify-end"
        style={{ backgroundColor: isDark ? "rgba(2, 6, 16, 0.72)" : "rgba(15, 23, 42, 0.45)" }}
      >
        <Pressable
          className="flex-1"
          onPress={props.onClose}
          accessibilityLabel={gt`Close sheet`}
        />
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={28}
          blurRadius={20}
          refraction={0.14}
          shadeColor={isDark ? "rgba(12, 16, 28, 0.92)" : "rgba(248, 250, 252, 0.95)"}
          rimColor={isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)"}
          className="mx-3 mb-3 max-h-[84%]"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          <View className="flex-row items-center justify-between px-5 pb-3 pt-4">
            <View className="flex-1 pr-3">
              <Text className="font-t3-bold text-lg text-foreground">{props.title}</Text>
              {props.subtitle ? (
                <Text className="mt-0.5 text-xs text-foreground-muted" numberOfLines={2}>
                  {props.subtitle}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close`}
              onPress={props.onClose}
              hitSlop={10}
              className="h-9 w-9 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
              }}
            >
              <SymbolView name="xmark" size={16} tintColorClassName="accent-foreground" />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12, gap: 14 }}
          >
            {props.children}
          </ScrollView>
        </GlassSurface>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface GatewayConnectSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly config: ThreebotGatewayConfig | null;
  readonly suggestions: readonly GatewayUrlSuggestion[];
  readonly connectedEnvironments: ReadonlyArray<ConnectedEnvironmentSummary>;
  readonly onConnect: (input: {
    readonly url: string;
    readonly label?: string | null;
    readonly environmentId?: EnvironmentId | null;
    readonly password?: string;
  }) => Promise<unknown>;
  readonly onDisconnect: () => Promise<void>;
}

export function ThreebotGatewayConnectSheet(props: GatewayConnectSheetProps) {
  if (!props.visible) return null;
  return <ThreebotGatewayConnectSheetInner {...props} />;
}

function ThreebotGatewayConnectSheetInner(props: GatewayConnectSheetProps) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const [url, setUrl] = useState(props.config?.baseUrl ?? props.suggestions[0]?.url ?? "");
  const [label, setLabel] = useState(props.config?.label ?? props.suggestions[0]?.label ?? "");
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | null>(
    props.config?.environmentId ??
      props.suggestions[0]?.environmentId ??
      props.connectedEnvironments[0]?.environmentId ??
      null,
  );
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputStyle = {
    color: isDark ? "#FFFFFF" : "#0F172A",
    backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
    borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)",
    borderWidth: StyleSheet.hairlineWidth,
  } as const;

  const handleSubmit = () => {
    setBusy(true);
    setError(null);
    const trimmedPassword = password.trim();
    const payload = {
      url,
      label,
      environmentId,
      ...(trimmedPassword ? { password } : {}),
    };
    void props.onConnect(payload).then(
      () => {
        setBusy(false);
        props.onClose();
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : gt`Could not connect to Threebot.`);
        setBusy(false);
      },
    );
  };

  return (
    <SheetBackdrop
      visible
      onClose={props.onClose}
      title={gt`Threebot Gateway`}
      subtitle={gt`Connect to a self-hosted Threebot gateway over Tailscale or LAN.`}
    >
      {props.suggestions.length > 0 ? (
        <View className="gap-2">
          <Text className="font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
            {gt`Detected hosts`}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {props.suggestions.map((item) => {
              const selected = url.trim() === item.url;
              return (
                <Pressable
                  key={item.url}
                  onPress={() => {
                    setUrl(item.url);
                    setLabel(item.label);
                    setEnvironmentId(item.environmentId);
                  }}
                  className="flex-row items-center gap-1.5 rounded-full px-3 py-1.5"
                  style={{
                    backgroundColor: selected
                      ? isDark
                        ? "rgba(110, 155, 255, 0.28)"
                        : "rgba(47, 107, 255, 0.16)"
                      : isDark
                        ? "rgba(255, 255, 255, 0.08)"
                        : "rgba(15, 23, 42, 0.06)",
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: selected
                      ? isDark
                        ? "rgba(110, 155, 255, 0.65)"
                        : "rgba(47, 107, 255, 0.5)"
                      : "transparent",
                  }}
                >
                  <SymbolView name="bolt.circle" size={14} tintColorClassName="accent-primary" />
                  <Text className="font-t3-medium text-xs text-foreground">{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      <View className="gap-1.5">
        <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Gateway URL`}</Text>
        <TextInput
          value={url}
          onChangeText={setUrl}
          placeholder="https://oap16.tailxxxx.ts.net:8444"
          placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          className="rounded-2xl px-3.5 py-3 text-sm"
          style={inputStyle}
        />
      </View>

      <View className="gap-1.5">
        <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Label (optional)`}</Text>
        <TextInput
          value={label}
          onChangeText={setLabel}
          placeholder="OAP16"
          placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
          className="rounded-2xl px-3.5 py-3 text-sm"
          style={inputStyle}
        />
      </View>

      {props.connectedEnvironments.length > 0 ? (
        <View className="gap-1.5">
          <Text className="font-t3-medium text-xs text-foreground-muted">
            {gt`Paired T3 host for Bot chats`}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {props.connectedEnvironments.map((env) => {
              const selected = environmentId === env.environmentId;
              return (
                <Pressable
                  key={env.environmentId}
                  onPress={() => setEnvironmentId(env.environmentId)}
                  className="rounded-full px-3 py-1.5"
                  style={{
                    backgroundColor: selected
                      ? isDark
                        ? "rgba(110, 155, 255, 0.28)"
                        : "rgba(47, 107, 255, 0.16)"
                      : isDark
                        ? "rgba(255, 255, 255, 0.08)"
                        : "rgba(15, 23, 42, 0.06)",
                  }}
                >
                  <Text className="font-t3-medium text-xs text-foreground">
                    {env.environmentLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      <View className="gap-1.5">
        <Text className="font-t3-medium text-xs text-foreground-muted">
          {gt`Gateway password (leave empty for Tailscale auth)`}
        </Text>
        <TextInput
          value={password}
          onChangeText={setPassword}
          placeholder={gt`Optional`}
          placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          className="rounded-2xl px-3.5 py-3 text-sm"
          style={inputStyle}
        />
      </View>

      {error ? (
        <View
          className="rounded-2xl px-3.5 py-2.5"
          style={{ backgroundColor: "rgba(244, 63, 94, 0.16)" }}
        >
          <Text className="text-xs text-danger">{error}</Text>
        </View>
      ) : null}

      <View className="gap-2 pt-1">
        <Button
          tone="primary"
          fullWidth
          label={gt`Save & Connect`}
          loading={busy}
          disabled={!url.trim()}
          onPress={handleSubmit}
        />
        {props.config ? (
          <Button
            tone="danger"
            fullWidth
            size="compact"
            label={gt`Disconnect gateway`}
            disabled={busy}
            onPress={() => {
              setBusy(true);
              void props
                .onDisconnect()
                .then(props.onClose)
                .finally(() => setBusy(false));
            }}
          />
        ) : null}
      </View>
    </SheetBackdrop>
  );
}

interface CreateBotSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly onCreate: (input: ThreebotCreateBotInput) => Promise<unknown>;
}

export function ThreebotCreateBotSheet(props: CreateBotSheetProps) {
  if (!props.visible) return null;
  return <ThreebotCreateBotSheetInner {...props} />;
}

function ThreebotCreateBotSheetInner(props: CreateBotSheetProps) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [section, setSection] = useState("");
  const [color, setColor] = useState<string>(BOT_COLOR_PALETTE[0]);
  const [shape, setShape] = useState<string>(BOT_SHAPES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputStyle = {
    color: isDark ? "#FFFFFF" : "#0F172A",
    backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
    borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)",
    borderWidth: StyleSheet.hairlineWidth,
  } as const;

  const handleCreate = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    setBusy(true);
    setError(null);
    const trimmedLabel = label.trim();
    const trimmedSection = section.trim();
    const payload: ThreebotCreateBotInput = {
      name: trimmedName,
      ...(trimmedLabel ? { label: trimmedLabel } : {}),
      section: trimmedSection || null,
      color,
      shape,
    };
    void props.onCreate(payload).then(
      () => {
        setBusy(false);
        props.onClose();
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : gt`Could not create Bot.`);
        setBusy(false);
      },
    );
  };

  return (
    <SheetBackdrop
      visible
      onClose={props.onClose}
      title={gt`New Bot`}
      subtitle={gt`Creates a long-lived T3 thread with its own Markdown memory on your gateway.`}
    >
      <View className="gap-1.5">
        <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Name`}</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={gt`Bot name`}
          placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
          className="rounded-2xl px-3.5 py-3 text-sm"
          style={inputStyle}
        />
      </View>

      <View className="gap-1.5">
        <Text className="font-t3-medium text-xs text-foreground-muted">
          {gt`Role / subtitle (optional)`}
        </Text>
        <TextInput
          value={label}
          onChangeText={setLabel}
          placeholder={gt`Daily digest & triage`}
          placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
          className="rounded-2xl px-3.5 py-3 text-sm"
          style={inputStyle}
        />
      </View>

      <View className="gap-1.5">
        <Text className="font-t3-medium text-xs text-foreground-muted">
          {gt`Section (optional)`}
        </Text>
        <TextInput
          value={section}
          onChangeText={setSection}
          placeholder={gt`Work, Daily, Personal`}
          placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
          className="rounded-2xl px-3.5 py-3 text-sm"
          style={inputStyle}
        />
      </View>

      <View className="gap-2">
        <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Accent color`}</Text>
        <View className="flex-row flex-wrap gap-2.5">
          {BOT_COLOR_PALETTE.map((swatch) => (
            <Pressable
              key={swatch}
              onPress={() => setColor(swatch)}
              className="h-8 w-8 items-center justify-center rounded-full"
              style={{
                backgroundColor: swatch,
                borderWidth: color === swatch ? 2.5 : 0,
                borderColor: "#FFFFFF",
              }}
            >
              {color === swatch ? (
                <SymbolView name="checkmark" size={14} tintColor="#FFFFFF" />
              ) : null}
            </Pressable>
          ))}
        </View>
      </View>

      <View className="gap-2">
        <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Shape`}</Text>
        <View className="flex-row flex-wrap gap-2">
          {BOT_SHAPES.map((candidate) => {
            const active = shape === candidate;
            return (
              <Pressable
                key={candidate}
                onPress={() => setShape(candidate)}
                className="rounded-full px-3 py-1.5"
                style={{
                  backgroundColor: active
                    ? isDark
                      ? "rgba(110, 155, 255, 0.28)"
                      : "rgba(47, 107, 255, 0.16)"
                    : isDark
                      ? "rgba(255, 255, 255, 0.08)"
                      : "rgba(15, 23, 42, 0.06)",
                }}
              >
                <Text className="font-t3-medium text-xs capitalize text-foreground">
                  {candidate}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {error ? (
        <View
          className="rounded-2xl px-3.5 py-2.5"
          style={{ backgroundColor: "rgba(244, 63, 94, 0.16)" }}
        >
          <Text className="text-xs text-danger">{error}</Text>
        </View>
      ) : null}

      <Button
        tone="primary"
        fullWidth
        label={gt`Create Bot`}
        loading={busy}
        disabled={!name.trim()}
        onPress={handleCreate}
      />
    </SheetBackdrop>
  );
}
