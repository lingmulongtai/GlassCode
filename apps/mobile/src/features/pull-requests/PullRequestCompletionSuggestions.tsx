import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { PullRequestAvatar } from "./PullRequestPresentation";
import type { PullRequestCompletion } from "@t3tools/shared/pullRequestComposerTrigger";
import type { usePullRequestCompletions } from "./usePullRequestCompletions";

const ANDROID_SUGGESTIONS_SPRING = {
  damping: 28,
  stiffness: 340,
  mass: 0.85,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

const ANDROID_SUGGESTIONS_REDUCED = {
  duration: 120,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

const COPY = {
  mention: {
    label: msg("Mention a user"),
    pending: msg("Searching users..."),
    failed: msg("Couldn't search users on the host"),
    none: msg("No matching users"),
  },
  reference: {
    label: msg("Reference an issue or change request"),
    pending: msg("Searching..."),
    failed: msg("Couldn't search the host"),
    none: msg("No matching issues or change requests"),
  },
} as const;

const STATE_LABEL = {
  open: msg("Open", { $context: "issue or pull request state" }),
  closed: msg("Closed", { $context: "issue or pull request state" }),
  merged: msg("Merged", { $context: "issue or pull request state" }),
};

function CompletionRow({ completion }: { readonly completion: PullRequestCompletion }) {
  const m = useMessages();
  if (completion.kind === "mention") {
    const { actor } = completion;
    return (
      <>
        <PullRequestAvatar actor={actor} size={20} />
        <Text className="shrink-0 text-base font-t3-medium text-foreground" numberOfLines={1}>
          {actor.login}
        </Text>
        {actor.name && actor.name !== actor.login ? (
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
            {actor.name}
          </Text>
        ) : null}
      </>
    );
  }
  const { candidate } = completion;
  return (
    <>
      <Text className="shrink-0 text-base font-t3-medium text-foreground" numberOfLines={1}>
        {candidate.reference}
      </Text>
      <Text className="min-w-0 flex-1 text-sm text-foreground-muted" numberOfLines={1}>
        {candidate.title}
      </Text>
      <Text className="shrink-0 text-xs text-foreground-tertiary">
        {m(STATE_LABEL[candidate.state])}
      </Text>
    </>
  );
}

/** The `@`, `#` and `!` suggestions for a pull request text input, rendered just above it. */
export function PullRequestCompletionSuggestions({
  completions,
}: {
  readonly completions: ReturnType<typeof usePullRequestCompletions>;
}) {
  const gt = useGT();
  const m = useMessages();
  const isAndroid = Platform.OS === "android";
  const reduceMotion = useReducedMotion();
  const open = completions.kind !== null;

  // Retain last rendered state during Android collapse so the glass frame closes smoothly.
  const [retained, setRetained] = useState<{
    readonly kind: NonNullable<ReturnType<typeof usePullRequestCompletions>["kind"]>;
    readonly candidates: ReturnType<typeof usePullRequestCompletions>["candidates"];
    readonly isLoading: boolean;
    readonly failed: boolean;
  } | null>(() =>
    completions.kind
      ? {
          kind: completions.kind,
          candidates: completions.candidates,
          isLoading: completions.isLoading,
          failed: completions.failed,
        }
      : null,
  );
  if (isAndroid && completions.kind !== null) {
    if (
      retained === null ||
      retained.kind !== completions.kind ||
      retained.candidates !== completions.candidates ||
      retained.isLoading !== completions.isLoading ||
      retained.failed !== completions.failed
    ) {
      setRetained({
        kind: completions.kind,
        candidates: completions.candidates,
        isLoading: completions.isLoading,
        failed: completions.failed,
      });
    }
  }

  const contentHeightSv = useSharedValue(0);
  const progress = useSharedValue(0);
  const reduceMotionSv = useSharedValue(reduceMotion);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps reduce-motion flag synced for UI-thread clip worklet
  useLayoutEffect(() => {
    reduceMotionSv.set(reduceMotion);
  }, [reduceMotion, reduceMotionSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels suggestion clip animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(progress);
      cancelAnimation(contentHeightSv);
    },
    [contentHeightSv, progress],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- morphs the Android suggestions glass clip open and closed on a spring
  useEffect(() => {
    if (!isAndroid || retained === null) return;
    pulseNativeGlassBackdrop(360);
    if (open) {
      if (reduceMotion) {
        progress.set(withTiming(1, ANDROID_SUGGESTIONS_REDUCED));
      } else {
        progress.set(withSpring(1, ANDROID_SUGGESTIONS_SPRING));
      }
      return;
    }
    const clearRetained = () => setRetained(null);
    const onComplete = (finished?: boolean) => {
      "worklet";
      if (finished) runOnJS(clearRetained)();
    };
    if (reduceMotion) {
      progress.set(withTiming(0, ANDROID_SUGGESTIONS_REDUCED, onComplete));
    } else {
      progress.set(withSpring(0, ANDROID_SUGGESTIONS_SPRING, onComplete));
    }
  }, [isAndroid, open, progress, reduceMotion, retained]);

  const androidClipStyle = useAnimatedStyle(() => {
    const p = Math.max(0, Math.min(1, progress.value));
    const h = contentHeightSv.value;
    if (reduceMotionSv.value) {
      return {
        height: h > 0 ? h : undefined,
        opacity: p,
      };
    }
    return {
      height: h > 0 ? Math.max(0, h * p) : undefined,
      opacity: Math.max(0, Math.min(1, p / 0.25)),
    };
  });

  if (!isAndroid) {
    if (completions.kind === null) return null;
    const copy = COPY[completions.kind];
    return (
      <GlassSurface
        glassEffectStyle="clear"
        tintColorClassName="accent-glass-surface"
        style={{ borderRadius: 16, overflow: "hidden" }}
      >
        {completions.candidates.length > 0 ? (
          <ScrollView
            className="max-h-[180px]"
            keyboardShouldPersistTaps="always"
            showsVerticalScrollIndicator={false}
            accessibilityLabel={m(copy.label)}
          >
            {completions.candidates.map((completion, index) => (
              <Pressable
                key={completion.token}
                accessibilityRole="button"
                accessibilityLabel={gt("Insert {token}", { token: completion.token })}
                onPress={() => completions.select(completion)}
                className="flex-row items-center gap-2.5 border-border px-3.5 py-2.5 active:opacity-60"
                style={{
                  borderBottomWidth:
                    index === completions.candidates.length - 1 ? 0 : StyleSheet.hairlineWidth,
                }}
              >
                <CompletionRow completion={completion} />
              </Pressable>
            ))}
          </ScrollView>
        ) : (
          <View className="px-3.5 py-2.5">
            <Text className="text-xs text-foreground-tertiary">
              {m(copy[completions.isLoading ? "pending" : completions.failed ? "failed" : "none"])}
            </Text>
          </View>
        )}
      </GlassSurface>
    );
  }

  if (retained === null) return null;
  const copy = COPY[retained.kind];

  return (
    <Animated.View
      pointerEvents={open ? "auto" : "none"}
      style={[{ borderRadius: 16, overflow: "hidden" }, androidClipStyle]}
    >
      <GlassSurface
        backdropChannel="content"
        cornerRadius={16}
        glassEffectStyle="clear"
        tintColorClassName="accent-glass-surface"
        style={{ flex: 1, borderRadius: 16, overflow: "hidden" }}
      >
        {/* Anchor at the bottom inside the growing clip so the list measures its natural height without per-frame reflow. */}
        <View
          collapsable={false}
          style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
          onLayout={(event) => {
            const nextH = Math.round(event.nativeEvent.layout.height);
            if (nextH <= 0) return;
            if (contentHeightSv.get() <= 0 || reduceMotion) {
              contentHeightSv.set(nextH);
            } else if (Math.abs(contentHeightSv.get() - nextH) >= 1) {
              pulseNativeGlassBackdrop(300);
              contentHeightSv.set(withSpring(nextH, ANDROID_SUGGESTIONS_SPRING));
            }
          }}
        >
          {retained.candidates.length > 0 ? (
            <ScrollView
              className="max-h-[180px]"
              keyboardShouldPersistTaps="always"
              showsVerticalScrollIndicator={false}
              accessibilityLabel={m(copy.label)}
            >
              {retained.candidates.map((completion, index) => (
                <Pressable
                  key={completion.token}
                  accessibilityRole="button"
                  accessibilityLabel={gt("Insert {token}", { token: completion.token })}
                  onPress={() => completions.select(completion)}
                  className="flex-row items-center gap-2.5 border-border px-3.5 py-2.5 active:opacity-60"
                  style={{
                    borderBottomWidth:
                      index === retained.candidates.length - 1 ? 0 : StyleSheet.hairlineWidth,
                  }}
                >
                  <CompletionRow completion={completion} />
                </Pressable>
              ))}
            </ScrollView>
          ) : (
            <View className="px-3.5 py-2.5">
              <Text className="text-xs text-foreground-tertiary">
                {m(copy[retained.isLoading ? "pending" : retained.failed ? "failed" : "none"])}
              </Text>
            </View>
          )}
        </View>
      </GlassSurface>
    </Animated.View>
  );
}
