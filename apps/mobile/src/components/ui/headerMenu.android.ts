import type { MenuAction } from "@react-native-menu/menu";
import type { AppSymbolName } from "./AppSymbol";

export interface AndroidHeaderOverflowItem {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly subtitle?: string;
  readonly destructive?: boolean;
  readonly overflowOnly?: boolean;
  readonly wideOnly?: boolean;
  readonly menu?: {
    readonly title?: string;
    readonly items: ReadonlyArray<MenuAction>;
    readonly onSelect: (id: string) => void;
    readonly inlineInOverflow?: boolean;
  };
}

export function splitAndroidHeaderActions<
  Action extends { readonly overflowOnly?: boolean; readonly wideOnly?: boolean },
>(actions: ReadonlyArray<Action>, wide: boolean) {
  const inline = actions.filter((action) => !action.overflowOnly && (wide || !action.wideOnly));
  const directCount = Math.min(inline.length, wide ? 3 : 2);
  const visibleActions = inline.slice(0, directCount);
  return {
    visibleActions,
    overflowActions: actions.filter((action) => !visibleActions.includes(action)),
  };
}

function prefixMenuActions(actions: ReadonlyArray<MenuAction>, prefix: string): MenuAction[] {
  return actions.map((action, index) => {
    const id = action.id ?? String(index);
    return {
      ...action,
      id: `${prefix}${id}`,
      ...(action.subactions ? { subactions: prefixMenuActions(action.subactions, prefix) } : {}),
    };
  });
}

function symbolImageName(icon: AppSymbolName): string | undefined {
  return typeof icon === "string" ? icon : icon.ios;
}

/** Builds a unified anchored overflow menu (supporting nested submenus and inline sections). */
export function buildAndroidOverflowMenu(
  overflowActions: ReadonlyArray<AndroidHeaderOverflowItem>,
): {
  readonly actions: MenuAction[];
  readonly onSelect: (eventId: string) => void;
} {
  const actions: MenuAction[] = [];

  for (let index = 0; index < overflowActions.length; index += 1) {
    const action = overflowActions[index]!;
    if (action.menu) {
      const prefix = `menu:${index}:`;
      const prefixedItems = prefixMenuActions(action.menu.items, prefix);
      if (action.menu.inlineInOverflow) {
        const alreadyGrouped =
          prefixedItems.length > 0 && prefixedItems.every((item) => item.displayInline === true);
        if (alreadyGrouped) {
          actions.push(...prefixedItems);
        } else if (prefixedItems.length > 0) {
          actions.push({
            id: `section:${index}`,
            title: "",
            displayInline: true,
            subactions: prefixedItems,
          });
        }
      } else {
        actions.push({
          id: `menu-root:${index}`,
          title: action.accessibilityLabel,
          subtitle: action.subtitle,
          image: symbolImageName(action.icon),
          attributes: action.disabled ? { disabled: true } : undefined,
          subactions: prefixedItems,
        });
      }
      continue;
    }

    actions.push({
      id: `action:${index}`,
      title: action.accessibilityLabel,
      subtitle: action.subtitle,
      image: symbolImageName(action.icon),
      state: action.selected ? "on" : undefined,
      attributes:
        action.disabled || action.destructive
          ? { disabled: Boolean(action.disabled), destructive: action.destructive }
          : undefined,
    });
  }

  const onSelect = (eventId: string) => {
    if (eventId.startsWith("action:")) {
      const index = Number(eventId.slice("action:".length));
      const action = overflowActions[index];
      if (action && !action.disabled) action.onPress?.();
      return;
    }
    if (eventId.startsWith("menu:")) {
      const rest = eventId.slice("menu:".length);
      const separator = rest.indexOf(":");
      if (separator < 0) return;
      const index = Number(rest.slice(0, separator));
      const childId = rest.slice(separator + 1);
      overflowActions[index]?.menu?.onSelect(childId);
    }
  };

  return { actions, onSelect };
}
