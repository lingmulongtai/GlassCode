import { describe, expect, it } from "vite-plus/test";

import { buildSystemMonitorCommand, extractSystemMonitorSamples } from "./systemMonitor";

const frame = (value: object) => `@@SM:${btoa(JSON.stringify(value))}:MS@@`;
const sample = {
  t: 1,
  cpu: { total: 12, cores: [10, 14], mhz: 3400 },
  mem: { used: 1, total: 2 },
  disk: { read: 0, write: 0, active: 0, volumes: [] },
  top: [],
};

describe("buildSystemMonitorCommand", () => {
  it("encodes the sampler as UTF-16LE for -EncodedCommand with the interval filled in", () => {
    const command = buildSystemMonitorCommand(2_000);
    expect(command.endsWith("\r")).toBe(true);
    const encoded = command.trim().split(" ").at(-1)!;
    const bytes = atob(encoded);
    let script = "";
    for (let index = 0; index < bytes.length; index += 2) {
      expect(bytes.charCodeAt(index + 1)).toBe(0);
      script += bytes[index];
    }
    expect(script).toContain("$intervalMs = 2000");
    expect(script).not.toContain("__INTERVAL_MS__");
    expect(script).toContain("@@SM:");
    // Windows caps a command line at 32,767 characters.
    expect(command.length).toBeLessThan(32_767);
  });
});

describe("extractSystemMonitorSamples", () => {
  it("decodes frames split by terminal wraps and escape sequences", () => {
    const encoded = frame(sample);
    const wrapped = `PS> powershell ...\r\n${encoded.slice(0, 30)}\r\n\x1b[?25h${encoded.slice(30)}\r\n`;
    const { samples, rest } = extractSystemMonitorSamples(wrapped);
    expect(samples).toEqual([sample]);
    expect(rest).toBe("");
  });

  it("keeps an unfinished frame for the next read and drops corrupt ones", () => {
    const encoded = frame(sample);
    const first = extractSystemMonitorSamples(`@@SM:%%%:MS@@ ${encoded.slice(0, 20)}`);
    expect(first.samples).toEqual([]);
    expect(first.rest).toBe(encoded.slice(0, 20));
    const second = extractSystemMonitorSamples(first.rest + encoded.slice(20));
    expect(second.samples).toEqual([sample]);
  });
});
