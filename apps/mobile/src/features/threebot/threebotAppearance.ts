import { msg, type Msg } from "gt-react-native";

export type ThreebotSkinId =
  | "violet"
  | "aurora"
  | "misty"
  | "jelly"
  | "disco"
  | "plush"
  | "glass"
  | "candy";

export type ThreebotEarStyle = "none" | "cat_soft" | "cat_droop";

export type ThreebotPhysicsStyle = "droplet_magnet" | "bouncy" | "calm";

export type ThreebotExpressionId =
  | "neutral"
  | "happy"
  | "wink"
  | "thinking"
  | "curious"
  | "surprised"
  | "needs_you"
  | "sleepy"
  | "excited"
  | "smug"
  | "dizzy"
  | "shy"
  | "cat_cozy"
  | "cat_alert"
  | "cat_mischief"
  | "cat_pout"
  | "cat_purr"
  | "misty_gaze"
  | "deadpan"
  | "cheeky"
  | "sad"
  | "overloaded"
  | "focused"
  | "love";

export interface ThreebotAppearanceSpec {
  readonly version: 1;
  readonly skin: ThreebotSkinId;
  readonly ears: ThreebotEarStyle;
  readonly defaultExpression?: ThreebotExpressionId;
  readonly physics?: ThreebotPhysicsStyle;
}

export interface ThreebotSkinPreset {
  readonly id: ThreebotSkinId;
  readonly label: string | Msg;
  readonly swatchColors: readonly [string, string];
  readonly eyeColor: string;
  readonly auraColor: string;
  readonly catDefault: boolean;
}

export interface ThreebotExpressionPreset {
  readonly id: ThreebotExpressionId;
  readonly label: string | Msg;
  readonly useCatEars: boolean;
  readonly flatEars?: boolean;
  readonly blush?: boolean;
  readonly warmRim?: boolean;
  readonly gaze: readonly [number, number];
}

export const THREEBOT_SKIN_PRESETS: readonly ThreebotSkinPreset[] = [
  {
    id: "violet",
    label: msg("Violet Glow"),
    swatchColors: ["#5B3FFF", "#C7B8FF"],
    eyeColor: "#FFFFFF",
    auraColor: "#6C4FFF",
    catDefault: false,
  },
  {
    id: "aurora",
    label: msg("Pearl Aurora"),
    swatchColors: ["#F8C2FF", "#88F5FF"],
    eyeColor: "#141326",
    auraColor: "#A68CFF",
    catDefault: false,
  },
  {
    id: "misty",
    label: msg("Misty Cat"),
    swatchColors: ["#334D74", "#E2B07D"],
    eyeColor: "#FFFFFF",
    auraColor: "#92A6E0",
    catDefault: true,
  },
  {
    id: "jelly",
    label: msg("Emerald Jelly"),
    swatchColors: ["#17C964", "#8DFFBE"],
    eyeColor: "#0A2417",
    auraColor: "#1CD778",
    catDefault: false,
  },
  {
    id: "disco",
    label: msg("Mirror Disco"),
    swatchColors: ["#E4EAFF", "#68729D"],
    eyeColor: "#0C0E1A",
    auraColor: "#C3D2FF",
    catDefault: false,
  },
  {
    id: "plush",
    label: msg("Cozy Plush"),
    swatchColors: ["#FF8CB3", "#FFD0DE"],
    eyeColor: "#23121B",
    auraColor: "#FF8EB8",
    catDefault: false,
  },
  {
    id: "glass",
    label: msg("Liquid Glass"),
    swatchColors: ["#0D1428", "#6E9BFF"],
    eyeColor: "#EAF3FF",
    auraColor: "#6898FF",
    catDefault: false,
  },
  {
    id: "candy",
    label: msg("Candy Swirl"),
    swatchColors: ["#FF5E7E", "#FFF3F6"],
    eyeColor: "#1D1018",
    auraColor: "#FF7094",
    catDefault: false,
  },
];

export const THREEBOT_EXPRESSION_PRESETS: readonly ThreebotExpressionPreset[] = [
  // Core 12
  { id: "neutral", label: msg("Neutral"), useCatEars: false, gaze: [-0.14, -0.04] },
  { id: "happy", label: msg("Happy"), useCatEars: false, gaze: [0, -0.02] },
  { id: "wink", label: msg("Wink"), useCatEars: false, gaze: [-0.06, -0.02] },
  { id: "thinking", label: msg("Thinking"), useCatEars: false, gaze: [0.22, -0.2] },
  { id: "curious", label: msg("Curious"), useCatEars: false, gaze: [0.14, -0.04] },
  { id: "surprised", label: msg("Surprised"), useCatEars: false, gaze: [0, -0.06] },
  { id: "needs_you", label: msg("Needs You"), useCatEars: false, gaze: [0, -0.14], warmRim: true },
  { id: "sleepy", label: msg("Sleepy"), useCatEars: false, gaze: [0, 0.08] },
  { id: "excited", label: msg("Excited"), useCatEars: false, gaze: [0, -0.02] },
  { id: "smug", label: msg("Smug"), useCatEars: false, gaze: [0.12, 0] },
  { id: "dizzy", label: msg("Dizzy"), useCatEars: false, gaze: [0, 0] },
  { id: "shy", label: msg("Shy"), useCatEars: false, gaze: [0, 0.06], blush: true },
  // Playful & Cat 12
  { id: "cat_cozy", label: msg("Cat Cozy"), useCatEars: true, gaze: [0, 0.04] },
  { id: "cat_alert", label: msg("Cat Alert"), useCatEars: true, gaze: [0, -0.04] },
  { id: "cat_mischief", label: msg("Cat Mischief"), useCatEars: true, gaze: [0.06, 0] },
  { id: "cat_pout", label: msg("Cat Pout"), useCatEars: true, flatEars: true, gaze: [0, 0.04] },
  { id: "cat_purr", label: msg("Cat Purr"), useCatEars: true, gaze: [0, 0.02], blush: true },
  { id: "misty_gaze", label: msg("Misty Gaze"), useCatEars: true, gaze: [0, -0.04] },
  { id: "deadpan", label: msg("Deadpan"), useCatEars: false, gaze: [0, 0.02] },
  { id: "cheeky", label: msg("Cheeky"), useCatEars: false, gaze: [-0.08, 0] },
  { id: "sad", label: msg("Sad"), useCatEars: false, gaze: [0, 0.08] },
  { id: "overloaded", label: msg("Overloaded"), useCatEars: false, gaze: [0, 0] },
  { id: "focused", label: msg("Focused"), useCatEars: false, gaze: [0.06, 0] },
  { id: "love", label: msg("Love"), useCatEars: true, gaze: [0, -0.02], blush: true },
];

export const DEFAULT_THREEBOT_APPEARANCE: ThreebotAppearanceSpec = {
  version: 1,
  skin: "violet",
  ears: "none",
  defaultExpression: "neutral",
  physics: "droplet_magnet",
};

const VALID_SKIN_IDS = new Set<string>(THREEBOT_SKIN_PRESETS.map((skin) => skin.id));
const VALID_EXPRESSION_IDS = new Set<string>(THREEBOT_EXPRESSION_PRESETS.map((expr) => expr.id));

export function isThreebotSkinId(value: unknown): value is ThreebotSkinId {
  return typeof value === "string" && VALID_SKIN_IDS.has(value);
}

export function isThreebotEarStyle(value: unknown): value is ThreebotEarStyle {
  return value === "none" || value === "cat_soft" || value === "cat_droop";
}

export function isThreebotExpressionId(value: unknown): value is ThreebotExpressionId {
  return typeof value === "string" && VALID_EXPRESSION_IDS.has(value);
}

export function isThreebotPhysicsStyle(value: unknown): value is ThreebotPhysicsStyle {
  return value === "droplet_magnet" || value === "bouncy" || value === "calm";
}

export function sanitizeThreebotAppearance(raw: unknown): ThreebotAppearanceSpec | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const skin = isThreebotSkinId(record.skin) ? record.skin : DEFAULT_THREEBOT_APPEARANCE.skin;
  const ears = isThreebotEarStyle(record.ears) ? record.ears : DEFAULT_THREEBOT_APPEARANCE.ears;
  const defaultExpression = isThreebotExpressionId(record.defaultExpression)
    ? record.defaultExpression
    : undefined;
  const physics = isThreebotPhysicsStyle(record.physics) ? record.physics : undefined;
  return {
    version: 1,
    skin,
    ears,
    ...(defaultExpression !== undefined ? { defaultExpression } : {}),
    ...(physics !== undefined ? { physics } : {}),
  };
}

export function getThreebotSkinPreset(skinId: ThreebotSkinId | undefined): ThreebotSkinPreset {
  return THREEBOT_SKIN_PRESETS.find((preset) => preset.id === skinId) ?? THREEBOT_SKIN_PRESETS[0]!;
}

export function getThreebotExpressionPreset(
  expressionId: ThreebotExpressionId | undefined,
): ThreebotExpressionPreset {
  return (
    THREEBOT_EXPRESSION_PRESETS.find((preset) => preset.id === expressionId) ??
    THREEBOT_EXPRESSION_PRESETS[0]!
  );
}

/**
 * Generates an organic closed contour path in a 100x100 viewBox centered at (50, 50).
 * Cat ears rise smoothly out of the orb silhouette via Gaussian radial blending rather than
 * detached geometric triangles.
 */
export function buildOrbContourPath(options: {
  readonly cx?: number;
  readonly cy?: number;
  readonly radius?: number;
  readonly ears: ThreebotEarStyle;
  readonly segments?: number;
}): string {
  const cx = options.cx ?? 50;
  const cy = options.cy ?? 50;
  const radius = options.radius ?? 36;
  const segments = options.segments ?? 96;
  const hasEars = options.ears !== "none";
  const flatEars = options.ears === "cat_droop";
  const earSpread = flatEars ? 0.28 : 0.195;
  const leftAngle = flatEars ? -2.44 : -2.14;
  const rightAngle = flatEars ? -0.7 : -1.0;
  const earHeight = hasEars ? radius * (flatEars ? 0.23 : 0.33) : 0;

  let path = "";
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    let r = radius;
    if (hasEars) {
      const dL = Math.atan2(Math.sin(angle - leftAngle), Math.cos(angle - leftAngle));
      const dR = Math.atan2(Math.sin(angle - rightAngle), Math.cos(angle - rightAngle));
      r += earHeight * Math.pow(Math.exp(-(dL * dL) / (2 * earSpread * earSpread)), 0.86);
      r += earHeight * Math.pow(Math.exp(-(dR * dR) / (2 * earSpread * earSpread)), 0.86);
    }
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    path += `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)} `;
  }
  return `${path}Z`;
}

/**
 * Natural-language look parser (Japanese & English) that turns conversational requests such as
 * "眠そうな猫耳にして" or "glass focused" into a structured ThreebotAppearanceSpec update.
 */
export function parseAppearanceFromPrompt(
  prompt: string,
  current: ThreebotAppearanceSpec = DEFAULT_THREEBOT_APPEARANCE,
): ThreebotAppearanceSpec | null {
  const normalized = prompt.trim().toLowerCase();
  if (normalized.length === 0) return null;

  let skin: ThreebotSkinId = current.skin;
  let ears: ThreebotEarStyle = current.ears;
  let defaultExpression: ThreebotExpressionId | undefined = current.defaultExpression;
  let changed = false;

  const setSkin = (next: ThreebotSkinId, enableCat?: boolean) => {
    skin = next;
    if (enableCat) ears = "cat_soft";
    changed = true;
  };

  if (/オーロラ|虹|水滴|パール|aurora|pearl/.test(normalized)) setSkin("aurora");
  else if (/霧|mist|シルエット/.test(normalized)) setSkin("misty", true);
  else if (/ゼリー|緑|エメラルド|スライム|jelly|emerald|green/.test(normalized)) setSkin("jelly");
  else if (/ミラー|ディスコ|disco|きらきら/.test(normalized)) setSkin("disco");
  else if (/ピンク|ぬい|ニット|ふわ|plush|pink/.test(normalized)) setSkin("plush");
  else if (/ガラス|透明|liquid|glass/.test(normalized)) setSkin("glass");
  else if (/キャンディ|飴|ストライプ|candy|swirl/.test(normalized)) setSkin("candy");
  else if (/紫|バイオレット|デフォルト|標準|violet|default/.test(normalized)) setSkin("violet");

  if (/たれ耳|垂れ耳|ぷんすか|pout|droop/.test(normalized)) {
    ears = "cat_droop";
    changed = true;
  } else if (/猫|ねこ|ネコ|cat/.test(normalized)) {
    ears = "cat_soft";
    changed = true;
  } else if (/耳なし|丸く|no ears|round/.test(normalized)) {
    ears = "none";
    changed = true;
  }

  const setExpr = (next: ThreebotExpressionId) => {
    defaultExpression = next;
    changed = true;
  };

  if (/眠|ねむ|sleep/.test(normalized)) setExpr("sleepy");
  else if (/びっくり|驚|surprise/.test(normalized)) setExpr("surprised");
  else if (/わくわく|ハイテンション|嬉|excit/.test(normalized)) setExpr("excited");
  else if (/集中|コード|作業|focus/.test(normalized)) setExpr("focused");
  else if (/怒|ぷん|pout/.test(normalized)) {
    ears = "cat_droop";
    setExpr("cat_pout");
  } else if (/ハート|すき|愛|love/.test(normalized)) {
    if (ears === "none") ears = "cat_soft";
    setExpr("love");
  } else if (/照|てれ|shy/.test(normalized)) setExpr("shy");
  else if (/ドヤ|smug/.test(normalized)) setExpr("smug");
  else if (/泣|悲|sad/.test(normalized)) setExpr("sad");
  else if (/ごろごろ|purr/.test(normalized)) {
    if (ears === "none") ears = "cat_soft";
    setExpr("cat_purr");
  } else if (/まったり|cozy/.test(normalized)) {
    if (ears === "none") ears = "cat_soft";
    setExpr("cat_cozy");
  } else if (/いたずら|mischief/.test(normalized)) {
    if (ears === "none") ears = "cat_soft";
    setExpr("cat_mischief");
  } else if (/真顔|deadpan/.test(normalized)) setExpr("deadpan");
  else if (/あっかんべ|てへ|cheeky/.test(normalized)) setExpr("cheeky");
  else if (/ぐるぐる|overload/.test(normalized)) setExpr("overloaded");
  else if (/通常|普通|neutral|reset/.test(normalized)) setExpr("neutral");
  else if (
    /猫|ねこ|ネコ|cat/.test(normalized) &&
    (!defaultExpression || defaultExpression === "neutral")
  ) {
    setExpr("cat_alert");
  }

  if (!changed) return null;

  return {
    version: 1,
    skin,
    ears,
    ...(defaultExpression !== undefined ? { defaultExpression } : {}),
    physics: current.physics ?? "droplet_magnet",
  };
}
