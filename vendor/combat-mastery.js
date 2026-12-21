/**
 * Combat Mastery v1 (0.1.0-proposed). Generic drop-in, pure logic, fixed 1/60 s ticks.
 * Readable combat + tells, gear-feel deltas for Physics System v2 world.platformer actors, gear skills,
 * 4 Fundamentals + organic gear mastery (scrap -> honed -> mastered -> legendary), and the Heart of the Warrior
 * knockdown recovery (Bone Scramble at low Composure tightening into a Composure Snap at high Composure).
 * No dependencies, no DOM, no wall clock, no global random source. All state is plain integers/strings: snapshot/restore + hash.
 */
export const VERSION = "0.1.0-proposed";
export const NAME = "Combat Mastery";
export const STEP = 1 / 60;
export const TIERS = Object.freeze(["scrap", "honed", "mastered", "legendary"]);
export const FUNDAMENTALS = Object.freeze(["parry", "strike", "footwork", "composure"]);
export const STATES = Object.freeze(["idle", "windup", "active", "recovery", "staggered", "knockdown"]);
export const RULES = Object.freeze(["riposte", "red-guard", "iron-poise", "second-wind", "featherweight"]);
// Physics System v2 PLATFORMER_PRESETS.crisp values for the fields this tool adjusts (pass your own base to physics()).
export const PHYS_BASE = Object.freeze({ runSpeed: 6, groundAccel: 70, airAccel: 45, airDecel: 30, gravity: 40, fallMax: 14, jumpSpeed: 12 });
export const PHYS_BOUNDS = Object.freeze({ run: Object.freeze([0.6, 1.25]), jump: Object.freeze([0.75, 1.2]), grav: Object.freeze([0.85, 1.35]), air: Object.freeze([0.6, 1.35]), accel: Object.freeze([0.7, 1]) });
export const TIER_WEIGHT_PCT = Object.freeze([100, 85, 70, 55]);
export const TIER_DAMAGE_PCT = Object.freeze([100, 115, 130, 150]);
export const TIER_COOLDOWN_PCT = Object.freeze([100, 85, 70, 50]);
export const TIER_PALETTE = Object.freeze(["rust", "iron", "silver", "gold"]);
export const DEFAULTS = Object.freeze({
  seed: 1, thresholds: Object.freeze({ honed: 100, mastered: 400, legendary: 1200 }),
  hp: 100, poise: 4, composure: 300, postureMax: 100, postureRegenDelay: 60, postureRegen: 1,
  staggerTicks: 60, flinchTicks: 12, parryWindow: 6, perfectParry: 3, parryRecovery: 14,
  dodgeIframes: 8, dodgeRecovery: 8, cleanDodge: 5, guardChipPct: 25, guardPosturePct: 60,
  comboGap: 45, comebackIframes: 20, xpTimeTicks: 60
});
const XP = Object.freeze({ strike: 3, cleanStrike: 8, parry: 4, cleanParry: 10, combo: 15, guard: 3, dodge: 2, cleanDodge: 8, snap: 12, scramble: 6, skill: 5 });
const COMP = Object.freeze({ cleanParry: 50, cleanDodge: 40, cleanStrike: 30, hitTaken: -80, snap: 80, rise: 20 });

const rd = (x) => Math.floor(x + 0.5);
const lerp = (a, b, u) => a + (b - a) * u;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const isInt = (v) => typeof v === "number" && Number.isInteger(v);
const terr = (m) => { throw new TypeError("combat-mastery: " + m); };

/** Heart of the Warrior curve: Composure (0..1000) -> knockdown recovery parameters (ticks). Pure. */
export function recoveryCurve(composure, secondWind) {
  const c = clamp(composure, 0, 1000) / 1000;
  const s = c * c * (3 - 2 * c);
  const need = Math.max(1, rd(lerp(5, 1, s)) - (secondWind ? 1 : 0));
  return { mode: c < 0.5 ? "bone-scramble" : "composure-snap", period: rd(lerp(44, 30, c)), jitter: rd(lerp(14, 0, s)), half: rd(lerp(7, 3, c)), need, max: rd(lerp(300, 150, c)) };
}

export function fnv1a(str, h) {
  h = h === undefined ? 0x811c9dc5 : h >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
const hex8 = (n) => (n >>> 0).toString(16).padStart(8, "0");
export function hashString(str) { return hex8(fnv1a(str)) + hex8(fnv1a(str, 0x01000193 ^ 0x9e3779b9)); }

function rnd(f) {
  f.rng = (f.rng + 0x6d2b79f5) >>> 0; let t = f.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function checkGear(gear) {
  const out = {};
  for (const id of Object.keys(gear || {})) {
    const g = gear[id];
    if (!g || typeof g.slot !== "string" || !g.slot) terr("gear " + id + " needs a slot");
    if (typeof g.weight !== "number" || !(g.weight >= 0 && g.weight <= 100)) terr("gear " + id + " weight 0..100");
    const m = g.mods || {};
    for (const k of Object.keys(m)) if (["run", "jump", "grav", "air"].indexOf(k) < 0 || typeof m[k] !== "number" || !(Math.abs(m[k]) <= 1)) terr("gear " + id + " bad mod " + k);
    if (g.skill) { const s = g.skill; if (typeof s.id !== "string" || ![s.w, s.a, s.r, s.cooldown].every(isInt) || s.a < 1 || s.w < 0 || s.r < 0 || s.cooldown < 0) terr("gear " + id + " bad skill"); }
    const tiers = g.tiers || {};
    for (const k of Object.keys(tiers)) { if (TIERS.indexOf(k) < 1) terr("gear " + id + " bad tier " + k); for (const r of tiers[k].rules || []) if (RULES.indexOf(r) < 0) terr("gear " + id + " unknown rule " + r); }
    out[id] = g;
  }
  return out;
}
function checkMoves(moves) {
  for (const id of Object.keys(moves || {})) {
    const m = moves[id];
    if (!m || ![m.w, m.a, m.r].every(isInt) || m.w < 0 || m.a < 1 || m.r < 0) terr("move " + id + " needs integer w>=0 a>=1 r>=0");
    if (m.tell != null && m.tell !== "yellow" && m.tell !== "red") terr("move " + id + " tell must be yellow, red or null");
    for (const k of ["damage", "posture", "impact"]) if (m[k] != null && !(isInt(m[k]) && m[k] >= 0)) terr("move " + id + " " + k + " must be an integer >= 0");
  }
  return moves || {};
}

export function createCombat(opts = {}) {
  const cfg = Object.assign({}, DEFAULTS, opts.config || {});
  cfg.thresholds = Object.assign({}, DEFAULTS.thresholds, (opts.config || {}).thresholds || {});
  if (!(cfg.thresholds.honed < cfg.thresholds.mastered && cfg.thresholds.mastered < cfg.thresholds.legendary && cfg.thresholds.honed > 0)) terr("thresholds must rise: 0 < honed < mastered < legendary");
  const gear = checkGear(opts.gear);
  const moves = checkMoves(opts.moves);
  const combos = opts.combos || {};
  for (const id of Object.keys(combos)) if (!Array.isArray(combos[id]) || combos[id].length < 2 || combos[id].some((m) => !moves[m])) terr("combo " + id + " must list 2+ known moves");
  const seed = isInt(opts.seed) ? opts.seed >>> 0 : cfg.seed >>> 0;
  const cfgHash = hashString(JSON.stringify({ gear, moves, combos, cfg }));
  let S = { v: 1, cfg: cfgHash, tick: 0, seed, f: [] };
  let EV = [];
  const thr = [0, cfg.thresholds.honed, cfg.thresholds.mastered, cfg.thresholds.legendary];

  const emit = (o) => { const e = Object.assign({ t: S.tick }, o); EV.push(e); return e; };
  const F = (id) => { for (const f of S.f) if (f.id === id) return f; return terr("unknown fighter " + id); };
  const piece = (f, uid) => { for (const p of f.pieces) if (p.uid === uid) return p; return null; };
  const equipped = (f) => Object.keys(f.load).sort().map((slot) => piece(f, f.load[slot]));
  const weaponOf = (f) => (f.load.weapon ? piece(f, f.load.weapon) : null);
  const pieceRules = (p) => { const out = []; const t = gear[p.gear].tiers || {}; for (let i = 1; i <= p.tier; i++) for (const r of ((t[TIERS[i]] || {}).rules || [])) if (out.indexOf(r) < 0) out.push(r); return out; };
  const rulesOf = (f) => { const out = []; for (const p of equipped(f)) for (const r of pieceRules(p)) if (out.indexOf(r) < 0) out.push(r); return out.sort(); };
  const visualOf = (p) => { const flags = []; const t = gear[p.gear].tiers || {}; for (let i = 1; i <= p.tier; i++) for (const x of ((t[TIERS[i]] || {}).flags || [])) if (flags.indexOf(x) < 0) flags.push(x); return { tier: TIERS[p.tier], glow: p.tier, palette: TIER_PALETTE[p.tier], aura: p.tier === 3, flags }; };
  const setState = (f, st, t) => { f.state = st; f.st0 = t; };
  const addComp = (f, d) => { f.comp = clamp(f.comp + d, 0, 1000); };
  const fund = (f, k, clean, p) => { f.fund[k].total++; if (clean) { f.fund[k].clean++; if (p) p.clean[k]++; } };

  function addXp(f, p, n) {
    if (!p || n <= 0) return;
    p.xp += n;
    while (p.tier < 3 && p.xp >= thr[p.tier + 1]) {
      const before = pieceRules(p); p.tier++;
      const now = pieceRules(p).filter((r) => before.indexOf(r) < 0);
      emit({ k: "tierup", who: f.id, piece: p.uid, gear: p.gear, from: TIERS[p.tier - 1], to: TIERS[p.tier], unlocked: now, visual: visualOf(p) });
    }
  }
  const xpWeapon = (f, n) => addXp(f, weaponOf(f), n);
  const xpBody = (f, n, k, clean) => { for (const p of equipped(f)) if (gear[p.gear].slot !== "weapon") { addXp(f, p, n); if (clean && k) p.clean[k]++; } };

  function poiseOf(f) { let p = f.poise; for (const q of equipped(f)) p += (gear[q.gear].poise || 0) + 2 * q.tier; return p; }

  function physics(id, base) {
    const f = F(id); const b = Object.assign({}, PHYS_BASE, base || {});
    let W = 0, mr = 0, mj = 0, mg = 0, ma = 0;
    for (const p of equipped(f)) {
      const g = gear[p.gear]; const m = g.mods || {};
      const wf = pieceRules(p).indexOf("featherweight") >= 0 ? 0 : TIER_WEIGHT_PCT[p.tier];
      W += g.weight * wf / 100; mr += m.run || 0; mj += m.jump || 0; mg += m.grav || 0; ma += m.air || 0;
    }
    const B = PHYS_BOUNDS;
    const mult = { run: clamp(1 - 0.015 * W + mr, B.run[0], B.run[1]), jump: clamp(1 - 0.008 * W + mj, B.jump[0], B.jump[1]), grav: clamp(1 + 0.01 * W + mg, B.grav[0], B.grav[1]), air: clamp(1 - 0.012 * W + ma, B.air[0], B.air[1]), accel: clamp(1 - 0.01 * W, B.accel[0], B.accel[1]) };
    const patch = { runSpeed: b.runSpeed * mult.run, groundAccel: b.groundAccel * mult.accel, airAccel: b.airAccel * mult.air, airDecel: b.airDecel * mult.air, gravity: b.gravity * mult.grav, fallMax: b.fallMax, jumpSpeed: b.jumpSpeed * mult.jump };
    let effect = null;
    if (f.state === "active" && f.move && f.move.kind === "skill") {
      const s = skillDef(f, f.move.id); effect = s ? Object.assign({ skill: s.id }, s.effect || {}) : null;
      if (effect && effect.kind === "glide") { patch.gravity = patch.gravity * (effect.gravityMul === undefined ? 0.25 : effect.gravityMul); patch.fallMax = Math.min(patch.fallMax, effect.fallMax === undefined ? 2 : effect.fallMax); }
      if (effect && effect.kind === "slide") patch.runSpeed = patch.runSpeed * (effect.speedMul === undefined ? 1.6 : effect.speedMul);
    }
    const deltas = {}; for (const k of Object.keys(patch)) deltas[k] = patch[k] - b[k];
    return { patch, deltas, mult, weight: W, poise: poiseOf(f), effect };
  }

  function skillDef(f, sid) { for (const p of equipped(f)) { const s = gear[p.gear].skill; if (s && s.id === sid) return Object.assign({ piece: p.uid, tier: p.tier }, s); } return null; }

  function startMove(f, t, m) { f.move = { id: m.id, kind: m.kind, t0: t, w: m.w, a: m.a, r: m.r, tell: m.tell || null, target: m.target || null, hit: [] }; setState(f, m.w > 0 ? "windup" : "active", t); }

  function applyInput(f, t) {
    const inp = f.inp; f.inp = null;
    f.guard = !!(inp && inp.guard) && f.state === "idle";
    if (!inp) return;
    if (f.state === "knockdown") { if (inp.recover) recoverPress(f, t); return; }
    const what = inp.dodge ? "dodge" : inp.parry ? "parry" : inp.skill ? "skill" : inp.attack ? "attack" : null;
    if (!what) return;
    if (f.state !== "idle") { emit({ k: "reject", who: f.id, what, reason: "busy" }); return; }
    if (what === "dodge") { startMove(f, t, { id: "dodge", kind: "dodge", w: 0, a: cfg.dodgeIframes, r: cfg.dodgeRecovery }); emit({ k: "dodge", who: f.id }); return; }
    if (what === "parry") { const wp = weaponOf(f); startMove(f, t, { id: "parry", kind: "parry", w: 0, a: cfg.parryWindow + (wp ? wp.tier : 0), r: cfg.parryRecovery }); emit({ k: "parry-try", who: f.id }); return; }
    if (what === "skill") {
      const s = skillDef(f, inp.skill);
      if (!s) { emit({ k: "reject", who: f.id, what, skill: inp.skill, reason: "not-bound" }); return; }
      if ((f.cd[s.id] || 0) > t) { emit({ k: "reject", who: f.id, what, skill: s.id, reason: "cooldown", ready: f.cd[s.id] }); return; }
      if (s.needs && !(inp.ctx && inp.ctx[s.needs])) { emit({ k: "reject", who: f.id, what, skill: s.id, reason: "needs-" + s.needs }); return; }
      f.cd[s.id] = t + Math.floor(s.cooldown * TIER_COOLDOWN_PCT[s.tier] / 100);
      startMove(f, t, { id: s.id, kind: "skill", w: s.w, a: s.a, r: s.r, target: inp.target || null });
      emit({ k: "skill", who: f.id, skill: s.id, piece: s.piece, from: t + s.w, to: t + s.w + s.a - 1, ready: f.cd[s.id] });
      return;
    }
    const m = moves[inp.attack];
    if (!m) { emit({ k: "reject", who: f.id, what, move: inp.attack, reason: "unknown-move" }); return; }
    startMove(f, t, { id: inp.attack, kind: "attack", w: m.w, a: m.a, r: m.r, tell: m.tell || null, target: inp.target || null });
    const red = m.tell === "red";
    emit(m.tell ? { k: "telegraph", who: f.id, move: inp.attack, color: m.tell, from: t + m.w, to: t + m.w + m.a - 1, parryable: !red, blockable: !red } : { k: "windup", who: f.id, move: inp.attack, from: t + m.w, to: t + m.w + m.a - 1 });
  }

  function advance(f, t) {
    const m = f.move; if (!m) return;
    const el = t - m.t0;
    const ph = el < m.w ? "windup" : el < m.w + m.a ? "active" : el < m.w + m.a + m.r ? "recovery" : "idle";
    if (ph !== f.state) setState(f, ph, t);
    if (ph === "idle") { f.move = null; return; }
    if (el === m.w && m.kind === "skill") {
      const s = skillDef(f, m.id);
      emit({ k: "effect", who: f.id, skill: m.id, effect: s ? Object.assign({}, s.effect || {}) : null, from: t, to: t + m.a - 1, target: m.target });
      if (s) addXp(f, piece(f, s.piece), XP.skill);
    }
    if (el === m.w && m.kind === "attack" && m.target != null) resolveHit(f, F(m.target), t);
  }

  function postureBreak(f, t, by) {
    f.move = null; setState(f, "staggered", t); f.stagKind = "break"; f.stagUntil = t + cfg.staggerTicks; f.posture = cfg.postureMax;
    emit({ k: "posturebreak", who: f.id, by: by || null, until: f.stagUntil });
    emit({ k: "hitstop", ticks: 10, cause: "posturebreak", who: f.id }); emit({ k: "spark", kind: "break", who: f.id });
  }

  function nextTarget(f, from) {
    const kd = f.kd; const j = kd.jitter;
    const r1 = rnd(f), r2 = rnd(f), r3 = rnd(f);
    kd.target = from + kd.period + (Math.floor(r1 * (2 * j + 1)) - j);
    kd.tx = Math.floor(r2 * (2 * j + 1)) - j; kd.ty = Math.floor(r3 * (2 * j + 1)) - j; kd.beat++;
  }

  function knockdown(f, t, by) {
    f.move = null; f.posture = 0; f.stagKind = null; f.stagUntil = 0; setState(f, "knockdown", t);
    const c = recoveryCurve(f.comp, rulesOf(f).indexOf("second-wind") >= 0);
    f.kd = { t0: t, mode: c.mode, period: c.period, jitter: c.jitter, half: c.half, need: c.need, max: c.max, got: 0, miss: 0, target: 0, tx: 0, ty: 0, beat: 0, comp: f.comp };
    nextTarget(f, t);
    emit({ k: "knockdown", who: f.id, by: by || null, mode: c.mode, composure: f.comp, period: c.period, jitter: c.jitter, half: c.half, need: c.need, max: c.max, target: f.kd.target });
    emit({ k: "hitstop", ticks: 12, cause: "knockdown", who: f.id }); emit({ k: "camera", zoom: 1.15, ticks: 20, cause: "knockdown", who: f.id });
  }

  function recoverPress(f, t) {
    const kd = f.kd; const off = t - kd.target;
    if (off >= -kd.half && off <= kd.half) {
      kd.got++;
      emit({ k: kd.mode === "bone-scramble" ? "bone" : "heartbeat", who: f.id, got: kd.got, need: kd.need, off, tx: kd.tx, ty: kd.ty });
      if (kd.got >= kd.need) comeback(f, t); else nextTarget(f, kd.target);
    } else { kd.miss++; emit({ k: "recover-miss", who: f.id, off, misses: kd.miss }); }
  }

  function comeback(f, t) {
    const kd = f.kd; const snap = kd.mode === "composure-snap"; const clean = kd.miss === 0;
    emit({ k: "comeback", who: f.id, mode: kd.mode, ticks: t - kd.t0, misses: kd.miss, clean, got: kd.got, need: kd.need });
    emit({ k: "camera", zoom: snap ? 1.3 : 1.1, ticks: snap ? 30 : 18, cause: snap ? "snap" : "rise", who: f.id });
    emit({ k: "hitstop", ticks: snap ? 8 : 4, cause: snap ? "snap" : "rise", who: f.id });
    f.fund.composure.total++; if (snap && clean) f.fund.composure.clean++;
    xpBody(f, snap ? XP.snap : XP.scramble, "composure", snap && clean);
    addComp(f, snap && clean ? COMP.snap : COMP.rise);
    f.kd = null; f.posture = 0; f.inv = t + cfg.comebackIframes; setState(f, "idle", t);
  }

  function pushCombo(f, mid, t) {
    if (f.combo.buf.length && t - f.combo.last > cfg.comboGap) f.combo.buf = [];
    f.combo.buf.push(mid); f.combo.last = t; if (f.combo.buf.length > 8) f.combo.buf.shift();
    for (const cid of Object.keys(combos)) {
      const seq = combos[cid]; const b = f.combo.buf;
      if (b.length >= seq.length && seq.every((m, i) => b[b.length - seq.length + i] === m)) {
        f.combos[cid] = (f.combos[cid] || 0) + 1; f.combo.buf = [];
        emit({ k: "combo", who: f.id, combo: cid, count: f.combos[cid] }); xpWeapon(f, XP.combo); fund(f, "strike", true, weaponOf(f)); return;
      }
    }
  }

  function resolveHit(att, def, t) {
    const m = att.move;
    if (!m || m.kind !== "attack" || att.state !== "active") return { applied: false, reason: "not-active" };
    if (m.hit.indexOf(def.id) >= 0) return { applied: false, reason: "already-hit" };
    if (def === att) return { applied: false, reason: "self" };
    m.hit.push(def.id);
    const md = moves[m.id]; const tell = md.tell || null; const red = tell === "red";
    const R = rulesOf(def);
    if (def.state === "knockdown") { emit({ k: "ignored", who: def.id, by: att.id, move: m.id, reason: "down" }); return { applied: false, reason: "down" }; }
    if (def.inv > t) { emit({ k: "ignored", who: def.id, by: att.id, move: m.id, reason: "invulnerable" }); return { applied: false, reason: "invulnerable" }; }
    const dm = def.move;
    if (dm && dm.kind === "dodge" && def.state === "active") {
      const clean = t - dm.t0 <= cfg.cleanDodge;
      emit({ k: "dodged", who: def.id, by: att.id, move: m.id, color: tell, clean });
      fund(def, "footwork", clean, null); xpBody(def, clean ? XP.cleanDodge : XP.dodge, "footwork", clean); if (clean) addComp(def, COMP.cleanDodge);
      return { applied: true, result: "dodged", clean };
    }
    let punish = false;
    if (dm && dm.kind === "parry" && def.state === "active") {
      if (red) { emit({ k: "parry-rejected", who: def.id, by: att.id, move: m.id, color: "red" }); punish = true; }
      else {
        const clean = t - dm.t0 < cfg.perfectParry;
        att.posture = Math.min(cfg.postureMax, att.posture + Math.floor((md.posture || 0) * (clean ? 150 : 100) / 100)); att.lastPost = t;
        def.move = null; setState(def, "idle", t);
        emit({ k: "parried", who: def.id, by: att.id, move: m.id, color: tell, clean });
        emit({ k: "hitstop", ticks: clean ? 8 : 5, cause: "parry", who: def.id }); emit({ k: "spark", kind: "parry", who: def.id });
        const wp = weaponOf(def); fund(def, "parry", clean, wp); xpWeapon(def, clean ? XP.cleanParry : XP.parry); if (clean) addComp(def, COMP.cleanParry);
        if (att.posture >= cfg.postureMax || (clean && R.indexOf("riposte") >= 0)) postureBreak(att, t, def.id);
        return { applied: true, result: "parried", clean };
      }
    }
    if (def.guard && def.state === "idle" && !punish) {
      if (!red || R.indexOf("red-guard") >= 0) {
        const chip = red ? 2 * cfg.guardChipPct : cfg.guardChipPct;
        const dmg = Math.floor((md.damage || 0) * chip / 100);
        def.hp = Math.max(0, def.hp - dmg); def.posture = Math.min(cfg.postureMax, def.posture + Math.floor((md.posture || 0) * cfg.guardPosturePct / 100)); def.lastPost = t;
        emit({ k: "guarded", who: def.id, by: att.id, move: m.id, color: tell, dmg });
        emit({ k: "hitstop", ticks: 3, cause: "guard", who: def.id }); emit({ k: "spark", kind: "guard", who: def.id });
        xpBody(def, XP.guard, null, false);
        if (def.posture >= cfg.postureMax) postureBreak(def, t, att.id);
        return { applied: true, result: "guarded", dmg };
      }
      emit({ k: "unblockable", who: def.id, by: att.id, move: m.id, color: "red" });
    }
    const wasBreak = def.state === "staggered" && def.stagKind === "break";
    const clean = def.state === "windup" || def.state === "recovery" || wasBreak;
    const wp = weaponOf(att);
    const dmg = Math.floor((md.damage || 0) * TIER_DAMAGE_PCT[wp ? wp.tier : 0] / 100);
    def.hp = Math.max(0, def.hp - dmg);
    def.posture = Math.min(cfg.postureMax, def.posture + Math.floor((md.posture || 0) * (punish ? 150 : 100) / 100)); def.lastPost = t;
    addComp(def, COMP.hitTaken);
    emit({ k: "hit", who: def.id, by: att.id, move: m.id, color: tell, dmg, clean, punish });
    emit({ k: "hitstop", ticks: 4 + Math.floor(dmg / 10), cause: "hit", who: def.id }); emit({ k: "spark", kind: "hit", who: def.id });
    fund(att, "strike", clean, wp); xpWeapon(att, clean ? XP.cleanStrike : XP.strike); if (clean) addComp(att, COMP.cleanStrike);
    pushCombo(att, m.id, t);
    if (def.hp === 0) emit({ k: "hp0", who: def.id });
    const ep = poiseOf(def) * (R.indexOf("iron-poise") >= 0 && def.state === "windup" ? 2 : 1);
    if (wasBreak || (md.blast && (md.impact || 0) > ep)) knockdown(def, t, att.id);
    else if (def.posture >= cfg.postureMax) postureBreak(def, t, att.id);
    else if ((md.impact || 0) > ep) { def.move = null; setState(def, "staggered", t); def.stagKind = "flinch"; def.stagUntil = t + cfg.flinchTicks; emit({ k: "flinch", who: def.id, until: def.stagUntil }); }
    return { applied: true, result: "hit", dmg, clean };
  }

  function timers(f, t) {
    if (f.state === "staggered" && t + 1 >= f.stagUntil) { if (f.stagKind === "break") f.posture = 0; f.stagKind = null; f.stagUntil = 0; setState(f, "idle", t); emit({ k: "recovered", who: f.id }); }
    if (f.state === "knockdown") {
      const kd = f.kd;
      if (t > kd.target + kd.half) nextTarget(f, kd.target);
      if (t - kd.t0 >= kd.max) { emit({ k: "getup", who: f.id, ticks: t - kd.t0, got: kd.got, need: kd.need }); f.kd = null; f.inv = t + cfg.comebackIframes; setState(f, "idle", t); }
    }
    if (f.posture > 0 && f.state !== "staggered" && t - f.lastPost >= cfg.postureRegenDelay) f.posture = Math.max(0, f.posture - cfg.postureRegen);
    if ((t + 1) % cfg.xpTimeTicks === 0) for (const p of equipped(f)) addXp(f, p, 1);
  }

  const api = {
    fighter(o = {}) {
      if (typeof o.id !== "string" || !o.id) terr("fighter needs a string id");
      if (S.f.some((f) => f.id === o.id)) terr("duplicate fighter " + o.id);
      const comp = o.composure === undefined ? cfg.composure : o.composure;
      if (!isInt(comp) || comp < 0 || comp > 1000) terr("composure must be an integer 0..1000");
      const hp = o.hp === undefined ? cfg.hp : o.hp; const poise = o.poise === undefined ? cfg.poise : o.poise;
      if (!isInt(hp) || hp < 1 || !isInt(poise) || poise < 0) terr("hp >= 1 and poise >= 0 must be integers");
      const idx = S.f.length;
      const f = { id: o.id, hp, hpMax: hp, poise, comp, posture: 0, lastPost: 0, state: "idle", st0: S.tick, move: null, stagKind: null, stagUntil: 0, guard: false, inv: 0, kd: null,
        rng: Math.imul((seed ^ (idx + 1)) >>> 0, 0x9e3779b1) >>> 0, pieces: [], load: {}, nextUid: 0, cd: {}, combo: { buf: [], last: 0 }, combos: {},
        fund: { parry: { clean: 0, total: 0 }, strike: { clean: 0, total: 0 }, footwork: { clean: 0, total: 0 }, composure: { clean: 0, total: 0 } }, inp: null };
      S.f.push(f);
      for (const g of o.gear || []) api.equip(o.id, api.give(o.id, g));
      return o.id;
    },
    give(id, gearId) { const f = F(id); if (!gear[gearId]) terr("unknown gear " + gearId); const uid = gearId + "#" + (++f.nextUid); f.pieces.push({ uid, gear: gearId, xp: 0, tier: 0, clean: { parry: 0, strike: 0, footwork: 0, composure: 0 } }); return uid; },
    equip(id, uid) {
      const f = F(id); const p = piece(f, uid); if (!p) terr("unknown piece " + uid);
      if (f.state !== "idle") { emit({ k: "reject", who: id, what: "equip", piece: uid, reason: "busy" }); return false; }
      const slot = gear[p.gear].slot; f.load[slot] = uid; emit({ k: "equip", who: id, slot, piece: uid }); return true;
    },
    unequip(id, slot) { const f = F(id); if (f.state !== "idle" || !f.load[slot]) return false; delete f.load[slot]; emit({ k: "unequip", who: id, slot }); return true; },
    upgrade(id, uid, amount) { const f = F(id); const p = piece(f, uid); if (!p) terr("unknown piece " + uid); const n = amount === undefined ? 100 : amount; if (!isInt(n) || n < 1) terr("upgrade amount must be an integer >= 1"); emit({ k: "upgrade", who: id, piece: uid, xp: n }); addXp(f, p, n); return p.tier; },
    control(id, input) { const f = F(id); if (input != null && typeof input !== "object") terr("control input must be an object"); f.inp = input ? JSON.parse(JSON.stringify(input)) : null; },
    hit(attId, defId) { const t = S.tick - 1; if (t < 0) return { applied: false, reason: "not-active" }; return resolveHit(F(attId), F(defId), t); },
    step() { const t = S.tick; for (const f of S.f) applyInput(f, t); for (const f of S.f) advance(f, t); for (const f of S.f) timers(f, t); S.tick = t + 1; return api; },
    events() { const e = EV; EV = []; return e; },
    physics,
    rules(id) { return rulesOf(F(id)); },
    poise(id) { return poiseOf(F(id)); },
    skills(id) { const f = F(id); const out = []; for (const p of equipped(f)) { const s = gear[p.gear].skill; if (s) out.push({ skill: s.id, piece: p.uid, needs: s.needs || null, ready: f.cd[s.id] || 0, cooldown: Math.floor(s.cooldown * TIER_COOLDOWN_PCT[p.tier] / 100) }); } return out; },
    mastery(id) {
      const f = F(id);
      return { fundamentals: JSON.parse(JSON.stringify(f.fund)), combos: Object.assign({}, f.combos), composure: f.comp,
        pieces: f.pieces.map((p) => ({ uid: p.uid, gear: p.gear, slot: gear[p.gear].slot, equipped: f.load[gear[p.gear].slot] === p.uid, xp: p.xp, tier: TIERS[p.tier], next: p.tier < 3 ? thr[p.tier + 1] : null, clean: Object.assign({}, p.clean), rules: pieceRules(p), visual: visualOf(p) })) };
    },
    read(id) { const f = F(id); return JSON.parse(JSON.stringify({ id: f.id, state: f.state, move: f.move, hp: f.hp, posture: f.posture, composure: f.comp, guard: f.guard, kd: f.kd, load: f.load, stagKind: f.stagKind })); },
    snapshot() { return JSON.parse(JSON.stringify(S)); },
    restore(snap) { if (!snap || snap.v !== 1 || !Array.isArray(snap.f)) terr("not a combat-mastery snapshot"); if (snap.cfg !== cfgHash) terr("config-mismatch"); S = JSON.parse(JSON.stringify(snap)); EV = []; return api; },
    hash() { return hashString(JSON.stringify(S)); },
    get tick() { return S.tick; },
    get config() { return JSON.parse(JSON.stringify(cfg)); },
    get configHash() { return cfgHash; }
  };
  return api;
}
export default { createCombat, recoveryCurve, hashString, fnv1a, VERSION, NAME, STEP, TIERS, FUNDAMENTALS, STATES, RULES, PHYS_BASE, PHYS_BOUNDS, DEFAULTS };
