// UI System v3.1 (0.3.1-proposed): panel, inspector and toast models on top of the sealed UI System v3.
// Layered like v3 on v2: ui-system.js (v2) and ui-system-v3.js (v3) are carried byte for byte; this file re-exports all of v3 and adds
// plain-data models that render to the markup Forget the Kingdom writes today: panel tabs, inspector card, resource chips, a toast timer,
// a dirty flag and a hover-hold inspector controller. No DOM access except renderDom(root, model) on a root the host passes in.
// No clock, no randomness: every timer is driven by the dt / tick the host passes. Fixed explicit escape rules (see ESCAPE_MODES).
export * from "./ui-system-v3.js";
import { fnv1a, stableJSON } from "./ui-system-v3.js";

export const V31_NAME = "UI System v3.1";
export const V31_VERSION = "0.3.1-proposed";
// Escape modes. "user" (default, FTK today): plain strings are the host's own game text and go out verbatim; only fields wrapped in user(...)
// are escaped. "all": every string is escaped. "none": nothing is escaped (host pre-escapes). In every mode except "none" a single quote in
// an attribute value is written as &#39; so a value can never close the single-quoted attribute, and attribute names are validated.
export const ESCAPE_MODES = Object.freeze(["user", "all", "none"]);
export const PANEL_ITEM_KINDS = Object.freeze(["heading", "row", "bar", "note", "entry", "deed", "rec"]);
export const TOAST_DEFAULTS = Object.freeze({ seconds: 3.2, mode: "replace", maxQueue: 8 });
export const INSPECTOR_DEFAULTS = Object.freeze({ everyTicks: 10, closeTitle: "Close" });

export function escapeText(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
export function escapeAttr(s) { return escapeText(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
export function user(s) { return Object.freeze({ user: s == null ? "" : String(s) }); }

function u31mode(o) { const m = o && o.escape; return ESCAPE_MODES.indexOf(m) >= 0 ? m : "user"; }
// ctx: 0 element text, 1 single-quoted attribute value, 2 double-quoted attribute value
function u31txt(v, mode, ctx) {
  if (v == null) return "";
  if (Array.isArray(v)) { let s = ""; for (let i = 0; i < v.length; i++) s += u31txt(v[i], mode, ctx); return s; }
  if (typeof v === "object") {
    if (typeof v.user === "string") return mode === "none" ? v.user : ctx ? escapeAttr(v.user) : escapeText(v.user);
    return "";
  }
  const s = String(v);
  if (mode === "none") return s;
  if (mode === "all") return ctx ? escapeAttr(s) : escapeText(s);
  return ctx === 1 ? s.replace(/'/g, "&#39;") : ctx === 2 ? s.replace(/"/g, "&quot;") : s;
}
const u31name = (n) => (typeof n === "string" && /^[a-z][a-z0-9-]*$/.test(n) ? n : null);
const u31num = (n) => (typeof n === "number" && isFinite(n) ? String(n) : "0");
const u31color = (c) => (typeof c === "string" && /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20})$/.test(c) ? c : "");
function u31dataAttrs(data, mode) {
  let s = "";
  if (!data || typeof data !== "object") return s;
  for (const k of Object.keys(data)) {
    const n = u31name(k); if (!n) continue;
    const v = data[k];
    const val = v !== null && typeof v === "object" && typeof v.user !== "string" ? JSON.stringify(v).replace(/&/g, "&amp;").replace(/'/g, "&#39;") : u31txt(v, mode, 1);
    s += " data-" + n + "='" + val + "'";
  }
  return s;
}
function u31button(b, mode) {
  if (!b || typeof b !== "object") return "";
  const dis = b.disabled ? " disabled" + (b.why != null && b.why !== "" ? " title='" + u31txt(b.why, mode, 1) + "'" : "") : "";
  return "<button" + u31dataAttrs(b.data, mode) + " " + dis.replace(/^ /, "") + ">" + u31txt(b.label, mode, 0) + "</button>";
}

// ---- item builders (plain objects; the model is JSON-safe)
export const ITEM = Object.freeze({
  heading: (text) => ({ kind: "heading", text }),
  row: (label, value, small) => (small === undefined ? { kind: "row", label, value } : { kind: "row", label, small }),
  bar: (pct, color) => ({ kind: "bar", pct, color }),
  note: (text) => ({ kind: "note", text }),
  entry: (when, text, kindText) => ({ kind: "entry", when, text, tag: kindText }),
  deed: (done, text, small) => ({ kind: "deed", done: !!done, text, small }),
  rec: (title, button, detail) => ({ kind: "rec", title, detail, button })
});

export function itemHtml(it, opts) {
  const mode = u31mode(opts); if (!it || typeof it !== "object") return "";
  const T = (v) => u31txt(v, mode, 0);
  switch (it.kind) {
    case "heading": return "<h3>" + T(it.text) + "</h3>";
    case "row": return "<div class='row'><span>" + T(it.label) + "</span>" + (it.small !== undefined ? "<small>" + T(it.small) + "</small>" : "<b>" + T(it.value) + "</b>") + "</div>";
    case "bar": { const c = u31color(it.color); return "<div class='bar'><b style='width:" + u31num(it.pct) + "%" + (c ? ";background:" + c : "") + "'></b></div>"; }
    case "note": return "<small>" + T(it.text) + "</small>";
    case "entry": return "<div class='j'><em>" + T(it.when) + (it.tag !== undefined && it.tag !== null ? " \u00b7 " + T(it.tag) : "") + "</em><br>" + T(it.text) + "</div>";
    case "deed": return "<div class='deed " + (it.done ? "done" : "") + "'>" + (it.done ? "\u2726 " : "\u25cb ") + T(it.text) + (it.small !== undefined && it.small !== null && it.small !== "" ? " <small>" + T(it.small) + "</small>" : "") + "</div>";
    case "rec": return "<div class='rec'>" + (it.detail !== undefined && it.detail !== null ? "<div><b>" + T(it.title) + "</b><br><small>" + T(it.detail) + "</small></div>" : "<span>" + T(it.title) + "</span>") + u31button(it.button, mode) + "</div>";
    default: return "";
  }
}
export function panelBodyHtml(items, opts) { let s = ""; if (!Array.isArray(items)) return s; for (let i = 0; i < items.length; i++) s += itemHtml(items[i], opts); return s; }
export function panelTab(model, id) { const t = model && Array.isArray(model.tabs) ? model.tabs : []; for (let i = 0; i < t.length; i++) if (t[i] && t[i].id === id) return t[i]; return null; }
export function panelHtml(model, opts) { const t = panelTab(model, model && model.active); return t ? panelBodyHtml(t.items, opts) : ""; }
export function tabsHtml(model, opts) {
  const mode = u31mode(opts), tabs = model && Array.isArray(model.tabs) ? model.tabs : []; let s = "";
  for (const t of tabs) { if (!t) continue; s += "<button data-tab=\"" + u31txt(t.id, mode, 2) + "\"" + (t.id === model.active ? " class=\"on\"" : "") + ">" + u31txt(t.label, mode, 0) + "</button>"; }
  return s;
}
export function chipsHtml(items, opts) {
  const mode = u31mode(opts), pre = opts && typeof opts.idPrefix === "string" ? opts.idPrefix : "r-"; let s = "";
  for (const c of Array.isArray(items) ? items : []) { if (!c) continue;
    const col = u31color(c.color);
    s += "<span class=\"chip\" id=\"" + u31txt([pre, c.id], mode, 2) + "\" title=\"" + u31txt(c.title, mode, 2) + "\"><i style=\"background:" + col + "\"></i><span>" + u31txt(c.short, mode, 0) + "</span> <b>" + u31txt(c.value === undefined ? 0 : c.value, mode, 0) + "</b></span>";
  }
  return s;
}
export function inspectorHtml(model, opts) {
  const mode = u31mode(opts); if (!model || typeof model !== "object") return "";
  const T = (v) => u31txt(v, mode, 0);
  const closeTitle = opts && typeof opts.closeTitle === "string" ? opts.closeTitle : INSPECTOR_DEFAULTS.closeTitle;
  let h = model.close === false ? "" : "<button class='x' title='" + u31txt(closeTitle, mode, 1) + "'>\u00d7</button>";
  h += "<h4>" + T(model.title) + (model.badge !== undefined && model.badge !== null && model.badge !== "" ? " <span class='badge'>" + T(model.badge) + "</span>" : "") + "</h4>";
  for (const ln of Array.isArray(model.lines) ? model.lines : []) h += ln && typeof ln === "object" && !Array.isArray(ln) && ln.small !== undefined ? "<div><small>" + T(ln.small) + "</small></div>" : "<div>" + T(ln) + "</div>";
  const acts = Array.isArray(model.actions) ? model.actions : [];
  if (acts.length) {
    h += "<div class='acts'>";
    for (const a of acts) { if (!a) continue; const d = Object.assign({}, a.data); if (a.order !== undefined) d.order = a.order; if (a.tabOpen !== undefined) d["tab-open"] = a.tabOpen; h += "<button" + u31dataAttrs(d, mode) + ">" + T(a.label) + "</button>"; }
    h += "</div>";
  }
  return h;
}
export function inspectorKey(model) { return model && typeof model === "object" ? (typeof model.key === "string" ? model.key : "") : ""; }

// ---- toast queue on a dt timer. Real seconds: the game speed (1x/2x/4x) and pause are not inputs here by design.
export function createToasts(options) {
  const o = Object.assign({}, TOAST_DEFAULTS, options), cap = Math.max(0, Math.floor(o.maxQueue));
  let cur = null, t = 0, q = [];
  const api = {
    options: o,
    push(text) {
      const s = text == null ? "" : String(text);
      if (o.mode === "queue" && cur !== null) { q.push(s); while (q.length > cap) q.shift(); return api; }
      cur = s; t = o.seconds; q = []; return api;
    },
    tick(dt) {
      if (typeof dt !== "number" || !(dt > 0) || !isFinite(dt)) return api.state();
      if (cur !== null && t > 0 && (t -= dt) <= 0) { if (q.length) { cur = q.shift(); t = o.seconds + t; } else { cur = null; t = 0; } }
      return api.state();
    },
    clear() { cur = null; t = 0; q = []; return api; },
    state() { return { text: cur, visible: cur !== null, remaining: t, queued: q.length }; },
    snapshot() { return { cur: cur, t: t, q: q.slice() }; },
    restore(s) { cur = s && typeof s.cur === "string" ? s.cur : null; t = s && typeof s.t === "number" ? s.t : 0; q = s && Array.isArray(s.q) ? s.q.slice() : []; return api; },
    hash() { return fnv1a(stableJSON(api.snapshot())); }
  };
  return api;
}

// ---- dirty flags: render only when something changed AND the target is open; closed targets stay dirty until opened.
export function createDirty(options) {
  const flags = {}, last = {}; for (const k of (options && options.dirty) || []) flags[k] = true;
  const api = {
    mark(key) { flags[key === undefined ? "panel" : key] = true; return api; },
    isDirty(key) { return !!flags[key === undefined ? "panel" : key]; },
    consume(key, gate) { const k = key === undefined ? "panel" : key, open = !gate || gate.open !== false; if (flags[k] && open) { flags[k] = false; return true; } return false; },
    watch(name, value, key) { const same = Object.prototype.hasOwnProperty.call(last, name) && last[name] === value; last[name] = value; if (!same) api.mark(key); return !same; },
    snapshot() { return { flags: Object.assign({}, flags), last: Object.assign({}, last) }; },
    restore(s) { for (const k of Object.keys(flags)) delete flags[k]; for (const k of Object.keys(last)) delete last[k]; if (s) { Object.assign(flags, s.flags); Object.assign(last, s.last); } return api; },
    hash() { return fnv1a(stableJSON(api.snapshot())); }
  };
  return api;
}

// ---- inspector controller: refresh on a tick cadence, but never re-render the same card while the pointer is over it.
export function createInspector(options) {
  const o = Object.assign({}, INSPECTOR_DEFAULTS, options); let key = null, open = false;
  const every = Math.max(1, Math.floor(o.everyTicks));
  const api = {
    options: o,
    open(model) { if (!model) return api.close(); key = inspectorKey(model); open = true; return { render: true, hide: false, html: inspectorHtml(model, o), key: key, reason: "open" }; },
    update(model, ctx) {
      const c = ctx || {};
      if (!model) { open = false; return { render: false, hide: true, html: "", key: key, reason: "none" }; }
      if (!c.full && !(typeof c.tick === "number" && c.tick % every === 0)) return { render: false, hide: false, html: "", key: key, reason: "cadence" };
      const k = inspectorKey(model);
      if (!c.full && key === k && c.hovered) return { render: false, hide: false, html: "", key: key, reason: "hover-hold" };
      key = k; open = true; return { render: true, hide: false, html: inspectorHtml(model, o), key: key, reason: c.full ? "full" : "refresh" };
    },
    close() { open = false; return { render: false, hide: true, html: "", key: key, reason: "close" }; },
    state() { return { key: key, open: open }; },
    snapshot() { return { key: key, open: open }; },
    restore(s) { key = s && typeof s.key === "string" ? s.key : null; open = !!(s && s.open); return api; },
    hash() { return fnv1a(stableJSON(api.snapshot())); }
  };
  return api;
}

// ---- optional DOM adapter. root is any element-like object the host passes in; nothing global is touched.
export function renderDom(root, model, opts) {
  if (!root || typeof root !== "object" || !model || typeof model !== "object") return false;
  switch (model.type) {
    case "panel": root.innerHTML = panelHtml(model, opts); return true;
    case "tabs": root.innerHTML = tabsHtml(model, opts); return true;
    case "chips": root.innerHTML = chipsHtml(model.items, opts); return true;
    case "inspector": { root.innerHTML = inspectorHtml(model, opts); if (root.dataset) root.dataset.k = inspectorKey(model); if (root.style) root.style.display = "block"; return true; }
    case "toast": { const s = typeof model.text === "string" ? model.text : ""; if (model.visible) root.textContent = s; /* FTK leaves the old text in the hidden element */ if (root.style) root.style.display = model.visible ? "block" : "none"; return true; }
    default: return false;
  }
}
export function syncText(el, text) { if (!el || typeof el !== "object") return false; const s = String(text); if (el.textContent !== s) { el.textContent = s; return true; } return false; }

export default { V31_VERSION, user, escapeText, escapeAttr, ITEM, itemHtml, panelHtml, panelBodyHtml, panelTab, tabsHtml, chipsHtml, inspectorHtml, inspectorKey, createToasts, createDirty, createInspector, renderDom, syncText, ESCAPE_MODES };
