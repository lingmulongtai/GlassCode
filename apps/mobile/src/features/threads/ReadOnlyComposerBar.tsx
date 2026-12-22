import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { GlassSurface } from "../../components/ui/GlassSurface";
import { useControlTheme } from "../../components/ui/useControlTheme";

/**
 * What stands where the composer would for a thread that takes no messages. `children` say what
 * the thread is and how it is doing, then any actions.
 */
export function ReadOnlyComposerBar(props: { readonly children: ReactNode }) {
  const isDark = useControlTheme().colorScheme === "dark";
  const isAndroid = Platform.OS === "android";
  const rimColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";
  if (isAndroid || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="content"
        sampleSiblingScopes
        cornerRadius={20}
        blurRadius={16}
        refraction={0.24}
        tintColor={
          isAndroid ? (isDark ? "rgba(12, 17, 30, 0.52)" : "rgba(248, 250, 255, 0.72)") : undefined
        }
        rimColor={rimColor}
        className="flex-row items-center gap-3 py-2 pe-2 ps-4"
        style={
          isAndroid
            ? undefined
            : {
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: rimColor,
              }
        }
      >
        {props.children}
      </GlassSurface>
    );
  }
  return (
    // The Button's pill radius plus the 8px + 1px border inset, so its corner runs concentric.
    // Fixed rather than rounded-full: large text would otherwise grow the curve into the text.
    <View className="flex-row items-center gap-3 rounded-[31px] android:rounded-[33px] border border-border-subtle bg-card-alt py-2 pe-2 ps-4">
      {props.children}
    </View>
  );
}
