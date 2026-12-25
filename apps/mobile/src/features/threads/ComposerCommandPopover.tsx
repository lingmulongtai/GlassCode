import type {
  EnvironmentId,
  EnvironmentMachineKind,
  PullRequestContextMetadata,
  ScopedThreadRef,
  ServerProviderSkill,
  ServerProviderSlashCommand,
} from "@t3tools/contracts";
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
  type SlashItemVisualTone,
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

function tilePalette(tone: SlashItemVisualTone | "neutral", isDark: boolean) {
  switch (tone) {
    case "action":
      return {
        bg: isDark ? "rgba(59, 130, 246, 0.18)" : "rgba(37, 99, 235, 0.11)",
        border: isDark ? "rgba(96, 165, 250, 0.26)" : "rgba(37, 99, 235, 0.18)",
        tintClass: "accent-primary" as const,
      };
    case "swarm":
      return {
        bg: isDark ? "rgba(245, 158, 11, 0.20)" : "rgba(217, 119, 6, 0.12)",
        border: isDark ? "rgba(251, 191, 36, 0.34)" : "rgba(217, 119, 6, 0.22)",
        tintClass: "accent-warning-foreground" as const,
      };
    case "skill":
      return {
        bg: isDark ? "rgba(255, 255, 255, 0.085)" : "rgba(15, 23, 42, 0.06)",
        border: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.09)",
        tintClass: "accent-foreground" as const,
      };
    case "neutral":
      return {
        bg: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.055)",
        border: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
        tintClass: "accent-foreground-secondary" as const,
      };
  }
}

function resolveRowVisual(
  item: ComposerCommandItem,
  m: M,
): {
  readonly icon: AppSymbolName | null;
  readonly tone: SlashItemVisualTone | "neutral";
  readonly customTintClass?: string;
} {
  switch (item.type) {
    case "pull-request": {
      const status = pullRequestStatus(item.pullRequest, m);
      return { icon: status.icon, tone: "neutral", customTintClass: status.tint };
    }
    case "slash-command":
      return resolveSlashCommandVisual(item.command);
    case "provider-slash-command":
      return resolveSlashCommandVisual(item.command.name);
    case "skill":
      return resolveSkillVisual(item.skill.name);
    case "path":
    case "model":
      return { icon: null, tone: "neutral" };
    case "thread":
      return { icon: "text.bubble", tone: "neutral" };
    case "environment":
      return { icon: ENVIRONMENT_MACHINE_SYMBOLS[item.machine], tone: "neutral" };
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
  const palette = tilePalette(visual.tone, props.isDark);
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
            tintColorClassName={visual.customTintClass ?? palette.tintClass}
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
