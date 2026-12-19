/**
 * Scene Manager v1 (0.1.0-proposed): Splazetown's generic game-flow brick.
 *
 * Owns ONLY the flow the other bricks do not: named modes (title | play(level) | pause | over), switching between
 * them, a transition (timing + optional veil) between modes, and a seam that tells the host which level to unmount
 * and mount. It never loads a file, never draws a menu or HUD, never pauses a loop or Runtime, never talks to
 * the UI brick, and is NOT Scene System (the entity-component world brick, factory `createScene`).
 *
 *   const sm = createSceneManager({ transition: 0.35, onLevel({action, level, prev}) {...}, onPause(on) {...} });
 *   sm.play("room-1"); sm.pause(); sm.resume(); sm.gameOver(); sm.restart(); sm.title();
 *   // always-on path:  sm.step(dt);   after the world and the menus:  sm.draw(ctx, {width, height});  // veil only
 *
 * Deterministic: no Math.random, no clock, no network. `opts.fault` is for the test ruler (planted bugs) only.
 */
export const VERSION = "0.1.0-proposed";
export const NAME = "SceneManager";
export const MODES = ["title", "play", "pause", "over"];
export const DEFAULTS = { transition: 0.35, lock: 0.4, veilPeak: 1, veil: "10,6,16" };

function nonNeg(v, d) { return typeof v === "number" && v >= 0 && isFinite(v) ? v : d; }
function faults(f) {
  const out = Object.create(null);
  if (typeof f === "string") out[f] = true;
  else if (Array.isArray(f)) for (let i = 0; i < f.length; i++) out[f[i]] = true;
  return out;
}

export function createSceneManager(opts) {
  opts = opts || {};
  const F = faults(opts.fault);
  if (opts.start != null && opts.start !== "title") throw new TypeError("SceneManager: start must be \"title\"");
  const dflt = nonNeg(opts.transition, DEFAULTS.transition);
  const edges = opts.transitions && typeof opts.transitions === "object" ? opts.transitions : {};
  const lockDur = nonNeg(opts.lock, DEFAULTS.lock);
  const peak = Math.min(1, nonNeg(opts.veilPeak, DEFAULTS.veilPeak));

  let mode = F.PB_START_MODE ? "play" : "title";   // current mode (changes at the swap point of a transition)
  let level = null;                                  // current level name, or null (title)
  let live = false;                                  // a level is mounted and ready
  let tr = null;                                     // the one in-flight transition
  let pend = null;                                   // the one pending request, as an absolute target
  let lockT = 0, frozen = true, switching = false, stepping = false, depth = 0;
  const trace = [], errs = [];

  const sm = {};
  const note = (type, extra) => { const e = Object.assign({ type: type }, extra || {}); trace.push(e); if (trace.length > 512) trace.shift(); };
  const safe = (fn, arg, where) => {
    if (typeof fn !== "function") return undefined;
    try { return fn(arg); } catch (e) { errs.push({ where: where, message: String((e && e.message) || e) }); return undefined; }
  };

  function calcFrozen() {
    if (mode !== "play" || !live) return true;                         // title, pause, over, or no level mounted yet
    if (tr && tr.phase === "out" && !F.PB_TRANS_VS_PAUSE) return true; // leaving play: the sim stops when the player leaves
    if (pend && pend.mode !== "play") return true;                    // S1: pending pause/over/title — the new level must not run
    return false;
  }
  function syncFrozen() {
    const f = calcFrozen();
    if (f !== frozen) { frozen = f; note("pause", { on: f }); safe(opts.onPause, f, "onPause"); }
  }
  function isAsync(lv) {
    if (F.PB_MOUNTED_ASYNC) return false;
    return typeof opts.async === "function" ? !!opts.async(lv) : opts.async === true;
  }
  function durFor(from, to) {
    const k = from + ">" + to;
    return Object.prototype.hasOwnProperty.call(edges, k) && nonNeg(edges[k], -1) >= 0 ? +edges[k] : dflt;
  }
  function veilAlpha() {
    if (!tr || !(tr.dur > 0)) return 0;
    let a;
    if (tr.phase === "out") a = tr.t / tr.half;
    else if (tr.phase === "wait") a = 1;
    else a = 1 - (tr.t - tr.half) / tr.half;
    return Math.max(0, Math.min(1, a)) * peak;
  }

  function unmountNow(next) {
    if (level === null) return;
    const gone = level;
    live = false;
    note("unmount", { level: gone });
    safe(opts.onLevel, { action: "unmount", level: gone, prev: null, next: next }, "onLevel");
  }
  function mountNow(to, prevLevel) {
    const asy = isAsync(to.level);
    tr.phase = asy ? "wait" : "in";
    tr.waitLevel = asy ? to.level : null;
    live = false;
    note("mount", { level: to.level });
    safe(opts.onLevel, { action: "mount", level: to.level, prev: prevLevel }, "onLevel");
    if (!asy) live = true;
  }

  // S1: a pending pause / gameOver / title starts as soon as the new level is mounted, under the full veil,
  // so the play>play fade-in cannot run the new level. Instant edges (dur 0) stay instant.
  function startPendingAtMount() {
    if (!pend || pend.mode === "play") return;
    const p = pend; pend = null;
    const dur = durFor(mode, p.mode);
    note("transition", { to: p.mode, level: p.level, dur: dur });
    if (dur <= 0) { start(p); return; }
    tr = { from: { mode: mode, level: level }, to: p, dur: dur, half: dur / 2, t: dur / 2, phase: "out", waitLevel: null };
    doSwitch();
  }

  function doSwitch() {
    switching = true;
    const to = tr.to, prevMode = mode, prevLevel = level;
    if (to.remount || to.mode === "title") {
      if (to.mode === "title") {
        if (!(F.PB_OVER_VS_TITLE_LEVEL && prevMode === "over")) { unmountNow(null); level = null; live = false; }
        mode = "title";
        tr.phase = "in";
      } else if (F.PB_TRANS_VS_MOUNT_ORDER) {
        mode = to.mode; level = to.level;
        mountNow(to, prevLevel);
        if (prevLevel !== null) { note("unmount", { level: prevLevel }); safe(opts.onLevel, { action: "unmount", level: prevLevel, prev: null, next: to.level }, "onLevel"); }
      } else {
        unmountNow(to.level);
        mode = to.mode; level = to.level;
        mountNow(to, prevLevel);
      }
    } else {
      mode = to.mode;
      tr.phase = "in";
    }
    if (to.mode === "over") lockT = lockDur;
    note("mode", { mode: mode, level: level, prev: prevMode });
    safe(opts.onMode, { mode: mode, level: level, prev: prevMode }, "onMode");
    switching = false;
    if (live) startPendingAtMount();   // S1: not during an async wait — mounted() starts it once the level is ready
    syncFrozen();
  }
  function settle() { if (tr && tr.phase === "in" && tr.t >= tr.dur) finish(); }
  function finish() {
    tr = null;
    syncFrozen();
    if (pend) {
      const p = pend; pend = null;
      if (depth > 32) { errs.push({ where: "queue", message: "pending chain too deep; dropped" }); return; }
      depth++; try { start(p); } finally { depth--; }
    }
  }
  function start(to) {
    const dur = durFor(mode, to.mode);
    tr = { from: { mode: mode, level: level }, to: to, dur: dur, half: dur / 2, t: 0, phase: "out", waitLevel: null };
    note("transition", { to: to.mode, level: to.level, dur: dur });
    syncFrozen();
    if (F.PB_TRANS_VS_MOUNT_ORDER && to.remount && dur > 0) { doSwitch(); tr.t = tr.half; settle(); return; }
    if (dur <= 0) { doSwitch(); settle(); }
  }

  function request(kind, name) {
    if (kind === "play" && !(typeof name === "string" && name.length)) { errs.push({ where: kind, message: "play needs a level name" }); return false; }
    const proj = pend || (tr ? tr.to : { mode: mode, level: level });
    let cand;
    if (kind === "play") cand = { mode: "play", level: name, remount: true };
    else if (kind === "pause") { if (proj.mode !== "play") return false; cand = { mode: "pause", level: proj.level, remount: false }; }
    else if (kind === "resume") {
      if (proj.mode !== "pause" && !(F.PB_PLAY_FROM_TITLE && (proj.mode === "title" || proj.mode === "over"))) return false;
      cand = { mode: "play", level: proj.level, remount: !!(F.PB_RESUME_VS_LEVEL || F.PB_PLAY_FROM_TITLE) };
    }
    else if (kind === "gameOver") { if (proj.mode !== "play" && proj.mode !== "pause") return false; cand = { mode: "over", level: proj.level, remount: false }; }
    else if (kind === "restart") { if (proj.mode === "title" || proj.level == null) return false; cand = { mode: "play", level: proj.level, remount: !(F.PB_OVER_VS_RESTART && proj.mode === "over") }; }
    else { if (proj.mode === "title") return false; cand = { mode: "title", level: null, remount: false }; }
    if (kind === "title" && F.PB_TITLE_VS_OVER && proj.mode === "over") cand = { mode: "play", level: proj.level, remount: true };
    // a pending target that replaces another still has to mount its level if the one it replaced would have
    if (tr && cand.mode !== "title" && !cand.remount && ((pend && pend.remount) || cand.level !== tr.to.level)) cand.remount = true;

    if (!F.PB_LOCK_VS_OVER && proj.mode === "over" && (kind === "play" || kind === "restart" || kind === "title")) {
      if (tr || pend || lockT > 0) { note("locked", { kind: kind }); return false; }   // an accidental tap on the over screen
    }
    if (tr) {
      if (F.PB_PAUSE_VS_SWITCH && kind === "pause") return true;                      // planted: the pause is lost
      if (F.PB_DOUBLE_SWITCH && kind === "play") { note("mount", { level: name }); safe(opts.onLevel, { action: "mount", level: name, prev: level }, "onLevel"); return true; }
      const b = tr.to;
      if (cand.mode === b.mode && cand.level === b.level && (!cand.remount || b.remount)) { pend = null; note("cancel", { kind: kind }); syncFrozen(); return true; }
      if (F.PB_QUEUE_VS_LEVEL && pend) return true;                                    // planted: first write wins
      pend = cand; note("pending", { kind: kind, level: cand.level });
      syncFrozen();                                                                   // S1: freeze the moment a non-play request is queued
      return true;
    }
    start(cand);
    return true;
  }

  function advance(dt) {
    let rem = dt, guard = 0;
    const eat = (c) => { rem -= c; if (lockT > 0) lockT = Math.max(0, lockT - c); };
    while (rem > 0 && guard++ < 256) {
      if (!tr || tr.phase === "wait") { eat(rem); break; }
      if (F.PB_TRANS_VS_PAUSE && frozen) break;                                       // planted: veil stops while paused
      if (tr.phase === "out") {
        const c = Math.min(rem, tr.half - tr.t);
        tr.t += c; eat(c);
        if (tr.t >= tr.half) { tr.t = tr.half; doSwitch(); settle(); }
        continue;
      }
      const c = Math.min(rem, tr.dur - tr.t);
      tr.t += c; eat(c);
      if (tr.t >= tr.dur) finish();
    }
  }

  sm.play = (name) => request("play", name);
  sm.pause = () => {
    const ok = request("pause");
    if (ok && F.PB_LOOP_PAUSE && opts.loop) { opts.loop.pause(); if (opts.R) opts.R.pause(true); }
    return ok;
  };
  sm.resume = () => {
    const ok = request("resume");
    if (ok && F.PB_LOOP_PAUSE && opts.loop) { opts.loop.resume(); if (opts.R) opts.R.pause(false); }
    return ok;
  };
  sm.gameOver = () => request("gameOver");
  sm.restart = () => request("restart");
  sm.title = () => request("title");
  sm.mounted = (lv) => {
    if (!tr || tr.phase !== "wait") return false;
    if (lv != null && lv !== tr.waitLevel) return false;
    tr.phase = "in"; tr.waitLevel = null; live = true;
    note("mounted", { level: level });
    if (!switching) { startPendingAtMount(); syncFrozen(); settle(); }
    return true;
  };
  sm.step = (dt) => {
    if (!(dt > 0) || stepping || switching) return sm;   // never re-enter a swap from a host callback
    if (F.PB_TRANS_VS_PAUSE && frozen && !tr) return sm;
    stepping = true;
    try { advance(dt); } finally { stepping = false; }
    return sm;
  };
  sm.draw = (ctx, d) => {
    const a = veilAlpha();
    if (F.PB_VEIL_VS_MENU && ctx) {                                                    // planted: paints chrome and an idle veil
      ctx.fillStyle = "rgba(10,6,16,0.72)"; ctx.fillRect(0, 0, 640, 480);
      ctx.fillStyle = "#fff"; if (ctx.fillText) ctx.fillText("PAUSED", 320, 100);
      return sm;
    }
    if (!(a > 0) || !ctx) return sm;
    const w = (d && d.width) || opts.width || (ctx.canvas && ctx.canvas.width) || 0;
    const h = (d && d.height) || opts.height || (ctx.canvas && ctx.canvas.height) || 0;
    if (!(w > 0 && h > 0)) return sm;
    const keep = ctx.fillStyle;
    ctx.fillStyle = "rgba(" + DEFAULTS.veil + "," + a + ")";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = keep;
    return sm;
  };

  sm.mode = () => mode;
  sm.level = () => level;
  sm.live = () => live;
  sm.busy = () => !!tr;
  sm.locked = () => !F.PB_LOCK_VS_OVER && lockT > 0;
  sm.frozen = () => frozen;
  sm.veil = () => veilAlpha();
  sm.target = () => { const p = pend || (tr ? tr.to : { mode: mode, level: level }); return { mode: p.mode, level: p.level }; };
  sm.pending = () => (pend ? { mode: pend.mode, level: pend.level, remount: pend.remount } : null);
  sm.state = () => ({ mode: mode, level: level, live: live, busy: !!tr, frozen: frozen, locked: sm.locked(), veil: veilAlpha(), target: sm.target() });
  sm.log = () => trace.slice();
  sm.errors = () => errs.slice();
  sm.version = VERSION;
  return sm;
}

export default { createSceneManager: createSceneManager, VERSION: VERSION, NAME: NAME, MODES: MODES, DEFAULTS: DEFAULTS };
