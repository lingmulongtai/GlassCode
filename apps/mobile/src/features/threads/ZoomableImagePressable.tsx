import { useEffectEvent, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";

const MAX_INLINE_ZOOM = 6;
// Below UIScrollView's drag hysteresis, so a zoomed pan wins over the feed scroll.
const ZOOMED_PAN_MIN_DISTANCE = 5;

type Zoom = { readonly scale: number; readonly x: number; readonly y: number };
type Size = { readonly width: number; readonly height: number };

const FIT: Zoom = { scale: 1, x: 0, y: 0 };

/** Keeps the scaled content covering the frame: translation is about the frame center. */
function clampZoom(zoom: Zoom, size: Size): Zoom {
  "worklet";
  const scale = Math.min(Math.max(zoom.scale, 1), MAX_INLINE_ZOOM);
  const maxX = ((scale - 1) * size.width) / 2;
  const maxY = ((scale - 1) * size.height) / 2;
  return {
    scale,
    x: Math.min(Math.max(zoom.x, -maxX), maxX),
    y: Math.min(Math.max(zoom.y, -maxY), maxY),
  };
}

type ZoomableImagePressableProps = Omit<ComponentProps<typeof Pressable>, "children"> & {
  readonly children: ReactNode;
};

/**
 * Inline chat image that pinch-zooms in place on iOS. Key it by image source so a
 * new source starts at fit; ordinary rerenders keep the zoom and offset.
 */
export function ZoomableImagePressable(props: ZoomableImagePressableProps) {
  if (Platform.OS !== "ios") return <Pressable {...props} />;
  return <IosZoomableImagePressable {...props} />;
}

type GestureScratch = {
  readonly width: number;
  readonly height: number;
  readonly pinching: boolean;
  readonly pinchZoom: Zoom;
  readonly focalX: number;
  readonly focalY: number;
  readonly pinchScale: number;
  readonly pointers: number;
  readonly panZoom: Zoom;
  readonly panStartX: number;
  readonly panStartY: number;
};

const INITIAL_SCRATCH: GestureScratch = {
  width: 0,
  height: 0,
  pinching: false,
  pinchZoom: FIT,
  focalX: 0,
  focalY: 0,
  pinchScale: 1,
  pointers: 0,
  panZoom: FIT,
  panStartX: 0,
  panStartY: 0,
};

function IosZoomableImagePressable({
  children,
  onTouchStart,
  onPress,
  onLayout,
  ...pressableProps
}: ZoomableImagePressableProps) {
  const gestured = useRef(false);
  const layoutSize = useRef<Size | null>(null);
  // Keep GestureDetector mounted from Frame 0 so the first pinch succeeds without remounting
  // the child image, while packing all UI-thread gesture scratchpad fields into a single
  // SharedValue (2 SharedValues total per image instead of 5).
  const zoom = useSharedValue(FIT);
  const scratch = useSharedValue<GestureScratch>(INITIAL_SCRATCH);

  const markGestured = useEffectEvent(() => {
    gestured.current = true;
  });
  const [gesture] = useState(() => {
    // Focal points arrive in the untransformed frame; the transform is about its center.
    const pinch = Gesture.Pinch()
      .onStart((event) => {
        const current = scratch.get();
        scratch.set({
          ...current,
          pinching: true,
          pinchZoom: zoom.get(),
          focalX: event.focalX - current.width / 2,
          focalY: event.focalY - current.height / 2,
          pinchScale: event.scale,
          pointers: event.numberOfPointers,
        });
        runOnJS(markGestured)();
      })
      .onUpdate((event) => {
        const current = scratch.get();
        const focalX = event.focalX - current.width / 2;
        const focalY = event.focalY - current.height / 2;
        if (event.numberOfPointers !== current.pointers) {
          // A lifted or added finger jumps the focal point; continue from here instead.
          scratch.set({
            ...current,
            pinchZoom: zoom.get(),
            focalX,
            focalY,
            pinchScale: event.scale,
            pointers: event.numberOfPointers,
          });
          return;
        }
        const scale = Math.min(
          Math.max((current.pinchZoom.scale * event.scale) / current.pinchScale, 1),
          MAX_INLINE_ZOOM,
        );
        // Keep the content point that started under the fingers under them.
        const contentX = (current.focalX - current.pinchZoom.x) / current.pinchZoom.scale;
        const contentY = (current.focalY - current.pinchZoom.y) / current.pinchZoom.scale;
        zoom.set(
          clampZoom(
            { scale, x: focalX - scale * contentX, y: focalY - scale * contentY },
            { width: current.width, height: current.height },
          ),
        );
      })
      .onFinalize(() => {
        const current = scratch.get();
        scratch.set({ ...current, panZoom: zoom.get(), pinching: false });
      });
    const pan = Gesture.Pan()
      .minDistance(ZOOMED_PAN_MIN_DISTANCE)
      .onTouchesDown((_event, manager) => {
        // At fit, a one-finger drag belongs to the feed.
        if (zoom.get().scale <= 1) manager.fail();
      })
      .onStart((event) => {
        const current = scratch.get();
        scratch.set({
          ...current,
          panZoom: zoom.get(),
          panStartX: event.translationX,
          panStartY: event.translationY,
        });
        runOnJS(markGestured)();
      })
      .onUpdate((event) => {
        const current = scratch.get();
        if (current.pinching) {
          // The pinch owns the transform; resume panning from wherever it leaves it.
          scratch.set({
            ...current,
            panZoom: zoom.get(),
            panStartX: event.translationX,
            panStartY: event.translationY,
          });
          return;
        }
        zoom.set(
          clampZoom(
            {
              scale: current.panZoom.scale,
              x: current.panZoom.x + event.translationX - current.panStartX,
              y: current.panZoom.y + event.translationY - current.panStartY,
            },
            { width: current.width, height: current.height },
          ),
        );
      });
    return Gesture.Simultaneous(pinch, pan);
  });
  const contentStyle = useAnimatedStyle(() => {
    const { scale, x, y } = zoom.get();
    return { transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });

  return (
    <GestureDetector gesture={gesture}>
      <Pressable
        {...pressableProps}
        onTouchStart={(event) => {
          gestured.current = event.nativeEvent.touches.length > 1;
          onTouchStart?.(event);
        }}
        onPress={(event) => {
          // Accessibility activation carries no touch identifier and no gesture.
          if (typeof event.nativeEvent.identifier === "number" && gestured.current) return;
          onPress?.(event);
        }}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          const previous = layoutSize.current;
          if (previous?.width !== width || previous?.height !== height) {
            // The old offsets no longer fit the new frame, so a resize starts over at fit.
            layoutSize.current = { width, height };
            const current = scratch.get();
            scratch.set({ ...current, width, height });
            zoom.set(FIT);
          }
          onLayout?.(event);
        }}
      >
        <Animated.View style={[StyleSheet.absoluteFill, contentStyle]}>{children}</Animated.View>
      </Pressable>
    </GestureDetector>
  );
}
