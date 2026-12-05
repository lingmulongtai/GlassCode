import { afterEach, describe, expect, it } from "vite-plus/test";
import { appAtomRegistry } from "./atom-registry";
import {
  addPreparingComposerAttachments,
  cancelPreparingComposerAttachment,
  clearPreparingComposerAttachments,
  hasPreparingComposerAttachments,
  isPreparingComposerAttachmentCancelled,
  preparingComposerAttachmentsAtom,
  removePreparingComposerAttachment,
  resetPreparingComposerAttachmentsForTest,
} from "./composer-preparing-attachments";

describe("composer preparing attachments", () => {
  afterEach(() => {
    resetPreparingComposerAttachmentsForTest();
  });

  it("tracks preparing items per draft and clears them on settle or cancel", () => {
    addPreparingComposerAttachments("draft-a", [
      { id: "prep-1", kind: "image", name: "a.jpg", previewUri: "file:///a.jpg" },
      { id: "prep-2", kind: "file", name: "report.pdf" },
    ]);
    addPreparingComposerAttachments("draft-b", [{ id: "prep-3", kind: "video", name: "clip.mp4" }]);

    expect(hasPreparingComposerAttachments("draft-a")).toBe(true);
    expect(hasPreparingComposerAttachments("draft-b")).toBe(true);
    expect(appAtomRegistry.get(preparingComposerAttachmentsAtom)["draft-a"]).toHaveLength(2);

    cancelPreparingComposerAttachment("draft-a", "prep-1");
    expect(isPreparingComposerAttachmentCancelled("prep-1")).toBe(true);
    expect(
      appAtomRegistry.get(preparingComposerAttachmentsAtom)["draft-a"]?.map((item) => item.id),
    ).toEqual(["prep-2"]);

    removePreparingComposerAttachment("draft-a", "prep-1");
    expect(isPreparingComposerAttachmentCancelled("prep-1")).toBe(false);

    removePreparingComposerAttachment("draft-a", "prep-2");
    expect(hasPreparingComposerAttachments("draft-a")).toBe(false);
    expect(appAtomRegistry.get(preparingComposerAttachmentsAtom)["draft-a"]).toBeUndefined();
    expect(hasPreparingComposerAttachments("draft-b")).toBe(true);

    clearPreparingComposerAttachments("draft-b");
    expect(hasPreparingComposerAttachments("draft-b")).toBe(false);
    expect(isPreparingComposerAttachmentCancelled("prep-3")).toBe(true);
  });
});
