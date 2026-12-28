import type { BoardState } from "@t3tools/contracts/agentBoard";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { cn } from "../../lib/cn";
import type { ModelOption } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { BoardValidationError } from "./agentBoard.logic";

const ANDROID_DARK_BOARD_GLASS_SHADE = "rgba(10, 13, 22, 0.5)";
const ANDROID_DARK_BOARD_GLASS_RIM = "rgba(255, 255, 255, 0.08)";

export function BoardGlassCard(props: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={22}
        blurRadius={16}
        refraction={0.18}
        rimColor={isDark ? ANDROID_DARK_BOARD_GLASS_RIM : undefined}
        shadeColor={
          Platform.OS === "android" && isDark ? ANDROID_DARK_BOARD_GLASS_SHADE : undefined
        }
        className={props.className}
      >
        {props.children}
      </GlassSurface>
    );
  }
  return (
    <View
      className={cn("rounded-[22px] border border-border-subtle bg-grouped-card", props.className)}
    >
      {props.children}
    </View>
  );
}

export function BoardInsetBox(props: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <View
      className={cn("rounded-2xl px-3.5 py-3", props.className)}
      style={{
        borderCurve: "continuous",
        backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(15, 23, 42, 0.09)",
      }}
    >
      {props.children}
    </View>
  );
}

export function BoardStatusPill(props: { readonly status: BoardState["status"] }) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const config = (() => {
    switch (props.status) {
      case "running":
        return {
          label: gt({ context: "agent board status" })`Running`,
          color: isDark ? "#bda3ff" : "#5b3df5",
          bg: isDark ? "rgba(189, 163, 255, 0.16)" : "rgba(91, 61, 245, 0.1)",
          border: isDark ? "rgba(189, 163, 255, 0.32)" : "rgba(91, 61, 245, 0.24)",
        };
      case "paused":
        return {
          label: gt({ context: "agent board status" })`Paused`,
          color: isDark ? "#ffc27c" : "#b45309",
          bg: isDark ? "rgba(255, 194, 124, 0.15)" : "rgba(217, 119, 6, 0.1)",
          border: isDark ? "rgba(255, 194, 124, 0.32)" : "rgba(217, 119, 6, 0.24)",
        };
      case "done":
        return {
          label: gt({ context: "agent board status" })`Done`,
          color: isDark ? "#70dfc2" : "#047857",
          bg: isDark ? "rgba(112, 223, 194, 0.15)" : "rgba(5, 150, 105, 0.1)",
          border: isDark ? "rgba(112, 223, 194, 0.32)" : "rgba(5, 150, 105, 0.24)",
        };
      case "failed":
        return {
          label: gt({ context: "agent board status" })`Failed`,
          color: isDark ? "#fda4af" : "#be123c",
          bg: isDark ? "rgba(244, 63, 94, 0.16)" : "rgba(225, 29, 72, 0.1)",
          border: isDark ? "rgba(244, 63, 94, 0.34)" : "rgba(225, 29, 72, 0.26)",
        };
      case "stopped":
        return {
          label: gt({ context: "agent board status" })`Stopped`,
          color: isDark ? "#94a3b8" : "#475569",
          bg: isDark ? "rgba(148, 163, 184, 0.14)" : "rgba(100, 116, 139, 0.1)",
          border: isDark ? "rgba(148, 163, 184, 0.26)" : "rgba(100, 116, 139, 0.2)",
        };
    }
  })();

  return (
    <View
      className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
      style={{
        backgroundColor: config.bg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: config.border,
      }}
    >
      <View className="size-1.5 rounded-full" style={{ backgroundColor: config.color }} />
      <Text className="text-xs font-t3-semibold" style={{ color: config.color }}>
        {config.label}
      </Text>
    </View>
  );
}

export function formatBoardModelSummary(
  selection: ModelSelection,
  modelOptions: readonly ModelOption[],
): {
  readonly providerLabel: string;
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly fullLabel: string;
  readonly option: ModelOption | null;
} {
  const option =
    modelOptions.find(
      (candidate) =>
        candidate.selection.instanceId === selection.instanceId &&
        (candidate.slug === selection.model || candidate.selection.model === selection.model),
    ) ?? null;

  const providerLabel = option?.providerLabel ?? selection.instanceId;
  const modelLabel = option?.shortName ?? option?.label ?? selection.model;
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: option?.capabilities,
    selections: selection.options,
  });

  const effortDescriptor =
    descriptors.find(
      (descriptor) =>
        descriptor.id === "reasoningEffort" ||
        descriptor.id === "effort" ||
        descriptor.id === "thinkingLevel",
    ) ?? descriptors.find((descriptor) => descriptor.type === "select");

  let effortLabel: string | null = null;
  if (effortDescriptor) {
    effortLabel = getProviderOptionCurrentLabel(effortDescriptor) ?? null;
  } else {
    const rawEffort = selection.options?.find(
      (entry) =>
        entry.id === "reasoningEffort" || entry.id === "effort" || entry.id === "thinkingLevel",
    );
    if (typeof rawEffort?.value === "string" && rawEffort.value.trim().length > 0) {
      effortLabel = rawEffort.value;
    }
  }

  const parts = [providerLabel, modelLabel, effortLabel].filter(Boolean);
  return {
    providerLabel,
    modelLabel,
    effortLabel,
    fullLabel: parts.join(" · "),
    option,
  };
}

export function formatBoardTokenCount(tokens: number, locale: string): string {
  return formatTokens(Math.max(0, Math.round(tokens)), locale);
}

export function formatBoardDurationMs(durationMs: number): string {
  if (durationMs < 1000) return `${Math.max(1, Math.round(durationMs))}ms`;
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

export function useBoardValidationText() {
  const gt = useGT();
  return (error: BoardValidationError | null): string | null => {
    switch (error) {
      case null:
        return null;
      case "missing_project":
        return gt`Select a project before starting the board.`;
      case "empty_goal":
        return gt`Enter a goal for the team.`;
      case "goal_too_long":
        return gt`Goal must be 12,000 characters or fewer.`;
      case "seat_count":
        return gt`Configure between 2 and 8 seats.`;
      case "enabled_seat_count":
        return gt`Enable at least 2 seats.`;
      case "invalid_handle":
        return gt`Seat handles can use only ASCII letters, numbers, hyphens, and underscores.`;
      case "reserved_handle":
        return gt`Choose seat handles other than @user.`;
      case "duplicate_handle":
        return gt`Each seat must have a unique handle.`;
      case "empty_role":
        return gt`Give every seat a role description.`;
      case "role_too_long":
        return gt`Role instructions must be 1,000 characters or fewer.`;
      case "multiple_writers":
        return gt`At most one seat may edit workspace files.`;
      case "local_host_writer_forbidden":
        return gt`This device host supports discussion-only boards. Turn off workspace editing for all seats.`;
      case "invalid_max_turns":
        return gt`Max turns must be between 2 and 100.`;
      case "invalid_reserve_percent":
        return gt`Reserve percentage must be between 0% and 90%.`;
      case "deadline_in_past":
        return gt`Choose a deadline in the future, or switch to no deadline.`;
      case "invalid_budget":
        return gt`Check each seat's token budget and per-turn estimate.`;
    }
  };
}
