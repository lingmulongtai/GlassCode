import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export type TrineAppIconMode = "light" | "dark";

interface AndroidIconModule {
  supportsAppIconSwitching?: () => boolean;
  getAppIcon?: () => string;
  setAppIcon?: (mode: TrineAppIconMode) => Promise<string>;
}

interface IosIconModule {
  getAppIcon?: () => Promise<string>;
  setAppIcon?: (mode: TrineAppIconMode) => Promise<string>;
}

function normalizeIconMode(value: unknown): TrineAppIconMode {
  return value === "dark" ? "dark" : "light";
}

function getAndroidIconModule(): AndroidIconModule | null {
  if (Platform.OS !== "android") return null;
  return requireOptionalNativeModule<AndroidIconModule>("T3LiquidGlass");
}

function getIosIconModule(): IosIconModule | null {
  if (Platform.OS !== "ios") return null;
  return requireOptionalNativeModule<IosIconModule>("T3NativeControls");
}

export function supportsAppIconSwitching(): boolean {
  if (Platform.OS === "android") {
    const mod = getAndroidIconModule();
    if (typeof mod?.supportsAppIconSwitching === "function") {
      return mod.supportsAppIconSwitching();
    }
    return false;
  }
  if (Platform.OS === "ios") {
    return typeof getIosIconModule()?.setAppIcon === "function";
  }
  return false;
}

export async function getActiveAppIcon(): Promise<TrineAppIconMode> {
  if (Platform.OS === "android") {
    const mod = getAndroidIconModule();
    if (typeof mod?.getAppIcon !== "function") return "light";
    return normalizeIconMode(mod.getAppIcon());
  }
  if (Platform.OS === "ios") {
    const mod = getIosIconModule();
    if (typeof mod?.getAppIcon !== "function") return "light";
    return normalizeIconMode(await mod.getAppIcon());
  }
  return "light";
}

export async function setActiveAppIcon(mode: TrineAppIconMode): Promise<TrineAppIconMode> {
  if (Platform.OS === "android") {
    const mod = getAndroidIconModule();
    if (typeof mod?.setAppIcon !== "function") return mode;
    return normalizeIconMode(await mod.setAppIcon(mode));
  }
  if (Platform.OS === "ios") {
    const mod = getIosIconModule();
    if (typeof mod?.setAppIcon !== "function") return mode;
    return normalizeIconMode(await mod.setAppIcon(mode));
  }
  return mode;
}
