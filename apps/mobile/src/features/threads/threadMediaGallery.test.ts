import {
  ComposerContextId,
  EnvironmentId,
  MessageId,
  PlanId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import type { MessageResolver } from "../../i18n/messages";

import {
  THREAD_GALLERY_SOURCES,
  countThreadGallerySources,
  extractThreadGallery,
  filterThreadGalleryBySources,
  groupThreadGalleryItemsByTime,
  type ThreadGalleryItemBase,
  type ThreadGallerySource,
} from "./threadMediaGallery";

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

function makeProjection(overrides?: {
  readonly turnItems?: readonly OrchestrationV2TurnItem[];
  readonly messages?: readonly OrchestrationV2ConversationMessage[];
  readonly includeVisibleTurnItems?: boolean;
}): OrchestrationV2ThreadProjection {
  const turnItems = [...(overrides?.turnItems ?? [])];
  const messages = [...(overrides?.messages ?? [])];
  const visibleTurnItems =
    overrides?.includeVisibleTurnItems === false
      ? []
      : turnItems.map((item, position) => ({
          position,
          visibility: "local" as const,
          sourceThreadId: THREAD_ID,
          sourceItemId: item.id,
          item,
        }));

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
      createdAt: BASE_DT,
      updatedAt: BASE_DT,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    runs: [],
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
    updatedAt: BASE_DT,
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
