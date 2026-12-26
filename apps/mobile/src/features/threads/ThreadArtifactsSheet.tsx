import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2GetThreadArtifactContentResult,
  OrchestrationV2ListThreadArtifactsResult,
  OrchestrationV2ThreadArtifactSummary,
} from "@t3tools/contracts/orchestrationV2";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetGlassRoot } from "../../components/ui/SheetGlassRoot";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { sendThreadComposerDraft } from "../../state/send-thread-composer-draft";
import { useEnvironmentScope } from "../../state/session";
import { fileRoutePathSegments } from "../files/filePath";
import { PlanReviewActionBar } from "./PlanReviewActionBar";

export type ThreadArtifactsRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initialArtifactId?: string;
};

function artifactIcon(kind: OrchestrationV2ThreadArtifactSummary["kind"]): AppSymbolName {
  switch (kind) {
    case "plan":
      return "list.bullet.indent";
    case "walkthrough":
      return "checkmark.circle";
    case "image":
      return "photo";
    case "markdown":
    case "other":
      return "doc.text";
  }
}

function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ThreadArtifactsSheet({ route }: StaticScreenProps<ThreadArtifactsRouteParams>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const messages = useMessages();
  const markdownStyles = useMarkdownPreviewStyles();
  const { environmentId, threadId, initialArtifactId } = route.params;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const listQuery = useEnvironmentQuery<OrchestrationV2ListThreadArtifactsResult, unknown>(
    orchestrationEnvironment.threadArtifacts({
      environmentId,
      input: { threadId },
    }),
  );
  const artifacts = listQuery.data?.artifacts ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(initialArtifactId ?? null);
  const activeArtifact = artifacts.find((entry) => entry.id === selectedId) ?? artifacts[0] ?? null;

  const contentQuery = useEnvironmentQuery<OrchestrationV2GetThreadArtifactContentResult, unknown>(
    activeArtifact
      ? orchestrationEnvironment.threadArtifactContent({
          environmentId,
          input: { threadId, artifactId: activeArtifact.id },
        })
      : null,
  );
  const [sending, setSending] = useState(false);

  const sendReviewAction = async (text: string) => {
    if (!canOperate || sending) return;
    setSending(true);
    const result = await sendThreadComposerDraft({
      environmentId,
      threadId,
      detachedDraft: { text, attachments: [] },
      resolve: messages,
    }).finally(() => setSending(false));
    if (!result.ok) {
      Dialog.alert(gt`Could not send message`, result.reason);
      return;
    }
    navigation.goBack();
  };

  const handleLinkPress = (href: string) => {
    const resolved = resolveMarkdownLinkPresentation(href);
    if (resolved.kind === "external") {
      void tryOpenExternalUrl(resolved.href, "markdown-link");
      return;
    }
    if (resolved.kind === "file") {
      navigation.dispatch(
        StackActions.push("ThreadFile", {
          environmentId: String(environmentId),
          threadId: String(threadId),
          path: fileRoutePathSegments(resolved.path),
          ...(resolved.line !== undefined ? { line: String(resolved.line) } : {}),
        }),
      );
    }
  };

  const content = contentQuery.data;
  const showPlanBar =
    activeArtifact !== null &&
    (activeArtifact.actionable || activeArtifact.kind === "plan") &&
    canOperate;

  return (
    <SheetGlassRoot>
      <SheetHeader
        title={gt`Artifacts`}
        onClose={() => navigation.goBack()}
        actions={[
          ...(content?.text
            ? [
                {
                  icon: "doc.on.doc" as AppSymbolName,
                  accessibilityLabel: gt`Copy artifact`,
                  onPress: () => copyTextWithHaptic(content.text ?? ""),
                },
              ]
            : []),
          {
            icon: "arrow.clockwise" as AppSymbolName,
            accessibilityLabel: gt`Refresh artifacts`,
            disabled: listQuery.isPending,
            onPress: () => {
              void Haptics.selectionAsync();
              listQuery.refresh();
              contentQuery.refresh();
            },
          },
        ]}
      />
      <ScreenContent>
        {listQuery.isPending && artifacts.length === 0 ? (
          <View className="flex-1 items-center justify-center py-12">
            <AppActivityIndicator />
          </View>
        ) : listQuery.error !== null ? (
          <View className="px-4 py-6">
            <Text className="text-sm text-danger-foreground">{String(listQuery.error)}</Text>
          </View>
        ) : artifacts.length === 0 ? (
          <View className="items-center gap-2 px-6 py-12">
            <SymbolView
              name="doc.text"
              size={28}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text className="font-t3-semibold text-base text-foreground">
              <T>No artifacts yet</T>
            </Text>
            <Text className="text-center text-sm text-foreground-muted">
              <T>
                Plans, walkthroughs, diagrams, and reports generated in this Antigravity session
                will appear here.
              </T>
            </Text>
          </View>
        ) : (
          <View className="flex-1">
            <View className="border-b border-border-subtle py-2">
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
              >
                {artifacts.map((artifact) => {
                  const selected = artifact.id === activeArtifact?.id;
                  return (
                    <Pressable
                      key={artifact.id}
                      accessibilityRole="tab"
                      accessibilityState={{ selected }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedId(artifact.id);
                      }}
                      className="active:opacity-75"
                    >
                      <GlassSurface
                        glassEffectStyle="clear"
                        tuningGroup="controls"
                        backdropChannel="content"
                        cornerRadius={999}
                        style={{ overflow: "hidden" }}
                      >
                        <View
                          className={cn(
                            "flex-row items-center gap-1.5 px-3 py-1.5",
                            selected && "bg-primary/18",
                          )}
                        >
                          <SymbolView
                            name={artifactIcon(artifact.kind)}
                            size={12}
                            tintColorClassName={
                              selected ? "accent-primary" : "accent-foreground-secondary"
                            }
                            type="monochrome"
                          />
                          <Text
                            className={cn(
                              "font-t3-medium text-xs",
                              selected ? "text-primary" : "text-foreground",
                            )}
                            numberOfLines={1}
                          >
                            {artifact.name}
                          </Text>
                        </View>
                      </GlassSurface>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            <ScrollView
              nestedScrollEnabled
              className="flex-1"
              contentContainerClassName="gap-3 px-4 pt-4"
              contentContainerStyle={{
                paddingBottom: Math.max(insets.bottom, 16) + (showPlanBar ? 110 : 24),
              }}
            >
              {activeArtifact ? (
                <View className="gap-0.5">
                  <Text className="font-t3-bold text-base text-foreground">
                    {activeArtifact.title ?? activeArtifact.name}
                  </Text>
                  <Text className="text-xs text-foreground-muted">
                    {`${activeArtifact.relativePath} · ${formatBytes(activeArtifact.sizeBytes)}`}
                  </Text>
                </View>
              ) : null}

              {contentQuery.isPending && content == null ? (
                <View className="items-center py-8">
                  <AppActivityIndicator />
                </View>
              ) : contentQuery.error !== null ? (
                <Text className="text-sm text-danger-foreground">{String(contentQuery.error)}</Text>
              ) : content?.dataUrl ? (
                <View className="overflow-hidden rounded-2xl border border-border-subtle bg-card/40">
                  <Image
                    source={{ uri: content.dataUrl }}
                    style={{ width: "100%", aspectRatio: 16 / 10 }}
                    contentFit="contain"
                  />
                </View>
              ) : content?.text !== null && content?.text !== undefined ? (
                <SelectableMarkdownText
                  markdown={content.text}
                  textStyle={markdownStyles.nativeTextStyle}
                  onLinkPress={handleLinkPress}
                />
              ) : (
                <Text className="text-sm text-foreground-muted">
                  <T>Preview unavailable for this artifact.</T>
                </Text>
              )}

              {content?.truncated ? (
                <Text className="text-xs text-warning-foreground">
                  <T>Large artifact truncated for preview.</T>
                </Text>
              ) : null}
            </ScrollView>

            {showPlanBar ? (
              <View
                className="absolute right-3 bottom-0 left-3"
                style={{ paddingBottom: Math.max(insets.bottom, 12) }}
              >
                <PlanReviewActionBar
                  sticky
                  busy={sending}
                  disabled={!canOperate}
                  onProceed={() =>
                    sendReviewAction(
                      activeArtifact?.name
                        ? `Proceed with ${activeArtifact.name}.`
                        : "Proceed with the implementation plan.",
                    )
                  }
                  onRequestChanges={(notes) =>
                    sendReviewAction(
                      `Please revise ${activeArtifact?.name ?? "the implementation plan"}:\n${notes}`,
                    )
                  }
                />
              </View>
            ) : null}
          </View>
        )}
      </ScreenContent>
    </SheetGlassRoot>
  );
}
