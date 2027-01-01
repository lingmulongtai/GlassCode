import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { androidWallpaperTextShadow } from "../../components/ui/PickerGlassCard";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import { ThreebotBotDetailSheet } from "./ThreebotBotDetailSheet";
import { ThreebotCreateBotSheet, ThreebotGatewayConnectSheet } from "./ThreebotGatewaySheet";
import type {
  EnrichedThreebotBot,
  ThreebotDraftContent,
  ThreebotNeedsYouItem,
  ThreebotReviewedAction,
} from "./threebotTypes";
import { useThreebotGateway } from "./useThreebotGateway";

function DraftReviewModal(props: {
  readonly item: ThreebotNeedsYouItem | null;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly onClose: () => void;
  readonly onDecide: (
    draft: ThreebotReviewedAction,
    decision: "send" | "decline" | "edit",
    content?: ThreebotDraftContent,
  ) => Promise<unknown>;
  readonly onOpenChat: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  if (!props.item) return null;
  return <DraftReviewModalInner key={props.item.id} {...props} item={props.item} />;
}

function DraftReviewModalInner(props: {
  readonly item: ThreebotNeedsYouItem;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly onClose: () => void;
  readonly onDecide: (
    draft: ThreebotReviewedAction,
    decision: "send" | "decline" | "edit",
    content?: ThreebotDraftContent,
  ) => Promise<unknown>;
  readonly onOpenChat: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const draft = props.item.reviewedAction;

  const [editing, setEditing] = useState(false);
  const [editedText, setEditedText] = useState(draft ? draft.content.text : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runDecision = (
    decision: "send" | "decline" | "edit",
    nextContent?: ThreebotDraftContent,
  ) => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    void props.onDecide(draft, decision, nextContent).then(
      () => {
        setBusy(false);
        if (decision !== "edit") {
          props.onClose();
        } else {
          setEditing(false);
        }
      },
      (caught: unknown) => {
        setBusy(false);
        setError(caught instanceof Error ? caught.message : gt`Action failed.`);
      },
    );
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={props.onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        className="flex-1 justify-end"
        style={{ backgroundColor: isDark ? "rgba(2, 6, 16, 0.72)" : "rgba(15, 23, 42, 0.45)" }}
      >
        <Pressable
          className="flex-1"
          onPress={props.onClose}
          accessibilityLabel={gt`Close sheet`}
        />
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={28}
          blurRadius={20}
          refraction={0.14}
          shadeColor={isDark ? "rgba(12, 16, 28, 0.94)" : "rgba(248, 250, 252, 0.96)"}
          rimColor={isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)"}
          className="mx-3 mb-3 p-5"
          style={{ paddingBottom: Math.max(insets.bottom, 18), gap: 14 }}
        >
          <View className="flex-row items-center gap-3">
            <TamaBotOrb
              baseUrl={props.baseUrl}
              cookieHeader={props.cookieHeader}
              bot={props.item.bot?.bot}
              activity="needs_you"
              size={42}
            />
            <View className="min-w-0 flex-1">
              <Text className="font-t3-bold text-base text-foreground" numberOfLines={1}>
                {draft
                  ? gt`Send to ${{ recipient: props.item.recipient ?? "" }}`
                  : gt`${{ name: props.item.bot?.bot.name ?? "Bot" }} needs your input`}
              </Text>
              {props.item.bot ? (
                <Text className="text-xs text-foreground-muted">{props.item.bot.bot.name}</Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close`}
              onPress={props.onClose}
              hitSlop={10}
              className="h-9 w-9 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
              }}
            >
              <SymbolView name="xmark" size={16} tintColorClassName="accent-foreground" />
            </Pressable>
          </View>

          {editing && draft ? (
            <TextInput
              value={editedText}
              onChangeText={setEditedText}
              multiline
              textAlignVertical="top"
              className="min-h-[110px] rounded-2xl p-3.5 text-sm leading-5"
              style={{
                color: isDark ? "#FFFFFF" : "#0F172A",
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.14)",
              }}
            />
          ) : (
            <Text
              className="rounded-2xl px-3.5 py-3 text-sm leading-5 text-foreground"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
              }}
            >
              {props.item.preview ?? gt`Waiting for your review.`}
            </Text>
          )}

          {error ? <Text className="text-xs text-danger">{error}</Text> : null}

          <View className="flex-row flex-wrap items-center gap-2">
            {draft ? (
              editing ? (
                <>
                  <Button
                    tone="primary"
                    size="compact"
                    label={gt`Save edit`}
                    loading={busy}
                    disabled={!editedText.trim()}
                    onPress={() =>
                      runDecision("edit", { ...draft.content, text: editedText.trim() })
                    }
                  />
                  <Button
                    tone="text"
                    size="compact"
                    label={gt`Cancel`}
                    onPress={() => {
                      setEditedText(draft.content.text);
                      setEditing(false);
                    }}
                  />
                </>
              ) : (
                <>
                  <Button
                    tone="primary"
                    size="compact"
                    icon="checkmark"
                    label={gt`Send`}
                    loading={busy}
                    onPress={() => runDecision("send")}
                  />
                  <Button
                    tone="secondary"
                    size="compact"
                    icon="pencil"
                    label={gt`Edit`}
                    disabled={busy}
                    onPress={() => setEditing(true)}
                  />
                  <Button
                    tone="secondary"
                    size="compact"
                    icon="xmark"
                    label={gt`Not yet`}
                    disabled={busy}
                    onPress={() => runDecision("decline")}
                  />
                </>
              )
            ) : null}
            {props.item.bot?.canOpenChat &&
            props.item.bot.resolvedEnvironmentId &&
            props.item.bot.resolvedThreadId ? (
              <Button
                tone={draft ? "text" : "primary"}
                size="compact"
                icon="text.bubble"
                label={gt`Open chat`}
                onPress={() => {
                  props.onClose();
                  props.onOpenChat(
                    props.item.bot!.resolvedEnvironmentId!,
                    props.item.bot!.resolvedThreadId!,
                  );
                }}
              />
            ) : null}
          </View>
        </GlassSurface>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Quiet, Tama3code-linked Bot portal dock directly below the Threads header (search & filter).
 * Stays completely invisible when no Threebot gateway is configured or detected so the thread list
 * preserves its clean breathing room.
 */
export function HomeThreebotDock(props: { readonly visible: boolean; readonly gutter?: number }) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const { connectedEnvironments } = useRemoteConnections();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const gateway = useThreebotGateway({ enabled: props.visible, autoProbe: true });

  const [winkingSlug, setWinkingSlug] = useState<string | null>(null);
  const winkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [gatewaySheetOpen, setGatewaySheetOpen] = useState(false);
  const [createBotOpen, setCreateBotOpen] = useState(false);
  const [managedBot, setManagedBot] = useState<EnrichedThreebotBot | null>(null);
  const [reviewItem, setReviewItem] = useState<ThreebotNeedsYouItem | null>(null);
  const [quickConnecting, setQuickConnecting] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the brief tap wink timeout on unmount
  useEffect(
    () => () => {
      if (winkTimerRef.current) clearTimeout(winkTimerRef.current);
    },
    [],
  );

  const detectedHost = gateway.probedSuggestions.find((item) => item.probe?.reachable) ?? null;

  const openBotChat = (environmentId: EnvironmentId, threadId: ThreadId) => {
    selectDetail({
      name: "Thread",
      params: { environmentId, threadId },
    });
  };

  const triggerWink = (slug: string) => {
    setWinkingSlug(slug);
    if (winkTimerRef.current) clearTimeout(winkTimerRef.current);
    winkTimerRef.current = setTimeout(() => {
      setWinkingSlug((current) => (current === slug ? null : current));
    }, 320);
  };

  const handleBotPress = (item: EnrichedThreebotBot) => {
    void Haptics.selectionAsync();
    triggerWink(item.bot.slug);

    const pendingDraftItem = gateway.needsYouItems.find(
      (entry) => entry.kind === "reviewed_draft" && entry.bot?.bot.slug === item.bot.slug,
    );
    if (pendingDraftItem) {
      setReviewItem(pendingDraftItem);
      return;
    }

    if (item.canOpenChat && item.resolvedEnvironmentId && item.resolvedThreadId) {
      openBotChat(item.resolvedEnvironmentId, item.resolvedThreadId);
      return;
    }

    setManagedBot(item);
  };

  const handleOneTapPair = () => {
    if (!detectedHost || quickConnecting) return;
    void Haptics.selectionAsync();
    setQuickConnecting(true);
    void gateway
      .configureGateway({
        url: detectedHost.url,
        label: detectedHost.label,
        environmentId: detectedHost.environmentId,
      })
      .then(
        () => {
          setQuickConnecting(false);
        },
        () => {
          setQuickConnecting(false);
          setGatewaySheetOpen(true);
        },
      );
  };

  if (!props.visible) return null;

  const isConnected = gateway.phase === "connected";
  const showAutoConnectOrb = gateway.phase === "unconfigured" && detectedHost !== null;
  const showReconnectOrb =
    gateway.config !== null && (gateway.phase === "auth_required" || gateway.phase === "error");

  if (!isConnected && !showAutoConnectOrb && !showReconnectOrb) {
    return null;
  }

  const gutter = props.gutter ?? 16;

  return (
    <View style={{ paddingTop: 6, paddingBottom: 10 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: gutter,
          gap: 14,
          alignItems: "flex-start",
        }}
      >
        {showAutoConnectOrb && detectedHost ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Connect Threebot on ${{ host: detectedHost.label }}`}
            onPress={handleOneTapPair}
            onLongPress={() => setGatewaySheetOpen(true)}
            className="items-center gap-1.5 active:opacity-80"
            style={{ width: 64 }}
          >
            <View className="relative">
              <TamaBotOrb expressionOverride="happy" size={52} />
              {quickConnecting ? (
                <View className="absolute inset-0 items-center justify-center rounded-full bg-black/50">
                  <AppActivityIndicator size="small" color="#FFFFFF" />
                </View>
              ) : null}
            </View>
            <Text
              numberOfLines={1}
              className="text-[11px] font-t3-medium text-foreground"
              style={androidWallpaperTextShadow(isDark)}
            >
              {gt`Connect`}
            </Text>
          </Pressable>
        ) : null}

        {showReconnectOrb ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Reconnect Threebot gateway`}
            onPress={() => setGatewaySheetOpen(true)}
            className="items-center gap-1.5 active:opacity-80"
            style={{ width: 64 }}
          >
            <TamaBotOrb activity="needs_you" size={52} />
            <Text
              numberOfLines={1}
              className="text-[11px] font-t3-medium"
              style={{
                color: isDark ? "#FCD34D" : "#B45309",
                ...androidWallpaperTextShadow(isDark),
              }}
            >
              {gateway.phase === "auth_required" ? gt`Sign in` : gt`Retry`}
            </Text>
          </Pressable>
        ) : null}

        {isConnected
          ? gateway.bots.map((item, index) => {
              const needsYou = item.activity === "needs_you";
              const botKey = item.bot.slug || item.bot.name || `bot-${index}`;
              return (
                <Pressable
                  key={botKey}
                  accessibilityRole="button"
                  accessibilityLabel={item.bot.name}
                  onPress={() => handleBotPress(item)}
                  onLongPress={() => {
                    void Haptics.selectionAsync();
                    setManagedBot(item);
                  }}
                  className="items-center gap-1.5 active:opacity-80"
                  style={{ width: 60 }}
                >
                  <TamaBotOrb
                    baseUrl={gateway.config?.baseUrl}
                    cookieHeader={gateway.cookieHeader}
                    bot={item.bot}
                    activity={item.activity}
                    winking={winkingSlug === item.bot.slug}
                    size={52}
                  />
                  <Text
                    numberOfLines={1}
                    className="text-[11px] font-t3-medium text-foreground"
                    style={{
                      ...(needsYou ? { color: isDark ? "#FCD34D" : "#B45309" } : {}),
                      ...androidWallpaperTextShadow(isDark),
                    }}
                  >
                    {item.bot.name}
                  </Text>
                </Pressable>
              );
            })
          : null}

        {isConnected ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`New Bot`}
            onPress={() => {
              void Haptics.selectionAsync();
              setCreateBotOpen(true);
            }}
            onLongPress={() => {
              void Haptics.selectionAsync();
              setGatewaySheetOpen(true);
            }}
            className="items-center gap-1.5 active:opacity-75"
            style={{ width: 56 }}
          >
            <View
              className="h-[52px] w-[52px] items-center justify-center rounded-full"
              style={{
                borderWidth: 1,
                borderStyle: "dashed",
                borderColor: isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(15, 23, 42, 0.2)",
                backgroundColor: isDark ? "rgba(5, 7, 13, 0.32)" : "rgba(255, 255, 255, 0.35)",
              }}
            >
              <SymbolView name="plus" size={18} tintColorClassName="accent-foreground-muted" />
            </View>
            <Text
              numberOfLines={1}
              className="text-[11px] font-t3-medium text-foreground-muted"
              style={androidWallpaperTextShadow(isDark)}
            >
              {gateway.bots.length === 0 ? gt`New Bot` : gt`Add`}
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <ThreebotGatewayConnectSheet
        visible={gatewaySheetOpen}
        onClose={() => setGatewaySheetOpen(false)}
        config={gateway.config}
        suggestions={gateway.suggestions}
        connectedEnvironments={connectedEnvironments}
        onConnect={gateway.configureGateway}
        onDisconnect={gateway.disconnectGateway}
      />

      <ThreebotCreateBotSheet
        visible={createBotOpen}
        onClose={() => setCreateBotOpen(false)}
        onCreate={gateway.createBot}
      />

      {gateway.config ? (
        <>
          <ThreebotBotDetailSheet
            bot={managedBot}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            onClose={() => setManagedBot(null)}
            onOpenChat={
              managedBot?.canOpenChat &&
              managedBot.resolvedEnvironmentId &&
              managedBot.resolvedThreadId
                ? () => openBotChat(managedBot.resolvedEnvironmentId!, managedBot.resolvedThreadId!)
                : undefined
            }
            onUpdateBot={gateway.updateBot}
            onDeleteBot={gateway.deleteBot}
            fetchMemory={gateway.fetchBotMemory}
            saveMemory={gateway.saveBotMemory}
            fetchInstructions={gateway.fetchBotInstructions}
            saveInstructions={gateway.saveBotInstructions}
          />
          <DraftReviewModal
            item={reviewItem}
            baseUrl={gateway.config.baseUrl}
            cookieHeader={gateway.cookieHeader}
            onClose={() => setReviewItem(null)}
            onDecide={gateway.decideDraft}
            onOpenChat={openBotChat}
          />
        </>
      ) : null}
    </View>
  );
}
