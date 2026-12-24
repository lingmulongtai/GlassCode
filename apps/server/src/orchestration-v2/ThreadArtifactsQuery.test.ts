import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";

import * as ServerConfig from "../config.ts";
import { resolveAntigravityInstanceDirectories } from "../provider/antigravityAuthSupport.ts";
import * as ThreadArtifactsQuery from "./ThreadArtifactsQuery.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

describe("ThreadArtifactsQuery", () => {
  it("lists and reads session artifacts while skipping internal folders and path traversal", async () => {
    const stateDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-artifacts-test-"));
    try {
      const instanceId = ProviderInstanceId.make("antigravity");
      const threadId = ThreadId.make("thread-artifacts-1");
      const sessionId = "session-abc-123";

      const dirs = await Effect.runPromise(
        resolveAntigravityInstanceDirectories(stateDir, instanceId).pipe(
          Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
        ),
      );
      const brainDir = NodePath.join(dirs.profile, "antigravity-acp", "brain", sessionId);
      await NodeFSP.mkdir(NodePath.join(brainDir, ".system_generated", "logs"), {
        recursive: true,
      });
      await NodeFSP.mkdir(NodePath.join(brainDir, "scratch"), { recursive: true });
      await NodeFSP.mkdir(NodePath.join(brainDir, "diagrams"), { recursive: true });

      await NodeFSP.writeFile(
        NodePath.join(brainDir, "implementation_plan.md"),
        "# Plan Title\n\nStep 1: build the feature.\n",
      );
      await NodeFSP.writeFile(
        NodePath.join(brainDir, "walkthrough.md"),
        "# Walkthrough\n\nVerified everything.\n",
      );
      await NodeFSP.writeFile(
        NodePath.join(brainDir, "diagrams", "arch.png"),
        Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      );
      await NodeFSP.writeFile(
        NodePath.join(brainDir, ".system_generated", "logs", "transcript.jsonl"),
        "{}\n",
      );
      await NodeFSP.writeFile(NodePath.join(brainDir, "scratch", "tmp.md"), "# Temp\n");

      const mockThreads = Layer.succeed(ThreadManagement.ThreadManagementService, {
        getThreadRecords: () =>
          Effect.succeed({
            runs: [
              {
                id: "run-1",
                providerThreadId: "pt-1",
                activeAttemptId: "att-1",
              },
            ],
            providerThreads: [
              {
                id: "pt-1",
                driver: "antigravity",
                providerInstanceId: instanceId,
                nativeThreadRef: { nativeId: sessionId },
              },
            ],
            attempts: [
              {
                id: "att-1",
                nativeThreadId: sessionId,
              },
            ],
          } as never),
      } as never);

      const mockConfig = Layer.succeed(ServerConfig.ServerConfig, {
        stateDir,
      } as never);

      const testLayer = ThreadArtifactsQuery.layer.pipe(
        Layer.provide(mockThreads),
        Layer.provide(mockConfig),
        Layer.provide(NodeServices.layer),
        Layer.provide(NodeCrypto.layer),
      );

      const listed = await Effect.runPromise(
        Effect.flatMap(ThreadArtifactsQuery.ThreadArtifactsQuery, (svc) =>
          svc.listThreadArtifacts({ threadId }),
        ).pipe(Effect.provide(testLayer)),
      );

      expect(listed.artifacts.map((a) => a.relativePath)).toEqual([
        "implementation_plan.md",
        "walkthrough.md",
        "diagrams/arch.png",
      ]);
      expect(listed.artifacts[0]?.kind).toBe("plan");
      expect(listed.artifacts[0]?.actionable).toBe(true);
      expect(listed.artifacts[0]?.title).toBe("Plan Title");
      expect(listed.artifacts[1]?.kind).toBe("walkthrough");
      expect(listed.artifacts[2]?.kind).toBe("image");

      const content = await Effect.runPromise(
        Effect.flatMap(ThreadArtifactsQuery.ThreadArtifactsQuery, (svc) =>
          svc.getThreadArtifactContent({ threadId, artifactId: "implementation_plan.md" }),
        ).pipe(Effect.provide(testLayer)),
      );
      expect(content.text).toContain("Step 1: build the feature.");
      expect(content.dataUrl).toBeNull();
      expect(content.truncated).toBe(false);

      const imageContent = await Effect.runPromise(
        Effect.flatMap(ThreadArtifactsQuery.ThreadArtifactsQuery, (svc) =>
          svc.getThreadArtifactContent({ threadId, artifactId: "diagrams/arch.png" }),
        ).pipe(Effect.provide(testLayer)),
      );
      expect(imageContent.text).toBeNull();
      expect(imageContent.dataUrl?.startsWith("data:image/png;base64,")).toBe(true);

      const traversalResult = await Effect.runPromise(
        Effect.flatMap(ThreadArtifactsQuery.ThreadArtifactsQuery, (svc) =>
          svc.getThreadArtifactContent({ threadId, artifactId: "../secret.md" }),
        ).pipe(Effect.result, Effect.provide(testLayer)),
      );
      expect(traversalResult._tag).toBe("Failure");
    } finally {
      await NodeFSP.rm(stateDir, { recursive: true, force: true });
    }
  });
});
