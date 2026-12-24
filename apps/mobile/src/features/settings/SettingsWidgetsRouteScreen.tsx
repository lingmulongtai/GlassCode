import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useRef, useState } from "react";
import { Platform, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import {
  listPlacedAndroidWidgets,
  refreshNativeWidget,
  requestPinAndroidWidget,
  type PlacedAndroidWidget,
} from "../../widgets/androidWidgetBridge";
import type { WidgetStylePreset } from "../../widgets/androidWidgetConfig";
import { estimateWidgetGridCells } from "../../widgets/androidWidgetLayout";
import { subscriptionUsageWidgetPresence } from "../../widgets/subscriptionUsageWidgetPresence";
import { triggerImmediateSubscriptionUsageRefresh } from "../../widgets/useSubscriptionUsage";
import { AgentHomeWidgetsSection } from "./AgentHomeWidgetsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

function presetLabel(preset: WidgetStylePreset, gt: ReturnType<typeof useGT>): string {
  switch (preset) {
    case "solid":
      return gt`Solid`;
    case "transparent":
      return gt`Transparent`;
    case "oneUi":
      return gt`Match One UI`;
    case "liquidGlass":
    default:
      return gt`Liquid Glass`;
  }
}

export function SettingsWidgetsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const windowDimensions = useWindowDimensions();
  const [placed, setPlaced] = useState<ReadonlyArray<PlacedAndroidWidget>>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const pinPresenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadWidgets = useCallback(() => {
    void listPlacedAndroidWidgets()
      .then((items) => {
        setPlaced(items);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadWidgets();
    }, [loadWidgets]),
  );

  const handleAddWidget = (kind: "agents" | "usage") => {
    void requestPinAndroidWidget(kind).then(() => {
      loadWidgets();
      if (kind === "usage") {
        void subscriptionUsageWidgetPresence.refresh();
        if (pinPresenceTimerRef.current !== null) {
          clearTimeout(pinPresenceTimerRef.current);
        }
        // Launcher pin confirmation sheets do not change AppState; re-check after confirmation.
        pinPresenceTimerRef.current = setTimeout(() => {
          pinPresenceTimerRef.current = null;
          void subscriptionUsageWidgetPresence.refresh();
        }, 1500);
      }
    });
  };

  const handleRefreshAll = () => {
    setRefreshing(true);
    void triggerImmediateSubscriptionUsageRefresh()
      .then(() => refreshNativeWidget())
      .then(() => listPlacedAndroidWidgets())
      .then((items) => {
        setPlaced(items);
      })
      .finally(() => {
        setRefreshing(false);
      });
  };

  const openWidgetConfig = (widget: PlacedAndroidWidget) => {
    navigation.navigate("SettingsWidgetConfig", {
      appWidgetId: String(widget.appWidgetId),
      kind: widget.kind,
      widthDp: String(widget.widthDp),
      heightDp: String(widget.heightDp),
    });
  };

  return (
    <SettingsScreen title={gt`Widgets`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 32 }}
      >
        {Platform.OS !== "android" ? (
          <EmptyState
            variant="plain"
            title={gt`Android home-screen widgets`}
            detail={gt`Per-widget appearance settings are available on Android devices.`}
          />
        ) : (
          <>
            <SettingsSection
              title={gt`Placed widgets`}
              footer={gt`You can also long-press any GlassCode widget on your home screen and tap Settings to customize that widget directly.`}
            >
              {loading ? (
                <View className="p-4">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`Loading home-screen widgets…`}
                  </Text>
                </View>
              ) : placed.length === 0 ? (
                <View className="gap-2 p-4">
                  <Text textRole="body" className="font-t3-medium text-foreground">
                    {gt`No widgets on your home screen yet`}
                  </Text>
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`Add an Agents or Subscription usage widget below, or place one from your launcher’s widget picker.`}
                  </Text>
                </View>
              ) : (
                placed.map((widget) => {
                  const grid = estimateWidgetGridCells(widget.widthDp, widget.heightDp, {
                    widthDp: windowDimensions.width,
                    heightDp: windowDimensions.height,
                  });
                  const name = widget.kind === "usage" ? gt`Subscription usage` : gt`Agents`;
                  const summary = gt`${{ size: grid.label }} · ${{
                    preset: presetLabel(widget.config.look.stylePreset, gt),
                  }} · ${{ opacity: widget.config.look.backgroundOpacity }}%`;
                  return (
                    <ListRow
                      key={widget.appWidgetId}
                      icon={widget.kind === "usage" ? "chart.bar.xaxis" : "robot"}
                      label={name}
                      description={summary}
                      onPress={() => openWidgetConfig(widget)}
                    />
                  );
                })
              )}
            </SettingsSection>

            <SettingsSection
              title={gt`Add to Home screen`}
              footer={gt`Resize widgets freely from 1×1 up to 4×4 to match your One UI grid.`}
            >
              <ListActionRow
                icon="robot"
                label={gt`Add Agents widget`}
                description={gt`Live working, waiting, and recent agent runs`}
                onPress={() => void handleAddWidget("agents")}
              />
              <ListActionRow
                icon="chart.bar.xaxis"
                label={gt`Add Subscription usage widget`}
                description={gt`Claude, Antigravity, Codex, and other connected limits`}
                onPress={() => void handleAddWidget("usage")}
              />
            </SettingsSection>

            <SettingsSection title={gt`Quick preview`}>
              <ListRow
                icon="slider.horizontal.3"
                label={gt`Preview Agents widget styles`}
                onPress={() =>
                  navigation.navigate("SettingsWidgetConfig", {
                    appWidgetId: "0",
                    kind: "agents",
                    widthDp: "320",
                    heightDp: "162",
                  })
                }
              />
              <ListRow
                icon="paintbrush"
                label={gt`Preview Usage widget styles`}
                onPress={() =>
                  navigation.navigate("SettingsWidgetConfig", {
                    appWidgetId: "0",
                    kind: "usage",
                    widthDp: "320",
                    heightDp: "162",
                  })
                }
              />
            </SettingsSection>

            <View className="pt-1">
              <Button
                label={gt`Refresh all widgets`}
                icon="arrow.clockwise"
                tone="secondary"
                fullWidth
                loading={refreshing}
                onPress={() => void handleRefreshAll()}
              />
            </View>
          </>
        )}
        <AgentHomeWidgetsSection />
      </ScrollView>
    </SettingsScreen>
  );
}
