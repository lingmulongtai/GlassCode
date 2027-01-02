import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appendComposerDraftText } from "../../state/use-composer-drafts";
import { useThreadSelection } from "../../state/use-thread-selection";
import { AnnotationOverlayModal } from "../annotation/AnnotationOverlayModal";
import type { PreviewViewportPreset } from "../annotation/annotationShapes";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function LocalPreviewViewportToolbar(props: {
  readonly url: string;
  readonly viewport: PreviewViewportPreset;
  readonly onChangeViewport: (next: PreviewViewportPreset) => void;
  readonly consoleErrors?: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { selectedThread } = useThreadSelection();
  const [annotateOpen, setAnnotateOpen] = useState(false);
  const [attachedNotice, setAttachedNotice] = useState(false);

  const presets: ReadonlyArray<{ readonly id: PreviewViewportPreset; readonly label: string }> = [
    { id: "phone", label: gt`Phone` },
    { id: "tablet", label: gt`Tablet` },
    { id: "desktop", label: gt`Desktop` },
  ];

  return (
    <>
      <View
        pointerEvents="box-none"
        className="absolute inset-x-3 bottom-3 items-center"
        style={{ zIndex: 25 }}
      >
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="content"
          cornerRadius={999}
          blurRadius={16}
          refraction={0.18}
          className="flex-row items-center gap-1.5 px-2.5 py-1.5"
          style={{
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: isDark ? "rgba(255,255,255,0.16)" : "rgba(15,23,42,0.12)",
          }}
        >
          {presets.map((preset) => {
            const selected = props.viewport === preset.id;
            return (
              <Pressable
                key={preset.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onChangeViewport(preset.id);
                }}
                className="rounded-full px-2.5 py-1 active:opacity-75"
                style={{
                  backgroundColor: selected
                    ? isDark
                      ? "rgba(110, 155, 255, 0.28)"
                      : "rgba(47, 107, 255, 0.16)"
                    : "transparent",
                }}
              >
                <Text
                  className={
                    selected
                      ? "text-xs font-t3-semibold text-foreground"
                      : "text-xs text-foreground-muted"
                  }
                >
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
          <View className="mx-0.5 h-4 w-px bg-border" />
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              setAttachedNotice(false);
              setAnnotateOpen(true);
            }}
            className="flex-row items-center gap-1 rounded-full bg-primary px-3 py-1 active:opacity-80"
          >
            <SymbolView name="pencil" size={12} tintColorClassName="accent-primary-foreground" />
            <Text className="text-xs font-t3-semibold text-primary-foreground">
              {attachedNotice ? gt`Attached!` : gt`Annotate`}
            </Text>
          </Pressable>
        </GlassSurface>
      </View>

      <AnnotationOverlayModal
        visible={annotateOpen}
        title={gt`Annotate Preview`}
        context={{
          previewUrl: props.url,
          viewport: props.viewport,
          consoleErrors: props.consoleErrors,
        }}
        onClose={() => setAnnotateOpen(false)}
        onSubmitToComposer={({ summaryText }) => {
          if (selectedThread) {
            const key = scopedThreadKey(selectedThread.environmentId, selectedThread.id);
            appendComposerDraftText(key, summaryText);
          }
          setAttachedNotice(true);
        }}
      />
    </>
  );
}
