import { useGT } from "gt-react-native";
import { Platform, View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { SymbolView } from "../../../../components/ui/AppSymbol";
import { SegmentedControl } from "../../../../components/ui/SegmentedControl";
import { SliderRow } from "../../../../components/ui/SliderRow";
import {
  HEADER_CORNER_RADIUS,
  glassClarityToMaterialPreset,
  type GlassMaterialPreset,
} from "../../../../lib/liquidGlass";
import type { GlassPowerMode } from "../../../../lib/powerSaveMode";
import { useLiquidGlass } from "../../../liquid-glass/LiquidGlassProvider";
import { SettingsRow } from "../../components/SettingsRow";
import { SettingsSection } from "../../components/SettingsSection";
import { SettingsSwitchRow } from "../../components/SettingsSwitchRow";

/** Unified Liquid Glass controls: material clarity, SegmentTick haptics, capability readout, and Dev glass tuning. */
export function LiquidGlassAppearanceSection() {
  const gt = useGT();
  const {
    isReady,
    capabilities,
    glassSettings,
    glassClarity,
    setGlassClarity,
    glassPowerMode,
    setGlassPowerMode,
    osPowerSaveMode,
    reduceTransparency,
    staticGlassActive,
    streamThrottleMode,
    setStreamThrottleMode,
    hapticsEnabled,
    setHapticsEnabled,
    headerCornerRadius,
    setHeaderCornerRadius,
  } = useLiquidGlass();

  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;

  const isIos = Platform.OS === "ios";
  const materialPreset = glassClarityToMaterialPreset(glassClarity);
  const clarityPercent = Math.round(glassClarity * 100);
  const clarityLabel =
    clarityPercent <= 0
      ? gt`Regular`
      : clarityPercent >= 100
        ? gt`Clear`
        : gt`${{ percent: clarityPercent }}%`;
  const baseRenderTier = isIos
    ? gt`iOS Liquid Glass`
    : capabilities.supportsRefraction
      ? gt`QuartzCore (API ${{ api: capabilities.apiLevel }})`
      : capabilities.supportsBlur
        ? gt`Backdrop Blur (API ${{ api: capabilities.apiLevel }})`
        : gt`Tinted Fallback`;
  const renderTier = staticGlassActive ? gt`${{ tier: baseRenderTier }} · Static` : baseRenderTier;
  const powerModeHint =
    glassPowerMode === "static"
      ? gt`Static`
      : glassPowerMode === "full"
        ? gt`Full`
        : reduceTransparency
          ? gt`Auto (Reduce Transparency)`
          : osPowerSaveMode
            ? gt`Auto (Battery Saver)`
            : gt`Auto`;

  return (
    <SettingsSection
      title={gt`Liquid Glass`}
      footer={
        isIos
          ? gt`trine uses Apple native Liquid Glass materials with concentric display-corner headers.`
          : gt`trine renders Apple QuartzCore Liquid Glass optics in real time with Regular and Clear clarity tuning.`
      }
    >
      <View className={isReady ? "gap-2.5 p-4" : "gap-2.5 p-4 opacity-45"}>
        <View className="flex-row items-center gap-3">
          <SymbolView name="eye" size={20} tintColorClassName="accent-icon" />
          <Text className="min-w-0 flex-1 text-base">{gt`Glass material`}</Text>
          <Text className="text-sm font-t3-medium text-foreground-muted">{clarityLabel}</Text>
        </View>
        <SegmentedControl<GlassMaterialPreset>
          variant="card"
          options={[
            { label: gt`Regular`, value: "regular" },
            { label: gt`Clear`, value: "clear" },
          ]}
          selected={materialPreset}
          onSelect={(preset) => {
            if (!isReady) return;
            setGlassClarity(preset === "clear" ? 1 : 0);
          }}
        />
      </View>
      {!isIos ? (
        <SliderRow
          disabled={!isReady}
          icon="circle.lefthalf.filled"
          label={gt`Glass clarity`}
          min={0}
          max={100}
          step={5}
          value={clarityPercent}
          valueLabel={clarityLabel}
          onPreviewChange={(percent) => setGlassClarity(percent / 100, { preview: true })}
          onChange={(percent) => setGlassClarity(percent / 100)}
        />
      ) : null}
      <View className={isReady ? "gap-2.5 p-4" : "gap-2.5 p-4 opacity-45"}>
        <View className="flex-row items-center gap-3">
          <SymbolView name="bolt.fill" size={20} tintColorClassName="accent-icon" />
          <Text className="min-w-0 flex-1 text-base">{gt`Glass power mode`}</Text>
          <Text className="text-sm font-t3-medium text-foreground-muted">{powerModeHint}</Text>
        </View>
        <SegmentedControl<GlassPowerMode>
          variant="card"
          options={[
            { label: gt`Auto`, value: "auto" },
            { label: gt`Full`, value: "full" },
            { label: gt`Static`, value: "static" },
          ]}
          selected={glassPowerMode}
          onSelect={(mode) => {
            if (!isReady) return;
            setGlassPowerMode(mode);
          }}
        />
        <Text className="text-xs leading-4 text-foreground-muted">
          {gt`Auto switches to Static Glass during Battery Saver or Reduce Transparency to save GPU and battery.`}
        </Text>
      </View>
      <SettingsSwitchRow
        disabled={!isReady}
        icon="leaf.fill"
        label={gt`Battery-saving stream throttle`}
        subtitle={gt`Coalesce rapid streaming tokens to ~4 fps during long replies; completes instantly when a turn finishes.`}
        value={streamThrottleMode}
        onValueChange={setStreamThrottleMode}
      />
      {!isIos ? (
        <SettingsSwitchRow
          disabled={!isReady}
          icon="waveform"
          label={gt`Haptic feedback`}
          subtitle={gt`Emit a single Android SegmentTick pulse when glass tabs, switches, or sliders lift.`}
          value={hapticsEnabled}
          onValueChange={setHapticsEnabled}
        />
      ) : null}
      <SliderRow
        disabled={!isReady}
        icon="point.topleft.down.curvedto.point.bottomright.up"
        label={gt`Header corner radius`}
        min={HEADER_CORNER_RADIUS.min}
        max={HEADER_CORNER_RADIUS.max}
        step={1}
        value={headerCornerRadius}
        valueLabel={
          isIos
            ? gt`${{ radius: headerCornerRadius }} pt`
            : gt`${{ radius: headerCornerRadius }} dp`
        }
        onChange={setHeaderCornerRadius}
      />
      {!isIos ? (
        <SettingsRow
          icon="slider.horizontal.3"
          label={gt`Dev glass tuning`}
          value={gt`Material & animation · ${{
            speed: glassSettings.animationSpeed.toFixed(2).replace(/\.00$/, ""),
          }}×`}
          valuePosition="below"
          target="SettingsDevGlass"
        />
      ) : null}
      <SettingsRow
        icon="info.circle"
        label={gt`Renderer`}
        value={renderTier}
        valuePosition="trailing"
        disabled
        onPress={() => undefined}
      />
    </SettingsSection>
  );
}
