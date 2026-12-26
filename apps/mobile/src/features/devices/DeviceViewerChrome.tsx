import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import {
  deviceToolUpdateOwnership,
  deviceToolUpdatePolicy,
  deviceToolVersionLabels,
} from "@t3tools/client-runtime/state/device";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DevicePlatform, DeviceServiceState } from "@t3tools/contracts/device";
import { msg, T, useGT } from "gt-react-native";
import { useState, type RefObject } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { deviceEnvironment, useDeviceHubAccess } from "../../state/device";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { DEFAULT_DEVICE_FRAME_FINISH, type DeviceFrameFinish } from "./deviceFrameGeometry";
import {
  DeviceStreamWebView,
  type DeviceStreamRef,
  type DeviceStreamStateSnapshot,
} from "./DeviceStreamWebView";
import { FULL_BOTTOM_BAR_HEIGHT, FULL_TOP_BAR_HEIGHT } from "./deviceFloatLayout";
import type { ThreadDevicePreview } from "./threadDevicePreviews";

const DARK_BUTTON_FILL = "rgba(255, 255, 255, 0.08)";
const DARK_BUTTON_BORDER = "rgba(255, 255, 255, 0.10)";

export interface DeviceFrameControl {
  readonly enabled: boolean;
  readonly finish: DeviceFrameFinish;
  readonly onToggle: () => void;
  readonly onSelectFinish: (finish: DeviceFrameFinish) => void;
}

/** Shared persisted on/off + metallic finish state for the Framable-style device bezel. */
export function useDeviceFramePreference(): DeviceFrameControl {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const savedEnabled = AsyncResult.isSuccess(preferences)
    ? preferences.value.deviceFrameEnabled !== false
    : true;
  const savedFinish = AsyncResult.isSuccess(preferences)
    ? (preferences.value.deviceFrameFinish ?? DEFAULT_DEVICE_FRAME_FINISH)
    : DEFAULT_DEVICE_FRAME_FINISH;

  const [optimisticEnabled, setOptimisticEnabled] = useState<boolean | null>(null);
  const [optimisticFinish, setOptimisticFinish] = useState<DeviceFrameFinish | null>(null);

  const enabled = optimisticEnabled ?? savedEnabled;
  const finish = optimisticFinish ?? savedFinish;

  const onToggle = () => {
    const next = !enabled;
    setOptimisticEnabled(next);
    void savePreferences({ deviceFrameEnabled: next });
  };

  const onSelectFinish = (next: DeviceFrameFinish) => {
    setOptimisticFinish(next);
    void savePreferences({ deviceFrameFinish: next, deviceFrameEnabled: true });
    setOptimisticEnabled(true);
  };

  return { enabled, finish, onToggle, onSelectFinish };
}

export function useDeviceViewerMenuItems(input: {
  readonly environmentId: EnvironmentId;
  readonly stateData: DeviceServiceState | null;
  readonly previews: ReadonlyArray<ThreadDevicePreview>;
  readonly preview: ThreadDevicePreview | null;
  readonly inputConnected: boolean;
  readonly streamRef: RefObject<DeviceStreamRef | null>;
  readonly onSelectKey: (key: string) => void;
  readonly onReloadStream: () => void;
  readonly includeHardwareKeysInMenu: boolean;
  readonly deviceFrame?: DeviceFrameControl;
}): ReadonlyArray<AppBarMenuItem> {
  const gt = useGT();
  const [shuttingDown, setShuttingDown] = useState(false);
  const retryHost = useAtomCommand(deviceEnvironment.list);
  const shutdown = useAtomCommand(deviceEnvironment.shutdown, { reportFailure: false });
  const { environmentId, stateData, previews, preview, inputConnected, streamRef } = input;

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
      Dialog.alert(m(msg("Could not shut down device")), atomCommandFailureMessage(result, m));
    }
  };

  const controls: AppBarMenuItem[] = [
    ...(stateData?.hosts
      .filter(
        (host) =>
          stateData.supportsHostRetry && stateData.hostStatuses[host.id]?.status === "failed",
      )
      .map((host) => ({
        id: `retry-${host.id}`,
        title: gt`Retry ${{ host: host.label }}`,
        icon: "arrow.clockwise" as const,
        onPress: () => {
          void retryHost({ environmentId, input: { retryHostId: host.id } });
        },
      })) ?? []),
    ...(stateData?.supportsToolInspection
      ? [
          {
            id: "check-device-tools",
            title: gt`Check device tool versions`,
            icon: "arrow.clockwise" as const,
            onPress: () => {
              void retryHost({ environmentId, input: { inspectOnly: true } });
            },
          },
        ]
      : []),
    {
      id: "device-tools",
      title: gt`Device tool versions`,
      icon: "info.circle",
      onPress: () =>
        Dialog.alert(
          m(msg("Device tool versions")),
          m(deviceToolUpdateOwnership) +
            "\n\n" +
            deviceToolUpdatePolicy(
              stateData?.hosts.find((host) => host.id === preview?.session.hostId)?.tools,
              m,
            ) +
            "\n\n" +
            deviceToolVersionLabels(
              stateData?.hosts.find((host) => host.id === preview?.session.hostId)?.tools,
              m,
            ).join("\n") +
            "\n" +
            (stateData?.hosts.find((host) => host.id === preview?.session.hostId)
              ?.toolInspectionError ??
              stateData?.hostStatuses[preview?.session.hostId ?? ""]?.detail ??
              ""),
        ),
    },
    ...(input.deviceFrame
      ? [
          {
            id: "device-frame-toggle",
            title: gt`Device frame`,
            icon: "iphone" as const,
            selected: input.deviceFrame.enabled,
            onPress: input.deviceFrame.onToggle,
          },
          {
            id: "device-frame-finish",
            title: gt`Frame finish`,
            icon: "paintbrush" as const,
            items: [
              {
                id: "device-frame-finish:black-titanium",
                title: gt`Black Titanium`,
                selected: input.deviceFrame.finish === "black-titanium",
                onPress: () => input.deviceFrame?.onSelectFinish("black-titanium"),
              },
              {
                id: "device-frame-finish:natural-titanium",
                title: gt`Natural Titanium`,
                selected: input.deviceFrame.finish === "natural-titanium",
                onPress: () => input.deviceFrame?.onSelectFinish("natural-titanium"),
              },
              {
                id: "device-frame-finish:silver",
                title: gt`Silver`,
                selected: input.deviceFrame.finish === "silver",
                onPress: () => input.deviceFrame?.onSelectFinish("silver"),
              },
            ],
          },
        ]
      : []),
    {
      id: "reload",
      title: gt`Reload stream`,
      icon: "arrow.clockwise" as const,
      disabled: !preview || shuttingDown,
      onPress: input.onReloadStream,
    },
    ...(input.includeHardwareKeysInMenu && preview?.session.platform === "android"
      ? [
          {
            id: "back",
            title: gt({ context: "Android back button" })`Back`,
            icon: "arrow.left" as const,
            disabled: !inputConnected,
            onPress: () => streamRef.current?.back(),
          },
        ]
      : []),
    ...(input.includeHardwareKeysInMenu
      ? [
          {
            id: "app-switcher",
            title: gt`App switcher`,
            icon: "square.on.square" as const,
            disabled: !inputConnected,
            onPress: () => streamRef.current?.appSwitcher(),
          },
        ]
      : []),
    ...(input.includeHardwareKeysInMenu && preview?.session.platform === "ios"
      ? [
          {
            id: "rotate",
            title: gt`Rotate device`,
            icon: "arrow.clockwise" as const,
            disabled: !inputConnected,
            onPress: () => streamRef.current?.rotate(),
          },
        ]
      : []),
    {
      id: "shutdown",
      title: shuttingDown ? gt`Shutting down…` : gt`Shut down device`,
      icon: "power",
      disabled: !preview || shuttingDown,
      onPress: () => void shutDownDevice(),
    },
  ];

  return [
    ...(previews.length > 1
      ? [
          {
            id: "devices",
            title: gt({ context: "device list heading" })`Devices`,
            inline: true,
            items: previews.map((device) => ({
              id: device.key,
              title: device.name,
              subtitle: device.description,
              selected: device.key === preview?.key,
              onPress: () => input.onSelectKey(device.key),
            })),
          },
        ]
      : []),
    ...controls,
  ];
}

function SolidCircleButton(props: {
  readonly icon: AppSymbolName;
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly active?: boolean;
  readonly onPress?: () => void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const primary = themeVariables["--color-primary"] ?? "#6E9BFF";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{
        ...(props.disabled ? { disabled: true } : {}),
        ...(props.active !== undefined ? { selected: props.active } : {}),
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="size-11 items-center justify-center rounded-full active:opacity-70"
      style={{
        backgroundColor: props.active ? "rgba(110, 155, 255, 0.22)" : DARK_BUTTON_FILL,
        borderWidth: 1,
        borderColor: props.active ? primary : DARK_BUTTON_BORDER,
        opacity: props.disabled ? 0.4 : 1,
      }}
    >
      <SymbolView
        name={props.icon}
        size={18}
        tintColor={props.active ? primary : themeVariables["--color-foreground"]}
        type="monochrome"
      />
    </Pressable>
  );
}

export function DeviceViewerTopBar(props: {
  readonly title: string;
  readonly topInset: number;
  readonly menuItems: ReadonlyArray<AppBarMenuItem>;
  readonly onClose: () => void;
  readonly onMinimizeToPip?: () => void;
  readonly deviceFrameEnabled?: boolean;
  readonly onToggleDeviceFrame?: () => void;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  return (
    <View
      className="w-full px-3"
      style={{
        paddingTop: props.topInset,
        height: props.topInset + FULL_TOP_BAR_HEIGHT,
        justifyContent: "center",
      }}
    >
      <View className="flex-row items-center gap-2">
        <SolidCircleButton
          icon="xmark"
          accessibilityLabel={gt`Close device preview`}
          onPress={props.onClose}
        />
        <AppText numberOfLines={1} className="flex-1 text-center font-t3-medium text-base">
          {props.title}
        </AppText>
        <View className="flex-row items-center gap-2">
          {props.onToggleDeviceFrame ? (
            <SolidCircleButton
              icon="iphone"
              active={props.deviceFrameEnabled}
              accessibilityLabel={
                props.deviceFrameEnabled ? gt`Hide device frame` : gt`Show device frame`
              }
              onPress={props.onToggleDeviceFrame}
            />
          ) : null}
          {props.onMinimizeToPip ? (
            <SolidCircleButton
              icon="arrow.down.right.and.arrow.up.left"
              accessibilityLabel={gt`Back to small window`}
              onPress={props.onMinimizeToPip}
            />
          ) : null}
          <Menu
            actions={menuActionsFromAppBarItems(props.menuItems)}
            isAnchoredToRight
            title={gt`Device options`}
            onPressAction={({ nativeEvent }) => {
              const action = findAppBarMenuItem(props.menuItems, nativeEvent.event);
              if (action && !action.disabled) action.onPress();
            }}
          >
            <View
              accessibilityRole="button"
              accessibilityLabel={gt`Device options`}
              className="size-11 items-center justify-center rounded-full"
              style={{
                backgroundColor: DARK_BUTTON_FILL,
                borderWidth: 1,
                borderColor: DARK_BUTTON_BORDER,
              }}
            >
              <SymbolView
                name="ellipsis"
                size={18}
                tintColor={themeVariables["--color-foreground"]}
                type="monochrome"
              />
            </View>
          </Menu>
        </View>
      </View>
    </View>
  );
}

export function DeviceViewerBottomBar(props: {
  readonly platform: DevicePlatform;
  readonly bottomInset: number;
  readonly inputConnected: boolean;
  readonly onBack: () => void;
  readonly onHome: () => void;
  readonly onAppSwitcher: () => void;
  readonly onRotate: () => void;
}) {
  const gt = useGT();
  const safeBottom = Math.max(props.bottomInset, 8);
  const buttons: ReadonlyArray<{
    readonly id: string;
    readonly icon: AppSymbolName;
    readonly label: string;
    readonly onPress: () => void;
  }> =
    props.platform === "android"
      ? [
          {
            id: "back",
            icon: "arrow.left",
            label: gt({ context: "Android back button" })`Back`,
            onPress: props.onBack,
          },
          {
            id: "home",
            icon: "house",
            label: gt({ context: "device home button" })`Home`,
            onPress: props.onHome,
          },
          {
            id: "app-switcher",
            icon: "square.on.square",
            label: gt`App switcher`,
            onPress: props.onAppSwitcher,
          },
        ]
      : [
          {
            id: "home",
            icon: "house",
            label: gt({ context: "device home button" })`Home`,
            onPress: props.onHome,
          },
          {
            id: "app-switcher",
            icon: "square.on.square",
            label: gt`App switcher`,
            onPress: props.onAppSwitcher,
          },
          {
            id: "rotate",
            icon: "arrow.clockwise",
            label: gt`Rotate device`,
            onPress: props.onRotate,
          },
        ];

  return (
    <View
      className="w-full flex-row items-center justify-center gap-6 px-4"
      style={{
        paddingBottom: safeBottom,
        height: safeBottom + FULL_BOTTOM_BAR_HEIGHT,
      }}
    >
      {buttons.map((button) => (
        <SolidCircleButton
          key={button.id}
          icon={button.icon}
          accessibilityLabel={button.label}
          disabled={!props.inputConnected}
          onPress={button.onPress}
        />
      ))}
    </View>
  );
}

export function OpenDeviceStream({
  environmentId,
  preview,
  streamRef,
  interactive = true,
  hideOverlay = false,
  onInputConnected,
  onScreen,
  onStreamStateChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly preview: ThreadDevicePreview;
  readonly streamRef: RefObject<DeviceStreamRef | null>;
  readonly interactive?: boolean;
  readonly hideOverlay?: boolean;
  readonly onInputConnected: (connected: boolean) => Promise<void>;
  readonly onScreen?: (screen: { readonly width: number; readonly height: number }) => void;
  readonly onStreamStateChange?: (state: DeviceStreamStateSnapshot) => void;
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
      interactive={interactive}
      hideOverlay={hideOverlay}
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
      onScreen={onScreen}
      onStreamStateChange={onStreamStateChange}
    />
  ) : hideOverlay ? (
    <View className="flex-1" style={{ backgroundColor: themeVariables["--color-sheet-solid"] }} />
  ) : (
    <View className="flex-1 items-center justify-center gap-4 px-6">
      {error ? (
        <>
          <AppText selectable className="text-center text-sm text-foreground-muted">
            {error}
          </AppText>
          <View className="items-center">
            <Button label={gt`Retry`} tone="secondary" onPress={refresh} />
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
