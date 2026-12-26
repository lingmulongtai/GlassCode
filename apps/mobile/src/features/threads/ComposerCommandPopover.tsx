import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestContextMetadata } from "@t3tools/contracts/composerContext";
import type { EnvironmentMachineKind, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerProviderSkill, ServerProviderSlashCommand } from "@t3tools/contracts/server";
import type { ComposerTriggerKind } from "@t3tools/shared/composerTrigger";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { type M, msg, useMessages } from "gt-react-native";
import { createContext, memo, use } from "react";
import { Pressable, ScrollView, View, type ViewStyle } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { usePreventHeaderMinimization } from "../../components/ui/useBarInset";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { MessageResolver } from "../../i18n/messages";
import type { ModelOption } from "../../lib/modelOptions";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  resolveSkillVisual,
  resolveSlashCommandVisual,
  type SlashItemColor,
} from "./antigravityQuickActions";

export type ComposerCommandItem =
  | {
      readonly id: string;
      readonly type: "pull-request";
      readonly pullRequest: PullRequestContextMetadata;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "path";
      readonly path: string;
      readonly kind: "file" | "directory";
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "thread";
      readonly thread: ScopedThreadRef;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "environment";
      readonly environmentId: EnvironmentId;
      readonly machine: EnvironmentMachineKind;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "slash-command";
      readonly command: string;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "provider-slash-command";
      readonly command: ServerProviderSlashCommand;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "skill";
      readonly skill: ServerProviderSkill;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "model";
      readonly option: ModelOption;
      readonly label: string;
      readonly description: string;
    };

interface ComposerCommandPopoverProps {
  readonly items: ReadonlyArray<ComposerCommandItem>;
  readonly triggerKind: ComposerTriggerKind | null;
  readonly isLoading: boolean;
  readonly error?: string | null;
  readonly onSelect: (item: ComposerCommandItem) => void;
}

/** True when an ancestor morphing GlassSurface already hosts the popover's live backdrop. */
export const ComposerCommandPopoverHostedGlassContext = createContext(false);

function PopoverSurface(props: { readonly children: React.ReactNode; readonly style?: ViewStyle }) {
  const hostedGlass = use(ComposerCommandPopoverHostedGlassContext);
  const baseStyle: ViewStyle = {
    flexShrink: 1,
    borderRadius: 18,
    overflow: "hidden",
    ...props.style,
  };

  if (hostedGlass) {
    return <View style={props.style}>{props.children}</View>;
  }

  return (
    <GlassSurface
      glassEffectStyle="clear"
      tintColorClassName="accent-glass-surface"
      style={baseStyle}
    >
      {props.children}
    </GlassSurface>
  );
}

function tilePalette(color: SlashItemColor | "neutral", isDark: boolean) {
  switch (color) {
    case "blue":
      return {
        bg: isDark ? "rgba(59, 130, 246, 0.20)" : "rgba(37, 99, 235, 0.12)",
        border: isDark ? "rgba(96, 165, 250, 0.34)" : "rgba(37, 99, 235, 0.22)",
        iconColor: isDark ? "#60a5fa" : "#2563eb",
      };
    case "cyan":
      return {
        bg: isDark ? "rgba(6, 182, 212, 0.20)" : "rgba(8, 145, 178, 0.12)",
        border: isDark ? "rgba(34, 211, 238, 0.34)" : "rgba(8, 145, 178, 0.22)",
        iconColor: isDark ? "#22d3ee" : "#0891b2",
      };
    case "indigo":
      return {
        bg: isDark ? "rgba(99, 102, 241, 0.22)" : "rgba(79, 70, 229, 0.12)",
        border: isDark ? "rgba(129, 140, 248, 0.36)" : "rgba(79, 70, 229, 0.22)",
        iconColor: isDark ? "#818cf8" : "#4f46e5",
      };
    case "violet":
      return {
        bg: isDark ? "rgba(168, 85, 247, 0.20)" : "rgba(147, 51, 234, 0.12)",
        border: isDark ? "rgba(192, 132, 252, 0.34)" : "rgba(147, 51, 234, 0.22)",
        iconColor: isDark ? "#c084fc" : "#9333ea",
      };
    case "emerald":
      return {
        bg: isDark ? "rgba(16, 185, 129, 0.20)" : "rgba(5, 150, 105, 0.12)",
        border: isDark ? "rgba(52, 211, 153, 0.34)" : "rgba(5, 150, 105, 0.22)",
        iconColor: isDark ? "#34d399" : "#059669",
      };
    case "teal":
      return {
        bg: isDark ? "rgba(20, 184, 166, 0.20)" : "rgba(13, 148, 136, 0.12)",
        border: isDark ? "rgba(45, 212, 191, 0.34)" : "rgba(13, 148, 136, 0.22)",
        iconColor: isDark ? "#2dd4bf" : "#0d9488",
      };
    case "amber":
      return {
        bg: isDark ? "rgba(245, 158, 11, 0.22)" : "rgba(217, 119, 6, 0.12)",
        border: isDark ? "rgba(251, 191, 36, 0.38)" : "rgba(217, 119, 6, 0.24)",
        iconColor: isDark ? "#fbbf24" : "#d97706",
      };
    case "orange":
      return {
        bg: isDark ? "rgba(249, 115, 22, 0.20)" : "rgba(234, 88, 12, 0.12)",
        border: isDark ? "rgba(251, 146, 60, 0.36)" : "rgba(234, 88, 12, 0.22)",
        iconColor: isDark ? "#fb923c" : "#ea580c",
      };
    case "rose":
      return {
        bg: isDark ? "rgba(244, 63, 94, 0.20)" : "rgba(225, 29, 72, 0.12)",
        border: isDark ? "rgba(251, 113, 133, 0.34)" : "rgba(225, 29, 72, 0.22)",
        iconColor: isDark ? "#fb7185" : "#e11d48",
      };
    case "pink":
      return {
        bg: isDark ? "rgba(236, 72, 153, 0.20)" : "rgba(219, 39, 119, 0.12)",
        border: isDark ? "rgba(244, 114, 182, 0.34)" : "rgba(219, 39, 119, 0.22)",
        iconColor: isDark ? "#f472b6" : "#db2777",
      };
    case "neutral":
      return {
        bg: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.055)",
        border: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.09)",
        iconColor: undefined,
      };
  }
}

function resolveRowVisual(
  item: ComposerCommandItem,
  m: M,
): {
  readonly icon: AppSymbolName | null;
  readonly color: SlashItemColor | "neutral";
  readonly customTintClass?: string;
} {
  switch (item.type) {
    case "pull-request": {
      const status = pullRequestStatus(item.pullRequest, m);
      return { icon: status.icon, color: "neutral", customTintClass: status.tint };
    }
    case "slash-command": {
      const visual = resolveSlashCommandVisual(item.command, item.description);
      return { icon: visual.icon, color: visual.color };
    }
    case "provider-slash-command": {
      const visual = resolveSlashCommandVisual(item.command.name, item.description);
      return { icon: visual.icon, color: visual.color };
    }
    case "skill": {
      const visual = resolveSkillVisual(item.skill.name, item.description);
      return { icon: visual.icon, color: visual.color };
    }
    case "path":
    case "model":
      return { icon: null, color: "neutral" };
    case "thread":
      return { icon: "text.bubble", color: "cyan" };
    case "environment":
      return { icon: ENVIRONMENT_MACHINE_SYMBOLS[item.machine], color: "indigo" };
  }
}

function groupLabel(
  triggerKind: ComposerTriggerKind | null,
  items: ReadonlyArray<ComposerCommandItem>,
  resolve: MessageResolver,
): string | null {
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("Pull requests"));
    case "slash-command":
      return null;
    case "skill":
      return resolve(msg("Skills"));
    case "path":
      return items.every((item) => item.type === "path")
        ? resolve(msg("Files"))
        : resolve(msg("Mentions"));
    default:
      return null;
  }
}

function emptyText(
  triggerKind: ComposerTriggerKind | null,
  isLoading: boolean,
  resolve: MessageResolver,
): string {
  if (isLoading) {
    return triggerKind === "path" ? resolve(msg("Searching files…")) : resolve(msg("Loading…"));
  }
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("No matching pull requests."));
    case "path":
      return resolve(msg("No matching mentions."));
    case "skill":
      return resolve(msg("No skills found."));
    case "slash-command":
      return resolve(msg("No matching commands."));
    default:
      return resolve(msg("No results."));
  }
}

const CommandRow = memo(function CommandRow(props: {
  readonly item: ComposerCommandItem;
  readonly onPress: () => void;
  readonly isSlashSkill: boolean;
  readonly isDark: boolean;
}) {
  const m = useMessages();
  const visual = resolveRowVisual(props.item, m);
  const palette = tilePalette(visual.color, props.isDark);
  const pressedBg = props.isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)";
  const titleText =
    props.isSlashSkill && props.item.type === "skill"
      ? `/${formatProviderSkillDisplayName(props.item.skill)}`
      : props.item.label;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 11,
        marginHorizontal: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 13,
        borderCurve: "continuous",
        backgroundColor: pressed ? pressedBg : "transparent",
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
        {props.item.type === "path" ? (
          <PierreEntryIcon path={props.item.path} kind={props.item.kind} size={17} />
        ) : props.item.type === "model" ? (
          <ProviderIcon
            iconUrl={props.item.option.providerIconUrl}
            provider={props.item.option.providerDriver}
            size={17}
          />
        ) : visual.icon ? (
          <SymbolView
            name={visual.icon}
            size={17}
            tintColor={visual.customTintClass ? undefined : palette.iconColor}
            tintColorClassName={
              visual.customTintClass ??
              (palette.iconColor ? undefined : "accent-foreground-secondary")
            }
            type="monochrome"
          />
        ) : null}
      </View>

      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-t3-semibold text-sm text-foreground" numberOfLines={1}>
          {titleText}
        </Text>
        {props.item.description ? (
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {props.item.description}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});

function SectionHeading(props: { readonly title: string; readonly first?: boolean }) {
  return (
    <View
      style={{
        paddingHorizontal: 16,
        paddingTop: props.first ? 8 : 12,
        paddingBottom: 4,
      }}
    >
      <Text className="font-t3-semibold text-xs text-foreground-muted">{props.title}</Text>
    </View>
  );
}

export const ComposerCommandPopover = memo(function ComposerCommandPopover(
  props: ComposerCommandPopoverProps,
) {
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  // UIKit can treat the results as the screen's main scroll view and resize the menu mid-swipe.
  usePreventHeaderMinimization();

  const isSlashMenu = props.triggerKind === "slash-command";
  const actionItems = isSlashMenu ? props.items.filter((item) => item.type !== "skill") : [];
  const skillItems = isSlashMenu ? props.items.filter((item) => item.type === "skill") : [];
  const label = groupLabel(props.triggerKind, props.items, m);

  return (
    <PopoverSurface>
      {label ? <SectionHeading title={label} first /> : null}
      {props.items.length > 0 ? (
        <ScrollView
          className="max-h-[280px]"
          contentContainerStyle={{ paddingBottom: 6, paddingTop: label ? 0 : 2 }}
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
        >
          {isSlashMenu ? (
            <>
              {actionItems.length > 0 ? (
                <>
                  <SectionHeading title={m(msg("Actions"))} first />
                  {actionItems.map((item) => (
                    <CommandRow
                      key={item.id}
                      item={item}
                      onPress={() => props.onSelect(item)}
                      isSlashSkill={false}
                      isDark={isDark}
                    />
                  ))}
                </>
              ) : null}
              {skillItems.length > 0 ? (
                <>
                  <SectionHeading title={m(msg("Skills"))} first={actionItems.length === 0} />
                  {skillItems.map((item) => (
                    <CommandRow
                      key={item.id}
                      item={item}
                      onPress={() => props.onSelect(item)}
                      isSlashSkill
                      isDark={isDark}
                    />
                  ))}
                </>
              ) : null}
            </>
          ) : (
            props.items.map((item) => (
              <CommandRow
                key={item.id}
                item={item}
                onPress={() => props.onSelect(item)}
                isSlashSkill={false}
                isDark={isDark}
              />
            ))
          )}
        </ScrollView>
      ) : (
        <View className="px-4 py-3">
          <Text className="text-xs text-foreground-tertiary">
            {props.error ?? emptyText(props.triggerKind, props.isLoading, m)}
          </Text>
        </View>
      )}
    </PopoverSurface>
  );
});
