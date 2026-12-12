import {
  Box,
  Button,
  Column,
  getMaterialColors,
  Image,
  Row,
  Spacer,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  size,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { AgentActivityPhase } from "./AgentActivity";
import type {
  AndroidAgentActivityRow,
  AndroidAgentActivitySnapshot,
} from "./agentActivityAndroidSnapshot";

export function AgentActivityWidget(
  publishedProps: Partial<AndroidAgentActivitySnapshot> | undefined,
  environment: WidgetEnvironment,
) {
  "widget";
  // The widget runtime evaluates this function without the app's module scope.
  const props = publishedProps ?? {};
  const now = Date.now();
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : environment.colorScheme === "dark"
        ? "dark"
        : "light";
  const isDark = appearance === "dark";
  const palette = props.theme?.[appearance];
  const material = getMaterialColors({ scheme: appearance });
  const colors = palette
    ? {
        surface: palette.background,
        onSurface: palette.foreground,
        muted: palette.secondary,
        track: palette.track,
        error: palette.danger,
      }
    : {
        surface: material.surface,
        onSurface: material.onSurface,
        muted: material.onSurfaceVariant,
        track: material.surfaceVariant,
        error: material.error,
      };

  const text = props.text ?? {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    title: "Agents",
    updated: "Updated {time}",
    outOfDate: "Out of date",
    noActiveAgents: "No active agents",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    emptyHint: "Tap to open GlassCode",
    moreCount: {} as Record<string, string>,
  };

  const stale = (props.staleAt ?? 0) > 0 && now >= (props.staleAt ?? 0);
  const rawRows: ReadonlyArray<AndroidAgentActivityRow> = props.rows ?? [];
  const rows: ReadonlyArray<AndroidAgentActivityRow> = stale
    ? rawRows.map((row) =>
        row.phase === "completed" || row.phase === "failed"
          ? row
          : { ...row, phase: "stale", status: text.outOfDate },
      )
    : rawRows;

  const counts = props.counts ?? { needsYou: 0, working: 0, done: 0, failed: 0 };
  const chips = props.chips ?? {};
  const totalRows = props.totalRows ?? rows.length;

  const widgetWidth = environment.width ?? 320;
  const widgetHeight = environment.height ?? 180;
  const isSmall = widgetWidth < 220 || widgetHeight < 150;
  const isLarge = widgetHeight >= 230;
  const pad = isSmall ? 10 : 12;
  const headerHeight = isSmall ? 24 : 26;
  const footerHeight = 14;
  const bodyHeight = Math.max(40, widgetHeight - pad * 2 - headerHeight - footerHeight - 6);
  const rowUnitHeight = isSmall ? 30 : 32;
  const sizeCap = isSmall ? 2 : isLarge ? 7 : 3;
  // Glance columns hold at most 10 children; keep list rows + overflow note <= 8.
  const fitCapacity = Math.max(1, Math.min(sizeCap, Math.floor(bodyHeight / rowUnitHeight)));
  const needsOverflow = totalRows > fitCapacity;
  const overflowHeight = needsOverflow ? 14 : 0;
  const maxVisibleRows = Math.max(
    1,
    Math.min(
      sizeCap,
      Math.floor((bodyHeight - overflowHeight) / rowUnitHeight),
      needsOverflow ? fitCapacity : sizeCap,
    ),
  );
  const shown = rows.slice(0, maxVisibleRows);
  const hiddenCount = Math.max(0, totalRows - shown.length);
  const rowHeight = Math.min(
    isSmall ? 38 : 42,
    Math.floor((bodyHeight - (hiddenCount > 0 ? 14 : 0)) / Math.max(1, shown.length)),
  );

  const tone = {
    amberFg: isDark ? "#fbbf24" : "#b45309",
    amberBg: isDark ? "#451a03" : "#fef3c7",
    amberDot: isDark ? "#fbbf24" : "#d97706",
    blueFg: isDark ? "#60a5fa" : "#1d4ed8",
    blueBg: isDark ? "#172554" : "#dbeafe",
    blueDot: isDark ? "#60a5fa" : "#2563eb",
    redFg: isDark ? "#f87171" : "#b91c1c",
    redBg: isDark ? "#450a0a" : "#fee2e2",
    redDot: isDark ? "#f87171" : "#dc2626",
    greenFg: isDark ? "#34d399" : "#047857",
    greenBg: isDark ? "#064e3b" : "#d1fae5",
    greenDot: isDark ? "#34d399" : "#059669",
  };

  const phaseDotColor = (phase: AgentActivityPhase): string => {
    switch (phase) {
      case "waiting_for_approval":
      case "waiting_for_input":
        return tone.amberDot;
      case "failed":
        return tone.redDot;
      case "completed":
        return tone.greenDot;
      case "stale":
        return colors.muted;
      case "starting":
      case "running":
      default:
        return tone.blueDot;
    }
  };

  const compactChips = widgetWidth < 250;
  const maxChips = widgetWidth < 200 ? 2 : widgetWidth < 310 ? 2 : 3;
  const headerChips: Array<{ key: string; label: string; fg: string; bg: string }> = [];
  if (stale && (counts.needsYou > 0 || counts.working > 0)) {
    headerChips.push({
      key: "stale",
      label: text.outOfDate,
      fg: colors.muted,
      bg: colors.track,
    });
  } else {
    if (counts.needsYou > 0) {
      headerChips.push({
        key: "needs-you",
        label: compactChips ? `${counts.needsYou}` : (chips.needsYou ?? `${counts.needsYou}`),
        fg: tone.amberFg,
        bg: tone.amberBg,
      });
    }
    if (counts.working > 0) {
      headerChips.push({
        key: "working",
        label: compactChips ? `${counts.working}` : (chips.working ?? `${counts.working}`),
        fg: tone.blueFg,
        bg: tone.blueBg,
      });
    }
  }
  if (counts.failed > 0) {
    headerChips.push({
      key: "failed",
      label: compactChips ? `${counts.failed}` : (chips.failed ?? `${counts.failed}`),
      fg: tone.redFg,
      bg: tone.redBg,
    });
  }
  if (counts.done > 0) {
    headerChips.push({
      key: "done",
      label: compactChips ? `${counts.done}` : (chips.done ?? `${counts.done}`),
      fg: tone.greenFg,
      bg: tone.greenBg,
    });
  }
  const visibleChips = headerChips.slice(0, maxChips);

  const footerText = props.publishedAt
    ? text.updated.replace(
        "{time}",
        new Date(props.publishedAt).toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
        }),
      )
    : text.emptyHint;

  const renderRow = (row: AndroidAgentActivityRow) => {
    const metaParts =
      widgetWidth < 190
        ? [row.status, row.relativeTime]
        : [row.projectTitle, row.status, row.relativeTime];
    const meta = metaParts.filter((part) => part.length > 0).join(" · ");
    return (
      <Box key={row.id} modifiers={[fillMaxWidth(), height(rowHeight)]}>
        <Button
          colors={{ containerColor: colors.surface }}
          modifiers={[fillMaxWidth(), height(rowHeight)]}
          onClick={() => {}}
        >
          <Row
            verticalAlignment="center"
            modifiers={[fillMaxWidth(), height(rowHeight), padding(2, 2, 2, 2)]}
          >
            <Box modifiers={[size(8, 8), background(phaseDotColor(row.phase)), cornerRadius(4)]} />
            <Spacer modifiers={[width(8)]} />
            <Column modifiers={[fillMaxWidth()]}>
              <Text
                color={colors.onSurface}
                maxLines={1}
                style={{ fontSize: isSmall ? 12 : 13, fontWeight: "bold" }}
              >
                {row.threadTitle}
              </Text>
              <Text color={colors.muted} maxLines={1} style={{ fontSize: 10 }}>
                {meta}
              </Text>
            </Column>
          </Row>
        </Button>
      </Box>
    );
  };

  return (
    <Column modifiers={[fillMaxSize(), background(colors.surface), paddingAll(pad)]}>
      <Box key="open-app" modifiers={[fillMaxWidth(), height(headerHeight)]}>
        <Button
          colors={{ containerColor: colors.surface }}
          modifiers={[fillMaxWidth(), height(headerHeight)]}
          onClick={() => {}}
        >
          <Row verticalAlignment="center" modifiers={[fillMaxWidth(), height(headerHeight)]}>
            <Image
              source={{ uri: "agent_activity_mark" }}
              tint={colors.onSurface}
              contentScale="fit"
              modifiers={[size(14, 14)]}
            />
            <Spacer modifiers={[width(6)]} />
            <Text
              color={colors.onSurface}
              maxLines={1}
              style={{ fontSize: isSmall ? 12 : 13, fontWeight: "bold" }}
            >
              {text.title}
            </Text>
            <Spacer modifiers={[width(6)]} />
            {visibleChips.length > 0 ? (
              <Row
                verticalAlignment="center"
                horizontalArrangement="end"
                modifiers={[fillMaxWidth()]}
              >
                {visibleChips.flatMap((chip, index) => [
                  index > 0 ? <Spacer key={`gap-${chip.key}`} modifiers={[width(4)]} /> : null,
                  <Box
                    key={chip.key}
                    modifiers={[
                      background(chip.bg),
                      cornerRadius(8),
                      padding(compactChips ? 5 : 6, 2, compactChips ? 5 : 6, 2),
                    ]}
                  >
                    <Text color={chip.fg} maxLines={1} style={{ fontSize: 10, fontWeight: "bold" }}>
                      {chip.label}
                    </Text>
                  </Box>,
                ])}
              </Row>
            ) : null}
          </Row>
        </Button>
      </Box>

      <Column modifiers={[fillMaxWidth(), height(bodyHeight), padding(0, 4, 0, 2)]}>
        {shown.length > 0 ? (
          shown.map(renderRow)
        ) : (
          <Box key="open-app" modifiers={[fillMaxSize()]}>
            <Button
              colors={{ containerColor: colors.surface }}
              modifiers={[fillMaxSize()]}
              onClick={() => {}}
            >
              <Column
                verticalArrangement="center"
                horizontalAlignment="center"
                modifiers={[fillMaxSize()]}
              >
                <Text
                  color={colors.onSurface}
                  maxLines={1}
                  style={{ fontSize: isSmall ? 12 : 13, fontWeight: "bold" }}
                >
                  {text.noActiveAgents}
                </Text>
                <Spacer modifiers={[height(2)]} />
                <Text color={colors.muted} maxLines={1} style={{ fontSize: 11 }}>
                  {text.emptyHint}
                </Text>
              </Column>
            </Button>
          </Box>
        )}
        {hiddenCount > 0 ? (
          <Text
            color={colors.muted}
            maxLines={1}
            style={{ fontSize: 10 }}
            modifiers={[padding(16, 1, 0, 0)]}
          >
            {/* oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text */}
            {text.moreCount[String(hiddenCount)] ?? `+${hiddenCount} more`}
          </Text>
        ) : null}
      </Column>

      <Row verticalAlignment="center" modifiers={[fillMaxWidth(), height(footerHeight)]}>
        <Text color={colors.muted} maxLines={1} style={{ fontSize: 10 }}>
          {footerText}
        </Text>
      </Row>
    </Column>
  );
}

export default createWidget<Partial<AndroidAgentActivitySnapshot>>(
  "AgentActivity",
  AgentActivityWidget,
);
