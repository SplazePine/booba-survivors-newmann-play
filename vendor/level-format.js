/**
 * Level Format v1 (0.1.0-proposed) - a text-grid level format. Logic only: paints nothing.
 * createLevel(text, legend) -> { width, height, at, find, set, toText, each, names, legend, inBounds }.
 * Every rule not fixed by the frozen usage example is Gametools' proposal (see MANIFEST.md / ASSUMPTIONS.md).
 * No imports, no clock, no random, no DOM.
 */
export const VERSION = "0.1.0-proposed";
export const NAME = "LevelFormat";

export class LevelError extends Error {
  constructor(code, message, info) {
    super(message);
    this.name = "LevelError";
    this.code = code;
    if (info) for (const k of Object.keys(info)) this[k] = info[k];
  }
}

const isBlank = (line) => /^[ \t]*$/.test(line);

function commonPrefix(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(0, i);
}

/** Copy the legend into a Map: one character -> one name. */
function readLegend(legend) {
  if (legend === null || typeof legend !== "object" || Array.isArray(legend)) {
    throw new LevelError("bad-legend", "legend must be an object like { \"#\": \"wall\" }");
  }
  const m = new Map();
  for (const key of Object.keys(legend)) {
    if (Array.from(key).length !== 1) throw new LevelError("bad-legend", "legend key must be exactly one character: " + JSON.stringify(key), { char: key }); // FIX:KEY_MULTI
    if (/\s/.test(key)) throw new LevelError("bad-legend", "legend key must not be whitespace: " + JSON.stringify(key), { char: key }); // FIX:KEY_WS
    const name = legend[key];
    if (typeof name !== "string" || name === "") throw new LevelError("bad-legend", "legend name for " + JSON.stringify(key) + " must be a non-empty string", { char: key });
    m.set(key, name);
  }
  if (m.size === 0) throw new LevelError("bad-legend", "legend is empty");
  return m;
}

/** Text -> array of rows, each an array of single characters. Throws LevelError. */
function parseRows(text, map, opts) {
  const raw = text.replace(/\r\n?/g, "\n").split("\n"); // FIX:CRLF
  let a = 0;
  let b = raw.length;
  while (a < b && isBlank(raw[a])) a++; // FIX:EDGE_START
  while (b > a && isBlank(raw[b - 1])) b--; // FIX:EDGE_END
  const lines = raw.slice(a, b);
  if (lines.length === 0) throw new LevelError("empty", "level text has no rows");
  for (let i = 0; i < lines.length; i++) {
    if (isBlank(lines[i])) throw new LevelError("blank-row", "blank line inside the level (row " + i + ")", { row: i, y: i }); // FIX:BLANK_MID
  }
  let indent = null;
  for (const l of lines) {
    const p = l.match(/^[ \t]*/)[0];
    indent = indent === null ? p : commonPrefix(indent, p); // FIX:INDENT
  }
  const rows = lines.map((l) => Array.from(l.slice(indent.length).replace(/[ \t]+$/, ""))); // FIX:STRIP
  for (let y = 0; y < rows.length; y++) { // unknown characters are reported before ragged rows
    for (let x = 0; x < rows[y].length; x++) {
      if (!map.has(rows[y][x])) throw new LevelError("unknown-char", "unknown character " + JSON.stringify(rows[y][x]) + " at x=" + x + " y=" + y, { x: x, y: y, char: rows[y][x] }); // FIX:UNKNOWN
    }
  }
  let width = 0;
  for (const r of rows) if (r.length > width) width = r.length;
  const ragged = opts.ragged === "pad" ? "pad" : "error";
  let padChar = null;
  if (ragged === "pad") {
    padChar = opts.pad;
    if (typeof padChar !== "string" || !map.has(padChar)) throw new LevelError("bad-options", "ragged: \"pad\" needs pad set to a legend key");
  }
  for (let y = 0; y < rows.length; y++) {
    if (rows[y].length === width) continue;
    if (ragged === "pad") { while (rows[y].length < width) rows[y].push(padChar); continue; } // FIX:PAD
    throw new LevelError("ragged", "row " + y + " has " + rows[y].length + " cells, expected " + width, { y: y, row: y, width: rows[y].length, expected: width }); // FIX:RAGGED
  }
  return rows;
}

export function createLevel(text, legend, options) {
  if (typeof text !== "string") throw new LevelError("bad-text", "level text must be a string");
  const opts = options && typeof options === "object" ? options : {};
  const map = readLegend(legend); // FIX:LEGEND_COPY
  const rows = parseRows(text, map, opts);
  const width = rows[0].length;
  const height = rows.length;
  const flat = [];
  for (const r of rows) for (const c of r) flat.push(c);
  const cells = flat; // FIX:CELLS
  let index = null; // char -> ascending flat positions; rebuilt lazily, dropped by set()

  const inBounds = (x, y) => {
    if (typeof x !== "number" || typeof y !== "number") return false;
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false; // FIX:INT
    if (x < 0 || y < 0) return false; // FIX:NEG
    if (x >= width || y >= height) return false; // FIX:BOUNDS
    return true;
  };

  const charsFor = (name) => {
    const set = new Set();
    for (const [c, n] of map) if (n === name) set.add(c); // FIX:ALIASES
    return set;
  };
  const firstChar = (name) => {
    for (const [c, n] of map) if (n === name) return c;
    return undefined;
  };

  const buildIndex = () => {
    index = new Map();
    for (let i = 0; i < cells.length; i++) {
      const list = index.get(cells[i]);
      if (list) list.push(i); else index.set(cells[i], [i]);
    }
  };

  const at = (x, y) => {
    if (!inBounds(x, y)) return null;
    const n = map.get(cells[y * width + x]);
    return n === undefined ? null : n;
  };

  const find = (name) => {
    if (typeof name !== "string") return [];
    if (index === null) buildIndex();
    const pos = [];
    for (const c of charsFor(name)) { const l = index.get(c); if (l) for (const p of l) pos.push(p); }
    pos.sort((p, q) => p - q); // FIX:ORDER
    const out = []; // FIX:FRESH
    for (const p of pos) out.push({ x: p % width, y: Math.floor(p / width) });
    return out;
  };

  const set = (x, y, name) => {
    if (!inBounds(x, y)) return false; // FIX:SET_BOUNDS
    const c = typeof name === "string" ? firstChar(name) : undefined;
    if (c === undefined) return false; // FIX:SET_NAME
    cells[y * width + x] = c;
    index = null; // FIX:INVALIDATE
    return true;
  };

  const toText = () => {
    const src = cells; // FIX:LIVE_TEXT
    const lines = [];
    for (let y = 0; y < height; y++) lines.push(src.slice(y * width, (y + 1) * width).join(""));
    return lines.join("\n");
  };

  const each = (fn) => {
    if (typeof fn !== "function") return 0; // FIX:EACH_FN
    let n = 0;
    for (let i = 0; i < cells.length; i++) { fn(map.get(cells[i]), i % width, Math.floor(i / width)); n++; }
    return n;
  };

  const names = () => {
    const out = [];
    for (const n of map.values()) if (out.indexOf(n) < 0) out.push(n);
    return out;
  };

  const legendCopy = () => {
    const o = {};
    for (const [c, n] of map) o[c] = n;
    return o;
  };

  return Object.freeze({ width: width, height: height, at: at, find: find, set: set, toText: toText, each: each, names: names, legend: legendCopy, inBounds: inBounds });
}

export default { createLevel, LevelError, VERSION, NAME };
