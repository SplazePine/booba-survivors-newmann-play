// Sprite Mesh Deformer v1 (PROPOSED, 2026-12-21) - Newmann Engine book packet sprite-mesh-deformer-v1-20261221.
// Zero-dependency ES module. Canvas 2D affine triangle-grid sprite deformation for painted sprites.
// Coordinates: mesh vertices live in normalized sprite space (u right, v down, 0..1 across the source crop).
// Rest pose: x == u and y == v for every vertex.

export const SPRITE_MESH_DEFORMER_VERSION = "1.0.0-proposed";
export const DEFAULT_MAX_DISPLACEMENT = 0.35;
export const DEFAULT_BLEED_PX = 0.6;

const EPS_AREA = 1e-9;

function finite(n, fallback) {
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}
function clamp(n, lo, hi) { return n < lo ? lo : n > hi ? hi : n; }

function assertMesh(mesh) {
  if (!mesh || !Array.isArray(mesh.vertices) || !Array.isArray(mesh.triangles)) {
    throw new TypeError("expected a sprite mesh from createMeshGrid()");
  }
  return mesh;
}

/**
 * Build a triangle grid over a sprite (or a sub-rectangle of a sprite sheet / atlas).
 * cols, rows: number of cells (vertices = (cols+1)*(rows+1), triangles = cols*rows*2).
 * opts.source: { sx, sy, sw, sh } pixel crop in the source image; null means the whole image.
 */
export function createMeshGrid(cols = 8, rows = 8, opts = {}) {
  cols = Math.floor(finite(cols, 8));
  rows = Math.floor(finite(rows, 8));
  if (cols < 1 || rows < 1 || cols > 256 || rows > 256) throw new RangeError("cols and rows must be integers from 1 to 256");
  const vertices = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols, v = j / rows;
      vertices.push({ u, v, x: u, y: v });
    }
  }
  const triangles = [];
  const stride = cols + 1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
      triangles.push([a, b, c], [b, d, c]);
    }
  }
  let source = null;
  if (opts && opts.source) {
    const s = opts.source;
    source = { sx: finite(s.sx, 0), sy: finite(s.sy, 0), sw: finite(s.sw, 0), sh: finite(s.sh, 0) };
  }
  return { cols, rows, vertices, triangles, source, clamped: 0 };
}

/** Put every vertex back on its rest position. */
export function resetMesh(mesh) {
  assertMesh(mesh);
  for (const p of mesh.vertices) { p.x = p.u; p.y = p.v; }
  mesh.clamped = 0;
  return mesh;
}

/** Deep copy of a mesh (vertices copied). */
export function cloneMesh(mesh) {
  assertMesh(mesh);
  return {
    cols: mesh.cols, rows: mesh.rows,
    vertices: mesh.vertices.map((p) => ({ u: p.u, v: p.v, x: p.x, y: p.y })),
    triangles: mesh.triangles.map((t) => [t[0], t[1], t[2]]),
    source: mesh.source ? { ...mesh.source } : null,
    clamped: mesh.clamped || 0,
  };
}

// ---------------------------------------------------------------------------
// Deformers. Each reads the current positions and writes new ones, so they compose.
// ---------------------------------------------------------------------------

/**
 * Damped spring squash-and-stretch. phase is in radians (drive it with time * speed).
 * squish = amplitude * exp(-decay * phase) * sin(phase); squish > 0 squashes (short and wide).
 * volumePreserve keeps sx * sy == 1. anchorY (default 1 = bottom) stays pinned vertically.
 */
export function applyJellyBounce(mesh, opts = {}) {
  assertMesh(mesh);
  const phase = finite(opts.phase, 0);
  const amplitude = finite(opts.amplitude, 0.25);
  const decay = Math.max(0, finite(opts.decay, 0.6));
  const anchorY = finite(opts.anchorY, 1);
  const volumePreserve = opts.volumePreserve !== false;
  const squish = amplitude * Math.exp(-decay * Math.max(0, phase)) * Math.sin(phase);
  let sy = clamp(1 - squish, 0.2, 5);
  let sx = volumePreserve ? 1 / sy : clamp(1 + squish, 0.2, 5);
  for (const p of mesh.vertices) {
    p.x = 0.5 + (p.x - 0.5) * sx;
    p.y = anchorY + (p.y - anchorY) * sy;
  }
  mesh.lastJelly = { squish, sx, sy };
  return mesh;
}

/**
 * Liquid slosh: a travelling surface wave plus tilt shear. Displacement grows from the anchor
 * (default bottom) toward the top, so the base of a bottle, banner or slime stays planted.
 * fillLevel (0..1) scales how much of the sprite behaves as liquid from the top down.
 */
export function applyLiquidSlosh(mesh, opts = {}) {
  assertMesh(mesh);
  const time = finite(opts.time, 0);
  const tilt = finite(opts.tilt, 0);
  const amplitude = finite(opts.amplitude, 0.05);
  const frequency = finite(opts.frequency, 1.5);
  const fillLevel = clamp(finite(opts.fillLevel, 1), 0, 1);
  const anchorY = finite(opts.anchorY, 1);
  const speed = finite(opts.speed, 3);
  for (const p of mesh.vertices) {
    const h = clamp((anchorY - p.v) / (Math.abs(anchorY) || 1), 0, 1); // 0 at anchor, 1 at top
    const liquidTop = fillLevel <= 0 ? 0 : clamp((h - (1 - fillLevel)) / fillLevel, 0, 1);
    const w = h * h * (0.35 + 0.65 * liquidTop);
    const wave = Math.sin(2 * Math.PI * frequency * p.u - speed * time);
    const wave2 = Math.sin(2 * Math.PI * frequency * 0.5 * p.u + speed * 0.7 * time + 1.3);
    p.y = p.y + amplitude * w * (wave + 0.35 * wave2);
    p.x = p.x + tilt * h + amplitude * 0.6 * w * Math.cos(2 * Math.PI * frequency * p.u - speed * time);
  }
  return mesh;
}

/**
 * Spine bend + sway + idle breathing.
 * angle: sway lean (radians) around the pivot row pivotY (default 1 = feet), applied as a planted
 * horizontal shear so the feet row stays locked to the ground.
 * bend: horizontal curve; the top moves by about bend, with a smooth quadratic profile from the pivot.
 * breathe: signed expansion (e.g. 0.03 * sin(t)); widens the body and lifts the top slightly.
 */
export function applyBendSway(mesh, opts = {}) {
  assertMesh(mesh);
  const angle = finite(opts.angle, 0);
  const bend = finite(opts.bend, 0);
  const pivotY = finite(opts.pivotY, 1);
  const breathe = finite(opts.breathe, 0);
  const span = Math.abs(pivotY) || 1;
  for (const p of mesh.vertices) {
    const h = clamp((pivotY - p.v) / span, -1, 2);
    let x = p.x + bend * h * h;
    let y = p.y;
    if (breathe !== 0) {
      const belly = Math.sin(Math.PI * clamp(p.v, 0, 1)); // strongest around the middle
      x = 0.5 + (x - 0.5) * (1 + breathe * (0.4 + 0.6 * belly));
      y = y - breathe * 0.25 * h;
    }
    if (angle !== 0) {
      // Planted sway: horizontal shear weighted by height above the pivot. The pivot row (feet)
      // never moves, so there is no vertical float/sink and no foot slide from the sway itself.
      x = x + Math.tan(clamp(angle, -1.2, 1.2)) * (pivotY - p.v);
    }
    p.x = x; p.y = y;
  }
  return mesh;
}

/**
 * Pseudo-3D turn from one flat sprite. yaw turns around the vertical axis, pitch around the horizontal.
 * Horizontal foreshortening follows cos(yaw); perspective adds the trapezoidal keystone
 * (the edge nearer the camera grows, the far edge shrinks). Past 90 degrees the sprite is mirrored.
 */
export function applyTurn25D(mesh, opts = {}) {
  assertMesh(mesh);
  const yaw = finite(opts.yaw, 0);
  const pitch = finite(opts.pitch, 0);
  const perspective = Math.max(0, finite(opts.perspective, 0.6));
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  for (const p of mesh.vertices) {
    const x0 = p.x - 0.5, y0 = p.y - 0.5;
    // rotate around vertical axis
    let xr = x0 * cy;
    let zr = x0 * sy;
    // rotate around horizontal axis
    const yr = y0 * cp - zr * sp;
    zr = y0 * sp + zr * cp;
    const denom = 1 + perspective * zr;
    const k = 1 / (Math.abs(denom) < 0.05 ? (denom < 0 ? -0.05 : 0.05) : denom);
    p.x = 0.5 + xr * k;
    p.y = 0.5 + yr * k;
  }
  mesh.lastTurn = { yaw, pitch, backFacing: cy * cp < 0 };
  return mesh;
}

/**
 * Direct control offsets. offsets may be:
 *  - an array parallel to vertices of [dx, dy] or {dx, dy} (missing entries = 0)
 *  - an array of { index, dx, dy } or { col, row, dx, dy }
 *  - a function (vertex, index) => [dx, dy] | {dx, dy} | null
 */
export function applyCageOffsets(mesh, offsets) {
  assertMesh(mesh);
  if (offsets == null) return mesh;
  const stride = mesh.cols + 1;
  const add = (i, o) => {
    if (!o || i < 0 || i >= mesh.vertices.length) return;
    const dx = Array.isArray(o) ? finite(o[0], 0) : finite(o.dx, 0);
    const dy = Array.isArray(o) ? finite(o[1], 0) : finite(o.dy, 0);
    mesh.vertices[i].x += dx;
    mesh.vertices[i].y += dy;
  };
  if (typeof offsets === "function") {
    mesh.vertices.forEach((p, i) => add(i, offsets(p, i)));
  } else if (Array.isArray(offsets)) {
    const sparse = offsets.some((o) => o && !Array.isArray(o) && (o.index != null || o.col != null));
    offsets.forEach((o, i) => {
      if (!o) return;
      if (sparse) {
        if (!Array.isArray(o) && (o.index != null || o.col != null)) {
          const idx = o.index != null ? o.index : Math.round(o.row) * stride + Math.round(o.col);
          add(idx, o);
        }
      } else add(i, o);
    });
  } else if (typeof offsets === "object") {
    for (const key of Object.keys(offsets)) add(Number(key), offsets[key]);
  }
  return mesh;
}

/**
 * Reference Fidelity Lock: keep every vertex within maxFraction of the sprite size from its rest
 * position, so painted art cannot tear into mush unless the lock is loosened. Returns the number
 * of vertices that were pulled back.
 */
export function clampDisplacement(mesh, maxFraction = DEFAULT_MAX_DISPLACEMENT) {
  assertMesh(mesh);
  const max = Math.max(0, finite(maxFraction, DEFAULT_MAX_DISPLACEMENT));
  let n = 0;
  for (const p of mesh.vertices) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) { p.x = p.u; p.y = p.v; n++; continue; }
    const dx = p.x - p.u, dy = p.y - p.v;
    const d = Math.hypot(dx, dy);
    if (d > max && d > 0) {
      const k = max / d;
      p.x = p.u + dx * k;
      p.y = p.v + dy * k;
      n++;
    }
  }
  mesh.clamped = n;
  return n;
}

/** Largest distance of any vertex from its rest position, as a fraction of sprite size. */
export function computeMaxDisplacement(mesh) {
  assertMesh(mesh);
  let m = 0;
  for (const p of mesh.vertices) {
    const d = Math.hypot(p.x - p.u, p.y - p.v);
    if (Number.isFinite(d) && d > m) m = d;
  }
  return m;
}


/**
 * Foot-Plant Lock: pin the bottom row (rest v === anchorV, default 1) to the ground.
 * Vertical: y = anchorV (zero float / sink). Horizontal: the foot anchor (vertex nearest u = anchorU,
 * default 0.5) is pinned to its rest u; with lockX = true every bottom-row vertex keeps its rest x.
 * Returns the number of bottom-row vertices that had drifted before the lock.
 */
export function lockFootPlant(mesh, opts = {}) {
  assertMesh(mesh);
  const anchorV = finite(opts.anchorV, 1);
  const anchorU = finite(opts.anchorU, 0.5);
  const lockX = opts.lockX === true;
  const bottom = mesh.vertices.filter((p) => Math.abs(p.v - anchorV) < 1e-12);
  let anchor = null;
  for (const p of bottom) if (!anchor || Math.abs(p.u - anchorU) < Math.abs(anchor.u - anchorU)) anchor = p;
  let drifted = 0;
  for (const p of bottom) {
    const dx = p.x - p.u, dy = p.y - anchorV;
    if (Math.abs(dy) > 1e-12 || ((lockX || p === anchor) && Math.abs(dx) > 1e-12)) drifted++;
    p.y = anchorV;
    if (lockX || p === anchor) p.x = p.u;
  }
  return drifted;
}

/** Measure foot-plant drift of the bottom row: max |y - anchorV| and the foot-anchor |x - u|. */
export function measureFootPlant(mesh, opts = {}) {
  assertMesh(mesh);
  const anchorV = finite(opts.anchorV, 1);
  const anchorU = finite(opts.anchorU, 0.5);
  const bottom = mesh.vertices.filter((p) => Math.abs(p.v - anchorV) < 1e-12);
  let anchor = null;
  for (const p of bottom) if (!anchor || Math.abs(p.u - anchorU) < Math.abs(anchor.u - anchorU)) anchor = p;
  let maxDY = 0, maxBottomDX = 0;
  for (const p of bottom) {
    maxDY = Math.max(maxDY, Math.abs(p.y - anchorV));
    maxBottomDX = Math.max(maxBottomDX, Math.abs(p.x - p.u));
  }
  return { count: bottom.length, maxDY, maxBottomDX, anchorDX: anchor ? Math.abs(anchor.x - anchor.u) : 0 };
}

/**
 * Triangle winding check (2D signed area). Rest meshes wind positive.
 * inverted = signed area < -eps (folded / inside out). degenerate = |area| <= eps.
 * flipped = every non-degenerate triangle is negative: an intentional mirror, e.g. turn25D past 90 degrees.
 */
export function checkMeshWinding(mesh, opts = {}) {
  assertMesh(mesh);
  const eps = Math.max(0, finite(opts.eps, 1e-12));
  const V = mesh.vertices;
  let inverted = 0, degenerate = 0, positive = 0, minArea = Infinity;
  const invertedIndices = [];
  mesh.triangles.forEach((t, i) => {
    const a = V[t[0]], b = V[t[1]], c = V[t[2]];
    const area = ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
    if (!Number.isFinite(area) || Math.abs(area) <= eps) { degenerate++; invertedIndices.push(i); return; }
    if (area < 0) { inverted++; invertedIndices.push(i); } else positive++;
    if (area < minArea) minArea = area;
  });
  return {
    ok: inverted === 0 && degenerate === 0,
    total: mesh.triangles.length, inverted, degenerate, positive,
    flipped: inverted > 0 && positive === 0 && degenerate === 0,
    minArea: minArea === Infinity ? 0 : minArea,
    invertedIndices,
  };
}

/**
 * Non-inverting guard: if any triangle folded, blend the deformed mesh back toward its rest pose
 * (which winds positive) until every triangle is positive again. Returns { fixed, blend, winding }.
 */
export function preventFoldOver(mesh, opts = {}) {
  assertMesh(mesh);
  let w = checkMeshWinding(mesh, opts);
  if (w.ok) return { fixed: false, blend: 1, winding: w };
  const cur = mesh.vertices.map((p) => [p.x, p.y]);
  for (let step = 19; step >= 0; step--) {
    const k = step / 20;
    mesh.vertices.forEach((p, i) => { p.x = p.u + (cur[i][0] - p.u) * k; p.y = p.v + (cur[i][1] - p.v) * k; });
    w = checkMeshWinding(mesh, opts);
    if (w.ok) return { fixed: true, blend: k, winding: w };
  }
  return { fixed: true, blend: 0, winding: w };
}

function rectOf(destRect) {
  const r = destRect || {};
  return { x: finite(r.x, 0), y: finite(r.y, 0), w: finite(r.w ?? r.width, 1), h: finite(r.h ?? r.height, 1) };
}

/** Axis-aligned bounds of the deformed mesh placed in destRect (canvas pixels). */
export function computeMeshBounds(mesh, destRect) {
  assertMesh(mesh);
  const r = rectOf(destRect);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of mesh.vertices) {
    const x = r.x + p.x * r.w, y = r.y + p.y * r.h;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY, minX, minY, maxX, maxY };
}

function imageSize(image, mesh) {
  const w = finite(image && (image.naturalWidth || image.width || image.videoWidth), 0);
  const h = finite(image && (image.naturalHeight || image.height || image.videoHeight), 0);
  return { w, h };
}

function signedArea(ax, ay, bx, by, cx, cy) {
  return ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
}

/**
 * Draw a deformed sprite with one affine-mapped textured triangle per mesh triangle.
 * destRect: { x, y, w, h } where the rest sprite would be drawn.
 * opts.bleedPx: outward expansion of each triangle clip (default 0.6) to hide hairline seams.
 * opts.backface: "draw" (default, mirrored back is shown) or "hide" (skip triangles facing away).
 * opts.source: override the mesh source crop { sx, sy, sw, sh }.
 * opts.uvInsetPx: UV safe margin. The sampled source rect is inset by this many pixels on every side,
 *   and bleed samples are clipped to that inset rect, so neighbouring atlas frames can never bleed in.
 *   Pair it with 1-2 px of transparent padding around the sprite.
 * opts.footPlant: true pins the bottom row with lockFootPlant() before drawing.
 * opts.preventFoldOver: true runs preventFoldOver() before drawing.
 * Returns { drawn, skipped, backFacing }.
 */
function drawMeshTriangles(ctx, image, mesh, destRect, opts = {}) {
  assertMesh(mesh);
  const stats = { drawn: 0, skipped: 0, backFacing: 0 };
  if (!ctx || !image) return stats;
  const r = rectOf(destRect);
  const size = imageSize(image, mesh);
  const src = opts.source || mesh.source || { sx: 0, sy: 0, sw: size.w, sh: size.h };
  let sw = src.sw > 0 ? src.sw : size.w, sh = src.sh > 0 ? src.sh : size.h;
  let sx0 = src.sx, sy0 = src.sy;
  const inset = Math.max(0, finite(opts.uvInsetPx, 0));
  if (inset > 0 && sw > 2 * inset && sh > 2 * inset) { sx0 += inset; sy0 += inset; sw -= 2 * inset; sh -= 2 * inset; }
  const uvClamp = inset > 0 || opts.clampUV === true;
  if (!(sw > 0 && sh > 0) || !(r.w !== 0 && r.h !== 0)) return stats;
  if (opts.footPlant === true) lockFootPlant(mesh);
  if (opts.preventFoldOver === true) preventFoldOver(mesh);
  const bleed = Math.max(0, finite(opts.bleedPx, DEFAULT_BLEED_PX));
  const hideBack = opts.backface === "hide";
  const V = mesh.vertices;
  for (const tri of mesh.triangles) {
    const p0 = V[tri[0]], p1 = V[tri[1]], p2 = V[tri[2]];
    if (!p0 || !p1 || !p2) { stats.skipped++; continue; }
    const s0x = sx0 + p0.u * sw, s0y = sy0 + p0.v * sh;
    const s1x = sx0 + p1.u * sw, s1y = sy0 + p1.v * sh;
    const s2x = sx0 + p2.u * sw, s2y = sy0 + p2.v * sh;
    const d0x = r.x + p0.x * r.w, d0y = r.y + p0.y * r.h;
    const d1x = r.x + p1.x * r.w, d1y = r.y + p1.y * r.h;
    const d2x = r.x + p2.x * r.w, d2y = r.y + p2.y * r.h;
    if (![s0x, s0y, s1x, s1y, s2x, s2y, d0x, d0y, d1x, d1y, d2x, d2y].every(Number.isFinite)) { stats.skipped++; continue; }
    const sa = signedArea(s0x, s0y, s1x, s1y, s2x, s2y);
    const da = signedArea(d0x, d0y, d1x, d1y, d2x, d2y);
    if (Math.abs(sa) < EPS_AREA || Math.abs(da) < 1e-6) { stats.skipped++; continue; }
    const flipped = sa * da < 0;
    if (flipped) stats.backFacing++;
    if (flipped && hideBack) { stats.skipped++; continue; }
    // Solve the affine map source -> dest: [a c e; b d f].
    const ux1 = s1x - s0x, uy1 = s1y - s0y, ux2 = s2x - s0x, uy2 = s2y - s0y;
    const det = ux1 * uy2 - ux2 * uy1;
    if (!Number.isFinite(det) || Math.abs(det) < EPS_AREA) { stats.skipped++; continue; }
    const vx1 = d1x - d0x, vy1 = d1y - d0y, vx2 = d2x - d0x, vy2 = d2y - d0y;
    const a = (vx1 * uy2 - vx2 * uy1) / det;
    const c = (ux1 * vx2 - ux2 * vx1) / det;
    const b = (vy1 * uy2 - vy2 * uy1) / det;
    const d = (ux1 * vy2 - ux2 * vy1) / det;
    const e = d0x - a * s0x - c * s0y;
    const f = d0y - b * s0x - d * s0y;
    if (![a, b, c, d, e, f].every(Number.isFinite)) { stats.skipped++; continue; }
    // Clip polygon: destination triangle expanded outward by bleed px from its centroid.
    let cx0 = d0x, cy0 = d0y, cx1 = d1x, cy1 = d1y, cx2 = d2x, cy2 = d2y;
    if (bleed > 0) {
      const gx = (d0x + d1x + d2x) / 3, gy = (d0y + d1y + d2y) / 3;
      // Use edge-normal offset via scaling by a factor from the inradius, so thin triangles don't explode.
      const per = Math.hypot(d1x - d0x, d1y - d0y) + Math.hypot(d2x - d1x, d2y - d1y) + Math.hypot(d0x - d2x, d0y - d2y);
      const inr = per > 0 ? (2 * Math.abs(da)) / per : 0;
      const k = inr > 1e-6 ? Math.min(3, 1 + bleed / inr) : 1;
      cx0 = gx + (d0x - gx) * k; cy0 = gy + (d0y - gy) * k;
      cx1 = gx + (d1x - gx) * k; cy1 = gy + (d1y - gy) * k;
      cx2 = gx + (d2x - gx) * k; cy2 = gy + (d2y - gy) * k;
    }
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx0, cy0);
    ctx.lineTo(cx1, cy1);
    ctx.lineTo(cx2, cy2);
    ctx.closePath();
    ctx.clip();
    if (uvClamp) {
      // Second clip: the safe source rect mapped into destination space, so bleed samples that would
      // land outside it (or inside a neighbouring atlas frame) are cut away.
      const mapx = (x, y) => a * x + c * y + e, mapy = (x, y) => b * x + d * y + f;
      // Pull the clip half a source pixel inward so bilinear filtering taps never reach a neighbour frame.
      const h = 1.5;
      const rx1 = sx0 + sw - h, ry1 = sy0 + sh - h;
      const qx0 = sx0 + h, qy0 = sy0 + h;
      ctx.beginPath();
      ctx.moveTo(mapx(qx0, qy0), mapy(qx0, qy0));
      ctx.lineTo(mapx(rx1, qy0), mapy(rx1, qy0));
      ctx.lineTo(mapx(rx1, ry1), mapy(rx1, ry1));
      ctx.lineTo(mapx(qx0, ry1), mapy(qx0, ry1));
      ctx.closePath();
      ctx.clip();
    }
    ctx.transform(a, b, c, d, e, f);
    ctx.drawImage(image, 0, 0);
    ctx.restore();
    stats.drawn++;
  }
  return stats;
}

// ---------------------------------------------------------------------------
// Opacity / hit-flash / tint path. The 0.6 px triangle bleed makes neighbouring triangles overlap in a
// thin band; drawing those bands straight onto ctx at alpha < 1 would blend them twice and leave dark or
// bright interior seam lines. So when alpha < 1, flash > 0 or tint is active, the mesh is first drawn at
// full opacity onto one reusable offscreen scratch canvas, flash/tint are applied there with source-atop
// (which only touches painted pixels, so the transparent background stays alpha 0), and the finished
// scratch is composited onto ctx once at the requested alpha.
// ---------------------------------------------------------------------------
let scratch = null;
let scratchCtx = null;

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
  if (typeof document !== "undefined" && document.createElement) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
  }
  return null;
}

function scratchFor(w, h, like) {
  if (!scratch || scratch.width < w || scratch.height < h) {
    const nw = Math.max(w, scratch ? scratch.width : 0), nh = Math.max(h, scratch ? scratch.height : 0);
    scratch = makeCanvas(nw, nh);
    scratchCtx = scratch ? scratch.getContext("2d") : null;
  } else if (scratchCtx && typeof scratchCtx.resetTransform === "function") {
    scratchCtx.resetTransform();
  }
  if (scratchCtx && like) {
    if ("imageSmoothingEnabled" in like) scratchCtx.imageSmoothingEnabled = like.imageSmoothingEnabled;
    if ("imageSmoothingQuality" in like && "imageSmoothingQuality" in scratchCtx) scratchCtx.imageSmoothingQuality = like.imageSmoothingQuality;
  }
  return scratchCtx;
}

/** Size of the cached offscreen scratch canvas, or null before the first composited draw (for tests). */
export function getScratchCanvasInfo() {
  return scratch ? { width: scratch.width, height: scratch.height } : null;
}

/**
 * Draw a deformed sprite with one affine-mapped textured triangle per mesh triangle.
 * destRect: { x, y, w, h } where the rest sprite would be drawn.
 * opts.bleedPx, opts.backface, opts.source, opts.uvInsetPx, opts.clampUV, opts.footPlant, opts.preventFoldOver: as before.
 * opts.alpha (0..1, default 1): opacity for i-frame blink / fade.
 * opts.flash (0..1, default 0) + opts.flashColor (default "#ffffff"): hit-flash strength (source-atop).
 * opts.tint (CSS color or null, default null) + opts.tintAlpha (0..1, default 0.35): colour tint (source-atop).
 * With alpha < 1, flash > 0 or an active tint, the mesh is rendered at full opacity on a cached offscreen
 * scratch canvas first (no seam double-blending), then composited onto ctx at alpha.
 * Returns { drawn, skipped, backFacing, composited } (composited = true when the scratch path was used).
 */
export function drawDeformedSprite(ctx, image, mesh, destRect, opts = {}) {
  assertMesh(mesh);
  const alpha = clamp(finite(opts.alpha, 1), 0, 1);
  const flash = clamp(finite(opts.flash, 0), 0, 1);
  const tint = typeof opts.tint === "string" && opts.tint.length > 0 ? opts.tint : null;
  const tintAlpha = clamp(finite(opts.tintAlpha, 0.35), 0, 1);
  const tintOn = tint !== null && tintAlpha > 0;
  const needsScratch = alpha < 1 || flash > 0 || tintOn;
  if (!needsScratch || !ctx || !image) {
    const st = drawMeshTriangles(ctx, image, mesh, destRect, opts);
    st.composited = false;
    return st;
  }
  if (alpha === 0 && flash === 0 && !tintOn) {
    // fully transparent: nothing to draw
    return { drawn: 0, skipped: 0, backFacing: 0, composited: true };
  }
  const target = ctx.canvas;
  const cw = Math.max(1, Math.floor(finite(target && target.width, 0))), ch = Math.max(1, Math.floor(finite(target && target.height, 0)));
  if (!(target && target.width > 0 && target.height > 0)) {
    ctx.save(); ctx.globalAlpha *= alpha;
    const st = drawMeshTriangles(ctx, image, mesh, destRect, opts);
    ctx.restore(); st.composited = false; return st;
  }
  const sctx = scratchFor(cw, ch, ctx);
  if (!sctx) {
    // No canvas factory available: fall back to the direct path at the requested alpha.
    ctx.save(); ctx.globalAlpha *= alpha;
    const st = drawMeshTriangles(ctx, image, mesh, destRect, opts);
    ctx.restore(); st.composited = false; return st;
  }
  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.globalAlpha = 1;
  sctx.globalCompositeOperation = "source-over";
  sctx.clearRect(0, 0, scratch.width, scratch.height);
  if (typeof ctx.getTransform === "function" && typeof sctx.setTransform === "function") sctx.setTransform(ctx.getTransform());
  const st = drawMeshTriangles(sctx, image, mesh, destRect, opts);
  sctx.restore();
  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.globalCompositeOperation = "source-atop";
  if (flash > 0) {
    sctx.globalAlpha = flash;
    sctx.fillStyle = typeof opts.flashColor === "string" && opts.flashColor ? opts.flashColor : "#ffffff";
    sctx.fillRect(0, 0, cw, ch);
  }
  if (tintOn) {
    sctx.globalAlpha = tintAlpha;
    sctx.fillStyle = tint;
    sctx.fillRect(0, 0, cw, ch);
  }
  sctx.restore();
  ctx.save();
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * alpha;
  if (typeof ctx.setTransform === "function") ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(scratch, 0, 0, cw, ch, 0, 0, cw, ch);
  ctx.globalAlpha = prevAlpha;
  ctx.restore();
  st.composited = true;
  return st;
}

// ---------------------------------------------------------------------------
// Gameplay presets: hit recoil and weapon-swing follow-through (v1 upgrade, PROPOSED 2026-12-21).
// Both are horizontal-only deformations (planted shear + width change), so the bottom row v = anchorY
// never moves vertically; both pin the feet with lockFootPlant and guarantee positive winding.
// ---------------------------------------------------------------------------

/** Grid-density guidance: hero 12x18 (432 triangles), boss 8x12, props/cards 4x6 for lighter Canvas 2D cost. */
export const MESH_PRESETS = Object.freeze({
  hero: Object.freeze({ cols: 12, rows: 18 }),
  boss: Object.freeze({ cols: 8, rows: 12 }),
  prop: Object.freeze({ cols: 4, rows: 6 }),
});

function smooth01(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }

function finishGameplayPose(mesh, anchorY) {
  lockFootPlant(mesh, { anchorV: anchorY });
  const guard = preventFoldOver(mesh);
  if (guard.fixed) lockFootPlant(mesh, { anchorV: anchorY });
  return mesh;
}

/**
 * Hit recoil: directional knockback lean + brief impact squash + damped snap-back.
 * dirX: knockback direction (+1 right, -1 left). intensity scales the motion. phase: seconds since the hit.
 * anchorY (default 1 = feet) stays pinned. Returns the mesh.
 */
export function applyHitRecoil(mesh, opts = {}) {
  assertMesh(mesh);
  const dirX = finite(opts.dirX, 1);
  const intensity = Math.max(0, finite(opts.intensity, 1));
  const phase = Math.max(0, finite(opts.phase, 0));
  const anchorY = finite(opts.anchorY, 1);
  const span = Math.abs(anchorY) || 1;
  // Impact builds over the first ~40 ms, then rings down with a damped cosine (snap-back overshoot).
  const attack = smooth01(phase / 0.04);
  const ring = Math.exp(-7 * phase) * Math.cos(phase * 14);
  const lean = dirX * intensity * 0.2 * attack * ring;          // + = top pushed toward dirX
  const squash = intensity * 0.18 * attack * Math.exp(-9 * phase) * Math.max(0, Math.cos(phase * 14));
  const sx = 1 + squash;                                         // impact squash: wider, same height
  for (const p of mesh.vertices) {
    const h = clamp((anchorY - p.v) / span, 0, 2);
    let x = 0.5 + (p.x - 0.5) * sx;
    x += lean * h * (0.6 + 0.4 * h);
    p.x = x;
  }
  mesh.lastHitRecoil = { dirX, intensity, phase, lean, squash, sx };
  return finishGameplayPose(mesh, anchorY);
}

/**
 * Weapon-swing follow-through: anticipation wind-up (lean back, opposite dirX), forward lunge stretch
 * (lean toward dirX, body narrows slightly as it reaches), then elastic follow-through settle.
 * phase: seconds since the swing started (anticipation 0-0.14 s, lunge 0.14-0.30 s, settle after 0.30 s).
 * Feet (v = anchorY, default 1) stay pinned. Returns the mesh.
 */
export function applySwingFollowThrough(mesh, opts = {}) {
  assertMesh(mesh);
  const dirX = finite(opts.dirX, 1);
  const intensity = Math.max(0, finite(opts.intensity, 1));
  const phase = Math.max(0, finite(opts.phase, 0));
  const anchorY = finite(opts.anchorY, 1);
  const span = Math.abs(anchorY) || 1;
  const A = 0.14, L = 0.30;
  const back = 0.12, fwd = 0.22;
  let lean, stretch;
  if (phase < A) {
    const k = smooth01(phase / A);
    lean = -back * k; stretch = -0.04 * k;                       // wind-up: lean back, slight crouch-widen
  } else if (phase < L) {
    const k = smooth01((phase - A) / (L - A));
    lean = -back + (fwd + back) * k; stretch = -0.04 + 0.12 * k;  // lunge: forward, reach narrows the body
  } else {
    const q = phase - L;
    const d = Math.exp(-5 * q) * Math.cos(q * 11);
    lean = fwd * d; stretch = 0.08 * d;                          // elastic follow-through settle
  }
  lean *= dirX * intensity;
  stretch *= intensity;
  const sx = clamp(1 - stretch * 0.5, 0.5, 1.5);
  for (const p of mesh.vertices) {
    const h = clamp((anchorY - p.v) / span, 0, 2);
    let x = 0.5 + (p.x - 0.5) * sx;
    x += lean * h * h;
    p.x = x;
  }
  mesh.lastSwing = { dirX, intensity, phase, lean, stretch, sx, stage: phase < A ? "anticipation" : phase < L ? "lunge" : "settle" };
  return finishGameplayPose(mesh, anchorY);
}

/**
 * State-preset helper for idle / land / win / hitRecoil / swingFollowThrough.
 * const driver = createPresetDriver({ cols: 10, rows: 14 });
 * driver.play("land");                 // restart a one-shot
 * driver.apply(mesh, dtSeconds);       // per frame: reset + deform + fidelity clamp
 */
export function createPresetDriver(opts = {}) {
  const cols = Math.floor(finite(opts.cols, 10));
  const rows = Math.floor(finite(opts.rows, 14));
  const maxDisplacement = finite(opts.maxDisplacement, DEFAULT_MAX_DISPLACEMENT);
  const lock = opts.lock !== false;
  let state = "idle";
  let t = 0;
  const durations = { idle: Infinity, land: 0.9, win: 1.6, hitRecoil: 0.6, swingFollowThrough: 0.9 };
  const dirX = finite(opts.dirX, 1);
  const intensity = Math.max(0, finite(opts.intensity, 1));
  const PRESET_NAMES = ["idle", "land", "win", "hitRecoil", "swingFollowThrough"];
  const api = {
    get state() { return state; },
    get time() { return t; },
    mesh: createMeshGrid(cols, rows, { source: opts.source }),
    play(name) {
      if (!PRESET_NAMES.includes(name)) throw new RangeError("unknown preset: " + name);
      state = name; t = 0; return api;
    },
    /** Apply the preset at an absolute time (seconds) without advancing the clock. Deterministic. */
    applyAt(mesh, name, time) {
      resetMesh(mesh);
      const tt = Math.max(0, finite(time, 0));
      if (name === "idle") {
        applyBendSway(mesh, { breathe: 0.03 * Math.sin(tt * 2.4), bend: 0.025 * Math.sin(tt * 1.3), angle: 0.015 * Math.sin(tt * 0.9) });
      } else if (name === "land") {
        const k = clamp(tt / durations.land, 0, 1);
        applyJellyBounce(mesh, { phase: tt * 16, amplitude: 0.32 * (1 - k * 0.15), decay: 0.9, anchorY: 1, volumePreserve: true });
      } else if (name === "win") {
        const k = clamp(tt / durations.win, 0, 1);
        const pop = Math.sin(Math.PI * Math.min(1, tt / 0.35)) * (tt < 0.35 ? 1 : Math.exp(-(tt - 0.35) * 3));
        applyJellyBounce(mesh, { phase: tt * 12 + Math.PI, amplitude: 0.22, decay: 1.6, anchorY: 1, volumePreserve: true });
        applyTurn25D(mesh, { yaw: Math.sin(tt * 5) * 0.9 * (1 - k), pitch: 0, perspective: 0.7 });
        // hop: lift the whole sprite and settle
        const hop = 0.12 * Math.max(0, Math.sin(tt * 6)) * Math.exp(-tt * 1.2) + 0.04 * pop;
        for (const p of mesh.vertices) p.y -= hop;
      } else if (name === "hitRecoil") {
        applyHitRecoil(mesh, { dirX, intensity, phase: tt, anchorY: 1 });
      } else if (name === "swingFollowThrough") {
        applySwingFollowThrough(mesh, { dirX, intensity, phase: tt, anchorY: 1 });
      } else {
        throw new RangeError("unknown preset: " + name);
      }
      if (lock) clampDisplacement(mesh, maxDisplacement);
      if (name === "hitRecoil" || name === "swingFollowThrough") finishGameplayPose(mesh, 1);
      return mesh;
    },
    /** Advance by dt seconds and apply the current state. One-shots fall back to idle when finished. */
    apply(mesh, dt = 0) {
      api.applyAt(mesh, state, t);
      t += Math.max(0, finite(dt, 0));
      if (state !== "idle" && t >= durations[state]) { state = "idle"; t = 0; }
      return mesh;
    },
  };
  return api;
}

/**
 * Convenience facade bundling a mesh with its operations.
 * const sprite = createSpriteMeshDeformer({ cols: 10, rows: 14, image });
 * sprite.reset().jelly({ phase: 1.2 }).clamp(); sprite.draw(ctx, { x, y, w, h });
 */
export function createSpriteMeshDeformer(opts = {}) {
  const mesh = createMeshGrid(opts.cols ?? 10, opts.rows ?? 14, { source: opts.source });
  const maxDisplacement = finite(opts.maxDisplacement, DEFAULT_MAX_DISPLACEMENT);
  let image = opts.image || null;
  const api = {
    mesh,
    version: SPRITE_MESH_DEFORMER_VERSION,
    get image() { return image; },
    setImage(img) { image = img; return api; },
    reset() { resetMesh(mesh); return api; },
    jelly(o) { applyJellyBounce(mesh, o); return api; },
    slosh(o) { applyLiquidSlosh(mesh, o); return api; },
    bend(o) { applyBendSway(mesh, o); return api; },
    turn(o) { applyTurn25D(mesh, o); return api; },
    cage(o) { applyCageOffsets(mesh, o); return api; },
    clamp(max = maxDisplacement) { clampDisplacement(mesh, max); return api; },
    maxDisplacement() { return computeMaxDisplacement(mesh); },
    bounds(destRect) { return computeMeshBounds(mesh, destRect); },
    draw(ctx, destRect, drawOpts) { return drawDeformedSprite(ctx, image, mesh, destRect, drawOpts); },
  };
  return api;
}

// ---------------------------------------------------------------------------
// v1.1 (PROPOSED, 2026-12-26): mesh sockets. Where a point (u, v) of the rest sprite lands after deformation,
// plus the local tangent angle, stretch and facing of the triangle that holds it. Used to pin child sprites
// (weapons, shields, boss limbs) to a deforming parent. Pure math: never touches a canvas.
// ---------------------------------------------------------------------------

export const SOCKET_RELEASE = "1.1.0-proposed";

function sockArea(a, b, c) {
  return ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
}

/**
 * sampleMeshSocket(mesh, u, v, destRect, opts?) -> { x, y, u, v, nx, ny, angle, scaleX, scaleY, backFacing, cell, triangle, degenerate }
 * u, v: rest-pose normalized sprite coords. Finite values are clamped to [0, 1]; non-finite u or v throws RangeError.
 * destRect: { x, y, w, h } as passed to drawDeformedSprite (non-finite fields fall back like the draw path: x/y 0, w/h 1).
 * Lookup: O(1) grid cell (i, j); triangle [a, b, c] when lu + lv <= 1, else [b, d, c]
 *   (a = j*stride+i, b = a+1, c = a+stride, d = c+1), exactly createMeshGrid's triangulation.
 *   (nx, ny) = barycentric interpolation of the triangle's deformed vertices: the same affine map drawMeshTriangles uses.
 * opts.flipX: mirror horizontally inside destRect: x = r.x + (1 - nx) * r.w. A negative r.w already mirrors, so the two compose
 *   (flipX with negative w lands where no flip with positive w would): never a double flip.
 * x, y: canvas px. angle: tangent angle (radians) of the deformed surface along opts.tangentAxis ("u" default, or "v"),
 *   in canvas space (y down), negated under the effective mirror. 0 at rest.
 * scaleX, scaleY: local stretch magnitudes ||dP/du|| / |r.w| and ||dP/dv|| / |r.h| (1 at rest, 0 when that rect side is 0).
 * backFacing: the triangle's destination signed area has the opposite sign to the rest winding (times sign(r.w * r.h));
 *   flips past 90 degrees of applyTurn25D yaw. degenerate: true when the triangle has ~zero area or non-finite vertices.
 * Zero / degenerate destRect or a broken mesh never returns NaN: finite fallback (angle 0, scales 0 or 1, backFacing false).
 */
export function sampleMeshSocket(mesh, u, v, destRect, opts = {}) {
  assertMesh(mesh);
  if (typeof u !== "number" || !Number.isFinite(u)) throw new RangeError("sampleMeshSocket: u must be a finite number, got " + String(u));
  if (typeof v !== "number" || !Number.isFinite(v)) throw new RangeError("sampleMeshSocket: v must be a finite number, got " + String(v));
  const o = opts && typeof opts === "object" ? opts : {};
  const cu = clamp(u, 0, 1), cv = clamp(v, 0, 1);
  const r = rectOf(destRect);
  const cols = Math.floor(mesh.cols), rows = Math.floor(mesh.rows);
  const flip = o.flipX === true;
  const out = { x: r.x, y: r.y, u: cu, v: cv, nx: cu, ny: cv, angle: 0, scaleX: 1, scaleY: 1, backFacing: false, flipX: flip, cell: [0, 0], triangle: 0, degenerate: false };
  if (!(cols >= 1) || !(rows >= 1)) { out.degenerate = true; out.scaleX = 0; out.scaleY = 0; return out; }
  let i = Math.floor(cu * cols), j = Math.floor(cv * rows);
  if (i > cols - 1) i = cols - 1; if (i < 0) i = 0;
  if (j > rows - 1) j = rows - 1; if (j < 0) j = 0;
  const lu = cu * cols - i, lv = cv * rows - j;
  const stride = cols + 1;
  const ia = j * stride + i, ib = ia + 1, ic = ia + stride, id = ic + 1;
  const upper = lu + lv <= 1;
  const V = mesh.vertices;
  const t0 = upper ? V[ia] : V[ib], t1 = upper ? V[ib] : V[id], t2 = upper ? V[ic] : V[ic];
  out.cell = [i, j];
  out.triangle = (j * cols + i) * 2 + (upper ? 0 : 1);
  const place = (nx, ny) => {
    const fx = flip ? 1 - nx : nx;
    const x = r.x + fx * r.w, y = r.y + ny * r.h;
    return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0];
  };
  if (!t0 || !t1 || !t2 || ![t0.x, t0.y, t1.x, t1.y, t2.x, t2.y].every(Number.isFinite)) {
    const [x, y] = place(cu, cv);
    out.x = x; out.y = y; out.degenerate = true; out.scaleX = 0; out.scaleY = 0;
    return out;
  }
  let nx, ny, dux, duy, dvx, dvy;
  if (upper) {
    // P = a + lu (b - a) + lv (c - a)
    nx = t0.x + lu * (t1.x - t0.x) + lv * (t2.x - t0.x);
    ny = t0.y + lu * (t1.y - t0.y) + lv * (t2.y - t0.y);
    dux = (t1.x - t0.x) * cols; duy = (t1.y - t0.y) * cols;
    dvx = (t2.x - t0.x) * rows; dvy = (t2.y - t0.y) * rows;
  } else {
    // t0 = b, t1 = d, t2 = c. P = (1 - lv) b + (lu + lv - 1) d + (1 - lu) c
    const wd = lu + lv - 1;
    nx = (1 - lv) * t0.x + wd * t1.x + (1 - lu) * t2.x;
    ny = (1 - lv) * t0.y + wd * t1.y + (1 - lu) * t2.y;
    dux = (t1.x - t2.x) * cols; duy = (t1.y - t2.y) * cols;   // dP/dlu = d - c
    dvx = (t1.x - t0.x) * rows; dvy = (t1.y - t0.y) * rows;   // dP/dlv = d - b
  }
  if (!Number.isFinite(nx)) nx = cu;
  if (!Number.isFinite(ny)) ny = cv;
  out.nx = nx; out.ny = ny;
  const [x, y] = place(nx, ny);
  out.x = x; out.y = y;

  // Facing: destination signed area vs rest winding (+), corrected for a mirrored destRect.
  // Normalized deformed space: independent of destRect sign and flipX (a mirror is not a back face).
  const da = sockArea(t0, t1, t2);
  const restArea = 1 / (2 * cols * rows);
  out.degenerate = !Number.isFinite(da) || Math.abs(da) <= restArea * 1e-9;
  out.backFacing = !out.degenerate && da < 0;

  // Tangent in canvas px.
  const useV = o.tangentAxis === "v";
  let tx = useV ? r.w * dvx : r.w * dux;
  let ty = useV ? r.h * dvy : r.h * duy;
  if (flip) tx = -tx;
  // Signed tilt away from the rest tangent direction for this rect and mirror, so rest = 0 and flipX negates the tilt.
  const restX = useV ? 0 : (flip ? -r.w : r.w);
  const restY = useV ? r.h : 0;
  let angle = 0;
  if ([tx, ty, restX, restY].every(Number.isFinite) && Math.hypot(tx, ty) > 1e-12 && Math.hypot(restX, restY) > 0) {
    angle = Math.atan2(restX * ty - restY * tx, restX * tx + restY * ty);
  }
  out.angle = Number.isFinite(angle) ? angle : 0;

  const sx = Math.hypot(r.w * dux, r.h * duy) / Math.abs(r.w);
  const sy = Math.hypot(r.w * dvx, r.h * dvy) / Math.abs(r.h);
  out.scaleX = r.w !== 0 && Number.isFinite(sx) ? sx : 0;
  out.scaleY = r.h !== 0 && Number.isFinite(sy) ? sy : 0;
  if (r.w === 0) out.scaleX = 0;
  if (r.h === 0) out.scaleY = 0;
  return out;
}

/**
 * sampleMeshSockets(mesh, socketMap, destRect, opts?) -> { [name]: sampleMeshSocket(...) }
 * socketMap: { name: { u, v, flipX?, tangentAxis? } } or { name: [u, v] }. Per-socket flipX / tangentAxis override opts.
 */
export function sampleMeshSockets(mesh, socketMap, destRect, opts = {}) {
  assertMesh(mesh);
  if (!socketMap || typeof socketMap !== "object") throw new TypeError("sampleMeshSockets: socketMap must be an object of { name: { u, v } }");
  const base = opts && typeof opts === "object" ? opts : {};
  const out = {};
  for (const name of Object.keys(socketMap)) {
    const s = socketMap[name];
    let u, v, so = {};
    if (Array.isArray(s)) { u = s[0]; v = s[1]; }
    else if (s && typeof s === "object") { u = s.u; v = s.v; so = s; }
    else throw new TypeError("sampleMeshSockets: socket " + name + " must be { u, v } or [u, v]");
    out[name] = sampleMeshSocket(mesh, u, v, destRect, {
      flipX: so.flipX !== undefined ? so.flipX : base.flipX,
      tangentAxis: so.tangentAxis !== undefined ? so.tangentAxis : base.tangentAxis,
    });
  }
  return out;
}

export default createSpriteMeshDeformer;
