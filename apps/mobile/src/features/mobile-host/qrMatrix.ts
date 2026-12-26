export type QrErrorCorrectionLevel = "L" | "M";

export interface QrMatrix {
  readonly version: number;
  readonly ecLevel: QrErrorCorrectionLevel;
  readonly mask: number;
  readonly size: number;
  readonly modules: ReadonlyArray<ReadonlyArray<boolean>>;
}

interface VersionBlockSpec {
  readonly ecCodewordsPerBlock: number;
  readonly groups: ReadonlyArray<{ readonly count: number; readonly dataCodewords: number }>;
}

const ALIGNMENT_POSITIONS: ReadonlyArray<ReadonlyArray<number>> = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// ISO/IEC 18004 Table 9 specs for Versions 1-10, EC levels L and M.
const VERSION_SPECS: Record<QrErrorCorrectionLevel, ReadonlyArray<VersionBlockSpec | null>> = {
  L: [
    null,
    { ecCodewordsPerBlock: 7, groups: [{ count: 1, dataCodewords: 19 }] },
    { ecCodewordsPerBlock: 10, groups: [{ count: 1, dataCodewords: 34 }] },
    { ecCodewordsPerBlock: 15, groups: [{ count: 1, dataCodewords: 55 }] },
    { ecCodewordsPerBlock: 20, groups: [{ count: 1, dataCodewords: 80 }] },
    { ecCodewordsPerBlock: 26, groups: [{ count: 1, dataCodewords: 108 }] },
    { ecCodewordsPerBlock: 18, groups: [{ count: 2, dataCodewords: 68 }] },
    { ecCodewordsPerBlock: 20, groups: [{ count: 2, dataCodewords: 78 }] },
    { ecCodewordsPerBlock: 24, groups: [{ count: 2, dataCodewords: 97 }] },
    { ecCodewordsPerBlock: 30, groups: [{ count: 2, dataCodewords: 116 }] },
    {
      ecCodewordsPerBlock: 18,
      groups: [
        { count: 2, dataCodewords: 68 },
        { count: 2, dataCodewords: 69 },
      ],
    },
  ],
  M: [
    null,
    { ecCodewordsPerBlock: 10, groups: [{ count: 1, dataCodewords: 16 }] },
    { ecCodewordsPerBlock: 16, groups: [{ count: 1, dataCodewords: 28 }] },
    { ecCodewordsPerBlock: 26, groups: [{ count: 1, dataCodewords: 44 }] },
    { ecCodewordsPerBlock: 18, groups: [{ count: 2, dataCodewords: 32 }] },
    { ecCodewordsPerBlock: 24, groups: [{ count: 2, dataCodewords: 43 }] },
    { ecCodewordsPerBlock: 16, groups: [{ count: 4, dataCodewords: 27 }] },
    { ecCodewordsPerBlock: 18, groups: [{ count: 4, dataCodewords: 31 }] },
    {
      ecCodewordsPerBlock: 22,
      groups: [
        { count: 2, dataCodewords: 38 },
        { count: 2, dataCodewords: 39 },
      ],
    },
    {
      ecCodewordsPerBlock: 22,
      groups: [
        { count: 3, dataCodewords: 36 },
        { count: 2, dataCodewords: 37 },
      ],
    },
    {
      ecCodewordsPerBlock: 26,
      groups: [
        { count: 4, dataCodewords: 43 },
        { count: 1, dataCodewords: 44 },
      ],
    },
  ],
};

const MAX_VERSION = 10;
const EC_LEVEL_FORMAT_BITS: Record<QrErrorCorrectionLevel, number> = {
  L: 0b01,
  M: 0b00,
};

// GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1).
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let value = 1;
  for (let exp = 0; exp < 255; exp += 1) {
    GF_EXP[exp] = value;
    GF_EXP[exp + 255] = value;
    GF_LOG[value] = exp;
    value <<= 1;
    if ((value & 0x100) !== 0) {
      value ^= 0x11d;
    }
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function reedSolomonGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, root);
    }
    poly = next;
  }
  return poly;
}

function reedSolomonRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const generator = reedSolomonGenerator(ecCount);
  const remainder = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i]! ^ remainder[0]!;
    remainder.copyWithin(0, 1);
    remainder[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        remainder[j] = remainder[j]! ^ gfMul(generator[j + 1]!, factor);
      }
    }
  }
  return remainder;
}

function totalDataCodewords(spec: VersionBlockSpec): number {
  let sum = 0;
  for (const group of spec.groups) {
    sum += group.count * group.dataCodewords;
  }
  return sum;
}

function selectVersion(byteLength: number, ecLevel: QrErrorCorrectionLevel): number {
  for (let version = 1; version <= MAX_VERSION; version += 1) {
    const spec = VERSION_SPECS[ecLevel][version]!;
    const countBits = version <= 9 ? 8 : 16;
    const requiredBits = 4 + countBits + byteLength * 8;
    const capacityBits = totalDataCodewords(spec) * 8;
    if (requiredBits <= capacityBits) {
      return version;
    }
  }
  throw new Error(
    `Input of ${byteLength} bytes exceeds QR Code Version ${MAX_VERSION} capacity at level ${ecLevel}.`,
  );
}

function encodeDataCodewords(
  bytes: Uint8Array,
  version: number,
  capacityBytes: number,
): Uint8Array {
  const bits: Array<number> = [];
  const pushBits = (value: number, bitLength: number): void => {
    for (let shift = bitLength - 1; shift >= 0; shift -= 1) {
      bits.push((value >>> shift) & 1);
    }
  };

  // Byte mode indicator (0100)
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i]!, 8);
  }

  const capacityBits = capacityBytes * 8;
  const terminatorLength = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminatorLength);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const out = new Uint8Array(capacityBytes);
  const dataByteCount = bits.length / 8;
  for (let i = 0; i < dataByteCount; i += 1) {
    let byte = 0;
    for (let bit = 0; bit < 8; bit += 1) {
      byte = (byte << 1) | bits[i * 8 + bit]!;
    }
    out[i] = byte;
  }

  let padToggle = 0;
  for (let i = dataByteCount; i < capacityBytes; i += 1) {
    out[i] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }
  return out;
}

function buildFinalCodewords(data: Uint8Array, spec: VersionBlockSpec): Uint8Array {
  const dataBlocks: Array<Uint8Array> = [];
  const ecBlocks: Array<Uint8Array> = [];
  let offset = 0;
  let maxDataLength = 0;

  for (const group of spec.groups) {
    for (let i = 0; i < group.count; i += 1) {
      const block = data.slice(offset, offset + group.dataCodewords);
      offset += group.dataCodewords;
      dataBlocks.push(block);
      ecBlocks.push(reedSolomonRemainder(block, spec.ecCodewordsPerBlock));
      if (block.length > maxDataLength) {
        maxDataLength = block.length;
      }
    }
  }

  const totalLength = data.length + dataBlocks.length * spec.ecCodewordsPerBlock;
  const result = new Uint8Array(totalLength);
  let cursor = 0;

  for (let col = 0; col < maxDataLength; col += 1) {
    for (const block of dataBlocks) {
      if (col < block.length) {
        result[cursor] = block[col]!;
        cursor += 1;
      }
    }
  }

  for (let col = 0; col < spec.ecCodewordsPerBlock; col += 1) {
    for (const ec of ecBlocks) {
      result[cursor] = ec[col]!;
      cursor += 1;
    }
  }

  return result;
}

function createFunctionGrid(version: number): {
  readonly size: number;
  readonly modules: Array<Array<boolean>>;
  readonly isFunction: Array<Array<boolean>>;
} {
  const size = 17 + version * 4;
  const modules: Array<Array<boolean>> = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );
  const isFunction: Array<Array<boolean>> = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );

  const setFunctionModule = (row: number, col: number, dark: boolean): void => {
    if (row < 0 || row >= size || col < 0 || col >= size) return;
    modules[row]![col] = dark;
    isFunction[row]![col] = true;
  };

  const drawFinder = (centerRow: number, centerCol: number): void => {
    for (let dr = -4; dr <= 4; dr += 1) {
      for (let dc = -4; dc <= 4; dc += 1) {
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        const dark = dist !== 2 && dist !== 4;
        setFunctionModule(centerRow + dr, centerCol + dc, dark);
      }
    }
  };

  drawFinder(3, 3);
  drawFinder(3, size - 4);
  drawFinder(size - 4, 3);

  // Timing patterns
  for (let i = 0; i < size; i += 1) {
    if (!isFunction[6]![i]) setFunctionModule(6, i, i % 2 === 0);
    if (!isFunction[i]![6]) setFunctionModule(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = ALIGNMENT_POSITIONS[version]!;
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0);
      if (isCorner) continue;
      const cr = centers[i]!;
      const cc = centers[j]!;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunctionModule(cr + dr, cc + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format information areas and dark module.
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunctionModule(8, i, false);
      setFunctionModule(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFunctionModule(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i += 1) {
    setFunctionModule(size - 1 - i, 8, false);
  }
  setFunctionModule(size - 8, 8, true);

  // Version information for versions >= 7.
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunctionModule(a, b, dark);
      setFunctionModule(b, a, dark);
    }
  }

  return { size, modules, isFunction };
}

function drawCodewords(
  modules: Array<Array<boolean>>,
  isFunction: ReadonlyArray<ReadonlyArray<boolean>>,
  codewords: Uint8Array,
): void {
  const size = modules.length;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row]![col]!) {
          let dark = false;
          if (bitIndex < totalBits) {
            dark = ((codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1) !== 0;
            bitIndex += 1;
          }
          modules[row]![col] = dark;
        }
      }
    }
  }
}

function shouldMask(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function computeFormatBits(ecLevel: QrErrorCorrectionLevel, mask: number): number {
  const data = (EC_LEVEL_FORMAT_BITS[ecLevel] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i += 1) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function writeFormatBits(
  modules: Array<Array<boolean>>,
  ecLevel: QrErrorCorrectionLevel,
  mask: number,
): void {
  const size = modules.length;
  const bits = computeFormatBits(ecLevel, mask);

  // Copy 1: around top-left finder
  for (let i = 0; i <= 5; i += 1) {
    modules[8]![i] = ((bits >>> (14 - i)) & 1) !== 0;
  }
  modules[8]![7] = ((bits >>> 8) & 1) !== 0;
  modules[8]![8] = ((bits >>> 7) & 1) !== 0;
  modules[7]![8] = ((bits >>> 6) & 1) !== 0;
  for (let i = 9; i < 15; i += 1) {
    modules[14 - i]![8] = ((bits >>> (14 - i)) & 1) !== 0;
  }

  // Copy 2: bottom-left and top-right
  for (let i = 0; i < 7; i += 1) {
    modules[size - 1 - i]![8] = ((bits >>> (14 - i)) & 1) !== 0;
  }
  for (let i = 7; i < 15; i += 1) {
    modules[8]![size - 15 + i] = ((bits >>> (14 - i)) & 1) !== 0;
  }
}

function applyMaskAndFormat(
  baseModules: ReadonlyArray<ReadonlyArray<boolean>>,
  isFunction: ReadonlyArray<ReadonlyArray<boolean>>,
  ecLevel: QrErrorCorrectionLevel,
  mask: number,
): Array<Array<boolean>> {
  const masked: Array<Array<boolean>> = baseModules.map((row, r) =>
    row.map((cell, c) => (!isFunction[r]![c]! && shouldMask(mask, r, c) ? !cell : cell)),
  );
  writeFormatBits(masked, ecLevel, mask);
  return masked;
}

function evaluatePenalty(modules: ReadonlyArray<ReadonlyArray<boolean>>): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: adjacent modules in row/column with same color
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r]![0]!;
    let runLength = 1;
    for (let c = 1; c < size; c += 1) {
      const cell = modules[r]![c]!;
      if (cell === runColor) {
        runLength += 1;
      } else {
        if (runLength >= 5) penalty += 3 + (runLength - 5);
        runColor = cell;
        runLength = 1;
      }
    }
    if (runLength >= 5) penalty += 3 + (runLength - 5);
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0]![c]!;
    let runLength = 1;
    for (let r = 1; r < size; r += 1) {
      const cell = modules[r]![c]!;
      if (cell === runColor) {
        runLength += 1;
      } else {
        if (runLength >= 5) penalty += 3 + (runLength - 5);
        runColor = cell;
        runLength = 1;
      }
    }
    if (runLength >= 5) penalty += 3 + (runLength - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const color = modules[r]![c]!;
      const right = modules[r]![c + 1]!;
      const bottom = modules[r + 1]![c]!;
      const diag = modules[r + 1]![c + 1]!;
      if (right === color && bottom === color && diag === color) {
        penalty += 3;
      }
    }
  }

  // Rule 3: finder-like patterns 1:1:3:1:1 with 4 light modules on either side
  const isPattern = (line: ReadonlyArray<boolean>, start: number): boolean => {
    const a =
      line[start]! &&
      !line[start + 1]! &&
      line[start + 2]! &&
      line[start + 3]! &&
      line[start + 4]! &&
      !line[start + 5]! &&
      line[start + 6]! &&
      !line[start + 7]! &&
      !line[start + 8]! &&
      !line[start + 9]! &&
      !line[start + 10]!;
    const b =
      !line[start]! &&
      !line[start + 1]! &&
      !line[start + 2]! &&
      !line[start + 3]! &&
      line[start + 4]! &&
      !line[start + 5]! &&
      line[start + 6]! &&
      line[start + 7]! &&
      line[start + 8]! &&
      !line[start + 9]! &&
      line[start + 10]!;
    return a || b;
  };
  for (let r = 0; r < size; r += 1) {
    const row = modules[r]!;
    for (let c = 0; c <= size - 11; c += 1) {
      if (isPattern(row, c)) penalty += 40;
    }
  }
  for (let c = 0; c < size; c += 1) {
    const col: Array<boolean> = [];
    for (let r = 0; r < size; r += 1) col.push(modules[r]![c]!);
    for (let r = 0; r <= size - 11; r += 1) {
      if (isPattern(col, r)) penalty += 40;
    }
  }

  // Rule 4: balance of dark modules
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r]![c]!) darkCount += 1;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

function encodeUtf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder === "function") {
    return new TextEncoder().encode(text);
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let codePoint = text.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = ((codePoint - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (codePoint <= 0x7f) {
      out.push(codePoint);
    } else if (codePoint <= 0x7ff) {
      out.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint <= 0xffff) {
      out.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      out.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

export function encodeQrMatrix(
  text: string,
  options?: { readonly ecLevel?: QrErrorCorrectionLevel | undefined },
): QrMatrix {
  const ecLevel: QrErrorCorrectionLevel = options?.ecLevel ?? "M";
  const bytes = encodeUtf8Bytes(text);
  const version = selectVersion(bytes.length, ecLevel);
  const spec = VERSION_SPECS[ecLevel][version]!;
  const dataCodewords = encodeDataCodewords(bytes, version, totalDataCodewords(spec));
  const finalCodewords = buildFinalCodewords(dataCodewords, spec);

  const { size, modules, isFunction } = createFunctionGrid(version);
  drawCodewords(modules, isFunction, finalCodewords);

  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestModules: Array<Array<boolean>> = modules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMaskAndFormat(modules, isFunction, ecLevel, mask);
    const penalty = evaluatePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return {
    version,
    ecLevel,
    mask: bestMask,
    size,
    modules: bestModules,
  };
}
