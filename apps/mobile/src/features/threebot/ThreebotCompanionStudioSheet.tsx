import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import { ThreebotGlassCard, ThreebotGlassSheet } from "./ThreebotGlassSheet";
import {
  CAPTAIN_QUICK_REPLY_PRESETS,
  DEFAULT_THREEBOT_QUIET_HOURS,
  type ThreebotQuietHoursConfig,
} from "./threebotCaptains";
import {
  parseAppearanceFromPrompt,
  THREEBOT_EXPRESSION_PRESETS,
  THREEBOT_SKIN_PRESETS,
  type ThreebotAppearanceSpec,
  type ThreebotEarStyle,
  type ThreebotExpressionId,
  type ThreebotSkinId,
} from "./threebotAppearance";
import {
  clampThreebotCompanionSize,
  THREEBOT_COMPANION_MAX_SIZE,
  THREEBOT_COMPANION_MIN_SIZE,
} from "./threebotModel";
import { pickNextThreebotTapReaction, type ThreebotTapReaction } from "./threebotPhysics";
import type { EnrichedThreebotBot } from "./threebotTypes";

const EAR_OPTIONS: ReadonlyArray<{ readonly id: ThreebotEarStyle; readonly key: string }> = [
  { id: "none", key: "none" },
  { id: "cat_soft", key: "soft" },
  { id: "cat_droop", key: "droop" },
];

export function ThreebotCompanionStudioSheet(props: {
  readonly visible: boolean;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly gatewayLabel: string | null;
  readonly companion: EnrichedThreebotBot | null;
  readonly bots: ReadonlyArray<EnrichedThreebotBot>;
  readonly appearance: ThreebotAppearanceSpec;
  readonly orbSize: number;
  readonly defaultOrbSize: number;
  readonly showOpenChat?: boolean;
  readonly quietHours?: ThreebotQuietHoursConfig | null;
  readonly escalationLadderEnabled?: boolean;
  readonly onChangeQuietHours?: (next: ThreebotQuietHoursConfig) => void;
  readonly onChangeEscalationLadder?: (enabled: boolean) => void;
  readonly onQuickReply?: (prompt: string) => void;
  readonly onChangeAppearance: (next: ThreebotAppearanceSpec) => void;
  readonly onChangeSize: (nextSize: number | null) => void;
  readonly onClose: () => void;
  readonly onOpenChat?: (item: EnrichedThreebotBot) => void;
  readonly onSelectPrimary?: (slug: string) => void;
  readonly onInspectBot: (item: EnrichedThreebotBot) => void;
  readonly onCreateBot?: () => void;
  readonly onOpenGateway?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [lookPrompt, setLookPrompt] = useState("");
  const [lookPromptHint, setLookPromptHint] = useState<string | null>(null);
  const [previewReaction, setPreviewReaction] = useState<ThreebotTapReaction | null>(null);
  const lastReactionIdRef = useRef<string | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears preview orb reaction timeout on unmount
  useEffect(
    () => () => {
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    },
    [],
  );

  const active = props.companion;
  const activeName = active ? active.bot.name || active.bot.slug || "Bot" : "Bot";

  const applySkin = (skin: ThreebotSkinId) => {
    void Haptics.selectionAsync();
    const preset = THREEBOT_SKIN_PRESETS.find((item) => item.id === skin);
    props.onChangeAppearance({
      ...props.appearance,
      version: 1,
      skin,
      ears: preset?.catDefault ? "cat_soft" : props.appearance.ears,
    });
  };

  const applyEars = (ears: ThreebotEarStyle) => {
    void Haptics.selectionAsync();
    props.onChangeAppearance({
      ...props.appearance,
      version: 1,
      ears,
    });
  };

  const applyExpression = (defaultExpression: ThreebotExpressionId) => {
    void Haptics.selectionAsync();
    const preset = THREEBOT_EXPRESSION_PRESETS.find((item) => item.id === defaultExpression);
    props.onChangeAppearance({
      ...props.appearance,
      version: 1,
      defaultExpression,
      ears: preset?.flatEars
        ? "cat_droop"
        : preset?.useCatEars && props.appearance.ears === "none"
          ? "cat_soft"
          : props.appearance.ears,
    });
  };

  const handleApplyLookPrompt = () => {
    const parsed = parseAppearanceFromPrompt(lookPrompt, props.appearance);
    if (!parsed) {
      setLookPromptHint(
        gt`Try keywords like: aurora, glass, plush, jelly, cat ears, sleepy, focused, excited`,
      );
      return;
    }
    void Haptics.selectionAsync();
    props.onChangeAppearance(parsed);
    setLookPrompt("");
    setLookPromptHint(null);
  };

  const earLabel = (id: ThreebotEarStyle) => {
    if (id === "cat_soft") return gt`Cat ears`;
    if (id === "cat_droop") return gt`Droopy`;
    return gt`Round`;
  };

  return (
    <ThreebotGlassSheet
      visible={props.visible && active !== null}
      onClose={props.onClose}
      title={activeName}
      subtitle={active?.bot.label || props.gatewayLabel || gt`Threebot companion`}
      detents={[0.68, 0.92]}
    >
      {active ? (
        <>
          <ThreebotGlassCard className="flex-row items-center gap-3.5 px-4 py-3.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={activeName}
              onPress={() => {
                void Haptics.selectionAsync();
                const next = pickNextThreebotTapReaction(lastReactionIdRef.current);
                lastReactionIdRef.current = next.id;
                setPreviewReaction(next);
                if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
                reactionTimerRef.current = setTimeout(() => {
                  setPreviewReaction((current) => (current?.id === next.id ? null : current));
                }, next.durationMs);
              }}
            >
              <TamaBotOrb
                baseUrl={props.baseUrl}
                cookieHeader={props.cookieHeader}
                bot={active.bot}
                appearance={props.appearance}
                activity={active.activity}
                expressionOverride={previewReaction?.expression}
                size={58}
              />
            </Pressable>
            <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
              {props.showOpenChat !== false && active.canOpenChat && props.onOpenChat ? (
                <Button
                  tone="primary"
                  size="compact"
                  icon="text.bubble"
                  label={gt`Open chat`}
                  onPress={() => {
                    props.onClose();
                    props.onOpenChat?.(active);
                  }}
                />
              ) : null}
              <Button
                tone="secondary"
                size="compact"
                icon="slider.horizontal.3"
                label={gt`Edit bot`}
                onPress={() => {
                  props.onClose();
                  props.onInspectBot(active);
                }}
              />
            </View>
          </ThreebotGlassCard>

          {/* Skins + Cat Ears */}
          <ThreebotGlassCard className="gap-3 p-4">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Look`}</Text>
              <View className="flex-row items-center gap-1">
                {EAR_OPTIONS.map((option) => {
                  const selected = props.appearance.ears === option.id;
                  return (
                    <Pressable
                      key={option.key}
                      accessibilityRole="button"
                      onPress={() => applyEars(option.id)}
                      className="rounded-full px-2.5 py-1 active:opacity-80"
                      style={{
                        backgroundColor: selected
                          ? isDark
                            ? "rgba(124, 102, 255, 0.34)"
                            : "rgba(99, 102, 241, 0.18)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.06)"
                            : "rgba(15, 23, 42, 0.05)",
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: selected ? "rgba(176, 158, 255, 0.72)" : "transparent",
                      }}
                    >
                      <Text className="text-[11px] font-t3-medium text-foreground">
                        {earLabel(option.id)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 7 }}
            >
              {THREEBOT_SKIN_PRESETS.map((skin) => {
                const selected = props.appearance.skin === skin.id;
                const skinLabel = m(skin.label);
                return (
                  <Pressable
                    key={skin.id}
                    accessibilityRole="button"
                    accessibilityLabel={skinLabel}
                    onPress={() => applySkin(skin.id)}
                    className="flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-80"
                    style={{
                      backgroundColor: selected
                        ? isDark
                          ? "rgba(124, 102, 255, 0.30)"
                          : "rgba(99, 102, 241, 0.16)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.06)"
                          : "rgba(15, 23, 42, 0.04)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: selected
                        ? "rgba(182, 166, 255, 0.78)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.10)"
                          : "rgba(15, 23, 42, 0.08)",
                    }}
                  >
                    <View
                      style={{
                        width: 11,
                        height: 11,
                        borderRadius: 999,
                        backgroundColor: skin.swatchColors[0],
                        borderWidth: 1.5,
                        borderColor: skin.swatchColors[1],
                      }}
                    />
                    <Text numberOfLines={1} className="text-xs font-t3-medium text-foreground">
                      {skinLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Expression`}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 7 }}
            >
              {THREEBOT_EXPRESSION_PRESETS.map((expr) => {
                const selected = (props.appearance.defaultExpression ?? "neutral") === expr.id;
                const exprLabel = m(expr.label);
                return (
                  <Pressable
                    key={expr.id}
                    accessibilityRole="button"
                    accessibilityLabel={exprLabel}
                    onPress={() => applyExpression(expr.id)}
                    className="items-center gap-1 rounded-2xl px-2.5 py-2 active:opacity-80"
                    style={{
                      minWidth: 66,
                      backgroundColor: selected
                        ? isDark
                          ? "rgba(124, 102, 255, 0.28)"
                          : "rgba(99, 102, 241, 0.16)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.04)"
                          : "rgba(15, 23, 42, 0.03)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: selected
                        ? "rgba(182, 166, 255, 0.78)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.08)"
                          : "rgba(15, 23, 42, 0.08)",
                    }}
                  >
                    <TamaBotOrb
                      appearance={{
                        ...props.appearance,
                        defaultExpression: expr.id,
                        ears: expr.flatEars
                          ? "cat_droop"
                          : expr.useCatEars
                            ? "cat_soft"
                            : props.appearance.ears,
                      }}
                      expressionOverride={expr.id}
                      size={36}
                    />
                    <Text numberOfLines={1} className="text-[10px] font-t3-medium text-foreground">
                      {exprLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View className="flex-row items-center gap-2 pt-0.5">
              <TextInput
                value={lookPrompt}
                onChangeText={(next) => {
                  setLookPrompt(next);
                  if (lookPromptHint) setLookPromptHint(null);
                }}
                onSubmitEditing={handleApplyLookPrompt}
                returnKeyType="done"
                placeholder={gt`Try "sleepy cat ears" or "aurora"`}
                placeholderTextColor={
                  isDark ? "rgba(255, 255, 255, 0.42)" : "rgba(15, 23, 42, 0.42)"
                }
                className="min-w-0 flex-1 rounded-2xl px-3.5 py-2.5 text-xs"
                style={{
                  color: isDark ? "#FFFFFF" : "#0F172A",
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.05)",
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)",
                }}
              />
              <Button
                tone="secondary"
                size="compact"
                label={gt`Apply`}
                disabled={!lookPrompt.trim()}
                onPress={handleApplyLookPrompt}
              />
            </View>
            {lookPromptHint ? (
              <Text className="text-[11px] leading-4 text-foreground-muted">{lookPromptHint}</Text>
            ) : null}
          </ThreebotGlassCard>

          {props.onQuickReply ? (
            <ThreebotGlassCard className="gap-2.5 p-4">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {gt`Quick replies`}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {CAPTAIN_QUICK_REPLY_PRESETS.map((preset) => (
                  <Pressable
                    key={preset.id}
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onQuickReply?.(preset.prompt);
                      props.onClose();
                    }}
                    className="rounded-full px-3 py-1.5 active:opacity-80"
                    style={{
                      backgroundColor: isDark
                        ? "rgba(110, 155, 255, 0.16)"
                        : "rgba(47, 107, 255, 0.10)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: isDark
                        ? "rgba(148, 184, 255, 0.32)"
                        : "rgba(47, 107, 255, 0.24)",
                    }}
                  >
                    <Text className="text-xs font-t3-medium text-foreground">
                      {m(preset.label)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </ThreebotGlassCard>
          ) : null}

          {props.onChangeQuietHours || props.onChangeEscalationLadder ? (
            <ThreebotGlassCard className="gap-3 p-4">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {gt`Captains mode`}
              </Text>
              {props.onChangeQuietHours ? (
                <View className="flex-row items-center justify-between gap-3">
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm text-foreground">{gt`Quiet hours (23:00–07:00)`}</Text>
                    <Text className="text-[11px] text-foreground-muted">
                      {gt`Doze companion & mute routine pings overnight`}
                    </Text>
                  </View>
                  <ThemedSwitch
                    value={props.quietHours?.enabled ?? false}
                    onValueChange={(enabled) =>
                      props.onChangeQuietHours?.({
                        ...(props.quietHours ?? DEFAULT_THREEBOT_QUIET_HOURS),
                        enabled,
                      })
                    }
                  />
                </View>
              ) : null}
              {props.onChangeEscalationLadder ? (
                <View className="flex-row items-center justify-between gap-3">
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm text-foreground">{gt`Silent escalation ladder`}</Text>
                    <Text className="text-[11px] text-foreground-muted">
                      {gt`Escalate gradually from badge to nudge before interrupting`}
                    </Text>
                  </View>
                  <ThemedSwitch
                    value={props.escalationLadderEnabled !== false}
                    onValueChange={(enabled) => props.onChangeEscalationLadder?.(enabled)}
                  />
                </View>
              ) : null}
            </ThreebotGlassCard>
          ) : null}

          {/* Size stepper */}
          <ThreebotGlassCard className="flex-row items-center justify-between gap-3 px-4 py-3">
            <View className="min-w-0 flex-1">
              <Text className="text-xs font-t3-medium text-foreground">
                {gt`Icon size · ${{ size: `${props.orbSize}pt` }}`}
              </Text>
              <Text className="text-[11px] text-foreground-muted">
                {gt`Pinch the floating icon to resize`}
              </Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              {props.orbSize !== props.defaultOrbSize ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Reset icon size`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onChangeSize(null);
                  }}
                  className="rounded-full px-2.5 py-1 active:opacity-75"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.09)"
                      : "rgba(15, 23, 42, 0.07)",
                  }}
                >
                  <Text className="text-[11px] font-t3-medium text-foreground">{gt`Reset`}</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Smaller icon`}
                disabled={props.orbSize <= THREEBOT_COMPANION_MIN_SIZE}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onChangeSize(clampThreebotCompanionSize(props.orbSize - 6));
                }}
                className="h-8 w-8 items-center justify-center rounded-full active:opacity-75"
                style={{
                  opacity: props.orbSize <= THREEBOT_COMPANION_MIN_SIZE ? 0.35 : 1,
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.07)",
                }}
              >
                <SymbolView name="minus" size={14} tintColorClassName="accent-foreground" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Larger icon`}
                disabled={props.orbSize >= THREEBOT_COMPANION_MAX_SIZE}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onChangeSize(clampThreebotCompanionSize(props.orbSize + 6));
                }}
                className="h-8 w-8 items-center justify-center rounded-full active:opacity-75"
                style={{
                  opacity: props.orbSize >= THREEBOT_COMPANION_MAX_SIZE ? 0.35 : 1,
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.07)",
                }}
              >
                <SymbolView name="plus" size={14} tintColorClassName="accent-foreground" />
              </Pressable>
            </View>
          </ThreebotGlassCard>

          {props.bots.length > 1 && props.onSelectPrimary ? (
            <ThreebotGlassCard className="gap-2.5 p-4">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {gt`Switch companion`}
              </Text>
              <View style={{ gap: 6 }}>
                {props.bots.map((item, index) => {
                  const isSelected = item.bot.slug === active.bot.slug;
                  const itemKey = item.bot.slug || item.bot.name || `bot-${index}`;
                  const itemName = item.bot.name || item.bot.slug || "Bot";
                  return (
                    <Pressable
                      key={itemKey}
                      accessibilityRole="button"
                      accessibilityLabel={itemName}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        props.onSelectPrimary?.(item.bot.slug);
                        props.onClose();
                      }}
                      className="flex-row items-center gap-3 rounded-2xl px-3 py-2.5 active:opacity-80"
                      style={{
                        backgroundColor: isSelected
                          ? isDark
                            ? "rgba(255, 255, 255, 0.11)"
                            : "rgba(15, 23, 42, 0.08)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.04)"
                            : "rgba(15, 23, 42, 0.03)",
                      }}
                    >
                      <TamaBotOrb
                        baseUrl={props.baseUrl}
                        cookieHeader={props.cookieHeader}
                        bot={item.bot}
                        appearance={item.bot.appearance ?? props.appearance}
                        activity={item.activity}
                        size={34}
                      />
                      <View className="min-w-0 flex-1">
                        <Text className="font-t3-medium text-sm text-foreground" numberOfLines={1}>
                          {itemName}
                        </Text>
                        {item.bot.label ? (
                          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                            {item.bot.label}
                          </Text>
                        ) : null}
                      </View>
                      {isSelected ? (
                        <SymbolView
                          name="checkmark"
                          size={15}
                          tintColorClassName="accent-foreground"
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </ThreebotGlassCard>
          ) : null}

          {props.onCreateBot || props.onOpenGateway ? (
            <View className="flex-row items-center justify-between pt-1">
              {props.onCreateBot ? (
                <Button
                  tone="secondary"
                  size="compact"
                  icon="plus"
                  label={gt`New Bot`}
                  onPress={() => {
                    props.onClose();
                    props.onCreateBot?.();
                  }}
                />
              ) : (
                <View />
              )}
              {props.onOpenGateway ? (
                <Button
                  tone="secondary"
                  size="compact"
                  icon="bolt.circle"
                  label={gt`Gateway`}
                  onPress={() => {
                    props.onClose();
                    props.onOpenGateway?.();
                  }}
                />
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
    </ThreebotGlassSheet>
  );
}
