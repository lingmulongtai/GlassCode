import { MenuView } from "@react-native-menu/menu";
import type { MediaActionId } from "@t3tools/client-runtime/media-actions";
import { useGT } from "gt-react-native";
import type { ReactElement } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import type { useMediaActions } from "../state/mediaActions";
import { AppActivityIndicator } from "./ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "./ui/AppSymbol";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "./ui/GlassSurface";
import { Menu } from "./ui/Menu";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const MEDIA_ACTION_ICON: Record<MediaActionId | "add-to-chat", Extract<AppSymbolName, string>> = {
  "add-to-chat": "plus.bubble",
  "copy-file": "doc.on.doc",
  "copy-full-path": "doc.on.doc",
  "copy-image": "doc.on.doc",
  "copy-relative-path": "doc.on.doc",
  "copy-url": "link",
  "open-file": "doc.text",
  "save-to-library": "tray.and.arrow.down",
  save: "square.and.arrow.up",
};

const OVERFLOW_BUTTON_DIAMETER = 44;

function MediaOverflowTrigger(props: {
  readonly accessibilityLabel: string;
  readonly busy: boolean;
  readonly glass: boolean;
}) {
  const { iconSize } = useAndroidControlSizing();
  const content = props.busy ? (
    <AppActivityIndicator size="small" color="#FFFFFF" />
  ) : (
    <SymbolView
      name={{ ios: "ellipsis", android: "more_vert" }}
      size={Math.round(iconSize * 0.9)}
      tintColor="#FFFFFF"
      type="monochrome"
    />
  );

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ busy: props.busy }}
      style={{
        width: 48,
        height: 48,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.glass ? (
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="content"
          forceNested={false}
          sampleSiblingScopes
          cornerRadius={OVERFLOW_BUTTON_DIAMETER / 2}
          tintColor="rgba(18, 22, 32, 0.42)"
          fallbackColor="rgba(18, 22, 32, 0.78)"
          rimColor="rgba(255, 255, 255, 0.22)"
          shadeColor={ANDROID_DARK_FLOATING_GLASS_SHADE}
          blurRadius={4}
          refraction={0.45}
          dispersion={0.42}
          bendReachScale={1.4}
          shaderRimShine={0.14}
          style={{
            width: OVERFLOW_BUTTON_DIAMETER,
            height: OVERFLOW_BUTTON_DIAMETER,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View pointerEvents="none" className="items-center justify-center">
            {content}
          </View>
        </GlassSurface>
      ) : (
        <View
          pointerEvents="none"
          style={{
            width: OVERFLOW_BUTTON_DIAMETER,
            height: OVERFLOW_BUTTON_DIAMETER,
            borderRadius: OVERFLOW_BUTTON_DIAMETER / 2,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "rgba(18, 22, 32, 0.84)",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: "rgba(255, 255, 255, 0.18)",
          }}
        >
          {content}
        </View>
      )}
    </View>
  );
}

export function MediaActionsMenu(props: {
  readonly media: ReturnType<typeof useMediaActions>;
  readonly inModal?: boolean;
  readonly openOnLongPress?: boolean;
  readonly children?: ReactElement<PressableProps> | ReactElement;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  if (props.media.actions.length === 0) return props.children ?? null;
  // Android's normal anchored menu lives in the app-root portal, behind native modals.
  const nativeAndroidMenu = props.inModal && Platform.OS === "android";
  const MediaMenu = nativeAndroidMenu ? MenuView : Menu;
  const saving =
    Boolean(props.media.saving) ||
    props.media.actions.some(
      (action) =>
        action.id === "save-to-library" &&
        (action.title === gt`Saving image…` || action.title === gt`Saving video…`),
    );
  const busy = props.media.sharing || saving;
  const useGlass = !props.inModal && Platform.OS === "android";

  return (
    <MediaMenu
      title={props.media.title}
      style={props.style}
      shouldOpenOnLongPress={props.openOnLongPress ?? props.children !== undefined}
      actions={props.media.actions.map(({ id, title, disabled }) => ({
        id,
        title,
        ...(!nativeAndroidMenu ? { image: MEDIA_ACTION_ICON[id] } : {}),
        attributes: { disabled: disabled ?? false },
      }))}
      onPressAction={({ nativeEvent }) => {
        props.media.actions.find(({ id }) => id === nativeEvent.event)?.run();
      }}
    >
      {props.children ?? (
        <MediaOverflowTrigger
          accessibilityLabel={gt`Media actions`}
          busy={busy}
          glass={useGlass}
        />
      )}
    </MediaMenu>
  );
}
