import { MaskedView } from "@expo/ui/community/masked-view";
import { type ComponentRef, useId, useRef, useState } from "react";
import { Platform, ScrollView, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";

const MAX_TICKER_CHARS = 160;
const ANDROID_FADING_EDGE_LENGTH = 28;
const TICKER_TIMING = {
  duration: 180,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;

export function sliceLiveTranscriptTail(
  text: string,
  maxChars = MAX_TICKER_CHARS,
): {
  readonly displayText: string;
  readonly trimmed: boolean;
} {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) {
    return { displayText: normalized, trimmed: false };
  }
  return { displayText: normalized.slice(-maxChars), trimmed: true };
}

/**
 * Single-line live transcript ticker: newest words anchor to the right edge while older text
 * slides smoothly off to the left behind a fade mask. Uses native HWUI fadingEdgeLength on Android
 * to avoid MaskedView + SVG software bitmap compositing.
 */
export function LiveTranscriptTicker(props: { readonly text: string }) {
  const { displayText, trimmed } = sliceLiveTranscriptTail(props.text);
  if (Platform.OS === "android") {
    return <AndroidLiveTranscriptTicker displayText={displayText} trimmed={trimmed} />;
  }
  return <IosLiveTranscriptTicker displayText={displayText} trimmed={trimmed} />;
}

function AndroidLiveTranscriptTicker(props: {
  readonly displayText: string;
  readonly trimmed: boolean;
}) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const [overflows, setOverflows] = useState(false);
  const metricsRef = useRef({
    viewportWidth: 0,
    textWidth: 0,
    initialized: false,
    wasTrimmed: false,
  });

  const syncScroll = (nextViewportWidth: number, nextTextWidth: number) => {
    if (nextViewportWidth <= 0 || nextTextWidth <= 0) return;
    const prev = metricsRef.current;
    const nextOverflows = nextTextWidth > nextViewportWidth;
    setOverflows(nextOverflows);
    const delta = nextTextWidth - prev.textWidth;
    const scrollX = Math.max(0, nextTextWidth - nextViewportWidth);
    const jumpWithoutAnimation =
      !prev.initialized || (props.trimmed && (prev.wasTrimmed || delta < 0));
    if (nextTextWidth !== prev.textWidth || nextViewportWidth !== prev.viewportWidth) {
      scrollRef.current?.scrollTo({ x: scrollX, animated: !jumpWithoutAnimation });
    }
    metricsRef.current = {
      viewportWidth: nextViewportWidth,
      textWidth: nextTextWidth,
      initialized: true,
      wasTrimmed: props.trimmed,
    };
  };

  return (
    <View
      accessibilityLiveRegion="none"
      className="h-full min-w-0 flex-1 overflow-hidden"
      onLayout={(event) => {
        syncScroll(event.nativeEvent.layout.width, metricsRef.current.textWidth);
      }}
    >
      <ScrollView
        ref={scrollRef}
        horizontal
        scrollEnabled={false}
        showsHorizontalScrollIndicator={false}
        fadingEdgeLength={overflows ? ANDROID_FADING_EDGE_LENGTH : 0}
        pointerEvents="none"
        className="flex-1"
        contentContainerStyle={{
          alignItems: "center",
          minWidth: "100%",
          justifyContent: "flex-end",
        }}
      >
        <Text
          numberOfLines={1}
          className="text-xs font-t3-medium text-foreground"
          onLayout={(event) => {
            syncScroll(metricsRef.current.viewportWidth, event.nativeEvent.layout.width);
          }}
        >
          {props.displayText}
        </Text>
      </ScrollView>
    </View>
  );
}

function IosLiveTranscriptTicker(props: {
  readonly displayText: string;
  readonly trimmed: boolean;
}) {
  const gradientId = useId();
  const [overflows, setOverflows] = useState(false);
  const translateX = useSharedValue(0);
  const metricsRef = useRef({
    viewportWidth: 0,
    textWidth: 0,
    initialized: false,
    wasTrimmed: false,
  });

  const syncPosition = (nextViewportWidth: number, nextTextWidth: number) => {
    if (nextViewportWidth <= 0 || nextTextWidth <= 0) return;
    const targetX = nextViewportWidth - nextTextWidth;
    const prev = metricsRef.current;
    const nextOverflows = nextTextWidth > nextViewportWidth;
    setOverflows(nextOverflows);

    if (!prev.initialized) {
      translateX.set(targetX);
      metricsRef.current = {
        viewportWidth: nextViewportWidth,
        textWidth: nextTextWidth,
        initialized: true,
        wasTrimmed: props.trimmed,
      };
      return;
    }

    const delta = nextTextWidth - prev.textWidth;
    if (props.trimmed && (prev.wasTrimmed || delta < 0)) {
      translateX.set(targetX);
    } else if (delta > 0) {
      // Hold previous words at their current X and glide the newly appended suffix in from the right.
      translateX.set(targetX + delta);
      translateX.set(withTiming(targetX, TICKER_TIMING));
    } else if (nextTextWidth !== prev.textWidth || nextViewportWidth !== prev.viewportWidth) {
      translateX.set(withTiming(targetX, TICKER_TIMING));
    }

    metricsRef.current = {
      viewportWidth: nextViewportWidth,
      textWidth: nextTextWidth,
      initialized: true,
      wasTrimmed: props.trimmed,
    };
  };

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  return (
    <View
      accessibilityLiveRegion="none"
      className="h-full min-w-0 flex-1 overflow-hidden"
      onLayout={(event) => {
        const viewportWidth = event.nativeEvent.layout.width;
        syncPosition(viewportWidth, metricsRef.current.textWidth);
      }}
    >
      <MaskedView
        style={{ flex: 1 }}
        maskElement={
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={gradientId} x1="0%" x2="100%" y1="0%" y2="0%">
                <Stop offset="0" stopColor="white" stopOpacity={overflows ? 0 : 1} />
                <Stop offset="0.18" stopColor="white" stopOpacity={1} />
                <Stop offset="1" stopColor="white" stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
          </Svg>
        }
      >
        <ScrollView
          horizontal
          scrollEnabled={false}
          showsHorizontalScrollIndicator={false}
          pointerEvents="none"
          className="flex-1"
          contentContainerStyle={{ alignItems: "center" }}
        >
          <Animated.View style={animatedStyle}>
            <Text
              numberOfLines={1}
              className="text-xs font-t3-medium text-foreground"
              onLayout={(event) => {
                syncPosition(metricsRef.current.viewportWidth, event.nativeEvent.layout.width);
              }}
            >
              {props.displayText}
            </Text>
          </Animated.View>
        </ScrollView>
      </MaskedView>
    </View>
  );
}
