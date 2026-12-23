import type { PptxGeometry } from "./types";
import { angleToDeg, attr, child, children, numAttr, type XmlNode } from "./xml";

const BOX = 1000;

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function parseAdjustValues(avLst: XmlNode | null): Record<string, number> {
  const values: Record<string, number> = {};
  for (const gd of children(avLst, "gd")) {
    const name = attr(gd, "name");
    const fmla = attr(gd, "fmla")?.trim();
    if (!name || !fmla) continue;
    const match = /^val\s+(-?\d+(?:\.\d+)?)$/.exec(fmla);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed)) values[name] = parsed;
    }
  }
  return values;
}

function regularPolygonPath(sides: number, startAngleDeg: number): string {
  const cx = BOX / 2;
  const cy = BOX / 2;
  const r = BOX / 2;
  const parts: string[] = [];
  for (let i = 0; i < sides; i += 1) {
    const rad = ((startAngleDeg + (360 * i) / sides) * Math.PI) / 180;
    const x = cx + r * Math.cos(rad);
    const y = cy + r * Math.sin(rad);
    parts.push(`${i === 0 ? "M" : "L"} ${fmt(x)} ${fmt(y)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

function starPath(points: number, innerRatio: number): string {
  const cx = BOX / 2;
  const cy = BOX / 2;
  const outerR = BOX / 2;
  const innerR = outerR * clamp(innerRatio, 0.05, 0.95);
  const parts: string[] = [];
  const total = points * 2;
  for (let i = 0; i < total; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const rad = ((-90 + (360 * i) / total) * Math.PI) / 180;
    const x = cx + r * Math.cos(rad);
    const y = cy + r * Math.sin(rad);
    parts.push(`${i === 0 ? "M" : "L"} ${fmt(x)} ${fmt(y)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

function presetPath(preset: string, av: Readonly<Record<string, number>>): PptxGeometry {
  const pct = (name: string, fallback: number, min = 0, max = 1): number => {
    const raw = av[name];
    return raw !== undefined ? clamp(raw / 100000, min, max) : fallback;
  };

  switch (preset) {
    case "rect":
      return { kind: "rect" };
    case "roundRect":
      return { kind: "roundRect", cornerRadiusRatio: pct("adj", 1 / 6, 0, 0.5) };
    case "ellipse":
      return { kind: "ellipse" };
    case "line":
    case "straightConnector1":
      return { kind: "line", x1: 0, y1: 0, x2: 1, y2: 1 };
    case "triangle": {
      const apex = pct("adj", 0.5) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${fmt(apex)} 0 L ${BOX} ${BOX} L 0 ${BOX} Z`,
        closed: true,
        preset,
      };
    }
    case "rtTriangle":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 0 L ${BOX} ${BOX} L 0 ${BOX} Z`,
        closed: true,
        preset,
      };
    case "diamond":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 500 0 L ${BOX} 500 L 500 ${BOX} L 0 500 Z`,
        closed: true,
        preset,
      };
    case "parallelogram": {
      const dx = pct("adj", 0.25, 0, 0.9) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${fmt(dx)} 0 L ${BOX} 0 L ${fmt(BOX - dx)} ${BOX} L 0 ${BOX} Z`,
        closed: true,
        preset,
      };
    }
    case "trapezoid": {
      const dx = pct("adj", 0.25, 0, 0.5) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${fmt(dx)} 0 L ${fmt(BOX - dx)} 0 L ${BOX} ${BOX} L 0 ${BOX} Z`,
        closed: true,
        preset,
      };
    }
    case "rightArrow": {
      const shaft = pct("adj1", 0.5, 0.05, 1);
      const head = pct("adj2", 0.35, 0.05, 0.95) * BOX;
      const top = ((1 - shaft) / 2) * BOX;
      const bot = BOX - top;
      const neck = BOX - head;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 ${fmt(top)} L ${fmt(neck)} ${fmt(top)} L ${fmt(neck)} 0 L ${BOX} 500 L ${fmt(neck)} ${BOX} L ${fmt(neck)} ${fmt(bot)} L 0 ${fmt(bot)} Z`,
        closed: true,
        preset,
      };
    }
    case "leftArrow": {
      const shaft = pct("adj1", 0.5, 0.05, 1);
      const head = pct("adj2", 0.35, 0.05, 0.95) * BOX;
      const top = ((1 - shaft) / 2) * BOX;
      const bot = BOX - top;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${BOX} ${fmt(top)} L ${fmt(head)} ${fmt(top)} L ${fmt(head)} 0 L 0 500 L ${fmt(head)} ${BOX} L ${fmt(head)} ${fmt(bot)} L ${BOX} ${fmt(bot)} Z`,
        closed: true,
        preset,
      };
    }
    case "upArrow": {
      const shaft = pct("adj1", 0.5, 0.05, 1);
      const head = pct("adj2", 0.35, 0.05, 0.95) * BOX;
      const left = ((1 - shaft) / 2) * BOX;
      const right = BOX - left;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${fmt(left)} ${BOX} L ${fmt(left)} ${fmt(head)} L 0 ${fmt(head)} L 500 0 L ${BOX} ${fmt(head)} L ${fmt(right)} ${fmt(head)} L ${fmt(right)} ${BOX} Z`,
        closed: true,
        preset,
      };
    }
    case "downArrow": {
      const shaft = pct("adj1", 0.5, 0.05, 1);
      const head = pct("adj2", 0.35, 0.05, 0.95) * BOX;
      const left = ((1 - shaft) / 2) * BOX;
      const right = BOX - left;
      const neck = BOX - head;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${fmt(left)} 0 L ${fmt(right)} 0 L ${fmt(right)} ${fmt(neck)} L ${BOX} ${fmt(neck)} L 500 ${BOX} L 0 ${fmt(neck)} L ${fmt(left)} ${fmt(neck)} Z`,
        closed: true,
        preset,
      };
    }
    case "leftRightArrow": {
      const shaft = pct("adj1", 0.5, 0.05, 1);
      const head = pct("adj2", 0.25, 0.05, 0.48) * BOX;
      const top = ((1 - shaft) / 2) * BOX;
      const bot = BOX - top;
      const rightNeck = BOX - head;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 500 L ${fmt(head)} 0 L ${fmt(head)} ${fmt(top)} L ${fmt(rightNeck)} ${fmt(top)} L ${fmt(rightNeck)} 0 L ${BOX} 500 L ${fmt(rightNeck)} ${BOX} L ${fmt(rightNeck)} ${fmt(bot)} L ${fmt(head)} ${fmt(bot)} L ${fmt(head)} ${BOX} Z`,
        closed: true,
        preset,
      };
    }
    case "upDownArrow": {
      const shaft = pct("adj1", 0.5, 0.05, 1);
      const head = pct("adj2", 0.25, 0.05, 0.48) * BOX;
      const left = ((1 - shaft) / 2) * BOX;
      const right = BOX - left;
      const botNeck = BOX - head;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 500 0 L ${BOX} ${fmt(head)} L ${fmt(right)} ${fmt(head)} L ${fmt(right)} ${fmt(botNeck)} L ${BOX} ${fmt(botNeck)} L 500 ${BOX} L 0 ${fmt(botNeck)} L ${fmt(left)} ${fmt(botNeck)} L ${fmt(left)} ${fmt(head)} L 0 ${fmt(head)} Z`,
        closed: true,
        preset,
      };
    }
    case "chevron": {
      const depth = pct("adj", 0.25, 0.05, 0.8) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 0 L ${fmt(BOX - depth)} 0 L ${BOX} 500 L ${fmt(BOX - depth)} ${BOX} L 0 ${BOX} L ${fmt(depth)} 500 Z`,
        closed: true,
        preset,
      };
    }
    case "homePlate": {
      const depth = pct("adj", 0.25, 0.05, 0.8) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 0 L ${fmt(BOX - depth)} 0 L ${BOX} 500 L ${fmt(BOX - depth)} ${BOX} L 0 ${BOX} Z`,
        closed: true,
        preset,
      };
    }
    case "pentagon":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: regularPolygonPath(5, -90),
        closed: true,
        preset,
      };
    case "hexagon":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: regularPolygonPath(6, 0),
        closed: true,
        preset,
      };
    case "octagon": {
      const cut = pct("adj", 0.29289, 0.05, 0.45) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${fmt(cut)} 0 L ${fmt(BOX - cut)} 0 L ${BOX} ${fmt(cut)} L ${BOX} ${fmt(BOX - cut)} L ${fmt(BOX - cut)} ${BOX} L ${fmt(cut)} ${BOX} L 0 ${fmt(BOX - cut)} L 0 ${fmt(cut)} Z`,
        closed: true,
        preset,
      };
    }
    case "plus": {
      const arm = pct("adj", 0.25, 0.05, 0.48) * BOX;
      const far = BOX - arm;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${fmt(arm)} 0 L ${fmt(far)} 0 L ${fmt(far)} ${fmt(arm)} L ${BOX} ${fmt(arm)} L ${BOX} ${fmt(far)} L ${fmt(far)} ${fmt(far)} L ${fmt(far)} ${BOX} L ${fmt(arm)} ${BOX} L ${fmt(arm)} ${fmt(far)} L 0 ${fmt(far)} L 0 ${fmt(arm)} L ${fmt(arm)} ${fmt(arm)} Z`,
        closed: true,
        preset,
      };
    }
    case "star4":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: starPath(4, pct("adj", 0.25, 0.05, 0.9)),
        closed: true,
        preset,
      };
    case "star5":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: starPath(5, pct("adj", 0.382, 0.05, 0.9)),
        closed: true,
        preset,
      };
    case "star6":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: starPath(6, pct("adj", 0.5, 0.05, 0.9)),
        closed: true,
        preset,
      };
    case "star8":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: starPath(8, pct("adj", 0.375, 0.05, 0.9)),
        closed: true,
        preset,
      };
    case "cloud":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: "M 240 820 C 100 820 10 730 10 605 C 10 500 80 415 175 395 C 195 235 330 120 490 120 C 640 120 765 220 795 360 C 905 375 990 465 990 580 C 990 715 885 820 755 820 Z",
        closed: true,
        preset,
      };
    case "heart":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: "M 500 920 C 480 905 60 645 60 355 C 60 185 190 70 335 70 C 425 70 475 125 500 185 C 525 125 575 70 665 70 C 810 70 940 185 940 355 C 940 645 520 905 500 920 Z",
        closed: true,
        preset,
      };
    case "snip1Rect": {
      const cut = pct("adj", 0.16667, 0, 0.5) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 0 L ${fmt(BOX - cut)} 0 L ${BOX} ${fmt(cut)} L ${BOX} ${BOX} L 0 ${BOX} Z`,
        closed: true,
        preset,
      };
    }
    case "snip2SameRect": {
      const cut = pct("adj1", 0.16667, 0, 0.5) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M ${fmt(cut)} 0 L ${fmt(BOX - cut)} 0 L ${BOX} ${fmt(cut)} L ${BOX} ${BOX} L 0 ${BOX} L 0 ${fmt(cut)} Z`,
        closed: true,
        preset,
      };
    }
    case "round1Rect":
    case "round2SameRect":
      return { kind: "roundRect", cornerRadiusRatio: pct("adj", 1 / 6, 0, 0.5) };
    case "wedgeRectCallout":
    case "wedgeRoundRectCallout":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: "M 0 0 L 1000 0 L 1000 760 L 420 760 L 220 1000 L 260 760 L 0 760 Z",
        closed: true,
        preset,
      };
    case "bentConnector2":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 0 L ${BOX} 0 L ${BOX} ${BOX}`,
        closed: false,
        preset,
      };
    case "bentConnector3": {
      const mid = pct("adj1", 0.5, 0, 1) * BOX;
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 0 L ${fmt(mid)} 0 L ${fmt(mid)} ${BOX} L ${BOX} ${BOX}`,
        closed: false,
        preset,
      };
    }
    case "curvedConnector3":
      return {
        kind: "path",
        viewBoxWidth: BOX,
        viewBoxHeight: BOX,
        d: `M 0 0 C 500 0 500 ${BOX} ${BOX} ${BOX}`,
        closed: false,
        preset,
      };
    default:
      return { kind: "rect" };
  }
}

function buildGuideEnvironment(
  custGeom: XmlNode,
  w: number,
  h: number,
): Readonly<Record<string, number>> {
  const env: Record<string, number> = {
    l: 0,
    t: 0,
    r: w,
    b: h,
    w,
    h,
    wd2: w / 2,
    hd2: h / 2,
    wd4: w / 4,
    hd4: h / 4,
    hc: w / 2,
    vc: h / 2,
    ls: Math.max(w, h),
    ss: Math.min(w, h),
    cd2: 10800000,
    cd4: 5400000,
    cd8: 2700000,
  };

  const resolveOperand = (token: string | undefined): number => {
    if (!token) return 0;
    const direct = Number(token);
    if (Number.isFinite(direct)) return direct;
    return env[token] ?? 0;
  };

  const evaluateGuides = (listNode: XmlNode | null) => {
    for (const gd of children(listNode, "gd")) {
      const name = attr(gd, "name");
      const fmla = attr(gd, "fmla")?.trim();
      if (!name || !fmla) continue;
      const parts = fmla.split(/\s+/);
      const op = parts[0];
      const x = resolveOperand(parts[1]);
      const y = resolveOperand(parts[2]);
      const z = resolveOperand(parts[3]);
      switch (op) {
        case "val":
          env[name] = x;
          break;
        case "*/":
          env[name] = z !== 0 ? (x * y) / z : 0;
          break;
        case "+-":
          env[name] = x + y - z;
          break;
        case "+/":
          env[name] = z !== 0 ? (x + y) / z : 0;
          break;
        case "?:":
          env[name] = x > 0 ? y : z;
          break;
        case "abs":
          env[name] = Math.abs(x);
          break;
        case "min":
          env[name] = Math.min(x, y);
          break;
        case "max":
          env[name] = Math.max(x, y);
          break;
        case "pin":
          env[name] = clamp(y, x, z);
          break;
        case "sqrt":
          env[name] = Math.sqrt(Math.max(0, x));
          break;
        case "sin":
          env[name] = x * Math.sin((angleToDeg(y) * Math.PI) / 180);
          break;
        case "cos":
          env[name] = x * Math.cos((angleToDeg(y) * Math.PI) / 180);
          break;
        default:
          break;
      }
    }
  };

  evaluateGuides(child(custGeom, "avLst"));
  evaluateGuides(child(custGeom, "gdLst"));
  return env;
}

function parseCustomGeometry(
  custGeom: XmlNode,
  rectWidthEmu?: number,
  rectHeightEmu?: number,
): PptxGeometry | null {
  const pathLst = child(custGeom, "pathLst");
  const pathNodes = children(pathLst, "path");
  if (pathNodes.length === 0) return null;

  const firstPath = pathNodes[0]!;
  let viewBoxWidth = numAttr(firstPath, "w") ?? rectWidthEmu ?? 0;
  let viewBoxHeight = numAttr(firstPath, "h") ?? rectHeightEmu ?? 0;
  const env = buildGuideEnvironment(
    custGeom,
    viewBoxWidth > 0 ? viewBoxWidth : BOX,
    viewBoxHeight > 0 ? viewBoxHeight : BOX,
  );

  const coord = (raw: string | undefined): number => {
    if (!raw) return 0;
    const direct = Number(raw);
    if (Number.isFinite(direct)) return direct;
    return env[raw.trim()] ?? 0;
  };

  const segments: string[] = [];
  let maxX = 0;
  let maxY = 0;
  let closed = false;

  const track = (x: number, y: number) => {
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const pathNode of pathNodes) {
    let curX = 0;
    let curY = 0;
    for (const cmd of pathNode.children) {
      switch (cmd.name) {
        case "moveTo": {
          const pt = child(cmd, "pt");
          if (!pt) break;
          curX = coord(attr(pt, "x"));
          curY = coord(attr(pt, "y"));
          track(curX, curY);
          segments.push(`M ${fmt(curX)} ${fmt(curY)}`);
          break;
        }
        case "lnTo": {
          const pt = child(cmd, "pt");
          if (!pt) break;
          curX = coord(attr(pt, "x"));
          curY = coord(attr(pt, "y"));
          track(curX, curY);
          segments.push(`L ${fmt(curX)} ${fmt(curY)}`);
          break;
        }
        case "cubicBezTo": {
          const pts = children(cmd, "pt");
          if (pts.length < 3) break;
          const x1 = coord(attr(pts[0], "x"));
          const y1 = coord(attr(pts[0], "y"));
          const x2 = coord(attr(pts[1], "x"));
          const y2 = coord(attr(pts[1], "y"));
          curX = coord(attr(pts[2], "x"));
          curY = coord(attr(pts[2], "y"));
          track(x1, y1);
          track(x2, y2);
          track(curX, curY);
          segments.push(`C ${fmt(x1)} ${fmt(y1)} ${fmt(x2)} ${fmt(y2)} ${fmt(curX)} ${fmt(curY)}`);
          break;
        }
        case "quadBezTo": {
          const pts = children(cmd, "pt");
          if (pts.length < 2) break;
          const x1 = coord(attr(pts[0], "x"));
          const y1 = coord(attr(pts[0], "y"));
          curX = coord(attr(pts[1], "x"));
          curY = coord(attr(pts[1], "y"));
          track(x1, y1);
          track(curX, curY);
          segments.push(`Q ${fmt(x1)} ${fmt(y1)} ${fmt(curX)} ${fmt(curY)}`);
          break;
        }
        case "arcTo": {
          const wR = coord(attr(cmd, "wR"));
          const hR = coord(attr(cmd, "hR"));
          const stDeg = angleToDeg(coord(attr(cmd, "stAng")));
          const swDeg = angleToDeg(coord(attr(cmd, "swAng")));
          if (wR <= 0 || hR <= 0) break;
          const stRad = (stDeg * Math.PI) / 180;
          const endRad = ((stDeg + swDeg) * Math.PI) / 180;
          const cx = curX - wR * Math.cos(stRad);
          const cy = curY - hR * Math.sin(stRad);
          curX = cx + wR * Math.cos(endRad);
          curY = cy + hR * Math.sin(endRad);
          track(curX, curY);
          const largeArc = Math.abs(swDeg) >= 180 ? 1 : 0;
          const sweep = swDeg >= 0 ? 1 : 0;
          segments.push(`A ${fmt(wR)} ${fmt(hR)} 0 ${largeArc} ${sweep} ${fmt(curX)} ${fmt(curY)}`);
          break;
        }
        case "close": {
          closed = true;
          segments.push("Z");
          break;
        }
        default:
          break;
      }
    }
  }

  if (segments.length === 0) return null;
  if (viewBoxWidth <= 0) viewBoxWidth = maxX > 0 ? maxX : BOX;
  if (viewBoxHeight <= 0) viewBoxHeight = maxY > 0 ? maxY : BOX;

  return {
    kind: "path",
    viewBoxWidth,
    viewBoxHeight,
    d: segments.join(" "),
    closed,
  };
}

export function parseGeometry(
  spPr: XmlNode | null,
  rectWidthEmu?: number,
  rectHeightEmu?: number,
): PptxGeometry | null {
  if (!spPr) return null;
  const custGeom = child(spPr, "custGeom");
  if (custGeom) {
    const parsed = parseCustomGeometry(custGeom, rectWidthEmu, rectHeightEmu);
    if (parsed) return parsed;
  }
  const prstGeom = child(spPr, "prstGeom");
  if (prstGeom) {
    const preset = attr(prstGeom, "prst");
    if (preset) {
      const av = parseAdjustValues(child(prstGeom, "avLst"));
      return presetPath(preset, av);
    }
  }
  return null;
}
