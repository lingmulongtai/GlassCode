import type { ReactNode } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { fitSheetBottomInset, type FitSheetProps } from "./FitSheet.types";
import { GlassSurface } from "./GlassSurface";
import { ScreenContent } from "./ScreenContent";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
export type { FitSheetProps } from "./FitSheet.types";

/** The route sizes the sheet to this content, so the column shrinks to fit and stops short of the top. */
export function FitSheet({
  header,
  footer,
  avoidsKeyboard,
  children,
  contentContainerClassName = "gap-2 p-2",
  contentContainerStyle,
  ...scrollProps
}: FitSheetProps) {
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  return (
    // Material sheet drags follow the first nested-scrolling native view, and a header's
    // Compose button is one, so the content renders first in a reversed column.
    <SheetContainer avoidsKeyboard={avoidsKeyboard}>
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        forceNested={false}
        allowAsymmetricCorners
        topLeftRadius={radius}
        topRightRadius={radius}
        bottomLeftRadius={0}
        bottomRightRadius={0}
        blurRadius={24}
        refraction={0.24}
        // The lens samples the undimmed wallpaper; stay darker than the page behind the sheet.
        tintColor={isDark ? "rgba(4, 6, 10, 0.76)" : "rgba(248, 250, 255, 0.80)"}
        className="shrink grow-0 flex-col-reverse"
      >
        <ScreenContent fitToContents>
          <ScrollView
            {...scrollProps}
            nestedScrollEnabled
            contentContainerClassName={contentContainerClassName}
            className="shrink grow-0"
            contentContainerStyle={[
              footer ? undefined : { paddingBottom: fitSheetBottomInset(insets.bottom) },
              contentContainerStyle,
            ]}
          >
            {children}
            {/* Partial-height sheets keep submit actions inside the scrolling form. */}
            {footer ? (
              <View
                className="mt-4 bg-transparent pt-3"
                style={{ paddingBottom: Math.max(insets.bottom, 16) }}
              >
                <View style={{ minHeight: 48 }}>{footer}</View>
              </View>
            ) : null}
          </ScrollView>
        </ScreenContent>
        {header}
      </GlassSurface>
    </SheetContainer>
  );
}

function SheetContainer(props: {
  readonly avoidsKeyboard?: boolean;
  readonly children: ReactNode;
}) {
  const { height } = useWindowDimensions();
  const style = { maxHeight: height * 0.92 };
  return props.avoidsKeyboard ? (
    <KeyboardAvoidingView
      automaticOffset
      behavior="padding"
      collapsable={false}
      className="flex-col-reverse bg-transparent"
      style={style}
    >
      {props.children}
    </KeyboardAvoidingView>
  ) : (
    <View collapsable={false} className="flex-col-reverse bg-transparent" style={style}>
      {props.children}
    </View>
  );
}
