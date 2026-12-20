import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  platformOS: "android" as "android" | "ios",
  atomPreferences: null as unknown as AsyncResult.AsyncResult<{
    readonly notificationSound?: string;
  }>,
  loadPreferences: vi.fn(async (): Promise<{ readonly notificationSound?: string }> => ({})),
  syncAndroidAlertSound: vi.fn(),
  setNotificationChannelAsync: vi.fn(async () => null),
  getPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.platformOS;
    },
  },
}));

vi.mock("expo-notifications", () => ({
  AndroidImportance: { NONE: 0, HIGH: 4 },
  setNotificationChannelAsync: mocks.setNotificationChannelAsync,
  getPermissionsAsync: mocks.getPermissionsAsync,
  requestPermissionsAsync: mocks.requestPermissionsAsync,
}));

vi.mock("./androidNotifications", () => ({
  syncAndroidAlertSound: mocks.syncAndroidAlertSound,
}));

vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: () => mocks.atomPreferences,
  },
}));

vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: Symbol("mobilePreferencesAtom"),
}));

vi.mock("../../persistence/imperative", () => ({
  loadPreferences: mocks.loadPreferences,
}));

import {
  ensureAgentAlertsChannel,
  requestAgentNotificationPermission,
} from "./notificationPermissions";

describe("notificationPermissions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.platformOS = "android";
    mocks.atomPreferences = AsyncResult.initial();
    mocks.loadPreferences.mockResolvedValue({});
    mocks.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    mocks.requestPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  });

  it("preserves the user's persisted custom notification sound when soundId is omitted", async () => {
    mocks.loadPreferences.mockResolvedValueOnce({ notificationSound: "glass_prism" });

    const channelId = await ensureAgentAlertsChannel();

    expect(channelId).toBe("agent-alerts-glass_prism");
    expect(mocks.syncAndroidAlertSound).toHaveBeenCalledWith("glass_prism");
    expect(mocks.setNotificationChannelAsync).toHaveBeenCalledWith(
      "agent-alerts-glass_prism",
      expect.objectContaining({ sound: "gc_notif_glass_prism.ogg" }),
    );
  });

  it("uses the loaded preferences atom when available and preserves custom sound during permission requests", async () => {
    mocks.atomPreferences = AsyncResult.success({ notificationSound: "obsidian_sonar" });

    const result = await Effect.runPromise(requestAgentNotificationPermission);

    expect(result).toEqual({ type: "granted" });
    expect(mocks.loadPreferences).not.toHaveBeenCalled();
    expect(mocks.syncAndroidAlertSound).toHaveBeenCalledWith("obsidian_sonar");
    expect(mocks.setNotificationChannelAsync).toHaveBeenCalledWith(
      "agent-alerts-obsidian_sonar",
      expect.objectContaining({ sound: "gc_notif_obsidian_sonar.ogg" }),
    );
  });

  it("does not overwrite native alert sound with default if loading preferences fails", async () => {
    mocks.loadPreferences.mockRejectedValueOnce(new Error("storage unavailable"));

    const channelId = await ensureAgentAlertsChannel();

    expect(channelId).toBe("agent-alerts");
    expect(mocks.syncAndroidAlertSound).not.toHaveBeenCalled();
    expect(mocks.setNotificationChannelAsync).toHaveBeenCalledWith(
      "agent-alerts",
      expect.objectContaining({ sound: "default" }),
    );
  });

  it("syncs explicitly supplied default sound", async () => {
    mocks.atomPreferences = AsyncResult.success({ notificationSound: "glass_prism" });

    const channelId = await ensureAgentAlertsChannel("default");

    expect(channelId).toBe("agent-alerts");
    expect(mocks.syncAndroidAlertSound).toHaveBeenCalledWith("default");
  });
});
