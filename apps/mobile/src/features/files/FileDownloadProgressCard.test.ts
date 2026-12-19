import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Pressable: () => null,
  View: () => null,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/GlassHeaderOverlayContext", () => ({
  useGlassHeaderTopInset: () => 0,
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  ANDROID_DARK_FLOATING_GLASS_SHADE: "rgba(0,0,0,0.7)",
  GlassSurface: () => null,
}));
vi.mock("../../components/ui/useBarInset", () => ({ useBarInset: () => 0 }));
vi.mock("../../native/T3LiquidGlass", () => ({ pulseNativeGlassBackdrop: () => {} }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));

import { formatTransferProgress } from "./FileDownloadProgressCard";

describe("formatTransferProgress", () => {
  it("returns null before any bytes are written", () => {
    expect(formatTransferProgress(null)).toBeNull();
    expect(formatTransferProgress({ bytesWritten: 0, totalBytes: 1024, fraction: 0 })).toBeNull();
  });

  it("formats written, total, and clamped percentage when totalBytes is known", () => {
    const written = Math.round(14.2 * 1024 * 1024);
    const total = Math.round(48.5 * 1024 * 1024);
    expect(
      formatTransferProgress({
        bytesWritten: written,
        totalBytes: total,
        fraction: written / total,
      }),
    ).toBe("14.2 MB / 48.5 MB · 29%");

    expect(
      formatTransferProgress({
        bytesWritten: 2048,
        totalBytes: 1024,
        fraction: 1.5,
      }),
    ).toBe("2 KB / 1 KB · 100%");

    expect(
      formatTransferProgress({
        bytesWritten: 1024,
        totalBytes: 4096,
        fraction: -0.2,
      }),
    ).toBe("1 KB / 4 KB · 0%");
  });

  it("formats written bytes alone when totalBytes is unknown", () => {
    const written = Math.round(14.2 * 1024 * 1024);
    expect(
      formatTransferProgress({
        bytesWritten: written,
        totalBytes: null,
        fraction: null,
      }),
    ).toBe("14.2 MB");
  });
});
