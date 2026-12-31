import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { Circle, Path, Rect, Svg } from "react-native-svg";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { AppText as Text } from "./AppText";
import { GlassSurface } from "./GlassSurface";
import {
  DEFAULT_BLOCKS_PER_AGENT,
  DEFAULT_MATRIX_COLUMNS,
  DEFAULT_MATRIX_ROWS,
  amberAccentColor,
  buildAgentActivityMatrix,
  buildAgentProgressBlocks,
  emeraldAccentColor,
  errorAccentColor,
  resolveAgentStatusRingColor,
  resolveCollapsedBlocksPerAgent,
  resolveMultiAgentAccentColor,
  summarizeMultiAgentCounts,
  type AgentProgressBlock,
  type MultiAgentProgressInput,
  type MultiAgentStatus,
} from "./multiAgentPillModel";

const IS_GLASS_PLATFORM = Platform.OS === "android" || Platform.OS === "ios";
const ANDROID_DARK_CARD_SHADE = "rgba(10, 13, 22, 0.54)";
const MATRIX_DOT_SIZE = 3;
const MATRIX_DOT_GAP = 1.5;
const MATRIX_DOT_RADIUS = 0.9;
const MAX_COLLAPSED_AVATARS = 5;
const MAX_COLLAPSED_BLOCK_GROUPS = 5;

export interface MultiAgentPillHighlightBadge {
  readonly label: string;
  readonly tone: "emerald" | "amber" | "sky" | "violet" | "rose";
}

export interface MultiAgentPillItem {
  readonly id: string;
  readonly name: string;
  readonly tag?: string | null | undefined;
  readonly highlightBadge?: MultiAgentPillHighlightBadge | null | undefined;
  readonly subtitle?: string | null | undefined;
  readonly subtitleIcon?: AppSymbolName | null | undefined;
  readonly showSpinner?: boolean | undefined;
  readonly status: MultiAgentStatus;
  readonly accentColor?: string | undefined;
  readonly progress?: number | null | undefined;
  readonly activityUnits?: number | undefined;
  readonly hasActivity?: boolean | undefined;
  readonly adopted?: boolean | undefined;
  readonly hasPendingApproval?: boolean | undefined;
  readonly trailingMeta?: ReactNode;
  readonly renderAvatar: (size: number) => ReactNode;
  readonly renderDetail?: (() => ReactNode) | undefined;
  readonly accessibilityLabel?: string | undefined;
  readonly accessibilityHint?: string | undefined;
  readonly onPress?: (() => void) | undefined;
}

export interface MultiAgentPillCardProps {
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onDismiss?: (() => void) | undefined;
  readonly dismissAccessibilityLabel?: string | undefined;
  readonly expandAccessibilityLabel?: string | undefined;
  readonly collapseAccessibilityLabel?: string | undefined;
  readonly rootIcon: ReactNode;
  readonly accentColor?: string | undefined;
  readonly rootStatusTone?: "active" | "completed" | "failed" | "paused" | "idle" | undefined;
  readonly title: string;
  readonly elapsedLabel?: ReactNode;
  readonly headerMeta?: ReactNode;
  readonly headerActions?: ReactNode;
  readonly headerBanner?: ReactNode;
  readonly agents: ReadonlyArray<MultiAgentPillItem>;
  readonly counter?: { readonly done: number; readonly total: number } | undefined;
  readonly selectedAgentId?: string | null | undefined;
  readonly onSelectAgent?: ((agentId: string | null) => void) | undefined;
  readonly allowDeselectAgent?: boolean | undefined;
  readonly footerContent?: ReactNode;
  readonly showActivityMatrix?: boolean | undefined;
  readonly matrixColumns?: number | undefined;
}

function PillGlassContainer(props: {
  readonly cornerRadius: number;
  readonly rimColor: string;
  readonly tintColor?: string | undefined;
  readonly shadeColor?: string | undefined;
  readonly fallbackBgColor: string;
  readonly className?: string;
  readonly style?: ViewStyle;
  readonly children: ReactNode;
}) {
  if (IS_GLASS_PLATFORM) {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={props.cornerRadius}
        blurRadius={16}
        refraction={0.16}
        tintColor={props.tintColor}
        rimColor={props.rimColor}
        shadeColor={props.shadeColor}
        className={props.className}
        style={props.style}
      >
        {props.children}
      </GlassSurface>
    );
  }

  return (
    <View
      className={props.className}
      style={[
        {
          borderRadius: props.cornerRadius,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor: props.fallbackBgColor,
          borderWidth: 1,
          borderColor: props.rimColor,
        },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

function badgeTonePalette(tone: MultiAgentPillHighlightBadge["tone"], isDark: boolean) {
  switch (tone) {
    case "emerald":
      return {
        bg: isDark ? "rgba(52, 211, 153, 0.22)" : "rgba(5, 150, 105, 0.14)",
        border: isDark ? "rgba(52, 211, 153, 0.42)" : "rgba(5, 150, 105, 0.30)",
        text: isDark ? "#A7F3D0" : "#065F46",
      };
    case "amber":
      return {
        bg: isDark ? "rgba(245, 158, 11, 0.22)" : "rgba(217, 119, 6, 0.14)",
        border: isDark ? "rgba(251, 191, 36, 0.44)" : "rgba(217, 119, 6, 0.30)",
        text: isDark ? "#FEF3C7" : "#92400E",
      };
    case "violet":
      return {
        bg: isDark ? "rgba(139, 92, 246, 0.22)" : "rgba(124, 58, 237, 0.14)",
        border: isDark ? "rgba(167, 139, 250, 0.42)" : "rgba(124, 58, 237, 0.30)",
        text: isDark ? "#EDE9FE" : "#5B21B6",
      };
    case "rose":
      return {
        bg: isDark ? "rgba(239, 68, 68, 0.22)" : "rgba(220, 38, 38, 0.14)",
        border: isDark ? "rgba(248, 113, 113, 0.44)" : "rgba(220, 38, 38, 0.30)",
        text: isDark ? "#FEE2E2" : "#991B1B",
      };
    case "sky":
      return {
        bg: isDark ? "rgba(14, 165, 233, 0.22)" : "rgba(2, 132, 199, 0.14)",
        border: isDark ? "rgba(56, 189, 248, 0.44)" : "rgba(2, 132, 199, 0.30)",
        text: isDark ? "#E0F2FE" : "#075985",
      };
  }
}

function ProgressBlocksStrip(props: {
  readonly blocks: ReadonlyArray<AgentProgressBlock>;
  readonly gap?: number;
}) {
  return (
    <View className="flex-row items-center" style={{ gap: props.gap ?? 2.5 }}>
      {props.blocks.map((block) => (
        <View
          key={block.id}
          style={{
            width: 5.5,
            height: 5.5,
            borderRadius: 2,
            backgroundColor: block.color,
            opacity: block.opacity,
          }}
        />
      ))}
    </View>
  );
}

function DotMatrixActivityBar(props: {
  readonly inputs: ReadonlyArray<MultiAgentProgressInput>;
  readonly columns: number;
  readonly isDark: boolean;
}) {
  const matrix = buildAgentActivityMatrix(props.inputs, {
    rows: DEFAULT_MATRIX_ROWS,
    columns: props.columns,
    isDark: props.isDark,
  });
  const pitch = MATRIX_DOT_SIZE + MATRIX_DOT_GAP;
  const svgWidth = matrix.columns * MATRIX_DOT_SIZE + (matrix.columns - 1) * MATRIX_DOT_GAP;
  const svgHeight = matrix.rows * MATRIX_DOT_SIZE + (matrix.rows - 1) * MATRIX_DOT_GAP;

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        marginTop: 10,
        borderRadius: 12,
        borderCurve: "continuous",
        paddingHorizontal: 10,
        paddingVertical: 7,
        backgroundColor: props.isDark ? "rgba(0, 0, 0, 0.28)" : "rgba(15, 23, 42, 0.045)",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: props.isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.08)",
      }}
    >
      <Svg
        width="100%"
        height={26}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        preserveAspectRatio="xMidYMid meet"
      >
        {matrix.cells.map((cell) => (
          <Rect
            key={cell.id}
            x={cell.col * pitch}
            y={cell.row * pitch}
            width={MATRIX_DOT_SIZE}
            height={MATRIX_DOT_SIZE}
            rx={MATRIX_DOT_RADIUS}
            ry={MATRIX_DOT_RADIUS}
            fill={cell.color}
            fillOpacity={cell.opacity}
          />
        ))}
      </Svg>
    </View>
  );
}

function resolveRootStatusDotColor(
  tone: MultiAgentPillCardProps["rootStatusTone"],
  fallbackAccent: string,
  summary: ReturnType<typeof summarizeMultiAgentCounts>,
  isDark: boolean,
): string {
  if (tone === "failed") return errorAccentColor(isDark);
  if (tone === "paused") return amberAccentColor(isDark);
  if (tone === "completed") return emeraldAccentColor(isDark);
  if (tone === "active") return fallbackAccent;
  if (tone === "idle") return isDark ? "rgba(255, 255, 255, 0.42)" : "rgba(15, 23, 42, 0.36)";
  if (summary.active > 0) return fallbackAccent;
  if (summary.failed > 0 && summary.done === 0) return errorAccentColor(isDark);
  if (summary.allSettled) return emeraldAccentColor(isDark);
  return isDark ? "rgba(255, 255, 255, 0.42)" : "rgba(15, 23, 42, 0.36)";
}

export function MultiAgentPillCard(props: MultiAgentPillCardProps) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);

  const isControlledSelection = props.selectedAgentId !== undefined;
  const effectiveSelectedId = isControlledSelection ? props.selectedAgentId : internalSelectedId;

  const resolvedAgents = props.agents.map((agent, index) => {
    const accentColor = resolveMultiAgentAccentColor(index, isDark, agent.accentColor);
    const ringColor = resolveAgentStatusRingColor({
      status: agent.status,
      accentColor,
      adopted: agent.adopted,
      hasPendingApproval: agent.hasPendingApproval,
      isDark,
    });
    const progressInput: MultiAgentProgressInput = {
      id: agent.id,
      status: agent.status,
      accentColor,
      progress: agent.progress,
      activityUnits: agent.activityUnits,
      hasActivity: agent.hasActivity,
      adopted: agent.adopted,
      hasPendingApproval: agent.hasPendingApproval,
    };
    return {
      agent,
      accentColor,
      ringColor,
      progressInput,
    };
  });

  const summary = summarizeMultiAgentCounts(
    resolvedAgents.map((entry) => entry.progressInput),
    props.counter,
  );
  const counterText = `${summary.done}/${summary.total}`;

  const primaryAccent = props.accentColor ?? (isDark ? "#38BDF8" : "#0284C7");
  const containerShade = Platform.OS === "android" && isDark ? ANDROID_DARK_CARD_SHADE : undefined;
  const containerRim = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";
  const containerTint = isDark ? "rgba(14, 18, 30, 0.44)" : "rgba(255, 255, 255, 0.72)";
  const fallbackBg = isDark ? "rgba(15, 19, 32, 0.90)" : "rgba(255, 255, 255, 0.94)";
  const controlBg = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)";
  const controlBorder = isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)";
  const avatarFill = isDark ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.96)";
  const trunkBaseColor = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.15)";

  if (props.collapsed) {
    const visibleAvatars = resolvedAgents.slice(0, MAX_COLLAPSED_AVATARS);
    const overflowAvatarCount = Math.max(0, resolvedAgents.length - MAX_COLLAPSED_AVATARS);
    const visibleBlockGroups = resolvedAgents.slice(0, MAX_COLLAPSED_BLOCK_GROUPS);
    const collapsedBlockCount = resolveCollapsedBlocksPerAgent(visibleBlockGroups.length);

    return (
      <PillGlassContainer
        cornerRadius={999}
        rimColor={containerRim}
        tintColor={containerTint}
        shadeColor={containerShade}
        fallbackBgColor={fallbackBg}
      >
        <View className="flex-row items-center gap-2 px-2.5 py-2" style={{ minHeight: 46 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              props.expandAccessibilityLabel ??
              gt`Expand ${{ title: props.title }} (${{ counter: counterText }})`
            }
            accessibilityState={{ expanded: false }}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onToggleCollapsed();
            }}
            className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-75"
          >
            <View className="shrink-0 flex-row items-center">
              {visibleAvatars.map((entry, index) => (
                <View
                  key={entry.agent.id}
                  style={{
                    width: 25,
                    height: 25,
                    borderRadius: 12.5,
                    marginLeft: index === 0 ? 0 : -7,
                    zIndex: MAX_COLLAPSED_AVATARS + 1 - index,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: avatarFill,
                    borderWidth: 1.75,
                    borderColor: entry.ringColor,
                  }}
                >
                  {entry.agent.renderAvatar(13)}
                </View>
              ))}
              {overflowAvatarCount > 0 ? (
                <View
                  style={{
                    height: 24,
                    minWidth: 24,
                    paddingHorizontal: 5,
                    borderRadius: 12,
                    marginLeft: -6,
                    zIndex: 0,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: controlBg,
                    borderWidth: 1,
                    borderColor: controlBorder,
                  }}
                >
                  <Text className="text-[10px] font-t3-semibold tabular-nums text-foreground-muted">
                    {`+${overflowAvatarCount}`}
                  </Text>
                </View>
              ) : null}
            </View>

            <View className="min-w-0 flex-1 flex-row items-center justify-center gap-2 overflow-hidden">
              {resolvedAgents.length === 1 && resolvedAgents[0] ? (
                <View className="min-w-0 flex-1 flex-row items-center gap-2">
                  <ProgressBlocksStrip
                    blocks={buildAgentProgressBlocks({
                      agent: resolvedAgents[0].progressInput,
                      blockCount: DEFAULT_BLOCKS_PER_AGENT,
                      isDark,
                    })}
                    gap={2}
                  />
                  <Text
                    className="min-w-0 flex-1 text-xs font-t3-medium text-foreground"
                    numberOfLines={1}
                  >
                    {props.title}
                  </Text>
                </View>
              ) : (
                <View className="flex-row items-center" style={{ gap: 6 }}>
                  {visibleBlockGroups.map((entry) => (
                    <ProgressBlocksStrip
                      key={entry.agent.id}
                      blocks={buildAgentProgressBlocks({
                        agent: entry.progressInput,
                        blockCount: collapsedBlockCount,
                        isDark,
                      })}
                      gap={2}
                    />
                  ))}
                </View>
              )}
            </View>

            <View className="shrink-0 flex-row items-center gap-1.5">
              <Text className="text-xs font-t3-semibold tabular-nums text-foreground-muted">
                {counterText}
              </Text>
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: controlBg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: controlBorder,
                }}
              >
                <SymbolView
                  name="chevron.down"
                  size={11}
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
              </View>
            </View>
          </Pressable>

          {props.onDismiss ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.dismissAccessibilityLabel ?? gt`Hide`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onDismiss?.();
              }}
              hitSlop={6}
              className="active:opacity-70"
            >
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: controlBg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: controlBorder,
                }}
              >
                <SymbolView
                  name="xmark"
                  size={10}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
              </View>
            </Pressable>
          ) : null}
        </View>
      </PillGlassContainer>
    );
  }

  const rootDotColor = resolveRootStatusDotColor(
    props.rootStatusTone,
    primaryAccent,
    summary,
    isDark,
  );

  const handleToggleAgentRow = (agent: MultiAgentPillItem) => {
    void Haptics.selectionAsync();
    if (agent.onPress) {
      agent.onPress();
      return;
    }
    if (!agent.renderDetail) return;
    const allowDeselect = props.allowDeselectAgent ?? true;
    const nextId = effectiveSelectedId === agent.id ? (allowDeselect ? null : agent.id) : agent.id;
    if (props.onSelectAgent) {
      props.onSelectAgent(nextId);
    } else {
      setInternalSelectedId(nextId);
    }
  };

  return (
    <PillGlassContainer
      cornerRadius={22}
      rimColor={containerRim}
      tintColor={containerTint}
      shadeColor={containerShade}
      fallbackBgColor={fallbackBg}
    >
      <View className="px-3.5 py-3">
        {/* Top Header Row with Root Badge & Tree Trunk Origin */}
        <View className="flex-row items-stretch">
          <View style={{ width: 30, alignItems: "center" }}>
            <View
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
                borderWidth: 1,
                borderColor: `${primaryAccent}58`,
              }}
            >
              {props.rootIcon}
              <View
                style={{
                  position: "absolute",
                  left: -1,
                  bottom: -1,
                  width: 9,
                  height: 9,
                  borderRadius: 4.5,
                  backgroundColor: rootDotColor,
                  borderWidth: 1.5,
                  borderColor: avatarFill,
                }}
              />
            </View>
            {resolvedAgents.length > 0 ? (
              <View
                pointerEvents="none"
                style={{
                  width: 1.5,
                  flex: 1,
                  minHeight: 8,
                  backgroundColor: trunkBaseColor,
                }}
              />
            ) : null}
          </View>

          <View className="min-w-0 flex-1 pb-2 pl-2.5">
            <View className="flex-row items-start justify-between gap-2">
              <Text
                className="min-w-0 flex-1 text-[14px] font-t3-bold leading-5 text-foreground"
                numberOfLines={2}
              >
                {props.title}
              </Text>

              <View className="shrink-0 flex-row items-center gap-1.5">
                <Text className="text-xs font-t3-semibold tabular-nums text-foreground-muted">
                  {counterText}
                </Text>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    props.collapseAccessibilityLabel ?? gt`Collapse ${{ title: props.title }}`
                  }
                  accessibilityState={{ expanded: true }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onToggleCollapsed();
                  }}
                  hitSlop={4}
                  className="active:opacity-70"
                >
                  <View
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 13,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: controlBg,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: controlBorder,
                    }}
                  >
                    <SymbolView
                      name="chevron.up"
                      size={11}
                      tintColorClassName="accent-foreground"
                      type="monochrome"
                    />
                  </View>
                </Pressable>

                {props.onDismiss ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={props.dismissAccessibilityLabel ?? gt`Hide`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onDismiss?.();
                    }}
                    hitSlop={4}
                    className="active:opacity-70"
                  >
                    <View
                      style={{
                        width: 26,
                        height: 26,
                        borderRadius: 13,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: controlBg,
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: controlBorder,
                      }}
                    >
                      <SymbolView
                        name="xmark"
                        size={10}
                        tintColorClassName="accent-foreground-muted"
                        type="monochrome"
                      />
                    </View>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {props.elapsedLabel || props.headerMeta ? (
              <View className="mt-1 flex-row flex-wrap items-center gap-1.5">
                {typeof props.elapsedLabel === "string" ? (
                  <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
                    {props.elapsedLabel}
                  </Text>
                ) : (
                  props.elapsedLabel
                )}
                {props.headerMeta}
              </View>
            ) : null}

            {props.headerActions ? (
              <View className="mt-2 flex-row flex-wrap items-center gap-1.5">
                {props.headerActions}
              </View>
            ) : null}

            {props.headerBanner ? <View className="mt-2">{props.headerBanner}</View> : null}
          </View>
        </View>

        {/* Curved SVG Tree Connector Trunk + Agent Rows */}
        <View>
          {resolvedAgents.map((entry, index) => {
            const { agent, accentColor, ringColor, progressInput } = entry;
            const isLast = index === resolvedAgents.length - 1;
            const isSelected = effectiveSelectedId === agent.id && Boolean(agent.renderDetail);
            const isInteractive = Boolean(agent.renderDetail || agent.onPress);
            const blocks = buildAgentProgressBlocks({
              agent: progressInput,
              blockCount: DEFAULT_BLOCKS_PER_AGENT,
              isDark,
            });
            const isVividBranch =
              isSelected ||
              agent.adopted === true ||
              agent.status === "running" ||
              agent.status === "completed" ||
              agent.status === "failed";
            const elbowStrokeColor =
              agent.status === "failed"
                ? errorAccentColor(isDark)
                : agent.adopted
                  ? emeraldAccentColor(isDark)
                  : isSelected || agent.status === "running"
                    ? accentColor
                    : agent.status === "completed"
                      ? `${accentColor}99`
                      : trunkBaseColor;

            const cornerDotColor = agent.hasPendingApproval
              ? amberAccentColor(isDark)
              : agent.status === "failed"
                ? errorAccentColor(isDark)
                : agent.status === "running"
                  ? accentColor
                  : null;

            const badgeColors = agent.highlightBadge
              ? badgeTonePalette(agent.highlightBadge.tone, isDark)
              : null;

            return (
              <View key={agent.id} className="flex-row items-stretch">
                {/* Left SVG Tree Gutter: continuous vertical trunk + curved quarter-circle elbow */}
                <View pointerEvents="none" style={{ width: 30, position: "relative" }}>
                  {!isLast ? (
                    <View
                      style={{
                        position: "absolute",
                        left: 14.25,
                        top: 0,
                        bottom: 0,
                        width: 1.5,
                        backgroundColor: trunkBaseColor,
                      }}
                    />
                  ) : null}
                  <Svg width={30} height={32} viewBox="0 0 30 32">
                    <Path
                      d="M 15 0 L 15 14 Q 15 24 25 24 L 29 24"
                      stroke={elbowStrokeColor}
                      strokeWidth={1.5}
                      strokeLinecap="round"
                      fill="none"
                    />
                    {isVividBranch ? (
                      <Circle cx={28.2} cy={24} r={2} fill={elbowStrokeColor} />
                    ) : null}
                  </Svg>
                </View>

                {/* Agent Row Card Frame */}
                <View className="min-w-0 flex-1 py-[3px]">
                  <View
                    style={{
                      borderRadius: 15,
                      borderCurve: "continuous",
                      backgroundColor: isSelected
                        ? isDark
                          ? `${accentColor}16`
                          : `${accentColor}0D`
                        : isDark
                          ? "rgba(255, 255, 255, 0.025)"
                          : "rgba(15, 23, 42, 0.02)",
                      borderWidth: 1,
                      borderColor: isSelected
                        ? isDark
                          ? `${accentColor}44`
                          : `${accentColor}34`
                        : isDark
                          ? "rgba(255, 255, 255, 0.05)"
                          : "rgba(15, 23, 42, 0.05)",
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={agent.accessibilityLabel ?? agent.name}
                      accessibilityHint={agent.accessibilityHint}
                      accessibilityState={agent.renderDetail ? { expanded: isSelected } : undefined}
                      disabled={!isInteractive}
                      onPress={() => handleToggleAgentRow(agent)}
                      className="flex-row items-center gap-2.5 px-2 py-[7px] active:opacity-80"
                    >
                      <View
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 14,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: avatarFill,
                          borderWidth: 1.75,
                          borderColor: ringColor,
                        }}
                      >
                        {agent.renderAvatar(15)}
                        {cornerDotColor ? (
                          <View
                            style={{
                              position: "absolute",
                              right: -1.5,
                              bottom: -1.5,
                              width: 8,
                              height: 8,
                              borderRadius: 4,
                              backgroundColor: cornerDotColor,
                              borderWidth: 1.5,
                              borderColor: avatarFill,
                            }}
                          />
                        ) : null}
                      </View>

                      <View className="min-w-0 flex-1 gap-0.5">
                        <View className="flex-row items-center gap-1.5">
                          <Text
                            className="min-w-0 shrink text-[13px] font-t3-semibold text-foreground"
                            numberOfLines={1}
                          >
                            {agent.name}
                          </Text>
                          {agent.tag ? (
                            <View
                              style={{
                                borderRadius: 999,
                                paddingHorizontal: 6,
                                paddingVertical: 1,
                                backgroundColor: isSelected ? `${accentColor}24` : controlBg,
                                borderWidth: StyleSheet.hairlineWidth,
                                borderColor: isSelected ? `${accentColor}4A` : controlBorder,
                              }}
                            >
                              <Text
                                className="max-w-[96px] text-[10px] font-t3-medium text-foreground-muted"
                                numberOfLines={1}
                              >
                                {agent.tag}
                              </Text>
                            </View>
                          ) : null}
                          {agent.highlightBadge && badgeColors ? (
                            <View
                              style={{
                                borderRadius: 999,
                                paddingHorizontal: 6,
                                paddingVertical: 1,
                                backgroundColor: badgeColors.bg,
                                borderWidth: StyleSheet.hairlineWidth,
                                borderColor: badgeColors.border,
                              }}
                            >
                              <Text
                                className="text-[10px] font-t3-semibold"
                                style={{ color: badgeColors.text }}
                                numberOfLines={1}
                              >
                                {agent.highlightBadge.label}
                              </Text>
                            </View>
                          ) : null}
                        </View>

                        {agent.subtitle || agent.showSpinner ? (
                          <View className="flex-row items-center gap-1">
                            {agent.showSpinner ? (
                              <View className="size-3 items-center justify-center">
                                <AppActivityIndicator
                                  size="small"
                                  color={accentColor}
                                  style={styles.miniSpinner}
                                />
                              </View>
                            ) : agent.subtitleIcon ? (
                              <SymbolView
                                name={agent.subtitleIcon}
                                size={10}
                                tintColor={
                                  agent.status === "failed"
                                    ? errorAccentColor(isDark)
                                    : agent.hasPendingApproval
                                      ? amberAccentColor(isDark)
                                      : undefined
                                }
                                tintColorClassName={
                                  agent.status === "failed" || agent.hasPendingApproval
                                    ? undefined
                                    : "accent-foreground-muted"
                                }
                                type="monochrome"
                              />
                            ) : null}
                            {agent.subtitle ? (
                              <Text
                                className="min-w-0 flex-1 text-[11px] text-foreground-muted"
                                style={
                                  agent.status === "failed"
                                    ? { color: isDark ? "#FCA5A5" : "#B91C1C" }
                                    : undefined
                                }
                                numberOfLines={1}
                              >
                                {agent.subtitle}
                              </Text>
                            ) : null}
                          </View>
                        ) : null}
                      </View>

                      <View className="shrink-0 items-end gap-1">
                        <ProgressBlocksStrip blocks={blocks} gap={2.5} />
                        {agent.trailingMeta ? (
                          <View className="flex-row items-center gap-1">{agent.trailingMeta}</View>
                        ) : null}
                      </View>
                    </Pressable>

                    {/* Inline Expandable Agent Detail Bubble */}
                    {isSelected && agent.renderDetail ? (
                      <View
                        style={{
                          marginHorizontal: 8,
                          marginBottom: 8,
                          marginTop: 2,
                          borderRadius: 12,
                          borderCurve: "continuous",
                          padding: 10,
                          backgroundColor: isDark ? `${accentColor}15` : `${accentColor}0B`,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: isDark ? `${accentColor}36` : `${accentColor}26`,
                        }}
                      >
                        {agent.renderDetail()}
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            );
          })}
        </View>

        {/* Bottom Pixel Dot-Matrix Activity Bar */}
        {props.showActivityMatrix !== false && resolvedAgents.length > 0 ? (
          <DotMatrixActivityBar
            inputs={resolvedAgents.map((entry) => entry.progressInput)}
            columns={props.matrixColumns ?? DEFAULT_MATRIX_COLUMNS}
            isDark={isDark}
          />
        ) : null}

        {props.footerContent ? <View className="mt-2.5">{props.footerContent}</View> : null}
      </View>
    </PillGlassContainer>
  );
}

const styles = StyleSheet.create({
  miniSpinner: {
    transform: [{ scale: 0.62 }],
  },
});
