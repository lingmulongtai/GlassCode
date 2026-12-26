import { describe, expect, it } from "vite-plus/test";

import { encodeQrMatrix } from "./qrMatrix";

function expectFinderPatternAt(
  modules: ReadonlyArray<ReadonlyArray<boolean>>,
  topRow: number,
  leftCol: number,
): void {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const onOuterBorder = r === 0 || r === 6 || c === 0 || c === 6;
      const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const expected = onOuterBorder || inCenter;
      expect(modules[topRow + r]![leftCol + c]).toBe(expected);
    }
  }
}

describe("qrMatrix", () => {
  it("encodes a Version 1 QR code for short inputs with valid finder, timing, and dark module", () => {
    const qr = encodeQrMatrix("HELLO", { ecLevel: "M" });

    expect(qr.version).toBe(1);
    expect(qr.size).toBe(21);
    expect(qr.modules).toHaveLength(21);
    for (const row of qr.modules) {
      expect(row).toHaveLength(21);
    }

    // All three 7x7 finder patterns
    expectFinderPatternAt(qr.modules, 0, 0);
    expectFinderPatternAt(qr.modules, 0, qr.size - 7);
    expectFinderPatternAt(qr.modules, qr.size - 7, 0);

    // Timing patterns on row 6 and col 6 between finders
    for (let i = 8; i < qr.size - 8; i += 1) {
      expect(qr.modules[6]![i]).toBe(i % 2 === 0);
      expect(qr.modules[i]![6]).toBe(i % 2 === 0);
    }

    // Fixed dark module at (size - 8, 8)
    expect(qr.modules[qr.size - 8]![8]).toBe(true);
  });

  it("produces deterministic output and identical format info copies for pairing URLs", () => {
    const pairingUrl = "http://100.64.1.2:3774#token=GC-ABCD-EFGH-JKLM";
    const first = encodeQrMatrix(pairingUrl, { ecLevel: "M" });
    const second = encodeQrMatrix(pairingUrl, { ecLevel: "M" });

    expect(first).toEqual(second);
    expect(first.size).toBe(17 + first.version * 4);
    expect(first.version).toBeGreaterThanOrEqual(3);
    expect(first.version).toBeLessThanOrEqual(10);

    expectFinderPatternAt(first.modules, 0, 0);
    expectFinderPatternAt(first.modules, 0, first.size - 7);
    expectFinderPatternAt(first.modules, first.size - 7, 0);

    // Verify format bit copy 1 (around top-left) matches copy 2 (bottom-left + top-right).
    const copy1: Array<boolean> = [];
    for (let i = 0; i <= 5; i += 1) copy1.push(first.modules[8]![i]!);
    copy1.push(first.modules[8]![7]!);
    copy1.push(first.modules[8]![8]!);
    copy1.push(first.modules[7]![8]!);
    for (let i = 9; i < 15; i += 1) copy1.push(first.modules[14 - i]![8]!);

    const copy2: Array<boolean> = [];
    for (let i = 0; i < 7; i += 1) copy2.push(first.modules[first.size - 1 - i]![8]!);
    for (let i = 7; i < 15; i += 1) copy2.push(first.modules[8]![first.size - 15 + i]!);

    expect(copy1).toEqual(copy2);
  });

  it("handles larger payloads requiring Version 7+ (with version info blocks) and level L", () => {
    const longUrl = `https://mobile-host.tailnet.ts.net:3774/connect?env=${"a".repeat(120)}#token=GC-2345-6789-ABCD`;
    const qrM = encodeQrMatrix(longUrl, { ecLevel: "M" });
    const qrL = encodeQrMatrix(longUrl, { ecLevel: "L" });

    expect(qrM.version).toBeGreaterThanOrEqual(7);
    expect(qrM.size).toBe(17 + qrM.version * 4);
    expect(qrL.version).toBeLessThanOrEqual(qrM.version);

    // Version info copies (6x3 bottom-left and 3x6 top-right) must be transposes of each other.
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 6; col += 1) {
        const bottomLeft = qrM.modules[qrM.size - 11 + row]![col]!;
        const topRight = qrM.modules[col]![qrM.size - 11 + row]!;
        expect(bottomLeft).toBe(topRight);
      }
    }
  });

  it("throws a clear error when input exceeds Version 10 capacity", () => {
    expect(() => encodeQrMatrix("x".repeat(400), { ecLevel: "M" })).toThrow(/exceeds QR Code/);
  });
});
