import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { Button } from "../../components/ui/Button";
import { QuestionAttachments } from "./QuestionAttachments";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import {
  markdownFieldsDirection,
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@t3tools/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { T, useGT, plural, part } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { ControlPill } from "../../components/ui/ControlPill";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { appAtomRegistry } from "../../state/atom-registry";
import { useLiveThreadLinkLabels } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";

export interface PendingUserInputCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopThread?: () => void;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmit: () => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
}

const LEADING_RECOMMENDED_PATTERN =
  /^\s*(?:\(recommended\)|（recommended）|（推奨）|\(推奨\))\s*(?:[:\-–—]\s*)?/i;
const TRAILING_RECOMMENDED_PATTERN =
  /\s*(?:\(recommended\)|（recommended）|（推奨）|\(推奨\))\s*$/i;

function parseRecommendedOptionLabel(rawLabel: string): {
  readonly label: string;
  readonly recommended: boolean;
} {
  if (LEADING_RECOMMENDED_PATTERN.test(rawLabel)) {
    const cleaned = rawLabel.replace(LEADING_RECOMMENDED_PATTERN, "").trim();
    if (cleaned.length > 0) {
      return { label: cleaned, recommended: true };
    }
  }
  if (TRAILING_RECOMMENDED_PATTERN.test(rawLabel)) {
    const cleaned = rawLabel.replace(TRAILING_RECOMMENDED_PATTERN, "").trim();
    if (cleaned.length > 0) {
      return { label: cleaned, recommended: true };
    }
  }
  return { label: rawLabel, recommended: false };
}

function triggerSelectionHaptic(): void {
  void import("expo-haptics").then((haptics) => haptics.selectionAsync?.()).catch(() => {});
}

function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(
      props.workspaceRoot,
      link.path,
      appAtomRegistry.get(serverEnvironment.configValueAtom(props.environmentId))?.homeDirectory,
    );
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        projectPanelPath(resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path),
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={styles.nativeTextStyle}
      writingDirection={markdownProseDirection(markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks={props.preserveSoftBreaks}
    />
  );
}

export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const { colorScheme } = useControlTheme();
  const isDark = colorScheme === "dark";
  const count = props.pendingUserInput.questions.length;
  const hasMultipleQuestions = count > 1;
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === props.pendingUserInput.requestId;
  const responseDisabled = !canRespond || isResponding;
  const cardTintColor = isDark ? "rgba(6, 10, 18, 0.80)" : "rgba(248, 250, 255, 0.90)";
  const cardBorderColor = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.12)";
  const cardFallbackColor = isDark ? "rgba(6, 10, 18, 0.86)" : "rgba(248, 250, 255, 0.92)";
  const questionDividerColor = isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)";
  const unselectedOptionFill = isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.04)";
  const unselectedOptionBorder = isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(15, 23, 42, 0.11)";
  const unselectedIndicatorBorder = isDark ? "rgba(255, 255, 255, 0.36)" : "rgba(15, 23, 42, 0.30)";
  const unselectedIndicatorFill = isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(15, 23, 42, 0.02)";
  const recommendedBadgeBorder = isDark ? "rgba(110, 155, 255, 0.30)" : "rgba(27, 78, 216, 0.22)";
  const setDirection = markdownFieldsDirection(
    props.pendingUserInput.questions.flatMap((question) => [
      question.header,
      question.question,
      ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
    ]),
  );

  const { cardCoverage, cardProgress, maxHeight } = props;
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const questionOffsetsRef = useRef<Record<string, number>>({});
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const [optionNotes, setOptionNotes] = useState<Readonly<Record<string, string>>>({});

  const isQuestionAnswered = (question: ThreadUserInputQuestion): boolean => {
    const draft = props.drafts[question.id];
    if (!draft) return false;
    if (draft.customAnswer && draft.customAnswer.trim().length > 0) return true;
    return question.options.some((option) =>
      isPendingUserInputOptionSelected(question, draft, option.value ?? option.label.trim()),
    );
  };
  const answeredCount = props.pendingUserInput.questions.filter(isQuestionAnswered).length;
  const firstUnanswered = props.pendingUserInput.questions.find(
    (question) => !isQuestionAnswered(question),
  );
  const unansweredCount = Math.max(0, count - answeredCount);
  const canScrollToUnanswered =
    props.canOperateThread &&
    !responseDisabled &&
    props.answers === null &&
    firstUnanswered !== undefined &&
    hasMultipleQuestions;
  const scrollToNextUnanswered = () => {
    if (!firstUnanswered) return;
    triggerSelectionHaptic();
    const targetY = questionOffsetsRef.current[firstUnanswered.id];
    if (typeof targetY === "number") {
      scrollViewRef.current?.scrollTo({ y: Math.max(0, targetY - 6), animated: true });
    } else {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }
  };
  const handleConfirmStop = () => {
    if (!props.onStopThread) return;
    Dialog.alert(
      gt`Stop this run?`,
      gt`Stopping cancels the active task and dismisses these questions.`,
      [
        { text: gt`Keep answering`, style: "cancel" },
        {
          text: gt({ context: "verb, stops the thread" })`Stop`,
          style: "destructive",
          onPress: props.onStopThread,
        },
      ],
    );
  };
  const notifyCoverage = () => {
    // The card resizes with the keyboard every frame, so easing each sample would leave the
    // feed inset and floating controls trailing it.
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  };
  const handleBarLayout = (event: LayoutChangeEvent) => {
    barHeightRef.current = event.nativeEvent.layout.height;
    notifyCoverage();
  };
  const handleCardLayout = (event: LayoutChangeEvent) => {
    cardHeightRef.current = event.nativeEvent.layout.height;
    cardHeight.set(event.nativeEvent.layout.height);
    notifyCoverage();
  };
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    const travel = Platform.OS === "android" ? cardCoverage.value : cardHeight.value;
    return {
      maxHeight: maxHeight.value,
      opacity:
        Platform.OS === "android"
          ? Math.min(1, (progress * cardHeight.value) / Math.max(1, cardHeight.value - travel))
          : 1,
      transform: [{ translateY: (1 - progress) * travel }],
    };
  });
  // Fade the collapsed chip out while expanded so iOS Liquid Glass never refracts a ghosted
  // copy of the collapsed bar behind the Submit button.
  const barAnimatedStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - cardProgress.value * 2),
  }));
  // Android hit-tests inside the parent; its height is also the space the card takes below the feed.
  const androidBoundsStyle = useAnimatedStyle(() => ({
    paddingTop: cardCoverage.value * cardProgress.value,
  }));
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const stopButton = (compact: boolean) =>
    props.onStopThread ? (
      <ControlPill
        accessibilityLabel={gt({ context: "verb, stops the thread" })`Stop`}
        icon="stop.fill"
        iconNode={
          compact ? (
            <SymbolView name="stop.fill" size={13} tintColorClassName="accent-danger-foreground" />
          ) : undefined
        }
        variant="danger"
        className={compact ? "bg-transparent" : undefined}
        disabled={!props.canOperateThread}
        onPress={compact ? props.onStopThread : handleConfirmStop}
      />
    ) : null;
  const bar = (
    <Animated.View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center justify-center gap-2"
      style={barAnimatedStyle}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${plural(
          { count },
          {
            one: part`Expand user input, ${{ count }} question`,
            other: part`Expand user input, ${{ count }} questions`,
          },
        )}`}
        onPress={props.onToggleCollapsed}
        className="min-h-[44px] shrink justify-center active:opacity-70"
      >
        <Chip
          glass
          colorScheme={colorScheme}
          label={gt`${plural({ count }, { one: part`${{ count }} question`, other: part`${{ count }} questions` })}`}
          trailingIcon="chevron.up"
        />
      </Pressable>
      {stopButton(true)}
    </Animated.View>
  );
  const cardContent = (
    <>
      <ScrollView
        ref={scrollViewRef}
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-3 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
      >
        {!canRespond ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            <T>
              The provider process for this request is no longer available. Interrupt or restart the
              run to continue.
            </T>
          </Text>
        ) : null}
        {props.pendingUserInput.questions.map((question, questionIndex) => {
          const draft = props.drafts[question.id];
          const headerText = question.header.trim();
          const showHeader = headerText.length > 0 && headerText !== question.question.trim();
          return (
            <View
              key={question.id}
              onLayout={(event) => {
                questionOffsetsRef.current[question.id] = event.nativeEvent.layout.y;
              }}
              className={cn("gap-2.5", questionIndex > 0 ? "pt-3.5" : "pt-0.5")}
              style={
                questionIndex > 0
                  ? {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: questionDividerColor,
                    }
                  : undefined
              }
            >
              {hasMultipleQuestions || showHeader ? (
                <View className="flex-row flex-wrap items-center gap-2">
                  {hasMultipleQuestions ? (
                    <View
                      className="rounded-full px-2 py-0.5"
                      style={{
                        backgroundColor: isDark
                          ? "rgba(255, 255, 255, 0.10)"
                          : "rgba(15, 23, 42, 0.07)",
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: isDark
                          ? "rgba(255, 255, 255, 0.14)"
                          : "rgba(15, 23, 42, 0.10)",
                      }}
                    >
                      <Text
                        textRole="caption"
                        className="font-t3-semibold text-foreground-secondary tabular-nums"
                      >
                        {`${questionIndex + 1} / ${count}`}
                      </Text>
                    </View>
                  ) : null}
                  {showHeader ? (
                    <Text
                      textRole="footnote"
                      className="min-w-0 shrink font-t3-semibold text-foreground-secondary"
                      style={proseDirectionStyle(question.header, setDirection)}
                    >
                      {headerText}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              <QuestionText
                markdown={question.question}
                environmentId={props.environmentId}
                threadId={props.threadId}
                workspaceRoot={props.workspaceRoot}
                setDirection={setDirection}
                preserveSoftBreaks
              />
              {question.multiSelect ? (
                <Text textRole="footnote" className="text-foreground-secondary">
                  <T>Select all that apply</T>
                </Text>
              ) : null}
              {question.options.length > 0 ? (
                <View className="gap-2">
                  {question.options.map((option) => {
                    const optionValue = option.value ?? option.label.trim();
                    const selected = isPendingUserInputOptionSelected(question, draft, optionValue);
                    const parsedLabel = parseRecommendedOptionLabel(option.label);
                    const description =
                      option.description && option.description !== option.label
                        ? option.description
                        : undefined;
                    const hasPreview = Boolean(option.preview);
                    const cardSurfaceStyle = selected
                      ? { borderCurve: "continuous" as const }
                      : {
                          borderCurve: "continuous" as const,
                          backgroundColor: unselectedOptionFill,
                          borderColor: unselectedOptionBorder,
                        };
                    const handleOptionPress = () => {
                      if (responseDisabled) return;
                      triggerSelectionHaptic();
                      props.onSelectOption(props.pendingUserInput.requestId, question, optionValue);
                    };
                    const rowContent = (
                      <>
                        <View
                          accessibilityElementsHidden
                          importantForAccessibility="no-hide-descendants"
                          className={cn(
                            "size-[22px] shrink-0 items-center justify-center border-[1.5px]",
                            question.multiSelect ? "rounded-[6px]" : "rounded-full",
                            selected && "border-primary bg-primary",
                            description && "mt-[1px]",
                          )}
                          style={
                            selected
                              ? question.multiSelect
                                ? { borderCurve: "continuous" }
                                : undefined
                              : {
                                  ...(question.multiSelect ? { borderCurve: "continuous" } : null),
                                  borderColor: unselectedIndicatorBorder,
                                  backgroundColor: unselectedIndicatorFill,
                                }
                          }
                        >
                          {selected ? (
                            <SymbolView
                              name="checkmark"
                              size={12}
                              tintColorClassName="accent-primary-foreground"
                              type="monochrome"
                              weight="bold"
                            />
                          ) : null}
                        </View>
                        <View className="min-w-0 flex-1 gap-0.5">
                          {parsedLabel.recommended ? (
                            <View
                              className="flex-row flex-wrap items-center gap-x-2 gap-y-1"
                              style={
                                setDirection === "rtl"
                                  ? { flexDirection: "row-reverse" }
                                  : undefined
                              }
                            >
                              <Text
                                textRole="body"
                                className="shrink font-t3-medium text-foreground"
                                style={proseDirectionStyle(parsedLabel.label, setDirection)}
                              >
                                {parsedLabel.label}
                              </Text>
                              <View
                                className="rounded-full bg-primary/15 px-2 py-0.5"
                                style={{
                                  borderWidth: StyleSheet.hairlineWidth,
                                  borderColor: recommendedBadgeBorder,
                                }}
                              >
                                <Text
                                  textRole="micro"
                                  className="font-t3-semibold text-primary-text"
                                >
                                  {gt`Recommended`}
                                </Text>
                              </View>
                            </View>
                          ) : (
                            <Text
                              textRole="body"
                              className="font-t3-medium text-foreground"
                              style={proseDirectionStyle(parsedLabel.label, setDirection)}
                            >
                              {parsedLabel.label}
                            </Text>
                          )}
                          {description ? (
                            <Text
                              textRole="footnote"
                              className="text-foreground-secondary"
                              style={proseDirectionStyle(description, setDirection)}
                            >
                              {description}
                            </Text>
                          ) : null}
                        </View>
                      </>
                    );

                    if (!hasPreview) {
                      return (
                        <Pressable
                          key={optionValue}
                          accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                          accessibilityState={{ checked: selected, disabled: responseDisabled }}
                          disabled={responseDisabled}
                          className={cn(
                            "min-h-[52px] flex-row gap-3 rounded-[14px] border px-3.5 py-3 active:scale-[0.985] active:opacity-90",
                            description ? "items-start" : "items-center",
                            selected && "border-primary bg-primary/15",
                            responseDisabled && "opacity-45",
                          )}
                          style={cardSurfaceStyle}
                          onPress={handleOptionPress}
                        >
                          {rowContent}
                        </Pressable>
                      );
                    }

                    return (
                      <View
                        key={optionValue}
                        className={cn(
                          "overflow-hidden rounded-[14px] border",
                          selected && "border-primary bg-primary/15",
                          responseDisabled && "opacity-45",
                        )}
                        style={cardSurfaceStyle}
                      >
                        <Pressable
                          accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                          accessibilityState={{ checked: selected, disabled: responseDisabled }}
                          disabled={responseDisabled}
                          className={cn(
                            "min-h-[52px] flex-row gap-3 px-3.5 py-3 active:opacity-80",
                            description ? "items-start" : "items-center",
                          )}
                          onPress={handleOptionPress}
                        >
                          {rowContent}
                        </Pressable>
                        {option.preview ? (
                          <View
                            className="px-3.5 pb-3 pt-2.5"
                            style={{
                              borderTopWidth: StyleSheet.hairlineWidth,
                              borderTopColor: questionDividerColor,
                            }}
                          >
                            <QuestionText
                              markdown={option.preview}
                              environmentId={props.environmentId}
                              threadId={props.threadId}
                              workspaceRoot={props.workspaceRoot}
                              setDirection={setDirection}
                              preserveSoftBreaks
                            />
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {question.allowCustomAnswer !== false
                ? (() => {
                    const selectedLabels = question.options
                      .map((opt) => opt.value ?? opt.label.trim())
                      .filter((val) => isPendingUserInputOptionSelected(question, draft, val));
                    const hasSelectedOption = selectedLabels.length > 0;
                    const activeNote = optionNotes[question.id] ?? "";
                    return (
                      <QuestionAttachments
                        key={`${props.pendingUserInput.requestId}:${question.id}`}
                        requestId={props.pendingUserInput.requestId}
                        question={question}
                        questions={props.pendingUserInput.questions}
                        disabled={responseDisabled}
                        hasSelectedOption={hasSelectedOption}
                        value={hasSelectedOption ? activeNote : (draft?.customAnswer ?? "")}
                        onChangeText={(value) => {
                          if (hasSelectedOption) {
                            setOptionNotes((prev) => ({ ...prev, [question.id]: value }));
                            const trimmed = value.trim();
                            if (trimmed.length > 0) {
                              props.onChangeCustomAnswer(
                                props.pendingUserInput.requestId,
                                question.id,
                                `${selectedLabels.join(", ")}: ${trimmed}`,
                              );
                            } else {
                              props.onChangeCustomAnswer(
                                props.pendingUserInput.requestId,
                                question.id,
                                "",
                              );
                            }
                          } else {
                            props.onChangeCustomAnswer(
                              props.pendingUserInput.requestId,
                              question.id,
                              value,
                            );
                          }
                        }}
                        onInputFocusChange={props.onInputFocusChange}
                      />
                    );
                  })()
                : null}
            </View>
          );
        })}
      </ScrollView>
      <View className="flex-row items-center gap-3">
        <ControlPill
          accessibilityLabel={gt`Collapse user input`}
          icon="chevron.down"
          onPress={props.onToggleCollapsed}
        />
        <View className="min-w-0 flex-1">
          <Button
            label={
              props.answers !== null
                ? count === 1
                  ? gt`Submit answer`
                  : gt`Submit answers`
                : hasMultipleQuestions && unansweredCount > 0
                  ? gt`Answer ${{ remaining: unansweredCount }} more (${{ answered: answeredCount }}/${{ total: count }})`
                  : count === 1
                    ? gt`Submit answer`
                    : gt`Submit answers`
            }
            icon={canScrollToUnanswered ? "arrow.down" : undefined}
            fullWidth
            loading={isResponding}
            tone={props.answers !== null ? "primary" : "secondary"}
            disabled={
              !props.canOperateThread ||
              responseDisabled ||
              (props.answers === null && !canScrollToUnanswered)
            }
            onPress={() => {
              if (props.answers !== null) {
                void props.onSubmit();
              } else if (canScrollToUnanswered) {
                scrollToNextUnanswered();
              }
            }}
          />
        </View>
        {stopButton(false)}
      </View>
      {props.pendingUserInput.dismissible ? (
        <Button
          label={gt`Dismiss without answering`}
          tone="text"
          disabled={isResponding}
          onPress={() => void props.onDismiss()}
        />
      ) : null}
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-tertiary">
          <T>This connection cannot submit answers.</T>
        </Text>
      ) : null}
    </>
  );
  const card =
    Platform.OS === "android" || Platform.OS === "ios" ? (
      <Animated.View
        onLayout={handleCardLayout}
        pointerEvents={props.collapsed ? "none" : "auto"}
        accessibilityElementsHidden={props.collapsed}
        importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
        className={
          Platform.OS === "android"
            ? "overflow-hidden rounded-[28px]"
            : "overflow-hidden rounded-[20px]"
        }
        style={cardAnimatedStyle}
      >
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="content"
          sampleSiblingScopes
          cornerRadius={Platform.OS === "android" ? 28 : 20}
          blurRadius={24}
          refraction={0.18}
          tintColor={Platform.OS === "android" ? null : cardTintColor}
          rimColor={cardBorderColor}
          fallbackColor={cardFallbackColor}
          className="max-h-full w-full shrink gap-3 p-4"
          style={
            Platform.OS === "android"
              ? undefined
              : {
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: cardBorderColor,
                }
          }
        >
          {cardContent}
        </GlassSurface>
      </Animated.View>
    ) : (
      <Animated.View
        onLayout={handleCardLayout}
        pointerEvents={props.collapsed ? "none" : "auto"}
        accessibilityElementsHidden={props.collapsed}
        importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
        className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
        style={cardAnimatedStyle}
      >
        {cardContent}
      </Animated.View>
    );
  return (
    <Animated.View
      className="relative"
      style={Platform.OS === "android" ? androidBoundsStyle : undefined}
      onLayout={props.onLayout}
    >
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}
