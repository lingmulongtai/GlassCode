import type { ReactNode, RefObject } from "react";
import type { ColorValue, TextInputInstance } from "react-native";
import type { AppSymbolName } from "./AppSymbol";

export interface HeaderActionAnchorRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AppBarAction {
  readonly id?: string | undefined;
  readonly accessibilityLabel: string;
  /** Renders a compact labelled pill chip in the header instead of an icon-only button. */
  readonly label?: string;
  readonly icon: AppSymbolName;
  readonly onPress: (anchor?: HeaderActionAnchorRect) => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly selected?: boolean;
  readonly tintColor?: ColorValue;
  /** Optional status indicator dot rendered inside a labelled pill header action. */
  readonly statusDotColor?: string | undefined;
  /** Trailing icon for a labelled pill header action; `null` hides it, `undefined` keeps the default. */
  readonly trailingIcon?: AppSymbolName | null | undefined;
  /** Shows a compact update badge inside a labelled pill header action when updates are available. */
  readonly updateBadge?: boolean | undefined;
  /** Shows a compact progress indicator inside a labelled pill header action while updating. */
  readonly updateInProgress?: boolean | undefined;
  /** Android overflow menu: the row's second line. */
  readonly subtitle?: string;
  readonly destructive?: boolean;
  /** Android: scales the toolbar glyph, for one that overshoots its neighbours' bounds. */
  readonly iconScale?: number;
  /** Android: always in the overflow menu, never a toolbar button. */
  readonly overflowOnly?: boolean;
  /** Android: shown inline on wide layouts and collapsed into overflow on compact phone widths. */
  readonly wideOnly?: boolean;
  /** iOS: false shares one glass capsule with neighbouring items. Defaults to true. */
  readonly separateBackground?: boolean;
}

export type AppBarMenuItem =
  | {
      readonly id: string;
      readonly title: string;
      readonly icon?: string;
      /** Android: tints the icon, such as a label's color dot. */
      readonly iconColor?: ColorValue;
      readonly subtitle?: string;
      readonly disabled?: boolean;
      readonly selected?: boolean;
      readonly destructive?: boolean;
      readonly onPress: () => void;
    }
  | {
      readonly id: string;
      readonly title?: string;
      readonly icon?: string;
      readonly inline?: boolean;
      readonly disabled?: boolean;
      readonly items: ReadonlyArray<AppBarMenuItem>;
    };

export interface AppBarMenu {
  readonly title: string;
  readonly subtitle?: string;
  readonly icon: AppSymbolName;
  readonly status?: string;
  readonly separateBackground?: boolean;
  /** Android: always in the overflow menu, never a separate toolbar button. */
  readonly overflowOnly?: boolean;
  /** Android: shown inline on wide layouts and collapsed into overflow on compact phone widths. */
  readonly wideOnly?: boolean;
  /** Android: when placed in overflow, inline its items as sections instead of adding a submenu level. */
  readonly inlineInOverflow?: boolean;
  readonly items: ReadonlyArray<AppBarMenuItem>;
}

export interface AppBarConfirm {
  readonly label: string;
  /** Goes on to another page. iOS then draws an arrow, as a checkmark says it is done. */
  readonly forward?: boolean;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
}

export interface AppBarSearch {
  readonly inputRef?: RefObject<TextInputInstance | null>;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onSubmit?: () => void;
  readonly onClear?: () => void;
  readonly placeholder: string;
  /** Defaults to the placeholder. */
  readonly accessibilityLabel?: string;
  readonly mode?: "inline" | "collapsible";
  readonly compactToolbar?: boolean;
  readonly compactPlaceholder?: string;
  readonly closeAccessibilityLabel?: string;
  readonly clearAccessibilityLabel?: string;
  /** Controlled open state. The owner then also handles back and the keyboard shortcut. */
  readonly active?: boolean;
  readonly onOpen?: () => void;
  readonly onClose?: () => void;
}

export interface AppBarProps {
  readonly title: string;
  readonly titleMenu?: {
    readonly items: ReadonlyArray<AppBarMenuItem>;
    readonly paneWidth: number;
  };
  /** Android: replaces the title text, such as the brand title. iOS ignores it. */
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null;
  /** Draws the subtitle in the accent color. */
  readonly subtitleAccent?: boolean;
  readonly actions?: ReadonlyArray<AppBarAction>;
  /**
   * Pull-to-refresh is the gesture on both platforms. Android also lists this in the overflow
   * menu, or shows it as a button in a bottom sheet, where the sheet owns the pull.
   */
  readonly refresh?: Pick<AppBarAction, "accessibilityLabel" | "disabled" | "onPress">;
  readonly menus?: ReadonlyArray<AppBarMenu>;
  /** Null takes away the search the same screen showed before: header options merge. */
  readonly search?: AppBarSearch | null;
  readonly hideBarWithBottomSearch?: boolean;
  readonly onBack?: () => void;
  /** Back runs `onBack` and swipe-back is off, so a `usePreventRemove` guard sees it first. */
  readonly guardBack?: boolean;
  /**
   * Back for a page whose parent is the workspace list. Hidden in split view, where the list is
   * beside the page; shown even when the page opened with nothing beneath it.
   */
  readonly onBackToList?: () => void;
  /**
   * The bar of a sheet or modal: a close button leads the bar in place of Back and the sidebar
   * button, on both platforms.
   */
  readonly onClose?: () => void;
  /** Defaults to "Close". */
  readonly closeAccessibilityLabel?: string;
  /** A sheet's confirm button, last in the bar. */
  readonly confirm?: AppBarConfirm;
  /** Android: replaces the sidebar button at the start of the bar. */
  readonly leading?: ReactNode;
  /**
   * Workspace shell only: a second bar inside a route whose own bar is drawn elsewhere, such as
   * a workspace tab pane. Leaves route options alone; iOS draws nothing. Screens never set it.
   */
  readonly embedded?: boolean;
  /** A bar at the top of a sheet that is not a route (routed sheets are detected). */
  readonly sheet?: boolean;
  readonly backInSplitView?: {
    readonly accessibilityLabel: string;
    readonly icon: string;
    readonly separateBackground?: boolean;
    readonly onPress?: () => void;
  };
  readonly hideBottomBorder?: boolean;
  readonly trailing?: ReactNode;
  readonly matchSearchSurface?: boolean;
  readonly optionsVersion?: unknown;
}
