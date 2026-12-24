import { ClientCapabilities, PlatformConnectionSource } from "@t3tools/client-runtime/platform";
import {
  ConnectionBlockedError,
  ConnectionTransientError,
  EnvironmentSupervisor,
  Wakeups,
} from "@t3tools/client-runtime/connection";
import { setQueryPollingForeground } from "@t3tools/client-runtime/state/runtime";
import { managedRelayAccountChanges, managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import * as Clock from "effect/Clock";
import { translatableDetail } from "@t3tools/client-runtime/errors";
import { msg } from "gt-react-native";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import Constants from "expo-constants";
import * as Network from "expo-network";
import { AppState, Platform } from "react-native";

import {
  getTailscaleVpnStatus,
  subscribeTailscaleVpnStatus,
} from "../features/connection/tailscaleVpn";

import { authClientMetadata } from "../lib/authClientMetadata";
import * as Runtime from "../lib/runtime";
import * as MobileStorage from "../persistence/mobile-storage";
import { appAtomRegistry } from "../state/atom-registry";
import { flushPendingComposerDrafts } from "../state/use-composer-drafts";
import { mobileApplicationActiveWakeup } from "./app-state-wakeups";
import * as EnvironmentOwnedDataCleanup from "./environment-owned-data-cleanup";
import { classifyPrefetchNetworkState, setPrefetchNetworkClass } from "./network-class";
import { createMobileNetworkState } from "./network-state";
import * as ConnectionStorage from "./storage";

const recordPrefetchNetworkState = (state: Network.NetworkState): Network.NetworkState => {
  setPrefetchNetworkClass(classifyPrefetchNetworkState(state));
  return state;
};

const mobileNetworkState = createMobileNetworkState({
  getNetworkState: () => Network.getNetworkStateAsync().then(recordPrefetchNetworkState),
  addNetworkStateListener: (listener) =>
    Network.addNetworkStateListener((state) => {
      listener(recordPrefetchNetworkState(state));
    }),
  addAppStateListener: (listener) => AppState.addEventListener("change", listener),
});

const layerConnectivity = mobileNetworkState.layerConnectivity;
const networkPathChanges = mobileNetworkState.networkPathChanges;

const manualWakeupListeners = new Set<() => void>();
const networkChangedWakeupListeners = new Set<() => void>();

export function emitManualConnectionWakeup(): void {
  for (const listener of manualWakeupListeners) {
    listener();
  }
}

export function emitNetworkChangedWakeup(): void {
  for (const listener of networkChangedWakeupListeners) {
    listener();
  }
}

const layerWakeups = Wakeups.layer({
  changes: Stream.mergeAll(
    [
      Stream.callback<"application-active">((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const listener = () => {
              Queue.offerUnsafe(queue, "application-active");
            };
            manualWakeupListeners.add(listener);
            return listener;
          }),
          (listener) =>
            Effect.sync(() => {
              manualWakeupListeners.delete(listener);
            }),
        ).pipe(Effect.asVoid),
      ),
      Stream.callback<"application-active-probe" | "application-active-long">((queue) =>
        Effect.acquireRelease(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const syncForeground = (state: string | null | undefined) => {
              const foreground = state !== "background";
              EnvironmentSupervisor.setBetterRouteChecksForeground(foreground);
              setQueryPollingForeground(foreground);
            };
            syncForeground(AppState.currentState);
            let backgroundedAtMs = AppState.currentState === "background" ? nowMs : null;
            return AppState.addEventListener("change", (state) => {
              syncForeground(state);
              if (state === "background" || state === "inactive") {
                void flushPendingComposerDrafts().catch(() => {});
              }
              if (state === "background") {
                backgroundedAtMs = Date.now();
                return;
              }
              if (state === "active") {
                const wakeup = mobileApplicationActiveWakeup(backgroundedAtMs, Date.now());
                if (wakeup !== null) Queue.offerUnsafe(queue, wakeup);
                backgroundedAtMs = null;
              }
            });
          }),
          (subscription) =>
            Effect.sync(() => {
              subscription.remove();
              EnvironmentSupervisor.setBetterRouteChecksForeground(true);
              setQueryPollingForeground(true);
            }),
        ).pipe(Effect.asVoid),
      ),
      managedRelayAccountChanges(appAtomRegistry).pipe(
        Stream.map(() => "credentials-changed" as const),
      ),
      Stream.callback<"network-changed">((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const listener = () => {
              Queue.offerUnsafe(queue, "network-changed");
            };
            networkChangedWakeupListeners.add(listener);
            return listener;
          }),
          (listener) =>
            Effect.sync(() => {
              networkChangedWakeupListeners.delete(listener);
            }),
        ).pipe(Effect.asVoid),
      ),
      networkPathChanges,
      ...(Platform.OS === "android"
        ? [
            Stream.callback<"network-changed">((queue) =>
              Effect.acquireRelease(
                Effect.sync(() => {
                  let active = true;
                  let previousTailscaleActive: boolean | null = null;
                  void getTailscaleVpnStatus().then((initial) => {
                    if (!active || initial === null || previousTailscaleActive !== null) return;
                    previousTailscaleActive = initial.tailscaleActive;
                  });
                  const unsubscribe = subscribeTailscaleVpnStatus((status) => {
                    if (!active) return;
                    if (previousTailscaleActive !== true && status.tailscaleActive) {
                      Queue.offerUnsafe(queue, "network-changed");
                    }
                    previousTailscaleActive = status.tailscaleActive;
                  });
                  return () => {
                    active = false;
                    unsubscribe();
                  };
                }),
                (dispose) => Effect.sync(dispose),
              ).pipe(Effect.asVoid),
            ),
          ]
        : []),
    ],
    { concurrency: "unbounded" },
  ),
});

const layerCapabilities = Layer.effectContext(
  Effect.gen(function* () {
    const storage = yield* MobileStorage.MobileStorage;
    return Context.make(
      ClientCapabilities.CloudSession,
      ClientCapabilities.CloudSession.of({
        identity: Effect.sync(() =>
          Option.fromNullishOr(appAtomRegistry.get(managedRelaySessionAtom)),
        ),
        clerkToken: Effect.gen(function* () {
          const session = appAtomRegistry.get(managedRelaySessionAtom);
          if (session === null) {
            return yield* new ConnectionBlockedError({
              reason: "authentication",
              ...translatableDetail(
                msg`Sign in to ${{ product: "T3 Connect" }} to connect this environment.`,
              ),
            });
          }
          const token = yield* session.readClerkToken().pipe(
            Effect.mapError(
              (error) =>
                new ConnectionTransientError({
                  reason: "network",
                  detail: error.message,
                }),
            ),
          );
          if (token === null) {
            return yield* new ConnectionBlockedError({
              reason: "authentication",
              ...translatableDetail(msg`The ${{ product: "T3 Connect" }} session is unavailable.`),
            });
          }
          return token;
        }),
      }),
    ).pipe(
      Context.add(
        ClientCapabilities.PrimaryEnvironmentAuth,
        ClientCapabilities.PrimaryEnvironmentAuth.of({
          bearerToken: Effect.succeedNone,
        }),
      ),
      Context.add(ClientCapabilities.AnalyticsDevice, {
        id: storage.loadOrCreateAnalyticsDeviceId.pipe(Effect.option),
      }),
      Context.add(
        ClientCapabilities.RelayDeviceIdentity,
        ClientCapabilities.RelayDeviceIdentity.of({
          deviceId: storage.loadOrCreateAgentAwarenessDeviceId.pipe(
            Effect.mapError(
              (cause) =>
                new ConnectionTransientError({
                  reason: "remote-unavailable",
                  ...translatableDetail(
                    msg`Could not load the mobile device identity: ${{ cause: String(cause) }}`,
                  ),
                }),
            ),
            Effect.asSome,
          ),
        }),
      ),
      Context.add(
        ClientCapabilities.ClientPresentation,
        ClientCapabilities.ClientPresentation.of({
          metadata: authClientMetadata(Constants.expoConfig?.version),
        }),
      ),
      Context.add(
        ClientCapabilities.SshEnvironmentGateway,
        ClientCapabilities.SshEnvironmentGateway.of({
          provision: Effect.fn("ClientCapabilities.SshEnvironmentGateway.provision")(() =>
            Effect.fail(
              new ConnectionBlockedError({
                reason: "unsupported",
                ...translatableDetail(
                  msg`${{ feature: "SSH" }} environments are only available in the desktop app.`,
                ),
              }),
            ),
          ),
          prepare: Effect.fn("ClientCapabilities.SshEnvironmentGateway.prepare")(() =>
            Effect.fail(
              new ConnectionBlockedError({
                reason: "unsupported",
                ...translatableDetail(
                  msg`${{ feature: "SSH" }} environments are only available in the desktop app.`,
                ),
              }),
            ),
          ),
          disconnect: Effect.fn("ClientCapabilities.SshEnvironmentGateway.disconnect")(
            () => Effect.void,
          ),
        }),
      ),
    );
  }),
);

const layerPlatformConnectionSource = Layer.succeed(
  PlatformConnectionSource.PlatformConnectionSource,
  PlatformConnectionSource.PlatformConnectionSource.of({
    registrations: Stream.empty,
  }),
);

const layerProvidedConnectionStorage = ConnectionStorage.layer.pipe(Layer.provide(Runtime.layer));
const layerProvidedCapabilities = layerCapabilities.pipe(Layer.provide(Runtime.layer));

type ConnectionPlatformLayerSource =
  | typeof layerProvidedConnectionStorage
  | typeof Runtime.layer
  | typeof layerConnectivity
  | typeof layerWakeups
  | typeof layerProvidedCapabilities
  | typeof layerPlatformConnectionSource
  | typeof EnvironmentOwnedDataCleanup.layer;

export const layer: Layer.Layer<
  Layer.Success<ConnectionPlatformLayerSource>,
  Layer.Error<ConnectionPlatformLayerSource>,
  Layer.Services<ConnectionPlatformLayerSource>
> = Layer.mergeAll(
  layerProvidedConnectionStorage,
  Runtime.layer,
  layerConnectivity,
  layerWakeups,
  layerProvidedCapabilities,
  layerPlatformConnectionSource,
  EnvironmentOwnedDataCleanup.layer,
);
