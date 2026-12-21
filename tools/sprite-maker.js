// Sprite Maker v1 (0.1.0-proposed) — generic drop-in brick. Status PROPOSED, not DONE.
// Turns PNG art (Grok Imagine or code-drawn) into one sprite sheet: removes the plain background (flood from the edges),
// trims, scales every frame by one shared scale to fit the cell (aspect kept), places frames on a shared baseline in a
// row-major grid, and writes the sheet PNG plus plain frame data (JSON). Node built-ins only: node:fs, node:path, node:zlib.
// Look Mode: it never repaints art. It only changes alpha (background removal and a one-pixel soft edge with RGB kept),
// trims, scales to fit, pads and places. With no scaling, every kept pixel's RGB is byte-identical to the source.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export const NAME = "sprite-maker";
export const VERSION = "1.2.0-proposed";
export const LIMITS = Object.freeze({ maxSide: 8192, maxPixels: 40000000, maxSheetSide: 16384, maxSheetPixels: 67108864 });
export const DEFAULTS = Object.freeze({ background: "auto", padding: 1, anchor: "bottom", resample: "smooth", upscale: false, edge: "soft", fps: 12, json: true, tolerance: 24 });
const TMIN = 16;
const TMAX = 48;

export class SpriteError extends Error {
  constructor(code, message) { super(message); this.name = "SpriteError"; this.code = code; }
}
const fail = (code, msg) => { throw new SpriteError(code, msg); };

// ------------------------------------------------------------------ CRC32
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(buf, start = 0, end = buf.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ------------------------------------------------------------------ PNG decode (all colour types, depths 1-16, tRNS, Adam7)
const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

function sniff(b) {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "a JPEG";
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "a GIF";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return "a WebP";
  return "not a PNG";
}
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

export function decodePNG(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  for (let i = 0; i < 8; i++) if (b[i] !== SIG[i]) fail("not-png", "file is " + sniff(b) + " (only PNG is read; save or convert the art as PNG)");
  let pos = 8, hdr = null, plte = null, trns = null, ended = false;
  const idat = [];
  while (pos < b.length) {
    if (pos + 12 > b.length) fail("corrupt", "PNG is truncated (chunk header cut off)");
    const len = u32(b, pos), type = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
    if (len > b.length - pos - 12) fail("corrupt", "PNG is truncated (" + type + " chunk runs past the end of the file)");
    const d0 = pos + 8, d1 = d0 + len;
    if (crc32(b, pos + 4, d1) !== u32(b, d1)) fail("corrupt", "PNG chunk " + type + " fails its CRC check (damaged file)");
    if (!hdr && type !== "IHDR") fail("corrupt", "PNG does not start with IHDR");
    if (type === "IHDR") {
      if (len !== 13) fail("corrupt", "bad IHDR length");
      hdr = { w: u32(b, d0), h: u32(b, d0 + 4), depth: b[d0 + 8], ct: b[d0 + 9], comp: b[d0 + 10], filt: b[d0 + 11], il: b[d0 + 12] };
      if (!CHANNELS[hdr.ct] && hdr.ct !== 0) fail("corrupt", "unknown PNG colour type " + hdr.ct);
      if (!(DEPTHS[hdr.ct] || []).includes(hdr.depth)) fail("corrupt", "bit depth " + hdr.depth + " is not valid for colour type " + hdr.ct);
      if (hdr.comp !== 0 || hdr.filt !== 0 || hdr.il > 1) fail("corrupt", "unknown PNG compression, filter or interlace method");
      if (hdr.w < 1 || hdr.h < 1) fail("corrupt", "PNG has zero width or height");
      if (hdr.w > LIMITS.maxSide || hdr.h > LIMITS.maxSide || hdr.w * hdr.h > LIMITS.maxPixels) fail("too-big", "image is " + hdr.w + "x" + hdr.h + "; the limit is " + LIMITS.maxSide + " px per side and " + LIMITS.maxPixels + " pixels");
    } else if (type === "PLTE") {
      if (len % 3 || len === 0 || len > 768) fail("corrupt", "bad PLTE length");
      plte = b.subarray(d0, d1);
    } else if (type === "tRNS") {
      trns = b.subarray(d0, d1);
    } else if (type === "IDAT") {
      idat.push(b.subarray(d0, d1));
    } else if (type === "IEND") {
      ended = true; break;
    } else if (!(b[pos + 4] & 0x20)) {
      fail("corrupt", "unknown critical PNG chunk " + type);
    }
    pos = d1 + 4;
  }
  if (!hdr) fail("corrupt", "PNG has no IHDR");
  if (!ended) fail("corrupt", "PNG is truncated (no IEND)");
  if (!idat.length) fail("corrupt", "PNG has no image data");
  if (hdr.ct === 3 && !plte) fail("corrupt", "palette PNG without PLTE");
  const { w, h, depth, ct, il } = hdr;
  const ch = CHANNELS[ct], bpp = Math.max(1, (ch * depth) >> 3);
  const stride = (pw) => Math.ceil((pw * ch * depth) / 8);
  const passes = il ? ADAM7.map(([x0, y0, dx, dy]) => [x0, y0, dx, dy, Math.ceil((w - x0) / dx) > 0 ? Math.ceil((w - x0) / dx) : 0, Math.ceil((h - y0) / dy) > 0 ? Math.ceil((h - y0) / dy) : 0]) : [[0, 0, 1, 1, w, h]];
  let expected = 0;
  for (const p of passes) if (p[4] && p[5]) expected += p[5] * (1 + stride(p[4]));
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: expected }); }
  catch (e) {
    if (e && (e.code === "ERR_BUFFER_TOO_LARGE" || e instanceof RangeError)) fail("too-big", "image data inflates past the size the header promises (decompression bomb or damaged file)");
    fail("corrupt", "image data does not decompress (" + (e && e.message ? e.message : "zlib error") + ")");
  }
  if (raw.length !== expected) fail("corrupt", "image data is " + raw.length + " bytes, expected " + expected);
  const out = new Uint8Array(w * h * 4);
  // palette / transparency tables
  let pal = null;
  if (ct === 3) {
    const n = plte.length / 3;
    pal = new Uint8Array(256 * 4);
    for (let i = 0; i < n; i++) { pal[i * 4] = plte[i * 3]; pal[i * 4 + 1] = plte[i * 3 + 1]; pal[i * 4 + 2] = plte[i * 3 + 2]; pal[i * 4 + 3] = 255; }
    if (trns) for (let i = 0; i < trns.length && i < n; i++) pal[i * 4 + 3] = trns[i];
    pal.n = n;
  }
  const key = trns && (ct === 0 || ct === 2) ? (ct === 0 ? [(trns[0] << 8) | trns[1]] : [(trns[0] << 8) | trns[1], (trns[2] << 8) | trns[3], (trns[4] << 8) | trns[5]]) : null;
  const max = (1 << depth) - 1;
  const to8 = depth === 16 ? (v) => Math.round(v / 257) : depth === 8 ? (v) => v : (v) => Math.round((v * 255) / max);
  let off = 0;
  for (const [x0, y0, dx, dy, pw, ph] of passes) {
    if (!pw || !ph) continue;
    const sl = stride(pw);
    let prev = new Uint8Array(sl), cur = new Uint8Array(sl);
    for (let y = 0; y < ph; y++) {
      const ft = raw[off++];
      for (let i = 0; i < sl; i++) {
        const x = raw[off + i], a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        let v;
        if (ft === 0) v = x;
        else if (ft === 1) v = x + a;
        else if (ft === 2) v = x + up;
        else if (ft === 3) v = x + ((a + up) >> 1);
        else if (ft === 4) {
          const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c);
        } else fail("corrupt", "unknown row filter " + ft);
        cur[i] = v & 255;
      }
      off += sl;
      const sample = depth === 16 ? (i) => (cur[i * 2] << 8) | cur[i * 2 + 1] : depth === 8 ? (i) => cur[i] : (i) => (cur[(i * depth) >> 3] >> (8 - depth - ((i * depth) & 7))) & max;
      const oy = y0 + y * dy;
      for (let x = 0; x < pw; x++) {
        const o = (oy * w + x0 + x * dx) * 4, s = x * ch;
        if (ct === 3) {
          const idx = sample(s);
          if (idx >= pal.n) fail("corrupt", "palette index " + idx + " is out of range");
          out[o] = pal[idx * 4]; out[o + 1] = pal[idx * 4 + 1]; out[o + 2] = pal[idx * 4 + 2]; out[o + 3] = pal[idx * 4 + 3];
        } else if (ct === 0) {
          const g = sample(s), v = to8(g);
          out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = key && key[0] === g ? 0 : 255;
        } else if (ct === 2) {
          const r = sample(s), g = sample(s + 1), bl = sample(s + 2);
          out[o] = to8(r); out[o + 1] = to8(g); out[o + 2] = to8(bl); out[o + 3] = key && key[0] === r && key[1] === g && key[2] === bl ? 0 : 255;
        } else if (ct === 4) {
          const v = to8(sample(s)); out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = to8(sample(s + 1));
        } else {
          out[o] = to8(sample(s)); out[o + 1] = to8(sample(s + 1)); out[o + 2] = to8(sample(s + 2)); out[o + 3] = to8(sample(s + 3));
        }
      }
      const t = prev; prev = cur; cur = t;
    }
  }
  return { width: w, height: h, data: out, info: { colorType: ct, bitDepth: depth, interlace: il } };
}

// ------------------------------------------------------------------ PNG encode (RGBA 8-bit, deterministic)
function chunk(type, data) {
  const c = Buffer.alloc(12 + data.length);
  c.writeUInt32BE(data.length, 0); c.write(type, 4, "latin1"); Buffer.from(data.buffer, data.byteOffset, data.length).copy(c, 8);
  c.writeUInt32BE(crc32(c, 4, 8 + data.length), 8 + data.length);
  return c;
}
export function encodePNG(img) {
  const { width: w, height: h, data } = img;
  const sl = w * 4, raw = Buffer.alloc(h * (sl + 1)), cand = [0, 1, 2, 3, 4].map(() => Buffer.alloc(sl));
  for (let y = 0; y < h; y++) {
    const r0 = y * sl, p0 = (y - 1) * sl;
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const o = cand[f]; let sum = 0;
      for (let i = 0; i < sl; i++) {
        const x = data[r0 + i], a = i >= 4 ? data[r0 + i - 4] : 0, up = y ? data[p0 + i] : 0, c = y && i >= 4 ? data[p0 + i - 4] : 0;
        let pr;
        if (f === 0) pr = 0; else if (f === 1) pr = a; else if (f === 2) pr = up; else if (f === 3) pr = (a + up) >> 1;
        else { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
        const v = (x - pr) & 255; o[i] = v; sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
    }
    raw[y * (sl + 1)] = best; cand[best].copy(raw, y * (sl + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from(SIG), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// ------------------------------------------------------------------ background removal
function solve6(A, bv) {
  const n = 6, M = A.map((row, i) => [...row, bv[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-9) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((row, i) => row[n] / row[i]);
}
const median = (a) => { if (!a.length) return 0; const s = Float64Array.from(a).sort(); return s[s.length >> 1]; };
const quant = (a, q) => { if (!a.length) return 0; const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

/** A smooth background model (quadratic surface per channel) fitted to border pixels. model(x, y) -> [r, g, b]. */
function fitModel(img, pts) {
  const { width: w, height: h, data } = img;
  const U = (x) => (w > 1 ? (x / (w - 1)) * 2 - 1 : 0), V = (y) => (h > 1 ? (y / (h - 1)) * 2 - 1 : 0);
  const phi = (x, y) => { const u = U(x), v = V(y); return [1, u, v, u * u, u * v, v * v]; };
  const A = Array.from({ length: 6 }, () => new Array(6).fill(0)), B = [new Array(6).fill(0), new Array(6).fill(0), new Array(6).fill(0)];
  for (const p of pts) {
    const f = phi(p % w, (p / w) | 0);
    for (let i = 0; i < 6; i++) { for (let j = 0; j < 6; j++) A[i][j] += f[i] * f[j]; for (let c = 0; c < 3; c++) B[c][i] += f[i] * data[p * 4 + c]; }
  }
  const co = [0, 1, 2].map((c) => solve6(A, B[c]));
  if (co.some((x) => !x)) {
    const m = [0, 1, 2].map((c) => median(pts.map((p) => data[p * 4 + c])));
    return () => m;
  }
  return (x, y) => { const f = phi(x, y); return co.map((k) => k[0] * f[0] + k[1] * f[1] + k[2] * f[2] + k[3] * f[3] + k[4] * f[4] + k[5] * f[5]); };
}
const cheb = (data, p, m) => Math.max(Math.abs(data[p * 4] - m[0]), Math.abs(data[p * 4 + 1] - m[1]), Math.abs(data[p * 4 + 2] - m[2]));

function borderIdx(w, h) {
  const out = [];
  for (let x = 0; x < w; x++) { out.push(x); if (h > 1) out.push((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { out.push(y * w); if (w > 1) out.push(y * w + w - 1); }
  return out;
}

function parseColor(bg) {
  if (Array.isArray(bg)) return bg.length === 3 && bg.every((v) => Number.isInteger(v) && v >= 0 && v <= 255) ? bg.slice() : null;
  if (typeof bg === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(bg)) {
    let s = bg.slice(1); if (s.length === 3) s = s.split("").map((c) => c + c).join("");
    return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
  }
  if (bg && typeof bg === "object" && bg.color !== undefined) return parseColor(bg.color);
  return null;
}

/** Remove the background of one frame. Returns a new RGBA image (RGB of kept pixels untouched) plus info. */
export function removeBackground(img, background = "auto", edge = "soft") {
  const { width: w, height: h } = img, src = img.data, n = w * h;
  const data = new Uint8Array(src);
  const info = { mode: "none", threshold: 0, removed: 0, ring: 0 };
  if (background === "none") return { img: { width: w, height: h, data }, info };
  const border = borderIdx(w, h);
  let model, T;
  const color = parseColor(background);
  if (color) {
    model = () => color; T = background && typeof background === "object" && !Array.isArray(background) && background.tolerance !== undefined ? background.tolerance : DEFAULTS.tolerance;
    info.mode = "color";
  } else {
    const opaque = border.filter((p) => src[p * 4 + 3] >= 16);
    if (opaque.length < border.length * 0.5) { info.mode = "alpha"; return { img: { width: w, height: h, data }, info }; }
    let inl = opaque, m = fitModel(img, inl), res = [];
    for (let it = 0; it < 3; it++) {
      res = opaque.map((p) => cheb(src, p, m((p % w), (p / w) | 0)));
      const cut = Math.max(10, 2.5 * median(res));
      inl = opaque.filter((_, i) => res[i] <= cut);
      if (inl.length < 6) break;
      m = fitModel(img, inl);
    }
    res = opaque.map((p) => cheb(src, p, m((p % w), (p / w) | 0)));
    const cut = Math.max(10, 2.5 * median(res));
    const q90 = quant(res.filter((r) => r <= cut), 0.9);
    T = Math.max(TMIN, Math.min(TMAX, Math.round(2 * q90 + 12)));
    const within = res.filter((r) => r <= T).length + (border.length - opaque.length);
    if (within < border.length * 0.6) fail("busy-background", "the background is not plain: only " + Math.round((100 * within) / border.length) + "% of the border matches one smooth colour (use background: \"none\" or a colour)");
    model = m; info.mode = "auto";
  }
  info.threshold = T;
  const bg = new Uint8Array(n), isBg = (p) => src[p * 4 + 3] < 16 || cheb(src, p, model(p % w, (p / w) | 0)) <= T;
  // Flood fill from every edge pixel (4-connected). Never a global colour key: pixels that match the background but are
  // enclosed by the subject stay.
  const stack = [];
  for (const p of border) if (!bg[p] && isBg(p)) { bg[p] = 1; stack.push(p); }
  while (stack.length) {
    const p = stack.pop(), x = p % w, y = (p / w) | 0;
    if (x > 0 && !bg[p - 1] && isBg(p - 1)) { bg[p - 1] = 1; stack.push(p - 1); }
    if (x < w - 1 && !bg[p + 1] && isBg(p + 1)) { bg[p + 1] = 1; stack.push(p + 1); }
    if (y > 0 && !bg[p - w] && isBg(p - w)) { bg[p - w] = 1; stack.push(p - w); }
    if (y < h - 1 && !bg[p + w] && isBg(p + w)) { bg[p + w] = 1; stack.push(p + w); }
  }
  // Soft edge: kept pixels touching removed background get alpha = estimated coverage. RGB is never changed.
  if (edge === "soft") {
    for (let p = 0; p < n; p++) {
      if (bg[p] || src[p * 4 + 3] === 0) continue;
      const x = p % w, y = (p / w) | 0;
      if (!((x > 0 && bg[p - 1]) || (x < w - 1 && bg[p + 1]) || (y > 0 && bg[p - w]) || (y < h - 1 && bg[p + w]))) continue;
      const b = model(x, y);
      // Coverage = where this pixel sits on the line from the background colour to a kept neighbour's colour. Pick the
      // neighbour that explains it best; a pixel far off every such line is its own colour and stays fully opaque.
      let cov = 1, best = Infinity;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (!(dx || dy) || xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const q = yy * w + xx;
        if (bg[q] || cheb(src, q, b) <= T) continue;
        let num = 0, den = 0;
        for (let c = 0; c < 3; c++) { const sv = src[q * 4 + c] - b[c]; num += (src[p * 4 + c] - b[c]) * sv; den += sv * sv; }
        const k = Math.max(0, Math.min(1, num / den));
        let off = 0;
        for (let c = 0; c < 3; c++) off = Math.max(off, Math.abs(src[p * 4 + c] - (b[c] + k * (src[q * 4 + c] - b[c]))));
        if (off < best) { best = off; cov = k; }
      }
      if (best > T || cov >= 0.9) continue;
      const a = Math.max(1, Math.round(Math.max(0, cov) * 255));
      if (a < data[p * 4 + 3]) { data[p * 4 + 3] = a; info.ring++; }
    }
  }
  for (let p = 0; p < n; p++) if (bg[p]) { data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = data[p * 4 + 3] = 0; info.removed++; }
  return { img: { width: w, height: h, data }, info };
}

// ------------------------------------------------------------------ trim, scale, place
function bbox(img) {
  const { width: w, height: h, data } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
const px = (img, x, y) => (x < 0 || y < 0 || x >= img.width || y >= img.height ? -1 : (y * img.width + x) * 4);

/** Resample region r of img to ow x oh. Same size: exact copy. Shrink (smooth): premultiplied area filter. Grow or nearest: nearest. */
function resample(img, r, ow, oh, mode) {
  const out = new Uint8Array(ow * oh * 4), d = img.data;
  if (ow === r.w && oh === r.h) {
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) { const s = px(img, r.x + x, r.y + y); if (s >= 0) out.set(d.subarray(s, s + 4), (y * ow + x) * 4); }
    return out;
  }
  const kx = r.w / ow, ky = r.h / oh;
  if (mode === "nearest" || kx < 1 || ky < 1) {
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
      const s = px(img, r.x + Math.min(r.w - 1, Math.floor((x + 0.5) * kx)), r.y + Math.min(r.h - 1, Math.floor((y + 0.5) * ky)));
      if (s >= 0) out.set(d.subarray(s, s + 4), (y * ow + x) * 4);
    }
    return out;
  }
  for (let y = 0; y < oh; y++) {
    const sy0 = y * ky, sy1 = (y + 1) * ky;
    for (let x = 0; x < ow; x++) {
      const sx0 = x * kx, sx1 = (x + 1) * kx;
      let wa = 0, wr = 0, wg = 0, wb = 0, ws = 0;
      for (let yy = Math.floor(sy0); yy < sy1; yy++) {
        const fy = Math.min(yy + 1, sy1) - Math.max(yy, sy0);
        for (let xx = Math.floor(sx0); xx < sx1; xx++) {
          const fw = (Math.min(xx + 1, sx1) - Math.max(xx, sx0)) * fy;
          ws += fw;
          const s = px(img, r.x + xx, r.y + yy);
          if (s < 0) continue;
          const a = d[s + 3] * fw;
          wa += a; wr += d[s] * a; wg += d[s + 1] * a; wb += d[s + 2] * a;
        }
      }
      const o = (y * ow + x) * 4;
      if (wa > 0) { out[o] = Math.round(wr / wa); out[o + 1] = Math.round(wg / wa); out[o + 2] = Math.round(wb / wa); out[o + 3] = Math.round(wa / ws); }
      if (!out[o + 3]) out[o] = out[o + 1] = out[o + 2] = 0;
    }
  }
  return out;
}

// ------------------------------------------------------------------ options
const KNOWN = ["input", "frameSize", "background", "output", "padding", "anchor", "resample", "upscale", "edge", "columns", "cut", "fps", "name", "json"];
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
function checkOptions(o) {
  const te = (m) => { throw new TypeError("makeSprites: " + m); };
  if (!o || typeof o !== "object") te("options must be an object");
  for (const k of Object.keys(o)) if (!KNOWN.includes(k)) te("unknown option \"" + k + "\" (known: " + KNOWN.join(", ") + ")");
  const input = typeof o.input === "string" ? [o.input] : o.input;
  if (!Array.isArray(input) || !input.length) te("input must be a non-empty array of PNG paths, PNG bytes or { width, height, data } images");
  if (!isInt(o.frameSize, 1, 4096)) te("frameSize must be a whole number from 1 to 4096");
  const F = o.frameSize;
  const background = o.background === undefined ? DEFAULTS.background : o.background;
  if (!(background === "auto" || background === "none" || parseColor(background))) te("background must be \"auto\", \"none\", \"#rrggbb\", [r, g, b] or { color, tolerance }");
  if (background && typeof background === "object" && !Array.isArray(background) && background.tolerance !== undefined && !(typeof background.tolerance === "number" && background.tolerance >= 0 && background.tolerance <= 255)) te("background.tolerance must be 0-255");
  if (o.output !== undefined && !(typeof o.output === "string" && /\.png$/i.test(o.output))) te("output must be a path ending in .png");
  const padding = o.padding === undefined ? Math.min(DEFAULTS.padding, Math.floor((F - 1) / 2)) : o.padding;
  if (!isInt(padding, 0, Math.floor((F - 1) / 2))) te("padding must be a whole number from 0 to " + Math.floor((F - 1) / 2));
  const anchor = o.anchor === undefined ? DEFAULTS.anchor : o.anchor;
  if (anchor !== "bottom" && anchor !== "source") te("anchor must be \"bottom\" or \"source\"");
  const resampleMode = o.resample === undefined ? DEFAULTS.resample : o.resample;
  if (resampleMode !== "smooth" && resampleMode !== "nearest") te("resample must be \"smooth\" or \"nearest\"");
  if (o.upscale !== undefined && typeof o.upscale !== "boolean") te("upscale must be true or false");
  const edge = o.edge === undefined ? DEFAULTS.edge : o.edge;
  if (edge !== "soft" && edge !== "hard") te("edge must be \"soft\" or \"hard\"");
  if (o.columns !== undefined && !isInt(o.columns, 1, 1 << 20)) te("columns must be a whole number from 1");
  if (o.cut !== undefined && !(o.cut && isInt(o.cut.cols, 1, 4096) && isInt(o.cut.rows, 1, 4096))) te("cut must be { cols, rows } with whole numbers from 1");
  if (o.fps !== undefined && !(typeof o.fps === "number" && o.fps > 0 && o.fps <= 1000)) te("fps must be a number above 0");
  if (o.name !== undefined && !(typeof o.name === "string" && /^[A-Za-z0-9_.-]+$/.test(o.name))) te("name must be letters, digits, _ . or -");
  if (o.json !== undefined && typeof o.json !== "boolean") te("json must be true or false");
  return { input, output: o.output, F, background, padding, anchor, resampleMode, upscale: !!o.upscale, edge, columns: o.columns, cut: o.cut, fps: o.fps === undefined ? DEFAULTS.fps : o.fps, json: o.json === undefined ? DEFAULTS.json : o.json };
}

function realish(p) { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } }

function loadOne(item, i, outAbs) {
  let name = "input-" + i, file = null, img;
  if (typeof item === "string" || (item && typeof item === "object" && typeof item.path === "string")) {
    file = typeof item === "string" ? item : item.path;
    name = item.name || path.basename(file).replace(/\.[^.]*$/, "") || name;
    if (outAbs && realish(file) === realish(outAbs)) fail("is-output", "this input is the output sheet itself (a re-run must not pack the old sheet)");
    let bytes;
    try { bytes = fs.readFileSync(file); } catch (e) { fail("read", e && e.code === "ENOENT" ? "file not found" : e && e.code === "EISDIR" ? "is a folder, not a PNG" : "cannot read the file (" + (e && e.code) + ")"); }
    img = decodePNG(bytes);
  } else if (item instanceof Uint8Array || item instanceof ArrayBuffer) {
    img = decodePNG(item);
  } else if (item && typeof item === "object" && Number.isInteger(item.width) && Number.isInteger(item.height) && item.data) {
    if (item.name) name = String(item.name);
    if (item.width < 1 || item.height < 1 || item.width > LIMITS.maxSide || item.height > LIMITS.maxSide) fail("too-big", "image size " + item.width + "x" + item.height + " is out of range");
    if (item.data.length !== item.width * item.height * 4) fail("bad-image", "data must hold width x height x 4 RGBA bytes");
    img = { width: item.width, height: item.height, data: new Uint8Array(item.data) };
  } else if (item && typeof item === "object" && item.data instanceof Uint8Array) {
    if (item.name) name = String(item.name);
    img = decodePNG(item.data);
  } else fail("bad-input", "input must be a PNG path, PNG bytes or a { width, height, data } image");
  return { name, file, img };
}

function cutGrid(src, cut, warnings, at) {
  const { width: w, height: h } = src.img, cw = Math.floor(w / cut.cols), chh = Math.floor(h / cut.rows);
  if (cw < 1 || chh < 1) fail("bad-cut", "image " + w + "x" + h + " is too small to cut into " + cut.cols + "x" + cut.rows);
  if (w % cut.cols || h % cut.rows) warnings.push({ index: at, name: src.name, code: "cut-remainder", reason: "image " + w + "x" + h + " does not divide into " + cut.cols + "x" + cut.rows + "; the right/bottom " + (w % cut.cols) + "/" + (h % cut.rows) + " px are not used" });
  const out = [];
  for (let r = 0; r < cut.rows; r++) for (let c = 0; c < cut.cols; c++) {
    const data = new Uint8Array(cw * chh * 4);
    for (let y = 0; y < chh; y++) data.set(src.img.data.subarray(((r * chh + y) * w + c * cw) * 4, ((r * chh + y) * w + c * cw + cw) * 4), y * cw * 4);
    out.push({ name: src.name + "#" + out.length, cell: out.length, img: { width: cw, height: chh, data } });
  }
  return out;
}

// ------------------------------------------------------------------ main
export async function makeSprites(opts) {
  const o = checkOptions(opts);
  const F = o.F, pad = o.padding, avail = F - 2 * pad;
  const outAbs = o.output !== undefined ? path.resolve(o.output) : null;
  const errors = [], warnings = [], ok = [];
  for (let i = 0; i < o.input.length; i++) {
    const item = o.input[i];
    const label = typeof item === "string" ? item : item && typeof item === "object" && typeof item.path === "string" ? item.path : null;
    const nameOf = (s) => (s && s.name) || (label ? path.basename(label).replace(/\.[^.]*$/, "") : "input-" + i);
    try {
      const src = loadOne(item, i, outAbs);
      const parts = o.cut ? cutGrid(src, o.cut, warnings, i) : [{ name: src.name, cell: null, img: src.img }];
      for (const part of parts) {
        try {
          const { img } = removeBackground(part.img, o.background, o.edge);
          const box = bbox(img);
          if (!box) fail("empty", "nothing left after background removal (the art may be the same colour as its background)");
          ok.push({ name: part.name, file: src.file, source: i, cell: part.cell, img, box });
        } catch (e) {
          if (!(e instanceof SpriteError)) throw e;
          errors.push({ index: i, cell: part.cell, name: part.name, file: src.file, code: e.code, reason: e.message });
        }
      }
    } catch (e) {
      if (!(e instanceof SpriteError)) throw e;
      errors.push({ index: i, cell: null, name: nameOf(null), file: label, code: e.code, reason: e.message });
    }
  }
  // Regions: "bottom" = each frame's own trimmed box; "source" = one shared box over all frames, with canvases aligned
  // at their bottom-centre, so the art's own offsets between frames are kept.
  if (o.anchor === "source" && ok.length) {
    const Wm = ok.reduce((m, f) => Math.max(m, f.img.width), 0), Hm = ok.reduce((m, f) => Math.max(m, f.img.height), 0);
    let ux0 = Infinity, uy0 = Infinity, ux1 = -Infinity, uy1 = -Infinity;
    for (const f of ok) {
      f.ox = Math.floor((Wm - f.img.width) / 2); f.oy = Hm - f.img.height;
      ux0 = Math.min(ux0, f.box.x + f.ox); uy0 = Math.min(uy0, f.box.y + f.oy); ux1 = Math.max(ux1, f.box.x + f.ox + f.box.w); uy1 = Math.max(uy1, f.box.y + f.oy + f.box.h);
    }
    for (const f of ok) f.region = { x: ux0 - f.ox, y: uy0 - f.oy, w: ux1 - ux0, h: uy1 - uy0 };
  } else for (const f of ok) f.region = { ...f.box };
  // One shared scale for every frame (aspect kept; no upscale unless asked).
  const maxRW = ok.reduce((m, f) => Math.max(m, f.region.w), 1), maxRH = ok.reduce((m, f) => Math.max(m, f.region.h), 1);
  let s = Math.min(avail / maxRW, avail / maxRH);
  if (!o.upscale) s = Math.min(1, s);
  const n = ok.length, cols = n ? Math.min(n, o.columns || 8) : 0, rows = n ? Math.ceil(n / cols) : 0;
  const W = cols * F, H = rows * F;
  if (W > LIMITS.maxSheetSide || H > LIMITS.maxSheetSide || W * H > LIMITS.maxSheetPixels) fail("sheet-too-big", "the sheet would be " + W + "x" + H + "; the limit is " + LIMITS.maxSheetSide + " px per side and " + LIMITS.maxSheetPixels + " pixels (use a smaller frameSize, fewer frames or set columns)");
  const sheet = new Uint8Array(W * H * 4);
  const frames = [];
  for (let k = 0; k < n; k++) {
    const f = ok[k], r = f.region;
    const ow = Math.min(avail, Math.max(1, Math.round(r.w * s))), oh = Math.min(avail, Math.max(1, Math.round(r.h * s)));
    const cell = resample(f.img, r, ow, oh, o.resampleMode);
    const x0 = Math.floor((F - ow) / 2), y0 = F - pad - oh;
    const cx = (k % cols) * F, cy = Math.floor(k / cols) * F;
    for (let y = 0; y < oh; y++) {
      const ty = y0 + y;
      if (ty < pad || ty >= F - pad) continue;
      for (let x = 0; x < ow; x++) {
        const tx = x0 + x;
        if (tx < pad || tx >= F - pad) continue;
        const si = (y * ow + x) * 4, di = ((cy + ty) * W + cx + tx) * 4;
        sheet[di] = cell[si]; sheet[di + 1] = cell[si + 1]; sheet[di + 2] = cell[si + 2]; sheet[di + 3] = cell[si + 3];
      }
    }
    frames.push({
      index: k, name: f.name, source: f.source, cell: f.cell, file: f.file,
      x: cx, y: cy, w: F, h: F, sx: cx, sy: cy, sw: F, sh: F,
      trim: { x: x0, y: y0, w: ow, h: oh }, anchor: { x: F / 2, y: F - pad }, scale: s,
      sourceSize: { w: f.img.width, h: f.img.height }, sourceBox: { x: r.x, y: r.y, w: r.w, h: r.h }
    });
  }
  const base = o.output !== undefined ? path.basename(o.output) : null;
  const sheetName = (opts.name || (base ? base.replace(/\.png$/i, "") : "sheet")).replace(/[^A-Za-z0-9_.-]/g, "_") || "sheet";
  const result = {
    ok: n > 0 && errors.length === 0, frames, errors, warnings,
    frameSize: F, columns: cols, rows, width: W, height: H, count: n, scale: n ? s : 0,
    output: null, json: null, png: null, name: sheetName,
    assets: n ? "sheet " + sheetName + " " + (base || sheetName + ".png") + " " + F + " " + F : "",
    clip: n ? "clip " + sheetName + " sheet " + sheetName + " fps " + o.fps + " loop\nframes " + frames.map((f) => f.index).join(" ") : ""
  };
  if (!n) return result;
  result.png = encodePNG({ width: W, height: H, data: sheet });
  if (outAbs) {
    const jsonAbs = outAbs.replace(/\.png$/i, ".json");
    const data = { name: sheetName, image: base, frameSize: F, width: W, height: H, columns: cols, rows, count: n, scale: s, assets: result.assets, clip: result.clip, frames, errors, warnings };
    try {
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      writeAtomic(outAbs, result.png);
      if (o.json) writeAtomic(jsonAbs, Buffer.from(JSON.stringify(data, null, 2) + "\n"));
    } catch (e) {
      throw new SpriteError("write-failed", "could not write " + o.output + " (" + (e && e.code ? e.code : e && e.message) + ")");
    }
    result.output = outAbs; result.json = o.json ? jsonAbs : null;
  }
  return result;
}

function writeAtomic(file, bytes) {
  const tmp = file + "." + process.pid + "." + Math.random().toString(36).slice(2) + ".tmp";
  try { fs.writeFileSync(tmp, bytes); fs.renameSync(tmp, file); }
  finally { try { fs.unlinkSync(tmp); } catch (e) { /* already renamed */ } }
}

export default makeSprites;

// =====================================================================================================================
// Sprite Maker v1.1 (art pipeline). NEW LINES ONLY: everything above this block is Sprite Maker v1 byte for byte
// (book sprite-maker-v1-20261202, generic/sprite-maker.js sha256 3abd4ba0...ed671). Status PROPOSED, not DONE.
// Adds a recipe runner (run / replay / check / record, CLI and API), the steps decode (PNG, and JPEG baseline +
// progressive), crop, cut, largestComponent, defringe, trim, rename, seamless, resize, adopt, emit-meta, check-meta,
// and a provenance listing in Engine Guard v1.3's shape (with extra keys kind, recipe, steps, inputs per asset).
// Determinism: no Math.random, no Date, no performance clock, no locale, no timezone, sorted folder walks, integer pixel
// math (the JPEG colour step uses plain IEEE doubles, the same on every machine). The writer is v1's encodePNG.
// Look Mode: a v1 call behaves exactly as v1. "adopt" copies a declared source byte for byte; it is never "generated".
// Reads only the recipe file and its declared sources; writes only inside the output folder (or a fresh temp folder).
// v1.1 keeps v1's import list (node:fs, node:path, node:zlib; v1 bar K-NO-DEPS): SHA-256 is written out below, the temp
// folder follows TMPDIR/TMP/TEMP like os.tmpdir(), and the CLI finds its own path from import.meta.url.

export const TOOL_VERSION = "1.2";
export const RECIPE_FORMAT = "sprite-maker-recipe/1";
export const OPS = Object.freeze(["decode", "crop", "cut", "cutProp", "largestComponent", "defringe", "trim", "rename", "seamless", "resize", "adopt", "emit-meta", "check-meta"]);
export const CODES = Object.freeze({
  "RECIPE-BAD": "the recipe is not a valid sprite-maker-recipe/1 object",
  "SOURCE-MISSING": "a declared source file does not exist",
  "SOURCE-SHA": "a declared source's bytes do not match its pinned sha256",
  "SOURCE-IN-ASSETS": "a declared source sits inside an assets folder (sources must live outside assets/)",
  "STEP-UNKNOWN": "a step names an op this tool does not have",
  "STEP-PARAM": "a step parameter is invalid, or differs from the listing's pinned fingerprint",
  "STEP-ORDER": "the listed steps are all there but in another order",
  "STEP-MISSING": "a step the listing names is not in the recipe",
  "STEP-EXTRA": "the recipe has a step the listing does not name",
  "SEED-CHANGED": "a step seed differs from the listing's pinned seed",
  "BUFFER-MISSING": "a step or output reads a buffer that no source or earlier step made",
  "CUT-ERROR": "the cut step (makeSprites) reported an art error",
  "OUTPUT-SHA": "an output's bytes do not match its expected sha256 (or the bytes on disk)",
  "OUTPUT-MISSING": "an expected output is missing",
  "RENAME-MAP": "a rename map is not one-to-one over its inputs, or has no evidence note",
  "DEFRINGE-COUNT": "a defringe changed-pixel count does not match the expected count",
  "TRIM-LOOSE": "a trimmed image has an empty border row or column (the box is not tight)",
  "ADOPT-CHECK": "an adopted file failed its dimension, alpha or seam check",
  "ADOPT-DIFFERS": "an adopted output's bytes differ from its pinned source",
  "KIND-MISMATCH": "an output's kind (generated / declared-source) does not match how the recipe made it",
  "UNLISTED": "a file under the assets folder has no listing row",
  "LISTING-SHA": "a listing row's sha256 does not match the file",
  "LISTING-TOOL": "a listing row or tool entry names another tool or version",
  "LISTING-BAD": "the listing is not in Engine Guard v1.3's shape",
  "META-MISMATCH": "a sidecar JSON does not match what emit-meta computes from the real pixels",
  "READ-OUTSIDE": "the runner was asked to read a file that is not a declared source",
  "WRITE-OUTSIDE": "the runner was asked to write outside its output folder",
  "DECODE": "an image could not be decoded"
});
export class RecipeError extends Error {
  constructor(code, file, msg) { super(code + (file ? " " + file : "") + ": " + msg); this.code = code; this.file = file || null; this.detail = msg; }
}
const rfail = (code, file, msg) => { throw new RecipeError(code, file, msg); };
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
/** SHA-256 of bytes or a UTF-8 string, as 64 hex digits (FIPS 180-4; tested against node:crypto in the packet's checks). */
export function sha256(input) {
  const b = typeof input === "string" ? new TextEncoder().encode(input) : input instanceof Uint8Array ? input : new Uint8Array(input);
  const len = b.length, buf = new Uint8Array((((len + 9) + 63) >> 6) << 6), dv = new DataView(buf.buffer), w = new Uint32Array(64);
  buf.set(b); buf[len] = 0x80;
  dv.setUint32(buf.length - 8, Math.floor(len / 0x20000000)); dv.setUint32(buf.length - 4, (len << 3) >>> 0);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a, h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  for (let o = 0; o < buf.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3), s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, bb = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7)), ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10)), mj = (a & bb) ^ (a & c) ^ (bb & c);
      const t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + bb) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}
const tmpRoot = () => { const t = process.env.TMPDIR || process.env.TMP || process.env.TEMP || "/tmp"; return t.length > 1 ? t.replace(/\/+$/, "") : t; };
const selfPath = () => decodeURIComponent(new URL(import.meta.url).pathname);
/** JSON with object keys sorted by code unit (never locale), arrays in order. */
export function canonical(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
}
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Seeded integer generator (xorshift32); the only randomness a step may use. Seed lives in the recipe. */
export function rng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
}
// ------------------------------------------------------------------ v1.1 JPEG decoder (inlined, not imported)
// The JpegImage block below is jpeg-js 0.4.4 lib/decoder.js (the copy Critter Maker v1.2 vendors, decoder.cjs sha256
// a3f175fd...a9f), lines 27-1089 verbatim except that the browser-only load() method (a network
// loader) is removed, so this file holds no network code. Licences: Copyright 2011 notmasteryet, Apache License 2.0
// (http://www.apache.org/licenses/LICENSE-2.0); jpeg-js packaging Copyright (c) 2014 Eugene Ware, BSD-3-Clause.
// Baseline and progressive DCT, Huffman, 8-bit, 1/3/4 components, restart markers, Adobe colour transform.
var JpegImage = (function jpegImage() {
  "use strict";
  var dctZigZag = new Int32Array([
     0,
     1,  8,
    16,  9,  2,
     3, 10, 17, 24,
    32, 25, 18, 11, 4,
     5, 12, 19, 26, 33, 40,
    48, 41, 34, 27, 20, 13,  6,
     7, 14, 21, 28, 35, 42, 49, 56,
    57, 50, 43, 36, 29, 22, 15,
    23, 30, 37, 44, 51, 58,
    59, 52, 45, 38, 31,
    39, 46, 53, 60,
    61, 54, 47,
    55, 62,
    63
  ]);

  var dctCos1  =  4017   // cos(pi/16)
  var dctSin1  =   799   // sin(pi/16)
  var dctCos3  =  3406   // cos(3*pi/16)
  var dctSin3  =  2276   // sin(3*pi/16)
  var dctCos6  =  1567   // cos(6*pi/16)
  var dctSin6  =  3784   // sin(6*pi/16)
  var dctSqrt2 =  5793   // sqrt(2)
  var dctSqrt1d2 = 2896  // sqrt(2) / 2

  function constructor() {
  }

  function buildHuffmanTable(codeLengths, values) {
    var k = 0, code = [], i, j, length = 16;
    while (length > 0 && !codeLengths[length - 1])
      length--;
    code.push({children: [], index: 0});
    var p = code[0], q;
    for (i = 0; i < length; i++) {
      for (j = 0; j < codeLengths[i]; j++) {
        p = code.pop();
        p.children[p.index] = values[k];
        while (p.index > 0) {
          if (code.length === 0)
            throw new Error('Could not recreate Huffman Table');
          p = code.pop();
        }
        p.index++;
        code.push(p);
        while (code.length <= i) {
          code.push(q = {children: [], index: 0});
          p.children[p.index] = q.children;
          p = q;
        }
        k++;
      }
      if (i + 1 < length) {
        // p here points to last code
        code.push(q = {children: [], index: 0});
        p.children[p.index] = q.children;
        p = q;
      }
    }
    return code[0].children;
  }

  function decodeScan(data, offset,
                      frame, components, resetInterval,
                      spectralStart, spectralEnd,
                      successivePrev, successive, opts) {
    var precision = frame.precision;
    var samplesPerLine = frame.samplesPerLine;
    var scanLines = frame.scanLines;
    var mcusPerLine = frame.mcusPerLine;
    var progressive = frame.progressive;
    var maxH = frame.maxH, maxV = frame.maxV;

    var startOffset = offset, bitsData = 0, bitsCount = 0;
    function readBit() {
      if (bitsCount > 0) {
        bitsCount--;
        return (bitsData >> bitsCount) & 1;
      }
      bitsData = data[offset++];
      if (bitsData == 0xFF) {
        var nextByte = data[offset++];
        if (nextByte) {
          throw new Error("unexpected marker: " + ((bitsData << 8) | nextByte).toString(16));
        }
        // unstuff 0
      }
      bitsCount = 7;
      return bitsData >>> 7;
    }
    function decodeHuffman(tree) {
      var node = tree, bit;
      while ((bit = readBit()) !== null) {
        node = node[bit];
        if (typeof node === 'number')
          return node;
        if (typeof node !== 'object')
          throw new Error("invalid huffman sequence");
      }
      return null;
    }
    function receive(length) {
      var n = 0;
      while (length > 0) {
        var bit = readBit();
        if (bit === null) return;
        n = (n << 1) | bit;
        length--;
      }
      return n;
    }
    function receiveAndExtend(length) {
      var n = receive(length);
      if (n >= 1 << (length - 1))
        return n;
      return n + (-1 << length) + 1;
    }
    function decodeBaseline(component, zz) {
      var t = decodeHuffman(component.huffmanTableDC);
      var diff = t === 0 ? 0 : receiveAndExtend(t);
      zz[0]= (component.pred += diff);
      var k = 1;
      while (k < 64) {
        var rs = decodeHuffman(component.huffmanTableAC);
        var s = rs & 15, r = rs >> 4;
        if (s === 0) {
          if (r < 15)
            break;
          k += 16;
          continue;
        }
        k += r;
        var z = dctZigZag[k];
        zz[z] = receiveAndExtend(s);
        k++;
      }
    }
    function decodeDCFirst(component, zz) {
      var t = decodeHuffman(component.huffmanTableDC);
      var diff = t === 0 ? 0 : (receiveAndExtend(t) << successive);
      zz[0] = (component.pred += diff);
    }
    function decodeDCSuccessive(component, zz) {
      zz[0] |= readBit() << successive;
    }
    var eobrun = 0;
    function decodeACFirst(component, zz) {
      if (eobrun > 0) {
        eobrun--;
        return;
      }
      var k = spectralStart, e = spectralEnd;
      while (k <= e) {
        var rs = decodeHuffman(component.huffmanTableAC);
        var s = rs & 15, r = rs >> 4;
        if (s === 0) {
          if (r < 15) {
            eobrun = receive(r) + (1 << r) - 1;
            break;
          }
          k += 16;
          continue;
        }
        k += r;
        var z = dctZigZag[k];
        zz[z] = receiveAndExtend(s) * (1 << successive);
        k++;
      }
    }
    var successiveACState = 0, successiveACNextValue;
    function decodeACSuccessive(component, zz) {
      var k = spectralStart, e = spectralEnd, r = 0;
      while (k <= e) {
        var z = dctZigZag[k];
        var direction = zz[z] < 0 ? -1 : 1;
        switch (successiveACState) {
        case 0: // initial state
          var rs = decodeHuffman(component.huffmanTableAC);
          var s = rs & 15, r = rs >> 4;
          if (s === 0) {
            if (r < 15) {
              eobrun = receive(r) + (1 << r);
              successiveACState = 4;
            } else {
              r = 16;
              successiveACState = 1;
            }
          } else {
            if (s !== 1)
              throw new Error("invalid ACn encoding");
            successiveACNextValue = receiveAndExtend(s);
            successiveACState = r ? 2 : 3;
          }
          continue;
        case 1: // skipping r zero items
        case 2:
          if (zz[z])
            zz[z] += (readBit() << successive) * direction;
          else {
            r--;
            if (r === 0)
              successiveACState = successiveACState == 2 ? 3 : 0;
          }
          break;
        case 3: // set value for a zero item
          if (zz[z])
            zz[z] += (readBit() << successive) * direction;
          else {
            zz[z] = successiveACNextValue << successive;
            successiveACState = 0;
          }
          break;
        case 4: // eob
          if (zz[z])
            zz[z] += (readBit() << successive) * direction;
          break;
        }
        k++;
      }
      if (successiveACState === 4) {
        eobrun--;
        if (eobrun === 0)
          successiveACState = 0;
      }
    }
    function decodeMcu(component, decode, mcu, row, col) {
      var mcuRow = (mcu / mcusPerLine) | 0;
      var mcuCol = mcu % mcusPerLine;
      var blockRow = mcuRow * component.v + row;
      var blockCol = mcuCol * component.h + col;
      // If the block is missing and we're in tolerant mode, just skip it.
      if (component.blocks[blockRow] === undefined && opts.tolerantDecoding)
        return;
      decode(component, component.blocks[blockRow][blockCol]);
    }
    function decodeBlock(component, decode, mcu) {
      var blockRow = (mcu / component.blocksPerLine) | 0;
      var blockCol = mcu % component.blocksPerLine;
      // If the block is missing and we're in tolerant mode, just skip it.
      if (component.blocks[blockRow] === undefined && opts.tolerantDecoding)
        return;
      decode(component, component.blocks[blockRow][blockCol]);
    }

    var componentsLength = components.length;
    var component, i, j, k, n;
    var decodeFn;
    if (progressive) {
      if (spectralStart === 0)
        decodeFn = successivePrev === 0 ? decodeDCFirst : decodeDCSuccessive;
      else
        decodeFn = successivePrev === 0 ? decodeACFirst : decodeACSuccessive;
    } else {
      decodeFn = decodeBaseline;
    }

    var mcu = 0, marker;
    var mcuExpected;
    if (componentsLength == 1) {
      mcuExpected = components[0].blocksPerLine * components[0].blocksPerColumn;
    } else {
      mcuExpected = mcusPerLine * frame.mcusPerColumn;
    }
    if (!resetInterval) resetInterval = mcuExpected;

    var h, v;
    while (mcu < mcuExpected) {
      // reset interval stuff
      for (i = 0; i < componentsLength; i++)
        components[i].pred = 0;
      eobrun = 0;

      if (componentsLength == 1) {
        component = components[0];
        for (n = 0; n < resetInterval; n++) {
          decodeBlock(component, decodeFn, mcu);
          mcu++;
        }
      } else {
        for (n = 0; n < resetInterval; n++) {
          for (i = 0; i < componentsLength; i++) {
            component = components[i];
            h = component.h;
            v = component.v;
            for (j = 0; j < v; j++) {
              for (k = 0; k < h; k++) {
                decodeMcu(component, decodeFn, mcu, j, k);
              }
            }
          }
          mcu++;

          // If we've reached our expected MCU's, stop decoding
          if (mcu === mcuExpected) break;
        }
      }

      if (mcu === mcuExpected) {
        // Skip trailing bytes at the end of the scan - until we reach the next marker
        do {
          if (data[offset] === 0xFF) {
            if (data[offset + 1] !== 0x00) {
              break;
            }
          }
          offset += 1;
        } while (offset < data.length - 2);
      }

      // find marker
      bitsCount = 0;
      marker = (data[offset] << 8) | data[offset + 1];
      if (marker < 0xFF00) {
        throw new Error("marker was not found");
      }

      if (marker >= 0xFFD0 && marker <= 0xFFD7) { // RSTx
        offset += 2;
      }
      else
        break;
    }

    return offset - startOffset;
  }

  function buildComponentData(frame, component) {
    var lines = [];
    var blocksPerLine = component.blocksPerLine;
    var blocksPerColumn = component.blocksPerColumn;
    var samplesPerLine = blocksPerLine << 3;
    // Only 1 used per invocation of this function and garbage collected after invocation, so no need to account for its memory footprint.
    var R = new Int32Array(64), r = new Uint8Array(64);

    // A port of poppler's IDCT method which in turn is taken from:
    //   Christoph Loeffler, Adriaan Ligtenberg, George S. Moschytz,
    //   "Practical Fast 1-D DCT Algorithms with 11 Multiplications",
    //   IEEE Intl. Conf. on Acoustics, Speech & Signal Processing, 1989,
    //   988-991.
    function quantizeAndInverse(zz, dataOut, dataIn) {
      var qt = component.quantizationTable;
      var v0, v1, v2, v3, v4, v5, v6, v7, t;
      var p = dataIn;
      var i;

      // dequant
      for (i = 0; i < 64; i++)
        p[i] = zz[i] * qt[i];

      // inverse DCT on rows
      for (i = 0; i < 8; ++i) {
        var row = 8 * i;

        // check for all-zero AC coefficients
        if (p[1 + row] == 0 && p[2 + row] == 0 && p[3 + row] == 0 &&
            p[4 + row] == 0 && p[5 + row] == 0 && p[6 + row] == 0 &&
            p[7 + row] == 0) {
          t = (dctSqrt2 * p[0 + row] + 512) >> 10;
          p[0 + row] = t;
          p[1 + row] = t;
          p[2 + row] = t;
          p[3 + row] = t;
          p[4 + row] = t;
          p[5 + row] = t;
          p[6 + row] = t;
          p[7 + row] = t;
          continue;
        }

        // stage 4
        v0 = (dctSqrt2 * p[0 + row] + 128) >> 8;
        v1 = (dctSqrt2 * p[4 + row] + 128) >> 8;
        v2 = p[2 + row];
        v3 = p[6 + row];
        v4 = (dctSqrt1d2 * (p[1 + row] - p[7 + row]) + 128) >> 8;
        v7 = (dctSqrt1d2 * (p[1 + row] + p[7 + row]) + 128) >> 8;
        v5 = p[3 + row] << 4;
        v6 = p[5 + row] << 4;

        // stage 3
        t = (v0 - v1+ 1) >> 1;
        v0 = (v0 + v1 + 1) >> 1;
        v1 = t;
        t = (v2 * dctSin6 + v3 * dctCos6 + 128) >> 8;
        v2 = (v2 * dctCos6 - v3 * dctSin6 + 128) >> 8;
        v3 = t;
        t = (v4 - v6 + 1) >> 1;
        v4 = (v4 + v6 + 1) >> 1;
        v6 = t;
        t = (v7 + v5 + 1) >> 1;
        v5 = (v7 - v5 + 1) >> 1;
        v7 = t;

        // stage 2
        t = (v0 - v3 + 1) >> 1;
        v0 = (v0 + v3 + 1) >> 1;
        v3 = t;
        t = (v1 - v2 + 1) >> 1;
        v1 = (v1 + v2 + 1) >> 1;
        v2 = t;
        t = (v4 * dctSin3 + v7 * dctCos3 + 2048) >> 12;
        v4 = (v4 * dctCos3 - v7 * dctSin3 + 2048) >> 12;
        v7 = t;
        t = (v5 * dctSin1 + v6 * dctCos1 + 2048) >> 12;
        v5 = (v5 * dctCos1 - v6 * dctSin1 + 2048) >> 12;
        v6 = t;

        // stage 1
        p[0 + row] = v0 + v7;
        p[7 + row] = v0 - v7;
        p[1 + row] = v1 + v6;
        p[6 + row] = v1 - v6;
        p[2 + row] = v2 + v5;
        p[5 + row] = v2 - v5;
        p[3 + row] = v3 + v4;
        p[4 + row] = v3 - v4;
      }

      // inverse DCT on columns
      for (i = 0; i < 8; ++i) {
        var col = i;

        // check for all-zero AC coefficients
        if (p[1*8 + col] == 0 && p[2*8 + col] == 0 && p[3*8 + col] == 0 &&
            p[4*8 + col] == 0 && p[5*8 + col] == 0 && p[6*8 + col] == 0 &&
            p[7*8 + col] == 0) {
          t = (dctSqrt2 * dataIn[i+0] + 8192) >> 14;
          p[0*8 + col] = t;
          p[1*8 + col] = t;
          p[2*8 + col] = t;
          p[3*8 + col] = t;
          p[4*8 + col] = t;
          p[5*8 + col] = t;
          p[6*8 + col] = t;
          p[7*8 + col] = t;
          continue;
        }

        // stage 4
        v0 = (dctSqrt2 * p[0*8 + col] + 2048) >> 12;
        v1 = (dctSqrt2 * p[4*8 + col] + 2048) >> 12;
        v2 = p[2*8 + col];
        v3 = p[6*8 + col];
        v4 = (dctSqrt1d2 * (p[1*8 + col] - p[7*8 + col]) + 2048) >> 12;
        v7 = (dctSqrt1d2 * (p[1*8 + col] + p[7*8 + col]) + 2048) >> 12;
        v5 = p[3*8 + col];
        v6 = p[5*8 + col];

        // stage 3
        t = (v0 - v1 + 1) >> 1;
        v0 = (v0 + v1 + 1) >> 1;
        v1 = t;
        t = (v2 * dctSin6 + v3 * dctCos6 + 2048) >> 12;
        v2 = (v2 * dctCos6 - v3 * dctSin6 + 2048) >> 12;
        v3 = t;
        t = (v4 - v6 + 1) >> 1;
        v4 = (v4 + v6 + 1) >> 1;
        v6 = t;
        t = (v7 + v5 + 1) >> 1;
        v5 = (v7 - v5 + 1) >> 1;
        v7 = t;

        // stage 2
        t = (v0 - v3 + 1) >> 1;
        v0 = (v0 + v3 + 1) >> 1;
        v3 = t;
        t = (v1 - v2 + 1) >> 1;
        v1 = (v1 + v2 + 1) >> 1;
        v2 = t;
        t = (v4 * dctSin3 + v7 * dctCos3 + 2048) >> 12;
        v4 = (v4 * dctCos3 - v7 * dctSin3 + 2048) >> 12;
        v7 = t;
        t = (v5 * dctSin1 + v6 * dctCos1 + 2048) >> 12;
        v5 = (v5 * dctCos1 - v6 * dctSin1 + 2048) >> 12;
        v6 = t;

        // stage 1
        p[0*8 + col] = v0 + v7;
        p[7*8 + col] = v0 - v7;
        p[1*8 + col] = v1 + v6;
        p[6*8 + col] = v1 - v6;
        p[2*8 + col] = v2 + v5;
        p[5*8 + col] = v2 - v5;
        p[3*8 + col] = v3 + v4;
        p[4*8 + col] = v3 - v4;
      }

      // convert to 8-bit integers
      for (i = 0; i < 64; ++i) {
        var sample = 128 + ((p[i] + 8) >> 4);
        dataOut[i] = sample < 0 ? 0 : sample > 0xFF ? 0xFF : sample;
      }
    }

    requestMemoryAllocation(samplesPerLine * blocksPerColumn * 8);

    var i, j;
    for (var blockRow = 0; blockRow < blocksPerColumn; blockRow++) {
      var scanLine = blockRow << 3;
      for (i = 0; i < 8; i++)
        lines.push(new Uint8Array(samplesPerLine));
      for (var blockCol = 0; blockCol < blocksPerLine; blockCol++) {
        quantizeAndInverse(component.blocks[blockRow][blockCol], r, R);

        var offset = 0, sample = blockCol << 3;
        for (j = 0; j < 8; j++) {
          var line = lines[scanLine + j];
          for (i = 0; i < 8; i++)
            line[sample + i] = r[offset++];
        }
      }
    }
    return lines;
  }

  function clampTo8bit(a) {
    return a < 0 ? 0 : a > 255 ? 255 : a;
  }

  constructor.prototype = {
    parse: function parse(data) {
      var maxResolutionInPixels = this.opts.maxResolutionInMP * 1000 * 1000;
      var offset = 0, length = data.length;
      function readUint16() {
        var value = (data[offset] << 8) | data[offset + 1];
        offset += 2;
        return value;
      }
      function readDataBlock() {
        var length = readUint16();
        var array = data.subarray(offset, offset + length - 2);
        offset += array.length;
        return array;
      }
      function prepareComponents(frame) {
        // According to the JPEG standard, the sampling factor must be between 1 and 4
        // See https://github.com/libjpeg-turbo/libjpeg-turbo/blob/9abeff46d87bd201a952e276f3e4339556a403a3/libjpeg.txt#L1138-L1146
        var maxH = 1, maxV = 1;
        var component, componentId;
        for (componentId in frame.components) {
          if (frame.components.hasOwnProperty(componentId)) {
            component = frame.components[componentId];
            if (maxH < component.h) maxH = component.h;
            if (maxV < component.v) maxV = component.v;
          }
        }
        var mcusPerLine = Math.ceil(frame.samplesPerLine / 8 / maxH);
        var mcusPerColumn = Math.ceil(frame.scanLines / 8 / maxV);
        for (componentId in frame.components) {
          if (frame.components.hasOwnProperty(componentId)) {
            component = frame.components[componentId];
            var blocksPerLine = Math.ceil(Math.ceil(frame.samplesPerLine / 8) * component.h / maxH);
            var blocksPerColumn = Math.ceil(Math.ceil(frame.scanLines  / 8) * component.v / maxV);
            var blocksPerLineForMcu = mcusPerLine * component.h;
            var blocksPerColumnForMcu = mcusPerColumn * component.v;
            var blocksToAllocate = blocksPerColumnForMcu * blocksPerLineForMcu;
            var blocks = [];

            // Each block is a Int32Array of length 64 (4 x 64 = 256 bytes)
            requestMemoryAllocation(blocksToAllocate * 256);

            for (var i = 0; i < blocksPerColumnForMcu; i++) {
              var row = [];
              for (var j = 0; j < blocksPerLineForMcu; j++)
                row.push(new Int32Array(64));
              blocks.push(row);
            }
            component.blocksPerLine = blocksPerLine;
            component.blocksPerColumn = blocksPerColumn;
            component.blocks = blocks;
          }
        }
        frame.maxH = maxH;
        frame.maxV = maxV;
        frame.mcusPerLine = mcusPerLine;
        frame.mcusPerColumn = mcusPerColumn;
      }
      var jfif = null;
      var adobe = null;
      var pixels = null;
      var frame, resetInterval;
      var quantizationTables = [], frames = [];
      var huffmanTablesAC = [], huffmanTablesDC = [];
      var fileMarker = readUint16();
      var malformedDataOffset = -1;
      this.comments = [];
      if (fileMarker != 0xFFD8) { // SOI (Start of Image)
        throw new Error("SOI not found");
      }

      fileMarker = readUint16();
      while (fileMarker != 0xFFD9) { // EOI (End of image)
        var i, j, l;
        switch(fileMarker) {
          case 0xFF00: break;
          case 0xFFE0: // APP0 (Application Specific)
          case 0xFFE1: // APP1
          case 0xFFE2: // APP2
          case 0xFFE3: // APP3
          case 0xFFE4: // APP4
          case 0xFFE5: // APP5
          case 0xFFE6: // APP6
          case 0xFFE7: // APP7
          case 0xFFE8: // APP8
          case 0xFFE9: // APP9
          case 0xFFEA: // APP10
          case 0xFFEB: // APP11
          case 0xFFEC: // APP12
          case 0xFFED: // APP13
          case 0xFFEE: // APP14
          case 0xFFEF: // APP15
          case 0xFFFE: // COM (Comment)
            var appData = readDataBlock();

            if (fileMarker === 0xFFFE) {
              var comment = String.fromCharCode.apply(null, appData);
              this.comments.push(comment);
            }

            if (fileMarker === 0xFFE0) {
              if (appData[0] === 0x4A && appData[1] === 0x46 && appData[2] === 0x49 &&
                appData[3] === 0x46 && appData[4] === 0) { // 'JFIF\x00'
                jfif = {
                  version: { major: appData[5], minor: appData[6] },
                  densityUnits: appData[7],
                  xDensity: (appData[8] << 8) | appData[9],
                  yDensity: (appData[10] << 8) | appData[11],
                  thumbWidth: appData[12],
                  thumbHeight: appData[13],
                  thumbData: appData.subarray(14, 14 + 3 * appData[12] * appData[13])
                };
              }
            }
            // TODO APP1 - Exif
            if (fileMarker === 0xFFE1) {
              if (appData[0] === 0x45 &&
                appData[1] === 0x78 &&
                appData[2] === 0x69 &&
                appData[3] === 0x66 &&
                appData[4] === 0) { // 'EXIF\x00'
                this.exifBuffer = appData.subarray(5, appData.length);
              }
            }

            if (fileMarker === 0xFFEE) {
              if (appData[0] === 0x41 && appData[1] === 0x64 && appData[2] === 0x6F &&
                appData[3] === 0x62 && appData[4] === 0x65 && appData[5] === 0) { // 'Adobe\x00'
                adobe = {
                  version: appData[6],
                  flags0: (appData[7] << 8) | appData[8],
                  flags1: (appData[9] << 8) | appData[10],
                  transformCode: appData[11]
                };
              }
            }
            break;

          case 0xFFDB: // DQT (Define Quantization Tables)
            var quantizationTablesLength = readUint16();
            var quantizationTablesEnd = quantizationTablesLength + offset - 2;
            while (offset < quantizationTablesEnd) {
              var quantizationTableSpec = data[offset++];
              requestMemoryAllocation(64 * 4);
              var tableData = new Int32Array(64);
              if ((quantizationTableSpec >> 4) === 0) { // 8 bit values
                for (j = 0; j < 64; j++) {
                  var z = dctZigZag[j];
                  tableData[z] = data[offset++];
                }
              } else if ((quantizationTableSpec >> 4) === 1) { //16 bit
                for (j = 0; j < 64; j++) {
                  var z = dctZigZag[j];
                  tableData[z] = readUint16();
                }
              } else
                throw new Error("DQT: invalid table spec");
              quantizationTables[quantizationTableSpec & 15] = tableData;
            }
            break;

          case 0xFFC0: // SOF0 (Start of Frame, Baseline DCT)
          case 0xFFC1: // SOF1 (Start of Frame, Extended DCT)
          case 0xFFC2: // SOF2 (Start of Frame, Progressive DCT)
            readUint16(); // skip data length
            frame = {};
            frame.extended = (fileMarker === 0xFFC1);
            frame.progressive = (fileMarker === 0xFFC2);
            frame.precision = data[offset++];
            frame.scanLines = readUint16();
            frame.samplesPerLine = readUint16();
            frame.components = {};
            frame.componentsOrder = [];

            var pixelsInFrame = frame.scanLines * frame.samplesPerLine;
            if (pixelsInFrame > maxResolutionInPixels) {
              var exceededAmount = Math.ceil((pixelsInFrame - maxResolutionInPixels) / 1e6);
              throw new Error(`maxResolutionInMP limit exceeded by ${exceededAmount}MP`);
            }

            var componentsCount = data[offset++], componentId;
            var maxH = 0, maxV = 0;
            for (i = 0; i < componentsCount; i++) {
              componentId = data[offset];
              var h = data[offset + 1] >> 4;
              var v = data[offset + 1] & 15;
              var qId = data[offset + 2];

              if ( h <= 0 || v <= 0 ) {
                throw new Error('Invalid sampling factor, expected values above 0');
              }

              frame.componentsOrder.push(componentId);
              frame.components[componentId] = {
                h: h,
                v: v,
                quantizationIdx: qId
              };
              offset += 3;
            }
            prepareComponents(frame);
            frames.push(frame);
            break;

          case 0xFFC4: // DHT (Define Huffman Tables)
            var huffmanLength = readUint16();
            for (i = 2; i < huffmanLength;) {
              var huffmanTableSpec = data[offset++];
              var codeLengths = new Uint8Array(16);
              var codeLengthSum = 0;
              for (j = 0; j < 16; j++, offset++) {
                codeLengthSum += (codeLengths[j] = data[offset]);
              }
              requestMemoryAllocation(16 + codeLengthSum);
              var huffmanValues = new Uint8Array(codeLengthSum);
              for (j = 0; j < codeLengthSum; j++, offset++)
                huffmanValues[j] = data[offset];
              i += 17 + codeLengthSum;

              ((huffmanTableSpec >> 4) === 0 ?
                huffmanTablesDC : huffmanTablesAC)[huffmanTableSpec & 15] =
                buildHuffmanTable(codeLengths, huffmanValues);
            }
            break;

          case 0xFFDD: // DRI (Define Restart Interval)
            readUint16(); // skip data length
            resetInterval = readUint16();
            break;

          case 0xFFDC: // Number of Lines marker
            readUint16() // skip data length
            readUint16() // Ignore this data since it represents the image height
            break;
            
          case 0xFFDA: // SOS (Start of Scan)
            var scanLength = readUint16();
            var selectorsCount = data[offset++];
            var components = [], component;
            for (i = 0; i < selectorsCount; i++) {
              component = frame.components[data[offset++]];
              var tableSpec = data[offset++];
              component.huffmanTableDC = huffmanTablesDC[tableSpec >> 4];
              component.huffmanTableAC = huffmanTablesAC[tableSpec & 15];
              components.push(component);
            }
            var spectralStart = data[offset++];
            var spectralEnd = data[offset++];
            var successiveApproximation = data[offset++];
            var processed = decodeScan(data, offset,
              frame, components, resetInterval,
              spectralStart, spectralEnd,
              successiveApproximation >> 4, successiveApproximation & 15, this.opts);
            offset += processed;
            break;

          case 0xFFFF: // Fill bytes
            if (data[offset] !== 0xFF) { // Avoid skipping a valid marker.
              offset--;
            }
            break;
          default:
            if (data[offset - 3] == 0xFF &&
                data[offset - 2] >= 0xC0 && data[offset - 2] <= 0xFE) {
              // could be incorrect encoding -- last 0xFF byte of the previous
              // block was eaten by the encoder
              offset -= 3;
              break;
            }
            else if (fileMarker === 0xE0 || fileMarker == 0xE1) {
              // Recover from malformed APP1 markers popular in some phone models.
              // See https://github.com/eugeneware/jpeg-js/issues/82
              if (malformedDataOffset !== -1) {
                throw new Error(`first unknown JPEG marker at offset ${malformedDataOffset.toString(16)}, second unknown JPEG marker ${fileMarker.toString(16)} at offset ${(offset - 1).toString(16)}`);
              }
              malformedDataOffset = offset - 1;
              const nextOffset = readUint16();
              if (data[offset + nextOffset - 2] === 0xFF) {
                offset += nextOffset - 2;
                break;
              }
            }
            throw new Error("unknown JPEG marker " + fileMarker.toString(16));
        }
        fileMarker = readUint16();
      }
      if (frames.length != 1)
        throw new Error("only single frame JPEGs supported");

      // set each frame's components quantization table
      for (var i = 0; i < frames.length; i++) {
        var cp = frames[i].components;
        for (var j in cp) {
          cp[j].quantizationTable = quantizationTables[cp[j].quantizationIdx];
          delete cp[j].quantizationIdx;
        }
      }

      this.width = frame.samplesPerLine;
      this.height = frame.scanLines;
      this.jfif = jfif;
      this.adobe = adobe;
      this.components = [];
      for (var i = 0; i < frame.componentsOrder.length; i++) {
        var component = frame.components[frame.componentsOrder[i]];
        this.components.push({
          lines: buildComponentData(frame, component),
          scaleX: component.h / frame.maxH,
          scaleY: component.v / frame.maxV
        });
      }
    },
    getData: function getData(width, height) {
      var scaleX = this.width / width, scaleY = this.height / height;

      var component1, component2, component3, component4;
      var component1Line, component2Line, component3Line, component4Line;
      var x, y;
      var offset = 0;
      var Y, Cb, Cr, K, C, M, Ye, R, G, B;
      var colorTransform;
      var dataLength = width * height * this.components.length;
      requestMemoryAllocation(dataLength);
      var data = new Uint8Array(dataLength);
      switch (this.components.length) {
        case 1:
          component1 = this.components[0];
          for (y = 0; y < height; y++) {
            component1Line = component1.lines[0 | (y * component1.scaleY * scaleY)];
            for (x = 0; x < width; x++) {
              Y = component1Line[0 | (x * component1.scaleX * scaleX)];

              data[offset++] = Y;
            }
          }
          break;
        case 2:
          // PDF might compress two component data in custom colorspace
          component1 = this.components[0];
          component2 = this.components[1];
          for (y = 0; y < height; y++) {
            component1Line = component1.lines[0 | (y * component1.scaleY * scaleY)];
            component2Line = component2.lines[0 | (y * component2.scaleY * scaleY)];
            for (x = 0; x < width; x++) {
              Y = component1Line[0 | (x * component1.scaleX * scaleX)];
              data[offset++] = Y;
              Y = component2Line[0 | (x * component2.scaleX * scaleX)];
              data[offset++] = Y;
            }
          }
          break;
        case 3:
          // The default transform for three components is true
          colorTransform = true;
          // The adobe transform marker overrides any previous setting
          if (this.adobe && this.adobe.transformCode)
            colorTransform = true;
          else if (typeof this.opts.colorTransform !== 'undefined')
            colorTransform = !!this.opts.colorTransform;

          component1 = this.components[0];
          component2 = this.components[1];
          component3 = this.components[2];
          for (y = 0; y < height; y++) {
            component1Line = component1.lines[0 | (y * component1.scaleY * scaleY)];
            component2Line = component2.lines[0 | (y * component2.scaleY * scaleY)];
            component3Line = component3.lines[0 | (y * component3.scaleY * scaleY)];
            for (x = 0; x < width; x++) {
              if (!colorTransform) {
                R = component1Line[0 | (x * component1.scaleX * scaleX)];
                G = component2Line[0 | (x * component2.scaleX * scaleX)];
                B = component3Line[0 | (x * component3.scaleX * scaleX)];
              } else {
                Y = component1Line[0 | (x * component1.scaleX * scaleX)];
                Cb = component2Line[0 | (x * component2.scaleX * scaleX)];
                Cr = component3Line[0 | (x * component3.scaleX * scaleX)];

                R = clampTo8bit(Y + 1.402 * (Cr - 128));
                G = clampTo8bit(Y - 0.3441363 * (Cb - 128) - 0.71413636 * (Cr - 128));
                B = clampTo8bit(Y + 1.772 * (Cb - 128));
              }

              data[offset++] = R;
              data[offset++] = G;
              data[offset++] = B;
            }
          }
          break;
        case 4:
          if (!this.adobe)
            throw new Error('Unsupported color mode (4 components)');
          // The default transform for four components is false
          colorTransform = false;
          // The adobe transform marker overrides any previous setting
          if (this.adobe && this.adobe.transformCode)
            colorTransform = true;
          else if (typeof this.opts.colorTransform !== 'undefined')
            colorTransform = !!this.opts.colorTransform;

          component1 = this.components[0];
          component2 = this.components[1];
          component3 = this.components[2];
          component4 = this.components[3];
          for (y = 0; y < height; y++) {
            component1Line = component1.lines[0 | (y * component1.scaleY * scaleY)];
            component2Line = component2.lines[0 | (y * component2.scaleY * scaleY)];
            component3Line = component3.lines[0 | (y * component3.scaleY * scaleY)];
            component4Line = component4.lines[0 | (y * component4.scaleY * scaleY)];
            for (x = 0; x < width; x++) {
              if (!colorTransform) {
                C = component1Line[0 | (x * component1.scaleX * scaleX)];
                M = component2Line[0 | (x * component2.scaleX * scaleX)];
                Ye = component3Line[0 | (x * component3.scaleX * scaleX)];
                K = component4Line[0 | (x * component4.scaleX * scaleX)];
              } else {
                Y = component1Line[0 | (x * component1.scaleX * scaleX)];
                Cb = component2Line[0 | (x * component2.scaleX * scaleX)];
                Cr = component3Line[0 | (x * component3.scaleX * scaleX)];
                K = component4Line[0 | (x * component4.scaleX * scaleX)];

                C = 255 - clampTo8bit(Y + 1.402 * (Cr - 128));
                M = 255 - clampTo8bit(Y - 0.3441363 * (Cb - 128) - 0.71413636 * (Cr - 128));
                Ye = 255 - clampTo8bit(Y + 1.772 * (Cb - 128));
              }
              data[offset++] = 255-C;
              data[offset++] = 255-M;
              data[offset++] = 255-Ye;
              data[offset++] = 255-K;
            }
          }
          break;
        default:
          throw new Error('Unsupported color mode');
      }
      return data;
    },
    copyToImageData: function copyToImageData(imageData, formatAsRGBA) {
      var width = imageData.width, height = imageData.height;
      var imageDataArray = imageData.data;
      var data = this.getData(width, height);
      var i = 0, j = 0, x, y;
      var Y, K, C, M, R, G, B;
      switch (this.components.length) {
        case 1:
          for (y = 0; y < height; y++) {
            for (x = 0; x < width; x++) {
              Y = data[i++];

              imageDataArray[j++] = Y;
              imageDataArray[j++] = Y;
              imageDataArray[j++] = Y;
              if (formatAsRGBA) {
                imageDataArray[j++] = 255;
              }
            }
          }
          break;
        case 3:
          for (y = 0; y < height; y++) {
            for (x = 0; x < width; x++) {
              R = data[i++];
              G = data[i++];
              B = data[i++];

              imageDataArray[j++] = R;
              imageDataArray[j++] = G;
              imageDataArray[j++] = B;
              if (formatAsRGBA) {
                imageDataArray[j++] = 255;
              }
            }
          }
          break;
        case 4:
          for (y = 0; y < height; y++) {
            for (x = 0; x < width; x++) {
              C = data[i++];
              M = data[i++];
              Y = data[i++];
              K = data[i++];

              R = 255 - clampTo8bit(C * (1 - K / 255) + K);
              G = 255 - clampTo8bit(M * (1 - K / 255) + K);
              B = 255 - clampTo8bit(Y * (1 - K / 255) + K);

              imageDataArray[j++] = R;
              imageDataArray[j++] = G;
              imageDataArray[j++] = B;
              if (formatAsRGBA) {
                imageDataArray[j++] = 255;
              }
            }
          }
          break;
        default:
          throw new Error('Unsupported color mode');
      }
    }
  };


  // We cap the amount of memory used by jpeg-js to avoid unexpected OOMs from untrusted content.
  var totalBytesAllocated = 0;
  var maxMemoryUsageBytes = 0;
  function requestMemoryAllocation(increaseAmount = 0) {
    var totalMemoryImpactBytes = totalBytesAllocated + increaseAmount;
    if (totalMemoryImpactBytes > maxMemoryUsageBytes) {
      var exceededAmount = Math.ceil((totalMemoryImpactBytes - maxMemoryUsageBytes) / 1024 / 1024);
      throw new Error(`maxMemoryUsageInMB limit exceeded by at least ${exceededAmount}MB`);
    }

    totalBytesAllocated = totalMemoryImpactBytes;
  }

  constructor.resetMaxMemoryUsage = function (maxMemoryUsageBytes_) {
    totalBytesAllocated = 0;
    maxMemoryUsageBytes = maxMemoryUsageBytes_;
  };

  constructor.getBytesAllocated = function () {
    return totalBytesAllocated;
  };

  constructor.requestMemoryAllocation = requestMemoryAllocation;

  return constructor;
})();

/** Decode JPEG bytes (baseline or progressive, 8-bit, 1/3/4 components) to RGBA. Same bytes give the same pixels on every
 * machine, and the same pixels as jpeg-js 0.4.4 (the decoder Critter Maker v1.2 vendors). Not libjpeg: see KNOWN-GAPS. */
export function decodeJPEG(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const d = new JpegImage();
  d.opts = { colorTransform: undefined, useTArray: true, formatAsRGBA: true, tolerantDecoding: false, maxResolutionInMP: 100, maxMemoryUsageInMB: 512 };
  JpegImage.resetMaxMemoryUsage(512 * 1024 * 1024);
  try { d.parse(arr); } catch (e) { rfail("DECODE", null, "JPEG could not be read (" + (e && e.message ? e.message : String(e)) + ")"); }
  const image = { width: d.width, height: d.height, data: new Uint8Array(d.width * d.height * 4) };
  d.copyToImageData(image, true);
  return image;
}
/** PNG or JPEG bytes -> { width, height, data } (sniffed from the bytes, never from a file name). */
export function decodeAny(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length > 8 && b[0] === 137 && b[1] === 80 && b[2] === 78 && b[3] === 71) {
    try { return decodePNG(b); } catch (e) { rfail("DECODE", null, "PNG could not be read (" + (e && e.message) + ")"); }
  }
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return decodeJPEG(b);
  return rfail("DECODE", null, "not a PNG or JPEG picture");
}

// ------------------------------------------------------------------ v1.1 pixel steps (pure: image in, new image out)
const mkImage = (w, h) => ({ width: w, height: h, data: new Uint8Array(w * h * 4) });
const isImg = (v) => v && Number.isInteger(v.width) && Number.isInteger(v.height) && v.data instanceof Uint8Array && v.data.length === v.width * v.height * 4;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const perr = (msg) => rfail("STEP-PARAM", null, msg);

/** Copy an explicit box { x, y, w, h } out of an image (the box must lie inside it). */
export function crop(img, box) {
  const { x, y, w, h } = box || {};
  if (!int(x, 0, img.width - 1) || !int(y, 0, img.height - 1) || !int(w, 1, img.width - x) || !int(h, 1, img.height - y)) perr("crop box " + JSON.stringify(box) + " is not inside " + img.width + "x" + img.height);
  const out = mkImage(w, h);
  for (let r = 0; r < h; r++) out.data.set(img.data.subarray(((y + r) * img.width + x) * 4, ((y + r) * img.width + x + w) * 4), r * w * 4);
  return out;
}

function neighbours(conn) { return conn === 4 ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]; }

/** Keep only the biggest blob of pixels with alpha >= alphaMin (ties: the blob met first in row order). Every other
 * pixel with alpha > 0 becomes (0,0,0,0). Reports dropped px and the blob count. */
export function largestComponent(img, { connectivity = 8, alphaMin = 1 } = {}) {
  if (connectivity !== 4 && connectivity !== 8) perr("largestComponent connectivity must be 4 or 8");
  if (!int(alphaMin, 1, 255)) perr("largestComponent alphaMin must be an integer 1..255");
  const { width: w, height: h, data: d } = img, n = w * h, lab = new Int32Array(n), stack = new Int32Array(n), nb = neighbours(connectivity);
  let blobs = 0, best = 0, bestSize = 0;
  for (let p = 0; p < n; p++) {
    if (lab[p] || d[p * 4 + 3] < alphaMin) continue;
    blobs++; let top = 0, size = 0; stack[top++] = p; lab[p] = blobs;
    while (top) {
      const q = stack[--top], qx = q % w, qy = (q - qx) / w; size++;
      for (const [dx, dy] of nb) {
        const nx = qx + dx, ny = qy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const r = ny * w + nx;
        if (!lab[r] && d[r * 4 + 3] >= alphaMin) { lab[r] = blobs; stack[top++] = r; }
      }
    }
    if (size > bestSize) { bestSize = size; best = blobs; }
  }
  const out = { width: w, height: h, data: new Uint8Array(d) };
  let dropped = 0;
  for (let p = 0; p < n; p++) if (d[p * 4 + 3] > 0 && lab[p] !== best) { out.data.fill(0, p * 4, p * 4 + 4); dropped++; }
  return { img: out, dropped, blobs, kept: bestSize };
}

/** Grey-rim defringe. A rim pixel (alpha > 0 with a fully transparent or off-image neighbour) whose colour is grey
 * (max-min channel spread <= tolerance) and near the reference background (every channel within distance of ref)
 * becomes (0,0,0,0). Repeats rim times on the new rim. Optional harden: afterwards alpha >= harden -> 255, else 0 (RGB
 * kept). Reports the changed-pixel count (the number sprites.json calls "defringed"). */
export function defringe(img, { tolerance = 21, distance = 40, ref = [128, 128, 128], rim = 1, connectivity = 4, harden = null } = {}) {
  if (!int(tolerance, 0, 255) || !int(distance, 0, 255) || !int(rim, 1, 64) || (connectivity !== 4 && connectivity !== 8)) perr("defringe needs integer tolerance 0..255, distance 0..255, rim 1..64, connectivity 4 or 8");
  if (!Array.isArray(ref) || ref.length !== 3 || !ref.every((v) => int(v, 0, 255))) perr("defringe ref must be [r, g, b]");
  if (harden !== null && !int(harden, 1, 255)) perr("defringe harden must be null or an integer 1..255");
  const { width: w, height: h } = img, d = new Uint8Array(img.data), nb = neighbours(connectivity);
  let changed = 0;
  for (let it = 0; it < rim; it++) {
    const hit = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (d[p + 3] === 0) continue;
      let edge = false;
      for (const [dx, dy] of nb) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h || d[(ny * w + nx) * 4 + 3] === 0) { edge = true; break; } }
      if (!edge) continue;
      const r = d[p], g = d[p + 1], b = d[p + 2];
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      if (spread <= tolerance && Math.abs(r - ref[0]) <= distance && Math.abs(g - ref[1]) <= distance && Math.abs(b - ref[2]) <= distance) hit.push(p);
    }
    if (!hit.length) break;
    for (const p of hit) d.fill(0, p, p + 4);
    changed += hit.length;
  }
  if (harden !== null) for (let p = 3; p < d.length; p += 4) d[p] = d[p] >= harden ? 255 : 0;
  return { img: { width: w, height: h, data: d }, changed };
}

function alphaBox(img, alphaMin) {
  const { width: w, height: h, data: d } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] >= alphaMin) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
/** True when every border row/column just inside the padding holds a pixel with alpha >= alphaMin and the padding is clear. */
export function isTight(img, padding = 0, alphaMin = 1) {
  const b = alphaBox(img, alphaMin);
  return !!b && b.x === padding && b.y === padding && b.w === img.width - 2 * padding && b.h === img.height - 2 * padding;
}
/** Tight alpha box (alpha >= alphaMin), plus padding transparent pixels on every side. Checks its own result (TRIM-LOOSE). */
export function trim(img, { padding = 0, alphaMin = 1 } = {}) {
  if (!int(padding, 0, 256) || !int(alphaMin, 1, 255)) perr("trim needs integer padding 0..256 and alphaMin 1..255");
  const b = alphaBox(img, alphaMin);
  if (!b) perr("trim: nothing has alpha >= " + alphaMin);
  const out = mkImage(b.w + 2 * padding, b.h + 2 * padding);
  for (let r = 0; r < b.h; r++) out.data.set(img.data.subarray(((b.y + r) * img.width + b.x) * 4, ((b.y + r) * img.width + b.x + b.w) * 4), ((r + padding) * out.width + padding) * 4);
  if (!isTight(out, padding, alphaMin)) rfail("TRIM-LOOSE", null, "trimmed " + out.width + "x" + out.height + " is not tight at padding " + padding);
  return { img: out, box: b };
}

/** Seam score: mean absolute RGB difference across the wrap edges (left vs right column, top vs bottom row), in
 * thousandths, integer. 0 = the tile wraps without a visible seam. */
export function seamScore(img) {
  const { width: w, height: h, data: d } = img;
  let sum = 0, n = 0;
  for (let y = 0; y < h; y++) { const a = (y * w) * 4, b = (y * w + w - 1) * 4; for (let c = 0; c < 3; c++) sum += Math.abs(d[a + c] - d[b + c]); n += 3; }
  for (let x = 0; x < w; x++) { const a = x * 4, b = ((h - 1) * w + x) * 4; for (let c = 0; c < 3; c++) sum += Math.abs(d[a + c] - d[b + c]); n += 3; }
  return Math.floor((sum * 1000) / n);
}
/** Make a texture tile. "offset-crossfade": roll the image by (offsetX, offsetY) (from the step seed when not given) so
 * the old wrap seams move inside, then cross-fade a band of width px on each inner seam back to the unrolled image.
 * "mirror-blend": blend each edge band of width px with its mirror image so opposite edges meet. Integer math only. */
export function seamless(img, { method, width, offsetX, offsetY } = {}, seed = 0) {
  const { width: w, height: h, data: s } = img;
  if (method !== "offset-crossfade" && method !== "mirror-blend") perr('seamless method must be "offset-crossfade" or "mirror-blend"');
  if (!int(width, 1, Math.floor(Math.min(w, h) / 2))) perr("seamless width must be an integer 1.." + Math.floor(Math.min(w, h) / 2));
  const before = seamScore(img), out = mkImage(w, h), o = out.data;
  if (method === "offset-crossfade") {
    const next = rng(seed);
    const ox = offsetX === undefined ? Math.floor(w / 4) + (next() % Math.max(1, Math.floor(w / 2))) : offsetX;
    const oy = offsetY === undefined ? Math.floor(h / 4) + (next() % Math.max(1, Math.floor(h / 2))) : offsetY;
    if (!int(ox, 1, w - 1) || !int(oy, 1, h - 1)) perr("seamless offsets must be inside the image");
    const sx = w - ox, sy = h - oy;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ri = (((y + oy) % h) * w + ((x + ox) % w)) * 4, oi = (y * w + x) * 4;
      const tx = Math.max(0, width - Math.abs(x - sx)), ty = Math.max(0, width - Math.abs(y - sy)), t = Math.max(tx, ty);
      for (let c = 0; c < 4; c++) o[oi + c] = Math.floor((s[ri + c] * (width - t) + s[oi + c] * t + (width >> 1)) / width);
    }
    return { img: out, seamBefore: before, seamAfter: seamScore(out), offsetX: ox, offsetY: oy };
  }
  o.set(s);
  const tmp = new Uint8Array(o);
  for (let y = 0; y < h; y++) for (let x = 0; x < width; x++) for (const xx of [x, w - 1 - x]) {
    const m = w - 1 - xx, wt = width - x, i = (y * w + xx) * 4, j = (y * w + m) * 4;
    for (let c = 0; c < 4; c++) o[i + c] = Math.floor((tmp[i + c] * (2 * width - wt) + tmp[j + c] * wt + width) / (2 * width));
  }
  const tmp2 = new Uint8Array(o);
  for (let y = 0; y < width; y++) for (const yy of [y, h - 1 - y]) for (let x = 0; x < w; x++) {
    const m = h - 1 - yy, wt = width - y, i = (yy * w + x) * 4, j = (m * w + x) * 4;
    for (let c = 0; c < 4; c++) o[i + c] = Math.floor((tmp2[i + c] * (2 * width - wt) + tmp2[j + c] * wt + width) / (2 * width));
  }
  return { img: out, seamBefore: before, seamAfter: seamScore(out) };
}
/** Resize with integer math only: "nearest" (any size) or "box" (whole-number shrink factors, rounded mean). */
export function resize(img, { width: W2, height: H2, method = "nearest" } = {}) {
  const { width: w, height: h, data: s } = img;
  if (!int(W2, 1, LIMITS.maxSide) || !int(H2, 1, LIMITS.maxSide)) perr("resize width/height must be integers 1.." + LIMITS.maxSide);
  const out = mkImage(W2, H2), o = out.data;
  if (method === "nearest") {
    for (let y = 0; y < H2; y++) { const sy = Math.floor(((2 * y + 1) * h) / (2 * H2)); for (let x = 0; x < W2; x++) { const sx = Math.floor(((2 * x + 1) * w) / (2 * W2)); o.set(s.subarray((sy * w + sx) * 4, (sy * w + sx) * 4 + 4), (y * W2 + x) * 4); } }
    return out;
  }
  if (method !== "box") perr('resize method must be "nearest" or "box"');
  if (w % W2 || h % H2) perr("box resize needs whole-number factors: " + w + "x" + h + " -> " + W2 + "x" + H2);
  const fx = w / W2, fy = h / H2, n = fx * fy;
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) for (let c = 0; c < 4; c++) {
    let sum = 0;
    for (let yy = 0; yy < fy; yy++) for (let xx = 0; xx < fx; xx++) sum += s[((y * fy + yy) * w + x * fx + xx) * 4 + c];
    o[(y * W2 + x) * 4 + c] = Math.floor((sum + (n >> 1)) / n);
  }
  return out;
}
const hasAlpha = (img) => { for (let p = 3; p < img.data.length; p += 4) if (img.data[p] !== 255) return true; return false; };
/** Sidecar text from real pixels. "wh-pairs": {"name": [w, h], ...} (keys sorted, ", " and ": " separators, no newline,
 * the shape FTK's meta.json files use). "sprites-json": one-space indent { name: { w, h, defringed } }, no newline. */
export function metaText(format, entries) {
  const keys = Object.keys(entries).sort(byText);
  if (format === "wh-pairs") return "{" + keys.map((k) => JSON.stringify(k) + ": [" + entries[k].w + ", " + entries[k].h + "]").join(", ") + "}";
  if (format === "sprites-json") return "{\n" + keys.map((k) => " " + JSON.stringify(k) + ": {\n  \"w\": " + entries[k].w + ",\n  \"h\": " + entries[k].h + ",\n  \"defringed\": " + entries[k].defringed + "\n }").join(",\n") + "\n}";
  return perr('emit-meta format must be "wh-pairs" or "sprites-json"');
}

// ------------------------------------------------------------------ v1.1 recipe runner
const HEX64 = /^[0-9a-f]{64}$/;
const WORD = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const relOk = (p) => typeof p === "string" && p.length > 0 && !p.startsWith("/") && !p.includes("\\") && !p.split("/").some((s) => s === ".." || s === "" || s === ".");
const assetsOf = (r) => (r.listing && typeof r.listing.assetsDir === "string" ? r.listing.assetsDir : "assets");

/** Throws RecipeError (RECIPE-BAD, SOURCE-IN-ASSETS, STEP-UNKNOWN) when the recipe is not well formed. */
export function validateRecipe(r) {
  const bad = (m) => rfail("RECIPE-BAD", null, m);
  if (!r || typeof r !== "object" || Array.isArray(r)) bad("not an object");
  if (r.format !== RECIPE_FORMAT) bad('format must be "' + RECIPE_FORMAT + '"');
  if (typeof r.name !== "string" || !WORD.test(r.name)) bad("name must be a plain word");
  if (!Array.isArray(r.sources) || !Array.isArray(r.steps) || !Array.isArray(r.outputs)) bad("sources, steps and outputs must be arrays");
  const A = assetsOf(r), names = new Set(), steps = new Set(), files = new Set();
  for (const s of r.sources) {
    if (!s || typeof s.id !== "string" || !WORD.test(s.id) || names.has(s.id)) bad("source ids must be unique plain words: " + JSON.stringify(s && s.id));
    if (!relOk(s.path)) bad("source " + s.id + " path must be relative and inside the recipe folder");
    if (typeof s.sha256 !== "string" || !HEX64.test(s.sha256)) bad("source " + s.id + " needs a 64-hex sha256");
    if (s.path.split("/").includes(A)) rfail("SOURCE-IN-ASSETS", s.path, "declared sources must live outside " + A + "/");
    names.add(s.id);
  }
  for (const st of r.steps) {
    if (!st || typeof st.id !== "string" || !WORD.test(st.id) || steps.has(st.id)) bad("step ids must be unique plain words: " + JSON.stringify(st && st.id));
    steps.add(st.id);
    if (!OPS.includes(st.op)) rfail("STEP-UNKNOWN", st.id, "op " + JSON.stringify(st.op) + " is not one of " + OPS.join(", "));
    if (!Array.isArray(st.in) || !st.in.length || !st.in.every((x) => typeof x === "string")) bad("step " + st.id + " needs in: [buffer names]");
    if (st.op !== "rename" && st.op !== "check-meta" && (typeof st.out !== "string" || !WORD.test(st.out))) bad("step " + st.id + " needs out: a buffer name");
    if (st.params !== undefined && (typeof st.params !== "object" || st.params === null || Array.isArray(st.params))) bad("step " + st.id + " params must be an object");
    if (st.seed !== undefined && !int(st.seed, 0, 0xffffffff)) bad("step " + st.id + " seed must be an integer 0..4294967295");
  }
  for (const o of r.outputs) {
    if (!o || !relOk(o.file) || files.has(o.file)) bad("outputs need unique relative file names: " + JSON.stringify(o && o.file));
    if (typeof o.from !== "string") bad("output " + o.file + " needs from: a buffer name");
    if (o.sha256 !== undefined && (typeof o.sha256 !== "string" || !HEX64.test(o.sha256))) bad("output " + o.file + " sha256 must be 64 hex");
    if (o.kind !== "generated" && o.kind !== "declared-source") bad("output " + o.file + ' kind must be "generated" or "declared-source"');
    files.add(o.file);
  }
  if (r.listing !== undefined) {
    const L = r.listing;
    if (!L || !relOk(L.file) || L.file.split("/").includes(A) || files.has(L.file)) bad("listing.file must be a relative path outside " + A + "/ and not an output");
    if (typeof L.book !== "string" || typeof L.devCopy !== "string") bad("listing needs book and devCopy");
  }
  return r;
}
/** "id:fingerprint:sSEED" — what the listing pins for each step. fingerprint = sha256 of op, in, out and the params
 * that change pixels; params named expect* are checks on the result (counts, sizes), not processing, and are left out. */
export function stepPin(st) {
  const q = {};
  for (const k of Object.keys(st.params || {})) if (!k.startsWith("expect")) q[k] = st.params[k];
  return st.id + ":" + sha256(canonical({ op: st.op, in: st.in, out: st.out === undefined ? null : st.out, params: q })).slice(0, 16) + ":s" + (st.seed === undefined ? 0 : st.seed);
}
/** Which steps each output depends on (recipe order), from the step graph alone (no pixels read). */
export function lineage(r) {
  const order = new Map(r.steps.map((s, i) => [s.id, i])), have = new Map(r.sources.map((s) => [s.id, []]));
  for (const st of r.steps) {
    const up = [...new Set(st.in.flatMap((n) => have.get(n) || []))];
    if (st.op === "rename") { const m = (st.params && st.params.map) || {}; const moved = st.in.map((n) => [m[n], [...(have.get(n) || []), st.id]]); for (const n of st.in) have.delete(n); for (const [n, l] of moved) if (typeof n === "string") have.set(n, l); }
    else if (st.op !== "check-meta") have.set(st.out, [...up, st.id]);
  }
  const out = {};
  for (const o of r.outputs) out[o.file] = [...new Set(have.get(o.from) || [])].sort((a, b) => order.get(a) - order.get(b));
  return out;
}
/** Load a recipe from a path (its folder is the base for source paths) or take an object (base = baseDir or cwd). */
export function loadRecipe(input, baseDir) {
  if (typeof input === "string") {
    const abs = path.resolve(input);
    let bytes;
    try { bytes = fs.readFileSync(abs); } catch (e) { rfail("RECIPE-BAD", input, "cannot read the recipe (" + (e && e.code) + ")"); }
    let r;
    try { r = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch (e) { rfail("RECIPE-BAD", input, "not JSON"); }
    return { recipe: validateRecipe(r), dir: path.dirname(abs), sha: sha256(bytes) };
  }
  return { recipe: validateRecipe(input), dir: path.resolve(baseDir || "."), sha: sha256(canonical(input)) };
}
const asProblem = (e) => (e instanceof RecipeError ? { code: e.code, file: e.file, msg: e.detail } : { code: "CRASH", file: null, msg: e && e.stack ? String(e.stack).split("\n").slice(0, 3).join(" | ") : String(e) });

async function execute(rec) {
  const { recipe: r, dir } = rec, order = new Map(r.steps.map((s, i) => [s.id, i]));
  const allowed = new Set(r.sources.map((s) => path.resolve(dir, s.path))), bufs = new Map(), reports = {}, srcBytes = new Map();
  const readDeclared = (abs) => { if (!allowed.has(abs)) rfail("READ-OUTSIDE", abs, "not a declared source"); return fs.readFileSync(abs); };
  for (const s of r.sources) {
    const abs = path.resolve(dir, s.path);
    if (!fs.existsSync(abs)) rfail("SOURCE-MISSING", s.path, "declared source not found");
    const bytes = readDeclared(abs), got = sha256(bytes);
    if (got !== s.sha256) rfail("SOURCE-SHA", s.path, "sha256 " + got.slice(0, 16) + "... is not the pinned " + s.sha256.slice(0, 16) + "...");
    srcBytes.set(s.id, bytes);
    bufs.set(s.id, { type: "bytes", value: bytes, steps: [], inputs: [s.id + ":" + s.sha256], adopted: false, raw: true });
  }
  const sortSteps = (a) => [...new Set(a)].sort((x, y) => order.get(x) - order.get(y));
  for (const st of r.steps) {
    try {
      const ins = st.in.map((n) => { const b = bufs.get(n); if (!b) rfail("BUFFER-MISSING", st.id, "no buffer named " + n + " yet"); return b; });
      const p = st.params || {}, steps = sortSteps([...ins.flatMap((b) => b.steps), st.id]), inputs = [...new Set(ins.flatMap((b) => b.inputs))].sort(byText);
      const put = (type, value, extra) => bufs.set(st.out, Object.assign({ type, value, steps, inputs, adopted: false }, extra || {}));
      const img = (b) => (b.type === "image" ? b.value : b.type === "bytes" ? decodeAny(b.value) : perr("step " + st.id + " needs an image, got text"));
      const one = () => { if (ins.length !== 1) perr(st.op + " takes exactly one input"); return ins[0]; };
      switch (st.op) {
        case "decode": { const b = one(); if (b.type !== "bytes") perr("decode needs file bytes"); put("image", decodeAny(b.value)); break; }
        case "crop": put("image", crop(img(one()), p)); break;
        case "cut": {
          if ("input" in p || "output" in p) perr("cut params must not hold input or output (the recipe names them)");
          const res = await makeSprites(Object.assign({}, p, { input: ins.map((b, i) => Object.assign({ name: st.in[i] }, img(b))) }));
          if (res.errors.length) rfail("CUT-ERROR", st.id, res.errors.map((e) => e.name + ": " + e.code).join("; "));
          reports[st.id] = { frames: res.frames.length, scale: res.scale };
          put("image", decodePNG(res.png)); break;
        }
        case "cutProp": { const o = cutProp(img(one()), p); reports[st.id] = { bg: o.bg, softAlphaPixels: o.softAlphaPixels, specksDropped: o.specksDropped, holesCleaned: o.holesCleaned }; put("image", o.img); break; }
        case "largestComponent": { const o = largestComponent(img(one()), p); reports[st.id] = { dropped: o.dropped, blobs: o.blobs }; put("image", o.img); break; }
        case "defringe": {
          const { expectChanged, ...q } = p, o = defringe(img(one()), q);
          reports[st.id] = { changed: o.changed };
          if (expectChanged !== undefined && o.changed !== expectChanged) rfail("DEFRINGE-COUNT", st.id, "changed " + o.changed + " px, expected " + expectChanged);
          put("image", o.img); break;
        }
        case "trim": { const o = trim(img(one()), p); reports[st.id] = { box: o.box }; put("image", o.img); break; }
        case "seamless": { const o = seamless(img(one()), p, st.seed || 0); reports[st.id] = { seamBefore: o.seamBefore, seamAfter: o.seamAfter }; put("image", o.img); break; }
        case "resize": put("image", resize(img(one()), p)); break;
        case "rename": {
          const m = p.map, keys = m && typeof m === "object" && !Array.isArray(m) ? Object.keys(m).sort(byText) : null;
          if (!keys || canonical(keys) !== canonical([...st.in].sort(byText))) rfail("RENAME-MAP", st.id, "map keys must be exactly the step inputs");
          const vals = keys.map((k) => m[k]);
          if (!vals.every((v) => typeof v === "string" && WORD.test(v)) || new Set(vals).size !== vals.length) rfail("RENAME-MAP", st.id, "map values must be distinct plain names");
          if (vals.some((v) => bufs.has(v) && !st.in.includes(v))) rfail("RENAME-MAP", st.id, "a new name is already taken");
          if (typeof p.evidence !== "string" || p.evidence.trim().length < 8) rfail("RENAME-MAP", st.id, "a rename needs an evidence note");
          const moved = keys.map((k) => [m[k], Object.assign({}, bufs.get(k), { steps: sortSteps([...bufs.get(k).steps, st.id]), adopted: false })]);
          for (const k of keys) bufs.delete(k);
          for (const [n, b] of moved) bufs.set(n, b);
          reports[st.id] = { renamed: keys.length };
          break;
        }
        case "adopt": {
          const b = one();
          if (!b.raw) perr("adopt takes a declared source directly");
          if (p.text === true) { try { JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(b.value)); } catch (e) { rfail("ADOPT-CHECK", st.id, "not UTF-8 JSON"); } }
          else {
            const im = decodeAny(b.value), why = [];
            if (p.expectWidth !== undefined && im.width !== p.expectWidth) why.push("width " + im.width + " != " + p.expectWidth);
            if (p.expectHeight !== undefined && im.height !== p.expectHeight) why.push("height " + im.height + " != " + p.expectHeight);
            if (p.expectAlpha !== undefined && hasAlpha(im) !== p.expectAlpha) why.push("alpha " + hasAlpha(im) + " != " + p.expectAlpha);
            if (p.expectSeam !== undefined && seamScore(im) !== p.expectSeam) why.push("seam score " + seamScore(im) + " != " + p.expectSeam);
            if (why.length) rfail("ADOPT-CHECK", st.id, why.join(", "));
            reports[st.id] = { width: im.width, height: im.height, alpha: hasAlpha(im), seam: seamScore(im) };
          }
          put("bytes", new Uint8Array(b.value), { adopted: true, from: st.in[0] });
          break;
        }
        case "emit-meta": case "check-meta": {
          const fmt = p.format, side = st.op === "check-meta" ? ins[0] : null, pics = st.op === "check-meta" ? ins.slice(1) : ins;
          const picNames = p.names !== undefined ? p.names : st.op === "check-meta" ? st.in.slice(1) : st.in;
          if (!Array.isArray(picNames) || picNames.length !== pics.length || !picNames.every((n) => typeof n === "string" && WORD.test(n)) || new Set(picNames).size !== picNames.length) perr("names must be one distinct plain name per picture");
          const counts = p.counts || {};
          if (typeof counts !== "object" || Array.isArray(counts)) perr("counts must map a name to a defringe step id");
          const entries = {};
          pics.forEach((b, i) => {
            const im = img(b), e = { w: im.width, h: im.height };
            if (fmt === "sprites-json" && counts[picNames[i]] !== undefined) {
              const rep = reports[counts[picNames[i]]];
              if (!rep || typeof rep.changed !== "number") perr("counts." + picNames[i] + " must name an earlier defringe step");
              e.defringed = rep.changed;
            }
            entries[picNames[i]] = e;
          });
          if (st.op === "emit-meta") {
            if (fmt === "sprites-json" && Object.values(entries).some((e) => e.defringed === undefined)) perr("sprites-json needs a defringe step for every picture");
            put("text", metaText(fmt, entries), { meta: true }); break;
          }
          let doc;
          try { doc = JSON.parse(side.type === "text" ? side.value : new TextDecoder("utf-8", { fatal: true }).decode(side.value)); } catch (e) { rfail("META-MISMATCH", st.id, "sidecar is not JSON"); }
          const why = [], dk = Object.keys(doc).sort(byText), ek = Object.keys(entries).sort(byText);
          if (canonical(dk) !== canonical(ek)) why.push("names differ from the pictures");
          for (const k of ek) {
            const v = doc[k], e = entries[k];
            const w = Array.isArray(v) ? v[0] : v && v.w, h = Array.isArray(v) ? v[1] : v && v.h;
            if (w !== e.w || h !== e.h) why.push(k + " is " + w + "x" + h + " in the sidecar but " + e.w + "x" + e.h + " in the pixels");
            if (fmt === "sprites-json" && !(v && Number.isInteger(v.defringed) && v.defringed >= 0)) why.push(k + " has no defringed count");
            if (e.defringed !== undefined && v && v.defringed !== e.defringed) why.push(k + " defringed " + (v && v.defringed) + " != step count " + e.defringed);
          }
          if (why.length) rfail("META-MISMATCH", st.id, why.slice(0, 4).join("; "));
          reports[st.id] = { checked: ek.length };
          break;
        }
      }
    } catch (e) { if (e instanceof RecipeError && !e.file) throw new RecipeError(e.code, st.id, e.detail); throw e; }
  }
  const produced = [], problems = [];
  for (const o of [...r.outputs].sort((a, b) => byText(a.file, b.file))) {
    const b = bufs.get(o.from);
    if (!b) { problems.push({ code: "BUFFER-MISSING", file: o.file, msg: "no buffer named " + o.from }); continue; }
    const bytes = b.type === "image" ? encodePNG(b.value) : b.type === "text" ? new TextEncoder().encode(b.value) : b.value;
    const kind = b.adopted ? "declared-source" : "generated", sha = sha256(bytes);
    if (kind !== o.kind) problems.push({ code: "KIND-MISMATCH", file: o.file, msg: "recipe says " + o.kind + ", but the bytes are " + (b.adopted ? "an adopted declared source" : "made by steps") });
    if (b.adopted && sha256(srcBytes.get(b.from)) !== sha) problems.push({ code: "ADOPT-DIFFERS", file: o.file, msg: "adopted bytes differ from the pinned source " + b.from });
    if (o.sha256 !== undefined && sha !== o.sha256) problems.push({ code: "OUTPUT-SHA", file: o.file, msg: "made sha256 " + sha.slice(0, 16) + "... but the recipe expects " + o.sha256.slice(0, 16) + "..." });
    produced.push({ file: o.file, bytes, sha256: sha, kind, steps: b.steps, inputs: b.inputs, meta: b.meta === true });
  }
  return { produced, problems, reports };
}
/** The listing in Engine Guard v1.3's shape, plus kind / recipe / steps / inputs on each asset row. Sorted, no times. */
export function buildListing(rec, produced) {
  const r = rec.recipe, L = r.listing, A = assetsOf(r), pins = new Map(r.steps.map((s) => [s.id, stepPin(s)])), rid = r.name + "@" + rec.sha.slice(0, 16);
  const assets = produced.filter((p) => p.file.startsWith(A + "/")).sort((a, b) => byText(a.file, b.file))
    .map((p) => ({ file: p.file, sha256: p.sha256, tool: NAME, version: TOOL_VERSION, kind: p.kind, recipe: rid, steps: p.steps.map((id) => pins.get(id)), inputs: p.inputs }));
  return { assets, tools: [{ id: NAME, version: TOOL_VERSION, devCopy: L.devCopy, book: L.book }] };
}
export const listingText = (listing) => JSON.stringify(listing, null, 1) + "\n";
function shapeProblems(L) {
  const p = [];
  if (!L || !Array.isArray(L.assets) || !Array.isArray(L.tools)) return [{ code: "LISTING-BAD", file: null, msg: "listing needs assets[] and tools[]" }];
  for (const a of L.assets) if (!a || typeof a.file !== "string" || typeof a.sha256 !== "string" || typeof a.tool !== "string" || typeof a.version !== "string") p.push({ code: "LISTING-BAD", file: a && a.file, msg: "row needs file, sha256, tool, version" });
  const own = L.tools.filter((t) => t && t.id === NAME);
  if (own.length !== 1 || own[0].version !== TOOL_VERSION || typeof own[0].book !== "string" || !own[0].book.startsWith(NAME + "-v" + TOOL_VERSION + "-")) p.push({ code: "LISTING-TOOL", file: null, msg: "tools[] must hold one " + NAME + " " + TOOL_VERSION + " entry whose book folder is " + NAME + "-v" + TOOL_VERSION + "-<date>" });
  for (const a of L.assets) if (a && (a.tool !== NAME || a.version !== TOOL_VERSION)) p.push({ code: "LISTING-TOOL", file: a.file, msg: "row names " + a.tool + " " + a.version });
  return p;
}
/** Compare the recipe's steps with the pins a listing recorded (refusals before anything runs). */
export function comparePins(r, L) {
  const out = [], cur = new Map(r.steps.map((s, i) => [s.id, { pin: stepPin(s), i }])), lin = lineage(r);
  for (const row of L.assets || []) {
    if (!Array.isArray(row.steps)) continue;
    const ids = row.steps.map((s) => String(s).split(":")[0]);
    for (const pin of row.steps) {
      const [id, fp, sd] = String(pin).split(":"), c = cur.get(id);
      if (!c) { out.push({ code: "STEP-MISSING", file: row.file, msg: "the listing names step " + id + ", the recipe has none" }); continue; }
      const [, cfp, csd] = c.pin.split(":");
      if (cfp !== fp) out.push({ code: "STEP-PARAM", file: row.file, msg: "step " + id + " differs from the listed fingerprint" });
      else if (csd !== sd) out.push({ code: "SEED-CHANGED", file: row.file, msg: "step " + id + " seed " + csd.slice(1) + " (listed " + String(sd).slice(1) + ")" });
    }
    const idx = ids.map((id) => cur.get(id)).filter(Boolean).map((c) => c.i);
    if (idx.some((v, k) => k > 0 && v < idx[k - 1])) out.push({ code: "STEP-ORDER", file: row.file, msg: "steps " + ids.join(",") + " are in another order in the recipe" });
    const now = lin[row.file];
    if (now) for (const id of now) if (!ids.includes(id)) out.push({ code: "STEP-EXTRA", file: row.file, msg: "step " + id + " is not in the listing" });
  }
  return out;
}
function walk(dir, rel, out) {
  let names;
  try { names = fs.readdirSync(dir).sort(byText); } catch (e) { return out; }
  for (const n of names) { const p = path.join(dir, n), q = rel ? rel + "/" + n : n; if (fs.statSync(p).isDirectory()) walk(p, q, out); else out.push(q); }
  return out;
}
/** Run a recipe in memory and write every output plus the listing into outDir. Writes nothing when anything is wrong. */

// ------------------------------------------------------------------------------------------------ v1.2 cutProp (fast static prop cutout)
function _propParseBg(bg) {
  if (Array.isArray(bg) && bg.length >= 3) return [bg[0] | 0, bg[1] | 0, bg[2] | 0];
  if (typeof bg === "string") {
    const s = bg.trim().toLowerCase();
    if (s === "black") return [0, 0, 0];
    if (s === "white") return [255, 255, 255];
    const m = /^#([0-9a-f]{6})$/.exec(s);
    if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
  }
  return null;
}

function _propDist(r, g, b, br, bg, bb) {
  const dr = Math.abs(r - br), dg = Math.abs(g - bg), db = Math.abs(b - bb);
  const mx = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
  const eu = Math.sqrt(dr * dr + dg * dg + db * db) / 1.7320508;
  return mx * 0.6 + eu * 0.4;
}

function _propMedian(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

function _propDetectBg(img) {
  const { width: w, height: h, data } = img;
  const rs = [], gs = [], bs = [];
  const sample = (x, y) => {
    const o = (y * w + x) * 4;
    if (data[o + 3] < 16) return;
    rs.push(data[o]); gs.push(data[o + 1]); bs.push(data[o + 2]);
  };
  const stepX = Math.max(1, (w / 128) | 0), stepY = Math.max(1, (h / 128) | 0);
  for (let x = 0; x < w; x += stepX) { sample(x, 0); if (h > 1) sample(x, h - 1); }
  for (let y = 0; y < h; y += stepY) { sample(0, y); if (w > 1) sample(w - 1, y); }
  // Extra corner weight
  const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [1, 1], [w - 2, 1], [1, h - 2], [w - 2, h - 2]];
  for (const [cx, cy] of corners) if (cx >= 0 && cx < w && cy >= 0 && cy < h) { sample(cx, cy); sample(cx, cy); }
  const br = _propMedian(rs), bg = _propMedian(gs), bb = _propMedian(bs);
  const dists = [];
  for (let i = 0; i < rs.length; i++) dists.push(_propDist(rs[i], gs[i], bs[i], br, bg, bb));
  dists.sort((a, b) => a - b);
  const p75 = dists.length ? dists[Math.min(dists.length - 1, Math.floor(dists.length * 0.75))] : 0;
  return { rgb: [br, bg, bb], p75 };
}

/**
 * cutProp(input, opts?) -> { img, png, width, height, bg, tolerance, feather, softAlphaPixels, opaquePixels, transparentPixels, specksDropped, holesCleaned }
 * Fast static single-frame prop cutout (gems, pillars, shadows, aura rings, sigils, projectiles) in pure JS:
 * auto backdrop detection, flood-fill exterior matte + soft anti-aliased feather, color despill, optional interior hole cleanup,
 * stray speck removal, tight crop with padding, and optional aspect-preserving resize. Zero Python/Pillow.
 */
function _propResize(img, tw, th) {
  const { width: sw, height: sh, data: src } = img;
  const dst = new Uint8Array(tw * th * 4);
  const sx = sw / tw, sy = sh / th;
  for (let y = 0; y < th; y++) {
    const y0 = y * sy, y1 = (y + 1) * sy;
    const iy0 = Math.floor(y0), iy1 = Math.min(sh - 1, Math.ceil(y1) - 1);
    for (let x = 0; x < tw; x++) {
      const x0 = x * sx, x1 = (x + 1) * sx;
      const ix0 = Math.floor(x0), ix1 = Math.min(sw - 1, Math.ceil(x1) - 1);
      let pr = 0, pg = 0, pb = 0, pa = 0, wsum = 0;
      for (let yy = iy0; yy <= iy1; yy++) {
        const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
        if (wy <= 0) continue;
        for (let xx = ix0; xx <= ix1; xx++) {
          const wx = Math.min(xx + 1, x1) - Math.max(xx, x0);
          if (wx <= 0) continue;
          const wt = wx * wy;
          const o = (yy * sw + xx) * 4;
          const a = src[o + 3] / 255;
          pr += src[o] * a * wt;
          pg += src[o + 1] * a * wt;
          pb += src[o + 2] * a * wt;
          pa += a * wt;
          wsum += wt;
        }
      }
      const doff = (y * tw + x) * 4;
      if (wsum > 0 && pa > 0) {
        const af = pa / wsum;
        dst[doff] = Math.max(0, Math.min(255, Math.round(pr / pa)));
        dst[doff + 1] = Math.max(0, Math.min(255, Math.round(pg / pa)));
        dst[doff + 2] = Math.max(0, Math.min(255, Math.round(pb / pa)));
        dst[doff + 3] = Math.max(0, Math.min(255, Math.round(af * 255)));
      }
    }
  }
  return { width: tw, height: th, data: dst };
}

export function cutProp(input, opts = {}) {
  const srcImg = (input instanceof Uint8Array || Buffer.isBuffer(input)) ? decodeAny(input) : input;
  if (!srcImg || !srcImg.width || !srcImg.height || !srcImg.data) throw new SpriteError("bad-input", "cutProp needs an image {width,height,data} or PNG/JPEG bytes");
  const w = srcImg.width, h = srcImg.height, n = w * h;
  const src = srcImg.data;
  const out = new Uint8Array(src);

  const tolBase = typeof opts.tolerance === "number" && Number.isFinite(opts.tolerance) && opts.tolerance >= 0 ? opts.tolerance : 30;
  const feather = typeof opts.feather === "number" && Number.isFinite(opts.feather) && opts.feather >= 0 ? opts.feather : 24;
  const despill = opts.despill !== false;
  const cleanHoles = opts.cleanHoles !== false;
  const minSpeckPx = typeof opts.minSpeckPx === "number" && opts.minSpeckPx >= 0 ? Math.floor(opts.minSpeckPx) : 16;
  const padding = typeof opts.padding === "number" && opts.padding >= 0 ? Math.floor(opts.padding) : 2;
  const largestOnly = opts.largestOnly === true;

  let bgRgb = _propParseBg(opts.background);
  let effTol = tolBase;
  if (!bgRgb) {
    const det = _propDetectBg(srcImg);
    bgRgb = det.rgb;
    effTol = Math.max(tolBase, Math.min(68, Math.round(det.p75 * 1.5 + 10)));
  }
  const [br, bg, bb] = bgRgb;
  const softCut = effTol + feather;

  // Precompute per-pixel backdrop distance
  const dist = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const o = p * 4;
    dist[p] = src[o + 3] < 8 ? 0 : _propDist(src[o], src[o + 1], src[o + 2], br, bg, bb);
  }

  // 1. Exterior flood-fill (4-connected) through hard backdrop (dist <= effTol)
  const extBg = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  const push = (p) => { if (!extBg[p] && dist[p] <= effTol) { extBg[p] = 1; stack[sp++] = p; } };
  for (let x = 0; x < w; x++) { push(x); if (h > 1) push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); if (w > 1) push(y * w + (w - 1)); }
  while (sp > 0) {
    const p = stack[--sp], x = p % w, y = (p / w) | 0;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (y > 0) push(p - w);
    if (y < h - 1) push(p + w);
  }

  // 2. Soft-edge expansion from exterior background into feather band (dist <= softCut)
  const softMask = new Uint8Array(n);
  if (feather > 0) {
    const q = new Int32Array(n);
    let qh = 0, qt = 0;
    for (let p = 0; p < n; p++) {
      if (!extBg[p]) continue;
      const x = p % w, y = (p / w) | 0;
      const tryN = (np) => {
        if (!extBg[np] && !softMask[np] && dist[np] <= softCut) { softMask[np] = 1; q[qt++] = np; }
      };
      if (x > 0) tryN(p - 1);
      if (x < w - 1) tryN(p + 1);
      if (y > 0) tryN(p - w);
      if (y < h - 1) tryN(p + w);
    }
    while (qh < qt) {
      const p = q[qh++], x = p % w, y = (p / w) | 0;
      const tryN = (np) => {
        if (!extBg[np] && !softMask[np] && dist[np] <= softCut) { softMask[np] = 1; q[qt++] = np; }
      };
      if (x > 0) tryN(p - 1);
      if (x < w - 1) tryN(p + 1);
      if (y > 0) tryN(p - w);
      if (y < h - 1) tryN(p + w);
    }
  }

  // 3. Optional interior hole cleanup (enclosed pockets matching backdrop within tight tolerance)
  let holesCleaned = 0;
  if (cleanHoles) {
    const holeTol = effTol * 0.82;
    const seen = new Uint8Array(n);
    const comp = new Int32Array(n);
    for (let p = 0; p < n; p++) {
      if (extBg[p] || softMask[p] || seen[p] || dist[p] > holeTol) continue;
      let cLen = 0;
      stack[0] = p; sp = 1; seen[p] = 1;
      while (sp > 0) {
        const cur = stack[--sp];
        comp[cLen++] = cur;
        const x = cur % w, y = (cur / w) | 0;
        const pushH = (np) => { if (!extBg[np] && !softMask[np] && !seen[np] && dist[np] <= holeTol) { seen[np] = 1; stack[sp++] = np; } };
        if (x > 0) pushH(cur - 1);
        if (x < w - 1) pushH(cur + 1);
        if (y > 0) pushH(cur - w);
        if (y < h - 1) pushH(cur + w);
      }
      if (cLen >= 12) {
        holesCleaned++;
        for (let i = 0; i < cLen; i++) {
          const hp = comp[i];
          extBg[hp] = 1;
          const x = hp % w, y = (hp / w) | 0;
          const markS = (np) => { if (!extBg[np] && dist[np] <= softCut) softMask[np] = 1; };
          if (x > 0) markS(hp - 1);
          if (x < w - 1) markS(hp + 1);
          if (y > 0) markS(hp - w);
          if (y < h - 1) markS(hp + w);
        }
      }
    }
  }

  // 4. Apply alpha matte + smooth 1px rim + color despill
  for (let p = 0; p < n; p++) {
    const o = p * 4;
    if (extBg[p]) {
      out[o + 3] = 0;
      continue;
    }
    if (softMask[p] && feather > 0) {
      const cov = Math.max(0, Math.min(1, (dist[p] - effTol) / feather));
      const a = Math.max(1, Math.min(254, Math.round(cov * (src[o + 3] / 255) * 255)));
      out[o + 3] = a;
      if (despill && a > 0 && a < 255) {
        const af = a / 255;
        const inv = 1 - af;
        out[o] = Math.max(0, Math.min(255, Math.round((src[o] - inv * br) / af)));
        out[o + 1] = Math.max(0, Math.min(255, Math.round((src[o + 1] - inv * bg) / af)));
        out[o + 2] = Math.max(0, Math.min(255, Math.round((src[o + 2] - inv * bb) / af)));
      }
    }
  }

  // Guarantee soft anti-aliased transition on opaque boundary pixels directly touching transparent background
  if (feather > 0) {
    const rimCut = softCut + feather * 0.75;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x, o = p * 4;
        if (out[o + 3] !== 255) continue;
        const touchesBg = out[(p - 1) * 4 + 3] === 0 || out[(p + 1) * 4 + 3] === 0 || out[(p - w) * 4 + 3] === 0 || out[(p + w) * 4 + 3] === 0;
        if (!touchesBg) continue;
        const t = Math.max(0.25, Math.min(0.92, dist[p] / Math.max(1, rimCut)));
        const a = Math.max(64, Math.min(235, Math.round(t * 255)));
        out[o + 3] = a;
        if (despill) {
          const af = a / 255, inv = 1 - af;
          out[o] = Math.max(0, Math.min(255, Math.round((src[o] - inv * br) / af)));
          out[o + 1] = Math.max(0, Math.min(255, Math.round((src[o + 1] - inv * bg) / af)));
          out[o + 2] = Math.max(0, Math.min(255, Math.round((src[o + 2] - inv * bb) / af)));
        }
      }
    }
  }

  // 5. Remove tiny isolated noise specks (or keep largest component only if requested)
  let specksDropped = 0;
  if (minSpeckPx > 0 || largestOnly) {
    const vis = new Uint8Array(n);
    const comps = [];
    for (let p = 0; p < n; p++) {
      if (vis[p] || out[p * 4 + 3] < 8) continue;
      const list = [];
      stack[0] = p; sp = 1; vis[p] = 1;
      while (sp > 0) {
        const cur = stack[--sp];
        list.push(cur);
        const x = cur % w, y = (cur / w) | 0;
        const pushC = (np) => { if (!vis[np] && out[np * 4 + 3] >= 8) { vis[np] = 1; stack[sp++] = np; } };
        if (x > 0) pushC(cur - 1);
        if (x < w - 1) pushC(cur + 1);
        if (y > 0) pushC(cur - w);
        if (y < h - 1) pushC(cur + w);
      }
      comps.push(list);
    }
    let maxLen = 0;
    for (const c of comps) if (c.length > maxLen) maxLen = c.length;
    for (const c of comps) {
      const drop = largestOnly ? (c.length < maxLen) : (c.length < minSpeckPx && c.length < maxLen);
      if (drop) {
        specksDropped++;
        for (const p of c) out[p * 4 + 3] = 0;
      }
    }
  }

  // 6. Tight crop + padding
  let curImg = trim({ width: w, height: h, data: out }, { padding, alphaMin: 4 }).img;

  // 7. Optional aspect-preserving resize
  const reqW = typeof opts.width === "number" && opts.width > 0 ? Math.round(opts.width) : null;
  const reqH = typeof opts.height === "number" && opts.height > 0 ? Math.round(opts.height) : null;
  const maxSide = typeof opts.maxSide === "number" && opts.maxSide > 0 ? Math.round(opts.maxSide) : null;
  let tw = curImg.width, th = curImg.height;
  if (reqW && reqH) { tw = reqW; th = reqH; }
  else if (reqH) { th = reqH; tw = Math.max(1, Math.round(curImg.width * (reqH / curImg.height))); }
  else if (reqW) { tw = reqW; th = Math.max(1, Math.round(curImg.height * (reqW / curImg.width))); }
  else if (maxSide && Math.max(curImg.width, curImg.height) > maxSide) {
    const sc = maxSide / Math.max(curImg.width, curImg.height);
    tw = Math.max(1, Math.round(curImg.width * sc));
    th = Math.max(1, Math.round(curImg.height * sc));
  }
  if (tw !== curImg.width || th !== curImg.height) {
    curImg = opts.method === "nearest" ? resize(curImg, { width: tw, height: th, method: "nearest" }) : _propResize(curImg, tw, th);
  }

  // Count alpha distribution
  let softAlphaPixels = 0, opaquePixels = 0, transparentPixels = 0;
  const td = curImg.data, tn = curImg.width * curImg.height;
  for (let i = 0; i < tn; i++) {
    const a = td[i * 4 + 3];
    if (a === 0) transparentPixels++;
    else if (a === 255) opaquePixels++;
    else softAlphaPixels++;
  }

  const png = encodePNG(curImg);
  return {
    img: curImg, png, width: curImg.width, height: curImg.height,
    bg: bgRgb, tolerance: effTol, feather,
    softAlphaPixels, opaquePixels, transparentPixels, specksDropped, holesCleaned,
  };
}

/**
 * cutPropFile(srcPath, outPath, opts?) -> provenance entry.
 * One-command static prop cutout from a raw image file to a transparent soft-edge PNG,
 * optionally writing/updating a provenance.json record with source + output SHA-256 and parameters.
 */
export async function cutPropFile(srcPath, outPath, opts = {}) {
  const raw = fs.readFileSync(srcPath);
  const sourceSha256 = sha256(raw);
  const res = cutProp(raw, opts);
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, res.png);
  const outputSha256 = sha256(res.png);
  const entry = {
    tool: "sprite-maker",
    version: TOOL_VERSION,
    op: "cutProp",
    source: opts.sourceRel || srcPath,
    sourceSha256,
    output: opts.outputRel || outPath,
    outputSha256,
    width: res.width,
    height: res.height,
    bg: res.bg,
    softAlphaPixels: res.softAlphaPixels,
    opaquePixels: res.opaquePixels,
    transparentPixels: res.transparentPixels,
    specksDropped: res.specksDropped,
    holesCleaned: res.holesCleaned,
    params: {
      background: opts.background ?? "auto",
      tolerance: res.tolerance,
      feather: res.feather,
      despill: opts.despill !== false,
      cleanHoles: opts.cleanHoles !== false,
      minSpeckPx: opts.minSpeckPx ?? 16,
      padding: opts.padding ?? 2,
      width: opts.width ?? null,
      height: opts.height ?? null,
      maxSide: opts.maxSide ?? null,
    },
  };
  if (opts.provenance) {
    const provPath = path.resolve(opts.provenance);
    let doc = { format: "sprite-maker-provenance/1.2", tool: "sprite-maker", version: TOOL_VERSION, props: [] };
    if (fs.existsSync(provPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(provPath, "utf8"));
        if (parsed && typeof parsed === "object") {
          doc = parsed;
          if (!Array.isArray(doc.props)) doc.props = [];
        }
      } catch (_) {}
    }
    const idx = doc.props.findIndex((p) => p && p.output === entry.output);
    if (idx >= 0) doc.props[idx] = entry;
    else doc.props.push(entry);
    fs.mkdirSync(path.dirname(provPath), { recursive: true });
    fs.writeFileSync(provPath, JSON.stringify(doc, null, 2) + "\n");
  }
  return entry;
}

export async function run(input, opts = {}) {
  const rec = opts.rec || loadRecipe(input, opts.baseDir), outDir = opts.out ? path.resolve(opts.out) : null;
  const res = await execute(rec);
  const listing = rec.recipe.listing ? buildListing(rec, res.produced) : null;
  const ltext = listing ? listingText(listing) : null;
  if (res.problems.length && !opts.force) return { ok: false, problems: res.problems, outputs: [] };
  if (outDir) {
    const put = (rel, bytes) => {
      const abs = path.resolve(outDir, rel);
      if (!abs.startsWith(outDir + path.sep)) rfail("WRITE-OUTSIDE", rel, "outside " + outDir);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, bytes);
    };
    for (const p of res.produced) put(p.file, p.bytes);
    if (ltext) put(rec.recipe.listing.file, ltext);
  }
  const lines = res.produced.map((p) => p.file + " " + p.sha256);
  if (ltext) lines.push(rec.recipe.listing.file + " " + sha256(ltext));
  return { ok: !res.problems.length, problems: res.problems, outputs: res.produced.map(({ file, sha256: s, kind, steps, inputs }) => ({ file, sha256: s, kind, steps, inputs })), listing, listingSha: ltext ? sha256(ltext) : null, reports: res.reports, digest: sha256(lines.join("\n")), _produced: res.produced, _rec: rec };
}
/** Re-run from the declared sources into a fresh temp folder and compare every output byte for byte: with the
 * recipe's expected shas, with a listing (opts.listing: path or object; refuses first on any pin difference) and with
 * the files in a folder (opts.against). Returns { ok, refused, problems: [{ code, file, msg }], outputs, digest }. */
export async function replay(input, opts = {}) {
  let rec, L = null;
  try { rec = loadRecipe(input, opts.baseDir); } catch (e) { return { ok: false, refused: true, problems: [asProblem(e)], outputs: [] }; }
  const pre = [];
  if (opts.listing) {
    try { L = typeof opts.listing === "string" ? JSON.parse(fs.readFileSync(path.resolve(opts.listing), "utf8")) : opts.listing; } catch (e) { pre.push({ code: "LISTING-BAD", file: String(opts.listing), msg: "cannot read the listing" }); }
    if (L) pre.push(...shapeProblems(L), ...comparePins(rec.recipe, L));
  }
  if (pre.length) return { ok: false, refused: true, problems: pre, outputs: [] };
  const tmp = fs.mkdtempSync(path.join(tmpRoot(), "sm11-replay-"));
  try {
    let res;
    try { res = await run(null, { rec, out: tmp, force: true }); } catch (e) { return { ok: false, refused: false, problems: [asProblem(e)], outputs: [] }; }
    const problems = [...res.problems], A = assetsOf(rec.recipe), byFile = new Map(res._produced.map((p) => [p.file, p]));
    for (const p of res._produced) { let disk = null; try { disk = fs.readFileSync(path.join(tmp, p.file)); } catch (e) { /* missing */ } if (!disk || sha256(disk) !== p.sha256) problems.push({ code: "OUTPUT-MISSING", file: p.file, msg: "not written to the temp folder" }); }
    if (L) {
      const rows = new Map(L.assets.map((a) => [a.file, a]));
      for (const p of res._produced) if (p.file.startsWith(A + "/")) {
        const a = rows.get(p.file);
        if (!a) { problems.push({ code: "UNLISTED", file: p.file, msg: "the recipe makes it, the listing has no row" }); continue; }
        if (a.sha256 !== p.sha256) problems.push({ code: "LISTING-SHA", file: p.file, msg: "listing sha " + String(a.sha256).slice(0, 16) + "... vs made " + p.sha256.slice(0, 16) + "..." });
        if (a.kind !== undefined && a.kind !== p.kind) problems.push({ code: "KIND-MISMATCH", file: p.file, msg: "listed as " + a.kind + ", made as " + p.kind });
      }
      for (const a of L.assets) if (!byFile.has(a.file)) problems.push({ code: "OUTPUT-MISSING", file: a.file, msg: "listed, but the recipe does not make it" });
    }
    if (opts.against) {
      const root = path.resolve(opts.against);
      for (const p of res._produced) {
        let disk = null;
        try { disk = fs.readFileSync(path.join(root, p.file)); } catch (e) { /* missing */ }
        if (!disk) problems.push({ code: "OUTPUT-MISSING", file: p.file, msg: "not in " + opts.against });
        else if (sha256(disk) !== p.sha256) problems.push({ code: p.meta ? "META-MISMATCH" : "OUTPUT-SHA", file: p.file, msg: (p.meta ? "sidecar differs from what emit-meta computes from the pixels" : "bytes on disk differ from the replay") });
      }
      const listed = L ? new Set(L.assets.map((a) => a.file)) : null;
      for (const f of walk(path.join(root, A), A, [])) {
        if (rec.recipe.listing && f === rec.recipe.listing.file) continue;
        if (!byFile.has(f)) problems.push({ code: "UNLISTED", file: f, msg: "on disk under " + A + "/, but no recipe output" });
        else if (listed && !listed.has(f)) problems.push({ code: "UNLISTED", file: f, msg: "on disk, but no listing row" });
      }
    }
    return { ok: !problems.length, refused: false, problems, outputs: res.outputs.map(({ file, sha256: s, kind }) => ({ file, sha256: s, kind })), listingSha: res.listingSha, digest: res.digest, reports: res.reports };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
/** Authoring aid: the recipe with every output sha256 filled from a run (nothing written). */
export async function record(input, opts = {}) {
  const rec = loadRecipe(input, opts.baseDir), res = await execute(rec), shas = new Map(res.produced.map((p) => [p.file, p.sha256]));
  return Object.assign({}, rec.recipe, { outputs: rec.recipe.outputs.map((o) => Object.assign({}, o, { sha256: shas.get(o.file) })) });
}
const fmtProblems = (ps) => ps.map((p) => "  " + p.code + (p.file ? " " + p.file : "") + ": " + p.msg).join("\n");
export async function cli(argv) {
  const [cmd, file, ...rest] = argv, opt = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
  const usage = "usage: sprite-maker.js run <recipe.json> --out DIR | replay <recipe.json> [--listing FILE] [--against DIR] [--json] | record <recipe.json> | cut-prop <src> <out> [--height N] [--width N] [--max-side N] [--tolerance N] [--feather N] [--provenance FILE] | codes";
  try {
    if (cmd === "codes") { for (const k of Object.keys(CODES)) console.log(k + "  " + CODES[k]); return 0; }
    if (cmd === "cut-prop") {
      const outPath = rest[0];
      if (!file || !outPath || outPath.startsWith("--")) { console.error(usage); return 2; }
      const flag = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
      const numFlag = (k) => { const v = flag(k); return v !== undefined ? Number(v) : undefined; };
      const entry = await cutPropFile(file, outPath, {
        height: numFlag("--height"),
        width: numFlag("--width"),
        maxSide: numFlag("--max-side"),
        tolerance: numFlag("--tolerance"),
        feather: numFlag("--feather"),
        padding: numFlag("--padding"),
        background: flag("--bg") || "auto",
        cleanHoles: !rest.includes("--no-holes"),
        largestOnly: rest.includes("--largest-only"),
        provenance: flag("--provenance"),
      });
      console.log("CUT-PROP: PASS " + entry.output + " (" + entry.width + "x" + entry.height + ", softAlpha=" + entry.softAlphaPixels + ", sha=" + entry.outputSha256.slice(0, 16) + ")");
      return 0;
    }
    if (!file || !["run", "replay", "record"].includes(cmd)) { console.error(usage); return 2; }
    if (cmd === "record") { console.log(JSON.stringify(await record(file), null, 1)); return 0; }
    if (cmd === "run") {
      if (!opt("--out")) { console.error(usage); return 2; }
      const r = await run(file, { out: opt("--out") });
      console.log((r.ok ? "RUN: PASS " : "RUN: FAIL ") + r.outputs.length + " outputs" + (r.listingSha ? ", listing " + r.listingSha.slice(0, 16) : "") + (r.ok ? ", digest " + r.digest.slice(0, 16) : "\n" + fmtProblems(r.problems)));
      return r.ok ? 0 : 1;
    }
    const r = await replay(file, { listing: opt("--listing"), against: opt("--against") });
    if (rest.includes("--json")) console.log(JSON.stringify({ ok: r.ok, refused: r.refused, problems: r.problems, digest: r.digest || null, listingSha: r.listingSha || null, outputs: r.outputs }, null, 1));
    else console.log((r.ok ? "REPLAY: PASS " : r.refused ? "REPLAY: REFUSED " : "REPLAY: FAIL ") + r.outputs.length + " outputs" + (r.ok ? ", digest " + r.digest.slice(0, 16) + ", listing " + (r.listingSha || "-").slice(0, 16) : "\n" + fmtProblems(r.problems)));
    return r.ok ? 0 : 1;
  } catch (e) { const p = asProblem(e); console.log("FAIL " + p.code + (p.file ? " " + p.file : "") + ": " + p.msg); return 1; }
}
const IS_MAIN = (() => { try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath()); } catch (e) { return false; } })();
if (IS_MAIN) process.exitCode = await cli(process.argv.slice(2));
