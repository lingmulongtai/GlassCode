import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import { ThreebotGlassCard, ThreebotGlassSheet } from "./ThreebotGlassSheet";
import { parseThreebotPairingPayload } from "./threebotCaptains";
import { buildBotEnvironmentOptions, type GatewayUrlSuggestion } from "./threebotModel";
import type {
  ThreebotAdoptableProject,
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
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  const [url, setUrl] = useState(props.config?.baseUrl ?? props.suggestions[0]?.url ?? "");
  const [label, setLabel] = useState(props.config?.label ?? props.suggestions[0]?.label ?? "");
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | null>(
    props.config?.environmentId ??
      props.suggestions[0]?.environmentId ??
      props.connectedEnvironments[0]?.environmentId ??
      null,
  );
  const [password, setPassword] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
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
      setScannerOpen(false);
      setScanNotice(null);
      setError(null);
    }
  }

  const inputStyle = {
    color: isDark ? "#FFFFFF" : "#0F172A",
    backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
    borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)",
    borderWidth: StyleSheet.hairlineWidth,
  } as const;

  const handleToggleScanner = () => {
    if (scannerOpen) {
      setScannerOpen(false);
      return;
    }
    setError(null);
    setScanNotice(null);
    if (cameraPermission?.granted) {
      setScannerOpen(true);
      return;
    }
    void requestCameraPermission().then((res) => {
      if (res.granted) {
        setScannerOpen(true);
      } else {
        setError(gt`Camera permission is required to scan a Threebot QR code.`);
      }
    });
  };

  const handleBarcodeScanned = (rawData: string) => {
    const parsed = parseThreebotPairingPayload(rawData);
    if (!parsed) {
      setError(gt`Unrecognized QR code. Scan a Threebot gateway URL or pairing QR.`);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setUrl(parsed.url);
    if (parsed.label) setLabel(parsed.label);
    if (parsed.password) setPassword(parsed.password);
    setScannerOpen(false);
    setError(null);
    setScanNotice(gt`QR code scanned: tap Save & Connect.`);
  };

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
      subtitle={gt`Connect over Tailscale, LAN, or QR`}
      detents={[0.68, 0.92]}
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
      <ThreebotGlassCard className="gap-2.5 p-4">
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1">
            <Text className="font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
              {gt`QR pairing`}
            </Text>
            <Text className="text-xs text-foreground-muted">
              {gt`Scan a Threebot URL or pairing QR from desktop`}
            </Text>
          </View>
          <Button
            tone="secondary"
            size="compact"
            icon="qrcode.viewfinder"
            label={scannerOpen ? gt`Close` : gt`Scan QR`}
            onPress={handleToggleScanner}
          />
        </View>
        {scannerOpen ? (
          <View className="h-52 overflow-hidden rounded-2xl bg-black">
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={({ data }) => {
                if (data) handleBarcodeScanned(data);
              }}
            />
          </View>
        ) : null}
        {scanNotice ? (
          <Text className="text-xs font-t3-medium text-primary">{scanNotice}</Text>
        ) : null}
      </ThreebotGlassCard>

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

interface CreateBotSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly machines?: ReadonlyArray<ThreebotMachineInfo>;
  readonly connectedEnvironments?: ReadonlyArray<ConnectedEnvironmentSummary>;
  readonly gatewayEnvironmentId?: EnvironmentId | null;
  readonly gatewayLabel?: string | null;
  readonly onCreate: (input: ThreebotCreateBotInput) => Promise<unknown>;
  readonly fetchAdoptableProjects?: () => Promise<readonly ThreebotAdoptableProject[]>;
  readonly onAdoptProject?: (input: {
    readonly projectId: string;
    readonly name?: string;
    readonly environmentId?: string | null;
  }) => Promise<unknown>;
}

export function ThreebotCreateBotSheet(props: CreateBotSheetProps) {
  return <ThreebotCreateBotSheetInner {...props} />;
}

function ThreebotCreateBotSheetInner(props: CreateBotSheetProps) {
  const { visible, fetchAdoptableProjects } = props;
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
  const [adoptableProjects, setAdoptableProjects] = useState<readonly ThreebotAdoptableProject[]>(
    [],
  );
  const [hatched, setHatched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wasVisible, setWasVisible] = useState(props.visible);

  const eggScaleSv = useSharedValue(1);
  const eggWobbleSv = useSharedValue(0);

  if (props.visible !== wasVisible) {
    setWasVisible(props.visible);
    if (props.visible) {
      setName("");
      setLabel("");
      setSelectedEnvId(defaultEnvId);
      setHatched(false);
      setError(null);
      eggScaleSv.set(1);
      eggWobbleSv.set(0);
    }
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads adoptable T3 projects from gateway when sheet opens
  useEffect(() => {
    if (!visible || !fetchAdoptableProjects) return;
    let cancelled = false;
    void fetchAdoptableProjects().then((projects) => {
      if (!cancelled) setAdoptableProjects(projects.filter((p) => !p.alreadyAdopted));
    });
    return () => {
      cancelled = true;
    };
  }, [visible, fetchAdoptableProjects]);

  const eggAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: eggScaleSv.value }, { rotate: `${eggWobbleSv.value}deg` }],
  }));

  const triggerHatchReveal = () => {
    setHatched(true);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    eggWobbleSv.set(
      withSequence(
        withTiming(-10, { duration: 70 }),
        withTiming(10, { duration: 70 }),
        withTiming(-6, { duration: 60 }),
        withSpring(0, { damping: 12, stiffness: 260 }),
      ),
    );
    eggScaleSv.set(
      withSequence(
        withTiming(0.86, { duration: 90 }),
        withSpring(1.16, { damping: 10, stiffness: 280 }),
        withSpring(1, { damping: 14, stiffness: 240 }),
      ),
    );
  };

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
        triggerHatchReveal();
        setTimeout(() => {
          setBusy(false);
          props.onClose();
        }, 520);
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : gt`Could not create Bot.`);
        setBusy(false);
      },
    );
  };

  const handleAdopt = (project: ThreebotAdoptableProject) => {
    if (!props.onAdoptProject) return;
    setBusy(true);
    setError(null);
    void props
      .onAdoptProject({
        projectId: project.id,
        name: project.title,
        environmentId: project.environmentId ?? selectedEnvId,
      })
      .then(
        () => {
          triggerHatchReveal();
          setTimeout(() => {
            setBusy(false);
            props.onClose();
          }, 520);
        },
        (caught: unknown) => {
          setError(caught instanceof Error ? caught.message : gt`Could not adopt project.`);
          setBusy(false);
        },
      );
  };

  return (
    <ThreebotGlassSheet
      visible={props.visible}
      onClose={props.onClose}
      title={gt`New Bot`}
      subtitle={gt`Hatch a new companion or adopt a project`}
      detents={[0.62, 0.88]}
      footer={
        <Button
          tone="primary"
          fullWidth
          label={hatched ? gt`Hatched!` : gt`Hatch Bot`}
          loading={busy && !hatched}
          disabled={!name.trim() || busy}
          onPress={handleCreate}
        />
      }
    >
      <View className="items-center py-1">
        <Animated.View style={eggAnimatedStyle}>
          {hatched ? (
            <TamaBotOrb expressionOverride="excited" size={64} />
          ) : (
            <View
              className="h-16 w-14 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(124, 102, 255, 0.24)" : "rgba(99, 102, 241, 0.14)",
                borderWidth: 1.5,
                borderColor: isDark ? "rgba(182, 166, 255, 0.55)" : "rgba(99, 102, 241, 0.35)",
              }}
            >
              <SymbolView name="plus" size={24} tintColorClassName="accent-primary" />
            </View>
          )}
        </Animated.View>
      </View>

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

      {adoptableProjects.length > 0 && props.onAdoptProject ? (
        <ThreebotGlassCard className="gap-2.5 p-4">
          <Text className="font-t3-medium text-xs text-foreground-muted">
            {gt`Or adopt an existing project`}
          </Text>
          <View className="gap-2">
            {adoptableProjects.slice(0, 5).map((project) => (
              <Pressable
                key={project.id}
                disabled={busy}
                onPress={() => handleAdopt(project)}
                className="flex-row items-center justify-between gap-2 rounded-2xl px-3 py-2.5 active:opacity-80"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.05)",
                }}
              >
                <View className="min-w-0 flex-1">
                  <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
                    {project.title}
                  </Text>
                  {project.cwd ? (
                    <Text className="font-mono text-[10px] text-foreground-muted" numberOfLines={1}>
                      {project.cwd}
                    </Text>
                  ) : null}
                </View>
                <Text className="text-xs font-t3-medium text-primary">{gt`Adopt`}</Text>
              </Pressable>
            ))}
          </View>
        </ThreebotGlassCard>
      ) : null}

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
