import { useGT } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Platform, View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { BottomSheetContext } from "../../components/ui/BottomSheetContext";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { PaneSheet } from "../../components/ui/PaneSheet";
import { RoutedFormSheetContext } from "../../components/ui/RoutedFormSheetContext";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Sheet } from "../../components/ui/Sheet";
import { formatBytes } from "../../lib/formatBytes";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { ReleaseNotesContent } from "../updates/ReleaseNotesContent";
import {
  abortTamaFirmwareUpdate,
  hideTamaFirmwareUpdateSheet,
  skipTamaFirmwareVersion,
  startTamaFirmwareUpdate,
  useTamaFirmwareUpdateState,
  type TamaFirmwareUpdateState,
} from "./tamaFirmwareUpdater";

const PROGRESS_SPRING = {
  damping: 26,
  stiffness: 260,
  mass: 0.9,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;

function TamaSheetFrame(props: {
  readonly title: string;
  readonly isOpen: boolean;
  readonly onRequestClose: () => void;
  readonly onDismissed: () => void;
  readonly children: ReactNode;
}) {
  if (Platform.OS !== "android") {
    return (
      <Sheet title={props.title} onClose={props.onRequestClose}>
        {props.children}
      </Sheet>
    );
  }
  return (
    <PaneSheet
      isOpen={props.isOpen}
      detents={[0.52, 0.88]}
      onDismiss={props.onDismissed}
      onNativeDismiss={() => {
        props.onRequestClose();
        props.onDismissed();
      }}
    >
      <RoutedFormSheetContext value={false}>
        <BottomSheetContext value>
          <AppBar sheet title={props.title} onBack={props.onRequestClose} hideBottomBorder />
          <ScreenContent>{props.children}</ScreenContent>
        </BottomSheetContext>
      </RoutedFormSheetContext>
    </PaneSheet>
  );
}

function AnimatedOtaProgressBar(props: { readonly percent: number }) {
  const target = Math.max(0, Math.min(100, props.percent));
  const animatedPercent = useDerivedValue(() => withSpring(target, PROGRESS_SPRING));
  const fillStyle = useAnimatedStyle(() => ({
    width: `${animatedPercent.value}%`,
  }));
  return (
    <View className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
      <Animated.View className="h-full rounded-full bg-primary" style={fillStyle} />
    </View>
  );
}

export function TamaFirmwareUpdateSheetHost() {
  const state = useTamaFirmwareUpdateState();
  const shouldShow =
    state.sheetVisible && (state.availableUpdate !== null || state.phase === "complete");

  const [retainedSession, setRetainedSession] = useState<number | null>(() =>
    shouldShow ? 1 : null,
  );

  if (Platform.OS === "android") {
    if (shouldShow && retainedSession === null) {
      setRetainedSession(1);
    }
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears retained Android sheet if dismissed externally without callback
  useEffect(() => {
    if (Platform.OS !== "android" || shouldShow || retainedSession === null) return;
    const timer = setTimeout(() => setRetainedSession(null), 650);
    return () => clearTimeout(timer);
  }, [shouldShow, retainedSession]);

  if (Platform.OS !== "android") {
    if (!shouldShow) return null;
    return <TamaFirmwareUpdateSheet state={state} isOpen onDismissed={() => undefined} />;
  }

  if (retainedSession === null) return null;
  return (
    <TamaFirmwareUpdateSheet
      key={`tama-fw-${retainedSession}`}
      state={state}
      isOpen={shouldShow}
      onDismissed={() => setRetainedSession(null)}
    />
  );
}

function TamaFirmwareUpdateSheet(props: {
  readonly state: TamaFirmwareUpdateState;
  readonly isOpen: boolean;
  readonly onDismissed: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { state } = props;
  const update = state.availableUpdate;
  const currentFw = state.deviceInfo?.fw ?? "0.1.0";
  const targetVersion = update?.version ?? state.completedVersion ?? "";
  const percent = Math.max(0, Math.min(100, Math.round(state.progress * 100)));

  const isBusy =
    state.phase === "downloading" ||
    state.phase === "flashing" ||
    state.phase === "verifying" ||
    state.phase === "rebooting";
  const isComplete = state.phase === "complete";
  const isUsbRequired = state.phase === "usb-required";
  const isError = state.phase === "error";

  const speedLabel =
    state.bytesPerSecond > 0 ? `${Math.max(1, Math.round(state.bytesPerSecond / 1024))} KB/s` : "";

  return (
    <TamaSheetFrame
      title={isComplete ? gt`Tama3code updated` : gt`Tama3code v${{ version: targetVersion }}`}
      isOpen={props.isOpen}
      onRequestClose={hideTamaFirmwareUpdateSheet}
      onDismissed={props.onDismissed}
    >
      <View className="flex-1">
        <NativeScrollView
          contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-4 px-5 pt-2 pb-4"
        >
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="none"
            forceNested
            cornerRadius={18}
            tintColor="rgba(255, 255, 255, 0.06)"
            fallbackColor="rgba(255, 255, 255, 0.06)"
            rimColor="rgba(255, 255, 255, 0.14)"
            blurRadius={0}
            refraction={0}
            className="flex-row items-center justify-between gap-3 px-4 py-3"
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text textRole="body" className="font-t3-semibold text-foreground">
                {isComplete
                  ? gt`Tama3code v${{ version: targetVersion }}`
                  : gt`Tama3code v${{ from: currentFw }} → v${{ to: targetVersion }}`}
              </Text>
              {update && update.asset.size > 0 ? (
                <Text textRole="caption" className="text-foreground-muted">
                  {gt`Firmware size: ${{ size: formatBytes(update.asset.size) }}`}
                </Text>
              ) : null}
            </View>
            <SymbolView
              name={isComplete ? "checkmark.circle.fill" : "arrow.down.circle"}
              size={22}
              tintColorClassName={isComplete ? "accent-emerald-400" : "accent-primary-text"}
              type="monochrome"
            />
          </GlassSurface>

          {isBusy || isComplete || isUsbRequired || isError ? (
            <GlassSurface
              tuningGroup="controls"
              backdropChannel="none"
              forceNested
              cornerRadius={18}
              tintColor="rgba(255, 255, 255, 0.07)"
              fallbackColor="rgba(255, 255, 255, 0.07)"
              rimColor="rgba(255, 255, 255, 0.16)"
              blurRadius={0}
              refraction={0}
              className="gap-2.5 px-4 py-3.5"
            >
              {state.phase === "downloading" ? (
                <View className="flex-row items-center gap-2.5">
                  <AppActivityIndicator colorClassName="accent-primary-text" />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                    {gt`Downloading and verifying firmware…`}
                  </Text>
                </View>
              ) : state.phase === "flashing" ? (
                <>
                  <View className="flex-row items-center justify-between gap-2">
                    <Text textRole="footnote" className="font-t3-semibold text-foreground">
                      {gt`Transferring over Bluetooth…`}
                    </Text>
                    <Text textRole="footnote" className="font-t3-semibold text-primary-text">
                      {`${percent}%`}
                    </Text>
                  </View>
                  <AnimatedOtaProgressBar percent={percent} />
                  <Text textRole="caption" className="text-foreground-muted">
                    {speedLabel
                      ? gt`${{ sent: formatBytes(state.bytesSent) }} of ${{ total: formatBytes(state.totalBytes) }} · ${{ speed: speedLabel }}`
                      : gt`${{ sent: formatBytes(state.bytesSent) }} of ${{ total: formatBytes(state.totalBytes) }}`}
                  </Text>
                  <Text textRole="caption" className="text-foreground-muted">
                    {gt`Keep Tama3code nearby until the update completes.`}
                  </Text>
                </>
              ) : state.phase === "verifying" ? (
                <View className="flex-row items-center gap-2.5">
                  <AppActivityIndicator colorClassName="accent-primary-text" />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                    {gt`Verifying SHA-256 on Tama3code…`}
                  </Text>
                </View>
              ) : state.phase === "rebooting" ? (
                <View className="flex-row items-center gap-2.5">
                  <AppActivityIndicator colorClassName="accent-primary-text" />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                    {gt`Rebooting Tama3code and reconnecting…`}
                  </Text>
                </View>
              ) : isComplete ? (
                <View className="flex-row items-start gap-2.5">
                  <SymbolView
                    name="checkmark.circle.fill"
                    size={18}
                    tintColorClassName="accent-emerald-400"
                    type="monochrome"
                  />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                    {gt`Tama3code is now running v${{ version: targetVersion }}.`}
                  </Text>
                </View>
              ) : isUsbRequired ? (
                <View className="gap-1.5">
                  <Text textRole="footnote" className="font-t3-semibold text-amber-400">
                    {gt`One-time USB setup required`}
                  </Text>
                  <Text textRole="caption" className="text-foreground-muted">
                    {gt`This Tama3code uses the older single-slot flash layout. Flash v${{ version: targetVersion }} once over USB to enable dual-OTA partitions; every future update installs wirelessly from your phone.`}
                  </Text>
                </View>
              ) : isError ? (
                <Text textRole="footnote" className="text-red-400">
                  {state.errorMessage ?? gt`Firmware update failed.`}
                </Text>
              ) : null}
            </GlassSurface>
          ) : null}

          {update?.releaseNotes ? (
            <View className="gap-1.5">
              <Text textRole="caption" className="font-t3-semibold uppercase text-foreground-muted">
                {gt`What's new`}
              </Text>
              <ReleaseNotesContent markdown={update.releaseNotes} />
            </View>
          ) : null}
        </NativeScrollView>

        <View
          className="gap-2 border-t border-border/40 px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          {isComplete ? (
            <Button
              tone="primary"
              fullWidth
              label={gt`Done`}
              onPress={hideTamaFirmwareUpdateSheet}
            />
          ) : state.phase === "downloading" || state.phase === "flashing" ? (
            <Button
              tone="secondary"
              fullWidth
              label={gt`Cancel update`}
              onPress={() => void abortTamaFirmwareUpdate()}
            />
          ) : state.phase === "verifying" || state.phase === "rebooting" ? (
            <Button
              tone="secondary"
              fullWidth
              label={gt`Hide`}
              onPress={hideTamaFirmwareUpdateSheet}
            />
          ) : isUsbRequired && update ? (
            <>
              <Button
                tone="primary"
                fullWidth
                label={gt`View release on GitHub`}
                onPress={() => void tryOpenExternalUrl(update.releasePageUrl)}
              />
              <Button
                tone="text"
                fullWidth
                label={gt`Skip this version`}
                onPress={() => void skipTamaFirmwareVersion(update.version)}
              />
            </>
          ) : update ? (
            <>
              <Button
                tone="primary"
                fullWidth
                label={isError ? gt`Retry update` : gt`Update Tama3code`}
                onPress={() => void startTamaFirmwareUpdate()}
              />
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <Button
                    tone="secondary"
                    fullWidth
                    label={gt`Later`}
                    onPress={hideTamaFirmwareUpdateSheet}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    tone="text"
                    fullWidth
                    label={gt`Skip version`}
                    onPress={() => void skipTamaFirmwareVersion(update.version)}
                  />
                </View>
              </View>
            </>
          ) : null}
        </View>
      </View>
    </TamaSheetFrame>
  );
}
