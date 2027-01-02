import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { AttachmentAddition } from "@t3tools/client-runtime/state/attachments";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Dialog from "../../components/ui/Dialog";
import { TextInputWrapper } from "expo-paste-input";
import { AppTextInput as TextInput } from "../../components/ui/AppText";
import { useNativePaste } from "../../lib/useNativePaste";
import {
  convertPastedImagesToAttachments,
  type ComposerMediaSource,
  type DraftComposerFileAttachment,
} from "../../lib/composerImages";
import { loadResizeImageAttachments } from "../../state/preferences";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { UserInputQuestion } from "@t3tools/contracts/providerRuntime";
import { Keyboard, Platform, View, type TextInputInstance } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import {
  composerPreviewKeyboardRestoreDelayMs,
  createComposerPreviewKeyboardController,
} from "./composerPreviewKeyboard";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useNavigation } from "@react-navigation/native";
import { useMessages, useGT } from "gt-react-native";

import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useServerConfigs } from "../../state/entities";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  appendComposerDraftAttachments,
  composerDraftsAtom,
  removeComposerDraftAttachment,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { questionAttachmentDraftKey } from "../../state/question-attachments";
import {
  pickQuestionAttachments,
  startQuestionImagePreparation,
} from "../../state/question-attachment-preparation";
import {
  cancelPreparingComposerAttachment,
  usePreparingComposerAttachments,
} from "../../state/composer-preparing-attachments";

export function QuestionAttachments(props: {
  requestId: string;
  question: UserInputQuestion;
  questions: ReadonlyArray<UserInputQuestion>;
  disabled: boolean;
  hasSelectedOption?: boolean;
  value: string;
  onChangeText: (value: string) => void;
  onInputFocusChange?: ((focused: boolean) => void) | undefined;
}) {
  const m = useMessages();
  const gt = useGT();
  const isDark = useControlTheme().colorScheme === "dark";
  const inputSurfaceStyle = {
    borderCurve: "continuous" as const,
    backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(255, 255, 255, 0.88)",
    borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)",
  };
  const { selectedThread } = useThreadSelection();
  const navigation = useNavigation();
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const configs = useServerConfigs();
  const focusedRef = useRef(false);
  const [previewKeyboard] = useState(() =>
    createComposerPreviewKeyboardController({
      restoreDelayMs: composerPreviewKeyboardRestoreDelayMs(Platform.OS),
    }),
  );
  const canRestorePreviewKeyboardRef = useRef<() => boolean>(() => false);
  const onInputFocusChange = props.onInputFocusChange;
  // The caller keys this component by request and question, so unmounting ends any open
  // picker's scope.
  const pickerScope = useRef<{ active: boolean }>({ active: false });
  const key = selectedThread
    ? questionAttachmentDraftKey(
        selectedThread.environmentId,
        selectedThread.id,
        props.requestId,
        props.question.id,
      )
    : null;
  const draft = useComposerDraft(key);
  const previewContextKey = key ?? "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps preview keyboard restore guards and question context synced with the latest render
  useLayoutEffect(() => {
    previewKeyboard.syncContextKey(previewContextKey);
    canRestorePreviewKeyboardRef.current = () =>
      pickerScope.current.active &&
      navigation.isFocused() &&
      !props.disabled &&
      props.question.allowCustomAnswer !== false;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens a scope that native picker and paste callbacks check, and disposes preview keyboard restore timers on unmount
  useEffect(() => {
    const scope = { active: true };
    pickerScope.current = scope;
    previewKeyboard.mount();
    return () => {
      scope.active = false;
      previewKeyboard.dispose();
    };
  }, [previewKeyboard]);
  // Unmounted inputs never emit onBlur; explicitly release keyboard ownership.
  const releaseFocus = useEffectEvent(() => {
    if (focusedRef.current) onInputFocusChange?.(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases keyboard ownership on unmount, since an unmounted native input never emits blur
  useEffect(() => () => releaseFocus(), []);
  // A controlled value makes Fabric rebuild the native text on every keystroke, which discards
  // iOS's pending autocorrection. The input owns its text; the only outside write is an option
  // selection clearing the draft.
  const inputRef = useRef<TextInputInstance>(null);
  const [initialText] = useState(props.value);
  const nativeText = useRef(props.value);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes an option selection's cleared draft into the uncontrolled native input
  useEffect(() => {
    if (props.value !== "" || nativeText.current === "") return;
    nativeText.current = "";
    inputRef.current?.clear();
  }, [props.value]);
  const append = (
    key: string,
    attachments: Parameters<typeof appendComposerDraftAttachments>[1],
    addition: AttachmentAddition,
  ) => {
    if (!selectedThread) return 0;
    const current = appAtomRegistry.get(composerDraftsAtom);
    const otherCount = props.questions.reduce((count, question) => {
      const target = questionAttachmentDraftKey(
        selectedThread.environmentId,
        selectedThread.id,
        props.requestId,
        question.id,
      );
      return target === key ? count : count + (current[target]?.attachments.length ?? 0);
    }, 0);
    return appendComposerDraftAttachments(key, attachments, {
      maxAttachments: Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - otherCount),
      addition,
    });
  };
  const paste = useNativePaste((uris) => {
    const scope = pickerScope.current;
    if (!selectedThread || props.disabled || !configs.get(selectedThread.environmentId)) return;
    const key = questionAttachmentDraftKey(
      selectedThread.environmentId,
      selectedThread.id,
      props.requestId,
      props.question.id,
    );
    const preparation = startQuestionImagePreparation(key);
    void loadResizeImageAttachments()
      .then((resizeImages) => convertPastedImagesToAttachments({ uris, resizeImages }))
      .then((result) =>
        preparation.complete(result, {
          isActive: () => scope.active,
          append: (attachments, addition) => append(key, attachments, addition),
        }),
      )
      .then(({ error, rejected }) => {
        const problems = [
          ...(error ? [error] : []),
          ...(rejected > 0 ? [gt`Too many attachments.`] : []),
        ];
        if (problems.length) Dialog.alert(gt`Could not paste image`, problems.join("\n\n"));
      })
      .catch((error) =>
        Dialog.alert(gt`Could not paste image`, errorDisplayMessage(error, m) ?? gt`Try again.`),
      )
      .finally(preparation.finish);
  });
  const preparingAttachments = usePreparingComposerAttachments(key);
  if (!selectedThread || !key || props.question.allowCustomAnswer === false) return null;
  const { environmentId, id: threadId } = selectedThread;
  const capabilities = configs.get(environmentId)?.environment.capabilities;
  const canAttach = capabilities !== undefined;
  const attachments = draft.attachments;
  const pick = async (kind: ComposerMediaSource | "files") => {
    const scope = pickerScope.current;
    const picked = await settlePromise(async () => {
      const result = await pickQuestionAttachments({
        key,
        kind,
        maxUploadBytes: capabilities?.fileAttachments?.maxUploadBytes,
        resizeImages: await loadResizeImageAttachments(),
        isActive: () => scope.active,
        append: (attachments, addition) => append(key, attachments, addition),
      });
      if (result.error || result.rejected > 0)
        Dialog.alert(gt`Could not attach file`, result.error ?? gt`Too many attachments.`);
    });
    if (AsyncResult.isFailure(picked)) {
      const error = squashAtomCommandFailure(picked);
      Dialog.alert(gt`Could not attach file`, errorDisplayMessage(error, m) ?? gt`Try again.`);
    }
  };
  const dismissQuestionKeyboard = () => {
    inputRef.current?.blur();
    void KeyboardController.dismiss();
    Keyboard.dismiss();
  };
  const openFilePreview = (source: FilePreviewSource) => {
    previewKeyboard.openPreview({
      contextKey: key,
      isEditorFocused: focusedRef.current || inputRef.current?.isFocused() === true,
      isKeyboardVisible: KeyboardController.isVisible(),
      dismissKeyboard: dismissQuestionKeyboard,
    });
    setPreviewVideo(null);
    setPreviewFile(source);
  };
  const openVideoPreview = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    previewKeyboard.openPreview({
      contextKey: key,
      isEditorFocused: focusedRef.current || inputRef.current?.isFocused() === true,
      isKeyboardVisible: KeyboardController.isVisible(),
      dismissKeyboard: dismissQuestionKeyboard,
    });
    setPreviewFile(null);
    setPreviewVideo({ type: "local", attachment, sourceIdentifier });
  };
  const closePreview = () => {
    setPreviewFile(null);
    setPreviewVideo(null);
    previewKeyboard.closePreview({
      contextKey: key,
      canRestore: () => canRestorePreviewKeyboardRef.current(),
      focusEditor: () => inputRef.current?.focus(),
    });
  };
  return (
    <View className="gap-2">
      <ComposerAttachmentStrip
        environmentId={environmentId}
        attachments={attachments}
        preparingAttachments={preparingAttachments}
        onCancelPreparing={
          props.disabled ? undefined : (id) => cancelPreparingComposerAttachment(key, id)
        }
        onRemove={(id) => {
          if (!props.disabled) removeComposerDraftAttachment(key, id);
        }}
        onPressPreview={openFilePreview}
        onPressVideo={openVideoPreview}
        onPressDocument={(attachment) => {
          previewKeyboard.cancelPendingRestore();
          dismissQuestionKeyboard();
          navigation.navigate("ThreadAttachment", {
            environmentId: String(environmentId),
            threadId: String(threadId),
            attachmentId: attachment.id,
            name: attachment.name,
            mimeType: attachment.mimeType,
            sizeBytes: String(attachment.sizeBytes),
            draftKey: key,
          });
        }}
      />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <View className="flex-row items-center gap-2">
        {canAttach ? (
          <View className="shrink-0 rounded-full border" style={inputSurfaceStyle}>
            <ComposerAttachmentButton
              disabled={props.disabled}
              supportsFiles={capabilities.fileAttachments !== undefined}
              onPickMedia={pick}
              onPickFiles={() => pick("files")}
            />
          </View>
        ) : null}
        <TextInputWrapper onPaste={paste} style={{ flex: 1, minWidth: 0 }}>
          <TextInput
            ref={inputRef}
            defaultValue={initialText}
            multiline={props.question.initialAnswer !== undefined}
            submitBehavior={props.question.initialAnswer !== undefined ? "newline" : undefined}
            editable={!props.disabled}
            onChangeText={(text) => {
              nativeText.current = text;
              props.onChangeText(text);
            }}
            onFocus={() => {
              focusedRef.current = true;
              previewKeyboard.cancelPendingRestore();
              onInputFocusChange?.(true);
            }}
            onBlur={() => {
              focusedRef.current = false;
              onInputFocusChange?.(false);
            }}
            placeholder={
              props.question.options.length === 0
                ? gt`Type your answer`
                : props.hasSelectedOption
                  ? gt`Add note (optional)`
                  : gt`Or type a custom answer`
            }
            className="min-h-[46px] rounded-[14px] border px-3.5 py-2.5 font-sans text-base text-foreground"
            style={inputSurfaceStyle}
          />
        </TextInputWrapper>
      </View>
    </View>
  );
}
