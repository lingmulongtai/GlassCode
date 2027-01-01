import { describe, expect, it } from "vite-plus/test";

import {
  buildOrbContourPath,
  DEFAULT_THREEBOT_APPEARANCE,
  parseAppearanceFromPrompt,
  sanitizeThreebotAppearance,
  THREEBOT_EXPRESSION_PRESETS,
  THREEBOT_SKIN_PRESETS,
} from "./threebotAppearance";

describe("threebotAppearance", () => {
  it("exposes all 8 skins and 24 expressions cleanly", () => {
    expect(THREEBOT_SKIN_PRESETS).toHaveLength(8);
    expect(THREEBOT_EXPRESSION_PRESETS).toHaveLength(24);
  });

  it("sanitizes stored appearance specs and ignores unknown fields", () => {
    expect(sanitizeThreebotAppearance(null)).toBeUndefined();
    expect(
      sanitizeThreebotAppearance({
        version: 1,
        skin: "misty",
        ears: "cat_soft",
        defaultExpression: "cat_purr",
        physics: "droplet_magnet",
      }),
    ).toEqual({
      version: 1,
      skin: "misty",
      ears: "cat_soft",
      defaultExpression: "cat_purr",
      physics: "droplet_magnet",
    });
    expect(
      sanitizeThreebotAppearance({
        skin: "invalid-skin",
        ears: "invalid-ears",
        defaultExpression: "unknown",
      }),
    ).toEqual({
      version: 1,
      skin: "violet",
      ears: "none",
    });
  });

  it("generates distinct closed organic contours for round, soft cat ears, and drooping ears", () => {
    const round = buildOrbContourPath({ ears: "none" });
    const soft = buildOrbContourPath({ ears: "cat_soft" });
    const droop = buildOrbContourPath({ ears: "cat_droop" });

    expect(round.startsWith("M")).toBe(true);
    expect(round.endsWith("Z")).toBe(true);
    expect(soft).not.toBe(round);
    expect(droop).not.toBe(soft);
  });

  it("parses Japanese and English conversational look requests into appearance updates", () => {
    expect(parseAppearanceFromPrompt("眠そうな猫耳にして", DEFAULT_THREEBOT_APPEARANCE)).toEqual({
      version: 1,
      skin: "violet",
      ears: "cat_soft",
      defaultExpression: "sleepy",
      physics: "droplet_magnet",
    });

    expect(
      parseAppearanceFromPrompt("オーロラ水滴でびっくり", DEFAULT_THREEBOT_APPEARANCE),
    ).toEqual({
      version: 1,
      skin: "aurora",
      ears: "none",
      defaultExpression: "surprised",
      physics: "droplet_magnet",
    });

    expect(parseAppearanceFromPrompt("霧の猫っぽくして", DEFAULT_THREEBOT_APPEARANCE)).toEqual({
      version: 1,
      skin: "misty",
      ears: "cat_soft",
      defaultExpression: "cat_alert",
      physics: "droplet_magnet",
    });

    expect(parseAppearanceFromPrompt("glass focused", DEFAULT_THREEBOT_APPEARANCE)).toEqual({
      version: 1,
      skin: "glass",
      ears: "none",
      defaultExpression: "focused",
      physics: "droplet_magnet",
    });

    expect(parseAppearanceFromPrompt("   ", DEFAULT_THREEBOT_APPEARANCE)).toBeNull();
    expect(parseAppearanceFromPrompt("unrelated phrase", DEFAULT_THREEBOT_APPEARANCE)).toBeNull();
  });
});
