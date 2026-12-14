import { useGT } from "gt-react-native";
import { ScrollView, useWindowDimensions, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import type {
  AndroidAgentActivityRow,
  AndroidAgentActivitySnapshot,
} from "../../../widgets/agentActivityAndroidSnapshot";
import {
  resolveWidgetVisualStyle,
  type AndroidWidgetInstanceConfig,
  type ResolvedWidgetColors,
} from "../../../widgets/androidWidgetConfig";
import {
  computeWidgetLayoutMetrics,
  estimateWidgetGridCells,
  formatUsagePercentValue,
  isRelativeResetDuration,
  selectAgentWidgetRows,
  selectUsageWidgetProviders,
  WIDGET_PREVIEW_SIZE_PRESETS,
  type UsageWidgetProviderEntry,
  type WidgetLayoutMetrics,
} from "../../../widgets/androidWidgetLayout";
import type { SubscriptionUsageSnapshot } from "../../../widgets/subscriptionUsageSnapshot";

function buildSampleUsageProviders(
  gt: ReturnType<typeof useGT>,
): ReadonlyArray<UsageWidgetProviderEntry> {
  const sessionLabel = gt("Session");
  const weeklyLabel = gt("Weekly");
  return [
    {
      driver: "claudeAgent",
      name: "Claude",
      colors: { light: "#d97757", dark: "#d97757" },
      detail: "",
      expiresAt: 0,
      totalWindows: 2,
      windows: [
        { kind: "session", label: sessionLabel, remaining: 74, reset: "2h 15m" },
        { kind: "weekly", label: weeklyLabel, remaining: 58, reset: "3d 4h" },
      ],
    },
    {
      driver: "antigravity",
      name: "Antigravity",
      colors: { light: "#8c7bd1", dark: "#8c7bd1" },
      detail: "",
      expiresAt: 0,
      totalWindows: 2,
      windows: [
        { kind: "session", label: sessionLabel, remaining: 88, reset: "4h 10m" },
        { kind: "weekly", label: weeklyLabel, remaining: 64, reset: "5d" },
      ],
    },
  ];
}

function buildSampleAgentRows(
  gt: ReturnType<typeof useGT>,
): ReadonlyArray<AndroidAgentActivityRow> {
  const hostLabel = gt("Workstation");
  return [
    {
      id: "sample-0",
      environmentId: "sample-env",
      environmentLabel: hostLabel,
      threadId: "t-1",
      projectKey: "sample-env:GlassCode",
      projectTitle: "GlassCode",
      threadTitle: gt("Approve release workflow"),
      phase: "waiting_for_approval",
      status: gt("Needs approval"),
      model: "claude-4",
      provider: "claudeAgent",
      updatedAtMs: Date.now() - 60_000,
      relativeTime: "1m ago",
      deepLink: "",
    },
    {
      id: "sample-1",
      environmentId: "sample-env",
      environmentLabel: hostLabel,
      threadId: "t-2",
      projectKey: "sample-env:GlassCode",
      projectTitle: "GlassCode",
      threadTitle: gt("Android Glance widgets"),
      phase: "running",
      status: gt("Working"),
      model: "gemini-4-neon",
      provider: "antigravity",
      updatedAtMs: Date.now() - 180_000,
      relativeTime: "3m ago",
      deepLink: "",
    },
    {
      id: "sample-2",
      environmentId: "sample-env",
      environmentLabel: hostLabel,
      threadId: "t-3",
      projectKey: "sample-env:Web",
      projectTitle: "glasscode-web",
      threadTitle: gt("Fix responsive layout test"),
      phase: "completed",
      status: gt("Done"),
      model: "gemini-4-neon",
      provider: "antigravity",
      updatedAtMs: Date.now() - 900_000,
      relativeTime: "15m ago",
      deepLink: "",
    },
  ];
}

function shortProviderLabel(name: string): string {
  if (name.toLowerCase() === "antigravity") return "AntiG";
  return name.length > 10 ? `${name.slice(0, 9)}…` : name;
}

function phaseDotColor(phase: AndroidAgentActivityRow["phase"], isDark: boolean): string {
  switch (phase) {
    case "waiting_for_approval":
    case "waiting_for_input":
    case "stale":
      return isDark ? "#FBBF24" : "#D97706";
    case "failed":
      return isDark ? "#F87171" : "#DC2626";
    case "completed":
      return isDark ? "#34D399" : "#059669";
    default:
      return isDark ? "#60A5FA" : "#2563EB";
  }
}

function PreviewRing(props: {
  readonly size: number;
  readonly percent: number;
  readonly color: string;
  readonly trackColor: string;
  readonly label: string;
  readonly textColor: string;
  readonly fontSize: number;
}) {
  const strokeWidth = Math.max(3, Math.round(props.size * 0.14));
  const radius = (props.size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, props.percent));
  const dashOffset = circumference * (1 - clamped / 100);
  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Svg width={props.size} height={props.size}>
        <Circle
          cx={props.size / 2}
          cy={props.size / 2}
          r={radius}
          stroke={props.trackColor}
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={props.size / 2}
          cy={props.size / 2}
          r={radius}
          stroke={props.color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={dashOffset}
          rotation={-90}
          origin={`${props.size / 2}, ${props.size / 2}`}
          fill="none"
        />
      </Svg>
      <Text
        style={{
          position: "absolute",
          color: props.textColor,
          fontSize: props.fontSize,
          fontWeight: "700",
        }}
        numberOfLines={1}
      >
        {props.label}
      </Text>
    </View>
  );
}

function resolveUsageColor(
  provider: UsageWidgetProviderEntry,
  remaining: number,
  config: AndroidWidgetInstanceConfig,
  visual: ResolvedWidgetColors,
): string {
  if (remaining <= 15) return visual.isDark ? "#FF8A84" : "#DC2626";
  if (config.look.accentColorMode === "custom") return visual.accent;
  const brand = visual.isDark ? provider.colors?.dark : provider.colors?.light;
  return brand ?? visual.accent;
}

function UsagePreviewBody(props: {
  readonly config: AndroidWidgetInstanceConfig;
  readonly visual: ResolvedWidgetColors;
  readonly metrics: WidgetLayoutMetrics;
  readonly widthDp: number;
  readonly heightDp: number;
  readonly providers: ReadonlyArray<UsageWidgetProviderEntry>;
  readonly usageTitle: string;
  readonly updatedLabel: string;
  readonly valueSuffix: string;
  readonly complementSuffix: string;
  readonly formatResetLabel: (duration: string) => string;
  readonly noLimitsLabel: string;
}) {
  const { config, visual, metrics } = props;
  const fontScale = config.look.fontScale;
  const compact = config.look.density === "compact";
  const filtered = selectUsageWidgetProviders(props.providers, config.usage).filter(
    (p) => p.windows.length > 0,
  );
  const visible = filtered.slice(0, metrics.maxUsageProviders);

  if (visible.length === 0) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <View
          style={{
            borderRadius: 14,
            backgroundColor: visual.trackRgba,
            paddingHorizontal: 14,
            paddingVertical: 10,
            alignItems: "center",
            gap: 4,
          }}
        >
          <Text
            style={{
              color: visual.foreground,
              fontSize: 12.5 * fontScale,
              fontWeight: "700",
              textAlign: "center",
            }}
            numberOfLines={1}
          >
            {props.noLimitsLabel}
          </Text>
          <Text
            style={{ color: visual.secondary, fontSize: 10.5 * fontScale, textAlign: "center" }}
            numberOfLines={1}
          >
            {props.updatedLabel}
          </Text>
        </View>
      </View>
    );
  }

  if (metrics.bucket === "micro") {
    const provider = visible[0]!;
    const win = provider.windows[0];
    const remaining = win?.remaining ?? 0;
    const val = formatUsagePercentValue(remaining, config.usage.valueMode);
    const barColor = resolveUsageColor(provider, remaining, config, visual);
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 3 }}>
        {config.usage.displayStyle === "numbers" ? (
          <Text style={{ color: barColor, fontSize: 22 * fontScale, fontWeight: "700" }}>
            {`${val}%`}
          </Text>
        ) : (
          <PreviewRing
            size={44}
            percent={val}
            color={barColor}
            trackColor={visual.trackRgba}
            label={`${val}`}
            textColor={visual.foreground}
            fontSize={11.5 * fontScale}
          />
        )}
        <Text
          style={{ color: visual.secondary, fontSize: 10 * fontScale, fontWeight: "600" }}
          numberOfLines={1}
        >
          {shortProviderLabel(provider.name)}
        </Text>
      </View>
    );
  }

  if (metrics.bucket === "stripCompact" || metrics.bucket === "stripWide") {
    return (
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
        {visible.map((provider) => {
          const win = provider.windows[0];
          const remaining = win?.remaining ?? 0;
          const val = formatUsagePercentValue(remaining, config.usage.valueMode);
          const barColor = resolveUsageColor(provider, remaining, config, visual);
          return (
            <View key={provider.name} style={{ flex: 1, gap: 4 }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text
                  style={{
                    color: visual.foreground,
                    fontSize: 11.5 * fontScale,
                    fontWeight: "700",
                    flexShrink: 1,
                  }}
                  numberOfLines={1}
                >
                  {shortProviderLabel(provider.name)}
                </Text>
                <Text style={{ color: barColor, fontSize: 11.5 * fontScale, fontWeight: "700" }}>
                  {`${val}%`}
                </Text>
              </View>
              {config.usage.displayStyle !== "numbers" ? (
                <View
                  style={{
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: visual.trackRgba,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      width: `${val}%`,
                      height: "100%",
                      borderRadius: 4,
                      backgroundColor: barColor,
                    }}
                  />
                </View>
              ) : null}
              {metrics.bucket === "stripWide" && config.usage.showResetTime && win?.reset ? (
                <Text
                  style={{ color: visual.secondary, fontSize: 9.5 * fontScale }}
                  numberOfLines={1}
                >
                  {`${win.label} · ${win.reset}`}
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>
    );
  }

  const useTwoCols =
    metrics.twoColumnUsage && visible.length >= 2 && config.usage.displayStyle !== "compact";
  const bodyHeight = Math.max(
    56,
    props.heightDp -
      metrics.paddingDp * 2 -
      (metrics.showHeaderAllowed ? 28 : 0) -
      (metrics.showFooterAllowed ? 20 : 0),
  );
  const providerRowCount = useTwoCols ? Math.ceil(visible.length / 2) : visible.length;
  const maxRenderedWins = Math.max(
    1,
    ...visible.map((p) => p.windows.slice(0, metrics.maxWindowsPerProvider).length),
  );
  const perWindowHeight = (bodyHeight / Math.max(1, providerRowCount) - 22) / maxRenderedWins;
  const spacious = perWindowHeight >= 54;
  const balanced = !spacious && perWindowHeight >= 36;
  const barHeight = spacious ? (perWindowHeight >= 76 ? 13 : 11) : balanced ? 8 : 6;
  const ringSize = spacious ? (perWindowHeight >= 80 ? 64 : 52) : balanced ? 42 : 34;

  return (
    <View style={{ flex: 1, justifyContent: "space-between" }}>
      {metrics.showHeaderAllowed ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: compact ? 4 : 6,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <SymbolView name="terminal" size={14} tintColor={visual.foreground} />
            <Text
              style={{
                color: visual.foreground,
                fontSize: (compact ? 12 : 13.5) * fontScale,
                fontWeight: "700",
              }}
              numberOfLines={1}
            >
              {props.usageTitle}
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: 6,
              paddingVertical: 3,
              borderRadius: 9,
              backgroundColor: visual.trackRgba,
            }}
          >
            <SymbolView name="arrow.clockwise" size={11} tintColor={visual.secondary} />
          </View>
        </View>
      ) : null}

      <View
        style={{
          flex: 1,
          overflow: "hidden",
          flexDirection: useTwoCols ? "row" : "column",
          flexWrap: useTwoCols ? "wrap" : "nowrap",
          justifyContent: useTwoCols ? "space-between" : "space-between",
          gap: compact ? 6 : 8,
        }}
      >
        {visible.map((provider) => {
          const wins = provider.windows.slice(0, metrics.maxWindowsPerProvider);
          return (
            <View
              key={provider.name}
              style={{
                width: useTwoCols ? "48%" : "100%",
                flex: useTwoCols ? undefined : 1,
                justifyContent: "space-between",
                gap: compact ? 4 : spacious ? 8 : 5,
              }}
            >
              {config.usage.displayStyle === "compact" ? (
                (() => {
                  const first = wins[0];
                  if (!first) return null;
                  const val = formatUsagePercentValue(first.remaining, config.usage.valueMode);
                  const color = resolveUsageColor(provider, first.remaining, config, visual);
                  return (
                    <View
                      style={{
                        flex: 1,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 7,
                        borderRadius: 11,
                        backgroundColor: visual.trackRgba,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                      }}
                    >
                      <View
                        style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: color }}
                      />
                      <Text
                        style={{
                          flex: 1,
                          color: visual.foreground,
                          fontSize: (spacious ? 13 : 11.5) * fontScale,
                          fontWeight: "700",
                        }}
                        numberOfLines={1}
                      >
                        {provider.name}
                      </Text>
                      {config.usage.showResetTime && first.reset ? (
                        <Text style={{ color: visual.secondary, fontSize: 10 * fontScale }}>
                          {first.reset}
                        </Text>
                      ) : null}
                      <Text
                        style={{
                          color,
                          fontSize: (spacious ? 14 : 12) * fontScale,
                          fontWeight: "700",
                        }}
                      >
                        {`${val}%`}
                      </Text>
                    </View>
                  );
                })()
              ) : (
                <>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "baseline",
                      justifyContent: "space-between",
                    }}
                  >
                    <Text
                      style={{
                        color: visual.foreground,
                        fontSize: (spacious ? 14 : compact ? 11 : 12.5) * fontScale,
                        fontWeight: "700",
                      }}
                      numberOfLines={1}
                    >
                      {provider.name}
                    </Text>
                    {spacious && provider.detail ? (
                      <Text
                        style={{ color: visual.secondary, fontSize: 10.5 * fontScale }}
                        numberOfLines={1}
                      >
                        {provider.detail}
                      </Text>
                    ) : null}
                  </View>
                  {config.usage.displayStyle === "rings" ? (
                    <View
                      style={{
                        flex: 1,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      {wins.map((win) => {
                        const val = formatUsagePercentValue(win.remaining, config.usage.valueMode);
                        const color = resolveUsageColor(provider, win.remaining, config, visual);
                        return (
                          <View
                            key={win.label}
                            style={{
                              flex: 1,
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: spacious ? 12 : 0,
                              backgroundColor: spacious ? visual.trackRgba : "transparent",
                              paddingVertical: spacious ? 8 : 0,
                              gap: 4,
                            }}
                          >
                            <PreviewRing
                              size={ringSize}
                              percent={val}
                              color={color}
                              trackColor={visual.trackRgba}
                              label={`${val}%`}
                              textColor={visual.foreground}
                              fontSize={(spacious ? 12.5 : 9.5) * fontScale}
                            />
                            <Text
                              style={{
                                color: visual.secondary,
                                fontSize: (spacious ? 10.5 : 9) * fontScale,
                              }}
                              numberOfLines={1}
                            >
                              {config.usage.showResetTime && win.reset
                                ? `${win.label} · ${win.reset}`
                                : win.label}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  ) : config.usage.displayStyle === "numbers" ? (
                    <View style={{ flex: 1, justifyContent: "space-between", gap: 6 }}>
                      {wins.map((win) => {
                        const val = formatUsagePercentValue(win.remaining, config.usage.valueMode);
                        const color = resolveUsageColor(provider, win.remaining, config, visual);
                        return (
                          <View
                            key={win.label}
                            style={{
                              flex: 1,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 8,
                              borderRadius: balanced || spacious ? 11 : 0,
                              backgroundColor:
                                balanced || spacious ? visual.trackRgba : "transparent",
                              paddingHorizontal: balanced || spacious ? 10 : 0,
                              paddingVertical: balanced || spacious ? 6 : 0,
                            }}
                          >
                            <Text
                              style={{
                                color,
                                fontSize: (spacious ? 22 : balanced ? 17 : 14) * fontScale,
                                fontWeight: "700",
                              }}
                            >
                              {`${val}%`}
                            </Text>
                            <View style={{ flex: 1 }}>
                              <Text
                                style={{
                                  color: visual.foreground,
                                  fontSize: (spacious ? 12 : 10.5) * fontScale,
                                  fontWeight: "600",
                                }}
                                numberOfLines={1}
                              >
                                {`${win.label} · ${props.valueSuffix}`}
                              </Text>
                              {config.usage.showResetTime && win.reset ? (
                                <Text
                                  style={{ color: visual.secondary, fontSize: 10 * fontScale }}
                                  numberOfLines={1}
                                >
                                  {props.formatResetLabel(win.reset)}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View
                      style={{ flex: 1, justifyContent: "space-between", gap: spacious ? 7 : 5 }}
                    >
                      {wins.map((win) => {
                        const val = formatUsagePercentValue(win.remaining, config.usage.valueMode);
                        const complement = 100 - val;
                        const color = resolveUsageColor(provider, win.remaining, config, visual);
                        const showTile = spacious || balanced;
                        return (
                          <View
                            key={win.label}
                            style={{
                              flex: showTile ? 1 : undefined,
                              justifyContent: "center",
                              gap: spacious ? 5 : 3,
                              borderRadius: showTile ? 12 : 0,
                              backgroundColor: showTile ? visual.trackRgba : "transparent",
                              paddingHorizontal: showTile ? 10 : 0,
                              paddingVertical: showTile ? (spacious ? 8 : 5) : 0,
                            }}
                          >
                            <View style={{ flexDirection: "row", alignItems: "baseline" }}>
                              <Text
                                style={{
                                  flex: 1,
                                  color: showTile ? visual.foreground : visual.secondary,
                                  fontSize: (spacious ? 12.5 : balanced ? 11 : 10) * fontScale,
                                  fontWeight: showTile ? "600" : "500",
                                }}
                                numberOfLines={1}
                              >
                                {win.label}
                              </Text>
                              {!spacious && config.usage.showResetTime && win.reset ? (
                                <Text
                                  style={{ color: visual.secondary, fontSize: 9.5 * fontScale }}
                                >
                                  {`${win.reset} · `}
                                </Text>
                              ) : null}
                              <Text
                                style={{
                                  color: visual.foreground,
                                  fontSize: (spacious ? 14.5 : balanced ? 12.5 : 10.5) * fontScale,
                                  fontWeight: "700",
                                }}
                              >
                                {spacious ? `${val}% ${props.valueSuffix}` : `${val}%`}
                              </Text>
                            </View>
                            <View
                              style={{
                                height: barHeight,
                                borderRadius: Math.ceil(barHeight / 2),
                                backgroundColor: showTile
                                  ? visual.isDark
                                    ? "rgba(255,255,255,0.14)"
                                    : "rgba(15,23,42,0.12)"
                                  : visual.trackRgba,
                                overflow: "hidden",
                              }}
                            >
                              <View
                                style={{
                                  width: `${val}%`,
                                  height: "100%",
                                  borderRadius: Math.ceil(barHeight / 2),
                                  backgroundColor: color,
                                }}
                              />
                            </View>
                            {spacious ? (
                              <View style={{ flexDirection: "row", alignItems: "center" }}>
                                <Text
                                  style={{
                                    flex: 1,
                                    color: visual.secondary,
                                    fontSize: 10 * fontScale,
                                  }}
                                  numberOfLines={1}
                                >
                                  {config.usage.showResetTime && win.reset
                                    ? props.formatResetLabel(win.reset)
                                    : `${complement}% ${props.complementSuffix}`}
                                </Text>
                                {config.usage.showResetTime && win.reset ? (
                                  <Text
                                    style={{ color: visual.secondary, fontSize: 10 * fontScale }}
                                    numberOfLines={1}
                                  >
                                    {`${complement}% ${props.complementSuffix}`}
                                  </Text>
                                ) : null}
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  )}
                </>
              )}
            </View>
          );
        })}
      </View>

      {metrics.showFooterAllowed ? (
        <Text
          style={{ color: visual.secondary, fontSize: 9.5 * fontScale, marginTop: 5 }}
          numberOfLines={1}
        >
          {props.updatedLabel}
        </Text>
      ) : null}
    </View>
  );
}

function AgentsPreviewBody(props: {
  readonly config: AndroidWidgetInstanceConfig;
  readonly visual: ResolvedWidgetColors;
  readonly metrics: WidgetLayoutMetrics;
  readonly widthDp: number;
  readonly heightDp: number;
  readonly rows: ReadonlyArray<AndroidAgentActivityRow>;
  readonly agentsTitle: string;
  readonly updatedLabel: string;
  readonly emptyLabel: string;
}) {
  const { config, visual, metrics } = props;
  const fontScale = config.look.fontScale;
  const compact = config.look.density === "compact";
  const selected = selectAgentWidgetRows(props.rows, config.agents);
  const visible = selected.slice(0, metrics.maxAgentRows);
  const bodyHeight = Math.max(
    48,
    props.heightDp -
      metrics.paddingDp * 2 -
      (metrics.showHeaderAllowed ? 28 : 0) -
      (metrics.showFooterAllowed ? 20 : 0),
  );
  const spaciousRows = visible.length > 0 && bodyHeight / visible.length >= 62;

  const rowSubtitle = (row: AndroidAgentActivityRow) => {
    const parts: string[] = [];
    if (row.projectTitle) parts.push(row.projectTitle);
    if (config.agents.showModelProvider) {
      const modelInfo = row.model || row.provider;
      if (modelInfo) parts.push(modelInfo);
    }
    if (config.agents.showElapsedTime && row.relativeTime) {
      parts.push(row.relativeTime);
    }
    return parts.join(" · ");
  };

  if (metrics.bucket === "micro") {
    const top = visible[0];
    const dot = top ? phaseDotColor(top.phase, visual.isDark) : "#34D399";
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
          <Text style={{ color: visual.foreground, fontSize: 21 * fontScale, fontWeight: "700" }}>
            {`${selected.length}`}
          </Text>
        </View>
        <Text style={{ color: visual.secondary, fontSize: 10 * fontScale }} numberOfLines={1}>
          {props.agentsTitle}
        </Text>
      </View>
    );
  }

  if (metrics.bucket === "stripCompact" || metrics.bucket === "stripWide") {
    const top = visible[0];
    return (
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: top ? phaseDotColor(top.phase, visual.isDark) : "#34D399",
          }}
        />
        <View style={{ flex: 1 }}>
          <Text
            style={{ color: visual.foreground, fontSize: 12 * fontScale, fontWeight: "700" }}
            numberOfLines={1}
          >
            {top ? top.threadTitle : props.emptyLabel}
          </Text>
          <Text style={{ color: visual.secondary, fontSize: 10 * fontScale }} numberOfLines={1}>
            {top ? rowSubtitle(top) : props.updatedLabel}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, justifyContent: "space-between" }}>
      {metrics.showHeaderAllowed ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: compact ? 4 : 6,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <SymbolView name="terminal" size={14} tintColor={visual.foreground} />
            <Text
              style={{
                color: visual.foreground,
                fontSize: (compact ? 12 : 13.5) * fontScale,
                fontWeight: "700",
              }}
              numberOfLines={1}
            >
              {props.agentsTitle}
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: 6,
              paddingVertical: 3,
              borderRadius: 9,
              backgroundColor: visual.trackRgba,
            }}
          >
            <SymbolView name="arrow.clockwise" size={11} tintColor={visual.secondary} />
          </View>
        </View>
      ) : null}

      <View
        style={{
          flex: 1,
          overflow: "hidden",
          gap: compact ? 4 : 6,
          justifyContent: visible.length === 0 ? "center" : "flex-start",
          alignItems: visible.length === 0 ? "center" : "stretch",
        }}
      >
        {visible.length === 0 ? (
          <View
            style={{
              borderRadius: 14,
              backgroundColor: visual.trackRgba,
              paddingHorizontal: 14,
              paddingVertical: 11,
              alignItems: "center",
              gap: 4,
              maxWidth: "100%",
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: "#34D399" }} />
              <Text
                style={{
                  color: visual.foreground,
                  fontSize: (props.widthDp >= 240 ? 13.5 : 12) * fontScale,
                  fontWeight: "700",
                  textAlign: "center",
                }}
                numberOfLines={1}
              >
                {props.emptyLabel}
              </Text>
            </View>
            <Text
              style={{ color: visual.secondary, fontSize: 10.5 * fontScale, textAlign: "center" }}
              numberOfLines={2}
            >
              {props.updatedLabel}
            </Text>
          </View>
        ) : (
          visible.map((row) => {
            const dot = phaseDotColor(row.phase, visual.isDark);
            return (
              <View
                key={row.id}
                style={{
                  flex: spaciousRows ? 1 : undefined,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  borderRadius: 11,
                  backgroundColor: visual.trackRgba,
                  paddingHorizontal: compact ? 8 : 10,
                  paddingVertical: spaciousRows ? 9 : compact ? 4 : 5.5,
                }}
              >
                <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: dot }} />
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      color: visual.foreground,
                      fontSize: (spaciousRows ? 13 : compact ? 11 : 12) * fontScale,
                      fontWeight: "700",
                    }}
                    numberOfLines={1}
                  >
                    {row.threadTitle}
                  </Text>
                  <Text
                    style={{
                      color: visual.secondary,
                      fontSize: (spaciousRows ? 10.5 : compact ? 9.5 : 10) * fontScale,
                    }}
                    numberOfLines={1}
                  >
                    {rowSubtitle(row)}
                  </Text>
                </View>
                {metrics.bucket !== "compactSquare" ? (
                  <View
                    style={{
                      borderRadius: 7,
                      paddingHorizontal: 6,
                      paddingVertical: 2.5,
                      backgroundColor: `${dot}26`,
                    }}
                  >
                    <Text style={{ color: dot, fontSize: 9.5 * fontScale, fontWeight: "700" }}>
                      {row.status}
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </View>

      {metrics.showFooterAllowed ? (
        <Text
          style={{ color: visual.secondary, fontSize: 9.5 * fontScale, marginTop: 5 }}
          numberOfLines={1}
        >
          {props.updatedLabel}
        </Text>
      ) : null}
    </View>
  );
}

export function WidgetLivePreview(props: {
  readonly config: AndroidWidgetInstanceConfig;
  readonly actualWidthDp: number;
  readonly actualHeightDp: number;
  readonly previewSizeId: string;
  readonly onSelectPreviewSize: (id: string) => void;
  readonly systemColorScheme: "dark" | "light";
  readonly appAccentHex?: string | null;
  readonly usageSnapshot: SubscriptionUsageSnapshot | null;
  readonly agentsSnapshot: AndroidAgentActivitySnapshot | null;
}) {
  const gt = useGT();
  const windowDimensions = useWindowDimensions();
  const presetMatch = WIDGET_PREVIEW_SIZE_PRESETS.find((item) => item.id === props.previewSizeId);
  const widthDp = presetMatch?.widthDp ?? props.actualWidthDp;
  const heightDp = presetMatch?.heightDp ?? props.actualHeightDp;
  const actualGrid = estimateWidgetGridCells(props.actualWidthDp, props.actualHeightDp, {
    widthDp: windowDimensions.width,
    heightDp: windowDimensions.height,
  });

  const maxPreviewWidth = 312;
  const maxPreviewHeight = 250;
  const scale = Math.min(
    1,
    maxPreviewWidth / Math.max(40, widthDp),
    maxPreviewHeight / Math.max(40, heightDp),
  );
  const renderedWidth = Math.round(widthDp * scale);
  const renderedHeight = Math.round(heightDp * scale);

  const visual = resolveWidgetVisualStyle({
    look: props.config.look,
    systemColorScheme: props.systemColorScheme,
    appAccentHex: props.appAccentHex,
  });
  const metrics = computeWidgetLayoutMetrics({
    widthDp,
    heightDp,
    density: props.config.look.density,
    showHeader: props.config.look.showHeader,
    requestedMaxRows: props.config.agents.maxRows,
    fontScale: props.config.look.fontScale,
  });

  const liveUsageProviders = props.usageSnapshot?.providers ?? [];
  const liveAgentRows = props.agentsSnapshot?.rows ?? [];
  const usingSampleData =
    props.config.kind === "usage" ? liveUsageProviders.length === 0 : liveAgentRows.length === 0;

  return (
    <View className="gap-3">
      <View
        style={{
          borderRadius: 28,
          overflow: "hidden",
          minHeight: Math.max(150, renderedHeight + 44),
          backgroundColor: "#0B1224",
          borderWidth: 1,
          borderColor: "rgba(255, 255, 255, 0.12)",
          alignItems: "center",
          justifyContent: "center",
          paddingVertical: 20,
          paddingHorizontal: 14,
        }}
      >
        {/* Simulated Galaxy One UI wallpaper glow so opacity & glass borders read clearly. */}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: -40,
            left: -24,
            width: 190,
            height: 190,
            borderRadius: 95,
            backgroundColor: "rgba(96, 165, 250, 0.32)",
          }}
        />
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: -48,
            right: -18,
            width: 210,
            height: 210,
            borderRadius: 105,
            backgroundColor: "rgba(167, 139, 250, 0.28)",
          }}
        />
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 32,
            right: 48,
            width: 96,
            height: 96,
            borderRadius: 48,
            backgroundColor: "rgba(52, 211, 153, 0.20)",
          }}
        />

        {/* Lay out at true dp dimensions and uniformly scale into the preview stage so typography,
            row counts, and footer clearance match the real Android Glance widget 1:1 with zero overlap. */}
        <View
          style={{
            width: renderedWidth,
            height: renderedHeight,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View
            style={{
              width: Math.max(40, widthDp),
              height: Math.max(40, heightDp),
              transform: [{ scale }],
              borderRadius: visual.cornerRadiusDp,
              backgroundColor: visual.backgroundRgba,
              borderWidth: props.config.look.showBorder ? 1.25 : 0,
              borderColor: visual.borderRgba,
              padding: metrics.paddingDp,
              overflow: "hidden",
            }}
          >
            {props.config.kind === "usage" ? (
              <UsagePreviewBody
                config={props.config}
                visual={visual}
                metrics={metrics}
                widthDp={Math.max(40, widthDp)}
                heightDp={Math.max(40, heightDp)}
                providers={
                  liveUsageProviders.length > 0 ? liveUsageProviders : buildSampleUsageProviders(gt)
                }
                usageTitle={props.usageSnapshot?.text?.usageTitle ?? gt("Usage")}
                updatedLabel={gt("Updated just now")}
                valueSuffix={props.config.usage.valueMode === "used" ? gt("used") : gt("left")}
                complementSuffix={props.config.usage.valueMode === "used" ? gt("left") : gt("used")}
                formatResetLabel={(duration) =>
                  isRelativeResetDuration(duration)
                    ? gt("resets in {duration}", { duration })
                    : duration
                }
                noLimitsLabel={gt("No matching limits")}
              />
            ) : (
              <AgentsPreviewBody
                config={props.config}
                visual={visual}
                metrics={metrics}
                widthDp={Math.max(40, widthDp)}
                heightDp={Math.max(40, heightDp)}
                rows={liveAgentRows.length > 0 ? liveAgentRows : buildSampleAgentRows(gt)}
                agentsTitle={props.agentsSnapshot?.text.title ?? gt("Agents")}
                updatedLabel={gt("Updated just now")}
                emptyLabel={props.agentsSnapshot?.text.noActiveAgents ?? gt("No matching agents")}
              />
            )}
          </View>
        </View>

        <View
          style={{
            position: "absolute",
            bottom: 8,
            right: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          {usingSampleData ? (
            <Text style={{ color: "rgba(226, 232, 240, 0.72)", fontSize: 10 }}>
              {gt("Sample data")}
            </Text>
          ) : null}
          <Text style={{ color: "rgba(226, 232, 240, 0.72)", fontSize: 10 }}>
            {gt("{width}×{height} dp", {
              width: Math.round(widthDp),
              height: Math.round(heightDp),
            })}
          </Text>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 2 }}
      >
        <Chip
          size="small"
          label={gt("Actual ({size})", { size: actualGrid.label })}
          selected={props.previewSizeId === "actual"}
          onPress={() => props.onSelectPreviewSize("actual")}
        />
        {WIDGET_PREVIEW_SIZE_PRESETS.map((preset) => (
          <Chip
            key={preset.id}
            size="small"
            label={preset.label}
            selected={props.previewSizeId === preset.id}
            onPress={() => props.onSelectPreviewSize(preset.id)}
          />
        ))}
      </ScrollView>
    </View>
  );
}
