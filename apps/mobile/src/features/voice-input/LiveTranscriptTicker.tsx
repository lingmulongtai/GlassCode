import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type TextStyle,
} from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

const MAX_TICKER_CHARS = 1200;
const DEFAULT_MAX_HEIGHT = 108;
const ANDROID_FADING_EDGE_LENGTH = 20;
const AUTO_SCROLL_BOTTOM_THRESHOLD = 24;

export type LiveTranscriptScrollTarget = {
  readonly scrollTo?: (options: { readonly y?: number; readonly animated?: boolean }) => void;
  readonly scrollToEnd?: (options?: { readonly animated?: boolean }) => void;
};

export type LiveTranscriptScrollRefs = {
  readonly scrollRef: { readonly current: LiveTranscriptScrollTarget | null };
  readonly viewportHeightRef: { current: number };
  readonly contentHeightRef: { current: number };
  readonly didScrollRef: { current: boolean };
  readonly pinnedToBottomRef: { current: boolean };
};

export function sliceLiveTranscriptTail(
  text: string,
  maxChars = MAX_TICKER_CHARS,
  options?: { readonly preserveNewlines?: boolean },
): {
  readonly displayText: string;
  readonly trimmed: boolean;
} {
  const normalized = options?.preserveNewlines
    ? text.replace(/\r\n?/g, "\n").trim()
    : text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) {
    return { displayText: normalized, trimmed: false };
  }
  return { displayText: normalized.slice(-maxChars), trimmed: true };
}

function normalizeLeadingText(leadingText: string | undefined, preserveNewlines: boolean): string {
  if (!leadingText) return "";
  if (preserveNewlines) {
    const normalized = leadingText.replace(/\r\n?/g, "\n");
    return normalized.trim().length > 0 ? normalized : "";
  }
  return leadingText.replace(/\s+/g, " ").trim();
}

export function isTranscriptScrollPinnedToBottom(metrics: {
  readonly contentOffsetY: number;
  readonly contentHeight: number;
  readonly viewportHeight: number;
}): boolean {
  const distanceFromBottom =
    metrics.contentHeight - (metrics.contentOffsetY + metrics.viewportHeight);
  return distanceFromBottom <= AUTO_SCROLL_BOTTOM_THRESHOLD;
}

function scrollViewToBottom(
  node: LiveTranscriptScrollTarget | null,
  viewportHeight: number,
  contentHeight: number,
  animated: boolean,
): boolean {
  if (!node) return false;
  if (viewportHeight > 0 && contentHeight > 0) {
    node.scrollTo?.({ y: Math.max(0, contentHeight - viewportHeight), animated });
  }
  node.scrollToEnd?.({ animated });
  return true;
}

export function syncLiveTranscriptScroll(refs: LiveTranscriptScrollRefs): {
  readonly overflows: boolean;
  readonly scrolled: boolean;
} {
  const viewportHeight = refs.viewportHeightRef.current;
  const contentHeight = refs.contentHeightRef.current;
  const overflows = viewportHeight > 0 && contentHeight > viewportHeight + 1;
  if (!overflows) {
    refs.pinnedToBottomRef.current = true;
    return { overflows: false, scrolled: false };
  }
  if (!refs.pinnedToBottomRef.current) {
    return { overflows: true, scrolled: false };
  }
  const animated = refs.didScrollRef.current;
  const scrolled = scrollViewToBottom(
    refs.scrollRef.current,
    viewportHeight,
    contentHeight,
    animated,
  );
  if (scrolled) {
    refs.didScrollRef.current = true;
  }
  return { overflows: true, scrolled };
}

export function LiveTranscriptTicker(props: {
  readonly text: string;
  readonly leadingText?: string;
  readonly maxHeight?: number;
  readonly preserveNewlines?: boolean;
  readonly selectable?: boolean;
  readonly textStyle?: StyleProp<TextStyle>;
  readonly textClassName?: string;
  readonly contentContainerClassName?: string;
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
}) {
  const preserveNewlines = props.preserveNewlines === true;
  const maxHeight = props.maxHeight ?? DEFAULT_MAX_HEIGHT;
  const { displayText } = sliceLiveTranscriptTail(props.text, MAX_TICKER_CHARS, {
    preserveNewlines,
  });
  const leading = normalizeLeadingText(props.leadingText, preserveNewlines);
  const separator =
    leading.length > 0 && displayText.length > 0 && !/\s$/u.test(leading) ? " " : "";
  const combinedText = `${leading}${separator}${displayText}`;

  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const didScrollRef = useRef(false);
  const pinnedToBottomRef = useRef(true);
  const [overflows, setOverflows] = useState(false);

  const syncOverflowAndScroll = () => {
    const { overflows: nextOverflows } = syncLiveTranscriptScroll({
      scrollRef,
      viewportHeightRef,
      contentHeightRef,
      didScrollRef,
      pinnedToBottomRef,
    });
    setOverflows((prev) => (prev === nextOverflows ? prev : nextOverflows));
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps vertical ScrollView pinned to newest live dictation line on Android Fabric updates
  useEffect(() => {
    if (displayText.length === 0 && leading.length === 0) return;
    if (!pinnedToBottomRef.current) return;
    const run = () => {
      if (!pinnedToBottomRef.current) return;
      const animated = didScrollRef.current;
      if (
        scrollViewToBottom(
          scrollRef.current,
          viewportHeightRef.current,
          contentHeightRef.current,
          animated,
        )
      ) {
        didScrollRef.current = true;
      }
    };
    if (typeof requestAnimationFrame !== "function") {
      run();
      return;
    }
    const frame = requestAnimationFrame(run);
    return () => cancelAnimationFrame(frame);
  }, [displayText, leading]);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    if (layoutMeasurement.height > 0) {
      viewportHeightRef.current = layoutMeasurement.height;
    }
    if (contentSize.height > 0) {
      contentHeightRef.current = contentSize.height;
    }
    pinnedToBottomRef.current = isTranscriptScrollPinnedToBottom({
      contentOffsetY: contentOffset.y,
      contentHeight: contentSize.height,
      viewportHeight: layoutMeasurement.height,
    });
  };

  const textClassName =
    props.textClassName ??
    (props.textStyle !== undefined
      ? undefined
      : "text-xs leading-[18px] font-t3-medium text-foreground");

  const textElement = (
    <Text selectable={props.selectable} className={textClassName} style={props.textStyle}>
      {combinedText}
    </Text>
  );

  return (
    <ScrollView
      ref={scrollRef}
      accessibilityLiveRegion="none"
      style={{ maxHeight, flexGrow: 0 }}
      nestedScrollEnabled
      showsVerticalScrollIndicator={overflows}
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={16}
      fadingEdgeLength={Platform.OS === "android" && overflows ? ANDROID_FADING_EDGE_LENGTH : 0}
      contentContainerClassName={props.contentContainerClassName}
      onLayout={(event) => {
        viewportHeightRef.current = event.nativeEvent.layout.height;
        syncOverflowAndScroll();
      }}
      onContentSizeChange={(_width, height) => {
        contentHeightRef.current = height;
        syncOverflowAndScroll();
      }}
      onScroll={handleScroll}
    >
      {props.onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.accessibilityLabel}
          accessibilityHint={props.accessibilityHint}
          className="active:opacity-80"
          onPress={props.onPress}
        >
          {textElement}
        </Pressable>
      ) : (
        textElement
      )}
    </ScrollView>
  );
}
