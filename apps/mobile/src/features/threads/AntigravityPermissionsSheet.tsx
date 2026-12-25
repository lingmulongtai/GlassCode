import type { RuntimeMode } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { antigravityAutoStatusTone } from "./antigravityQuickActions";
import type { RuntimeModeChoice } from "./thread-settings-options";

function runtimeModeIcon(mode: RuntimeMode): AppSymbolName {
  switch (mode) {
    case "auto":
      return "checkmark.shield";
    case "full-access":
      return "exclamationmark.shield";
    case "auto-accept-edits":
      return "pencil.circle";
    case "approval-required":
      return "lock";
  }
}

function shortPermissionLabel(
  mode: RuntimeMode,
  fallback: string,
  gt: ReturnType<typeof useGT>,
): string {
  switch (mode) {
    case "auto":
      return gt`Auto`;
    case "auto-accept-edits":
      return gt`Auto-accept edits`;
    case "full-access":
      return gt`Full access`;
    case "approval-required":
      return fallback;
  }
}

export function AntigravityPermissionsButton(props: {
  readonly runtimeMode: RuntimeMode;
  readonly disabled: boolean;
  readonly size?: "regular" | "large";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const tone = antigravityAutoStatusTone(props.runtimeMode);
  const dim = props.size === "large" ? 36 : 32;
  const iconSize = props.size === "large" ? 18 : 16;

  const surfaceBg =
    tone === "auto"
      ? isDark
        ? "rgba(59, 130, 246, 0.16)"
        : "rgba(37, 99, 235, 0.12)"
      : tone === "elevated"
        ? isDark
          ? "rgba(245, 158, 11, 0.16)"
          : "rgba(217, 119, 6, 0.12)"
        : isDark
          ? "rgba(255, 255, 255, 0.07)"
          : "rgba(15, 23, 42, 0.06)";
  const surfaceBorder =
    tone === "auto"
      ? isDark
        ? "rgba(96, 165, 250, 0.34)"
        : "rgba(37, 99, 235, 0.28)"
      : tone === "elevated"
        ? isDark
          ? "rgba(251, 191, 36, 0.34)"
          : "rgba(217, 119, 6, 0.28)"
        : isDark
          ? "rgba(255, 255, 255, 0.13)"
          : "rgba(15, 23, 42, 0.11)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Permissions: ${{ mode: shortPermissionLabel(props.runtimeMode, gt`Supervised`, gt) }}`}
      accessibilityHint={gt`Open conversation permissions`}
      disabled={props.disabled}
      hitSlop={4}
      onPress={() => {
        if (props.disabled) return;
        void Haptics.selectionAsync().catch(() => undefined);
        props.onPress();
      }}
      style={({ pressed }) => ({
        width: dim,
        height: dim,
        borderRadius: dim / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: surfaceBg,
        borderWidth: 1,
        borderColor: surfaceBorder,
        opacity: props.disabled ? 0.45 : pressed ? 0.72 : 1,
      })}
    >
      <SymbolView
        name={runtimeModeIcon(props.runtimeMode)}
        size={iconSize}
        tintColorClassName={
          tone === "auto"
            ? "accent-primary"
            : tone === "elevated"
              ? "accent-warning-foreground"
              : "accent-foreground-secondary"
        }
        type="monochrome"
      />
    </Pressable>
  );
}

export function ComposerCommandsButton(props: {
  readonly active: boolean;
  readonly disabled: boolean;
  readonly size?: "regular" | "large";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const dim = props.size === "large" ? 36 : 32;
  const iconSize = props.size === "large" ? 17 : 15;

  const surfaceBg = props.active
    ? isDark
      ? "rgba(59, 130, 246, 0.22)"
      : "rgba(37, 99, 235, 0.14)"
    : isDark
      ? "rgba(255, 255, 255, 0.07)"
      : "rgba(15, 23, 42, 0.06)";
  const surfaceBorder = props.active
    ? isDark
      ? "rgba(96, 165, 250, 0.42)"
      : "rgba(37, 99, 235, 0.34)"
    : isDark
      ? "rgba(255, 255, 255, 0.13)"
      : "rgba(15, 23, 42, 0.11)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Commands and skills`}
      accessibilityState={{ expanded: props.active, disabled: props.disabled }}
      disabled={props.disabled}
      hitSlop={4}
      onPress={() => {
        if (props.disabled) return;
        void Haptics.selectionAsync().catch(() => undefined);
        props.onPress();
      }}
      style={({ pressed }) => ({
        width: dim,
        height: dim,
        borderRadius: dim / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: surfaceBg,
        borderWidth: 1,
        borderColor: surfaceBorder,
        opacity: props.disabled ? 0.45 : pressed ? 0.72 : 1,
      })}
    >
      <SymbolView
        name="terminal"
        size={iconSize}
        tintColorClassName={props.active ? "accent-primary" : "accent-foreground-secondary"}
        type="monochrome"
      />
    </Pressable>
  );
}

export function AntigravityPermissionsSheet(props: {
  readonly runtimeMode: RuntimeMode;
  readonly defaultRuntimeMode: RuntimeMode | null;
  readonly runtimeModeChoices: ReadonlyArray<RuntimeModeChoice>;
  readonly disabled: boolean;
  readonly onSelectRuntimeMode: (mode: RuntimeMode) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const cardBg = isDark ? "rgba(255, 255, 255, 0.055)" : "rgba(15, 23, 42, 0.045)";
  const cardBorder = isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.09)";
  const dividerColor = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.08)";
  const selectedRowBg = isDark ? "rgba(59, 130, 246, 0.14)" : "rgba(37, 99, 235, 0.09)";
  const pressedRowBg = isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.06)";
  const badgeNeutralBg = isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)";
  const badgeRecommendedBg = isDark ? "rgba(59, 130, 246, 0.22)" : "rgba(37, 99, 235, 0.13)";

  return (
    <Sheet title={gt`Permissions`} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: Math.max(insets.bottom, 20) + 12,
          gap: 12,
        }}
      >
        <View
          style={{
            borderRadius: 18,
            borderCurve: "continuous",
            overflow: "hidden",
            backgroundColor: cardBg,
            borderWidth: 1,
            borderColor: cardBorder,
          }}
        >
          {props.runtimeModeChoices.map((choice, index) => {
            const selected = choice.mode === props.runtimeMode;
            const disabled = props.disabled || choice.disabledReason !== undefined;
            const isFromSettings =
              props.defaultRuntimeMode !== null && choice.mode === props.defaultRuntimeMode;
            const showRecommended = choice.mode === "auto" && !isFromSettings;
            const title = messages(choice.label);
            const description =
              choice.disabledReason ??
              (choice.mode === "auto"
                ? gt`Sandboxed auto-approval for routine actions.`
                : messages(choice.description));
            const iconBg = selected
              ? isDark
                ? "rgba(59, 130, 246, 0.22)"
                : "rgba(37, 99, 235, 0.14)"
              : isDark
                ? "rgba(255, 255, 255, 0.07)"
                : "rgba(15, 23, 42, 0.06)";

            return (
              <Pressable
                key={choice.mode}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  if (disabled) return;
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onSelectRuntimeMode(choice.mode);
                  props.onClose();
                }}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 14,
                  borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                  borderTopColor: dividerColor,
                  backgroundColor: pressed
                    ? pressedRowBg
                    : selected
                      ? selectedRowBg
                      : "transparent",
                  opacity: disabled ? 0.45 : 1,
                })}
              >
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    borderCurve: "continuous",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: iconBg,
                  }}
                >
                  <SymbolView
                    name={runtimeModeIcon(choice.mode)}
                    size={18}
                    tintColorClassName={selected ? "accent-primary" : "accent-foreground-secondary"}
                    type="monochrome"
                  />
                </View>

                <View className="min-w-0 flex-1 gap-0.5">
                  <View className="flex-row flex-wrap items-center gap-1.5">
                    <Text className="font-t3-semibold text-base text-foreground">{title}</Text>
                    {showRecommended ? (
                      <View
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 2,
                          borderRadius: 999,
                          backgroundColor: badgeRecommendedBg,
                        }}
                      >
                        <Text className="font-t3-semibold text-2xs text-primary">
                          {gt`Recommended`}
                        </Text>
                      </View>
                    ) : null}
                    {isFromSettings ? (
                      <View
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 2,
                          borderRadius: 999,
                          backgroundColor: badgeNeutralBg,
                        }}
                      >
                        <Text className="font-t3-medium text-2xs text-foreground-secondary">
                          {gt`From settings`}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text className="text-xs leading-[17px] text-foreground-muted">
                    {description}
                  </Text>
                </View>

                {selected ? (
                  <SymbolView
                    name="checkmark"
                    size={17}
                    tintColorClassName="accent-primary"
                    type="monochrome"
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <Text className="px-1 text-xs text-foreground-muted">
          {gt`Applies to this conversation.`}
        </Text>
      </ScrollView>
    </Sheet>
  );
}
