import { useId, useState } from "react";
import { Image, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { buildBotAvatarUrl } from "./threebotClient";
import type { ThreebotBot, ThreebotBotActivityState } from "./threebotTypes";

export type TamaOrbExpression = "normal" | "waiting" | "happy" | "wink";

function resolveExpression(
  activity: ThreebotBotActivityState | undefined,
  winking: boolean,
): TamaOrbExpression {
  if (winking) return "wink";
  if (activity === "needs_you") return "waiting";
  return "normal";
}

function ringStops(
  activity: ThreebotBotActivityState | undefined,
  expression: TamaOrbExpression,
  accent?: string,
) {
  if (expression === "waiting" || activity === "needs_you") {
    return ["#FDE68A", "#F59E0B", "#EA580C", "#FBBF24"] as const;
  }
  if (expression === "happy") {
    return ["#A7F3D0", "#10B981", "#059669", "#6EE7B7"] as const;
  }
  if (activity === "working") {
    return ["#F8D8C0", accent || "#6E9BFF", "#3B5BDB", "#F3C6A5"] as const;
  }
  return ["#E2E8F0", accent || "#6E9BFF", "#2563EB", "#F5D0BA"] as const;
}

/**
 * Mirrors Tama3code's circular AMOLED companion aesthetic: deep obsidian portal, diagonal specular
 * Liquid Glass ring, and glowing pill eyes that shift with agent state (working / waiting / wink).
 */
export function TamaBotOrb(props: {
  readonly baseUrl?: string | null;
  readonly cookieHeader?: string | null;
  readonly bot?: Pick<ThreebotBot, "slug" | "avatarImage" | "color" | "shape"> | null;
  readonly activity?: ThreebotBotActivityState;
  readonly expressionOverride?: TamaOrbExpression;
  readonly winking?: boolean;
  readonly size?: number;
}) {
  const size = props.size ?? 52;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [imageFailed, setImageFailed] = useState(false);

  const hasCustomImage = Boolean(props.baseUrl && props.bot?.avatarImage && !imageFailed);
  const avatarUri =
    hasCustomImage && props.baseUrl && props.bot
      ? buildBotAvatarUrl(props.baseUrl, props.bot)
      : null;

  const expression =
    props.expressionOverride ?? resolveExpression(props.activity, props.winking === true);
  const [s0, s1, s2, s3] = ringStops(props.activity, expression, props.bot?.color);
  const ringGradId = `tama-ring-${uid}`;
  const eyeGradId = `tama-eye-${uid}`;
  const mouthColor = expression === "happy" ? "#D1FAE5" : "#DBEAFE";

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
      }}
    >
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Defs>
          <LinearGradient id={ringGradId} x1="8%" y1="10%" x2="92%" y2="90%">
            <Stop offset="0%" stopColor={s0} />
            <Stop offset="32%" stopColor={s1} />
            <Stop offset="68%" stopColor={s2} />
            <Stop offset="100%" stopColor={s3} />
          </LinearGradient>
          <LinearGradient id={eyeGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#FFFFFF" />
            <Stop offset="100%" stopColor="#9EC5FF" />
          </LinearGradient>
        </Defs>

        {/* Outer soft specular halo */}
        <Circle
          cx="32"
          cy="32"
          r="29.5"
          fill="none"
          stroke={`url(#${ringGradId})`}
          strokeOpacity={0.28}
          strokeWidth="3.5"
        />
        {/* Obsidian portal body + main diagonal Liquid Glass ring */}
        <Circle
          cx="32"
          cy="32"
          r="27.2"
          fill="#05070D"
          stroke={`url(#${ringGradId})`}
          strokeWidth="2.8"
        />
        {/* Subtle inner glass rim */}
        <Circle
          cx="32"
          cy="32"
          r="24.2"
          fill="none"
          stroke="rgba(255, 255, 255, 0.14)"
          strokeWidth="0.7"
        />

        {!avatarUri ? (
          expression === "waiting" ? (
            <>
              <Rect x="18.5" y="27.5" width="9.5" height="5" rx="2.5" fill={`url(#${eyeGradId})`} />
              <Rect x="36" y="27.5" width="9.5" height="5" rx="2.5" fill={`url(#${eyeGradId})`} />
              <Path
                d="M28.8 39.2 Q32 42 35.2 39.2"
                fill="none"
                stroke={mouthColor}
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </>
          ) : expression === "happy" ? (
            <>
              <Path
                d="M19 31.2 Q23.8 25.4 28.6 31.2"
                fill="none"
                stroke="#D1FAE5"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              <Path
                d="M35.4 31.2 Q40.2 25.4 45 31.2"
                fill="none"
                stroke="#D1FAE5"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              <Path
                d="M28.8 39.5 Q32 43 35.2 39.5"
                fill="none"
                stroke={mouthColor}
                strokeWidth="2.1"
                strokeLinecap="round"
              />
            </>
          ) : expression === "wink" ? (
            <>
              <Rect
                x="19.5"
                y="23.5"
                width="8"
                height="11.5"
                rx="3.6"
                fill={`url(#${eyeGradId})`}
              />
              <Rect
                x="35.8"
                y="28.5"
                width="9.5"
                height="3.2"
                rx="1.6"
                fill={`url(#${eyeGradId})`}
              />
              <Path
                d="M28.8 40.2 Q32 43 35.2 40.2"
                fill="none"
                stroke={mouthColor}
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </>
          ) : (
            <>
              <Rect
                x="19.5"
                y="23.5"
                width="8"
                height="11.5"
                rx="3.6"
                fill={`url(#${eyeGradId})`}
              />
              <Rect
                x="36.5"
                y="23.5"
                width="8"
                height="11.5"
                rx="3.6"
                fill={`url(#${eyeGradId})`}
              />
              <Path
                d="M28.8 40.2 Q32 43 35.2 40.2"
                fill="none"
                stroke={mouthColor}
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </>
          )
        ) : null}
      </Svg>

      {avatarUri ? (
        <Image
          source={{
            uri: avatarUri,
            ...(props.cookieHeader ? { headers: { Cookie: props.cookieHeader } } : {}),
          }}
          onError={() => setImageFailed(true)}
          style={{
            position: "absolute",
            width: Math.round(size * 0.74),
            height: Math.round(size * 0.74),
            borderRadius: Math.round(size * 0.37),
          }}
        />
      ) : null}
    </View>
  );
}
