import { describe, expect, it } from "vite-plus/test";

import {
  buildSystemMonitorBootstrapChunks,
  buildSystemMonitorCommand,
  extractSystemMonitorSamples,
} from "./systemMonitor.ts";

const frame = (value: object) => `@@SM:${btoa(JSON.stringify(value))}:MS@@`;
const sample = { t: 1, cpu: { total: 12, cores: [10, 14], mhz: 3400 }, mem: { used: 1, total: 2 } };

describe("systemMonitor", () => {
  it("builds short stdin bootstrap lines within ConPTY line limits", () => {
    const chunks = buildSystemMonitorBootstrapChunks(2_000);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks[0]).toContain("powershell");
    expect(chunks[0]).toContain("-Command -");
    for (const chunk of chunks) {
      expect(chunk.endsWith("\r")).toBe(true);
      expect(chunk.length).toBeLessThanOrEqual(360);
    }
    const base64 = chunks
      .filter((line) => line.startsWith("$__sm+='"))
      .map((line) => line.slice("$__sm+='".length, -2))
      .join("");
    const decoded = atob(base64);
    expect(decoded).toContain("$intervalMs = 2000");
    expect(decoded).toContain("Write-Frame");
    expect(decoded).toContain("Win32_PerfFormattedData_Counters_ProcessorInformation");
  });

  it("keeps buildSystemMonitorCommand encoding valid UTF-16LE", () => {
    const command = buildSystemMonitorCommand(2_000);
    const encoded = command.trim().split(" ").at(-1)!;
    const bytes = atob(encoded);
    let script = "";
    for (let index = 0; index < bytes.length; index += 2) {
      expect(bytes.charCodeAt(index + 1)).toBe(0);
      script += bytes[index];
    }
    expect(script).toContain("$intervalMs = 2000");
  });

  it("decodes wrapped and noisy ConPTY sample frames", () => {
    const encoded = frame(sample);
    const wrapped = `${encoded.slice(0, 24)}\r\n\x1b[?25h${encoded.slice(24)}`;
    expect(extractSystemMonitorSamples(wrapped)).toEqual({ samples: [sample], rest: "" });
  });

  it("decodes frames the sampler splits into short lines", () => {
    const base64 = btoa(JSON.stringify(sample));
    const lines = `@@SM:\r\n${base64.slice(0, 20)}\r\n${base64.slice(20)}\r\n:MS@@\r\n`;
    expect(extractSystemMonitorSamples(lines).samples).toEqual([sample]);
  });

  it("emits sampler frames in lines shorter than the terminal width", () => {
    const script = atob(
      buildSystemMonitorBootstrapChunks(1_000)
        .filter((line) => line.startsWith("$__sm+='"))
        .map((line) => line.slice("$__sm+='".length, -2))
        .join(""),
    );
    expect(script).toContain("'.{200}'");
  });
});
