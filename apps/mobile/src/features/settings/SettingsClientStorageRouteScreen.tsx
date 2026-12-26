import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { formatBytes } from "@t3tools/shared/formatBytes";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, T, useGT } from "gt-react-native";
import { useCallback, useMemo, useState } from "react";
import { AccessibilityInfo, Platform, ToastAndroid, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useDeadlinePassed } from "../../lib/clock";
import {
  clearClientCacheAtom,
  clearMobileImageCache,
  clientCacheSummaryAtom,
  type ClientCacheClearScope,
  type EnvironmentClientCacheSummary,
} from "../../state/client-cache-state";
import { useServerConfigs } from "../../state/entities";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const IMAGE_CACHE_CLEARED_CONFIRMATION_MS = 3_000;

async function runClearImageCache(): Promise<boolean> {
  try {
    await clearMobileImageCache();
    return true;
  } catch {
    return false;
  }
}

export function SettingsClientStorageRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const summaryResult = useAtomValue(clientCacheSummaryAtom);
  const refreshSummary = useAtomRefresh(clientCacheSummaryAtom);
  const clearResult = useAtomValue(clearClientCacheAtom);
  const clearCache = useAtomSet(clearClientCacheAtom);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const serverConfigs = useServerConfigs();
  const [activeScope, setActiveScope] = useState<ClientCacheClearScope["type"] | null>(null);
  const [clearingImages, setClearingImages] = useState(false);
  const [imageClearedUntil, setImageClearedUntil] = useState<number | null>(null);
  const imageClearedExpired = useDeadlinePassed(imageClearedUntil);
  const imageCacheCleared = imageClearedUntil !== null && !imageClearedExpired;

  useFocusEffect(
    useCallback(() => {
      refreshSummary();
    }, [refreshSummary]),
  );

  const isClearing = clearResult.waiting;
  const busy = isClearing || clearingImages;
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : null;
  const fileCache = summary?.fileCache ?? null;
  const totalCacheBytes = summary ? summary.payloadBytes + summary.fileCache.totalBytes : 0;
  const hasAnyCache = summary ? summary.recordCount > 0 || summary.fileCache.totalBytes > 0 : false;
  const environmentSummaries = useMemo(
    () =>
      [...(summary?.environments ?? [])].sort((left, right) => {
        const leftLabel = savedConnectionsById[left.environmentId]?.environmentLabel ?? "";
        const rightLabel = savedConnectionsById[right.environmentId]?.environmentLabel ?? "";
        return leftLabel.localeCompare(rightLabel);
      }),
    [savedConnectionsById, summary?.environments],
  );

  const fileCacheDetail =
    fileCache === null
      ? undefined
      : fileCache.entryCount > 0
        ? gt`${{ size: formatBytes(fileCache.totalBytes) }} · ${plural(
            { count: fileCache.entryCount },
            {
              one: part`${{ count: fileCache.entryCount }} file`,
              other: part`${{ count: fileCache.entryCount }} files`,
            },
          )}`
        : formatBytes(fileCache.totalBytes);

  const runClear = (scope: ClientCacheClearScope) => {
    setActiveScope(scope.type);
    clearCache(scope);
  };

  const confirmClearFiles = () => {
    Dialog.confirm({
      title: gt`Clear cached files?`,
      message: gt`This removes downloaded presentations, PDFs, and previews from this device. Files can be downloaded again whenever needed.`,
      confirmText: gt`Clear Cached Files`,
      destructive: true,
      onConfirm: () => runClear({ type: "files" }),
    });
  };

  const handleClearImages = async () => {
    if (clearingImages) return;
    setClearingImages(true);
    const cleared = await runClearImageCache();
    setClearingImages(false);
    if (cleared) {
      setImageClearedUntil(Date.now() + IMAGE_CACHE_CLEARED_CONFIRMATION_MS);
      const confirmation = gt`Image cache cleared`;
      if (Platform.OS === "android") {
        ToastAndroid.show(confirmation, ToastAndroid.SHORT);
      } else if (Platform.OS === "ios") {
        AccessibilityInfo.announceForAccessibility(confirmation);
      }
    } else {
      Dialog.alert(gt`Could not clear image cache`, gt`Try again after restarting the app.`);
    }
  };

  const confirmClearImages = () => {
    Dialog.confirm({
      title: gt`Clear image cache?`,
      message: gt`Cached images and thumbnails will reload the next time you view them.`,
      confirmText: gt`Clear Image Cache`,
      destructive: true,
      onConfirm: () => void handleClearImages(),
    });
  };

  const confirmClearEnvironment = (environment: EnvironmentClientCacheSummary) => {
    const label =
      savedConnectionsById[environment.environmentId]?.environmentLabel ??
      environment.environmentId;
    Dialog.confirm({
      title: gt`Clear cache for ${{ environment: label }}?`,
      message: gt`This removes offline threads, server metadata, and cached branches for this environment. The saved connection and credentials stay intact.`,
      confirmText: gt`Clear Cache`,
      destructive: true,
      onConfirm: () => runClear({ type: "environment", environmentId: environment.environmentId }),
    });
  };

  const confirmClearAll = () => {
    Dialog.confirm({
      title: gt`Clear all caches?`,
      message: gt`This removes offline environment data, cached files and previews, and the image cache from this device. Connections, credentials, account data, and app preferences stay intact.`,
      confirmText: gt`Clear All Caches`,
      destructive: true,
      onConfirm: () => runClear({ type: "all" }),
    });
  };

  return (
    <SettingsScreen title={gt`Storage & cache`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          title={gt`Cached files & previews`}
          footer={gt`Downloaded presentations, PDFs, and previews saved for fast reopening.`}
        >
          <ListRowLayout
            icon="folder"
            label={gt`Cached files`}
            detail={fileCacheDetail}
            accessory={
              !summary && !AsyncResult.isFailure(summaryResult) ? (
                <AppActivityIndicator />
              ) : undefined
            }
          />
          <View className="border-t border-border">
            <SettingsActionRow
              icon="trash"
              label={gt`Clear cached files`}
              tone="danger"
              disabled={busy || !fileCache || fileCache.totalBytes === 0}
              loading={isClearing && activeScope === "files"}
              onPress={confirmClearFiles}
            />
          </View>
        </SettingsSection>

        <SettingsSection
          title={gt`Image cache`}
          footer={gt`Clears cached thumbnails and images stored in memory and on disk.`}
        >
          <SettingsActionRow
            icon="photo"
            label={gt`Clear image cache`}
            description={imageCacheCleared ? gt`Image cache cleared` : undefined}
            disabled={busy}
            loading={clearingImages}
            onPress={confirmClearImages}
          />
        </SettingsSection>

        <SettingsSection title={gt`Environment caches`}>
          {AsyncResult.isFailure(summaryResult) ? (
            <View className="items-center gap-2 px-6 py-8">
              <SymbolView
                name="exclamationmark.triangle"
                size={28}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
                weight="regular"
              />
              <Text className="text-center text-base text-foreground">
                <T>Storage unavailable</T>
              </Text>
              <Text className="text-center text-sm text-foreground-muted">
                <T>Restart the app and try again.</T>
              </Text>
            </View>
          ) : !summary ? (
            <View className="items-center gap-3 px-6 py-8">
              <AppActivityIndicator />
              <Text className="text-center text-sm text-foreground-muted">
                <T>Inspecting cached data…</T>
              </Text>
            </View>
          ) : environmentSummaries.length > 0 ? (
            environmentSummaries.map((environment, index) => (
              <CacheEnvironmentRow
                key={environment.environmentId}
                environment={environment}
                environmentLabel={
                  savedConnectionsById[environment.environmentId]?.environmentLabel ??
                  environment.environmentId
                }
                machine={resolveEnvironmentMachineKind(
                  serverConfigs.get(environment.environmentId) ?? null,
                )}
                disabled={busy}
                first={index === 0}
                onClear={() => confirmClearEnvironment(environment)}
              />
            ))
          ) : (
            <View className="items-center gap-2 px-6 py-8">
              <SymbolView
                name="checkmark.circle"
                size={28}
                tintColorClassName="accent-icon"
                type="monochrome"
                weight="regular"
              />
              <Text className="text-center text-base text-foreground">
                <T>No cached data</T>
              </Text>
              <Text className="text-center text-sm text-foreground-muted">
                <T>Offline cache records will appear here after environments are used.</T>
              </Text>
            </View>
          )}
        </SettingsSection>

        <View className="gap-3">
          <SettingsSection
            title={gt`Actions`}
            footer={gt`Clearing caches never removes environment connections, credentials, account data, or appearance preferences.`}
          >
            <SettingsActionRow
              icon="trash"
              label={
                summary
                  ? gt`Clear all caches (${{ size: formatBytes(totalCacheBytes) }})`
                  : gt`Clear all caches`
              }
              tone="danger"
              disabled={busy || !summary || !hasAnyCache}
              loading={isClearing && activeScope === "all"}
              onPress={confirmClearAll}
            />
          </SettingsSection>
          {AsyncResult.isFailure(summaryResult) || AsyncResult.isFailure(clearResult) ? (
            <Text selectable className="px-2 text-sm text-danger-foreground">
              <T>Client storage is temporarily unavailable. Try again after restarting the app.</T>
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

function CacheEnvironmentRow(props: {
  readonly environment: EnvironmentClientCacheSummary;
  readonly environmentLabel: string;
  readonly machine: EnvironmentMachineKind;
  readonly disabled: boolean;
  readonly first: boolean;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  return (
    <View className={props.first ? undefined : "border-t border-border"}>
      <SettingsActionRow
        icon={ENVIRONMENT_MACHINE_SYMBOLS[props.machine]}
        label={props.environmentLabel}
        description={gt`Clear ${{ size: formatBytes(props.environment.payloadBytes) }} of cached data`}
        tone="danger"
        disabled={props.disabled}
        onPress={props.onClear}
      />
    </View>
  );
}
