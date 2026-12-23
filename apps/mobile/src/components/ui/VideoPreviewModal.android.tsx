import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { videoMimeType } from "@t3tools/shared/video";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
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
const HAIRLINE_WIDTH = StyleSheet.hairlineWidth || 1;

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
  const [controlsVisible, setControlsVisible] = useState(true);
  const [externalInteractionNonce, setExternalInteractionNonce] = useState(0);
  const mediaActions = useMediaActions(playback.actionsSource, props.onRequestClose, {
    onAttachFile: props.onAttachFile,
  });
  const bumpHudInteraction = () => {
    setExternalInteractionNonce((value) => value + 1);
  };
  const saveToLibrary = mediaActions.actions.find(({ id }) => id === "save-to-library");
  const effectiveControlsVisible =
    playback.uri === null || playback.unavailable ? true : controlsVisible;
  const hudProgressSv = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels chrome fade animation cleanly on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(hudProgressSv);
    },
    [hudProgressSv],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes fullscreen header and action pill fade with the video HUD
  useEffect(() => {
    hudProgressSv.set(
      withTiming(effectiveControlsVisible ? 1 : 0, {
        duration: effectiveControlsVisible ? HUD_SHOW_DURATION_MS : HUD_HIDE_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [effectiveControlsVisible, hudProgressSv]);

  const topChromeStyle = useAnimatedStyle(() => ({
    opacity: hudProgressSv.value,
    transform: [{ translateY: (1 - hudProgressSv.value) * -6 }],
  }));

  const bottomChromeStyle = useAnimatedStyle(() => ({
    opacity: hudProgressSv.value,
    transform: [{ translateY: (1 - hudProgressSv.value) * 6 }],
  }));

  const bottomPillOffset = Math.max(insets.bottom, 12) + 8;
  const videoControlsBottomInset = bottomPillOffset + 54;

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      onRequestClose={props.onRequestClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View collapsable={false} className="flex-1 bg-black">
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

          <Animated.View
            collapsable={false}
            pointerEvents={effectiveControlsVisible ? "box-none" : "none"}
            importantForAccessibility={effectiveControlsVisible ? "auto" : "no-hide-descendants"}
            accessibilityElementsHidden={!effectiveControlsVisible}
            onTouchStart={bumpHudInteraction}
            style={[
              bottomChromeStyle,
              {
                position: "absolute",
                left: 16 + insets.left,
                right: 16 + insets.right,
                bottom: bottomPillOffset,
                alignItems: "center",
                gap: 8,
              },
            ]}
          >
            {playback.error ? (
              <View
                style={{
                  maxWidth: "100%",
                  borderRadius: 999,
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  backgroundColor: "rgba(18, 22, 34, 0.72)",
                  borderWidth: HAIRLINE_WIDTH,
                  borderColor: "rgba(255, 255, 255, 0.2)",
                }}
              >
                <AppText accessibilityRole="alert" className="text-center text-xs text-white">
                  {playback.error}
                </AppText>
              </View>
            ) : null}

            {saveToLibrary ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={saveToLibrary.title}
                accessibilityState={{
                  disabled: playback.uri === null || Boolean(saveToLibrary.disabled),
                  busy: mediaActions.saving,
                }}
                disabled={playback.uri === null || saveToLibrary.disabled}
                onPressIn={() => {
                  bumpHudInteraction();
                  triggerGlassSegmentTick();
                }}
                onPress={() => {
                  bumpHudInteraction();
                  saveToLibrary.run();
                }}
                className="active:opacity-80"
                style={{
                  minHeight: 40,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  paddingHorizontal: 18,
                  paddingVertical: 9,
                  borderRadius: 999,
                  backgroundColor: "rgba(18, 22, 34, 0.64)",
                  borderWidth: HAIRLINE_WIDTH,
                  borderColor: "rgba(255, 255, 255, 0.22)",
                  elevation: 4,
                  shadowColor: "#000000",
                  shadowOpacity: 0.28,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 4 },
                  opacity: playback.uri === null || saveToLibrary.disabled ? 0.5 : 1,
                }}
              >
                {mediaActions.saving ? (
                  <AppActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <SymbolView
                    name={mediaActions.saved ? "checkmark" : "tray.and.arrow.down"}
                    size={16}
                    tintColor="#ffffff"
                    type="monochrome"
                  />
                )}
                <AppText numberOfLines={1} className="font-t3-medium text-sm text-white">
                  {saveToLibrary.title}
                </AppText>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Save or share video`}
                accessibilityState={{
                  disabled: playback.uri === null || mediaActions.sharing,
                  busy: mediaActions.sharing,
                }}
                disabled={playback.uri === null || mediaActions.sharing}
                onPressIn={() => {
                  bumpHudInteraction();
                  triggerGlassSegmentTick();
                }}
                onPress={() => {
                  bumpHudInteraction();
                  mediaActions.share();
                }}
                className="active:opacity-80"
                style={{
                  minHeight: 40,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  paddingHorizontal: 18,
                  paddingVertical: 9,
                  borderRadius: 999,
                  backgroundColor: "rgba(18, 22, 34, 0.64)",
                  borderWidth: HAIRLINE_WIDTH,
                  borderColor: "rgba(255, 255, 255, 0.22)",
                  elevation: 4,
                  shadowColor: "#000000",
                  shadowOpacity: 0.28,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 4 },
                  opacity: playback.uri === null || mediaActions.sharing ? 0.5 : 1,
                }}
              >
                {mediaActions.sharing ? (
                  <AppActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <SymbolView
                    name="square.and.arrow.up"
                    size={16}
                    tintColor="#ffffff"
                    type="monochrome"
                  />
                )}
                <AppText numberOfLines={1} className="font-t3-medium text-sm text-white">
                  {mediaActions.sharing ? gt`Opening share sheet...` : gt`Save or share video`}
                </AppText>
              </Pressable>
            )}
          </Animated.View>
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
