import { useNavigation } from "@react-navigation/native";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { KeyboardPaddedBody } from "../../components/ui/KeyboardPaddedBody";
import type { AppBarSearch } from "../../components/ui/AppBar.types";
import { useSearchToolbarInset, useUnadjustedBottomInset } from "../../components/ui/useBarInset";

/** A searchable picker over a pull request list or a pull request. */
export function PullRequestSearchSheet(props: {
  readonly title: string;
  readonly placeholder: string;
  readonly closeAccessibilityLabel: string;
  readonly clearAccessibilityLabel: string;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  /** Android: show the wallpaper behind the list, for lists drawn as Liquid Glass groups. */
  readonly glassBackdrop?: boolean;
  /** Renders the list, given the bottom padding that keeps its end clear of the search bar. */
  readonly children: (list: { readonly paddingBottom: number }) => ReactNode;
}) {
  const navigation = useNavigation();
  const search: AppBarSearch = {
    mode: "inline",
    compactToolbar: true,
    value: props.query,
    onChangeText: props.onQueryChange,
    placeholder: props.placeholder,
    clearAccessibilityLabel: props.clearAccessibilityLabel,
  };
  // The compact search toolbar floats over the end of the list.
  const searchToolbarInset = useSearchToolbarInset(search);
  const bottomInset = useUnadjustedBottomInset();
  const isGlassPlatform = Platform.OS === "android" || Platform.OS === "ios";
  const glassBackdrop = props.glassBackdrop ?? isGlassPlatform;
  return (
    <View
      className={isGlassPlatform && glassBackdrop ? "flex-1 bg-transparent" : "flex-1 bg-sheet"}
      collapsable={false}
    >
      <AppBar
        title={props.title}
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={props.closeAccessibilityLabel}
        hideBottomBorder
        search={search}
      />
      <KeyboardPaddedBody>
        {props.children({
          // Android's bottom inset also covers the floating workspace tabs while Settings is open.
          paddingBottom: bottomInset + searchToolbarInset + 16,
        })}
      </KeyboardPaddedBody>
    </View>
  );
}
