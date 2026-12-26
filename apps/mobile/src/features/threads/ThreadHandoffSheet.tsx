import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  HANDOFF_LINK_DEFAULT_ACCESS,
  handoffLinkCandidates,
} from "@t3tools/client-runtime/handoff-request";
import {
  linkRequestFailureMessage,
  type LinkableMachine,
} from "@t3tools/client-runtime/link-request";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { defaultHandoffTarget } from "@t3tools/client-runtime/state/peerLinks";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  type AuthMcpClientAccess,
} from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import type { ServerSettingsPatch } from "@t3tools/contracts/settings";
import * as Result from "effect/Result";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { use, useContext, useEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { AndroidInWindowSheetScrollContext } from "../../components/ui/AndroidInWindowSheetScrollContext";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetGlassRoot } from "../../components/ui/SheetGlassRoot";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadShell } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { peerLinkEnvironment, useLinkableMachines } from "../../state/peerLinks";
import { mintPairingCodeOn } from "../../state/peerPairingCode";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadHandoffEnvironment, useLinkedEnvironmentsStatus } from "../../state/threadHandoff";
import {
  environmentThreadShells,
  startOpeningEnvironmentThread,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadHasQueuedMessages, useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "../settings/components/SettingsSection";
import { LINK_ACCESS_CHOICES } from "./LinkRequestCard";
import {
  stopAndMoveThread,
  waitForThreadToStop,
  type StopAndMoveOutcome,
  type StopAndMoveStage,
} from "./stopAndMoveThread";
import { useHandoffProject } from "./useHandoffProject";

const TITLE = msg`Continue on another machine`;
// Legacy Labs-era servers still gate peer links behind linkedEnvironmentsEnabled; newer servers
// enable linked environments unconditionally and ignore the retired field.
const ENABLE_LINKED_ENVIRONMENTS_INPUT = {
  patch: { linkedEnvironmentsEnabled: true } as unknown as ServerSettingsPatch,
} as const;

type HandoffTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
type HandoffProgressStage = "linking" | StopAndMoveStage;

/**
 * The linked and linkable machines a thread can move to. Picking a linked machine starts the move
 * and closes the sheet; connected-but-unlinked machines can be linked and moved inline, and if a
 * turn is currently running, the user can stop it first and move right after.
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
  const linksStatus = useLinkedEnvironmentsStatus(environmentId);
  const canUpdateSettings = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(
      environmentId,
      ENABLE_LINKED_ENVIRONMENTS_INPUT,
    ),
  );
  const sheetScroll = use(AndroidInWindowSheetScrollContext);
  const canEnableLinks = canUpdateSettings && !linksStatus.managed;
  const linksDisabled = linksStatus.loaded && linksStatus.supported && !linksStatus.enabled;
  // Matches LinkSeveralEnvironmentsAction in ConnectionsRouteScreen.
  const canLinkFromMobile = canLinkHere && environments.length - 1 >= 1;
  const optionsAtom = threadHandoffEnvironment.options({ environmentId, input: { threadId } });
  const targets = useEnvironmentQuery(linksStatus.enabled ? optionsAtom : null);
  const refreshTargets = useAtomRefresh(optionsAtom);
  const refreshLinks = useAtomRefresh(peerLinkEnvironment.list({ environmentId, input: {} }));
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "enable linked environments",
    reportFailure: false,
  });
  const link = useAtomCommand(peerLinkEnvironment.link, {
    // The failure cause holds the request, and with it the code; keep it out of the logs.
    reportFailure: false,
    reportDefect: false,
  });
  const [picked, setPicked] = useState<EnvironmentId>();
  const [access, setAccess] = useState<AuthMcpClientAccess>(HANDOFF_LINK_DEFAULT_ACCESS);
  const [enablingLinks, setEnablingLinks] = useState(false);
  const [progress, setProgress] = useState<{
    readonly target: EnvironmentId;
    readonly stage: HandoffProgressStage;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount state across Strict Mode replays and aborts any in-flight stop wait on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);
  // A message in the outbox exists only on this device, and a moved thread refuses it.
  const threadKey = scopedThreadKey(environmentId, threadId);
  const outboxWaiting = useQueuedThreadKeys().has(threadKey);
  const close = () => navigation.goBack();
  const busy = progress !== null || enablingLinks;

  const formatOutcomeError = (
    outcome: Exclude<StopAndMoveOutcome<unknown>, { readonly kind: "moved" | "cancelled" }>,
  ): string => {
    if (outcome.kind === "timeout") {
      return gt`The turn is still stopping. Wait a moment or stop it in the thread, then try again.`;
    }
    if (outcome.kind === "outbox_waiting") {
      return gt`A message is still waiting to send from this device. Send or discard it first.`;
    }
    if (outcome.error instanceof Error && outcome.error.message.trim().length > 0) {
      return outcome.error.message;
    }
    return outcome.stage === "stopping"
      ? gt`Could not stop the current turn.`
      : gt`Could not move the thread.`;
  };

  const enableLinks = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setEnablingLinks(true);
    setError(null);
    const result = await updateSettings({
      environmentId,
      input: ENABLE_LINKED_ENVIRONMENTS_INPUT,
    }).finally(() => {
      inFlightRef.current = false;
      if (mountedRef.current) setEnablingLinks(false);
    });
    if (!mountedRef.current) return;
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error ? failure.message : gt`Could not enable Linked environments.`,
      );
      return;
    }
    const updated = result.value as { readonly linkedEnvironmentsEnabled?: boolean };
    if (updated.linkedEnvironmentsEnabled === false) {
      setError(
        gt`Could not enable Linked environments on this machine. Update T3 Code on that machine or turn it on in Settings → Labs.`,
      );
      return;
    }
    refreshTargets();
    refreshLinks();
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
    if (mountedRef.current) setProgress(null);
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

  const options = linksStatus.enabled ? (targets.data?.options ?? []) : [];
  const linkable = handoffLinkCandidates(
    useLinkableMachines(environmentId, linksStatus.enabled),
  ).filter(
    (machine) =>
      linksStatus.enabled &&
      targets.data !== null &&
      canLinkHere &&
      !options.some((option) => option.environmentId === machine.environmentId),
  );

  const activeTarget = progress?.target;
  const pickedOption =
    activeTarget !== undefined
      ? options.find((option) => option.environmentId === activeTarget)
      : picked !== undefined
        ? options.find((option) => option.environmentId === picked)
        : isRunning
          ? defaultHandoffTarget(options, undefined)
          : undefined;
  const pickedLinkable =
    activeTarget !== undefined
      ? linkable.find((machine) => machine.environmentId === activeTarget)
      : picked !== undefined
        ? linkable.find((machine) => machine.environmentId === picked)
        : options.length === 0 && linkable.length === 1
          ? linkable[0]
          : undefined;
  // This device creates the link's code there, which its session must be allowed to.
  const mayLinkPicked = useEnvironmentScope(
    pickedLinkable?.environmentId ?? null,
    AuthAccessWriteScope,
  );
  const toLink = mayLinkPicked ? pickedLinkable : undefined;
  const chosen = pickedLinkable === undefined ? pickedOption : undefined;
  const selectedId = (toLink ?? chosen)?.environmentId;
  const needsProject =
    toLink !== undefined
      ? targets.data?.scratch !== true
      : chosen?.projectSelectionRequired === true;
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

  /** Links the thread's environment to `machine`; resolves to what went wrong, or null. */
  const linkTo = async (machine: LinkableMachine): Promise<unknown> => {
    const [url, ...alternateUrls] = machine.urls;
    if (url === undefined) return "interrupted";
    const code = await mintPairingCodeOn(machine.environmentId, access);
    if (Result.isFailure(code)) return code.failure;
    const linked = await link({
      environmentId,
      input: {
        url,
        ...(alternateUrls.length === 0 ? {} : { alternateUrls }),
        pairingCode: code.success,
        access,
        expectedEnvironmentId: machine.environmentId,
        expectedLabel: machine.label,
      },
    });
    if (linked._tag !== "Failure") return null;
    return isAtomCommandInterrupted(linked) ? "interrupted" : squashAtomCommandFailure(linked);
  };

  /** Links to a machine this client is connected to, then stops (if needed) and moves the thread. */
  const linkAndMove = async (machine: LinkableMachine, projectId?: ProjectId) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    void Haptics.selectionAsync();
    setError(null);
    setProgress({ target: machine.environmentId, stage: "linking" });
    const failure = await linkTo(machine);
    if (!mountedRef.current) {
      inFlightRef.current = false;
      return;
    }
    if (failure !== null) {
      inFlightRef.current = false;
      setProgress(null);
      if (failure !== "interrupted") setError(linkRequestFailureMessage(failure, m));
      return;
    }
    refreshTargets();
    refreshLinks();
    if (threadHasQueuedMessages(threadKey)) {
      inFlightRef.current = false;
      setProgress(null);
      setError(gt`A message is still waiting to send from this device. Send or discard it first.`);
      return;
    }
    inFlightRef.current = false;
    if (project.clone) {
      if (!isRunning) {
        setProgress(null);
        project.clone();
      } else {
        await cloneAndMove(machine.environmentId, project.clone);
      }
      return;
    }
    await choose(machine.environmentId, projectId);
  };

  const activeMachineLabel =
    progress === null
      ? null
      : (options.find((option) => option.environmentId === progress.target)?.label ??
        linkable.find((machine) => machine.environmentId === progress.target)?.label ??
        null);
  const showPrimaryAction =
    !linksDisabled &&
    (options.length > 0 || linkable.length > 0) &&
    (isRunning || busy || toLink !== undefined || (needsProject && selectedId !== undefined));
  const primaryActionDisabled =
    busy ||
    outboxWaiting ||
    (chosen === undefined && toLink === undefined) ||
    (isRunning && !canOperateThread) ||
    (needsProject && !project.projectId && !project.clone);
  const primaryActionLabel =
    progress?.stage === "linking"
      ? gt`Linking…`
      : progress?.stage === "stopping"
        ? gt`Stopping current turn…`
        : progress?.stage === "moving"
          ? activeMachineLabel
            ? gt`Moving to ${{ machine: activeMachineLabel }}…`
            : gt`Moving…`
          : isRunning
            ? project.clone
              ? gt`Stop, add project, and move`
              : toLink !== undefined
                ? gt`Stop, link, and move`
                : chosen !== undefined
                  ? gt`Stop and move to ${{ machine: chosen.label }}`
                  : gt`Stop and move`
            : project.clone
              ? gt`Add project and move`
              : toLink !== undefined
                ? gt`Link and move`
                : gt`Move`;

  const handleAndroidSheetScroll =
    Platform.OS === "android" && sheetScroll !== null
      ? (event: NativeSyntheticEvent<NativeScrollEvent>) => {
          sheetScroll.scrollOffsetY.set(event.nativeEvent.contentOffset.y);
        }
      : undefined;

  const content = (
    <ScrollView
      nestedScrollEnabled
      className="flex-1"
      overScrollMode={Platform.OS === "android" ? "never" : undefined}
      onScroll={handleAndroidSheetScroll}
      scrollEventThrottle={handleAndroidSheetScroll ? 16 : undefined}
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
              ? gt`A turn is currently running. Stop it first to move this thread.`
              : gt`A turn is currently running, and this connection does not have permission to stop it.`}
          </Text>
        </View>
      ) : null}
      {outboxWaiting ? (
        <Text accessibilityRole="alert" className="pt-2 text-sm text-danger-foreground">
          <T>A message is still waiting to send from this device. Send or discard it first.</T>
        </Text>
      ) : null}
      {linksDisabled ? (
        <View className="gap-3 pt-4">
          <Text className="text-sm leading-normal text-foreground-muted">
            {canEnableLinks
              ? gt`Linked environments is turned off on this machine. Turn it on to move this thread.`
              : gt`Linked environments is turned off on this machine. Turn it on in Settings → Labs to move threads.`}
          </Text>
          {canEnableLinks ? (
            <Button
              label={gt`Enable Linked environments`}
              tone="primary"
              fullWidth
              loading={enablingLinks}
              disabled={busy}
              onPress={() => void enableLinks()}
            />
          ) : null}
        </View>
      ) : !linksStatus.enabled ? (
        <Text className="pt-4 text-sm text-foreground-muted">
          {!linksStatus.loaded
            ? gt`Asking linked machines…`
            : gt`This machine has no linked machines.`}
        </Text>
      ) : targets.data === null ? (
        <Text className="pt-4 text-sm text-foreground-muted">
          {targets.error ?? gt`Asking linked machines…`}
        </Text>
      ) : options.length === 0 && linkable.length === 0 ? (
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
              label={gt`Open Environments`}
              tone="secondary"
              onPress={() => {
                close();
                navigation.navigate("Connections");
              }}
            />
          ) : null}
        </View>
      ) : (
        <>
          {options.map((option) => {
            const unavailable = option.reason !== null && !option.projectSelectionRequired;
            const disabled =
              unavailable || busy || outboxWaiting || (isRunning && !canOperateThread);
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
                        ? gt`Stopping current turn…`
                        : gt`Moving to ${{ machine: option.label }}…`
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
          })}
          {linkable.map((machine) => {
            const disabled = busy || outboxWaiting || (isRunning && !canOperateThread);
            const selected = pickedLinkable?.environmentId === machine.environmentId;
            const rowActive = progress?.target === machine.environmentId;
            return (
              <Pressable
                key={machine.environmentId}
                accessibilityRole="radio"
                accessibilityState={{
                  disabled,
                  busy: rowActive,
                  selected,
                }}
                disabled={disabled}
                onPress={() => {
                  setError(null);
                  setPicked(machine.environmentId);
                }}
                className="flex-row items-center gap-3 border-b border-border py-3.5 active:opacity-70 disabled:opacity-50"
              >
                <EnvironmentMachineSymbol
                  kind={machine.machine}
                  size={18}
                  tintColorClassName="accent-foreground-muted"
                />
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-t3-bold text-foreground" numberOfLines={1}>
                    {rowActive
                      ? progress.stage === "linking"
                        ? gt`Linking…`
                        : progress.stage === "stopping"
                          ? gt`Stopping current turn…`
                          : gt`Moving to ${{ machine: machine.label }}…`
                      : machine.label}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{gt`Not linked yet`}</Text>
                </View>
                {selected ? (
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
          })}
        </>
      )}
      {pickedLinkable !== undefined && !mayLinkPicked ? (
        <Text className="pt-3 text-xs text-foreground-muted">
          {gt`This device may not create a link on ${{ machine: pickedLinkable.label }}. Link it from Settings on a device that can.`}
        </Text>
      ) : null}
      {toLink !== undefined ? (
        <View className="gap-3 pt-4">
          <Text className="text-xs text-foreground-muted">
            {gt`This machine is not linked to ${{ machine: toLink.label }} yet. Moving the thread links them first, with a code this device creates there. Choose what agents here may do there.`}
          </Text>
          <SettingsSection title={gt`What agents here may do there`}>
            {/* A thread cannot be moved over a read-only link. */}
            {LINK_ACCESS_CHOICES.filter((choice) => choice.access !== "read-only").map(
              (choice, index) => (
                <ListChoiceRow
                  key={choice.access}
                  label={m(choice.label)}
                  description={m(choice.description)}
                  selected={choice.access === access}
                  separated={index > 0}
                  disabled={busy}
                  onPress={() => setAccess(choice.access)}
                />
              ),
            )}
          </SettingsSection>
        </View>
      ) : null}
      {project.picker ? <View className="pt-4">{project.picker}</View> : null}
      {needsProject &&
      project.picker === null &&
      project.clone === undefined &&
      selectedId !== undefined ? (
        <Text className="pt-3 text-xs text-foreground-muted">
          {chosen?.reason ?? gt`No project is available on this machine.`}
        </Text>
      ) : null}
      {showPrimaryAction ? (
        <View className="pt-4">
          <Button
            label={primaryActionLabel}
            tone="primary"
            fullWidth
            loading={busy}
            disabled={primaryActionDisabled}
            onPress={() => {
              if (toLink !== undefined) {
                void linkAndMove(toLink, project.projectId);
              } else if (chosen !== undefined) {
                if (project.clone) {
                  void cloneAndMove(chosen.environmentId, project.clone);
                } else {
                  void choose(chosen.environmentId, project.projectId);
                }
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
