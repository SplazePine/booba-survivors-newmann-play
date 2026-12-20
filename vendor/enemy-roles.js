// Enemy Roles, Telegraphs and Spatial Hash Grid v1 (PROPOSED, not DONE). Phase 1 of the Survivors Wave, Swarm and Role
// Systems blueprint. Five distinct enemy roles (fodder, bruiser, ranged, dasher, miniboss) driven by one deterministic
// state machine (APPROACH, WINDUP, COMMIT, RECOVERY, STAGGER, DEAD), plain telegraph geometry descriptors for
// Sprite System v2.7 drawing, and a spatial hash grid with circle queries, nearest lookup and soft separation.
// Pure ESM, zero dependencies, deterministic (seeded rng only, no clock). The module returns data and events only:
// it never draws, never touches a canvas, and never changes game entities it is handed for queries.

export const NAME = "enemy-roles";
export const VERSION = "1.0.0-proposed";
export const STATUS = "PROPOSED";

export const STATES = Object.freeze(["APPROACH", "WINDUP", "COMMIT", "RECOVERY", "STAGGER", "DEAD"]);
export const TELEGRAPH_KINDS = Object.freeze(["lane", "circle", "arc"]);
export const MIN_WINDUP_SEC = 0.45;
export const ROLE_MIN_WINDUP = Object.freeze({ fodder: null, bruiser: 0.55, ranged: 0.55, dasher: 0.5, miniboss: 0.65 });

const TAU = Math.PI * 2;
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
function frac01(who, field, v) { num(who, field, v); if (v < 0 || v > 1) throw rangeErr(who, field, v, "must be from 0 to 1"); return v; }
function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function obj(who, field, v) { if (!isObj(v)) throw new TypeError(who + ": " + field + " must be an object"); return v; }
function str(who, field, v) { if (typeof v !== "string" || v.length === 0) throw new TypeError(who + ": " + field + " must be a non-empty string"); return v; }
function point(who, field, p) { obj(who, field, p); num(who, field + ".x", p.x); num(who, field + ".y", p.y); return p; }
function round4(v) { return Math.round(v * 10000) / 10000; }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function wrapAngle(a) { a = a % TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; }
function angleTo(ax, ay, bx, by) { return Math.atan2(by - ay, bx - ax); }
function opt(o, k, d) { return o[k] === undefined ? d : o[k]; }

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

// ---------------------------------------------------------------- roles
const ATTACK_FIELDS = ["id", "kind", "windupSec", "commitSec", "recoverySec", "damage", "range", "radius", "arcSpan", "length", "width", "dashSpeed", "projectileSpeed", "projectileRadius", "iframeSec", "weight"];

function validateAttack(who, f, a, roleMin) {
  obj(who, f, a);
  const out = {
    id: str(who, f + ".id", a.id),
    kind: a.kind,
    windupSec: pos(who, f + ".windupSec", a.windupSec),
    commitSec: pos(who, f + ".commitSec", a.commitSec),
    recoverySec: nonNeg(who, f + ".recoverySec", a.recoverySec),
    damage: whole(who, f + ".damage", a.damage, 1),
    range: pos(who, f + ".range", a.range),
    iframeSec: nonNeg(who, f + ".iframeSec", opt(a, "iframeSec", 0.6)),
    weight: pos(who, f + ".weight", opt(a, "weight", 1)),
  };
  if (!TELEGRAPH_KINDS.includes(a.kind)) throw new RangeError(who + ": " + f + ".kind is " + show(a.kind) + " (must be lane, circle or arc)");
  if (roleMin !== null && roleMin !== undefined && out.windupSec < roleMin - EPS) throw rangeErr(who, f + ".windupSec", a.windupSec, "must be >= " + roleMin + " for this role");
  if (out.windupSec < MIN_WINDUP_SEC - EPS) throw rangeErr(who, f + ".windupSec", a.windupSec, "must be >= MIN_WINDUP_SEC " + MIN_WINDUP_SEC);
  if (a.kind === "circle") { out.radius = pos(who, f + ".radius", a.radius); out.anchor = opt(a, "anchor", "self"); }
  if (a.kind === "arc") { out.radius = pos(who, f + ".radius", a.radius); out.arcSpan = pos(who, f + ".arcSpan", a.arcSpan); if (out.arcSpan > TAU) throw rangeErr(who, f + ".arcSpan", a.arcSpan, "must be <= 2*PI"); }
  if (a.kind === "lane") { out.length = pos(who, f + ".length", a.length); out.width = pos(who, f + ".width", a.width); }
  if (a.kind === "circle" && out.anchor !== "self" && out.anchor !== "target") throw new RangeError(who + ": " + f + ".anchor must be \"self\" or \"target\"");
  if (a.dashSpeed !== undefined) out.dashSpeed = pos(who, f + ".dashSpeed", a.dashSpeed);
  if (a.projectileSpeed !== undefined) { out.projectileSpeed = pos(who, f + ".projectileSpeed", a.projectileSpeed); out.projectileRadius = pos(who, f + ".projectileRadius", opt(a, "projectileRadius", 6)); }
  for (const k of Object.keys(a)) if (!ATTACK_FIELDS.includes(k) && k !== "anchor") throw new RangeError(who + ": " + f + "." + k + " is not an attack field");
  return Object.freeze(out);
}

function validateRole(who, id, r) {
  obj(who, "role " + id, r);
  const f = "role " + id + ".";
  const attacks = r.attacks === undefined ? [] : r.attacks;
  if (!Array.isArray(attacks)) throw new TypeError(who + ": " + f + "attacks must be an array");
  const base = r.baseRole === undefined ? id : str(who, f + "baseRole", r.baseRole);
  const roleMin = ROLE_MIN_WINDUP[base] === undefined ? MIN_WINDUP_SEC : ROLE_MIN_WINDUP[base];
  const role = {
    id,
    baseRole: base,
    name: r.name === undefined ? id : str(who, f + "name", r.name),
    hp: whole(who, f + "hp", r.hp, 1),
    contactDamage: whole(who, f + "contactDamage", r.contactDamage, 1),
    speed: nonNeg(who, f + "speed", r.speed),
    threatWeight: pos(who, f + "threatWeight", r.threatWeight),
    knockbackResist: frac01(who, f + "knockbackResist", opt(r, "knockbackResist", 0)),
    poise: nonNeg(who, f + "poise", opt(r, "poise", 0)),
    poiseRecoverSec: pos(who, f + "poiseRecoverSec", opt(r, "poiseRecoverSec", 3)),
    staggerSec: pos(who, f + "staggerSec", opt(r, "staggerSec", 0.6)),
    radius: pos(who, f + "radius", opt(r, "radius", 18)),
    iframeSec: nonNeg(who, f + "iframeSec", opt(r, "iframeSec", 0.6)),
    contactIframeSec: nonNeg(who, f + "contactIframeSec", opt(r, "contactIframeSec", opt(r, "iframeSec", 0.6))),
    fixedHp: r.fixedHp === true,
    fixedContactDamage: r.fixedContactDamage === true,
    band: r.band === undefined ? null : null,
    attacks: attacks.map((a, i) => validateAttack(who, f + "attacks[" + i + "]", a, roleMin)),
    attackChoice: opt(r, "attackChoice", "cycle"),
    reward: r.reward === undefined ? null : clone(obj(who, f + "reward", r.reward)),
  };
  if (r.band !== undefined && r.band !== null) {
    obj(who, f + "band", r.band);
    const lo = pos(who, f + "band.min", r.band.min), hi = pos(who, f + "band.max", r.band.max);
    if (!(hi > lo)) throw rangeErr(who, f + "band.max", r.band.max, "must be > band.min");
    role.band = Object.freeze({ min: lo, max: hi, orbitSpeed: nonNeg(who, f + "band.orbitSpeed", opt(r.band, "orbitSpeed", 0.9)) });
  }
  if (role.attackChoice !== "cycle" && role.attackChoice !== "rng") throw new RangeError(who + ": " + f + "attackChoice must be \"cycle\" or \"rng\"");
  const ids = new Set();
  for (const a of role.attacks) { if (ids.has(a.id)) throw new RangeError(who + ": " + f + "duplicate attack id " + a.id); ids.add(a.id); }
  return Object.freeze(role);
}

export const DEFAULT_ROLES = Object.freeze({
  fodder: Object.freeze({
    id: "fodder", name: "Fodder Swarmer", hp: 1, contactDamage: 1, speed: 110, threatWeight: 0.25, knockbackResist: 0,
    poise: 0, radius: 12, iframeSec: 0.6, contactIframeSec: 0.6, fixedHp: true, fixedContactDamage: true, attacks: Object.freeze([]),
  }),
  bruiser: Object.freeze({
    id: "bruiser", name: "Tanky Bruiser", hp: 14, contactDamage: 3, speed: 44, threatWeight: 5, knockbackResist: 0.7,
    poise: 6, poiseRecoverSec: 3, staggerSec: 0.8, radius: 24, iframeSec: 0.8, contactIframeSec: 0.8,
    attacks: Object.freeze([Object.freeze({ id: "slam", kind: "circle", anchor: "self", windupSec: 0.9, commitSec: 0.15, recoverySec: 1.1, damage: 3, range: 95, radius: 105, iframeSec: 0.8 })]),
  }),
  ranged: Object.freeze({
    id: "ranged", name: "Ranged Threat", hp: 5, contactDamage: 2, speed: 72, threatWeight: 3, knockbackResist: 0.1,
    poise: 0, radius: 18, iframeSec: 0.6, contactIframeSec: 0.6,
    band: Object.freeze({ min: 220, max: 300, orbitSpeed: 0.9 }),
    attacks: Object.freeze([Object.freeze({ id: "shot", kind: "lane", windupSec: 0.7, commitSec: 0.1, recoverySec: 0.8, damage: 2, range: 340, length: 360, width: 14, projectileSpeed: 230, projectileRadius: 6, iframeSec: 0.6 })]),
  }),
  dasher: Object.freeze({
    id: "dasher", name: "Dash Charger", hp: 9, contactDamage: 3, speed: 62, threatWeight: 4, knockbackResist: 0.3,
    poise: 2, poiseRecoverSec: 3, staggerSec: 0.6, radius: 20, iframeSec: 0.8, contactIframeSec: 0.8,
    attacks: Object.freeze([Object.freeze({ id: "lunge", kind: "lane", windupSec: 0.6, commitSec: 0.55, recoverySec: 0.8, damage: 3, range: 300, length: 260, width: 44, dashSpeed: 420, iframeSec: 0.8 })]),
  }),
  miniboss: Object.freeze({
    id: "miniboss", name: "Mini-Boss / Elite", hp: 90, contactDamage: 4, speed: 64, threatWeight: 10, knockbackResist: 0.9,
    poise: 20, poiseRecoverSec: 4, staggerSec: 1.0, radius: 36, iframeSec: 1.0, contactIframeSec: 1.0, attackChoice: "cycle",
    reward: Object.freeze({ tag: "elite-reward", guaranteed: true, xp: 5, heal: 5, chest: false }),
    attacks: Object.freeze([
      Object.freeze({ id: "heavy-slam", kind: "circle", anchor: "target", windupSec: 1.0, commitSec: 0.2, recoverySec: 1.2, damage: 4, range: 260, radius: 120, iframeSec: 1.0 }),
      Object.freeze({ id: "charge", kind: "lane", windupSec: 0.85, commitSec: 0.6, recoverySec: 1.0, damage: 4, range: 380, length: 340, width: 60, dashSpeed: 460, iframeSec: 1.0 }),
      Object.freeze({ id: "sweep", kind: "arc", windupSec: 0.8, commitSec: 0.25, recoverySec: 1.0, damage: 3, range: 150, radius: 160, arcSpan: 2.2, iframeSec: 1.0 }),
    ]),
  }),
});

/**
 * createRoleRegistry(opts?) -> registry
 * opts: { roles?: { id: roleDef }, includeDefaults = true }
 * Role def: { name, hp, contactDamage, speed, threatWeight, knockbackResist, poise, ..., band?, attacks: [...], baseRole? }
 * A custom role may set baseRole to inherit that role's minimum windup (e.g. a "brute2" with baseRole "bruiser").
 */
export function createRoleRegistry(opts = {}) {
  const who = "createRoleRegistry";
  obj(who, "opts", opts);
  const roles = new Map();
  if (opts.includeDefaults !== false) for (const id of Object.keys(DEFAULT_ROLES)) roles.set(id, validateRole(who, id, DEFAULT_ROLES[id]));
  if (opts.roles !== undefined) {
    obj(who, "opts.roles", opts.roles);
    for (const id of Object.keys(opts.roles)) roles.set(str(who, "role id", id), validateRole(who, id, opts.roles[id]));
  }
  const api = {
    has(id) { return roles.has(id); },
    ids() { return Array.from(roles.keys()); },
    get(id) { const r = roles.get(id); if (!r) throw new RangeError(who + ": unknown role " + show(id) + " (known: " + api.ids().join(", ") + ")"); return r; },
    define(id, def) { str(who, "role id", id); roles.set(id, validateRole(who, id, def)); return api; },
    list() { return api.ids().map((id) => clone(roles.get(id))); },
  };
  return api;
}

/**
 * scaleRoleForPacing(role, pacing, opts?) -> { hp, contactDamage, speed }
 * Uses Progression v1.1 pacingNow(): enemyHpScale scales HP, enemyDamage sets contact damage for non-fodder roles.
 * Fodder keeps 1 HP and 1 contact damage (fixedHp / fixedContactDamage), so the threat hierarchy holds in every ring.
 */
export function scaleRoleForPacing(role, pacing, opts = {}) {
  const who = "scaleRoleForPacing";
  obj(who, "role", role); obj(who, "pacing", pacing); obj(who, "opts", opts);
  const hpScale = pacing.enemyHpScale === undefined ? 1 : pos(who, "pacing.enemyHpScale", pacing.enemyHpScale);
  const ring = pacing.ringIndex === undefined ? 0 : whole(who, "pacing.ringIndex", pacing.ringIndex, 0);
  const hp = role.fixedHp ? role.hp : Math.max(1, Math.round(role.hp * hpScale));
  const contactDamage = role.fixedContactDamage ? role.contactDamage : (pacing.enemyDamage === undefined ? role.contactDamage : whole(who, "pacing.enemyDamage", pacing.enemyDamage, 1));
  const speed = role.speed * (1 + 0.03 * ring);
  return { hp, contactDamage, speed: round4(speed) };
}

// ---------------------------------------------------------------- actors
let autoId = 1;

/**
 * createRoleActor(roleId, opts?) -> actor
 * opts: { id, x = 0, y = 0, rng (function or seed), seed, registry, hp, stats: { hp, contactDamage, speed } }
 */
export function createRoleActor(roleId, opts = {}) {
  const who = "createRoleActor";
  obj(who, "opts", opts);
  const registry = opts.registry === undefined ? createRoleRegistry() : opts.registry;
  const role = registry.get(roleId);
  const rng = rngOf(who, opts.rng, opts.seed);
  const stats = opts.stats === undefined ? { hp: role.hp, contactDamage: role.contactDamage, speed: role.speed } : obj(who, "opts.stats", opts.stats);
  const id = opts.id === undefined ? "r" + (autoId++) : str(who, "opts.id", String(opts.id));

  const s = {
    x: opts.x === undefined ? 0 : num(who, "opts.x", opts.x),
    y: opts.y === undefined ? 0 : num(who, "opts.y", opts.y),
    maxHp: whole(who, "stats.hp", opts.hp === undefined ? stats.hp : opts.hp, 1),
    contactDamage: whole(who, "stats.contactDamage", stats.contactDamage, 1),
    speed: nonNeg(who, "stats.speed", stats.speed),
    state: "APPROACH",
    stateT: 0,
    attackIndex: -1,
    attackCount: 0,
    lockAngle: 0,
    lockX: 0,
    lockY: 0,
    poise: role.poise,
    poiseIdle: 0,
    orbitDir: 1,
    kx: 0,
    ky: 0,
    vx: 0,
    vy: 0,
    time: 0,
    lastWindup: null,   // { attackId, duration, elapsed } recorded when COMMIT starts, for checks and debug
    windupElapsed: 0,
    committed: false,
  };
  s.hp = s.maxHp;

  const attack = () => (s.attackIndex >= 0 ? role.attacks[s.attackIndex] : null);

  function chooseAttack() {
    const n = role.attacks.length;
    if (n === 0) return -1;
    if (role.attackChoice === "rng" && n > 1) {
      const total = role.attacks.reduce((t, a) => t + a.weight, 0);
      let v = num(who, "rng()", rng()) * total;
      for (let i = 0; i < n; i++) { if (v < role.attacks[i].weight) return i; v -= role.attacks[i].weight; }
      return n - 1;
    }
    return s.attackCount % n;
  }

  function triggerRange() {
    // Largest trigger range across the role's attacks (the attack itself is chosen when the windup starts).
    let m = 0;
    for (const a of role.attacks) if (a.range > m) m = a.range;
    return m;
  }

  function startWindup(target, events) {
    s.attackIndex = chooseAttack();
    s.attackCount++;
    const a = attack();
    s.state = "WINDUP"; s.stateT = 0; s.windupElapsed = 0; s.committed = false;
    s.lockAngle = angleTo(s.x, s.y, target.x, target.y);
    s.lockX = target.x; s.lockY = target.y;
    s.vx = 0; s.vy = 0;
    events.push({ type: "telegraph-start", enemyId: id, role: role.id, attackId: a.id, kind: a.kind, windupSec: a.windupSec, angle: round4(s.lockAngle) });
  }

  function startCommit(events) {
    const a = attack();
    // Hard invariant: COMMIT only after the full windup has elapsed.
    if (!(s.windupElapsed >= a.windupSec - EPS) || !(s.windupElapsed >= MIN_WINDUP_SEC - EPS)) return false;
    s.lastWindup = { attackId: a.id, duration: a.windupSec, elapsed: round4(s.windupElapsed) };
    s.state = "COMMIT"; s.stateT = 0; s.committed = true;
    const base = { enemyId: id, role: role.id, attackId: a.id, kind: a.kind, damage: a.damage, iframeSec: a.iframeSec, angle: round4(s.lockAngle) };
    if (a.kind === "circle") {
      const cx = a.anchor === "target" ? s.lockX : s.x, cy = a.anchor === "target" ? s.lockY : s.y;
      events.push(Object.assign({ type: "attack-commit", shape: { kind: "circle", x: round4(cx), y: round4(cy), radius: a.radius } }, base));
    } else if (a.kind === "arc") {
      events.push(Object.assign({ type: "attack-commit", shape: { kind: "arc", x: round4(s.x), y: round4(s.y), radius: a.radius, angle: round4(s.lockAngle), arcSpan: a.arcSpan } }, base));
    } else {
      events.push(Object.assign({ type: "attack-commit", shape: { kind: "lane", x: round4(s.x), y: round4(s.y), angle: round4(s.lockAngle), length: a.length, width: a.width } }, base));
    }
    if (a.projectileSpeed !== undefined) {
      events.push({ type: "projectile-spawn", enemyId: id, role: role.id, attackId: a.id, x: round4(s.x), y: round4(s.y), angle: round4(s.lockAngle), vx: round4(Math.cos(s.lockAngle) * a.projectileSpeed), vy: round4(Math.sin(s.lockAngle) * a.projectileSpeed), speed: a.projectileSpeed, radius: a.projectileRadius, damage: a.damage, iframeSec: a.iframeSec });
    }
    return true;
  }

  function approach(target, dt) {
    const dx = target.x - s.x, dy = target.y - s.y;
    const d = Math.hypot(dx, dy);
    let vx = 0, vy = 0;
    if (role.band) {
      const b = role.band;
      if (d > b.max) { if (d > 0) { vx = (dx / d) * s.speed; vy = (dy / d) * s.speed; } }
      else if (d < b.min) { if (d > 0) { vx = -(dx / d) * s.speed * 0.85; vy = -(dy / d) * s.speed * 0.85; } }
      else if (d > 0) { const tx = -dy / d, ty = dx / d; const sp = s.speed * 0.6; vx = tx * sp * s.orbitDir; vy = ty * sp * s.orbitDir; }
    } else if (d > role.radius) {
      vx = (dx / d) * s.speed; vy = (dy / d) * s.speed;
    }
    s.vx = vx; s.vy = vy;
    s.x += vx * dt; s.y += vy * dt;
  }

  const api = {
    id,
    role: role.id,
    definition() { return clone(role); },
    get x() { return s.x; },
    get y() { return s.y; },
    get vx() { return s.vx; },
    get vy() { return s.vy; },
    get hp() { return s.hp; },
    get maxHp() { return s.maxHp; },
    get state() { return s.state; },
    get stateT() { return round4(s.stateT); },
    get poise() { return round4(s.poise); },
    get dead() { return s.state === "DEAD"; },
    get knockback() { return { x: round4(s.kx), y: round4(s.ky) }; },
    get contactDamage() { return s.contactDamage; },
    get contactIframeSec() { return role.contactIframeSec; },
    currentAttack() { const a = attack(); return a ? clone(a) : null; },
    lastWindup() { return s.lastWindup ? clone(s.lastWindup) : null; },
    setPosition(x, y) { s.x = num(who, "x", x); s.y = num(who, "y", y); return api; },

    /** Move with a leftover time budget through states. Returns events. */
    step(dt, ctx = {}) {
      nonNeg(who, "dt", dt); obj(who, "ctx", ctx);
      const target = ctx.target === undefined ? ctx.player : ctx.target;
      if (target !== undefined) point(who, "ctx.target", target);
      const events = [];
      if (s.state === "DEAD") return events;
      // knockback drift on its own channel, decays like Booba's kx/ky
      if (s.kx !== 0 || s.ky !== 0) {
        s.x += s.kx * dt; s.y += s.ky * dt;
        const k = Math.exp(-9 * dt);
        s.kx *= k; s.ky *= k;
        if (Math.abs(s.kx) < 0.5 && Math.abs(s.ky) < 0.5) { s.kx = 0; s.ky = 0; }
      }
      let left = dt;
      let guard = 0;
      while (left > EPS && s.state !== "DEAD" && guard++ < 64) {
        s.time += 0;
        if (s.state === "APPROACH") {
          if (role.poise > 0 && s.poise < role.poise) { s.poiseIdle += left; if (s.poiseIdle >= role.poiseRecoverSec) { s.poise = role.poise; s.poiseIdle = 0; } }
          if (target !== undefined) approach(target, left);
          s.stateT += left; left = 0;
          if (target !== undefined && role.attacks.length > 0) {
            const d = Math.hypot(target.x - s.x, target.y - s.y);
            // A band role (ranged) only starts its windup while inside its preferred band.
            const inBand = !role.band || (d >= role.band.min && d <= role.band.max);
            if (d <= triggerRange() && inBand) startWindup(target, events);
          }
        } else if (s.state === "WINDUP") {
          const a = attack();
          s.vx = 0; s.vy = 0;
          const need = a.windupSec - s.stateT;
          if (left + EPS < need) { s.stateT += left; s.windupElapsed += left; left = 0; }
          else { const use = Math.max(0, need); s.stateT += use; s.windupElapsed += use; left -= use; if (!startCommit(events)) { left = 0; } }
        } else if (s.state === "COMMIT") {
          const a = attack();
          const need = a.commitSec - s.stateT;
          const use = Math.min(left, Math.max(0, need));
          if (a.dashSpeed !== undefined) {
            const sp = Math.min(a.dashSpeed, a.length / a.commitSec);
            s.vx = Math.cos(s.lockAngle) * sp; s.vy = Math.sin(s.lockAngle) * sp;
            s.x += s.vx * use; s.y += s.vy * use;
          } else { s.vx = 0; s.vy = 0; }
          s.stateT += use; left -= use;
          if (s.stateT >= a.commitSec - EPS) {
            s.state = "RECOVERY"; s.stateT = 0; s.vx = 0; s.vy = 0;
            events.push({ type: "recovery-start", enemyId: id, role: role.id, attackId: a.id, recoverySec: a.recoverySec });
          }
        } else if (s.state === "RECOVERY") {
          const a = attack();
          const need = a.recoverySec - s.stateT;
          if (left + EPS < need) { s.stateT += left; left = 0; }
          else { left -= Math.max(0, need); s.state = "APPROACH"; s.stateT = 0; s.attackIndex = -1; events.push({ type: "recovery-end", enemyId: id, role: role.id, attackId: a.id }); }
        } else if (s.state === "STAGGER") {
          const need = role.staggerSec - s.stateT;
          if (left + EPS < need) { s.stateT += left; left = 0; }
          else { left -= Math.max(0, need); s.state = "APPROACH"; s.stateT = 0; s.poise = role.poise; events.push({ type: "stagger-end", enemyId: id, role: role.id }); }
        }
      }
      s.time += dt;
      for (const e of events) e.t = round4(s.time);
      return events;
    },

    /**
     * takeDamage(amount, opts?) -> { applied, hp, died, staggered, knockback: { x, y }, events }
     * opts: { knockbackX, knockbackY, stagger (poise damage, default = amount), interrupt = true }
     */
    takeDamage(amount, o = {}) {
      whole(who, "amount", amount, 0); obj(who, "opts", o);
      const events = [];
      if (s.state === "DEAD" || amount === 0) return { applied: false, hp: s.hp, died: s.state === "DEAD", staggered: false, knockback: { x: 0, y: 0 }, events };
      s.hp = Math.max(0, s.hp - amount);
      const kx = o.knockbackX === undefined ? 0 : num(who, "opts.knockbackX", o.knockbackX);
      const ky = o.knockbackY === undefined ? 0 : num(who, "opts.knockbackY", o.knockbackY);
      const keep = 1 - role.knockbackResist;
      s.kx += kx * keep; s.ky += ky * keep;
      let staggered = false;
      if (s.hp <= 0) {
        s.state = "DEAD"; s.stateT = 0; s.vx = 0; s.vy = 0;
        events.push({ type: "death", enemyId: id, role: role.id, x: round4(s.x), y: round4(s.y), reward: role.reward ? clone(role.reward) : null });
      } else if (role.poise > 0) {
        const pd = o.stagger === undefined ? amount : nonNeg(who, "opts.stagger", o.stagger);
        s.poise -= pd; s.poiseIdle = 0;
        if (s.poise <= 0 && s.state !== "STAGGER") {
          staggered = true;
          s.state = "STAGGER"; s.stateT = 0; s.attackIndex = -1; s.vx = 0; s.vy = 0;
          events.push({ type: "stagger", enemyId: id, role: role.id, poise: 0 });
        }
      }
      return { applied: true, hp: s.hp, died: s.state === "DEAD", staggered, knockback: { x: round4(kx * keep), y: round4(ky * keep) }, events };
    },

    /** telegraph() -> descriptor while in WINDUP, else null. */
    telegraph() {
      if (s.state !== "WINDUP") return null;
      const a = attack();
      const progress = Math.max(0, Math.min(1, a.windupSec > 0 ? s.stateT / a.windupSec : 1));
      const d = {
        kind: a.kind, x: round4(s.x), y: round4(s.y), angle: round4(s.lockAngle),
        length: 0, width: 0, radius: 0, arcSpan: 0,
        progress: round4(progress), remainingSec: round4(Math.max(0, a.windupSec - s.stateT)),
        role: role.id, enemyId: id, attackId: a.id,
        threatLevel: role.id === "miniboss" ? "heavy" : role.id === "fodder" ? "none" : "medium",
      };
      if (a.kind === "circle") { d.radius = a.radius; if (a.anchor === "target") { d.x = round4(s.lockX); d.y = round4(s.lockY); } }
      if (a.kind === "arc") { d.radius = a.radius; d.arcSpan = a.arcSpan; }
      if (a.kind === "lane") { d.length = a.length; d.width = a.width; }
      return d;
    },

    serialize() {
      const out = { version: VERSION, id, role: role.id, s: clone(s) };
      if (typeof rng.getState === "function") out.rngState = rng.getState();
      return out;
    },
    hydrate(st) {
      obj(who, "state", st);
      if (st.version !== undefined && st.version !== VERSION) throw new RangeError(who + ": state.version is " + show(st.version) + " (expected " + VERSION + ")");
      if (st.role !== role.id) throw new RangeError(who + ": state.role is " + show(st.role) + " (expected " + role.id + ")");
      obj(who, "state.s", st.s);
      if (!STATES.includes(st.s.state)) throw new RangeError(who + ": state.s.state is " + show(st.s.state));
      for (const k of Object.keys(s)) if (st.s[k] !== undefined) s[k] = clone(st.s[k]);
      if (st.rngState !== undefined && typeof rng.setState === "function") rng.setState(st.rngState);
      return api;
    },
  };
  return api;
}

/**
 * createRoleController(opts?) -> controller
 * opts: { rng (e.g. E.rng), seed, registry }
 */
export function createRoleController(opts = {}) {
  const who = "createRoleController";
  obj(who, "opts", opts);
  const registry = opts.registry === undefined ? createRoleRegistry() : opts.registry;
  const rng = rngOf(who, opts.rng, opts.seed);
  const actors = [];
  const byId = new Map();
  let n = 1;
  const api = {
    registry,
    spawn(roleId, o = {}) {
      obj(who, "spawn opts", o);
      const id = o.id === undefined ? "r" + (n++) : String(o.id);
      if (byId.has(id)) throw new RangeError(who + ": enemy id " + id + " already exists");
      const a = createRoleActor(roleId, Object.assign({}, o, { id, rng, registry }));
      actors.push(a); byId.set(id, a);
      return a;
    },
    get(id) { return byId.get(id) || null; },
    actors() { return actors.slice(); },
    alive() { return actors.filter((a) => !a.dead); },
    remove(id) { const a = byId.get(id); if (!a) return false; byId.delete(id); actors.splice(actors.indexOf(a), 1); return true; },
    /** step(dt, ctx) -> events from every actor, in spawn order. ctx: { target } or { player }. */
    step(dt, ctx = {}) {
      nonNeg(who, "dt", dt);
      const events = [];
      for (const a of actors) for (const e of a.step(dt, ctx)) events.push(e);
      return events;
    },
    takeDamage(id, amount, o) {
      const a = byId.get(id);
      if (!a) throw new RangeError(who + ": unknown enemy " + show(id));
      return a.takeDamage(amount, o);
    },
    getActiveTelegraphs() { const out = []; for (const a of actors) { const t = a.telegraph(); if (t) out.push(t); } return out; },
    telegraphOf(id) { const a = byId.get(id); return a ? a.telegraph() : null; },
    serialize() {
      const out = { version: VERSION, nextId: n, actors: actors.map((a) => a.serialize()) };
      if (typeof rng.getState === "function") out.rngState = rng.getState();
      return out;
    },
    hydrate(st) {
      obj(who, "state", st);
      if (st.version !== undefined && st.version !== VERSION) throw new RangeError(who + ": state.version is " + show(st.version) + " (expected " + VERSION + ")");
      if (!Array.isArray(st.actors)) throw new TypeError(who + ": state.actors must be an array");
      if (st.rngState !== undefined && typeof rng.setState === "function") rng.setState(st.rngState);
      actors.length = 0; byId.clear();
      for (const sa of st.actors) {
        const a = createRoleActor(sa.role, { id: sa.id, rng, registry });
        a.hydrate(sa);
        actors.push(a); byId.set(a.id, a);
      }
      n = st.nextId === undefined ? actors.length + 1 : whole(who, "state.nextId", st.nextId, 1);
      return api;
    },
  };
  return api;
}

export function telegraphOf(actor) { return actor && typeof actor.telegraph === "function" ? actor.telegraph() : null; }

// ---------------------------------------------------------------- telegraph drawing plan (Sprite System v2.7 only)
export const TELEGRAPH_STYLE = Object.freeze({
  lane: Object.freeze({ helper: "drawStrokeRect", color: "#ff4a3a", width: 2 }),
  circle: Object.freeze({ helper: "drawEllipseStroke", color: "#ffb13c", width: 2, flatten: 0.6 }),
  arc: Object.freeze({ helper: "drawArcStroke", color: "#ff7a2a", width: 3 }),
});

/**
 * telegraphDrawPlan(desc, style?) -> [{ helper, args, progress }]
 * Pure data: each entry names a Sprite System v2.7 helper and its arguments after ctx, so a game draws with
 *   for (const c of telegraphDrawPlan(t)) sprite[c.helper](ctx, ...c.args);
 * lane   -> outline rect + a progress fill rect (drawRect) growing along the lane
 * circle -> full ellipse outline + a progress ellipse (flattened for top-down ground)
 * arc    -> arc outline from angle - arcSpan/2 to angle + arcSpan/2 + progress arc
 */
export function telegraphDrawPlan(desc, style = {}) {
  const who = "telegraphDrawPlan";
  obj(who, "desc", desc); obj(who, "style", style);
  if (!TELEGRAPH_KINDS.includes(desc.kind)) throw new RangeError(who + ": desc.kind is " + show(desc.kind));
  const st = Object.assign({}, TELEGRAPH_STYLE[desc.kind], style);
  const p = Math.max(0, Math.min(1, desc.progress));
  const out = [];
  if (desc.kind === "lane") {
    const L = desc.length, W = desc.width;
    out.push({ helper: "withTransform", args: [desc.x, desc.y, desc.angle], progress: p, children: [
      { helper: "drawStrokeRect", args: [0, -W / 2, L, W, { color: st.color, width: st.width }] },
      { helper: "drawRect", args: [0, -W / 2, L * p, W, st.color, 0.25] },
    ] });
  } else if (desc.kind === "circle") {
    const f = st.flatten === undefined ? 0.6 : st.flatten;
    out.push({ helper: "drawEllipseStroke", args: [desc.x, desc.y, desc.radius, desc.radius * f, { color: st.color, width: st.width }], progress: p });
    out.push({ helper: "drawEllipseStroke", args: [desc.x, desc.y, desc.radius * p, desc.radius * f * p, { color: st.color, width: st.width, alpha: 0.8 }], progress: p });
  } else {
    const a0 = desc.angle - desc.arcSpan / 2, a1 = desc.angle + desc.arcSpan / 2;
    out.push({ helper: "drawArcStroke", args: [desc.x, desc.y, desc.radius, a0, a1, { color: st.color, width: st.width, alpha: 0.5 }], progress: p });
    out.push({ helper: "drawArcStroke", args: [desc.x, desc.y, desc.radius, a0, a0 + desc.arcSpan * p, { color: st.color, width: st.width }], progress: p });
  }
  return out;
}

/** drawTelegraphs(ctx, descriptors, sprite, style?) -> count drawn. sprite is the Sprite System v2.7 module or front door. */
export function drawTelegraphs(ctx, descriptors, sprite, style) {
  if (!Array.isArray(descriptors)) throw new TypeError("drawTelegraphs: descriptors must be an array");
  obj("drawTelegraphs", "sprite", sprite);
  let count = 0;
  for (const d of descriptors) {
    for (const c of telegraphDrawPlan(d, style)) {
      if (c.helper === "withTransform") {
        if (typeof sprite.withTransform !== "function") continue;
        sprite.withTransform(ctx, c.args[0], c.args[1], c.args[2], 1, 1, () => {
          for (const ch of c.children) if (typeof sprite[ch.helper] === "function") sprite[ch.helper](ctx, ...ch.args);
        });
      } else if (typeof sprite[c.helper] === "function") sprite[c.helper](ctx, ...c.args);
    }
    count++;
  }
  return count;
}

// ---------------------------------------------------------------- spatial hash grid
function idKey(e) { return e.id === undefined ? null : e.id; }
function cmpIds(a, b) {
  const ia = idKey(a.e), ib = idKey(b.e);
  if (ia !== null && ib !== null) {
    if (typeof ia === "number" && typeof ib === "number") { if (ia !== ib) return ia - ib; }
    else { const sa = String(ia), sb = String(ib); if (sa !== sb) return sa < sb ? -1 : 1; }
  }
  return a.order - b.order;
}

/**
 * createSpatialGrid(opts?) -> grid
 * opts: { cell = 64 }
 * Entities are objects with x, y and (recommended) a unique id. Query results are sorted by id, then insertion order.
 */
export function createSpatialGrid(opts = {}) {
  const who = "createSpatialGrid";
  obj(who, "opts", opts);
  const cell = opts.cell === undefined ? 64 : pos(who, "cell", opts.cell);
  let cells = new Map();
  let items = [];
  const key = (cx, cy) => cx + "," + cy;
  const api = {
    cell,
    clear() { cells = new Map(); items = []; return api; },
    insert(e) {
      obj(who, "entity", e); num(who, "entity.x", e.x); num(who, "entity.y", e.y);
      const order = items.length;
      const rec = { e, order, x: e.x, y: e.y };
      items.push(rec);
      const k = key(Math.floor(e.x / cell), Math.floor(e.y / cell));
      let arr = cells.get(k);
      if (!arr) { arr = []; cells.set(k, arr); }
      arr.push(rec);
      return api;
    },
    rebuild(entities) {
      if (!Array.isArray(entities)) throw new TypeError(who + ": entities must be an array");
      api.clear();
      for (const e of entities) if (e && e.dead !== true) api.insert(e);
      return api;
    },
    size() { return items.length; },
    /** queryCircle(x, y, r) -> entities whose centre is within r (inclusive), sorted by id then insertion order. */
    queryCircle(x, y, r) {
      num(who, "x", x); num(who, "y", y); nonNeg(who, "r", r);
      const out = [];
      const x0 = Math.floor((x - r) / cell), x1 = Math.floor((x + r) / cell);
      const y0 = Math.floor((y - r) / cell), y1 = Math.floor((y + r) / cell);
      const r2 = r * r;
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const arr = cells.get(key(cx, cy));
        if (!arr) continue;
        for (const rec of arr) { const dx = rec.x - x, dy = rec.y - y; if (dx * dx + dy * dy <= r2 + EPS) out.push(rec); }
      }
      out.sort(cmpIds);
      return out.map((q) => q.e);
    },
    /** nearest(x, y, maxR, predicate?) -> closest entity within maxR (ties: lowest id / earliest insertion), or null. */
    nearest(x, y, maxR, predicate) {
      if (predicate !== undefined && typeof predicate !== "function") throw new TypeError(who + ": predicate must be a function");
      const list = api.queryCircle(x, y, maxR);
      let best = null, bd = Infinity;
      for (const e of list) {
        if (predicate && !predicate(e)) continue;
        const d = (e.x - x) * (e.x - x) + (e.y - y) * (e.y - y);
        if (d < bd - EPS) { bd = d; best = e; }
      }
      return best;
    },
    /**
     * computeSeparation(entity, opts?) -> { x, y, neighbors }
     * opts: { radius = 36, maxPush = 40, maxNeighbors = 8 }
     * Soft push away from overlapping neighbours, length capped at maxPush (px/s). Exact overlaps push along a
     * deterministic direction from the pair's ids. Does not move the entity.
     */
    computeSeparation(entity, o = {}) {
      obj(who, "entity", entity); obj(who, "opts", o);
      const radius = o.radius === undefined ? 36 : pos(who, "radius", o.radius);
      const maxPush = o.maxPush === undefined ? 40 : nonNeg(who, "maxPush", o.maxPush);
      const maxNeighbors = o.maxNeighbors === undefined ? 8 : whole(who, "maxNeighbors", o.maxNeighbors, 1);
      const list = api.queryCircle(entity.x, entity.y, radius);
      let px = 0, py = 0, count = 0;
      for (const n of list) {
        if (n === entity || count >= maxNeighbors) continue;
        let dx = entity.x - n.x, dy = entity.y - n.y;
        let d = Math.hypot(dx, dy);
        if (d >= radius) continue;
        if (d < 1e-6) {
          const a = pairAngle(entity, n);
          dx = Math.cos(a); dy = Math.sin(a); d = 0;
        } else { dx /= d; dy /= d; }
        const w = (radius - d) / radius;
        px += dx * w; py += dy * w;
        count++;
      }
      const len = Math.hypot(px, py);
      if (len > 1e-12) { const k = Math.min(maxPush, maxPush * len) / len; px *= k; py *= k; }
      return { x: round4(px), y: round4(py), neighbors: count };
    },
  };
  return api;
}
function pairAngle(a, b) {
  const sa = String(a.id === undefined ? "" : a.id), sb = String(b.id === undefined ? "" : b.id);
  let h = 2166136261;
  const s = sa < sb ? sa + "|" + sb : sb + "|" + sa;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  const base = ((h >>> 0) / 4294967296) * TAU;
  return sa <= sb ? base : base + Math.PI;
}

/**
 * roleBehavior(controller, opts?) -> behavior function for entity-behaviors v1 createBehaviorRunner().register(name, fn).
 * The custom behavior signature is fn(entity, dt, world, spec, info). spec.actorId names the actor; the actor is
 * stepped with world.player (or world.target) and its position and velocity are copied onto the entity.
 * opts.onEvents(events, entity) receives the actor's events.
 */
export function roleBehavior(controller, opts = {}) {
  obj("roleBehavior", "controller", controller);
  return function (entity, dt, world, spec) {
    const id = spec && spec.actorId !== undefined ? spec.actorId : entity.actorId;
    const a = controller.get(id);
    if (!a) return;
    const target = world && (world.target || world.player);
    if (entity.roleSync === true) a.setPosition(entity.x, entity.y);
    const ev = a.step(dt, target ? { target } : {});
    entity.x = a.x; entity.y = a.y;
    if (entity.vx !== undefined) entity.vx = a.vx;
    if (entity.vy !== undefined) entity.vy = a.vy;
    entity.roleState = a.state;
    if (typeof opts.onEvents === "function" && ev.length) opts.onEvents(ev, entity);
  };
}

export default {
  NAME, VERSION, STATUS, STATES, TELEGRAPH_KINDS, MIN_WINDUP_SEC, ROLE_MIN_WINDUP, DEFAULT_ROLES, TELEGRAPH_STYLE,
  mulberry32, createRoleRegistry, scaleRoleForPacing, createRoleActor, createRoleController, telegraphOf,
  telegraphDrawPlan, drawTelegraphs, createSpatialGrid, roleBehavior,
};
