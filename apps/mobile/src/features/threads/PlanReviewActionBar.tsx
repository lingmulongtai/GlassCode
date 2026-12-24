import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { TextInput, View } from "react-native";

import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { cn } from "../../lib/cn";

export function PlanReviewActionBar(props: {
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly sticky?: boolean;
  readonly proceedLabel?: string;
  readonly onProceed: () => void | Promise<void>;
  readonly onRequestChanges: (notes: string) => void | Promise<void>;
}) {
  const gt = useGT();
  const [revising, setRevising] = useState(false);
  const [notes, setNotes] = useState("");
  const canSendNotes = notes.trim().length > 0 && !props.disabled && !props.busy;

  const submitNotes = async () => {
    const trimmed = notes.trim();
    if (!trimmed || props.disabled || props.busy) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    await props.onRequestChanges(trimmed);
    setNotes("");
    setRevising(false);
  };

  const inner = (
    <View className={cn("gap-2.5", props.sticky ? "px-4 py-3" : "pt-1")}>
      {revising ? (
        <View className="gap-2">
          <TextInput
            accessibilityLabel={gt`Revision notes`}
            autoFocus
            multiline
            editable={!props.disabled && !props.busy}
            value={notes}
            onChangeText={setNotes}
            placeholder={gt`Describe what to change in the plan…`}
            placeholderTextColorClassName="accent-foreground-muted"
            className="max-h-28 min-h-[72px] rounded-xl border border-border bg-card/70 px-3 py-2 text-sm text-foreground"
            textAlignVertical="top"
          />
          <View className="flex-row items-center justify-end gap-2">
            <Button
              label={gt`Cancel`}
              tone="secondary"
              disabled={props.busy}
              onPress={() => {
                setRevising(false);
                setNotes("");
              }}
            />
            <Button
              label={props.busy ? gt`Sending…` : gt`Send changes`}
              tone="primary"
              disabled={!canSendNotes}
              onPress={() => void submitNotes()}
            />
          </View>
        </View>
      ) : (
        <View className="flex-row items-center gap-2">
          <View className="flex-1">
            <Button
              label={gt`Request changes`}
              tone="secondary"
              disabled={props.disabled || props.busy}
              onPress={() => {
                void Haptics.selectionAsync();
                setRevising(true);
              }}
            />
          </View>
          <View className="flex-1">
            <Button
              label={props.busy ? gt`Starting…` : (props.proceedLabel ?? gt`Proceed`)}
              tone="primary"
              disabled={props.disabled || props.busy}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                void props.onProceed();
              }}
            />
          </View>
        </View>
      )}
    </View>
  );

  if (!props.sticky) {
    return inner;
  }

  return (
    <GlassSurface
      glassEffectStyle="regular"
      tuningGroup="controls"
      backdropChannel="content"
      cornerRadius={20}
      style={{ overflow: "hidden" }}
    >
      {inner}
    </GlassSurface>
  );
}
