import { describe, expect, it } from "vite-plus/test";

import { extractSystemMonitorSamples } from "./systemMonitor";

const frame = (value: object) => `@@SM:${btoa(JSON.stringify(value))}:MS@@`;
const sample = {
  t: 1,
  cpu: { total: 12, cores: [10, 14], mhz: 3400 },
  mem: { used: 1, total: 2 },
  disk: { read: 0, write: 0, active: 0, volumes: [] },
  top: [],
};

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
