import {
  EnvironmentId,
  MessageId,
  PlanId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import type { MessageResolver } from "../../i18n/messages";

import {
  THREAD_GALLERY_SOURCES,
  countThreadGallerySources,
  extractThreadChronologicalImagePreviews,
  extractThreadGallery,
  filterThreadGalleryBySources,
  groupThreadGalleryItemsByTime,
  sortThreadGalleryChronologically,
  type ThreadGalleryItemBase,
  type ThreadGallerySource,
} from "./threadMediaGallery";
import { filePreviewKey } from "../../lib/filePreviewGallery";

const ENV_ID = EnvironmentId.make("env-1");
const THREAD_ID = ThreadId.make("thread-1");
const PROJECT_ID = ProjectId.make("project-1");
const PROVIDER_ID = ProviderInstanceId.make("claude");
const WORKSPACE_ROOT = "/repo";
const BASE_ISO = "2026-12-20T12:00:00.000Z";
const BASE_DT = DateTime.makeUnsafe(BASE_ISO);

function dt(iso: string): DateTime.Utc {
  return DateTime.makeUnsafe(iso);
}

function makeBaseItem(id: string, ordinal: number, iso: string, runId: RunId | null = null) {
  const timestamp = dt(iso);
  return {
    id: TurnItemId.make(id),
    threadId: THREAD_ID,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: timestamp,
    completedAt: timestamp,
    updatedAt: timestamp,
  };
}

function makeRun(
  id: RunId,
  ordinal: number,
  options: {
    readonly userMessageId?: MessageId;
    readonly requestedAt: string;
    readonly startedAt?: string | null;
    readonly completedAt?: string | null;
  },
): OrchestrationV2Run {
  return {
    id,
    threadId: THREAD_ID,
    ordinal,
    providerInstanceId: PROVIDER_ID,
    modelSelection: { instanceId: PROVIDER_ID, model: "claude-sonnet-4-6" },
    providerThreadId: null,
    userMessageId: options.userMessageId ?? MessageId.make(`msg-${id}`),
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed",
    requestedAt: dt(options.requestedAt),
    startedAt: options.startedAt ? dt(options.startedAt) : null,
    completedAt: options.completedAt ? dt(options.completedAt) : null,
    checkpointId: null,
    contextHandoffId: null,
  };
}

function makeProjection(overrides?: {
  readonly runs?: readonly OrchestrationV2Run[];
  readonly turnItems?: readonly OrchestrationV2TurnItem[];
  readonly visibleTurnItems?: readonly OrchestrationV2ProjectedTurnItem[];
  readonly messages?: readonly OrchestrationV2ConversationMessage[];
  readonly includeVisibleTurnItems?: boolean;
  readonly threadCreatedAt?: DateTime.Utc;
  readonly updatedAt?: DateTime.Utc;
}): OrchestrationV2ThreadProjection {
  const runs = [...(overrides?.runs ?? [])];
  const turnItems = [...(overrides?.turnItems ?? [])];
  const messages = [...(overrides?.messages ?? [])];
  const visibleTurnItems =
    overrides?.visibleTurnItems !== undefined
      ? [...overrides.visibleTurnItems]
      : overrides?.includeVisibleTurnItems === false
        ? []
        : turnItems.map((item, position) => ({
            position,
            visibility: "local" as const,
            sourceThreadId: THREAD_ID,
            sourceItemId: item.id,
            item,
          }));
  const threadCreatedAt = overrides?.threadCreatedAt ?? BASE_DT;
  const updatedAt = overrides?.updatedAt ?? BASE_DT;

  return {
    thread: {
      id: THREAD_ID,
      projectId: PROJECT_ID,
      title: "Gallery test thread",
      providerInstanceId: PROVIDER_ID,
      modelSelection: { instanceId: PROVIDER_ID, model: "claude-sonnet-4-6" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: THREAD_ID, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "mobile",
      createdAt: threadCreatedAt,
      updatedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    runs,
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages,
    plans: [],
    turnItems,
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems,
    updatedAt,
  };
}

function makeMessage(
  id: string,
  role: "user" | "assistant" | "system",
  text: string,
  iso: string,
  options?: {
    readonly runId?: RunId | null;
    readonly attachments?: OrchestrationV2ConversationMessage["attachments"];
    readonly context?: OrchestrationV2ConversationMessage["context"];
  },
): OrchestrationV2ConversationMessage {
  const timestamp = dt(iso);
  return {
    id: MessageId.make(id),
    threadId: THREAD_ID,
    runId: options?.runId ?? null,
    nodeId: null,
    createdBy: role === "user" ? "user" : role === "assistant" ? "agent" : "system",
    creationSource: "mobile",
    role,
    text,
    attachments: [...(options?.attachments ?? [])],
    ...(options?.context ? { context: options.context } : {}),
    streaming: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

describe("extractThreadGallery", () => {
  it("returns empty collections for an empty projection", () => {
    const gallery = extractThreadGallery({
      projection: makeProjection(),
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery).toEqual({ media: [], docs: [], links: [] });
  });

  it("extracts user attachments across image, video, and document types and ignores ts video/mp2t false positives", () => {
    const userMsgId = MessageId.make("msg-user-1");
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("item-user-1", 1, "2026-12-20T10:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: userMsgId,
          inputIntent: "turn_start",
          text: "Review these files please.",
          attachments: [
            {
              type: "image",
              id: "att-img-1",
              name: "screenshot.png",
              mimeType: "image/png",
              sizeBytes: 24_000,
            },
            {
              type: "file",
              id: "att-vid-1",
              name: "repro.mp4",
              mimeType: "video/mp4",
              sizeBytes: 1_500_000,
            },
            {
              type: "file",
              id: "att-pdf-1",
              name: "spec.pdf",
              mimeType: "application/pdf",
              sizeBytes: 204_800,
            },
            {
              type: "file",
              id: "att-ts-1",
              name: "handler.ts",
              mimeType: "video/mp2t",
              sizeBytes: 2_048,
            },
          ],
          context: {
            version: 1,
            records: [
              {
                version: 1,
                contextId: ComposerContextId.make("ctx-1"),
                label: "screenshot.png",
                kind: "image",
                attachmentId: "att-img-1",
                name: "screenshot.png",
                mimeType: "image/png",
                sizeBytes: 24_000,
              },
              {
                version: 1,
                contextId: ComposerContextId.make("ctx-2"),
                label: "README.md",
                kind: "mention",
                path: "/repo/docs/README.md",
              },
              {
                version: 1,
                contextId: ComposerContextId.make("ctx-3"),
                label: "Review note",
                kind: "review-comment",
                sectionId: "sec-1",
                sectionTitle: "Diff",
                filePath: "src/index.ts",
                startIndex: 0,
                endIndex: 5,
                rangeLabel: "L1-L5",
                text: "Check edge case",
                diff: "+const x = 1;",
              },
            ],
          },
        },
        {
          ...makeBaseItem("item-input-1", 2, "2026-12-20T10:05:00.000Z"),
          type: "user_input_request",
          requestId: RuntimeRequestId.make("req-1"),
          questions: [],
          questionAnswer: {
            requestId: "req-1",
            answers: {},
            attachmentsByQuestionId: {
              q1: [
                {
                  type: "image",
                  id: "att-q-img",
                  name: "answer.jpg",
                  mimeType: "image/jpeg",
                  sizeBytes: 12_000,
                },
              ],
            },
          },
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => [item.name, item.mediaKind, item.primarySource])).toEqual([
      ["answer.jpg", "image", "user"],
      ["screenshot.png", "image", "user"],
      ["repro.mp4", "video", "user"],
    ]);

    const videoItem = gallery.media.find((item) => item.name === "repro.mp4");
    expect(videoItem?.videoSource).toMatchObject({
      type: "media",
      environmentId: ENV_ID,
      resource: {
        _tag: "attachment",
        attachmentId: "att-vid-1",
        fileName: "repro.mp4",
        mimeType: "video/mp4",
      },
    });
    expect(videoItem?.previewSource).toBeNull();

    const imageItem = gallery.media.find((item) => item.name === "screenshot.png");
    expect(imageItem?.imageResource).toMatchObject({
      environmentId: ENV_ID,
      resource: { _tag: "attachment", attachmentId: "att-img-1" },
    });
    expect(imageItem?.previewSource).not.toBeNull();

    expect(gallery.docs.map((item) => [item.name, item.target.kind, item.extension])).toEqual([
      ["spec.pdf", "attachment", "pdf"],
      ["handler.ts", "attachment", "ts"],
      ["README.md", "workspace-file", "md"],
      ["index.ts", "workspace-file", "ts"],
    ]);
    const pdfDoc = gallery.docs.find((item) => item.name === "spec.pdf");
    expect(pdfDoc?.subtitle).toBe("PDF · 200 KB");
    expect(pdfDoc?.target).toEqual({
      kind: "attachment",
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      attachmentId: "att-pdf-1",
      name: "spec.pdf",
      mimeType: "application/pdf",
      sizeBytes: 204_800,
    });
    const readmeDoc = gallery.docs.find((item) => item.name === "README.md");
    expect(readmeDoc?.target).toEqual({ kind: "workspace-file", path: "docs/README.md" });
  });

  it("reconciles textOmitted turn items with projection.messages and falls back to uncovered messages", () => {
    const coveredUserId = MessageId.make("msg-covered");
    const uncoveredUserId = MessageId.make("msg-uncovered-user");
    const uncoveredAssistantId = MessageId.make("msg-uncovered-assistant");

    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("item-covered", 1, "2026-12-20T11:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "web",
          messageId: coveredUserId,
          inputIntent: "turn_start",
          text: "",
          textOmitted: true,
          attachments: [],
        },
      ],
      messages: [
        makeMessage(
          "msg-covered",
          "user",
          "See [Vitest Docs](https://vitest.dev/guide) and ![Mock](./assets/mock.png)",
          "2026-12-20T11:00:00.000Z",
        ),
        makeMessage(
          "msg-uncovered-user",
          "user",
          "Legacy prompt with https://example.com/legacy",
          "2026-12-19T09:00:00.000Z",
        ),
        makeMessage(
          "msg-uncovered-assistant",
          "assistant",
          "Legacy reply linking [Plan](docs/plan.md)",
          "2026-12-19T09:05:00.000Z",
        ),
        makeMessage(
          "msg-system-ignored",
          "system",
          "System instructions https://internal.invalid/should-not-appear",
          "2026-12-19T08:00:00.000Z",
        ),
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => item.name)).toEqual(["mock.png"]);
    expect(
      gallery.links.map((item) => [item.url, item.title, item.primarySource, item.messageId]),
    ).toEqual([
      ["https://vitest.dev/guide", "Vitest Docs", "user", coveredUserId],
      ["https://example.com/legacy", "example.com/legacy", "user", uncoveredUserId],
    ]);
    expect(gallery.docs.map((item) => [item.name, item.primarySource, item.messageId])).toEqual([
      ["plan.md", "final", uncoveredAssistantId],
    ]);
  });

  it("classifies assistant phases, async delivery, unphased run finality, reasoning, and proposed_plan", () => {
    const run1 = RunId.make("run-1");
    const run2 = RunId.make("run-2");

    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("r-1", 1, "2026-12-20T10:00:00.000Z", run1),
          type: "reasoning",
          text: "Thinking about https://thinking.example.com/notes",
          streaming: false,
        },
        {
          ...makeBaseItem("a-commentary", 2, "2026-12-20T10:01:00.000Z", run1),
          type: "assistant_message",
          phase: "commentary",
          messageId: MessageId.make("m-commentary"),
          text: "Checking https://commentary.example.com",
          streaming: false,
        },
        {
          ...makeBaseItem("a-partial", 3, "2026-12-20T10:02:00.000Z", run1),
          type: "assistant_message",
          phase: "partial_answer",
          messageId: MessageId.make("m-partial"),
          text: "Partial https://partial.example.com",
          streaming: false,
        },
        {
          ...makeBaseItem("a-final", 4, "2026-12-20T10:03:00.000Z", run1),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-final"),
          text: "Final https://final.example.com",
          streaming: false,
        },
        {
          ...makeBaseItem("a-unphased-1", 5, "2026-12-20T10:04:00.000Z", run2),
          type: "assistant_message",
          messageId: MessageId.make("m-u1"),
          text: "First unphased https://unphased-first.example.com",
          streaming: false,
        },
        {
          ...makeBaseItem("a-unphased-last", 6, "2026-12-20T10:05:00.000Z", run2),
          type: "assistant_message",
          messageId: MessageId.make("m-u2"),
          text: "Last unphased https://unphased-last.example.com",
          streaming: false,
        },
        {
          ...makeBaseItem("a-async", 7, "2026-12-20T10:06:00.000Z", run2),
          type: "assistant_message",
          delivery: "async",
          messageId: MessageId.make("m-async"),
          text: "Async update https://async.example.com",
          streaming: false,
        },
        {
          ...makeBaseItem("a-null-run", 8, "2026-12-20T10:07:00.000Z", null),
          type: "assistant_message",
          messageId: MessageId.make("m-null-run"),
          text: "Standalone https://null-run.example.com",
          streaming: false,
        },
        {
          ...makeBaseItem("plan-1", 9, "2026-12-20T10:08:00.000Z", run2),
          type: "proposed_plan",
          planId: PlanId.make("plan-1"),
          markdown:
            "Implement [Guide](https://plan.example.com/spec) in [engine.ts](src/engine.ts)",
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    const sourceByHost = new Map(gallery.links.map((item) => [item.host, item.primarySource]));
    expect(sourceByHost.get("thinking.example.com")).toBe("thinking");
    expect(sourceByHost.get("commentary.example.com")).toBe("intermediate");
    expect(sourceByHost.get("partial.example.com")).toBe("intermediate");
    expect(sourceByHost.get("final.example.com")).toBe("final");
    expect(sourceByHost.get("unphased-first.example.com")).toBe("intermediate");
    expect(sourceByHost.get("unphased-last.example.com")).toBe("final");
    expect(sourceByHost.get("async.example.com")).toBe("intermediate");
    expect(sourceByHost.get("null-run.example.com")).toBe("final");
    expect(sourceByHost.get("plan.example.com")).toBe("final");

    expect(gallery.docs.map((item) => [item.name, item.primarySource])).toEqual([
      ["engine.ts", "final"],
    ]);
  });

  it("extracts dynamic_tool, file_change, web_search, command_execution, link_request, and secret_request", () => {
    const hugePadding = "x".repeat(30_000);
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("tool-1", 1, "2026-12-20T09:00:00.000Z"),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/captures/screen.png",
          input: { filePath: "reports/summary.docx" },
          output: {
            url: "https://tool.example.com/result",
            extra: `${hugePadding} https://past-limit.example.com/ignored`,
          },
        },
        {
          ...makeBaseItem("fc-1", 2, "2026-12-20T09:01:00.000Z"),
          type: "file_change",
          fileName: "/repo/assets/banner.webp",
          operation: "create",
        },
        {
          ...makeBaseItem("fc-2", 3, "2026-12-20T09:02:00.000Z"),
          type: "file_change",
          fileName: "src/gallery.ts",
          changes: [
            { operation: "edit", path: "/repo/src/gallery.ts" },
            { operation: "delete", path: "/repo/src/removed.ts" },
            { operation: "create", path: "assets/demo.mp4" },
          ],
        },
        {
          ...makeBaseItem("ws-1", 4, "2026-12-20T09:03:00.000Z"),
          type: "web_search",
          patterns: ["react native gallery"],
          results: [
            {
              title: "Legend List Docs",
              url: "https://legendapp.com/open-source/list/",
              snippet: "High performance list for React Native",
            },
            {
              title: "Whitepaper PDF",
              url: "https://arxiv.org/pdf/2601.00001.pdf",
              snippet: "Paper PDF",
            },
          ],
        },
        {
          ...makeBaseItem("cmd-1", 5, "2026-12-20T09:04:00.000Z"),
          type: "command_execution",
          input: "curl -I https://cli.example.com",
          output:
            "\u001B[34mPreview: (https://en.wikipedia.org/wiki/Foo_(bar)).\u001B[0m\n詳細:https://docs.example.jp/guide。\n" +
            `${hugePadding} https://after-20k.example.com/skipped`,
        },
        {
          ...makeBaseItem("link-req-1", 6, "2026-12-20T09:05:00.000Z"),
          type: "link_request",
          url: "https://remote-box.example.com",
          label: "Remote Mac",
          reason: "Connect to build machine",
          linkStatus: "pending",
        },
        {
          ...makeBaseItem("secret-req-1", 7, "2026-12-20T09:06:00.000Z"),
          type: "secret_request",
          label: "API Key",
          reason: "Create a token in dashboard",
          url: "https://dashboard.example.com/tokens",
          secretStatus: "pending",
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => [item.name, item.mediaKind, item.primarySource])).toEqual([
      ["demo.mp4", "video", "intermediate"],
      ["banner.webp", "image", "intermediate"],
      ["screen.png", "image", "intermediate"],
    ]);

    expect(gallery.docs.map((item) => [item.name, item.target.kind, item.primarySource])).toEqual([
      ["2601.00001.pdf", "external-doc", "intermediate"],
      ["gallery.ts", "workspace-file", "intermediate"],
      ["summary.docx", "workspace-file", "intermediate"],
    ]);
    expect(gallery.docs.some((item) => item.name === "removed.ts")).toBe(false);

    const urls = gallery.links.map((item) => item.url);
    expect(urls).toContain("https://tool.example.com/result");
    expect(urls).toContain("https://legendapp.com/open-source/list/");
    expect(urls).toContain("https://arxiv.org/pdf/2601.00001.pdf");
    expect(urls).toContain("https://en.wikipedia.org/wiki/Foo_(bar)");
    expect(urls).toContain("https://docs.example.jp/guide");
    expect(urls).toContain("https://remote-box.example.com/");
    expect(urls).toContain("https://dashboard.example.com/tokens");
    expect(urls).not.toContain("https://past-limit.example.com/ignored");
    expect(urls).not.toContain("https://after-20k.example.com/skipped");

    const legendLink = gallery.links.find((item) => item.host === "legendapp.com");
    expect(legendLink?.title).toBe("Legend List Docs");
    expect(legendLink?.snippet).toBe("High performance list for React Native");
  });

  it("handles markdown embeds, links, positioned workspace files, and external document URLs accurately", () => {
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("a-md", 1, "2026-12-20T11:30:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-md"),
          text: [
            "Inline image only: ![Chart](https://cdn.example.com/chart.png)",
            "Explicit image link: [Full Diagram](https://cdn.example.com/diagram.png)",
            "Ordinary webpage: [Docs](https://docs.example.com/guide.html)",
            "External PDF link: [Q4 Report](https://cdn.example.com/q4.pdf)",
            "Bare archive URL: https://cdn.example.com/release.zip",
            "Local video link: [Walkthrough](./clips/walkthrough.mp4)",
            "Positioned code file: [App](src/App.tsx:42:8)",
          ].join("\n\n"),
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => [item.name, item.mediaKind])).toEqual([
      ["chart.png", "image"],
      ["diagram.png", "image"],
      ["walkthrough.mp4", "video"],
    ]);

    const linkUrls = gallery.links.map((item) => item.url);
    expect(linkUrls).not.toContain("https://cdn.example.com/chart.png");
    expect(linkUrls).toContain("https://cdn.example.com/diagram.png");
    expect(linkUrls).toContain("https://docs.example.com/guide.html");
    expect(linkUrls).toContain("https://cdn.example.com/q4.pdf");
    expect(linkUrls).toContain("https://cdn.example.com/release.zip");

    expect(gallery.docs.map((item) => [item.name, item.target])).toEqual([
      ["q4.pdf", { kind: "external-doc", url: "https://cdn.example.com/q4.pdf", name: "q4.pdf" }],
      [
        "release.zip",
        {
          kind: "external-doc",
          url: "https://cdn.example.com/release.zip",
          name: "release.zip",
        },
      ],
      ["App.tsx", { kind: "workspace-file", path: "src/App.tsx", line: 42, column: 8 }],
    ]);
  });

  it("deduplicates across sources, promotes primarySource by priority, preserves all sources, and keeps richer metadata and latest timestamp", () => {
    const userMsgId = MessageId.make("m-user-dup");
    const finalMsgId = MessageId.make("m-final-dup");

    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("think-dup", 1, "2026-12-20T08:00:00.000Z"),
          type: "reasoning",
          text: "Check https://example.com/spec/ and ![Hero](assets/hero.png)",
          streaming: false,
        },
        {
          ...makeBaseItem("ws-dup", 2, "2026-12-20T09:00:00.000Z"),
          type: "web_search",
          results: [
            {
              title: "Official Specification",
              url: "https://EXAMPLE.COM/spec",
              snippet: "Authoritative protocol reference",
            },
          ],
        },
        {
          ...makeBaseItem("tool-dup", 3, "2026-12-20T09:30:00.000Z"),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/assets/hero.png",
          input: {},
        },
        {
          ...makeBaseItem("final-dup", 4, "2026-12-20T10:00:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: finalMsgId,
          text: "Updated hero: ![Hero](./assets/hero.png)",
          streaming: false,
        },
        {
          ...makeBaseItem("user-dup", 5, "2026-12-20T11:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: userMsgId,
          inputIntent: "turn_start",
          text: "Thanks, re-sharing https://example.com/spec",
          attachments: [],
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media).toHaveLength(1);
    expect(gallery.media[0]).toMatchObject({
      name: "hero.png",
      primarySource: "final",
      sources: ["final", "intermediate", "thinking"],
      timestampIso: "2026-12-20T10:00:00.000Z",
      messageId: finalMsgId,
    });

    expect(gallery.links).toHaveLength(1);
    expect(gallery.links[0]).toMatchObject({
      url: "https://example.com/spec/",
      title: "Official Specification",
      snippet: "Authoritative protocol reference",
      primarySource: "user",
      sources: ["user", "intermediate", "thinking"],
      timestampIso: "2026-12-20T11:00:00.000Z",
      messageId: userMsgId,
    });
  });

  it("extracts raw HTML <video> and <source> tags outside code blocks and skips code fences and inline code", () => {
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("a-html-video", 1, "2026-12-20T11:40:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-html-video"),
          text: [
            '<video controls src="./demo.mp4"></video>',
            '<video controls><source src="https://example.com/clip.mp4" type="video/mp4"></video>',
            'Inline code example: `<video src="./inline-ignored.mp4"></video>`',
            "```html",
            '<video src="./fenced-backtick-ignored.mp4"></video>',
            '<video><source src="https://example.com/fenced-source-ignored.mp4"></video>',
            "```",
            "~~~html",
            '<video src="./fenced-tilde-ignored.mp4"></video>',
            "~~~",
          ].join("\n"),
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => [item.name, item.mediaKind])).toEqual([
      ["demo.mp4", "video"],
      ["clip.mp4", "video"],
    ]);
    expect(gallery.media[0]?.videoSource).toMatchObject({
      type: "media",
      environmentId: ENV_ID,
      resource: {
        _tag: "media-file",
        threadId: THREAD_ID,
        path: "/repo/./demo.mp4",
      },
      actionsSource: {
        reference: {
          kind: "file",
          relativePath: "demo.mp4",
        },
      },
    });
    expect(gallery.media[1]?.videoSource).toMatchObject({
      type: "media",
      uri: "https://example.com/clip.mp4",
    });
  });

  it("resolves Markdown reference-style links, images, and documents via definition nodes", () => {
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("a-refs", 1, "2026-12-20T11:45:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-refs"),
          text: [
            "Read the [Guide][g] and inspect ![Shot][s].",
            "Also see [Spec][spec] and [Report][rep].",
            "",
            "[g]: https://example.com/guide",
            "[s]: ./shot.png",
            "[spec]: /Users/dev/Desktop/spec.pdf",
            "[rep]: https://cdn.example.com/report.pdf",
          ].join("\n"),
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.links.map((item) => [item.url, item.title])).toEqual([
      ["https://example.com/guide", "Guide"],
      ["https://cdn.example.com/report.pdf", "Report"],
    ]);
    expect(gallery.media.map((item) => [item.name, item.mediaKind])).toEqual([
      ["shot.png", "image"],
    ]);
    expect(gallery.docs.map((item) => [item.name, item.target])).toEqual([
      ["spec.pdf", { kind: "workspace-file", path: "/Users/dev/Desktop/spec.pdf" }],
      [
        "report.pdf",
        { kind: "external-doc", url: "https://cdn.example.com/report.pdf", name: "report.pdf" },
      ],
    ]);
  });

  it("preserves leading slash for absolute outside-workspace document paths", () => {
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("a-outside-doc", 1, "2026-12-20T11:50:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-outside-doc"),
          text: "Review [Desktop Spec](/Users/dev/Desktop/spec.pdf) and [Inside](/repo/docs/guide.md).",
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.docs.map((item) => [item.name, item.subtitle, item.target])).toEqual([
      [
        "spec.pdf",
        "/Users/dev/Desktop/spec.pdf",
        { kind: "workspace-file", path: "/Users/dev/Desktop/spec.pdf" },
      ],
      ["guide.md", "docs/guide.md", { kind: "workspace-file", path: "docs/guide.md" }],
    ]);
  });

  it("orders same-timestamp turns strictly reverse-chronologically across mixed sources instead of grouping by source priority", () => {
    const sameIso = "2026-12-20T10:00:00.000Z";
    const run1 = RunId.make("run-tie-1");
    const run2 = RunId.make("run-tie-2");

    const projection = makeProjection({
      runs: [
        makeRun(run1, 1, { requestedAt: sameIso, completedAt: sameIso }),
        makeRun(run2, 2, { requestedAt: sameIso, completedAt: sameIso }),
      ],
      turnItems: [
        {
          ...makeBaseItem("u1", 1, sameIso, run1),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-u1"),
          inputIntent: "turn_start",
          text: "Turn 1 user ![u1](./img/1-user.png) [doc1](docs/1-user.md) https://example.com/1-user",
          attachments: [],
        },
        {
          ...makeBaseItem("r1", 2, sameIso, run1),
          type: "reasoning",
          text: "Turn 1 thinking ![r1](./img/2-think.png) [doc2](docs/2-think.md) https://example.com/2-think",
          streaming: false,
        },
        {
          ...makeBaseItem("t1", 3, sameIso, run1),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/img/3-tool.png",
          input: { filePath: "docs/3-tool.md" },
          output: { url: "https://example.com/3-tool" },
        },
        {
          ...makeBaseItem("a1", 4, sameIso, run1),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-a1"),
          text: "Turn 1 final ![a1](./img/4-final.png) [doc4](docs/4-final.md) https://example.com/4-final",
          streaming: false,
        },
        {
          ...makeBaseItem("u2", 5, sameIso, run2),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-u2"),
          inputIntent: "turn_start",
          text: "Turn 2 user ![u2](./img/5-user.png) [doc5](docs/5-user.md) https://example.com/5-user",
          attachments: [],
        },
        {
          ...makeBaseItem("r2", 6, sameIso, run2),
          type: "reasoning",
          text: "Turn 2 thinking ![r2](./img/6-think.png) [doc6](docs/6-think.md) https://example.com/6-think",
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => item.name)).toEqual([
      "6-think.png",
      "5-user.png",
      "4-final.png",
      "3-tool.png",
      "2-think.png",
      "1-user.png",
    ]);
    expect(gallery.docs.map((item) => item.name)).toEqual([
      "6-think.md",
      "5-user.md",
      "4-final.md",
      "3-tool.md",
      "2-think.md",
      "1-user.md",
    ]);
    expect(gallery.links.map((item) => item.url)).toEqual([
      "https://example.com/6-think",
      "https://example.com/5-user",
      "https://example.com/4-final",
      "https://example.com/3-tool",
      "https://example.com/2-think",
      "https://example.com/1-user",
    ]);

    const grouped = groupThreadGalleryItemsByTime(gallery.media, {
      nowMs: Date.parse("2026-12-20T12:00:00.000Z"),
      locale: "en-US",
    });
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.items.map((item) => item.name)).toEqual([
      "6-think.png",
      "5-user.png",
      "4-final.png",
      "3-tool.png",
      "2-think.png",
      "1-user.png",
    ]);
  });

  it("preserves left-to-right order for multiple media items inside the same message while placing newer messages first", () => {
    const sameIso = "2026-12-20T10:00:00.000Z";
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("msg-1", 1, sameIso),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-multi-1"),
          inputIntent: "turn_start",
          text: "First message",
          attachments: [
            {
              type: "image",
              id: "att-1",
              name: "old-1.png",
              mimeType: "image/png",
              sizeBytes: 1_000,
            },
            {
              type: "image",
              id: "att-2",
              name: "old-2.png",
              mimeType: "image/png",
              sizeBytes: 1_000,
            },
            {
              type: "image",
              id: "att-3",
              name: "old-3.png",
              mimeType: "image/png",
              sizeBytes: 1_000,
            },
          ],
        },
        {
          ...makeBaseItem("msg-2", 2, sameIso),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-multi-2"),
          text: "![n1](./new-1.png) ![n2](./new-2.png) ![n3](./new-3.png)",
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => item.name)).toEqual([
      "new-1.png",
      "new-2.png",
      "new-3.png",
      "old-1.png",
      "old-2.png",
      "old-3.png",
    ]);
  });

  it("anchors hidden turnItems and uncovered messages into their run timeline instead of dumping them after later runs", () => {
    const sameIso = "2026-12-20T10:00:00.000Z";
    const run1 = RunId.make("run-h1");
    const run2 = RunId.make("run-h2");
    const run3 = RunId.make("run-h3");

    const u1: OrchestrationV2TurnItem = {
      ...makeBaseItem("u1", 1, sameIso, run1),
      type: "user_message",
      createdBy: "user",
      creationSource: "mobile",
      messageId: MessageId.make("m-h-u1"),
      inputIntent: "turn_start",
      text: "![run1-user](./r1-user.png)",
      attachments: [],
    };
    const hiddenToolRun1: OrchestrationV2TurnItem = {
      ...makeBaseItem("t1-hidden", 2, sameIso, run1),
      type: "dynamic_tool",
      toolName: "view_image",
      viewedImagePath: "/repo/r1-hidden-tool.png",
      input: {},
    };
    const a1: OrchestrationV2TurnItem = {
      ...makeBaseItem("a1", 3, sameIso, run1),
      type: "assistant_message",
      phase: "final_answer",
      messageId: MessageId.make("m-h-a1"),
      text: "![run1-final](./r1-final.png)",
      streaming: false,
    };
    const hiddenFileChangeRun2: OrchestrationV2TurnItem = {
      ...makeBaseItem("fc2-hidden", 4, sameIso, run2),
      type: "file_change",
      fileName: "/repo/r2-hidden-change.png",
      operation: "create",
    };
    const u3: OrchestrationV2TurnItem = {
      ...makeBaseItem("u3", 5, sameIso, run3),
      type: "user_message",
      createdBy: "user",
      creationSource: "mobile",
      messageId: MessageId.make("m-h-u3"),
      inputIntent: "turn_start",
      text: "![run3-user](./r3-user.png)",
      attachments: [],
    };
    const a3: OrchestrationV2TurnItem = {
      ...makeBaseItem("a3", 6, sameIso, run3),
      type: "assistant_message",
      phase: "final_answer",
      messageId: MessageId.make("m-h-a3"),
      text: "![run3-final](./r3-final.png)",
      streaming: false,
    };

    const projection = makeProjection({
      runs: [
        makeRun(run1, 1, { requestedAt: sameIso, completedAt: sameIso }),
        makeRun(run2, 2, { requestedAt: sameIso, completedAt: sameIso }),
        makeRun(run3, 3, { requestedAt: sameIso, completedAt: sameIso }),
      ],
      turnItems: [u1, hiddenToolRun1, a1, hiddenFileChangeRun2, u3, a3],
      visibleTurnItems: [u1, a1, u3, a3].map((item, position) => ({
        position,
        visibility: "local" as const,
        sourceThreadId: THREAD_ID,
        sourceItemId: item.id,
        item,
      })),
      messages: [
        makeMessage("m-h-uncovered-r2", "user", "![r2-msg](./r2-uncovered-user.png)", sameIso, {
          runId: run2,
        }),
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => item.name)).toEqual([
      "r3-final.png",
      "r3-user.png",
      "r2-hidden-change.png",
      "r2-uncovered-user.png",
      "r1-final.png",
      "r1-hidden-tool.png",
      "r1-user.png",
    ]);
  });

  it("resolves missing item timestamps from message.createdAt, runs, and thread.createdAt instead of hoisting via bumped updatedAt or projection.updatedAt", () => {
    const run1 = RunId.make("run-ts-1");
    const run2 = RunId.make("run-ts-2");
    const userMsg1Id = MessageId.make("m-ts-u1");
    const threadCreatedAt = dt("2026-12-01T08:00:00.000Z");
    const projectionUpdatedAt = dt("2026-12-20T18:00:00.000Z");

    const projection = makeProjection({
      threadCreatedAt,
      updatedAt: projectionUpdatedAt,
      runs: [
        makeRun(run1, 1, {
          userMessageId: userMsg1Id,
          requestedAt: "2026-12-10T09:00:00.000Z",
          startedAt: "2026-12-10T09:00:05.000Z",
          completedAt: "2026-12-10T09:01:00.000Z",
        }),
        makeRun(run2, 2, {
          requestedAt: "2026-12-15T10:00:00.000Z",
          completedAt: "2026-12-15T10:05:00.000Z",
        }),
      ],
      messages: [
        makeMessage(
          "m-ts-u1",
          "user",
          "![u1](./from-msg-created.png)",
          "2026-12-10T08:59:00.000Z",
          {
            runId: run1,
          },
        ),
      ],
      turnItems: [
        {
          ...makeBaseItem("ts-no-time", 1, "2026-12-01T08:00:00.000Z", null),
          startedAt: null,
          completedAt: null,
          updatedAt: undefined as unknown as DateTime.Utc,
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/from-thread-created.png",
          input: {},
        },
        {
          ...makeBaseItem("ts-u1", 2, "2026-12-20T17:00:00.000Z", run1),
          startedAt: null,
          completedAt: null,
          updatedAt: dt("2026-12-20T17:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: userMsg1Id,
          inputIntent: "turn_start",
          text: "",
          textOmitted: true,
          attachments: [],
        },
        {
          ...makeBaseItem("ts-tool-r1", 3, "2026-12-20T17:30:00.000Z", run1),
          startedAt: null,
          completedAt: null,
          updatedAt: dt("2026-12-20T17:30:00.000Z"),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/from-run-completed.png",
          input: {},
        },
        {
          ...makeBaseItem("ts-a2", 4, "2026-12-15T10:05:00.000Z", run2),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-ts-a2"),
          text: "![latest](./run2-latest.png)",
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => [item.name, item.timestampIso])).toEqual([
      ["run2-latest.png", "2026-12-15T10:05:00.000Z"],
      ["from-run-completed.png", "2026-12-10T09:01:00.000Z"],
      ["from-msg-created.png", "2026-12-10T08:59:00.000Z"],
      ["from-thread-created.png", "2026-12-01T08:00:00.000Z"],
    ]);
  });

  it("moves re-referenced media, docs, and links to the newer turn position even when timestamps tie", () => {
    const sameIso = "2026-12-20T10:00:00.000Z";
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("turn-1", 1, sameIso),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-reref-1"),
          inputIntent: "turn_start",
          text: [
            "![a](./a.png) ![b](./b.png)",
            "[docA](docs/a.md) [docB](docs/b.md)",
            "https://example.com/a https://example.com/b",
          ].join("\n"),
          attachments: [],
        },
        {
          ...makeBaseItem("turn-2", 2, sameIso),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-reref-2"),
          text: ["![c](./c.png)", "[docC](docs/c.md)", "https://example.com/c"].join("\n"),
          streaming: false,
        },
        {
          ...makeBaseItem("turn-3", 3, sameIso),
          type: "assistant_message",
          phase: "commentary",
          messageId: MessageId.make("m-reref-3"),
          text: [
            "Re-referencing ![a](./a.png) alongside ![d](./d.png) and ![a again](./a.png)",
            "[docA](docs/a.md) [docD](docs/d.md)",
            "https://example.com/a https://example.com/d",
          ].join("\n"),
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => item.name)).toEqual(["a.png", "d.png", "c.png", "b.png"]);
    expect(gallery.media[0]).toMatchObject({
      name: "a.png",
      primarySource: "user",
      sources: ["user", "intermediate"],
    });

    expect(gallery.docs.map((item) => item.name)).toEqual(["a.md", "d.md", "c.md", "b.md"]);
    expect(gallery.docs[0]).toMatchObject({
      name: "a.md",
      primarySource: "user",
      sources: ["user", "intermediate"],
    });

    expect(gallery.links.map((item) => item.url)).toEqual([
      "https://example.com/a",
      "https://example.com/d",
      "https://example.com/c",
      "https://example.com/b",
    ]);
    expect(gallery.links[0]).toMatchObject({
      url: "https://example.com/a",
      primarySource: "user",
      sources: ["user", "intermediate"],
    });
  });

  it("sorts out-of-order visibleTurnItems by row.position before assigning timeline slots", () => {
    const sameIso = "2026-12-20T10:00:00.000Z";
    const first: OrchestrationV2TurnItem = {
      ...makeBaseItem("pos-0", 1, sameIso),
      type: "user_message",
      createdBy: "user",
      creationSource: "mobile",
      messageId: MessageId.make("m-pos-0"),
      inputIntent: "turn_start",
      text: "![p0](./pos-0.png)",
      attachments: [],
    };
    const second: OrchestrationV2TurnItem = {
      ...makeBaseItem("pos-1", 2, sameIso),
      type: "assistant_message",
      phase: "final_answer",
      messageId: MessageId.make("m-pos-1"),
      text: "![p1](./pos-1.png)",
      streaming: false,
    };
    const third: OrchestrationV2TurnItem = {
      ...makeBaseItem("pos-2", 3, sameIso),
      type: "user_message",
      createdBy: "user",
      creationSource: "mobile",
      messageId: MessageId.make("m-pos-2"),
      inputIntent: "turn_start",
      text: "![p2](./pos-2.png)",
      attachments: [],
    };

    const projection = makeProjection({
      turnItems: [third, first, second],
      visibleTurnItems: [
        {
          position: 2,
          visibility: "local",
          sourceThreadId: THREAD_ID,
          sourceItemId: third.id,
          item: third,
        },
        {
          position: 0,
          visibility: "local",
          sourceThreadId: THREAD_ID,
          sourceItemId: first.id,
          item: first,
        },
        {
          position: 1,
          visibility: "local",
          sourceThreadId: THREAD_ID,
          sourceItemId: second.id,
          item: second,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => item.name)).toEqual(["pos-2.png", "pos-1.png", "pos-0.png"]);
  });

  it("keeps timestamp-less tool and file_change items below later final_answer items in the same run", () => {
    const run1 = RunId.make("run-null-tool");
    const projection = makeProjection({
      runs: [
        makeRun(run1, 1, {
          requestedAt: "2026-12-20T10:00:00.000Z",
          startedAt: "2026-12-20T10:00:05.000Z",
          completedAt: "2026-12-20T10:05:00.000Z",
        }),
      ],
      turnItems: [
        {
          ...makeBaseItem("u-null-tool", 1, "2026-12-20T10:00:00.000Z", run1),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-u-null-tool"),
          inputIntent: "turn_start",
          text: "Check ![user](./user.png) and [user.md](docs/user.md)",
          attachments: [],
        },
        {
          ...makeBaseItem("tool-null-ts", 2, "2026-12-20T10:05:00.000Z", run1),
          startedAt: null,
          completedAt: null,
          updatedAt: dt("2026-12-20T10:05:00.000Z"),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/tool.png",
          input: { filePath: "docs/tool.md" },
        },
        {
          ...makeBaseItem("fc-null-ts", 3, "2026-12-20T10:05:00.000Z", run1),
          startedAt: null,
          completedAt: null,
          updatedAt: dt("2026-12-20T10:05:00.000Z"),
          type: "file_change",
          fileName: "/repo/change.png",
          changes: [
            { operation: "create", path: "/repo/change.png" },
            { operation: "edit", path: "/repo/docs/change.md" },
          ],
        },
        {
          ...makeBaseItem("final-before-run-end", 4, "2026-12-20T10:04:00.000Z", run1),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-final-before-run-end"),
          text: "Result ![final](./final.png) and [final.md](docs/final.md)",
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => item.name)).toEqual([
      "final.png",
      "change.png",
      "tool.png",
      "user.png",
    ]);
    expect(gallery.docs.map((item) => item.name)).toEqual([
      "final.md",
      "change.md",
      "tool.md",
      "user.md",
    ]);

    const nowMs = Date.parse("2026-12-20T12:00:00.000Z");
    const groupedMedia = groupThreadGalleryItemsByTime(gallery.media, { nowMs, locale: "en-US" });
    expect(groupedMedia).toHaveLength(1);
    expect(groupedMedia[0]?.items.map((item) => item.name)).toEqual([
      "final.png",
      "change.png",
      "tool.png",
      "user.png",
    ]);

    const groupedDocs = groupThreadGalleryItemsByTime(gallery.docs, { nowMs, locale: "en-US" });
    expect(groupedDocs).toHaveLength(1);
    expect(groupedDocs[0]?.items.map((item) => item.name)).toEqual([
      "final.md",
      "change.md",
      "tool.md",
      "user.md",
    ]);
  });

  it("assigns monotonic timestamps to consecutive timestamp-less items in an imported run and clamps late earlier items", () => {
    const importedRun = RunId.make("run-imported");
    const lateToolRun = RunId.make("run-late-tool");
    const projection = makeProjection({
      runs: [
        makeRun(importedRun, 1, {
          requestedAt: "2026-12-20T09:00:00.000Z",
          startedAt: null,
          completedAt: "2026-12-20T09:05:00.000Z",
        }),
        makeRun(lateToolRun, 2, {
          requestedAt: "2026-12-20T10:00:00.000Z",
          startedAt: "2026-12-20T10:00:05.000Z",
          completedAt: "2026-12-20T10:06:00.000Z",
        }),
      ],
      turnItems: [
        {
          ...makeBaseItem("imp-u", 1, "2026-12-20T09:00:00.000Z", importedRun),
          startedAt: null,
          completedAt: null,
          updatedAt: dt("2026-12-20T11:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-imp-u"),
          inputIntent: "turn_start",
          text: "![1](./imp-1-user.png)",
          attachments: [],
        },
        {
          ...makeBaseItem("imp-t1", 2, "2026-12-20T11:00:00.000Z", importedRun),
          startedAt: null,
          completedAt: null,
          updatedAt: dt("2026-12-20T11:00:00.000Z"),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/imp-2-tool.png",
          input: {},
        },
        {
          ...makeBaseItem("imp-t2", 3, "2026-12-20T11:00:00.000Z", importedRun),
          startedAt: null,
          completedAt: null,
          updatedAt: dt("2026-12-20T11:00:00.000Z"),
          type: "file_change",
          fileName: "/repo/imp-3-change.png",
          operation: "create",
        },
        {
          ...makeBaseItem("imp-a", 4, "2026-12-20T11:00:00.000Z", importedRun),
          startedAt: null,
          completedAt: null,
          updatedAt: dt("2026-12-20T11:00:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-imp-a"),
          text: "![4](./imp-4-final.png)",
          streaming: false,
        },
        {
          ...makeBaseItem("late-t", 5, "2026-12-20T10:06:00.000Z", lateToolRun),
          startedAt: dt("2026-12-20T10:01:00.000Z"),
          completedAt: dt("2026-12-20T10:06:00.000Z"),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/late-5-cancelled.png",
          input: {},
        },
        {
          ...makeBaseItem("late-a", 6, "2026-12-20T10:04:00.000Z", lateToolRun),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-late-a"),
          text: "![6](./late-6-final.png)",
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    const expectedOrder = [
      "late-6-final.png",
      "late-5-cancelled.png",
      "imp-4-final.png",
      "imp-3-change.png",
      "imp-2-tool.png",
      "imp-1-user.png",
    ];
    expect(gallery.media.map((item) => item.name)).toEqual(expectedOrder);

    for (let idx = 1; idx < gallery.media.length; idx += 1) {
      expect(gallery.media[idx - 1]!.timestampMs).toBeGreaterThanOrEqual(
        gallery.media[idx]!.timestampMs,
      );
    }

    const grouped = groupThreadGalleryItemsByTime(gallery.media, {
      nowMs: Date.parse("2026-12-20T12:00:00.000Z"),
      locale: "en-US",
    });
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.items.map((item) => item.name)).toEqual(expectedOrder);
  });

  it("aligns messageId and turnItemId with the latest mention when re-referenced by a lower-priority source", () => {
    const olderUserMsgId = MessageId.make("m-older-user");
    const newerFinalMsgId = MessageId.make("m-newer-final");
    const newerCommentaryMsgId = MessageId.make("m-newer-commentary");

    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("item-older-user", 1, "2026-12-10T10:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: olderUserMsgId,
          inputIntent: "turn_start",
          text: "See ![hero](./hero.png), [spec](docs/spec.md), and https://example.com/ref",
          attachments: [],
        },
        {
          ...makeBaseItem("item-newer-final", 2, "2026-12-20T10:00:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: newerFinalMsgId,
          text: "Updated ![hero](./hero.png) and [spec](docs/spec.md)",
          streaming: false,
        },
        {
          ...makeBaseItem("item-newer-commentary", 3, "2026-12-20T10:05:00.000Z"),
          type: "assistant_message",
          phase: "commentary",
          messageId: newerCommentaryMsgId,
          text: "Re-checking https://example.com/ref",
          streaming: false,
        },
        {
          ...makeBaseItem("item-newer-tool", 4, "2026-12-20T10:10:00.000Z"),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/hero.png",
          input: {},
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.docs[0]).toMatchObject({
      name: "spec.md",
      primarySource: "user",
      sources: ["user", "final"],
      timestampIso: "2026-12-20T10:00:00.000Z",
      messageId: newerFinalMsgId,
      turnItemId: TurnItemId.make("item-newer-final"),
    });

    expect(gallery.links[0]).toMatchObject({
      url: "https://example.com/ref",
      primarySource: "user",
      sources: ["user", "intermediate"],
      timestampIso: "2026-12-20T10:05:00.000Z",
      messageId: newerCommentaryMsgId,
      turnItemId: TurnItemId.make("item-newer-commentary"),
    });

    expect(gallery.media[0]).toMatchObject({
      name: "hero.png",
      primarySource: "user",
      sources: ["user", "final", "intermediate"],
      timestampIso: "2026-12-20T10:10:00.000Z",
      messageId: newerFinalMsgId,
      turnItemId: TurnItemId.make("item-newer-tool"),
    });
  });
});

describe("filterThreadGalleryBySources and countThreadGallerySources", () => {
  const makeItem = (
    id: string,
    sources: readonly ThreadGallerySource[],
    timestampMs: number,
  ): ThreadGalleryItemBase => ({
    id,
    dedupeKey: id,
    primarySource: sources[0]!,
    sources,
    timestampMs,
    timestampIso: new Date(timestampMs).toISOString(),
    messageId: null,
    turnItemId: null,
  });

  it("filters multi-source items consistently with per-source counts", () => {
    const items = [
      makeItem("a", ["user"], 4_000),
      makeItem("b", ["final", "intermediate"], 3_000),
      makeItem("c", ["intermediate", "thinking"], 2_000),
      makeItem("d", ["thinking"], 1_000),
    ];

    const counts = countThreadGallerySources(items);
    expect(counts).toEqual({
      user: 1,
      final: 1,
      intermediate: 2,
      thinking: 2,
    });

    for (const source of THREAD_GALLERY_SOURCES) {
      expect(filterThreadGalleryBySources(items, new Set([source])).length).toBe(counts[source]);
    }

    expect(
      filterThreadGalleryBySources(items, new Set<ThreadGallerySource>(["user", "final"])).map(
        (item) => item.id,
      ),
    ).toEqual(["a", "b"]);
    expect(filterThreadGalleryBySources(items, new Set())).toEqual([]);
  });
});

describe("groupThreadGalleryItemsByTime", () => {
  const nowMs = new Date(2026, 11, 20, 15, 0, 0).getTime();
  const DAY = 86_400_000;

  const makeItem = (id: string, timestampMs: number): ThreadGalleryItemBase => ({
    id,
    dedupeKey: id,
    primarySource: "final",
    sources: ["final"],
    timestampMs,
    timestampIso: new Date(timestampMs).toISOString(),
    messageId: null,
    turnItemId: null,
  });

  it("buckets items into Recent, Last week, Last month, same-year months, and prior-year months in newest-first order", () => {
    const items = [
      makeItem("prev-year", new Date(2025, 10, 10, 12, 0, 0).getTime()),
      makeItem("march", new Date(2026, 2, 15, 12, 0, 0).getTime()),
      makeItem("last-month", nowMs - 20 * DAY),
      makeItem("last-week", nowMs - 10 * DAY),
      makeItem("recent-old", nowMs - 3 * DAY),
      makeItem("recent-new", nowMs - 1_000),
      makeItem("october", new Date(2026, 9, 12, 12, 0, 0).getTime()),
      makeItem("future-skew", nowMs + 60_000),
    ];

    const sections = groupThreadGalleryItemsByTime(items, {
      nowMs,
      locale: "en-US",
    });

    expect(sections.map((section) => [section.key, section.title])).toEqual([
      ["recent", "Recent"],
      ["last-week", "Last week"],
      ["last-month", "Last month"],
      ["month:2026-10", "October"],
      ["month:2026-03", "March"],
      ["month:2025-11", "November 2025"],
    ]);

    expect(sections[0]?.items.map((item) => item.id)).toEqual([
      "future-skew",
      "recent-new",
      "recent-old",
    ]);
  });

  it("uses custom message resolver and falls back safely on invalid locales", () => {
    const items = [
      makeItem("recent", nowMs - DAY),
      makeItem("older", new Date(2025, 0, 15, 12, 0, 0).getTime()),
    ];

    const sections = groupThreadGalleryItemsByTime(items, {
      nowMs,
      locale: "not_a_valid_locale_!!!",
      resolve: ((message, variables) => `[i18n:${mSource(message, variables)}]`) as MessageResolver,
    });

    expect(sections.map((section) => [section.key, section.title])).toEqual([
      ["recent", "[i18n:Recent]"],
      ["month:2025-01", "January 2025"],
    ]);
  });

  it("returns an empty array for empty input", () => {
    expect(groupThreadGalleryItemsByTime([], { nowMs, locale: "en-US" })).toEqual([]);
  });
});

describe("tool-output-image extraction, sortThreadGalleryChronologically, and extractThreadChronologicalImagePreviews", () => {
  it("extracts tool-output-image entries in chronological order and skips viewedImagePath / outputOmitted items", () => {
    const toolId = TurnItemId.make("tool-screenshot");
    const omittedToolId = TurnItemId.make("tool-omitted");
    const viewedToolId = TurnItemId.make("tool-viewed");

    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("item-u1", 1, "2026-12-20T10:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-u1"),
          inputIntent: "turn_start",
          text: "Inspect this page",
          attachments: [
            {
              type: "image",
              id: "att-before",
              name: "before.png",
              mimeType: "image/png",
              sizeBytes: 1_024,
            },
          ],
        },
        {
          ...makeBaseItem(toolId, 2, "2026-12-20T10:01:00.000Z"),
          type: "dynamic_tool",
          toolName: "browser.screenshot",
          input: {},
          output: {
            content: [
              { type: "text", text: "Captured two frames" },
              { type: "image", mimeType: "image/png", data: "AAAA" },
              { type: "image", mimeType: "image/jpeg" },
            ],
          },
        },
        {
          ...makeBaseItem(omittedToolId, 3, "2026-12-20T10:01:30.000Z"),
          type: "dynamic_tool",
          toolName: "browser.omitted",
          input: {},
          outputOmitted: true,
          output: { content: [{ type: "image", mimeType: "image/png" }] },
        },
        {
          ...makeBaseItem(viewedToolId, 4, "2026-12-20T10:01:45.000Z"),
          type: "dynamic_tool",
          toolName: "view_image",
          viewedImagePath: "/repo/viewed.png",
          input: {},
          output: { content: [{ type: "image", mimeType: "image/png", data: "BBBB" }] },
        },
        {
          ...makeBaseItem("item-a1", 5, "2026-12-20T10:02:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-a1"),
          text: "Final result: ![After](./after.png)",
          streaming: false,
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    expect(gallery.media.map((item) => item.name)).toEqual([
      "after.png",
      "viewed.png",
      "browser.screenshot-1.png",
      "browser.screenshot-2.jpg",
      "before.png",
    ]);

    const chronological = sortThreadGalleryChronologically(gallery.media);
    expect(chronological.map((item) => item.name)).toEqual([
      "before.png",
      "browser.screenshot-1.png",
      "browser.screenshot-2.jpg",
      "viewed.png",
      "after.png",
    ]);

    const toolImg0 = chronological[1];
    const toolImg1 = chronological[2];
    expect(toolImg0?.primarySource).toBe("intermediate");
    expect(toolImg0?.imageResource).toEqual({
      environmentId: ENV_ID,
      resource: {
        _tag: "tool-output-image",
        threadId: THREAD_ID,
        itemId: toolId,
        index: 0,
      },
    });
    expect(toolImg1?.previewSource).toMatchObject({
      kind: "image",
      environmentId: ENV_ID,
      resource: {
        _tag: "tool-output-image",
        threadId: THREAD_ID,
        itemId: toolId,
        index: 1,
      },
    });
  });

  it("sorts chronologically oldest -> newest while keeping multi-image messages left-to-right (img0 -> img1 -> img2)", () => {
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("turn-1", 1, "2026-12-20T10:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-t1"),
          inputIntent: "turn_start",
          text: "First batch",
          attachments: [
            { type: "image", id: "t1-0", name: "t1-0.png", mimeType: "image/png", sizeBytes: 100 },
            { type: "image", id: "t1-1", name: "t1-1.png", mimeType: "image/png", sizeBytes: 100 },
            { type: "image", id: "t1-2", name: "t1-2.png", mimeType: "image/png", sizeBytes: 100 },
          ],
        },
        {
          ...makeBaseItem("turn-2", 2, "2026-12-20T10:05:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-t2"),
          text: "![T2-0](./t2-0.png)\n![T2-1](./t2-1.png)",
          streaming: false,
        },
        {
          ...makeBaseItem("turn-3", 3, "2026-12-20T10:05:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-t3"),
          inputIntent: "turn_start",
          text: "Same-timestamp follow-up",
          attachments: [
            { type: "image", id: "t3-0", name: "t3-0.png", mimeType: "image/png", sizeBytes: 100 },
            { type: "image", id: "t3-1", name: "t3-1.png", mimeType: "image/png", sizeBytes: 100 },
          ],
        },
      ],
    });

    const gallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });

    // Gallery grid stays newest-first across turns while preserving in-message order.
    expect(gallery.media.map((item) => item.name)).toEqual([
      "t3-0.png",
      "t3-1.png",
      "t2-0.png",
      "t2-1.png",
      "t1-0.png",
      "t1-1.png",
      "t1-2.png",
    ]);

    const snapshot = [...gallery.media];
    const chronological = sortThreadGalleryChronologically(gallery.media);
    // Input array is not mutated.
    expect(gallery.media).toEqual(snapshot);
    expect(chronological.map((item) => item.name)).toEqual([
      "t1-0.png",
      "t1-1.png",
      "t1-2.png",
      "t2-0.png",
      "t2-1.png",
      "t3-0.png",
      "t3-1.png",
    ]);
  });

  it("handles missing or non-finite timestamps cleanly using timelineSlot, inSlotIndex, and id tie-breakers", () => {
    const items: ThreadGalleryItemBase[] = [
      {
        id: "b",
        dedupeKey: "b",
        primarySource: "final",
        sources: ["final"],
        timestampMs: Number.NaN,
        timestampIso: "",
        messageId: null,
        turnItemId: null,
        timelineSlot: 1,
        inSlotIndex: 1,
      },
      {
        id: "a",
        dedupeKey: "a",
        primarySource: "final",
        sources: ["final"],
        timestampMs: null as unknown as number,
        timestampIso: "",
        messageId: null,
        turnItemId: null,
        timelineSlot: 1,
        inSlotIndex: 0,
      },
      {
        id: "dated",
        dedupeKey: "dated",
        primarySource: "final",
        sources: ["final"],
        timestampMs: 1_000,
        timestampIso: new Date(1_000).toISOString(),
        messageId: null,
        turnItemId: null,
        timelineSlot: 2,
        inSlotIndex: 0,
      },
      {
        id: "slot0",
        dedupeKey: "slot0",
        primarySource: "final",
        sources: ["final"],
        timestampMs: Number.NaN,
        timestampIso: "",
        messageId: null,
        turnItemId: null,
        timelineSlot: 0,
        inSlotIndex: 0,
      },
    ];

    expect(sortThreadGalleryChronologically(items).map((item) => item.id)).toEqual([
      "slot0",
      "a",
      "b",
      "dated",
    ]);
  });

  it("extracts chronological image previews and appends deduplicated pending messages as newest", () => {
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("u1", 1, "2026-12-20T10:00:00.000Z"),
          type: "user_message",
          createdBy: "user",
          creationSource: "mobile",
          messageId: MessageId.make("m-u1"),
          inputIntent: "turn_start",
          text: "Initial media",
          attachments: [
            {
              type: "image",
              id: "att-1",
              name: "first.png",
              mimeType: "image/png",
              sizeBytes: 2_000,
            },
            {
              type: "file",
              id: "att-vid",
              name: "clip.mp4",
              mimeType: "video/mp4",
              sizeBytes: 50_000,
            },
          ],
        },
        {
          ...makeBaseItem("tool-img", 2, "2026-12-20T10:01:00.000Z"),
          type: "dynamic_tool",
          toolName: "capture",
          input: {},
          output: { content: [{ type: "image", mimeType: "image/png", data: "AAAA" }] },
        },
        {
          ...makeBaseItem("a1", 3, "2026-12-20T10:02:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-a1"),
          text: "See ![Chart](./chart.png) and [Diagram](https://cdn.example.com/diagram.png)",
          streaming: false,
        },
        {
          ...makeBaseItem("q1", 4, "2026-12-20T10:03:00.000Z"),
          type: "user_input_request",
          requestId: RuntimeRequestId.make("req-q1"),
          questions: [],
          questionAnswer: {
            requestId: "req-q1",
            answers: {},
            attachmentsByQuestionId: {
              q: [
                {
                  type: "image",
                  id: "att-answer",
                  name: "answer.png",
                  mimeType: "image/png",
                  sizeBytes: 1_500,
                },
              ],
            },
          },
        },
      ],
    });

    const previews = extractThreadChronologicalImagePreviews({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
      pendingMessages: [
        // Passed newer-first to verify chronological send ordering.
        {
          createdAt: "2026-12-20T10:06:00.000Z",
          attachments: [
            {
              type: "image",
              id: "pending-2-local",
              name: "pending-newest.png",
              mimeType: "image/png",
              sizeBytes: 3_000,
              previewUri: "file:///tmp/pending-newest.png",
              uploadedAttachmentId: "att-uploaded-new",
            },
            {
              type: "file",
              id: "pending-pdf",
              name: "notes.pdf",
              mimeType: "application/pdf",
              sizeBytes: 4_000,
              fileUri: "file:///tmp/notes.pdf",
            },
          ],
        },
        {
          createdAt: "2026-12-20T10:05:00.000Z",
          attachments: [
            // Already projected as att-1 -> must be deduplicated cleanly.
            {
              type: "image",
              id: "pending-dup-att-1",
              name: "first.png",
              mimeType: "image/png",
              sizeBytes: 2_000,
              previewUri: "file:///tmp/first.png",
              uploadedAttachmentId: "att-1",
            },
            {
              type: "image",
              id: "pending-1-local",
              name: "pending-earlier.png",
              mimeType: "image/png",
              sizeBytes: 2_500,
              previewUri: "file:///tmp/pending-earlier.png",
            },
          ],
        },
      ],
    });

    expect(previews.map((item) => item.name)).toEqual([
      "first.png",
      "capture.png",
      "chart.png",
      "diagram.png",
      "answer.png",
      "pending-earlier.png",
      "pending-newest.png",
    ]);
    expect(new Set(previews.map(filePreviewKey)).size).toBe(previews.length);
  });

  it("extracts pending image previews even when projection is null", () => {
    const previews = extractThreadChronologicalImagePreviews({
      projection: null,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
      pendingMessages: [
        {
          createdAt: "2026-12-20T10:05:00.000Z",
          attachments: [
            {
              type: "image",
              id: "p1",
              name: "queued-1.png",
              mimeType: "image/png",
              sizeBytes: 1_000,
              previewUri: "file:///tmp/queued-1.png",
            },
            {
              type: "image",
              id: "p2",
              name: "queued-2.png",
              mimeType: "image/png",
              sizeBytes: 1_000,
              previewUri: "file:///tmp/queued-2.png",
            },
          ],
        },
      ],
    });

    expect(previews.map((item) => item.name)).toEqual(["queued-1.png", "queued-2.png"]);
  });

  it("memoizes extractThreadGallery and extractThreadChronologicalImagePreviews across repeated reads and invalidates when inputs change", () => {
    const projection = makeProjection({
      turnItems: [
        {
          ...makeBaseItem("cache-msg-1", 1, "2026-12-20T10:00:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-cache-1"),
          text: "![First](./a.png)\n\n![Second](./b.png)",
          streaming: false,
        },
      ],
    });

    const firstGallery = extractThreadGallery({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });
    const secondGallery = extractThreadGallery({
      projection: { ...projection },
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });
    expect(secondGallery).toBe(firstGallery);

    const firstPreviews = extractThreadChronologicalImagePreviews({
      projection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
      pendingMessages: [],
    });
    const secondPreviews = extractThreadChronologicalImagePreviews({
      projection: { ...projection },
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
      pendingMessages: [],
    });
    expect(secondPreviews).toEqual(firstPreviews);
    expect(secondPreviews.map((item) => item.name)).toEqual(["a.png", "b.png"]);

    // Updating turnItems invalidates the cached gallery & previews.
    const updatedProjection = makeProjection({
      turnItems: [
        ...projection.turnItems,
        {
          ...makeBaseItem("cache-msg-2", 2, "2026-12-20T10:01:00.000Z"),
          type: "assistant_message",
          phase: "final_answer",
          messageId: MessageId.make("m-cache-2"),
          text: "![Third](./c.png)",
          streaming: false,
        },
      ],
    });
    const updatedGallery = extractThreadGallery({
      projection: updatedProjection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });
    expect(updatedGallery).not.toBe(firstGallery);
    expect(updatedGallery.media.map((item) => item.name)).toEqual(["c.png", "a.png", "b.png"]);

    const updatedPreviews = extractThreadChronologicalImagePreviews({
      projection: updatedProjection,
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      workspaceRoot: WORKSPACE_ROOT,
    });
    expect(updatedPreviews.map((item) => item.name)).toEqual(["a.png", "b.png", "c.png"]);
  });
});
