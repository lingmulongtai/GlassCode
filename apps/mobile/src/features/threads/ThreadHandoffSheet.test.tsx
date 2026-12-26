import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentRegistry as EnvironmentRegistryNamespace } from "@t3tools/client-runtime/connection";
import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type AuthEnvironmentScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { LinkedEnvironmentsStatus } from "../../state/threadHandoff";

const harness = vi.hoisted(() => ({
  sessionScopes: ["settings:write"] as ReadonlyArray<AuthEnvironmentScope> | null,
  linksStatus: {
    loaded: true,
    supported: true,
    enabled: false,
    managed: false,
  } as LinkedEnvironmentsStatus,
  updateSettingsResult: { linkedEnvironmentsEnabled: true },
  updateSettingsCalls: [] as unknown[],
  refreshedAtoms: [] as unknown[],
  sessionStateAtom: null as
    | ((id: EnvironmentId) => Atom.Writable<AsyncResult.AsyncResult<AuthSessionState, unknown>>)
    | null,
}));

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: ({
    children,
    onPress,
    disabled,
  }: Children & { onPress?: () => void; disabled?: boolean }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    goBack: () => {},
    navigate: () => {},
    isFocused: () => true,
    getState: () => ({ routes: [] }),
  }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomRefresh: (atom: unknown) => () => {
      harness.refreshedAtoms.push(atom);
    },
  };
});
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => null,
}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: {
    label: string;
    disabled?: boolean;
    loading?: boolean;
    onPress?: () => void;
  }) => (
    <button
      type="button"
      data-loading={props.loading ? "true" : "false"}
      disabled={Boolean(props.disabled || props.loading)}
      onClick={props.onPress}
    >
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ui/SheetGlassRoot", () => ({
  SheetGlassRoot: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => () => {},
}));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: ({ children }: Children) => <section>{children}</section>,
}));
vi.mock("./LinkRequestCard", () => ({ LINK_ACCESS_CHOICES: [] }));
vi.mock("./useHandoffProject", () => ({
  useHandoffProject: () => ({ projectId: undefined, clone: undefined, picker: null }),
}));
vi.mock("../../state/entities", () => ({ useThreadShell: () => null }));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: [], presentationById: new Map() }),
}));
vi.mock("../../state/peerLinks", () => ({
  peerLinkEnvironment: {
    list: () => "peer-links-list",
    link: {
      __tag: "peer-link",
      permissionAtom: () => Atom.make(() => true),
    },
  },
  useLinkableMachines: () => [],
}));
vi.mock("../../state/peerPairingCode", () => ({ mintPairingCodeOn: vi.fn() }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => ({
    data: atom === null ? null : { options: [] },
    error: null,
    refresh: () => {},
  }),
}));
vi.mock("@t3tools/client-runtime/state/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@t3tools/client-runtime/state/session")>();
  const { AsyncResult: AR, Atom: A } = await import("effect/reactivity");
  const sessionStateAtom = A.family((_id: EnvironmentId) =>
    A.make<AsyncResult.AsyncResult<AuthSessionState, unknown>>(AR.initial()),
  );
  harness.sessionStateAtom = sessionStateAtom;
  return {
    ...actual,
    createEnvironmentSessionAtoms: () => ({ sessionStateAtom }),
  };
});
vi.mock("../../state/server", async () => {
  const [
    { createEnvironmentRpcCommand },
    { EnvironmentRegistry },
    { WS_METHODS },
    Layer,
    { Atom: A },
  ] = await Promise.all([
    import("@t3tools/client-runtime/state/runtime"),
    import("@t3tools/client-runtime/connection"),
    import("@t3tools/contracts/rpc"),
    import("effect/Layer"),
    import("effect/reactivity"),
  ]);
  const runtime = A.runtime(
    Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
      run: (_id: EnvironmentId, effect: Effect.Effect<unknown>) => effect,
    } as unknown as EnvironmentRegistryNamespace.EnvironmentRegistry["Service"]),
  );
  const updateSettings = Object.assign(
    createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:update-settings",
      tag: WS_METHODS.serverUpdateSettings,
    }),
    { __tag: "update-settings" as const },
  );
  return { serverEnvironment: { updateSettings } };
});
vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/threadHandoff", () => ({
  threadHandoffEnvironment: {
    options: () => "handoff-options",
    start: { __tag: "handoff-start" },
  },
  useLinkedEnvironmentsStatus: () => harness.linksStatus,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { threadShellAtom: () => Atom.make(() => null) },
  startOpeningEnvironmentThread: () => {},
  threadEnvironment: { interruptTurn: { __tag: "interrupt-turn" } },
}));
vi.mock("../../state/use-thread-outbox", () => ({
  threadHasQueuedMessages: () => false,
  useQueuedThreadKeys: () => new Set<string>(),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly __tag?: string }) => async (payload: unknown) => {
    if (command.__tag === "update-settings") {
      harness.updateSettingsCalls.push(payload);
      return AsyncResult.success(harness.updateSettingsResult);
    }
    return AsyncResult.success(undefined);
  },
}));

import { ThreadHandoffSheet } from "./ThreadHandoffSheet";

const ENV_ID = "env-source" as EnvironmentId;
const THREAD_ID = "thread-1" as ThreadId;

function setup(overrides: Partial<typeof harness> = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(harness, {
    sessionScopes: [AuthSettingsWriteScope],
    linksStatus: { loaded: true, supported: true, enabled: false, managed: false },
    updateSettingsResult: { linkedEnvironmentsEnabled: true },
    updateSettingsCalls: [],
    refreshedAtoms: [],
    ...overrides,
  });

  const registry = AtomRegistry.make();
  if (harness.sessionStateAtom !== null) {
    registry.set(
      harness.sessionStateAtom(ENV_ID),
      harness.sessionScopes === null
        ? AsyncResult.initial()
        : AsyncResult.success({
            authenticated: true,
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "t3_session",
            },
            scopes: harness.sessionScopes,
            permissions: harness.sessionScopes,
          }),
    );
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <StrictMode>
        <RegistryContext.Provider value={registry}>
          <ThreadHandoffSheet
            route={{
              params: { environmentId: ENV_ID, threadId: THREAD_ID },
            }}
          />
        </RegistryContext.Provider>
      </StrictMode>,
    ),
  );
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((el) => el.textContent === label);

  return {
    text: () => container.textContent ?? "",
    button,
    async press(label: string) {
      const target = button(label);
      if (!target) throw new Error(`Missing button: ${label}`);
      await act(async () => {
        target.click();
      });
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
    },
  };
}

it("completes Enable Linked environments under StrictMode without sticking in loading state", async () => {
  using screen = setup({
    updateSettingsResult: { linkedEnvironmentsEnabled: true },
  });

  await screen.press("Enable Linked environments");
  expect(harness.updateSettingsCalls).toEqual([
    {
      environmentId: ENV_ID,
      input: { patch: { linkedEnvironmentsEnabled: true } },
    },
  ]);
  expect(screen.button("Enable Linked environments")?.dataset.loading).toBe("false");
  expect(harness.refreshedAtoms).toEqual(["handoff-options", "peer-links-list"]);
});

it("surfaces an error under StrictMode when updateSettings returns linkedEnvironmentsEnabled false", async () => {
  using screen = setup({
    updateSettingsResult: { linkedEnvironmentsEnabled: false },
  });

  await screen.press("Enable Linked environments");
  expect(screen.button("Enable Linked environments")?.dataset.loading).toBe("false");
  expect(screen.text()).toContain(
    "Could not enable Linked environments on this machine. Update T3 Code on that machine or turn it on in Settings → Labs.",
  );
  expect(harness.refreshedAtoms).toEqual([]);
});

it("hides Enable Linked environments when session lacks settings:write", () => {
  using screen = setup({
    sessionScopes: [AuthOrchestrationOperateScope],
  });

  expect(screen.button("Enable Linked environments")).toBeUndefined();
  expect(screen.text()).toContain("Settings → Labs");
});
