/**
 * Weapon, Ability & Evolution Progression System (weapon-progression v1.0, PROPOSED 2026-12-20).
 * Pure ESM, zero browser globals, deterministic with injected rng (or seeded mulberry32).
 * Composes cleanly with progression-system v1.1 (via progressionPlugin()) and effects-system v2 (via toEffectsConfig()).
 */

export const NAME = "weapon-progression";
export const VERSION = "1.0.0-proposed";
export const STATUS = "PROPOSED";

export const WEAPON_DRAFT_KINDS = Object.freeze({
  WEAPON: "weapon",
  PASSIVE: "passive",
  EVOLUTION: "evolution",
  FALLBACK: "fallback",
});

export const DEFAULT_VISUAL_TIERS = Object.freeze([
  Object.freeze({
    tier: 1,
    scale: 1.0,
    intensity: 0.25,
    palette: Object.freeze(["#ff8a9e", "#c91c3e", "#520816"]),
    ribbonWidth: 3.0,
    trailLength: 6,
    vfxFlags: Object.freeze(["sparks"]),
    particleBudget: 18,
    additiveBudget: 8,
  }),
  Object.freeze({
    tier: 3,
    scale: 1.25,
    intensity: 0.52,
    palette: Object.freeze(["#ffd2a6", "#ff3b5c", "#7a0c20"]),
    ribbonWidth: 5.0,
    trailLength: 10,
    vfxFlags: Object.freeze(["sparks", "glowLight"]),
    particleBudget: 34,
    additiveBudget: 16,
  }),
  Object.freeze({
    tier: 5,
    scale: 1.5,
    intensity: 0.78,
    palette: Object.freeze(["#fff1cc", "#ff5247", "#99112b"]),
    ribbonWidth: 7.0,
    trailLength: 14,
    vfxFlags: Object.freeze(["sparks", "glowLight", "shockwaveOnHit"]),
    particleBudget: 50,
    additiveBudget: 26,
  }),
  Object.freeze({
    evolved: true,
    scale: 1.85,
    intensity: 0.96,
    palette: Object.freeze(["#ffffff", "#ffcf56", "#ff2a6d", "#5a0b4d"]),
    ribbonWidth: 10.0,
    trailLength: 20,
    vfxFlags: Object.freeze(["sparks", "glowLight", "shockwaveOnHit", "afterimage", "evolvedNova"]),
    particleBudget: 68,
    additiveBudget: 38,
  }),
]);

export const DEFAULT_READABILITY_BUDGET = Object.freeze({
  maxWeaponIntensity: 1.0,
  maxTotalIntensity: 6.0,
  maxTotalParticles: 450,
  maxTotalAdditive: 240,
  maxOverlayAlpha: 0.35,
});

// ------------------------------------------------------------------ helpers
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const round4 = (v) => Math.round(v * 10000) / 10000;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function assertStr(who, field, v) {
  if (typeof v !== "string" || v.length === 0) {
    throw new TypeError(who + ": " + field + " must be a non-empty string");
  }
  return v;
}

function assertNum(who, field, v) {
  if (!fin(v)) {
    throw new RangeError(who + ": " + field + " must be a finite number");
  }
  return v;
}

function assertNonNeg(who, field, v) {
  assertNum(who, field, v);
  if (v < 0) throw new RangeError(who + ": " + field + " must be >= 0");
  return v;
}

function assertPos(who, field, v) {
  assertNum(who, field, v);
  if (!(v > 0)) throw new RangeError(who + ": " + field + " must be > 0");
  return v;
}

function assertWhole(who, field, v, min = 0) {
  assertNum(who, field, v);
  if (!Number.isInteger(v) || v < min) {
    throw new RangeError(who + ": " + field + " must be an integer >= " + min);
  }
  return v;
}

function makePrng(seed) {
  let state = (Number.isInteger(seed) ? seed : 1337) >>> 0;
  let calls = 0;
  function next() {
    calls++;
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    getState: () => ({ seed: state, calls }),
    setState: (s) => {
      if (isObj(s) && Number.isInteger(s.seed)) state = s.seed >>> 0;
      if (isObj(s) && Number.isInteger(s.calls)) calls = Math.max(0, s.calls);
    },
  };
}

function parseHexColor(hex) {
  if (typeof hex !== "string") return null;
  const s = hex.trim();
  const m6 = /^#([0-9a-fA-F]{6})$/.exec(s);
  if (m6) {
    const n = parseInt(m6[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m3 = /^#([0-9a-fA-F]{3})$/.exec(s);
  if (m3) {
    const c = m3[1];
    return [
      parseInt(c[0] + c[0], 16),
      parseInt(c[1] + c[1], 16),
      parseInt(c[2] + c[2], 16),
    ];
  }
  return null;
}

function toHexColor(r, g, b) {
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return "#" + ch(r) + ch(g) + ch(b);
}

function lerpHex(a, b, t) {
  const ca = parseHexColor(a);
  const cb = parseHexColor(b);
  if (!ca || !cb) return t < 0.5 ? a : b;
  return toHexColor(
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t
  );
}

function lerpPalette(palA, palB, t) {
  const a = Array.isArray(palA) && palA.length > 0 ? palA : ["#ffffff"];
  const b = Array.isArray(palB) && palB.length > 0 ? palB : a;
  const len = Math.max(a.length, b.length);
  const out = [];
  for (let i = 0; i < len; i++) {
    const ca = a[Math.min(a.length - 1, Math.round((i / Math.max(1, len - 1)) * (a.length - 1)))];
    const cb = b[Math.min(b.length - 1, Math.round((i / Math.max(1, len - 1)) * (b.length - 1)))];
    out.push(lerpHex(ca, cb, t));
  }
  return out;
}

function uniqFlags(list) {
  const seen = new Set();
  const out = [];
  for (const f of list) {
    if (typeof f === "string" && f.length > 0 && !seen.has(f)) {
      seen.add(f);
      out.push(f);
    }
  }
  return out;
}

// ------------------------------------------------------------------ validation
function normalizeWeaponDef(raw) {
  const who = "weapon-progression.weapon";
  if (!isObj(raw)) throw new TypeError(who + ": definition must be an object");
  const id = assertStr(who, "id", raw.id);
  const name = typeof raw.name === "string" && raw.name.length > 0 ? raw.name : id;
  if (!Array.isArray(raw.levels) || raw.levels.length === 0) {
    throw new TypeError(who + "(" + id + "): levels must be a non-empty array");
  }
  const levels = raw.levels.map((lv, idx) => {
    if (!isObj(lv)) throw new TypeError(who + "(" + id + ").levels[" + idx + "] must be an object");
    const entry = clone(lv);
    if (entry.damage !== undefined) assertNonNeg(who + "(" + id + ").levels[" + idx + "]", "damage", entry.damage);
    else entry.damage = 1;
    if (entry.cooldown !== undefined) assertPos(who + "(" + id + ").levels[" + idx + "]", "cooldown", entry.cooldown);
    else entry.cooldown = 1;
    if (entry.count !== undefined) assertWhole(who + "(" + id + ").levels[" + idx + "]", "count", entry.count, 1);
    else entry.count = 1;
    if (entry.pierce !== undefined) assertWhole(who + "(" + id + ").levels[" + idx + "]", "pierce", entry.pierce, 0);
    else entry.pierce = 0;
    if (entry.reach !== undefined) assertNonNeg(who + "(" + id + ").levels[" + idx + "]", "reach", entry.reach);
    if (entry.area !== undefined) assertNonNeg(who + "(" + id + ").levels[" + idx + "]", "area", entry.area);
    if (entry.speed !== undefined) assertNonNeg(who + "(" + id + ").levels[" + idx + "]", "speed", entry.speed);
    if (entry.knockback !== undefined) assertNonNeg(who + "(" + id + ").levels[" + idx + "]", "knockback", entry.knockback);
    if (entry.duration !== undefined) assertNonNeg(who + "(" + id + ").levels[" + idx + "]", "duration", entry.duration);
    if (entry.critChance !== undefined) assertNonNeg(who + "(" + id + ").levels[" + idx + "]", "critChance", entry.critChance);
    return entry;
  });
  return {
    id,
    name,
    kind: typeof raw.kind === "string" ? raw.kind : "weapon",
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    levels,
    maxLevel: levels.length,
    visual: raw.visual ? clone(raw.visual) : null,
    evolved: raw.evolved ? clone(raw.evolved) : null,
    weight: fin(raw.weight) && raw.weight > 0 ? raw.weight : 1,
    meta: isObj(raw.meta) ? clone(raw.meta) : {},
  };
}

function normalizePassiveDef(raw) {
  const who = "weapon-progression.passive";
  if (!isObj(raw)) throw new TypeError(who + ": definition must be an object");
  const id = assertStr(who, "id", raw.id);
  const name = typeof raw.name === "string" && raw.name.length > 0 ? raw.name : id;
  const levelsArr = Array.isArray(raw.levels)
    ? raw.levels
    : Array.isArray(raw.effects)
      ? raw.effects
      : null;
  const maxLevel = raw.maxLevel !== undefined
    ? assertWhole(who + "(" + id + ")", "maxLevel", raw.maxLevel, 1)
    : (levelsArr && levelsArr.length > 0 ? levelsArr.length : 5);
  const modifiers = isObj(raw.modifiers) ? clone(raw.modifiers) : (isObj(raw.effects) ? clone(raw.effects) : {});
  return {
    id,
    name,
    maxLevel,
    levels: levelsArr ? clone(levelsArr) : null,
    modifiers,
    weight: fin(raw.weight) && raw.weight > 0 ? raw.weight : 1,
    meta: isObj(raw.meta) ? clone(raw.meta) : {},
  };
}

function normalizeRecipeDef(raw, weaponMap) {
  const who = "weapon-progression.recipe";
  if (!isObj(raw)) throw new TypeError(who + ": definition must be an object");
  const id = assertStr(who, "id", raw.id);
  const baseWeapon = assertStr(who + "(" + id + ")", "baseWeapon", raw.baseWeapon);
  const catalystPassive = assertStr(who + "(" + id + ")", "catalystPassive", raw.catalystPassive);
  const wDef = weaponMap.get(baseWeapon);
  const requiresWeaponLevel = raw.requiresWeaponLevel !== undefined
    ? assertWhole(who + "(" + id + ")", "requiresWeaponLevel", raw.requiresWeaponLevel, 1)
    : (wDef ? wDef.maxLevel : 5);
  const requiresPassiveLevel = raw.requiresPassiveLevel !== undefined
    ? assertWhole(who + "(" + id + ")", "requiresPassiveLevel", raw.requiresPassiveLevel, 1)
    : 1;
  const name = typeof raw.name === "string" && raw.name.length > 0 ? raw.name : id;
  const evolvedStats = isObj(raw.evolvedStats) ? clone(raw.evolvedStats) : {};
  if (evolvedStats.damage !== undefined) assertNonNeg(who + "(" + id + ").evolvedStats", "damage", evolvedStats.damage);
  if (evolvedStats.cooldown !== undefined) assertPos(who + "(" + id + ").evolvedStats", "cooldown", evolvedStats.cooldown);
  return {
    id,
    name,
    baseWeapon,
    requiresWeaponLevel,
    catalystPassive,
    requiresPassiveLevel,
    evolvedStats,
    evolvedVisual: isObj(raw.evolvedVisual) ? clone(raw.evolvedVisual) : null,
    meta: isObj(raw.meta) ? clone(raw.meta) : {},
  };
}

// ------------------------------------------------------------------ stat resolution
function combineModifiers(modList) {
  const acc = {
    might: 0,
    damageMult: 1,
    damageFlat: 0,
    haste: 0,
    cooldownMult: 1,
    area: 0,
    areaMult: 1,
    reach: 0,
    reachMult: 1,
    speed: 0,
    speedMult: 1,
    knockback: 0,
    knockbackMult: 1,
    duration: 0,
    durationMult: 1,
    countBonus: 0,
    pierceBonus: 0,
    critChanceBonus: 0,
    extra: {},
  };
  for (const m of modList) {
    if (!isObj(m)) continue;
    if (fin(m.might)) acc.might += m.might;
    if (fin(m.damageBonus)) acc.might += m.damageBonus;
    if (fin(m.damageMult)) acc.damageMult *= m.damageMult;
    if (fin(m.damageFlat)) acc.damageFlat += m.damageFlat;
    if (fin(m.haste)) acc.haste += m.haste;
    if (fin(m.cooldownReduction)) acc.haste += m.cooldownReduction;
    if (fin(m.cooldownMult)) acc.cooldownMult *= m.cooldownMult;
    if (fin(m.area)) acc.area += m.area;
    if (fin(m.areaBonus)) acc.area += m.areaBonus;
    if (fin(m.areaMult)) acc.areaMult *= m.areaMult;
    if (fin(m.reach)) acc.reach += m.reach;
    if (fin(m.reachMult)) acc.reachMult *= m.reachMult;
    if (fin(m.speed)) acc.speed += m.speed;
    if (fin(m.speedMult)) acc.speedMult *= m.speedMult;
    if (fin(m.knockback)) acc.knockback += m.knockback;
    if (fin(m.knockbackMult)) acc.knockbackMult *= m.knockbackMult;
    if (fin(m.duration)) acc.duration += m.duration;
    if (fin(m.durationMult)) acc.durationMult *= m.durationMult;
    if (fin(m.countBonus)) acc.countBonus += m.countBonus;
    if (fin(m.amount)) acc.countBonus += m.amount;
    if (fin(m.pierceBonus)) acc.pierceBonus += m.pierceBonus;
    if (fin(m.critChanceBonus)) acc.critChanceBonus += m.critChanceBonus;
    if (fin(m.critChance)) acc.critChanceBonus += m.critChance;
    for (const k of Object.keys(m)) {
      if (fin(m[k]) && !(k in acc)) {
        acc.extra[k] = (acc.extra[k] || 0) + m[k];
      }
    }
  }
  return acc;
}

/**
 * Resolve live stats for a weapon definition at a given level (or evolved),
 * applying optional passive and external modifiers with safe floors.
 */
export function resolveWeaponStats(weaponDef, level, opts = {}) {
  const def = weaponDef && Array.isArray(weaponDef.levels) ? weaponDef : normalizeWeaponDef(weaponDef);
  const evolved = Boolean(opts.isEvolved || opts.evolved);
  const clampedLevel = Math.max(1, Math.min(def.levels.length, Number.isInteger(level) ? level : 1));
  const baseTable = clone(def.levels[evolved ? def.levels.length - 1 : clampedLevel - 1]);
  const evolvedOverride = evolved
    ? (isObj(opts.evolvedStats) ? opts.evolvedStats : (isObj(def.evolved?.stats) ? def.evolved.stats : (isObj(def.evolved) ? def.evolved : null)))
    : null;
  if (evolvedOverride) {
    for (const k of Object.keys(evolvedOverride)) {
      if (k === "visual" || k === "meta") continue;
      baseTable[k] = clone(evolvedOverride[k]);
    }
  }

  const modList = [];
  if (isObj(opts.passiveModifiers)) modList.push(opts.passiveModifiers);
  if (isObj(opts.externalModifiers)) modList.push(opts.externalModifiers);
  if (isObj(opts.modifiers)) modList.push(opts.modifiers);
  const mod = combineModifiers(modList);

  const out = clone(baseTable);
  const dmgFactor = Math.max(0, (1 + mod.might) * mod.damageMult);
  out.damage = round4(Math.max(0, (baseTable.damage + mod.damageFlat) * dmgFactor));

  const hasteDiv = Math.max(0.1, 1 + mod.haste);
  const cdFactor = Math.max(0.05, mod.cooldownMult) / hasteDiv;
  out.cooldown = round4(Math.max(0.05, baseTable.cooldown * cdFactor));

  out.count = Math.max(1, Math.round((baseTable.count || 1) + mod.countBonus));
  out.pierce = Math.max(0, Math.round((baseTable.pierce || 0) + mod.pierceBonus));

  if (fin(baseTable.area)) {
    out.area = round4(Math.max(0, baseTable.area * Math.max(0.1, (1 + mod.area) * mod.areaMult)));
  }
  if (fin(baseTable.reach)) {
    const reachScale = Math.max(0.1, (1 + mod.reach + mod.area) * mod.reachMult * mod.areaMult);
    out.reach = round4(Math.max(0, baseTable.reach * reachScale));
  }
  if (fin(baseTable.speed)) {
    out.speed = round4(Math.max(0, baseTable.speed * Math.max(0.1, (1 + mod.speed) * mod.speedMult)));
  }
  if (fin(baseTable.knockback)) {
    out.knockback = round4(Math.max(0, baseTable.knockback * Math.max(0, (1 + mod.knockback) * mod.knockbackMult)));
  }
  if (fin(baseTable.duration)) {
    out.duration = round4(Math.max(0.05, baseTable.duration * Math.max(0.1, (1 + mod.duration) * mod.durationMult)));
  }
  if (fin(baseTable.critChance) || mod.critChanceBonus !== 0) {
    out.critChance = round4(clamp01((baseTable.critChance || 0) + mod.critChanceBonus));
  }

  out.level = clampedLevel;
  out.maxLevel = def.levels.length;
  out.isEvolved = evolved;
  out.tier = evolved ? "evolved" : "base";
  return out;
}

/**
 * Deterministic estimated DPS from resolved weapon stats.
 */
export function estimateWeaponDps(resolvedStats) {
  if (!isObj(resolvedStats)) return 0;
  const dmg = fin(resolvedStats.damage) ? Math.max(0, resolvedStats.damage) : 0;
  const count = fin(resolvedStats.count) ? Math.max(1, resolvedStats.count) : 1;
  const cd = fin(resolvedStats.cooldown) ? Math.max(0.05, resolvedStats.cooldown) : 1;
  const crit = fin(resolvedStats.critChance) ? clamp01(resolvedStats.critChance) : 0;
  const pierce = fin(resolvedStats.pierce) ? Math.max(0, resolvedStats.pierce) : 0;
  const raw = (dmg * count / cd) * (1 + crit * 0.5) * (1 + 0.15 * Math.max(0, pierce - 1));
  return round4(raw);
}

// ------------------------------------------------------------------ visual progression
function collectVisualMilestones(weaponDef, maxLevel, evolvedVisualOverride) {
  const map = new Map();
  const evolvedTier = maxLevel + 1;

  // Seed with defaults mapped onto [1..maxLevel] and evolvedTier
  for (const d of DEFAULT_VISUAL_TIERS) {
    if (d.evolved) {
      map.set(evolvedTier, clone(d));
    } else {
      const scaledTier = maxLevel === 1
        ? 1
        : Math.max(1, Math.min(maxLevel, Math.round(1 + ((d.tier - 1) / 4) * (maxLevel - 1))));
      if (!map.has(scaledTier)) map.set(scaledTier, Object.assign(clone(d), { tier: scaledTier }));
    }
  }

  const rawVis = weaponDef && weaponDef.visual ? weaponDef.visual : null;
  if (Array.isArray(rawVis)) {
    const customMap = new Map();
    for (const entry of rawVis) {
      if (!isObj(entry)) continue;
      const t = entry.evolved ? evolvedTier : (Number.isInteger(entry.tier) ? entry.tier : (Number.isInteger(entry.level) ? entry.level : 1));
      customMap.set(t, clone(entry));
    }
    if (customMap.size > 0) {
      for (const [k, v] of customMap.entries()) map.set(k, Object.assign({}, map.get(k) || {}, v, { tier: k }));
    }
  } else if (isObj(rawVis)) {
    const levelSource = isObj(rawVis.levels) ? rawVis.levels : rawVis;
    for (const key of Object.keys(levelSource)) {
      if (key === "levels" || key === "evolved") continue;
      const n = Number(key);
      if (Number.isInteger(n) && n >= 1 && n <= maxLevel && isObj(levelSource[key])) {
        map.set(n, Object.assign({}, map.get(n) || {}, clone(levelSource[key]), { tier: n }));
      }
    }
    const ev = isObj(rawVis.evolved) ? rawVis.evolved : null;
    if (ev) {
      map.set(evolvedTier, Object.assign({}, map.get(evolvedTier) || {}, clone(ev), { tier: evolvedTier, evolved: true }));
    }
  }

  if (isObj(evolvedVisualOverride)) {
    map.set(
      evolvedTier,
      Object.assign({}, map.get(evolvedTier) || {}, clone(evolvedVisualOverride), { tier: evolvedTier, evolved: true })
    );
  }

  const sortedTiers = Array.from(map.keys()).sort((a, b) => a - b);
  return sortedTiers.map((t) => Object.assign({ tier: t }, map.get(t)));
}

/**
 * Resolve a deterministic visual scaling profile for a weapon at a given level or evolved tier,
 * interpolating smoothly between sparse milestones and monotonically accumulating vfxFlags.
 */
export function resolveVisualProfile(weaponDef, level, opts = {}) {
  const maxLevel = weaponDef && Array.isArray(weaponDef.levels) ? weaponDef.levels.length : (Number.isInteger(opts.maxLevel) ? opts.maxLevel : 5);
  const evolvedTier = maxLevel + 1;
  const isEvolved = opts.isEvolved === true || opts.evolved === true || level === "evolved" || (Number.isInteger(level) && level > maxLevel);
  const targetTier = isEvolved ? evolvedTier : Math.max(1, Math.min(maxLevel, Number.isInteger(level) ? level : 1));

  const milestones = collectVisualMilestones(weaponDef, maxLevel, opts.evolvedVisual);

  // Find surrounding milestones for numeric/palette interpolation
  let lo = milestones[0];
  let hi = milestones[milestones.length - 1];
  for (let i = 0; i < milestones.length; i++) {
    const m = milestones[i];
    if (m.tier <= targetTier) lo = m;
    if (m.tier >= targetTier) {
      hi = m;
      break;
    }
  }

  const span = hi.tier - lo.tier;
  const t = span > 0 ? clamp01((targetTier - lo.tier) / span) : 0;

  const interpField = (field, fallback) => {
    const a = fin(lo[field]) ? lo[field] : fallback;
    const b = fin(hi[field]) ? hi[field] : a;
    return round4(a + (b - a) * t);
  };

  const scale = interpField("scale", 1.0);
  const intensity = round4(clamp01(interpField("intensity", 0.3)));
  const ribbonWidth = interpField("ribbonWidth", 3.0);
  const trailLength = Math.max(1, Math.round(interpField("trailLength", 6)));
  const particleBudget = Math.max(1, Math.round(interpField("particleBudget", 20)));
  const additiveBudget = Math.max(0, Math.round(interpField("additiveBudget", 10)));
  const palette = lerpPalette(lo.palette, hi.palette, t);

  // Monotonically accumulate vfxFlags / fxTraits across all milestones <= targetTier
  const flags = [];
  for (const m of milestones) {
    if (m.tier <= targetTier) {
      if (Array.isArray(m.vfxFlags)) flags.push(...m.vfxFlags);
      if (Array.isArray(m.fxTraits)) flags.push(...m.fxTraits);
    }
  }
  const vfxFlags = uniqFlags(flags);

  return {
    tier: targetTier,
    maxLevel,
    evolved: isEvolved,
    scale,
    intensity,
    palette,
    ribbonWidth,
    trailLength,
    vfxFlags,
    fxTraits: vfxFlags.slice(),
    particleBudget,
    additiveBudget,
  };
}

/**
 * Bridge a visual profile (or a weaponProgression instance + weaponId) into
 * an Effects System v2 compatible override object.
 */
export function toEffectsConfig(profileOrInstance, weaponId, opts = {}) {
  let profile = profileOrInstance;
  let extraOpts = opts;
  if (profileOrInstance && typeof profileOrInstance.getVisualProfile === "function") {
    profile = profileOrInstance.getVisualProfile(weaponId);
  } else if (isObj(weaponId) && opts === undefined) {
    extraOpts = weaponId;
  }
  if (!isObj(profile)) {
    throw new TypeError("toEffectsConfig: expected a visual profile object or weaponProgression instance");
  }
  const flags = Array.isArray(profile.vfxFlags) ? profile.vfxFlags : [];
  const useAdditive = profile.evolved || profile.intensity >= 0.45 || flags.includes("glowLight");
  const priority = profile.evolved ? 3 : (profile.tier >= (profile.maxLevel || 5) ? 2 : 1);
  const palette = Array.isArray(profile.palette) && profile.palette.length > 0 ? profile.palette.slice() : ["#ffffff"];

  return Object.assign({
    colorOverLife: palette,
    color: palette[0],
    sizeScale: round4(profile.scale || 1),
    speedScale: round4(0.9 + (profile.intensity || 0) * 0.45),
    blend: useAdditive ? "lighter" : "source-over",
    ribbonWidth: round4(profile.ribbonWidth || 3),
    trailLength: Math.max(1, Math.round(profile.trailLength || 6)),
    intensity: round4(clamp01(profile.intensity || 0)),
    vfxFlags: flags.slice(),
    fxTraits: flags.slice(),
    priority,
    particleBudget: profile.particleBudget || 20,
    additiveBudget: profile.additiveBudget || 10,
    tier: profile.tier || 1,
    evolved: Boolean(profile.evolved),
  }, isObj(extraOpts) ? extraOpts : {});
}

// ------------------------------------------------------------------ delta formatting
function buildLevelDiff(prevStats, nextStats) {
  const deltas = {};
  const parts = [];
  const keys = ["damage", "count", "cooldown", "area", "reach", "pierce", "speed", "knockback", "duration", "critChance"];
  for (const k of keys) {
    const a = fin(prevStats[k]) ? prevStats[k] : null;
    const b = fin(nextStats[k]) ? nextStats[k] : null;
    if (a === null && b === null) continue;
    if (a === null && b !== null) {
      deltas[k] = { from: 0, to: b, diff: round4(b) };
      parts.push("+" + b + " " + k);
      continue;
    }
    if (a !== null && b !== null && Math.abs(b - a) > 1e-6) {
      const diff = round4(b - a);
      const pct = a !== 0 ? Math.round(((b - a) / a) * 100) : null;
      deltas[k] = { from: a, to: b, diff, pct };
      if (k === "count" || k === "pierce") {
        parts.push((diff > 0 ? "+" : "") + diff + " " + k);
      } else if (k === "cooldown") {
        parts.push((pct !== null ? (pct > 0 ? "+" : "") + pct + "%" : (diff > 0 ? "+" : "") + diff + "s") + " cooldown");
      } else if (pct !== null && Math.abs(pct) >= 1) {
        parts.push((pct > 0 ? "+" : "") + pct + "% " + k);
      } else {
        parts.push((diff > 0 ? "+" : "") + diff + " " + k);
      }
    }
  }
  return {
    deltas,
    deltaSummary: parts.length > 0 ? parts.join(", ") : "Rank up",
  };
}

// ------------------------------------------------------------------ main factory
export function createWeaponProgression(config = {}) {
  const who = "createWeaponProgression";
  if (!isObj(config)) throw new TypeError(who + ": config must be an object");

  const weaponDefs = [];
  const weaponMap = new Map();
  if (Array.isArray(config.weapons)) {
    for (const raw of config.weapons) {
      const def = normalizeWeaponDef(raw);
      if (weaponMap.has(def.id)) throw new RangeError(who + ": duplicate weapon id " + def.id);
      weaponDefs.push(def);
      weaponMap.set(def.id, def);
    }
  }

  const passiveDefs = [];
  const passiveMap = new Map();
  if (Array.isArray(config.passives)) {
    for (const raw of config.passives) {
      const def = normalizePassiveDef(raw);
      if (passiveMap.has(def.id)) throw new RangeError(who + ": duplicate passive id " + def.id);
      passiveDefs.push(def);
      passiveMap.set(def.id, def);
    }
  }

  const recipeDefs = [];
  const recipeMap = new Map();
  if (Array.isArray(config.recipes)) {
    for (const raw of config.recipes) {
      const def = normalizeRecipeDef(raw, weaponMap);
      if (recipeMap.has(def.id)) throw new RangeError(who + ": duplicate recipe id " + def.id);
      recipeDefs.push(def);
      recipeMap.set(def.id, def);
    }
  }

  const maxWeapons = config.maxWeapons !== undefined ? assertWhole(who, "maxWeapons", config.maxWeapons, 1) : 6;
  const maxPassives = config.maxPassives !== undefined ? assertWhole(who, "maxPassives", config.maxPassives, 1) : 6;
  const evolutionWeight = config.evolutionWeight !== undefined ? assertPos(who, "evolutionWeight", config.evolutionWeight) : 4;
  const guaranteedEvolution = config.guaranteedEvolution !== undefined ? Boolean(config.guaranteedEvolution) : true;

  const fallbackCard = isObj(config.fallbackCard)
    ? clone(config.fallbackCard)
    : { id: "fallback_heal", name: "Crimson Tonic", deltaSummary: "+15% Heal / Gold Bonus", meta: { stat: "heal", gain: 15 } };

  const readabilityBudget = Object.assign({}, DEFAULT_READABILITY_BUDGET, isObj(config.readabilityBudget) ? config.readabilityBudget : {});

  const externalRng = typeof config.rng === "function" ? config.rng : null;
  const internalPrng = makePrng(Number.isInteger(config.seed) ? config.seed : 1337);
  const nowSecFn = typeof config.nowSec === "function" ? config.nowSec : null;
  const onEvolve = typeof config.onEvolve === "function" ? config.onEvolve : null;
  const onLevelUp = typeof config.onLevelUp === "function" ? config.onLevelUp : null;

  // Mutable state
  const weaponState = new Map(); // id -> { level, isEvolved, evolvedRecipeId, evolvedName, evolvedAtSec }
  const passiveState = new Map(); // id -> { level }
  const unlockedEvolutions = [];
  const recentEvents = [];
  const pickHistory = [];
  let elapsedSec = fin(config.initialSec) ? Math.max(0, config.initialSec) : 0;
  let fallbackPicks = 0;

  function currentSec(override) {
    if (fin(override)) return round4(Math.max(0, override));
    if (nowSecFn) {
      const v = nowSecFn();
      if (fin(v)) return round4(Math.max(0, v));
    }
    return round4(elapsedSec);
  }

  function nextRand(rngOverride) {
    if (typeof rngOverride === "function") return rngOverride();
    if (externalRng) return externalRng();
    return internalPrng.next();
  }

  function getPassiveModifiersFor(passiveId, level) {
    const def = passiveMap.get(passiveId);
    if (!def || level <= 0) return {};
    if (Array.isArray(def.levels) && def.levels.length > 0) {
      const entry = def.levels[Math.min(def.levels.length - 1, level - 1)];
      return isObj(entry) ? clone(entry) : {};
    }
    const out = {};
    for (const k of Object.keys(def.modifiers)) {
      if (fin(def.modifiers[k])) out[k] = round4(def.modifiers[k] * level);
    }
    return out;
  }

  function aggregatePassiveModifiers() {
    const combined = {};
    for (const [pid, st] of passiveState.entries()) {
      const m = getPassiveModifiersFor(pid, st.level);
      for (const k of Object.keys(m)) {
        if (fin(m[k])) combined[k] = round4((combined[k] || 0) + m[k]);
      }
    }
    return combined;
  }

  function equipStartingItems() {
    if (Array.isArray(config.startingWeapons)) {
      for (const item of config.startingWeapons) {
        const id = typeof item === "string" ? item : item?.id;
        const lv = isObj(item) && Number.isInteger(item.level) ? item.level : 1;
        if (!weaponMap.has(id)) throw new RangeError(who + ": unknown starting weapon " + id);
        if (weaponState.size >= maxWeapons && !weaponState.has(id)) {
          throw new RangeError(who + ": startingWeapons exceeds maxWeapons (" + maxWeapons + ")");
        }
        const def = weaponMap.get(id);
        weaponState.set(id, {
          level: Math.max(1, Math.min(def.maxLevel, lv)),
          isEvolved: false,
          evolvedRecipeId: null,
          evolvedName: null,
          evolvedAtSec: null,
        });
      }
    }
    if (Array.isArray(config.startingPassives)) {
      for (const item of config.startingPassives) {
        const id = typeof item === "string" ? item : item?.id;
        const lv = isObj(item) && Number.isInteger(item.level) ? item.level : 1;
        if (!passiveMap.has(id)) throw new RangeError(who + ": unknown starting passive " + id);
        if (passiveState.size >= maxPassives && !passiveState.has(id)) {
          throw new RangeError(who + ": startingPassives exceeds maxPassives (" + maxPassives + ")");
        }
        const def = passiveMap.get(id);
        passiveState.set(id, { level: Math.max(1, Math.min(def.maxLevel, lv)) });
      }
    }
  }
  equipStartingItems();

  // ---------------------------------------------------------------- queries
  function hasWeapon(id) { return weaponState.has(id); }
  function hasPassive(id) { return passiveState.has(id); }
  function getWeaponLevel(id) { return weaponState.get(id)?.level || 0; }
  function getPassiveLevel(id) { return passiveState.get(id)?.level || 0; }
  function isEvolved(weaponId) { return Boolean(weaponState.get(weaponId)?.isEvolved); }

  function getWeaponStats(weaponId, externalModifiers) {
    const def = weaponMap.get(weaponId);
    if (!def) throw new RangeError(who + ".getWeaponStats: unknown weapon " + weaponId);
    const st = weaponState.get(weaponId);
    const level = st ? st.level : 1;
    const evolved = Boolean(st?.isEvolved);
    const recipe = evolved && st.evolvedRecipeId ? recipeMap.get(st.evolvedRecipeId) : null;
    return resolveWeaponStats(def, level, {
      isEvolved: evolved,
      evolvedStats: recipe ? recipe.evolvedStats : undefined,
      passiveModifiers: aggregatePassiveModifiers(),
      externalModifiers,
    });
  }

  function getVisualProfile(weaponId, levelOverride) {
    const def = weaponMap.get(weaponId);
    if (!def) throw new RangeError(who + ".getVisualProfile: unknown weapon " + weaponId);
    const st = weaponState.get(weaponId);
    const evolved = levelOverride === "evolved"
      || (Number.isInteger(levelOverride) && levelOverride > def.maxLevel)
      || (levelOverride === undefined && Boolean(st?.isEvolved));
    const recipe = st?.evolvedRecipeId
      ? recipeMap.get(st.evolvedRecipeId)
      : recipeDefs.find((r) => r.baseWeapon === weaponId);
    const lv = levelOverride !== undefined ? levelOverride : (st ? st.level : 1);
    return resolveVisualProfile(def, lv, {
      isEvolved: evolved,
      evolvedVisual: recipe ? recipe.evolvedVisual : undefined,
    });
  }

  function getNextLevelDiff(id) {
    if (weaponMap.has(id)) {
      const def = weaponMap.get(id);
      const st = weaponState.get(id);
      if (!st) {
        const s1 = resolveWeaponStats(def, 1, { passiveModifiers: aggregatePassiveModifiers() });
        return { kind: "weapon", id, currentLevel: 0, nextLevel: 1, isNew: true, deltas: {}, deltaSummary: "Unlock " + def.name + " (Lv 1)", nextStats: s1 };
      }
      if (st.isEvolved || st.level >= def.maxLevel) {
        return { kind: "weapon", id, currentLevel: st.level, nextLevel: st.level, maxed: true, deltas: {}, deltaSummary: st.isEvolved ? "Evolved" : "Max Level" };
      }
      const cur = resolveWeaponStats(def, st.level, { passiveModifiers: aggregatePassiveModifiers() });
      const nxt = resolveWeaponStats(def, st.level + 1, { passiveModifiers: aggregatePassiveModifiers() });
      const diff = buildLevelDiff(cur, nxt);
      return { kind: "weapon", id, currentLevel: st.level, nextLevel: st.level + 1, isNew: false, ...diff, nextStats: nxt };
    }
    if (passiveMap.has(id)) {
      const def = passiveMap.get(id);
      const st = passiveState.get(id);
      const curLv = st ? st.level : 0;
      if (curLv >= def.maxLevel) {
        return { kind: "passive", id, currentLevel: curLv, nextLevel: curLv, maxed: true, deltas: {}, deltaSummary: "Max Level" };
      }
      const curM = getPassiveModifiersFor(id, curLv);
      const nxtM = getPassiveModifiersFor(id, curLv + 1);
      const parts = [];
      const deltas = {};
      for (const k of Object.keys(nxtM)) {
        const a = fin(curM[k]) ? curM[k] : 0;
        const b = fin(nxtM[k]) ? nxtM[k] : 0;
        const d = round4(b - a);
        if (Math.abs(d) > 1e-6) {
          deltas[k] = { from: a, to: b, diff: d };
          const isPct = Math.abs(d) < 1 && !k.endsWith("Bonus") && k !== "amount";
          parts.push((d > 0 ? "+" : "") + (isPct ? Math.round(d * 100) + "%" : d) + " " + k);
        }
      }
      return {
        kind: "passive",
        id,
        currentLevel: curLv,
        nextLevel: curLv + 1,
        isNew: curLv === 0,
        deltas,
        deltaSummary: parts.length > 0 ? parts.join(", ") : (curLv === 0 ? "Unlock " + def.name : "Rank up"),
      };
    }
    throw new RangeError(who + ".getNextLevelDiff: unknown weapon or passive " + id);
  }

  function getEligibleEvolutions() {
    const eligible = [];
    for (const r of recipeDefs) {
      const w = weaponState.get(r.baseWeapon);
      const p = passiveState.get(r.catalystPassive);
      if (!w || w.isEvolved) continue;
      if (w.level >= r.requiresWeaponLevel && p && p.level >= r.requiresPassiveLevel) {
        eligible.push(clone(r));
      }
    }
    return eligible;
  }

  function getSynergyHints(itemId) {
    const hints = [];
    for (const r of recipeDefs) {
      if (itemId !== undefined && r.baseWeapon !== itemId && r.catalystPassive !== itemId) continue;
      const wDef = weaponMap.get(r.baseWeapon);
      const pDef = passiveMap.get(r.catalystPassive);
      const wSt = weaponState.get(r.baseWeapon);
      const pSt = passiveState.get(r.catalystPassive);
      const wLv = wSt ? wSt.level : 0;
      const pLv = pSt ? pSt.level : 0;
      const evolved = Boolean(wSt?.isEvolved && wSt.evolvedRecipeId === r.id);
      const ready = !Boolean(wSt?.isEvolved) && wLv >= r.requiresWeaponLevel && pLv >= r.requiresPassiveLevel;
      const isWeaponPerspective = itemId === undefined || itemId === r.baseWeapon;
      const partnerId = isWeaponPerspective ? r.catalystPassive : r.baseWeapon;
      const partnerName = isWeaponPerspective ? (pDef?.name || r.catalystPassive) : (wDef?.name || r.baseWeapon);
      const partnerOwned = isWeaponPerspective ? pLv > 0 : wLv > 0;
      const badge = evolved
        ? "EVOLVED"
        : ready
          ? "EVOLUTION READY!"
          : "Evolves with: " + partnerName;
      hints.push({
        recipeId: r.id,
        recipeName: r.name,
        baseWeapon: r.baseWeapon,
        baseWeaponName: wDef?.name || r.baseWeapon,
        catalystPassive: r.catalystPassive,
        catalystPassiveName: pDef?.name || r.catalystPassive,
        requiresWeaponLevel: r.requiresWeaponLevel,
        requiresPassiveLevel: r.requiresPassiveLevel,
        weaponLevel: wLv,
        passiveLevel: pLv,
        partnerId,
        partnerName,
        partnerOwned,
        evolutionReady: ready,
        isEvolved: evolved,
        badge,
      });
    }
    return hints;
  }

  // ---------------------------------------------------------------- mutations
  function levelUpWeapon(id, opts = {}) {
    const def = weaponMap.get(id);
    if (!def) throw new RangeError(who + ".levelUpWeapon: unknown weapon " + id);
    const st = weaponState.get(id);
    if (!st) {
      if (weaponState.size >= maxWeapons) {
        throw new RangeError(who + ".levelUpWeapon: weapon slots full (" + maxWeapons + ")");
      }
      weaponState.set(id, {
        level: 1,
        isEvolved: false,
        evolvedRecipeId: null,
        evolvedName: null,
        evolvedAtSec: null,
      });
    } else {
      if (st.isEvolved) throw new RangeError(who + ".levelUpWeapon: weapon " + id + " is already evolved");
      if (st.level >= def.maxLevel) throw new RangeError(who + ".levelUpWeapon: weapon " + id + " is already max level");
      st.level += 1;
    }
    const cur = weaponState.get(id);
    const ev = {
      type: "weaponLevelUp",
      weaponId: id,
      level: cur.level,
      atSec: currentSec(opts.atSec),
      visualProfile: getVisualProfile(id),
      stats: getWeaponStats(id),
    };
    recentEvents.push(ev);
    if (recentEvents.length > 64) recentEvents.shift();
    if (onLevelUp) onLevelUp(clone(ev));
    return ev;
  }

  function levelUpPassive(id, opts = {}) {
    const def = passiveMap.get(id);
    if (!def) throw new RangeError(who + ".levelUpPassive: unknown passive " + id);
    const st = passiveState.get(id);
    if (!st) {
      if (passiveState.size >= maxPassives) {
        throw new RangeError(who + ".levelUpPassive: passive slots full (" + maxPassives + ")");
      }
      passiveState.set(id, { level: 1 });
    } else {
      if (st.level >= def.maxLevel) throw new RangeError(who + ".levelUpPassive: passive " + id + " is already max level");
      st.level += 1;
    }
    const cur = passiveState.get(id);
    const ev = {
      type: "passiveLevelUp",
      passiveId: id,
      level: cur.level,
      atSec: currentSec(opts.atSec),
      modifiers: getPassiveModifiersFor(id, cur.level),
    };
    recentEvents.push(ev);
    if (recentEvents.length > 64) recentEvents.shift();
    if (onLevelUp) onLevelUp(clone(ev));
    return ev;
  }

  function triggerEvolution(recipeId, opts = {}) {
    const recipe = recipeMap.get(recipeId);
    if (!recipe) throw new RangeError(who + ".triggerEvolution: unknown recipe " + recipeId);
    const wDef = weaponMap.get(recipe.baseWeapon);
    if (!wDef) throw new RangeError(who + ".triggerEvolution: unknown base weapon " + recipe.baseWeapon);
    let wSt = weaponState.get(recipe.baseWeapon);
    const force = Boolean(opts.force);
    if (!force) {
      if (!wSt) throw new RangeError(who + ".triggerEvolution: base weapon " + recipe.baseWeapon + " not owned");
      if (wSt.isEvolved) throw new RangeError(who + ".triggerEvolution: base weapon " + recipe.baseWeapon + " already evolved");
      if (wSt.level < recipe.requiresWeaponLevel) {
        throw new RangeError(who + ".triggerEvolution: " + recipe.baseWeapon + " needs level " + recipe.requiresWeaponLevel);
      }
      const pSt = passiveState.get(recipe.catalystPassive);
      if (!pSt || pSt.level < recipe.requiresPassiveLevel) {
        throw new RangeError(who + ".triggerEvolution: catalyst " + recipe.catalystPassive + " needs level " + recipe.requiresPassiveLevel);
      }
    } else if (!wSt) {
      wSt = { level: wDef.maxLevel, isEvolved: false, evolvedRecipeId: null, evolvedName: null, evolvedAtSec: null };
      weaponState.set(recipe.baseWeapon, wSt);
    }

    const atSec = currentSec(opts.atSec);
    wSt.isEvolved = true;
    wSt.evolvedRecipeId = recipe.id;
    wSt.evolvedName = recipe.name;
    wSt.evolvedAtSec = atSec;

    const visualProfile = getVisualProfile(recipe.baseWeapon);
    const stats = getWeaponStats(recipe.baseWeapon);
    const record = {
      recipeId: recipe.id,
      name: recipe.name,
      baseWeapon: recipe.baseWeapon,
      catalystPassive: recipe.catalystPassive,
      evolvedAtSec: atSec,
    };
    unlockedEvolutions.push(record);
    const ev = {
      type: "evolve",
      recipe: clone(recipe),
      weaponId: recipe.baseWeapon,
      visualProfile,
      stats,
      evolvedAtSec: atSec,
    };
    recentEvents.push(ev);
    if (recentEvents.length > 64) recentEvents.shift();
    if (onEvolve) onEvolve(clone(ev));
    return ev;
  }

  // ---------------------------------------------------------------- drafting
  function buildCandidatePool() {
    const candidates = [];
    const weaponsFull = weaponState.size >= maxWeapons;
    const passivesFull = passiveState.size >= maxPassives;

    // 1. Eligible evolutions
    const eligEvos = getEligibleEvolutions();
    for (const r of eligEvos) {
      const wDef = weaponMap.get(r.baseWeapon);
      const curStats = getWeaponStats(r.baseWeapon);
      const evoStats = resolveWeaponStats(wDef, wDef.maxLevel, {
        isEvolved: true,
        evolvedStats: r.evolvedStats,
        passiveModifiers: aggregatePassiveModifiers(),
      });
      const diff = buildLevelDiff(curStats, evoStats);
      candidates.push({
        id: "evo:" + r.id,
        kind: WEAPON_DRAFT_KINDS.EVOLUTION,
        targetId: r.id,
        baseWeapon: r.baseWeapon,
        catalystPassive: r.catalystPassive,
        name: r.name,
        currentLevel: wDef.maxLevel,
        nextLevel: wDef.maxLevel + 1,
        maxLevel: wDef.maxLevel,
        isNew: false,
        isEvolution: true,
        evolutionReady: true,
        synergyHint: getSynergyHints(r.baseWeapon).find((h) => h.recipeId === r.id) || null,
        nextVisualTier: wDef.maxLevel + 1,
        deltaSummary: diff.deltaSummary,
        weight: evolutionWeight,
        meta: clone(r.meta),
      });
    }

    // 2. Weapons (new if slots open, or rank-up if owned & not maxed & not evolved)
    for (const def of weaponDefs) {
      const st = weaponState.get(def.id);
      if (!st && weaponsFull) continue;
      if (st && (st.isEvolved || st.level >= def.maxLevel)) continue;
      const curLv = st ? st.level : 0;
      const nxtLv = curLv + 1;
      const diff = getNextLevelDiff(def.id);
      const hints = getSynergyHints(def.id);
      const primaryHint = hints.find((h) => !h.isEvolved) || hints[0] || null;
      candidates.push({
        id: "weapon:" + def.id,
        kind: WEAPON_DRAFT_KINDS.WEAPON,
        targetId: def.id,
        name: def.name,
        currentLevel: curLv,
        nextLevel: nxtLv,
        maxLevel: def.maxLevel,
        isNew: curLv === 0,
        isEvolution: false,
        evolutionReady: Boolean(primaryHint?.evolutionReady),
        synergyHint: primaryHint,
        nextVisualTier: nxtLv,
        deltaSummary: diff.deltaSummary,
        weight: def.weight,
        meta: clone(def.meta),
      });
    }

    // 3. Passives (new if slots open, or rank-up if owned & not maxed)
    for (const def of passiveDefs) {
      const st = passiveState.get(def.id);
      if (!st && passivesFull) continue;
      if (st && st.level >= def.maxLevel) continue;
      const curLv = st ? st.level : 0;
      const nxtLv = curLv + 1;
      const diff = getNextLevelDiff(def.id);
      const hints = getSynergyHints(def.id);
      const primaryHint = hints.find((h) => h.partnerOwned && !h.isEvolved) || hints[0] || null;
      candidates.push({
        id: "passive:" + def.id,
        kind: WEAPON_DRAFT_KINDS.PASSIVE,
        targetId: def.id,
        name: def.name,
        currentLevel: curLv,
        nextLevel: nxtLv,
        maxLevel: def.maxLevel,
        isNew: curLv === 0,
        isEvolution: false,
        evolutionReady: Boolean(primaryHint?.evolutionReady),
        synergyHint: primaryHint,
        nextVisualTier: null,
        deltaSummary: diff.deltaSummary,
        weight: def.weight,
        meta: clone(def.meta),
      });
    }

    return candidates;
  }

  function makeFallbackChoice() {
    return {
      id: "fallback:" + (fallbackCard.id || "fallback"),
      kind: WEAPON_DRAFT_KINDS.FALLBACK,
      targetId: fallbackCard.id || "fallback",
      name: fallbackCard.name || "Bonus",
      currentLevel: 0,
      nextLevel: 0,
      maxLevel: 0,
      isNew: false,
      isEvolution: false,
      evolutionReady: false,
      synergyHint: null,
      nextVisualTier: null,
      deltaSummary: fallbackCard.deltaSummary || "Bonus",
      weight: 1,
      meta: clone(fallbackCard.meta || {}),
    };
  }

  function draftChoices(opts = {}) {
    const count = opts.count !== undefined ? assertWhole(who + ".draftChoices", "count", opts.count, 0) : 3;
    if (count === 0) return [];
    const rngOverride = typeof opts.rng === "function" ? opts.rng : null;

    const pool = buildCandidatePool();
    if (pool.length === 0) {
      return [makeFallbackChoice()];
    }

    const picked = [];
    const remaining = pool.slice();

    // Guaranteed first eligible evolution if enabled
    if (guaranteedEvolution) {
      const evoIdx = remaining.findIndex((c) => c.kind === WEAPON_DRAFT_KINDS.EVOLUTION);
      if (evoIdx >= 0) {
        picked.push(remaining.splice(evoIdx, 1)[0]);
      }
    }

    while (picked.length < count && remaining.length > 0) {
      let totalWeight = 0;
      for (const c of remaining) totalWeight += c.weight > 0 ? c.weight : 1;
      const roll = nextRand(rngOverride) * totalWeight;
      let acc = 0;
      let chosenIdx = remaining.length - 1;
      for (let i = 0; i < remaining.length; i++) {
        acc += remaining[i].weight > 0 ? remaining[i].weight : 1;
        if (roll < acc) {
          chosenIdx = i;
          break;
        }
      }
      picked.push(remaining.splice(chosenIdx, 1)[0]);
    }

    return picked;
  }

  function applyPick(choiceOrId, opts = {}) {
    let kind = null;
    let targetId = null;
    if (isObj(choiceOrId)) {
      kind = choiceOrId.kind;
      targetId = choiceOrId.targetId || choiceOrId.id;
    } else if (typeof choiceOrId === "string" && choiceOrId.length > 0) {
      if (choiceOrId.startsWith("evo:")) {
        kind = WEAPON_DRAFT_KINDS.EVOLUTION;
        targetId = choiceOrId.slice(4);
      } else if (choiceOrId.startsWith("weapon:")) {
        kind = WEAPON_DRAFT_KINDS.WEAPON;
        targetId = choiceOrId.slice(7);
      } else if (choiceOrId.startsWith("passive:")) {
        kind = WEAPON_DRAFT_KINDS.PASSIVE;
        targetId = choiceOrId.slice(8);
      } else if (choiceOrId.startsWith("fallback:")) {
        kind = WEAPON_DRAFT_KINDS.FALLBACK;
        targetId = choiceOrId.slice(9);
      } else if (recipeMap.has(choiceOrId)) {
        kind = WEAPON_DRAFT_KINDS.EVOLUTION;
        targetId = choiceOrId;
      } else if (weaponMap.has(choiceOrId)) {
        kind = WEAPON_DRAFT_KINDS.WEAPON;
        targetId = choiceOrId;
      } else if (passiveMap.has(choiceOrId)) {
        kind = WEAPON_DRAFT_KINDS.PASSIVE;
        targetId = choiceOrId;
      } else if (choiceOrId === fallbackCard.id) {
        kind = WEAPON_DRAFT_KINDS.FALLBACK;
        targetId = choiceOrId;
      }
    }
    if (!kind || !targetId) {
      throw new RangeError(who + ".applyPick: unrecognized pick " + JSON.stringify(choiceOrId));
    }

    let result;
    if (kind === WEAPON_DRAFT_KINDS.EVOLUTION) {
      result = triggerEvolution(targetId, opts);
    } else if (kind === WEAPON_DRAFT_KINDS.WEAPON) {
      result = levelUpWeapon(targetId, opts);
    } else if (kind === WEAPON_DRAFT_KINDS.PASSIVE) {
      result = levelUpPassive(targetId, opts);
    } else if (kind === WEAPON_DRAFT_KINDS.FALLBACK) {
      fallbackPicks++;
      result = { type: "fallback", fallbackId: targetId, atSec: currentSec(opts.atSec), meta: clone(fallbackCard.meta || {}) };
    } else {
      throw new RangeError(who + ".applyPick: unsupported kind " + kind);
    }

    pickHistory.push({ kind, targetId, atSec: currentSec(opts.atSec) });
    return result;
  }

  // ---------------------------------------------------------------- progression-system v1.1 plugin
  function progressionPlugin() {
    return {
      name: "weapon-progression",
      metaModifiers() {
        const agg = aggregatePassiveModifiers();
        const numeric = {};
        for (const k of Object.keys(agg)) {
          if (fin(agg[k])) numeric[k] = agg[k];
        }
        return numeric;
      },
      onDraftPool({ pool }) {
        if (!Array.isArray(pool)) return pool;
        const hints = getSynergyHints();
        const readyCount = getEligibleEvolutions().length;
        return pool.map((card) => {
          if (!isObj(card)) return card;
          const next = clone(card);
          const related = hints.find((h) => h.baseWeapon === card.id || h.catalystPassive === card.id);
          if (related) {
            next.meta = Object.assign({}, next.meta || {}, {
              synergyBadge: related.badge,
              evolutionReady: related.evolutionReady,
              partnerId: related.partnerId,
            });
          } else if (readyCount > 0) {
            next.meta = Object.assign({}, next.meta || {}, { eligibleEvolutions: readyCount });
          }
          return next;
        });
      },
      onLevelUp(rec) {
        if (rec && fin(rec.atSec)) elapsedSec = Math.max(elapsedSec, rec.atSec);
      },
    };
  }

  // ---------------------------------------------------------------- telemetry & Bot Sight
  function getBuildSummary(externalModifiers) {
    const weapons = [];
    let totalEstimatedDps = 0;
    let totalIntensity = 0;
    let peakWeaponIntensity = 0;
    let totalParticleBudget = 0;
    let totalAdditiveBudget = 0;

    for (const def of weaponDefs) {
      const st = weaponState.get(def.id);
      if (!st) continue;
      const stats = getWeaponStats(def.id, externalModifiers);
      const vis = getVisualProfile(def.id);
      const dps = estimateWeaponDps(stats);
      totalEstimatedDps += dps;
      totalIntensity += vis.intensity;
      if (vis.intensity > peakWeaponIntensity) peakWeaponIntensity = vis.intensity;
      totalParticleBudget += vis.particleBudget;
      totalAdditiveBudget += vis.additiveBudget;
      weapons.push({
        id: def.id,
        name: st.isEvolved && st.evolvedName ? st.evolvedName : def.name,
        baseName: def.name,
        level: st.level,
        maxLevel: def.maxLevel,
        isEvolved: st.isEvolved,
        evolvedName: st.evolvedName,
        evolvedRecipeId: st.evolvedRecipeId,
        evolvedAtSec: st.evolvedAtSec,
        visualTier: vis.tier,
        scale: vis.scale,
        intensity: vis.intensity,
        estimatedDps: dps,
        resolvedStats: stats,
        vfxFlags: vis.vfxFlags,
      });
    }

    const passives = [];
    for (const def of passiveDefs) {
      const st = passiveState.get(def.id);
      if (!st) continue;
      passives.push({
        id: def.id,
        name: def.name,
        level: st.level,
        maxLevel: def.maxLevel,
        modifiers: getPassiveModifiersFor(def.id, st.level),
      });
    }

    const violations = [];
    if (peakWeaponIntensity > readabilityBudget.maxWeaponIntensity) {
      violations.push("peakWeaponIntensity " + round4(peakWeaponIntensity) + " > " + readabilityBudget.maxWeaponIntensity);
    }
    if (round4(totalIntensity) > readabilityBudget.maxTotalIntensity) {
      violations.push("totalIntensity " + round4(totalIntensity) + " > " + readabilityBudget.maxTotalIntensity);
    }
    if (totalParticleBudget > readabilityBudget.maxTotalParticles) {
      violations.push("totalParticleBudget " + totalParticleBudget + " > " + readabilityBudget.maxTotalParticles);
    }
    if (totalAdditiveBudget > readabilityBudget.maxTotalAdditive) {
      violations.push("totalAdditiveBudget " + totalAdditiveBudget + " > " + readabilityBudget.maxTotalAdditive);
    }

    return {
      weapons,
      passives,
      slots: {
        weaponsUsed: weaponState.size,
        maxWeapons,
        passivesUsed: passiveState.size,
        maxPassives,
      },
      unlockedEvolutions: clone(unlockedEvolutions),
      eligibleEvolutions: getEligibleEvolutions().map((r) => r.id),
      synergyHints: getSynergyHints(),
      totalEstimatedDps: round4(totalEstimatedDps),
      totalPicks: pickHistory.length,
      fallbackPicks,
      evolutionCount: unlockedEvolutions.length,
      elapsedSec: round4(elapsedSec),
      readabilityBudget: {
        totalIntensity: round4(totalIntensity),
        maxTotalIntensity: readabilityBudget.maxTotalIntensity,
        peakWeaponIntensity: round4(peakWeaponIntensity),
        maxWeaponIntensity: readabilityBudget.maxWeaponIntensity,
        totalParticleBudget,
        maxTotalParticles: readabilityBudget.maxTotalParticles,
        totalAdditiveBudget,
        maxTotalAdditive: readabilityBudget.maxTotalAdditive,
        withinBudget: violations.length === 0,
        violations,
      },
    };
  }

  function getStats(externalModifiers) {
    return getBuildSummary(externalModifiers);
  }

  // ---------------------------------------------------------------- serialization
  function serialize() {
    const weapons = {};
    for (const [k, v] of weaponState.entries()) weapons[k] = clone(v);
    const passives = {};
    for (const [k, v] of passiveState.entries()) passives[k] = clone(v);
    return {
      version: VERSION,
      elapsedSec: round4(elapsedSec),
      weapons,
      passives,
      unlockedEvolutions: clone(unlockedEvolutions),
      pickHistory: clone(pickHistory),
      fallbackPicks,
      rngState: internalPrng.getState(),
    };
  }

  function hydrate(snap) {
    if (!isObj(snap)) throw new TypeError(who + ".hydrate: snapshot must be an object");
    weaponState.clear();
    passiveState.clear();
    unlockedEvolutions.length = 0;
    pickHistory.length = 0;
    recentEvents.length = 0;

    elapsedSec = fin(snap.elapsedSec) ? Math.max(0, snap.elapsedSec) : 0;
    fallbackPicks = Number.isInteger(snap.fallbackPicks) ? Math.max(0, snap.fallbackPicks) : 0;

    if (isObj(snap.weapons)) {
      for (const id of Object.keys(snap.weapons)) {
        if (!weaponMap.has(id)) throw new RangeError(who + ".hydrate: unknown weapon " + id);
        const def = weaponMap.get(id);
        const s = snap.weapons[id];
        weaponState.set(id, {
          level: Math.max(1, Math.min(def.maxLevel, Number.isInteger(s.level) ? s.level : 1)),
          isEvolved: Boolean(s.isEvolved),
          evolvedRecipeId: s.evolvedRecipeId || null,
          evolvedName: s.evolvedName || null,
          evolvedAtSec: fin(s.evolvedAtSec) ? round4(s.evolvedAtSec) : null,
        });
      }
    }
    if (isObj(snap.passives)) {
      for (const id of Object.keys(snap.passives)) {
        if (!passiveMap.has(id)) throw new RangeError(who + ".hydrate: unknown passive " + id);
        const def = passiveMap.get(id);
        const s = snap.passives[id];
        passiveState.set(id, {
          level: Math.max(1, Math.min(def.maxLevel, Number.isInteger(s.level) ? s.level : 1)),
        });
      }
    }
    if (Array.isArray(snap.unlockedEvolutions)) {
      for (const e of snap.unlockedEvolutions) unlockedEvolutions.push(clone(e));
    }
    if (Array.isArray(snap.pickHistory)) {
      for (const p of snap.pickHistory) pickHistory.push(clone(p));
    }
    if (isObj(snap.rngState)) internalPrng.setState(snap.rngState);
    return api;
  }

  const api = {
    // queries
    hasWeapon,
    hasPassive,
    getWeaponLevel,
    getPassiveLevel,
    isEvolved,
    getWeaponStats,
    getVisualProfile,
    getNextLevelDiff,
    getEligibleEvolutions,
    getSynergyHints,
    getPassiveModifiers: aggregatePassiveModifiers,
    toEffectsConfig: (weaponId, extraOpts) => toEffectsConfig(getVisualProfile(weaponId), extraOpts),
    estimateWeaponDps: (weaponId, externalModifiers) => estimateWeaponDps(getWeaponStats(weaponId, externalModifiers)),
    // mutations
    levelUpWeapon,
    levelUpPassive,
    triggerEvolution,
    draftChoices,
    applyPick,
    setTime: (sec) => { assertNonNeg(who + ".setTime", "sec", sec); elapsedSec = round4(sec); return elapsedSec; },
    advanceTime: (dt) => { assertNonNeg(who + ".advanceTime", "dt", dt); elapsedSec = round4(elapsedSec + dt); return elapsedSec; },
    // integrations & telemetry
    progressionPlugin,
    getStats,
    getBuildSummary,
    getRecentEvents: () => clone(recentEvents),
    serialize,
    hydrate,
    definitions: () => ({ weapons: clone(weaponDefs), passives: clone(passiveDefs), recipes: clone(recipeDefs) }),
  };

  return api;
}

// ------------------------------------------------------------------ simulator & verifier
function pickByStrategy(choices, strategy, targetRecipe) {
  if (choices.length === 0) return null;
  if (strategy === "first") return choices[0];

  // Always prefer evolutions first in evolution-first or targeted strategy
  const evo = choices.find((c) => c.kind === WEAPON_DRAFT_KINDS.EVOLUTION && (!targetRecipe || c.targetId === targetRecipe.id));
  if (evo) return evo;
  const anyEvo = choices.find((c) => c.kind === WEAPON_DRAFT_KINDS.EVOLUTION);
  if (anyEvo) return anyEvo;

  if (targetRecipe) {
    const baseChoice = choices.find((c) => c.kind === WEAPON_DRAFT_KINDS.WEAPON && c.targetId === targetRecipe.baseWeapon);
    if (baseChoice) return baseChoice;
    const catChoice = choices.find((c) => c.kind === WEAPON_DRAFT_KINDS.PASSIVE && c.targetId === targetRecipe.catalystPassive);
    if (catChoice) return catChoice;
  }

  if (strategy === "balanced") {
    // Prefer upgrading owned items to reach evolutions cleanly
    const upgrade = choices.find((c) => !c.isNew && c.kind !== WEAPON_DRAFT_KINDS.FALLBACK);
    if (upgrade) return upgrade;
  }

  // evolution-first: prefer items with synergy hints or upgrades
  const synergy = choices.find((c) => c.synergyHint && !c.synergyHint.isEvolved);
  if (synergy) return synergy;
  return choices[0];
}

/**
 * Deterministic headless simulation of a 6-ring / N-draft weapon progression run.
 */
export function simulateWeaponProgression(config = {}, opts = {}) {
  const drafts = Number.isInteger(opts.drafts) ? opts.drafts : 28;
  const draftCount = Number.isInteger(opts.draftCount) ? opts.draftCount : 3;
  const seed = Number.isInteger(opts.seed) ? opts.seed : 1337;
  const ringDurationSec = fin(opts.ringDurationSec) ? opts.ringDurationSec : 45;
  const strategy = typeof opts.strategy === "string" ? opts.strategy : "evolution-first";
  const targetRecipe = opts.targetRecipe || null;

  const wp = createWeaponProgression(Object.assign({}, config, {
    seed,
    rng: typeof opts.rng === "function" ? opts.rng : undefined,
  }));

  let emptyDrafts = 0;
  const log = [];
  const dtPerDraft = drafts > 0 ? (ringDurationSec * 6) / drafts : 10;

  for (let i = 0; i < drafts; i++) {
    wp.advanceTime(dtPerDraft);
    const choices = wp.draftChoices({ count: draftCount });
    if (!Array.isArray(choices) || choices.length === 0) {
      emptyDrafts++;
      continue;
    }
    const pick = pickByStrategy(choices, strategy, targetRecipe);
    const res = wp.applyPick(pick);
    log.push({
      step: i + 1,
      atSec: round4((i + 1) * dtPerDraft),
      offered: choices.map((c) => c.id),
      picked: pick.id,
      kind: pick.kind,
      type: res.type,
    });
  }

  const summary = wp.getBuildSummary();
  return {
    seed,
    drafts,
    emptyDrafts,
    log,
    summary,
    snapshot: wp.serialize(),
  };
}

/**
 * Headless verifier for weapon progression configs:
 * checks definitions, recipe reachability within a 6-ring run, monotonic visual scaling,
 * Effects v2 readability budgets, determinism, and serialize/hydrate round-trip.
 */
export function verifyWeaponProgression(config = {}, opts = {}) {
  const checks = [];
  const errors = [];
  const maxDrafts = Number.isInteger(opts.maxDrafts) ? opts.maxDrafts : 28;
  const seed = Number.isInteger(opts.seed) ? opts.seed : 1337;

  const record = (name, ok, detail) => {
    checks.push({ name, ok: Boolean(ok), detail });
    if (!ok) errors.push(name + ": " + detail);
  };

  let wp;
  try {
    wp = createWeaponProgression(Object.assign({}, config, { seed }));
  } catch (err) {
    record("definitions", false, String(err.message || err));
    return { ok: false, passed: 0, failed: 1, checks, errors, summary: null };
  }

  const defs = wp.definitions();
  const wMap = new Map(defs.weapons.map((w) => [w.id, w]));
  const pMap = new Map(defs.passives.map((p) => [p.id, p]));

  // 1. Definitions integrity
  const defIssues = [];
  for (const r of defs.recipes) {
    const w = wMap.get(r.baseWeapon);
    const p = pMap.get(r.catalystPassive);
    if (!w) defIssues.push("recipe " + r.id + " references missing baseWeapon " + r.baseWeapon);
    else if (r.requiresWeaponLevel > w.maxLevel) {
      defIssues.push("recipe " + r.id + " requiresWeaponLevel " + r.requiresWeaponLevel + " > maxLevel " + w.maxLevel);
    }
    if (!p) defIssues.push("recipe " + r.id + " references missing catalystPassive " + r.catalystPassive);
    else if (r.requiresPassiveLevel > p.maxLevel) {
      defIssues.push("recipe " + r.id + " requiresPassiveLevel " + r.requiresPassiveLevel + " > maxLevel " + p.maxLevel);
    }
  }
  record("definitions", defIssues.length === 0, defIssues.length === 0 ? "all weapons, passives, and recipes valid" : defIssues.join("; "));

  // 2. Recipe reachability within 6-ring run & zero empty drafts
  const reachIssues = [];
  const baseSim = simulateWeaponProgression(config, { drafts: maxDrafts, seed });
  if (baseSim.emptyDrafts > 0) reachIssues.push("observed " + baseSim.emptyDrafts + " empty drafts");
  for (const r of defs.recipes) {
    if (!wMap.has(r.baseWeapon) || !pMap.has(r.catalystPassive)) continue;
    let reached = false;
    // Try up to 4 deterministic seeds targeting this recipe
    for (let s = 0; s < 4 && !reached; s++) {
      const sim = simulateWeaponProgression(config, {
        drafts: maxDrafts,
        seed: seed + s * 97,
        strategy: "evolution-first",
        targetRecipe: r,
      });
      if (sim.emptyDrafts > 0) reachIssues.push("empty draft during reachability test for " + r.id);
      if (sim.summary.unlockedEvolutions.some((e) => e.recipeId === r.id)) {
        reached = true;
      }
    }
    if (!reached) {
      reachIssues.push("recipe " + r.id + " unreachable within " + maxDrafts + " drafts");
    }
  }
  record("reachability", reachIssues.length === 0, reachIssues.length === 0 ? "all " + defs.recipes.length + " recipes reachable within " + maxDrafts + " drafts" : reachIssues.join("; "));

  // 3. Monotonic visual scaling (Lv 1 <= ... <= Max < Evolved)
  const visIssues = [];
  for (const w of defs.weapons) {
    const recipe = defs.recipes.find((r) => r.baseWeapon === w.id);
    const profiles = [];
    for (let lv = 1; lv <= w.maxLevel; lv++) {
      profiles.push(resolveVisualProfile(w, lv, { evolvedVisual: recipe?.evolvedVisual }));
    }
    const evoProfile = resolveVisualProfile(w, "evolved", { isEvolved: true, evolvedVisual: recipe?.evolvedVisual });
    for (let i = 1; i < profiles.length; i++) {
      const prev = profiles[i - 1];
      const cur = profiles[i];
      if (cur.scale < prev.scale) visIssues.push(w.id + " scale regressed at Lv " + (i + 1));
      if (cur.intensity < prev.intensity) visIssues.push(w.id + " intensity regressed at Lv " + (i + 1));
      if (cur.ribbonWidth < prev.ribbonWidth) visIssues.push(w.id + " ribbonWidth regressed at Lv " + (i + 1));
      if (cur.trailLength < prev.trailLength) visIssues.push(w.id + " trailLength regressed at Lv " + (i + 1));
    }
    const maxP = profiles[profiles.length - 1];
    if (evoProfile.tier !== w.maxLevel + 1) visIssues.push(w.id + " evolved tier != maxLevel + 1");
    if (evoProfile.scale < maxP.scale || evoProfile.intensity < maxP.intensity || evoProfile.ribbonWidth < maxP.ribbonWidth || evoProfile.trailLength < maxP.trailLength) {
      visIssues.push(w.id + " evolved visual regressed below Max level");
    }
    const strictlyStronger = evoProfile.scale > maxP.scale || evoProfile.intensity > maxP.intensity || evoProfile.ribbonWidth > maxP.ribbonWidth || evoProfile.trailLength > maxP.trailLength;
    if (!strictlyStronger) {
      visIssues.push(w.id + " evolved visual is not strictly stronger than Max level");
    }
  }
  record("visualMonotonicity", visIssues.length === 0, visIssues.length === 0 ? "all " + defs.weapons.length + " weapons scale monotonically through Evolved" : visIssues.join("; "));

  // 4. Readability budget check (per-weapon intensity <= maxWeaponIntensity & full evolved loadout within budget)
  const budget = Object.assign({}, DEFAULT_READABILITY_BUDGET, isObj(config.readabilityBudget) ? config.readabilityBudget : {});
  const budgetIssues = [];
  const evolvedProfiles = defs.weapons.map((w) => {
    const recipe = defs.recipes.find((r) => r.baseWeapon === w.id);
    return { id: w.id, profile: resolveVisualProfile(w, "evolved", { isEvolved: true, evolvedVisual: recipe?.evolvedVisual }) };
  });
  for (const ep of evolvedProfiles) {
    if (ep.profile.intensity > budget.maxWeaponIntensity) {
      budgetIssues.push(ep.id + " evolved intensity " + ep.profile.intensity + " > " + budget.maxWeaponIntensity);
    }
  }
  const maxW = Number.isInteger(config.maxWeapons) ? config.maxWeapons : 6;
  const topByParticles = evolvedProfiles.slice().sort((a, b) => b.profile.particleBudget - a.profile.particleBudget).slice(0, maxW);
  const sumParticles = topByParticles.reduce((s, e) => s + e.profile.particleBudget, 0);
  const sumAdditive = topByParticles.reduce((s, e) => s + e.profile.additiveBudget, 0);
  const sumIntensity = round4(topByParticles.reduce((s, e) => s + e.profile.intensity, 0));
  if (sumParticles > budget.maxTotalParticles) budgetIssues.push("full evolved loadout particleBudget " + sumParticles + " > " + budget.maxTotalParticles);
  if (sumAdditive > budget.maxTotalAdditive) budgetIssues.push("full evolved loadout additiveBudget " + sumAdditive + " > " + budget.maxTotalAdditive);
  if (sumIntensity > budget.maxTotalIntensity) budgetIssues.push("full evolved loadout intensity " + sumIntensity + " > " + budget.maxTotalIntensity);
  record("readabilityBudget", budgetIssues.length === 0, budgetIssues.length === 0 ? "evolved loadout within readability ceiling (particles=" + sumParticles + "/" + budget.maxTotalParticles + ", additive=" + sumAdditive + "/" + budget.maxTotalAdditive + ")" : budgetIssues.join("; "));

  // 5. Determinism check
  const simA = simulateWeaponProgression(config, { drafts: maxDrafts, seed });
  const simB = simulateWeaponProgression(config, { drafts: maxDrafts, seed });
  const detOk = JSON.stringify(simA.log) === JSON.stringify(simB.log) && JSON.stringify(simA.summary) === JSON.stringify(simB.summary);
  record("determinism", detOk, detOk ? "identical runs on seed " + seed : "runs diverged on identical seed " + seed);

  // 6. Serialization round-trip check
  const wp1 = createWeaponProgression(Object.assign({}, config, { seed }));
  for (let i = 0; i < Math.min(6, maxDrafts); i++) {
    wp1.advanceTime(15);
    const ch = wp1.draftChoices({ count: 3 });
    if (ch.length > 0) wp1.applyPick(ch[0]);
  }
  const snap = wp1.serialize();
  const wp2 = createWeaponProgression(Object.assign({}, config, { seed: seed + 999 }));
  wp2.hydrate(snap);
  const serSameSummary = JSON.stringify(wp1.getBuildSummary()) === JSON.stringify(wp2.getBuildSummary());
  const nextA = wp1.draftChoices({ count: 3 });
  const nextB = wp2.draftChoices({ count: 3 });
  const serSameNext = JSON.stringify(nextA) === JSON.stringify(nextB);
  record("serialization", serSameSummary && serSameNext, serSameSummary && serSameNext ? "serialize/hydrate preserved build summary and future RNG drafts" : "serialize/hydrate mismatch");

  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  return {
    ok: failed === 0,
    passed,
    failed,
    checks,
    errors,
    summary: baseSim.summary,
  };
}

export default {
  NAME,
  VERSION,
  STATUS,
  WEAPON_DRAFT_KINDS,
  DEFAULT_VISUAL_TIERS,
  DEFAULT_READABILITY_BUDGET,
  resolveWeaponStats,
  resolveVisualProfile,
  toEffectsConfig,
  estimateWeaponDps,
  createWeaponProgression,
  simulateWeaponProgression,
  verifyWeaponProgression,
};
