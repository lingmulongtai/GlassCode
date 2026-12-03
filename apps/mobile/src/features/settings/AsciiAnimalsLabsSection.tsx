import { msg, useGT, useMessages } from "gt-react-native";
import { Platform, View } from "react-native";

import { Button } from "../../components/ui/Button";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SliderRow } from "../../components/ui/SliderRow";
import {
  ASCII_ANIMAL_IDS,
  ASCII_MAX_FPS_OPTIONS,
  ASCII_RANGES,
  DEFAULT_ASCII_ANIMALS_SETTINGS,
  type AsciiAnimalId,
} from "../../lib/asciiAnimalsBackground";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAsciiAnimalsSettings } from "../liquid-glass/useAsciiAnimalsSettings";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

const ASCII_ANIMALS_REPO_URL = "https://github.com/Pawan-webdeveloper/Ascii-Animals-extension";

const ANIMAL_META = {
  butterflies: { label: msg("Butterflies"), description: msg("Tap to scatter them") },
  koi: { label: msg("Koi"), description: msg("Tap to drop food pellets") },
  jellyfish: { label: msg("Jellyfish"), description: msg("Tap to make them pulse away") },
  dragonflies: { label: msg("Dragonflies"), description: msg("Tap to make them dart off") },
  frogs: { label: msg("Frogs"), description: msg("Tap to make them leap away") },
  cranes: { label: msg("Cranes"), description: msg("Tap to make them veer off course") },
  crabs: { label: msg("Crabs"), description: msg("Tap to make them bolt away") },
} as const satisfies Record<
  AsciiAnimalId,
  { readonly label: ReturnType<typeof msg>; readonly description: ReturnType<typeof msg> }
>;

const FPS_META = {
  15: { label: msg("15 fps"), description: msg("Lightest; motion looks stepped") },
  30: { label: msg("30 fps"), description: msg("Recommended balance of smoothness and battery") },
  60: { label: msg("60 fps"), description: msg("Smoothest; uses the most battery") },
} as const;

const fixed2 = (value: number) => value.toFixed(2);

export function AsciiAnimalsLabsSection() {
  const gt = useGT();
  const m = useMessages();
  const { isReady, settings, update } = useAsciiAnimalsSettings();
  if (Platform.OS !== "android") return null;

  const off = !isReady || !settings.enabled;
  const tune = settings.tune[settings.animal];
  const animalName = m(ANIMAL_META[settings.animal].label);
  const setTune = (patch: Partial<typeof tune>) =>
    update({ tune: { ...settings.tune, [settings.animal]: { ...tune, ...patch } } });
  const range = (
    key: keyof typeof ASCII_RANGES,
    props: {
      readonly label: string;
      readonly icon: Parameters<typeof SliderRow>[0]["icon"];
      readonly value: number;
      readonly valueLabel: string;
      readonly onChange: (value: number) => void;
      readonly disabled?: boolean;
    },
  ) => <SliderRow key={key} {...ASCII_RANGES[key]} {...props} disabled={off || props.disabled} />;

  return (
    <View className="gap-6">
      <SettingsSection
        title={gt("ASCII Animals background")}
        footer={gt(
          "Pixel and ASCII animals from the open-source ASCII Animals New Tab extension (MIT), drawn exactly as the original. Unsplash stays the default background.",
        )}
      >
        <SettingsSwitchRow
          disabled={!isReady}
          icon="photo"
          label={gt("ASCII Animals background")}
          subtitle={gt("Replace the Unsplash photo with animated animals behind Liquid Glass.")}
          value={settings.enabled}
          onValueChange={(enabled) => update({ enabled })}
        />
        <View className="flex-row flex-wrap items-center gap-2 px-4 pb-4 pt-1">
          <Button
            tone="text"
            label={gt("Open source repository")}
            onPress={() => void tryOpenExternalUrl(ASCII_ANIMALS_REPO_URL)}
          />
          <Button
            tone="secondary"
            label={gt("Reset to defaults")}
            disabled={off}
            onPress={() => update({ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true })}
          />
        </View>
      </SettingsSection>

      <SettingsSection title={gt("Animal")}>
        <SettingsSwitchRow
          disabled={off}
          icon="arrow.clockwise"
          label={gt("Random animal each launch")}
          subtitle={gt("Pick a different animal every time the app starts.")}
          value={settings.random}
          onValueChange={(random) => update({ random })}
        />
        {ASCII_ANIMAL_IDS.map((id, index) => (
          <SettingsChoiceRow
            key={id}
            label={m(ANIMAL_META[id].label)}
            description={m(ANIMAL_META[id].description)}
            selected={settings.animal === id}
            separated={index < ASCII_ANIMAL_IDS.length - 1}
            disabled={off}
            onPress={() => update({ animal: id })}
          />
        ))}
      </SettingsSection>

      <SettingsSection
        title={gt("Interaction")}
        footer={gt("Taps anywhere in the app reach the animals behind the interface.")}
      >
        <SettingsSwitchRow
          disabled={off}
          icon="bolt.circle"
          label={gt("React to taps")}
          value={settings.tapInteraction}
          onValueChange={(tapInteraction) => update({ tapInteraction })}
        />
        {range("reach", {
          label: gt("Tap reach"),
          icon: "plusminus",
          value: settings.reach,
          valueLabel: `${settings.reach}px`,
          onChange: (reach) => update({ reach }),
          disabled: !settings.tapInteraction,
        })}
        {range("scare", {
          label: gt("Startle strength"),
          icon: "bolt.circle",
          value: settings.scare,
          valueLabel: fixed2(settings.scare),
          onChange: (scare) => update({ scare }),
          disabled: !settings.tapInteraction,
        })}
      </SettingsSection>

      <SettingsSection
        title={gt("Movement")}
        footer={gt("Direction and spread are remembered for each animal ({animal} now).", {
          animal: animalName,
        })}
      >
        {range("density", {
          label: gt("Density"),
          icon: "slider.horizontal.3",
          value: settings.density,
          valueLabel: fixed2(settings.density),
          onChange: (density) => update({ density }),
        })}
        {range("speed", {
          label: gt("Speed"),
          icon: "clock",
          value: settings.speed,
          valueLabel: fixed2(settings.speed),
          onChange: (speed) => update({ speed }),
        })}
        {range("direction", {
          label: gt("Direction"),
          icon: "arrow.right",
          value: tune.direction,
          valueLabel: `${tune.direction}°`,
          onChange: (direction) => setTune({ direction }),
        })}
        {range("spread", {
          label: gt("Spread"),
          icon: "arrow.triangle.branch",
          value: tune.spread,
          valueLabel: fixed2(tune.spread),
          onChange: (spread) => setTune({ spread }),
        })}
        {range("sway", {
          label: gt("Sway"),
          icon: "waveform",
          value: settings.sway,
          valueLabel: fixed2(settings.sway),
          onChange: (sway) => update({ sway }),
        })}
      </SettingsSection>

      <SettingsSection title={gt("Look")}>
        {range("size", {
          label: gt("Size"),
          icon: "textformat.size",
          value: settings.size,
          valueLabel: fixed2(settings.size),
          onChange: (size) => update({ size }),
        })}
        {range("depth", {
          label: gt("Depth"),
          icon: "doc.on.doc",
          value: settings.depth,
          valueLabel: fixed2(settings.depth),
          onChange: (depth) => update({ depth }),
        })}
        {range("cell", {
          label: gt("Cell size"),
          icon: "textformat",
          value: settings.cell,
          valueLabel: `${settings.cell}px`,
          onChange: (cell) => update({ cell }),
        })}
        <SettingsSwitchRow
          disabled={off}
          icon="text.word.spacing"
          label={gt("ASCII trails")}
          subtitle={gt("Leave fading ASCII characters behind moving animals.")}
          value={settings.trails}
          onValueChange={(trails) => update({ trails })}
        />
        <SettingsSwitchRow
          disabled={off}
          icon="photo"
          label={gt("Foreground blur")}
          subtitle={gt("Add large out-of-focus animals in front for depth of field.")}
          value={settings.bokeh}
          onValueChange={(bokeh) => update({ bokeh })}
        />
      </SettingsSection>

      <SettingsSection
        title={gt("Performance")}
        footer={gt(
          "The scene pauses while the app is in the background. Lower the frame rate or resolution, raise the cell size, or turn off foreground blur if it feels heavy.",
        )}
      >
        {ASCII_MAX_FPS_OPTIONS.map((fps) => (
          <SettingsChoiceRow
            key={fps}
            label={m(FPS_META[fps].label)}
            description={m(FPS_META[fps].description)}
            selected={settings.maxFps === fps}
            separated
            disabled={off}
            onPress={() => update({ maxFps: fps })}
          />
        ))}
        {range("renderScale", {
          label: gt("Render resolution"),
          icon: "slider.horizontal.3",
          value: settings.renderScale,
          valueLabel: `${Math.round(settings.renderScale * 100)}%`,
          onChange: (renderScale) => update({ renderScale }),
        })}
      </SettingsSection>
    </View>
  );
}
