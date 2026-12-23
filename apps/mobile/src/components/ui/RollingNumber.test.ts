import { describe, expect, it } from "vite-plus/test";

import {
  computeRollingSlots,
  extractComparableNumber,
  resolveRollDirection,
} from "./rollingNumberHelpers";

describe("RollingNumber helpers", () => {
  describe("extractComparableNumber", () => {
    it("parses currency, comma-separated numbers, decimals, and signed values", () => {
      expect(extractComparableNumber("$16,162.79")).toBeCloseTo(16162.79, 5);
      expect(extractComparableNumber("-$12.50")).toBeCloseTo(-12.5, 5);
      expect(extractComparableNumber("\u221242.5%")).toBeCloseTo(-42.5, 5);
      expect(extractComparableNumber("97% left")).toBe(97);
      expect(extractComparableNumber("42%")).toBe(42);
      expect(extractComparableNumber("14d")).toBe(14);
      expect(extractComparableNumber("3 / 40")).toBe(3);
    });

    it("applies compact, byte, and frequency unit multipliers accurately", () => {
      expect(extractComparableNumber("980K")).toBe(980_000);
      expect(extractComparableNumber("1.2M")).toBe(1_200_000);
      expect(extractComparableNumber("1.5B")).toBe(1_500_000_000);
      expect(extractComparableNumber("500 B")).toBe(500);
      expect(extractComparableNumber("980 KB/s")).toBe(980_000);
      expect(extractComparableNumber("1.2 MB/s")).toBe(1_200_000);
      expect(extractComparableNumber("3.45 GHz")).toBeCloseTo(3_450_000_000, 0);
      expect(extractComparableNumber("950 MHz")).toBe(950_000_000);
    });

    it("returns null for non-numeric placeholders", () => {
      expect(extractComparableNumber("Unpriced")).toBeNull();
      expect(extractComparableNumber("-")).toBeNull();
      expect(extractComparableNumber("")).toBeNull();
    });
  });

  describe("resolveRollDirection", () => {
    it("uses explicit finite numeric values when both are provided", () => {
      expect(resolveRollDirection(10, 12, "10%", "12%")).toBe("up");
      expect(resolveRollDirection(12, 10, "12%", "10%")).toBe("down");
      expect(resolveRollDirection(10, 10, "10%", "10%")).toBe("up");
      expect(resolveRollDirection(0, -1, "0", "-1")).toBe("down");
    });

    it("falls back to parsing formatted strings when numeric values are missing or non-finite", () => {
      expect(resolveRollDirection(undefined, undefined, "$16,162.79", "$16,163.04")).toBe("up");
      expect(resolveRollDirection(null, null, "97% left", "96% left")).toBe("down");
      expect(resolveRollDirection(Number.NaN, 10, "980 KB/s", "1.2 MB/s")).toBe("up");
      expect(resolveRollDirection(undefined, undefined, "3.45 GHz", "950 MHz")).toBe("down");
      expect(resolveRollDirection(undefined, undefined, "Unpriced", "$4.50")).toBe("up");
    });
  });

  describe("computeRollingSlots", () => {
    it("isolates only changed digit runs when structure and non-digits match", () => {
      expect(computeRollingSlots("41%", "42%")).toEqual({
        mode: "slots",
        slots: [
          { kind: "static", startIndex: 0, text: "4" },
          { kind: "roll", startIndex: 1, previous: "1", current: "2" },
          { kind: "static", startIndex: 2, text: "%" },
        ],
      });

      expect(computeRollingSlots("$16,162.79", "$16,163.04")).toEqual({
        mode: "slots",
        slots: [
          { kind: "static", startIndex: 0, text: "$16,16" },
          { kind: "roll", startIndex: 6, previous: "2", current: "3" },
          { kind: "static", startIndex: 7, text: "." },
          { kind: "roll", startIndex: 8, previous: "79", current: "04" },
        ],
      });

      expect(computeRollingSlots("97% left", "96% left")).toEqual({
        mode: "slots",
        slots: [
          { kind: "static", startIndex: 0, text: "9" },
          { kind: "roll", startIndex: 1, previous: "7", current: "6" },
          { kind: "static", startIndex: 2, text: "% left" },
        ],
      });
    });

    it("falls back to whole-string roll when length, units, or non-digit characters change", () => {
      expect(computeRollingSlots("99%", "100%")).toEqual({
        mode: "whole",
        slots: [{ kind: "roll", startIndex: 0, previous: "99%", current: "100%" }],
      });

      expect(computeRollingSlots("980 KB/s", "1.2 MB/s")).toEqual({
        mode: "whole",
        slots: [{ kind: "roll", startIndex: 0, previous: "980 KB/s", current: "1.2 MB/s" }],
      });

      expect(computeRollingSlots("Unpriced", "$4.50")).toEqual({
        mode: "whole",
        slots: [{ kind: "roll", startIndex: 0, previous: "Unpriced", current: "$4.50" }],
      });

      expect(computeRollingSlots("42% used", "58% left")).toEqual({
        mode: "whole",
        slots: [{ kind: "roll", startIndex: 0, previous: "42% used", current: "58% left" }],
      });
    });

    it("honors explicit whole mode and handles identical strings cleanly", () => {
      expect(computeRollingSlots("41%", "42%", "whole")).toEqual({
        mode: "whole",
        slots: [{ kind: "roll", startIndex: 0, previous: "41%", current: "42%" }],
      });

      expect(computeRollingSlots("42%", "42%")).toEqual({
        mode: "slots",
        slots: [{ kind: "static", startIndex: 0, text: "42%" }],
      });
    });
  });
});
