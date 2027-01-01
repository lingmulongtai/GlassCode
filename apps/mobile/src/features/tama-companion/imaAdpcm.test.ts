import { describe, expect, it } from "vite-plus/test";

import {
  concatBytes,
  decodeBase64ToBytes,
  decodeImaAdpcmPacket,
  pcm16BytesToFloat32Bytes,
  splitLiveCaptionPrefix,
} from "./imaAdpcm";

const IMA_INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
const IMA_STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73,
  80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494,
  544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499,
  2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];

// Reference encoder mirroring Tama3code firmware/src/adpcm.h.
function encodeTestPacket(
  sessionId: number,
  seq: number,
  samples: ReadonlyArray<number>,
): Uint8Array {
  let predictor = 0;
  let stepIndex = 0;
  const pairs = Math.floor(samples.length / 2);
  const out = new Uint8Array(8 + pairs);
  const view = new DataView(out.buffer);
  view.setUint16(0, sessionId, true);
  view.setUint16(2, seq, true);
  view.setInt16(4, predictor, true);
  view.setUint8(6, stepIndex);
  view.setUint8(7, 0);

  const encodeOne = (sample: number): number => {
    let step = IMA_STEP_TABLE[stepIndex]!;
    let diff = sample - predictor;
    let nibble = 0;
    if (diff < 0) {
      nibble = 8;
      diff = -diff;
    }
    let vpdiff = step >> 3;
    if (diff >= step) {
      nibble |= 4;
      diff -= step;
      vpdiff += step;
    }
    step >>= 1;
    if (diff >= step) {
      nibble |= 2;
      diff -= step;
      vpdiff += step;
    }
    step >>= 1;
    if (diff >= step) {
      nibble |= 1;
      vpdiff += step;
    }
    predictor = nibble & 8 ? predictor - vpdiff : predictor + vpdiff;
    predictor = Math.max(-32768, Math.min(32767, predictor));
    stepIndex = Math.max(0, Math.min(88, stepIndex + IMA_INDEX_TABLE[nibble]!));
    return nibble;
  };

  for (let i = 0; i < pairs; i++) {
    const lo = encodeOne(samples[i * 2]!);
    const hi = encodeOne(samples[i * 2 + 1]!);
    out[8 + i] = ((hi & 0x0f) << 4) | (lo & 0x0f);
  }
  return out;
}

describe("imaAdpcm", () => {
  it("decodes base64 payloads without relying on Node Buffer", () => {
    const bytes = decodeBase64ToBytes("SGVsbG8h");
    expect(Array.from(bytes)).toEqual([72, 101, 108, 108, 111, 33]);
  });

  it("round-trips a 440 Hz sine wave matching firmware/src/adpcm.h", () => {
    const samples: number[] = [];
    for (let i = 0; i < 448; i++) {
      samples.push(Math.round(Math.sin((2 * Math.PI * 440 * i) / 16_000) * 14_000));
    }
    const packet = encodeTestPacket(17, 3, samples);
    const decoded = decodeImaAdpcmPacket(packet);
    expect(decoded).not.toBeNull();
    expect(decoded!.sessionId).toBe(17);
    expect(decoded!.seq).toBe(3);
    expect(decoded!.pcm16.byteLength).toBe(448 * 2);

    const view = new DataView(decoded!.pcm16.buffer);
    let maxErr = 0;
    for (let i = 16; i < samples.length; i++) {
      const recon = view.getInt16(i * 2, true);
      maxErr = Math.max(maxErr, Math.abs(recon - samples[i]!));
    }
    expect(maxErr).toBeLessThan(1500);
  });

  it("widens pcm16 bytes to little-endian float32 bytes", () => {
    const pcm = new Uint8Array(4);
    const view = new DataView(pcm.buffer);
    view.setInt16(0, 16384, true);
    view.setInt16(2, -16384, true);
    const f32 = pcm16BytesToFloat32Bytes(pcm);
    const fView = new DataView(f32.buffer);
    expect(fView.getFloat32(0, true)).toBeCloseTo(0.5, 4);
    expect(fView.getFloat32(4, true)).toBeCloseTo(-0.5, 4);
  });

  it("concatenates byte chunks in order", () => {
    const merged = concatBytes([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]);
    expect(Array.from(merged)).toEqual([1, 2, 3, 4, 5]);
  });

  it("splits live caption rolling prefixes for English and Japanese", () => {
    expect(
      splitLiveCaptionPrefix("Let's move the review", "Let's move the review to Thursday"),
    ).toEqual({
      committed: "Let's move the review",
      partial: "to Thursday",
    });

    expect(
      splitLiveCaptionPrefix("レビューを木曜日に", "レビューを木曜日に変更して"),
    ).toEqual({
      committed: "レビューを木曜日に",
      partial: "変更して",
    });
  });
});
