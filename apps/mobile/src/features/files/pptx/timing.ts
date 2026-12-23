import type {
  PptxAnimationAction,
  PptxAnimationClass,
  PptxAnimationDirection,
  PptxAnimationEffect,
  PptxAnimationStep,
  PptxAnimationTrigger,
  PptxSlideTransition,
  PptxTransitionDirection,
  PptxTransitionType,
} from "./types";
import { attr, child, children, descendants, firstDescendant, numAttr, type XmlNode } from "./xml";

export interface MediaPlaybackHint {
  readonly autoPlay: boolean;
  readonly loop: boolean;
}

export interface ParsedSlideTiming {
  readonly animationSteps: readonly PptxAnimationStep[];
  readonly initialHiddenSpids: readonly string[];
  readonly mediaPlaybackHints: ReadonlyMap<string, MediaPlaybackHint>;
}

const SPEED_DURATION_MS: Readonly<Record<string, number>> = {
  fast: 350,
  med: 600,
  slow: 1000,
};

function mapTransitionDirection(raw: string | undefined): PptxTransitionDirection | undefined {
  if (!raw) return undefined;
  switch (raw.toLowerCase()) {
    case "l":
    case "lu":
    case "ld":
      return "left";
    case "r":
    case "ru":
    case "rd":
      return "right";
    case "u":
      return "up";
    case "d":
      return "down";
    case "in":
      return "in";
    case "out":
      return "out";
    default:
      return undefined;
  }
}

function parseTransitionNode(
  transitionNode: XmlNode,
  overrideDurMs?: number,
): { readonly transition: PptxSlideTransition; readonly recognized: boolean } | null {
  const p14Dur = numAttr(transitionNode, "p14:dur", "dur");
  const spd = attr(transitionNode, "spd")?.toLowerCase();
  const baseDur =
    overrideDurMs ??
    (p14Dur !== undefined && p14Dur >= 0
      ? Math.round(p14Dur)
      : ((spd ? SPEED_DURATION_MS[spd] : undefined) ?? 500));

  for (const ch of transitionNode.children) {
    if (ch.name === "sndAc" || ch.name === "extLst") continue;
    const dir = mapTransitionDirection(attr(ch, "dir"));
    let type: PptxTransitionType;
    let recognized = true;
    let durationMs = baseDur;

    switch (ch.name) {
      case "cut":
        type = "cut";
        durationMs = p14Dur !== undefined ? Math.round(p14Dur) : 0;
        break;
      case "fade":
      case "dissolve":
        type = "fade";
        break;
      case "push":
        type = "push";
        break;
      case "wipe":
        type = "wipe";
        break;
      case "cover":
        type = "cover";
        break;
      case "pull":
        type = "pull";
        break;
      case "zoom":
        type = "zoom";
        break;
      case "split":
        type = "split";
        break;
      case "morph":
        type = "morph";
        break;
      default:
        type = "fade";
        recognized = false;
        break;
    }

    return {
      transition: {
        type,
        ...(dir ? { direction: dir } : {}),
        durationMs,
      },
      recognized,
    };
  }

  return null;
}

export function parseSlideTransition(slideRoot: XmlNode): PptxSlideTransition | null {
  for (const ch of slideRoot.children) {
    if (ch.name === "transition") {
      return parseTransitionNode(ch)?.transition ?? null;
    }
    if (ch.name === "AlternateContent") {
      let choiceNode: XmlNode | null = null;
      let fallbackNode: XmlNode | null = null;
      for (const branch of ch.children) {
        if (branch.name === "Choice" && !choiceNode) {
          choiceNode = child(branch, "transition");
        } else if (branch.name === "Fallback" && !fallbackNode) {
          fallbackNode = child(branch, "transition");
        }
      }
      if (choiceNode) {
        const parsedChoice = parseTransitionNode(choiceNode);
        if (parsedChoice?.recognized) {
          return parsedChoice.transition;
        }
        const choiceDur = numAttr(choiceNode, "p14:dur", "dur");
        if (fallbackNode) {
          const parsedFallback = parseTransitionNode(
            fallbackNode,
            choiceDur !== undefined && choiceDur >= 0 ? Math.round(choiceDur) : undefined,
          );
          if (parsedFallback) return parsedFallback.transition;
        }
        if (parsedChoice) return parsedChoice.transition;
      } else if (fallbackNode) {
        return parseTransitionNode(fallbackNode)?.transition ?? null;
      }
    }
  }
  return null;
}

function mapPresetSubtypeDirection(
  subtype: number | undefined,
): PptxAnimationDirection | undefined {
  switch (subtype) {
    case 1:
      return "up";
    case 2:
      return "right";
    case 4:
      return "down";
    case 8:
      return "left";
    default:
      return undefined;
  }
}

function mapAnimationEffect(
  animClass: PptxAnimationClass,
  presetId: number | undefined,
  effectNode: XmlNode,
): { readonly effect: PptxAnimationEffect; readonly filterDirection?: PptxAnimationDirection } {
  if (animClass === "media") {
    const cmdNode = firstDescendant(effectNode, "cmd");
    const cmd = attr(cmdNode, "cmd")?.toLowerCase() ?? "";
    if (presetId === 2 || presetId === 3 || cmd.startsWith("pause") || cmd.startsWith("stop")) {
      return { effect: "pauseMedia" };
    }
    return { effect: "playMedia" };
  }

  if (animClass === "emphasis") {
    if (presetId === 6) return { effect: "zoom" };
    return { effect: "pulse" };
  }

  switch (presetId) {
    case 1:
      return { effect: "appear" };
    case 2:
      return { effect: "flyIn" };
    case 10:
      return { effect: "fade" };
    case 16:
      return { effect: "split" };
    case 22:
      return { effect: "wipe" };
    case 23:
    case 53:
      return { effect: "zoom" };
    case 39:
    case 42:
      return { effect: "floatIn" };
    default:
      break;
  }

  const animEffect = firstDescendant(effectNode, "animEffect");
  const filter = attr(animEffect, "filter")?.toLowerCase() ?? "";
  if (filter.startsWith("fade")) return { effect: "fade" };
  if (filter.startsWith("wipe")) {
    let filterDirection: PptxAnimationDirection | undefined;
    if (filter.includes("left")) filterDirection = "left";
    else if (filter.includes("right")) filterDirection = "right";
    else if (filter.includes("up")) filterDirection = "up";
    else if (filter.includes("down")) filterDirection = "down";
    return { effect: "wipe", ...(filterDirection ? { filterDirection } : {}) };
  }
  if (filter.startsWith("barn") || filter.startsWith("split")) return { effect: "split" };

  return { effect: "appear" };
}

function extractDurationMs(effectNode: XmlNode, effect: PptxAnimationEffect): number {
  const ctns = descendants(effectNode, "cTn");
  let candidate: number | null = null;
  for (const ctn of ctns) {
    const rawDur = attr(ctn, "dur");
    if (!rawDur || rawDur === "indefinite") continue;
    const parsed = Number(rawDur);
    if (!Number.isFinite(parsed) || parsed < 0) continue;
    // Skip 1 ms instantaneous `<p:set>` visibility toggles when real motion/fade duration exists.
    if (parsed <= 1) {
      if (candidate === null) candidate = parsed;
      continue;
    }
    return Math.round(parsed);
  }
  if (effect === "appear") return 0;
  return candidate !== null && candidate > 1 ? Math.round(candidate) : 500;
}

function extractDelayMs(ctn: XmlNode): number {
  const stCondLst = child(ctn, "stCondLst");
  for (const cond of children(stCondLst, "cond")) {
    const raw = attr(cond, "delay");
    if (!raw || raw === "indefinite") continue;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed);
    }
  }
  return 0;
}

function extractTarget(effectNode: XmlNode): {
  readonly spid: string;
  readonly paragraphRange?: { readonly start: number; readonly end: number };
} | null {
  const spTgts = descendants(effectNode, "spTgt");
  let fallbackSpid: string | null = null;
  for (const spTgt of spTgts) {
    const spid = attr(spTgt, "spid");
    if (!spid) continue;
    if (fallbackSpid === null) fallbackSpid = spid;
    const pRg = firstDescendant(spTgt, "pRg");
    if (pRg) {
      const start = numAttr(pRg, "st");
      const end = numAttr(pRg, "end");
      if (start !== undefined && end !== undefined) {
        return {
          spid,
          paragraphRange: {
            start: Math.max(0, Math.round(start)),
            end: Math.max(0, Math.round(end)),
          },
        };
      }
    }
  }
  return fallbackSpid ? { spid: fallbackSpid } : null;
}

function mapPresetClass(raw: string | undefined, effectNode: XmlNode): PptxAnimationClass | null {
  switch (raw?.toLowerCase()) {
    case "entr":
      return "entrance";
    case "exit":
      return "exit";
    case "emph":
      return "emphasis";
    case "mediacall":
      return "media";
    default: {
      if (firstDescendant(effectNode, "cmd")) return "media";
      if (firstDescendant(effectNode, "animEffect") || firstDescendant(effectNode, "set")) {
        return "entrance";
      }
      return null;
    }
  }
}

function mapNodeTypeToTrigger(nodeType: string | undefined): PptxAnimationTrigger | null {
  switch (nodeType) {
    case "clickEffect":
      return "onClick";
    case "withEffect":
      return "withPrevious";
    case "afterEffect":
      return "afterPrevious";
    default:
      return null;
  }
}

function collectMediaPlaybackHints(timingRoot: XmlNode): Map<string, MediaPlaybackHint> {
  const hints = new Map<string, MediaPlaybackHint>();
  const mediaNodes = [...descendants(timingRoot, "video"), ...descendants(timingRoot, "audio")];
  for (const mediaEl of mediaNodes) {
    const cMediaNode = child(mediaEl, "cMediaNode");
    const ctn = child(cMediaNode, "cTn");
    const spTgt = firstDescendant(cMediaNode, "spTgt");
    const spid = attr(spTgt, "spid");
    if (!spid) continue;

    const repeatCount = attr(ctn, "repeatCount")?.toLowerCase();
    const loop = repeatCount === "indefinite";
    const stCondLst = child(ctn, "stCondLst");
    const conds = children(stCondLst, "cond");
    let autoPlay = false;
    for (const cond of conds) {
      const delay = attr(cond, "delay");
      if (delay !== undefined && delay !== "indefinite" && Number.isFinite(Number(delay))) {
        autoPlay = true;
      }
    }

    const prev = hints.get(spid);
    hints.set(spid, {
      autoPlay: (prev?.autoPlay ?? false) || autoPlay,
      loop: (prev?.loop ?? false) || loop,
    });
  }
  return hints;
}

export function parseSlideTiming(slideRoot: XmlNode): ParsedSlideTiming {
  const timing = child(slideRoot, "timing");
  if (!timing) {
    return {
      animationSteps: [],
      initialHiddenSpids: [],
      mediaPlaybackHints: new Map(),
    };
  }

  const mediaPlaybackHints = collectMediaPlaybackHints(timing);
  const tnLst = child(timing, "tnLst");
  if (!tnLst) {
    return {
      animationSteps: [],
      initialHiddenSpids: [],
      mediaPlaybackHints,
    };
  }

  const seqNodes = descendants(tnLst, "seq");
  const mainSeq =
    seqNodes.find((seq) => attr(child(seq, "cTn"), "nodeType") === "mainSeq") ??
    seqNodes[0] ??
    null;

  if (!mainSeq) {
    return {
      animationSteps: [],
      initialHiddenSpids: [],
      mediaPlaybackHints,
    };
  }

  const steps: PptxAnimationAction[][] = [];

  const pushAction = (action: PptxAnimationAction) => {
    if (action.trigger === "onClick" || steps.length === 0) {
      steps.push([action]);
    } else {
      steps[steps.length - 1]!.push(action);
    }
  };

  const walkPar = (parNode: XmlNode, inheritedTrigger: PptxAnimationTrigger | null) => {
    const ctn = child(parNode, "cTn");
    if (!ctn) return;
    const nodeType = attr(ctn, "nodeType");
    const presetClassRaw = attr(ctn, "presetClass");
    const ownTrigger = mapNodeTypeToTrigger(nodeType);
    const effectiveTrigger = ownTrigger ?? inheritedTrigger;

    const childTnLst = child(ctn, "childTnLst");
    const childPars = children(childTnLst, "par");

    // Leaf effect container: carries `presetClass` or directly wraps anim/set/cmd actions.
    const isEffectNode =
      presetClassRaw !== undefined ||
      (childPars.length === 0 &&
        (firstDescendant(childTnLst, "animEffect") !== null ||
          firstDescendant(childTnLst, "set") !== null ||
          firstDescendant(childTnLst, "cmd") !== null ||
          firstDescendant(childTnLst, "anim") !== null));

    if (isEffectNode) {
      const target = extractTarget(parNode);
      const animClass = mapPresetClass(presetClassRaw, parNode);
      if (target && animClass) {
        const presetId = numAttr(ctn, "presetID");
        const presetSubtype = numAttr(ctn, "presetSubtype");
        const { effect, filterDirection } = mapAnimationEffect(animClass, presetId, parNode);
        const direction = mapPresetSubtypeDirection(presetSubtype) ?? filterDirection;
        const durationMs = extractDurationMs(parNode, effect);
        const delayMs = extractDelayMs(ctn);
        const trigger: PptxAnimationTrigger = effectiveTrigger ?? "onClick";

        pushAction({
          targetSpid: target.spid,
          ...(target.paragraphRange ? { paragraphRange: target.paragraphRange } : {}),
          class: animClass,
          effect,
          ...(direction ? { direction } : {}),
          durationMs,
          delayMs,
          trigger,
        });
        return;
      }
    }

    for (const childPar of childPars) {
      walkPar(childPar, effectiveTrigger);
    }
  };

  const mainCtn = child(mainSeq, "cTn");
  const mainChildren = children(child(mainCtn, "childTnLst"), "par");
  for (const topPar of mainChildren) {
    const topCtn = child(topPar, "cTn");
    const topTrigger = mapNodeTypeToTrigger(attr(topCtn, "nodeType"));
    walkPar(topPar, topTrigger);
  }

  // Detect auto-play media triggered before any user click (step 0 with withPrevious).
  if (steps.length > 0) {
    for (const action of steps[0]!) {
      if (
        action.class === "media" &&
        action.effect === "playMedia" &&
        action.trigger !== "onClick"
      ) {
        const prev = mediaPlaybackHints.get(action.targetSpid);
        mediaPlaybackHints.set(action.targetSpid, {
          autoPlay: true,
          loop: prev?.loop ?? false,
        });
      }
    }
  }

  const animationSteps: PptxAnimationStep[] = steps.map((actions, index) => ({
    index,
    actions,
  }));

  const firstClassBySpid = new Map<string, PptxAnimationClass>();
  const initialHiddenSpids: string[] = [];
  for (const step of animationSteps) {
    for (const action of step.actions) {
      if (!firstClassBySpid.has(action.targetSpid)) {
        firstClassBySpid.set(action.targetSpid, action.class);
        if (action.class === "entrance") {
          initialHiddenSpids.push(action.targetSpid);
        }
      }
    }
  }

  return {
    animationSteps,
    initialHiddenSpids,
    mediaPlaybackHints,
  };
}
