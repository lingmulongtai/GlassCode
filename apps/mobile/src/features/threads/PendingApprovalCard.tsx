import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@t3tools/contracts/providerPolicy";
import {
  type ApprovalTextPart,
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PROJECT_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
} from "@t3tools/client-runtime/state/thread-requests";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages, plural, part as gtPart } from "gt-react-native";
import { type ComponentRef, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { AgentPixelMatrix } from "../../components/ui/AgentPixelMatrix";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { cn } from "../../lib/cn";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import type { PendingApproval } from "@t3tools/client-runtime/work-log/thread-feed";
import { useEnvironmentScope } from "../../state/session";

export interface PendingApprovalCardProps {
  readonly environmentId: EnvironmentId;
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

const APPROVAL_PRESS_SCALE = 0.97;
const APPROVAL_PRESS_IN_TIMING = {
  duration: 105,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const APPROVAL_RELEASE_SPRING = {
  damping: 20,
  stiffness: 420,
  mass: 0.65,
  reduceMotion: ReduceMotion.System,
} as const;

type ApprovalButtonTone = "primary" | "secondary" | "danger";

interface SubmittedApprovalChoice {
  readonly requestId: RuntimeRequestId;
  readonly decision: ProviderApprovalDecision;
  readonly label: string;
}

function ApprovalActionButton(props: {
  readonly label: string;
  readonly tone: ApprovalButtonTone;
  readonly disabled: boolean;
  readonly isDark: boolean;
  readonly onPress: () => void;
}) {
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const pressInTiming = {
    ...APPROVAL_PRESS_IN_TIMING,
    duration: scaleAnimationDuration(APPROVAL_PRESS_IN_TIMING.duration, animationSpeed),
  };
  const releaseSpring = scaleSpringConfig(APPROVAL_RELEASE_SPRING, animationSpeed);
  const pressScale = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the button press animation on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  const containerClassName = props.disabled
    ? "bg-subtle-strong"
    : props.tone === "primary"
      ? "bg-primary"
      : props.tone === "danger"
        ? "bg-danger"
        : "bg-secondary";

  const labelClassName = props.disabled
    ? "text-foreground-muted"
    : props.tone === "primary"
      ? "text-primary-foreground"
      : props.tone === "danger"
        ? "text-danger-foreground"
        : "text-secondary-foreground";

  const hairlineBorderColor = props.disabled
    ? "transparent"
    : props.tone === "primary"
      ? "rgba(255, 255, 255, 0.24)"
      : props.tone === "danger"
        ? props.isDark
          ? "rgba(251, 113, 133, 0.34)"
          : "rgba(225, 29, 72, 0.24)"
        : props.isDark
          ? "rgba(255, 255, 255, 0.14)"
          : "rgba(15, 23, 42, 0.10)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPressIn={() => {
        if (props.disabled) return;
        if (!reducedMotion) {
          pressScale.set(withTiming(APPROVAL_PRESS_SCALE, pressInTiming));
        }
        void Haptics.selectionAsync();
      }}
      onPressOut={() => {
        if (!reducedMotion) {
          pressScale.set(withSpring(1, releaseSpring));
        }
      }}
      onPress={() => {
        void Haptics.impactAsync(
          props.tone === "danger"
            ? Haptics.ImpactFeedbackStyle.Medium
            : Haptics.ImpactFeedbackStyle.Light,
        );
        props.onPress();
      }}
    >
      <Animated.View
        collapsable={false}
        className={cn(
          "min-h-[44px] w-full flex-row items-center justify-center rounded-full px-5 android:min-h-[48px]",
          containerClassName,
          props.disabled && "opacity-50",
        )}
        style={[
          {
            borderCurve: "continuous",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: hairlineBorderColor,
          },
          animatedStyle,
        ]}
      >
        <Text
          numberOfLines={1}
          className={cn("min-w-0 shrink text-center font-t3-medium text-sm", labelClassName)}
        >
          {props.label}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

export function PendingApprovalCard(props: PendingApprovalCardProps) {
  const gt = useGT();
  const m = useMessages();
  const isDark = useControlTheme().colorScheme === "dark";
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const respondingEntering = FadeIn.duration(
    scaleAnimationDuration(140, animationSpeed),
  ).reduceMotion(ReduceMotion.System);
  const canRememberApproval = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const locale = useFormattingLocale();
  const options: ReadonlyArray<ProviderApprovalOption> = props.approval.options ?? [
    { decision: "accept", label: gt`Allow once` },
    { decision: "acceptForSession", label: gt`Allow session` },
    {
      decision: "decline",
      label: gt({ context: "verb, rejects the approval request" })`Decline`,
    },
  ];
  const warning = options.find((option) => option.warning)?.warning;
  const canRespond = props.approval.responseCapability === "live";
  const isResponding = props.respondingApprovalId === props.approval.requestId;
  const disabled = !canRespond || isResponding;
  const [expandedRequestId, setExpandedRequestId] = useState<RuntimeRequestId | null>(null);
  const [submittedChoice, setSubmittedChoice] = useState<SubmittedApprovalChoice | null>(null);
  if (submittedChoice !== null && submittedChoice.requestId !== props.approval.requestId) {
    setSubmittedChoice(null);
  }
  const explanationOpen = expandedRequestId === props.approval.requestId;
  // T3 Code's own question reads as the app asking: a plain sentence, then what it names.
  const { pushHooks } = props.approval;
  const headingTitle = pushHooks
    ? m(PUSH_HOOKS_APPROVAL_QUESTION)
    : (props.approval.appName ?? props.approval.requestKind);
  const detail =
    !pushHooks && props.approval.detail ? approvalTextParts(props.approval.detail) : null;
  const activeChoice =
    submittedChoice !== null && submittedChoice.requestId === props.approval.requestId
      ? submittedChoice
      : null;

  const handleSelectOption = (decision: ProviderApprovalDecision, label: string) => {
    const requestId = props.approval.requestId;
    setSubmittedChoice({ requestId, decision, label });
    void props.onRespond(requestId, decision).catch(() => {
      setSubmittedChoice((current) => (current?.requestId === requestId ? null : current));
    });
  };

  const cardBorderColor = isResponding
    ? isDark
      ? "rgba(52, 211, 153, 0.24)"
      : "rgba(5, 150, 105, 0.20)"
    : isDark
      ? "rgba(251, 191, 36, 0.24)"
      : "rgba(217, 119, 6, 0.20)";

  const cardElevationStyle = {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorderColor,
    shadowColor: "#000000",
    shadowOpacity: isDark ? 0.24 : 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  } as const;

  const content = isResponding ? (
    <Animated.View
      entering={reducedMotion ? undefined : respondingEntering}
      accessibilityLiveRegion="polite"
      className="flex-row items-center gap-2.5"
    >
      <AppActivityIndicator size="small" colorClassName="accent-foreground-muted" />
      <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-medium text-sm text-foreground">
        {headingTitle}
      </Text>
      {activeChoice !== null ? (
        <View
          className={cn(
            "shrink-0 rounded-full px-2.5 py-0.5",
            activeChoice.decision === "decline"
              ? "bg-adaptive-rose-500-a12-a16"
              : "bg-adaptive-emerald-500-a12-a16",
          )}
          style={{
            borderCurve: "continuous",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor:
              activeChoice.decision === "decline"
                ? isDark
                  ? "rgba(251, 113, 133, 0.30)"
                  : "rgba(225, 29, 72, 0.22)"
                : isDark
                  ? "rgba(52, 211, 153, 0.30)"
                  : "rgba(5, 150, 105, 0.22)",
          }}
        >
          <Text
            numberOfLines={1}
            className={cn(
              "font-t3-medium text-xs",
              activeChoice.decision === "decline"
                ? "text-danger-foreground"
                : "text-adaptive-emerald-700-300",
            )}
          >
            {activeChoice.label}
          </Text>
        </View>
      ) : null}
    </Animated.View>
  ) : (
    <>
      <View className="flex-row items-center gap-2">
        <AgentPixelMatrix
          seed={props.approval.requestId}
          active={canRespond}
          tone="approval"
          size={20}
        />
        <Text className="font-t3-bold text-2xs tracking-[1.1px] text-adaptive-amber-700-300">
          {gt`Approval needed`.toUpperCase()}
        </Text>
      </View>
      <Text className="font-t3-bold text-lg text-foreground">{headingTitle}</Text>
      {pushHooks ? (
        <View className="gap-1.5">
          {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
            <View key={index} className="gap-0.5">
              <Text className="font-sans text-xs text-foreground-muted">{row.label}</Text>
              <Text selectable className="font-sans text-sm leading-normal text-foreground">
                {row.name ? `${row.name}  ` : null}
                <Text className="font-mono text-sm text-foreground">{row.code}</Text>
              </Text>
            </View>
          ))}
        </View>
      ) : detail ? (
        <>
          <ApprovalTextScroll parts={detail.parts} />
          {detail.hiddenLength > 0 ? (
            <>
              <Text className="font-sans text-xs leading-normal text-warning-foreground">
                {gt`${plural(
                  { count: detail.hiddenLength },
                  {
                    one: gtPart`… ${{ hidden: detail.hiddenLength.toLocaleString(locale) }} character in the middle is not shown.`,
                    other: gtPart`… ${{ hidden: detail.hiddenLength.toLocaleString(locale) }} characters in the middle are not shown.`,
                  },
                )} The text ends with:`}
              </Text>
              <ApprovalTextScroll parts={detail.tail} fromEnd />
            </>
          ) : null}
        </>
      ) : null}
      {props.approval.reason ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">
          {props.approval.reason}
        </Text>
      ) : null}
      {props.approval.fullAccessOverride ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: explanationOpen }}
          onPress={() => {
            void Haptics.selectionAsync();
            setExpandedRequestId((current) =>
              current === props.approval.requestId ? null : props.approval.requestId,
            );
          }}
        >
          <Text className="font-t3-bold text-xs text-foreground-secondary underline">
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </Text>
          {explanationOpen ? (
            <Text className="mt-1 font-sans text-xs leading-normal text-foreground-muted">
              {fullAccessOverrideExplanation(props.approval.fullAccessOverride, m)}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
      {!canRespond ? (
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          <T>
            The provider process for this request is no longer available. Interrupt or restart the
            run to continue.
          </T>
        </Text>
      ) : null}
      {warning ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">{warning}</Text>
      ) : null}
      <View className="gap-2">
        {options
          .filter((option) => option.scope !== "project" || canRememberApproval)
          .map((option) => {
            const label = option.scope === "project" ? m(PROJECT_APPROVAL_LABEL) : option.label;
            const tone: ApprovalButtonTone =
              option.decision === "accept"
                ? "primary"
                : option.decision === "decline"
                  ? "danger"
                  : "secondary";
            return (
              <ApprovalActionButton
                key={option.decision}
                label={label}
                tone={tone}
                disabled={disabled || !props.canOperateThread}
                isDark={isDark}
                onPress={() => handleSelectOption(option.decision, label)}
              />
            );
          })}
      </View>
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>This connection cannot respond to approvals.</T>
        </Text>
      ) : null}
    </>
  );

  const isAndroid = Platform.OS === "android";
  if (isAndroid || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="content"
        sampleSiblingScopes
        cornerRadius={20}
        blurRadius={18}
        refraction={0.22}
        tintColor={
          isAndroid ? (isDark ? "rgba(10, 15, 26, 0.60)" : "rgba(248, 250, 255, 0.78)") : undefined
        }
        rimColor={cardBorderColor}
        className={isResponding ? "px-4 py-3" : "gap-2.5 p-4"}
        style={cardElevationStyle}
      >
        {content}
      </GlassSurface>
    );
  }
  return (
    <View
      className={cn("rounded-[20px] bg-card-alt", isResponding ? "px-4 py-3" : "gap-2.5 p-4")}
      style={[cardElevationStyle, { borderCurve: "continuous" }]}
    >
      {content}
    </View>
  );
}

/**
 * Approval text in a height-capped box that scrolls on its own, so long prompts never push
 * the approval buttons off-screen. When `fromEnd` is set, the box opens on its last line.
 */
function ApprovalTextScroll(props: {
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  readonly fromEnd?: boolean;
}) {
  const box = useRef<ComponentRef<typeof ScrollView>>(null);
  return (
    <ScrollView
      ref={box}
      className="max-h-40 grow-0"
      nestedScrollEnabled
      alwaysBounceVertical={false}
      onContentSizeChange={
        props.fromEnd ? () => box.current?.scrollToEnd({ animated: false }) : undefined
      }
    >
      <ApprovalTextParts parts={props.parts} />
    </ScrollView>
  );
}

function ApprovalTextParts(props: { readonly parts: ReadonlyArray<ApprovalTextPart> }) {
  return (
    <Text className="font-sans text-sm leading-normal text-foreground-secondary">
      {props.parts.map((part, index) =>
        part.named ? (
          // Tinted only: a second font inside wrapped lines makes Android lay the text out shorter
          // than it draws, which cuts off its last lines.
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
          <Text key={index} className="text-warning-foreground">
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}
