import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const SRC_ROOT = NodePath.resolve(import.meta.dirname);

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
      continue;
    }
    if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
    if (/\.test\.(?:ts|tsx)$/.test(entry.name)) continue;
    results.push(full);
  }
  return results;
}

describe("Mobile looping animations invariant", () => {
  // apps/mobile/package.json enables Reanimated's DISABLE_COMMIT_PAUSING_MECHANISM,
  // so per-frame Reanimated withRepeat commits starve React JS ShadowTree commits
  // on heavy chat screens (see docs/internals/16_performance-regressions.md).
  it("forbids Reanimated withRepeat in mobile runtime source files", () => {
    const offenders: string[] = [];
    for (const file of collectSourceFiles(SRC_ROOT)) {
      const content = NodeFS.readFileSync(file, "utf8");
      if (!content.includes("react-native-reanimated")) continue;
      if (/\bwithRepeat\s*\(/.test(content)) {
        offenders.push(NodePath.relative(SRC_ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });
});
