// Swarm Density and Threat Budget v1 (PROPOSED, not DONE). Phase 2 of the Survivors Wave, Swarm and Role Systems
// blueprint. A companion to Progression System v1.1 and Enemy Roles v1: a 6-ring density table that splits raw
// headcount (maxConcurrent) from danger (threatBudget) and per-role caps, a swarm budget director that admits and
// picks spawns, and a fodder XP bank that keeps the slow, deliberate XP curve intact when crowds grow.
// Pure ESM, zero dependencies, deterministic (seeded rng only, no clock). Returns data and decisions only.

export const NAME = "swarm-density";
export const VERSION = "1.0.0-proposed";
export const STATUS = "PROPOSED";

export const ROLES = Object.freeze(["fodder", "bruiser", "ranged", "dasher", "miniboss"]);
// Threat weights match Enemy Roles v1 DEFAULT_ROLES threatWeight exactly.
export const THREAT_WEIGHTS = Object.freeze({ fodder: 0.25, bruiser: 5, ranged: 3, dasher: 4, miniboss: 10 });
export const DEFAULT_LATE_CAP = 84;
export const HIGH_DENSITY_LATE_CAP = 112;

const EPS = 1e-9;

// ---------------------------------------------------------------- validation
const fin = (v) => typeof v === "number" && Number.isFinite(v);
function show(v) {
  if (typeof v === "number") { if (Number.isNaN(v)) return "NaN"; if (v === Infinity) return "Infinity"; if (v === -Infinity) return "-Infinity"; return String(v); }
  if (typeof v === "string") return JSON.stringify(v);
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (Array.isArray(v)) return "an array";
  return "a " + typeof v;
}
function rangeErr(who, field, v, why) { return new RangeError(who + ": " + field + " is " + show(v) + " (" + why + ")"); }
function num(who, field, v) { if (!fin(v)) throw rangeErr(who, field, v, "must be a finite number"); return v; }
function nonNeg(who, field, v) { num(who, field, v); if (v < 0) throw rangeErr(who, field, v, "must be >= 0"); return v; }
function pos(who, field, v) { num(who, field, v); if (!(v > 0)) throw rangeErr(who, field, v, "must be > 0"); return v; }
function whole(who, field, v, min) { const m = min === undefined ? 0 : min; num(who, field, v); if (!Number.isInteger(v) || v < m) throw rangeErr(who, field, v, "must be a whole number >= " + m); return v; }
function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function obj(who, field, v) { if (!isObj(v)) throw new TypeError(who + ": " + field + " must be an object"); return v; }
function str(who, field, v) { if (typeof v !== "string" || v.length === 0) throw new TypeError(who + ": " + field + " must be a non-empty string"); return v; }
function round4(v) { return Math.round(v * 10000) / 10000; }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

/** Deterministic PRNG (mulberry32) with getState / setState for save and restore. */
export function mulberry32(seed) {
  whole("mulberry32", "seed", seed, 0);
  let a = seed >>> 0;
  const r = function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.getState = () => a >>> 0;
  r.setState = (s) => { a = whole("mulberry32", "state", s, 0) >>> 0; };
  return r;
}
function rngOf(who, rng, seed) {
  if (rng === undefined) return mulberry32(seed === undefined ? 1 : whole(who, "seed", seed, 0));
  if (typeof rng === "function") return rng;
  return mulberry32(whole(who, "rng", rng, 0));
}

// ---------------------------------------------------------------- density table
const R = (id, name, startSec, maxConcurrent, threatBudget, spawnIntervalSec, roleCaps, roleWeights) =>
  Object.freeze({ id, name, startSec, maxConcurrent, threatBudget, spawnIntervalSec, roleCaps: Object.freeze(roleCaps), roleWeights: Object.freeze(roleWeights) });

export const DEFAULT_DENSITY_RINGS = Object.freeze([
  R("opening", "Ring 0 - Opening", 0, 8, 8, 2.4, { fodder: 8, bruiser: 0, ranged: 0, dasher: 0, miniboss: 0 }, { fodder: 6, bruiser: 0, ranged: 0, dasher: 0, miniboss: 0 }),
  R("first-pressure", "Ring 1 - First Pressure", 60, 16, 22, 1.8, { fodder: 16, bruiser: 3, ranged: 0, dasher: 0, miniboss: 0 }, { fodder: 6, bruiser: 2, ranged: 0, dasher: 0, miniboss: 0 }),
  R("mixed-threat", "Ring 2 - Mixed Threat", 150, 28, 36, 1.35, { fodder: 28, bruiser: 4, ranged: 4, dasher: 0, miniboss: 0 }, { fodder: 6, bruiser: 2, ranged: 1.5, dasher: 0, miniboss: 0 }),
  R("elite-check", "Ring 3 - Elite Check", 270, 44, 52, 1.05, { fodder: 44, bruiser: 6, ranged: 5, dasher: 3, miniboss: 1 }, { fodder: 7, bruiser: 2, ranged: 1.5, dasher: 1, miniboss: 0 }),
  R("swarm-squeeze", "Ring 4 - Swarm Squeeze", 390, 64, 70, 0.8, { fodder: 64, bruiser: 8, ranged: 7, dasher: 5, miniboss: 1 }, { fodder: 8, bruiser: 2, ranged: 1.5, dasher: 1.2, miniboss: 0 }),
  R("boss-gate", "Ring 5 - Boss Gate", 510, 84, 88, 0.7, { fodder: 84, bruiser: 10, ranged: 9, dasher: 7, miniboss: 1 }, { fodder: 9, bruiser: 2, ranged: 1.5, dasher: 1.5, miniboss: 0 }),
]);

export const HIGH_DENSITY_PRESET = Object.freeze({ maxConcurrentScale: round4(HIGH_DENSITY_LATE_CAP / DEFAULT_LATE_CAP) });

function roleMap(who, f, m, check, dflt) {
  const out = {};
  if (m !== undefined) obj(who, f, m);
  for (const role of ROLES) {
    const v = m === undefined || m[role] === undefined ? dflt : m[role];
    out[role] = check(who, f + "." + role, v);
  }
  if (m !== undefined) for (const k of Object.keys(m)) if (!ROLES.includes(k)) throw new RangeError(who + ": " + f + "." + k + " is not a known role (" + ROLES.join(", ") + ")");
  return Object.freeze(out);
}

/**
 * createDensityTable(opts?) -> table
 * opts: { rings = DEFAULT_DENSITY_RINGS, threatWeights = THREAT_WEIGHTS, maxConcurrentScale = 1, highDensityPreset = false,
 *         threatBudgetScale = maxConcurrentScale }
 * highDensityPreset: true scales body caps so Boss Gate reaches 112.
 * Ring: { id, name, startSec, maxConcurrent, threatBudget, spawnIntervalSec, roleCaps, roleWeights }
 */
export function createDensityTable(opts = {}) {
  const who = "createDensityTable";
  obj(who, "opts", opts);
  const src = opts.rings === undefined ? DEFAULT_DENSITY_RINGS : opts.rings;
  if (!Array.isArray(src) || src.length === 0) throw new TypeError(who + ": rings must be a non-empty array");
  let scale = opts.maxConcurrentScale === undefined ? 1 : pos(who, "maxConcurrentScale", opts.maxConcurrentScale);
  if (opts.highDensityPreset === true && opts.maxConcurrentScale === undefined) scale = HIGH_DENSITY_LATE_CAP / DEFAULT_LATE_CAP;
  if (opts.highDensityPreset !== undefined && typeof opts.highDensityPreset !== "boolean") throw new TypeError(who + ": highDensityPreset must be true or false");
  const tScale = opts.threatBudgetScale === undefined ? scale : pos(who, "threatBudgetScale", opts.threatBudgetScale);
  const weights = roleMap(who, "threatWeights", opts.threatWeights === undefined ? THREAT_WEIGHTS : opts.threatWeights, pos, 1);
  const rings = src.map((r, i) => {
    obj(who, "rings[" + i + "]", r);
    const f = "rings[" + i + "].";
    const base = whole(who, f + "maxConcurrent", r.maxConcurrent, 1);
    const ring = {
      id: str(who, f + "id", r.id),
      name: r.name === undefined ? r.id : str(who, f + "name", r.name),
      index: i,
      startSec: nonNeg(who, f + "startSec", r.startSec),
      baseMaxConcurrent: base,
      maxConcurrent: Math.max(1, Math.round(base * scale)),
      threatBudget: round4(pos(who, f + "threatBudget", r.threatBudget) * tScale),
      spawnIntervalSec: pos(who, f + "spawnIntervalSec", r.spawnIntervalSec),
      roleCaps: roleMap(who, f + "roleCaps", r.roleCaps, (w, ff, v) => Math.round(whole(w, ff, v, 0) * scale), 0),
      roleWeights: roleMap(who, f + "roleWeights", r.roleWeights, nonNeg, 0),
    };
    return ring;
  });
  if (rings[0].startSec !== 0) throw rangeErr(who, "rings[0].startSec", rings[0].startSec, "must be 0");
  for (let i = 1; i < rings.length; i++) {
    const a = rings[i - 1], b = rings[i];
    if (!(b.startSec > a.startSec)) throw rangeErr(who, "rings[" + i + "].startSec", b.startSec, "must be after the previous ring");
    if (b.maxConcurrent < a.maxConcurrent) throw rangeErr(who, "rings[" + i + "].maxConcurrent", b.maxConcurrent, "must be >= previous ring (density only grows outward)");
    if (b.threatBudget < a.threatBudget - EPS) throw rangeErr(who, "rings[" + i + "].threatBudget", b.threatBudget, "must be >= previous ring (threat only grows outward)");
    if (b.spawnIntervalSec > a.spawnIntervalSec + EPS) throw rangeErr(who, "rings[" + i + "].spawnIntervalSec", b.spawnIntervalSec, "must be <= previous ring");
    for (const role of ROLES) {
      if (b.roleCaps[role] < a.roleCaps[role]) throw rangeErr(who, "rings[" + i + "].roleCaps." + role, b.roleCaps[role], "must be >= previous ring");
      if (a.roleWeights[role] > 0 && b.roleWeights[role] === 0) throw new RangeError(who + ": rings[" + i + "].roleWeights." + role + " drops a role that was already introduced");
    }
  }
  for (const r of rings) Object.freeze(r);
  function ringIndexAt(t) {
    nonNeg(who, "elapsedSec", t);
    let i = 0;
    for (let k = 1; k < rings.length; k++) if (t >= rings[k].startSec) i = k;
    return i;
  }
  function ringAt(x) {
    if (typeof x === "number") return rings[whole(who, "ringIndex", x, 0)] || (() => { throw rangeErr(who, "ringIndex", x, "must be < " + rings.length); })();
    throw new TypeError(who + ": ringIndex must be a whole number");
  }
  return {
    rings: rings.map((r) => clone(r)),
    count: rings.length,
    maxConcurrentScale: round4(scale),
    threatWeights: clone(weights),
    ringIndexAt,
    ring(i) { return clone(ringAt(i)); },
    /** densityAt(elapsedSec) -> ring tuning plus waveSpawner-compatible interval / maxActive. */
    densityAt(elapsedSec) {
      const r = rings[ringIndexAt(elapsedSec)];
      return Object.assign(clone(r), { ringIndex: r.index, interval: r.spawnIntervalSec, maxActive: r.maxConcurrent });
    },
    weightOf(role) { if (!ROLES.includes(role)) throw new RangeError(who + ": unknown role " + show(role)); return weights[role]; },
  };
}

// ---------------------------------------------------------------- fodder XP bank
/**
 * createFodderXpBank(opts?) -> bank
 * opts: { xpPerFodder = 0.25, fodderHealScale = 0.25 }
 * Each fodder kill adds xpPerFodder to the bank; every whole 1 XP is released as a gem drop (integer), remainder kept.
 */
export function createFodderXpBank(opts = {}) {
  const who = "createFodderXpBank";
  obj(who, "opts", opts);
  const per = opts.xpPerFodder === undefined ? 0.25 : pos(who, "xpPerFodder", opts.xpPerFodder);
  if (per > 1) throw rangeErr(who, "xpPerFodder", per, "must be <= 1");
  const healScale = opts.fodderHealScale === undefined ? 0.25 : nonNeg(who, "fodderHealScale", opts.fodderHealScale);
  if (healScale > 1) throw rangeErr(who, "fodderHealScale", healScale, "must be <= 1");
  let bank = 0, kills = 0, released = 0;
  const api = {
    xpPerFodder: per,
    fodderHealScale: healScale,
    get remainder() { return round4(bank); },
    get fodderKills() { return kills; },
    get xpReleased() { return released; },
    /** addKill() -> { dropXp } whole XP to drop now (0 when the bank has not reached 1). */
    addKill() {
      kills++;
      bank = Math.round((bank + per) * 1e6) / 1e6;
      const drop = Math.floor(bank + EPS);
      bank = Math.round((bank - drop) * 1e6) / 1e6;
      released += drop;
      return { dropXp: drop, remainder: round4(bank) };
    },
    /** Heal drop chance for a fodder kill from the ring's healDropChance. */
    healChance(ringHealDropChance) { nonNeg(who, "ringHealDropChance", ringHealDropChance); return round4(Math.min(1, ringHealDropChance) * healScale); },
    serialize() { return { bank, kills, released }; },
    hydrate(s) {
      obj(who, "state", s);
      bank = nonNeg(who, "state.bank", s.bank); kills = whole(who, "state.kills", s.kills, 0); released = whole(who, "state.released", s.released, 0);
      if (bank >= 1) throw rangeErr(who, "state.bank", bank, "must be < 1");
      return api;
    },
  };
  return api;
}

// ---------------------------------------------------------------- swarm director
function roleOf(e) { return typeof e === "string" ? e : isObj(e) ? (e.role !== undefined ? e.role : e.type) : undefined; }

/**
 * createSwarmDirector(opts?) -> director
 * opts: { table (createDensityTable opts) , rng (e.g. E.rng) or seed, allowOvercapForBoss = false, xpBank }
 * activeEntities: array of role strings or objects with .role (or .type); dead: true entries are ignored.
 */
export function createSwarmDirector(opts = {}) {
  const who = "createSwarmDirector";
  obj(who, "opts", opts);
  const table = createDensityTable(opts.table || {});
  const rng = rngOf(who, opts.rng, opts.seed);
  const allowBoss = opts.allowOvercapForBoss === true;
  const bank = createFodderXpBank(opts.xpBank || {});
  let ringIndex = 0;
  const counters = { admitted: 0, refused: 0, fallbacks: 0 };

  function tally(list, ri) {
    if (!Array.isArray(list)) throw new TypeError(who + ": activeEntities must be an array");
    const counts = {}; for (const r of ROLES) counts[r] = 0;
    let total = 0, threat = 0;
    list.forEach((e, i) => {
      if (isObj(e) && (e.dead === true || e.exited === true)) return;
      const role = roleOf(e);
      if (!ROLES.includes(role)) throw new RangeError(who + ": activeEntities[" + i + "] has role " + show(role) + " (known: " + ROLES.join(", ") + ")");
      counts[role]++; total++; threat += table.weightOf(role);
    });
    return { counts, total, threat: round4(threat), ring: table.ring(ri) };
  }
  const ri = (x) => (x === undefined ? ringIndex : x);

  const api = {
    table,
    bank,
    get ringIndex() { return ringIndex; },
    setRing(i) { table.ring(i); ringIndex = i; return api; },
    setTime(elapsedSec) { ringIndex = table.ringIndexAt(elapsedSec); return api; },
    densityNow() { return Object.assign(table.ring(ringIndex), { ringIndex, interval: table.ring(ringIndex).spawnIntervalSec, maxActive: table.ring(ringIndex).maxConcurrent }); },
    counters() { return Object.assign({}, counters); },
    /** currentThreat(activeEntities) -> total active threat weight. */
    currentThreat(activeEntities) { return tally(activeEntities, ringIndex).threat; },
    counts(activeEntities, ringIndex_) { const t = tally(activeEntities, ri(ringIndex_)); return { total: t.total, threat: t.threat, byRole: Object.assign({}, t.counts) }; },
    /** canSpawn(role, activeEntities, ringIndex?, opts?) -> { ok, reason, ... } */
    canSpawn(role, activeEntities, ringIndex_, o = {}) {
      if (!ROLES.includes(role)) throw new RangeError(who + ": unknown role " + show(role));
      obj(who, "opts", o);
      const t = tally(activeEntities, ri(ringIndex_));
      const r = t.ring;
      const beat = o.bossBeat === true && allowBoss && role === "miniboss";
      const w = table.weightOf(role);
      const res = { ok: true, reason: null, role, ringIndex: r.index, total: t.total, threat: t.threat, roleCount: t.counts[role], overcap: false };
      if (beat) { res.overcap = true; return res; }
      if (t.total + 1 > r.maxConcurrent) { res.ok = false; res.reason = "body-cap"; }
      else if (t.counts[role] + 1 > r.roleCaps[role]) { res.ok = false; res.reason = "role-cap"; }
      else if (t.threat + w > r.threatBudget + EPS) { res.ok = false; res.reason = "threat-budget"; }
      return res;
    },
    eligibleRoles(activeEntities, ringIndex_) {
      const i = ri(ringIndex_);
      const r = table.ring(i);
      return ROLES.filter((role) => r.roleWeights[role] > 0 && api.canSpawn(role, activeEntities, i).ok);
    },
    /**
     * pickRole(activeEntities, ringIndex?, rng?) -> { role, fallback, reason } or { role: null } when nothing fits.
     * Weighted pick among eligible roles; when heavy roles are capped or the budget is full, falls back to fodder.
     */
    pickRole(activeEntities, ringIndex_, rng_) {
      const i = ri(ringIndex_);
      const r = table.ring(i);
      const roll = rng_ === undefined ? rng : rng_;
      if (typeof roll !== "function") throw new TypeError(who + ": rng must be a function");
      const eligible = api.eligibleRoles(activeEntities, i);
      if (eligible.length === 0) return { role: null, fallback: false, reason: "no-room" };
      let total = 0; for (const role of eligible) total += r.roleWeights[role];
      let v = num(who, "rng()", roll()) * total;
      let pick = eligible[eligible.length - 1];
      for (const role of eligible) { if (v < r.roleWeights[role]) { pick = role; break; } v -= r.roleWeights[role]; }
      // Fallback marker: a heavy role had weight but was blocked, and fodder was chosen.
      const blockedHeavy = ROLES.some((role) => role !== "fodder" && r.roleWeights[role] > 0 && !eligible.includes(role));
      const fallback = pick === "fodder" && blockedHeavy;
      if (fallback) counters.fallbacks++;
      return { role: pick, fallback, reason: null };
    },
    /** Record that a planned spawn was actually spawned (counters only). */
    admit(role, activeEntities, ringIndex_, o) {
      const c = api.canSpawn(role, activeEntities, ringIndex_, o);
      if (c.ok) counters.admitted++; else counters.refused++;
      return c;
    },
    /** planSpawnBatch(activeEntities, ringIndex?, count, rng?) -> { spawns: [role], skipped, fallbacks } */
    planSpawnBatch(activeEntities, ringIndex_, count, rng_) {
      if (!Array.isArray(activeEntities)) throw new TypeError(who + ": activeEntities must be an array");
      whole(who, "count", count, 0);
      const sim = activeEntities.slice();
      const spawns = [];
      let skipped = 0, fallbacks = 0;
      for (let k = 0; k < count; k++) {
        const p = api.pickRole(sim, ringIndex_, rng_);
        if (p.role === null) { skipped++; continue; }
        if (p.fallback) fallbacks++;
        spawns.push(p.role);
        sim.push({ role: p.role });
      }
      return { spawns, skipped, fallbacks };
    },
    fodderKilled() { return bank.addKill(); },
    fodderHealChance(ringHealDropChance) { return bank.healChance(ringHealDropChance); },
    serialize() {
      const out = { version: VERSION, ringIndex, counters: Object.assign({}, counters), bank: bank.serialize() };
      if (typeof rng.getState === "function") out.rngState = rng.getState();
      return out;
    },
    hydrate(s) {
      obj(who, "state", s);
      if (s.version !== undefined && s.version !== VERSION) throw new RangeError(who + ": state.version is " + show(s.version) + " (expected " + VERSION + ")");
      table.ring(s.ringIndex);
      ringIndex = s.ringIndex;
      obj(who, "state.counters", s.counters);
      for (const k of Object.keys(counters)) counters[k] = whole(who, "state.counters." + k, s.counters[k], 0);
      bank.hydrate(s.bank);
      if (s.rngState !== undefined && typeof rng.setState === "function") rng.setState(s.rngState);
      return api;
    },
  };
  return api;
}

// ---------------------------------------------------------------- economy simulation
/**
 * simulateDensityEconomy(opts?) -> economy report
 * opts: { progression (Progression System v1.1 module, required), progressionConfig = {}, director (createSwarmDirector opts),
 *         durationSec = 600, dt = 0.5, collectRatio = 0.7, seed = 7, fodderKillFactor = 0.35, extraFodderShare = 1 }
 * Model: non-fodder kills follow the Progression v1.1 baseline kill schedule (spawn interval x collectRatio) and pay the
 * baseline gem. The extra bodies allowed by the higher density caps are fodder; they are killed at the same per-body rate
 * scaled by fodderKillFactor and pay through the fodder XP bank. extraFodderShare scales how many of the extra slots are filled.
 */
export function simulateDensityEconomy(opts = {}) {
  const who = "simulateDensityEconomy";
  obj(who, "opts", opts);
  const PS = obj(who, "opts.progression", opts.progression);
  const duration = opts.durationSec === undefined ? 600 : pos(who, "durationSec", opts.durationSec);
  const dt = opts.dt === undefined ? 0.5 : pos(who, "dt", opts.dt);
  const collect = opts.collectRatio === undefined ? 0.7 : nonNeg(who, "collectRatio", opts.collectRatio);
  const killFactor = opts.fodderKillFactor === undefined ? 0.35 : nonNeg(who, "fodderKillFactor", opts.fodderKillFactor);
  const share = opts.extraFodderShare === undefined ? 1 : nonNeg(who, "extraFodderShare", opts.extraFodderShare);
  const base = PS.simulateProgression(opts.progressionConfig || {});
  const prog = PS.createProgression(opts.progressionConfig || {});
  const dir = createSwarmDirector(Object.assign({ seed: opts.seed === undefined ? 7 : opts.seed }, opts.director || {}));
  const steps = Math.round(duration / dt);
  let carry = 0, fodderCarry = 0, baseKills = 0, fodderKills = 0, baseXp = 0, fodderXp = 0, gems = 0;
  const timeline = [];
  for (let i = 1; i <= steps; i++) {
    const t = i * dt;
    prog.tick(dt);
    const p = prog.pacingNow();
    dir.setTime(prog.elapsedSec !== undefined ? prog.elapsedSec : t);
    const d = dir.table.densityAt(t);
    carry += (dt / p.spawnIntervalSec) * collect;
    const k = Math.floor(carry + EPS);
    carry -= k;
    for (let j = 0; j < k; j++) { baseKills++; const g = prog.xp.gemFor(p.xpValue); baseXp += g; gems++; }
    const extraBodies = Math.max(0, d.maxConcurrent - p.maxConcurrent) * share;
    const baseBodies = Math.max(1, p.maxConcurrent);
    fodderCarry += k * (extraBodies / baseBodies) * killFactor;
    const fk = Math.floor(fodderCarry + EPS);
    fodderCarry -= fk;
    for (let j = 0; j < fk; j++) { fodderKills++; const r = dir.fodderKilled(); fodderXp += r.dropXp; if (r.dropXp > 0) gems++; }
    if (i % Math.round(60 / dt) === 0) timeline.push({ t: round4(t), ringIndex: d.ringIndex, baseKills, fodderKills, baseXp, fodderXp, totalXp: baseXp + fodderXp });
  }
  const totalXp = baseXp + fodderXp;
  return {
    baselineXp: baseXp, fodderXp, totalXp, ratio: baseXp > 0 ? round4(totalXp / baseXp) : null,
    baseKills, fodderKills, gems, bankRemainder: dir.bank.remainder,
    baselineSummary: base.summary, timeline,
  };
}

export default {
  NAME, VERSION, STATUS, ROLES, THREAT_WEIGHTS, DEFAULT_DENSITY_RINGS, HIGH_DENSITY_PRESET, DEFAULT_LATE_CAP, HIGH_DENSITY_LATE_CAP,
  mulberry32, createDensityTable, createFodderXpBank, createSwarmDirector, simulateDensityEconomy,
};
