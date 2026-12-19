// UI System v2 (0.2.0-proposed): one drop-in overlay brick for any game. v1 is carried unchanged below; v2 adds createHud
// (a painted score and lives HUD, see the section at the end of this file). The v1 part ends at the HUD marker.
// Menus (Menuspell floor), meters and counters / health bars (Hudspell floor), standalone drawn
// buttons wired to Input System's existing input.hit, and named overlay text (canvas fillText,
// optional Asset Loader font family). Screen space, drawn on top of the game.
// No ST global, no engines, no npm, no DOM UI, no network calls, no Math.random. Never saves.
// Never pauses anyone's loop: it reports ui.focus() and opts.onFocus(boolean); the host decides.
// Look Mode: N/A as a character painter. Default chrome is the Menuspell / Hudspell floor.

export const NAME = "UI System";
export const VERSION = "0.2.0-proposed";

// ---------------------------------------------------------------- shared helpers
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function smootherstep(u) {
  u = clamp(u, 0, 1);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

function faultSet(f) {
  const out = Object.create(null);
  if (!f) return out;
  const list = Array.isArray(f) ? f : [f];
  for (let i = 0; i < list.length; i++) if (list[i]) out[list[i]] = true;
  return out;
}

// ---------------------------------------------------------------- .menu (Menuspell parse twin)
const MENU_KEYS = { tick: 1, transition: 1, start: 1, screen: 1, title: 1, item: 1, setting: 1 };
const MENU_ACTIONS = { push: 1, pop: 1, go: 1, emit: 1, close: 1 };
export const MENU_LAYOUT = {
  W: 640, H: 480, panelW: 320, panelX: 160, titleY: 120,
  firstY: 180, rowH: 32, stride: 40, slide: 24
};
// Shell's panel foot: Menuspell's panel ends 12 px above its last row's bottom; the foot (24 px)
// makes the last row sit inside the panel with a 12 px margin.
export const MENU_FOOT = 24;
export const MENU_MARGIN = 12;
export const MENU_COLOR = {
  panel: "#1a1a22", title: "#f2f2f6", row: "#2a2a33", focus: "#3a5a8a", text: "#f2f2f6", dim: "#777780"
};

function tokens(line) {
  const out = [];
  String(line).replace(/"([^"]*)"|(\S+)/g, function (m, q, w) {
    out.push(q != null ? q : w);
    return m;
  });
  return out;
}

export function parseMenu(text, opt) {
  const F = faultSet(opt && opt.fault);
  const S = {
    tick: 1 / 60,
    transition: F.PB_PARSE_DRIFT ? 0.3 : 0.28,
    start: "",
    screens: {},
    order: [],
    errors: [],
    bytes: String(text || "").length
  };
  const lines = String(text || "").split(/\n/);
  let cur = null;
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    if (/^\s*$/.test(raw)) continue;
    const t = tokens(raw.replace(/\s+$/, ""));
    if (!t.length) continue;
    const err = function (m) { S.errors.push("line " + (li + 1) + ": " + m); };
    const k0 = t[0];
    if (k0 === "#") continue;
    if (!MENU_KEYS[k0]) { err("unknown keyword " + k0); continue; }
    if (k0 === "tick") {
      if (t[1] && t[1].indexOf("/") >= 0) {
        const p = t[1].split("/");
        S.tick = (+p[0]) / (+p[1] || 1);
      } else S.tick = +t[1];
      if (!(S.tick > 0)) { err("tick must be > 0"); S.tick = 1 / 60; }
    } else if (k0 === "transition") {
      S.transition = +t[1];
      if (!(S.transition >= 0)) { err("transition must be >= 0"); S.transition = 0.28; }
    } else if (k0 === "start") {
      S.start = t[1] || "";
      if (!S.start) err("start needs a screen name");
    } else if (k0 === "screen") {
      if (!t[1]) { err("screen needs a name"); continue; }
      cur = { name: t[1], title: "", rows: [] };
      S.screens[t[1]] = cur;
      S.order.push(t[1]);
    } else if (k0 === "title") {
      if (!cur) { err("title outside a screen"); continue; }
      cur.title = t.slice(1).join(" ");
    } else if (k0 === "item") {
      if (!cur) { err("item outside a screen"); continue; }
      if (!t[1]) { err("item needs a label"); continue; }
      const row = { kind: "item", name: t[1], label: t[1], cost: 0, actions: [] };
      for (let i = 2; i < t.length; i++) {
        if (t[i] === "cost") { row.cost = +t[++i] || 0; }
        else if (t[i] === "action") {
          i++;
          while (i < t.length && t[i] !== "cost") {
            const a = t[i];
            if (a === "push" || a === "go" || a === "emit") {
              const act = { type: a, name: t[i + 1] || "" };
              i++;
              if (a === "emit" && t[i + 1] && !MENU_ACTIONS[t[i + 1]]) { act.arg = t[i + 1]; i++; }
              row.actions.push(act);
            } else if (a === "pop" || a === "close") {
              row.actions.push({ type: a });
            } else { err("unknown action " + a); break; }
            i++;
          }
          i--;
        } else err("unknown item field " + t[i]);
      }
      cur.rows.push(row);
    } else if (k0 === "setting") {
      if (!cur) { err("setting outside a screen"); continue; }
      if (!t[1]) { err("setting needs a name"); continue; }
      const row = { kind: "setting", name: t[1], label: t[1], form: "range" };
      let i = 2;
      if (t[i] === "range") {
        row.form = "range";
        row.lo = +t[i + 1]; row.hi = +t[i + 2]; i += 3;
      } else if (t[i] === "enum") {
        row.form = "enum";
        row.values = [];
        i++;
        while (i < t.length && t[i] !== "default") { row.values.push(t[i]); i++; }
      } else if (t[i] === "toggle") {
        row.form = "toggle";
        i++;
      } else { err("setting needs range, enum, or toggle"); continue; }
      if (t[i] === "default") { row.def = t[i + 1]; i += 2; }
      if (t[i] === "step") { row.step = +t[i + 1]; i += 2; }
      if (row.form === "range") {
        if (row.step == null || !(row.step > 0)) row.step = 1;
        row.def = row.def != null && row.def !== "" ? +row.def : row.lo;
      } else if (row.form === "enum") {
        if (!row.values.length) { err("enum needs values"); continue; }
        if (row.def == null || row.values.indexOf(String(row.def)) < 0) row.def = row.values[0];
        else row.def = String(row.def);
      } else {
        row.def = (row.def === "on" || row.def === "off") ? row.def : "off";
      }
      cur.rows.push(row);
    }
  }
  if (!S.start && S.order.length) S.start = S.order[0];
  if (S.start && !S.screens[S.start]) S.errors.push("start screen not found: " + S.start);
  return S;
}

// ---------------------------------------------------------------- .hud (Hudspell 0.1 parse twin + button / text)
const DEFAULT_STEP = 1 / 60;
const DEFAULT_SAFE = 16;
const DEFAULT_METER_W = 120;
const DEFAULT_METER_H = 12;
const DEFAULT_COUNTER_W = 120;
const DEFAULT_COUNTER_H = 16;
const DEFAULT_BUTTON_W = 120;
const DEFAULT_BUTTON_H = 32;
const DEFAULT_TEXT_SIZE = 16;
export const HUD_GAP = 8;
export const DEFAULT_COLOR = { normal: "#d8d0b8", warn: "#c44", fill: "#4a8", label: "#222" };
// Buttons take the Menuspell row look (floor), not a new skin.
export const BUTTON_COLOR = { normal: "#2a2a33", warn: "#c44", fill: "#3a5a8a", label: "#f2f2f6" };
const FLOOR_WORDS = { bind: 1, max: 1, label: 1, warn: 1, warnabove: 1, place: 1, width: 1, height: 1, warncolor: 1, color: 1 };
const EXTRA_WORDS = { action: 1, size: 1, font: 1 };

function copyColors(src) {
  const s = src || DEFAULT_COLOR;
  return { normal: s.normal, warn: s.warn, fill: s.fill, label: s.label };
}
function isHexColor(v) {
  return typeof v === "string" && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v);
}
function stripHudComment(raw, strictHex) {
  const s = String(raw || "");
  const reColor = /(?:^|\s)(?:warncolor|color\s+(?:warn|normal|fill|label))\s+(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})(?=\s|#|$)/;
  const m = s.match(reColor);
  if (m) {
    const end = s.indexOf(m[1], m.index) + m[1].length;
    const head = s.slice(0, end), tail = s.slice(end);
    if (strictHex) return (head + tail.replace(/\s+#(?![0-9a-fA-F]{3}$|[0-9a-fA-F]{6}$).*$/, "")).trim();
    return (head + tail.replace(/\s+#.*$/, "")).trim();
  }
  if (strictHex) return s.replace(/\s+#(?![0-9a-fA-F]{3}$|[0-9a-fA-F]{6}$).*$/, "").trim();
  return s.replace(/\s+#.*$/, "").trim();
}

function fnv1a(str) {
  let h = 2166136261;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function parsePlace(words, i) {
  const a = words[i], b = words[i + 1];
  if (a === "top" && (b === "left" || b === "right")) return { place: "top " + b, used: 2 };
  if (a === "bottom" && (b === "left" || b === "right")) return { place: "bottom " + b, used: 2 };
  if (a === "top") return { place: "top left", used: 1 };
  if (a === "bottom") return { place: "bottom left", used: 1 };
  return { error: "place needs top left | top right | bottom left | bottom right | top | bottom", used: 0 };
}

function isUiKind(k) { return k === "button" || k === "text"; }

export function parseHud(text, opt) {
  opt = opt || {};
  const F = faultSet(opt.fault);
  let strictHex = !!opt.strictHex;
  if (F.PB_STRICTHEX) strictHex = !strictHex;
  const dsafe = F.PB_PARSE_DRIFT ? 12 : DEFAULT_SAFE;
  const S = {
    tick: DEFAULT_STEP,
    safe: { l: dsafe, t: dsafe, r: dsafe, b: dsafe },
    safeSet: false,
    widgets: [],
    colors: copyColors(),
    errors: [],
    strictHex: strictHex,
    bytes: String(text || "").length
  };
  const lines = String(text || "").split(/\n/);
  let cur = null;
  for (let li = 0; li < lines.length; li++) {
    const line = stripHudComment(lines[li], strictHex);
    if (!line || line.charAt(0) === "#") continue;
    const t = line.split(/\s+/);
    const err = function (m) { S.errors.push("line " + (li + 1) + ": " + m); if (cur) cur.bad = true; };
    const w0 = t[0];
    if (w0 === "stricthex") {
      if (t.length === 1 || (t.length === 2 && (t[1] === "on" || t[1] === "off"))) {
        strictHex = t[1] !== "off";
        if (F.PB_STRICTHEX) strictHex = !strictHex;
        S.strictHex = strictHex;
      } else err("stricthex is a flag (optional on or off)");
      cur = null;
    } else if (w0 === "tick") {
      if (t[1] && t[1].indexOf("/") >= 0) {
        const p = t[1].split("/");
        S.tick = (+p[0]) / (+p[1] || 1);
      } else S.tick = +t[1];
      if (!(S.tick > 0) || !isFinite(S.tick)) err("tick needs a positive number");
      cur = null;
    } else if (w0 === "safe") {
      if (S.safeSet) { err("duplicate safe"); cur = null; continue; }
      if (t.length === 2) {
        const n = +t[1];
        if (!isFinite(n) || n < 0) err("safe needs a non-negative number");
        else { S.safe = { l: n, t: n, r: n, b: n }; S.safeSet = true; }
      } else if (t.length === 5) {
        const l = +t[1], tp = +t[2], r = +t[3], b = +t[4];
        if (![l, tp, r, b].every(function (n) { return isFinite(n) && n >= 0; })) err("safe needs four non-negative numbers");
        else { S.safe = { l: l, t: tp, r: r, b: b }; S.safeSet = true; }
      } else err("safe takes one or four numbers");
      cur = null;
    } else if (w0 === "meter" || w0 === "counter" || isUiKind(w0)) {
      const name = t[1];
      if (!name) { err(w0 + " needs a name"); cur = null; continue; }
      if (S.widgets.some(function (w) { return w.name === name; })) {
        err("duplicate widget " + name);
        S.widgets = S.widgets.filter(function (w) { return w.name !== name; });
        cur = null;
        continue;
      }
      if (isUiKind(w0)) {
        cur = {
          kind: w0,
          name: name,
          bind: null,
          max: null,
          label: name,
          warn: null,
          warnabove: null,
          place: "top left",
          width: w0 === "button" ? DEFAULT_BUTTON_W : null,
          height: w0 === "button" ? DEFAULT_BUTTON_H : null,
          colors: {},
          line: li + 1,
          action: w0 === "button" ? name : null,
          size: DEFAULT_TEXT_SIZE,
          font: null
        };
      } else {
        cur = {
          kind: w0,
          name: name,
          bind: name,
          max: null,
          label: name,
          warn: null,
          warnabove: null,
          place: "top left",
          width: w0 === "meter" ? DEFAULT_METER_W : DEFAULT_COUNTER_W,
          height: w0 === "meter" ? DEFAULT_METER_H : DEFAULT_COUNTER_H,
          colors: {},
          line: li + 1
        };
      }
      S.widgets.push(cur);
      if (t.length > 2) applyWords(cur, t, 2, err);
    } else if (w0 === "warncolor" || w0 === "color") {
      applyColorLine(cur ? cur.colors : S.colors, t, 0, err);
    } else if (cur && (FLOOR_WORDS[w0] || (isUiKind(cur.kind) && EXTRA_WORDS[w0]))) {
      applyWords(cur, t, 0, err);
    } else {
      err("unknown word " + w0);
      cur = null;
    }
  }
  S.widgets.forEach(function (w) {
    if (w.kind === "meter" && (!(w.max > 0) || !isFinite(w.max))) {
      S.errors.push("line " + w.line + ": meter needs a positive max");
      w.bad = true;
    }
  });
  S.widgets = S.widgets.filter(function (w) {
    if (w.bad) return false;
    const prefix = "line " + w.line + ":";
    return !S.errors.some(function (e) { return e.indexOf(prefix) === 0; });
  });
  S.strictHex = strictHex;
  return S;
}

function applyColorLine(dest, t, start, err) {
  const w0 = t[start];
  if (w0 === "warncolor") {
    const hex = t[start + 1];
    if (!isHexColor(hex) || t.length > start + 2) { err("warncolor needs a #rgb or #rrggbb colour"); return false; }
    dest.warn = hex;
    return true;
  }
  if (w0 === "color") {
    const slot = t[start + 1];
    const hex = t[start + 2];
    if (slot !== "warn" && slot !== "normal" && slot !== "fill" && slot !== "label") {
      err("color needs warn, normal, fill, or label");
      return false;
    }
    if (!isHexColor(hex) || t.length > start + 3) { err("color " + slot + " needs a #rgb or #rrggbb colour"); return false; }
    dest[slot] = hex;
    return true;
  }
  return false;
}

function applyWords(cur, t, start, err) {
  const extra = isUiKind(cur.kind);
  for (let i = start; i < t.length; i++) {
    const w = t[i];
    if (w === "bind") {
      cur.bind = t[++i];
      if (!cur.bind) err("bind needs a key");
    } else if (w === "max") {
      cur.max = +t[++i];
      if (!(cur.max > 0) || !isFinite(cur.max)) err("max needs a positive number");
    } else if (w === "label") {
      cur.label = t.slice(++i).join(" ");
      return;
    } else if (w === "warn") {
      cur.warn = +t[++i];
      if (!isFinite(cur.warn)) err("warn needs a number");
    } else if (w === "warnabove") {
      cur.warnabove = +t[++i];
      if (!isFinite(cur.warnabove)) err("warnabove needs a number");
    } else if (w === "place") {
      const p = parsePlace(t, i + 1);
      if (p.error) { err(p.error); return; }
      cur.place = p.place;
      i += p.used;
    } else if (w === "width") {
      cur.width = +t[++i];
      if (!(cur.width > 0) || !isFinite(cur.width)) err("width needs a positive number");
    } else if (w === "height") {
      cur.height = +t[++i];
      if (!(cur.height > 0) || !isFinite(cur.height)) err("height needs a positive number");
    } else if (w === "warncolor") {
      if (!applyColorLine(cur.colors, t, i, err)) return;
      i += 1;
    } else if (w === "color") {
      if (!applyColorLine(cur.colors, t, i, err)) return;
      i += 2;
    } else if (extra && w === "action" && cur.kind === "button") {
      cur.action = t[++i];
      if (!cur.action) err("action needs a name");
    } else if (extra && w === "size") {
      cur.size = +t[++i];
      if (!(cur.size > 0) || !isFinite(cur.size)) err("size needs a positive number");
    } else if (extra && w === "font") {
      cur.font = t[++i];
      if (!cur.font) err("font needs an asset name");
    } else {
      err("unknown word " + w);
    }
  }
}

// ---------------------------------------------------------------- source dispatch
function looksMenu(text) {
  const lines = String(text || "").split(/\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = tokens(lines[i]);
    if (!t.length || t[0] === "#" || t[0].charAt(0) === "#") continue;
    if (t[0] === "screen" || t[0] === "item" || t[0] === "setting" || t[0] === "title" || t[0] === "start" || t[0] === "transition") return true;
    if (t[0] === "safe" || t[0] === "meter" || t[0] === "counter" || t[0] === "button" || t[0] === "text" || t[0] === "stricthex") return false;
  }
  return false;
}

function splitSource(src) {
  const out = { menu: "", hud: "" };
  if (src == null) return out;
  if (typeof src === "string") {
    if (looksMenu(src)) out.menu = src; else out.hud = src;
    return out;
  }
  if (Array.isArray(src)) {
    for (let i = 0; i < src.length; i++) {
      const s = splitSource(src[i]);
      if (s.menu) out.menu = out.menu ? out.menu + "\n" + s.menu : s.menu;
      if (s.hud) out.hud = out.hud ? out.hud + "\n" + s.hud : s.hud;
    }
    return out;
  }
  if (typeof src === "object") {
    out.menu = src.menu || "";
    out.hud = src.hud || "";
  }
  return out;
}

/** Parse one text by keyword. Returns { kind: "menu" | "hud", spec }. */
export function parse(text, opt) {
  if (looksMenu(text)) return { kind: "menu", spec: parseMenu(text, opt) };
  return { kind: "hud", spec: parseHud(text, opt) };
}

function padIntent(pad) {
  if (!pad) return null;
  if (pad.a) return "confirm";
  if (pad.b) return "cancel";
  if (pad.dy > 0.5) return "down";
  if (pad.dy < -0.5) return "up";
  if (pad.dx > 0.5) return "right";
  if (pad.dx < -0.5) return "left";
  return null;
}

function inBox(x, y, r) {
  return !!r && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}

// ---------------------------------------------------------------- createUI
export function createUI(src, opts) {
  opts = opts || {};
  const F = faultSet(opts.fault);
  const texts = splitSource(src);
  const menuSpec = parseMenu(texts.menu, { fault: opts.fault });
  const hudSpec = parseHud(texts.hud, { strictHex: !!opts.strictHex, fault: opts.fault });
  const bindOn = typeof opts.on === "function" ? opts.on : null;
  const input = opts.input && typeof opts.input.hit === "function" ? opts.input : null;
  const assets = opts.assets && typeof opts.assets.get === "function" ? opts.assets : null;
  const play = opts.play ? String(opts.play) : "";

  // ---- menu state (Menuspell semantics)
  let off = !!(opts.off === true || opts.off === "off");
  let stack = [];
  const focusIdx = {};
  const values = {};
  let wallet = Infinity;
  const all = [];
  let last = [];
  let transT = 0;
  let transFrom = MENU_LAYOUT.slide;

  // ---- hud state
  const binds = {};
  const hidden = {};
  const display = {};
  const colors = copyColors(hudSpec.colors);

  // ---- size (screen / CSS px, same units as the pointer)
  let W = +opts.width || MENU_LAYOUT.W, H = +opts.height || MENU_LAYOUT.H;
  let firstW = 0, firstH = 0;
  let sized = !!(opts.width && opts.height);
  if (sized) { firstW = W; firstH = H; }

  const ui = { spec: { menu: menuSpec, hud: hudSpec }, VERSION: VERSION, NAME: NAME };

  function screenOf(name) { return menuSpec.screens[name] || null; }
  function topName() { return stack.length ? stack[stack.length - 1] : ""; }
  function rowsOf(name) { const s = screenOf(name); return s ? s.rows : []; }
  function focusOf(name) {
    const n = rowsOf(name).length;
    if (!n) return 0;
    let f = focusIdx[name];
    if (f == null) f = 0;
    return clamp(f, 0, n - 1);
  }
  function setFocus(name, i) {
    const n = rowsOf(name).length;
    if (!n) return;
    focusIdx[name] = ((i % n) + n) % n;
  }

  function emit(type, ev) {
    const e = ev || {};
    e.type = type;
    last.push(e);
    all.push(e);
    if (bindOn) bindOn(type, e);
  }

  function defaults() {
    const names = Object.keys(menuSpec.screens);
    for (let s = 0; s < names.length; s++) {
      const rows = menuSpec.screens[names[s]].rows;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (r.kind === "setting" && values[r.name] == null) values[r.name] = r.def;
      }
    }
  }

  function beginGlide() { transT = 0; transFrom = MENU_LAYOUT.slide; }
  function offsetNow() {
    const T = menuSpec.transition;
    if (T <= 0) return 0;
    return transFrom * (1 - smootherstep(transT / T));
  }
  function alphaNow() {
    const T = menuSpec.transition;
    if (T <= 0) return 1;
    return smootherstep(transT / T);
  }

  function pushScreen(name) {
    if (!screenOf(name)) return;
    if (topName() === name) return;
    stack.push(name);
    if (focusIdx[name] == null) focusIdx[name] = 0;
    beginGlide();
  }
  function popScreen() { if (!stack.length) return; stack.pop(); beginGlide(); }
  function goScreen(name) {
    if (!screenOf(name)) return;
    stack = [name];
    if (focusIdx[name] == null) focusIdx[name] = 0;
    beginGlide();
  }
  function closeAll() { if (!stack.length) return; stack = []; beginGlide(); }

  function affordable(row) {
    if (F.PB_COST_VS_WALLET) return true;
    if (!row || row.kind !== "item" || !row.cost) return true;
    return wallet >= row.cost;
  }

  function persistBug(name, v) {
    // Planted only: a UI that writes settings to storage. The real module never does.
    try {
      const g = typeof globalThis !== "undefined" ? globalThis : null;
      if (g && g.localStorage && typeof g.localStorage.setItem === "function") g.localStorage.setItem("ui:" + name, String(v));
    } catch (e) { /* planted path only */ }
  }

  function settingChanged(name) {
    if (F.PB_SETTING_SAVE) persistBug(name, values[name]);
  }

  function applySetting(row, dir) {
    if (!row || row.kind !== "setting") return false;
    const name = row.name;
    const v = values[name];
    if (row.form === "range") {
      const next = clamp((+v) + dir * row.step, row.lo, row.hi);
      if (next === v) return false;
      values[name] = next;
    } else if (row.form === "enum") {
      let i = row.values.indexOf(String(v));
      if (i < 0) i = 0;
      i = (i + dir + row.values.length * 8) % row.values.length;
      values[name] = row.values[i];
    } else {
      values[name] = (v === "on") ? "off" : "on";
    }
    settingChanged(name);
    emit("setting", { name: name, value: values[name], screen: topName() });
    return true;
  }

  function runActions(row) {
    if (!affordable(row)) return;
    let emitName = null, emitArg = null;
    let didClose = false, didPop = false, didGo = null, didPush = null;
    for (let i = 0; i < row.actions.length; i++) {
      const a = row.actions[i];
      if (a.type === "emit") { emitName = a.name; emitArg = a.arg; }
      else if (a.type === "close") didClose = true;
      else if (a.type === "pop") didPop = true;
      else if (a.type === "go") didGo = a.name;
      else if (a.type === "push") didPush = a.name;
    }
    if (emitName) emit(emitName, { screen: topName(), item: row.name, arg: emitArg || undefined });
    else emit("confirm", { screen: topName(), item: row.name });
    if (didClose) closeAll();
    else if (didGo) goScreen(didGo);
    else if (didPop) popScreen();
    else if (didPush) pushScreen(didPush);
  }

  function pressIntent(intent) {
    if (off || !intent) return;
    const top = topName();
    if (intent === "cancel") {
      if (stack.length > 1) {
        popScreen();
        emit("close", { screen: top });
      } else if (stack.length === 1) {
        emit("cancel", { screen: top });
      }
      return;
    }
    if (!top) return;
    const rows = rowsOf(top);
    if (!rows.length) return;
    const f = focusOf(top);
    if (intent === "down") { setFocus(top, f + 1); return; }
    if (intent === "up") { setFocus(top, f - 1); return; }
    const row = rows[focusOf(top)];
    if (intent === "left" || intent === "right") {
      if (row && row.kind === "setting") applySetting(row, intent === "right" ? 1 : -1);
      return;
    }
    if (intent === "confirm") {
      if (row && row.kind === "setting") {
        if (row.form === "toggle") applySetting(row, 1);
        return;
      }
      if (row) runActions(row);
    }
  }

  // ---- focus: the host signal (never pauses anyone's loop)
  function focusNow() {
    if (off || !stack.length) return false;
    if (stack.length === 1 && play && stack[0] === play && !F.PB_PLAY_VS_FOCUS) return false;
    return true;
  }
  let lastFocus = false;
  function sync() {
    const f = focusNow();
    if (f !== lastFocus) {
      lastFocus = f;
      if (typeof opts.onFocus === "function") opts.onFocus(F.PB_FOCUS_CB ? !f : f);
    }
  }

  // ---- geometry (screen px)
  function geom(forHit) {
    let w = W, h = H;
    if (forHit && F.PB_SAFE_VS_SCALE && firstW) { w = firstW; h = firstH; }
    if (forHit && F.PB_HIT_VS_LAYOUT) return { k: 1, ox: 0, oy: 0, off: 0 };
    const k = Math.min(w / MENU_LAYOUT.W, h / MENU_LAYOUT.H);
    const g = { k: k, ox: (w - MENU_LAYOUT.W * k) / 2, oy: (h - MENU_LAYOUT.H * k) / 2, off: offsetNow() };
    if (forHit && F.PB_STACK_VS_SAFE && stack.length > 1) { g.ox += hudSpec.safe.l; g.oy += hudSpec.safe.t; }
    return g;
  }
  function rowRect(g, i) {
    const L = MENU_LAYOUT;
    return { x: g.ox + L.panelX * g.k, y: g.oy + (L.firstY + i * L.stride + g.off) * g.k, w: L.panelW * g.k, h: L.rowH * g.k };
  }
  function panelRect(g, n) {
    const L = MENU_LAYOUT;
    const vh = n ? 40 + n * L.stride + 40 + MENU_FOOT : 80;
    return { x: g.ox + L.panelX * g.k, y: g.oy + (80 + g.off) * g.k, w: L.panelW * g.k, h: vh * g.k };
  }

  function menuPointer(p) {
    const top = topName();
    if (!top) return;
    const rows = rowsOf(top);
    const g = geom(true);
    let i = -1;
    for (let k = 0; k < rows.length; k++) if (inBox(p.x, p.y, rowRect(g, k))) { i = k; break; }
    if (i < 0) return;
    setFocus(top, i);
    if (!p.down) return;
    const row = rows[i];
    if (row && row.kind === "setting") {
      const r = rowRect(g, i);
      applySetting(row, p.x >= r.x + r.w / 2 ? 1 : -1);
      return;
    }
    if (row) runActions(row);
  }

  // ---- fonts (Asset Loader get only; sans-serif fallback, never throws)
  function familyOf(assetName) {
    if (!assetName || !assets) return "sans-serif";
    let rec = null;
    try { rec = assets.get(assetName); } catch (e) { rec = null; }
    if (F.PB_TEXT_VS_FONT) return "sans-serif";
    if (rec && typeof rec === "object" && rec.family && rec.face != null) return "\"" + rec.family + "\", sans-serif";
    return "sans-serif";
  }
  function fontReady(assetName) { return familyOf(assetName) !== "sans-serif" || F.PB_TEXT_VS_FONT; }

  // ---- hud values / layout
  function readValue(w) {
    const fn = w.bind != null ? binds[w.bind] : null;
    if (typeof fn !== "function") return null;
    let v;
    try { v = fn(); } catch (e) { return null; }
    if (v == null || v !== v || !isFinite(v)) return null;
    return +v;
  }
  function readText(w) {
    const fn = w.bind != null ? binds[w.bind] : null;
    if (typeof fn !== "function") return null;
    let v;
    try { v = fn(); } catch (e) { return null; }
    if (v == null || (typeof v === "number" && (v !== v || !isFinite(v)))) return null;
    return v;
  }
  function isWarning(w, v) {
    if (v == null || !isFinite(v)) return false;
    if (w.warn != null && isFinite(w.warn) && v <= w.warn) return true;
    if (w.warnabove != null && isFinite(w.warnabove) && v >= w.warnabove) return true;
    return false;
  }
  function textString(w) {
    if (w.kind !== "text") return w.label;
    const v = readText(w);
    return w.label + (v != null ? " " + v : "");
  }
  function sizeOf(w) {
    if (w.kind === "text") {
      if (w.font && !fontReady(w.font) && F.PB_FONT_VS_LAYOUT) return { w: 0, h: 0 };
      const hh = w.height || w.size + 4;
      const ww = w.width || Math.ceil(0.6 * w.size * Math.max(1, String(textString(w)).length));
      return { w: ww, h: hh };
    }
    return { w: w.width, h: w.height };
  }
  function layoutAt(width, height) {
    const safe = hudSpec.safe;
    const innerX = safe.l, innerY = safe.t;
    const innerR = width - safe.r, innerB = height - safe.b;
    const stacks = { "top left": 0, "top right": 0, "bottom left": 0, "bottom right": 0 };
    return hudSpec.widgets.map(function (w) {
      const place = w.place || "top left";
      const top = place.indexOf("top") === 0;
      const right = place.indexOf("right") >= 0;
      const used = stacks[place] || 0;
      const sz = sizeOf(w);
      const x = right ? innerR - sz.w : innerX;
      const y = top ? innerY + used : innerB - sz.h - used;
      stacks[place] = used + sz.h + HUD_GAP;
      return { name: w.name, kind: w.kind, x: x, y: y, w: sz.w, h: sz.h, place: place };
    });
  }
  function widgetRect(name, forHit) {
    let w = W, h = H;
    if (forHit && F.PB_SAFE_VS_SCALE && firstW) { w = firstW; h = firstH; }
    const rects = layoutAt(w, h);
    for (let i = 0; i < rects.length; i++) if (rects[i].name === name) return rects[i];
    return null;
  }
  function widgetOf(name) {
    for (let i = 0; i < hudSpec.widgets.length; i++) if (hudSpec.widgets[i].name === name) return hudSpec.widgets[i];
    return null;
  }
  function buttonAt(x, y) {
    for (let i = hudSpec.widgets.length - 1; i >= 0; i--) {
      const w = hudSpec.widgets[i];
      if (w.kind !== "button" || hidden[w.name]) continue;
      if (inBox(x, y, widgetRect(w.name, true))) return w;
    }
    return null;
  }

  function resize(w, h) {
    w = +w; h = +h;
    if (!(w > 0) || !(h > 0) || !isFinite(w) || !isFinite(h)) return;
    W = w; H = h;
    if (!sized) { sized = true; firstW = w; firstH = h; }
  }

  // ---- Input System seam: register once, with live shape functions (Input's API is unchanged)
  const MENU_HIT = opts.menuHit ? String(opts.menuHit) : "ui-menu";
  if (input) {
    hudSpec.widgets.forEach(function (w) {
      if (w.kind !== "button" || F.PB_BUTTON_VS_HIT) return;
      input.hit(w.action || w.name, function (x, y) {
        if (off || hidden[w.name]) return false;
        if (focusNow() && !F.PB_MODAL_HIT_THROUGH) return false;
        return inBox(x, y, widgetRect(w.name, true));
      });
    });
    if (!F.PB_MENU_VS_JOY) {
      // Registered last so it wins while a menu has focus: the whole screen is modal.
      input.hit(MENU_HIT, function (x, y) {
        if (!focusNow()) return false;
        if (F.PB_MODAL_HIT_THROUGH) {
          const top = topName();
          return inBox(x, y, panelRect(geom(true), rowsOf(top).length));
        }
        return true;
      });
    }
  }

  // ---- drawing
  function drawHud(ctx) {
    const rects = layoutAt(W, H);
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const w = hudSpec.widgets[i];
      if (hidden[w.name]) continue;
      const wc = w.colors || {};
      if (typeof ctx.save === "function") ctx.save();
      if (w.kind === "meter" || w.kind === "counter") {
        let v = readValue(w);
        if (F.PB_PAUSE_VS_METER && w.kind === "meter" && v != null) v = display[w.name] != null ? display[w.name] : 0;
        const warn = isWarning(w, readValue(w));
        const col = {
          normal: wc.normal || colors.normal, warn: wc.warn || colors.warn,
          fill: wc.fill || colors.fill, label: wc.label || colors.label
        };
        ctx.fillStyle = warn ? col.warn : col.normal;
        if (typeof ctx.fillRect === "function") ctx.fillRect(r.x, r.y, r.w, r.h);
        if (w.kind === "meter" && v != null && w.max > 0) {
          const fw = Math.max(0, Math.min(1, v / w.max)) * r.w;
          ctx.fillStyle = col.fill;
          if (typeof ctx.fillRect === "function") ctx.fillRect(r.x, r.y, fw, r.h);
        }
        if (typeof ctx.fillText === "function") {
          ctx.fillStyle = (F.PB_WARN_VS_LABEL && warn) ? col.warn : col.label;
          const rv = readValue(w);
          ctx.fillText(w.label + (rv != null ? " " + rv : ""), r.x, r.y - 2);
        }
      } else if (w.kind === "button") {
        const col = {
          normal: wc.normal || BUTTON_COLOR.normal, fill: wc.fill || BUTTON_COLOR.fill, label: wc.label || BUTTON_COLOR.label
        };
        ctx.fillStyle = col.normal;
        if (typeof ctx.fillRect === "function") ctx.fillRect(r.x, r.y, r.w, r.h);
        if (typeof ctx.fillText === "function") {
          ctx.fillStyle = col.label;
          if (ctx.font != null || "font" in ctx) ctx.font = w.size + "px " + familyOf(w.font);
          ctx.fillText(w.label, r.x + 12, r.y + Math.round(r.h / 2 + w.size * 0.375));
        }
      } else if (w.kind === "text") {
        if (typeof ctx.fillText === "function") {
          ctx.fillStyle = wc.label || colors.label;
          if (ctx.font != null || "font" in ctx) ctx.font = w.size + "px " + familyOf(w.font);
          ctx.fillText(textString(w), r.x, r.y + w.size);
        }
      }
      if (typeof ctx.restore === "function") ctx.restore();
    }
  }

  function drawMenu(ctx) {
    if (!focusNow()) return;
    const top = topName();
    const s = screenOf(top);
    if (!s) return;
    const g = geom(false);
    const n = s.rows.length;
    if (ctx.save) ctx.save();
    if (ctx.globalAlpha != null || "globalAlpha" in ctx) ctx.globalAlpha = alphaNow();
    const p = panelRect(g, n);
    ctx.fillStyle = MENU_COLOR.panel;
    if (ctx.fillRect) ctx.fillRect(p.x, p.y, p.w, p.h);
    ctx.fillStyle = MENU_COLOR.title;
    if (ctx.font != null || "font" in ctx) ctx.font = (16 * g.k) + "px " + familyOf(opts.font);
    if (ctx.fillText) ctx.fillText(s.title || top, p.x + 16 * g.k, p.y + 28 * g.k);
    for (let i = 0; i < n; i++) {
      const r = s.rows[i];
      const rr = rowRect(g, i);
      ctx.fillStyle = i === focusOf(top) ? MENU_COLOR.focus : MENU_COLOR.row;
      if (ctx.fillRect) ctx.fillRect(rr.x, rr.y, rr.w, rr.h);
      ctx.fillStyle = affordable(r) ? MENU_COLOR.text : MENU_COLOR.dim;
      let label = r.label;
      if (r.kind === "setting") label = r.label + "  " + values[r.name];
      else if (r.cost) label = r.label + "  (" + r.cost + ")";
      if (ctx.fillText) ctx.fillText(label, rr.x + 12 * g.k, rr.y + 22 * g.k);
    }
    if (ctx.restore) ctx.restore();
  }

  // ---- init
  defaults();
  if (!off && !opts.closed && menuSpec.start && screenOf(menuSpec.start)) {
    stack = [menuSpec.start];
    focusIdx[menuSpec.start] = 0;
    transT = menuSpec.transition; // first screen already arrived at create
  }
  lastFocus = focusNow(); // initial state: read ui.focus(); onFocus fires on changes

  // ---- public API
  ui.errors = function () {
    return menuSpec.errors.map(function (e) { return "menu " + e; }).concat(hudSpec.errors.map(function (e) { return "hud " + e; }));
  };
  ui.press = function (intent) { last = []; pressIntent(intent); sync(); return ui; };
  ui.pointer = function (p) {
    if (off || !p) return false;
    const x = +p.x, y = +p.y;
    if (focusNow()) {
      menuPointer({ x: x, y: y, down: !!p.down });
      if (F.PB_FOCUS_VS_GAME) {
        const b = buttonAt(x, y);
        if (b && p.down) emit("button", { name: b.name, action: b.action });
      }
      sync();
      return true;
    }
    const b = buttonAt(x, y);
    if (!b) return false;
    if (p.down) emit("button", { name: b.name, action: b.action });
    return true;
  };
  ui.input = function (srcIn) {
    last = [];
    if (off || !srcIn) return ui;
    if (srcIn.intent) pressIntent(srcIn.intent);
    else if (srcIn.pad) pressIntent(padIntent(srcIn.pad));
    else if (srcIn.pointer) { ui.pointer(srcIn.pointer); return ui; }
    sync();
    return ui;
  };
  ui.open = function (name) {
    last = [];
    if (off) return ui;
    const before = topName();
    pushScreen(name);
    if (topName() !== before) emit("open", { screen: name });
    sync();
    return ui;
  };
  ui.back = function () { last = []; pressIntent("cancel"); sync(); return ui; };
  ui.close = function () { last = []; if (!off && stack.length) { const t = topName(); closeAll(); emit("close", { screen: t }); } sync(); return ui; };
  ui.wallet = function (n) { wallet = n; return ui; };
  ui.set = function (name, value) {
    last = [];
    if (off) return ui;
    const names = Object.keys(menuSpec.screens);
    let row = null;
    for (let s = 0; s < names.length && !row; s++) {
      const rows = menuSpec.screens[names[s]].rows;
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].kind === "setting" && rows[i].name === name) { row = rows[i]; break; }
      }
    }
    if (!row) return ui;
    let v = value;
    if (row.form === "range") v = clamp(+value, row.lo, row.hi);
    else if (row.form === "enum") {
      if (row.values.indexOf(String(value)) < 0) return ui;
      v = String(value);
    } else v = (value === "on" || value === true) ? "on" : "off";
    if (values[name] === v) return ui;
    values[name] = v;
    settingChanged(name);
    emit("setting", { name: name, value: v, screen: topName() });
    return ui;
  };
  ui.settings = function () {
    const o = {};
    const ks = Object.keys(values);
    for (let i = 0; i < ks.length; i++) o[ks[i]] = values[ks[i]];
    return o;
  };
  ui.stack = function () { return stack.slice(); };
  ui.top = function () { return topName(); };
  ui.focusRow = function () { return focusOf(topName()); };
  ui.focus = function () { return focusNow(); };
  ui.offset = function () { return offsetNow(); };
  ui.alpha = function () { return alphaNow(); };
  ui.view = function () {
    const top = topName();
    const s = screenOf(top);
    return {
      stack: stack.slice(), top: top, focus: focusNow(), row: focusOf(top), settings: ui.settings(),
      offset: offsetNow(), alpha: alphaNow(), title: s ? s.title : "", rows: s ? s.rows.slice() : [], off: off,
      width: W, height: H
    };
  };
  ui.step = function (dt) {
    // Always runs, including while the host's game is paused (SplazeLoop: pause leaves UI ticking).
    if (off) return ui;
    if (F.PB_PAUSE_VS_TRANS && focusNow()) return ui;
    const d = dt == null ? menuSpec.tick : +dt;
    const T = menuSpec.transition;
    if (T <= 0) { transT = 0; transFrom = 0; }
    else { transT = transT + (d > 0 ? d : 0); if (transT > T) transT = T; }
    if (F.PB_PAUSE_VS_METER) {
      hudSpec.widgets.forEach(function (w) {
        if (w.kind !== "meter") return;
        const v = readValue(w);
        if (v == null) return;
        const cur = display[w.name] != null ? display[w.name] : 0;
        display[w.name] = cur + (v - cur) * Math.min(1, (isFinite(d) ? d : 0) * 2);
      });
    }
    return ui;
  };
  ui.resize = function (w, h) { resize(w, h); return ui; };
  ui.size = function () { return { width: W, height: H }; };
  ui.draw = function (ctx, d) {
    if (off || !ctx) return ui;
    d = d || {};
    const dw = d.width != null ? d.width : d.w, dh = d.height != null ? d.height : d.h;
    if (dw != null && dh != null) resize(dw, dh);
    else if (!sized && ctx.canvas && ctx.canvas.width && ctx.canvas.height) resize(ctx.canvas.width, ctx.canvas.height);
    // z-order: the host drew the game; HUD next; menus on top.
    if (F.PB_MENU_VS_HUD) { drawMenu(ctx); drawHud(ctx); }
    else { drawHud(ctx); drawMenu(ctx); }
    return ui;
  };
  ui.bind = function (key, fn) { binds[key] = fn; return ui; };
  ui.values = function () {
    const out = {};
    hudSpec.widgets.forEach(function (w) {
      const v = w.kind === "text" ? readText(w) : readValue(w);
      out[w.name] = {
        value: v, max: w.max, warn: w.warn, warnabove: w.warnabove,
        warning: w.kind === "text" || w.kind === "button" ? false : isWarning(w, v),
        label: w.label, kind: w.kind
      };
    });
    return out;
  };
  ui.layout = function (width, height) {
    if (width && typeof width === "object") { height = width.height; width = width.width; }
    if (width != null && height != null) return layoutAt(+width || 0, +height || 0);
    return layoutAt(W, H);
  };
  ui.menuRects = function () {
    const top = topName();
    if (!focusNow()) return null;
    const g = geom(true);
    const n = rowsOf(top).length;
    const rows = [];
    for (let i = 0; i < n; i++) rows.push(rowRect(g, i));
    return { panel: panelRect(g, n), rows: rows };
  };
  ui.hitRect = function (name) { const w = widgetOf(name); return w ? widgetRect(name, true) : null; };
  ui.show = function (name, on) { if (on === false) hidden[name] = true; else delete hidden[name]; return ui; };
  ui.font = function (assetName) { return familyOf(assetName); };
  ui.events = function () { return last.slice(); };
  ui.log = function () { return all.slice(); };
  ui.setOff = function (v) { off = v !== false && v !== 0 && v !== "off"; sync(); return ui; };
  ui.off = function () { return off; };
  ui.hash = function () {
    const parts = [
      "safe:" + hudSpec.safe.l + "," + hudSpec.safe.t + "," + hudSpec.safe.r + "," + hudSpec.safe.b,
      "size:" + W + "x" + H
    ];
    hudSpec.widgets.forEach(function (w) {
      parts.push([w.kind, w.name, w.bind, w.max, w.label, w.warn, w.warnabove, w.place, w.width, w.height].join(":"));
      const wc = w.colors || {};
      const slots = ["normal", "warn", "fill", "label"].filter(function (k) { return wc[k]; });
      if (slots.length) parts.push("wc:" + w.name + ":" + slots.map(function (k) { return k + "=" + wc[k]; }).join(","));
    });
    ["normal", "warn", "fill", "label"].forEach(function (k) {
      if (colors[k] !== DEFAULT_COLOR[k]) parts.push("color:" + k + ":" + colors[k]);
    });
    return fnv1a(parts.join("|"));
  };
  ui.colors = colors;
  ui.menuHit = MENU_HIT;
  return ui;
}

// ================================================================ HUD (v2): painted score and lives
// createHud(ctx, opts?) draws a score and a row of lives from Sprite Maker style sheets (PNG + frame JSON), or styled
// canvas text when there is no sheet. Standalone: it shares nothing with createUI except this file and one canvas.
// Screen space, drawn after the world. The host feeds dt to update(); nothing here reads a clock.
export const HUD_DEFAULTS = Object.freeze({
  countMax: 0.5, countRate: 100, popAmp: 0.25, popTime: 0.3, loseTime: 0.4, gainTime: 0.3, gainAmp: 0.3,
  maxScore: 999999999, maxLives: 99, icons: 5, margin: 8, spacing: 1, baseW: 320, baseH: 240, fps: 12, textSize: 16,
  font: "monospace", fill: "#ffd75a", line: "#1a1a22", heart: "#ff6070", maxPad: 12
});
export const HUD_ANCHORS = Object.freeze(["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"]);
const HUD_POS = { "top-left": [0, 0], "top": [0.5, 0], "top-right": [1, 0], "left": [0, 0.5], "center": [0.5, 0.5], "right": [1, 0.5], "bottom-left": [0, 1], "bottom": [0.5, 1], "bottom-right": [1, 1] };
const HUD_ALIAS = { "topleft": "top-left", "top-center": "top", "topright": "top-right", "middle": "center", "centre": "center", "bottomleft": "bottom-left", "bottom-center": "bottom", "bottomright": "bottom-right", "tl": "top-left", "tr": "top-right", "bl": "bottom-left", "br": "bottom-right" };
const HE = 1e-9;

function hudFail(m) { throw new TypeError("createHud: " + m); }
function hObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function hNum(v) { return typeof v === "number" && isFinite(v); }

/** "Top Left", "top_left", "topleft", "tl" -> "top-left". Throws on anything that is not one of the nine places. */
function hudAnchor(a) {
  let s = String(a == null ? "" : a).trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (HUD_ALIAS[s]) s = HUD_ALIAS[s];
  if (!HUD_POS[s]) hudFail("anchor must be one of " + HUD_ANCHORS.join(", ") + " (got " + JSON.stringify(a) + ")");
  return s;
}

/** A sheet name from a PNG path: "./hud/digits.png" -> "digits". */
function hudSheetName(png) {
  let s = String(png).split(/[?#]/)[0];
  s = s.slice(Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\")) + 1);
  const dot = s.lastIndexOf(".");
  return dot > 0 ? s.slice(0, dot) : s;
}

/** Animation System style clip text: "clip NAME sheet S fps N once" then "frames i j k". */
function hudClipText(text) {
  const out = {};
  let cur = null;
  String(text || "").split(/\r?\n/).forEach(function (raw) {
    const w = raw.trim().split(/\s+/).filter(Boolean);
    if (!w.length || w[0].charAt(0) === "#") return;
    if (w[0] === "clip" && w[1]) {
      cur = { frames: [], fps: undefined, once: false };
      for (let i = 2; i < w.length; i++) {
        if (w[i] === "fps" && +w[i + 1] > 0) { cur.fps = +w[i + 1]; i++; }
        else if (w[i] === "sheet") i++;
        else if (w[i] === "once") cur.once = true;
      }
      out[w[1]] = cur;
    } else if (w[0] === "frames" && cur) {
      w.slice(1).forEach(function (v) { if (/^\d+$/.test(v)) cur.frames.push(+v); });
    }
  });
  return out;
}

/** Digits: frames named 0-9 (also digit-3, num_3, n3, d3); else exactly ten frames in order; else null. */
function hudDigits(frames) {
  const d = [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
  frames.forEach(function (f) {
    const m = /^(?:digit|num|number|n|d)?[-_ ]?([0-9])$/i.exec(f.name);
    if (m && d[+m[1]] < 0) d[+m[1]] = f.i;
  });
  if (d.every(function (v) { return v >= 0; })) return d;
  if (frames.length === 10 && d.every(function (v) { return v < 0; })) return frames.map(function (f) { return f.i; }); // @hud-audit-order: order only when no frame is named like a digit
  return null;
}

/** Normalise a Sprite Maker sheet for the HUD: whole-pixel frames, the ten digits, the heart frames and clips. Throws a reason string. */
function hudReadSheet(json, img) {
  if (!hObj(json)) throw "frame JSON is not an object";
  if (!img || (typeof img !== "object" && typeof img !== "function")) throw "the image loader gave no image";
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  if (!hNum(W) || !hNum(H) || W <= 0 || H <= 0) throw "image has no size";
  if (!Array.isArray(json.frames) || !json.frames.length) throw "frame JSON has no frames";
  const frames = json.frames.map(function (f, i) {
    if (!hObj(f)) throw "frame " + i + " is not an object";
    const x = f.sx != null ? f.sx : f.x, y = f.sy != null ? f.sy : f.y, w = f.sw != null ? f.sw : f.w, h = f.sh != null ? f.sh : f.h;
    if (![x, y, w, h].every(Number.isInteger) || w <= 0 || h <= 0) throw "frame " + i + " has no whole-pixel rect";
    if (x < 0 || y < 0 || x + w > W || y + h > H) throw "frame " + i + " lies outside the " + W + "x" + H + " image";
    return { i: i, name: typeof f.name === "string" ? f.name : String(i), x: x, y: y, w: w, h: h };
  });
  const clips = {};
  const keep = function (name, frs, fps, once) {
    const list = (Array.isArray(frs) ? frs : []).filter(function (k) { return Number.isInteger(k) && k >= 0 && k < frames.length; });
    if (list.length) clips[name] = { frames: list, fps: hNum(fps) && fps > 0 ? fps : HUD_DEFAULTS.fps, once: !!once };
  };
  const groups = {};
  frames.forEach(function (f) {
    const m = /^(.*?)[-_ ]?\d+$/.exec(f.name);
    if (m && m[1]) (groups[m[1].toLowerCase()] = groups[m[1].toLowerCase()] || []).push(f.i);
  });
  Object.keys(groups).forEach(function (g) { keep(g, groups[g], undefined, true); });
  [json.clip, typeof json.clips === "string" ? json.clips : null].forEach(function (txt) {
    if (typeof txt !== "string") return;
    const p = hudClipText(txt);
    Object.keys(p).forEach(function (k) { keep(k.toLowerCase(), p[k].frames, p[k].fps, p[k].once); });
  });
  if (hObj(json.clips)) Object.keys(json.clips).forEach(function (k) { const c = json.clips[k]; if (hObj(c)) keep(k.toLowerCase(), c.frames, c.fps, c.loop === false || c.mode === "once"); });
  const named = function (list) {
    for (let a = 0; a < list.length; a++) for (let b = 0; b < frames.length; b++) if (frames[b].name.toLowerCase() === list[a]) return b;
    return -1;
  };
  const clipOf = function (list) { for (let a = 0; a < list.length; a++) if (clips[list[a]]) return clips[list[a]]; return null; };
  const full = named(["full", "heart", "heart-full", "life", "alive"]);
  return {
    image: img, width: W, height: H, frames: frames, clips: clips,
    digits: hudDigits(frames),
    hearts: { full: full >= 0 ? full : 0, empty: named(["empty", "heart-empty", "lost", "dead"]), lose: clipOf(["lose", "loss", "break", "hurt"]), gain: clipOf(["gain", "get"]) }
  };
}

function hudLoadImage(url) {
  if (typeof Image === "function") {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("could not load image " + url)); };
      img.src = url;
    });
  }
  return Promise.reject(new Error("no Image to load " + url + " (pass loadImage)"));
}
function hudLoadJSON(url) {
  if (typeof fetch !== "function") return Promise.reject(new Error("no fetch() to load " + url + " (pass loadJSON)"));
  return fetch(url).then(function (r) { if (r && r.ok === false) throw new Error("HTTP " + r.status + " for " + url); return r.json(); });
}

/**
 * createHud(ctx, options?) -> hud. options: { loadImage(url), loadJSON(url), width, height, scale, color, font }.
 * hud.load(png, json?, { name }?) -> Promise; hud.score(opts?) / hud.lives(opts?) place a widget; hud.setScore(n) / hud.setLives(n);
 * hud.update(dt); hud.draw({ width, height }?). Reads: state(), layout(), problems(). All of it is Gametools' proposal beyond the frozen example.
 */
export function createHud(ctx, options) {
  if (!ctx || typeof ctx !== "object") hudFail("needs a 2D canvas context");
  if (options !== undefined && !hObj(options)) hudFail("options must be an object");
  const o = options || {};
  ["loadImage", "loadJSON"].forEach(function (k) { if (o[k] !== undefined && typeof o[k] !== "function") hudFail(k + " must be a function"); });
  if (o.scale !== undefined && !(hNum(o.scale) && o.scale > 0)) hudFail("scale must be a number above 0");
  ["width", "height"].forEach(function (k) { if (o[k] !== undefined && !(hNum(o[k]) && o[k] > 0)) hudFail(k + " must be a number above 0"); }); // @hud-audit-size
  const loadImage = o.loadImage || hudLoadImage, loadJSON = o.loadJSON || hudLoadJSON;
  const fillColor = o.color || HUD_DEFAULTS.fill;
  const family = o.font || HUD_DEFAULTS.font;
  const sheets = new Map();
  const loadToken = new Map();
  const problems = [], seen = new Set();
  let tokens = 0;
  const report = function (code, message, extra) {
    const key = code + "|" + message;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push(Object.assign({ code: code, message: message }, extra || {}));
  };

  // ---- score: the true value (target), the shown value (counts up towards it), the pop
  const sc = { target: 0, from: 0, cont: 0, t: 0, dur: 0, counting: false };
  const pop = { t: 0, on: false };
  // ---- lives: n of max slots, each slot full | empty | losing | gaining
  const lv = { n: 3, max: 3, slots: [] };
  let scoreW = null, livesW = null;
  let sizeWarned = false;

  const scoreOf = function (v) {
    if (typeof v !== "number" || v !== v) hudFail("score must be a number (got " + String(v) + ")"); // @hud-score-nan
    v = Math.round(v);
    v = Math.min(v, HUD_DEFAULTS.maxScore); // @hud-score-max
    return Math.max(v, 0); // @hud-score-min
  };
  const livesOf = function (v) {
    if (typeof v !== "number" || v !== v) hudFail("lives must be a number (got " + String(v) + ")");
    v = Math.floor(v);
    return Math.min(Math.max(v, 0), HUD_DEFAULTS.maxLives); // @hud-lives-clamp
  };
  const shownScore = function () { return sc.counting ? Math.min(sc.target, Math.floor(sc.cont + HE)) : sc.target; }; // @hud-shown
  const popScale = function () { return pop.on ? 1 + HUD_DEFAULTS.popAmp * Math.sin(Math.PI * pop.t / HUD_DEFAULTS.popTime) : 1; };

  const startPop = function () {
    if (pop.on) {
      const u = pop.t / HUD_DEFAULTS.popTime;
      if (u > 0.5) pop.t = (1 - u) * HUD_DEFAULTS.popTime; // past the peak: mirror to the same height on the way up, no jump
    } else { pop.on = true; pop.t = 0; }
  };
  const growSlots = function (n) {
    while (lv.slots.length < n) lv.slots.push({ st: "empty", t: 0 });
    if (n > lv.max) lv.max = n;
  };
  const resetLives = function (n, max) {
    lv.n = n; lv.max = Math.max(max, n, 1); lv.slots = [];
    growSlots(lv.max);
    lv.slots.forEach(function (s, i) { s.st = i < n ? "full" : "empty"; });
  };
  resetLives(3, 3);

  const heartsSheet = function () { const s = livesW && sheets.get(livesW.sheet); return s || null; };
  const loseDur = function () { const s = heartsSheet(), c = s && s.hearts.lose; return c ? c.frames.length / c.fps : HUD_DEFAULTS.loseTime; };
  const gainDur = function () { const s = heartsSheet(), c = s && s.hearts.gain; return c ? c.frames.length / c.fps : HUD_DEFAULTS.gainTime; };

  const cleanDt = function (dt) {
    if (typeof dt !== "number" || dt !== dt || dt < 0) { report("bad-dt", "update(dt) needs a number of seconds >= 0; treated as 0"); return 0; } // @hud-dt-bad
    return Math.min(dt, 1e6); // @hud-dt-cap
  };
  const advance = function (d) {
    if (sc.counting) {
      sc.t += d;
      if (sc.t >= sc.dur) { sc.cont = sc.target; sc.counting = false; }
      else sc.cont = sc.from + (sc.target - sc.from) * (sc.t / sc.dur); // @hud-count
    }
    if (pop.on) { pop.t += d; if (pop.t >= HUD_DEFAULTS.popTime) pop.on = false; }
    lv.slots.forEach(function (s) {
      if (s.st !== "losing" && s.st !== "gaining") return;
      s.t += d;
      if (s.t >= (s.st === "losing" ? loseDur() : gainDur())) s.st = s.st === "losing" ? "empty" : "full";
    });
  };

  // ---- planning: where everything goes. draw() and layout() both use it, so what is reported is what is drawn.
  const readSize = function (arg) {
    let W, H;
    if (hObj(arg)) { W = arg.width; H = arg.height; }
    if (!(W > 0 && H > 0)) { const c = ctx.canvas; if (c) { W = c.width; H = c.height; } }
    if (!(W > 0 && H > 0)) { W = o.width; H = o.height; }
    if (!(W > 0 && H > 0)) {
      if (!sizeWarned) { sizeWarned = true; report("no-size", "no canvas size (ctx.canvas, draw({ width, height }) or options); assuming " + HUD_DEFAULTS.baseW + "x" + HUD_DEFAULTS.baseH); }
      W = HUD_DEFAULTS.baseW; H = HUD_DEFAULTS.baseH;
    }
    return { W: W, H: H };
  };
  const kOf = function (W, H, w) {
    const s = w.scale !== undefined ? w.scale : o.scale;
    if (s !== undefined) return s;
    return Math.max(1, Math.floor(Math.min(W / HUD_DEFAULTS.baseW, H / HUD_DEFAULTS.baseH) + HE)); // @hud-k
  };
  const artSheet = function (w) {
    if (!w.sheet) return null;
    const sh = sheets.get(w.sheet); // @hud-sheet
    if (!sh) { report("missing-sheet", "sheet \"" + w.sheet + "\" is not loaded; drawing text instead", { sheet: w.sheet }); return null; }
    if (w.kind === "score" && !sh.digits) { report("bad-digits", "sheet \"" + w.sheet + "\" has no digits 0-9 (name the frames 0-9 or give exactly ten); drawing text instead", { sheet: w.sheet }); return null; }
    if (typeof ctx.drawImage !== "function") { report("no-drawImage", "the context has no drawImage; drawing text instead"); return null; }
    return sh;
  };
  const textWidth = function (text, px) {
    if (typeof ctx.measureText === "function") {
      ctx.font = "bold " + px + "px " + family;
      const m = ctx.measureText(text);
      if (m && hNum(m.width)) return m.width;
    }
    return text.length * px * 0.6;
  };
  const box = function (W, H, k, w, bw, bh) {
    const m = w.margin * k, a = HUD_POS[w.anchor];
    return { x: m + a[0] * (W - 2 * m - bw), y: m + a[1] * (H - 2 * m - bh) }; // @hud-anchor
  };
  const textPart = function (W, H, k, w, text, p, fill) {
    const px = (w.size !== undefined ? w.size : HUD_DEFAULTS.textSize) * k, pp = px * p;
    const b = box(W, H, k, w, textWidth(text, px), px), wp = textWidth(text, pp);
    const cx = b.x + textWidth(text, px) / 2, cy = b.y + px / 2;
    return { text: text, x: cx - wp / 2, y: cy - pp / 2, px: pp, fill: w.color || fill, line: w.outline || HUD_DEFAULTS.line, lw: Math.max(1, Math.round(px / 8)), rect: { x: b.x, y: b.y, w: textWidth(text, px), h: px } };
  };
  const imgPart = function (sh, f, dx, dy, k, s, alpha) {
    const w = f.w * k, h = f.h * k;
    if (s === 1 && alpha === 1) return { img: sh.image, f: f, dx: Math.round(dx), dy: Math.round(dy), dw: w, dh: h, alpha: 1 };
    const cx = dx + w / 2, cy = dy + h / 2;
    return { img: sh.image, f: f, dx: cx - w * s / 2, dy: cy - h * s / 2, dw: w * s, dh: h * s, alpha: alpha };
  };
  const planScore = function (W, H) {
    const w = scoreW;
    if (!w) return null;
    const k = kOf(W, H, w), p = popScale();
    let text = String(shownScore());
    if (w.pad > text.length) text = "000000000000".slice(0, w.pad - text.length) + text; // @hud-pad
    const sh = artSheet(w);
    if (!sh) return { kind: "score", art: false, k: k, parts: [textPart(W, H, k, w, text, p, fillColor)] }; // @hud-fall-pop
    const fr = text.split("").map(function (c) { return sh.frames[sh.digits[+c]]; });
    let tw = 0, th = 0;
    fr.forEach(function (f) { tw += f.w; if (f.h > th) th = f.h; });
    tw += (fr.length - 1) * w.spacing;
    const b = box(W, H, k, w, tw * k, th * k), cx = b.x + tw * k / 2, cy = b.y + th * k / 2, parts = [];
    let x = 0;
    fr.forEach(function (f) {
      const part = imgPart(sh, f, b.x + x * k, b.y + (th - f.h) / 2 * k, k, 1, 1);
      if (p !== 1) { part.dx = cx + (part.dx - cx) * p; part.dy = cy + (part.dy - cy) * p; part.dw *= p; part.dh *= p; } // @hud-pop-pivot
      parts.push(part);
      x += f.w + w.spacing;
    });
    return { kind: "score", art: true, k: k, parts: parts, rect: { x: b.x, y: b.y, w: tw * k, h: th * k } };
  };
  const slotParts = function (sh, k, s, sx, sy, slotW, slotH, out) {
    const hs = sh.hearts, frames = sh.frames;
    const cell = function (f, scale, alpha) {
      out.push(imgPart(sh, f, sx + (slotW - f.w) / 2 * k, sy + (slotH - f.h) / 2 * k, k, scale, alpha));
    };
    const clipFrame = function (c, t) { return frames[c.frames[Math.min(Math.floor(t * c.fps + HE), c.frames.length - 1)]]; };
    if (s.st === "full") cell(frames[hs.full], 1, 1);
    else if (s.st === "empty") { if (hs.empty >= 0) cell(frames[hs.empty], 1, 1); } // @hud-empty
    else if (s.st === "losing") {
      if (hs.lose) cell(clipFrame(hs.lose, s.t), 1, 1); // @hud-lose-clip
      else { const u = Math.min(1, s.t / loseDur()); cell(frames[hs.full], 1 + 0.5 * u, 1 - u); }
    } else {
      if (hs.gain) cell(clipFrame(hs.gain, s.t), 1, 1);
      else cell(frames[hs.full], 1 + HUD_DEFAULTS.gainAmp * Math.sin(Math.PI * Math.min(1, s.t / gainDur())), 1); // @hud-gain-pop
    }
  };
  const planLives = function (W, H) {
    const w = livesW;
    if (!w) return null;
    const k = kOf(W, H, w), sh = artSheet(w), n = lv.n;
    if (!sh) {
      let p = 1;
      lv.slots.forEach(function (s) { if (s.st === "losing" || s.st === "gaining") p = Math.max(p, 1 + HUD_DEFAULTS.popAmp * Math.sin(Math.PI * Math.min(1, s.t / (s.st === "losing" ? loseDur() : gainDur())))); });
      const text = n > 0 && n <= w.icons ? "\u2665".repeat(n) : "\u2665 x" + n;
      return { kind: "lives", art: false, k: k, mode: "text", parts: [textPart(W, H, k, w, text, p, HUD_DEFAULTS.heart)] };
    }
    const full = sh.frames[sh.hearts.full], sw = full.w, shh = full.h, parts = [];
    if (n > w.icons) { // above the icon count: one heart and "x N"
      const label = "x" + n, px = shh * k, tw = textWidth(label, px), gap = (w.spacing + 2) * k, total = sw * k + gap + tw;
      const b = box(W, H, k, w, total, shh * k);
      parts.push(imgPart(sh, full, b.x, b.y, k, 1, 1));
      parts.push({ text: label, x: b.x + sw * k + gap, y: b.y, px: px, fill: w.color || HUD_DEFAULTS.heart, line: w.outline || HUD_DEFAULTS.line, lw: Math.max(1, Math.round(px / 8)) });
      return { kind: "lives", art: true, k: k, mode: "compact", parts: parts, rect: { x: b.x, y: b.y, w: total, h: shh * k } };
    }
    const count = Math.min(lv.max, w.icons), total = count * sw + (count - 1) * w.spacing;
    const b = box(W, H, k, w, total * k, shh * k);
    for (let i = 0; i < count; i++) slotParts(sh, k, lv.slots[i], b.x + i * (sw + w.spacing) * k, b.y, sw, shh, parts);
    return { kind: "lives", art: true, k: k, mode: "row", parts: parts, rect: { x: b.x, y: b.y, w: total * k, h: shh * k } };
  };

  const ctxIn = function () {
    if (typeof ctx.save === "function") ctx.save(); // @hud-save
    if (typeof ctx.setTransform === "function") ctx.setTransform(1, 0, 0, 1, 0, 0); // @hud-xform
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    ctx.imageSmoothingEnabled = false; // @hud-smooth
  };
  const ctxOut = function () { if (typeof ctx.restore === "function") ctx.restore(); }; // @hud-restore
  const paint = function (plan) {
    if (!plan) return;
    plan.parts.forEach(function (q) {
      if (q.img) {
        ctx.globalAlpha = q.alpha;
        ctx.drawImage(q.img, q.f.x, q.f.y, q.f.w, q.f.h, q.dx, q.dy, q.dw, q.dh);
        ctx.globalAlpha = 1;
      } else {
        ctx.font = "bold " + q.px + "px " + family; ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.lineJoin = "round"; ctx.lineWidth = q.lw * 2; ctx.strokeStyle = q.line; ctx.fillStyle = q.fill;
        if (typeof ctx.strokeText === "function") ctx.strokeText(q.text, q.x, q.y); // @hud-outline
        ctx.fillText(q.text, q.x, q.y);
      }
    });
  };

  const api = {
    load: function (png, json, opts) {
      if (typeof png !== "string" || !png) hudFail("load(png, json) needs the PNG path");
      if (json !== undefined && json !== null && typeof json !== "string" && !hObj(json)) hudFail("json must be a path or a frame object");
      if (opts !== undefined && !hObj(opts)) hudFail("load options must be an object");
      const name = (opts && opts.name) || hudSheetName(png);
      if (typeof name !== "string" || !name) hudFail("sheet name must be a non-empty string");
      const token = ++tokens, jsonUrl = json || png.split(/[?#]/)[0].replace(/\.png$/i, "") + ".json"; // @hud-audit-url: "a.png?v=2" finds "a.json"
      return Promise.all([Promise.resolve().then(function () { return loadImage(png); }), Promise.resolve().then(function () { return hObj(json) ? json : loadJSON(jsonUrl); })]).then(function (r) {
        let sheet;
        try { sheet = hudReadSheet(r[1], r[0]); } catch (e) { throw new Error("sheet \"" + name + "\": " + (typeof e === "string" ? e : e && e.message)); }
        if ((loadToken.get(name) || 0) > token) return { name: name, superseded: true, frames: sheet.frames.length };
        loadToken.set(name, token);
        sheets.set(name, sheet);
        return { name: name, superseded: false, frames: sheet.frames.length, digits: !!sheet.digits, clips: Object.keys(sheet.clips) };
      }).catch(function (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        err.code = "hud-load-failed";
        report("load-failed", "sheet \"" + name + "\" failed to load: " + err.message, { sheet: name });
        throw err;
      });
    },
    score: function (opts) { scoreW = widget("score", opts, "top-left"); return api; },
    lives: function (opts) { livesW = widget("lives", opts, "top-right"); return api; },
    setScore: function (v) {
      v = scoreOf(v);
      if (!scoreW) report("no-score-widget", "setScore before hud.score(): the value is kept and shown once the score is placed");
      const cur = sc.counting ? sc.cont : sc.target;
      if (v === sc.target) return api; // @hud-same
      if (v <= cur) { // a drop: snap, nothing counts down, nothing pops
        sc.target = v; sc.cont = v; sc.counting = false; pop.on = false; // @hud-down
        return api;
      }
      sc.from = cur; sc.target = v; sc.t = 0; // @hud-mid
      sc.dur = Math.min(HUD_DEFAULTS.countMax, (v - cur) / HUD_DEFAULTS.countRate); // @hud-dur
      sc.counting = true;
      startPop();
      return api;
    },
    addScore: function (d) { if (typeof d !== "number" || d !== d) hudFail("addScore needs a number"); return api.setScore(sc.target + d); },
    setLives: function (v) {
      v = livesOf(v);
      if (v > lv.max) growSlots(v);
      lv.slots.forEach(function (s, i) {
        const want = i < v; // @hud-want
        if (want && (s.st === "empty" || s.st === "losing")) { s.st = "gaining"; s.t = 0; }
        else if (!want && (s.st === "full" || s.st === "gaining")) { s.st = "losing"; s.t = 0; }
      });
      lv.n = v;
      return api;
    },
    update: function (dt) { advance(cleanDt(dt)); return api; },
    draw: function (size) {
      const z = readSize(size);
      if (!scoreW && !livesW) return api;
      ctxIn();
      try {
        paint(planScore(z.W, z.H));
        paint(planLives(z.W, z.H));
      } finally { ctxOut(); }
      return api;
    },
    layout: function (size) {
      const z = readSize(size);
      let a, b;
      ctxIn();
      try { a = planScore(z.W, z.H); b = planLives(z.W, z.H); } finally { ctxOut(); }
      const info = function (p) { return p ? { art: p.art, mode: p.mode || null, scale: p.k, rect: p.rect ? Object.assign({}, p.rect) : (p.parts[0] && p.parts[0].rect) || null, parts: p.parts.length } : null; };
      return { width: z.W, height: z.H, score: info(a), lives: info(b) };
    },
    remove: function (which) {
      if (which === "score" && scoreW) { scoreW = null; return true; }
      if (which === "lives" && livesW) { livesW = null; return true; }
      return false;
    },
    state: function () {
      return { score: sc.target, shown: shownScore(), counting: sc.counting, popScale: popScale(), lives: lv.n, max: lv.max, slots: lv.slots.map(function (s) { return s.st; }), sheets: Array.from(sheets.keys()) };
    },
    problems: function () { return problems.map(function (p) { return Object.assign({}, p); }); },
    has: function (name) { return sheets.has(name); }
  };

  function widget(kind, opts, anchor) {
    if (opts !== undefined && !hObj(opts)) hudFail(kind + "(options) must be an object");
    const q = opts || {}, w = { kind: kind, sheet: "", anchor: anchor, margin: HUD_DEFAULTS.margin, spacing: HUD_DEFAULTS.spacing, pad: 0, icons: HUD_DEFAULTS.icons };
    const known = { sheet: 1, anchor: 1, value: 1, max: 1, pad: 1, spacing: 1, margin: 1, scale: 1, size: 1, color: 1, outline: 1, icons: 1 };
    Object.keys(q).forEach(function (key) { if (!known[key]) report("unknown-option", kind + "() ignores the option \"" + key + "\""); });
    if (q.sheet !== undefined) { if (typeof q.sheet !== "string") hudFail("sheet must be a sheet name"); w.sheet = q.sheet; }
    if (q.anchor !== undefined) w.anchor = hudAnchor(q.anchor);
    if (q.margin !== undefined) { if (!(hNum(q.margin) && q.margin >= 0)) hudFail("margin must be a number >= 0"); w.margin = q.margin; }
    if (q.spacing !== undefined) { if (!hNum(q.spacing)) hudFail("spacing must be a number"); w.spacing = q.spacing; }
    if (q.scale !== undefined) { if (!(hNum(q.scale) && q.scale > 0)) hudFail("scale must be a number above 0"); w.scale = q.scale; }
    if (q.size !== undefined) { if (!(hNum(q.size) && q.size > 0)) hudFail("size must be a number above 0"); w.size = q.size; }
    if (q.color !== undefined) { if (typeof q.color !== "string") hudFail("color must be a CSS colour string"); w.color = q.color; }
    if (q.outline !== undefined) { if (typeof q.outline !== "string") hudFail("outline must be a CSS colour string"); w.outline = q.outline; }
    if (kind === "score") {
      if (q.pad !== undefined) { if (!(Number.isInteger(q.pad) && q.pad >= 0 && q.pad <= HUD_DEFAULTS.maxPad)) hudFail("pad must be a whole number from 0 to " + HUD_DEFAULTS.maxPad); w.pad = q.pad; }
      if (q.value !== undefined) { const v = scoreOf(q.value); sc.target = v; sc.cont = v; sc.counting = false; pop.on = false; } // @hud-init
    } else {
      if (q.icons !== undefined) { if (!(Number.isInteger(q.icons) && q.icons >= 1 && q.icons <= HUD_DEFAULTS.maxLives)) hudFail("icons must be a whole number from 1 to " + HUD_DEFAULTS.maxLives); w.icons = q.icons; }
      if (q.max !== undefined && !(Number.isInteger(q.max) && q.max >= 1 && q.max <= HUD_DEFAULTS.maxLives)) hudFail("max must be a whole number from 1 to " + HUD_DEFAULTS.maxLives);
      if (q.value !== undefined) resetLives(livesOf(q.value), q.max !== undefined ? q.max : livesOf(q.value));
      else if (q.max !== undefined) { const m = Math.max(q.max, lv.n); growSlots(m); lv.slots.length = m; lv.max = m; }
    }
    return w;
  }
  return api;
}

export const create = createUI;
export default { parse: parse, parseMenu: parseMenu, parseHud: parseHud, createUI: createUI, create: create, createHud: createHud, VERSION: VERSION, NAME: NAME };
