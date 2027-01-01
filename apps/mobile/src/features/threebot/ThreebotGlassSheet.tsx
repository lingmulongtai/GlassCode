import { useEffect, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { BottomSheetContext } from "../../components/ui/BottomSheetContext";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { PaneSheet } from "../../components/ui/PaneSheet";
import { RoutedFormSheetContext } from "../../components/ui/RoutedFormSheetContext";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Sheet } from "../../components/ui/Sheet";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

/**
 * Shared native Liquid Glass sheet host for Threebot flows. Uses `PaneSheet` (in-window
 * Android AGSL refracting glass) and native `Sheet` on iOS instead of flat RN `<Modal>` slabs.
 */
export function ThreebotGlassSheet(props: {
  readonly visible: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly detents?: ReadonlyArray<number>;
  readonly onClose: () => void;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}) {
  const [retainedSession, setRetainedSession] = useState<number | null>(() =>
    props.visible ? 1 : null,
  );
  const [wasVisible, setWasVisible] = useState(props.visible);

  if (Platform.OS === "android" && props.visible !== wasVisible) {
    setWasVisible(props.visible);
    if (props.visible) {
      setRetainedSession((current) => (current ?? 0) + 1);
    }
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cleans up retained Android sheet fallback if dismissed externally without callback
  useEffect(() => {
    if (Platform.OS !== "android" || props.visible || retainedSession === null) return;
    const timer = setTimeout(() => setRetainedSession(null), 650);
    return () => clearTimeout(timer);
  }, [props.visible, retainedSession]);

  if (Platform.OS !== "android") {
    if (!props.visible) return null;
    return (
      <Sheet title={props.title} onClose={props.onClose}>
        <ThreebotGlassSheetBody footer={props.footer}>{props.children}</ThreebotGlassSheetBody>
      </Sheet>
    );
  }

  if (retainedSession === null) return null;
  const detents = props.detents ? [...props.detents] : [0.58, 0.9];

  return (
    <PaneSheet
      key={`threebot-sheet-${retainedSession}`}
      isOpen={props.visible}
      detents={detents}
      onDismiss={() => setRetainedSession(null)}
      onNativeDismiss={() => {
        props.onClose();
        setRetainedSession(null);
      }}
    >
      <RoutedFormSheetContext value={false}>
        <BottomSheetContext value>
          <AppBar
            sheet
            title={props.title}
            subtitle={props.subtitle}
            onBack={props.onClose}
            hideBottomBorder
          />
          <ScreenContent avoidsKeyboard>
            <ThreebotGlassSheetBody footer={props.footer}>{props.children}</ThreebotGlassSheetBody>
          </ScreenContent>
        </BottomSheetContext>
      </RoutedFormSheetContext>
    </PaneSheet>
  );
}

function ThreebotGlassSheetBody(props: {
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  return (
    <View className="flex-1">
      <NativeScrollView
        contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-2 pb-5"
        contentContainerStyle={
          props.footer ? undefined : { paddingBottom: Math.max(insets.bottom, 22) }
        }
      >
        {props.children}
      </NativeScrollView>
      {props.footer ? (
        <View
          className="gap-2.5 px-5 pt-3"
          style={{
            paddingBottom: Math.max(insets.bottom, 16),
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.08)",
          }}
        >
          {props.footer}
        </View>
      ) : null}
    </View>
  );
}

/** Nested translucent Liquid Glass card inside Threebot sheets. */
export function ThreebotGlassCard(props: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly style?: ViewStyle;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <GlassSurface
      tuningGroup="controls"
      backdropChannel="none"
      forceNested
      cornerRadius={18}
      tintColor={isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.04)"}
      fallbackColor={isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.04)"}
      rimColor={isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.10)"}
      blurRadius={0}
      refraction={0}
      className={props.className}
      style={props.style}
    >
      {props.children}
    </GlassSurface>
  );
}
