import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useNowMinuteMs } from "../../lib/clock";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export interface MessageDialPromptEntry {
  readonly id: string;
  readonly index: number;
  readonly text: string;
  readonly createdAt: string;
}

function dayKeyFromDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * Right-edge scrubbable Message Dial for long threads (4+ user prompts):
 * groups user prompts by day for instant jump without endless scrolling.
 */
export function ThreadMessageDial(props: {
  readonly prompts: ReadonlyArray<MessageDialPromptEntry>;
  readonly topOffset: number;
  readonly bottomOffset: number;
  readonly onJumpToIndex: (index: number) => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const nowMs = useNowMinuteMs();
  const [open, setOpen] = useState(false);

  const todayLabel = gt`Today`;
  const yesterdayLabel = gt`Yesterday`;
  const earlierLabel = gt`Earlier`;

  const grouped = useMemo(() => {
    const todayKey = dayKeyFromDate(new Date(nowMs));
    const yesterdayKey = dayKeyFromDate(new Date(nowMs - 86_400_000));
    const map = new Map<string, MessageDialPromptEntry[]>();
    for (const item of props.prompts) {
      const date = new Date(item.createdAt);
      let label: string;
      if (Number.isNaN(date.getTime())) {
        label = earlierLabel;
      } else {
        const key = dayKeyFromDate(date);
        label =
          key === todayKey
            ? todayLabel
            : key === yesterdayKey
              ? yesterdayLabel
              : `${date.getMonth() + 1}/${date.getDate()}`;
      }
      const list = map.get(label) ?? [];
      list.push(item);
      map.set(label, list);
    }
    return [...map.entries()];
  }, [earlierLabel, nowMs, props.prompts, todayLabel, yesterdayLabel]);

  if (props.prompts.length < 4) return null;

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        right: 8,
        top: props.topOffset + 56,
        bottom: props.bottomOffset + 48,
        justifyContent: "center",
        alignItems: "flex-end",
        zIndex: 40,
      }}
    >
      {open ? (
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="content"
          cornerRadius={20}
          blurRadius={18}
          refraction={0.18}
          style={{
            width: 248,
            maxHeight: 340,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: isDark ? "rgba(255,255,255,0.16)" : "rgba(15,23,42,0.12)",
          }}
        >
          <View className="flex-row items-center justify-between border-b border-border/50 px-3.5 py-2.5">
            <Text className="text-xs font-t3-semibold text-foreground">
              {gt`Jump to prompt (${{ count: props.prompts.length }})`}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close message dial`}
              onPress={() => setOpen(false)}
              className="rounded-full p-1 active:opacity-70"
            >
              <SymbolView name="xmark" size={12} tintColorClassName="accent-foreground-muted" />
            </Pressable>
          </View>
          <ScrollView className="px-2 py-2" showsVerticalScrollIndicator={false}>
            {grouped.map(([day, entries]) => (
              <View key={day} className="mb-2 gap-1">
                <Text className="px-2 text-[10px] font-t3-semibold uppercase tracking-wider text-foreground-muted">
                  {day}
                </Text>
                {entries.map((entry) => (
                  <Pressable
                    key={entry.id}
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onJumpToIndex(entry.index);
                      setOpen(false);
                    }}
                    className="rounded-xl px-2.5 py-2 active:bg-primary/15"
                  >
                    <Text className="text-xs text-foreground" numberOfLines={2}>
                      {entry.text.replace(/\s+/g, " ").trim() || gt`(Attachment)`}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ))}
          </ScrollView>
        </GlassSurface>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open message dial`}
          onPress={() => {
            void Haptics.selectionAsync();
            setOpen(true);
          }}
          className="active:opacity-80"
        >
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="content"
            cornerRadius={999}
            blurRadius={12}
            refraction={0.14}
            className="items-center gap-1 px-2 py-2.5"
            style={{
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: isDark ? "rgba(255,255,255,0.16)" : "rgba(15,23,42,0.12)",
            }}
          >
            <SymbolView
              name="text.alignleft"
              size={12}
              tintColorClassName="accent-foreground-muted"
            />
            <Text className="text-[10px] font-t3-semibold text-foreground-muted tabular-nums">
              {props.prompts.length}
            </Text>
          </GlassSurface>
        </Pressable>
      )}
    </View>
  );
}
