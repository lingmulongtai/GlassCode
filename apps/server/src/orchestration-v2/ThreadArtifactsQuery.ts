// oxlint-disable effecttsgo/node-builtin-import -- lstat and O_NOFOLLOW prove every artifact stays inside the managed session brain directory.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { IsoDateTime, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2ThreadArtifactsError,
  type OrchestrationV2GetThreadArtifactContentInput,
  type OrchestrationV2GetThreadArtifactContentResult,
  type OrchestrationV2ListThreadArtifactsInput,
  type OrchestrationV2ListThreadArtifactsResult,
  type OrchestrationV2ThreadArtifactKind,
  type OrchestrationV2ThreadArtifactSummary,
} from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { resolveAntigravityInstanceDirectories } from "../provider/antigravityAuthSupport.ts";
import {
  antigravityManagedPath,
  antigravityProfileRoot,
} from "../provider/acp/AntigravityProfilePaths.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const NATIVE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const isThreadArtifactsError = Schema.is(OrchestrationV2ThreadArtifactsError);
const IGNORED_DIRECTORIES = new Set([".system_generated", "scratch"]);
const MAX_ARTIFACTS = 64;
const MAX_SCAN_DEPTH = 2;
const SUMMARY_READ_BYTES = 4_096;
const MAX_TEXT_ARTIFACT_BYTES = 512 * 1024;
const MAX_IMAGE_ARTIFACT_BYTES = 4 * 1024 * 1024;

const EXTENSION_MIME: Readonly<Record<string, string>> = {
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
};

const KIND_PRIORITY: Readonly<Record<OrchestrationV2ThreadArtifactKind, number>> = {
  plan: 0,
  walkthrough: 1,
  markdown: 2,
  image: 3,
  other: 4,
};

function classifyArtifactKind(
  fileName: string,
  mimeType: string,
): { readonly kind: OrchestrationV2ThreadArtifactKind; readonly actionable: boolean } {
  const lower = fileName.toLowerCase();
  if (lower === "implementation_plan.md" || lower === "plan.md" || lower.endsWith("_plan.md")) {
    return { kind: "plan", actionable: true };
  }
  if (lower === "walkthrough.md" || lower.endsWith("_walkthrough.md")) {
    return { kind: "walkthrough", actionable: false };
  }
  if (mimeType === "text/markdown") {
    return { kind: "markdown", actionable: false };
  }
  if (mimeType.startsWith("image/")) {
    return { kind: "image", actionable: false };
  }
  return { kind: "other", actionable: false };
}

function extractMarkdownTitleAndSummary(text: string): {
  readonly title: string | null;
  readonly summary: string | null;
} {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let title: string | null = null;
  const summaryLines: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (title === null && line.startsWith("#")) {
      const heading = line.replace(/^#+\s*/, "").trim();
      if (heading.length > 0) {
        title = heading.slice(0, 140);
        continue;
      }
    }
    if (line.startsWith("```") || line.startsWith("---") || line.startsWith("<!--")) {
      continue;
    }
    const clean = line.replace(/^[-*>\d.)\s]+/, "").trim();
    if (clean.length > 0) {
      summaryLines.push(clean);
      if (summaryLines.join(" ").length >= 180) break;
    }
  }
  const summaryText = summaryLines.join(" ").trim();
  return {
    title,
    summary: summaryText.length > 0 ? summaryText.slice(0, 200) : null,
  };
}

async function readBoundedFile(
  filePath: string,
  maxBytes: number,
): Promise<{ readonly buffer: Buffer; readonly truncated: boolean } | undefined> {
  const handle = await NodeFSP.open(
    filePath,
    NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
  ).catch(() => undefined);
  if (handle === undefined) return undefined;
  try {
    const stat = await handle.stat().catch(() => undefined);
    if (stat === undefined || !stat.isFile()) return undefined;
    const toRead = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(toRead);
    const { bytesRead } = await handle.read(buffer, 0, toRead, 0);
    return {
      buffer: buffer.subarray(0, bytesRead),
      truncated: stat.size > maxBytes,
    };
  } finally {
    await handle.close();
  }
}

async function buildArtifactSummary(
  absolutePath: string,
  relativePath: string,
  info: NodeFS.Stats,
): Promise<OrchestrationV2ThreadArtifactSummary | undefined> {
  const name = NodePath.posix.basename(relativePath);
  const ext = NodePath.extname(name).toLowerCase();
  const mimeType = EXTENSION_MIME[ext];
  if (mimeType === undefined) return undefined;

  const { kind, actionable } = classifyArtifactKind(name, mimeType);
  let title: string | null = null;
  let summary: string | null = null;
  if (mimeType.startsWith("text/")) {
    const head = await readBoundedFile(absolutePath, SUMMARY_READ_BYTES);
    if (head !== undefined) {
      const extracted = extractMarkdownTitleAndSummary(head.buffer.toString("utf8"));
      title = extracted.title;
      summary = extracted.summary;
    }
  }

  return {
    id: relativePath,
    name,
    relativePath,
    kind,
    mimeType,
    sizeBytes: Math.max(0, Math.trunc(info.size)),
    updatedAt: IsoDateTime.make(info.mtime.toISOString()),
    title,
    summary,
    actionable,
  };
}

async function scanBrainArtifacts(
  profileRoot: string,
  sessionId: string,
): Promise<OrchestrationV2ThreadArtifactSummary[]> {
  const brainDir = await antigravityManagedPath(
    profileRoot,
    ["antigravity-acp", "brain", sessionId],
    "directory",
  );
  if (brainDir === undefined) return [];

  const results: OrchestrationV2ThreadArtifactSummary[] = [];

  async function walk(relativeSegments: readonly string[], depth: number): Promise<void> {
    if (depth > MAX_SCAN_DEPTH || results.length >= MAX_ARTIFACTS) return;
    const dirPath = NodePath.join(brainDir!.path, ...relativeSegments);
    const entries = await NodeFSP.readdir(dirPath, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (results.length >= MAX_ARTIFACTS) break;
      if (entry.name.startsWith(".") || IGNORED_DIRECTORIES.has(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;
      const nextSegments = [...relativeSegments, entry.name];
      if (entry.isDirectory()) {
        const verifiedDir = await antigravityManagedPath(
          profileRoot,
          ["antigravity-acp", "brain", sessionId, ...nextSegments],
          "directory",
        );
        if (verifiedDir !== undefined) {
          await walk(nextSegments, depth + 1);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const verifiedFile = await antigravityManagedPath(
        profileRoot,
        ["antigravity-acp", "brain", sessionId, ...nextSegments],
        "file",
      );
      if (verifiedFile === undefined) continue;
      const relativePath = nextSegments.join("/");
      const summary = await buildArtifactSummary(
        verifiedFile.path,
        relativePath,
        verifiedFile.info,
      );
      if (summary !== undefined) {
        results.push(summary);
      }
    }
  }

  await walk([], 0);
  results.sort((left, right) => {
    const kindDiff = KIND_PRIORITY[left.kind] - KIND_PRIORITY[right.kind];
    if (kindDiff !== 0) return kindDiff;
    return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
  });
  return results;
}

function parseArtifactSegments(artifactId: string): ReadonlyArray<string> | undefined {
  const normalized = artifactId.replace(/\\/g, "/").trim();
  if (!normalized || normalized.startsWith("/") || normalized.endsWith("/")) return undefined;
  const segments = normalized.split("/");
  if (segments.length === 0 || segments.length > MAX_SCAN_DEPTH + 1) return undefined;
  for (const segment of segments) {
    if (
      !segment ||
      segment === "." ||
      segment === ".." ||
      segment.startsWith(".") ||
      IGNORED_DIRECTORIES.has(segment)
    ) {
      return undefined;
    }
  }
  return segments;
}

/** Reads session artifacts stored under an Antigravity thread's managed brain directory. */
export class ThreadArtifactsQuery extends Context.Service<
  ThreadArtifactsQuery,
  {
    readonly listThreadArtifacts: (
      input: OrchestrationV2ListThreadArtifactsInput,
    ) => Effect.Effect<
      OrchestrationV2ListThreadArtifactsResult,
      OrchestrationV2ThreadArtifactsError
    >;
    readonly getThreadArtifactContent: (
      input: OrchestrationV2GetThreadArtifactContentInput,
    ) => Effect.Effect<
      OrchestrationV2GetThreadArtifactContentResult,
      OrchestrationV2ThreadArtifactsError
    >;
  }
>()("t3/orchestration-v2/ThreadArtifactsQuery") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const path = yield* Path.Path;

  const resolveAntigravitySession = Effect.fn("ThreadArtifactsQuery.resolveAntigravitySession")(
    function* (threadId: ThreadId) {
      const { runs, providerThreads } = yield* threads.getThreadRecords(threadId, [
        "runs",
        "providerThreads",
      ]);
      const antigravityThreads = providerThreads.filter(
        (candidate) => candidate.driver === "antigravity",
      );
      if (antigravityThreads.length === 0) return undefined;

      const latestRun = [...runs]
        .reverse()
        .find((run) =>
          antigravityThreads.some((candidate) => candidate.id === run.providerThreadId),
        );
      let sessionId: string | undefined;
      let providerInstanceId =
        antigravityThreads[antigravityThreads.length - 1]!.providerInstanceId;

      if (latestRun?.activeAttemptId) {
        const { attempts } = yield* threads.getThreadRecords(threadId, ["attempts"], {
          attemptIds: [latestRun.activeAttemptId],
        });
        const attempt = attempts.find((entry) => entry.id === latestRun.activeAttemptId);
        const providerThread = antigravityThreads.find(
          (entry) => entry.id === latestRun.providerThreadId,
        );
        sessionId =
          attempt?.nativeThreadId ?? providerThread?.nativeThreadRef?.nativeId ?? undefined;
        if (providerThread) providerInstanceId = providerThread.providerInstanceId;
      }

      if (!sessionId) {
        for (let index = antigravityThreads.length - 1; index >= 0; index -= 1) {
          const candidate = antigravityThreads[index]!;
          const candidateSessionId = candidate.nativeThreadRef?.nativeId;
          if (candidateSessionId) {
            sessionId = candidateSessionId;
            providerInstanceId = candidate.providerInstanceId;
            break;
          }
        }
      }

      if (!sessionId || !NATIVE_ID.test(sessionId)) return undefined;
      const directories = yield* resolveAntigravityInstanceDirectories(
        stateDir,
        providerInstanceId,
      ).pipe(Effect.provideService(Digest.Digest, digest), Effect.provideService(Path.Path, path));
      const profileRoot = yield* Effect.promise(() => antigravityProfileRoot(directories.profile));
      if (profileRoot === undefined) return undefined;
      return { profileRoot, sessionId };
    },
  );

  const listThreadArtifacts = Effect.fn("ThreadArtifactsQuery.listThreadArtifacts")(
    function* (input: OrchestrationV2ListThreadArtifactsInput) {
      const resolved = yield* resolveAntigravitySession(input.threadId);
      if (resolved === undefined) return { artifacts: [] };
      const artifacts = yield* Effect.tryPromise({
        try: () => scanBrainArtifacts(resolved.profileRoot, resolved.sessionId),
        catch: (cause) =>
          new OrchestrationV2ThreadArtifactsError({ threadId: input.threadId, cause }),
      });
      return { artifacts };
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError((cause) =>
          isThreadArtifactsError(cause)
            ? cause
            : new OrchestrationV2ThreadArtifactsError({ threadId: input.threadId, cause }),
        ),
      ),
  );

  const getThreadArtifactContent = Effect.fn("ThreadArtifactsQuery.getThreadArtifactContent")(
    function* (input: OrchestrationV2GetThreadArtifactContentInput) {
      const segments = parseArtifactSegments(input.artifactId);
      if (segments === undefined) {
        return yield* new OrchestrationV2ThreadArtifactsError({
          threadId: input.threadId,
          cause: "Invalid artifact path",
        });
      }
      const resolved = yield* resolveAntigravitySession(input.threadId);
      if (resolved === undefined) {
        return yield* new OrchestrationV2ThreadArtifactsError({
          threadId: input.threadId,
          cause: "No Antigravity session found for thread",
        });
      }
      return yield* Effect.tryPromise({
        try: async (): Promise<OrchestrationV2GetThreadArtifactContentResult> => {
          const verified = await antigravityManagedPath(
            resolved.profileRoot,
            ["antigravity-acp", "brain", resolved.sessionId, ...segments],
            "file",
          );
          if (verified === undefined) {
            throw new Error("Artifact file not found");
          }
          const relativePath = segments.join("/");
          const artifact = await buildArtifactSummary(verified.path, relativePath, verified.info);
          if (artifact === undefined) {
            throw new Error("Unsupported artifact type");
          }
          if (artifact.mimeType.startsWith("image/")) {
            if (verified.info.size > MAX_IMAGE_ARTIFACT_BYTES) {
              return {
                artifact,
                text: null,
                dataUrl: null,
                truncated: true,
                absolutePath: verified.path,
              };
            }
            const read = await readBoundedFile(verified.path, MAX_IMAGE_ARTIFACT_BYTES);
            return {
              artifact,
              text: null,
              dataUrl:
                read === undefined
                  ? null
                  : `data:${artifact.mimeType};base64,${read.buffer.toString("base64")}`,
              truncated: read?.truncated ?? false,
              absolutePath: verified.path,
            };
          }
          const read = await readBoundedFile(verified.path, MAX_TEXT_ARTIFACT_BYTES);
          return {
            artifact,
            text: read === undefined ? "" : read.buffer.toString("utf8"),
            dataUrl: null,
            truncated: read?.truncated ?? false,
            absolutePath: verified.path,
          };
        },
        catch: (cause) =>
          new OrchestrationV2ThreadArtifactsError({ threadId: input.threadId, cause }),
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError((cause) =>
          isThreadArtifactsError(cause)
            ? cause
            : new OrchestrationV2ThreadArtifactsError({ threadId: input.threadId, cause }),
        ),
      ),
  );

  return ThreadArtifactsQuery.of({
    listThreadArtifacts,
    getThreadArtifactContent,
  });
});

export const layer = Layer.effect(ThreadArtifactsQuery, make);
