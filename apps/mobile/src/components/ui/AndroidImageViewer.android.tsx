import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDecay,
  withSpring,
  withTiming,
  type AnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useHardwareBack } from "../../lib/backHandler";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { pulseNativeGlassBackdrop, T3GlassBackdropScopeView } from "../../native/T3LiquidGlass";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import type { FilePreviewImage, FilePreviewImages } from "./FilePreviewModal.types";
import {
  applyRubberBandScale,
  clamp,
  clampPanOffset,
  clampZoomScale,
  computeContainRect,
  computeFocalZoomTranslation,
  computeThumbnailFrame,
  computeVerticalDragState,
  computeZoomedPanBounds,
  isThumbnailRectUsable,
  shouldDismissVerticalDrag,
  splitZoomPanAndPagerDelta,
  VIEWER_BACKDROP_COLOR,
  VIEWER_CHROME_DURATION_MS,
  VIEWER_DOUBLE_TAP_SCALE,
  VIEWER_FALLBACK_SCALE,
  VIEWER_MIN_SCALE,
  VIEWER_REDUCED_MOTION_MS,
  VIEWER_SPRING_CONFIG,
  VIEWER_THUMBNAIL_CORNER_RADIUS,
  type ViewerRect,
} from "./imageViewerGeometry";
import { measurePresentationSource } from "./NativePresentation.android";
import { OverlayPortal } from "./OverlayPortal";

export interface AndroidImageViewerProps {
  readonly source: FilePreviewImages;
  readonly onRequestClose: () => void;
  readonly onPageChange?: (index: number) => void;
  readonly onRetryImage?: (index: number) => void;
  readonly renderHeader: (props: {
    readonly imageIndex: number;
    readonly total: number;
    readonly onClose: () => void;
  }) => ReactNode;
}

type NaturalSize = { readonly width: number; readonly height: number };
type CloseReason = "button" | "back" | "drag";

const PAN_NONE = 0;
const PAN_ZOOM = 1;
const PAN_PAGER = 2;
const PAN_DISMISS = 3;

// Long enough for a full-size decode: opening earlier grows an empty frame.
const OPEN_FALLBACK_TIMEOUT_MS = 400;
const CLOSE_SAFETY_TIMEOUT_MS = 420;
const CHROME_SLIDE_DP = 10;

const createPinchGesture = () => Gesture.Pinch();
const createPanGesture = () => Gesture.Pan();
const createTapGesture = () => Gesture.Tap();
const createExclusiveGesture = (...gestures: Parameters<typeof Gesture.Exclusive>) =>
  Gesture.Exclusive(...gestures);
const createSimultaneousGesture = (...gestures: Parameters<typeof Gesture.Simultaneous>) =>
  Gesture.Simultaneous(...gestures);

export interface ViewerPageImageState {
  readonly reloadNonce: number;
  readonly loadedAttemptKey: string | null;
  readonly failedAttemptKey: string | null;
  readonly autoRetried: boolean;
}

export const INITIAL_VIEWER_PAGE_IMAGE_STATE: ViewerPageImageState = {
  reloadNonce: 0,
  loadedAttemptKey: null,
  failedAttemptKey: null,
  autoRetried: false,
};

export function viewerPageImageAttemptKey(
  uri: string | undefined,
  cacheKey: string | undefined,
  reloadNonce: number,
): string | null {
  return uri ? `${uri}\0${cacheKey ?? ""}\0${reloadNonce}` : null;
}

export function transitionViewerPageImageOnError(
  state: ViewerPageImageState,
  attemptKey: string | null,
  canRequestRetry: boolean,
): { readonly nextState: ViewerPageImageState; readonly shouldRequestRetry: boolean } {
  if (!attemptKey) return { nextState: state, shouldRequestRetry: false };
  if (!state.autoRetried && canRequestRetry) {
    return {
      nextState: {
        ...state,
        autoRetried: true,
        reloadNonce: state.reloadNonce + 1,
      },
      shouldRequestRetry: true,
    };
  }
  return {
    nextState: {
      ...state,
      failedAttemptKey: attemptKey,
    },
    shouldRequestRetry: false,
  };
}

export function transitionViewerPageImageOnManualRetry(
  state: ViewerPageImageState,
): ViewerPageImageState {
  return {
    ...state,
    failedAttemptKey: null,
    reloadNonce: state.reloadNonce + 1,
  };
}

function ViewerPageImage(props: {
  readonly image: FilePreviewImage;
  readonly index: number;
  readonly width: number;
  readonly height: number;
  readonly onNaturalSize: (uri: string, size: NaturalSize) => void;
  readonly onRetryImage?: (index: number) => void;
}) {
  const gt = useGT();
  const { image, index, width, height, onNaturalSize, onRetryImage } = props;
  const [imageState, setImageState] = useState<ViewerPageImageState>(
    INITIAL_VIEWER_PAGE_IMAGE_STATE,
  );
  const attemptKey = viewerPageImageAttemptKey(image.uri, image.cacheKey, imageState.reloadNonce);
  const loaded = Boolean(attemptKey && imageState.loadedAttemptKey === attemptKey);
  const loadFailed = Boolean(attemptKey && imageState.failedAttemptKey === attemptKey);

  if (!image.uri) {
    if (image.failed) {
      return (
        <View
          className="items-center justify-center gap-3 px-6"
          style={{ width, height }}
          testID="android-image-viewer-failed"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={28}
            tintColor="rgba(255, 255, 255, 0.8)"
            type="monochrome"
          />
          {onRetryImage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Try again`}
              onPress={() => onRetryImage(index)}
              style={{
                paddingHorizontal: 16,
                paddingVertical: 8,
                borderRadius: 999,
                backgroundColor: "rgba(255, 255, 255, 0.18)",
              }}
            >
              <AppText style={{ color: "#FFFFFF", fontSize: 14 }}>{gt`Try again`}</AppText>
            </Pressable>
          ) : null}
        </View>
      );
    }
    return (
      <View
        className="items-center justify-center"
        style={{ width, height }}
        testID="android-image-viewer-loading"
      >
        <AppActivityIndicator size="small" color="#FFFFFF" />
      </View>
    );
  }

  const imageSource = image.cacheKey
    ? { uri: image.uri, cacheKey: image.cacheKey }
    : { uri: image.uri };

  return (
    <View className="items-center justify-center" style={{ width, height }}>
      <Image
        key={attemptKey ?? undefined}
        source={imageSource}
        cachePolicy={imageState.reloadNonce > 0 ? "none" : "memory-disk"}
        contentFit="contain"
        transition={0}
        style={{ width, height }}
        onLoad={(event) => {
          if (!attemptKey || !image.uri) return;
          setImageState((current) => ({
            ...current,
            loadedAttemptKey: attemptKey,
            failedAttemptKey: null,
          }));
          const sourceWidth = event.source?.width ?? 0;
          const sourceHeight = event.source?.height ?? 0;
          if (sourceWidth > 0 && sourceHeight > 0) {
            onNaturalSize(image.uri, { width: sourceWidth, height: sourceHeight });
          }
        }}
        onError={() => {
          if (!attemptKey || !image.uri) return;
          const { nextState, shouldRequestRetry } = transitionViewerPageImageOnError(
            imageState,
            attemptKey,
            Boolean(onRetryImage),
          );
          setImageState(nextState);
          if (shouldRequestRetry) onRetryImage?.(index);
        }}
      />
      {loadFailed ? (
        <View
          style={StyleSheet.absoluteFill}
          className="items-center justify-center gap-3 px-6"
          testID="android-image-viewer-failed"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={28}
            tintColor="rgba(255, 255, 255, 0.8)"
            type="monochrome"
          />
          {onRetryImage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Try again`}
              onPress={() => {
                setImageState(transitionViewerPageImageOnManualRetry);
                onRetryImage(index);
              }}
              style={{
                paddingHorizontal: 16,
                paddingVertical: 8,
                borderRadius: 999,
                backgroundColor: "rgba(255, 255, 255, 0.18)",
              }}
            >
              <AppText style={{ color: "#FFFFFF", fontSize: 14 }}>{gt`Try again`}</AppText>
            </Pressable>
          ) : null}
        </View>
      ) : !loaded ? (
        <View
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          className="items-center justify-center"
        >
          <AppActivityIndicator size="small" color="#FFFFFF" />
        </View>
      ) : null}
    </View>
  );
}

function ViewerPageSlot(props: {
  readonly index: number;
  readonly image: FilePreviewImage;
  readonly isActive: boolean;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly pagerOffset: SharedValue<number>;
  readonly pagerDragX: SharedValue<number>;
  readonly viewportWidthSv: SharedValue<number>;
  readonly activeClipStyle: AnimatedStyle<ViewStyle>;
  readonly activeContentStyle: AnimatedStyle<ViewStyle>;
  readonly onNaturalSize: (uri: string, size: NaturalSize) => void;
  readonly onRetryImage?: (index: number) => void;
}) {
  const {
    index,
    image,
    isActive,
    viewportWidth,
    viewportHeight,
    contentWidth,
    contentHeight,
    pagerOffset,
    pagerDragX,
    viewportWidthSv,
    activeClipStyle,
    activeContentStyle,
    onNaturalSize,
    onRetryImage,
  } = props;

  const slotAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: index * viewportWidthSv.get() + pagerOffset.get() + pagerDragX.get(),
      },
    ],
  }));

  const inactiveClipStyle: ViewStyle = {
    position: "absolute",
    left: 0,
    top: 0,
    width: viewportWidth,
    height: viewportHeight,
    borderRadius: 0,
    overflow: "visible",
    opacity: 1,
  };

  const inactiveContentStyle: ViewStyle = {
    width: contentWidth,
    height: contentHeight,
    transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
  };

  return (
    <Animated.View
      collapsable={false}
      testID={`android-image-viewer-page-${index}`}
      style={[
        {
          position: "absolute",
          top: 0,
          left: 0,
          width: viewportWidth,
          height: viewportHeight,
          alignItems: "center",
          justifyContent: "center",
        },
        slotAnimatedStyle,
      ]}
    >
      <Animated.View
        collapsable={false}
        style={[
          {
            position: "absolute",
            left: 0,
            top: 0,
            width: viewportWidth,
            height: viewportHeight,
            alignItems: "center",
            justifyContent: "center",
          },
          isActive ? activeClipStyle : inactiveClipStyle,
        ]}
      >
        <Animated.View
          collapsable={false}
          style={[
            {
              width: contentWidth,
              height: contentHeight,
              alignItems: "center",
              justifyContent: "center",
            },
            isActive ? activeContentStyle : inactiveContentStyle,
          ]}
        >
          <ViewerPageImage
            image={image}
            index={index}
            width={contentWidth}
            height={contentHeight}
            onNaturalSize={onNaturalSize}
            onRetryImage={onRetryImage}
          />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

export function AndroidImageViewer(props: AndroidImageViewerProps) {
  const { source, onRequestClose, onPageChange, onRetryImage, renderHeader } = props;
  const images = source.images;
  const pageCount = images.length;
  const initialIndex = clamp(source.selectedIndex, 0, Math.max(0, pageCount - 1));
  const initialSourceId = images[initialIndex]?.sourceIdentifier;

  const { width: rawWidth, height: rawHeight } = useWindowDimensions();
  const viewportWidth = Math.max(1, rawWidth);
  const viewportHeight = Math.max(1, rawHeight);
  const insets = useSafeAreaInsets();
  const headerBottom = Math.max(insets.top, 12) + 64;
  const reduceMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();

  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [isSwiping, setIsSwiping] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [closeRequest, setCloseRequest] = useState<CloseReason | null>(null);
  const [closeCompleted, setCloseCompleted] = useState(false);
  const [naturalSizes, setNaturalSizes] = useState<Readonly<Record<string, NaturalSize>>>({});
  const [measuredThumb, setMeasuredThumb] = useState<ViewerRect | null | undefined>(undefined);
  const [openFallbackReady, setOpenFallbackReady] = useState(false);

  const closing = closeRequest !== null;
  const openedRef = useRef(false);
  const closeStartedRef = useRef(false);
  const closeNotifiedRef = useRef(false);
  const prevViewportRef = useRef({ width: viewportWidth, height: viewportHeight });

  const openProgress = useSharedValue(0);
  const backdropProgress = useSharedValue(0);
  const chromeProgress = useSharedValue(1);
  const hasThumbnailMorph = useSharedValue(false);
  const isMorphing = useSharedValue(false);
  const reduceMotionSv = useSharedValue(reduceMotion);
  const animationSpeedSv = useSharedValue(animationSpeed);

  const viewportWidthSv = useSharedValue(viewportWidth);
  const viewportHeightSv = useSharedValue(viewportHeight);
  const currentIndexSv = useSharedValue(initialIndex);
  const pageCountSv = useSharedValue(pageCount);

  const thumbX = useSharedValue(0);
  const thumbY = useSharedValue(0);
  const thumbW = useSharedValue(0);
  const thumbH = useSharedValue(0);

  const containX = useSharedValue(0);
  const containY = useSharedValue(0);
  const containW = useSharedValue(viewportWidth);
  const containH = useSharedValue(viewportHeight);
  // The rendered image keeps this width while a drag hands a smaller contain rect to the fly-back.
  const imageW = useSharedValue(viewportWidth);
  const imageH = useSharedValue(viewportHeight);

  const scale = useSharedValue(VIEWER_MIN_SCALE);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedScale = useSharedValue(VIEWER_MIN_SCALE);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const pinchStartFocalX = useSharedValue(0);
  const pinchStartFocalY = useSharedValue(0);

  const pagerOffset = useSharedValue(-initialIndex * viewportWidth);
  const pagerDragX = useSharedValue(0);
  const dismissX = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const panMode = useSharedValue(PAN_NONE);
  const swipingSv = useSharedValue(false);
  const swipingGenSv = useSharedValue(0);

  const activeImage = images[currentIndex];
  const activeNaturalSize = activeImage?.uri ? naturalSizes[activeImage.uri] : undefined;
  const activeContainRect = computeContainRect(
    viewportWidth,
    viewportHeight,
    activeNaturalSize?.width ?? 0,
    activeNaturalSize?.height ?? 0,
  );

  const notifyClose = useEffectEvent(() => {
    if (closeNotifiedRef.current) return;
    closeNotifiedRef.current = true;
    onRequestClose();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps UI-thread geometry shared values synced with latest viewport and page state
  useLayoutEffect(() => {
    reduceMotionSv.set(reduceMotion);
    animationSpeedSv.set(animationSpeed);
    viewportWidthSv.set(viewportWidth);
    viewportHeightSv.set(viewportHeight);
    currentIndexSv.set(currentIndex);
    pageCountSv.set(pageCount);
  }, [
    animationSpeed,
    animationSpeedSv,
    currentIndex,
    currentIndexSv,
    pageCount,
    pageCountSv,
    reduceMotion,
    reduceMotionSv,
    viewportHeight,
    viewportHeightSv,
    viewportWidth,
    viewportWidthSv,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates fitted contain bounds when image dimensions or viewport change
  useLayoutEffect(() => {
    if (closing) return;
    containX.set(activeContainRect.x);
    containY.set(activeContainRect.y);
    containW.set(activeContainRect.width);
    containH.set(activeContainRect.height);
    imageW.set(activeContainRect.width);
    imageH.set(activeContainRect.height);
  }, [
    activeContainRect.height,
    activeContainRect.width,
    activeContainRect.x,
    activeContainRect.y,
    closing,
    containH,
    containW,
    containX,
    containY,
    imageH,
    imageW,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- snaps UI-thread pager and zoom state cleanly on Android viewport resize
  useLayoutEffect(() => {
    const prev = prevViewportRef.current;
    if (prev.width === viewportWidth && prev.height === viewportHeight) return;
    prevViewportRef.current = { width: viewportWidth, height: viewportHeight };
    cancelAnimation(pagerOffset);
    cancelAnimation(pagerDragX);
    cancelAnimation(scale);
    cancelAnimation(tx);
    cancelAnimation(ty);
    cancelAnimation(dismissX);
    cancelAnimation(dismissY);
    pagerOffset.set(-currentIndex * viewportWidth);
    pagerDragX.set(0);
    scale.set(VIEWER_MIN_SCALE);
    tx.set(0);
    ty.set(0);
    dismissX.set(0);
    dismissY.set(0);
  }, [
    currentIndex,
    dismissX,
    dismissY,
    pagerDragX,
    pagerOffset,
    scale,
    tx,
    ty,
    viewportHeight,
    viewportWidth,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates chrome fade and slide on tap toggle
  useLayoutEffect(() => {
    if (closing) return;
    chromeProgress.set(
      withTiming(chromeVisible ? 1 : 0, {
        duration: scaleAnimationDuration(
          reduceMotion ? VIEWER_REDUCED_MOTION_MS : VIEWER_CHROME_DURATION_MS,
          animationSpeed,
        ),
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [animationSpeed, chromeProgress, chromeVisible, closing, reduceMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated drivers on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(openProgress);
      cancelAnimation(backdropProgress);
      cancelAnimation(chromeProgress);
      cancelAnimation(scale);
      cancelAnimation(tx);
      cancelAnimation(ty);
      cancelAnimation(pagerOffset);
      cancelAnimation(pagerDragX);
      cancelAnimation(dismissX);
      cancelAnimation(dismissY);
    },
    [
      backdropProgress,
      chromeProgress,
      dismissX,
      dismissY,
      openProgress,
      pagerDragX,
      pagerOffset,
      scale,
      tx,
      ty,
    ],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures PresentationSource on mount for thumbnail-to-full open motion
  useEffect(() => {
    let active = true;
    void measurePresentationSource(initialSourceId).then((rect) => {
      if (active) setMeasuredThumb(rect);
    });
    const timer = setTimeout(() => {
      if (active) setOpenFallbackReady(true);
    }, OPEN_FALLBACK_TIMEOUT_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [initialSourceId]);

  const initialImage = images[initialIndex];
  const initialImageReady =
    !initialImage?.uri || Boolean(naturalSizes[initialImage.uri]) || openFallbackReady;
  const readyToOpen = measuredThumb !== undefined && initialImageReady;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts open spring or reduced-motion fade once thumbnail measurement and initial image are ready
  useLayoutEffect(() => {
    if (!readyToOpen || openedRef.current || closing) return;
    openedRef.current = true;
    const currentSpeed = animationSpeedSv.get();
    pulseNativeGlassBackdrop(scaleAnimationDuration(360, currentSpeed));

    const usable =
      Boolean(initialImage?.uri && naturalSizes[initialImage.uri]) &&
      !reduceMotion &&
      isThumbnailRectUsable(measuredThumb, viewportWidth, viewportHeight, headerBottom);
    hasThumbnailMorph.set(usable);
    isMorphing.set(usable);
    if (usable && measuredThumb) {
      thumbX.set(measuredThumb.x);
      thumbY.set(measuredThumb.y);
      thumbW.set(measuredThumb.width);
      thumbH.set(measuredThumb.height);
    }

    if (reduceMotion) {
      const timing = {
        duration: scaleAnimationDuration(VIEWER_REDUCED_MOTION_MS, currentSpeed),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      };
      backdropProgress.set(withTiming(1, timing));
      openProgress.set(withTiming(1, timing));
      return;
    }

    backdropProgress.set(
      withTiming(1, {
        duration: scaleAnimationDuration(240, currentSpeed),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      }),
    );
    openProgress.set(
      withSpring(
        1,
        scaleSpringConfig(
          {
            ...VIEWER_SPRING_CONFIG,
            reduceMotion: ReduceMotion.Never,
          },
          currentSpeed,
        ),
        (finished) => {
          "worklet";
          if (finished) isMorphing.set(false);
        },
      ),
    );
  }, [
    animationSpeedSv,
    backdropProgress,
    closing,
    hasThumbnailMorph,
    headerBottom,
    initialImage?.uri,
    isMorphing,
    measuredThumb,
    naturalSizes,
    openProgress,
    readyToOpen,
    reduceMotion,
    thumbH,
    thumbW,
    thumbX,
    thumbY,
    viewportHeight,
    viewportWidth,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notifies owner once the close animation finishes
  useEffect(() => {
    if (closeCompleted) notifyClose();
  }, [closeCompleted]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- safety net ensures close completes if a closing spring is interrupted
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(
      () => notifyClose(),
      Math.max(
        CLOSE_SAFETY_TIMEOUT_MS,
        scaleAnimationDuration(CLOSE_SAFETY_TIMEOUT_MS, animationSpeed),
      ),
    );
    return () => clearTimeout(timer);
  }, [animationSpeed, closing]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs thumbnail fly-back or centred fade-out when closing starts
  useLayoutEffect(() => {
    if (closeRequest === null || closeStartedRef.current) return;
    closeStartedRef.current = true;
    const markCloseCompleted = () => setCloseCompleted(true);
    const reason = closeRequest;
    const canCheckThumb =
      Boolean(images[currentIndex]?.uri) && !reduceMotion && currentIndex === initialIndex;
    const sourceId = canCheckThumb ? images[currentIndex]?.sourceIdentifier : undefined;

    const runCloseAnimation = (rect: ViewerRect | null) => {
      const currentSpeed = animationSpeedSv.get();
      const usable =
        !reduceMotion &&
        canCheckThumb &&
        isThumbnailRectUsable(rect, viewportWidth, viewportHeight, headerBottom);

      cancelAnimation(openProgress);
      cancelAnimation(backdropProgress);
      cancelAnimation(chromeProgress);
      cancelAnimation(scale);
      cancelAnimation(tx);
      cancelAnimation(ty);
      cancelAnimation(dismissX);
      cancelAnimation(dismissY);

      chromeProgress.set(
        withTiming(0, {
          duration: scaleAnimationDuration(VIEWER_REDUCED_MOTION_MS, currentSpeed),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );

      const onComplete = (finished?: boolean) => {
        "worklet";
        if (finished) runOnJS(markCloseCompleted)();
      };

      if (reduceMotion) {
        hasThumbnailMorph.set(false);
        isMorphing.set(false);
        const timing = {
          duration: scaleAnimationDuration(VIEWER_REDUCED_MOTION_MS, currentSpeed),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        };
        backdropProgress.set(withTiming(0, timing));
        openProgress.set(withTiming(0, timing, onComplete));
        return;
      }

      if (usable && rect) {
        if (reason === "drag") {
          const dragState = computeVerticalDragState(dismissY.get(), viewportHeight);
          const curW = activeContainRect.width * dragState.scale;
          const curH = activeContainRect.height * dragState.scale;
          const curCx = activeContainRect.x + activeContainRect.width / 2 + dismissX.get();
          const curCy = activeContainRect.y + activeContainRect.height / 2 + dismissY.get();
          containX.set(curCx - curW / 2);
          containY.set(curCy - curH / 2);
          containW.set(curW);
          containH.set(curH);
          // Resetting the drag below must not flash the backdrop and header back in.
          backdropProgress.set(backdropProgress.get() * dragState.backdropOpacity);
          chromeProgress.set(0);
        } else {
          containX.set(activeContainRect.x);
          containY.set(activeContainRect.y);
          containW.set(activeContainRect.width);
          containH.set(activeContainRect.height);
        }
        dismissX.set(0);
        dismissY.set(0);
        scale.set(VIEWER_MIN_SCALE);
        tx.set(0);
        ty.set(0);
        thumbX.set(rect.x);
        thumbY.set(rect.y);
        thumbW.set(rect.width);
        thumbH.set(rect.height);
        hasThumbnailMorph.set(true);
        isMorphing.set(true);
        backdropProgress.set(
          withTiming(0, {
            duration: scaleAnimationDuration(210, currentSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        openProgress.set(
          withSpring(
            0,
            scaleSpringConfig(
              {
                ...VIEWER_SPRING_CONFIG,
                reduceMotion: ReduceMotion.Never,
              },
              currentSpeed,
            ),
            onComplete,
          ),
        );
        return;
      }

      hasThumbnailMorph.set(false);
      isMorphing.set(false);
      backdropProgress.set(
        withTiming(0, {
          duration: scaleAnimationDuration(180, currentSpeed),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      openProgress.set(
        withTiming(
          0,
          {
            duration: scaleAnimationDuration(190, currentSpeed),
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          },
          onComplete,
        ),
      );
    };

    if (sourceId) {
      void measurePresentationSource(sourceId).then(runCloseAnimation);
    } else {
      runCloseAnimation(null);
    }
  }, [
    activeContainRect.height,
    activeContainRect.width,
    activeContainRect.x,
    activeContainRect.y,
    animationSpeedSv,
    backdropProgress,
    chromeProgress,
    closeRequest,
    containH,
    containW,
    containX,
    containY,
    currentIndex,
    dismissX,
    dismissY,
    hasThumbnailMorph,
    headerBottom,
    images,
    initialIndex,
    isMorphing,
    openProgress,
    reduceMotion,
    scale,
    thumbH,
    thumbW,
    thumbX,
    thumbY,
    tx,
    ty,
    viewportHeight,
    viewportWidth,
  ]);

  const requestClose = (reason: CloseReason) => {
    setCloseRequest((current) => current ?? reason);
  };

  useHardwareBack(!closing, () => {
    requestClose("back");
    return true;
  });

  const toggleChrome = () => {
    setChromeVisible((visible) => !visible);
  };

  const handlePageChange = (nextIndex: number) => {
    const clamped = clamp(nextIndex, 0, Math.max(0, pageCount - 1));
    setCurrentIndex(clamped);
    scale.set(VIEWER_MIN_SCALE);
    tx.set(0);
    ty.set(0);
    dismissX.set(0);
    dismissY.set(0);
    onPageChange?.(clamped);
  };

  const handleNaturalSize = (uri: string, size: NaturalSize) => {
    setNaturalSizes((current) => {
      const existing = current[uri];
      if (existing && existing.width === size.width && existing.height === size.height) {
        return current;
      }
      return { ...current, [uri]: size };
    });
  };

  const pinchGesture = createPinchGesture()
    .onStart((event) => {
      "worklet";
      cancelAnimation(scale);
      cancelAnimation(tx);
      cancelAnimation(ty);
      savedScale.set(scale.get());
      savedTx.set(tx.get());
      savedTy.set(ty.get());
      pinchStartFocalX.set(event.focalX);
      pinchStartFocalY.set(event.focalY);
    })
    .onUpdate((event) => {
      "worklet";
      const baseScale = savedScale.get();
      const nextScale = applyRubberBandScale(baseScale * event.scale);
      const ratio = nextScale / Math.max(baseScale, 0.01);
      const cx = viewportWidthSv.get() / 2;
      const cy = viewportHeightSv.get() / 2;
      const startX = pinchStartFocalX.get();
      const startY = pinchStartFocalY.get();
      const dx = event.focalX - startX;
      const dy = event.focalY - startY;
      scale.set(nextScale);
      tx.set(savedTx.get() * ratio + (startX - cx) * (1 - ratio) + dx);
      ty.set(savedTy.get() * ratio + (startY - cy) * (1 - ratio) + dy);
    })
    .onFinalize(() => {
      "worklet";
      const clamped = clampZoomScale(scale.get());
      const targetScale = clamped < 1.03 ? VIEWER_MIN_SCALE : clamped;
      const bounds = computeZoomedPanBounds(
        viewportWidthSv.get(),
        viewportHeightSv.get(),
        containW.get(),
        containH.get(),
        targetScale,
      );
      const targetPan =
        targetScale <= VIEWER_MIN_SCALE
          ? { x: 0, y: 0 }
          : clampPanOffset(tx.get(), ty.get(), bounds);
      const spring = scaleSpringConfig(
        { ...VIEWER_SPRING_CONFIG, reduceMotion: ReduceMotion.Never },
        animationSpeedSv.get(),
      );
      scale.set(withSpring(targetScale, spring));
      tx.set(withSpring(targetPan.x, spring));
      ty.set(withSpring(targetPan.y, spring));
    });

  const panGesture = createPanGesture()
    .maxPointers(1)
    .minDistance(6)
    .onStart(() => {
      "worklet";
      swipingGenSv.set(swipingGenSv.get() + 1);
      cancelAnimation(tx);
      cancelAnimation(ty);
      cancelAnimation(pagerOffset);
      cancelAnimation(pagerDragX);
      cancelAnimation(dismissX);
      cancelAnimation(dismissY);
      savedTx.set(tx.get());
      savedTy.set(ty.get());
      panMode.set(scale.get() > 1.02 ? PAN_ZOOM : PAN_NONE);
    })
    .onUpdate((event) => {
      "worklet";
      let mode = panMode.get();
      if (mode === PAN_NONE) {
        const absX = Math.abs(event.translationX);
        const absY = Math.abs(event.translationY);
        if (absX < 4 && absY < 4) return;
        mode = pageCountSv.get() > 1 && absX >= absY ? PAN_PAGER : PAN_DISMISS;
        panMode.set(mode);
      }

      if (mode === PAN_DISMISS) {
        dismissY.set(event.translationY);
        dismissX.set(event.translationX * 0.45);
        return;
      }

      if (mode === PAN_PAGER) {
        if (!swipingSv.get()) {
          swipingSv.set(true);
          runOnJS(setIsSwiping)(true);
        }
        const atStart = currentIndexSv.get() <= 0 && event.translationX > 0;
        const atEnd = currentIndexSv.get() >= pageCountSv.get() - 1 && event.translationX < 0;
        pagerDragX.set(atStart || atEnd ? event.translationX * 0.3 : event.translationX);
        return;
      }

      if (mode === PAN_ZOOM) {
        const bounds = computeZoomedPanBounds(
          viewportWidthSv.get(),
          viewportHeightSv.get(),
          containW.get(),
          containH.get(),
          scale.get(),
        );
        const rawTx = savedTx.get() + event.translationX;
        const rawTy = savedTy.get() + event.translationY;
        const split = splitZoomPanAndPagerDelta({
          rawTx,
          maxX: bounds.maxX,
          currentIndex: currentIndexSv.get(),
          pageCount: pageCountSv.get(),
        });
        tx.set(split.tx);
        ty.set(clamp(rawTy, -bounds.maxY, bounds.maxY));
        pagerDragX.set(split.pagerDragX);
        if (split.pagerDragX !== 0 && !swipingSv.get()) {
          swipingSv.set(true);
          runOnJS(setIsSwiping)(true);
        }
      }
    })
    .onFinalize((event) => {
      "worklet";
      const mode = panMode.get();
      panMode.set(PAN_NONE);
      const spring = scaleSpringConfig(
        { ...VIEWER_SPRING_CONFIG, reduceMotion: ReduceMotion.Never },
        animationSpeedSv.get(),
      );

      if (mode === PAN_DISMISS) {
        if (swipingSv.get()) {
          swipingSv.set(false);
          runOnJS(setIsSwiping)(false);
        }
        if (shouldDismissVerticalDrag(dismissY.get(), event.velocityY)) {
          runOnJS(requestClose)("drag");
          return;
        }
        dismissX.set(withSpring(0, spring));
        dismissY.set(withSpring(0, spring));
        return;
      }

      const dragX = pagerDragX.get();
      if (mode === PAN_PAGER || dragX !== 0) {
        const width = viewportWidthSv.get();
        const threshold = width * 0.22;
        const fastSwipe = Math.abs(event.velocityX) > 600 && Math.abs(dragX) > 20;
        let nextIndex = currentIndexSv.get();
        if (
          (dragX < -threshold || (fastSwipe && event.velocityX < 0)) &&
          nextIndex < pageCountSv.get() - 1
        ) {
          nextIndex += 1;
        } else if ((dragX > threshold || (fastSwipe && event.velocityX > 0)) && nextIndex > 0) {
          nextIndex -= 1;
        }
        pagerOffset.set(pagerOffset.get() + dragX);
        pagerDragX.set(0);
        const settleGen = swipingGenSv.get();
        pagerOffset.set(
          withSpring(-nextIndex * width, spring, () => {
            "worklet";
            if (swipingGenSv.get() === settleGen && swipingSv.get()) {
              swipingSv.set(false);
              runOnJS(setIsSwiping)(false);
            }
          }),
        );
        if (nextIndex !== currentIndexSv.get()) {
          currentIndexSv.set(nextIndex);
          runOnJS(handlePageChange)(nextIndex);
        }
        return;
      }

      if (swipingSv.get()) {
        swipingSv.set(false);
        runOnJS(setIsSwiping)(false);
      }

      if (mode === PAN_ZOOM) {
        const bounds = computeZoomedPanBounds(
          viewportWidthSv.get(),
          viewportHeightSv.get(),
          containW.get(),
          containH.get(),
          scale.get(),
        );
        tx.set(
          withDecay({
            velocity: event.velocityX,
            clamp: [-bounds.maxX, bounds.maxX],
            deceleration: 0.996,
            reduceMotion: ReduceMotion.Never,
          }),
        );
        ty.set(
          withDecay({
            velocity: event.velocityY,
            clamp: [-bounds.maxY, bounds.maxY],
            deceleration: 0.996,
            reduceMotion: ReduceMotion.Never,
          }),
        );
      }
    });

  // Taps on the visible header belong to its buttons; without this the detector below takes them.
  const tapHitSlop = { top: chromeVisible ? -headerBottom : 0 };
  const doubleTapGesture = createTapGesture()
    .hitSlop(tapHitSlop)
    .numberOfTaps(2)
    .maxDuration(250)
    .maxDeltaX(20)
    .maxDeltaY(20)
    .onEnd((event, success) => {
      "worklet";
      if (!success) return;
      const spring = scaleSpringConfig(
        { ...VIEWER_SPRING_CONFIG, reduceMotion: ReduceMotion.Never },
        animationSpeedSv.get(),
      );
      if (scale.get() > 1.05) {
        scale.set(withSpring(VIEWER_MIN_SCALE, spring));
        tx.set(withSpring(0, spring));
        ty.set(withSpring(0, spring));
        return;
      }
      const nextPan = computeFocalZoomTranslation({
        focalX: event.x,
        focalY: event.y,
        viewportWidth: viewportWidthSv.get(),
        viewportHeight: viewportHeightSv.get(),
        contentWidth: containW.get(),
        contentHeight: containH.get(),
        currentScale: scale.get(),
        targetScale: VIEWER_DOUBLE_TAP_SCALE,
        currentTx: tx.get(),
        currentTy: ty.get(),
      });
      scale.set(withSpring(VIEWER_DOUBLE_TAP_SCALE, spring));
      tx.set(withSpring(nextPan.x, spring));
      ty.set(withSpring(nextPan.y, spring));
    });

  const singleTapGesture = createTapGesture()
    .hitSlop(tapHitSlop)
    .numberOfTaps(1)
    .maxDuration(250)
    .maxDeltaX(10)
    .maxDeltaY(10)
    .onEnd((_event, success) => {
      "worklet";
      if (success) runOnJS(toggleChrome)();
    });

  const composedGesture = createSimultaneousGesture(
    pinchGesture,
    panGesture,
    createExclusiveGesture(doubleTapGesture, singleTapGesture),
  );

  const backdropAnimatedStyle = useAnimatedStyle(() => {
    const dragState = computeVerticalDragState(dismissY.get(), viewportHeightSv.get());
    return {
      opacity: backdropProgress.get() * dragState.backdropOpacity,
    };
  });

  const activeClipStyle = useAnimatedStyle(() => {
    const progress = openProgress.get();
    if (progress <= 0.001) {
      return {
        position: "absolute",
        left: 0,
        top: 0,
        width: viewportWidthSv.get(),
        height: viewportHeightSv.get(),
        borderRadius: 0,
        overflow: "visible",
        opacity: 0,
      };
    }
    if (hasThumbnailMorph.get() && isMorphing.get()) {
      const frame = computeThumbnailFrame({
        thumbnailRect: {
          x: thumbX.get(),
          y: thumbY.get(),
          width: thumbW.get(),
          height: thumbH.get(),
        },
        containRect: {
          x: containX.get(),
          y: containY.get(),
          width: containW.get(),
          height: containH.get(),
        },
        progress,
        thumbnailCornerRadius: VIEWER_THUMBNAIL_CORNER_RADIUS,
      });
      return {
        position: "absolute",
        left: frame.x,
        top: frame.y,
        width: frame.width,
        height: frame.height,
        borderRadius: frame.borderRadius,
        overflow: "hidden",
        opacity: 1,
      };
    }
    return {
      position: "absolute",
      left: 0,
      top: 0,
      width: viewportWidthSv.get(),
      height: viewportHeightSv.get(),
      borderRadius: 0,
      overflow: "visible",
      opacity: hasThumbnailMorph.get() ? 1 : progress,
    };
  });

  const activeContentStyle = useAnimatedStyle(() => {
    const progress = openProgress.get();
    if (hasThumbnailMorph.get() && isMorphing.get()) {
      const frame = computeThumbnailFrame({
        thumbnailRect: {
          x: thumbX.get(),
          y: thumbY.get(),
          width: thumbW.get(),
          height: thumbH.get(),
        },
        containRect: {
          x: containX.get(),
          y: containY.get(),
          width: containW.get(),
          height: containH.get(),
        },
        progress,
        thumbnailCornerRadius: VIEWER_THUMBNAIL_CORNER_RADIUS,
      });
      return {
        width: imageW.get(),
        height: imageH.get(),
        transform: [{ scale: (frame.imageScale * containW.get()) / Math.max(imageW.get(), 1) }],
      };
    }
    const dragState = computeVerticalDragState(dismissY.get(), viewportHeightSv.get());
    const fallbackScale =
      hasThumbnailMorph.get() || reduceMotionSv.get()
        ? 1
        : VIEWER_FALLBACK_SCALE + (1 - VIEWER_FALLBACK_SCALE) * progress;
    return {
      width: containW.get(),
      height: containH.get(),
      transform: [
        { translateX: tx.get() + dismissX.get() },
        { translateY: ty.get() + dismissY.get() },
        { scale: scale.get() * dragState.scale * fallbackScale },
      ],
    };
  });

  const headerAnimatedStyle = useAnimatedStyle(() => {
    const dragFade = clamp(1 - Math.abs(dismissY.get()) / 48, 0, 1);
    return {
      opacity: chromeProgress.get() * openProgress.get() * dragFade,
      transform: [{ translateY: (1 - chromeProgress.get()) * -CHROME_SLIDE_DP }],
    };
  });

  const mountedIndices: number[] = [];
  for (let i = Math.max(0, currentIndex - 1); i <= Math.min(pageCount - 1, currentIndex + 1); i++) {
    mountedIndices.push(i);
  }

  return (
    <OverlayPortal>
      <View
        collapsable={false}
        accessibilityViewIsModal
        importantForAccessibility="yes"
        testID="android-image-viewer"
        style={StyleSheet.absoluteFill}
      >
        <T3GlassBackdropScopeView active={!closing && !isSwiping} style={StyleSheet.absoluteFill}>
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: VIEWER_BACKDROP_COLOR },
              backdropAnimatedStyle,
            ]}
          />

          <GestureDetector gesture={composedGesture}>
            <View collapsable={false} style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}>
              {mountedIndices.map((index) => {
                const item = images[index]!;
                const pageKey = item.key ?? String(index);
                const isActive = index === currentIndex;
                const itemNaturalSize = item.uri ? naturalSizes[item.uri] : undefined;
                const itemContainRect = isActive
                  ? activeContainRect
                  : computeContainRect(
                      viewportWidth,
                      viewportHeight,
                      itemNaturalSize?.width ?? 0,
                      itemNaturalSize?.height ?? 0,
                    );
                return (
                  <ViewerPageSlot
                    key={pageKey}
                    index={index}
                    image={item}
                    isActive={isActive}
                    viewportWidth={viewportWidth}
                    viewportHeight={viewportHeight}
                    contentWidth={itemContainRect.width}
                    contentHeight={itemContainRect.height}
                    pagerOffset={pagerOffset}
                    pagerDragX={pagerDragX}
                    viewportWidthSv={viewportWidthSv}
                    activeClipStyle={activeClipStyle}
                    activeContentStyle={activeContentStyle}
                    onNaturalSize={handleNaturalSize}
                    onRetryImage={onRetryImage}
                  />
                );
              })}
            </View>
          </GestureDetector>
        </T3GlassBackdropScopeView>

        <Animated.View
          collapsable={false}
          pointerEvents={chromeVisible && !closing ? "box-none" : "none"}
          testID="android-image-viewer-chrome"
          style={[
            {
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              zIndex: 10,
            },
            headerAnimatedStyle,
          ]}
        >
          {renderHeader({
            imageIndex: currentIndex,
            total: pageCount,
            onClose: () => requestClose("button"),
          })}
        </Animated.View>
      </View>
    </OverlayPortal>
  );
}
