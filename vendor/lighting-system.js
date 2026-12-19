/**
 * Lighting System v1.1 (lighting-system, 0.1.1-proposed; v1 body + world-anchored map, time-of-day fireflies, FTK orbit fireflies) — generic drop-in brick for browser canvas games on a plain 2D context.
 * A dusk ambient over the world, lights that follow sprites and cut through it, seeded fireflies, swaying god rays and a shine
 * that sweeps across chosen sprites' own pixels. Works with 2D Sprite System v2 sprites, layers and tags (public API only) and
 * with any { x, y } object. Zero imports, no network, no Math.random, no shadow blur. Status PROPOSED (not DONE).
 */
export const NAME = "lighting-system";
export const VERSION = "0.1.2-proposed";
/** Every tunable number (Gametools' proposals; a guess until Splaze sees it move). */
export const DEFAULTS = Object.freeze({
  seed: 1, lightScale: 0.5, width: 320, height: 240,
  light: Object.freeze({ color: "#ffd28a", radius: 90, intensity: 1, bloom: 0.18 }),
  fireflies: Object.freeze({ count: 12, color: "#d8ff6a", size: 1.5, glow: 6, light: 14, speed: 10, blinkMin: 2, blinkMax: 4, on: 0.45 }),
  rays: Object.freeze({ count: 5, color: "#ffe7a0", sway: 0.3, strength: 0.15, swayDeg: 6, spread: 30, near: 5, far: 34, mapShare: 0.35 }),
  shine: Object.freeze({ color: "#ffffff", sweep: 2, width: 18, tilt: 20, strength: 0.6 })
});
export const LIMITS = Object.freeze({ lights: 256, fireflies: 512, rays: 16, shines: 16, lightScaleMin: 0.125, lightScaleMax: 1 });
export const CORNERS = Object.freeze(["top-left", "top-right", "top", "left", "right"]);

const te = (m) => { throw new TypeError("lighting-system: " + m); };
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TAU = Math.PI * 2;

/** CSS colour -> { r, g, b, a } (0..255, a 0..1). Accepts #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(). Anything else is a TypeError. */
export function parseColor(c) {
  if (typeof c !== "string") te("colour must be a string like \"#ffd28a\"");
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = h.split("").map((x) => x + x).join("");
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(s);
  if (m) {
    const v = [m[1], m[2], m[3]].map(Number), a = m[4] === undefined ? 1 : Number(m[4]);
    if (v.every((x) => x >= 0 && x <= 255) && a >= 0 && a <= 1) return { r: v[0], g: v[1], b: v[2], a };
  }
  te("unknown colour \"" + c + "\" (use #rgb, #rrggbb, #rrggbbaa, rgb() or rgba())");
}
const css = (c, a) => "rgba(" + c.r + "," + c.g + "," + c.b + "," + +(clamp(a, 0, 1) * c.a).toFixed(4) + ")";

/** The light-map base level for an ambient colour and amount: 1 - amount * (1 - colour), per channel, 0..1. */
export function ambientLevel(color, amount) {
  const c = typeof color === "string" ? parseColor(color) : color;
  const k = clamp(amount, 0, 1);
  return { r: 1 - k * (1 - c.r / 255), g: 1 - k * (1 - c.g / 255), b: 1 - k * (1 - c.b / 255) };
}

/** Seeded random (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Blink level 0..1 for a firefly at time t: on for `on` of each period (a smooth sin^2 pulse), dark the rest. */
export function blinkLevel(t, period, phase, on) {
  const u = (((t / period + phase) % 1) + 1) % 1;
  return u < on ? Math.pow(Math.sin(Math.PI * u / on), 2) : 0;
}

/**
 * createLighting(ctx, options?) -> lights. ctx is a 2D canvas context. Options: { sprites, seed, lightScale, createCanvas, width, height }.
 * `sprites` (a 2D Sprite System v2 instance, or anything with list() and draw()) is needed only for shine({ layer }) / shine({ group })
 * and for following its camera and shake; it can also be given later with lights.use(sprites).
 */
export function createLighting(ctx, options) {
  if (!ctx || typeof ctx.drawImage !== "function" || typeof ctx.fillRect !== "function") te("createLighting(ctx) needs a 2D canvas context");
  if (options !== undefined && !isObj(options)) te("options must be an object");
  const o = options || {};
  if (o.seed !== undefined && !fin(o.seed)) te("seed must be a finite number");
  if (o.lightScale !== undefined && (!fin(o.lightScale) || o.lightScale < LIMITS.lightScaleMin || o.lightScale > LIMITS.lightScaleMax)) te("lightScale must be a number from 0.125 to 1");
  if (o.createCanvas !== undefined && typeof o.createCanvas !== "function") te("createCanvas must be a function (w, h) -> canvas");
  for (const k of ["width", "height"]) if (o[k] !== undefined && (!fin(o[k]) || o[k] <= 0)) te(k + " must be a number > 0");
  if (o.world !== undefined && (!isObj(o.world) || !fin(o.world.w) || !fin(o.world.h) || o.world.w <= 0 || o.world.h <= 0 || o.world.w > 65536 || o.world.h > 65536)) te("world must be { w, h } in world units (each 1..65536)");
  const world = o.world ? { w: o.world.w, h: o.world.h } : null;
  let hourOfDay = null;              // v1.1: lights.timeOfDay(hour); null = fireflies ignore their fade
  const seed = o.seed === undefined ? DEFAULTS.seed : o.seed;
  const lightScale = o.lightScale === undefined ? DEFAULTS.lightScale : o.lightScale;
  let random = rng(seed);
  let src = null;
  let time = 0, frames = 0;
  let amb = null;                    // { color, amount, level }
  const lights = [];                 // { sprite, color, radius, intensity, bloom, dx, dy }
  const swarms = [];                 // { x, y, w, h, color, size, glow, light, flies: [...] }
  const fans = [];                   // { corner, color, sway, strength, rays: [...] }
  const shines = [];                 // { layer?, group?, list?, color, sweep, width, tilt, strength }
  const tags = new WeakMap();        // sprite -> Set of group names (lights.tag); the sprite itself is never written
  const canv = { map: null, mask: null };
  const problems = [], seen = new Set();
  const report = (code, message, extra) => { const k = code + "|" + message; if (seen.has(k)) return; seen.add(k); problems.push({ code, message, ...(extra || {}) }); };

  const checkSprites = (s) => { if (!s || typeof s.list !== "function" || typeof s.draw !== "function") te("sprites must be a sprite system with list() and draw()"); return s; };
  if (o.sprites !== undefined) src = checkSprites(o.sprites);
  { const cv = ctx.canvas; if (!world && (o.width !== undefined || o.height !== undefined) && cv && fin(cv.width) && fin(cv.height) && cv.width > 0 && cv.height > 0 && (o.width !== cv.width || o.height !== cv.height))
    report("size-ignored", "width/height (" + o.width + "x" + o.height + ") are ignored because ctx.canvas is " + cv.width + "x" + cv.height + "; the light map is screen-sized. For a world-anchored map over a big scrolling world pass world: { w, h }"); }
  const fadeOf = (sw) => (sw.fade && hourOfDay !== null ? fireflyFade(hourOfDay, sw.fade) : 1);

  function makeCanvas(w, h) {
    try {
      if (o.createCanvas) return o.createCanvas(w, h);
      if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
      if (typeof document !== "undefined" && document && typeof document.createElement === "function") { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
    } catch (e) { /* reported below */ }
    return null;
  }
  /** Off-screen canvas `which` at exactly w x h (resized when the main canvas changes). Returns { c, g } or null. */
  function scratch(which, w, h) {
    let k = canv[which];
    if (!k) {
      const c = makeCanvas(w, h), g = c && typeof c.getContext === "function" ? c.getContext("2d") : null;
      if (!g) { report("no-canvas", "the lighting needs an off-screen canvas (pass createCanvas in the options); ambient falls back to a flat tint and shine is skipped"); return null; }
      k = canv[which] = { c, g };
    }
    if (k.c.width !== w || k.c.height !== h) { k.c.width = w; k.c.height = h; }
    return k;
  }
  const sizeOf = () => {
    const c = ctx.canvas;
    if (c && fin(c.width) && fin(c.height) && c.width > 0 && c.height > 0) return { W: c.width, H: c.height };
    if (o.width && o.height) return { W: o.width, H: o.height };
    report("no-size", "ctx has no canvas size; using " + DEFAULTS.width + "x" + DEFAULTS.height + " (pass width and height in the options)");
    return { W: DEFAULTS.width, H: DEFAULTS.height };
  };
  const live = (s) => !(s && s.removed === true);
  const shown = (s) => s.visible !== false && live(s);
  const opac = (s) => (fin(s.opacity) ? clamp(s.opacity, 0, 1) : fin(s.alpha) ? clamp(s.alpha, 0, 1) : 1);
  /** World point the light sits on: the centre of the art box (bounds()) when there is one, else x, y. */
  function anchor(s) {
    const b = typeof s.bounds === "function" ? s.bounds() : null;
    if (b && fin(b.x) && fin(b.y) && fin(b.w) && fin(b.h)) return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    return { x: s.x, y: s.y };
  }
  /** Camera and shake of the known sprite system, so lights stay glued to the drawn sprites. */
  function worldShift() {
    if (!src) return { x: 0, y: 0 };
    const cam = src.camera, off = src.offset;
    return { x: (off && fin(off.x) ? off.x : 0) - (cam && fin(cam.x) ? cam.x : 0), y: (off && fin(off.y) ? off.y : 0) - (cam && fin(cam.y) ? cam.y : 0) };
  }
  function groupsOf(s) {
    const out = new Set(tags.get(s) || []);
    if (typeof s.group === "string") out.add(s.group);
    if (Array.isArray(s.groups)) for (const g of s.groups) if (typeof g === "string") out.add(g);
    return out;
  }
  const opt = (v, name, def, lo, hi) => { if (v === undefined) return def; if (!fin(v) || v < lo || v > hi) te(name + " must be a number from " + lo + " to " + hi); return v; };

  // ---- firefly paths: closed-form functions of time, so dt size, update-without-draw and reset() are exact ---------------------
  function makeFly(sw, speed) {
    // each axis gets its own frequency from its own half size, so a long flat box does not make fireflies race along it (X2)
    const hx = Math.max(1e-6, sw.w / 2), hy = Math.max(1e-6, sw.h / 2);
    const u = 0.6 + 0.4 * random(), ax = speed / hx * u / 1.9, ay = speed / hy * u / 1.9, k = 3 + 2 * random();
    const fly = {
      wx: [ax * (0.8 + 0.4 * random()), ax * k], wy: [ay * (0.8 + 0.4 * random()), ay * (k + 0.7)],
      px: [random() * TAU, random() * TAU], py: [random() * TAU, random() * TAU],
      period: DEFAULTS.fireflies.blinkMin + (DEFAULTS.fireflies.blinkMax - DEFAULTS.fireflies.blinkMin) * random(), phase: random()
    };
    return fly;
  }
  function flyAt(sw, f, T) {
    const nx = 0.7 * Math.sin(f.wx[0] * T + f.px[0]) + 0.3 * Math.sin(f.wx[1] * T + f.px[1]);
    const ny = 0.7 * Math.sin(f.wy[0] * T + f.py[0]) + 0.3 * Math.sin(f.wy[1] * T + f.py[1]);
    return { x: sw.x + sw.w * (0.5 + 0.5 * nx), y: sw.y + sw.h * (0.5 + 0.5 * ny), level: blinkLevel(T, f.period, f.phase, DEFAULTS.fireflies.on) };
  }
  // ---- god rays ---------------------------------------------------------------------------------------------------------------
  function fanGeom(corner, W, H) {
    const m = 20;
    switch (corner) {
      case "top-right": return { x: W + m, y: -m, dir: 135 };
      case "top": return { x: W / 2, y: -m * 2, dir: 90 };
      case "left": return { x: -m * 2, y: H * 0.15, dir: 25 };
      case "right": return { x: W + m * 2, y: H * 0.15, dir: 155 };
      default: return { x: -m, y: -m, dir: 45 };
    }
  }
  function rayAngles(fan, T) {
    const R = DEFAULTS.rays;
    return fan.rays.map((r) => r.base + fan.sway * R.swayDeg * Math.sin(TAU * T / r.period + r.phase));
  }
  // ---- shine ------------------------------------------------------------------------------------------------------------------
  /** Where the band is, 0..1 across its pass: one pass every `sweep` seconds, back to back. */
  const bandPos = (sh, T) => (((T / sh.sweep) % 1) + 1) % 1;
  function targetsOf(sh) {
    if (sh.list) return sh.list.filter(live);
    if (!src) return [];
    const all = src.list();
    if (sh.layer !== undefined) return all.filter((s) => s.layer === sh.layer);
    return all.filter((s) => groupsOf(s).has(sh.group));
  }
  /** Draw the shine targets' own pixels into the mask, by asking the sprite system to draw only them, with ctx.drawImage redirected. */
  function captureMask(sh, M) {
    M.g.setTransform(1, 0, 0, 1, 0, 0);
    M.g.globalCompositeOperation = "source-over";
    M.g.globalAlpha = 1;
    M.g.clearRect(0, 0, M.c.width, M.c.height);
    if (!src) { report("shine-needs-sprites", "shine needs the sprite system: createLighting(ctx, { sprites }) or lights.use(sprites)"); return 0; }
    const want = new Set(targetsOf(sh).filter(shown));
    if (!want.size) return 0;
    if (typeof ctx.getTransform !== "function") { report("no-get-transform", "ctx has no getTransform(); shine is skipped"); return 0; }
    const hidden = [], cand = [];
    for (const s of src.list()) if (!want.has(s) && s.visible !== false) cand.push(s);
    const own = Object.prototype.hasOwnProperty.call(ctx, "drawImage"), prev = ctx.drawImage;
    let n = 0;
    try {
      // a sprite whose visible cannot be set is left alone and noted; only the ones really hidden are put back (X3)
      for (const s of cand) { try { s.visible = false; } catch (e) { report("shine-cannot-hide", "a sprite's visible could not be set; it may show in the shine mask"); continue; } if (s.visible === false) hidden.push(s); }
      ctx.drawImage = function (img, ...r) {
        const m = ctx.getTransform();
        M.g.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
        M.g.globalAlpha = fin(ctx.globalAlpha) ? ctx.globalAlpha : 1;
        M.g.imageSmoothingEnabled = !!ctx.imageSmoothingEnabled;
        M.g.drawImage(img, ...r);
        n++;
      };
      src.draw();
    } catch (e) {
      report("shine-capture-failed", "shine could not read the sprites' pixels: " + (e && e.message ? e.message : String(e)));
    } finally {
      if (own) ctx.drawImage = prev; else delete ctx.drawImage;
      for (const s of hidden) s.visible = true;
      M.g.setTransform(1, 0, 0, 1, 0, 0);
      M.g.globalAlpha = 1;
    }
    return n;
  }

  const api = {
    /** Darken and tint the world: colour, amount 0..1 (0 = off). ambient(null) turns it off. */
    ambient(color, amount) {
      if (color === null) { amb = null; return api; }
      const c = parseColor(color), k = opt(amount, "ambient amount", 0.5, 0, 1);
      amb = { color, amount: k, level: ambientLevel(c, k * c.a) };
      return api;
    },
    /** A light that follows `sprite` (a v2 sprite or any { x, y } object) every draw. Adding the same sprite again replaces its light. */
    add(sprite, opts) {
      if (!sprite || typeof sprite !== "object" || (!fin(sprite.x) && typeof sprite.bounds !== "function")) te("add(sprite) needs a sprite (an object with x and y)");
      if (opts !== undefined && !isObj(opts)) te("light options must be an object");
      const p = opts || {}, D = DEFAULTS.light;
      if (!live(sprite)) { report("removed-sprite", "add() got a sprite that is already removed; no light was added"); return api; }
      const L = {
        sprite,
        color: parseColor(p.color === undefined ? D.color : p.color),
        radius: opt(p.radius, "light radius", D.radius, 0, 4096),
        intensity: opt(p.intensity, "light intensity", D.intensity, 0, 4),
        bloom: opt(p.bloom, "light bloom", D.bloom, 0, 1),
        dx: p.offset === undefined ? 0 : Array.isArray(p.offset) && p.offset.length === 2 && p.offset.every(fin) ? p.offset[0] : te("offset must be [dx, dy]"),
        dy: p.offset === undefined ? 0 : p.offset[1]
      };
      const i = lights.findIndex((l) => l.sprite === sprite);
      if (i >= 0) lights[i] = L;
      else { if (lights.length >= LIMITS.lights) { report("too-many-lights", "more than " + LIMITS.lights + " lights; this one was dropped"); return api; } lights.push(L); }
      return api;
    },
    /** Stop lighting a sprite (or remove a firefly swarm / ray fan / shine by the object fireflies() / godRays() / shine() reported in state()). */
    remove(sprite) { const i = lights.findIndex((l) => l.sprite === sprite); if (i >= 0) lights.splice(i, 1); return api; },
    /** A swarm of seeded fireflies that blink and drift inside { x, y, w, h } (world space). */
    fireflies(spec) {
      if (!isObj(spec)) te("fireflies({ x, y, w, h, count }) needs an object");
      for (const k of ["x", "y"]) if (!fin(spec[k])) te("fireflies " + k + " must be a finite number");
      for (const k of ["w", "h"]) if (!fin(spec[k]) || spec[k] < 0) te("fireflies " + k + " must be a number >= 0");
      const D = DEFAULTS.fireflies;
      const count = spec.count === undefined ? D.count : Number.isInteger(spec.count) && spec.count >= 0 && spec.count <= LIMITS.fireflies ? spec.count : te("fireflies count must be a whole number from 0 to " + LIMITS.fireflies);
      if (spec.fade !== undefined && !(isObj(spec.fade) && ["on", "off"].every((k) => spec.fade[k] === undefined || (Array.isArray(spec.fade[k]) && spec.fade[k].length === 2 && spec.fade[k].every(fin))) && (spec.fade.on || spec.fade.off))) te("fireflies fade must be { on: [hourStart, hourFull], off: [hourStart, hourDark] }");
      const sw = { fade: spec.fade ? { on: spec.fade.on ? spec.fade.on.slice() : null, off: spec.fade.off ? spec.fade.off.slice() : null } : null, x: spec.x, y: spec.y, w: spec.w, h: spec.h, color: parseColor(spec.color === undefined ? D.color : spec.color), size: opt(spec.size, "firefly size", D.size, 0, 32), glow: opt(spec.glow, "firefly glow", D.glow, 0, 64), light: opt(spec.light, "firefly light", D.light, 0, 256), flies: [] };
      const speed = opt(spec.speed, "firefly speed", D.speed, 0, 400);
      for (let i = 0; i < count; i++) sw.flies.push(makeFly(sw, speed));
      swarms.push(sw);
      return api;
    },
    /** A fan of god rays from a screen corner ("top-left", "top-right", "top", "left", "right"); sway 0..1 (1 = +-6 degrees). */
    godRays(spec) {
      if (spec !== undefined && !isObj(spec)) te("godRays({ corner, color, sway }) needs an object");
      const p = spec || {}, D = DEFAULTS.rays;
      const corner = p.corner === undefined ? "top-left" : CORNERS.includes(p.corner) ? p.corner : te("corner must be one of " + CORNERS.join(", "));
      const count = p.count === undefined ? D.count : Number.isInteger(p.count) && p.count >= 1 && p.count <= LIMITS.rays ? p.count : te("ray count must be a whole number from 1 to " + LIMITS.rays);
      const fan = { corner, color: parseColor(p.color === undefined ? D.color : p.color), sway: opt(p.sway, "sway", D.sway, 0, 1), strength: opt(p.strength, "ray strength", D.strength, 0, 1), rays: [] };
      for (let i = 0; i < count; i++) {
        const f = count === 1 ? 0.5 : i / (count - 1);
        fan.rays.push({ off: (f - 0.5) * D.spread + (random() - 0.5) * 4, near: D.near * (0.7 + 0.6 * random()), far: D.far * (0.7 + 0.6 * random()), period: 6 + 3 * random(), phase: random() * TAU, bperiod: 4 + 3 * random(), bphase: random() * TAU, base: 0 });
      }
      fans.push(fan);
      return api;
    },
    /** A highlight band that sweeps across the drawn pixels of a layer ({ layer }), a tag ({ group }) or a list ({ sprites }), one pass every `sweep` seconds. */
    shine(spec) {
      if (!isObj(spec)) te("shine({ layer | group | sprites, color, sweep }) needs an object");
      const D = DEFAULTS.shine, picks = ["layer", "group", "sprites"].filter((k) => spec[k] !== undefined);
      if (picks.length !== 1) te("shine needs exactly one of layer, group or sprites");
      if (spec.layer !== undefined && !fin(spec.layer)) te("shine layer must be a finite number");
      if (spec.group !== undefined && (typeof spec.group !== "string" || !spec.group)) te("shine group must be a non-empty string");
      if (spec.sprites !== undefined && (!Array.isArray(spec.sprites) || !spec.sprites.every((s) => s && typeof s === "object"))) te("shine sprites must be an array of sprites");
      if (shines.length >= LIMITS.shines) { report("too-many-shines", "more than " + LIMITS.shines + " shines; this one was dropped"); return api; }
      const sweep = spec.sweep === undefined ? D.sweep : fin(spec.sweep) && spec.sweep > 0 && spec.sweep <= 3600 ? spec.sweep : te("shine sweep must be seconds per pass, above 0");
      shines.push({ layer: spec.layer, group: spec.group, list: spec.sprites ? spec.sprites.slice() : null, color: parseColor(spec.color === undefined ? D.color : spec.color), sweep, width: opt(spec.width, "shine width", D.width, 1, 1024), tilt: opt(spec.tilt, "shine tilt", D.tilt, -80, 80), strength: opt(spec.strength, "shine strength", D.strength, 0, 1) });
      return api;
    },
    /** Tag a sprite into a group for shine({ group }). The sprite object is not written (tags live in the lighting). */
    tag(sprite, group) {
      if (!sprite || typeof sprite !== "object") te("tag(sprite, group) needs a sprite");
      if (typeof group !== "string" || !group) te("group must be a non-empty string");
      const set = tags.get(sprite) || new Set(); set.add(group); tags.set(sprite, set);
      return api;
    },
    untag(sprite, group) { const set = tags.get(sprite); if (set) { if (group === undefined) set.clear(); else set.delete(group); } return api; },
    /** Hand over (or swap) the sprite system: needed for shine({ layer }) / shine({ group }) and to follow its camera and shake. */
    use(sprites) { src = sprites === null ? null : checkSprites(sprites); return api; },
    /** Advance time by dt seconds (fireflies, ray sway, shine). Bad dt (NaN, negative, not a number) counts as 0 and is noted. */
    update(dt) {
      if (!fin(dt) || dt < 0) { report("bad-dt", "update(dt) got " + (typeof dt === "number" ? String(dt) : typeof dt) + "; counted as 0 (dt is seconds, >= 0)"); dt = 0; }
      time += dt;
      frames++;
      for (let i = lights.length - 1; i >= 0; i--) if (!live(lights[i].sprite)) lights.splice(i, 1);
      return api;
    },
    /** Draw the lighting over what is on the canvas (after sprites.draw(), before fx and HUD). Leaves the context as it found it. Returns the number of passes drawn. */
    draw() {
      const { W, H } = sizeOf();
      for (let i = lights.length - 1; i >= 0; i--) if (!live(lights[i].sprite)) lights.splice(i, 1);
      const T = time;
      const host = typeof ctx.getTransform === "function" ? ctx.getTransform() : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
      const hs = Math.sqrt(Math.abs(host.a * host.d - host.b * host.c)) || 1;
      const sh0 = worldShift();
      const toDev = (x, y) => { const X = x + sh0.x, Y = y + sh0.y; return { x: host.a * X + host.c * Y + host.e, y: host.b * X + host.d * Y + host.f }; };
      // 1. shine masks first, while the context still has the host's transform (the sprites draw the same way they just did)
      const masks = [];
      if (shines.length) {
        for (const sh of shines) {
          const M = scratch("mask" + shines.indexOf(sh), W, H);
          if (!M) break;
          if (captureMask(sh, M) > 0) masks.push({ sh, M });
        }
      }
      // what each light looks like this frame (device space)
      const L = [];
      for (const l of lights) {
        const s = l.sprite;
        if (!shown(s)) continue;
        const k = l.intensity * opac(s);
        if (!(k > 0) || !(l.radius > 0)) continue;
        const a = anchor(s), p = toDev(a.x + l.dx, a.y + l.dy);
        if (!fin(p.x) || !fin(p.y)) continue;
        L.push({ x: p.x, y: p.y, r: l.radius * hs, k, bloom: l.bloom, color: l.color });
      }
      const F = [];
      for (const sw of swarms) { const fd = fadeOf(sw); for (const f of sw.flies) { const q = flyAt(sw, f, T), p = toDev(q.x, q.y); if (fd !== 1) q.level *= fd; if (q.level > 0.001) F.push({ x: p.x, y: p.y, level: q.level, sw }); } }
      const R = [];
      for (const fan of fans) {
        const g = fanGeom(fan.corner, W, H), angs = rayAngles(fan, T), len = Math.hypot(W, H) * 1.3;
        fan.rays.forEach((r, i) => R.push({ x: g.x, y: g.y, ang: g.dir + r.off + (angs[i] - r.base), near: r.near, far: r.far, len, color: fan.color, k: fan.strength * (1 + 0.3 * fan.sway * Math.sin(TAU * T / r.bperiod + r.bphase)) }));
      }
      const radial = (g, x, y, r, c, a) => {
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, css(c, a)); gr.addColorStop(0.25, css(c, a * 0.85)); gr.addColorStop(0.5, css(c, a * 0.5)); gr.addColorStop(0.75, css(c, a * 0.18)); gr.addColorStop(1, css(c, 0));
        g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
      };
      const ray = (g, r, a, sc) => {
        g.save();
        g.translate(r.x * sc, r.y * sc); g.rotate(r.ang * Math.PI / 180); g.scale(sc, sc);
        const gr = g.createLinearGradient(0, 0, r.len, 0);
        gr.addColorStop(0, css(r.color, a)); gr.addColorStop(0.2, css(r.color, a)); gr.addColorStop(1, css(r.color, 0));
        g.fillStyle = gr;
        g.beginPath(); g.moveTo(0, -r.near / 2); g.lineTo(r.len, -r.far / 2); g.lineTo(r.len, r.far / 2); g.lineTo(0, r.near / 2); g.closePath(); g.fill();
        g.restore();
      };
      let passes = 0;
      ctx.save();
      try {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        if ("shadowBlur" in ctx) ctx.shadowBlur = 0;
        if ("filter" in ctx) ctx.filter = "none";
        // 2. ambient: a light map multiplied over the world; lights, rays and fireflies cut through it by adding to the map
        if (amb && amb.amount > 0 && world) {
          // v1.1 world mode: the map lives in world units and is composited through the host transform + camera shift
          const ls = lightScale, wmw = Math.max(1, Math.ceil(world.w * ls)), wmh = Math.max(1, Math.ceil(world.h * ls));
          const WM = scratch("map", wmw, wmh), wl = amb.level, wbase = "rgb(" + Math.round(wl.r * 255) + "," + Math.round(wl.g * 255) + "," + Math.round(wl.b * 255) + ")";
          if (WM) {
            const g = WM.g;
            g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
            g.fillStyle = wbase; g.fillRect(0, 0, wmw, wmh); g.globalCompositeOperation = "lighter";
            for (const l of lights) { const s = l.sprite; if (!shown(s)) continue; const wk = l.intensity * opac(s); if (!(wk > 0) || !(l.radius > 0)) continue; const wa = anchor(s); if (!fin(wa.x) || !fin(wa.y)) continue; radial(g, (wa.x + l.dx) * ls, (wa.y + l.dy) * ls, l.radius * ls, l.color, wk); }
            for (const sw of swarms) { const fd = fadeOf(sw); for (const f of sw.flies) { const q = flyAt(sw, f, T), lev = q.level * fd; if (lev > 0.001) radial(g, q.x * ls, q.y * ls, sw.light * ls, sw.color, 0.6 * lev); } }
            g.restore();
            ctx.setTransform(host.a, host.b, host.c, host.d, host.e + host.a * sh0.x + host.c * sh0.y, host.f + host.b * sh0.x + host.d * sh0.y);
            ctx.globalCompositeOperation = "multiply"; ctx.imageSmoothingEnabled = true;
            ctx.drawImage(WM.c, 0, 0, wmw, wmh, 0, 0, wmw / ls, wmh / ls);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
          } else { ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = wbase; ctx.fillRect(0, 0, W, H); }
          passes++;
        } else if (amb && amb.amount > 0) {
          const mw = Math.max(1, Math.ceil(W * lightScale)), mh = Math.max(1, Math.ceil(H * lightScale)), sc = mw / W;
          const Mp = scratch("map", mw, mh), lv = amb.level, base = "rgb(" + Math.round(lv.r * 255) + "," + Math.round(lv.g * 255) + "," + Math.round(lv.b * 255) + ")";
          if (Mp) {
            const g = Mp.g;
            g.save();
            g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
            g.fillStyle = base; g.fillRect(0, 0, mw, mh);
            g.globalCompositeOperation = "lighter";
            for (const l of L) radial(g, l.x * sc, l.y * sc, l.r * sc, l.color, l.k);
            for (const r of R) ray(g, r, r.k * DEFAULTS.rays.mapShare, sc);
            for (const f of F) radial(g, f.x * sc, f.y * sc, f.sw.light * hs * sc, f.sw.color, 0.6 * f.level);
            g.restore();
            ctx.globalCompositeOperation = "multiply";
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(Mp.c, 0, 0, mw, mh, 0, 0, W, H);
          } else {
            ctx.globalCompositeOperation = "multiply";
            ctx.fillStyle = base; ctx.fillRect(0, 0, W, H);
          }
          passes++;
        }
        // 3. light you can see: rays, warm bloom round each light, fireflies (additive, on top of the darkened world)
        ctx.globalCompositeOperation = "lighter";
        for (const r of R) ray(ctx, r, r.k, 1);
        for (const l of L) if (l.bloom > 0) radial(ctx, l.x, l.y, l.r * 0.6, l.color, l.bloom * l.k);
        for (const f of F) {
          radial(ctx, f.x, f.y, f.sw.glow * hs, f.sw.color, 0.55 * f.level);
          if (f.sw.size > 0) radial(ctx, f.x, f.y, f.sw.size * hs * 1.6, { r: 255, g: 255, b: 235, a: 1 }, f.level);
        }
        passes += R.length + L.length + F.length;
        // 4. shine: a tilted band, kept only where the targets' own pixels are, added on top
        for (const { sh, M } of masks) {
          const g = M.g, t = Math.tan(sh.tilt * Math.PI / 180), w = sh.width * hs, span = W + Math.abs(t) * H + 2 * w;
          const u = -w + (t < 0 ? t * H : 0) + bandPos(sh, T) * span;
          g.save();
          g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
          g.globalCompositeOperation = "source-in";
          const c = Math.cos(Math.atan(t)), gr = g.createLinearGradient(u - w / 2, 0, u - w / 2 + c * c * w, t * c * c * w);
          gr.addColorStop(0, css(sh.color, 0)); gr.addColorStop(0.5, css(sh.color, 1)); gr.addColorStop(1, css(sh.color, 0));
          g.fillStyle = gr; g.fillRect(0, 0, W, H);
          g.restore();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = sh.strength;
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(M.c, 0, 0, W, H, 0, 0, W, H);
          ctx.globalAlpha = 1;
          passes++;
        }
      } finally {
        ctx.restore();
      }
      return passes;
    },
    /** v1.1: hour of day 0..24 for fireflies with a fade (null = ignore fades). */
    timeOfDay(hour) { if (hour === null) { hourOfDay = null; return api; } if (!fin(hour)) te("timeOfDay(hour) needs a number of hours (0..24) or null"); hourOfDay = ((hour % 24) + 24) % 24; return api; },
    get world() { return world ? { w: world.w, h: world.h } : null; },
    /** Back to time 0: fireflies, sway and shine restart exactly where they began (same seed, same frames). */
    reset() { time = 0; frames = 0; return api; },
    /** Remove everything (ambient, lights, fireflies, rays, shines, tags stay with their sprites). */
    clear() { amb = null; lights.length = 0; swarms.length = 0; fans.length = 0; shines.length = 0; return api; },
    problems() { return problems.map((p) => ({ ...p })); },
    get time() { return time; },
    get size() { return lights.length; },
    /** What the lighting shows at the current time (world space), for tests and debugging. */
    state() {
      const { W, H } = sizeOf();
      return {
        time, frames, ambient: amb ? { color: amb.color, amount: amb.amount, level: { ...amb.level } } : null,
        lights: lights.map((l) => ({ sprite: l.sprite, on: shown(l.sprite), level: l.intensity * opac(l.sprite), at: anchor(l.sprite), radius: l.radius })),
        fireflies: swarms.map((sw) => { const fd = fadeOf(sw); return sw.flies.map((f) => { const q = flyAt(sw, f, time); if (fd !== 1) q.level *= fd; return q; }); }),
        rays: fans.map((fan) => { const g = fanGeom(fan.corner, W, H), a = rayAngles(fan, time); return { corner: fan.corner, from: { x: g.x, y: g.y }, angles: fan.rays.map((r, i) => g.dir + r.off + (a[i] - r.base)) }; }),
        shines: shines.map((sh) => ({ pass: bandPos(sh, time), targets: targetsOf(sh).filter(shown).length })),
        sprites: !!src,
        map: canv.map ? { w: canv.map.c.width, h: canv.map.c.height } : null
      };
    }
  };
  return api;
}

// ---- v1.1 additions (pure) ----------------------------------------------------------------------------------------------------
const smooth01 = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u);
/** Firefly level 0..1 at an hour of day: ramps up across fade.on = [start, full] (dusk) and down across fade.off = [start, dark] (dawn); wraps midnight. */
export function fireflyFade(hour, fade) {
  const h = ((hour % 24) + 24) % 24, f = fade || {};
  const since = (a) => (((h - a) % 24) + 24) % 24;
  let up = 1, down = 1;
  if (f.on) { const span = (((f.on[1] - f.on[0]) % 24) + 24) % 24 || 1e-9; up = smooth01(since(f.on[0]) / span); }
  if (f.off) { const span = (((f.off[1] - f.off[0]) % 24) + 24) % 24 || 1e-9; down = 1 - smooth01(since(f.off[0]) / span); }
  if (f.on && f.off) { // night window: from on-start to off-end; daytime between off-end and on-start = 0
    const dayLen = (((f.on[0] - f.off[1]) % 24) + 24) % 24, inDay = since(f.off[1]) < dayLen;
    if (inDay) return 0;
    return since(f.on[0]) <= since(f.off[0]) ? up : down;
  }
  if (f.on) return since(f.on[0]) > 12 ? 0 : up; // on only: dark in the 12 h before dusk starts
  return down;
}
/** FTK's tile hash (world-render.js hash2), 0..1. */
export function hash01(x, y, s = 0) { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
/**
 * createOrbitFireflies({ count = 40, seed = 99, rMin = 120, rSpan = 900, wanderX = 30, wanderY = 20, glow = 5 }) -> swarm drawn in SCREEN space
 * around a world point (a campfire). draw(ctx, { cam: { x, y, zoom }, w, h, center: { x, y }, t, level, n }) issues FTK's exact calls.
 */
export function createOrbitFireflies(spec) {
  if (spec !== undefined && !isObj(spec)) te("createOrbitFireflies(spec) needs an object");
  const p = spec || {}, count = p.count === undefined ? 40 : Number.isInteger(p.count) && p.count >= 0 && p.count <= LIMITS.fireflies ? p.count : te("orbit count must be 0.." + LIMITS.fireflies);
  const seed = p.seed === undefined ? 99 : p.seed | 0, rMin = p.rMin === undefined ? 120 : p.rMin, rSpan = p.rSpan === undefined ? 900 : p.rSpan;
  const wx = p.wanderX === undefined ? 30 : p.wanderX, wy = p.wanderY === undefined ? 20 : p.wanderY, gl = p.glow === undefined ? 5 : p.glow;
  const flies = [];
  for (let i = 0; i < count; i++) flies.push({ a: hash01(i, 1, seed) * 6.283, r: rMin + hash01(i, 2, seed) * rSpan, s: 0.05 + hash01(i, 3, seed) * 0.1, p: hash01(i, 4, seed) * 6.283, h: hash01(i, 5, seed) });
  const at = (q, c, T2) => { const a = q.a + T2 * q.s; return { x: c.x + Math.cos(a) * q.r + Math.sin(T2 * 0.7 + q.p) * wx, y: c.y + Math.sin(a * 1.3) * q.r * 0.6 + Math.cos(T2 * 0.9 + q.p) * wy }; };
  return {
    count, flies: () => flies.map((q) => ({ ...q })),
    /** World positions and blink levels at time t for a level 0..1. */
    state(center, t, level) { return flies.map((q) => { const w = at(q, center, t); return { x: w.x, y: w.y, level: Math.max(0, Math.sin(t * (1.4 + q.h) + q.p)) * level }; }); },
    /** Draws the visible fireflies (screen space, additive). Leaves globalCompositeOperation "lighter" (as FTK's post() did). Returns the number drawn. */
    draw(ctx, v) {
      const cam = v.cam, VW = v.w, VH = v.h, fire = v.center, T2 = v.t, lvl = v.level, n = v.n === undefined ? flies.length : Math.min(v.n, flies.length);
      if (!(lvl > 0.05)) return 0;
      ctx.globalCompositeOperation = "lighter"; let drawn = 0;
      for (let i = 0; i < n; i++) { const q = flies[i], a = q.a + T2 * q.s, x = (fire.x + Math.cos(a) * q.r + Math.sin(T2 * 0.7 + q.p) * wx - cam.x) * cam.zoom + VW / 2, y = (fire.y + Math.sin(a * 1.3) * q.r * 0.6 + Math.cos(T2 * 0.9 + q.p) * wy - cam.y) * cam.zoom + VH / 2;
        if (x < -20 || x > VW + 20 || y < -20 || y > VH + 20) continue; const bl = Math.max(0, Math.sin(T2 * (1.4 + q.h) + q.p)) * lvl; if (bl < 0.05) continue;
        const gr = ctx.createRadialGradient(x, y, 0, x, y, gl); gr.addColorStop(0, "rgba(255,240,140," + bl + ")"); gr.addColorStop(0.4, "rgba(255,210,80," + bl * 0.45 + ")"); gr.addColorStop(1, "rgba(255,200,60,0)"); ctx.globalAlpha = 1; ctx.fillStyle = gr; ctx.fillRect(x - gl, y - gl, gl * 2, gl * 2); drawn++; }
      return drawn;
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// v1.2 Ambient World Look (FTK engine-map A1). Appended below the frozen v1.1 body, which is unchanged except the VERSION line.
/**
 * dayLook(f) -> { dusk, night, warm, amb, ambColor, rim, flies } for a day fraction f in 0..1 (0 = 06:00, 1 = 22:00).
 * The numbers are FTK's (stubs/world-look.js). Pure.
 */
export function dayLook(f) { const k = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));
  const dusk = Math.max(0, Math.min(1, (f - 0.66) / 0.16)), night = Math.max(0, Math.min(1, (f - 0.84) / 0.12)), morn = Math.max(0, 1 - f / 0.08);
  return { dusk, night, warm: k(0.2, 0.32, (f - 0.4) / 0.26) * (1 - dusk), amb: Math.min(0.85, dusk * 0.68 + night * 0.15 + morn * 0.15), ambColor: night > 0.5 ? "#141c48" : "#22306e", rim: k(0.55, 1, (f - 0.4) / 0.3) * (1 - night * 0.7), flies: dusk }; }
/**
 * createWorldLook(spec) -> ambient world look for a top-down world drawn in world space.
 * spec: { createCanvas(w, h), view: { w, h } (screen px), world: { w, h } (world px),
 *         water: { texture, mask, foam, scale } (Level Format v1.1 Terrain Painter masks: mask = TM water mask, foam = TM.foam(mask), scale = HS),
 *         isWater(x, y), printable(x, y) (world px -> boolean), rng (a () => 0..1 function) or seed (default 1), cloudSeed (default 5),
 *         orbit (optional createOrbitFireflies swarm, drawn in post) }
 * Methods: under(ctx, view, hw, hh, T2, dt, hi, walker) water shimmer + foam, ripples, fading footprints (under the sprites);
 *          over(ctx, view, hw, hh, T2, hi, L) cloud shadows + wind bands (over the sprites, High only);
 *          post(ctx, cam, T2, q, f, fire) day/night colour grade + vignette (+ orbit fireflies) in screen space, returns dayLook(f);
 *          ripple(x, y), state(), reset(). Deterministic from the rng/seed and the T2/dt you pass. No clock, no Math.random.
 */
export function createWorldLook(spec) {
  if (!isObj(spec)) te("createWorldLook(spec) needs an object");
  const mk = typeof spec.createCanvas === "function" ? spec.createCanvas : te("createWorldLook needs createCanvas(w, h)");
  const pos = (v, n) => (typeof v === "number" && v > 0 && Number.isFinite(v) ? v : te("createWorldLook " + n + " must be a positive number"));
  const VW = pos(spec.view && spec.view.w, "view.w"), VH = pos(spec.view && spec.view.h, "view.h"), W = pos(spec.world && spec.world.w, "world.w"), H = pos(spec.world && spec.world.h, "world.h");
  const wat = spec.water === undefined ? {} : isObj(spec.water) ? spec.water : te("createWorldLook water must be an object");
  const HS = wat.scale === undefined ? 1 : pos(wat.scale, "water.scale"), tex = wat.texture || null, wmask = wat.mask || null, foam = wat.foam || null;
  const R = typeof spec.rng === "function" ? spec.rng : rng(spec.seed === undefined ? 1 : spec.seed);
  const isWater = typeof spec.isWater === "function" ? spec.isWater : () => false, printable = typeof spec.printable === "function" ? spec.printable : () => false;
  const cs = spec.cloudSeed === undefined ? 5 : spec.cloudSeed | 0, orbit = spec.orbit || null;
  // cloud shadow texture (tileable soft blobs) + wind band texture + vignette (same canvases and calls as FTK's stub)
  const cloud = mk(512, 512), cz = cloud.getContext("2d"); for (let i = 0; i < 7; i++) { const x = hash01(i, 1, cs) * 512, y = hash01(i, 2, cs) * 512, r = 60 + hash01(i, 3, cs) * 80; for (const [dx, dy] of [[0, 0], [512, 0], [-512, 0], [0, 512], [0, -512]]) { const g2 = cz.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r * 1.8); g2.addColorStop(0, "rgba(40,50,80,.55)"); g2.addColorStop(1, "rgba(40,50,80,0)"); cz.fillStyle = g2; cz.fillRect(x + dx - r * 2, y + dy - r * 2, r * 4, r * 4); } }
  const wind = mk(256, 256), wz = wind.getContext("2d"); for (let i = 0; i < 3; i++) { const g2 = wz.createLinearGradient(0, i * 85, 0, i * 85 + 40); g2.addColorStop(0, "rgba(255,255,220,0)"); g2.addColorStop(0.5, "rgba(255,255,220,.55)"); g2.addColorStop(1, "rgba(255,255,220,0)"); wz.fillStyle = g2; wz.fillRect(0, i * 85, 256, 40); }
  const vig = mk(VW, VH), vz = vig.getContext("2d"), vg = vz.createRadialGradient(VW / 2, VH / 2, VH * 0.35, VW / 2, VH / 2, VW * 0.72); vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(40,20,0,.42)"); vz.fillStyle = vg; vz.fillRect(0, 0, VW, VH);
  const shim = mk(VW, VH), sx = shim.getContext("2d");
  const ripples = [], prints = []; let printT = 0, lastStep = 0;
  function under(ctx, view, hw, hh, T2, dt, hi, walker) {
    const m0 = ctx.getTransform(), gx0 = Math.max(0, Math.floor(view.x0)), gy0 = Math.max(0, Math.floor(view.y0)), gw = Math.min(W, Math.ceil(view.x1)) - gx0, gh = Math.min(H, Math.ceil(view.y1)) - gy0;
    // water shimmer (the texture drifts, clipped to the water mask, screen-composited) + foam band
    if (tex && wmask) { sx.setTransform(m0); sx.clearRect(view.x0, view.y0, hw * 2, hh * 2); sx.save(); sx.translate((T2 * 9) % 256, (T2 * 5) % 256); sx.fillStyle = sx.createPattern(tex, "repeat"); sx.fillRect(view.x0 - 256, view.y0 - 256, hw * 2 + 512, hh * 2 + 512); sx.restore();
      sx.globalCompositeOperation = "destination-in"; sx.drawImage(wmask, gx0 / HS, gy0 / HS, gw / HS, gh / HS, gx0, gy0, gw, gh); sx.globalCompositeOperation = "source-over";
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = hi ? 0.26 + Math.sin(T2 * 1.7) * 0.05 : 0.2; ctx.globalCompositeOperation = "screen"; ctx.drawImage(shim, 0, 0); ctx.restore(); }
    if (foam) { ctx.save(); ctx.globalAlpha = 0.45 + Math.sin(T2 * 2.2) * 0.2; ctx.drawImage(foam, gx0 / HS, gy0 / HS, gw / HS, gh / HS, gx0 + Math.sin(T2 * 1.3) * 1.5, gy0, gw, gh); ctx.restore(); }
    // ripples (1.6 s rings) + seeded spawns on water
    for (let i = ripples.length - 1; i >= 0; i--) { const r = ripples[i]; r.t += dt; if (r.t > 1.6) { ripples.splice(i, 1); continue; } ctx.strokeStyle = "rgba(235,250,255," + (0.6 * (1 - r.t / 1.6)) + ")"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(r.x, r.y, 4 + r.t * 16, (4 + r.t * 16) * 0.4, 0, 0, 6.283); ctx.stroke(); }
    if (R() < dt * 2) { const x = view.x0 + R() * hw * 2, y = view.y0 + R() * hh * 2; if (isWater(x, y)) ripples.push({ x, y, t: 0 }); }
    // footprints (fade over 40 s, at most 220)
    for (let i = prints.length - 1; i >= 0; i--) { const p = prints[i]; p.t += dt; if (p.t > 40) { prints.splice(i, 1); continue; } if (p.x < view.x0 || p.x > view.x1 || p.y < view.y0 || p.y > view.y1) continue; ctx.fillStyle = "rgba(70,40,14," + (0.3 * (1 - p.t / 40)) + ")"; ctx.beginPath(); ctx.ellipse(p.x, p.y, 3, 1.8, 0, 0, 6.283); ctx.fill(); }
    if (walker && walker.walking) { printT += dt; if (printT > 0.22) { printT = 0; lastStep ^= 1; if (printable(walker.x, walker.y)) { prints.push({ x: walker.x + (lastStep ? 4 : -4), y: walker.y + 1, t: 0 }); if (prints.length > 220) prints.shift(); } } }
  }
  function over(ctx, view, hw, hh, T2, hi, L) {
    if (!hi) return;
    const fade = 1 - (L && L.dusk ? L.dusk : 0);
    ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.globalAlpha = 0.22 * fade; ctx.translate(T2 * 14, T2 * 6); ctx.fillStyle = ctx.createPattern(cloud, "repeat"); ctx.fillRect(view.x0 - T2 * 14, view.y0 - T2 * 6, hw * 2, hh * 2); ctx.restore();
    ctx.save(); ctx.globalCompositeOperation = "soft-light"; ctx.globalAlpha = 0.22 * fade; ctx.translate(T2 * 60, T2 * 25); ctx.fillStyle = ctx.createPattern(wind, "repeat"); ctx.fillRect(view.x0 - T2 * 60, view.y0 - T2 * 25, hw * 2, hh * 2); ctx.restore();
  }
  function post(ctx, cam, T2, q, f, fire) { const hi = q === "high", L = dayLook(f);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (L.warm > 0) { ctx.globalCompositeOperation = "soft-light"; ctx.globalAlpha = L.warm; ctx.fillStyle = "#ffb04a"; ctx.fillRect(0, 0, VW, VH);
      if (hi) { const sg = ctx.createLinearGradient(0, 0, VW * 0.8, VH * 1.1); sg.addColorStop(0, "rgba(255,240,190,.9)"); sg.addColorStop(0.45, "rgba(128,128,128,0)"); sg.addColorStop(1, "rgba(20,30,10,.8)"); ctx.globalCompositeOperation = "soft-light"; ctx.globalAlpha = (1 - L.dusk) * 0.45; ctx.fillStyle = sg; ctx.fillRect(0, 0, VW, VH); } }
    if (L.dusk > 0) { const gr = ctx.createLinearGradient(0, 0, 0, VH); gr.addColorStop(0, "rgba(255,140,70," + 0.3 * L.dusk * (1 - L.night) + ")"); gr.addColorStop(1, "rgba(255,140,70,0)"); ctx.globalCompositeOperation = "soft-light"; ctx.globalAlpha = 1; ctx.fillStyle = gr; ctx.fillRect(0, 0, VW, VH * 0.5); }
    ctx.globalCompositeOperation = "multiply"; ctx.globalAlpha = hi ? 0.9 : 0.6; ctx.drawImage(vig, 0, 0);
    if (orbit) orbit.draw(ctx, { cam, w: VW, h: VH, center: fire, t: T2, level: L.flies, n: hi ? 40 : 16 });
    ctx.restore(); return L; }
  return { under, over, post, dayLook, ripple: (x, y) => { ripples.push({ x, y, t: 0 }); }, state: () => ({ ripples: ripples.length, prints: prints.length, printT, lastStep }),
    reset: () => { ripples.length = 0; prints.length = 0; printT = 0; lastStep = 0; }, textures: { cloud, wind, vig, shim } };
}

export default { createLighting, parseColor, ambientLevel, blinkLevel, rng, NAME, VERSION, DEFAULTS, LIMITS, CORNERS, fireflyFade, hash01, createOrbitFireflies, dayLook, createWorldLook };
