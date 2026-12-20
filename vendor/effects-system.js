/**
 * Effects System v2 - generic drop-in brick for game feel on Canvas 2D:
 * additive glow blend modes, rich particle shapes (circle, line, ring, diamond,
 * spark, slash, arc, smoke), color-over-life, size/alpha curves, directional
 * cone bursts, tapered glowing motion ribbons/trails, radial screen-edge
 * vignette, priority-aware smart eviction, world vs. screen draw layering,
 * shockwave/slash/afterimage/floatText helpers, directional shake kick, and
 * serialize/hydrate telemetry.
 *
 * 100% backward-compatible with Effects System v0.1 (createEffects, burst,
 * shake, flash, step, draw, offset, count, trauma, flashAlpha, errors,
 * presets, clear, VERSION, NAME, DEFAULTS).
 *
 * Deterministic: accepts an optional rng function (e.g. E.rng) or uses an
 * internal mulberry32(seed) stream. Zero Math.random calls. Zero browser
 * globals required for headless simulation.
 */
export const VERSION = "2.0.0-proposed";
export const NAME = "EffectsSystem";
export const STATUS = "PROPOSED";

export const DEFAULT_MAX_PARTICLES = 1024;
export const HARD_MAX_PARTICLES = 2048;
export const DEFAULT_MAX_POPUPS = 128;
export const DEFAULT_MAX_TRAIL_POINTS = 64;
export const DEFAULT_MAX_AFTERIMAGES = 64;

export const BLEND_MODES = Object.freeze({
  SOURCE_OVER: "source-over",
  LIGHTER: "lighter",
});

export const EFFECT_SHAPES = Object.freeze([
  "circle",
  "line",
  "ring",
  "diamond",
  "spark",
  "slash",
  "arc",
  "smoke",
]);

const SHAPE_SET = new Set(EFFECT_SHAPES);

const TAU = Math.PI * 2;
const MAX_ERRORS = 64;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerpNum = (a, b, t) => a + (b - a) * t;

export const CURVES = Object.freeze({
  linear: (t) => clamp01(t),
  easeOut: (t) => {
    const u = 1 - clamp01(t);
    return 1 - u * u;
  },
  easeIn: (t) => {
    const u = clamp01(t);
    return u * u;
  },
  popExpand: (t) => {
    const u = clamp01(t);
    return u < 0.2 ? (u / 0.2) * 1.25 : 1.25 - 0.25 * ((u - 0.2) / 0.8);
  },
  shrink: (t) => 1 - clamp01(t),
  fadeTail: (t) => {
    const u = clamp01(t);
    return u < 0.65 ? 1 : Math.max(0, 1 - (u - 0.65) / 0.35);
  },
});

export const DEFAULTS = Object.freeze({
  seed: 1,
  cap: DEFAULT_MAX_PARTICLES,
  maxParticles: DEFAULT_MAX_PARTICLES,
  maxOffset: 12,
  shakeDecay: 1.5,
  shakeFreq: 25,
  flashPeak: 0.8,
  maxDt: 0.1,
  maxPopups: DEFAULT_MAX_POPUPS,
  maxTrailPoints: DEFAULT_MAX_TRAIL_POINTS,
  maxAfterimages: DEFAULT_MAX_AFTERIMAGES,
});

const BUILTIN_PRESETS = {
  sparks: {
    count: 14, speed: [120, 320], angle: [0, TAU], life: [0.25, 0.6], size: [1, 2.5], grow: 1,
    gravity: 500, drag: 1.5, alpha: 1, shape: "line", trail: 0.04, blend: "source-over",
    color: ["#fff3b0", "#ffc94d", "#ff9a3c"], priority: 0,
  },
  smoke: {
    count: 8, speed: [10, 40], angle: [-Math.PI * 0.75, -Math.PI * 0.25], life: [0.8, 1.6], size: [6, 12], grow: 2.5,
    gravity: -30, drag: 1, alpha: 0.35, shape: "circle", trail: 0, blend: "source-over",
    color: ["#9a9a9a", "#777777", "#b5b5b5"], priority: 0,
  },
  hitSpark: {
    count: 10, speed: [160, 380], angle: [0, TAU], life: [0.16, 0.34], size: [2.5, 5], grow: 0.6,
    gravity: 140, drag: 3.5, alpha: 1, shape: "spark", trail: 0.02, blend: "lighter",
    colorOverLife: ["#fff6d6", "#ff5c7a", "#7a0c24"], alphaCurve: "easeOut", sizeCurve: "popExpand", priority: 2,
  },
  ember: {
    count: 12, speed: [40, 130], angle: [0, TAU], life: [0.45, 0.95], size: [2, 4.5], grow: 0.3,
    gravity: -60, drag: 1.2, alpha: 0.95, shape: "diamond", trail: 0, blend: "lighter",
    colorOverLife: ["#fff2b2", "#ff7a2f", "#5e1118"], alphaCurve: "fadeTail", sizeCurve: "shrink", priority: 1,
  },
  puff: {
    count: 6, speed: [15, 55], angle: [0, TAU], life: [0.5, 1.0], size: [10, 18], grow: 2.2,
    gravity: -18, drag: 2.0, alpha: 0.42, shape: "smoke", trail: 0, blend: "source-over",
    color: ["#c8c4d0", "#9892a4", "#6e6878"], alphaCurve: "easeOut", priority: 0,
  },
};

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(seed, ch, i) {
  let h = (seed ^ Math.imul(ch + 1, 0x9E3779B1) ^ Math.imul(i | 0, 0x85EBCA6B)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

function noise(seed, ch, t) {
  const i = Math.floor(t);
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  const a = hash(seed, ch, i);
  const b = hash(seed, ch, i + 1);
  return a + (b - a) * s;
}

function range(v, dflt) {
  if (isNum(v)) return [v, v];
  if (Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1])) return [v[0], v[1]];
  return dflt;
}

function normalizeBlend(b) {
  return b === BLEND_MODES.LIGHTER ? BLEND_MODES.LIGHTER : BLEND_MODES.SOURCE_OVER;
}

function normalizeShape(s) {
  return typeof s === "string" && SHAPE_SET.has(s) ? s : "circle";
}

function normalizeLayer(l) {
  return l === "under" || l === "over" ? l : "world";
}

function normalizeCurve(c) {
  if (typeof c === "function") return c;
  if (typeof c === "string" && own(CURVES, c)) return c;
  return null;
}

function parseColor(str) {
  if (typeof str !== "string") return null;
  const s = str.trim();
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3 && /^[0-9a-fA-F]{3}$/.test(hex)) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
        1,
      ];
    }
    if (hex.length === 6 && /^[0-9a-fA-F]{6}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        1,
      ];
    }
    if (hex.length === 8 && /^[0-9a-fA-F]{8}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        parseInt(hex.slice(6, 8), 16) / 255,
      ];
    }
    return null;
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
  if (m) {
    return [
      Math.max(0, Math.min(255, Number(m[1]))),
      Math.max(0, Math.min(255, Number(m[2]))),
      Math.max(0, Math.min(255, Number(m[3]))),
      m[4] !== undefined ? clamp01(Number(m[4])) : 1,
    ];
  }
  return null;
}

export function interpolateColor(stops, t) {
  if (!Array.isArray(stops) || stops.length === 0) return "#ffffff";
  if (stops.length === 1) return typeof stops[0] === "string" ? stops[0] : "#ffffff";
  const u = clamp01(isNum(t) ? t : 0);
  const scaled = u * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const localT = scaled - idx;
  const c0 = parseColor(stops[idx]);
  const c1 = parseColor(stops[idx + 1]);
  if (!c0 || !c1) {
    const pick = localT < 0.5 ? stops[idx] : stops[idx + 1];
    return typeof pick === "string" ? pick : "#ffffff";
  }
  const r = Math.round(lerpNum(c0[0], c1[0], localT));
  const g = Math.round(lerpNum(c0[1], c1[1], localT));
  const b = Math.round(lerpNum(c0[2], c1[2], localT));
  const a = lerpNum(c0[3], c1[3], localT);
  if (a < 0.999) return "rgba(" + r + "," + g + "," + b + "," + Number(a.toFixed(3)) + ")";
  return "rgb(" + r + "," + g + "," + b + ")";
}

function colorWithAlpha(colorStr, alpha) {
  const a = clamp01(alpha);
  const parsed = parseColor(colorStr);
  if (parsed) {
    const effA = clamp01(parsed[3] * a);
    return "rgba(" + Math.round(parsed[0]) + "," + Math.round(parsed[1]) + "," + Math.round(parsed[2]) + "," + Number(effA.toFixed(4)) + ")";
  }
  return colorStr;
}

function evalAlphaCurve(curve, t) {
  const u = clamp01(t);
  if (typeof curve === "function") {
    const v = curve(u);
    return isNum(v) ? clamp01(v) : 1 - u;
  }
  if (!curve || curve === "linear" || curve === "shrink") return 1 - u;
  if (curve === "easeOut") {
    const rem = 1 - u;
    return rem * rem;
  }
  if (curve === "easeIn") return 1 - u * u;
  if (curve === "fadeTail") return CURVES.fadeTail(u);
  if (curve === "popExpand") return u < 0.15 ? u / 0.15 : Math.max(0, 1 - (u - 0.15) / 0.85);
  return 1 - u;
}

function evalSize(baseSize, grow, curve, t) {
  const u = clamp01(t);
  if (typeof curve === "function") {
    const v = curve(u);
    return Math.max(0, baseSize * (isNum(v) ? v : 1));
  }
  if (!curve || curve === "linear") return Math.max(0, baseSize * (1 + (grow - 1) * u));
  if (curve === "shrink") return Math.max(0, baseSize * (1 - u));
  if (curve === "easeOut") return Math.max(0, baseSize * (1 + (grow - 1) * CURVES.easeOut(u)));
  if (curve === "easeIn") return Math.max(0, baseSize * (1 + (grow - 1) * CURVES.easeIn(u)));
  if (curve === "popExpand") return Math.max(0, baseSize * CURVES.popExpand(u) * (1 + (grow - 1) * u));
  if (curve === "fadeTail") return Math.max(0, baseSize * CURVES.fadeTail(u));
  return Math.max(0, baseSize * (1 + (grow - 1) * u));
}

function evalProgress(curve, t) {
  const u = clamp01(t);
  if (typeof curve === "function") {
    const v = curve(u);
    return isNum(v) ? v : u;
  }
  if (typeof curve === "string" && own(CURVES, curve)) return CURVES[curve](u);
  return u;
}

function normalizeColorStops(v) {
  if (Array.isArray(v) && v.length >= 2 && v.every((c) => typeof c === "string" && c.length > 0)) {
    return v.slice();
  }
  return null;
}

function normalizePreset(spec) {
  if (!spec || typeof spec !== "object") return null;
  const life = range(spec.life, [0.5, 1]);
  const colors = typeof spec.color === "string"
    ? [spec.color]
    : (Array.isArray(spec.color) && spec.color.length && spec.color.every((c) => typeof c === "string")
      ? spec.color.slice()
      : ["#ffffff"]);
  const colorOverLife = normalizeColorStops(spec.colorOverLife);
  return {
    count: isNum(spec.count) && spec.count >= 0 ? Math.floor(spec.count) : 8,
    speed: range(spec.speed, [50, 100]),
    angle: range(spec.angle, [0, TAU]),
    life: [Math.max(0.001, life[0]), Math.max(0.001, life[1])],
    size: range(spec.size, [2, 4]),
    grow: isNum(spec.grow) ? spec.grow : 1,
    gravity: isNum(spec.gravity) ? spec.gravity : 0,
    drag: isNum(spec.drag) && spec.drag > 0 ? spec.drag : 0,
    alpha: isNum(spec.alpha) ? clamp01(spec.alpha) : 1,
    shape: normalizeShape(spec.shape),
    trail: isNum(spec.trail) && spec.trail >= 0 ? spec.trail : 0.04,
    color: colors,
    colorOverLife,
    alphaCurve: normalizeCurve(spec.alphaCurve),
    sizeCurve: normalizeCurve(spec.sizeCurve),
    blend: normalizeBlend(spec.blend),
    layer: normalizeLayer(spec.layer),
    priority: isNum(spec.priority) ? spec.priority : 0,
    rotation: isNum(spec.rotation) ? spec.rotation : null,
    startRadius: isNum(spec.startRadius) && spec.startRadius >= 0 ? spec.startRadius : null,
    endRadius: isNum(spec.endRadius) && spec.endRadius >= 0 ? spec.endRadius : null,
    lineWidth: isNum(spec.lineWidth) && spec.lineWidth > 0 ? spec.lineWidth : null,
    startLineWidth: isNum(spec.startLineWidth) && spec.startLineWidth >= 0 ? spec.startLineWidth : null,
    endLineWidth: isNum(spec.endLineWidth) && spec.endLineWidth >= 0 ? spec.endLineWidth : null,
    sweep: isNum(spec.sweep) ? spec.sweep : null,
    radius: isNum(spec.radius) && spec.radius > 0 ? spec.radius : null,
    thickness: isNum(spec.thickness) && spec.thickness > 0 ? spec.thickness : null,
  };
}

function advance(p, dt) {
  const k = p.drag;
  const g = p.gravity;
  if (k > 0) {
    const e = Math.exp(-k * dt);
    const f = (1 - e) / k;
    const vt = g / k;
    p.x += p.vx * f;
    p.y += vt * dt + (p.vy - vt) * f;
    p.vx *= e;
    p.vy = (p.vy - vt) * e + vt;
  } else {
    p.x += p.vx * dt;
    p.y += p.vy * dt + 0.5 * g * dt * dt;
    p.vy += g * dt;
  }
}

/**
 * Standalone tapered glowing motion ribbon / trail helper.
 */
export function createTrail(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  let lifeSec = isNum(o.lifeSec) && o.lifeSec > 0 ? o.lifeSec : 0.3;
  let width = isNum(o.width) && o.width > 0 ? o.width : 8;
  let endWidth = isNum(o.endWidth) && o.endWidth >= 0 ? o.endWidth : 0;
  let color = typeof o.color === "string" && o.color.length > 0 ? o.color : "#ffffff";
  let colorOverLife = normalizeColorStops(o.colorOverLife);
  let alpha = isNum(o.alpha) ? clamp01(o.alpha) : 0.9;
  let blend = normalizeBlend(o.blend !== undefined ? o.blend : BLEND_MODES.LIGHTER);
  const maxPoints = Number.isInteger(o.maxPoints) && o.maxPoints >= 2
    ? Math.min(256, o.maxPoints)
    : DEFAULT_MAX_TRAIL_POINTS;

  const pts = [];

  function configure(next) {
    if (!next || typeof next !== "object") return;
    if (isNum(next.lifeSec) && next.lifeSec > 0) lifeSec = next.lifeSec;
    if (isNum(next.width) && next.width > 0) width = next.width;
    if (isNum(next.endWidth) && next.endWidth >= 0) endWidth = next.endWidth;
    if (typeof next.color === "string" && next.color.length > 0) color = next.color;
    if (next.colorOverLife !== undefined) colorOverLife = normalizeColorStops(next.colorOverLife);
    if (isNum(next.alpha)) alpha = clamp01(next.alpha);
    if (next.blend !== undefined) blend = normalizeBlend(next.blend);
  }

  function addPoint(x, y, ptOpts) {
    if (!isNum(x) || !isNum(y)) return false;
    if (ptOpts && typeof ptOpts === "object") configure(ptOpts);
    pts.push({ x, y, age: 0, life: lifeSec });
    if (pts.length > maxPoints) pts.shift();
    return true;
  }

  function step(dt) {
    if (!isNum(dt) || dt <= 0) return pts.length;
    let w = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      pts[w++] = p;
    }
    pts.length = w;
    return w;
  }

  function draw(ctx) {
    if (!ctx || typeof ctx.beginPath !== "function" || pts.length < 2) return 0;
    let drawn = 0;
    ctx.save();
    try {
      ctx.globalCompositeOperation = blend;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const t = clamp01((p0.age + p1.age) * 0.5 / Math.max(0.0001, p1.life));
        const segAlpha = alpha * (1 - t);
        if (!(segAlpha > 0)) continue;
        const segWidth = Math.max(0.25, lerpNum(width, endWidth, t));
        const segColor = colorOverLife ? interpolateColor(colorOverLife, t) : color;
        ctx.globalAlpha = segAlpha;
        ctx.strokeStyle = segColor;
        ctx.lineWidth = segWidth;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        drawn++;
      }
      ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
    } finally {
      ctx.restore();
    }
    return drawn;
  }

  function clear() {
    pts.length = 0;
  }

  function serialize() {
    return {
      lifeSec,
      width,
      endWidth,
      color,
      colorOverLife: colorOverLife ? colorOverLife.slice() : null,
      alpha,
      blend,
      pts: pts.map((p) => ({ x: p.x, y: p.y, age: p.age, life: p.life })),
    };
  }

  function hydrate(snap) {
    if (!snap || typeof snap !== "object") return;
    configure(snap);
    pts.length = 0;
    if (Array.isArray(snap.pts)) {
      for (let i = 0; i < snap.pts.length && pts.length < maxPoints; i++) {
        const p = snap.pts[i];
        if (p && isNum(p.x) && isNum(p.y) && isNum(p.age) && isNum(p.life) && p.life > 0) {
          pts.push({ x: p.x, y: p.y, age: p.age, life: p.life });
        }
      }
    }
  }

  return {
    addPoint,
    configure,
    step,
    draw,
    clear,
    count: () => pts.length,
    isEmpty: () => pts.length === 0,
    points: () => pts.map((p) => ({ x: p.x, y: p.y, age: p.age, life: p.life })),
    blend: () => blend,
    serialize,
    hydrate,
  };
}

export function createEffects(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const seed = isNum(options.seed) ? (options.seed | 0) : DEFAULTS.seed;
  const rawCap = Number.isInteger(options.cap) && options.cap >= 0
    ? options.cap
    : (Number.isInteger(options.maxParticles) && options.maxParticles >= 0
      ? options.maxParticles
      : DEFAULTS.cap);
  const cap = Math.min(HARD_MAX_PARTICLES, Math.max(0, rawCap));
  const maxOffset = isNum(options.maxOffset) && options.maxOffset >= 0 ? options.maxOffset : DEFAULTS.maxOffset;
  const shakeDecay = isNum(options.shakeDecay) && options.shakeDecay >= 0 ? options.shakeDecay : DEFAULTS.shakeDecay;
  const shakeFreq = isNum(options.shakeFreq) && options.shakeFreq > 0 ? options.shakeFreq : DEFAULTS.shakeFreq;
  const flashPeak = isNum(options.flashPeak) ? clamp01(options.flashPeak) : DEFAULTS.flashPeak;
  const maxDt = isNum(options.maxDt) && options.maxDt > 0 ? options.maxDt : DEFAULTS.maxDt;
  const maxPopups = Number.isInteger(options.maxPopups) && options.maxPopups >= 0
    ? Math.min(512, options.maxPopups)
    : DEFAULTS.maxPopups;
  const maxTrailPoints = Number.isInteger(options.maxTrailPoints) && options.maxTrailPoints >= 2
    ? Math.min(256, options.maxTrailPoints)
    : DEFAULTS.maxTrailPoints;
  const maxAfterimages = Number.isInteger(options.maxAfterimages) && options.maxAfterimages >= 0
    ? Math.min(256, options.maxAfterimages)
    : DEFAULTS.maxAfterimages;

  const errors = [];
  const record = (op, message, name) => {
    const r = { op, message };
    if (name !== undefined) r.name = String(name);
    errors.push(r);
    if (errors.length > MAX_ERRORS) errors.shift();
  };

  const presets = {};
  for (const k of Object.keys(BUILTIN_PRESETS)) presets[k] = normalizePreset(BUILTIN_PRESETS[k]);
  if (options.presets && typeof options.presets === "object") {
    for (const k of Object.keys(options.presets)) {
      const p = normalizePreset(options.presets[k]);
      if (p) presets[k] = p;
      else record("presets", "preset is not an object", k);
    }
  }

  const rnd = typeof options.rng === "function" ? options.rng : mulberry32(seed);
  const parts = [];
  const trails = new Map();
  const afterimages = [];
  const popups = [];

  let clock = 0;
  let trauma = 0;
  let activeShakeDecay = shakeDecay;
  let shakeKick = { x: 0, y: 0, left: 0, total: 0 };
  let flashState = null;
  let vignetteState = null;
  let vignettePulse = null;
  let evictedCount = 0;
  let droppedSpawns = 0;
  let peakParticles = 0;
  let peakRibbons = 0;
  let peakAdditive = 0;
  let peakTintAlpha = 0;
  let peakVignetteAlpha = 0;
  let peakScreenOverlayAlpha = 0;
  let peakShakeMagnitude = 0;
  let shakeActiveSec = 0;
  let totalStepSec = 0;

  function countAdditive() {
    let n = 0;
    for (let i = 0; i < parts.length; i++) if (parts[i].blend === BLEND_MODES.LIGHTER) n++;
    for (const tr of trails.values()) if (tr.blend() === BLEND_MODES.LIGHTER) n++;
    return n;
  }

  function currentShakeMag() {
    if (!(trauma > 0) && !(shakeKick.left > 0)) return 0;
    const o = offset();
    return Math.hypot(o.x, o.y);
  }

  function samplePeaks() {
    if (parts.length > peakParticles) peakParticles = parts.length;
    if (trails.size > peakRibbons) peakRibbons = trails.size;
    const add = countAdditive();
    if (add > peakAdditive) peakAdditive = add;
    const ta = flashAlpha();
    const va = vignetteAlpha();
    const ov = ta > va ? ta : va;
    if (ta > peakTintAlpha) peakTintAlpha = ta;
    if (va > peakVignetteAlpha) peakVignetteAlpha = va;
    if (ov > peakScreenOverlayAlpha) peakScreenOverlayAlpha = ov;
    const sm = currentShakeMag();
    if (sm > peakShakeMagnitude) peakShakeMagnitude = sm;
  }

  function insertParticle(p) {
    if (cap <= 0) {
      droppedSpawns++;
      return false;
    }
    if (parts.length < cap) {
      parts.push(p);
      if (parts.length > peakParticles) peakParticles = parts.length;
      if (p.blend === BLEND_MODES.LIGHTER) {
        const add = countAdditive();
        if (add > peakAdditive) peakAdditive = add;
      }
      return true;
    }
    const newPrio = isNum(p.priority) ? p.priority : 0;
    let lowestPrio = Infinity;
    let lowestIdx = -1;
    for (let i = 0; i < parts.length; i++) {
      const prio = parts[i].priority;
      if (prio < lowestPrio) {
        lowestPrio = prio;
        lowestIdx = i;
      }
    }
    // Evict oldest in lowest priority tier if strictly lower or equal; never let low-priority starve higher-priority VFX.
    if (lowestIdx >= 0 && lowestPrio <= newPrio) {
      parts.splice(lowestIdx, 1);
      parts.push(p);
      evictedCount++;
      if (parts.length > peakParticles) peakParticles = parts.length;
      if (p.blend === BLEND_MODES.LIGHTER) {
        const add = countAdditive();
        if (add > peakAdditive) peakAdditive = add;
      }
      return true;
    }
    droppedSpawns++;
    return false;
  }

  /**
   * Backward-compatible burst:
   *   burst(name, { x, y }, opts?)
   *   burst(name, x, y, opts?)
   *   burst(name)  -> defaults to (0, 0)
   */
  function burst(name, arg2, arg3, arg4) {
    if (typeof name !== "string") {
      record("burst", "preset name must be a string");
      return 0;
    }
    const preset = own(presets, name) ? presets[name] : undefined;
    if (!preset) {
      record("burst", "unknown preset", name);
      return 0;
    }

    let x;
    let y;
    let ov;
    if (typeof arg2 === "number") {
      x = arg2;
      y = arg3;
      ov = arg4 && typeof arg4 === "object" ? arg4 : null;
    } else if (arg2 === undefined || arg2 === null) {
      x = 0;
      y = 0;
      ov = arg3 && typeof arg3 === "object" ? arg3 : null;
    } else if (typeof arg2 === "object") {
      x = arg2.x === undefined ? 0 : arg2.x;
      y = arg2.y === undefined ? 0 : arg2.y;
      ov = arg3 && typeof arg3 === "object" ? arg3 : null;
    } else {
      x = NaN;
      y = NaN;
      ov = null;
    }

    if (!isNum(x) || !isNum(y)) {
      record("burst", "x and y must be finite numbers", name);
      return 0;
    }

    const count = ov && isNum(ov.count) && ov.count >= 0 ? Math.floor(ov.count) : preset.count;
    const speedScale = ov && isNum(ov.speedScale) && ov.speedScale >= 0 ? ov.speedScale : 1;
    const sizeScale = ov && isNum(ov.sizeScale) && ov.sizeScale > 0 ? ov.sizeScale : 1;
    const lifeScale = ov && isNum(ov.lifeScale) && ov.lifeScale > 0 ? ov.lifeScale : 1;
    const hasAngleOv = ov && isNum(ov.angle);
    const spread = ov && isNum(ov.spread) && ov.spread >= 0 ? ov.spread : 0.6;
    const angMin = hasAngleOv ? ov.angle - spread * 0.5 : preset.angle[0];
    const angMax = hasAngleOv ? ov.angle + spread * 0.5 : preset.angle[1];
    const colorOv = ov && typeof ov.color === "string" && ov.color.length > 0
      ? [ov.color]
      : (ov && Array.isArray(ov.color) && ov.color.length && ov.color.every((c) => typeof c === "string")
        ? ov.color
        : preset.color);
    const colorOverLife = ov && ov.colorOverLife !== undefined
      ? normalizeColorStops(ov.colorOverLife)
      : preset.colorOverLife;
    const blend = ov && ov.blend !== undefined ? normalizeBlend(ov.blend) : preset.blend;
    const layer = ov && ov.layer !== undefined ? normalizeLayer(ov.layer) : preset.layer;
    const priority = ov && isNum(ov.priority) ? ov.priority : preset.priority;
    const shape = ov && ov.shape !== undefined ? normalizeShape(ov.shape) : preset.shape;
    const rotation = ov && isNum(ov.rotation) ? ov.rotation : preset.rotation;
    const alphaCurve = ov && ov.alphaCurve !== undefined ? normalizeCurve(ov.alphaCurve) : preset.alphaCurve;
    const sizeCurve = ov && ov.sizeCurve !== undefined ? normalizeCurve(ov.sizeCurve) : preset.sizeCurve;

    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const ang = angMin + (angMax - angMin) * rnd();
      const spd = (preset.speed[0] + (preset.speed[1] - preset.speed[0]) * rnd()) * speedScale;
      const life = Math.max(0.001, (preset.life[0] + (preset.life[1] - preset.life[0]) * rnd()) * lifeScale);
      const size = (preset.size[0] + (preset.size[1] - preset.size[0]) * rnd()) * sizeScale;
      const color = colorOv[Math.floor(rnd() * colorOv.length) % colorOv.length];
      const p = {
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        age: 0,
        life,
        size,
        grow: preset.grow,
        gravity: preset.gravity,
        drag: preset.drag,
        alpha: preset.alpha,
        shape,
        trail: preset.trail,
        color,
        colorOverLife: colorOverLife ? colorOverLife.slice() : null,
        alphaCurve,
        sizeCurve,
        blend,
        layer,
        priority,
        rotation,
        startRadius: preset.startRadius,
        endRadius: preset.endRadius,
        lineWidth: preset.lineWidth,
        startLineWidth: preset.startLineWidth,
        endLineWidth: preset.endLineWidth,
        sweep: preset.sweep,
        radius: preset.radius,
        thickness: preset.thickness,
      };
      if (insertParticle(p)) spawned++;
    }
    return spawned;
  }

  function shockwave(x, y, swOpts) {
    if (!isNum(x) || !isNum(y)) {
      record("shockwave", "x and y must be finite numbers");
      return 0;
    }
    const o = swOpts && typeof swOpts === "object" ? swOpts : {};
    const life = isNum(o.lifeSec) && o.lifeSec > 0 ? o.lifeSec : 0.35;
    const startRadius = isNum(o.startRadius) && o.startRadius >= 0 ? o.startRadius : 8;
    const endRadius = isNum(o.endRadius) && o.endRadius >= 0 ? o.endRadius : 80;
    const lw = isNum(o.lineWidth) && o.lineWidth > 0 ? o.lineWidth : 4;
    const startLineWidth = isNum(o.startLineWidth) && o.startLineWidth >= 0 ? o.startLineWidth : lw;
    const endLineWidth = isNum(o.endLineWidth) && o.endLineWidth >= 0 ? o.endLineWidth : Math.max(0.5, lw * 0.2);
    const p = {
      x,
      y,
      vx: 0,
      vy: 0,
      age: 0,
      life,
      size: startRadius,
      grow: 1,
      gravity: 0,
      drag: 0,
      alpha: isNum(o.alpha) ? clamp01(o.alpha) : 0.9,
      shape: "ring",
      trail: 0,
      color: typeof o.color === "string" && o.color.length > 0 ? o.color : "#ffffff",
      colorOverLife: normalizeColorStops(o.colorOverLife),
      alphaCurve: normalizeCurve(o.alphaCurve !== undefined ? o.alphaCurve : "easeOut"),
      sizeCurve: normalizeCurve(o.sizeCurve !== undefined ? o.sizeCurve : "easeOut"),
      blend: normalizeBlend(o.blend !== undefined ? o.blend : BLEND_MODES.LIGHTER),
      layer: normalizeLayer(o.layer),
      priority: isNum(o.priority) ? o.priority : 5,
      rotation: 0,
      startRadius,
      endRadius,
      lineWidth: lw,
      startLineWidth,
      endLineWidth,
      sweep: null,
      radius: null,
      thickness: null,
    };
    return insertParticle(p) ? 1 : 0;
  }

  function slash(x, y, slOpts) {
    if (!isNum(x) || !isNum(y)) {
      record("slash", "x and y must be finite numbers");
      return 0;
    }
    const o = slOpts && typeof slOpts === "object" ? slOpts : {};
    const life = isNum(o.lifeSec) && o.lifeSec > 0 ? o.lifeSec : 0.18;
    const radius = isNum(o.radius) && o.radius > 0 ? o.radius : 48;
    const thickness = isNum(o.thickness) && o.thickness > 0 ? o.thickness : 14;
    const sweep = isNum(o.sweep) && o.sweep !== 0 ? o.sweep : Math.PI * 0.75;
    const angle = isNum(o.angle) ? o.angle : 0;
    const p = {
      x,
      y,
      vx: 0,
      vy: 0,
      age: 0,
      life,
      size: thickness,
      grow: 1,
      gravity: 0,
      drag: 0,
      alpha: isNum(o.alpha) ? clamp01(o.alpha) : 0.95,
      shape: "slash",
      trail: 0,
      color: typeof o.color === "string" && o.color.length > 0 ? o.color : "#ffffff",
      colorOverLife: normalizeColorStops(o.colorOverLife),
      alphaCurve: normalizeCurve(o.alphaCurve !== undefined ? o.alphaCurve : "easeOut"),
      sizeCurve: normalizeCurve(o.sizeCurve !== undefined ? o.sizeCurve : "popExpand"),
      blend: normalizeBlend(o.blend !== undefined ? o.blend : BLEND_MODES.LIGHTER),
      layer: normalizeLayer(o.layer),
      priority: isNum(o.priority) ? o.priority : 5,
      rotation: angle,
      startRadius: null,
      endRadius: null,
      lineWidth: null,
      startLineWidth: null,
      endLineWidth: null,
      sweep,
      radius,
      thickness,
    };
    return insertParticle(p) ? 1 : 0;
  }

  function afterimage(x, y, aiOpts) {
    if (!isNum(x) || !isNum(y)) {
      record("afterimage", "x and y must be finite numbers");
      return 0;
    }
    if (maxAfterimages <= 0) return 0;
    const o = aiOpts && typeof aiOpts === "object" ? aiOpts : {};
    const life = isNum(o.lifeSec) && o.lifeSec > 0 ? o.lifeSec : 0.25;
    const item = {
      x,
      y,
      age: 0,
      life,
      color: typeof o.color === "string" && o.color.length > 0 ? o.color : "#88ccff",
      alpha: isNum(o.alpha) ? clamp01(o.alpha) : 0.55,
      scale: isNum(o.scale) && o.scale > 0 ? o.scale : 1,
      rotation: isNum(o.rotation) ? o.rotation : 0,
      flipX: Boolean(o.flipX),
      radius: isNum(o.radius) && o.radius > 0 ? o.radius : 14,
      width: isNum(o.width) && o.width > 0 ? o.width : 0,
      height: isNum(o.height) && o.height > 0 ? o.height : 0,
      shape: typeof o.shape === "string" ? o.shape : "circle",
      blend: normalizeBlend(o.blend),
      draw: typeof o.draw === "function" ? o.draw : null,
    };
    if (afterimages.length >= maxAfterimages) afterimages.shift();
    afterimages.push(item);
    return 1;
  }

  function floatText(x, y, text, ftOpts) {
    if (!isNum(x) || !isNum(y)) {
      record("floatText", "x and y must be finite numbers");
      return 0;
    }
    if (text === undefined || text === null || String(text).length === 0) {
      record("floatText", "text must be non-empty");
      return 0;
    }
    if (maxPopups <= 0) return 0;
    const o = ftOpts && typeof ftOpts === "object" ? ftOpts : {};
    const life = isNum(o.lifeSec) && o.lifeSec > 0 ? o.lifeSec : 0.75;
    const item = {
      x,
      y,
      text: String(text),
      age: 0,
      life,
      color: typeof o.color === "string" && o.color.length > 0 ? o.color : "#fff4d6",
      outlineColor: typeof o.outlineColor === "string" ? o.outlineColor : "#1a0b12",
      fontSize: isNum(o.fontSize) && o.fontSize > 0 ? o.fontSize : 16,
      fontFamily: typeof o.fontFamily === "string" && o.fontFamily.length > 0 ? o.fontFamily : "sans-serif",
      riseSpeed: isNum(o.riseSpeed) ? o.riseSpeed : 42,
      scalePop: o.scalePop !== false,
      priority: isNum(o.priority) ? o.priority : 0,
    };
    if (popups.length >= maxPopups) {
      let lowIdx = -1;
      let lowPrio = Infinity;
      for (let i = 0; i < popups.length; i++) {
        if (popups[i].priority < lowPrio) {
          lowPrio = popups[i].priority;
          lowIdx = i;
        }
      }
      if (lowIdx >= 0 && lowPrio <= item.priority) {
        popups.splice(lowIdx, 1);
      } else {
        return 0;
      }
    }
    popups.push(item);
    return 1;
  }

  function trailPoint(id, x, y, trOpts) {
    if (id === undefined || id === null || String(id).length === 0) {
      record("trailPoint", "trail id must be non-empty");
      return false;
    }
    if (!isNum(x) || !isNum(y)) {
      record("trailPoint", "x and y must be finite numbers", id);
      return false;
    }
    const key = String(id);
    let tr = trails.get(key);
    if (!tr) {
      tr = createTrail({ maxPoints: maxTrailPoints, ...(trOpts && typeof trOpts === "object" ? trOpts : {}) });
      trails.set(key, tr);
    }
    const added = tr.addPoint(x, y, trOpts);
    if (added) samplePeaks();
    return added;
  }

  function clearTrail(id) {
    if (id === undefined || id === null) {
      trails.clear();
      return;
    }
    trails.delete(String(id));
  }

  function getTrail(id) {
    return trails.get(String(id)) || null;
  }

  function shake(amount, durationOrOpts, maybeOpts) {
    if (!isNum(amount)) {
      record("shake", "amount must be a finite number");
      return trauma;
    }
    if (amount <= 0) return trauma;
    trauma = Math.min(1, trauma + amount);

    let duration = null;
    let sOpts = null;
    if (isNum(durationOrOpts) && durationOrOpts > 0) {
      duration = durationOrOpts;
      sOpts = maybeOpts && typeof maybeOpts === "object" ? maybeOpts : null;
    } else if (durationOrOpts && typeof durationOrOpts === "object") {
      sOpts = durationOrOpts;
    }

    if (duration !== null) {
      activeShakeDecay = Math.max(0.01, trauma / duration);
    } else {
      activeShakeDecay = shakeDecay;
    }

    if (sOpts && (isNum(sOpts.dirX) || isNum(sOpts.dirY))) {
      const dx = isNum(sOpts.dirX) ? sOpts.dirX : 0;
      const dy = isNum(sOpts.dirY) ? sOpts.dirY : 0;
      const len = Math.hypot(dx, dy);
      if (len > 0) {
        const kickMag = maxOffset * Math.min(1, amount) * (isNum(sOpts.kickScale) && sOpts.kickScale > 0 ? sOpts.kickScale : 0.75);
        const kickDur = duration !== null ? duration : 0.14;
        shakeKick = { x: (dx / len) * kickMag, y: (dy / len) * kickMag, left: kickDur, total: kickDur };
      }
    }
    samplePeaks();
    return trauma;
  }

  function flash(color, seconds) {
    if (typeof color !== "string" || color === "") {
      record("flash", "color must be a non-empty string");
      return false;
    }
    if (!isNum(seconds) || seconds <= 0) {
      record("flash", "seconds must be a finite number above 0");
      return false;
    }
    flashState = { color, total: seconds, left: seconds };
    samplePeaks();
    return true;
  }

  function setVignette(color, alpha, vOpts) {
    if (typeof color !== "string" || color === "") {
      record("setVignette", "color must be a non-empty string");
      return false;
    }
    if (!isNum(alpha) || alpha < 0) {
      record("setVignette", "alpha must be a finite number >= 0");
      return false;
    }
    if (alpha === 0) {
      vignetteState = null;
      return true;
    }
    const o = vOpts && typeof vOpts === "object" ? vOpts : {};
    vignetteState = {
      color,
      alpha: clamp01(alpha),
      minAlpha: isNum(o.minAlpha) ? clamp01(o.minAlpha) : 0,
      pulseHz: isNum(o.pulseHz) && o.pulseHz >= 0 ? o.pulseHz : 0,
      innerRadius: isNum(o.innerRadius) ? clamp01(o.innerRadius) : 0.45,
      outerRadius: isNum(o.outerRadius) && o.outerRadius > 0 ? o.outerRadius : 1.0,
    };
    samplePeaks();
    return true;
  }

  function pulseVignette(color, alpha, durationSec, vOpts) {
    if (typeof color !== "string" || color === "") {
      record("pulseVignette", "color must be a non-empty string");
      return false;
    }
    if (!isNum(alpha) || alpha <= 0) {
      record("pulseVignette", "alpha must be a finite number above 0");
      return false;
    }
    if (!isNum(durationSec) || durationSec <= 0) {
      record("pulseVignette", "durationSec must be a finite number above 0");
      return false;
    }
    const o = vOpts && typeof vOpts === "object" ? vOpts : {};
    vignettePulse = {
      color,
      alpha: clamp01(alpha),
      total: durationSec,
      left: durationSec,
      innerRadius: isNum(o.innerRadius) ? clamp01(o.innerRadius) : 0.45,
      outerRadius: isNum(o.outerRadius) && o.outerRadius > 0 ? o.outerRadius : 1.0,
    };
    samplePeaks();
    return true;
  }

  function clearVignette() {
    vignetteState = null;
    vignettePulse = null;
  }

  function step(dt) {
    if (typeof dt !== "number" || dt !== dt) {
      record("step", "dt must be a number");
      return parts.length;
    }
    if (dt <= 0) {
      if (dt < 0) record("step", "dt must not be negative");
      return parts.length;
    }
    const h = dt > maxDt ? maxDt : dt;
    clock += h;
    totalStepSec += h;
    if (trauma > 0 || shakeKick.left > 0) shakeActiveSec += h;

    if (trauma > 0) {
      trauma = Math.max(0, trauma - activeShakeDecay * h);
      if (trauma === 0) activeShakeDecay = shakeDecay;
    }
    if (shakeKick.left > 0) {
      shakeKick.left = Math.max(0, shakeKick.left - h);
    }
    if (flashState) {
      flashState.left -= h;
      if (flashState.left <= 0) flashState = null;
    }
    if (vignettePulse) {
      vignettePulse.left -= h;
      if (vignettePulse.left <= 0) vignettePulse = null;
    }

    // Step particles
    let w = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      p.age += h;
      if (p.age >= p.life) continue;
      advance(p, h);
      parts[w++] = p;
    }
    parts.length = w;

    // Step trails and prune empty ones
    for (const [key, tr] of trails.entries()) {
      tr.step(h);
      if (tr.isEmpty()) trails.delete(key);
    }

    // Step afterimages
    let aw = 0;
    for (let i = 0; i < afterimages.length; i++) {
      const a = afterimages[i];
      a.age += h;
      if (a.age >= a.life) continue;
      afterimages[aw++] = a;
    }
    afterimages.length = aw;

    // Step floating popups
    let pw = 0;
    for (let i = 0; i < popups.length; i++) {
      const fp = popups[i];
      fp.age += h;
      if (fp.age >= fp.life) continue;
      fp.y -= fp.riseSpeed * h;
      popups[pw++] = fp;
    }
    popups.length = pw;
    samplePeaks();

    return parts.length;
  }

  function offset() {
    let ox = 0;
    let oy = 0;
    if (trauma > 0) {
      const amp = maxOffset * trauma * trauma;
      const t = clock * shakeFreq;
      ox += amp * noise(seed, 0, t);
      oy += amp * noise(seed, 1, t);
    }
    if (shakeKick.left > 0 && shakeKick.total > 0) {
      const k = shakeKick.left / shakeKick.total;
      ox += shakeKick.x * k;
      oy += shakeKick.y * k;
    }
    return { x: ox + 0, y: oy + 0 };
  }

  function flashAlpha() {
    return flashState ? flashPeak * Math.max(0, flashState.left / flashState.total) : 0;
  }

  function vignetteAlpha() {
    let persistentA = 0;
    if (vignetteState) {
      if (vignetteState.pulseHz > 0) {
        const wave = 0.5 + 0.5 * Math.sin(clock * TAU * vignetteState.pulseHz);
        persistentA = lerpNum(vignetteState.minAlpha, vignetteState.alpha, wave);
      } else {
        persistentA = vignetteState.alpha;
      }
    }
    let pulseA = 0;
    if (vignettePulse && vignettePulse.total > 0) {
      pulseA = vignettePulse.alpha * Math.max(0, vignettePulse.left / vignettePulse.total);
    }
    return clamp01(Math.max(persistentA, pulseA));
  }

  function drawSlashShape(ctx, p, t, col) {
    const baseRadius = p.radius !== null ? p.radius : Math.max(12, p.size * 6);
    const baseThick = p.thickness !== null ? p.thickness : Math.max(2, p.size * 1.5);
    const thick = evalSize(baseThick, p.grow, p.sizeCurve, t);
    if (!(thick > 0.1)) return;
    const sweep = p.sweep !== null ? p.sweep : Math.PI * 0.75;
    const centerAng = p.rotation !== null ? p.rotation : Math.atan2(p.vy, p.vx);
    const startAng = centerAng - sweep * 0.5;
    const segs = 12;

    ctx.fillStyle = col;
    ctx.beginPath();
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const ang = startAng + sweep * u;
      const taper = Math.sin(u * Math.PI);
      const rOut = baseRadius + thick * 0.5 * taper;
      const px = p.x + Math.cos(ang) * rOut;
      const py = p.y + Math.sin(ang) * rOut;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    for (let i = segs; i >= 0; i--) {
      const u = i / segs;
      const ang = startAng + sweep * u;
      const taper = Math.sin(u * Math.PI);
      const rIn = Math.max(0, baseRadius - thick * 0.5 * taper);
      const px = p.x + Math.cos(ang) * rIn;
      const py = p.y + Math.sin(ang) * rIn;
      ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  function drawParticles(ctx) {
    let drawn = 0;
    let currentBlend = BLEND_MODES.SOURCE_OVER;
    ctx.globalCompositeOperation = currentBlend;

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const t = clamp01(p.age / p.life);
      const a = p.alpha * evalAlphaCurve(p.alphaCurve, t);
      if (!(a > 0)) continue;

      if (p.blend !== currentBlend) {
        currentBlend = p.blend;
        ctx.globalCompositeOperation = currentBlend;
      }

      const col = p.colorOverLife ? interpolateColor(p.colorOverLife, t) : p.color;
      ctx.globalAlpha = a;

      if (p.shape === "line") {
        const s = evalSize(p.size, p.grow, p.sizeCurve, t);
        ctx.strokeStyle = col;
        ctx.lineWidth = s;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * p.trail, p.y - p.vy * p.trail);
        ctx.stroke();
      } else if (p.shape === "ring") {
        const sr = p.startRadius !== null ? p.startRadius : p.size;
        const er = p.endRadius !== null ? p.endRadius : p.size * Math.max(2, p.grow);
        const prog = evalProgress(p.sizeCurve, t);
        const rad = Math.max(0.5, lerpNum(sr, er, prog));
        const slw = p.startLineWidth !== null ? p.startLineWidth : (p.lineWidth !== null ? p.lineWidth : Math.max(1.5, p.size * 0.35));
        const elw = p.endLineWidth !== null ? p.endLineWidth : Math.max(0.5, slw * 0.2);
        const lw = Math.max(0.5, lerpNum(slw, elw, t));
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(p.x, p.y, rad, 0, TAU);
        ctx.stroke();
      } else if (p.shape === "diamond") {
        const s = evalSize(p.size, p.grow, p.sizeCurve, t);
        const ang = p.rotation !== null ? p.rotation : (p.vx !== 0 || p.vy !== 0 ? Math.atan2(p.vy, p.vx) : 0);
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const lx = s * 2.2;
        const wy = s * 0.75;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(p.x + cos * lx, p.y + sin * lx);
        ctx.lineTo(p.x - sin * wy, p.y + cos * wy);
        ctx.lineTo(p.x - cos * lx, p.y - sin * lx);
        ctx.lineTo(p.x + sin * wy, p.y - cos * wy);
        ctx.closePath();
        ctx.fill();
      } else if (p.shape === "spark") {
        const s = evalSize(p.size, p.grow, p.sizeCurve, t);
        const ang = p.rotation !== null ? p.rotation : (p.vx !== 0 || p.vy !== 0 ? Math.atan2(p.vy, p.vx) : 0);
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const rLong = s * 2.4;
        const rShort = s * 1.4;
        const rIn = s * 0.35;
        const pts8 = [
          [rLong, 0],
          [rIn, rIn],
          [0, rShort],
          [-rIn, rIn],
          [-rLong, 0],
          [-rIn, -rIn],
          [0, -rShort],
          [rIn, -rIn],
        ];
        ctx.fillStyle = col;
        ctx.beginPath();
        for (let k = 0; k < pts8.length; k++) {
          const lx = pts8[k][0];
          const ly = pts8[k][1];
          const wx = p.x + lx * cos - ly * sin;
          const wy = p.y + lx * sin + ly * cos;
          if (k === 0) ctx.moveTo(wx, wy);
          else ctx.lineTo(wx, wy);
        }
        ctx.closePath();
        ctx.fill();
      } else if (p.shape === "slash" || p.shape === "arc") {
        drawSlashShape(ctx, p, t, col);
      } else if (p.shape === "smoke") {
        const s = evalSize(p.size, p.grow, p.sizeCurve, t);
        if (s > 0) {
          if (typeof ctx.createRadialGradient === "function") {
            const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, s);
            grad.addColorStop(0, colorWithAlpha(col, 1));
            grad.addColorStop(0.55, colorWithAlpha(col, 0.5));
            grad.addColorStop(1, colorWithAlpha(col, 0));
            ctx.fillStyle = grad;
          } else {
            ctx.fillStyle = col;
            ctx.globalAlpha = a * 0.65;
          }
          ctx.beginPath();
          ctx.arc(p.x, p.y, s, 0, TAU);
          ctx.fill();
        }
      } else {
        const s = evalSize(p.size, p.grow, p.sizeCurve, t);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(p.x, p.y, s, 0, TAU);
        ctx.fill();
      }
      drawn++;
    }

    if (currentBlend !== BLEND_MODES.SOURCE_OVER) {
      ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
    }
    return drawn;
  }

  function drawAfterimages(ctx) {
    let drawn = 0;
    for (let i = 0; i < afterimages.length; i++) {
      const a = afterimages[i];
      const t = clamp01(a.age / a.life);
      const alpha = a.alpha * (1 - t);
      if (!(alpha > 0)) continue;
      ctx.save();
      try {
        ctx.globalCompositeOperation = a.blend;
        ctx.globalAlpha = alpha;
        if (typeof ctx.translate === "function") ctx.translate(a.x, a.y);
        if (a.rotation !== 0 && typeof ctx.rotate === "function") ctx.rotate(a.rotation);
        const sx = (a.flipX ? -1 : 1) * a.scale;
        const sy = a.scale;
        if ((sx !== 1 || sy !== 1) && typeof ctx.scale === "function") ctx.scale(sx, sy);
        if (a.draw) {
          a.draw(ctx, alpha);
        } else {
          ctx.fillStyle = a.color;
          if (a.shape === "rect" || (a.width > 0 && a.height > 0)) {
            const w = a.width > 0 ? a.width : a.radius * 2;
            const h = a.height > 0 ? a.height : a.radius * 2;
            ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
          } else {
            ctx.beginPath();
            ctx.arc(0, 0, a.radius, 0, TAU);
            ctx.fill();
          }
        }
        ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
      } finally {
        ctx.restore();
      }
      drawn++;
    }
    return drawn;
  }

  function drawFloatTexts(ctx) {
    if (popups.length === 0) return 0;
    let drawn = 0;
    const canFillText = typeof ctx.fillText === "function";
    if (!canFillText) return 0;
    ctx.save();
    try {
      ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let i = 0; i < popups.length; i++) {
        const fp = popups[i];
        const t = clamp01(fp.age / fp.life);
        const alpha = evalAlphaCurve("fadeTail", t);
        if (!(alpha > 0)) continue;
        const scale = fp.scalePop ? CURVES.popExpand(t) : 1;
        const sz = Math.max(8, Math.round(fp.fontSize * scale));
        ctx.globalAlpha = alpha;
        ctx.font = "bold " + sz + "px " + fp.fontFamily;
        if (fp.outlineColor && typeof ctx.strokeText === "function") {
          ctx.strokeStyle = fp.outlineColor;
          ctx.lineWidth = Math.max(2, Math.round(sz * 0.18));
          ctx.strokeText(fp.text, fp.x, fp.y);
        }
        ctx.fillStyle = fp.color;
        ctx.fillText(fp.text, fp.x, fp.y);
        drawn++;
      }
    } finally {
      ctx.restore();
    }
    return drawn;
  }

  function drawFlash(ctx, width, height) {
    const a = flashAlpha();
    if (!(a > 0)) return 0;
    if (!isNum(width) || !isNum(height) || width <= 0 || height <= 0) {
      record("draw", "width and height must be finite numbers above 0");
      return 0;
    }
    const pad = maxOffset;
    ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
    ctx.globalAlpha = a;
    ctx.fillStyle = flashState.color;
    ctx.fillRect(-pad, -pad, width + 2 * pad, height + 2 * pad);
    return 1;
  }

  function drawVignette(ctx, width, height) {
    const a = vignetteAlpha();
    if (!(a > 0)) return 0;
    if (!isNum(width) || !isNum(height) || width <= 0 || height <= 0) {
      record("drawScreen", "width and height must be finite numbers above 0");
      return 0;
    }
    const active = vignettePulse && vignettePulse.left > 0 ? vignettePulse : vignetteState;
    if (!active) return 0;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const rInner = Math.max(0, active.innerRadius) * Math.min(width, height) * 0.5;
    const rOuter = Math.max(rInner + 1, active.outerRadius * Math.hypot(cx, cy));

    ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
    if (typeof ctx.createRadialGradient === "function") {
      const grad = ctx.createRadialGradient(cx, cy, rInner, cx, cy, rOuter);
      grad.addColorStop(0, colorWithAlpha(active.color, 0));
      grad.addColorStop(0.65, colorWithAlpha(active.color, a * 0.35));
      grad.addColorStop(1, colorWithAlpha(active.color, a));
      ctx.globalAlpha = 1;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    } else {
      // Fallback for minimal mock contexts without createRadialGradient: edge strips only, center clear.
      const bw = Math.max(1, Math.round(width * 0.12));
      const bh = Math.max(1, Math.round(height * 0.12));
      ctx.globalAlpha = a;
      ctx.fillStyle = active.color;
      ctx.fillRect(0, 0, width, bh);
      ctx.fillRect(0, height - bh, width, bh);
      ctx.fillRect(0, bh, bw, Math.max(0, height - 2 * bh));
      ctx.fillRect(width - bw, bh, bw, Math.max(0, height - 2 * bh));
    }
    return 1;
  }

  function validateCtx(ctx, op) {
    if (!ctx || typeof ctx.save !== "function" || typeof ctx.restore !== "function" || typeof ctx.fillRect !== "function") {
      record(op, "ctx must be a CanvasRenderingContext2D");
      return false;
    }
    return true;
  }

  function drawWorld(ctx) {
    if (!validateCtx(ctx, "drawWorld")) return 0;
    let drawn = 0;
    ctx.save();
    try {
      for (const tr of trails.values()) drawn += tr.draw(ctx);
      drawn += drawAfterimages(ctx);
      drawn += drawParticles(ctx);
      drawn += drawFloatTexts(ctx);
      ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
    } finally {
      ctx.restore();
    }
    return drawn;
  }

  function drawScreen(ctx, widthOrView, maybeHeight) {
    if (!validateCtx(ctx, "drawScreen")) return 0;
    let width;
    let height;
    if (widthOrView && typeof widthOrView === "object") {
      width = widthOrView.width;
      height = widthOrView.height;
    } else {
      width = widthOrView;
      height = maybeHeight;
    }
    let drawn = 0;
    ctx.save();
    try {
      drawn += drawFlash(ctx, width, height);
      drawn += drawVignette(ctx, width, height);
      ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
    } finally {
      ctx.restore();
    }
    return drawn;
  }

  function draw(ctx, view) {
    if (!validateCtx(ctx, "draw")) return 0;
    const width = view && typeof view === "object" ? view.width : undefined;
    const height = view && typeof view === "object" ? view.height : undefined;
    let drawn = 0;
    ctx.save();
    try {
      for (const tr of trails.values()) drawn += tr.draw(ctx);
      drawn += drawAfterimages(ctx);
      drawn += drawParticles(ctx);
      drawn += drawFloatTexts(ctx);
      drawn += drawFlash(ctx, width, height);
      drawn += drawVignette(ctx, width, height);
      ctx.globalCompositeOperation = BLEND_MODES.SOURCE_OVER;
    } finally {
      ctx.restore();
    }
    return drawn;
  }

  function clear() {
    parts.length = 0;
    trails.clear();
    afterimages.length = 0;
    popups.length = 0;
    trauma = 0;
    activeShakeDecay = shakeDecay;
    shakeKick = { x: 0, y: 0, left: 0, total: 0 };
    flashState = null;
    vignetteState = null;
    vignettePulse = null;
  }

  function getStats() {
    let activeTrailPoints = 0;
    for (const tr of trails.values()) activeTrailPoints += tr.count();
    let underCount = 0;
    let overCount = 0;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].layer === "under") underCount++;
      else if (parts[i].layer === "over") overCount++;
    }
    const activeTintAlpha = flashAlpha();
    const activeVignetteAlpha = vignetteAlpha();
    const maxScreenOverlayAlpha = activeTintAlpha > activeVignetteAlpha ? activeTintAlpha : activeVignetteAlpha;
    const screenCount = (activeTintAlpha > 0 ? 1 : 0) + (activeVignetteAlpha > 0 ? 1 : 0);
    const worldCount = parts.length + trails.size + afterimages.length + popups.length;
    const activeAdditive = countAdditive();
    const shakeMagnitude = currentShakeMag();
    const shakeDutyCycle = totalStepSec > 0 ? shakeActiveSec / totalStepSec : 0;

    return {
      activeParticles: parts.length,
      peakParticles,
      maxParticles: cap,
      cap,
      evictions: evictedCount,
      evictedCount,
      droppedSpawns,
      activeRibbons: trails.size,
      peakRibbons,
      activeTrails: trails.size,
      activeTrailPoints,
      activeAfterimages: afterimages.length,
      activePopups: popups.length,
      activeAdditive,
      peakAdditive,
      activeTintAlpha,
      peakTintAlpha,
      activeVignetteAlpha,
      peakVignetteAlpha,
      maxScreenOverlayAlpha,
      peakScreenOverlayAlpha,
      flashAlpha: activeTintAlpha,
      vignetteAlpha: activeVignetteAlpha,
      shakeMagnitude,
      peakShakeMagnitude,
      shakeActiveSec,
      totalStepSec,
      shakeDutyCycle,
      byLayer: {
        world: worldCount,
        screen: screenCount,
        under: underCount,
        over: overCount,
      },
      trauma,
      clock,
    };
  }

  function resetStats() {
    evictedCount = 0;
    droppedSpawns = 0;
    peakParticles = parts.length;
    peakRibbons = trails.size;
    peakAdditive = countAdditive();
    const ta = flashAlpha();
    const va = vignetteAlpha();
    peakTintAlpha = ta;
    peakVignetteAlpha = va;
    peakScreenOverlayAlpha = ta > va ? ta : va;
    peakShakeMagnitude = currentShakeMag();
    shakeActiveSec = 0;
    totalStepSec = 0;
  }

  function serialize() {
    const serializedTrails = {};
    for (const [k, tr] of trails.entries()) serializedTrails[k] = tr.serialize();
    return {
      version: VERSION,
      clock,
      trauma,
      activeShakeDecay,
      shakeKick: Object.assign({}, shakeKick),
      flashState: flashState ? Object.assign({}, flashState) : null,
      vignetteState: vignetteState ? Object.assign({}, vignetteState) : null,
      vignettePulse: vignettePulse ? Object.assign({}, vignettePulse) : null,
      evictedCount,
      droppedSpawns,
      peakParticles,
      peakRibbons,
      peakAdditive,
      peakTintAlpha,
      peakVignetteAlpha,
      peakScreenOverlayAlpha,
      peakShakeMagnitude,
      shakeActiveSec,
      totalStepSec,
      parts: parts.map((p) => Object.assign({}, p, {
        colorOverLife: p.colorOverLife ? p.colorOverLife.slice() : null,
        alphaCurve: typeof p.alphaCurve === "string" ? p.alphaCurve : null,
        sizeCurve: typeof p.sizeCurve === "string" ? p.sizeCurve : null,
      })),
      trails: serializedTrails,
      afterimages: afterimages.map((a) => ({
        x: a.x, y: a.y, age: a.age, life: a.life, color: a.color, alpha: a.alpha,
        scale: a.scale, rotation: a.rotation, flipX: a.flipX, radius: a.radius,
        width: a.width, height: a.height, shape: a.shape, blend: a.blend,
      })),
      popups: popups.map((fp) => Object.assign({}, fp)),
    };
  }

  function hydrate(snap) {
    if (!snap || typeof snap !== "object") return;
    clear();
    if (isNum(snap.clock) && snap.clock >= 0) clock = snap.clock;
    if (isNum(snap.trauma) && snap.trauma >= 0) trauma = clamp01(snap.trauma);
    if (isNum(snap.activeShakeDecay) && snap.activeShakeDecay >= 0) activeShakeDecay = snap.activeShakeDecay;
    if (snap.shakeKick && typeof snap.shakeKick === "object") {
      shakeKick = {
        x: isNum(snap.shakeKick.x) ? snap.shakeKick.x : 0,
        y: isNum(snap.shakeKick.y) ? snap.shakeKick.y : 0,
        left: isNum(snap.shakeKick.left) ? snap.shakeKick.left : 0,
        total: isNum(snap.shakeKick.total) ? snap.shakeKick.total : 0,
      };
    }
    if (snap.flashState && typeof snap.flashState === "object") flashState = Object.assign({}, snap.flashState);
    if (snap.vignetteState && typeof snap.vignetteState === "object") vignetteState = Object.assign({}, snap.vignetteState);
    if (snap.vignettePulse && typeof snap.vignettePulse === "object") vignettePulse = Object.assign({}, snap.vignettePulse);
    if (Number.isInteger(snap.evictedCount) && snap.evictedCount >= 0) evictedCount = snap.evictedCount;
    if (Number.isInteger(snap.droppedSpawns) && snap.droppedSpawns >= 0) droppedSpawns = snap.droppedSpawns;
    if (Number.isInteger(snap.peakParticles) && snap.peakParticles >= 0) peakParticles = snap.peakParticles;
    if (Number.isInteger(snap.peakRibbons) && snap.peakRibbons >= 0) peakRibbons = snap.peakRibbons;
    if (Number.isInteger(snap.peakAdditive) && snap.peakAdditive >= 0) peakAdditive = snap.peakAdditive;
    if (isNum(snap.peakTintAlpha) && snap.peakTintAlpha >= 0) peakTintAlpha = snap.peakTintAlpha;
    if (isNum(snap.peakVignetteAlpha) && snap.peakVignetteAlpha >= 0) peakVignetteAlpha = snap.peakVignetteAlpha;
    if (isNum(snap.peakScreenOverlayAlpha) && snap.peakScreenOverlayAlpha >= 0) peakScreenOverlayAlpha = snap.peakScreenOverlayAlpha;
    if (isNum(snap.peakShakeMagnitude) && snap.peakShakeMagnitude >= 0) peakShakeMagnitude = snap.peakShakeMagnitude;
    if (isNum(snap.shakeActiveSec) && snap.shakeActiveSec >= 0) shakeActiveSec = snap.shakeActiveSec;
    if (isNum(snap.totalStepSec) && snap.totalStepSec >= 0) totalStepSec = snap.totalStepSec;
    if (Array.isArray(snap.parts)) {
      for (let i = 0; i < snap.parts.length && parts.length < cap; i++) {
        const p = snap.parts[i];
        if (p && isNum(p.x) && isNum(p.y) && isNum(p.life) && p.life > 0) {
          parts.push(Object.assign({}, p, {
            colorOverLife: normalizeColorStops(p.colorOverLife),
            blend: normalizeBlend(p.blend),
            shape: normalizeShape(p.shape),
            priority: isNum(p.priority) ? p.priority : 0,
          }));
        }
      }
    }
    if (snap.trails && typeof snap.trails === "object") {
      for (const k of Object.keys(snap.trails)) {
        const tr = createTrail({ maxPoints: maxTrailPoints });
        tr.hydrate(snap.trails[k]);
        if (!tr.isEmpty()) trails.set(k, tr);
      }
    }
    if (Array.isArray(snap.afterimages)) {
      for (let i = 0; i < snap.afterimages.length && afterimages.length < maxAfterimages; i++) {
        const a = snap.afterimages[i];
        if (a && isNum(a.x) && isNum(a.y) && isNum(a.life) && a.life > 0) {
          afterimages.push(Object.assign({}, a, { draw: null, blend: normalizeBlend(a.blend) }));
        }
      }
    }
    if (Array.isArray(snap.popups)) {
      for (let i = 0; i < snap.popups.length && popups.length < maxPopups; i++) {
        const fp = snap.popups[i];
        if (fp && isNum(fp.x) && isNum(fp.y) && isNum(fp.life) && fp.life > 0) {
          popups.push(Object.assign({}, fp));
        }
      }
    }
  }

  return {
    // v0.1 backward-compatible surface
    burst,
    shake,
    flash,
    step,
    draw,
    offset,
    count: () => parts.length,
    trauma: () => trauma,
    flashAlpha,
    errors: () => errors.map((e) => Object.assign({}, e)),
    presets: () => Object.keys(presets),
    clear,
    // v2 additions
    getShakeOffset: offset,
    drawWorld,
    drawScreen,
    shockwave,
    slash,
    afterimage,
    floatText,
    trailPoint,
    clearTrail,
    getTrail,
    setVignette,
    pulseVignette,
    clearVignette,
    vignetteAlpha,
    getStats,
    resetStats,
    serialize,
    hydrate,
  };
}

export default {
  createEffects,
  createTrail,
  interpolateColor,
  VERSION,
  NAME,
  STATUS,
  DEFAULTS,
  DEFAULT_MAX_PARTICLES,
  HARD_MAX_PARTICLES,
  DEFAULT_MAX_POPUPS,
  DEFAULT_MAX_TRAIL_POINTS,
  DEFAULT_MAX_AFTERIMAGES,
  BLEND_MODES,
  EFFECT_SHAPES,
  CURVES,
};
