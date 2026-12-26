import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { composerAttachmentUploadKey } from "../../lib/composerAttachmentUploadQueue";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import { summarizePendingMessageUpload } from "./pendingMessageUploadProgress";

const environmentId = EnvironmentId.make("env-1");

const video: DraftComposerAttachment = {
  id: "vid-1",
  type: "file",
  name: "clip.mp4",
  mimeType: "video/mp4",
  sizeBytes: 700_000_000,
  fileUri: "file:///documents/clip.mp4",
};

const photo: DraftComposerAttachment = {
  id: "img-1",
  type: "image",
  name: "photo.jpg",
  mimeType: "image/jpeg",
  sizeBytes: 300_000,
  previewUri: "file:///documents/photo.jpg",
  fileUri: "file:///documents/photo.jpg",
  uploadedAttachmentId: "pending-img-1",
  uploadEnvironmentId: environmentId,
};

describe("summarizePendingMessageUpload", () => {
  it("combines already-uploaded attachments with an active upload's progress", () => {
    const summary = summarizePendingMessageUpload({
      environmentId,
      attachments: [video, photo],
      states: {
        [composerAttachmentUploadKey(environmentId, video.id)]: {
          status: "uploading",
          progress: 0.5,
        },
      },
    });
    expect(summary).toEqual({
      status: "uploading",
      percent: 50,
      uploadedBytes: 350_300_000,
      totalBytes: 700_300_000,
    });
  });

  it("reports queued when attachments are waiting for a concurrency slot", () => {
    const summary = summarizePendingMessageUpload({
      environmentId,
      attachments: [video],
      states: {
        [composerAttachmentUploadKey(environmentId, video.id)]: { status: "queued" },
      },
    });
    expect(summary).toEqual({ status: "queued", totalBytes: 700_000_000 });
  });

  it("reports failed attachment ids when an upload fails", () => {
    const summary = summarizePendingMessageUpload({
      environmentId,
      attachments: [video, photo],
      states: {
        [composerAttachmentUploadKey(environmentId, video.id)]: {
          status: "failed",
          reason: "Network connection was lost.",
        },
      },
    });
    expect(summary).toEqual({
      status: "failed",
      reason: "Network connection was lost.",
      failedAttachmentIds: ["vid-1"],
    });
  });

  it("returns null once every attachment is uploaded or when there are none", () => {
    expect(
      summarizePendingMessageUpload({
        environmentId,
        attachments: [photo],
        states: {},
      }),
    ).toBeNull();
    expect(
      summarizePendingMessageUpload({
        environmentId,
        attachments: [],
        states: {},
      }),
    ).toBeNull();
  });
});
