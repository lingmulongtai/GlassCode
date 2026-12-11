import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));

vi.mock("./AppActivityIndicator", () => ({
  AppActivityIndicator: (props: { readonly size?: string }) => (
    <span data-testid="spinner" data-size={props.size ?? ""} />
  ),
}));

vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));

vi.mock("./GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => (
    <div data-testid="glass-surface">{props.children}</div>
  ),
}));

vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));

import {
  GlassChatFeedSkeleton,
  GlassGitHubDashboardSkeleton,
  GlassListSkeleton,
  GlassThreadListSkeleton,
  GlassUsageSkeleton,
} from "./GlassSkeleton";

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
});

function renderSkeleton(element: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(element));
  return container;
}

describe("GlassSkeleton", () => {
  it("renders spinners across all skeleton variants and uses a centered spinner for chat feed", () => {
    const thread = renderSkeleton(<GlassThreadListSkeleton title="Loading" detail="Fetching" />);
    expect(thread.querySelectorAll('[data-testid="glass-surface"]').length).toBe(3);
    expect(thread.querySelectorAll('[data-testid="spinner"]').length).toBe(1);
    expect(thread.textContent).toContain("Loading");
    expect(thread.textContent).toContain("Fetching");

    const chat = renderSkeleton(<GlassChatFeedSkeleton message="Opening thread…" />);
    expect(chat.querySelectorAll('[data-testid="glass-surface"]').length).toBe(0);
    expect(chat.querySelector('[data-testid="spinner"]')?.getAttribute("data-size")).toBe("large");
    expect(chat.textContent).toContain("Opening thread…");

    const github = renderSkeleton(<GlassGitHubDashboardSkeleton message="Loading GitHub" />);
    expect(github.querySelectorAll('[data-testid="glass-surface"]').length).toBe(3);
    expect(github.querySelectorAll('[data-testid="spinner"]').length).toBe(1);
    expect(github.textContent).toContain("Loading GitHub");

    const usage = renderSkeleton(<GlassUsageSkeleton message="Scanning usage" />);
    expect(usage.querySelectorAll('[data-testid="glass-surface"]').length).toBe(3);
    expect(usage.querySelectorAll('[data-testid="spinner"]').length).toBe(1);
    expect(usage.textContent).toContain("Scanning usage");

    const untitledUsage = renderSkeleton(<GlassUsageSkeleton />);
    expect(untitledUsage.querySelectorAll('[data-testid="glass-surface"]').length).toBe(3);
    expect(untitledUsage.querySelectorAll('[data-testid="spinner"]').length).toBe(1);

    const list = renderSkeleton(<GlassListSkeleton message="Loading archive..." />);
    expect(list.querySelectorAll('[data-testid="glass-surface"]').length).toBe(1);
    expect(list.querySelectorAll('[data-testid="spinner"]').length).toBe(1);
    expect(list.textContent).toContain("Loading archive...");
  });
});
