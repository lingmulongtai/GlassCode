import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import {
  BASE_FONT_SIZE_STEP,
  MAX_BASE_FONT_SIZE,
  MIN_BASE_FONT_SIZE,
} from "../../../../lib/appearancePreferences";
import {
  MOBILE_FONT_CATALOG,
  MOBILE_FONT_FAMILIES,
  MOBILE_MONO_FONT_CATALOG,
  MOBILE_MONO_FONT_FAMILIES,
} from "../../../../lib/fontFamilies";
import { SettingsRow } from "../../components/SettingsRow";
import { SettingsSection } from "../../components/SettingsSection";
import { SettingsSwitchRow } from "../../components/SettingsSwitchRow";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";
import {
  AppearancePreviewSeparator,
  TextAppearancePreview,
} from "../components/AppearancePreviews";
import { FontPickerSheet, SYSTEM_FONT_LABEL } from "../components/FontPickerSheet";
import { FontSizeSliderRow } from "../components/FontSizeSliderRow";

export function TextAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const [openPicker, setOpenPicker] = useState<"ui" | "mono" | null>(null);
  const {
    isReady,
    appearance,
    setBaseFontSize,
    fontId,
    setFontId,
    monoFontId,
    setMonoFontId,
    mathRenderingEnabled,
    setMathRenderingEnabled,
  } = useAppearancePreferences();

  const fontRowLabel = gt("Font", { $context: "settings row for the app typeface" });
  const monoFontRowLabel = gt("Monospace font", {
    $context: "settings row for the typeface of code, diffs, and the terminal",
  });

  const selectedUiEntry = MOBILE_FONT_CATALOG.find((entry) => entry.id === fontId);
  const selectedUiLabel = fontId === "system" ? m(SYSTEM_FONT_LABEL) : selectedUiEntry?.displayName;
  const selectedUiFamilies = MOBILE_FONT_FAMILIES[fontId];

  const selectedMonoEntry = MOBILE_MONO_FONT_CATALOG.find((entry) => entry.id === monoFontId);
  const selectedMonoLabel =
    monoFontId === "system" ? m(SYSTEM_FONT_LABEL) : selectedMonoEntry?.displayName;

  return (
    <>
      <SettingsSection title={gt("Text", { $context: "settings section for text size" })}>
        <TextAppearancePreview fontSize={appearance.baseFontSize} />
        <AppearancePreviewSeparator />
        <FontSizeSliderRow
          disabled={!isReady}
          icon="textformat.size"
          label={gt("Text size")}
          max={MAX_BASE_FONT_SIZE}
          min={MIN_BASE_FONT_SIZE}
          onChange={setBaseFontSize}
          step={BASE_FONT_SIZE_STEP}
          value={appearance.baseFontSize}
          valueLabel={gt("{size} pt", { size: appearance.baseFontSize })}
        />
        <SettingsRow
          disabled={!isReady}
          icon="textformat"
          label={fontRowLabel}
          valuePosition="trailing"
          value={selectedUiLabel}
          valueFontFamily={
            fontId === "system" ? selectedUiFamilies.regular : selectedUiFamilies.medium
          }
          onPress={() => setOpenPicker("ui")}
        />
        <SettingsRow
          disabled={!isReady}
          icon="chevron.left.forwardslash.chevron.right"
          label={monoFontRowLabel}
          valuePosition="trailing"
          value={selectedMonoLabel}
          valueFontFamily={MOBILE_MONO_FONT_FAMILIES[monoFontId]}
          onPress={() => setOpenPicker("mono")}
        />
        <SettingsSwitchRow
          disabled={!isReady}
          icon="plusminus"
          label={gt("Render math")}
          value={mathRenderingEnabled}
          onValueChange={setMathRenderingEnabled}
        />
      </SettingsSection>
      {openPicker === "ui" ? (
        <FontPickerSheet
          mode="ui"
          title={fontRowLabel}
          selected={fontId}
          disabled={!isReady}
          onSelect={setFontId}
          onClose={() => setOpenPicker(null)}
        />
      ) : openPicker === "mono" ? (
        <FontPickerSheet
          mode="mono"
          title={monoFontRowLabel}
          selected={monoFontId}
          disabled={!isReady}
          onSelect={setMonoFontId}
          onClose={() => setOpenPicker(null)}
        />
      ) : null}
    </>
  );
}
