import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { HomeWidget, HomeWidgetElement, HomeWidgetTone } from "@t3tools/contracts/homeWidget";
import { AsyncResult } from "effect/reactivity";
import { msg, useMessages } from "gt-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { subscribeAppActive } from "../../lib/appState";
import { serverEnvironment } from "../../state/server";
import { addHomeWidgetToHomeScreen } from "../../widgets/addHomeWidget";
import { getPinnedNativeHomeWidgetKeys, homeWidgetKey } from "../../widgets/homeWidgets";
import { isUnsupportedHomeWidgetsServer } from "../../widgets/homeWidgetsRuntime";

const MAX_PREVIEW_ELEMENTS = 5;

function resolveToneColor(
  tone: HomeWidgetTone | undefined,
  colors: ReturnType<typeof useControlTheme>["colors"],
  isDark: boolean,
  fallbackPrimary = true,
): string {
  switch (tone) {
    case "secondary":
      return colors["--color-foreground-secondary"];
    case "accent":
      return colors["--color-primary"];
    case "success":
      return isDark ? "#34D399" : "#059669";
    case "warning":
      return isDark ? "#FBBF24" : "#D97706";
    case "danger":
      return colors["--color-danger-foreground"];
    case "primary":
    default:
      return fallbackPrimary
        ? colors["--color-foreground"]
        : colors["--color-foreground-secondary"];
  }
}

/**
 * In-chat Liquid Glass card previewing an agent-made Home Screen widget (`t3_widget_set`)
 * with one-tap pinning to the Android Home Screen.
 */
export function HomeWidgetCard(props: {
  readonly environmentId: EnvironmentId;
  readonly widgetId: string;
}) {
  const m = useMessages();
  const { colorScheme, colors } = useControlTheme();
  const isDark = colorScheme === "dark";
  const result = useAtomValue(
    serverEnvironment.homeWidgetsLive({ environmentId: props.environmentId, input: {} }),
  );
  const widgets = AsyncResult.getOrElse(result, () => null)?.widgets;
  const widget = widgets?.find((candidate) => candidate.id === props.widgetId);
  const [isPinned, setIsPinned] = useState(false);

  const key = homeWidgetKey(props.environmentId, props.widgetId);
  const mountedRef = useRef(true);
  const followUpTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const refreshPinned = useCallback(() => {
    if (Platform.OS !== "android") return;
    void getPinnedNativeHomeWidgetKeys().then((keys) => {
      if (mountedRef.current) setIsPinned(keys.includes(key));
    });
  }, [key]);

  useFocusEffect(
    useCallback(() => {
      refreshPinned();
    }, [refreshPinned]),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-checks actual pinned widget ids on foreground return and cleans up follow-up timers
  useEffect(() => {
    mountedRef.current = true;
    if (Platform.OS !== "android") {
      return () => {
        mountedRef.current = false;
      };
    }
    refreshPinned();
    const unsubscribeActive = subscribeAppActive(refreshPinned);
    return () => {
      mountedRef.current = false;
      unsubscribeActive();
      for (const timer of followUpTimersRef.current) clearTimeout(timer);
      followUpTimersRef.current = [];
    };
  }, [refreshPinned]);

  const handleAdd = () => {
    if (!widget) return;
    void addHomeWidgetToHomeScreen(m, props.environmentId, widget).then((requested) => {
      if (!requested || !mountedRef.current) return;
      refreshPinned();
      for (const delay of [600, 1800]) {
        followUpTimersRef.current.push(setTimeout(refreshPinned, delay));
      }
    });
  };

  return (
    <View className="mb-3">
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="content"
        cornerRadius={20}
        className="p-4"
        style={{ gap: 12 }}
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-1.5">
            <SymbolView
              name="square.grid.2x2"
              size={14}
              tintColor={colors["--color-foreground-secondary"]}
            />
            <Text textRole="caption" className="font-t3-medium text-foreground-secondary">
              {m(msg("Home Screen widget"))}
            </Text>
          </View>
          {isPinned ? (
            <View
              className="rounded-full px-2 py-0.5"
              style={{
                backgroundColor: isDark ? "rgba(52, 211, 153, 0.16)" : "rgba(5, 150, 105, 0.12)",
              }}
            >
              <Text
                textRole="caption"
                className="font-t3-medium"
                style={{ color: isDark ? "#34D399" : "#059669" }}
              >
                {m(msg("On Home Screen"))}
              </Text>
            </View>
          ) : null}
        </View>

        {widget === undefined ? (
          <Text textRole="footnote" className="text-foreground-secondary">
            {result._tag === "Failure"
              ? isUnsupportedHomeWidgetsServer(result.cause)
                ? m(msg("This environment's server does not support Home Screen widgets yet."))
                : m(msg("This widget couldn't load. Check that its environment is connected."))
              : widgets === undefined || widgets === null
                ? m(msg("Loading widget…"))
                : m(msg("This widget was deleted."))}
          </Text>
        ) : (
          <>
            <WidgetPreview widget={widget} />
            <Button
              label={isPinned ? m(msg("Add another copy")) : m(msg("Add to Home Screen"))}
              icon="plus"
              tone="primary"
              size="compact"
              onPress={handleAdd}
            />
          </>
        )}
      </GlassSurface>
    </View>
  );
}

function WidgetPreview(props: { readonly widget: HomeWidget }) {
  const { widget } = props;
  return (
    <View style={{ gap: 8 }}>
      <Text textRole="body" className="font-t3-semibold text-foreground" numberOfLines={1}>
        {widget.title}
      </Text>
      {widget.elements.slice(0, MAX_PREVIEW_ELEMENTS).map((element, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- elements are addressed by ordinal position
        <PreviewElement key={index} element={element} />
      ))}
    </View>
  );
}

function PreviewElement(props: { readonly element: HomeWidgetElement }) {
  const { element } = props;
  const { colorScheme, colors } = useControlTheme();
  const isDark = colorScheme === "dark";

  switch (element.type) {
    case "text": {
      const color = resolveToneColor(element.tone, colors, isDark, element.style !== "caption");
      const textRole =
        element.style === "metric" ? "title" : element.style === "caption" ? "caption" : "footnote";
      const weightClass =
        element.style === "metric" || element.style === "title"
          ? "font-t3-semibold"
          : "font-t3-regular";
      return (
        <Text
          textRole={textRole}
          className={weightClass}
          style={{
            color,
            ...(element.style === "metric" ? { fontSize: 22, lineHeight: 26 } : {}),
          }}
          numberOfLines={2}
        >
          {element.text}
        </Text>
      );
    }

    case "gauge": {
      const clamped = Math.max(0, Math.min(1, element.value));
      const fillPercent = Math.round(clamped * 100);
      const fillColor = resolveToneColor(element.tone ?? "accent", colors, isDark, true);
      return (
        <View style={{ gap: 4 }}>
          <View className="flex-row items-center justify-between gap-2">
            <Text textRole="caption" className="shrink text-foreground-secondary" numberOfLines={1}>
              {element.label}
            </Text>
            <Text textRole="caption" className="font-t3-semibold text-foreground" numberOfLines={1}>
              {element.valueText ?? `${fillPercent}%`}
            </Text>
          </View>
          <View
            className="h-1.5 overflow-hidden rounded-full"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.10)",
            }}
          >
            <View
              className="h-full rounded-full"
              style={{ width: `${fillPercent}%`, backgroundColor: fillColor }}
            />
          </View>
        </View>
      );
    }

    case "list":
      return (
        <View style={{ gap: 4 }}>
          {element.items.slice(0, 4).map((item, index) => {
            const done = item.done ?? (element.toggleable === true ? false : undefined);
            return (
              <View
                // oxlint-disable-next-line react/no-array-index-key -- list items have no stable ids
                key={index}
                className="flex-row items-center gap-2"
              >
                {done === undefined ? (
                  <Text textRole="footnote" className="text-foreground-secondary">
                    •
                  </Text>
                ) : (
                  <SymbolView
                    name={done ? "checkmark.circle.fill" : "circle"}
                    size={14}
                    tintColor={
                      done ? colors["--color-foreground-secondary"] : colors["--color-primary"]
                    }
                  />
                )}
                <Text
                  textRole="footnote"
                  className={
                    done === true
                      ? "min-w-0 flex-1 text-foreground-secondary line-through"
                      : "min-w-0 flex-1 text-foreground"
                  }
                  numberOfLines={1}
                >
                  {item.text}
                </Text>
                {item.detail ? (
                  <Text textRole="caption" className="text-foreground-muted" numberOfLines={1}>
                    {item.detail}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      );

    case "counter": {
      const valueColor = resolveToneColor(element.tone, colors, isDark, true);
      return (
        <View className="flex-row items-center justify-between gap-2">
          <Text textRole="footnote" className="shrink text-foreground-secondary" numberOfLines={1}>
            {element.label}
          </Text>
          <View
            className="rounded-full px-2.5 py-0.5"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.06)",
            }}
          >
            <Text
              textRole="footnote"
              className="font-t3-semibold"
              style={{ color: valueColor, fontVariant: ["tabular-nums"] }}
            >
              {String(element.value)}
            </Text>
          </View>
        </View>
      );
    }

    case "button": {
      const tint = resolveToneColor(element.tone ?? "accent", colors, isDark, true);
      return (
        <View
          className="self-start rounded-full px-3 py-1"
          style={{
            backgroundColor: isDark ? "rgba(110, 155, 255, 0.16)" : "rgba(47, 107, 255, 0.12)",
          }}
        >
          <Text textRole="caption" className="font-t3-semibold" style={{ color: tint }}>
            {element.label}
          </Text>
        </View>
      );
    }

    case "row":
      return (
        <View className="flex-row items-start gap-3">
          {element.items.map((item, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- row cells are positional
            <View key={index} className="min-w-0 flex-1">
              <PreviewElement element={item} />
            </View>
          ))}
        </View>
      );
  }
}
