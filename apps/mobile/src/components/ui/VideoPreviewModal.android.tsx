import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { videoMimeType } from "@t3tools/shared/video";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Modal, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleSpringConfig } from "../../lib/liquidGlass";
import { triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import {
  computeVideoDismissDragState,
  shouldDismissVideoVerticalDrag,
} from "../liquidGlassVideoControlsMath";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView } from "./AppSymbol";
import { useLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import { usePreviewPresentation, videoPreviewKey } from "../../lib/previewPresentation";
import { useMediaActions } from "../../state/mediaActions";
import { type AttachPreviewFile, type MediaActionsSource } from "../../lib/mediaActionsSource";
import {
  mediaVideoPreviewUri,
  mediaVideoThumbnailKey,
  type LocalVideoPreviewSource,
  type MediaVideoPreviewSource,
  type VideoPreviewSource,
} from "../../lib/videoPreviewSource";
import { useAssetUrlState, useRefreshAssetUrl } from "../../state/assets";
import { usePreparedConnection } from "../../state/session";
import { AppText } from "./AppText";
import { MediaPreviewHeader } from "../MediaPreviewHeader";
import { MediaVideoPlayer } from "../MediaVideoPlayer";

export type { VideoPreviewSource } from "../../lib/videoPreviewSource";

interface PlaybackState {
  readonly uri: string | null;
  readonly resolvePlaybackUri?: () => Promise<string | null>;
  readonly unavailable: boolean;
  readonly unavailableDetail?: string | undefined;
  readonly error: string | null;
  readonly actionsSource: MediaActionsSource | undefined;
}

function useMediaPlayback(source: MediaVideoPreviewSource): PlaybackState {
  const environmentId = "environmentId" in source ? source.environmentId : null;
  const resource = "resource" in source ? source.resource : null;
  const connection = usePreparedConnection(environmentId);
  const asset = useAssetUrlState(environmentId, resource);
  const gt = useGT();
  const refreshAssetUrl = useRefreshAssetUrl(environmentId, resource);
  const uri = mediaVideoPreviewUri(source, asset._tag === "Success" ? asset.url : null);
  return {
    uri,
    ...(resource !== null
      ? { resolvePlaybackUri: async () => mediaVideoPreviewUri(source, await refreshAssetUrl()) }
      : {}),
    unavailable:
      uri === null &&
      environmentId !== null &&
      (connection._tag === "None" || asset._tag === "Failure"),
    unavailableDetail:
      asset._tag === "Failure" && asset.reason === "missing-file-access"
        ? gt`This connection cannot read host files. Pair again with a new link to view it.`
        : undefined,
    error: null,
    actionsSource: source.actionsSource,
  };
}

function useLocalPlayback(source: LocalVideoPreviewSource): PlaybackState {
  const gt = useGT();
  const messages = useMessages();
  const { attachment } = source;
  const preview = useLocalAttachmentPreview(attachment);
  const { uri } = preview;
  const error = preview.error
    ? errorDisplayMessage(preview.error, messages) || gt`Could not load this video.`
    : null;
  const mimeType = videoMimeType(attachment) ?? attachment.mimeType;
  return {
    uri,
    unavailable: error !== null,
    error,
    actionsSource: uri === null ? undefined : { name: attachment.name, mimeType, uri },
  };
}

function MediaPreviewModal(props: {
  readonly source: MediaVideoPreviewSource;
  readonly onRequestClose: () => void;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}) {
  return (
    <OpenVideoPreviewModal
      name={props.source.name}
      thumbnailKey={mediaVideoThumbnailKey(props.source)}
      playback={useMediaPlayback(props.source)}
      onRequestClose={props.onRequestClose}
      onAttachFile={props.onAttachFile}
    />
  );
}

function LocalPreviewModal(props: {
  readonly source: LocalVideoPreviewSource;
  readonly onRequestClose: () => void;
}) {
  return (
    <OpenVideoPreviewModal
      name={props.source.attachment.name}
      thumbnailKey={`local:${props.source.attachment.id}`}
      playback={useLocalPlayback(props.source)}
      onRequestClose={props.onRequestClose}
    />
  );
}

const HUD_SHOW_DURATION_MS = 180;
const HUD_HIDE_DURATION_MS = 240;
const CONTENT_FIT_BADGE_DURATION_MS = 1100;
const HAIRLINE_WIDTH = StyleSheet.hairlineWidth || 1;
const DISMISS_SPRING = {
  damping: 30,
  stiffness: 320,
  mass: 0.88,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;

function OpenVideoPreviewModal(props: {
  readonly name: string;
  readonly thumbnailKey: string;
  readonly playback: PlaybackState;
  readonly onRequestClose: () => void;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}) {
  const gt = useGT();
  const { playback } = props;
  const insets = useSafeAreaInsets();
  const { height: viewportHeight } = useWindowDimensions();
  const animationSpeed = useAppAnimationSpeed();
  const [controlsVisible, setControlsVisible] = useState(true);
  const [externalInteractionNonce, setExternalInteractionNonce] = useState(0);
  const [contentFit, setContentFit] = useState<"contain" | "cover">("contain");
  const [fitBadge, setFitBadge] = useState<"contain" | "cover" | null>(null);
  const fitBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mediaActions = useMediaActions(playback.actionsSource, props.onRequestClose, {
    onAttachFile: props.onAttachFile,
  });
  const bumpHudInteraction = () => {
    setExternalInteractionNonce((value) => value + 1);
  };
  const effectiveControlsVisible =
    playback.uri === null || playback.unavailable ? true : controlsVisible;
  const hudProgressSv = useSharedValue(1);
  const dismissX = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const pinchHandledSv = useSharedValue(false);
  const viewportHeightSv = useSharedValue(Math.max(1, viewportHeight));
  const animationSpeedSv = useSharedValue(animationSpeed);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors viewport height and animation speed into UI-thread dismiss gesture
  useLayoutEffect(() => {
    viewportHeightSv.set(Math.max(1, viewportHeight));
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv, viewportHeight, viewportHeightSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels chrome animations and fit badge timer cleanly on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(hudProgressSv);
      cancelAnimation(dismissX);
      cancelAnimation(dismissY);
      if (fitBadgeTimerRef.current !== null) {
        clearTimeout(fitBadgeTimerRef.current);
        fitBadgeTimerRef.current = null;
      }
    },
    [dismissX, dismissY, hudProgressSv],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes fullscreen header fade with the video HUD
  useEffect(() => {
    hudProgressSv.set(
      withTiming(effectiveControlsVisible ? 1 : 0, {
        duration: effectiveControlsVisible ? HUD_SHOW_DURATION_MS : HUD_HIDE_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [effectiveControlsVisible, hudProgressSv]);

  const applyContentFit = useEffectEvent((nextFit: "contain" | "cover") => {
    setContentFit((current) => {
      if (current === nextFit) return current;
      triggerGlassSegmentTick();
      return nextFit;
    });
    setFitBadge(nextFit);
    if (fitBadgeTimerRef.current !== null) {
      clearTimeout(fitBadgeTimerRef.current);
    }
    fitBadgeTimerRef.current = setTimeout(() => {
      fitBadgeTimerRef.current = null;
      setFitBadge(null);
    }, CONTENT_FIT_BADGE_DURATION_MS);
  });

  const handleToggleContentFit = () => {
    applyContentFit(contentFit === "contain" ? "cover" : "contain");
  };

  const handleClose = useEffectEvent(props.onRequestClose);

  const [stageGesture] = useState(() => {
    const dismissPan = Gesture.Pan()
      .activeOffsetY([-18, 18])
      .failOffsetX([-20, 20])
      .maxPointers(1)
      .onUpdate((event) => {
        "worklet";
        dismissY.set(event.translationY);
        dismissX.set(event.translationX * 0.35);
      })
      .onFinalize((event) => {
        "worklet";
        if (shouldDismissVideoVerticalDrag(dismissY.get(), event.velocityY)) {
          runOnJS(handleClose)();
          return;
        }
        const spring = scaleSpringConfig(DISMISS_SPRING, animationSpeedSv.get());
        dismissX.set(withSpring(0, spring));
        dismissY.set(withSpring(0, spring));
      });

    const pinchFit = Gesture.Pinch()
      .onBegin(() => {
        "worklet";
        pinchHandledSv.set(false);
      })
      .onUpdate((event) => {
        "worklet";
        if (pinchHandledSv.get()) return;
        if (event.scale >= 1.16) {
          pinchHandledSv.set(true);
          runOnJS(applyContentFit)("cover");
        } else if (event.scale <= 0.86) {
          pinchHandledSv.set(true);
          runOnJS(applyContentFit)("contain");
        }
      });

    return Gesture.Simultaneous(dismissPan, pinchFit);
  });

  const backdropStyle = useAnimatedStyle(() => {
    const drag = computeVideoDismissDragState(dismissY.get(), viewportHeightSv.get());
    return { opacity: drag.backdropOpacity };
  });

  const stageStyle = useAnimatedStyle(() => {
    const drag = computeVideoDismissDragState(dismissY.get(), viewportHeightSv.get());
    return {
      transform: [
        { translateX: dismissX.get() },
        { translateY: dismissY.get() },
        { scale: drag.scale },
      ],
    };
  });

  const topChromeStyle = useAnimatedStyle(() => {
    const dragFade = Math.max(0, 1 - Math.abs(dismissY.get()) / 48);
    return {
      opacity: hudProgressSv.value * dragFade,
      transform: [{ translateY: (1 - hudProgressSv.value) * -6 }],
    };
  });

  const videoControlsBottomInset = Math.max(insets.bottom, 10);

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      presentationStyle="overFullScreen"
      onRequestClose={props.onRequestClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View collapsable={false} style={{ flex: 1 }}>
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: "#000000" }, backdropStyle]}
          />
          <GestureDetector gesture={stageGesture}>
            <Animated.View collapsable={false} style={[{ flex: 1 }, stageStyle]}>
              {playback.uri === null && !playback.unavailable ? (
                <View className="flex-1 items-center justify-center gap-3 px-6">
                  <AppActivityIndicator color="#ffffff" />
                  <AppText className="text-sm text-white">
                    <T>Loading video...</T>
                  </AppText>
                </View>
              ) : (
                <MediaVideoPlayer
                  uri={playback.uri}
                  resolvePlaybackUri={playback.resolvePlaybackUri}
                  name={props.name}
                  thumbnailKey={props.thumbnailKey}
                  unavailable={playback.unavailable}
                  unavailableDetail={playback.unavailableDetail}
                  paused={mediaActions.sharing}
                  borderRadius={0}
                  contentFit={contentFit}
                  onToggleContentFit={handleToggleContentFit}
                  controlsTopInset={insets.top + 60}
                  controlsLeftInset={insets.left}
                  controlsRightInset={insets.right}
                  controlsBottomInset={videoControlsBottomInset}
                  externalInteractionNonce={externalInteractionNonce}
                  onControlsVisibilityChange={setControlsVisible}
                  expanded
                  autoPlay
                />
              )}
            </Animated.View>
          </GestureDetector>

          {fitBadge !== null ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: insets.top + 64,
                left: 0,
                right: 0,
                alignItems: "center",
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  borderRadius: 999,
                  paddingHorizontal: 13,
                  paddingVertical: 6,
                  backgroundColor: "rgba(12, 16, 26, 0.78)",
                  borderWidth: HAIRLINE_WIDTH,
                  borderColor: "rgba(255, 255, 255, 0.26)",
                }}
              >
                <SymbolView
                  name={
                    fitBadge === "cover"
                      ? "rectangle.arrowtriangle.2.outward"
                      : "rectangle.arrowtriangle.2.inward"
                  }
                  size={13}
                  tintColor="#ffffff"
                  type="monochrome"
                />
                <AppText className="font-t3-medium text-xs text-white">
                  {fitBadge === "cover" ? gt`Fill screen` : gt`Fit to screen`}
                </AppText>
              </View>
            </View>
          ) : null}

          <Animated.View
            collapsable={false}
            pointerEvents={effectiveControlsVisible ? "box-none" : "none"}
            importantForAccessibility={effectiveControlsVisible ? "auto" : "no-hide-descendants"}
            accessibilityElementsHidden={!effectiveControlsVisible}
            onTouchStart={bumpHudInteraction}
            style={[
              topChromeStyle,
              {
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
              },
            ]}
          >
            <MediaPreviewHeader
              title={props.name}
              media={mediaActions}
              closeAccessibilityLabel={gt`Close video`}
              onClose={props.onRequestClose}
              topInset={insets.top}
              inModal
            />
          </Animated.View>

          {playback.error ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: 16 + insets.left,
                right: 16 + insets.right,
                bottom: videoControlsBottomInset + 96,
                alignItems: "center",
              }}
            >
              <View
                style={{
                  maxWidth: "100%",
                  borderRadius: 999,
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  backgroundColor: "rgba(18, 22, 34, 0.8)",
                  borderWidth: HAIRLINE_WIDTH,
                  borderColor: "rgba(255, 255, 255, 0.22)",
                }}
              >
                <AppText accessibilityRole="alert" className="text-center text-xs text-white">
                  {playback.error}
                </AppText>
              </View>
            </View>
          ) : null}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

export function VideoPreviewModal(props: {
  readonly source: VideoPreviewSource | null;
  readonly onRequestClose: () => void;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}) {
  usePreviewPresentation(
    props.source === null ? null : videoPreviewKey(props.source),
    props.onRequestClose,
  );
  const { source } = props;
  if (source === null) return null;
  return source.type === "local" ? (
    <LocalPreviewModal
      key={videoPreviewKey(source)}
      source={source}
      onRequestClose={props.onRequestClose}
    />
  ) : (
    <MediaPreviewModal
      key={videoPreviewKey(source)}
      source={source}
      onRequestClose={props.onRequestClose}
      onAttachFile={props.onAttachFile}
    />
  );
}
