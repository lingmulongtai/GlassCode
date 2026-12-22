import { useIsFocused } from "@react-navigation/native";
import IconBolt from "@tabler/icons-react-native/IconBolt";
import IconBoltFilled from "@tabler/icons-react-native/IconBoltFilled";
import IconBoltOff from "@tabler/icons-react-native/IconBoltOff";
import IconCameraRotate from "@tabler/icons-react-native/IconCameraRotate";
import { fitImageAttachmentSize } from "@t3tools/client-runtime/image-attachment-size";
import { Camera, CameraView, type CameraType } from "expo-camera";
import * as Haptics from "expo-haptics";
import type { ImageManipulatorContext, ImageRef } from "expo-image-manipulator";
import type { ImagePickerResult } from "expo-image-picker";
import { SymbolView as ExpoSymbolView } from "expo-symbols";
import { useGT } from "gt-react-native";
import { use, useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import { AppState, Dimensions, Linking, Platform, Pressable, StyleSheet, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { CameraPanel } from "../../components/ui/CameraPanel";
import * as Dialog from "../../components/ui/Dialog";
import { removeTemporaryCapture } from "../../lib/composerImages";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";

type Capture = {
  readonly maxVideoBytes: number;
  resolve: (result: ImagePickerResult | null) => boolean;
  reject: (error: unknown) => void;
};

type CameraFlashSetting = "off" | "auto" | "on";
type CameraCaptureMode = "photo" | "video";

const CAMERA_ZOOM_PRESETS = [
  { label: "1×", value: 0 },
  { label: "2×", value: 0.2 },
  { label: "3×", value: 0.45 },
] as const;

const FROSTED_PILL_BG = "rgba(10, 14, 22, 0.56)";
const FROSTED_PILL_BORDER = "rgba(255, 255, 255, 0.16)";
const ACTIVE_PILL_BG = "rgba(255, 255, 255, 0.92)";
const ACTIVE_PILL_TEXT = "#0A0E16";
const FLASH_ON_TINT = "#FFD60A";
const FLASH_ON_BG = "rgba(255, 214, 10, 0.22)";
const FLASH_ON_BORDER = "rgba(255, 214, 10, 0.52)";
const RECORDING_RED = "#FF3B30";

function nextCameraFlashMode(current: CameraFlashSetting): CameraFlashSetting {
  switch (current) {
    case "off":
      return "auto";
    case "auto":
      return "on";
    case "on":
      return "off";
  }
}

function formatRecordingDuration(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  const paddedSeconds = remainder < 10 ? `0${remainder}` : `${remainder}`;
  if (hours > 0) {
    const paddedMinutes = minutes < 10 ? `0${minutes}` : `${minutes}`;
    return `${hours}:${paddedMinutes}:${paddedSeconds}`;
  }
  return `${minutes}:${paddedSeconds}`;
}

export function useComposerCamera() {
  const gt = useGT();
  const pending = useRef<Capture | null>(null);
  const [capture, setCapture] = useState<Capture | null>(null);

  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const active = useIsFocused() && tabActive;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a retained screen can lose focus while permission or capture is pending
  useEffect(() => {
    if (!active) return;
    return () => {
      pending.current?.resolve(null);
    };
  }, [active]);

  const captureMedia = (maxVideoBytes: number) => {
    if (!active || pending.current) return Promise.resolve(null);
    const { promise, resolve, reject } = Promise.withResolvers<ImagePickerResult | null>();
    const request: Capture = {
      maxVideoBytes,
      resolve(result) {
        if (pending.current !== request) return false;
        pending.current = null;
        setCapture(null);
        resolve(result);
        return true;
      },
      reject(error) {
        if (pending.current !== request) return;
        pending.current = null;
        setCapture(null);
        reject(error);
      },
    };
    pending.current = request;
    const open = async () => {
      let permission = await Camera.getCameraPermissionsAsync();
      if (pending.current !== request) return;
      if (!permission.granted && permission.canAskAgain) {
        permission = await Camera.requestCameraPermissionsAsync();
      }
      if (pending.current !== request) return;
      if (permission.granted) {
        void KeyboardController.dismiss();
        setCapture(request);
        return;
      }
      request.resolve(null);
      if (!permission.canAskAgain) {
        Dialog.alert(
          gt`Camera access needed`,
          gt`Camera access was denied for this app. Open Settings to enable it.`,
          [
            { text: gt`Cancel`, style: "cancel" },
            { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
          ],
        );
      }
    };
    void open().catch(request.reject);
    return promise;
  };

  return { camera: capture && <ComposerCamera request={capture} />, captureMedia };
}

async function capturePhoto(camera: CameraView, previewRatio: number) {
  if (Platform.OS !== "android") return camera.takePictureAsync({ quality: 0.9 });

  // Expo crops on iOS. Android's CameraX fills the preview but returns the whole sensor frame.
  const screen = Dimensions.get("screen");
  const landscapeScreen = screen.width > screen.height;
  const photo = await camera.takePictureAsync({ pictureRef: true });
  let edit: ImageManipulatorContext | undefined;
  let framed: ImageRef | undefined;
  try {
    const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
    // CameraX rotates the photo with the phone even when the display is locked.
    const landscapePhoto = photo.width > photo.height;
    const ratio = landscapePhoto === landscapeScreen ? previewRatio : 1 / previewRatio;
    const width = Math.max(1, Math.min(photo.width, Math.round(photo.height * ratio)));
    const height = Math.max(1, Math.min(photo.height, Math.round(photo.width / ratio)));
    edit = ImageManipulator.manipulate(photo);
    edit.crop({
      originX: Math.floor((photo.width - width) / 2),
      originY: Math.floor((photo.height - height) / 2),
      width,
      height,
    });
    const size = fitImageAttachmentSize({ width, height });
    if (size) edit.resize(size);
    framed = await edit.renderAsync();
    return await framed.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
  } finally {
    framed?.release();
    edit?.release();
    photo.release();
  }
}

type CameraPhase =
  | "starting"
  | "ready"
  | "capturing"
  | "permission"
  | "openingVideo"
  | "cancelOpening"
  | "startingRecorder"
  | "recording"
  | "stopping";

type CameraPhaseEvent =
  | "photoReady"
  | "tap"
  | "hold"
  | "granted"
  | "release"
  | "videoReady"
  | "progress"
  | "flip";

function transitionCameraPhase(phase: CameraPhase, event: CameraPhaseEvent): CameraPhase {
  switch (event) {
    case "photoReady":
      return phase === "starting" ? "ready" : phase;
    case "tap":
      return phase === "ready" ? "capturing" : phase;
    case "hold":
      return phase === "ready" ? "permission" : phase;
    case "granted":
      return phase === "permission" ? "openingVideo" : phase;
    case "videoReady":
      if (phase === "cancelOpening") return "starting";
      return phase === "openingVideo" ? "startingRecorder" : phase;
    case "progress":
      return phase === "startingRecorder" ? "recording" : phase;
    case "flip":
      return phase === "ready" ? "starting" : phase;
    case "release":
      if (phase === "permission") return "ready";
      // Finish switching modes even if grant and release arrive in the same render.
      if (phase === "openingVideo") return "cancelOpening";
      if (phase === "startingRecorder") return "starting";
      return phase === "recording" ? "stopping" : phase;
  }
}

function FlashIcon({ mode }: { readonly mode: CameraFlashSetting }) {
  if (Platform.OS === "ios") {
    const symbolName =
      mode === "off" ? "bolt.slash" : mode === "auto" ? "bolt.badge.a.fill" : "bolt.fill";
    const tintColor =
      mode === "on" ? FLASH_ON_TINT : mode === "auto" ? "#FFFFFF" : "rgba(255, 255, 255, 0.85)";
    return (
      <ExpoSymbolView
        name={symbolName}
        size={20}
        weight="medium"
        tintColor={tintColor}
        type="monochrome"
      />
    );
  }

  if (mode === "off") {
    return <IconBoltOff size={20} color="rgba(255, 255, 255, 0.85)" strokeWidth={2} />;
  }
  if (mode === "on") {
    return <IconBoltFilled size={20} color={FLASH_ON_TINT} strokeWidth={2} />;
  }
  return (
    <View className="items-center justify-center">
      <IconBolt size={20} color="#FFFFFF" strokeWidth={2} />
      <AppText
        className="font-t3-semibold"
        style={{
          position: "absolute",
          right: -5,
          bottom: -4,
          fontSize: 9,
          lineHeight: 11,
          color: "#FFFFFF",
        }}
      >
        A
      </AppText>
    </View>
  );
}

function FlipCameraIcon() {
  if (Platform.OS === "ios") {
    return (
      <ExpoSymbolView
        name="arrow.triangle.2.circlepath.camera"
        size={22}
        weight="medium"
        tintColor="#FFFFFF"
        type="monochrome"
      />
    );
  }
  return <IconCameraRotate size={22} color="#FFFFFF" strokeWidth={2} />;
}

function triggerSelectionHaptic() {
  void Haptics.selectionAsync().catch(() => {});
}

function triggerImpactHaptic(style: Haptics.ImpactFeedbackStyle) {
  void Haptics.impactAsync(style).catch(() => {});
}

function ComposerCamera({ request }: { readonly request: Capture }) {
  const gt = useGT();
  const camera = useRef<CameraView>(null);
  const requestingMicrophone = useRef(false);
  const recordingTrigger = useRef<"hold" | "tap">("hold");
  const touch = useRef<{ id: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const previewRatio = useRef(0);
  const failedFacings = useRef<Set<CameraType>>(new Set());

  const [facing, setFacing] = useState<CameraType>("back");
  const [canFlip, setCanFlip] = useState(true);
  const [flash, setFlash] = useState<CameraFlashSetting>("off");
  const [zoom, setZoom] = useState<number>(CAMERA_ZOOM_PRESETS[0].value);
  const [captureMode, setCaptureMode] = useState<CameraCaptureMode>("photo");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [shutterPressed, setShutterPressed] = useState(false);
  const [phase, dispatch] = useReducer(transitionCameraPhase, "starting");

  const canRecord = request.maxVideoBytes > 0;
  const activeMode: CameraCaptureMode = canRecord ? captureMode : "photo";
  const recording = phase === "startingRecorder" || phase === "recording";
  const video =
    phase === "openingVideo" || phase === "cancelOpening" || recording || phase === "stopping";
  const showRecordingPill = recording || phase === "stopping";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Expo can return a partial movie as soon as iOS becomes inactive.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (requestingMicrophone.current) return;
      if (state === "background" || (state === "inactive" && video)) request.resolve(null);
    });
    return () => {
      clearTimeout(touch.current?.timer);
      subscription.remove();
    };
  }, [request, video]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a microphone prompt can outlive the gesture that requested it.
  useEffect(() => {
    if (phase !== "permission") return;
    let current = true;
    const authorize = async () => {
      const permission = await Camera.getMicrophonePermissionsAsync();
      if (!current) return;
      if (permission.granted) return dispatch("granted");
      // Android's permission activity backgrounds the app and interrupts a hold gesture.
      let result = permission;
      if (permission.canAskAgain) {
        requestingMicrophone.current = true;
        result = await Camera.requestMicrophonePermissionsAsync().finally(() => {
          requestingMicrophone.current = false;
        });
      }
      if (!current) return;
      if (result.granted && recordingTrigger.current === "tap") {
        dispatch("granted");
        return;
      }
      dispatch("release");
      if (!result.granted && !result.canAskAgain && request.resolve(null)) {
        Dialog.alert(
          gt`Microphone access`,
          gt`Allow microphone access in Settings to record video with sound.`,
          [
            { text: gt`Cancel`, style: "cancel" },
            { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
          ],
        );
      }
    };
    void authorize().catch(request.reject);
    return () => {
      current = false;
    };
  }, [gt, phase, request]);

  const savingClip = useEffectEvent(() => phase === "stopping");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the native recording alive only while recording is active.
  useEffect(() => {
    const recorder = camera.current;
    if (!recording || !recorder) return;
    let discarded = false;
    const record = async () => {
      const clip = await recorder.recordAsync({
        progressUpdateInterval: 0.1,
        // The container still needs room for metadata after the recorder reaches the limit.
        maxFileSize: Math.max(1, Math.floor(request.maxVideoBytes * 0.95)),
      });
      if (discarded) {
        if (clip) await removeTemporaryCapture(clip.uri);
        return;
      }
      if (!clip) return request.resolve(null);
      const mov = clip.uri.toLowerCase().endsWith(".mov");
      const accepted = request.resolve({
        canceled: false,
        assets: [
          {
            uri: clip.uri,
            type: "video",
            width: 0,
            height: 0,
            mimeType: mov ? "video/quicktime" : "video/mp4",
            fileName: mov ? "video.mov" : "video.mp4",
          },
        ],
      });
      if (!accepted) await removeTemporaryCapture(clip.uri);
    };
    void record().catch((error) => {
      if (!discarded) request.reject(error);
    });
    return () => {
      discarded = !savingClip();
      recorder.stopRecording();
    };
  }, [recording, request]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- CameraX can stay pending without sending Expo a mount error.
  useEffect(() => {
    if (phase === "ready" || phase === "permission" || phase === "recording") return;
    const timeout = setTimeout(() => {
      request.reject(new Error(`Timed out during ${phase} on the ${facing} camera`));
    }, 15_000);
    return () => clearTimeout(timeout);
  }, [facing, phase, request]);

  const close = () => {
    clearTimeout(touch.current?.timer);
    touch.current = null;
    request.resolve(null);
  };

  const shoot = async () => {
    if (
      phase !== "ready" ||
      !camera.current ||
      (Platform.OS === "android" && !previewRatio.current)
    ) {
      return;
    }
    triggerImpactHaptic(Haptics.ImpactFeedbackStyle.Light);
    dispatch("tap");
    try {
      const { uri, width, height } = await capturePhoto(camera.current, previewRatio.current);
      const accepted = request.resolve({
        canceled: false,
        assets: [
          { uri, width, height, type: "image", mimeType: "image/jpeg", fileName: "photo.jpg" },
        ],
      });
      if (!accepted) await removeTemporaryCapture(uri);
    } catch (error) {
      request.reject(error);
    }
  };

  const startVideoRecording = (trigger: "hold" | "tap") => {
    if (!canRecord || phase !== "ready") return;
    recordingTrigger.current = trigger;
    setRecordingSeconds(0);
    triggerImpactHaptic(Haptics.ImpactFeedbackStyle.Medium);
    dispatch("hold");
  };

  const stopVideoRecording = () => {
    if (
      phase !== "recording" &&
      phase !== "startingRecorder" &&
      phase !== "openingVideo" &&
      phase !== "permission"
    ) {
      return;
    }
    if (phase === "recording") {
      triggerImpactHaptic(Haptics.ImpactFeedbackStyle.Light);
    }
    dispatch("release");
  };

  const flipCamera = () => {
    if (phase !== "ready" || !canFlip) return;
    clearTimeout(touch.current?.timer);
    touch.current = null;
    setShutterPressed(false);
    triggerImpactHaptic(Haptics.ImpactFeedbackStyle.Light);
    dispatch("flip");
    setFacing((current) => (current === "back" ? "front" : "back"));
    setFlash("off");
    setZoom(CAMERA_ZOOM_PRESETS[0].value);
  };

  const cycleFlash = () => {
    if (phase !== "ready" || facing === "front") return;
    triggerSelectionHaptic();
    setFlash((current) => nextCameraFlashMode(current));
  };

  const selectZoom = (nextZoom: number) => {
    if (phase !== "ready" && phase !== "recording") return;
    if (zoom === nextZoom) return;
    triggerSelectionHaptic();
    setZoom(nextZoom);
  };

  const selectMode = (nextMode: CameraCaptureMode) => {
    if (!canRecord || phase !== "ready" || captureMode === nextMode) return;
    clearTimeout(touch.current?.timer);
    touch.current = null;
    setShutterPressed(false);
    triggerSelectionHaptic();
    setCaptureMode(nextMode);
  };

  const flashAccessibilityLabel =
    flash === "off" ? gt`Flash off` : flash === "auto" ? gt`Flash auto` : gt`Flash on`;

  const shutterDisabled =
    phase === "starting" ||
    phase === "capturing" ||
    phase === "stopping" ||
    phase === "cancelOpening";

  const usesHoldGesture = activeMode === "photo" && canRecord;

  const shutterAccessibilityLabel = recording
    ? gt`Stop recording video`
    : activeMode === "video"
      ? gt`Record video`
      : canRecord
        ? gt`Tap for a photo or hold to record video with sound`
        : gt`Take Photo`;

  const topBar = (
    <View pointerEvents="box-none" className="min-h-[44px] flex-row items-center justify-between">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Close`}
        onPress={close}
        style={({ pressed }) => [styles.roundControl, pressed && styles.controlPressed]}
      >
        <SymbolView
          name="xmark"
          size={18}
          weight="semibold"
          tintColor="#FFFFFF"
          type="monochrome"
        />
      </Pressable>

      <View pointerEvents="none" className="flex-1 items-center justify-center px-3">
        {showRecordingPill ? (
          <View
            accessibilityLiveRegion="polite"
            accessibilityLabel={gt`Recording video`}
            style={styles.recordingPill}
          >
            <View style={styles.recordingDot} />
            <AppText className="font-t3-semibold" style={styles.recordingTimerText}>
              {formatRecordingDuration(recordingSeconds)}
            </AppText>
          </View>
        ) : null}
      </View>

      {facing === "back" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={flashAccessibilityLabel}
          accessibilityState={{ disabled: phase !== "ready" }}
          disabled={phase !== "ready"}
          onPress={cycleFlash}
          style={({ pressed }) => [
            styles.roundControl,
            flash === "on" && styles.flashOnControl,
            phase !== "ready" && styles.controlDisabled,
            pressed && styles.controlPressed,
          ]}
        >
          <FlashIcon mode={flash} />
        </Pressable>
      ) : (
        <View style={styles.topBarSpacer} />
      )}
    </View>
  );

  const bottomBar = (
    <View pointerEvents="box-none" className="items-center gap-3">
      <View style={styles.segmentedCapsule}>
        {CAMERA_ZOOM_PRESETS.map((preset) => {
          const selected = zoom === preset.value;
          const zoomDisabled = phase !== "ready" && phase !== "recording";
          return (
            <Pressable
              key={preset.label}
              accessibilityRole="button"
              accessibilityLabel={gt`Zoom ${{ level: preset.label }}`}
              accessibilityState={{ selected, disabled: zoomDisabled }}
              disabled={zoomDisabled}
              hitSlop={6}
              onPress={() => selectZoom(preset.value)}
              style={({ pressed }) => [
                styles.zoomOption,
                selected && styles.activeSegment,
                zoomDisabled && styles.controlDisabled,
                pressed && !selected && styles.controlPressed,
              ]}
            >
              <AppText
                className="font-t3-semibold"
                style={[styles.segmentText, selected && styles.activeSegmentText]}
              >
                {preset.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      {canRecord ? (
        <View
          accessibilityRole="tablist"
          style={[styles.segmentedCapsule, phase !== "ready" && styles.controlDisabled]}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeMode === "photo", disabled: phase !== "ready" }}
            disabled={phase !== "ready"}
            hitSlop={5}
            onPress={() => selectMode("photo")}
            style={({ pressed }) => [
              styles.modeOption,
              activeMode === "photo" && styles.activeSegment,
              pressed && activeMode !== "photo" && styles.controlPressed,
            ]}
          >
            <AppText
              className="font-t3-semibold"
              style={[styles.segmentText, activeMode === "photo" && styles.activeSegmentText]}
            >
              {gt({ context: "camera capture mode" })`Photo`}
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeMode === "video", disabled: phase !== "ready" }}
            disabled={phase !== "ready"}
            hitSlop={5}
            onPress={() => selectMode("video")}
            style={({ pressed }) => [
              styles.modeOption,
              activeMode === "video" && styles.activeSegment,
              pressed && activeMode !== "video" && styles.controlPressed,
            ]}
          >
            <AppText
              className="font-t3-semibold"
              style={[styles.segmentText, activeMode === "video" && styles.activeSegmentText]}
            >
              {gt`Video`}
            </AppText>
          </Pressable>
        </View>
      ) : null}

      <View
        pointerEvents="box-none"
        className="w-full flex-row items-center justify-between px-4 pt-1"
      >
        <View style={styles.shutterSideSlot} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shutterAccessibilityLabel}
          accessibilityState={{ disabled: shutterDisabled }}
          accessibilityActions={
            canRecord && phase === "ready"
              ? [{ name: "startVideo", label: gt`Record video` }]
              : recording
                ? [{ name: "stopVideo", label: gt`Stop recording video` }]
                : undefined
          }
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "startVideo" && canRecord) {
              startVideoRecording("tap");
            }
            if (nativeEvent.actionName === "stopVideo" && recording) {
              stopVideoRecording();
            }
          }}
          disabled={shutterDisabled}
          onPressIn={() => {
            if (!usesHoldGesture) setShutterPressed(true);
          }}
          onPressOut={() => {
            if (!usesHoldGesture) setShutterPressed(false);
          }}
          onTouchStart={({ nativeEvent }) => {
            if (!usesHoldGesture || nativeEvent.touches.length !== 1) return;
            if (phase === "recording") {
              setShutterPressed(true);
              touch.current = { id: nativeEvent.identifier };
              return;
            }
            if (phase !== "ready") return;
            setShutterPressed(true);
            // Pressable cancels a long press after 10 points of movement, even inside the shutter.
            const id = nativeEvent.identifier;
            const timer = setTimeout(() => {
              touch.current = { id };
              startVideoRecording("hold");
            }, 400);
            touch.current = { id, timer };
          }}
          onTouchMove={({ nativeEvent }) => {
            if (!usesHoldGesture) return;
            const press = touch.current;
            if (press?.timer === undefined) return;
            const point = nativeEvent.touches.find((item) => item.identifier === press.id);
            if (!point) return;
            const { locationX: x, locationY: y } = point;
            if (x < 0 || y < 0 || x >= 80 || y >= 80) {
              clearTimeout(press.timer);
              touch.current = null;
              setShutterPressed(false);
            }
          }}
          onTouchEnd={({ nativeEvent }) => {
            if (!usesHoldGesture) return;
            const press = touch.current;
            if (!press || !nativeEvent.changedTouches.some((item) => item.identifier === press.id))
              return;
            touch.current = null;
            setShutterPressed(false);
            if (press.timer !== undefined) {
              clearTimeout(press.timer);
              void shoot();
            } else {
              stopVideoRecording();
            }
          }}
          onTouchCancel={() => {
            if (!usesHoldGesture) return;
            const press = touch.current;
            touch.current = null;
            setShutterPressed(false);
            clearTimeout(press?.timer);
            if (press && press.timer === undefined && video) close();
            else dispatch("release");
          }}
          onPress={({ nativeEvent }) => {
            // Accessibility activation has no touches. In photo hold mode, real touches run via onTouch*.
            if (usesHoldGesture && "touches" in nativeEvent) return;
            if (recording || phase === "openingVideo" || phase === "permission") {
              stopVideoRecording();
            } else if (activeMode === "video") {
              startVideoRecording("tap");
            } else {
              void shoot();
            }
          }}
          style={[
            styles.shutterRing,
            shutterDisabled && styles.controlDisabled,
            shutterPressed && styles.shutterPressed,
          ]}
        >
          <View
            pointerEvents="none"
            style={
              recording
                ? styles.shutterStopSquare
                : activeMode === "video"
                  ? styles.shutterVideoCircle
                  : styles.shutterPhotoCircle
            }
          />
        </Pressable>

        <View style={styles.shutterSideSlot}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Switch camera`}
            accessibilityState={{ disabled: phase !== "ready" || !canFlip }}
            disabled={phase !== "ready" || !canFlip}
            onPress={flipCamera}
            style={({ pressed }) => [
              styles.flipButton,
              (phase !== "ready" || !canFlip) && styles.controlDisabled,
              pressed && styles.controlPressed,
            ]}
          >
            <FlipCameraIcon />
          </Pressable>
        </View>
      </View>
    </View>
  );

  return (
    <CameraPanel
      onClose={close}
      topBar={topBar}
      bottomBar={bottomBar}
      preview={
        <CameraView
          ref={camera}
          // Android unbinds all cameras when a view is destroyed, so keep one native view and let
          // prop updates recreate the CameraX binding. iOS only signals ready on mount.
          key={Platform.OS === "ios" ? `${facing}:${video ? "video" : "picture"}` : "camera"}
          mode={video ? "video" : "picture"}
          mute={false}
          videoQuality="720p"
          facing={facing}
          flash={facing === "back" ? flash : "off"}
          enableTorch={facing === "back" && flash === "on" && recording}
          zoom={zoom}
          responsiveOrientationWhenOrientationLocked
          onLayout={({ nativeEvent: { layout } }) => {
            previewRatio.current = layout.height > 0 ? layout.width / layout.height : 0;
          }}
          style={StyleSheet.absoluteFill}
          onCameraReady={() => {
            if (video) setRecordingSeconds(0);
            dispatch(video ? "videoReady" : "photoReady");
          }}
          onRecordingProgress={({ duration }) => {
            // Camera readiness can precede the first frame by hundreds of milliseconds.
            if (phase === "startingRecorder" && duration > 0) dispatch("progress");
            const wholeSeconds = Math.max(0, Math.floor(duration));
            setRecordingSeconds((current) => (current === wholeSeconds ? current : wholeSeconds));
          }}
          onMountError={(error) => {
            failedFacings.current.add(facing);
            const fallbackFacing: CameraType = facing === "back" ? "front" : "back";
            if (phase === "starting" && !failedFacings.current.has(fallbackFacing)) {
              setCanFlip(false);
              setFlash("off");
              setZoom(CAMERA_ZOOM_PRESETS[0].value);
              setFacing(fallbackFacing);
            } else {
              request.reject(error);
            }
          }}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  roundControl: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: FROSTED_PILL_BG,
    borderWidth: 1,
    borderColor: FROSTED_PILL_BORDER,
  },
  flashOnControl: {
    backgroundColor: FLASH_ON_BG,
    borderColor: FLASH_ON_BORDER,
  },
  topBarSpacer: {
    width: 44,
    height: 44,
  },
  recordingPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(10, 14, 22, 0.74)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.18)",
  },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: RECORDING_RED,
  },
  recordingTimerText: {
    color: "#FFFFFF",
    fontSize: 14,
    lineHeight: 18,
    fontVariant: ["tabular-nums"],
  },
  segmentedCapsule: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    padding: 3,
    borderRadius: 999,
    backgroundColor: FROSTED_PILL_BG,
    borderWidth: 1,
    borderColor: FROSTED_PILL_BORDER,
  },
  zoomOption: {
    minWidth: 42,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  modeOption: {
    minWidth: 74,
    height: 34,
    paddingHorizontal: 16,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  activeSegment: {
    backgroundColor: ACTIVE_PILL_BG,
  },
  segmentText: {
    color: "rgba(255, 255, 255, 0.88)",
    fontSize: 13,
    lineHeight: 17,
  },
  activeSegmentText: {
    color: ACTIVE_PILL_TEXT,
  },
  shutterSideSlot: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  flipButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: FROSTED_PILL_BG,
    borderWidth: 1,
    borderColor: FROSTED_PILL_BORDER,
  },
  shutterRing: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 4,
    borderColor: "#FFFFFF",
    backgroundColor: "rgba(0, 0, 0, 0.24)",
    alignItems: "center",
    justifyContent: "center",
  },
  shutterPressed: {
    transform: [{ scale: 0.92 }],
  },
  shutterPhotoCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#FFFFFF",
  },
  shutterVideoCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: RECORDING_RED,
  },
  shutterStopSquare: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: RECORDING_RED,
  },
  controlPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.94 }],
  },
  controlDisabled: {
    opacity: 0.45,
  },
});
