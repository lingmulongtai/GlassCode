import { T, useGT } from "gt-react-native";
import type { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  TERMINAL_PALETTES,
  terminalOutputSpans,
  type TerminalSpan,
  type TerminalSpanStyle,
} from "@t3tools/shared/terminalOutput";
import type React from "react";
import { useMemo, useRef, useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { clamp, useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useDeadlinePassed } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";

const FOLLOW_SLACK = 8;
const MAX_INLINE_COMMAND_OUTPUT_CHARS = 24_000;
const MAX_INLINE_COMMAND_OUTPUT_SPANS = 800;

function terminalSpanStylesEqual(
  left: TerminalSpanStyle | null,
  right: TerminalSpanStyle | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.color === right.color &&
    left.backgroundColor === right.backgroundColor &&
    left.fontWeight === right.fontWeight &&
    left.opacity === right.opacity &&
    left.fontStyle === right.fontStyle &&
    left.textDecorationLine === right.textDecorationLine
  );
}

function skipPartialLeadingAnsiEscape(text: string, cut: number): number {
  let start = cut;
  const searchFrom = Math.max(0, cut - 64);
  const lastEsc = text.lastIndexOf("\u001b", cut - 1);
  if (lastEsc >= searchFrom && text[lastEsc + 1] === "[") {
    let cursor = lastEsc + 2;
    while (cursor < text.length) {
      const code = text.charCodeAt(cursor);
      if (code >= 0x40 && code <= 0x7e) {
        if (cursor >= cut) start = cursor + 1;
        break;
      }
      if (code < 0x20 || code > 0x3f) break;
      cursor += 1;
    }
    if (cursor === text.length && cursor >= cut) {
      start = cursor;
    }
  }
  if (start < text.length) {
    const code = text.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) start += 1;
  }
  return start;
}

/** Slices giant inline command output to a line-aligned tail (SGR resets at line boundaries). */
export function sliceCommandOutputTail(
  text: string,
  maxChars = MAX_INLINE_COMMAND_OUTPUT_CHARS,
): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  const cut = text.length - maxChars;
  const lineBreak = text.indexOf("\n", cut);
  const start =
    lineBreak !== -1 && lineBreak + 1 < text.length
      ? lineBreak + 1
      : skipPartialLeadingAnsiEscape(text, cut);
  return { text: text.slice(start), truncated: true };
}

/** Merges adjacent ANSI spans with identical styles so RN creates fewer nested Text ShadowNodes. */
export function coalesceTerminalOutputSpans(
  spans: ReadonlyArray<TerminalSpan>,
): ReadonlyArray<TerminalSpan> {
  if (spans.length <= 1) return spans;
  const coalesced: Array<TerminalSpan> = [];
  for (const span of spans) {
    if (span.text.length === 0) continue;
    const previous = coalesced.at(-1);
    if (previous && terminalSpanStylesEqual(previous.style, span.style)) {
      coalesced[coalesced.length - 1] = {
        text: previous.text + span.text,
        style: previous.style,
      };
    } else {
      coalesced.push(span);
    }
  }
  return coalesced;
}

export function useCommandOutputStreaming(environmentId: EnvironmentId): boolean {
  return (
    useServerConfigs().get(environmentId)?.environment.capabilities.commandOutputStreaming === true
  );
}

/** Mount only while useCommandOutputStreaming holds; unmount to stop subscriptions for collapsed rows or other threads. */
export function ThreadCommandOutput(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly resizeLabel?: string;
  readonly themeAppearance: "light" | "dark";
}) {
  const gt = useGT();
  const { data, error } = useEnvironmentQuery(
    orchestrationEnvironment.v2.commandOutput({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, itemId: props.itemId },
    }),
  );
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const followRef = useRef(true);
  const rawText = data?.output.text ?? "";
  const { text, truncated: tailTruncated } = useMemo(
    () => sliceCommandOutputTail(rawText),
    [rawText],
  );
  const spans = useMemo(
    () =>
      coalesceTerminalOutputSpans(
        terminalOutputSpans(
          text.replaceAll("\t", "    "),
          TERMINAL_PALETTES[props.themeAppearance],
          MAX_INLINE_COMMAND_OUTPUT_SPANS,
        ),
      ),
    [text, props.themeAppearance],
  );
  if (rawText.length === 0 && data?.savedOutputPath === undefined) {
    const message = error
      ? gt`Couldn't load output: ${{ error }}`
      : data === null
        ? gt`Loading output…`
        : data.running
          ? null
          : gt`No output.`;
    return message === null ? null : (
      <Text className="pt-1.5 font-mono text-2xs leading-normal text-foreground-muted">
        {message}
      </Text>
    );
  }
  const output = (
    <ScrollView
      ref={scrollRef}
      nestedScrollEnabled
      directionalLockEnabled
      showsVerticalScrollIndicator
      className={props.resizeLabel ? "shrink" : "max-h-60"}
      onLayout={() => {
        if (followRef.current) scrollRef.current?.scrollToEnd({ animated: false });
      }}
      contentContainerStyle={{ paddingRight: 8 }}
      scrollEventThrottle={100}
      onScroll={(event) => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        followRef.current =
          contentSize.height - contentOffset.y - layoutMeasurement.height <= FOLLOW_SLACK;
      }}
      onContentSizeChange={() => {
        if (followRef.current) scrollRef.current?.scrollToEnd({ animated: false });
      }}
    >
      {data?.output.truncated || tailTruncated ? (
        <Text className="pb-0.5 text-3xs text-foreground-muted">
          <T>Earlier output not shown</T>
        </Text>
      ) : null}
      <Text
        selectable
        className={cn(
          "font-mono text-2xs text-foreground-muted",
          !props.resizeLabel && "leading-normal",
        )}
      >
        {spans.map((span, index) =>
          span.style === null ? (
            span.text
          ) : (
            // Spans are rebuilt from scratch on every update and never reorder.
            // oxlint-disable-next-line react/no-array-index-key
            <Text key={index} style={span.style}>
              {span.text}
            </Text>
          ),
        )}
      </Text>
    </ScrollView>
  );
  return (
    <>
      {props.resizeLabel ? (
        <ResizableOutput label={props.resizeLabel}>{output}</ResizableOutput>
      ) : (
        <View className="pt-1.5">{output}</View>
      )}
      {data?.savedOutputPath !== undefined ? (
        <CommandOutputNotice path={data.savedOutputPath} />
      ) : null}
    </>
  );
}

export function CommandOutputNotice({ path }: { path: string | null }) {
  const gt = useGT();
  const [until, setUntil] = useState<number | null>(null);
  const expired = useDeadlinePassed(until);
  return (
    <View className="flex-row flex-wrap items-center">
      <Text className="text-xs text-foreground-muted">{gt`Output truncated`}</Text>
      {path ? (
        <Button
          tone="text"
          label={until !== null && !expired ? gt`Copied` : gt`Copy log path`}
          onPress={async () => {
            if (await tryCopyTextWithHaptic(path)) setUntil(Date.now() + 1500);
            else Dialog.alert(gt`Could not copy`, gt`Try again.`);
          }}
        />
      ) : null}
    </View>
  );
}

function ResizableOutput({ label, children }: { label: string; children: React.ReactNode }) {
  const gt = useGT();
  const max = Math.max(64, Math.floor(useWindowDimensions().height * 0.5));
  const height = useSharedValue(64);
  const start = useSharedValue(0);
  const gesture = usePanGesture({
    onBegin: () => {
      start.set(Math.min(height.value, max));
    },
    onUpdate: (event) => {
      height.set(clamp(start.value + event.translationY, 32, max));
    },
  });
  const style = useAnimatedStyle(() => ({ maxHeight: Math.min(max, height.value) }));
  return (
    <View className="border-t border-border-subtle pt-1.5">
      <Animated.View className="pl-3" style={style}>
        {children}
      </Animated.View>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={[gt`Resize command output`, label].join(", ")}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(event) => {
            const delta = event.nativeEvent.actionName === "increment" ? 32 : -32;
            height.set(clamp(Math.min(height.value, max) + delta, 32, max));
          }}
          className="-mt-8 h-14 w-24 self-center items-center justify-end pb-2"
        >
          <View className="h-1 w-9 rounded-full bg-foreground-muted/40" />
        </View>
      </GestureDetector>
    </View>
  );
}
