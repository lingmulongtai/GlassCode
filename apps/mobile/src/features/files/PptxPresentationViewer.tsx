import { LegendList } from "@legendapp/list/react-native";
import { isZipError } from "@t3tools/client-runtime/zip/error";
import { Directory, File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "../../components/ui/GlassSurface";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import {
  useContentBottomInset,
  useContentTopInset,
  useUnadjustedBottomInset,
} from "../../components/ui/useBarInset";
import type { FileDownloadProgress } from "../../lib/attachmentDownload";
import { cn } from "../../lib/cn";
import {
  buildFilePreviewCacheKey,
  getOrDownloadCachedPreviewFile,
  recordCachedSidecarBytes,
  type CachedPreviewFileLease,
} from "../../lib/filePreviewCache";
import {
  canExtractPptxMediaEntryNatively,
  canExtractPptxNatively,
  extractPptxMediaEntry,
  extractPptxPackage,
} from "../../lib/saveFileToDownloads";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FileDownloadProgressCard } from "./FileDownloadProgressCard";
import { FilePreviewLoading } from "./FilePreviewFeedback";
import {
  parsePptxSceneFromBuffer,
  parsePptxSceneFromExtractedPackage,
  PPTX_SCENE_MAX_BYTES,
  type PptxSceneDeck,
  type PptxSceneSlide,
  type PptxSlideTransition,
} from "./pptxParser";
import {
  computePptxStageMetrics,
  extractMediaExtension,
  getUnsupportedPptxMediaExtension,
  isPptxElementVisibleAtStep,
  PptxSlideStage,
  type PptxMediaUriResult,
  type PptxTriggeredStep,
} from "./PptxSlideStage";

export interface PptxPresentationViewerProps {
  readonly uri: string;
  readonly name: string;
  readonly sizeBytes?: number | null;
  readonly cacheKey?: string;
  readonly fileRevision?: string | null;
  readonly bypassCache?: boolean;
  readonly onOpenExternal?: () => void;
  readonly onSave?: () => void;
  readonly saving?: boolean;
  readonly onShare?: () => void;
  readonly sharing?: boolean;
  readonly onRetry: () => void;
  readonly onCachedFileReady?: (localUri: string | null) => void;
}

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const SCENE_MANIFEST_VERSION = 1;
const SCENE_MANIFEST_FILE_NAME = "scene-manifest-v1.json";
const EXTRACTED_MEDIA_SUBDIR = "media";
const MAX_ZOOM_SCALE = 3.5;
const DOUBLE_TAP_ZOOM_SCALE = 2.2;
const MAX_STEP_DOTS = 7;

const TRANSITION_NONE = 0;
const TRANSITION_FADE = 1;
const TRANSITION_PUSH = 2;
const TRANSITION_WIPE = 3;
const TRANSITION_COVER = 4;
const TRANSITION_PULL = 5;
const TRANSITION_ZOOM = 6;
const TRANSITION_SPLIT = 7;
const TRANSITION_MORPH = 8;

const ANDROID_DOCK_DARK_TINT = "rgba(22, 26, 38, 0.72)";
const ANDROID_DOCK_LIGHT_TINT = "rgba(248, 250, 255, 0.86)";
const ANDROID_DOCK_DARK_FALLBACK = "rgba(18, 22, 34, 0.94)";
const ANDROID_DOCK_LIGHT_FALLBACK = "rgba(255, 255, 255, 0.96)";
const ANDROID_DOCK_DARK_RIM = "rgba(255, 255, 255, 0.20)";
const ANDROID_DOCK_LIGHT_RIM = "rgba(0, 0, 0, 0.10)";

interface PersistedPptxSceneManifest {
  readonly sceneVersion: 1;
  readonly deck: PptxSceneDeck;
}

type PptxErrorCode = "encrypted" | "too-large" | "cancelled" | "render-failed";

type PptxViewerLoadState =
  | { readonly status: "loading" }
  | { readonly status: "downloading"; readonly progress: FileDownloadProgress | null }
  | { readonly status: "parsing" }
  | {
      readonly status: "ready";
      readonly deck: PptxSceneDeck;
      readonly leaseUri: string;
      readonly sidecarDirUri: string;
      readonly cacheKey: string;
    }
  | { readonly status: "error"; readonly code: PptxErrorCode; readonly retryable: boolean };

function createPptxTooLargeError(): Error {
  const error = new Error("Presentation exceeds preview size limit.");
  error.name = "PptxTooLargeError";
  return error;
}

function hashEntryPath(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function sanitizeMediaFileName(entryPath: string): string {
  const rawBase = entryPath.split(/[\\/]/).at(-1) ?? "media.bin";
  const cleaned = rawBase.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-64);
  return `${hashEntryPath(entryPath)}_${cleaned || "media.bin"}`;
}

function measureDirectoryBytes(directory: Directory): number {
  try {
    if (!directory.exists) return 0;
  } catch {
    return 0;
  }
  let total = 0;
  try {
    for (const child of directory.list()) {
      if (child instanceof Directory) {
        total += measureDirectoryBytes(child);
      } else {
        const size = child.size;
        if (typeof size === "number" && Number.isFinite(size) && size > 0) {
          total += size;
        }
      }
    }
  } catch {
    return total;
  }
  return total;
}

function collectSampledLocalImageUris(deck: PptxSceneDeck, limit: number): string[] {
  const seen = new Set<string>();
  const addIfLocal = (uri: string | undefined) => {
    if (!uri || !uri.startsWith("file:") || seen.has(uri)) return;
    seen.add(uri);
  };
  for (const slide of deck.slides) {
    if (seen.size >= limit) break;
    if (slide.background.kind === "image") addIfLocal(slide.background.uri);
    for (const el of slide.elements) {
      if (seen.size >= limit) break;
      if (el.kind === "picture") addIfLocal(el.uri);
      else if (el.kind === "video") addIfLocal(el.posterUri);
      else if (el.kind === "shape" && el.fill.kind === "image") addIfLocal(el.fill.uri);
    }
  }
  return [...seen];
}

function isValidPersistedManifest(raw: unknown): raw is PersistedPptxSceneManifest {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  if (record.sceneVersion !== SCENE_MANIFEST_VERSION) return false;
  const deck = record.deck;
  if (deck === null || typeof deck !== "object" || Array.isArray(deck)) return false;
  const deckObj = deck as Record<string, unknown>;
  return (
    typeof deckObj.width === "number" &&
    Number.isFinite(deckObj.width) &&
    deckObj.width > 0 &&
    typeof deckObj.height === "number" &&
    Number.isFinite(deckObj.height) &&
    deckObj.height > 0 &&
    Array.isArray(deckObj.slides) &&
    deckObj.slides.length > 0
  );
}

async function tryReadCachedSceneManifest(sidecarDirUri: string): Promise<PptxSceneDeck | null> {
  try {
    const sidecarDir = new Directory(sidecarDirUri);
    const manifestFile = new File(sidecarDir, SCENE_MANIFEST_FILE_NAME);
    if (!manifestFile.exists) return null;
    const rawText = await manifestFile.text();
    const parsed: unknown = JSON.parse(rawText);
    if (!isValidPersistedManifest(parsed)) return null;
    for (const imageUri of collectSampledLocalImageUris(parsed.deck, 8)) {
      if (!new File(imageUri).exists) return null;
    }
    return parsed.deck;
  } catch {
    return null;
  }
}

async function tryWriteCachedSceneManifest(
  sidecarDirUri: string,
  deck: PptxSceneDeck,
): Promise<void> {
  try {
    const sidecarDir = new Directory(sidecarDirUri);
    sidecarDir.create({ idempotent: true, intermediates: true });
    const manifestFile = new File(sidecarDir, SCENE_MANIFEST_FILE_NAME);
    const payload: PersistedPptxSceneManifest = {
      sceneVersion: SCENE_MANIFEST_VERSION,
      deck,
    };
    manifestFile.create({ intermediates: true, overwrite: true });
    await manifestFile.write(JSON.stringify(payload));
  } catch {
    // Manifest persistence is an optimization; ignore write errors.
  }
}

async function extractOrReadCachedMediaEntry(input: {
  readonly leaseUri: string;
  readonly sidecarDirUri: string;
  readonly cacheKey: string;
  readonly mediaEntryPath: string;
}): Promise<string | null> {
  try {
    const sidecarDir = new Directory(input.sidecarDirUri);
    const mediaDir = new Directory(sidecarDir, EXTRACTED_MEDIA_SUBDIR);
    mediaDir.create({ idempotent: true, intermediates: true });
    const destFile = new File(mediaDir, sanitizeMediaFileName(input.mediaEntryPath));
    if (destFile.exists && (destFile.size ?? 0) > 0) {
      return destFile.uri;
    }
    if (!canExtractPptxMediaEntryNatively()) {
      return null;
    }
    const extractedUri = await extractPptxMediaEntry(
      input.leaseUri,
      input.mediaEntryPath,
      destFile.uri,
    );
    const totalBytes = measureDirectoryBytes(sidecarDir);
    if (totalBytes > 0) {
      void recordCachedSidecarBytes(input.cacheKey, totalBytes);
    }
    return extractedUri || destFile.uri;
  } catch {
    return null;
  }
}

function clampZoomValues(
  scale: number,
  x: number,
  y: number,
  width: number,
  height: number,
): { readonly scale: number; readonly x: number; readonly y: number } {
  "worklet";
  const clampedScale = Math.min(Math.max(scale, 1), MAX_ZOOM_SCALE);
  const maxX = ((clampedScale - 1) * width) / 2;
  const maxY = ((clampedScale - 1) * height) / 2;
  return {
    scale: clampedScale,
    x: Math.min(Math.max(x, -maxX), maxX),
    y: Math.min(Math.max(y, -maxY), maxY),
  };
}

function resolveTransitionMotion(
  transition: PptxSlideTransition | null,
  navDirection: "forward" | "backward",
): {
  readonly code: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly durationMs: number;
} {
  if (!transition) {
    return {
      code: TRANSITION_PUSH,
      dirX: navDirection === "forward" ? 1 : -1,
      dirY: 0,
      durationMs: 260,
    };
  }
  const durationMs =
    transition.type === "cut" ? 0 : Math.max(180, Math.min(750, transition.durationMs || 360));
  const flip = navDirection === "backward" ? -1 : 1;
  let dirX = flip;
  let dirY = 0;
  if (transition.direction === "left") {
    dirX = 1 * flip;
    dirY = 0;
  } else if (transition.direction === "right") {
    dirX = -1 * flip;
    dirY = 0;
  } else if (transition.direction === "up") {
    dirX = 0;
    dirY = 1 * flip;
  } else if (transition.direction === "down") {
    dirX = 0;
    dirY = -1 * flip;
  } else if (transition.direction === "out") {
    dirX = -1;
    dirY = 0;
  }

  switch (transition.type) {
    case "cut":
      return { code: TRANSITION_NONE, dirX: 0, dirY: 0, durationMs: 0 };
    case "fade":
      return { code: TRANSITION_FADE, dirX: 0, dirY: 0, durationMs };
    case "push":
      return { code: TRANSITION_PUSH, dirX, dirY, durationMs };
    case "wipe":
      return { code: TRANSITION_WIPE, dirX, dirY, durationMs };
    case "cover":
      return { code: TRANSITION_COVER, dirX, dirY, durationMs };
    case "pull":
      return { code: TRANSITION_PULL, dirX, dirY, durationMs };
    case "zoom":
      return {
        code: TRANSITION_ZOOM,
        dirX: transition.direction === "out" ? -1 : 1,
        dirY: 0,
        durationMs,
      };
    case "split":
      return { code: TRANSITION_SPLIT, dirX, dirY, durationMs };
    case "morph":
      return { code: TRANSITION_MORPH, dirX: 0, dirY: 0, durationMs };
    default:
      return { code: TRANSITION_FADE, dirX: 0, dirY: 0, durationMs };
  }
}

function pointHitsInteractiveMedia(input: {
  readonly slide: PptxSceneSlide;
  readonly visibleStepCount: number;
  readonly localX: number;
  readonly localY: number;
  readonly scale: number;
}): boolean {
  const { slide, visibleStepCount, localX, localY, scale } = input;
  for (const el of slide.elements) {
    if (el.kind !== "video" && el.kind !== "audio") continue;
    if (!isPptxElementVisibleAtStep(slide, el, visibleStepCount)) continue;
    const left = el.rect.x * scale;
    const top = el.rect.y * scale;
    const width = el.rect.width * scale;
    const height = el.rect.height * scale;
    const pad = el.kind === "audio" ? 16 : 6;
    if (
      localX >= left - pad &&
      localX <= left + width + pad &&
      localY >= top - pad &&
      localY <= top + height + pad
    ) {
      return true;
    }
  }
  return false;
}

interface SlideGridRow {
  readonly key: string;
  readonly items: readonly { readonly slide: PptxSceneSlide; readonly index: number }[];
}

function buildSlideGridRows(
  slides: readonly PptxSceneSlide[],
  numColumns: number,
): readonly SlideGridRow[] {
  const rows: SlideGridRow[] = [];
  for (let i = 0; i < slides.length; i += numColumns) {
    const items: { readonly slide: PptxSceneSlide; readonly index: number }[] = [];
    for (let j = i; j < Math.min(i + numColumns, slides.length); j += 1) {
      items.push({ slide: slides[j]!, index: j });
    }
    rows.push({ key: `row-${items[0]!.slide.slideNumber}`, items });
  }
  return rows;
}

function SlideGridSheet(props: {
  readonly deck: PptxSceneDeck;
  readonly activeIndex: number;
  readonly isDark: boolean;
  readonly onSelectSlide: (index: number) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { width: viewportWidth } = useWindowDimensions();
  const bottomInset = useUnadjustedBottomInset();
  const numColumns = viewportWidth >= 680 ? 3 : 2;
  const horizontalPad = 16;
  const gap = 12;
  const availableW = Math.max(240, Math.min(viewportWidth, 920) - horizontalPad * 2);
  const itemWidth = Math.floor((availableW - gap * (numColumns - 1)) / numColumns);
  const thumbMaxWidth = Math.max(80, itemWidth - 12);
  const thumbMaxHeight = Math.round(
    thumbMaxWidth / Math.max(0.5, props.deck.width / Math.max(1, props.deck.height)),
  );
  const rows = buildSlideGridRows(props.deck.slides, numColumns);

  return (
    <Sheet title={gt`Slides`} onClose={props.onClose}>
      <LegendList
        key={numColumns}
        renderScrollComponent={NativeScrollView}
        data={rows}
        extraData={[props.activeIndex, itemWidth, thumbMaxWidth, thumbMaxHeight, props.isDark]}
        keyExtractor={(row) => row.key}
        estimatedItemSize={thumbMaxHeight + 50}
        className="flex-1"
        contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
        contentContainerStyle={{
          paddingHorizontal: horizontalPad,
          paddingTop: 12,
          paddingBottom: Math.max(24, bottomInset + 16),
          gap,
        }}
        renderItem={({ item: row }) => (
          <View className="flex-row" style={{ gap }}>
            {row.items.map(({ slide, index }) => {
              const selected = index === props.activeIndex;
              return (
                <Pressable
                  key={slide.slideNumber}
                  accessibilityRole="button"
                  accessibilityLabel={gt`Slide ${{ number: String(slide.slideNumber) }} of ${{ total: String(props.deck.slides.length) }}`}
                  accessibilityState={{ selected }}
                  onPress={() => props.onSelectSlide(index)}
                  style={{ width: itemWidth }}
                  className={cn(
                    "items-center gap-1.5 rounded-2xl border p-1.5 active:opacity-80",
                    selected ? "border-primary bg-primary/10" : "border-border-subtle bg-subtle/60",
                  )}
                >
                  <PptxSlideStage
                    slide={slide}
                    deckWidth={props.deck.width}
                    deckHeight={props.deck.height}
                    maxWidth={thumbMaxWidth}
                    maxHeight={thumbMaxHeight}
                    visibleStepCount={slide.animationSteps.length}
                    isActiveSlide={false}
                    interactive={false}
                    borderRadius={8}
                    isDark={props.isDark}
                  />
                  <View className="w-full flex-row items-center justify-between px-1">
                    <Text
                      className={cn(
                        "text-xs font-t3-semibold tabular-nums",
                        selected ? "text-primary" : "text-foreground-secondary",
                      )}
                    >
                      {slide.slideNumber}
                    </Text>
                    {slide.hidden ? (
                      <SymbolView
                        name="eye.slash"
                        size={11}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      />
    </Sheet>
  );
}

function SpeakerNotesSheet(props: {
  readonly slideNumber: number;
  readonly totalSlides: number;
  readonly notes: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <Sheet title={gt`Speaker notes`} onClose={props.onClose}>
      <SheetScrollView className="flex-1 px-5 pt-4">
        <Text className="mb-3 text-xs font-t3-semibold tabular-nums text-foreground-muted">
          {gt`Slide ${{ number: String(props.slideNumber) }} of ${{ total: String(props.totalSlides) }}`}
        </Text>
        <Text selectable className="text-sm leading-relaxed text-foreground">
          {props.notes}
        </Text>
      </SheetScrollView>
    </Sheet>
  );
}

function StepDots(props: { readonly completed: number; readonly total: number }) {
  if (props.total <= 0) return null;
  if (props.total > MAX_STEP_DOTS) {
    return (
      <Text className="text-[10px] font-t3-medium tabular-nums text-foreground-muted">
        {`${props.completed}/${props.total}`}
      </Text>
    );
  }
  return (
    <View className="flex-row items-center gap-1" accessibilityElementsHidden>
      {Array.from({ length: props.total }, (_, idx) => {
        const filled = idx < props.completed;
        return (
          <View
            key={idx}
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              filled ? "bg-primary" : "bg-foreground-muted/35",
            )}
          />
        );
      })}
    </View>
  );
}

function PptxDeckView(props: {
  readonly deck: PptxSceneDeck;
  readonly name: string;
  readonly leaseUri: string;
  readonly sidecarDirUri: string;
  readonly cacheKey: string;
  readonly onOpenExternal?: () => void;
}) {
  const gt = useGT();
  const isAndroid = Platform.OS === "android";
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const reducedMotion = Boolean(useReducedMotion());
  const { width: viewportWidth } = useWindowDimensions();
  const headerInset = useContentTopInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const bottomInset = useContentBottomInset();
  const androidBottomInset = useUnadjustedBottomInset();
  const topInset = headerInset + glassHeaderTopInset;
  const dockBottomInset = Math.max(bottomInset, androidBottomInset, 12);

  const [viewMode, setViewMode] = useState<"present" | "list">("present");
  const [slideIndex, setSlideIndex] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);
  const [lastTriggeredStep, setLastTriggeredStep] = useState<PptxTriggeredStep | null>(null);
  const [notesSheetOpen, setNotesSheetOpen] = useState(false);
  const [gridSheetOpen, setGridSheetOpen] = useState(false);
  const [isZoomed, setIsZoomed] = useState(false);
  const [stageArea, setStageArea] = useState<{ readonly width: number; readonly height: number }>({
    width: 0,
    height: 0,
  });

  const stepTokenRef = useRef(0);
  const lastMediaInteractAtRef = useRef(0);
  const mediaInFlightRef = useRef(new Map<string, Promise<PptxMediaUriResult>>());

  const safeSlideIndex = Math.min(slideIndex, Math.max(0, props.deck.slides.length - 1));
  const currentSlide = props.deck.slides[safeSlideIndex]!;
  const totalSlides = props.deck.slides.length;
  const totalSteps = currentSlide.animationSteps.length;
  const hasNotes = currentSlide.notes.trim().length > 0;
  const canGoPrev = safeSlideIndex > 0 || stepIndex > 0;
  const canGoNext = safeSlideIndex < totalSlides - 1 || stepIndex < totalSteps;

  const metrics = computePptxStageMetrics(
    props.deck.width,
    props.deck.height,
    Math.max(0, stageArea.width - 24),
    Math.max(0, stageArea.height - 16),
  );

  // Reanimated UI-thread state for zoom, horizontal slide swipe, and slide transitions.
  const zoomScale = useSharedValue(1);
  const zoomX = useSharedValue(0);
  const zoomY = useSharedValue(0);
  const swipeX = useSharedValue(0);
  const stageBox = useSharedValue({ width: 1, height: 1 });
  const containerBox = useSharedValue({ width: 1, height: 1 });
  const slideNavBounds = useSharedValue({ hasPrev: false, hasNext: totalSlides > 1 });
  const pinching = useSharedValue(false);
  const pinchStart = useSharedValue({
    scale: 1,
    x: 0,
    y: 0,
    focalX: 0,
    focalY: 0,
    rawScale: 1,
    pointers: 0,
  });
  const panStart = useSharedValue({ x: 0, y: 0, tx: 0, ty: 0 });
  const transitionProgress = useSharedValue(1);
  const transitionCode = useSharedValue(TRANSITION_NONE);
  const transitionDirX = useSharedValue(0);
  const transitionDirY = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs measured slide dimensions and navigation boundaries to gesture worklets
  useEffect(() => {
    if (metrics) {
      stageBox.set({ width: metrics.stageWidth, height: metrics.stageHeight });
    }
    if (stageArea.width > 0 && stageArea.height > 0) {
      containerBox.set({ width: stageArea.width, height: stageArea.height });
    }
    slideNavBounds.set({
      hasPrev: safeSlideIndex > 0,
      hasNext: safeSlideIndex < totalSlides - 1,
    });
  }, [
    metrics,
    stageArea.width,
    stageArea.height,
    safeSlideIndex,
    totalSlides,
    stageBox,
    containerBox,
    slideNavBounds,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated animations on unmount
  useEffect(
    () => () => {
      cancelAnimation(zoomScale);
      cancelAnimation(zoomX);
      cancelAnimation(zoomY);
      cancelAnimation(swipeX);
      cancelAnimation(transitionProgress);
    },
    [zoomScale, zoomX, zoomY, swipeX, transitionProgress],
  );

  const resetZoomAnimated = useEffectEvent((animated: boolean) => {
    setIsZoomed(false);
    if (!animated || reducedMotion) {
      zoomScale.set(1);
      zoomX.set(0);
      zoomY.set(0);
      return;
    }
    const cfg = {
      duration: 200,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.Never,
    };
    zoomScale.set(withTiming(1, cfg));
    zoomX.set(withTiming(0, cfg));
    zoomY.set(withTiming(0, cfg));
  });

  const playSlideTransition = useEffectEvent(
    (transition: PptxSlideTransition | null, direction: "forward" | "backward") => {
      cancelAnimation(transitionProgress);
      const motion = resolveTransitionMotion(transition, direction);
      if (motion.code === TRANSITION_NONE || motion.durationMs <= 0) {
        transitionCode.set(TRANSITION_NONE);
        transitionDirX.set(0);
        transitionDirY.set(0);
        transitionProgress.set(1);
        return;
      }
      if (reducedMotion) {
        transitionCode.set(TRANSITION_FADE);
        transitionDirX.set(0);
        transitionDirY.set(0);
        transitionProgress.set(0);
        transitionProgress.set(
          withTiming(1, {
            duration: 120,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        return;
      }
      transitionCode.set(motion.code);
      transitionDirX.set(motion.dirX);
      transitionDirY.set(motion.dirY);
      transitionProgress.set(0);
      transitionProgress.set(
        withTiming(1, {
          duration: motion.durationMs,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        }),
      );
    },
  );

  const navigateToSlide = useEffectEvent(
    (targetIndex: number, targetStep: number, navDirection: "forward" | "backward") => {
      const clamped = Math.max(0, Math.min(totalSlides - 1, targetIndex));
      if (clamped === safeSlideIndex) return;
      const nextSlide = props.deck.slides[clamped]!;
      resetZoomAnimated(false);
      swipeX.set(0);
      setSlideIndex(clamped);
      setStepIndex(Math.max(0, Math.min(nextSlide.animationSteps.length, targetStep)));
      setLastTriggeredStep(null);
      setNotesSheetOpen(false);
      playSlideTransition(nextSlide.transition, navDirection);
      void Haptics.selectionAsync().catch(() => {});
    },
  );

  const goNextStepOrSlide = useEffectEvent(() => {
    if (stepIndex < totalSteps) {
      stepTokenRef.current += 1;
      const triggeredIdx = stepIndex;
      setStepIndex(stepIndex + 1);
      setLastTriggeredStep({ stepIndex: triggeredIdx, token: stepTokenRef.current });
      void Haptics.selectionAsync().catch(() => {});
      return;
    }
    if (safeSlideIndex < totalSlides - 1) {
      navigateToSlide(safeSlideIndex + 1, 0, "forward");
    }
  });

  const goPrevStepOrSlide = useEffectEvent(() => {
    if (stepIndex > 0) {
      stepTokenRef.current += 1;
      setStepIndex(stepIndex - 1);
      setLastTriggeredStep(null);
      void Haptics.selectionAsync().catch(() => {});
      return;
    }
    if (safeSlideIndex > 0) {
      const prevSlide = props.deck.slides[safeSlideIndex - 1]!;
      navigateToSlide(safeSlideIndex - 1, prevSlide.animationSteps.length, "backward");
    }
  });

  const swipeToSlide = useEffectEvent((dir: "next" | "prev") => {
    if (dir === "next" && safeSlideIndex < totalSlides - 1) {
      navigateToSlide(safeSlideIndex + 1, 0, "forward");
    } else if (dir === "prev" && safeSlideIndex > 0) {
      const prevSlide = props.deck.slides[safeSlideIndex - 1]!;
      navigateToSlide(safeSlideIndex - 1, prevSlide.animationSteps.length, "backward");
    }
  });

  const handleStageTap = useEffectEvent((tapX: number, tapY: number) => {
    if (Date.now() - lastMediaInteractAtRef.current < 350) return;
    if (metrics && stageArea.width > 0 && stageArea.height > 0) {
      const stageLeft = (stageArea.width - metrics.stageWidth) / 2;
      const stageTop = (stageArea.height - metrics.stageHeight) / 2;
      const localX = tapX - stageLeft;
      const localY = tapY - stageTop;
      if (
        pointHitsInteractiveMedia({
          slide: currentSlide,
          visibleStepCount: stepIndex,
          localX,
          localY,
          scale: metrics.scale,
        })
      ) {
        return;
      }
    }
    if (stageArea.width > 0 && tapX < stageArea.width * 0.25) {
      goPrevStepOrSlide();
    } else {
      goNextStepOrSlide();
    }
  });

  const handleStageDoubleTap = useEffectEvent((tapX: number, tapY: number) => {
    if (Date.now() - lastMediaInteractAtRef.current < 350) return;
    if (metrics && stageArea.width > 0 && stageArea.height > 0) {
      const stageLeft = (stageArea.width - metrics.stageWidth) / 2;
      const stageTop = (stageArea.height - metrics.stageHeight) / 2;
      const localX = tapX - stageLeft;
      const localY = tapY - stageTop;
      if (
        pointHitsInteractiveMedia({
          slide: currentSlide,
          visibleStepCount: stepIndex,
          localX,
          localY,
          scale: metrics.scale,
        })
      ) {
        return;
      }
      if (zoomScale.get() > 1.05) {
        resetZoomAnimated(true);
        return;
      }
      const focalX = tapX - stageArea.width / 2;
      const focalY = tapY - stageArea.height / 2;
      const clamped = clampZoomValues(
        DOUBLE_TAP_ZOOM_SCALE,
        -focalX * (DOUBLE_TAP_ZOOM_SCALE - 1),
        -focalY * (DOUBLE_TAP_ZOOM_SCALE - 1),
        metrics.stageWidth,
        metrics.stageHeight,
      );
      setIsZoomed(true);
      if (reducedMotion) {
        zoomScale.set(clamped.scale);
        zoomX.set(clamped.x);
        zoomY.set(clamped.y);
      } else {
        const cfg = {
          duration: 220,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        };
        zoomScale.set(withTiming(clamped.scale, cfg));
        zoomX.set(withTiming(clamped.x, cfg));
        zoomY.set(withTiming(clamped.y, cfg));
      }
    }
  });

  const notifyZoomedChange = useEffectEvent((zoomed: boolean) => {
    setIsZoomed(zoomed);
  });

  const handleMediaInteract = useEffectEvent(() => {
    lastMediaInteractAtRef.current = Date.now();
  });

  const requestMediaUri = useEffectEvent((mediaEntryPath: string): Promise<PptxMediaUriResult> => {
    const unsupportedExt = getUnsupportedPptxMediaExtension(mediaEntryPath);
    if (unsupportedExt !== null) {
      return Promise.resolve({
        ok: false,
        reason: "unsupported",
        extension: unsupportedExt,
      });
    }
    const existing = mediaInFlightRef.current.get(mediaEntryPath);
    if (existing) return existing;

    const extension = extractMediaExtension(mediaEntryPath);
    const promise: Promise<PptxMediaUriResult> = extractOrReadCachedMediaEntry({
      leaseUri: props.leaseUri,
      sidecarDirUri: props.sidecarDirUri,
      cacheKey: props.cacheKey,
      mediaEntryPath,
    })
      .then((uri): PptxMediaUriResult =>
        uri
          ? { ok: true, uri }
          : {
              ok: false,
              reason: "failed",
              ...(extension ? { extension } : {}),
            },
      )
      .finally(() => {
        mediaInFlightRef.current.delete(mediaEntryPath);
      });

    mediaInFlightRef.current.set(mediaEntryPath, promise);
    return promise;
  });

  const [stageGesture] = useState(() => {
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDuration(250)
      .onEnd((event, success) => {
        if (!success) return;
        runOnJS(handleStageDoubleTap)(event.x, event.y);
      });

    const singleTap = Gesture.Tap()
      .numberOfTaps(1)
      .onEnd((event, success) => {
        if (!success) return;
        if (zoomScale.get() > 1.05) return;
        runOnJS(handleStageTap)(event.x, event.y);
      });

    const pinch = Gesture.Pinch()
      .onStart((event) => {
        const container = containerBox.get();
        pinching.set(true);
        swipeX.set(0);
        pinchStart.set({
          scale: zoomScale.get(),
          x: zoomX.get(),
          y: zoomY.get(),
          focalX: event.focalX - container.width / 2,
          focalY: event.focalY - container.height / 2,
          rawScale: event.scale,
          pointers: event.numberOfPointers,
        });
      })
      .onUpdate((event) => {
        const box = stageBox.get();
        const container = containerBox.get();
        const start = pinchStart.get();
        const focalX = event.focalX - container.width / 2;
        const focalY = event.focalY - container.height / 2;
        if (event.numberOfPointers !== start.pointers) {
          pinchStart.set({
            scale: zoomScale.get(),
            x: zoomX.get(),
            y: zoomY.get(),
            focalX,
            focalY,
            rawScale: event.scale,
            pointers: event.numberOfPointers,
          });
          return;
        }
        const nextScale = (start.scale * event.scale) / Math.max(0.01, start.rawScale);
        const contentX = (start.focalX - start.x) / start.scale;
        const contentY = (start.focalY - start.y) / start.scale;
        const clamped = clampZoomValues(
          nextScale,
          focalX - nextScale * contentX,
          focalY - nextScale * contentY,
          box.width,
          box.height,
        );
        zoomScale.set(clamped.scale);
        zoomX.set(clamped.x);
        zoomY.set(clamped.y);
      })
      .onFinalize(() => {
        pinching.set(false);
        const currentScale = zoomScale.get();
        if (currentScale < 1.04) {
          const cfg = {
            duration: 180,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          };
          zoomScale.set(withTiming(1, cfg));
          zoomX.set(withTiming(0, cfg));
          zoomY.set(withTiming(0, cfg));
          runOnJS(notifyZoomedChange)(false);
        } else {
          runOnJS(notifyZoomedChange)(true);
        }
      });

    const zoomPan = Gesture.Pan()
      .minDistance(4)
      .onTouchesDown((_event, manager) => {
        if (zoomScale.get() <= 1.05) {
          manager.fail();
        }
      })
      .onStart((event) => {
        panStart.set({
          x: zoomX.get(),
          y: zoomY.get(),
          tx: event.translationX,
          ty: event.translationY,
        });
      })
      .onUpdate((event) => {
        if (pinching.get()) {
          panStart.set({
            x: zoomX.get(),
            y: zoomY.get(),
            tx: event.translationX,
            ty: event.translationY,
          });
          return;
        }
        const box = stageBox.get();
        const start = panStart.get();
        const clamped = clampZoomValues(
          zoomScale.get(),
          start.x + event.translationX - start.tx,
          start.y + event.translationY - start.ty,
          box.width,
          box.height,
        );
        zoomX.set(clamped.x);
        zoomY.set(clamped.y);
      });

    const swipePan = Gesture.Pan()
      .activeOffsetX([-20, 20])
      .failOffsetY([-28, 28])
      .onTouchesDown((_event, manager) => {
        if (zoomScale.get() > 1.05) {
          manager.fail();
        }
      })
      .onUpdate((event) => {
        if (pinching.get() || zoomScale.get() > 1.05) return;
        const bounds = slideNavBounds.get();
        const goingNext = event.translationX < 0;
        const allowed = goingNext ? bounds.hasNext : bounds.hasPrev;
        swipeX.set(allowed ? event.translationX * 0.72 : event.translationX * 0.18);
      })
      .onEnd((event) => {
        if (pinching.get() || zoomScale.get() > 1.05) {
          swipeX.set(0);
          return;
        }
        const box = stageBox.get();
        const bounds = slideNavBounds.get();
        const threshold = Math.min(72, box.width * 0.2);
        const swipeLeft = event.translationX < -threshold || event.velocityX < -650;
        const swipeRight = event.translationX > threshold || event.velocityX > 650;
        if (swipeLeft && bounds.hasNext) {
          swipeX.set(0);
          runOnJS(swipeToSlide)("next");
          return;
        }
        if (swipeRight && bounds.hasPrev) {
          swipeX.set(0);
          runOnJS(swipeToSlide)("prev");
          return;
        }
        swipeX.set(
          withTiming(0, {
            duration: 180,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          }),
        );
      })
      .onFinalize(() => {
        if (swipeX.get() !== 0) {
          swipeX.set(
            withTiming(0, {
              duration: 180,
              easing: Easing.out(Easing.cubic),
              reduceMotion: ReduceMotion.Never,
            }),
          );
        }
      });

    return Gesture.Simultaneous(pinch, zoomPan, swipePan, Gesture.Exclusive(doubleTap, singleTap));
  });

  const stageAnimatedStyle = useAnimatedStyle(() => {
    const p = transitionProgress.get();
    const inv = 1 - p;
    const code = transitionCode.get();
    const dx = transitionDirX.get();
    const dy = transitionDirY.get();
    const box = stageBox.get();

    let tOpacity = 1;
    let tTx = 0;
    let tTy = 0;
    let tScaleX = 1;
    let tScaleY = 1;

    if (inv > 0.001) {
      if (code === TRANSITION_FADE) {
        tOpacity = p;
      } else if (code === TRANSITION_MORPH) {
        tOpacity = p;
        const s = 0.985 + 0.015 * p;
        tScaleX = s;
        tScaleY = s;
      } else if (
        code === TRANSITION_PUSH ||
        code === TRANSITION_COVER ||
        code === TRANSITION_PULL
      ) {
        tOpacity = 0.35 + 0.65 * p;
        tTx = dx * box.width * 0.28 * inv;
        tTy = dy * box.height * 0.28 * inv;
      } else if (code === TRANSITION_WIPE) {
        tOpacity = p;
        tTx = dx * box.width * 0.14 * inv;
        tTy = dy * box.height * 0.14 * inv;
      } else if (code === TRANSITION_ZOOM) {
        tOpacity = p;
        const startScale = dx < 0 ? 1.1 : 0.9;
        const s = startScale + (1 - startScale) * p;
        tScaleX = s;
        tScaleY = s;
      } else if (code === TRANSITION_SPLIT) {
        tOpacity = p;
        const horizontal = Math.abs(dx) >= Math.abs(dy);
        tScaleX = horizontal ? 0.92 + 0.08 * p : 1;
        tScaleY = horizontal ? 1 : 0.92 + 0.08 * p;
      }
    }

    const zScale = zoomScale.get();
    return {
      opacity: tOpacity,
      transform: [
        { translateX: zoomX.get() + swipeX.get() + tTx },
        { translateY: zoomY.get() + tTy },
        { scaleX: zScale * tScaleX },
        { scaleY: zScale * tScaleY },
      ],
    };
  });

  const dockInner = (
    <View className="flex-row items-center gap-1 px-2 py-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Previous slide`}
        disabled={!canGoPrev}
        onPress={goPrevStepOrSlide}
        className={cn(
          "h-10 w-10 items-center justify-center rounded-full active:bg-subtle",
          !canGoPrev && "opacity-35",
        )}
      >
        <SymbolView
          name="chevron.left"
          size={17}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Show all slides`}
        onPress={() => setGridSheetOpen(true)}
        className="min-h-10 min-w-[74px] items-center justify-center rounded-full px-3 py-1 active:bg-subtle"
      >
        <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
          {`${currentSlide.slideNumber} / ${totalSlides}`}
        </Text>
        {totalSteps > 0 ? <StepDots completed={stepIndex} total={totalSteps} /> : null}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Next slide`}
        disabled={!canGoNext}
        onPress={goNextStepOrSlide}
        className={cn(
          "h-10 w-10 items-center justify-center rounded-full active:bg-subtle",
          !canGoNext && "opacity-35",
        )}
      >
        <SymbolView
          name="chevron.right"
          size={17}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      </Pressable>

      <View className="mx-1 h-5 w-px bg-border-subtle" />

      {hasNotes && viewMode === "present" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Speaker notes`}
          onPress={() => setNotesSheetOpen(true)}
          className="h-10 w-10 items-center justify-center rounded-full active:bg-subtle"
        >
          <SymbolView
            name="doc.text"
            size={16}
            tintColorClassName="accent-icon"
            type="monochrome"
          />
        </Pressable>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          viewMode === "present" ? gt`Switch to all slides list` : gt`Switch to presentation mode`
        }
        onPress={() => {
          resetZoomAnimated(false);
          setViewMode((mode) => (mode === "present" ? "list" : "present"));
        }}
        className="h-10 w-10 items-center justify-center rounded-full active:bg-subtle"
      >
        <SymbolView
          name={viewMode === "present" ? "square.grid.2x2" : "square.split.2x1"}
          size={16}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      </Pressable>
    </View>
  );

  const dock = isAndroid ? (
    <GlassSurface
      tuningGroup="controls"
      backdropChannel="content"
      sampleSiblingScopes
      forceNested={false}
      cornerRadius={28}
      blurRadius={18}
      refraction={0.22}
      tintColor={isDark ? ANDROID_DOCK_DARK_TINT : ANDROID_DOCK_LIGHT_TINT}
      fallbackColor={isDark ? ANDROID_DOCK_DARK_FALLBACK : ANDROID_DOCK_LIGHT_FALLBACK}
      rimColor={isDark ? ANDROID_DOCK_DARK_RIM : ANDROID_DOCK_LIGHT_RIM}
      shadeColor={isDark ? ANDROID_DARK_FLOATING_GLASS_SHADE : undefined}
    >
      {dockInner}
    </GlassSurface>
  ) : (
    <GlassSurface cornerRadius={28}>{dockInner}</GlassSurface>
  );

  const listCardWidth = Math.max(240, Math.min(viewportWidth - 32, 760));
  const listMaxSlideHeight = Math.round(
    listCardWidth / Math.max(0.5, props.deck.width / Math.max(1, props.deck.height)),
  );

  return (
    <View className="flex-1 bg-sheet android:bg-transparent">
      {viewMode === "present" ? (
        <View
          className="flex-1"
          style={{
            paddingTop: topInset,
            paddingBottom: dockBottomInset + 64,
          }}
        >
          <GestureDetector gesture={stageGesture}>
            <View
              collapsable={false}
              className="flex-1 items-center justify-center overflow-hidden"
              onLayout={(event) => {
                const { width, height } = event.nativeEvent.layout;
                if (width !== stageArea.width || height !== stageArea.height) {
                  setStageArea({ width, height });
                }
              }}
            >
              {metrics ? (
                <Animated.View style={stageAnimatedStyle}>
                  <PptxSlideStage
                    key={currentSlide.slideNumber}
                    slide={currentSlide}
                    deckWidth={props.deck.width}
                    deckHeight={props.deck.height}
                    maxWidth={metrics.stageWidth}
                    maxHeight={metrics.stageHeight}
                    visibleStepCount={stepIndex}
                    lastTriggeredStep={lastTriggeredStep}
                    isActiveSlide
                    interactive
                    onRequestMediaUri={requestMediaUri}
                    onMediaInteract={handleMediaInteract}
                    onOpenExternal={props.onOpenExternal}
                    borderRadius={10}
                    isDark={isDark}
                  />
                </Animated.View>
              ) : null}

              {currentSlide.hidden ? (
                <View
                  pointerEvents="none"
                  className="absolute top-3 left-4 flex-row items-center gap-1 rounded-full border border-border-subtle bg-card/90 px-2.5 py-1"
                >
                  <SymbolView
                    name="eye.slash"
                    size={11}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                  <Text className="text-[11px] font-t3-medium text-foreground-muted">
                    {gt`Hidden`}
                  </Text>
                </View>
              ) : null}

              {isZoomed ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Reset zoom`}
                  onPress={() => resetZoomAnimated(true)}
                  className="absolute top-3 right-4 flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card/90 px-3 py-1.5 active:opacity-75"
                >
                  <SymbolView
                    name="arrow.down.right.and.arrow.up.left"
                    size={12}
                    tintColorClassName="accent-icon"
                    type="monochrome"
                  />
                  <Text className="text-xs font-t3-semibold text-foreground">{gt`Reset zoom`}</Text>
                </Pressable>
              ) : null}
            </View>
          </GestureDetector>
        </View>
      ) : (
        <LegendList
          renderScrollComponent={NativeScrollView}
          data={props.deck.slides}
          extraData={[safeSlideIndex, listCardWidth, listMaxSlideHeight, isDark]}
          keyExtractor={(slide) => String(slide.slideNumber)}
          estimatedItemSize={listMaxSlideHeight + 52}
          className="flex-1"
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{
            paddingTop: topInset + 12,
            paddingBottom: dockBottomInset + 84,
            paddingHorizontal: 16,
            alignItems: "center",
            gap: 16,
          }}
          ListHeaderComponent={
            props.deck.truncatedSlides ? (
              <Text className="text-xs text-foreground-muted">
                {gt`Showing first ${{ count: String(props.deck.slides.length) }} of ${{ total: String(props.deck.totalSlideCount) }} slides`}
              </Text>
            ) : undefined
          }
          renderItem={({ item, index }) => {
            const isCurrent = index === safeSlideIndex;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Slide ${{ number: String(item.slideNumber) }} of ${{ total: String(totalSlides) }}`}
                onPress={() => {
                  setSlideIndex(index);
                  setStepIndex(0);
                  setLastTriggeredStep(null);
                  setViewMode("present");
                }}
                style={{ width: listCardWidth }}
                className="gap-2 active:opacity-90"
              >
                <View className="flex-row items-center justify-between px-1">
                  <Text
                    className={cn(
                      "text-xs font-t3-semibold tabular-nums",
                      isCurrent ? "text-primary" : "text-foreground-muted",
                    )}
                  >
                    {gt`Slide ${{ number: String(item.slideNumber) }} of ${{ total: String(totalSlides) }}`}
                  </Text>
                  {item.hidden ? (
                    <Text className="text-[11px] font-t3-medium text-foreground-muted">
                      {gt`Hidden`}
                    </Text>
                  ) : null}
                </View>
                <View
                  className={cn(
                    "overflow-hidden rounded-[12px]",
                    isCurrent && "border-2 border-primary",
                  )}
                >
                  <PptxSlideStage
                    slide={item}
                    deckWidth={props.deck.width}
                    deckHeight={props.deck.height}
                    maxWidth={listCardWidth - (isCurrent ? 4 : 0)}
                    maxHeight={listMaxSlideHeight}
                    visibleStepCount={item.animationSteps.length}
                    isActiveSlide={false}
                    interactive={false}
                    borderRadius={10}
                    isDark={isDark}
                  />
                </View>
              </Pressable>
            );
          }}
        />
      )}

      <View
        pointerEvents="box-none"
        className="absolute inset-x-0 bottom-0 items-center"
        style={{ paddingBottom: dockBottomInset }}
      >
        {dock}
      </View>

      {gridSheetOpen ? (
        <SlideGridSheet
          deck={props.deck}
          activeIndex={safeSlideIndex}
          isDark={isDark}
          onSelectSlide={(targetIndex) => {
            setGridSheetOpen(false);
            setViewMode("present");
            if (targetIndex !== safeSlideIndex) {
              navigateToSlide(
                targetIndex,
                0,
                targetIndex > safeSlideIndex ? "forward" : "backward",
              );
            }
          }}
          onClose={() => setGridSheetOpen(false)}
        />
      ) : null}

      {notesSheetOpen && hasNotes ? (
        <SpeakerNotesSheet
          slideNumber={currentSlide.slideNumber}
          totalSlides={totalSlides}
          notes={currentSlide.notes}
          onClose={() => setNotesSheetOpen(false)}
        />
      ) : null}
    </View>
  );
}

export function PptxPresentationViewer(props: PptxPresentationViewerProps) {
  const gt = useGT();
  const headerInset = useContentTopInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const topInset = headerInset + glassHeaderTopInset;
  const resolvedCacheKey =
    props.cacheKey ??
    buildFilePreviewCacheKey({
      uri: props.uri,
      fileName: props.name,
      fileRevision: props.fileRevision,
      sizeBytes: props.sizeBytes,
    });

  const [state, setState] = useState<PptxViewerLoadState>({ status: "loading" });
  const controllerRef = useRef<AbortController | null>(null);
  const notifyCachedFileReady = useEffectEvent((localUri: string | null) => {
    props.onCachedFileReady?.(localUri);
  });
  const readSourceInput = useEffectEvent(() => ({
    uri: props.uri,
    name: props.name,
    sizeBytes: props.sizeBytes,
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads PPTX via persistent disk cache, extracts slides into sidecar cache, and releases the lease on unmount
  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    let lease: CachedPreviewFileLease | null = null;
    // oxlint-disable-next-line react/set-state-in-effect -- resets load state when the target deck or cache key changes
    setState({ status: "loading" });

    const source = readSourceInput();

    const load = async () => {
      const acquired = await getOrDownloadCachedPreviewFile({
        cacheKey: resolvedCacheKey,
        uri: source.uri,
        fileName: source.name,
        mimeType: PPTX_MIME,
        sizeBytes: source.sizeBytes,
        bypassCache: props.bypassCache,
        signal: controller.signal,
        onProgress: ({ bytesWritten, totalBytes }) => {
          if (controller.signal.aborted) return;
          const resolvedTotal =
            totalBytes ?? (source.sizeBytes && source.sizeBytes > 0 ? source.sizeBytes : null);
          setState({
            status: "downloading",
            progress: {
              bytesWritten,
              totalBytes: resolvedTotal,
              fraction:
                resolvedTotal !== null && resolvedTotal > 0
                  ? Math.min(1, bytesWritten / resolvedTotal)
                  : null,
            },
          });
        },
      });

      if (controller.signal.aborted) {
        acquired.release();
        return;
      }

      lease = acquired;
      notifyCachedFileReady(acquired.uri);

      if (!props.bypassCache) {
        const cachedDeck = await tryReadCachedSceneManifest(acquired.sidecarDirUri);
        if (controller.signal.aborted) return;
        if (cachedDeck !== null) {
          setState({
            status: "ready",
            deck: cachedDeck,
            leaseUri: acquired.uri,
            sidecarDirUri: acquired.sidecarDirUri,
            cacheKey: acquired.cacheKey,
          });
          return;
        }
      }

      setState({ status: "parsing" });

      const sidecarDir = new Directory(acquired.sidecarDirUri);
      sidecarDir.create({ idempotent: true, intermediates: true });

      let deck: PptxSceneDeck;
      if (canExtractPptxNatively()) {
        const extracted = await extractPptxPackage(acquired.uri, sidecarDir.uri, {
          maxSlides: 200,
          maxImageDim: 1600,
        });
        if (controller.signal.aborted) return;
        if (extracted.encrypted) {
          setState({ status: "error", code: "encrypted", retryable: false });
          return;
        }
        deck = parsePptxSceneFromExtractedPackage(
          {
            xmlEntries: extracted.xmlEntries,
            mediaEntries: extracted.mediaEntries,
            ...(extracted.embeddedMedia ? { embeddedMedia: extracted.embeddedMedia } : {}),
          },
          { signal: controller.signal },
        );
      } else {
        const file = new File(acquired.uri);
        if ((file.size ?? 0) > PPTX_SCENE_MAX_BYTES) {
          throw createPptxTooLargeError();
        }
        const buffer = await file.arrayBuffer();
        if (controller.signal.aborted) return;
        if (buffer.byteLength > PPTX_SCENE_MAX_BYTES) {
          throw createPptxTooLargeError();
        }
        deck = await parsePptxSceneFromBuffer(buffer, { signal: controller.signal });
      }

      if (controller.signal.aborted) return;
      await tryWriteCachedSceneManifest(acquired.sidecarDirUri, deck);
      const sidecarBytes = measureDirectoryBytes(sidecarDir);
      if (sidecarBytes > 0) {
        void recordCachedSidecarBytes(acquired.cacheKey, sidecarBytes);
      }

      if (!controller.signal.aborted) {
        setState({
          status: "ready",
          deck,
          leaseUri: acquired.uri,
          sidecarDirUri: acquired.sidecarDirUri,
          cacheKey: acquired.cacheKey,
        });
      }
    };

    void load().catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      const encrypted =
        (isZipError(cause) && cause.code === "password-required") ||
        (cause instanceof Error && /encrypted|password/i.test(cause.message));
      const tooLarge =
        cause instanceof Error &&
        (cause.name === "PptxTooLargeError" || /exceeds.*limit|too large/i.test(cause.message));
      setState({
        status: "error",
        code: encrypted ? "encrypted" : tooLarge ? "too-large" : "render-failed",
        retryable: !encrypted,
      });
    });

    return () => {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      controller.abort();
      if (lease) {
        lease.release();
        lease = null;
      }
      notifyCachedFileReady(null);
    };
  }, [resolvedCacheKey, props.bypassCache]);

  const handleCancelDownload = () => {
    controllerRef.current?.abort();
    setState({ status: "error", code: "cancelled", retryable: true });
  };

  if (state.status === "loading") {
    return (
      <View
        className="flex-1 bg-sheet android:bg-transparent"
        style={topInset > 0 ? { paddingTop: topInset } : undefined}
      >
        <FilePreviewLoading message={gt`Opening presentation…`} />
      </View>
    );
  }

  if (state.status === "downloading") {
    return (
      <View
        className="flex-1 items-center justify-center bg-sheet px-6 android:bg-transparent"
        style={topInset > 0 ? { paddingTop: topInset } : undefined}
      >
        <FileDownloadProgressCard
          title={gt`Downloading presentation…`}
          fileName={props.name}
          progress={state.progress}
          onCancel={handleCancelDownload}
          onOpenExternal={props.onOpenExternal}
          onSave={props.onSave}
          saving={props.saving}
          onShare={props.onShare}
          sharing={props.sharing}
        />
      </View>
    );
  }

  if (state.status === "parsing") {
    return (
      <View
        className="flex-1 bg-sheet android:bg-transparent"
        style={topInset > 0 ? { paddingTop: topInset } : undefined}
      >
        <FilePreviewLoading message={gt`Reading slides…`} />
      </View>
    );
  }

  if (state.status === "error") {
    const detail =
      state.code === "encrypted"
        ? gt`Password-protected presentations must be opened in another app.`
        : state.code === "too-large"
          ? gt`This presentation is too large for in-app preview. Open it in another app or save it to Downloads.`
          : state.code === "cancelled"
            ? gt`Download cancelled.`
            : gt`This presentation could not be rendered here. Open it in another app or save it.`;
    return (
      <View
        className="flex-1 items-center justify-center bg-sheet px-6 android:bg-transparent"
        style={topInset > 0 ? { paddingTop: topInset } : undefined}
      >
        <EmptyState
          title={props.name}
          detail={detail}
          action={
            <View className="flex-row flex-wrap gap-2.5">
              {props.onOpenExternal ? (
                <Button
                  tone="primary"
                  size="compact"
                  label={gt`Open in another app`}
                  icon="arrow.up.right"
                  onPress={props.onOpenExternal}
                />
              ) : null}
              {props.onSave ? (
                <Button
                  tone={props.onOpenExternal ? "secondary" : "primary"}
                  size="compact"
                  label={gt`Save to Downloads`}
                  icon="arrow.down.to.line"
                  loading={props.saving}
                  onPress={props.onSave}
                />
              ) : null}
              {props.onShare ? (
                <Button
                  tone={props.onOpenExternal || props.onSave ? "secondary" : "primary"}
                  size="compact"
                  label={props.onSave ? gt`Share` : gt`Save or share`}
                  icon="square.and.arrow.up"
                  loading={props.sharing}
                  onPress={props.onShare}
                />
              ) : null}
              {state.retryable ? (
                <Button
                  tone="secondary"
                  size="compact"
                  label={gt`Try again`}
                  onPress={props.onRetry}
                />
              ) : null}
            </View>
          }
        />
      </View>
    );
  }

  return (
    <PptxDeckView
      deck={state.deck}
      name={props.name}
      leaseUri={state.leaseUri}
      sidecarDirUri={state.sidecarDirUri}
      cacheKey={state.cacheKey}
      onOpenExternal={props.onOpenExternal}
    />
  );
}
