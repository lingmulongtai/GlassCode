import type { RuntimeMode } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import {
  ANTIGRAVITY_QUICK_COMMANDS,
  antigravityAutoStatusTone,
  type AntigravityQuickCommand,
} from "./antigravityQuickActions";
import type { RuntimeModeChoice } from "./thread-settings-options";

function shortRuntimeLabel(mode: RuntimeMode, fallback: string): string {
  switch (mode) {
    case "auto":
      return "Auto";
    case "auto-accept-edits":
      return "Edits";
    case "full-access":
      return "Full";
    case "approval-required":
      return fallback;
  }
}

export function AntigravityQuickActionsBar(props: {
  readonly disabled: boolean;
  readonly autoModeAvailable: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly runtimeModeChoices: ReadonlyArray<RuntimeModeChoice>;
  readonly onSelectRuntimeMode: (mode: RuntimeMode) => void;
  readonly onSelectCommand: (command: AntigravityQuickCommand) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const tone = antigravityAutoStatusTone(props.runtimeMode);
  const currentChoice = props.runtimeModeChoices.find(
    (choice) => choice.mode === props.runtimeMode,
  );
  const modeLabel = shortRuntimeLabel(
    props.runtimeMode,
    currentChoice ? messages(currentChoice.label) : gt`Supervised`,
  );

  // Place Auto first in the quick menu when supported so it stays one tap away.
  const orderedChoices = [...props.runtimeModeChoices].sort((left, right) => {
    if (left.mode === "auto") return -1;
    if (right.mode === "auto") return 1;
    return 0;
  });

  return (
    <View className="mb-1.5 flex-row items-center gap-1.5">
      {props.autoModeAvailable ? (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={
            props.runtimeMode === "auto"
              ? gt`Permission mode: Auto (sandboxed). Tap to change.`
              : gt`Permission mode: ${{ mode: modeLabel }}. Tap to switch to Auto.`
          }
          title={gt`Antigravity permissions`}
          actions={orderedChoices.map((choice) => ({
            id: choice.mode,
            title:
              choice.mode === "auto"
                ? gt`Auto (Recommended)`
                : messages(choice.label),
            subtitle:
              choice.disabledReason ??
              (choice.mode === "auto"
                ? gt`Sandboxed auto-approval for routine actions`
                : messages(choice.description)),
            state: choice.mode === props.runtimeMode ? "on" : "off",
            attributes: { disabled: props.disabled || choice.disabledReason !== undefined },
          }))}
          onPressAction={({ nativeEvent }) => {
            const picked = orderedChoices.find((choice) => choice.mode === nativeEvent.event);
            if (picked && !picked.disabledReason && !props.disabled) {
              void Haptics.selectionAsync();
              props.onSelectRuntimeMode(picked.mode);
            }
          }}
        >
          <GlassSurface
            glassEffectStyle="clear"
            tuningGroup="controls"
            backdropChannel="content"
            cornerRadius={999}
            style={{ overflow: "hidden" }}
          >
            <View
              className={cn(
                "flex-row items-center gap-1 px-2.5 py-1.5",
                tone === "auto" && "bg-primary/18",
                tone === "elevated" && "bg-warning/16",
              )}
            >
              <SymbolView
                name={
                  tone === "auto"
                    ? "sparkles"
                    : tone === "elevated"
                      ? "exclamationmark.shield"
                      : "slider.horizontal.3"
                }
                size={12}
                tintColorClassName={
                  tone === "auto"
                    ? "accent-primary"
                    : tone === "elevated"
                      ? "accent-warning-foreground"
                      : "accent-foreground-secondary"
                }
                type="monochrome"
              />
              <Text
                className={cn(
                  "font-t3-semibold text-xs",
                  tone === "auto"
                    ? "text-primary"
                    : tone === "elevated"
                      ? "text-warning-foreground"
                      : "text-foreground-secondary",
                )}
                numberOfLines={1}
              >
                {modeLabel}
              </Text>
              <SymbolView
                name="chevron.down"
                size={9}
                tintColorClassName={
                  tone === "auto" ? "accent-primary" : "accent-foreground-muted"
                }
                type="monochrome"
              />
            </View>
          </GlassSurface>
        </Menu>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={{ gap: 6, paddingRight: 4 }}
        className="min-w-0 flex-1"
      >
        {ANTIGRAVITY_QUICK_COMMANDS.map((item) => (
          <Pressable
            key={item.id}
            disabled={props.disabled}
            accessibilityRole="button"
            accessibilityLabel={gt`Insert ${{ command: item.command }}`}
            onPress={() => {
              if (props.disabled) return;
              void Haptics.selectionAsync();
              props.onSelectCommand(item);
            }}
            className="active:opacity-70"
          >
            <GlassSurface
              glassEffectStyle="clear"
              tuningGroup="controls"
              backdropChannel="content"
              cornerRadius={999}
              style={{ overflow: "hidden" }}
            >
              <View className="flex-row items-center gap-1 px-2.5 py-1.5">
                <SymbolView
                  name={item.icon as AppSymbolName}
                  size={11}
                  tintColorClassName="accent-foreground-secondary"
                  type="monochrome"
                />
                <Text className="font-t3-medium text-xs text-foreground" numberOfLines={1}>
                  {item.label}
                </Text>
              </View>
            </GlassSurface>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
