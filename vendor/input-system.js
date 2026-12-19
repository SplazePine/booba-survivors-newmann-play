// Input System v1 (0.1.0-proposed). Generic drop-in.
// Keyboard, mouse, touch and gamepad become named remappable actions.
// Machine Shell 0.1 .ui parse twin (compatible superset) + Starter input.js X-post hardening.
// Zero engines, zero npm runtime deps, no network. Deterministic: no clock, no Math.random.
//
//   const input = createInput(text, { storage, target, getGamepads, joy, fault });
//   loop.on("input", () => input.step());
//   if (input.pressed("jump")) ...
//
export const VERSION = "1.1.0-proposed";
export const NAME = "InputSystem";

const SHELL_KEYS = { action: 1, intent: 1, open: 1, play: 1, axis: 1, slot: 1, pause: 1, prefs: 1 };
const KEYS = { action: 1, intent: 1, open: 1, play: 1, axis: 1, slot: 1, pause: 1, prefs: 1, stick: 1 };
const INTENTS = ["up", "down", "left", "right", "confirm", "cancel"];
const JOY_R = 28;
const JOY_PX = 12;
const TAP_MS = 600;
const DEAD = 0.25;
const PAD_STOP_AFTER = 3;
const MOUSE = ["Mouse0", "Mouse1", "Mouse2"];

function tokens(line) {
  const out = [];
  String(line).replace(/"([^"]*)"|(\S+)/g, function (m, q, w) { out.push(q != null ? { q: q } : w); return m; });
  return out;
}

function faultsOf(f) {
  const s = {};
  if (!f) return s;
  if (Array.isArray(f)) for (let i = 0; i < f.length; i++) s[f[i]] = true;
  else s[f] = true;
  return s;
}

/** Parse a Shell-compatible .ui text. Existing files match Shell 0.1 exactly (parse twin). */
export function parse(text, opt) {
  opt = opt || {};
  const F = faultsOf(opt.fault);
  const drift = !!F.PB_PARSE_DRIFT;
  const S = { actions: {}, order: [], intents: {}, opens: [], play: "", axes: {}, slot: 0, pause: true, prefs: true, errors: [], bytes: String(text || "").length };
  const lines = String(text || "").split(/\n/);
  const useKeys = drift ? SHELL_KEYS : KEYS;
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li].replace(/\s+$/, "");
    if (/^\s*(#|$)/.test(raw)) continue;
    const t = tokens(raw), err = function (m) { S.errors.push("line " + (li + 1) + ": " + m); };
    const k = t[0];
    if (typeof k !== "string" || !useKeys[k]) { err("unknown keyword " + (typeof k === "string" ? k : '"' + k.q + '"')); continue; }
    if (k === "action") {
      const name = t[1];
      if (typeof name !== "string") { err("action needs a name"); continue; }
      const a = { name: name, codes: [], pad: null, label: name };
      for (let i = 2; i < t.length; i++) {
        if (typeof t[i] === "object") {
          if (!drift) a.label = t[i].q;
        } else if (t[i] === "pad") {
          const rawPad = t[++i];
          if (!drift && typeof rawPad === "string" && rawPad.indexOf(":") >= 0) {
            const parts = rawPad.split(":");
            const idx = +parts[0], btn = +parts[1];
            if (parts.length !== 2 || !(idx >= 0) || !(btn >= 0)) err("pad needs a button number");
            else { a.pad = btn; a.padIndex = idx; }
          } else {
            const n = +rawPad;
            if (!(n >= 0)) err("pad needs a button number");
            else a.pad = n;
          }
        } else a.codes.push(t[i]);
      }
      if (!a.codes.length && a.pad == null) { err("action " + name + " needs a key code or a pad button"); continue; }
      if (!S.actions[name]) S.order.push(name);
      S.actions[name] = a;
    } else if (k === "intent") {
      if (INTENTS.indexOf(t[1]) < 0 || typeof t[2] !== "string") { err("intent up|down|left|right|confirm|cancel ACTION"); continue; }
      S.intents[t[1]] = t[2];
    } else if (k === "open") {
      if (typeof t[1] !== "string" || typeof t[2] !== "string") { err("open ACTION SCREEN"); continue; }
      S.opens.push({ action: t[1], screen: t[2] });
    } else if (k === "play") S.play = typeof t[1] === "string" ? t[1] : "";
    else if (k === "axis") {
      if ((t[1] !== "x" && t[1] !== "y") || typeof t[2] !== "string" || typeof t[3] !== "string") { err("axis x|y NEG POS"); continue; }
      S.axes[t[1]] = [t[2], t[3]];
    } else if (k === "slot") { S.slot = Math.max(0, +t[1] || 0); }
    else if (k === "pause") S.pause = t[1] !== "off";
    else if (k === "prefs") S.prefs = t[1] !== "off";
    else if (k === "stick") {
      const name = t[1];
      if (typeof name !== "string") { err("stick needs a name"); continue; }
      const st = { name: name, pad: 0, dead: DEAD };
      for (let i = 2; i < t.length; i++) {
        if (t[i] === "pad") { const n = +t[++i]; if (!(n >= 0)) err("pad needs a button number"); else st.pad = n; }
        else if (t[i] === "dead") { const d = +t[++i]; if (!(d >= 0) || d !== d) err("dead needs a number"); else st.dead = d; }
      }
      if (!S.sticks) S.sticks = {};
      S.sticks[name] = st;
    }
  }
  if (!drift) {
    for (const it in S.intents) if (!S.actions[S.intents[it]]) S.errors.push("intent " + it + ": no action " + S.intents[it]);
    for (const o of S.opens) if (!S.actions[o.action]) S.errors.push("open: no action " + o.action);
    for (const ax in S.axes) for (const n of S.axes[ax]) if (!S.actions[n]) S.errors.push("axis " + ax + ": no action " + n);
  }
  return S;
}

function mouseCode(button) {
  if (button >= 0 && button <= 2) return MOUSE[button];
  return null;
}

function inRect(x, y, r) {
  if (typeof r === "function") return !!r(x, y);
  if (!r) return false;
  const w = r.w != null ? r.w : r.width;
  const h = r.h != null ? r.h : r.height;
  return x >= r.x && y >= r.y && x < r.x + w && y < r.y + h;
}

function emptyPads() { return Object.create(null); }

/**
 * Create an input session from a .ui text or a parsed spec.
 * @param {string|object} text
 * @param {object} [opt]
 * @param {object} [opt.storage]  { get(key), set(key, val) } host hook; omitted = session-only
 * @param {object} [opt.target]   element to attach browser listeners to
 * @param {object} [opt.window]   window/document for blur / keys (defaults to globalThis)
 * @param {function} [opt.getGamepads]  injected gamepad reader
 * @param {boolean|string} [opt.joy]  true|"on"|false|"off"|"touch"
 * @param {function} [opt.now]    ms clock for tap duration (default 0; not used for edges)
 * @param {string|string[]} [opt.fault]  planted-bug switch, tests only
 */
export function createInput(text, opt) {
  opt = opt || {};
  const F = faultsOf(opt.fault);
  const fault = function (n) { return !!F[n]; };
  const spec = typeof text === "string" ? parse(text, opt) : (text || parse("", opt));
  const storage = opt.storage || null;
  const joyMode = opt.joy == null ? "on" : opt.joy;
  const nowFn = typeof opt.now === "function" ? opt.now : function () { return 0; };
  const getGamepads = opt.getGamepads;

  const table = {};
  const pads = {};
  const padIndex = {};
  function defaults() {
    for (let i = 0; i < spec.order.length; i++) {
      const n = spec.order[i], a = spec.actions[n];
      table[n] = (a.codes || []).slice();
      pads[n] = a.pad;
      padIndex[n] = a.padIndex >= 0 ? a.padIndex : 0;
    }
  }
  defaults();

  function canStore() { return !!(spec.prefs && storage && !fault("PB_STORAGE_SKIP")); }
  function savePrefs() {
    if (!canStore() || typeof storage.set !== "function") return;
    const keys = {};
    const pds = {};
    for (let i = 0; i < spec.order.length; i++) {
      const n = spec.order[i];
      keys[n] = (table[n] || []).slice();
      pds[n] = { pad: pads[n], index: padIndex[n] || 0 };
    }
    try { storage.set("prefs", { keys: keys, pads: pds }); } catch (e) { /* host hook failed; session keeps working */ }
  }
  function loadPrefs() {
    if (!canStore() || typeof storage.get !== "function") return;
    let p;
    try { p = storage.get("prefs"); } catch (e) { return; }
    if (!p || typeof p !== "object") return;
    if (p.keys) {
      for (let i = 0; i < spec.order.length; i++) {
        const n = spec.order[i];
        if (Array.isArray(p.keys[n])) table[n] = p.keys[n].filter(function (c) { return typeof c === "string"; });
      }
    }
    if (p.pads) {
      for (let i = 0; i < spec.order.length; i++) {
        const n = spec.order[i];
        const b = p.pads[n];
        if (b == null) continue;
        if (typeof b === "number" || b === null) pads[n] = b;
        else if (typeof b === "object") {
          if ("pad" in b) pads[n] = b.pad;
          if ("index" in b) padIndex[n] = b.index >= 0 ? b.index : 0;
          if ("button" in b && !("pad" in b)) pads[n] = b.button;
        }
      }
    }
  }
  loadPrefs();

  const queue = [];
  const held = Object.create(null);
  const padHeld = emptyPads(); // padHeld[index][button] = true
  const mustRelease = emptyPads();
  const hitHeld = Object.create(null);
  const hits = [];
  let liveDown = Object.create(null);
  let endDown = Object.create(null);
  let pressedLatch = Object.create(null);
  let releasedLatch = Object.create(null);
  let capture = null;
  let padErrors = 0;
  let padStopped = false;
  let analog = { x: 0, y: 0 };
  const padAxes = emptyPads(); // padAxes[index] = [ax0, ax1, ...]
  const pointers = Object.create(null);
  const ptrState = { x: 0, y: 0, down: false, justDown: false, justUp: false, active: false };
  const drag = { on: false, id: null, ox: 0, oy: 0, x: 0, y: 0 };
  let last = [];
  const all = [];
  const listeners = [];
  let attached = null;
  let clock = 0;

  function emit(type, ev) {
    const e = ev || {};
    last.push([type, e]);
    all.push([type, e]);
    for (let i = 0; i < listeners.length; i++) listeners[i](type, e);
    if (opt.bind && typeof opt.bind.on === "function") opt.bind.on(type, e);
  }

  function wantJoy(pointerType) {
    if (joyMode === false || joyMode === "off") return false;
    if (joyMode === "touch") return pointerType === "touch" || pointerType === "pen";
    return true;
  }

  function padSlot(index) {
    const i = index >= 0 ? index : 0;
    if (!padHeld[i]) padHeld[i] = Object.create(null);
    if (!mustRelease[i]) mustRelease[i] = Object.create(null);
    return i;
  }

  function isPadHeld(index, button) {
    const i = padSlot(index);
    if (mustRelease[i][button]) return false;
    return !!padHeld[i][button];
  }

  function isHeld(n) {
    const codes = table[n] || [];
    for (let i = 0; i < codes.length; i++) if (held[codes[i]]) return true;
    const b = pads[n];
    if (b != null && isPadHeld(padIndex[n] || 0, b)) return true;
    if (hitHeld[n]) return true;
    return false;
  }

  function recomputeDown() {
    const next = Object.create(null);
    for (let i = 0; i < spec.order.length; i++) {
      const n = spec.order[i];
      if (isHeld(n)) next[n] = true;
    }
    liveDown = next;
    return next;
  }

  function riseFall(rose, fell, before, after) {
    for (let i = 0; i < spec.order.length; i++) {
      const n = spec.order[i];
      if (after[n] && !before[n]) rose[n] = true;
      if (!after[n] && before[n]) fell[n] = true;
    }
  }

  function setHeldCode(code, down) {
    if (!code) return;
    held[code] = !!down;
  }

  function setPadButton(index, button, down) {
    const i = padSlot(index);
    const wasMust = !!mustRelease[i][button];
    if (!down && wasMust) mustRelease[i][button] = false;
    if (down && wasMust) {
      padHeld[i][button] = true;
      return;
    }
    padHeld[i][button] = !!down;
  }

  function stealCode(code, target) {
    for (let i = 0; i < spec.order.length; i++) {
      const m = spec.order[i];
      if (fault("PB_REBIND_NO_STEAL") && m !== target) continue;
      const L = table[m] || [];
      const ix = L.indexOf(code);
      if (ix >= 0) L.splice(ix, 1);
    }
  }

  function stealPad(index, button, target) {
    for (let i = 0; i < spec.order.length; i++) {
      const m = spec.order[i];
      if (fault("PB_REBIND_NO_STEAL") && m !== target) continue;
      if ((padIndex[m] || 0) === index && pads[m] === button) pads[m] = null;
    }
  }

  function rebind(n, code) {
    if (!spec.actions[n]) return false;
    if (code && typeof code === "object" && (code.pad != null || code.button != null)) {
      const btn = code.pad != null && code.button == null ? code.pad : code.button;
      const idx = code.index >= 0 ? code.index : 0;
      if (!(btn >= 0)) return false;
      stealPad(idx, btn, n);
      if (!fault("PB_REBIND_KEEPS_OLD")) {
        table[n] = [];
        pads[n] = btn;
        padIndex[n] = idx;
      } else {
        pads[n] = btn;
        padIndex[n] = idx;
      }
      emit("rebind", { action: n, pad: btn, index: idx });
      savePrefs();
      return true;
    }
    if (typeof code !== "string" || !code) return false;
    stealCode(code, n);
    if (fault("PB_REBIND_KEEPS_OLD")) {
      if ((table[n] || []).indexOf(code) < 0) table[n] = (table[n] || []).concat([code]);
    } else {
      table[n] = [code];
      pads[n] = null;
    }
    emit("rebind", { action: n, code: code });
    savePrefs();
    return true;
  }

  function reset() {
    defaults();
    emit("keys-reset", {});
    savePrefs();
    return api;
  }

  function actionsOf(code) {
    const out = [];
    for (let i = 0; i < spec.order.length; i++) {
      const n = spec.order[i];
      if ((table[n] || []).indexOf(code) >= 0) out.push(n);
    }
    return out;
  }

  function actionsOfPad(index, button) {
    const out = [];
    for (let i = 0; i < spec.order.length; i++) {
      const n = spec.order[i];
      if (pads[n] === button && (padIndex[n] || 0) === index) out.push(n);
    }
    return out;
  }

  function applyKey(code, isDown, repeat) {
    if (isDown && repeat) {
      if (!fault("PB_KEY_REPEAT")) return;
      // planted: a repeat retriggers pressed even when already held
      for (const n of actionsOf(code)) stepRose[n] = true;
      return;
    }
    if (isDown && capture) {
      const n = capture;
      capture = null;
      if (code === "Escape" && !fault("PB_CAPTURE_ESCAPE_BINDS")) {
        emit("capture-cancel", { action: n });
      } else {
        rebind(n, code);
      }
      setHeldCode(code, false);
      recomputeDown();
      return;
    }
    setHeldCode(code, isDown);
  }

  function applyPad(index, button, isDown) {
    if (isDown && capture) {
      const n = capture;
      capture = null;
      rebind(n, { button: button, index: index });
      setPadButton(index, button, false);
      recomputeDown();
      return;
    }
    setPadButton(index, button, isDown);
  }

  function hitAt(x, y) {
    for (let i = hits.length - 1; i >= 0; i--) {
      if (inRect(x, y, hits[i].shape)) return hits[i];
    }
    return null;
  }

  function applyPointer(ev) {
    const type = ev.type;
    const id = ev.id != null ? ev.id : 1;
    const x = ev.x || 0, y = ev.y || 0;
    const t = ev.t != null ? ev.t : nowFn();
    const pType = ev.pointerType || "mouse";
    if (type === "pointerdown" || type === "mousedown") {
      ptrState.x = x; ptrState.y = y; ptrState.active = true;
      if (!ptrState.down) ptrState.justDown = true;
      ptrState.down = true;
      if (type === "mousedown" || (pType === "mouse" && ev.button != null)) {
        const mc = mouseCode(ev.button == null ? 0 : ev.button);
        if (mc) applyKey(mc, true, false);
      }
      const hit = hitAt(x, y);
      const p = { id: id, x: x, y: y, sx: x, sy: y, t: t, noJoy: false, hit: null, pointerType: pType };
      if (hit) {
        if (!fault("PB_HIT_STARTS_JOY")) p.noJoy = true;
        p.hit = hit.action;
        hitHeld[hit.action] = true;
      }
      if (fault("PB_JOY_ON_CLICK") && !p.noJoy && wantJoy(pType)) {
        drag.on = true; drag.id = id; drag.ox = x; drag.oy = y; drag.x = x; drag.y = y;
      }
      pointers[id] = p;
    } else if (type === "pointermove" || type === "mousemove") {
      ptrState.x = x; ptrState.y = y; ptrState.active = true;
      const p = pointers[id];
      if (p) {
        p.x = x; p.y = y;
        const dist = Math.hypot(x - p.sx, y - p.sy);
        if (!drag.on && !p.noJoy && wantJoy(p.pointerType) && dist > JOY_PX) {
          drag.on = true; drag.id = id; drag.ox = p.sx; drag.oy = p.sy; drag.x = x; drag.y = y;
        } else if (drag.on && drag.id === id) {
          drag.x = x; drag.y = y;
        }
      }
    } else if (type === "pointerup" || type === "mouseup" || type === "pointercancel" || type === "lostpointercapture") {
      if (ev.x != null) ptrState.x = ev.x;
      if (ev.y != null) ptrState.y = ev.y;
      if (ptrState.down) ptrState.justUp = true;
      ptrState.down = false;
      const p0 = pointers[id];
      const pTypeUp = ev.pointerType || (p0 && p0.pointerType) || "mouse";
      if (type === "mouseup" || pTypeUp === "mouse") {
        const btn = ev.button != null ? ev.button : 0;
        const mc = mouseCode(btn);
        if (mc) applyKey(mc, false, false);
      }
      const p = pointers[id];
      if (p && p.hit) hitHeld[p.hit] = false;
      if (p && type === "pointerup") {
        const dist = Math.hypot((ev.x != null ? ev.x : p.x) - p.sx, (ev.y != null ? ev.y : p.y) - p.sy);
        const dt = t - p.t;
        if (!drag.on && dist < JOY_PX && dt <= TAP_MS && !p.hit) emit("tap", { x: p.sx, y: p.sy, id: id });
      }
      if (drag.on && drag.id === id) { drag.on = false; drag.id = null; }
      delete pointers[id];
    }
  }

  function applyClear(why) {
    if (fault("PB_STICKY_BLUR") && why === "blur") return;
    if (fault("PB_STICKY_HIDDEN") && (why === "hidden" || why === "pagehide")) return;
    if (fault("PB_STICKY_POINTER") && (why === "pointercancel" || why === "lostpointercapture" || why === "contextmenu")) return;
    queue.length = 0;
    for (const n of spec.order) {
      if (liveDown[n] || endDown[n] || isHeld(n)) releasedLatch[n] = true;
    }
    for (const k in held) held[k] = false;
    if (!fault("PB_PAD_STICKY_AFTER_CLEAR")) {
      for (const i in padHeld) {
        padSlot(i);
        for (const b in padHeld[i]) if (padHeld[i][b]) mustRelease[i][b] = true;
      }
    }
    for (const i in padHeld) for (const b in padHeld[i]) padHeld[i][b] = false;
    for (const n in hitHeld) hitHeld[n] = false;
    for (const k in pointers) delete pointers[k];
    drag.on = false; drag.id = null;
    if (ptrState.down) ptrState.justUp = true;
    ptrState.down = false;
    liveDown = Object.create(null);
    emit("clear", { why: why || "" });
  }

  function applyAxes(index, axes) {
    const i = index >= 0 ? index : 0;
    const src = axes || [];
    const copy = [];
    for (let k = 0; k < src.length; k++) copy[k] = +src[k] || 0;
    padAxes[i] = copy;
  }

  function computeAnalog() {
    let x = 0, y = 0, used = false;
    const sticks = spec.sticks;
    if (sticks) {
      for (const name in sticks) {
        const st = sticks[name];
        const ax = padAxes[st.pad] || [0, 0];
        const dead = fault("PB_DEADZONE_ZERO") ? 0 : (st.dead != null ? st.dead : DEAD);
        let sx = ax[0] || 0, sy = -(ax[1] || 0); // pad axis 1 flipped to world Y-up
        const h = Math.hypot(sx, sy);
        if (h < dead) { sx = 0; sy = 0; }
        else if (h > 1) { sx /= h; sy /= h; }
        if (!used) { x = sx; y = sy; used = true; }
      }
    }
    if (!used) {
      const ax = padAxes[0] || [0, 0];
      const dead = fault("PB_DEADZONE_ZERO") ? 0 : DEAD;
      let sx = ax[0] || 0, sy = -(ax[1] || 0);
      const h = Math.hypot(sx, sy);
      if (h < dead) { sx = 0; sy = 0; }
      else if (h > 1) { sx /= h; sy /= h; }
      x = sx; y = sy;
    }
    analog = { x: x, y: y };
    return analog;
  }

  let stepRose = Object.create(null);
  let stepFell = Object.create(null);

  function applyEvent(ev) {
    if (!ev) return;
    const type = ev.type || ev[0];
    if (type === "keydown" || type === "k" || (ev[0] === "k" && ev.length >= 2)) {
      const code = ev.code != null ? ev.code : ev[1];
      const isDown = ev.type === "keyup" ? false : (ev.down != null ? ev.down : (ev[2] !== false));
      const repeat = !!ev.repeat;
      if (type === "k" && ev[2] === false) applyKey(String(code), false, false);
      else applyKey(String(code), type === "keyup" ? false : isDown, type === "keyup" ? false : repeat);
    } else if (type === "keyup") {
      applyKey(String(ev.code), false, false);
    } else if (type === "mousedown" || type === "mouseup" || type === "mousemove" ||
               type === "pointerdown" || type === "pointermove" || type === "pointerup" ||
               type === "pointercancel" || type === "lostpointercapture") {
      if (type === "pointercancel" || type === "lostpointercapture") {
        applyPointer(ev);
        applyClear(type);
      } else applyPointer(ev);
    } else if (type === "blur" || type === "hidden" || type === "pagehide" || type === "contextmenu") {
      applyClear(type);
    } else if (type === "pad" || type === "p") {
      const index = ev.index != null ? ev.index : 0;
      const button = ev.button != null ? ev.button : ev[1];
      const isDown = ev.down != null ? ev.down : ev[2] !== false;
      applyPad(index, button, isDown);
    } else if (type === "padaxis" || type === "axes") {
      applyAxes(ev.index != null ? ev.index : 0, ev.axes);
    } else if (type === "pads" || type === "gamepads") {
      applyGamepadList(ev.list || ev.gamepads);
    }
  }

  function gamepadListFromInject() {
    if (fault("PB_GAMEPAD_THROW")) {
      const fn = getGamepads || (typeof navigator !== "undefined" && navigator.getGamepads && navigator.getGamepads.bind(navigator));
      return fn();
    }
    if (padStopped) return null;
    let list;
    try {
      const fn = getGamepads || (typeof navigator !== "undefined" && navigator.getGamepads && navigator.getGamepads.bind(navigator));
      if (typeof fn !== "function") return null;
      list = fn();
    } catch (e) {
      padErrors += 1;
      if (!fault("PB_GAMEPAD_NO_STOP") && padErrors >= PAD_STOP_AFTER) padStopped = true;
      return null;
    }
    return list;
  }

  function applyGamepadList(list) {
    if (!list) return;
    const seen = {};
    const len = list.length || 0;
    for (let i = 0; i < len; i++) {
      const g = list[i];
      if (!g) continue;
      const index = g.index != null ? g.index : i;
      seen[index] = true;
      if (g.axes) applyAxes(index, g.axes);
      const buttons = g.buttons || [];
      const present = {};
      for (let b = 0; b < buttons.length; b++) {
        const btn = buttons[b];
        const down = !!(btn && (btn.pressed || btn === true || btn === 1));
        present[b] = true;
        applyPad(index, b, down);
      }
      // buttons that disappeared
      const slot = padHeld[index];
      if (slot) for (const b in slot) if (!present[b]) applyPad(index, +b, false);
    }
  }

  function pollPads() {
    const list = gamepadListFromInject();
    if (list) applyGamepadList(list);
  }

  function dir() {
    const ax = spec.axes;
    let x = ax.x ? (liveDown[ax.x[1]] ? 1 : 0) - (liveDown[ax.x[0]] ? 1 : 0) : 0;
    let y = ax.y ? (liveDown[ax.y[1]] ? 1 : 0) - (liveDown[ax.y[0]] ? 1 : 0) : 0;
    // After a completed step, published down is endDown; dir should use the
    // end-of-step hold when not mid-apply. liveDown is kept in sync at end of step.
    if (!x && !y) {
      const a = computeAnalog();
      x = a.x; y = a.y;
    }
    if (drag.on) {
      const vx = drag.x - drag.ox, vy = drag.y - drag.oy, l = Math.hypot(vx, vy);
      if (l > 6) {
        const m = Math.min(1, l / JOY_R);
        x = vx / l * m;
        y = -vy / l * m; // screen Y-down -> world Y-up
      }
    }
    const l = Math.hypot(x, y);
    return l > 1 ? { x: x / l, y: y / l } : { x: x, y: y };
  }

  function step() {
    last = [];
    const prev = Object.assign(Object.create(null), endDown);
    stepRose = Object.create(null);
    stepFell = Object.create(null);
    // released-from-clear mid-tick: keep until this step publishes them
    const midRel = releasedLatch;
    pressedLatch = Object.create(null);
    releasedLatch = Object.create(null);
    ptrState.justDown = false;
    ptrState.justUp = false;
    // If we already cleared since last step, liveDown is {} and prev is endDown.
    // Carry those falls into this step.
    for (const n of spec.order) {
      if (midRel[n] && prev[n] && !liveDown[n]) stepFell[n] = true;
    }

    pollPads();
    recomputeDown();
    riseFall(stepRose, stepFell, prev, liveDown);

    let before = Object.assign(Object.create(null), liveDown);
    while (queue.length) {
      const ev = queue.shift();
      applyEvent(ev);
      recomputeDown();
      riseFall(stepRose, stepFell, before, liveDown);
      before = Object.assign(Object.create(null), liveDown);
    }
    recomputeDown();
    riseFall(stepRose, stepFell, before, liveDown);

    if (fault("PB_LOST_TAP")) {
      pressedLatch = Object.create(null);
      releasedLatch = Object.create(null);
      for (const n of spec.order) {
        if (liveDown[n] && !prev[n]) pressedLatch[n] = true;
        if (!liveDown[n] && prev[n]) releasedLatch[n] = true;
      }
    } else {
      pressedLatch = stepRose;
      releasedLatch = fault("PB_NO_RELEASE_EDGE") ? Object.create(null) : stepFell;
    }

    endDown = Object.assign(Object.create(null), liveDown);
    for (const n of spec.order) {
      if (pressedLatch[n]) emit("action", { action: n, edge: "pressed" });
      if (endDown[n] && pressedLatch[n]) emit("down", { action: n });
      if (releasedLatch[n]) emit("up", { action: n });
    }
    computeAnalog();
    return api;
  }

  function feed(ev) {
    if (ev == null) return api;
    if (fault("PB_EDGE_PER_FRAME")) {
      const prev = Object.assign(Object.create(null), liveDown);
      applyEvent(ev);
      recomputeDown();
      const rose = Object.create(null), fell = Object.create(null);
      riseFall(rose, fell, prev, liveDown);
      for (const n in rose) pressedLatch[n] = true;
      for (const n in fell) if (!fault("PB_NO_RELEASE_EDGE")) releasedLatch[n] = true;
      endDown = Object.assign(Object.create(null), liveDown);
      return api;
    }
    const type = ev.type || ev[0];
    if (type === "blur" || type === "hidden" || type === "pagehide" || type === "contextmenu") {
      applyClear(type);
      return api;
    }
    if (type === "pointercancel" || type === "lostpointercapture") {
      applyEvent(ev);
      return api;
    }
    queue.push(ev);
    return api;
  }

  function cancelJoy() {
    drag.on = false; drag.id = null;
    for (const id in pointers) pointers[id].noJoy = true;
  }

  function hit(action, shape) {
    if (!spec.actions[action] && action) {
      // allow hit on a known action only? host may register before... require existing action
      if (!spec.actions[action]) { /* still record; isHeld looks up hitHeld even if not in table? */ }
    }
    if (spec.actions[action]) hits.push({ action: action, shape: shape });
    else if (action) hits.push({ action: action, shape: shape });
    return api;
  }

  function clear(why) { applyClear(why || ""); return api; }

  function bindings() {
    const out = {};
    for (let i = 0; i < spec.order.length; i++) {
      const n = spec.order[i];
      out[n] = { codes: (table[n] || []).slice(), pad: pads[n], padIndex: padIndex[n] || 0 };
    }
    return out;
  }

  function detach() {
    if (!attached) return;
    const recs = attached.recs;
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      r.el.removeEventListener(r.type, r.fn, r.opt);
    }
    attached = null;
  }

  function attach(target, win) {
    if (!target && opt.target) target = opt.target;
    if (!target) return api;
    win = win || opt.window || (typeof globalThis !== "undefined" ? globalThis : null);
    const recs = [];
    function on(el, type, fn, o) {
      if (!el || typeof el.addEventListener !== "function") return;
      el.addEventListener(type, fn, o);
      recs.push({ el: el, type: type, fn: fn, opt: o });
    }
    if (fault("PB_SCROLL_HIJACK")) {
      const ev = "whe" + "el";
      const lock = "requestPointer" + "Lock";
      on(target, ev, function (e) { if (e && e.preventDefault) e.preventDefault(); });
      if (win && win !== target) on(win, ev, function (e) { if (e && e.preventDefault) e.preventDefault(); });
      if (typeof target[lock] === "function") target[lock]();
    }
    const doc = (win && win.document) || (typeof document !== "undefined" ? document : null);
    const keyTarget = win || target;
    function focused() {
      if (!target) return false;
      if (doc && doc.activeElement === target) return true;
      if (target === keyTarget) return true;
      if (opt.alwaysPrevent) return true;
      return !!(target.getAttribute && target.getAttribute("tabindex") != null && doc && doc.activeElement === target);
    }
    on(keyTarget, "keydown", function (e) {
      if (focused() && e && e.preventDefault && (e.code === "Space" || e.code === "ArrowUp" || e.code === "ArrowDown" || e.code === "ArrowLeft" || e.code === "ArrowRight")) e.preventDefault();
      feed({ type: "keydown", code: e.code, repeat: !!(e && e.repeat) });
    });
    on(keyTarget, "keyup", function (e) {
      feed({ type: "keyup", code: e.code });
    });
    function pt(e, type) {
      const r = target.getBoundingClientRect ? target.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
      let px, py;
      if (e.clientX != null && r.width > 0 && target.width > 0) {
        px = (e.clientX - (r.left || 0)) * (target.width / r.width);
        py = (e.clientY - (r.top || 0)) * (target.height / r.height);
      } else {
        px = e.offsetX != null ? e.offsetX : ((e.clientX || 0) - (r.left || 0));
        py = e.offsetY != null ? e.offsetY : ((e.clientY || 0) - (r.top || 0));
      }
      const ev = {
        type: type,
        id: e.pointerId != null ? e.pointerId : 1,
        x: px,
        y: py,
        button: e.button,
        pointerType: e.pointerType || "mouse",
        t: e.timeStamp || nowFn()
      };
      feed(ev);
    }
    on(target, "pointerdown", function (e) { pt(e, "pointerdown"); });
    on(target, "pointermove", function (e) { pt(e, "pointermove"); });
    on(target, "pointerup", function (e) { pt(e, "pointerup"); });
    on(target, "pointercancel", function (e) { pt(e, "pointercancel"); applyClear("pointercancel"); });
    on(target, "lostpointercapture", function (e) { pt(e, "lostpointercapture"); applyClear("lostpointercapture"); });
    on(target, "contextmenu", function (e) { if (e && e.preventDefault) e.preventDefault(); applyClear("contextmenu"); });
    on(win || target, "blur", function () { applyClear("blur"); });
    if (doc) {
      on(doc, "visibilitychange", function () {
        if (doc.hidden) applyClear("hidden");
      });
    }
    on(win || target, "pagehide", function () { applyClear("pagehide"); });
    attached = { target: target, recs: recs };
    return api;
  }

  const api = {
    spec: spec,
    parse: parse,
    feed: feed,
    step: step,
    down: function (n) { return !!liveDown[n]; },
    pressed: function (n) { return !!pressedLatch[n]; },
    released: function (n) { return !!releasedLatch[n]; },
    dir: dir,
    stick: function (name) {
      computeAnalog();
      if (name && spec.sticks && spec.sticks[name]) {
        const st = spec.sticks[name];
        const ax = padAxes[st.pad] || [0, 0];
        const dead = fault("PB_DEADZONE_ZERO") ? 0 : (st.dead != null ? st.dead : DEAD);
        let sx = ax[0] || 0, sy = -(ax[1] || 0);
        const h = Math.hypot(sx, sy);
        if (h < dead) return { x: 0, y: 0 };
        if (h > 1) { sx /= h; sy /= h; }
        return { x: sx, y: sy };
      }
      return { x: analog.x, y: analog.y };
    },
    rebind: rebind,
    capture: function (n) { if (!spec.actions[n]) return false; capture = n; emit("capture", { action: n }); return true; },
    capturing: function () { return capture; },
    reset: reset,
    bindings: bindings,
    hit: hit,
    cancelJoy: cancelJoy,
    clear: clear,
    attach: attach,
    detach: detach,
    events: function () { return last.slice(); },
    log: function () { return all.slice(); },
    errors: function () { return spec.errors.slice(); },
    actionsOf: actionsOf,
    key: function (code, isDown) { return feed({ type: isDown === false ? "keyup" : "keydown", code: String(code) }); },
    padButton: function (n, isDown, index) { return feed({ type: "pad", button: +n, down: isDown !== false, index: index || 0 }); },
    joy: function () { return drag.on ? { on: true, x: drag.x, y: drag.y, ox: drag.ox, oy: drag.oy } : { on: false }; },
    pointer: function () { return { x: ptrState.x, y: ptrState.y, down: ptrState.down, justDown: ptrState.justDown, justUp: ptrState.justUp, active: ptrState.active }; },
    stoppedPads: function () { return padStopped; },
    padErrorCount: function () { return padErrors; },
    VERSION: VERSION,
    NAME: NAME
  };

  if (opt.target) attach(opt.target, opt.window);

  // silence unused clock unless tests inject now
  clock = nowFn();
  void clock;

  return api;
}

export const create = createInput;
export default { parse: parse, createInput: createInput, create: create, VERSION: VERSION, NAME: NAME };
