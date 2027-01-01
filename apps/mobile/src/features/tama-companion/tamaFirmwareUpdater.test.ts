import { describe, expect, it } from "vite-plus/test";

import { decodeTamaOtaChunkFrame, type TamaOtaEvent } from "./tamaBleProtocol";
import {
  compareFirmwareVersions,
  fetchLatestTamaFirmwareRelease,
  isNewerFirmwareVersion,
  isTrustedTamaDownloadUrl,
  normalizeFirmwareVersion,
  runTamaBleOtaTransfer,
  selectTamaFirmwareReleaseAsset,
} from "./tamaFirmwareProtocol";

const VALID_SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeTextResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain" } });
}

describe("tamaFirmwareUpdater", () => {
  it("normalizes and compares firmware semver strings", () => {
    expect(normalizeFirmwareVersion("v0.2.1")).toBe("0.2.1");
    expect(normalizeFirmwareVersion("1.10.0")).toBe("1.10.0");
    expect(normalizeFirmwareVersion("invalid")).toBeNull();
    expect(compareFirmwareVersions("0.2.0", "0.1.9")).toBeGreaterThan(0);
    expect(compareFirmwareVersions("0.2.0", "0.2.0")).toBe(0);
    expect(isNewerFirmwareVersion("0.2.0", "0.1.0")).toBe(true);
    expect(isNewerFirmwareVersion("0.2.0", "0.2.0")).toBe(false);
    expect(isNewerFirmwareVersion("0.1.9", "0.2.0")).toBe(false);
  });

  it("enforces strict Tama3code GitHub release download URL allowlist", () => {
    expect(
      isTrustedTamaDownloadUrl(
        "https://github.com/lingmulongtai/Tama3code/releases/download/v0.2.0/Tama3code-amoled175-v0.2.0.bin",
      ),
    ).toBe(true);
    expect(
      isTrustedTamaDownloadUrl(
        "https://github.com/evil/Tama3code/releases/download/v0.2.0/Tama3code-amoled175-v0.2.0.bin",
      ),
    ).toBe(false);
    expect(
      isTrustedTamaDownloadUrl(
        "http://github.com/lingmulongtai/Tama3code/releases/download/v0.2.0/firmware.bin",
      ),
    ).toBe(false);
  });

  it("selects the target hardware OTA firmware binary while ignoring bootloader/partitions", () => {
    const base = "https://github.com/lingmulongtai/Tama3code/releases/download/v0.2.0";
    const picked = selectTamaFirmwareReleaseAsset(
      [
        {
          name: "Tama3code-amoled175-v0.2.0-bootloader.bin",
          browser_download_url: `${base}/Tama3code-amoled175-v0.2.0-bootloader.bin`,
          size: 16_000,
        },
        {
          name: "Tama3code-amoled175-v0.2.0-partitions.bin",
          browser_download_url: `${base}/Tama3code-amoled175-v0.2.0-partitions.bin`,
          size: 3_072,
        },
        {
          name: "Tama3code-amoled175-v0.2.0.bin",
          browser_download_url: `${base}/Tama3code-amoled175-v0.2.0.bin`,
          size: 1_180_000,
          digest: `sha256:${VALID_SHA}`,
        },
        {
          name: "SHA256SUMS.txt",
          browser_download_url: `${base}/SHA256SUMS.txt`,
          size: 256,
        },
        {
          name: "firmware-manifest.json",
          browser_download_url: `${base}/firmware-manifest.json`,
          size: 180,
        },
      ],
      "amoled175",
    );

    expect(picked.firmware?.name).toBe("Tama3code-amoled175-v0.2.0.bin");
    expect(picked.firmware?.sha256).toBe(VALID_SHA);
    expect(picked.checksumUrl).toBe(`${base}/SHA256SUMS.txt`);
    expect(picked.manifestUrl).toBe(`${base}/firmware-manifest.json`);
  });

  it("fetches latest release and resolves SHA-256 from SHA256SUMS.txt fallback", async () => {
    const base = "https://github.com/lingmulongtai/Tama3code/releases/download/v0.2.0";
    const fetchImpl = (async (input: string | URL | Request) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/releases/latest")) {
        return makeJsonResponse({
          tag_name: "v0.2.0",
          html_url: "https://github.com/lingmulongtai/Tama3code/releases/tag/v0.2.0",
          body: "- Wireless BLE OTA support",
          draft: false,
          prerelease: false,
          assets: [
            {
              name: "Tama3code-amoled175-v0.2.0.bin",
              browser_download_url: `${base}/Tama3code-amoled175-v0.2.0.bin`,
              size: 1_187_166,
            },
            {
              name: "SHA256SUMS.txt",
              browser_download_url: `${base}/SHA256SUMS.txt`,
              size: 128,
            },
          ],
        });
      }
      if (url.endsWith("SHA256SUMS.txt")) {
        return makeTextResponse(`${VALID_SHA}  Tama3code-amoled175-v0.2.0.bin\n`);
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const release = await fetchLatestTamaFirmwareRelease({ hw: "amoled175", fetchImpl });
    expect(release).not.toBeNull();
    expect(release?.version).toBe("0.2.0");
    expect(release?.asset.sha256).toBe(VALID_SHA);
    expect(release?.releaseNotes).toContain("Wireless BLE OTA");
  });

  it("streams windowed chunks over BLE OTA and recovers from packet drops via NAK rewind", async () => {
    const firmwareBytes = new Uint8Array(1000);
    for (let i = 0; i < firmwareBytes.length; i += 1) {
      firmwareBytes[i] = (i * 37 + 11) & 0xff;
    }

    const received = new Uint8Array(firmwareBytes.length);
    let deviceOffset = 0;
    let windowCount = 0;
    let droppedOnce = false;
    let pendingNak: number | null = null;
    const eventQueue: TamaOtaEvent[] = [];
    const sentCommands: Array<Record<string, unknown>> = [];
    const phases: string[] = [];

    await runTamaBleOtaTransfer({
      firmwareBytes,
      expectedSha256: VALID_SHA,
      version: "0.2.0",
      isCancelled: () => false,
      peekPendingNak: () => {
        const val = pendingNak;
        pendingNak = null;
        return val;
      },
      onPhase: (phase) => phases.push(phase),
      sendLine: async (line) => {
        const cmd = JSON.parse(line) as Record<string, unknown>;
        sentCommands.push(cmd);
        if (cmd.ota === "begin") {
          eventQueue.push({ st: "ready", chunk: 100, win: 4 });
        } else if (cmd.ota === "sync") {
          eventQueue.push({ st: "ack", off: deviceOffset });
        } else if (cmd.ota === "finish") {
          if (deviceOffset === firmwareBytes.length) {
            eventQueue.push({ st: "done" });
          } else {
            eventQueue.push({ st: "err", code: "size_mismatch", msg: "Incomplete" });
          }
        }
        return true;
      },
      writeOtaChunk: async (b64) => {
        const frame = new Uint8Array(Buffer.from(b64, "base64"));
        const decoded = decodeTamaOtaChunkFrame(frame);
        if (!decoded) return false;
        // Simulate dropping the 3rd chunk (offset 200) once to prove NAK rewind works!
        if (!droppedOnce && decoded.offset === 200) {
          droppedOnce = true;
          return true;
        }
        if (decoded.offset > deviceOffset) {
          pendingNak = deviceOffset;
          eventQueue.push({ st: "nak", off: deviceOffset });
          return true;
        }
        if (decoded.offset < deviceOffset) {
          return true;
        }
        received.set(decoded.payload, deviceOffset);
        deviceOffset += decoded.payload.length;
        windowCount += 1;
        if (windowCount >= 4 || deviceOffset === firmwareBytes.length) {
          windowCount = 0;
          eventQueue.push({ st: "ack", off: deviceOffset });
        }
        return true;
      },
      waitForEvent: async (predicate) => {
        while (eventQueue.length > 0) {
          const ev = eventQueue.shift()!;
          if (predicate(ev)) return ev;
        }
        throw new Error("OTA_WAIT_TIMEOUT");
      },
      timeouts: { readyMs: 100, ackMs: 100, doneMs: 100 },
    });

    expect(droppedOnce).toBe(true);
    expect(deviceOffset).toBe(firmwareBytes.length);
    expect(Buffer.from(received).equals(Buffer.from(firmwareBytes))).toBe(true);
    expect(phases).toEqual(["flashing", "verifying"]);
    expect(sentCommands.map((c) => c.ota)).toEqual(["begin", "finish"]);
  });

  it("recovers from a lost window ACK by sending sync", async () => {
    const firmwareBytes = new Uint8Array(256).fill(0xab);
    let deviceOffset = 0;
    let suppressedAckOnce = false;
    const eventQueue: TamaOtaEvent[] = [];
    const sentCommands: string[] = [];

    await runTamaBleOtaTransfer({
      firmwareBytes,
      expectedSha256: VALID_SHA,
      version: "0.2.1",
      isCancelled: () => false,
      sendLine: async (line) => {
        const cmd = JSON.parse(line) as { ota: string };
        sentCommands.push(cmd.ota);
        if (cmd.ota === "begin") eventQueue.push({ st: "ready", chunk: 128, win: 2 });
        if (cmd.ota === "sync") eventQueue.push({ st: "ack", off: deviceOffset });
        if (cmd.ota === "finish") eventQueue.push({ st: "done" });
        return true;
      },
      writeOtaChunk: async (b64) => {
        const decoded = decodeTamaOtaChunkFrame(new Uint8Array(Buffer.from(b64, "base64")));
        if (!decoded) return false;
        if (decoded.offset === deviceOffset) {
          deviceOffset += decoded.payload.length;
        }
        if (deviceOffset === firmwareBytes.length && !suppressedAckOnce) {
          suppressedAckOnce = true;
          // Drop ACK once so transfer must recover via {"ota":"sync"}.
          return true;
        }
        return true;
      },
      waitForEvent: async (predicate) => {
        while (eventQueue.length > 0) {
          const ev = eventQueue.shift()!;
          if (predicate(ev)) return ev;
        }
        throw new Error("OTA_WAIT_TIMEOUT");
      },
      timeouts: { readyMs: 50, ackMs: 50, doneMs: 50 },
    });

    expect(suppressedAckOnce).toBe(true);
    expect(sentCommands).toEqual(["begin", "sync", "finish"]);
  });

  it("aborts cleanly when cancelled mid-transfer", async () => {
    const firmwareBytes = new Uint8Array(512).fill(0x55);
    const eventQueue: TamaOtaEvent[] = [];
    const sentCommands: string[] = [];
    let chunksWritten = 0;

    await expect(
      runTamaBleOtaTransfer({
        firmwareBytes,
        expectedSha256: VALID_SHA,
        version: "0.2.2",
        isCancelled: () => chunksWritten >= 1,
        sendLine: async (line) => {
          const cmd = JSON.parse(line) as { ota: string };
          sentCommands.push(cmd.ota);
          if (cmd.ota === "begin") eventQueue.push({ st: "ready", chunk: 128, win: 4 });
          return true;
        },
        writeOtaChunk: async () => {
          chunksWritten += 1;
          return true;
        },
        waitForEvent: async (predicate) => {
          while (eventQueue.length > 0) {
            const ev = eventQueue.shift()!;
            if (predicate(ev)) return ev;
          }
          throw new Error("OTA_WAIT_TIMEOUT");
        },
        timeouts: { readyMs: 50, ackMs: 50, doneMs: 50 },
      }),
    ).rejects.toThrow("Update cancelled.");

    expect(sentCommands).toEqual(["begin", "abort"]);
  });
});
