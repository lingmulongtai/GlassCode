import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useAppForeground } from "../../lib/appState";
import { deviceEnvironment } from "../../state/device";
import { useEnvironmentQuery } from "../../state/query";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { DeviceMockupFrame } from "./DeviceMockupFrame";
import type { DeviceStreamRef } from "./DeviceStreamWebView";
import {
  DeviceViewerBottomBar,
  DeviceViewerTopBar,
  OpenDeviceStream,
  useDeviceFramePreference,
  useDeviceViewerMenuItems,
} from "./DeviceViewerChrome";
import {
  DEFAULT_DEVICE_ASPECT,
  FULL_VIDEO_CORNER_RADIUS,
  FULL_VIDEO_GAP_Y,
  FULL_VIDEO_INSET_X,
  normalizeDeviceAspect,
} from "./deviceFloatLayout";
import { deviceFloatStore, deviceFloatThreadKey } from "./deviceFloatState";
import { selectedThreadDevicePreview, threadDevicePreviews } from "./threadDevicePreviews";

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
  onReturnToPip,
  initialDeviceKey,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onClose: () => void;
  readonly onMaximize?: (deviceKey: string | null) => void;
  readonly onReturnToPip?: () => void;
  readonly initialDeviceKey?: string;
}) {
  const embedded = onMaximize !== undefined;
  const insets = useSafeAreaInsets();
  const barOverlap = useBarOverlap();
  const { themeVariables } = useAppearancePreferences();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const [selectedKey, setSelectedKey] = useState<string | null>(initialDeviceKey ?? null);
  const [inputConnected, setInputConnected] = useState(false);
  const [aspect, setAspect] = useState(DEFAULT_DEVICE_ASPECT);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const deviceFrame = useDeviceFramePreference();
  const gt = useGT();
  const [streamAttempt, setStreamAttempt] = useState(0);
  const streamRef = useRef<DeviceStreamRef>(null);
  const state = useEnvironmentQuery(deviceEnvironment.state({ environmentId, input: {} }));
  const previews = threadDevicePreviews(state.data, threadId);
  const preview = selectedThreadDevicePreview(previews, selectedKey);
  const onInputConnected = async (connected: boolean) => {
    setInputConnected(connected);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- suppresses the floating small window while the tablet inspector pane shows this thread's device
  useEffect(() => {
    if (!embedded || !focused) return;
    return deviceFloatStore.registerEmbedded(deviceFloatThreadKey(environmentId, threadId));
  }, [embedded, focused, environmentId, threadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the focused route through the navigator once the thread has no device previews
  useEffect(() => {
    if (focused && state.data !== null && previews.length === 0) onClose();
  }, [focused, state.data, previews.length, onClose]);

  const menuItems = useDeviceViewerMenuItems({
    environmentId,
    stateData: state.data,
    previews,
    preview,
    inputConnected,
    streamRef,
    onSelectKey: setSelectedKey,
    onReloadStream: () => {
      setInputConnected(false);
      setStreamAttempt((attempt) => attempt + 1);
    },
    includeHardwareKeysInMenu: embedded,
    deviceFrame,
  });

  const title = preview?.name ?? gt({ context: "screen title" })`Devices`;
  const streamContent =
    preview && focused && foreground ? (
      <DeviceMockupFrame
        enabled={deviceFrame.enabled}
        finish={deviceFrame.finish}
        platform={preview.session.platform}
        deviceName={preview.name}
        aspect={aspect}
        containerWidth={viewportSize.width}
        containerHeight={viewportSize.height}
      >
        <OpenDeviceStream
          key={`${preview.key}:${streamAttempt}`}
          environmentId={environmentId}
          preview={preview}
          streamRef={streamRef}
          onInputConnected={onInputConnected}
          onScreen={({ width, height }) => setAspect(normalizeDeviceAspect(width, height))}
        />
      </DeviceMockupFrame>
    ) : (
      <View className="flex-1 items-center justify-center gap-4 px-6">
        {state.error ? (
          <>
            <AppText selectable className="text-center text-sm text-foreground-muted">
              {state.error}
            </AppText>
            <View className="items-center">
              <Button label={gt`Retry`} tone="secondary" onPress={state.refresh} />
            </View>
          </>
        ) : focused && foreground ? (
          <AppActivityIndicator color={themeVariables["--color-icon"]} />
        ) : null}
      </View>
    );

  if (embedded) {
    return (
      <View className="flex-1 bg-screen android:bg-transparent">
        <AppBar
          title={title}
          actions={[
            ...(onReturnToPip
              ? [
                  {
                    accessibilityLabel: gt`Back to small window`,
                    icon: "pip.enter" as const,
                    onPress: onReturnToPip,
                  },
                ]
              : []),
            {
              accessibilityLabel: deviceFrame.enabled
                ? gt`Hide device frame`
                : gt`Show device frame`,
              icon: "iphone",
              selected: deviceFrame.enabled,
              onPress: deviceFrame.onToggle,
            },
            {
              accessibilityLabel: gt({ context: "device home button" })`Home`,
              icon: "house",
              disabled: !inputConnected,
              wideOnly: true,
              onPress: () => streamRef.current?.home(),
            },
            {
              accessibilityLabel: gt`Maximize device`,
              icon: "arrow.up.left.and.arrow.down.right",
              wideOnly: true,
              onPress: () => onMaximize(preview?.key ?? null),
            },
          ]}
          menus={[
            {
              title: gt`Device options`,
              icon: "ellipsis",
              overflowOnly: true,
              inlineInOverflow: true,
              items: menuItems,
            },
          ]}
        />
        <ScreenContent surface="canvas">
          <View style={{ height: barOverlap }} />
          <View
            className="flex-1"
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout;
              if (width !== viewportSize.width || height !== viewportSize.height) {
                setViewportSize({ width, height });
              }
            }}
          >
            {streamContent}
          </View>
        </ScreenContent>
      </View>
    );
  }

  return (
    <View className="flex-1" style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}>
      <DeviceViewerTopBar
        title={title}
        topInset={insets.top}
        menuItems={menuItems}
        onClose={onClose}
        deviceFrameEnabled={deviceFrame.enabled}
        onToggleDeviceFrame={deviceFrame.onToggle}
      />
      <View
        className={deviceFrame.enabled ? "flex-1" : "flex-1 overflow-hidden"}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          if (width !== viewportSize.width || height !== viewportSize.height) {
            setViewportSize({ width, height });
          }
        }}
        style={{
          marginHorizontal: Math.max(0, insets.left, insets.right) + FULL_VIDEO_INSET_X,
          marginVertical: FULL_VIDEO_GAP_Y,
          ...(deviceFrame.enabled ? undefined : { borderRadius: FULL_VIDEO_CORNER_RADIUS }),
        }}
      >
        {streamContent}
      </View>
      <DeviceViewerBottomBar
        platform={preview?.session.platform ?? "android"}
        bottomInset={insets.bottom}
        inputConnected={inputConnected}
        onBack={() => streamRef.current?.back()}
        onHome={() => streamRef.current?.home()}
        onAppSwitcher={() => streamRef.current?.appSwitcher()}
        onRotate={() => streamRef.current?.rotate()}
      />
    </View>
  );
}
