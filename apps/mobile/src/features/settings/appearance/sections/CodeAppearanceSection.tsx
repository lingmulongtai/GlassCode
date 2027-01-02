import { useGT } from "gt-react-native";
import {
  CODE_FONT_SIZE_STEP,
  MAX_CODE_FONT_SIZE,
  MIN_CODE_FONT_SIZE,
} from "../../../../lib/appearancePreferences";
import { SettingsSection } from "../../components/SettingsSection";
import { SettingsSwitchRow } from "../../components/SettingsSwitchRow";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";
import {
  AppearancePreviewSeparator,
  CodeAppearancePreview,
} from "../components/AppearancePreviews";
import { FontSizeSliderRow } from "../components/FontSizeSliderRow";

export function CodeAppearanceSection() {
  const gt = useGT();
  const {
    isReady,
    appearance,
    setCodeFontSize,
    setCodeWordBreak,
    diffStyle,
    setDiffStyle,
    diffIgnoreWhitespace,
    setDiffIgnoreWhitespace,
    diffStartCollapsed,
    setDiffStartCollapsed,
  } = useAppearancePreferences();
  const custom = appearance.isCodeFontSizeCustom;

  const handleToggleCustom = (enabled: boolean) => {
    setCodeFontSize(enabled ? appearance.codeFontSize : null);
  };

  return (
    <SettingsSection title={gt`Code & Diffs`}>
      <CodeAppearancePreview
        fontSize={appearance.codeFontSize}
        wordBreak={appearance.codeWordBreak}
      />
      <AppearancePreviewSeparator />
      <SettingsSwitchRow
        disabled={!isReady}
        icon="chevron.left.forwardslash.chevron.right"
        label={gt`Custom font size`}
        onValueChange={handleToggleCustom}
        value={custom}
      />
      {custom ? (
        <FontSizeSliderRow
          disabled={!isReady}
          icon="textformat.size"
          label={gt`Font size`}
          max={MAX_CODE_FONT_SIZE}
          min={MIN_CODE_FONT_SIZE}
          onChange={setCodeFontSize}
          step={CODE_FONT_SIZE_STEP}
          value={appearance.codeFontSize}
          valueLabel={gt`${{ size: appearance.codeFontSize }} pt`}
        />
      ) : null}
      <SettingsSwitchRow
        disabled={!isReady}
        icon="text.word.spacing"
        label={gt`Word break`}
        onValueChange={setCodeWordBreak}
        value={appearance.codeWordBreak}
      />
      <SettingsSwitchRow
        disabled={!isReady}
        icon="sidebar.left"
        label={gt`Compact diff bars`}
        subtitle={gt`Use crisp left gutter bars instead of full-row diff tinting.`}
        onValueChange={(enabled) => setDiffStyle(enabled ? "bars" : "tint")}
        value={diffStyle === "bars"}
      />
      <SettingsSwitchRow
        disabled={!isReady}
        icon="eye.slash"
        label={gt`Ignore whitespace changes`}
        subtitle={gt`Hide indentation and spacing-only line changes in diff reviews.`}
        onValueChange={setDiffIgnoreWhitespace}
        value={diffIgnoreWhitespace}
      />
      <SettingsSwitchRow
        disabled={!isReady}
        icon="chevron.up.chevron.down"
        label={gt`Start diff files collapsed`}
        subtitle={gt`Open multi-file reviews with files collapsed so you can scan paths first.`}
        onValueChange={setDiffStartCollapsed}
        value={diffStartCollapsed}
      />
    </SettingsSection>
  );
}
