import { describe, expect, it } from "vite-plus/test";

import {
  CAPTAIN_QUICK_REPLY_PRESETS,
  computeCaptainAuraIntensity,
  isInQuietHours,
  parseThreebotPairingPayload,
  resolveCaptainWaveState,
  resolveEscalationLevel,
  sanitizeThreebotQuietHours,
} from "./threebotCaptains";

describe("threebotCaptains", () => {
  it("evaluates overnight and daytime quiet hours windows accurately", () => {
    const overnight = { enabled: true, startHour: 23, endHour: 7 };
    expect(isInQuietHours(overnight, new Date("2027-01-01T23:30:00"))).toBe(true);
    expect(isInQuietHours(overnight, new Date("2027-01-02T03:00:00"))).toBe(true);
    expect(isInQuietHours(overnight, new Date("2027-01-02T07:00:00"))).toBe(false);
    expect(isInQuietHours(overnight, new Date("2027-01-02T14:00:00"))).toBe(false);
    expect(isInQuietHours({ ...overnight, enabled: false }, new Date("2027-01-02T02:00:00"))).toBe(
      false,
    );

    const daytime = { enabled: true, startHour: 13, endHour: 15 };
    expect(isInQuietHours(daytime, new Date("2027-01-01T14:00:00"))).toBe(true);
    expect(isInQuietHours(daytime, new Date("2027-01-01T16:00:00"))).toBe(false);
  });

  it("escalates pending alerts along the Silent Escalation Ladder", () => {
    expect(
      resolveEscalationLevel({ pendingMinutes: 0, isDestructive: false, quietHoursActive: false }),
    ).toBe("silent");
    expect(
      resolveEscalationLevel({ pendingMinutes: 2, isDestructive: false, quietHoursActive: false }),
    ).toBe("badge");
    expect(
      resolveEscalationLevel({ pendingMinutes: 6, isDestructive: false, quietHoursActive: false }),
    ).toBe("nudge");
    expect(
      resolveEscalationLevel({ pendingMinutes: 20, isDestructive: false, quietHoursActive: false }),
    ).toBe("urgent");
    expect(
      resolveEscalationLevel({ pendingMinutes: 2, isDestructive: true, quietHoursActive: false }),
    ).toBe("urgent");
    expect(
      resolveEscalationLevel({ pendingMinutes: 20, isDestructive: false, quietHoursActive: true }),
    ).toBe("badge");
    expect(
      resolveEscalationLevel({ pendingMinutes: 2, isDestructive: true, quietHoursActive: true }),
    ).toBe("nudge");
  });

  it("computes Captain wave states and aura intensity from workload", () => {
    expect(
      resolveCaptainWaveState({
        activity: "idle",
        activeThreadCount: 0,
        quietHoursActive: true,
      }),
    ).toBe("dozing");
    expect(
      resolveCaptainWaveState({
        activity: "idle",
        activeThreadCount: 0,
        quietHoursActive: false,
        recentlyCompleted: true,
      }),
    ).toBe("waving");
    expect(
      resolveCaptainWaveState({
        activity: "working",
        activeThreadCount: 2,
        quietHoursActive: true,
      }),
    ).toBe("working");
    expect(
      resolveCaptainWaveState({
        activity: "needs_you",
        activeThreadCount: 0,
        quietHoursActive: true,
      }),
    ).toBe("alert");

    expect(computeCaptainAuraIntensity(0, "idle")).toBeLessThan(
      computeCaptainAuraIntensity(2, "working"),
    );
    expect(computeCaptainAuraIntensity(0, "needs_you")).toBe(1);
    expect(CAPTAIN_QUICK_REPLY_PRESETS).toHaveLength(4);
  });

  it("parses QR pairing payloads in JSON, custom URI, and direct URL forms", () => {
    expect(
      parseThreebotPairingPayload(
        JSON.stringify({
          url: "https://oap16.tail123.ts.net:8444/",
          password: "secret",
          label: "OAP16",
        }),
      ),
    ).toEqual({
      url: "https://oap16.tail123.ts.net:8444",
      password: "secret",
      label: "OAP16",
    });

    expect(
      parseThreebotPairingPayload(
        "threebot://pair?url=https%3A%2F%2Fmac.tail123.ts.net%3A8444&token=abc&label=OMBP",
      ),
    ).toEqual({
      url: "https://mac.tail123.ts.net:8444",
      password: "abc",
      label: "OMBP",
    });

    expect(parseThreebotPairingPayload("https://oap16.tail123.ts.net:8444?token=xyz")).toEqual({
      url: "https://oap16.tail123.ts.net:8444",
      password: "xyz",
    });

    expect(parseThreebotPairingPayload("ftp://bad-scheme")).toBeNull();
    expect(sanitizeThreebotQuietHours({ enabled: true, startHour: 25, endHour: -3 })).toEqual({
      enabled: true,
      startHour: 23,
      endHour: 0,
    });
  });
});
