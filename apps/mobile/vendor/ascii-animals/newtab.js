"use strict";

/* =========================================================================
   ASCII Animals New Tab
   Animals are procedural shapes sampled onto a coarse cell grid. Solid parts
   become tinted square cells, wispy parts (tentacles, antennae, trails)
   become monospace glyphs.
   ========================================================================= */

// ---------- small math helpers ----------

const TAU = Math.PI * 2;
const sq = (x) => x * x;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];
const ell = (u, v, cu, cv, ru, rv) => sq((u - cu) / ru) + sq((v - cv) / rv);
const angleDiff = (a, b) => {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};

function hash2(i, j, s) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x, y, s) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf);
  const sy = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s);
  const b = hash2(xi + 1, yi, s);
  const c = hash2(xi, yi + 1, s);
  const d = hash2(xi + 1, yi + 1, s);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// ---------- sampler output (reused to avoid allocations) ----------

const out = { r: 0, g: 0, b: 0, a: 1, ch: null, shine: 0 };

function hit(c, a = 1, shine = 0, k = 1) {
  out.r = c[0] * k;
  out.g = c[1] * k;
  out.b = c[2] * k;
  out.a = a;
  out.ch = null;
  out.shine = shine;
  return true;
}

function glyph(chars, c, a = 1, k = 1) {
  out.r = c[0] * k;
  out.g = c[1] * k;
  out.b = c[2] * k;
  out.a = a;
  out.ch = chars;
  out.shine = 0;
  return true;
}

const mix = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
const WHITE = [240, 244, 255];

/* =========================================================================
   Animals
   Each sampler works in sprite units: +u points the way the animal faces,
   v is lateral. `prep` runs once per frame per animal.
   ========================================================================= */

const ANIMALS = [
  {
    id: "butterflies",
    label: "Butterfly",
    swatch: [50, 135, 255],
    radius: 10,
    count: 14,
    speed: 5.2,
    turn: 3.2,
    phaseRate: 9,
    mode: "flow",
    hoverShy: true,
    hint: "Tap to scatter the butterflies",
    direction: 30,
    spread: 0.3,
    trail: { chars: ".'`·", color: [90, 150, 255], life: 1.1, at: [[-4, 0]] },
    variants: [
      { wing: [50, 135, 255], inner: [24, 64, 170], edge: [12, 22, 56] },
      { wing: [92, 176, 255], inner: [38, 92, 200], edge: [16, 30, 70] },
      { wing: [42, 96, 236], inner: [20, 46, 140], edge: [10, 15, 46] },
    ],
    prep(e) {
      const c = 0.5 + 0.5 * Math.cos(e.phase);
      e.f = 0.14 + 0.86 * Math.pow(c, 0.75);
    },
    wobble(e, t) {
      return 0.55 * Math.sin(t * 1.7 + e.seed * 5) + 0.25 * Math.sin(t * 3.3 + e.seed);
    },
    sample(u, v, e) {
      const av = Math.abs(v);
      const P = e.pal;
      if (ell(u, v, 5.0, 0, 1.15, 1.0) < 1) return hit([30, 40, 72]);
      if (av < 0.7 && u > -5.2 && u < 4.4) return hit([38, 50, 88]);
      if (u > 5.8 && u < 9.3) {
        const cv = 0.45 + (u - 5.8) * 0.5;
        if (Math.abs(av - cv) < 0.5) return glyph(u > 8.4 ? "o" : ".", [150, 180, 240], 0.9);
      }
      if (av < 0.6) return false;
      const w = (av - 0.6) / e.f;
      const d1 = sq((u - 0.8 - 0.42 * w) / 3.7) + sq((w - 4.4) / 4.7);
      const d2 = sq((u + 3.1 + 0.15 * w) / 3.1) + sq((w - 3.3) / 3.7);
      const d = Math.min(d1, d2);
      if (d >= 1) return false;
      const shade = 0.58 + 0.42 * e.f;
      if (d > 0.7) {
        if (vnoise(u * 1.1 + 3, w * 1.1, e.seed) > 0.7) return hit(WHITE, 1, 0, shade);
        return hit(P.edge, 1, 0, shade);
      }
      const c = w < 1.3 ? P.inner : mix(P.inner, P.wing, clamp((w - 1.3) / 2.4, 0, 1));
      return hit(c, 1, 0.35, shade);
    },
  },
  {
    id: "koi",
    label: "Koi",
    swatch: [244, 196, 44],
    radius: 13,
    count: 12,
    speed: 4.4,
    turn: 1.1,
    phaseRate: 5,
    mode: "wander",
    feeds: true,
    hint: "Click the water to feed the koi",
    retarget: [2.5, 6],
    direction: 0,
    spread: 0.9,
    trail: { chars: "~-~=", color: [150, 175, 210], life: 1.8, at: [[-10, 0]] },
    variants: [
      { base: [236, 232, 226], patch: [214, 48, 36], thr: 0.5 },
      { base: [236, 232, 226], patch: [205, 45, 35], thr: 0.55, dark: [30, 30, 34] },
      { base: [244, 196, 44], patch: [250, 150, 30], thr: 0.72 },
      { base: [240, 118, 38], patch: [255, 172, 72], thr: 0.68 },
      { base: [214, 220, 228], patch: [176, 186, 202], thr: 0.6 },
    ],
    prep(e, sway) {
      e.amp = 1.3 * (0.35 + sway);
    },
    sample(u, v, e) {
      if (u < -12.6 || u > 8.4) return false;
      const P = e.pal;
      const tw = clamp((8 - u) / 20, 0, 1);
      const vv = v - e.amp * Math.sin(e.phase - u * 0.34) * tw * tw * 1.6;
      const av = Math.abs(vv);
      let hw = 0;
      if (u > 3.6) hw = 3.0 * Math.sqrt(Math.max(0, 1 - sq((u - 3.6) / 4.7)));
      else if (u > -8) hw = 0.75 + 2.25 * Math.pow((u + 8) / 11.6, 1.25);
      if (av < hw) {
        if (u > 5.5 && u < 6.9 && av > hw - 1.15 && av < hw - 0.2) return hit([22, 22, 26]);
        const n = vnoise(u * 0.3 + e.seed * 7, vv * 0.42, e.seed);
        let c = n > P.thr ? P.patch : P.base;
        if (P.dark && vnoise(u * 0.45, vv * 0.5 + 9, e.seed + 3) > 0.68) c = P.dark;
        const k = hw - av < 0.65 ? 0.78 : av < 0.5 ? 1.05 : 1;
        return hit(c, 1, 0.2, k);
      }
      const fin = mix(P.base, WHITE, 0.25);
      if (u > 0.2 && u < 3.4 && ell(u + (av - hw) * 0.45, av, 1.6, hw + 1.1, 1.3, 1.3) < 1) return hit(fin, 0.55);
      if (u <= -7.4) {
        const t = -7.4 - u;
        const fw = 0.55 + t * 0.72;
        if (av < fw && !(t > 3.7 && av < (t - 3.7) * 1.1)) return hit(fin, 0.62);
      }
      return false;
    },
  },
  {
    id: "jellyfish",
    label: "Jellyfish",
    swatch: [232, 56, 182],
    scale: 1.35,
    radius: 17,
    count: 9,
    speed: 3.2,
    turn: 0.6,
    phaseRate: 2.6,
    mode: "flow",
    rippleChars: "°",
    hint: "Tap to make the jellyfish pulse away",
    onScare(e) {
      // start a fresh contraction right away
      e.phase = Math.floor(e.phase / TAU) * TAU + TAU + 0.1;
    },
    direction: 0,
    spread: 0.12,
    trail: { chars: "°.o", color: [220, 120, 210], life: 1.4, at: [[-15, -2], [-15, 2]] },
    variants: [
      { bell: [232, 56, 182], core: [255, 172, 230], arm: [240, 112, 202] },
      { bell: [168, 78, 240], core: [226, 182, 255], arm: [190, 122, 250] },
      { bell: [255, 96, 142], core: [255, 192, 208], arm: [255, 132, 172] },
    ],
    prep(e) {
      const c = Math.pow(Math.max(0, Math.sin(e.phase)), 2);
      e.c = c;
      e.Rw = 5.4 * (1 - 0.2 * c);
      e.H = 4.6 * (1 + 0.18 * c);
      e.speedMod = 0.35 + 1.4 * c;
    },
    wobble(e, t) {
      return 0.18 * Math.sin(t * 0.4 + e.seed * 3);
    },
    sample(u, v, e) {
      const av = Math.abs(v);
      const P = e.pal;
      if (u >= -0.5) {
        const d = sq(Math.max(u, 0) / e.H) + sq(v / e.Rw);
        if (d < 1) {
          if (u < 0 && ((Math.floor((v + 40) * 0.8) & 1) === 1)) return false;
          const glow = 1 + 0.35 * e.c;
          if (d < 0.32) return hit(P.core, 0.95, 0.2, glow);
          if (d > 0.78) return hit(P.bell, 0.95, 0, 0.72 * glow);
          return hit(P.bell, 0.95, 0.15, glow);
        }
        return false;
      }
      const depth = -u;
      if (depth > 16) return false;
      const armW = 1.5 + 0.5 * Math.sin(e.phase * 0.8 + depth * 0.6);
      if (depth < 8.5 && av < armW * (1 - depth / 12)) return glyph("$§%&", P.arm, 0.95 - depth * 0.05);
      const pull = 1 - 0.12 * e.c;
      for (let k = -4.3; k <= 4.4; k += 2.15) {
        if (Math.abs(k) < 1) continue;
        const cx = k * pull + 0.9 * Math.sin(e.phase * 0.7 + depth * 0.42 + k) * (depth / 12);
        if (Math.abs(v - cx) < 0.6) return glyph("()|:", P.arm, 0.85 * (1 - depth / 16), 0.8);
      }
      return false;
    },
  },
  {
    id: "dragonflies",
    label: "Dragonfly",
    swatch: [50, 220, 120],
    radius: 13,
    count: 11,
    speed: 8,
    turn: 4,
    phaseRate: 38,
    mode: "wander",
    hoverShy: true,
    hint: "Tap to send the dragonflies darting",
    retarget: [0.8, 2.6],
    direction: 60,
    spread: 0.55,
    trail: { chars: ".·", color: [120, 230, 170], life: 0.9, at: [[-12, 0]] },
    variants: [
      { body: [50, 220, 120], band: [24, 118, 90], eye: [30, 150, 110] },
      { body: [56, 200, 150], band: [20, 96, 80], eye: [24, 130, 100] },
      { body: [62, 170, 255], band: [24, 70, 150], eye: [40, 110, 200] },
    ],
    prep(e, sway, t) {
      e.beat = 0.8 + 0.2 * Math.cos(e.phase);
      const dart = 0.5 + 0.5 * Math.sin(t * 1.3 + e.seed * 9);
      e.speedMod = 0.12 + 1.7 * dart * dart;
    },
    sample(u, v, e) {
      const av = Math.abs(v);
      const P = e.pal;
      if (ell(u, v, 2.6, 0, 1.0, 1.5) < 1) return av > 0.5 ? hit(P.eye) : hit(P.body, 1, 0, 0.8);
      if (ell(u, v, 0.4, 0, 1.9, 1.15) < 1) return hit(P.body, 1, 0.2, 0.9);
      if (u < -1 && u > -12.5 && av < (u > -3 ? 0.62 : 0.5)) {
        return hit(((-u * 0.75) | 0) & 1 ? P.band : P.body, 1, 0.15);
      }
      if (av > 0.6) {
        const w = (av - 0.6) / e.beat;
        for (let k = 0; k < 2; k++) {
          const base = k ? -0.3 : 1.1;
          const tilt = k ? -0.12 : 0.22;
          const len = k ? 5.8 : 6.4;
          const perp = u - base - tilt * w;
          const d = sq((w - len * 0.5 - 0.2) / (len * 0.55)) + sq(perp / 1.15);
          if (d < 1) {
            if (w > len * 0.86 && Math.abs(perp) < 0.6) return hit([70, 84, 98], 0.9);
            return hit([196, 232, 255], d > 0.6 ? 0.55 : 0.38);
          }
        }
      }
      return false;
    },
  },
  {
    id: "frogs",
    label: "Frog",
    swatch: [104, 184, 76],
    radius: 11,
    count: 10,
    speed: 3.4,
    turn: 2,
    phaseRate: 3.2,
    mode: "wander",
    rippleChars: "o°",
    hint: "Tap to make the frogs leap",
    onScare(e) {
      // kick off a leap immediately
      e.phase = Math.floor(e.phase / TAU) * TAU + TAU + 0.05;
    },
    retarget: [2, 5],
    direction: 0,
    spread: 1,
    trail: { chars: "o°.", color: [120, 190, 150], life: 1.5, at: [[-6, 0]] },
    variants: [
      { skin: [104, 184, 76], spot: [52, 110, 40], eye: [196, 224, 112] },
      { skin: [150, 170, 70], spot: [82, 96, 36], eye: [214, 214, 120] },
      { skin: [72, 170, 130], spot: [30, 100, 80], eye: [170, 226, 160] },
    ],
    prep(e) {
      const s = Math.max(0, Math.sin(e.phase));
      e.ext = 0.5 + 0.5 * Math.sin(e.phase - 0.5);
      e.speedMod = 0.08 + 2.6 * s * s * s;
    },
    sample(u, v, e) {
      const av = Math.abs(v);
      const P = e.pal;
      if (ell(u, av, 3.1, 1.85, 1.0, 1.0) < 1) {
        if (ell(u, av, 3.25, 2.0, 0.48, 0.48) < 1) return hit([16, 22, 16]);
        return hit(P.eye);
      }
      const rv = 3.0 * (1 - 0.28 * Math.max(0, (u - 0.4) / 4.6));
      if (ell(u, v, 0.4, 0, 4.6, rv) < 1) {
        if (vnoise(u * 0.55 + 4, v * 0.55, e.seed) > 0.68) return hit(P.spot);
        return hit(P.skin, 1, 0.15, av < 0.6 ? 1.08 : 1);
      }
      const x = e.ext;
      const kx = lerp(-1.2, -5.2, x);
      const ky = lerp(4.8, 3.4, x);
      const fx = lerp(-4.4, -9.8, x);
      const fy = lerp(4.6, 2.9, x);
      if (segDist(u, av, -2.6, 2.0, kx, ky) < 0.95 || segDist(u, av, kx, ky, fx, fy) < 0.7) return hit(P.skin, 1, 0, 0.84);
      if (ell(u, av, fx - 0.6, fy, 1.3, 1.1) < 1) return hit(P.skin, 0.9, 0, 0.72);
      const hx = lerp(3.8, 3.2, x);
      const hy = lerp(4.2, 4.4, x);
      if (segDist(u, av, 2.0, 2.3, hx, hy) < 0.55) return hit(P.skin, 1, 0, 0.84);
      return false;
    },
  },
  {
    id: "cranes",
    label: "Crane",
    swatch: [214, 220, 238],
    scale: 1.15,
    radius: 15,
    count: 8,
    speed: 5.5,
    turn: 0.5,
    phaseRate: 3.4,
    mode: "flow",
    hint: "Tap to turn the flock",
    direction: 315,
    spread: 0.12,
    trail: { chars: "'`.", color: [190, 200, 225], life: 1.0, at: [[-9, 0]] },
    variants: [
      { white: [226, 230, 240], black: [44, 46, 54], feather: [78, 82, 96], crown: [222, 42, 42] },
      { white: [214, 220, 238], black: [50, 54, 62], feather: [88, 92, 106], crown: [210, 52, 52] },
      { white: [172, 180, 196], black: [64, 68, 78], feather: [98, 104, 120], crown: [200, 56, 56] },
    ],
    prep(e) {
      e.f = 0.55 + 0.45 * Math.cos(e.phase);
      e.span = 3.5 + 9.5 * e.f;
    },
    wobble(e, t) {
      return 0.08 * Math.sin(t * 0.5 + e.seed * 2);
    },
    sample(u, v, e) {
      const av = Math.abs(v);
      const P = e.pal;
      if (u > 9.0 && u < 10.8 && av < 0.34) return hit([196, 186, 136]);
      if (ell(u, v, 8.3, 0, 0.95, 0.78) < 1) return u > 8.3 && av < 0.42 ? hit(P.crown) : hit(P.black);
      if (u > 2.3 && u <= 8.3 && av < 0.5) return hit(u > 4.6 ? P.black : P.white);
      if (ell(u, v, -1, 0, 3.8, 1.45) < 1) return hit(P.white, 1, 0.1);
      if (u < -4.4 && u > -6.0 && av < 0.9) return hit(P.black);
      if (u <= -5.6 && u > -10.5 && Math.abs(av - 0.45) < 0.32) return glyph(":|", [130, 130, 136], 0.8);
      if (av >= 1.1 && av < 1.1 + e.span) {
        const w = av - 1.1;
        const s = w / e.span;
        const uf = 1.5 - 1.7 * s - (s > 0.82 ? sq((s - 0.82) * 9) * 0.5 : 0);
        const ub = -2.5 - 1.0 * s + (s > 0.74 ? sq((s - 0.74) * 6.5) : 0);
        if (u < uf && u > ub) {
          if (u - ub < 0.55 && ((w * 1.4) | 0) & 1) return false;
          const shade = 0.72 + 0.28 * e.f;
          if (s > 0.84 || (s < 0.74 && u - ub < (uf - ub) * 0.4)) return hit(P.feather, 1, 0, shade);
          return hit(P.white, 1, 0.1, shade);
        }
      }
      return false;
    },
  },
  {
    id: "crabs",
    label: "Crab",
    swatch: [204, 82, 52],
    scale: 1.2,
    radius: 11,
    count: 10,
    speed: 2.8,
    turn: 2,
    phaseRate: 14,
    mode: "wander",
    hoverShy: true,
    rippleChars: ":.",
    hint: "Tap near the crabs to startle them",
    retarget: [2, 6],
    direction: 90,
    spread: 1,
    facing: Math.PI / 2,
    trail: { chars: ":.;", color: [200, 160, 120], life: 1.6, at: [[0, -5], [0, 5]] },
    variants: [
      { shell: [204, 82, 52], dark: [120, 40, 26], claw: [226, 110, 70] },
      { shell: [226, 124, 48], dark: [140, 64, 26], claw: [240, 150, 80] },
      { shell: [170, 56, 50], dark: [96, 28, 26], claw: [200, 84, 70] },
    ],
    prep(e, sway, t) {
      const walk = 0.5 + 0.5 * Math.sin(t * 0.7 + e.seed * 11);
      e.walk = e.scared > 0 ? 1 : walk > 0.3 ? walk : 0;
      e.speedMod = 1.3 * e.walk;
      e.phaseMod = e.walk;
      e.open = 0.5 + 0.5 * Math.sin(t * 1.7 + e.seed * 4);
    },
    sample(u, v, e) {
      const av = Math.abs(v);
      const P = e.pal;
      const d = ell(u, v, 0, 0, 3.0, 5.0);
      if (d < 1 && u < 3.0) {
        if (vnoise(u * 0.7, v * 0.7 + 5, e.seed) > 0.72) return hit(P.dark);
        if (d > 0.75) return hit(mix(P.shell, P.dark, 0.45));
        return hit(P.shell, 1, 0.15, u > 1 && av < 2 ? 1.15 : 1);
      }
      if (u >= 3.0 && u < 4.4 && Math.abs(av - 1.3) < 0.4) return u > 3.8 ? hit([20, 20, 20]) : hit(P.dark);
      if (segDist(u, av, 2.2, 3.0, 4.2, 4.0) < 0.7) return hit(P.claw, 1, 0, 0.9);
      if (ell(u, av, 5.6, 4.1, 1.9, 1.5) < 1) {
        if (u > 5.9 && Math.abs(av - 4.1) < 0.5 * e.open) return false;
        return hit(P.claw, 1, 0.2);
      }
      const side = v > 0 ? 0 : Math.PI;
      for (let i = 0; i < 4; i++) {
        const ub = 1.0 - i * 1.2;
        const ab = 4.5 - Math.abs(i - 1.5) * 0.2;
        const jig = 0.6 * Math.sin(e.phase + i * 1.9 + side);
        const ku = ub * 1.3 + 0.3 + jig * 0.5;
        const ut = ub * 1.85 - 0.6 + jig;
        if (segDist(u, av, ub, ab, ku, 7.3) < 0.5) return hit(P.shell, 1, 0, 0.85);
        if (segDist(u, av, ku, 7.3, ut, 9.8) < 0.45) return hit(P.dark, 1, 0, 1.15);
      }
      return false;
    },
  },
];

const ANIMAL_BY_ID = Object.fromEntries(ANIMALS.map((a) => [a.id, a]));

/* =========================================================================
   Settings
   ========================================================================= */

const STORAGE_KEY = "asciiNewtab.v1";

function defaultTune() {
  return Object.fromEntries(ANIMALS.map((a) => [a.id, { direction: a.direction, spread: a.spread }]));
}

const DEFAULTS = {
  animal: "butterflies",
  name: "",
  clock24: false,
  shortcuts: true,
  density: 1,
  speed: 1,
  size: 1,
  depth: 0.6,
  sway: 0.5,
  cell: 9,
  trails: true,
  bokeh: true,
  random: false,
  reach: 220,
  scare: 1,
  tune: defaultTune(),
};

let settings = structuredClone(DEFAULTS);

const hasChromeStorage = typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync;

async function loadSettings() {
  let saved = null;
  try {
    if (hasChromeStorage) {
      const res = await chrome.storage.sync.get(STORAGE_KEY);
      saved = res[STORAGE_KEY] || null;
    } else {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    }
  } catch {
    saved = null;
  }
  settings = sanitizeSettings(saved);
}

// Stored settings can come from older versions, another device or a corrupted
// sync entry, so every field is type-checked and clamped before use.
function sanitizeSettings(raw) {
  const s = structuredClone(DEFAULTS);
  if (!raw || typeof raw !== "object") return s;
  const ranges = Object.fromEntries(CONTROLS.filter((c) => c.type === "range").map((c) => [c.key, c]));
  const num = (v, c, fallback) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, c.min, c.max) : fallback);

  for (const key of Object.keys(DEFAULTS)) {
    if (key === "tune" || !(key in raw)) continue;
    const v = raw[key];
    const def = DEFAULTS[key];
    if (typeof def === "boolean") s[key] = typeof v === "boolean" ? v : def;
    else if (typeof def === "number") s[key] = ranges[key] ? num(v, ranges[key], def) : typeof v === "number" && Number.isFinite(v) ? v : def;
    else if (typeof def === "string") s[key] = typeof v === "string" ? v : def;
  }
  s.name = s.name.slice(0, 40);
  if (!ANIMAL_BY_ID[s.animal]) s.animal = DEFAULTS.animal;

  const tune = raw.tune && typeof raw.tune === "object" ? raw.tune : {};
  for (const A of ANIMALS) {
    const t = tune[A.id] && typeof tune[A.id] === "object" ? tune[A.id] : {};
    s.tune[A.id] = {
      direction: num(t.direction, ranges.direction, A.direction),
      spread: num(t.spread, ranges.spread, A.spread),
    };
  }
  return s;
}

let saveTimer = 0;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      if (hasChromeStorage) chrome.storage.sync.set({ [STORAGE_KEY]: settings });
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* storage is best effort */
    }
  }, 250);
}

/* =========================================================================
   Renderer
   ========================================================================= */

const world = document.getElementById("world");
const bokehCanvas = document.getElementById("bokeh");
const ctx = world.getContext("2d", { alpha: false });
const bctx = bokehCanvas.getContext("2d");

const BG = [13, 16, 22];
const BG_PACKED = (255 << 24) | (BG[2] << 16) | (BG[1] << 8) | BG[0];
const GRID_LINE = "rgba(5, 6, 9, 0.94)";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const R = {
  dpr: 1,
  W: 0,
  H: 0,
  cell: 9,
  cols: 0,
  rows: 0,
  line: 1,
  lo: document.createElement("canvas"),
  loCtx: null,
  img: null,
  buf: null,
  blo: document.createElement("canvas"),
  bloCtx: null,
  bimg: null,
  bbuf: null,
  prevBbuf: null,
  bokehHasContent: false,
  overlay: document.createElement("canvas"),
  occ: null,
  tLife: null,
  tChar: null,
  tCol: null,
  font: "",
};
R.loCtx = R.lo.getContext("2d");
R.bloCtx = R.blo.getContext("2d");

function resize() {
  R.dpr = window.devicePixelRatio || 1;
  R.W = Math.round(window.innerWidth * R.dpr);
  R.H = Math.round(window.innerHeight * R.dpr);
  R.cell = Math.max(4, Math.round(settings.cell * R.dpr));
  R.line = Math.max(1, Math.round(R.dpr));
  R.cols = Math.ceil(R.W / R.cell) + 1;
  R.rows = Math.ceil(R.H / R.cell) + 1;

  for (const c of [world, bokehCanvas]) {
    c.width = R.W;
    c.height = R.H;
  }

  R.lo.width = R.blo.width = R.cols;
  R.lo.height = R.blo.height = R.rows;
  R.img = R.loCtx.createImageData(R.cols, R.rows);
  R.buf = new Uint32Array(R.img.data.buffer);
  R.bimg = R.bloCtx.createImageData(R.cols, R.rows);
  R.bbuf = new Uint32Array(R.bimg.data.buffer);
  R.prevBbuf = new Uint32Array(R.bbuf.length);
  R.bokehHasContent = false;

  const n = R.cols * R.rows;
  R.occ = new Int16Array(n);
  R.tLife = new Float32Array(n);
  R.tChar = new Uint8Array(n);
  R.tCol = new Uint8Array(n * 3);

  R.font = `600 ${Math.round(R.cell * 1.02)}px "Geist Mono", ui-monospace, monospace`;
  drawOverlay();
}

function drawOverlay() {
  const o = R.overlay;
  o.width = R.W;
  o.height = R.H;
  const g = o.getContext("2d");
  g.clearRect(0, 0, R.W, R.H);
  g.fillStyle = GRID_LINE;
  for (let i = 0; i <= R.cols; i++) g.fillRect(i * R.cell, 0, R.line, R.H);
  for (let j = 0; j <= R.rows; j++) g.fillRect(0, j * R.cell, R.W, R.line);
  const rg = g.createRadialGradient(R.W / 2, R.H * 0.45, Math.min(R.W, R.H) * 0.2, R.W / 2, R.H * 0.5, Math.hypot(R.W, R.H) * 0.62);
  rg.addColorStop(0, "rgba(0,0,0,0)");
  rg.addColorStop(1, "rgba(0,0,0,0.55)");
  g.fillStyle = rg;
  g.fillRect(0, 0, R.W, R.H);
}

/* ---------- entities ---------- */

let entities = [];
let bokehs = [];
let seedCounter = 1;
let simTime = 0;
let current = DEFAULTS.animal; // the animal shown in this tab (can differ from the saved pick in random mode)
const pointer = { x: -1e9, y: -1e9, active: false };
const foods = []; // koi pellets: { x, y, vx, vy, age, life, tint }
const ripples = []; // tap feedback: { x, y, age, dur, maxR, chars, color }

function scaleFor(e) {
  const far = 1 - settings.depth * 0.62;
  return settings.size * (e.A.scale || 1) * lerp(far, 1.12, e.z) * (e.bokeh ? 1.7 : 1);
}

function makeEntity(A, opts = {}) {
  const tune = settings.tune[A.id];
  const dirRad = ((tune.direction - 90) * Math.PI) / 180;
  const e = {
    A,
    x: opts.x ?? rand(0, R.W),
    y: opts.y ?? rand(0, R.H),
    z: opts.z ?? Math.pow(Math.random(), 0.85),
    seed: (seedCounter++ * 2654435761) >>> 16,
    pal: pick(A.variants),
    phase: rand(0, TAU),
    rateMul: rand(0.85, 1.15),
    speedMul: rand(0.75, 1.25),
    baseOff: rand(-1, 1),
    heading: 0,
    target: 0,
    retargetAt: 0,
    fade: opts.fade ?? 0,
    leaving: false,
    bokeh: !!opts.bokeh,
    speedMod: 1,
    phaseMod: 1,
    lastTrail: -1,
    trailFlip: 0,
    scared: 0,
    scareX: 0,
    scareY: 0,
  };
  e.heading = e.target = dirRad + (A.mode === "flow" ? e.baseOff * Math.PI * tune.spread * 0.35 : rand(-1, 1) * Math.PI * tune.spread);
  return e;
}

function desiredCount(A) {
  const area = (window.innerWidth * window.innerHeight) / (1440 * 900);
  return Math.max(1, Math.round(A.count * settings.density * clamp(area, 0.35, 2.2)));
}

function syncPopulation(initial = false) {
  const A = ANIMAL_BY_ID[current];
  const live = entities.filter((e) => !e.leaving && e.A === A);
  const want = desiredCount(A);
  if (live.length < want) {
    for (let i = live.length; i < want; i++) entities.push(makeEntity(A, { fade: initial ? 1 : 0 }));
  } else if (live.length > want) {
    live.slice(want).forEach((e) => (e.leaving = true));
  }
  const bWant = settings.bokeh && !reducedMotion.matches ? 2 : 0;
  bokehs = bokehs.filter((b) => b.A === A || b.fade > 0);
  bokehs.forEach((b) => {
    if (b.A !== A) b.leaving = true;
  });
  const liveB = bokehs.filter((b) => !b.leaving);
  for (let i = liveB.length; i < bWant; i++) bokehs.push(makeEntity(A, { bokeh: true, z: 1, fade: initial ? 1 : 0 }));
  liveB.slice(bWant).forEach((b) => (b.leaving = true));
}

function showAnimal(id) {
  if (!ANIMAL_BY_ID[id] || id === current) return false;
  current = id;
  entities.forEach((e) => (e.leaving = true));
  bokehs.forEach((b) => (b.leaving = true));
  foods.length = 0;
  syncPopulation();
  showHint();
  return true;
}

function switchAnimal(id) {
  if (!showAnimal(id)) return;
  settings.animal = id;
  rememberShown(id);
  saveSettings();
}

/* ---------- taps: feeding and startling ---------- */

function tapReach() {
  return settings.reach * R.dpr;
}

function addRipple(x, y, opts = {}) {
  ripples.push({ x, y, age: 0, dur: opts.dur ?? 0.9, maxR: opts.maxR ?? 6, chars: opts.chars ?? "·", color: opts.color ?? [200, 210, 230] });
  if (ripples.length > 24) ripples.shift();
}

function tap(x, y) {
  const A = ANIMAL_BY_ID[current];
  const pale = mix(A.swatch, WHITE, 0.55);
  hideHint();

  if (A.feeds) {
    const n = 6 + ((Math.random() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const r = Math.sqrt(Math.random()) * 2.6 * R.cell;
      const s = rand(0.3, 1.2) * R.cell;
      foods.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0, life: rand(14, 18), tint: rand(0.85, 1.12) });
    }
    while (foods.length > 80) foods.shift();
    addRipple(x, y, { dur: 1.3, maxR: 7, chars: "~", color: [150, 185, 220] });
    return;
  }

  const reach = tapReach();
  for (const e of entities) {
    if (e.leaving) continue;
    const dx = e.x - x;
    const dy = e.y - y;
    const d = Math.hypot(dx, dy) || 1;
    const lim = reach + A.radius * scaleFor(e) * R.cell;
    if (d > lim) continue;
    const s = 0.45 + 0.55 * (1 - d / lim);
    e.scared = Math.max(e.scared, s);
    e.scareX = dx / d;
    e.scareY = dy / d;
    if (A.onScare) A.onScare(e);
  }
  addRipple(x, y, { dur: 0.75, maxR: Math.max(4, (reach / R.cell) * 0.45), chars: A.rippleChars || "·", color: pale });
}

/* ---------- simulation ---------- */

function step(dt) {
  const motion = reducedMotion.matches ? 0.3 : 1;
  const sp = settings.speed * motion;
  simTime += dt * motion;
  const t = simTime;
  const all = entities.concat(bokehs);
  const reachPx = tapReach();

  // pellets drift apart a little, then sit and slowly dissolve
  for (const f of foods) {
    f.age += dt;
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    f.vx *= Math.pow(0.12, dt);
    f.vy *= Math.pow(0.12, dt);
  }
  for (let i = foods.length - 1; i >= 0; i--) if (foods[i].age > foods[i].life || foods[i].eaten) foods.splice(i, 1);

  for (const r of ripples) r.age += dt;
  while (ripples.length && ripples[0].age > ripples[0].dur) ripples.shift();

  for (const e of all) {
    const A = e.A;
    const tune = settings.tune[A.id];
    const dirRad = ((tune.direction - 90) * Math.PI) / 180;

    e.fade = e.leaving ? Math.max(0, e.fade - dt / 0.6) : Math.min(1, e.fade + dt / 0.9);
    if (e.scared > 0) e.scared = Math.max(0, e.scared - dt / 1.4);
    const scare = e.scared * settings.scare;

    e.speedMod = 1;
    e.phaseMod = 1;
    A.prep(e, settings.sway, t);
    if (scare > 0) {
      e.speedMod = Math.max(e.speedMod, 0.9);
      e.phaseMod = Math.max(e.phaseMod, 1) * (1 + scare * 1.6);
    }
    e.phase += dt * A.phaseRate * e.rateMul * e.phaseMod * (0.55 + 0.45 * sp);

    // where does it want to go?
    if (A.mode === "flow") {
      e.target = dirRad + e.baseOff * Math.PI * tune.spread * 0.35 + (A.wobble ? A.wobble(e, t) * (0.4 + settings.sway * 1.2) : 0);
    } else if (t >= e.retargetAt) {
      e.target = dirRad + rand(-1, 1) * Math.PI * tune.spread;
      e.retargetAt = t + rand(A.retarget[0], A.retarget[1]);
    }

    let dx = Math.cos(e.target);
    let dy = Math.sin(e.target);
    const k = scaleFor(e);
    const reach = A.radius * k * R.cell;
    let boost = 1;
    let turnMul = 1;
    let crowd = 1.6;

    // koi: find the nearest pellet in range and go for it
    if (A.feeds && foods.length && !e.bokeh && !e.leaving) {
      const hx = e.x + Math.cos(e.heading) * 6.5 * k * R.cell;
      const hy = e.y + Math.sin(e.heading) * 6.5 * k * R.cell;
      // close koi rush in; koi further out notice more slowly and drift over
      const sense = reachPx * 2.6;
      let best = null;
      let bestD = sense;
      for (const f of foods) {
        if (f.eaten) continue;
        const d = Math.hypot(f.x - hx, f.y - hy);
        if (d < bestD) {
          bestD = d;
          best = f;
        }
      }
      if (best) {
        const close = clamp(1 - bestD / reachPx, 0, 1);
        const far = bestD > reachPx;
        const fx = (best.x - hx) / (bestD || 1);
        const fy = (best.y - hy) / (bestD || 1);
        const pull = far ? 2.2 : 3 + 5 * close;
        dx += fx * pull;
        dy += fy * pull;
        boost = far ? 3.2 : 3.6 + 3.0 * close;
        turnMul = far ? 2.2 : 2.6 + 3.5 * close;
        crowd = far ? 0.8 : 0.35;
        if (bestD < 3.5 * k * R.cell) boost *= 0.45;
        if (bestD < (1.3 * k + 0.8) * R.cell && best.age > 0.4 && t >= (e.nextBite || 0)) {
          best.eaten = true;
          e.nextBite = t + rand(0.5, 0.9);
          addRipple(best.x, best.y, { dur: 0.7, maxR: 2.5, chars: "°", color: [170, 200, 230] });
          e.retargetAt = t + rand(0.4, 1.4);
        }
      }
    }

    if (!e.bokeh) {
      for (const o of entities) {
        if (o === e || o.leaving || Math.abs(o.z - e.z) > 0.35) continue;
        const ox = e.x - o.x;
        const oy = e.y - o.y;
        const d = Math.hypot(ox, oy);
        const lim = (reach + o.A.radius * scaleFor(o) * R.cell) * 0.75;
        if (d > 0 && d < lim) {
          const w = (1 - d / lim) * crowd;
          dx += (ox / d) * w;
          dy += (oy / d) * w;
        }
      }
    }

    if (scare > 0 && !e.bokeh) {
      dx += e.scareX * 7 * scare;
      dy += e.scareY * 7 * scare;
      boost *= 1 + 2.2 * scare;
      turnMul *= 1 + 4 * scare;
    }

    if (A.hoverShy && pointer.active && !e.bokeh) {
      const px = e.x - pointer.x;
      const py = e.y - pointer.y;
      const d = Math.hypot(px, py);
      const lim = reach + 70 * R.dpr;
      if (d > 0 && d < lim) {
        const w = (1 - d / lim) * 2.5;
        dx += (px / d) * w;
        dy += (py / d) * w;
        boost *= 1 + (1 - d / lim) * 0.9;
        turnMul *= 1.8;
      }
    }

    const desired = Math.atan2(dy, dx);
    const turn = A.turn * turnMul * dt;
    e.heading += clamp(angleDiff(desired, e.heading), -turn, turn);

    const parallax = e.bokeh ? 0.55 : 0.55 + 0.45 * e.z;
    const v = A.speed * e.speedMul * e.speedMod * sp * parallax * boost * R.cell * k * 0.6;
    e.x += Math.cos(e.heading) * v * dt;
    e.y += Math.sin(e.heading) * v * dt;

    // wrap around, re-entering at a fresh spot along the far edge
    const m = reach + 4 * R.cell;
    if (e.x < -m) {
      e.x = R.W + m;
      e.y = rand(0, R.H);
    } else if (e.x > R.W + m) {
      e.x = -m;
      e.y = rand(0, R.H);
    }
    if (e.y < -m) {
      e.y = R.H + m;
      e.x = rand(0, R.W);
    } else if (e.y > R.H + m) {
      e.y = -m;
      e.x = rand(0, R.W);
    }
  }

  entities = entities.filter((e) => !(e.leaving && e.fade <= 0));
  bokehs = bokehs.filter((e) => !(e.leaving && e.fade <= 0));
}

/* ---------- drawing ---------- */

const glyphs = [];
const rgbaCache = new Map();

function cachedRgba(r, g, b, a) {
  const ri = r < 0 ? 0 : r > 255 ? 255 : r | 0;
  const gi = g < 0 ? 0 : g > 255 ? 255 : g | 0;
  const bi = b < 0 ? 0 : b > 255 ? 255 : b | 0;
  const ai = a <= 0 ? 0 : a >= 1 ? 255 : (a * 255 + 0.5) | 0;
  const key = ((ri << 16) | (gi << 8) | bi) * 256 + ai;
  let value = rgbaCache.get(key);
  if (value === undefined) {
    if (rgbaCache.size > 2048) rgbaCache.clear();
    value = `rgba(${ri},${gi},${bi},${(ai / 255).toFixed(3)})`;
    rgbaCache.set(key, value);
  }
  return value;
}

function rasterize(e, order, buf, transparentBg) {
  const A = e.A;
  const k = scaleFor(e);
  const cx = e.x / R.cell;
  const cy = e.y / R.cell;
  const rad = A.radius * k;
  const i0 = Math.max(0, Math.floor(cx - rad));
  const i1 = Math.min(R.cols - 1, Math.ceil(cx + rad));
  const j0 = Math.max(0, Math.floor(cy - rad));
  const j1 = Math.min(R.rows - 1, Math.ceil(cy + rad));
  if (i0 > i1 || j0 > j1) return false;

  const ang = e.heading + (A.facing || 0);
  const cs = Math.cos(ang) / k;
  const sn = Math.sin(ang) / k;
  const bright = e.bokeh ? 1 : lerp(0.38, 1, e.z);
  const fade = e.fade;
  const tick = (simTime * 5) | 0;
  const cols = R.cols;
  const occ = R.occ;
  let wrote = false;

  for (let j = j0; j <= j1; j++) {
    const dy = j + 0.5 - cy;
    for (let i = i0; i <= i1; i++) {
      const dx = i + 0.5 - cx;
      const u = dx * cs + dy * sn;
      const v = -dx * sn + dy * cs;
      if (!A.sample(u, v, e)) continue;
      const idx = j * cols + i;
      const a = out.a * fade;
      if (a <= 0.01) continue;

      if (out.ch) {
        if (transparentBg) continue;
        const set = out.ch;
        const ch = set.length > 1 ? set[(hash2(i, j, e.seed + tick) * set.length) | 0] : set;
        glyphs.push(i, j, order, out.r * bright, out.g * bright, out.b * bright, a * (0.45 + 0.55 * bright), ch);
        continue;
      }

      const jit = 0.86 + 0.28 * hash2(i, j, e.seed);
      let r = out.r * jit;
      let g = out.g * jit;
      let b = out.b * jit;
      if (out.shine && hash2(i, j, e.seed ^ 77) < out.shine * 0.18) {
        r = lerp(r, 245, 0.65);
        g = lerp(g, 248, 0.65);
        b = lerp(b, 255, 0.65);
      }

      if (transparentBg) {
        const al = clamp(a * 255, 0, 255) | 0;
        buf[idx] = (al << 24) | (clamp(b, 0, 255) << 16) | (clamp(g, 0, 255) << 8) | clamp(r, 0, 255);
        wrote = true;
        continue;
      }

      const p = buf[idx];
      const t = a * bright;
      const pr = p & 255;
      const pg = (p >>> 8) & 255;
      const pb = (p >>> 16) & 255;
      r = clamp(lerp(pr, r, t), 0, 255) | 0;
      g = clamp(lerp(pg, g, t), 0, 255) | 0;
      b = clamp(lerp(pb, b, t), 0, 255) | 0;
      buf[idx] = (255 << 24) | (b << 16) | (g << 8) | r;
      if (a > 0.5) occ[idx] = order;
      wrote = true;
    }
  }
  return wrote;
}

function emitTrails(e, dt) {
  if (!settings.trails || e.bokeh || e.fade < 0.5) return;
  const A = e.A;
  const tr = A.trail;
  const k = scaleFor(e);
  const ang = e.heading + (A.facing || 0);
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  e.trailFlip = (e.trailFlip + 1) % tr.at.length;
  const [tu, tv] = tr.at[e.trailFlip];
  const wx = e.x / R.cell + (tu * c - tv * s) * k;
  const wy = e.y / R.cell + (tu * s + tv * c) * k;
  const i = Math.floor(wx);
  const j = Math.floor(wy);
  if (i < 0 || j < 0 || i >= R.cols || j >= R.rows) return;
  const idx = j * R.cols + i;
  if (idx === e.lastTrail) return;
  e.lastTrail = idx;
  if (Math.random() > 0.75) return;
  const bright = lerp(0.35, 0.9, e.z);
  R.tLife[idx] = bright;
  R.tChar[idx] = (Math.random() * tr.chars.length) | 0;
  R.tCol[idx * 3] = tr.color[0];
  R.tCol[idx * 3 + 1] = tr.color[1];
  R.tCol[idx * 3 + 2] = tr.color[2];
}

let trailChars = ".";

function render(dt) {
  const buf = R.buf;
  buf.fill(BG_PACKED);
  R.occ.fill(-1);
  glyphs.length = 0;

  const sorted = entities.slice().sort((a, b) => a.z - b.z);
  for (let n = 0; n < sorted.length; n++) {
    rasterize(sorted[n], n, buf, false);
    emitTrails(sorted[n], dt);
  }
  drawFood(buf);

  R.loCtx.putImageData(R.img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(R.lo, 0, 0, R.cols * R.cell, R.rows * R.cell);
  ctx.drawImage(R.overlay, 0, 0);

  ctx.font = R.font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const half = R.cell / 2 + R.line / 2;

  // trails fade out underneath the animals
  const A = ANIMAL_BY_ID[current];
  trailChars = A.trail.chars;
  const life = R.tLife;
  const decay = dt / A.trail.life;
  const occ = R.occ;
  let lastFillStyle = "";
  for (let idx = 0; idx < life.length; idx++) {
    const l = life[idx];
    if (l <= 0) continue;
    const nl = l - decay;
    life[idx] = nl;
    if (nl <= 0.02 || occ[idx] >= 0) continue;
    const i = idx % R.cols;
    const j = (idx / R.cols) | 0;
    const style = cachedRgba(R.tCol[idx * 3], R.tCol[idx * 3 + 1], R.tCol[idx * 3 + 2], nl * 0.55);
    if (style !== lastFillStyle) {
      ctx.fillStyle = style;
      lastFillStyle = style;
    }
    ctx.fillText(trailChars[R.tChar[idx] % trailChars.length], i * R.cell + half, j * R.cell + half);
  }

  for (let g = 0; g < glyphs.length; g += 8) {
    const i = glyphs[g];
    const j = glyphs[g + 1];
    const order = glyphs[g + 2];
    if (occ[j * R.cols + i] > order) continue;
    const style = cachedRgba(glyphs[g + 3], glyphs[g + 4], glyphs[g + 5], glyphs[g + 6]);
    if (style !== lastFillStyle) {
      ctx.fillStyle = style;
      lastFillStyle = style;
    }
    ctx.fillText(glyphs[g + 7], i * R.cell + half, j * R.cell + half);
  }

  drawRipples(half);

  // out-of-focus foreground animals
  if (bokehs.length) {
    const bbuf = R.bbuf;
    bbuf.fill(0);
    let wroteBokeh = false;
    for (const b of bokehs) {
      if (rasterize(b, 0, bbuf, true)) wroteBokeh = true;
    }
    if (!wroteBokeh) {
      if (R.bokehHasContent) {
        bctx.clearRect(0, 0, R.W, R.H);
        R.prevBbuf.fill(0);
        R.bokehHasContent = false;
      }
    } else {
      const prevBbuf = R.prevBbuf;
      let changed = !R.bokehHasContent;
      if (!changed) {
        for (let idx = 0; idx < bbuf.length; idx++) {
          if (bbuf[idx] !== prevBbuf[idx]) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        prevBbuf.set(bbuf);
        R.bokehHasContent = true;
        bctx.clearRect(0, 0, R.W, R.H);
        R.bloCtx.putImageData(R.bimg, 0, 0);
        bctx.imageSmoothingEnabled = false;
        bctx.drawImage(R.blo, 0, 0, R.cols * R.cell, R.rows * R.cell);
      }
    }
  } else if (R.bokehHasContent) {
    bctx.clearRect(0, 0, R.W, R.H);
    R.prevBbuf.fill(0);
    R.bokehHasContent = false;
  }
}

// pellets float on the surface, so they sit above the koi
const FOOD = [204, 126, 58];
function drawFood(buf) {
  const occ = R.occ;
  for (const f of foods) {
    const i = Math.floor(f.x / R.cell);
    const j = Math.floor(f.y / R.cell);
    if (i < 0 || j < 0 || i >= R.cols || j >= R.rows) continue;
    const pop = clamp(f.age / 0.18, 0, 1);
    const a = pop * clamp((f.life - f.age) / 2.5, 0, 1);
    if (a <= 0.02) continue;
    const idx = j * R.cols + i;
    const p = buf[idx];
    const r = clamp(lerp(p & 255, FOOD[0] * f.tint, a), 0, 255) | 0;
    const g = clamp(lerp((p >>> 8) & 255, FOOD[1] * f.tint, a), 0, 255) | 0;
    const b = clamp(lerp((p >>> 16) & 255, FOOD[2] * f.tint, a), 0, 255) | 0;
    buf[idx] = (255 << 24) | (b << 16) | (g << 8) | r;
    occ[idx] = 32000;
  }
}

function drawRipples(half) {
  for (const rp of ripples) {
    const p = clamp(rp.age / rp.dur, 0, 1);
    const radius = 0.6 + rp.maxR * (1 - Math.pow(1 - p, 2.2));
    const alpha = Math.pow(1 - p, 1.3) * 0.8;
    if (alpha <= 0.02) continue;
    const ci = rp.x / R.cell;
    const cj = rp.y / R.cell;
    const n = Math.max(8, Math.ceil(TAU * radius * 1.15));
    const seen = new Set();
    ctx.fillStyle = cachedRgba(rp.color[0], rp.color[1], rp.color[2], alpha);
    for (let q = 0; q < n; q++) {
      const a = (q / n) * TAU;
      const i = Math.floor(ci + Math.cos(a) * radius);
      const j = Math.floor(cj + Math.sin(a) * radius);
      const key = i * 65536 + j;
      if (seen.has(key) || i < 0 || j < 0 || i >= R.cols || j >= R.rows) continue;
      seen.add(key);
      ctx.fillText(rp.chars[q % rp.chars.length], i * R.cell + half, j * R.cell + half);
    }
  }
}

// Large or high-DPI screens can make a full frame expensive. When the average
// frame cost gets close to the 60 fps budget, drop to ~30 fps; go back up
// once it is comfortably cheap again.
let last = 0;
let frameCost = 0;
let throttled = false;
function frame(now) {
  requestAnimationFrame(frame);
  // a zero-sized window (still loading, minimised) has nothing to draw into
  if (!R.W || !R.H) return;
  if (throttled && last && now - last < 31) return;
  const dt = last ? clamp((now - last) / 1000, 0, 0.05) : 0.016;
  last = now;
  const t0 = performance.now();
  step(dt);
  render(dt);
  frameCost = lerp(frameCost, performance.now() - t0, 0.05);
  if (!throttled && frameCost > 11) throttled = true;
  else if (throttled && frameCost < 6) throttled = false;
}

/* =========================================================================
   UI: greeting, clock, search, shortcuts
   ========================================================================= */

const $ = (id) => document.getElementById(id);

function updateClock() {
  const now = new Date();
  const h = now.getHours();
  const name = settings.name.trim();
  let greet;
  if (h < 5 || h >= 22) greet = name ? `Still up, ${name}?` : "Still up?";
  else {
    const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
    greet = name ? `${part}, ${name}` : part;
  }
  $("greeting").textContent = greet;

  const date = now.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const time = now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: !settings.clock24 });
  $("clock").textContent = `${date} · ${time}`.toUpperCase();
}

function looksLikeUrl(text) {
  if (/\s/.test(text)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return true;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/.*)?$/i.test(text)) return true;
  const m = /^[^\s/:]+\.([a-z]{2,})(:\d+)?(\/.*)?$/i.exec(text);
  if (!m) return false;
  // "node.js" or "config.json" alone is more likely a search than a site;
  // with a port, a path or "www." it is treated as an address again.
  if (m[2] || m[3] || /^www\./i.test(text)) return true;
  return !FILE_LIKE_TLDS.has(m[1].toLowerCase());
}

const FILE_LIKE_TLDS = new Set([
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "json", "md", "txt", "py", "rb", "php", "java", "kt", "swift",
  "c", "h", "cpp", "hpp", "cs", "rs", "html", "htm", "css", "scss", "xml", "yml", "yaml", "toml", "ini",
  "cfg", "lock", "log", "csv", "sql", "sh", "bat", "exe", "dmg", "pdf", "doc", "docx", "xls", "xlsx",
  "ppt", "pptx", "png", "jpg", "jpeg", "gif", "svg", "webp", "mp3", "mp4", "mov", "wav", "zip", "tar", "gz",
]);

function setupComposer() {
  const form = $("composer");
  const input = $("query");
  const send = $("send");
  input.addEventListener("input", () => {
    send.disabled = input.value.trim() === "";
  });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (looksLikeUrl(text)) {
      const local = /^(localhost|127\.|\d{1,3}(\.\d{1,3}){3})/i.test(text);
      window.location.href = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `${local ? "http" : "https"}://${text}`;
    } else if (typeof chrome !== "undefined" && chrome.search && chrome.search.query) {
      chrome.search.query({ text, disposition: "CURRENT_TAB" });
    } else {
      window.location.href = `https://www.google.com/search?q=${encodeURIComponent(text)}`;
    }
  });
}

function faviconUrl(pageUrl) {
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL) {
    const u = new URL(chrome.runtime.getURL("/_favicon/"));
    u.searchParams.set("pageUrl", pageUrl);
    u.searchParams.set("size", "32");
    return u.toString();
  }
  return "";
}

function shortTitle(site) {
  let host = "";
  try {
    host = new URL(site.url).hostname.replace(/^www\./, "");
  } catch {
    host = site.url;
  }
  const title = (site.title || "").trim();
  if (!title || title.length > 22) return host;
  return title;
}

function renderShortcuts() {
  const nav = $("shortcuts");
  nav.hidden = !settings.shortcuts;
  if (!settings.shortcuts) return;
  if (typeof chrome === "undefined" || !chrome.topSites) return;
  chrome.topSites.get((sites) => {
    nav.replaceChildren();
    for (const site of (sites || []).slice(0, 6)) {
      const a = document.createElement("a");
      a.className = "shortcut";
      a.href = site.url;
      a.title = site.title || site.url;
      const icon = faviconUrl(site.url);
      if (icon) {
        const img = document.createElement("img");
        img.src = icon;
        img.alt = "";
        a.append(img);
      }
      const span = document.createElement("span");
      span.textContent = shortTitle(site);
      a.append(span);
      nav.append(a);
    }
  });
}

/* =========================================================================
   UI: animal picker
   ========================================================================= */

function setupPicker() {
  const picker = $("picker");
  const thumb = picker.querySelector(".thumb");
  const buttons = ANIMALS.map((A, n) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.value = A.id;
    b.title = `${A.label} (${n + 1})`;
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.setProperty("--swatch", `rgb(${A.swatch.join(",")})`);
    dot.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = A.label;
    b.append(dot, label);
    b.addEventListener("click", () => {
      switchAnimal(A.id);
      sync();
    });
    picker.append(b);
    return b;
  });

  function sync(animate = true) {
    buttons.forEach((b) => {
      const on = b.dataset.value === current;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    const active = buttons.find((b) => b.dataset.value === current);
    if (!active) return;
    if (!animate) thumb.style.transition = "none";
    thumb.style.translate = `${active.offsetLeft}px 0`;
    thumb.style.width = `${active.offsetWidth}px`;
    if (!animate) {
      thumb.getBoundingClientRect();
      thumb.style.transition = "";
    }
    syncTweaks();
  }

  picker.addEventListener("keydown", (ev) => {
    const idx = ANIMALS.findIndex((a) => a.id === current);
    let next = -1;
    if (ev.key === "ArrowRight" || ev.key === "ArrowDown") next = (idx + 1) % ANIMALS.length;
    if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") next = (idx - 1 + ANIMALS.length) % ANIMALS.length;
    if (ev.key === "Home") next = 0;
    if (ev.key === "End") next = ANIMALS.length - 1;
    if (next < 0) return;
    ev.preventDefault();
    switchAnimal(ANIMALS[next].id);
    sync();
    buttons[next].focus();
  });

  new ResizeObserver(() => sync(false)).observe(picker);
  return sync;
}

/* =========================================================================
   UI: tweaks panel
   ========================================================================= */

const CONTROLS = [
  { section: "You" },
  { key: "name", label: "Your name", type: "text", placeholder: "Shown in the greeting" },
  { key: "clock24", label: "24-hour clock", type: "switch" },
  { key: "shortcuts", label: "Show top sites", type: "switch" },
  { section: "New tab" },
  { key: "random", label: "Random animal each new tab", type: "switch" },
  { section: "Interaction" },
  { key: "reach", label: "Tap reach", type: "range", min: 80, max: 480, step: 10, fmt: (v) => `${v | 0}px` },
  { key: "scare", label: "Startle strength", type: "range", min: 0, max: 2, step: 0.05, fmt: (v) => v.toFixed(2) },
  { section: "Movement" },
  { key: "density", label: "Density", type: "range", min: 0.2, max: 2.5, step: 0.05, fmt: (v) => v.toFixed(2) },
  { key: "speed", label: "Speed", type: "range", min: 0.1, max: 3, step: 0.05, fmt: (v) => v.toFixed(2) },
  { key: "direction", label: "Direction", type: "range", min: 0, max: 359, step: 1, tune: true, fmt: (v) => `${v | 0}°` },
  { key: "spread", label: "Spread", type: "range", min: 0, max: 1, step: 0.01, tune: true, fmt: (v) => v.toFixed(2) },
  { key: "sway", label: "Sway", type: "range", min: 0, max: 1, step: 0.01, fmt: (v) => v.toFixed(2) },
  { section: "Look" },
  { key: "size", label: "Size", type: "range", min: 0.5, max: 2.2, step: 0.05, fmt: (v) => v.toFixed(2) },
  { key: "depth", label: "Depth", type: "range", min: 0, max: 1, step: 0.01, fmt: (v) => v.toFixed(2) },
  { key: "cell", label: "Cell size", type: "range", min: 6, max: 16, step: 1, fmt: (v) => `${v | 0}px` },
  { key: "trails", label: "ASCII trails", type: "switch" },
  { key: "bokeh", label: "Foreground blur", type: "switch" },
];

const controlEls = {};

function getValue(c) {
  return c.tune ? settings.tune[current][c.key] : settings[c.key];
}

function setValue(c, v) {
  if (c.tune) settings.tune[current][c.key] = v;
  else settings[c.key] = v;
  saveSettings();
  onSettingChanged(c.key);
}

function onSettingChanged(key) {
  if (key === "density" || key === "bokeh") syncPopulation();
  if (key === "cell") {
    resize();
  }
  if (key === "name" || key === "clock24") updateClock();
  if (key === "shortcuts") renderShortcuts();
}

function buildTweaks() {
  const body = $("tweaksBody");
  for (const c of CONTROLS) {
    if (c.section) {
      const h = document.createElement("div");
      h.className = "tweaks-section";
      h.textContent = c.section;
      body.append(h);
      continue;
    }
    const row = document.createElement("div");
    row.className = "control" + (c.type === "switch" ? " switch" : "");
    const id = `tw-${c.key}`;
    const label = document.createElement("label");
    label.htmlFor = id;
    label.textContent = c.label;
    row.append(label);

    if (c.type === "range") {
      const o = document.createElement("output");
      o.htmlFor = id;
      const input = document.createElement("input");
      input.type = "range";
      input.id = id;
      input.min = c.min;
      input.max = c.max;
      input.step = c.step;
      input.addEventListener("input", () => {
        const v = parseFloat(input.value);
        setValue(c, v);
        paintRange(c);
      });
      row.append(o, input);
      controlEls[c.key] = { c, input, o };
    } else if (c.type === "switch") {
      const b = document.createElement("button");
      b.type = "button";
      b.id = id;
      b.className = "toggle";
      b.setAttribute("role", "switch");
      b.addEventListener("click", () => {
        setValue(c, !getValue(c));
        paintSwitch(c);
      });
      row.append(b);
      controlEls[c.key] = { c, input: b };
    } else {
      const input = document.createElement("input");
      input.type = "text";
      input.id = id;
      input.maxLength = 40;
      input.placeholder = c.placeholder || "";
      input.spellcheck = false;
      input.addEventListener("input", () => setValue(c, input.value));
      row.append(input);
      controlEls[c.key] = { c, input };
    }
    body.append(row);
  }

  const panel = $("tweaks");
  const toggle = $("tweaksToggle");
  const setOpen = (open) => {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) syncTweaks();
  };
  toggle.addEventListener("click", () => setOpen(panel.hidden));
  $("tweaksClose").addEventListener("click", (ev) => {
    setOpen(false);
    // return focus only for keyboard users, so mouse users don't get a stray focus ring
    if (ev.detail === 0) toggle.focus();
  });
  $("tweaksReset").addEventListener("click", () => {
    const keep = { name: settings.name, animal: settings.animal, random: settings.random };
    settings = { ...structuredClone(DEFAULTS), ...keep };
    saveSettings();
    resize();
    syncPopulation();
    updateClock();
    renderShortcuts();
    syncTweaks();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !panel.hidden) setOpen(false);
  });
}

function paintRange(c) {
  const { input, o } = controlEls[c.key];
  const v = getValue(c);
  input.value = v;
  o.textContent = c.fmt(v);
  input.style.setProperty("--p", `${((v - c.min) / (c.max - c.min)) * 100}%`);
}

function paintSwitch(c) {
  controlEls[c.key].input.setAttribute("aria-checked", String(!!getValue(c)));
}

function syncTweaks() {
  for (const key in controlEls) {
    const { c, input } = controlEls[key];
    if (c.type === "range") paintRange(c);
    else if (c.type === "switch") paintSwitch(c);
    else if (document.activeElement !== input) input.value = getValue(c);
  }
}

/* =========================================================================
   Boot
   ========================================================================= */

const LAST_SHOWN_KEY = "asciiNewtab.lastShown";

function rememberShown(id) {
  try {
    localStorage.setItem(LAST_SHOWN_KEY, id);
  } catch {
    /* best effort */
  }
}

function chooseAnimalForThisTab() {
  if (!settings.random) return settings.animal;
  let lastShown = null;
  try {
    lastShown = localStorage.getItem(LAST_SHOWN_KEY);
  } catch {
    lastShown = null;
  }
  // never show the same animal twice in a row
  return pick(ANIMALS.filter((a) => a.id !== lastShown)).id;
}

let hintTimer = 0;
function showHint() {
  const el = $("hint");
  if (!el) return;
  el.textContent = ANIMAL_BY_ID[current].hint || "";
  el.classList.add("show");
  clearTimeout(hintTimer);
  hintTimer = setTimeout(hideHint, 3800);
}

function hideHint() {
  const el = $("hint");
  if (el) el.classList.remove("show");
}

function isTyping(el) {
  return el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

async function boot() {
  await loadSettings();
  try {
    await Promise.all([document.fonts.load('600 12px "Geist Mono"'), document.fonts.load('450 16px "Geist"')]);
  } catch {
    /* fall back to system fonts */
  }

  current = chooseAnimalForThisTab();
  rememberShown(current);
  resize();
  syncPopulation(true);

  buildTweaks();
  const syncPicker = setupPicker();
  syncPicker(false);
  setupComposer();
  renderShortcuts();
  updateClock();
  let clockTimer = setInterval(updateClock, 1000);
  showHint();

  // pause the clock while the tab is hidden; refresh it and the top sites on return
  document.addEventListener("visibilitychange", () => {
    clearInterval(clockTimer);
    clockTimer = 0;
    if (document.hidden) return;
    updateClock();
    clockTimer = setInterval(updateClock, 1000);
    renderShortcuts();
    last = 0;
  });

  window.addEventListener("resize", () => {
    resize();
    syncPopulation();
  });

  // taps on empty space feed or startle the animals
  window.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || !ev.isPrimary) return;
    if (ev.target.closest(".glass, .tweaks, a, button, input, label")) return;
    if (document.activeElement && isTyping(document.activeElement)) document.activeElement.blur();
    tap(ev.clientX * R.dpr, ev.clientY * R.dpr);
  });

  window.addEventListener("pointermove", (ev) => {
    pointer.x = ev.clientX * R.dpr;
    pointer.y = ev.clientY * R.dpr;
    pointer.active = true;
  });
  document.addEventListener("pointerleave", () => (pointer.active = false));
  window.addEventListener("blur", () => (pointer.active = false));

  document.addEventListener("keydown", (ev) => {
    if (isTyping(document.activeElement) || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === "/") {
      ev.preventDefault();
      $("query").focus();
      return;
    }
    const n = parseInt(ev.key, 10);
    if (n >= 1 && n <= ANIMALS.length) {
      switchAnimal(ANIMALS[n - 1].id);
      syncPicker();
    }
  });

  if (hasChromeStorage) {
    // keep multiple open new tabs in step
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "sync" || !changes[STORAGE_KEY]) return;
      const next = changes[STORAGE_KEY].newValue;
      if (!next || JSON.stringify(next) === JSON.stringify(settings)) return;
      const prevAnimal = settings.animal;
      const prevCell = settings.cell;
      settings = sanitizeSettings(next);
      if (settings.cell !== prevCell) resize();
      if (!settings.random && settings.animal !== prevAnimal) showAnimal(settings.animal);
      syncPopulation();
      syncPicker();
      updateClock();
      renderShortcuts();
    });
  }

  requestAnimationFrame(frame);
}

boot();
