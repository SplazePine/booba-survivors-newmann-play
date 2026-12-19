/**
 * SplazeLoop — a generic, dependency-free fixed-step main loop.
 *
 * Logic ticks at a fixed rate (default 60 Hz). Drawing happens once per
 * frame with an interpolation alpha in [0, 1). Time is accumulated in
 * integer nanoseconds (ns×hz), so the clock does not drift.
 *
 * Works as an ES module (import), in Node, and — via splazeloop.umd.js —
 * as a plain <script> that sets globalThis.SplazeLoop.
 *
 * No renderer, engine, or framework dependencies.
 */

/** FNV-1a 32-bit over a serialized state. Deterministic for plain JSON-like values. */

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function serialize(v) {
  if (v == null) return String(v);
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v !== "object") return JSON.stringify(v);
  if (ArrayBuffer.isView(v)) return "[" + Array.from(v).join(",") + "]";
  if (Array.isArray(v)) return "[" + v.map(serialize).join(",") + "]";
  const keys = Object.keys(v).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + serialize(v[k])).join(",") + "}";
}

function hashState(v) {
  return fnv1a32(serialize(v)).toString(16).padStart(8, "0");
}

/** Seeded mulberry32. Never use Math.random in sim code. */
function mulberry32(seed) {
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

/** Best-effort continued-fraction rational. Integers stay n/1. */
function toRational(x, maxDen = 1000000) {
  if (typeof x === "bigint") {
    const n = Number(x);
    if (!Number.isSafeInteger(n)) throw new Error("SplazeLoop: integer out of range");
    return { num: n, den: 1 };
  }
  if (typeof x !== "number" || !Number.isFinite(x)) {
    throw new Error("SplazeLoop: expected a finite number, got " + x);
  }
  if (Object.is(x, -0)) x = 0;
  if (Number.isInteger(x)) return { num: x, den: 1 };
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x);
  let n0 = 0, d0 = 1, n1 = 1, d1 = 0;
  let frac = x;
  for (let i = 0; i < 40; i++) {
    const ai = Math.floor(frac + 1e-12);
    const num = ai * n1 + n0;
    const den = ai * d1 + d0;
    if (den > maxDen) break;
    n0 = n1; d0 = d1; n1 = num; d1 = den;
    const rem = frac - ai;
    if (rem < 1e-12) break;
    frac = 1 / rem;
  }
  if (!d1) return { num: 0, den: 1 };
  return { num: sign * n1, den: d1 };
}

function composeRational(n, d) {
  const a = toRational(n);
  const b = toRational(d == null ? 1 : d);
  let num = a.num * b.den;
  let den = a.den * b.num;
  if (den < 0) { num = -num; den = -den; }
  if (den === 0) throw new Error("SplazeLoop: scale denominator is 0");
  return { num, den };
}

function hashHex(v) { return hashState(v); }

/** Interpolation helpers for SplazeLoop. prev must be a copy, never the same object as curr. */

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpN(a, b, t) {
  const n = a.length, out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

/** Copy a plain number/array/object snapshot (no functions, no cycles). */
function copyState(s) {
  if (s == null || typeof s !== "object") return s;
  if (Array.isArray(s)) return s.map(copyState);
  if (ArrayBuffer.isView(s)) return new s.constructor(s);
  const o = {};
  for (const k of Object.keys(s)) o[k] = copyState(s[k]);
  return o;
}

function dot4(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}

function norm4(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

/** Slerp with hemisphere flip (dot < 0 => negate q1). Also usable as nlerp if slerp=false. */
function slerp(q0, q1, t, useNlerp = false) {
  let a = q0, b = q1.slice();
  let d = dot4(a, b);
  if (d < 0) {
    b[0] = -b[0]; b[1] = -b[1]; b[2] = -b[2]; b[3] = -b[3];
    d = -d;
  }
  if (useNlerp || d > 0.9995) return norm4(lerpN(a, b, t));
  const th = Math.acos(Math.min(1, d));
  const s = Math.sin(th);
  const w0 = Math.sin((1 - t) * th) / s;
  const w1 = Math.sin(t * th) / s;
  return [a[0] * w0 + b[0] * w1, a[1] * w0 + b[1] * w1, a[2] * w0 + b[2] * w1, a[3] * w0 + b[3] * w1];
}

function nlerp(q0, q1, t) {
  return slerp(q0, q1, t, true);
}

/**
 * Interpolate a gameplay snapshot. Numbers lerp; quat keys (name ends with 'Quat' or value.length===4 + _quat flag) slerp;
 * `snap` or `teleport` on curr skips interpolation.
 */
function interpState(prev, curr, alpha, opts = {}) {
  if (!prev || (curr && (curr.snap || curr.teleport))) return copyState(curr);
  const t = alpha < 0 ? 0 : alpha >= 1 ? 1 - Number.EPSILON : alpha;
  return mix(prev, curr, t, opts);
}

function mix(a, b, t, opts) {
  if (typeof a === "number" && typeof b === "number") return lerp(a, b, t);
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    const n = Math.min(a.length, b.length);
    const out = new a.constructor(n);
    for (let i = 0; i < n; i++) out[i] = a[i] + (b[i] - a[i]) * t;
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length === 4 && b.length === 4 && (opts.quat || opts.asQuat)) return slerp(a, b, t);
    const n = Math.min(a.length, b.length), out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = mix(a[i], b[i], t, opts);
    return out;
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !ArrayBuffer.isView(a)) {
    const o = {};
    for (const k of Object.keys(b)) {
      if (k in a) {
        const q = k.endsWith("Quat") || k === "quat" || k === "q";
        o[k] = mix(a[k], b[k], t, q ? { asQuat: true } : opts);
      } else o[k] = copyState(b[k]);
    }
    return o;
  }
  return copyState(b);
}

export const PHASES = Object.freeze([
  "input", "events", "logic", "physics", "postPhysics", "anim", "late", "hash"
]);
/** @deprecated use "events" — same hook list */
export const PHASE_FLUSH = "events";

const TICK_UNITS = 1000000000; // 1e9 — one tick in acc units (Number, for alpha)
const TICK_UNITS_N = 1000000000n;

function defaultNow() {
  if (typeof performance !== "undefined" && performance.now) return performance.now();
  return Date.now();
}

function clampDtMs(dtMs) {
  if (dtMs == null || !Number.isFinite(dtMs) || dtMs < 0) return 0;
  return dtMs;
}

/**
 * @param {object} opts
 * @param {number} [opts.hz=60]
 * @param {number} [opts.maxSteps=8]
 * @param {number} [opts.scaleNum=1]
 * @param {number} [opts.scaleDen=1]
 * @param {number} [opts.drawCap=0]  30 | 60 | 0=uncapped
 * @param {number} [opts.inputWindowMs=125]
 * @param {number} [opts.seed=1]
 * @param {number} [opts.rewindEvery=60]
 * @param {number} [opts.rewindBudget=16777216]
 * @param {function} [opts.now]
 * @param {function} [opts.raf]
 * @param {function} [opts.caf]
 * @param {object} [opts.visibility]  { hidden, addEventListener, removeEventListener }
 * @param {object} [opts.intersection] { element, root, observerCtor }
 * @param {function} [opts.getState]  optional state snapshot for hash / rewind
 * @param {function} [opts.setState]
 */
export function createLoop(opts = {}) {
  const hzR = toRational(opts.hz == null ? 60 : opts.hz);
  const hzNum = hzR.num, hzDen = hzR.den;
  const hz = hzNum / hzDen; // public numeric rate (may be 59.94)
  const maxSteps = opts.maxSteps == null ? 8 : opts.maxSteps;
  const inputWindowMs = opts.inputWindowMs == null ? 125 : opts.inputWindowMs;
  const rewindEvery = opts.rewindEvery == null ? 60 : opts.rewindEvery;
  const rewindBudget = opts.rewindBudget == null ? 16 * 1024 * 1024 : opts.rewindBudget;
  const maxGapMs = opts.maxGapMs == null ? null : opts.maxGapMs; // N6: optional resume threshold
  // Test-only fault injection for planted bugs. Never set in production.
  const fault = opts.fault || null;
  const nowFn = opts.now || defaultNow;
  const raf = opts.raf != null ? opts.raf : (typeof requestAnimationFrame !== "undefined" ? requestAnimationFrame.bind(typeof window !== "undefined" ? window : globalThis) : null);
  const caf = opts.caf != null ? opts.caf : (typeof cancelAnimationFrame !== "undefined" ? cancelAnimationFrame.bind(typeof window !== "undefined" ? window : globalThis) : null);
  const visibility = opts.visibility !== undefined ? opts.visibility : (typeof document !== "undefined" ? document : null);

  const scale0 = composeRational(opts.scaleNum == null ? 1 : opts.scaleNum, opts.scaleDen == null ? 1 : opts.scaleDen);
  let scaleNum = scale0.num;
  let scaleDen = scale0.den;
  let pendingScale = null;
  let scaleRem = 0n;
  let drawCap = opts.drawCap == null ? 0 : opts.drawCap;
  let seed = opts.seed == null ? 1 : opts.seed >>> 0;
  let rng = mulberry32(seed);

  let acc = 0n;
  let tick = 0;
  let lastTime = null;
  let lastNs = null;
  let alpha = 0;
  let paused = false;
  let autoHidden = false;
  let running = false;
  let rafId = 0;
  let firstDrawDone = false;
  let hitStopLeft = 0;
  let droppedTicks = 0;
  let droppedMs = 0;
  let frames = 0;
  let draws = 0;
  let updates = 0;
  let lastDtMs = 0;
  let lastFrameMs = 0;
  let lastPhaseMs = {};
  let ticksThisFrame = 0;
  let resumeGuard = false;
  let snapFlag = false;
  let lastHash = "00000000";
  let drawAccMs = 0;
  let unsubVis = null;
  let unsubBlur = null;
  let io = null;

  const hooks = Object.create(null);
  for (const p of PHASES) hooks[p] = [];
  hooks.flush = hooks.events; // Stage 2 alias — same list as "events"
  hooks.render = [];
  hooks.ui = [];
  hooks.fx = [];
  hooks.governor = [];

  const channels = Object.create(null); // name -> { scaleNum, scaleDen, hooks:[] }

  let eventQ = [];
  let timers = [];
  let timerId = 1;
  let delivery = false;

  // input latch + buffer
  let pressedBits = 0;
  let heldBits = 0;
  let liveHeld = 0; // physical down mask, updated in feed() order
  let releasedBits = 0;
  let pendingPress = 0;
  let pendingRelease = 0;
  /** @type {{mask:number, tick:number, kind:string}[]} */
  const inputBuf = [];
  const windowTicks = Math.max(1, Math.round((inputWindowMs / 1000) * hz));
  const inputLog = []; // {tick, mask, press, release, scale?}
  let logStart = 0; // tick before the first retained log row; logStart + inputLog.length === tick
  let insideTick = false;
  let forceSnapAtEnd = false;
  const scaleLog = [];
  let lastInputMask = 0;
  let scaleEventPending = null;

  // rewind ring
  const snaps = [];
  let snapBytes = 0;

  // optional auto state tracking
  let prevState = null;
  let currState = null;
  const getState = opts.getState || null;
  const setState = opts.setState || null;

  const stats = {
    tick: 0, frames: 0, draws: 0, updates: 0, alpha: 0, acc: 0,
    paused: false, hidden: false, droppedTicks: 0, droppedMs: 0,
    ticksThisFrame: 0, lastDtMs: 0, lastFrameMs: 0, lastPhaseMs: {},
    hash: "00000000", hz, maxSteps, scaleNum, scaleDen, drawCap, fps: 0
  };
  let fpsAcc = 0, fpsN = 0, fps = 0;

  function isFrozen() { return paused || autoHidden; }

  function setHidden(v, source) {
    const was = autoHidden;
    autoHidden = !!v;
    if (autoHidden) {
      lastTime = nowFn();
      lastNs = Math.round(lastTime * 1e6);
      // drop pending frame debt
    } else if (was) {
      lastTime = nowFn();
      lastNs = Math.round(lastTime * 1e6);
      resumeGuard = true;
    }
    void source;
  }

  function hookVisibility() {
    if (!visibility || typeof visibility.addEventListener !== "function") return;
    const onVis = () => {
      const hid = !!(visibility.hidden || visibility.visibilityState === "hidden");
      setHidden(hid, "visibilitychange");
      if (hid) paused && (autoHidden = true);
    };
    visibility.addEventListener("visibilitychange", onVis);
    unsubVis = () => visibility.removeEventListener("visibilitychange", onVis);
    const target = opts.blurTarget || (typeof window !== "undefined" ? window : null);
    if (target && typeof target.addEventListener === "function") {
      const onBlur = () => setHidden(true, "blur");
      const onFocus = () => { if (!(visibility.hidden)) setHidden(false, "focus"); };
      target.addEventListener("blur", onBlur);
      target.addEventListener("focus", onFocus);
      unsubBlur = () => {
        target.removeEventListener("blur", onBlur);
        target.removeEventListener("focus", onFocus);
      };
    }
  }

  function hookIntersection() {
    const cfg = opts.intersection;
    if (!cfg || !cfg.element) return;
    const Ctor = cfg.observerCtor || (typeof IntersectionObserver !== "undefined" ? IntersectionObserver : null);
    if (!Ctor) return;
    io = new Ctor((entries) => {
      const e = entries[entries.length - 1];
      setHidden(!(e && e.isIntersecting), "intersection");
    }, { root: cfg.root || null, threshold: cfg.threshold || 0 });
    io.observe(cfg.element);
  }

  function register(phase, fn, meta) {
    if (!hooks[phase]) throw new Error("unknown phase " + phase);
    const order = meta && meta.order != null ? meta.order : 0;
    const rec = { fn, order, i: hooks[phase].length };
    hooks[phase].push(rec);
    hooks[phase].sort((a, b) => a.order - b.order || a.i - b.i);
    return () => {
      const arr = hooks[phase];
      const x = arr.indexOf(rec);
      if (x >= 0) arr.splice(x, 1);
    };
  }

  function runHooks(phase, payload) {
    const t0 = defaultNow();
    const arr = hooks[phase];
    if (arr) for (let i = 0; i < arr.length; i++) arr[i].fn(payload);
    lastPhaseMs[phase] = defaultNow() - t0;
  }

  function flushEvents() {
    if (delivery) return;
    delivery = true;
    const batch = eventQ;
    eventQ = [];
    for (let i = 0; i < batch.length; i++) {
      const e = batch[i];
      if (e && typeof e.fn === "function") e.fn(e.data);
      // listeners on 'flush' already ran or will run; also dispatch named handlers
      if (e && e.name && hooks._named && hooks._named[e.name]) {
        const ls = hooks._named[e.name];
        for (let j = 0; j < ls.length; j++) ls[j](e.data, e);
      }
    }
    delivery = false;
  }

  function emit(name, data) {
    eventQ.push({ name, data, tick, fn: null });
    if (!delivery) {
      // queued until next phase boundary (doTick calls flushEvents between phases)
    }
    return loop;
  }

  function onNamed(name, fn) {
    hooks._named = hooks._named || Object.create(null);
    (hooks._named[name] || (hooks._named[name] = [])).push(fn);
    return loop;
  }

  function after(ticks, fn) {
    const id = timerId++;
    timers.push({ id, at: tick + ticks, every: 0, fn, cancelled: false });
    return id;
  }
  function every(ticks, fn) {
    const id = timerId++;
    timers.push({ id, at: tick + ticks, every: ticks, fn, cancelled: false });
    return id;
  }
  function cancelTimer(id) {
    for (const t of timers) if (t.id === id) t.cancelled = true;
  }

  function runTimers() {
    for (const t of timers) {
      if (t.cancelled || t.at > tick) continue;
      t.fn(tick);
      if (t.every > 0) t.at = tick + t.every;
      else t.cancelled = true;
    }
    if (timers.length > 64) timers = timers.filter(t => !t.cancelled);
  }

  function feedInput(ev) {
    // ev: { type:'key'|'bit', code? , bit?, down:boolean } or { press:mask, release:mask }
    // Apply release then press when both are in one call; separate feed() calls keep event order (B4).
    if (ev.press != null || ev.release != null) {
      if (ev.release) { pendingRelease |= ev.release; liveHeld &= ~ev.release; }
      if (ev.press) { pendingPress |= ev.press; liveHeld |= ev.press; }
      return loop;
    }
    const bit = ev.bit != null ? ev.bit : ev.code ? hashState(ev.code) & 31 : 0;
    const mask = 1 << (bit & 31);
    if (ev.down) { pendingPress |= mask; liveHeld |= mask; }
    else { pendingRelease |= mask; liveHeld &= ~mask; }
    return loop;
  }

  function pushInputLog(rec) {
    inputLog.push(rec);
    if (inputLog.length > 200000) inputLog.splice(0, inputLog.length - 100000);
    if (inputLog.length) {
      const start = inputLog[0].tick - 1;
      if (start > logStart) {
        logStart = start;
        // F2: every surviving snapshot must have full log coverage.
        if (fault !== "rewind-keep-stale-snaps") pruneSnaps(undefined, logStart);
      }
    }
    while (inputBuf.length && tick - inputBuf[0].tick > windowTicks) inputBuf.shift();
  }

  function sampleInput() {
    pressedBits = pendingPress;
    releasedBits = pendingRelease;
    heldBits = liveHeld; // physical state at end of the window, not (held|press)&~release
    pendingPress = 0;
    pendingRelease = 0;
    lastInputMask = heldBits;
    const rec = { tick, mask: heldBits, press: pressedBits, release: releasedBits };
    if (scaleEventPending) {
      rec.scale = scaleEventPending;
      scaleLog.push({ tick, ...scaleEventPending });
      scaleEventPending = null;
    }
    if (pressedBits) {
      inputBuf.push({ mask: pressedBits, tick, kind: "press" });
    }
    pushInputLog(rec);
  }

  /** Hit-stop tick: write a log row (press=0, release=0, current held) but keep pending edges latched (N5 + R2). */
  function sampleInputFrozen() {
    if (fault === "skip-hitstop-log") return;
    pressedBits = 0;
    releasedBits = 0;
    heldBits = liveHeld;
    lastInputMask = heldBits;
    pushInputLog({ tick, mask: heldBits, press: 0, release: 0 });
  }

  function consumeBuffered(mask) {
    for (let i = 0; i < inputBuf.length; i++) {
      if (inputBuf[i].mask & mask) {
        const m = inputBuf[i];
        inputBuf.splice(i, 1);
        return m;
      }
    }
    return null;
  }

  function rateDen() { return BigInt(scaleDen) * BigInt(hzDen); }

  function addTime(dtNs) {
    if (scaleNum === 0 || scaleDen === 0) return;
    const den = rateDen();
    const add = BigInt(dtNs) * BigInt(hzNum) * BigInt(scaleNum) + scaleRem;
    acc += add / den;
    scaleRem = add % den;
    if (acc < 0n) acc = 0n;
  }

  function applyPendingScale() {
    if (!pendingScale) return;
    const newNum = pendingScale.num;
    const newDen = pendingScale.den;
    // N1: leftover is scaleRem / oldDen acc-units; rescale into the new denominator.
    const oldDen = rateDen();
    const nextDen = BigInt(newDen) * BigInt(hzDen);
    if (scaleRem !== 0n && oldDen !== 0n) {
      scaleRem = (scaleRem * nextDen) / oldDen;
    }
    scaleNum = newNum;
    scaleDen = newDen;
    const ev = { num: scaleNum, den: scaleDen };
    pendingScale = null;
    scaleEventPending = ev;
  }

  function takeSnapshot(force) {
    if (!getState) return;
    if (rewindEvery <= 0) return;
    if (!force && tick % rewindEvery !== 0) return;
    if (force && snaps.length && snaps[snaps.length - 1].rec.tick === tick) {
      snaps[snaps.length - 1].rec.hitStopLeft = hitStopLeft;
      return;
    }
    const state = copyState(getState());
    const rem = acc % TICK_UNITS_N; // never store pending mid-frame ticks (N8)
    const rec = {
      tick, state, inputIndex: inputLog.length,
      scaleNum, scaleDen, scaleRem: scaleRem.toString(),
      seed, rngState: rng.state(), hitStopLeft,
      acc: Number(rem < 0n ? 0n : rem),
      liveHeld, heldBits, pendingPress, pendingRelease, pressedBits, releasedBits,
      inputBuf: inputBuf.map(e => ({ mask: e.mask, tick: e.tick, kind: e.kind })),
      eventQ: eventQ.slice(),
      timerId,
      timers: timers.map(tm => ({ id: tm.id, at: tm.at, every: tm.every, fn: tm.fn, cancelled: tm.cancelled }))
    };
    const bytes = 256 + JSON.stringify(state).length;
    snaps.push({ rec, bytes });
    snapBytes += bytes;
    while (snaps.length > 1 && snapBytes > rewindBudget) {
      const d = snaps.shift();
      snapBytes -= d.bytes;
    }
  }

  function doTick(gameplay) {
    insideTick = true;
    ticksThisFrame++;
    updates++;
    tick++;
    stats.tick = tick;

    const payloadBase = () => ({
      dt: 1 / hz, t: tick / hz, tick, hz,
      input: { pressed: pressedBits, held: heldBits, released: releasedBits, consume: consumeBuffered },
      rng, snap: snapFlag
    });

    const phasesToRun = gameplay
      ? PHASES
      : ["input", "events", "hash"]; // hit-stop: input + hash; fx/ui are per-frame

    for (let i = 0; i < phasesToRun.length; i++) {
      const p = phasesToRun[i];
      // N5: hold pending edges during hit-stop so they reach the next gameplay tick.
      // R2: still write a log record on frozen ticks so replay has one row per tick.
      if (p === "input") {
        if (gameplay) sampleInput();
        else sampleInputFrozen();
      }
      if (p === "events" || p === "flush") { runTimers(); flushEvents(); }
      runHooks(p, payloadBase());
      // phase boundary: deliver any events emitted mid-phase
      if (p !== "events" && p !== "flush") flushEvents();
    }

    if (gameplay && getState) {
      prevState = currState;
      currState = copyState(getState());
      if (snapFlag && currState && typeof currState === "object") currState.snap = true;
    }
    snapFlag = false;

    if (hooks.hash.length === 0 && getState) lastHash = hashState(getState());
    else if (opts.hash) lastHash = opts.hash(getState ? getState() : { tick });

    // F1: a hitStop() from a hook defers the forced snapshot until every phase, including hash, has run.
    takeSnapshot(forceSnapAtEnd);
    forceSnapAtEnd = false;
    insideTick = false;
  }

  function maybeDropCap() {
    if (acc >= TICK_UNITS_N) {
      const extra = acc / TICK_UNITS_N;
      droppedTicks += Number(extra);
      droppedMs += Number(extra) * (1000 / hz);
      acc = acc % TICK_UNITS_N;
    }
  }

  /**
   * Inject one frame of wall time in milliseconds.
   * This is the only path that advances the accumulator.
   */
  function pump(dtMs, dtNsExact) {
    const tFrame0 = defaultNow();
    frames++;
    ticksThisFrame = 0;

    applyPendingScale();

    let dt = clampDtMs(dtMs);
    // B3: never store a raw NaN/Inf dt in lastDtMs / draw cap / fps.
    lastDtMs = dt;

    if (maxGapMs != null && dt > maxGapMs) {
      // NB2: count the skipped span like a cap drop, including time scale and acc remainder.
      const gapNs = BigInt(Math.round(dt * 1e6));
      if (scaleNum !== 0 && scaleDen !== 0) {
        const den = rateDen();
        const add = gapNs * BigInt(hzNum) * BigInt(scaleNum) + scaleRem;
        const newAcc = acc + add / den;
        droppedTicks += Number(newAcc / TICK_UNITS_N);
      }
      droppedMs += dt;
      resumeGuard = true;
      lastTime = nowFn();
      lastNs = Math.round(lastTime * 1e6);
      dt = 0;
      lastDtMs = 0;
    }

    const uiDt = dt;

    // UI always ticks (pause / hidden still draw menus)
    runHooks("ui", { dt: uiDt / 1000, dtMs: uiDt, tick, paused: isFrozen() || scaleNum === 0, alpha });

    if (isFrozen() || scaleNum === 0) {
      // frozen alpha, no sim time, no burst
      lastTime = nowFn();
      lastNs = Math.round(lastTime * 1e6);
      // still draw
      maybeDraw(true);
      lastFrameMs = defaultNow() - tFrame0;
      updateStats();
      return stats;
    }

    let dtNs = dtNsExact != null ? dtNsExact : Math.round(dt * 1e6);
    if (!Number.isFinite(dtNs) || dtNs < 0) dtNs = 0;

    addTime(dtNs);

    const cap = resumeGuard ? 1 : maxSteps;
    resumeGuard = false;

    while (acc >= TICK_UNITS_N && ticksThisFrame < cap) {
      acc -= TICK_UNITS_N;
      const gameplay = hitStopLeft <= 0;
      if (hitStopLeft > 0) hitStopLeft--;
      doTick(gameplay);
    }
    maybeDropCap();

    alpha = Number(acc) / TICK_UNITS;
    if (!Number.isFinite(alpha) || alpha < 0) alpha = 0;
    if (alpha >= 1) alpha = 1 - Number.EPSILON;

    // unscaled FX channel (runs even during hit-stop; not during explicit pause — pause already returned)
    runHooks("fx", { dt: uiDt / 1000, dtMs: uiDt, tick, alpha, hitStop: hitStopLeft });

    maybeDraw(false);
    lastFrameMs = defaultNow() - tFrame0;
    for (const g of hooks.governor) g.fn({ frameMs: lastFrameMs, dropped: droppedTicks, ticksThisFrame, drawCap });
    updateStats();
    return stats;
  }

  function maybeDraw(frozen) {
    frames; // draw decision
    let doIt = true;
    if (drawCap > 0) {
      drawAccMs += lastDtMs;
      const period = 1000 / drawCap;
      if (drawAccMs < period && draws > 0) doIt = false;
      else drawAccMs = drawAccMs % period;
    }
    if (!doIt) return;
    const a = frozen ? alpha : alpha;
    const payload = {
      alpha: a, t: tick / hz, tick,
      prev: prevState, curr: currState,
      interp: (p, c) => interpState(p == null ? prevState : p, c == null ? currState : c, a),
      stats
    };
    draws++;
    runHooks("render", payload);
  }

  function updateStats() {
    fpsAcc += lastDtMs;
    fpsN++;
    if (fpsAcc >= 500) { fps = fpsN / (fpsAcc / 1000); fpsAcc = 0; fpsN = 0; }
    stats.tick = tick;
    stats.frames = frames;
    stats.draws = draws;
    stats.updates = updates;
    stats.alpha = alpha;
    stats.acc = Number(acc);
    stats.paused = paused;
    stats.hidden = autoHidden;
    stats.droppedTicks = droppedTicks;
    stats.droppedMs = droppedMs;
    stats.ticksThisFrame = ticksThisFrame;
    stats.lastDtMs = lastDtMs;
    stats.lastFrameMs = lastFrameMs;
    stats.lastPhaseMs = lastPhaseMs;
    stats.hash = lastHash;
    stats.hz = hz;
    stats.maxSteps = maxSteps;
    stats.scaleNum = scaleNum;
    stats.scaleDen = scaleDen;
    stats.drawCap = drawCap;
    stats.fps = fps;
    stats.hitStop = hitStopLeft;
    stats.snapBytes = snapBytes;
  }

  function frame(ts) {
    if (!running) return;
    const tsNs = Math.round(Number(ts) * 1e6);
    if (!Number.isFinite(tsNs)) {
      if (running && raf) rafId = raf(frame);
      return;
    }
    if (lastNs == null) lastNs = tsNs;
    let dtNs = tsNs - lastNs;
    if (dtNs < 0) dtNs = 0; // NB1: never count a backwards span
    lastNs = lastNs > tsNs ? lastNs : tsNs; // rebase only forward; a backward ts must not shrink lastNs
    lastTime = ts;
    // N3: difference absolute ns timestamps so per-frame rounding does not accumulate.
    pump(dtNs / 1e6, dtNs);
    if (running && raf) rafId = raf(frame);
  }

  function start() {
    running = true;
    lastTime = nowFn();
    lastNs = Math.round(lastTime * 1e6);
    if (!firstDrawDone) {
      firstDrawDone = true;
      // first-frame-fast: paint immediately so X embeds are not blank
      lastDtMs = 0;
      maybeDraw(true);
    }
    hookVisibility();
    hookIntersection();
    if (raf) rafId = raf(frame);
    return loop;
  }

  function stop() {
    running = false;
    if (rafId && caf) caf(rafId);
    rafId = 0;
    if (unsubVis) unsubVis();
    if (unsubBlur) unsubBlur();
    if (io && io.disconnect) io.disconnect();
    return loop;
  }

  function pause() {
    paused = true;
    lastTime = nowFn();
    lastNs = Math.round(lastTime * 1e6);
    resumeGuard = true;
    return loop;
  }
  function resume() {
    paused = false;
    lastTime = nowFn();
    lastNs = Math.round(lastTime * 1e6);
    resumeGuard = true;
    autoHidden = false;
    return loop;
  }

  function stepOnce() {
    // force one sim tick even while paused (debug frame-step)
    const was = paused;
    const wasH = autoHidden;
    paused = false;
    autoHidden = false;
    const saveGuard = resumeGuard;
    resumeGuard = false;
    // add exactly one tick of time
    acc += TICK_UNITS_N;
    const capWas = maxSteps;
    void capWas;
    while (acc >= TICK_UNITS_N && ticksThisFrame < 1) {
      acc -= TICK_UNITS_N;
      const gameplay = hitStopLeft <= 0;
      if (hitStopLeft > 0) hitStopLeft--;
      ticksThisFrame = 0;
      doTick(gameplay);
    }
    alpha = Number(acc) / TICK_UNITS;
    if (alpha >= 1) alpha = 1 - Number.EPSILON;
    if (alpha < 0 || !Number.isFinite(alpha)) alpha = 0;
    maybeDraw(false);
    paused = was;
    autoHidden = wasH;
    resumeGuard = saveGuard;
    updateStats();
    return loop;
  }

  function run(n) {
    ticksThisFrame = 0;
    for (let i = 0; i < n; i++) {
      acc += TICK_UNITS_N;
      if (acc >= TICK_UNITS_N) {
        acc -= TICK_UNITS_N;
        const gameplay = hitStopLeft <= 0;
        if (hitStopLeft > 0) hitStopLeft--;
        ticksThisFrame = 1;
        doTick(gameplay);
      }
    }
    alpha = Number(acc) / TICK_UNITS;
    if (alpha >= 1) alpha = 1 - Number.EPSILON;
    if (alpha < 0 || !Number.isFinite(alpha)) alpha = 0;
    updateStats();
    return loop;
  }

  function runTo(targetTick) {
    if (targetTick <= tick) return loop;
    return run(targetTick - tick);
  }

  function setScale(num, den) {
    pendingScale = composeRational(num, den == null ? 1 : den);
    return loop;
  }

  function hitStop(k) {
    // nested = max
    const n = k | 0;
    if (n > hitStopLeft) hitStopLeft = n;
    // F1: inside a tick, snapshot at the end so later phases (physics, …) are included.
    // Between ticks, snapshot immediately so a rewind into this freeze stays exact.
    if (insideTick && fault !== "hitstop-mid-snap") forceSnapAtEnd = true;
    else takeSnapshot(true);
    return loop;
  }

  function snap() { snapFlag = true; return loop; }

  function setDrawCap(v) { drawCap = v; stats.drawCap = v; return loop; }

  function pruneSnaps(maxTick, minTick) {
    const lo = minTick != null ? minTick : logStart;
    const hi = maxTick != null ? maxTick : Infinity;
    const byTick = new Map();
    for (const s of snaps) {
      if (s.rec.tick <= hi && s.rec.tick >= lo) byTick.set(s.rec.tick, s); // later record wins (newest on ties)
    }
    snaps.length = 0;
    snapBytes = 0;
    const ordered = Array.from(byTick.values()).sort((a, b) => a.rec.tick - b.rec.tick);
    for (const s of ordered) {
      snaps.push(s);
      snapBytes += s.bytes;
    }
  }

  function rewind(toTick) {
    if (!setState || snaps.length === 0) throw new Error("rewind requires getState/setState and snapshots");
    // F2: never invent input by rewinding past the live head.
    if (toTick > tick && fault !== "rewind-allow-forward" && fault !== "rewind-dup-log") {
      throw new Error("rewind cannot go past the current tick (" + toTick + " > " + tick + ")");
    }
    // R4: capture the real physical keys BEFORE any snapshot restore.
    let physicalHeld = liveHeld;
    let physicalPendingPress = pendingPress;
    let physicalPendingRelease = pendingRelease;
    const physicalPendingScale = pendingScale;

    // R6: newest snapshot on ties (later array entry overwrites).
    let best = null;
    for (const s of snaps) {
      const tt = s.rec.tick;
      if (tt <= toTick && (!best || tt > best.rec.tick || (tt === best.rec.tick && fault !== "rewind-keep-branch"))) {
        best = s;
      }
    }
    if (!best) throw new Error("no snapshot at or before tick " + toTick);
    const rec = best.rec;

    // Copy the rows needed to re-sim (snapshot, toTick], then drop the tail (R5 / R6).
    const needed = inputLog.filter(r => r.tick > rec.tick && r.tick <= toTick).sort((a, b) => a.tick - b.tick);
    const have = new Set(needed.map(r => r.tick));
    let complete = true;
    for (let t = rec.tick + 1; t <= toTick; t++) if (!have.has(t)) { complete = false; break; }
    if (!complete && fault !== "rewind-skip-missing-log" && fault !== "rewind-keep-stale-snaps" && fault !== "rewind-allow-forward") {
      throw new Error("rewind is missing input log rows between tick " + rec.tick + " and " + toTick);
    }
    if (fault !== "rewind-dup-log" && fault !== "rewind-keep-branch") {
      // R5: truncate to the snapshot tick; re-sim rewrites rows up to toTick.
      let w = 0;
      for (let i = 0; i < inputLog.length; i++) {
        if (inputLog[i].tick <= rec.tick) inputLog[w++] = inputLog[i];
      }
      inputLog.length = w;
    }

    if (fault !== "rewind-keep-branch") pruneSnaps(toTick);

    setState(copyState(rec.state));
    tick = rec.tick;
    let restored = 0n;
    try { restored = BigInt(rec.acc == null ? 0 : rec.acc); } catch (_) { restored = 0n; }
    if (restored < 0n || restored >= TICK_UNITS_N) restored = 0n; // N8: clamp mid-frame ticks
    acc = restored;
    hitStopLeft = rec.hitStopLeft || 0;
    scaleNum = rec.scaleNum;
    scaleDen = rec.scaleDen;
    scaleRem = rec.scaleRem != null ? BigInt(rec.scaleRem) : 0n;
    if (rec.rngState != null && typeof rng.setState === "function") rng.setState(rec.rngState);
    // Historical input at the snapshot, used only to drive the re-sim.
    liveHeld = rec.liveHeld != null ? rec.liveHeld : 0;
    heldBits = rec.heldBits != null ? rec.heldBits : liveHeld;
    pendingPress = rec.pendingPress || 0;
    pendingRelease = rec.pendingRelease || 0;
    pressedBits = rec.pressedBits || 0;
    releasedBits = rec.releasedBits || 0;
    if (rec.inputBuf) {
      inputBuf.length = 0;
      for (const e of rec.inputBuf) inputBuf.push({ mask: e.mask, tick: e.tick, kind: e.kind });
    }
    eventQ = rec.eventQ ? rec.eventQ.slice() : [];
    if (rec.timers) {
      timers = rec.timers.map(tm => ({ id: tm.id, at: tm.at, every: tm.every, fn: tm.fn, cancelled: !!tm.cancelled }));
    }
    if (rec.timerId != null) timerId = rec.timerId;
    currState = copyState(rec.state);
    prevState = copyState(rec.state);

    if (fault === "rewind-late-physical") {
      // 3cad045 bug: capture "physical" after the snapshot has already overwritten it.
      physicalHeld = liveHeld;
      physicalPendingPress = pendingPress;
      physicalPendingRelease = pendingRelease;
    }

    const goal = toTick;
    const dropHeld = fault === "rewind-drop-held";
    while (tick < goal) {
      const next = tick + 1;
      const recIn = needed.find(r => r.tick === next);
      if (recIn) {
        pendingPress = recIn.press || 0;
        pendingRelease = recIn.release || 0;
        if (!dropHeld) {
          liveHeld = recIn.mask;
          heldBits = recIn.mask;
        }
        if (recIn.scale) {
          scaleNum = recIn.scale.num;
          scaleDen = recIn.scale.den;
        }
      } else {
        pendingPress = 0;
        pendingRelease = 0;
      }
      acc += TICK_UNITS_N;
      acc -= TICK_UNITS_N;
      const gameplay = hitStopLeft <= 0;
      if (hitStopLeft > 0) hitStopLeft--;
      doTick(gameplay);
    }

    // R4: put the real keys back. input.held matches the physical mask immediately.
    // No synthetic press/release is generated for a held-mask mismatch between the
    // logged tick and the physical keys (a new branch must not inherit a fake press).
    // A feed that was already pending still fires once on the next tick.
    void heldBits;
    liveHeld = physicalHeld;
    heldBits = physicalHeld;
    pendingPress = physicalPendingPress;
    pendingRelease = physicalPendingRelease;
    pendingScale = physicalPendingScale;
    updateStats();
    return loop;
  }

  function replayFrom(log, startSeed) {
    if (startSeed != null) {
      seed = startSeed >>> 0;
      rng = mulberry32(seed);
    }
    tick = 0;
    acc = 0n;
    scaleRem = 0n;
    hitStopLeft = 0;
    droppedTicks = 0;
    liveHeld = 0;
    heldBits = 0;
    pendingPress = 0;
    pendingRelease = 0;
    for (const rec of log) {
      pendingPress = rec.press || 0;
      pendingRelease = rec.release || 0;
      if (fault !== "replay-drop-held") {
        liveHeld = rec.mask || 0; // R1: sampleInput reads liveHeld, not heldBits
        heldBits = rec.mask || 0;
      }
      if (rec.scale) { scaleNum = rec.scale.num; scaleDen = rec.scale.den; }
      acc += TICK_UNITS_N;
      acc -= TICK_UNITS_N;
      const gameplay = hitStopLeft <= 0;
      if (hitStopLeft > 0) hitStopLeft--;
      doTick(gameplay);
    }
    updateStats();
    return loop;
  }

  const loop = {
    on(phase, fn, meta) { return register(phase, fn, meta || {}); },
    listen: onNamed,
    emit,
    after, every, cancelTimer,
    start, stop, pause, resume, stepOnce, run, runTo, pump,
    setScale, hitStop, snap, setDrawCap,
    feed: feedInput,
    input: {
      feed: feedInput,
      consume: consumeBuffered,
      get pressed() { return pressedBits; },
      get held() { return heldBits; },
      get released() { return releasedBits; },
      get log() { return inputLog; },
      get logStart() { return logStart; },
      windowTicks
    },
    rng: () => rng(),
    getRng: () => rng,
    reseed(s) { seed = s >>> 0; rng = mulberry32(seed); return loop; },
    hash: () => lastHash,
    setHash(h) { lastHash = h; stats.hash = h; },
    rewind, replayFrom,
    getState: () => (getState ? getState() : { tick }),
    interpolated() { return interpState(prevState, currState, alpha); },
    stats,
    get tick() { return tick; },
    get alpha() { return alpha; },
    get acc() { return Number(acc); },
    get droppedTicks() { return droppedTicks; },
    get scale() { return { num: scaleNum, den: scaleDen }; },
    get hidden() { return autoHidden; },
    get isPaused() { return paused; },
    setHidden, // test hook
    _debug: {
      TICK_UNITS, hz, maxSteps,
      get resumeGuard() { return resumeGuard; },
      get snapBytes() { return snapBytes; },
      snaps: () => snaps,
      inputLog: () => inputLog,
      get logStart() { return logStart; },
      scaleLog: () => scaleLog
    },
    hz, maxSteps
  };

  // channel helper (per-subsystem scale)
  loop.channel = function (name) {
    if (!channels[name]) channels[name] = { scaleNum: 1, scaleDen: 1 };
    return {
      setScale(n, d) { channels[name].scaleNum = n; channels[name].scaleDen = d || 1; return loop; },
      get scale() { return channels[name]; }
    };
  };

  // Snapshot tick 0 so rewind(0) has a floor when getState is provided.
  if (getState && rewindEvery > 0) takeSnapshot();
  updateStats();
  return loop;
}



export {
  fnv1a32, serialize, hashState, hashHex, mulberry32,
  lerp, lerpN, copyState, slerp, nlerp, interpState
};
export default {
  createLoop, PHASES,
  hashState, mulberry32, lerp, slerp, nlerp, lerpN, copyState, interpState
};
