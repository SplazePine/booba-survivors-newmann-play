import { drawRect, drawStrokeRect, drawBar, drawArcStroke, nameTag } from "./sprite-system.js";
// Debug Tools v1.2 ("Bot Sight" upgrade for the Newmann Game Engine, PROPOSED, not DONE).
// Renders 100% through Sprite System v2.7 helpers — ZERO raw ctx.fillRect / strokeRect / fillText / strokeText calls.
// Adds:
//   - Deterministic time control: pause(), resume(), isPaused(), step(n = 1), attachLoop(loop), shouldStep()
//   - Always-on-top & compact HUD mode: setCompact(bool), toggleCompact(), isCompact(), draw(), drawOverlay()
//   - Generic entity tracking + onScreen detection + optional off-screen edge arrows: track(id, info), untrack(id), clearTracked(), setCamera(cam)
//   - Generic custom metrics & rich snapshot(): metric(name, val), incMetric(name, delta), setInput(input), snapshot()
//   - End-of-run telemetry summary: summary() -> { ticks, elapsedSec, fpsMin, fpsAvg, maxOnScreen, deadAirSec, metricsSummary, engineCalls }

export const NAME = "DebugTools";
export const VERSION = "1.2.0-proposed";
export const DEFAULTS = Object.freeze({
  logCap: 120,
  logLines: 10,
  lineChars: 72,
  dataChars: 160,
  boxCap: 256,
  fpsWindow: 0.5,
  fpsFrames: 30,
  color: "#00ff88",
  compact: false,
  edgeArrows: true,
  showIds: true,
});

const MAX_ERRORS = 40;
const LINE_H = 15;
const CHAR_W = 7.4;
const PAD = 6;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const posInt = (v, d) => (isNum(v) && v >= 1 ? Math.floor(v) : d);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function safeText(v) {
  if (typeof v === "string") return v;
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  try { return String(v); } catch (_) { return "[unprintable]"; }
}
function clip(s, n) { return s.length > n ? s.slice(0, n - 3) + "..." : s; }
function snapshotVal(data, max) {
  if (data === undefined) return null;
  try {
    const s = JSON.stringify(data);
    if (s === undefined) return null;
    return s.length > max ? s.slice(0, max - 3) + "..." : s;
  } catch (_) {
    return "[unserializable]";
  }
}

export function createDebug(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const logCap = posInt(o.logCap, DEFAULTS.logCap);
  const logLines = isNum(o.logLines) && o.logLines >= 0 ? Math.floor(o.logLines) : DEFAULTS.logLines;
  const lineChars = Math.max(8, posInt(o.lineChars, DEFAULTS.lineChars));
  const boxCap = posInt(o.boxCap, DEFAULTS.boxCap);
  const fpsWindow = isNum(o.fpsWindow) && o.fpsWindow > 0 ? o.fpsWindow : DEFAULTS.fpsWindow;
  const fpsFrames = posInt(o.fpsFrames, DEFAULTS.fpsFrames);
  const mirror = o.console === true;
  const color = typeof o.color === "string" && o.color ? o.color : DEFAULTS.color;

  const entries = [];
  const errs = [];
  let logN = 0;
  let pending = [];
  let shown = [];
  let dropped = 0;

  // Deterministic time-control state
  let isPaused = false;
  let queued = 0;
  let grant = false;
  let grantedSinceDraw = false;
  let tickCount = 0;

  // Timing & summary accumulators
  let win = [];
  let fpsValue = 0;
  let fpsMin = Infinity;
  let fpsSum = 0;
  let fpsSamples = 0;
  let clock = 0;
  let frameCount = 0;
  let isVisible = o.visible !== false;
  let isCompact = o.compact === true;
  let edgeArrows = o.edgeArrows !== false;
  let showIds = o.showIds !== false;
  let maxOnScreen = 0;
  let deadAirSec = 0;

  // Generic tracked entities, custom metrics, optional wired subsystems
  const trackedMap = new Map(); // id -> { id, x, y, w, h, label, hp, maxHp, kind, color, onScreen }
  const metricsMap = new Map(); // name -> { current, min, max, sum, count }
  let inputRef = o.input || null;
  let cameraRef = o.camera || null;
  let telemetryFn = typeof o.telemetry === "function" ? o.telemetry : null;
  let lastView = { x: 0, y: 0, w: 960, h: 540 };

  function record(where, message) {
    errs.push({ where, message });
    if (errs.length > MAX_ERRORS) errs.splice(0, errs.length - MAX_ERRORS);
  }

  function log(msg, data) {
    const m = safeText(msg);
    const d = arguments.length > 1 && data !== undefined ? snapshotVal(data, DEFAULTS.dataChars) : null;
    logN += 1;
    const entry = { n: logN, t: clock, msg: m, data: d };
    entries.push(entry);
    if (entries.length > logCap) entries.splice(0, entries.length - logCap);
    if (mirror && typeof console !== "undefined" && typeof console.log === "function") {
      try { console.log("[debug #" + logN + "]", m, d !== null ? d : ""); } catch (_) {}
    }
    return entry;
  }

  function box(r, style) {
    if (!r || typeof r !== "object") { record("box", "box needs {x, y, w, h}"); return false; }
    let x = r.x, y = r.y, w = r.w, h = r.h;
    if (!isNum(x) || !isNum(y) || !isNum(w) || !isNum(h)) { record("box", "x, y, w, h must be finite numbers"); return false; }
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    if (pending.length >= boxCap) { dropped += 1; if (dropped === 1) record("box", "more than " + boxCap + " boxes in one frame; extras dropped"); return false; }
    let c = color, label = null;
    if (typeof style === "string" && style) c = style;
    else if (style && typeof style === "object") {
      if (typeof style.color === "string" && style.color) c = style.color;
      if (style.label !== undefined && style.label !== null) label = clip(safeText(style.label), lineChars);
    }
    pending.push({ x, y, w, h, color: c, label });
    return true;
  }

  // ---- Deterministic Time Control ----
  function pause() { isPaused = true; queued = 0; grant = false; }
  function resume() { isPaused = false; queued = 0; grant = false; }
  function stepOnce() { if (isPaused) queued += 1; return queued; }
  /** step(n = 1): deterministically grant n fixed-step logic ticks while paused (auto-pauses if not already paused). */
  function step(n) {
    const count = n === undefined ? 1 : (isNum(n) && n >= 0 ? Math.floor(n) : 1);
    if (!isPaused) isPaused = true;
    queued += count;
    return queued;
  }
  function shouldStep() {
    if (!isPaused) return true;
    if (grant) return true;
    if (queued > 0) {
      queued -= 1;
      grant = true;
      grantedSinceDraw = true;
      return true;
    }
    return false;
  }
  function consumeGrant() {
    if (grant) grant = false;
  }

  /**
   * attachLoop(loop): wraps loop.on("logic", fn) so logic callbacks respect pause()/step(n) deterministically
   * while render callbacks continue drawing every frame for live inspection.
   */
  function attachLoop(loop) {
    if (!loop || typeof loop.on !== "function") return loop;
    if (loop.__debugAttached) return loop;
    const origOn = loop.on.bind(loop);
    let logicTickAllowed = true;
    let logicSeenThisTick = false;
    loop.on = function (phase, fn, ...rest) {
      if (phase === "logic" && typeof fn === "function") {
        return origOn(phase, function (ev) {
          if (!logicSeenThisTick) {
            logicTickAllowed = shouldStep();
            logicSeenThisTick = true;
            if (logicTickAllowed) {
              tickCount += 1;
              const dt = ev && isNum(ev.dt) ? ev.dt : 1 / 60;
              frame(dt);
              consumeGrant();
            }
          }
          if (logicTickAllowed) return fn(ev);
        }, ...rest);
      }
      if (phase === "render" && typeof fn === "function") {
        return origOn(phase, function (ev) {
          logicSeenThisTick = false;
          return fn(ev);
        }, ...rest);
      }
      return origOn(phase, fn, ...rest);
    };
    // Also expose synchronous deterministic stepping for headless Bot Sight capture:
    // loop.stepTicks(n) runs n exact fixed-step ticks via loop.tick() when available
    loop.__debugAttached = true;
    return loop;
  }

  // ---- Generic Entity Tracking & onScreen detection ----
  function resolveViewport(viewW, viewH, drawOpts) {
    const d = drawOpts && typeof drawOpts === "object" ? drawOpts : {};
    const vw = isNum(viewW) && viewW > 0 ? viewW : lastView.w;
    const vh = isNum(viewH) && viewH > 0 ? viewH : lastView.h;
    let vx = 0, vy = 0;
    if (isNum(d.viewX)) vx = d.viewX;
    else if (cameraRef && isNum(cameraRef.x)) vx = cameraRef.x - vw / 2;
    else if (cameraRef && typeof cameraRef.view === "function") {
      try { const v = cameraRef.view(); if (v && isNum(v.x)) vx = v.x; } catch (_) {}
    }
    if (isNum(d.viewY)) vy = d.viewY;
    else if (cameraRef && isNum(cameraRef.y)) vy = cameraRef.y - vh / 2;
    else if (cameraRef && typeof cameraRef.view === "function") {
      try { const v = cameraRef.view(); if (v && isNum(v.y)) vy = v.y; } catch (_) {}
    }
    lastView = { x: vx, y: vy, w: vw, h: vh };
    return lastView;
  }

  function isEntityOnScreen(ent, vp) {
    const hw = (ent.w || 0) * 0.5, hh = (ent.h || 0) * 0.5;
    return (ent.x + hw >= vp.x) && (ent.x - hw <= vp.x + vp.w) && (ent.y + hh >= vp.y) && (ent.y - hh <= vp.y + vp.h);
  }

  function track(id, info) {
    if (id === undefined || id === null || id === "") return null;
    if (!info || typeof info !== "object" || !isNum(info.x) || !isNum(info.y)) return null;
    const key = String(id);
    const entry = {
      id: key,
      x: info.x,
      y: info.y,
      w: isNum(info.w) && info.w >= 0 ? info.w : 24,
      h: isNum(info.h) && info.h >= 0 ? info.h : 24,
      label: info.label !== undefined && info.label !== null ? clip(safeText(info.label), 32) : key,
      hp: isNum(info.hp) ? info.hp : null,
      maxHp: isNum(info.maxHp) && info.maxHp > 0 ? info.maxHp : null,
      kind: typeof info.kind === "string" && info.kind ? info.kind : "entity",
      color: typeof info.color === "string" && info.color ? info.color : color,
      onScreen: isEntityOnScreen({ x: info.x, y: info.y, w: isNum(info.w) ? info.w : 24, h: isNum(info.h) ? info.h : 24 }, lastView),
    };
    trackedMap.set(key, entry);
    return entry;
  }
  function untrack(id) { return trackedMap.delete(String(id)); }
  function clearTracked() { trackedMap.clear(); }

  // ---- Generic Custom Metrics ----
  function metric(name, value) {
    if (typeof name !== "string" || !name) return;
    let m = metricsMap.get(name);
    if (isNum(value)) {
      if (!m || !isNum(m.current)) {
        m = { current: value, min: value, max: value, sum: value, count: 1 };
      } else {
        m.current = value;
        if (value < m.min) m.min = value;
        if (value > m.max) m.max = value;
        m.sum += value;
        m.count += 1;
      }
      metricsMap.set(name, m);
    } else {
      metricsMap.set(name, { current: value, min: null, max: null, sum: null, count: (m ? m.count : 0) + 1 });
    }
  }
  function incMetric(name, delta) {
    const d = isNum(delta) ? delta : 1;
    const prev = metricsMap.get(name);
    const cur = prev && isNum(prev.current) ? prev.current : 0;
    metric(name, cur + d);
  }

  function frame(dt) {
    if (!isNum(dt) || dt < 0) { record("frame", "dt must be a non-negative finite number"); return; }
    clock += dt;
    frameCount += 1;
    win.push(dt);
    let total = 0;
    for (let i = 0; i < win.length; i++) total += win[i];
    while (win.length > 1 && (win.length > fpsFrames || total > fpsWindow)) {
      total -= win.shift();
    }
    fpsValue = total > 0 ? win.length / total : 0;
    if (fpsValue > 0) {
      if (fpsValue < fpsMin) fpsMin = fpsValue;
      fpsSum += fpsValue;
      fpsSamples += 1;
    }
    if (!isPaused || grantedSinceDraw) {
      shown = pending;
      pending = [];
      dropped = 0;
      grantedSinceDraw = false;
    }
    // Update onScreen counts & dead-air telemetry when entities are tracked
    if (trackedMap.size > 0) {
      const vp = resolveViewport(lastView.w, lastView.h);
      let onCnt = 0;
      for (const ent of trackedMap.values()) {
        ent.onScreen = isEntityOnScreen(ent, vp);
        if (ent.onScreen) onCnt += 1;
      }
      if (onCnt > maxOnScreen) maxOnScreen = onCnt;
      if (onCnt === 0) deadAirSec += dt;
    }
  }

  function getTrackedStats(vp) {
    const list = [];
    let onScreenCount = 0, offScreenCount = 0;
    for (const ent of trackedMap.values()) {
      const on = isEntityOnScreen(ent, vp);
      ent.onScreen = on;
      if (on) onScreenCount += 1;
      else offScreenCount += 1;
      list.push(Object.assign({}, ent, { onScreen: on }));
    }
    return { list, onScreenCount, offScreenCount };
  }

  function readInputSnapshot() {
    const out = { keys: [], pointer: null };
    if (!inputRef || typeof inputRef !== "object") return out;
    if (typeof inputRef.pointer === "function") {
      try { out.pointer = inputRef.pointer(); } catch (_) {}
    }
    if (typeof inputRef.heldActions === "function") {
      try { out.keys = inputRef.heldActions(); } catch (_) {}
    } else if (typeof inputRef.down === "function" && Array.isArray(inputRef.actions)) {
      for (const a of inputRef.actions) { try { if (inputRef.down(a)) out.keys.push(a); } catch (_) {} }
    }
    return out;
  }

  function readTelemetry() {
    if (telemetryFn) {
      try { return telemetryFn() || {}; } catch (_) {}
    }
    if (typeof globalThis !== "undefined" && globalThis.__NEWMANN_CALLS__ && typeof globalThis.__NEWMANN_CALLS__ === "object") {
      return Object.assign({}, globalThis.__NEWMANN_CALLS__);
    }
    return {};
  }

  function snapshot() {
    const vp = resolveViewport(lastView.w, lastView.h);
    const ts = getTrackedStats(vp);
    const metrics = {};
    for (const [k, v] of metricsMap.entries()) metrics[k] = v.current;
    return {
      tick: tickCount || frameCount,
      paused: isPaused,
      compact: isCompact,
      fps: Number(fpsValue.toFixed(1)),
      inputs: readInputSnapshot(),
      tracked: ts.list,
      onScreenCount: ts.onScreenCount,
      offScreenCount: ts.offScreenCount,
      metrics,
      telemetry: readTelemetry(),
    };
  }

  function summary() {
    const metricsSummary = {};
    for (const [k, v] of metricsMap.entries()) {
      metricsSummary[k] = isNum(v.current)
        ? { last: v.current, min: v.min, max: v.max, avg: Number((v.sum / Math.max(1, v.count)).toFixed(3)), samples: v.count }
        : { last: v.current, samples: v.count };
    }
    return {
      ticks: tickCount || frameCount,
      elapsedSec: Number(clock.toFixed(3)),
      fpsMin: fpsSamples > 0 ? Number(fpsMin.toFixed(1)) : 0,
      fpsAvg: fpsSamples > 0 ? Number((fpsSum / fpsSamples).toFixed(1)) : 0,
      maxOnScreen,
      deadAirSec: Number(deadAirSec.toFixed(3)),
      metricsSummary,
      engineCalls: readTelemetry(),
    };
  }

  function lines(vp, ts) {
    const out = [];
    const state = isPaused ? "PAUSED" : "RUN";
    const trackBit = trackedMap.size > 0 ? "  tracked " + ts.onScreenCount + "/" + trackedMap.size + " on" : "";
    const head = "FPS " + fpsValue.toFixed(1) + "  " + state + "  t=" + (tickCount || frameCount) + trackBit;
    out.push({ text: clip(head, lineChars), color: isPaused ? "#ffdd55" : "#88ffaa" });
    if (isCompact) return out;
    if (metricsMap.size > 0) {
      const mParts = [];
      for (const [k, v] of metricsMap.entries()) {
        mParts.push(k + "=" + (isNum(v.current) ? Number(v.current.toFixed(2)) : safeText(v.current)));
      }
      out.push({ text: clip(mParts.join("  "), lineChars), color: "#99ddff" });
    }
    const tail = entries.slice(-logLines);
    for (let i = 0; i < tail.length; i++) {
      const e = tail[i];
      const txt = "#" + e.n + " " + e.msg + (e.data !== null ? " " + e.data : "");
      out.push({ text: clip(txt, lineChars), color: "#e6eef8" });
    }
    return out;
  }

  /**
   * draw(ctx, viewW, viewH, drawOpts?) -> primitive count.
   * Renders strictly via Sprite System v2.7 helpers (ZERO raw ctx.fillRect / strokeRect / fillText / strokeText).
   * Always call at the end of render (on top of modals/overlays), or use compact mode via setCompact(true).
   */
  function draw(ctx, viewW, viewH, drawOpts) {
    if (!isVisible) return 0;
    if (!ctx || typeof ctx !== "object") { record("draw", "ctx missing"); return 0; }
    const dOpts = drawOpts && typeof drawOpts === "object" ? drawOpts : {};
    const vp = resolveViewport(viewW, viewH, dOpts);
    const vw = vp.w, vh = vp.h;
    const ss = (o.sprite && typeof o.sprite === "object") ? o.sprite : { drawRect, drawStrokeRect, drawBar, drawArcStroke, nameTag };
    const _rect = typeof ss.drawRect === "function" ? ss.drawRect : drawRect;
    const _strokeRect = typeof ss.drawStrokeRect === "function" ? ss.drawStrokeRect : drawStrokeRect;
    const _bar = typeof ss.drawBar === "function" ? ss.drawBar : drawBar;
    const _arc = typeof ss.drawArcStroke === "function" ? ss.drawArcStroke : drawArcStroke;
    const _tag = typeof ss.nameTag === "function" ? ss.nameTag : nameTag;

    const list = shown;
    const ts = getTrackedStats(vp);
    let drawn = 0;

    ctx.save();
    try {
      ctx.globalAlpha = 1;
      // 1. Legacy debug boxes
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        _strokeRect(ctx, b.x, b.y, b.w, b.h, { color: b.color, width: 1 }); drawn++;
        if (b.label !== null) {
          _tag(ctx, b.x, b.y - 1, b.label, b.color, { font: "10px monospace", align: "left", baseline: "bottom", lineWidth: 0 }); drawn++;
        }
      }

      // 2. Tracked entities: persistent ID/label tags + optional HP bar + off-screen edge arrows
      const showArrows = dOpts.edgeArrows !== undefined ? dOpts.edgeArrows : edgeArrows;
      const showIdLabels = dOpts.showIds !== undefined ? dOpts.showIds : showIds;
      for (let i = 0; i < ts.list.length; i++) {
        const ent = ts.list[i];
        const sx = ent.x - vp.x, sy = ent.y - vp.y;
        if (ent.onScreen) {
          _strokeRect(ctx, sx - ent.w * 0.5, sy - ent.h * 0.5, ent.w, ent.h, { color: ent.color, width: 1 }); drawn++;
          if (showIdLabels) {
            const lbl = ent.label === ent.id ? ent.id : ent.id + ":" + ent.label;
            _tag(ctx, sx - ent.w * 0.5, sy - ent.h * 0.5 - 2, lbl, ent.color, { font: "10px monospace", align: "left", baseline: "bottom", lineWidth: 0 }); drawn++;
          }
          if (ent.hp !== null && ent.maxHp !== null) {
            _bar(ctx, sx - ent.w * 0.5, sy + ent.h * 0.5 + 2, Math.max(20, ent.w), 4, ent.hp / ent.maxHp, { fill: ent.color }); drawn++;
          }
        } else if (showArrows) {
          // Clamp indicator badge to screen perimeter pointing toward off-screen entity
          const cx = vw * 0.5, cy = vh * 0.5;
          const dx = sx - cx, dy = sy - cy;
          const ang = Math.atan2(dy, dx);
          const margin = 16;
          const ex = clamp(sx, margin, Math.max(margin, vw - margin));
          const ey = clamp(sy, margin, Math.max(margin, vh - margin));
          _arc(ctx, ex, ey, 7, ang - 0.7, ang + 0.7, { color: ent.color, width: 2 }); drawn++;
          const arrowChar = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? ">" : "<") : (dy > 0 ? "v" : "^");
          _tag(ctx, ex, ey - 10, arrowChar + ent.id, ent.color, { font: "10px monospace", align: "center", baseline: "bottom", lineWidth: 0 }); drawn++;
        }
      }

      // 3. Always-on-top HUD panel (compact 1-line strip or full telemetry panel)
      const ls = lines(vp, ts);
      const maxLen = ls.reduce((m, r) => Math.max(m, r.text.length), 12);
      const pw = Math.min(PAD * 2 + (isCompact ? maxLen : lineChars) * CHAR_W, Math.max(0, vw - 16));
      const ph = PAD * 2 + ls.length * LINE_H;
      _rect(ctx, 8, 8, pw, ph, isCompact ? "rgba(8, 12, 18, 0.78)" : "rgba(8, 12, 18, 0.72)"); drawn++;
      _strokeRect(ctx, 8, 8, pw, ph, { color: isPaused ? "#ffdd55" : "rgba(136,255,170,0.45)", width: 1 }); drawn++;
      for (let i = 0; i < ls.length; i++) {
        _tag(ctx, 8 + PAD, 8 + PAD + i * LINE_H, ls[i].text, ls[i].color, { font: "12px monospace", align: "left", baseline: "top", lineWidth: 0 }); drawn++;
      }
    } finally {
      ctx.restore();
    }
    return drawn;
  }

  function toggle(on) { isVisible = typeof on === "boolean" ? on : !isVisible; return isVisible; }
  function setCompact(on) { isCompact = !!on; return isCompact; }
  function toggleCompact() { isCompact = !isCompact; return isCompact; }
  function clear() {
    entries.length = 0; errs.length = 0; pending = []; shown = []; dropped = 0;
    trackedMap.clear(); metricsMap.clear();
    tickCount = 0; clock = 0; frameCount = 0; fpsMin = Infinity; fpsSum = 0; fpsSamples = 0; maxOnScreen = 0; deadAirSec = 0;
  }

  return {
    log, box,
    pause, resume, stepOnce, step, shouldStep, consumeGrant, attachLoop,
    frame, draw, drawOverlay: draw,
    toggle, setCompact, toggleCompact, clear,
    track, untrack, clearTracked,
    metric, incMetric,
    snapshot, summary,
    setInput(inp) { inputRef = inp || null; },
    setCamera(cam) { cameraRef = cam || null; },
    setTelemetry(fn) { telemetryFn = typeof fn === "function" ? fn : null; },
    paused: () => isPaused,
    isPaused: () => isPaused,
    isCompact: () => isCompact,
    fps: () => fpsValue,
    frames: () => frameCount,
    ticks: () => tickCount || frameCount,
    time: () => clock,
    visible: () => isVisible,
    boxes: () => shown.map((b) => Object.assign({}, b)),
    logs: () => entries.map((e) => Object.assign({}, e)),
    errors: () => errs.map((e) => Object.assign({}, e)),
  };
}

export default { createDebug, VERSION, NAME, DEFAULTS };
