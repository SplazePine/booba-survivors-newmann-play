/**
 * Gameplay Presets v1.1 (Unified Hit Response for the Newmann Game Engine). PROPOSED, not DONE.
 * Three 1-line pattern primitives built on top of the engine's existing modules (no module is modified):
 *   hitJuice(engine, opts)                 coordinated hit-stop, directional shake, flash, particles, knockback, damage popup, impact SFX
 *   waveSpawner(schedule)                  deterministic, time-indexed spawn scheduler with off-screen ring positions
 *   magneticPickup(player, pickups, opts)  proximity pull + collect with callbacks
 * Pure ESM, zero dependencies, browser + Node. Every numeric input is checked: NaN / Infinity / -Infinity throw a RangeError
 * naming the preset, the field and the bad value, so bugs surface instead of hiding.
 */

export const NAME = "gameplay-presets";
export const VERSION = "1.1.0-proposed";
export const STATUS = "PROPOSED";

export const DEFAULTS = Object.freeze({
  hitJuice: Object.freeze({
    intensity: 1, hitstop: 0.06, shake: 0.5, flash: 0.12, flashColor: "#ffffff", particles: "sparks", bursts: 1,
    knockback: 0, knockDecay: 10, targetFlash: 0, sound: "hit", volume: 1,
  }),
  waveSpawner: Object.freeze({
    seed: 1, burst: 1, interval: 1, curve: "linear", margin: 48, ringWidth: 96, maxActive: Infinity,
  }),
  magneticPickup: Object.freeze({
    pullRadius: 96, collectRadius: 16, accel: 900, maxSpeed: 420, curve: "linear", dt: 1 / 60, removeCollected: false,
  }),
});

const TAU = Math.PI * 2;
const isObj = (v) => v !== null && typeof v === "object";
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const show = (v) => (typeof v === "number" ? String(v) : typeof v === "string" ? JSON.stringify(v) : v === undefined ? "undefined" : v === null ? "null" : typeof v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function rangeErr(who, field, v, why) {
  return new RangeError(who + ": " + field + " is " + show(v) + (why ? " (" + why + ")" : ""));
}
function num(who, field, v) {
  if (!fin(v)) throw rangeErr(who, field, v, "must be a finite number");
  return v;
}
function nonNeg(who, field, v) {
  num(who, field, v);
  if (v < 0) throw rangeErr(who, field, v, "must be >= 0");
  return v;
}
function optNum(who, field, v, dflt, check) {
  if (v === undefined) return dflt;
  return (check || num)(who, field, v);
}
function whole(who, field, v, min) {
  num(who, field, v);
  if (!Number.isInteger(v) || v < min) throw rangeErr(who, field, v, "must be a whole number >= " + min);
  return v;
}
function noOverflow(who, field, v) {
  if (!Number.isFinite(v)) throw rangeErr(who, field, v, "overflow");
  return v;
}

// ------------------------------------------------------------------------------------------------ hitJuice
function dirOf(who, o, x, y) {
  let dx = o.dx, dy = o.dy;
  if (dx === undefined && dy === undefined && isObj(o.dir)) { dx = o.dir.x; dy = o.dir.y; }
  if (dx === undefined && dy === undefined && isObj(o.from)) {
    dx = x - num(who, "from.x", o.from.x); dy = y - num(who, "from.y", o.from.y);
  }
  dx = optNum(who, "dx", dx, 0);
  dy = optNum(who, "dy", dy, 0);
  const len = noOverflow(who, "direction length", Math.hypot(dx, dy));
  return len > 0 ? { x: dx / len, y: dy / len, given: true } : { x: 0, y: 0, given: false };
}

/**
 * hitJuice(engine, opts) -> { hitstop, shake, flash, particles, sfx, knockback, popup, direction, impact, skipped }
 * engine: a createEngine() bundle ({ fx, impact, audio, events, ... }) or any duck-typed object; null gives a dry summary.
 * Missing optional subsystems are skipped and named in the returned "skipped" list.
 * opts:
 *   x, y             hit point (default 0, 0)
 *   dx, dy | dir {x,y} | from {x,y}   hit direction (attacker -> target); drives directional shake and knockback
 *   intensity        >= 0 multiplier for hitstop, shake, flash duration, bursts, knockback (default 1)
 *   hitstop          seconds at intensity 1 (default 0.06); 0 turns it off. Stored on engine.hitstop = { remaining, total, hits }
 *   shake            trauma 0..1 added through engine.fx.shake at intensity 1 (default 0.5); direction kept on engine.shakeDir
 *   flash            seconds of full-screen flash through engine.fx.flash (default 0.12); false or 0 turns it off; flashColor "#ffffff"
 *   particles        effects-system preset for engine.fx.burst (default "sparks"), false to skip; bursts at intensity 1 (default 1)
 *   knockback        px/s at intensity 1 on opts.target (default 0): added to target.vx/vy when present, else target.x/y move by speed/60
 *   impact: true     also call engine.impact.hit(opts.attacker, opts.target) (weight-impact); its record is returned as "impact"
 *   sound            engine.audio.play name (default "hit"), false to skip; volume (default 1); pitch validated and passed as o.pitch
 *   popup            text or number, pushed to opts.popups (array) as { x, y, text, t: 0 } for sprite-system drawPopups
 *   time             optional game time stamped on engine.hitstop.at
 */

// Per-impact WeakMap holding a reusable synthetic striker for unified hitJuice -> weight-impact impulses
const _impactStrikers = new WeakMap();

function _fireWeightImpact(E, opts, x, y, dir, knockSpeed, intensity) {
  const imp = E.impact;
  if (!imp || typeof imp.hit !== "function") return { rec: null, skip: "impact:missing" };
  const T = opts.target;
  if (T === undefined || T === null) return { rec: null, skip: "impact:no-target" };

  // 1. Direct passthrough if attacker is explicitly provided (preserves 100% v1 compatibility, including mock impacts)
  let first = null;
  if (opts.attacker !== undefined) {
    first = imp.hit(opts.attacker, T, opts.impactInfo);
    if (first && first.applied === true) return { rec: first, skip: null };
    // If impact doesn't support add() (e.g. simple mock), return first directly
    if (typeof imp.add !== "function" || !isObj(T)) return { rec: first, skip: null };
  }

  // 2. Unified fallback / automatic impulse striker when attacker is omitted, unregistered, or stationary
  if (!isObj(T) || typeof imp.add !== "function") {
    return { rec: first, skip: "impact:needs attacker and target" };
  }

  // Auto-register target on weight-impact if not registered yet (unless autoRegister === false)
  const hasState = typeof imp.state === "function";
  if (opts.autoRegister !== false && (!hasState || !imp.state(T))) {
    const tMass = fin(opts.targetMass) && opts.targetMass > 0 ? opts.targetMass : 1;
    try {
      imp.add(T, { mass: tMass, dynamic: true, name: typeof T.name === "string" && T.name ? T.name : "target" });
    } catch (_) {
      // ignore if target lacks pose; imp.hit will report bad-pose cleanly
    }
  }

  // Determine hit normal (attacker -> target). Default to (+1, 0) if no direction was supplied.
  const nx = dir.given ? dir.x : 1;
  const ny = dir.given ? dir.y : 0;
  const tx = fin(T.x) ? T.x : x;
  const ty = fin(T.y) ? T.y : y;
  const speed = fin(opts.impactSpeed) && opts.impactSpeed > 0
    ? opts.impactSpeed
    : Math.max(knockSpeed, 280 * Math.max(intensity, 0.5));
  const sMass = fin(opts.impactMass) && opts.impactMass > 0 ? opts.impactMass : 1.5;

  let striker = _impactStrikers.get(imp);
  if (!striker) {
    striker = { x: tx - nx * 8, y: ty - ny * 8, w: 8, h: 8 };
    _impactStrikers.set(imp, striker);
  } else {
    striker.x = tx - nx * 8;
    striker.y = ty - ny * 8;
  }

  // Re-add or update striker with declared velocity along the hit normal
  imp.add(striker, { mass: sMass, dynamic: false, name: "hitJuice-impulse", vx: nx * speed, vy: ny * speed });
  if (typeof imp.setVelocity === "function") imp.setVelocity(striker, nx * speed, ny * speed);
  const rec = imp.hit(striker, T, opts.impactInfo);
  return { rec, skip: null };
}

export function hitJuice(engine, opts = {}) {
  const who = "hitJuice";
  if (engine !== null && engine !== undefined && !isObj(engine)) throw new TypeError(who + ": engine must be an object (or null for a dry summary)");
  if (!isObj(opts)) throw new TypeError(who + ": opts must be an object");
  const E = engine || {};
  const D = DEFAULTS.hitJuice;
  const x = optNum(who, "x", opts.x, 0);
  const y = optNum(who, "y", opts.y, 0);
  const intensity = optNum(who, "intensity", opts.intensity, D.intensity, nonNeg);
  const hitstopS = optNum(who, "hitstop", opts.hitstop, D.hitstop, nonNeg);
  const shakeAmt = optNum(who, "shake", opts.shake, D.shake, nonNeg);
  const flashS = opts.flash === false ? 0 : optNum(who, "flash", opts.flash, D.flash, nonNeg);
  if (opts.flashColor !== undefined && (typeof opts.flashColor !== "string" || opts.flashColor === "")) throw new TypeError(who + ": flashColor must be a non-empty string");
  const burstsN = optNum(who, "bursts", opts.bursts, D.bursts, nonNeg);
  const knock = optNum(who, "knockback", opts.knockback, D.knockback, nonNeg);
  const knockDecay = optNum(who, "knockDecay", opts.knockDecay, D.knockDecay, nonNeg);
  const targetFlashS = optNum(who, "targetFlash", opts.targetFlash, D.targetFlash, nonNeg);
  const volume = optNum(who, "volume", opts.volume, D.volume, nonNeg);
  const pitch = optNum(who, "pitch", opts.pitch, 1);
  if (opts.time !== undefined) num(who, "time", opts.time);
  if (opts.particles !== undefined && opts.particles !== false && typeof opts.particles !== "string") throw new TypeError(who + ": particles must be a preset name or false");
  if (opts.sound !== undefined && opts.sound !== false && typeof opts.sound !== "string") throw new TypeError(who + ": sound must be a sound name or false");
  if (opts.popups !== undefined && !Array.isArray(opts.popups)) throw new TypeError(who + ": popups must be an array");
  if (opts.target !== undefined && opts.target !== null && !isObj(opts.target) && opts.impact !== true) throw new TypeError(who + ": target must be an object");
  const dir = dirOf(who, opts, x, y);
  const skipped = [];

  // hit-stop: longest wins, never summed (same rule as weight-impact)
  const stopS = noOverflow(who, "hitstop * intensity", hitstopS * intensity);
  let hitstop = { seconds: stopS, applied: false };
  if (stopS > 0) {
    if (!engine) skipped.push("hitstop:no-engine");
    else {
      if (E.hitstop === undefined) E.hitstop = { remaining: 0, total: 0, hits: 0 };
      const H = E.hitstop;
      if (!isObj(H)) throw new TypeError(who + ": engine.hitstop must be an object { remaining, total, hits }");
      const rem = H.remaining === undefined ? 0 : num(who, "engine.hitstop.remaining", H.remaining);
      H.remaining = Math.max(rem, stopS);
      H.total = H.remaining;
      H.hits = (Number.isInteger(H.hits) ? H.hits : 0) + 1;
      if (opts.time !== undefined) H.at = opts.time;
      hitstop = { seconds: stopS, applied: true, remaining: H.remaining };
    }
  }

  // unified weight-impact hit:
  // Fires automatically when opts.impact === true, OR when opts.impact !== false and engine.impact is present with an object target
  // (so omitting opts.attacker never leaves weight-impact wired as dead code).
  let impact = null;
  const knockSpeedPre = noOverflow(who, "knockback * intensity", knock * intensity);
  const wantImpact = opts.impact === true || (opts.impact !== false && !!E.impact && typeof E.impact.hit === "function" && isObj(opts.target));
  if (wantImpact) {
    const res = _fireWeightImpact(E, opts, x, y, dir, knockSpeedPre, intensity);
    impact = res.rec;
    if (res.skip) skipped.push(res.skip);
  }

  // directional shake
  const trauma = clamp(shakeAmt * intensity, 0, 1);
  const shake = { trauma, dx: dir.x, dy: dir.y, applied: false };
  if (trauma > 0) {
    if (E.fx && typeof E.fx.shake === "function") {
      const t = E.fx.shake(trauma);
      shake.applied = true;
      if (fin(t)) shake.total = t;
    } else skipped.push("shake:no-fx");
    if (engine) E.shakeDir = { x: dir.x, y: dir.y, trauma };
  }

  // flash
  const flash = { seconds: noOverflow(who, "flash * intensity", flashS * intensity), color: opts.flashColor || D.flashColor, applied: false };
  if (flash.seconds > 0) {
    if (E.fx && typeof E.fx.flash === "function") flash.applied = E.fx.flash(flash.color, flash.seconds) !== false;
    else skipped.push("flash:no-fx");
  }

  // particles
  const preset = opts.particles === false ? null : (opts.particles || D.particles);
  const particles = { preset, bursts: 0, spawned: 0 };
  if (preset) {
    const n = Math.round(burstsN * intensity);
    if (n > 0) {
      if (E.fx && typeof E.fx.burst === "function") {
        for (let i = 0; i < n; i++) { const got = E.fx.burst(preset, { x, y }); particles.bursts++; if (fin(got)) particles.spawned += got; }
      } else skipped.push("particles:no-fx");
    }
  }

  // knockback
  const knockback = { speed: noOverflow(who, "knockback * intensity", knock * intensity), dx: 0, dy: 0, applied: false, mode: null };
  if (knockback.speed > 0) {
    const T = opts.target;
    if (!T) skipped.push("knockback:no-target");
    else if (!dir.given) skipped.push("knockback:no-direction");
    else {
      knockback.dx = dir.x * knockback.speed; knockback.dy = dir.y * knockback.speed;
      if (T.vx !== undefined || T.vy !== undefined) {
        const vx = T.vx === undefined ? 0 : num(who, "target.vx", T.vx);
        const vy = T.vy === undefined ? 0 : num(who, "target.vy", T.vy);
        T.vx = noOverflow(who, "target.vx after knockback", vx + knockback.dx);
        T.vy = noOverflow(who, "target.vy after knockback", vy + knockback.dy);
        knockback.mode = "velocity";
      } else {
        const tx = num(who, "target.x", T.x), ty = num(who, "target.y", T.y);
        T.x = noOverflow(who, "target.x after knockback", tx + knockback.dx / 60);
        T.y = noOverflow(who, "target.y after knockback", ty + knockback.dy / 60);
        knockback.mode = "position";
      }
      if (knockDecay > 0) T._knockDecay = knockDecay;
      knockback.applied = true;
    }
  }

  // per-target flash (works symmetrically for enemies and hero)
  const targetFlash = { seconds: targetFlashS, applied: false };
  if (targetFlashS > 0 && isObj(opts.target)) {
    const cur = fin(opts.target.hitFlash) ? opts.target.hitFlash : 0;
    opts.target.hitFlash = Math.max(cur, targetFlashS);
    targetFlash.applied = true;
  }

  // damage popup
  let popup = null;
  if (opts.popup !== undefined && opts.popup !== false && opts.popup !== null) {
    if (typeof opts.popup === "number") num(who, "popup", opts.popup);
    if (Array.isArray(opts.popups)) { popup = { x, y, text: String(opts.popup), t: 0 }; opts.popups.push(popup); }
    else skipped.push("popup:no-popups-array");
  }

  // impact SFX
  const snd = opts.sound === false ? null : (opts.sound || D.sound);
  const sfx = { sound: snd, played: false };
  if (snd) {
    if (E.audio && typeof E.audio.play === "function") {
      const h = E.audio.play(snd, { vol: volume, pitch });
      sfx.played = h !== null && h !== undefined;
      sfx.handle = h === undefined ? null : h;
    } else skipped.push("sfx:no-audio");
  }

  if (E.events && typeof E.events.emit === "function") {
    try { E.events.emit("hitJuice", { x, y, intensity, hitstop: stopS }); } catch (e) { skipped.push("events:threw"); }
  }
  return { hitstop, shake, flash, targetFlash, particles, sfx, knockback, popup, direction: { x: dir.x, y: dir.y }, impact, skipped };
}

/**
 * stepHitJuice(engine, dt) -> seconds of hit-stop left after this frame.
 * Call once per frame; while it returns > 0 the game skips its logic step (keep drawing). Throws RangeError on bad dt.
 */
export function stepHitJuice(engine, dt, opts) {
  const who = "stepHitJuice";
  nonNeg(who, "dt", dt);
  if (!isObj(engine)) throw new TypeError(who + ": engine must be an object");
  if (opts !== undefined && opts !== null) {
    const targets = Array.isArray(opts) ? opts : (isObj(opts) && Array.isArray(opts.targets) ? opts.targets : null);
    const defaultDecay = isObj(opts) && fin(opts.knockDecay) && opts.knockDecay >= 0 ? opts.knockDecay : DEFAULTS.hitJuice.knockDecay;
    const doDecay = !isObj(opts) || opts.decayKnockback !== false;
    if (targets && dt > 0) {
      for (let i = 0; i < targets.length; i++) {
        const e = targets[i];
        if (!isObj(e)) continue;
        if (fin(e.hitFlash) && e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
        if (doDecay && (fin(e.vx) || fin(e.vy))) {
          const rate = fin(e._knockDecay) && e._knockDecay >= 0 ? e._knockDecay : defaultDecay;
          if (rate > 0) {
            const factor = Math.exp(-rate * dt);
            if (fin(e.vx)) { e.vx *= factor; if (Math.abs(e.vx) < 0.5) e.vx = 0; }
            if (fin(e.vy)) { e.vy *= factor; if (Math.abs(e.vy) < 0.5) e.vy = 0; }
          }
        }
      }
    }
    if (isObj(opts) && opts.stepImpact === true && engine.impact && typeof engine.impact.update === "function") {
      engine.impact.update(dt);
    }
  }
  const H = engine.hitstop;
  if (!isObj(H)) return 0;
  const rem = H.remaining === undefined ? 0 : num(who, "engine.hitstop.remaining", H.remaining);
  H.remaining = Math.max(0, rem - dt);
  return H.remaining;
}

/**
 * hitTarget(engine, target, opts?) -> hitJuice summary.
 * Symmetric 1-line hit response for BOTH enemies and the hero (replaces hand-rolled hurtHero / kx / ky / Math.exp):
 * sets targetFlash, applies directional knockback + decay, drives weight-impact squash/hitstop, and triggers fx/audio.
 */
export function hitTarget(engine, target, opts = {}) {
  if (!isObj(target)) throw new TypeError("hitTarget: target must be an object");
  if (!isObj(opts)) throw new TypeError("hitTarget: opts must be an object");
  const merged = Object.assign({
    x: fin(target.x) ? target.x : 0,
    y: fin(target.y) ? target.y : 0,
    impact: true,
    targetFlash: 0.14,
    knockback: 220,
    knockDecay: DEFAULTS.hitJuice.knockDecay,
  }, opts, { target });
  return hitJuice(engine, merged);
}

// ------------------------------------------------------------------------------------------------ waveSpawner
export function mulberry32(seed) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.state = () => a >>> 0;
  f.setState = (s) => { a = s | 0; };
  return f;
}

const CURVES = { linear: (p) => p, ease: (p) => p * p * (3 - 2 * p), easeIn: (p) => p * p, easeOut: (p) => 1 - (1 - p) * (1 - p) };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function readWeights(who, w) {
  const out = [];
  if (Array.isArray(w)) {
    w.forEach((e, i) => {
      if (typeof e === "string") out.push({ type: e, weight: 1 });
      else if (isObj(e) && typeof e.type === "string") out.push({ type: e.type, weight: optNum(who, "weights[" + i + "].weight", e.weight, 1, nonNeg) });
      else throw new TypeError(who + ": weights[" + i + "] must be a type name or { type, weight }");
    });
  } else if (isObj(w)) {
    for (const k of Object.keys(w)) out.push({ type: k, weight: nonNeg(who, "weights." + k, w[k]) });
  } else throw new TypeError(who + ": weights must be an object { type: weight } or an array");
  if (out.length === 0) throw new TypeError(who + ": weights is empty");
  const total = out.reduce((s, e) => s + e.weight, 0);
  if (!(total > 0)) throw rangeErr(who, "weights total", total, "at least one weight must be > 0");
  noOverflow(who, "weights total", total);
  return { list: out, total };
}

function readRect(who, field, r) {
  if (r === undefined || r === null) return null;
  if (!isObj(r)) throw new TypeError(who + ": " + field + " must be { x, y, w, h }");
  const x = optNum(who, field + ".x", r.x, 0), y = optNum(who, field + ".y", r.y, 0);
  const w = num(who, field + ".w", r.w === undefined ? r.width : r.w);
  const h = num(who, field + ".h", r.h === undefined ? r.height : r.h);
  if (!(w > 0) || !(h > 0)) throw rangeErr(who, field + " size", w + "x" + h, "w and h must be > 0");
  return { x, y, w, h };
}

function readWave(who, raw, i, base) {
  if (!isObj(raw)) throw new TypeError(who + ": waves[" + i + "] must be an object");
  const f = "waves[" + i + "].";
  let start, end, point = false;
  if (raw.at !== undefined) { start = nonNeg(who, f + "at", raw.at); end = start; point = true; }
  else {
    start = nonNeg(who, f + "start", raw.start === undefined ? 0 : raw.start);
    if (raw.end !== undefined) end = nonNeg(who, f + "end", raw.end);
    else if (raw.duration !== undefined) end = start + nonNeg(who, f + "duration", raw.duration);
    else end = Infinity;
  }
  if (end < start) throw rangeErr(who, f + "end", end, "must be >= start " + start);
  if (raw.type !== undefined && typeof raw.type !== "string") throw new TypeError(who + ": " + f + "type must be a string");
  const pool = raw.weights !== undefined ? raw.weights : raw.enemies !== undefined ? raw.enemies : raw.types !== undefined ? raw.types : (raw.type !== undefined ? [raw.type] : null);
  if (pool === null) throw new TypeError(who + ": " + f.slice(0, -1) + " needs weights, enemies, types or type");
  const weights = readWeights(who, pool);

  let i0, i1;
  if (raw.rate !== undefined || raw.rateStart !== undefined || raw.rateEnd !== undefined) {
    const rs = raw.rateStart === undefined ? raw.rate : raw.rateStart;
    const re = raw.rateEnd === undefined ? rs : raw.rateEnd;
    nonNeg(who, f + "rateStart", rs); nonNeg(who, f + "rateEnd", re);
    if (!(rs > 0) || !(re > 0)) throw rangeErr(who, f + "rate", rs + ".." + re, "rates are bursts per second and must be > 0");
    i0 = 1 / rs; i1 = 1 / re;
  } else {
    const iv = raw.interval === undefined ? base.interval : raw.interval;
    i0 = raw.intervalStart === undefined ? iv : raw.intervalStart;
    i1 = raw.intervalEnd === undefined ? i0 : raw.intervalEnd;
    nonNeg(who, f + "intervalStart", i0); nonNeg(who, f + "intervalEnd", i1);
    if (!(i0 > 0) || !(i1 > 0)) throw rangeErr(who, f + "interval", i0 + ".." + i1, "intervals are seconds and must be > 0");
  }
  if (raw.burstInterval !== undefined) { nonNeg(who, f + "burstInterval", raw.burstInterval); if (!(raw.burstInterval > 0)) throw rangeErr(who, f + "burstInterval", raw.burstInterval, "must be > 0"); }
  const curve = raw.curve === undefined ? base.curve : raw.curve;
  if (!has(CURVES, curve)) throw new TypeError(who + ": " + f + "curve must be one of " + Object.keys(CURVES).join(", "));
  const burst = whole(who, f + "burst", raw.burst === undefined ? base.burst : raw.burst, 1);
  const maxActive = raw.maxActive === undefined ? base.maxActive : raw.maxActive;
  if (maxActive !== Infinity) whole(who, f + "maxActive", maxActive, 0);
  const ringMin = raw.ringMin === undefined ? base.ringMin : nonNeg(who, f + "ringMin", raw.ringMin);
  const ringMax = raw.ringMax === undefined ? base.ringMax : nonNeg(who, f + "ringMax", raw.ringMax);
  if (ringMin !== null && ringMax !== null && ringMax < ringMin) throw rangeErr(who, f + "ringMax", ringMax, "must be >= ringMin " + ringMin);
  const margin = raw.margin === undefined ? base.margin : nonNeg(who, f + "margin", raw.margin);
  return { index: i, start, end, point, i0, i1, curve, burst, burstInterval: raw.burstInterval, weights, maxActive, ringMin, ringMax, margin };
}

/**
 * waveSpawner(schedule) -> { step, peek, getState, reset }
 * schedule: array of waves, or { waves, seed, bounds, viewport, margin, ringMin, ringMax, maxActive, interval, curve, burst }
 * wave: { start, end | duration } or { at } (one burst at that time). A wave without end/duration runs forever.
 *   interval | intervalStart + intervalEnd | rate | rateStart + rateEnd (bursts per second); curve linear|ease|easeIn|easeOut
 *   burstInterval (fixed seconds between bursts, overrides the ramp); burst (enemies per burst)
 *   weights { slime: 3, brute: 1 } | enemies | types [..] | type "slime"; maxActive; ringMin, ringMax, margin
 * Ring: radius from ringMin (default half the viewport diagonal + margin) to ringMax (default ringMin + 96), around
 *   ctx.center | ctx.player | ctx.camera, clamped into bounds when given. Angles in radians.
 * step(dt, ctx) -> [{ type, x, y, angle, time, wave, index }]; ctx.active (live enemy count) feeds maxActive.
 * peek(time) -> spawns that would be emitted in (now, time], no state change, ignores maxActive, centre 0,0.
 * getState() -> { time, seed, spawned, pending, waves: [{ index, next, emitted, done }] }; pending = bursts held back by maxActive.
 * reset(seed?)
 */
export function waveSpawner(schedule) {
  const who = "waveSpawner";
  let cfg = {}, list;
  if (Array.isArray(schedule)) list = schedule;
  else if (isObj(schedule)) { cfg = schedule; list = schedule.waves !== undefined ? schedule.waves : schedule.schedule; }
  if (!Array.isArray(list)) throw new TypeError(who + ": schedule must be an array of waves or { waves: [...] }");
  if (list.length === 0) throw new TypeError(who + ": schedule has no waves");
  const seed0 = cfg.seed === undefined ? DEFAULTS.waveSpawner.seed : cfg.seed;
  num(who, "seed", seed0);
  const base = {
    interval: cfg.interval === undefined ? DEFAULTS.waveSpawner.interval : cfg.interval,
    curve: cfg.curve === undefined ? DEFAULTS.waveSpawner.curve : cfg.curve,
    burst: cfg.burst === undefined ? DEFAULTS.waveSpawner.burst : cfg.burst,
    maxActive: cfg.maxActive === undefined ? DEFAULTS.waveSpawner.maxActive : cfg.maxActive,
    margin: cfg.margin === undefined ? DEFAULTS.waveSpawner.margin : nonNeg(who, "margin", cfg.margin),
    ringMin: cfg.ringMin === undefined ? null : nonNeg(who, "ringMin", cfg.ringMin),
    ringMax: cfg.ringMax === undefined ? null : nonNeg(who, "ringMax", cfg.ringMax),
  };
  if (!has(CURVES, base.curve)) throw new TypeError(who + ": curve must be one of " + Object.keys(CURVES).join(", "));
  nonNeg(who, "interval", base.interval);
  if (!(base.interval > 0)) throw rangeErr(who, "interval", base.interval, "must be > 0");
  whole(who, "burst", base.burst, 1);
  if (base.maxActive !== Infinity) whole(who, "maxActive", base.maxActive, 0);
  if (base.ringMin !== null && base.ringMax !== null && base.ringMax < base.ringMin) throw rangeErr(who, "ringMax", base.ringMax, "must be >= ringMin");
  const cfgBounds = readRect(who, "bounds", cfg.bounds);
  const cfgView = readRect(who, "viewport", cfg.viewport);
  const waves = list.map((w, i) => readWave(who, w, i, base));

  let seed = seed0 | 0, rng, time, spawned, index, st;
  function reset(s) {
    if (s !== undefined) { num(who, "seed", s); seed = s | 0; }
    rng = mulberry32(seed); time = 0; spawned = 0; index = 0;
    st = waves.map((w) => ({ next: w.start, emitted: 0, done: false }));
  }
  reset();

  function centerOf(ctx) {
    const c = ctx.center !== undefined ? ctx.center : ctx.player !== undefined ? ctx.player : ctx.camera !== undefined ? ctx.camera : null;
    if (c === null) return { x: 0, y: 0 };
    if (!isObj(c)) throw new TypeError(who + ": ctx center/player/camera must be an object with x, y");
    return { x: num(who, "ctx center.x", c.x), y: num(who, "ctx center.y", c.y) };
  }

  function place(w, ctx, center, r) {
    const view = ctx.viewport !== undefined ? readRect(who, "ctx.viewport", ctx.viewport) : cfgView;
    const bounds = ctx.bounds !== undefined ? readRect(who, "ctx.bounds", ctx.bounds) : cfgBounds;
    const margin = ctx.margin === undefined ? w.margin : nonNeg(who, "ctx.margin", ctx.margin);
    let rMin = w.ringMin, rMax = w.ringMax;
    if (rMin === null) rMin = (view ? Math.hypot(view.w, view.h) / 2 : 0) + margin;
    if (rMax === null) rMax = w.ringMin !== null && base.ringMax !== null ? Math.max(rMin, base.ringMax) : rMin + DEFAULTS.waveSpawner.ringWidth;
    const angle = r() * TAU;
    const rad = rMin + (rMax - rMin) * r();
    let x = center.x + Math.cos(angle) * rad, y = center.y + Math.sin(angle) * rad;
    if (bounds) { x = clamp(x, bounds.x, bounds.x + bounds.w); y = clamp(y, bounds.y, bounds.y + bounds.h); }
    return { x: noOverflow(who, "spawn x", x), y: noOverflow(who, "spawn y", y), angle };
  }

  function pickType(w, r) {
    let v = r() * w.weights.total;
    for (const e of w.weights.list) { if (v < e.weight) return e.type; v -= e.weight; }
    for (let k = w.weights.list.length - 1; k >= 0; k--) if (w.weights.list[k].weight > 0) return w.weights.list[k].type;
    return w.weights.list[0].type;
  }

  function intervalAt(w, t) {
    if (w.burstInterval !== undefined) return w.burstInterval;
    if (!(w.end > w.start) || !Number.isFinite(w.end)) return w.i0;
    const p = clamp((t - w.start) / (w.end - w.start), 0, 1);
    return w.i0 + (w.i1 - w.i0) * CURVES[w.curve](p);
  }

  function run(tEnd, S, emit) {
    // Chronological across waves: always fire the earliest due burst (ties: lower wave index), so output order is by time.
    let guard = 0;
    for (;;) {
      let wi = -1;
      for (let k = 0; k < waves.length; k++) {
        const w = waves[k], s = S.st[k];
        if (s.done || s.held) continue;
        if (s.next <= tEnd + 1e-9 && s.next <= w.end + 1e-9 && (wi < 0 || s.next < S.st[wi].next - 1e-12)) wi = k;
      }
      if (wi < 0) break;
      if (++guard > 1000000) throw new RangeError(who + ": too many bursts in one step (interval too small?)");
      const w = waves[wi], s = S.st[wi];
      if (!emit(w, s.next)) { s.held = true; continue; }   // held back by maxActive: stays pending
      s.emitted++;
      if (w.point) { s.done = true; continue; }
      const iv = intervalAt(w, s.next);
      if (!(iv > 0) || !Number.isFinite(iv)) throw rangeErr(who, "waves[" + wi + "] interval", iv, "must be finite and > 0");
      s.next += iv;
      if (Number.isFinite(w.end) && s.next > w.end + 1e-9) s.done = true;
    }
    for (let k = 0; k < waves.length; k++) {
      const w = waves[k], s = S.st[k];
      s.held = false;
      if (!s.done && Number.isFinite(w.end) && tEnd >= w.end - 1e-9 && s.next > w.end + 1e-9) s.done = true;
    }
  }

  function emitInto(out, S, r, ctx, center, activeRef) {
    return (w, t) => {
      if (activeRef && w.maxActive !== Infinity && activeRef.n + w.burst > w.maxActive) return false;
      for (let b = 0; b < w.burst; b++) {
        const type = pickType(w, r);
        const p = place(w, ctx, center, r);
        out.push({ type, x: p.x, y: p.y, angle: p.angle, time: t, wave: w.index, index: S.index++ });
        S.spawned++;
        if (activeRef) activeRef.n++;
      }
      return true;
    };
  }

  function step(dt, ctx = {}) {
    nonNeg(who, "dt", dt);
    if (!isObj(ctx)) throw new TypeError(who + ": ctx must be an object");
    const center = centerOf(ctx);
    let activeRef = null;
    if (ctx.active !== undefined) activeRef = { n: whole(who, "ctx.active", ctx.active, 0) };
    else if (waves.some((w) => w.maxActive !== Infinity)) activeRef = { n: 0 };
    time = noOverflow(who, "time", time + dt);
    const out = [];
    const S = { index, spawned, st };
    run(time, S, emitInto(out, S, rng, ctx, center, activeRef));
    index = S.index; spawned = S.spawned;
    return out;
  }

  function peek(t) {
    nonNeg(who, "time", t);
    if (t <= time) return [];
    const c = { st: st.map((s) => ({ ...s })), index, spawned };
    const r = mulberry32(0); r.setState(rng.state());
    const out = [];
    run(t, c, emitInto(out, c, r, {}, { x: 0, y: 0 }, null));
    return out;
  }

  function getState() {
    let pending = 0;
    st.forEach((s, i) => { if (!s.done && s.next <= time + 1e-9) pending += waves[i].burst; });
    return { time, seed, spawned, pending, waves: st.map((s, i) => ({ index: i, next: s.next, emitted: s.emitted, done: s.done })) };
  }

  return { step, peek, getState, reset, NAME, VERSION, STATUS };
}

// ------------------------------------------------------------------------------------------------ magneticPickup
function curveFactor(curve, c) {
  if (curve === "quadratic") return c * c;
  if (curve === "smooth") return c * c * (3 - 2 * c);
  return c;
}

/**
 * magneticPickup(player, pickups, opts) -> { pulled, collected, remaining }
 * player { x, y }; pickups array of { x, y, vx?, vy?, collected? }.
 * opts: pullRadius 96, collectRadius 16 (<= pullRadius), accel 900 px/s^2, maxSpeed 420 px/s,
 *   curve "linear" | "quadratic" | "smooth" (pull strength grows as the pickup gets closer), dt 1/60 s,
 *   removeCollected false (mark p.collected = true) | true (splice collected pickups out of the array),
 *   hitCheck + spriteOf: optional hit-check instance; when the player and a pickup carry hit-check sprites
 *     (opts.spriteOf(obj), or obj.hitSprite / obj.sprite), hitCheck.overlaps() also counts as collected,
 *   onCollect(pickup, index), onPull(pickup, index, { distance, speed, closeness }).
 * Inside pullRadius a pickup gains speed toward the player and moves at most the remaining distance, so it never overshoots
 * or oscillates; distance 0 is safe. All inputs are validated before any pickup is changed.
 */
export function magneticPickup(player, pickups, opts = {}) {
  const who = "magneticPickup";
  if (!isObj(player)) throw new TypeError(who + ": player must be an object with x, y");
  if (!Array.isArray(pickups)) throw new TypeError(who + ": pickups must be an array");
  if (!isObj(opts)) throw new TypeError(who + ": opts must be an object");
  const D = DEFAULTS.magneticPickup;
  const px = num(who, "player.x", player.x), py = num(who, "player.y", player.y);
  const pullRadius = optNum(who, "pullRadius", opts.pullRadius, D.pullRadius, nonNeg);
  const collectRadius = optNum(who, "collectRadius", opts.collectRadius, D.collectRadius, nonNeg);
  const accel = optNum(who, "accel", opts.accel, D.accel, nonNeg);
  const maxSpeed = optNum(who, "maxSpeed", opts.maxSpeed, D.maxSpeed, nonNeg);
  const dt = optNum(who, "dt", opts.dt, D.dt, nonNeg);
  const curve = opts.curve === undefined ? D.curve : opts.curve;
  if (!["linear", "quadratic", "smooth"].includes(curve)) throw new TypeError(who + ": curve must be linear, quadratic or smooth");
  if (collectRadius > pullRadius) throw rangeErr(who, "collectRadius", collectRadius, "must be <= pullRadius " + pullRadius);
  const removeCollected = opts.removeCollected === undefined ? D.removeCollected : opts.removeCollected;
  if (typeof removeCollected !== "boolean") throw new TypeError(who + ": removeCollected must be true or false");
  for (const cb of ["onCollect", "onPull", "spriteOf"]) if (opts[cb] !== undefined && typeof opts[cb] !== "function") throw new TypeError(who + ": " + cb + " must be a function");
  const hc = opts.hitCheck;
  if (hc !== undefined && hc !== null && !(isObj(hc) && typeof hc.overlaps === "function")) throw new TypeError(who + ": hitCheck must be a hit-check instance with overlaps(a, b)");
  const spriteOf = opts.spriteOf || ((o) => (o && (o.hitSprite || o.sprite)) || null);
  const playerSprite = hc ? spriteOf(player) : null;

  const items = pickups.map((p, i) => {
    if (!isObj(p)) throw new TypeError(who + ": pickups[" + i + "] must be an object with x, y");
    const x = num(who, "pickups[" + i + "].x", p.x), y = num(who, "pickups[" + i + "].y", p.y);
    if (p.vx !== undefined) num(who, "pickups[" + i + "].vx", p.vx);
    if (p.vy !== undefined) num(who, "pickups[" + i + "].vy", p.vy);
    if (p.pullSpeed !== undefined) num(who, "pickups[" + i + "].pullSpeed", p.pullSpeed);
    return { p, i, x, y };
  });

  const pulled = [], collected = [];
  const touch = (p) => !!(hc && playerSprite && spriteOf(p) && hc.overlaps(playerSprite, spriteOf(p)));
  const collect = (it) => {
    it.p.collected = true;
    if (it.p.vx !== undefined) it.p.vx = 0;
    if (it.p.vy !== undefined) it.p.vy = 0;
    collected.push(it.p);
    if (opts.onCollect) opts.onCollect(it.p, it.i);
  };
  for (const it of items) {
    const p = it.p;
    if (p.collected === true) continue;
    const dx = px - it.x, dy = py - it.y;
    const dist = noOverflow(who, "pickups[" + it.i + "] distance", Math.hypot(dx, dy));
    if (dist <= collectRadius || touch(p)) { collect(it); continue; }
    if (dist > pullRadius) { if (p.pulled) p.pulled = false; continue; }
    const closeness = pullRadius > collectRadius ? clamp((pullRadius - dist) / (pullRadius - collectRadius), 0, 1) : 1;
    const prev = fin(p.pullSpeed) ? Math.max(0, p.pullSpeed) : 0;
    const speed = Math.min(maxSpeed, prev + accel * curveFactor(curve, Math.max(closeness, 0.05)) * dt);
    const stepLen = Math.min(speed * dt, dist);
    const nx = dx / dist, ny = dy / dist;
    p.x = noOverflow(who, "pickups[" + it.i + "].x after pull", it.x + nx * stepLen);
    p.y = noOverflow(who, "pickups[" + it.i + "].y after pull", it.y + ny * stepLen);
    if (p.vx !== undefined || p.vy !== undefined) { if (p.vx === undefined) p.vx = 0; if (p.vy === undefined) p.vy = 0; p.vx = nx * speed; p.vy = ny * speed; }
    p.pullSpeed = speed;
    p.pulled = true;
    pulled.push(p);
    if (opts.onPull) opts.onPull(p, it.i, { distance: dist, speed, closeness });
    if (Math.hypot(px - p.x, py - p.y) <= collectRadius || touch(p)) collect(it);
  }
  if (removeCollected && collected.length) {
    for (let i = pickups.length - 1; i >= 0; i--) if (collected.includes(pickups[i])) pickups.splice(i, 1);
  }
  const remaining = pickups.filter((p) => !(p && p.collected === true)).length;
  return { pulled, collected, remaining };
}

export default { hitJuice, stepHitJuice, waveSpawner, magneticPickup, mulberry32, NAME, VERSION, STATUS, DEFAULTS };
