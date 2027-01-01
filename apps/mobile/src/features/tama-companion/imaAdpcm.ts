// Self-synchronizing IMA/DVI 4-bit ADPCM packet decoder matching Tama3code firmware/src/adpcm.h.

const IMA_INDEX_TABLE = new Int8Array([
  -1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8,
]);

const IMA_STEP_TABLE = new Int16Array([
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73,
  80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494,
  544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499,
  2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
]);

export interface DecodedImaAudioPacket {
  readonly sessionId: number;
  readonly seq: number;
  /** Little-endian signed 16-bit 16 kHz mono PCM bytes. */
  readonly pcm16: Uint8Array;
}

const B64_LOOKUP = (() => {
  const table = new Uint8Array(256);
  table.fill(255);
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < chars.length; i++) {
    table[chars.charCodeAt(i)] = i;
  }
  return table;
})();

export function decodeBase64ToBytes(input: string): Uint8Array {
  const clean = input.replace(/[^A-Za-z0-9+/=]/g, "");
  const len = clean.length;
  if (len === 0) return new Uint8Array(0);
  const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const outLen = Math.max(0, Math.floor((len * 3) / 4) - pad);
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < len; i += 4) {
    const a = B64_LOOKUP[clean.charCodeAt(i)] ?? 0;
    const b = B64_LOOKUP[clean.charCodeAt(i + 1)] ?? 0;
    const c = B64_LOOKUP[clean.charCodeAt(i + 2)] ?? 0;
    const d = B64_LOOKUP[clean.charCodeAt(i + 3)] ?? 0;
    const triple = (a << 18) | (b << 12) | ((c & 63) << 6) | (d & 63);
    if (outIdx < outLen) out[outIdx++] = (triple >> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (triple >> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = triple & 0xff;
  }
  return out;
}

export function decodeImaAdpcmPacket(packet: Uint8Array): DecodedImaAudioPacket | null {
  if (packet.byteLength < 9) return null;
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const sessionId = view.getUint16(0, true);
  const seq = view.getUint16(2, true);
  let predictor = view.getInt16(4, true);
  let stepIndex = Math.max(0, Math.min(88, view.getUint8(6)));

  const nibbleBytes = packet.byteLength - 8;
  const sampleCount = nibbleBytes * 2;
  const pcm16 = new Uint8Array(sampleCount * 2);
  const outView = new DataView(pcm16.buffer);

  let sampleIdx = 0;
  for (let i = 0; i < nibbleBytes; i++) {
    const byte = packet[8 + i]!;
    for (let half = 0; half < 2; half++) {
      const nibble = half === 0 ? byte & 0x0f : (byte >> 4) & 0x0f;
      const step = IMA_STEP_TABLE[stepIndex]!;
      let vpdiff = step >> 3;
      if (nibble & 4) vpdiff += step;
      if (nibble & 2) vpdiff += step >> 1;
      if (nibble & 1) vpdiff += step >> 2;

      if (nibble & 8) predictor -= vpdiff;
      else predictor += vpdiff;
      if (predictor > 32767) predictor = 32767;
      else if (predictor < -32768) predictor = -32768;

      stepIndex += IMA_INDEX_TABLE[nibble]!;
      if (stepIndex < 0) stepIndex = 0;
      else if (stepIndex > 88) stepIndex = 88;

      outView.setInt16(sampleIdx * 2, predictor, true);
      sampleIdx += 1;
    }
  }

  return { sessionId, seq, pcm16 };
}

export function pcm16BytesToFloat32Bytes(pcm16: Uint8Array): Uint8Array {
  const sampleCount = Math.floor(pcm16.byteLength / 2);
  const inView = new DataView(pcm16.buffer, pcm16.byteOffset, sampleCount * 2);
  const out = new Uint8Array(sampleCount * 4);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < sampleCount; i++) {
    outView.setFloat32(i * 4, inView.getInt16(i * 2, true) / 32768, true);
  }
  return out;
}

export function concatBytes(chunks: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Splits a live rolling transcript into stable committed prefix + soft tentative suffix
 * when using periodic non-streaming PCM transcription fallback.
 */
export function splitLiveCaptionPrefix(
  prevFull: string,
  nextFull: string,
): { readonly committed: string; readonly partial: string } {
  const next = nextFull.trim();
  if (!next) return { committed: "", partial: "" };
  const prev = prevFull.trim();
  if (!prev) {
    return { committed: "", partial: next };
  }
  const hasSpaces = /\s/.test(next);
  if (hasSpaces) {
    const prevWords = prev.split(/\s+/);
    const nextWords = next.split(/\s+/);
    let common = 0;
    const maxCommon = Math.min(prevWords.length, Math.max(0, nextWords.length - 1));
    while (common < maxCommon && prevWords[common] === nextWords[common]) {
      common += 1;
    }
    return {
      committed: nextWords.slice(0, common).join(" "),
      partial: nextWords.slice(common).join(" "),
    };
  }
  // CJK / space-less text: match character prefix and keep the trailing few chars tentative.
  const prevChars = [...prev];
  const nextChars = [...next];
  let common = 0;
  const maxCommon = Math.min(prevChars.length, Math.max(0, nextChars.length - 2));
  while (common < maxCommon && prevChars[common] === nextChars[common]) {
    common += 1;
  }
  return {
    committed: nextChars.slice(0, common).join(""),
    partial: nextChars.slice(common).join(""),
  };
}
