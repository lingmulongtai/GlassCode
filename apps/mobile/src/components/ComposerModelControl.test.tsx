import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  inlineProps: [] as Array<Record<string, unknown>>,
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mSource };
});
vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("./ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("./ProviderIcon", () => ({
  ProviderIcon: (props: { readonly provider?: string | null }) => (
    <span data-provider-icon={String(props.provider ?? "true")} />
  ),
  ProviderInstanceIcon: () => <span data-provider-instance-icon="true" />,
  providerInstanceNameLabel: () => null,
}));
vi.mock("./ComposerToolbar", () => ({
  ComposerInlineControl: (props: Record<string, unknown>) => {
    harness.inlineProps.push(props);
    const renderIcon = props.renderIcon as ((size: number) => ReactNode) | undefined;
    return (
      <div
        data-label={String(props.label ?? "")}
        data-icon-only={String(Boolean(props.iconOnly))}
        data-show-suffix={String(props.showSuffix !== false)}
        data-show-chevron={String(props.showChevron !== false)}
        data-accessibility-label={String(props.accessibilityLabel ?? "")}
      >
        {renderIcon ? renderIcon(16) : null}
        {props.iconOnly ? null : <span>{String(props.label ?? "")}</span>}
        {!props.iconOnly && props.showSuffix !== false ? (props.suffix as ReactNode) : null}
      </div>
    );
  },
}));

import {
  ComposerModelControl,
  resolveCompactModelControlLayout,
  THREAD_COMPOSER_INLINE_EDITOR_MIN_WIDTH,
} from "./ComposerModelControl";
import type { ModelOption } from "../lib/modelOptions";

afterEach(() => {
  harness.inlineProps.length = 0;
});

describe("resolveCompactModelControlLayout", () => {
  it("keeps icon + short name on a 360dp phone (336dp row) with mic+send, drops chevron, and preserves placeholder room", () => {
    const layout = resolveCompactModelControlLayout({
      isExpanded: false,
      hasAttachments: false,
      hasCompactChip: false,
      rowWidth: 336,
      hasMicButton: true,
    });

    expect(THREAD_COMPOSER_INLINE_EDITOR_MIN_WIDTH).toBe("29%");
    expect(layout.iconOnly).toBe(false);
    expect(layout.showSuffix).toBe(false);
    expect(layout.revealLabel).toBe(false);
    expect(layout.showChevron).toBe(false);
    expect(typeof layout.maxWidth).toBe("number");
    const maxW = layout.maxWidth as number;
    expect(maxW).toBeLessThanOrEqual(Math.floor(336 * 0.44));
    // 336 - 132 (plus + mic + send) - maxW leaves >= 97dp for "Ask anything" / "何でも質問".
    expect(336 - 132 - maxW).toBeGreaterThanOrEqual(97);
  });

  it("shows chevron on wider phones and caps width at 44% of the row", () => {
    const phone = resolveCompactModelControlLayout({
      isExpanded: false,
      hasAttachments: false,
      hasCompactChip: false,
      rowWidth: 388,
      hasMicButton: true,
    });
    expect(phone.iconOnly).toBe(false);
    expect(phone.showChevron).toBe(true);
    expect(phone.maxWidth).toBeLessThanOrEqual(Math.floor(388 * 0.44));

    const tablet = resolveCompactModelControlLayout({
      isExpanded: false,
      hasAttachments: false,
      hasCompactChip: false,
      rowWidth: 600,
      hasMicButton: true,
    });
    expect(tablet.showChevron).toBe(true);
    expect(tablet.maxWidth).toBe(Math.floor(600 * 0.44));
  });

  it("falls back to iconOnly when attachments or the Compact chip share the compact row", () => {
    const withAttachments = resolveCompactModelControlLayout({
      isExpanded: false,
      hasAttachments: true,
      hasCompactChip: false,
      rowWidth: 388,
      hasMicButton: true,
    });
    expect(withAttachments.iconOnly).toBe(true);
    expect(withAttachments.showSuffix).toBe(false);
    expect(withAttachments.showChevron).toBe(true);

    const withCompactChip = resolveCompactModelControlLayout({
      isExpanded: false,
      hasAttachments: false,
      hasCompactChip: true,
      rowWidth: 388,
      hasMicButton: true,
    });
    expect(withCompactChip.iconOnly).toBe(true);
    expect(withCompactChip.showSuffix).toBe(false);
  });

  it("reveals only suffix when expanding from a compact label without re-animating the label", () => {
    const expanded = resolveCompactModelControlLayout({
      isExpanded: true,
      hasAttachments: false,
      hasCompactChip: false,
      rowWidth: 388,
      hasMicButton: true,
    });
    expect(expanded).toEqual({
      iconOnly: false,
      showSuffix: true,
      revealLabel: false,
      showChevron: true,
      maxWidth: "100%",
    });
  });

  it("collapses to iconOnly on narrow phones when extra toolbar buttons share the compact row", () => {
    const narrowWithExtra = resolveCompactModelControlLayout({
      isExpanded: false,
      hasAttachments: false,
      hasCompactChip: false,
      rowWidth: 336,
      hasMicButton: true,
      extraControlsWidth: 72,
    });
    expect(narrowWithExtra.iconOnly).toBe(true);
    expect(narrowWithExtra.showChevron).toBe(false);

    const wideWithExtra = resolveCompactModelControlLayout({
      isExpanded: false,
      hasAttachments: false,
      hasCompactChip: false,
      rowWidth: 460,
      hasMicButton: true,
      extraControlsWidth: 72,
    });
    expect(wideWithExtra.iconOnly).toBe(false);
    expect(typeof wideWithExtra.maxWidth).toBe("number");
  });
});

describe("ComposerModelControl", () => {
  const modelOption: ModelOption = {
    key: "claudeAgent:claude-opus-5-5",
    label: "Claude Opus 5.5",
    shortName: "Opus 5.5",
    providerKey: "claudeAgent",
    providerDriver: "claudeAgent",
    selection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-5-5",
    },
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
          currentValue: "high",
        },
      ],
    },
  } as unknown as ModelOption;

  const selection: ModelSelection = {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus-5-5",
    options: [{ id: "effort", value: "high" }],
  };

  it("shows short name without duplicating it on expand and keeps accessibilityLabel identical", () => {
    const compactMarkup = renderToStaticMarkup(
      <ComposerModelControl
        modelOption={modelOption}
        selection={selection}
        provider={ProviderDriverKind.make("claudeAgent")}
        prompt=""
        surfaceColor="#121826"
        labelColor="#FF6BD6"
        iconOnly={false}
        showSuffix={false}
        revealLabel={false}
        showChevron={false}
        maxWidth={107}
        onPress={() => {}}
      />,
    );
    const compactProps = harness.inlineProps.at(-1)!;
    expect(compactMarkup).toContain("<span>Opus 5.5</span>");
    expect(compactMarkup).not.toContain("<span>High</span>");
    expect(compactProps.labelColor).toBe("#FF6BD6");
    expect(compactProps.labelEllipsizeMode).toBe("tail");
    expect(compactProps.showChevron).toBe(false);

    const expandedMarkup = renderToStaticMarkup(
      <ComposerModelControl
        modelOption={modelOption}
        selection={selection}
        provider={ProviderDriverKind.make("claudeAgent")}
        prompt=""
        surfaceColor="#121826"
        labelColor="#FF6BD6"
        iconOnly={false}
        showSuffix={true}
        revealLabel={false}
        showChevron={true}
        maxWidth="100%"
        onPress={() => {}}
      />,
    );
    const expandedProps = harness.inlineProps.at(-1)!;
    expect(expandedMarkup.match(/<span>Opus 5\.5<\/span>/g)).toHaveLength(1);
    expect(expandedMarkup).toContain("<span>High</span>");
    expect(expandedProps.accessibilityLabel).toBe(compactProps.accessibilityLabel);
  });

  it("renders stacked provider icons and N models label when comparing multiple models", () => {
    const secondModelOption: ModelOption = {
      key: "codex:gpt-5.4",
      label: "GPT-5.4",
      shortName: "GPT-5.4",
      providerKey: "codex",
      providerDriver: "codex",
      selection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
      },
      capabilities: null,
    } as unknown as ModelOption;

    const compareMarkup = renderToStaticMarkup(
      <ComposerModelControl
        modelOption={modelOption}
        selection={selection}
        provider={ProviderDriverKind.make("claudeAgent")}
        compareModels={[modelOption, secondModelOption]}
        prompt=""
        surfaceColor="#121826"
        iconOnly={false}
        showSuffix={true}
        revealLabel={false}
        showChevron={true}
        maxWidth="100%"
        onPress={() => {}}
      />,
    );
    const compareProps = harness.inlineProps.at(-1)!;
    expect(compareProps.label).toBe("2 models");
    expect(compareProps.suffix).toBeUndefined();
    expect(compareMarkup).toContain("<span>2 models</span>");
    expect(compareMarkup).not.toContain("<span>High</span>");
    expect(compareMarkup).toContain('data-provider-icon="claudeAgent"');
    expect(compareMarkup).toContain('data-provider-icon="codex"');
    expect(compareMarkup.match(/data-provider-icon="/g)).toHaveLength(2);
    expect(String(compareProps.accessibilityLabel)).toContain("Claude Opus 5.5");
    expect(String(compareProps.accessibilityLabel)).toContain("GPT-5.4");
  });
});
