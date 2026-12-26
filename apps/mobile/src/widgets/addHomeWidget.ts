import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { HomeWidget } from "@t3tools/contracts/homeWidget";
import { msg } from "gt-react-native";
import { Platform } from "react-native";

import * as Dialog from "../components/ui/Dialog";
import type { MessageResolver } from "../i18n/messages";
import { homeWidgetKey, requestPinNativeHomeWidget } from "./homeWidgets";

/**
 * Places an agent-made widget on the Home Screen. On Android launchers supporting
 * `requestPinAppWidget`, pins it already bound to this widget; otherwise shows manual steps.
 */
export async function addHomeWidgetToHomeScreen(
  resolve: MessageResolver,
  environmentId: EnvironmentId,
  widget: HomeWidget,
): Promise<boolean> {
  if (Platform.OS === "android") {
    const pinned = await requestPinNativeHomeWidget(homeWidgetKey(environmentId, widget.id));
    if (pinned) return true;
  }

  const title = widget.title;
  Dialog.alert(
    resolve(msg("Add to Home Screen")),
    Platform.OS === "android"
      ? resolve(
          msg`Touch and hold an empty spot on your Home Screen, tap Widgets, and add Custom Widget from GlassCode. Then choose “${{ title }}”.`,
        )
      : resolve(
          msg`Agent-made Home Screen widgets are supported on Android. On iOS, you can still view and manage widgets created by agents in GlassCode here.`,
        ),
    [{ text: resolve(msg("OK")), style: "cancel" }],
  );
  return false;
}
