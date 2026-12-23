import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { useEvent } from "expo";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView, type VideoPlayer } from "expo-video";
import { useGT, useMessages } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text as RNText,
  View,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, Ellipse, Line, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { LiquidGlassVideoControls } from "../../components/LiquidGlassVideoControls";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { createAudioPlaybackSession } from "../../lib/audioSession";
import type {
  PptxAnimationAction,
  PptxAnimationDirection,
  PptxAudioElement,
  PptxCropRect,
  PptxElement,
  PptxFill,
  PptxGeometry,
  PptxPictureElement,
  PptxRichParagraph,
  PptxSceneSlide,
  PptxSceneTableCell,
  PptxStroke,
  PptxTableElement,
  PptxTextBody,
  PptxVideoElement,
} from "./pptx/types";

const PT_TO_PX = 96 / 72;
const MAX_SVG_DIMENSION = 2048;
const DEFAULT_SLIDE_BG = "#ffffff";

export interface PptxTriggeredStep {
  readonly stepIndex: number;
  readonly token: number;
}

export type PptxMediaUriResult =
  | { readonly ok: true; readonly uri: string }
  | {
      readonly ok: false;
      readonly reason: "unsupported" | "failed";
      readonly extension?: string;
    };

const UNSUPPORTED_MEDIA_EXTENSIONS_ALL = new Set([
  ".wmv",
  ".asf",
  ".avi",
  ".mpg",
  ".mpeg",
  ".flv",
  ".ogv",
  ".vob",
  ".rm",
  ".rmvb",
  ".swf",
  ".wma",
]);

const UNSUPPORTED_MEDIA_EXTENSIONS_IOS = new Set([".webm", ".mkv", ".ogg"]);

const PLAYABLE_MEDIA_EXTENSIONS_IOS = new Set([
  ".mp4",
  ".m4v",
  ".mov",
  ".3gp",
  ".mp3",
  ".m4a",
  ".wav",
  ".aac",
]);

const PLAYABLE_MEDIA_EXTENSIONS_ANDROID = new Set([
  ".mp4",
  ".m4v",
  ".mov",
  ".3gp",
  ".webm",
  ".mkv",
  ".mp3",
  ".m4a",
  ".wav",
  ".aac",
  ".ogg",
]);

export function extractMediaExtension(mediaEntryPath: string): string | undefined {
  const fileName = mediaEntryPath.split(/[\\/]/).at(-1) ?? "";
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0 || dot >= fileName.length - 1) return undefined;
  return fileName.slice(dot).toLowerCase();
}

export function getUnsupportedPptxMediaExtension(
  mediaEntryPath: string,
  platformOs: string = Platform.OS,
): string | null {
  const ext = extractMediaExtension(mediaEntryPath);
  if (!ext) return null;
  if (UNSUPPORTED_MEDIA_EXTENSIONS_ALL.has(ext)) return ext;
  if (platformOs === "ios" && UNSUPPORTED_MEDIA_EXTENSIONS_IOS.has(ext)) return ext;
  const playable =
    platformOs === "ios" ? PLAYABLE_MEDIA_EXTENSIONS_IOS : PLAYABLE_MEDIA_EXTENSIONS_ANDROID;
  return playable.has(ext) ? null : ext;
}

export interface PptxSlideStageProps {
  readonly slide: PptxSceneSlide;
  readonly deckWidth: number;
  readonly deckHeight: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly visibleStepCount?: number;
  readonly lastTriggeredStep?: PptxTriggeredStep | null;
  readonly isActiveSlide?: boolean;
  readonly interactive?: boolean;
  readonly onRequestMediaUri?: (mediaEntryPath: string) => Promise<PptxMediaUriResult>;
  readonly onMediaInteract?: () => void;
  readonly onOpenExternal?: () => void;
  readonly borderRadius?: number;
  readonly isDark?: boolean;
}

export interface PptxStageMetrics {
  readonly scale: number;
  readonly stageWidth: number;
  readonly stageHeight: number;
}

export function computePptxStageMetrics(
  deckWidth: number,
  deckHeight: number,
  maxWidth: number,
  maxHeight: number,
): PptxStageMetrics | null {
  if (maxWidth <= 0 || maxHeight <= 0) return null;
  const safeDeckW = deckWidth > 0 && Number.isFinite(deckWidth) ? deckWidth : 1280;
  const safeDeckH = deckHeight > 0 && Number.isFinite(deckHeight) ? deckHeight : 720;
  const scale = Math.min(maxWidth / safeDeckW, maxHeight / safeDeckH);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  return {
    scale,
    stageWidth: Math.max(1, Math.round(safeDeckW * scale)),
    stageHeight: Math.max(1, Math.round(safeDeckH * scale)),
  };
}

function splitSvgColor(raw: string): { readonly color: string; readonly opacity: number } {
  const rgbaMatch =
    /^rgba\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)$/i.exec(
      raw.trim(),
    );
  if (rgbaMatch) {
    const opacity = Math.max(0, Math.min(1, Number(rgbaMatch[4])));
    return {
      color: `rgb(${rgbaMatch[1]},${rgbaMatch[2]},${rgbaMatch[3]})`,
      opacity: Number.isFinite(opacity) ? opacity : 1,
    };
  }
  return { color: raw, opacity: 1 };
}

function gradientVectorForAngle(angleDeg: number): {
  readonly x1: string;
  readonly y1: string;
  readonly x2: string;
  readonly y2: string;
} {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad) * 50;
  const dy = Math.sin(rad) * 50;
  return {
    x1: `${Math.round((50 - dx) * 100) / 100}%`,
    y1: `${Math.round((50 - dy) * 100) / 100}%`,
    x2: `${Math.round((50 + dx) * 100) / 100}%`,
    y2: `${Math.round((50 + dy) * 100) / 100}%`,
  };
}

function strokeDashArray(
  dash: PptxStroke["dash"],
  strokeWidth: number,
): readonly number[] | undefined {
  if (!dash || dash === "solid") return undefined;
  const unit = Math.max(1, strokeWidth);
  if (dash === "dot") return [unit, unit * 2];
  return [unit * 4, unit * 2.5];
}

function resolveSlideFontFamily(rawFamily: string | undefined): string | undefined {
  if (!rawFamily) return undefined;
  const lower = rawFamily.toLowerCase();
  if (
    lower.includes("mono") ||
    lower.includes("consolas") ||
    lower.includes("courier") ||
    lower.includes("menlo") ||
    lower.includes("code")
  ) {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- platform font family identifier
    return Platform.OS === "ios" ? "Menlo" : "monospace";
  }
  if (
    lower.includes("serif") ||
    lower.includes("georgia") ||
    lower.includes("times") ||
    lower.includes("cambria") ||
    lower.includes("palatino") ||
    lower.includes("garamond")
  ) {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- platform font family identifier
    return Platform.OS === "ios" ? "Georgia" : "serif";
  }
  return undefined;
}

function renderGradientStops(
  stops: readonly { readonly pos: number; readonly color: string }[],
  gradId: string,
): ReactElement[] {
  const nodes: ReactElement[] = [];
  for (let i = 0; i < stops.length; i += 1) {
    const stop = stops[i]!;
    const split = splitSvgColor(stop.color);
    nodes.push(
      <Stop
        key={`${gradId}-stop-${i}-${stop.pos}`}
        offset={`${Math.round(stop.pos * 1000) / 10}%`}
        stopColor={split.color}
        stopOpacity={split.opacity}
      />,
    );
  }
  return nodes;
}

function actionTargetsElement(
  action: PptxAnimationAction,
  spid: string,
  groupSpids?: readonly string[],
): boolean {
  if (action.targetSpid === spid) return true;
  return groupSpids !== undefined && groupSpids.includes(action.targetSpid);
}

interface ElementAnimationState {
  readonly isAnimated: boolean;
  readonly visible: boolean;
  readonly activeAction: PptxAnimationAction | null;
  readonly emphasisAction: PptxAnimationAction | null;
  readonly mediaCommand: "playMedia" | "pauseMedia" | null;
  readonly paragraphVisible: ReadonlyMap<number, boolean> | null;
}

function evaluateElementAnimationState(input: {
  readonly slide: PptxSceneSlide;
  readonly element: PptxElement;
  readonly visibleStepCount: number;
  readonly lastTriggeredStep: PptxTriggeredStep | null;
  readonly interactive: boolean;
}): ElementAnimationState {
  const { slide, element, visibleStepCount, lastTriggeredStep, interactive } = input;
  const spid = element.spid;
  const groupSpids = element.groupSpids;

  let hasWholeElementAction = false;
  let hasParagraphAction = false;
  let hasAnyAction = false;
  let firstWholeActionClass: PptxAnimationAction["class"] | null = null;
  const firstParagraphClass = new Map<number, PptxAnimationAction["class"]>();

  for (const step of slide.animationSteps) {
    for (const action of step.actions) {
      if (!actionTargetsElement(action, spid, groupSpids)) continue;
      hasAnyAction = true;
      if (action.paragraphRange) {
        hasParagraphAction = true;
        for (let p = action.paragraphRange.start; p <= action.paragraphRange.end; p += 1) {
          if (!firstParagraphClass.has(p)) {
            firstParagraphClass.set(p, action.class);
          }
        }
      } else {
        hasWholeElementAction = true;
        if (firstWholeActionClass === null) {
          firstWholeActionClass = action.class;
        }
      }
    }
  }

  const inInitialHidden =
    slide.initialHiddenSpids.includes(spid) ||
    (groupSpids?.some((groupId) => slide.initialHiddenSpids.includes(groupId)) ?? false);

  if (!interactive) {
    return {
      isAnimated: false,
      visible: true,
      activeAction: null,
      emphasisAction: null,
      mediaCommand: null,
      paragraphVisible: null,
    };
  }

  if (!hasAnyAction && !inInitialHidden) {
    return {
      isAnimated: false,
      visible: true,
      activeAction: null,
      emphasisAction: null,
      mediaCommand: null,
      paragraphVisible: null,
    };
  }

  // Paragraph-only animation targets keep the container visible and reveal individual paragraphs.
  const initiallyHiddenWhole = hasWholeElementAction
    ? firstWholeActionClass === "entrance"
    : !hasParagraphAction && inInitialHidden;

  let visible = !initiallyHiddenWhole;
  let activeAction: PptxAnimationAction | null = null;
  let emphasisAction: PptxAnimationAction | null = null;
  let mediaCommand: "playMedia" | "pauseMedia" | null = null;

  const paragraphVisible = hasParagraphAction ? new Map<number, boolean>() : null;
  if (paragraphVisible) {
    for (const [pIdx, firstClass] of firstParagraphClass) {
      paragraphVisible.set(pIdx, firstClass !== "entrance");
    }
  }

  const triggeredStepIndex = lastTriggeredStep?.stepIndex ?? -1;

  for (const step of slide.animationSteps) {
    if (step.index >= visibleStepCount) break;
    const isLatestStep = step.index === triggeredStepIndex;
    for (const action of step.actions) {
      if (!actionTargetsElement(action, spid, groupSpids)) continue;

      if (action.class === "media") {
        if (isLatestStep && (action.effect === "playMedia" || action.effect === "pauseMedia")) {
          mediaCommand = action.effect;
        }
        continue;
      }

      if (action.paragraphRange && paragraphVisible) {
        if (action.class === "entrance") {
          for (let p = action.paragraphRange.start; p <= action.paragraphRange.end; p += 1) {
            paragraphVisible.set(p, true);
          }
        } else if (action.class === "exit") {
          for (let p = action.paragraphRange.start; p <= action.paragraphRange.end; p += 1) {
            paragraphVisible.set(p, false);
          }
        }
        continue;
      }

      if (action.class === "entrance") {
        visible = true;
        if (isLatestStep) activeAction = action;
      } else if (action.class === "exit") {
        visible = false;
        if (isLatestStep) activeAction = action;
      } else if (action.class === "emphasis" && isLatestStep) {
        emphasisAction = action;
      }
    }
  }

  return {
    isAnimated: hasWholeElementAction || initiallyHiddenWhole,
    visible,
    activeAction,
    emphasisAction,
    mediaCommand,
    paragraphVisible,
  };
}

export function isPptxElementVisibleAtStep(
  slide: PptxSceneSlide,
  element: PptxElement,
  visibleStepCount: number,
): boolean {
  return evaluateElementAnimationState({
    slide,
    element,
    visibleStepCount,
    lastTriggeredStep: null,
    interactive: true,
  }).visible;
}

function CroppedSlideImage(props: {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  readonly crop?: PptxCropRect;
  readonly alpha?: number;
  readonly contentFit?: "fill" | "cover" | "contain";
  readonly alt?: string;
}) {
  const { uri, width, height, crop, alpha, contentFit = "fill", alt } = props;
  const opacityStyle = alpha !== undefined && alpha < 0.999 ? { opacity: alpha } : undefined;

  if (!crop) {
    return (
      <Image
        source={{ uri }}
        contentFit={contentFit}
        cachePolicy="memory-disk"
        transition={0}
        accessibilityLabel={alt}
        style={[{ width, height }, opacityStyle]}
      />
    );
  }

  const visW = Math.max(0.05, 1 - crop.l - crop.r);
  const visH = Math.max(0.05, 1 - crop.t - crop.b);
  const imgW = width / visW;
  const imgH = height / visH;
  const left = -(crop.l * imgW);
  const top = -(crop.t * imgH);

  return (
    <View style={[{ width, height, overflow: "hidden" }, opacityStyle]}>
      <Image
        source={{ uri }}
        contentFit="fill"
        cachePolicy="memory-disk"
        transition={0}
        accessibilityLabel={alt}
        style={{
          position: "absolute",
          left,
          top,
          width: imgW,
          height: imgH,
        }}
      />
    </View>
  );
}

function SlideBackgroundLayer(props: {
  readonly fill: PptxFill;
  readonly width: number;
  readonly height: number;
  readonly idPrefix: string;
}) {
  const { fill, width, height, idPrefix } = props;
  if (fill.kind === "none") {
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: DEFAULT_SLIDE_BG }]}
      />
    );
  }
  if (fill.kind === "solid") {
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: fill.color }]}
      />
    );
  }
  if (fill.kind === "image") {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <CroppedSlideImage
          uri={fill.uri}
          width={width}
          height={height}
          crop={fill.crop}
          alpha={fill.alpha}
          contentFit="cover"
        />
      </View>
    );
  }

  const svgW = Math.min(MAX_SVG_DIMENSION, Math.max(1, Math.ceil(width)));
  const svgH = Math.min(MAX_SVG_DIMENSION, Math.max(1, Math.ceil(height)));
  const gradId = `${idPrefix}-bg`;
  const vec = gradientVectorForAngle(fill.angleDeg);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width={svgW} height={svgH} viewBox="0 0 100 100" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradId} x1={vec.x1} y1={vec.y1} x2={vec.x2} y2={vec.y2}>
            {renderGradientStops(fill.stops, gradId)}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill={`url(#${gradId})`} />
      </Svg>
    </View>
  );
}

function buildTextDecorationLine(
  underline?: boolean,
  strike?: boolean,
): TextStyle["textDecorationLine"] {
  if (underline && strike) return "underline line-through";
  if (underline) return "underline";
  if (strike) return "line-through";
  return "none";
}

function SlideParagraphView(props: {
  readonly paragraph: PptxRichParagraph;
  readonly fontScale: number;
  readonly scale: number;
  readonly visible: boolean;
}) {
  const { paragraph, fontScale, scale, visible } = props;

  let maxRunPx = 6;
  for (const run of paragraph.runs) {
    const px = Math.max(4, run.fontSizePt * PT_TO_PX * scale * fontScale);
    if (px > maxRunPx) maxRunPx = px;
  }

  const lineHeight = Math.max(maxRunPx * 1.05, maxRunPx * (paragraph.lineSpacing ?? 1.18));
  const marginTop = paragraph.spaceBeforePt ? paragraph.spaceBeforePt * PT_TO_PX * scale : 0;
  const marginBottom = paragraph.spaceAfterPt ? paragraph.spaceAfterPt * PT_TO_PX * scale : 0;
  const levelIndent = paragraph.level > 0 ? paragraph.level * 18 * scale : 0;

  const firstRun = paragraph.runs[0];
  const bulletColor = firstRun?.color ?? "#111111";
  const bulletSize = Math.max(4, (firstRun?.fontSizePt ?? 16) * PT_TO_PX * scale * fontScale);
  const hasBullet = typeof paragraph.bullet === "string" && paragraph.bullet.length > 0;
  const useHangingBullet = hasBullet && paragraph.align === "left";

  const runNodes: ReactNode[] = [];
  for (let i = 0; i < paragraph.runs.length; i += 1) {
    const run = paragraph.runs[i]!;
    if (run.isLineBreak) {
      runNodes.push(
        <RNText key={`br-${i}`} allowFontScaling={false}>
          {"\n"}
        </RNText>,
      );
      continue;
    }
    const fontSize = Math.max(4, run.fontSizePt * PT_TO_PX * scale * fontScale);
    const fontFamily = resolveSlideFontFamily(run.fontFamily);
    runNodes.push(
      <RNText
        key={`run-${i}-${run.fontSizePt}`}
        allowFontScaling={false}
        style={{
          fontSize,
          lineHeight: Math.max(lineHeight, fontSize * 1.1),
          fontWeight: run.bold ? "700" : "400",
          fontStyle: run.italic ? "italic" : "normal",
          textDecorationLine: buildTextDecorationLine(run.underline, run.strike),
          color: run.color ?? "#111111",
          ...(fontFamily ? { fontFamily } : undefined),
        }}
      >
        {run.text}
      </RNText>,
    );
  }

  const runsElement = (
    <RNText
      allowFontScaling={false}
      style={{
        textAlign: paragraph.align,
        lineHeight,
        flexShrink: 1,
        ...(useHangingBullet ? { flex: 1 } : undefined),
      }}
    >
      {hasBullet && !useHangingBullet ? (
        <RNText
          allowFontScaling={false}
          style={{ fontSize: bulletSize, color: bulletColor, lineHeight }}
        >
          {`${paragraph.bullet} `}
        </RNText>
      ) : null}
      {runNodes}
    </RNText>
  );

  if (useHangingBullet) {
    return (
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          paddingLeft: levelIndent,
          marginTop,
          marginBottom,
          opacity: visible ? 1 : 0,
        }}
      >
        <RNText
          allowFontScaling={false}
          style={{
            fontSize: bulletSize,
            lineHeight,
            color: bulletColor,
            marginRight: Math.max(2, bulletSize * 0.35),
          }}
        >
          {paragraph.bullet}
        </RNText>
        {runsElement}
      </View>
    );
  }

  return (
    <View
      style={{
        paddingLeft: levelIndent,
        marginTop,
        marginBottom,
        opacity: visible ? 1 : 0,
      }}
    >
      {runsElement}
    </View>
  );
}

function SlideTextBodyView(props: {
  readonly textBody: PptxTextBody;
  readonly scale: number;
  readonly paragraphVisible: ReadonlyMap<number, boolean> | null;
}) {
  const { textBody, scale, paragraphVisible } = props;
  const justifyContent: ViewStyle["justifyContent"] =
    textBody.anchor === "center"
      ? "center"
      : textBody.anchor === "bottom"
        ? "flex-end"
        : "flex-start";

  const paragraphNodes: ReactNode[] = [];
  for (let i = 0; i < textBody.paragraphs.length; i += 1) {
    const paragraph = textBody.paragraphs[i]!;
    paragraphNodes.push(
      <SlideParagraphView
        key={`p-${i}-${paragraph.level}`}
        paragraph={paragraph}
        fontScale={textBody.fontScale}
        scale={scale}
        visible={paragraphVisible?.get(i) ?? true}
      />,
    );
  }

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          justifyContent,
          paddingLeft: textBody.insets.l * scale,
          paddingRight: textBody.insets.r * scale,
          paddingTop: textBody.insets.t * scale,
          paddingBottom: textBody.insets.b * scale,
          overflow: "hidden",
        },
      ]}
    >
      {paragraphNodes}
    </View>
  );
}

function buildGeometryTransform(
  flipH?: boolean,
  flipV?: boolean,
): ViewStyle["transform"] | undefined {
  if (!flipH && !flipV) return undefined;
  return [...(flipH ? [{ scaleX: -1 }] : []), ...(flipV ? [{ scaleY: -1 }] : [])];
}

function SlideShapeVisual(props: {
  readonly geometry: PptxGeometry;
  readonly fill: PptxFill;
  readonly stroke?: PptxStroke;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly flipH?: boolean;
  readonly flipV?: boolean;
  readonly gradId: string;
}) {
  const { geometry, fill, stroke, width, height, scale, flipH, flipV, gradId } = props;
  const strokePx = stroke ? Math.max(0.5, stroke.width * scale) : 0;
  const flipTransform = buildGeometryTransform(flipH, flipV);

  const isSimpleRect = geometry.kind === "rect";
  const isSimpleRoundRect = geometry.kind === "roundRect";
  const isCircleEllipse = geometry.kind === "ellipse" && Math.abs(width - height) <= 2;
  const isSimpleStroke = !stroke || !stroke.dash || stroke.dash === "solid";

  if (
    (isSimpleRect || isSimpleRoundRect || isCircleEllipse) &&
    fill.kind !== "gradient" &&
    isSimpleStroke
  ) {
    const borderRadius = isCircleEllipse
      ? Math.max(width, height) / 2
      : isSimpleRoundRect
        ? Math.min(width, height) * geometry.cornerRadiusRatio
        : 0;
    return (
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius,
            backgroundColor: fill.kind === "solid" ? fill.color : "transparent",
            borderWidth: stroke ? strokePx : 0,
            borderColor: stroke?.color,
            overflow: fill.kind === "image" ? "hidden" : "visible",
            ...(flipTransform ? { transform: flipTransform } : undefined),
          },
        ]}
      >
        {fill.kind === "image" ? (
          <CroppedSlideImage
            uri={fill.uri}
            width={width}
            height={height}
            crop={fill.crop}
            alpha={fill.alpha}
            contentFit="cover"
          />
        ) : null}
      </View>
    );
  }

  const svgW = Math.min(MAX_SVG_DIMENSION, Math.max(1, Math.ceil(width)));
  const svgH = Math.min(MAX_SVG_DIMENSION, Math.max(1, Math.ceil(height)));

  const strokeSplit = stroke ? splitSvgColor(stroke.color) : null;
  const solidSplit = fill.kind === "solid" ? splitSvgColor(fill.color) : null;
  const svgFill =
    fill.kind === "solid"
      ? solidSplit!.color
      : fill.kind === "gradient"
        ? `url(#${gradId})`
        : "none";
  const svgFillOpacity = fill.kind === "solid" ? solidSplit!.opacity : 1;

  const gradientDefs =
    fill.kind === "gradient" ? (
      <Defs>
        <LinearGradient id={gradId} {...gradientVectorForAngle(fill.angleDeg)}>
          {renderGradientStops(fill.stops, gradId)}
        </LinearGradient>
      </Defs>
    ) : null;

  if (geometry.kind === "line") {
    const pad = Math.max(2, strokePx * 1.5);
    const boxW = Math.min(MAX_SVG_DIMENSION, Math.max(pad * 2, Math.ceil(width + pad * 2)));
    const boxH = Math.min(MAX_SVG_DIMENSION, Math.max(pad * 2, Math.ceil(height + pad * 2)));
    const x1 = pad + geometry.x1 * width;
    const y1 = pad + geometry.y1 * height;
    const x2 = pad + geometry.x2 * width;
    const y2 = pad + geometry.y2 * height;
    const dash = strokeDashArray(stroke?.dash, strokePx);

    return (
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: -pad,
          top: -pad,
          width: boxW,
          height: boxH,
          ...(flipTransform ? { transform: flipTransform } : undefined),
        }}
      >
        <Svg width={boxW} height={boxH} viewBox={`0 0 ${boxW} ${boxH}`}>
          <Line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={strokeSplit?.color ?? "#111111"}
            strokeOpacity={strokeSplit?.opacity ?? 1}
            strokeWidth={Math.max(1, strokePx)}
            strokeDasharray={dash}
            strokeLinecap="round"
          />
        </Svg>
      </View>
    );
  }

  if (geometry.kind === "path") {
    const vbW = Math.max(1, geometry.viewBoxWidth);
    const vbH = Math.max(1, geometry.viewBoxHeight);
    const vbStrokeW = stroke
      ? strokePx * Math.max(vbW / Math.max(1, width), vbH / Math.max(1, height))
      : 0;
    const dash = strokeDashArray(stroke?.dash, vbStrokeW);

    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, flipTransform ? { transform: flipTransform } : undefined]}
      >
        <Svg width={svgW} height={svgH} viewBox={`0 0 ${vbW} ${vbH}`} preserveAspectRatio="none">
          {gradientDefs}
          <Path
            d={geometry.d}
            fill={geometry.closed ? svgFill : "none"}
            fillOpacity={geometry.closed ? svgFillOpacity : 0}
            stroke={strokeSplit ? strokeSplit.color : "none"}
            strokeOpacity={strokeSplit ? strokeSplit.opacity : 0}
            strokeWidth={vbStrokeW}
            strokeDasharray={dash}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      </View>
    );
  }

  const dash = strokeDashArray(stroke?.dash, strokePx);
  const halfStroke = strokePx / 2;

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, flipTransform ? { transform: flipTransform } : undefined]}
    >
      {fill.kind === "image" ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius:
                geometry.kind === "roundRect"
                  ? Math.min(width, height) * geometry.cornerRadiusRatio
                  : geometry.kind === "ellipse"
                    ? Math.min(width, height) / 2
                    : 0,
              overflow: "hidden",
            },
          ]}
        >
          <CroppedSlideImage
            uri={fill.uri}
            width={width}
            height={height}
            crop={fill.crop}
            alpha={fill.alpha}
            contentFit="cover"
          />
        </View>
      ) : null}
      <Svg width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`} preserveAspectRatio="none">
        {gradientDefs}
        {geometry.kind === "ellipse" ? (
          <Ellipse
            cx={svgW / 2}
            cy={svgH / 2}
            rx={Math.max(0.5, svgW / 2 - halfStroke)}
            ry={Math.max(0.5, svgH / 2 - halfStroke)}
            fill={fill.kind === "image" ? "none" : svgFill}
            fillOpacity={fill.kind === "image" ? 0 : svgFillOpacity}
            stroke={strokeSplit ? strokeSplit.color : "none"}
            strokeOpacity={strokeSplit ? strokeSplit.opacity : 0}
            strokeWidth={strokePx}
            strokeDasharray={dash}
          />
        ) : (
          <Rect
            x={halfStroke}
            y={halfStroke}
            width={Math.max(0.5, svgW - strokePx)}
            height={Math.max(0.5, svgH - strokePx)}
            rx={
              geometry.kind === "roundRect" ? Math.min(svgW, svgH) * geometry.cornerRadiusRatio : 0
            }
            ry={
              geometry.kind === "roundRect" ? Math.min(svgW, svgH) * geometry.cornerRadiusRatio : 0
            }
            fill={fill.kind === "image" ? "none" : svgFill}
            fillOpacity={fill.kind === "image" ? 0 : svgFillOpacity}
            stroke={strokeSplit ? strokeSplit.color : "none"}
            strokeOpacity={strokeSplit ? strokeSplit.opacity : 0}
            strokeWidth={strokePx}
            strokeDasharray={dash}
          />
        )}
      </Svg>
    </View>
  );
}

function SlidePictureElementView(props: {
  readonly element: PptxPictureElement;
  readonly width: number;
  readonly height: number;
}) {
  const { element, width, height } = props;
  const flipTransform = buildGeometryTransform(element.flipH, element.flipV);
  const borderRadius =
    element.geometry?.kind === "roundRect"
      ? Math.min(width, height) * element.geometry.cornerRadiusRatio
      : element.geometry?.kind === "ellipse"
        ? Math.min(width, height) / 2
        : 0;

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius,
          overflow: "hidden",
          ...(flipTransform ? { transform: flipTransform } : undefined),
        },
      ]}
    >
      <CroppedSlideImage
        uri={element.uri}
        width={width}
        height={height}
        crop={element.crop}
        contentFit="fill"
        alt={element.alt}
      />
    </View>
  );
}

function SlideTableCellFill(props: {
  readonly fill: PptxFill;
  readonly width: number;
  readonly height: number;
  readonly gradId: string;
}) {
  const { fill, width, height, gradId } = props;
  if (fill.kind === "none") return null;
  if (fill.kind === "solid") {
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: fill.color }]}
      />
    );
  }
  if (fill.kind === "image") {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <CroppedSlideImage
          uri={fill.uri}
          width={width}
          height={height}
          crop={fill.crop}
          alpha={fill.alpha}
          contentFit="cover"
        />
      </View>
    );
  }
  const svgW = Math.min(MAX_SVG_DIMENSION, Math.max(1, Math.ceil(width)));
  const svgH = Math.min(MAX_SVG_DIMENSION, Math.max(1, Math.ceil(height)));
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width={svgW} height={svgH} viewBox="0 0 100 100" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradId} {...gradientVectorForAngle(fill.angleDeg)}>
            {renderGradientStops(fill.stops, gradId)}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill={`url(#${gradId})`} />
      </Svg>
    </View>
  );
}

function SlideTableElementView(props: {
  readonly element: PptxTableElement;
  readonly scale: number;
  readonly idPrefix: string;
}) {
  const { element, scale, idPrefix } = props;
  const colCount = Math.max(
    element.columnWidths.length,
    ...element.rows.map((row) => row.cells.length),
  );
  if (colCount <= 0 || element.rows.length === 0) return null;

  const rawColWidths =
    element.columnWidths.length >= colCount
      ? element.columnWidths.slice(0, colCount)
      : Array.from({ length: colCount }, () =>
          element.rect.width > 0 ? element.rect.width / colCount : 80,
        );
  const rawColSum = rawColWidths.reduce((sum, w) => sum + w, 0);
  const colScaleX = rawColSum > 0 && element.rect.width > 0 ? element.rect.width / rawColSum : 1;
  const colWidths = rawColWidths.map((w) => w * colScaleX);
  const colOffsets: number[] = [];
  let runningX = 0;
  for (const w of colWidths) {
    colOffsets.push(runningX);
    runningX += w;
  }

  const rawRowHeights = element.rows.map((row) => Math.max(8, row.height));
  const rawRowSum = rawRowHeights.reduce((sum, h) => sum + h, 0);
  const rowScaleY =
    rawRowSum > 0 && element.rect.height > 0 && rawRowSum > element.rect.height
      ? element.rect.height / rawRowSum
      : 1;
  const rowHeights = rawRowHeights.map((h) => h * rowScaleY);
  const rowOffsets: number[] = [];
  let runningY = 0;
  for (const h of rowHeights) {
    rowOffsets.push(runningY);
    runningY += h;
  }

  const renderedCells: ReactNode[] = [];
  for (let r = 0; r < element.rows.length; r += 1) {
    const row = element.rows[r]!;
    for (let c = 0; c < row.cells.length; c += 1) {
      const cell: PptxSceneTableCell = row.cells[c]!;
      if (cell.merged) continue;
      const colSpan = Math.max(1, Math.min(cell.colSpan, colCount - c));
      const rowSpan = Math.max(1, Math.min(cell.rowSpan, element.rows.length - r));

      let spanW = 0;
      for (let dc = 0; dc < colSpan; dc += 1) {
        spanW += colWidths[c + dc] ?? 0;
      }
      let spanH = 0;
      for (let dr = 0; dr < rowSpan; dr += 1) {
        spanH += rowHeights[r + dr] ?? 0;
      }

      const cellLeft = (colOffsets[c] ?? 0) * scale;
      const cellTop = (rowOffsets[r] ?? 0) * scale;
      const cellWidth = Math.max(1, spanW * scale);
      const cellHeight = Math.max(1, spanH * scale);
      const borderWidth = cell.stroke
        ? Math.max(0.5, cell.stroke.width * scale)
        : StyleSheet.hairlineWidth;
      const borderColor = cell.stroke?.color ?? "rgba(15, 23, 42, 0.16)";

      renderedCells.push(
        <View
          key={`${r}-${c}`}
          pointerEvents="none"
          style={{
            position: "absolute",
            left: cellLeft,
            top: cellTop,
            width: cellWidth,
            height: cellHeight,
            borderWidth,
            borderColor,
            overflow: "hidden",
          }}
        >
          {cell.fill ? (
            <SlideTableCellFill
              fill={cell.fill}
              width={cellWidth}
              height={cellHeight}
              gradId={`${idPrefix}-tc-${r}-${c}`}
            />
          ) : null}
          {cell.textBody ? (
            <SlideTextBodyView textBody={cell.textBody} scale={scale} paragraphVisible={null} />
          ) : cell.text ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                { justifyContent: "center", paddingHorizontal: 4 * scale },
              ]}
            >
              <RNText
                allowFontScaling={false}
                style={{ fontSize: Math.max(4, 14 * PT_TO_PX * scale), color: "#111111" }}
              >
                {cell.text}
              </RNText>
            </View>
          ) : null}
        </View>,
      );
    }
  }

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {renderedCells}
    </View>
  );
}

function setPlayerLoop(player: VideoPlayer, loop: boolean): void {
  player.loop = loop;
}

function setPlayerCurrentTime(player: VideoPlayer, seconds: number): void {
  try {
    player.currentTime = seconds;
  } catch {}
}

function PptxInlineVideoPlayer(props: {
  readonly uri: string;
  readonly loop: boolean;
  readonly pauseSignal: number;
  readonly playSignal: number;
  readonly onMediaInteract?: () => void;
  readonly onOpenExternal?: () => void;
}) {
  const gt = useGT();
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [ended, setEnded] = useState(false);
  const player = useVideoPlayer(null, (instance) => {
    instance.staysActiveInBackground = false;
    instance.preservesPitch = true;
    instance.loop = props.loop;
  });
  const playback = useMemo(() => createAudioPlaybackSession(player, true), [player]);
  const { status } = useEvent(player, "statusChange", { status: player.status });
  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads extracted slide video into native expo-video player and starts playback cleanly
  useEffect(() => {
    let active = true;
    // oxlint-disable-next-line react/set-state-in-effect -- publishes loading state before async native media replacement
    setLoadState("loading");
    setEnded(false);
    setPlayerLoop(player, props.loop);
    void player
      .replaceAsync({ uri: props.uri, contentType: "progressive" })
      .then(async () => {
        if (!active) return;
        setLoadState("ready");
        await playback.play();
      })
      .catch(() => {
        if (active) setLoadState("error");
      });
    return () => {
      active = false;
      playback.pause();
    };
  }, [player, playback, props.uri, props.loop]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to native player and AppState events to keep audio session lifecycle clean
  useEffect(() => {
    const playingSub = player.addListener("playingChange", ({ isPlaying: nextPlaying }) => {
      if (nextPlaying) setEnded(false);
      playback.playingChanged(nextPlaying);
    });
    const endSub = player.addListener("playToEnd", () => {
      if (!props.loop) {
        setEnded(true);
        playback.pause();
      }
    });
    const appSub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") playback.pause();
    });
    return () => {
      playingSub.remove();
      endSub.remove();
      appSub.remove();
      playback.pause();
    };
  }, [player, playback, props.loop]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- responds to slide pauseMedia animation commands
  useEffect(() => {
    if (props.pauseSignal > 0) {
      playback.pause();
    }
  }, [playback, props.pauseSignal]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- responds to slide playMedia animation commands
  useEffect(() => {
    if (props.playSignal > 0) {
      void playback.play();
    }
  }, [playback, props.playSignal]);

  const useAndroidLiquidGlass = Platform.OS === "android";
  const isBuffering = loadState === "loading" || status === "loading";
  const hasError = loadState === "error" || status === "error";

  return (
    <View collapsable={false} style={StyleSheet.absoluteFill}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        surfaceType="textureView"
        nativeControls={!useAndroidLiquidGlass}
        contentFit="contain"
        fullscreenOptions={{ enable: !useAndroidLiquidGlass }}
        allowsPictureInPicture={false}
      />
      {useAndroidLiquidGlass && !hasError ? (
        <LiquidGlassVideoControls
          player={player}
          isPlaying={isPlaying}
          isBuffering={isBuffering}
          ended={ended}
          compact
          onPlayPausePress={() => {
            props.onMediaInteract?.();
            if (isPlaying || playback.requested) {
              playback.pause();
            } else {
              setEnded(false);
              void playback.play();
            }
          }}
          onReplayPress={() => {
            props.onMediaInteract?.();
            setEnded(false);
            void playback.play(async () => {
              setPlayerCurrentTime(player, 0);
            });
          }}
          onSeek={() => {
            setEnded(false);
          }}
          onInteract={props.onMediaInteract}
        />
      ) : null}
      {isBuffering ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.35)" },
          ]}
        >
          <AppActivityIndicator color="#ffffff" accessibilityLabel={gt`Loading video`} />
        </View>
      ) : null}
      {hasError ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "rgba(0,0,0,0.72)",
              padding: 8,
              gap: 6,
            },
          ]}
        >
          <AppText className="text-center text-xs text-white">{gt`Video unavailable`}</AppText>
          {props.onOpenExternal ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Open in another app`}
              onPress={() => {
                props.onMediaInteract?.();
                props.onOpenExternal?.();
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: "rgba(255, 255, 255, 0.18)",
                borderWidth: 1,
                borderColor: "rgba(255, 255, 255, 0.32)",
              }}
            >
              <SymbolView name="arrow.up.right" size={11} tintColor="#ffffff" type="monochrome" />
              <AppText className="text-[11px] font-t3-semibold text-white" numberOfLines={1}>
                {gt`Open in another app`}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function PptxSlideVideoElement(props: {
  readonly element: PptxVideoElement;
  readonly width: number;
  readonly height: number;
  readonly isActiveSlide: boolean;
  readonly interactive: boolean;
  readonly mediaCommand: "playMedia" | "pauseMedia" | null;
  readonly mediaCommandToken: number;
  readonly onRequestMediaUri?: (mediaEntryPath: string) => Promise<PptxMediaUriResult>;
  readonly onMediaInteract?: () => void;
  readonly onOpenExternal?: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { element, width, height, isActiveSlide, interactive } = props;
  const initialUnsupportedExt = getUnsupportedPptxMediaExtension(element.mediaEntryPath);
  const [resolvedUri, setResolvedUri] = useState<string | null>(element.mediaUri ?? null);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState(false);
  const [unsupportedExt, setUnsupportedExt] = useState<string | null>(initialUnsupportedExt);
  const [playingActive, setPlayingActive] = useState(false);
  const [pauseSignal, setPauseSignal] = useState(0);
  const [playSignal, setPlaySignal] = useState(0);
  const inFlightRef = useRef(false);
  const autoPlayedRef = useRef(false);
  const [nativePassThrough] = useState(() => Gesture.Native());
  const effectiveUnsupportedExt = unsupportedExt ?? initialUnsupportedExt;

  const startPlayback = useEffectEvent(async () => {
    if (!interactive || !isActiveSlide || effectiveUnsupportedExt !== null) return;
    if (resolvedUri) {
      setExtractError(false);
      setPlayingActive(true);
      setPlaySignal((v) => v + 1);
      return;
    }
    if (inFlightRef.current || !props.onRequestMediaUri) {
      if (!props.onRequestMediaUri) setExtractError(true);
      return;
    }
    inFlightRef.current = true;
    setExtracting(true);
    setExtractError(false);
    void props
      .onRequestMediaUri(element.mediaEntryPath)
      .then(
        (result) => {
          if (result.ok) {
            setResolvedUri(result.uri);
            setPlayingActive(true);
          } else if (result.reason === "unsupported") {
            setUnsupportedExt(
              result.extension ?? extractMediaExtension(element.mediaEntryPath) ?? "",
            );
          } else {
            setExtractError(true);
          }
        },
        () => {
          setExtractError(true);
        },
      )
      .finally(() => {
        inFlightRef.current = false;
        setExtracting(false);
      });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops playback when leaving slide and handles slide autoPlay
  useEffect(() => {
    if (!isActiveSlide) {
      autoPlayedRef.current = false;
      // oxlint-disable-next-line react/set-state-in-effect -- tears down active native video player when slide becomes inactive
      setPlayingActive(false);
      return;
    }
    if (
      interactive &&
      element.autoPlay &&
      effectiveUnsupportedExt === null &&
      !autoPlayedRef.current
    ) {
      autoPlayedRef.current = true;
      void startPlayback();
    }
  }, [isActiveSlide, interactive, element.autoPlay, effectiveUnsupportedExt]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers embedded video playback or pause from slide animation steps
  useEffect(() => {
    if (
      props.mediaCommandToken <= 0 ||
      !interactive ||
      !isActiveSlide ||
      props.mediaCommand === null
    ) {
      return;
    }
    if (props.mediaCommand === "playMedia") {
      // oxlint-disable-next-line react/set-state-in-effect -- slide animation step initiates async video extraction and playback
      void startPlayback();
    } else if (props.mediaCommand === "pauseMedia") {
      setPauseSignal((v) => v + 1);
    }
  }, [interactive, isActiveSlide, props.mediaCommand, props.mediaCommandToken]);

  const showPlayer =
    interactive &&
    isActiveSlide &&
    playingActive &&
    resolvedUri !== null &&
    effectiveUnsupportedExt === null;
  const playCircleSize = Math.max(28, Math.min(54, Math.min(width, height) * 0.34));
  const playIconSize = Math.max(14, Math.round(playCircleSize * 0.45));
  const showSizeBadge =
    element.sizeBytes !== undefined && element.sizeBytes > 0 && width >= 110 && height >= 70;

  if (!interactive) {
    return (
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: "#111827",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          },
        ]}
      >
        {element.posterUri ? (
          <Image
            source={{ uri: element.posterUri }}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={0}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View
          style={{
            width: Math.max(18, playCircleSize * 0.72),
            height: Math.max(18, playCircleSize * 0.72),
            borderRadius: 999,
            backgroundColor: "rgba(0, 0, 0, 0.56)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <SymbolView
            name="play.fill"
            size={Math.max(9, Math.round(playIconSize * 0.72))}
            tintColor="#ffffff"
            type="monochrome"
          />
        </View>
      </View>
    );
  }

  return (
    <GestureDetector gesture={nativePassThrough}>
      <View
        collapsable={false}
        onStartShouldSetResponder={() => true}
        style={[StyleSheet.absoluteFill, { backgroundColor: "#0f172a", overflow: "hidden" }]}
      >
        {showPlayer ? (
          <PptxInlineVideoPlayer
            uri={resolvedUri}
            loop={Boolean(element.loop)}
            pauseSignal={pauseSignal}
            playSignal={playSignal}
            onMediaInteract={props.onMediaInteract}
            onOpenExternal={props.onOpenExternal}
          />
        ) : effectiveUnsupportedExt !== null ? (
          <View
            testID="pptx-video-unsupported"
            style={[
              StyleSheet.absoluteFill,
              {
                alignItems: "center",
                justifyContent: "center",
                padding: 8,
                gap: 6,
              },
            ]}
          >
            {element.posterUri ? (
              <Image
                source={{ uri: element.posterUri }}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={0}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(15, 23, 42, 0.72)" }]}
            />
            {height >= 72 ? (
              <SymbolView
                name="exclamationmark.triangle"
                size={width < 140 || height < 96 ? 16 : 20}
                tintColor="rgba(255, 255, 255, 0.85)"
                type="monochrome"
              />
            ) : null}
            <AppText className="text-center text-xs font-t3-medium text-white" numberOfLines={2}>
              {gt`Video unavailable`}
              {effectiveUnsupportedExt ? ` (${effectiveUnsupportedExt})` : ""}
            </AppText>
            {props.onOpenExternal ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Open in another app`}
                onPress={() => {
                  props.onMediaInteract?.();
                  props.onOpenExternal?.();
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: "rgba(255, 255, 255, 0.18)",
                  borderWidth: 1,
                  borderColor: "rgba(255, 255, 255, 0.32)",
                }}
              >
                <SymbolView name="arrow.up.right" size={11} tintColor="#ffffff" type="monochrome" />
                <AppText className="text-[11px] font-t3-semibold text-white" numberOfLines={1}>
                  {gt`Open in another app`}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              element.title ? gt`Play ${{ name: element.title }}` : gt`Play slide video`
            }
            onPress={() => {
              props.onMediaInteract?.();
              void startPlayback();
            }}
            style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}
          >
            {element.posterUri ? (
              <Image
                source={{ uri: element.posterUri }}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={0}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <View
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: extracting ? "rgba(0, 0, 0, 0.45)" : "rgba(0, 0, 0, 0.22)" },
              ]}
            />
            {extracting ? (
              <AppActivityIndicator color="#ffffff" accessibilityLabel={gt`Loading video`} />
            ) : (
              <View
                style={{
                  width: playCircleSize,
                  height: playCircleSize,
                  borderRadius: 999,
                  backgroundColor: "rgba(15, 23, 42, 0.72)",
                  borderWidth: 1,
                  borderColor: "rgba(255, 255, 255, 0.34)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <SymbolView
                  name={extractError ? "arrow.clockwise" : "play.fill"}
                  size={playIconSize}
                  tintColor="#ffffff"
                  type="monochrome"
                />
              </View>
            )}
            {showSizeBadge ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  right: 6,
                  bottom: 6,
                  borderRadius: 6,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  backgroundColor: "rgba(0, 0, 0, 0.65)",
                }}
              >
                <RNText
                  allowFontScaling={false}
                  style={{ color: "#ffffff", fontSize: 10, fontWeight: "600" }}
                >
                  {formatAttachmentSize(element.sizeBytes!, messages)}
                </RNText>
              </View>
            ) : null}
          </Pressable>
        )}
      </View>
    </GestureDetector>
  );
}

function PptxInlineAudioPlayer(props: {
  readonly uri: string;
  readonly loop: boolean;
  readonly toggleSignal: number;
  readonly pauseSignal: number;
  readonly playSignal: number;
  readonly onPlayingChange: (playing: boolean) => void;
}) {
  const player = useVideoPlayer(null, (instance) => {
    instance.staysActiveInBackground = false;
    instance.preservesPitch = true;
    instance.loop = props.loop;
  });
  const playback = useMemo(() => createAudioPlaybackSession(player, true), [player]);
  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const onPlayingChange = useEffectEvent((playing: boolean) => {
    props.onPlayingChange(playing);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports audio playing state up to the pill indicator
  useEffect(() => {
    onPlayingChange(isPlaying);
  }, [isPlaying]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads extracted slide audio into native expo-video player and plays
  useEffect(() => {
    let active = true;
    setPlayerLoop(player, props.loop);
    void player
      .replaceAsync({ uri: props.uri, contentType: "progressive" })
      .then(async () => {
        if (!active) return;
        await playback.play();
      })
      .catch(() => {
        if (active) onPlayingChange(false);
      });
    return () => {
      active = false;
      playback.pause();
      onPlayingChange(false);
    };
  }, [player, playback, props.uri, props.loop]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps shared audio session and background AppState in sync
  useEffect(() => {
    const playingSub = player.addListener("playingChange", ({ isPlaying: playing }) => {
      playback.playingChanged(playing);
    });
    const endSub = player.addListener("playToEnd", () => {
      if (!props.loop) playback.pause();
    });
    const appSub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") playback.pause();
    });
    return () => {
      playingSub.remove();
      endSub.remove();
      appSub.remove();
      playback.pause();
    };
  }, [player, playback, props.loop]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- toggles audio play/pause on pill tap
  useEffect(() => {
    if (props.toggleSignal <= 0) return;
    if (player.playing || playback.requested) {
      playback.pause();
    } else {
      void playback.play();
    }
  }, [player, playback, props.toggleSignal]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- responds to slide pauseMedia animation command
  useEffect(() => {
    if (props.pauseSignal > 0) playback.pause();
  }, [playback, props.pauseSignal]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- responds to slide playMedia animation command
  useEffect(() => {
    if (props.playSignal > 0) void playback.play();
  }, [playback, props.playSignal]);

  return null;
}

function PptxSlideAudioElement(props: {
  readonly element: PptxAudioElement;
  readonly isActiveSlide: boolean;
  readonly interactive: boolean;
  readonly mediaCommand: "playMedia" | "pauseMedia" | null;
  readonly mediaCommandToken: number;
  readonly onRequestMediaUri?: (mediaEntryPath: string) => Promise<PptxMediaUriResult>;
  readonly onMediaInteract?: () => void;
}) {
  const gt = useGT();
  const { element, isActiveSlide, interactive } = props;
  const [resolvedUri, setResolvedUri] = useState<string | null>(element.mediaUri ?? null);
  const [extracting, setExtracting] = useState(false);
  const [mountedPlayer, setMountedPlayer] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [toggleSignal, setToggleSignal] = useState(0);
  const [pauseSignal, setPauseSignal] = useState(0);
  const [playSignal, setPlaySignal] = useState(0);
  const inFlightRef = useRef(false);
  const autoPlayedRef = useRef(false);
  const [nativePassThrough] = useState(() => Gesture.Native());

  const ensureAndPlay = useEffectEvent(async (toggleIfMounted: boolean) => {
    if (!interactive || !isActiveSlide) return;
    if (mountedPlayer && resolvedUri) {
      if (toggleIfMounted) setToggleSignal((v) => v + 1);
      else setPlaySignal((v) => v + 1);
      return;
    }
    if (resolvedUri) {
      setMountedPlayer(true);
      return;
    }
    if (inFlightRef.current || !props.onRequestMediaUri) return;
    inFlightRef.current = true;
    setExtracting(true);
    void props
      .onRequestMediaUri(element.mediaEntryPath)
      .then(
        (result) => {
          if (result.ok) {
            setResolvedUri(result.uri);
            setMountedPlayer(true);
          }
        },
        () => undefined,
      )
      .finally(() => {
        inFlightRef.current = false;
        setExtracting(false);
      });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases audio playback on slide change and handles autoPlay
  useEffect(() => {
    if (!isActiveSlide) {
      autoPlayedRef.current = false;
      // oxlint-disable-next-line react/set-state-in-effect -- unmounts audio player when leaving slide
      setMountedPlayer(false);
      setIsPlaying(false);
      return;
    }
    if (interactive && element.autoPlay && !autoPlayedRef.current) {
      autoPlayedRef.current = true;
      void ensureAndPlay(false);
    }
  }, [isActiveSlide, interactive, element.autoPlay]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- responds to slide playMedia/pauseMedia animation steps
  useEffect(() => {
    if (
      props.mediaCommandToken <= 0 ||
      !interactive ||
      !isActiveSlide ||
      props.mediaCommand === null
    ) {
      return;
    }
    if (props.mediaCommand === "playMedia") {
      // oxlint-disable-next-line react/set-state-in-effect -- slide animation step initiates async audio extraction and playback
      void ensureAndPlay(false);
    } else if (props.mediaCommand === "pauseMedia") {
      setPauseSignal((v) => v + 1);
    }
  }, [interactive, isActiveSlide, props.mediaCommand, props.mediaCommandToken]);

  const pillContent = (
    <View
      style={{
        minWidth: 34,
        minHeight: 34,
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 6,
        backgroundColor: isPlaying ? "rgba(37, 99, 235, 0.90)" : "rgba(15, 23, 42, 0.78)",
        borderWidth: 1,
        borderColor: "rgba(255, 255, 255, 0.28)",
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "row",
        gap: 4,
      }}
    >
      {extracting ? (
        <AppActivityIndicator size="small" color="#ffffff" />
      ) : (
        <SymbolView
          name={isPlaying ? "pause.fill" : "speaker.wave.2"}
          size={15}
          tintColor="#ffffff"
          type="monochrome"
        />
      )}
    </View>
  );

  if (!interactive) {
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}
      >
        {pillContent}
      </View>
    );
  }

  return (
    <GestureDetector gesture={nativePassThrough}>
      <View
        collapsable={false}
        onStartShouldSetResponder={() => true}
        style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? gt`Pause slide audio` : gt`Play slide audio`}
          onPress={() => {
            props.onMediaInteract?.();
            void ensureAndPlay(true);
          }}
          hitSlop={6}
        >
          {pillContent}
        </Pressable>
        {isActiveSlide && mountedPlayer && resolvedUri ? (
          <PptxInlineAudioPlayer
            uri={resolvedUri}
            loop={Boolean(element.loop)}
            toggleSignal={toggleSignal}
            pauseSignal={pauseSignal}
            playSignal={playSignal}
            onPlayingChange={setIsPlaying}
          />
        ) : null}
      </View>
    </GestureDetector>
  );
}

function directionOffset(
  direction: PptxAnimationDirection | undefined,
  stageWidth: number,
  stageHeight: number,
  fraction: number,
): { readonly dx: number; readonly dy: number } {
  switch (direction) {
    case "left":
      return { dx: -stageWidth * fraction, dy: 0 };
    case "right":
      return { dx: stageWidth * fraction, dy: 0 };
    case "up":
      return { dx: 0, dy: -stageHeight * fraction };
    case "down":
    default:
      return { dx: 0, dy: stageHeight * fraction };
  }
}

function AnimatedSlideElementWrapper(props: {
  readonly boxStyle: ViewStyle;
  readonly rotationDeg: number;
  readonly pointerEvents: "auto" | "none";
  readonly visible: boolean;
  readonly activeAction: PptxAnimationAction | null;
  readonly emphasisAction: PptxAnimationAction | null;
  readonly triggerToken: number;
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly children: ReactNode;
}) {
  const reducedMotion = Boolean(useReducedMotion());
  const opacity = useSharedValue(props.visible ? 1 : 0);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const scaleX = useSharedValue(1);
  const scaleY = useSharedValue(1);
  const mountedRef = useRef(false);

  const {
    visible,
    activeAction,
    emphasisAction,
    triggerToken,
    stageWidth,
    stageHeight,
    rotationDeg,
  } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread Reanimated entrance, exit, and emphasis builds when step state changes
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      opacity.set(visible ? 1 : 0);
      translateX.set(0);
      translateY.set(0);
      scaleX.set(1);
      scaleY.set(1);
      return;
    }
    if (triggerToken < 0) return;

    cancelAnimation(opacity);
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    cancelAnimation(scaleX);
    cancelAnimation(scaleY);

    const action = emphasisAction ?? activeAction;
    if (reducedMotion || !action || action.effect === "appear") {
      opacity.set(visible ? 1 : 0);
      translateX.set(0);
      translateY.set(0);
      scaleX.set(1);
      scaleY.set(1);
      return;
    }

    const duration = Math.max(120, Math.min(900, action.durationMs || 380));
    const delay = Math.max(0, Math.min(2000, action.delayMs || 0));
    const timingConfig = {
      duration,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.Never,
    };

    if (action.class === "emphasis") {
      opacity.set(visible ? 1 : 0);
      translateX.set(0);
      translateY.set(0);
      const peak = action.effect === "zoom" ? 1.12 : 1.07;
      const half = Math.max(100, Math.round(duration / 2));
      const pulseSeq = withDelay(
        delay,
        withSequence(
          withTiming(peak, {
            duration: half,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
          withTiming(1, {
            duration: half,
            easing: Easing.inOut(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        ),
      );
      scaleX.set(pulseSeq);
      scaleY.set(pulseSeq);
      return;
    }

    if (action.class === "entrance" && visible) {
      opacity.set(0);
      if (action.effect === "flyIn") {
        const offset = directionOffset(action.direction, stageWidth, stageHeight, 0.28);
        translateX.set(offset.dx);
        translateY.set(offset.dy);
        scaleX.set(1);
        scaleY.set(1);
      } else if (action.effect === "floatIn") {
        const offset = directionOffset(action.direction ?? "down", stageWidth, stageHeight, 0.08);
        translateX.set(offset.dx);
        translateY.set(offset.dy);
        scaleX.set(1);
        scaleY.set(1);
      } else if (action.effect === "zoom") {
        translateX.set(0);
        translateY.set(0);
        scaleX.set(0.68);
        scaleY.set(0.68);
      } else if (action.effect === "wipe" || action.effect === "split") {
        translateX.set(0);
        translateY.set(0);
        const horizontal = action.direction === "left" || action.direction === "right";
        scaleX.set(horizontal ? 0.15 : 1);
        scaleY.set(horizontal ? 1 : 0.15);
      } else {
        translateX.set(0);
        translateY.set(0);
        scaleX.set(1);
        scaleY.set(1);
      }

      opacity.set(withDelay(delay, withTiming(1, timingConfig)));
      translateX.set(withDelay(delay, withTiming(0, timingConfig)));
      translateY.set(withDelay(delay, withTiming(0, timingConfig)));
      scaleX.set(withDelay(delay, withTiming(1, timingConfig)));
      scaleY.set(withDelay(delay, withTiming(1, timingConfig)));
      return;
    }

    if (action.class === "exit" && !visible) {
      const targetOffset =
        action.effect === "flyIn"
          ? directionOffset(action.direction, stageWidth, stageHeight, 0.25)
          : action.effect === "floatIn"
            ? directionOffset(action.direction ?? "up", stageWidth, stageHeight, 0.08)
            : { dx: 0, dy: 0 };
      const targetScale = action.effect === "zoom" ? 0.72 : 1;

      opacity.set(withDelay(delay, withTiming(0, timingConfig)));
      translateX.set(withDelay(delay, withTiming(targetOffset.dx, timingConfig)));
      translateY.set(withDelay(delay, withTiming(targetOffset.dy, timingConfig)));
      scaleX.set(withDelay(delay, withTiming(targetScale, timingConfig)));
      scaleY.set(withDelay(delay, withTiming(targetScale, timingConfig)));
      return;
    }

    opacity.set(visible ? 1 : 0);
    translateX.set(0);
    translateY.set(0);
    scaleX.set(1);
    scaleY.set(1);
  }, [
    visible,
    activeAction,
    emphasisAction,
    triggerToken,
    reducedMotion,
    stageWidth,
    stageHeight,
    opacity,
    translateX,
    translateY,
    scaleX,
    scaleY,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active element animations on unmount
  useEffect(
    () => () => {
      cancelAnimation(opacity);
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      cancelAnimation(scaleX);
      cancelAnimation(scaleY);
    },
    [opacity, translateX, translateY, scaleX, scaleY],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [
      { translateX: translateX.get() },
      { translateY: translateY.get() },
      { rotate: `${rotationDeg}deg` },
      { scaleX: scaleX.get() },
      { scaleY: scaleY.get() },
    ],
  }));

  return (
    <Animated.View
      pointerEvents={visible ? props.pointerEvents : "none"}
      style={[props.boxStyle, animatedStyle]}
    >
      {props.children}
    </Animated.View>
  );
}

export function PptxSlideStage(props: PptxSlideStageProps) {
  const rawId = useId();
  const idPrefix = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const metrics = computePptxStageMetrics(
    props.deckWidth,
    props.deckHeight,
    props.maxWidth,
    props.maxHeight,
  );
  if (metrics === null) return null;

  const { scale, stageWidth, stageHeight } = metrics;
  const interactive = props.interactive ?? true;
  const isActiveSlide = props.isActiveSlide ?? true;
  const visibleStepCount = props.visibleStepCount ?? 0;
  const lastTriggeredStep = props.lastTriggeredStep ?? null;
  const triggerToken = lastTriggeredStep?.token ?? 0;
  const borderRadius = props.borderRadius ?? 10;
  const isDark = props.isDark ?? false;

  const surfaceShadowStyle: ViewStyle =
    Platform.OS === "ios"
      ? {
          shadowColor: "#000000",
          shadowOpacity: isDark ? 0.36 : 0.14,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
        }
      : {
          elevation: 6,
        };

  return (
    <View
      style={[
        {
          width: stageWidth,
          height: stageHeight,
          borderRadius,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.14)",
          backgroundColor: DEFAULT_SLIDE_BG,
        },
        surfaceShadowStyle,
      ]}
    >
      <View
        collapsable={false}
        style={{
          width: stageWidth,
          height: stageHeight,
          borderRadius,
          overflow: "hidden",
          backgroundColor: DEFAULT_SLIDE_BG,
        }}
      >
        <SlideBackgroundLayer
          fill={props.slide.background}
          width={stageWidth}
          height={stageHeight}
          idPrefix={idPrefix}
        />

        {props.slide.elements.map((element, index) => {
          const left = element.rect.x * scale;
          const top = element.rect.y * scale;
          const width = Math.max(0, element.rect.width * scale);
          const height = Math.max(0, element.rect.height * scale);
          const rotationDeg =
            element.kind === "shape" || element.kind === "picture" || element.kind === "video"
              ? element.rotationDeg
              : 0;
          const isInteractiveMedia =
            interactive && (element.kind === "video" || element.kind === "audio");

          const animState = evaluateElementAnimationState({
            slide: props.slide,
            element,
            visibleStepCount,
            lastTriggeredStep,
            interactive,
          });

          const boxStyle: ViewStyle = {
            position: "absolute",
            left,
            top,
            width,
            height,
          };

          let content: ReactNode = null;
          if (element.kind === "shape") {
            content = (
              <>
                <SlideShapeVisual
                  geometry={element.geometry}
                  fill={element.fill}
                  stroke={element.stroke}
                  width={width}
                  height={height}
                  scale={scale}
                  flipH={element.flipH}
                  flipV={element.flipV}
                  gradId={`${idPrefix}-sh-${index}`}
                />
                {element.textBody ? (
                  <SlideTextBodyView
                    textBody={element.textBody}
                    scale={scale}
                    paragraphVisible={animState.paragraphVisible}
                  />
                ) : null}
              </>
            );
          } else if (element.kind === "picture") {
            content = <SlidePictureElementView element={element} width={width} height={height} />;
          } else if (element.kind === "table") {
            content = (
              <SlideTableElementView
                element={element}
                scale={scale}
                idPrefix={`${idPrefix}-tbl-${index}`}
              />
            );
          } else if (element.kind === "video") {
            content = (
              <PptxSlideVideoElement
                element={element}
                width={width}
                height={height}
                isActiveSlide={isActiveSlide}
                interactive={interactive}
                mediaCommand={animState.mediaCommand}
                mediaCommandToken={triggerToken}
                onRequestMediaUri={props.onRequestMediaUri}
                onMediaInteract={props.onMediaInteract}
                onOpenExternal={props.onOpenExternal}
              />
            );
          } else if (element.kind === "audio") {
            content = (
              <PptxSlideAudioElement
                element={element}
                isActiveSlide={isActiveSlide}
                interactive={interactive}
                mediaCommand={animState.mediaCommand}
                mediaCommandToken={triggerToken}
                onRequestMediaUri={props.onRequestMediaUri}
                onMediaInteract={props.onMediaInteract}
              />
            );
          }

          const elementKey = `${props.slide.slideNumber}-${element.kind}-${element.spid}-${index}`;

          if (animState.isAnimated) {
            return (
              <AnimatedSlideElementWrapper
                key={elementKey}
                boxStyle={boxStyle}
                rotationDeg={rotationDeg}
                pointerEvents={isInteractiveMedia ? "auto" : "none"}
                visible={animState.visible}
                activeAction={animState.activeAction}
                emphasisAction={animState.emphasisAction}
                triggerToken={triggerToken}
                stageWidth={stageWidth}
                stageHeight={stageHeight}
              >
                {content}
              </AnimatedSlideElementWrapper>
            );
          }

          return (
            <View
              key={elementKey}
              pointerEvents={isInteractiveMedia ? "auto" : "none"}
              style={[
                boxStyle,
                rotationDeg !== 0 ? { transform: [{ rotate: `${rotationDeg}deg` }] } : undefined,
              ]}
            >
              {content}
            </View>
          );
        })}
      </View>
    </View>
  );
}
