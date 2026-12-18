import { RegistryContext } from "@effect/atom-react";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { LinkedEnvironmentsStatus } from "../../state/threadHandoff";

const harness = vi.hoisted(() => ({
  canStart: true,
  canCancel: true,
  canLinkHere: true,
  canUpdateSettings: true,
  operateDenied: false,
  linksStatus: {
    loaded: true,
    supported: true,
    enabled: true,
    managed: false,
  } as LinkedEnvironmentsStatus,
  options: [
    {
      environmentId: "env-mac" as EnvironmentId,
      label: "Mac Studio",
      projectId: null,
      reason: null,
      projectSelectionRequired: false,
    },
  ],
  startCalls: [] as unknown[],
  cancelCalls: [] as unknown[],
  updateSettingsCalls: [] as unknown[],
  refreshedAtoms: [] as unknown[],
}));

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomRefresh: (atom: unknown) => () => {
      harness.refreshedAtoms.push(atom);
    },
  };
});
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress?: () => void }) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: (props: { label: string; disabled?: boolean; onPress?: () => void }) => (
    <button type="button" data-choice-row="true" disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: ({ title, children }: Children & { title: string }) => (
    <section aria-label={title}>{children}</section>
  ),
}));
vi.mock("./LinkRequestCard", () => ({ LINK_ACCESS_CHOICES: [] }));
vi.mock("./useHandoffProject", () => ({
  useHandoffProject: () => ({ projectId: undefined, clone: undefined, picker: null }),
}));
vi.mock("../../state/use-thread-outbox", () => ({
  threadHasQueuedMessages: () => false,
  useQueuedThreadKeys: () => new Set<string>(),
}));
vi.mock("../../state/peerPairingCode", () => ({
  mintPairingCodeOn: vi.fn(),
}));
vi.mock("../../state/peerLinks", () => ({
  peerLinkEnvironment: {
    list: () => "peer-links-list",
    link: {
      __tag: "peer-link",
      permissionAtom: () => Atom.make(() => harness.canLinkHere),
    },
  },
  useLinkableMachines: () => [],
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => ({
    data: atom === null ? null : { options: harness.options },
    successResult: null,
    error: null,
    failure: null,
    isPending: false,
    isSuccess: atom !== null,
    refresh: () => {
      harness.refreshedAtoms.push(atom);
    },
  }),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    updateSettings: {
      __tag: "update-settings",
      permissionAtom: () => Atom.make(() => harness.canUpdateSettings),
    },
  },
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => true,
  useEnvironmentScopeDenied: () => harness.operateDenied,
}));
vi.mock("../../state/threadHandoff", () => ({
  threadHandoffEnvironment: {
    options: () => "handoff-options",
    start: {
      __tag: "handoff-start",
      permissionAtom: () => Atom.make(() => harness.canStart),
    },
    cancel: {
      __tag: "handoff-cancel",
      permissionAtom: () => Atom.make(() => harness.canCancel),
    },
  },
  useLinkedEnvironmentsStatus: () => harness.linksStatus,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly __tag?: string }) => async (payload: unknown) => {
    if (command.__tag === "handoff-start") harness.startCalls.push(payload);
    if (command.__tag === "handoff-cancel") harness.cancelCalls.push(payload);
    if (command.__tag === "update-settings") harness.updateSettingsCalls.push(payload);
    return AsyncResult.success(undefined);
  },
}));

import { HandoffRequestCard } from "./HandoffRequestCard";

const ENV_ID = "env-source" as EnvironmentId;
const TARGET_ID = "env-mac" as EnvironmentId;
const THREAD_ID = "thread-1" as ThreadId;
const ITEM_ID = "turn-item-1" as TurnItemId;

const PROJECTED_ITEM: OrchestrationV2ProjectedTurnItem = {
  visibility: "local",
  item: {
    id: ITEM_ID,
    type: "handoff_request",
    threadId: THREAD_ID,
    runId: "run-1" as RunId,
    nodeId: null,
    sequence: 1,
    createdAt: "2026-12-18T19:00:00Z",
    handoffStatus: "pending",
    environmentId: TARGET_ID,
    label: "Mac Studio",
  },
} as unknown as OrchestrationV2ProjectedTurnItem;

function setup(overrides: Partial<typeof harness> = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(harness, {
    canStart: true,
    canCancel: true,
    canLinkHere: true,
    canUpdateSettings: true,
    operateDenied: false,
    linksStatus: { loaded: true, supported: true, enabled: true, managed: false },
    options: [
      {
        environmentId: TARGET_ID,
        label: "Mac Studio",
        projectId: null,
        reason: null,
        projectSelectionRequired: false,
      },
    ],
    startCalls: [],
    cancelCalls: [],
    updateSettingsCalls: [],
    refreshedAtoms: [],
    ...overrides,
  });

  const registry = AtomRegistry.make();
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <HandoffRequestCard
          environmentId={ENV_ID}
          projectedItem={PROJECTED_ITEM}
          iconColor="#888"
        />
      </RegistryContext.Provider>,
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

it("enables moving and declining when permitted and linked environments are on", async () => {
  using screen = setup();

  expect(screen.text()).not.toContain("Only someone who can run agents");
  expect(screen.text()).not.toContain("Checking permissions");
  expect(screen.button("Move")?.disabled).toBe(false);
  expect(screen.button("Not now")?.disabled).toBe(false);

  await screen.press("Move");
  expect(harness.startCalls).toEqual([
    {
      environmentId: ENV_ID,
      input: { threadId: THREAD_ID, environmentId: TARGET_ID, turnItemId: ITEM_ID },
    },
  ]);

  await screen.press("Not now");
  expect(harness.cancelCalls).toEqual([
    {
      environmentId: ENV_ID,
      input: { threadId: THREAD_ID, turnItemId: ITEM_ID },
    },
  ]);
});

it("offers 1-tap enable and keeps Not now enabled when linked environments are off", async () => {
  using screen = setup({
    linksStatus: { loaded: true, supported: true, enabled: false, managed: false },
  });

  expect(screen.text()).not.toContain("Only someone who can run agents");
  expect(screen.text()).toContain("Linked environments is turned off on this machine.");
  expect(screen.button("Enable Linked environments")?.disabled).toBe(false);
  expect(screen.button("Not now")?.disabled).toBe(false);
  expect(screen.button("Move")).toBeUndefined();

  await screen.press("Enable Linked environments");
  expect(harness.updateSettingsCalls).toEqual([
    {
      environmentId: ENV_ID,
      input: { patch: { linkedEnvironmentsEnabled: true } },
    },
  ]);
  expect(harness.refreshedAtoms).toContain("handoff-options");

  await screen.press("Not now");
  expect(harness.cancelCalls).toHaveLength(1);
});

it("falls back to Settings → Labs guidance without permission error when links are off and settings are read-only", () => {
  using screen = setup({
    canUpdateSettings: false,
    linksStatus: { loaded: true, supported: true, enabled: false, managed: false },
  });

  expect(screen.text()).not.toContain("Only someone who can run agents");
  expect(screen.text()).toContain("Settings → Labs");
  expect(screen.button("Enable Linked environments")).toBeUndefined();
  expect(screen.button("Not now")?.disabled).toBe(false);
});

it("shows neutral Checking permissions state while session permissions are unresolved", () => {
  using screen = setup({
    canStart: false,
    canCancel: false,
    operateDenied: false,
  });

  expect(screen.text()).not.toContain("Only someone who can run agents");
  expect(screen.text()).toContain("Checking permissions…");
  expect(screen.button("Move")?.disabled).toBe(true);
  expect(screen.button("Not now")?.disabled).toBe(true);
});

it("shows the permission notice and disables actions only when operate scope is explicitly denied", () => {
  using screen = setup({
    canStart: false,
    canCancel: false,
    operateDenied: true,
  });

  expect(screen.text()).toContain(
    "Only someone who can run agents on this machine can move it or decline.",
  );
  expect(screen.text()).not.toContain("Checking permissions");
  expect(screen.button("Move")?.disabled).toBe(true);
  expect(screen.button("Not now")?.disabled).toBe(true);
});
