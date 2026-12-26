import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { useComposerCamera } from "./ComposerCamera";

const SECRET_MENU_ACTION_ID = "secret";

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles?: boolean;
  readonly children?: ReactNode;
  readonly onPickMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles?: () => Promise<void>;
  readonly onInsertBrowser?: () => void;
  readonly onOpenMentions?: () => void;
  readonly onOpenActions?: () => void;
  readonly onOpenChange?: (open: boolean) => void;
  /** Present when the environment can keep a key out of chat. */
  readonly onAddSecret?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const { camera, captureMedia } = useComposerCamera();
  const label = props.children ? gt`Add image` : gt`Add attachment`;
  const button = props.children ?? (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      disabled={props.disabled}
    >
      <SymbolView
        name="plus"
        size={Math.round((props.size === "large" ? 26 : 20) * scale)}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  const mediaActions: MenuAction[] = [
    { id: "photos", title: m(msg("Photos")), image: "photo" },
    {
      id: "camera",
      title: m(props.supportsFiles ? msg("Take Photo or Video") : msg("Camera")),
      image: "camera",
    },
    ...(props.supportsFiles && props.onPickFiles
      ? [{ id: "files", title: m(msg("Files")), image: "paperclip" }]
      : []),
    ...(props.onAddSecret
      ? [{ id: SECRET_MENU_ACTION_ID, title: m(msg("Add Secret")), image: "lock" }]
      : []),
  ];

  const shortcutActions: MenuAction[] = [
    ...(props.onInsertBrowser ? [{ id: "browser", title: m(msg("Browser")), image: "globe" }] : []),
    ...(props.onOpenMentions ? [{ id: "mentions", title: m(msg("Mentions")), image: "at" }] : []),
    ...(props.onOpenActions
      ? [{ id: "actions", title: m(msg("Actions")), image: "terminal" }]
      : []),
  ];

  const actions: MenuAction[] =
    shortcutActions.length > 0
      ? [
          ...mediaActions,
          {
            id: "composer-shortcuts",
            title: "",
            displayInline: true,
            subactions: shortcutActions,
          },
        ]
      : mediaActions;

  return (
    <>
      {camera}
      {props.disabled ? (
        button
      ) : (
        <Menu
          accessible
          accessibilityLabel={label}
          accessibilityRole="button"
          actions={actions}
          glassVariant="composer"
          onOpenChange={props.onOpenChange}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "camera") {
              void props.onPickMedia({ captureMedia });
            } else if (nativeEvent.event === "photos") {
              void props.onPickMedia("library");
            } else if (nativeEvent.event === "files") {
              void props.onPickFiles?.();
            } else if (nativeEvent.event === "browser") {
              props.onInsertBrowser?.();
            } else if (nativeEvent.event === "mentions") {
              props.onOpenMentions?.();
            } else if (nativeEvent.event === "actions") {
              props.onOpenActions?.();
            } else if (nativeEvent.event === SECRET_MENU_ACTION_ID) {
              props.onAddSecret?.();
            }
          }}
        >
          {button}
        </Menu>
      )}
    </>
  );
}
