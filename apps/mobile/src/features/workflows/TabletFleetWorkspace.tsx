import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { cn } from "../../lib/cn";
import {
  buildSpatialFleetGraph,
  buildTriageBoardColumns,
  type FleetThreadInput,
  type TriageColumnId,
} from "./tabletFleetModel";

const NODE_WIDTH = 220;
const NODE_HEIGHT = 86;

function QuotaMiniRing(props: { readonly percent: number }) {
  const clamped = Math.max(0, Math.min(100, props.percent));
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const stroke = clamped <= 20 ? "#F59E0B" : "#34D399";
  return (
    <View className="size-6 items-center justify-center">
      <Svg width={22} height={22} viewBox="0 0 22 22">
        <Circle
          cx={11}
          cy={11}
          r={radius}
          stroke="rgba(255, 255, 255, 0.16)"
          strokeWidth={2.2}
          fill="none"
        />
        <Circle
          cx={11}
          cy={11}
          r={radius}
          stroke={stroke}
          strokeWidth={2.2}
          strokeDasharray={`${circumference}`}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          rotation={-90}
          origin="11, 11"
          fill="none"
        />
      </Svg>
    </View>
  );
}

function columnAccent(id: TriageColumnId): string {
  switch (id) {
    case "needs-you":
      return "#F59E0B";
    case "working":
      return "#60A5FA";
    case "review":
      return "#A78BFA";
    case "settled":
    default:
      return "#94A3B8";
  }
}

export function TabletTriageBoard(props: {
  readonly threads: ReadonlyArray<FleetThreadInput>;
  readonly wide: boolean;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
}) {
  const gt = useGT();
  const columns = useMemo(() => buildTriageBoardColumns(props.threads), [props.threads]);

  const columnTitle = (id: TriageColumnId): string => {
    switch (id) {
      case "needs-you":
        return gt`Needs you`;
      case "working":
        return gt`Working`;
      case "review":
        return gt`Review`;
      case "settled":
      default:
        return gt`Settled`;
    }
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="gap-3 px-4 py-3"
    >
      {columns.map((column) => {
        const accent = columnAccent(column.id);
        return (
          <View
            key={column.id}
            style={{
              width: props.wide ? 268 : 244,
              borderRadius: 20,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: "rgba(255, 255, 255, 0.12)",
              backgroundColor: "rgba(255, 255, 255, 0.035)",
              padding: 12,
              gap: 10,
            }}
          >
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-row items-center gap-2">
                <View className="size-2 rounded-full" style={{ backgroundColor: accent }} />
                <Text className="text-sm font-t3-semibold text-foreground">
                  {columnTitle(column.id)}
                </Text>
              </View>
              <View className="rounded-full bg-subtle px-2 py-0.5">
                <Text className="text-xs font-t3-semibold tabular-nums text-foreground-muted">
                  {column.items.length}
                </Text>
              </View>
            </View>

            {column.items.length === 0 ? (
              <View className="items-center justify-center rounded-xl border border-dashed border-border-subtle py-6">
                <Text className="text-xs text-foreground-muted">{gt`Empty lane`}</Text>
              </View>
            ) : (
              <View className="gap-2">
                {column.items.slice(0, 12).map((thread) => (
                  <Pressable
                    key={`${thread.environmentId}:${thread.threadId}`}
                    accessibilityRole="button"
                    onPress={() => props.onOpenThread(thread.environmentId, thread.threadId)}
                    className="rounded-2xl border border-border-subtle bg-card/85 p-3 active:opacity-75"
                  >
                    <View className="flex-row items-start justify-between gap-2">
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text numberOfLines={2} className="text-sm font-t3-medium text-foreground">
                          {thread.title}
                        </Text>
                        {thread.projectTitle ? (
                          <Text numberOfLines={1} className="text-[11px] text-foreground-muted">
                            {thread.projectTitle}
                          </Text>
                        ) : null}
                      </View>
                      {thread.quotaRemainingPercent != null ? (
                        <QuotaMiniRing percent={thread.quotaRemainingPercent} />
                      ) : null}
                    </View>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

export function TabletFleetCanvas(props: {
  readonly threads: ReadonlyArray<FleetThreadInput>;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
}) {
  const gt = useGT();
  const [zoom, setZoom] = useState<0.8 | 1 | 1.2>(1);
  const graph = useMemo(() => buildSpatialFleetGraph(props.threads), [props.threads]);
  const nodeByKey = useMemo(
    () => new Map(graph.nodes.map((node) => [node.key, node] as const)),
    [graph.nodes],
  );

  const scaledWidth = Math.round(graph.canvasWidth * zoom);
  const scaledHeight = Math.round(graph.canvasHeight * zoom);

  return (
    <View className="gap-3 px-4 py-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-xs font-t3-medium text-foreground-muted">
          {gt`${{ count: graph.nodes.length }} threads · ${{ edges: graph.edges.length }} links`}
        </Text>
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="wallpaper"
          cornerRadius={999}
          blurRadius={16}
          refraction={0.14}
          className="flex-row items-center gap-1 p-1"
        >
          {([0.8, 1, 1.2] as const).map((level) => (
            <Pressable
              key={level}
              accessibilityRole="button"
              onPress={() => setZoom(level)}
              className={cn(
                "rounded-full px-2.5 py-1 active:opacity-75",
                zoom === level && "bg-primary/20",
              )}
            >
              <Text
                className={cn(
                  "text-[11px] font-t3-semibold tabular-nums",
                  zoom === level ? "text-primary" : "text-foreground-muted",
                )}
              >
                {`${Math.round(level * 100)}%`}
              </Text>
            </Pressable>
          ))}
        </GlassSurface>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{
          borderRadius: 22,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: "rgba(255, 255, 255, 0.14)",
          backgroundColor: "rgba(8, 12, 22, 0.52)",
          maxHeight: 540,
        }}
      >
        <ScrollView showsVerticalScrollIndicator={false}>
          <View style={{ width: scaledWidth, height: scaledHeight, position: "relative" }}>
            <Svg
              pointerEvents="none"
              width={scaledWidth}
              height={scaledHeight}
              style={StyleSheet.absoluteFill}
            >
              {graph.edges.map((edge) => {
                const from = nodeByKey.get(edge.fromKey);
                const to = nodeByKey.get(edge.toKey);
                if (!from || !to) return null;
                const x1 = (from.x + NODE_WIDTH) * zoom;
                const y1 = (from.y + NODE_HEIGHT / 2) * zoom;
                const x2 = to.x * zoom;
                const y2 = (to.y + NODE_HEIGHT / 2) * zoom;
                const midX = (x1 + x2) / 2;
                return (
                  <Path
                    key={edge.id}
                    d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                    stroke="rgba(110, 155, 255, 0.58)"
                    strokeWidth={2}
                    fill="none"
                  />
                );
              })}
            </Svg>

            {graph.nodes.map((node) => {
              const accent = columnAccent(node.column);
              return (
                <Pressable
                  key={node.key}
                  accessibilityRole="button"
                  onPress={() =>
                    props.onOpenThread(node.thread.environmentId, node.thread.threadId)
                  }
                  style={{
                    position: "absolute",
                    left: node.x * zoom,
                    top: node.y * zoom,
                    width: NODE_WIDTH * zoom,
                    minHeight: NODE_HEIGHT * zoom,
                    borderRadius: 16,
                    borderWidth: 1,
                    borderColor: `${accent}66`,
                    backgroundColor: "rgba(22, 27, 40, 0.92)",
                    padding: 10,
                    justifyContent: "space-between",
                  }}
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-1.5">
                      <View className="size-2 rounded-full" style={{ backgroundColor: accent }} />
                      <Text
                        numberOfLines={1}
                        className="text-[11px] font-t3-medium text-foreground-muted"
                      >
                        {node.thread.projectTitle ?? gt`Thread`}
                      </Text>
                    </View>
                    {node.thread.quotaRemainingPercent != null ? (
                      <QuotaMiniRing percent={node.thread.quotaRemainingPercent} />
                    ) : (
                      <SymbolView
                        name="arrow.up.right"
                        size={11}
                        tintColorClassName="accent-foreground-muted"
                      />
                    )}
                  </View>
                  <Text numberOfLines={2} className="text-xs font-t3-semibold text-foreground">
                    {node.thread.title}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </ScrollView>
    </View>
  );
}
