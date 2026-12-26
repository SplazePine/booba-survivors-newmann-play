// PLACEHOLDER game for prove() and verify. Not Jungle Invaders, and not Level Maker's format: `level-maker/1` cannot describe crates,
// so this sim adds two crates of its own. Six monkeys march behind two crates on a 320 x 180 view; the Level Maker bot shoots seeds.
// A seed that touches a crate or a monkey goes through impact.hit(); a monkey needs two hits, the first one staggers it. Every random
// draw comes from the given rng; with no `impact` in the context the sim still runs (plain hit points, no heft).
import { createLevel } from "./level-format.js";
import { referenceParts } from "./reference-parts.js";

export const impactParts = referenceParts;
export const impactLevel = Object.freeze({
  format: "level-maker/1",
  name: "jungle-crates",
  description: "placeholder: six monkeys behind two crates (not Jungle Invaders)",
  seed: 7, length: "short", scenery: "jungle", lighting: { preset: "sunset", fireflies: 8 },
  hud: ["score", "lives"], barriers: null,
  waves: [{ formation: { text: "MMMMMM", legend: { M: "monkey" } }, move: "march", speed: 1, fire: 1, note: "the two crates live only in the placeholder sim" }],
});

/** A plain thing: centre x / y, size, and the bounds() Hit-check and the impact brick read. */
export function makeThing(x, y, w, h) {
  return { x, y, w, h, removed: false, bounds() { return { x: this.x - this.w / 2, y: this.y - this.h / 2, w: this.w, h: this.h }; } };
}
const overlap = (a, b) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

export function impactSim(level, ctx) {
  const rng = ctx && typeof ctx.rng === "function" ? ctx.rng : null;
  if (!rng) throw new TypeError("impactSim needs { rng }");
  let imp = ctx && ctx.impact ? ctx.impact : null;
  const W = 320, H = 180;
  const R = { playerY: 160, playerW: 30, playerH: 26, playerSpeed: 170, playerMin: 20, playerMax: 300, shotSpeed: 430, cooldown: 0.22, march: 30, drop: 8, edge: 10, monkeyHp: 2, bombSpeed: 90, invuln: 1.2 };
  const grid = createLevel(level.waves[0].formation.text, level.waves[0].formation.legend);
  const s = { t: 0, px: 160, fireT: 0, invulnT: 0, bombT: 1.5, dir: 1, lives: 3, kills: 0, score: 0, over: false, won: false, cause: null, hits: [], shots: [], bombs: [], monkeys: [], crates: [], nid: 1 };
  grid.each((name, x, y) => { if (name === "monkey") { const m = makeThing(60 + x * 36, 36 + y * 28, 24, 22); m.id = s.nid++; m.hp = R.monkeyHp; s.monkeys.push(m); } });
  for (const cx of [110, 210]) { const c = makeThing(cx, 112, 20, 20); c.hp = 2; s.crates.push(c); }
  if (imp) {
    try {
      for (const m of s.monkeys) imp.add(m, { mass: "monkey" });
      for (const c of s.crates) imp.add(c, { mass: "crate", breakable: "crate" });
    } catch (e) { imp = null; }
  }
  const stunned = (m) => !!(imp && imp.state(m) && (imp.state(m).stun > 0 || imp.state(m).speed > 5));
  function lose(cause) { s.lives = Math.max(0, s.lives - 1); s.invulnT = R.invuln; s.bombs = []; if (s.lives <= 0) { s.over = true; s.cause = cause; } }
  function shotAt(sh, target, isCrate, d) {
    if (imp) imp.hit(sh, target, { dt: d, t: 1 });
    sh.removed = true;
    if (isCrate) {
      const broken = imp ? !!(imp.state(target) && imp.state(target).broken) : (target.hp -= 1) <= 0;
      if (broken) { target.removed = true; s.crates = s.crates.filter((c) => c !== target); }
      return;
    }
    target.hp -= 1;
    s.hits.push({ t: Math.round(s.t * 60), id: target.id, kind: "monkey", by: "shot" });
    if (target.hp <= 0) { target.removed = true; s.kills += 1; s.score += 20; s.monkeys = s.monkeys.filter((m) => m !== target); if (imp) imp.remove(target); }
  }
  function step(dt, ctl) {
    if (s.over || s.won) return;
    const d = dt > 0 ? dt : 1 / 60;
    s.t += d;
    const held = !!(imp && imp.frozen);
    if (!held) {
      const c = ctl || {};
      s.px = Math.max(R.playerMin, Math.min(R.playerMax, s.px + Math.max(-1, Math.min(1, +c.move || 0)) * R.playerSpeed * d));
      if (s.invulnT > 0) s.invulnT = Math.max(0, s.invulnT - d);
      s.fireT = Math.max(0, s.fireT - d);
      if (c.fire && s.fireT <= 0 && s.shots.length < 1) {
        const sh = makeThing(s.px, R.playerY - 16, 6, 12);
        if (imp) { try { imp.add(sh, { mass: "seed", vx: 0, vy: -R.shotSpeed, dynamic: false }); } catch (e) { imp = null; } }
        s.shots.push(sh); s.fireT = R.cooldown;
      }
      for (const sh of s.shots.slice()) {
        sh.y -= R.shotSpeed * d;
        const crate = s.crates.find((c) => overlap(sh, c));
        const mon = crate ? null : s.monkeys.find((m) => overlap(sh, m));
        if (crate) shotAt(sh, crate, true, d); else if (mon) shotAt(sh, mon, false, d);
        else if (sh.y < -10) sh.removed = true;
        if (sh.removed) { s.shots = s.shots.filter((o) => o !== sh); if (imp) imp.remove(sh); }
      }
      // march (a stunned or flying monkey holds still)
      let edge = false;
      for (const m of s.monkeys) { if (stunned(m)) continue; const nx = m.x + R.march * s.dir * d; if (nx - m.w / 2 < R.edge || nx + m.w / 2 > W - R.edge) edge = true; }
      if (edge) { s.dir *= -1; for (const m of s.monkeys) m.y += R.drop; }
      else for (const m of s.monkeys) if (!stunned(m)) m.x += R.march * s.dir * d;
      for (const m of s.monkeys) if (m.y + m.h / 2 >= R.playerY - R.playerH / 2) { s.over = true; s.lives = 0; s.cause = "invaded by monkey"; }
      // bombs: one random monkey now and then
      s.bombT -= d;
      if (s.bombT <= 0) {
        if (s.bombs.length < 2 && s.monkeys.length) { const m = s.monkeys[Math.floor(rng() * s.monkeys.length) % s.monkeys.length]; s.bombs.push(makeThing(m.x, m.y + 16, 10, 10)); }
        s.bombT = 1 + rng() * 0.9;
      }
      const me = { x: s.px, y: R.playerY, w: R.playerW, h: R.playerH };
      for (const b of s.bombs.slice()) {
        b.y += R.bombSpeed * d;
        if (s.invulnT <= 0 && overlap(b, me)) { lose("bomb"); break; }
        if (b.y > H + 10) s.bombs = s.bombs.filter((o) => o !== b);
      }
      if (!s.monkeys.length) s.won = true;
    }
    if (imp) imp.update(d);
  }
  function state() {
    return {
      view: { width: W, height: H },
      rules: { shotSpeed: R.shotSpeed, playerSpeed: R.playerSpeed, playerMin: R.playerMin, playerMax: R.playerMax },
      player: { x: s.px, y: R.playerY, w: R.playerW, h: R.playerH },
      enemies: s.monkeys.map((m) => ({ id: m.id, kind: "monkey", x: m.x, y: m.y, w: m.w, h: m.h, vx: stunned(m) ? 0 : R.march * s.dir, vy: 0, hp: m.hp, diving: false })),
      bombs: s.bombs.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, vx: 0, vy: R.bombSpeed })),
      shots: s.shots.map((sh) => ({ x: sh.x, y: sh.y })),
      canFire: s.fireT <= 0 && s.shots.length < 1,
      lives: s.lives, livesMax: 3, wave: 1, waves: 1, kills: s.kills, score: s.score,
      time: s.t, over: s.over, won: s.won, cause: s.cause, hits: s.hits.slice(),
      crates: s.crates.length, impact: !!imp,
    };
  }
  return { step, state };
}
export default { impactSim, impactLevel, impactParts, makeThing };
