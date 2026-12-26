import type { MenuAction, MenuComponentProps } from "@react-native-menu/menu";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { use, useCallback, useEffect, useRef, useState } from "react";
import type {
  AccessibilityProps,
  PressableProps,
  StyleProp,
  ViewInstance,
  ViewProps,
  ViewStyle,
} from "react-native";
import { Pressable, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuTransformOrigin,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import { WindowHingeContext } from "../../native/window-hinge-context";
import {
  AndroidAnchoredMenuContent,
  AndroidAnchoredMenuGlass,
  AndroidAnchoredMenuSurface,
  type AndroidAnchoredMenuCloseReason,
} from "./AndroidAnchoredMenuMotion.android";
import { GLASS_MORPH_CONSTANTS } from "./glassMorph";
import { OverlayPortal } from "./OverlayPortal";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { MenuPopup } from "./MenuPopup";

const SCREEN_MARGIN = 12;
const ANCHOR_GAP = 6;
const MENU_CORNER_RADIUS = GLASS_MORPH_CONSTANTS.defaultMenuCornerRadius;
const EMPTY_PATH: readonly MenuAction[] = [];

let nextMenuSessionId = 0;

function allocateMenuSessionId() {
  nextMenuSessionId += 1;
  return nextMenuSessionId;
}

// Freeze both snapshots at opening so keyboard and screen reflows cannot flip menu direction.
type AnchorSnapshot = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly keyboardWasVisible: boolean;
};

type OverlayFrame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type MenuState =
  | { readonly phase: "closed"; readonly sessionId: number }
  | { readonly phase: "pending"; readonly sessionId: number }
  | {
      readonly phase: "open" | "closing";
      readonly sessionId: number;
      readonly anchor: AnchorSnapshot;
      readonly overlay: OverlayFrame | null;
      readonly path: readonly MenuAction[];
      readonly closeReason: AndroidAnchoredMenuCloseReason;
      readonly highlightedActionKey: string | null;
    };

export type AndroidAnchoredMenuProps = {
  readonly actions: readonly MenuAction[];
  readonly title?: string;
  readonly onPressAction?: MenuComponentProps["onPressAction"];
  readonly onOpenChange?: (open: boolean) => void;
  readonly glassVariant?: "default" | "composer";
  readonly accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
  readonly accessibilityHint?: AccessibilityProps["accessibilityHint"];
  readonly accessibilityState?: AccessibilityProps["accessibilityState"];
  readonly hitSlop?: PressableProps["hitSlop"];
  readonly pointerEvents?: ViewProps["pointerEvents"];
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode | ((open: () => void) => ReactNode);
};

type TriggerAccessibilityProps = {
  readonly accessible?: boolean;
  readonly accessibilityRole?: AccessibilityProps["accessibilityRole"];
  readonly accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
  readonly accessibilityHint?: AccessibilityProps["accessibilityHint"];
  readonly accessibilityState?: AccessibilityProps["accessibilityState"];
  readonly importantForAccessibility?: AccessibilityProps["importantForAccessibility"];
  readonly hitSlop?: PressableProps["hitSlop"];
  readonly disabled?: boolean;
  readonly children?: ReactNode;
};

function stripTriggerAccessibility(node: ReactNode, depth = 0): ReactNode {
  if (depth >= 3) return node;
  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map((child) => {
      const stripped = stripTriggerAccessibility(child, depth);
      if (stripped !== child) changed = true;
      return stripped;
    });
    return changed ? next : node;
  }
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<TriggerAccessibilityProps>;
  const { accessibilityRole, accessibilityLabel, accessibilityHint, accessibilityState } =
    element.props;
  if (
    accessibilityRole !== undefined ||
    accessibilityLabel !== undefined ||
    accessibilityHint !== undefined ||
    accessibilityState !== undefined
  ) {
    return cloneElement(element, {
      accessible: false,
      accessibilityRole: undefined,
      accessibilityLabel: undefined,
      accessibilityHint: undefined,
      accessibilityState: undefined,
      importantForAccessibility: "no-hide-descendants",
    });
  }
  if (element.props.children !== undefined) {
    const nextChild = stripTriggerAccessibility(element.props.children, depth + 1);
    if (nextChild !== element.props.children) {
      return cloneElement(element, undefined, nextChild);
    }
  }
  return node;
}

function extractTriggerAccessibility(
  node: ReactNode,
  depth = 0,
  acc: {
    accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
    accessibilityHint?: AccessibilityProps["accessibilityHint"];
    accessibilityState?: AccessibilityProps["accessibilityState"];
    hitSlop?: PressableProps["hitSlop"];
  } = {},
): TriggerAccessibilityProps {
  if (depth >= 3) return acc;
  if (Array.isArray(node)) {
    for (const child of node) {
      extractTriggerAccessibility(child, depth, acc);
    }
    return acc;
  }
  if (!isValidElement(node)) return acc;
  const element = node as ReactElement<TriggerAccessibilityProps>;
  const { accessibilityLabel, accessibilityHint, accessibilityState, hitSlop, disabled } =
    element.props;
  if (acc.accessibilityLabel === undefined && accessibilityLabel !== undefined) {
    acc.accessibilityLabel = accessibilityLabel;
  }
  if (acc.accessibilityHint === undefined && accessibilityHint !== undefined) {
    acc.accessibilityHint = accessibilityHint;
  }
  if (acc.accessibilityState === undefined) {
    const nextState = accessibilityState ?? (disabled !== undefined ? { disabled } : undefined);
    if (nextState !== undefined) acc.accessibilityState = nextState;
  }
  if (acc.hitSlop === undefined && hitSlop !== undefined) {
    acc.hitSlop = hitSlop;
  }
  if (
    acc.accessibilityLabel !== undefined &&
    acc.accessibilityHint !== undefined &&
    acc.accessibilityState !== undefined &&
    acc.hitSlop !== undefined
  ) {
    return acc;
  }
  if (element.props.children !== undefined) {
    extractTriggerAccessibility(element.props.children, depth + 1, acc);
  }
  return acc;
}

export function AndroidAnchoredMenu(props: AndroidAnchoredMenuProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const insets = useSafeAreaInsets();
  const { scale, menuWidth: desiredMenuWidth, menuItemHeight } = useAndroidControlSizing();
  // Read on the always-mounted trigger so the native reduce-motion seed resolves before first open.
  const reduceMotion = useReduceMotionEnabled();
  const [menu, setMenu] = useState<MenuState>({ phase: "closed", sessionId: 0 });
  const anchor = menu.phase === "open" || menu.phase === "closing" ? menu.anchor : null;
  const path = menu.phase === "open" || menu.phase === "closing" ? menu.path : EMPTY_PATH;
  const overlay = menu.phase === "open" || menu.phase === "closing" ? menu.overlay : null;
  const windowHinge = use(WindowHingeContext);
  // State, not a ref: `open` reaches render-prop children, and the compiler
  // bails out of the whole component when a ref might be read during render.
  const [anchorNode, setAnchorNode] = useState<ViewInstance | null>(null);
  const overlayRef = useRef<ViewInstance>(null);

  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const keyboardHeight = useKeyboardState((state) => state.height);
  const close = useCallback(
    (
      reason: AndroidAnchoredMenuCloseReason = "dismiss",
      highlightedActionKey: string | null = null,
    ) => {
      const nextSessionId = allocateMenuSessionId();
      setMenu((current) => {
        if (current.phase === "closed" || current.phase === "closing") return current;
        if (current.phase === "pending" || current.overlay === null) {
          return { phase: "closed", sessionId: nextSessionId };
        }
        return {
          ...current,
          phase: "closing",
          sessionId: nextSessionId,
          closeReason: reason,
          highlightedActionKey,
        };
      });
    },
    [],
  );
  const dismissMenu = useCallback(() => {
    close("dismiss", null);
  }, [close]);
  const finishClose = useCallback((closingSessionId: number) => {
    setMenu((current) =>
      current.phase === "closing" && current.sessionId === closingSessionId
        ? { phase: "closed", sessionId: closingSessionId }
        : current,
    );
  }, []);
  const onOpenChange = props.onOpenChange;
  const isMenuOpen = menu.phase === "pending" || menu.phase === "open";
  const prevIsMenuOpenRef = useRef(isMenuOpen);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notifies external triggers (such as SplitButton's trailing chevron) when anchored menu visibility transitions
  useEffect(() => {
    if (prevIsMenuOpenRef.current === isMenuOpen) return;
    prevIsMenuOpenRef.current = isMenuOpen;
    onOpenChange?.(isMenuOpen);
  }, [isMenuOpen, onOpenChange]);

  const shouldCloseForKeyboardDismiss =
    menu.phase === "open" && menu.anchor.keyboardWasVisible && !keyboardVisible;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses an open menu pinned above the keyboard once the OS hides the soft keyboard
  useEffect(() => {
    if (!shouldCloseForKeyboardDismiss) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        close();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [close, shouldCloseForKeyboardDismiss]);

  const open = () => {
    if (anchorNode === null) return;
    const requestSessionId = allocateMenuSessionId();
    setMenu((current) =>
      current.phase === "closed" || current.phase === "pending"
        ? { phase: "pending", sessionId: requestSessionId }
        : {
            ...current,
            phase: "open",
            sessionId: requestSessionId,
            path: [],
            closeReason: "dismiss",
            highlightedActionKey: null,
          },
    );
    anchorNode.measureInWindow((x, y, width, height) => {
      setMenu((current) => {
        if (current.sessionId !== requestSessionId) return current;
        return {
          phase: "open",
          sessionId: requestSessionId,
          anchor: { x, y, width, height, keyboardWasVisible: keyboardVisible },
          overlay: current.phase === "open" || current.phase === "closing" ? current.overlay : null,
          path: [],
          closeReason: "dismiss",
          highlightedActionKey: null,
        };
      });
    });
  };

  const measureOverlay = () => {
    overlayRef.current?.measureInWindow((x, y, width, height) => {
      setMenu((current) =>
        current.phase === "closed" || current.phase === "pending"
          ? current
          : { ...current, overlay: { x, y, width, height } },
      );
    });
  };

  const popPath = () => {
    setMenu((current) =>
      current.phase === "open" && current.path.length > 0
        ? { ...current, path: current.path.slice(0, -1) }
        : current,
    );
  };

  useHardwareBack(menu.phase === "open", () => {
    if (path.length > 0) {
      popPath();
    } else {
      close();
    }
    return true;
  });

  const parent = path[path.length - 1] ?? null;
  const levelActions = (parent?.subactions ?? props.actions).flatMap((action): MenuAction[] => {
    if (action.attributes?.hidden ?? false) return [];
    if (action.displayInline && action.subactions) {
      const visibleChildren = action.subactions.filter(
        (child) => !(child.attributes?.hidden ?? false),
      );
      return visibleChildren.length > 0 ? [{ ...action, subactions: visibleChildren }] : [];
    }
    return [action];
  });

  const local =
    anchor === null || overlay === null
      ? null
      : {
          x: anchor.x - overlay.x,
          y: anchor.y - overlay.y,
          width: anchor.width,
          height: anchor.height,
        };
  const { left, width: menuWidth } =
    local === null || overlay === null
      ? { left: 0, width: desiredMenuWidth }
      : deriveMenuHorizontalPlacement({
          anchorX: local.x,
          anchorWidth: local.width,
          overlayWidth: overlay.width,
          desiredWidth: desiredMenuWidth,
          margin: SCREEN_MARGIN,
          hinge: windowHinge && { x: windowHinge.x - overlay.x, width: windowHinge.width },
        });
  const verticalPlacement =
    local === null || overlay === null
      ? null
      : deriveMenuVerticalPlacement({
          anchorY: local.y,
          anchorHeight: local.height,
          overlayHeight: overlay.height,
          keyboardInset: keyboardVisible ? keyboardHeight : Math.max(insets.bottom, 12),
          gap: ANCHOR_GAP,
          margin: SCREEN_MARGIN,
          minHeight: 2 * menuItemHeight + 14 * scale,
        });

  const origin =
    local === null || verticalPlacement === null
      ? null
      : deriveMenuTransformOrigin({
          anchorX: local.x,
          anchorY: local.y,
          anchorWidth: local.width,
          anchorHeight: local.height,
          menuLeft: left,
          menuWidth,
          verticalPlacement,
        });
  const levelKey = path.map((action, index) => action.id ?? `${index}:${action.title}`).join("\0");

  const onPressItem = (action: MenuAction) => {
    if (menu.phase !== "open") return;
    if (action.attributes?.disabled) return;
    if (!action.displayInline && (action.subactions?.length ?? 0) > 0) {
      setMenu((current) =>
        current.phase === "open" ? { ...current, path: [...current.path, action] } : current,
      );
      return;
    }
    if (!action.attributes?.keepsMenuPresented) {
      close("select", action.id ?? action.title);
    }
    if (action.id !== undefined) {
      props.onPressAction?.({
        nativeEvent: { event: action.id },
      } as Parameters<NonNullable<MenuComponentProps["onPressAction"]>>[0]);
    }
  };

  const triggerAccessibility =
    typeof props.children === "function" ? {} : extractTriggerAccessibility(props.children);
  const triggerLabel =
    props.accessibilityLabel ?? triggerAccessibility.accessibilityLabel ?? props.title;
  const triggerHint = props.accessibilityHint ?? triggerAccessibility.accessibilityHint;
  const triggerState = props.accessibilityState ?? triggerAccessibility.accessibilityState;
  const triggerHitSlop = props.hitSlop ?? triggerAccessibility.hitSlop;

  return (
    <>
      {typeof props.children === "function" ? (
        <View
          ref={setAnchorNode}
          collapsable={false}
          pointerEvents={props.pointerEvents}
          className={props.className}
          style={props.style}
        >
          {props.children(open)}
        </View>
      ) : (
        <Pressable
          ref={setAnchorNode}
          accessibilityRole="button"
          accessibilityLabel={triggerLabel}
          accessibilityHint={triggerHint}
          accessibilityState={triggerState}
          hitSlop={triggerHitSlop}
          className={props.className}
          collapsable={false}
          style={props.style}
          onPress={open}
        >
          <View
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            {stripTriggerAccessibility(props.children)}
          </View>
        </Pressable>
      )}
      {anchor === null ? null : (
        <OverlayPortal>
          <View
            ref={overlayRef}
            collapsable={false}
            pointerEvents={menu.phase === "closing" ? "none" : "auto"}
            className="absolute inset-0"
            // Gesture Handler looks through views without a background, so a detector
            // under the menu (image viewer, device window) would take its taps.
            style={{ backgroundColor: "rgba(0, 0, 0, 0.01)" }}
            onLayout={measureOverlay}
          >
            <Pressable accessible={false} className="absolute inset-0" onPress={dismissMenu} />
            {local === null ||
            overlay === null ||
            origin === null ||
            verticalPlacement === null ||
            (menu.phase !== "open" && menu.phase !== "closing") ? null : (
              <AndroidAnchoredMenuSurface
                phase={menu.phase}
                sessionId={menu.sessionId}
                levelKey={levelKey}
                levelDepth={path.length}
                closeReason={menu.closeReason}
                highlightedActionKey={menu.highlightedActionKey}
                anchor={local}
                overlayHeight={overlay.height}
                menuLeft={left}
                menuWidth={menuWidth}
                verticalPlacement={verticalPlacement}
                origin={origin}
                cornerRadius={MENU_CORNER_RADIUS}
                reduceMotion={reduceMotion}
                onCloseComplete={finishClose}
              >
                <AndroidAnchoredMenuGlass
                  tuningGroup="containers"
                  backdropChannel={props.glassVariant === "composer" ? "beneath" : "content"}
                  forceNested={false}
                  glassEffectStyle={props.glassVariant === "composer" ? "clear" : "regular"}
                  cornerRadius={MENU_CORNER_RADIUS}
                  tintColor={
                    props.glassVariant === "composer"
                      ? isDark
                        ? "rgba(18, 24, 38, 0.36)"
                        : "rgba(255, 255, 255, 0.62)"
                      : isDark
                        ? "rgba(22, 26, 38, 0.56)"
                        : "rgba(255, 255, 255, 0.76)"
                  }
                  fallbackColor={
                    props.glassVariant === "composer"
                      ? isDark
                        ? "rgba(18, 24, 38, 0.86)"
                        : "rgba(255, 255, 255, 0.92)"
                      : isDark
                        ? "rgba(18, 22, 34, 0.90)"
                        : "rgba(255, 255, 255, 0.94)"
                  }
                  rimColor={
                    props.glassVariant === "composer"
                      ? isDark
                        ? "rgba(255, 255, 255, 0.14)"
                        : "rgba(255, 255, 255, 0.44)"
                      : isDark
                        ? "rgba(255, 255, 255, 0.11)"
                        : "rgba(0, 0, 0, 0.08)"
                  }
                  shadeColor={props.glassVariant === "composer" ? null : undefined}
                  selectionWashColor={
                    isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.24)"
                  }
                  blurRadius={20}
                  refraction={props.glassVariant === "composer" ? 0.18 : 0.26}
                >
                  <AndroidAnchoredMenuContent>
                    <MenuPopup
                      inline
                      anchor={local}
                      menuWidth={menuWidth}
                      actions={levelActions}
                      title={props.title}
                      parent={parent}
                      onPress={onPressItem}
                      onBack={popPath}
                      onClose={dismissMenu}
                    />
                  </AndroidAnchoredMenuContent>
                </AndroidAnchoredMenuGlass>
              </AndroidAnchoredMenuSurface>
            )}
          </View>
        </OverlayPortal>
      )}
    </>
  );
}
