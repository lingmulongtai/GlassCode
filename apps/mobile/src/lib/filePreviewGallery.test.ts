import { describe, expect, it, vi } from "vite-plus/test";
import { SOURCE_CONTROL_MEDIA_ASSET } from "@t3tools/contracts/assets";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import type { FilePreviewItem } from "../components/ui/FilePreviewModal.types";
import type { DraftComposerAttachment } from "./composerImages";
import { composerImageGallery } from "./composerImageGallery";
import { contextImageGallery } from "./contextImageGallery";
import { messageImageGallery } from "../features/threads/messageImageGallery";
import { filePreviewGallery, filePreviewKey } from "./filePreviewGallery";

vi.mock("./uuid", () => ({}));

describe("image preview groups", () => {
  it.each([true])(
    "keeps one entry per image through upload and delivery (file: %s)",
    (fileBacked) => {
      const environmentId = EnvironmentId.make("test");
      const context = { environmentId, threadId: ThreadId.make("thread"), workspaceRoot: null };
      const attachments: DraftComposerAttachment[] = ["a", "b"].map((id) => ({
        id,
        type: "image",
        name: `${id}.png`,
        mimeType: "image/png",
        sizeBytes: 3,
        previewUri: `data:image/png;base64,${id}`,
        ...(fileBacked ? { fileUri: `file:///documents/${id}.png` } : {}),
      }));
      const delivered = (id: string) =>
        messageImageGallery(
          {
            text: "",
            attachments: [
              {
                type: "image",
                id: `uploaded-${id}`,
                name: `${id}.png`,
                mimeType: "image/png",
                sizeBytes: 3,
              },
            ],
          },
          context,
        )[0]!;
      const local = composerImageGallery(attachments, environmentId);
      const uploading = composerImageGallery(
        [{ ...attachments[0]!, uploadedAttachmentId: "uploaded-a" }, attachments[1]!],
        environmentId,
      );
      const uploaded = composerImageGallery(
        attachments.map((attachment) => ({
          ...attachment,
          uploadedAttachmentId: `uploaded-${attachment.id}`,
        })),
        environmentId,
      );
      for (const [selected, gallery] of [
        [local[0]!, local],
        [delivered("a"), uploading],
        [uploading[1]!, uploading],
        [delivered("a"), uploaded],
        [delivered("a"), [...uploaded, delivered("a"), delivered("b")]],
        [delivered("a"), [delivered("a"), delivered("b")]],
      ] as const) {
        const result = filePreviewGallery(selected, gallery);
        expect(result).toHaveLength(2);
        expect(result.map(filePreviewKey)).toEqual([...new Set(gallery.map(filePreviewKey))]);
      }
      expect(composerImageGallery(attachments)).toEqual(local);
    },
  );

  it("gives every remote image page its own media actions", () => {
    const environmentId = EnvironmentId.make("test");
    const ids = ["a", "b"];
    const galleries = [
      messageImageGallery(
        {
          text: "",
          attachments: ids.map((id) => ({
            type: "image" as const,
            id: `uploaded-${id}`,
            name: `${id}.png`,
            mimeType: "image/png",
            sizeBytes: 3,
          })),
        },
        { environmentId, threadId: ThreadId.make("thread"), workspaceRoot: null },
      ),
      composerImageGallery(
        ids.map((id) => ({
          id,
          type: "image",
          name: `${id}.png`,
          mimeType: "image/png",
          sizeBytes: 3,
          previewUri: `data:image/png;base64,${id}`,
          uploadedAttachmentId: `uploaded-${id}`,
        })),
        environmentId,
      ),
      contextImageGallery(
        ids.map((id) => ({
          version: 1,
          kind: "image",
          contextId: ComposerContextId.make(`context-${id}`),
          label: `Screenshot ${id}`,
          attachmentId: `uploaded-${id}`,
          name: `${id}.png`,
          mimeType: "image/png",
          sizeBytes: 3,
        })),
        [],
        environmentId,
      ),
    ];

    for (const gallery of galleries) {
      expect(filePreviewGallery(gallery[0]!, gallery)[1]?.actionsSource).toEqual({
        name: "b.png",
        mimeType: "image/png",
        environmentId,
        resource: {
          _tag: "attachment",
          attachmentId: "uploaded-b",
          fileName: "b.png",
          mimeType: "image/png",
        },
      });
    }
  });

  it("matches by normalized URI or (environmentId + path) before inserting, and respects insertUnmatchedAt", () => {
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");
    const threadId = ThreadId.make("thread-1");

    const earlier: FilePreviewItem = {
      kind: "image",
      name: "earlier.png",
      uri: "https://cdn.example.com/earlier.png",
    };
    const hostedInGallery: FilePreviewItem = {
      kind: "image",
      name: "diagram.png",
      environmentId: envA,
      resource: {
        _tag: SOURCE_CONTROL_MEDIA_ASSET,
        cwd: "/repo",
        url: "https://cdn.example.com/diagram.png",
      },
    };
    const workspaceInGallery: FilePreviewItem = {
      kind: "image",
      name: "shot.png",
      environmentId: envA,
      resource: {
        _tag: "media-file",
        threadId,
        path: "/repo/shots/shot.png",
      },
    };

    // Secondary match by normalized URI (host casing + trailing slash + empty hash).
    const tappedDirectUri: FilePreviewItem = {
      kind: "image",
      name: "diagram.png",
      uri: "https://CDN.EXAMPLE.COM/diagram.png/#",
    };
    const uriMatched = filePreviewGallery(
      tappedDirectUri,
      [earlier, hostedInGallery, workspaceInGallery],
      { insertUnmatchedAt: "end" },
    );
    expect(uriMatched).toHaveLength(3);
    expect(uriMatched[1]).toBe(tappedDirectUri);

    // Secondary match by (environmentId + normalized path) across workspace-file vs media-file.
    const tappedWorkspaceFile: FilePreviewItem = {
      kind: "image",
      name: "shot.png",
      environmentId: envA,
      resource: {
        _tag: "workspace-file",
        threadId,
        path: "/repo/./shots\\shot.png",
      },
    };
    const pathMatched = filePreviewGallery(
      tappedWorkspaceFile,
      [earlier, hostedInGallery, workspaceInGallery],
      { insertUnmatchedAt: "end" },
    );
    expect(pathMatched).toHaveLength(3);
    expect(pathMatched[2]).toBe(tappedWorkspaceFile);

    // Different environmentId with the same path must NOT collide; insertUnmatchedAt controls placement.
    const otherEnvFile: FilePreviewItem = {
      kind: "image",
      name: "shot.png",
      environmentId: envB,
      resource: {
        _tag: "workspace-file",
        threadId,
        path: "/repo/shots/shot.png",
      },
    };
    const insertedAtEnd = filePreviewGallery(otherEnvFile, [earlier, workspaceInGallery], {
      insertUnmatchedAt: "end",
    });
    expect(insertedAtEnd).toEqual([earlier, workspaceInGallery, otherEnvFile]);

    const insertedAtStartDefault = filePreviewGallery(otherEnvFile, [earlier, workspaceInGallery]);
    expect(insertedAtStartDefault).toEqual([otherEnvFile, earlier, workspaceInGallery]);
  });
});
