import { AuthFilesystemReadScope, type AuthSessionState } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const FIXED_NOW_MS = 2_000_000_000_000;
const PAST_EXPIRES_AT = FIXED_NOW_MS - 1_000;
const FUTURE_EXPIRES_AT = FIXED_NOW_MS + 3_600_000;

const state = vi.hoisted(() => ({
  nowMs: 2_000_000_000_000,
  session: null as Pick<AuthSessionState, "authenticated" | "scopes"> | null,
  phase: "connected" as "connected" | "offline",
  assetAtom: {},
  atomValue: null as unknown as AsyncResult.AsyncResult<
    { relativeUrl: string; expiresAt: number },
    unknown
  >,
  mint: vi.fn(),
  assetQuery: vi.fn(),
  invalidate: vi.fn(),
  refreshAtom: vi.fn(),
  executeQuery: vi.fn(),
  preparedConnectionAtom: null as unknown,
  hookIndex: 0,
  hookStates: [] as Array<unknown>,
  effects: [] as Array<() => void>,
}));

vi.mock("react", () => ({
  useCallback: <A>(callback: A) => callback,
  useState: <T>(initial: T) => {
    const idx = state.hookIndex++;
    if (!(idx in state.hookStates)) {
      state.hookStates[idx] = initial;
    }
    const setValue = (next: T | ((prev: T) => T)) => {
      state.hookStates[idx] =
        typeof next === "function" ? (next as (prev: T) => T)(state.hookStates[idx] as T) : next;
    };
    return [state.hookStates[idx] as T, setValue] as const;
  },
  useEffect: (effect: () => void) => {
    state.effects.push(effect);
  },
  useSyncExternalStore: <T>(_subscribe: unknown, getSnapshot: () => T) => getSnapshot(),
}));
vi.mock("../lib/clock", () => ({
  useDeadlinePassed: (deadlineMs: number | null) =>
    deadlineMs !== null && state.nowMs >= deadlineMs,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomMount: () => undefined,
  useAtomSubscribe: () => undefined,
  useAtomValue: (atom: unknown) =>
    atom === state.assetAtom ? state.atomValue : AsyncResult.initial(false),
}));
vi.mock("./atom-registry", () => ({
  appAtomRegistry: {
    get: () => AsyncResult.initial(false),
    refresh: state.refreshAtom,
  },
}));
vi.mock("./session", () => ({
  environmentSession: {
    sessionStateAtom: () => ({}),
    preparedConnectionValueAtom: () => state.preparedConnectionAtom,
  },
  usePreparedConnection: () => ({ _tag: "Some", value: { httpBaseUrl: "https://host.test" } }),
}));
vi.mock("./presentation", () => ({
  useEnvironmentConnection: () => ({
    isReady: true,
    connection: { phase: state.phase, error: null },
  }),
}));
vi.mock("./query", () => ({
  useEnvironmentQuery: () => ({ data: state.session, error: null }),
}));
vi.mock("./projectClones", () => ({ environmentProjectCloneListAtom: () => null }));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../connection/catalog", () => ({
  environmentCatalog: { sessionGenerationAtom: () => null },
}));
vi.mock("@t3tools/client-runtime/state/assets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/assets")>()),
  createAssetEnvironmentAtoms: () => ({
    createUrl: state.assetQuery,
    invalidate: state.invalidate,
  }),
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  executeAtomQuery: state.executeQuery,
}));
vi.mock("./use-atom-query-runner", () => ({ useAtomQueryRunner: () => state.mint }));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  return { ...gt, useMessages: () => gt.mSource };
});

import { useAssetUrlState, useImageAssetUrlState } from "./assets";

const environmentId = EnvironmentId.make("asset-environment");
const threadId = ThreadId.make("asset-thread");
const resource = { _tag: "media-file", threadId, path: "/repo/image.png" } as const;

function renderHook<T>(fn: () => T): T {
  state.hookIndex = 0;
  state.effects = [];
  const value = fn();
  for (const effect of state.effects) effect();
  return value;
}

beforeEach(() => {
  state.nowMs = FIXED_NOW_MS;
  state.session = null;
  state.phase = "connected";
  state.hookIndex = 0;
  state.hookStates = [];
  state.effects = [];
  state.atomValue = AsyncResult.success({
    relativeUrl: "/api/assets/image.png",
    expiresAt: FUTURE_EXPIRES_AT,
  });
  state.assetQuery.mockReset().mockReturnValue(state.assetAtom);
  state.invalidate.mockReset();
  state.refreshAtom.mockReset();
  state.mint.mockReset().mockResolvedValue(
    AsyncResult.success({
      relativeUrl: "/api/assets/image.png",
      expiresAt: FUTURE_EXPIRES_AT,
    }),
  );
});

it.each(["workspace-file"] as const)("keeps %s loading until its file grant resolves", (_tag) => {
  expect(renderHook(() => useAssetUrlState(environmentId, { ...resource, _tag }))).toEqual({
    _tag: "Loading",
  });
  expect(state.assetQuery).not.toHaveBeenCalled();

  state.session = { authenticated: true, scopes: [AuthFilesystemReadScope] };
  expect(renderHook(() => useAssetUrlState(environmentId, { ...resource, _tag }))).toEqual({
    _tag: "Success",
    expiresAt: FUTURE_EXPIRES_AT,
    url: "https://host.test/api/assets/image.png",
  });
});

it("hides host assets with a denied grant while preserving attachments", () => {
  state.session = { authenticated: true, scopes: [] };
  expect(renderHook(() => useAssetUrlState(environmentId, resource))).toEqual({
    _tag: "Failure",
    reason: "missing-file-access",
  });
  expect(state.assetQuery).not.toHaveBeenCalled();
  expect(
    renderHook(() =>
      useAssetUrlState(environmentId, { _tag: "attachment", attachmentId: "upload" }),
    ),
  ).toEqual({
    _tag: "Success",
    expiresAt: FUTURE_EXPIRES_AT,
    url: "https://host.test/api/assets/image.png",
  });
});

it("treats expired cached URLs as Loading, triggers one refresh, and guards against refresh loops", () => {
  state.session = { authenticated: true, scopes: [AuthFilesystemReadScope] };
  state.atomValue = AsyncResult.success({
    relativeUrl: "/api/assets/stale/image.png",
    expiresAt: PAST_EXPIRES_AT,
  });

  // First render hides the expired URL and refreshes the atom once.
  expect(renderHook(() => useImageAssetUrlState(environmentId, resource))).toEqual({
    _tag: "Loading",
  });
  expect(state.invalidate).toHaveBeenCalledTimes(1);
  expect(state.refreshAtom).toHaveBeenCalledTimes(1);

  // While the refresh is in flight, stays Loading without triggering another refresh.
  state.atomValue = AsyncResult.waiting(state.atomValue);
  expect(renderHook(() => useImageAssetUrlState(environmentId, resource))).toEqual({
    _tag: "Loading",
  });
  expect(state.refreshAtom).toHaveBeenCalledTimes(1);

  // If the server still returns an expired-looking URL (clock skew), stops looping and renders it.
  state.atomValue = AsyncResult.success({
    relativeUrl: "/api/assets/stale/image.png",
    expiresAt: PAST_EXPIRES_AT,
  });
  expect(renderHook(() => useImageAssetUrlState(environmentId, resource))).toMatchObject({
    _tag: "Success",
    url: "https://host.test/api/assets/stale/image.png",
  });
  expect(state.refreshAtom).toHaveBeenCalledTimes(1);

  // Once a fresh URL arrives, renders it normally.
  state.atomValue = AsyncResult.success({
    relativeUrl: "/api/assets/fresh/image.png",
    expiresAt: FUTURE_EXPIRES_AT,
  });
  expect(renderHook(() => useImageAssetUrlState(environmentId, resource))).toEqual({
    _tag: "Success",
    expiresAt: FUTURE_EXPIRES_AT,
    url: "https://host.test/api/assets/fresh/image.png",
  });
});
