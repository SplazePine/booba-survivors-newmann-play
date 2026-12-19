// Progression System v1.1 (PROPOSED, not DONE). v1 foundation plus: per-upgrade diminishing:false, upgrade meta passthrough,
// fallback card, one-shot elite/boss events in tick(), pacing timeScale. (Per-hit opts.iframeSec already existed in v1.) Slow, deliberate progression for Survivors games:
// small integer HP pools, exact integer XP, pacing that starts at 0:00 and expands outward through rings,
// a bounded upgrade ledger, a unified controller with extension hooks, and a deterministic balance verifier.
// Pure ESM, zero dependencies, deterministic (no Math.random, no clock), every numeric input is checked.

export const NAME = "progression-system";
export const VERSION = "1.1.0-proposed";
export const COMPATIBLE_VERSIONS = Object.freeze(["1.0.0-proposed", "1.1.0-proposed"]);
export const STATUS = "PROPOSED";

export const HOOKS = Object.freeze(["onBeforeXp", "onLevelUp", "onBeforeDamage", "onHeal", "onRingChange", "onDraftPool", "metaModifiers"]);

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

/** Deterministic PRNG (mulberry32). Returns a function () -> [0, 1). */
export function mulberry32(seed) {
  whole("mulberry32", "seed", seed, 0);
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- defaults
export const DEFAULTS = Object.freeze({
  health: Object.freeze({ maxHp: 20, armor: 0, armorCap: 5, mitigationPerArmor: 0.1, maxMitigation: 0.4, iframeSec: 0.6, closeCallRatio: 0.25 }),
  xp: Object.freeze({ base: 8, linear: 5, quadratic: 0.5, maxLevel: 60, gemValues: Object.freeze([1, 3, 5, 10]) }),
  pacing: Object.freeze({
    rings: Object.freeze([
      Object.freeze({ id: "opening", name: "Ring 0 - Opening", startSec: 0, spawnIntervalSec: 2.4, maxConcurrent: 5, enemyHpScale: 1, enemyDamage: 2, unlockedKinds: Object.freeze(["imp"]), xpValue: 1, healDropChance: 0.02, eliteEverySec: 0, eliteDurationSec: 0, bossAtSec: null }),
      Object.freeze({ id: "first-pressure", name: "Ring 1 - First Pressure", startSec: 60, spawnIntervalSec: 1.8, maxConcurrent: 9, enemyHpScale: 1.15, enemyDamage: 2, unlockedKinds: Object.freeze(["imp", "shambler"]), xpValue: 1, healDropChance: 0.025, eliteEverySec: 0, eliteDurationSec: 0, bossAtSec: null }),
      Object.freeze({ id: "mixed-threat", name: "Ring 2 - Mixed Threat", startSec: 150, spawnIntervalSec: 1.35, maxConcurrent: 14, enemyHpScale: 1.35, enemyDamage: 3, unlockedKinds: Object.freeze(["imp", "shambler", "wisp"]), xpValue: 1, healDropChance: 0.03, eliteEverySec: 0, eliteDurationSec: 0, bossAtSec: null }),
      Object.freeze({ id: "elite-check", name: "Ring 3 - Elite Check", startSec: 270, spawnIntervalSec: 1.05, maxConcurrent: 20, enemyHpScale: 1.6, enemyDamage: 3, unlockedKinds: Object.freeze(["imp", "shambler", "wisp", "crawler"]), xpValue: 1, healDropChance: 0.035, eliteEverySec: 45, eliteDurationSec: 12, bossAtSec: null }),
      Object.freeze({ id: "swarm-squeeze", name: "Ring 4 - Swarm Squeeze", startSec: 390, spawnIntervalSec: 0.8, maxConcurrent: 28, enemyHpScale: 1.9, enemyDamage: 3, unlockedKinds: Object.freeze(["imp", "shambler", "wisp", "crawler", "gourd"]), xpValue: 3, healDropChance: 0.04, eliteEverySec: 40, eliteDurationSec: 12, bossAtSec: null }),
      Object.freeze({ id: "boss-gate", name: "Ring 5 - Boss Gate", startSec: 510, spawnIntervalSec: 0.7, maxConcurrent: 32, enemyHpScale: 2.2, enemyDamage: 4, unlockedKinds: Object.freeze(["imp", "shambler", "wisp", "crawler", "gourd"]), xpValue: 3, healDropChance: 0.04, eliteEverySec: 40, eliteDurationSec: 12, bossAtSec: 570 }),
    ]),
    levelScalePerLevel: 0.01,
  }),
  upgrades: Object.freeze({
    upgrades: Object.freeze([
      Object.freeze({ id: "power", name: "+1 Damage", stat: "damage", amount: 1, maxStacks: 5, minLevel: 1, minRing: 0, weight: 1 }),
      Object.freeze({ id: "vitality", name: "+2 Max HP", stat: "maxHp", amount: 2, maxStacks: 5, minLevel: 1, minRing: 0, weight: 1 }),
      Object.freeze({ id: "swift", name: "+8% Move Speed", stat: "moveSpeed", amount: 0.08, maxStacks: 4, minLevel: 1, minRing: 0, weight: 0.8 }),
      Object.freeze({ id: "focus", name: "-0.08s Cooldown", stat: "cooldown", amount: -0.08, maxStacks: 4, minLevel: 2, minRing: 0, weight: 0.9 }),
      Object.freeze({ id: "plating", name: "+1 Armor", stat: "armor", amount: 1, maxStacks: 3, minLevel: 2, minRing: 1, weight: 0.7 }),
      Object.freeze({ id: "magnet", name: "+12% Pickup Range", stat: "pickupRange", amount: 0.12, maxStacks: 3, minLevel: 1, minRing: 0, weight: 0.6 }),
      Object.freeze({ id: "recovery", name: "+1 Heal Amount", stat: "healAmount", amount: 1, maxStacks: 3, minLevel: 3, minRing: 2, weight: 0.6 }),
    ]),
    statCaps: Object.freeze({ damage: 5, maxHp: 10, moveSpeed: 0.32, cooldown: -0.32, armor: 3, pickupRange: 0.36, healAmount: 3 }),
    diminishing: 0.15,
    draftCount: 3,
    seed: 1,
  }),
  rules: Object.freeze({
    durationSec: 600, dt: 0.5, collectRatio: 0.7, hitsPerMinute: 1.5,
    minLevelGapSec: 15, maxLevelGapSec: 110, maxLevelsPerEvent: 1,
    minHitsToDie: 4, maxHitsToDie: 12,
    minMaxHp: 10, maxMaxHp: 60, maxLevel: 25,
  }),
});

// ---------------------------------------------------------------- health
/**
 * createHealth(opts?) -> health
 * opts: { maxHp=20, hp, armor=0, armorCap=5, mitigationPerArmor=0.1, maxMitigation=0.4, iframeSec=0.6, closeCallRatio=0.25 }
 * Small integer HP. Armor removes at most maxMitigation of a hit and every real hit deals at least 1.
 */
export function createHealth(opts = {}) {
  const who = "createHealth";
  obj(who, "opts", opts);
  const D = DEFAULTS.health;
  const cfg = {
    maxHp: opts.maxHp === undefined ? D.maxHp : whole(who, "maxHp", opts.maxHp, 1),
    armorCap: opts.armorCap === undefined ? D.armorCap : whole(who, "armorCap", opts.armorCap, 0),
    mitigationPerArmor: opts.mitigationPerArmor === undefined ? D.mitigationPerArmor : nonNeg(who, "mitigationPerArmor", opts.mitigationPerArmor),
    maxMitigation: opts.maxMitigation === undefined ? D.maxMitigation : nonNeg(who, "maxMitigation", opts.maxMitigation),
    iframeSec: opts.iframeSec === undefined ? D.iframeSec : nonNeg(who, "iframeSec", opts.iframeSec),
    closeCallRatio: opts.closeCallRatio === undefined ? D.closeCallRatio : nonNeg(who, "closeCallRatio", opts.closeCallRatio),
  };
  if (cfg.maxMitigation > 0.5) throw rangeErr(who, "maxMitigation", cfg.maxMitigation, "must be <= 0.5 so armor never trivializes hits");
  let maxHp = cfg.maxHp;
  let hp = opts.hp === undefined ? maxHp : whole(who, "hp", opts.hp, 0);
  if (hp > maxHp) throw rangeErr(who, "hp", hp, "must be <= maxHp");
  let armor = Math.min(opts.armor === undefined ? D.armor : whole(who, "armor", opts.armor, 0), cfg.armorCap);
  let iframeLeft = 0;
  const stats = { hitsTaken: 0, damageTaken: 0, blockedByIframes: 0, healed: 0, overhealWasted: 0, closeCalls: 0, deaths: 0 };

  function mitigation() { return Math.min(cfg.maxMitigation, armor * cfg.mitigationPerArmor); }
  function mitigated(amount) { return Math.max(1, Math.round(amount * (1 - mitigation()))); }
  function ratio() { return maxHp > 0 ? hp / maxHp : 0; }

  const api = {
    get hp() { return hp; },
    get maxHp() { return maxHp; },
    get armor() { return armor; },
    get alive() { return hp > 0; },
    get iframeLeft() { return round4(iframeLeft); },
    ratio,
    mitigation,
    /** Damage after armor for a raw hit (0 stays 0). */
    effectiveDamage(amount) { whole(who, "amount", amount, 0); return amount === 0 ? 0 : mitigated(amount); },
    /** Hits of this raw damage needed to die, from full HP (or fromHp). */
    hitsToDie(enemyDamage, fromHp) {
      whole(who, "enemyDamage", enemyDamage, 1);
      const start = fromHp === undefined ? maxHp : whole(who, "fromHp", fromHp, 0);
      return Math.ceil(start / mitigated(enemyDamage));
    },
    tick(dt) { nonNeg(who, "dt", dt); iframeLeft = Math.max(0, iframeLeft - dt); return api; },
    /**
     * damage(amount, opts?) -> { applied, dealt, blocked, hp, died, closeCall, reason }
     * opts.ignoreIframes skips the i-frame window. A hit during i-frames is blocked.
     */
    damage(amount, o = {}) {
      whole(who, "amount", amount, 0);
      obj(who, "opts", o);
      if (amount === 0 || hp <= 0) return { applied: false, dealt: 0, blocked: false, hp, died: hp <= 0, closeCall: false, reason: amount === 0 ? "zero" : "dead" };
      if (iframeLeft > 0 && o.ignoreIframes !== true) { stats.blockedByIframes++; return { applied: false, dealt: 0, blocked: true, hp, died: false, closeCall: false, reason: "iframes" }; }
      const dealt = Math.min(hp, mitigated(amount));
      hp -= dealt;
      stats.hitsTaken++; stats.damageTaken += dealt;
      iframeLeft = o.iframeSec === undefined ? cfg.iframeSec : nonNeg(who, "opts.iframeSec", o.iframeSec);
      const died = hp <= 0;
      if (died) stats.deaths++;
      const closeCall = !died && ratio() <= cfg.closeCallRatio;
      if (closeCall) stats.closeCalls++;
      return { applied: true, dealt, blocked: false, hp, died, closeCall, reason: null };
    },
    /** heal(amount) -> { healed, wasted, hp }. Exact; anything above max HP is wasted and counted. The dead cannot be healed. */
    heal(amount) {
      whole(who, "amount", amount, 0);
      if (hp <= 0) return { healed: 0, wasted: 0, hp, reason: "dead" };
      const healed = Math.min(maxHp - hp, amount);
      const wasted = amount - healed;
      hp += healed;
      stats.healed += healed; stats.overhealWasted += wasted;
      return { healed, wasted, hp, reason: null };
    },
    /** addMaxHp(delta, { healDelta=true }) -> { maxHp, hp, delta }. Whole numbers only; max HP never drops below 1. */
    addMaxHp(delta, o = {}) {
      num(who, "delta", delta);
      if (!Number.isInteger(delta)) throw rangeErr(who, "delta", delta, "must be a whole number");
      obj(who, "opts", o);
      const before = maxHp;
      maxHp = Math.max(1, maxHp + delta);
      const real = maxHp - before;
      if (real > 0 && o.healDelta !== false) hp += real;
      if (hp > maxHp) hp = maxHp;
      return { maxHp, hp, delta: real };
    },
    setArmor(v) { whole(who, "armor", v, 0); armor = Math.min(v, cfg.armorCap); return armor; },
    addArmor(delta) { num(who, "delta", delta); if (!Number.isInteger(delta)) throw rangeErr(who, "delta", delta, "must be a whole number"); return api.setArmor(Math.max(0, armor + delta)); },
    stats() { return Object.assign({}, stats); },
    snapshot() { return { hp, maxHp, armor, alive: hp > 0, ratio: round4(ratio()), mitigation: round4(mitigation()), iframeLeft: round4(iframeLeft), stats: Object.assign({}, stats) }; },
    serialize() { return { hp, maxHp, armor, iframeLeft: round4(iframeLeft), stats: Object.assign({}, stats) }; },
    hydrate(s) {
      obj(who, "state", s);
      maxHp = whole(who, "state.maxHp", s.maxHp, 1);
      hp = whole(who, "state.hp", s.hp, 0);
      if (hp > maxHp) throw rangeErr(who, "state.hp", hp, "must be <= maxHp");
      armor = Math.min(whole(who, "state.armor", s.armor, 0), cfg.armorCap);
      iframeLeft = nonNeg(who, "state.iframeLeft", s.iframeLeft);
      if (s.stats !== undefined) { obj(who, "state.stats", s.stats); for (const k of Object.keys(stats)) if (s.stats[k] !== undefined) stats[k] = whole(who, "state.stats." + k, s.stats[k], 0); }
      return api;
    },
  };
  return api;
}

// ---------------------------------------------------------------- xp
/**
 * createXp(opts?) -> xp
 * opts: { base=8, linear=5, quadratic=0.5, maxLevel=60, level, gemValues=[1,3,5,10] }
 * xpForLevel(L) = round(base + linear*(L-1) + quadratic*(L-1)^2): XP needed to go from level L to L+1.
 * Default curve: 8, 14, 20, 28, 36, 46, 56, 68 ...
 */
export function createXp(opts = {}) {
  const who = "createXp";
  obj(who, "opts", opts);
  const D = DEFAULTS.xp;
  const cfg = {
    base: opts.base === undefined ? D.base : pos(who, "base", opts.base),
    linear: opts.linear === undefined ? D.linear : nonNeg(who, "linear", opts.linear),
    quadratic: opts.quadratic === undefined ? D.quadratic : nonNeg(who, "quadratic", opts.quadratic),
    maxLevel: opts.maxLevel === undefined ? D.maxLevel : whole(who, "maxLevel", opts.maxLevel, 1),
  };
  const gems = opts.gemValues === undefined ? D.gemValues : opts.gemValues;
  if (!Array.isArray(gems) || gems.length === 0) throw new TypeError(who + ": gemValues must be a non-empty array");
  gems.forEach((g, i) => whole(who, "gemValues[" + i + "]", g, 1));
  let level = opts.level === undefined ? 1 : whole(who, "level", opts.level, 1);
  if (level > cfg.maxLevel) throw rangeErr(who, "level", level, "must be <= maxLevel");
  let xp = 0, totalXp = 0, gemsCollected = 0;

  function xpForLevel(L) {
    whole(who, "level", L, 1);
    const n = L - 1;
    return Math.max(1, Math.round(cfg.base + cfg.linear * n + cfg.quadratic * n * n));
  }

  const api = {
    get level() { return level; },
    get xp() { return xp; },
    get totalXp() { return totalXp; },
    get gemsCollected() { return gemsCollected; },
    xpForLevel,
    gemValues() { return gems.slice(); },
    /** Nearest gem denomination for a raw XP value (ties go to the smaller gem). */
    gemFor(value) {
      whole(who, "value", value, 0);
      let best = gems[0];
      for (const g of gems) if (Math.abs(g - value) < Math.abs(best - value)) best = g;
      return best;
    },
    xpToNext() { return level >= cfg.maxLevel ? 0 : Math.max(0, xpForLevel(level) - xp); },
    /** progress() -> 0..1 through the current level. */
    progress() { if (level >= cfg.maxLevel) return 1; return Math.min(1, xp / xpForLevel(level)); },
    /**
     * gain(amount) -> { gained, levelUps: [{ level, atTotalXp, overflow }], level, xp, xpToNext }
     * Overflow carries into the next level exactly.
     */
    gain(amount) {
      whole(who, "amount", amount, 0);
      const levelUps = [];
      if (level >= cfg.maxLevel) return { gained: 0, levelUps, level, xp, xpToNext: 0 };
      xp += amount; totalXp += amount;
      let guard = 0;
      while (level < cfg.maxLevel && xp >= xpForLevel(level)) {
        xp -= xpForLevel(level);
        level++;
        levelUps.push({ level, atTotalXp: totalXp - xp, overflow: xp });
        if (++guard > 10000) throw new RangeError(who + ": too many level-ups from one gain");
      }
      if (level >= cfg.maxLevel) xp = 0;
      return { gained: amount, levelUps, level, xp, xpToNext: api.xpToNext() };
    },
    collectGem(value) { whole(who, "value", value, 0); gemsCollected++; const r = api.gain(value); r.gem = value; return r; },
    snapshot() { return { level, xp, xpToNext: api.xpToNext(), needed: level >= cfg.maxLevel ? 0 : xpForLevel(level), progress: round4(api.progress()), totalXp, gemsCollected }; },
    serialize() { return { level, xp, totalXp, gemsCollected }; },
    hydrate(s) {
      obj(who, "state", s);
      level = whole(who, "state.level", s.level, 1);
      if (level > cfg.maxLevel) throw rangeErr(who, "state.level", level, "must be <= maxLevel");
      xp = whole(who, "state.xp", s.xp, 0);
      totalXp = whole(who, "state.totalXp", s.totalXp, 0);
      gemsCollected = whole(who, "state.gemsCollected", s.gemsCollected, 0);
      return api;
    },
  };
  return api;
}

// ---------------------------------------------------------------- pacing
/**
 * createPacing(opts?) -> pacing
 * opts: { rings=[...default 6 rings...], levelScalePerLevel=0.01 }
 * Ring: { id, name, startSec, spawnIntervalSec, maxConcurrent, enemyHpScale, enemyDamage, unlockedKinds, xpValue, healDropChance, eliteEverySec, eliteDurationSec, bossAtSec }
 * Rings must start at 0:00 and move strictly forward; later rings may not be easier, and unlocked kinds only expand.
 */
export function createPacing(opts = {}) {
  const who = "createPacing";
  obj(who, "opts", opts);
  const src = opts.rings === undefined ? DEFAULTS.pacing.rings : opts.rings;
  if (!Array.isArray(src) || src.length === 0) throw new TypeError(who + ": rings must be a non-empty array");
  const levelScale = opts.levelScalePerLevel === undefined ? DEFAULTS.pacing.levelScalePerLevel : nonNeg(who, "levelScalePerLevel", opts.levelScalePerLevel);
  const timeScale = opts.timeScale === undefined ? 1 : pos(who, "timeScale", opts.timeScale);
  const rings = src.map((r, i) => {
    obj(who, "rings[" + i + "]", r);
    const f = "rings[" + i + "].";
    if (!Array.isArray(r.unlockedKinds) || r.unlockedKinds.length === 0) throw new TypeError(who + ": " + f + "unlockedKinds must be a non-empty array");
    const ring = {
      id: str(who, f + "id", r.id),
      name: r.name === undefined ? r.id : str(who, f + "name", r.name),
      index: i,
      startSec: nonNeg(who, f + "startSec", r.startSec),
      spawnIntervalSec: pos(who, f + "spawnIntervalSec", r.spawnIntervalSec),
      maxConcurrent: whole(who, f + "maxConcurrent", r.maxConcurrent, 1),
      enemyHpScale: pos(who, f + "enemyHpScale", r.enemyHpScale),
      enemyDamage: whole(who, f + "enemyDamage", r.enemyDamage, 1),
      unlockedKinds: r.unlockedKinds.map((k, j) => str(who, f + "unlockedKinds[" + j + "]", k)),
      xpValue: whole(who, f + "xpValue", r.xpValue, 1),
      healDropChance: nonNeg(who, f + "healDropChance", r.healDropChance === undefined ? 0 : r.healDropChance),
      eliteEverySec: nonNeg(who, f + "eliteEverySec", r.eliteEverySec === undefined ? 0 : r.eliteEverySec),
      eliteDurationSec: nonNeg(who, f + "eliteDurationSec", r.eliteDurationSec === undefined ? 0 : r.eliteDurationSec),
      bossAtSec: r.bossAtSec === undefined || r.bossAtSec === null ? null : nonNeg(who, f + "bossAtSec", r.bossAtSec),
    };
    if (ring.healDropChance > 1) throw rangeErr(who, f + "healDropChance", ring.healDropChance, "must be <= 1");
    if (ring.bossAtSec !== null && ring.bossAtSec < ring.startSec) throw rangeErr(who, f + "bossAtSec", ring.bossAtSec, "must be >= startSec");
    return Object.freeze(ring);
  });
  if (rings[0].startSec !== 0) throw rangeErr(who, "rings[0].startSec", rings[0].startSec, "must be 0 (progression starts from the beginning)");
  for (let i = 1; i < rings.length; i++) {
    const a = rings[i - 1], b = rings[i];
    if (!(b.startSec > a.startSec)) throw rangeErr(who, "rings[" + i + "].startSec", b.startSec, "must be after rings[" + (i - 1) + "].startSec");
    if (b.spawnIntervalSec > a.spawnIntervalSec) throw rangeErr(who, "rings[" + i + "].spawnIntervalSec", b.spawnIntervalSec, "must be <= previous ring (no easier later ring)");
    if (b.maxConcurrent < a.maxConcurrent) throw rangeErr(who, "rings[" + i + "].maxConcurrent", b.maxConcurrent, "must be >= previous ring");
    if (b.enemyHpScale < a.enemyHpScale) throw rangeErr(who, "rings[" + i + "].enemyHpScale", b.enemyHpScale, "must be >= previous ring");
    if (b.enemyDamage < a.enemyDamage) throw rangeErr(who, "rings[" + i + "].enemyDamage", b.enemyDamage, "must be >= previous ring");
    for (const k of a.unlockedKinds) if (!b.unlockedKinds.includes(k)) throw new RangeError(who + ": rings[" + i + "].unlockedKinds drops " + k + " (unlocks only expand outward)");
  }
  // All elite/boss beat starts in design seconds, in time order: [{ key, type, ringIndex, ring, atDesign, beat }]
  function beatList(untilDesign) {
    const out = [];
    for (const r of rings) {
      const ringEnd = r.index + 1 < rings.length ? rings[r.index + 1].startSec : Infinity;
      if (r.eliteEverySec > 0) {
        for (let k = 1; ; k++) {
          const at = r.startSec + k * r.eliteEverySec;
          if (at > untilDesign || at >= ringEnd) break;
          out.push({ key: "elite:" + r.index + ":" + k, type: "elite", ringIndex: r.index, ring: r.id, atDesign: at, beat: k, durationSec: r.eliteDurationSec });
          if (k > 100000) break;
        }
      }
      if (r.bossAtSec !== null && r.bossAtSec <= untilDesign) out.push({ key: "boss:" + r.index, type: "boss", ringIndex: r.index, ring: r.id, atDesign: r.bossAtSec, beat: 1, durationSec: null });
    }
    out.sort((a, b) => a.atDesign - b.atDesign || a.ringIndex - b.ringIndex);
    return out;
  }
  let current = 0;

  const design = (t) => t * timeScale;
  function ringIndexAt(t) { t = design(t); let i = 0; for (let k = 1; k < rings.length; k++) if (t >= rings[k].startSec) i = k; return i; }

  const api = {
    rings() { return rings.map((r) => clone(r)); },
    get timeScale() { return timeScale; },
    /** Beats (elite/boss) whose start lies in (fromSec, toSec] of real elapsed time. */
    beatsBetween(fromSec, toSec) {
      nonNeg(who, "fromSec", fromSec); nonNeg(who, "toSec", toSec);
      return beatList(design(toSec)).filter((b) => b.atDesign > design(fromSec) + 1e-9).map((b) => ({ key: b.key, type: b.type, ringIndex: b.ringIndex, ring: b.ring, beat: b.beat, atSec: round4(b.atDesign / timeScale), designSec: b.atDesign, durationSec: b.durationSec }));
    },
    /** Beat keys that started at or before real elapsed time t (used when loading a v1 save without beat tracking). */
    beatsUpTo(t) { nonNeg(who, "t", t); return beatList(design(t)).map((b) => b.key); },
    ringIndexAt,
    /**
     * pacingAt(elapsedSec, playerLevel=1) -> waveSpawner-compatible tuning for this moment:
     * { ring, ringIndex, enemyHpScale, enemyDamage, spawnIntervalSec, interval, maxConcurrent, maxActive, unlockedKinds, xpValue, healDropChance, isEliteBeat, isBossBeat, ... }
     */
    pacingAt(elapsedSec, playerLevel = 1) {
      nonNeg(who, "elapsedSec", elapsedSec);
      whole(who, "playerLevel", playerLevel, 1);
      const i = ringIndexAt(elapsedSec);
      const r = rings[i];
      const end = i + 1 < rings.length ? rings[i + 1].startSec : null;
      const lvl = 1 + levelScale * (playerLevel - 1);
      const dts = design(elapsedSec);
      const into = dts - r.startSec;
      const isEliteBeat = r.eliteEverySec > 0 && into >= r.eliteEverySec && ((into - r.eliteEverySec) % r.eliteEverySec) < r.eliteDurationSec;
      const isBossBeat = r.bossAtSec !== null && dts >= r.bossAtSec;
      return {
        ring: r.id, ringName: r.name, ringIndex: i, ringStartSec: round4(r.startSec / timeScale), ringEndSec: end === null ? null : round4(end / timeScale),
        ringProgress: end === null ? 1 : round4(Math.min(1, into / (end - r.startSec))),
        enemyHpScale: round4(r.enemyHpScale * lvl), enemyDamage: r.enemyDamage,
        spawnIntervalSec: r.spawnIntervalSec, interval: r.spawnIntervalSec,
        maxConcurrent: r.maxConcurrent, maxActive: r.maxConcurrent,
        unlockedKinds: r.unlockedKinds.slice(), xpValue: r.xpValue, healDropChance: r.healDropChance,
        isEliteBeat, isBossBeat, timeScale,
      };
    },
    /** Tracks ring changes over time; returns { changed, from, to, pacing }. */
    update(elapsedSec, playerLevel = 1) {
      const p = api.pacingAt(elapsedSec, playerLevel);
      const from = current;
      current = p.ringIndex;
      return { changed: current !== from, from, to: current, pacing: p };
    },
    get ringIndex() { return current; },
    serialize() { return { ringIndex: current }; },
    hydrate(s) { obj(who, "state", s); current = whole(who, "state.ringIndex", s.ringIndex, 0); if (current >= rings.length) throw rangeErr(who, "state.ringIndex", current, "must be < ring count"); return api; },
  };
  return api;
}

// ---------------------------------------------------------------- upgrades
/**
 * createUpgradeLedger(opts?) -> ledger
 * Upgrade: { id, name, stat, amount, maxStacks, minLevel=1, minRing=0, weight=1, diminishing=true, meta }
 *   diminishing:false keeps every stack at the full amount (discrete weapon tiers stay whole numbers).
 *   meta: optional object passed through unchanged (cloned) to definitions(), draft() results and apply() results.
 * opts: { upgrades, statCaps, diminishing=0.15, seed=1, fallbackCard }
 *   fallbackCard: { id, name|label, stat="heal", amount, meta } offered (repeatably) when fewer than count normal upgrades remain.
 * Stack k of an upgrade gives amount / (1 + diminishing*(k-1)); the stat total is clamped to statCaps[stat].
 */
export function createUpgradeLedger(opts = {}) {
  const who = "createUpgradeLedger";
  obj(who, "opts", opts);
  const D = DEFAULTS.upgrades;
  const src = opts.upgrades === undefined ? D.upgrades : opts.upgrades;
  if (!Array.isArray(src) || src.length === 0) throw new TypeError(who + ": upgrades must be a non-empty array");
  const diminishing = opts.diminishing === undefined ? D.diminishing : nonNeg(who, "diminishing", opts.diminishing);
  const capsSrc = opts.statCaps === undefined ? D.statCaps : obj(who, "statCaps", opts.statCaps);
  const caps = {};
  for (const k of Object.keys(capsSrc)) caps[k] = num(who, "statCaps." + k, capsSrc[k]);
  const seed = opts.seed === undefined ? D.seed : whole(who, "seed", opts.seed, 0);
  const ids = new Set();
  const defs = src.map((u, i) => {
    obj(who, "upgrades[" + i + "]", u);
    const f = "upgrades[" + i + "].";
    const d = {
      id: str(who, f + "id", u.id),
      name: u.name === undefined ? u.id : str(who, f + "name", u.name),
      stat: str(who, f + "stat", u.stat),
      amount: num(who, f + "amount", u.amount),
      maxStacks: whole(who, f + "maxStacks", u.maxStacks, 1),
      minLevel: u.minLevel === undefined ? 1 : whole(who, f + "minLevel", u.minLevel, 1),
      minRing: u.minRing === undefined ? 0 : whole(who, f + "minRing", u.minRing, 0),
      weight: u.weight === undefined ? 1 : pos(who, f + "weight", u.weight),
      diminishing: u.diminishing === undefined ? true : u.diminishing,
    };
    if (typeof d.diminishing !== "boolean") throw new TypeError(who + ": " + f + "diminishing must be true or false");
    if (u.meta !== undefined) d.meta = clone(obj(who, f + "meta", u.meta));
    if (d.amount === 0) throw rangeErr(who, f + "amount", d.amount, "must not be 0");
    if (ids.has(d.id)) throw new RangeError(who + ": duplicate upgrade id " + d.id);
    ids.add(d.id);
    return Object.freeze(d);
  });
  let fallback = null;
  if (opts.fallbackCard !== undefined && opts.fallbackCard !== null) {
    const fb = obj(who, "fallbackCard", opts.fallbackCard);
    fallback = { id: str(who, "fallbackCard.id", fb.id), name: fb.name !== undefined ? str(who, "fallbackCard.name", fb.name) : (fb.label !== undefined ? str(who, "fallbackCard.label", fb.label) : fb.id), stat: fb.stat === undefined ? "heal" : str(who, "fallbackCard.stat", fb.stat), amount: fb.amount === undefined ? 0 : num(who, "fallbackCard.amount", fb.amount), fallback: true };
    if (fb.meta !== undefined) fallback.meta = clone(obj(who, "fallbackCard.meta", fb.meta));
    if (ids.has(fallback.id)) throw new RangeError(who + ": fallbackCard id " + fallback.id + " is already an upgrade id");
    Object.freeze(fallback);
  }
  let fallbackPicks = 0;
  let stacks = {};
  let stream = mulberry32(seed);

  const stackOf = (id) => stacks[id] || 0;
  function clampCap(t, cap) { return cap >= 0 ? Math.min(t, cap) : Math.max(t, cap); }
  function statTotal(stat, st) {
    let t = 0;
    for (const d of defs) {
      if (d.stat !== stat) continue;
      const n = st[d.id] || 0;
      for (let k = 1; k <= n; k++) t += d.diminishing ? d.amount / (1 + diminishing * (k - 1)) : d.amount;
    }
    if (caps[stat] !== undefined) t = clampCap(t, caps[stat]);
    return round4(t);
  }
  function statsOf(st) { const o = {}; for (const d of defs) o[d.stat] = statTotal(d.stat, st); return o; }
  function eligible(ctx) {
    const level = ctx.level === undefined ? 1 : whole(who, "ctx.level", ctx.level, 1);
    const ring = ctx.ringIndex === undefined ? 0 : whole(who, "ctx.ringIndex", ctx.ringIndex, 0);
    const totals = statsOf(stacks);
    return defs.filter((d) => {
      if (stackOf(d.id) >= d.maxStacks || level < d.minLevel || ring < d.minRing) return false;
      if (caps[d.stat] !== undefined && totals[d.stat] === caps[d.stat]) return false;
      return true;
    });
  }
  const find = (id) => defs.find((x) => x.id === id);
  function fallbackCardOf(fb) {
    const c = { id: str(who, "fallback.id", fb.id), name: fb.name !== undefined ? fb.name : (fb.label !== undefined ? fb.label : fb.id), stat: fb.stat === undefined ? "heal" : fb.stat, gain: fb.amount === undefined ? 0 : fb.amount, stacks: 0, maxStacks: null, fallback: true };
    if (fb.meta !== undefined) c.meta = clone(fb.meta);
    return c;
  }
  function isFallbackId(id, ctx) { return (fallback && id === fallback.id) || (ctx && isObj(ctx.fallback) && id === ctx.fallback.id); }

  const api = {
    definitions() { return defs.map((d) => clone(d)); },
    fallbackCard() { return fallback ? clone(fallback) : null; },
    get fallbackPicks() { return fallbackPicks; },
    /** inspect(id) -> cloned definition (with meta) or the fallback card. */
    inspect(id) { if (fallback && id === fallback.id) return clone(fallback); const d = find(id); if (!d) throw new RangeError(who + ": unknown upgrade " + show(id)); return clone(d); },
    stacks() { return Object.assign({}, stacks); },
    stackOf,
    stats() { return statsOf(stacks); },
    eligible(ctx = {}) { obj(who, "ctx", ctx); return eligible(ctx).map((d) => d.id); },
    /** Change the next stack of id would make to its stat (after diminishing returns and caps). */
    nextGain(id) {
      const d = find(id);
      if (!d) throw new RangeError(who + ": unknown upgrade " + show(id));
      const before = statTotal(d.stat, stacks);
      const st = Object.assign({}, stacks); st[id] = stackOf(id) + 1;
      return round4(statTotal(d.stat, st) - before);
    },
    /**
     * draft(count=3, rng?, ctx?) -> [{ id, name, stat, gain, stacks, maxStacks }]
     * rng: a function () -> [0,1), a whole-number seed, or omitted (the ledger's own seeded stream). Deterministic, no repeats.
     * ctx: { level, ringIndex, pool } - pool (array of upgrade defs) overrides eligibility, used by onDraftPool hooks.
     */
    draft(count = D.draftCount, rng, ctx = {}) {
      whole(who, "count", count, 0);
      obj(who, "ctx", ctx);
      let r;
      if (rng === undefined) r = stream;
      else if (typeof rng === "function") r = rng;
      else r = mulberry32(whole(who, "rng", rng, 0));
      let pool;
      let poolFallback;
      if (ctx.pool !== undefined) {
        if (!Array.isArray(ctx.pool)) throw new TypeError(who + ": ctx.pool must be an array");
        const raw = ctx.pool.slice();
        poolFallback = undefined;
        const kept = [];
        for (const p of raw) {
          const pid = isObj(p) ? p.id : p;
          if (fallback && pid === fallback.id) { poolFallback = fallback; continue; }
          if (isObj(p) && p.fallback === true && !find(pid)) { poolFallback = p; continue; }
          kept.push(p);
        }
        pool = kept.map((p) => { const d = find(isObj(p) ? p.id : p); if (!d) throw new RangeError(who + ": ctx.pool has unknown upgrade " + show(isObj(p) ? p.id : p)); return d; });
        pool = pool.filter((d) => eligible(ctx).includes(d));
      } else pool = eligible(ctx);
      pool = pool.slice();
      if (poolFallback !== undefined && ctx.fallback === undefined) ctx = Object.assign({}, ctx, { fallback: poolFallback });
      const out = [];
      while (out.length < count && pool.length) {
        let total = 0; for (const d of pool) total += d.weight;
        let v = num(who, "rng()", r()) * total, idx = pool.length - 1;
        for (let k = 0; k < pool.length; k++) { if (v < pool[k].weight) { idx = k; break; } v -= pool[k].weight; }
        const d = pool[idx];
        pool.splice(idx, 1);
        const card = { id: d.id, name: d.name, stat: d.stat, gain: api.nextGain(d.id), stacks: stackOf(d.id), maxStacks: d.maxStacks };
        if (d.meta !== undefined) card.meta = clone(d.meta);
        out.push(card);
      }
      const fb = ctx.fallback !== undefined ? ctx.fallback : fallback;
      while (fb && out.length < count) out.push(fallbackCardOf(fb));
      return out;
    },
    /** apply(id, ctx?) -> { id, stat, before, after, gain, stacks }. Refuses locked, maxed or capped upgrades. */
    apply(id, ctx = {}) {
      obj(who, "ctx", ctx);
      if (isFallbackId(id, ctx) && !find(id)) {
        const fb = fallback && id === fallback.id ? fallback : ctx.fallback;
        fallbackPicks++;
        const res = { id, stat: fb.stat === undefined ? "heal" : fb.stat, before: 0, after: 0, gain: fb.amount === undefined ? 0 : fb.amount, stacks: 0, fallback: true, fallbackPicks };
        if (fb.meta !== undefined) res.meta = clone(fb.meta);
        return res;
      }
      const d = find(id);
      if (!d) throw new RangeError(who + ": unknown upgrade " + show(id));
      if (!eligible(ctx).includes(d)) throw new RangeError(who + ": upgrade " + id + " is not available (locked, maxed or stat capped)");
      const before = statTotal(d.stat, stacks);
      stacks[id] = stackOf(id) + 1;
      const after = statTotal(d.stat, stacks);
      const res = { id, stat: d.stat, before, after, gain: round4(after - before), stacks: stacks[id] };
      if (d.meta !== undefined) res.meta = clone(d.meta);
      return res;
    },
    serialize() { return fallback ? { stacks: Object.assign({}, stacks), fallbackPicks } : { stacks: Object.assign({}, stacks) }; },
    hydrate(s) {
      obj(who, "state", s);
      obj(who, "state.stacks", s.stacks);
      const next = {};
      for (const k of Object.keys(s.stacks)) {
        const d = find(k);
        if (!d) throw new RangeError(who + ": state.stacks has unknown upgrade " + k);
        next[k] = whole(who, "state.stacks." + k, s.stacks[k], 0);
        if (next[k] > d.maxStacks) throw rangeErr(who, "state.stacks." + k, next[k], "must be <= maxStacks " + d.maxStacks);
      }
      stacks = next;
      if (s.fallbackPicks !== undefined) fallbackPicks = whole(who, "state.fallbackPicks", s.fallbackPicks, 0);
      return api;
    },
    resetStream(s) { stream = mulberry32(s === undefined ? seed : whole(who, "seed", s, 0)); return api; },
  };
  return api;
}

// ---------------------------------------------------------------- controller
/**
 * createProgression(config?) -> progression
 * config: { health, xp, pacing, upgrades, healAmount=2 }
 * Composes health, xp, pacing and upgrades. Plugins added with use(plugin) can hook:
 *   onBeforeXp({ amount, source }) -> amount | { amount }        change incoming XP
 *   onLevelUp(record)                                             observe a level-up
 *   onBeforeDamage({ amount, opts, hp, maxHp }) -> amount | { amount }
 *   onHeal({ amount, hp, maxHp }) -> amount | { amount }
 *   onRingChange({ from, to, elapsedSec, pacing })                observe a ring change
 *   onDraftPool({ pool, level, ringIndex }) -> pool               filter/extend the draft pool (array of ids or defs)
 *   metaModifiers({ stats }) -> stats                             adjust upgrade stat totals (meta-progression)
 */
export function createProgression(config = {}) {
  const who = "createProgression";
  obj(who, "config", config);
  const health = createHealth(config.health || {});
  const xp = createXp(config.xp || {});
  const pacing = createPacing(config.pacing || {});
  const upgrades = createUpgradeLedger(config.upgrades || {});
  const baseHeal = config.healAmount === undefined ? 2 : whole(who, "healAmount", config.healAmount, 0);
  let elapsed = 0;
  let firedBeats = new Set();
  let pendingLevels = 0;
  const levelLog = [];
  const plugins = [];

  function hookAmount(name, ctx) {
    let amount = ctx.amount;
    for (const p of plugins) {
      if (typeof p[name] !== "function") continue;
      const out = p[name](Object.assign({}, ctx, { amount }));
      if (out === undefined) continue;
      const v = isObj(out) ? out.amount : out;
      amount = whole(who, "plugin " + (p.name || "?") + " " + name + " result", v, 0);
    }
    return amount;
  }
  function notify(name, payload) { for (const p of plugins) if (typeof p[name] === "function") p[name](clone(payload)); }

  function metaStats() {
    let stats = upgrades.stats();
    for (const p of plugins) {
      if (typeof p.metaModifiers !== "function") continue;
      const out = p.metaModifiers({ stats: clone(stats) });
      if (out === undefined) continue;
      obj(who, "plugin metaModifiers result", out);
      for (const k of Object.keys(out)) num(who, "plugin metaModifiers result." + k, out[k]);
      stats = Object.assign({}, stats, out);
    }
    return stats;
  }

  function syncStats(before) {
    const now = metaStats();
    const dHp = Math.round((now.maxHp || 0) - (before.maxHp || 0));
    if (dHp !== 0) health.addMaxHp(dHp);
    const dArmor = Math.round((now.armor || 0) - (before.armor || 0));
    if (dArmor !== 0) health.addArmor(dArmor);
  }

  const api = {
    health, xp, pacing, upgrades,
    get elapsedSec() { return round4(elapsed); },
    get pendingLevels() { return pendingLevels; },
    levelLog() { return levelLog.map((r) => clone(r)); },
    firedBeats() { return Array.from(firedBeats); },
    plugins() { return plugins.map((p) => p.name || "anonymous"); },
    stats() { return metaStats(); },

    /** use(plugin) -> progression. plugin is an object with optional name and any of HOOKS. */
    use(plugin) {
      obj(who, "plugin", plugin);
      for (const k of Object.keys(plugin)) {
        if (k === "name") continue;
        if (!HOOKS.includes(k)) throw new RangeError(who + ": plugin has unknown hook " + k + " (known: " + HOOKS.join(", ") + ")");
        if (typeof plugin[k] !== "function") throw new TypeError(who + ": plugin hook " + k + " must be a function");
      }
      const before = metaStats();
      plugins.push(plugin);
      syncStats(before);
      return api;
    },

    /** tick(dt) advances time, i-frames and rings. Returns { elapsedSec, ringChanged, ringIndex, pacing, events }. */
    tick(dt) {
      nonNeg(who, "dt", dt);
      elapsed += dt;
      health.tick(dt);
      const u = pacing.update(elapsed, xp.level);
      const events = [];
      if (u.changed) { const ev = { type: "ring", from: u.from, to: u.to, ringIndex: u.to, ring: u.pacing.ring, t: round4(elapsed), elapsedSec: round4(elapsed), pacing: u.pacing }; events.push(ev); notify("onRingChange", ev); }
      for (const b of pacing.beatsBetween(Math.max(0, elapsed - dt), elapsed)) {
        if (firedBeats.has(b.key)) continue;
        firedBeats.add(b.key);
        events.push({ type: b.type, key: b.key, ringIndex: b.ringIndex, ring: b.ring, beat: b.beat, t: b.atSec, elapsedSec: round4(elapsed), durationSec: b.durationSec });
      }
      events.sort((a, b) => a.t - b.t || (a.type === "ring" ? -1 : 1));
      return { elapsedSec: round4(elapsed), ringChanged: u.changed, ringIndex: u.to, pacing: u.pacing, events };
    },

    pacingNow() { return pacing.pacingAt(elapsed, xp.level); },

    /** gainXp(amount, source?) -> { gained, levelUps, level, xp, xpToNext, pendingLevels } */
    gainXp(amount, source = "gem") {
      whole(who, "amount", amount, 0);
      const adj = hookAmount("onBeforeXp", { amount, source, level: xp.level, elapsedSec: round4(elapsed) });
      const r = xp.gain(adj);
      for (const lu of r.levelUps) {
        const rec = { level: lu.level, atSec: round4(elapsed), atTotalXp: lu.atTotalXp, overflow: lu.overflow, ringIndex: pacing.ringIndexAt(elapsed) };
        levelLog.push(rec); pendingLevels++;
        notify("onLevelUp", rec);
      }
      return Object.assign({}, r, { pendingLevels });
    },
    collectGem(value) { whole(who, "value", value, 0); return api.gainXp(value, "gem"); },

    /** takeDamage(amount, opts?) -> health damage result (after onBeforeDamage hooks). */
    takeDamage(amount, o = {}) {
      whole(who, "amount", amount, 0);
      obj(who, "opts", o);
      const adj = hookAmount("onBeforeDamage", { amount, opts: o, hp: health.hp, maxHp: health.maxHp });
      return health.damage(adj, o);
    },
    /** heal(amount) -> health heal result (after onHeal hooks). */
    heal(amount) {
      whole(who, "amount", amount, 0);
      const adj = hookAmount("onHeal", { amount, hp: health.hp, maxHp: health.maxHp });
      return health.heal(adj);
    },
    /** Heal pickup using base healAmount plus upgrade healAmount. */
    healPickup(bonus = 0) { whole(who, "bonus", bonus, 0); const s = metaStats(); return api.heal(baseHeal + Math.max(0, Math.round(s.healAmount || 0)) + bonus); },

    /** draftUpgrades(count=3, rng?) -> draft choices for the current level and ring. */
    draftUpgrades(count = DEFAULTS.upgrades.draftCount, rng) {
      whole(who, "count", count, 0);
      const ctx = { level: xp.level, ringIndex: pacing.ringIndex };
      let pool = upgrades.eligible(ctx).map((id) => upgrades.definitions().find((d) => d.id === id));
      for (const p of plugins) {
        if (typeof p.onDraftPool !== "function") continue;
        const out = p.onDraftPool({ pool: clone(pool), level: ctx.level, ringIndex: ctx.ringIndex });
        if (out === undefined) continue;
        if (!Array.isArray(out)) throw new TypeError(who + ": plugin onDraftPool must return an array");
        pool = out;
      }
      const dctx = Object.assign({}, ctx, { pool });
      return upgrades.draft(count, rng, dctx);
    },

    /** applyUpgrade(id) -> ledger result; applies max HP / armor changes to health and consumes one pending level-up. */
    applyUpgrade(id) {
      const before = metaStats();
      const r = upgrades.apply(id, { level: xp.level, ringIndex: pacing.ringIndex });
      let healed = null;
      if (r.fallback && r.stat === "heal") healed = api.heal(Math.max(0, Math.round(r.gain)));
      else syncStats(before);
      if (pendingLevels > 0) pendingLevels--;
      return Object.assign({}, r, { pendingLevels, hp: health.hp, maxHp: health.maxHp, healed });
    },

    hitsToDie(enemyDamage) { return health.hitsToDie(enemyDamage === undefined ? api.pacingNow().enemyDamage : enemyDamage); },

    snapshot() {
      const p = api.pacingNow();
      return {
        elapsedSec: round4(elapsed), ring: p.ring, ringIndex: p.ringIndex,
        health: health.snapshot(), xp: xp.snapshot(), pendingLevels,
        hitsToDie: health.hitsToDie(p.enemyDamage), pacing: p,
        upgrades: upgrades.stacks(), stats: metaStats(), plugins: api.plugins(),
      };
    },
    /** serialize() -> plain JSON-safe object (store it with Save System v1: SAVE.write("progression", prog.serialize())). */
    serialize() {
      return { version: VERSION, elapsedSec: round4(elapsed), firedBeats: Array.from(firedBeats), pendingLevels, levelLog: levelLog.map((r) => clone(r)), health: health.serialize(), xp: xp.serialize(), pacing: pacing.serialize(), upgrades: upgrades.serialize() };
    },
    hydrate(s) {
      obj(who, "state", s);
      if (s.version !== undefined && !COMPATIBLE_VERSIONS.includes(s.version)) throw new RangeError(who + ": state.version is " + show(s.version) + " (expected " + COMPATIBLE_VERSIONS.join(" or ") + ")");
      health.hydrate(s.health); xp.hydrate(s.xp); pacing.hydrate(s.pacing); upgrades.hydrate(s.upgrades);
      elapsed = nonNeg(who, "state.elapsedSec", s.elapsedSec);
      if (s.firedBeats === undefined) firedBeats = new Set(pacing.beatsUpTo(elapsed));
      else {
        if (!Array.isArray(s.firedBeats)) throw new TypeError(who + ": state.firedBeats must be an array");
        firedBeats = new Set(s.firedBeats.map((k) => str(who, "state.firedBeats[]", k)));
      }
      pendingLevels = whole(who, "state.pendingLevels", s.pendingLevels, 0);
      if (!Array.isArray(s.levelLog)) throw new TypeError(who + ": state.levelLog must be an array");
      levelLog.length = 0;
      for (const r of s.levelLog) levelLog.push(clone(obj(who, "state.levelLog[]", r)));
      return api;
    },
  };
  return api;
}

// ---------------------------------------------------------------- simulation + verifier
function rulesOf(rules) {
  const who = "progression rules";
  obj(who, "rules", rules || {});
  const R = Object.assign({}, DEFAULTS.rules, rules || {});
  pos(who, "durationSec", R.durationSec); pos(who, "dt", R.dt);
  nonNeg(who, "collectRatio", R.collectRatio); nonNeg(who, "hitsPerMinute", R.hitsPerMinute);
  return R;
}

/**
 * simulateProgression(config?, opts?) -> { timeline, minutes, levelUps, ringChanges, summary }
 * Deterministic reference player: collects collectRatio of spawns as kills, picks up every gem, takes hitsPerMinute
 * hits per minute (spread evenly), picks up heal drops, and on each level-up drafts 3 and picks the first choice.
 * opts: rules overrides plus { plusOneXpPerGem, plusOneMaxHp, policy(choices, prog), seed }.
 */
export function simulateProgression(config = {}, opts = {}) {
  const who = "simulateProgression";
  obj(who, "config", config);
  obj(who, "opts", opts);
  const R = rulesOf(opts.rules || {});
  const cfg = clone(config);
  if (opts.plusOneMaxHp) { cfg.health = Object.assign({}, cfg.health || {}); cfg.health.maxHp = (cfg.health.maxHp === undefined ? DEFAULTS.health.maxHp : cfg.health.maxHp) + 1; }
  const prog = createProgression(cfg);
  if (Array.isArray(opts.plugins)) for (const p of opts.plugins) prog.use(p);
  const dt = R.dt;
  const steps = Math.round(R.durationSec / dt);
  const timeline = [];
  const levelUps = [];
  const ringChanges = [];
  const hitEvery = R.hitsPerMinute > 0 ? 60 / R.hitsPerMinute : Infinity;
  let nextHitAt = hitEvery;
  let killCarry = 0, healCarry = 0, gems = 0, kills = 0, hits = 0;
  let diedAt = null;
  const draftRng = mulberry32(opts.seed === undefined ? 7 : whole(who, "seed", opts.seed, 0));

  function row(t) {
    const s = prog.snapshot();
    return {
      t: round4(t), ring: s.ring, ringIndex: s.ringIndex, level: s.xp.level, xp: s.xp.xp, xpToNext: s.xp.xpToNext,
      hp: s.health.hp, maxHp: s.health.maxHp, enemyDamage: s.pacing.enemyDamage, hitsToDie: s.hitsToDie,
      maxConcurrent: s.pacing.maxConcurrent, spawnIntervalSec: s.pacing.spawnIntervalSec, enemyHpScale: s.pacing.enemyHpScale,
      kills, gems, hits, alive: s.health.alive,
    };
  }
  timeline.push(row(0));
  for (let i = 1; i <= steps; i++) {
    const t = i * dt;
    const tk = prog.tick(dt);
    for (const ev of tk.events) ringChanges.push({ t: round4(t), from: ev.from, to: ev.to });
    const p = tk.pacing;
    killCarry += (dt / p.spawnIntervalSec) * R.collectRatio;
    const k = Math.floor(killCarry + 1e-9);
    killCarry -= k;
    for (let j = 0; j < k; j++) {
      kills++;
      const gem = prog.xp.gemFor(p.xpValue) + (opts.plusOneXpPerGem ? 1 : 0);
      gems++;
      const g = prog.gainXp(gem, "gem");
      for (const lu of g.levelUps) levelUps.push({ t: round4(t), level: lu.level });
      let guard = 0;
      while (prog.pendingLevels > 0 && ++guard < 100) {
        const choices = prog.draftUpgrades(3, draftRng);
        if (!choices.length) break;
        const pick = typeof opts.policy === "function" ? opts.policy(choices, prog) : choices[0].id;
        prog.applyUpgrade(pick);
      }
      healCarry += p.healDropChance;
      if (healCarry >= 1) { healCarry -= 1; prog.healPickup(); }
    }
    if (t + 1e-9 >= nextHitAt) {
      nextHitAt += hitEvery;
      if (prog.health.alive) { const d = prog.takeDamage(p.enemyDamage, { ignoreIframes: true }); if (d.applied) hits++; if (d.died && diedAt === null) diedAt = round4(t); }
    }
    timeline.push(row(t));
  }
  const minutes = [];
  for (let m = 0; m <= Math.floor(R.durationSec / 60 + 1e-9); m++) {
    const idx = Math.min(timeline.length - 1, Math.round((m * 60) / dt));
    minutes.push(Object.assign({ minute: m, clock: m + ":00" }, timeline[idx]));
  }
  const gaps = [];
  let prev = 0;
  for (const lu of levelUps) { gaps.push(round4(lu.t - prev)); prev = lu.t; }
  const last = timeline[timeline.length - 1];
  return {
    timeline, minutes, levelUps, ringChanges,
    summary: {
      durationSec: R.durationSec, finalLevel: last.level, levelUps: levelUps.length, gaps,
      firstLevelUpSec: levelUps.length ? levelUps[0].t : null,
      minGapSec: gaps.length ? Math.min(...gaps) : null, maxGapSec: gaps.length ? Math.max(...gaps) : null,
      endGapSec: round4(R.durationSec - prev),
      minHitsToDie: Math.min(...timeline.map((r) => r.hitsToDie)), maxHitsToDie: Math.max(...timeline.map((r) => r.hitsToDie)),
      diedAt, kills, gems, hits,
    },
  };
}

function hasBadNumber(v, path, out) {
  if (typeof v === "number") { if (!Number.isFinite(v)) out.push(path); return; }
  if (Array.isArray(v)) { v.forEach((x, i) => hasBadNumber(x, path + "[" + i + "]", out)); return; }
  if (v && typeof v === "object") for (const k of Object.keys(v)) hasBadNumber(v[k], path + "." + k, out);
}

/**
 * verifyProgression(config?, rules?) -> { ok, checks: [{ id, ok, detail }], simulation }
 * Hard invariants: deliberate level cadence, tense hits-to-die band, every point matters, smooth outward expansion, no NaN.
 */
export function verifyProgression(config = {}, rules = {}) {
  const R = rulesOf(rules);
  const sim = simulateProgression(config, { rules: R });
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok: !!ok, detail });
  const S = sim.summary;

  const byTime = {};
  for (const lu of sim.levelUps) byTime[lu.t] = (byTime[lu.t] || 0) + 1;
  const maxBurst = Math.max(0, ...Object.values(byTime));
  add("cadence.no-multi-level-dump", maxBurst <= R.maxLevelsPerEvent, "most levels gained at one moment: " + maxBurst + " (max " + R.maxLevelsPerEvent + ")");
  const gaps = S.gaps;
  const minGap = gaps.length ? Math.min(...gaps) : null;
  add("cadence.no-instant-levels", gaps.length > 0 && minGap >= R.minLevelGapSec, "shortest gap between level-ups: " + minGap + " s (min " + R.minLevelGapSec + ")");
  const maxGap = Math.max(gaps.length ? Math.max(...gaps) : 0, S.endGapSec);
  add("cadence.no-dead-air", gaps.length > 0 && maxGap <= R.maxLevelGapSec, "longest wait for a level-up: " + maxGap + " s (max " + R.maxLevelGapSec + ")");
  add("cadence.level-cap", S.finalLevel <= R.maxLevel, "final level " + S.finalLevel + " (max " + R.maxLevel + ")");

  add("tension.hits-to-die-band", S.minHitsToDie >= R.minHitsToDie && S.maxHitsToDie <= R.maxHitsToDie, "hits-to-die range " + S.minHitsToDie + ".." + S.maxHitsToDie + " (band " + R.minHitsToDie + ".." + R.maxHitsToDie + ")");
  const maxHpSeen = Math.max(...sim.timeline.map((r) => r.maxHp));
  const startMax = sim.timeline[0].maxHp;
  add("tension.small-hp-pool", startMax >= R.minMaxHp && maxHpSeen <= R.maxMaxHp, "max HP from " + startMax + " to " + maxHpSeen + " (allowed " + R.minMaxHp + ".." + R.maxMaxHp + ")");
  add("tension.survives-reference-run", S.diedAt === null, S.diedAt === null ? "reference player alive at end" : "reference player died at " + S.diedAt + " s");

  const hp1 = simulateProgression(config, { rules: R, plusOneMaxHp: true });
  let hpDiffers = false;
  for (let i = 0; i < sim.timeline.length; i++) { const a = sim.timeline[i], b = hp1.timeline[i]; if (a.hitsToDie !== b.hitsToDie || a.hp !== b.hp) { hpDiffers = true; break; } }
  if (!hpDiffers && (S.diedAt !== null || hp1.summary.diedAt !== null) && S.diedAt !== hp1.summary.diedAt) hpDiffers = true;
  add("everyPointMatters.maxHp", hpDiffers, hpDiffers ? "+1 max HP changes hits-to-die, HP or survival time" : "+1 max HP changed nothing");
  const xp1 = simulateProgression(config, { rules: R, plusOneXpPerGem: true });
  let shifted = 0;
  const n = Math.min(sim.levelUps.length, xp1.levelUps.length);
  for (let i = 0; i < n; i++) if (xp1.levelUps[i].t < sim.levelUps[i].t) shifted++;
  const xpMatters = n > 0 && shifted === n && xp1.levelUps.length >= sim.levelUps.length;
  add("everyPointMatters.xp", xpMatters, "+1 XP per gem moved " + shifted + "/" + n + " level-ups earlier");

  let mono = true;
  for (let i = 1; i < sim.timeline.length; i++) if (sim.timeline[i].ringIndex < sim.timeline[i - 1].ringIndex) mono = false;
  const reached = new Set(sim.timeline.map((r) => r.ringIndex)).size;
  add("expansion.rings-move-outward", mono && sim.timeline[0].ringIndex === 0 && reached >= 2, "starts in ring " + sim.timeline[0].ringIndex + ", reached " + reached + " rings, monotonic=" + mono);
  let esc = true;
  for (let i = 1; i < sim.timeline.length; i++) {
    const a = sim.timeline[i - 1], b = sim.timeline[i];
    if (b.spawnIntervalSec > a.spawnIntervalSec + 1e-9 || b.maxConcurrent < a.maxConcurrent || b.enemyHpScale < a.enemyHpScale - 1e-9 || b.enemyDamage < a.enemyDamage) esc = false;
  }
  add("expansion.monotonic-escalation", esc, esc ? "spawn interval never rises; concurrency, enemy HP and damage never fall" : "a later moment is easier than an earlier one");
  let cliff = false;
  for (let i = 1; i < sim.timeline.length; i++) {
    const a = sim.timeline[i - 1], b = sim.timeline[i];
    if (b.enemyDamage > a.enemyDamage + 1) cliff = true;
    if (b.spawnIntervalSec < a.spawnIntervalSec * 0.5) cliff = true;
  }
  add("expansion.no-cliffs", !cliff, cliff ? "enemy damage jumped by more than 1 or spawn interval more than halved at once" : "no sudden cliffs");

  const bad = [];
  hasBadNumber(sim.timeline, "timeline", bad);
  add("numbers.no-nan", bad.length === 0, bad.length ? "non-finite values at " + bad.slice(0, 5).join(", ") : "all timeline numbers finite");

  return { ok: checks.every((c) => c.ok), checks, simulation: sim };
}

export default {
  NAME, VERSION, STATUS, DEFAULTS, HOOKS, mulberry32,
  createHealth, createXp, createPacing, createUpgradeLedger, createProgression,
  simulateProgression, verifyProgression,
};
