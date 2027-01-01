import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

export interface TamaCompanionConfig {
  readonly deviceId: string | null;
  readonly deviceName: string | null;
  /** null = automatically aggregate all connected environments. */
  readonly environmentId: EnvironmentId | null;
  readonly autoReconnect: boolean;
  readonly keepAliveInBackground: boolean;
  readonly autoCheckFirmwareUpdates: boolean;
  readonly skippedFirmwareVersion: string | null;
  readonly targetThreadId: string;
  /** "auto" = highest-headroom flagship model, "thread" = keep thread default, or "<instanceId>::<model>". */
  readonly voiceModelSelection: string;
}

export const DEFAULT_TAMA_COMPANION_CONFIG: TamaCompanionConfig = {
  deviceId: null,
  deviceName: null,
  environmentId: null,
  autoReconnect: true,
  keepAliveInBackground: true,
  autoCheckFirmwareUpdates: true,
  skippedFirmwareVersion: null,
  targetThreadId: "bot",
  voiceModelSelection: "auto",
};

const CONFIG_FILENAME = "config.json";

async function getConfigFile() {
  const { Directory, File, Paths } = await import("expo-file-system");
  const dir = new Directory(Paths.document, "tama-companion");
  dir.create({ idempotent: true, intermediates: true });
  return new File(dir, CONFIG_FILENAME);
}

export async function loadTamaCompanionConfig(): Promise<TamaCompanionConfig> {
  try {
    const file = await getConfigFile();
    if (!file.exists) return DEFAULT_TAMA_COMPANION_CONFIG;
    const raw = await file.text();
    const parsed = JSON.parse(raw) as Partial<Record<keyof TamaCompanionConfig, unknown>>;
    return {
      deviceId: typeof parsed.deviceId === "string" && parsed.deviceId ? parsed.deviceId : null,
      deviceName:
        typeof parsed.deviceName === "string" && parsed.deviceName ? parsed.deviceName : null,
      environmentId:
        typeof parsed.environmentId === "string" && parsed.environmentId
          ? (parsed.environmentId as EnvironmentId)
          : null,
      autoReconnect:
        typeof parsed.autoReconnect === "boolean"
          ? parsed.autoReconnect
          : DEFAULT_TAMA_COMPANION_CONFIG.autoReconnect,
      keepAliveInBackground:
        typeof parsed.keepAliveInBackground === "boolean"
          ? parsed.keepAliveInBackground
          : DEFAULT_TAMA_COMPANION_CONFIG.keepAliveInBackground,
      autoCheckFirmwareUpdates:
        typeof parsed.autoCheckFirmwareUpdates === "boolean"
          ? parsed.autoCheckFirmwareUpdates
          : DEFAULT_TAMA_COMPANION_CONFIG.autoCheckFirmwareUpdates,
      skippedFirmwareVersion:
        typeof parsed.skippedFirmwareVersion === "string" && parsed.skippedFirmwareVersion
          ? parsed.skippedFirmwareVersion
          : null,
      targetThreadId:
        typeof parsed.targetThreadId === "string" && parsed.targetThreadId
          ? parsed.targetThreadId
          : "bot",
      voiceModelSelection:
        typeof parsed.voiceModelSelection === "string" && parsed.voiceModelSelection
          ? parsed.voiceModelSelection
          : "auto",
    };
  } catch {
    return DEFAULT_TAMA_COMPANION_CONFIG;
  }
}

export async function saveTamaCompanionConfig(config: TamaCompanionConfig): Promise<void> {
  try {
    const file = await getConfigFile();
    file.create({ intermediates: true, overwrite: true });
    await file.write(JSON.stringify(config));
  } catch (error) {
    console.warn("[TamaCompanion] Failed to persist config:", error);
  }
}
