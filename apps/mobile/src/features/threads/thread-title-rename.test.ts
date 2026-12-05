import { describe, expect, it } from "vite-plus/test";

import { resolveThreadTitleRename } from "./thread-title-rename";

describe("resolveThreadTitleRename", () => {
  it("rejects empty and whitespace-only titles", () => {
    expect(resolveThreadTitleRename({ title: "", originalTitle: "Original" })).toEqual({
      action: "reject-empty",
    });
    expect(resolveThreadTitleRename({ title: "   \t\n ", originalTitle: "Original" })).toEqual({
      action: "reject-empty",
    });
  });

  it("treats unchanged and whitespace-padded identical titles as a no-op", () => {
    expect(resolveThreadTitleRename({ title: "Original", originalTitle: "Original" })).toEqual({
      action: "noop",
    });
    expect(resolveThreadTitleRename({ title: "  Original  ", originalTitle: "Original" })).toEqual({
      action: "noop",
    });
  });

  it("returns the trimmed new title when changed", () => {
    expect(
      resolveThreadTitleRename({ title: "  Updated title  ", originalTitle: "Original" }),
    ).toEqual({
      action: "rename",
      title: "Updated title",
    });
  });
});
