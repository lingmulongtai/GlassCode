import { useLayoutEffect, useState, useSyncExternalStore } from "react";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import type { WorkspaceTab } from "./workspace-tabs-state";

export type WorkspaceSectionTab = Extract<
  WorkspaceTab,
  "github" | "machines" | "usage" | "workflows"
>;

export interface WorkspaceSectionNavigationItem {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string | null;
  readonly badge?: string | null;
  readonly icon: AppSymbolName;
  readonly selected: boolean;
  readonly onPress: () => void;
}

export interface WorkspaceSectionNavigationGroup {
  readonly id: string;
  readonly title?: string;
  readonly items: readonly WorkspaceSectionNavigationItem[];
}

export interface WorkspaceSectionNavigationConfig {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly groups: readonly WorkspaceSectionNavigationGroup[];
}

interface StoredEntry {
  readonly owner: symbol;
  readonly signature: string;
  readonly config: WorkspaceSectionNavigationConfig;
  readonly handlers: Map<string, () => void>;
}

const entries = new Map<WorkspaceSectionTab, StoredEntry>();
const rememberedSections = new Map<WorkspaceSectionTab, string>();
const listeners = new Set<() => void>();

export function getRememberedWorkspaceSection(tab: WorkspaceSectionTab): string | undefined {
  return rememberedSections.get(tab);
}

export function setRememberedWorkspaceSection(
  tab: WorkspaceSectionTab,
  section: string | null | undefined,
): void {
  if (!section) {
    rememberedSections.delete(tab);
  } else {
    rememberedSections.set(tab, section);
  }
}

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function signatureOf(config: WorkspaceSectionNavigationConfig): string {
  return JSON.stringify({
    title: config.title,
    subtitle: config.subtitle ?? null,
    groups: config.groups.map((group) => ({
      id: group.id,
      title: group.title ?? null,
      items: group.items.map((item) => ({
        id: item.id,
        label: item.label,
        subtitle: item.subtitle ?? null,
        badge: item.badge ?? null,
        icon: item.icon,
        selected: item.selected,
      })),
    })),
  });
}

function collectHandlers(config: WorkspaceSectionNavigationConfig): Map<string, () => void> {
  const map = new Map<string, () => void>();
  for (const group of config.groups) {
    for (const item of group.items) {
      map.set(`${group.id}:${item.id}`, item.onPress);
    }
  }
  return map;
}

/**
 * Registers or updates the section navigation model for a top-level workspace tab.
 * Returns a disposer owned by `owner` so outgoing screens cannot erase a newer registration.
 */
export function setWorkspaceSectionNavigation(
  tab: WorkspaceSectionTab,
  owner: symbol,
  config: WorkspaceSectionNavigationConfig | null,
): void {
  const existing = entries.get(tab);
  if (config === null) {
    if (existing && existing.owner === owner) {
      entries.delete(tab);
      notify();
    }
    return;
  }

  const nextSignature = signatureOf(config);
  const nextHandlers = collectHandlers(config);
  if (existing && existing.owner === owner && existing.signature === nextSignature) {
    // Visual structure is unchanged: refresh latest handlers without re-rendering the sidebar.
    existing.handlers.clear();
    for (const [key, handler] of nextHandlers) {
      existing.handlers.set(key, handler);
    }
    return;
  }

  const handlers = nextHandlers;
  const boundConfig: WorkspaceSectionNavigationConfig = {
    ...config,
    groups: config.groups.map((group) => ({
      ...group,
      items: group.items.map((item) => {
        const key = `${group.id}:${item.id}`;
        return {
          ...item,
          onPress: () => {
            handlers.get(key)?.();
          },
        };
      }),
    })),
  };

  entries.set(tab, {
    owner,
    signature: nextSignature,
    config: boundConfig,
    handlers,
  });
  notify();
}

export function getWorkspaceSectionNavigation(
  tab: WorkspaceSectionTab,
): WorkspaceSectionNavigationConfig | null {
  return entries.get(tab)?.config ?? null;
}

export function subscribeWorkspaceSectionNavigation(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetWorkspaceSectionNavigationForTests(): void {
  entries.clear();
  rememberedSections.clear();
  notify();
}

/** Publishes a destination's section navigation items for the tablet sidebar while active. */
export function useRegisterWorkspaceSectionNavigation(
  tab: WorkspaceSectionTab,
  config: WorkspaceSectionNavigationConfig | null,
): void {
  const [owner] = useState(() => Symbol(`workspace-section-nav:${tab}`));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes the destination's live section items with the workspace sidebar store
  useLayoutEffect(() => {
    setWorkspaceSectionNavigation(tab, owner, config);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears this owner's sidebar section registration on unmount or tab change
  useLayoutEffect(() => {
    return () => {
      setWorkspaceSectionNavigation(tab, owner, null);
    };
  }, [owner, tab]);
}

/** Reads the currently registered section navigation items for a workspace tab. */
export function useWorkspaceSectionNavigation(
  tab: WorkspaceSectionTab,
): WorkspaceSectionNavigationConfig | null {
  return useSyncExternalStore(
    subscribeWorkspaceSectionNavigation,
    () => getWorkspaceSectionNavigation(tab),
    () => null,
  );
}
