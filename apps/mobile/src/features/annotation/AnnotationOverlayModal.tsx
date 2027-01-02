import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import {
  Image,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type GestureResponderEvent,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Ellipse, G, Line, Path, Polygon, Rect } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  assertFailClosedRedaction,
  buildLocalPreviewContextPrompt,
  classifyPenStroke,
  isFailClosedRedactionError,
  summarizeAnnotationShapes,
  type AnnotationShape,
  type AnnotationTool,
  type Point2D,
  type PreviewViewportPreset,
} from "./annotationShapes";

const PEN_COLORS = ["#F43F5E", "#F59E0B", "#38BDF8", "#34D399"] as const;

function arrowHeadPoints(x1: number, y1: number, x2: number, y2: number, size = 14): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const p1x = x2 - size * Math.cos(angle - Math.PI / 6);
  const p1y = y2 - size * Math.sin(angle - Math.PI / 6);
  const p2x = x2 - size * Math.cos(angle + Math.PI / 6);
  const p2y = y2 - size * Math.sin(angle + Math.PI / 6);
  return `${x2.toFixed(1)},${y2.toFixed(1)} ${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
}

function pointsToSvgPath(points: readonly Point2D[]): string {
  if (points.length === 0) return "";
  return points
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");
}

export interface AnnotationModalContext {
  readonly previewUrl?: string;
  readonly viewport?: PreviewViewportPreset;
  readonly consoleErrors?: ReadonlyArray<string>;
}

/**
 * Single-pen geometric annotation & fail-closed blackout redaction modal.
 * Recognizes circles, arrows, strikethroughs, freehand sketches, and solid blackout redaction boxes,
 * then sends structured annotations (+ optional preview metadata) straight to the active composer.
 */
export function AnnotationOverlayModal(props: {
  readonly visible: boolean;
  readonly imageUri?: string | null;
  readonly title?: string;
  readonly context?: AnnotationModalContext;
  readonly onClose: () => void;
  readonly onSubmitToComposer: (payload: {
    readonly summaryText: string;
    readonly shapes: readonly AnnotationShape[];
    readonly imageUri: string | null;
  }) => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const [tool, setTool] = useState<AnnotationTool>("pen");
  const [color, setColor] = useState<string>(PEN_COLORS[0]);
  const [shapes, setShapes] = useState<readonly AnnotationShape[]>([]);
  const [livePoints, setLivePoints] = useState<readonly Point2D[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const livePointsRef = useRef<Point2D[]>([]);
  const strokeCounterRef = useRef(0);

  const handleResponderGrant = (evt: GestureResponderEvent) => {
    const { locationX, locationY } = evt.nativeEvent;
    const start: Point2D = { x: locationX, y: locationY };
    livePointsRef.current = [start];
    setLivePoints([start]);
    setError(null);
  };

  const handleResponderMove = (evt: GestureResponderEvent) => {
    const { locationX, locationY } = evt.nativeEvent;
    const nextPt: Point2D = { x: locationX, y: locationY };
    const prev = livePointsRef.current.at(-1);
    if (prev && Math.hypot(nextPt.x - prev.x, nextPt.y - prev.y) < 3) return;
    livePointsRef.current = [...livePointsRef.current, nextPt];
    setLivePoints(livePointsRef.current);
  };

  const handleResponderRelease = () => {
    const points = livePointsRef.current;
    livePointsRef.current = [];
    setLivePoints([]);
    strokeCounterRef.current += 1;
    const shape = classifyPenStroke({
      id: `ann-${strokeCounterRef.current}`,
      points,
      tool,
      color,
    });
    if (shape) {
      void Haptics.selectionAsync();
      setShapes((prev) => [...prev, shape]);
    }
  };

  const handleResponderTerminate = () => {
    livePointsRef.current = [];
    setLivePoints([]);
  };

  const handleAttach = () => {
    setBusy(true);
    setError(null);
    const run = async () => {
      const finalUri: string | null = props.imageUri ?? null;
      const hasRedactions = shapes.some((s) => s.kind === "redact");
      if (hasRedactions && props.imageUri) {
        // Fail-closed redaction gate: never forward the raw unredacted original image if
        // pixel-level redaction compositing is unavailable or fails.
        assertFailClosedRedaction({
          shapes,
          originalUri: props.imageUri,
          compositedUri: null,
        });
      }
      const summaryText = props.context?.previewUrl
        ? buildLocalPreviewContextPrompt({
            url: props.context.previewUrl,
            viewport: props.context.viewport ?? "desktop",
            consoleErrors: props.context.consoleErrors,
            shapes,
            note,
          })
        : [
            summarizeAnnotationShapes(shapes)
              ? `[Annotated] ${summarizeAnnotationShapes(shapes)}`
              : "",
            note.trim(),
          ]
            .filter(Boolean)
            .join("\n");
      if (!summaryText.trim()) {
        setError(gt`Draw an annotation or add a note before attaching.`);
        return;
      }
      props.onSubmitToComposer({
        summaryText,
        shapes,
        imageUri: finalUri,
      });
      setShapes([]);
      setNote("");
      props.onClose();
    };
    void run()
      .catch((caught: unknown) => {
        if (isFailClosedRedactionError(caught)) {
          setError(
            gt`Fail-closed redaction blocked sending: blackout boxes cannot be verified on this raw image. Remove the image or crop sensitive content first.`,
          );
        } else {
          setError(caught instanceof Error ? caught.message : gt`Could not attach annotation.`);
        }
      })
      .finally(() => setBusy(false));
  };

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={props.onClose}
    >
      <SafeAreaView className="flex-1" style={{ backgroundColor: isDark ? "#0A0D16" : "#F4F6FA" }}>
        <View className="flex-row items-center justify-between gap-2 px-4 py-2.5">
          <Pressable
            accessibilityRole="button"
            onPress={props.onClose}
            className="rounded-full bg-subtle-strong px-3 py-1.5 active:opacity-75"
          >
            <Text className="text-xs font-t3-medium text-foreground">{gt`Cancel`}</Text>
          </Pressable>
          <Text
            className="min-w-0 flex-1 text-center font-t3-semibold text-sm text-foreground"
            numberOfLines={1}
          >
            {props.title ?? gt`Snap & Annotate`}
          </Text>
          <Button
            tone="primary"
            size="compact"
            label={gt`To Composer`}
            loading={busy}
            onPress={handleAttach}
          />
        </View>

        <View className="flex-row flex-wrap items-center justify-between gap-2 px-4 pb-2">
          <View className="flex-row items-center gap-1.5">
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setTool("pen");
                void Haptics.selectionAsync();
              }}
              className="flex-row items-center gap-1.5 rounded-full px-3 py-1.5"
              style={{
                backgroundColor:
                  tool === "pen"
                    ? "rgba(99, 102, 241, 0.24)"
                    : isDark
                      ? "rgba(255,255,255,0.08)"
                      : "rgba(15,23,42,0.06)",
              }}
            >
              <SymbolView name="pencil" size={13} tintColorClassName="accent-foreground" />
              <Text className="text-xs font-t3-medium text-foreground">{gt`Smart Pen`}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setTool("redact");
                void Haptics.selectionAsync();
              }}
              className="flex-row items-center gap-1.5 rounded-full px-3 py-1.5"
              style={{
                backgroundColor:
                  tool === "redact"
                    ? "rgba(244, 63, 94, 0.24)"
                    : isDark
                      ? "rgba(255,255,255,0.08)"
                      : "rgba(15,23,42,0.06)",
              }}
            >
              <SymbolView name="eye.slash" size={13} tintColorClassName="accent-foreground" />
              <Text className="text-xs font-t3-medium text-foreground">{gt`Blackout`}</Text>
            </Pressable>
          </View>

          <View className="flex-row items-center gap-2">
            {PEN_COLORS.map((swatch) => (
              <Pressable
                key={swatch}
                accessibilityRole="button"
                accessibilityLabel={swatch}
                onPress={() => {
                  setColor(swatch);
                  void Haptics.selectionAsync();
                }}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 999,
                  backgroundColor: swatch,
                  borderWidth: color === swatch ? 2.5 : 1,
                  borderColor: color === swatch ? "#FFFFFF" : "rgba(255,255,255,0.25)",
                }}
              />
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Undo`}
              disabled={shapes.length === 0}
              onPress={() => setShapes((prev) => prev.slice(0, -1))}
              className="rounded-full bg-subtle-strong px-2.5 py-1"
              style={{ opacity: shapes.length === 0 ? 0.4 : 1 }}
            >
              <Text className="text-xs text-foreground">{gt`Undo`}</Text>
            </Pressable>
          </View>
        </View>

        <View
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={handleResponderGrant}
          onResponderMove={handleResponderMove}
          onResponderRelease={handleResponderRelease}
          onResponderTerminate={handleResponderTerminate}
          className="mx-4 flex-1 overflow-hidden rounded-3xl border border-border"
          style={{ backgroundColor: isDark ? "#111626" : "#FFFFFF" }}
        >
          {props.imageUri ? (
            <Image
              source={{ uri: props.imageUri }}
              resizeMode="contain"
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <View className="flex-1 items-center justify-center px-6">
              <Text className="text-center text-xs text-foreground-muted">
                {props.context?.previewUrl
                  ? gt`Sketch callouts for ${{ url: props.context.previewUrl }}. Circles, arrows, and strikethroughs snap automatically.`
                  : gt`Draw a loop for a circle, drag straight for an arrow, zigzag to strike through, or switch to Blackout to redact.`}
              </Text>
            </View>
          )}
          <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
            {shapes.map((shape) => {
              if (shape.kind === "redact") {
                return (
                  <Rect
                    key={shape.id}
                    x={shape.x}
                    y={shape.y}
                    width={shape.width}
                    height={shape.height}
                    rx={4}
                    fill="#000000"
                  />
                );
              }
              if (shape.kind === "circle") {
                return (
                  <Ellipse
                    key={shape.id}
                    cx={shape.cx}
                    cy={shape.cy}
                    rx={shape.rx}
                    ry={shape.ry}
                    fill="none"
                    stroke={shape.color}
                    strokeWidth={shape.strokeWidth}
                  />
                );
              }
              if (shape.kind === "arrow") {
                return (
                  <G key={shape.id}>
                    <Line
                      x1={shape.x1}
                      y1={shape.y1}
                      x2={shape.x2}
                      y2={shape.y2}
                      stroke={shape.color}
                      strokeWidth={shape.strokeWidth}
                      strokeLinecap="round"
                    />
                    <Polygon
                      points={arrowHeadPoints(shape.x1, shape.y1, shape.x2, shape.y2)}
                      fill={shape.color}
                    />
                  </G>
                );
              }
              if (shape.kind === "strikethrough") {
                return (
                  <Line
                    key={shape.id}
                    x1={shape.x1}
                    y1={shape.y1}
                    x2={shape.x2}
                    y2={shape.y2}
                    stroke={shape.color}
                    strokeWidth={shape.strokeWidth + 1}
                    strokeLinecap="round"
                  />
                );
              }
              return (
                <Path
                  key={shape.id}
                  d={pointsToSvgPath(shape.points)}
                  fill="none"
                  stroke={shape.color}
                  strokeWidth={shape.strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}
            {livePoints.length >= 2 ? (
              <Path
                d={pointsToSvgPath(livePoints)}
                fill="none"
                stroke={tool === "redact" ? "#000000" : color}
                strokeWidth={tool === "redact" ? 14 : 3.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={tool === "redact" ? 0.72 : 0.9}
              />
            ) : null}
          </Svg>
        </View>

        {error ? (
          <View className="mx-4 mt-2 rounded-2xl bg-danger/15 px-3.5 py-2">
            <Text className="text-xs text-danger">{error}</Text>
          </View>
        ) : null}

        <View className="px-4 py-3">
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="none"
            cornerRadius={18}
            className="px-3.5 py-2"
          >
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={gt`Add a note for the agent (optional)…`}
              placeholderTextColor={isDark ? "rgba(255,255,255,0.4)" : "rgba(15,23,42,0.4)"}
              className="text-sm text-foreground"
            />
          </GlassSurface>
        </View>
      </SafeAreaView>
    </Modal>
  );
}
