import { Button } from "../../components/ui/Button";
import {
  codexFeedbackNotice,
  type CodexFeedbackSubmission,
} from "@t3tools/client-runtime/state/threads";
import { useGT, useMessages } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";

export function ComposerFeedback({
  submission,
  onDismiss,
}: {
  readonly submission: CodexFeedbackSubmission;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const isDark = useControlTheme().colorScheme === "dark";
  const isAndroid = Platform.OS === "android";
  const notice = codexFeedbackNotice(submission, m);
  if (!notice) return null;
  const content = (
    <>
      <View className="flex-row items-center gap-3">
        <Text accessibilityLiveRegion="polite" className="min-w-0 flex-1 text-sm text-foreground">
          {notice.title}
        </Text>
        {submission.status !== "uploading" ? (
          <Pressable
            accessibilityLabel={gt`Dismiss feedback notice`}
            accessibilityRole="button"
            hitSlop={12}
            onPress={onDismiss}
            className="p-1 active:opacity-60"
          >
            <SymbolView
              name="xmark"
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>
      {notice.description ? (
        <Text selectable className="text-xs text-foreground-muted">
          {notice.description}
        </Text>
      ) : null}
      {submission.status === "sent" ? (
        <Button
          label={gt`Copy ID`}
          tone="text"
          onPress={() =>
            copyTextWithHaptic(submission.feedbackId, { target: "Codex feedback thread ID" })
          }
        />
      ) : null}
    </>
  );
  return (
    <View className="px-4 pb-3">
      {isAndroid || Platform.OS === "ios" ? (
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="content"
          sampleSiblingScopes
          cornerRadius={20}
          blurRadius={16}
          refraction={0.22}
          tintColor={
            isAndroid
              ? isDark
                ? "rgba(10, 15, 26, 0.56)"
                : "rgba(248, 250, 255, 0.76)"
              : undefined
          }
          rimColor={
            isAndroid
              ? isDark
                ? "rgba(255, 255, 255, 0.14)"
                : "rgba(15, 23, 42, 0.12)"
              : undefined
          }
          className="gap-2 p-4"
        >
          {content}
        </GlassSurface>
      ) : (
        <View className="gap-2 rounded-[20px] border-continuous bg-card p-4">{content}</View>
      )}
    </View>
  );
}
