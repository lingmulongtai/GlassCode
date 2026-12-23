import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../state/atom-registry";
import {
  activateCloudRelayAccount,
  cloudAccountService,
  deactivateCloudRelayAccount,
} from "./cloudAccountService";
import { setAgentAwarenessRelayTokenProvider } from "../agent-awareness/remoteRegistration";
import { requestConnectOnboarding } from "./connectOnboarding";
import {
  getComposerCloudAccountId,
  restoreCloudComposerDrafts,
} from "../../state/use-composer-drafts";

const { removeCloudEnvironmentsSpy } = vi.hoisted(() => ({
  removeCloudEnvironmentsSpy: vi.fn<(accountId: string | null) => Promise<void>>(
    async () => undefined,
  ),
}));

vi.mock("@clerk/expo", () => ({
  ClerkProvider: vi.fn(),
  useAuth: vi.fn(),
}));

vi.mock("@clerk/expo/token-cache", () => ({
  tokenCache: {},
}));

vi.mock("../../lib/runtime", () => ({
  runtime: {
    runPromiseExit: vi.fn(async () => Exit.void),
  },
}));

vi.mock("../../connection/catalog", () => ({
  environmentCatalog: {
    removeRelayEnvironments: {},
  },
}));

vi.mock("./cloud-drafts", () => ({
  removeCloudEnvironments: {
    label: "cloud:test-remove-environments",
    run: (_registry: unknown, accountId: string | null) =>
      Effect.promise(() => removeCloudEnvironmentsSpy(accountId)),
  },
}));
vi.mock("./connectOnboarding", () => ({
  clearConnectOnboardingRequest: vi.fn(),
  requestConnectOnboarding: vi.fn(),
}));
vi.mock("../../state/use-composer-drafts", () => ({
  getComposerCloudAccountId: vi.fn(async () => null),
  restoreCloudComposerDrafts: vi.fn(async () => undefined),
}));

vi.mock("./publicConfig", () => ({
  resolveCloudPublicConfig: vi.fn(() => ({
    clerk: { publishableKey: null },
    relay: { url: null },
  })),
  resolveRelayClerkTokenOptions: vi.fn(),
}));

vi.mock("../agent-awareness/remoteRegistration", () => ({
  releaseAgentAwarenessRelayTokenProvider: vi.fn(),
  setAgentAwarenessRelayTokenProvider: vi.fn(),
  unregisterAgentAwarenessDeviceForCurrentUser: vi.fn(),
}));

type ClerkListener = (resources: {
  readonly client?: { readonly id: string };
  readonly user: { readonly id: string } | null;
}) => void;

function fakeClerk() {
  const listeners = new Set<ClerkListener>();
  const clerk = {
    session: null,
    addListener: (listener: ClerkListener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as Parameters<typeof cloudAccountService.attach>[0];
  const emit = (userId: string | null) => {
    for (const listener of listeners) {
      listener({
        client: { id: "client_live" },
        user: userId === null ? null : { id: userId },
      });
    }
  };
  return { clerk, emit };
}

afterEach(() => {
  deactivateCloudRelayAccount();
  vi.clearAllMocks();
  vi.mocked(getComposerCloudAccountId).mockResolvedValue(null);
  vi.mocked(restoreCloudComposerDrafts).mockResolvedValue(undefined);
  removeCloudEnvironmentsSpy.mockResolvedValue(undefined);
});

describe("CloudAuthProvider relay account isolation", () => {
  it("clears relay and agent-awareness credentials before cleanup can fail", async () => {
    const tokenProvider = async () => "account-1-token";
    activateCloudRelayAccount("account-1", tokenProvider);
    expect(appAtomRegistry.get(managedRelaySessionAtom)?.accountId).toBe("account-1");

    deactivateCloudRelayAccount();
    const cleanup = Promise.reject(new Error("Persistence removal failed.")).catch(() => undefined);

    expect(appAtomRegistry.get(managedRelaySessionAtom)).toBeNull();
    expect(vi.mocked(setAgentAwarenessRelayTokenProvider)).toHaveBeenLastCalledWith(null);
    await cleanup;
  });
});

describe("cloudAccountService", () => {
  it("activates the signed-in account once its drafts are restored", async () => {
    const { clerk, emit } = fakeClerk();
    using _detach = { [Symbol.dispose]: cloudAccountService.attach(clerk) };

    emit("account-1");
    expect(appAtomRegistry.get(managedRelaySessionAtom)).toBeNull();

    await vi.waitFor(() =>
      expect(appAtomRegistry.get(managedRelaySessionAtom)?.accountId).toBe("account-1"),
    );
    expect(vi.mocked(restoreCloudComposerDrafts)).toHaveBeenCalledWith("account-1");
    // Clerk already had this account on its first emission, so this is not a fresh sign-in.
    expect(vi.mocked(requestConnectOnboarding)).not.toHaveBeenCalled();
  });

  it("activates relay immediately on same-account cold start without awaiting draft restore disk I/O", async () => {
    const restoreDeferred = Promise.withResolvers<void>();
    vi.mocked(getComposerCloudAccountId).mockResolvedValue("account-1");
    vi.mocked(restoreCloudComposerDrafts).mockImplementationOnce(() => restoreDeferred.promise);

    const { clerk, emit } = fakeClerk();
    using _detach = { [Symbol.dispose]: cloudAccountService.attach(clerk) };

    emit("account-1");

    await vi.waitFor(() =>
      expect(appAtomRegistry.get(managedRelaySessionAtom)?.accountId).toBe("account-1"),
    );
    expect(vi.mocked(restoreCloudComposerDrafts)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(restoreCloudComposerDrafts)).toHaveBeenCalledWith("account-1");

    restoreDeferred.resolve();
    await restoreDeferred.promise;
  });

  it("blocks activation until cleanup and draft restore finish on a cold-start account switch", async () => {
    const cleanupDeferred = Promise.withResolvers<void>();
    const restoreDeferred = Promise.withResolvers<void>();
    vi.mocked(getComposerCloudAccountId).mockResolvedValue("account-old");
    removeCloudEnvironmentsSpy.mockImplementationOnce(() => cleanupDeferred.promise);
    vi.mocked(restoreCloudComposerDrafts).mockImplementationOnce(() => restoreDeferred.promise);

    const { clerk, emit } = fakeClerk();
    using _detach = { [Symbol.dispose]: cloudAccountService.attach(clerk) };

    emit("account-new");

    await vi.waitFor(() => expect(removeCloudEnvironmentsSpy).toHaveBeenCalledWith("account-old"));
    expect(appAtomRegistry.get(managedRelaySessionAtom)).toBeNull();
    expect(vi.mocked(restoreCloudComposerDrafts)).not.toHaveBeenCalled();

    cleanupDeferred.resolve();
    await vi.waitFor(() =>
      expect(vi.mocked(restoreCloudComposerDrafts)).toHaveBeenCalledWith("account-new"),
    );
    expect(appAtomRegistry.get(managedRelaySessionAtom)).toBeNull();

    restoreDeferred.resolve();
    await vi.waitFor(() =>
      expect(appAtomRegistry.get(managedRelaySessionAtom)?.accountId).toBe("account-new"),
    );
    expect(vi.mocked(restoreCloudComposerDrafts)).toHaveBeenCalledTimes(1);
  });

  it("drops credentials immediately on sign-out and awaits pending background draft restore before cleanup", async () => {
    const restoreDeferred = Promise.withResolvers<void>();
    vi.mocked(getComposerCloudAccountId).mockResolvedValue("account-1");
    vi.mocked(restoreCloudComposerDrafts).mockImplementationOnce(() => restoreDeferred.promise);

    const { clerk, emit } = fakeClerk();
    using _detach = { [Symbol.dispose]: cloudAccountService.attach(clerk) };

    emit("account-1");
    await vi.waitFor(() =>
      expect(appAtomRegistry.get(managedRelaySessionAtom)?.accountId).toBe("account-1"),
    );

    emit(null);
    expect(appAtomRegistry.get(managedRelaySessionAtom)).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(removeCloudEnvironmentsSpy).not.toHaveBeenCalled();

    restoreDeferred.resolve();
    await vi.waitFor(() => expect(removeCloudEnvironmentsSpy).toHaveBeenCalledWith("account-1"));
  });
});
