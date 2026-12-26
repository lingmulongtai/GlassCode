import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { proposedPlanTitle, stripDisplayedPlanMarkdown } from "@t3tools/shared/proposedPlanText";
import { useMessages, useGT } from "gt-react-native";

import { useRef, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { projectEnvironment } from "../../state/projects";
import { sendThreadComposerDraft } from "../../state/send-thread-composer-draft";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { CopyTextButton } from "./CopyTextButton";
import { PlanReviewActionBar } from "./PlanReviewActionBar";

export function ProposedPlanCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId | undefined;
  readonly workspaceRoot: string | null | undefined;
  readonly markdown: string;
  readonly renderMarkdown: (text: string) => ReactNode;
}) {
  const m = useMessages();
  const gt = useGT();
  const canWrite = useAtomValue(projectEnvironment.writeFile.permissionAtom(props.environmentId));
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [sendingPlanAction, setSendingPlanAction] = useState(false);
  const [lastPath, setLastPath] = useState("plan.md");
  const contents = `${props.markdown.trimEnd()}\n`;

  const sendPlanResponse = async (text: string) => {
    if (!props.threadId || !canOperate || sendingPlanAction) return;
    setSendingPlanAction(true);
    const result = await sendThreadComposerDraft({
      environmentId: props.environmentId,
      threadId: props.threadId,
      detachedDraft: { text, attachments: [] },
      resolve: m,
    }).finally(() => setSendingPlanAction(false));
    if (!result.ok) {
      Dialog.alert(gt`Could not send message`, result.reason);
    }
  };

  const save = async (path: string) => {
    const relativePath = path.trim();
    if (!canWrite || !props.workspaceRoot || inFlight.current) return;
    if (!relativePath) {
      Dialog.alert(gt`Enter a workspace path`);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setLastPath(relativePath);
    const result = await writeFile({
      environmentId: props.environmentId,
      input: { cwd: props.workspaceRoot, relativePath, contents },
    }).finally(() => {
      inFlight.current = false;
      setSaving(false);
    });
    if (result._tag === "Success") {
      Dialog.alert(gt`Plan saved to workspace`, result.value.relativePath);
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(gt`Could not save plan`, errorDisplayMessage(error, m) ?? String(error));
    }
  };

  const content = (
    <>
      <View className="flex-row items-center gap-2">
        <Text accessibilityRole="header" className="flex-1 font-t3-bold text-base text-foreground">
          {proposedPlanTitle(props.markdown) ?? gt`Proposed plan`}
        </Text>
        <CopyTextButton accessibilityLabel={gt`Copy plan`} text={contents} />
      </View>
      {props.renderMarkdown(stripDisplayedPlanMarkdown(props.markdown))}
      <View className="flex-row">
        <Button
          label={saving ? gt`Saving...` : gt`Save to workspace`}
          tone="secondary"
          disabled={!canWrite || !props.workspaceRoot || saving}
          onPress={() =>
            Dialog.prompt({
              title: gt`Save plan to workspace`,
              // The write replaces an existing file, and the RPC has no create-only mode.
              message: gt`Enter a path relative to the thread's workspace. A file already at that path is replaced.`,
              initialValue: lastPath,
              confirmText: gt({ context: "verb, confirm button" })`Save`,
              onConfirm: (path) => void save(path),
            })
          }
        />
      </View>
      {props.threadId && canOperate ? (
        <View className="border-t border-border-subtle pt-2">
          <PlanReviewActionBar
            busy={sendingPlanAction}
            disabled={!canOperate}
            onProceed={() => sendPlanResponse("Proceed with the proposed plan.")}
            onRequestChanges={(notes) =>
              sendPlanResponse(`Please revise the proposed plan:\n${notes}`)
            }
          />
        </View>
      ) : null}
    </>
  );
  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={20}
        blurRadius={16}
        refraction={0.18}
        className="mb-3 gap-3 p-4"
      >
        {content}
      </GlassSurface>
    );
  }
  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      {content}
    </View>
  );
}
