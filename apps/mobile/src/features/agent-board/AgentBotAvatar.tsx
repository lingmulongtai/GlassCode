import { StyleSheet, View } from "react-native";
import { Path, Svg } from "react-native-svg";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { seatAccentColor } from "./agentBoard.logic";

const BOT_HATS = [
  "M8 7V5h3V2h2v3h3v2 M10 1h4v3h-4z",
  "M4 8V2h2v2h2v2h8V4h2V2h2v6",
  "M5 7V4h2v2h2V2h2v4h2V2h2v4h2V4h2v3",
  "M5 7V5h3V3h8v2h3v2h3v2H4V7",
  "M11 7V4H8V3H6V1h5v2h2V1h5v2h-2v1h-3v3",
] as const;

const BOT_EYES = [
  "M8 10h2v3H8z M14 10h2v3h-2z",
  "M7 10h3v3H8v-1H7z M14 10h3v2h-1v1h-2z",
  "M7 12v-2h1V9h2v1h1v2H9v-1H8v1z M13 12v-2h1V9h2v1h1v2h-2v-1h-1v1z",
  "M7 10h3v3H7z M14 10h3v3h-3z",
  "M7 11h4v2H7z M13 11h4v2h-4z",
] as const;

const BODY_PATH =
  "M5 6h14v1h2v3h2v4h-2v1h-2v1h-2v1h2v3h-2v-1h-1v3h-3v-2h-2v2H8v-3H7v1H5v-3h2v-1H5v-1H3v-1H1v-4h2V7h2z";
const HIGHLIGHT_PATH = "M5 6h14v1H5z M3 7h2v3H3z M8 16h8v1H8z";
const SHADOW_PATH = "M3 13h2v1h14v-1h2v2h-2v1H5v-1H3z M9 17h6v2H9z M5 19h2v1H5z M17 19h2v1h-2z";
const VISOR_PATH = "M6 8h12v1h1v4h-1v1H6v-1H5V9h1z";
const MOUTH_PATH = "M11 17h2v1h-2z";

export type AgentBotMark = "active" | "queued" | "done" | "writer" | "paused";

const MARK_SYMBOL: Record<AgentBotMark, AppSymbolName> = {
  active: "clock",
  queued: "ellipsis",
  done: "checkmark",
  writer: "pencil",
  paused: "pause",
};

export function AgentBotAvatar(props: {
  readonly index: number;
  readonly size?: number;
  readonly circular?: boolean;
  readonly live?: boolean;
  readonly disabled?: boolean;
  readonly mark?: AgentBotMark | undefined;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const size = props.size ?? 38;
  const color = seatAccentColor(props.index, isDark);
  const kind = ((props.index % BOT_HATS.length) + BOT_HATS.length) % BOT_HATS.length;
  const radius = props.circular ? size / 2 : Math.round(size * 0.31);
  const svgSize = props.circular ? Math.round(size * 0.92) : Math.round(size * 0.8);
  const badgeSize = Math.max(16, Math.round(size * 0.34));
  const surfaceBg = props.circular
    ? themeColorWithAlpha(color, isDark ? 0.22 : 0.14)
    : themeColorWithAlpha(color, isDark ? 0.14 : 0.1);
  const borderColor = props.live ? color : themeColorWithAlpha(color, isDark ? 0.28 : 0.26);

  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: surfaceBg,
          borderWidth: props.live ? 2 : StyleSheet.hairlineWidth,
          borderColor,
          opacity: props.disabled ? 0.45 : 1,
        },
        styles.container,
      ]}
    >
      <Svg width={svgSize} height={svgSize} viewBox="0 0 24 24">
        <Path d={BOT_HATS[kind]} fill={color} />
        <Path d={BODY_PATH} fill={color} />
        <Path d={HIGHLIGHT_PATH} fill="#ffffff" opacity={isDark ? 0.45 : 0.38} />
        <Path d={SHADOW_PATH} fill="#080d26" opacity={isDark ? 0.28 : 0.2} />
        <Path d={VISOR_PATH} fill="#161830" />
        <Path d={`${BOT_EYES[kind]} ${MOUTH_PATH}`} fill={color} />
      </Svg>
      {props.mark ? (
        <View
          style={[
            styles.mark,
            {
              width: badgeSize,
              height: badgeSize,
              borderRadius: badgeSize / 2,
              backgroundColor: color,
              borderColor: isDark ? "#151720" : "#ffffff",
            },
          ]}
        >
          <SymbolView
            name={MARK_SYMBOL[props.mark]}
            size={Math.max(9, Math.round(badgeSize * 0.56))}
            tintColor={isDark ? "#151820" : "#ffffff"}
            type="monochrome"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    flexShrink: 0,
  },
  mark: {
    position: "absolute",
    right: -3,
    bottom: -2,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
  },
});
