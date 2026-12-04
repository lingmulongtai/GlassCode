import type { RefObject } from "react";
import { Platform, Pressable, TextInput, type TextInputInstance, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { SymbolView } from "./AppSymbol";
import { GlassSurface } from "./GlassSurface";
import { useAndroidControlSizing } from "./useAndroidControlSizing";

export interface SearchFieldProps {
  readonly autoFocus?: boolean;
  readonly inputRef: RefObject<TextInputInstance | null>;
  readonly accessibilityLabel: string;
  readonly clearAccessibilityLabel: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
}

export function SearchField({
  inputRef,
  autoFocus = true,
  accessibilityLabel,
  clearAccessibilityLabel,
  placeholder,
  value,
  onChangeText,
}: SearchFieldProps) {
  const { scale, mediumIconSize } = useAndroidControlSizing();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const content = (
    <>
      <SymbolView
        name="magnifyingglass"
        size={mediumIconSize}
        tintColorClassName="accent-foreground-muted"
      />
      <TextInput
        ref={inputRef}
        accessibilityLabel={accessibilityLabel}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        placeholder={placeholder}
        placeholderTextColorClassName="accent-placeholder"
        selectionColorClassName="accent-focus/32"
        cursorColorClassName="accent-focus"
        selectionHandleColorClassName="accent-focus"
        className="min-w-0 flex-1 font-sans text-base text-foreground"
        style={{ minHeight: Math.max(48, 42 * scale), paddingVertical: 7 * scale }}
        value={value}
        onChangeText={onChangeText}
      />
      {value.length > 0 ? (
        <Pressable
          accessibilityLabel={clearAccessibilityLabel}
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => {
            onChangeText("");
            inputRef.current?.focus();
          }}
        >
          <SymbolView
            name="xmark.circle.fill"
            size={mediumIconSize}
            tintColorClassName="accent-foreground-muted"
          />
        </Pressable>
      ) : null}
    </>
  );

  if (Platform.OS === "android") {
    return (
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="content"
        forceNested={false}
        cornerRadius={999}
        blurRadius={14}
        refraction={0.3}
        shaderRimShine={0.24}
        tintColor={isDark ? "rgba(22, 28, 44, 0.40)" : "rgba(255, 255, 255, 0.62)"}
        rimColor={isDark ? "rgba(255, 255, 255, 0.26)" : "rgba(0, 0, 0, 0.12)"}
        className="min-w-0 flex-1 flex-row items-center"
        style={{
          minHeight: Math.max(46, 42 * scale),
          gap: 7 * scale,
          paddingHorizontal: 12 * scale,
        }}
      >
        {content}
      </GlassSurface>
    );
  }

  return (
    <View
      className="min-w-0 flex-1 flex-row items-center rounded-full border border-input-border bg-input"
      style={{
        minHeight: Math.max(48, 42 * scale),
        gap: 7 * scale,
        paddingHorizontal: 10.5 * scale,
      }}
    >
      {content}
    </View>
  );
}
