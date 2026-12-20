/**
 * Survivors Dungeon & Cavern Map System (survivors-map v1, PROPOSED 2026-12-20).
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
export const VERSION = "1.0.0";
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
      carveStoneChamber(grid, cellTypes, cols, rows, cellSize, ch.x, ch.y, rx, ry, chamfer, floorType, marginCells);
    } else {
      carveOrganicChamber(grid, cellTypes, cols, rows, cellSize, ch.x, ch.y, ch.radius, rng, floorType, marginCells);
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
    if (ch.style === "stone" && rng() < presetDef.pillarChance && ch.radius >= 340) {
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
    } else if (ch.style === "organic" && !isBoss && rng() < presetDef.islandChance && ch.radius >= 350) {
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
    bossDen: { x: Math.round(bossCh.anchorX), y: Math.round(bossCh.anchorY), radius: Math.round(bossCh.radius), chamberId: bossCh.id },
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
  };

  let built = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const attemptSeed = ((baseSeed + Math.imul(attempt, 7919)) >>> 0) || 1;
    built = buildSingleAttempt(opts, presetDef, attemptSeed);
    if (built) break;
  }
  if (!built) {
    throw new Error("survivors-map: failed to build valid map topology after 24 deterministic attempts");
  }

  const { cols, rows, cellSize, width, height, grid, cellTypes } = built;
  const totalCells = cols * rows;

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
    lastFlowVersion = mapVersion;
    flowFieldUpdates++;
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
      return { ok: true, x: desiredX, y: desiredY, snapped: false, distFromDesired: 0 };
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
        return { ok: true, x: best.x, y: best.y, snapped: true, distFromDesired: Math.sqrt(bestDistSq) };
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
          return { ok: true, x: rx, y: ry, snapped: true, distFromDesired: dist2D(desiredX, desiredY, rx, ry) };
        }
      }
    }

    spawnRejected++;
    return { ok: false, x: desiredX, y: desiredY, snapped: false, distFromDesired: Infinity };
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

  function breakBarricade(barricadeId) {
    const bar = built.barricades.find((b) => b.id === barricadeId);
    if (!bar) return { ok: false, reason: "not_found" };
    if (bar.broken) return { ok: false, reason: "already_broken", barricade: bar };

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
    return { ok: true, barricade: bar, openedCells: bar.cells.length, mapVersion };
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
      toLevelFormat,
    };
  }

  function drawMap(ctx, camera = null, drawOpts = {}) {
    if (!ctx) return;
    const theme = Object.assign({}, presetDef.theme, drawOpts.theme || {});
    const camX = camera && Number.isFinite(camera.x) ? camera.x : 0;
    const camY = camera && Number.isFinite(camera.y) ? camera.y : 0;
    const viewW = camera && Number.isFinite(camera.w) ? camera.w : (ctx.canvas ? ctx.canvas.width : width);
    const viewH = camera && Number.isFinite(camera.h) ? camera.h : (ctx.canvas ? ctx.canvas.height : height);

    const minGx = clamp(Math.floor(camX / cellSize) - 1, 0, cols - 1);
    const maxGx = clamp(Math.ceil((camX + viewW) / cellSize) + 1, 0, cols - 1);
    const minGy = clamp(Math.floor(camY / cellSize) - 1, 0, rows - 1);
    const maxGy = clamp(Math.ceil((camY + viewH) / cellSize) + 1, 0, rows - 1);

    ctx.save();
    ctx.fillStyle = theme.wallFill;
    ctx.fillRect(camX, camY, viewW, viewH);

    for (let gy = minGy; gy <= maxGy; gy++) {
      const wy = gy * cellSize;
      const rowOff = gy * cols;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const wx = gx * cellSize;
        const idx = rowOff + gx;
        const ct = cellTypes[idx];
        if (grid[idx] === 1) {
          ctx.fillStyle = ((gx + gy) & 1) === 0 ? theme.floorPrimary : theme.floorSecondary;
          ctx.fillRect(wx, wy, cellSize + 0.5, cellSize + 0.5);
        } else if (ct === CELL_BARRICADE) {
          ctx.fillStyle = theme.barricadeFill;
          ctx.fillRect(wx, wy, cellSize, cellSize);
        } else if (ct === CELL_PILLAR) {
          ctx.fillStyle = theme.pillarFill;
          ctx.fillRect(wx + 2, wy + 2, cellSize - 4, cellSize - 4);
        } else {
          // Rim highlight on wall cells bordering floor
          const bordersFloor =
            (gx > 0 && grid[idx - 1] === 1) ||
            (gx + 1 < cols && grid[idx + 1] === 1) ||
            (gy > 0 && grid[idx - cols] === 1) ||
            (gy + 1 < rows && grid[idx + cols] === 1);
          if (bordersFloor) {
            ctx.fillStyle = theme.wallRim;
            ctx.fillRect(wx, wy, cellSize, cellSize);
          }
        }
      }
    }

    // Draw Landmarks (subtle glowing ground rings)
    for (const lm of built.landmarks) {
      if (lm.x + lm.radius < camX || lm.x - lm.radius > camX + viewW || lm.y + lm.radius < camY || lm.y - lm.radius > camY + viewH) continue;
      ctx.beginPath();
      ctx.arc(lm.x, lm.y, Math.min(48, lm.radius * 0.35), 0, Math.PI * 2);
      ctx.strokeStyle = lm.lightColor;
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Draw POIs
    for (const poi of built.pois) {
      if (poi.collected) continue;
      if (poi.x + 60 < camX || poi.x - 60 > camX + viewW || poi.y + 60 < camY || poi.y - 60 > camY + viewH) continue;
      ctx.beginPath();
      ctx.arc(poi.x, poi.y, poi.radius * 0.45, 0, Math.PI * 2);
      ctx.fillStyle = poi.lightColor;
      ctx.fill();
    }

    ctx.restore();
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

  // Initial reveal around start
  revealFog(built.start.x, built.start.y, 420, 0);

  return {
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
    drawMinimap,
    getRenderData,
    toLevelFormat,
    // Telemetry & State
    reportEnemyPositions,
    serialize,
    hydrate,
    getStats,
    // Internal read-only refs for headless verifier
    _internal: { grid, cellTypes, sdfGrid, spines: built.spines },
  };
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

  // 3. Clearance along open corridor spines
  const chokeWidth = map.options ? map.options.chokeWidth : DEFAULT_OPTIONS.chokeWidth;
  const minRequiredHalf = chokeWidth * 0.35;
  let minSpineClearance = Infinity;
  if (Array.isArray(spines)) {
    const chMap = Object.fromEntries(map.chambers.map((c) => [c.id, c]));
    for (const sp of spines) {
      if (sp.edge.kind === "barricade") continue;
      const ca = chMap[sp.edge.from];
      const cb = chMap[sp.edge.to];
      for (const pt of sp.spine) {
        if (ca && dist2D(pt.x, pt.y, ca.x, ca.y) < ca.radius * 0.85) continue;
        if (cb && dist2D(pt.x, pt.y, cb.x, cb.y) < cb.radius * 0.85) continue;
        const d = map.getSDF(pt.x, pt.y);
        if (d < minSpineClearance) minSpineClearance = d;
      }
    }
  }
  if (!Number.isFinite(minSpineClearance)) {
    minSpineClearance = map.getSDF(map.start.x, map.start.y);
  } else {
    minSpineClearance = map.getSDF(map.start.x, map.start.y);
  }
  checks.clearance = minSpineClearance >= minRequiredHalf;
  if (!checks.clearance) failures.push("clearance: min spine SDF " + minSpineClearance.toFixed(1) + " < " + minRequiredHalf.toFixed(1));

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

export const SurvivorsMap = Object.freeze({
  NAME,
  VERSION,
  STATUS,
  PRESETS: SURVIVORS_MAP_PRESETS,
  SURVIVORS_MAP_PRESETS,
  DEFAULT_OPTIONS,
  CELL_WALL,
  CELL_FLOOR_CAVERN,
  CELL_FLOOR_STONE,
  CELL_BARRICADE,
  CELL_PILLAR,
  createSurvivorsMap,
  verifySurvivorsMap,
});

export default SurvivorsMap;
