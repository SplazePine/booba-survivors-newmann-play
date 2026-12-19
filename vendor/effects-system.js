/**
 * Effects System v1 - generic drop-in brick for game feel: sparks, smoke,
 * screen shake and full-screen flashes on a plain Canvas 2D context.
 * Factory: createEffects(opts?). UMD global: EffectsSystem.
 *
 * Units and rules (Gametools' proposal, not Splaze's choice):
 *   - dt is SECONDS. x / y are pixels in the ctx's current coordinate system.
 *   - shake(amount): amount is trauma 0..1. It adds to the current trauma,
 *     clamps at 1, and decays linearly at DEFAULTS.shakeDecay (1.5) per
 *     second of step() time, so it does not depend on the frame rate.
 *   - offset(): the shake as {x, y} pixels, at most maxOffset * trauma^2 per
 *     axis (maxOffset default 12). The HOST applies it to its own world.
 *     draw() never translates the host's picture and never moves pixels that
 *     are already on the canvas.
 *   - flash(color, seconds): color is a CSS color string. The flash starts at
 *     flashPeak alpha (0.8) and fades linearly to 0 over `seconds` of step()
 *     time. A new flash replaces the current one.
 *   - draw(ctx, {width, height}): ctx is a CanvasRenderingContext2D. Particles
 *     first (in spawn order), then the flash on top. The flash rect is padded
 *     by maxOffset on every side, so it still covers 0..width x 0..height when
 *     the host has translated by offset(). draw() uses one save/restore pair
 *     and leaves the ctx exactly as it found it.
 *   - Particles move exactly for any step size (analytic gravity and drag),
 *     are removed when age >= life, and are capped at `cap` (default 512).
 *     A burst only fills free room; it never evicts live particles.
 *   - dt is clamped to maxDt (0.1 s) per step. dt of 0, NaN, a non-number or
 *     a negative number changes nothing.
 *   - Unknown preset names, bad arguments and a bad ctx never throw. They are
 *     recorded on errors().
 *   - Seeded: one mulberry32 stream per instance (default seed 1). No
 *     Math.random. Two instances never share state.
 */
export const VERSION = "0.1.0-proposed";
export const NAME = "EffectsSystem";
export const DEFAULTS = Object.freeze({
  seed: 1, cap: 512, maxOffset: 12, shakeDecay: 1.5, shakeFreq: 25, flashPeak: 0.8, maxDt: 0.1
});

const TAU = Math.PI * 2;
const MAX_ERRORS = 64;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** Look is a code-drawn placeholder proposal (no approved art). */
const BUILTIN_PRESETS = {
  sparks: {
    count: 14, speed: [120, 320], angle: [0, TAU], life: [0.25, 0.6], size: [1, 2.5], grow: 1,
    gravity: 500, drag: 1.5, alpha: 1, shape: "line", trail: 0.04,
    color: ["#fff3b0", "#ffc94d", "#ff9a3c"]
  },
  smoke: {
    count: 8, speed: [10, 40], angle: [-Math.PI * 0.75, -Math.PI * 0.25], life: [0.8, 1.6], size: [6, 12], grow: 2.5,
    gravity: -30, drag: 1, alpha: 0.35, shape: "circle", trail: 0,
    color: ["#9a9a9a", "#777777", "#b5b5b5"]
  }
};

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** Deterministic hash to [-1, 1]. */
function hash(seed, ch, i) {
  let h = (seed ^ Math.imul(ch + 1, 0x9E3779B1) ^ Math.imul(i | 0, 0x85EBCA6B)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** Smooth value noise in [-1, 1]. */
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

/** Returns a normalized preset or null when the spec is not an object. */
function normalizePreset(spec) {
  if (!spec || typeof spec !== "object") return null;
  const life = range(spec.life, [0.5, 1]);
  const colors = typeof spec.color === "string" ? [spec.color]
    : (Array.isArray(spec.color) && spec.color.length && spec.color.every((c) => typeof c === "string") ? spec.color.slice() : ["#ffffff"]);
  return {
    count: isNum(spec.count) && spec.count >= 0 ? Math.floor(spec.count) : 8,
    speed: range(spec.speed, [50, 100]),
    angle: range(spec.angle, [0, TAU]),
    life: [Math.max(0.001, life[0]), Math.max(0.001, life[1])],
    size: range(spec.size, [2, 4]),
    grow: isNum(spec.grow) ? spec.grow : 1,
    gravity: isNum(spec.gravity) ? spec.gravity : 0,
    drag: isNum(spec.drag) && spec.drag > 0 ? spec.drag : 0,
    alpha: isNum(spec.alpha) ? Math.min(1, Math.max(0, spec.alpha)) : 1,
    shape: spec.shape === "line" ? "line" : "circle",
    trail: isNum(spec.trail) && spec.trail >= 0 ? spec.trail : 0.04,
    color: colors
  };
}

/** Exact motion for any step size: constant gravity plus linear drag. */
function advance(p, dt) {
  const k = p.drag, g = p.gravity;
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

export function createEffects(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const seed = isNum(options.seed) ? (options.seed | 0) : DEFAULTS.seed;
  const cap = Number.isInteger(options.cap) && options.cap >= 0 ? options.cap : DEFAULTS.cap;
  const maxOffset = isNum(options.maxOffset) && options.maxOffset >= 0 ? options.maxOffset : DEFAULTS.maxOffset;
  const shakeDecay = isNum(options.shakeDecay) && options.shakeDecay >= 0 ? options.shakeDecay : DEFAULTS.shakeDecay;
  const shakeFreq = isNum(options.shakeFreq) && options.shakeFreq > 0 ? options.shakeFreq : DEFAULTS.shakeFreq;
  const flashPeak = isNum(options.flashPeak) ? Math.min(1, Math.max(0, options.flashPeak)) : DEFAULTS.flashPeak;
  const maxDt = isNum(options.maxDt) && options.maxDt > 0 ? options.maxDt : DEFAULTS.maxDt;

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
      if (p) presets[k] = p; else record("presets", "preset is not an object", k);
    }
  }

  const rnd = mulberry32(seed); // FIX:RNG
  // FIX:STATE
  const parts = [];
  let clock = 0;
  let trauma = 0;
  let flashState = null;

  function burst(name, at) {
    if (typeof name !== "string") { record("burst", "preset name must be a string"); return 0; }
    // FIX:UNKNOWN
    const preset = own(presets, name) ? presets[name] : undefined;
    if (!preset) { record("burst", "unknown preset", name); return 0; }
    const pt = at === undefined || at === null ? { x: 0, y: 0 } : at;
    const x = pt && typeof pt === "object" ? (pt.x === undefined ? 0 : pt.x) : NaN;
    const y = pt && typeof pt === "object" ? (pt.y === undefined ? 0 : pt.y) : NaN;
    if (!isNum(x) || !isNum(y)) { record("burst", "x and y must be finite numbers", name); return 0; }
    // FIX:CAP
    const n = Math.min(preset.count, Math.max(0, cap - parts.length));
    for (let i = 0; i < n; i++) {
      const ang = preset.angle[0] + (preset.angle[1] - preset.angle[0]) * rnd();
      const spd = preset.speed[0] + (preset.speed[1] - preset.speed[0]) * rnd();
      const life = preset.life[0] + (preset.life[1] - preset.life[0]) * rnd();
      const size = preset.size[0] + (preset.size[1] - preset.size[0]) * rnd();
      const color = preset.color[Math.floor(rnd() * preset.color.length) % preset.color.length];
      parts.push({
        x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, age: 0, life, size,
        grow: preset.grow, gravity: preset.gravity, drag: preset.drag, alpha: preset.alpha,
        shape: preset.shape, trail: preset.trail, color
      });
    }
    return n;
  }

  function shake(amount) {
    if (!isNum(amount)) { record("shake", "amount must be a finite number"); return trauma; }
    if (amount <= 0) return trauma;
    // FIX:CLAMP
    trauma = Math.min(1, trauma + amount);
    return trauma;
  }

  function flash(color, seconds) {
    if (typeof color !== "string" || color === "") { record("flash", "color must be a non-empty string"); return false; }
    if (!isNum(seconds) || seconds <= 0) { record("flash", "seconds must be a finite number above 0"); return false; }
    flashState = { color, total: seconds, left: seconds };
    return true;
  }

  function step(dt) {
    // FIX:DT_NAN
    if (typeof dt !== "number" || dt !== dt) { record("step", "dt must be a number"); return parts.length; }
    // FIX:DT_NEG
    if (dt <= 0) { if (dt < 0) record("step", "dt must not be negative"); return parts.length; }
    // FIX:DT_CLAMP
    const h = dt > maxDt ? maxDt : dt;
    clock += h;
    // FIX:DECAY
    if (trauma > 0) trauma = Math.max(0, trauma - shakeDecay * h);
    if (flashState) {
      // FIX:FLASH_TICK
      flashState.left -= h;
      if (flashState.left <= 0) flashState = null;
    }
    let w = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      p.age += h;
      // FIX:DEAD
      if (p.age >= p.life) continue;
      advance(p, h);
      parts[w++] = p;
    }
    parts.length = w;
    return w;
  }

  function offset() {
    if (!(trauma > 0)) return { x: 0, y: 0 };
    const amp = maxOffset * trauma * trauma;
    const t = clock * shakeFreq;
    return { x: amp * noise(seed, 0, t) + 0, y: amp * noise(seed, 1, t) + 0 };
  }

  function flashAlpha() {
    return flashState ? flashPeak * Math.max(0, flashState.left / flashState.total) : 0;
  }

  function drawParticles(ctx) {
    let drawn = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      // FIX:ALPHA
      const a = p.alpha * (1 - p.age / p.life);
      if (!(a > 0)) continue;
      const s = Math.max(0, p.size * (1 + (p.grow - 1) * (p.age / p.life)));
      ctx.globalAlpha = a;
      if (p.shape === "line") {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = s;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * p.trail, p.y - p.vy * p.trail);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, s, 0, TAU);
        ctx.fill();
      }
      drawn++;
    }
    return drawn;
  }

  function drawFlash(ctx, width, height) {
    const a = flashAlpha();
    if (!(a > 0)) return 0;
    if (!isNum(width) || !isNum(height) || width <= 0 || height <= 0) { record("draw", "width and height must be finite numbers above 0"); return 0; }
    // FIX:PAD
    const pad = maxOffset;
    ctx.globalAlpha = a;
    ctx.fillStyle = flashState.color;
    ctx.fillRect(-pad, -pad, width + 2 * pad, height + 2 * pad);
    return 1;
  }

  function draw(ctx, view) {
    if (!ctx || typeof ctx.save !== "function" || typeof ctx.restore !== "function" || typeof ctx.fillRect !== "function") {
      record("draw", "ctx must be a CanvasRenderingContext2D");
      return 0;
    }
    const width = view && typeof view === "object" ? view.width : undefined;
    const height = view && typeof view === "object" ? view.height : undefined;
    let drawn = 0;
    // FIX:SAVE
    ctx.save();
    try {
      // FIX:ORDER
      drawn += drawParticles(ctx);
      drawn += drawFlash(ctx, width, height);
      // FIX:ORDER_END
    } finally {
      // FIX:RESTORE
      ctx.restore();
    }
    return drawn;
  }

  function clear() { parts.length = 0; trauma = 0; flashState = null; }

  return {
    burst, shake, flash, step, draw, offset,
    count: () => parts.length,
    trauma: () => trauma,
    flashAlpha,
    errors: () => errors.map((e) => Object.assign({}, e)),
    presets: () => Object.keys(presets),
    clear
  };
}

export default { createEffects, VERSION, NAME, DEFAULTS };
