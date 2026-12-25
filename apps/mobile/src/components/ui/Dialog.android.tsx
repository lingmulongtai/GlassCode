import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type Alert,
  type AlertButton,
  type LayoutChangeEvent,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useHardwareBack } from "../../lib/backHandler";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { themeColorWithContrast } from "../../lib/mobileTheme";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { resolveAndroidDialogMaxWidth } from "./androidSheetMotion";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";
import {
  computeDialogMorphFrame,
  DIALOG_CLOSE_SPRING,
  DIALOG_CORNER_RADIUS,
  DIALOG_OPEN_SPRING,
  DIALOG_REDUCED_CLOSE_DURATION_MS,
  DIALOG_REDUCED_OPEN_DURATION_MS,
  DIALOG_RESIZE_SPRING,
  DIALOG_SCRIM_CLOSE_DURATION_MS,
  DIALOG_SCRIM_OPEN_DURATION_MS,
} from "./dialogMotion.android";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "./GlassSurface";

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

export type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";

type AlertRequest = {
  readonly choiceList?: boolean;
  readonly title: Parameters<typeof Alert.alert>[0];
  readonly message: Parameters<typeof Alert.alert>[1];
  readonly buttons: Parameters<typeof Alert.alert>[2];
  readonly options: Parameters<typeof Alert.alert>[3];
};

type DialogRequest =
  | { readonly kind: "alert"; readonly request: AlertRequest }
  | { readonly kind: "confirm"; readonly request: ConfirmDialogRequest }
  | { readonly kind: "text-input"; readonly request: TextInputDialogRequest };

type PresentedDialog = DialogRequest & { readonly id: number };
type RenderedDialog = {
  readonly dialog: PresentedDialog;
  readonly phase: "open" | "closing";
};

// App services raise dialogs before the root mounts, so the request lives in
// the module and the Host renders whatever is current. One dialog shows at a
// time: a new request replaces the presented one.
let presented: PresentedDialog | null = null;
let nextPresentationId = 0;
const listeners = new Set<() => void>();

function setPresented(next: PresentedDialog | null) {
  presented = next;
  for (const listener of listeners) listener();
}

function submitRequest(dialog: DialogRequest) {
  const replaced = presented;
  setPresented({ ...dialog, id: ++nextPresentationId });
  // A replaced dialog closed without an answer, which its owner hears as a dismissal.
  if (replaced) closeUnanswered(replaced);
}

function closeUnanswered(dialog: DialogRequest) {
  if (dialog.kind === "alert") dialog.request.options?.onDismiss?.();
  else dialog.request.onCancel?.();
}

/** Closes the dialog only if it is still the one the action came from. */
function dismiss(id: number) {
  if (presented?.id !== id) return false;
  setPresented(null);
  return true;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getPresented() {
  return presented;
}

export function alert(...[title, message, buttons, options]: Parameters<typeof Alert.alert>): void {
  submitRequest({ kind: "alert", request: { title, message, buttons, options } });
}

export function choose(title: string, choices: readonly AlertButton[]): void {
  submitRequest({
    kind: "alert",
    request: {
      title,
      message: undefined,
      choiceList: true,
      buttons: [...choices],
      options: { cancelable: true },
    },
  });
}

export function confirm(request: ConfirmDialogRequest): void {
  submitRequest({ kind: "confirm", request });
}

export function prompt(request: TextInputDialogRequest): void {
  submitRequest({ kind: "text-input", request });
}

export function Host() {
  const m = useMessages();
  const current = useSyncExternalStore(subscribe, getPresented, getPresented);
  const [rendered, setRendered] = useState<RenderedDialog | null>(() =>
    current ? { dialog: current, phase: "open" } : null,
  );

  if (current !== null) {
    if (rendered === null || rendered.dialog.id !== current.id || rendered.phase !== "open") {
      setRendered({ dialog: current, phase: "open" });
    }
  } else if (rendered !== null && rendered.phase !== "closing") {
    setRendered({ dialog: rendered.dialog, phase: "closing" });
  }

  const handleCloseComplete = (closedId: number) => {
    setRendered((snapshot) =>
      snapshot !== null && snapshot.dialog.id === closedId && snapshot.phase === "closing"
        ? null
        : snapshot,
    );
  };

  if (!rendered) return null;
  const activeDialog = rendered.dialog;
  const closing = rendered.phase === "closing";

  const handleCancel = () => {
    if (closing || !dismiss(activeDialog.id)) return;
    closeUnanswered(activeDialog);
  };

  const handleConfirm = (inputValue?: string) => {
    if (closing || !dismiss(activeDialog.id)) return;
    if (activeDialog.kind === "confirm") {
      activeDialog.request.onConfirm();
    } else if (activeDialog.kind === "text-input") {
      activeDialog.request.onConfirm(inputValue ?? activeDialog.request.initialValue);
    }
  };

  if (activeDialog.kind === "alert") {
    const buttons = activeDialog.request.buttons;
    const actions: AlertButton[] = activeDialog.request.choiceList
      ? [...(buttons ?? []), { text: m(msg("Cancel")), style: "cancel" }]
      : buttons?.length
        ? buttons.slice(0, 3)
        : [{}];
    return (
      <DialogPresentation
        key={activeDialog.id}
        dialogId={activeDialog.id}
        closing={closing}
        onCloseComplete={handleCloseComplete}
        request={{
          title: activeDialog.request.title ?? "",
          message: activeDialog.request.message ?? undefined,
          confirmText: "",
        }}
        alertActions={actions.map((action, index) =>
          index === actions.length - 1 ? { ...action, text: action.text || m(msg("OK")) } : action,
        )}
        choiceList={activeDialog.request.choiceList === true}
        dismissable={activeDialog.request.options?.cancelable ?? false}
        onAlertAction={(action) => {
          if (closing) return;
          dismiss(activeDialog.id);
          action.onPress?.();
        }}
        onCancel={handleCancel}
        onConfirm={handleConfirm}
      />
    );
  }

  return (
    <DialogPresentation
      key={activeDialog.id}
      dialogId={activeDialog.id}
      closing={closing}
      onCloseComplete={handleCloseComplete}
      request={activeDialog.request}
      inputInitialValue={
        activeDialog.kind === "text-input" ? activeDialog.request.initialValue : undefined
      }
      inputPlaceholder={
        activeDialog.kind === "text-input" ? activeDialog.request.placeholder : undefined
      }
      inputCanConfirm={
        activeDialog.kind === "text-input" ? activeDialog.request.canConfirm : undefined
      }
      onCancel={handleCancel}
      onConfirm={handleConfirm}
    />
  );
}

function DialogPresentation(props: DialogPresentationProps) {
  const gt = useGT();
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const titleTypography = useScaledTextRole("title");
  const bodyTypography = useScaledTextRole("footnote");
  const inputTypography = useScaledTextRole("body");
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const keyboardHeight = useKeyboardState((state) => state.height);
  const { width: windowWidth } = useWindowDimensions();
  const dialogMaxWidth = resolveAndroidDialogMaxWidth(windowWidth);
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const scaledResizeSpring = scaleSpringConfig(
    { ...DIALOG_RESIZE_SPRING, reduceMotion: ReduceMotion.Never },
    animationSpeed,
  );
  const [inputValue, setInputValue] = useState(props.inputInitialValue ?? "");
  const [containerWidth, setContainerWidth] = useState(0);
  const [openReady, setOpenReady] = useState(false);
  const dismissable = props.dismissable ?? true;
  const closing = props.closing;
  const dialogId = props.dialogId;
  const onCloseCompleteRef = useRef(props.onCloseComplete);

  const progress = useSharedValue(0);
  const scrimOpacity = useSharedValue(0);
  const finalWidthSv = useSharedValue(0);
  const finalHeightSv = useSharedValue(0);
  const keyboardOffsetSv = useSharedValue(keyboardVisible ? keyboardHeight : 0);
  const reduceMotionSv = useSharedValue(reduceMotion);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps close completion callback and reduce-motion flag synced for UI-thread worklets
  useLayoutEffect(() => {
    onCloseCompleteRef.current = props.onCloseComplete;
    reduceMotionSv.set(reduceMotion);
  }, [props.onCloseComplete, reduceMotion, reduceMotionSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active dialog morph and scrim animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(progress);
      cancelAnimation(scrimOpacity);
      cancelAnimation(finalWidthSv);
      cancelAnimation(finalHeightSv);
      cancelAnimation(keyboardOffsetSv);
    },
    [finalHeightSv, finalWidthSv, keyboardOffsetSv, progress, scrimOpacity],
  );

  // Wait for initial layout measurement before starting the open morph so frame 0 never flashes full size.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fallback releases open morph if layout callback is delayed
  useEffect(() => {
    if (openReady || closing) return;
    const timer = setTimeout(() => setOpenReady(true), 80);
    return () => clearTimeout(timer);
  }, [closing, openReady]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- safety net ensures closing dialog unmounts even if spring callback is cancelled
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(
      () => onCloseCompleteRef.current(dialogId),
      Math.max(520, scaleAnimationDuration(520, animationSpeed)),
    );
    return () => clearTimeout(timer);
  }, [animationSpeed, closing, dialogId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives center-anchored geometry morph and independent scrim fade on open/close
  useLayoutEffect(() => {
    if (!closing && !openReady) {
      return;
    }
    pulseNativeGlassBackdrop(scaleAnimationDuration(480, animationSpeed));
    cancelAnimation(progress);
    cancelAnimation(scrimOpacity);
    const notifyCloseComplete = () => onCloseCompleteRef.current(dialogId);

    if (!closing) {
      scrimOpacity.set(
        withTiming(1, {
          duration: scaleAnimationDuration(
            reduceMotion ? DIALOG_REDUCED_OPEN_DURATION_MS : DIALOG_SCRIM_OPEN_DURATION_MS,
            animationSpeed,
          ),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      if (reduceMotion) {
        progress.set(
          withTiming(1, {
            duration: scaleAnimationDuration(DIALOG_REDUCED_OPEN_DURATION_MS, animationSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
      } else {
        progress.set(
          withSpring(
            1,
            scaleSpringConfig(
              {
                ...DIALOG_OPEN_SPRING,
                reduceMotion: ReduceMotion.Never,
              },
              animationSpeed,
            ),
          ),
        );
      }
      return;
    }

    scrimOpacity.set(
      withTiming(0, {
        duration: scaleAnimationDuration(
          reduceMotion ? DIALOG_REDUCED_CLOSE_DURATION_MS : DIALOG_SCRIM_CLOSE_DURATION_MS,
          animationSpeed,
        ),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      }),
    );
    const onComplete = (finished?: boolean) => {
      "worklet";
      if (finished) runOnJS(notifyCloseComplete)();
    };
    if (reduceMotion) {
      progress.set(
        withTiming(
          0,
          {
            duration: scaleAnimationDuration(DIALOG_REDUCED_CLOSE_DURATION_MS, animationSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          },
          onComplete,
        ),
      );
      return;
    }
    progress.set(
      withSpring(
        0,
        scaleSpringConfig(
          {
            ...DIALOG_CLOSE_SPRING,
            reduceMotion: ReduceMotion.Never,
          },
          animationSpeed,
        ),
        onComplete,
      ),
    );
  }, [animationSpeed, closing, dialogId, openReady, progress, reduceMotion, scrimOpacity]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- smoothly adjusts dialog vertical offset when the keyboard opens or closes
  useEffect(() => {
    const target = keyboardVisible ? keyboardHeight : 0;
    pulseNativeGlassBackdrop(scaleAnimationDuration(340, animationSpeed));
    if (reduceMotion) {
      keyboardOffsetSv.set(target);
      return;
    }
    keyboardOffsetSv.set(withSpring(target, scaledResizeSpring));
  }, [
    animationSpeed,
    keyboardHeight,
    keyboardOffsetSv,
    keyboardVisible,
    reduceMotion,
    scaledResizeSpring,
  ]);

  useHardwareBack(!closing, () => {
    if (dismissable) props.onCancel();
    return true;
  });

  const handleContainerLayout = (event: LayoutChangeEvent) => {
    const nextW = Math.round(event.nativeEvent.layout.width);
    if (nextW <= 0) return;
    if (containerWidth === 0) {
      setContainerWidth(nextW);
      finalWidthSv.set(nextW);
      return;
    }
    if (nextW !== containerWidth) {
      setContainerWidth(nextW);
      finalWidthSv.set(reduceMotion ? nextW : withSpring(nextW, scaledResizeSpring));
    }
  };

  const handleContentLayout = (event: LayoutChangeEvent) => {
    const nextW = Math.round(event.nativeEvent.layout.width);
    const nextH = Math.round(event.nativeEvent.layout.height);
    if (nextW <= 0 || nextH <= 0) return;
    if (finalWidthSv.get() <= 0) {
      finalWidthSv.set(nextW);
    }
    if (finalHeightSv.get() <= 0) {
      finalHeightSv.set(nextH);
      if (!openReady) setOpenReady(true);
      return;
    }
    if (!openReady) setOpenReady(true);
    if (Math.abs(finalHeightSv.get() - nextH) >= 1) {
      pulseNativeGlassBackdrop(scaleAnimationDuration(320, animationSpeed));
      finalHeightSv.set(reduceMotion ? nextH : withSpring(nextH, scaledResizeSpring));
    }
  };

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    paddingBottom: keyboardOffsetSv.value,
  }));

  const scrimAnimatedStyle = useAnimatedStyle(() => ({
    opacity: scrimOpacity.value,
  }));

  const frameAnimatedStyle = useAnimatedStyle(() => {
    const w = finalWidthSv.value;
    const h = finalHeightSv.value;
    const morph = computeDialogMorphFrame({
      progress: progress.value,
      finalWidth: w,
      finalHeight: h,
      finalRadius: DIALOG_CORNER_RADIUS,
      reduceMotion: reduceMotionSv.value,
    });
    if (w <= 0 || h <= 0) {
      return {
        borderRadius: morph.borderRadius,
        opacity: 0,
      };
    }
    return {
      width: morph.width,
      height: morph.height,
      borderRadius: morph.borderRadius,
      opacity: morph.frameOpacity,
    };
  });

  const glassAnimatedProps = useAnimatedProps<{ cornerRadius?: number }>(() => {
    const morph = computeDialogMorphFrame({
      progress: progress.value,
      finalWidth: finalWidthSv.value,
      finalHeight: finalHeightSv.value,
      finalRadius: DIALOG_CORNER_RADIUS,
      reduceMotion: reduceMotionSv.value,
    });
    return { cornerRadius: morph.borderRadius };
  });

  const glassRadiusStyle = useAnimatedStyle(() => {
    const morph = computeDialogMorphFrame({
      progress: progress.value,
      finalWidth: finalWidthSv.value,
      finalHeight: finalHeightSv.value,
      finalRadius: DIALOG_CORNER_RADIUS,
      reduceMotion: reduceMotionSv.value,
    });
    return { borderRadius: morph.borderRadius };
  });

  const contentAnimatedStyle = useAnimatedStyle(() => {
    const morph = computeDialogMorphFrame({
      progress: progress.value,
      finalWidth: finalWidthSv.value,
      finalHeight: finalHeightSv.value,
      finalRadius: DIALOG_CORNER_RADIUS,
      reduceMotion: reduceMotionSv.value,
    });
    return {
      opacity: morph.contentOpacity,
    };
  });

  const confirmDisabled =
    props.inputInitialValue !== undefined &&
    props.inputCanConfirm !== undefined &&
    !props.inputCanConfirm(inputValue);
  const confirmAction = () => {
    if (confirmDisabled || closing) return;
    const value = props.inputInitialValue === undefined ? undefined : inputValue;
    props.onConfirm(value);
  };
  const actions: ReadonlyArray<DialogActionButton> = props.alertActions ?? [
    { text: props.request.cancelText ?? gt`Cancel`, onPress: props.onCancel },
    {
      text: props.request.confirmText,
      style: props.request.destructive ? ("destructive" as const) : ("default" as const),
      disabled: confirmDisabled,
      onPress: confirmAction,
    },
  ];
  const destructive = actions.some((action) => action.style === "destructive");
  // Error text colors can be pastel in dark themes. Filled actions need a white-label contrast pair.
  const destructiveFill = themeColorWithContrast(colors["--color-danger-foreground"], "#ffffff");

  const renderAction = (action: DialogActionButton, index: number) => {
    const isCancel = action.style === "cancel";
    const isDestructive = action.style === "destructive";
    const isPrimary =
      isDestructive || (!isCancel && !props.choiceList && index === actions.length - 1);
    const isDisabled = action.disabled === true || closing;
    const label = action.text ?? "";
    const handlePress = () => {
      if (isDisabled) return;
      if (props.alertActions) props.onAlertAction?.(action);
      else action.onPress?.();
    };

    const fillColor = isDestructive
      ? destructiveFill
      : isPrimary
        ? colors["--color-prominent-action"]
        : isDark
          ? "rgba(3, 6, 14, 0.56)"
          : "rgba(0, 0, 0, 0.06)";
    const textColor = isDestructive
      ? "#ffffff"
      : isPrimary
        ? colors["--color-prominent-action-foreground"]
        : colors["--color-foreground"];
    const rimColor =
      isDestructive || isPrimary
        ? "rgba(255, 255, 255, 0.24)"
        : isDark
          ? "rgba(255, 255, 255, 0.14)"
          : "rgba(0, 0, 0, 0.10)";

    return (
      <Pressable
        key={index}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: isDisabled }}
        disabled={isDisabled}
        onPress={handlePress}
        className={isDisabled ? "opacity-45" : "active:opacity-80"}
      >
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="none"
          forceNested
          cornerRadius={20}
          tintColor={fillColor}
          fallbackColor={fillColor}
          rimColor={rimColor}
          blurRadius={0}
          refraction={0}
          style={{
            minHeight: 42,
            minWidth: 74,
            paddingHorizontal: 18,
            paddingVertical: 10,
            alignItems: "center",
            justifyContent: "center",
            ...(isPrimary ? { backgroundColor: fillColor } : {}),
          }}
        >
          <AppText style={[bodyTypography, { color: textColor, fontWeight: "600" }]}>
            {label}
          </AppText>
        </GlassSurface>
      </Pressable>
    );
  };

  return (
    <Animated.View
      pointerEvents={closing ? "none" : "box-none"}
      accessibilityViewIsModal
      style={[
        StyleSheet.absoluteFill,
        {
          zIndex: 100,
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: 24,
        },
        containerAnimatedStyle,
      ]}
    >
      <Animated.View
        pointerEvents={closing ? "none" : "auto"}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: isDark ? "rgba(2, 5, 12, 0.62)" : "rgba(6, 12, 24, 0.28)",
          },
          scrimAnimatedStyle,
        ]}
      >
        <Pressable
          accessible={false}
          onPress={() => {
            if (dismissable && !closing) props.onCancel();
          }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <View
        pointerEvents="box-none"
        onLayout={handleContainerLayout}
        style={{
          width: "100%",
          maxWidth: dialogMaxWidth,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Animated.View
          collapsable={false}
          style={[
            {
              width: "100%",
              maxWidth: dialogMaxWidth,
              overflow: "hidden",
              borderRadius: DIALOG_CORNER_RADIUS,
            },
            frameAnimatedStyle,
          ]}
        >
          <AnimatedGlassSurface
            tuningGroup="containers"
            backdropChannel="content"
            forceNested={false}
            cornerRadius={DIALOG_CORNER_RADIUS}
            animatedProps={glassAnimatedProps}
            tintColor={isDark ? "rgba(22, 26, 38, 0.58)" : "rgba(248, 250, 255, 0.78)"}
            fallbackColor={isDark ? "rgba(18, 22, 34, 0.92)" : "rgba(255, 255, 255, 0.96)"}
            rimColor={isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(0, 0, 0, 0.08)"}
            shadeColor={isDark ? ANDROID_DARK_FLOATING_GLASS_SHADE : undefined}
            blurRadius={20}
            refraction={0.26}
            style={[
              {
                width: "100%",
                height: containerWidth > 0 ? "100%" : undefined,
                justifyContent: "center",
                alignItems: "center",
              },
              glassRadiusStyle,
            ]}
          >
            {/* Content stays at final width inside the morphing clip so it reveals without reflow or scaling. */}
            <Animated.View
              collapsable={false}
              onLayout={handleContentLayout}
              style={[
                {
                  width: containerWidth > 0 ? containerWidth : "100%",
                  padding: 24,
                  gap: 16,
                },
                contentAnimatedStyle,
              ]}
            >
              <View className="gap-3">
                {destructive ? (
                  <SymbolView
                    name="trash"
                    size={24}
                    tintColor={colors["--color-danger-foreground"]}
                    type="monochrome"
                  />
                ) : null}
                <AppText
                  accessibilityRole="header"
                  style={[
                    titleTypography,
                    { color: colors["--color-foreground"], fontWeight: "600" },
                  ]}
                >
                  {props.request.title}
                </AppText>
              </View>

              {props.inputInitialValue !== undefined ? (
                <View className="gap-3">
                  {props.request.message ? (
                    <AppText
                      style={[bodyTypography, { color: colors["--color-foreground-secondary"] }]}
                    >
                      {props.request.message}
                    </AppText>
                  ) : null}
                  <TextInput
                    autoFocus
                    value={inputValue}
                    onChangeText={setInputValue}
                    placeholder={props.inputPlaceholder}
                    placeholderTextColor={
                      isDark ? "rgba(255, 255, 255, 0.50)" : "rgba(0, 0, 0, 0.45)"
                    }
                    returnKeyType="done"
                    onSubmitEditing={confirmAction}
                    selectTextOnFocus
                    accessibilityLabel={props.request.title}
                    style={[
                      inputTypography,
                      {
                        color: colors["--color-foreground"],
                        backgroundColor: isDark ? "rgba(3, 6, 14, 0.56)" : "rgba(0, 0, 0, 0.05)",
                        borderWidth: 1,
                        borderColor: colors["--color-focus"],
                        borderRadius: 14,
                        borderCurve: "continuous",
                        paddingHorizontal: 14,
                        paddingVertical: 11,
                      },
                    ]}
                  />
                </View>
              ) : props.choiceList ? (
                <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
                  <View style={{ gap: 8 }}>{actions.slice(0, -1).map(renderAction)}</View>
                </ScrollView>
              ) : props.request.message ? (
                <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
                  <AppText
                    style={[bodyTypography, { color: colors["--color-foreground-secondary"] }]}
                  >
                    {props.request.message}
                  </AppText>
                </ScrollView>
              ) : null}

              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  justifyContent: "flex-end",
                  gap: 10,
                  paddingTop: 4,
                }}
              >
                {props.choiceList
                  ? actions.length > 0
                    ? renderAction(actions[actions.length - 1]!, actions.length - 1)
                    : null
                  : actions.map(renderAction)}
              </View>
            </Animated.View>
          </AnimatedGlassSurface>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

type DialogActionButton = AlertButton & { readonly disabled?: boolean };

interface DialogPresentationProps {
  readonly dialogId: number;
  readonly closing: boolean;
  readonly onCloseComplete: (dialogId: number) => void;
  readonly choiceList?: boolean;
  readonly alertActions?: readonly AlertButton[];
  readonly onAlertAction?: (action: AlertButton) => void;
  readonly dismissable?: boolean;
  readonly request: Pick<
    ConfirmDialogRequest,
    "title" | "message" | "cancelText" | "confirmText" | "destructive"
  >;
  readonly inputInitialValue?: string;
  readonly inputPlaceholder?: string;
  readonly inputCanConfirm?: (value: string) => boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (inputValue?: string) => void;
}
