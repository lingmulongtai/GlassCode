import { useId, useState } from "react";
import { Image, View } from "react-native";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from "react-native-svg";

import {
  buildOrbContourPath,
  DEFAULT_THREEBOT_APPEARANCE,
  getThreebotExpressionPreset,
  getThreebotSkinPreset,
  type ThreebotAppearanceSpec,
  type ThreebotEarStyle,
  type ThreebotExpressionId,
  type ThreebotSkinId,
} from "./threebotAppearance";
import { buildBotAvatarUrl } from "./threebotClient";
import type { CaptainWaveState } from "./threebotCaptains";
import type { ThreebotBot, ThreebotBotActivityState } from "./threebotTypes";

export type TamaOrbExpression = ThreebotExpressionId | "normal" | "waiting";

function normalizeExpressionOverride(
  override: TamaOrbExpression | undefined,
): ThreebotExpressionId | undefined {
  if (!override) return undefined;
  if (override === "normal") return "neutral";
  if (override === "waiting") return "needs_you";
  return override;
}

function resolveExpression(input: {
  readonly activity: ThreebotBotActivityState | undefined;
  readonly winking: boolean;
  readonly defaultExpression: ThreebotExpressionId | undefined;
  readonly override: TamaOrbExpression | undefined;
}): ThreebotExpressionId {
  const normalizedOverride = normalizeExpressionOverride(input.override);
  if (normalizedOverride) return normalizedOverride;
  if (input.winking) return "wink";
  if (input.activity === "needs_you") return "needs_you";
  if (input.activity === "working") {
    return input.defaultExpression === "focused" ? "focused" : "thinking";
  }
  return input.defaultExpression ?? "neutral";
}

function resolveEffectiveEars(
  specEars: ThreebotEarStyle,
  expressionId: ThreebotExpressionId,
  skinId: ThreebotSkinId,
): ThreebotEarStyle {
  const preset = getThreebotExpressionPreset(expressionId);
  if (preset.flatEars) return "cat_droop";
  if (specEars !== "none") return specEars;
  if (preset.useCatEars || skinId === "misty") return "cat_soft";
  return "none";
}

function spiralPath(cx: number, cy: number, maxR: number): string {
  let d = "";
  const turns = Math.PI * 4.2;
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * turns;
    const r = (i / steps) * maxR;
    const x = cx + Math.cos(t) * r;
    const y = cy + Math.sin(t) * r;
    d += `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)} `;
  }
  return d.trim();
}

function heartPath(cx: number, cy: number, s: number): string {
  return [
    `M ${cx.toFixed(2)} ${(cy + s * 0.36).toFixed(2)}`,
    `C ${(cx - s * 0.68).toFixed(2)} ${(cy - s * 0.08).toFixed(2)}, ${(cx - s * 0.56).toFixed(2)} ${(cy - s * 0.72).toFixed(2)}, ${cx.toFixed(2)} ${(cy - s * 0.26).toFixed(2)}`,
    `C ${(cx + s * 0.56).toFixed(2)} ${(cy - s * 0.72).toFixed(2)}, ${(cx + s * 0.68).toFixed(2)} ${(cy - s * 0.08).toFixed(2)}, ${cx.toFixed(2)} ${(cy + s * 0.36).toFixed(2)}`,
    "Z",
  ].join(" ");
}

function renderCatMouth(mx: number, my: number, s: number, strokeWidth: number, color: string) {
  const d = `M ${(mx - s).toFixed(2)} ${(my - s * 0.15).toFixed(2)} Q ${(mx - s * 0.5).toFixed(2)} ${(my + s * 0.62).toFixed(2)} ${mx.toFixed(2)} ${(my - s * 0.05).toFixed(2)} Q ${(mx + s * 0.5).toFixed(2)} ${(my + s * 0.62).toFixed(2)} ${(mx + s).toFixed(2)} ${(my - s * 0.15).toFixed(2)}`;
  return (
    <Path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

function renderPill(
  cx: number,
  cy: number,
  w: number,
  h: number,
  color: string,
  rotateDeg = 0,
  key?: string,
) {
  const rx = Math.min(w, h) / 2;
  return (
    <Rect
      key={key}
      x={cx - w / 2}
      y={cy - h / 2}
      width={w}
      height={h}
      rx={rx}
      fill={color}
      transform={rotateDeg !== 0 ? `rotate(${rotateDeg} ${cx} ${cy})` : undefined}
    />
  );
}

function renderFace(options: {
  readonly expressionId: ThreebotExpressionId;
  readonly eyeColor: string;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly gazeX: number;
  readonly gazeY: number;
}) {
  const { expressionId, eyeColor, cx, cy, radius: R, gazeX, gazeY } = options;
  const fx = cx + gazeX * R * 0.36;
  const fy = cy + gazeY * R * 0.3;
  const perspX = 1 - Math.abs(gazeX) * 0.16;
  const eyeSep = R * 0.275 * perspX;
  const lx = fx - eyeSep;
  const rx = fx + eyeSep;
  const ey = fy - R * 0.04;
  const my = fy + R * 0.21;
  const lw = Math.max(2.3, R * 0.072);
  const pillW = R * 0.175 * perspX;
  const pillH = R * 0.35;

  switch (expressionId) {
    case "neutral":
      return (
        <>
          {renderPill(lx, ey, pillW, pillH, eyeColor, 2.5, "l")}
          {renderPill(rx, ey, pillW, pillH, eyeColor, 2.5, "r")}
        </>
      );
    case "happy":
      return (
        <>
          <Path
            d={`M ${(lx - R * 0.12).toFixed(2)} ${(ey + R * 0.04).toFixed(2)} Q ${lx.toFixed(2)} ${(ey - R * 0.12).toFixed(2)} ${(lx + R * 0.12).toFixed(2)} ${(ey + R * 0.04).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          <Path
            d={`M ${(rx - R * 0.12).toFixed(2)} ${(ey + R * 0.04).toFixed(2)} Q ${rx.toFixed(2)} ${(ey - R * 0.12).toFixed(2)} ${(rx + R * 0.12).toFixed(2)} ${(ey + R * 0.04).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          <Path
            d={`M ${(fx - R * 0.1).toFixed(2)} ${(my - R * 0.02).toFixed(2)} Q ${fx.toFixed(2)} ${(my + R * 0.11).toFixed(2)} ${(fx + R * 0.1).toFixed(2)} ${(my - R * 0.02).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.85}
            strokeLinecap="round"
          />
        </>
      );
    case "wink":
      return (
        <>
          {renderPill(lx, ey, pillW, pillH, eyeColor, 2, "l")}
          <Path
            d={`M ${(rx - R * 0.12).toFixed(2)} ${(ey + R * 0.03).toFixed(2)} Q ${rx.toFixed(2)} ${(ey - R * 0.11).toFixed(2)} ${(rx + R * 0.12).toFixed(2)} ${(ey + R * 0.03).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          <Path
            d={`M ${(fx - R * 0.09).toFixed(2)} ${(my - R * 0.02).toFixed(2)} Q ${fx.toFixed(2)} ${(my + R * 0.09).toFixed(2)} ${(fx + R * 0.09).toFixed(2)} ${(my - R * 0.02).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.82}
            strokeLinecap="round"
          />
        </>
      );
    case "thinking":
      return (
        <>
          {renderPill(lx, ey, pillW * 0.96, R * 0.25, eyeColor, -3, "l")}
          {renderPill(rx, ey - R * 0.03, pillW * 0.96, R * 0.31, eyeColor, -3, "r")}
          <Circle
            cx={cx + R * 0.68}
            cy={cy - R * 0.56}
            r={R * 0.06}
            fill={eyeColor}
            opacity={0.85}
          />
          <Circle
            cx={cx + R * 0.88}
            cy={cy - R * 0.74}
            r={R * 0.09}
            fill={eyeColor}
            opacity={0.92}
          />
        </>
      );
    case "curious":
      return (
        <>
          {renderPill(lx, ey + R * 0.02, pillW * 0.95, R * 0.26, eyeColor, -6, "l")}
          {renderPill(rx, ey - R * 0.02, pillW * 1.15, R * 0.36, eyeColor, -6, "r")}
        </>
      );
    case "surprised":
      return (
        <>
          <Circle cx={lx} cy={ey} r={R * 0.14} fill={eyeColor} />
          <Circle cx={rx} cy={ey} r={R * 0.14} fill={eyeColor} />
          <Path
            d={`M ${(lx - R * 0.1).toFixed(2)} ${(ey - R * 0.22).toFixed(2)} Q ${lx.toFixed(2)} ${(ey - R * 0.3).toFixed(2)} ${(lx + R * 0.09).toFixed(2)} ${(ey - R * 0.22).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.75}
            strokeLinecap="round"
          />
          <Path
            d={`M ${(rx - R * 0.09).toFixed(2)} ${(ey - R * 0.22).toFixed(2)} Q ${rx.toFixed(2)} ${(ey - R * 0.3).toFixed(2)} ${(rx + R * 0.1).toFixed(2)} ${(ey - R * 0.22).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.75}
            strokeLinecap="round"
          />
        </>
      );
    case "needs_you":
      return (
        <>
          <Circle cx={lx} cy={ey - R * 0.02} r={R * 0.135} fill={eyeColor} />
          <Circle cx={rx} cy={ey - R * 0.02} r={R * 0.135} fill={eyeColor} />
          <Circle
            cx={fx}
            cy={my + R * 0.02}
            r={R * 0.055}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.72}
          />
        </>
      );
    case "sleepy":
      return (
        <>
          <Path
            d={`M ${(lx - R * 0.13).toFixed(2)} ${(ey + R * 0.02).toFixed(2)} Q ${lx.toFixed(2)} ${(ey + R * 0.11).toFixed(2)} ${(lx + R * 0.13).toFixed(2)} ${(ey + R * 0.02).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          <Path
            d={`M ${(rx - R * 0.13).toFixed(2)} ${(ey + R * 0.02).toFixed(2)} Q ${rx.toFixed(2)} ${(ey + R * 0.11).toFixed(2)} ${(rx + R * 0.13).toFixed(2)} ${(ey + R * 0.02).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          <SvgText
            x={cx + R * 0.68}
            y={cy - R * 0.48}
            fill={eyeColor}
            opacity={0.85}
            fontSize={R * 0.28}
            fontWeight="700"
          >
            z
          </SvgText>
        </>
      );
    case "excited":
      return (
        <>
          <Path
            d={`M ${(lx - R * 0.12).toFixed(2)} ${(ey - R * 0.1).toFixed(2)} L ${(lx + R * 0.08).toFixed(2)} ${ey.toFixed(2)} L ${(lx - R * 0.12).toFixed(2)} ${(ey + R * 0.1).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d={`M ${(rx + R * 0.12).toFixed(2)} ${(ey - R * 0.1).toFixed(2)} L ${(rx - R * 0.08).toFixed(2)} ${ey.toFixed(2)} L ${(rx + R * 0.12).toFixed(2)} ${(ey + R * 0.1).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d={`M ${(fx - R * 0.12).toFixed(2)} ${(my - R * 0.04).toFixed(2)} A ${(R * 0.12).toFixed(2)} ${(R * 0.12).toFixed(2)} 0 0 0 ${(fx + R * 0.12).toFixed(2)} ${(my - R * 0.04).toFixed(2)} Z`}
            fill={eyeColor}
          />
        </>
      );
    case "smug":
      return (
        <>
          {renderPill(lx, ey + R * 0.04, pillW * 1.15, R * 0.16, eyeColor, 8, "l")}
          {renderPill(rx, ey + R * 0.04, pillW * 1.15, R * 0.16, eyeColor, -8, "r")}
          <Path
            d={`M ${(fx - R * 0.08).toFixed(2)} ${(my + R * 0.02).toFixed(2)} Q ${(fx + R * 0.06).toFixed(2)} ${(my + R * 0.05).toFixed(2)} ${(fx + R * 0.14).toFixed(2)} ${(my - R * 0.05).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.85}
            strokeLinecap="round"
          />
        </>
      );
    case "dizzy": {
      const d = R * 0.105;
      return (
        <>
          <Path
            d={`M ${(lx - d).toFixed(2)} ${(ey - d).toFixed(2)} L ${(lx + d).toFixed(2)} ${(ey + d).toFixed(2)} M ${(lx + d).toFixed(2)} ${(ey - d).toFixed(2)} L ${(lx - d).toFixed(2)} ${(ey + d).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          <Path
            d={`M ${(rx - d).toFixed(2)} ${(ey - d).toFixed(2)} L ${(rx + d).toFixed(2)} ${(ey + d).toFixed(2)} M ${(rx + d).toFixed(2)} ${(ey - d).toFixed(2)} L ${(rx - d).toFixed(2)} ${(ey + d).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
        </>
      );
    }
    case "shy":
      return (
        <>
          <Path
            d={`M ${(lx - R * 0.11).toFixed(2)} ${(ey - R * 0.02).toFixed(2)} Q ${lx.toFixed(2)} ${(ey + R * 0.12).toFixed(2)} ${(lx + R * 0.11).toFixed(2)} ${(ey - R * 0.02).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          <Path
            d={`M ${(rx - R * 0.11).toFixed(2)} ${(ey - R * 0.02).toFixed(2)} Q ${rx.toFixed(2)} ${(ey + R * 0.12).toFixed(2)} ${(rx + R * 0.11).toFixed(2)} ${(ey - R * 0.02).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
        </>
      );
    case "cat_cozy":
      return (
        <>
          <Path
            d={`M ${(lx - R * 0.12).toFixed(2)} ${(ey + R * 0.02).toFixed(2)} L ${(lx + R * 0.1).toFixed(2)} ${(ey + R * 0.02).toFixed(2)} M ${(rx - R * 0.1).toFixed(2)} ${(ey + R * 0.02).toFixed(2)} L ${(rx + R * 0.12).toFixed(2)} ${(ey + R * 0.02).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          {renderCatMouth(fx, my - R * 0.04, R * 0.14, lw * 0.82, eyeColor)}
        </>
      );
    case "cat_alert":
      return (
        <>
          <Circle cx={lx} cy={ey} r={R * 0.12} fill={eyeColor} />
          <Circle cx={rx} cy={ey} r={R * 0.12} fill={eyeColor} />
          {renderCatMouth(fx, my - R * 0.04, R * 0.14, lw * 0.82, eyeColor)}
        </>
      );
    case "cat_mischief":
      return (
        <>
          <Path
            d={`M ${(lx - R * 0.11).toFixed(2)} ${(ey - R * 0.08).toFixed(2)} L ${(lx + R * 0.09).toFixed(2)} ${(ey + R * 0.02).toFixed(2)} L ${(lx - R * 0.09).toFixed(2)} ${(ey + R * 0.09).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d={`M ${(rx + R * 0.11).toFixed(2)} ${(ey - R * 0.08).toFixed(2)} L ${(rx - R * 0.09).toFixed(2)} ${(ey + R * 0.02).toFixed(2)} L ${(rx + R * 0.09).toFixed(2)} ${(ey + R * 0.09).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {renderCatMouth(fx, my - R * 0.04, R * 0.15, lw * 0.82, eyeColor)}
        </>
      );
    case "cat_pout":
      return (
        <>
          {renderPill(lx, ey + R * 0.03, pillW * 1.05, R * 0.17, eyeColor, 19, "l")}
          {renderPill(rx, ey + R * 0.03, pillW * 1.05, R * 0.17, eyeColor, -19, "r")}
          <Path
            d={`M ${(fx - R * 0.08).toFixed(2)} ${(my + R * 0.06).toFixed(2)} Q ${fx.toFixed(2)} ${(my - R * 0.04).toFixed(2)} ${(fx + R * 0.08).toFixed(2)} ${(my + R * 0.06).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.82}
            strokeLinecap="round"
          />
        </>
      );
    case "cat_purr":
      return (
        <>
          <Path
            d={`M ${(lx - R * 0.12).toFixed(2)} ${(ey + R * 0.05).toFixed(2)} Q ${lx.toFixed(2)} ${(ey - R * 0.11).toFixed(2)} ${(lx + R * 0.12).toFixed(2)} ${(ey + R * 0.05).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          <Path
            d={`M ${(rx - R * 0.12).toFixed(2)} ${(ey + R * 0.05).toFixed(2)} Q ${rx.toFixed(2)} ${(ey - R * 0.11).toFixed(2)} ${(rx + R * 0.12).toFixed(2)} ${(ey + R * 0.05).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          {renderCatMouth(fx, my - R * 0.04, R * 0.14, lw * 0.82, eyeColor)}
        </>
      );
    case "misty_gaze":
      return (
        <>
          <Circle cx={lx} cy={ey} r={R * 0.17} fill={eyeColor} opacity={0.28} />
          <Circle cx={rx} cy={ey} r={R * 0.17} fill={eyeColor} opacity={0.28} />
          <Circle cx={lx} cy={ey} r={R * 0.125} fill={eyeColor} />
          <Circle cx={rx} cy={ey} r={R * 0.125} fill={eyeColor} />
        </>
      );
    case "deadpan":
      return (
        <>
          <Circle cx={lx} cy={ey + R * 0.02} r={R * 0.105} fill={eyeColor} />
          <Circle cx={rx} cy={ey + R * 0.02} r={R * 0.105} fill={eyeColor} />
          <Path
            d={`M ${(lx + R * 0.1).toFixed(2)} ${(ey + R * 0.02).toFixed(2)} L ${(rx - R * 0.1).toFixed(2)} ${(ey + R * 0.02).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.72}
            strokeLinecap="round"
          />
        </>
      );
    case "cheeky":
      return (
        <>
          <Path
            d={`M ${(lx - R * 0.11).toFixed(2)} ${(ey + R * 0.04).toFixed(2)} Q ${lx.toFixed(2)} ${(ey - R * 0.1).toFixed(2)} ${(lx + R * 0.11).toFixed(2)} ${(ey + R * 0.04).toFixed(2)}`}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw}
            strokeLinecap="round"
          />
          {renderPill(rx, ey, pillW, R * 0.28, eyeColor, 0, "r")}
          <Rect
            x={fx - R * 0.075}
            y={my - R * 0.04}
            width={R * 0.15}
            height={R * 0.19}
            rx={R * 0.075}
            fill={eyeColor}
          />
        </>
      );
    case "sad":
      return (
        <>
          <Circle cx={lx} cy={ey} r={R * 0.11} fill={eyeColor} />
          <Circle cx={rx} cy={ey} r={R * 0.11} fill={eyeColor} />
          <Path
            d={`M ${lx.toFixed(2)} ${(ey + R * 0.17).toFixed(2)} Q ${(lx + R * 0.075).toFixed(2)} ${(ey + R * 0.29).toFixed(2)} ${lx.toFixed(2)} ${(ey + R * 0.34).toFixed(2)} Q ${(lx - R * 0.075).toFixed(2)} ${(ey + R * 0.29).toFixed(2)} ${lx.toFixed(2)} ${(ey + R * 0.17).toFixed(2)} Z`}
            fill="#BAE6FD"
          />
          <Path
            d={`M ${rx.toFixed(2)} ${(ey + R * 0.17).toFixed(2)} Q ${(rx + R * 0.075).toFixed(2)} ${(ey + R * 0.29).toFixed(2)} ${rx.toFixed(2)} ${(ey + R * 0.34).toFixed(2)} Q ${(rx - R * 0.075).toFixed(2)} ${(ey + R * 0.29).toFixed(2)} ${rx.toFixed(2)} ${(ey + R * 0.17).toFixed(2)} Z`}
            fill="#BAE6FD"
          />
        </>
      );
    case "overloaded":
      return (
        <>
          <Path
            d={spiralPath(lx, ey, R * 0.145)}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.68}
            strokeLinecap="round"
          />
          <Path
            d={spiralPath(rx, ey, R * 0.145)}
            fill="none"
            stroke={eyeColor}
            strokeWidth={lw * 0.68}
            strokeLinecap="round"
          />
          {renderCatMouth(fx, my - R * 0.01, R * 0.12, lw * 0.72, eyeColor)}
        </>
      );
    case "focused":
      return (
        <>
          {renderPill(lx, ey + R * 0.02, R * 0.23, R * 0.11, eyeColor, 0, "l")}
          {renderPill(rx, ey + R * 0.02, R * 0.23, R * 0.11, eyeColor, 0, "r")}
        </>
      );
    case "love":
      return (
        <>
          <Path d={heartPath(lx, ey + R * 0.04, R * 0.27)} fill={eyeColor} />
          <Path d={heartPath(rx, ey + R * 0.04, R * 0.27)} fill={eyeColor} />
        </>
      );
  }
}

const DISCO_TILES = Array.from({ length: 49 }, (_, index) => {
  const row = Math.floor(index / 7);
  const col = index % 7;
  const sparkle = 0.5 + 0.5 * Math.sin(row * 2.1 + col * 1.7 + 0.9);
  const fill =
    sparkle > 0.76
      ? "rgba(255,255,255,0.68)"
      : sparkle > 0.44
        ? "rgba(204,214,255,0.22)"
        : "rgba(22,26,48,0.26)";
  return {
    key: `${row}-${col}`,
    x: 14 + col * 10.3,
    y: 14 + row * 10.3,
    fill,
  };
});

const CANDY_ANGLES = [0, 60, 120, 180, 240, 300] as const;

/**
 * Luminous, organic Threebot companion orb with 8 AI-customizable skins, seamless cat-ear morphs,
 * and 24 full-orb expressions mapped cleanly to agent activity and interactive feedback.
 */
export function TamaBotOrb(props: {
  readonly baseUrl?: string | null;
  readonly cookieHeader?: string | null;
  readonly bot?: Pick<
    ThreebotBot,
    "slug" | "avatarImage" | "avatarHash" | "color" | "shape" | "appearance"
  > | null;
  readonly appearance?: ThreebotAppearanceSpec | null;
  readonly activity?: ThreebotBotActivityState;
  readonly waveState?: CaptainWaveState;
  /** Aura glow intensity in [0.15, 1.0] scaling with live active thread count. */
  readonly auraIntensity?: number;
  readonly expressionOverride?: TamaOrbExpression;
  readonly winking?: boolean;
  readonly gazeOffset?: { readonly x: number; readonly y: number } | null;
  readonly size?: number;
}) {
  const size = props.size ?? 64;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [imageFailed, setImageFailed] = useState(false);

  const hasCustomImage = Boolean(
    props.baseUrl && (props.bot?.avatarImage || props.bot?.avatarHash) && !imageFailed,
  );
  const avatarUri =
    hasCustomImage && props.baseUrl && props.bot
      ? buildBotAvatarUrl(props.baseUrl, props.bot)
      : null;

  const effectiveAppearance =
    props.appearance ?? props.bot?.appearance ?? DEFAULT_THREEBOT_APPEARANCE;
  const skinId = effectiveAppearance.skin;
  const skin = getThreebotSkinPreset(skinId);
  const waveExpression: TamaOrbExpression | undefined =
    props.expressionOverride ??
    (props.waveState === "dozing" ? "sleepy" : props.waveState === "waving" ? "happy" : undefined);
  const expressionId = resolveExpression({
    activity: props.activity,
    winking: props.winking === true,
    defaultExpression: effectiveAppearance.defaultExpression,
    override: waveExpression,
  });
  const expressionPreset = getThreebotExpressionPreset(expressionId);
  const effectiveEars = resolveEffectiveEars(effectiveAppearance.ears, expressionId, skinId);
  const warmRim = expressionPreset.warmRim === true || props.activity === "needs_you";
  const auraOpacity = Math.max(
    0.15,
    Math.min(
      1,
      props.auraIntensity ??
        (props.waveState === "dozing"
          ? 0.25
          : warmRim
            ? 0.95
            : props.activity === "working"
              ? 0.8
              : 0.55),
    ),
  );

  const cx = 50;
  const cy = effectiveEars === "none" ? 50 : 52;
  const radius = effectiveEars === "none" ? 40 : 35.5;
  const contourPath = buildOrbContourPath({ cx, cy, radius, ears: effectiveEars });

  const gazeX = props.gazeOffset?.x ?? expressionPreset.gaze[0];
  const gazeY = props.gazeOffset?.y ?? expressionPreset.gaze[1];

  const rimKey = warmRim ? "w" : "n";
  // Android react-native-svg caches Defs by id across prop updates; encode shape/skin state in ids.
  const clipId = `tama-clip-${uid}-${effectiveEars}`;
  const auraId = `tama-aura-${uid}-${skinId}-${rimKey}`;
  const bodyGradId = `tama-body-${uid}-${skinId}`;
  const rimGlowId = `tama-rimglow-${uid}-${rimKey}`;
  const fresnelId = `tama-fresnel-${uid}`;
  const blushId = `tama-blush-${uid}`;
  const glassRingId = `tama-glassring-${uid}-${rimKey}`;
  const auroraCyanId = `tama-aucyan-${uid}`;
  const auroraPinkId = `tama-aupink-${uid}`;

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
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
          <ClipPath key={clipId} id={clipId}>
            <Path d={contourPath} />
          </ClipPath>

          <RadialGradient id={auraId} cx="50%" cy="50%" r="50%">
            <Stop offset="56%" stopColor={warmRim ? "#FBBF24" : skin.auraColor} stopOpacity={0.5} />
            <Stop
              offset="82%"
              stopColor={warmRim ? "#FBBF24" : skin.auraColor}
              stopOpacity={0.16}
            />
            <Stop offset="100%" stopColor={warmRim ? "#FBBF24" : skin.auraColor} stopOpacity={0} />
          </RadialGradient>

          {skinId === "violet" ? (
            <>
              <RadialGradient id={bodyGradId} cx="40%" cy="38%" r="64%">
                <Stop offset="0%" stopColor="#684DFF" />
                <Stop offset="62%" stopColor="#4D2FFF" />
                <Stop offset="100%" stopColor="#3B1FD8" />
              </RadialGradient>
              <RadialGradient id={rimGlowId} cx="78%" cy="80%" r="54%">
                <Stop offset="0%" stopColor={warmRim ? "#FFE2AF" : "#EFE8FF"} stopOpacity={0.94} />
                <Stop offset="44%" stopColor={warmRim ? "#F59E0B" : "#AE96FF"} stopOpacity={0.44} />
                <Stop offset="100%" stopColor="#6E52FF" stopOpacity={0} />
              </RadialGradient>
            </>
          ) : skinId === "aurora" ? (
            <>
              <RadialGradient id={bodyGradId} cx="36%" cy="34%" r="70%">
                <Stop offset="0%" stopColor="#FFFFFF" />
                <Stop offset="36%" stopColor="#E6F4FF" />
                <Stop offset="70%" stopColor="#C4B8FF" />
                <Stop offset="100%" stopColor="#FFBCE9" />
              </RadialGradient>
              <RadialGradient id={auroraCyanId} cx="68%" cy="66%" r="52%">
                <Stop offset="0%" stopColor="#4AF5FF" stopOpacity={0.78} />
                <Stop offset="60%" stopColor="#9480FF" stopOpacity={0.22} />
                <Stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
              </RadialGradient>
              <RadialGradient id={auroraPinkId} cx="28%" cy="72%" r="48%">
                <Stop offset="0%" stopColor="#FF82D6" stopOpacity={0.65} />
                <Stop offset="100%" stopColor="#FF82D6" stopOpacity={0} />
              </RadialGradient>
            </>
          ) : skinId === "misty" ? (
            <RadialGradient id={bodyGradId} cx="72%" cy="28%" r="76%">
              <Stop offset="0%" stopColor="#F5CFA0" />
              <Stop offset="30%" stopColor="#7C7792" />
              <Stop offset="66%" stopColor="#334D74" />
              <Stop offset="100%" stopColor="#1D2C4D" />
            </RadialGradient>
          ) : skinId === "jelly" ? (
            <RadialGradient id={bodyGradId} cx="35%" cy="33%" r="68%">
              <Stop offset="0%" stopColor="#92FFC2" />
              <Stop offset="38%" stopColor="#22D474" />
              <Stop offset="80%" stopColor="#0E914D" />
              <Stop offset="100%" stopColor="#085C30" />
            </RadialGradient>
          ) : skinId === "disco" ? (
            <RadialGradient id={bodyGradId} cx="34%" cy="34%" r="68%">
              <Stop offset="0%" stopColor="#FFFFFF" />
              <Stop offset="48%" stopColor="#A6B1D6" />
              <Stop offset="100%" stopColor="#3B4363" />
            </RadialGradient>
          ) : skinId === "plush" ? (
            <RadialGradient id={bodyGradId} cx="36%" cy="34%" r="70%">
              <Stop offset="0%" stopColor="#FFC7DC" />
              <Stop offset="56%" stopColor="#FF8FB8" />
              <Stop offset="100%" stopColor="#D95F8E" />
            </RadialGradient>
          ) : skinId === "glass" ? (
            <>
              <RadialGradient id={bodyGradId} cx="38%" cy="36%" r="68%">
                <Stop offset="0%" stopColor="#162040" />
                <Stop offset="74%" stopColor="#05070D" />
                <Stop offset="100%" stopColor="#0B132B" />
              </RadialGradient>
              <LinearGradient id={glassRingId} x1="8%" y1="10%" x2="92%" y2="90%">
                <Stop offset="0%" stopColor={warmRim ? "#FDE68A" : "#F8D8C0"} />
                <Stop
                  offset="34%"
                  stopColor={warmRim ? "#F59E0B" : props.bot?.color || "#6E9BFF"}
                />
                <Stop offset="68%" stopColor={warmRim ? "#EA580C" : "#3B5BDB"} />
                <Stop offset="100%" stopColor={warmRim ? "#FBBF24" : "#F5D0BA"} />
              </LinearGradient>
            </>
          ) : (
            <RadialGradient id={bodyGradId} cx="36%" cy="36%" r="68%">
              <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.22} />
              <Stop offset="76%" stopColor="#000000" stopOpacity={0} />
              <Stop offset="100%" stopColor="#5F0C2A" stopOpacity={0.28} />
            </RadialGradient>
          )}

          <RadialGradient id={fresnelId} cx="46%" cy="46%" r="54%">
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={0} />
            <Stop offset="80%" stopColor="#D8CEFF" stopOpacity={0.14} />
            <Stop offset="100%" stopColor="#F5F0FF" stopOpacity={0.5} />
          </RadialGradient>

          <RadialGradient id={blushId} cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor="#FF76B2" stopOpacity={0.58} />
            <Stop offset="100%" stopColor="#FF76B2" stopOpacity={0} />
          </RadialGradient>
        </Defs>

        {/* Soft ambient outer glow halo scaled by active-thread aura intensity */}
        <Circle cx={cx} cy={cy} r={47} fill={`url(#${auraId})`} opacity={auraOpacity} />

        {/* Organic body clipped to sphere or seamless cat-ear contour */}
        <G key={clipId} clipPath={`url(#${clipId})`}>
          {skinId === "candy" ? (
            <>
              <Rect x={0} y={0} width={100} height={100} fill="#FFF4F7" />
              {CANDY_ANGLES.map((angle) => (
                <Path
                  key={angle}
                  d={`M ${cx} ${cy} Q ${cx + 18} ${cy - 11} ${cx + 44} ${cy - 5} L ${cx + 44} ${cy + 13} Q ${cx + 17} ${cy + 6} ${cx} ${cy} Z`}
                  fill="#FF5B7F"
                  transform={`rotate(${angle} ${cx} ${cy})`}
                />
              ))}
              <Rect x={0} y={0} width={100} height={100} fill={`url(#${bodyGradId})`} />
            </>
          ) : (
            <Path d={contourPath} fill={`url(#${bodyGradId})`} />
          )}

          {skinId === "violet" ? <Path d={contourPath} fill={`url(#${rimGlowId})`} /> : null}
          {skinId === "aurora" ? (
            <>
              <Path d={contourPath} fill={`url(#${auroraCyanId})`} />
              <Path d={contourPath} fill={`url(#${auroraPinkId})`} />
            </>
          ) : null}
          {skinId === "jelly" ? (
            <Ellipse
              cx={cx - radius * 0.34}
              cy={cy - radius * 0.34}
              rx={radius * 0.25}
              ry={radius * 0.11}
              fill="rgba(255, 255, 255, 0.56)"
              transform={`rotate(-36 ${cx - radius * 0.34} ${cy - radius * 0.34})`}
            />
          ) : null}
          {skinId === "disco"
            ? DISCO_TILES.map((tile) => (
                <Rect
                  key={tile.key}
                  x={tile.x}
                  y={tile.y}
                  width={8.6}
                  height={8.6}
                  rx={1.2}
                  fill={tile.fill}
                />
              ))
            : null}
          {skinId === "plush" ? (
            <>
              <Circle
                cx={cx}
                cy={cy}
                r={radius * 0.84}
                fill="none"
                stroke="rgba(255, 245, 250, 0.65)"
                strokeWidth={1.6}
                strokeDasharray="3.2 2.4"
              />
              <Ellipse
                cx={cx - radius * 0.24}
                cy={cy - radius * 0.34}
                rx={radius * 0.34}
                ry={radius * 0.16}
                fill="rgba(255, 250, 252, 0.28)"
                transform={`rotate(-22 ${cx - radius * 0.24} ${cy - radius * 0.34})`}
              />
            </>
          ) : null}
          {skinId === "glass" ? (
            <>
              <Circle
                cx={cx - radius * 0.38}
                cy={cy - radius * 0.32}
                r={1.5}
                fill="#E0EEFF"
                opacity={0.85}
              />
              <Circle
                cx={cx + radius * 0.34}
                cy={cy - radius * 0.42}
                r={1.1}
                fill="#BBD8FF"
                opacity={0.7}
              />
              <Circle
                cx={cx + radius * 0.42}
                cy={cy + radius * 0.24}
                r={1.2}
                fill="#D6E6FF"
                opacity={0.62}
              />
              <Ellipse
                cx={cx - radius * 0.22}
                cy={cy - radius * 0.44}
                rx={radius * 0.34}
                ry={radius * 0.11}
                fill="rgba(255, 255, 255, 0.22)"
                transform={`rotate(-18 ${cx - radius * 0.22} ${cy - radius * 0.44})`}
              />
            </>
          ) : null}

          {skinId !== "glass" ? <Path d={contourPath} fill={`url(#${fresnelId})`} /> : null}

          {expressionPreset.blush ? (
            <>
              <Circle
                cx={cx - radius * 0.44}
                cy={cy + radius * 0.18}
                r={radius * 0.24}
                fill={`url(#${blushId})`}
              />
              <Circle
                cx={cx + radius * 0.44}
                cy={cy + radius * 0.18}
                r={radius * 0.24}
                fill={`url(#${blushId})`}
              />
            </>
          ) : null}
        </G>

        {/* Crisp outer rim sheen (or Liquid Glass ring) */}
        <Path
          d={contourPath}
          fill="none"
          stroke={
            skinId === "glass"
              ? `url(#${glassRingId})`
              : warmRim
                ? "rgba(253, 224, 142, 0.62)"
                : skinId === "aurora"
                  ? "rgba(255, 255, 255, 0.72)"
                  : "rgba(226, 218, 255, 0.28)"
          }
          strokeWidth={skinId === "glass" ? 3.8 : 1.15}
        />

        {/* Expressive 24-state face */}
        {!avatarUri
          ? renderFace({
              expressionId,
              eyeColor: skin.eyeColor,
              cx,
              cy,
              radius,
              gazeX,
              gazeY,
            })
          : null}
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
            width: Math.round(size * 0.68),
            height: Math.round(size * 0.68),
            borderRadius: Math.round(size * 0.34),
          }}
        />
      ) : null}
    </View>
  );
}
