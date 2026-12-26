import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { resolveAntigravityInstanceDirectories } from "../provider/antigravityAuthSupport.ts";
import * as ThreadArtifactsQuery from "./ThreadArtifactsQuery.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

describe("ThreadArtifactsQuery", () => {
  it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("artifacts", (it) => {
    it.effect(
      "lists and reads session artifacts while skipping internal folders and path traversal",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-artifacts-test-" });
          const instanceId = ProviderInstanceId.make("antigravity");
          const threadId = ThreadId.make("thread-artifacts-1");
          const sessionId = "session-abc-123";

          const dirs = yield* resolveAntigravityInstanceDirectories(stateDir, instanceId);
          const brainDir = path.join(dirs.profile, "antigravity-acp", "brain", sessionId);
          yield* fs.makeDirectory(path.join(brainDir, ".system_generated", "logs"), {
            recursive: true,
          });
          yield* fs.makeDirectory(path.join(brainDir, "scratch"), { recursive: true });
          yield* fs.makeDirectory(path.join(brainDir, "diagrams"), { recursive: true });

          yield* fs.writeFileString(
            path.join(brainDir, "implementation_plan.md"),
            "# Plan Title\n\nStep 1: build the feature.\n",
          );
          yield* fs.writeFileString(
            path.join(brainDir, "walkthrough.md"),
            "# Walkthrough\n\nVerified everything.\n",
          );
          yield* fs.writeFile(
            path.join(brainDir, "diagrams", "arch.png"),
            new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
          );
          yield* fs.writeFileString(
            path.join(brainDir, ".system_generated", "logs", "transcript.jsonl"),
            "{}\n",
          );
          yield* fs.writeFileString(path.join(brainDir, "scratch", "tmp.md"), "# Temp\n");

          const mockThreads = Layer.succeed(ThreadManagement.ThreadManagementService, {
            getThreadRecords: () =>
              Effect.succeed({
                runs: [{ id: "run-1", providerThreadId: "pt-1", activeAttemptId: "att-1" }],
                providerThreads: [
                  {
                    id: "pt-1",
                    driver: "antigravity",
                    providerInstanceId: instanceId,
                    nativeThreadRef: { nativeId: sessionId },
                  },
                ],
                attempts: [{ id: "att-1", nativeThreadId: sessionId }],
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

          const listed = yield* Effect.flatMap(ThreadArtifactsQuery.ThreadArtifactsQuery, (svc) =>
            svc.listThreadArtifacts({ threadId }),
          ).pipe(Effect.provide(testLayer));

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

          const content = yield* Effect.flatMap(ThreadArtifactsQuery.ThreadArtifactsQuery, (svc) =>
            svc.getThreadArtifactContent({ threadId, artifactId: "implementation_plan.md" }),
          ).pipe(Effect.provide(testLayer));
          expect(content.text).toContain("Step 1: build the feature.");
          expect(content.dataUrl).toBeNull();
          expect(content.truncated).toBe(false);

          const imageContent = yield* Effect.flatMap(
            ThreadArtifactsQuery.ThreadArtifactsQuery,
            (svc) => svc.getThreadArtifactContent({ threadId, artifactId: "diagrams/arch.png" }),
          ).pipe(Effect.provide(testLayer));
          expect(imageContent.text).toBeNull();
          expect(imageContent.dataUrl?.startsWith("data:image/png;base64,")).toBe(true);

          const traversalResult = yield* Effect.flatMap(
            ThreadArtifactsQuery.ThreadArtifactsQuery,
            (svc) => svc.getThreadArtifactContent({ threadId, artifactId: "../secret.md" }),
          ).pipe(Effect.result, Effect.provide(testLayer));
          expect(traversalResult._tag).toBe("Failure");
        }),
    );
  });
});
