/**
 * Hit-check System v1 (0.1.0-proposed). Generic drop-in brick for browser canvas games. Zero imports.
 * Decides "did this sprite touch that one" on the art's real box: the trimmed art box after flip, scale about the pivot and
 * rotate (an oriented box, not the bigger upright box around it), shrunk or grown by `hitbox` in the sprite's own axes.
 * A `swept` entry hits anything its box crossed between its last and its current pose, so a fast shot cannot skip through.
 * Works with 2D Sprite System v2 sprites through their public API only (bounds, angle, scaleX, scaleY, rotate, scale, visible,
 * opacity, removed); a sprite with only bounds() works too, as an upright box. Look Mode: it never draws and never changes a
 * sprite. Status PROPOSED, not DONE.
 */

export const NAME = "hit-check";
export const VERSION = "0.1.0-proposed";
export const DEFAULTS = Object.freeze({ group: "default", hitbox: 1, swept: false, invisible: "skip" });
/** maxSteps: most sample poses along one swept path; hitboxMax: largest hitbox fraction. */
export const LIMITS = Object.freeze({ maxSteps: 256, hitboxMax: 4 });

const te = (m) => { throw new TypeError("hit-check: " + m); };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const EPS = 1e-9;
const OPTION_KEYS = ["group", "hitbox", "swept", "invisible"];

const nameOf = (v, what) => { if (typeof v !== "string" || !v) te(what + " must be a non-empty string"); return v; };
function fraction(v, what) {
  if (!fin(v) || v <= 0 || v > LIMITS.hitboxMax) te(what + " must be a number above 0 and up to " + LIMITS.hitboxMax);
  return v;
}
/** hitbox option -> [fx, fy]: a number is both sides, [fx, fy] is width and height. */
function hitboxPair(h) {
  if (h === undefined) return [DEFAULTS.hitbox, DEFAULTS.hitbox];
  if (Array.isArray(h)) { if (h.length !== 2) te("hitbox must be a number or [width, height]"); return [fraction(h[0], "hitbox width"), fraction(h[1], "hitbox height")]; }
  const f = fraction(h, "hitbox");
  return [f, f];
}

/** The oriented box of a sprite: { cx, cy, hx, hy, a (radians, clockwise on screen), r (reach) } or null (no box). */
function readPose(s, fx, fy) {
  if (!s || s.removed === true || typeof s.bounds !== "function") return null;
  const b = s.bounds();
  if (!b) return null;
  let cx, cy, hx, hy, a = 0;
  const deg = typeof s.angle === "number" ? s.angle % 360 : 0;
  // only a sprite that really turns (a finite angle, rotate() and scale() to probe with, a finite scale) is read as an oriented box
  const turns = deg !== 0 && fin(deg) && typeof s.rotate === "function" && typeof s.scale === "function" && fin(s.scaleX) && fin(s.scaleY);
  if (!turns) {
    cx = b.x + b.w / 2; cy = b.y + b.h / 2; hx = b.w / 2; hy = b.h / 2;
  } else {
    // bounds() of a turned sprite is the upright box around the turned art. Read the art's own box by setting angle 0 and
    // scale 1, then scale 2 (that shows the pivot), and put everything back exactly as it was.
    const A = s.angle, SX = s.scaleX, SY = s.scaleY;
    let b1, b2;
    try { s.rotate(0); s.scale(1, 1); b1 = s.bounds(); s.scale(2, 2); b2 = s.bounds(); }
    finally { s.scale(SX, SY); s.rotate(A); }
    if (!b1 || !b2) return null;
    const px = 2 * b1.x - b2.x, py = 2 * b1.y - b2.y;
    const ccx = (b1.x + b1.w / 2 - px) * SX, ccy = (b1.y + b1.h / 2 - py) * SY;
    a = deg * Math.PI / 180;
    const co = Math.cos(a), si = Math.sin(a);
    cx = px + ccx * co - ccy * si; cy = py + ccx * si + ccy * co;
    hx = b1.w / 2 * Math.abs(SX); hy = b1.h / 2 * Math.abs(SY);
  }
  hx *= fx; hy *= fy;
  if (!(hx > 0 && hy > 0 && fin(cx) && fin(cy) && fin(a))) return null;   // scale 0, or a position that is NaN or infinite: no box
  return { cx, cy, hx, hy, a, r: Math.hypot(hx, hy) };
}

/** Do two oriented boxes overlap? Touching edges do not count (the overlap must be deeper than a billionth of a pixel). */
function overlap(p, q) {
  const dx = q.cx - p.cx, dy = q.cy - p.cy;
  const pc = Math.cos(p.a), ps = Math.sin(p.a), qc = Math.cos(q.a), qs = Math.sin(q.a);
  const axes = [[pc, ps], [-ps, pc], [qc, qs], [-qs, qc]];
  for (const [ux, uy] of axes) {
    const rp = p.hx * Math.abs(ux * pc + uy * ps) + p.hy * Math.abs(-ux * ps + uy * pc);
    const rq = q.hx * Math.abs(ux * qc + uy * qs) + q.hy * Math.abs(-ux * qs + uy * qc);
    if (Math.abs(dx * ux + dy * uy) >= rp + rq - EPS) return false;
  }
  return true;
}

const wrap = (d) => { const t = (d + Math.PI) % (2 * Math.PI); return (t < 0 ? t + 2 * Math.PI : t) - Math.PI; };
function lerpPose(p, q, t) {
  const hx = p.hx + (q.hx - p.hx) * t, hy = p.hy + (q.hy - p.hy) * t;
  return { cx: p.cx + (q.cx - p.cx) * t, cy: p.cy + (q.cy - p.cy) * t, hx, hy, a: p.a + wrap(q.a - p.a) * t, r: Math.hypot(hx, hy) };
}
const travelOf = (p, q) => Math.hypot(q.cx - p.cx, q.cy - p.cy) + Math.abs(wrap(q.a - p.a)) * Math.max(p.r, q.r) + Math.abs(q.hx - p.hx) + Math.abs(q.hy - p.hy);
const rigid = (p, q) => Math.abs(wrap(q.a - p.a)) < 1e-12 && Math.abs(q.hx - p.hx) < 1e-12 && Math.abs(q.hy - p.hy) < 1e-12;
/**
 * Exact first contact of two boxes that only slide (same angle and size at both ends): along each of the four box axes the
 * boxes overlap during one stretch of time; they touch when the four stretches (and the frame, 0 to 1) share some time.
 * a0 / b0 are the poses at the start of the frame (used only when swept), a1 / b1 at the end. Returns { t, pa, pb } or null.
 */
function exactContact(a0, a1, b0, b1, sa, sb) {
  const A0 = sa ? a0 : a1, B0 = sb ? b0 : b1;
  const dx = B0.cx - A0.cx, dy = B0.cy - A0.cy;
  const wx = (sb ? b1.cx - b0.cx : 0) - (sa ? a1.cx - a0.cx : 0), wy = (sb ? b1.cy - b0.cy : 0) - (sa ? a1.cy - a0.cy : 0);
  const pc = Math.cos(a1.a), ps = Math.sin(a1.a), qc = Math.cos(b1.a), qs = Math.sin(b1.a);
  let lo = 0, hi = 1;
  for (const [ux, uy] of [[pc, ps], [-ps, pc], [qc, qs], [-qs, qc]]) {
    const rp = a1.hx * Math.abs(ux * pc + uy * ps) + a1.hy * Math.abs(-ux * ps + uy * pc);
    const rq = b1.hx * Math.abs(ux * qc + uy * qs) + b1.hy * Math.abs(-ux * qs + uy * qc);
    const S = rp + rq - EPS, D = dx * ux + dy * uy, W = wx * ux + wy * uy;
    if (Math.abs(W) < 1e-12) { if (Math.abs(D) >= S) return null; continue; }
    let t1 = (-S - D) / W, t2 = (S - D) / W;
    if (t1 > t2) { const k = t1; t1 = t2; t2 = k; }
    lo = Math.max(lo, t1); hi = Math.min(hi, t2);
    if (lo >= hi) return null;
  }
  return { t: lo, pa: sa ? lerpPose(a0, a1, lo) : a1, pb: sb ? lerpPose(b0, b1, lo) : b1 };
}
/** The box of a pose as upright extents: half width and half height of the box around the turned box. */
const reachX = (p) => p.hx * Math.abs(Math.cos(p.a)) + p.hy * Math.abs(Math.sin(p.a));
const reachY = (p) => p.hx * Math.abs(Math.sin(p.a)) + p.hy * Math.abs(Math.cos(p.a));

function corners(p) {
  const co = Math.cos(p.a), si = Math.sin(p.a), out = [];
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out.push({ x: p.cx + u * p.hx * co - v * p.hy * si, y: p.cy + u * p.hx * si + v * p.hy * co });
  return out;
}
/** Public shape of a pose: the oriented box (cx, cy, w, h, angle in degrees, corners) and the upright box around it (x, y, bw, bh). */
function publicBox(p) {
  const ex = reachX(p), ey = reachY(p);
  return { cx: p.cx, cy: p.cy, w: 2 * p.hx, h: 2 * p.hy, angle: p.a * 180 / Math.PI, corners: corners(p), x: p.cx - ex, y: p.cy - ey, bw: 2 * ex, bh: 2 * ey };
}
/** Where two overlapping boxes meet, roughly: the centre of the overlap of the upright boxes around them. */
function contactPoint(p, q) {
  const x0 = Math.max(p.cx - reachX(p), q.cx - reachX(q)), x1 = Math.min(p.cx + reachX(p), q.cx + reachX(q));
  const y0 = Math.max(p.cy - reachY(p), q.cy - reachY(q)), y1 = Math.min(p.cy + reachY(p), q.cy + reachY(q));
  return x1 >= x0 && y1 >= y0 ? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } : { x: (p.cx + q.cx) / 2, y: (p.cy + q.cy) / 2 };
}

/**
 * boxOf(sprite, hitbox?) -> { cx, cy, w, h, angle, corners, x, y, bw, bh } or null. The world box the hit check uses for a sprite
 * (hitbox: 1 by default, a number or [width, height]); null when the sprite has no box (sheet not loaded, scale 0, removed).
 */
export function boxOf(sprite, hitbox) {
  const [fx, fy] = hitboxPair(hitbox);
  const p = readPose(sprite, fx, fy);
  return p ? publicBox(p) : null;
}

/**
 * createHits(options?) -> hit checker. options: { maxSteps } (most sample poses along one swept path, default 256).
 * Instances share nothing.
 */
export function createHits(options) {
  if (options !== undefined && !isObj(options)) te("options must be an object");
  const o = { maxSteps: LIMITS.maxSteps, ...(options || {}) };
  if (!Number.isInteger(o.maxSteps) || o.maxSteps < 1 || o.maxSteps > 4096) te("maxSteps must be a whole number from 1 to 4096");

  const entries = [];              // live entries, in the order added
  const bySprite = new Map();      // sprite -> entry
  const rules = [];                // { id, a, b, cb, dead, touch: Set of "idA|idB" pairs touching now }
  let ids = 0, ruleIds = 0, time = 0, updating = false;
  const problems = [];
  const seen = new Set();
  const report = (code, message, extra) => {
    const key = code + "|" + message;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push({ code, message, ...(extra || {}) });
  };

  const pose = (e) => readPose(e.sprite, e.fx, e.fy);
  /** A sprite can be hit while it is on screen: not hidden, not fully faded (opacity 0), not removed. */
  function solid(e) {
    const s = e.sprite;
    if (s.removed === true) return false;
    if (e.invisible === "hit") return true;
    if (s.visible === false) return false;
    const op = typeof s.opacity === "number" ? s.opacity : 1;
    return op > 0;
  }
  const currentPose = (e) => (solid(e) ? pose(e) : null);

  function dropEntry(e) {
    if (e.dead) return false;
    e.dead = true;
    const i = entries.indexOf(e);
    if (i >= 0) entries.splice(i, 1);
    if (bySprite.get(e.sprite) === e) bySprite.delete(e.sprite);
    return true;
  }

  function makeHandle(e) {
    return {
      get id() { return e.id; },
      get sprite() { return e.sprite; },
      get group() { return e.group; },
      get hitbox() { return [e.fx, e.fy]; },
      get swept() { return e.swept; },
      get active() { return !e.dead && e.sprite.removed !== true; },
      /** Stop tracking this sprite (the sprite itself is left alone). */
      remove() { return dropEntry(e); },
      /** The sprite was moved on purpose (a respawn): the next update does not sweep from the old place. */
      teleport() { if (!e.dead) e.cur = currentPose(e); return this; },
      /** The box used now (see boxOf), or null. */
      box() { const p = pose(e); return p ? publicBox(p) : null; }
    };
  }

  function entryOf(x) {
    if (x && typeof x === "object" && bySprite.has(x)) return bySprite.get(x);
    if (x && typeof x === "object") for (const e of entries) if (e.handle === x) return e;
    return null;
  }

  /** First sample along the path where the two boxes overlap: { t, pa, pb } or null. */
  function firstContact(A, B) {
    const sa = !!(A.swept && A.prev), sb = !!(B.swept && B.prev);
    const a0 = sa ? A.prev : A.cur, b0 = sb ? B.prev : B.cur;
    const a1 = A.cur, b1 = B.cur;
    // broad phase: a circle around each path; apart means no contact anywhere on it
    const R = Math.max(a0.r, a1.r) + Math.max(b0.r, b1.r);
    const ax = Math.min(a0.cx, a1.cx) - Math.max(a0.r, a1.r), ay = Math.min(a0.cy, a1.cy) - Math.max(a0.r, a1.r);
    const aX = Math.max(a0.cx, a1.cx) + Math.max(a0.r, a1.r), aY = Math.max(a0.cy, a1.cy) + Math.max(a0.r, a1.r);
    const bx = Math.min(b0.cx, b1.cx) - Math.max(b0.r, b1.r), by = Math.min(b0.cy, b1.cy) - Math.max(b0.r, b1.r);
    const bX = Math.max(b0.cx, b1.cx) + Math.max(b0.r, b1.r), bY = Math.max(b0.cy, b1.cy) + Math.max(b0.r, b1.r);
    if (R > 0 && (aX < bx || bX < ax || aY < by || bY < ay)) return null;
    if ((!sa || rigid(a0, a1)) && (!sb || rigid(b0, b1))) return exactContact(a0, a1, b0, b1, sa, sb);   // neither box turns or resizes: exact
    const travel = (sa ? travelOf(a0, a1) : 0) + (sb ? travelOf(b0, b1) : 0);
    const small = 2 * Math.min(a0.hx, a0.hy, a1.hx, a1.hy) + 2 * Math.min(b0.hx, b0.hy, b1.hx, b1.hy);
    const step = Math.max(0.25 * small, 1e-3);
    const want = Math.max(1, Math.ceil(travel / step));
    const n = Math.min(o.maxSteps, want);
    if (want > n) report("sweep-capped", "a swept path needed " + want + " samples; only " + n + " were used (a very thin target could be missed)", { wanted: want, used: n });
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const pa = sa ? lerpPose(a0, a1, t) : a1, pb = sb ? lerpPose(b0, b1, t) : b1;
      if (overlap(pa, pb)) return { t, pa, pb };
    }
    return null;
  }

  function step(dt) {
    for (const e of entries.slice()) if (e.sprite.removed === true) dropEntry(e);   // removed sprites leave on their own
    const live = entries.slice();
    for (const e of live) { e.prev = e.cur; e.cur = currentPose(e); }
    const groups = new Map();
    for (const e of live) { if (!groups.has(e.group)) groups.set(e.group, []); groups.get(e.group).push(e); }
    const events = [];
    for (const rule of rules.slice()) {
      const ga = groups.get(rule.a) || [], gb = groups.get(rule.b) || [], next = new Set();
      for (const A of ga) {
        for (const B of gb) {
          if (A === B) continue;
          if (rule.a === rule.b && A.id > B.id) continue;       // one group against itself: each pair once, older first
          const key = A.id + "|" + B.id;
          const over = !!(A.cur && B.cur && overlap(A.cur, B.cur));
          if (rule.touch.has(key)) { if (over) next.add(key); continue; }   // still the same touch
          let hit = null;
          if (A.cur && B.cur) {
            if ((A.swept && A.prev) || (B.swept && B.prev)) hit = firstContact(A, B);
            else if (over) hit = { t: 1, pa: A.cur, pb: B.cur };
          }
          if (over) next.add(key);
          if (hit) events.push({ rule, A, B, t: hit.t, pa: hit.pa, pb: hit.pb, swept: !!((A.swept && A.prev) || (B.swept && B.prev)) });
        }
      }
      rule.touch = next;
    }
    events.sort((p, q) => p.t - q.t || p.rule.id - q.rule.id || p.A.id - q.A.id || p.B.id - q.B.id);
    for (const ev of events) {
      const { rule, A, B } = ev;
      if (rule.dead || A.dead || B.dead || A.sprite.removed === true || B.sprite.removed === true) continue;   // gone in an earlier callback
      const c = contactPoint(ev.pa, ev.pb);
      const info = { x: c.x, y: c.y, t: ev.t, swept: ev.swept, dt, time, a: A.handle, b: B.handle };
      try { rule.cb(A.sprite, B.sprite, info); }
      catch (err) { report("callback-threw", "a hit callback threw (the other hits still ran; the first error is kept here)", { error: err && err.message ? err.message : String(err) }); }
    }
  }

  const api = {
    /**
     * Track a sprite. options: { group, hitbox, swept, invisible }. group: its name for on() (default "default"). hitbox: the fraction
     * of the art box that counts, about its centre, along the sprite's own axes: 1 (default), 0.7, or [width, height]. swept: true
     * checks the whole path from the last update's pose to this one. invisible: "skip" (default: hidden or fully faded sprites are
     * not hit) or "hit". Adding a sprite that is already tracked replaces its options (omitted ones go back to the defaults) and
     * keeps its touches. Returns a handle { sprite, group, remove(), teleport(), box() }.
     */
    add(sprite, opts) {
      if (!sprite || typeof sprite !== "object" || typeof sprite.bounds !== "function") te("add(sprite, options) needs a sprite with bounds()");
      if (sprite.removed === true) te("add needs a sprite that has not been removed");
      if (opts !== undefined && !isObj(opts)) te("add options must be an object");
      const p = opts || {};
      for (const k of Object.keys(p)) if (!OPTION_KEYS.includes(k)) report("unknown-option", "add option \"" + k + "\" is not known (it was ignored); known: " + OPTION_KEYS.join(", "), { option: k });
      const group = p.group === undefined ? DEFAULTS.group : nameOf(p.group, "group");
      const [fx, fy] = hitboxPair(p.hitbox);
      if (p.swept !== undefined && typeof p.swept !== "boolean") te("swept must be true or false");
      if (p.invisible !== undefined && p.invisible !== "skip" && p.invisible !== "hit") te("invisible must be \"skip\" or \"hit\"");
      const swept = p.swept === undefined ? DEFAULTS.swept : p.swept, invisible = p.invisible === undefined ? DEFAULTS.invisible : p.invisible;
      let e = bySprite.get(sprite);
      const rx = e ? fx / e.fx : 1, ry = e ? fy / e.fy : 1;
      // a new hitbox also resizes the pose it is swept from, so the next sweep starts with the new box, not the old one
      if (e) { e.group = group; e.fx = fx; e.fy = fy; e.swept = swept; e.invisible = invisible; if (e.cur) e.cur = { ...e.cur, hx: e.cur.hx * rx, hy: e.cur.hy * ry, r: Math.hypot(e.cur.hx * rx, e.cur.hy * ry) }; return e.handle; }
      e = { id: ++ids, sprite, group, fx, fy, swept, invisible, dead: false, prev: null, cur: null, handle: null };
      e.handle = makeHandle(e);
      e.cur = currentPose(e);        // where it starts: the first update sweeps from here
      entries.push(e);
      bySprite.set(sprite, e);
      return e.handle;
    },
    /** Stop tracking a sprite or a handle (the sprite stays in its sprite system). True when it was tracked. */
    remove(x) { const e = entryOf(x); return e ? dropEntry(e) : false; },
    /** Stop tracking everything (the on() rules stay). */
    clear() { for (const e of entries.slice()) dropEntry(e); },
    /** Call cb(a, b, info) once per touch between a sprite of group `a` and one of group `b`. Returns a function that removes the rule. */
    on(a, b, cb) {
      nameOf(a, "first group"); nameOf(b, "second group");
      if (typeof cb !== "function") te("on(a, b, callback) needs a function");
      const rule = { id: ++ruleIds, a, b, cb, dead: false, touch: new Set() };
      rules.push(rule);
      return () => { if (rule.dead) return false; rule.dead = true; const i = rules.indexOf(rule); if (i >= 0) rules.splice(i, 1); return true; };
    },
    /** Move on one frame: judge every pair, then fire the callbacks. Call after the sprites moved. dt (seconds) is passed on to callbacks only. */
    update(dt) {
      if (updating) { report("reentrant-update", "update() was called from inside a hit callback; ignored"); return api; }
      if (!fin(dt) || dt < 0) { report("bad-dt", "update(dt) got " + (dt !== dt ? "NaN" : typeof dt !== "number" ? typeof dt : dt < 0 && fin(dt) ? "a negative number" : String(dt)) + "; treated as 0 (dt is seconds, >= 0)"); dt = 0; }
      time += dt;
      updating = true;
      try { step(dt); } finally { updating = false; }
      return api;
    },
    /** Do these two sprites overlap right now? Uses their tracked hitbox (1 if not tracked), ignores groups and visibility. */
    overlaps(a, b) {
      const ea = bySprite.get(a), eb = bySprite.get(b);
      const pa = readPose(a, ea ? ea.fx : 1, ea ? ea.fy : 1), pb = readPose(b, eb ? eb.fx : 1, eb ? eb.fy : 1);
      return !!(pa && pb && overlap(pa, pb));
    },
    /** Tracked sprites whose box contains the point, in the order added; optionally only one group. */
    pick(x, y, group) {
      if (!fin(x) || !fin(y)) te("pick(x, y) needs finite numbers");
      const out = [];
      for (const e of entries) {
        if (group !== undefined && e.group !== group) continue;
        const p = currentPose(e);
        if (!p) continue;
        const dx = x - p.cx, dy = y - p.cy, co = Math.cos(p.a), si = Math.sin(p.a);
        if (Math.abs(dx * co + dy * si) < p.hx && Math.abs(-dx * si + dy * co) < p.hy) out.push(e.sprite);
      }
      return out;
    },
    /** The box used for a tracked sprite (or handle) now, or null. */
    box(x) { const e = entryOf(x); if (!e) return null; const p = pose(e); return p ? publicBox(p) : null; },
    /** Handles of the tracked sprites, in the order added; optionally only one group. */
    list(group) { return entries.filter((e) => group === undefined || e.group === group).map((e) => e.handle); },
    /** The sprite was moved on purpose (a respawn): the next update does not sweep from its old place. */
    teleport(x) { const e = entryOf(x); if (e) e.cur = currentPose(e); return api; },
    has(x) { return !!entryOf(x); },
    get size() { return entries.length; },
    get time() { return time; },
    problems() { return problems.map((p) => ({ ...p })); }
  };
  return api;
}

export default { createHits, boxOf, NAME, VERSION, DEFAULTS, LIMITS };
