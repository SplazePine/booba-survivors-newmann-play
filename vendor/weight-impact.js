// Weight and Impact v1 (`0.1.0-proposed`) — createImpact.
// Mass per thing, hit energy from speed x mass, knockback and stagger, bounce off walls and each other, breakables that crack then
// break into seeded pieces, and host-applied hit feel (hit-stop, shake, squash). Logic only: it never draws and never calls a sprite
// method; it only adds knock motion to `thing.x` / `thing.y`. CPU only, no outside engines, no clock, no network, no Math.random.
// Browser-safe core. prove() needs Node (Level Maker v1 imports node:fs); in a browser that import fails quietly and prove() says so.

let LM = null, PH = null;
try { LM = await import("./level-maker.js"); PH = await import("./placeholder-impact.js"); } catch (e) { LM = null; PH = null; }

export const NAME = "weight-impact-v1";
export const VERSION = "0.1.0-proposed";
export const HZ = 60;
/** Energy unit: mass x speed measured in units of 100 px/s. A seed (mass 1) at 430 px/s is energy 4.3. */
export const ENERGY_SCALE = 100;
export const DEFAULTS = Object.freeze({
  caps: Object.freeze({ knockback: 220, shake: 8, stun: 0.35, stop: 0.08, squash: 0.25 }),
  restitution: 0.35, drag: 4, restSpeed: 1,
  hardFloor: 6, stunFloor: 2, stunMin: 0.05, stunPerE: 0.06, stunRecover: 0.5,
  stopFloor: 5, stopMin: 0.03, stopPerE: 0.01, stopRecover: 0.1,
  shakePerE: 0.6, shakeSeconds: 0.2, squashPerE: 0.03, squashTime: 0.12,
  gravity: 600, pieceSpeed: Object.freeze([60, 180]), pieceLife: Object.freeze([0.5, 1]),
});
export const LIMITS = Object.freeze({ mass: Object.freeze([0.001, 1e6]), speed: 5000, knockback: 2000, shake: 40, stun: 3, stop: 0.25, squash: 0.5, things: 512, pieces: 256, pieceCount: 32, history: 20, problems: 64, maxDt: 0.1 });

const STEP = 1 / HZ;
const OPTION_KEYS = ["masses", "breakables", "caps", "walls", "rng", "physics"];
const ADD_KEYS = ["mass", "dynamic", "breakable", "vx", "vy", "name", "body"];
const CAP_KEYS = ["knockback", "shake", "stun", "stop", "squash"];
const te = (m) => { const e = new TypeError("weight-impact: " + m); e.name = "TypeError"; throw e; };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const hypot2 = (x, y) => Math.sqrt(x * x + y * y);
const n1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const secs = (ticks) => (ticks / HZ).toFixed(2) + "s";

/** The tiny seeded generator Replay System v1 / SplazeLoop use (checked bit-identical to the pinned replay-system in the tests). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hit energy: attacker mass x closing speed (px/s, along the contact direction) / 100. Zero, negative or non-finite closing speed is 0. */
export function hitEnergy(attackerMass, closing) {
  if (!fin(attackerMass) || attackerMass <= 0 || !fin(closing) || !(closing > 0)) return 0;
  const v = Math.min(closing, LIMITS.speed);
  return attackerMass * v / ENERGY_SCALE;
}
/** Knock speed asked of a target (px/s, before caps): energy x 100 / target mass, never faster than the thing that hit it. */
export function knockAsk(attackerMass, targetMass, closing) {
  if (!fin(attackerMass) || !fin(targetMass) || attackerMass <= 0 || targetMass <= 0 || !fin(closing) || !(closing > 0)) return 0;
  const v = Math.min(closing, LIMITS.speed);
  return Math.min(hitEnergy(attackerMass, v) * ENERGY_SCALE / targetMass, v);
}

function readMasses(m) {
  if (!isObj(m) || !Object.keys(m).length) te("masses must be an object like { seed: 1, monkey: 3 }");
  const out = {};
  for (const k of Object.keys(m)) {
    if (!k) te("a mass needs a non-empty name");
    const v = m[k];
    if (!fin(v) || v < LIMITS.mass[0] || v > LIMITS.mass[1]) te("mass " + JSON.stringify(k) + " must be a number from " + LIMITS.mass[0] + " to " + LIMITS.mass[1] + ", not " + JSON.stringify(v));
    out[k] = v;
  }
  return Object.freeze(out);
}
function readBreakables(b) {
  if (b === undefined || b === null) return Object.freeze([]);
  if (!Array.isArray(b)) te("breakables must be an array of { kind, crack, break, pieces }");
  const seen = new Set(), out = [];
  for (const r of b) {
    if (!isObj(r)) te("each breakable must be an object { kind, crack, break, pieces }");
    for (const k of Object.keys(r)) if (!["kind", "crack", "break", "pieces"].includes(k)) te("breakable has an unknown field " + JSON.stringify(k) + " (fields: kind, crack, break, pieces)");
    if (typeof r.kind !== "string" || !r.kind) te("a breakable needs a kind name");
    if (seen.has(r.kind)) te("breakable kind " + JSON.stringify(r.kind) + " is listed twice");
    seen.add(r.kind);
    if (!fin(r.crack) || r.crack <= 0) te("breakable " + r.kind + ": crack must be a number above 0");
    if (!fin(r.break) || r.break < r.crack) te("breakable " + r.kind + ": break must be a number at or above crack");
    if (!Number.isInteger(r.pieces) || r.pieces < 0 || r.pieces > LIMITS.pieceCount) te("breakable " + r.kind + ": pieces must be a whole number from 0 to " + LIMITS.pieceCount);
    out.push(Object.freeze({ kind: r.kind, crack: r.crack, break: r.break, pieces: r.pieces }));
  }
  return Object.freeze(out);
}
function readCaps(c, note) {
  const out = { ...DEFAULTS.caps };
  if (c === undefined || c === null) return Object.freeze(out);
  if (!isObj(c)) te("caps must be an object like { knockback: 220, shake: 8, stun: 0.35, stop: 0.08 }");
  for (const k of Object.keys(c)) {
    if (!CAP_KEYS.includes(k)) te("caps has an unknown key " + JSON.stringify(k) + " (keys: " + CAP_KEYS.join(", ") + ")");
    const v = c[k];
    if (!fin(v) || v < 0) te("caps." + k + " must be a number at or above 0, not " + JSON.stringify(v));
    if (v > LIMITS[k]) { note("cap-over-limit", "caps." + k + " " + v + " is above the hard limit " + LIMITS[k] + "; using " + LIMITS[k] + "."); out[k] = LIMITS[k]; }
    else out[k] = v;
  }
  return Object.freeze(out);
}
function readWalls(w) {
  if (w === undefined || w === null) return null;
  if (!isObj(w) || !fin(w.x) || !fin(w.y) || !fin(w.w) || !fin(w.h) || w.w <= 0 || w.h <= 0) te("walls must be a box { x, y, w, h } with w and h above 0");
  return Object.freeze({ x: w.x, y: w.y, w: w.w, h: w.h });
}

/** The box and centre of a thing: bounds() when it has one (Sprite System v2, Hit-check stand-ins), else x / y / w / h. Null when unusable. */
function poseOf(thing) {
  if (!thing || typeof thing !== "object") return null;
  if (typeof thing.bounds === "function") {
    let b = null;
    try { b = thing.bounds(); } catch (e) { b = null; }
    if (b && fin(b.x) && fin(b.y) && fin(b.w) && fin(b.h)) return { cx: b.x + b.w / 2, cy: b.y + b.h / 2, w: b.w, h: b.h, x0: b.x, y0: b.y };
  }
  if (fin(thing.x) && fin(thing.y)) {
    const w = fin(thing.w) ? thing.w : 0, h = fin(thing.h) ? thing.h : 0;
    return { cx: thing.x, cy: thing.y, w, h, x0: thing.x - w / 2, y0: thing.y - h / 2 };
  }
  return null;
}
const gone = (thing) => !thing || thing.removed === true;

/**
 * createImpact({ masses, breakables?, caps?, walls?, rng, physics? }) -> impact.
 * rng is required: () => tapes.rng(). physics is optional and duck-typed: { knock(body, [dx, dy], force) } (Physics System v1's world.knock).
 */
export function createImpact(options) {
  if (!isObj(options)) te("createImpact needs an options object: { masses, breakables, caps, walls, rng }");
  for (const k of Object.keys(options)) if (!OPTION_KEYS.includes(k)) te("unknown option " + JSON.stringify(k) + " (options: " + OPTION_KEYS.join(", ") + ")");
  if (typeof options.rng !== "function") te("rng must be a function () => [0,1): pass the replay's stream, () => tapes.rng()");
  const rngFn = options.rng;
  const problems = [];
  const note = (code, message) => { if (problems.length < LIMITS.problems) problems.push({ code, message }); };
  const masses = readMasses(options.masses);
  const table = readBreakables(options.breakables);
  const caps = readCaps(options.caps, note);
  const walls = readWalls(options.walls);
  const physics = options.physics === undefined ? null : options.physics;
  if (physics !== null && (!isObj(physics) || typeof physics.knock !== "function")) te("physics must be an object with knock(body, [dx, dy], force)");
  const cfg = JSON.parse(JSON.stringify({ masses, breakables: table, caps: options.caps || {}, walls }));

  const capTicks = {
    stun: Math.floor(caps.stun * HZ + 1e-9),
    stop: Math.floor(caps.stop * HZ + 1e-9),
  };
  const RECOVER_TICKS = Math.round(DEFAULTS.stunRecover * HZ);
  const STOP_COOL_TICKS = Math.round(DEFAULTS.stopRecover * HZ);
  const SQUASH_TICKS = Math.max(1, Math.round(DEFAULTS.squashTime * HZ));
  const idle = () => ({ px: 0, s: DEFAULTS.shakeSeconds });

  function freshState() {
    return { tick: 0, acc: 0, lastDt: 0, stopTicks: 0, stopCool: 0, stopAt: -1, pend: idle(), out: idle(), list: [], by: new Map(), pieces: [], pid: 0, hist: [], last: null, why: [], cbs: [] };
  }
  const S = freshState();

  function draw() {
    const v = +rngFn();
    if (v >= 0 && v < 1) return v;
    note("bad-rng", "rng() gave " + String(v) + ", not a number in [0, 1); used 0.5.");
    return 0.5;
  }

  // ---------------------------------------------------------------- registry
  function readMass(m) {
    if (typeof m === "string") {
      if (!(m in masses)) te("unknown mass " + JSON.stringify(m) + ". Real masses: " + Object.keys(masses).join(", ") + ".");
      return masses[m];
    }
    if (!fin(m) || m < LIMITS.mass[0] || m > LIMITS.mass[1]) te("mass must be a name from the table or a number from " + LIMITS.mass[0] + " to " + LIMITS.mass[1] + ", not " + JSON.stringify(m));
    return m;
  }
  function add(thing, opts) {
    if (!thing || typeof thing !== "object") te("add(thing, { mass }) needs the sprite (or any object with bounds() or x / y)");
    if (!isObj(opts) || opts.mass === undefined) te("add(thing, { mass }) needs a mass: a name from masses or a number");
    for (const k of Object.keys(opts)) if (!ADD_KEYS.includes(k)) te("add has an unknown option " + JSON.stringify(k) + " (options: " + ADD_KEYS.join(", ") + ")");
    const mass = readMass(opts.mass);
    let br = null;
    if (opts.breakable !== undefined) {
      const c = table.find((r) => r.kind === opts.breakable);
      if (!c) te("unknown breakable kind " + JSON.stringify(opts.breakable) + ". Real kinds: " + (table.map((r) => r.kind).join(", ") || "(none listed)") + ".");
      br = { cfg: c, total: 0, state: "whole" };
    }
    if (opts.vx !== undefined && !fin(opts.vx)) te("vx must be a finite number");
    if (opts.vy !== undefined && !fin(opts.vy)) te("vy must be a finite number");
    if (opts.dynamic !== undefined && typeof opts.dynamic !== "boolean") te("dynamic must be true or false");
    if (!S.by.has(thing) && S.list.length >= LIMITS.things) te("too many things (limit " + LIMITS.things + ")");
    const entry = {
      thing, label: typeof opts.name === "string" && opts.name ? opts.name : (typeof opts.mass === "string" ? opts.mass : "thing"), mass,
      dynamic: opts.dynamic === undefined ? !br : opts.dynamic, br, body: opts.body === undefined ? null : opts.body,
      vdecl: opts.vx !== undefined || opts.vy !== undefined ? { x: opts.vx || 0, y: opts.vy || 0 } : null,
      last: poseOf(thing), kx: 0, ky: 0, stun: 0, recover: 0, sq: null,
    };
    if (!entry.last) note("bad-pose", "add(): " + entry.label + " has no usable bounds() or x / y yet.");
    const old = S.by.get(thing);
    if (old) S.list[S.list.indexOf(old)] = entry; else S.list.push(entry);
    S.by.set(thing, entry);
    return Object.freeze({ mass, label: entry.label, dynamic: entry.dynamic, breakable: br ? br.cfg.kind : null });
  }
  function remove(thing) {
    const e = S.by.get(thing);
    if (!e) return false;
    S.by.delete(thing);
    S.list.splice(S.list.indexOf(e), 1);
    return true;
  }
  function setVelocity(thing, vx, vy) {
    const e = S.by.get(thing);
    if (!e) te("setVelocity: that thing is not registered");
    if (!fin(vx) || !fin(vy)) te("setVelocity needs finite vx and vy");
    e.vdecl = { x: vx, y: vy };
  }

  // ---------------------------------------------------------------- hit
  function velocityOf(e, pose, dt) {
    let hx = 0, hy = 0;
    if (e.vdecl) { hx = e.vdecl.x; hy = e.vdecl.y; }
    else if (e.last) { hx = (pose.cx - e.last.cx) / dt; hy = (pose.cy - e.last.cy) / dt; }
    if (!fin(hx) || !fin(hy)) { note("bad-velocity", e.label + ": speed was not a finite number; used 0."); hx = 0; hy = 0; }
    return { x: hx + e.kx, y: hy + e.ky };
  }
  function trimKnock(e) {
    const m = hypot2(e.kx, e.ky);
    if (m > caps.knockback) { const f = caps.knockback / m; e.kx *= f; e.ky *= f; }
  }
  const lerp = (a, b, t) => ({ x: a.cx + (b.cx - a.cx) * t, y: a.cy + (b.cy - a.cy) * t });
  const ignored = (reason) => Object.freeze({ applied: false, reason, energy: 0 });

  function spawnPieces(B, nx, ny) {
    const n = B.br.cfg.pieces, p = poseOf(B.thing) || { cx: 0, cy: 0 };
    const out = [];
    for (let i = 0; i < n; i++) {
      const r1 = draw(), r2 = draw(), r3 = draw(), r4 = draw();
      const sp = DEFAULTS.pieceSpeed[0] + r1 * (DEFAULTS.pieceSpeed[1] - DEFAULTS.pieceSpeed[0]);
      let vx = nx * sp * 0.5 + (r2 * 2 - 1) * sp, vy = ny * sp * 0.5 + (r3 * 2 - 1) * sp - sp * 0.3;
      const m = hypot2(vx, vy);
      if (m > caps.knockback) { vx *= caps.knockback / m; vy *= caps.knockback / m; }
      const life = Math.max(1, Math.round((DEFAULTS.pieceLife[0] + r4 * (DEFAULTS.pieceLife[1] - DEFAULTS.pieceLife[0])) * HZ));
      const piece = { id: ++S.pid, kind: B.br.cfg.kind, x: p.cx, y: p.cy, vx, vy, age: 0, life };
      S.pieces.push(piece);
      if (S.pieces.length > LIMITS.pieces) S.pieces.shift();
      out.push({ id: piece.id, kind: piece.kind, x: piece.x, y: piece.y, vx, vy });
    }
    return out;
  }

  function hit(a, b, info) {
    const A = S.by.get(a), B = S.by.get(b);
    if (!A || !B) { note("unregistered", "hit(): " + (!A ? "the attacker" : "the target") + " was never add()ed, so nothing happened."); return ignored("unregistered"); }
    if (A === B) return ignored("self");
    if (gone(A.thing) || gone(B.thing)) return ignored("removed");
    if (B.br && B.br.state === "broken") return ignored("broken");
    const dt = info && fin(info.dt) && info.dt > 0 ? info.dt : (S.lastDt > 0 ? S.lastDt : STEP);
    const tt = info && fin(info.t) ? clamp(info.t, 0, 1) : 1;
    const pa = poseOf(A.thing), pb = poseOf(B.thing);
    if (!pa || !pb) { note("bad-pose", "hit(): a thing had no usable bounds() or x / y."); return ignored("bad-pose"); }
    const va = velocityOf(A, pa, dt), vb = velocityOf(B, pb, dt);
    const ca = lerp(A.last || pa, pa, tt), cb = lerp(B.last || pb, pb, tt);
    let nx = cb.x - ca.x, ny = cb.y - ca.y;
    const rvx = va.x - vb.x, rvy = va.y - vb.y;
    const len = hypot2(nx, ny);
    if (len > 1e-6) { nx /= len; ny /= len; }
    else { const rl = hypot2(rvx, rvy); if (rl > 1e-6) { nx = rvx / rl; ny = rvy / rl; } else { nx = 0; ny = -1; } }
    const closing = Math.min(rvx * nx + rvy * ny, LIMITS.speed);
    const E = hitEnergy(A.mass, closing);
    if (!(E > 0)) return ignored("no-closing-speed");

    const rec = { applied: true, energy: E, closing, attacker: A.label, target: B.label, hard: E >= DEFAULTS.hardFloor, knock: 0, stunTicks: 0, stunDenied: false, stopDenied: false, stopTicks: 0, shake: 0, squash: 0, state: null, total: 0, broke: false, pieces: 0, n: { x: nx, y: ny }, trimmed: [] };

    // knockback and recoil
    if (B.dynamic) {
      const ask = knockAsk(A.mass, B.mass, closing);
      const k = Math.min(ask, caps.knockback);
      if (ask > caps.knockback + 1e-9) rec.trimmed.push({ what: "knockback", asked: ask, cap: caps.knockback, unit: "px/s" });
      if (B.body && physics) {
        try { physics.knock(B.body, [nx, ny], k * Math.sqrt(B.body.mass || 1)); } catch (e) { note("physics-threw", "physics.knock threw: " + (e && e.message)); }
      } else { B.kx += nx * k; B.ky += ny * k; trimKnock(B); }
      rec.knock = k;
    }
    if (A.dynamic) {
      const askR = knockAsk(B.mass, A.mass, closing);
      const r = Math.min(askR, caps.knockback);
      if (!(A.body && physics)) { A.kx -= nx * r; A.ky -= ny * r; trimKnock(A); }
    }
    // stun (with a recovery window so rapid fire cannot stun-lock)
    if (B.dynamic && E >= DEFAULTS.stunFloor) {
      if (B.recover > 0 || B.stun > 0) rec.stunDenied = true;   // no refresh while stunned, no new stun while recovering
      else {
        const askT = Math.round((DEFAULTS.stunMin + DEFAULTS.stunPerE * (E - DEFAULTS.stunFloor)) * HZ);
        const t = Math.min(askT, capTicks.stun);
        if (askT > capTicks.stun) rec.trimmed.push({ what: "stun", asked: askT / HZ, cap: capTicks.stun / HZ, unit: "s" });
        if (t > B.stun) B.stun = t;
        rec.stunTicks = t;
      }
    }
    // hit-stop: whole ticks, the longest one wins (never summed)
    if (E >= DEFAULTS.stopFloor) {
      // a hold may be raised only in the frame it was armed; after it ends there is a short cool-down, so rapid hits cannot freeze the game
      const open = (S.stopTicks === 0 && S.stopCool === 0) || (S.stopTicks > 0 && S.stopAt === S.tick);
      if (!open) rec.stopDenied = true;
      else {
        const askT = Math.round((DEFAULTS.stopMin + DEFAULTS.stopPerE * (E - DEFAULTS.stopFloor)) * HZ);
        const t = Math.min(askT, capTicks.stop);
        if (askT > capTicks.stop) rec.trimmed.push({ what: "hit-stop", asked: askT / HZ, cap: capTicks.stop / HZ, unit: "s" });
        if (t > S.stopTicks) { S.stopTicks = t; S.stopAt = S.tick; }
        rec.stopTicks = t;
      }
    }
    // shake: a draw-only descriptor, strongest wins
    {
      const ask = DEFAULTS.shakePerE * E;
      const px = Math.min(ask, caps.shake);
      if (ask > caps.shake + 1e-9) rec.trimmed.push({ what: "shake", asked: ask, cap: caps.shake, unit: "px" });
      if (px > S.pend.px) S.pend = { px, s: DEFAULTS.shakeSeconds };
      rec.shake = px;
    }
    // squash: a draw-time descriptor on the thing that was hit
    {
      const ask = DEFAULTS.squashPerE * E;
      const amp = Math.min(ask, caps.squash);
      if (ask > caps.squash + 1e-9) rec.trimmed.push({ what: "squash", asked: ask, cap: caps.squash, unit: "" });
      if (!B.sq || amp >= B.sq.amp * (1 - B.sq.age / SQUASH_TICKS)) B.sq = { age: 0, amp, ax: Math.abs(nx) >= Math.abs(ny) ? "x" : "y" };
      rec.squash = amp;
    }
    // breakables: cumulative energy, whole -> cracked -> broken, a huge hit may skip cracked, broken is final
    if (B.br) {
      const br = B.br;
      br.total += E;
      if (br.total >= br.cfg.break) {
        br.state = "broken"; rec.broke = true;
        const made = spawnPieces(B, nx, ny);
        rec.pieces = made.length;
        for (const cb of S.cbs.slice()) { try { cb({ thing: B.thing, kind: br.cfg.kind, energy: br.total, pieces: made }); } catch (e) { note("callback-threw", "an onBreak callback threw: " + (e && e.message)); } }
      } else if (br.total >= br.cfg.crack) br.state = "cracked";
      rec.state = br.state; rec.total = br.total;
    }
    S.hist.push(E);
    if (S.hist.length > LIMITS.history) S.hist.shift();
    S.last = rec;
    S.why = buildWhy(rec, B);
    return Object.freeze(rec);
  }

  function buildWhy(rec, B) {
    const parts = ["energy " + n1(rec.energy)];
    if (rec.knock > 0) parts.push(rec.target + " knocked back " + Math.round(rec.knock) + " px/s");
    if (rec.stunTicks > 0) parts.push(rec.target + " stunned " + secs(rec.stunTicks));
    else if (rec.stunDenied) parts.push(rec.target + " is still recovering (no new stun)");
    if (rec.stopTicks > 0) parts.push("hit-stop " + secs(rec.stopTicks));
    else if (rec.stopDenied) parts.push("no new hit-stop yet (cooling down)");
    if (rec.state === "cracked") parts.push(rec.target + " cracked (" + n1(rec.total) + " of " + B.br.cfg.break + ")");
    if (rec.broke) parts.push(rec.target + " broke into " + rec.pieces + " pieces");
    const lines = ["you hit " + (rec.hard ? "hard" : "lightly") + ": " + parts.join(", ")];
    for (const t of rec.trimmed) {
      const f = t.unit === "s" ? (v) => v.toFixed(2) + "s" : t.unit === "px/s" ? (v) => String(Math.round(v)) + " px/s" : t.unit === "px" ? (v) => n1(v) + " px" : (v) => v.toFixed(2);
      lines.push(t.what + " capped at " + f(t.cap) + " (asked " + f(t.asked) + ")");
    }
    return lines;
  }

  // ---------------------------------------------------------------- tick
  function stepTick() {
    S.tick += 1;
    if (S.stopTicks > 0) { S.stopTicks -= 1; if (S.stopTicks === 0) S.stopCool = STOP_COOL_TICKS; return; }   // hit-stop: hold every pose, timer, squash and piece
    if (S.stopCool > 0) S.stopCool -= 1;
    for (const e of S.list) {
      if (e.stun > 0) { e.stun -= 1; if (e.stun === 0) e.recover = RECOVER_TICKS; }
      else if (e.recover > 0) e.recover -= 1;
      if (e.sq) { e.sq.age += 1; if (e.sq.age >= SQUASH_TICKS) e.sq = null; }
    }
    const moved = [];
    const f = 1 - DEFAULTS.drag * STEP;
    for (const e of S.list) {
      if (!e.dynamic || gone(e.thing) || (e.kx === 0 && e.ky === 0)) continue;
      if (e.body && physics) continue;
      if (fin(e.thing.x) && fin(e.thing.y)) { e.thing.x += e.kx * STEP; e.thing.y += e.ky * STEP; }
      else note("no-xy", e.label + " has no numeric x / y, so knock cannot move it.");
      e.kx *= f; e.ky *= f;
      if (hypot2(e.kx, e.ky) < DEFAULTS.restSpeed) { e.kx = 0; e.ky = 0; }
      moved.push(e);
    }
    if (moved.length) pairBounce();
    if (walls) for (const e of S.list) {
      if (!e.dynamic || gone(e.thing) || (e.body && physics)) continue;
      const p = poseOf(e.thing);
      if (!p || !fin(e.thing.x) || !fin(e.thing.y)) continue;
      let cx = 0, cy = 0;
      if (p.x0 < walls.x) { cx = walls.x - p.x0; if (e.kx < 0) e.kx = -e.kx * DEFAULTS.restitution; }
      else if (p.x0 + p.w > walls.x + walls.w) { cx = walls.x + walls.w - (p.x0 + p.w); if (e.kx > 0) e.kx = -e.kx * DEFAULTS.restitution; }
      if (p.y0 < walls.y) { cy = walls.y - p.y0; if (e.ky < 0) e.ky = -e.ky * DEFAULTS.restitution; }
      else if (p.y0 + p.h > walls.y + walls.h) { cy = walls.y + walls.h - (p.y0 + p.h); if (e.ky > 0) e.ky = -e.ky * DEFAULTS.restitution; }
      if (cx !== 0) e.thing.x += cx;
      if (cy !== 0) e.thing.y += cy;
      trimKnock(e);
    }
    stepPieces();
  }

  function pairBounce() {
    const dyn = S.list.filter((e) => e.dynamic && !gone(e.thing) && !(e.body && physics));
    const poses = dyn.map((e) => poseOf(e.thing));
    for (let i = 0; i < dyn.length; i++) for (let j = i + 1; j < dyn.length; j++) {
      const a = dyn[i], b = dyn[j], pa = poses[i], pb = poses[j];
      if (!pa || !pb) continue;
      if (a.kx === 0 && a.ky === 0 && b.kx === 0 && b.ky === 0) continue;
      const penX = (pa.w + pb.w) / 2 - Math.abs(pb.cx - pa.cx), penY = (pa.h + pb.h) / 2 - Math.abs(pb.cy - pa.cy);
      if (!(penX > 0) || !(penY > 0)) continue;
      const alongX = penX <= penY;
      const dc = alongX ? pb.cx - pa.cx : pb.cy - pa.cy;
      const sgn = dc >= 0 ? 1 : -1, pen = alongX ? penX : penY;
      const nx = alongX ? sgn : 0, ny = alongX ? 0 : sgn;
      const wa = pb.cx === pa.cx && pb.cy === pa.cy ? 0 : pen;   // exactly stacked: no push, only the impulse
      const sum = a.mass + b.mass;
      if (fin(a.thing.x) && fin(b.thing.x)) {
        a.thing.x -= nx * wa * b.mass / sum; a.thing.y -= ny * wa * b.mass / sum;
        b.thing.x += nx * wa * a.mass / sum; b.thing.y += ny * wa * a.mass / sum;
      }
      const vrel = (a.kx - b.kx) * nx + (a.ky - b.ky) * ny;
      if (vrel > 0) {
        const j2 = (1 + DEFAULTS.restitution) * vrel / (1 / a.mass + 1 / b.mass);
        a.kx -= j2 / a.mass * nx; a.ky -= j2 / a.mass * ny;
        b.kx += j2 / b.mass * nx; b.ky += j2 / b.mass * ny;
        trimKnock(a); trimKnock(b);
      }
    }
  }

  function stepPieces() {
    const keep = [];
    for (const p of S.pieces) {
      p.age += 1;
      if (p.age >= p.life) continue;
      p.vy += DEFAULTS.gravity * STEP;
      p.x += p.vx * STEP; p.y += p.vy * STEP;
      if (walls) {
        if (p.y > walls.y + walls.h) { p.y = walls.y + walls.h; p.vy = -p.vy * DEFAULTS.restitution; p.vx *= 0.8; }
        if (p.x < walls.x) { p.x = walls.x; p.vx = -p.vx * DEFAULTS.restitution; }
        else if (p.x > walls.x + walls.w) { p.x = walls.x + walls.w; p.vx = -p.vx * DEFAULTS.restitution; }
      }
      keep.push(p);
    }
    S.pieces = keep;
  }

  function refreshLast() {
    for (const e of S.list.slice()) {
      if (gone(e.thing)) { S.by.delete(e.thing); S.list.splice(S.list.indexOf(e), 1); continue; }
      e.last = poseOf(e.thing);
    }
  }

  function update(dt) {
    if (!fin(dt) || dt < 0) { note("bad-dt", "update(dt) got " + String(dt) + "; ignored (dt is seconds, 0 or more)."); return { tick: S.tick, stop: S.stopTicks / HZ, frozen: S.stopTicks > 0 }; }
    const d = Math.min(dt, LIMITS.maxDt);
    if (d > 0) S.lastDt = d;
    S.acc += d;
    S.out = idle();   // a frame with no tick shows no shake: each shake is handed out once
    let ran = 0;
    while (S.acc >= STEP - 1e-12) {
      S.acc -= STEP;
      if (ran === 0) { S.out = S.pend; S.pend = idle(); }
      stepTick();
      ran += 1;
    }
    if (ran > 0) refreshLast();
    return { tick: S.tick, stop: S.stopTicks / HZ, frozen: S.stopTicks > 0 };
  }

  // ---------------------------------------------------------------- read-outs
  function squashOf(sq) {
    const t = sq.age / SQUASH_TICKS, s = sq.amp * (1 - t);
    return sq.ax === "x" ? { sx: 1 - s, sy: 1 + s, t } : { sx: 1 + s, sy: 1 - s, t };
  }
  function feel() {
    const squashes = [];
    for (const e of S.list) if (e.sq) { const q = squashOf(e.sq); squashes.push({ thing: e.thing, label: e.label, sx: q.sx, sy: q.sy, t: q.t }); }
    return { stop: S.stopTicks / HZ, frozen: S.stopTicks > 0, shake: { px: S.out.px, s: S.out.s }, squashes, pieces: S.pieces.map((p) => ({ id: p.id, kind: p.kind, x: p.x, y: p.y, age: p.age, life: p.life })) };
  }
  function why() { return S.why.slice(); }
  function read() {
    const h = S.hist, hard = h.filter((v) => v >= DEFAULTS.hardFloor).length;
    return {
      lastEnergy: S.last ? S.last.energy : 0, hardShare: h.length ? Math.round(hard / h.length * 100) / 100 : 0, hits: h.length,
      lastTarget: S.last ? S.last.target : null,
      stunned: S.list.filter((e) => e.stun > 0).map((e) => e.label),
      broken: S.list.filter((e) => e.br && e.br.state === "broken").length,
    };
  }
  function state(thing) {
    const e = S.by.get(thing);
    if (!e) return null;
    return {
      mass: e.mass, label: e.label, dynamic: e.dynamic, vx: e.kx, vy: e.ky, speed: hypot2(e.kx, e.ky), stun: e.stun / HZ, recover: e.recover / HZ,
      crack: e.br ? e.br.state : null, broken: !!(e.br && e.br.state === "broken"), absorbed: e.br ? e.br.total : 0, squash: e.sq ? squashOf(e.sq) : null,
    };
  }
  function withSquash(ctx, thing, fn) {
    const e = S.by.get(thing), p = poseOf(thing);
    if (!ctx || !e || !e.sq || !p) { fn(); return false; }
    const q = squashOf(e.sq), px = p.cx, py = p.y0 + p.h;
    ctx.save(); ctx.translate(px, py); ctx.scale(q.sx, q.sy); ctx.translate(-px, -py);
    try { fn(); } finally { ctx.restore(); }
    return true;
  }
  function onBreak(cb) {
    if (typeof cb !== "function") te("onBreak(callback) needs a function");
    S.cbs.push(cb);
    return () => { const i = S.cbs.indexOf(cb); if (i >= 0) S.cbs.splice(i, 1); };
  }
  function reset() {
    S.tick = 0; S.acc = 0; S.lastDt = 0; S.stopTicks = 0; S.stopCool = 0; S.stopAt = -1; S.pend = idle(); S.out = idle(); S.pieces = []; S.pid = 0; S.hist = []; S.last = null; S.why = [];
    for (const e of S.list) { e.kx = 0; e.ky = 0; e.stun = 0; e.recover = 0; e.sq = null; if (e.br) { e.br.total = 0; e.br.state = "whole"; } e.last = poseOf(e.thing); }
  }
  function snapshot() {
    const r = (v) => +v.toFixed(6);
    return {
      tick: S.tick, stop: S.stopTicks, shake: { px: r(S.out.px), s: S.out.s },
      things: S.list.map((e) => ({ label: e.label, kx: r(e.kx), ky: r(e.ky), stun: e.stun, recover: e.recover, crack: e.br ? e.br.state : null, total: e.br ? r(e.br.total) : 0, sq: e.sq ? { age: e.sq.age, amp: r(e.sq.amp) } : null, x: e.thing && fin(e.thing.x) ? r(e.thing.x) : null, y: e.thing && fin(e.thing.y) ? r(e.thing.y) : null })),
      pieces: S.pieces.map((p) => ({ id: p.id, x: r(p.x), y: r(p.y), vx: r(p.vx), vy: r(p.vy), age: p.age })),
      hist: S.hist.map(r), why: S.why.slice(),
    };
  }

  function prove(ctx) {
    const c = isObj(ctx) ? ctx : {};
    const bad = (message) => { note("prove-unavailable", message); return { loads: false, beatable: false, seconds: 0, difficulty: 0, enemies: 0, replay: null, reproduced: false, waves: 0, problems: [message], impact: true }; };
    if (!LM || !PH) return bad("prove() needs Node and the pinned Level Maker v1 (it imports node:fs); it is not available here.");
    const parts = c.parts !== undefined ? c.parts : PH.impactParts;
    const baseSim = typeof c.sim === "function" ? c.sim : PH.impactSim;
    const wrapped = (lvl, o) => baseSim(lvl, { ...o, impact: createImpact({ masses: cfg.masses, breakables: cfg.breakables, caps: cfg.caps, walls: cfg.walls, rng: o.rng }) });
    const raw = LM.checkLevel(PH.impactLevel, parts, wrapped);
    const k = raw.check || raw;
    return {
      loads: !!k.loads, beatable: !!k.beatable, seconds: k.seconds, difficulty: k.difficulty, enemies: k.enemies, replay: k.replay,
      reproduced: !!k.reproduced, waves: k.waves, problems: raw.issues || k.problems || [], impact: true,
    };
  }

  const api = {
    add, remove, setVelocity, hit, update, feel, why, read, state, withSquash, onBreak, reset, snapshot, prove,
    problems: () => problems.map((p) => ({ ...p })),
    get frozen() { return S.stopTicks > 0; },
    get stop() { return S.stopTicks / HZ; },
    get tick() { return S.tick; },
    get size() { return S.list.length; },
    get caps() { return { ...caps }; },
    get masses() { return { ...masses }; },
    NAME, VERSION,
  };
  return api;
}

export default { createImpact, hitEnergy, knockAsk, mulberry32, NAME, VERSION, DEFAULTS, LIMITS, HZ, ENERGY_SCALE };
