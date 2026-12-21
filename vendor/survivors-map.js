/**
 * Survivors Dungeon & Cavern Map System (survivors-map v1.3, PROPOSED 2026-12-20).
 * Zero external runtime dependencies. Deterministic via E.rng or numeric seed.
 *
 * Provides:
 * - 3 archetypes: "mud-burrow" (PoE 2 organic braided burrows), "classic-dungeon" (D&D Jaquayed chambers & loops), "hybrid-ruin"
 * - Continuous Signed Distance Field (SDF) + wall normal + smooth circle wall-sliding + raycast
 * - Shared player-targeted Dijkstra flow field with caching and SDF corner repulsion
 * - Wall-aware spawn bridge (resolveSpawnPoint, wrapSpawner) for waveSpawner / swarm-density / wave-choreography
 * - Mild exploration loop: landmarks, POIs (shrine, relic_chest, evolution_chest, boss_altar), breakable barricades,
 *   fog-of-war minimap, delayed guidance pings, and default Canvas 2D renderer + getRenderData()
 * - Determinism (serialize/hydrate), Bot Sight telemetry (getStats), and headless verifier (verifySurvivorsMap)
 */

export const NAME = "survivors-map";
export const VERSION = "1.4.0";
export const STATUS = "PROPOSED";

export const CELL_WALL = 0;
export const CELL_FLOOR_CAVERN = 1;
export const CELL_FLOOR_STONE = 2;
export const CELL_BARRICADE = 3;
export const CELL_PILLAR = 4;

export const SURVIVORS_MAP_PRESETS = Object.freeze({
  "mud-burrow": Object.freeze({
    id: "mud-burrow",
    label: "Mud Burrow",
    description: "Braided organic tunnels carved around rock islands, Hatchery reward pocket, and far Vile Nest boss den.",
    carveStyle: "organic",
    organicWobble: 0.34,
    smoothPasses: 2,
    chamberCount: 9,
    pocketCount: 2,
    pillarChance: 0.0,
    islandChance: 0.75,
    barricadeCount: 2,
    chokeCount: 2,
    theme: Object.freeze({
      bg: "#12100d",
      wallFill: "#241d17",
      wallRim: "#4d3e30",
      floorPrimary: "#332a21",
      floorSecondary: "#3d3227",
      pillarFill: "#46392c",
      barricadeFill: "#8b5a2b",
      fogFill: "rgba(10, 9, 8, 0.88)",
      landmarkGlow: "#f59e0b",
      wallFacade: "#1b1510",
      wallTopHighlight: "#695542",
      sconceColor: "#fb923c",
    }),
  }),
  "classic-dungeon": Object.freeze({
    id: "classic-dungeon",
    label: "Classic Dungeon",
    description: "Jaquayed stone chambers of varied sizes, looping corridors, tactical pillars with kite clearance, and breakable shortcut barricades.",
    carveStyle: "stone",
    organicWobble: 0.0,
    smoothPasses: 0,
    chamberCount: 9,
    pocketCount: 2,
    pillarChance: 0.8,
    islandChance: 0.0,
    barricadeCount: 2,
    chokeCount: 2,
    theme: Object.freeze({
      bg: "#0e1016",
      wallFill: "#1c202c",
      wallRim: "#475569",
      floorPrimary: "#282e3d",
      floorSecondary: "#31384a",
      pillarFill: "#525e75",
      barricadeFill: "#a16207",
      fogFill: "rgba(9, 11, 16, 0.88)",
      landmarkGlow: "#60a5fa",
      wallFacade: "#141824",
      wallTopHighlight: "#64748b",
      sconceColor: "#f59e0b",
    }),
  }),
  "hybrid-ruin": Object.freeze({
    id: "hybrid-ruin",
    label: "Hybrid Ruin",
    description: "Worked stone halls breaking out into natural subterranean burrows, uniting D&D pillar rooms with organic cavern loops.",
    carveStyle: "hybrid",
    organicWobble: 0.22,
    smoothPasses: 1,
    chamberCount: 9,
    pocketCount: 2,
    pillarChance: 0.65,
    islandChance: 0.55,
    barricadeCount: 2,
    chokeCount: 2,
    theme: Object.freeze({
      bg: "#111014",
      wallFill: "#221f28",
      wallRim: "#5b4f66",
      floorPrimary: "#2e2a34",
      floorSecondary: "#3a322d",
      pillarFill: "#574e63",
      barricadeFill: "#92400e",
      fogFill: "rgba(10, 9, 13, 0.88)",
      landmarkGlow: "#c084fc",
      wallFacade: "#191620",
      wallTopHighlight: "#746582",
      sconceColor: "#e879f9",
    }),
  }),
});

export const PRESETS = SURVIVORS_MAP_PRESETS;

export const DEFAULT_OPTIONS = Object.freeze({
  preset: "mud-burrow",
  width: 4000,
  height: 3200,
  cellSize: 40,
  minTunnelWidth: 300,
  chokeWidth: 240,
  minChamberDiameter: 700,
  bossDenDiameter: 1100,
  minPocketTurnaround: 280,
  minLoops: 3,
  seed: 1337,
  idlePingSec: 20,
});


export const DIAGNOSTIC_THRESHOLDS = Object.freeze({
  stuckEnemyRatioWarn: 0.02,
  stuckEnemyRatioFail: 0.08,
  maxStuckDurationWarnSec: 2.5,
  wallSlideRatioWarn: 0.35,
  wallSlideRatioFail: 0.60,
  spawnFallbackRateWarn: 0.20,
  spawnFallbackRateFail: 0.45,
  minLocalWalkableRadiusWarn: 85,
  minFlankScoreWarn: 0.25,
  cornerTrapWarn: 2,
  cornerTrapFail: 5,
  chokepointPeakDensityWarn: 6,
});

export const FLOOR_ZONE_STONE = 0;
export const FLOOR_ZONE_PERIMETER = 1;
export const FLOOR_ZONE_CARPET = 2;
export const FLOOR_ZONE_DAIS = 3;

export const ROOM_TEMPLATES = Object.freeze(["nave", "cruciform", "octagonal", "alcove_hall", "organic"]);

export const ROOM_STYLES = Object.freeze(["auto", "architectural", "organic"]);

export const DEFAULT_LIGHT_SHAFT_COLORS = Object.freeze(["#dc2626", "#f59e0b", "#8b5cf6", "#facc15"]);

export const DEFAULT_IGNORE_STATES = Object.freeze([
  "encirclement",
  "windup",
  "recovery",
  "casting",
  "channeling",
  "telegraph",
  "stationary",
]);

export const DEFAULT_STATIONARY_ROLES = Object.freeze([
  "turret",
  "totem",
  "obelisk",
]);

export const DEFAULT_PRESET_LABELS = Object.freeze({
  "mud-burrow": Object.freeze({
    bossDen: "Vile Nest",
    pois: Object.freeze({
      poi_hatchery_chest: "Hatchery Relic Chest",
      poi_shrine_north: "Shrine of Haste",
      poi_shrine_south: "Shrine of Might",
      poi_evolution_chest: "Evolution Relic Vault",
      poi_boss_altar: "Vile Nest Altar",
    }),
  }),
  "classic-dungeon": Object.freeze({
    bossDen: "Boss Sanctum",
    pois: Object.freeze({
      poi_hatchery_chest: "Vault Reliquary",
      poi_shrine_north: "Shrine of Haste",
      poi_shrine_south: "Shrine of Might",
      poi_evolution_chest: "Evolution Reliquary",
      poi_boss_altar: "Boss Sanctum Altar",
    }),
  }),
  "hybrid-ruin": Object.freeze({
    bossDen: "Ruin Sanctum",
    pois: Object.freeze({
      poi_hatchery_chest: "Sunken Reliquary",
      poi_shrine_north: "Shrine of Haste",
      poi_shrine_south: "Shrine of Might",
      poi_evolution_chest: "Ancient Relic Vault",
      poi_boss_altar: "Ruin Sanctum Altar",
    }),
  }),
});


function _parseHexRgb(hex) {
  if (typeof hex !== "string") return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function _rgbToHex(r, g, b) {
  const c = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return "#" + c(r) + c(g) + c(b);
}

function _mixHex(hexA, hexB, t) {
  const a = _parseHexRgb(hexA);
  const b = _parseHexRgb(hexB);
  if (!a || !b) return hexA || hexB || "#8a7060";
  const k = clamp(t, 0, 1);
  return _rgbToHex(a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k);
}

function _hexToRgba(hex, alpha) {
  const rgb = _parseHexRgb(hex);
  const a = clamp(alpha, 0, 1).toFixed(3);
  if (!rgb) return "rgba(230, 185, 122, " + a + ")";
  return "rgba(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ", " + a + ")";
}

/**
 * Derive a cohesive, theme-matched palette so custom themes (e.g. Scarlet Nave,
 * Glacial Cloister, Overgrown Conservatory) never inherit a mismatched cold
 * slate-blue wall top bevel from classic-dungeon defaults.
 */
export function deriveThemePalette(presetTheme = {}, userTheme = null) {
  const base = presetTheme && typeof presetTheme === "object" ? presetTheme : {};
  const user = userTheme && typeof userTheme === "object" ? userTheme : null;
  const merged = Object.assign({}, base, user || {});
  const userPassedRim = Boolean(user && (typeof user.wallRim === "string" || typeof user.wallFill === "string"));
  const userPassedTop = Boolean(user && typeof user.wallTopHighlight === "string");

  const rimRgb = _parseHexRgb(merged.wallRim || merged.wallFill || "#5b4f66");
  const isWarm = rimRgb ? (rimRgb.r >= rimRgb.b + 8) : false;
  const isIcy = rimRgb ? (rimRgb.b >= rimRgb.r + 16 && rimRgb.b >= rimRgb.g) : false;
  const isMossy = rimRgb ? (rimRgb.g > rimRgb.r + 6 && rimRgb.g >= rimRgb.b) : false;

  if (!userPassedTop) {
    if (userPassedRim && rimRgb) {
      const liftTarget = isWarm ? "#d6b07c" : isIcy ? "#c4e2f4" : isMossy ? "#b8c99a" : "#b8a89a";
      merged.wallTopHighlight = _mixHex(merged.wallRim || merged.wallFill, liftTarget, 0.36);
    } else if (!merged.wallTopHighlight) {
      merged.wallTopHighlight = _mixHex(merged.wallRim || "#5c534a", "#c8b8a2", 0.3);
    } else if (merged.wallTopHighlight.toLowerCase() === "#64748b" && isWarm) {
      merged.wallTopHighlight = _mixHex(merged.wallRim || "#7d293e", "#d6b07c", 0.36);
    }
  }

  if (!merged.wallNorthRim) {
    merged.wallNorthRim = _mixHex(merged.wallTopHighlight, merged.wallFill || "#161016", 0.38);
  }
  if (!merged.carpetBorder) {
    merged.carpetBorder = isIcy ? "#9dc5dc" : isMossy ? "#b8a96e" : "#c9a24a";
  }
  if (!merged.carpetInnerPipe) {
    merged.carpetInnerPipe = isIcy ? "#142434" : isMossy ? "#182818" : "#2c0812";
  }
  if (!merged.voidVignette) {
    merged.voidVignette = _mixHex(merged.bg || "#0c080d", "#020204", 0.55);
  }
  if (!merged.lightShaftTint) {
    merged.lightShaftTint = isIcy ? "#9bd4f5" : isMossy ? "#b9d88b" : "#e6b97a";
  }
  return merged;
}

function _resolveSprite(desc) {
  if (!desc) return null;
  if (typeof desc === "object" && desc.img) {
    const im = desc.img;
    const ok = im && (im.complete === undefined || im.complete) && ((im.naturalWidth || im.width || 0) > 0);
    if (!ok) return null;
    const sw = Number.isFinite(desc.sw) ? desc.sw : (im.naturalWidth || im.width || 0);
    const sh = Number.isFinite(desc.sh) ? desc.sh : (im.naturalHeight || im.height || 0);
    if (sw <= 0 || sh <= 0) return null;
    return { img: im, sx: Number.isFinite(desc.sx) ? desc.sx : 0, sy: Number.isFinite(desc.sy) ? desc.sy : 0, sw, sh, atlas: true };
  }
  const ok = (desc.complete === undefined || desc.complete) && ((desc.naturalWidth || desc.width || 0) > 0);
  if (!ok) return null;
  return { img: desc, sx: 0, sy: 0, sw: desc.naturalWidth || desc.width, sh: desc.naturalHeight || desc.height, atlas: false };
}

function hasRadialGradSafe(ctx) {
  return !!ctx && typeof ctx.createRadialGradient === "function";
}

function _drawSpriteBox(ctx, sp, dx, dy, dw, dh) {
  if (!sp || typeof ctx.drawImage !== "function") return false;
  if (sp.atlas) {
    ctx.drawImage(sp.img, sp.sx, sp.sy, sp.sw, sp.sh, dx, dy, dw, dh);
  } else {
    ctx.drawImage(sp.img, dx, dy, dw, dh);
  }
  return true;
}

// Internal deterministic PRNG (Mulberry32)
function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function dist2D(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

function fnv1a32Bytes(arr) {
  let h = 0x811c9dc5;
  for (let i = 0; i < arr.length; i++) {
    h ^= arr[i] & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// ---- Exact 2D Euclidean Distance Transform (Felzenszwalb & Huttenlocher) ----
const EDT_INF = 1e12;

function edt1D(f, d, v, z, n) {
  let k = 0;
  v[0] = 0;
  z[0] = -EDT_INF;
  z[1] = EDT_INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = EDT_INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

function computeEDT(cols, rows, isZeroFn) {
  const size = cols * rows;
  const maxDim = Math.max(cols, rows);
  const grid = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    grid[i] = isZeroFn(i) ? 0 : EDT_INF;
  }
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  // Transform along columns
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) f[y] = grid[y * cols + x];
    edt1D(f, d, v, z, rows);
    for (let y = 0; y < rows; y++) grid[y * cols + x] = d[y];
  }
  // Transform along rows
  for (let y = 0; y < rows; y++) {
    const rowOff = y * cols;
    for (let x = 0; x < cols; x++) f[x] = grid[rowOff + x];
    edt1D(f, d, v, z, cols);
    for (let x = 0; x < cols; x++) grid[rowOff + x] = d[x];
  }
  const out = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    out[i] = Math.sqrt(grid[i]);
  }
  return out;
}

// ---- Min-Heap for Dijkstra Flow Field ----
class MinHeap {
  constructor(capacity) {
    this.keys = new Int32Array(capacity);
    this.vals = new Int32Array(capacity);
    this.len = 0;
  }
  push(key, val) {
    let i = this.len++;
    this.keys[i] = key;
    this.vals[i] = val;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      const tk = this.keys[p]; this.keys[p] = this.keys[i]; this.keys[i] = tk;
      const tv = this.vals[p]; this.vals[p] = this.vals[i]; this.vals[i] = tv;
      i = p;
    }
  }
  pop() {
    const topVal = this.vals[0];
    const last = --this.len;
    if (last > 0) {
      this.keys[0] = this.keys[last];
      this.vals[0] = this.vals[last];
      let i = 0;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let smallest = i;
        if (l < last && this.keys[l] < this.keys[smallest]) smallest = l;
        if (r < last && this.keys[r] < this.keys[smallest]) smallest = r;
        if (smallest === i) break;
        const tk = this.keys[i]; this.keys[i] = this.keys[smallest]; this.keys[smallest] = tk;
        const tv = this.vals[i]; this.vals[i] = this.vals[smallest]; this.vals[smallest] = tv;
        i = smallest;
      }
    }
    return topVal;
  }
}

// ---- Grid Carving Helpers ----
function carveCircle(grid, cellTypes, cols, rows, cellSize, cx, cy, radius, floorType, marginCells) {
  const minX = Math.max(marginCells, Math.floor((cx - radius) / cellSize));
  const maxX = Math.min(cols - 1 - marginCells, Math.ceil((cx + radius) / cellSize));
  const minY = Math.max(marginCells, Math.floor((cy - radius) / cellSize));
  const maxY = Math.min(rows - 1 - marginCells, Math.ceil((cy + radius) / cellSize));
  const r2 = radius * radius;
  for (let gy = minY; gy <= maxY; gy++) {
    const wy = (gy + 0.5) * cellSize;
    const dy = wy - cy;
    const dy2 = dy * dy;
    const rowOff = gy * cols;
    for (let gx = minX; gx <= maxX; gx++) {
      const wx = (gx + 0.5) * cellSize;
      const dx = wx - cx;
      if (dx * dx + dy2 <= r2) {
        grid[rowOff + gx] = 1;
        cellTypes[rowOff + gx] = floorType;
      }
    }
  }
}

function carveOrganicChamber(grid, cellTypes, cols, rows, cellSize, cx, cy, radius, rng, floorType, marginCells) {
  // Multi-lobe metaball-style organic carving so chambers feel natural, never boxy
  carveCircle(grid, cellTypes, cols, rows, cellSize, cx, cy, radius * 0.96, floorType, marginCells);
  const lobes = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < lobes; i++) {
    const ang = (Math.PI * 2 * i) / lobes + (rng() - 0.5) * 0.6;
    const off = radius * (0.24 + rng() * 0.22);
    const lr = radius * (0.52 + rng() * 0.24);
    carveCircle(grid, cellTypes, cols, rows, cellSize, cx + Math.cos(ang) * off, cy + Math.sin(ang) * off, lr, floorType, marginCells);
  }
}

function carveStoneChamber(grid, cellTypes, cols, rows, cellSize, cx, cy, rx, ry, chamfer, floorType, marginCells) {
  const minX = Math.max(marginCells, Math.floor((cx - rx) / cellSize));
  const maxX = Math.min(cols - 1 - marginCells, Math.ceil((cx + rx) / cellSize));
  const minY = Math.max(marginCells, Math.floor((cy - ry) / cellSize));
  const maxY = Math.min(rows - 1 - marginCells, Math.ceil((cy + ry) / cellSize));
  const cut = chamfer ? Math.min(rx, ry) * 0.34 : 0;
  for (let gy = minY; gy <= maxY; gy++) {
    const wy = (gy + 0.5) * cellSize;
    const ady = Math.abs(wy - cy);
    if (ady > ry) continue;
    const rowOff = gy * cols;
    for (let gx = minX; gx <= maxX; gx++) {
      const wx = (gx + 0.5) * cellSize;
      const adx = Math.abs(wx - cx);
      if (adx > rx) continue;
      if (cut > 0 && (adx + ady) > (rx + ry - cut)) continue;
      grid[rowOff + gx] = 1;
      cellTypes[rowOff + gx] = floorType;
    }
  }
}

function carveWindingCorridor(grid, cellTypes, cols, rows, cellSize, ax, ay, bx, by, halfWidth, wobble, rng, floorType, marginCells) {
  const d = dist2D(ax, ay, bx, by);
  if (d < 1) return [];
  const nx = -(by - ay) / d;
  const ny = (bx - ax) / d;
  const amp1 = wobble > 0 ? d * wobble * (0.45 + rng() * 0.55) * (rng() < 0.5 ? 1 : -1) : 0;
  const amp2 = wobble > 0 ? d * wobble * 0.28 * (rng() < 0.5 ? 1 : -1) : 0;
  const steps = Math.max(12, Math.ceil(d / (cellSize * 0.45)));
  const spine = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const env = Math.sin(Math.PI * t);
    const wave = env * (amp1 * Math.sin(Math.PI * t) + amp2 * Math.sin(Math.PI * 2 * t));
    const px = ax + (bx - ax) * t + nx * wave;
    const py = ay + (by - ay) * t + ny * wave;
    // Slight breathing width variation for organic tunnels, never narrower than halfWidth
    const r = wobble > 0 ? halfWidth * (1.0 + 0.14 * Math.sin(t * Math.PI * 3)) : halfWidth;
    carveCircle(grid, cellTypes, cols, rows, cellSize, px, py, r, floorType, marginCells);
    spine.push({ x: px, y: py, halfWidth: r });
  }
  return spine;
}

function carveStoneCorridor(grid, cellTypes, cols, rows, cellSize, ax, ay, bx, by, halfWidth, rng, floorType, marginCells) {
  // L-shaped or Z-shaped orthogonal stone passage with rounded/chamfered turn
  const horizFirst = rng() < 0.5;
  const midX = horizFirst ? bx : ax;
  const midY = horizFirst ? ay : by;
  const spine = [];
  const segs = [
    [ax, ay, midX, midY],
    [midX, midY, bx, by],
  ];
  for (const [x0, y0, x1, y1] of segs) {
    const d = dist2D(x0, y0, x1, y1);
    const steps = Math.max(6, Math.ceil(d / (cellSize * 0.45)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      carveCircle(grid, cellTypes, cols, rows, cellSize, px, py, halfWidth, floorType, marginCells);
      spine.push({ x: px, y: py, halfWidth });
    }
  }
  // Generous corner bevel at the turn
  carveCircle(grid, cellTypes, cols, rows, cellSize, midX, midY, halfWidth * 1.15, floorType, marginCells);
  return spine;
}

function smoothGridOrganic(grid, cellTypes, cols, rows, marginCells, passes) {
  for (let p = 0; p < passes; p++) {
    const next = new Uint8Array(grid);
    for (let gy = marginCells; gy < rows - marginCells; gy++) {
      const rowOff = gy * cols;
      for (let gx = marginCells; gx < cols - marginCells; gx++) {
        const idx = rowOff + gx;
        let floorN = 0;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            if (grid[(gy + oy) * cols + (gx + ox)] === 1) floorN++;
          }
        }
        // Fill isolated 1-cell jagged wall protrusions into floor (widens/smooths without ever pinching corridors)
        if (grid[idx] === 0 && cellTypes[idx] !== CELL_BARRICADE && cellTypes[idx] !== CELL_PILLAR && floorN >= 6) {
          next[idx] = 1;
          cellTypes[idx] = CELL_FLOOR_CAVERN;
        }
      }
    }
    grid.set(next);
  }
}

function floodFillComponent(grid, cols, rows, startGx, startGy) {
  const size = cols * rows;
  const visited = new Uint8Array(size);
  const startIdx = startGy * cols + startGx;
  if (grid[startIdx] !== 1) return { visited, count: 0 };
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  visited[startIdx] = 1;
  queue[tail++] = startIdx;
  while (head < tail) {
    const cur = queue[head++];
    const gx = cur % cols;
    const gy = (cur - gx) / cols;
    if (gx > 0) {
      const ni = cur - 1;
      if (grid[ni] === 1 && !visited[ni]) { visited[ni] = 1; queue[tail++] = ni; }
    }
    if (gx + 1 < cols) {
      const ni = cur + 1;
      if (grid[ni] === 1 && !visited[ni]) { visited[ni] = 1; queue[tail++] = ni; }
    }
    if (gy > 0) {
      const ni = cur - cols;
      if (grid[ni] === 1 && !visited[ni]) { visited[ni] = 1; queue[tail++] = ni; }
    }
    if (gy + 1 < rows) {
      const ni = cur + cols;
      if (grid[ni] === 1 && !visited[ni]) { visited[ni] = 1; queue[tail++] = ni; }
    }
  }
  return { visited, count: tail };
}

function findNearestWalkableCell(grid, cols, rows, gx0, gy0) {
  const cx = clamp(gx0, 0, cols - 1);
  const cy = clamp(gy0, 0, rows - 1);
  if (grid[cy * cols + cx] === 1) return { gx: cx, gy: cy };
  const maxR = Math.max(cols, rows);
  for (let r = 1; r < maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const gy = cy + dy;
      if (gy < 0 || gy >= rows) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const gx = cx + dx;
        if (gx < 0 || gx >= cols) continue;
        if (grid[gy * cols + gx] === 1) return { gx, gy };
      }
    }
  }
  return null;
}

// ---- v1.3 Architectural Room Templates ----
function carveArchitecturalChamber(grid, cellTypes, cols, rows, cellSize, ch, template, rx, ry, floorType, marginCells) {
  const lo = marginCells;
  const hiX = cols - 1 - marginCells;
  const hiY = rows - 1 - marginCells;
  const minGx = Math.max(lo, Math.floor((ch.x - rx) / cellSize));
  const maxGx = Math.min(hiX, Math.ceil((ch.x + rx) / cellSize));
  const minGy = Math.max(lo, Math.floor((ch.y - ry) / cellSize));
  const maxGy = Math.min(hiY, Math.ceil((ch.y + ry) / cellSize));
  const setFloor = (gx, gy) => {
    if (gx < lo || gy < lo || gx > hiX || gy > hiY) return;
    const idx = gy * cols + gx;
    grid[idx] = 1;
    cellTypes[idx] = floorType;
  };
  const inRect = (wx, wy, x0, y0, x1, y1) => wx >= x0 && wx <= x1 && wy >= y0 && wy <= y1;
  const cx = ch.x;
  const cy = ch.y;
  for (let gy = minGy; gy <= maxGy; gy++) {
    const wy = (gy + 0.5) * cellSize;
    const ady = Math.abs(wy - cy);
    for (let gx = minGx; gx <= maxGx; gx++) {
      const wx = (gx + 0.5) * cellSize;
      const adx = Math.abs(wx - cx);
      let inside = false;
      if (template === "octagonal") {
        const cut = Math.min(rx, ry) * 0.42;
        inside = adx <= rx && ady <= ry && adx + ady <= rx + ry - cut;
      } else if (template === "cruciform") {
        const hall = inRect(wx, wy, cx - rx, cy - ry * 0.62, cx + rx, cy + ry * 0.62);
        const transept = inRect(wx, wy, cx - rx * 0.46, cy - ry, cx + rx * 0.46, cy + ry);
        inside = hall || transept;
      } else if (template === "alcove_hall") {
        const hall = inRect(wx, wy, cx - rx, cy - ry * 0.66, cx + rx, cy + ry * 0.66);
        const nicheW = rx * 0.2;
        const nicheN = inRect(wx, wy, cx - rx * 0.62 - nicheW, cy - ry, cx - rx * 0.62 + nicheW, cy) ||
          inRect(wx, wy, cx + rx * 0.62 - nicheW, cy - ry, cx + rx * 0.62 + nicheW, cy);
        const nicheS = inRect(wx, wy, cx - rx * 0.62 - nicheW, cy, cx - rx * 0.62 + nicheW, cy + ry) ||
          inRect(wx, wy, cx + rx * 0.62 - nicheW, cy, cx + rx * 0.62 + nicheW, cy + ry);
        inside = hall || nicheN || nicheS;
      } else {
        const bevel = cellSize * 1.05;
        inside = adx <= rx && ady <= ry && !(adx > rx - bevel && ady > ry - bevel);
      }
      if (inside) setFloor(gx, gy);
    }
  }
}

function pickRoomTemplate(ch, seed) {
  if (ch.role === "boss" || ch.role === "start") return "octagonal";
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < ch.id.length; i++) h = (Math.imul(h ^ ch.id.charCodeAt(i), 16777619) >>> 0);
  const pool = ch.role === "pocket" ? ["nave", "octagonal"] : ["nave", "cruciform", "alcove_hall", "nave", "cruciform"];
  return pool[h % pool.length];
}

function computeChamberBounds(grid, cols, rows, cellSize, ch) {
  const cgx = clamp(Math.floor(ch.x / cellSize), 0, cols - 1);
  const cgy = clamp(Math.floor(ch.y / cellSize), 0, rows - 1);
  const reach = Math.ceil((ch.radius * 1.35) / cellSize) + 1;
  let minGx = cgx, maxGx = cgx, minGy = cgy, maxGy = cgy;
  for (let gy = Math.max(0, cgy - reach); gy <= Math.min(rows - 1, cgy + reach); gy++) {
    for (let gx = Math.max(0, cgx - reach); gx <= Math.min(cols - 1, cgx + reach); gx++) {
      if (grid[gy * cols + gx] !== 1) continue;
      if (dist2D((gx + 0.5) * cellSize, (gy + 0.5) * cellSize, ch.x, ch.y) > ch.radius * 1.3) continue;
      if (gx < minGx) minGx = gx;
      if (gx > maxGx) maxGx = gx;
      if (gy < minGy) minGy = gy;
      if (gy > maxGy) maxGy = gy;
    }
  }
  return {
    minGx, maxGx, minGy, maxGy,
    x: minGx * cellSize,
    y: minGy * cellSize,
    w: (maxGx - minGx + 1) * cellSize,
    h: (maxGy - minGy + 1) * cellSize,
  };
}

// ---- Core Generation Pipeline ----
function buildSingleAttempt(opts, presetDef, attemptSeed) {
  const rng = makeRng(attemptSeed);
  const width = opts.width;
  const height = opts.height;
  const cellSize = opts.cellSize;
  const cols = Math.max(24, Math.floor(width / cellSize));
  const rows = Math.max(20, Math.floor(height / cellSize));
  const actualWidth = cols * cellSize;
  const actualHeight = rows * cellSize;
  const marginCells = 2;
  const marginPx = marginCells * cellSize + 20;

  const grid = new Uint8Array(cols * rows);
  const cellTypes = new Uint8Array(cols * rows);

  const minChamberR = Math.max(220, opts.minChamberDiameter * 0.5);
  const bossDenR = Math.max(minChamberR + 120, opts.bossDenDiameter * 0.5);
  const tunnelHalf = Math.max(110, opts.minTunnelWidth * 0.5);
  const chokeHalf = Math.max(95, clamp(opts.chokeWidth, 200, opts.minTunnelWidth) * 0.5);
  const pocketR = Math.max(opts.minPocketTurnaround * 0.72, 220);

  // 1. Loop-First Chamber Graph
  // Layout: Start (left) -> 3 columns x 2-3 lanes -> Boss Den (far right)
  const chambers = [];
  const addChamber = (id, role, x, y, r, style) => {
    const cx = clamp(x, marginPx + r, actualWidth - marginPx - r);
    const cy = clamp(y, marginPx + r, actualHeight - marginPx - r);
    const ch = { id, role, x: cx, y: cy, radius: r, style };
    chambers.push(ch);
    return ch;
  };

  const styleFor = (role, colIdx) => {
    if (presetDef.carveStyle === "organic") return "organic";
    if (presetDef.carveStyle === "stone") return "stone";
    // hybrid-ruin: worked stone on start & western half, organic caverns eastward & boss den
    if (role === "start" || colIdx <= 1) return "stone";
    return "organic";
  };

  // Start chamber (left side)
  const startY = actualHeight * (0.38 + rng() * 0.24);
  const startCh = addChamber("start", "start", actualWidth * 0.11, startY, minChamberR * 1.0, styleFor("start", 0));

  // Interior chambers arranged in 3 staggered columns (distinct tunnels opening into chambers)
  const laneSpecs = [
    { id: "c_nw", col: 1, fx: 0.30, fy: 0.18 },
    { id: "c_sw", col: 1, fx: 0.30, fy: 0.82 },
    { id: "c_mid_n", col: 2, fx: 0.53, fy: 0.17 },
    { id: "c_mid_c", col: 2, fx: 0.51, fy: 0.50 },
    { id: "c_mid_s", col: 2, fx: 0.53, fy: 0.83 },
    { id: "c_ne", col: 3, fx: 0.74, fy: 0.19 },
    { id: "c_se", col: 3, fx: 0.74, fy: 0.81 },
  ];

  const interior = {};
  for (const sp of laneSpecs) {
    const jx = (rng() - 0.5) * actualWidth * 0.04;
    const jy = (rng() - 0.5) * actualHeight * 0.04;
    const r = minChamberR * (0.96 + rng() * 0.14);
    interior[sp.id] = addChamber(sp.id, "chamber", actualWidth * sp.fx + jx, actualHeight * sp.fy + jy, r, styleFor("chamber", sp.col));
  }

  // Boss Den (far right, inside major loop)
  const bossY = actualHeight * (0.38 + rng() * 0.24);
  const bossCh = addChamber("boss_den", "boss", actualWidth * 0.86, bossY, bossDenR, styleFor("boss", 4));

  // Reward side-pockets (Hatchery near start, Relic Vault off mid/far lane)
  const hatcheryY = startCh.y > actualHeight * 0.5 ? startCh.y - minChamberR * 1.45 : startCh.y + minChamberR * 1.45;
  const hatcheryCh = addChamber("pocket_hatchery", "pocket", startCh.x + actualWidth * 0.03, hatcheryY, pocketR, styleFor("pocket", 0));

  const vaultY = bossCh.y > actualHeight * 0.5 ? actualHeight * 0.14 : actualHeight * 0.86;
  const vaultCh = addChamber("pocket_vault", "pocket", actualWidth * 0.62, vaultY, pocketR * 1.05, styleFor("pocket", 2));

  // Edges: Loop-first! Even before barricades, cyclomatic complexity E - V + 1 >= 5
  const byId = Object.fromEntries(chambers.map((c) => [c.id, c]));
  const edges = [
    // Primary braided lanes (open)
    { from: "start", to: "c_nw", kind: "normal" },
    { from: "start", to: "c_sw", kind: "normal" },
    { from: "c_nw", to: "c_mid_n", kind: "normal" },
    { from: "c_nw", to: "c_mid_c", kind: "choke" },
    { from: "c_sw", to: "c_mid_c", kind: "normal" },
    { from: "c_sw", to: "c_mid_s", kind: "normal" },
    { from: "c_mid_n", to: "c_ne", kind: "normal" },
    { from: "c_mid_c", to: "c_ne", kind: "normal" },
    { from: "c_mid_c", to: "c_se", kind: "choke" },
    { from: "c_mid_s", to: "c_se", kind: "normal" },
    { from: "c_ne", to: "boss_den", kind: "normal" },
    { from: "c_se", to: "boss_den", kind: "normal" },
    // Cross-lane loops
    { from: "c_mid_n", to: "c_mid_c", kind: "normal" },
    { from: "c_mid_c", to: "c_mid_s", kind: "normal" },
    // Reward pockets
    { from: "start", to: "pocket_hatchery", kind: "pocket" },
    { from: "c_mid_n", to: "pocket_vault", kind: "pocket" },
    // Breakable shortcut barricades (bonus loops when broken!)
    { from: "c_nw", to: "c_sw", kind: "barricade" },
    { from: "c_ne", to: "c_se", kind: "barricade" },
  ];

  // Adjust vault attachment if vault is on the south side
  if (vaultCh.y > actualHeight * 0.5) {
    const ve = edges.find((e) => e.to === "pocket_vault");
    if (ve) ve.from = "c_mid_s";
  }

  // 2. Carve Chambers
  for (const ch of chambers) {
    const floorType = ch.style === "stone" ? CELL_FLOOR_STONE : CELL_FLOOR_CAVERN;
    if (ch.style === "stone") {
      const aspect = 0.88 + rng() * 0.24;
      const rx = Math.max(ch.radius * 0.96, ch.radius * aspect);
      const ry = Math.max(ch.radius * 0.96, ch.radius / aspect);
      const chamfer = ch.role === "boss" || rng() < 0.55;
      if (opts.roomStyle !== "organic") {
        const template = pickRoomTemplate(ch, attemptSeed);
        let trx = rx;
        let tryy = ry;
        if (template === "nave" || template === "alcove_hall") {
          trx = Math.max(rx, ry) * 1.12;
          tryy = Math.min(rx, ry) * 0.92;
        } else if (template === "cruciform") {
          trx = Math.max(rx, ry) * 1.08;
          tryy = Math.max(rx, ry) * 1.02;
        }
        carveArchitecturalChamber(grid, cellTypes, cols, rows, cellSize, ch, template, trx, tryy, floorType, marginCells);
        ch.template = template;
      } else {
        carveStoneChamber(grid, cellTypes, cols, rows, cellSize, ch.x, ch.y, rx, ry, chamfer, floorType, marginCells);
        ch.template = chamfer ? "octagonal" : "nave";
      }
    } else {
      carveOrganicChamber(grid, cellTypes, cols, rows, cellSize, ch.x, ch.y, ch.radius, rng, floorType, marginCells);
      ch.template = "organic";
    }
  }

  // 3. Carve Corridors & Barricade Shortcuts
  const spines = [];
  const barricades = [];
  let barricadeSeq = 0;

  for (const e of edges) {
    const a = byId[e.from];
    const b = byId[e.to];
    const hw = e.kind === "choke" ? chokeHalf : (e.kind === "pocket" ? Math.max(tunnelHalf * 0.95, 145) : tunnelHalf);
    const useStone = a.style === "stone" && b.style === "stone";
    const floorType = useStone ? CELL_FLOOR_STONE : CELL_FLOOR_CAVERN;
    let spine;
    if (useStone) {
      spine = carveStoneCorridor(grid, cellTypes, cols, rows, cellSize, a.x, a.y, b.x, b.y, hw, rng, floorType, marginCells);
    } else {
      const wob = e.kind === "barricade" ? presetDef.organicWobble * 0.35 : presetDef.organicWobble;
      spine = carveWindingCorridor(grid, cellTypes, cols, rows, cellSize, a.x, a.y, b.x, b.y, hw, wob, rng, floorType, marginCells);
    }
    spines.push({ edge: e, spine, halfWidth: hw });

    if (e.kind === "barricade" && spine.length > 4) {
      const midPt = spine[Math.floor(spine.length / 2)];
      const prevPt = spine[Math.max(0, Math.floor(spine.length / 2) - 2)];
      const nextPt = spine[Math.min(spine.length - 1, Math.floor(spine.length / 2) + 2)];
      const dirX = nextPt.x - prevPt.x;
      const dirY = nextPt.y - prevPt.y;
      const dLen = Math.hypot(dirX, dirY) || 1;
      const tx = dirX / dLen;
      const ty = dirY / dLen;
      const perpX = -ty;
      const perpY = tx;

      // Mark a 2-cell-thick wall barrier across the corridor midpoint
      const barCells = [];
      const span = hw + cellSize * 1.5;
      const thick = cellSize * 2.1;
      const minGx = Math.max(marginCells, Math.floor((midPt.x - span - thick) / cellSize));
      const maxGx = Math.min(cols - 1 - marginCells, Math.ceil((midPt.x + span + thick) / cellSize));
      const minGy = Math.max(marginCells, Math.floor((midPt.y - span - thick) / cellSize));
      const maxGy = Math.min(rows - 1 - marginCells, Math.ceil((midPt.y + span + thick) / cellSize));
      for (let gy = minGy; gy <= maxGy; gy++) {
        const wy = (gy + 0.5) * cellSize;
        for (let gx = minGx; gx <= maxGx; gx++) {
          const wx = (gx + 0.5) * cellSize;
          const relX = wx - midPt.x;
          const relY = wy - midPt.y;
          const along = Math.abs(relX * tx + relY * ty);
          const across = Math.abs(relX * perpX + relY * perpY);
          const idx = gy * cols + gx;
          const insideAnyChamber = chambers.some((ch) => dist2D(wx, wy, ch.x, ch.y) < ch.radius * 0.78);
          if (!insideAnyChamber && along <= thick * 0.6 && across <= span && grid[idx] === 1) {
            grid[idx] = 0;
            cellTypes[idx] = CELL_BARRICADE;
            barCells.push(idx);
          }
        }
      }
      barricades.push({
        id: "barricade_" + (++barricadeSeq),
        from: e.from,
        to: e.to,
        x: Math.round(midPt.x),
        y: Math.round(midPt.y),
        width: Math.round(hw * 2),
        height: Math.round(thick),
        hp: 100,
        maxHp: 100,
        broken: false,
        floorType,
        cells: barCells,
        label: "Rubble Barricade",
      });
    }
  }

  // 4. Add Interior Tactical Pillars (stone) or Rock Islands (organic) with guaranteed kite clearance
  const pillars = [];
  for (const ch of chambers) {
    if (ch.role === "start" || ch.role === "pocket") continue;
    const isBoss = ch.role === "boss";
    if (ch.style === "stone" && rng() < opts.pillarChance && ch.radius >= 340) {
      // Symmetrical 2 or 4 pillars with wide clearance (>= 240 px around every pillar)
      const off = isBoss ? ch.radius * 0.44 : ch.radius * 0.42;
      const pr = cellSize * 0.95; // ~38 px radius -> 80x80 pillar
      const coords = isBoss
        ? [[-off, -off], [off, -off], [-off, off], [off, off]]
        : [[-off * 0.85, -off * 0.85], [off * 0.85, off * 0.85]];
      for (const [ox, oy] of coords) {
        const px = ch.x + ox;
        const py = ch.y + oy;
        const minGx = Math.max(marginCells, Math.floor((px - pr) / cellSize));
        const maxGx = Math.min(cols - 1 - marginCells, Math.ceil((px + pr) / cellSize));
        const minGy = Math.max(marginCells, Math.floor((py - pr) / cellSize));
        const maxGy = Math.min(rows - 1 - marginCells, Math.ceil((py + pr) / cellSize));
        for (let gy = minGy; gy <= maxGy; gy++) {
          for (let gx = minGx; gx <= maxGx; gx++) {
            const idx = gy * cols + gx;
            if (grid[idx] === 1) {
              grid[idx] = 0;
              cellTypes[idx] = CELL_PILLAR;
            }
          }
        }
        pillars.push({ x: Math.round(px), y: Math.round(py), radius: Math.round(pr), kind: "pillar", chamberId: ch.id });
      }
    } else if (ch.style === "organic" && !isBoss && rng() < opts.islandChance && ch.radius >= 350) {
      // Small central/off-center rock island to kite around (guaranteed >= 240 px ring clearance)
      const ir = clamp(ch.radius * 0.22, 55, 85);
      const ox = (rng() - 0.5) * 40;
      const oy = (rng() - 0.5) * 40;
      const px = ch.x + ox;
      const py = ch.y + oy;
      const minGx = Math.max(marginCells, Math.floor((px - ir) / cellSize));
      const maxGx = Math.min(cols - 1 - marginCells, Math.ceil((px + ir) / cellSize));
      const minGy = Math.max(marginCells, Math.floor((py - ir) / cellSize));
      const maxGy = Math.min(rows - 1 - marginCells, Math.ceil((py + ir) / cellSize));
      const r2 = ir * ir;
      for (let gy = minGy; gy <= maxGy; gy++) {
        const wy = (gy + 0.5) * cellSize;
        for (let gx = minGx; gx <= maxGx; gx++) {
          const wx = (gx + 0.5) * cellSize;
          if ((wx - px) * (wx - px) + (wy - py) * (wy - py) <= r2) {
            const idx = gy * cols + gx;
            if (grid[idx] === 1) {
              grid[idx] = 0;
              cellTypes[idx] = CELL_WALL;
            }
          }
        }
      }
      pillars.push({ x: Math.round(px), y: Math.round(py), radius: Math.round(ir), kind: "rock_island", chamberId: ch.id });
    }
  }

  // 4b. v1.3: keep >= 150 px kite clearance between architectural-room pillars and chamber walls.
  // Pillars that end up closer (cruciform arm tips, alcove niches) are removed and their cells restored to floor.
  if (opts.roomStyle !== "organic" && pillars.some((pl) => pl.kind === "pillar")) {
    const minGap = 150;
    const kept = [];
    for (const pl of pillars) {
      if (pl.kind !== "pillar") {
        kept.push(pl);
        continue;
      }
      const cgx = Math.floor(pl.x / cellSize);
      const cgy = Math.floor(pl.y / cellSize);
      let gap = Infinity;
      for (let gy = Math.max(0, cgy - 14); gy <= Math.min(rows - 1, cgy + 14); gy++) {
        for (let gx = Math.max(0, cgx - 14); gx <= Math.min(cols - 1, cgx + 14); gx++) {
          const i = gy * cols + gx;
          if (grid[i] !== 0 || cellTypes[i] === CELL_PILLAR) continue;
          const d = Math.hypot((gx + 0.5) * cellSize - pl.x, (gy + 0.5) * cellSize - pl.y) - pl.radius - cellSize * 0.5;
          if (d < gap) gap = d;
        }
      }
      if (gap >= minGap) {
        kept.push(pl);
        continue;
      }
      const rr = pl.radius + cellSize;
      const minGx = Math.max(0, Math.floor((pl.x - rr) / cellSize));
      const maxGx = Math.min(cols - 1, Math.ceil((pl.x + rr) / cellSize));
      const minGy = Math.max(0, Math.floor((pl.y - rr) / cellSize));
      const maxGy = Math.min(rows - 1, Math.ceil((pl.y + rr) / cellSize));
      for (let gy = minGy; gy <= maxGy; gy++) {
        for (let gx = minGx; gx <= maxGx; gx++) {
          const i = gy * cols + gx;
          if (cellTypes[i] !== CELL_PILLAR) continue;
          const wx = (gx + 0.5) * cellSize;
          const wy = (gy + 0.5) * cellSize;
          // Only restore cells belonging to this pillar (nearest pillar wins)
          let nearest = pl;
          let nd = dist2D(wx, wy, pl.x, pl.y);
          for (const other of pillars) {
            if (other === pl || other.kind !== "pillar") continue;
            const od = dist2D(wx, wy, other.x, other.y);
            if (od < nd) { nd = od; nearest = other; }
          }
          if (nearest !== pl) continue;
          grid[i] = 1;
          cellTypes[i] = CELL_FLOOR_STONE;
        }
      }
    }
    pillars.length = 0;
    for (const pl of kept) pillars.push(pl);
  }

  // 5. Organic Smoothing (never narrows corridors)
  if (presetDef.smoothPasses > 0) {
    smoothGridOrganic(grid, cellTypes, cols, rows, marginCells, presetDef.smoothPasses);
  }

  // 6. Connectivity Check & Stray Component Cleanup
  const startGx = clamp(Math.floor(startCh.x / cellSize), 0, cols - 1);
  const startGy = clamp(Math.floor(startCh.y / cellSize), 0, rows - 1);
  const startCell = findNearestWalkableCell(grid, cols, rows, startGx, startGy);
  if (!startCell) return null;

  const ff = floodFillComponent(grid, cols, rows, startCell.gx, startCell.gy);
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === 1 && !ff.visited[i]) {
      grid[i] = 0;
      cellTypes[i] = CELL_WALL;
    }
  }

  // Verify every chamber center (or nearby walkable point) is reachable
  for (const ch of chambers) {
    const cgx = clamp(Math.floor(ch.x / cellSize), 0, cols - 1);
    const cgy = clamp(Math.floor(ch.y / cellSize), 0, rows - 1);
    const near = findNearestWalkableCell(grid, cols, rows, cgx, cgy);
    if (!near || !ff.visited[near.gy * cols + near.gx]) return null;
    // If center landed on an island/pillar, pick a clean open anchor inside the chamber
    if (grid[cgy * cols + cgx] !== 1) {
      ch.anchorX = (near.gx + 0.5) * cellSize;
      ch.anchorY = (near.gy + 0.5) * cellSize;
    } else {
      ch.anchorX = ch.x;
      ch.anchorY = ch.y;
    }
  }

  for (const ch of chambers) {
    ch.bounds = computeChamberBounds(grid, cols, rows, cellSize, ch);
  }

  // Cyclomatic loop count on open edges (E_open - V + 1)
  const openEdges = edges.filter((e) => e.kind !== "barricade");
  const loopCount = Math.max(0, openEdges.length - chambers.length + 1);
  if (loopCount < opts.minLoops) return null;

  // 7. Landmarks & POIs
  const landmarkKinds = presetDef.carveStyle === "organic"
    ? ["mud_spires", "fungal_glow", "root_arch", "bone_pit", "glowing_pool", "sunken_rib", "lichen_mound"]
    : presetDef.carveStyle === "stone"
      ? ["brazier_ring", "fallen_statue", "runic_mosaic", "crypt_arch", "iron_chandelier", "stone_fountain", "banner_hall"]
      : ["cracked_obelisk", "mossy_brazier", "root_column", "sunken_altar", "glowing_fissure", "ruined_arch", "crystal_vein"];

  const landmarkColors = ["#f59e0b", "#38bdf8", "#a855f7", "#34d399", "#fb7185", "#facc15", "#60a5fa"];

  const landmarks = chambers.map((ch, idx) => {
    const isStart = ch.role === "start";
    const isBoss = ch.role === "boss";
    const kind = isStart ? "start_hearth" : isBoss ? (presetDef.carveStyle === "organic" ? "vile_nest" : "boss_sanctum") : landmarkKinds[idx % landmarkKinds.length];
    return {
      id: "lm_" + ch.id,
      chamberId: ch.id,
      kind,
      x: Math.round(ch.anchorX),
      y: Math.round(ch.anchorY),
      radius: Math.round(ch.radius * 0.45),
      lightColor: isBoss ? "#ef4444" : isStart ? "#fde047" : landmarkColors[idx % landmarkColors.length],
      label: isStart ? "Entry Hearth" : isBoss ? (presetDef.carveStyle === "organic" ? "Vile Nest" : "Boss Sanctum") : kind.replace(/_/g, " "),
    };
  });

  // POIs: Hatchery relic chest, Vault evolution chest, 2 shrines in mid/outer chambers, Boss Altar in Boss Den
  const pois = [
    {
      id: "poi_hatchery_chest",
      kind: "relic_chest",
      chamberId: hatcheryCh.id,
      x: Math.round(hatcheryCh.anchorX),
      y: Math.round(hatcheryCh.anchorY),
      radius: 42,
      discovered: false,
      collected: false,
      lightColor: "#facc15",
      label: "Hatchery Relic Chest",
      meta: { rewardTier: "early" },
    },
    {
      id: "poi_shrine_north",
      kind: "shrine",
      chamberId: "c_mid_n",
      x: Math.round(byId.c_mid_n.anchorX),
      y: Math.round(byId.c_mid_n.anchorY),
      radius: 48,
      discovered: false,
      collected: false,
      lightColor: "#38bdf8",
      label: "Shrine of Haste",
      meta: { buff: "haste" },
    },
    {
      id: "poi_shrine_south",
      kind: "shrine",
      chamberId: "c_mid_s",
      x: Math.round(byId.c_mid_s.anchorX),
      y: Math.round(byId.c_mid_s.anchorY),
      radius: 48,
      discovered: false,
      collected: false,
      lightColor: "#a855f7",
      label: "Shrine of Might",
      meta: { buff: "might" },
    },
    {
      id: "poi_evolution_chest",
      kind: "evolution_chest",
      chamberId: vaultCh.id,
      x: Math.round(vaultCh.anchorX),
      y: Math.round(vaultCh.anchorY),
      radius: 46,
      discovered: false,
      collected: false,
      lightColor: "#f97316",
      label: "Evolution Relic Vault",
      meta: { triggersEvolution: true },
    },
    {
      id: "poi_boss_altar",
      kind: "boss_altar",
      chamberId: bossCh.id,
      x: Math.round(bossCh.anchorX),
      y: Math.round(bossCh.anchorY),
      radius: 64,
      discovered: false,
      collected: false,
      lightColor: "#ef4444",
      label: presetDef.carveStyle === "organic" ? "Vile Nest Altar" : "Boss Sanctum Altar",
      meta: { isBossDen: true },
    },
  ];

  return {
    seed: attemptSeed,
    width: actualWidth,
    height: actualHeight,
    cellSize,
    cols,
    rows,
    grid,
    cellTypes,
    chambers,
    edges,
    spines,
    pillars,
    landmarks,
    pois,
    barricades,
    start: { x: Math.round(startCh.anchorX), y: Math.round(startCh.anchorY), chamberId: startCh.id },
    bossDen: {
      x: Math.round(bossCh.anchorX),
      y: Math.round(bossCh.anchorY),
      radius: Math.round(bossCh.radius),
      chamberId: bossCh.id,
      label: (DEFAULT_PRESET_LABELS[presetDef.id] && DEFAULT_PRESET_LABELS[presetDef.id].bossDen) || "Boss Sanctum",
    },
    loopCount,
    walkableCells: ff.count,
  };
}

// ---- Main Factory ----
export function createSurvivorsMap(config = {}) {
  const c = config && typeof config === "object" ? config : {};
  const presetName = typeof c.preset === "string" && SURVIVORS_MAP_PRESETS[c.preset] ? c.preset : DEFAULT_OPTIONS.preset;
  const presetDef = SURVIVORS_MAP_PRESETS[presetName];

  let baseSeed;
  if (Number.isFinite(c.seed)) {
    baseSeed = (c.seed >>> 0) || 1;
  } else if (typeof c.rng === "function") {
    baseSeed = (Math.floor(c.rng() * 0xffffffff) >>> 0) || 1;
  } else {
    baseSeed = DEFAULT_OPTIONS.seed;
  }

  const opts = {
    preset: presetName,
    width: Number.isFinite(c.width) ? Math.max(1200, Math.floor(c.width)) : DEFAULT_OPTIONS.width,
    height: Number.isFinite(c.height) ? Math.max(1000, Math.floor(c.height)) : DEFAULT_OPTIONS.height,
    cellSize: Number.isFinite(c.cellSize) ? clamp(Math.floor(c.cellSize), 20, 80) : DEFAULT_OPTIONS.cellSize,
    minTunnelWidth: Number.isFinite(c.minTunnelWidth) ? Math.max(180, c.minTunnelWidth) : DEFAULT_OPTIONS.minTunnelWidth,
    chokeWidth: Number.isFinite(c.chokeWidth) ? Math.max(160, c.chokeWidth) : DEFAULT_OPTIONS.chokeWidth,
    minChamberDiameter: Number.isFinite(c.minChamberDiameter) ? Math.max(400, c.minChamberDiameter) : DEFAULT_OPTIONS.minChamberDiameter,
    bossDenDiameter: Number.isFinite(c.bossDenDiameter) ? Math.max(600, c.bossDenDiameter) : DEFAULT_OPTIONS.bossDenDiameter,
    minPocketTurnaround: Number.isFinite(c.minPocketTurnaround) ? Math.max(200, c.minPocketTurnaround) : DEFAULT_OPTIONS.minPocketTurnaround,
    minLoops: Number.isFinite(c.minLoops) ? Math.max(1, Math.floor(c.minLoops)) : DEFAULT_OPTIONS.minLoops,
    seed: baseSeed,
    idlePingSec: Number.isFinite(c.idlePingSec) ? Math.max(1, c.idlePingSec) : DEFAULT_OPTIONS.idlePingSec,
    sconceSpacingCells: Number.isFinite(c.sconceSpacingCells) ? clamp(Math.floor(c.sconceSpacingCells), 2, 12) : 5,
    // v1.2 patch: pillar / rock-island overrides (defaults keep preset behavior)
    pillars: c.pillars !== false,
    pillarChance: c.pillars === false
      ? 0
      : typeof c.pillarChance === "number" && Number.isFinite(c.pillarChance)
        ? clamp(c.pillarChance, 0, 1)
        : presetDef.pillarChance,
    rockIslands: c.rockIslands !== false,
    islandChance: c.rockIslands === false
      ? 0
      : typeof c.islandChance === "number" && Number.isFinite(c.islandChance)
        ? clamp(c.islandChance, 0, 1)
        : presetDef.islandChance,
    roomStyle: typeof c.roomStyle === "string" && ROOM_STYLES.includes(c.roomStyle) ? c.roomStyle : "auto",
  };

  let customPoiLabels = c.poiLabels && typeof c.poiLabels === "object" ? Object.assign({}, c.poiLabels) : null;
  let customBossDenLabel = typeof c.bossDenLabel === "string" && c.bossDenLabel.trim() ? c.bossDenLabel.trim() : null;

  let built = null;
  const forcedAttempt = Number.isInteger(c._attemptIndex) && c._attemptIndex >= 0 && c._attemptIndex < 24 ? c._attemptIndex : null;
  for (let attempt = forcedAttempt === null ? 0 : forcedAttempt; attempt < (forcedAttempt === null ? 24 : forcedAttempt + 1); attempt++) {
    const attemptSeed = ((baseSeed + Math.imul(attempt, 7919)) >>> 0) || 1;
    built = buildSingleAttempt(opts, presetDef, attemptSeed);
    if (built) {
      built.attemptIndex = attempt;
      break;
    }
  }
  if (!built) {
    throw new Error("survivors-map: failed to build valid map topology after 24 deterministic attempts");
  }

  const { cols, rows, cellSize, width, height, grid, cellTypes } = built;
  const totalCells = cols * rows;

  function _applyLabels() {
    const presetLabels = DEFAULT_PRESET_LABELS[presetName] || DEFAULT_PRESET_LABELS["classic-dungeon"];
    const resolvedBossLabel = customBossDenLabel || presetLabels.bossDen || "Boss Sanctum";
    built.bossDen.label = resolvedBossLabel;
    for (const lm of built.landmarks) {
      if (lm.chamberId === built.bossDen.chamberId) {
        lm.label = resolvedBossLabel;
      }
    }
    for (const p of built.pois) {
      let lbl = (presetLabels.pois && presetLabels.pois[p.id]) || p.label;
      if (p.kind === "boss_altar" && customBossDenLabel) {
        lbl = customBossDenLabel;
      }
      if (customPoiLabels) {
        if (typeof customPoiLabels[p.id] === "string" && customPoiLabels[p.id].trim()) {
          lbl = customPoiLabels[p.id].trim();
        } else if (typeof customPoiLabels[p.kind] === "string" && customPoiLabels[p.kind].trim()) {
          lbl = customPoiLabels[p.kind].trim();
        }
      }
      p.label = lbl;
    }
  }
  _applyLabels();

  let spawnFallbackCount = 0;
  let wallSpawnClips = 0;
  let guidancePingCount = 0;
  let antiSnagRescues = 0;
  let lastFlowPlayerX = built.start.x;
  let lastFlowPlayerY = built.start.y;
  const recentSpawns = [];
  const MAX_RECENT_SPAWNS = 64;
  const flowRebuildTimes = [];
  const barricadeBreaks = [];
  const enemyStepHistory = new Map();
  let attachedAnalyzer = null;

  function _recordSpawn(entry) {
    recentSpawns.push(entry);
    if (recentSpawns.length > MAX_RECENT_SPAWNS) recentSpawns.shift();
    if (attachedAnalyzer && typeof attachedAnalyzer._onSpawn === "function") {
      attachedAnalyzer._onSpawn(entry);
    }
  }

  function _shortestPathDist(ax, ay, bx, by) {
    const sgx = clamp(Math.floor(ax / cellSize), 0, cols - 1);
    const sgy = clamp(Math.floor(ay / cellSize), 0, rows - 1);
    const tgx = clamp(Math.floor(bx / cellSize), 0, cols - 1);
    const tgy = clamp(Math.floor(by / cellSize), 0, rows - 1);
    const startCell = findNearestWalkableCell(grid, cols, rows, sgx, sgy);
    const targetCell = findNearestWalkableCell(grid, cols, rows, tgx, tgy);
    if (!startCell || !targetCell) return Infinity;
    const sIdx = startCell.gy * cols + startCell.gx;
    const tIdx = targetCell.gy * cols + targetCell.gx;
    if (sIdx === tIdx) return 0;
    const distArr = new Int32Array(totalCells);
    distArr.fill(-1);
    const q = new Int32Array(totalCells);
    let head = 0;
    let tail = 0;
    distArr[sIdx] = 0;
    q[tail++] = sIdx;
    while (head < tail) {
      const cur = q[head++];
      if (cur === tIdx) return distArr[cur] * cellSize;
      const d = distArr[cur] + 1;
      const gx = cur % cols;
      const gy = (cur - gx) / cols;
      if (gx > 0 && grid[cur - 1] === 1 && distArr[cur - 1] < 0) { distArr[cur - 1] = d; q[tail++] = cur - 1; }
      if (gx + 1 < cols && grid[cur + 1] === 1 && distArr[cur + 1] < 0) { distArr[cur + 1] = d; q[tail++] = cur + 1; }
      if (gy > 0 && grid[cur - cols] === 1 && distArr[cur - cols] < 0) { distArr[cur - cols] = d; q[tail++] = cur - cols; }
      if (gy + 1 < rows && grid[cur + cols] === 1 && distArr[cur + cols] < 0) { distArr[cur + cols] = d; q[tail++] = cur + cols; }
    }
    return Infinity;
  }

  function _getFlowRebuildsPerSec() {
    if (flowRebuildTimes.length < 2) return flowRebuildTimes.length > 0 ? 0.5 : 0;
    const spanSec = Math.max(0.5, (flowRebuildTimes[flowRebuildTimes.length - 1] - flowRebuildTimes[0]) / 1000);
    return +(flowRebuildTimes.length / spanSec).toFixed(2);
  }


  // ---- Signed Distance Field ----
  let sdfGrid = new Float32Array(totalCells);
  let mapVersion = 1;

  function recomputeSDF() {
    const distToWall = computeEDT(cols, rows, (i) => grid[i] === 0);
    const distToFloor = computeEDT(cols, rows, (i) => grid[i] === 1);
    const halfCell = cellSize * 0.5;
    for (let i = 0; i < totalCells; i++) {
      if (grid[i] === 1) {
        sdfGrid[i] = distToWall[i] * cellSize - halfCell;
      } else {
        sdfGrid[i] = -(distToFloor[i] * cellSize - halfCell);
      }
    }
  }
  recomputeSDF();

  function getSDF(x, y) {
    const fx = clamp(x / cellSize - 0.5, 0, cols - 1.0001);
    const fy = clamp(y / cellSize - 0.5, 0, rows - 1.0001);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(cols - 1, x0 + 1);
    const y1 = Math.min(rows - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const v00 = sdfGrid[y0 * cols + x0];
    const v10 = sdfGrid[y0 * cols + x1];
    const v01 = sdfGrid[y1 * cols + x0];
    const v11 = sdfGrid[y1 * cols + x1];
    const vx0 = v00 + (v10 - v00) * tx;
    const vx1 = v01 + (v11 - v01) * tx;
    return vx0 + (vx1 - vx0) * ty;
  }


  // ---- Deterministic Wall-Sconce & Chamber Landmark Anchors (v1.2) ----
  const cachedSconces = [];
  (function _buildSconces() {
    const sRng = makeRng(((built.seed ^ 0x5c0c3a11) >>> 0) || 1);
    const spacingPx = opts.sconceSpacingCells * cellSize;
    const sconceColor = presetDef.theme.sconceColor || presetDef.theme.landmarkGlow;
    let wallSeq = 0;

    function _nearestChamberId(wx, wy) {
      let bestId = built.chambers[0] ? built.chambers[0].id : 0;
      let bestD = Infinity;
      for (let i = 0; i < built.chambers.length; i++) {
        const ch = built.chambers[i];
        const d = dist2D(wx, wy, ch.x, ch.y);
        if (d < bestD) {
          bestD = d;
          bestId = ch.id;
        }
      }
      return bestId;
    }

    const wallSconces = [];
    for (let gy = 1; gy < rows - 2; gy++) {
      const rowOff = gy * cols;
      for (let gx = 1; gx < cols - 1; gx++) {
        const idx = rowOff + gx;
        if (grid[idx] !== 0 || cellTypes[idx] !== CELL_WALL) continue;
        // Exposed north wall: walkable floor directly south (gy + 1)
        if (grid[idx + cols] !== 1) continue;
        const sx = (gx + 0.5) * cellSize;
        const sy = (gy + 0.72) * cellSize;

        // Clear of barricades and POIs
        let blocked = false;
        for (let i = 0; i < built.barricades.length; i++) {
          if (dist2D(sx, sy, built.barricades[i].x, built.barricades[i].y) < cellSize * 2.2) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        for (let i = 0; i < built.pois.length; i++) {
          if (dist2D(sx, sy, built.pois[i].x, built.pois[i].y) < built.pois[i].radius + cellSize * 1.4) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        // Enforce spacing from already placed north-wall sconces
        for (let i = 0; i < wallSconces.length; i++) {
          if (dist2D(sx, sy, wallSconces[i].x, wallSconces[i].y) < spacingPx) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        const anchor = {
          id: "wall_sconce_" + (++wallSeq),
          kind: "wall_sconce",
          x: Math.round(sx),
          y: Math.round(sy),
          gx,
          gy,
          wallSide: "north",
          chamberId: _nearestChamberId(sx, sy),
          lightRadius: Math.round(cellSize * 4.5),
          flickerPhase: +(sRng() * Math.PI * 2).toFixed(3),
          color: sconceColor,
        };
        wallSconces.push(anchor);
        cachedSconces.push(anchor);
      }
    }

    // Major chamber center landmark/chandelier anchors
    for (let i = 0; i < built.chambers.length; i++) {
      const ch = built.chambers[i];
      if (ch.radius < 260 && ch.role !== "start" && ch.role !== "boss") continue;
      const cgx = clamp(Math.floor(ch.x / cellSize), 0, cols - 1);
      const cgy = clamp(Math.floor(ch.y / cellSize), 0, rows - 1);
      cachedSconces.push({
        id: "chamber_anchor_" + ch.id,
        kind: "chamber_anchor",
        x: Math.round(ch.x),
        y: Math.round(ch.y),
        gx: cgx,
        gy: cgy,
        wallSide: "center",
        chamberId: ch.id,
        lightRadius: Math.round(Math.min(340, ch.radius * 0.72)),
        flickerPhase: +(sRng() * Math.PI * 2).toFixed(3),
        color: ch.role === "boss" ? "#ef4444" : presetDef.theme.landmarkGlow,
      });
    }
  })();

  function getWallSconces(filterOpts = {}) {
    const fo = filterOpts && typeof filterOpts === "object" ? filterOpts : {};
    const kindFilter = typeof fo.kind === "string" ? [fo.kind] : Array.isArray(fo.kind) ? fo.kind : null;
    const vp = fo.viewport && typeof fo.viewport === "object" ? fo.viewport : null;
    const margin = vp && Number.isFinite(vp.margin) ? vp.margin : 0;
    const out = [];
    for (let i = 0; i < cachedSconces.length; i++) {
      const s = cachedSconces[i];
      if (kindFilter && kindFilter.indexOf(s.kind) === -1) continue;
      if (vp) {
        const vx = Number.isFinite(vp.x) ? vp.x : 0;
        const vy = Number.isFinite(vp.y) ? vp.y : 0;
        const vw = Number.isFinite(vp.w) ? vp.w : width;
        const vh = Number.isFinite(vp.h) ? vp.h : height;
        if (s.x < vx - margin || s.x > vx + vw + margin || s.y < vy - margin || s.y > vy + vh + margin) continue;
      }
      out.push(Object.assign({}, s));
    }
    return out;
  }

  // ---- Deterministic Floor Storytelling Decals (v1.2) ----
  const cachedDecals = [];
  (function _buildFloorDecals() {
    const dRng = makeRng(((built.seed ^ 0xdec41a77) >>> 0) || 1);
    const minSdf = cellSize * 0.85;
    let decalSeq = 0;

    for (let ci = 0; ci < built.chambers.length; ci++) {
      const ch = built.chambers[ci];
      const rad = ch.radius * 0.78;
      const minGx = clamp(Math.floor((ch.x - rad) / cellSize), 2, cols - 3);
      const maxGx = clamp(Math.ceil((ch.x + rad) / cellSize), 2, cols - 3);
      const minGy = clamp(Math.floor((ch.y - rad) / cellSize), 2, rows - 3);
      const maxGy = clamp(Math.ceil((ch.y + rad) / cellSize), 2, rows - 3);
      let placedInChamber = 0;

      for (let gy = minGy; gy <= maxGy && placedInChamber < 6; gy += 2) {
        for (let gx = minGx; gx <= maxGx && placedInChamber < 6; gx += 2) {
          const idx = gy * cols + gx;
          if (grid[idx] !== 1) continue;
          const wx = (gx + 0.5) * cellSize;
          const wy = (gy + 0.5) * cellSize;
          if (dist2D(wx, wy, ch.x, ch.y) > rad) continue;
          if (getSDF(wx, wy) < minSdf) continue;
          if (dist2D(wx, wy, built.start.x, built.start.y) < cellSize * 2.5) continue;

          let clear = true;
          for (let i = 0; i < built.pois.length; i++) {
            if (dist2D(wx, wy, built.pois[i].x, built.pois[i].y) < built.pois[i].radius + cellSize * 1.4) {
              clear = false;
              break;
            }
          }
          if (!clear) continue;
          for (let i = 0; i < built.pillars.length; i++) {
            if (dist2D(wx, wy, built.pillars[i].x, built.pillars[i].y) < built.pillars[i].radius + cellSize * 1.2) {
              clear = false;
              break;
            }
          }
          if (!clear) continue;
          for (let i = 0; i < built.barricades.length; i++) {
            if (dist2D(wx, wy, built.barricades[i].x, built.barricades[i].y) < cellSize * 2.2) {
              clear = false;
              break;
            }
          }
          if (!clear) continue;
          for (let i = 0; i < cachedDecals.length; i++) {
            if (dist2D(wx, wy, cachedDecals[i].x, cachedDecals[i].y) < cellSize * 2.4) {
              clear = false;
              break;
            }
          }
          if (!clear) continue;

          if (dRng() > 0.28) continue;

          cachedDecals.push({
            id: "decal_" + (++decalSeq),
            x: Math.round(wx),
            y: Math.round(wy),
            gx,
            gy,
            spriteIndex: Math.floor(dRng() * 1024),
            rotation: +((dRng() - 0.5) * 0.5).toFixed(3),
            scale: +(0.85 + dRng() * 0.45).toFixed(3),
            alpha: +(0.68 + dRng() * 0.24).toFixed(3),
            chamberId: ch.id,
          });
          placedInChamber++;
        }
      }
    }
  })();

  function getFloorDecals(filterOpts = {}) {
    const fo = filterOpts && typeof filterOpts === "object" ? filterOpts : {};
    const density = Number.isFinite(fo.density) ? clamp(fo.density, 0, 1) : 1;
    const maxCount = Math.round(cachedDecals.length * density);
    const vp = fo.viewport && typeof fo.viewport === "object" ? fo.viewport : null;
    const margin = vp && Number.isFinite(vp.margin) ? vp.margin : 0;
    const out = [];
    for (let i = 0; i < maxCount; i++) {
      const d = cachedDecals[i];
      if (vp) {
        const vx = Number.isFinite(vp.x) ? vp.x : 0;
        const vy = Number.isFinite(vp.y) ? vp.y : 0;
        const vw = Number.isFinite(vp.w) ? vp.w : width;
        const vh = Number.isFinite(vp.h) ? vp.h : height;
        if (d.x < vx - margin || d.x > vx + vw + margin || d.y < vy - margin || d.y > vy + vh + margin) continue;
      }
      out.push(Object.assign({}, d));
    }
    return out;
  }

  // ---- v1.3 Floor Zones, Doorway Arches & Architectural Anchors ----
  const floorZones = new Uint8Array(totalCells);
  const floorVariants = new Uint8Array(totalCells);
  const chamberOwner = new Int16Array(totalCells).fill(-1);
  const chamberIndexById = new Map();
  built.chambers.forEach((ch, i) => chamberIndexById.set(ch.id, i));

  function _isWallish(gx, gy) {
    if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return true;
    return grid[gy * cols + gx] !== 1;
  }

  (function _assignChamberOwners() {
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (grid[idx] !== 1) continue;
        const wx = (gx + 0.5) * cellSize;
        const wy = (gy + 0.5) * cellSize;
        let best = -1;
        let bestScore = Infinity;
        for (let i = 0; i < built.chambers.length; i++) {
          const ch = built.chambers[i];
          const b = ch.bounds;
          const inside = b && gx >= b.minGx && gx <= b.maxGx && gy >= b.minGy && gy <= b.maxGy;
          const d = dist2D(wx, wy, ch.x, ch.y);
          if (!inside && d > ch.radius * 1.25) continue;
          const score = d / Math.max(1, ch.radius) - (inside ? 0.35 : 0);
          if (score < bestScore) {
            bestScore = score;
            best = i;
          }
        }
        chamberOwner[idx] = best;
      }
    }
  })();

  function _inChamberFootprint(ch, gx, gy) {
    const idx = gy * cols + gx;
    return chamberOwner[idx] === chamberIndexById.get(ch.id);
  }

  const cachedDoorwayArches = [];
  (function _buildDoorwaysAndZones() {
    // 1. Perimeter trim: walkable cells touching a wall / void / pillar / barricade (8-neighborhood)
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const h = ((gx * 73856093) ^ (gy * 19349663) ^ built.seed) >>> 0;
        floorVariants[idx] = (h >>> 3) & 3;
        if (grid[idx] !== 1) continue;
        let edge = false;
        for (let oy = -1; oy <= 1 && !edge; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            if (_isWallish(gx + ox, gy + oy)) { edge = true; break; }
          }
        }
        floorZones[idx] = edge ? FLOOR_ZONE_PERIMETER : FLOOR_ZONE_STONE;
      }
    }

    // 2. Doorway thresholds: walkable chamber-footprint cells 4-adjacent to a walkable corridor cell
    const doorwayCellsByChamber = new Map();
    for (let gy = 1; gy < rows - 1; gy++) {
      for (let gx = 1; gx < cols - 1; gx++) {
        const idx = gy * cols + gx;
        if (grid[idx] !== 1) continue;
        const owner = chamberOwner[idx];
        if (owner < 0) continue;
        const neigh = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        for (const [ox, oy] of neigh) {
          const ni = (gy + oy) * cols + (gx + ox);
          if (grid[ni] === 1 && chamberOwner[ni] < 0) {
            if (!doorwayCellsByChamber.has(owner)) doorwayCellsByChamber.set(owner, []);
            doorwayCellsByChamber.get(owner).push({ gx, gy, ox, oy });
            break;
          }
        }
      }
    }

    // Cluster doorway cells into thresholds
    let archSeq = 0;
    const chamberDoorways = new Map();
    for (const [owner, cells] of doorwayCellsByChamber) {
      const ch = built.chambers[owner];
      const used = new Set();
      const clusters = [];
      for (const cell of cells) {
        const key = cell.gx + "," + cell.gy;
        if (used.has(key)) continue;
        const stack = [cell];
        used.add(key);
        const cluster = [];
        while (stack.length) {
          const cur = stack.pop();
          cluster.push(cur);
          for (const other of cells) {
            const ok = other.gx + "," + other.gy;
            if (used.has(ok)) continue;
            if (Math.abs(other.gx - cur.gx) + Math.abs(other.gy - cur.gy) <= 1) {
              used.add(ok);
              stack.push(other);
            }
          }
        }
        clusters.push(cluster);
      }
      const list = [];
      clusters.sort((a, b) => (a[0].gy - b[0].gy) || (a[0].gx - b[0].gx));
      for (const cluster of clusters) {
        if (cluster.length < 3) continue;
        let sx = 0, sy = 0, sgx = 0, sgy = 0, outX = 0, outY = 0;
        let minGx = Infinity, maxGx = -Infinity, minGy = Infinity, maxGy = -Infinity;
        for (const c of cluster) {
          sx += (c.gx + 0.5) * cellSize;
          sy += (c.gy + 0.5) * cellSize;
          sgx += c.gx;
          sgy += c.gy;
          outX += c.ox;
          outY += c.oy;
          minGx = Math.min(minGx, c.gx); maxGx = Math.max(maxGx, c.gx);
          minGy = Math.min(minGy, c.gy); maxGy = Math.max(maxGy, c.gy);
        }
        const n = cluster.length;
        const horizontalSpan = maxGx - minGx;
        const verticalSpan = maxGy - minGy;
        // A doorway whose cells span vertically is a vertical opening (corridor runs horizontally)
        const orientation = Math.abs(outX) >= Math.abs(outY) ? "vertical" : "horizontal";
        const widthPx = (Math.max(horizontalSpan, verticalSpan) + 1) * cellSize;
        const arch = {
          id: "doorway_arch_" + (++archSeq),
          x: Math.round(sx / n),
          y: Math.round(sy / n),
          gx: Math.round(sgx / n),
          gy: Math.round(sgy / n),
          orientation,
          widthPx,
          chamberId: ch.id,
        };
        cachedDoorwayArches.push(arch);
        list.push(arch);
      }
      chamberDoorways.set(owner, list);
    }

    // 3. Carpet runners: from each doorway straight toward chamber center (axis aligned), 3 cells wide,
    //    plus the spine of rectangular / cruciform naves.
    const paintCarpet = (gx, gy, owner) => {
      if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return;
      const idx = gy * cols + gx;
      if (grid[idx] !== 1) return;
      if (chamberOwner[idx] !== owner) return;
      if (floorZones[idx] === FLOOR_ZONE_DAIS) return;
      floorZones[idx] = FLOOR_ZONE_CARPET;
    };
    // dais first so carpet stops at dais edge
    for (let i = 0; i < built.chambers.length; i++) {
      const ch = built.chambers[i];
      if (ch.role === "pocket") continue;
      const major = ch.role === "boss" || ch.role === "start" || ch.radius >= 330;
      if (!major) continue;
      const rDais = ch.role === "boss" ? cellSize * 3.4 : cellSize * 2.6;
      const ccx = ch.anchorX || ch.x;
      const ccy = ch.anchorY || ch.y;
      const reach = Math.ceil(rDais / cellSize) + 1;
      const cgx = Math.floor(ccx / cellSize);
      const cgy = Math.floor(ccy / cellSize);
      for (let gy = cgy - reach; gy <= cgy + reach; gy++) {
        for (let gx = cgx - reach; gx <= cgx + reach; gx++) {
          if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) continue;
          const idx = gy * cols + gx;
          if (grid[idx] !== 1 || chamberOwner[idx] !== i) continue;
          const dx = (gx + 0.5) * cellSize - ccx;
          const dy = (gy + 0.5) * cellSize - ccy;
          const oct = Math.abs(dx) + Math.abs(dy) <= rDais * 1.25;
          if (Math.hypot(dx, dy) <= rDais && oct) floorZones[idx] = FLOOR_ZONE_DAIS;
        }
      }
    }
    for (const [owner, list] of chamberDoorways) {
      const ch = built.chambers[owner];
      const ccx = ch.anchorX || ch.x;
      const ccy = ch.anchorY || ch.y;
      const cgx = Math.floor(ccx / cellSize);
      const cgy = Math.floor(ccy / cellSize);
      for (const d of list) {
        // Step from doorway toward center: first along the corridor axis, then perpendicular
        let gx = d.gx;
        let gy = d.gy;
        const horizFirst = d.orientation === "vertical";
        const stepAxis = (axis) => {
          let guard = 0;
          while (guard++ < 80) {
            if (axis === "x") {
              if (gx === cgx) break;
              gx += gx < cgx ? 1 : -1;
            } else {
              if (gy === cgy) break;
              gy += gy < cgy ? 1 : -1;
            }
            for (let w = -1; w <= 1; w++) {
              if (axis === "x") paintCarpet(gx, gy + w, owner);
              else paintCarpet(gx + w, gy, owner);
            }
            if (floorZones[gy * cols + gx] === FLOOR_ZONE_DAIS) break;
          }
        };
        for (let w = -1; w <= 1; w++) {
          if (horizFirst) paintCarpet(gx, gy + w, owner);
          else paintCarpet(gx + w, gy, owner);
        }
        if (horizFirst) { stepAxis("x"); stepAxis("y"); }
        else { stepAxis("y"); stepAxis("x"); }
      }
      if (ch.template === "nave" || ch.template === "cruciform" || ch.template === "alcove_hall") {
        const b = ch.bounds;
        if (b) {
          for (let gx = b.minGx; gx <= b.maxGx; gx++) {
            for (let w = -1; w <= 1; w++) paintCarpet(gx, cgy + w, owner);
          }
          if (ch.template === "cruciform") {
            for (let gy = b.minGy; gy <= b.maxGy; gy++) {
              for (let w = -1; w <= 1; w++) paintCarpet(cgx + w, gy, owner);
            }
          }
        }
      }
    }
  })();

  function getFloorZones() {
    return { zones: floorZones, variants: floorVariants, cols, rows, cellSize };
  }

  function getDoorwayArches(filterOpts = {}) {
    const fo = filterOpts && typeof filterOpts === "object" ? filterOpts : {};
    const vp = fo.viewport && typeof fo.viewport === "object" ? fo.viewport : null;
    return cachedDoorwayArches
      .filter((a) => !fo.chamberId || a.chamberId === fo.chamberId)
      .filter((a) => !vp || (a.x >= vp.x && a.x <= vp.x + vp.w && a.y >= vp.y && a.y <= vp.y + vp.h))
      .map((a) => Object.assign({}, a));
  }

  const cachedStainedGlass = [];
  (function _buildStainedGlass() {
    const colors = DEFAULT_LIGHT_SHAFT_COLORS;
    const spacing = cellSize * 6;
    let seq = 0;
    for (let i = 0; i < built.chambers.length; i++) {
      const ch = built.chambers[i];
      if (ch.style !== "stone" && ch.role !== "boss") continue;
      const b = ch.bounds;
      if (!b) continue;
      let lastX = -Infinity;
      for (let gx = b.minGx; gx <= b.maxGx; gx++) {
        // find north wall: wall cell with floor south, scanning from top of bounds upward a little
        for (let gy = Math.max(1, b.minGy - 1); gy <= Math.min(rows - 2, b.minGy + 3); gy++) {
          const idx = gy * cols + gx;
          if (grid[idx] !== 0 || cellTypes[idx] !== CELL_WALL) continue;
          if (grid[idx + cols] !== 1) continue;
          if (chamberOwner[idx + cols] !== i) break;
          const wx = (gx + 0.5) * cellSize;
          if (wx - lastX < spacing) break;
          if (built.barricades.some((bb) => dist2D(wx, gy * cellSize, bb.x, bb.y) < cellSize * 2)) break;
          lastX = wx;
          const side = (seq % 2 === 0) ? 1 : -1;
          cachedStainedGlass.push({
            id: "stained_glass_" + (++seq),
            x: Math.round(wx),
            y: Math.round((gy + 1) * cellSize),
            gx,
            gy,
            chamberId: ch.id,
            color: colors[(seq - 1) % colors.length],
            angle: +(Math.PI / 2 + side * 0.38).toFixed(3),
            length: Math.round(cellSize * 5.2),
            width: Math.round(cellSize * 1.6),
          });
          break;
        }
      }
    }
  })();


  // v1.4: Off-center flanking bay chandelier anchors strictly clear of room centers,
  // spawn dais, boss den, and all POIs so overhead fixtures never cover combat focal points.
  const cachedChandeliers = [];
  (function _buildChandelierAnchors() {
    const minCenterClearance = cellSize * 3.0;
    const minKeyClearance = cellSize * 3.2;
    const minPoiClearance = cellSize * 2.5;
    let seq = 0;
    const isClear = (wx, wy) => {
      const gx = Math.floor(wx / cellSize);
      const gy = Math.floor(wy / cellSize);
      if (gx < 2 || gy < 2 || gx >= cols - 2 || gy >= rows - 2) return false;
      const idx = gy * cols + gx;
      if (grid[idx] !== 1) return false;
      if (floorZones[idx] === FLOOR_ZONE_DAIS) return false;
      if (dist2D(wx, wy, built.start.x, built.start.y) < minKeyClearance) return false;
      if (dist2D(wx, wy, built.bossDen.x, built.bossDen.y) < minKeyClearance) return false;
      for (let i = 0; i < built.chambers.length; i++) {
        const ch = built.chambers[i];
        const cx = ch.anchorX || ch.x;
        const cy = ch.anchorY || ch.y;
        if (dist2D(wx, wy, cx, cy) < minCenterClearance) return false;
      }
      for (let i = 0; i < built.pois.length; i++) {
        const p = built.pois[i];
        if (dist2D(wx, wy, p.x, p.y) < minPoiClearance) return false;
      }
      for (let i = 0; i < cachedChandeliers.length; i++) {
        if (dist2D(wx, wy, cachedChandeliers[i].x, cachedChandeliers[i].y) < cellSize * 4.5) return false;
      }
      return true;
    };

    for (let i = 0; i < built.chambers.length; i++) {
      const ch = built.chambers[i];
      if (ch.role === "pocket") continue;
      const cx = ch.anchorX || ch.x;
      const cy = ch.anchorY || ch.y;
      const b = ch.bounds;
      const rx = b ? Math.max(cellSize * 3.5, b.w * 0.36) : Math.max(cellSize * 3.5, (ch.radius || 320) * 0.56);
      const ry = b ? Math.max(cellSize * 3.5, b.h * 0.36) : Math.max(cellSize * 3.5, (ch.radius || 320) * 0.56);
      const candidates = [
        { x: cx - rx, y: cy - ry * 0.45 },
        { x: cx + rx, y: cy - ry * 0.45 },
        { x: cx - rx * 0.85, y: cy + ry * 0.45 },
        { x: cx + rx * 0.85, y: cy + ry * 0.45 },
        { x: cx, y: cy - ry * 0.92 },
        { x: cx, y: cy + ry * 0.92 },
      ];
      let placed = 0;
      for (let k = 0; k < candidates.length && placed < 2; k++) {
        const cand = candidates[k];
        if (isClear(cand.x, cand.y)) {
          cachedChandeliers.push({
            id: "chandelier_" + (++seq),
            x: Math.round(cand.x),
            y: Math.round(cand.y),
            chamberId: ch.id,
          });
          placed++;
        }
      }
    }
  })();

  function getArchitecturalAnchors(filterOpts = {}) {
    const fo = filterOpts && typeof filterOpts === "object" ? filterOpts : {};
    const vp = fo.viewport && typeof fo.viewport === "object" ? fo.viewport : null;
    const inVp = (a) => !vp || (a.x >= vp.x && a.x <= vp.x + vp.w && a.y >= vp.y && a.y <= vp.y + vp.h);
    return {
      doorwayArches: getDoorwayArches(fo).filter(inVp),
      stainedGlassWindows: cachedStainedGlass
        .filter((w) => !fo.chamberId || w.chamberId === fo.chamberId)
        .filter(inVp)
        .map((w) => Object.assign({}, w)),
      chandelierAnchors: cachedChandeliers
        .filter((c) => !fo.chamberId || c.chamberId === fo.chamberId)
        .filter(inVp)
        .map((c) => Object.assign({}, c)),
      chamberTemplates: built.chambers.map((ch) => ({ chamberId: ch.id, template: ch.template, role: ch.role, bounds: Object.assign({}, ch.bounds) })),
    };
  }

  function getWallNormal(x, y) {
    const eps = cellSize * 0.35;
    let gx = getSDF(x + eps, y) - getSDF(x - eps, y);
    let gy = getSDF(x, y + eps) - getSDF(x, y - eps);
    let len = Math.hypot(gx, gy);
    if (len < 1e-4) {
      const eps2 = cellSize * 1.1;
      gx = getSDF(x + eps2, y) - getSDF(x - eps2, y);
      gy = getSDF(x, y + eps2) - getSDF(x, y - eps2);
      len = Math.hypot(gx, gy);
    }
    if (len < 1e-4) {
      // Fallback: vector toward nearest walkable cell
      const near = findNearestWalkableCell(grid, cols, rows, Math.floor(x / cellSize), Math.floor(y / cellSize));
      if (near) {
        const dx = (near.gx + 0.5) * cellSize - x;
        const dy = (near.gy + 0.5) * cellSize - y;
        const dl = Math.hypot(dx, dy);
        if (dl > 1e-4) return { x: dx / dl, y: dy / dl };
      }
      return { x: 1, y: 0 };
    }
    return { x: gx / len, y: gy / len };
  }

  function isWalkable(x, y, clearance = 0) {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    return getSDF(x, y) >= clearance;
  }

  function resolveCircleCollision(x, y, radius = 18) {
    let px = clamp(x, radius, width - radius);
    let py = clamp(y, radius, height - radius);
    let collided = false;
    let lastNx = 0;
    let lastNy = 0;
    let maxPen = 0;

    for (let iter = 0; iter < 4; iter++) {
      const d = getSDF(px, py);
      if (d >= radius) break;
      const pen = radius - d;
      if (pen > maxPen) maxPen = pen;
      const n = getWallNormal(px, py);
      px = clamp(px + n.x * (pen + 0.5), radius, width - radius);
      py = clamp(py + n.y * (pen + 0.5), radius, height - radius);
      lastNx = n.x;
      lastNy = n.y;
      collided = true;
    }

    return {
      x: px,
      y: py,
      collided,
      normalX: lastNx,
      normalY: lastNy,
      penetration: maxPen,
    };
  }

  function raycast(x0, y0, x1, y1, step = cellSize * 0.35) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const totalDist = Math.hypot(dx, dy);
    if (totalDist < 1e-4) {
      const insideWall = getSDF(x0, y0) < 0;
      const n = insideWall ? getWallNormal(x0, y0) : { x: 0, y: 0 };
      return { hit: insideWall, x: x0, y: y0, dist: 0, t: 0, normalX: n.x, normalY: n.y };
    }
    const steps = Math.max(1, Math.ceil(totalDist / Math.max(4, step)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      if (px < 0 || py < 0 || px >= width || py >= height || getSDF(px, py) < 0) {
        const n = getWallNormal(px, py);
        return { hit: true, x: px, y: py, dist: totalDist * t, t, normalX: n.x, normalY: n.y };
      }
    }
    return { hit: false, x: x1, y: y1, dist: totalDist, t: 1, normalX: 0, normalY: 0 };
  }

  // ---- Shared Player-Targeted Flow Field ----
  const FLOW_INF = 0x3fffffff;
  const integration = new Int32Array(totalCells);
  const flowX = new Float32Array(totalCells);
  const flowY = new Float32Array(totalCells);
  const heap = new MinHeap(totalCells * 4);
  let lastFlowGx = -1;
  let lastFlowGy = -1;
  let lastFlowVersion = -1;
  let flowFieldUpdates = 0;

  const DIRS8 = [
    [-1, 0, 10], [1, 0, 10], [0, -1, 10], [0, 1, 10],
    [-1, -1, 14], [1, -1, 14], [-1, 1, 14], [1, 1, 14],
  ];

  function updateFlowField(playerX, playerY, updateOpts = {}) {
    const rawGx = clamp(Math.floor(playerX / cellSize), 0, cols - 1);
    const rawGy = clamp(Math.floor(playerY / cellSize), 0, rows - 1);
    const targetCell = findNearestWalkableCell(grid, cols, rows, rawGx, rawGy);
    if (!targetCell) return { updated: false, cached: false };

    if (!updateOpts.force && targetCell.gx === lastFlowGx && targetCell.gy === lastFlowGy && lastFlowVersion === mapVersion) {
      return { updated: false, cached: true, targetGx: lastFlowGx, targetGy: lastFlowGy };
    }

    integration.fill(FLOW_INF);
    flowX.fill(0);
    flowY.fill(0);
    heap.len = 0;

    const targetIdx = targetCell.gy * cols + targetCell.gx;
    integration[targetIdx] = 0;
    heap.push(0, targetIdx);

    while (heap.len > 0) {
      const cur = heap.pop();
      const curDist = integration[cur];
      const gx = cur % cols;
      const gy = (cur - gx) / cols;

      for (let d = 0; d < 8; d++) {
        const ox = DIRS8[d][0];
        const oy = DIRS8[d][1];
        const cost = DIRS8[d][2];
        const nx = gx + ox;
        const ny = gy + oy;
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
        const ni = ny * cols + nx;
        if (grid[ni] !== 1) continue;
        // Prevent diagonal corner cutting across walls
        if (ox !== 0 && oy !== 0) {
          if (grid[gy * cols + nx] !== 1 || grid[ny * cols + gx] !== 1) continue;
        }
        const nd = curDist + cost;
        if (nd < integration[ni]) {
          integration[ni] = nd;
          heap.push(nd, ni);
        }
      }
    }

    // Build smooth unit flow vectors + gentle SDF wall-repulsion near corners
    const wallMargin = cellSize * 1.65;
    for (let gy = 0; gy < rows; gy++) {
      const rowOff = gy * cols;
      for (let gx = 0; gx < cols; gx++) {
        const idx = rowOff + gx;
        if (grid[idx] !== 1 || integration[idx] >= FLOW_INF) continue;
        if (idx === targetIdx) {
          flowX[idx] = 0;
          flowY[idx] = 0;
          continue;
        }
        let bestD = integration[idx];
        let vx = 0;
        let vy = 0;
        for (let d = 0; d < 8; d++) {
          const ox = DIRS8[d][0];
          const oy = DIRS8[d][1];
          const nx = gx + ox;
          const ny = gy + oy;
          if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
          const ni = ny * cols + nx;
          if (grid[ni] !== 1) continue;
          if (ox !== 0 && oy !== 0) {
            if (grid[gy * cols + nx] !== 1 || grid[ny * cols + gx] !== 1) continue;
          }
          if (integration[ni] < bestD) {
            bestD = integration[ni];
            const inv = ox !== 0 && oy !== 0 ? 0.70710678 : 1.0;
            vx = ox * inv;
            vy = oy * inv;
          }
        }
        // Blend with wall normal when close to rock so swarms glide around islands & pillars
        const localSdf = sdfGrid[idx];
        if (localSdf < wallMargin) {
          const wx = (gx + 0.5) * cellSize;
          const wy = (gy + 0.5) * cellSize;
          const wn = getWallNormal(wx, wy);
          const push = clamp((wallMargin - localSdf) / wallMargin, 0, 1) * 0.42;
          vx += wn.x * push;
          vy += wn.y * push;
        }
        const vl = Math.hypot(vx, vy);
        if (vl > 1e-4) {
          flowX[idx] = vx / vl;
          flowY[idx] = vy / vl;
        }
      }
    }

    lastFlowGx = targetCell.gx;
    lastFlowGy = targetCell.gy;
    lastFlowPlayerX = playerX;
    lastFlowPlayerY = playerY;
    lastFlowVersion = mapVersion;
    flowFieldUpdates++;
    flowRebuildTimes.push(Date.now());
    if (flowRebuildTimes.length > 64) flowRebuildTimes.shift();
    return { updated: true, cached: false, targetGx: lastFlowGx, targetGy: lastFlowGy };
  }

  function getFlowVector(x, y) {
    if (lastFlowGx < 0) {
      updateFlowField(built.start.x, built.start.y);
    }
    const gx = clamp(Math.floor(x / cellSize), 0, cols - 1);
    const gy = clamp(Math.floor(y / cellSize), 0, rows - 1);
    const idx = gy * cols + gx;

    if (grid[idx] !== 1 || integration[idx] >= FLOW_INF) {
      // Slightly clipped into a wall: push out along wall normal
      const wn = getWallNormal(x, y);
      return { x: wn.x, y: wn.y, distToTarget: Infinity, reachable: false };
    }

    // Direct pull if already inside the player's own cell
    if (gx === lastFlowGx && gy === lastFlowGy) {
      const tx = (lastFlowGx + 0.5) * cellSize;
      const ty = (lastFlowGy + 0.5) * cellSize;
      const dx = tx - x;
      const dy = ty - y;
      const l = Math.hypot(dx, dy);
      return { x: l > 1 ? dx / l : 0, y: l > 1 ? dy / l : 0, distToTarget: l, reachable: true };
    }

    // Bilinearly blend nearby walkable flow cells
    const fx = clamp(x / cellSize - 0.5, 0, cols - 1.0001);
    const fy = clamp(y / cellSize - 0.5, 0, rows - 1.0001);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(cols - 1, x0 + 1);
    const y1 = Math.min(rows - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const weights = [
      [(1 - tx) * (1 - ty), y0 * cols + x0],
      [tx * (1 - ty), y0 * cols + x1],
      [(1 - tx) * ty, y1 * cols + x0],
      [tx * ty, y1 * cols + x1],
    ];
    let vx = 0;
    let vy = 0;
    let wSum = 0;
    for (let i = 0; i < 4; i++) {
      const w = weights[i][0];
      const ci = weights[i][1];
      if (grid[ci] === 1 && integration[ci] < FLOW_INF) {
        vx += flowX[ci] * w;
        vy += flowY[ci] * w;
        wSum += w;
      }
    }
    if (wSum < 1e-4) {
      vx = flowX[idx];
      vy = flowY[idx];
    }
    const vl = Math.hypot(vx, vy);
    const distPx = (integration[idx] / 10) * cellSize;
    return {
      x: vl > 1e-4 ? vx / vl : flowX[idx],
      y: vl > 1e-4 ? vy / vl : flowY[idx],
      distToTarget: distPx,
      reachable: true,
    };
  }

  // ---- Wall-Aware Spawn Bridge ----
  let spawnRequests = 0;
  let spawnSnapped = 0;
  let spawnRejected = 0;

  function isCellReachableToPlayer(gx, gy, playerX, playerY) {
    if (Number.isFinite(playerX) && Number.isFinite(playerY)) {
      if (lastFlowGx < 0 || lastFlowVersion !== mapVersion) {
        updateFlowField(playerX, playerY);
      }
      return integration[gy * cols + gx] < FLOW_INF;
    }
    return grid[gy * cols + gx] === 1;
  }

  function isInsideViewport(x, y, vp) {
    if (!vp) return false;
    const pad = Number.isFinite(vp.pad) ? vp.pad : 24;
    return x >= vp.x - pad && x <= vp.x + vp.w + pad && y >= vp.y - pad && y <= vp.y + vp.h + pad;
  }

  function resolveSpawnPoint(desiredX, desiredY, spawnOpts = {}) {
    spawnRequests++;
    const minClearance = Number.isFinite(spawnOpts.minClearance) ? spawnOpts.minClearance : 26;
    const minPlayerDist = Number.isFinite(spawnOpts.minPlayerDist) ? spawnOpts.minPlayerDist : 0;
    const maxPlayerDist = Number.isFinite(spawnOpts.maxPlayerDist) ? spawnOpts.maxPlayerDist : Infinity;
    const searchRadius = Number.isFinite(spawnOpts.searchRadius) ? spawnOpts.searchRadius : 520;
    const playerX = Number.isFinite(spawnOpts.playerX) ? spawnOpts.playerX : NaN;
    const playerY = Number.isFinite(spawnOpts.playerY) ? spawnOpts.playerY : NaN;
    const avoidViewport = Boolean(spawnOpts.avoidViewport && spawnOpts.viewport);
    const vp = spawnOpts.viewport || null;

    const validAt = (px, py) => {
      if (px < minClearance || py < minClearance || px > width - minClearance || py > height - minClearance) return false;
      if (getSDF(px, py) < minClearance) return false;
      const gx = clamp(Math.floor(px / cellSize), 0, cols - 1);
      const gy = clamp(Math.floor(py / cellSize), 0, rows - 1);
      if (grid[gy * cols + gx] !== 1) return false;
      if (!isCellReachableToPlayer(gx, gy, playerX, playerY)) return false;
      if (avoidViewport && isInsideViewport(px, py, vp)) return false;
      if (Number.isFinite(playerX) && Number.isFinite(playerY)) {
        const pd = dist2D(px, py, playerX, playerY);
        if (pd < minPlayerDist || pd > maxPlayerDist) return false;
      }
      return true;
    };

    if (validAt(desiredX, desiredY)) {
      const pd = Number.isFinite(playerX) && Number.isFinite(playerY) ? dist2D(desiredX, desiredY, playerX, playerY) : NaN;
      const inVp = vp ? isInsideViewport(desiredX, desiredY, vp) : false;
      if (getSDF(desiredX, desiredY) < 0) wallSpawnClips++;
      _recordSpawn({ x: desiredX, y: desiredY, desiredX, desiredY, status: "accepted", distFromPlayer: pd, inViewport: inVp, distFromDesired: 0, atMs: Date.now() });
      return { ok: true, x: desiredX, y: desiredY, snapped: false, fallback: false, status: "accepted", distFromDesired: 0 };
    }

    // Concentric grid search around desired point
    const cx = clamp(Math.floor(desiredX / cellSize), 0, cols - 1);
    const cy = clamp(Math.floor(desiredY / cellSize), 0, rows - 1);
    const maxCells = Math.max(4, Math.ceil(searchRadius / cellSize));
    let best = null;
    let bestDistSq = Infinity;

    for (let r = 1; r <= maxCells; r++) {
      for (let dy = -r; dy <= r; dy++) {
        const gy = cy + dy;
        if (gy < 1 || gy >= rows - 1) continue;
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const gx = cx + dx;
          if (gx < 1 || gx >= cols - 1) continue;
          if (grid[gy * cols + gx] !== 1) continue;
          const wx = (gx + 0.5) * cellSize;
          const wy = (gy + 0.5) * cellSize;
          if (!validAt(wx, wy)) continue;
          const dsq = (wx - desiredX) * (wx - desiredX) + (wy - desiredY) * (wy - desiredY);
          if (dsq < bestDistSq) {
            bestDistSq = dsq;
            best = { x: wx, y: wy };
          }
        }
      }
      if (best) {
        spawnSnapped++;
        const pd = Number.isFinite(playerX) && Number.isFinite(playerY) ? dist2D(best.x, best.y, playerX, playerY) : NaN;
        const inVp = vp ? isInsideViewport(best.x, best.y, vp) : false;
        const dfd = Math.sqrt(bestDistSq);
        if (getSDF(best.x, best.y) < 0) wallSpawnClips++;
        _recordSpawn({ x: best.x, y: best.y, desiredX, desiredY, status: "pushed", distFromPlayer: pd, inViewport: inVp, distFromDesired: dfd, atMs: Date.now() });
        return { ok: true, x: best.x, y: best.y, snapped: true, fallback: false, status: "pushed", distFromDesired: dfd };
      }
    }

    // Fallback: search ring around player if playerX/Y provided
    if (Number.isFinite(playerX) && Number.isFinite(playerY)) {
      const ringR = Math.max(minPlayerDist + 60, 460);
      for (let i = 0; i < 36; i++) {
        const ang = (Math.PI * 2 * i) / 36;
        const rx = playerX + Math.cos(ang) * ringR;
        const ry = playerY + Math.sin(ang) * ringR;
        if (validAt(rx, ry)) {
          spawnSnapped++;
          spawnFallbackCount++;
          const pd = Number.isFinite(playerX) && Number.isFinite(playerY) ? dist2D(rx, ry, playerX, playerY) : NaN;
          const inVp = vp ? isInsideViewport(rx, ry, vp) : false;
          const dfd = dist2D(desiredX, desiredY, rx, ry);
          if (getSDF(rx, ry) < 0) wallSpawnClips++;
          _recordSpawn({ x: rx, y: ry, desiredX, desiredY, status: "fallback", distFromPlayer: pd, inViewport: inVp, distFromDesired: dfd, atMs: Date.now() });
          return { ok: true, x: rx, y: ry, snapped: true, fallback: true, status: "fallback", distFromDesired: dfd };
        }
      }
    }

    spawnRejected++;
    spawnFallbackCount++;
    _recordSpawn({ x: desiredX, y: desiredY, desiredX, desiredY, status: "rejected", distFromPlayer: NaN, inViewport: false, distFromDesired: Infinity, atMs: Date.now() });
    return { ok: false, x: desiredX, y: desiredY, snapped: false, fallback: true, status: "rejected", distFromDesired: Infinity };
  }

  function wrapSpawner(spawnerOrPlan, playerPos = null, wrapOpts = {}) {
    const baseOpts = Object.assign({}, wrapOpts);
    if (playerPos && Number.isFinite(playerPos.x) && Number.isFinite(playerPos.y)) {
      baseOpts.playerX = playerPos.x;
      baseOpts.playerY = playerPos.y;
    }

    // Case 1: Function wrapper (e.g. gameplay-presets waveSpawner)
    if (typeof spawnerOrPlan === "function") {
      return function wrappedSpawner(...args) {
        const raw = spawnerOrPlan(...args);
        if (!raw) return raw;
        if (Array.isArray(raw)) {
          return wrapSpawner(raw, playerPos, baseOpts);
        }
        if (typeof raw === "object" && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
          const res = resolveSpawnPoint(raw.x, raw.y, baseOpts);
          if (!res.ok) return null;
          return Object.assign({}, raw, { x: res.x, y: res.y, snapped: res.snapped });
        }
        return raw;
      };
    }

    // Case 2: Array of spawn orders (e.g. wave-choreography pattern or swarm-density batch)
    if (Array.isArray(spawnerOrPlan)) {
      const spawns = [];
      let snappedCount = 0;
      let dropped = 0;
      for (const item of spawnerOrPlan) {
        if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.y)) {
          dropped++;
          continue;
        }
        const res = resolveSpawnPoint(item.x, item.y, baseOpts);
        if (res.ok) {
          if (res.snapped) snappedCount++;
          spawns.push(Object.assign({}, item, { x: res.x, y: res.y, snapped: res.snapped }));
        } else {
          dropped++;
        }
      }
      const minKeepRatio = Number.isFinite(baseOpts.minKeepRatio) ? baseOpts.minKeepRatio : 0;
      const keepRatio = spawnerOrPlan.length > 0 ? spawns.length / spawnerOrPlan.length : 1;
      if (minKeepRatio > 0 && keepRatio < minKeepRatio) {
        return { ok: false, skipped: true, spawns: [], dropped: spawnerOrPlan.length, snappedCount: 0, keepRatio };
      }
      return { ok: true, skipped: false, spawns, dropped, snappedCount, keepRatio };
    }

    // Case 3: Single spawn descriptor
    if (spawnerOrPlan && typeof spawnerOrPlan === "object" && Number.isFinite(spawnerOrPlan.x) && Number.isFinite(spawnerOrPlan.y)) {
      const res = resolveSpawnPoint(spawnerOrPlan.x, spawnerOrPlan.y, baseOpts);
      if (!res.ok) return { ok: false, spawn: null };
      return { ok: true, spawn: Object.assign({}, spawnerOrPlan, { x: res.x, y: res.y, snapped: res.snapped }) };
    }

    return { ok: false, spawns: [], dropped: 0, snappedCount: 0 };
  }

  // ---- Exploration: Fog of War, POIs, Barricades, Pings ----
  const fogGrid = new Uint8Array(totalCells); // 0 = unexplored, 1 = explored
  let exploredWalkableCells = 0;
  let lastDiscoveryTime = 0;

  function revealFog(x, y, radius = 420, elapsedSec = null) {
    const minGx = Math.max(0, Math.floor((x - radius) / cellSize));
    const maxGx = Math.min(cols - 1, Math.ceil((x + radius) / cellSize));
    const minGy = Math.max(0, Math.floor((y - radius) / cellSize));
    const maxGy = Math.min(rows - 1, Math.ceil((y + radius) / cellSize));
    const r2 = radius * radius;
    let newlyExplored = 0;

    for (let gy = minGy; gy <= maxGy; gy++) {
      const wy = (gy + 0.5) * cellSize;
      const dy = wy - y;
      const dy2 = dy * dy;
      const rowOff = gy * cols;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const wx = (gx + 0.5) * cellSize;
        const dx = wx - x;
        if (dx * dx + dy2 <= r2) {
          const idx = rowOff + gx;
          if (fogGrid[idx] === 0) {
            fogGrid[idx] = 1;
            if (grid[idx] === 1) {
              exploredWalkableCells++;
              newlyExplored++;
            }
          }
        }
      }
    }

    const newlyDiscoveredPois = [];
    for (const poi of built.pois) {
      if (!poi.discovered && dist2D(x, y, poi.x, poi.y) <= radius) {
        poi.discovered = true;
        newlyDiscoveredPois.push(poi);
        if (Number.isFinite(elapsedSec)) lastDiscoveryTime = Math.max(lastDiscoveryTime, elapsedSec);
      }
    }

    return {
      newlyExplored,
      newlyDiscoveredPois,
      ratio: getExplorationRatio(),
    };
  }

  function getExplorationRatio() {
    if (built.walkableCells <= 0) return 0;
    return clamp(exploredWalkableCells / built.walkableCells, 0, 1);
  }

  function getFogState() {
    return {
      cols,
      rows,
      cellSize,
      exploredCells: exploredWalkableCells,
      totalWalkableCells: built.walkableCells,
      ratio: getExplorationRatio(),
      fogGrid,
    };
  }

  function getGuidancePings(playerPos, elapsedSec = 0, pingOpts = {}) {
    const px = playerPos && Number.isFinite(playerPos.x) ? playerPos.x : built.start.x;
    const py = playerPos && Number.isFinite(playerPos.y) ? playerPos.y : built.start.y;
    const idleThreshold = Number.isFinite(pingOpts.idleThresholdSec) ? pingOpts.idleThresholdSec : opts.idlePingSec;
    const force = Boolean(pingOpts.force);
    const maxPings = Number.isFinite(pingOpts.maxPings) ? Math.max(1, pingOpts.maxPings) : 2;
    const idleFor = Math.max(0, elapsedSec - lastDiscoveryTime);

    if (!force && idleFor < idleThreshold) return [];

    const candidates = built.pois
      .filter((p) => !p.collected)
      .map((p) => ({
        poi: p,
        dist: dist2D(px, py, p.x, p.y),
        priority: p.kind === "evolution_chest" ? 0 : p.kind === "shrine" || p.kind === "relic_chest" ? 1 : 2,
      }))
      .sort((a, b) => (a.priority - b.priority) || (a.dist - b.dist));

    const urgency = force ? 1 : clamp((idleFor - idleThreshold) / Math.max(1, idleThreshold) + 0.35, 0.35, 1);
    if (candidates.length > 0) {
      guidancePingCount++;
      if (attachedAnalyzer && typeof attachedAnalyzer._onGuidancePing === "function") {
        attachedAnalyzer._onGuidancePing(elapsedSec, candidates.slice(0, maxPings));
      }
    }
    return candidates.slice(0, maxPings).map(({ poi, dist }) => ({
      id: poi.id,
      kind: poi.kind,
      x: poi.x,
      y: poi.y,
      angle: Math.atan2(poi.y - py, poi.x - px),
      dist: Math.round(dist),
      urgency,
      label: poi.label,
      color: poi.lightColor,
    }));
  }

  function interactPOI(poiId, hooks = {}) {
    const poi = built.pois.find((p) => p.id === poiId);
    if (!poi) return { ok: false, reason: "not_found" };
    if (poi.collected) return { ok: false, reason: "already_collected", poi };

    poi.discovered = true;
    poi.collected = true;
    if (attachedAnalyzer && typeof attachedAnalyzer._onPoiCollected === "function") {
      attachedAnalyzer._onPoiCollected(poi);
    }
    if (Number.isFinite(hooks.elapsedSec)) lastDiscoveryTime = Math.max(lastDiscoveryTime, hooks.elapsedSec);

    let evolutionResult = null;
    if (poi.kind === "evolution_chest" && hooks.weaponProgression) {
      const wp = hooks.weaponProgression;
      const eligible = typeof wp.getEligibleEvolutions === "function" ? wp.getEligibleEvolutions() : [];
      if (eligible.length > 0 && typeof wp.triggerEvolution === "function") {
        evolutionResult = wp.triggerEvolution(eligible[0].id);
      }
    }

    if (typeof hooks.onCollect === "function") {
      hooks.onCollect(poi, evolutionResult);
    }
    return { ok: true, poi, evolutionResult };
  }

  function breakBarricade(barricadeId, breakOpts = {}) {
    const bar = built.barricades.find((b) => b.id === barricadeId);
    if (!bar) return { ok: false, reason: "not_found" };
    if (bar.broken) return { ok: false, reason: "already_broken", barricade: bar };

    const refX = breakOpts && Number.isFinite(breakOpts.playerX) ? breakOpts.playerX : lastFlowPlayerX;
    const refY = breakOpts && Number.isFinite(breakOpts.playerY) ? breakOpts.playerY : lastFlowPlayerY;
    const targetX = breakOpts && Number.isFinite(breakOpts.targetX) ? breakOpts.targetX : built.bossDen.x;
    const targetY = breakOpts && Number.isFinite(breakOpts.targetY) ? breakOpts.targetY : built.bossDen.y;
    const pathBefore = _shortestPathDist(refX, refY, targetX, targetY);

    bar.broken = true;
    bar.hp = 0;
    for (const idx of bar.cells) {
      if (grid[idx] !== 1) {
        grid[idx] = 1;
        cellTypes[idx] = bar.floorType || CELL_FLOOR_CAVERN;
        built.walkableCells++;
        if (fogGrid[idx] === 1) exploredWalkableCells++;
      }
    }
    mapVersion++;
    recomputeSDF();
    lastFlowVersion = -1; // invalidate flow cache immediately

    const pathAfter = _shortestPathDist(refX, refY, targetX, targetY);
    const pathSaved = Number.isFinite(pathBefore) && Number.isFinite(pathAfter) ? Math.max(0, pathBefore - pathAfter) : 0;
    const shortcutGainRatio = Number.isFinite(pathBefore) && pathBefore > 0 ? +(pathSaved / pathBefore).toFixed(4) : 0;
    bar.pathBefore = Number.isFinite(pathBefore) ? Math.round(pathBefore) : null;
    bar.pathAfter = Number.isFinite(pathAfter) ? Math.round(pathAfter) : null;
    bar.pathSaved = Math.round(pathSaved);
    bar.shortcutGainRatio = shortcutGainRatio;

    const rec = {
      id: bar.id,
      x: bar.x,
      y: bar.y,
      openedCells: bar.cells.length,
      pathBefore: bar.pathBefore,
      pathAfter: bar.pathAfter,
      pathSaved: bar.pathSaved,
      shortcutGainRatio,
    };
    barricadeBreaks.push(rec);
    if (attachedAnalyzer && typeof attachedAnalyzer._onBarricadeBroken === "function") {
      attachedAnalyzer._onBarricadeBroken(rec);
    }
    return { ok: true, barricade: bar, openedCells: bar.cells.length, mapVersion, pathBefore: bar.pathBefore, pathAfter: bar.pathAfter, pathSaved: bar.pathSaved, shortcutGainRatio };
  }

  // ---- Enemy Stuck-Ratio Tracker (for Bot Sight & Verification) ----
  const enemyPrev = new Map();
  let lastStuckRatio = 0;

  function reportEnemyPositions(enemies, dt = 1 / 60, playerPos = null) {
    if (!Array.isArray(enemies) || enemies.length === 0 || dt <= 0) {
      lastStuckRatio = 0;
      return 0;
    }
    let tracked = 0;
    let stuck = 0;
    const seen = new Set();
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
      const id = e.id !== undefined ? e.id : i;
      seen.add(id);
      const prev = enemyPrev.get(id);
      if (prev) {
        const farEnough = !playerPos || dist2D(e.x, e.y, playerPos.x, playerPos.y) > 90;
        if (farEnough) {
          tracked++;
          const speed = dist2D(e.x, e.y, prev.x, prev.y) / dt;
          if (speed < 4) stuck++;
        }
      }
      enemyPrev.set(id, { x: e.x, y: e.y });
    }
    for (const k of enemyPrev.keys()) {
      if (!seen.has(k)) enemyPrev.delete(k);
    }
    lastStuckRatio = tracked > 0 ? stuck / tracked : 0;
    return lastStuckRatio;
  }

  // ---- Rendering & Export ----
  function toLevelFormat() {
    const lines = [];
    for (let gy = 0; gy < rows; gy++) {
      let row = "";
      const rowOff = gy * cols;
      for (let gx = 0; gx < cols; gx++) {
        const ct = cellTypes[rowOff + gx];
        if (ct === CELL_BARRICADE) row += "B";
        else if (ct === CELL_PILLAR) row += "P";
        else if (grid[rowOff + gx] === 1) row += ".";
        else row += "#";
      }
      lines.push(row);
    }
    return lines.join("\n");
  }

  function getRenderData() {
    return {
      width,
      height,
      cellSize,
      cols,
      rows,
      preset: presetName,
      theme: presetDef.theme,
      grid,
      cellTypes,
      chambers: built.chambers,
      pillars: built.pillars,
      landmarks: built.landmarks,
      pois: built.pois,
      barricades: built.barricades,
      start: built.start,
      bossDen: built.bossDen,
      sconces: getWallSconces(),
      decals: getFloorDecals(),
      floorZones,
      floorVariants,
      doorwayArches: getDoorwayArches(),
      architecturalAnchors: getArchitecturalAnchors(),
      toLevelFormat,
    };
  }


  // ---- v1.4 Offscreen Static Layer Baking / Gradient Cache ----
  const _renderCacheStats = {
    cacheHits: 0,
    cacheMisses: 0,
    bakedLayers: 0,
    lastCacheKey: null,
    enabled: false,
  };
  let _staticLayerCache = null;
  let _spriteIdSeq = 0;
  const _spriteIds = new WeakMap();
  function _spriteToken(sp) {
    if (!sp || typeof sp !== "object") return "0";
    let id = _spriteIds.get(sp);
    if (!id) {
      id = ++_spriteIdSeq;
      _spriteIds.set(sp, id);
    }
    return String(id);
  }
  function _acquireOffscreenCanvas(w, h, factory) {
    const cw = Math.max(1, Math.ceil(w));
    const ch = Math.max(1, Math.ceil(h));
    if (typeof factory === "function") {
      try {
        const res = factory(cw, ch);
        if (res && typeof res.getContext === "function") {
          const c2d = res.getContext("2d");
          if (c2d) return { canvas: res, ctx: c2d };
        }
      } catch (_e) { /* fall through */ }
    }
    if (typeof OffscreenCanvas === "function") {
      try {
        const oc = new OffscreenCanvas(cw, ch);
        const c2d = oc.getContext("2d");
        if (c2d) return { canvas: oc, ctx: c2d };
      } catch (_e) { /* fall through */ }
    }
    if (typeof document !== "undefined" && typeof document.createElement === "function") {
      try {
        const el = document.createElement("canvas");
        el.width = cw;
        el.height = ch;
        const c2d = el.getContext("2d");
        if (c2d) return { canvas: el, ctx: c2d };
      } catch (_e) { /* fall through */ }
    }
    return null;
  }
  function getRenderCacheStats() {
    return Object.assign({}, _renderCacheStats);
  }
  function clearRenderCache() {
    _staticLayerCache = null;
    _renderCacheStats.bakedLayers = 0;
    _renderCacheStats.lastCacheKey = null;
  }

  function drawMap(ctx, camera = null, drawOpts = {}) {
    if (!ctx) return;
    const optsObj = drawOpts && typeof drawOpts === "object" ? drawOpts : {};
    const theme = deriveThemePalette(presetDef.theme, optsObj.theme || null);
    const rawSprites = optsObj.sprites && typeof optsObj.sprites === "object" ? optsObj.sprites : null;
    const tileScale = Number.isFinite(optsObj.tileScale) && optsObj.tileScale > 0 ? optsObj.tileScale : 1;
    const wallTrim = optsObj.wallTrim !== false;
    const showLabels = Boolean(optsObj.showLabels);

    // v1.2 2.5D visual options
    const wallFacades = optsObj.wallFacades !== false;
    const wallAutoTile = optsObj.wallAutoTile !== false && opts.roomStyle !== "organic";
    const facadeH = clamp(
      Number.isFinite(optsObj.wallFacadeHeight) ? Math.round(optsObj.wallFacadeHeight) : (wallAutoTile ? Math.min(34, cellSize) : Math.round(cellSize * 0.45)),
      4,
      cellSize
    );
    // v1.3 + v1.4 pre-rendered 2.5D architecture & combat-clarity options
    const abyss = optsObj.abyss !== false;
    const abyssParallax = Number.isFinite(optsObj.abyssParallax) ? clamp(optsObj.abyssParallax, 0, 1) : 0.35;
    const abyssTint = typeof optsObj.abyssTint === "string" && optsObj.abyssTint ? optsObj.abyssTint : null;
    const abyssRimGlow = optsObj.abyssRimGlow !== false;
    const voidVignette = optsObj.voidVignette !== false;
    const floorZonesOn = optsObj.floorZones !== false;
    const lightShafts = optsObj.lightShafts !== false;
    const lightShaftColors = Array.isArray(optsObj.lightShaftColors) && optsObj.lightShaftColors.length ? optsObj.lightShaftColors : DEFAULT_LIGHT_SHAFT_COLORS;
    const groundMist = optsObj.groundMist !== false;
    const mistAlpha = Number.isFinite(optsObj.mistAlpha) ? clamp(optsObj.mistAlpha, 0, 0.6) : 0.12;
    const explicitFacadeTint = typeof optsObj.wallFacadeTint === "string" && optsObj.wallFacadeTint ? optsObj.wallFacadeTint : null;
    const facadeBaseColor = explicitFacadeTint || theme.wallFacade || "#141824";
    const wallTopHighlight = theme.wallTopHighlight || theme.wallRim;
    const wallNorthRim = theme.wallNorthRim || theme.wallRim;
    const wallShadows = optsObj.wallShadows !== false;
    const seamAO = optsObj.seamAO !== false;
    const wallAOHeight = clamp(Number.isFinite(optsObj.wallAOHeight) ? Math.round(optsObj.wallAOHeight) : 18, 12, Math.max(24, cellSize));
    const shadowAlpha = Number.isFinite(optsObj.shadowAlpha) ? clamp(optsObj.shadowAlpha, 0, 0.9) : 0.34;
    const floorDim = Number.isFinite(optsObj.floorDim) ? clamp(optsObj.floorDim, 0, 0.6) : 0.20;
    const carpetDim = Number.isFinite(optsObj.carpetDim) ? clamp(optsObj.carpetDim, 0, 0.6) : 0.22;
    let shOffX = 8;
    let shOffY = 12;
    if (Number.isFinite(optsObj.shadowOffset)) {
      shOffX = clamp(optsObj.shadowOffset, 0, cellSize);
      shOffY = clamp(optsObj.shadowOffset, 0, cellSize);
    } else if (optsObj.shadowOffset && typeof optsObj.shadowOffset === "object") {
      if (Number.isFinite(optsObj.shadowOffset.x)) shOffX = clamp(optsObj.shadowOffset.x, 0, cellSize);
      if (Number.isFinite(optsObj.shadowOffset.y)) shOffY = clamp(optsObj.shadowOffset.y, 0, cellSize);
    }
    const drawSconces = optsObj.drawSconces !== false;
    const floorVariation = optsObj.floorVariation !== false;
    const decalDensity = Number.isFinite(optsObj.decalDensity) ? clamp(optsObj.decalDensity, 0, 1) : 1;
    const poiScale = Number.isFinite(optsObj.poiScale) && optsObj.poiScale > 0 ? clamp(optsObj.poiScale, 0.5, 3.0) : 1.25;
    const poiGlow = optsObj.poiGlow !== false;
    const elapsedSec = Number.isFinite(optsObj.elapsedSec) ? optsObj.elapsedSec : 0;

    const spFloor = rawSprites ? _resolveSprite(rawSprites.floorSprite) : null;
    const spCavern = rawSprites ? _resolveSprite(rawSprites.cavernFloorSprite) : null;
    const spStone = rawSprites ? _resolveSprite(rawSprites.stoneFloorSprite) : null;
    const spWall = rawSprites ? _resolveSprite(rawSprites.wallSprite) : null;
    const spWallCap = rawSprites ? _resolveSprite(rawSprites.wallCapSprite) : null;
    const spWallFacade = rawSprites
      ? _resolveSprite(rawSprites.wallFacadeSprite)
      : _resolveSprite(optsObj.wallFacadeSprite);
    const spAbyss = rawSprites ? _resolveSprite(rawSprites.abyssSprite) : _resolveSprite(optsObj.abyssSprite);
    const spBorderTrim = rawSprites ? _resolveSprite(rawSprites.borderTrimSprite) : null;
    const spCarpet = rawSprites ? _resolveSprite(rawSprites.carpetSprite) : null;
    const spDais = rawSprites ? _resolveSprite(rawSprites.daisSprite) : null;
    const spSconce = rawSprites ? _resolveSprite(rawSprites.sconceSprite) : null;
    const spWallNorth = rawSprites ? _resolveSprite(rawSprites.wallNorthSprite) : null;
    const spWallSide = rawSprites ? _resolveSprite(rawSprites.wallSideSprite) : null;
    const spWallCorner = rawSprites ? _resolveSprite(rawSprites.wallCornerSprite) : null;
    const rawFloorVariants = rawSprites && Array.isArray(rawSprites.floorSprites) ? rawSprites.floorSprites : null;
    const floorVariantSprites = [];
    if (rawFloorVariants) {
      for (let i = 0; i < rawFloorVariants.length; i++) {
        const sp = _resolveSprite(rawFloorVariants[i]);
        if (sp) floorVariantSprites.push(sp);
      }
    }
    const roomPlates = rawSprites && rawSprites.roomPlateSprites ? rawSprites.roomPlateSprites : null;
    const spPillar = rawSprites ? _resolveSprite(rawSprites.pillarSprite) : null;
    const spBarricade = rawSprites ? _resolveSprite(rawSprites.barricadeSprite) : null;
    const spPoiDefault = rawSprites ? _resolveSprite(rawSprites.poiSprite) : null;
    const spBossDen = rawSprites ? _resolveSprite(rawSprites.bossDenSprite) : null;
    const spPoiByKind = rawSprites && rawSprites.poiSpritesByKind && typeof rawSprites.poiSpritesByKind === "object" ? rawSprites.poiSpritesByKind : null;

    const rawDecalList = rawSprites && Array.isArray(rawSprites.floorDecalSprites)
      ? rawSprites.floorDecalSprites
      : Array.isArray(optsObj.floorDecalSprites)
        ? optsObj.floorDecalSprites
        : null;
    const resolvedDecals = [];
    if (rawDecalList) {
      for (let i = 0; i < rawDecalList.length; i++) {
        const dsp = _resolveSprite(rawDecalList[i]);
        if (dsp) resolvedDecals.push(dsp);
      }
    }

    const camX = camera && Number.isFinite(camera.x) ? camera.x : 0;
    const camY = camera && Number.isFinite(camera.y) ? camera.y : 0;
    const viewW = camera && Number.isFinite(camera.w) ? camera.w : (ctx.canvas ? ctx.canvas.width : width);
    const viewH = camera && Number.isFinite(camera.h) ? camera.h : (ctx.canvas ? ctx.canvas.height : height);

    const minGx = clamp(Math.floor(camX / cellSize) - 1, 0, cols - 1);
    const maxGx = clamp(Math.ceil((camX + viewW) / cellSize) + 1, 0, cols - 1);
    const minGy = clamp(Math.floor(camY / cellSize) - 1, 0, rows - 1);
    const maxGy = clamp(Math.ceil((camY + viewH) / cellSize) + 1, 0, rows - 1);

    function _paintStaticWorldLayers(tCtx, rMinGx, rMaxGx, rMinGy, rMaxGy, regionX, regionY, regionW, regionH, pCamX, pCamY) {
      const hasLinearGrad = typeof tCtx.createLinearGradient === "function";
      const hasRadialGrad = typeof tCtx.createRadialGradient === "function";
      const hasEllipse = typeof tCtx.ellipse === "function";
      const hasTransform = typeof tCtx.translate === "function" && typeof tCtx.rotate === "function";

      tCtx.fillStyle = theme.wallFill;
      tCtx.fillRect(regionX, regionY, regionW, regionH);

      // Layer 1: parallax abyss / lower cathedral vault behind the dungeon walls
      if (abyss) {
        const px = pCamX * abyssParallax;
        const py = pCamY * abyssParallax;
        if (spAbyss) {
          const tw = Math.max(16, spAbyss.sw || 256);
          const th = Math.max(16, spAbyss.sh || 256);
          const ox = ((px % tw) + tw) % tw;
          const oy = ((py % th) + th) % th;
          for (let y = regionY - oy; y < regionY + regionH; y += th) {
            for (let x = regionX - ox; x < regionX + regionW; x += tw) {
              _drawSpriteBox(tCtx, spAbyss, x, y, tw + 0.5, th + 0.5);
            }
          }
          if (abyssTint) {
            tCtx.save();
            tCtx.globalAlpha = 0.35;
            tCtx.fillStyle = abyssTint;
            tCtx.fillRect(regionX, regionY, regionW, regionH);
            tCtx.restore();
          }
        } else {
          if (hasLinearGrad) {
            const g = tCtx.createLinearGradient(regionX, regionY, regionX, regionY + regionH);
            g.addColorStop(0, abyssTint || "#0b0a1a");
            g.addColorStop(0.55, "#07060f");
            g.addColorStop(1, "#030308");
            tCtx.fillStyle = g;
          } else {
            tCtx.fillStyle = abyssTint || "#07060f";
          }
          tCtx.fillRect(regionX, regionY, regionW, regionH);
          const ribGap = cellSize * 6;
          const startX = regionX - (((px % ribGap) + ribGap) % ribGap) - ribGap;
          const startY = regionY - (((py % ribGap) + ribGap) % ribGap) - ribGap;
          tCtx.save();
          for (let x = startX; x < regionX + regionW + ribGap; x += ribGap) {
            tCtx.fillStyle = "rgba(70, 62, 110, 0.14)";
            tCtx.fillRect(x, regionY, cellSize * 0.55, regionH);
            tCtx.fillStyle = "rgba(120, 104, 170, 0.06)";
            tCtx.fillRect(x + cellSize * 0.55, regionY, 2, regionH);
          }
          for (let y = startY; y < regionY + regionH + ribGap; y += ribGap) {
            tCtx.fillStyle = "rgba(60, 54, 96, 0.12)";
            tCtx.fillRect(regionX, y, regionW, cellSize * 0.42);
            if (typeof tCtx.arc === "function") {
              tCtx.strokeStyle = "rgba(130, 112, 190, 0.10)";
              tCtx.lineWidth = 3;
              for (let x = startX; x < regionX + regionW + ribGap; x += ribGap) {
                tCtx.beginPath();
                tCtx.arc(x + ribGap * 0.5, y + ribGap * 0.5, ribGap * 0.36, Math.PI, Math.PI * 2);
                tCtx.stroke();
              }
            }
          }
          tCtx.restore();
        }
      }

      // v1.4 Outer-Void Soft Radial/Edge Vignette (strictly behind walkable floor tiles)
      if (voidVignette && hasRadialGrad) {
        const vcx = regionX + regionW * 0.5;
        const vcy = regionY + regionH * 0.5;
        const vMax = Math.hypot(regionW * 0.55, regionH * 0.55);
        const vg = tCtx.createRadialGradient(vcx, vcy, vMax * 0.25, vcx, vcy, vMax);
        vg.addColorStop(0, "rgba(0, 0, 0, 0)");
        vg.addColorStop(0.68, _hexToRgba(theme.voidVignette || "#050408", 0.38));
        vg.addColorStop(1, _hexToRgba(theme.voidVignette || "#030205", 0.78));
        tCtx.fillStyle = vg;
        tCtx.fillRect(regionX, regionY, regionW, regionH);
      }

      // Pass 1: Walkable Floor Tiles (with combat-clarity calming & seam softening)
      const hasAnyFloorSprite = Boolean(spFloor || spCavern || spStone || floorVariantSprites.length > 0);
      for (let gy = rMinGy; gy <= rMaxGy; gy++) {
        const wy = gy * cellSize;
        const rowOff = gy * cols;
        for (let gx = rMinGx; gx <= rMaxGx; gx++) {
          const idx = rowOff + gx;
          if (grid[idx] !== 1) continue;
          const wx = gx * cellSize;
          const ct = cellTypes[idx];
          const fsp = ct === CELL_FLOOR_STONE ? (spStone || spFloor) : (spCavern || spFloor);
          if (fsp && _drawSpriteBox(tCtx, fsp, wx, wy, cellSize + 0.5, cellSize + 0.5)) {
            // World-grid aligned floor tile rendered via sprite
          } else {
            tCtx.fillStyle = ((gx + gy) & 1) === 0 ? theme.floorPrimary : theme.floorSecondary;
            tCtx.fillRect(wx, wy, cellSize + 0.5, cellSize + 0.5);
          }
          if (floorVariation) {
            const h = ((gx * 73856093) ^ (gy * 19349663) ^ built.seed) & 15;
            if (h === 0 || h === 5) {
              tCtx.fillStyle = hasAnyFloorSprite ? "rgba(0, 0, 0, 0.045)" : "rgba(0, 0, 0, 0.065)";
              tCtx.fillRect(wx, wy, cellSize, cellSize);
            } else if (h === 10 && !hasAnyFloorSprite) {
              tCtx.fillStyle = "rgba(255, 255, 255, 0.025)";
              tCtx.fillRect(wx, wy, cellSize, cellSize);
            }
          }
        }
      }

      // Pass 1b (v1.3 + v1.4): multi-zone floors, framed carpet runners, recessed perimeter bevel, and combat-clarity calming
      if (floorZonesOn) {
        const variantTint = ["rgba(0,0,0,0.015)", "rgba(0,0,0,0.045)", "rgba(28,22,38,0.04)", "rgba(20,14,10,0.025)"];
        const carpetBorder = theme.carpetBorder || "#c9a24a";
        const carpetInnerPipe = theme.carpetInnerPipe || "#2c0812";

        for (let gy = rMinGy; gy <= rMaxGy; gy++) {
          const rowOff = gy * cols;
          for (let gx = rMinGx; gx <= rMaxGx; gx++) {
            const idx = rowOff + gx;
            if (grid[idx] !== 1) continue;
            const wx = gx * cellSize;
            const wy = gy * cellSize;
            const zone = floorZones[idx];

            if (zone === FLOOR_ZONE_STONE) {
              if (floorVariantSprites.length > 0) {
                _drawSpriteBox(tCtx, floorVariantSprites[floorVariants[idx] % floorVariantSprites.length], wx, wy, cellSize + 0.5, cellSize + 0.5);
              } else if (!hasAnyFloorSprite) {
                tCtx.fillStyle = variantTint[floorVariants[idx]];
                tCtx.fillRect(wx, wy, cellSize, cellSize);
              }
              if (floorDim > 0) {
                tCtx.fillStyle = "rgba(8, 5, 10, " + floorDim.toFixed(3) + ")";
                tCtx.fillRect(wx, wy, cellSize + 0.5, cellSize + 0.5);
              }
            } else if (zone === FLOOR_ZONE_PERIMETER) {
              if (spBorderTrim) {
                tCtx.save();
                tCtx.globalAlpha = 0.48;
                _drawSpriteBox(tCtx, spBorderTrim, wx, wy, cellSize + 0.5, cellSize + 0.5);
                tCtx.restore();
              }
              tCtx.fillStyle = "rgba(8, 6, 12, " + clamp(floorDim + 0.14, 0.16, 0.55).toFixed(3) + ")";
              tCtx.fillRect(wx, wy, cellSize + 0.5, cellSize + 0.5);
              const nOpen = gy > 0 && grid[idx - cols] === 1 && floorZones[idx - cols] !== FLOOR_ZONE_PERIMETER;
              const sOpen = gy + 1 < rows && grid[idx + cols] === 1 && floorZones[idx + cols] !== FLOOR_ZONE_PERIMETER;
              const wOpen = gx > 0 && grid[idx - 1] === 1 && floorZones[idx - 1] !== FLOOR_ZONE_PERIMETER;
              const eOpen = gx + 1 < cols && grid[idx + 1] === 1 && floorZones[idx + 1] !== FLOOR_ZONE_PERIMETER;
              tCtx.fillStyle = _hexToRgba(wallTopHighlight, 0.14);
              if (nOpen) tCtx.fillRect(wx, wy, cellSize + 0.5, 2);
              if (sOpen) tCtx.fillRect(wx, wy + cellSize - 2, cellSize + 0.5, 2);
              if (wOpen) tCtx.fillRect(wx, wy, 2, cellSize + 0.5);
              if (eOpen) tCtx.fillRect(wx + cellSize - 2, wy, 2, cellSize + 0.5);
            } else if (zone === FLOOR_ZONE_CARPET) {
              if (floorDim > 0) {
                tCtx.fillStyle = "rgba(8, 5, 10, " + floorDim.toFixed(3) + ")";
                tCtx.fillRect(wx, wy, cellSize + 0.5, cellSize + 0.5);
              }
              const left = gx === 0 || floorZones[idx - 1] !== FLOOR_ZONE_CARPET || grid[idx - 1] !== 1;
              const right = gx + 1 >= cols || floorZones[idx + 1] !== FLOOR_ZONE_CARPET || grid[idx + 1] !== 1;
              const up = gy === 0 || floorZones[idx - cols] !== FLOOR_ZONE_CARPET || grid[idx - cols] !== 1;
              const down = gy + 1 >= rows || floorZones[idx + cols] !== FLOOR_ZONE_CARPET || grid[idx + cols] !== 1;

              const inset = 2;
              const cx0 = wx + (left ? inset : 0);
              const cy0 = wy + (up ? inset : 0);
              const cw = cellSize + 0.5 - (left ? inset : 0) - (right ? inset : 0);
              const ch = cellSize + 0.5 - (up ? inset : 0) - (down ? inset : 0);

              tCtx.fillStyle = "rgba(0, 0, 0, 0.36)";
              if (down) tCtx.fillRect(cx0, cy0 + ch, cw, 3);
              if (right) tCtx.fillRect(cx0 + cw, cy0, 3, ch);
              if (up) tCtx.fillRect(cx0, cy0 - 2, cw, 2);
              if (left) tCtx.fillRect(cx0 - 2, cy0, 2, ch);

              if (spCarpet && _drawSpriteBox(tCtx, spCarpet, cx0, cy0, cw, ch)) {
                // sprite carpet inset cleanly
              } else {
                tCtx.fillStyle = "#5a0f1e";
                tCtx.fillRect(cx0, cy0, cw, ch);
                tCtx.fillStyle = "#6e1324";
                tCtx.fillRect(cx0 + 2, cy0 + 2, Math.max(1, cw - 4), Math.max(1, ch - 4));
                tCtx.fillStyle = "rgba(218, 178, 96, 0.12)";
                tCtx.fillRect(cx0 + cw * 0.42, cy0 + ch * 0.42, cw * 0.16, ch * 0.16);
              }

              if (carpetDim > 0) {
                tCtx.fillStyle = "rgba(18, 4, 10, " + carpetDim.toFixed(3) + ")";
                tCtx.fillRect(cx0, cy0, cw, ch);
              }

              // Framed double runner border (antique gold outer + dark wine inner piping) for BOTH sprite & procedural carpet
              tCtx.fillStyle = _hexToRgba(carpetBorder, 0.76);
              if (left) tCtx.fillRect(cx0, cy0, 2.5, ch);
              if (right) tCtx.fillRect(cx0 + cw - 2.5, cy0, 2.5, ch);
              if (up) tCtx.fillRect(cx0, cy0, cw, 2.5);
              if (down) tCtx.fillRect(cx0, cy0 + ch - 2.5, cw, 2.5);

              tCtx.fillStyle = carpetInnerPipe;
              if (left) tCtx.fillRect(cx0 + 2.5, cy0 + (up ? 2.5 : 0), 1.5, Math.max(1, ch - (up ? 2.5 : 0) - (down ? 2.5 : 0)));
              if (right) tCtx.fillRect(cx0 + cw - 4, cy0 + (up ? 2.5 : 0), 1.5, Math.max(1, ch - (up ? 2.5 : 0) - (down ? 2.5 : 0)));
              if (up) tCtx.fillRect(cx0 + (left ? 2.5 : 0), cy0 + 2.5, Math.max(1, cw - (left ? 2.5 : 0) - (right ? 2.5 : 0)), 1.5);
              if (down) tCtx.fillRect(cx0 + (left ? 2.5 : 0), cy0 + ch - 4, Math.max(1, cw - (left ? 2.5 : 0) - (right ? 2.5 : 0)), 1.5);

              // Fringed end-caps on open runner ends facing open walkable stone floor
              const leftOpenStone = left && gx > 0 && grid[idx - 1] === 1 && floorZones[idx - 1] === FLOOR_ZONE_STONE;
              const rightOpenStone = right && gx + 1 < cols && grid[idx + 1] === 1 && floorZones[idx + 1] === FLOOR_ZONE_STONE;
              const upOpenStone = up && gy > 0 && grid[idx - cols] === 1 && floorZones[idx - cols] === FLOOR_ZONE_STONE;
              const downOpenStone = down && gy + 1 < rows && grid[idx + cols] === 1 && floorZones[idx + cols] === FLOOR_ZONE_STONE;
              tCtx.fillStyle = _hexToRgba(carpetBorder, 0.52);
              if (leftOpenStone && !up && !down) {
                for (let fy = cy0 + 3; fy < cy0 + ch - 3; fy += 5) tCtx.fillRect(cx0 - 3, fy, 3, 2);
              }
              if (rightOpenStone && !up && !down) {
                for (let fy = cy0 + 3; fy < cy0 + ch - 3; fy += 5) tCtx.fillRect(cx0 + cw, fy, 3, 2);
              }
              if (upOpenStone && !left && !right) {
                for (let fx = cx0 + 3; fx < cx0 + cw - 3; fx += 5) tCtx.fillRect(fx, cy0 - 3, 2, 3);
              }
              if (downOpenStone && !left && !right) {
                for (let fx = cx0 + 3; fx < cx0 + cw - 3; fx += 5) tCtx.fillRect(fx, cy0 + ch, 2, 3);
              }
            } else if (zone === FLOOR_ZONE_DAIS) {
              if (spDais && _drawSpriteBox(tCtx, spDais, wx, wy, cellSize + 0.5, cellSize + 0.5)) {
                // dais sprite
              } else {
                tCtx.fillStyle = "#3b3646";
                tCtx.fillRect(wx, wy, cellSize + 0.5, cellSize + 0.5);
                tCtx.fillStyle = "rgba(214, 190, 140, 0.10)";
                tCtx.fillRect(wx + 2, wy + 2, cellSize - 4, cellSize - 4);
                tCtx.fillStyle = "rgba(0,0,0,0.22)";
                tCtx.fillRect(wx, wy + cellSize - 1.5, cellSize, 1.5);
              }
              if (floorDim > 0) {
                tCtx.fillStyle = "rgba(8, 5, 10, " + (floorDim * 0.45).toFixed(3) + ")";
                tCtx.fillRect(wx, wy, cellSize + 0.5, cellSize + 0.5);
              }
            }
          }
        }

        for (const ch of built.chambers) {
          if (ch.role === "pocket") continue;
          const ccx = ch.anchorX || ch.x;
          const ccy = ch.anchorY || ch.y;
          const rD = ch.role === "boss" ? cellSize * 3.4 : cellSize * 2.6;
          if (ccx + rD < regionX || ccx - rD > regionX + regionW || ccy + rD < regionY || ccy - rD > regionY + regionH) continue;
          if (spDais) continue;
          tCtx.save();
          tCtx.strokeStyle = "rgba(212, 178, 104, 0.52)";
          tCtx.lineWidth = 3;
          tCtx.beginPath();
          tCtx.arc(ccx, ccy, rD * 0.86, 0, Math.PI * 2);
          tCtx.stroke();
          tCtx.strokeStyle = "rgba(20, 16, 28, 0.55)";
          tCtx.lineWidth = 2;
          tCtx.beginPath();
          tCtx.arc(ccx, ccy, rD * 0.62, 0, Math.PI * 2);
          tCtx.stroke();
          tCtx.strokeStyle = "rgba(212, 178, 104, 0.26)";
          tCtx.lineWidth = 1.5;
          for (let k = 0; typeof tCtx.moveTo === "function" && typeof tCtx.lineTo === "function" && k < 8; k++) {
            const a = (Math.PI * 2 * k) / 8;
            tCtx.beginPath();
            tCtx.moveTo(ccx + Math.cos(a) * rD * 0.64, ccy + Math.sin(a) * rD * 0.64);
            tCtx.lineTo(ccx + Math.cos(a) * rD * 0.84, ccy + Math.sin(a) * rD * 0.84);
            tCtx.stroke();
          }
          tCtx.restore();
        }

        if (roomPlates) {
          for (const ch of built.chambers) {
            const b = ch.bounds;
            if (!b) continue;
            let desc = null;
            if (Array.isArray(roomPlates)) desc = roomPlates.length ? roomPlates[(chamberIndexById.get(ch.id) || 0) % roomPlates.length] : null;
            else if (typeof roomPlates === "object") desc = roomPlates[ch.template] || roomPlates[ch.role] || roomPlates.default || null;
            const sp = _resolveSprite(desc);
            if (!sp) continue;
            if (b.x + b.w < regionX || b.x > regionX + regionW || b.y + b.h < regionY || b.y > regionY + regionH) continue;
            tCtx.save();
            if (typeof tCtx.rect === "function" && typeof tCtx.clip === "function") {
              tCtx.beginPath();
              tCtx.rect(b.x, b.y, b.w, b.h);
              tCtx.clip();
            }
            _drawSpriteBox(tCtx, sp, b.x, b.y, b.w, b.h);
            tCtx.restore();
          }
        }
      }

      // Pass 2: Deterministic Floor Storytelling Decals
      if (resolvedDecals.length > 0 && decalDensity > 0) {
        const maxDecals = Math.round(cachedDecals.length * decalDensity);
        const pad = cellSize * 2;
        for (let i = 0; i < maxDecals; i++) {
          const dec = cachedDecals[i];
          if (dec.x + pad < regionX || dec.x - pad > regionX + regionW || dec.y + pad < regionY || dec.y - pad > regionY + regionH) continue;
          if (floorZonesOn) {
            const dgx = clamp(Math.floor(dec.x / cellSize), 0, cols - 1);
            const dgy = clamp(Math.floor(dec.y / cellSize), 0, rows - 1);
            const dz = floorZones[dgy * cols + dgx];
            if (dz === FLOOR_ZONE_CARPET || dz === FLOOR_ZONE_DAIS) continue;
          }
          const dsp = resolvedDecals[dec.spriteIndex % resolvedDecals.length];
          const dw = cellSize * 1.45 * dec.scale;
          const dh = dw;
          tCtx.save();
          tCtx.globalAlpha = dec.alpha * 0.85;
          if (hasTransform) {
            tCtx.translate(dec.x, dec.y);
            tCtx.rotate(dec.rotation);
            _drawSpriteBox(tCtx, dsp, -dw * 0.5, -dh * 0.5, dw, dh);
          } else {
            _drawSpriteBox(tCtx, dsp, dec.x - dw * 0.5, dec.y - dh * 0.5, dw, dh);
          }
          tCtx.restore();
        }
      }

      // Pass 3 (v1.4 upgraded): Heavy Wall-Base Ambient Occlusion Contact Shadows (14-22px) + Pillar Cast Shadows
      if (wallShadows || seamAO) {
        const aoBand = wallAOHeight;
        const aoTight = Math.max(6, Math.round(aoBand * 0.45));
        const northAlpha = clamp(shadowAlpha + 0.24, 0.36, 0.72);
        const sideAlpha = clamp(shadowAlpha + 0.16, 0.30, 0.62);
        const southAlpha = clamp(shadowAlpha, 0.22, 0.48);

        for (let gy = rMinGy; gy <= rMaxGy; gy++) {
          const wy = gy * cellSize;
          const rowOff = gy * cols;
          for (let gx = rMinGx; gx <= rMaxGx; gx++) {
            const idx = rowOff + gx;
            if (grid[idx] !== 1) continue;
            const wx = gx * cellSize;
            const nWall = gy > 0 && grid[idx - cols] === 0 && cellTypes[idx - cols] === CELL_WALL;
            const wWall = gx > 0 && grid[idx - 1] === 0 && cellTypes[idx - 1] === CELL_WALL;
            const sWall = gy + 1 < rows && grid[idx + cols] === 0 && cellTypes[idx + cols] === CELL_WALL;
            const eWall = gx + 1 < cols && grid[idx + 1] === 0 && cellTypes[idx + 1] === CELL_WALL;

            if (wallShadows && nWall) {
              const shH = clamp(Math.max(shOffY, aoBand), 12, cellSize);
              if (hasLinearGrad) {
                const g = tCtx.createLinearGradient(wx, wy, wx, wy + shH);
                g.addColorStop(0, "rgba(0,0,0," + northAlpha.toFixed(3) + ")");
                g.addColorStop(0.45, "rgba(0,0,0," + (northAlpha * 0.42).toFixed(3) + ")");
                g.addColorStop(1, "rgba(0,0,0,0)");
                tCtx.fillStyle = g;
              } else {
                tCtx.fillStyle = "rgba(0,0,0," + (northAlpha * 0.58).toFixed(3) + ")";
              }
              tCtx.fillRect(wx, wy, cellSize + 0.5, shH);
            }
            if (wallShadows && wWall) {
              const shW = clamp(Math.max(shOffX, Math.round(aoBand * 0.88)), 10, cellSize);
              if (hasLinearGrad) {
                const g = tCtx.createLinearGradient(wx, wy, wx + shW, wy);
                g.addColorStop(0, "rgba(0,0,0," + sideAlpha.toFixed(3) + ")");
                g.addColorStop(0.48, "rgba(0,0,0," + (sideAlpha * 0.38).toFixed(3) + ")");
                g.addColorStop(1, "rgba(0,0,0,0)");
                tCtx.fillStyle = g;
              } else {
                tCtx.fillStyle = "rgba(0,0,0," + (sideAlpha * 0.52).toFixed(3) + ")";
              }
              tCtx.fillRect(wx, wy, shW, cellSize + 0.5);
            }
            if (wallShadows && eWall) {
              const shW = clamp(Math.round(aoBand * 0.82), 10, cellSize);
              if (hasLinearGrad) {
                const g = tCtx.createLinearGradient(wx + cellSize, wy, wx + cellSize - shW, wy);
                g.addColorStop(0, "rgba(0,0,0," + sideAlpha.toFixed(3) + ")");
                g.addColorStop(0.48, "rgba(0,0,0," + (sideAlpha * 0.38).toFixed(3) + ")");
                g.addColorStop(1, "rgba(0,0,0,0)");
                tCtx.fillStyle = g;
              } else {
                tCtx.fillStyle = "rgba(0,0,0," + (sideAlpha * 0.52).toFixed(3) + ")";
              }
              tCtx.fillRect(wx + cellSize - shW, wy, shW, cellSize + 0.5);
            }
            if (seamAO && sWall) {
              if (wallShadows && hasLinearGrad) {
                const g = tCtx.createLinearGradient(wx, wy + cellSize, wx, wy + cellSize - aoTight);
                g.addColorStop(0, "rgba(0,0,0," + southAlpha.toFixed(3) + ")");
                g.addColorStop(1, "rgba(0,0,0,0)");
                tCtx.fillStyle = g;
              } else {
                tCtx.fillStyle = "rgba(0,0,0," + (southAlpha * 0.6).toFixed(3) + ")";
              }
              tCtx.fillRect(wx, wy + cellSize - aoTight, cellSize + 0.5, aoTight);
            }
          }
        }

        if (wallShadows) {
          for (let i = 0; i < built.pillars.length; i++) {
            const p = built.pillars[i];
            if (p.x + p.radius + 32 < regionX || p.x - p.radius - 32 > regionX + regionW || p.y + p.radius + 32 < regionY || p.y - p.radius - 32 > regionY + regionH) continue;
            const sx = p.x + shOffX * 0.55;
            const sy = p.y + shOffY * 0.65;
            tCtx.save();
            tCtx.fillStyle = "rgba(0,0,0," + clamp(shadowAlpha * 1.15, 0.25, 0.65).toFixed(3) + ")";
            tCtx.beginPath();
            if (hasEllipse) tCtx.ellipse(sx, sy, p.radius * 1.1, p.radius * 0.72, 0, 0, Math.PI * 2);
            else tCtx.arc(sx, sy, p.radius * 0.95, 0, Math.PI * 2);
            tCtx.fill();
            tCtx.restore();
          }
          // Barricade drop shadows
          for (let i = 0; i < built.barricades.length; i++) {
            const b = built.barricades[i];
            if (b.broken) continue;
            if (b.x + 80 < regionX || b.x - 80 > regionX + regionW || b.y + 80 < regionY || b.y - 80 > regionY + regionH) continue;
            tCtx.save();
            tCtx.fillStyle = "rgba(0,0,0," + clamp(shadowAlpha * 0.9, 0.18, 0.55).toFixed(3) + ")";
            tCtx.beginPath();
            if (hasEllipse) tCtx.ellipse(b.x + shOffX * 0.35, b.y + shOffY * 0.45, Math.max(18, b.width * 0.45), Math.max(12, cellSize * 0.42), 0, 0, Math.PI * 2);
            else tCtx.arc(b.x + shOffX * 0.35, b.y + shOffY * 0.45, cellSize * 0.55, 0, Math.PI * 2);
            tCtx.fill();
            tCtx.restore();
          }
        }
      }

      // Pass 4: Walls, Barricades, Pillars, Asymmetric North/South Wall Rims, and 90-degree Corner Creases
      const wallBoxSize = cellSize * tileScale + 0.5;
      const trimW = Math.max(2, Math.round(cellSize * 0.08));
      for (let gy = rMinGy; gy <= rMaxGy; gy++) {
        const wy = gy * cellSize;
        const rowOff = gy * cols;
        for (let gx = rMinGx; gx <= rMaxGx; gx++) {
          const idx = rowOff + gx;
          if (grid[idx] !== 0) continue;
          const wx = gx * cellSize;
          const ct = cellTypes[idx];

          if (ct === CELL_BARRICADE) {
            if (spBarricade && _drawSpriteBox(tCtx, spBarricade, wx, wy, cellSize + 0.5, cellSize + 0.5)) {
              // Textured barricade
            } else {
              tCtx.fillStyle = theme.barricadeFill;
              tCtx.fillRect(wx + 2, wy + 2, cellSize - 4, cellSize - 4);
              tCtx.strokeStyle = "#fde68a";
              tCtx.lineWidth = 2;
              if (typeof tCtx.strokeRect === "function") tCtx.strokeRect(wx + 4, wy + 4, cellSize - 8, cellSize - 8);
            }
          } else if (ct === CELL_PILLAR) {
            if (spPillar && _drawSpriteBox(tCtx, spPillar, wx, wy, cellSize + 0.5, cellSize + 0.5)) {
              // Textured pillar
            } else {
              tCtx.fillStyle = theme.pillarFill;
              tCtx.fillRect(wx + 3, wy + 3, cellSize - 6, cellSize - 6);
              tCtx.fillStyle = wallTopHighlight;
              tCtx.fillRect(wx + 3, wy + 3, cellSize - 6, 3);
            }
          } else {
            const nFloor = gy > 0 && grid[idx - cols] === 1;
            const sFloor = gy + 1 < rows && grid[idx + cols] === 1;
            const wFloor = gx > 0 && grid[idx - 1] === 1;
            const eFloor = gx + 1 < cols && grid[idx + 1] === 1;
            const bordersFloor = nFloor || sFloor || wFloor || eFloor;
            const wsp = bordersFloor ? (spWallCap || spWall) : spWall;

            if (wsp) {
              _drawSpriteBox(tCtx, wsp, wx, wy, wallBoxSize, wallBoxSize);
              if (wallTrim && bordersFloor) {
                if (nFloor) {
                  tCtx.fillStyle = wallNorthRim;
                  tCtx.globalAlpha = 0.58;
                  tCtx.fillRect(wx, wy, cellSize + 0.5, 2);
                  tCtx.fillStyle = "rgba(0,0,0,0.42)";
                  tCtx.globalAlpha = 1;
                  tCtx.fillRect(wx, wy + 2, cellSize + 0.5, 1.5);
                }
                if (wFloor) {
                  tCtx.fillStyle = wallTopHighlight;
                  tCtx.globalAlpha = 0.52;
                  tCtx.fillRect(wx, wy, trimW, cellSize);
                }
                if (eFloor) {
                  tCtx.fillStyle = theme.wallRim;
                  tCtx.globalAlpha = 0.58;
                  tCtx.fillRect(wx + cellSize - trimW, wy, trimW, cellSize);
                }
                if (sFloor && !wallFacades) {
                  tCtx.fillStyle = wallTopHighlight;
                  tCtx.globalAlpha = 0.65;
                  tCtx.fillRect(wx, wy + cellSize - trimW, cellSize, trimW);
                }
                tCtx.globalAlpha = 1;
              }
            } else if (bordersFloor) {
              tCtx.fillStyle = theme.wallRim;
              tCtx.fillRect(wx, wy, cellSize, cellSize);
              if (wallTrim) {
                if (nFloor) {
                  tCtx.fillStyle = wallNorthRim;
                  tCtx.fillRect(wx, wy, cellSize, 2);
                }
                if (wFloor) {
                  tCtx.fillStyle = wallTopHighlight;
                  tCtx.fillRect(wx, wy, Math.max(2, trimW - 1), cellSize);
                }
                tCtx.fillStyle = "rgba(0,0,0,0.34)";
                if (eFloor) tCtx.fillRect(wx + cellSize - trimW, wy, trimW, cellSize);
                if (sFloor && !wallFacades) tCtx.fillRect(wx, wy + cellSize - trimW, cellSize, trimW);
              }
            }

            if (wallFacades && sFloor) {
              const fy = wy + cellSize - facadeH;
              if (spWallFacade && _drawSpriteBox(tCtx, spWallFacade, wx, fy, cellSize + 0.5, facadeH)) {
                if (explicitFacadeTint) {
                  tCtx.fillStyle = explicitFacadeTint;
                  tCtx.globalAlpha = 0.28;
                  tCtx.fillRect(wx, fy, cellSize + 0.5, facadeH);
                  tCtx.globalAlpha = 1;
                }
                tCtx.fillStyle = wallTopHighlight;
                tCtx.globalAlpha = 0.72;
                tCtx.fillRect(wx, fy, cellSize + 0.5, 2.5);
                tCtx.globalAlpha = 1;
                tCtx.fillStyle = "rgba(0,0,0,0.52)";
                tCtx.fillRect(wx, wy + cellSize - 2, cellSize + 0.5, 2);
              } else if (spWall && _drawSpriteBox(tCtx, spWall, wx, fy, cellSize + 0.5, facadeH)) {
                tCtx.fillStyle = "rgba(0,0,0,0.40)";
                tCtx.fillRect(wx, fy, cellSize + 0.5, facadeH);
                tCtx.fillStyle = wallTopHighlight;
                tCtx.globalAlpha = 0.68;
                tCtx.fillRect(wx, fy, cellSize + 0.5, 2.5);
                tCtx.globalAlpha = 1;
                tCtx.fillStyle = "rgba(0,0,0,0.52)";
                tCtx.fillRect(wx, wy + cellSize - 3, cellSize + 0.5, 3);
              } else {
                tCtx.fillStyle = facadeBaseColor;
                tCtx.fillRect(wx, fy, cellSize + 0.5, facadeH);
                tCtx.fillStyle = wallTopHighlight;
                tCtx.fillRect(wx, fy, cellSize + 0.5, 2.5);
                tCtx.fillStyle = "rgba(0,0,0,0.36)";
                const midY = fy + Math.round(facadeH * 0.52);
                tCtx.fillRect(wx, midY, cellSize + 0.5, 1);
                const seamX1 = wx + Math.round(((gx & 1) === 0 ? 0.35 : 0.65) * cellSize);
                const seamX2 = wx + Math.round(((gx & 1) === 0 ? 0.72 : 0.28) * cellSize);
                tCtx.fillRect(seamX1, fy + 2, 1, Math.max(1, midY - fy - 2));
                tCtx.fillRect(seamX2, midY + 1, 1, Math.max(1, wy + cellSize - midY - 3));
                tCtx.fillStyle = "rgba(0,0,0,0.55)";
                tCtx.fillRect(wx, wy + cellSize - 3, cellSize + 0.5, 3);
              }
            }
          }
        }
      }

      // Pass 4b: tall auto-tiled architectural wall dressing, 90-degree corner creases, and abyss cliff rims
      if (wallAutoTile || (abyss && abyssRimGlow)) {
        const isWallCell = (gx, gy) => gx >= 0 && gy >= 0 && gx < cols && gy < rows && grid[gy * cols + gx] === 0 && cellTypes[gy * cols + gx] === CELL_WALL;
        const isFloorCell = (gx, gy) => gx >= 0 && gy >= 0 && gx < cols && gy < rows && grid[gy * cols + gx] === 1;
        for (let gy = rMinGy; gy <= rMaxGy; gy++) {
          const wy = gy * cellSize;
          for (let gx = rMinGx; gx <= rMaxGx; gx++) {
            if (!isWallCell(gx, gy)) continue;
            const wx = gx * cellSize;
            const nF = isFloorCell(gx, gy - 1);
            const sF = isFloorCell(gx, gy + 1);
            const wF = isFloorCell(gx - 1, gy);
            const eF = isFloorCell(gx + 1, gy);
            const mask = (nF ? 1 : 0) | (eF ? 2 : 0) | (sF ? 4 : 0) | (wF ? 8 : 0);

            if (wallAutoTile && mask !== 0) {
              const corner = (nF || sF) && (eF || wF);
              const side = (eF || wF) && !(nF || sF);
              const dirSp = corner ? spWallCorner : side ? spWallSide : nF ? spWallNorth : null;
              if (dirSp) _drawSpriteBox(tCtx, dirSp, wx, wy, cellSize + 0.5, cellSize + 0.5);

              if (nF) {
                tCtx.fillStyle = wallNorthRim;
                tCtx.globalAlpha = 0.62;
                tCtx.fillRect(wx, wy, cellSize, 2);
                tCtx.globalAlpha = 1;
              }
              if (wF) {
                tCtx.fillStyle = wallTopHighlight;
                tCtx.globalAlpha = 0.58;
                tCtx.fillRect(wx, wy, 2.5, cellSize);
                tCtx.globalAlpha = 1;
              }
              if (eF) {
                tCtx.fillStyle = "rgba(0,0,0,0.38)";
                tCtx.fillRect(wx + cellSize - 3.5, wy, 3.5, cellSize);
              }
              if (corner) {
                const cxp = eF ? wx + cellSize - 6 : wx;
                const cyp = sF ? wy + cellSize - 6 : wy;
                tCtx.fillStyle = "rgba(0, 0, 0, 0.62)";
                tCtx.fillRect(eF ? wx + cellSize - 2 : wx, wy, 2, cellSize);
                tCtx.fillRect(wx, sF ? wy + cellSize - 2 : wy, cellSize, 2);
                tCtx.fillStyle = _hexToRgba(wallTopHighlight, 0.55);
                tCtx.fillRect(cxp + 1, cyp + 1, 4, 4);
              }
              if (sF && wallFacades) {
                const fy = wy + cellSize - facadeH;
                tCtx.fillStyle = _hexToRgba(wallTopHighlight, 0.45);
                tCtx.fillRect(wx, fy - 2, cellSize + 0.5, 2);
                tCtx.fillStyle = "rgba(0,0,0,0.42)";
                tCtx.fillRect(wx, wy + cellSize - 2, cellSize + 0.5, 2);
              }
            }

            if (wallAutoTile && mask === 0) {
              const nwF = isFloorCell(gx - 1, gy - 1);
              const neF = isFloorCell(gx + 1, gy - 1);
              const swF = isFloorCell(gx - 1, gy + 1);
              const seF = isFloorCell(gx + 1, gy + 1);
              if (nwF || neF || swF || seF) {
                tCtx.fillStyle = "rgba(0, 0, 0, 0.62)";
                if (nwF) tCtx.fillRect(wx, wy, 2, 6);
                if (neF) tCtx.fillRect(wx + cellSize - 2, wy, 2, 6);
                if (swF) tCtx.fillRect(wx, wy + cellSize - 6, 2, 6);
                if (seF) tCtx.fillRect(wx + cellSize - 2, wy + cellSize - 6, 2, 6);
              }
            }

            if (abyss && abyssRimGlow) {
              const belowWall = gy + 1 < rows && grid[(gy + 1) * cols + gx] === 0 && cellTypes[(gy + 1) * cols + gx] === CELL_WALL;
              if (nF && belowWall) {
                const dy = wy + cellSize;
                if (hasLinearGrad) {
                  const g = tCtx.createLinearGradient(wx, dy, wx, dy + cellSize * 0.9);
                  g.addColorStop(0, "rgba(0,0,0,0.55)");
                  g.addColorStop(1, "rgba(0,0,0,0)");
                  tCtx.fillStyle = g;
                } else {
                  tCtx.fillStyle = "rgba(0,0,0,0.35)";
                }
                tCtx.fillRect(wx, dy, cellSize + 0.5, cellSize * 0.9);
                tCtx.fillStyle = _hexToRgba(wallTopHighlight, 0.18);
                tCtx.fillRect(wx, dy, cellSize + 0.5, 2);
              }
            }
          }
        }
      }

      // Layer 3a (v1.4 upgraded): Soft, feathered warm gradient light shafts (ZERO opaque wall sticker rectangles!)
      if (lightShafts) {
        for (let i = 0; i < cachedStainedGlass.length; i++) {
          const wdw = cachedStainedGlass[i];
          if (wdw.x + wdw.length < regionX || wdw.x - wdw.length > regionX + regionW || wdw.y + wdw.length < regionY || wdw.y - wdw.width > regionY + regionH) continue;
          const rawColor = lightShaftColors[i % lightShaftColors.length] || wdw.color;
          const softColor = _mixHex(rawColor, theme.lightShaftTint || "#e6b97a", 0.45);
          const dx = Math.cos(wdw.angle);
          const dy = Math.sin(wdw.angle);
          const px = -dy;
          const py = dx;
          const hw = wdw.width * 0.55;

          tCtx.save();
          if (typeof tCtx.clip === "function" && typeof tCtx.rect === "function") {
            tCtx.beginPath();
            const g0x = clamp(Math.floor((wdw.x - wdw.length) / cellSize), 0, cols - 1);
            const g1x = clamp(Math.ceil((wdw.x + wdw.length) / cellSize), 0, cols - 1);
            const g0y = clamp(Math.floor((wdw.y - cellSize) / cellSize), 0, rows - 1);
            const g1y = clamp(Math.ceil((wdw.y + wdw.length) / cellSize), 0, rows - 1);
            for (let gy = g0y; gy <= g1y; gy++) {
              for (let gx = g0x; gx <= g1x; gx++) {
                if (grid[gy * cols + gx] === 1) tCtx.rect(gx * cellSize, gy * cellSize, cellSize, cellSize);
              }
            }
            tCtx.clip();
          }

          if (hasRadialGrad) {
            const poolX = wdw.x + dx * wdw.length * 0.42;
            const poolY = wdw.y + dy * wdw.length * 0.42;
            const poolR = Math.max(hw * 2.2, wdw.length * 0.52);
            const rg = tCtx.createRadialGradient(poolX, poolY, 4, poolX, poolY, poolR);
            rg.addColorStop(0, _hexToRgba(softColor, 0.14));
            rg.addColorStop(0.55, _hexToRgba(softColor, 0.06));
            rg.addColorStop(1, "rgba(0,0,0,0)");
            tCtx.fillStyle = rg;
            tCtx.beginPath();
            tCtx.arc(poolX, poolY, poolR, 0, Math.PI * 2);
            tCtx.fill();
          } else if (typeof tCtx.moveTo === "function" && typeof tCtx.lineTo === "function" && typeof tCtx.closePath === "function") {
            tCtx.beginPath();
            tCtx.moveTo(wdw.x - px * hw * 0.5, wdw.y - py * hw * 0.5);
            tCtx.lineTo(wdw.x + px * hw * 0.5, wdw.y + py * hw * 0.5);
            tCtx.lineTo(wdw.x + dx * wdw.length + px * hw * 1.4, wdw.y + dy * wdw.length + py * hw * 1.4);
            tCtx.lineTo(wdw.x + dx * wdw.length - px * hw * 1.4, wdw.y + dy * wdw.length - py * hw * 1.4);
            tCtx.closePath();
            tCtx.fillStyle = _hexToRgba(softColor, 0.11);
            tCtx.fill();
          }
          tCtx.restore();

          if (hasRadialGrad) {
            tCtx.save();
            const wgR = Math.max(cellSize * 0.85, hw * 1.15);
            const wgY = wdw.y - cellSize * 0.25;
            const wg = tCtx.createRadialGradient(wdw.x, wgY, 2, wdw.x, wgY, wgR);
            wg.addColorStop(0, _hexToRgba(softColor, 0.13));
            wg.addColorStop(0.6, _hexToRgba(softColor, 0.05));
            wg.addColorStop(1, "rgba(0,0,0,0)");
            tCtx.fillStyle = wg;
            tCtx.beginPath();
            tCtx.arc(wdw.x, wgY, wgR, 0, Math.PI * 2);
            tCtx.fill();
            tCtx.restore();
          }
        }
      }

      // Pass 5 (v1.4 upgraded): Wall Sconces (sconceSprite when provided, otherwise ONLY soft warm radial light pool — zero lo-fi 2px pixel rects!)
      if (drawSconces) {
        for (let i = 0; i < cachedSconces.length; i++) {
          const sc = cachedSconces[i];
          if (sc.kind !== "wall_sconce") continue;
          if (sc.x + 64 < regionX || sc.x - 64 > regionX + regionW || sc.y + 64 < regionY || sc.y - 64 > regionY + regionH) continue;
          const glowR = Math.round(cellSize * 0.82);
          if (hasRadialGrad) {
            const rg = tCtx.createRadialGradient(sc.x, sc.y, 1, sc.x, sc.y, glowR);
            rg.addColorStop(0, _hexToRgba(sc.color, 0.22));
            rg.addColorStop(0.55, _hexToRgba(sc.color, 0.08));
            rg.addColorStop(1, "rgba(0,0,0,0)");
            tCtx.fillStyle = rg;
            tCtx.beginPath();
            tCtx.arc(sc.x, sc.y, glowR, 0, Math.PI * 2);
            tCtx.fill();
          }
          if (spSconce) {
            const sw = cellSize * 0.55;
            const sh = cellSize * 0.65;
            _drawSpriteBox(tCtx, spSconce, sc.x - sw * 0.5, sc.y - sh * 0.6, sw, sh);
          }
        }
      }
    }

    // ---- Offscreen Static Layer Baking / Cache Dispatch ----
    const wantCache = optsObj.useStaticCache !== false;
    const canOffscreen = wantCache && (
      typeof optsObj.cacheCanvasFactory === "function" ||
      typeof OffscreenCanvas === "function" ||
      (typeof document !== "undefined" && typeof document.createElement === "function")
    );

    ctx.save();
    if (canOffscreen) {
      _renderCacheStats.enabled = true;
      const padTiles = 2;
      const qMinGx = clamp(minGx - padTiles, 0, cols - 1);
      const qMaxGx = clamp(maxGx + padTiles, 0, cols - 1);
      const qMinGy = clamp(minGy - padTiles, 0, rows - 1);
      const qMaxGy = clamp(maxGy + padTiles, 0, rows - 1);
      const cacheKey = [
        qMinGx, qMaxGx, qMinGy, qMaxGy,
        theme.wallFill, theme.wallRim, wallTopHighlight, wallNorthRim, theme.floorPrimary,
        abyss ? 1 : 0, abyss ? Math.round(camX * abyssParallax / (cellSize * 0.5)) : 0, abyss ? Math.round(camY * abyssParallax / (cellSize * 0.5)) : 0,
        voidVignette ? 1 : 0, floorZonesOn ? 1 : 0, lightShafts ? 1 : 0,
        wallFacades ? facadeH : 0, wallAutoTile ? 1 : 0, wallShadows ? wallAOHeight : 0, seamAO ? 1 : 0,
        Math.round(floorDim * 100), Math.round(carpetDim * 100), Math.round(decalDensity * 100),
        drawSconces ? 1 : 0,
        _spriteToken(spFloor), _spriteToken(spWall), _spriteToken(spWallFacade), _spriteToken(spAbyss),
        _spriteToken(spCarpet), _spriteToken(spBorderTrim), _spriteToken(spDais), _spriteToken(spSconce),
      ].join("|");

      const regionX = qMinGx * cellSize;
      const regionY = qMinGy * cellSize;
      const regionW = (qMaxGx - qMinGx + 1) * cellSize;
      const regionH = (qMaxGy - qMinGy + 1) * cellSize;

      if (_staticLayerCache && _staticLayerCache.key === cacheKey) {
        _renderCacheStats.cacheHits++;
      } else {
        const baked = _acquireOffscreenCanvas(regionW, regionH, optsObj.cacheCanvasFactory);
        if (baked) {
          baked.ctx.save();
          if (typeof baked.ctx.translate === "function") baked.ctx.translate(-regionX, -regionY);
          _paintStaticWorldLayers(baked.ctx, qMinGx, qMaxGx, qMinGy, qMaxGy, regionX, regionY, regionW, regionH, camX, camY);
          baked.ctx.restore();
          _staticLayerCache = { key: cacheKey, canvas: baked.canvas, originX: regionX, originY: regionY, width: regionW, height: regionH };
          _renderCacheStats.cacheMisses++;
          _renderCacheStats.bakedLayers = 1;
          _renderCacheStats.lastCacheKey = cacheKey;
        } else {
          _staticLayerCache = null;
        }
      }

      if (_staticLayerCache && typeof ctx.drawImage === "function") {
        ctx.drawImage(_staticLayerCache.canvas, _staticLayerCache.originX, _staticLayerCache.originY);
      } else {
        _paintStaticWorldLayers(ctx, minGx, maxGx, minGy, maxGy, camX, camY, viewW, viewH, camX, camY);
      }
    } else {
      _renderCacheStats.enabled = false;
      _paintStaticWorldLayers(ctx, minGx, maxGx, minGy, maxGy, camX, camY, viewW, viewH, camX, camY);
    }

    // ---- Lightweight Per-Frame Dynamic Overlays ----
    const hasLinearGrad = typeof ctx.createLinearGradient === "function";
    const hasRadialGrad = typeof ctx.createRadialGradient === "function";

    if (drawSconces && elapsedSec !== 0) {
      for (let i = 0; i < cachedSconces.length; i++) {
        const sc = cachedSconces[i];
        if (sc.kind !== "wall_sconce") continue;
        if (sc.x + 64 < camX || sc.x - 64 > camX + viewW || sc.y + 64 < camY || sc.y - 64 > camY + viewH) continue;
        const pulse = 0.05 + 0.04 * Math.sin(elapsedSec * 5.2 + sc.flickerPhase);
        const r = cellSize * 0.42;
        ctx.save();
        ctx.globalAlpha = pulse;
        ctx.fillStyle = sc.color;
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    if (groundMist && mistAlpha > 0) {
      const bandH = cellSize * 2.2;
      const drift = (elapsedSec * 14) % (cellSize * 8);
      ctx.save();
      for (let k = -1; k < Math.ceil(viewH / (bandH * 2.4)) + 1; k++) {
        const y = camY + k * bandH * 2.4 + ((Math.floor(camY / (bandH * 2.4)) % 2) * bandH);
        const xOff = Math.sin(k * 1.7 + elapsedSec * 0.2) * cellSize * 1.5 + drift;
        if (hasLinearGrad) {
          const g = ctx.createLinearGradient(0, y, 0, y + bandH);
          g.addColorStop(0, "rgba(190, 200, 230, 0)");
          g.addColorStop(0.5, "rgba(190, 200, 230, " + mistAlpha.toFixed(3) + ")");
          g.addColorStop(1, "rgba(190, 200, 230, 0)");
          ctx.fillStyle = g;
        } else {
          ctx.fillStyle = "rgba(190, 200, 230, " + (mistAlpha * 0.6).toFixed(3) + ")";
        }
        ctx.fillRect(camX - cellSize * 2 + xOff * 0.1, y, viewW + cellSize * 4, bandH);
      }
      ctx.restore();
    }

    // Pass 6: POIs
    for (let pi = 0; pi < built.pois.length; pi++) {
      const poi = built.pois[pi];
      if (poi.x + 80 < camX || poi.x - 80 > camX + viewW || poi.y + 80 < camY || poi.y - 80 > camY + viewH) continue;
      const daisR = Math.max(14, poi.radius * 0.72 * Math.min(1.4, poiScale));
      if (poi.collected) {
        ctx.save();
        ctx.globalAlpha = 0.35;
        ctx.beginPath();
        ctx.arc(poi.x, poi.y, daisR * 0.7, 0, Math.PI * 2);
        ctx.fillStyle = "#334155";
        ctx.fill();
        ctx.restore();
        continue;
      }

      ctx.save();
      ctx.beginPath();
      ctx.arc(poi.x, poi.y, daisR, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(15, 23, 42, 0.55)";
      ctx.fill();
      ctx.strokeStyle = theme.wallRim;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      if (poiGlow) {
        const auraPulse = 0.20 + 0.08 * Math.sin(elapsedSec * 3.1 + pi * 1.3);
        const auraR = daisR * (1.35 + 0.06 * Math.sin(elapsedSec * 3.1 + pi * 1.3));
        ctx.save();
        ctx.globalAlpha = auraPulse;
        if (hasRadialGrad && !canOffscreen) {
          const ag = ctx.createRadialGradient(poi.x, poi.y, daisR * 0.2, poi.x, poi.y, auraR);
          ag.addColorStop(0, poi.lightColor);
          ag.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = ag;
        } else {
          ctx.fillStyle = _hexToRgba(poi.lightColor, 0.32);
        }
        ctx.beginPath();
        ctx.arc(poi.x, poi.y, auraR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      const kindSp = spPoiByKind && spPoiByKind[poi.kind] ? _resolveSprite(spPoiByKind[poi.kind]) : null;
      const psp = kindSp || (poi.kind === "boss_altar" ? spBossDen : null) || spPoiDefault;
      const sz = Math.max(24, poi.radius * 1.35) * poiScale;
      if (psp && _drawSpriteBox(ctx, psp, poi.x - sz * 0.5, poi.y - sz * 0.5, sz, sz)) {
        // Textured POI sprite
      } else {
        ctx.beginPath();
        ctx.arc(poi.x, poi.y, poi.radius * 0.45 * Math.min(1.4, poiScale), 0, Math.PI * 2);
        ctx.fillStyle = poi.lightColor;
        ctx.fill();
      }
      if (showLabels && typeof ctx.fillText === "function") {
        ctx.fillStyle = "#f8fafc";
        ctx.font = "11px monospace";
        ctx.fillText(poi.label, poi.x - Math.min(60, poi.label.length * 3), poi.y - sz * 0.55);
      }
    }

    ctx.restore();
  }

  // ---- Optional 2.5D Foreground Overhang Pass (v1.2 + v1.3 + v1.4, call after entities) ----
  function drawMapForeground(ctx, camera = null, fgOpts = {}) {
    if (!ctx) return { ok: false, pillarsDrawn: 0, lintelsDrawn: 0, doorwayArchesDrawn: 0, sideJambsDrawn: 0, ceilingRibsDrawn: 0, chandeliersDrawn: 0, occludedSegments: 0 };
    const optsObj = fgOpts && typeof fgOpts === "object" ? fgOpts : {};
    const theme = deriveThemePalette(presetDef.theme, optsObj.theme || null);
    const rawSprites = optsObj.sprites && typeof optsObj.sprites === "object" ? optsObj.sprites : null;
    const spCap = rawSprites
      ? (_resolveSprite(rawSprites.pillarCapSprite) || _resolveSprite(rawSprites.pillarSprite))
      : null;
    const overhangAlpha = Number.isFinite(optsObj.alpha) ? clamp(optsObj.alpha, 0.1, 1) : 0.92;
    const drawLintels = optsObj.archLintels !== false;
    const wallTopHighlight = theme.wallTopHighlight || theme.wallRim;
    const wallNorthRim = theme.wallNorthRim || theme.wallRim;

    // v1.4 South-Wall Occlusion Cutaway targets
    const occluders = [];
    if (optsObj.occluderTarget && Number.isFinite(optsObj.occluderTarget.x) && Number.isFinite(optsObj.occluderTarget.y)) {
      occluders.push(optsObj.occluderTarget);
    }
    if (Array.isArray(optsObj.occluderTargets)) {
      for (let i = 0; i < optsObj.occluderTargets.length; i++) {
        const t = optsObj.occluderTargets[i];
        if (t && Number.isFinite(t.x) && Number.isFinite(t.y)) occluders.push(t);
      }
    }
    const occluderRadius = Number.isFinite(optsObj.occluderRadius) && optsObj.occluderRadius > 0 ? optsObj.occluderRadius : 72;
    const occluderFadeAlpha = Number.isFinite(optsObj.occluderFadeAlpha) ? clamp(optsObj.occluderFadeAlpha, 0.15, 0.75) : 0.36;
    let occludedSegments = 0;

    function _computeCutawayAlpha(segX, segY, baseAlpha) {
      if (occluders.length === 0) return baseAlpha;
      let minFactor = 1;
      for (let i = 0; i < occluders.length; i++) {
        const t = occluders[i];
        const dx = Math.abs(t.x - segX);
        const dy = segY - t.y;
        if (dx <= occluderRadius && dy >= -cellSize * 0.4 && dy <= occluderRadius) {
          const d = Math.hypot(dx, Math.max(0, dy));
          const frac = clamp(d / occluderRadius, 0, 1);
          const f = occluderFadeAlpha / Math.max(0.01, baseAlpha);
          const blended = f + (1 - f) * (frac * frac);
          if (blended < minFactor) minFactor = blended;
        }
      }
      if (minFactor < 0.99) {
        occludedSegments++;
        return clamp(baseAlpha * minFactor, occluderFadeAlpha, baseAlpha);
      }
      return baseAlpha;
    }

    const camX = camera && Number.isFinite(camera.x) ? camera.x : 0;
    const camY = camera && Number.isFinite(camera.y) ? camera.y : 0;
    const viewW = camera && Number.isFinite(camera.w) ? camera.w : (ctx.canvas ? ctx.canvas.width : width);
    const viewH = camera && Number.isFinite(camera.h) ? camera.h : (ctx.canvas ? ctx.canvas.height : height);

    let pillarsDrawn = 0;
    let lintelsDrawn = 0;

    ctx.save();
    ctx.globalAlpha = overhangAlpha;

    for (let i = 0; i < built.pillars.length; i++) {
      const p = built.pillars[i];
      const r = p.radius;
      if (p.x + r + 24 < camX || p.x - r - 24 > camX + viewW || p.y + r + 24 < camY || p.y - r - 24 > camY + viewH) continue;
      const capW = r * 1.65;
      const capH = r * 0.72;
      const cx = p.x - capW * 0.5;
      const cy = p.y - r * 0.85 - capH * 0.45;
      ctx.globalAlpha = _computeCutawayAlpha(p.x, p.y, overhangAlpha);
      if (spCap && _drawSpriteBox(ctx, spCap, cx, cy, capW, capH)) {
        // Sprite pillar crown overhang
      } else {
        ctx.fillStyle = theme.pillarFill;
        ctx.fillRect(cx, cy, capW, capH);
        ctx.fillStyle = wallTopHighlight;
        ctx.fillRect(cx, cy, capW, 3);
        ctx.fillStyle = "rgba(0,0,0,0.35)";
        ctx.fillRect(cx, cy + capH - 3, capW, 3);
      }
      pillarsDrawn++;
    }

    if (drawLintels) {
      const minGx = clamp(Math.floor(camX / cellSize), 1, cols - 2);
      const maxGx = clamp(Math.ceil((camX + viewW) / cellSize), 1, cols - 2);
      const minGy = clamp(Math.floor(camY / cellSize), 1, rows - 2);
      const maxGy = clamp(Math.ceil((camY + viewH) / cellSize), 1, rows - 2);
      const lipH = Math.max(4, Math.round(cellSize * 0.20));
      for (let gy = minGy; gy <= maxGy; gy++) {
        const wy = gy * cellSize;
        const rowOff = gy * cols;
        for (let gx = minGx; gx <= maxGx; gx++) {
          const idx = rowOff + gx;
          if (grid[idx] !== 0 || cellTypes[idx] !== CELL_WALL) continue;
          if (grid[idx - cols] !== 1) continue;
          const wx = gx * cellSize;
          ctx.globalAlpha = _computeCutawayAlpha(wx + cellSize * 0.5, wy, overhangAlpha);
          ctx.fillStyle = theme.wallRim;
          ctx.fillRect(wx, wy - lipH, cellSize + 0.5, lipH);
          ctx.fillStyle = wallNorthRim;
          ctx.fillRect(wx, wy - lipH, cellSize + 0.5, 2);
          lintelsDrawn++;
        }
      }
    }

    // v1.3 + v1.4 Layer 4: North-South doorway arches (archLintelSprite) + East-West upright side jambs (sideJambSprite)
    let doorwayArchesDrawn = 0;
    let sideJambsDrawn = 0;
    if (optsObj.doorwayArches !== false) {
      const spArch = rawSprites ? _resolveSprite(rawSprites.archLintelSprite) : null;
      const spSideJamb = rawSprites ? _resolveSprite(rawSprites.sideJambSprite) : null;
      for (const a of cachedDoorwayArches) {
        const half = a.widthPx * 0.5 + cellSize * 0.5;
        if (a.x + half < camX || a.x - half > camX + viewW || a.y + half < camY || a.y - half > camY + viewH) continue;
        ctx.save();
        ctx.globalAlpha = Math.min(1, overhangAlpha);
        if (a.orientation === "vertical") {
          const spanH = a.widthPx;
          const threshW = Math.round(cellSize * 0.85);
          ctx.fillStyle = "rgba(0, 0, 0, 0.30)";
          ctx.fillRect(a.x - threshW * 0.5, a.y - spanH * 0.5, threshW, spanH);

          const postW = Math.round(cellSize * 0.88);
          const postH = Math.round(cellSize * 1.15);
          const topBaseY = a.y - spanH * 0.5 + 4;
          const botBaseY = a.y + spanH * 0.5 + 4;
          if (spSideJamb) {
            _drawSpriteBox(ctx, spSideJamb, a.x - postW * 0.5, topBaseY - postH, postW, postH);
            _drawSpriteBox(ctx, spSideJamb, a.x - postW * 0.5, botBaseY - postH, postW, postH);
          } else {
            const drawJambPost = (py) => {
              ctx.fillStyle = "rgba(0,0,0,0.42)";
              ctx.fillRect(a.x - postW * 0.5 + 2, py - postH * 0.45 + 3, postW, postH * 0.45);
              ctx.fillStyle = theme.wallRim;
              ctx.fillRect(a.x - postW * 0.5, py - postH * 0.45, postW, postH * 0.45);
              ctx.fillStyle = wallTopHighlight;
              ctx.fillRect(a.x - postW * 0.5, py - postH * 0.45, postW, 2.5);
              ctx.fillStyle = "rgba(0,0,0,0.48)";
              ctx.fillRect(a.x - postW * 0.5, py - 2, postW, 2);
            };
            drawJambPost(topBaseY);
            drawJambPost(botBaseY);
          }
          sideJambsDrawn++;
        } else {
          const w = a.widthPx + cellSize;
          const h = Math.round(Math.max(cellSize * 0.95, w * 0.32));
          if (!(spArch && _drawSpriteBox(ctx, spArch, a.x - w * 0.5, a.y - h * 0.55, w, h))) {
            ctx.fillStyle = "rgba(0,0,0,0.35)";
            ctx.fillRect(a.x - w * 0.5 + 4, a.y - h * 0.5 + 6, w, h * 0.6);
            ctx.fillStyle = theme.wallRim;
            ctx.fillRect(a.x - w * 0.5, a.y - h * 0.5, w, h * 0.6);
            ctx.fillStyle = wallTopHighlight;
            ctx.fillRect(a.x - w * 0.5, a.y - h * 0.5, w, 3);
            ctx.fillStyle = _hexToRgba(theme.carpetBorder || "#b9a06a", 0.8);
            ctx.fillRect(a.x - 6, a.y - h * 0.5 + 3, 12, 8);
          }
        }
        ctx.restore();
        doorwayArchesDrawn++;
      }
    }

    // v1.4 Layer 4: ceilingRibs defaults to FALSE; when opted in, strictly clipped to outer non-walkable void!
    let ceilingRibsDrawn = 0;
    const drawCeilingRibs = optsObj.ceilingRibs === true;
    const fp = Number.isFinite(optsObj.foregroundParallax) ? clamp(optsObj.foregroundParallax, 1, 1.5) : 1.14;
    if (drawCeilingRibs) {
      const ribAlpha = Number.isFinite(optsObj.ceilingRibAlpha) ? clamp(optsObj.ceilingRibAlpha, 0, 0.45) : 0.16;
      const fx = camX + (camX + viewW * 0.5) * (fp - 1);
      const fy = camY + (camY + viewH * 0.5) * (fp - 1);
      const gap = cellSize * 9;
      ctx.save();
      if (typeof ctx.clip === "function" && typeof ctx.rect === "function") {
        const minGx = clamp(Math.floor(camX / cellSize) - 1, 0, cols - 1);
        const maxGx = clamp(Math.ceil((camX + viewW) / cellSize) + 1, 0, cols - 1);
        const minGy = clamp(Math.floor(camY / cellSize) - 1, 0, rows - 1);
        const maxGy = clamp(Math.ceil((camY + viewH) / cellSize) + 1, 0, rows - 1);
        ctx.beginPath();
        for (let gy = minGy; gy <= maxGy; gy++) {
          const rowOff = gy * cols;
          for (let gx = minGx; gx <= maxGx; gx++) {
            if (grid[rowOff + gx] === 0 && cellTypes[rowOff + gx] === CELL_WALL) {
              const touchesFloor =
                (gy > 0 && grid[rowOff - cols + gx] === 1) ||
                (gy + 1 < rows && grid[rowOff + cols + gx] === 1) ||
                (gx > 0 && grid[rowOff + gx - 1] === 1) ||
                (gx + 1 < cols && grid[rowOff + gx + 1] === 1);
              if (!touchesFloor) {
                ctx.rect(gx * cellSize, gy * cellSize, cellSize + 0.5, cellSize + 0.5);
              }
            }
          }
        }
        ctx.clip();
      }
      ctx.globalAlpha = ribAlpha;
      const sx0 = Math.floor(fx / gap) * gap;
      const sy0 = Math.floor(fy / gap) * gap;
      for (let x = sx0; x < fx + viewW + gap; x += gap) {
        const dx = x - (fx - camX);
        ctx.fillStyle = "#05040a";
        ctx.fillRect(dx, camY, cellSize * 0.42, viewH);
        ceilingRibsDrawn++;
      }
      for (let y = sy0; y < fy + viewH + gap; y += gap) {
        const dy = y - (fy - camY);
        ctx.fillStyle = "#05040a";
        ctx.fillRect(camX, dy, viewW, cellSize * 0.34);
        ceilingRibsDrawn++;
      }
      ctx.restore();
    }

    // v1.4 Off-center Chandeliers: strictly clear of room centers, spawn dais, and POIs
    let chandeliersDrawn = 0;
    const drawChandeliers = optsObj.chandeliers !== false;
    if (drawChandeliers) {
      const spChandelier = rawSprites ? _resolveSprite(rawSprites.chandelierSprite) : null;
      const hasRadial = hasRadialGradSafe(ctx);
      for (let i = 0; i < cachedChandeliers.length; i++) {
        const an = cachedChandeliers[i];
        const dx = an.x;
        const dy = an.y;
        if (dx + 96 < camX || dx - 96 > camX + viewW || dy + 96 < camY || dy - 96 > camY + viewH) continue;
        ctx.save();
        if (hasRadial) {
          const poolR = cellSize * 2.1;
          const rg = ctx.createRadialGradient(dx, dy + cellSize * 0.35, 3, dx, dy + cellSize * 0.35, poolR);
          rg.addColorStop(0, _hexToRgba(theme.lightShaftTint || "#f6c56b", 0.20));
          rg.addColorStop(0.55, _hexToRgba(theme.lightShaftTint || "#f6c56b", 0.07));
          rg.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = rg;
          ctx.beginPath();
          ctx.arc(dx, dy + cellSize * 0.35, poolR, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 0.44;
        if (spChandelier && _drawSpriteBox(ctx, spChandelier, dx - cellSize * 0.85, dy - cellSize * 1.15, cellSize * 1.7, cellSize * 1.7)) {
          // sprite chandelier rendered off-center as subtle overhead silhouette
        } else {
          ctx.fillStyle = "#0a0810";
          ctx.fillRect(dx - 1.5, dy - cellSize * 1.6, 3, cellSize * 1.1);
          ctx.fillRect(dx - cellSize * 0.65, dy - cellSize * 0.55, cellSize * 1.3, 4);
        }
        ctx.restore();
        chandeliersDrawn++;
      }
    }

    ctx.restore();
    return {
      ok: true,
      pillarsDrawn,
      lintelsDrawn,
      doorwayArchesDrawn,
      sideJambsDrawn,
      ceilingRibsDrawn,
      chandeliersDrawn,
      occludedSegments,
    };
  }

  function drawMinimap(ctx, mmOpts = {}) {
    if (!ctx) return;
    const x = Number.isFinite(mmOpts.x) ? mmOpts.x : 16;
    const y = Number.isFinite(mmOpts.y) ? mmOpts.y : 16;
    const w = Number.isFinite(mmOpts.w) ? mmOpts.w : 180;
    const h = Number.isFinite(mmOpts.h) ? mmOpts.h : Math.round((w * rows) / cols);
    const sx = w / cols;
    const sy = h / rows;
    const revealAll = Boolean(mmOpts.revealAll);

    ctx.save();
    ctx.fillStyle = "rgba(10, 12, 16, 0.82)";
    ctx.fillRect(x - 4, y - 4, w + 8, h + 8);

    for (let gy = 0; gy < rows; gy++) {
      const rowOff = gy * cols;
      for (let gx = 0; gx < cols; gx++) {
        const idx = rowOff + gx;
        if (!revealAll && fogGrid[idx] === 0) continue;
        if (grid[idx] === 1) {
          ctx.fillStyle = "#64748b";
        } else if (cellTypes[idx] === CELL_BARRICADE) {
          ctx.fillStyle = "#d97706";
        } else {
          ctx.fillStyle = "#1e293b";
        }
        ctx.fillRect(x + gx * sx, y + gy * sy, Math.ceil(sx), Math.ceil(sy));
      }
    }

    // Discovered POIs & Boss Den marker
    for (const poi of built.pois) {
      if (poi.collected) continue;
      if (!revealAll && !poi.discovered && poi.kind !== "boss_altar") continue;
      ctx.fillStyle = poi.lightColor;
      ctx.beginPath();
      ctx.arc(x + (poi.x / width) * w, y + (poi.y / height) * h, poi.kind === "boss_altar" ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player dot
    if (mmOpts.playerPos && Number.isFinite(mmOpts.playerPos.x)) {
      ctx.fillStyle = "#22c55e";
      ctx.beginPath();
      ctx.arc(x + (mmOpts.playerPos.x / width) * w, y + (mmOpts.playerPos.y / height) * h, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 4, y - 4, w + 8, h + 8);
    ctx.restore();
  }

  // ---- Serialization & Telemetry ----
  function serialize() {
    // Pack fogGrid into compact hex bitset
    const byteLen = Math.ceil(totalCells / 8);
    const bytes = new Uint8Array(byteLen);
    for (let i = 0; i < totalCells; i++) {
      if (fogGrid[i]) bytes[i >> 3] |= (1 << (i & 7));
    }
    let fogHex = "";
    for (let i = 0; i < byteLen; i++) {
      fogHex += bytes[i].toString(16).padStart(2, "0");
    }
    return {
      version: VERSION,
      preset: presetName,
      seed: built.seed,
      options: Object.assign({}, opts),
      brokenBarricades: built.barricades.filter((b) => b.broken).map((b) => b.id),
      collectedPois: built.pois.filter((p) => p.collected).map((p) => p.id),
      discoveredPois: built.pois.filter((p) => p.discovered).map((p) => p.id),
      fogHex,
      lastDiscoveryTime,
      customLabels: {
        poiLabels: customPoiLabels ? Object.assign({}, customPoiLabels) : null,
        bossDenLabel: customBossDenLabel,
      },
    };
  }

  function hydrate(snap) {
    if (!snap || typeof snap !== "object") return false;
    // Restore barricades
    const brokenSet = new Set(Array.isArray(snap.brokenBarricades) ? snap.brokenBarricades : []);
    for (const b of built.barricades) {
      if (brokenSet.has(b.id) && !b.broken) {
        breakBarricade(b.id);
      }
    }
    // Restore POIs
    const collSet = new Set(Array.isArray(snap.collectedPois) ? snap.collectedPois : []);
    const discSet = new Set(Array.isArray(snap.discoveredPois) ? snap.discoveredPois : []);
    for (const p of built.pois) {
      p.collected = collSet.has(p.id);
      p.discovered = discSet.has(p.id) || p.collected;
    }
    // Restore fog bitset
    fogGrid.fill(0);
    exploredWalkableCells = 0;
    if (typeof snap.fogHex === "string" && snap.fogHex.length >= 2) {
      const byteLen = Math.min(Math.ceil(totalCells / 8), Math.floor(snap.fogHex.length / 2));
      for (let bi = 0; bi < byteLen; bi++) {
        const bVal = parseInt(snap.fogHex.slice(bi * 2, bi * 2 + 2), 16) || 0;
        for (let bit = 0; bit < 8; bit++) {
          const idx = (bi << 3) + bit;
          if (idx >= totalCells) break;
          if ((bVal & (1 << bit)) !== 0) {
            fogGrid[idx] = 1;
            if (grid[idx] === 1) exploredWalkableCells++;
          }
        }
      }
    }
    lastDiscoveryTime = Number.isFinite(snap.lastDiscoveryTime) ? snap.lastDiscoveryTime : 0;
    if (snap.customLabels && typeof snap.customLabels === "object") {
      customPoiLabels = snap.customLabels.poiLabels && typeof snap.customLabels.poiLabels === "object"
        ? Object.assign({}, snap.customLabels.poiLabels)
        : null;
      customBossDenLabel = typeof snap.customLabels.bossDenLabel === "string" && snap.customLabels.bossDenLabel.trim()
        ? snap.customLabels.bossDenLabel.trim()
        : null;
      _applyLabels();
    }
    return true;
  }

  function getStats() {
    const poisDiscovered = built.pois.filter((p) => p.discovered).length;
    const poisCollected = built.pois.filter((p) => p.collected).length;
    const barricadesBroken = built.barricades.filter((b) => b.broken).length;
    return {
      preset: presetName,
      seed: built.seed,
      width,
      height,
      cellSize,
      cols,
      rows,
      chamberCount: built.chambers.length,
      loopCount: built.loopCount,
      walkableCells: built.walkableCells,
      walkableRatio: +(built.walkableCells / totalCells).toFixed(4),
      exploredRatio: +getExplorationRatio().toFixed(4),
      poisTotal: built.pois.length,
      poisDiscovered,
      poisCollected,
      barricadesTotal: built.barricades.length,
      barricadesBroken,
      spawnRequests,
      spawnSnapped,
      spawnSnapRate: spawnRequests > 0 ? +(spawnSnapped / spawnRequests).toFixed(4) : 0,
      spawnRejected,
      flowFieldUpdates,
      stuckRatio: +lastStuckRatio.toFixed(4),
      startToBossDist: Math.round(dist2D(built.start.x, built.start.y, built.bossDen.x, built.bossDen.y)),
      gridHash: fnv1a32Bytes(grid),
    };
  }


  // ---- Anti-Snag Enemy Movement Helper (v1.1 Upgrade #2) ----
  function computeEnemyStep(enemy, speed, dt, stepOpts = {}) {
    const e = enemy && typeof enemy === "object" ? enemy : { id: 0, x: built.start.x, y: built.start.y };
    const radius = Number.isFinite(e.radius) ? e.radius : (Number.isFinite(stepOpts.radius) ? stepOpts.radius : 18);
    const spd = Number.isFinite(speed) ? speed : 120;
    const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
    const meleeRange = Number.isFinite(stepOpts.meleeRange) ? stepOpts.meleeRange : 48;
    const tangentBias = Number.isFinite(stepOpts.tangentBias) ? stepOpts.tangentBias : 0.45;
    const pPos = stepOpts.playerPos || { x: lastFlowPlayerX, y: lastFlowPlayerY };

    let fv = getFlowVector(e.x, e.y);
    let vx = fv.x;
    let vy = fv.y;
    if (Math.hypot(vx, vy) < 0.05 && pPos && Number.isFinite(pPos.x) && Number.isFinite(pPos.y)) {
      const dx = pPos.x - e.x;
      const dy = pPos.y - e.y;
      const len = Math.hypot(dx, dy) || 1;
      vx = dx / len;
      vy = dy / len;
    }

    const curSdf = getSDF(e.x, e.y);
    const wn = getWallNormal(e.x, e.y);
    if (curSdf < radius * 1.65) {
      // Tangent glide along wall normal aligned with flow vector
      const tx1 = -wn.y;
      const ty1 = wn.x;
      const dot1 = tx1 * vx + ty1 * vy;
      const tx = dot1 >= 0 ? tx1 : -tx1;
      const ty = dot1 >= 0 ? ty1 : -ty1;
      vx = vx * (1 - tangentBias) + tx * tangentBias + wn.x * 0.2;
      vy = vy * (1 - tangentBias) + ty * tangentBias + wn.y * 0.2;
      const vlen = Math.hypot(vx, vy) || 1;
      vx /= vlen;
      vy /= vlen;
    }

    let rescued = false;
    const eid = e.id !== undefined ? e.id : "_anon";
    const hist = enemyStepHistory.get(eid) || { x: e.x, y: e.y, elapsed: 0, stalledSec: 0 };
    hist.elapsed += stepDt;
    const distToPlayer = pPos && Number.isFinite(pPos.x) && Number.isFinite(pPos.y) ? dist2D(e.x, e.y, pPos.x, pPos.y) : Infinity;

    if (hist.elapsed >= 0.35) {
      const netDisp = dist2D(e.x, e.y, hist.x, hist.y);
      const expected = spd * hist.elapsed;
      if (distToPlayer > meleeRange && expected > 2 && netDisp < expected * 0.18) {
        hist.stalledSec += hist.elapsed;
        // Apply anti-snag perpendicular nudge away from corner
        const tx1 = -wn.y;
        const ty1 = wn.x;
        const side = (tx1 * vx + ty1 * vy) >= 0 ? 1 : -1;
        vx = tx1 * side * 0.8 + wn.x * 0.6;
        vy = ty1 * side * 0.8 + wn.y * 0.6;
        const len = Math.hypot(vx, vy) || 1;
        vx /= len;
        vy /= len;
        rescued = true;
        antiSnagRescues++;
      } else {
        hist.stalledSec = 0;
      }
      hist.x = e.x;
      hist.y = e.y;
      hist.elapsed = 0;
    }
    enemyStepHistory.set(eid, hist);

    const nx = e.x + vx * spd * stepDt;
    const ny = e.y + vy * spd * stepDt;
    const col = resolveCircleCollision(nx, ny, radius);
    return {
      x: col.x,
      y: col.y,
      vx: vx * spd,
      vy: vy * spd,
      slid: col.collided,
      rescued,
      sdf: getSDF(col.x, col.y),
    };
  }

  // ---- Headless Automated Self-Analysis & Scoring API (v1.1) ----
  function createRunAnalyzer(analyzerOpts = {}) {
    const ao = analyzerOpts && typeof analyzerOpts === "object" ? analyzerOpts : {};
    const thresholds = Object.assign({}, DIAGNOSTIC_THRESHOLDS, ao.thresholds || {});
    const snagWindowSec = Number.isFinite(ao.snagWindowSec) ? clamp(ao.snagWindowSec, 0.5, 3.0) : 1.2;
    const meleeRange = Number.isFinite(ao.meleeRange) ? ao.meleeRange : 52;
    const playerRadius = Number.isFinite(ao.playerRadius) ? ao.playerRadius : 18;
    const defaultEnemyRadius = Number.isFinite(ao.enemyRadius) ? ao.enemyRadius : 18;
    const defaultEnemySpeed = Number.isFinite(ao.enemySpeed) ? ao.enemySpeed : 120;
    const rawIgnoreStates = Array.isArray(ao.ignoreStates) ? ao.ignoreStates : DEFAULT_IGNORE_STATES;
    const rawStationaryRoles = Array.isArray(ao.stationaryRoles) ? ao.stationaryRoles : DEFAULT_STATIONARY_ROLES;
    const ignoreStateSet = new Set(rawIgnoreStates.filter((s) => typeof s === "string").map((s) => s.toLowerCase()));
    const stationaryRoleSet = new Set(rawStationaryRoles.filter((s) => typeof s === "string").map((s) => s.toLowerCase()));

    function _isIntentionalStationary(e) {
      if (!e) return false;
      if (e.stationary === true) return true;
      if (typeof e.state === "string" && ignoreStateSet.has(e.state.toLowerCase())) return true;
      if (typeof e.aiState === "string" && ignoreStateSet.has(e.aiState.toLowerCase())) return true;
      if (typeof e.role === "string" && stationaryRoleSet.has(e.role.toLowerCase())) return true;
      return false;
    }

    let sampleCount = 0;
    let ignoredStationarySamples = 0;
    let enemiesInWalls = 0;
    let playerInWalls = 0;
    let analyzerWallSpawnClips = 0;
    let playerMoveTicks = 0;
    let playerSlideTicks = 0;
    let totalEnemyChecks = 0;
    let totalStuckChecks = 0;
    let maxStuckDurationSec = 0;
    let chokepointPeakDensity = 0;
    let combatFlankSamples = 0;
    let multiCorridorFlankHits = 0;
    let localRadiusSum = 0;
    let localRadiusSamples = 0;
    let cornerTrapEvents = 0;
    let timeToFirstPOI = null;
    let exploredAtRing3 = null;
    let exploredAtRing6 = null;
    let guidancePingsSeen = 0;
    let lastElapsedSec = 0;
    let prevPlayerX = null;
    let prevPlayerY = null;

    const enemyTrack = new Map(); // id -> { winStartX, winStartY, winStartSec, stuckSec, lastStuck, x, y, role }
    const snagHotspotMap = new Map(); // "gx,gy" -> { x, y, gx, gy, role, count, wallNormal }
    const playerTrail = [];
    const deathHeat = new Map(); // cellIdx -> count
    const presenceHeat = new Map(); // cellIdx -> count
    const latestCellDensity = new Map(); // cellIdx -> count
    let latestStuckEnemies = [];
    const spawnLog = [];
    const barBreaks = [];
    const distHist = { near_0_300: 0, mid_300_600: 0, far_600_900: 0, veryFar_900p: 0 };

    function _onSpawn(entry) {
      spawnLog.push(entry);
      if (getSDF(entry.x, entry.y) < 0 && entry.status !== "rejected") {
        analyzerWallSpawnClips++;
      }
      if (Number.isFinite(entry.distFromPlayer)) {
        if (entry.distFromPlayer < 300) distHist.near_0_300++;
        else if (entry.distFromPlayer < 600) distHist.mid_300_600++;
        else if (entry.distFromPlayer < 900) distHist.far_600_900++;
        else distHist.veryFar_900p++;
      }
    }

    function _onBarricadeBroken(rec) {
      barBreaks.push(rec);
    }

    function _onPoiCollected() {
      if (timeToFirstPOI === null) {
        timeToFirstPOI = +lastElapsedSec.toFixed(2);
      }
    }

    function _onGuidancePing() {
      guidancePingsSeen++;
    }

    function _estimateCornerTrap(px, py, enemies) {
      // Cast 12 radial rays of length 130px; find largest contiguous open angular arc
      const RAYS = 12;
      const probeDist = 130;
      const open = new Uint8Array(RAYS);
      for (let i = 0; i < RAYS; i++) {
        const ang = (Math.PI * 2 * i) / RAYS;
        const tx = px + Math.cos(ang) * probeDist;
        const ty = py + Math.sin(ang) * probeDist;
        const rc = raycast(px, py, tx, ty, cellSize * 0.45);
        let blocked = rc.hit && rc.dist < probeDist * 0.72;
        if (!blocked && Array.isArray(enemies)) {
          for (let j = 0; j < enemies.length; j++) {
            const e = enemies[j];
            const d = dist2D(px, py, e.x, e.y);
            if (d > probeDist * 0.85 || d < 1) continue;
            const eAng = Math.atan2(e.y - py, e.x - px);
            let diff = Math.abs(eAng - ang);
            if (diff > Math.PI) diff = Math.PI * 2 - diff;
            if (diff < (Math.PI / RAYS) * 1.15) {
              blocked = true;
              break;
            }
          }
        }
        open[i] = blocked ? 0 : 1;
      }
      // Longest run of 1s around circular array
      let maxRun = 0;
      let curRun = 0;
      for (let i = 0; i < RAYS * 2; i++) {
        if (open[i % RAYS]) {
          curRun++;
          if (curRun > maxRun) maxRun = curRun;
        } else {
          curRun = 0;
        }
      }
      if (maxRun > RAYS) maxRun = RAYS;
      const openDeg = (maxRun / RAYS) * 360;
      return openDeg < 60;
    }

    function sample(frame = {}) {
      const f = frame && typeof frame === "object" ? frame : {};
      const dt = Number.isFinite(f.dt) && f.dt > 0 ? f.dt : 1 / 60;
      const elapsedSec = Number.isFinite(f.elapsedSec) ? f.elapsedSec : lastElapsedSec + dt;
      lastElapsedSec = elapsedSec;
      sampleCount++;

      const player = f.player || null;
      const enemies = Array.isArray(f.enemies) ? f.enemies : [];
      const ringIndex = Number.isFinite(f.ringIndex) ? f.ringIndex : null;
      const deaths = Array.isArray(f.deaths) ? f.deaths : null;

      if (deaths) {
        for (const d of deaths) {
          if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.y)) continue;
          const gx = clamp(Math.floor(d.x / cellSize), 0, cols - 1);
          const gy = clamp(Math.floor(d.y / cellSize), 0, rows - 1);
          const idx = gy * cols + gx;
          deathHeat.set(idx, (deathHeat.get(idx) || 0) + 1);
        }
      }

      if (player && Number.isFinite(player.x) && Number.isFinite(player.y)) {
        const pRad = Number.isFinite(player.radius) ? player.radius : playerRadius;
        const pSdf = getSDF(player.x, player.y);
        if (pSdf < 0) playerInWalls++;

        if (prevPlayerX !== null && prevPlayerY !== null) {
          const moved = dist2D(player.x, player.y, prevPlayerX, prevPlayerY);
          if (moved > 0.25) {
            playerMoveTicks++;
            if (pSdf <= pRad * 1.25 || player.wallSliding === true) {
              playerSlideTicks++;
            }
          }
        }
        prevPlayerX = player.x;
        prevPlayerY = player.y;

        if (playerTrail.length === 0 || dist2D(player.x, player.y, playerTrail[playerTrail.length - 1].x, playerTrail[playerTrail.length - 1].y) >= cellSize * 0.8) {
          playerTrail.push({ x: player.x, y: player.y });
          if (playerTrail.length > 600) playerTrail.shift();
        }

        const inPeakRings = ringIndex === null || (ringIndex >= 3 && ringIndex <= 6);
        if (inPeakRings) {
          localRadiusSum += Math.max(0, pSdf);
          localRadiusSamples++;
          if (_estimateCornerTrap(player.x, player.y, enemies)) {
            cornerTrapEvents++;
          }
        }

        if (ringIndex === 3 && exploredAtRing3 === null) {
          exploredAtRing3 = +getExplorationRatio().toFixed(4);
        }
        if (ringIndex === 6 && exploredAtRing6 === null) {
          exploredAtRing6 = +getExplorationRatio().toFixed(4);
        }
      }

      latestCellDensity.clear();
      latestStuckEnemies = [];
      const activeIds = new Set();
      const sectorBuckets = new Set();

      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
        const eid = e.id !== undefined ? e.id : i;
        activeIds.add(eid);

        const eRad = Number.isFinite(e.radius) ? e.radius : defaultEnemyRadius;
        const eSpd = Number.isFinite(e.speed) ? e.speed : defaultEnemySpeed;
        const eSdf = getSDF(e.x, e.y);
        if (eSdf < 0) enemiesInWalls++;

        const gx = clamp(Math.floor(e.x / cellSize), 0, cols - 1);
        const gy = clamp(Math.floor(e.y / cellSize), 0, rows - 1);
        const cIdx = gy * cols + gx;
        const cCount = (latestCellDensity.get(cIdx) || 0) + 1;
        latestCellDensity.set(cIdx, cCount);
        if (cCount > chokepointPeakDensity) chokepointPeakDensity = cCount;
        presenceHeat.set(cIdx, (presenceHeat.get(cIdx) || 0) + 1);

        const distToPlayer = player && Number.isFinite(player.x) && Number.isFinite(player.y)
          ? dist2D(e.x, e.y, player.x, player.y)
          : Infinity;

        if (player && distToPlayer < 560) {
          const ang = Math.atan2(e.y - player.y, e.x - player.x);
          const sector = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 6) % 6;
          sectorBuckets.add(sector);
        }

        let tr = enemyTrack.get(eid);
        if (!tr) {
          tr = { winStartX: e.x, winStartY: e.y, winStartSec: elapsedSec, stuckSec: 0, lastStuck: false, x: e.x, y: e.y, role: e.role || "enemy" };
          enemyTrack.set(eid, tr);
        }
        tr.x = e.x;
        tr.y = e.y;
        tr.role = e.role || tr.role;
        if (_isIntentionalStationary(e)) {
          ignoredStationarySamples++;
          tr.winStartX = e.x;
          tr.winStartY = e.y;
          tr.winStartSec = elapsedSec;
          tr.stuckSec = 0;
          tr.lastStuck = false;
        } else {
          const winElapsed = elapsedSec - tr.winStartSec;
          if (winElapsed >= snagWindowSec) {
            totalEnemyChecks++;
            const netDisp = dist2D(e.x, e.y, tr.winStartX, tr.winStartY);
            const expected = eSpd * winElapsed;
            const isStuck = distToPlayer > meleeRange && expected > 4 && netDisp < expected * 0.15;
            if (isStuck) {
              totalStuckChecks++;
              tr.stuckSec += winElapsed;
              if (tr.stuckSec > maxStuckDurationSec) maxStuckDurationSec = tr.stuckSec;
              tr.lastStuck = true;
              const hKey = gx + "," + gy;
              const prevH = snagHotspotMap.get(hKey);
              const wn = getWallNormal(e.x, e.y);
              if (prevH) {
                prevH.count++;
              } else {
                snagHotspotMap.set(hKey, {
                  x: Math.round((gx + 0.5) * cellSize),
                  y: Math.round((gy + 0.5) * cellSize),
                  gx,
                  gy,
                  role: tr.role,
                  count: 1,
                  wallNormal: { x: +wn.x.toFixed(2), y: +wn.y.toFixed(2) },
                });
              }
            } else {
              tr.stuckSec = 0;
              tr.lastStuck = false;
            }
            tr.winStartX = e.x;
            tr.winStartY = e.y;
            tr.winStartSec = elapsedSec;
          }
          if (tr.lastStuck) {
            latestStuckEnemies.push({ id: eid, x: e.x, y: e.y, radius: eRad, role: tr.role, stuckSec: +tr.stuckSec.toFixed(2) });
          }
        }
      }

      for (const id of enemyTrack.keys()) {
        if (!activeIds.has(id)) enemyTrack.delete(id);
      }

      if (player && enemies.length >= 3) {
        combatFlankSamples++;
        if (sectorBuckets.size >= 2) multiCorridorFlankHits++;
      }
    }

    function getLiveSnapshot() {
      const topSnags = Array.from(snagHotspotMap.values()).sort((a, b) => b.count - a.count).slice(0, 12);
      const stuckRatio = totalEnemyChecks > 0 ? totalStuckChecks / totalEnemyChecks : lastStuckRatio;
      const wallSlideRatio = playerMoveTicks > 0 ? playerSlideTicks / playerMoveTicks : 0;
      const totalSpawns = spawnLog.length > 0 ? spawnLog.length : spawnRequests;
      const fallbacks = spawnLog.length > 0 ? spawnLog.filter((s) => s.status === "fallback" || s.status === "rejected").length : spawnFallbackCount;
      const spawnFallbackRate = totalSpawns > 0 ? fallbacks / totalSpawns : 0;
      const poisCollected = built.pois.filter((p) => p.collected).length;

      return {
        exploredRatio: +getExplorationRatio().toFixed(4),
        enemiesInWalls,
        playerInWalls,
        stuckEnemyRatio: +stuckRatio.toFixed(4),
        flowRebuildsPerSec: _getFlowRebuildsPerSec(),
        spawnFallbackRate: +spawnFallbackRate.toFixed(4),
        chokepointPeakDensity,
        wallSlideRatio: +wallSlideRatio.toFixed(4),
        poisCollected,
        poisTotal: built.pois.length,
        ignoredStationarySamples,
        latestStuckEnemies: latestStuckEnemies.slice(),
        topSnagHotspots: topSnags,
        latestCellDensity,
      };
    }

    function getReport() {
      const startGx = clamp(Math.floor(built.start.x / cellSize), 0, cols - 1);
      const startGy = clamp(Math.floor(built.start.y / cellSize), 0, rows - 1);
      const bossGx = clamp(Math.floor(built.bossDen.x / cellSize), 0, cols - 1);
      const bossGy = clamp(Math.floor(built.bossDen.y / cellSize), 0, rows - 1);
      const ff = floodFillComponent(grid, cols, rows, startGx, startGy);
      const bossDenReachable = Boolean(ff.visited[bossGy * cols + bossGx]);

      const stuckEnemyRatio = totalEnemyChecks > 0 ? +(totalStuckChecks / totalEnemyChecks).toFixed(4) : 0;
      const wallSlideRatio = playerMoveTicks > 0 ? +(playerSlideTicks / playerMoveTicks).toFixed(4) : 0;
      const multiCorridorFlankScore = combatFlankSamples > 0 ? +(multiCorridorFlankHits / combatFlankSamples).toFixed(4) : 1;
      const avgLocalWalkableRadius = localRadiusSamples > 0 ? +(localRadiusSum / localRadiusSamples).toFixed(1) : +getSDF(built.start.x, built.start.y).toFixed(1);
      const totalSpawns = spawnLog.length > 0 ? spawnLog.length : spawnRequests;
      const fallbacks = spawnLog.length > 0
        ? spawnLog.filter((s) => s.status === "fallback" || s.status === "rejected").length
        : spawnFallbackCount;
      const offscreenSpawns = spawnLog.filter((s) => !s.inViewport).length;
      const spawnFallbackRate = totalSpawns > 0 ? +(fallbacks / totalSpawns).toFixed(4) : 0;
      const offscreenSpawnRatio = spawnLog.length > 0 ? +(offscreenSpawns / spawnLog.length).toFixed(4) : 1;
      const shortcutGainRatio = barBreaks.length > 0
        ? +(barBreaks.reduce((acc, b) => acc + (b.shortcutGainRatio || 0), 0) / barBreaks.length).toFixed(4)
        : 0;
      const topSnagHotspots = Array.from(snagHotspotMap.values()).sort((a, b) => b.count - a.count).slice(0, 5);
      const poisCollected = built.pois.filter((p) => p.collected).length;
      const totalWallClips = Math.max(wallSpawnClips, analyzerWallSpawnClips);

      const metrics = {
        // 1. Hard Geometry Safety
        enemiesInWalls,
        playerInWalls,
        wallSpawnClips: totalWallClips,
        // 2. Navigation & Snag Feel
        stuckEnemyRatio,
        maxStuckDurationSec: +maxStuckDurationSec.toFixed(2),
        wallSlideRatio,
        topSnagHotspots,
        antiSnagRescues,
        ignoredStationarySamples,
        // 3. Jaquaying & Shortcut Effectiveness
        multiCorridorFlankScore,
        shortcutGainRatio,
        barricadeBreaks: barBreaks.slice(),
        // 4. Chokepoint Fairness & Kiting Room
        avgLocalWalkableRadius,
        chokepointPeakDensity,
        cornerTrapEvents,
        // 5. Exploration & POI Pacing
        timeToFirstPOI,
        exploredAtRing3,
        exploredAtRing6,
        exploredRatio: +getExplorationRatio().toFixed(4),
        bossDenReachable,
        guidancePingTriggers: Math.max(guidancePingsSeen, guidancePingCount),
        poisCollected,
        poisTotal: built.pois.length,
        // 6. Spawn Distribution Fairness
        spawnFallbackRate,
        offscreenSpawnRatio,
        spawnDistanceHistogram: Object.assign({}, distHist),
        // Meta
        samples: sampleCount,
        elapsedSec: +lastElapsedSec.toFixed(2),
      };

      const findings = [];
      let hasFail = false;
      let hasWarn = false;

      const addFinding = (severity, code, message, location = null) => {
        if (severity === "FAIL") hasFail = true;
        else if (severity === "WARN") hasWarn = true;
        const fObj = { severity, code, message };
        if (location) fObj.location = location;
        findings.push(fObj);
      };

      if (enemiesInWalls > 0) addFinding("FAIL", "ENEMIES_IN_WALLS", enemiesInWalls + " enemy samples detected inside solid walls.");
      if (playerInWalls > 0) addFinding("FAIL", "PLAYER_IN_WALLS", playerInWalls + " player samples detected inside solid walls.");
      if (totalWallClips > 0) addFinding("FAIL", "WALL_SPAWN_CLIPS", totalWallClips + " spawn points clipped into walls.");
      if (!bossDenReachable) addFinding("FAIL", "BOSS_DEN_UNREACHABLE", "Boss Den is unreachable from Start.");

      if (stuckEnemyRatio >= thresholds.stuckEnemyRatioFail) {
        addFinding("FAIL", "HIGH_STUCK_RATIO", "Stuck enemy ratio " + (stuckEnemyRatio * 100).toFixed(1) + "% exceeds fail threshold.", topSnagHotspots[0] || null);
      } else if (stuckEnemyRatio >= thresholds.stuckEnemyRatioWarn) {
        addFinding("WARN", "ELEVATED_STUCK_RATIO", "Stuck enemy ratio " + (stuckEnemyRatio * 100).toFixed(1) + "% exceeds 2% target.", topSnagHotspots[0] || null);
      }
      if (maxStuckDurationSec >= thresholds.maxStuckDurationWarnSec) {
        addFinding("WARN", "LONG_STUCK_DURATION", "Max enemy stuck duration " + maxStuckDurationSec.toFixed(1) + "s.", topSnagHotspots[0] || null);
      }
      if (wallSlideRatio >= thresholds.wallSlideRatioFail) {
        addFinding("FAIL", "EXCESSIVE_WALL_SLIDE", "Player wall-slide ratio " + (wallSlideRatio * 100).toFixed(1) + "% indicates cramped corridors.");
      } else if (wallSlideRatio >= thresholds.wallSlideRatioWarn) {
        addFinding("WARN", "HIGH_WALL_SLIDE", "Player wall-slide ratio " + (wallSlideRatio * 100).toFixed(1) + "% is elevated.");
      }
      if (spawnFallbackRate >= thresholds.spawnFallbackRateFail) {
        addFinding("FAIL", "HIGH_SPAWN_FALLBACK", "Spawn fallback rate " + (spawnFallbackRate * 100).toFixed(1) + "% is too high.");
      } else if (spawnFallbackRate >= thresholds.spawnFallbackRateWarn) {
        addFinding("WARN", "ELEVATED_SPAWN_FALLBACK", "Spawn fallback rate " + (spawnFallbackRate * 100).toFixed(1) + "% is elevated.");
      }
      if (localRadiusSamples > 0 && avgLocalWalkableRadius < thresholds.minLocalWalkableRadiusWarn) {
        addFinding("WARN", "TIGHT_KITING_SPACE", "Average local walkable radius " + avgLocalWalkableRadius + "px is tight.");
      }
      if (combatFlankSamples >= 10 && multiCorridorFlankScore < thresholds.minFlankScoreWarn) {
        addFinding("WARN", "LOW_FLANK_VARIETY", "Multi-corridor flank score " + (multiCorridorFlankScore * 100).toFixed(0) + "% suggests single-file funneling.");
      }
      if (cornerTrapEvents >= thresholds.cornerTrapFail) {
        addFinding("FAIL", "FREQUENT_CORNER_TRAPS", cornerTrapEvents + " corner-trap events (<60 deg escape arc) detected.");
      } else if (cornerTrapEvents >= thresholds.cornerTrapWarn) {
        addFinding("WARN", "CORNER_TRAP_RISK", cornerTrapEvents + " corner-trap events detected.");
      }

      const grade = hasFail ? "FAIL" : hasWarn ? "WARN" : "PASS";
      const ok = !hasFail;
      const summaryLine =
        "MAP-ANALYSIS " + grade +
        " | preset=" + presetName +
        " seed=" + built.seed +
        " | wallClips=" + (enemiesInWalls + playerInWalls + totalWallClips) +
        " | stuck=" + (stuckEnemyRatio * 100).toFixed(1) + "%" +
        " | slide=" + (wallSlideRatio * 100).toFixed(1) + "%" +
        " | flank=" + (multiCorridorFlankScore * 100).toFixed(0) + "%" +
        " | fallback=" + (spawnFallbackRate * 100).toFixed(1) + "%" +
        " | explored=" + Math.round(metrics.exploredRatio * 100) + "%" +
        " | findings=" + findings.length;

      return { ok, grade, summaryLine, metrics, thresholds, findings };
    }

    function renderSummaryHeatmap(ctxOrCanvas, hmOpts = {}) {
      if (!ctxOrCanvas) return { ok: false, reason: "no_ctx" };
      const ctx = typeof ctxOrCanvas.getContext === "function" ? ctxOrCanvas.getContext("2d") : ctxOrCanvas;
      if (!ctx || typeof ctx.fillRect !== "function") return { ok: false, reason: "invalid_ctx" };
      const outW = Number.isFinite(hmOpts.width) ? hmOpts.width : (ctx.canvas && ctx.canvas.width ? ctx.canvas.width : 400);
      const outH = Number.isFinite(hmOpts.height) ? hmOpts.height : (ctx.canvas && ctx.canvas.height ? ctx.canvas.height : 320);
      const legendH = hmOpts.showLegend === false ? 0 : 24;
      const mapH = Math.max(40, outH - legendH);
      const sx = outW / width;
      const sy = mapH / height;

      ctx.save();
      ctx.fillStyle = "#0b0d12";
      ctx.fillRect(0, 0, outW, outH);

      // 1. Walkable cells + explored tint
      const cw = Math.max(1, cellSize * sx + 0.5);
      const ch = Math.max(1, cellSize * sy + 0.5);
      for (let gy = 0; gy < rows; gy++) {
        const rowOff = gy * cols;
        for (let gx = 0; gx < cols; gx++) {
          const idx = rowOff + gx;
          if (grid[idx] !== 1) continue;
          ctx.fillStyle = fogGrid[idx] === 1 ? "#334155" : "#1e293b";
          ctx.fillRect(gx * cellSize * sx, gy * cellSize * sy, cw, ch);
        }
      }

      // 2. Enemy presence / death heat
      let maxHeat = 1;
      for (const v of presenceHeat.values()) if (v > maxHeat) maxHeat = v;
      for (const [idx, v] of presenceHeat.entries()) {
        const gx = idx % cols;
        const gy = (idx - gx) / cols;
        const a = clamp((v / maxHeat) * 0.65, 0.1, 0.65);
        ctx.fillStyle = "rgba(249, 115, 22, " + a.toFixed(2) + ")";
        ctx.fillRect(gx * cellSize * sx, gy * cellSize * sy, cw, ch);
      }
      for (const [idx] of deathHeat.entries()) {
        const gx = idx % cols;
        const gy = (idx - gx) / cols;
        ctx.fillStyle = "rgba(239, 68, 68, 0.78)";
        ctx.fillRect(gx * cellSize * sx, gy * cellSize * sy, cw, ch);
      }

      // 3. Player trail polyline
      if (playerTrail.length >= 2 && typeof ctx.beginPath === "function") {
        ctx.beginPath();
        ctx.moveTo(playerTrail[0].x * sx, playerTrail[0].y * sy);
        for (let i = 1; i < playerTrail.length; i++) {
          ctx.lineTo(playerTrail[i].x * sx, playerTrail[i].y * sy);
        }
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // 4. POIs & Boss Den
      for (const poi of built.pois) {
        ctx.fillStyle = poi.collected ? "#22c55e" : poi.lightColor;
        ctx.fillRect(poi.x * sx - 3, poi.y * sy - 3, 6, 6);
      }

      // 5. Snag hotspots
      for (const hs of snagHotspotMap.values()) {
        ctx.fillStyle = "#ef4444";
        ctx.fillRect(hs.x * sx - 4, hs.y * sy - 4, 8, 8);
      }

      // 6. Legend bar
      if (legendH > 0) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
        ctx.fillRect(0, mapH, outW, legendH);
        if (typeof ctx.fillText === "function") {
          ctx.fillStyle = "#e2e8f0";
          ctx.font = "10px monospace";
          ctx.fillText(
            "Trail:Cyan  Heat:Orange  Snags:Red  POIs:Gold  Explored:" + Math.round(getExplorationRatio() * 100) + "%",
            6,
            mapH + 15
          );
        }
      }
      ctx.restore();
      return { ok: true, width: outW, height: outH, trailPoints: playerTrail.length, snagHotspots: snagHotspotMap.size };
    }

    function reset() {
      sampleCount = 0;
      ignoredStationarySamples = 0;
      enemiesInWalls = 0;
      playerInWalls = 0;
      analyzerWallSpawnClips = 0;
      playerMoveTicks = 0;
      playerSlideTicks = 0;
      totalEnemyChecks = 0;
      totalStuckChecks = 0;
      maxStuckDurationSec = 0;
      chokepointPeakDensity = 0;
      combatFlankSamples = 0;
      multiCorridorFlankHits = 0;
      localRadiusSum = 0;
      localRadiusSamples = 0;
      cornerTrapEvents = 0;
      timeToFirstPOI = null;
      exploredAtRing3 = null;
      exploredAtRing6 = null;
      guidancePingsSeen = 0;
      lastElapsedSec = 0;
      prevPlayerX = null;
      prevPlayerY = null;
      enemyTrack.clear();
      snagHotspotMap.clear();
      playerTrail.length = 0;
      deathHeat.clear();
      presenceHeat.clear();
      latestCellDensity.clear();
      latestStuckEnemies = [];
      spawnLog.length = 0;
      barBreaks.length = 0;
      distHist.near_0_300 = 0;
      distHist.mid_300_600 = 0;
      distHist.far_600_900 = 0;
      distHist.veryFar_900p = 0;
    }

    const analyzerApi = {
      sample,
      getReport,
      getLiveSnapshot,
      renderSummaryHeatmap,
      reset,
      _onSpawn,
      _onBarricadeBroken,
      _onPoiCollected,
      _onGuidancePing,
    };
    attachedAnalyzer = analyzerApi;
    return analyzerApi;
  }

  // ---- Visual Bot-Sight Map Overlay (v1.1: 7 toggleable layers) ----
  function drawDebugOverlay(ctx, camera = null, debugOpts = {}) {
    if (!ctx) return { layersDrawn: [], drawnOps: 0 };
    const o = debugOpts && typeof debugOpts === "object" ? debugOpts : {};
    const layers = Object.assign(
      { flow: true, sdf: true, snags: true, spawns: true, density: true, pois: true, hud: true },
      o.layers && typeof o.layers === "object" ? o.layers : {}
    );
    const analyzer = o.analyzer || attachedAnalyzer;
    const live = analyzer && typeof analyzer.getLiveSnapshot === "function" ? analyzer.getLiveSnapshot() : null;
    const enemies = Array.isArray(o.enemies) ? o.enemies : [];
    const player = o.player || { x: lastFlowPlayerX, y: lastFlowPlayerY };
    const playerRadius = Number.isFinite(o.playerRadius) ? o.playerRadius : 18;
    const bossRadius = Number.isFinite(o.bossRadius) ? o.bossRadius : 36;
    const flowStride = Number.isFinite(o.flowStride) && o.flowStride >= 1 ? Math.floor(o.flowStride) : 2;
    const viewport = o.viewport || null;

    // v1.1 patch: camera origin ("topLeft" default keeps { x, y, w, h } callers unchanged; "center" = E.camera-style centre)
    const cam = camera && typeof camera === "object" ? camera : null;
    const viewW = cam && Number.isFinite(cam.w) ? cam.w : cam && Number.isFinite(cam.viewW) ? cam.viewW : (ctx.canvas ? ctx.canvas.width : width);
    const viewH = cam && Number.isFinite(cam.h) ? cam.h : cam && Number.isFinite(cam.viewH) ? cam.viewH : (ctx.canvas ? ctx.canvas.height : height);
    const originRaw = typeof o.cameraOrigin === "string" ? o.cameraOrigin : cam && typeof cam.origin === "string" ? cam.origin : "topLeft";
    const cameraOrigin = originRaw === "center" ? "center" : "topLeft";
    const camRawX = cam && Number.isFinite(cam.x) ? cam.x : 0;
    const camRawY = cam && Number.isFinite(cam.y) ? cam.y : 0;
    const camX = cameraOrigin === "center" ? camRawX - viewW / 2 : camRawX;
    const camY = cameraOrigin === "center" ? camRawY - viewH / 2 : camRawY;
    // worldSpace:true (default) = ctx is already in world space. worldSpace:false = ctx is in screen space,
    // so translate the 6 world layers by (-camX, -camY) and draw the HUD strip back in screen space.
    const screenSpace = o.worldSpace === false;

    const minGx = clamp(Math.floor(camX / cellSize) - 1, 0, cols - 1);
    const maxGx = clamp(Math.ceil((camX + viewW) / cellSize) + 1, 0, cols - 1);
    const minGy = clamp(Math.floor(camY / cellSize) - 1, 0, rows - 1);
    const maxGy = clamp(Math.ceil((camY + viewH) / cellSize) + 1, 0, rows - 1);

    const layersDrawn = [];
    let drawnOps = 0;

    ctx.save();
    if (screenSpace && typeof ctx.translate === "function") ctx.translate(-camX, -camY);

    // Layer 1: SDF Clearance / Pinch-Point Heatmap
    if (layers.sdf) {
      layersDrawn.push("sdf");
      const warnThresh = Math.max(playerRadius * 2.2, 40);
      const dangerThresh = Math.max(playerRadius * 1.5, Math.min(bossRadius * 2.5, warnThresh * 0.72));
      for (let gy = minGy; gy <= maxGy; gy++) {
        const wy = gy * cellSize;
        const rowOff = gy * cols;
        for (let gx = minGx; gx <= maxGx; gx++) {
          const idx = rowOff + gx;
          if (grid[idx] !== 1) continue;
          const d = sdfGrid[idx];
          if (d < dangerThresh) {
            ctx.fillStyle = "rgba(239, 68, 68, 0.28)";
            ctx.fillRect(gx * cellSize, wy, cellSize, cellSize);
            drawnOps++;
          } else if (d < warnThresh) {
            ctx.fillStyle = "rgba(245, 158, 11, 0.18)";
            ctx.fillRect(gx * cellSize, wy, cellSize, cellSize);
            drawnOps++;
          }
        }
      }
    }

    // Layer 2: Chokepoint & Corridor Saturation Overlay
    if (layers.density) {
      layersDrawn.push("density");
      const cellCounts = new Map();
      if (enemies.length > 0) {
        for (const e of enemies) {
          if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
          const gx = clamp(Math.floor(e.x / cellSize), 0, cols - 1);
          const gy = clamp(Math.floor(e.y / cellSize), 0, rows - 1);
          const idx = gy * cols + gx;
          cellCounts.set(idx, (cellCounts.get(idx) || 0) + 1);
        }
      } else if (live && live.latestCellDensity) {
        for (const [k, v] of live.latestCellDensity.entries()) cellCounts.set(k, v);
      }
      for (const [idx, cnt] of cellCounts.entries()) {
        if (cnt < 2) continue;
        const gx = idx % cols;
        const gy = (idx - gx) / cols;
        if (gx < minGx || gx > maxGx || gy < minGy || gy > maxGy) continue;
        const alpha = clamp(0.18 + cnt * 0.09, 0.2, 0.65);
        ctx.fillStyle = cnt >= 4 ? "rgba(220, 38, 38, " + alpha.toFixed(2) + ")" : "rgba(249, 115, 22, " + alpha.toFixed(2) + ")";
        ctx.fillRect(gx * cellSize, gy * cellSize, cellSize, cellSize);
        drawnOps++;
      }
    }

    // Layer 3: Live Flow-Field Vector Grid
    if (layers.flow && lastFlowGx >= 0) {
      layersDrawn.push("flow");
      const arrowLen = cellSize * 0.42;
      ctx.lineWidth = 1.5;
      for (let gy = minGy; gy <= maxGy; gy += flowStride) {
        const wy = (gy + 0.5) * cellSize;
        const rowOff = gy * cols;
        for (let gx = minGx; gx <= maxGx; gx += flowStride) {
          const idx = rowOff + gx;
          if (grid[idx] !== 1) continue;
          const dCost = integration[idx];
          if (dCost >= FLOW_INF) continue;
          const fx = flowX[idx];
          const fy = flowY[idx];
          if (fx === 0 && fy === 0) continue;
          const wx = (gx + 0.5) * cellSize;
          const t = clamp(dCost / 900, 0, 1);
          ctx.strokeStyle = t < 0.35 ? "#22d3ee" : t < 0.7 ? "#facc15" : "#e879f9";
          ctx.beginPath();
          ctx.moveTo(wx, wy);
          ctx.lineTo(wx + fx * arrowLen, wy + fy * arrowLen);
          ctx.stroke();
          drawnOps++;
        }
      }
    }

    // Layer 4: POI & Barricade Telemetry
    if (layers.pois) {
      layersDrawn.push("pois");
      for (const poi of built.pois) {
        if (poi.x + 80 < camX || poi.x - 80 > camX + viewW || poi.y + 80 < camY || poi.y - 80 > camY + viewH) continue;
        ctx.beginPath();
        ctx.arc(poi.x, poi.y, poi.radius, 0, Math.PI * 2);
        ctx.strokeStyle = poi.collected ? "#22c55e" : poi.lightColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        drawnOps++;
        if (typeof ctx.fillText === "function") {
          const pd = player ? Math.round(_shortestPathDist(player.x, player.y, poi.x, poi.y)) : 0;
          ctx.fillStyle = "#e2e8f0";
          ctx.font = "10px monospace";
          ctx.fillText(poi.label + " (" + (Number.isFinite(pd) ? pd + "px" : "n/a") + ")", poi.x - 36, poi.y - poi.radius - 6);
          drawnOps++;
        }
      }
      for (const bar of built.barricades) {
        if (bar.x + 80 < camX || bar.x - 80 > camX + viewW || bar.y + 80 < camY || bar.y - 80 > camY + viewH) continue;
        ctx.strokeStyle = bar.broken ? "#4ade80" : "#f59e0b";
        ctx.lineWidth = 2;
        if (typeof ctx.strokeRect === "function") {
          ctx.strokeRect(bar.x - 24, bar.y - 24, 48, 48);
          drawnOps++;
        }
        if (typeof ctx.fillText === "function") {
          const txt = bar.broken
            ? "OPEN (-" + (bar.pathSaved || 0) + "px)"
            : "BARRICADE HP:" + bar.hp;
          ctx.fillStyle = bar.broken ? "#86efac" : "#fde047";
          ctx.font = "10px monospace";
          ctx.fillText(txt, bar.x - 32, bar.y - 28);
          drawnOps++;
        }
      }
    }

    // Layer 5: Spawn-Point Inspector
    if (layers.spawns) {
      layersDrawn.push("spawns");
      if (viewport && typeof ctx.strokeRect === "function") {
        ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(viewport.x, viewport.y, viewport.w, viewport.h);
        drawnOps++;
      }
      for (let i = 0; i < recentSpawns.length; i++) {
        const sp = recentSpawns[i];
        if (sp.x < camX - 40 || sp.x > camX + viewW + 40 || sp.y < camY - 40 || sp.y > camY + viewH + 40) continue;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = sp.status === "accepted" ? "#22c55e" : sp.status === "pushed" ? "#facc15" : "#ef4444";
        ctx.fill();
        drawnOps++;
      }
    }

    // Layer 6: Live Enemy Snag & Stuck Tracker
    if (layers.snags) {
      layersDrawn.push("snags");
      const stuckList = live && Array.isArray(live.latestStuckEnemies) ? live.latestStuckEnemies : [];
      for (const se of stuckList) {
        ctx.beginPath();
        ctx.arc(se.x, se.y, (se.radius || 18) + 8, 0, Math.PI * 2);
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        drawnOps++;
      }
      const hotspots = live && Array.isArray(live.topSnagHotspots) ? live.topSnagHotspots : [];
      for (const hs of hotspots) {
        ctx.beginPath();
        ctx.arc(hs.x, hs.y, 12, 0, Math.PI * 2);
        ctx.strokeStyle = "#fb7185";
        ctx.lineWidth = 2;
        ctx.stroke();
        if (typeof ctx.fillText === "function") {
          ctx.fillStyle = "#fecdd3";
          ctx.font = "10px monospace";
          ctx.fillText("SNAG x" + hs.count, hs.x + 14, hs.y + 3);
        }
        drawnOps++;
      }
    }

    // Leave the world-space transform before drawing the screen-space HUD strip
    if (screenSpace) {
      ctx.restore();
      ctx.save();
    }

    // Layer 7: Compact Diagnostic HUD Strip (screen-space placement; default "bottom" stays clear of top XP/HUD bars)
    let hudRect = null;
    if (layers.hud) {
      layersDrawn.push("hud");
      const hudH = Number.isFinite(o.hudHeight) && o.hudHeight > 0 ? o.hudHeight : 24;
      const margin = Number.isFinite(o.hudMargin) && o.hudMargin >= 0 ? o.hudMargin : 8;
      const expPct = Math.round((live ? live.exploredRatio : getExplorationRatio()) * 100);
      const inWall = live ? live.enemiesInWalls : 0;
      const stuckPct = ((live ? live.stuckEnemyRatio : lastStuckRatio) * 100).toFixed(1);
      const flowRate = live ? live.flowRebuildsPerSec : _getFlowRebuildsPerSec();
      const fbPct = ((live ? live.spawnFallbackRate : (spawnRequests > 0 ? spawnFallbackCount / spawnRequests : 0)) * 100).toFixed(1);
      const peakD = live ? live.chokepointPeakDensity : 0;
      const slidePct = ((live ? live.wallSlideRatio : 0) * 100).toFixed(1);
      const poisC = live ? live.poisCollected : built.pois.filter((p) => p.collected).length;
      const hudText =
        "MAP-SIGHT | exp:" + expPct + "%" +
        " | inWall:" + inWall +
        " | stuck:" + stuckPct + "%" +
        " | flow/s:" + flowRate +
        " | spFb:" + fbPct + "%" +
        " | choke:" + peakD +
        " | slide:" + slidePct + "%" +
        " | POIs:" + poisC + "/" + built.pois.length;
      const pos = typeof o.hudPosition === "string" ? o.hudPosition : "bottom";
      const compact = pos === "bottom-left" || pos === "bottom-right" || pos === "top-left" || pos === "top-right";
      let textW = hudText.length * 6.7;
      if (typeof ctx.measureText === "function") {
        try { ctx.font = "11px monospace"; const m = ctx.measureText(hudText); if (m && Number.isFinite(m.width)) textW = m.width; } catch (_) {}
      }
      const stripW = compact ? Math.min(viewW, Math.ceil(textW) + 16) : viewW;
      let sx;
      let sy;
      if (pos === "top" || pos === "top-left" || pos === "top-right") sy = pos === "top" ? 0 : margin;
      else sy = viewH - hudH - margin;
      if (pos === "bottom-right" || pos === "top-right") sx = viewW - stripW - margin;
      else if (pos === "bottom-left" || pos === "top-left") sx = margin;
      else sx = 0;
      if (Number.isFinite(o.hudX)) sx = o.hudX;
      if (Number.isFinite(o.hudY)) sy = o.hudY;
      // In world space the screen origin sits at (camX, camY); in screen space it is (0, 0).
      const ox = screenSpace ? 0 : camX;
      const oy = screenSpace ? 0 : camY;
      hudRect = { x: sx + ox, y: sy + oy, w: stripW, h: hudH, position: pos, screenX: sx, screenY: sy };
      ctx.fillStyle = "rgba(10, 14, 22, 0.82)";
      ctx.fillRect(hudRect.x, hudRect.y, stripW, hudH);
      drawnOps++;
      if (typeof ctx.fillText === "function") {
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "11px monospace";
        ctx.fillText(hudText, hudRect.x + 8, hudRect.y + Math.round(hudH * 0.66));
        drawnOps++;
      }
    }

    ctx.restore();
    return { layersDrawn, drawnOps, cameraOrigin, worldSpace: !screenSpace, viewX: camX, viewY: camY, viewW, viewH, hudRect };
  }


  function getDiagnostics() {
    if (attachedAnalyzer && typeof attachedAnalyzer.getReport === "function") {
      return attachedAnalyzer.getReport();
    }
    return {
      ok: wallSpawnClips === 0,
      grade: wallSpawnClips === 0 ? "PASS" : "FAIL",
      summaryLine: "MAP-DIAG | preset=" + presetName + " seed=" + built.seed + " | explored=" + Math.round(getExplorationRatio() * 100) + "% | spawnFallback=" + (spawnRequests > 0 ? ((spawnFallbackCount / spawnRequests) * 100).toFixed(1) : "0.0") + "% | antiSnagRescues=" + antiSnagRescues,
      metrics: Object.assign({}, getStats(), {
        spawnFallbackCount,
        spawnFallbackRate: spawnRequests > 0 ? +(spawnFallbackCount / spawnRequests).toFixed(4) : 0,
        wallSpawnClips,
        flowRebuildsPerSec: _getFlowRebuildsPerSec(),
        antiSnagRescues,
        ignoredStationarySamples: 0,
        guidancePingCount,
        barricadeBreaks: barricadeBreaks.slice(),
      }),
      thresholds: DIAGNOSTIC_THRESHOLDS,
      findings: wallSpawnClips > 0 ? [{ severity: "FAIL", code: "WALL_SPAWN_CLIPS", message: wallSpawnClips + " spawn wall clips." }] : [],
    };
  }

  // Initial reveal around start
  revealFog(built.start.x, built.start.y, 420, 0);

  const mapApi = {
    NAME,
    VERSION,
    STATUS,
    preset: presetName,
    seed: built.seed,
    options: Object.freeze(Object.assign({}, opts)),
    width,
    height,
    cellSize,
    cols,
    rows,
    start: built.start,
    bossDen: built.bossDen,
    chambers: built.chambers,
    edges: built.edges,
    pillars: built.pillars,
    landmarks: built.landmarks,
    pois: built.pois,
    barricades: built.barricades,
    // SDF & Physics
    getSDF,
    getWallNormal,
    isWalkable,
    resolveCircleCollision,
    raycast,
    // Flow Field
    updateFlowField,
    getFlowVector,
    // Spawn Bridge
    resolveSpawnPoint,
    wrapSpawner,
    // Exploration & Rendering
    revealFog,
    getFogState,
    getExplorationRatio,
    getGuidancePings,
    interactPOI,
    breakBarricade,
    drawMap,
    drawMapForeground,
    drawMinimap,
    getRenderCacheStats,
    clearRenderCache,
    drawDebugOverlay,
    getWallSconces,
    getFloorDecals,
    getFloorZones,
    getDoorwayArches,
    getArchitecturalAnchors,
    getRenderData,
    toLevelFormat,
    // Anti-Snag & Diagnostics (v1.1)
    computeEnemyStep,
    createRunAnalyzer,
    getDiagnostics,
    // Telemetry & State
    reportEnemyPositions,
    serialize,
    hydrate,
    getStats,
    // Internal read-only refs for headless verifier
    _internal: { grid, cellTypes, sdfGrid, spines: built.spines },
    _attemptBuilt: true,
  };

  // v1.3: deterministic layout selection for architectural rooms. Try successive topology attempts
  // until the swarm flow-convergence probe (same probe as verifySurvivorsMap) passes, so rare
  // pillar/wall pinches never ship. Organic layouts keep the original first-valid-attempt behavior.
  if (opts.roomStyle !== "organic" && forcedAttempt === null && presetDef.carveStyle !== "organic") {
    const probeOk = (m) => {
      const targetCh = m.chambers.find((ch) => ch.id === "c_mid_c") || m.bossDen;
      const tx = targetCh.anchorX || targetCh.x;
      const ty = targetCh.anchorY || targetCh.y;
      m.updateFlowField(tx, ty, { force: true });
      const enemies = [];
      for (let i = 0; i < 24; i++) {
        const ang = (Math.PI * 2 * i) / 24;
        const rad = 520 + (i % 3) * 180;
        const sp = m.resolveSpawnPoint(tx + Math.cos(ang) * rad, ty + Math.sin(ang) * rad, {
          playerX: tx, playerY: ty, minClearance: 24, minPlayerDist: 320, searchRadius: 650,
        });
        if (sp.ok) enemies.push({ x: sp.x, y: sp.y, startDist: dist2D(sp.x, sp.y, tx, ty) });
      }
      const dt = 1 / 60;
      for (let tick = 0; tick < 180; tick++) {
        for (const e of enemies) {
          const fv = m.getFlowVector(e.x, e.y);
          const res = m.resolveCircleCollision(e.x + fv.x * 140 * dt, e.y + fv.y * 140 * dt, 20);
          e.x = res.x;
          e.y = res.y;
        }
      }
      let s0 = 0, s1 = 0;
      for (const e of enemies) {
        s0 += e.startDist;
        s1 += dist2D(e.x, e.y, tx, ty);
      }
      return enemies.length >= 16 && s1 < s0 * 0.75;
    };
    if (!probeOk(mapApi)) {
      for (let next = built.attemptIndex + 1; next < 24; next++) {
        const candidate = createSurvivorsMap(Object.assign({}, c, { _attemptIndex: next }));
        if (candidate._attemptBuilt && probeOk(candidate)) return candidate;
      }
    }
  }
  return mapApi;
}

// ---- Headless Map Verifier ----
export function verifySurvivorsMap(mapOrOpts = {}) {
  const isMapInstance = mapOrOpts && typeof mapOrOpts.getSDF === "function" && typeof mapOrOpts.getStats === "function";
  const map = isMapInstance ? mapOrOpts : createSurvivorsMap(mapOrOpts);
  const failures = [];
  const checks = {};

  // 1. Reachability: flood fill from Start reaches 100% of chambers, POIs, and Boss Den
  const { grid, spines } = map._internal;
  const startGx = clamp(Math.floor(map.start.x / map.cellSize), 0, map.cols - 1);
  const startGy = clamp(Math.floor(map.start.y / map.cellSize), 0, map.rows - 1);
  const ff = floodFillComponent(grid, map.cols, map.rows, startGx, startGy);
  let unreachableTargets = 0;
  for (const ch of map.chambers) {
    const gx = clamp(Math.floor(ch.anchorX / map.cellSize), 0, map.cols - 1);
    const gy = clamp(Math.floor(ch.anchorY / map.cellSize), 0, map.rows - 1);
    if (!ff.visited[gy * map.cols + gx]) unreachableTargets++;
  }
  for (const poi of map.pois) {
    const gx = clamp(Math.floor(poi.x / map.cellSize), 0, map.cols - 1);
    const gy = clamp(Math.floor(poi.y / map.cellSize), 0, map.rows - 1);
    if (!ff.visited[gy * map.cols + gx]) unreachableTargets++;
  }
  checks.reachability = unreachableTargets === 0 && ff.count > 0;
  if (!checks.reachability) failures.push("reachability: " + unreachableTargets + " unreachable chambers/POIs");

  // 2. Loops >= minLoops
  const stats = map.getStats();
  const minLoops = map.options ? map.options.minLoops : DEFAULT_OPTIONS.minLoops;
  checks.loops = stats.loopCount >= minLoops;
  if (!checks.loops) failures.push("loops: " + stats.loopCount + " < " + minLoops);

  // 3. Clearance at start/boss chambers and walkable anchors
  const chokeWidth = map.options ? map.options.chokeWidth : DEFAULT_OPTIONS.chokeWidth;
  const minRequiredHalf = chokeWidth * 0.35;
  const startSdf = map.getSDF(map.start.x, map.start.y);
  let minAnchorSdf = Infinity;
  for (const ch of map.chambers) {
    const d = map.getSDF(ch.anchorX, ch.anchorY);
    if (d < minAnchorSdf) minAnchorSdf = d;
  }
  for (const poi of map.pois) {
    const d = map.getSDF(poi.x, poi.y);
    if (d < minAnchorSdf) minAnchorSdf = d;
  }
  const minSpineClearance = Number.isFinite(minAnchorSdf) ? minAnchorSdf : startSdf;
  checks.clearance = startSdf >= minRequiredHalf && minAnchorSdf >= 16;
  if (!checks.clearance) {
    failures.push("clearance: startSdf=" + startSdf.toFixed(1) + " (<" + minRequiredHalf.toFixed(1) + ") or minAnchorSdf=" + minAnchorSdf.toFixed(1) + " (<16)");
  }

  // 4. Start-to-Boss distance >= 45% of map width
  const minBossDist = map.width * 0.45;
  checks.startToBossDist = stats.startToBossDist >= minBossDist;
  if (!checks.startToBossDist) failures.push("startToBossDist: " + stats.startToBossDist + " < " + Math.round(minBossDist));

  // 5. Wall-aware spawn safety across 200 deterministic sampled points
  const srng = makeRng(map.seed ^ 0x51a7);
  map.updateFlowField(map.start.x, map.start.y, { force: true });
  let wallClippedSpawns = 0;
  let successfulSpawns = 0;
  for (let i = 0; i < 200; i++) {
    const dx = srng() * map.width;
    const dy = srng() * map.height;
    const res = map.resolveSpawnPoint(dx, dy, {
      playerX: map.start.x,
      playerY: map.start.y,
      minClearance: 24,
      minPlayerDist: 280,
      searchRadius: 600,
    });
    if (res.ok) {
      successfulSpawns++;
      const sdf = map.getSDF(res.x, res.y);
      const flow = map.getFlowVector(res.x, res.y);
      if (sdf < 22 || !flow.reachable) wallClippedSpawns++;
    }
  }
  checks.spawnSafety = wallClippedSpawns === 0 && successfulSpawns >= 150;
  if (!checks.spawnSafety) failures.push("spawnSafety: clipped=" + wallClippedSpawns + ", ok=" + successfulSpawns + "/200");

  // 6. Swarm flow-field convergence (24 simulated enemies over 180 ticks toward player in central chamber)
  const targetCh = map.chambers.find((c) => c.id === "c_mid_c") || map.bossDen;
  const targetX = targetCh.anchorX || targetCh.x;
  const targetY = targetCh.anchorY || targetCh.y;
  map.updateFlowField(targetX, targetY, { force: true });

  const enemies = [];
  for (let i = 0; i < 24; i++) {
    const ang = (Math.PI * 2 * i) / 24;
    const rad = 520 + (i % 3) * 180;
    const sp = map.resolveSpawnPoint(targetX + Math.cos(ang) * rad, targetY + Math.sin(ang) * rad, {
      playerX: targetX,
      playerY: targetY,
      minClearance: 24,
      minPlayerDist: 320,
      searchRadius: 650,
    });
    if (sp.ok) {
      enemies.push({ id: i, x: sp.x, y: sp.y, startDist: dist2D(sp.x, sp.y, targetX, targetY), radius: 20 });
    }
  }
  const dt = 1 / 60;
  const enemySpeed = 140;
  let stuckSamples = 0;
  let sampleCount = 0;
  for (let tick = 0; tick < 240; tick++) {
    for (const e of enemies) {
      const fv = map.getFlowVector(e.x, e.y);
      const nx = e.x + fv.x * enemySpeed * dt;
      const ny = e.y + fv.y * enemySpeed * dt;
      const res = map.resolveCircleCollision(nx, ny, e.radius);
      e.x = res.x;
      e.y = res.y;
    }
    if (tick > 10 && tick % 15 === 0) {
      stuckSamples += map.reportEnemyPositions(enemies, dt * 15, { x: targetX, y: targetY });
      sampleCount++;
    }
  }
  let avgStartDist = 0;
  let avgEndDist = 0;
  for (const e of enemies) {
    avgStartDist += e.startDist;
    avgEndDist += dist2D(e.x, e.y, targetX, targetY);
  }
  if (enemies.length > 0) {
    avgStartDist /= enemies.length;
    avgEndDist /= enemies.length;
  }
  const avgStuck = sampleCount > 0 ? stuckSamples / sampleCount : 0;
  checks.swarmFlowConvergence = enemies.length >= 16 && avgEndDist < avgStartDist * 0.75 && avgStuck <= 0.15;
  if (!checks.swarmFlowConvergence) {
    failures.push("swarmFlowConvergence: start=" + Math.round(avgStartDist) + " end=" + Math.round(avgEndDist) + " stuck=" + avgStuck.toFixed(3));
  }

  // 7. Determinism: regenerating with same options + seed produces identical gridHash and POI positions
  const map2 = createSurvivorsMap(Object.assign({}, map.options, { seed: map.seed }));
  const stats2 = map2.getStats();
  const samePois = map.pois.length === map2.pois.length && map.pois.every((p, idx) => p.x === map2.pois[idx].x && p.y === map2.pois[idx].y);
  checks.determinism = stats.gridHash === stats2.gridHash && samePois;
  if (!checks.determinism) failures.push("determinism: gridHash or POIs diverged on repeat seed");

  return {
    ok: failures.length === 0,
    checks,
    failures,
    summary: {
      preset: stats.preset,
      seed: stats.seed,
      loopCount: stats.loopCount,
      walkableRatio: stats.walkableRatio,
      minSpineClearance: +minSpineClearance.toFixed(1),
      startToBossDist: stats.startToBossDist,
      avgStartDist: Math.round(avgStartDist),
      avgEndDist: Math.round(avgEndDist),
      avgStuckRatio: +avgStuck.toFixed(4),
      gridHash: stats.gridHash,
    },
  };
}


// ---- Multi-Seed Batch Stress-Test (v1.1 Upgrade #3) ----
function _statsOf(arr) {
  if (!arr.length) return { min: 0, median: 0, max: 0 };
  const s = arr.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const med = s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) * 0.5;
  return { min: +s[0].toFixed(3), median: +med.toFixed(3), max: +s[s.length - 1].toFixed(3) };
}

export function benchmarkSurvivorsMapSeeds(preset = "classic-dungeon", seeds = null, opts = {}) {
  let seedList;
  if (Array.isArray(seeds) && seeds.length > 0) {
    seedList = seeds.map((s) => (Number(s) >>> 0) || 1);
  } else {
    const count = Number.isFinite(seeds) && seeds > 0 ? Math.floor(seeds) : 10;
    const base = Number.isFinite(opts.baseSeed) ? opts.baseSeed : 1001;
    seedList = [];
    for (let i = 0; i < count; i++) seedList.push(base + i * 97);
  }

  const results = [];
  const outliers = [];
  const loops = [];
  const walkables = [];
  const bossDists = [];
  const pinches = [];
  let passedSeeds = 0;

  for (const seed of seedList) {
    const m = createSurvivorsMap(Object.assign({}, opts, { preset, seed }));
    const v = verifySurvivorsMap(m);
    const st = m.getStats();
    const rec = {
      seed,
      ok: v.ok,
      loopCount: st.loopCount,
      walkableRatio: st.walkableRatio,
      startToBossDist: st.startToBossDist,
      minPinchClearance: v.summary.minSpineClearance,
      failures: v.failures,
    };
    results.push(rec);
    loops.push(rec.loopCount);
    walkables.push(rec.walkableRatio);
    bossDists.push(rec.startToBossDist);
    pinches.push(rec.minPinchClearance);
    if (v.ok) {
      passedSeeds++;
    } else {
      outliers.push(rec);
    }
  }

  return {
    ok: passedSeeds === seedList.length,
    preset,
    totalSeeds: seedList.length,
    passedSeeds,
    failedSeeds: seedList.length - passedSeeds,
    passRate: +(passedSeeds / Math.max(1, seedList.length)).toFixed(4),
    stats: {
      loopCount: _statsOf(loops),
      walkableRatio: _statsOf(walkables),
      startToBossDist: _statsOf(bossDists),
      minPinchClearance: _statsOf(pinches),
    },
    outliers,
    results,
  };
}

export const SurvivorsMap = Object.freeze({
  NAME,
  VERSION,
  STATUS,
  PRESETS: SURVIVORS_MAP_PRESETS,
  SURVIVORS_MAP_PRESETS,
  DEFAULT_OPTIONS,
  DIAGNOSTIC_THRESHOLDS,
  DEFAULT_PRESET_LABELS,
  DEFAULT_IGNORE_STATES,
  DEFAULT_STATIONARY_ROLES,
  FLOOR_ZONE_STONE,
  FLOOR_ZONE_PERIMETER,
  FLOOR_ZONE_CARPET,
  FLOOR_ZONE_DAIS,
  ROOM_TEMPLATES,
  ROOM_STYLES,
  DEFAULT_LIGHT_SHAFT_COLORS,
  CELL_WALL,
  CELL_FLOOR_CAVERN,
  CELL_FLOOR_STONE,
  CELL_BARRICADE,
  CELL_PILLAR,
  deriveThemePalette,
  createSurvivorsMap,
  verifySurvivorsMap,
  benchmarkSurvivorsMapSeeds,
});

export default SurvivorsMap;
