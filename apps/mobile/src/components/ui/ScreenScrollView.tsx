import { createContext, use, type ComponentProps } from "react";
import { Platform, StyleSheet } from "react-native";
import { cn } from "../../lib/cn";
import { NativeScrollView as ScrollView } from "../../native/NativeScrollViewMarker";
import { useGlassHeaderTopInset } from "./GlassHeaderOverlayContext";

export const ScreenScrollViewBottomInset = createContext(0);
export const ScreenScrollViewMaxWidth = createContext<number | null>(null);
/**
 * The screen's surface class. UIKit's scroll-edge material under the header takes the scroll
 * view's own color; a clear scroll view gets the system's near-white bar over the screen's surface.
 */
export const ScreenScrollViewSurface = createContext<string | undefined>(undefined);

export function ScreenScrollView(props: ComponentProps<typeof ScrollView>) {
  const bottomInset = use(ScreenScrollViewBottomInset);
  const maxWidth = use(ScreenScrollViewMaxWidth);
  const surface = use(ScreenScrollViewSurface);
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const flatContentStyle = StyleSheet.flatten(props.contentContainerStyle);
  const baseTop =
    typeof flatContentStyle?.paddingTop === "number"
      ? flatContentStyle.paddingTop
      : typeof flatContentStyle?.paddingVertical === "number"
        ? flatContentStyle.paddingVertical
        : typeof flatContentStyle?.padding === "number"
          ? flatContentStyle.padding
          : 16;

  return (
    <ScrollView
      {...props}
      // iOS renders the refresh control as the first child; an empty slot keeps the content
      // from remounting (and interrupting native animations) when a screen toggles refresh.
      refreshControl={
        Platform.OS === "ios" ? (props.refreshControl ?? <></>) : props.refreshControl
      }
      className={Platform.OS === "ios" && surface ? cn(surface, props.className) : props.className}
      contentInset={
        Platform.OS === "ios" && bottomInset > 0
          ? { ...props.contentInset, bottom: (props.contentInset?.bottom ?? 0) + bottomInset }
          : props.contentInset
      }
      contentContainerStyle={[
        maxWidth !== null ? { width: "100%", maxWidth, alignSelf: "center" as const } : undefined,
        props.contentContainerStyle,
        Platform.OS === "android" && glassHeaderTopInset > 0
          ? { paddingTop: glassHeaderTopInset + baseTop }
          : undefined,
      ]}
    />
  );
}
