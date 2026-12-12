import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { defaultHandoffTarget } from "@t3tools/client-runtime/state/peerLinks";
import {
  AuthOrchestrationOperateScope,
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetGlassRoot } from "../../components/ui/SheetGlassRoot";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadShell } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { threadHandoffEnvironment } from "../../state/threadHandoff";
import {
  environmentThreadShells,
  startOpeningEnvironmentThread,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadHasQueuedMessages, useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  stopAndMoveThread,
  waitForThreadToStop,
  type StopAndMoveOutcome,
  type StopAndMoveStage,
} from "./stopAndMoveThread";
import { useHandoffProject } from "./useHandoffProject";

const TITLE = msg("Continue on another machine");

type HandoffTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

/**
 * The linked machines a thread can move to. Picking one starts the move and closes the sheet;
 * if a turn is currently running, the user can stop it first and move right after.
 */
export function ThreadHandoffSheet({ route }: StaticScreenProps<HandoffTarget>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const registry = useContext(RegistryContext);
  const insets = useSafeAreaInsets();
  const { environments, presentationById } = useEnvironments();
  const threadRef = { environmentId, threadId };
  const thread = useThreadShell(threadRef);
  const shellAtom = environmentThreadShells.threadShellAtom(threadRef);
  const isRunning = threadRuntimeIsActive(thread?.runtime);
  const canOperateThread = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canLinkHere = useAtomValue(peerLinkEnvironment.link.permissionAtom(environmentId));
  // Matches LinkSeveralEnvironmentsAction in ConnectionsRouteScreen.
  const canLinkFromMobile = canLinkHere && environments.length - 1 >= 2;
  const targets = useEnvironmentQuery(
    threadHandoffEnvironment.options({ environmentId, input: { threadId } }),
  );
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const [picked, setPicked] = useState<EnvironmentId>();
  const [progress, setProgress] = useState<{
    readonly target: EnvironmentId;
    readonly stage: StopAndMoveStage;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any in-flight stop wait when the handoff sheet unmounts
  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );
  // A message in the outbox exists only on this device, and a moved thread refuses it.
  const threadKey = scopedThreadKey(environmentId, threadId);
  const outboxWaiting = useQueuedThreadKeys().has(threadKey);
  const close = () => navigation.goBack();
  const busy = progress !== null;

  const formatOutcomeError = (
    outcome: Exclude<StopAndMoveOutcome<unknown>, { readonly kind: "moved" | "cancelled" }>,
  ): string => {
    if (outcome.kind === "timeout") {
      return gt(
        "The turn is still stopping. Wait a moment or stop it in the thread, then try again.",
      );
    }
    if (outcome.kind === "outbox_waiting") {
      return gt("A message is still waiting to send from this device. Send or discard it first.");
    }
    if (outcome.error instanceof Error && outcome.error.message.trim().length > 0) {
      return outcome.error.message;
    }
    return outcome.stage === "stopping"
      ? gt("Could not stop the current turn.")
      : gt("Could not move the thread.");
  };

  const runWithOptionalStop = async <Value,>(
    target: EnvironmentId,
    action: () => Promise<
      Parameters<typeof stopAndMoveThread<Value>>[0]["startHandoff"] extends () => Promise<infer R>
        ? R
        : never
    >,
  ) => {
    if (inFlightRef.current) return null;
    inFlightRef.current = true;
    void Haptics.selectionAsync();
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setProgress({
      target,
      stage: threadRuntimeIsActive(registry.get(shellAtom)?.runtime) ? "stopping" : "moving",
    });

    const outcome = await stopAndMoveThread({
      isRunning: () => threadRuntimeIsActive(registry.get(shellAtom)?.runtime),
      interruptTurn: () => {
        const activeRunId = registry.get(shellAtom)?.runtime?.activeRunId ?? null;
        return interruptTurn({
          environmentId,
          input: activeRunId === null ? { threadId } : { threadId, runId: activeRunId },
        });
      },
      waitUntilStopped: (signal) => waitForThreadToStop(registry, shellAtom, signal),
      hasQueuedOutbox: () => threadHasQueuedMessages(threadKey),
      startHandoff: action,
      onStage: (stage) => setProgress({ target, stage }),
      signal: controller.signal,
    });

    inFlightRef.current = false;
    if (abortRef.current === controller) abortRef.current = null;
    setProgress(null);
    return outcome;
  };

  const choose = async (target: EnvironmentId, projectId?: ProjectId) => {
    const outcome = await runWithOptionalStop(target, () =>
      start({
        environmentId,
        input: {
          threadId,
          environmentId: target,
          ...(projectId === undefined ? {} : { projectId }),
        },
      }),
    );
    if (outcome === null || outcome.kind === "cancelled") return;
    if (outcome.kind !== "moved") {
      setError(formatOutcomeError(outcome));
      return;
    }
    const moved = outcome.value;
    const connectedThere =
      moved.state === "departed" &&
      presentationById.get(moved.environmentId)?.connection.phase === "connected";
    if (moved.state === "departed" && connectedThere) {
      startOpeningEnvironmentThread(moved.environmentId, moved.threadId);
    }
    // Dismissed meanwhile, a plain goBack would pop the screen underneath instead.
    if (!navigation.isFocused()) return;
    const routes = navigation.getState()?.routes;
    const under = routes && routes.length >= 2 ? routes[routes.length - 2] : undefined;
    const underParams = under?.params as
      | { readonly environmentId?: string; readonly threadId?: string }
      | undefined;
    const openedFromSourceThread =
      under?.name === "Thread" &&
      underParams?.environmentId === environmentId &&
      underParams?.threadId === threadId;
    close();
    // When opened from the thread screen, ThreadHandoffCard follows the move once it refocuses.
    // When opened from the thread list, open the moved thread directly.
    if (moved.state === "departed" && !openedFromSourceThread) {
      selectDetail({
        name: "Thread",
        params: connectedThere
          ? { environmentId: moved.environmentId, threadId: moved.threadId }
          : { environmentId, threadId },
      });
    }
  };

  const options = targets.data?.options ?? [];
  const chosen =
    progress !== null
      ? options.find((option) => option.environmentId === progress.target)
      : isRunning
        ? defaultHandoffTarget(options, picked)
        : options.find((option) => option.environmentId === picked);
  const selectedId = chosen?.environmentId;
  const needsProject = chosen?.projectSelectionRequired === true;
  const project = useHandoffProject(
    { environmentId, threadId },
    selectedId,
    needsProject,
    busy || outboxWaiting,
    chosen?.projectChoices,
  );

  const cloneAndMove = async (target: EnvironmentId, launchClone: () => void) => {
    if (!isRunning) {
      launchClone();
      return;
    }
    const outcome = await runWithOptionalStop(target, async () => {
      launchClone();
      return AsyncResult.success(undefined);
    });
    if (outcome !== null && outcome.kind !== "moved" && outcome.kind !== "cancelled") {
      setError(formatOutcomeError(outcome));
    }
  };

  const activeMachineLabel =
    progress === null
      ? null
      : (options.find((option) => option.environmentId === progress.target)?.label ?? null);
  const showPrimaryAction =
    options.length > 0 && (isRunning || busy || (needsProject && selectedId !== undefined));
  const primaryActionDisabled =
    busy ||
    outboxWaiting ||
    chosen === undefined ||
    (isRunning && !canOperateThread) ||
    (needsProject && !project.projectId && !project.clone);
  const primaryActionLabel =
    progress?.stage === "stopping"
      ? gt("Stopping current turn…")
      : progress?.stage === "moving"
        ? activeMachineLabel
          ? gt("Moving to {machine}…", { machine: activeMachineLabel })
          : gt("Moving…")
        : isRunning
          ? project.clone
            ? gt("Stop, add project, and move")
            : chosen !== undefined
              ? gt("Stop and move to {machine}", { machine: chosen.label })
              : gt("Stop and move")
          : project.clone
            ? gt("Add project and move")
            : gt("Move");

  const content = (
    <ScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerClassName="px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      <Text className="pb-2 text-sm leading-normal text-foreground-secondary">
        <T>
          The thread moves with its conversation and its code, including commits you have not pushed
          and uncommitted changes. This copy becomes read-only.
        </T>
      </Text>
      {isRunning ? (
        <View className="mt-1 mb-2 rounded-xl border border-border-subtle bg-subtle px-3.5 py-2.5">
          <Text className="text-sm text-foreground">
            {canOperateThread
              ? gt("A turn is currently running. Stop it first to move this thread.")
              : gt(
                  "A turn is currently running, and this connection does not have permission to stop it.",
                )}
          </Text>
        </View>
      ) : null}
      {outboxWaiting ? (
        <Text accessibilityRole="alert" className="pt-2 text-sm text-danger-foreground">
          <T>A message is still waiting to send from this device. Send or discard it first.</T>
        </Text>
      ) : null}
      {targets.data === null ? (
        <Text className="pt-4 text-sm text-foreground-muted">
          {targets.error ?? gt("Asking linked machines…")}
        </Text>
      ) : options.length === 0 ? (
        <View className="gap-3 pt-4">
          <Text className="text-sm leading-normal text-foreground-muted">
            {canLinkFromMobile ? (
              <T>
                This machine has no linked machines yet. Link your saved machines in Environments on
                this device, or open Settings → Connections on desktop or web.
              </T>
            ) : (
              <T>
                This machine has no linked machines yet. Open Settings → Connections on desktop or
                web to link another machine with a pairing code (enable Linked environments in Labs
                on both machines first if needed).
              </T>
            )}
          </Text>
          {canLinkFromMobile ? (
            <Button
              label={gt("Open Environments")}
              tone="secondary"
              onPress={() => {
                close();
                navigation.navigate("Connections");
              }}
            />
          ) : null}
        </View>
      ) : (
        options.map((option) => {
          const unavailable = option.reason !== null && !option.projectSelectionRequired;
          const disabled = unavailable || busy || outboxWaiting || (isRunning && !canOperateThread);
          const selected = chosen?.environmentId === option.environmentId;
          const rowActive = progress?.target === option.environmentId;
          const machineKind = resolveEnvironmentMachineKind(
            environments.find((environment) => environment.environmentId === option.environmentId)
              ?.serverConfig ?? null,
          );
          return (
            <Pressable
              key={option.environmentId}
              accessibilityRole={isRunning ? "radio" : "button"}
              accessibilityState={{
                disabled,
                busy: rowActive,
                ...(isRunning ? { selected } : {}),
              }}
              disabled={disabled}
              onPress={() => {
                setError(null);
                if (isRunning || option.projectSelectionRequired) {
                  setPicked(option.environmentId);
                } else {
                  void choose(option.environmentId);
                }
              }}
              className="flex-row items-center gap-3 border-b border-border py-3.5 active:opacity-70 disabled:opacity-50"
            >
              <EnvironmentMachineSymbol
                kind={machineKind}
                size={18}
                tintColorClassName="accent-foreground-muted"
              />
              <View className="min-w-0 flex-1">
                <Text className="text-base font-t3-bold text-foreground" numberOfLines={1}>
                  {rowActive
                    ? progress.stage === "stopping"
                      ? gt("Stopping current turn…")
                      : gt("Moving to {machine}…", { machine: option.label })
                    : option.label}
                </Text>
                {option.reason === null ? null : (
                  <Text className="text-xs text-foreground-muted">{option.reason}</Text>
                )}
              </View>
              {selected && (isRunning || needsProject) ? (
                <SymbolView
                  name="checkmark"
                  size={16}
                  tintColorClassName="accent-icon"
                  type="monochrome"
                  weight="semibold"
                />
              ) : null}
            </Pressable>
          );
        })
      )}
      {project.picker}
      {showPrimaryAction ? (
        <View className="pt-4">
          <Button
            label={primaryActionLabel}
            tone="primary"
            fullWidth
            loading={busy}
            disabled={primaryActionDisabled}
            onPress={() => {
              if (chosen === undefined) return;
              if (project.clone) {
                void cloneAndMove(chosen.environmentId, project.clone);
              } else {
                void choose(chosen.environmentId, project.projectId);
              }
            }}
          />
        </View>
      ) : null}
      {error === null ? null : (
        <Text accessibilityRole="alert" className="pt-3 text-sm text-danger-foreground">
          {error}
        </Text>
      )}
    </ScrollView>
  );

  if (Platform.OS === "ios") {
    return (
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader presentation="native" title={m(TITLE)} onClose={close} />
        {content}
      </View>
    );
  }

  return (
    <SheetGlassRoot>
      <AppBar sheet title={m(TITLE)} hideBottomBorder onBack={close} />
      <ScreenContent>{content}</ScreenContent>
    </SheetGlassRoot>
  );
}
