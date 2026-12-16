import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const MOBILE_ROOT = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../..",
);
const GLOBAL_CSS_PATH = NodePath.join(MOBILE_ROOT, "global.css");
const SRC_ROOT = NodePath.join(MOBILE_ROOT, "src");

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".tsx")) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("font-t3-* utility classes", () => {
  it("declares every font-t3-* utility referenced in src/**/*.tsx inside global.css", () => {
    const css = NodeFS.readFileSync(GLOBAL_CSS_PATH, "utf8");
    const declared = new Set(
      Array.from(css.matchAll(/@utility\s+(font-t3-[a-z]+)\b/g), (m) => m[1]),
    );
    expect(declared.has("font-t3-semibold")).toBe(true);

    const undefinedUsages: string[] = [];
    for (const filePath of collectTsxFiles(SRC_ROOT)) {
      const content = NodeFS.readFileSync(filePath, "utf8");
      for (const match of content.matchAll(/\b(font-t3-[a-z]+)\b/g)) {
        const className = match[1];
        if (className && !declared.has(className)) {
          const relPath = NodePath.relative(MOBILE_ROOT, filePath).replaceAll("\\", "/");
          undefinedUsages.push(`${relPath}: ${className}`);
        }
      }
    }

    expect(undefinedUsages).toEqual([]);
  });
});
