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

import type {
  SubscriptionUsageSnapshot as SubscriptionUsageProps,
  WidgetLimitAccount,
} from "./subscriptionUsageSnapshot";

export function SubscriptionUsage(
  publishedProps: SubscriptionUsageProps,
  environment: WidgetEnvironment,
) {
  "widget";
  // The widget runtime evaluates this function without the app's module scope.
  // Before the app publishes its first snapshot, expo-widgets passes `undefined`.
  const props = (publishedProps ?? {}) as Partial<SubscriptionUsageProps>;
  const now = Date.now();
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : environment.colorScheme === "dark"
        ? "dark"
        : "light";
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
  // English until the app publishes its first snapshot in the UI language.
  const text = props.text ?? {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    usageTitle: "Usage",
    updated: "Updated {time}",
    resetsIn: "resets in {duration}",
    resetsAt: "resets {time}",
    refresh: "Open GlassCode to refresh",
    left: "left",
    asOf: "As of {time}",
    tapToConnect: "Tap to connect in GlassCode",
    moreInApp: {} as Record<string, string>,
  };
  const providers = props.providers ?? [
    {
      name: "Codex",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
      detail: "Open GlassCode to connect",
      windows: [],
      expiresAt: 0,
      totalWindows: 0,
    },
    {
      name: "Claude",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
      detail: "Open GlassCode to connect",
      windows: [],
      expiresAt: 0,
      totalWindows: 0,
    },
  ];

  const widgetWidth = environment.width ?? 320;
  const widgetHeight = environment.height ?? 200;
  const isSmall = widgetWidth < 220 || widgetHeight < 155;
  const pad = isSmall ? 10 : 14;
  const headerHeight = 20;
  const headerGap = isSmall ? 6 : 8;
  const contentWidth = Math.max(120, widgetWidth - pad * 2);
  const contentHeight = Math.max(60, widgetHeight - pad * 2 - headerHeight - headerGap);
  const kindOrder: Record<string, number> = { session: 0, weekly: 1 };

  type ProviderWindow = SubscriptionUsageProps["providers"][number]["windows"][number];
  type ProviderSection = {
    name: string;
    color: string;
    note: string | null;
    windows: ProviderWindow[];
    dropped: number;
  };

  const sections: ProviderSection[] = providers.map((provider) => {
    const color = provider.colors?.[appearance] ?? colors.onSurface;
    if (provider.windows.length === 0) {
      return {
        name: provider.name,
        color,
        note: provider.detail,
        windows: [],
        dropped: 0,
      };
    }
    const sorted = [...provider.windows].sort(
      (a, b) => (kindOrder[a.kind ?? ""] ?? 2) - (kindOrder[b.kind ?? ""] ?? 2),
    );
    return {
      name: provider.name,
      color,
      note: null,
      windows: sorted,
      dropped: Math.max(0, (provider.totalWindows ?? 0) - provider.windows.length),
    };
  });

  const totalWindows = sections.reduce((sum, section) => sum + section.windows.length, 0);
  const totalDropped = sections.reduce((sum, section) => sum + section.dropped, 0);
  const providerHeaderHeight = isSmall ? 16 : 18;
  const noteRowHeight = isSmall ? 18 : 20;
  const providerGap = isSmall ? 6 : 8;
  const roomyWindowHeight = isSmall ? 34 : 40;
  const compactWindowHeight = 26;

  const estimateHeight = (windowHeight: number) =>
    sections.reduce((sum, section, index) => {
      const gap = index > 0 ? providerGap : 0;
      const body =
        section.windows.length > 0 ? section.windows.length * windowHeight : noteRowHeight;
      return sum + gap + providerHeaderHeight + body;
    }, 0) + (totalDropped > 0 ? 14 : 0);

  const roomy = !isSmall && estimateHeight(roomyWindowHeight) <= contentHeight;
  const windowRowHeight = roomy ? roomyWindowHeight : compactWindowHeight;

  // Allocate visible windows per provider within available height and Glance's 10-child Column limit.
  const maxSections = Math.min(sections.length, 4);
  const overflowReserve = totalDropped > 0 ? 14 : 0;
  let remainingHeight = contentHeight - overflowReserve;
  const visibleSections: Array<ProviderSection & { shownWindows: ProviderWindow[] }> = [];
  let shownWindowCount = 0;

  for (let index = 0; index < maxSections; index += 1) {
    const section = sections[index]!;
    const gap = index > 0 ? providerGap : 0;
    const minNeeded =
      gap + providerHeaderHeight + (section.windows.length > 0 ? windowRowHeight : noteRowHeight);
    if (index > 0 && remainingHeight < minNeeded) break;
    remainingHeight -= gap + providerHeaderHeight;
    if (section.windows.length === 0) {
      remainingHeight -= noteRowHeight;
      visibleSections.push({ ...section, shownWindows: [] });
      continue;
    }
    // Keep at least one slot for each remaining provider so the second provider is not starved.
    const remainingProviders = maxSections - index - 1;
    const reserveForOthers =
      remainingProviders * (providerGap + providerHeaderHeight + windowRowHeight);
    const availableForThis = Math.max(windowRowHeight, remainingHeight - reserveForOthers);
    // Glance columns hold at most 10 children (1 provider header + up to 8 window rows).
    const maxForProvider = Math.max(
      1,
      Math.min(8, section.windows.length, Math.floor(availableForThis / windowRowHeight)),
    );
    const shownWindows = section.windows.slice(0, maxForProvider);
    remainingHeight -= shownWindows.length * windowRowHeight;
    shownWindowCount += shownWindows.length;
    visibleSections.push({ ...section, shownWindows });
  }

  const hiddenProviders = sections.length - visibleSections.length;
  const hiddenWindows =
    totalWindows -
    shownWindowCount +
    totalDropped +
    (hiddenProviders > 0 && totalWindows === 0 ? hiddenProviders : 0);

  const low = (remaining: number) => remaining <= 10;
  const timeLeft = (account: WidgetLimitAccount) =>
    account.resetsAt && account.durationMs
      ? Math.max(0, Math.min(1, (account.resetsAt - now) / account.durationMs))
      : null;

  const paceArrow = (accounts: WidgetLimitAccount[]) => {
    const timed = accounts.flatMap((account) => {
      const left = timeLeft(account);
      return left === null || account.remaining === undefined
        ? []
        : [{ used: 100 - account.remaining, elapsed: 1 - left }];
    });
    if (timed.length === 0) return "";
    const gap = timed.reduce((sum, t) => sum + t.used - t.elapsed * 100, 0) / timed.length;
    return gap > 5 ? " ↗" : gap < -5 ? " ↘" : " →";
  };

  const formatDuration = (diffMs: number): string => {
    const totalMinutes = Math.max(1, Math.ceil(diffMs / 60_000));
    if (totalMinutes < 60) return `${totalMinutes}m`;
    const totalHours = Math.floor(totalMinutes / 60);
    const remMinutes = totalMinutes % 60;
    if (totalHours < 24) return remMinutes > 0 ? `${totalHours}h ${remMinutes}m` : `${totalHours}h`;
    const days = Math.floor(totalHours / 24);
    const remHours = totalHours % 24;
    return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  };

  const resetLabel = (window: ProviderWindow): string => {
    const accounts = window.accounts ?? [];
    let earliestResetsAt = Infinity;
    let fallbackClock = "";
    for (const account of accounts) {
      if (account.resetsAt && account.resetsAt > now && account.resetsAt < earliestResetsAt) {
        earliestResetsAt = account.resetsAt;
      }
      if (!fallbackClock && account.reset) {
        fallbackClock = account.reset;
      }
    }
    if (Number.isFinite(earliestResetsAt)) {
      const diffMs = earliestResetsAt - now;
      if (diffMs < 7 * 86_400_000) {
        return text.resetsIn.replace("{duration}", formatDuration(diffMs));
      }
    }
    if (fallbackClock) {
      return text.resetsAt.replace("{time}", fallbackClock);
    }
    return "";
  };

  const segment = (
    account: WidgetLimitAccount,
    color: string,
    segmentWidth: number,
    barHeight: number,
    multi: boolean,
    labels: { name: boolean; percent: boolean },
  ) => {
    const safeWidth = Math.max(0, segmentWidth);
    if (account.remaining === undefined) {
      return <Spacer key={account.name} modifiers={[size(safeWidth, barHeight)]} />;
    }
    const radius = Math.min(6, Math.max(3, Math.floor(barHeight / 2)));
    const fill = Math.max(0, Math.min(safeWidth, (safeWidth * account.remaining) / 100));
    const refill = Math.max(
      0,
      Math.min(
        safeWidth,
        (safeWidth * Math.min(100 - account.remaining, account.refill ?? 0)) / 100,
      ),
    );
    const left = timeLeft(account);
    const tick =
      left === null || safeWidth < 4
        ? null
        : Math.max(0, Math.min(safeWidth - 4, safeWidth * left - 2));
    const fillColor = low(account.remaining)
      ? colors.error
      : multi && labels.percent
        ? `${color}59`
        : color;

    return (
      <Box
        key={account.name}
        modifiers={[size(safeWidth, barHeight), background(colors.track), cornerRadius(radius)]}
      >
        {fill > 0 ? (
          <Box
            modifiers={[
              size(Math.min(safeWidth, Math.max(radius * 2, fill)), barHeight),
              background(fillColor),
              cornerRadius(radius),
            ]}
          />
        ) : null}
        {refill > 0 ? (
          <Box contentAlignment="centerEnd" modifiers={[fillMaxSize()]}>
            <Image
              source={{ uri: "t3_widget_hatch" }}
              tint={color}
              alpha={0.28}
              contentScale="fillBounds"
              modifiers={[size(refill, barHeight)]}
            />
          </Box>
        ) : null}
        {tick !== null ? (
          <Row modifiers={[fillMaxSize()]}>
            <Spacer modifiers={[width(tick)]} />
            <Box
              contentAlignment="center"
              modifiers={[size(4, barHeight), background(colors.surface)]}
            >
              <Box
                modifiers={[
                  size(2, Math.max(2, barHeight - 2)),
                  background(colors.onSurface),
                  cornerRadius(1),
                ]}
              />
            </Box>
          </Row>
        ) : null}
        {labels.percent ? (
          <Row
            verticalAlignment="center"
            modifiers={[size(safeWidth, barHeight), padding(5, 0, 5, 0)]}
          >
            {labels.name ? (
              <Text color={colors.onSurface} maxLines={1} style={{ fontSize: 10 }}>
                {`${account.name} `}
              </Text>
            ) : null}
            <Text
              color={low(account.remaining) ? colors.error : colors.onSurface}
              maxLines={1}
              style={{ fontSize: 10, fontWeight: "bold" }}
            >
              {`${account.remaining}%`}
            </Text>
          </Row>
        ) : null}
      </Box>
    );
  };

  const renderBar = (
    providerName: string,
    providerColor: string,
    window: ProviderWindow,
    barWidth: number,
  ) => {
    const fallback: WidgetLimitAccount = { name: providerName, remaining: window.remaining };
    const listed = window.accounts ?? [];
    // Glance rows hold at most ten children: five segments and their gaps.
    const accounts = listed.length > 0 && listed.length <= 5 ? listed : [fallback];
    const multi = accounts.length > 1;
    const barHeight = multi && roomy ? 16 : roomy ? 10 : 8;
    const safeBarWidth = Math.max(0, barWidth);
    const gap = 3;
    const segmentWidth = Math.max(
      0,
      (safeBarWidth - gap * (accounts.length - 1)) / accounts.length,
    );
    return (
      <Row modifiers={[size(safeBarWidth, barHeight)]}>
        {accounts.flatMap((account, index) => [
          index > 0 ? <Spacer key={`gap-${account.name}`} modifiers={[width(gap)]} /> : null,
          segment(account, account.color ?? providerColor, segmentWidth, barHeight, multi, {
            percent: barHeight >= 16 && multi && segmentWidth >= 34,
            name: multi && segmentWidth >= 76,
          }),
        ])}
      </Row>
    );
  };

  const renderWindowRow = (providerName: string, providerColor: string, window: ProviderWindow) => {
    const reset = resetLabel(window);
    const arrow = paceArrow(window.accounts ?? []);
    const percentColor = low(window.remaining) ? colors.error : colors.onSurface;
    const percentSize = roomy ? 18 : isSmall ? 14 : 15;
    const percentBoxWidth = roomy ? 66 : 54;
    const labelBoxWidth = Math.max(48, contentWidth - percentBoxWidth);
    const infoLeft = reset && widgetWidth >= 210 ? `${window.label} · ${reset}` : window.label;

    return (
      <Column
        key={`${providerName}-${window.kind ?? window.label}`}
        modifiers={[fillMaxWidth(), height(windowRowHeight), padding(0, 2, 0, 2)]}
      >
        <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
          <Text
            color={colors.muted}
            maxLines={1}
            style={{ fontSize: roomy ? 11 : 10 }}
            modifiers={[width(labelBoxWidth)]}
          >
            {infoLeft}
          </Text>
          <Box contentAlignment="centerEnd" modifiers={[width(percentBoxWidth)]}>
            <Row verticalAlignment="bottom">
              <Text
                color={percentColor}
                maxLines={1}
                style={{ fontSize: percentSize, fontWeight: "bold" }}
              >
                {`${window.remaining}%`}
              </Text>
              {arrow ? (
                <Text
                  color={colors.muted}
                  maxLines={1}
                  style={{ fontSize: 10 }}
                  modifiers={[padding(1, 0, 0, 2)]}
                >
                  {arrow}
                </Text>
              ) : null}
            </Row>
          </Box>
        </Row>
        <Spacer modifiers={[height(roomy ? 4 : 2)]} />
        {renderBar(providerName, providerColor, window, contentWidth)}
      </Column>
    );
  };

  const updatedLabel = props.checkedAt
    ? text.updated.replace(
        "{time}",
        new Date(props.checkedAt).toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
        }),
      )
    : text.tapToConnect;

  const headerTitleWidth = Math.max(48, Math.min(92, Math.floor(contentWidth * 0.34)));
  const headerUpdatedWidth = Math.max(48, contentWidth - 19 - headerTitleWidth);

  return (
    <Box key="open-app" modifiers={[fillMaxSize()]}>
      <Button
        colors={{ containerColor: colors.surface }}
        modifiers={[fillMaxSize()]}
        onClick={() => {}}
      >
        <Column modifiers={[fillMaxSize(), paddingAll(pad)]}>
          <Row verticalAlignment="center" modifiers={[fillMaxWidth(), height(headerHeight)]}>
            <Image
              source={{ uri: "agent_activity_mark" }}
              tint={colors.onSurface}
              contentScale="fit"
              modifiers={[size(13, 13)]}
            />
            <Spacer modifiers={[width(6)]} />
            <Text
              color={colors.onSurface}
              maxLines={1}
              style={{ fontSize: isSmall ? 12 : 13, fontWeight: "bold" }}
              modifiers={[width(headerTitleWidth)]}
            >
              {text.usageTitle}
            </Text>
            <Box contentAlignment="centerEnd" modifiers={[width(headerUpdatedWidth)]}>
              <Text color={colors.muted} maxLines={1} style={{ fontSize: 10 }}>
                {updatedLabel}
              </Text>
            </Box>
          </Row>

          <Spacer modifiers={[height(headerGap)]} />

          <Column modifiers={[fillMaxWidth(), height(contentHeight)]}>
            {visibleSections.map((section, index) => (
              <Column
                key={section.name}
                modifiers={[fillMaxWidth(), padding(0, index > 0 ? providerGap : 0, 0, 0)]}
              >
                <Row
                  verticalAlignment="center"
                  modifiers={[fillMaxWidth(), height(providerHeaderHeight)]}
                >
                  <Box modifiers={[size(8, 8), background(section.color), cornerRadius(4)]} />
                  <Spacer modifiers={[width(6)]} />
                  <Text
                    color={colors.onSurface}
                    maxLines={1}
                    style={{ fontSize: isSmall ? 11 : 12, fontWeight: "bold" }}
                  >
                    {section.name}
                  </Text>
                </Row>
                {section.shownWindows.length > 0 ? (
                  section.shownWindows.map((window) =>
                    renderWindowRow(section.name, section.color, window),
                  )
                ) : (
                  <Row
                    verticalAlignment="center"
                    modifiers={[fillMaxWidth(), height(noteRowHeight), padding(14, 0, 0, 0)]}
                  >
                    <Text color={colors.muted} maxLines={1} style={{ fontSize: 11 }}>
                      {section.note ?? text.refresh}
                    </Text>
                  </Row>
                )}
              </Column>
            ))}
            {hiddenWindows > 0 ? (
              <Text
                color={colors.muted}
                maxLines={1}
                style={{ fontSize: 10 }}
                modifiers={[padding(0, 2, 0, 0)]}
              >
                {/* oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text */}
                {text.moreInApp[String(hiddenWindows)] ?? `${hiddenWindows} more in GlassCode`}
              </Text>
            ) : null}
          </Column>
        </Column>
      </Button>
    </Box>
  );
}

export default createWidget("SubscriptionUsage", SubscriptionUsage);
