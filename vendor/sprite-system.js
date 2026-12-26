/**
 * 2D Sprite System v2.1 (0.2.1-proposed; v2 body + y-sort, occlusion fade, wind sway + rustle, cast shadow, rim light). Generic drop-in brick for browser canvas games.
 * Loads sprite sheets made by Sprite Maker v1 (PNG + frame JSON), draws sprites at their anchor, plays frame clips,
 * flips, sorts by layer and shakes the screen (all of v1, unchanged), and adds per-sprite effects: tint, glow, fade
 * (alpha + timed fades), rotate around a pivot, scale. Zero imports. Look Mode: a sprite with no effects draws exactly
 * the v1 pixels (whole-pixel copies of the sheet, image smoothing off, no recolour); effects apply only when asked.
 * Status PROPOSED, not DONE.
 */

export const NAME = "sprite-system";
export const VERSION = "0.2.0-proposed"; // kept: the sealed v2 suite pins it (K-NAME); v2.1 is the RELEASE below
/** v2.1 release (0.2.1-proposed): v2 + y-sort, occlusion fade, wind sway + rustle, cast shadow, rim light. */
export const RELEASE = "0.2.5-proposed";
/** Effect limits: glow size in px, glow strength (passes), and fades waiting in one sprite's queue. */
export const EFFECT_LIMITS = Object.freeze({ glowMax: 64, strengthMax: 4, fadeQueue: 32 });
export const DEFAULTS = Object.freeze({ fps: 12, seed: 1, smoothing: false, pixelSnap: true });

export class SpriteSystemError extends Error {
  constructor(code, message) { super(message); this.name = "SpriteSystemError"; this.code = code; }
}

const te = (m) => { throw new TypeError("sprite-system: " + m); };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const EPS = 1e-9;
const unit = (v, what) => { if (!fin(v) || v < 0 || v > 1) te(what + " must be a number from 0 to 1"); return v; };
const num = (v, what) => { if (!fin(v)) te(what + " must be a finite number"); return v; };

/** Colour -> { r, g, b, a } (0-255 whole numbers, a 0-1). Takes "#rgb", "#rgba", "#rrggbb", "#rrggbbaa", "rgb(r, g, b)", [r, g, b, a?] or { r, g, b, a? }. */
export function parseColor(c) {
  let r, g, b, a = 1, m;
  if (typeof c === "string") {
    const s = c.trim();
    if ((m = /^#([0-9a-f]{3,4})$/i.exec(s))) {
      const h = m[1].split("").map((d) => parseInt(d + d, 16));
      [r, g, b] = h; if (h.length === 4) a = h[3] / 255;
    } else if ((m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s))) {
      r = parseInt(m[1].slice(0, 2), 16); g = parseInt(m[1].slice(2, 4), 16); b = parseInt(m[1].slice(4, 6), 16);
      if (m[2]) a = parseInt(m[2], 16) / 255;
    } else if ((m = /^rgb\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)$/i.exec(s))) {
      r = +m[1]; g = +m[2]; b = +m[3];
    } else te("colour \"" + c + "\" is not #rgb, #rrggbb, #rrggbbaa or rgb(r, g, b)");
  } else if (Array.isArray(c) && c.length >= 3) { [r, g, b] = c; if (c[3] !== undefined) a = c[3]; }
  else if (isObj(c)) { ({ r, g, b } = c); if (c.a !== undefined) a = c.a; }
  else te("colour must be a string, [r, g, b] or { r, g, b }");
  for (const v of [r, g, b]) if (!fin(v) || v < 0 || v > 255) te("colour channels must be numbers from 0 to 255");
  if (!fin(a) || a < 0 || a > 1) te("colour alpha must be a number from 0 to 1");
  return { r: Math.round(r), g: Math.round(g), b: Math.round(b), a };
}

/** Sheet name from a PNG path or URL: the basename without query, hash or extension ("./sprites/parrot.png" -> "parrot"). */
export function sheetName(png) {
  let s = String(png).split(/[?#]/)[0];
  s = s.slice(Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\")) + 1);
  const dot = s.lastIndexOf(".");
  return dot > 0 ? s.slice(0, dot) : s;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Parse Animation System v1 clip text: "clip NAME sheet S fps N loop|once|pingpong" then "frames i j k". */
export function parseClips(text) {
  const out = {};
  let cur = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const w = raw.trim().split(/\s+/).filter(Boolean);
    if (!w.length || w[0].startsWith("#")) continue;
    if (w[0] === "clip" && w[1]) {
      cur = { name: w[1], frames: [], fps: undefined, mode: "loop" };
      for (let i = 2; i < w.length; i++) {
        if (w[i] === "fps" && fin(+w[i + 1]) && +w[i + 1] > 0) { cur.fps = +w[i + 1]; i++; }
        else if (w[i] === "sheet") i++;
        else if (w[i] === "loop" || w[i] === "once" || w[i] === "pingpong") cur.mode = w[i];
      }
      out[cur.name] = cur;
    } else if (w[0] === "frames" && cur) {
      for (const v of w.slice(1)) if (/^\d+$/.test(v)) cur.frames.push(+v);
    }
  }
  return out;
}

/** Normalise a sheet's frames and clips from Sprite Maker JSON. Throws a reason string on bad data. */
function readSheet(json, img) {
  if (!isObj(json)) throw "frame JSON is not an object";
  if (!img || (typeof img !== "object" && typeof img !== "function")) throw "the image loader gave no image";
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  if (!fin(W) || !fin(H) || W <= 0 || H <= 0) throw "image has no size";
  if (!Array.isArray(json.frames) || !json.frames.length) throw "frame JSON has no frames";
  const frames = json.frames.map((f, i) => {
    if (!isObj(f)) throw "frame " + i + " is not an object";
    const sx = f.sx ?? f.x, sy = f.sy ?? f.y, sw = f.sw ?? f.w, sh = f.sh ?? f.h;
    if (![sx, sy, sw, sh].every((v) => Number.isInteger(v)) || sw <= 0 || sh <= 0) throw "frame " + i + " has no whole-pixel rect";
    if (sx < 0 || sy < 0 || sx + sw > W || sy + sh > H) throw "frame " + i + " lies outside the " + W + "x" + H + " image";
    let trim = { x: 0, y: 0, w: sw, h: sh };
    if (isObj(f.trim) && [f.trim.x, f.trim.y, f.trim.w, f.trim.h].every(Number.isInteger)) {
      const t = f.trim;
      if (t.x < 0 || t.y < 0 || t.w < 0 || t.h < 0 || t.x + t.w > sw || t.y + t.h > sh) throw "frame " + i + " trim lies outside its cell";
      trim = { x: t.x, y: t.y, w: t.w, h: t.h };
    }
    const anchor = isObj(f.anchor) && fin(f.anchor.x) && fin(f.anchor.y) ? { x: f.anchor.x, y: f.anchor.y } : { x: 0, y: 0 };
    return { index: i, name: typeof f.name === "string" ? f.name : String(i), sx, sy, sw, sh, trim, anchor };
  });
  const n = frames.length, clips = {};
  const fix = (c, name) => {
    const fr = (Array.isArray(c.frames) ? c.frames : []).filter((k) => Number.isInteger(k) && k >= 0 && k < n);
    if (!fr.length) return;
    const mode = c.mode === "once" || c.loop === false ? "once" : c.mode === "pingpong" ? "pingpong" : "loop";
    clips[name] = { name, frames: fr, fps: fin(c.fps) && c.fps > 0 ? c.fps : undefined, mode };
  };
  // 1. clips grouped from frame names: "flap-1", "flap-2" -> "flap" (lowest priority)
  const groups = {};
  for (const f of frames) {
    const m = /^(.*?)[-_ ]?\d+$/.exec(f.name);
    if (m && m[1]) (groups[m[1]] = groups[m[1]] || []).push(f.index);
  }
  for (const g of Object.keys(groups)) fix({ frames: groups[g] }, g);
  // 2. Animation System v1 clip text written by Sprite Maker ("clip" string or "clips" text)
  for (const txt of [json.clip, typeof json.clips === "string" ? json.clips : null]) {
    if (typeof txt === "string") { const p = parseClips(txt); for (const k of Object.keys(p)) fix(p[k], k); }
  }
  // 3. explicit JSON clips (highest priority): { flap: { frames: [0,1,2], fps: 10, loop: true } } or an array with names
  if (Array.isArray(json.clips)) { for (const c of json.clips) if (isObj(c) && typeof c.name === "string") fix(c, c.name); }
  else if (isObj(json.clips)) for (const k of Object.keys(json.clips)) if (isObj(json.clips[k])) fix(json.clips[k], k);
  return { frames, clips, width: W, height: H };
}

function defaultLoadJSON(url) {
  if (typeof fetch !== "function") return Promise.reject(new Error("no fetch() to load " + url + " (pass loadJSON)"));
  return fetch(url).then((r) => { if (r && r.ok === false) throw new Error("HTTP " + r.status + " for " + url); return r.json(); });
}
function defaultLoadImage(url) {
  if (typeof Image === "function") {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("could not load image " + url));
      img.src = url;
    });
  }
  if (typeof createImageBitmap === "function" && typeof fetch === "function") {
    return fetch(url).then((r) => { if (r && r.ok === false) throw new Error("HTTP " + r.status + " for " + url); return r.blob(); }).then((b) => createImageBitmap(b));
  }
  return Promise.reject(new Error("no Image or createImageBitmap to load " + url + " (pass loadImage)"));
}

/**
 * createSprites(ctx, options?) -> sprite system bound to one 2D canvas context.
 * options: { seed, smoothing, pixelSnap, loadImage(url), loadJSON(url), createCanvas(w, h) }. Instances share nothing.
 * createCanvas is only used by tint and glow (an off-screen canvas); default OffscreenCanvas or a document canvas.
 */
export function createSprites(ctx, options) {
  if (!ctx || typeof ctx.drawImage !== "function") te("createSprites(ctx) needs a 2D canvas context (with drawImage)");
  if (options !== undefined && !isObj(options)) te("options must be an object");
  const o = { ...DEFAULTS, ...(options || {}) };
  if (!fin(o.seed)) te("seed must be a number");
  const loadImage = typeof o.loadImage === "function" ? o.loadImage : defaultLoadImage;
  const loadJSON = typeof o.loadJSON === "function" ? o.loadJSON : defaultLoadJSON;
  const random = rng(o.seed);
  if (o.sortBy !== undefined && o.sortBy !== "layer" && o.sortBy !== "y") te('sortBy must be "layer" or "y"');
  if (o.sun !== undefined && (!isObj(o.sun) || !fin(o.sun.c) || !fin(o.sun.d))) te("sun must be { c, d } (shadow shear: height h -> (-c*h, -d*h))");
  const sortY = o.sortBy === "y", sun = o.sun ? { c: o.sun.c, d: o.sun.d } : SUN;
  let clock = 0;                 // v2.1: seconds of update() time, drives wind sway and rustle
  const silCache = new Map(), rimCache = new Map(), cacheBuilds = { silhouettes: 0, rims: 0 };

  const sheets = new Map();      // name -> sheet
  const installed = new Map();   // name -> token of the newest load that succeeded (an older one finishing later is dropped)
  let list = [];                 // live sprites, insertion order
  let order = null;              // cached draw order (null = must re-sort)
  let seq = 0, tokens = 0;
  const shakes = [];             // { amp, dur, t }
  const off = { x: 0, y: 0 };    // current shake offset (draw time only)
  const camera = { x: 0, y: 0 };
  const scratch = [null, null];  // off-screen canvases for tint (0) and glow (1); never shared between instances
  const pending = [];            // finished fades whose callback waits for the next update(): { s, cb }
  const problems = [];
  const seen = new Set();
  const report = (code, message, extra) => {
    const key = code + "|" + message;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push({ code, message, ...(extra || {}) });
  };

  function resolveClip(s) {
    const a = s._anim, sh = sheets.get(s.sheet);
    if (!a || !sh) return;
    let c = sh.clips[a.name];
    if (!c) {
      report("unknown-clip", "sheet \"" + s.sheet + "\" has no clip \"" + a.name + "\"; playing all frames", { sheet: s.sheet, clip: a.name });
      c = { name: a.name, frames: sh.frames.map((f) => f.index), fps: undefined, mode: "loop" };
    }
    let frames = c.frames.slice();
    let mode = a.loop === undefined ? c.mode : a.loop ? (c.mode === "pingpong" ? "pingpong" : "loop") : "once";
    if (mode === "pingpong" && frames.length > 2) frames = frames.concat(frames.slice(1, -1).reverse());
    a.frames = frames;
    a.mode = mode === "once" ? "once" : "loop";
    a.fps = a.fpsOpt !== undefined ? a.fpsOpt : c.fps !== undefined ? c.fps : DEFAULTS.fps;
    a.ready = true;
    if (a.ft >= a.frames.length && a.mode === "loop") a.ft %= a.frames.length;
  }

  function frameOf(s) {
    const sh = sheets.get(s.sheet);
    if (!sh) return null;
    const a = s._anim;
    let k = s._frame;
    if (a && a.ready) {
      const n = a.frames.length;
      let i = Math.floor(a.ft + EPS);
      i = a.mode === "loop" ? i % n : Math.min(i, n - 1);
      k = a.frames[i];
    }
    return sh.frames[k] || sh.frames[0];
  }

  // ---- effects (v2) ----------------------------------------------------------------------------------------------
  const rgb = (c) => "rgb(" + c.r + "," + c.g + "," + c.b + ")";

  /** The device-space point the sprite rotates and scales around: the pivot fraction of the whole frame cell, attached to the art (mirrored with it when flipped). */
  function pivotPoint(s, f, X, Y) {
    return { x: s._flip ? X + f.anchor.x - s._px * f.sw : X - f.anchor.x + s._px * f.sw, y: Y - f.anchor.y + s._py * f.sh };
  }

  function makeCanvas(w, h) {
    try {
      if (typeof o.createCanvas === "function") return o.createCanvas(w, h);
      if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
      if (typeof document !== "undefined" && document && typeof document.createElement === "function") { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
    } catch (e) { /* no canvas: reported by the caller */ }
    return null;
  }

  /** Off-screen canvas i (0 tint, 1 glow), grown when too small. Returns { c, g } or null. */
  function getScratch(i, w, h) {
    let c = scratch[i];
    if (!c || c.width < w || c.height < h) {
      c = makeCanvas(Math.max(w, c ? c.width : 0), Math.max(h, c ? c.height : 0));
      if (!c || typeof c.getContext !== "function") return null;
      scratch[i] = c;
    }
    const g = c.getContext("2d");
    return g ? { c, g } : null;
  }

  /** Tint and glow are painted once into an off-screen layer at sheet resolution; the layer is then drawn like plain art. Returns null when no canvas can be made. */
  function buildLayer(s, sh, f) {
    const t = f.trim, pad = s._glow ? Math.ceil(s._glow.size * 1.5) + 2 : 0, w = t.w + 2 * pad, h = t.h + 2 * pad;
    const A = getScratch(0, w, h);
    if (!A) return null;
    const g = A.g;
    g.save();
    try {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; g.imageSmoothingEnabled = false;
      g.shadowBlur = 0; g.shadowOffsetX = 0; g.shadowOffsetY = 0; g.shadowColor = "rgba(0,0,0,0)";
      g.clearRect(0, 0, w, h);
      g.drawImage(sh.image, f.sx + t.x, f.sy + t.y, t.w, t.h, pad, pad, t.w, t.h);
      if (s._tint) {
        g.globalCompositeOperation = "source-atop"; g.globalAlpha = s._tint.k; g.fillStyle = rgb(s._tint);
        g.fillRect(pad, pad, t.w, t.h);
      }
    } finally { g.restore(); }
    if (!s._glow) return { canvas: A.c, w, h, pad };
    const B = getScratch(1, w, h);
    if (!B) return null;
    const k = B.g, gl = s._glow, passes = Math.max(1, Math.ceil(gl.strength - 0.001)), OFF = Math.max(B.c.width, A.c.width) + 64;
    k.save();
    try {
      k.setTransform(1, 0, 0, 1, 0, 0);
      k.globalAlpha = 1; k.globalCompositeOperation = "source-over"; k.imageSmoothingEnabled = false;
      k.clearRect(0, 0, w, h);
      // halo: the art is drawn far off-canvas and only its blurred shadow lands here, once per strength pass
      k.shadowBlur = gl.size; k.shadowOffsetX = OFF; k.shadowOffsetY = 0;
      for (let i = 0; i < passes; i++) {
        k.shadowColor = "rgba(" + gl.r + "," + gl.g + "," + gl.b + "," + (gl.a * (i < passes - 1 ? 1 : Math.min(1, gl.strength - (passes - 1)))).toFixed(3) + ")";
        k.drawImage(A.c, 0, 0, w, h, -OFF, 0, w, h);
      }
      k.shadowBlur = 0; k.shadowOffsetX = 0; k.shadowColor = "rgba(0,0,0,0)";
      k.drawImage(A.c, 0, 0, w, h, 0, 0, w, h);   // the art itself, once, on top of its halo
    } finally { k.restore(); }
    return { canvas: B.c, w, h, pad };
  }

  /** Draw one sprite's art with its top-left at (dx, dy) in the current transform: plain, tinted and/or with a halo. */
  function drawArt(s, sh, f, dx, dy) {
    const t = f.trim;
    if (s._tint || s._glow) {
      const lay = buildLayer(s, sh, f);
      if (lay) { ctx.drawImage(lay.canvas, 0, 0, lay.w, lay.h, dx - lay.pad, dy - lay.pad, lay.w, lay.h); return; }
      report("no-scratch-canvas", "tint and glow need an off-screen canvas (pass createCanvas in the options); drawing without them");
    }
    ctx.drawImage(sh.image, f.sx + t.x, f.sy + t.y, t.w, t.h, dx, dy, t.w, t.h);
  }

  /** A sprite with effects: opacity (alpha x fade), then rotate / scale around the pivot (flip stays the v1 mirror about the anchor), then tint, then glow. */
  function drawFx(s, sh, f, X, Y) {
    const op = s._alpha * s._fade, sx = s._sx, sy = s._sy;
    if (!(op > 0) || sx === 0 || sy === 0) return false;
    const t = f.trim, a = f.anchor, ang = s._angle % 360, P = pivotPoint(s, f, X, Y);
    const base = typeof ctx.globalAlpha === "number" ? ctx.globalAlpha : 1;
    ctx.save();
    try {
      if (ang !== 0 || sx !== 1 || sy !== 1) {
        ctx.translate(P.x, P.y);
        if (ang !== 0) ctx.rotate(ang * Math.PI / 180);
        if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
        ctx.translate(-P.x, -P.y);
      }
      if (op !== 1) ctx.globalAlpha = base * op;
      if (!s._flip) {
        drawArt(s, sh, f, X - a.x + t.x, Y - a.y + t.y);
      } else {
        ctx.translate(X, Y);
        ctx.scale(-1, 1);
        drawArt(s, sh, f, t.x - a.x, t.y - a.y);
      }
    } finally {
      ctx.restore();
    }
    return true;
  }

  /** v2.1: art for (sheet, frame) recoloured once and cached: kind "sil" = solid silhouette, "rim" = lit edge (art minus art shifted by o). */
  function derived(kind, s, sh, f, color) {
    const cache = kind === "sil" ? silCache : rimCache, key = s.sheet + "|" + f.index + "|" + color;
    if (cache.has(key)) return cache.get(key);
    const t = f.trim, c = makeCanvas(t.w, t.h), g = c && typeof c.getContext === "function" ? c.getContext("2d") : null;
    if (!g) { report("no-scratch-canvas", "shadows and rim light need an off-screen canvas (pass createCanvas in the options); drawing without them"); cache.set(key, null); return null; }
    g.drawImage(sh.image, f.sx + t.x, f.sy + t.y, t.w, t.h, 0, 0, t.w, t.h);
    if (kind === "rim") { const off = Math.max(2, Math.round(t.h / 40)); g.globalCompositeOperation = "destination-out"; g.drawImage(sh.image, f.sx + t.x, f.sy + t.y, t.w, t.h, off, off, t.w, t.h); }
    g.globalCompositeOperation = "source-in"; g.fillStyle = color; g.fillRect(0, 0, t.w, t.h);
    if (kind === "sil") cacheBuilds.silhouettes++; else cacheBuilds.rims++;
    cache.set(key, c); return c;
  }
  /** v2.1 world look: sun shadow (sheared silhouette), wind sway + rustle skew about the feet, occlusion fade, rim light. */
  function drawWorld(s, sh, f, X, Y) {
    const t = f.trim, a = f.anchor, base = typeof ctx.globalAlpha === "number" ? ctx.globalAlpha : 1, ox0 = t.x - a.x, oy0 = t.y - a.y;
    let k = 1; s.occluded = false;
    if (s._occ) for (const q of list) if (q !== s && !q._removed && q.visible && q._tags && q._tags.includes(s._occ.by) && occludes(q.x, q.y, s.x, s.y, t.w, t.h, s._occ)) { k = s._occ.alpha; s.occluded = true; break; }
    const op = s._alpha * s._fade * k;
    if (s._shadow && op > 0) { const c = derived("sil", s, sh, f, s._shadow.color); if (c) { ctx.save(); ctx.translate(X, Y); ctx.transform(1, 0, sun.c, sun.d, 0, 0); if (s._flip) ctx.scale(-1, 1); ctx.globalAlpha = base * s._shadow.alpha * op; ctx.drawImage(c, ox0, oy0, t.w, t.h); ctx.restore(); } }
    const sk = swaySkew(s.x, s.y, clock, s._swayAmt, s._r);
    ctx.save();
    try {
      if (sk !== 0) { ctx.translate(X, Y); ctx.transform(1, 0, sk, 1, 0, 0); ctx.translate(-X, -Y); }
      const f0 = s._fade; s._fade = f0 * k; let ok; try { ok = drawFx(s, sh, f, X, Y); } finally { s._fade = f0; } // occlusion fade rides on the fade level for this draw only
      if (ok && s._rim && s._rim.amount > 0) { const c = derived("rim", s, sh, f, s._rim.color); if (c) { ctx.translate(X, Y); if (s._flip) ctx.scale(-1, 1); ctx.globalAlpha = base * op * s._rim.amount; ctx.globalCompositeOperation = "lighter"; ctx.drawImage(c, ox0, oy0, t.w, t.h); } }
      return ok;
    } finally { ctx.restore(); }
  }

  /** Advance one sprite's fade queue by dt seconds. A finished fade sets its target exactly and hands its callback to `out`. */
  function stepFade(s, dt, out) {
    let left = dt;
    while (s._fades.length) {
      const f = s._fades[0];
      if (!f.started) { f.started = true; f.from = s._fade; }
      const need = f.dur - f.t;
      if (f.dur > 0 && left + EPS < need) {
        f.t += left;
        s._fade = f.from + (f.to - f.from) * (f.t / f.dur);
        return;
      }
      left = Math.max(0, left - need);
      s._fade = f.to;
      s._fades.shift();
      if (f.cb) out.push({ s, cb: f.cb });
    }
  }

  function pushFade(s, to, seconds, cb) {
    if (s._fades.length >= EFFECT_LIMITS.fadeQueue) {
      report("fade-queue-full", "a sprite already has " + EFFECT_LIMITS.fadeQueue + " fades waiting; this fade was dropped", { sheet: s.sheet });
      return;
    }
    s._fades.push({ to, dur: seconds, t: 0, from: 0, started: false, cb: cb || null });
    if (s._fades.length === 1) stepFade(s, 0, pending);   // starts at once; a zero-length fade lands now, its callback waits for update()
  }

  function makeSprite(spec) {
    const s = {
      id: ++seq,
      sheet: spec.sheet,
      x: spec.x,
      y: spec.y,
      visible: spec.visible !== false,
      _layer: spec.layer === undefined ? 0 : spec.layer,
      _flip: !!spec.flip,
      _frame: spec.frame === undefined ? 0 : spec.frame,
      _anim: null,
      _removed: false,
      _alpha: 1, _fade: 1, _fades: [], _tint: null, _glow: null, _angle: 0, _sx: 1, _sy: 1, _px: 0.5, _py: 0.5,
      _tags: null, _swayAmt: 0, _rus: null, _r: 0, _occ: null, _shadow: null, _rim: null, _lx: spec.x, _ly: spec.y, _moving: false,
      get tags() { return this._tags ? this._tags.slice() : []; },
      get moving() { return this._moving; },
      get rustleLevel() { return this._r; },
      // ---- world look (v2.1). Each returns the sprite. None of them change x, y, layer, flip, frame or the v2 effects.
      tag(...names) { for (const n of names) if (typeof n !== "string" || !n) te("tag names must be non-empty strings"); this._tags = names.length ? names.slice() : null; return this; },
      sway(amount) { this._swayAmt = amount === false || amount === undefined ? 0 : num(amount, "sway amount"); return this; },
      rustle(spec) { if (spec === false) { this._rus = null; this._r = 0; return this; } const q = spec === true || spec === undefined ? {} : spec; if (!isObj(q)) te("rustle needs { by, rx?, ry? } or true/false");
        if (q.by !== undefined && (typeof q.by !== "string" || !q.by)) te("rustle by must be a tag name"); this._rus = { by: q.by || null, rx: q.rx === undefined ? 22 : num(q.rx, "rustle rx"), ry: q.ry === undefined ? 14 : num(q.ry, "rustle ry") }; return this; },
      occlude(spec) { if (spec === false) { this._occ = null; return this; } if (!isObj(spec) || typeof spec.by !== "string" || !spec.by) te("occlude needs { by: tag, alpha?, width?, top?, bottom? }");
        const a = spec.alpha === undefined ? 0.38 : num(spec.alpha, "occlude alpha"); if (a < 0 || a > 1) te("occlude alpha must be 0..1");
        this._occ = { by: spec.by, alpha: a, width: spec.width === undefined ? 0.42 : num(spec.width, "occlude width"), top: spec.top === undefined ? 0.95 : num(spec.top, "occlude top"), bottom: spec.bottom === undefined ? 4 : num(spec.bottom, "occlude bottom") }; return this; },
      castShadow(spec) { if (spec === false) { this._shadow = null; return this; } const q = spec === true || spec === undefined ? {} : spec; if (!isObj(q)) te("castShadow needs { alpha?, color? } or true/false");
        const a = q.alpha === undefined ? 0.3 : num(q.alpha, "shadow alpha"); if (a < 0 || a > 1) te("shadow alpha must be 0..1"); this._shadow = { alpha: a, color: q.color === undefined ? "#10200a" : String(q.color) }; return this; },
      rimLight(spec) { if (spec === false) { this._rim = null; return this; } const q = typeof spec === "number" ? { amount: spec } : spec === true || spec === undefined ? {} : spec; if (!isObj(q)) te("rimLight needs an amount 0..1 or { amount?, color? }");
        const a = q.amount === undefined ? 0.55 : num(q.amount, "rim amount"); if (a < 0 || a > 1) te("rim amount must be 0..1"); this._rim = { amount: a, color: q.color === undefined ? "#fff1c2" : String(q.color) }; return this; },
      occluded: false,
      get layer() { return this._layer; },
      set layer(v) { if (!fin(v)) te("layer must be a finite number"); if (v !== this._layer) { this._layer = v; order = null; } },
      get flipped() { return this._flip; },
      get removed() { return this._removed; },
      get loaded() { return sheets.has(this.sheet); },
      get clip() { return this._anim ? this._anim.name : null; },
      get done() { return !!(this._anim && this._anim.done); },
      get frame() { const f = frameOf(this); return f ? f.index : this._frame; },
      play(name, opts) {
        if (typeof name !== "string" || !name) te("play(name) needs a clip name");
        if (opts !== undefined && !isObj(opts)) te("play options must be an object");
        const p = opts || {};
        if (p.fps !== undefined && (!fin(p.fps) || p.fps <= 0)) te("fps must be a positive number");
        if (p.loop !== undefined && typeof p.loop !== "boolean") te("loop must be true or false");
        const a = this._anim;
        if (a && a.name === name && !a.done && !p.restart) {
          // same clip still running: keep its time, take the new speed / loop setting
          a.fpsOpt = p.fps; a.loop = p.loop; a.onEnd = p.onEnd || a.onEnd;
          if (a.ready) resolveClip(this);
          return this;
        }
        this._anim = { name, ft: 0, fpsOpt: p.fps, loop: p.loop, onEnd: typeof p.onEnd === "function" ? p.onEnd : null, done: false, ready: false, frames: null, mode: "loop", fps: DEFAULTS.fps };
        resolveClip(this);
        return this;
      },
      stop() { const f = frameOf(this); if (f) this._frame = f.index; this._anim = null; return this; },
      flip(v) { this._flip = v === undefined ? !this._flip : !!v; return this; },
      setFrame(i) { if (!Number.isInteger(i) || i < 0) te("frame must be a whole number >= 0"); this._anim = null; this._frame = i; return this; },
      remove() { removeSprite(this); return this; },

      // ---- effects (v2). Every call returns the sprite; effects never change x, y, layer, flip, frame or the clip.
      get alpha() { return this._alpha; },
      set alpha(v) { this._alpha = unit(v, "alpha"); },
      get fadeLevel() { return this._fade; },
      get opacity() { return this._alpha * this._fade; },
      get fading() { return this._fades.length > 0; },
      get tintColor() { return this._tint ? { r: this._tint.r, g: this._tint.g, b: this._tint.b } : null; },
      get tintAmount() { return this._tint ? this._tint.amount : 0; },
      get glowColor() { return this._glow ? { r: this._glow.r, g: this._glow.g, b: this._glow.b } : null; },
      get glowSize() { return this._glow ? this._glow.size : 0; },
      get glowStrength() { return this._glow ? this._glow.strength : 0; },
      get angle() { return this._angle; },
      get scaleX() { return this._sx; },
      get scaleY() { return this._sy; },
      get pivotX() { return this._px; },
      get pivotY() { return this._py; },
      /** Blend the art toward a colour: amount 0..1 (default 1; 0 means no tint). Calling again replaces the tint; tint(null) removes it. */
      tint(color, amount) {
        if (color === null) { this._tint = null; return this; }
        const c = parseColor(color), k = amount === undefined ? 1 : unit(amount, "tint amount");
        this._tint = k * c.a > 0 ? { r: c.r, g: c.g, b: c.b, amount: k, k: k * c.a } : null;
        return this;
      },
      /** A halo of `color`, `size` px wide (max 64, 0 removes it), `strength` 1..4 passes (default 1). Calling again replaces it; glow(null) removes it. */
      glow(color, size, strength) {
        if (color === null) { this._glow = null; return this; }
        const c = parseColor(color);
        if (!fin(size) || size < 0) te("glow size must be a number >= 0 (px)");
        if (strength !== undefined && (!fin(strength) || strength <= 0)) te("glow strength must be a number > 0");
        let sz = size, sg = strength === undefined ? 1 : strength;
        if (sz > EFFECT_LIMITS.glowMax) { report("glow-clamped", "glow size is above the " + EFFECT_LIMITS.glowMax + " px limit and was clamped", { size }); sz = EFFECT_LIMITS.glowMax; }
        if (sg > EFFECT_LIMITS.strengthMax) { report("glow-strength-clamped", "glow strength is above the " + EFFECT_LIMITS.strengthMax + " limit and was clamped", { strength }); sg = EFFECT_LIMITS.strengthMax; }
        this._glow = sz > 0 && c.a > 0 ? { r: c.r, g: c.g, b: c.b, a: c.a, size: sz, strength: sg } : null;
        return this;
      },
      /** Set the angle in degrees, clockwise on screen, around the pivot. Calling again sets (does not add); rotate(0) is no rotation. */
      rotate(deg) { this._angle = num(deg, "rotate degrees"); return this; },
      rotateBy(deg) { this._angle += num(deg, "rotateBy degrees"); return this; },
      /** The point rotate and scale turn around, as fractions of the whole frame cell (default 0.5, 0.5 = centre; 0.5, 1 = bottom middle). */
      pivot(fx, fy) { this._px = num(fx, "pivot x"); this._py = num(fy, "pivot y"); return this; },
      /** Set the scale (sy defaults to sx). Calling again sets (does not add). Negative mirrors; 0 draws nothing. */
      scale(sx, sy) { const x = num(sx, "scale x"), y = sy === undefined ? x : num(sy, "scale y"); this._sx = x; this._sy = y; return this; },
      scaleBy(fx, fy) { const x = num(fx, "scaleBy x"), y = fy === undefined ? x : num(fy, "scaleBy y"); this._sx *= x; this._sy *= y; return this; },
      /** Fade the fade level (0 invisible .. 1 full) to `to` over `seconds`, then call onDone(sprite) from update(). Fades queue one after another. Opacity = alpha x fade level. */
      fade(to, seconds, onDone) {
        unit(to, "fade target"); num(seconds, "fade seconds");
        if (seconds < 0) te("fade seconds must be >= 0");
        if (onDone !== undefined && typeof onDone !== "function") te("fade callback must be a function");
        pushFade(this, to, seconds, onDone);
        return this;
      },
      /** Like fade, but first cancels the running and queued fades (their callbacks never fire) and starts from the current level. */
      fadeNow(to, seconds, onDone) {
        unit(to, "fade target"); num(seconds, "fade seconds");
        if (seconds < 0) te("fade seconds must be >= 0");
        if (onDone !== undefined && typeof onDone !== "function") te("fade callback must be a function");
        this._fades.length = 0;
        pushFade(this, to, seconds, onDone);
        return this;
      },
      /** Back to plain: no tint, no glow, angle 0, scale 1, pivot centre, alpha 1, fade level 1; running and queued fades are cancelled (callbacks never fire). Position, layer, flip, frame and clip stay. */
      clearEffects() {
        this._alpha = 1; this._fade = 1; this._fades.length = 0; this._tint = null; this._glow = null;
        this._angle = 0; this._sx = 1; this._sy = 1; this._px = 0.5; this._py = 0.5;
        return this;
      },
      /** The world box { x, y, w, h } the art covers after flip, scale and rotate (before camera, shake and pixel snap; glow not counted). null while the sheet is not loaded. */
      bounds() {
        const f = frameOf(this);
        if (!f) return null;
        const t = f.trim, a = f.anchor, X = this.x, Y = this.y, P = pivotPoint(this, f, X, Y);
        const x0 = this._flip ? X + a.x - t.x - t.w : X - a.x + t.x, y0 = Y - a.y + t.y;
        const rad = (this._angle % 360) * Math.PI / 180, co = Math.cos(rad), si = Math.sin(rad);
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [cx, cy] of [[x0, y0], [x0 + t.w, y0], [x0, y0 + t.h], [x0 + t.w, y0 + t.h]]) {
          const dx = (cx - P.x) * this._sx, dy = (cy - P.y) * this._sy;
          const rx = P.x + dx * co - dy * si, ry = P.y + dx * si + dy * co;
          minX = Math.min(minX, rx); maxX = Math.max(maxX, rx); minY = Math.min(minY, ry); maxY = Math.max(maxY, ry);
        }
        return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
      }
    };
    return s;
  }

  function removeSprite(s) {
    if (!s || s._removed) return;
    s._removed = true;
    s._fades.length = 0;
    const i = list.indexOf(s);
    if (i >= 0) list.splice(i, 1);
    order = null;
  }

  function stepAnim(s, dt) {
    const a = s._anim;
    if (!a) return;
    if (!a.ready) { resolveClip(s); if (!a.ready) return; }
    if (a.done || dt === 0) return;
    const n = a.frames.length;
    a.ft += dt * a.fps;
    const r = Math.round(a.ft);
    if (Math.abs(a.ft - r) < EPS) a.ft = r; // snap float error (6 x 1/60 x 10 fps is 0.9999999999999999)
    if (a.mode === "loop") { if (a.ft >= n) a.ft %= n; }
    else if (a.ft + EPS >= n) {
      a.ft = n - 1;
      a.done = true;
      if (a.onEnd) {
        try { a.onEnd(s); } catch (e) { report("onend-threw", "onEnd of clip \"" + a.name + "\" threw: " + (e && e.message ? e.message : String(e)), { clip: a.name }); }
      }
    }
  }

  function shakeOffset() {
    let env = 0;
    for (const k of shakes) env = Math.max(env, k.amp * (1 - k.t / k.dur));
    if (env <= 0) { off.x = 0; off.y = 0; return; }
    off.x = (random() * 2 - 1) * env;
    off.y = (random() * 2 - 1) * env;
  }

  function install(name, sheet) {
    sheets.set(name, sheet);
    for (const s of list) if (s.sheet === name && s._anim) { s._anim.ready = false; resolveClip(s); }
  }

  const api = {
    camera,
    /** Load a Sprite Maker sheet. Name = PNG basename unless { name } is given. Rejects (and reports) on failure. */
    load(png, json, opts) {
      if (typeof png !== "string" || !png) te("load(png, json) needs the PNG path");
      if (json !== undefined && json !== null && typeof json !== "string" && !isObj(json)) te("json must be a path or a frame object");
      if (opts !== undefined && !isObj(opts)) te("load options must be an object");
      const name = (opts && opts.name) || sheetName(png);
      if (typeof name !== "string" || !name) te("sheet name must be a non-empty string");
      const token = ++tokens;
      const jsonUrl = json || png.replace(/\.png$/i, "") + ".json";
      // both loaders run inside promises, so a loader that throws synchronously still becomes a rejected load()
      return Promise.all([Promise.resolve().then(() => loadImage(png)), Promise.resolve().then(() => (isObj(json) ? json : loadJSON(jsonUrl)))]).then(([img, data]) => {
        let sheet;
        try { sheet = readSheet(data, img); } catch (e) { throw new SpriteSystemError("bad-sheet", "sheet \"" + name + "\": " + (typeof e === "string" ? e : e && e.message)); }
        sheet.name = name; sheet.image = img;
        if ((installed.get(name) || 0) > token) return { name, superseded: true, frames: sheet.frames.length, clips: Object.keys(sheet.clips) };
        installed.set(name, token);
        install(name, sheet);
        return { name, superseded: false, frames: sheet.frames.length, clips: Object.keys(sheet.clips), width: sheet.width, height: sheet.height };
      }).catch((e) => {
        const err = e instanceof SpriteSystemError ? e : new SpriteSystemError("load-failed", "sheet \"" + name + "\" failed to load: " + (e && e.message ? e.message : String(e)));
        report(err.code, err.message, { sheet: name });
        throw err;
      });
    },
    /** Add a sprite. A sheet that is not loaded yet is allowed: the sprite draws nothing (and is reported) until it loads. */
    add(spec) {
      if (!isObj(spec)) te("add({ sheet, x, y }) needs an object");
      if (typeof spec.sheet !== "string" || !spec.sheet) te("add needs a sheet name");
      if (!fin(spec.x) || !fin(spec.y)) te("add needs finite x and y");
      if (spec.layer !== undefined && !fin(spec.layer)) te("layer must be a finite number");
      if (spec.frame !== undefined && (!Number.isInteger(spec.frame) || spec.frame < 0)) te("frame must be a whole number >= 0");
      const s = makeSprite(spec);
      // effect options use the same checks as the calls, and run before the sprite joins the list (a bad option adds nothing)
      if (spec.alpha !== undefined) s.alpha = spec.alpha;
      if (spec.rotate !== undefined) s.rotate(spec.rotate);
      if (spec.scale !== undefined) { if (Array.isArray(spec.scale)) { if (spec.scale.length !== 2) te("scale must be a number or [x, y]"); s.scale(spec.scale[0], spec.scale[1]); } else s.scale(spec.scale); }
      if (spec.pivot !== undefined) { if (!Array.isArray(spec.pivot)) te("pivot must be [x, y]"); s.pivot(spec.pivot[0], spec.pivot[1]); }
      if (spec.tint !== undefined) { if (isObj(spec.tint) && "color" in spec.tint) s.tint(spec.tint.color, spec.tint.amount); else s.tint(spec.tint); }
      if (spec.glow !== undefined) { if (!isObj(spec.glow)) te("glow must be { color, size, strength? }"); s.glow(spec.glow.color, spec.glow.size, spec.glow.strength); }
      if (spec.tags !== undefined) { if (!Array.isArray(spec.tags)) te("tags must be an array of names"); s.tag(...spec.tags); }
      if (spec.sway !== undefined) s.sway(spec.sway);
      if (spec.rustle !== undefined) s.rustle(spec.rustle);
      if (spec.occlude !== undefined) s.occlude(spec.occlude);
      if (spec.castShadow !== undefined) s.castShadow(spec.castShadow);
      if (spec.rimLight !== undefined) s.rimLight(spec.rimLight);
      list.push(s);
      order = null;
      return s;
    },
    remove(s) { removeSprite(s); },
    clear() { for (const s of list.slice()) removeSprite(s); },
    list() { return list.slice(); },
    has(name) { return sheets.has(name); },
    sheet(name) { const s = sheets.get(name); return s ? { name, frames: s.frames.length, clips: Object.keys(s.clips), width: s.width, height: s.height } : null; },
    problems() { return problems.map((p) => ({ ...p })); },
    /** v2.1: seconds of update() time (drives sway and rustle); time(t) sets it. */
    time(t) { if (t === undefined) return clock; clock = num(t, "time"); return api; },
    /** v2.1: how many silhouettes and rim edges were built (each (sheet, frame, colour) is built once). */
    cacheStats() { return { silhouettes: cacheBuilds.silhouettes, rims: cacheBuilds.rims, cached: silCache.size + rimCache.size }; },
    /** Shake the screen by up to `amount` px, fading to exactly 0 over `seconds`. Overlapping shakes: the strongest wins. */
    shake(amount, seconds) {
      if (!fin(amount) || amount < 0) te("shake amount must be a number >= 0");
      if (!fin(seconds) || seconds <= 0) te("shake seconds must be a number > 0");
      if (amount > 0) {
        // drop shakes the new one covers for their whole remaining life (stronger now and ends no sooner): repeated calls never pile up
        for (let i = shakes.length - 1; i >= 0; i--) { const k = shakes[i]; if (amount >= k.amp * (1 - k.t / k.dur) && seconds >= k.dur - k.t) shakes.splice(i, 1); }
        shakes.push({ amp: amount, dur: seconds, t: 0 });
        shakeOffset();
      }
      return api;
    },
    get shaking() { return shakes.length > 0; },
    get shakeCount() { return shakes.length; },
    get offset() { return { x: off.x, y: off.y }; },
    /** Advance animations and shake by dt seconds. Zero holds; negative, NaN or Infinity are ignored (and reported). */
    update(dt) {
      if (!fin(dt) || dt < 0) { report("bad-dt", "update(dt) got " + (dt !== dt ? "NaN" : typeof dt !== "number" ? typeof dt : dt < 0 && fin(dt) ? "a negative number" : String(dt)) + "; ignored (dt is seconds, >= 0)"); dt = 0; }
      for (let i = shakes.length - 1; i >= 0; i--) { shakes[i].t += dt; if (shakes[i].t >= shakes[i].dur) shakes.splice(i, 1); }
      if (dt > 0 || !shakes.length) shakeOffset();
      for (const s of list.slice()) {
        if (s._removed) continue;
        stepAnim(s, dt);
        stepFade(s, dt, pending);
      }
      clock += dt;
      for (const s of list) { if (s._removed) continue; s._moving = s.x !== s._lx || s.y !== s._ly; s._lx = s.x; s._ly = s.y; }
      for (const s of list) { if (s._removed || !s._rus) continue; let near = false;
        for (const m of list) if (m !== s && !m._removed && m._moving && (!s._rus.by || (m._tags && m._tags.includes(s._rus.by))) && walksThrough(m.x, m.y, s.x, s.y, s._rus.rx, s._rus.ry)) { near = true; break; }
        s._r = rustleStep(s._r, near, dt); }
      for (const d of pending.splice(0)) {
        if (d.s._removed) continue;
        try { d.cb(d.s); } catch (e) { report("onfade-threw", "a fade callback threw (the other callbacks still ran; the first error is kept here)", { error: e && e.message ? e.message : String(e) }); }
      }
      return api;
    },
    /** Draw every visible sprite, lowest layer first (ties in the order added). Does not clear unless { clear: true }. */
    draw(opts) {
      if (opts !== undefined && !isObj(opts)) te("draw options must be an object");
      if (opts && opts.clear && typeof ctx.clearRect === "function" && ctx.canvas) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      if (sortY) order = list.slice().sort((a, b) => a._layer - b._layer || a.y - b.y || a.id - b.id); // v2.1: y within a layer, stable by id
      else if (!order) order = list.slice().sort((a, b) => a._layer - b._layer || a.id - b.id);
      const ox = off.x - camera.x, oy = off.y - camera.y;
      const snap = o.pixelSnap ? Math.round : (v) => v;
      let drawn = 0;
      ctx.save();
      try {
        ctx.imageSmoothingEnabled = !!o.smoothing;
        for (const s of order.slice()) {
          if (s._removed || !s.visible) continue;
          const sh = sheets.get(s.sheet);
          if (!sh) { report("missing-sheet", "sheet \"" + s.sheet + "\" is not loaded; its sprites draw nothing", { sheet: s.sheet }); continue; }
          const f = frameOf(s);
          if (!f) continue;
          const t = f.trim, a = f.anchor;
          if (t.w <= 0 || t.h <= 0) continue;
          const X = snap(s.x + ox), Y = snap(s.y + oy);
          if (s._swayAmt !== 0 || s._r !== 0 || s._occ || s._shadow || s._rim) { if (drawWorld(s, sh, f, X, Y)) drawn++; continue; }
          if (s._alpha !== 1 || s._fade !== 1 || s._tint || s._glow || s._angle !== 0 || s._sx !== 1 || s._sy !== 1) {
            if (drawFx(s, sh, f, X, Y)) drawn++;
            continue;
          }
          if (!s._flip) {
            ctx.drawImage(sh.image, f.sx + t.x, f.sy + t.y, t.w, t.h, X - a.x + t.x, Y - a.y + t.y, t.w, t.h);
          } else {
            ctx.save();
            ctx.translate(X, Y);
            ctx.scale(-1, 1);
            ctx.drawImage(sh.image, f.sx + t.x, f.sy + t.y, t.w, t.h, t.x - a.x, t.y - a.y, t.w, t.h);
            ctx.restore();
          }
          drawn++;
        }
      } finally {
        ctx.restore();
      }
      return drawn;
    }
  };
  return api;
}


// ---- v2.1 world look: pure helpers (Forget the Kingdom's hand-built math, same expression order) -----------------------------
/** Sun shadow shear: a point at height h lands at (-c*h, -d*h) from the feet; default is warm sun from the upper left. */
export const SUN = Object.freeze({ c: -0.9, d: -0.38 });
/** Wind field -1..1 at a world point and time (two travelling sine waves). */
export function windAt(x, y, t) { return Math.sin(t * 1.6 - (x + y) * 0.0045) * 0.6 + Math.sin(t * 0.7 + x * 0.002) * 0.4; }
/** Horizontal skew for sway amount (e.g. 0.012 pine .. 0.09 tall grass) plus a rustle shiver (rustle 0..1). */
export function swaySkew(x, y, t, amount, rustle) { return windAt(x, y, t) * amount * 1.4 + Math.sin(t * 20) * 0.16 * rustle; }
/** One rustle step: something walking through sets it to 1, then it decays to 12% per second. */
export function rustleStep(r, near, dt) { if (near) r = 1; return r * Math.pow(0.12, dt); }
/** Is a mover at (mx, my) walking through a plant at (x, y)? */
export function walksThrough(mx, my, x, y, rx = 22, ry = 14) { return Math.abs(mx - x) < rx && Math.abs(my - y) < ry; }
/** Is an actor at (ax, ay) behind an occluder drawn w x h with its feet at (x, y)? o = { width, top, bottom } (fractions / px). */
export function occludes(ax, ay, x, y, w, h, o) { return Math.abs(ax - x) < w * o.width && ay < y - o.bottom && ay > y - h * o.top; }
/** Stable sort by y (ties keep their given order); returns a new array. */
export function sortByY(items, yOf) { const f = typeof yOf === "function" ? yOf : (d) => d.y; return items.map((d, i) => [d, i]).sort((p, q) => f(p[0]) - f(q[0]) || p[1] - q[1]).map((p) => p[0]); }
/**
 * v2.2 Frame Clips (FTK engine-map A5). Pure, no clock: the host passes its own tick (a number it advances itself).
 * clipFrame(clip, tick, tickRate = 1, fps) -> frame index. clip = { frames: [..], fps, mode: "loop" | "once" | "pingpong" }.
 * step = floor(tick * fps / tickRate), so tick is in seconds when tickRate is 1 and in whole ticks when tickRate is e.g. 60.
 * The frame never depends on how often you call it or on any wall clock. Negative ticks count as 0.
 */
export function clipFrame(clip, tick, tickRate = 1, fps) {
  if (!isObj(clip) || !Array.isArray(clip.frames) || !clip.frames.length) te("clipFrame needs a clip with frames");
  if (!fin(tick)) te("clipFrame tick must be a finite number");
  if (!fin(tickRate) || tickRate <= 0) te("clipFrame tickRate must be a positive number");
  const r = fps === undefined ? clip.fps : fps; if (!fin(r) || r <= 0) te("clipFrame needs a positive fps (on the clip or as the 4th argument)");
  const n = clip.frames.length, step = Math.floor((Math.max(0, tick) * r) / tickRate);
  if (clip.mode === "once") return Math.min(step, n - 1);
  if (clip.mode === "pingpong") { if (n < 2) return 0; const p = step % (2 * n - 2); return p < n ? p : 2 * n - 2 - p; }
  return step % n;
}
/** Procedural motion curves FTK hand-rolls per critter and character (all pure functions of the host's tick). */
export function hopOffset(tick, rate, height, phase = 0) { return Math.abs(Math.sin(tick * rate + phase)) * height; }
export function flapScale(tick, rate, phase = 0, base = 0.75, amp = 0.25) { return base + amp * Math.abs(Math.sin(tick * rate + phase)); }
export function breatheScale(tick, rate, phase = 0, amp = 0.03, base = 1) { return base + Math.sin(tick * rate + phase) * amp; }

/**
 * v2.3 motion curves (FTK engine-map row 16, the pieces its glue still hand-rolled). Same expression order as FTK, so results are bit-identical.
 * swingCurve(tick, rate, amp = 1, phase = 0) = sin(tick * rate + phase) * amp: a lean angle or a tool swing (craft lean: swingCurve(T, 9, 0.03)).
 * bobOffset(tick, rate, amp = 1, phase = 0): the same sine as a vertical offset in px (butterfly hover: bobOffset(T, 3, 8, i); flat object: bobOffset(T, 1.5, 1.2, x)).
 * swingAngle(swing, reach, drop = 0, dir = 1) = (swing * reach - drop) * dir: a tool arc from a swing value (gather: swingAngle(swingCurve(T, 10), 0.9, 0.3, dir)).
 */
export function swingCurve(tick, rate, amp = 1, phase = 0) { return Math.sin(tick * rate + phase) * amp; }
export function bobOffset(tick, rate, amp = 1, phase = 0) { return Math.sin(tick * rate + phase) * amp; }
export function swingAngle(swing, reach, drop = 0, dir = 1) { return (swing * reach - drop) * dir; }
/**
 * v2.3 alpha hit-check for whole images (FTK engine-map row 28). A mask is plain data { width, height, data } with one alpha value 0..255 per pixel
 * of the image (row-major, top row first). No canvas is needed to test a hit. A placement is the same arguments fx.sprite takes:
 * { x, y, h, flip, sk, sy, rot }: x,y is the bottom-centre anchor, h the drawn height (width follows the image aspect), flip mirrors about x,
 * sk the skew, sy the vertical scale, rot a number (radians, about x,y) or { angle, dx, dy } (rotate about x,y; the sprite is drawn at dx,dy from there).
 * A pixel is opaque when its alpha >= threshold (default 128; threshold 0 makes the whole image rectangle count).
 */
const isMask = (m) => isObj(m) && Number.isInteger(m.width) && m.width > 0 && Number.isInteger(m.height) && m.height > 0 && !!m.data && m.data.length === m.width * m.height;
export function alphaMask(width, height, alpha) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) te("alphaMask needs a positive whole width and height");
  if (!alpha || typeof alpha.length !== "number" || alpha.length !== width * height) te("alphaMask needs width * height alpha values");
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) { const v = alpha[i]; if (!fin(v) || v < 0 || v > 255) te("alphaMask values must be numbers from 0 to 255 (index " + i + ")"); data[i] = Math.round(v); }
  return { width, height, data };
}
export function alphaMaskFromRGBA(width, height, rgba) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) te("alphaMaskFromRGBA needs a positive whole width and height");
  if (!rgba || typeof rgba.length !== "number" || rgba.length !== width * height * 4) te("alphaMaskFromRGBA needs width * height * 4 values (canvas getImageData().data)");
  const a = new Array(width * height); for (let i = 0; i < a.length; i++) a[i] = rgba[i * 4 + 3];
  return alphaMask(width, height, a);
}
/** Rows of text: "#" opaque, "+" half, "." or " " clear, "0".."9" scaled 0..255. Handy for tests and small hand-made masks. */
export function alphaMaskFromRows(rows) {
  if (!Array.isArray(rows) || !rows.length || !rows.every((r) => typeof r === "string" && r.length === rows[0].length) || !rows[0].length) te("alphaMaskFromRows needs equal-length, non-empty strings");
  const a = []; for (const r of rows) for (const ch of r) { if (ch === "#") a.push(255); else if (ch === "+") a.push(128); else if (ch === "." || ch === " ") a.push(0); else if (ch >= "0" && ch <= "9") a.push(Math.round(+ch * 255 / 9)); else te("alphaMaskFromRows: unknown character " + JSON.stringify(ch)); }
  return alphaMask(rows[0].length, rows.length, a);
}
export function alphaAt(mask, col, row) {
  if (!isMask(mask)) te("alphaAt needs a mask { width, height, data }");
  return Number.isInteger(col) && Number.isInteger(row) && col >= 0 && row >= 0 && col < mask.width && row < mask.height ? mask.data[row * mask.width + col] : 0;
}
function placeOf(p) {
  if (!isObj(p)) te("a placement is { x, y, h, flip, sk, sy, rot }");
  if (!fin(p.x) || !fin(p.y) || !fin(p.h) || p.h <= 0) te("placement needs finite x, y and a positive h");
  const sk = p.sk === undefined ? 0 : p.sk, sy = p.sy === undefined ? 1 : p.sy; if (!fin(sk) || !fin(sy)) te("placement sk and sy must be finite numbers");
  let ang = 0, dx = 0, dy = 0;
  if (p.rot !== undefined && p.rot !== null) { if (fin(p.rot)) ang = p.rot; else if (isObj(p.rot) && fin(p.rot.angle) && (p.rot.dx === undefined || fin(p.rot.dx)) && (p.rot.dy === undefined || fin(p.rot.dy))) { ang = p.rot.angle; dx = p.rot.dx || 0; dy = p.rot.dy || 0; } else te("rot must be a number or { angle, dx, dy }"); }
  return { x: p.x, y: p.y, h: p.h, fx: p.flip ? -1 : 1, sk, sy, ang, dx, dy };
}
function checkThreshold(t) { if (t === undefined) return 128; if (!fin(t) || t < 0 || t > 255) te("threshold must be a number from 0 to 255"); return t; }
/** Point (lx, ly) in the sprite's local frame (the drawImage rectangle: x -w/2..w/2, y -h..0) to world. */
function toWorld(q, lx, ly) {
  const ux = q.fx * lx + q.sk * q.sy * ly + q.dx, uy = q.sy * ly + q.dy, c = Math.cos(q.ang), s = Math.sin(q.ang);
  return [q.x + (q.ang === 0 ? ux : c * ux - s * uy), q.y + (q.ang === 0 ? uy : s * ux + c * uy)];
}
/** World bounding box { x0, y0, x1, y1 } of the drawn image rectangle. */
export function spriteBounds(mask, place) {
  if (!isMask(mask)) te("spriteBounds needs a mask { width, height, data }");
  const q = placeOf(place), w = mask.width * (q.h / mask.height), pts = [[-w / 2, -q.h], [w / 2, -q.h], [w / 2, 0], [-w / 2, 0]].map((p) => toWorld(q, p[0], p[1]));
  return { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) };
}
/** Does the world point (px, py) land on an opaque pixel of the image drawn at place? */
export function hitAlpha(mask, place, px, py, threshold) {
  if (!isMask(mask)) te("hitAlpha needs a mask { width, height, data }");
  const q = placeOf(place), th = checkThreshold(threshold); if (!fin(px) || !fin(py)) te("hitAlpha needs a finite point");
  if (q.sy === 0) return false;
  let vx = px - q.x, vy = py - q.y;
  if (q.ang !== 0) { const c = Math.cos(q.ang), s = Math.sin(q.ang), rx = c * vx + s * vy, ry = -s * vx + c * vy; vx = rx; vy = ry; }
  vx -= q.dx; vy -= q.dy;
  const ly = vy / q.sy, lx = q.fx * (vx - q.sk * vy), sc = q.h / mask.height, w = mask.width * sc;
  const col = Math.floor((lx + w / 2) / sc), row = Math.floor((ly + q.h) / sc);
  return col >= 0 && row >= 0 && col < mask.width && row < mask.height && mask.data[row * mask.width + col] >= th;
}
/** Does any opaque pixel centre fall inside the world box { x, y, w, h } (left/top inclusive, right/bottom exclusive)? */
export function hitAlphaBox(mask, place, box, threshold) {
  if (!isMask(mask)) te("hitAlphaBox needs a mask { width, height, data }");
  const q = placeOf(place), th = checkThreshold(threshold);
  if (!isObj(box) || !fin(box.x) || !fin(box.y) || !fin(box.w) || !fin(box.h) || box.w < 0 || box.h < 0) te("hitAlphaBox needs a box { x, y, w, h } with w, h >= 0");
  if (q.sy === 0) return false;
  const b = spriteBounds(mask, place); if (b.x1 < box.x || b.x0 >= box.x + box.w || b.y1 < box.y || b.y0 >= box.y + box.h) return false;
  const sc = q.h / mask.height, w = mask.width * sc;
  for (let r = 0; r < mask.height; r++) for (let c = 0; c < mask.width; c++) {
    if (mask.data[r * mask.width + c] < th) continue;
    const p = toWorld(q, (c + 0.5) * sc - w / 2, (r + 0.5) * sc - q.h);
    if (p[0] >= box.x && p[0] < box.x + box.w && p[1] >= box.y && p[1] < box.y + box.h) return true;
  }
  return false;
}
/** items: [{ mask, place }] in draw order (back to front). Returns the index of the front-most item hit at (px, py), or -1. */
export function pickAlpha(items, px, py, threshold) {
  if (!Array.isArray(items)) te("pickAlpha needs an array of { mask, place }");
  const th = checkThreshold(threshold);
  for (let i = items.length - 1; i >= 0; i--) { const it = items[i]; if (!isObj(it)) te("pickAlpha item " + i + " must be { mask, place }"); if (hitAlpha(it.mask, it.place, px, py, th)) return i; }
  return -1;
}
/**
 * Image-based world look for hosts that draw whole images (not sheets), e.g. Forget the Kingdom's world-render.js:
 * createWorldFX({ images, createCanvas, sun }) -> { silOf(k), rimOf(k), sprite(ctx, k, x, y, h, flip, alpha, sk, sy, rimA), sunShadow(ctx, k, x, y, h, a, flip), builds }.
 * Silhouettes and rim edges are cached per image key. Makes the same canvas calls as FTK's hand-built versions.
 * v2.2 adds optional clips: createWorldFX({ ..., clips: { "walk-down": { fps: 9, mode: "loop" }, hop: { frames: ["hop-a", "hop-b"], fps: 6 } }, tickRate })
 * A clip without frames collects the image keys "name-0", "name-1", ... in numeric order. Extra methods (absent clips throw):
 *   clipKey(name, tick, fps?) -> the image key to draw at that tick; clipSprite(ctx, name, tick, x, y, h, flip, alpha, sk, sy, rimA, fps?);
 *   clips (frozen { name: { name, frames, fps, mode } }). Without clips the object is the v2.1 one.
 */
export function createWorldFX(spec) {
  if (!isObj(spec) || !isObj(spec.images) || typeof spec.createCanvas !== "function") te("createWorldFX needs { images, createCanvas }");
  const IMG = spec.images, mk = spec.createCanvas, S = spec.sun || SUN, sil = {}, rim = {}, builds = { silhouettes: 0, rims: 0 };
  const tickRate = spec.tickRate === undefined ? 1 : spec.tickRate, clips = {}, auto = {}, masks = {}, mbuilt = { n: 0 }, mfrom = {};
  if (!fin(tickRate) || tickRate <= 0) te("createWorldFX tickRate must be a positive number");
  const collect = (name) => { const re = new RegExp("^" + name.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&") + "-(\\d+)$"); return Object.keys(IMG).map((k) => [re.exec(k), k]).filter((p) => p[0]).sort((a, b) => +a[0][1] - +b[0][1]).map((p) => p[1]); };
  function declare(name, c) {
    if (!isObj(c)) te("clip " + name + " must be an object");
    if (c.fps !== undefined && (!fin(c.fps) || c.fps <= 0)) te("clip " + name + " fps must be a positive number");
    if (c.mode !== undefined && c.mode !== "loop" && c.mode !== "once" && c.mode !== "pingpong") te("clip " + name + " mode must be loop, once or pingpong");
    if (c.lazy !== undefined && typeof c.lazy !== "boolean") te("clip " + name + " lazy must be true or false");
    let frames = c.frames; const isAuto = frames === undefined; if (isAuto) frames = collect(name);
    if (!Array.isArray(frames) || !frames.every((k) => typeof k === "string") || (!frames.length && !(isAuto && c.lazy === true))) te("clip " + name + " has no frames (give frames or images named " + name + "-0, " + name + "-1, ...; lazy: true waits for addImages)");
    clips[name] = Object.freeze({ name, frames: Object.freeze(frames.slice()), fps: c.fps, mode: c.mode || "loop" }); auto[name] = isAuto;
  }
  if (spec.clips !== undefined) {
    if (!isObj(spec.clips)) te("createWorldFX clips must be an object");
    for (const name of Object.keys(spec.clips).sort()) declare(name, spec.clips[name]);
  }
  if (spec.masks !== undefined) {
    if (!isObj(spec.masks)) te("createWorldFX masks must be an object { imageKey: mask }");
    for (const k of Object.keys(spec.masks)) { if (!isMask(spec.masks[k])) te("mask " + k + " must be { width, height, data }"); masks[k] = spec.masks[k]; }
  }
  const clipOf = (name) => clips[name] || te("unknown clip " + name);
  function clipKey(name, tick, fps) { const c = clipOf(name); if (!c.frames.length) te("clip " + name + " has no images yet (addImages)"); return c.frames[clipFrame(c, tick, tickRate, fps)]; }
  function silOf(k) { if (sil[k]) return sil[k]; const im = IMG[k]; if (!im) return null; const c = mk(im.width, im.height), x = c.getContext("2d"); x.drawImage(im, 0, 0); x.globalCompositeOperation = "source-in"; x.fillStyle = "#10200a"; x.fillRect(0, 0, c.width, c.height); builds.silhouettes++; return (sil[k] = c); }
  function rimOf(k) { if (rim[k]) return rim[k]; const im = IMG[k]; if (!im) return null; const c = mk(im.width, im.height), x = c.getContext("2d"), o = Math.max(2, Math.round(im.height / 40));
    x.drawImage(im, 0, 0); x.globalCompositeOperation = "destination-out"; x.drawImage(im, o, o); x.globalCompositeOperation = "source-in"; x.fillStyle = "#fff1c2"; x.fillRect(0, 0, c.width, c.height); builds.rims++; return (rim[k] = c); }
  function sprite(ctx, k, x, y, h, flip, alpha = 1, sk = 0, sy = 1, rimA = 0) { const im = IMG[k]; if (!im) return; const w = im.width * (h / im.height); ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y); ctx.transform(1, 0, sk, 1, 0, 0); ctx.scale(flip ? -1 : 1, sy); ctx.drawImage(im, -w / 2, -h, w, h);
    if (rimA > 0) { const r2 = rimOf(k); if (r2) { ctx.globalAlpha = alpha * rimA; ctx.globalCompositeOperation = "lighter"; ctx.drawImage(r2, -w / 2, -h, w, h); } } ctx.restore(); }
  function sunShadow(ctx, k, x, y, h, a = 0.3, flip = false) { const s2 = silOf(k); if (!s2) return; const w = s2.width * h / s2.height; ctx.save(); ctx.translate(x, y); ctx.transform(1, 0, S.c, S.d, 0, 0); if (flip) ctx.scale(-1, 1); ctx.globalAlpha = a; ctx.drawImage(s2, -w / 2, -h, w, h); ctx.restore(); }
  function spriteR(ctx, k, x, y, h, flip, alpha, sk, sy, rimA, rot) {
    if (rot === undefined || rot === null) return sprite(ctx, k, x, y, h, flip, alpha, sk, sy, rimA);
    let ang = rot, dx = 0, dy = 0;
    if (!fin(rot)) { if (!isObj(rot) || !fin(rot.angle) || (rot.dx !== undefined && !fin(rot.dx)) || (rot.dy !== undefined && !fin(rot.dy))) te("rot must be a number or { angle, dx, dy }"); ang = rot.angle; dx = rot.dx || 0; dy = rot.dy || 0; }
    if (!IMG[k]) return; ctx.save(); ctx.translate(x, y); ctx.rotate(ang); sprite(ctx, k, dx, dy, h, flip, alpha, sk, sy, rimA); ctx.restore();
  }
  function clipSprite(ctx, name, tick, x, y, h, flip, alpha, sk, sy, rimA, fps, rot) { spriteR(ctx, clipKey(name, tick, fps), x, y, h, flip, alpha, sk, sy, rimA, rot); }
  function addImages(map) {
    if (!isObj(map)) te("addImages needs an object { key: image }");
    for (const k of Object.keys(map)) { const im = map[k]; if (!isObj(im) || !fin(im.width) || !fin(im.height) || im.width <= 0 || im.height <= 0) te("image " + k + " needs a positive width and height"); }
    for (const k of Object.keys(map)) { IMG[k] = map[k]; delete sil[k]; delete rim[k]; if (mfrom[k]) { delete masks[k]; delete mfrom[k]; } }
    const changed = [];
    for (const name of Object.keys(clips)) if (auto[name]) { const f = collect(name), o = clips[name].frames; if (f.length !== o.length || f.some((k, i) => k !== o[i])) { clips[name] = Object.freeze({ name, frames: Object.freeze(f), fps: clips[name].fps, mode: clips[name].mode }); changed.push(name); } }
    return { added: Object.keys(map).length, clips: changed.sort() };
  }
  function addClips(map) {
    if (!isObj(map)) te("addClips needs an object { name: clip }");
    for (const name of Object.keys(map)) if (clips[name]) te("clip " + name + " is already declared");
    const added = Object.keys(map).sort(); for (const name of added) declare(name, map[name]); return added;
  }
  function clipTracker() {
    const act = new Map();
    return {
      start(id, name, tick, opts) {
        const c = clipOf(name), o = opts === undefined ? {} : opts; if (!fin(tick)) te("clipTracker.start tick must be a finite number"); if (!isObj(o)) te("clipTracker.start options must be an object");
        if (o.fps !== undefined && (!fin(o.fps) || o.fps <= 0)) te("clipTracker.start fps must be a positive number"); if (o.onEnd !== undefined && typeof o.onEnd !== "function") te("clipTracker.start onEnd must be a function");
        if (!c.frames.length) te("clip " + name + " has no images yet (addImages)"); if (o.fps === undefined && c.fps === undefined) te("clip " + name + " needs an fps (on the clip or in the options)");
        act.delete(id); act.set(id, { id, name, t0: tick, fps: o.fps, onEnd: o.onEnd });
      },
      key(id, tick) { const a = act.get(id); if (!a) te("unknown clip instance " + String(id)); return clipKey(a.name, tick - a.t0, a.fps); },
      update(tick) {
        if (!fin(tick)) te("clipTracker.update tick must be a finite number");
        const done = [];
        for (const a of act.values()) { const c = clips[a.name], r = a.fps === undefined ? c.fps : a.fps; if (c.mode === "once" && c.frames.length && Math.floor((Math.max(0, tick - a.t0) * r) / tickRate) >= c.frames.length) done.push(a); }
        const evs = done.map((a) => { act.delete(a.id); return { id: a.id, name: a.name, tick }; });
        done.forEach((a, i) => { if (a.onEnd) a.onEnd(evs[i]); });
        return evs;
      },
      stop(id) { return act.delete(id); }, has(id) { return act.has(id); }, get size() { return act.size; },
    };
  }
  function maskOf(k) {
    if (masks[k]) return masks[k]; const im = IMG[k]; if (!im) te("no image " + k);
    const c = mk(im.width, im.height), x = c.getContext("2d"); if (!x || typeof x.getImageData !== "function") te("no mask for " + k + " (pass masks: { " + k + ": alphaMask(...) } or use a canvas that has getImageData)");
    x.drawImage(im, 0, 0); const m = alphaMaskFromRGBA(im.width, im.height, x.getImageData(0, 0, im.width, im.height).data); masks[k] = m; mfrom[k] = true; mbuilt.n++; return m;
  }
  function setMask(k, m) { if (!isMask(m)) te("setMask needs { width, height, data }"); masks[k] = m; delete mfrom[k]; }
  const hit = (k, place, px, py, threshold) => hitAlpha(maskOf(k), place, px, py, threshold);
  const hitBox = (k, place, box, threshold) => hitAlphaBox(maskOf(k), place, box, threshold);
  const pick = (items, px, py, threshold) => pickAlpha(items.map((it) => ({ mask: maskOf(it.key), place: it.place })), px, py, threshold);
  return { silOf, rimOf, sprite: spriteR, sunShadow, builds, clipKey, clipSprite, get clips() { return Object.freeze(Object.assign({}, clips)); }, addImages, addClips, clipTracker, maskOf, setMask, hit, hitBox, pick, get maskBuilds() { return mbuilt.n; }, contactShadow, ring: selectionRing, nameTag, popups: drawPopups, clear: clearFrame, friendHeart: drawFriendHeart };
}

// ---- v2.4: world overlay helpers (FTK row 24). Pure drawing on a 2D context, same call order as FTK's hand-drawn glue; the caller owns lists and timing. ----
/** v2.4 defaults: today's Forget the Kingdom numbers. Every helper takes an optional last argument (opts) to tune them; nothing is stored between calls. */
export const OVERLAY_DEFAULTS = Object.freeze({
  shadow: Object.freeze({ ratio: 0.34, rgb: "25,35,8", alpha: 0.3 }),
  ring: Object.freeze({ ratio: 0.38, fill: "rgba(255,230,120,.18)", stroke: "rgba(255,230,120,.95)", lineWidth: 3 }),
  tag: Object.freeze({ font: "bold 13px Georgia", stroke: "rgba(40,24,8,.8)", lineWidth: 3, color: "#fff3c4" }),
  popup: Object.freeze({ font: "bold 17px Georgia", stroke: "rgba(40,24,8,.85)", lineWidth: 4, rise: 34, fadeFrom: 2.2, fadeRate: 1.2, color: "#ffffff" }),
  clear: "#2f4a1c",
});
const ovCtx = (ctx, who) => { if (ctx === null || typeof ctx !== "object") te(who + " needs a 2D context"); };
const ovNum = (o, k, d) => (isObj(o) && fin(o[k]) ? o[k] : d);
const ovStr = (o, k, d) => (isObj(o) && typeof o[k] === "string" && o[k] !== "" ? o[k] : d);
const ovText = (v) => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" || typeof v === "bigint" ? String(v) : null);
/** Soft contact shadow: a flat dark ellipse (height = r * ratio) centred on (x, y). Draws nothing for non-finite input or r < 0. */
export function contactShadow(ctx, x, y, r, a = OVERLAY_DEFAULTS.shadow.alpha, opts) {
  ovCtx(ctx, "contactShadow");
  if (!fin(x) || !fin(y) || !fin(r) || r < 0 || !fin(a)) return;
  const ratio = ovNum(opts, "ratio", OVERLAY_DEFAULTS.shadow.ratio), rgb = ovStr(opts, "rgb", OVERLAY_DEFAULTS.shadow.rgb);
  ctx.fillStyle = "rgba(" + rgb + "," + a + ")"; ctx.beginPath(); ctx.ellipse(x, y, r, r * ratio, 0, 0, 6.283); ctx.fill();
}
/** Selection ring: soft fill then a gold stroke on the ground ellipse of p = { x, y, r }. null or bad p draws nothing. Like FTK, the stroke style and width are left set afterwards. */
export function selectionRing(ctx, p, opts) {
  ovCtx(ctx, "selectionRing");
  if (!isObj(p) || !fin(p.x) || !fin(p.y) || !fin(p.r) || p.r < 0) return;
  const D = OVERLAY_DEFAULTS.ring, ratio = ovNum(opts, "ratio", D.ratio), fill = ovStr(opts, "fill", D.fill), stroke = ovStr(opts, "stroke", D.stroke), lw = ovNum(opts, "lineWidth", D.lineWidth);
  ctx.save(); ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r, p.r * ratio, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r, p.r * ratio, 0, 0, Math.PI * 2); ctx.stroke();
}
/** Name tag: centred text with a dark outline under the colour fill. Draws only strings, numbers and booleans; a non-string colour falls back to the default. */
export function nameTag(ctx, x, y, text, color, opts) {
  ovCtx(ctx, "nameTag");
  const t = ovText(text);
  if (t === null || !fin(x) || !fin(y)) return;
  const D = OVERLAY_DEFAULTS.tag, font = ovStr(opts, "font", D.font), lw = ovNum(opts, "lineWidth", D.lineWidth), stroke = ovStr(opts, "stroke", D.stroke), col = typeof color === "string" && color !== "" ? color : D.color;
  const al = opts && (opts.align === "left" || opts.align === "center" || opts.align === "right") ? opts.align : "center";
  ctx.font = font; ctx.textAlign = al;
  if (opts && typeof opts.baseline === "string" && opts.baseline !== "") ctx.textBaseline = opts.baseline;
  if (lw > 0) { ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.strokeText(t, x, y); }
  ctx.fillStyle = col; ctx.fillText(t, x, y);
}
/** Popup opacity at age t seconds: min(1, fadeFrom - t * fadeRate). */
export function popupAlpha(t, opts) { return Math.min(1, ovNum(opts, "fadeFrom", OVERLAY_DEFAULTS.popup.fadeFrom) - t * ovNum(opts, "fadeRate", OVERLAY_DEFAULTS.popup.fadeRate)); }
/** Popup baseline y at age t seconds: y - t * rise. */
export function popupY(y, t, opts) { return y - t * ovNum(opts, "rise", OVERLAY_DEFAULTS.popup.rise); }
/** Floating popups: list of { x, y, t, text, color } (t = age in seconds); each rises and fades. A non-array list draws nothing; items that are bad or fully faded are skipped. The list is never changed. */
export function drawPopups(ctx, list, opts) {
  ovCtx(ctx, "drawPopups");
  if (!Array.isArray(list)) return;
  const D = OVERLAY_DEFAULTS.popup, font = ovStr(opts, "font", D.font), lw = ovNum(opts, "lineWidth", D.lineWidth), stroke = ovStr(opts, "stroke", D.stroke), rise = ovNum(opts, "rise", D.rise);
  ctx.textAlign = "center"; ctx.font = font;
  for (const p of list) {
    if (!isObj(p) || !fin(p.x) || !fin(p.y) || !fin(p.t)) continue;
    const t = ovText(p.text), al = popupAlpha(p.t, opts); if (t === null || !(al > 0)) continue;
    const y = p.y - p.t * rise;
    ctx.globalAlpha = al; ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.strokeText(t, p.x, y); ctx.fillStyle = typeof p.color === "string" && p.color !== "" ? p.color : D.color; ctx.fillText(t, p.x, y); ctx.globalAlpha = 1;
  }
}
/** Frame clear: identity transform, then one filled rectangle (default meadow green #2f4a1c). */
export function clearFrame(ctx, w, h, color) {
  ovCtx(ctx, "clearFrame");
  if (!fin(w) || !fin(h)) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = typeof color === "string" && color !== "" ? color : OVERLAY_DEFAULTS.clear; ctx.fillRect(0, 0, w, h);
}

// ---- v2.5: friend heart overlay helper (FTK row 25 glue, world-render.js line 43). At defaults: the same canvas calls in the same order as the hand-drawn glue. ----
/** v2.5 defaults: today's Forget the Kingdom friend heart. Look options (fill, font, glyph, gap) are OFF by default; turning one on in FTK waits for Splaze's own yes (Look Mode). */
export const FRIEND_HEART_DEFAULTS = Object.freeze({ glyph: "\u2665", fill: "rgba(255,170,200,.9)", font: "bold 13px Georgia", align: "center", gap: 6 });
/** Baseline y of the heart for a critter standing at y: y - h - gap - hop - z as ONE left-to-right expression, exactly like the glue (bit-equal floats). opts: h (drawn height, FTK's SZ), hop, z, gap. */
export function friendHeartY(y, opts) { return y - ovNum(opts, "h", 0) - ovNum(opts, "gap", FRIEND_HEART_DEFAULTS.gap) - ovNum(opts, "hop", 0) - ovNum(opts, "z", 0); }
/** Friend heart: pink bold 13px Georgia heart, centred at x, above a critter at (x, y) of height h that hops hop and floats z. Like FTK, fillStyle, font and textAlign are left set afterwards (no save/restore, no baseline write). Non-finite x or y draws nothing. */
export function drawFriendHeart(ctx, x, y, opts) {
  ovCtx(ctx, "drawFriendHeart");
  if (!fin(x) || !fin(y)) return;
  const D = FRIEND_HEART_DEFAULTS;
  ctx.fillStyle = ovStr(opts, "fill", D.fill); ctx.font = ovStr(opts, "font", D.font); ctx.textAlign = D.align; ctx.fillText(ovStr(opts, "glyph", D.glyph), x, friendHeartY(y, opts));
}


// ---- v2.6: 2D draw helpers (PROPOSED). High-level canvas drawing so game code never needs raw ctx.drawImage / fillRect / getContext / arc / stroke / rotate / filter. ----
// Every helper saves and restores the context state it touches, draws nothing for missing images, and never stores state between calls.
// Non-finite numbers (NaN, Infinity, -Infinity) in any numeric argument or option throw a RangeError naming the helper and parameter,
// so runtime checks (runtime-guard) always see them instead of the helper silently skipping the draw. Omitted (undefined) options keep their defaults.
/** v2.6 release marker (RELEASE stays "0.2.5-proposed" so the sealed v2.5 checks that pin it still hold). */
export const DRAW_RELEASE = "0.2.6-proposed";
export const DRAW_DEFAULTS = Object.freeze({
  bar: Object.freeze({ bg: "rgba(0,0,0,0.7)", fill: "#e8324b", inset: 1, insetY: 1 }),
  flash: Object.freeze({ color: "255, 30, 56", alpha: 0.45 }),
  arc: Object.freeze({ color: "rgba(255,255,255,1)", width: 2, cap: "round" }),
});
const dFin = (v) => typeof v === "number" && Number.isFinite(v);
const dImg = (im) => !!im && typeof im === "object" && ((im.width | 0) > 0 || (im.naturalWidth | 0) > 0 || (im.videoWidth | 0) > 0 || typeof im.getContext === "function" || (typeof ImageBitmap !== "undefined" && im instanceof ImageBitmap));
const dSize = (im, k, nk) => (im[k] | 0) || (im[nk] | 0) || 0;
const dOpt = (o) => (o !== null && typeof o === "object" ? o : {});
const dClamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// v2.6 non-finite guard: a number that is NaN or +/-Infinity is a bug in the caller; throw so it is never silently swallowed.
const dBad = (v) => typeof v === "number" && !Number.isFinite(v);
function dCheck(helper, pairs) {
  for (const [name, v] of pairs) if (dBad(v)) throw new RangeError("sprite-system: " + helper + " got non-finite " + name + " = " + String(v));
}
const SPRITE_NUM_OPTS = ["w", "h", "anchorX", "anchorY", "angle", "scale", "scaleX", "scaleY", "alpha", "flash", "row", "cols"];
function dCheckOpts(helper, o, names) { for (const n of names) if (dBad(o[n])) throw new RangeError("sprite-system: " + helper + " got non-finite opts." + n + " = " + String(o[n])); }

/** getCanvas2D(canvasOrId, options?) -> 2D context. canvasOrId: a canvas element, or its element id (looked up in document). Throws a clear error when there is no 2D context. */
export function getCanvas2D(canvasOrId, options) {
  let c = canvasOrId;
  if (typeof c === "string") c = typeof document !== "undefined" ? document.getElementById(c) : null;
  if (!c || typeof c.getContext !== "function") te("getCanvas2D needs a canvas element or the id of one");
  const ctx = options === undefined ? c.getContext("2d") : c.getContext("2d", options);
  if (!ctx) te("getCanvas2D: the canvas has no 2D context");
  return ctx;
}

/** loadAssets({ key: url, ... }, options?) -> Promise<{ key: image, ... }>. Loads every image; rejects with the failing url. options.loadImage(url) can replace the default browser Image loader. */
export function loadAssets(manifest, options) {
  if (manifest === null || typeof manifest !== "object") return Promise.reject(new TypeError("sprite-system: loadAssets needs an object of { key: url }"));
  const o = dOpt(options);
  const load = typeof o.loadImage === "function" ? o.loadImage : (url) => new Promise((resolve, reject) => {
    if (typeof Image !== "function") { reject(new Error("sprite-system: loadAssets needs a browser Image (or options.loadImage)")); return; }
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error("Failed to load " + url));
    im.src = url;
  });
  const keys = Object.keys(manifest), out = {};
  return Promise.all(keys.map((k) => Promise.resolve().then(() => load(manifest[k])).then((im) => { out[k] = im; }))).then(() => out);
}

// shared placement: (x, y) is the anchor point; anchorX/anchorY are fractions of the drawn size (default 0.5, 0.5 = centred; may be outside 0..1).
function dPlace(ctx, img, sx, sy, sw, sh, x, y, o, dw, dh) {
  const ax = dFin(o.anchorX) ? o.anchorX : 0.5, ay = dFin(o.anchorY) ? o.anchorY : 0.5;
  let kx = dFin(o.scaleX) ? o.scaleX : dFin(o.scale) ? o.scale : 1;
  const ky = dFin(o.scaleY) ? o.scaleY : dFin(o.scale) ? o.scale : 1;
  if (o.flipX === true) kx = -kx;
  const ang = dFin(o.angle) ? o.angle : 0;
  const alpha = dFin(o.alpha) ? dClamp01(o.alpha) : 1;
  if (alpha <= 0 || dw === 0 || dh === 0) return false;
  ctx.save();
  if (alpha !== 1) ctx.globalAlpha = ctx.globalAlpha * alpha;
  const filter = typeof o.filter === "string" && o.filter !== "" ? o.filter : dFin(o.flash) && o.flash > 0 ? "brightness(" + o.flash + ")" : typeof o.tint === "string" && o.tint !== "" ? o.tint : null;
  if (filter) ctx.filter = filter;
  if (x !== 0 || y !== 0) ctx.translate(x, y);
  if (ang !== 0) ctx.rotate(ang);
  if (kx !== 1 || ky !== 1) ctx.scale(kx, ky);
  if (sx === null) ctx.drawImage(img, -ax * dw, -ay * dh, dw, dh);
  else ctx.drawImage(img, sx, sy, sw, sh, -ax * dw, -ay * dh, dw, dh);
  ctx.restore();
  return true;
}

/**
 * drawSprite(ctx, img, x, y, opts?) -> drawn?. Whole image placed at (x, y).
 * opts: w, h (drawn size; default natural size), anchorX, anchorY (0..1 fractions, default centre), angle (radians), flipX,
 * scale, scaleX, scaleY, alpha (0..1), flash (brightness factor, e.g. 2.4), filter (CSS filter string), tint (alias of filter).
 */
export function drawSprite(ctx, img, x, y, opts) {
  ovCtx(ctx, "drawSprite");
  const o = dOpt(opts);
  dCheck("drawSprite", [["x", x], ["y", y]]); dCheckOpts("drawSprite", o, SPRITE_NUM_OPTS);
  if (!dImg(img) || !dFin(x) || !dFin(y)) return false;
  const nw = dSize(img, "naturalWidth", "width") || (img.width | 0), nh = dSize(img, "naturalHeight", "height") || (img.height | 0);
  const dw = dFin(o.w) ? o.w : nw, dh = dFin(o.h) ? o.h : nh;
  if (!(dw >= 0) || !(dh >= 0)) return false;
  return dPlace(ctx, img, null, 0, 0, 0, x, y, o, dw, dh);
}

/**
 * drawSpriteFrame(ctx, sheet, frameIndex, frameW, frameH, x, y, opts?) -> drawn?. One frame of a sprite sheet (horizontal strips by default).
 * opts: as drawSprite, plus row (0-based sheet row, default 0), cols (frames per row; when given, frameIndex wraps into rows). Default drawn size = frameW x frameH.
 */
export function drawSpriteFrame(ctx, sheet, frameIndex, frameW, frameH, x, y, opts) {
  ovCtx(ctx, "drawSpriteFrame");
  dCheck("drawSpriteFrame", [["frameIndex", frameIndex], ["frameW", frameW], ["frameH", frameH], ["x", x], ["y", y]]); dCheckOpts("drawSpriteFrame", dOpt(opts), SPRITE_NUM_OPTS);
  if (!dImg(sheet) || !dFin(x) || !dFin(y) || !dFin(frameW) || !dFin(frameH) || !(frameW > 0) || !(frameH > 0)) return false;
  const o = dOpt(opts);
  let fi = dFin(frameIndex) ? Math.floor(frameIndex) : 0; if (fi < 0) fi = 0;
  let col = fi, row = dFin(o.row) ? Math.floor(o.row) : 0;
  if (dFin(o.cols) && o.cols >= 1) { const c = Math.floor(o.cols); col = fi % c; row = Math.floor(fi / c); }
  const dw = dFin(o.w) ? o.w : frameW, dh = dFin(o.h) ? o.h : frameH;
  if (!(dw >= 0) || !(dh >= 0)) return false;
  return dPlace(ctx, sheet, col * frameW, row * frameH, frameW, frameH, x, y, o, dw, dh);
}

/** drawDecal(ctx, img, x, y, w, h, alpha?, angle?) -> drawn?. Floor decal centred on (x, y). alpha default 1, angle in radians default 0. */
export function drawDecal(ctx, img, x, y, w, h, alpha, angle) {
  dCheck("drawDecal", [["x", x], ["y", y], ["w", w], ["h", h], ["alpha", alpha], ["angle", angle]]);
  return drawSprite(ctx, img, x, y, { w, h, alpha: dFin(alpha) ? alpha : 1, angle: dFin(angle) ? angle : 0 });
}

/**
 * drawTiledFloor(ctx, img, viewX, viewY, viewW, viewH, tileSize, worldW, worldH, opts?) -> tiles drawn.
 * Repeats img every tileSize pixels (tileSize may be a number, or { w, h }) over the world [0, worldW) x [0, worldH), drawing only tiles that touch the view
 * [viewX, viewX + viewW) x [viewY, viewY + viewH). Omit the view (null) to draw every tile. opts.alpha optional.
 */
export function drawTiledFloor(ctx, img, viewX, viewY, viewW, viewH, tileSize, worldW, worldH, opts) {
  ovCtx(ctx, "drawTiledFloor");
  const ts = dOpt(tileSize);
  dCheck("drawTiledFloor", [["viewX", viewX], ["viewY", viewY], ["viewW", viewW], ["viewH", viewH], ["worldW", worldW], ["worldH", worldH], ["opts.alpha", dOpt(opts).alpha]]);
  if (tileSize !== null && typeof tileSize === "object") dCheck("drawTiledFloor", [["tileSize.w", ts.w], ["tileSize.h", ts.h]]); else dCheck("drawTiledFloor", [["tileSize", tileSize]]);
  if (!dImg(img)) return 0;
  const tw = dFin(tileSize) ? tileSize : dFin(ts.w) ? ts.w : dSize(img, "naturalWidth", "width");
  const th = dFin(tileSize) ? tileSize : dFin(ts.h) ? ts.h : dSize(img, "naturalHeight", "height");
  if (!(tw > 0) || !(th > 0)) return 0;
  const W = dFin(worldW) ? worldW : Infinity, H = dFin(worldH) ? worldH : Infinity;
  const useView = dFin(viewX) && dFin(viewY) && dFin(viewW) && dFin(viewH);
  const x0 = useView ? Math.max(0, Math.floor(viewX / tw) * tw) : 0;
  const y0 = useView ? Math.max(0, Math.floor(viewY / th) * th) : 0;
  const x1 = Math.min(W, useView ? viewX + viewW : W), y1 = Math.min(H, useView ? viewY + viewH : H);
  const o = dOpt(opts), alpha = dFin(o.alpha) ? dClamp01(o.alpha) : 1;
  if (alpha <= 0) return 0;
  let n = 0;
  if (alpha !== 1) { ctx.save(); ctx.globalAlpha = ctx.globalAlpha * alpha; }
  for (let gx = x0; gx < x1; gx += tw) for (let gy = y0; gy < y1; gy += th) {
    const cw = Math.min(tw, W - gx), ch = Math.min(th, H - gy);
    if (cw === tw && ch === th) ctx.drawImage(img, gx, gy, tw, th);
    else { const iw = dSize(img, "naturalWidth", "width") || tw, ih = dSize(img, "naturalHeight", "height") || th; ctx.drawImage(img, 0, 0, iw * cw / tw, ih * ch / th, gx, gy, cw, ch); }
    n++;
  }
  if (alpha !== 1) ctx.restore();
  return n;
}

/**
 * drawBar(ctx, x, y, w, h, ratio, opts?) -> drawn?. World-space bar whose LEFT edge is x (top edge y). ratio 0..1 is clamped.
 * opts: bg (default rgba(0,0,0,0.7)), fill (default #e8324b), inset (horizontal inset of the fill, default 1), insetY (vertical inset, default inset), anchorX (0 = left edge, 0.5 = centred on x), alpha.
 */
export function drawBar(ctx, x, y, w, h, ratio, opts) {
  ovCtx(ctx, "drawBar");
  dCheck("drawBar", [["x", x], ["y", y], ["w", w], ["h", h], ["ratio", ratio]]); dCheckOpts("drawBar", dOpt(opts), ["inset", "insetY", "anchorX", "alpha"]);
  if (!dFin(x) || !dFin(y) || !dFin(w) || !dFin(h) || !(w > 0) || !(h > 0)) return false;
  const o = dOpt(opts), D = DRAW_DEFAULTS.bar;
  const r = dFin(ratio) ? dClamp01(ratio) : 0;
  const ix = dFin(o.inset) ? o.inset : D.inset, iy = dFin(o.insetY) ? o.insetY : dFin(o.inset) ? o.inset : D.insetY;
  const left = x - (dFin(o.anchorX) ? o.anchorX : 0) * w;
  ctx.save();
  if (dFin(o.alpha)) ctx.globalAlpha = ctx.globalAlpha * dClamp01(o.alpha);
  ctx.fillStyle = ovStr(o, "bg", D.bg); ctx.fillRect(left, y, w, h);
  const fw = (w - 2 * ix) * r;
  if (fw > 0 && h - 2 * iy > 0) { ctx.fillStyle = ovStr(o, "fill", D.fill); ctx.fillRect(left + ix, y + iy, fw, h - 2 * iy); }
  ctx.restore();
  return true;
}

/** drawRect(ctx, x, y, w, h, color?, alpha?) -> drawn?. Filled rectangle (screen overlays, panels). */
export function drawRect(ctx, x, y, w, h, color, alpha) {
  ovCtx(ctx, "drawRect");
  dCheck("drawRect", [["x", x], ["y", y], ["w", w], ["h", h], ["alpha", alpha]]);
  if (!dFin(x) || !dFin(y) || !dFin(w) || !dFin(h)) return false;
  ctx.save();
  if (dFin(alpha)) ctx.globalAlpha = ctx.globalAlpha * dClamp01(alpha);
  ctx.fillStyle = typeof color === "string" && color !== "" ? color : "#000000";
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  return true;
}

/** drawScreenFlash(ctx, w, h, strength, opts?) -> drawn?. Full-view colour flash: strength 0..1 times opts.alpha (default 0.45) of opts.color (default "255, 30, 56"). Draws nothing when strength <= 0. */
export function drawScreenFlash(ctx, w, h, strength, opts) {
  ovCtx(ctx, "drawScreenFlash");
  dCheck("drawScreenFlash", [["w", w], ["h", h], ["strength", strength], ["opts.alpha", dOpt(opts).alpha]]);
  if (!dFin(w) || !dFin(h) || !dFin(strength) || !(strength > 0)) return false;
  const o = dOpt(opts), a = dClamp01(strength) * (dFin(o.alpha) ? o.alpha : DRAW_DEFAULTS.flash.alpha);
  return drawRect(ctx, 0, 0, w, h, "rgba(" + ovStr(o, "color", DRAW_DEFAULTS.flash.color) + ", " + a.toFixed(3) + ")");
}

/** drawArcStroke(ctx, x, y, radius, startAngle, endAngle, opts?) -> drawn?. Stroked arc centred on (x, y) (sword sweeps, rings). opts: color, width, cap ("round" default), alpha, counterClockwise. */
export function drawArcStroke(ctx, x, y, radius, startAngle, endAngle, opts) {
  ovCtx(ctx, "drawArcStroke");
  dCheck("drawArcStroke", [["x", x], ["y", y], ["radius", radius], ["startAngle", startAngle], ["endAngle", endAngle]]); dCheckOpts("drawArcStroke", dOpt(opts), ["width", "alpha"]);
  if (!dFin(x) || !dFin(y) || !dFin(radius) || !dFin(startAngle) || !dFin(endAngle) || !(radius >= 0)) return false;
  const o = dOpt(opts), D = DRAW_DEFAULTS.arc;
  ctx.save();
  if (dFin(o.alpha)) ctx.globalAlpha = ctx.globalAlpha * dClamp01(o.alpha);
  ctx.beginPath();
  ctx.arc(x, y, radius, startAngle, endAngle, o.counterClockwise === true);
  ctx.strokeStyle = ovStr(o, "color", D.color);
  ctx.lineWidth = dFin(o.width) ? o.width : D.width;
  ctx.lineCap = ovStr(o, "cap", D.cap);
  ctx.stroke();
  ctx.restore();
  return true;
}

/** withTransform(ctx, x, y, angle?, scaleX?, scaleY?, fn) -> fn result. Runs fn(ctx) with the context moved/rotated/scaled, then restores it exactly. */
export function withTransform(ctx, x, y, angle, scaleX, scaleY, fn) {
  ovCtx(ctx, "withTransform");
  dCheck("withTransform", [["x", x], ["y", y], ["angle", angle], ["scaleX", scaleX], ["scaleY", scaleY]]);
  ctx.save();
  try {
    if (dFin(x) && dFin(y) && (x !== 0 || y !== 0)) ctx.translate(x, y);
    if (dFin(angle) && angle !== 0) ctx.rotate(angle);
    if ((dFin(scaleX) && scaleX !== 1) || (dFin(scaleY) && scaleY !== 1)) ctx.scale(dFin(scaleX) ? scaleX : 1, dFin(scaleY) ? scaleY : 1);
    return typeof fn === "function" ? fn(ctx) : undefined;
  } finally { ctx.restore(); }
}


// ---- v2.7 additions (2026-12-19, PROPOSED): drawStrokeRect, drawEllipseStroke, nameTag align/baseline ----

/** drawStrokeRect(ctx, x, y, w, h, opts?) -> drawn?. Stroked rectangle (hitboxes, UI panels, debug overlays). opts: color, width, alpha, dash. */
export function drawStrokeRect(ctx, x, y, w, h, opts) {
  ovCtx(ctx, "drawStrokeRect");
  dCheck("drawStrokeRect", [["x", x], ["y", y], ["w", w], ["h", h]]); dCheckOpts("drawStrokeRect", dOpt(opts), ["width", "alpha"]);
  if (!dFin(x) || !dFin(y) || !dFin(w) || !dFin(h)) return false;
  const o = dOpt(opts);
  ctx.save();
  if (dFin(o.alpha)) ctx.globalAlpha = ctx.globalAlpha * dClamp01(o.alpha);
  ctx.strokeStyle = ovStr(o, "color", "#ffffff");
  ctx.lineWidth = dFin(o.width) ? o.width : 1;
  if (Array.isArray(o.dash) && typeof ctx.setLineDash === "function") ctx.setLineDash(o.dash);
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
  return true;
}

/** drawEllipseStroke(ctx, x, y, rx, ry, opts?) -> drawn?. Stroked ellipse centred on (x, y) (top-down ground aura rings). opts: color, width, alpha, rotation, startAngle, endAngle. */
export function drawEllipseStroke(ctx, x, y, rx, ry, opts) {
  ovCtx(ctx, "drawEllipseStroke");
  dCheck("drawEllipseStroke", [["x", x], ["y", y], ["rx", rx], ["ry", ry]]); dCheckOpts("drawEllipseStroke", dOpt(opts), ["width", "alpha", "rotation", "startAngle", "endAngle"]);
  if (!dFin(x) || !dFin(y) || !dFin(rx) || !dFin(ry) || !(rx >= 0) || !(ry >= 0)) return false;
  const o = dOpt(opts), D = DRAW_DEFAULTS.arc;
  ctx.save();
  if (dFin(o.alpha)) ctx.globalAlpha = ctx.globalAlpha * dClamp01(o.alpha);
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, dFin(o.rotation) ? o.rotation : 0, dFin(o.startAngle) ? o.startAngle : 0, dFin(o.endAngle) ? o.endAngle : Math.PI * 2);
  ctx.strokeStyle = ovStr(o, "color", D.color);
  ctx.lineWidth = dFin(o.width) ? o.width : D.width;
  ctx.stroke();
  ctx.restore();
  return true;
}

// ---- v2.8 additions (2026-12-26, PROPOSED): socketed child sprites ----
// Pure socket transform core for weapons, shields and multi-part boss limbs. Works for stateless drawSprite / drawSpriteFrame
// loops and for createSprites() placements. Mesh internals stay in sprite-mesh-deformer: a parent may carry a plain
// meshSample object ({ nx, ny, angle, scaleX, scaleY, backFacing, flipX }) from sampleMeshSocket(); this file never reads mesh vertices.
// Non-finite numbers never reach a canvas transform: resolveSocket returns visible: false with finite fallback values,
// and the draw helpers skip the draw.
export const SOCKET_RELEASE = "0.2.8-proposed";

const skFin = (v) => typeof v === "number" && Number.isFinite(v);
const skObj = (o) => (o !== null && typeof o === "object" ? o : {});
function skBad(v) { return typeof v === "number" && !Number.isFinite(v); }

function skScale(p, axis) {
  const s = skFin(p.scale) ? p.scale : 1;
  return skFin(p[axis]) ? p[axis] : s;
}

function skSwapLayer(layer) {
  if (typeof layer === "number") return layer === 0 ? 0 : -layer;
  if (layer === "back") return "front";
  if (layer === "front") return "back";
  return layer;
}

/** Numeric sort key of a resolved layer: "back" = -1, "front" = 0, a number = itself. Back group: key < 0. */
export function socketLayerKey(layer) {
  if (typeof layer === "number" && Number.isFinite(layer)) return layer;
  return layer === "back" ? -1 : 0;
}

/**
 * resolveSocket(parent, socket, opts?) -> { x, y, angle, flipX, scaleX, scaleY, layer, backFacing, visible, w, h, anchorX, anchorY }
 * parent: { x, y, w = 0, h = 0, anchorX = 0.5, anchorY = 0.5, angle = 0, flipX = false, scale = 1, scaleX, scaleY, meshSample?, backFacing? }
 *   (x, y) is the parent's anchor point, the same point drawSprite places the parent at. w, h are the parent's drawn size before scale.
 *   A result of resolveSocket is itself a valid parent (chained sockets).
 * socket: { u?, v?, ox = 0, oy = 0, angle = 0, mirrorAngle = true, mirrorOffset = true, inheritRotation = true, inheritScale = true,
 *   inheritFlip = true, flipX = false, scaleX = 1, scaleY = 1, layer = "front", flipLayerOnBackFacing = true, visible = true }
 *   (u, v): normalized point on the parent rect (0..1, rest pose). Replaced by parent.meshSample.nx/ny when a meshSample is given
 *   (or opts.meshSample). (ox, oy): pixel nudge from that point in parent-local pixels, scaled by the parent's scale when inheritScale.
 *   With no u/v and no meshSample, the socket starts at the parent's anchor, so (ox, oy) alone is an offset from the anchor.
 * flipX: parent.flipX mirrors the local x offset and negates the local angle (socket.angle + meshSample.angle), then parent.angle rotates.
 *   mirrorOffset / mirrorAngle false opt out. Child flipX = socket.flipX XOR parent.flipX (when inheritFlip).
 * layer: "front", "back" or a number (< 0 = behind the parent). Swapped front <-> back (number negated) when backFacing and flipLayerOnBackFacing.
 * backFacing: meshSample.backFacing, else parent.backFacing, else false.
 * w, h, anchorX, anchorY: child size for chaining, from opts.child or socket.child ({ w, h, anchorX, anchorY }); default w/h 0, anchor 0.5.
 * Non-finite numeric input, or a meshSample without finite nx/ny: visible false, all numbers finite.
 */
export function resolveSocket(parent, socket, opts = {}) {
  const p = skObj(parent), s = skObj(socket), o = skObj(opts);
  const ms = skObj(o.meshSample !== undefined ? o.meshSample : p.meshSample);
  const hasMesh = (o.meshSample !== undefined && o.meshSample !== null) || (p.meshSample !== undefined && p.meshSample !== null);
  const child = skObj(o.child !== undefined ? o.child : s.child);
  const safe = (x, d) => (skFin(x) ? x : d);
  const out = {
    x: safe(p.x, 0), y: safe(p.y, 0), angle: 0, flipX: false, scaleX: 1, scaleY: 1,
    layer: typeof s.layer === "string" || typeof s.layer === "number" ? s.layer : "front",
    backFacing: false, visible: false,
    w: safe(child.w, 0), h: safe(child.h, 0),
    anchorX: safe(child.anchorX, 0.5), anchorY: safe(child.anchorY, 0.5),
  };
  const nums = [p.x, p.y, p.w, p.h, p.anchorX, p.anchorY, p.angle, p.scale, p.scaleX, p.scaleY,
    s.u, s.v, s.ox, s.oy, s.angle, s.scaleX, s.scaleY, s.layer,
    child.w, child.h, child.anchorX, child.anchorY];
  if (!skFin(p.x) || !skFin(p.y)) return out;
  if (nums.some(skBad)) return out;
  if (hasMesh && (!skFin(ms.nx) || !skFin(ms.ny) || skBad(ms.angle) || skBad(ms.scaleX) || skBad(ms.scaleY))) return out;

  const ax = skFin(p.anchorX) ? p.anchorX : 0.5, ay = skFin(p.anchorY) ? p.anchorY : 0.5;
  const pw = skFin(p.w) ? p.w : 0, ph = skFin(p.h) ? p.h : 0;
  const pkx = skScale(p, "scaleX"), pky = skScale(p, "scaleY");
  const inheritScale = s.inheritScale !== false;
  const kx = inheritScale ? pkx : 1, ky = inheritScale ? pky : 1;

  let nx, ny;
  if (hasMesh) { nx = ms.nx; ny = ms.ny; }
  else if (s.u !== undefined || s.v !== undefined) {
    nx = skFin(s.u) ? s.u : ax;
    ny = skFin(s.v) ? s.v : ay;
  } else { nx = ax; ny = ay; }

  let lx = (nx - ax) * pw * kx;
  let ly = (ny - ay) * ph * ky;
  let ox = (skFin(s.ox) ? s.ox : 0) * kx;
  let oy = (skFin(s.oy) ? s.oy : 0) * ky;
  const mirrored = p.flipX === true;
  if (mirrored && s.mirrorOffset !== false) { lx = -lx; ox = -ox; }
  lx += ox; ly += oy;

  const pang = skFin(p.angle) ? p.angle : 0;
  if (s.inheritRotation !== false && pang !== 0) {
    const c = Math.cos(pang), sn = Math.sin(pang);
    const rx = lx * c - ly * sn, ry = lx * sn + ly * c;
    lx = rx; ly = ry;
  }
  out.x = p.x + lx;
  out.y = p.y + ly;

  const meshAngle = hasMesh && skFin(ms.angle) ? ms.angle : 0;
  const meshAlreadyMirrored = hasMesh && ms.flipX === true;
  let local = (skFin(s.angle) ? s.angle : 0) + meshAngle;
  if (mirrored && s.mirrorAngle !== false) {
    // The mesh sample's angle is already negated when it was sampled with flipX; do not negate it twice.
    local = meshAlreadyMirrored ? -(skFin(s.angle) ? s.angle : 0) + meshAngle : -local;
  }
  out.angle = local + (s.inheritRotation !== false ? pang : 0);

  let flip = s.flipX === true;
  if (s.inheritFlip !== false && mirrored) flip = !flip;
  if (hasMesh && ms.flipX === true && p.flipX === undefined && s.inheritFlip !== false) flip = !flip;
  out.flipX = flip;

  const msx = hasMesh && skFin(ms.scaleX) ? Math.abs(ms.scaleX) : 1;
  const msy = hasMesh && skFin(ms.scaleY) ? Math.abs(ms.scaleY) : 1;
  out.scaleX = Math.abs(kx) * msx * (skFin(s.scaleX) ? s.scaleX : 1);
  out.scaleY = Math.abs(ky) * msy * (skFin(s.scaleY) ? s.scaleY : 1);

  const back = hasMesh ? ms.backFacing === true : p.backFacing === true;
  out.backFacing = back;
  let layer = out.layer;
  if (back && s.flipLayerOnBackFacing !== false) layer = skSwapLayer(layer);
  out.layer = layer;
  out.visible = s.visible !== false && p.visible !== false;
  if (![out.x, out.y, out.angle, out.scaleX, out.scaleY].every(Number.isFinite)) {
    out.x = p.x; out.y = p.y; out.angle = 0; out.scaleX = 1; out.scaleY = 1; out.visible = false;
  }
  return out;
}

function skChildOpts(childOpts, res) {
  const c = skObj(childOpts);
  const o = { ...c };
  const base = skFin(c.scale) ? c.scale : 1;
  o.scaleX = (skFin(c.scaleX) ? c.scaleX : base) * res.scaleX;
  o.scaleY = (skFin(c.scaleY) ? c.scaleY : base) * res.scaleY;
  delete o.scale;
  o.angle = res.angle + (skFin(c.angle) ? c.angle : 0);
  o.flipX = (c.flipX === true) !== (res.flipX === true);
  return o;
}

function skAttach(res, childOpts) {
  const c = skObj(childOpts);
  if (skFin(c.w)) res.w = c.w * res.scaleX;
  if (skFin(c.h)) res.h = c.h * res.scaleY;
  if (skFin(c.anchorX)) res.anchorX = c.anchorX; // drawSprite keeps the anchor point fixed under flipX
  if (skFin(c.anchorY)) res.anchorY = c.anchorY;
  return res;
}

/**
 * drawSocketedChild(ctx, img, parent, socket, childOpts?) -> resolved socket transform.
 * Draws img with drawSprite so the child's own anchor (childOpts.anchorX/anchorY, e.g. the sword hilt) sits on the resolved (x, y).
 * childOpts: drawSprite opts (w, h, anchorX, anchorY, angle added to the socket angle, flipX toggles the socket flip, scale...).
 * Skips drawing when resolved.visible is false. The returned transform is parent-compatible for a grandchild socket
 * (its w/h are the child's drawn size, its anchor is the child's grip).
 */
export function drawSocketedChild(ctx, img, parent, socket, childOpts = {}) {
  const res = resolveSocket(parent, socket, skObj(childOpts).socketOpts);
  skAttach(res, childOpts);
  if (!res.visible) return res;
  const o = skChildOpts(childOpts, res);
  res.drawn = drawSprite(ctx, img, res.x, res.y, o);
  return res;
}

/** drawSocketedChildFrame(ctx, sheet, frameIndex, frameW, frameH, parent, socket, childOpts?) -> resolved socket transform. As drawSocketedChild, via drawSpriteFrame. */
export function drawSocketedChildFrame(ctx, sheet, frameIndex, frameW, frameH, parent, socket, childOpts = {}) {
  const res = resolveSocket(parent, socket, skObj(childOpts).socketOpts);
  skAttach(res, childOpts);
  if (skBad(frameIndex) || skBad(frameW) || skBad(frameH)) { res.visible = false; res.drawn = false; return res; }
  if (!res.visible) return res;
  const o = skChildOpts(childOpts, res);
  res.drawn = drawSpriteFrame(ctx, sheet, frameIndex, frameW, frameH, res.x, res.y, o);
  return res;
}

/**
 * drawWithSockets(ctx, drawParentFn, parent, children) -> [{ ...resolved, index, drawn }]
 * 3 passes: "back" children (layer "back" or number < 0, sorted by layer key, stable) -> drawParentFn(ctx, parent) ->
 * "front" children (sorted, stable). Layer swaps on backFacing are already applied by resolveSocket.
 * Each child: { img, socket, opts } | { sheet, frameIndex, frameW, frameH, socket, opts } | { socket, draw(ctx, resolved), opts }.
 * opts.child / opts.socketOpts as in drawSocketedChild. Invisible children are not drawn.
 */
export function drawWithSockets(ctx, drawParentFn, parent, children) {
  const list = Array.isArray(children) ? children : [];
  const items = list.map((ch, index) => {
    const c = skObj(ch);
    const opts = skObj(c.opts);
    const resolved = resolveSocket(parent, c.socket, opts.socketOpts !== undefined ? opts.socketOpts : (c.socketOpts || {}));
    skAttach(resolved, opts);
    return { ch: c, opts, resolved, index, key: socketLayerKey(resolved.layer) };
  });
  const byKey = (a, b) => (a.key - b.key) || (a.index - b.index);
  const back = items.filter((it) => it.key < 0).sort(byKey);
  const front = items.filter((it) => !(it.key < 0)).sort(byKey);
  const drawOne = (it) => {
    const { ch, opts, resolved } = it;
    resolved.drawn = false;
    if (!resolved.visible) return;
    if (typeof ch.draw === "function") { ch.draw(ctx, resolved); resolved.drawn = true; return; }
    const o = skChildOpts(opts, resolved);
    if (ch.sheet !== undefined) resolved.drawn = drawSpriteFrame(ctx, ch.sheet, ch.frameIndex ?? 0, ch.frameW, ch.frameH, resolved.x, resolved.y, o);
    else if (ch.img !== undefined) resolved.drawn = drawSprite(ctx, ch.img, resolved.x, resolved.y, o);
  };
  for (const it of back) drawOne(it);
  if (typeof drawParentFn === "function") drawParentFn(ctx, parent);
  for (const it of front) drawOne(it);
  return items.map((it) => ({ ...it.resolved, index: it.index }));
}

export default { createSprites, parseClips, parseColor, sheetName, SpriteSystemError, NAME, VERSION, DEFAULTS, EFFECT_LIMITS, RELEASE, SUN, windAt, swaySkew, rustleStep, walksThrough, occludes, sortByY, createWorldFX, clipFrame, hopOffset, flapScale, breatheScale, swingCurve, bobOffset, swingAngle, alphaMask, alphaMaskFromRGBA, alphaMaskFromRows, alphaAt, spriteBounds, hitAlpha, hitAlphaBox, pickAlpha, OVERLAY_DEFAULTS, contactShadow, selectionRing, nameTag, popupAlpha, popupY, drawPopups, clearFrame, FRIEND_HEART_DEFAULTS, friendHeartY, drawFriendHeart, getCanvas2D, loadAssets, drawSprite, drawSpriteFrame, drawDecal, drawTiledFloor, drawBar, drawRect, drawScreenFlash, drawArcStroke, withTransform, DRAW_RELEASE, DRAW_DEFAULTS , drawStrokeRect, drawEllipseStroke, resolveSocket, drawSocketedChild, drawSocketedChildFrame, drawWithSockets, socketLayerKey, SOCKET_RELEASE };
