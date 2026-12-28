import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { BoardError } from "./agentBoard.ts";
import { AssetCreateUrlResult, AttachmentCreateUploadUrlResult } from "./assets.ts";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";

describe("WebSocket RPC contracts", () => {
  it("only accepts asset and upload URLs on their own server routes", () => {
    const decodeAsset = Schema.decodeUnknownExit(AssetCreateUrlResult);
    const decodeUpload = Schema.decodeUnknownExit(AttachmentCreateUploadUrlResult);
    const expiresAt = 10_000;

    expect(
      Exit.isSuccess(
        decodeAsset({ relativeUrl: "/api/assets/token.sig/my%20file.png", expiresAt }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decodeUpload({
          relativeUrl: "/api/attachments/upload/token.sig",
          expiresAt,
          attachmentId: "attachment",
        }),
      ),
    ).toBe(true);

    for (const relativeUrl of [
      "data:text/plain,hello",
      "file:///tmp/document",
      "https://other.example/document",
      "//other.example/document",
      "/api/assets/token/../../../other",
    ]) {
      expect(Exit.isFailure(decodeAsset({ relativeUrl, expiresAt }))).toBe(true);
      expect(
        Exit.isFailure(decodeUpload({ relativeUrl, expiresAt, attachmentId: "attachment" })),
      ).toBe(true);
    }
  });

  it("rejects server-internal commands sent to dispatchCommand", () => {
    const dispatchCommand = WsRpcGroup.requests.get(ORCHESTRATION_V2_WS_METHODS.dispatchCommand);
    if (dispatchCommand === undefined) throw new Error("dispatchCommand is not registered");
    const decode = Schema.decodeUnknownExit(dispatchCommand.payloadSchema);

    expect(
      Exit.isFailure(
        decode({
          type: "checkpoint.rollback.fail",
          commandId: "forged-rollback-failure",
          threadId: "thread-1",
          requestId: "rollback-1",
          message: "Forged failure.",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decode({
          type: "checkpoint.rollback",
          commandId: "rollback-1",
          threadId: "thread-1",
          scopeId: "scope-1",
          checkpointId: "checkpoint-1",
        }),
      ),
    ).toBe(true);
  });

  it("lets the server pick a new worktree's folder", () => {
    const createWorktree = WsRpcGroup.requests.get(WS_METHODS.vcsCreateWorktree);
    if (createWorktree === undefined) throw new Error("vcs.createWorktree is not registered");
    const decode = Schema.decodeUnknownExit(createWorktree.payloadSchema);
    const request = { cwd: "/repo", refName: "main", newRefName: "feature/x" };

    expect(Exit.isSuccess(decode({ ...request, path: null }))).toBe(true);
    expect(Exit.isFailure(decode({ ...request, path: "/repo/.git/hooks" }))).toBe(true);
  });

  it("validates agentBoard.command payloads and declares BoardError and auth errors", () => {
    const rpc = WsRpcGroup.requests.get(WS_METHODS.agentBoardCommand);
    if (rpc === undefined) throw new Error("agentBoard.command is not registered");
    const decodePayload = Schema.decodeUnknownExit(rpc.payloadSchema);
    const decodeError = Schema.decodeUnknownExit(rpc.errorSchema);

    expect(Exit.isSuccess(decodePayload({ type: "list" }))).toBe(true);
    expect(
      Exit.isSuccess(
        decodePayload({
          type: "start",
          id: "board-1",
          config: {
            projectId: "proj-1",
            goal: "Ship authenticated Agent Board RPC",
            seats: [
              {
                id: "builder",
                role: "Implement the feature",
                modelSelection: { instanceId: "codex", model: "gpt-5.4" },
                writer: true,
                enabled: true,
              },
              {
                id: "reviewer",
                role: "Review changes",
                modelSelection: { instanceId: "claude", model: "claude-sonnet-4-6" },
                writer: false,
                enabled: true,
              },
            ],
            budgets: [],
            deadline: 0,
            maxTurns: 12,
            reservePercent: 15,
            autoAssign: true,
          },
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        decodePayload({
          type: "start",
          id: "board-bad",
          config: {
            projectId: "proj-1",
            goal: "Invalid single seat",
            seats: [
              {
                id: "@invalid",
                role: "Bad handle",
                modelSelection: { instanceId: "codex", model: "gpt-5.4" },
                writer: true,
                enabled: true,
              },
            ],
            budgets: [],
            deadline: 0,
            maxTurns: 1,
            reservePercent: 95,
            autoAssign: false,
          },
        }),
      ),
    ).toBe(true);
    expect(Exit.isSuccess(decodeError(new BoardError({ message: "Board not found." })))).toBe(true);
    expect(
      Exit.isSuccess(
        decodeError(
          new EnvironmentAuthorizationError({
            message: "Denied",
            requiredScope: "orchestration:operate",
          }),
        ),
      ),
    ).toBe(true);
  });
});
