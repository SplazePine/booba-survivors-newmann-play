/**
 * Replay System v1: record a run as the presses the game saw plus one seed, share it as a tiny string, play it back move
 * for move (slower or faster), and race a see-through ghost of a saved run. A generic drop-in for fixed-step canvas games.
 * Zero dependencies, no network, no unseeded random, no clock. Status PROPOSED (not DONE). Only Splaze says DONE.
 *
 *   const tapes = createReplay({ input, seed: 7 });   // input: an Input System v1 instance (or anything with its shape)
 *   tapes.record();
 *   loop.on("logic", ({ dt }) => { const pad = tapes.step(); game.step(dt, { move: pad.dir().x, fire: pad.down("fire") }); });
 *   const code = tapes.stop();                        // "RP1.<base64url>"
 *   tapes.play(code, { speed: 0.5 });
 *   const ghost = tapes.ghost(code); ghost.fade(0.45); ghost.glow("#c8f0ff", 10);
 *
 * Host duties: step the game only on fixed ticks; call tapes.step() exactly once per logic tick (it steps the input for
 * you); take every random number from tapes.rng() (or a stream reseeded with tapes.seed); no wall clock in gameplay.
 */
export const NAME = "ReplaySystem";
export const VERSION = "0.1.0-proposed";
export const DEFAULTS = Object.freeze({ seed: 1, hz: 60, checkEvery: 300, ghostAlpha: 0.5, ghostLayer: 0, minSpeed: 1 / 16, maxSpeed: 16 });
export const LIMITS = Object.freeze({ actions: 32, nameLength: 64, ghosts: 16, problems: 64 });
const FORMAT = 1;
const Q = 4096; // dir() is stored as whole steps of 1/4096
const ZERO = Object.freeze({ down: 0, pr: 0, rl: 0, dx: 0, dy: 0 });

export class ReplayError extends Error {
  constructor(code, message) { super("replay-system: " + message); this.name = "ReplayError"; this.code = code; }
}
function te(m) { throw new TypeError("replay-system: " + m); }
const isObj = (v) => v !== null && typeof v === "object";

/** Seeded mulberry32, bit-identical to SplazeLoop's and the Math Library's. state() / setState() for hand-over. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  function rng() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  rng.state = () => a >>> 0;
  rng.setState = (s) => { a = s >>> 0; };
  return rng;
}

// ---- bytes, checksum, base64url (no Buffer, no btoa: same in a browser and Node) -------------------------------------------
function fnv(bytes, n) {
  let h = 0x811c9dc5;
  for (let i = 0; i < n; i++) { h ^= bytes[i]; h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function fnvStr(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) & 0xffff; h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function varint(b, v) { v = v >>> 0; while (v >= 128) { b.push((v & 127) | 128); v = v >>> 7; } b.push(v); }
function u32(b, v) { v = v >>> 0; b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); }
const zig = (n) => ((n << 1) ^ (n >> 31)) >>> 0;
const unzig = (n) => (n >>> 1) ^ -(n & 1);
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64I = (() => { const m = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) m[B64.charCodeAt(i)] = i; return m; })();
function toB64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0), left = bytes.length - i;
    s += B64[(n >>> 18) & 63] + B64[(n >>> 12) & 63] + (left > 1 ? B64[(n >>> 6) & 63] : "") + (left > 2 ? B64[n & 63] : "");
  }
  return s;
}
function fromB64(s) {
  if (s.length % 4 === 1) throw new ReplayError("bad-code", "the code's body has a wrong length (cut short?)");
  const out = [];
  let acc = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), v = c < 128 ? B64I[c] : -1;
    if (v < 0) throw new ReplayError("bad-code", "the code has a character outside base64url at " + i);
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out.push((acc >>> bits) & 255); }
  }
  if (acc & ((1 << bits) - 1)) throw new ReplayError("bad-code", "the code's last character has stray bits (one code, one spelling)"); // audit X2
  return Uint8Array.from(out);
}
/** UTF-8 by way of encodeURIComponent (a language built-in, so this runs anywhere, no TextEncoder needed). */
function enc(s) { const e = encodeURIComponent(s), out = []; for (let i = 0; i < e.length; i++) { if (e[i] === "%") { out.push(parseInt(e.slice(i + 1, i + 3), 16)); i += 2; } else out.push(e.charCodeAt(i)); } return out; }
function dec(b) { let e = ""; for (const x of b) e += "%" + (x < 16 ? "0" : "") + x.toString(16); try { return decodeURIComponent(e); } catch (err) { throw new ReplayError("bad-code", "an action name in the code is not valid text"); } }

/** Tape -> "RP1.<base64url>". Header, names, events (only the ticks where what the game saw changed), checkpoints, FNV-1a. */
function encode(tape) {
  const b = [FORMAT];
  u32(b, tape.seed >>> 0);
  varint(b, tape.hz); varint(b, tape.ticks); varint(b, tape.actions.length);
  for (const n of tape.actions) { const nb = enc(n); varint(b, nb.length); for (const x of nb) b.push(x); }
  varint(b, tape.events.length);
  let prevT = 0, prev = ZERO;
  for (const e of tape.events) {
    varint(b, e.t - prevT); prevT = e.t;
    const m = (e.down !== prev.down ? 1 : 0) | (e.pr !== prev.pr ? 2 : 0) | (e.rl !== prev.rl ? 4 : 0) | (e.dx !== prev.dx ? 8 : 0) | (e.dy !== prev.dy ? 16 : 0);
    b.push(m);
    if (m & 1) varint(b, e.down); if (m & 2) varint(b, e.pr); if (m & 4) varint(b, e.rl);
    if (m & 8) varint(b, zig(e.dx)); if (m & 16) varint(b, zig(e.dy));
    prev = e;
  }
  varint(b, tape.checks.length);
  prevT = 0;
  for (const c of tape.checks) { varint(b, c.t - prevT); prevT = c.t; u32(b, c.h); }
  u32(b, fnv(b, b.length));
  return "RP" + FORMAT + "." + toB64(b);
}

/** "RP1.<base64url>" -> tape. Throws TypeError for a non-string, ReplayError (bad-code / bad-version / bad-checksum) otherwise. */
function decode(code) {
  if (typeof code !== "string") te("a replay code must be a string");
  const dot = code.indexOf(".");
  const head = dot > 0 ? code.slice(0, dot) : "";
  if (!/^RP\d+$/.test(head)) throw new ReplayError("bad-code", "not a replay code (it should start with RP1.)");
  if (head !== "RP" + FORMAT) throw new ReplayError("bad-version", "this code is format " + head.slice(2) + "; this build reads format " + FORMAT + " only");
  const bytes = fromB64(code.slice(dot + 1));
  if (bytes.length < 13) throw new ReplayError("bad-code", "the code is too short");
  const n = bytes.length - 4;
  const want = (bytes[n] | (bytes[n + 1] << 8) | (bytes[n + 2] << 16) | (bytes[n + 3] << 24)) >>> 0;
  const sum = fnv(bytes, n);
  if (sum !== want) throw new ReplayError("bad-checksum", "the code was changed or cut (checksum mismatch)");
  let p = 0;
  const cut = () => { throw new ReplayError("bad-code", "the code ends too early"); };
  const byte = () => (p < n ? bytes[p++] : cut());
  const rv = () => { let v = 0, s = 0, x; do { x = byte(); if (s > 28) throw new ReplayError("bad-code", "a number in the code is too long"); v += (x & 127) * 2 ** s; s += 7; } while (x & 128); return v >>> 0; };
  const r32 = () => (byte() | (byte() << 8) | (byte() << 16) | (byte() << 24)) >>> 0;
  if (byte() !== FORMAT) throw new ReplayError("bad-version", "the code's body is not format " + FORMAT);
  const seed = r32(), hz = rv(), ticks = rv(), na = rv();
  if (!hz || na > LIMITS.actions) throw new ReplayError("bad-code", "the code's header is not valid");
  const actions = [];
  for (let i = 0; i < na; i++) { const L = rv(); if (L > LIMITS.nameLength * 4) cut(); const s = []; for (let j = 0; j < L; j++) s.push(byte()); actions.push(dec(s)); }
  const ne = rv(), events = [];
  let t = 0, st = ZERO;
  for (let i = 0; i < ne; i++) {
    const gap = rv();
    t += gap;
    if ((i > 0 && gap === 0) || t >= ticks) throw new ReplayError("bad-code", "the code's events are out of order");
    const m = byte();
    st = { t, down: m & 1 ? rv() : st.down, pr: m & 2 ? rv() : st.pr, rl: m & 4 ? rv() : st.rl, dx: m & 8 ? unzig(rv()) : st.dx, dy: m & 16 ? unzig(rv()) : st.dy };
    events.push(st);
  }
  const nc = rv(), checks = [];
  let ct = 0;
  for (let i = 0; i < nc; i++) { ct += rv(); if (ct > ticks) throw new ReplayError("bad-code", "a checkpoint lies past the end"); checks.push({ t: ct, h: r32() }); }
  if (p !== n) throw new ReplayError("bad-code", "the code has extra bytes");
  return { format: FORMAT, seed, hz, ticks, actions, events, checks, chars: code.length, bytes: bytes.length };
}

/** Read a code without playing it: { format, seed, hz, ticks, seconds, actions, events, checkpoints, chars, bytes }. */
export function inspect(code) {
  const t = decode(code);
  return { format: t.format, seed: t.seed, hz: t.hz, ticks: t.ticks, seconds: t.ticks / t.hz, actions: t.actions.slice(), events: t.events.length, checkpoints: t.checks.length, chars: t.chars, bytes: t.bytes };
}

function quant(v) { v = +v; if (!Number.isFinite(v)) v = 0; if (v > 1) v = 1; if (v < -1) v = -1; return Math.round(v * Q); }
function makePad(st, names, tick) {
  const bit = (mask, n) => { const i = names.indexOf(n); return i >= 0 && ((mask >>> i) & 1) === 1; };
  return {
    tick,
    down: (n) => bit(st.down, n),
    pressed: (n) => bit(st.pr, n),
    released: (n) => bit(st.rl, n),
    dir: () => ({ x: st.dx / Q, y: st.dy / Q })
  };
}
const same = (a, b) => a.down === b.down && a.pr === b.pr && a.rl === b.rl && a.dx === b.dx && a.dy === b.dy;

/**
 * createReplay(options) -> tapes. options: { input (required), seed, actions, hz, loop, sprites, sheet, layer, sim, reset(seed),
 * hash(), checkEvery, stepInput }. See README for each.
 */
export function createReplay(options) {
  if (!isObj(options)) te("createReplay needs an options object with an input");
  const o = options;
  const input = o.input;
  if (!isObj(input) || typeof input.down !== "function" || typeof input.pressed !== "function" || typeof input.released !== "function" || typeof input.dir !== "function") te("input must be an Input System instance (down, pressed, released, dir)");
  const stepInput = o.stepInput === undefined ? true : o.stepInput;
  if (typeof stepInput !== "boolean") te("stepInput must be true or false");
  if (stepInput && typeof input.step !== "function") te("input.step must be a function (or pass stepInput: false and step it yourself)");
  if (o.seed !== undefined && !(typeof o.seed === "number" && Number.isFinite(o.seed))) te("seed must be a finite number");
  const seed = (o.seed === undefined ? DEFAULTS.seed : o.seed) >>> 0;
  const hz = o.hz === undefined ? DEFAULTS.hz : o.hz;
  if (!(Number.isInteger(hz) && hz >= 1 && hz <= 1000)) te("hz must be a whole number 1..1000");
  const every = o.checkEvery === undefined ? DEFAULTS.checkEvery : o.checkEvery;
  if (!(Number.isInteger(every) && every >= 1)) te("checkEvery must be a whole number of ticks >= 1");
  for (const k of ["reset", "hash", "sim"]) if (o[k] !== undefined && typeof o[k] !== "function") te(k + " must be a function");
  let actions = o.actions;
  if (actions === undefined) actions = isObj(input.spec) && Array.isArray(input.spec.order) ? input.spec.order : (typeof input.bindings === "function" ? Object.keys(input.bindings()) : []);
  if (!Array.isArray(actions)) te("actions must be an array of action names");
  actions = actions.slice();
  if (!actions.length) te("no action names: pass actions: [\"left\", \"right\", \"fire\"]");
  if (actions.length > LIMITS.actions) te("at most " + LIMITS.actions + " actions can be recorded");
  for (const n of actions) if (typeof n !== "string" || !n || n.length > LIMITS.nameLength) te("action names must be non-empty strings up to " + LIMITS.nameLength + " characters");
  if (new Set(actions).size !== actions.length) te("action names must be unique");

  let loop = null, sprites = null, sheet = null, layer = DEFAULTS.ghostLayer, simOpt = o.sim || null;
  const resetFn = o.reset || null, hashFn = o.hash || null;
  const problems = [];
  const report = (code, message) => { if (problems.length < LIMITS.problems) problems.push({ code, message }); };
  function use(u) {
    if (!isObj(u)) te("use() needs an object: { loop, sprites, sheet, layer, sim }");
    if (u.loop !== undefined) { if (u.loop !== null && !(isObj(u.loop) && typeof u.loop.setScale === "function")) te("loop must have setScale(num, den) (a SplazeLoop)"); loop = u.loop; }
    if (u.sprites !== undefined) { if (u.sprites !== null && !(isObj(u.sprites) && typeof u.sprites.add === "function")) te("sprites must be a 2D Sprite System (add)"); sprites = u.sprites; }
    if (u.sheet !== undefined) { if (u.sheet !== null && typeof u.sheet !== "string") te("sheet must be a sheet name"); sheet = u.sheet; }
    if (u.layer !== undefined) { if (!Number.isFinite(u.layer)) te("layer must be a number"); layer = u.layer; }
    if (u.sim !== undefined) { if (u.sim !== null && typeof u.sim !== "function") te("sim must be a function (rng, tape) -> { step(pad, dt), pose() }"); simOpt = u.sim; }
    for (const g of ghosts) if (!g.sprite && !g.removed) g.dress();
  }

  let mode = "live", tick = 0, done = false, desync = null, finalChecked = false;
  let rng = mulberry32(seed);
  let rec = null, cur = null, curSpeed = 1, savedScale = null, restoredTo = null;
  const ghosts = [];
  const hashNow = () => fnvStr(String(hashFn()));
  const callReset = (s) => { if (resetFn) resetFn(s); };

  function sample() {
    let down = 0, pr = 0, rl = 0;
    for (let i = 0; i < actions.length; i++) {
      const n = actions[i];
      if (input.down(n)) down |= 1 << i;
      if (input.pressed(n)) pr |= 1 << i;
      if (input.released(n)) rl |= 1 << i;
    }
    const d = input.dir();
    return { down: down >>> 0, pr: pr >>> 0, rl: rl >>> 0, dx: quant(d && d.x), dy: quant(d && d.y) };
  }
  function compare(t) {
    const c = cur.checks.get(t);
    if (c === undefined) return;
    const got = hashNow();
    if (c !== got && !desync) {
      desync = { tick: t, want: c, got };
      report("desync", "the game played differently from the tape by tick " + t + " (hash " + got.toString(16) + ", tape " + c.toString(16) + ")");
    }
  }
  function finalCheck() { if (!finalChecked && hashFn && cur && tick >= cur.tape.ticks) { finalChecked = true; compare(cur.tape.ticks); } }
  function applySpeed(s) {
    curSpeed = s;
    if (loop) {
      // audit X1: SplazeLoop applies setScale at the next frame and loop.scale shows the current one, so right after a restore
      // (replay ended, or play() during play) loop.scale still reads the slowed speed: remember what was restored instead.
      if (savedScale === null && restoredTo) savedScale = restoredTo;
      if (savedScale === null) { const sc = loop.scale; savedScale = isObj(sc) && Number.isFinite(sc.num) && Number.isFinite(sc.den) ? { num: sc.num, den: sc.den } : { num: 1, den: 1 }; }
      loop.setScale(s);
    } else if (s !== 1) report("speed-needs-loop", "play speed " + s + " is stored in tapes.speed, but no loop was handed in: pass createReplay({ loop }) or tapes.use({ loop }), or scale your own clock by tapes.speed");
  }
  function restoreSpeed() {
    if (loop && savedScale) loop.setScale(savedScale.num, savedScale.den);
    if (loop && savedScale) restoredTo = savedScale; // pending until the loop's next frame (audit X1)
    savedScale = null; curSpeed = 1;
  }
  function readSpeed(po) {
    if (po === undefined) return 1;
    if (!isObj(po)) te("play options must be an object: { speed }");
    if (po.speed === undefined) return 1;
    const s = po.speed;
    if (!(typeof s === "number" && s >= DEFAULTS.minSpeed && s <= DEFAULTS.maxSpeed)) te("speed must be a number from " + DEFAULTS.minSpeed + " to " + DEFAULTS.maxSpeed);
    return s;
  }
  function endPlay() { finalCheck(); restoreSpeed(); cur = null; done = false; mode = "live"; tick = 0; }

  function makeGhost(tape, go) {
    const grng = mulberry32(tape.seed); // the ghost's own stream: it never draws from the live one
    const simF = go.sim !== undefined ? go.sim : simOpt;
    const g = { tape, tick: 0, ev: 0, state: ZERO, pad: makePad(ZERO, tape.actions, 0), done: tape.ticks === 0, removed: false, sprite: null, sim: null, x: 0, y: 0, pending: [], ownSprites: go.sprites, ownSheet: go.sheet };
    if (simF !== null && simF !== undefined) {
      if (typeof simF !== "function") te("sim must be a function (rng, tape) -> { step(pad, dt), pose() }");
      g.sim = simF(grng, inspectOf(tape));
      if (!isObj(g.sim) || typeof g.sim.step !== "function") te("sim(rng) must return { step(pad, dt), pose() }");
    }
    g.place = () => {
      const p = g.sim && typeof g.sim.pose === "function" ? g.sim.pose() : null;
      if (isObj(p)) { if (Number.isFinite(p.x)) g.x = p.x; if (Number.isFinite(p.y)) g.y = p.y; }
      if (g.sprite && !g.sprite.removed) { g.sprite.x = g.x; g.sprite.y = g.y; if (isObj(p) && p.flip !== undefined && typeof g.sprite.flip === "function") g.sprite.flip(!!p.flip); }
    };
    g.dress = () => {
      const sys = g.ownSprites || sprites, sh = g.ownSheet || sheet;
      if (!sys || !sh) return false;
      g.sprite = sys.add({ sheet: sh, x: g.x, y: g.y, layer, alpha: DEFAULTS.ghostAlpha });
      const list = g.pending; g.pending = [];
      for (const [k, args] of list) g.sprite[k](...args);
      g.place();
      return true;
    };
    g.advance = () => {
      if (g.removed || g.done) return;
      while (g.ev < tape.events.length && tape.events[g.ev].t === g.tick) { g.state = tape.events[g.ev]; g.ev++; }
      g.pad = makePad(g.state, tape.actions, g.tick);
      g.tick += 1;
      if (g.sim) g.sim.step(g.pad, 1 / tape.hz);
      g.place();
      if (g.tick >= tape.ticks) g.done = true;
    };
    const fx = (k, args) => { if (g.sprite) g.sprite[k](...args); else g.pending.push([k, args]); };
    g.api = {
      get tick() { return g.tick; },
      get length() { return tape.ticks; },
      get done() { return g.done; },
      get removed() { return g.removed; },
      get pad() { return g.pad; },
      get sprite() { return g.sprite; },
      get x() { return g.x; },
      get y() { return g.y; },
      get effects() { return g.pending.map(([k, a]) => k + "(" + a.filter((v) => typeof v !== "function").map((v) => JSON.stringify(v)).join(", ") + ")"); },
      rng: () => grng(),
      place(x, y) { if (!Number.isFinite(x) || !Number.isFinite(y)) te("place(x, y) needs numbers"); g.x = x; g.y = y; if (g.sprite && !g.sprite.removed) { g.sprite.x = x; g.sprite.y = y; } return g.api; },
      fade(to, seconds, onDone) {
        if (!(typeof to === "number" && to >= 0 && to <= 1)) te("fade target must be 0..1");
        const s = seconds === undefined ? 0 : seconds;
        fx("fade", onDone === undefined ? [to, s] : [to, s, onDone]); return g.api;
      },
      glow(color, size, strength) { fx("glow", strength === undefined ? [color, size] : [color, size, strength]); return g.api; },
      tint(color, amount) { fx("tint", amount === undefined ? [color] : [color, amount]); return g.api; },
      attach(sprite) { if (!isObj(sprite) || !("x" in sprite)) te("attach() needs a sprite"); g.sprite = sprite; const list = g.pending; g.pending = []; for (const [k, a] of list) sprite[k](...a); g.place(); return g.api; },
      remove() {
        if (g.removed) return false;
        g.removed = true;
        if (g.sprite && !g.sprite.removed) g.sprite.remove(); // the ghost's sprite leaves its system too
        const i = ghosts.indexOf(g); if (i >= 0) ghosts.splice(i, 1);
        return true;
      }
    };
    g.place();
    if (!g.dress()) report("ghost-no-sprite", "the ghost has no sprite yet: hand in { sprites, sheet } (createReplay, tapes.use or ghost(code, opts)) or ghost.attach(sprite); its effects wait until then");
    if (!g.sim) report("ghost-no-sim", "the ghost has no sim: it hands out ghost.pad and ghost.rng() each tick for your own copy of the game (ghost.place(x, y)), or pass { sim }");
    return g;
  }
  const inspectOf = (t) => ({ seed: t.seed, hz: t.hz, ticks: t.ticks, actions: t.actions.slice() });

  const api = {
    /** Start a fresh recording at tick 0: the seeded stream restarts at the seed and reset(seed) runs. */
    record() {
      if (mode === "play") throw new ReplayError("busy-playing", "record() while a replay is playing: stop() it first");
      if (mode === "record") throw new ReplayError("busy-recording", "record() while already recording: stop() first");
      rec = { events: [], checks: [], last: ZERO };
      tick = 0; done = false; desync = null;
      rng = mulberry32(seed); // record starts at the seed
      callReset(seed);
      mode = "record";
      return api;
    },
    /** One logic tick: steps the input once, ghosts advance one tick, returns this tick's pad (live, recorded or replayed). */
    step() {
      restoredTo = null; // a logic tick is running, so the loop's frame has applied any scale set before it (audit X1)
      if (stepInput) input.step();
      if (hashFn && tick > 0 && tick % every === 0) { if (mode === "record") rec.checks.push({ t: tick, h: hashNow() }); else if (mode === "play" && tick < cur.tape.ticks) compare(tick); }
      let pad;
      if (mode === "play") {
        const tape = cur.tape;
        if (tick >= tape.ticks) {
          finalCheck();
          pad = makePad(ZERO, tape.actions, tick);
        } else {
          while (cur.ev < tape.events.length && tape.events[cur.ev].t === tick) { cur.state = tape.events[cur.ev]; cur.ev++; }
          pad = makePad(cur.state, tape.actions, tick);
          tick += 1; // one tape tick per call, at any speed
          if (tick >= tape.ticks) { done = true; // the last tape tick has been handed out
            restoreSpeed(); }
        }
      } else {
        const st = sample();
        const live = makePad(st, actions, tick);
        if (mode === "record") {
          if (!same(st, rec.last)) { rec.events.push({ t: tick, down: st.down, pr: st.pr, rl: st.rl, dx: st.dx, dy: st.dy }); rec.last = st; }
          tick += 1;
        }
        pad = live;
      }
      for (const g of ghosts.slice()) g.advance();
      return pad;
    },
    /** Recording: returns the shareable code. Playing: ends the replay (null). Idle: null and a problem. */
    stop() {
      if (mode === "record") {
        if (hashFn && !(rec.checks.length && rec.checks[rec.checks.length - 1].t === tick)) rec.checks.push({ t: tick, h: hashNow() });
        const code = encode({ seed, hz, ticks: tick, actions, events: rec.events, checks: rec.checks });
        mode = "live"; tick = 0; rec = null;
        return code;
      }
      if (mode === "play") { endPlay(); return null; }
      report("stop-without-record", "stop() with nothing recording or playing");
      return null;
    },
    /** Play a code from tick 0: same presses, same seed (the stream restarts at the code's seed, reset(seed) runs). */
    play(code, po) {
      if (mode === "record") throw new ReplayError("busy-recording", "play() while recording would lose the recording: stop() first");
      const tape = decode(code);
      const speed = readSpeed(po);
      if (mode === "play") endPlay();
      if (tape.hz !== hz) report("hz-mismatch", "the code was recorded at " + tape.hz + " ticks/s, this replay runs at " + hz);
      cur = { tape, ev: 0, state: ZERO, checks: new Map(tape.checks.map((c) => [c.t, c.h])) };
      tick = 0; done = tape.ticks === 0; desync = null; finalChecked = false;
      rng = mulberry32(tape.seed); // play starts at the tape's seed
      callReset(tape.seed);
      mode = "play";
      applySpeed(speed);
      return api;
    },
    /** A see-through second run of the code on its own seeded stream; one tick per tapes.step(). */
    ghost(code, go) {
      const tape = decode(code);
      if (go !== undefined && !isObj(go)) te("ghost options must be an object: { sprites, sheet, sim }");
      if (ghosts.length >= LIMITS.ghosts) throw new ReplayError("too-many-ghosts", "at most " + LIMITS.ghosts + " ghosts at once");
      const g = makeGhost(tape, go || {});
      ghosts.push(g);
      return g.api;
    },
    use(u) { use(u); return api; },
    inspect,
    /** The shared seeded random number (0..1). Use it for everything random in gameplay. */
    rng: () => rng(),
    getRng: () => rng,
    problems: () => problems.map((p) => ({ code: p.code, message: p.message })),
    get mode() { return mode; },
    get recording() { return mode === "record"; },
    get playing() { return mode === "play"; },
    get done() { return done; },
    get tick() { return tick; },
    get length() { return mode === "play" ? cur.tape.ticks : mode === "record" ? tick : 0; },
    get speed() { return curSpeed; },
    get seed() { return mode === "play" ? cur.tape.seed : seed; },
    get desync() { return desync ? { tick: desync.tick, want: desync.want, got: desync.got } : null; },
    get ghosts() { return ghosts.map((g) => g.api); },
    get actions() { return actions.slice(); },
    hz, NAME, VERSION
  };
  if (o.loop !== undefined || o.sprites !== undefined || o.sheet !== undefined || o.layer !== undefined) use({ loop: o.loop, sprites: o.sprites, sheet: o.sheet, layer: o.layer });
  return api;
}

export default { createReplay, inspect, mulberry32, ReplayError, NAME, VERSION, DEFAULTS, LIMITS };
