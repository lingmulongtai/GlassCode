import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreebotGlassCard, ThreebotGlassSheet } from "./ThreebotGlassSheet";
import type { GatewayUrlSuggestion } from "./threebotModel";
import type {
  ThreebotCreateBotInput,
  ThreebotGatewayConfig,
  ThreebotMachineInfo,
} from "./threebotTypes";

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
  const [wasVisible, setWasVisible] = useState(props.visible);

  if (props.visible !== wasVisible) {
    setWasVisible(props.visible);
    if (props.visible) {
      setUrl(props.config?.baseUrl ?? props.suggestions[0]?.url ?? "");
      setLabel(props.config?.label ?? props.suggestions[0]?.label ?? "");
      setEnvironmentId(
        props.config?.environmentId ??
          props.suggestions[0]?.environmentId ??
          props.connectedEnvironments[0]?.environmentId ??
          null,
      );
      setPassword("");
      setError(null);
    }
  }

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
    <ThreebotGlassSheet
      visible={props.visible}
      onClose={props.onClose}
      title={gt`Threebot Gateway`}
      subtitle={gt`Connect over Tailscale or LAN`}
      detents={[0.66, 0.92]}
      footer={
        <>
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
        </>
      }
    >
      {props.suggestions.length > 0 ? (
        <ThreebotGlassCard className="gap-2.5 p-4">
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
                  className="flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-80"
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
        </ThreebotGlassCard>
      ) : null}

      <ThreebotGlassCard className="gap-3.5 p-4">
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
      </ThreebotGlassCard>

      {props.connectedEnvironments.length > 0 ? (
        <ThreebotGlassCard className="gap-2.5 p-4">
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
                  className="rounded-full px-3.5 py-1.5 active:opacity-80"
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
                  <Text className="font-t3-medium text-xs text-foreground">
                    {env.environmentLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ThreebotGlassCard>
      ) : null}

      {error ? (
        <View
          className="rounded-2xl px-3.5 py-2.5"
          style={{ backgroundColor: "rgba(244, 63, 94, 0.16)" }}
        >
          <Text className="text-xs text-danger">{error}</Text>
        </View>
      ) : null}
    </ThreebotGlassSheet>
  );
}

interface BotEnvironmentOption {
  readonly id: string;
  readonly label: string;
  readonly isLocal: boolean;
  readonly online: boolean;
}

function buildBotEnvironmentOptions(input: {
  readonly machines?: ReadonlyArray<ThreebotMachineInfo>;
  readonly connectedEnvironments?: ReadonlyArray<ConnectedEnvironmentSummary>;
  readonly gatewayEnvironmentId?: EnvironmentId | null;
  readonly gatewayLabel?: string | null;
}): readonly BotEnvironmentOption[] {
  const options: BotEnvironmentOption[] = [];
  const seen = new Set<string>();

  for (const machine of input.machines ?? []) {
    const id = machine.local ? "local" : machine.environmentId;
    if (seen.has(id)) continue;
    seen.add(id);
    if (machine.environmentId) seen.add(machine.environmentId);
    options.push({
      id,
      label: machine.label,
      isLocal: machine.local,
      online: machine.status === "online" || machine.local,
    });
  }

  for (const env of input.connectedEnvironments ?? []) {
    const isGatewayHost =
      input.gatewayEnvironmentId !== null &&
      input.gatewayEnvironmentId !== undefined &&
      env.environmentId === input.gatewayEnvironmentId;
    const id = isGatewayHost ? "local" : String(env.environmentId);
    if (seen.has(id) || seen.has(String(env.environmentId))) continue;
    seen.add(id);
    seen.add(String(env.environmentId));
    options.push({
      id,
      label: env.environmentLabel,
      isLocal: isGatewayHost,
      online: true,
    });
  }

  if (options.length === 0 && input.gatewayLabel) {
    options.push({
      id: "local",
      label: input.gatewayLabel,
      isLocal: true,
      online: true,
    });
  }

  return options.sort((a, b) => Number(b.isLocal) - Number(a.isLocal));
}

interface CreateBotSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly machines?: ReadonlyArray<ThreebotMachineInfo>;
  readonly connectedEnvironments?: ReadonlyArray<ConnectedEnvironmentSummary>;
  readonly gatewayEnvironmentId?: EnvironmentId | null;
  readonly gatewayLabel?: string | null;
  readonly onCreate: (input: ThreebotCreateBotInput) => Promise<unknown>;
}

export function ThreebotCreateBotSheet(props: CreateBotSheetProps) {
  return <ThreebotCreateBotSheetInner {...props} />;
}

function ThreebotCreateBotSheetInner(props: CreateBotSheetProps) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const environmentOptions = buildBotEnvironmentOptions({
    machines: props.machines,
    connectedEnvironments: props.connectedEnvironments,
    gatewayEnvironmentId: props.gatewayEnvironmentId,
    gatewayLabel: props.gatewayLabel,
  });
  const defaultEnvId = environmentOptions[0]?.id ?? "local";

  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [selectedEnvId, setSelectedEnvId] = useState<string>(defaultEnvId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wasVisible, setWasVisible] = useState(props.visible);

  if (props.visible !== wasVisible) {
    setWasVisible(props.visible);
    if (props.visible) {
      setName("");
      setLabel("");
      setSelectedEnvId(defaultEnvId);
      setError(null);
    }
  }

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
    const payload: ThreebotCreateBotInput = {
      name: trimmedName,
      ...(trimmedLabel ? { label: trimmedLabel } : {}),
      section: null,
      color: "#6E9BFF",
      shape: "circle",
      ...(selectedEnvId && selectedEnvId !== "local" ? { environmentId: selectedEnvId } : {}),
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
    <ThreebotGlassSheet
      visible={props.visible}
      onClose={props.onClose}
      title={gt`New Bot`}
      subtitle={gt`Long-lived companion thread with Markdown memory`}
      detents={[0.52, 0.8]}
      footer={
        <Button
          tone="primary"
          fullWidth
          label={gt`Create Bot`}
          loading={busy}
          disabled={!name.trim()}
          onPress={handleCreate}
        />
      }
    >
      <ThreebotGlassCard className="gap-3.5 p-4">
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
            {gt`Note (optional)`}
          </Text>
          <TextInput
            value={label}
            onChangeText={setLabel}
            placeholder={gt`What this Bot helps with`}
            placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
            className="rounded-2xl px-3.5 py-3 text-sm"
            style={inputStyle}
          />
        </View>
      </ThreebotGlassCard>

      {environmentOptions.length > 0 ? (
        <ThreebotGlassCard className="gap-2.5 p-4">
          <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Environment`}</Text>
          <View className="flex-row flex-wrap gap-2">
            {environmentOptions.map((option) => {
              const selected = selectedEnvId === option.id;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedEnvId(option.id)}
                  className="flex-row items-center gap-2 rounded-full px-3.5 py-2 active:opacity-80"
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
                      : isDark
                        ? "rgba(255, 255, 255, 0.12)"
                        : "rgba(15, 23, 42, 0.08)",
                  }}
                >
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 999,
                      backgroundColor: option.online ? "#34D399" : "#94A3B8",
                    }}
                  />
                  <Text className="font-t3-medium text-xs text-foreground">
                    {option.isLocal ? gt`${{ host: option.label }} · Gateway` : option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ThreebotGlassCard>
      ) : null}

      {error ? (
        <View
          className="rounded-2xl px-3.5 py-2.5"
          style={{ backgroundColor: "rgba(244, 63, 94, 0.16)" }}
        >
          <Text className="text-xs text-danger">{error}</Text>
        </View>
      ) : null}
    </ThreebotGlassSheet>
  );
}
