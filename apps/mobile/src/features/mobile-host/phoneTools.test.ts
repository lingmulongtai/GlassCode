import { toolOutputImages } from "@t3tools/shared/toolOutput";
import { describe, expect, it } from "vite-plus/test";

import {
  BLOCKED_PHONE_URL_SCHEMES,
  MEMORY_TOOL_DEFINITIONS,
  MEMORY_TOOL_NAMES,
  PHONE_TOOL_DEFINITIONS,
  PHONE_TOOL_NAMES,
  buildMobileHostSystemPrompt,
  classifyPhoneToolApproval,
  executePhoneTool,
  summarizePhoneToolCall,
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

    // Benign http/https URLs auto-allow, sensitive http/https URLs and all custom schemes require approval.
    expect(
      classifyPhoneToolApproval({
        toolName: "phone_open_url",
        args: { url: "https://example.com/docs" },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(false);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_open_url",
        args: { url: "https://shop.example.com/checkout" },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);

    for (const customUrl of [
      "mailto:hello@example.com",
      "geo:35.6812,139.7671",
      "myapp://profile",
      "intent:#Intent;package=com.android.settings;end",
    ]) {
      expect(
        classifyPhoneToolApproval({
          toolName: "phone_open_url",
          args: { url: customUrl },
          approvalMode: "smart",
          threadRuntimeMode: "full-access",
        }).requiresApproval,
      ).toBe(true);
    }

    // Raw coordinate tap/long-press without an explicit benign reason requires approval in smart mode.
    expect(
      classifyPhoneToolApproval({
        toolName: "phone_tap",
        args: { x: 100, y: 200 },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_tap",
        args: { x: 100, y: 200, reason: "   " },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_long_press",
        args: { x: 100, y: 200 },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_long_press",
        args: { x: 100, y: 200, reason: "Show copy menu" },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(false);

    expect(
      classifyPhoneToolApproval({
        toolName: "phone_long_press",
        args: { x: 100, y: 200, reason: "Delete selected message" },
        approvalMode: "smart",
        threadRuntimeMode: "full-access",
      }).requiresApproval,
    ).toBe(true);
  });

  it("blocks dangerous URL schemes outright in executePhoneTool without calling backend", async () => {
    const openedUrls: Array<string> = [];
    const backend = createFakeAutomationBackend({
      openPhoneUrl: async (url) => {
        openedUrls.push(url);
        return { ok: true, detail: "opened" };
      },
    });

    const blockedSamples = [
      "intent:#Intent;action=android.intent.action.VIEW;end",
      "file:///etc/hosts",
      "content://contacts/people/1",
      "package:com.android.settings",
      "javascript:alert(1)",
      "  JavaScript:alert(2)",
      "data:text/html,<script>alert(1)</script>",
    ];
    expect(BLOCKED_PHONE_URL_SCHEMES.size).toBe(6);

    for (const url of blockedSamples) {
      const res = await executePhoneTool(backend, "phone_open_url", { url });
      expect(res.ok).toBe(false);
      expect(String(res.output.error ?? "")).toContain("Blocked URL scheme");
    }
    expect(openedUrls).toEqual([]);

    const allowed = await executePhoneTool(backend, "phone_open_url", {
      url: "https://example.com",
    });
    expect(allowed.ok).toBe(true);
    expect(openedUrls).toEqual(["https://example.com"]);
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
    expect(toolOutputImages(shotResult.output)).toEqual([{ mimeType: "image/jpeg" }]);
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
    expect(androidPrompt).toContain("phone_click_node");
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

  it("exports unified shared memory tool schemas that never require approval and injects custom instructions + memory into prompts", () => {
    expect(MEMORY_TOOL_DEFINITIONS.map((t) => t.name)).toEqual([...MEMORY_TOOL_NAMES]);
    expect(MEMORY_TOOL_DEFINITIONS).toHaveLength(2);

    for (const toolName of MEMORY_TOOL_NAMES) {
      const classification = classifyPhoneToolApproval({
        toolName,
        args: { content: "Delete old note", match: "delete" },
        approvalMode: "always",
        threadRuntimeMode: "approval-required",
      });
      expect(classification.requiresApproval).toBe(false);
    }

    expect(summarizePhoneToolCall("memory_save", { content: "Prefers dark mode" })).toContain(
      "Prefers dark mode",
    );
    expect(summarizePhoneToolCall("memory_delete", { id: "mem_123" })).toContain("mem_123");

    const prompt = buildMobileHostSystemPrompt({
      deviceName: "Pixel 9",
      platform: "android",
      phoneAutomationEnabled: false,
      accessibilityEnabled: false,
      customInstructions: "Always answer in concise Japanese.",
      sharedMemory: [
        {
          id: "mem_abc",
          content: "Lives in Kyoto",
          createdAtMs: 1000,
          updatedAtMs: 1000,
        },
      ],
    });
    expect(prompt).toContain("User custom instructions:");
    expect(prompt).toContain("Always answer in concise Japanese.");
    expect(prompt).toContain("memory_save");
    expect(prompt).toContain("[mem_abc] Lives in Kyoto");
    expect(prompt).not.toContain("\u2014");
  });
});
