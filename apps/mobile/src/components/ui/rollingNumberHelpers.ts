import type { RollDirection } from "./RollingText";

export type RollingNumberMode = "auto" | "digits" | "whole";

export type RollingSlot =
  | { readonly kind: "static"; readonly startIndex: number; readonly text: string }
  | {
      readonly kind: "roll";
      readonly startIndex: number;
      readonly previous: string;
      readonly current: string;
    };

export interface RollingPlan {
  readonly mode: "slots" | "whole";
  readonly slots: readonly RollingSlot[];
}

const NUMBER_TOKEN_PATTERN =
  /([+-])?(?:\s*[$€£¥₩₹])?\s*(\d(?:[\d,\s\u00A0\u202F]*\d)?(?:\.\d+)?|\.\d+)/;

function resolveMagnitudeMultiplier(afterToken: string): number {
  const unitMatch = /^(\s*)([A-Za-z]+)/.exec(afterToken);
  if (!unitMatch) return 1;
  const whitespace = unitMatch[1] ?? "";
  const unit = unitMatch[2] ?? "";

  if (
    unit === "K" ||
    unit === "k" ||
    unit === "KB" ||
    unit === "kB" ||
    unit === "KiB" ||
    unit === "KHz" ||
    unit === "kHz"
  ) {
    return 1e3;
  }
  if (unit === "M" || unit === "MB" || unit === "MiB" || unit === "MHz") {
    return 1e6;
  }
  if (unit === "G" || unit === "GB" || unit === "GiB" || unit === "GHz") {
    return 1e9;
  }
  if (unit === "B" && whitespace.length === 0 && !afterToken.startsWith("B/")) {
    return 1e9;
  }
  if (unit === "T" || unit === "TB" || unit === "TiB" || unit === "THz") {
    return 1e12;
  }
  return 1;
}

/**
 * Extracts the first numeric magnitude from a formatted display string (handling currency symbols,
 * commas, unicode minus, and SI/byte/compact magnitude suffixes) for fallback roll direction.
 */
export function extractComparableNumber(formatted: string): number | null {
  if (!formatted) return null;
  const normalized = formatted.replace(/\u2212/g, "-");
  const match = NUMBER_TOKEN_PATTERN.exec(normalized);
  if (!match || !match[2]) return null;

  const sign = match[1] === "-" ? -1 : 1;
  const rawDigits = match[2].replace(/[,\s\u00A0\u202F]/g, "");
  const numeric = Number(rawDigits);
  if (!Number.isFinite(numeric)) return null;

  const afterToken = normalized.slice(match.index + match[0].length);
  const multiplier = resolveMagnitudeMultiplier(afterToken);
  return sign * numeric * multiplier;
}

/**
 * Resolves odometer roll direction: increasing numeric value rolls `"up"` (new enters from below),
 * decreasing numeric value rolls `"down"` (new enters from above), equal or non-numeric defaults `"up"`.
 */
export function resolveRollDirection(
  prevValue: number | null | undefined,
  nextValue: number | null | undefined,
  prevFormatted: string,
  nextFormatted: string,
): RollDirection {
  if (
    typeof prevValue === "number" &&
    Number.isFinite(prevValue) &&
    typeof nextValue === "number" &&
    Number.isFinite(nextValue)
  ) {
    if (nextValue > prevValue) return "up";
    if (nextValue < prevValue) return "down";
    return "up";
  }

  const prevParsed = extractComparableNumber(prevFormatted);
  const nextParsed = extractComparableNumber(nextFormatted);
  if (prevParsed !== null && nextParsed !== null) {
    if (nextParsed > prevParsed) return "up";
    if (nextParsed < prevParsed) return "down";
  }
  return "up";
}

function isAsciiDigit(char: string | undefined): boolean {
  if (!char || char.length !== 1) return false;
  const code = char.charCodeAt(0);
  return code >= 48 && code <= 57;
}

/**
 * Segments a formatted transition into static unchanged runs and contiguous changed-digit slots
 * when structure and non-digit characters match; otherwise falls back to rolling the whole string.
 */
export function computeRollingSlots(
  prev: string,
  next: string,
  mode: RollingNumberMode = "auto",
): RollingPlan {
  if (prev === next) {
    return {
      mode: "slots",
      slots: next.length > 0 ? [{ kind: "static", startIndex: 0, text: next }] : [],
    };
  }

  if (mode === "whole" || prev.length === 0 || next.length === 0 || prev.length !== next.length) {
    return {
      mode: "whole",
      slots: [{ kind: "roll", startIndex: 0, previous: prev, current: next }],
    };
  }

  let hasChangedDigit = false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (a === b) continue;
    if (isAsciiDigit(a) && isAsciiDigit(b)) {
      hasChangedDigit = true;
      continue;
    }
    return {
      mode: "whole",
      slots: [{ kind: "roll", startIndex: 0, previous: prev, current: next }],
    };
  }

  if (!hasChangedDigit) {
    return {
      mode: "whole",
      slots: [{ kind: "roll", startIndex: 0, previous: prev, current: next }],
    };
  }

  const slots: RollingSlot[] = [];
  let index = 0;
  while (index < prev.length) {
    if (prev[index] === next[index]) {
      const start = index;
      while (index < prev.length && prev[index] === next[index]) {
        index += 1;
      }
      slots.push({ kind: "static", startIndex: start, text: next.slice(start, index) });
    } else {
      const start = index;
      while (index < prev.length && prev[index] !== next[index]) {
        index += 1;
      }
      slots.push({
        kind: "roll",
        startIndex: start,
        previous: prev.slice(start, index),
        current: next.slice(start, index),
      });
    }
  }

  return { mode: "slots", slots };
}
