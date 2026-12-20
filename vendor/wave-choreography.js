// Wave Choreography v1 (PROPOSED, not DONE). Phase 3 of the Survivors Wave, Swarm and Role Systems blueprint.
// Three signature choreography patterns for Survivors games, each emitting pure deterministic spawn and steering
// commands plus plain telegraph geometry descriptors:
//   pack-burst    localized off-screen cluster with micro-stagger, cohesion anchor and rng-picked flank angle
//   encirclement  radial ring around the player with a mandatory >= 60 degree fodder-only weak sector (escape valve),
//                 a hold with a ring telegraph, then a slow inward close, dissolving when broken or expired
//   stampede      fixed-heading screen-crossing lane rush with a lane telegraph shown before any member enters,
//                 anti-overlap spacing and a clean non-XP "exited" despawn once a member leaves the far side
// A fairness director schedules patterns with global and per-pattern cooldowns, a concurrent-pattern cap, a minimum
// warning lead, boss-fight suppression and Progression v1.1 beat reading through pacing.beatsUpTo().
// Pure ESM, zero dependencies, deterministic (seeded rng only, no clock). Returns data and events only: it never
// draws, never touches a canvas and never changes game entities.

export const NAME = "wave-choreography";
export const VERSION = "1.0.0-proposed";
export const STATUS = "PROPOSED";

export const PATTERNS = Object.freeze(["pack-burst", "encirclement", "stampede"]);
export const ROLE_IDS = Object.freeze(["fodder", "bruiser", "ranged", "dasher", "miniboss"]);
export const TELEGRAPH_KINDS = Object.freeze(["lane", "circle", "arc"]);
export const MIN_WEAK_SECTOR_DEG = 60;
export const MIN_WARNING_LEAD_SEC = 0.6;
export const HARD_MAX_CONCURRENT_PATTERNS = 2;
export const DEFAULT_VIEWPORT = Object.freeze({ x: 0, y: 0, width: 960, height: 540 });

const TAU = Math.PI * 2;
const EPS = 1e-9;
const DEG = Math.PI / 180;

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
function point(who, field, p) { obj(who, field, p); num(who, field + ".x", p.x); num(who, field + ".y", p.y); return p; }
function bool(who, field, v) { if (typeof v !== "boolean") throw new TypeError(who + ": " + field + " must be a boolean"); return v; }
function roleId(who, field, v) { if (!ROLE_IDS.includes(v)) throw new RangeError(who + ": " + field + " is " + show(v) + " (must be one of " + ROLE_IDS.join(", ") + ")"); return v; }
function round4(v) { return Math.round(v * 10000) / 10000; }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function wrapAngle(a) { a = a % TAU; if (a < 0) a += TAU; return a; }
function angleTo(ax, ay, bx, by) { return Math.atan2(by - ay, bx - ax); }
function angDiff(a, b) { let d = wrapAngle(a - b); if (d > Math.PI) d -= TAU; return d; }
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

// ---------------------------------------------------------------- geometry helpers
function viewportOf(who, v) {
  if (v === undefined) return Object.assign({}, DEFAULT_VIEWPORT);
  obj(who, "viewport", v);
  return { x: num(who, "viewport.x", opt(v, "x", 0)), y: num(who, "viewport.y", opt(v, "y", 0)), width: pos(who, "viewport.width", opt(v, "width", 960)), height: pos(who, "viewport.height", opt(v, "height", 540)) };
}
function insideView(vp, x, y, pad) { const p = pad || 0; return x >= vp.x - p && x <= vp.x + vp.width + p && y >= vp.y - p && y <= vp.y + vp.height + p; }
function halfDiag(vp) { return Math.hypot(vp.width, vp.height) / 2; }

/**
 * Weak-sector escape-valve check for an encirclement ring.
 * members: [{ angle, role, weak? }]. Returns { ok, spanDeg, startAngle, reason }.
 * The weak sector is the widest contiguous run of ring edges whose members on both sides are fodder, measured from
 * the outer edge of the first fodder to the outer edge of the last fodder in the run (half a gap on each side).
 */
export function weakSectorOf(members) {
  if (!Array.isArray(members) || members.length < 3) return { ok: false, spanDeg: 0, startAngle: 0, reason: "ring needs at least 3 members" };
  const n = members.length;
  const m = members.map((x, i) => ({ angle: wrapAngle(x.angle), role: x.role, i })).sort((a, b) => a.angle - b.angle || a.i - b.i);
  const done = (spanDeg, start) => ({ ok: spanDeg >= MIN_WEAK_SECTOR_DEG - 1e-6, spanDeg: round4(spanDeg), startAngle: round4(wrapAngle(start)), reason: spanDeg >= MIN_WEAK_SECTOR_DEG - 1e-6 ? null : "weak sector is " + round4(spanDeg) + " deg (needs >= " + MIN_WEAK_SECTOR_DEG + ")" });
  if (m.every((x) => x.role === "fodder")) return done(360, m[0].angle);
  let bestSpan = 0, bestStart = 0;
  for (let s = 0; s < n; s++) {
    if (m[s].role !== "fodder" || m[(s - 1 + n) % n].role === "fodder") continue; // run starts only after a non-fodder
    let len = 1;
    while (len < n && m[(s + len) % n].role === "fodder") len++;
    const un = (k) => m[((k % n) + n) % n].angle + TAU * Math.floor(k / n); // unwrapped angle of sorted index k
    const startEdge = (un(s - 1) + un(s)) / 2;
    const endEdge = (un(s + len - 1) + un(s + len)) / 2;
    const span = endEdge - startEdge;
    if (span > bestSpan) { bestSpan = span; bestStart = startEdge; }
  }
  return done(bestSpan / DEG, bestStart);
}

// ---------------------------------------------------------------- pattern defaults
export const DEFAULT_PATTERN_CONFIG = Object.freeze({
  "pack-burst": Object.freeze({ count: 6, role: "fodder", leadSec: 0.8, staggerMinSec: 0.06, staggerMaxSec: 0.12, clusterSpread: 34, offscreenMargin: 70, speed: 120, cohesionPull: 0.35, lifeSec: 6, telegraphRadius: 60 }),
  encirclement: Object.freeze({ count: 16, radius: 330, safeBuffer: 170, innerRadius: 70, minWeakSectorDeg: 60, weakSectorDeg: 80, holdSec: 0.75, closeSec: 6, bodyRoles: Object.freeze(["fodder", "fodder", "bruiser"]), dissolveSec: 0.6, lifeAfterCloseSec: 1.5 }),
  stampede: Object.freeze({ count: 10, role: "fodder", leadSec: 0.8, speed: 300, laneWidth: 120, spacing: 46, rows: 3, offscreenMargin: 60, exitMargin: 40, directions: Object.freeze(["left", "right", "up", "down"]) }),
});

function mergePattern(who, name, base, over) {
  const out = Object.assign({}, clone(base), over === undefined ? {} : clone(obj(who, "patterns." + name, over)));
  return out;
}

function validatePatternConfig(cfg) {
  const who = "createChoreographyDirector";
  const pb = cfg["pack-burst"];
  whole(who, "pack-burst.count", pb.count, 1);
  roleId(who, "pack-burst.role", pb.role);
  pos(who, "pack-burst.leadSec", pb.leadSec);
  pos(who, "pack-burst.staggerMinSec", pb.staggerMinSec); pos(who, "pack-burst.staggerMaxSec", pb.staggerMaxSec);
  if (pb.staggerMinSec < 0.06 - EPS || pb.staggerMaxSec > 0.12 + EPS || pb.staggerMaxSec < pb.staggerMinSec) throw rangeErr(who, "pack-burst.stagger", [pb.staggerMinSec, pb.staggerMaxSec], "micro-stagger must stay within 0.06-0.12 s");
  pos(who, "pack-burst.speed", pb.speed);
  const en = cfg.encirclement;
  whole(who, "encirclement.count", en.count, 6);
  pos(who, "encirclement.radius", en.radius); pos(who, "encirclement.safeBuffer", en.safeBuffer); pos(who, "encirclement.innerRadius", en.innerRadius);
  if (!(en.radius > en.safeBuffer)) throw rangeErr(who, "encirclement.radius", en.radius, "must be outside the safe buffer (" + en.safeBuffer + ")");
  if (!(en.innerRadius < en.radius)) throw rangeErr(who, "encirclement.innerRadius", en.innerRadius, "must be < radius");
  num(who, "encirclement.minWeakSectorDeg", en.minWeakSectorDeg);
  if (en.minWeakSectorDeg < MIN_WEAK_SECTOR_DEG - EPS) throw rangeErr(who, "encirclement.minWeakSectorDeg", en.minWeakSectorDeg, "escape valve needs at least " + MIN_WEAK_SECTOR_DEG + " deg");
  num(who, "encirclement.weakSectorDeg", en.weakSectorDeg);
  if (en.weakSectorDeg < en.minWeakSectorDeg - EPS) throw rangeErr(who, "encirclement.weakSectorDeg", en.weakSectorDeg, "must be >= minWeakSectorDeg (" + en.minWeakSectorDeg + ")");
  if (en.weakSectorDeg > 180) throw rangeErr(who, "encirclement.weakSectorDeg", en.weakSectorDeg, "must be <= 180");
  nonNeg(who, "encirclement.holdSec", en.holdSec);
  if (en.holdSec < MIN_WARNING_LEAD_SEC - EPS) throw rangeErr(who, "encirclement.holdSec", en.holdSec, "ring must hold with its telegraph for >= " + MIN_WARNING_LEAD_SEC + " s before closing");
  pos(who, "encirclement.closeSec", en.closeSec);
  if (!Array.isArray(en.bodyRoles) || en.bodyRoles.length === 0) throw new TypeError(who + ": encirclement.bodyRoles must be a non-empty array");
  en.bodyRoles.forEach((r, i) => roleId(who, "encirclement.bodyRoles[" + i + "]", r));
  const st = cfg.stampede;
  whole(who, "stampede.count", st.count, 1);
  roleId(who, "stampede.role", st.role);
  pos(who, "stampede.leadSec", st.leadSec);
  if (st.leadSec < MIN_WARNING_LEAD_SEC - EPS) throw rangeErr(who, "stampede.leadSec", st.leadSec, "lane telegraph must lead by >= " + MIN_WARNING_LEAD_SEC + " s");
  pos(who, "stampede.speed", st.speed); pos(who, "stampede.laneWidth", st.laneWidth); pos(who, "stampede.spacing", st.spacing);
  whole(who, "stampede.rows", st.rows, 1);
  if (!Array.isArray(st.directions) || st.directions.length === 0) throw new TypeError(who + ": stampede.directions must be a non-empty array");
  for (const d of st.directions) if (!["left", "right", "up", "down"].includes(d)) throw new RangeError(who + ": stampede.directions has " + show(d));
}

// ---------------------------------------------------------------- beat schedule defaults
// Choreography beats are keyed "choreo:<n>" (n = 1, 2, ...) and are separate from Progression elite/boss beats,
// which the director reads through pacing.beatsUpTo() ("elite:..." / "boss:...").
export const DEFAULT_BEAT_SCHEDULE = Object.freeze([
  Object.freeze({ atSec: 75, pattern: "pack-burst" }),
  Object.freeze({ atSec: 125, pattern: "stampede" }),
  Object.freeze({ atSec: 185, pattern: "encirclement" }),
  Object.freeze({ atSec: 235, pattern: "pack-burst" }),
  Object.freeze({ atSec: 300, pattern: "stampede" }),
  Object.freeze({ atSec: 345, pattern: "encirclement" }),
  Object.freeze({ atSec: 420, pattern: "pack-burst" }),
  Object.freeze({ atSec: 465, pattern: "stampede" }),
  Object.freeze({ atSec: 500, pattern: "encirclement" }),
]);
export const ELITE_BEAT_PATTERNS = Object.freeze({ mode: "alternate", patterns: Object.freeze(["pack-burst", "stampede"]) });

// ---------------------------------------------------------------- director
/**
 * createChoreographyDirector(opts?) -> director
 * opts: {
 *   rng?: () => [0,1) (pass E.rng) | seed number, seed?: number,
 *   viewport?: { x, y, width, height } (default 960x540 at 0,0),
 *   globalCooldownSec = 14, patternCooldowns?: { "pack-burst": 20, encirclement: 30, stampede: 24 },
 *   maxConcurrentPatterns?: 1 | 2 (fixed cap) , earlyMaxConcurrent = 1, lateMaxConcurrent = 2, lateFromRing = 3,
 *   minWarningLeadSec = 0.6, bossActive = false, suppressSpecials = false, finishActiveWhenSuppressed = true,
 *   patterns?: { "pack-burst"?: {...}, encirclement?: {...}, stampede?: {...} },
 *   beatSchedule?: [{ atSec, pattern }] | null to disable, eliteBeats?: false | { mode: "alternate"|"pattern", patterns }
 * }
 */
export function createChoreographyDirector(opts = {}) {
  const who = "createChoreographyDirector";
  obj(who, "opts", opts);
  const rng = rngOf(who, opts.rng, opts.seed);
  let viewport = viewportOf(who, opts.viewport);
  const globalCooldownSec = nonNeg(who, "globalCooldownSec", opt(opts, "globalCooldownSec", 14));
  const pc = opts.patternCooldowns === undefined ? {} : obj(who, "patternCooldowns", opts.patternCooldowns);
  const patternCooldowns = {
    "pack-burst": nonNeg(who, "patternCooldowns.pack-burst", opt(pc, "pack-burst", 20)),
    encirclement: nonNeg(who, "patternCooldowns.encirclement", opt(pc, "encirclement", 30)),
    stampede: nonNeg(who, "patternCooldowns.stampede", opt(pc, "stampede", 24)),
  };
  const fixedCap = opts.maxConcurrentPatterns === undefined ? null : whole(who, "maxConcurrentPatterns", opts.maxConcurrentPatterns, 1);
  if (fixedCap !== null && fixedCap > HARD_MAX_CONCURRENT_PATTERNS) throw rangeErr(who, "maxConcurrentPatterns", fixedCap, "must be <= " + HARD_MAX_CONCURRENT_PATTERNS);
  const earlyMax = whole(who, "earlyMaxConcurrent", opt(opts, "earlyMaxConcurrent", 1), 1);
  const lateMax = whole(who, "lateMaxConcurrent", opt(opts, "lateMaxConcurrent", 2), 1);
  if (lateMax > HARD_MAX_CONCURRENT_PATTERNS || earlyMax > HARD_MAX_CONCURRENT_PATTERNS) throw rangeErr(who, "lateMaxConcurrent", lateMax, "must be <= " + HARD_MAX_CONCURRENT_PATTERNS);
  const lateFromRing = whole(who, "lateFromRing", opt(opts, "lateFromRing", 3), 0);
  const minWarningLeadSec = nonNeg(who, "minWarningLeadSec", opt(opts, "minWarningLeadSec", MIN_WARNING_LEAD_SEC));
  if (minWarningLeadSec < MIN_WARNING_LEAD_SEC - EPS) throw rangeErr(who, "minWarningLeadSec", minWarningLeadSec, "must be >= " + MIN_WARNING_LEAD_SEC);
  let bossActive = bool(who, "bossActive", opt(opts, "bossActive", false));
  let suppressSpecials = bool(who, "suppressSpecials", opt(opts, "suppressSpecials", false));
  const finishActiveWhenSuppressed = bool(who, "finishActiveWhenSuppressed", opt(opts, "finishActiveWhenSuppressed", true));
  const psrc = opts.patterns === undefined ? {} : obj(who, "patterns", opts.patterns);
  const cfg = {
    "pack-burst": mergePattern(who, "pack-burst", DEFAULT_PATTERN_CONFIG["pack-burst"], psrc["pack-burst"]),
    encirclement: mergePattern(who, "encirclement", DEFAULT_PATTERN_CONFIG.encirclement, psrc.encirclement),
    stampede: mergePattern(who, "stampede", DEFAULT_PATTERN_CONFIG.stampede, psrc.stampede),
  };
  validatePatternConfig(cfg);
  if (cfg["pack-burst"].leadSec < minWarningLeadSec - EPS) throw rangeErr(who, "pack-burst.leadSec", cfg["pack-burst"].leadSec, "must be >= minWarningLeadSec");
  if (cfg.stampede.leadSec < minWarningLeadSec - EPS) throw rangeErr(who, "stampede.leadSec", cfg.stampede.leadSec, "must be >= minWarningLeadSec");
  if (cfg.encirclement.holdSec < minWarningLeadSec - EPS) throw rangeErr(who, "encirclement.holdSec", cfg.encirclement.holdSec, "must be >= minWarningLeadSec");
  let schedule = opts.beatSchedule === undefined ? clone(DEFAULT_BEAT_SCHEDULE) : opts.beatSchedule === null ? [] : opts.beatSchedule;
  if (!Array.isArray(schedule)) throw new TypeError(who + ": beatSchedule must be an array or null");
  schedule = schedule.map((b, i) => { obj(who, "beatSchedule[" + i + "]", b); if (!PATTERNS.includes(b.pattern)) throw new RangeError(who + ": beatSchedule[" + i + "].pattern is " + show(b.pattern)); return { key: "choreo:" + (i + 1), atSec: nonNeg(who, "beatSchedule[" + i + "].atSec", b.atSec), pattern: b.pattern }; });
  schedule.sort((a, b) => a.atSec - b.atSec);
  schedule.forEach((b, i) => { b.key = "choreo:" + (i + 1); });
  const eliteBeats = opts.eliteBeats === undefined ? clone(ELITE_BEAT_PATTERNS) : opts.eliteBeats === false ? null : obj(who, "eliteBeats", opts.eliteBeats);

  // state
  let elapsed = 0;
  let ringIndex = 0;
  let nextId = 1;
  let active = [];            // active pattern instances
  let firedBeats = new Set(); // choreography + progression beat keys already handled
  let pending = [];           // [{ key, pattern, source }] beats waiting for a fair slot
  let lastStartGlobal = null;
  let lastStartByPattern = { "pack-burst": null, encirclement: null, stampede: null };
  let bossBeatSeen = false;
  let startLog = [];

  const suppressed = () => bossActive || suppressSpecials || bossBeatSeen;
  function capNow() {
    if (fixedCap !== null) return fixedCap;
    return ringIndex >= lateFromRing ? lateMax : earlyMax;
  }

  function fairnessBlock(pattern) {
    if (suppressed()) return "suppressed";
    if (active.length >= capNow()) return "max-concurrent";
    if (pattern === "encirclement" && active.some((p) => p.pattern === "encirclement")) return "encirclement-active";
    if (lastStartGlobal !== null && elapsed - lastStartGlobal < globalCooldownSec - EPS) return "global-cooldown";
    const lp = lastStartByPattern[pattern];
    if (lp !== null && elapsed - lp < patternCooldowns[pattern] - EPS) return "pattern-cooldown";
    return null;
  }

  // ------------------------------------------------ pattern builders
  function newInstance(pattern) { return { id: "wc" + nextId++, pattern, t: 0, phase: "warning", members: [], data: {} }; }

  function buildPackBurst(p, player, o) {
    const c = Object.assign({}, cfg["pack-burst"], o || {});
    validatePatternConfig(Object.assign({}, cfg, { "pack-burst": c }));
    const flank = rng() * TAU;
    // March outward from the player along the flank until the whole cluster is beyond the viewport + margin,
    // so the pack is off-screen wherever the player stands.
    const fx = Math.cos(flank), fy = Math.sin(flank);
    const pad = c.offscreenMargin + c.clusterSpread;
    let dist = 0;
    while (dist < 4000 && insideView(viewport, player.x + fx * dist, player.y + fy * dist, pad)) dist += 4;
    const ax = player.x + fx * dist, ay = player.y + fy * dist;
    p.phase = "warning";
    p.data = { flankAngle: flank, anchor: { x: ax, y: ay }, spawnAnchor: { x: ax, y: ay }, leadSec: c.leadSec, speed: c.speed, cohesionPull: c.cohesionPull, lifeSec: c.lifeSec, telegraphRadius: c.telegraphRadius, count: c.count, role: c.role, stagger: [] };
    const stag = [];
    for (let i = 1; i < c.count; i++) stag.push(c.staggerMinSec + rng() * (c.staggerMaxSec - c.staggerMinSec));
    p.data.stagger = stag;
    let delay = c.leadSec;
    for (let i = 0; i < c.count; i++) {
      if (i > 0) delay += stag[i - 1];
      const a = rng() * TAU, r = Math.sqrt(rng()) * c.clusterSpread;
      p.members.push({ id: p.id + "-m" + i, role: c.role, index: i, ox: Math.cos(a) * r, oy: Math.sin(a) * r, delaySec: delay, spawned: false, dead: false, x: 0, y: 0, vx: 0, vy: 0, enteredView: false });
    }
  }

  function buildEncirclement(p, player, o) {
    const c = Object.assign({}, cfg.encirclement, o || {});
    validatePatternConfig(Object.assign({}, cfg, { encirclement: c }));
    // Escape valve orientation: toward the player's travel direction when moving, else toward open space
    // (from the player toward the viewport centre), else an rng angle when standing at the centre.
    let weakCenter, orient;
    const vx = fin(player.vx) ? player.vx : 0, vy = fin(player.vy) ? player.vy : 0;
    const cx = viewport.x + viewport.width / 2, cy = viewport.y + viewport.height / 2;
    if (Math.hypot(vx, vy) > 1) { weakCenter = Math.atan2(vy, vx); orient = "travel"; }
    else if (Math.hypot(cx - player.x, cy - player.y) > 20) { weakCenter = angleTo(player.x, player.y, cx, cy); orient = "open-space"; }
    else { weakCenter = rng() * TAU; orient = "rng"; }
    const n = c.count, step = TAU / n;
    const half = (c.weakSectorDeg / 2) * DEG;
    const members = [];
    let bodyK = 0;
    for (let i = 0; i < n; i++) {
      const ang = wrapAngle(weakCenter + i * step - Math.PI); // i = 0 opposite the weak centre keeps indices stable
      const inWeak = Math.abs(angDiff(ang, weakCenter)) <= half + EPS;
      const role = inWeak ? "fodder" : c.bodyRoles[bodyK++ % c.bodyRoles.length];
      members.push({ id: p.id + "-m" + i, role, index: i, angle: ang, weak: inWeak, hp: role === "fodder" ? 1 : undefined, spawned: false, dead: false, x: 0, y: 0, vx: 0, vy: 0 });
    }
    // Guarantee the contiguous fodder run is wide enough even if weakSectorDeg rounding leaves too few fodder slots:
    const chk = weakSectorOf(members);
    if (!chk.ok || chk.spanDeg < c.minWeakSectorDeg - 1e-6) {
      // widen: convert the nearest non-fodder members on both sides to fodder until the invariant holds
      for (let guard = 0; guard < n; guard++) {
        const sorted = members.slice().sort((a, b) => a.angle - b.angle);
        const cand = sorted.filter((m) => m.role !== "fodder").sort((a, b) => Math.abs(angDiff(a.angle, weakCenter)) - Math.abs(angDiff(b.angle, weakCenter)) || a.index - b.index);
        if (cand.length === 0) break;
        cand[0].role = "fodder"; cand[0].weak = true; cand[0].hp = 1;
        const k = weakSectorOf(members);
        if (k.ok && k.spanDeg >= c.minWeakSectorDeg - 1e-6) break;
      }
    }
    const final = weakSectorOf(members);
    if (!final.ok || final.spanDeg < c.minWeakSectorDeg - 1e-6) throw new RangeError(who + ": encirclement could not build a fodder-only weak sector of >= " + c.minWeakSectorDeg + " deg");
    p.phase = "hold";
    p.data = { cx: player.x, cy: player.y, radius: c.radius, startRadius: c.radius, innerRadius: c.innerRadius, safeBuffer: c.safeBuffer, holdSec: c.holdSec, closeSec: c.closeSec, dissolveSec: c.dissolveSec, lifeAfterCloseSec: c.lifeAfterCloseSec, weakCenter, weakOrient: orient, weakSectorDeg: final.spanDeg, weakStartAngle: final.startAngle, minWeakSectorDeg: c.minWeakSectorDeg, closeT: 0 };
    p.members = members;
  }

  function buildStampede(p, player, o) {
    const c = Object.assign({}, cfg.stampede, o || {});
    validatePatternConfig(Object.assign({}, cfg, { stampede: c }));
    const dirName = o && o.direction !== undefined ? o.direction : c.directions[Math.floor(rng() * c.directions.length) % c.directions.length];
    if (!["left", "right", "up", "down"].includes(dirName)) throw new RangeError(who + ": direction is " + show(dirName));
    const heading = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 }[dirName];
    const horiz = dirName === "left" || dirName === "right";
    const vp = viewport;
    // lane centre across the travel axis, placed so the lane crosses near the player but stays inside the viewport
    const across = horiz ? player.y : player.x;
    const lo = horiz ? vp.y + c.laneWidth / 2 : vp.x + c.laneWidth / 2;
    const hi = horiz ? vp.y + vp.height - c.laneWidth / 2 : vp.x + vp.width - c.laneWidth / 2;
    const laneCentre = Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), across));
    const rows = Math.min(c.rows, c.count);
    const rowGap = rows > 1 ? Math.min(c.spacing, (c.laneWidth - 20) / (rows - 1)) : 0;
    const colGap = c.spacing;
    const travelLen = horiz ? vp.width : vp.height;
    const entryEdge = dirName === "right" ? vp.x : dirName === "left" ? vp.x + vp.width : dirName === "down" ? vp.y : vp.y + vp.height;
    const sgn = dirName === "right" || dirName === "down" ? 1 : -1;
    const members = [];
    for (let i = 0; i < c.count; i++) {
      const row = i % rows, col = Math.floor(i / rows);
      const lat = laneCentre + (row - (rows - 1) / 2) * rowGap;
      const back = c.offscreenMargin + col * colGap + (row % 2) * (colGap / 2); // anti-overlap: staggered columns
      const along = entryEdge - sgn * back;
      members.push({ id: p.id + "-m" + i, role: c.role, index: i, row, col, x: horiz ? along : lat, y: horiz ? lat : along, vx: 0, vy: 0, spawned: false, dead: false, exited: false, enteredView: false });
    }
    const laneStart = entryEdge;
    p.members = members;
    p.phase = "warning";
    p.data = { direction: dirName, heading, horiz, sgn, laneCentre, laneWidth: c.laneWidth, laneStart, laneLength: travelLen, leadSec: c.leadSec, speed: c.speed, exitMargin: c.exitMargin, offscreenMargin: c.offscreenMargin };
  }

  function startPattern(pattern, player, o, source, events) {
    const p = newInstance(pattern);
    if (pattern === "pack-burst") buildPackBurst(p, player, o);
    else if (pattern === "encirclement") buildEncirclement(p, player, o);
    else buildStampede(p, player, o);
    p.source = source || "manual";
    active.push(p);
    lastStartGlobal = elapsed;
    lastStartByPattern[pattern] = elapsed;
    startLog.push({ patternId: p.id, pattern, atSec: round4(elapsed), source: p.source });
    const ev = { type: "choreography-start", pattern, patternId: p.id, t: round4(elapsed), source: p.source };
    if (pattern === "pack-burst") Object.assign(ev, { flankAngle: round4(p.data.flankAngle), anchor: { x: round4(p.data.anchor.x), y: round4(p.data.anchor.y) }, count: p.members.length, leadSec: p.data.leadSec });
    if (pattern === "encirclement") {
      Object.assign(ev, { center: { x: round4(p.data.cx), y: round4(p.data.cy) }, radius: p.data.radius, holdSec: p.data.holdSec, closeSec: p.data.closeSec, weakSector: { centerAngle: round4(p.data.weakCenter), startAngle: p.data.weakStartAngle, spanDeg: p.data.weakSectorDeg, orient: p.data.weakOrient, role: "fodder" } });
      for (const m of p.members) {
        m.spawned = true;
        m.x = p.data.cx + Math.cos(m.angle) * p.data.radius; m.y = p.data.cy + Math.sin(m.angle) * p.data.radius;
        events.push({ type: "spawn", pattern, patternId: p.id, enemyId: m.id, role: m.role, x: round4(m.x), y: round4(m.y), vx: 0, vy: 0, angle: round4(m.angle), weakSector: m.weak, hold: true, t: round4(elapsed) });
      }
    }
    if (pattern === "stampede") Object.assign(ev, { direction: p.data.direction, heading: round4(p.data.heading), laneCentre: round4(p.data.laneCentre), laneWidth: p.data.laneWidth, leadSec: p.data.leadSec, count: p.members.length });
    events.push(ev);
    return p;
  }

  function endPattern(p, reason, events) {
    p.phase = "done";
    events.push({ type: "choreography-end", pattern: p.pattern, patternId: p.id, reason, t: round4(elapsed) });
    if (p.pattern === "encirclement") {
      for (const m of p.members) if (!m.dead && !m.released) { m.released = true; events.push({ type: "encirclement-release", pattern: p.pattern, patternId: p.id, enemyId: m.id, role: m.role, reason, t: round4(elapsed) }); }
    }
    active = active.filter((q) => q !== p);
  }

  // ------------------------------------------------ per-pattern stepping
  function stepPack(p, dt, player, dead, events) {
    const d = p.data;
    p.t += dt;
    if (p.phase === "warning" && p.t >= d.leadSec - EPS) { p.phase = "burst"; events.push({ type: "pack-burst-release", pattern: p.pattern, patternId: p.id, t: round4(elapsed) }); }
    // cohesion anchor drifts toward the player at pack speed
    const a = angleTo(d.anchor.x, d.anchor.y, player.x, player.y);
    if (p.phase === "burst") { d.anchor.x += Math.cos(a) * d.speed * dt; d.anchor.y += Math.sin(a) * d.speed * dt; }
    let lastSpawn = 0;
    for (const m of p.members) {
      lastSpawn = Math.max(lastSpawn, m.delaySec);
      if (dead.has(m.id)) m.dead = true;
      if (!m.spawned && p.t >= m.delaySec - EPS) {
        m.spawned = true; m.x = d.spawnAnchor.x + m.ox; m.y = d.spawnAnchor.y + m.oy;
        const h = angleTo(m.x, m.y, player.x, player.y);
        m.vx = Math.cos(h) * d.speed; m.vy = Math.sin(h) * d.speed;
        events.push({ type: "spawn", pattern: p.pattern, patternId: p.id, enemyId: m.id, role: m.role, x: round4(m.x), y: round4(m.y), vx: round4(m.vx), vy: round4(m.vy), flankAngle: round4(d.flankAngle), cohesion: { x: round4(d.anchor.x), y: round4(d.anchor.y) }, delaySec: round4(m.delaySec), t: round4(elapsed) });
      }
      if (m.spawned && !m.dead) {
        // steer: toward the player, pulled toward the cohesion anchor so the pack stays together
        const hp = angleTo(m.x, m.y, player.x, player.y);
        const tx = d.anchor.x + m.ox, ty = d.anchor.y + m.oy;
        const hc = angleTo(m.x, m.y, tx, ty);
        let dx = Math.cos(hp) * (1 - d.cohesionPull) + Math.cos(hc) * d.cohesionPull;
        let dy = Math.sin(hp) * (1 - d.cohesionPull) + Math.sin(hc) * d.cohesionPull;
        const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
        m.vx = dx * d.speed; m.vy = dy * d.speed;
        m.x += m.vx * dt; m.y += m.vy * dt;
        if (!m.enteredView && insideView(viewport, m.x, m.y, 0)) { m.enteredView = true; events.push({ type: "pack-enter", pattern: p.pattern, patternId: p.id, enemyId: m.id, leadSec: round4(m.delaySec), t: round4(elapsed) }); }
        events.push({ type: "steer", pattern: p.pattern, patternId: p.id, enemyId: m.id, x: round4(m.x), y: round4(m.y), vx: round4(m.vx), vy: round4(m.vy), heading: round4(Math.atan2(m.vy, m.vx)), cohesion: { x: round4(d.anchor.x), y: round4(d.anchor.y) } });
      }
    }
    const allDone = p.members.every((m) => m.dead || (m.spawned && false));
    if (allDone || p.t >= lastSpawn + d.lifeSec - EPS) endPattern(p, allDone ? "cleared" : "expired", events);
  }

  function stepEncirclement(p, dt, player, dead, ctx, events) {
    const d = p.data;
    p.t += dt;
    for (const m of p.members) if (dead.has(m.id)) m.dead = true;
    const brokenByGame = Array.isArray(ctx.brokenPatternIds) && ctx.brokenPatternIds.includes(p.id);
    const weak = p.members.filter((m) => m.weak);
    const weakCleared = weak.length > 0 && weak.every((m) => m.dead);
    if (brokenByGame || weakCleared) { endPattern(p, "broken", events); return; }
    if (p.members.every((m) => m.dead)) { endPattern(p, "cleared", events); return; }
    if (p.phase === "hold" && p.t >= d.holdSec - EPS) {
      p.phase = "close"; p.data.closeT = Math.max(0, p.t - d.holdSec);
      events.push({ type: "encirclement-close-start", pattern: p.pattern, patternId: p.id, heldSec: round4(Math.min(p.t, d.holdSec)), t: round4(elapsed) });
    } else if (p.phase === "close") {
      d.closeT = p.t - d.holdSec;
    }
    let radius;
    if (p.phase === "hold") {
      const pulse = Math.sin(p.t * TAU * 1.5) * 6 * Math.min(1, p.t / Math.max(d.holdSec, EPS));
      radius = d.startRadius + pulse;
    } else {
      const k = Math.min(1, d.closeT / d.closeSec);
      radius = d.startRadius + (d.innerRadius - d.startRadius) * k;
    }
    d.radius = radius;
    for (const m of p.members) {
      if (m.dead) continue;
      m.x = d.cx + Math.cos(m.angle) * radius; m.y = d.cy + Math.sin(m.angle) * radius;
      const inward = p.phase === "close" ? -(d.startRadius - d.innerRadius) / d.closeSec : 0;
      m.vx = Math.cos(m.angle) * inward; m.vy = Math.sin(m.angle) * inward;
      events.push({ type: "steer", pattern: p.pattern, patternId: p.id, enemyId: m.id, role: m.role, phase: p.phase, x: round4(m.x), y: round4(m.y), vx: round4(m.vx), vy: round4(m.vy), radius: round4(radius) });
    }
    if (p.phase === "close" && d.closeT >= d.closeSec + d.lifeAfterCloseSec - EPS) endPattern(p, "expired", events);
  }

  function stepStampede(p, dt, dead, events) {
    const d = p.data;
    p.t += dt;
    for (const m of p.members) if (dead.has(m.id)) m.dead = true;
    if (p.phase === "warning" && p.t >= d.leadSec - EPS) {
      p.phase = "rush";
      for (const m of p.members) {
        if (m.dead) continue;
        m.spawned = true;
        m.vx = Math.cos(d.heading) * d.speed; m.vy = Math.sin(d.heading) * d.speed;
        events.push({ type: "spawn", pattern: p.pattern, patternId: p.id, enemyId: m.id, role: m.role, x: round4(m.x), y: round4(m.y), vx: round4(m.vx), vy: round4(m.vy), heading: round4(d.heading), fixedHeading: true, t: round4(elapsed) });
      }
      events.push({ type: "stampede-release", pattern: p.pattern, patternId: p.id, leadSec: round4(p.t), t: round4(elapsed) });
    }
    if (p.phase === "rush") {
      const vp = viewport;
      for (const m of p.members) {
        if (!m.spawned || m.dead || m.exited) continue;
        m.vx = Math.cos(d.heading) * d.speed; m.vy = Math.sin(d.heading) * d.speed; // fixed heading: never re-aimed
        m.x += m.vx * dt; m.y += m.vy * dt;
        if (!m.enteredView && insideView(vp, m.x, m.y, 0)) { m.enteredView = true; m.enteredAt = p.t; events.push({ type: "stampede-enter", pattern: p.pattern, patternId: p.id, enemyId: m.id, warnedSec: round4(p.t), t: round4(elapsed) }); }
        const along = d.horiz ? m.x : m.y;
        const far = d.direction === "right" ? vp.x + vp.width : d.direction === "left" ? vp.x : d.direction === "down" ? vp.y + vp.height : vp.y;
        const past = d.sgn > 0 ? along > far + d.exitMargin : along < far - d.exitMargin;
        if (past) {
          m.exited = true;
          events.push({ type: "stampede-exit", pattern: p.pattern, patternId: p.id, enemyId: m.id, exited: true, awardXp: false, countAsKill: false, t: round4(elapsed) });
        } else {
          events.push({ type: "steer", pattern: p.pattern, patternId: p.id, enemyId: m.id, x: round4(m.x), y: round4(m.y), vx: round4(m.vx), vy: round4(m.vy), heading: round4(d.heading), fixedHeading: true });
        }
      }
    }
    if (p.members.every((m) => m.dead || m.exited)) endPattern(p, p.members.some((m) => m.exited) ? "exited" : "cleared", events);
  }

  // ------------------------------------------------ beats
  function readBeats(ctx) {
    const found = [];
    for (const b of schedule) if (elapsed >= b.atSec - EPS && !firedBeats.has(b.key)) found.push({ key: b.key, pattern: b.pattern, source: "schedule" });
    const pacing = ctx.pacing;
    if (pacing && typeof pacing.beatsUpTo === "function") {
      const keys = pacing.beatsUpTo(elapsed);
      if (!Array.isArray(keys)) throw new TypeError(who + ": pacing.beatsUpTo() must return an array of beat keys");
      let eliteN = 0;
      for (const k of keys) {
        str(who, "pacing beat key", k);
        if (k.startsWith("boss:")) { if (!firedBeats.has(k)) { firedBeats.add(k); bossBeatSeen = true; } else bossBeatSeen = true; continue; }
        if (k.startsWith("elite:")) {
          eliteN++;
          if (firedBeats.has(k)) continue;
          if (!eliteBeats) { firedBeats.add(k); continue; }
          const list = Array.isArray(eliteBeats.patterns) && eliteBeats.patterns.length ? eliteBeats.patterns : ELITE_BEAT_PATTERNS.patterns;
          const pat = eliteBeats.mode === "pattern" ? list[0] : list[(eliteN - 1) % list.length];
          found.push({ key: k, pattern: pat, source: "elite-beat" });
        }
      }
    }
    if (Array.isArray(ctx.beats)) for (const b of ctx.beats) { obj(who, "ctx.beats[]", b); if (!firedBeats.has(str(who, "ctx.beats[].key", b.key)) && PATTERNS.includes(b.pattern)) found.push({ key: b.key, pattern: b.pattern, source: "external" }); }
    for (const f of found) {
      if (firedBeats.has(f.key) || pending.some((q) => q.key === f.key)) continue;
      firedBeats.add(f.key);
      pending.push(f);
    }
  }

  function drainPending(player, events) {
    let guard = 0;
    while (pending.length && guard++ < 16) {
      const nx = pending[0];
      if (suppressed()) { pending.shift(); events.push({ type: "choreography-skipped", pattern: nx.pattern, beatKey: nx.key, reason: "suppressed", t: round4(elapsed) }); continue; }
      const block = fairnessBlock(nx.pattern);
      if (block === "encirclement-active" || block === "max-concurrent" || block === "global-cooldown" || block === "pattern-cooldown") {
        // try later patterns? keep order: wait for the head
        break;
      }
      pending.shift();
      startPattern(nx.pattern, player, undefined, nx.source + ":" + nx.key, events);
    }
  }

  const api = {
    get elapsedSec() { return round4(elapsed); },
    get ringIndex() { return ringIndex; },
    get bossActive() { return bossActive; },
    setBossActive(v) { bossActive = bool(who, "bossActive", v); return api; },
    get suppressSpecials() { return suppressSpecials; },
    setSuppressSpecials(v) { suppressSpecials = bool(who, "suppressSpecials", v); return api; },
    isSuppressed() { return suppressed(); },
    maxConcurrentNow() { return capNow(); },
    activePatterns() { return active.map((p) => ({ patternId: p.id, pattern: p.pattern, phase: p.phase, t: round4(p.t), members: p.members.length, source: p.source })); },
    firedBeats() { return Array.from(firedBeats); },
    pendingBeats() { return pending.map((p) => clone(p)); },
    startLog() { return startLog.map((s) => clone(s)); },
    canStart(pattern) { if (!PATTERNS.includes(pattern)) throw new RangeError(who + ": pattern is " + show(pattern)); const b = fairnessBlock(pattern); return { ok: b === null, reason: b }; },

    /** request(pattern, ctx?) -> { ok, reason, patternId?, events } starts a pattern now if every fairness rule allows it. */
    request(pattern, ctx = {}) {
      if (!PATTERNS.includes(pattern)) throw new RangeError(who + ": pattern is " + show(pattern));
      obj(who, "ctx", ctx);
      if (ctx.bossActive !== undefined) bossActive = bool(who, "ctx.bossActive", ctx.bossActive);
      if (ctx.suppressSpecials !== undefined) suppressSpecials = bool(who, "ctx.suppressSpecials", ctx.suppressSpecials);
      if (ctx.ringIndex !== undefined) ringIndex = whole(who, "ctx.ringIndex", ctx.ringIndex, 0);
      if (ctx.viewport !== undefined) viewport = viewportOf(who, ctx.viewport);
      const player = ctx.player === undefined ? { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 } : point(who, "ctx.player", ctx.player);
      const events = [];
      const block = fairnessBlock(pattern);
      if (block !== null) return { ok: false, reason: block, events };
      const p = startPattern(pattern, player, ctx.patternOpts, "request", events);
      return { ok: true, reason: null, patternId: p.id, events };
    },

    /**
     * tick(dt, ctx?) -> { elapsedSec, ringIndex, suppressed, events, active }
     * ctx: { elapsedSec?, player: { x, y, vx?, vy? }, viewport?, ringIndex?, pacing? (Progression v1.1 pacing),
     *        beats?: [{ key, pattern }], bossActive?, suppressSpecials?, deadEnemyIds?: [ids], brokenPatternIds?: [ids] }
     */
    tick(dt, ctx = {}) {
      nonNeg(who, "dt", dt);
      obj(who, "ctx", ctx);
      if (ctx.elapsedSec !== undefined) elapsed = nonNeg(who, "ctx.elapsedSec", ctx.elapsedSec); else elapsed += dt;
      if (ctx.ringIndex !== undefined) ringIndex = whole(who, "ctx.ringIndex", ctx.ringIndex, 0);
      else if (ctx.pacing && typeof ctx.pacing.ringIndexAt === "function") ringIndex = ctx.pacing.ringIndexAt(elapsed);
      if (ctx.viewport !== undefined) viewport = viewportOf(who, ctx.viewport);
      if (ctx.bossActive !== undefined) bossActive = bool(who, "ctx.bossActive", ctx.bossActive);
      if (ctx.suppressSpecials !== undefined) suppressSpecials = bool(who, "ctx.suppressSpecials", ctx.suppressSpecials);
      const player = ctx.player === undefined ? { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 } : point(who, "ctx.player", ctx.player);
      const dead = new Set(Array.isArray(ctx.deadEnemyIds) ? ctx.deadEnemyIds : ctx.deadEnemyIds instanceof Set ? Array.from(ctx.deadEnemyIds) : []);
      const events = [];
      readBeats(ctx);
      if (suppressed() && !finishActiveWhenSuppressed && active.length) for (const p of active.slice()) endPattern(p, "suppressed", events);
      for (const p of active.slice()) {
        if (p.pattern === "pack-burst") stepPack(p, dt, player, dead, events);
        else if (p.pattern === "encirclement") stepEncirclement(p, dt, player, dead, ctx, events);
        else stepStampede(p, dt, dead, events);
      }
      drainPending(player, events);
      return { elapsedSec: round4(elapsed), ringIndex, suppressed: suppressed(), events, active: api.activePatterns() };
    },

    /**
     * getActiveTelegraphs() -> plain descriptors in the enemy-roles-v1 grammar:
     * { kind, x, y, angle, length, width, radius, arcSpan, progress, remainingSec, pattern, patternId, threatLevel, ... }
     */
    getActiveTelegraphs() {
      const out = [];
      const base = (kind, p, threat) => ({ kind, x: 0, y: 0, angle: 0, length: 0, width: 0, radius: 0, arcSpan: 0, progress: 0, remainingSec: 0, pattern: p.pattern, patternId: p.id, threatLevel: threat });
      for (const p of active) {
        const d = p.data;
        if (p.pattern === "pack-burst" && p.phase === "warning") {
          const t = base("circle", p, "low");
          // marker on the viewport edge side where the pack will enter, along the flank angle
          const a = d.flankAngle;
          const reach = edgeReach(viewport, d.spawnAnchor, a);
          t.x = round4(reach.x); t.y = round4(reach.y); t.angle = round4(a + Math.PI); t.radius = d.telegraphRadius;
          t.progress = round4(Math.max(0, Math.min(1, p.t / d.leadSec))); t.remainingSec = round4(Math.max(0, d.leadSec - p.t));
          t.flankAngle = round4(a);
          out.push(t);
        } else if (p.pattern === "encirclement") {
          const ring = base("circle", p, "medium");
          ring.x = round4(d.cx); ring.y = round4(d.cy); ring.radius = round4(d.radius);
          if (p.phase === "hold") { ring.progress = round4(Math.max(0, Math.min(1, p.t / d.holdSec))); ring.remainingSec = round4(Math.max(0, d.holdSec - p.t)); ring.phase = "hold"; }
          else { ring.progress = round4(Math.max(0, Math.min(1, d.closeT / d.closeSec))); ring.remainingSec = round4(Math.max(0, d.closeSec - d.closeT)); ring.phase = "close"; }
          out.push(ring);
          const gap = base("arc", p, "low");
          gap.x = ring.x; gap.y = ring.y; gap.radius = ring.radius; gap.angle = round4(d.weakCenter); gap.arcSpan = round4(d.weakSectorDeg * DEG);
          gap.progress = ring.progress; gap.remainingSec = ring.remainingSec; gap.phase = ring.phase; gap.weakSector = true; gap.escapeValve = true;
          out.push(gap);
        } else if (p.pattern === "stampede" && p.phase === "warning") {
          const t = base("lane", p, "high");
          t.angle = round4(d.heading);
          if (d.horiz) { t.x = round4(d.laneStart); t.y = round4(d.laneCentre); } else { t.x = round4(d.laneCentre); t.y = round4(d.laneStart); }
          t.length = round4(d.laneLength); t.width = round4(d.laneWidth);
          t.progress = round4(Math.max(0, Math.min(1, p.t / d.leadSec))); t.remainingSec = round4(Math.max(0, d.leadSec - p.t));
          t.direction = d.direction;
          out.push(t);
        }
      }
      return out;
    },

    /** members(patternId?) -> live member records (positions, role, spawned, dead, exited). */
    members(patternId) {
      const out = [];
      for (const p of active) if (patternId === undefined || p.id === patternId) for (const m of p.members) out.push(Object.assign({ patternId: p.id, pattern: p.pattern }, clone(m)));
      return out;
    },

    serialize() {
      const out = {
        version: VERSION, elapsedSec: elapsed, ringIndex, nextId, bossActive, suppressSpecials, bossBeatSeen,
        lastStartGlobal, lastStartByPattern: clone(lastStartByPattern), firedBeats: Array.from(firedBeats), pending: clone(pending),
        startLog: clone(startLog), viewport: clone(viewport), active: clone(active),
      };
      if (typeof rng.getState === "function") out.rngState = rng.getState();
      return out;
    },
    hydrate(st) {
      obj(who, "state", st);
      if (st.version !== undefined && st.version !== VERSION) throw new RangeError(who + ": state.version is " + show(st.version) + " (expected " + VERSION + ")");
      elapsed = nonNeg(who, "state.elapsedSec", st.elapsedSec);
      ringIndex = whole(who, "state.ringIndex", st.ringIndex, 0);
      nextId = whole(who, "state.nextId", st.nextId, 1);
      bossActive = st.bossActive === true; suppressSpecials = st.suppressSpecials === true; bossBeatSeen = st.bossBeatSeen === true;
      lastStartGlobal = st.lastStartGlobal === null || st.lastStartGlobal === undefined ? null : num(who, "state.lastStartGlobal", st.lastStartGlobal);
      lastStartByPattern = Object.assign({ "pack-burst": null, encirclement: null, stampede: null }, clone(st.lastStartByPattern || {}));
      if (!Array.isArray(st.firedBeats)) throw new TypeError(who + ": state.firedBeats must be an array");
      firedBeats = new Set(st.firedBeats.map((k) => str(who, "state.firedBeats[]", k)));
      pending = Array.isArray(st.pending) ? clone(st.pending) : [];
      startLog = Array.isArray(st.startLog) ? clone(st.startLog) : [];
      if (st.viewport) viewport = viewportOf(who, st.viewport);
      if (!Array.isArray(st.active)) throw new TypeError(who + ": state.active must be an array");
      active = clone(st.active);
      if (st.rngState !== undefined && typeof rng.setState === "function") rng.setState(st.rngState);
      return api;
    },
  };
  return api;
}

// Where the flank ray from outside meets the viewport: march from the anchor toward the viewport centre.
function edgeReach(vp, anchor, flank) {
  const cx = vp.x + vp.width / 2, cy = vp.y + vp.height / 2;
  const dx = Math.cos(flank), dy = Math.sin(flank); // from centre outward to anchor
  let tx = Infinity, ty = Infinity;
  if (Math.abs(dx) > EPS) tx = (vp.width / 2) / Math.abs(dx);
  if (Math.abs(dy) > EPS) ty = (vp.height / 2) / Math.abs(dy);
  const t = Math.min(tx, ty);
  void anchor;
  return { x: cx + dx * t, y: cy + dy * t };
}

// ---------------------------------------------------------------- telegraph drawing (same plan grammar as enemy-roles-v1)
export const TELEGRAPH_STYLE = Object.freeze({
  lane: Object.freeze({ helper: "drawStrokeRect", color: "#ff4a3a", width: 2 }),
  circle: Object.freeze({ helper: "drawEllipseStroke", color: "#ffb13c", width: 2, flatten: 0.6 }),
  arc: Object.freeze({ helper: "drawArcStroke", color: "#5ad1ff", width: 3 }),
});

/** telegraphDrawPlan(desc, style?) -> [{ helper, args, progress }] naming Sprite System v2.7 helpers. */
export function telegraphDrawPlan(desc, style = {}) {
  const w = "telegraphDrawPlan";
  obj(w, "desc", desc); obj(w, "style", style);
  if (!TELEGRAPH_KINDS.includes(desc.kind)) throw new RangeError(w + ": desc.kind is " + show(desc.kind));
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

/** drawTelegraphs(ctx, descriptors, sprite, style?) -> count drawn. sprite is Sprite System v2.7 (or its front door). */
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

export default {
  NAME, VERSION, STATUS, PATTERNS, ROLE_IDS, TELEGRAPH_KINDS, MIN_WEAK_SECTOR_DEG, MIN_WARNING_LEAD_SEC,
  DEFAULT_VIEWPORT, DEFAULT_PATTERN_CONFIG, DEFAULT_BEAT_SCHEDULE, mulberry32, weakSectorOf,
  createChoreographyDirector, telegraphDrawPlan, drawTelegraphs, TELEGRAPH_STYLE,
};
