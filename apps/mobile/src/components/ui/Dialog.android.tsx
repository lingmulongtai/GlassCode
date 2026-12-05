import { msg, useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type Alert,
  type AlertButton,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { m } from "../../i18n/messages";
import { useHardwareBack } from "../../lib/backHandler";
import { themeColorWithContrast } from "../../lib/mobileTheme";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";
import { GlassSurface } from "./GlassSurface";

export type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";

type AlertRequest = {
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
  const actions = buttons?.length ? buttons.slice(0, 3) : [{ text: m(msg("OK")) }];
  const normalized = actions.map((action, index) =>
    index === actions.length - 1 ? { ...action, text: action.text || m(msg("OK")) } : action,
  );
  submitRequest({
    kind: "alert",
    request: { title, message, buttons: normalized, options },
  });
}

export function confirm(request: ConfirmDialogRequest): void {
  submitRequest({ kind: "confirm", request });
}

export function prompt(request: TextInputDialogRequest): void {
  submitRequest({ kind: "text-input", request });
}

export function Host() {
  const gt = useGT();
  const presented = useSyncExternalStore(subscribe, getPresented, getPresented);

  const handleCancel = () => {
    if (!presented || !dismiss(presented.id)) return;
    closeUnanswered(presented);
  };

  const handleConfirm = (inputValue?: string) => {
    if (!presented || !dismiss(presented.id)) return;
    if (presented.kind === "confirm") {
      presented.request.onConfirm();
    } else if (presented.kind === "text-input") {
      presented.request.onConfirm(inputValue ?? presented.request.initialValue);
    }
  };

  if (presented?.kind === "alert") {
    return (
      <DialogPresentation
        key={presented.id}
        request={{
          title: presented.request.title ?? "",
          message: presented.request.message ?? undefined,
          confirmText: "",
        }}
        alertActions={presented.request.buttons ?? [{ text: gt("OK") }]}
        dismissable={presented.request.options?.cancelable ?? false}
        onAlertAction={(action) => {
          dismiss(presented.id);
          action.onPress?.();
        }}
        onCancel={handleCancel}
        onConfirm={handleConfirm}
      />
    );
  }

  return presented ? (
    <DialogPresentation
      key={presented.id}
      request={presented.request}
      inputInitialValue={
        presented.kind === "text-input" ? presented.request.initialValue : undefined
      }
      inputPlaceholder={presented.kind === "text-input" ? presented.request.placeholder : undefined}
      inputCanConfirm={presented.kind === "text-input" ? presented.request.canConfirm : undefined}
      onCancel={handleCancel}
      onConfirm={handleConfirm}
    />
  ) : null;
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
  const [inputValue, setInputValue] = useState(props.inputInitialValue ?? "");
  const dismissable = props.dismissable ?? true;

  useHardwareBack(true, () => {
    if (dismissable) props.onCancel();
    return true;
  });

  const confirmDisabled =
    props.inputInitialValue !== undefined &&
    props.inputCanConfirm !== undefined &&
    !props.inputCanConfirm(inputValue);
  const confirmAction = () => {
    if (confirmDisabled) return;
    const value = props.inputInitialValue === undefined ? undefined : inputValue;
    props.onConfirm(value);
  };
  const actions: ReadonlyArray<DialogActionButton> = props.alertActions ?? [
    { text: props.request.cancelText ?? gt("Cancel"), onPress: props.onCancel },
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
    const isDestructive = action.style === "destructive";
    const isPrimary = isDestructive || index === actions.length - 1;
    const isDisabled = action.disabled === true;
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
    <View
      pointerEvents="box-none"
      accessibilityViewIsModal
      style={[
        StyleSheet.absoluteFill,
        {
          zIndex: 100,
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: 24,
          paddingBottom: keyboardVisible ? keyboardHeight : 0,
        },
      ]}
    >
      <Pressable
        accessible={false}
        onPress={() => {
          if (dismissable) props.onCancel();
        }}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: isDark ? "rgba(2, 5, 12, 0.62)" : "rgba(6, 12, 24, 0.28)",
          },
        ]}
      />
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="content"
        forceNested={false}
        cornerRadius={28}
        tintColor={isDark ? "rgba(22, 26, 38, 0.58)" : "rgba(248, 250, 255, 0.78)"}
        fallbackColor={isDark ? "rgba(18, 22, 34, 0.92)" : "rgba(255, 255, 255, 0.96)"}
        rimColor={isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(0, 0, 0, 0.10)"}
        blurRadius={20}
        refraction={0.26}
        style={{
          width: "100%",
          maxWidth: 360,
          padding: 24,
          gap: 16,
        }}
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
            style={[titleTypography, { color: colors["--color-foreground"], fontWeight: "600" }]}
          >
            {props.request.title}
          </AppText>
        </View>

        {props.inputInitialValue !== undefined ? (
          <View className="gap-3">
            {props.request.message ? (
              <AppText style={[bodyTypography, { color: colors["--color-foreground-secondary"] }]}>
                {props.request.message}
              </AppText>
            ) : null}
            <TextInput
              autoFocus
              value={inputValue}
              onChangeText={setInputValue}
              placeholder={props.inputPlaceholder}
              placeholderTextColor={isDark ? "rgba(255, 255, 255, 0.50)" : "rgba(0, 0, 0, 0.45)"}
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
        ) : props.request.message ? (
          <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
            <AppText style={[bodyTypography, { color: colors["--color-foreground-secondary"] }]}>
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
          {actions.map(renderAction)}
        </View>
      </GlassSurface>
    </View>
  );
}

type DialogActionButton = AlertButton & { readonly disabled?: boolean };

interface DialogPresentationProps {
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
