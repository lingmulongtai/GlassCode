import { useGT } from "gt-react-native";
import { Platform } from "react-native";

import { SliderRow } from "../../../../components/ui/SliderRow";
import { HEADER_CORNER_RADIUS } from "../../../../lib/liquidGlass";
import { useLiquidGlass } from "../../../liquid-glass/LiquidGlassProvider";
import { SettingsRow } from "../../components/SettingsRow";
import { SettingsSection } from "../../components/SettingsSection";
import { SettingsSwitchRow } from "../../components/SettingsSwitchRow";

/** Unified Liquid Glass controls: SegmentTick haptics, capability readout, and Dev glass tuning. */
export function LiquidGlassAppearanceSection() {
  const gt = useGT();
  const {
    isReady,
    capabilities,
    glassSettings,
    hapticsEnabled,
    setHapticsEnabled,
    headerCornerRadius,
    setHeaderCornerRadius,
  } = useLiquidGlass();

  if (Platform.OS !== "android") return null;

  const renderTier = capabilities.supportsRefraction
    ? gt("AGSL Refraction (API {api})", { api: capabilities.apiLevel })
    : capabilities.supportsBlur
      ? gt("Backdrop Blur (API {api})", { api: capabilities.apiLevel })
      : gt("Tinted Fallback");

  return (
    <SettingsSection
      title={gt("Liquid Glass")}
      footer={gt(
        "GlassCode runs exclusively on the CodexBar-android Liquid Glass system with real-time edge refraction and Glisse press-and-drag controls.",
      )}
    >
      <SettingsSwitchRow
        disabled={!isReady}
        icon="waveform"
        label={gt("Haptic feedback")}
        subtitle={gt(
          "Emit a single Android SegmentTick pulse when glass tabs, switches, or sliders lift.",
        )}
        value={hapticsEnabled}
        onValueChange={setHapticsEnabled}
      />
      <SliderRow
        disabled={!isReady}
        icon="point.topleft.down.curvedto.point.bottomright.up"
        label={gt("Header corner radius")}
        min={HEADER_CORNER_RADIUS.min}
        max={HEADER_CORNER_RADIUS.max}
        step={1}
        value={headerCornerRadius}
        valueLabel={gt("{radius} dp", { radius: headerCornerRadius })}
        onChange={setHeaderCornerRadius}
      />
      <SettingsRow
        icon="slider.horizontal.3"
        label={gt("Dev glass tuning")}
        value={gt("Material & animation · {speed}×", {
          speed: glassSettings.animationSpeed.toFixed(2).replace(/\.00$/, ""),
        })}
        valuePosition="below"
        target="SettingsDevGlass"
      />
      <SettingsRow
        icon="info.circle"
        label={gt("Renderer")}
        value={renderTier}
        valuePosition="trailing"
        disabled
        onPress={() => undefined}
      />
    </SettingsSection>
  );
}
