/* oxlint-disable t3code/no-mock-soup-in-tests -- Mobile React Native sheets require jsdom stubs for native UI/haptics and atom modules in Vitest. */
import { RegistryContext } from "@effect/atom-react";
import {
  AuthDiagnosticsReadScope,
  AuthSettingsWriteScope,
  type AuthEnvironmentScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettingsPatch, UsageModelPriceOverride } from "@t3tools/contracts/settings";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import type { ModelTotals } from "@t3tools/shared/usageMerge";
import { AsyncResult, AtomRegistry, type Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface MockPresentation {
  readonly entry: { readonly target: { readonly label: string } };
  readonly connection: { readonly phase: string };
  readonly serverConfig: MockServerConfig | null;
}

interface MockSettings {
  readonly usagePriceOverrides: Readonly<Record<string, UsageModelPriceOverride>>;
  readonly usageModelAliases: Readonly<Record<string, string>>;
}

interface MockServerConfig {
  readonly environment: {
    readonly capabilities: {
      readonly usageModelAliases?: boolean;
    };
  };
}

const mocks = vi.hoisted(() => ({
  updateSettings:
    vi.fn<
      (input: {
        environmentId: EnvironmentId;
        input: { patch: ServerSettingsPatch };
      }) => Promise<{ readonly _tag: "Success" | "Failure" }>
    >(),
  selectionAsync: vi.fn<() => Promise<void>>(),
  notificationAsync: vi.fn<() => Promise<void>>(),
  presentationsAtom: null as Atom.Writable<Map<EnvironmentId, MockPresentation>> | null,
  settingsMapAtom: null as Atom.Writable<Map<EnvironmentId, MockSettings | null>> | null,
  configMapAtom: null as Atom.Writable<Map<EnvironmentId, MockServerConfig | null>> | null,
  sessionMapAtom: null as Atom.Writable<
    Map<EnvironmentId, AsyncResult.AsyncResult<AuthSessionState, unknown>>
  > | null,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: { checked?: boolean; selected?: boolean; disabled?: boolean };
  }) => (
    <button
      type="button"
      role={accessibilityRole === "checkbox" ? "checkbox" : undefined}
      aria-checked={accessibilityState?.checked}
      aria-pressed={accessibilityState?.selected}
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));

vi.mock("expo-haptics", () => ({
  selectionAsync: mocks.selectionAsync,
  notificationAsync: mocks.notificationAsync,
  NotificationFeedbackType: { Success: "success" },
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useLocale: () => "en", useMessages: () => gt.mSource };
});

vi.mock("../../i18n/formattingLocale", () => ({
  useFormattingLocale: () => "en-US",
}));

vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: ({ provider }: { provider: string | null | undefined }) => (
    <span data-provider-icon={provider ?? ""} />
  ),
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-symbol={name} />,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: ({
    value,
    onChangeText,
    placeholder,
    accessibilityLabel,
    editable = true,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    placeholder?: string;
    accessibilityLabel?: string;
    editable?: boolean;
  }) => (
    <input
      aria-label={accessibilityLabel}
      placeholder={placeholder}
      value={value ?? ""}
      disabled={!editable}
      onChange={(event) => onChangeText?.(event.target.value)}
    />
  ),
}));

vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    loading,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    loading?: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={Boolean(disabled || loading)} onClick={onPress}>
      {label}
    </button>
  ),
}));

vi.mock("../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: { message: string }) => <div role="alert">{message}</div>,
}));

vi.mock("../../components/ui/Sheet", () => ({
  Sheet: ({
    title,
    children,
  }: {
    title: string;
    onClose: () => void;
    dismissDisabled?: boolean;
    children?: ReactNode;
  }) => (
    <section data-sheet-title={title}>
      <h1>{title}</h1>
      {children}
    </section>
  ),
}));

vi.mock("../../components/ui/KeyboardSheetBody", () => ({
  KeyboardSheetBody: ({ toolbar, children }: { toolbar?: ReactNode; children?: ReactNode }) => (
    <div>
      <div>{children}</div>
      {toolbar ? <footer data-testid="sheet-toolbar">{toolbar}</footer> : null}
    </div>
  ),
}));

vi.mock("../../components/ui/SheetScrollView", () => ({
  SheetScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../../components/ui/RowPressable", () => ({
  RowPressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: { checked?: boolean; selected?: boolean; disabled?: boolean };
  }) => (
    <button
      type="button"
      role={accessibilityRole === "checkbox" ? "checkbox" : undefined}
      aria-checked={accessibilityState?.checked}
      aria-pressed={accessibilityState?.selected}
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));

vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    selected,
    onSelect,
  }: {
    options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    selected: string;
    onSelect: (value: string) => void;
  }) => (
    <div role="tablist">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === selected}
          onClick={() => onSelect(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
}));

vi.mock("../../state/presentation", async () => {
  const { Atom: A } = await import("effect/reactivity");
  const presentationsAtom = A.make(new Map<EnvironmentId, MockPresentation>());
  mocks.presentationsAtom = presentationsAtom;
  return {
    environmentPresentations: {
      presentationsAtom,
    },
  };
});

vi.mock("../../state/server", async () => {
  const { Atom: A } = await import("effect/reactivity");
  const settingsMapAtom = A.make(new Map<EnvironmentId, MockSettings | null>());
  const configMapAtom = A.make(new Map<EnvironmentId, MockServerConfig | null>());
  mocks.settingsMapAtom = settingsMapAtom;
  mocks.configMapAtom = configMapAtom;
  return {
    serverEnvironment: {
      settingsValueAtom: A.family((environmentId: EnvironmentId) =>
        A.make((get) => get(settingsMapAtom).get(environmentId) ?? null),
      ),
      configValueAtom: A.family((environmentId: EnvironmentId) =>
        A.make((get) => get(configMapAtom).get(environmentId) ?? null),
      ),
      updateSettings: {},
    },
  };
});

vi.mock("../../state/session", async () => {
  const { AsyncResult: AR, Atom: A } = await import("effect/reactivity");
  const sessionMapAtom = A.make(
    new Map<EnvironmentId, AsyncResult.AsyncResult<AuthSessionState, unknown>>(),
  );
  mocks.sessionMapAtom = sessionMapAtom;
  return {
    environmentSession: {
      sessionStateAtom: A.family((environmentId: EnvironmentId) =>
        A.make((get) => get(sessionMapAtom).get(environmentId) ?? AR.initial()),
      ),
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => mocks.updateSettings,
}));

import { UsageModelPricesSheet, useUsagePriceTargets } from "./UsageModelPricesSheet";

function makeSession(permissions: readonly AuthEnvironmentScope[]): AuthSessionState {
  return {
    authenticated: true,
    permissions: [...permissions],
    scopes: [],
  } as unknown as AuthSessionState;
}

function makeModel(input: {
  readonly model: string;
  readonly provider: UsageProviderKind;
  readonly totalTokens?: number;
  readonly unpriced?: boolean;
  readonly records?: number;
  readonly unpricedRecords?: number;
}): ModelTotals {
  const totalTokens = input.totalTokens ?? 100_000;
  const records = input.records ?? 10;
  const unpriced = input.unpriced ?? true;
  const unpricedRecords = input.unpricedRecords ?? (unpriced ? records : 0);
  const fullyUnpriced = records > 0 && unpricedRecords >= records;
  return {
    model: input.model,
    provider: input.provider,
    costUsd: fullyUnpriced ? 0 : 1.25,
    totalTokens,
    tokens: {
      uncachedInputTokens: totalTokens * 0.7,
      cachedInputTokens: totalTokens * 0.2,
      cacheCreationTokens: 0,
      outputTokens: totalTokens * 0.1,
      reasoningTokens: 0,
    },
    records,
    unpricedRecords,
    unpricedTokens: records > 0 ? (totalTokens * unpricedRecords) / records : 0,
    costShare: fullyUnpriced ? 0 : 0.5,
    tokenShare: 0.25,
  };
}

interface EnvFixture {
  readonly id: string;
  readonly label?: string;
  readonly phase?: string;
  readonly prices?: Readonly<Record<string, UsageModelPriceOverride>>;
  readonly aliases?: Readonly<Record<string, string>>;
  readonly supportsAliases?: boolean;
  readonly settingsLoaded?: boolean;
  readonly session?: AsyncResult.AsyncResult<AuthSessionState, unknown>;
}

function seedEnvironments(registry: AtomRegistry.AtomRegistry, envs: readonly EnvFixture[]) {
  const presentations = new Map<EnvironmentId, MockPresentation>();
  const settings = new Map<EnvironmentId, MockSettings | null>();
  const configs = new Map<EnvironmentId, MockServerConfig | null>();
  const sessions = new Map<EnvironmentId, AsyncResult.AsyncResult<AuthSessionState, unknown>>();

  for (const env of envs) {
    const id = EnvironmentId.make(env.id);
    const config: MockServerConfig = {
      environment: {
        capabilities: {
          usageModelAliases: env.supportsAliases ?? true,
        },
      },
    };
    presentations.set(id, {
      entry: { target: { label: env.label ?? env.id } },
      connection: { phase: env.phase ?? "connected" },
      serverConfig: env.settingsLoaded === false ? null : config,
    });
    settings.set(
      id,
      env.settingsLoaded === false
        ? null
        : {
            usagePriceOverrides: env.prices ?? {},
            usageModelAliases: env.aliases ?? {},
          },
    );
    configs.set(id, env.settingsLoaded === false ? null : config);
    sessions.set(id, env.session ?? AsyncResult.success(makeSession([AuthSettingsWriteScope])));
  }

  registry.set(mocks.presentationsAtom!, presentations);
  registry.set(mocks.settingsMapAtom!, settings);
  registry.set(mocks.configMapAtom!, configs);
  registry.set(mocks.sessionMapAtom!, sessions);
}

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === text,
  );
}

let root: Root;
let container: HTMLDivElement;
let registry: AtomRegistry.AtomRegistry;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  registry = AtomRegistry.make();
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue({ _tag: "Success" });
  mocks.selectionAsync.mockReset();
  mocks.selectionAsync.mockResolvedValue(undefined);
  mocks.notificationAsync.mockReset();
  mocks.notificationAsync.mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("UsageModelPricesSheet", () => {
  it("renders all suggested unpriced models pre-selected in overview mode and applies the exact aliases and price overrides patch", async () => {
    const envId = EnvironmentId.make("macbook");
    const onClose = vi.fn();
    seedEnvironments(registry, [{ id: "macbook", label: "MacBook Pro" }]);

    const models: readonly ModelTotals[] = [
      makeModel({ model: "muse-glimmer-1.5-30b", provider: "muse", totalTokens: 500_000 }),
      makeModel({ model: "antigravity-model-1535", provider: "antigravity", totalTokens: 400_000 }),
      makeModel({ model: "gpt-5.3-codex-spark", provider: "codex", totalTokens: 300_000 }),
      makeModel({ model: "codex-auto-review", provider: "codex", totalTokens: 200_000 }),
      makeModel({
        model: "gemini-4-neon",
        provider: "antigravity",
        totalTokens: 800_000,
        unpriced: false,
      }),
    ];

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={null}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    const checkboxes = [...container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
    expect(checkboxes).toHaveLength(4);
    for (const checkbox of checkboxes) {
      expect(checkbox.getAttribute("aria-checked")).toBe("true");
    }

    // Confirmed alias has no Estimate pill; estimated price overrides display Estimate pills.
    const estimateCheckboxes = checkboxes.filter((checkbox) =>
      checkbox.textContent?.includes("Estimate"),
    );
    expect(estimateCheckboxes).toHaveLength(3);
    expect(
      checkboxes
        .find((checkbox) => checkbox.textContent?.includes("antigravity-model-1535"))
        ?.textContent?.includes("Estimate"),
    ).toBe(false);

    const applyButton = findButtonByText(container, "Apply 4 suggested");
    expect(applyButton).toBeDefined();
    expect(applyButton!.disabled).toBe(false);

    await act(async () => {
      applyButton!.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: envId,
      input: {
        patch: {
          usagePriceOverrides: {
            "muse-glimmer-1.5-30b": {
              inputCostPerMillionTokens: 0.35,
              outputCostPerMillionTokens: 1.5,
              cacheReadCostPerMillionTokens: 0.04,
            },
            "gpt-5.3-codex-spark": {
              inputCostPerMillionTokens: 1.75,
              outputCostPerMillionTokens: 14,
              cacheReadCostPerMillionTokens: 0.175,
            },
            "codex-auto-review": {
              inputCostPerMillionTokens: 0.75,
              outputCostPerMillionTokens: 4.5,
              cacheReadCostPerMillionTokens: 0.075,
            },
          },
          usageModelAliases: {
            "antigravity-model-1535": "gemini-4-neon",
          },
        },
      },
    });
    expect(mocks.notificationAsync).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("pre-fills muse-glimmer-1.5-30b estimate in single-model mode, applies Free ($0.00) preset, and saves usagePriceOverrides", async () => {
    const envId = EnvironmentId.make("macbook");
    const onClose = vi.fn();
    seedEnvironments(registry, [{ id: "macbook", label: "MacBook Pro" }]);

    const models: readonly ModelTotals[] = [
      makeModel({ model: "muse-glimmer-1.5-30b", provider: "muse", totalTokens: 250_000 }),
    ];

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={null}
            initialModel={{ model: "muse-glimmer-1.5-30b", provider: "muse" }}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    const inputField = container.querySelector<HTMLInputElement>('input[aria-label="Input"]')!;
    const outputField = container.querySelector<HTMLInputElement>('input[aria-label="Output"]')!;
    const cacheReadField = container.querySelector<HTMLInputElement>(
      'input[aria-label="Cache read"]',
    )!;
    const cacheWriteField = container.querySelector<HTMLInputElement>(
      'input[aria-label="Cache write"]',
    )!;

    expect(inputField.value).toBe("0.35");
    expect(outputField.value).toBe("1.5");
    expect(cacheReadField.value).toBe("0.04");
    expect(cacheWriteField.value).toBe("");

    const freeButton = findButtonByText(container, "Free ($0.00)");
    expect(freeButton).toBeDefined();
    act(() => freeButton!.click());

    expect(inputField.value).toBe("0");
    expect(outputField.value).toBe("0");
    expect(cacheReadField.value).toBe("0");
    expect(cacheWriteField.value).toBe("0");

    const saveButton = findButtonByText(container, "Save");
    expect(saveButton).toBeDefined();
    expect(saveButton!.disabled).toBe(false);

    await act(async () => {
      saveButton!.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: envId,
      input: {
        patch: {
          usagePriceOverrides: {
            "muse-glimmer-1.5-30b": {
              inputCostPerMillionTokens: 0,
              outputCostPerMillionTokens: 0,
              cacheReadCostPerMillionTokens: 0,
              cacheWriteCostPerMillionTokens: 0,
            },
          },
        },
      },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows Reset for an already-customized model and sends { [model]: null } on click", async () => {
    const envId = EnvironmentId.make("macbook");
    const onClose = vi.fn();
    seedEnvironments(registry, [
      {
        id: "macbook",
        label: "MacBook Pro",
        prices: {
          "custom-model": {
            inputCostPerMillionTokens: 2,
            outputCostPerMillionTokens: 8,
          },
        },
      },
    ]);

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={[makeModel({ model: "custom-model", provider: "codex", unpriced: false })]}
            initialSelectedEnvironmentIds={null}
            initialModel={{ model: "custom-model", provider: "codex" }}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    const resetButton = findButtonByText(container, "Reset");
    expect(resetButton).toBeDefined();
    expect(resetButton!.disabled).toBe(false);

    await act(async () => {
      resetButton!.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: envId,
      input: {
        patch: {
          usagePriceOverrides: {
            "custom-model": null,
          },
        },
      },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("blocks read-only and offline environments from writes and never calls updateSettings without AuthSettingsWriteScope", async () => {
    const onClose = vi.fn();
    seedEnvironments(registry, [
      {
        id: "readonly-env",
        label: "Read-Only Mac",
        session: AsyncResult.success(makeSession([AuthDiagnosticsReadScope])),
      },
      {
        id: "offline-env",
        label: "Offline Linux",
        phase: "disconnected",
        settingsLoaded: false,
      },
    ]);

    let observedTargets: ReturnType<typeof useUsagePriceTargets> = [];
    function TargetProbe() {
      observedTargets = useUsagePriceTargets();
      return null;
    }

    const models: readonly ModelTotals[] = [
      makeModel({ model: "muse-glimmer-1.5-30b", provider: "muse", totalTokens: 150_000 }),
    ];

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <TargetProbe />
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={null}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    expect(observedTargets.map((target) => [target.label, target.unavailable])).toEqual([
      ["Read-Only Mac", "Read-only access"],
      ["Offline Linux", "Offline"],
    ]);

    const applyButton = findButtonByText(container, "Apply 1 suggested");
    expect(applyButton).toBeDefined();
    expect(applyButton!.disabled).toBe(true);

    await act(async () => {
      applyButton!.click();
    });
    expect(mocks.updateSettings).not.toHaveBeenCalled();

    act(() => root.unmount());
    root = createRoot(container);

    seedEnvironments(registry, [
      {
        id: "readonly-env",
        label: "Read-Only Mac",
        prices: {
          "muse-glimmer-1.5-30b": {
            inputCostPerMillionTokens: 1,
            outputCostPerMillionTokens: 2,
          },
        },
        session: AsyncResult.success(makeSession([AuthDiagnosticsReadScope])),
      },
      {
        id: "pending-env",
        label: "Pending Mac",
        session: AsyncResult.initial(true),
      },
    ]);

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <TargetProbe />
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={null}
            initialModel={{ model: "muse-glimmer-1.5-30b", provider: "muse" }}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    expect(observedTargets.map((target) => [target.label, target.unavailable])).toEqual([
      ["Read-Only Mac", "Read-only access"],
      ["Pending Mac", "Checking permissions…"],
    ]);

    const saveButton = findButtonByText(container, "Save");
    const resetButton = findButtonByText(container, "Reset");
    expect(saveButton).toBeDefined();
    expect(resetButton).toBeDefined();
    expect(saveButton!.disabled).toBe(true);
    expect(resetButton!.disabled).toBe(true);

    await act(async () => {
      saveButton!.click();
      resetButton!.click();
    });
    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("writes only to writable targets when mixed with a read-only environment and shows retry state for failures", async () => {
    const writableId = EnvironmentId.make("writable-mac");
    const onClose = vi.fn();
    seedEnvironments(registry, [
      {
        id: "writable-mac",
        label: "Writable Mac",
        session: AsyncResult.success(makeSession([AuthSettingsWriteScope])),
      },
      {
        id: "readonly-box",
        label: "Read-Only Box",
        session: AsyncResult.success(makeSession([AuthDiagnosticsReadScope])),
      },
    ]);

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={[makeModel({ model: "muse-glimmer-1.5-30b", provider: "muse" })]}
            initialSelectedEnvironmentIds={null}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    const applyButton = findButtonByText(container, "Apply 1 suggested")!;
    expect(applyButton.disabled).toBe(false);

    await act(async () => {
      applyButton.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: writableId,
      input: {
        patch: {
          usagePriceOverrides: {
            "muse-glimmer-1.5-30b": {
              inputCostPerMillionTokens: 0.35,
              outputCostPerMillionTokens: 1.5,
              cacheReadCostPerMillionTokens: 0.04,
            },
          },
        },
      },
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(findButtonByText(container, "Retry failed")).toBeDefined();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Read-Only Box");
  });

  it("navigates from overview to single-model alias editor, picks a priced model, saves alias, and returns to overview", async () => {
    const envId = EnvironmentId.make("macbook");
    const onClose = vi.fn();
    seedEnvironments(registry, [{ id: "macbook", label: "MacBook Pro" }]);

    const models: readonly ModelTotals[] = [
      makeModel({ model: "antigravity-model-1535", provider: "antigravity", totalTokens: 400_000 }),
      makeModel({
        model: "gemini-4-neon",
        provider: "antigravity",
        totalTokens: 600_000,
        unpriced: false,
      }),
      makeModel({
        model: "gemini-4-hydrogen",
        provider: "antigravity",
        totalTokens: 500_000,
        unpriced: false,
      }),
      makeModel({
        model: "claude-opus-4-6",
        provider: "claude",
        totalTokens: 900_000,
        unpriced: false,
      }),
    ];

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={null}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    const editButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit antigravity-model-1535"]',
    );
    expect(editButton).not.toBeNull();
    act(() => editButton!.click());

    const aliasInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Target model ID"]',
    )!;
    expect(aliasInput.value).toBe("gemini-4-neon");

    const hydrogenPick = findButtonByText(container, "gemini-4-hydrogen");
    expect(hydrogenPick).toBeDefined();
    act(() => hydrogenPick!.click());
    expect(aliasInput.value).toBe("gemini-4-hydrogen");

    const saveButton = findButtonByText(container, "Save")!;
    await act(async () => {
      saveButton.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: envId,
      input: {
        patch: {
          usageModelAliases: {
            "antigravity-model-1535": "gemini-4-hydrogen",
          },
        },
      },
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container.querySelector("h1")?.textContent).toBe("Model prices");
  });

  it("retries only failed environments on Retry failed and closes once all succeed", async () => {
    const macId = EnvironmentId.make("mac");
    const linuxId = EnvironmentId.make("linux");
    const onClose = vi.fn();
    seedEnvironments(registry, [
      { id: "mac", label: "Mac" },
      { id: "linux", label: "Linux" },
    ]);

    mocks.updateSettings.mockImplementation(async ({ environmentId }) =>
      environmentId === linuxId ? { _tag: "Failure" } : { _tag: "Success" },
    );

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={[makeModel({ model: "muse-glimmer-1.5-30b", provider: "muse" })]}
            initialSelectedEnvironmentIds={null}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    await act(async () => {
      findButtonByText(container, "Apply 1 suggested")!.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ environmentId: macId }),
    );
    expect(mocks.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ environmentId: linuxId }),
    );
    expect(onClose).not.toHaveBeenCalled();

    const retryButton = findButtonByText(container, "Retry failed");
    expect(retryButton).toBeDefined();
    expect(retryButton!.disabled).toBe(false);

    mocks.updateSettings.mockClear();
    mocks.updateSettings.mockResolvedValue({ _tag: "Success" });

    await act(async () => {
      retryButton!.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: linuxId,
      input: {
        patch: {
          usagePriceOverrides: {
            "muse-glimmer-1.5-30b": {
              inputCostPerMillionTokens: 0.35,
              outputCostPerMillionTokens: 1.5,
              cacheReadCostPerMillionTokens: 0.04,
            },
          },
        },
      },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("writes valid batch changes to an older server even when another edit lacks alias support", async () => {
    const newServerId = EnvironmentId.make("new-mac");
    const legacyServerId = EnvironmentId.make("legacy-linux");
    const onClose = vi.fn();
    seedEnvironments(registry, [
      { id: "new-mac", label: "New Mac", supportsAliases: true },
      { id: "legacy-linux", label: "Legacy Linux", supportsAliases: false },
    ]);

    const models: readonly ModelTotals[] = [
      makeModel({ model: "muse-glimmer-1.5-30b", provider: "muse", totalTokens: 400_000 }),
      makeModel({
        model: "claude-sonnet-4-5-thinking",
        provider: "antigravity",
        totalTokens: 300_000,
      }),
      makeModel({
        model: "claude-sonnet-4-5",
        provider: "antigravity",
        totalTokens: 500_000,
        unpriced: false,
      }),
    ];

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={null}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    const applyButton = findButtonByText(container, "Apply 2 suggested")!;
    expect(applyButton).toBeDefined();
    expect(applyButton.disabled).toBe(false);

    await act(async () => {
      applyButton.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: newServerId,
      input: {
        patch: {
          usagePriceOverrides: {
            "muse-glimmer-1.5-30b": {
              inputCostPerMillionTokens: 0.35,
              outputCostPerMillionTokens: 1.5,
              cacheReadCostPerMillionTokens: 0.04,
            },
          },
          usageModelAliases: {
            "claude-sonnet-4-5-thinking": "claude-sonnet-4-5",
          },
        },
      },
    });
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: legacyServerId,
      input: {
        patch: {
          usagePriceOverrides: {
            "muse-glimmer-1.5-30b": {
              inputCostPerMillionTokens: 0.35,
              outputCostPerMillionTokens: 1.5,
              cacheReadCostPerMillionTokens: 0.04,
            },
          },
        },
      },
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Legacy Linux: claude-sonnet-4-5-thinking: Update server to map models",
    );
    expect(container.textContent).toContain(
      "Saved · claude-sonnet-4-5-thinking: Update server to map models",
    );
  });

  it("passes fallbackPrice on single-model alias save across mixed new and legacy servers", async () => {
    const newServerId = EnvironmentId.make("new-mac");
    const legacyServerId = EnvironmentId.make("legacy-linux");
    const onClose = vi.fn();
    seedEnvironments(registry, [
      { id: "new-mac", label: "New Mac", supportsAliases: true },
      { id: "legacy-linux", label: "Legacy Linux", supportsAliases: false },
    ]);

    const models: readonly ModelTotals[] = [
      makeModel({ model: "antigravity-model-1535", provider: "antigravity", totalTokens: 400_000 }),
      makeModel({
        model: "gemini-4-neon",
        provider: "antigravity",
        totalTokens: 700_000,
        unpriced: false,
      }),
    ];

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={null}
            initialModel={{ model: "antigravity-model-1535", provider: "antigravity" }}
            onClose={onClose}
          />
        </RegistryContext>,
      ),
    );

    const saveButton = findButtonByText(container, "Save")!;
    expect(saveButton.disabled).toBe(false);

    await act(async () => {
      saveButton.click();
    });

    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: newServerId,
      input: {
        patch: {
          usageModelAliases: {
            "antigravity-model-1535": "gemini-4-neon",
          },
        },
      },
    });
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: legacyServerId,
      input: {
        patch: {
          usagePriceOverrides: {
            "antigravity-model-1535": {
              inputCostPerMillionTokens: 3,
              outputCostPerMillionTokens: 15,
              cacheReadCostPerMillionTokens: 0.15,
            },
          },
        },
      },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps clean editor inputs synced while loading or switching targets and preserves dirty edits", () => {
    const macId = EnvironmentId.make("mac");
    const linuxId = EnvironmentId.make("linux");
    seedEnvironments(registry, [
      { id: "mac", label: "Mac", settingsLoaded: false },
      {
        id: "linux",
        label: "Linux",
        aliases: { "antigravity-model-1535": "gemini-4-hydrogen" },
      },
    ]);

    const models: readonly ModelTotals[] = [
      makeModel({ model: "antigravity-model-1535", provider: "antigravity", totalTokens: 300_000 }),
      makeModel({
        model: "gemini-4-hydrogen",
        provider: "antigravity",
        totalTokens: 500_000,
        unpriced: false,
      }),
    ];

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={new Set([macId])}
            initialModel={{ model: "antigravity-model-1535", provider: "antigravity" }}
            onClose={vi.fn()}
          />
        </RegistryContext>,
      ),
    );

    // Save is disabled while the selected target is still loading settings.
    expect(findButtonByText(container, "Save")!.disabled).toBe(true);

    // Once Mac finishes loading with an existing custom price, clean inputs sync live.
    act(() => {
      seedEnvironments(registry, [
        {
          id: "mac",
          label: "Mac",
          prices: {
            "antigravity-model-1535": {
              inputCostPerMillionTokens: 2,
              outputCostPerMillionTokens: 8,
            },
          },
        },
        {
          id: "linux",
          label: "Linux",
          aliases: { "antigravity-model-1535": "gemini-4-hydrogen" },
        },
      ]);
    });

    const inputField = container.querySelector<HTMLInputElement>('input[aria-label="Input"]')!;
    const outputField = container.querySelector<HTMLInputElement>('input[aria-label="Output"]')!;
    expect(inputField.value).toBe("2");
    expect(outputField.value).toBe("8");
    expect(findButtonByText(container, "Save")!.disabled).toBe(false);

    // Switching selected environment while clean syncs to Linux's alias.
    const macChip = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.getAttribute("aria-label") === "Mac",
    )!;
    const linuxChip = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.getAttribute("aria-label") === "Linux",
    )!;
    act(() => linuxChip.click());
    act(() => macChip.click());

    const aliasInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Target model ID"]',
    )!;
    expect(aliasInput.value).toBe("gemini-4-hydrogen");

    // Once the user edits (dirty), switching back to Mac preserves the user's edit.
    act(() => {
      findButtonByText(container, "Free ($0.00)")!.click();
    });
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Input"]')!.value).toBe("0");

    act(() => macChip.click());
    act(() => linuxChip.click());
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Input"]')!.value).toBe("0");
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Output"]')!.value).toBe(
      "0",
    );
    expect(linuxId).toBe(EnvironmentId.make("linux"));
  });

  it("does not misclassify a partially priced model as unpriced and includes it in priced alias picks", () => {
    seedEnvironments(registry, [{ id: "mac", label: "Mac" }]);

    const models: readonly ModelTotals[] = [
      makeModel({
        model: "partially-priced-model",
        provider: "antigravity",
        totalTokens: 500_000,
        records: 10,
        unpricedRecords: 3,
      }),
      makeModel({ model: "antigravity-model-1535", provider: "antigravity", totalTokens: 200_000 }),
      makeModel({
        model: "gemini-4-neon",
        provider: "antigravity",
        totalTokens: 600_000,
        unpriced: false,
      }),
    ];

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={models}
            initialSelectedEnvironmentIds={null}
            onClose={vi.fn()}
          />
        </RegistryContext>,
      ),
    );

    // Only antigravity-model-1535 is unpriced; partially-priced-model must not appear as unpriced.
    expect(container.textContent).not.toContain("Other unpriced models");
    expect(container.querySelectorAll('[role="checkbox"]')).toHaveLength(1);

    const editButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit antigravity-model-1535"]',
    )!;
    act(() => editButton.click());

    expect(findButtonByText(container, "partially-priced-model")).toBeDefined();
  });

  it("shows an explicit prompt when all environments are deselected and reports Read-only access on write-time scope revocation", async () => {
    const macId = EnvironmentId.make("mac");
    seedEnvironments(registry, [
      { id: "mac", label: "Mac" },
      { id: "linux", label: "Linux" },
    ]);

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <UsageModelPricesSheet
            usage={[]}
            models={[makeModel({ model: "muse-glimmer-1.5-30b", provider: "muse" })]}
            initialSelectedEnvironmentIds={new Set([macId])}
            onClose={vi.fn()}
          />
        </RegistryContext>,
      ),
    );

    const macChip = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.getAttribute("aria-label") === "Mac",
    )!;
    act(() => macChip.click());

    expect(container.textContent).toContain("Select at least one environment to save changes.");
    expect(findButtonByText(container, "Apply 1 suggested")!.disabled).toBe(true);

    // Re-select Mac, then revoke write scope right before saving in the same turn.
    act(() => macChip.click());
    const nextSessions = new Map(registry.get(mocks.sessionMapAtom!));
    nextSessions.set(macId, AsyncResult.success(makeSession([AuthDiagnosticsReadScope])));

    const applyButton = findButtonByText(container, "Apply 1 suggested")!;
    await act(async () => {
      registry.set(mocks.sessionMapAtom!, nextSessions);
      applyButton.click();
    });

    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Mac: Read-only access",
    );
  });

  it("suppresses re-renders from usagePriceTargetsAtom when unrelated session or config ticks produce equal target state", () => {
    const macId = EnvironmentId.make("mac");
    seedEnvironments(registry, [{ id: "mac", label: "Mac" }]);

    let renders = 0;
    function TargetCounter() {
      renders += 1;
      useUsagePriceTargets();
      return null;
    }

    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <TargetCounter />
        </RegistryContext>,
      ),
    );
    expect(renders).toBe(1);

    // Emit fresh equivalent objects for session and config.
    act(() => {
      registry.set(
        mocks.sessionMapAtom!,
        new Map([[macId, AsyncResult.success(makeSession([AuthSettingsWriteScope]))]]),
      );
      registry.set(
        mocks.configMapAtom!,
        new Map([[macId, { environment: { capabilities: { usageModelAliases: true } } }]]),
      );
    });

    expect(renders).toBe(1);
  });
});
