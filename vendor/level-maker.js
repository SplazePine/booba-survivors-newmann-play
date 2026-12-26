// Level Maker v1 (`0.1.0-proposed`) — Living Levels / instant levels. Generic Node file brick. Status PROPOSED (not DONE).
// Words -> a plug-in writer drafts level JSON (default: the built-in offline phrase reader) -> every part is checked against the
// host's `parts` (unknown parts are refused with a plain-English problem, never swapped for a real one) -> each wave formation is
// read by the sealed Level Format v1 -> a deterministic bot plays the level through the host's `sim` and the sealed Replay System v1
// (its run is an RP1 code that must play back identically) -> difficulty 1..10 -> a schematic preview PNG -> keep() only on a human say-so.
// Imports only node:fs, node:path, node:zlib and byte-identical pinned copies of Level Format v1, Replay System v1, Input System v1.
// No network, no AI service, no Math.random, no clock. CPU only, $0.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createLevel } from "./level-format.js";
import { createReplay, mulberry32, inspect as inspectCode } from "./replay-system.js";
import { createInput } from "./input-system.js";

export const NAME = "LevelMaker";
export const VERSION = "0.1.0-proposed";
export const FORMAT = "level-maker/1";
export const DEFAULTS = Object.freeze({ seed: 7, maxAttempts: 8, hz: 60, length: "medium" });
export const LIMITS = Object.freeze({ waves: 20, gridW: 12, gridH: 6, perWave: 48, barrierW: 64, barrierH: 8, description: 2000, note: 500, attempts: 99, fireflies: 64 });
export const LENGTHS = Object.freeze(dict({ short: Object.freeze({ cap: 90, target: 60 }), medium: Object.freeze({ cap: 150, target: 120 }), long: Object.freeze({ cap: 240, target: 200 }) }));
export const PROFILES = Object.freeze({
  pro: Object.freeze({ delay: 0, aim: 0, trials: 1 }),
  average: Object.freeze({ delay: 6, aim: 10, trials: 3 }),
  rookie: Object.freeze({ delay: 14, aim: 20, trials: 3 }),
});
export const DIFFICULTY = Object.freeze({ pro: 0.15, average: 0.35, rookie: 0.5, bots: 0.6, pressure: 0.4, pressureScale: 60 });
const DT = 1 / 60;
const PAD_SPEC = "action left ArrowLeft\naction right ArrowRight\naction fire Space\naxis x left right\n";

export class LevelMakerError extends Error {
  constructor(code, message, details) { super(message); this.name = "LevelMakerError"; this.code = code; if (details !== undefined) this.details = details; }
}
const te = (m) => { throw new TypeError(m); };
const lme = (c, m, d) => { throw new LevelMakerError(c, m, d); };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// audit X5: every name lookup table has no prototype, so "constructor", "toString" or "__proto__" are never read as parts or words.
function dict(o) { return Object.assign(Object.create(null), o); }
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
function deepFreeze(v) { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) deepFreeze(v[k]); } return v; }
export function hash32(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
export const attemptSeed = (seed, name, attempt) => hash32(seed + ":" + name + ":" + attempt);
const listOf = (names) => names.length ? names.join(", ") : "(none)";
const plural = (w, n) => (n === 1 ? w : /(s|x|z|ch|sh)$/.test(w) ? w + "es" : w + "s");
const r1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- lighting presets (Lighting System v1 call arguments)
export const LIGHT_PRESETS = deepFreeze({
  sunset: { ambient: ["#ff8c5a", 0.35], godRays: { corner: "top-left", color: "#ffc070", sway: 0.4 }, fireflies: 12 },
  dusk: { ambient: ["#0a1220", 0.45], godRays: { corner: "top-left", color: "#ffe7a0", sway: 0.4 }, fireflies: 18 },
  night: { ambient: ["#050a18", 0.7], godRays: null, fireflies: 24 },
  dawn: { ambient: ["#ffd8b0", 0.2], godRays: { corner: "top-right", color: "#fff0c0", sway: 0.3 }, fireflies: 0 },
  day: { ambient: null, godRays: null, fireflies: 0 },
});
const firefliesOf = (L, p) => (L.fireflies === undefined ? (p ? p.fireflies || 0 : 0) : L.fireflies === true ? ((p && p.fireflies) || 12) : L.fireflies === false ? 0 : L.fireflies);
/** Feed a level's lighting into a Lighting System v1 instance (ambient, fireflies, godRays). Returns the calls made. */
export function applyLighting(lights, level, parts, box) {
  if (!isObj(lights)) te("applyLighting needs a Lighting System instance");
  const calls = [];
  const L = level && level.lighting;
  if (!L || !L.preset) return calls;
  const p = parts && parts.lights && parts.lights[L.preset];
  if (!p) return calls;
  const b = box || { x: 0, y: 0, w: 512, h: 480 };
  if (p.ambient) { lights.ambient(p.ambient[0], p.ambient[1]); calls.push(["ambient", p.ambient[0], p.ambient[1]]); }
  else { lights.ambient(null); calls.push(["ambient", null]); } // audit X1: a day level after a night level must lift the old dusk
  const ff = firefliesOf(L, p);
  if (ff > 0) { const o = { x: b.x, y: b.y, w: b.w, h: Math.round(b.h * 0.6), count: ff }; lights.fireflies(o); calls.push(["fireflies", o]); }
  if (p.godRays) { lights.godRays({ ...p.godRays }); calls.push(["godRays", { ...p.godRays }]); }
  return calls;
}

// ---------------------------------------------------------------- parts
const NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;
export function readParts(p) {
  if (isObj(p) && Object.isFrozen(p) && p.__levelMakerParts === true) return p;
  if (!isObj(p)) te("parts must be an object: { critters, moves, lights, scenery, barriers, hud }");
  const out = { critters: dict({}), moves: dict({}), lights: dict({}), scenery: dict({}), barriers: dict({}), hud: [] };
  const named = (kind, v, need) => {
    if (v === undefined || v === null) { if (need) te("parts." + kind + " is required"); return dict({}); }
    const o = dict({});
    if (Array.isArray(v)) { for (const n of v) { if (typeof n !== "string" || !NAME_RE.test(n)) te("parts." + kind + " names must be lower-case words"); o[n] = {}; } }
    else if (isObj(v)) { for (const n of Object.keys(v)) { if (!NAME_RE.test(n)) te("parts." + kind + " names must be lower-case words (got " + JSON.stringify(n) + ")"); if (v[n] !== null && v[n] !== undefined && !isObj(v[n])) te("parts." + kind + "." + n + " must be an object"); o[n] = clone(v[n] || {}); } }
    else te("parts." + kind + " must be an object or an array of names");
    if (need && !Object.keys(o).length) te("parts." + kind + " needs at least one entry");
    return o;
  };
  out.critters = named("critters", p.critters, true);
  if (out.critters.empty) te("\"empty\" is reserved (the blank formation cell) and cannot be a critter");
  out.moves = named("moves", p.moves, true);
  out.lights = named("lights", p.lights, false);
  out.scenery = named("scenery", p.scenery, false);
  out.barriers = named("barriers", p.barriers, false);
  if (p.hud !== undefined) { if (!Array.isArray(p.hud) || p.hud.some((h) => typeof h !== "string" || !NAME_RE.test(h))) te("parts.hud must be an array of lower-case names"); out.hud = p.hud.slice(); }
  for (const k of Object.keys(p)) if (!(k in out) && k !== "__levelMakerParts") te("parts has an unknown kind " + JSON.stringify(k) + " (kinds: critters, moves, lights, scenery, barriers, hud)");
  Object.defineProperty(out, "__levelMakerParts", { value: true, enumerable: false });
  return deepFreeze(out);
}

// ---------------------------------------------------------------- level schema + validation
export const SCHEMA = [
  "Level Maker level JSON (format \"level-maker/1\"). Fields (no others):",
  "  format: \"level-maker/1\"   name: string   description: string   seed: whole number (replay seed, default 7)",
  "  length: \"short\" | \"medium\" | \"long\"   scenery: a parts.scenery name or null",
  "  lighting: null or { preset: a parts.lights name, fireflies?: 0..64 or true/false }",
  "  hud: array of parts.hud names   barriers: null or { text, legend } (Level Format v1 grid of parts.barriers names, \"empty\")",
  "  waves: 1..20 of { formation: { text, legend }, move: a parts.moves name, speed: 0.25..4, fire: 0..4, note?: string }",
  "  formation.text is a Level Format v1 text picture: one character per critter slot (at most 12 wide, 6 tall);",
  "  formation.legend maps each character to a parts.critters name or \"empty\", e.g. { \"M\": \"monkey\", \".\": \"empty\" }.",
].join("\n");
const TOP_KEYS = ["format", "name", "description", "seed", "length", "scenery", "lighting", "hud", "barriers", "waves"];
const WAVE_KEYS = ["formation", "move", "speed", "fire", "note"];

function gridOf(f, where, add, cellNames, kindLabel, maxW, maxH) {
  if (!isObj(f) || typeof f.text !== "string" || !isObj(f.legend)) { add("bad-grid", where, where + " needs { text, legend }: a Level Format v1 text picture and its legend."); return null; }
  for (const k of Object.keys(f)) if (k !== "text" && k !== "legend") add("unknown-field", where, where + " has a field " + JSON.stringify(k) + " that Level Maker doesn't know (only text and legend).");
  let lv;
  try { lv = createLevel(f.text, f.legend); }
  catch (e) { add("bad-grid", where, where + " can't be read by Level Format v1: " + e.message + (e.code ? " (" + e.code + ")" : "") + "."); return null; }
  let ok = true;
  for (const n of lv.names()) if (n !== "empty" && !(n in cellNames)) { ok = false; add("unknown-part", where, where + " uses " + JSON.stringify(n) + ", which isn't in parts." + kindLabel + ". Real " + kindLabel + ": " + listOf(Object.keys(cellNames)) + ". Use one of those (or \"empty\"), or add " + n + " to parts first."); }
  if (lv.width > maxW || lv.height > maxH) { ok = false; add("too-big", where, where + " is " + lv.width + " wide and " + lv.height + " tall; the most is " + maxW + " wide and " + maxH + " tall."); }
  return ok ? lv : null;
}
const waveCount = (lv, critters) => { let n = 0; lv.each((nm) => { if (nm in critters) n++; }); return n; };

/** Check a level draft against the parts list. Returns { level (normalized, frozen) | null, issues, warnings }. Never throws on bad drafts. */
export function validateLevel(raw, partsIn, opt) {
  const parts = readParts(partsIn);
  const o = opt || {};
  const issues = [], warnings = [];
  const add = (code, where, message) => issues.push({ code, where, message });
  if (!isObj(raw)) { add("not-a-level", "level", "The writer gave me " + (raw === null ? "null" : Array.isArray(raw) ? "a list" : typeof raw) + ", not a level object. Return one JSON object with a waves list."); return { level: null, issues, warnings }; }
  for (const k of Object.keys(raw)) if (!TOP_KEYS.includes(k)) add("unknown-field", k, "The level has a field " + JSON.stringify(k) + " that Level Maker doesn't know. Fields: " + TOP_KEYS.join(", ") + ".");
  const L = {};
  if (raw.format !== undefined && raw.format !== FORMAT) add("bad-format", "format", "format must be " + JSON.stringify(FORMAT) + ", not " + JSON.stringify(raw.format) + ".");
  L.format = FORMAT;
  L.name = o.name || (typeof raw.name === "string" ? raw.name : "level");
  if (raw.name !== undefined && raw.name !== L.name) warnings.push({ code: "name", where: "name", message: "The writer named it " + JSON.stringify(raw.name) + "; it is saved as " + JSON.stringify(L.name) + " (the make() name)." });
  L.description = typeof raw.description === "string" ? raw.description : (o.description || "");
  const sd = raw.seed === undefined ? (o.seed === undefined ? DEFAULTS.seed : o.seed) : raw.seed;
  if (!(Number.isInteger(sd) && sd >= 0 && sd <= 0xffffffff)) add("bad-seed", "seed", "seed must be a whole number from 0 to 4294967295, not " + JSON.stringify(raw.seed) + ".");
  L.seed = Number.isInteger(sd) ? sd >>> 0 : DEFAULTS.seed;
  L.length = raw.length === undefined ? DEFAULTS.length : raw.length;
  if (!(L.length in LENGTHS)) { add("bad-length", "length", "length must be short, medium or long, not " + JSON.stringify(raw.length) + "."); L.length = DEFAULTS.length; }
  L.scenery = raw.scenery === undefined ? null : raw.scenery;
  if (L.scenery !== null) {
    if (typeof L.scenery !== "string") add("bad-scenery", "scenery", "scenery must be a name or null.");
    else if (!(L.scenery in parts.scenery)) add("unknown-part", "scenery", "Scenery " + JSON.stringify(L.scenery) + " isn't in parts.scenery. Real scenery: " + listOf(Object.keys(parts.scenery)) + ".");
  }
  L.lighting = raw.lighting === undefined ? null : clone(raw.lighting);
  if (L.lighting !== null) {
    if (!isObj(L.lighting)) add("bad-lighting", "lighting", "lighting must be { preset, fireflies? } or null.");
    else {
      for (const k of Object.keys(L.lighting)) if (k !== "preset" && k !== "fireflies") add("unknown-field", "lighting." + k, "lighting has a field " + JSON.stringify(k) + " that Level Maker doesn't know (only preset and fireflies).");
      const pr = L.lighting.preset;
      if (typeof pr !== "string") add("bad-lighting", "lighting.preset", "lighting.preset must be a light name.");
      else if (!(pr in parts.lights)) add("unknown-part", "lighting.preset", "Lighting " + JSON.stringify(pr) + " isn't in parts.lights. Real lights: " + listOf(Object.keys(parts.lights)) + ".");
      const ff = L.lighting.fireflies;
      if (ff !== undefined && typeof ff !== "boolean" && !(Number.isInteger(ff) && ff >= 0 && ff <= LIMITS.fireflies)) add("bad-lighting", "lighting.fireflies", "lighting.fireflies must be true, false or a whole number 0.." + LIMITS.fireflies + ".");
    }
  }
  L.hud = raw.hud === undefined ? parts.hud.slice() : clone(raw.hud);
  if (!Array.isArray(L.hud)) { add("bad-hud", "hud", "hud must be a list of HUD names."); L.hud = []; }
  else for (const h of L.hud) if (!parts.hud.includes(h)) add("unknown-part", "hud", "HUD item " + JSON.stringify(h) + " isn't in parts.hud. Real HUD items: " + listOf(parts.hud) + ".");
  L.barriers = raw.barriers === undefined ? null : clone(raw.barriers);
  if (L.barriers !== null) gridOf(L.barriers, "barriers", add, parts.barriers, "barriers", LIMITS.barrierW, LIMITS.barrierH);
  L.waves = [];
  if (!Array.isArray(raw.waves) || !raw.waves.length) add("no-waves", "waves", "The level has no waves. Give it a waves list with 1 to " + LIMITS.waves + " waves.");
  else if (raw.waves.length > LIMITS.waves) add("too-many-waves", "waves", "The level has " + raw.waves.length + " waves; the most is " + LIMITS.waves + ".");
  else raw.waves.forEach((w, i) => {
    const where = "Wave " + (i + 1);
    if (!isObj(w)) { add("bad-wave", where, where + " must be an object."); return; }
    for (const k of Object.keys(w)) if (!WAVE_KEYS.includes(k)) add("unknown-field", where, where + " has a field " + JSON.stringify(k) + " that Level Maker doesn't know. Wave fields: " + WAVE_KEYS.join(", ") + ".");
    const W = { formation: clone(w.formation), move: w.move === undefined ? ("march" in parts.moves ? "march" : Object.keys(parts.moves)[0]) : w.move, speed: w.speed === undefined ? 1 : w.speed, fire: w.fire === undefined ? 1 : w.fire };
    if (typeof w.note === "string") W.note = w.note;
    const lv = gridOf(W.formation, where + "'s formation", add, parts.critters, "critters", LIMITS.gridW, LIMITS.gridH);
    if (lv && waveCount(lv, parts.critters) === 0) add("empty-wave", where, where + " has no critters in its formation.");
    if (typeof W.move !== "string" || !(W.move in parts.moves)) add("unknown-part", where, where + " moves " + JSON.stringify(W.move) + ", which isn't in parts.moves. Real moves: " + listOf(Object.keys(parts.moves)) + ".");
    if (!(typeof W.speed === "number" && W.speed >= 0.25 && W.speed <= 4)) add("bad-speed", where, where + "'s speed must be a number from 0.25 to 4, not " + JSON.stringify(w.speed) + ".");
    if (!(typeof W.fire === "number" && W.fire >= 0 && W.fire <= 4)) add("bad-fire", where, where + "'s fire must be a number from 0 to 4, not " + JSON.stringify(w.fire) + ".");
    L.waves.push(W);
  });
  if (issues.length) return { level: null, issues, warnings };
  return { level: deepFreeze(L), issues, warnings };
}
export function countEnemies(level, partsIn) {
  const parts = readParts(partsIn);
  let n = 0;
  for (const w of level.waves) { const lv = createLevel(w.formation.text, w.formation.legend); lv.each((nm) => { if (nm in parts.critters) n++; }); }
  return n;
}
function waveLabel(w, parts) {
  const lv = createLevel(w.formation.text, w.formation.legend);
  const c = {};
  lv.each((nm) => { if (nm in parts.critters) c[nm] = (c[nm] || 0) + 1; });
  return Object.keys(c).map((k) => c[k] + " " + plural(k, c[k])).join(" + ") + " (" + w.move + (w.speed !== 1 ? " x" + r1(w.speed) : "") + ")";
}

// ---------------------------------------------------------------- built-in phrase reader (the default writer)
const NUMS = dict({ a: 1, an: 1, one: 1, single: 1, two: 2, pair: 2, couple: 2, three: 3, few: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, several: 5, many: 10 });
const ORDS = dict({ first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 });
const MOVE_VOCAB = ["march", "zigzag", "dive", "swoop", "circle", "sway", "hover", "charge", "spiral", "orbit", "bounce", "strafe", "teleport", "loop"];
const LIGHT_VOCAB = dict({ sunset: "sunset", dusk: "dusk", evening: "dusk", night: "night", midnight: "night", moonlit: "night", dawn: "dawn", sunrise: "dawn", morning: "dawn", day: "day", daytime: "day", daylight: "day", noon: "day", misty: "misty", foggy: "foggy", stormy: "stormy", golden: "golden" });
const SCENERY_VOCAB = ["jungle", "swamp", "forest", "cave", "beach", "desert", "temple", "river", "volcano", "ruins", "canopy", "lagoon"];
const SHAPES = dict({ row: "row", line: "row", block: "block", grid: "block", v: "v", wedge: "v", arrow: "v", column: "column" });
const GROUP_WORDS = ["rush", "swarm", "pack", "group", "flock", "horde", "wave", "waves", "bunch", "squad", "gang"];
const ADJ = new Set(["slow", "slowly", "fast", "quick", "quickly", "speedy", "very", "super", "big", "small", "tiny", "huge", "giant", "angry", "grumpy", "mean", "wild", "little", "calm", "lazy", "aggressive", "more", "of", "the", "some", "and", "with", "then", "that", "who", "which", "in", "a", "an", "lot", "lots", "crazy", "sneaky", "hungry", "bright", "dark", "red", "green", "blue", "yellow", "final", "last", "first", "it", "is", "are", "they", "them"]);
const FILLER = new Set(["level", "stage", "map", "lighting", "light", "lights", "sky", "mood", "ends", "end", "finally", "followed", "by", "after", "next", "short", "medium", "long", "epic"]);
const singular = (w) => (/ies$/.test(w) && w.length > 4 ? w.slice(0, -3) + "y" : /(ches|shes|xes|sses)$/.test(w) ? w.slice(0, -2) : /s$/.test(w) && !/ss$/.test(w) && w.length > 3 ? w.slice(0, -1) : w);
const words = (s) => String(s).toLowerCase().replace(/zig-zag/g, "zigzag").split(/[^a-z0-9-]+/).filter(Boolean);
function moveForms(m) { const b = m.replace(/e$/, ""); return [m, m + "s", m + "es", m + "ing", b + "ing", m + m.slice(-1) + "ing", m + "ers", b + "ers", m + "r", m + "-bomb", m + "-bombing"]; }
function moveOf(w, parts) {
  const names = Object.keys(parts.moves).concat(MOVE_VOCAB.filter((m) => !(m in parts.moves)));
  for (const m of names) if (moveForms(m).includes(w)) return m;
  return null;
}
const numOf = (w) => (/^-?\d+$/.test(w) ? +w : w in NUMS ? NUMS[w] : null);
function critterOf(w, parts) { if (w in parts.critters) return w; const s = singular(w); return s in parts.critters ? s : null; }

function makeGrid(critter, count, shape) {
  let key = critter[0].toUpperCase();
  if (!/[A-Z]/.test(key)) key = "X";
  const n = Math.max(1, Math.min(LIMITS.perWave, count));
  const rows = [];
  if (shape === "column") { const per = Math.min(n, LIMITS.gridH), cols = Math.ceil(n / per); for (let y = 0; y < per; y++) { let r = ""; for (let x = 0; x < cols; x++) r += x * per + y < n ? key : "."; rows.push(r); } }
  else if (shape === "v" && n >= 3 && n <= 11) { const h = Math.ceil(n / 2), wd = 2 * h - 1; let left = n; for (let y = 0; y < h && left > 0; y++) { const r = new Array(wd).fill("."); r[y] = key; left--; if (wd - 1 - y !== y && left > 0) { r[wd - 1 - y] = key; left--; } rows.push(r.join("")); } }
  else { const per = shape === "row" ? LIMITS.gridW : 8, cols = Math.min(n, per); for (let i = 0; i < n; i += cols) rows.push(key.repeat(Math.min(cols, n - i)).padEnd(cols, ".")); }
  return { text: rows.join("\n"), legend: { [key]: critter, ".": "empty" } };
}
function parseWave(seg, parts, msgs) {
  const ws = words(seg);
  let count = null, critter = null, move = null, shape = null, speed = 1, fire = 1, fromA = false, group = false, firstNoun = null, critterWord = null;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    const n = numOf(w);
    if (n !== null && count === null && !critter) { count = n; if (w === "a" || w === "an") fromA = true; continue; }
    const c = critterOf(w, parts);
    if (c && !critter) { critter = c; critterWord = w; continue; }
    const m = moveOf(w, parts);
    if (m) { move = m; continue; }
    if (w in SHAPES) { shape = SHAPES[w]; continue; }
    if (GROUP_WORDS.includes(w)) { group = true; continue; }
    if (w === "slow" || w === "slowly") speed *= ws[i - 1] === "very" ? 0.5 : 0.7;
    else if (w === "fast" || w === "quick" || w === "quickly" || w === "speedy") speed *= ws[i - 1] === "very" || ws[i - 1] === "super" ? 1.8 : 1.4;
    else if (w === "angry" || w === "aggressive") fire *= 1.5;
    else if (w === "calm" || w === "lazy") fire *= 0.6;
    if (!critter && !firstNoun && !ADJ.has(w) && !FILLER.has(w) && !(w in NUMS) && !(w in ORDS)) { firstNoun = w; critterWord = w; }
  }
  if (!critter && firstNoun) critter = singular(firstNoun); // an unknown critter word is kept as written, so the parts check refuses it
  if (!critter) return null;
  const pluralWord = critterWord !== null && singular(critterWord) !== critterWord;
  if (count === null) count = group ? 6 : pluralWord ? 5 : 1;
  else if (fromA && (group || pluralWord)) count = group ? 6 : 5;
  // audit X7: a count the grid can't hold is said out loud, never silently changed
  const asked = "\"" + String(seg).trim() + "\"";
  if (count < 1) { const msg = asked + " asks for " + count + " " + plural(critter, 2) + "; a wave needs at least 1 critter. Give it a number from 1 to " + LIMITS.perWave + ", or leave the wave out."; if (!msgs) throw new Error(msg); msgs.problems.push(msg); }
  else if (count > LIMITS.perWave && msgs) msgs.warnings.push(asked + " asks for " + count + " " + plural(critter, 2) + "; a wave holds at most " + LIMITS.perWave + ", so I made " + LIMITS.perWave + ".");
  const wave = { formation: makeGrid(critter, count, shape), move: move || ("march" in parts.moves ? "march" : Object.keys(parts.moves)[0]) };
  if (speed !== 1) wave.speed = r1(Math.max(0.25, Math.min(4, speed)));
  if (fire !== 1) wave.fire = r1(Math.max(0, Math.min(4, fire)));
  return wave;
}
function vineGrid(clumps, parts) {
  const name = "vine" in parts.barriers ? "vine" : Object.keys(parts.barriers)[0] || "vine";
  if (clumps <= 0) return null;
  const W = 60, cw = 6, gap = Math.floor((W - clumps * cw) / (clumps + 1));
  const row = (pat) => { let r = ""; for (let c = 0; c < clumps; c++) r += ".".repeat(gap) + pat; return r.padEnd(W, "."); };
  return { text: [row("VVVVVV"), row("VVVVVV"), row("VV..VV")].join("\n"), legend: { V: name, ".": "empty" } };
}
const clumpsOf = (b) => (b ? (b.text.split("\n")[0].match(/V+/g) || []).length : 0);
const isSettingWord = (x, parts) => x in parts.lights || x in LIGHT_VOCAB || x in parts.scenery || SCENERY_VOCAB.includes(x) || ["lighting", "level", "stage", "fireflies", "firefly", "vines", "vine", "short", "medium", "long", "epic"].includes(x);
function readSetting(seg, L, parts, expect) {
  const ws = words(seg);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i], nx = ws[i + 1];
    if (w === "short" || w === "quick") L.length = "short";
    else if (w === "medium") L.length = "medium";
    else if (w === "long" || w === "epic") L.length = "long";
    else if ((w === "waves" || w === "wave") && i > 0 && numOf(ws[i - 1]) !== null) expect.n = numOf(ws[i - 1]);
    else if (w === "fireflies" || w === "firefly") { if (ws[i - 1] === "no" || ws[i - 1] === "without") { if (L.lighting) L.lighting.fireflies = false; } else if (L.lighting) L.lighting.fireflies = true; else L.wantFireflies = true; }
    else if (w === "vines" || w === "vine") L.barriers = ws[i - 1] === "no" ? null : vineGrid(4, parts);
    else if (w in parts.lights || w in LIGHT_VOCAB || ((nx === "lighting" || nx === "light" || nx === "lights") && !(w in parts.scenery) && !SCENERY_VOCAB.includes(w))) L.lighting = Object.assign({ preset: w in parts.lights ? w : (LIGHT_VOCAB[w] || w) }, L.lighting && L.lighting.fireflies !== undefined ? { fireflies: L.lighting.fireflies } : {});
    else if (w in parts.scenery || SCENERY_VOCAB.includes(w)) L.scenery = w;
  }
}

/** Read a plain-words description into a level draft. Returns { level, problems, warnings } (problems are plain-English strings). */
export function parseDescription(description, partsIn) {
  const parts = readParts(partsIn);
  const L = { format: FORMAT, length: DEFAULTS.length, scenery: null, lighting: null, barriers: null, waves: [] };
  const problems = [], warnings = [];
  const text = String(description).toLowerCase();
  const colon = text.indexOf(":");
  const head = colon >= 0 ? text.slice(0, colon) : "";
  const body = colon >= 0 ? text.slice(colon + 1) : text;
  const expect = { n: null };
  if (head) readSetting(head, L, parts, expect);
  const segs = body.replace(/\b(and then|then|followed by|after that|and finally|finally|next)\b/g, "|").replace(/\b(ends?|finish(?:es)?|closes?) with\b/g, "|").split(/[|,;]|\.(?!\d)/).map((s) => s.trim()).filter(Boolean);
  for (const seg of segs) {
    const ws = words(seg);
    const hasCritter = ws.some((x) => critterOf(x, parts));
    if (!hasCritter && ws.some((x) => isSettingWord(x, parts))) { readSetting(seg, L, parts, expect); continue; }
    const w = parseWave(seg, parts, { problems, warnings });
    if (w) L.waves.push(w);
    else warnings.push("I skipped \"" + seg + "\": I couldn't find a critter in it.");
  }
  if (L.wantFireflies && L.lighting) L.lighting.fireflies = true;
  delete L.wantFireflies;
  if (expect.n !== null && expect.n !== L.waves.length) problems.push("The description asks for " + expect.n + " " + plural("wave", expect.n) + " but I read " + L.waves.length + ". Say each wave clearly, separated by \"then\".");
  if (!L.waves.length) problems.push("I couldn't find any waves in the description. Try something like \"3 waves: 4 monkeys, then 6 snakes in a zigzag, then 2 parrots that dive\".");
  for (const k of ["lighting", "scenery", "barriers"]) if (L[k] === null) delete L[k];
  return { level: L, problems, warnings };
}

const NOTE_HELP = "Try: \"make wave 3 harder\", \"easier\", \"more snakes\", \"fewer enemies\", \"slower wave 2\", \"night lighting\", \"no fireflies\", \"more vines\", \"add a wave of 4 parrots that dive\", \"remove wave 2\", \"replace monkeys with parrots\".";
const rowsOf = (f) => f.text.split("\n").map((r) => r.trim()).filter(Boolean);
const spd = (w, k) => { w.speed = r1(Math.max(0.25, Math.min(4, (w.speed === undefined ? 1 : w.speed) * k))); };
/** Harder: twice the critters (the grid stacked twice, or doubled sideways), else 25% faster. */
function harder(w) {
  const rows = rowsOf(w.formation);
  if (rows.length * 2 <= LIMITS.gridH) w.formation = { text: rows.concat(rows).join("\n"), legend: w.formation.legend };
  else if (rows[0].length * 2 <= LIMITS.gridW) w.formation = { text: rows.map((r) => r + r).join("\n"), legend: w.formation.legend };
  else spd(w, 1.25);
}
/** Easier: about half the critters (top half of the rows, or the first half of a single row), else 20% slower. */
function easier(w, parts) {
  const rows = rowsOf(w.formation);
  let n = 0; createLevel(w.formation.text, w.formation.legend).each((nm) => { if (nm in parts.critters) n++; });
  if (n <= 1) { spd(w, 1 / 1.25); return; }
  if (rows.length >= 2) { w.formation = { text: rows.slice(0, Math.ceil(rows.length / 2)).join("\n"), legend: w.formation.legend }; return; }
  const empty = Object.keys(w.formation.legend).find((k) => w.formation.legend[k] === "empty");
  let keep = Math.ceil(n / 2), out = "";
  for (const ch of rows[0]) { if (w.formation.legend[ch] in parts.critters) { if (keep > 0) { out += ch; keep--; } else if (empty) out += empty; } else out += ch; }
  if (empty) while (out.length > 1 && out.endsWith(empty)) out = out.slice(0, -1);
  w.formation = { text: out, legend: w.formation.legend };
}
const waveHas = (w, critter) => isObj(w.formation) && isObj(w.formation.legend) && Object.values(w.formation.legend).includes(critter);
function waveIndex(tok, n) { if (tok === "last" || tok === "final") return n; if (tok in ORDS) return ORDS[tok]; if (/^\d+$/.test(tok)) return +tok; if (tok in NUMS && tok !== "a" && tok !== "an") return NUMS[tok]; return null; }

/** Apply one redo note to a level draft, changing only what the note asks. Throws an Error (plain English) when part of the note can't be read. */
export function applyNote(levelIn, note, partsIn) {
  const parts = readParts(partsIn);
  const L = clone(levelIn);
  if (!isObj(L) || !Array.isArray(L.waves)) throw new Error("There is no earlier level to change; describe the whole level again.");
  const clauses = String(note).toLowerCase().split(/\s*(?:,|;|\.(?!\d)|\band\b(?!\s+then))\s*/).map((s) => s.trim()).filter(Boolean);
  if (!clauses.length) throw new Error("The note is empty. " + NOTE_HELP);
  for (const cl of clauses) {
    const ws = words(cl);
    const has = (x) => ws.includes(x);
    const n = L.waves.length;
    let m;
    const wi = ws.findIndex((x) => x === "wave" || x === "round");
    let idx = null;
    if (wi >= 0) { const a = ws[wi + 1] !== undefined ? waveIndex(ws[wi + 1], n) : null, b = wi > 0 ? waveIndex(ws[wi - 1], n) : null; idx = a !== null ? a : b !== null ? b : "?"; }
    const pick = () => { if (idx === "?") throw new Error("I couldn't tell which wave \"" + cl + "\" means. Say \"wave 2\", \"the third wave\" or \"the last wave\"."); if (idx < 1 || idx > n) throw new Error("There is no wave " + idx + "; this level has " + n + " " + plural("wave", n) + "."); return idx - 1; };
    const HARD = ["harder", "tougher", "bigger", "busier"].some(has), EASY = ["easier", "simpler", "smaller", "calmer"].some(has), FAST = has("faster") || has("quicker"), SLOW = has("slower");
    const tweak = (w) => { if (HARD) harder(w); if (EASY) easier(w, parts); if (FAST) spd(w, 1.25); if (SLOW) spd(w, 1 / 1.25); };
    if ((m = cl.match(/\b(?:replace|swap|change|turn)\s+(?:the\s+|all\s+)?([a-z-]+)\s+(?:with|for|to|into)\s+(?:the\s+)?([a-z-]+)/)) || (m = cl.match(/\buse\s+(?:the\s+)?([a-z-]+)\s+instead of\s+(?:the\s+)?([a-z-]+)/))) {
      let from = singular(m[1]), to = singular(m[2]);
      if (/^use/.test(m[0])) { const t = from; from = to; to = t; }
      let hit = 0;
      for (const w of L.waves) if (isObj(w.formation) && isObj(w.formation.legend)) for (const k of Object.keys(w.formation.legend)) if (w.formation.legend[k] === from) { w.formation.legend[k] = to; hit++; }
      if (!hit) throw new Error("No wave has " + plural(from, 2) + " to replace.");
      continue;
    }
    if (/\b(?:remove|drop|delete|cut)\b/.test(cl) && idx !== null) { const i = pick(); if (n <= 1) throw new Error("A level needs at least one wave; I can't remove the only one."); L.waves.splice(i, 1); continue; }
    if (has("add") || /^(?:another|one more|extra)\b/.test(cl) || /\bat the end\b|\bend with\b/.test(cl)) {
      if (has("vines") || has("vine")) { L.barriers = vineGrid(Math.min(6, clumpsOf(L.barriers) + 2), parts); continue; }
      const w = parseWave(cl.replace(/\b(add|another|one more|extra|at the end|end with|a wave of|wave of)\b/g, " "), parts);
      if (!w) throw new Error("I couldn't find a critter to add in \"" + cl + "\". " + NOTE_HELP);
      if (L.waves.length >= LIMITS.waves) throw new Error("The level already has " + LIMITS.waves + " waves, the most.");
      L.waves.push(w); continue;
    }
    if (idx !== null && (HARD || EASY || FAST || SLOW)) { tweak(L.waves[pick()]); continue; }
    if ((m = cl.match(/\b(more|fewer|less|extra)\s+([a-z-]+)/))) {
      const more = m[1] === "more" || m[1] === "extra";
      const what = singular(m[2]);
      if (what === "firefly" || what === "fireflie") {
        if (!L.lighting) throw new Error("This level has no lighting yet, so there are no fireflies to change. Say \"sunset lighting\" first.");
        const base = firefliesOf(L.lighting, parts.lights[L.lighting.preset]);
        L.lighting.fireflies = more ? Math.min(LIMITS.fireflies, Math.max(6, base * 2)) : Math.floor(base / 2);
        continue;
      }
      if (what === "vine") {
        if (!Object.keys(parts.barriers).length) throw new Error("There are no vines in parts.barriers, so I can't add or remove them.");
        const g = vineGrid(more ? Math.min(6, clumpsOf(L.barriers) + 2) : Math.max(0, clumpsOf(L.barriers) - 2), parts);
        if (g) L.barriers = g; else delete L.barriers;
        continue;
      }
      const all = ["enemy", "enemie", "critter", "baddie", "monster", "foe"].includes(what);
      const crit = all ? null : critterOf(what, parts) || (L.waves.some((w) => waveHas(w, what)) ? what : null);
      if (!all && !crit) throw new Error("\"" + m[2] + "\" isn't a part I can add or remove. Real critters: " + listOf(Object.keys(parts.critters)) + (Object.keys(parts.barriers).length ? "; barriers: " + listOf(Object.keys(parts.barriers)) : "") + ".");
      const which = all ? L.waves.map((_, i) => i) : L.waves.map((w, i) => (waveHas(w, crit) ? i : -1)).filter((i) => i >= 0);
      if (!which.length) throw new Error("No wave has " + plural(crit, 2) + "; say \"add a wave of 4 " + plural(crit, 2) + "\" instead.");
      for (const i of which) { if (more) harder(L.waves[i]); else easier(L.waves[i], parts); }
      continue;
    }
    if (HARD || EASY || FAST || SLOW) { for (const w of L.waves) tweak(w); continue; }
    if (has("fireflies") || has("firefly")) {
      if (!L.lighting) throw new Error("This level has no lighting yet; say \"sunset lighting\" first.");
      L.lighting.fireflies = !(has("no") || has("without") || has("off"));
      continue;
    }
    const lw = ws.find((x) => x in parts.lights || x in LIGHT_VOCAB);
    if (lw || (m = cl.match(/\b([a-z]+)\s+(?:lighting|light|lights)\b/))) {
      const nm = lw ? (lw in parts.lights ? lw : LIGHT_VOCAB[lw]) : m[1];
      L.lighting = Object.assign({}, L.lighting || {}, { preset: nm });
      continue;
    }
    if (has("shorter") || has("longer")) { const cur = L.length || DEFAULTS.length; L.length = has("shorter") ? (cur === "long" ? "medium" : "short") : (cur === "short" ? "medium" : "long"); continue; }
    throw new Error("I couldn't read \"" + cl + "\". " + NOTE_HELP);
  }
  return L;
}

/** The built-in offline phrase reader, as a writer: (job) -> { level, problems, warnings }. */
export function phraseWriter() {
  return function phraseReader(job) {
    if (job.previous && job.note) return { level: applyNote(job.previous, job.note, job.parts), problems: [], warnings: [] };
    const r = parseDescription(job.description, job.parts);
    let lv = r.level;
    for (const nt of job.notes) lv = applyNote(lv, nt, job.parts);
    return { level: lv, problems: r.problems, warnings: r.warnings };
  };
}

// ---------------------------------------------------------------- the bot
const clampN = (x, a, b) => Math.max(a, Math.min(b, x));
/** A deterministic greedy player: dodges what will hit it, lines up under the lowest critter (leading it), fires when aligned. */
export function makeBot(profile, rng) {
  const hist = [];
  let tick = 0, err = 0;
  return function decide(st) {
    hist.push(st);
    if (hist.length > profile.delay + 1) hist.shift();
    const v = hist[0];
    tick += 1;
    if (tick % 30 === 1) err = (rng() * 2 - 1) * profile.aim; // one draw per 30 ticks from the bot's own stream, never the game's
    const p = st.player, R = st.rules || {}, ps = R.playerSpeed || 170, ss = R.shotSpeed || 430;
    const minX = R.playerMin === undefined ? p.w : R.playerMin, maxX = R.playerMax === undefined ? st.view.width - p.w : R.playerMax;
    let target = null;
    for (const e of v.enemies) if (!target || e.y > target.y + 1 || (Math.abs(e.y - target.y) <= 1 && Math.abs(e.x - p.x) < Math.abs(target.x - p.x))) target = e;
    let aimX = p.x;
    if (target) { const ts = Math.max(0, (p.y - target.y) / ss); aimX = clampN(target.x + target.vx * ts + err, minX, maxX); }
    const threats = v.bombs.concat(v.enemies.filter((e) => e.vy > 0));
    const age = (hist.length - 1) / 60;
    const firstHit = (a) => {
      for (let k = 0; k <= 16; k++) {
        const t = k / 20, x = clampN(p.x + a * ps * t, minX, maxX);
        for (const b of threats) { const tt = t + age, bx = b.x + b.vx * tt, by = b.y + b.vy * tt; if (Math.abs(x - bx) * 2 < p.w + b.w + 6 && Math.abs(p.y - by) * 2 < p.h + b.h + 4) return t; }
      }
      return Infinity;
    };
    const want = Math.abs(aimX - p.x) > 2 ? (aimX > p.x ? 1 : -1) : 0;
    const order = [want, 0, 1, -1].filter((a, i, arr) => arr.indexOf(a) === i);
    let move = null, best = -1, bestA = 0;
    for (const a of order) { const h = firstHit(a); if (h === Infinity) { move = a; break; } if (h > best) { best = h; bestA = a; } }
    if (move === null) move = bestA;
    const fire = !!(target && st.canFire && Math.abs(p.x - aimX) < Math.max(3, target.w / 2 - 3));
    return { move, fire };
  };
}
function stateHash(st) {
  let s = st.player.x.toFixed(6) + "|" + st.lives + "|" + st.wave + "|" + st.kills;
  for (const e of st.enemies) s += "|" + e.id + ":" + e.x.toFixed(6) + "," + e.y.toFixed(6);
  for (const b of st.bombs) s += "|b" + b.x.toFixed(6) + "," + b.y.toFixed(6);
  for (const sh of st.shots) s += "|s" + sh.x.toFixed(6) + "," + sh.y.toFixed(6);
  return hash32(s);
}
function outcome(st, ticks, capTicks) {
  return { won: !!(st.won && st.lives > 0), dead: !!st.over && !st.won, timedOut: !st.won && !st.over && ticks >= capTicks, seconds: r1(ticks / 60), ticks, lives: st.lives, livesMax: st.livesMax || 3, wave: st.wave, left: st.enemies.length, cause: st.cause || null, kills: st.kills };
}
/** One direct (no replay) bot run of a level: used for the difficulty profiles. */
export function playLevel(level, partsIn, sim, profile, botRng, capTicks) {
  const parts = readParts(partsIn);
  const game = sim(level, { rng: mulberry32(level.seed), parts });
  const bot = makeBot(profile, botRng);
  let st = game.state(), t = 0;
  while (t < capTicks && !st.over && !st.won) { const a = bot(st); game.step(DT, { move: a.move, fire: a.fire }); t++; st = game.state(); }
  return outcome(st, t, capTicks);
}
/** The proof run: the pro bot plays through Input System v1 + Replay System v1; the code is then played back twice and compared tick by tick. */
export function proveLevel(level, partsIn, sim, capTicks) {
  const parts = readParts(partsIn);
  const input = createInput(PAD_SPEC);
  let game = null;
  const tapes = createReplay({ input, seed: level.seed, reset: () => { game = sim(level, { rng: () => tapes.rng(), parts }); }, hash: () => stateHash(game.state()) });
  tapes.record();
  const bot = makeBot(PROFILES.pro, mulberry32(hash32("bot:pro:" + level.seed)));
  const keys = { ArrowLeft: false, ArrowRight: false, Space: false };
  const press = (code, on) => { if (keys[code] !== on) { keys[code] = on; input.feed({ type: on ? "keydown" : "keyup", code }); } };
  const trace = [];
  let st = game.state(), t = 0;
  while (t < capTicks && !st.over && !st.won) {
    const a = bot(st);
    press("ArrowLeft", a.move < 0); press("ArrowRight", a.move > 0); press("Space", !!a.fire);
    const pad = tapes.step();
    game.step(DT, { move: pad.dir().x, fire: pad.down("fire") });
    t++; st = game.state(); trace.push(stateHash(st));
  }
  const code = tapes.stop();
  press("ArrowLeft", false); press("ArrowRight", false); press("Space", false);
  const result = outcome(st, t, capTicks);
  const hits = JSON.stringify(st.hits);
  let reproduced = true, desync = null;
  for (let r = 0; r < 2; r++) {
    tapes.play(code);
    let i = 0, same = true;
    while (!tapes.done) { const pad = tapes.step(); game.step(DT, { move: pad.dir().x, fire: pad.down("fire") }); if (stateHash(game.state()) !== trace[i] && same) { same = false; desync = i + 1; } i++; }
    if (i !== trace.length || JSON.stringify(game.state().hits) !== hits || tapes.desync) { if (same) desync = tapes.desync ? tapes.desync.tick : i; same = false; }
    if (!same) reproduced = false;
    tapes.stop();
  }
  return { ...result, replay: code, reproduced, desync, hits: st.hits.length };
}
/** Pressure from the level itself (count x hp x move weight x speed x fire), 0..1. */
function pressureOf(level, parts) {
  let p = 0;
  for (const w of level.waves) {
    const lv = createLevel(w.formation.text, w.formation.legend);
    const mw = parts.moves[w.move] && Number.isFinite(parts.moves[w.move].weight) ? parts.moves[w.move].weight : 1;
    lv.each((nm) => { const c = parts.critters[nm]; if (c) p += (c.hp || 1) * mw * w.speed * (0.6 + 0.4 * w.fire); });
  }
  return Math.min(1, p / DIFFICULTY.pressureScale);
}
const damage = (o) => (o.won ? (o.livesMax - o.lives) / o.livesMax : 1);
/** The whole check: loads, beatable (proof run + two playbacks), seconds, difficulty 1..10, enemies. */
export function checkLevel(level, partsIn, sim) {
  const parts = readParts(partsIn);
  const L = LENGTHS[level.length];
  const capTicks = L.cap * 60;
  const issues = [], warnings = [];
  const enemies = countEnemies(level, parts);
  let proof, bots;
  try {
    proof = proveLevel(level, parts, sim, capTicks);
    bots = { average: [], rookie: [] };
    for (const name of ["average", "rookie"]) {
      const pr = PROFILES[name];
      for (let k = 0; k < pr.trials; k++) bots[name].push(playLevel(level, parts, sim, pr, mulberry32(hash32("bot:" + name + ":" + level.seed + ":" + k)), capTicks));
    }
  } catch (e) {
    issues.push({ code: "sim-crashed", where: "sim", message: "The game sim crashed while the bot played: " + (e && e.message ? e.message : String(e)) + "." });
    return { check: { loads: false, beatable: false, seconds: null, difficulty: null, enemies, replay: null, reproduced: false, waves: level.waves.length }, issues, warnings, bot: null };
  }
  const mean = (a) => a.reduce((s, o) => s + damage(o), 0) / a.length;
  const d = DIFFICULTY.pro * damage(proof) + DIFFICULTY.average * mean(bots.average) + DIFFICULTY.rookie * mean(bots.rookie);
  const pressure = pressureOf(level, parts);
  const exact = Math.max(1, Math.min(10, 1 + 9 * (DIFFICULTY.bots * d + DIFFICULTY.pressure * pressure)));
  const difficulty = Math.round(exact);
  const beatable = proof.won && proof.reproduced;
  if (!proof.won) {
    const w = level.waves[Math.max(0, Math.min(level.waves.length, proof.wave) - 1)];
    if (proof.dead && /^invaded/.test(proof.cause || "")) issues.push({ code: "not-beatable", where: "Wave " + proof.wave, message: "The critters reached the explorer's line on wave " + proof.wave + " (" + waveLabel(w, parts) + ") at " + proof.seconds + " s before the bot could clear them (" + proof.cause + "). Make that wave smaller or slower." });
    else if (proof.dead) issues.push({ code: "not-beatable", where: "Wave " + proof.wave, message: "The bot lost all " + proof.livesMax + " lives on wave " + proof.wave + " (" + waveLabel(w, parts) + ") at " + proof.seconds + " s" + (proof.cause ? ", last hit: " + proof.cause : "") + ". Make that wave easier or slower." });
    else issues.push({ code: "too-slow", where: "Wave " + proof.wave, message: "The bot didn't finish within " + L.cap + " s (the " + level.length + " level limit); it was on wave " + proof.wave + " (" + waveLabel(w, parts) + ") with " + proof.left + " " + plural("critter", proof.left) + " left. Use fewer or slower critters, or make the level longer." });
  }
  if (!proof.reproduced) issues.push({ code: "replay-differs", where: "sim", message: "The bot's replay code didn't play back the same (it drifted by tick " + proof.desync + "). The sim must take every random number from the rng it is given and move only on the fixed step." });
  if (proof.won && proof.seconds > L.target) warnings.push({ code: "long", where: "length", message: "The bot needed " + proof.seconds + " s; that's long for a " + level.length + " level (aim for " + L.target + " s or less)." });
  const check = { loads: true, beatable, seconds: proof.seconds, difficulty, enemies, replay: proof.replay, reproduced: proof.reproduced, waves: level.waves.length, livesLeft: proof.lives, lives: proof.livesMax, difficultyExact: Math.round(exact * 100) / 100, pressure: Math.round(pressure * 1000) / 1000, botDamage: Math.round(d * 1000) / 1000 };
  return { check, issues, warnings, bot: { pro: proof, average: bots.average, rookie: bots.rookie } };
}

// ---------------------------------------------------------------- PNG and the schematic preview
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
/** RGBA { width, height, data } -> PNG bytes (8-bit RGBA, no filter, zlib level 9). */
export function encodePNG(img) {
  const { width: w, height: h, data } = img;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const chunk = (type, body) => { const len = Buffer.alloc(4); len.writeUInt32BE(body.length); const tb = Buffer.concat([Buffer.from(type, "ascii"), body]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(tb)); return Buffer.concat([len, tb, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const GLYPHS = { "0": "75557", "1": "26227", "2": "71747", "3": "71317", "4": "55711", "5": "74717", "6": "74757", "7": "71122", "8": "75757", "9": "75717", A: "25755", B: "65656", C: "34443", D: "65556", E: "74647", F: "74644", G: "34553", H: "55755", I: "72227", J: "11152", K: "55655", L: "44447", M: "57755", N: "65555", O: "25552", P: "65644", Q: "25563", R: "65655", S: "34216", T: "72222", U: "55557", V: "55552", W: "55775", X: "55255", Y: "55222", Z: "71247", ".": "00002", ":": "02020", "/": "11244", "-": "00700", "(": "24442", ")": "21112", ",": "00024", "!": "22202", "?": "71302", "\"": "55000", "'": "22000", "=": "07070", "+": "02720", "%": "51245", ">": "42124", "<": "12421", "_": "00007", "#": "57575", "~": "00630", " ": "00000" };
const hex = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(c || ""); const v = m ? parseInt(m[1], 16) : 0x888888; return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
function raster(w, h, bg) { const d = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) { d[i * 4] = bg[0]; d[i * 4 + 1] = bg[1]; d[i * 4 + 2] = bg[2]; d[i * 4 + 3] = 255; } return { width: w, height: h, data: d }; }
function px(img, x, y, c, a) {
  x = Math.floor(x); y = Math.floor(y); if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const i = (y * img.width + x) * 4, al = a === undefined ? 1 : a;
  for (let k = 0; k < 3; k++) img.data[i + k] = Math.round(img.data[i + k] * (1 - al) + c[k] * al);
}
function addPx(img, x, y, c, s) { x = Math.floor(x); y = Math.floor(y); if (x < 0 || y < 0 || x >= img.width || y >= img.height) return; const i = (y * img.width + x) * 4; for (let k = 0; k < 3; k++) img.data[i + k] = Math.min(255, img.data[i + k] + Math.round(c[k] * s)); }
function rect(img, x, y, w, h, c, a) { for (let yy = Math.round(y); yy < Math.round(y + h); yy++) for (let xx = Math.round(x); xx < Math.round(x + w); xx++) px(img, xx, yy, c, a); }
function frame(img, x, y, w, h, c) { rect(img, x, y, w, 1, c); rect(img, x, y + h - 1, w, 1, c); rect(img, x, y, 1, h, c); rect(img, x + w - 1, y, 1, h, c); }
function line(img, x0, y0, x1, y1, c) { const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1); for (let i = 0; i <= n; i++) px(img, x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, c); }
function text(img, x, y, str, c, sc) {
  const s = sc || 2; let cx = x;
  for (const ch of String(str).toUpperCase()) { const g = GLYPHS[ch] || GLYPHS["?"]; for (let r = 0; r < 5; r++) { const bits = +g[r]; for (let b = 0; b < 3; b++) if (bits & (4 >> b)) rect(img, cx + b * s, y + r * s, s, s, c); } cx += 4 * s; }
  return cx;
}
function fitText(str, maxW, sc) { const n = Math.floor(maxW / (4 * (sc || 2))); return str.length > n ? str.slice(0, Math.max(0, n - 2)) + ".." : str; }
export const PREVIEW = Object.freeze({ panelW: 170, panelH: 160, pad: 10, scale: 1 / 3, strip: 26, green: "#2e9d4a", amber: "#d8962a", red: "#c4362f" });
/** The judge picture's status: red (problems or not beatable), amber (warnings only), green. */
export const previewStatus = (problems, warnings, check) => (problems.length || !check.beatable ? "red" : warnings.length ? "amber" : "green");
/** Draw the schematic judge picture: status strip, one panel per wave (formation, move path, lighting tint), numbers, bot timeline, problems. */
export function renderPreview(info) {
  const { name, attempt, level, check, problems, warnings, bot } = info;
  const parts = readParts(info.parts);
  const P = PREVIEW;
  const waves = level ? level.waves : [];
  const nPanels = Math.max(1, Math.min(6, waves.length));
  const W = Math.max(640, P.pad + nPanels * (P.panelW + P.pad));
  const per = Math.floor((W - 2 * P.pad) / 8) - 2;
  const wrap = (s, max) => { const out = []; let cur = ""; for (const w of String(s).split(" ")) { if ((cur + " " + w).trim().length > per && cur) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); } if (cur) out.push(cur); return out.length > max ? out.slice(0, max - 1).concat([fitText(out.slice(max - 1).join(" "), per * 8, 2)]) : out; };
  const probLines = [].concat(...problems.slice(0, 4).map((p) => wrap("! " + p, 3))), warnLines = [].concat(...warnings.slice(0, 2).map((p) => wrap("~ " + p, 2)));
  const H = P.strip + P.pad + P.panelH + 22 + 78 + (probLines.length + warnLines.length) * 14 + P.pad;
  const img = raster(W, H, [24, 28, 26]);
  const status = previewStatus(problems, warnings, check);
  rect(img, 0, 0, W, P.strip, hex(P[status]));
  text(img, 8, 8, fitText(name + "  attempt " + attempt + "  " + (status === "red" ? (check.loads ? "not ready" : "refused") : status === "amber" ? "ready (warnings)" : "ready"), W - 16, 2), [255, 255, 255], 2);
  const scen = level && level.scenery && parts.scenery[level.scenery] && parts.scenery[level.scenery].color ? hex(parts.scenery[level.scenery].color) : [52, 84, 70];
  const preset = level && level.lighting && parts.lights[level.lighting.preset] ? parts.lights[level.lighting.preset] : null;
  let base = scen.slice();
  if (preset && preset.ambient) { const ac = hex(preset.ambient[0]), am = preset.ambient[1]; base = base.map((v, k) => Math.round(v * (1 - am * (1 - ac[k] / 255)))); }
  const ff = level && level.lighting ? firefliesOf(level.lighting, preset) : 0;
  for (let i = 0; i < nPanels; i++) {
    const x0 = P.pad + i * (P.panelW + P.pad), y0 = P.strip + P.pad;
    rect(img, x0, y0, P.panelW, P.panelH, base);
    if (preset && preset.godRays) {
      const rc = hex(preset.godRays.color), right = /right/.test(preset.godRays.corner);
      for (let r = 0; r < 4; r++) for (let yy = 0; yy < P.panelH; yy++) { const off = yy * (0.6 + r * 0.35) + r * 8; const cx = right ? P.panelW - off : off; const hw = 1 + yy / 30; for (let xx = Math.floor(cx - hw); xx <= cx + hw; xx++) if (xx >= 0 && xx < P.panelW) addPx(img, x0 + xx, y0 + yy, rc, 0.12 * (1 - yy / P.panelH)); }
    }
    for (let k = 0; k < ff; k++) { const hx = hash32(name + ":ff:" + i + ":" + k); const fx = x0 + 4 + (hx % (P.panelW - 8)), fy = y0 + 4 + ((hx >>> 12) % Math.floor(P.panelH * 0.6)); rect(img, fx - 1, fy - 1, 3, 3, [216, 255, 106], 0.35); px(img, fx, fy, [240, 255, 180]); }
    if (level && level.barriers) { const bl = createLevel(level.barriers.text, level.barriers.legend); const cs = 8 * P.scale, bw = bl.width * cs; bl.each((nm, bx, by) => { if (nm !== "empty") rect(img, x0 + (P.panelW - bw) / 2 + bx * cs, y0 + 372 * P.scale + by * cs, Math.ceil(cs), Math.ceil(cs), [70, 150, 60]); }); }
    rect(img, x0 + P.panelW / 2 - 5, y0 + 440 * P.scale - 4, 10, 8, [230, 210, 150]);
    if (i < waves.length) {
      const w = waves[i];
      const lv = createLevel(w.formation.text, w.formation.legend);
      const cellW = 40 * P.scale, cellH = 32 * P.scale;
      const left = x0 + (P.panelW - lv.width * cellW) / 2 + cellW / 2, top = y0 + 56 * P.scale;
      lv.each((nm, gx, gy) => { const c = parts.critters[nm]; if (!c) return; const cw = (c.w || 32) * P.scale, ch = (c.h || 22) * P.scale, cx = left + gx * cellW, cy = top + gy * cellH; rect(img, cx - cw / 2 - 1, cy - ch / 2 - 1, cw + 2, ch + 2, [20, 20, 20]); rect(img, cx - cw / 2, cy - ch / 2, cw, ch, hex(c.color)); });
      const gx1 = left - cellW / 2, gx2 = left + (lv.width - 0.5) * cellW, gy = top + lv.height * cellH + 4, mc = [255, 255, 255];
      if (w.move === "zigzag") { let x = x0 + 12, y = gy, d = 1; while (y < y0 + P.panelH - 30) { const nx = d > 0 ? x0 + P.panelW - 12 : x0 + 12; line(img, x, y, nx, y + 14, mc); x = nx; y += 14; d = -d; } }
      else if (w.move === "dive") { const sx = (gx1 + gx2) / 2, ex = x0 + P.panelW / 2, ey = y0 + 440 * P.scale - 8; for (let k = 0; k <= 24; k++) { const t = k / 24; rect(img, sx + (ex - sx) * t * t, gy + (ey - gy) * t, 2, 2, mc); } }
      else { line(img, gx1, gy, gx2, gy, mc); line(img, gx1, gy, gx1 + 4, gy - 3, mc); line(img, gx1, gy, gx1 + 4, gy + 3, mc); line(img, gx2, gy, gx2 - 4, gy - 3, mc); line(img, gx2, gy, gx2 - 4, gy + 3, mc); line(img, gx2, gy, gx2, gy + 8, mc); }
      text(img, x0, y0 + P.panelH + 6, fitText("W" + (i + 1) + " " + waveCount(lv, parts.critters) + " " + w.move + (w.speed !== 1 ? " X" + w.speed : ""), P.panelW, 2), [235, 235, 235], 2);
    } else text(img, x0 + 8, y0 + P.panelH / 2, "NO LEVEL", [255, 120, 110], 2);
    frame(img, x0, y0, P.panelW, P.panelH, [10, 10, 10]);
  }
  let y = P.strip + P.pad + P.panelH + 22;
  const nums = check.loads ? "LENGTH " + check.seconds + "S  DIFFICULTY " + check.difficulty + "/10  ENEMIES " + check.enemies + "  WAVES " + check.waves : "NOT LOADED: NO NUMBERS";
  const lines = [nums];
  text(img, P.pad, y, fitText(nums, W - 2 * P.pad, 2), [255, 240, 176], 2); y += 16;
  const lit = level && level.lighting ? level.lighting.preset + " light" + (ff ? " + " + ff + " fireflies" : "") : "no lighting";
  lines.push((check.loads ? (check.beatable ? "BOT BEAT IT" : "BOT DID NOT BEAT IT") + "  LIVES LEFT " + check.livesLeft + "/" + check.lives + "  REPLAY " + (check.reproduced ? "REPEATS" : "DIFFERS") + "  " : "") + lit);
  text(img, P.pad, y, fitText((check.loads ? (check.beatable ? "BOT BEAT IT" : "BOT DID NOT BEAT IT") + "  LIVES LEFT " + check.livesLeft + "/" + check.lives + "  REPLAY " + (check.reproduced ? "REPEATS" : "DIFFERS") + "  " : "") + lit, W - 2 * P.pad, 2), [200, 230, 255], 2); y += 16;
  if (check.loads) { for (let k = 0; k < 10; k++) rect(img, P.pad + k * 14, y, 12, 10, k < check.difficulty ? hex(k < 4 ? P.green : k < 7 ? P.amber : P.red) : [60, 60, 60]); text(img, P.pad + 148, y, "DIFFICULTY", [180, 180, 180], 2); }
  y += 16;
  const tl = W - 2 * P.pad;
  rect(img, P.pad, y, tl, 10, [50, 54, 52]);
  if (bot && bot.pro && level) {
    const cap = LENGTHS[level.length].cap;
    rect(img, P.pad, y, Math.max(1, Math.round(tl * Math.min(1, bot.pro.seconds / cap))), 10, bot.pro.won ? [70, 160, 90] : [180, 70, 60]);
    text(img, P.pad, y + 14, fitText("BOT RUN " + bot.pro.seconds + "S OF " + cap + "S CAP (" + level.length + ")", tl, 2), [170, 170, 170], 2);
  }
  y += 34;
  for (const p of probLines) { text(img, P.pad, y, p, [255, 140, 130], 2); y += 14; }
  for (const p of warnLines) { text(img, P.pad, y, p, [255, 210, 120], 2); y += 14; }
  lines.push(...probLines, ...warnLines);
  return { image: img, status, lines };
}

// ---------------------------------------------------------------- the maker
const NAME_OK = /^[A-Za-z0-9_-]{1,64}$/;
function partsPrompt(parts) {
  const k = (o) => Object.keys(o).join(", ") || "(none)";
  return "critters: " + k(parts.critters) + "\nmoves: " + k(parts.moves) + "\nlights: " + k(parts.lights) + "\nscenery: " + k(parts.scenery) + "\nbarriers: " + k(parts.barriers) + "\nhud: " + (parts.hud.join(", ") || "(none)");
}
function makePrompt(job) {
  return "Write one Level Maker level as JSON for: " + JSON.stringify(job.description) + "\n"
    + (job.notes.length ? "Change requests so far (change only what they ask, keep everything else the same): " + job.notes.map((n) => JSON.stringify(n)).join("; ") + "\n" : "")
    + (job.problems.length ? "The last draft failed these checks; fix them:\n- " + job.problems.join("\n- ") + "\n" : "")
    + "Use ONLY these parts (anything else is refused, never swapped):\n" + partsPrompt(job.parts) + "\n" + SCHEMA + "\nReturn only the JSON object.";
}
function readMarker(dir, name) {
  let st;
  try { st = fs.statSync(dir); } catch { return { attempts: 0 }; }
  if (!st.isDirectory()) lme("out-dir-taken", "outDir " + dir + " is a file, not a folder");
  if (!fs.readdirSync(dir).length) return { attempts: 0 };
  let m = null;
  try { m = JSON.parse(fs.readFileSync(path.join(dir, "draft.json"), "utf8")); } catch { m = null; }
  if (!isObj(m) || m.tool !== "level-maker-v1" || m.name !== name) lme("out-dir-taken", "outDir " + dir + " already holds other files (not this level's drafts); use an empty or new folder");
  if (m.kept) lme("out-dir-taken", "outDir " + dir + " holds a kept level already; use a new folder for a new level");
  return { attempts: Number.isInteger(m.attempts) && m.attempts >= 0 ? m.attempts : 0 };
}
const writeJSON = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 2) + "\n"); };
/** Which fields changed between two drafts (top-level keys, wave count, per-wave keys). `defaults` (optional) fills fields a draft left out, e.g. { seed, length, hud }. */
export function diffLevels(a, b, defaults) {
  const dv = (k, v) => (v !== undefined ? v : defaults && defaults[k] !== undefined ? defaults[k] : null); // audit X8: a left-out field equals its default
  const out = [];
  if (!isObj(a) || !isObj(b)) return isObj(a) === isObj(b) ? [] : ["level"];
  for (const k of TOP_KEYS) if (k !== "waves" && k !== "name" && k !== "format" && k !== "description" && JSON.stringify(dv(k, a[k])) !== JSON.stringify(dv(k, b[k]))) out.push(k);
  const wa = Array.isArray(a.waves) ? a.waves : [], wb = Array.isArray(b.waves) ? b.waves : [];
  if (wa.length !== wb.length) out.push("waves.length");
  for (let i = 0; i < Math.max(wa.length, wb.length); i++) {
    const x = isObj(wa[i]) ? wa[i] : {}, y = isObj(wb[i]) ? wb[i] : {};
    for (const k of WAVE_KEYS) { const d = (v) => (v === undefined && (k === "speed" || k === "fire") ? 1 : v === undefined ? null : v); if (JSON.stringify(d(x[k])) !== JSON.stringify(d(y[k]))) out.push("waves[" + i + "]." + k); }
  }
  return out;
}

export function createLevelMaker(options) {
  if (!isObj(options)) te("createLevelMaker({ parts, sim, writer }) needs an options object");
  const parts = readParts(options.parts);
  if (typeof options.sim !== "function") te("sim must be a function (level, { rng, parts }) -> { step(dt, ctl), state() }");
  const sim = options.sim;
  const writer = options.writer === undefined || options.writer === null ? phraseWriter() : options.writer;
  if (typeof writer !== "function") te("writer must be a function (job) -> level JSON (or a promise of it); leave it out for the built-in phrase reader");
  const seed = options.seed === undefined ? DEFAULTS.seed : options.seed;
  if (!(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff)) te("seed must be a whole number 0..4294967295");
  const maxAttempts = options.maxAttempts === undefined ? DEFAULTS.maxAttempts : options.maxAttempts;
  if (!(Number.isInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= LIMITS.attempts)) te("maxAttempts must be a whole number 1.." + LIMITS.attempts);
  const busyDirs = new Set();

  async function runAttempt(ctx, attempt, notes, prev) {
    const base = {
      tool: "level-maker-v1", description: ctx.description, name: ctx.name, attempt, seed: attemptSeed(seed, ctx.name, attempt), levelSeed: seed,
      notes: notes.slice(), note: notes.length ? notes[notes.length - 1] : null,
      previous: prev ? clone(prev.level || (isObj(prev.raw) ? prev.raw : null)) : null,
      problems: prev ? prev.problems.slice() : [],
      parts: clone(parts), schema: SCHEMA,
    };
    base.prompt = makePrompt(base);
    const job = deepFreeze(base);
    let out;
    try { out = await writer(job); }
    catch (e) { lme("writer-failed", "The writer failed: " + (e && e.message ? e.message : String(e)), { attempt }); }
    let raw = out, badJson = false;
    const issues = [], warns = [];
    // audit X6: a writer answer with loops or throwing getters becomes a problem for the writer, not a crash of make()/redo()
    if (typeof raw !== "string" && raw !== undefined) { try { raw = JSON.parse(JSON.stringify(raw)); } catch (e) { issues.push({ code: "bad-json", where: "writer", message: "The writer's answer can't be read as plain JSON data (" + String(e && e.message).split("\n")[0] + "). Return one JSON object, with no loops and no getters." }); badJson = true; raw = null; } }
    if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch (e) { issues.push({ code: "bad-json", where: "writer", message: "The writer's text isn't valid JSON: " + e.message + "." }); raw = null; badJson = true; } }
    if (isObj(raw) && isObj(raw.level) && raw.waves === undefined) {
      for (const p of Array.isArray(raw.problems) ? raw.problems : []) if (typeof p === "string") issues.push({ code: "writer", where: "writer", message: p });
      for (const p of Array.isArray(raw.warnings) ? raw.warnings : []) if (typeof p === "string") warns.push({ code: "writer", where: "writer", message: p });
      raw = raw.level;
    }
    let level = null, bot = null;
    let check = { loads: false, beatable: false, seconds: null, difficulty: null, enemies: null, replay: null, reproduced: false, waves: 0 };
    if (!badJson) {
      const v = validateLevel(raw, parts, { name: ctx.name, seed, description: ctx.description });
      issues.push(...v.issues); warns.push(...v.warnings);
      if (v.level) {
        const c = checkLevel(v.level, parts, sim);
        check = c.check; bot = c.bot; issues.push(...c.issues); warns.push(...c.warnings);
        if (check.loads) level = v.level;
      }
    }
    const changes = prev ? diffLevels(prev.level || prev.raw, level || raw, { seed, length: DEFAULTS.length, hud: parts.hud }) : [];
    return deepFreeze({ attempt, raw: raw === undefined ? null : clone(raw), level, check, issues: clone(issues), problems: issues.map((i) => i.message), warnings: warns.map((w) => w.message), changes, bot: clone(bot), notes: notes.slice() });
  }
  function writeAttempt(ctx, a) {
    const dir = path.join(ctx.outDir, "attempt-" + a.attempt);
    if (fs.existsSync(dir)) lme("out-dir-taken", "attempt folder " + dir + " already exists");
    writeJSON(path.join(dir, "writer.json"), a.raw);
    if (a.level) writeJSON(path.join(dir, ctx.name + ".json"), a.level);
    writeJSON(path.join(dir, "check.json"), { check: a.check, problems: a.problems, warnings: a.warnings, changes: a.changes, notes: a.notes, issues: a.issues });
    writeJSON(path.join(ctx.outDir, "draft.json"), { tool: "level-maker-v1", name: ctx.name, description: ctx.description, attempts: a.attempt, kept: false });
    return Object.freeze({ dir: ctx.outDir, attempt: dir, level: a.level ? path.join(dir, ctx.name + ".json") : null, check: path.join(dir, "check.json"), writer: path.join(dir, "writer.json") });
  }

  async function make(description, mo) {
    if (typeof description !== "string" || !description.trim()) te("make(description, { name, outDir }) needs the level described in words");
    if (description.length > LIMITS.description) te("the description is longer than " + LIMITS.description + " characters");
    if (!isObj(mo)) te("make() needs options { name, outDir }");
    if (typeof mo.name !== "string" || !NAME_OK.test(mo.name)) te("name must be 1-64 letters, digits, - or _ (no slashes or dots)");
    if (typeof mo.outDir !== "string" || !mo.outDir) te("outDir must be a folder path");
    const outDir = path.resolve(mo.outDir);
    if (busyDirs.has(outDir)) lme("out-dir-busy", "another make() is writing into " + outDir);
    busyDirs.add(outDir);
    try {
      const mk = readMarker(outDir, mo.name);
      const ctx = { name: mo.name, description, outDir, cur: null, files: null, notes: [], kept: false, previewed: 0, busy: false, first: mk.attempts + 1 };
      const a = await runAttempt(ctx, mk.attempts + 1, [], null);
      ctx.files = writeAttempt(ctx, a);
      ctx.cur = a;
      return makeDraft(ctx);
    } finally { busyDirs.delete(outDir); }
  }

  function makeDraft(ctx) {
    const draft = {
      get name() { return ctx.name; },
      get description() { return ctx.description; },
      get attempt() { return ctx.cur.attempt; },
      get check() { return ctx.cur.check; },
      get problems() { return ctx.cur.problems; },
      get warnings() { return ctx.cur.warnings; },
      get issues() { return ctx.cur.issues; },
      get level() { return ctx.cur.level; },
      get changes() { return ctx.cur.changes; },
      get notes() { return ctx.notes.slice(); },
      get files() { return ctx.files; },
      get previewed() { return ctx.previewed === ctx.cur.attempt; },
      get kept() { return ctx.kept; },
      get bot() { return ctx.cur.bot; },
      async preview(p) {
        if (typeof p !== "string" || !/\.png$/i.test(p)) te("preview(path) needs a .png path");
        const abs = path.resolve(p), rel = path.relative(ctx.outDir, abs);
        if (!rel.startsWith("..") && !path.isAbsolute(rel) && /^(kept|attempt-\d+)([\\/]|$)/.test(rel)) lme("bad-preview-path", "the preview can't go inside kept/ or an attempt folder");
        const a = ctx.cur;
        const r = renderPreview({ name: ctx.name, attempt: a.attempt, level: a.level, check: a.check, problems: a.problems, warnings: a.warnings, parts, bot: a.bot });
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, encodePNG(r.image));
        ctx.previewed = a.attempt;
        return Object.freeze({ path: abs, status: r.status, width: r.image.width, height: r.image.height, attempt: a.attempt, lines: Object.freeze(r.lines.slice()) });
      },
      async redo(note) {
        if (typeof note !== "string" || !note.trim()) te("redo(note) needs the change in words, e.g. \"make wave 3 harder\"");
        if (note.length > LIMITS.note) te("the note is longer than " + LIMITS.note + " characters");
        if (ctx.kept) lme("already-kept", "this level is kept already; start a new make() for a new level");
        if (ctx.busy) lme("busy", "a redo() is already running for this draft");
        if (ctx.cur.attempt - ctx.first + 1 >= maxAttempts) lme("too-many-attempts", "this draft has had " + maxAttempts + " attempts (maxAttempts)");
        ctx.busy = true;
        try {
          const notes = ctx.notes.concat([note]);
          const a = await runAttempt(ctx, ctx.cur.attempt + 1, notes, ctx.cur);
          const files = writeAttempt(ctx, a);
          ctx.notes = notes; ctx.cur = a; ctx.files = files;
          return draft;
        } finally { ctx.busy = false; }
      },
      keep(ko) {
        if (ko !== undefined && !isObj(ko)) te("keep() takes nothing or { override, note }");
        const o = ko || {};
        if (o.override !== undefined && (typeof o.override !== "string" || !o.override.trim())) te("override must be a reason, in words");
        if (o.note !== undefined && typeof o.note !== "string") te("note must be a string");
        if (ctx.kept) lme("already-kept", "this level is kept already");
        if (ctx.busy) lme("busy", "a redo() is still running; wait for it, preview it, then keep");
        const a = ctx.cur;
        if (!a.level || !a.check.loads) lme("not-loadable", "this draft didn't load (" + (a.problems[0] || "no level") + "); fix it with redo() first. An override can't keep a level that doesn't load.", { problems: a.problems });
        if (ctx.previewed !== a.attempt) lme("not-previewed", "preview() attempt " + a.attempt + " before keep(): nothing is kept unseen");
        if ((a.problems.length || !a.check.beatable) && !o.override) lme("check-failed", "the check failed: " + a.problems.join(" ") + " Fix it with redo(), or keep({ override: \"why\" }) to keep it anyway.", { problems: a.problems });
        const file = path.join(ctx.outDir, "kept", ctx.name + ".json");
        const out = { ...clone(a.level), proof: { replay: a.check.replay, beatable: a.check.beatable, reproduced: a.check.reproduced, seconds: a.check.seconds, difficulty: a.check.difficulty, enemies: a.check.enemies, attempt: a.attempt }, keep: { note: o.note || null, override: o.override || null, problems: a.problems.slice(), warnings: a.warnings.slice() } };
        writeJSON(file, out);
        writeJSON(path.join(ctx.outDir, "draft.json"), { tool: "level-maker-v1", name: ctx.name, description: ctx.description, attempts: a.attempt, kept: true });
        ctx.kept = true;
        const relp = path.relative(process.cwd(), file).split(path.sep).join("/");
        const snippet = "const level = JSON.parse(fs.readFileSync(" + JSON.stringify(relp) + ", \"utf8\"));  // or assets.get(...)\napplyLighting(lights, level, parts);  // each wave: createLevel(level.waves[i].formation.text, level.waves[i].formation.legend)";
        return deepFreeze({ name: ctx.name, path: file, json: JSON.stringify(out, null, 2) + "\n", level: clone(out), check: a.check, attempt: a.attempt, override: o.override || null, snippet });
      },
    };
    return Object.freeze(draft);
  }
  return Object.freeze({ make, parts, writer, NAME, VERSION });
}
export { inspectCode as inspectReplay };
/** Small drawing helpers used by the preview (extras): raster(w, h, rgb) -> { width, height, data }, drawText(img, x, y, str, rgb, scale), drawRect(img, x, y, w, h, rgb). */
export { raster as makeRaster, text as drawText, rect as drawRect };
export default { createLevelMaker, phraseWriter, parseDescription, applyNote, validateLevel, checkLevel, proveLevel, playLevel, makeBot, renderPreview, previewStatus, encodePNG, applyLighting, countEnemies, diffLevels, readParts, LIGHT_PRESETS, SCHEMA, FORMAT, LevelMakerError, NAME, VERSION, DEFAULTS, LIMITS, LENGTHS, PROFILES, DIFFICULTY, PREVIEW, hash32, attemptSeed };
