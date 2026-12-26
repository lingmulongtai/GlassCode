import { describe, expect, it } from "vite-plus/test";

import {
  PHONE_TOOL_DEFINITIONS,
  PHONE_TOOL_NAMES,
  buildMobileHostSystemPrompt,
  classifyPhoneToolApproval,
  executePhoneTool,
} from "./phoneTools";
import type { PhoneAutomationBackend } from "./types";

function createFakeAutomationBackend(
  overrides: Partial<PhoneAutomationBackend> = {},
): PhoneAutomationBackend {
  return {
    isPhoneAccessibilityEnabled: async () => true,
    getPhoneDeviceState: async () => ({
      ok: true,
      platform: "android",
      model: "Pixel 9",
      batteryLevel: 84,
      accessibilityEnabled: true,
    }),
    getPhoneScreenTree: async () => ({
      ok: true,
      packageName: "com.example.app",
      nodeCount: 2,
      root: { nodeId: "n0", text: "Home" },
    }),
    takePhoneScreenshot: async () => ({
      ok: true,
      base64: "ZmFrZS1qcGVn",
      mimeType: "image/jpeg",
      width: 720,
      height: 1560,
    }),
    performPhoneTap: async () => ({ ok: true, detail: "tapped" }),
    performPhoneLongPress: async () => ({ ok: true, detail: "long-pressed" }),
    performPhoneSwipe: async () => ({ ok: true, detail: "swiped" }),
    performPhoneClickNode: async () => ({ ok: true, detail: "clicked" }),
    performPhoneSetText: async () => ({ ok: true, detail: "typed" }),
    performPhoneGlobalAction: async () => ({ ok: true, detail: "navigated" }),
    listPhoneApps: async () => [{ packageName: "com.android.chrome", label: "Chrome" }],
    launchPhoneApp: async () => ({ ok: true, detail: "launched" }),
    openPhoneUrl: async () => ({ ok: true, detail: "opened" }),
    ...overrides,
  };
}

describe("phoneTools", () => {
  it("exports all 12 phone tool schemas", () => {
    expect(PHONE_TOOL_DEFINITIONS.map((t) => t.name)).toEqual([...PHONE_TOOL_NAMES]);
    expect(PHONE_TOOL_DEFINITIONS).toHaveLength(12);
  });

  it("never requires approval for read-only tools regardless of mode", () => {
    for (const toolName of [
      "phone_get_device_state",
      "phone_get_screen_tree",
      "phone_take_screenshot",
      "phone_list_apps",
    ]) {
      const result = classifyPhoneToolApproval({
        toolName,
        args: {},
        approvalMode: "always",
        threadRuntimeMode: "approval-required",
      });
      expect(result.requiresApproval).toBe(false);
    }
  });

  it("enforces smart approval on sensitive EN/JP actions while auto-allowing benign actions", () => {
    expect(
      classifyPhoneToolApproval({
        toolName: "phone_tap",
        args: { x: 100, y: 200, reason: "Open settings menu" },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(false);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_click_node",
        args: { resourceId: "com.chat:id/btn_sendMessage" },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_click_node",
        args: { text: "注文を確定して決済" },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_open_url",
        args: { url: "tel:+819012345678" },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);
  });

  it("always requires approval when approvalMode is always or threadRuntimeMode is approval-required", () => {
    expect(
      classifyPhoneToolApproval({
        toolName: "phone_tap",
        args: { x: 10, y: 20 },
        approvalMode: "always",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_tap",
        args: { x: 10, y: 20 },
        approvalMode: "auto",
        threadRuntimeMode: "approval-required",
      }).requiresApproval,
    ).toBe(true);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_tap",
        args: { x: 10, y: 20, reason: "Delete everything" },
        approvalMode: "auto",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(false);
  });

  it("captures screenshot assets and handles backend errors without throwing", async () => {
    const backend = createFakeAutomationBackend();
    const savedShots: Array<{ base64: string; mimeType: string }> = [];

    const shotResult = await executePhoneTool(
      backend,
      "phone_take_screenshot",
      { maxWidth: 640, quality: 75 },
      (shot) => {
        savedShots.push({ base64: shot.base64, mimeType: shot.mimeType });
        return { assetId: "shot_1", relativeUrl: "/api/assets/shot_1/screenshot.jpg" };
      },
    );

    expect(shotResult.ok).toBe(true);
    expect(shotResult.assetId).toBe("shot_1");
    expect(shotResult.relativeUrl).toBe("/api/assets/shot_1/screenshot.jpg");
    expect(shotResult.imageBase64).toBe("ZmFrZS1qcGVn");
    expect(savedShots).toEqual([{ base64: "ZmFrZS1qcGVn", mimeType: "image/jpeg" }]);

    const throwingBackend = createFakeAutomationBackend({
      performPhoneTap: async () => {
        throw new Error("Accessibility service crashed");
      },
    });
    const errorResult = await executePhoneTool(throwingBackend, "phone_tap", { x: 50, y: 80 });
    expect(errorResult.ok).toBe(false);
    expect(errorResult.output.error).toBe("Accessibility service crashed");

    const invalidGlobal = await executePhoneTool(backend, "phone_global_action", {
      action: "invalid",
    });
    expect(invalidGlobal.ok).toBe(false);
  });

  it("builds platform-aware system prompts without em-dashes", () => {
    const androidPrompt = buildMobileHostSystemPrompt({
      deviceName: "Pixel 9",
      platform: "android",
      phoneAutomationEnabled: true,
      accessibilityEnabled: true,
    });
    expect(androidPrompt).toContain("Pixel 9");
    expect(androidPrompt).toContain("phone_get_screen_tree");
    expect(androidPrompt).not.toContain("\u2014");

    const iosPrompt = buildMobileHostSystemPrompt({
      deviceName: "Ryuta iPhone",
      platform: "ios",
      phoneAutomationEnabled: false,
      accessibilityEnabled: false,
    });
    expect(iosPrompt).toContain("iOS");
    expect(iosPrompt).toContain("not enabled");
    expect(iosPrompt).not.toContain("\u2014");
  });
});
