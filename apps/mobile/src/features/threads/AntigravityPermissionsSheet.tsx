import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { use } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { usePreventHeaderMinimization } from "../../components/ui/useBarInset";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { antigravityAutoStatusTone } from "./antigravityQuickActions";
import { ComposerCommandPopoverHostedGlassContext } from "./ComposerCommandPopover";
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

function runtimeModePalette(mode: RuntimeMode, isDark: boolean) {
  switch (mode) {
    case "auto":
      return {
        bg: isDark ? "rgba(16, 185, 129, 0.20)" : "rgba(5, 150, 105, 0.12)",
        border: isDark ? "rgba(52, 211, 153, 0.36)" : "rgba(5, 150, 105, 0.24)",
        iconColor: isDark ? "#34d399" : "#059669",
      };
    case "auto-accept-edits":
      return {
        bg: isDark ? "rgba(6, 182, 212, 0.20)" : "rgba(8, 145, 178, 0.12)",
        border: isDark ? "rgba(34, 211, 238, 0.36)" : "rgba(8, 145, 178, 0.24)",
        iconColor: isDark ? "#22d3ee" : "#0891b2",
      };
    case "full-access":
      return {
        bg: isDark ? "rgba(244, 63, 94, 0.20)" : "rgba(225, 29, 72, 0.12)",
        border: isDark ? "rgba(251, 113, 133, 0.36)" : "rgba(225, 29, 72, 0.24)",
        iconColor: isDark ? "#fb7185" : "#e11d48",
      };
    case "approval-required":
      return {
        bg: isDark ? "rgba(245, 158, 11, 0.20)" : "rgba(217, 119, 6, 0.12)",
        border: isDark ? "rgba(251, 191, 36, 0.36)" : "rgba(217, 119, 6, 0.24)",
        iconColor: isDark ? "#fbbf24" : "#d97706",
      };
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
  readonly active?: boolean;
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

  const surfaceBg = props.active
    ? isDark
      ? "rgba(59, 130, 246, 0.22)"
      : "rgba(37, 99, 235, 0.14)"
    : tone === "auto"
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
  const surfaceBorder = props.active
    ? isDark
      ? "rgba(96, 165, 250, 0.44)"
      : "rgba(37, 99, 235, 0.34)"
    : tone === "auto"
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
      accessibilityState={{ expanded: props.active === true, disabled: props.disabled }}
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
          props.active
            ? "accent-primary"
            : tone === "auto"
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

export function AntigravityPermissionsPopover(props: {
  readonly runtimeMode: RuntimeMode;
  readonly defaultRuntimeMode: RuntimeMode | null;
  readonly runtimeModeChoices: ReadonlyArray<RuntimeModeChoice>;
  readonly disabled: boolean;
  readonly onSelectRuntimeMode: (mode: RuntimeMode) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const hostedGlass = use(ComposerCommandPopoverHostedGlassContext);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  usePreventHeaderMinimization();

  const selectedRowBg = isDark ? "rgba(59, 130, 246, 0.15)" : "rgba(37, 99, 235, 0.10)";
  const pressedRowBg = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)";
  const badgeNeutralBg = isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.08)";
  const badgeRecommendedBg = isDark ? "rgba(59, 130, 246, 0.22)" : "rgba(37, 99, 235, 0.13)";

  const body = (
    <View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 4,
          gap: 8,
        }}
      >
        <Text className="font-t3-semibold text-xs text-foreground-muted">{gt`Permissions`}</Text>
        <Text className="text-2xs text-foreground-tertiary" numberOfLines={1}>
          {gt`Applies to this conversation.`}
        </Text>
      </View>

      <ScrollView
        className="max-h-[280px]"
        contentContainerStyle={{ paddingBottom: 6, paddingTop: 2 }}
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
      >
        {props.runtimeModeChoices.map((choice) => {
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
          const palette = runtimeModePalette(choice.mode, isDark);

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
                gap: 11,
                marginHorizontal: 6,
                paddingHorizontal: 10,
                paddingVertical: 9,
                borderRadius: 13,
                borderCurve: "continuous",
                backgroundColor: pressed ? pressedRowBg : selected ? selectedRowBg : "transparent",
                opacity: disabled ? 0.45 : 1,
              })}
            >
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  borderCurve: "continuous",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: palette.bg,
                  borderWidth: 1,
                  borderColor: palette.border,
                  flexShrink: 0,
                }}
              >
                <SymbolView
                  name={runtimeModeIcon(choice.mode)}
                  size={17}
                  tintColor={palette.iconColor}
                  type="monochrome"
                />
              </View>

              <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Text className="font-t3-semibold text-sm text-foreground" numberOfLines={1}>
                    {title}
                  </Text>
                  {showRecommended ? (
                    <View
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1.5,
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
                        paddingHorizontal: 6,
                        paddingVertical: 1.5,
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
                <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                  {description}
                </Text>
              </View>

              {selected ? (
                <SymbolView
                  name="checkmark"
                  size={16}
                  tintColorClassName="accent-primary"
                  type="monochrome"
                />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  if (hostedGlass) {
    return body;
  }

  return (
    <GlassSurface
      glassEffectStyle="clear"
      tintColorClassName="accent-glass-surface"
      style={{ flexShrink: 1, borderRadius: 18, overflow: "hidden" }}
    >
      {body}
    </GlassSurface>
  );
}
