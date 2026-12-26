import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";

const harness = vi.hoisted(() => ({
  os: "ios" as "ios" | "android",
  colorScheme: "dark" as "dark" | "light",
  glassProps: [] as Array<Record<string, unknown>>,
  navigate: [] as Array<[string, object | undefined]>,
  openedUrls: [] as string[],
}));

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.os;
    },
  },
  StyleSheet: { hairlineWidth: 0.5 },
  View: ({ children }: Children) => <div>{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityRole,
    accessibilityState,
  }: Children & {
    onPress?: () => void;
    disabled?: boolean;
    accessibilityRole?: string;
    accessibilityState?: { checked?: boolean; disabled?: boolean };
  }) => (
    <div
      role={accessibilityRole}
      aria-checked={accessibilityState?.checked}
      aria-disabled={disabled || accessibilityState?.disabled ? "true" : undefined}
      onClick={disabled ? undefined : onPress}
    >
      {children}
    </div>
  ),
}));
vi.mock("react-native-reanimated", () => {
  const animation = { duration: () => ({ easing: () => ({}) }) };
  return {
    default: { View: ({ children }: Children) => <div>{children}</div> },
    Easing: { out: () => () => 0, cubic: () => 0 },
    FadeInUp: animation,
    FadeOutDown: animation,
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: number) => ({ value, set: () => {} }),
  };
});
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-symbol={name} />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Chip", () => ({ Chip: () => null }));
vi.mock("../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({ colorScheme: harness.colorScheme }),
}));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children, ...rest }: Children & Record<string, unknown>) => {
    harness.glassProps.push(rest);
    return <div>{children}</div>;
  },
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: () => null },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { configValueAtom: () => null },
}));
vi.mock("./QuestionAttachments", () => ({ QuestionAttachments: () => null }));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { markdown: string; onLinkPress?: (href: string) => void }) => (
    <p>
      {[...props.markdown.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map(([, label, href]) => (
        <button key={href} type="button" onClick={() => props.onLinkPress?.(href!)}>
          {label}
        </button>
      ))}
    </p>
  ),
}));
vi.mock("../../state/entities", () => ({
  useLiveThreadLinkLabels: (markdown: string) => markdown,
}));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: () => async (url: string) => {
    harness.openedUrls.push(url);
    return true;
  },
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: (name: string, params?: object) => harness.navigate.push([name, params]),
  }),
}));

import { PendingUserInputCard } from "./PendingUserInputCard";

interface SetupOptions {
  readonly os?: "ios" | "android";
  readonly colorScheme?: "dark" | "light";
  readonly questions?: ReadonlyArray<Partial<ThreadUserInputQuestion>>;
  readonly drafts?: Record<string, PendingUserInputDraftAnswer>;
  readonly responseCapability?: "resumable" | "not_resumable";
  readonly onSelectOption?: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
}

function setupCard(options: SetupOptions = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.os = options.os ?? "ios";
  harness.colorScheme = options.colorScheme ?? "dark";
  harness.glassProps = [];
  harness.navigate = [];
  harness.openedUrls = [];

  const questions = (options.questions ?? [{}]).map((question, index) => ({
    id: `question-${index + 1}`,
    header: "Review",
    question: "Should I proceed?",
    options: [],
    multiSelect: false,
    allowCustomAnswer: false,
    ...question,
  }));

  const pendingUserInput = {
    requestId: "request-1" as RuntimeRequestId,
    responseCapability: options.responseCapability ?? "resumable",
    questions,
  } as unknown as PendingUserInput;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <PendingUserInputCard
        environmentId={"env-1" as EnvironmentId}
        threadId={"thread-1" as ThreadId}
        workspaceRoot="/repo"
        canOperateThread
        pendingUserInput={pendingUserInput}
        maxHeight={{ value: 600 } as never}
        cardProgress={{ value: 1, set: () => {} } as never}
        cardCoverage={{ value: 0, set: () => {} } as never}
        collapsed={false}
        onToggleCollapsed={() => {}}
        drafts={options.drafts ?? {}}
        answers={null}
        respondingUserInputId={null}
        onSelectOption={options.onSelectOption ?? (() => {})}
        onChangeCustomAnswer={() => {}}
        onSubmit={async () => {}}
        onDismiss={async () => {}}
      />,
    ),
  );
  return {
    container,
    async pressLink(label: string) {
      const link = [...container.querySelectorAll("button")].find(
        (button) => button.textContent === label,
      );
      if (!link) throw new Error(`No link labelled ${label}`);
      await act(async () => link.click());
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

function setup(questionMarkdown: string) {
  return setupCard({
    questions: [{ id: "question-1", header: "Review", question: questionMarkdown }],
  });
}

it("opens a workspace file link in a question in the thread's file viewer", async () => {
  using screen = setup("Should I update [probe.md](docs/probe.md:12)?");

  await screen.pressLink("probe.md");

  expect(harness.openedUrls).toEqual([]);
  expect(harness.navigate).toEqual([
    [
      "ThreadFile",
      { environmentId: "env-1", threadId: "thread-1", path: ["docs", "probe.md"], line: "12" },
    ],
  ]);
});

it("applies high-contrast frosted glass tint in dark and light modes", () => {
  {
    using _dark = setupCard({ colorScheme: "dark" });
    expect(harness.glassProps[0]).toMatchObject({
      tuningGroup: "controls",
      backdropChannel: "content",
      sampleSiblingScopes: true,
      blurRadius: 24,
      refraction: 0.18,
      tintColor: "rgba(6, 10, 18, 0.80)",
    });
  }

  {
    using _light = setupCard({ colorScheme: "light" });
    expect(harness.glassProps[0]).toMatchObject({
      tuningGroup: "controls",
      backdropChannel: "content",
      sampleSiblingScopes: true,
      blurRadius: 24,
      refraction: 0.18,
      tintColor: "rgba(248, 250, 255, 0.90)",
    });
  }
});

it("samples sibling content backdrop scopes on Android while preserving frosted legibility", () => {
  {
    using _dark = setupCard({ os: "android", colorScheme: "dark" });
    expect(harness.glassProps[0]).toMatchObject({
      tuningGroup: "controls",
      backdropChannel: "content",
      sampleSiblingScopes: true,
      cornerRadius: 20,
      blurRadius: 24,
      refraction: 0.18,
      tintColor: "rgba(6, 10, 18, 0.80)",
      rimColor: "rgba(255, 255, 255, 0.16)",
      fallbackColor: "rgba(6, 10, 18, 0.86)",
    });
  }

  {
    using _light = setupCard({ os: "android", colorScheme: "light" });
    expect(harness.glassProps[0]).toMatchObject({
      tuningGroup: "controls",
      backdropChannel: "content",
      sampleSiblingScopes: true,
      cornerRadius: 20,
      blurRadius: 24,
      refraction: 0.18,
      tintColor: "rgba(248, 250, 255, 0.90)",
      rimColor: "rgba(15, 23, 42, 0.12)",
      fallbackColor: "rgba(248, 250, 255, 0.92)",
    });
  }
});

it("renders question index chips only when there are multiple questions", () => {
  {
    using single = setupCard({
      questions: [{ id: "q1", header: "Approach", question: "Pick one" }],
    });
    expect(single.container.textContent).toContain("Approach");
    expect(single.container.textContent).not.toContain("1 / 1");
  }

  {
    using multi = setupCard({
      questions: [
        { id: "q1", header: "Approach", question: "First question" },
        { id: "q2", header: "Tests", question: "Second question" },
      ],
    });
    expect(multi.container.textContent).toContain("1 / 2");
    expect(multi.container.textContent).toContain("2 / 2");
    expect(multi.container.textContent).toContain("Approach");
    expect(multi.container.textContent).toContain("Tests");
  }
});

it("renders radio and checkbox options with left indicators and preserves Recommended option values", async () => {
  const selectedCalls: Array<[string, string]> = [];
  using screen = setupCard({
    questions: [
      {
        id: "q-single",
        header: "Mode",
        question: "Pick a mode",
        multiSelect: false,
        options: [
          { label: "(Recommended) Fast path", description: "Best default" },
          { label: "（推奨）安全モード", description: "Extra checks" },
          { label: "Strict schemas (Recommended)", description: "Tighter validation" },
        ],
      },
      {
        id: "q-multi",
        header: "Targets",
        question: "Pick platforms",
        multiSelect: true,
        options: [
          { label: "iOS", description: "iPhone & iPad" },
          { label: "Android", description: "Phones & tablets" },
        ],
      },
    ],
    drafts: {
      "q-single": { selectedOptionValues: ["(Recommended) Fast path"] },
      "q-multi": { selectedOptionValues: ["Android"] },
    },
    onSelectOption: (_requestId, question, value) => {
      selectedCalls.push([question.id, value]);
    },
  });

  const radios = [...screen.container.querySelectorAll('[role="radio"]')];
  expect(radios).toHaveLength(3);
  expect(radios[0]?.getAttribute("aria-checked")).toBe("true");
  expect(radios[1]?.getAttribute("aria-checked")).toBe("false");
  expect(radios[2]?.getAttribute("aria-checked")).toBe("false");
  expect(radios[0]?.querySelector('[data-symbol="checkmark"]')).not.toBeNull();
  expect(radios[1]?.querySelector('[data-symbol="checkmark"]')).toBeNull();
  expect(radios[0]?.textContent).toContain("Fast path");
  expect(radios[0]?.textContent).toContain("Recommended");
  expect(radios[0]?.textContent).not.toContain("(Recommended)");
  expect(radios[1]?.textContent).toContain("安全モード");
  expect(radios[1]?.textContent).toContain("Recommended");
  expect(radios[1]?.textContent).not.toContain("（推奨）");
  expect(radios[2]?.textContent).toContain("Strict schemas");
  expect(radios[2]?.textContent).toContain("Recommended");
  expect(radios[2]?.textContent).not.toContain("(Recommended)");

  const checkboxes = [...screen.container.querySelectorAll('[role="checkbox"]')];
  expect(checkboxes).toHaveLength(2);
  expect(checkboxes[0]?.getAttribute("aria-checked")).toBe("false");
  expect(checkboxes[1]?.getAttribute("aria-checked")).toBe("true");
  expect(checkboxes[0]?.querySelector('[data-symbol="checkmark"]')).toBeNull();
  expect(checkboxes[1]?.querySelector('[data-symbol="checkmark"]')).not.toBeNull();

  await act(async () => {
    (radios[1] as HTMLElement).click();
    (radios[2] as HTMLElement).click();
    (checkboxes[0] as HTMLElement).click();
  });

  expect(selectedCalls).toEqual([
    ["q-single", "（推奨）安全モード"],
    ["q-single", "Strict schemas (Recommended)"],
    ["q-multi", "iOS"],
  ]);
});

it("renders option previews alongside selectable options and blocks taps when not resumable", async () => {
  const selectedCalls: string[] = [];
  {
    using screen = setupCard({
      questions: [
        {
          id: "q-preview",
          header: "Files",
          question: "Choose a patch",
          options: [
            {
              label: "Option A",
              description: "Updates docs",
              preview: "See [guide.md](docs/guide.md:4)",
            },
          ],
        },
      ],
      onSelectOption: (_requestId, _question, value) => selectedCalls.push(value),
    });

    await screen.pressLink("guide.md");
    expect(harness.navigate).toEqual([
      [
        "ThreadFile",
        { environmentId: "env-1", threadId: "thread-1", path: ["docs", "guide.md"], line: "4" },
      ],
    ]);

    const radio = screen.container.querySelector('[role="radio"]') as HTMLElement | null;
    expect(radio).not.toBeNull();
    await act(async () => radio?.click());
    expect(selectedCalls).toEqual(["Option A"]);
  }

  {
    selectedCalls.length = 0;
    using disabledScreen = setupCard({
      responseCapability: "not_resumable",
      questions: [
        {
          id: "q-disabled",
          header: "Mode",
          question: "Pick one",
          options: [{ label: "Option B", description: "" }],
        },
      ],
      onSelectOption: (_requestId, _question, value) => selectedCalls.push(value),
    });

    const radio = disabledScreen.container.querySelector('[role="radio"]') as HTMLElement | null;
    expect(radio?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => radio?.click());
    expect(selectedCalls).toEqual([]);
  }
});
