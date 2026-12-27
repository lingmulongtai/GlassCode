/* oxlint-disable t3code/no-untranslated-copy -- LLM tool JSON schemas, agent prompts, and server-side tool results stay English per docs/internals/14_i18n.md. */
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

import type { MobileLlmToolDefinition } from "./llmStreamClient";
import type {
  MobileHostApprovalMode,
  MobileHostMemoryEntry,
  MobileHostPlatform,
  PhoneAutomationBackend,
  PhoneGlobalActionName,
} from "./types";

export const MEMORY_TOOL_NAMES = ["memory_save", "memory_delete"] as const;

export type MemoryToolName = (typeof MEMORY_TOOL_NAMES)[number];

export const MEMORY_TOOL_NAME_SET: ReadonlySet<string> = new Set(MEMORY_TOOL_NAMES);

export const MEMORY_TOOL_DEFINITIONS: ReadonlyArray<MobileLlmToolDefinition> = [
  {
    name: "memory_save",
    description:
      "Save a durable fact, user preference, or personal context into on-device shared memory so it persists locally across all chats and AI models on this device.",
    parameters: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description: "Concise fact or preference to remember across conversations and providers.",
        },
      },
      required: ["content"],
      additionalProperties: false,
    },
  },
  {
    name: "memory_delete",
    description:
      "Delete an outdated or unwanted entry from on-device shared memory by its memory id or a case-insensitive text match.",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Exact memory entry ID shown in the saved memory list.",
        },
        match: {
          type: "string",
          description:
            "Case-insensitive substring matching one or more saved memory entries to remove.",
        },
      },
      additionalProperties: false,
    },
  },
];

export const PHONE_TOOL_NAMES = [
  "phone_get_device_state",
  "phone_get_screen_tree",
  "phone_take_screenshot",
  "phone_tap",
  "phone_long_press",
  "phone_swipe",
  "phone_click_node",
  "phone_type_text",
  "phone_global_action",
  "phone_list_apps",
  "phone_launch_app",
  "phone_open_url",
] as const;

export type PhoneToolName = (typeof PHONE_TOOL_NAMES)[number];

export const READ_ONLY_PHONE_TOOLS: ReadonlySet<string> = new Set([
  "phone_get_device_state",
  "phone_get_screen_tree",
  "phone_take_screenshot",
  "phone_list_apps",
]);

export const PHONE_TOOL_DEFINITIONS: ReadonlyArray<MobileLlmToolDefinition> = [
  {
    name: "phone_get_device_state",
    description:
      "Read current device state including model, OS version, battery, screen size, foreground app package, and accessibility service availability.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "phone_get_screen_tree",
    description:
      "Inspect the current Android accessibility UI hierarchy with node IDs, labels, resource IDs, editable/clickable flags, and bounding rectangles.",
    parameters: {
      type: "object",
      properties: {
        maxNodes: {
          type: "integer",
          description: "Maximum number of nodes to include (default 120).",
        },
        maxDepth: {
          type: "integer",
          description: "Maximum tree traversal depth (default 12).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "phone_take_screenshot",
    description:
      "Capture a compressed JPEG screenshot of the current phone screen for visual inspection.",
    parameters: {
      type: "object",
      properties: {
        maxWidth: {
          type: "integer",
          description: "Maximum pixel width of the screenshot (default 720).",
        },
        quality: {
          type: "integer",
          description: "JPEG quality 1-100 (default 70).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "phone_tap",
    description: "Tap a specific (x, y) pixel coordinate on the phone screen.",
    parameters: {
      type: "object",
      properties: {
        x: { type: "number", description: "Horizontal pixel coordinate." },
        y: { type: "number", description: "Vertical pixel coordinate." },
        reason: {
          type: "string",
          description: "Short human-readable explanation of what is being tapped.",
        },
      },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
  {
    name: "phone_long_press",
    description: "Long press a specific (x, y) pixel coordinate on the phone screen.",
    parameters: {
      type: "object",
      properties: {
        x: { type: "number", description: "Horizontal pixel coordinate." },
        y: { type: "number", description: "Vertical pixel coordinate." },
        durationMs: {
          type: "integer",
          description: "Press hold duration in milliseconds (default 600).",
        },
        reason: {
          type: "string",
          description: "Short human-readable explanation of what is being long-pressed.",
        },
      },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
  {
    name: "phone_swipe",
    description: "Perform a swipe gesture from (x1, y1) to (x2, y2).",
    parameters: {
      type: "object",
      properties: {
        x1: { type: "number", description: "Start horizontal pixel coordinate." },
        y1: { type: "number", description: "Start vertical pixel coordinate." },
        x2: { type: "number", description: "End horizontal pixel coordinate." },
        y2: { type: "number", description: "End vertical pixel coordinate." },
        durationMs: {
          type: "integer",
          description: "Gesture duration in milliseconds (default 300).",
        },
        reason: {
          type: "string",
          description: "Short human-readable explanation of the swipe.",
        },
      },
      required: ["x1", "y1", "x2", "y2"],
      additionalProperties: false,
    },
  },
  {
    name: "phone_click_node",
    description: "Click a UI element by accessibility nodeId, visible text, or Android resourceId.",
    parameters: {
      type: "object",
      properties: {
        nodeId: { type: "string", description: "Node ID returned by phone_get_screen_tree." },
        text: { type: "string", description: "Visible text or content description of the node." },
        resourceId: { type: "string", description: "Android view resource ID." },
        reason: {
          type: "string",
          description: "Short human-readable explanation of why this node is clicked.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "phone_type_text",
    description: "Set or type text into a focused or specified editable field.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text content to enter." },
        nodeId: {
          type: "string",
          description: "Optional nodeId from phone_get_screen_tree to target directly.",
        },
        clearFirst: {
          type: "boolean",
          description: "Clear existing text before setting new text.",
        },
        reason: {
          type: "string",
          description: "Short human-readable explanation of what is being typed.",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "phone_global_action",
    description: "Perform a system navigation action on the phone.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["back", "home", "recents", "notifications", "quickSettings"],
          description: "Global Android navigation action.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "phone_list_apps",
    description: "List launchable apps installed on the device.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional case-insensitive filter matched against app name or package.",
        },
        includeSystem: {
          type: "boolean",
          description: "Include non-user system apps (default false).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "phone_launch_app",
    description: "Launch an installed app by package name or display name.",
    parameters: {
      type: "object",
      properties: {
        app: {
          type: "string",
          description: "Package name (e.g. com.android.chrome) or display name.",
        },
      },
      required: ["app"],
      additionalProperties: false,
    },
  },
  {
    name: "phone_open_url",
    description: "Open a URL or deep link on the device.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "URL to open (for example https://example.com).",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
];

export interface PhoneToolApprovalClassification {
  readonly requiresApproval: boolean;
  readonly summary: string;
  readonly riskReason?: string | undefined;
}

const SENSITIVE_EN_KEYWORDS = [
  "send",
  "submit",
  "post",
  "buy",
  "pay",
  "purchase",
  "checkout",
  "order",
  "confirm",
  "delete",
  "remove",
  "uninstall",
  "transfer",
  "reset",
  "call",
  "dial",
] as const;

const SENSITIVE_JP_PATTERN =
  /(送信|投稿|購入|決済|支払|注文|削除|消去|アンインストール|送金|発信|初期化)/;

function splitIdentifierWords(value: string): string {
  // Split camelCase and underscore/hyphen separators so resource IDs like `btn_sendMessage` match cleanly.
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
}

const SENSITIVE_EN_PATTERN = new RegExp(`\\b(${SENSITIVE_EN_KEYWORDS.join("|")})\\b`, "i");

export const BLOCKED_PHONE_URL_SCHEMES: ReadonlySet<string> = new Set([
  "intent:",
  "file:",
  "content:",
  "package:",
  "javascript:",
  "data:",
]);

function extractUrlScheme(rawUrl: string): string | null {
  // Strip leading whitespace and ASCII control chars so obfuscated schemes cannot bypass checks.
  const cleaned = rawUrl.replace(/^[\u0000-\u0020]+/, "");
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(cleaned);
  return match ? `${match[1]!.toLowerCase()}:` : null;
}

function findSensitiveKeyword(args: Record<string, unknown>): string | null {
  const candidates: Array<string> = [];
  for (const key of ["text", "reason", "url", "app", "resourceId", "nodeId"]) {
    const val = args[key];
    if (typeof val === "string" && val.trim().length > 0) {
      candidates.push(val);
    }
  }
  const url = typeof args.url === "string" ? args.url.trim().toLowerCase() : "";
  if (url.startsWith("tel:") || url.startsWith("sms:")) {
    return url.startsWith("tel:") ? "dial" : "send";
  }

  for (const candidate of candidates) {
    const jpMatch = SENSITIVE_JP_PATTERN.exec(candidate);
    if (jpMatch) return jpMatch[1]!;
    const enMatch = SENSITIVE_EN_PATTERN.exec(splitIdentifierWords(candidate));
    if (enMatch) return enMatch[1]!.toLowerCase();
  }
  return null;
}

function readStringArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function readNumberArg(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function readBooleanArg(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key];
  return typeof value === "boolean" ? value : undefined;
}

export function summarizePhoneToolCall(toolName: string, args: Record<string, unknown>): string {
  const reason = readStringArg(args, "reason");
  switch (toolName) {
    case "phone_get_device_state":
      return "Read phone device state";
    case "phone_get_screen_tree":
      return "Inspect phone screen tree";
    case "phone_take_screenshot":
      return "Take phone screenshot";
    case "phone_tap": {
      const x = readNumberArg(args, "x");
      const y = readNumberArg(args, "y");
      return reason
        ? `Tap (${x ?? "?"}, ${y ?? "?"}): ${reason}`
        : `Tap screen at (${x ?? "?"}, ${y ?? "?"})`;
    }
    case "phone_long_press": {
      const x = readNumberArg(args, "x");
      const y = readNumberArg(args, "y");
      return reason
        ? `Long press (${x ?? "?"}, ${y ?? "?"}): ${reason}`
        : `Long press screen at (${x ?? "?"}, ${y ?? "?"})`;
    }
    case "phone_swipe": {
      const x1 = readNumberArg(args, "x1");
      const y1 = readNumberArg(args, "y1");
      const x2 = readNumberArg(args, "x2");
      const y2 = readNumberArg(args, "y2");
      return reason
        ? `Swipe (${x1 ?? "?"}, ${y1 ?? "?"}) to (${x2 ?? "?"}, ${y2 ?? "?"}): ${reason}`
        : `Swipe from (${x1 ?? "?"}, ${y1 ?? "?"}) to (${x2 ?? "?"}, ${y2 ?? "?"})`;
    }
    case "phone_click_node": {
      const target =
        readStringArg(args, "text") ??
        readStringArg(args, "resourceId") ??
        readStringArg(args, "nodeId") ??
        "element";
      return reason ? `Click "${target}": ${reason}` : `Click "${target}"`;
    }
    case "phone_type_text": {
      const text = readStringArg(args, "text") ?? "";
      const preview = text.length > 48 ? `${text.slice(0, 45)}...` : text;
      return reason ? `Type "${preview}": ${reason}` : `Type "${preview}"`;
    }
    case "phone_global_action": {
      const action = readStringArg(args, "action") ?? "unknown";
      return `System action: ${action}`;
    }
    case "phone_list_apps": {
      const query = readStringArg(args, "query");
      return query ? `List apps matching "${query}"` : "List installed apps";
    }
    case "phone_launch_app": {
      const app = readStringArg(args, "app") ?? "app";
      return `Launch app "${app}"`;
    }
    case "phone_open_url": {
      const url = readStringArg(args, "url") ?? "";
      return `Open URL ${url}`;
    }
    case "memory_save": {
      const content = readStringArg(args, "content") ?? "";
      const preview = content.length > 48 ? `${content.slice(0, 45)}...` : content;
      return preview ? `Save memory: "${preview}"` : "Save to shared memory";
    }
    case "memory_delete": {
      const target = readStringArg(args, "id") ?? readStringArg(args, "match");
      return target ? `Delete memory: "${target}"` : "Delete from shared memory";
    }
    default:
      return `Run ${toolName}`;
  }
}

export function classifyPhoneToolApproval(input: {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly approvalMode: MobileHostApprovalMode;
  readonly threadRuntimeMode: RuntimeMode;
}): PhoneToolApprovalClassification {
  const summary = summarizePhoneToolCall(input.toolName, input.args);

  if (READ_ONLY_PHONE_TOOLS.has(input.toolName) || MEMORY_TOOL_NAME_SET.has(input.toolName)) {
    return { requiresApproval: false, summary };
  }

  if (input.approvalMode === "always" || input.threadRuntimeMode === "approval-required") {
    return {
      requiresApproval: true,
      summary,
      riskReason:
        input.threadRuntimeMode === "approval-required"
          ? "Thread runtime mode requires approval for device actions."
          : "Phone host approval mode is set to always ask before mutating actions.",
    };
  }

  if (input.approvalMode === "smart") {
    if (input.toolName === "phone_open_url") {
      const url = readStringArg(input.args, "url") ?? "";
      const scheme = extractUrlScheme(url);
      if (scheme === null) {
        return {
          requiresApproval: true,
          summary,
          riskReason: "URL does not include a recognized scheme.",
        };
      }
      if (BLOCKED_PHONE_URL_SCHEMES.has(scheme)) {
        return {
          requiresApproval: true,
          summary,
          riskReason: `Blocked URL scheme "${scheme}" is not permitted.`,
        };
      }
      if (scheme !== "http:" && scheme !== "https:") {
        return {
          requiresApproval: true,
          summary,
          riskReason: `Custom URL scheme "${scheme}" requires confirmation.`,
        };
      }
    }

    if (input.toolName === "phone_tap" || input.toolName === "phone_long_press") {
      const reason = readStringArg(input.args, "reason");
      if (!reason) {
        return {
          requiresApproval: true,
          summary,
          riskReason:
            "Raw screen coordinate action without an explicit reason requires confirmation.",
        };
      }
    }

    const matched = findSensitiveKeyword(input.args);
    if (matched !== null) {
      return {
        requiresApproval: true,
        summary,
        riskReason: `Potentially sensitive device action detected ("${matched}").`,
      };
    }
  }

  return { requiresApproval: false, summary };
}

export interface SaveScreenshotAssetInput {
  readonly base64: string;
  readonly mimeType: string;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

export interface SavedScreenshotAssetRef {
  readonly assetId: string;
  readonly relativeUrl: string;
}

export interface PhoneToolExecutionResult {
  readonly ok: boolean;
  readonly summary: string;
  readonly output: Record<string, unknown>;
  readonly textForLlm: string;
  readonly imageBase64?: string | undefined;
  readonly mimeType?: string | undefined;
  readonly assetId?: string | undefined;
  readonly relativeUrl?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

const VALID_GLOBAL_ACTIONS: ReadonlySet<PhoneGlobalActionName> = new Set([
  "back",
  "home",
  "recents",
  "notifications",
  "quickSettings",
]);

export async function executePhoneTool(
  backend: PhoneAutomationBackend | undefined,
  toolName: string,
  args: Record<string, unknown>,
  saveScreenshotAsset?: (input: SaveScreenshotAssetInput) => SavedScreenshotAssetRef,
): Promise<PhoneToolExecutionResult> {
  const summary = summarizePhoneToolCall(toolName, args);

  if (!backend) {
    const output = {
      ok: false,
      error: "Phone automation backend is not available on this device.",
    };
    return {
      ok: false,
      summary,
      output,
      textForLlm: JSON.stringify(output),
    };
  }

  try {
    switch (toolName) {
      case "phone_get_device_state": {
        const state = await backend.getPhoneDeviceState();
        const output: Record<string, unknown> = { ...state };
        return { ok: state.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_get_screen_tree": {
        const maxNodes = readNumberArg(args, "maxNodes");
        const maxDepth = readNumberArg(args, "maxDepth");
        const tree = await backend.getPhoneScreenTree({
          ...(maxNodes !== undefined ? { maxNodes: Math.max(1, Math.floor(maxNodes)) } : {}),
          ...(maxDepth !== undefined ? { maxDepth: Math.max(1, Math.floor(maxDepth)) } : {}),
        });
        const output: Record<string, unknown> = { ...tree };
        return { ok: tree.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_take_screenshot": {
        const maxWidth = readNumberArg(args, "maxWidth");
        const quality = readNumberArg(args, "quality");
        const shot = await backend.takePhoneScreenshot({
          ...(maxWidth !== undefined ? { maxWidth: Math.max(120, Math.floor(maxWidth)) } : {}),
          ...(quality !== undefined
            ? { quality: Math.min(100, Math.max(10, Math.floor(quality))) }
            : {}),
        });
        if (!shot.ok || !shot.base64) {
          const output = {
            ok: false,
            error: shot.error ?? "Failed to capture screenshot.",
          };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const mimeType = shot.mimeType ?? "image/jpeg";
        const saved = saveScreenshotAsset?.({
          base64: shot.base64,
          mimeType,
          width: shot.width,
          height: shot.height,
        });
        const output: Record<string, unknown> = {
          ok: true,
          mimeType,
          content: [{ type: "image", mimeType }],
          ...(shot.width !== undefined ? { width: shot.width } : {}),
          ...(shot.height !== undefined ? { height: shot.height } : {}),
          ...(saved !== undefined
            ? { assetId: saved.assetId, relativeUrl: saved.relativeUrl }
            : {}),
        };
        return {
          ok: true,
          summary,
          output,
          textForLlm: JSON.stringify(output),
          imageBase64: shot.base64,
          mimeType,
          ...(saved !== undefined
            ? { assetId: saved.assetId, relativeUrl: saved.relativeUrl }
            : {}),
          ...(shot.width !== undefined ? { width: shot.width } : {}),
          ...(shot.height !== undefined ? { height: shot.height } : {}),
        };
      }

      case "phone_tap": {
        const x = readNumberArg(args, "x");
        const y = readNumberArg(args, "y");
        if (x === undefined || y === undefined) {
          const output = { ok: false, error: "phone_tap requires numeric x and y coordinates." };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const res = await backend.performPhoneTap(x, y);
        const output: Record<string, unknown> = { ...res, x, y };
        return { ok: res.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_long_press": {
        const x = readNumberArg(args, "x");
        const y = readNumberArg(args, "y");
        if (x === undefined || y === undefined) {
          const output = {
            ok: false,
            error: "phone_long_press requires numeric x and y coordinates.",
          };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const durationMs = readNumberArg(args, "durationMs");
        const res = await backend.performPhoneLongPress(x, y, durationMs);
        const output: Record<string, unknown> = {
          ...res,
          x,
          y,
          ...(durationMs !== undefined ? { durationMs } : {}),
        };
        return { ok: res.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_swipe": {
        const x1 = readNumberArg(args, "x1");
        const y1 = readNumberArg(args, "y1");
        const x2 = readNumberArg(args, "x2");
        const y2 = readNumberArg(args, "y2");
        if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) {
          const output = {
            ok: false,
            error: "phone_swipe requires numeric x1, y1, x2, and y2 coordinates.",
          };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const durationMs = readNumberArg(args, "durationMs");
        const res = await backend.performPhoneSwipe(x1, y1, x2, y2, durationMs);
        const output: Record<string, unknown> = {
          ...res,
          x1,
          y1,
          x2,
          y2,
          ...(durationMs !== undefined ? { durationMs } : {}),
        };
        return { ok: res.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_click_node": {
        const nodeId = readStringArg(args, "nodeId");
        const text = readStringArg(args, "text");
        const resourceId = readStringArg(args, "resourceId");
        if (!nodeId && !text && !resourceId) {
          const output = {
            ok: false,
            error: "phone_click_node requires at least one of nodeId, text, or resourceId.",
          };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const res = await backend.performPhoneClickNode({ nodeId, text, resourceId });
        const output: Record<string, unknown> = { ...res };
        return { ok: res.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_type_text": {
        const text = typeof args.text === "string" ? args.text : undefined;
        if (text === undefined) {
          const output = { ok: false, error: "phone_type_text requires a string text argument." };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const nodeId = readStringArg(args, "nodeId");
        const clearFirst = readBooleanArg(args, "clearFirst");
        const res = await backend.performPhoneSetText({ text, nodeId, clearFirst });
        const output: Record<string, unknown> = { ...res };
        return { ok: res.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_global_action": {
        const rawAction = readStringArg(args, "action");
        if (!rawAction || !VALID_GLOBAL_ACTIONS.has(rawAction as PhoneGlobalActionName)) {
          const output = {
            ok: false,
            error:
              "phone_global_action requires action to be one of back, home, recents, notifications, quickSettings.",
          };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const action = rawAction as PhoneGlobalActionName;
        const res = await backend.performPhoneGlobalAction(action);
        const output: Record<string, unknown> = { ...res, action };
        return { ok: res.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_list_apps": {
        const query = readStringArg(args, "query");
        const includeSystem = readBooleanArg(args, "includeSystem");
        const apps = await backend.listPhoneApps({ query, includeSystem });
        const output: Record<string, unknown> = { ok: true, count: apps.length, apps };
        return { ok: true, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_launch_app": {
        const app = readStringArg(args, "app");
        if (!app) {
          const output = { ok: false, error: "phone_launch_app requires an app name or package." };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const res = await backend.launchPhoneApp(app);
        const output: Record<string, unknown> = { ...res, app };
        return { ok: res.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      case "phone_open_url": {
        const url = readStringArg(args, "url");
        if (!url) {
          const output = { ok: false, error: "phone_open_url requires a non-empty url." };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const scheme = extractUrlScheme(url);
        if (scheme === null) {
          const output = {
            ok: false,
            error: "phone_open_url requires a valid URL with an explicit scheme.",
            url,
          };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        if (BLOCKED_PHONE_URL_SCHEMES.has(scheme)) {
          const output = {
            ok: false,
            error: `Blocked URL scheme "${scheme}" is not permitted.`,
            url,
          };
          return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
        }
        const res = await backend.openPhoneUrl(url);
        const output: Record<string, unknown> = { ...res, url };
        return { ok: res.ok, summary, output, textForLlm: JSON.stringify(output) };
      }

      default: {
        const output = { ok: false, error: `Unknown phone tool: ${toolName}` };
        return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
      }
    }
  } catch (error) {
    const output = {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
    return {
      ok: false,
      summary,
      output,
      textForLlm: JSON.stringify(output),
    };
  }
}

export function buildMobileHostSystemPrompt(input: {
  readonly deviceName: string;
  readonly platform: MobileHostPlatform;
  readonly phoneAutomationEnabled: boolean;
  readonly accessibilityEnabled: boolean;
  readonly customInstructions?: string | undefined;
  readonly sharedMemory?: ReadonlyArray<MobileHostMemoryEntry> | undefined;
  readonly isTemporaryChat?: boolean | undefined;
}): string {
  const platformLabel = input.platform === "ios" ? "iOS" : "Android";
  const lines: Array<string> = [
    `You are an AI assistant running directly inside GlassCode on "${input.deviceName}" (${platformLabel}).`,
    "Give concise, accurate, and directly useful responses in the user's language.",
  ];

  if (input.isTemporaryChat) {
    lines.push(
      "",
      "Temporary chat mode:",
      "- This conversation is ephemeral and isolated.",
      "- Do not save, reference, or modify persistent shared memory.",
    );
  } else {
    const trimmedInstructions = input.customInstructions?.trim();
    if (trimmedInstructions && trimmedInstructions.length > 0) {
      lines.push("", "User custom instructions:", trimmedInstructions);
    }

    lines.push(
      "",
      "On-device shared memory:",
      "- Facts saved with memory_save or removed with memory_delete persist locally across all models and chats on this device.",
      "- Use memory_save when the user asks you to remember something or shares a durable preference useful across future chats, and memory_delete when asked to forget or update an outdated entry.",
    );
    if (input.sharedMemory && input.sharedMemory.length > 0) {
      lines.push("Saved memory entries:");
      for (const entry of input.sharedMemory) {
        lines.push(`- [${entry.id}] ${entry.content}`);
      }
    }
  }

  if (input.phoneAutomationEnabled && input.platform === "android") {
    lines.push(
      "",
      "Device automation rules:",
      "- Always inspect the current screen first with phone_get_screen_tree or phone_take_screenshot before tapping coordinates or clicking elements.",
      "- Strongly prefer phone_click_node using a verified nodeId from phone_get_screen_tree (or visible text/resourceId) over raw coordinate phone_tap or phone_long_press.",
      "- Never guess screen coordinates blindly. When raw coordinate phone_tap or phone_long_press is unavoidable, always include a clear, specific reason explaining what is at those coordinates (raw coordinate actions without a reason require user approval).",
      "- Before irreversible or sensitive actions (sending messages, posting, purchases, payments, deletions, uninstalling, calling), include a clear reason in the tool arguments and summarize what you intend to do.",
      "- After performing UI actions, verify the result on screen before claiming the task is complete.",
      input.accessibilityEnabled
        ? "- Android Accessibility control is currently enabled and ready."
        : "- Android Accessibility control is currently disabled. If the user asks to operate apps on screen, explain that they need to enable GlassCode Accessibility in Android Settings first.",
    );
  } else {
    lines.push(
      "",
      "On-device phone UI automation is not enabled on this host. Answer the user's questions directly without attempting to control screen UI.",
    );
  }

  return lines.join("\n");
}
