// UI System v3 (0.3.0-proposed): HCI craft layer on top of the sealed UI System v2.
// The v2 module ./ui-system.js is carried byte-for-byte (createUI, createHud unchanged); this file re-exports it and adds
// createUI3: tabular figures, baseline alignment, progressive disclosure, z-layered figure-ground with salience, delta pulses,
// a modal FSM with focus memory and combat-interrupt exit, interruptible fixed-step springs, optimistic idempotent actions and
// touch buttons with Fitts sizing, edge hysteresis, per-pointer capture and pointer cancellation. Fixed step 1/60 s.
// No clock, no randomness, no DOM: pure data in, pure render list out; draw(ctx) is optional Canvas 2D.
export { NAME, VERSION, MENU_LAYOUT, MENU_FOOT, MENU_MARGIN, MENU_COLOR, HUD_GAP, DEFAULT_COLOR, BUTTON_COLOR, parseMenu, parseHud, parse, createUI, create, HUD_DEFAULTS, HUD_ANCHORS, createHud } from "./ui-system.js";

export const V3_NAME = "UI System v3";
export const V3_VERSION = "0.3.0-proposed";
export const STEP = 1 / 60;
export const TIERS = Object.freeze(["Scrap", "Honed", "Mastered", "Legendary"]);
export const LAYERS = Object.freeze({ vignette: 100, hud: 200, pulse: 210, salient: 300, modal: 400, highlight: 410, touch: 500 });
export const SALIENCE = Object.freeze({ passive: 0, pulse: 1, tell: 3, heart: 4 });
export const UI3_DEFAULTS = Object.freeze({
  width: 1280, height: 720, size: 20, digitEm: 0.62, capEm: 0.7, ascentEm: 0.8, margin: 16, row: 30, slot: 56, slotGap: 8,
  pulseTicks: 30, guardTicks: 12, retainTicks: 36000, minTarget: 44, slop: 8, hysteresis: 16,
  panelK: 220, panelC: 26, selK: 300, selC: 34, revealK: 180, revealC: 24, eps: 1e-4, dimPassive: 0.5, maxSteps: 8,
  plate: "#101018", plateAlpha: 0.85, text: "#f2ead8", vignetteEdge: 0.12
});
export const UI3_STATES = Object.freeze({
  hud: { modal: false, gates: false, interruptible: false },
  loadout: { modal: true, gates: true, interruptible: true },
  anvil: { modal: true, gates: true, interruptible: true },
  dialogue: { modal: true, gates: true, interruptible: true },
  pause: { modal: true, gates: true, interruptible: false },
  victory: { modal: true, gates: true, interruptible: false }
});
export const UI3_TRANSITIONS = Object.freeze({
  hud: ["loadout", "anvil", "dialogue", "pause", "victory"], loadout: ["hud", "anvil", "pause"], anvil: ["hud", "loadout", "pause"],
  dialogue: ["hud"], pause: ["hud", "loadout", "anvil"], victory: ["hud"]
});
export const NAV_ACTIONS = Object.freeze(["up", "down", "left", "right", "confirm", "cancel"]);
export const COMBAT_ACTIONS = Object.freeze(["attack", "parry", "dodge", "jump", "move", "skill"]);
const U3_ADV = { ":": 0.34, ".": 0.3, "%": 0.9, " ": 0.32, "-": 0.5, "+": 0.62, "/": 0.5, "x": 0.6 };

function u3fail(m) { throw new Error("UI System v3: " + m); }
function u3isDigit(ch) { return ch >= "0" && ch <= "9"; }
function u3cl(v, a, b) { return v < a ? a : (v > b ? b : v); }

/** FNV-1a 32-bit over a string's UTF-16 code units, as 8 hex chars. */
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return ("0000000" + h.toString(16)).slice(-8);
}
/** Stable JSON (sorted keys) for hashing. */
export function stableJSON(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return "[" + v.map(stableJSON).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + stableJSON(v[k])).join(",") + "}";
}

/** Tabular figures: every digit has one whole-pixel advance; other glyphs have fixed advances.
 * o: { x, size, align: "right" | "left", cells } -> { glyphs: [{ ch, x, w }], width, left, right, digitPx } */
export function tabularLayout(text, o) {
  o = o || {};
  const s = String(text), size = o.size || UI3_DEFAULTS.size;
  const digitPx = Math.round((o.digitEm || UI3_DEFAULTS.digitEm) * size);
  const adv = (ch) => u3isDigit(ch) ? digitPx : Math.round((U3_ADV[ch] !== undefined ? U3_ADV[ch] : (o.digitEm || UI3_DEFAULTS.digitEm)) * size);
  let w = 0; for (const ch of s) w += adv(ch);
  const box = o.cells ? Math.max(w, o.cells * digitPx) : w;
  const align = o.align || "right", x = o.x || 0;
  const right = align === "right" ? x : x + box;
  let cx = right - w;
  const glyphs = [];
  for (const ch of s) { const a = adv(ch); glyphs.push({ ch: ch, x: cx, w: a }); cx += a; }
  return { glyphs: glyphs, width: box, left: right - box, right: right, digitPx: digitPx };
}

/** Baseline + optical alignment: text sits on the baseline; icons and badges centre on the cap-height midline plus an optical offset.
 * items: [{ id, kind: "text" | "icon" | "badge", size?, h?, optical? }] -> [{ id, kind, baseline, top, h, center }] */
export function baselineAlign(items, o) {
  o = o || {};
  const base = o.baseline || 0, size = o.size || UI3_DEFAULTS.size, mid = base - (UI3_DEFAULTS.capEm * size) / 2;
  return items.map((it) => {
    const sz = it.size || size;
    if (it.kind === "text") { const h = Math.round(UI3_DEFAULTS.ascentEm * sz); return { id: it.id, kind: it.kind, baseline: base, top: base - h, h: h, center: mid }; }
    const h = it.h || sz, opt = it.optical !== undefined ? it.optical : (it.kind === "badge" ? -1 : 0);
    const center = mid + opt;
    return { id: it.id, kind: it.kind, baseline: base, top: center - h / 2, h: h, center: center };
  });
}

/** One fixed-step spring tick (semi-implicit Euler). Mutates and returns sp {x, v, t}. */
export function springStep(sp, k, c, eps) {
  const a = -k * (sp.x - sp.t) - c * sp.v;
  sp.v = sp.v + a * STEP;
  sp.x = sp.x + sp.v * STEP;
  const e = eps === undefined ? UI3_DEFAULTS.eps : eps;
  if (Math.abs(sp.x - sp.t) < e && Math.abs(sp.v) < e) { sp.x = sp.t; sp.v = 0; }
  return sp;
}

/** WCAG relative-luminance contrast ratio between two #rrggbb colours. */
export function contrastRatio(a, b) {
  const L = (hex) => { const n = parseInt(hex.slice(1), 16), ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }); return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]; };
  const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** Composite #rrggbb fg at alpha over bg -> #rrggbb. */
export function over(fg, alpha, bg) {
  const p = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const f = p(fg), g = p(bg), o = f.map((c, i) => Math.round(c * alpha + g[i] * (1 - alpha)));
  return "#" + o.map((c) => ("0" + c.toString(16)).slice(-2)).join("");
}

function u3fmt(kind, v) {
  if (kind === "pct") return Math.round(v) + "%";
  if (kind === "clock") { const t = Math.max(0, Math.floor(v)), m = Math.floor(t / 60), s = t % 60; return m + ":" + (s < 10 ? "0" : "") + s; }
  return String(Math.round(v));
}

/** createUI3(options) -> the v3 craft layer. Plain-data state; snapshot()/restore() round-trip it byte-identically. */
export function createUI3(options) {
  const o = Object.assign({}, UI3_DEFAULTS, options || {});
  const states = Object.assign({}, UI3_STATES, o.states || {});
  const trans = Object.assign({}, UI3_TRANSITIONS, o.transitions || {});
  const statCfg = o.stats || {};
  const slotIds = (o.slots || []).slice();
  const listeners = {};
  const undos = {};
  let s = fresh();

  function fresh() {
    const st = {
      tick: 0, acc: 0, state: "hud", stack: [], focus: {}, items: {}, stats: {}, slots: {}, pulses: [], vignettes: [], attention: [],
      panels: {}, sel: { x: 0, v: 0, t: 0 }, seen: {}, groups: {}, ledger: [], nextId: 1, pointers: {}, buttons: {}, events: [], applied: 0
    };
    for (const k of Object.keys(states)) if (states[k].modal) st.panels[k] = { x: 0, v: 0, t: 0 };
    for (const id of Object.keys(statCfg)) {
      const c = statCfg[id], base = c.base !== undefined ? c.base : 0;
      st.stats[id] = { value: base, shown: !c.revealOnChange };
    }
    for (const id of slotIds) st.slots[id] = { found: false, name: null, tier: -1, reveal: { x: 0, v: 0, t: 0 } };
    return st;
  }
  function emit(name, e) {
    const ev = Object.assign({ type: name, tick: s.tick }, e);
    s.events.push(ev);
    if (s.events.length > 256) s.events.shift();
    const ls = listeners[name]; if (ls) for (const f of ls.slice()) f(ev);
    return ev;
  }
  function pulse(id, kind, label) {
    for (let i = s.pulses.length - 1; i >= 0; i--) if (s.pulses[i].id === id && s.pulses[i].kind === kind) s.pulses.splice(i, 1);
    const p = { id: id, kind: kind, label: label, left: o.pulseTicks, total: o.pulseTicks };
    s.pulses.push(p); emit("pulse", { id: id, kind: kind, label: label });
  }
  function topAttention() { let best = null; for (const a of s.attention) if (!best || SALIENCE[a.kind] > SALIENCE[best.kind]) best = a; return best; }
  function cur() { return states[s.state]; }
  function focusPos(st) { return (s.focus[st] || 0); }
  function setFocusTarget() { s.sel.t = focusPos(s.state); }
  function cancelPointers(reason, onlyModal) {
    for (const pid of Object.keys(s.pointers)) {
      const p = s.pointers[pid];
      if (p.btn && p.state === "pressed") {
        const b = s.buttons[p.btn];
        if (!onlyModal || (b && b.state !== "*" && states[b.state] && states[b.state].modal)) { p.state = "cancelled"; emit("cancel", { button: p.btn, pointerId: +pid, reason: reason }); }
      }
    }
  }
  function enter(to, reason) {
    const from = s.state;
    s.state = to;
    for (const k of Object.keys(s.panels)) s.panels[k].t = k === to ? 1 : 0;
    setFocusTarget();
    emit("state", { from: from, to: to, reason: reason });
  }

  const api = {
    STEP: STEP,
    on(name, fn) { (listeners[name] = listeners[name] || []).push(fn); return () => { const l = listeners[name]; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }; },
    drain() { const e = s.events; s.events = []; return e; },
    // ---- state machine
    state() { return s.state; },
    can(to) { return to === s.state || (states[to] !== undefined && (trans[s.state] || []).indexOf(to) >= 0); },
    go(to, reason) {
      if (to === s.state) return { ok: true, same: true };
      if (!api.can(to)) { emit("refused", { from: s.state, to: to }); return { ok: false, reason: "illegal" }; }
      const from = s.state;
      if (states[to].modal) { if (states[from].modal) s.stack.push(from); } else s.stack.length = 0;
      enter(to, reason || "go");
      return { ok: true, from: from };
    },
    back() {
      if (!cur().modal) return { ok: false, reason: "no-modal" };
      while (s.stack.length) { const p = s.stack.pop(); if (api.can(p)) { enter(p, "back"); return { ok: true, to: p }; } }
      s.stack.length = 0; enter("hud", "back"); return { ok: true, to: "hud" };
    },
    interrupt(reason) {
      if (!cur().modal) return { ok: true, same: true };
      if (!cur().interruptible) return { ok: false, reason: "not-interruptible" };
      cancelPointers("interrupt", true);
      s.stack.length = 0; enter("hud", reason || "interrupt"); emit("interrupt", { reason: reason || "hit" });
      return { ok: true };
    },
    gatesCombat() { return !!cur().gates; },
    allowCombatInput() { return !cur().gates; },
    items(state, n) { s.items[state] = n; if (focusPos(state) > n - 1) s.focus[state] = Math.max(0, n - 1); if (state === s.state) setFocusTarget(); },
    focus(i) {
      if (i === undefined) return focusPos(s.state);
      const n = s.items[s.state] || 1; s.focus[s.state] = u3cl(i | 0, 0, n - 1); setFocusTarget(); return s.focus[s.state];
    },
    input(action) {
      const nav = NAV_ACTIONS.indexOf(action) >= 0, combat = COMBAT_ACTIONS.indexOf(action) >= 0;
      if (!nav && !combat) return { handled: false, reason: "unknown" };
      if (combat) return cur().gates ? { handled: false, reason: "gated" } : { handled: true, route: "combat" };
      if (!cur().modal) return { handled: false, reason: "no-menu" };
      if (action === "cancel") { api.back(); return { handled: true, route: "back" }; }
      if (action === "confirm") { emit("confirm", { state: s.state, index: focusPos(s.state) }); return { handled: true, route: "confirm" }; }
      const d = action === "up" || action === "left" ? -1 : 1; api.focus(focusPos(s.state) + d); return { handled: true, route: "focus" };
    },
    // ---- progressive disclosure, stats, pulses
    discover(slot) {
      const sl = s.slots[slot]; if (!sl) u3fail("unknown slot " + slot);
      if (sl.found) return false; sl.found = true; sl.reveal.t = 1; emit("discover", { slot: slot }); return true;
    },
    equip(slot, gear) {
      const sl = s.slots[slot]; if (!sl) u3fail("unknown slot " + slot);
      const name = gear ? String(gear.name) : null;
      let tier = gear && gear.tier !== undefined ? TIERS.indexOf(gear.tier) : (gear ? 0 : -1);
      if (gear && tier < 0) u3fail("unknown tier " + gear.tier);
      api.discover(slot);
      const changed = [];
      if (name !== sl.name) { pulse(slot, "gear", (sl.name || "\u2014") + " \u2192 " + (name || "\u2014")); changed.push("gear"); }
      if (name !== null && tier !== sl.tier && sl.tier >= 0 && name === sl.name) { pulse(slot, tier > sl.tier ? "tier-up" : "tier", TIERS[sl.tier] + " \u2192 " + TIERS[tier]); changed.push("tier"); }
      sl.name = name; sl.tier = name === null ? -1 : tier;
      return changed;
    },
    setStat(id, value) {
      const st = s.stats[id], c = statCfg[id]; if (!st || !c) u3fail("unknown stat " + id);
      const v = +value; if (!(v === v)) u3fail("stat " + id + " is not a number");
      if (v === st.value) return false;
      const fmt = c.format || "int";
      const label = (c.label || id) + " " + u3fmt(fmt, st.value) + " \u2192 " + u3fmt(fmt, v);
      st.value = v; st.shown = true;
      if (!c.quiet) pulse(id, "stat", label);
      return true;
    },
    stat(id) { return s.stats[id] ? s.stats[id].value : undefined; },
    vignette(v) { s.vignettes = s.vignettes.filter((x) => x.id !== v.id); s.vignettes.push({ id: v.id, color: v.color || "#c0202a", strength: u3cl(v.strength || 0.6, 0, 1), left: v.ticks || 30, total: v.ticks || 30 }); },
    attend(kind, ticks, text) {
      if (SALIENCE[kind] === undefined || kind === "passive") u3fail("unknown attention kind " + kind);
      s.attention = s.attention.filter((a) => a.kind !== kind); s.attention.push({ kind: kind, left: ticks, text: text || null });
    },
    attention() { const a = topAttention(); return a ? a.kind : null; },
    // ---- optimistic, idempotent actions
    act(key, opt) {
      opt = opt || {}; key = String(key);
      if (s.seen[key] !== undefined) { emit("duplicate", { key: key, reason: "duplicate" }); return { ok: false, reason: "duplicate" }; }
      const g = opt.group;
      if (g !== undefined && s.groups[g] !== undefined && s.tick - s.groups[g] < o.guardTicks) { emit("duplicate", { key: key, group: g, reason: "guard" }); return { ok: false, reason: "guard" }; }
      s.seen[key] = s.tick; if (g !== undefined) s.groups[g] = s.tick;
      const id = s.nextId++;
      s.ledger.push({ id: id, key: key, group: g === undefined ? null : g, tick: s.tick, status: "optimistic" });
      if (s.ledger.length > 256) s.ledger.shift();
      if (opt.undo) undos[id] = opt.undo;
      s.applied++;
      const result = opt.apply ? opt.apply(opt.payload) : undefined;
      emit("action", { id: id, key: key, group: g === undefined ? null : g });
      return { ok: true, id: id, result: result };
    },
    resolve(id, ok) {
      const e = s.ledger.find((x) => x.id === id); if (!e || e.status !== "optimistic") return false;
      e.status = ok ? "confirmed" : "rolled-back";
      if (!ok) { const u = undos[id]; if (u) u(); emit("rollback", { id: id, undo: !!u }); }
      delete undos[id]; return true;
    },
    ledger() { return s.ledger.map((x) => Object.assign({}, x)); },
    // ---- touch
    button(id, b) {
      const w = Math.max(b.w, o.minTarget), h = Math.max(b.h, o.minTarget), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const ent = { x: cx - w / 2 - o.slop, y: cy - h / 2 - o.slop, w: w + 2 * o.slop, h: h + 2 * o.slop };
      const ext = { x: ent.x - o.hysteresis, y: ent.y - o.hysteresis, w: ent.w + 2 * o.hysteresis, h: ent.h + 2 * o.hysteresis };
      s.buttons[id] = { rect: { x: b.x, y: b.y, w: b.w, h: b.h }, enter: ent, exit: ext, kind: b.kind === "hold" ? "hold" : "tap", state: b.state || "hud", combat: !!b.combat, order: Object.keys(s.buttons).length };
      return s.buttons[id];
    },
    pointer(type, pointerId, x, y) {
      const pid = String(pointerId), inR = (r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
      const p = s.pointers[pid];
      if (type === "down") {
        if (p) return null;
        let hit = null;
        for (const id of Object.keys(s.buttons)) {
          const b = s.buttons[id];
          if (b.state !== "*" && b.state !== s.state) continue;
          if (b.combat && cur().gates) continue;
          if (inR(b.enter) && (!hit || b.order > s.buttons[hit].order)) hit = id;
        }
        s.pointers[pid] = { btn: hit, state: hit ? "pressed" : "free", down: s.tick };
        if (hit) emit("press", { button: hit, pointerId: +pid });
        return hit;
      }
      if (!p) return null;
      if (type === "move") {
        if (p.btn && p.state === "pressed" && !inR(s.buttons[p.btn].exit)) { p.state = "cancelled"; emit("cancel", { button: p.btn, pointerId: +pid, reason: "drag-off" }); }
        return p.state;
      }
      if (type === "up" || type === "cancel") {
        delete s.pointers[pid];
        if (!p.btn || p.state !== "pressed") return null;
        const b = s.buttons[p.btn];
        if (type === "cancel") { emit("cancel", { button: p.btn, pointerId: +pid, reason: "pointercancel" }); return null; }
        if (!inR(b.exit)) { emit("cancel", { button: p.btn, pointerId: +pid, reason: "drag-off" }); return null; }
        if (b.kind === "tap") { emit("tap", { button: p.btn, pointerId: +pid, key: p.btn + ":" + pid + ":" + p.down }); return "tap"; }
        emit("release", { button: p.btn, pointerId: +pid }); return "release";
      }
      return null;
    },
    held(id) { for (const k of Object.keys(s.pointers)) { const p = s.pointers[k]; if (p.btn === id && p.state === "pressed") return true; } return false; },
    // ---- time
    tick() {
      s.tick++;
      for (const k of Object.keys(s.panels)) springStep(s.panels[k], o.panelK, o.panelC, o.eps);
      springStep(s.sel, o.selK, o.selC, o.eps);
      for (const id of Object.keys(s.slots)) springStep(s.slots[id].reveal, o.revealK, o.revealC, o.eps);
      const top = topAttention(), hold = top && SALIENCE[top.kind] > SALIENCE.pulse;
      if (!hold) { for (const p of s.pulses) p.left--; s.pulses = s.pulses.filter((p) => p.left > 0); }
      for (const v of s.vignettes) v.left--; s.vignettes = s.vignettes.filter((v) => v.left > 0);
      for (const a of s.attention) a.left--; s.attention = s.attention.filter((a) => a.left > 0);
      for (const k of Object.keys(s.seen)) if (s.tick - s.seen[k] > o.retainTicks) delete s.seen[k];
    },
    update(dt) {
      s.acc += dt; let n = 0;
      while (s.acc >= STEP - 1e-9 && n < o.maxSteps) { s.acc -= STEP; api.tick(); n++; }
      if (s.acc >= STEP) s.acc = 0;
      return n;
    },
    now() { return s.tick; },
    // ---- output
    layout() {
      const L = [], top = topAttention(), dim = top && SALIENCE[top.kind] >= SALIENCE.tell ? o.dimPassive : 1;
      for (const v of s.vignettes) L.push({ id: "vignette:" + v.id, kind: "vignette", z: LAYERS.vignette, x: 0, y: 0, w: o.width, h: o.height, color: v.color, alpha: v.strength * (v.left / v.total), edge: o.vignetteEdge });
      let row = 0;
      for (const id of Object.keys(statCfg)) {
        const st = s.stats[id]; if (!st.shown) continue;
        const c = statCfg[id], y = o.margin + row * o.row, base = y + Math.round(o.row * 0.7);
        const num = tabularLayout(u3fmt(c.format || "int", st.value), { x: o.margin + 200, size: o.size, align: "right", cells: c.cells || 5 });
        L.push({ id: "plate:" + id, kind: "plate", z: LAYERS.hud, x: o.margin - 6, y: y, w: 212, h: o.row - 2, color: o.plate, alpha: o.plateAlpha * dim });
        L.push({ id: "label:" + id, kind: "text", z: LAYERS.hud, x: o.margin, y: base, text: c.label || id, color: o.text, alpha: dim });
        L.push({ id: "value:" + id, kind: "number", z: LAYERS.hud, x: num.left, y: base, w: num.width, glyphs: num.glyphs, color: o.text, alpha: dim });
        row++;
      }
      let col = 0;
      for (const id of slotIds) {
        const sl = s.slots[id]; if (!sl.found) continue;
        const r = sl.reveal.x, x = o.margin + col * (o.slot + o.slotGap), y = o.height - o.margin - o.slot;
        L.push({ id: "slot:" + id, kind: "slot", z: LAYERS.hud, x: x, y: y + (1 - r) * o.slot * 0.5, w: o.slot, h: o.slot, color: o.plate, alpha: u3cl(r, 0, 1) * o.plateAlpha * dim, name: sl.name });
        if (sl.tier >= 0) L.push({ id: "badge:" + id, kind: "badge", z: LAYERS.hud, x: x + o.slot - 18, y: y - 6, w: 22, h: 14, tier: TIERS[sl.tier], alpha: u3cl(r, 0, 1) * dim });
        col++;
      }
      for (const p of s.pulses) L.push({ id: "pulse:" + p.kind + ":" + p.id, kind: "pulse", z: LAYERS.pulse, text: p.label, intensity: p.left / p.total, x: o.margin + 230, y: o.margin, alpha: p.left / p.total });
      for (const a of s.attention) if (a.text) L.push({ id: "salient:" + a.kind, kind: "salient", z: LAYERS.salient + SALIENCE[a.kind], text: a.text, x: o.width / 2, y: o.height * 0.3, alpha: 1 });
      for (const k of Object.keys(s.panels)) {
        const pn = s.panels[k]; if (pn.x <= 0 && pn.t === 0) continue;
        const a = u3cl(pn.x, 0, 1), py = o.height * 0.15 + (1 - pn.x) * o.height * 0.25;
        L.push({ id: "panel:" + k, kind: "panel", z: LAYERS.modal, x: o.width * 0.25, y: py, w: o.width * 0.5, h: o.height * 0.7, color: o.plate, alpha: a * 0.95 });
        if (k === s.state) L.push({ id: "highlight:" + k, kind: "highlight", z: LAYERS.highlight, x: o.width * 0.25 + 12, y: py + 20 + s.sel.x * 48, w: o.width * 0.5 - 24, h: 44, alpha: a });
      }
      for (const id of Object.keys(s.buttons)) {
        const b = s.buttons[id]; if (b.state !== "*" && b.state !== s.state) continue;
        L.push({ id: "button:" + id, kind: "button", z: LAYERS.touch, x: b.rect.x, y: b.rect.y, w: b.rect.w, h: b.rect.h, pressed: api.held(id), alpha: b.combat && cur().gates ? 0.3 : 1 });
      }
      return L.map((it, i) => [it, i]).sort((a, b) => a[0].z - b[0].z || a[1] - b[1]).map((x) => x[0]);
    },
    draw(ctx) {
      const L = api.layout(); ctx.save();
      for (const it of L) {
        ctx.globalAlpha = u3cl(it.alpha === undefined ? 1 : it.alpha, 0, 1);
        if (it.kind === "vignette") { const e = Math.round(Math.min(it.w, it.h) * it.edge); ctx.fillStyle = it.color; ctx.fillRect(0, 0, it.w, e); ctx.fillRect(0, it.h - e, it.w, e); ctx.fillRect(0, e, e, it.h - 2 * e); ctx.fillRect(it.w - e, e, e, it.h - 2 * e); }
        else if (it.kind === "number") { ctx.fillStyle = it.color; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; for (const g of it.glyphs) ctx.fillText(g.ch, g.x, it.y); }
        else if (it.kind === "text" || it.kind === "pulse" || it.kind === "salient") { ctx.fillStyle = it.color || o.text; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.fillText(it.text, it.x, it.y); }
        else { ctx.fillStyle = it.color || (it.pressed ? "#f2ead8" : "#3a3a48"); ctx.fillRect(it.x, it.y, it.w, it.h); }
      }
      ctx.restore(); return L.length;
    },
    snapshot() { return JSON.parse(JSON.stringify(s)); },
    restore(snap) { s = JSON.parse(JSON.stringify(snap)); return api; },
    hash() { return fnv1a(stableJSON(s)); },
    raw() { return s; },
    options: o, states: states, transitions: trans
  };
  return api;
}

export default { createUI3: createUI3, tabularLayout: tabularLayout, baselineAlign: baselineAlign, springStep: springStep, contrastRatio: contrastRatio, over: over, fnv1a: fnv1a, stableJSON: stableJSON, STEP: STEP, TIERS: TIERS, LAYERS: LAYERS, SALIENCE: SALIENCE, UI3_DEFAULTS: UI3_DEFAULTS, UI3_STATES: UI3_STATES, UI3_TRANSITIONS: UI3_TRANSITIONS, NAV_ACTIONS: NAV_ACTIONS, COMBAT_ACTIONS: COMBAT_ACTIONS, V3_NAME: V3_NAME, V3_VERSION: V3_VERSION };
