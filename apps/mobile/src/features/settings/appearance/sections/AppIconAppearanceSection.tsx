import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import {
  TRINE_DARK_ICON_SOURCE,
  TRINE_LIGHT_ICON_SOURCE,
} from "../../../../components/brandAssets";
import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { GlassSurface } from "../../../../components/ui/GlassSurface";
import { cn } from "../../../../lib/cn";
import {
  getActiveAppIcon,
  setActiveAppIcon,
  supportsAppIconSwitching,
  type TrineAppIconMode,
} from "../../../../native/appIcon";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

function IconChoiceCard(props: {
  readonly mode: TrineAppIconMode;
  readonly label: string;
  readonly subtitle: string;
  readonly source: number;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly selectedRim: string;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      blurRadius={20}
      refraction={0.2}
      rimColor={props.selected ? props.selectedRim : undefined}
      className={cn(
        "min-w-36 flex-1 basis-[47%] overflow-hidden",
        props.selected && "border-2 border-primary",
      )}
    >
      <Pressable
        accessibilityLabel={gt`${{ style: props.label }} app icon`}
        accessibilityRole="button"
        accessibilityState={{ disabled: props.disabled, selected: props.selected }}
        className="items-center gap-2.5 px-3 py-4 active:opacity-75"
        disabled={props.disabled}
        onPress={props.onSelect}
      >
        <View className="relative items-center justify-center py-0.5">
          <Image
            source={props.source}
            accessibilityIgnoresInvertColors
            style={{
              width: 60,
              height: 60,
              borderRadius: 15,
              borderWidth: 1,
              borderColor:
                props.mode === "dark" ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.1)",
            }}
          />
          {props.selected ? (
            <View className="absolute -bottom-1 -right-1 size-5 items-center justify-center rounded-full border border-border bg-card">
              <SymbolView
                name="checkmark"
                size={12}
                tintColorClassName="accent-icon"
                type="monochrome"
                weight="medium"
              />
            </View>
          ) : null}
        </View>
        <View className="items-center gap-0.5">
          <Text className="text-base font-t3-semibold text-foreground" numberOfLines={1}>
            {props.label}
          </Text>
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {props.subtitle}
          </Text>
        </View>
      </Pressable>
    </GlassSurface>
  );
}

export function AppIconAppearanceSection() {
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const selectedRim = themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const supported = supportsAppIconSwitching();
  const [activeIcon, setActiveIcon] = useState<TrineAppIconMode>("light");
  const [switching, setSwitching] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the current OS launcher icon alias/alternate icon once on mount
  useEffect(() => {
    if (!supported) return;
    let active = true;
    void getActiveAppIcon().then(
      (mode) => {
        if (active) setActiveIcon(mode);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [supported]);

  if (!supported) return null;

  const handleSelect = (mode: TrineAppIconMode) => {
    if (switching || mode === activeIcon) return;
    setSwitching(true);
    void setActiveAppIcon(mode).then(
      (applied) => {
        setActiveIcon(applied);
        setSwitching(false);
      },
      () => {
        setSwitching(false);
      },
    );
  };

  return (
    <View className="gap-2.5">
      <Text
        className="px-4 text-sm font-t3-bold text-foreground"
        style={{
          textShadowColor: isDark ? "rgba(0, 0, 0, 0.55)" : "rgba(255, 255, 255, 0.85)",
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: 4,
        }}
      >
        {gt`App icon`}
      </Text>
      <View className="flex-row gap-3">
        <IconChoiceCard
          mode="light"
          label={gt`Light`}
          subtitle={gt`White · Default`}
          source={TRINE_LIGHT_ICON_SOURCE}
          selected={activeIcon === "light"}
          disabled={switching}
          selectedRim={selectedRim}
          onSelect={() => handleSelect("light")}
        />
        <IconChoiceCard
          mode="dark"
          label={gt`Dark`}
          subtitle={gt`Black · Inverted`}
          source={TRINE_DARK_ICON_SOURCE}
          selected={activeIcon === "dark"}
          disabled={switching}
          selectedRim={selectedRim}
          onSelect={() => handleSelect("dark")}
        />
      </View>
      <Text
        className="px-4 text-xs text-foreground-muted"
        style={{
          textShadowColor: isDark ? "rgba(0, 0, 0, 0.55)" : "rgba(255, 255, 255, 0.85)",
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: 3,
        }}
      >
        {Platform.OS === "android"
          ? gt`Switch between white and inverted dark launcher icons. Some Android launchers take a few seconds to refresh.`
          : gt`Light follows iOS dark mode automatically; Dark keeps the inverted black icon at all times.`}
      </Text>
    </View>
  );
}
