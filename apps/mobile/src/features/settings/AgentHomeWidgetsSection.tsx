import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { HomeWidget } from "@t3tools/contracts/homeWidget";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { m as mNow } from "../../i18n/messages";
import { subscribeAppActive } from "../../lib/appState";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { addHomeWidgetToHomeScreen } from "../../widgets/addHomeWidget";
import {
  getPinnedNativeHomeWidgetKeys,
  homeWidgetKey,
  summarizeHomeWidget,
} from "../../widgets/homeWidgets";
import { isUnsupportedHomeWidgetsServer } from "../../widgets/homeWidgetsRuntime";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "./components/SettingsSection";

interface EnvironmentTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

/**
 * Settings section listing agent-made interactive Home Screen widgets across connected
 * environments, with one-tap Android pinning, thread navigation, and delete actions.
 */
export function AgentHomeWidgetsSection() {
  const gt = useGT();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const [pinnedKeys, setPinnedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const mountedRef = useRef(true);
  const followUpTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const refreshPinned = useCallback(() => {
    if (Platform.OS !== "android") return;
    void getPinnedNativeHomeWidgetKeys().then((keys) => {
      if (mountedRef.current) setPinnedKeys(new Set(keys));
    });
  }, []);

  const schedulePinnedRefresh = useCallback(() => {
    refreshPinned();
    if (Platform.OS !== "android") return;
    for (const delay of [600, 1800]) {
      followUpTimersRef.current.push(setTimeout(refreshPinned, delay));
    }
  }, [refreshPinned]);

  useFocusEffect(
    useCallback(() => {
      refreshPinned();
    }, [refreshPinned]),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-checks actual pinned widget ids on foreground return and cleans up follow-up timers
  useEffect(() => {
    mountedRef.current = true;
    if (Platform.OS !== "android") {
      return () => {
        mountedRef.current = false;
      };
    }
    const unsubscribeActive = subscribeAppActive(refreshPinned);
    return () => {
      mountedRef.current = false;
      unsubscribeActive();
      for (const timer of followUpTimersRef.current) clearTimeout(timer);
      followUpTimersRef.current = [];
    };
  }, [refreshPinned]);

  const targets: EnvironmentTarget[] = [...presentations.entries()].map(
    ([environmentId, presentation]) => ({
      environmentId,
      label: presentation.entry.target.label,
    }),
  );

  if (targets.length === 0) {
    return (
      <SettingsSection
        title={gt`Agent-made widgets`}
        footer={gt`Ask an agent in trine for a widget, such as “a widget with my open PRs”, then add it to your Home Screen.`}
      >
        <View className="p-4">
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Connect an environment to view widgets created by agents.`}
          </Text>
        </View>
      </SettingsSection>
    );
  }

  return (
    <View className="gap-4">
      {targets.map((target) => (
        <EnvironmentAgentWidgetsSection
          key={target.environmentId}
          target={target}
          showEnvironmentName={targets.length > 1}
          pinnedKeys={pinnedKeys}
          onPinnedChanged={refreshPinned}
          onPinRequested={schedulePinnedRefresh}
        />
      ))}
    </View>
  );
}

function EnvironmentAgentWidgetsSection(props: {
  readonly target: EnvironmentTarget;
  readonly showEnvironmentName: boolean;
  readonly pinnedKeys: ReadonlySet<string>;
  readonly onPinnedChanged: () => void;
  readonly onPinRequested: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { colorScheme, colors } = useControlTheme();
  const isDark = colorScheme === "dark";
  const selectDetail = useSelectWorkspaceDetail();
  const { environmentId, label } = props.target;
  const result = useAtomValue(serverEnvironment.homeWidgetsLive({ environmentId, input: {} }));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const widgets = AsyncResult.getOrElse(result, () => null)?.widgets ?? [];
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const status =
    result._tag === "Failure"
      ? Cause.hasInterruptsOnly(result.cause)
        ? m(msg("The connection dropped before the widgets loaded."))
        : isUnsupportedHomeWidgetsServer(result.cause)
          ? m(msg("This environment's server does not support Home Screen widgets yet."))
          : (errorDisplayMessage(Cause.squash(result.cause), m) ?? m(msg("An error occurred.")))
      : result._tag === "Initial"
        ? m(msg("Loading widgets…"))
        : widgets.length === 0
          ? m(msg("No agent-made widgets yet."))
          : null;

  const openThread = (widget: HomeWidget) => {
    if (widget.threadId === undefined) return;
    selectDetail({
      name: "Thread",
      params: {
        environmentId: String(environmentId),
        threadId: String(widget.threadId),
      },
    });
  };

  const confirmDelete = (widget: HomeWidget) => {
    void Dialog.confirm({
      title: m(msg("Delete widget?")),
      message: widget.title,
      confirmText: m(msg("Delete")),
      cancelText: m(msg("Cancel")),
      destructive: true,
      onConfirm: () => {
        setDeletingId(widget.id);
        void runAtomCommand(appAtomRegistry, serverEnvironment.deleteHomeWidget, {
          environmentId,
          input: { id: widget.id },
        })
          .then((outcome) => {
            if (outcome._tag === "Failure" && !isAtomCommandInterrupted(outcome)) {
              Dialog.alert(
                m(msg("Could not delete widget")),
                atomCommandFailureMessage(outcome, mNow),
              );
            }
          })
          .finally(() => {
            setDeletingId((current) => (current === widget.id ? null : current));
            props.onPinnedChanged();
          });
      },
    });
  };

  const sectionTitle = props.showEnvironmentName
    ? gt`Agent-made widgets · ${{ environment: label }}`
    : gt`Agent-made widgets`;

  return (
    <SettingsSection
      title={sectionTitle}
      footer={gt`Ask an agent in trine to create or update a custom widget with checklists, counters, gauges, or quick actions.`}
    >
      {status !== null ? (
        <View className="p-4">
          <Text
            textRole="footnote"
            className={
              result._tag === "Failure" ? "text-danger-foreground" : "text-foreground-muted"
            }
          >
            {status}
          </Text>
        </View>
      ) : (
        widgets.map((widget, index) => {
          const pinned = props.pinnedKeys.has(homeWidgetKey(environmentId, widget.id));
          const summary = summarizeHomeWidget(widget);
          const isDeleting = deletingId === widget.id;
          return (
            <View
              key={widget.id}
              className={index > 0 ? "gap-3 border-t border-border p-4" : "gap-3 p-4"}
            >
              <Pressable
                disabled={widget.threadId === undefined}
                onPress={() => openThread(widget)}
                className="gap-1 active:opacity-75"
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="min-w-0 flex-1 flex-row items-center gap-2">
                    <SymbolView
                      name="square.grid.2x2"
                      size={16}
                      tintColor={colors["--color-primary"]}
                    />
                    <Text
                      textRole="body"
                      className="min-w-0 shrink font-t3-semibold text-foreground"
                      numberOfLines={1}
                    >
                      {widget.title}
                    </Text>
                  </View>
                  {pinned ? (
                    <View
                      className="rounded-full px-2 py-0.5"
                      style={{
                        backgroundColor: isDark
                          ? "rgba(52, 211, 153, 0.16)"
                          : "rgba(5, 150, 105, 0.12)",
                      }}
                    >
                      <Text
                        textRole="caption"
                        className="font-t3-medium"
                        style={{ color: isDark ? "#34D399" : "#059669" }}
                      >
                        {m(msg("Pinned"))}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {summary.length > 0 ? (
                  <Text textRole="footnote" className="text-foreground-secondary" numberOfLines={2}>
                    {summary}
                  </Text>
                ) : null}
              </Pressable>

              <View className="flex-row flex-wrap items-center gap-2">
                <Button
                  label={m(msg("Add to Home Screen"))}
                  icon="plus"
                  tone="primary"
                  size="compact"
                  onPress={() => {
                    void addHomeWidgetToHomeScreen(m, environmentId, widget).then((requested) => {
                      if (requested) props.onPinRequested();
                    });
                  }}
                />
                <Button
                  label={m(msg("Delete"))}
                  icon="trash"
                  tone="danger"
                  size="compact"
                  disabled={!canOperate}
                  loading={isDeleting}
                  onPress={() => confirmDelete(widget)}
                />
              </View>
            </View>
          );
        })
      )}
    </SettingsSection>
  );
}
