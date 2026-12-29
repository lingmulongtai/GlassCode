import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const APP_SYMBOL_ANDROID_PATH = NodePath.join(import.meta.dirname, "AppSymbol.android.tsx");
const SOURCE = NodeFS.readFileSync(APP_SYMBOL_ANDROID_PATH, "utf8");

function parseSfSymbolKeys(source: string): Set<string> {
  const blockMatch = source.match(
    /const ANDROID_ICON_BY_SF_SYMBOL\s*=\s*\{([\s\S]*?)\}\s*satisfies\s+Partial</,
  );
  if (!blockMatch?.[1]) {
    throw new Error("Could not locate ANDROID_ICON_BY_SF_SYMBOL in AppSymbol.android.tsx");
  }
  const keys = new Set<string>();
  const keyPattern = /^\s*(?:"([^"]+)"|([A-Za-z0-9_]+))\s*:/gm;
  for (const match of blockMatch[1].matchAll(keyPattern)) {
    const key = match[1] ?? match[2];
    if (key) keys.add(key);
  }
  return keys;
}

describe("AppSymbol.android SF Symbol coverage", () => {
  it("uses individual Tabler icon subpath imports instead of the package root", () => {
    expect(SOURCE).not.toMatch(/from\s+["']@tabler\/icons-react-native["']/);
    const subpathImports = [
      ...SOURCE.matchAll(/from\s+["']@tabler\/icons-react-native\/([^"']+)["']/g),
    ].map((match) => match[1]!);
    expect(subpathImports.length).toBeGreaterThan(100);
    for (const subpath of subpathImports) {
      expect(subpath === "types" || subpath.startsWith("Icon")).toBe(true);
    }
  });

  it("maps every required SF Symbol used across screens and overflow menus", () => {
    const mappedKeys = parseSfSymbolKeys(SOURCE);
    const requiredSymbols = [
      "doc.on.clipboard",
      "hand.raised",
      "arrow.clockwise.circle",
      "circle.lefthalf.filled",
      "plus.magnifyingglass",
      "minus.magnifyingglass",
      "1.magnifyingglass",
      "rectangle.and.arrow.up.right.and.arrow.down.left",
      "bubble.left.and.text.bubble.right",
      "doc.text.magnifyingglass",
      "document.on.document",
      "checklist",
      "bolt.fill",
      "bolt",
      "chevron.up.chevron.down",
      "keyboard.chevron.compact.down",
      "lock.fill",
      "lock.shield",
      "pip.enter",
      "pip.exit",
      "rectangle.portrait.and.arrow.right",
      "arrow.up.arrow.down",
      "yensign.circle",
      "iphone",
      "ipad",
      "heart",
      "repeat",
      "arrow.2.squarepath",
      "checkmark.seal.fill",
      "forward.fill",
      "aspectratio",
      "rectangle.arrowtriangle.2.outward",
      "rectangle.arrowtriangle.2.inward",
    ] as const;

    const missing = requiredSymbols.filter((symbol) => !mappedKeys.has(symbol));
    expect(missing).toEqual([]);
  });
});
