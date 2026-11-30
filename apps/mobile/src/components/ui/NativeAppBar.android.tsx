import { RNHostView, TopAppBar } from "@expo/ui/jetpack-compose";
import { fillMaxWidth, height } from "@expo/ui/jetpack-compose/modifiers";
import type { ReactElement } from "react";

import { NativeThemeHost } from "./NativeThemeHost.android";
import { useToolbarLayout } from "./useToolbarLayout";

/** Transparent top bar seated inside our bottom-rounded CodexBar-android GlassTopBar surface. */
export function NativeAppBar(props: {
  readonly title: ReactElement;
  readonly navigationIcon?: ReactElement;
  readonly actions?: ReactElement;
  readonly nativeActions?: ReactElement;
}) {
  const layout = useToolbarLayout();
  return (
    <NativeThemeHost style={{ width: "100%", height: layout.height }}>
      <TopAppBar
        windowInsets={{}}
        modifiers={[fillMaxWidth(), height(layout.height)]}
        colors={{
          containerColor: "#00000000",
          titleContentColor: "#FFFFFF",
          navigationIconContentColor: "#FFFFFF",
          actionIconContentColor: "#FFFFFF",
        }}
      >
        <TopAppBar.Title>{props.title}</TopAppBar.Title>
        {props.navigationIcon ? (
          <TopAppBar.NavigationIcon>
            <RNHostView matchContents>{props.navigationIcon}</RNHostView>
          </TopAppBar.NavigationIcon>
        ) : null}
        {props.actions || props.nativeActions ? (
          <TopAppBar.Actions>
            {props.nativeActions}
            {props.actions ? <RNHostView matchContents>{props.actions}</RNHostView> : null}
          </TopAppBar.Actions>
        ) : null}
      </TopAppBar>
    </NativeThemeHost>
  );
}
