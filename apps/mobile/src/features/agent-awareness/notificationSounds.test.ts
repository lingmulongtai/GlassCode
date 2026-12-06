import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  findNotificationSound,
  formatNotificationSoundDuration,
  isNotificationSoundId,
  NOTIFICATION_SOUND_IDS,
  NOTIFICATION_SOUNDS,
  notificationChannelIdForSound,
  notificationSoundAssetForSound,
  resolveNotificationSoundId,
} from "./notificationSounds";

const RAW_DIR = NodePath.resolve(
  __dirname,
  "../../../modules/t3-agent-notifications/android/src/main/res/raw",
);

describe("notificationSounds catalog", () => {
  it("keeps catalog entries aligned with all sound IDs and categories", () => {
    expect(NOTIFICATION_SOUND_IDS).toHaveLength(14);
    expect(NOTIFICATION_SOUNDS.map((option) => option.id)).toEqual([...NOTIFICATION_SOUND_IDS]);
    expect(NOTIFICATION_SOUNDS.filter((option) => option.category === "cool")).toHaveLength(6);
    expect(NOTIFICATION_SOUNDS.filter((option) => option.category === "cute")).toHaveLength(2);
    expect(NOTIFICATION_SOUNDS.filter((option) => option.category === "fun")).toHaveLength(3);
    expect(NOTIFICATION_SOUNDS.filter((option) => option.category === "standard")).toHaveLength(2);
  });

  it("validates sound IDs and resolves unknown values back to default", () => {
    expect(isNotificationSoundId("glass_prism")).toBe(true);
    expect(isNotificationSoundId("default")).toBe(true);
    expect(isNotificationSoundId("unknown")).toBe(false);
    expect(isNotificationSoundId(42)).toBe(false);

    expect(resolveNotificationSoundId("neon_pulse")).toBe("neon_pulse");
    expect(resolveNotificationSoundId("invalid")).toBe("default");
    expect(resolveNotificationSoundId(undefined)).toBe("default");
    expect(findNotificationSound("kirakira_box").rawResourceName).toBe("gc_notif_kirakira_box");
  });

  it("maps channel IDs, asset filenames, and duration formatting cleanly", () => {
    expect(notificationChannelIdForSound("default")).toBe("agent-alerts");
    expect(notificationChannelIdForSound("glass_prism")).toBe("agent-alerts-glass_prism");

    expect(notificationSoundAssetForSound("default")).toBe("default");
    expect(notificationSoundAssetForSound("obsidian_sonar")).toBe("gc_notif_obsidian_sonar.ogg");

    expect(formatNotificationSoundDuration(null)).toBeUndefined();
    expect(formatNotificationSoundDuration(0)).toBeUndefined();
    expect(formatNotificationSoundDuration(570)).toBe("0.6s");
    expect(formatNotificationSoundDuration(1360)).toBe("1.4s");
  });

  it("bundles every custom Android raw OGG resource on disk with valid Android resource names", () => {
    for (const option of NOTIFICATION_SOUNDS) {
      if (option.id === "default") {
        expect(option.rawResourceName).toBeNull();
        expect(option.soundFileName).toBeNull();
        continue;
      }
      expect(option.rawResourceName).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(option.soundFileName).toBe(`${option.rawResourceName}.ogg`);
      const filePath = NodePath.join(RAW_DIR, option.soundFileName!);
      expect(NodeFS.existsSync(filePath)).toBe(true);
      expect(NodeFS.statSync(filePath).size).toBeGreaterThan(1024);
    }
  });
});
