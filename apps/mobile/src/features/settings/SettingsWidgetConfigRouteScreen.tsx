import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { BackHandler, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SliderRow } from "../../components/ui/SliderRow";
import { environmentCatalog } from "../../connection/catalog";
import {
  getLatestAndroidWidgetSnapshots,
  getPlacedAndroidWidgetConfig,
  resetPlacedAndroidWidgetConfig,
  savePlacedAndroidWidgetConfig,
} from "../../widgets/androidWidgetBridge";
import {
  applyWidgetStylePreset,
  createDefaultWidgetConfig,
  WIDGET_ACCENT_SWATCHES,
  WIDGET_BACKGROUND_SWATCHES,
  WIDGET_CORNER_RADIUS_MAX,
  WIDGET_CORNER_RADIUS_MIN,
  WIDGET_FONT_SCALE_MAX,
  WIDGET_FONT_SCALE_MIN,
  WIDGET_MAX_ROWS_MAX,
  WIDGET_MAX_ROWS_MIN,
  WIDGET_OPACITY_MAX,
  WIDGET_OPACITY_MIN,
  WIDGET_TEXT_SWATCHES,
  type AgentWidgetSortOrder,
  type AgentWidgetTapAction,
  type AndroidWidgetInstanceConfig,
  type AndroidWidgetKind,
  type UsageWidgetDisplayStyle,
  type UsageWidgetLimitKinds,
  type UsageWidgetValueMode,
  type WidgetAccentColorMode,
  type WidgetBackgroundMode,
  type WidgetColorMode,
  type WidgetColorScheme,
  type WidgetCornerMode,
  type WidgetDensity,
  type WidgetStylePreset,
} from "../../widgets/androidWidgetConfig";
import type { AndroidAgentActivitySnapshot } from "../../widgets/agentActivityAndroidSnapshot";
import { getLatestAndroidAgentSnapshot } from "../../widgets/publishAgentActivityWidget";
import { getLatestAndroidUsageSnapshot } from "../../widgets/publishSubscriptionUsage";
import type { SubscriptionUsageSnapshot } from "../../widgets/subscriptionUsageSnapshot";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { WidgetLivePreview } from "./widgets/WidgetLivePreview";

type WidgetConfigScreenProps = StaticScreenProps<{
  readonly appWidgetId: string;
  readonly kind?: string;
  readonly widthDp?: string;
  readonly heightDp?: string;
  readonly fromConfigure?: string;
}>;

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function toggleListMember(list: ReadonlyArray<string>, value: string): ReadonlyArray<string> {
  if (list.includes(value)) {
    return list.filter((entry) => entry !== value);
  }
  return [...list, value];
}

function SwatchRow(props: {
  readonly swatches: ReadonlyArray<string>;
  readonly selectedHex: string;
  readonly onSelect: (hex: string) => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-2.5 px-4 pb-4 pt-1">
      {props.swatches.map((hex) => {
        const selected = hex.toUpperCase() === props.selectedHex.toUpperCase();
        return (
          <Pressable
            key={hex}
            accessibilityRole="button"
            accessibilityLabel={hex}
            accessibilityState={{ selected }}
            onPress={() => props.onSelect(hex)}
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              backgroundColor: hex,
              borderWidth: selected ? 3 : 1.5,
              borderColor: selected ? "#6E9BFF" : "rgba(255, 255, 255, 0.35)",
            }}
          />
        );
      })}
    </View>
  );
}

export function SettingsWidgetConfigRouteScreen({ route }: WidgetConfigScreenProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);

  const appWidgetId = Number.parseInt(route.params.appWidgetId, 10) || 0;
  const routeKind: AndroidWidgetKind = route.params.kind === "usage" ? "usage" : "agents";
  const initialWidthDp = parsePositiveInt(route.params.widthDp, 320);
  const initialHeightDp = parsePositiveInt(route.params.heightDp, 162);
  const fromConfigure = route.params.fromConfigure === "1";

  const [config, setConfig] = useState<AndroidWidgetInstanceConfig>(() =>
    createDefaultWidgetConfig(routeKind),
  );
  const [actualSize, setActualSize] = useState({
    widthDp: initialWidthDp,
    heightDp: initialHeightDp,
  });
  const [previewSizeId, setPreviewSizeId] = useState("actual");
  const [usageSnapshot, setUsageSnapshot] = useState<SubscriptionUsageSnapshot | null>(() =>
    getLatestAndroidUsageSnapshot(),
  );
  const [agentsSnapshot, setAgentsSnapshot] = useState<AndroidAgentActivitySnapshot | null>(() =>
    getLatestAndroidAgentSnapshot(),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted per-instance Android widget config and cached native snapshots on mount
  useEffect(() => {
    let active = true;
    void Promise.all([
      appWidgetId > 0
        ? getPlacedAndroidWidgetConfig(appWidgetId, routeKind)
        : Promise.resolve(null),
      getLatestAndroidWidgetSnapshots(),
    ]).then(([placedRecord, nativeSnapshots]) => {
      if (!active) return;
      if (placedRecord) {
        setConfig(placedRecord.config);
        setActualSize({ widthDp: placedRecord.widthDp, heightDp: placedRecord.heightDp });
      }
      if (nativeSnapshots.usage) setUsageSnapshot(nativeSnapshots.usage);
      if (nativeSnapshots.agents) setAgentsSnapshot(nativeSnapshots.agents);
    });
    return () => {
      active = false;
    };
  }, [appWidgetId, routeKind]);

  const updateConfig = (
    updater: (current: AndroidWidgetInstanceConfig) => AndroidWidgetInstanceConfig,
  ) => {
    setConfig((current) => {
      const next = updater(current);
      if (appWidgetId > 0) {
        void savePlacedAndroidWidgetConfig(appWidgetId, next);
      }
      return next;
    });
  };

  const handleReset = () => {
    const defaults = createDefaultWidgetConfig(config.kind);
    setConfig(defaults);
    if (appWidgetId > 0) {
      void resetPlacedAndroidWidgetConfig(appWidgetId, config.kind);
    }
  };

  const appAccentHex = themeVariables?.["--color-primary"] ?? "#6E9BFF";
  const screenTitle = config.kind === "usage" ? gt("Usage") : gt("Agents");

  const availableEnvironments = (() => {
    const map = new Map<string, string>();
    for (const [environmentId, entry] of catalog.entries ?? []) {
      map.set(environmentId, entry.target.label);
    }
    for (const row of agentsSnapshot?.rows ?? []) {
      if (!map.has(row.environmentId)) {
        map.set(row.environmentId, row.environmentLabel || row.environmentId);
      }
    }
    return [...map.entries()].map(([id, label]) => ({ id, label }));
  })();

  const availableProjects = (() => {
    const map = new Map<string, string>();
    for (const row of agentsSnapshot?.rows ?? []) {
      const key = row.projectKey ?? `${row.environmentId}:${row.projectTitle}`;
      if (row.projectTitle && !map.has(key)) {
        map.set(key, row.projectTitle);
      }
    }
    return [...map.entries()].map(([key, label]) => ({ key, label }));
  })();

  const availableProviders = (() => {
    const list: Array<{ id: string; label: string }> = [];
    const seen = new Set<string>();
    for (const provider of usageSnapshot?.providers ?? []) {
      const id = (provider.driver ?? provider.name).trim();
      if (!id || seen.has(id.toLowerCase())) continue;
      seen.add(id.toLowerCase());
      list.push({ id, label: provider.name });
    }
    if (list.length === 0) {
      list.push(
        { id: "claudeAgent", label: "Claude" },
        { id: "antigravity", label: "Antigravity" },
        { id: "codex", label: "Codex" },
      );
    }
    return list;
  })();

  const stylePresets: ReadonlyArray<{ readonly value: WidgetStylePreset; readonly label: string }> =
    [
      { value: "liquidGlass", label: gt("Liquid Glass") },
      { value: "solid", label: gt("Solid") },
      { value: "transparent", label: gt("Transparent") },
      { value: "oneUi", label: gt("Match One UI") },
    ];

  return (
    <SettingsScreen
      title={screenTitle}
      trailing={
        fromConfigure ? (
          <Button
            label={gt("Done")}
            tone="primary"
            size="compact"
            onPress={() => {
              if (Platform.OS === "android") {
                BackHandler.exitApp();
              } else if (navigation.canGoBack()) {
                navigation.goBack();
              }
            }}
          />
        ) : undefined
      }
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 36 }}
      >
        <WidgetLivePreview
          config={config}
          actualWidthDp={actualSize.widthDp}
          actualHeightDp={actualSize.heightDp}
          previewSizeId={previewSizeId}
          onSelectPreviewSize={setPreviewSizeId}
          systemColorScheme={themeAppearance}
          appAccentHex={appAccentHex}
          usageSnapshot={usageSnapshot}
          agentsSnapshot={agentsSnapshot}
        />

        <SettingsSection
          title={gt("Style & shape")}
          footer={
            appWidgetId > 0
              ? gt("Changes apply immediately to this widget instance.")
              : gt("Preview mode: place a widget on your home screen to save per-instance styles.")
          }
        >
          <View className="gap-3 p-4">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {gt("Preset")}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {stylePresets.map((preset) => (
                <Chip
                  key={preset.value}
                  label={preset.label}
                  selected={config.look.stylePreset === preset.value}
                  onPress={() =>
                    updateConfig((current) => ({
                      ...current,
                      look: applyWidgetStylePreset(current.look, preset.value),
                    }))
                  }
                />
              ))}
            </View>
          </View>

          <View className="gap-2 px-4 pb-4">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {gt("Color mode")}
            </Text>
            <SegmentedControl<WidgetColorScheme>
              variant="card"
              selected={config.look.colorScheme}
              options={[
                { value: "auto", label: gt("Auto") },
                { value: "dark", label: gt("Dark") },
                { value: "light", label: gt("Light") },
              ]}
              onSelect={(colorScheme) =>
                updateConfig((current) => ({ ...current, look: { ...current.look, colorScheme } }))
              }
            />
          </View>

          <View className="gap-2 px-4 pb-4">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {gt("Corner shape")}
            </Text>
            <SegmentedControl<WidgetCornerMode>
              variant="card"
              selected={config.look.cornerMode}
              options={[
                { value: "launcher", label: gt("Launcher") },
                { value: "custom", label: gt("Custom") },
                { value: "square", label: gt("Square") },
              ]}
              onSelect={(cornerMode) =>
                updateConfig((current) => ({ ...current, look: { ...current.look, cornerMode } }))
              }
            />
          </View>

          {config.look.cornerMode === "custom" ? (
            <SliderRow
              icon="square.grid.2x2"
              label={gt("Corner radius")}
              value={config.look.cornerRadiusDp}
              min={WIDGET_CORNER_RADIUS_MIN}
              max={WIDGET_CORNER_RADIUS_MAX}
              step={2}
              valueLabel={`${config.look.cornerRadiusDp} dp`}
              onChange={(cornerRadiusDp) =>
                updateConfig((current) => ({
                  ...current,
                  look: { ...current.look, cornerRadiusDp },
                }))
              }
            />
          ) : null}

          <SettingsSwitchRow
            icon="eye"
            label={gt("Show header & logo")}
            value={config.look.showHeader}
            onValueChange={(showHeader) =>
              updateConfig((current) => ({ ...current, look: { ...current.look, showHeader } }))
            }
          />
          <SettingsSwitchRow
            icon="circle.dashed"
            label={gt("Glass border")}
            value={config.look.showBorder}
            onValueChange={(showBorder) =>
              updateConfig((current) => ({ ...current, look: { ...current.look, showBorder } }))
            }
          />
        </SettingsSection>

        <SettingsSection title={gt("Background & colors")}>
          <View className="gap-2 p-4">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {gt("Background")}
            </Text>
            <SegmentedControl<WidgetBackgroundMode>
              variant="card"
              selected={config.look.backgroundMode}
              options={[
                { value: "appTheme", label: gt("App") },
                { value: "dynamic", label: gt("Dynamic") },
                { value: "solid", label: gt("Solid") },
                { value: "wallpaperTint", label: gt("Wallpaper") },
              ]}
              onSelect={(backgroundMode) =>
                updateConfig((current) => ({
                  ...current,
                  look: { ...current.look, backgroundMode },
                }))
              }
            />
          </View>

          {config.look.backgroundMode === "solid" ? (
            <SwatchRow
              swatches={WIDGET_BACKGROUND_SWATCHES}
              selectedHex={config.look.backgroundColor}
              onSelect={(backgroundColor) =>
                updateConfig((current) => ({
                  ...current,
                  look: { ...current.look, backgroundColor },
                }))
              }
            />
          ) : null}

          <SliderRow
            icon="photo"
            label={gt("Background opacity")}
            value={config.look.backgroundOpacity}
            min={WIDGET_OPACITY_MIN}
            max={WIDGET_OPACITY_MAX}
            step={2}
            valueLabel={`${config.look.backgroundOpacity}%`}
            onChange={(backgroundOpacity) =>
              updateConfig((current) => ({
                ...current,
                look: { ...current.look, backgroundOpacity },
              }))
            }
          />

          <View className="gap-2 px-4 pb-3">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {gt("Text color")}
            </Text>
            <SegmentedControl<WidgetColorMode>
              variant="card"
              selected={config.look.textColorMode}
              options={[
                { value: "auto", label: gt("Auto") },
                { value: "custom", label: gt("Custom") },
              ]}
              onSelect={(textColorMode) =>
                updateConfig((current) => ({
                  ...current,
                  look: { ...current.look, textColorMode },
                }))
              }
            />
          </View>

          {config.look.textColorMode === "custom" ? (
            <SwatchRow
              swatches={WIDGET_TEXT_SWATCHES}
              selectedHex={config.look.textColor}
              onSelect={(textColor) =>
                updateConfig((current) => ({ ...current, look: { ...current.look, textColor } }))
              }
            />
          ) : null}

          <View className="gap-2 px-4 pb-3">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {gt("Accent color")}
            </Text>
            <SegmentedControl<WidgetAccentColorMode>
              variant="card"
              selected={config.look.accentColorMode}
              options={[
                { value: "app", label: gt("App") },
                { value: "dynamic", label: gt("Dynamic") },
                { value: "custom", label: gt("Custom") },
              ]}
              onSelect={(accentColorMode) =>
                updateConfig((current) => ({
                  ...current,
                  look: { ...current.look, accentColorMode },
                }))
              }
            />
          </View>

          {config.look.accentColorMode === "custom" ? (
            <SwatchRow
              swatches={WIDGET_ACCENT_SWATCHES}
              selectedHex={config.look.accentColor}
              onSelect={(accentColor) =>
                updateConfig((current) => ({ ...current, look: { ...current.look, accentColor } }))
              }
            />
          ) : null}
        </SettingsSection>

        <SettingsSection title={gt("Typography & density")}>
          <SliderRow
            icon="textformat.size"
            label={gt("Font scale")}
            value={config.look.fontScale}
            min={WIDGET_FONT_SCALE_MIN}
            max={WIDGET_FONT_SCALE_MAX}
            step={0.05}
            valueLabel={`${Math.round(config.look.fontScale * 100)}%`}
            onChange={(fontScale) =>
              updateConfig((current) => ({
                ...current,
                look: { ...current.look, fontScale: Number(fontScale.toFixed(2)) },
              }))
            }
          />
          <View className="gap-2 px-4 pb-4">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {gt("Density")}
            </Text>
            <SegmentedControl<WidgetDensity>
              variant="card"
              selected={config.look.density}
              options={[
                { value: "compact", label: gt("Compact") },
                { value: "regular", label: gt("Regular") },
              ]}
              onSelect={(density) =>
                updateConfig((current) => ({ ...current, look: { ...current.look, density } }))
              }
            />
          </View>
        </SettingsSection>

        {config.kind === "agents" ? (
          <SettingsSection title={gt("Agents content")}>
            {availableEnvironments.length > 0 ? (
              <View className="gap-2 p-4">
                <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                  {gt("Environments")}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  <Chip
                    size="small"
                    label={gt("All")}
                    selected={config.agents.environmentIds.length === 0}
                    onPress={() =>
                      updateConfig((current) => ({
                        ...current,
                        agents: { ...current.agents, environmentIds: [] },
                      }))
                    }
                  />
                  {availableEnvironments.map((env) => (
                    <Chip
                      key={env.id}
                      size="small"
                      label={env.label}
                      selected={config.agents.environmentIds.includes(env.id)}
                      onPress={() =>
                        updateConfig((current) => ({
                          ...current,
                          agents: {
                            ...current.agents,
                            environmentIds: toggleListMember(current.agents.environmentIds, env.id),
                          },
                        }))
                      }
                    />
                  ))}
                </View>
              </View>
            ) : null}

            {availableProjects.length > 0 ? (
              <View className="gap-2 px-4 pb-4">
                <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                  {gt("Projects")}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  <Chip
                    size="small"
                    label={gt("All")}
                    selected={config.agents.projectKeys.length === 0}
                    onPress={() =>
                      updateConfig((current) => ({
                        ...current,
                        agents: { ...current.agents, projectKeys: [] },
                      }))
                    }
                  />
                  {availableProjects.map((project) => (
                    <Chip
                      key={project.key}
                      size="small"
                      label={project.label}
                      selected={config.agents.projectKeys.includes(project.key)}
                      onPress={() =>
                        updateConfig((current) => ({
                          ...current,
                          agents: {
                            ...current.agents,
                            projectKeys: toggleListMember(current.agents.projectKeys, project.key),
                          },
                        }))
                      }
                    />
                  ))}
                </View>
              </View>
            ) : null}

            <SettingsSwitchRow
              icon="bolt.circle"
              label={gt("Working")}
              value={config.agents.states.working}
              onValueChange={(working) =>
                updateConfig((current) => ({
                  ...current,
                  agents: {
                    ...current.agents,
                    states: { ...current.agents.states, working },
                  },
                }))
              }
            />
            <SettingsSwitchRow
              icon="exclamationmark.shield"
              label={gt("Waiting for approval")}
              value={config.agents.states.waiting}
              onValueChange={(waiting) =>
                updateConfig((current) => ({
                  ...current,
                  agents: {
                    ...current.agents,
                    states: { ...current.agents.states, waiting },
                  },
                }))
              }
            />
            <SettingsSwitchRow
              icon="questionmark.bubble"
              label={gt("Needs input")}
              value={config.agents.states.needsInput}
              onValueChange={(needsInput) =>
                updateConfig((current) => ({
                  ...current,
                  agents: {
                    ...current.agents,
                    states: { ...current.agents.states, needsInput },
                  },
                }))
              }
            />
            <SettingsSwitchRow
              icon="checkmark.circle"
              label={gt("Done")}
              value={config.agents.states.done}
              onValueChange={(done) =>
                updateConfig((current) => ({
                  ...current,
                  agents: {
                    ...current.agents,
                    states: { ...current.agents.states, done },
                  },
                }))
              }
            />
            <SettingsSwitchRow
              icon="exclamationmark.triangle"
              label={gt("Errors")}
              value={config.agents.states.error}
              onValueChange={(error) =>
                updateConfig((current) => ({
                  ...current,
                  agents: {
                    ...current.agents,
                    states: { ...current.agents.states, error },
                  },
                }))
              }
            />

            <SliderRow
              icon="list.number"
              label={gt("Max rows")}
              value={config.agents.maxRows}
              min={WIDGET_MAX_ROWS_MIN}
              max={WIDGET_MAX_ROWS_MAX}
              step={1}
              valueLabel={`${config.agents.maxRows}`}
              onChange={(maxRows) =>
                updateConfig((current) => ({ ...current, agents: { ...current.agents, maxRows } }))
              }
            />

            <View className="gap-2 px-4 pb-4">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt("Sort order")}
              </Text>
              <SegmentedControl<AgentWidgetSortOrder>
                variant="card"
                selected={config.agents.sortOrder}
                options={[
                  { value: "priority", label: gt("Priority") },
                  { value: "recent", label: gt("Recent") },
                  { value: "project", label: gt("Project") },
                ]}
                onSelect={(sortOrder) =>
                  updateConfig((current) => ({
                    ...current,
                    agents: { ...current.agents, sortOrder },
                  }))
                }
              />
            </View>

            <SettingsSwitchRow
              icon="robot"
              label={gt("Show model & provider")}
              value={config.agents.showModelProvider}
              onValueChange={(showModelProvider) =>
                updateConfig((current) => ({
                  ...current,
                  agents: { ...current.agents, showModelProvider },
                }))
              }
            />
            <SettingsSwitchRow
              icon="clock"
              label={gt("Show elapsed time")}
              value={config.agents.showElapsedTime}
              onValueChange={(showElapsedTime) =>
                updateConfig((current) => ({
                  ...current,
                  agents: { ...current.agents, showElapsedTime },
                }))
              }
            />

            <View className="gap-2 px-4 pb-4">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt("Tap action")}
              </Text>
              <SegmentedControl<AgentWidgetTapAction>
                variant="card"
                selected={config.agents.tapAction}
                options={[
                  { value: "openThread", label: gt("Open thread") },
                  { value: "openApp", label: gt("Open app") },
                ]}
                onSelect={(tapAction) =>
                  updateConfig((current) => ({
                    ...current,
                    agents: { ...current.agents, tapAction },
                  }))
                }
              />
            </View>
          </SettingsSection>
        ) : (
          <SettingsSection title={gt("Usage content")}>
            <View className="gap-2 p-4">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt("Providers")}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                <Chip
                  size="small"
                  label={gt("All")}
                  selected={config.usage.providerIds.length === 0}
                  onPress={() =>
                    updateConfig((current) => ({
                      ...current,
                      usage: { ...current.usage, providerIds: [] },
                    }))
                  }
                />
                {availableProviders.map((provider) => (
                  <Chip
                    key={provider.id}
                    size="small"
                    label={provider.label}
                    selected={config.usage.providerIds.includes(provider.id)}
                    onPress={() =>
                      updateConfig((current) => ({
                        ...current,
                        usage: {
                          ...current.usage,
                          providerIds: toggleListMember(current.usage.providerIds, provider.id),
                        },
                      }))
                    }
                  />
                ))}
              </View>
            </View>

            <View className="gap-2 px-4 pb-4">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt("Limits")}
              </Text>
              <SegmentedControl<UsageWidgetLimitKinds>
                variant="card"
                selected={config.usage.limitKinds}
                options={[
                  { value: "both", label: gt("Both") },
                  { value: "session", label: gt("Session") },
                  { value: "weekly", label: gt("Weekly") },
                ]}
                onSelect={(limitKinds) =>
                  updateConfig((current) => ({
                    ...current,
                    usage: { ...current.usage, limitKinds },
                  }))
                }
              />
            </View>

            <View className="gap-2 px-4 pb-4">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt("Display style")}
              </Text>
              <SegmentedControl<UsageWidgetDisplayStyle>
                variant="card"
                selected={config.usage.displayStyle}
                options={[
                  { value: "bars", label: gt("Bars") },
                  { value: "rings", label: gt("Rings") },
                  { value: "numbers", label: gt("Numbers") },
                  { value: "compact", label: gt("Compact") },
                ]}
                onSelect={(displayStyle) =>
                  updateConfig((current) => ({
                    ...current,
                    usage: { ...current.usage, displayStyle },
                  }))
                }
              />
            </View>

            <View className="gap-2 px-4 pb-4">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt("Percentage mode")}
              </Text>
              <SegmentedControl<UsageWidgetValueMode>
                variant="card"
                selected={config.usage.valueMode}
                options={[
                  { value: "remaining", label: gt("Remaining") },
                  { value: "used", label: gt("Used") },
                ]}
                onSelect={(valueMode) =>
                  updateConfig((current) => ({
                    ...current,
                    usage: { ...current.usage, valueMode },
                  }))
                }
              />
            </View>

            <SettingsSwitchRow
              icon="clock"
              label={gt("Show reset time")}
              value={config.usage.showResetTime}
              onValueChange={(showResetTime) =>
                updateConfig((current) => ({
                  ...current,
                  usage: { ...current.usage, showResetTime },
                }))
              }
            />
          </SettingsSection>
        )}

        <View className="pt-1">
          <Button
            label={gt("Reset to defaults")}
            icon="arrow.uturn.backward"
            tone="secondary"
            fullWidth
            onPress={handleReset}
          />
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}
