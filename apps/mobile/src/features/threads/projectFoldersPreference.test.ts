import { describe, expect, it } from "vite-plus/test";

import {
  projectFoldersPreferencePatch,
  resolveProjectFoldersEnabled,
} from "./projectFoldersPreference";

describe("project folder preference unification", () => {
  it("defaults to enabled when neither preference is set", () => {
    expect(resolveProjectFoldersEnabled(undefined)).toBe(true);
    expect(resolveProjectFoldersEnabled({})).toBe(true);
  });

  it("honors threadListGroupByProject even if boringSidebarEnabled was previously true", () => {
    expect(
      resolveProjectFoldersEnabled({
        threadListGroupByProject: false,
        boringSidebarEnabled: true,
      }),
    ).toBe(false);
    expect(
      resolveProjectFoldersEnabled({
        threadListGroupByProject: true,
        boringSidebarEnabled: false,
      }),
    ).toBe(true);
  });

  it("falls back to boringSidebarEnabled when threadListGroupByProject is unset", () => {
    expect(resolveProjectFoldersEnabled({ boringSidebarEnabled: false })).toBe(false);
    expect(resolveProjectFoldersEnabled({ boringSidebarEnabled: true })).toBe(true);
  });

  it("updates both preference keys in lockstep", () => {
    expect(projectFoldersPreferencePatch(false)).toEqual({
      threadListGroupByProject: false,
      boringSidebarEnabled: false,
    });
    expect(projectFoldersPreferencePatch(true)).toEqual({
      threadListGroupByProject: true,
      boringSidebarEnabled: true,
    });
  });
});
