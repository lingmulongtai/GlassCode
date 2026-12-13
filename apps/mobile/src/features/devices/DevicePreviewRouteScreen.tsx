import { SheetCloseButton } from "../../components/ui/SheetHeader";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import {
  deviceToolVersionLabels,
  deviceToolUpdateOwnership,
  deviceToolUpdatePolicy,
} from "@t3tools/client-runtime/state/device";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { msg, T, useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import * as Haptics from "expo-haptics";
import { Accelerometer } from "expo-sensors";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { GLASS_MORPH_CONSTANTS } from "../../components/ui/glassMorph";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import { AppBar } from "../../components/ui/AppBar";
import { m } from "../../i18n/messages";
import { useBarOverlap } from "../../components/ui/useBarInset";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useAppForeground, useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { deriveBottomControlInsets } from "../../lib/reserved-regions";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { uuidv4 } from "../../lib/uuid";
import { deviceEnvironment, useDeviceHubAccess } from "../../state/device";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { DeviceStreamWebView, type DeviceStreamRef } from "./DeviceStreamWebView";
import {
  selectedThreadDevicePreview,
  threadDevicePreviews,
  type ThreadDevicePreview,
} from "./threadDevicePreviews";
import { createShakeDetector } from "./shakeDetector";

const OVERLAY_ENTERING = FadeIn.duration(160).reduceMotion(ReduceMotion.System);
const OVERLAY_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);
const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);
const DEVICE_BAR_MARGIN_X = 12;
const DEVICE_BAR_CORNER_RADIUS = 24;
const DEVICE_BAR_MOTION = {
  openSpring: {
    ...GLASS_MORPH_CONSTANTS.openSpring,
    reduceMotion: ReduceMotion.Never,
  },
  closeSpring: {
    ...GLASS_MORPH_CONSTANTS.closeSpring,
    reduceMotion: ReduceMotion.Never,
  },
} as const;

type DevicePreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly deviceKey?: string;
}>;

export function DevicePreviewRouteScreen({ route }: DevicePreviewRouteScreenProps) {
  const navigation = useNavigation();
  const onClose = () => navigation.goBack();
  const { environmentId, threadId } = route.params;
  const isBlankLink = environmentId.trim().length === 0 || threadId.trim().length === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops a deep-linked route with a blank environment or thread off the navigator
  useEffect(() => {
    if (isBlankLink) onClose();
  }, [isBlankLink, onClose]);
  if (isBlankLink) return null;
  return (
    <DevicePreviewScreen
      environmentId={EnvironmentId.make(environmentId)}
      threadId={ThreadId.make(threadId)}
      initialDeviceKey={route.params.deviceKey}
      onClose={onClose}
    />
  );
}

export function DevicePreviewScreen({
  environmentId,
  threadId,
  onClose,
  onMaximize,
  initialDeviceKey,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onClose: () => void;
  readonly onMaximize?: (deviceKey: string | null) => void;
  readonly initialDeviceKey?: string;
}) {
  const embedded = onMaximize !== undefined;
  const insets = useSafeAreaInsets();
  // In a pane the stream sits below the pane's bar, which content otherwise slides under.
  const barOverlap = useBarOverlap();
  // NativeColumnContent already insets the sides, so only a book fold moves the hidden-controls pill.
  const handleBounds = deriveBottomControlInsets(useNativeColumnLayoutMetrics());
  const { themeVariables } = useAppearancePreferences();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const [selectedKey, setSelectedKey] = useState<string | null>(initialDeviceKey ?? null);
  const [inputConnected, setInputConnected] = useState(false);
  const gt = useGT();
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [shuttingDown, setShuttingDown] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const retryHost = useAtomCommand(deviceEnvironment.list);
  const shutdown = useAtomCommand(deviceEnvironment.shutdown, { reportFailure: false });
  const streamRef = useRef<DeviceStreamRef>(null);
  const state = useEnvironmentQuery(deviceEnvironment.state({ environmentId, input: {} }));
  const previews = threadDevicePreviews(state.data, threadId);
  const preview = selectedThreadDevicePreview(previews, selectedKey);
  const onInputConnected = async (connected: boolean) => {
    setInputConnected(connected);
    if (!connected) setControlsVisible(true);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the focused route through the navigator once the thread has no device previews
  useEffect(() => {
    if (focused && state.data !== null && previews.length === 0) onClose();
  }, [focused, state.data, previews.length, onClose]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the Accelerometer while focused to toggle controls on a shake
  useEffect(() => {
    if (!focused || !foreground || embedded) return;
    const shaken = createShakeDetector();
    Accelerometer.setUpdateInterval(50);
    const subscription = Accelerometer.addListener((sample) => {
      if (!shaken({ ...sample, timestamp: sample.timestamp * 1000 })) return;
      void Haptics.selectionAsync();
      setControlsVisible((visible) => !visible);
    });
    return () => subscription.remove();
  }, [focused, foreground, embedded]);
  useHardwareBack(!controlsVisible, () => {
    setControlsVisible(true);
    return true;
  });

  const shutDownDevice = async () => {
    if (!preview || shuttingDown) return;
    setShuttingDown(true);
    const result = await shutdown({
      environmentId,
      input: {
        hostId: preview.session.hostId,
        deviceId: preview.session.deviceId,
        platform: preview.session.platform,
      },
    }).finally(() => setShuttingDown(false));
    if (result._tag === "Failure") {
      Dialog.alert(m(msg("Could not shut down device")), String(Cause.squash(result.cause)));
    }
  };

  const controls: AppBarMenuItem[] = [
    ...(state.data?.hosts
      .filter(
        (host) =>
          state.data?.supportsHostRetry && state.data.hostStatuses[host.id]?.status === "failed",
      )
      .map((host) => ({
        id: `retry-${host.id}`,
        title: gt("Retry {host}", { host: host.label }),
        icon: "arrow.clockwise" as const,
        onPress: () => {
          void retryHost({ environmentId, input: { retryHostId: host.id } });
        },
      })) ?? []),
    ...(state.data?.supportsToolInspection
      ? [
          {
            id: "check-device-tools",
            title: gt("Check device tool versions"),
            icon: "arrow.clockwise" as const,
            onPress: () => {
              void retryHost({ environmentId, input: { inspectOnly: true } });
            },
          },
        ]
      : []),
    {
      id: "device-tools",
      title: gt("Device tool versions"),
      icon: "info.circle",
      onPress: () =>
        Dialog.alert(
          m(msg("Device tool versions")),
          m(deviceToolUpdateOwnership) +
            "\n\n" +
            deviceToolUpdatePolicy(
              state.data?.hosts.find((host) => host.id === preview?.session.hostId)?.tools,
              m,
            ) +
            "\n\n" +
            deviceToolVersionLabels(
              state.data?.hosts.find((host) => host.id === preview?.session.hostId)?.tools,
              m,
            ).join("\n") +
            "\n" +
            (state.data?.hosts.find((host) => host.id === preview?.session.hostId)
              ?.toolInspectionError ??
              state.data?.hostStatuses[preview?.session.hostId ?? ""]?.detail ??
              ""),
        ),
    },
    {
      id: "reload",
      title: gt("Reload stream"),
      icon: "arrow.clockwise" as const,
      disabled: !preview || shuttingDown,
      onPress: () => {
        setInputConnected(false);
        setStreamAttempt((attempt) => attempt + 1);
      },
    },
    ...(preview?.session.platform === "android"
      ? [
          {
            id: "back",
            title: gt("Back", { $context: "Android back button" }),
            icon: "arrow.left",
            disabled: !inputConnected,
            onPress: () => streamRef.current?.back(),
          },
        ]
      : []),
    {
      id: "app-switcher",
      title: gt("App switcher"),
      icon: "square.on.square",
      disabled: !inputConnected,
      onPress: () => streamRef.current?.appSwitcher(),
    },
    ...(preview?.session.platform === "ios"
      ? [
          {
            id: "rotate",
            title: gt("Rotate device"),
            icon: "arrow.clockwise" as const,
            disabled: !inputConnected,
            onPress: () => streamRef.current?.rotate(),
          },
        ]
      : []),
    {
      id: "shutdown",
      title: shuttingDown ? gt("Shutting down…") : gt("Shut down device"),
      icon: "power",
      disabled: !preview || shuttingDown,
      onPress: () => void shutDownDevice(),
    },
  ];
  const pressHome = () => streamRef.current?.home();
  const menuItems: AppBarMenuItem[] = [
    ...(previews.length > 1
      ? [
          {
            id: "devices",
            title: gt("Devices", { $context: "device list heading" }),
            inline: true,
            items: previews.map((device) => ({
              id: device.key,
              title: device.name,
              subtitle: device.description,
              selected: device.key === preview?.key,
              onPress: () => setSelectedKey(device.key),
            })),
          },
        ]
      : []),
    ...controls,
  ];
  return (
    <View className="flex-1" style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}>
      {embedded ? (
        <>
          <AppBar
            title={preview?.name ?? gt("Devices", { $context: "screen title" })}
            actions={[
              {
                accessibilityLabel: gt("Home", { $context: "device home button" }),
                icon: "house",
                disabled: !inputConnected,
                onPress: pressHome,
              },
              {
                accessibilityLabel: gt("Maximize device"),
                icon: "arrow.up.left.and.arrow.down.right",
                onPress: () => onMaximize(preview?.key ?? null),
              },
            ]}
            menus={[{ title: gt("Device options"), icon: "ellipsis", items: menuItems }]}
          />
          <View style={{ height: barOverlap }} />
        </>
      ) : null}
      {preview && focused && foreground ? (
        <OpenDevicePreview
          key={`${preview.key}:${streamAttempt}`}
          environmentId={environmentId}
          preview={preview}
          streamRef={streamRef}
          onInputConnected={onInputConnected}
        />
      ) : (
        <View className="flex-1 items-center justify-center gap-4 px-6">
          {state.error ? (
            <>
              <AppText selectable className="text-center text-sm text-foreground-muted">
                {state.error}
              </AppText>
              <View className="items-center">
                <Button label={gt("Retry")} tone="secondary" onPress={state.refresh} />
              </View>
            </>
          ) : focused && foreground ? (
            <AppActivityIndicator color={themeVariables["--color-icon"]} />
          ) : null}
        </View>
      )}
      {embedded ? null : Platform.OS === "android" ? (
        <AndroidDeviceControlsOverlay
          controlsVisible={controlsVisible}
          inputConnected={inputConnected}
          topInset={Math.max(insets.top, 12)}
          centerOffsetX={(handleBounds.left - handleBounds.right) / 2}
          title={preview?.name ?? gt("Devices", { $context: "screen title" })}
          menuItems={menuItems}
          onClose={onClose}
          onHideControls={() => setControlsVisible(false)}
          onShowControls={() => setControlsVisible(true)}
          onPressHome={pressHome}
        />
      ) : controlsVisible ? (
        <Animated.View
          entering={OVERLAY_ENTERING}
          exiting={OVERLAY_EXITING}
          pointerEvents="box-none"
          className="absolute inset-0"
        >
          {inputConnected ? (
            <Pressable
              accessibilityLabel={gt("Hide device controls")}
              className="absolute inset-0 bg-black/30"
              onPress={() => setControlsVisible(false)}
            />
          ) : null}
          <View className="px-3" style={{ paddingTop: Math.max(insets.top, 12) }}>
            <GlassSurface className="flex-row items-center gap-1 p-1">
              <SheetCloseButton accessibilityLabel={gt("Close device preview")} onClose={onClose} />
              <AppText numberOfLines={1} className="flex-1 text-center font-t3-medium text-base">
                {preview?.name ?? gt("Devices", { $context: "screen title" })}
              </AppText>
              <ControlPill
                accessibilityLabel={gt("Home", { $context: "device home button" })}
                icon="house"
                disabled={!inputConnected}
                onPress={pressHome}
              />
              <DeviceOptionsMenu items={menuItems} />
            </GlassSurface>
          </View>
        </Animated.View>
      ) : (
        <View
          pointerEvents="box-none"
          className="absolute self-center"
          style={{
            top: Math.max(insets.top, 12),
            transform: [{ translateX: (handleBounds.left - handleBounds.right) / 2 }],
          }}
        >
          <GlassSurface className="flex-row items-center gap-1 p-1">
            <SheetCloseButton accessibilityLabel={gt("Close device preview")} onClose={onClose} />
            <ControlPill
              accessibilityLabel={gt("Show device controls")}
              icon="chevron.down"
              onPress={() => setControlsVisible(true)}
            />
          </GlassSurface>
        </View>
      )}
    </View>
  );
}

/** Single persistent Android Liquid Glass bar that morphs its frame between pill and full bar without FadeIn or remount. */
function AndroidDeviceControlsOverlay(props: {
  readonly controlsVisible: boolean;
  readonly inputConnected: boolean;
  readonly topInset: number;
  readonly centerOffsetX: number;
  readonly title: string;
  readonly menuItems: ReadonlyArray<AppBarMenuItem>;
  readonly onClose: () => void;
  readonly onHideControls: () => void;
  readonly onShowControls: () => void;
  readonly onPressHome: () => void;
}) {
  const gt = useGT();
  const reduceMotion = useReduceMotionEnabled();
  const [hostWidth, setHostWidth] = useState(0);
  const [collapsedSize, setCollapsedSize] = useState<{
    readonly width: number;
    readonly height: number;
  }>({
    width: 96,
    height: 48,
  });

  const expandedWidth = Math.max(collapsedSize.width, hostWidth - DEVICE_BAR_MARGIN_X * 2);
  const maxCollapsedLeft = Math.max(
    DEVICE_BAR_MARGIN_X,
    hostWidth - DEVICE_BAR_MARGIN_X - collapsedSize.width,
  );
  const collapsedLeft = Math.min(
    maxCollapsedLeft,
    Math.max(DEVICE_BAR_MARGIN_X, (hostWidth - collapsedSize.width) * 0.5 + props.centerOffsetX),
  );
  const expandedLeft = DEVICE_BAR_MARGIN_X;

  const targetLeft = props.controlsVisible ? expandedLeft : collapsedLeft;
  const targetWidth = props.controlsVisible ? expandedWidth : collapsedSize.width;
  const targetHeight = Math.max(44, collapsedSize.height);
  const targetRadius = Math.min(DEVICE_BAR_CORNER_RADIUS, targetHeight * 0.5);

  const frameLeft = useSharedValue(targetLeft);
  const frameWidth = useSharedValue(targetWidth);
  const frameHeight = useSharedValue(targetHeight);
  const frameRadius = useSharedValue(targetRadius);
  const expandProgress = useSharedValue(props.controlsVisible ? 1 : 0);
  const hasMeasuredRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active device bar morph springs on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(frameLeft);
      cancelAnimation(frameWidth);
      cancelAnimation(frameHeight);
      cancelAnimation(frameRadius);
      cancelAnimation(expandProgress);
    },
    [expandProgress, frameHeight, frameLeft, frameRadius, frameWidth],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- morphs the persistent Android Liquid Glass bar geometry between collapsed pill and expanded bar
  useLayoutEffect(() => {
    if (hostWidth <= 0) return;
    frameHeight.set(targetHeight);
    frameRadius.set(targetRadius);
    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      frameLeft.set(targetLeft);
      frameWidth.set(targetWidth);
      expandProgress.set(props.controlsVisible ? 1 : 0);
      return;
    }
    if (reduceMotion) {
      cancelAnimation(frameLeft);
      cancelAnimation(frameWidth);
      frameLeft.set(targetLeft);
      frameWidth.set(targetWidth);
      expandProgress.set(
        withTiming(props.controlsVisible ? 1 : 0, {
          duration: GLASS_MORPH_CONSTANTS.reducedMotionFadeDurationMs,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      return;
    }
    const springConfig = props.controlsVisible
      ? DEVICE_BAR_MOTION.openSpring
      : DEVICE_BAR_MOTION.closeSpring;
    frameLeft.set(withSpring(targetLeft, springConfig));
    frameWidth.set(withSpring(targetWidth, springConfig));
    expandProgress.set(withSpring(props.controlsVisible ? 1 : 0, springConfig));
  }, [
    expandProgress,
    frameHeight,
    frameLeft,
    frameRadius,
    frameWidth,
    hostWidth,
    props.controlsVisible,
    reduceMotion,
    targetHeight,
    targetLeft,
    targetRadius,
    targetWidth,
  ]);

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, expandProgress.value)),
  }));
  const barStyle = useAnimatedStyle(() => {
    const w = Math.max(1, frameWidth.value);
    const h = Math.max(1, frameHeight.value);
    const r = Math.max(0, Math.min(frameRadius.value, w * 0.5, h * 0.5));
    return {
      left: frameLeft.value,
      width: w,
      height: h,
      borderRadius: r,
    };
  });
  const glassAnimatedProps = useAnimatedProps<{ cornerRadius?: number }>(() => {
    const w = Math.max(1, frameWidth.value);
    const h = Math.max(1, frameHeight.value);
    const r = Math.max(0, Math.min(frameRadius.value, w * 0.5, h * 0.5));
    return { cornerRadius: r };
  });
  const expandedContentStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, expandProgress.value)),
  }));
  const collapsedContentStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, 1 - expandProgress.value)),
  }));

  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-0"
      onLayout={(event) => {
        const nextWidth = event.nativeEvent.layout.width;
        if (nextWidth > 0 && Math.abs(nextWidth - hostWidth) >= 0.5) {
          setHostWidth(nextWidth);
        }
      }}
    >
      {props.inputConnected ? (
        <Animated.View
          pointerEvents={props.controlsVisible ? "auto" : "none"}
          style={[StyleSheet.absoluteFill, scrimStyle]}
        >
          <Pressable
            accessibilityLabel={gt("Hide device controls")}
            className="flex-1 bg-black/30"
            onPress={props.onHideControls}
          />
        </Animated.View>
      ) : null}
      {hostWidth > 0 ? (
        <AnimatedGlassSurface
          backdropChannel="beneath"
          cornerRadius={targetRadius}
          animatedProps={glassAnimatedProps}
          style={[
            {
              position: "absolute",
              top: props.topInset,
              overflow: "hidden",
            },
            barStyle,
          ]}
        >
          <Animated.View
            pointerEvents={props.controlsVisible ? "auto" : "none"}
            accessibilityElementsHidden={!props.controlsVisible}
            importantForAccessibility={props.controlsVisible ? "auto" : "no-hide-descendants"}
            className="flex-row items-center gap-1 p-1"
            style={[
              {
                position: "absolute",
                left: 0,
                top: 0,
                width: expandedWidth,
                height: targetHeight,
              },
              expandedContentStyle,
            ]}
          >
            <SheetCloseButton
              accessibilityLabel={gt("Close device preview")}
              onClose={props.onClose}
            />
            <AppText numberOfLines={1} className="flex-1 text-center font-t3-medium text-base">
              {props.title}
            </AppText>
            <ControlPill
              accessibilityLabel={gt("Home", { $context: "device home button" })}
              icon="house"
              disabled={!props.inputConnected}
              onPress={props.onPressHome}
            />
            <DeviceOptionsMenu items={props.menuItems} />
          </Animated.View>
          <Animated.View
            pointerEvents={props.controlsVisible ? "none" : "auto"}
            accessibilityElementsHidden={props.controlsVisible}
            importantForAccessibility={props.controlsVisible ? "no-hide-descendants" : "auto"}
            className="flex-row items-center gap-1 p-1"
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout;
              if (width > 0 && height > 0) {
                setCollapsedSize((current) =>
                  Math.abs(current.width - width) < 0.5 && Math.abs(current.height - height) < 0.5
                    ? current
                    : { width, height },
                );
              }
            }}
            style={[{ position: "absolute", left: 0, top: 0 }, collapsedContentStyle]}
          >
            <SheetCloseButton
              accessibilityLabel={gt("Close device preview")}
              onClose={props.onClose}
            />
            <ControlPill
              accessibilityLabel={gt("Show device controls")}
              icon="chevron.down"
              onPress={props.onShowControls}
            />
          </Animated.View>
        </AnimatedGlassSurface>
      ) : null}
    </View>
  );
}

function DeviceOptionsMenu({ items }: { readonly items: ReadonlyArray<AppBarMenuItem> }) {
  const gt = useGT();
  return (
    <Menu
      actions={menuActionsFromAppBarItems(items)}
      isAnchoredToRight
      title={gt("Device options")}
      onPressAction={({ nativeEvent }) => {
        const action = findAppBarMenuItem(items, nativeEvent.event);
        if (action && !action.disabled) action.onPress();
      }}
    >
      <ControlPill icon="ellipsis" accessibilityLabel={gt("Device options")} />
    </Menu>
  );
}

function OpenDevicePreview({
  environmentId,
  preview,
  streamRef,
  onInputConnected,
}: {
  readonly environmentId: EnvironmentId;
  readonly preview: ThreadDevicePreview;
  readonly streamRef: RefObject<DeviceStreamRef | null>;
  readonly onInputConnected: (connected: boolean) => Promise<void>;
}) {
  const { session } = preview;
  const { themeVariables } = useAppearancePreferences();
  const gt = useGT();
  const [viewer] = useState(uuidv4);
  const { access, error, refresh } = useDeviceHubAccess(environmentId, session.hostId, viewer);
  const onUnauthorized = async () => refresh();
  return access ? (
    <DeviceStreamWebView
      ref={streamRef}
      access={access}
      platform={session.platform}
      deviceId={session.deviceId}
      serveSimOnly={preview.serveSimOnly}
      colors={{
        background: themeVariables["--color-sheet-solid"],
        foreground: themeVariables["--color-foreground"],
        muted: themeVariables["--color-foreground-muted"],
        buttonBackground: themeVariables["--color-secondary"],
        buttonForeground: themeVariables["--color-secondary-foreground"],
        buttonBorder: themeVariables["--color-secondary-border"],
      }}
      onUnauthorized={onUnauthorized}
      onInputConnected={onInputConnected}
    />
  ) : (
    <View className="flex-1 items-center justify-center gap-4 px-6">
      {error ? (
        <>
          <AppText selectable className="text-center text-sm text-foreground-muted">
            {error}
          </AppText>
          <View className="items-center">
            <Button label={gt("Retry")} tone="secondary" onPress={refresh} />
          </View>
        </>
      ) : (
        <>
          <AppActivityIndicator color={themeVariables["--color-icon"]} />
          <AppText className="text-sm text-foreground-muted">
            <T>Connecting to device...</T>
          </AppText>
        </>
      )}
    </View>
  );
}
