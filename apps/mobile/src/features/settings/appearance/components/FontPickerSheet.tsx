import { msg, type Msg, useMessages } from "gt-react-native";
import { Platform, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { ListSection } from "../../../../components/ui/ListSection";
import { RowPressable } from "../../../../components/ui/RowPressable";
import { Sheet } from "../../../../components/ui/Sheet";
import { useSheetContentBottomInset } from "../../../../components/ui/useBarInset";
import { useControlTheme } from "../../../../components/ui/useControlTheme";
import { cn } from "../../../../lib/cn";
import {
  MOBILE_FONT_CATALOG,
  MOBILE_FONT_CATEGORIES,
  MOBILE_FONT_FAMILIES,
  MOBILE_MONO_FONT_CATALOG,
  MOBILE_MONO_FONT_FAMILIES,
  type MobileFontCategory,
  type MobileFontId,
  type MobileMonoFontId,
} from "../../../../lib/fontFamilies";
import { themeColorWithAlpha } from "../../../../lib/mobileTheme";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

export const SYSTEM_FONT_LABEL = msg({
  context: "font choice: the device's own system font",
})`System`;

const CATEGORY_TITLES: Readonly<Record<MobileFontCategory, string | Msg>> = {
  sans: msg({ context: "font category: sans-serif typefaces" })`Sans-serif`,
  rounded: msg({ context: "font category: rounded sans-serif typefaces" })`Rounded`,
  serif: msg({ context: "font category: editorial serif typefaces" })`Serif`,
  japanese: msg({ context: "font category: Japanese typefaces" })`Japanese`,
};

const UI_FONT_DETAILS: Readonly<Partial<Record<MobileFontId, string | Msg>>> = {
  inter: msg({
    context: "font choice detail: default font for the Liquid Glass design system",
  })`Liquid Glass default`,
};

const MONO_FONT_DETAILS: Readonly<Partial<Record<MobileMonoFontId, string | Msg>>> = {
  "ibm-plex-mono": msg({
    context: "font choice detail: default monospace font for Liquid Glass",
  })`Liquid Glass code default`,
  meslo: msg({
    context: "font choice detail: the font has terminal prompt icons",
  })`Includes Nerd Font symbols`,
};

const SYSTEM_UI_DETAIL = Platform.OS === "ios" ? "SF Pro" : "Roboto";
const SYSTEM_MONO_DETAIL = Platform.OS === "ios" ? "SF Mono" : undefined;

export type FontPickerSheetProps =
  | {
      readonly mode: "ui";
      readonly title: string;
      readonly selected: MobileFontId;
      readonly disabled?: boolean;
      readonly onSelect: (id: MobileFontId) => void;
      readonly onClose: () => void;
    }
  | {
      readonly mode: "mono";
      readonly title: string;
      readonly selected: MobileMonoFontId;
      readonly disabled?: boolean;
      readonly onSelect: (id: MobileMonoFontId) => void;
      readonly onClose: () => void;
    };

function FontOptionRow(props: {
  readonly label: string;
  readonly detail?: string;
  readonly specimen: string;
  readonly nameFontFamily: string;
  readonly sampleFontFamily: string;
  readonly nameFontWeight?: "500";
  readonly compactTitle?: boolean;
  readonly selected: boolean;
  readonly selectedBackgroundColor: string;
  readonly separated: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const rippleStyle = useResolveClassNames("bg-subtle-strong");

  return (
    <RowPressable
      accessibilityRole="radio"
      accessibilityLabel={[props.label, props.detail].filter(Boolean).join(", ")}
      accessibilityHint={props.specimen}
      accessibilityState={{ checked: props.selected, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      className={cn(
        Platform.OS === "android" || Platform.OS === "ios" ? "bg-transparent" : "bg-grouped-card",
        props.separated && "border-t border-border-subtle",
      )}
      style={props.selected ? { backgroundColor: props.selectedBackgroundColor } : undefined}
    >
      <View
        className={cn(
          "min-h-17 flex-row items-center gap-3 px-4 py-3",
          props.disabled && "opacity-45",
        )}
      >
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-baseline gap-2">
            <Text
              numberOfLines={1}
              className={cn(
                props.detail ? "shrink-0" : "shrink",
                props.selected ? "text-primary-text" : "text-foreground",
              )}
              style={{
                fontFamily: props.nameFontFamily,
                fontWeight: props.nameFontWeight,
                fontSize: props.compactTitle ? 16 : 17,
                lineHeight: 22,
              }}
            >
              {props.label}
            </Text>
            {props.detail ? (
              <Text
                textRole="caption"
                numberOfLines={1}
                ellipsizeMode="tail"
                className="min-w-0 flex-1 text-foreground-muted"
              >
                {props.detail}
              </Text>
            ) : null}
          </View>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            className="text-foreground-secondary"
            style={{
              fontFamily: props.sampleFontFamily,
              fontSize: props.compactTitle ? 13 : 13.5,
              lineHeight: 19,
            }}
          >
            {props.specimen}
          </Text>
        </View>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="size-6 items-center justify-center"
        >
          {props.selected ? (
            <SymbolView
              name="checkmark"
              size={18}
              tintColorClassName="accent-primary-text"
              type="monochrome"
              weight="semibold"
            />
          ) : null}
        </View>
      </View>
    </RowPressable>
  );
}

export function FontPickerSheet(props: FontPickerSheetProps) {
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const { colors } = useControlTheme();
  const bottomInset = useSheetContentBottomInset();
  const isDark = themeAppearance === "dark";
  const accentColor = colors?.["--color-prominent-action"] ?? "#2F6BFF";
  const selectedBackgroundColor = themeColorWithAlpha(accentColor, isDark ? 0.16 : 0.11);

  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <NativeScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: bottomInset,
          gap: 18,
        }}
      >
        {props.mode === "ui" ? (
          MOBILE_FONT_CATEGORIES.map((category) => {
            const entries = MOBILE_FONT_CATALOG.filter((entry) => entry.category === category);
            return (
              <ListSection key={category} title={m(CATEGORY_TITLES[category])}>
                {entries.map((entry, index) => {
                  const families = MOBILE_FONT_FAMILIES[entry.id];
                  const isSystem = entry.id === "system";
                  const detailMessage = UI_FONT_DETAILS[entry.id];
                  const detail = isSystem
                    ? SYSTEM_UI_DETAIL
                    : detailMessage !== undefined
                      ? m(detailMessage)
                      : undefined;
                  return (
                    <FontOptionRow
                      key={entry.id}
                      label={isSystem ? m(SYSTEM_FONT_LABEL) : entry.displayName}
                      detail={detail}
                      specimen={entry.specimen}
                      nameFontFamily={isSystem ? families.regular : families.medium}
                      sampleFontFamily={families.regular}
                      nameFontWeight={isSystem ? "500" : undefined}
                      selected={props.selected === entry.id}
                      selectedBackgroundColor={selectedBackgroundColor}
                      separated={index > 0}
                      disabled={props.disabled}
                      onPress={() => props.onSelect(entry.id)}
                    />
                  );
                })}
              </ListSection>
            );
          })
        ) : (
          <ListSection>
            {MOBILE_MONO_FONT_CATALOG.map((entry, index) => {
              const family = MOBILE_MONO_FONT_FAMILIES[entry.id];
              const isSystem = entry.id === "system";
              const detailMessage = MONO_FONT_DETAILS[entry.id];
              const detail = isSystem
                ? SYSTEM_MONO_DETAIL
                : detailMessage !== undefined
                  ? m(detailMessage)
                  : undefined;
              return (
                <FontOptionRow
                  key={entry.id}
                  label={isSystem ? m(SYSTEM_FONT_LABEL) : entry.displayName}
                  detail={detail}
                  specimen={entry.specimen}
                  nameFontFamily={family}
                  sampleFontFamily={family}
                  compactTitle
                  selected={props.selected === entry.id}
                  selectedBackgroundColor={selectedBackgroundColor}
                  separated={index > 0}
                  disabled={props.disabled}
                  onPress={() => props.onSelect(entry.id)}
                />
              );
            })}
          </ListSection>
        )}
      </NativeScrollView>
    </Sheet>
  );
}
