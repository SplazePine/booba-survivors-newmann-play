/**
 * Entity Behaviors v1 (Tool 3 for the Newmann Game Engine). PROPOSED, not DONE.
 * Distributed local reflexes: a lightweight behavior runner that steps self-running per-entity behaviors each tick, so
 * game.js does not repeat the same per-entity loops.
 *   stepBehaviors(entities, dt, world)     steps every attached behavior on every live entity for dt seconds
 *   createBehaviorRunner(opts)             stateful runner with register / attach / detach / step / listBehaviors / getStats
 *   chase, orbit, patrol, magnet, flashDecay, despawnAfter, hopBob    behavior spec builders
 * Pure ESM, zero dependencies, browser + Node. Every numeric input is validated BEFORE any entity is changed: NaN, Infinity,
 * -Infinity, non-numbers and invalid negatives throw a RangeError naming the behavior, the entity index, the field and the
 * bad value, e.g. "hopBob: entities[3].behaviors[0].height is undefined (must be a finite number)".
 */

export const NAME = "entity-behaviors";
export const VERSION = "1.0.0-proposed";
export const STATUS = "PROPOSED";

export const DEFAULTS = Object.freeze({
  chase: Object.freeze({ speed: 60, stopRadius: 0 }),
  orbit: Object.freeze({ angularSpeed: 1, direction: 1 }),
  patrol: Object.freeze({ speed: 60, mode: "loop", waitTime: 0, arriveRadius: 0 }),
  magnet: Object.freeze({ pullRadius: 96, collectRadius: 16, accel: 900, maxSpeed: 420, curve: "linear" }),
  flashDecay: Object.freeze({ rate: 4, field: "flash" }),
  despawnAfter: Object.freeze({}),
  hopBob: Object.freeze({ rate: 3, height: 8, mode: "hop", field: "bobOffset" }),
});

export const BEHAVIORS = Object.freeze(["chase", "orbit", "patrol", "magnet", "flashDecay", "despawnAfter", "hopBob"]);

const TAU = Math.PI * 2;
const isObj = (v) => v !== null && typeof v === "object";
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const show = (v) => (typeof v === "number" ? String(v) : typeof v === "string" ? JSON.stringify(v) : v === undefined ? "undefined" : v === null ? "null" : Array.isArray(v) ? "an array" : typeof v);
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
function finiteOut(who, field, v) {
  if (!Number.isFinite(v)) throw rangeErr(who, field, v, "computed result overflowed; state not changed");
  return v;
}
function wrapAngle(a) {
  a = a % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}
function curveFactor(curve, closeness) {
  if (curve === "quadratic") return closeness * closeness;
  if (curve === "smooth") return closeness * closeness * (3 - 2 * closeness);
  return closeness;
}

// ------------------------------------------------------------------------------------------------ spec builders
function builder(type) {
  const f = (opts = {}) => {
    if (!isObj(opts) || Array.isArray(opts)) throw new TypeError(type + ": opts must be an object");
    return { ...opts, type };
  };
  return f;
}
export const chase = builder("chase");
export const orbit = builder("orbit");
export const patrol = builder("patrol");
export const magnet = builder("magnet");
export const flashDecay = builder("flashDecay");
export const despawnAfter = builder("despawnAfter");
export const hopBob = builder("hopBob");

export const behaviors = Object.freeze({ chase, orbit, patrol, magnet, flashDecay, despawnAfter, hopBob });

// ------------------------------------------------------------------------------------------------ attach / detach
function typeOfEntry(b) {
  return typeof b === "string" ? b : isObj(b) ? b.type : undefined;
}
/** Normalize entity.behaviors (array | map | single spec) into [{ type, spec, state, path }]. Throws on bad shapes. */
function listOf(entity, ei, registry) {
  const bs = entity.behaviors;
  if (bs === undefined || bs === null) return [];
  const out = [];
  if (Array.isArray(bs)) {
    bs.forEach((b, j) => {
      const path = "entities[" + ei + "].behaviors[" + j + "]";
      let type, spec, state;
      if (typeof b === "string") { type = b; spec = {}; state = {}; }
      else if (isObj(b)) {
        type = b.type;
        if (typeof type !== "string") throw new TypeError(path + ".type is " + show(type) + " (must be a behavior name)");
        spec = b; state = b;
      } else throw new TypeError(path + " is " + show(b) + " (must be a behavior spec or name)");
      if (!registry.has(type)) throw new RangeError(path + ".type is " + show(type) + " (unknown behavior; known: " + [...registry.keys()].join(", ") + ")");
      out.push({ type, spec, state, path });
    });
  } else if (isObj(bs)) {
    for (const key of Object.keys(bs)) {
      const path = "entities[" + ei + "].behaviors." + key;
      const b = bs[key];
      if (b === false || b === null || b === undefined) continue;
      let spec, state;
      if (b === true) { spec = {}; state = (bs[key] = {}); }
      else if (isObj(b) && !Array.isArray(b)) { spec = b; state = b; }
      else throw new TypeError(path + " is " + show(b) + " (must be an options object, true or false)");
      if (typeof spec.type === "string" && spec.type !== key && registry.has(spec.type) && !registry.has(key)) {
        // tolerate { myChase: chase({...}) } where the key is a label: use spec.type
      }
      const type = registry.has(key) ? key : typeof spec.type === "string" ? spec.type : key;
      if (!registry.has(type)) throw new RangeError(path + " names " + show(type) + " (unknown behavior; known: " + [...registry.keys()].join(", ") + ")");
      out.push({ type, spec, state, path });
    }
  } else if (typeof bs === "string" || (isObj(bs) === false)) {
    throw new TypeError("entities[" + ei + "].behaviors is " + show(bs) + " (must be an array or a map)");
  }
  return out;
}

/** attachBehavior(entity, behavior): append a spec (or name) to entity.behaviors (creates an array when missing). Map form: sets the key. */
export function attachBehavior(entity, behavior) {
  if (!isObj(entity)) throw new TypeError("attachBehavior: entity must be an object");
  const type = typeOfEntry(behavior);
  if (typeof type !== "string" && !(isObj(behavior) && typeof behavior.type === "string")) throw new TypeError("attachBehavior: behavior must be a spec with a type, or a behavior name");
  if (entity.behaviors === undefined || entity.behaviors === null) entity.behaviors = [];
  if (Array.isArray(entity.behaviors)) entity.behaviors.push(typeof behavior === "string" ? { type: behavior } : { ...behavior });
  else if (isObj(entity.behaviors)) entity.behaviors[type] = typeof behavior === "string" ? {} : { ...behavior };
  else throw new TypeError("attachBehavior: entity.behaviors must be an array or a map");
  return entity;
}

/** detachBehavior(entity, type) -> number removed. Removes every attached behavior of that type. */
export function detachBehavior(entity, type) {
  if (!isObj(entity)) throw new TypeError("detachBehavior: entity must be an object");
  if (typeof type !== "string") throw new TypeError("detachBehavior: type must be a behavior name");
  const bs = entity.behaviors;
  let n = 0;
  if (Array.isArray(bs)) {
    for (let j = bs.length - 1; j >= 0; j--) if (typeOfEntry(bs[j]) === type) { bs.splice(j, 1); n++; }
  } else if (isObj(bs)) {
    for (const key of Object.keys(bs)) {
      const b = bs[key];
      if (key === type || (isObj(b) && b.type === type)) { delete bs[key]; n++; }
    }
  }
  return n;
}

// ------------------------------------------------------------------------------------------------ target lookup
function point(who, field, p) {
  if (!isObj(p)) throw new TypeError(who + ": " + field + " is " + show(p) + " (must be a point { x, y })");
  num(who, field + ".x", p.x);
  num(who, field + ".y", p.y);
  return p;
}
function resolveTarget(who, path, spec, world, keys) {
  for (const k of keys) {
    if (spec[k] !== undefined && spec[k] !== null) {
      const t = spec[k];
      if (typeof t === "string") {
        const w = world && isObj(world.targets) ? world.targets[t] : undefined;
        if (w === undefined) throw new TypeError(who + ": " + path + "." + k + " names " + show(t) + " but world.targets has no such target");
        return point(who, "world.targets." + t, w);
      }
      return point(who, path + "." + k, t);
    }
  }
  if (spec.targetKey !== undefined) {
    const w = world && isObj(world.targets) ? world.targets[spec.targetKey] : undefined;
    if (w === undefined) throw new TypeError(who + ": " + path + ".targetKey names " + show(spec.targetKey) + " but world.targets has no such target");
    return point(who, "world.targets." + spec.targetKey, w);
  }
  if (world && world.player !== undefined && world.player !== null) return point(who, "world.player", world.player);
  throw new TypeError(who + ": " + path + " has no target (set target" + (keys.includes("center") ? "/center" : "") + ", targetKey, or world.player)");
}

// ------------------------------------------------------------------------------------------------ built-in reflexes
// Each returns { run(c) } where c = { e, s, spec, dt, world, who, path, ev }. Reads/writes happen on the shadow entity e
// and shadow state s only; the caller commits after every behavior of every entity validated.
const BUILTIN = {
  chase(c) {
    const { e, spec, dt, who, path } = c;
    const t = resolveTarget("chase", path, spec, c.world, ["target"]);
    const speed = optNum(who, path + ".speed", spec.speed, DEFAULTS.chase.speed, nonNeg);
    const stopRadius = optNum(who, path + ".stopRadius", spec.stopRadius, DEFAULTS.chase.stopRadius, nonNeg);
    const turnRate = spec.turnRate === undefined ? undefined : nonNeg(who, path + ".turnRate", spec.turnRate);
    const maxDistance = spec.maxDistance === undefined ? undefined : nonNeg(who, path + ".maxDistance", spec.maxDistance);
    const dx = t.x - e.x, dy = t.y - e.y;
    const dist = Math.hypot(dx, dy);
    if (dist === 0 || dist <= stopRadius) {
      if (e.vx !== undefined) e.vx = 0;
      if (e.vy !== undefined) e.vy = 0;
      return;
    }
    if (maxDistance !== undefined && dist > maxDistance) return;
    let ux = dx / dist, uy = dy / dist;
    if (turnRate !== undefined) {
      const want = Math.atan2(dy, dx);
      let h = c.s.heading;
      if (h === undefined) h = fin(e.vx) && fin(e.vy) && (e.vx !== 0 || e.vy !== 0) ? Math.atan2(e.vy, e.vx) : want;
      num(who, path + ".heading", h);
      const maxTurn = turnRate * dt;
      h = h + clamp(wrapAngle(want - h), -maxTurn, maxTurn);
      h = wrapAngle(h);
      c.s.heading = h;
      ux = Math.cos(h); uy = Math.sin(h);
    }
    const step = Math.min(speed * dt, dist - stopRadius);
    const nx = finiteOut(who, path + " -> x", e.x + ux * step), ny = finiteOut(who, path + " -> y", e.y + uy * step);
    if (e.vx !== undefined) e.vx = dt > 0 ? (nx - e.x) / dt : 0;
    if (e.vy !== undefined) e.vy = dt > 0 ? (ny - e.y) / dt : 0;
    e.x = nx; e.y = ny;
  },

  orbit(c) {
    const { e, s, spec, dt, who, path } = c;
    const ctr = resolveTarget("orbit", path, spec, c.world, ["center", "target"]);
    const radius = nonNeg(who, path + ".radius", spec.radius);
    const angularSpeed = optNum(who, path + ".angularSpeed", spec.angularSpeed, DEFAULTS.orbit.angularSpeed);
    const direction = spec.direction === undefined ? 1 : spec.direction;
    if (direction !== 1 && direction !== -1) throw rangeErr(who, path + ".direction", direction, "must be 1 or -1");
    const radiusLerp = spec.radiusLerp === undefined ? undefined : nonNeg(who, path + ".radiusLerp", spec.radiusLerp);
    if (s.angle === undefined) {
      if (spec.angle !== undefined) s.angle = num(who, path + ".angle", spec.angle);
      else {
        const ox = e.x - ctr.x, oy = e.y - ctr.y;
        s.angle = ox === 0 && oy === 0 ? 0 : Math.atan2(oy, ox);
      }
    }
    num(who, path + ".angle", s.angle);
    if (s.orbitRadius === undefined) {
      const r0 = Math.hypot(e.x - ctr.x, e.y - ctr.y);
      s.orbitRadius = radiusLerp === undefined ? radius : r0;
    }
    num(who, path + ".orbitRadius", s.orbitRadius);
    s.angle = wrapAngle(s.angle + angularSpeed * direction * dt);
    if (radiusLerp === undefined) s.orbitRadius = radius;
    else s.orbitRadius = s.orbitRadius + (radius - s.orbitRadius) * Math.min(1, radiusLerp * dt);
    const nx = finiteOut(who, path + " -> x", ctr.x + Math.cos(s.angle) * s.orbitRadius);
    const ny = finiteOut(who, path + " -> y", ctr.y + Math.sin(s.angle) * s.orbitRadius);
    if (e.vx !== undefined) e.vx = dt > 0 ? (nx - e.x) / dt : 0;
    if (e.vy !== undefined) e.vy = dt > 0 ? (ny - e.y) / dt : 0;
    e.x = nx; e.y = ny;
  },

  patrol(c) {
    const { e, s, spec, dt, who, path } = c;
    const wp = spec.waypoints;
    if (!Array.isArray(wp) || wp.length === 0) throw new TypeError(who + ": " + path + ".waypoints is " + show(wp) + " (must be a non-empty array of { x, y })");
    wp.forEach((p, j) => point(who, path + ".waypoints[" + j + "]", p));
    const speed = optNum(who, path + ".speed", spec.speed, DEFAULTS.patrol.speed, nonNeg);
    const mode = spec.mode === undefined ? DEFAULTS.patrol.mode : spec.mode;
    if (mode !== "loop" && mode !== "pingpong" && mode !== "once") throw new RangeError(who + ": " + path + ".mode is " + show(mode) + " (must be \"loop\", \"pingpong\" or \"once\")");
    const waitTime = optNum(who, path + ".waitTime", spec.waitTime, DEFAULTS.patrol.waitTime, nonNeg);
    const arriveRadius = optNum(who, path + ".arriveRadius", spec.arriveRadius, DEFAULTS.patrol.arriveRadius, nonNeg);
    const n = wp.length;
    if (s.waypointIndex === undefined) s.waypointIndex = spec.startIndex === undefined ? (n > 1 ? 1 : 0) : spec.startIndex;
    if (!Number.isInteger(s.waypointIndex) || s.waypointIndex < 0 || s.waypointIndex >= n) throw rangeErr(who, path + ".waypointIndex", s.waypointIndex, "must be a whole number from 0 to " + (n - 1));
    if (s.direction === undefined) s.direction = spec.direction === undefined ? 1 : spec.direction;
    if (s.direction !== 1 && s.direction !== -1) throw rangeErr(who, path + ".direction", s.direction, "must be 1 or -1");
    if (s.waitRemaining === undefined) s.waitRemaining = 0;
    nonNeg(who, path + ".waitRemaining", s.waitRemaining);
    const x0 = e.x, y0 = e.y;
    let timeLeft = dt;
    let budget = speed * dt;
    const spend = (px) => { if (speed > 0) timeLeft = Math.max(0, timeLeft - px / speed); };
    let guard = 0;
    const advance = () => {
      if (mode === "loop") s.waypointIndex = (s.waypointIndex + 1) % n;
      else if (mode === "pingpong") {
        if (n === 1) return;
        let nx = s.waypointIndex + s.direction;
        if (nx >= n) { s.direction = -1; nx = n - 2; }
        else if (nx < 0) { s.direction = 1; nx = 1; }
        s.waypointIndex = nx;
      } else {
        if (s.waypointIndex >= n - 1 && s.direction === 1) { s.done = true; return; }
        s.waypointIndex = Math.min(n - 1, s.waypointIndex + 1);
      }
    };
    while (!s.done && guard++ < 10000) {
      if (s.waitRemaining > 0) {
        if (timeLeft <= 1e-12) break;
        if (timeLeft < s.waitRemaining) { s.waitRemaining -= timeLeft; timeLeft = 0; break; }
        timeLeft -= s.waitRemaining; s.waitRemaining = 0;
        advance();
        continue;
      }
      const t = wp[s.waypointIndex];
      const dx = t.x - e.x, dy = t.y - e.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= arriveRadius || dist === 0) {
        if (mode === "once" && s.waypointIndex >= n - 1) { s.done = true; break; }
        if (waitTime > 0) { s.waitRemaining = waitTime; continue; }
        const before = s.waypointIndex + ":" + s.direction;
        advance();
        if (!s.done && before === s.waypointIndex + ":" + s.direction) break;
        if (!s.done && n > 1 && wp[s.waypointIndex].x === t.x && wp[s.waypointIndex].y === t.y && budget <= 0) break;
        if (budget <= 0 && timeLeft <= 0) break;
        continue;
      }
      budget = Math.min(budget, speed * timeLeft);
      if (budget <= 1e-12) break;
      const reach = dist - arriveRadius;
      if (budget >= reach) {
        const k = reach / dist;
        e.x = e.x + dx * k; e.y = e.y + dy * k;
        budget -= reach;
        spend(reach);
      } else {
        e.x = e.x + (dx / dist) * budget; e.y = e.y + (dy / dist) * budget;
        spend(budget);
        budget = 0;
      }
    }
    finiteOut(who, path + " -> x", e.x); finiteOut(who, path + " -> y", e.y);
    if (e.vx !== undefined) e.vx = dt > 0 ? (e.x - x0) / dt : 0;
    if (e.vy !== undefined) e.vy = dt > 0 ? (e.y - y0) / dt : 0;
  },

  magnet(c) {
    const { e, s, spec, dt, who, path } = c;
    if (e.collected === true) return;
    const t = resolveTarget("magnet", path, spec, c.world, ["target"]);
    const pullRadius = optNum(who, path + ".pullRadius", spec.pullRadius, DEFAULTS.magnet.pullRadius, nonNeg);
    const collectRadius = optNum(who, path + ".collectRadius", spec.collectRadius, DEFAULTS.magnet.collectRadius, nonNeg);
    if (collectRadius > pullRadius) throw rangeErr(who, path + ".collectRadius", collectRadius, "must be <= pullRadius " + pullRadius);
    const accel = optNum(who, path + ".accel", spec.accel, DEFAULTS.magnet.accel, nonNeg);
    const maxSpeed = optNum(who, path + ".maxSpeed", spec.maxSpeed, DEFAULTS.magnet.maxSpeed, nonNeg);
    const curve = spec.curve === undefined ? DEFAULTS.magnet.curve : spec.curve;
    if (curve !== "linear" && curve !== "quadratic" && curve !== "smooth") throw new RangeError(who + ": " + path + ".curve is " + show(curve) + " (must be \"linear\", \"quadratic\" or \"smooth\")");
    if (spec.onCollect !== undefined && typeof spec.onCollect !== "function") throw new TypeError(who + ": " + path + ".onCollect is " + show(spec.onCollect) + " (must be a function)");
    if (s.pullSpeed === undefined) s.pullSpeed = 0;
    nonNeg(who, path + ".pullSpeed", s.pullSpeed);
    const dx = t.x - e.x, dy = t.y - e.y;
    const dist = Math.hypot(dx, dy);
    const collect = () => {
      e.collected = true;
      s.pullSpeed = 0;
      if (e.vx !== undefined) e.vx = 0;
      if (e.vy !== undefined) e.vy = 0;
      c.ev.collected.push({ entity: c.real, spec, index: c.ei });
    };
    if (dist <= collectRadius) { collect(); return; }
    if (dist > pullRadius) { s.pullSpeed = 0; e.pulled = false; return; }
    const closeness = pullRadius > 0 ? clamp(1 - dist / pullRadius, 0, 1) : 1;
    const speed = Math.min(maxSpeed, s.pullSpeed + accel * curveFactor(curve, Math.max(closeness, 0.05)) * dt);
    s.pullSpeed = speed;
    const stepLen = Math.min(speed * dt, dist);
    const nx = e.x + (dx / dist) * stepLen, ny = e.y + (dy / dist) * stepLen;
    if (e.vx !== undefined) e.vx = dt > 0 ? (nx - e.x) / dt : 0;
    if (e.vy !== undefined) e.vy = dt > 0 ? (ny - e.y) / dt : 0;
    e.x = nx; e.y = ny;
    e.pulled = true;
    if (Math.hypot(t.x - nx, t.y - ny) <= collectRadius + 1e-9) collect();
  },

  flashDecay(c) {
    const { e, s, spec, dt, who, path } = c;
    const field = spec.field === undefined ? DEFAULTS.flashDecay.field : spec.field;
    if (typeof field !== "string" || field === "") throw new TypeError(who + ": " + path + ".field is " + show(field) + " (must be a field name)");
    const cur = e[field] === undefined ? 0 : num(who, "entities[" + c.ei + "]." + field, e[field]);
    if (spec.duration !== undefined) {
      const duration = nonNeg(who, path + ".duration", spec.duration);
      if (s.flashStart === undefined) { s.flashStart = Math.max(0, cur); s.flashElapsed = 0; }
      num(who, path + ".flashStart", s.flashStart);
      nonNeg(who, path + ".flashElapsed", s.flashElapsed);
      s.flashElapsed += dt;
      e[field] = duration === 0 ? 0 : Math.max(0, s.flashStart * (1 - s.flashElapsed / duration));
    } else {
      const rate = optNum(who, path + ".rate", spec.rate, DEFAULTS.flashDecay.rate, nonNeg);
      e[field] = Math.max(0, cur - rate * dt);
    }
    finiteOut(who, path + " -> " + field, e[field]);
  },

  despawnAfter(c) {
    const { e, s, spec, dt, who, path } = c;
    const ttl = nonNeg(who, path + ".ttl", spec.ttl);
    if (spec.onDespawn !== undefined && typeof spec.onDespawn !== "function") throw new TypeError(who + ": " + path + ".onDespawn is " + show(spec.onDespawn) + " (must be a function)");
    if (s.age === undefined) s.age = spec.age === undefined ? 0 : nonNeg(who, path + ".age", spec.age);
    nonNeg(who, path + ".age", s.age);
    if (s.fired === true) return;
    s.age += dt;
    finiteOut(who, path + ".age", s.age);
    if (s.age >= ttl - 1e-9) {
      s.fired = true;
      e.dead = true;
      e.despawned = true;
      c.ev.expired.push({ entity: c.real, spec, index: c.ei });
    }
  },

  hopBob(c) {
    const { e, s, spec, dt, who, path } = c;
    const field = spec.field === undefined ? DEFAULTS.hopBob.field : spec.field;
    if (typeof field !== "string" || field === "") throw new TypeError(who + ": " + path + ".field is " + show(field) + " (must be a field name)");
    if (spec.rate === undefined) throw rangeErr(who, path + ".rate", undefined, "required: must be a finite number");
    if (spec.height === undefined) throw rangeErr(who, path + ".height", undefined, "required: must be a finite number (a missing height is the hopOffset NaN bug)");
    const rate = num(who, path + ".rate", spec.rate);
    const height = nonNeg(who, path + ".height", spec.height);
    const mode = spec.mode === undefined ? DEFAULTS.hopBob.mode : spec.mode;
    if (mode !== "hop" && mode !== "sine") throw new RangeError(who + ": " + path + ".mode is " + show(mode) + " (must be \"hop\" or \"sine\")");
    const unit = spec.unit === undefined ? "rad" : spec.unit;
    if (unit !== "rad" && unit !== "cycles") throw new RangeError(who + ": " + path + ".unit is " + show(unit) + " (must be \"rad\" or \"cycles\")");
    if (s.phase === undefined) s.phase = spec.phase === undefined ? 0 : num(who, path + ".phase", spec.phase);
    num(who, path + ".phase", s.phase);
    s.phase = wrapAngle(s.phase + dt * rate * (unit === "cycles" ? TAU : 1));
    const off = mode === "sine" ? Math.sin(s.phase) * height : -Math.abs(Math.sin(s.phase)) * height;
    e[field] = finiteOut(who, path + " -> " + field, off) + 0;
  },
};

// ------------------------------------------------------------------------------------------------ runner core
const TRACKED_SKIP = new Set(["behaviors"]);

function shadowEntity(real) {
  const e = { ...real };
  return e;
}
function shadowBehaviors(entity) {
  const bs = entity.behaviors;
  if (Array.isArray(bs)) return bs.map((b) => (isObj(b) ? { ...b } : typeof b === "string" ? { type: b, __fromString: true } : b));
  if (isObj(bs)) { const m = {}; for (const k of Object.keys(bs)) m[k] = isObj(bs[k]) ? { ...bs[k] } : bs[k]; return m; }
  return bs;
}

function makeRegistry() {
  const reg = new Map();
  for (const k of BEHAVIORS) reg.set(k, { fn: BUILTIN[k], builtin: true });
  return reg;
}

/**
 * stepBehaviors(entities, dt, world, registry?) -> { stepped, active, expired, removed, collected }
 * Two phases: (1) every entity and behavior is validated and run on shadow copies; (2) only if nothing threw, the results
 * are committed, callbacks fire and expired entities are optionally spliced out.
 */
function runStep(entities, dt, world, registry, opts) {
  if (!Array.isArray(entities)) throw new TypeError("stepBehaviors: entities is " + show(entities) + " (must be an array)");
  nonNeg("stepBehaviors", "dt", dt);
  if (world !== undefined && world !== null && !isObj(world)) throw new TypeError("stepBehaviors: world is " + show(world) + " (must be an object)");
  const W = world || {};
  const removeExpired = W.removeExpired === true || (opts && opts.removeExpired === true);

  // ---- phase 1: validate + simulate on shadows
  const plans = [];
  const ev = { collected: [], expired: [] };
  let stepped = 0, active = 0;
  for (let i = 0; i < entities.length; i++) {
    const real = entities[i];
    if (!isObj(real)) throw new TypeError("stepBehaviors: entities[" + i + "] is " + show(real) + " (must be an object)");
    if (real.dead === true || real.despawned === true) { plans.push(null); continue; }
    const list = listOf(real, i, registry);
    if (list.length === 0) { plans.push(null); active++; continue; }
    num("stepBehaviors", "entities[" + i + "].x", real.x);
    num("stepBehaviors", "entities[" + i + "].y", real.y);
    if (real.vx !== undefined) num("stepBehaviors", "entities[" + i + "].vx", real.vx);
    if (real.vy !== undefined) num("stepBehaviors", "entities[" + i + "].vy", real.vy);
    const e = shadowEntity(real);
    const sb = shadowBehaviors(real);
    // re-point list entries at the shadow state objects
    const shadowList = listOf({ behaviors: sb }, i, registry);
    let ran = 0;
    for (let k = 0; k < shadowList.length; k++) {
      const b = shadowList[k];
      if (e.dead === true || e.despawned === true) break;
      const entry = registry.get(b.type);
      const c = { e, s: b.state, spec: b.spec, dt, world: W, who: b.type, path: b.path, ev, real, ei: i };
      if (entry.builtin) entry.fn(c);
      else entry.fn(e, dt, W, b.spec, { index: i, path: b.path, type: b.type });
      ran++;
    }
    stepped++;
    plans.push({ real, e, sb, ran });
  }

  // ---- phase 2: commit
  for (const p of plans) {
    if (!p) continue;
    const { real, e, sb } = p;
    for (const key of Object.keys(e)) if (!TRACKED_SKIP.has(key)) real[key] = e[key];
    for (const key of Object.keys(real)) if (!TRACKED_SKIP.has(key) && !(key in e)) delete real[key];
    if (Array.isArray(real.behaviors) && Array.isArray(sb)) {
      sb.forEach((b, j) => {
        const orig = real.behaviors[j];
        if (typeof orig === "string") { if (isObj(b)) { const { __fromString, ...rest } = b; real.behaviors[j] = rest; } }
        else if (isObj(orig) && isObj(b)) Object.assign(orig, b);
      });
    } else if (isObj(real.behaviors) && isObj(sb)) {
      for (const key of Object.keys(sb)) {
        const orig = real.behaviors[key];
        if (isObj(orig) && isObj(sb[key])) Object.assign(orig, sb[key]);
        else real.behaviors[key] = sb[key];
      }
    }
  }
  const collected = [], expired = [];
  for (const x of ev.collected) { collected.push(x.entity); if (typeof x.spec.onCollect === "function") x.spec.onCollect(x.entity, W, x.index); }
  if (typeof W.onCollect === "function") for (const x of ev.collected) W.onCollect(x.entity, W, x.index);
  for (const x of ev.expired) { expired.push(x.entity); if (typeof x.spec.onDespawn === "function") x.spec.onDespawn(x.entity, W, x.index); }
  if (typeof W.onDespawn === "function") for (const x of ev.expired) W.onDespawn(x.entity, W, x.index);

  let removed = 0;
  if (removeExpired) {
    for (let i = entities.length - 1; i >= 0; i--) {
      const en = entities[i];
      if (isObj(en) && (en.dead === true || en.despawned === true)) { entities.splice(i, 1); removed++; }
    }
  }
  for (const en of entities) if (!(isObj(en) && (en.dead === true || en.despawned === true))) active++;
  // active counted live entities with no behaviors already; recompute cleanly instead
  active = entities.filter((en) => !(isObj(en) && (en.dead === true || en.despawned === true))).length;
  return { stepped, active, expired, removed, collected };
}

/** stepBehaviors(entities, dt, world) with the 7 built-in reflexes. */
export function stepBehaviors(entities, dt, world) {
  return runStep(entities, dt, world, makeRegistry(), null);
}

/**
 * createBehaviorRunner(opts) -> { register, attach, detach, step, listBehaviors, getStats }
 * opts.removeExpired: splice dead/despawned entities out on every step (world.removeExpired also works).
 */
export function createBehaviorRunner(opts = {}) {
  if (!isObj(opts)) throw new TypeError("createBehaviorRunner: opts must be an object");
  const registry = makeRegistry();
  const stats = { ticks: 0, stepped: 0, expired: 0 };
  return {
    register(name, fn) {
      if (typeof name !== "string" || name === "") throw new TypeError("register: name must be a non-empty string");
      if (typeof fn !== "function") throw new TypeError("register: fn for " + JSON.stringify(name) + " must be a function");
      if (BEHAVIORS.includes(name)) throw new RangeError("register: " + JSON.stringify(name) + " is a built-in behavior name and cannot be replaced");
      registry.set(name, { fn, builtin: false });
      return this;
    },
    attach(entity, behavior) { return attachBehavior(entity, behavior); },
    detach(entity, type) { return detachBehavior(entity, type); },
    step(entities, dt, world) {
      const r = runStep(entities, dt, world, registry, opts);
      stats.ticks++; stats.stepped += r.stepped; stats.expired += r.expired.length;
      return r;
    },
    listBehaviors() { return [...registry.keys()]; },
    getStats() { return { ...stats }; },
  };
}

export default { stepBehaviors, createBehaviorRunner, attachBehavior, detachBehavior, behaviors, BEHAVIORS, chase, orbit, patrol, magnet, flashDecay, despawnAfter, hopBob, NAME, VERSION, STATUS, DEFAULTS };
