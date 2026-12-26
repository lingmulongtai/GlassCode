import { peekSystemMonitorState } from "@t3tools/client-runtime/state/terminal";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import type { HostPressureKind } from "@t3tools/contracts/resourceTelemetry";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Haptics from "expo-haptics";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { use, useCallback, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { HeaderActionAnchorRect } from "../../components/ui/AppBar.types";
import {
  AndroidAnchoredMenuContent,
  AndroidAnchoredMenuGlass,
  AndroidAnchoredMenuSurface,
  type AndroidAnchoredMenuCloseReason,
} from "../../components/ui/AndroidAnchoredMenuMotion.android";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { IosAnchoredPopoverSurface } from "../../components/ui/IosAnchoredPopoverSurface";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import type { RemoteClientConnectionState } from "../../lib/connection";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuTransformOrigin,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { WindowHingeContext } from "../../native/window-hinge-context";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { hostPressureAgentUsage } from "../home/hostPressureAgentUsage";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  clearFleetUpdateFeedback,
  formatFleetUpdateResultHeadline,
  formatMachineRunStageLabel,
  type FleetUpdateRunResult,
  type MachineRunProgress,
} from "../settings/environmentFleetUpdates";
import { formatSystemBytes, type SystemMonitorSample } from "../usage/systemMonitor";
import {
  SystemMonitorChart,
  useSystemMonitorDisplayClock,
  type SystemMonitorChartSeries,
  type SystemMonitorDisplayClock,
} from "../usage/SystemMonitorChart";
import {
  getSystemMonitorPalette,
  updateRateScaleWithHysteresis,
  type SystemMonitorPalette,
  type SystemMonitorScheme,
} from "../usage/systemMonitorModel";
import { AnimatedMeterBar } from "../usage/SystemMonitorPrimitives";
import { useDeviceSystemMonitor } from "../usage/useDeviceSystemMonitor";
import { useSystemMonitor } from "../usage/useSystemMonitor";
import { formatPreSendUpdatePromptMessage } from "./environmentUpdatePrompt";
import { useEnvironmentMachineUpdate } from "./useEnvironmentMachineUpdate";
import {
  buildHostResourcesFallbackMetrics,
  buildMachinePerformanceSummary,
  deriveMachineHealthStatus,
  formatPlatformFallbackLabel,
  machineHealthDotColor,
  primaryGpuOf,
  resolvePopoverAnchorRect,
  summarizeHostPressure,
  type HostPressureBannerModel,
  type MachineBatteryStripModel,
} from "./machinePerformancePopoverModel";

const SCREEN_MARGIN = 12;
const ANCHOR_GAP = Platform.OS === "ios" ? 6 : 8;
const POPOVER_DESIRED_WIDTH = 332;
const POPOVER_CORNER_RADIUS = Platform.OS === "ios" ? 24 : 22;
const PILL_ANCHOR_CORNER_RADIUS = 18;
const SPARKLINE_WINDOW_MS = 60_000;
const SPARKLINE_HEIGHT = 28;

const ACTION_KEY_RECONNECT = "__reconnect__";
const ACTION_KEY_MOVE_THREAD = "__move_thread__";
const ACTION_KEY_WATCH_DESKTOP = "__watch_desktop__";
const ACTION_KEY_OPEN_PARSEC = "__open_parsec__";
const ACTION_KEY_SYSTEM_MONITOR = "__system_monitor__";

let nextPopoverSessionId = 0;

function allocatePopoverSessionId() {
  nextPopoverSessionId += 1;
  return nextPopoverSessionId;
}

type PopoverState =
  | { readonly phase: "closed"; readonly sessionId: number }
  | {
      readonly phase: "open" | "closing";
      readonly sessionId: number;
      readonly anchor: HeaderActionAnchorRect | null;
      readonly overlay: HeaderActionAnchorRect | null;
      readonly closeReason: AndroidAnchoredMenuCloseReason;
      readonly highlightedKey: string | null;
    };

export interface MachinePerformancePopoverController {
  readonly state: PopoverState;
  readonly isOpen: boolean;
  readonly open: (anchor?: HeaderActionAnchorRect) => void;
  readonly toggle: (anchor?: HeaderActionAnchorRect) => void;
  readonly close: (reason?: AndroidAnchoredMenuCloseReason, highlightedKey?: string | null) => void;
  readonly finishClose: (closingSessionId: number) => void;
  readonly setOverlay: (rect: HeaderActionAnchorRect) => void;
}

export function useMachinePerformancePopoverController(): MachinePerformancePopoverController {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [state, setState] = useState<PopoverState>({ phase: "closed", sessionId: 0 });

  const open = useCallback((anchor?: HeaderActionAnchorRect) => {
    if (Platform.OS === "ios") void Haptics.selectionAsync();
    const nextSessionId = allocatePopoverSessionId();
    setState((current) => ({
      phase: "open",
      sessionId: nextSessionId,
      anchor: anchor ?? (current.phase === "closed" ? null : current.anchor),
      overlay: current.phase === "closed" ? null : current.overlay,
      closeReason: "dismiss",
      highlightedKey: null,
    }));
  }, []);

  const close = useCallback(
    (reason: AndroidAnchoredMenuCloseReason = "dismiss", highlightedKey: string | null = null) => {
      const nextSessionId = allocatePopoverSessionId();
      setState((current) => {
        if (current.phase === "closed" || current.phase === "closing") return current;
        const hasResolvedOverlay =
          current.overlay !== null ||
          (Platform.OS !== "android" && windowWidth > 0 && windowHeight > 0);
        if (!hasResolvedOverlay) {
          return { phase: "closed", sessionId: nextSessionId };
        }
        return {
          ...current,
          phase: "closing",
          sessionId: nextSessionId,
          closeReason: reason,
          highlightedKey,
        };
      });
    },
    [windowHeight, windowWidth],
  );

  const toggle = useCallback(
    (anchor?: HeaderActionAnchorRect) => {
      if (state.phase === "open") {
        close("dismiss", null);
      } else {
        open(anchor);
      }
    },
    [close, open, state.phase],
  );

  const finishClose = useCallback((closingSessionId: number) => {
    setState((current) =>
      current.phase === "closing" && current.sessionId === closingSessionId
        ? { phase: "closed", sessionId: closingSessionId }
        : current,
    );
  }, []);

  const setOverlay = useCallback((rect: HeaderActionAnchorRect) => {
    setState((current) => (current.phase === "closed" ? current : { ...current, overlay: rect }));
  }, []);

  return {
    state,
    isOpen: state.phase === "open",
    open,
    toggle,
    close,
    finishClose,
    setOverlay,
  };
}

export interface MachinePerformancePopoverProps {
  readonly controller: MachinePerformancePopoverController;
  readonly environmentId: EnvironmentId;
  readonly machineLabel: string;
  readonly machineKind: EnvironmentMachineKind;
  readonly connectionState: RemoteClientConnectionState;
  readonly serverConfig: ServerConfig | null;
  readonly activeThreadBusy?: boolean | undefined;
  readonly canMoveThread: boolean;
  readonly onMoveThread: () => void;
  readonly onWatchDesktopScreen?: () => void;
  readonly onOpenParsec?: () => void;
  readonly onOpenSystemMonitor: () => void;
  readonly onReconnect: () => void;
}

export function MachinePerformancePopover(props: MachinePerformancePopoverProps) {
  const { controller } = props;
  const { state } = controller;
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const windowHinge = use(WindowHingeContext);
  const { themeAppearance } = useAppearancePreferences();
  const reduceMotion = useReduceMotionEnabled();
  const overlayRef = useRef<ViewInstance>(null);

  const isDark = themeAppearance === "dark";
  const isAndroid = Platform.OS === "android";

  const dismissPopover = useCallback(() => {
    controller.close("dismiss", null);
  }, [controller]);

  useHardwareBack(state.phase === "open", () => {
    dismissPopover();
    return true;
  });

  if (state.phase === "closed") {
    return null;
  }

  const measureOverlay = () => {
    overlayRef.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) {
        controller.setOverlay({ x, y, width, height });
      }
    });
  };

  const overlay =
    state.overlay ??
    (!isAndroid && windowWidth > 0 && windowHeight > 0
      ? { x: 0, y: 0, width: windowWidth, height: windowHeight }
      : null);
  const localAnchor =
    overlay === null ? null : resolvePopoverAnchorRect(state.anchor, overlay, insets.top);
  const { left, width: menuWidth } =
    localAnchor === null || overlay === null
      ? { left: SCREEN_MARGIN, width: POPOVER_DESIRED_WIDTH }
      : deriveMenuHorizontalPlacement({
          anchorX: localAnchor.x,
          anchorWidth: localAnchor.width,
          overlayWidth: overlay.width,
          desiredWidth: POPOVER_DESIRED_WIDTH,
          margin: SCREEN_MARGIN,
          hinge: windowHinge && { x: windowHinge.x - overlay.x, width: windowHinge.width },
        });
  const verticalPlacement =
    localAnchor === null || overlay === null
      ? null
      : deriveMenuVerticalPlacement({
          anchorY: localAnchor.y,
          anchorHeight: localAnchor.height,
          overlayHeight: overlay.height,
          keyboardInset: Math.max(insets.bottom, 12),
          gap: ANCHOR_GAP,
          margin: SCREEN_MARGIN,
          minHeight: 160,
        });
  const origin =
    localAnchor === null || verticalPlacement === null
      ? null
      : deriveMenuTransformOrigin({
          anchorX: localAnchor.x,
          anchorY: localAnchor.y,
          anchorWidth: localAnchor.width,
          anchorHeight: localAnchor.height,
          menuLeft: left,
          menuWidth,
          verticalPlacement,
        });

  const popoverBody = (
    <MachinePerformancePopoverBody
      active={state.phase === "open"}
      width={menuWidth}
      environmentId={props.environmentId}
      machineLabel={props.machineLabel}
      machineKind={props.machineKind}
      connectionState={props.connectionState}
      serverConfig={props.serverConfig}
      activeThreadBusy={props.activeThreadBusy}
      canMoveThread={props.canMoveThread}
      highlightedKey={state.highlightedKey}
      onMoveThread={() => {
        void Haptics.selectionAsync();
        controller.close("select", ACTION_KEY_MOVE_THREAD);
        props.onMoveThread();
      }}
      onWatchDesktopScreen={
        props.onWatchDesktopScreen
          ? () => {
              void Haptics.selectionAsync();
              controller.close("select", ACTION_KEY_WATCH_DESKTOP);
              props.onWatchDesktopScreen?.();
            }
          : undefined
      }
      onOpenParsec={
        props.onOpenParsec
          ? () => {
              void Haptics.selectionAsync();
              controller.close("select", ACTION_KEY_OPEN_PARSEC);
              props.onOpenParsec?.();
            }
          : undefined
      }
      onOpenSystemMonitor={() => {
        void Haptics.selectionAsync();
        controller.close("select", ACTION_KEY_SYSTEM_MONITOR);
        props.onOpenSystemMonitor();
      }}
      onReconnect={() => {
        void Haptics.selectionAsync();
        controller.close("select", ACTION_KEY_RECONNECT);
        props.onReconnect();
      }}
    />
  );

  return (
    <OverlayPortal>
      <View
        ref={overlayRef}
        collapsable={false}
        pointerEvents={state.phase === "closing" ? "none" : "auto"}
        className="absolute inset-0"
        onLayout={measureOverlay}
      >
        <Pressable
          accessible={false}
          className="absolute inset-0"
          // Non-zero alpha prevents Android Gesture Handler roots beneath the portal from stealing backdrop taps.
          style={isAndroid ? { backgroundColor: "rgba(0, 0, 0, 0.01)" } : undefined}
          onPress={dismissPopover}
        />
        {localAnchor === null ||
        overlay === null ||
        origin === null ||
        verticalPlacement === null ? null : isAndroid ? (
          <AndroidAnchoredMenuSurface
            phase={state.phase}
            sessionId={state.sessionId}
            levelKey="machine-performance-popover"
            closeReason={state.closeReason}
            highlightedActionKey={state.highlightedKey}
            anchor={localAnchor}
            overlayHeight={overlay.height}
            menuLeft={left}
            menuWidth={menuWidth}
            verticalPlacement={verticalPlacement}
            origin={origin}
            cornerRadius={POPOVER_CORNER_RADIUS}
            anchorCornerRadius={PILL_ANCHOR_CORNER_RADIUS}
            reduceMotion={reduceMotion}
            onCloseComplete={controller.finishClose}
          >
            <AndroidAnchoredMenuGlass
              tuningGroup="containers"
              backdropChannel="content"
              forceNested={false}
              cornerRadius={POPOVER_CORNER_RADIUS}
              tintColor={isDark ? "rgba(18, 22, 34, 0.62)" : "rgba(255, 255, 255, 0.80)"}
              fallbackColor={isDark ? "rgba(14, 18, 28, 0.92)" : "rgba(255, 255, 255, 0.95)"}
              rimColor={isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(0, 0, 0, 0.08)"}
              selectionWashColor={
                isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.24)"
              }
              blurRadius={20}
              refraction={0.26}
            >
              <AndroidAnchoredMenuContent>{popoverBody}</AndroidAnchoredMenuContent>
            </AndroidAnchoredMenuGlass>
          </AndroidAnchoredMenuSurface>
        ) : (
          <IosAnchoredPopoverSurface
            phase={state.phase}
            sessionId={state.sessionId}
            anchor={localAnchor}
            overlayHeight={overlay.height}
            menuLeft={left}
            menuWidth={menuWidth}
            verticalPlacement={verticalPlacement}
            cornerRadius={POPOVER_CORNER_RADIUS}
            isDark={isDark}
            reduceMotion={reduceMotion}
            onCloseComplete={controller.finishClose}
          >
            {popoverBody}
          </IosAnchoredPopoverSurface>
        )}
      </View>
    </OverlayPortal>
  );
}

function pressureBannerTitle(
  gt: ReturnType<typeof useGT>,
  kind: HostPressureKind,
  severe: boolean,
): string {
  switch (kind) {
    case "memory":
      return severe ? gt`Severe memory pressure` : gt`High memory pressure`;
    case "disk":
      return severe ? gt`Almost out of disk space` : gt`Low disk space`;
    case "cpu":
      return severe ? gt`Severe CPU load` : gt`High CPU load`;
    case "io":
      return severe ? gt`Severe disk I/O load` : gt`High disk I/O load`;
  }
}

function MiniBatteryGlyph(props: {
  readonly fraction: number;
  readonly charging: boolean;
  readonly color: string;
  readonly borderColor: string;
}) {
  const fillWidth = Math.max(1, Math.round(12 * Math.min(1, Math.max(0, props.fraction))));
  return (
    <View className="flex-row items-center">
      <View
        style={{
          width: 16,
          height: 10,
          borderRadius: 2.5,
          borderWidth: 1,
          borderColor: props.borderColor,
          padding: 1,
          justifyContent: "center",
        }}
      >
        <View
          style={{
            width: fillWidth,
            height: 6,
            borderRadius: 1,
            backgroundColor: props.color,
          }}
        />
      </View>
      <View
        style={{
          width: 1.5,
          height: 4,
          marginLeft: 1,
          borderTopRightRadius: 1,
          borderBottomRightRadius: 1,
          backgroundColor: props.borderColor,
        }}
      />
      {props.charging ? (
        <View className="ml-1">
          <SymbolView name="bolt.circle" size={12} tintColor={props.color} type="monochrome" />
        </View>
      ) : null}
    </View>
  );
}

function MetricSparklineTile(props: {
  readonly title: string;
  readonly primary: string;
  readonly numericPrimary?: number | null;
  readonly detail: string;
  readonly accentColor: string;
  readonly series: readonly SystemMonitorChartSeries[];
  readonly maxValue: number;
  readonly clock: SystemMonitorDisplayClock | null;
  readonly vramFraction?: number | null;
  readonly tileBg: string;
  readonly tileBorder: string;
  readonly trackColor: string;
}) {
  return (
    <View
      className="min-w-0 flex-1 overflow-hidden rounded-xl"
      style={{
        backgroundColor: props.tileBg,
        borderWidth: 1,
        borderColor: props.tileBorder,
      }}
    >
      <View className="gap-0.5 px-2.5 pb-1 pt-2">
        <View className="flex-row items-center justify-between gap-1.5">
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            <View
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: props.accentColor }}
            />
            <Text
              className="min-w-0 shrink text-[11px] font-t3-medium text-foreground-muted"
              numberOfLines={1}
            >
              {props.title}
            </Text>
          </View>
          <RollingNumber
            value={props.numericPrimary}
            formatted={props.primary}
            align="right"
            className="shrink-0 text-sm font-t3-semibold tabular-nums text-foreground"
            style={{ fontVariant: ["tabular-nums"] }}
            numberOfLines={1}
          />
        </View>
        <Text
          className="text-[10px] tabular-nums text-foreground-muted"
          style={{ fontVariant: ["tabular-nums"], minHeight: 14 }}
          numberOfLines={1}
        >
          {props.detail || " "}
        </Text>
        {props.vramFraction !== undefined && props.vramFraction !== null ? (
          <View className="pt-0.5">
            <AnimatedMeterBar
              fraction={props.vramFraction}
              color={props.accentColor}
              height={2.5}
              trackColor={props.trackColor}
            />
          </View>
        ) : null}
      </View>
      <SystemMonitorChart
        series={props.series}
        height={SPARKLINE_HEIGHT}
        maxValue={props.maxValue}
        windowMs={SPARKLINE_WINDOW_MS}
        clock={props.clock}
      />
    </View>
  );
}

function BatteryPowerStrip(props: {
  readonly battery: MachineBatteryStripModel;
  readonly palette: SystemMonitorPalette;
  readonly isDark: boolean;
  readonly tileBg: string;
  readonly tileBorder: string;
  readonly trackColor: string;
}) {
  const gt = useGT();
  const { battery } = props;
  const barColor =
    battery.barTone === "danger"
      ? props.isDark
        ? "#f87171"
        : "#dc2626"
      : battery.barTone === "warning"
        ? props.isDark
          ? "#fbbf24"
          : "#d97706"
        : props.palette.devices.battery.line;

  const stateLabel =
    battery.stateKind === "charging"
      ? gt`Charging`
      : battery.stateKind === "pluggedIn"
        ? gt`Plugged in`
        : gt`On battery`;

  const metaParts = [
    battery.remainingLabel ?? stateLabel,
    battery.remainingLabel && battery.stateKind === "charging" ? stateLabel : null,
    battery.wattsLabel,
  ].filter((part): part is string => part !== null);

  return (
    <View
      className="gap-1.5 rounded-xl px-2.5 py-2"
      style={{
        backgroundColor: props.tileBg,
        borderWidth: 1,
        borderColor: props.tileBorder,
      }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-1.5">
          <MiniBatteryGlyph
            fraction={battery.fraction}
            charging={battery.stateKind !== "onBattery"}
            color={barColor}
            borderColor={props.isDark ? "rgba(255, 255, 255, 0.45)" : "rgba(15, 23, 42, 0.45)"}
          />
          <Text className="text-[11px] font-t3-medium text-foreground-muted">{gt`Battery`}</Text>
          <RollingNumber
            value={battery.percent}
            formatted={`${battery.percent}%`}
            className="text-xs font-t3-semibold tabular-nums text-foreground"
            style={{ fontVariant: ["tabular-nums"] }}
            numberOfLines={1}
          />
        </View>
        <Text
          className="min-w-0 shrink text-right text-[10px] tabular-nums text-foreground-muted"
          style={{ fontVariant: ["tabular-nums"] }}
          numberOfLines={1}
        >
          {metaParts.join(" · ")}
        </Text>
      </View>
      <AnimatedMeterBar
        fraction={battery.fraction}
        color={barColor}
        height={4}
        trackColor={props.trackColor}
      />
    </View>
  );
}

function FallbackMeterRow(props: {
  readonly label: string;
  readonly percentText: string;
  readonly numericPercent?: number | null;
  readonly detail: string;
  readonly fraction: number;
  readonly color: string;
  readonly trackColor: string;
}) {
  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-1.5">
          <View className="size-1.5 rounded-full" style={{ backgroundColor: props.color }} />
          <Text className="text-xs font-t3-medium text-foreground">{props.label}</Text>
        </View>
        <View className="flex-row items-baseline gap-1.5">
          {props.detail ? (
            <Text
              className="text-[11px] tabular-nums text-foreground-muted"
              style={{ fontVariant: ["tabular-nums"] }}
              numberOfLines={1}
            >
              {props.detail}
            </Text>
          ) : null}
          <RollingNumber
            value={props.numericPercent}
            formatted={props.percentText}
            align="right"
            className="text-xs font-t3-semibold tabular-nums text-foreground"
            style={{ fontVariant: ["tabular-nums"] }}
            numberOfLines={1}
          />
        </View>
      </View>
      <AnimatedMeterBar
        fraction={props.fraction}
        color={props.color}
        height={5}
        trackColor={props.trackColor}
      />
    </View>
  );
}

function PressureBanner(props: {
  readonly pressure: HostPressureBannerModel;
  readonly isDark: boolean;
}) {
  const gt = useGT();
  const severe = props.pressure.level === "severe";
  const accent = severe
    ? props.isDark
      ? "#f87171"
      : "#dc2626"
    : props.isDark
      ? "#fbbf24"
      : "#d97706";
  const bg = severe
    ? props.isDark
      ? "rgba(248, 113, 113, 0.14)"
      : "rgba(220, 38, 38, 0.10)"
    : props.isDark
      ? "rgba(251, 191, 36, 0.14)"
      : "rgba(217, 119, 6, 0.10)";
  const border = severe
    ? props.isDark
      ? "rgba(248, 113, 113, 0.34)"
      : "rgba(220, 38, 38, 0.28)"
    : props.isDark
      ? "rgba(251, 191, 36, 0.34)"
      : "rgba(217, 119, 6, 0.28)";

  const title = pressureBannerTitle(gt, props.pressure.primaryKind, severe);
  const agent = props.pressure.heaviestAgent;
  const agentSummary =
    agent !== null
      ? gt`Heaviest: ${{ agent: agent.agent }} · ${{ usage: hostPressureAgentUsage(gt, agent, props.pressure.rankedBy) }}`
      : props.pressure.primaryKind === "disk" && props.pressure.diskFreeBytes !== null
        ? gt`${{ free: formatSystemBytes(props.pressure.diskFreeBytes) }} free`
        : null;

  return (
    <View
      className="flex-row items-start gap-2 rounded-xl px-2.5 py-2"
      style={{ backgroundColor: bg, borderWidth: 1, borderColor: border }}
    >
      <View className="pt-0.5">
        <SymbolView
          name="exclamationmark.triangle"
          size={14}
          tintColor={accent}
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
          {title}
        </Text>
        {agentSummary ? (
          <Text
            className="text-[11px] tabular-nums text-foreground-muted"
            style={{ fontVariant: ["tabular-nums"] }}
            numberOfLines={1}
          >
            {agentSummary}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function MachinePerformancePopoverBody(props: {
  readonly active: boolean;
  readonly width: number;
  readonly environmentId: EnvironmentId;
  readonly machineLabel: string;
  readonly machineKind: EnvironmentMachineKind;
  readonly connectionState: RemoteClientConnectionState;
  readonly serverConfig: ServerConfig | null;
  readonly activeThreadBusy?: boolean | undefined;
  readonly canMoveThread: boolean;
  readonly highlightedKey: string | null;
  readonly onMoveThread: () => void;
  readonly onWatchDesktopScreen?: () => void;
  readonly onOpenParsec?: () => void;
  readonly onOpenSystemMonitor: () => void;
  readonly onReconnect: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { colorScheme, colors } = useControlTheme();
  const scheme: SystemMonitorScheme = colorScheme === "light" ? "light" : "dark";
  const isDark = scheme === "dark";
  const palette = useMemo(() => getSystemMonitorPalette(scheme), [scheme]);
  const appActive = useAppActive();
  const reduceMotion = useReduceMotionEnabled();
  const machineUpdate = useEnvironmentMachineUpdate(props.environmentId);
  const [dismissedProgress, setDismissedProgress] = useState<MachineRunProgress | null>(null);

  const visibleUpdateFeedback = (() => {
    const progress = machineUpdate.runProgress;
    if (
      machineUpdate.isUpdating ||
      progress === null ||
      progress === dismissedProgress ||
      (progress.stage !== "done" && progress.stage !== "failed")
    ) {
      return null;
    }
    const hasUpdated = progress.updatedServer || progress.updatedProviders > 0;
    const machineResult: FleetUpdateRunResult = {
      updatedServers: progress.updatedServer ? 1 : 0,
      updatedProviders: progress.updatedProviders,
      updatedMachines: hasUpdated ? 1 : 0,
      failures: progress.failures,
    };
    if (progress.stage === "failed") {
      return {
        kind: "error" as const,
        headline: formatFleetUpdateResultHeadline(machineResult, messages),
        detail: progress.failures[0] ?? null,
      };
    }
    if (!hasUpdated) {
      return null;
    }
    return {
      kind: "success" as const,
      headline: formatFleetUpdateResultHeadline(machineResult, messages),
      detail: null,
    };
  })();

  const executeMachineUpdate = async () => {
    if (
      machineUpdate.isUpdating ||
      machineUpdate.anotherMachineUpdating ||
      !machineUpdate.hasUpdates
    ) {
      return;
    }
    setDismissedProgress(null);
    const result = await machineUpdate.runUpdate();
    if (result === null) return;
    if (result.failures.length > 0) {
      Dialog.alert(gt`Update failed`, result.failures.join("\n"));
    }
  };

  const handleUpdateMachine = () => {
    if (
      machineUpdate.isUpdating ||
      machineUpdate.anotherMachineUpdating ||
      !machineUpdate.hasUpdates ||
      machineUpdate.plan === null
    ) {
      return;
    }
    void Haptics.selectionAsync();
    if (machineUpdate.plan.canUpdateServer) {
      const message = formatPreSendUpdatePromptMessage(machineUpdate.plan, {
        resolve: messages,
        activeThreadBusy: props.activeThreadBusy === true,
      });
      Dialog.alert(gt`Update ${{ environment: props.machineLabel }}?`, message, [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt({ context: "verb, install an update" })`Update`,
          onPress: () => {
            void executeMachineUpdate();
          },
        },
      ]);
      return;
    }
    void executeMachineUpdate();
  };

  const health = deriveMachineHealthStatus(props.connectionState, props.serverConfig?.hostPressure);
  const mobileHost = useMobileHostState();
  const isLocalMobileHost = props.environmentId === mobileHost.config.environmentId;
  const deviceMonitor = useDeviceSystemMonitor(isLocalMobileHost && props.active && appActive);
  const canOperateTerminal = useEnvironmentScope(props.environmentId, AuthTerminalOperateScope);
  const monitor = useSystemMonitor(
    props.environmentId,
    !isLocalMobileHost && props.active && appActive && health.isConnected && canOperateTerminal,
  );
  const liveHostResources = useEnvironmentQuery(
    !isLocalMobileHost && props.active && appActive && health.isConnected
      ? serverEnvironment.liveHostResources({ environmentId: props.environmentId, input: {} })
      : null,
  );

  // When offline, surface any cached sticky monitor samples (marked stale) rather than blanking.
  const cachedOfflineSamples: readonly SystemMonitorSample[] =
    !isLocalMobileHost && !health.isConnected && monitor.samples.length === 0
      ? (peekSystemMonitorState(props.environmentId)?.samples ?? [])
      : [];
  const samples = isLocalMobileHost
    ? deviceMonitor.samples
    : monitor.samples.length > 0
      ? monitor.samples
      : cachedOfflineSamples;
  const latest = samples.at(-1) ?? null;
  const isStaleOffline = !isLocalMobileHost && !health.isConnected && latest !== null;

  const clock = useSystemMonitorDisplayClock({
    environmentKey: props.environmentId,
    newestSampleMs: latest?.t ?? 0,
    active: props.active && (isLocalMobileHost || health.isConnected) && appActive,
    paused: false,
    scrubbing: false,
    reduceMotion,
  });

  const summary = useMemo(
    () => (latest !== null ? buildMachinePerformanceSummary(latest) : null),
    [latest],
  );
  const fallbackMetrics = useMemo(
    () =>
      liveHostResources.data !== null
        ? buildHostResourcesFallbackMetrics(liveHostResources.data)
        : null,
    [liveHostResources.data],
  );
  const pressure = useMemo(
    () => (health.isConnected ? summarizeHostPressure(props.serverConfig?.hostPressure) : null),
    [health.isConnected, props.serverConfig?.hostPressure],
  );

  const cpuSeries = useMemo<readonly SystemMonitorChartSeries[]>(
    () => [
      {
        id: "popover-cpu",
        color: palette.devices.cpu.line,
        fillOpacity: palette.devices.cpu.fillTopOpacity,
        samples: samples.map((s) => ({ t: s.t, value: s.cpu.total })),
      },
    ],
    [palette.devices.cpu.fillTopOpacity, palette.devices.cpu.line, samples],
  );
  const memSeries = useMemo<readonly SystemMonitorChartSeries[]>(
    () => [
      {
        id: "popover-mem",
        color: palette.devices.mem.line,
        fillOpacity: palette.devices.mem.fillTopOpacity,
        samples: samples.map((s) => ({
          t: s.t,
          value: s.mem.total > 0 ? (100 * s.mem.used) / s.mem.total : 0,
        })),
      },
    ],
    [palette.devices.mem.fillTopOpacity, palette.devices.mem.line, samples],
  );
  const diskSeries = useMemo<readonly SystemMonitorChartSeries[]>(
    () => [
      {
        id: "popover-disk",
        color: palette.devices.disk.line,
        fillOpacity: palette.devices.disk.fillTopOpacity,
        samples: samples.map((s) => ({ t: s.t, value: s.disk.active })),
      },
    ],
    [palette.devices.disk.fillTopOpacity, palette.devices.disk.line, samples],
  );
  const secondaryChart = useMemo(() => {
    if (summary?.secondary.kind === "gpu") {
      return {
        series: [
          {
            id: "popover-gpu",
            color: palette.devices.gpu.line,
            fillOpacity: palette.devices.gpu.fillTopOpacity,
            samples: samples.map((s) => ({ t: s.t, value: primaryGpuOf(s)?.util ?? null })),
          },
        ] as readonly SystemMonitorChartSeries[],
        maxValue: 100,
      };
    }
    let peak = 0;
    const downSamples = samples.map((s) => {
      if (s.net.down > peak) peak = s.net.down;
      return { t: s.t, value: s.net.down };
    });
    const upSamples = samples.map((s) => {
      if (s.net.up > peak) peak = s.net.up;
      return { t: s.t, value: s.net.up };
    });
    return {
      series: [
        {
          id: "popover-net-down",
          color: palette.devices.net.line,
          fillOpacity: palette.devices.net.fillTopOpacity,
          samples: downSamples,
        },
        {
          id: "popover-net-up",
          color: palette.devices.net.secondaryLine,
          dashed: true,
          fillOpacity: 0,
          strokeWidth: 1.2,
          samples: upSamples,
        },
      ] as readonly SystemMonitorChartSeries[],
      maxValue: updateRateScaleWithHysteresis(null, peak),
    };
  }, [
    palette.devices.gpu.fillTopOpacity,
    palette.devices.gpu.line,
    palette.devices.net.fillTopOpacity,
    palette.devices.net.line,
    palette.devices.net.secondaryLine,
    samples,
    summary?.secondary.kind,
  ]);

  const primaryColor = colors["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const primaryTextColor = colors["--color-primary-text"] ?? primaryColor;
  const prominentActionColor = colors["--color-prominent-action"] ?? primaryColor;
  const prominentActionFg = colors["--color-prominent-action-foreground"] ?? "#FFFFFF";
  const tileBg = isDark ? "rgba(8, 10, 18, 0.36)" : "rgba(15, 23, 42, 0.045)";
  const tileBorder = isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.09)";
  const trackColor = isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.10)";
  const dividerColor = isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(15, 23, 42, 0.10)";
  const pressedFill = isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(0, 0, 0, 0.06)";
  const highlightFill = isDark ? "rgba(255, 255, 255, 0.18)" : "rgba(0, 0, 0, 0.09)";
  const accentFill = themeColorWithAlpha(primaryColor, isDark ? 0.2 : 0.12);
  const accentBorder = themeColorWithAlpha(primaryColor, isDark ? 0.36 : 0.24);
  const statusDotColor = machineHealthDotColor(health.tone, scheme);

  const statusBadgeLabel = (() => {
    if (isLocalMobileHost) {
      if (latest !== null) return gt`Live`;
      if (deviceMonitor.supported) return gt`Connecting…`;
      return gt({ context: "connection status" })`Connected`;
    }
    if (!health.isConnected) {
      if (props.connectionState === "reconnecting") return gt`Reconnecting…`;
      if (props.connectionState === "connecting") return gt`Connecting…`;
      if (props.connectionState === "error") return gt`Connection failed`;
      return gt({ context: "connection status" })`Offline`;
    }
    if (health.pressureLevel !== "none") return gt`High load`;
    if (monitor.status === "live" && latest !== null) {
      return monitor.phase === "reconnecting" ? gt`Reconnecting…` : gt`Live`;
    }
    if (canOperateTerminal && monitor.status === "starting") return gt`Connecting…`;
    return gt({ context: "connection status" })`Connected`;
  })();

  const headerSubtitle = (() => {
    if (summary !== null) {
      return [
        summary.osLabel,
        summary.uptimeLabel ? gt`Up ${{ uptime: summary.uptimeLabel }}` : null,
      ]
        .filter((part): part is string => part !== null)
        .join(" · ");
    }
    const platformLabel = formatPlatformFallbackLabel(props.serverConfig?.environment.platform);
    const coresLabel =
      fallbackMetrics?.cpu && fallbackMetrics.cpu.cores > 0
        ? gt`${plural(
            { count: fallbackMetrics.cpu.cores },
            {
              one: part`${{ count: fallbackMetrics.cpu.cores }} core`,
              other: part`${{ count: fallbackMetrics.cpu.cores }} cores`,
            },
          )}`
        : null;
    return [platformLabel, coresLabel].filter((part): part is string => part !== null).join(" · ");
  })();

  const startingCaption =
    isLocalMobileHost && deviceMonitor.supported && latest === null
      ? gt`Reading device stats…`
      : !isLocalMobileHost &&
          health.isConnected &&
          canOperateTerminal &&
          monitor.status === "starting"
        ? monitor.phase === "installing" && monitor.progress !== null
          ? gt`Installing the system monitor… ${{ percent: Math.round(monitor.progress * 100) }}%`
          : gt`Loading live graphs…`
        : null;

  const hasFallbackGauges =
    fallbackMetrics !== null &&
    (fallbackMetrics.cpu !== null ||
      fallbackMetrics.memory !== null ||
      fallbackMetrics.disk !== null);

  const diskDetail =
    summary !== null
      ? (summary.disk.rateLabel ??
        (summary.disk.idleVolumeFreeBytes !== null
          ? gt`${{ free: formatSystemBytes(summary.disk.idleVolumeFreeBytes) }} free`
          : "0 B/s"))
      : "";

  return (
    <View style={{ width: props.width }} className="gap-2.5 p-3">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <View
            className="size-8 shrink-0 items-center justify-center rounded-xl"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: tileBorder,
            }}
          >
            <SymbolView
              name={ENVIRONMENT_MACHINE_SYMBOLS[props.machineKind]}
              size={16}
              tintColorClassName="accent-foreground"
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={1}>
              {props.machineLabel}
            </Text>
            {headerSubtitle ? (
              <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                {headerSubtitle}
              </Text>
            ) : null}
          </View>
        </View>

        <View
          className="shrink-0 flex-row items-center gap-1.5 rounded-full px-2 py-0.5"
          style={{
            backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tileBorder,
          }}
        >
          <View className="size-1.5 rounded-full" style={{ backgroundColor: statusDotColor }} />
          <Text className="text-[11px] font-t3-medium text-foreground-muted" numberOfLines={1}>
            {statusBadgeLabel}
          </Text>
        </View>
      </View>

      {pressure !== null ? <PressureBanner pressure={pressure} isDark={isDark} /> : null}

      {summary !== null ? (
        <View className="gap-2" style={isStaleOffline ? { opacity: 0.72 } : undefined}>
          <View className="flex-row gap-2">
            <MetricSparklineTile
              title={gt`CPU`}
              primary={summary.cpu.primary}
              numericPrimary={summary.cpu.percent}
              detail={summary.cpu.detail}
              accentColor={palette.devices.cpu.line}
              series={cpuSeries}
              maxValue={100}
              clock={isStaleOffline ? null : clock}
              tileBg={tileBg}
              tileBorder={tileBorder}
              trackColor={trackColor}
            />
            <MetricSparklineTile
              title={gt`Memory`}
              primary={summary.memory.primary}
              numericPrimary={summary.memory.percent}
              detail={summary.memory.detail}
              accentColor={palette.devices.mem.line}
              series={memSeries}
              maxValue={100}
              clock={isStaleOffline ? null : clock}
              tileBg={tileBg}
              tileBorder={tileBorder}
              trackColor={trackColor}
            />
          </View>

          <View className="flex-row gap-2">
            <MetricSparklineTile
              title={summary.secondary.kind === "gpu" ? gt`GPU` : gt`Network`}
              primary={summary.secondary.primary}
              numericPrimary={
                summary.secondary.kind === "gpu"
                  ? summary.secondary.percent
                  : summary.secondary.down
              }
              detail={summary.secondary.detail}
              accentColor={
                summary.secondary.kind === "gpu"
                  ? palette.devices.gpu.line
                  : palette.devices.net.line
              }
              series={secondaryChart.series}
              maxValue={secondaryChart.maxValue}
              clock={isStaleOffline ? null : clock}
              vramFraction={
                summary.secondary.kind === "gpu" ? summary.secondary.vramFraction : undefined
              }
              tileBg={tileBg}
              tileBorder={tileBorder}
              trackColor={trackColor}
            />
            <MetricSparklineTile
              title={gt`Disk`}
              primary={summary.disk.primary}
              numericPrimary={summary.disk.percent}
              detail={diskDetail}
              accentColor={palette.devices.disk.line}
              series={diskSeries}
              maxValue={100}
              clock={isStaleOffline ? null : clock}
              tileBg={tileBg}
              tileBorder={tileBorder}
              trackColor={trackColor}
            />
          </View>

          {summary.battery !== null ? (
            <BatteryPowerStrip
              battery={summary.battery}
              palette={palette}
              isDark={isDark}
              tileBg={tileBg}
              tileBorder={tileBorder}
              trackColor={trackColor}
            />
          ) : null}

          {isStaleOffline ? (
            <Text className="text-center text-[11px] text-foreground-muted">
              {gt`Last known stats · Offline`}
            </Text>
          ) : null}
        </View>
      ) : hasFallbackGauges && fallbackMetrics !== null ? (
        <View className="gap-2">
          <View
            className="gap-2.5 rounded-xl px-3 py-2.5"
            style={{
              backgroundColor: tileBg,
              borderWidth: 1,
              borderColor: tileBorder,
              opacity: health.isConnected ? 1 : 0.72,
            }}
          >
            {fallbackMetrics.cpu !== null ? (
              <FallbackMeterRow
                label={gt`CPU`}
                percentText={`${fallbackMetrics.cpu.percent}%`}
                numericPercent={fallbackMetrics.cpu.percent}
                detail={
                  fallbackMetrics.cpu.cores > 0
                    ? gt`${plural(
                        { count: fallbackMetrics.cpu.cores },
                        {
                          one: part`${{ count: fallbackMetrics.cpu.cores }} core`,
                          other: part`${{ count: fallbackMetrics.cpu.cores }} cores`,
                        },
                      )}`
                    : ""
                }
                fraction={fallbackMetrics.cpu.fraction}
                color={palette.devices.cpu.line}
                trackColor={trackColor}
              />
            ) : null}
            {fallbackMetrics.memory !== null ? (
              <FallbackMeterRow
                label={gt`Memory`}
                percentText={`${fallbackMetrics.memory.percent}%`}
                numericPercent={fallbackMetrics.memory.percent}
                detail={fallbackMetrics.memory.summary}
                fraction={fallbackMetrics.memory.fraction}
                color={palette.devices.mem.line}
                trackColor={trackColor}
              />
            ) : null}
            {fallbackMetrics.disk !== null ? (
              <FallbackMeterRow
                label={gt`Disk`}
                percentText={`${fallbackMetrics.disk.percent}%`}
                numericPercent={fallbackMetrics.disk.percent}
                detail={gt`${{ free: formatSystemBytes(fallbackMetrics.disk.freeBytes) }} free`}
                fraction={fallbackMetrics.disk.fraction}
                color={palette.devices.disk.line}
                trackColor={trackColor}
              />
            ) : null}
          </View>

          {startingCaption !== null ? (
            <View className="flex-row items-center justify-center gap-1.5 py-0.5">
              <AppActivityIndicator size="small" />
              <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                {startingCaption}
              </Text>
            </View>
          ) : !health.isConnected ? (
            <Text className="text-center text-[11px] text-foreground-muted">
              {gt`Last known stats · Offline`}
            </Text>
          ) : null}
        </View>
      ) : !isLocalMobileHost && !health.isConnected ? (
        <View
          className="flex-row items-center gap-2.5 rounded-xl px-3 py-3"
          style={{ backgroundColor: tileBg, borderWidth: 1, borderColor: tileBorder }}
        >
          <SymbolView
            name="wifi.slash"
            size={16}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
            {health.isReconnecting
              ? gt`Reconnecting to ${{ machine: props.machineLabel }}…`
              : gt`${{ machine: props.machineLabel }} is offline.`}
          </Text>
        </View>
      ) : startingCaption !== null || (!isLocalMobileHost && liveHostResources.isPending) ? (
        <View
          className="flex-row items-center justify-center gap-2 rounded-xl px-3 py-4"
          style={{ backgroundColor: tileBg, borderWidth: 1, borderColor: tileBorder }}
        >
          <AppActivityIndicator size="small" />
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {startingCaption ?? gt`Loading live graphs…`}
          </Text>
        </View>
      ) : (
        <View
          className="rounded-xl px-3 py-3"
          style={{ backgroundColor: tileBg, borderWidth: 1, borderColor: tileBorder }}
        >
          <Text className="text-center text-xs text-foreground-muted">
            {gt`Live stats unavailable on this machine.`}
          </Text>
        </View>
      )}

      <View
        style={{
          height: StyleSheet.hairlineWidth,
          backgroundColor: dividerColor,
        }}
      />

      <View className="gap-1.5">
        {machineUpdate.isUpdating ? (
          <View
            className="flex-row items-center gap-2.5 rounded-xl px-2.5 py-2"
            style={{
              borderRadius: 13,
              borderCurve: "continuous",
              backgroundColor: accentFill,
              borderWidth: 1,
              borderColor: accentBorder,
            }}
          >
            <AppActivityIndicator size="small" color={primaryTextColor} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text
                className="text-xs font-t3-semibold"
                style={{ color: primaryTextColor }}
                numberOfLines={1}
              >
                {machineUpdate.runProgress
                  ? formatMachineRunStageLabel(
                      machineUpdate.runProgress,
                      machineUpdate.liveServerStage,
                      messages,
                    )
                  : gt`Updating ${{ machine: props.machineLabel }}…`}
              </Text>
              {machineUpdate.summary ? (
                <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                  {machineUpdate.summary}
                </Text>
              ) : null}
            </View>
          </View>
        ) : machineUpdate.hasUpdates && machineUpdate.plan !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              machineUpdate.summary
                ? gt`Update ${{ machine: props.machineLabel }}: ${{ summary: machineUpdate.summary }}`
                : gt`Update ${{ machine: props.machineLabel }}`
            }
            accessibilityState={
              machineUpdate.anotherMachineUpdating ? { disabled: true } : undefined
            }
            disabled={machineUpdate.anotherMachineUpdating}
            onPress={handleUpdateMachine}
            style={({ pressed }) => ({
              minHeight: 44,
              borderRadius: 13,
              borderCurve: "continuous",
              flexDirection: "row",
              alignItems: "center",
              gap: 9,
              paddingHorizontal: 11,
              paddingVertical: 8,
              borderWidth: 1,
              borderColor: accentBorder,
              opacity: machineUpdate.anotherMachineUpdating ? 0.55 : 1,
              backgroundColor: pressed ? pressedFill : accentFill,
            })}
          >
            <SymbolView
              name="arrow.up.circle"
              size={16}
              tintColor={primaryTextColor}
              type="monochrome"
            />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
                {machineUpdate.updateCount > 1 ? gt`Updates available` : gt`Update available`}
              </Text>
              {machineUpdate.summary ? (
                <Text className="text-[11px] text-foreground-muted" numberOfLines={2}>
                  {machineUpdate.summary}
                </Text>
              ) : null}
              {machineUpdate.anotherMachineUpdating ? (
                <Text className="text-[10px] text-foreground-muted" numberOfLines={1}>
                  {gt`Another environment is updating…`}
                </Text>
              ) : null}
            </View>
            <View
              className="shrink-0 rounded-full px-2.5 py-1"
              style={{ backgroundColor: prominentActionColor }}
            >
              <Text
                className="text-[11px] font-t3-semibold"
                style={{ color: prominentActionFg }}
                numberOfLines={1}
              >
                {gt({ context: "verb, install an update" })`Update`}
              </Text>
            </View>
          </Pressable>
        ) : null}

        {!machineUpdate.isUpdating && visibleUpdateFeedback !== null ? (
          <View
            className="flex-row items-center gap-2 rounded-xl px-2.5 py-2"
            style={{
              borderRadius: 13,
              borderCurve: "continuous",
              backgroundColor:
                visibleUpdateFeedback.kind === "error"
                  ? isDark
                    ? "rgba(248, 113, 113, 0.14)"
                    : "rgba(220, 38, 38, 0.10)"
                  : isDark
                    ? "rgba(52, 211, 153, 0.14)"
                    : "rgba(5, 150, 105, 0.10)",
              borderWidth: 1,
              borderColor:
                visibleUpdateFeedback.kind === "error"
                  ? isDark
                    ? "rgba(248, 113, 113, 0.34)"
                    : "rgba(220, 38, 38, 0.28)"
                  : isDark
                    ? "rgba(52, 211, 153, 0.30)"
                    : "rgba(5, 150, 105, 0.24)",
            }}
          >
            <SymbolView
              name={
                visibleUpdateFeedback.kind === "error"
                  ? "exclamationmark.circle"
                  : "checkmark.circle"
              }
              size={14}
              tintColor={
                visibleUpdateFeedback.kind === "error"
                  ? isDark
                    ? "#f87171"
                    : "#dc2626"
                  : isDark
                    ? "#34d399"
                    : "#059669"
              }
              type="monochrome"
            />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-[11px] font-t3-semibold text-foreground" numberOfLines={2}>
                {visibleUpdateFeedback.headline}
              </Text>
              {visibleUpdateFeedback.detail ? (
                <Text className="text-[10px] text-foreground-muted" numberOfLines={2}>
                  {visibleUpdateFeedback.detail}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Dismiss message`}
              hitSlop={8}
              onPress={() => {
                setDismissedProgress(machineUpdate.runProgress);
                if (!machineUpdate.anotherMachineUpdating) {
                  clearFleetUpdateFeedback();
                }
              }}
              className="size-6 items-center justify-center active:opacity-60"
            >
              <SymbolView name="xmark" size={12} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>
        ) : null}

        {!health.isConnected ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Reconnect`}
            onPress={props.onReconnect}
            style={({ pressed }) => ({
              minHeight: 40,
              borderRadius: 13,
              borderCurve: "continuous",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderWidth: 1,
              borderColor: accentBorder,
              backgroundColor:
                props.highlightedKey === ACTION_KEY_RECONNECT
                  ? highlightFill
                  : pressed
                    ? pressedFill
                    : accentFill,
            })}
          >
            <SymbolView
              name="arrow.clockwise"
              size={14}
              tintColor={primaryTextColor}
              type="monochrome"
            />
            <Text className="text-xs font-t3-semibold" style={{ color: primaryTextColor }}>
              {gt`Reconnect`}
            </Text>
          </Pressable>
        ) : null}

        {props.canMoveThread ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Move thread to another machine`}
            onPress={props.onMoveThread}
            style={({ pressed }) => ({
              minHeight: 40,
              borderRadius: 13,
              borderCurve: "continuous",
              flexDirection: "row",
              alignItems: "center",
              gap: 9,
              paddingHorizontal: 11,
              paddingVertical: 8,
              borderWidth: 1,
              borderColor: accentBorder,
              backgroundColor:
                props.highlightedKey === ACTION_KEY_MOVE_THREAD
                  ? highlightFill
                  : pressed
                    ? pressedFill
                    : accentFill,
            })}
          >
            <SymbolView
              name="arrow.left.arrow.right"
              size={14}
              tintColor={primaryTextColor}
              type="monochrome"
            />
            <Text
              className="min-w-0 flex-1 text-xs font-t3-semibold"
              style={{ color: primaryTextColor }}
              numberOfLines={1}
            >
              {gt`Move thread to another machine`}
            </Text>
            <SymbolView
              name="chevron.right"
              size={12}
              tintColor={primaryTextColor}
              type="monochrome"
            />
          </Pressable>
        ) : null}

        {props.onWatchDesktopScreen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Watch PC screen`}
            accessibilityState={!health.isConnected ? { disabled: true } : undefined}
            disabled={!health.isConnected}
            onPress={props.onWatchDesktopScreen}
            style={({ pressed }) => ({
              minHeight: 38,
              borderRadius: 13,
              borderCurve: "continuous",
              flexDirection: "row",
              alignItems: "center",
              gap: 9,
              paddingHorizontal: 11,
              paddingVertical: 7,
              opacity: health.isConnected ? 1 : 0.45,
              backgroundColor:
                props.highlightedKey === ACTION_KEY_WATCH_DESKTOP
                  ? highlightFill
                  : pressed
                    ? pressedFill
                    : "transparent",
            })}
          >
            <SymbolView
              name="desktopcomputer"
              size={14}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text
              className="min-w-0 flex-1 text-xs font-t3-medium text-foreground"
              numberOfLines={1}
            >
              {gt`Watch PC screen`}
            </Text>
            <SymbolView
              name="chevron.right"
              size={12}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </Pressable>
        ) : null}

        {props.onOpenParsec ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Open in Parsec`}
            onPress={props.onOpenParsec}
            style={({ pressed }) => ({
              minHeight: 38,
              borderRadius: 13,
              borderCurve: "continuous",
              flexDirection: "row",
              alignItems: "center",
              gap: 9,
              paddingHorizontal: 11,
              paddingVertical: 7,
              backgroundColor:
                props.highlightedKey === ACTION_KEY_OPEN_PARSEC
                  ? highlightFill
                  : pressed
                    ? pressedFill
                    : "transparent",
            })}
          >
            <SymbolView
              name="play"
              size={14}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text
              className="min-w-0 flex-1 text-xs font-t3-medium text-foreground"
              numberOfLines={1}
            >
              {gt`Open in Parsec`}
            </Text>
            <SymbolView
              name="arrow.up.right"
              size={12}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open System Monitor`}
          onPress={props.onOpenSystemMonitor}
          style={({ pressed }) => ({
            minHeight: 38,
            borderRadius: 13,
            borderCurve: "continuous",
            flexDirection: "row",
            alignItems: "center",
            gap: 9,
            paddingHorizontal: 11,
            paddingVertical: 7,
            backgroundColor:
              props.highlightedKey === ACTION_KEY_SYSTEM_MONITOR
                ? highlightFill
                : pressed
                  ? pressedFill
                  : "transparent",
          })}
        >
          <SymbolView
            name="chart.bar.xaxis"
            size={14}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
          <Text className="min-w-0 flex-1 text-xs font-t3-medium text-foreground" numberOfLines={1}>
            {gt`Open System Monitor`}
          </Text>
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </Pressable>
      </View>
    </View>
  );
}
