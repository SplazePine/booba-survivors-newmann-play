// Booba Survivors - Sections 1-3 + Section 4 (incremental) on Newmann Engine Front Door v1.6 (Effects System v2 + Progression v1.1 + Enemy Roles v1 + Swarm Density v1 + Wave Choreography v1) + Bot Sight (PROPOSED, not DONE; only Splaze sets DONE).
// ONE import line brings in the whole engine through the front door ./vendor/newmann.js.
import {
  createEngine, clamp, lerp, dist, norm,
  clearFrame, drawTiledFloor, drawSprite, drawSpriteFrame, drawDecal, drawBar, drawRect, drawArcStroke, drawStrokeRect, drawEllipseStroke, drawScreenFlash, withTransform, nameTag, sortByY,
  breatheScale, drawPopups,
  stepBehaviors, hopBob, chase, orbit, patrol, flashDecay, despawnAfter,
  createPitchChain,
  hitJuice, stepHitJuice, hitTarget, waveSpawner, magneticPickup,
  createSceneManager, createScene, createSave, createUI3,
  modules,
  createProgression,
  createWeaponProgression,
  createRoleController, scaleRoleForPacing, createSpatialGrid, drawTelegraphs,
  createSwarmDirector,
  createChoreographyDirector, DEFAULT_BEAT_SCHEDULE, waveChoreography,
  createSurvivorsMap, verifySurvivorsMap, CELL_BARRICADE, DEFAULT_IGNORE_STATES, DEFAULT_STATIONARY_ROLES,
  // Engine Front Door v1.12 & v1.13: Spatial Grid v1 (hash + object pool), Animation System v1, Combat Mastery v1, UI System v3.1
  createSpatialHashGrid, createPool, DEFAULT_CELL_SIZE,
  animationSystem, combatMastery, uiSystem,
  loadAssets, hashHex,
  // Engine Front Door v1.15: Smart Tile System v1.2.1 (WebGL2 Dual-Grid floor + combat wear + A/B combine bridge)
  loadSmartTilePack, createSmartTileBridge,
  // Engine Front Door v1.16: Sprite Mesh Deformer v1 (Reference Fidelity Lock + Foot-Plant Lock + winding guard + UV inset)
  createMeshGrid, resetMesh, applyJellyBounce, applyBendSway, applyHitRecoil, applySwingFollowThrough,
  clampDisplacement, computeMaxDisplacement, lockFootPlant, measureFootPlant, checkMeshWinding, preventFoldOver,
  drawDeformedSprite, MESH_PRESETS,
} from "./vendor/newmann.js";

const VIEW_W = 960, VIEW_H = 540;
const WORLD_W = 2400, WORLD_H = 2400;
const TILE = 160;
const BORDER = 28;
const HERO_H = 84;
const HERO_SPEED_BASE = 215;
const HERO_ACCEL = 16, HERO_BRAKE = 22;
const EDGE_PAD = 34;
const EDGE_TOP = 124;

const params = new URLSearchParams(location.search);
const SEED = Number(params.get("seed") || 42);
let fastMode = params.get("fast") === "1";
const AUTOSTART = params.get("autostart") === "1";
// Chapter II & III: ?waifu=vespera starts on Vespera, ?waifu=drya starts on Drya (all 3 unlocked from the start); omitted keeps Crimson.
const STAGE_RAW = String(params.get("stage") || "").toLowerCase();
const WAIFU_RAW = String(params.get("waifu") || "").toLowerCase();
const WAIFU_PARAM = WAIFU_RAW === "vespera" || STAGE_RAW === "glacial" || STAGE_RAW === "cloister" ? 1 : (WAIFU_RAW === "drya" ? 2 : 0);
let selectedWaifu = WAIFU_PARAM; // persists across reset() so Title selection carries into the run
function isVespera() { return !!state && state.runWaifu === "vespera"; }
function isDrya() { return !!state && state.runWaifu === "drya"; }
// Stage 2: The Glacial Cloister is Vespera's stage; Stage 3: The Overgrown Conservatory ambient for Drya.
function isCloister() { if (!state) return false; return state.mode === "title" ? state.selectedWaifu === 1 : state.runWaifu === "vespera"; }
function isConservatory() { if (!state) return false; return state.mode === "title" ? state.selectedWaifu === 2 : state.runWaifu === "drya"; }
// Engine Front Door v1.16: Crimson (The Sunken Reliquary / Scarlet Nave) & Vespera (Vespera's Glacial Cloister) run on Survivors Map v1.4 + Smart Tile v1.2.1.
let dungeonAnalyzer = null;
function dungeonEnemyRadius(e) { return e && Number.isFinite(e.r) && e.r > 0 ? e.r : 18; }
let selectedCrimsonStage = (STAGE_RAW === "scarlet_nave" || STAGE_RAW === "nave") ? "scarlet_nave" : "reliquary";
let smartTileOverview = params.get("stoverview") === "1";
const LAYER_RAW = params.get("layer");
// Layer toggle: ?layer=1..3 inspection, ?layer=4 = Layers 1-3 + props + split-budget lighting (abyss hidden),
// default / ?layer=5 = full game (parallax abyss, enemies, combat FX).
let renderLayer = (LAYER_RAW === null || LAYER_RAW === "") ? 5 : clamp(Number(LAYER_RAW) | 0, 1, 5);
const ZOOM_RAW = Number(params.get("zoom") || 1);
const inspectZoom = (Number.isFinite(ZOOM_RAW) && ZOOM_RAW >= 0.15 && ZOOM_RAW <= 2) ? ZOOM_RAW : 1;
function isGlacialCloisterDungeon() { return !!state && state.runWaifu === "vespera" && !!state.dungeonMap; }
function isConservatoryDungeon() { return !!state && state.runWaifu === "drya" && !!state.dungeonMap; }
function isCrimsonDungeon() { return !!state && (state.runWaifu === "crimson" || state.runWaifu === "vespera" || state.runWaifu === "drya") && !!state.dungeonMap; }
function isScarletStageOnly() { return isCrimsonDungeon() && !isGlacialCloisterDungeon() && !isConservatoryDungeon(); }
function isSunkenReliquary() { return !!state && state.runWaifu === "crimson" && !!state.dungeonMap && state.crimsonStage === "reliquary"; }
function isHandcraftedDungeon() { return isSunkenReliquary() || isGlacialCloisterDungeon() || isConservatoryDungeon(); }
function crimsonStageLabel(id) { return (id || selectedCrimsonStage) === "reliquary" ? "THE SUNKEN RELIQUARY" : "THE SCARLET NAVE"; }
function currentStageId() { return isGlacialCloisterDungeon() ? "glacial_cloister" : (isConservatoryDungeon() ? "conservatory" : (isSunkenReliquary() ? "reliquary" : (isCrimsonDungeon() ? "scarlet_nave" : (isDrya() ? "conservatory" : "cloister")))); }

// ---- Engine Front Door v1.15/v1.16: Smart Tile System v1.2.1 (Scarlet Nave + Glacial Cloister + Overgrown Conservatory packs) ----
const SMART_TILE_PACK_URL = "./assets/smart-tile/scarlet_nave";
const GLACIAL_TILE_PACK_URL = "./assets/smart-tile/glacial_cloister";
const CONSERVATORY_TILE_PACK_URL = "./assets/smart-tile/conservatory";
let scarletSmartTilePack = null;
let glacialSmartTilePack = null;
let glacialSmartTileLoadError = null;
let conservatorySmartTilePack = null;
let conservatorySmartTileLoadError = null;
let scarletSmartTileBridge = null;
function activeSmartTilePack() { return isGlacialCloisterDungeon() ? glacialSmartTilePack : (isConservatoryDungeon() ? conservatorySmartTilePack : scarletSmartTilePack); }
function activeDungeonTheme() { return isGlacialCloisterDungeon() ? GLACIAL_CLOISTER_THEME : (isConservatoryDungeon() ? CONSERVATORY_THEME : SCARLET_NAVE_THEME); }

// ---- Engine Front Door v1.16: Sprite Mesh Deformer v1 (hero 12x18, boss 8x12, enemies/props 4x6) ----
const HERO_DEFORM_MESH = createMeshGrid(MESH_PRESETS.hero.cols, MESH_PRESETS.hero.rows);
const BOSS_DEFORM_MESH = createMeshGrid(MESH_PRESETS.boss.cols, MESH_PRESETS.boss.rows);
const ENEMY_DEFORM_MESH = createMeshGrid(MESH_PRESETS.prop.cols, MESH_PRESETS.prop.rows);
const PROP_DEFORM_MESH = createMeshGrid(MESH_PRESETS.prop.cols, MESH_PRESETS.prop.rows);
const BRAZIER_DEFORM_MESH = createMeshGrid(3, 3); // Lean 3x3 grid for wave-responsive braziers
const MONOLITH_DEFORM_MESH = createMeshGrid(4, 4); // Lean 4x4 grid used ONLY when monolith recoilT > 0

const MESH_DEFORM_MAX_ENEMIES_PER_FRAME = 14;
let meshDeformEnemiesThisFrame = 0;
const meshDeformerStats = {
  viewportCulled: 0,
  idleMonolithPlainDraws: 0,
  monolithMeshDraws: 0,
  brazierMeshDraws: 0,
  brazierWaveSwells: 0,
  heroDraws: 0,
  bossDraws: 0,
  enemyDraws: 0,
  propDraws: 0,
  foldedTriangles: 0,
  maxFootDrift: 0,
  maxDisplacement: 0,
  hitRecoils: 0,
  swings: 0,
};
function guardAndRecordMesh(mesh) {
  clampDisplacement(mesh, 0.35);
  lockFootPlant(mesh, { anchorV: 1 });
  const fold = preventFoldOver(mesh);
  if (fold && fold.fixed) lockFootPlant(mesh, { anchorV: 1 });
  const winding = checkMeshWinding(mesh);
  if (winding && winding.folded > 0) meshDeformerStats.foldedTriangles += winding.folded;
  const fp = measureFootPlant(mesh, { anchorV: 1 });
  if (fp && fp.maxDrift > meshDeformerStats.maxFootDrift) meshDeformerStats.maxFootDrift = fp.maxDrift;
  const md = computeMaxDisplacement(mesh);
  if (Number.isFinite(md) && md > meshDeformerStats.maxDisplacement) meshDeformerStats.maxDisplacement = md;
}
// Audio System v1.3: rapid-pickup pitch chain for XP gems
const gemPitchChain = createPitchChain({ windowSec: 0.9, stepSemitones: 1.0, maxSteps: 10 });
// The Smart Tile renderer keeps its 128x128 RGBA8 wear buffer private and stampWear can only add, so the
// slow natural wear fade hooks the buffer at creation: the renderer uploads its zero-initialised wearCpu
// array once with texImage2D(RGBA8, 128, 128); we keep that array reference (the renderer mutates it in
// place) and later decay it + re-upload. vendor/ stays untouched.
const scarletWearCapture = { list: [], clock: 0 };
(function installScarletWearCapture() {
  // The renderer allocates its wear buffer as new Uint8Array(128 * 128 * 4) and later mutates it in place.
  // Keeping references to allocations of exactly that length lets game.js find the buffer without touching
  // vendor/ and without any raw draw / GL reference (engine coverage draw=0).
  if (typeof Uint8Array === "undefined" || Uint8Array.__scarletWearCaptureInstalled) return;
  const Orig = Uint8Array;
  class ScarletTrackedUint8Array extends Orig {
    constructor(...args) {
      super(...args);
      if (args.length === 1 && args[0] === 128 * 128 * 4) scarletWearCapture.list.push({ data: this, born: scarletWearCapture.clock++ });
    }
  }
  Object.defineProperty(ScarletTrackedUint8Array, "__scarletWearCaptureInstalled", { value: true });
  globalThis.Uint8Array = ScarletTrackedUint8Array;
})();
function scarletWearBufferFor(bridge, fromIdx) {
  const gl = bridge && bridge.renderer ? bridge.renderer.gl : null;
  if (!gl) return null;
  // Only allocations made while the renderer was being created are candidates; the wear buffer is the
  // 128x128x4 one. If exactly one candidate appeared in that window, it is the wear buffer.
  const cands = scarletWearCapture.list.slice(fromIdx || 0);
  smartTileWearCandidates = cands.length;
  if (cands.length !== 1) return null;
  return { gl, data: cands[0].data };
}
let scarletSmartTileLoadError = null;
let smartTileDebugMode = clamp(Number(params.get("stdebug") || 0) | 0, 0, 5);
let smartTileWearStamps = 0;
let smartTileLastLightCount = 0;
// Full-utilization pass: 4 tile slots, CA reactivity, layered combat wear, dynamic combat lights.
let smartTileFrostCells = [];      // [{ gx, gy, x, y }] slot 2 frost / seepage pools
let smartTilePillarCells = 0;      // slot 3 intact barricade base cells registered via setPillar
let smartTileCa = { melts: 0, electrified: 0, fireTriggers: 0, shockTriggers: 0, brazierMelts: 0 };
let smartTileWearByKind = {};

function hexToRgb01(hex) {
  const s = String(hex || "#ffffff").replace(/^#/, "");
  if (s.length === 6) {
    const n = parseInt(s, 16);
    if (Number.isFinite(n)) return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  return [1.0, 0.72, 0.45];
}

// Deterministic integer hash (no E.rng use, so seeded gameplay stays identical).
function stHash2(x, y, salt) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(salt | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const ST_CA = Object.freeze({ DRY: 0, ICE: 1, FIRE: 2, WATER: 3, ELECTRIFIED_WATER: 4 });

// Barricade cells from survivors-map are flat grid indices (gy * cols + gx).
function smartTileBarricadeCells(bar, cols, rows, cs) {
  const out = [];
  if (Array.isArray(bar.cells) && bar.cells.length) {
    for (const c of bar.cells) {
      if (typeof c === "number") out.push({ gx: c % cols, gy: Math.floor(c / cols) });
      else if (c && Number.isFinite(c.gx)) out.push({ gx: c.gx | 0, gy: c.gy | 0 });
    }
  } else {
    out.push({ gx: Math.floor(bar.x / cs), gy: Math.floor(bar.y / cs) });
  }
  return out.filter((c) => c.gx >= 0 && c.gy >= 0 && c.gx < cols && c.gy < rows);
}

// Slot 2 (reshape): 4 deliberate large ritual font basins / flooded side-chapels instead of scattered
// procedural pockets. Each basin is a rectangle of plain stone floor, anchored to a landmark area:
// two flank the opening nave bay (east/west of the start dais), two sit in the adjacent side chapels
// (pocket hatchery to the north, the west alcove to the south-west). Placement is validated cell by
// cell (plain stone, walkable, 1-cell margin from carpet / dais / walls / barricades) and shrinks or
// nudges deterministically if the preferred rectangle is blocked.
let smartTileBasins = [];   // [{ id, label, gx0, gy0, w, h, cx, cy, cells: [{gx, gy}] }]
const SCARLET_BASIN_SPECS = Object.freeze([
  { id: "west_north_font", label: "West Chapel North Ritual Font", gx0: 11, gy0: 32, w: 6, h: 4 },
  { id: "west_south_font", label: "West Chapel South Ritual Font", gx0: 7, gy0: 50, w: 6, h: 4 },
  { id: "east_north_font", label: "East Chapel North Ritual Font", gx0: 78, gy0: 22, w: 6, h: 4 },
  { id: "east_south_font", label: "East Chapel South Ritual Font", gx0: 86, gy0: 40, w: 6, h: 4 },
]);
const RELIQUARY_BASIN_SPECS = Object.freeze([
  { id: "west_north_font", label: "West Chapel North Ritual Font", gx0: 14, gy0: 31, w: 6, h: 4 },
  { id: "west_south_font", label: "West Chapel South Ritual Font", gx0: 14, gy0: 46, w: 6, h: 4 },
  { id: "east_north_font", label: "East Chapel North Ritual Font", gx0: 80, gy0: 31, w: 6, h: 4 },
  { id: "east_south_font", label: "East Chapel South Ritual Font", gx0: 80, gy0: 46, w: 6, h: 4 },
]);

// Handcrafted multi-chamber cathedral undercroft for Crimson's showcase stage: The Sunken Reliquary (4000x3200, 100x80 @ 40px).
// Reuses survivors-map's native grid, cellTypes, floorZones, SDF, flow field, barricades, POIs, wall auto-tiling and wall-base AO.

// Layer 2 v2: smooth 1-2 cell stair-step jogs on Crimson stage grids (Scarlet Nave + Sunken Reliquary).
// Mutates the SAME survivors-map grid + cellTypes that physics collision, SDF, Smart Tile and wall rendering all read.
function smoothDungeonStageGrid(dmap) { return smoothCrimsonStageGrid(dmap); }
function smoothCrimsonStageGrid(dmap) {
  if (!dmap || !dmap._internal || !dmap._internal.grid || !dmap._internal.cellTypes) return null;
  const cols = dmap.cols, rows = dmap.rows;
  const grid = dmap._internal.grid;
  const cellTypes = dmap._internal.cellTypes;
  const JOG = 2;
  const isFloor = (gx, gy) => gx >= 0 && gy >= 0 && gx < cols && gy < rows && grid[gy * cols + gx] === 1;
  const isBarricade = (i) => cellTypes[i] === CELL_BARRICADE || cellTypes[i] === 4;
  // line access: axis 0 = rows (line i is row i, position j is column), axis 1 = columns
  const at = (axis, i, j) => axis === 0 ? isFloor(j, i) : isFloor(i, j);
  const lineRuns = (axis, i) => {
    const n = axis === 0 ? cols : rows;
    const out = []; let s = -1;
    for (let j = 0; j <= n; j++) {
      const v = j < n && at(axis, i, j);
      if (v && s < 0) s = j;
      if (!v && s >= 0) { out.push([s, j - 1]); s = -1; }
    }
    return out;
  };
  let added = 0;
  for (let pass = 0; pass < 3; pass++) {
    let passAdded = 0;
    for (const axis of [0, 1]) {
      const nLines = axis === 0 ? rows : cols;
      const R = [];
      for (let i = 0; i < nLines; i++) R.push(lineRuns(axis, i));
      for (const side of ["lo", "hi"]) {
        const succ = new Map(); const pred = new Map();
        const key = (i, r) => i * 1000 + r;
        for (let i = 0; i < nLines - 1; i++) {
          for (let ri = 0; ri < R[i].length; ri++) {
            const [a, b] = R[i][ri];
            const cands = [];
            for (let rj = 0; rj < R[i + 1].length; rj++) {
              const [c, d] = R[i + 1][rj];
              if (b < c || d < a) continue;
              const e1 = side === "lo" ? a : b, e2 = side === "lo" ? c : d;
              if (Math.abs(e1 - e2) <= JOG) cands.push(rj);
            }
            if (cands.length === 1) {
              succ.set(key(i, ri), key(i + 1, cands[0]));
              const pk = key(i + 1, cands[0]);
              if (!pred.has(pk)) pred.set(pk, []);
              pred.get(pk).push(key(i, ri));
            }
          }
        }
        const visited = new Set();
        for (let i = 0; i < nLines; i++) {
          for (let ri = 0; ri < R[i].length; ri++) {
            const k0 = key(i, ri);
            if (visited.has(k0)) continue;
            const ps = pred.get(k0) || [];
            if (ps.length === 1 && succ.get(ps[0]) === k0) continue;
            const chain = [k0]; visited.add(k0);
            let cur = k0;
            while (succ.has(cur)) {
              const nx = succ.get(cur);
              if ((pred.get(nx) || []).length !== 1) break;
              cur = nx; chain.push(cur); visited.add(cur);
            }
            const ends = chain.map((k) => { const li = Math.floor(k / 1000), rj = k % 1000; const [a, b] = R[li][rj]; return side === "lo" ? a : b; });
            let changes = 0;
            for (let q = 1; q < ends.length; q++) if (ends[q] !== ends[q - 1]) changes++;
            if (changes < 2) continue;
            const target = side === "lo" ? Math.min(...ends) : Math.max(...ends);
            chain.forEach((k, qi) => {
              const val = ends[qi];
              if (val === target) return;
              const li = Math.floor(k / 1000);
              const j0 = side === "lo" ? target : val + 1;
              const j1 = side === "lo" ? val - 1 : target;
              for (let j = j0; j <= j1; j++) {
                const gx = axis === 0 ? j : li;
                const gy = axis === 0 ? li : j;
                if (gx < 2 || gy < 2 || gx >= cols - 2 || gy >= rows - 2) continue;
                const idx = gy * cols + gx;
                if (grid[idx] === 1 || isBarricade(idx)) continue;
                grid[idx] = 1;
                cellTypes[idx] = 2;
                passAdded++;
              }
            });
          }
        }
      }
    }
    added += passAdded;
    if (passAdded === 0) break;
  }
  if (added > 0) {
    const fz = typeof dmap.getFloorZones === "function" ? dmap.getFloorZones() : null;
    const zones = fz && fz.zones ? fz.zones : null;
    if (zones) {
      for (let gy = 1; gy < rows - 1; gy++) for (let gx = 1; gx < cols - 1; gx++) {
        const i = gy * cols + gx;
        if (grid[i] !== 1 || zones[i] !== 0) continue;
        const nearWall = grid[i - 1] === 0 || grid[i + 1] === 0 || grid[i - cols] === 0 || grid[i + cols] === 0;
        if (nearWall) zones[i] = 1;
      }
    }
    const dummyId = "__crimson_smooth_sdf_sync";
    dmap.barricades.push({ id: dummyId, x: dmap.start.x, y: dmap.start.y, cells: [], broken: false, hp: 1, maxHp: 1 });
    dmap.breakBarricade(dummyId);
    const dIdx = dmap.barricades.findIndex((b) => b.id === dummyId);
    if (dIdx >= 0) dmap.barricades.splice(dIdx, 1);
    if (typeof dmap.clearRenderCache === "function") dmap.clearRenderCache();
  }
  dmap._crimsonGridSmoothed = added;
  return added;
}

function applySunkenReliquaryLayout(dmap) {
  if (!dmap || !dmap._internal || !dmap._internal.grid || !dmap._internal.cellTypes) return dmap;
  const cols = dmap.cols, rows = dmap.rows, cs = dmap.cellSize || 40;
  const grid = dmap._internal.grid;
  const cellTypes = dmap._internal.cellTypes;
  const fz = typeof dmap.getFloorZones === "function" ? dmap.getFloorZones() : null;
  const zones = fz ? fz.zones : null;

  grid.fill(0);
  cellTypes.fill(0);
  if (zones) zones.fill(0);

  const carveCell = (gx, gy) => {
    if (gx < 2 || gy < 2 || gx >= cols - 2 || gy >= rows - 2) return;
    const i = gy * cols + gx;
    grid[i] = 1;
    cellTypes[i] = 2; // CELL_FLOOR_STONE
  };
  const wallCell = (gx, gy) => {
    if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return;
    const i = gy * cols + gx;
    grid[i] = 0;
    cellTypes[i] = 0; // CELL_WALL
  };
  const carveChamferRect = (x0, y0, x1, y1, ch) => {
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const dL = gx - x0, dR = x1 - gx, dT = gy - y0, dB = y1 - gy;
        if (dL + dT < ch || dR + dT < ch || dL + dB < ch || dR + dB < ch) continue;
        carveCell(gx, gy);
      }
    }
  };
  const carveEllipse = (cx, cy, rx, ry) => {
    const x0 = Math.floor(cx - rx - 1), x1 = Math.ceil(cx + rx + 1);
    const y0 = Math.floor(cy - ry - 1), y1 = Math.ceil(cy + ry + 1);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const dx = (gx - cx) / rx, dy = (gy - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) carveCell(gx, gy);
      }
    }
  };

  // 1. Entry Vestibule (South): clean 90-degree orthogonal safe spawn chamber
  carveChamferRect(37, 56, 62, 73, 0);
  // Wide north processional threshold into the Grand Nave
  carveChamferRect(44, 53, 55, 58, 0);

  // 2. The Grand Nave (Center): clean 90-degree vaulted processional hall with protruding square gothic buttress piers
  carveChamferRect(32, 25, 67, 55, 0);
  // Protruding 90-degree square stone colonnade buttresses along West & East nave walls
  const addButtress = (x0, y0, x1, y1) => {
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) wallCell(gx, gy);
    }
  };
  addButtress(32, 33, 34, 35);
  addButtress(32, 45, 34, 47);
  addButtress(65, 33, 67, 35);
  addButtress(65, 45, 67, 47);

  // 3. Flanking Side Chapels (West & East): clean 90-degree orthogonal vaulted chapels + recessed apse bays
  carveChamferRect(8, 26, 27, 54, 0);
  carveChamferRect(6, 36, 10, 44, 0);
  carveChamferRect(72, 26, 91, 54, 0);
  carveChamferRect(89, 36, 93, 44, 0);

  // 6 true East-West doorways piercing the 4-cell gothic partition walls (gx 28..31 and gx 68..71)
  const ewDoorSpecs = [
    { id: "door_w_north", gx0: 27, gx1: 32, gy0: 28, gy1: 31, jx: 30, label: "West North Cloister Portal" },
    { id: "door_w_main",  gx0: 27, gx1: 32, gy0: 38, gy1: 42, jx: 30, label: "West Main Transept Portal" },
    { id: "door_w_south", gx0: 27, gx1: 32, gy0: 49, gy1: 52, jx: 30, label: "West South Cloister Portal" },
    { id: "door_e_north", gx0: 67, gx1: 72, gy0: 28, gy1: 31, jx: 70, label: "East North Cloister Portal" },
    { id: "door_e_main",  gx0: 67, gx1: 72, gy0: 38, gy1: 42, jx: 70, label: "East Main Transept Portal" },
    { id: "door_e_south", gx0: 67, gx1: 72, gy0: 49, gy1: 52, jx: 70, label: "East South Cloister Portal" },
  ];
  for (const d of ewDoorSpecs) carveChamferRect(d.gx0, d.gy0, d.gx1, d.gy1, 0);

  // 4. The High Altar Sanctum (North): grand circular/octagonal boss apse
  carveEllipse(49.5, 14.5, 15.5, 9.5);
  // Monumental northern threshold connecting Grand Nave to High Altar Sanctum
  carveChamferRect(44, 21, 55, 26, 0);

  // Floor zones: Perimeter stone (1), Stone (0), Gold-trimmed Crimson Carpet (2), Elevated Dais (3)
  if (zones) {
    for (let gy = 1; gy < rows - 1; gy++) {
      for (let gx = 1; gx < cols - 1; gx++) {
        const i = gy * cols + gx;
        if (grid[i] !== 1) continue;
        const nearWall = grid[i - 1] === 0 || grid[i + 1] === 0 || grid[i - cols] === 0 || grid[i + cols] === 0;
        zones[i] = nearWall ? 1 : 0;
      }
    }
    // Central processional crimson carpet spine (gx 48..51, gy 20..61)
    for (let gy = 20; gy <= 61; gy++) {
      for (let gx = 48; gx <= 51; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1) zones[i] = 2;
      }
    }
    // Cross-transept crimson carpet arms into East & West Side Chapels (gy 39..41, gx 24..75)
    for (let gy = 39; gy <= 41; gy++) {
      for (let gx = 24; gx <= 75; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1) zones[i] = 2;
      }
    }
    // South Entry Vestibule circular spawn dais (clean flagstone dais center around 49.5, 65)
    for (let gy = 61; gy <= 69; gy++) {
      for (let gx = 45; gx <= 54; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1 && Math.hypot(gx - 49.5, gy - 65) <= 3.3) zones[i] = 3;
      }
    }
    // North High Altar Sanctum elevated circular boss dais (center 49.5, 14.5; radius 4.5)
    for (let gy = 9; gy <= 20; gy++) {
      for (let gx = 44; gx <= 55; gx++) {
        const i = gy * cols + gx;
        const d = Math.hypot(gx - 49.5, gy - 14.5);
        if (grid[i] === 1 && d <= 4.5) zones[i] = d <= 3.0 ? 2 : 3;
      }
    }
  }

  // Destructible Reliquary Pillars (Slot 3): 10 symmetrical 2x2 gothic reliquary pillars (40 cells)
  const relPillarSpecs = [
    { id: "rel_pil_sw1", gx: 42, gy: 50 },
    { id: "rel_pil_se1", gx: 56, gy: 50 },
    { id: "rel_pil_sw2", gx: 42, gy: 44 },
    { id: "rel_pil_se2", gx: 56, gy: 44 },
    { id: "rel_pil_nw1", gx: 42, gy: 35 },
    { id: "rel_pil_ne1", gx: 56, gy: 35 },
    { id: "rel_pil_nw2", gx: 42, gy: 29 },
    { id: "rel_pil_ne2", gx: 56, gy: 29 },
    { id: "rel_pil_sanctum_w", gx: 42, gy: 22 },
    { id: "rel_pil_sanctum_e", gx: 56, gy: 22 },
  ];
  const newBarricades = [];
  for (const p of relPillarSpecs) {
    const cells = [];
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const idx = (p.gy + dy) * cols + (p.gx + dx);
        grid[idx] = 0;
        cellTypes[idx] = CELL_BARRICADE;
        cells.push(idx);
      }
    }
    newBarricades.push({
      id: p.id,
      x: (p.gx + 1) * cs,
      y: (p.gy + 1) * cs,
      width: 2 * cs,
      height: 2 * cs,
      cells,
      broken: false,
      hp: 45,
      maxHp: 45,
      floorType: 2,
      label: "RELIQUARY PILLAR",
    });
  }
  dmap.barricades.splice(0, dmap.barricades.length, ...newBarricades);

  // Chambers metadata
  const newChambers = [
    { id: "entry_vestibule", role: "start", style: "stone", x: 50 * cs, y: 65 * cs, anchorX: 50 * cs, anchorY: 65 * cs, radius: 340, bounds: { minGx: 37, maxGx: 62, minGy: 56, maxGy: 73 } },
    { id: "grand_nave", role: "hub", style: "stone", x: 50 * cs, y: 40 * cs, anchorX: 50 * cs, anchorY: 40 * cs, radius: 520, bounds: { minGx: 32, maxGx: 67, minGy: 25, maxGy: 55 } },
    { id: "west_chapel", role: "side", style: "stone", x: 18 * cs, y: 40 * cs, anchorX: 18 * cs, anchorY: 40 * cs, radius: 380, bounds: { minGx: 6, maxGx: 27, minGy: 26, maxGy: 54 } },
    { id: "east_chapel", role: "side", style: "stone", x: 82 * cs, y: 40 * cs, anchorX: 82 * cs, anchorY: 40 * cs, radius: 380, bounds: { minGx: 72, maxGx: 93, minGy: 26, maxGy: 54 } },
    { id: "high_altar_sanctum", role: "boss", style: "stone", x: 50 * cs, y: 15 * cs, anchorX: 50 * cs, anchorY: 15 * cs, radius: 420, bounds: { minGx: 34, maxGx: 65, minGy: 5, maxGy: 24 } },
  ];
  dmap.chambers.splice(0, dmap.chambers.length, ...newChambers);
  dmap.start.x = 50 * cs;
  dmap.start.y = 65 * cs;
  dmap.bossDen.x = 50 * cs;
  dmap.bossDen.y = 15 * cs;
  dmap.bossDen.chamberId = "high_altar_sanctum";
  dmap.bossDen.label = "HIGH ALTAR SANCTUM";

  // POIs (cleanly placed in apse bays & sanctum)
  const newPois = [
    { id: "poi_boss_altar", kind: "boss_altar", label: "HIGH ALTAR OF THE RELIQUARY", x: 50 * cs, y: 14.5 * cs, radius: 52, collected: false, lightColor: "#ff5c7a" },
    { id: "poi_shrine_west", kind: "shrine", label: "CAPTIVE SIMP (HASTE)", x: 10.5 * cs, y: 40.5 * cs, radius: 44, collected: false, lightColor: "#ff7096" },
    { id: "poi_shrine_east", kind: "shrine", label: "CAPTIVE SIMP (FURY)", x: 89.5 * cs, y: 40.5 * cs, radius: 44, collected: false, lightColor: "#ff7096" },
    { id: "poi_hatchery_chest", kind: "relic_chest", label: "WEST RELIQUARY VAULT", x: 22.5 * cs, y: 29 * cs, radius: 44, collected: false, lightColor: "#facc15" },
    { id: "poi_evolution_chest", kind: "evolution_chest", label: "EAST RELIQUARY VAULT", x: 77.5 * cs, y: 29 * cs, radius: 44, collected: false, lightColor: "#facc15" },
  ];
  dmap.pois.splice(0, dmap.pois.length, ...newPois);

  dmap.landmarks.splice(0, dmap.landmarks.length,
    { id: "lm_vestibule", kind: "start_hearth", chamberId: "entry_vestibule", x: 50 * cs, y: 65 * cs, label: "ENTRY VESTIBULE" },
    { id: "lm_nave", kind: "nave_crossing", chamberId: "grand_nave", x: 50 * cs, y: 40.5 * cs, label: "THE GRAND NAVE" },
    { id: "lm_sanctum", kind: "boss_sanctum", chamberId: "high_altar_sanctum", x: 50 * cs, y: 14.5 * cs, label: "HIGH ALTAR SANCTUM" }
  );

  // True 2.5D doorways (6 upright E-W stone side-jamb portals + 2 N-S monumental arches)
  dmap._reliquaryDoorways = [
    ...ewDoorSpecs.map((d) => ({
      id: d.id,
      label: d.label,
      orientation: "vertical",
      x: d.jx * cs,
      y: ((d.gy0 + d.gy1 + 1) * 0.5) * cs,
      spanH: (d.gy1 - d.gy0 + 1) * cs,
    })),
    { id: "arch_vestibule_north", label: "Grand Nave South Arch", orientation: "horizontal", x: 50 * cs, y: 55.5 * cs, spanW: 12 * cs },
    { id: "arch_sanctum_south", label: "High Altar Sanctum Arch", orientation: "horizontal", x: 50 * cs, y: 24.5 * cs, spanW: 12 * cs },
  ];

  // Clean north-wall sconces for split-budget persistent room lighting (slots 0-9)
  const relSconces = [];
  let scSeq = 0;
  for (let gy = 4; gy < rows - 3; gy++) {
    let lastX = -9999;
    for (let gx = 6; gx < cols - 6; gx++) {
      const i = gy * cols + gx;
      if (grid[i] !== 0 || cellTypes[i] !== 0) continue; // solid north wall only
      if (grid[i + cols] !== 1) continue;               // floor immediately south
      if (grid[i - 1] !== 0 || grid[i + 1] !== 0) continue; // avoid jagged corners
      const wx = (gx + 0.5) * cs;
      if (wx - lastX < cs * 7) continue;
      lastX = wx;
      relSconces.push({
        id: "rel_sconce_" + (++scSeq),
        kind: "wall_sconce",
        x: wx,
        y: (gy + 0.82) * cs,
        flickerPhase: scSeq * 1.17,
        lightRadius: 225,
        color: "#ff7238",
      });
    }
  }
  dmap._reliquarySconces = relSconces;
  dmap._reliquary = true;

  // Trigger native recomputeSDF() & flow invalidation via a 0-cell dummy barricade, then remove it.
  const dummyId = "__reliquary_sdf_sync";
  dmap.barricades.push({ id: dummyId, x: dmap.start.x, y: dmap.start.y, cells: [], broken: false, hp: 1, maxHp: 1 });
  dmap.breakBarricade(dummyId);
  const dIdx = dmap.barricades.findIndex((b) => b.id === dummyId);
  if (dIdx >= 0) dmap.barricades.splice(dIdx, 1);
  const fg = typeof dmap.getFogState === "function" ? dmap.getFogState() : null;
  if (fg && fg.fogGrid) fg.fogGrid.fill(0);
  if (typeof dmap.clearRenderCache === "function") dmap.clearRenderCache();
  return dmap;
}

// Handcrafted 4-chamber 4000x3200 Glacial Cloister for Vespera (100x80 @ 40px cells):
// South Entry Courtyard (unobstructed spawn dais, flanked by planted-sway frost banners & 2 low braziers),
// Central Cloister Nave (Slot 1 frost-trimmed ceremonial runner + 45-deg chamfered colonnades + 10 Slot 3 destructible ice-capped pillars),
// East & West Reliquary Bays (6 true 2.5D upright icy side-jamb portals + 4 large Slot 2 tactical frozen basins = 96 cells),
// North Sanctum Dais (elevated circular boss dais framed by 6 tall icy gothic pillars & 18px wall-base AO).
function applyGlacialCloisterLayout(dmap) {
  if (!dmap || !dmap._internal || !dmap._internal.grid || !dmap._internal.cellTypes) return dmap;
  const cols = dmap.cols, rows = dmap.rows, cs = dmap.cellSize || 40;
  const grid = dmap._internal.grid;
  const cellTypes = dmap._internal.cellTypes;
  const fz = typeof dmap.getFloorZones === "function" ? dmap.getFloorZones() : null;
  const zones = fz ? fz.zones : null;

  grid.fill(0);
  cellTypes.fill(0);
  if (zones) zones.fill(0);

  const carveCell = (gx, gy) => {
    if (gx < 2 || gy < 2 || gx >= cols - 2 || gy >= rows - 2) return;
    const i = gy * cols + gx;
    grid[i] = 1;
    cellTypes[i] = 2; // CELL_FLOOR_STONE
  };
  const wallCell = (gx, gy) => {
    if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return;
    const i = gy * cols + gx;
    grid[i] = 0;
    cellTypes[i] = 0;
  };
  const carveChamferRect = (x0, y0, x1, y1, ch) => {
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const dL = gx - x0, dR = x1 - gx, dT = gy - y0, dB = y1 - gy;
        if (dL + dT < ch || dR + dT < ch || dL + dB < ch || dR + dB < ch) continue;
        carveCell(gx, gy);
      }
    }
  };
  const carveEllipse = (cx, cy, rx, ry) => {
    const x0 = Math.floor(cx - rx - 1), x1 = Math.ceil(cx + rx + 1);
    const y0 = Math.floor(cy - ry - 1), y1 = Math.ceil(cy + ry + 1);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const dx = (gx - cx) / rx, dy = (gy - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) carveCell(gx, gy);
      }
    }
  };

  // 1. South Entry Courtyard: chamfered octagonal safe spawn courtyard with wide beveled funnel into Nave (clears gy=59 snags)
  carveChamferRect(36, 57, 63, 74, 5);
  carveChamferRect(41, 54, 58, 59, 0);
  carveChamferRect(40, 56, 59, 59, 0);

  // 2. Central Cloister Nave: wide vaulted hall with 45-degree chamfered walls & colonnade piers
  carveChamferRect(31, 25, 68, 55, 5);
  const addButtress = (x0, y0, x1, y1, side) => {
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const edgeX = side === "west" ? (gx === x1) : (gx === x0);
        if (edgeX && (gy === y0 || gy === y1)) continue;
        wallCell(gx, gy);
      }
    }
  };
  addButtress(31, 32, 34, 36, "west");
  addButtress(31, 44, 34, 48, "west");
  addButtress(65, 32, 68, 36, "east");
  addButtress(65, 44, 68, 48, "east");

  // 3. East & West Reliquary Bays: vaulted side chapels with safe outer apse alcoves
  carveChamferRect(7, 25, 26, 55, 5);
  carveChamferRect(5, 36, 9, 44, 2);
  carveChamferRect(73, 25, 92, 55, 5);
  carveChamferRect(90, 36, 94, 44, 2);

  // 6 true East-West doorways piercing the 4-cell icy partition walls (gx 27..30 and gx 69..72)
  const ewDoorSpecs = [
    { id: "gdoor_w_north", gx0: 26, gx1: 31, gy0: 28, gy1: 31, jx: 29, label: "West North Reliquary Portal" },
    { id: "gdoor_w_main",  gx0: 26, gx1: 31, gy0: 38, gy1: 42, jx: 29, label: "West Main Cloister Portal" },
    { id: "gdoor_w_south", gx0: 26, gx1: 31, gy0: 49, gy1: 52, jx: 29, label: "West South Reliquary Portal" },
    { id: "gdoor_e_north", gx0: 68, gx1: 73, gy0: 28, gy1: 31, jx: 71, label: "East North Reliquary Portal" },
    { id: "gdoor_e_main",  gx0: 68, gx1: 73, gy0: 38, gy1: 42, jx: 71, label: "East Main Cloister Portal" },
    { id: "gdoor_e_south", gx0: 68, gx1: 73, gy0: 49, gy1: 52, jx: 71, label: "East South Reliquary Portal" },
  ];
  for (const d of ewDoorSpecs) carveChamferRect(d.gx0, d.gy0, d.gx1, d.gy1, 0);

  // 4. North Sanctum Dais: grand elliptical boss arena
  carveEllipse(49.5, 14.5, 16.0, 9.5);
  carveChamferRect(44, 21, 55, 26, 0);

  // Floor zones: Perimeter stone (1), Glacial Slate (0), Frost-Trimmed Runner (2), Elevated Dais (3)
  if (zones) {
    for (let gy = 1; gy < rows - 1; gy++) {
      for (let gx = 1; gx < cols - 1; gx++) {
        const i = gy * cols + gx;
        if (grid[i] !== 1) continue;
        const nearWall = grid[i - 1] === 0 || grid[i + 1] === 0 || grid[i - cols] === 0 || grid[i + cols] === 0;
        zones[i] = nearWall ? 1 : 0;
      }
    }
    // Central Cloister Nave Slot 1 ceremonial runner spine (gx 48..51, gy 20..61)
    for (let gy = 20; gy <= 61; gy++) {
      for (let gx = 48; gx <= 51; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1) zones[i] = 2;
      }
    }
    // Transept runner arms into East & West Reliquary Bays (gy 39..41, gx 23..76)
    for (let gy = 39; gy <= 41; gy++) {
      for (let gx = 23; gx <= 76; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1) zones[i] = 2;
      }
    }
    // South Entry Courtyard unobstructed spawn dais (49.5, 65.5)
    for (let gy = 61; gy <= 70; gy++) {
      for (let gx = 45; gx <= 54; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1 && Math.hypot(gx - 49.5, gy - 65.5) <= 3.4) zones[i] = 3;
      }
    }
    // North Sanctum Dais elevated circular boss arena (49.5, 14.5)
    for (let gy = 9; gy <= 20; gy++) {
      for (let gx = 44; gx <= 55; gx++) {
        const i = gy * cols + gx;
        const d = Math.hypot(gx - 49.5, gy - 14.5);
        if (grid[i] === 1 && d <= 4.6) zones[i] = d <= 3.0 ? 2 : 3;
      }
    }
  }

  // Slot 3 Destructible Ice-Capped Pillars: 10 symmetrical 2x2 pillars (40 cells, flat-index-safe)
  const glPillarSpecs = [
    { id: "gl_pil_sw1", gx: 42, gy: 50 },
    { id: "gl_pil_se1", gx: 56, gy: 50 },
    { id: "gl_pil_sw2", gx: 42, gy: 44 },
    { id: "gl_pil_se2", gx: 56, gy: 44 },
    { id: "gl_pil_nw1", gx: 42, gy: 35 },
    { id: "gl_pil_ne1", gx: 56, gy: 35 },
    { id: "gl_pil_nw2", gx: 42, gy: 29 },
    { id: "gl_pil_ne2", gx: 56, gy: 29 },
    { id: "gl_pil_sanctum_w", gx: 42, gy: 22 },
    { id: "gl_pil_sanctum_e", gx: 56, gy: 22 },
  ];
  const newBarricades = [];
  for (const p of glPillarSpecs) {
    const cells = [];
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const idx = (p.gy + dy) * cols + (p.gx + dx);
        grid[idx] = 0;
        cellTypes[idx] = CELL_BARRICADE;
        cells.push(idx);
      }
    }
    newBarricades.push({
      id: p.id,
      x: (p.gx + 1) * cs,
      y: (p.gy + 1) * cs,
      width: 2 * cs,
      height: 2 * cs,
      cells,
      broken: false,
      hp: 45,
      maxHp: 45,
      floorType: 2,
      label: "ICE-CAPPED PILLAR",
    });
  }
  dmap.barricades.splice(0, dmap.barricades.length, ...newBarricades);

  const newChambers = [
    { id: "entry_courtyard", role: "start", style: "stone", x: 50 * cs, y: 65.5 * cs, anchorX: 50 * cs, anchorY: 65.5 * cs, radius: 340, bounds: { minGx: 36, maxGx: 63, minGy: 57, maxGy: 74 } },
    { id: "cloister_nave", role: "hub", style: "stone", x: 50 * cs, y: 40 * cs, anchorX: 50 * cs, anchorY: 40 * cs, radius: 540, bounds: { minGx: 31, maxGx: 68, minGy: 25, maxGy: 55 } },
    { id: "west_reliquary_bay", role: "side", style: "stone", x: 17 * cs, y: 40 * cs, anchorX: 17 * cs, anchorY: 40 * cs, radius: 390, bounds: { minGx: 5, maxGx: 26, minGy: 25, maxGy: 55 } },
    { id: "east_reliquary_bay", role: "side", style: "stone", x: 83 * cs, y: 40 * cs, anchorX: 83 * cs, anchorY: 40 * cs, radius: 390, bounds: { minGx: 73, maxGx: 94, minGy: 25, maxGy: 55 } },
    { id: "north_sanctum_dais", role: "boss", style: "stone", x: 50 * cs, y: 14.5 * cs, anchorX: 50 * cs, anchorY: 14.5 * cs, radius: 440, bounds: { minGx: 33, maxGx: 66, minGy: 5, maxGy: 24 } },
  ];
  dmap.chambers.splice(0, dmap.chambers.length, ...newChambers);
  dmap.start.x = 50 * cs;
  dmap.start.y = 65.5 * cs;
  dmap.bossDen.x = 50 * cs;
  dmap.bossDen.y = 14.5 * cs;
  dmap.bossDen.chamberId = "north_sanctum_dais";
  dmap.bossDen.label = "NORTH SANCTUM DAIS";

  const newPois = [
    { id: "poi_boss_altar", kind: "boss_altar", label: "THRONE OF THE MIRROR QUEEN", x: 50 * cs, y: 14.5 * cs, radius: 52, collected: false, lightColor: "#7ee8ff" },
    { id: "poi_shrine_west", kind: "shrine", label: "FROZEN SHRINE (HASTE)", x: 9.5 * cs, y: 40.5 * cs, radius: 44, collected: false, lightColor: "#6fd8ff" },
    { id: "poi_shrine_east", kind: "shrine", label: "FROZEN SHRINE (FURY)", x: 90.5 * cs, y: 40.5 * cs, radius: 44, collected: false, lightColor: "#6fd8ff" },
    { id: "poi_hatchery_chest", kind: "relic_chest", label: "WEST GLACIAL RELIQUARY", x: 21.5 * cs, y: 28.5 * cs, radius: 44, collected: false, lightColor: "#9fe8ff" },
    { id: "poi_evolution_chest", kind: "evolution_chest", label: "EAST GLACIAL RELIQUARY", x: 78.5 * cs, y: 28.5 * cs, radius: 44, collected: false, lightColor: "#9fe8ff" },
  ];
  dmap.pois.splice(0, dmap.pois.length, ...newPois);

  dmap.landmarks.splice(0, dmap.landmarks.length,
    { id: "lm_courtyard", kind: "start_hearth", chamberId: "entry_courtyard", x: 50 * cs, y: 65.5 * cs, label: "SOUTH ENTRY COURTYARD" },
    { id: "lm_cloister_nave", kind: "nave_crossing", chamberId: "cloister_nave", x: 50 * cs, y: 40.5 * cs, label: "CENTRAL CLOISTER NAVE" },
    { id: "lm_north_sanctum", kind: "boss_sanctum", chamberId: "north_sanctum_dais", x: 50 * cs, y: 14.5 * cs, label: "NORTH SANCTUM DAIS" }
  );

  // 6 true 2.5D upright icy side-jamb E-W doorways + 2 N-S arches
  dmap._reliquaryDoorways = [
    ...ewDoorSpecs.map((d) => ({
      id: d.id,
      label: d.label,
      orientation: "vertical",
      x: d.jx * cs,
      y: ((d.gy0 + d.gy1 + 1) * 0.5) * cs,
      spanH: (d.gy1 - d.gy0 + 1) * cs,
    })),
    { id: "garch_courtyard_north", label: "Cloister Nave South Arch", orientation: "horizontal", x: 50 * cs, y: 55.5 * cs, spanW: 12 * cs },
    { id: "garch_sanctum_south", label: "North Sanctum Arch", orientation: "horizontal", x: 50 * cs, y: 24.5 * cs, spanW: 12 * cs },
  ];

  // North-wall sconces for split-budget persistent room lights (slots 0-9)
  const glSconces = [];
  let scSeq = 0;
  for (let gy = 4; gy < rows - 3; gy++) {
    let lastX = -9999;
    for (let gx = 6; gx < cols - 6; gx++) {
      const i = gy * cols + gx;
      if (grid[i] !== 0 || cellTypes[i] !== 0) continue;
      if (grid[i + cols] !== 1) continue;
      if (grid[i - 1] !== 0 || grid[i + 1] !== 0) continue;
      const wx = (gx + 0.5) * cs;
      if (wx - lastX < cs * 7) continue;
      lastX = wx;
      glSconces.push({
        id: "gl_sconce_" + (++scSeq),
        kind: "wall_sconce",
        x: wx,
        y: (gy + 0.82) * cs,
        flickerPhase: scSeq * 1.13,
        lightRadius: 230,
        color: "#6ad8ff",
      });
    }
  }
  dmap._reliquarySconces = glSconces;
  dmap._reliquary = true;
  dmap._glacial = true;

  // Trigger native recomputeSDF() & flow invalidation via a 0-cell dummy barricade, then remove it.
  const dummyId = "__glacial_sdf_sync";
  dmap.barricades.push({ id: dummyId, x: dmap.start.x, y: dmap.start.y, cells: [], broken: false, hp: 1, maxHp: 1 });
  dmap.breakBarricade(dummyId);
  const dIdx = dmap.barricades.findIndex((b) => b.id === dummyId);
  if (dIdx >= 0) dmap.barricades.splice(dIdx, 1);
  const fg = typeof dmap.getFogState === "function" ? dmap.getFogState() : null;
  if (fg && fg.fogGrid) fg.fogGrid.fill(0);
  if (typeof dmap.clearRenderCache === "function") dmap.clearRenderCache();
  return dmap;
}

// Handcrafted Chapter III Overgrown Conservatory Dungeon (4000x3200, 100x80 @ 40px)
function applyConservatoryLayout(dmap) {
  if (!dmap || !dmap._internal || !dmap._internal.grid || !dmap._internal.cellTypes) return dmap;
  const cols = dmap.cols, rows = dmap.rows, cs = dmap.cellSize || 40;
  const grid = dmap._internal.grid;
  const cellTypes = dmap._internal.cellTypes;
  const fz = typeof dmap.getFloorZones === "function" ? dmap.getFloorZones() : null;
  const zones = fz ? fz.zones : null;

  grid.fill(0);
  cellTypes.fill(0);
  if (zones) zones.fill(0);

  const carveCell = (gx, gy) => {
    if (gx < 2 || gy < 2 || gx >= cols - 2 || gy >= rows - 2) return;
    const i = gy * cols + gx;
    grid[i] = 1;
    cellTypes[i] = 2;
  };
  const wallCell = (gx, gy) => {
    if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return;
    const i = gy * cols + gx;
    grid[i] = 0;
    cellTypes[i] = 0;
  };
  const carveChamferRect = (x0, y0, x1, y1, ch) => {
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const dL = gx - x0, dR = x1 - gx, dT = gy - y0, dB = y1 - gy;
        if (dL + dT < ch || dR + dT < ch || dL + dB < ch || dR + dB < ch) continue;
        carveCell(gx, gy);
      }
    }
  };
  const carveEllipse = (cx, cy, rx, ry) => {
    const x0 = Math.floor(cx - rx - 1), x1 = Math.ceil(cx + rx + 1);
    const y0 = Math.floor(cy - ry - 1), y1 = Math.ceil(cy + ry + 1);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const dx = (gx - cx) / rx, dy = (gy - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) carveCell(gx, gy);
      }
    }
  };

  carveChamferRect(36, 57, 63, 74, 5);
  carveChamferRect(41, 54, 58, 59, 0);
  carveChamferRect(40, 56, 59, 59, 0);

  carveChamferRect(31, 25, 68, 55, 5);
  const addButtress = (x0, y0, x1, y1, side) => {
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const edgeX = side === "west" ? (gx === x1) : (gx === x0);
        if (edgeX && (gy === y0 || gy === y1)) continue;
        wallCell(gx, gy);
      }
    }
  };
  addButtress(31, 33, 33, 36, "west");
  addButtress(31, 44, 33, 47, "west");
  addButtress(66, 33, 68, 36, "east");
  addButtress(66, 44, 68, 47, "east");

  carveChamferRect(7, 25, 26, 55, 5);
  carveChamferRect(5, 36, 9, 44, 2);
  carveChamferRect(73, 25, 92, 55, 5);
  carveChamferRect(90, 36, 94, 44, 2);

  const ewDoorSpecs = [
    { id: "cdoor_w_north", gx0: 26, gx1: 31, gy0: 28, gy1: 32, jx: 29, label: "West North Orchard Arch" },
    { id: "cdoor_w_main",  gx0: 26, gx1: 31, gy0: 38, gy1: 42, jx: 29, label: "West Main Conservatory Arch" },
    { id: "cdoor_w_south", gx0: 26, gx1: 31, gy0: 48, gy1: 52, jx: 29, label: "West South Orchard Arch" },
    { id: "cdoor_e_north", gx0: 68, gx1: 73, gy0: 28, gy1: 32, jx: 71, label: "East North Orchard Arch" },
    { id: "cdoor_e_main",  gx0: 68, gx1: 73, gy0: 38, gy1: 42, jx: 71, label: "East Main Conservatory Arch" },
    { id: "cdoor_e_south", gx0: 68, gx1: 73, gy0: 48, gy1: 52, jx: 71, label: "East South Orchard Arch" },
  ];
  for (const d of ewDoorSpecs) carveChamferRect(d.gx0, d.gy0, d.gx1, d.gy1, 0);

  carveEllipse(49.5, 14.5, 16.0, 9.5);
  carveChamferRect(42, 21, 57, 26, 0);

  if (zones) {
    for (let gy = 1; gy < rows - 1; gy++) {
      for (let gx = 1; gx < cols - 1; gx++) {
        const i = gy * cols + gx;
        if (grid[i] !== 1) continue;
        const nearWall = grid[i - 1] === 0 || grid[i + 1] === 0 || grid[i - cols] === 0 || grid[i + cols] === 0;
        zones[i] = nearWall ? 1 : 0;
      }
    }
    for (let gy = 20; gy <= 61; gy++) {
      for (let gx = 48; gx <= 51; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1) zones[i] = 2;
      }
    }
    for (let gy = 39; gy <= 41; gy++) {
      for (let gx = 23; gx <= 76; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1) zones[i] = 2;
      }
    }
    for (let gy = 61; gy <= 70; gy++) {
      for (let gx = 45; gx <= 54; gx++) {
        const i = gy * cols + gx;
        if (grid[i] === 1 && Math.hypot(gx - 49.5, gy - 65.5) <= 3.4) zones[i] = 3;
      }
    }
    for (let gy = 9; gy <= 20; gy++) {
      for (let gx = 44; gx <= 55; gx++) {
        const i = gy * cols + gx;
        const d = Math.hypot(gx - 49.5, gy - 14.5);
        if (grid[i] === 1 && d <= 4.6) zones[i] = d <= 3.0 ? 2 : 3;
      }
    }
  }

  const conPillarSpecs = [
    { id: "con_pil_sw1", gx: 42, gy: 50 },
    { id: "con_pil_se1", gx: 56, gy: 50 },
    { id: "con_pil_sw2", gx: 42, gy: 44 },
    { id: "con_pil_se2", gx: 56, gy: 44 },
    { id: "con_pil_nw1", gx: 42, gy: 35 },
    { id: "con_pil_ne1", gx: 56, gy: 35 },
    { id: "con_pil_nw2", gx: 42, gy: 29 },
    { id: "con_pil_ne2", gx: 56, gy: 29 },
    { id: "con_pil_rot_w", gx: 42, gy: 22 },
    { id: "con_pil_rot_e", gx: 56, gy: 22 },
  ];
  const newBarricades = [];
  for (const p of conPillarSpecs) {
    const cells = [];
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const idx = (p.gy + dy) * cols + (p.gx + dx);
        grid[idx] = 0;
        cellTypes[idx] = CELL_BARRICADE;
        cells.push(idx);
      }
    }
    newBarricades.push({
      id: p.id,
      x: (p.gx + 1) * cs,
      y: (p.gy + 1) * cs,
      width: 2 * cs,
      height: 2 * cs,
      cells,
      broken: false,
      hp: 45,
      maxHp: 45,
      floorType: 2,
      label: "BRIAR PILLAR",
    });
  }
  dmap.barricades.splice(0, dmap.barricades.length, ...newBarricades);

  const newChambers = [
    { id: "entry_atrium", role: "start", style: "stone", x: 50 * cs, y: 65.5 * cs, anchorX: 50 * cs, anchorY: 65.5 * cs, radius: 340, bounds: { minGx: 36, maxGx: 63, minGy: 57, maxGy: 74 } },
    { id: "botanical_nave", role: "hub", style: "stone", x: 50 * cs, y: 40 * cs, anchorX: 50 * cs, anchorY: 40 * cs, radius: 540, bounds: { minGx: 31, maxGx: 68, minGy: 25, maxGy: 55 } },
    { id: "west_orchard_wing", role: "side", style: "stone", x: 17 * cs, y: 40 * cs, anchorX: 17 * cs, anchorY: 40 * cs, radius: 390, bounds: { minGx: 5, maxGx: 26, minGy: 25, maxGy: 55 } },
    { id: "east_orchard_wing", role: "side", style: "stone", x: 83 * cs, y: 40 * cs, anchorX: 83 * cs, anchorY: 40 * cs, radius: 390, bounds: { minGx: 73, maxGx: 94, minGy: 25, maxGy: 55 } },
    { id: "north_root_rotunda", role: "boss", style: "stone", x: 50 * cs, y: 14.5 * cs, anchorX: 50 * cs, anchorY: 14.5 * cs, radius: 440, bounds: { minGx: 33, maxGx: 66, minGy: 5, maxGy: 24 } },
  ];
  dmap.chambers.splice(0, dmap.chambers.length, ...newChambers);
  dmap.start.x = 50 * cs;
  dmap.start.y = 65.5 * cs;
  dmap.bossDen.x = 50 * cs;
  dmap.bossDen.y = 14.5 * cs;
  dmap.bossDen.chamberId = "north_root_rotunda";
  dmap.bossDen.label = "WORLD-ROOT ROTUNDA";

  const newPois = [
    { id: "poi_boss_altar", kind: "boss_altar", label: "WORLD-ROOT SANCTUM", x: 50 * cs, y: 14.5 * cs, radius: 52, collected: false, lightColor: "#68ffaa" },
    { id: "poi_shrine_west", kind: "shrine", label: "BRIAR SHRINE (HASTE)", x: 9.5 * cs, y: 40.5 * cs, radius: 44, collected: false, lightColor: "#5ce89a" },
    { id: "poi_shrine_east", kind: "shrine", label: "BRIAR SHRINE (FURY)", x: 90.5 * cs, y: 40.5 * cs, radius: 44, collected: false, lightColor: "#5ce89a" },
    { id: "poi_hatchery_chest", kind: "relic_chest", label: "WEST BOTANICAL RELIQUARY", x: 21.5 * cs, y: 28.5 * cs, radius: 44, collected: false, lightColor: "#b8ff8a" },
    { id: "poi_evolution_chest", kind: "evolution_chest", label: "EAST BOTANICAL RELIQUARY", x: 78.5 * cs, y: 28.5 * cs, radius: 44, collected: false, lightColor: "#ffe47a" },
  ];
  dmap.pois.splice(0, dmap.pois.length, ...newPois);

  dmap.landmarks.splice(0, dmap.landmarks.length,
    { id: "lm_atrium", kind: "start_hearth", chamberId: "entry_atrium", x: 50 * cs, y: 65.5 * cs, label: "SOUTH GLASSHOUSE ATRIUM" },
    { id: "lm_botanical_nave", kind: "nave_crossing", chamberId: "botanical_nave", x: 50 * cs, y: 40.5 * cs, label: "CENTRAL BOTANICAL NAVE" },
    { id: "lm_root_rotunda", kind: "boss_sanctum", chamberId: "north_root_rotunda", x: 50 * cs, y: 14.5 * cs, label: "WORLD-ROOT ROTUNDA" }
  );

  dmap._reliquaryDoorways = [
    ...ewDoorSpecs.map((d) => ({
      id: d.id,
      label: d.label,
      orientation: "vertical",
      x: d.jx * cs,
      y: ((d.gy0 + d.gy1 + 1) * 0.5) * cs,
      spanH: (d.gy1 - d.gy0 + 1) * cs,
    })),
    { id: "carch_atrium_north", label: "Botanical Nave South Arch", orientation: "horizontal", x: 50 * cs, y: 55.5 * cs, spanW: 12 * cs },
    { id: "carch_rotunda_south", label: "World-Root Rotunda Arch", orientation: "horizontal", x: 50 * cs, y: 24.5 * cs, spanW: 12 * cs },
  ];

  const conSconces = [];
  let scSeq = 0;
  for (let gy = 4; gy < rows - 3; gy++) {
    let lastX = -9999;
    for (let gx = 6; gx < cols - 6; gx++) {
      const i = gy * cols + gx;
      if (grid[i] !== 0 || cellTypes[i] !== 0) continue;
      if (grid[i + cols] !== 1) continue;
      if (grid[i - 1] !== 0 || grid[i + 1] !== 0) continue;
      const wx = (gx + 0.5) * cs;
      if (wx - lastX < cs * 7) continue;
      lastX = wx;
      conSconces.push({
        id: "con_sconce_" + (++scSeq),
        kind: "wall_sconce",
        x: wx,
        y: (gy + 0.82) * cs,
        flickerPhase: scSeq * 1.19,
        lightRadius: 210,
        color: "#68ffaa",
      });
    }
  }
  dmap._reliquarySconces = conSconces;
  dmap._reliquary = true;
  dmap._conservatory = true;

  const dummyId = "__conservatory_sdf_sync";
  dmap.barricades.push({ id: dummyId, x: dmap.start.x, y: dmap.start.y, cells: [], broken: false, hp: 1, maxHp: 1 });
  dmap.breakBarricade(dummyId);
  const di = dmap.barricades.findIndex((b) => b.id === dummyId);
  if (di >= 0) dmap.barricades.splice(di, 1);
  const cfg = typeof dmap.getFogState === "function" ? dmap.getFogState() : null;
  if (cfg && cfg.fogGrid) cfg.fogGrid.fill(0);
  if (typeof dmap.clearRenderCache === "function") dmap.clearRenderCache();
  return dmap;
}

function seedScarletRitualBasins(dmap, fz, cols, rows, tileIds, barricadeMask) {
  const cs = dmap.cellSize || 40;
  const frost = [];
  smartTileBasins = [];
  if (!fz || !fz.zones) return frost;
  const zones = fz.zones;
  const walk = (gx, gy) => dmap.isWalkable((gx + 0.5) * cs, (gy + 0.5) * cs, 6);
  const plainStone = (gx, gy) => {
    if (gx < 1 || gy < 1 || gx >= cols - 1 || gy >= rows - 1) return false;
    const i = gy * cols + gx;
    if (zones[i] !== 0 || barricadeMask[i] || tileIds[i] === 2 || tileIds[i] === 3) return false;
    return walk(gx, gy);
  };
  // 1-cell margin must stay clear of carpet, dais and barricades so the basin reads as a pool set into stone
  // (walls / perimeter stone may sit beside it).
  const interior = (gx, gy) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = gx + dx, y = gy + dy;
      if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
      const z = zones[y * cols + x];
      if (z === 2 || z === 3 || barricadeMask[y * cols + x]) return false;
    }
    return true;
  };
  const rectOk = (gx0, gy0, w, h) => {
    for (let gy = gy0; gy < gy0 + h; gy++) for (let gx = gx0; gx < gx0 + w; gx++) {
      if (!plainStone(gx, gy) || !interior(gx, gy)) return false;
    }
    return true;
  };
  const basinSpecs = dmap && dmap._reliquary ? RELIQUARY_BASIN_SPECS : SCARLET_BASIN_SPECS;
  for (const spec of basinSpecs) {
    let fit = null;
    const sizes = [[spec.w, spec.h], [spec.w - 1, spec.h], [spec.w, spec.h - 1], [spec.w - 1, spec.h - 1]];
    // Prefer exact Layer 3 framed basin coordinates first so CA water never overhangs the carved stone rim
    if (spec.gx0 >= 1 && spec.gy0 >= 1 && spec.gx0 + spec.w <= cols - 1 && spec.gy0 + spec.h <= rows - 1) {
      let exactOk = true;
      for (let gy = spec.gy0; gy < spec.gy0 + spec.h && exactOk; gy++) for (let gx = spec.gx0; gx < spec.gx0 + spec.w; gx++) if (grid[gy * cols + gx] !== 1) exactOk = false;
      if (exactOk) fit = { gx0: spec.gx0, gy0: spec.gy0, w: spec.w, h: spec.h };
    }
    if (!fit) outer: for (const [w, h] of sizes) {
      if (w < 4 || h < 4) continue;
      for (let rad = 0; rad <= 3; rad++) {
        for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const gx0 = spec.gx0 + dx + ((spec.w - w) >> 1), gy0 = spec.gy0 + dy + ((spec.h - h) >> 1);
          if (rectOk(gx0, gy0, w, h)) { fit = { gx0, gy0, w, h }; break outer; }
        }
      }
    }
    if (!fit) continue;
    const basin = { id: spec.id, label: spec.label, ...fit, cx: (fit.gx0 + fit.w * 0.5) * cs, cy: (fit.gy0 + fit.h * 0.5) * cs, cells: [] };
    for (let gy = fit.gy0; gy < fit.gy0 + fit.h; gy++) for (let gx = fit.gx0; gx < fit.gx0 + fit.w; gx++) {
      const i = gy * cols + gx;
      tileIds[i] = 2;
      const cell = { gx, gy, x: (gx + 0.5) * cs, y: (gy + 0.5) * cs, seed: spec.id, basin: smartTileBasins.length };
      basin.cells.push(cell);
      frost.push(cell);
    }
    smartTileBasins.push(basin);
  }
  return frost;
}

function initScarletSmartTileBridge(dmap) {
  if (scarletSmartTileBridge) {
    scarletSmartTileBridge.destroy();
    scarletSmartTileBridge = null;
  }
  smartTileWearStamps = 0;
  smartTileFrostCells = [];
  smartTilePillarCells = 0;
  smartTileCa = { melts: 0, electrified: 0, fireTriggers: 0, shockTriggers: 0, brazierMelts: 0 };
  smartTileWearByKind = {};
  smartTileBasins = [];
  smartTileWearBuffer = null;
  smartTilePermanentWearFloor.fill(0);
  smartTileWearDecays = 0;
  smartTileWearDecayUploads = 0;
  smartTileWearLevel = 0;
  smartTileCombatFlashSeq = 0;
  const pack = activeSmartTilePack();
  if (!dmap || !pack) return null;
  const fz = typeof dmap.getFloorZones === "function" ? dmap.getFloorZones() : null;
  const cols = fz ? fz.cols : Math.max(1, Math.round(dmap.width / (dmap.cellSize || 40)));
  const rows = fz ? fz.rows : Math.max(1, Math.round(dmap.height / (dmap.cellSize || 40)));
  const wearCandStart = scarletWearCapture.list.length;
  const bridge = createSmartTileBridge({
    width: VIEW_W,
    height: VIEW_H,
    packData: pack,
    mapWidth: cols,
    mapHeight: rows,
    caEnabled: true,
    binning: true,
  });
  if (!bridge || !bridge.isReady()) return null;
  const cs = dmap.cellSize || 40;
  const tileIds = new Uint8Array(cols * rows);
  const pillarMask = new Uint8Array(cols * rows);
  const barricadeMask = new Uint8Array(cols * rows);
  if (fz && fz.zones) {
    for (let i = 0; i < tileIds.length; i++) {
      // FLOOR_ZONE_CARPET === 2 -> tile 1 (nave_crimson_carpet); stone/perimeter/dais -> tile 0 (nave_flagstone)
      tileIds[i] = fz.zones[i] === 2 ? 1 : 0;
    }
    // Slot 1 ceremonial accents: sanctum dais + altar dais tiles become crimson carpet medallions (Reliquary authors its bevel ring directly).
    if (!dmap._reliquary) for (const ch of (Array.isArray(dmap.chambers) ? dmap.chambers : [])) {
      if (ch.role !== "boss" && ch.id !== "pocket_hatchery" && ch.id !== "pocket_vault") continue;
      const b = ch.bounds; if (!b) continue;
      for (let gy = Math.max(0, b.minGy); gy <= Math.min(rows - 1, b.maxGy); gy++) {
        for (let gx = Math.max(0, b.minGx); gx <= Math.min(cols - 1, b.maxGx); gx++) {
          const i = gy * cols + gx;
          if (fz.zones[i] === 3) tileIds[i] = 1;
        }
      }
    }
  }
  // Slot 3: intact barricades sit on cathedral_pillar base tiles + pillar occupancy (contact shadows).
  if (Array.isArray(dmap.barricades)) {
    for (const bar of dmap.barricades) {
      const cells = smartTileBarricadeCells(bar, cols, rows, cs);
      for (const c of cells) barricadeMask[c.gy * cols + c.gx] = 1;
      if (bar.broken) continue;
      for (const c of cells) {
        const i = c.gy * cols + c.gx;
        tileIds[i] = 3;
        pillarMask[i] = 255;
        smartTilePillarCells++;
      }
    }
  }
  smartTileFrostCells = seedScarletRitualBasins(dmap, fz, cols, rows, tileIds, barricadeMask);
  bridge.renderer.setMap(cols, rows, tileIds, pillarMask, { carpetRightCol: -1 });
  // Seed the cellular automata: frost pools start as ICE.
  if (bridge.ca) {
    for (const f of smartTileFrostCells) bridge.ca.setCell(f.gx, f.gy, ST_CA.ICE);
    bridge.renderer.syncSim(bridge.ca.getGrid(), null);
    bridge.ca.consumeDirtyRect();
  }
  bridge.stCols = cols;
  bridge.stRows = rows;
  bridge.stTileIds = tileIds;
  bridge.stSlotCounts = [0, 0, 0, 0];
  for (let i = 0; i < tileIds.length; i++) if (fz && fz.zones && dmap.isWalkable(((i % cols) + 0.5) * cs, (((i / cols) | 0) + 0.5) * cs, 6)) bridge.stSlotCounts[tileIds[i]]++;
  bridge.stFires = [];
  scarletSmartTileBridge = bridge;
  smartTileWearBuffer = scarletWearBufferFor(bridge, wearCandStart);
  return bridge;
}

// Wear buffer is 128x128 over the whole 4000x3200 world (~31x25 world px per texel).
// World-pixel radius -> wear texels, clamped so stamps stay readable without turning into muddy blobs.
function smartTileWearRadiusTexels(worldRadiusPx) {
  const dm = state.dungeonMap;
  const texW = dm && dm.width ? dm.width / 127 : 31.5;
  return clamp(worldRadiusPx / texW, 1.8, 7.0);
}

// Reshape: combat wear is reserved for heavy moments only (sigil detonations, Blood Rite bursts,
// barricade / pillar shatters, boss / miniboss slams). Routine hits, kills, cleaves and bolts no longer stamp.
const SCARLET_WEAR = Object.freeze({
  // radii in world px (wear buffer is 128x128 over 4000x3200 -> ~31x25 world px per texel)
  sigil: { scorch: 0.58, crack: 0.32, wet: 0.0, r: 84 },
  bloodRite: { scorch: 0.95, crack: 1.0, wet: 0.10, r: 135 },
  barricade: { scorch: 0.95, crack: 1.0, wet: 0.12, r: 160 },
  bossSlam: { scorch: 0.88, crack: 1.0, wet: 0.05, r: 145 },
  monolithShatter: { scorch: 0.42, crack: 0.82, wet: 0.0, r: 128 },
  // Visual Polish Pass 2: Vespera's Glacial Cloister frost combat (frost / impact wear: wet = frost rime channel)
  frostLance: { scorch: 0.10, crack: 0.42, wet: 0.62, r: 70 },
  frostDetonate: { scorch: 0.14, crack: 0.70, wet: 0.85, r: 104 },
  frostShard: { scorch: 0.06, crack: 0.30, wet: 0.50, r: 60 },
  frostNova: { scorch: 0.16, crack: 0.66, wet: 0.90, r: 120 },
  frostKill: { scorch: 0.08, crack: 0.36, wet: 0.55, r: 64 },
  frostShatter: { scorch: 0.10, crack: 0.82, wet: 0.70, r: 128 },
});
const SCARLET_WEAR_HEAVY_KINDS = Object.freeze(["sigil", "bloodRite", "barricade", "bossSlam", "monolithShatter",
  "frostLance", "frostDetonate", "frostShard", "frostNova", "frostKill", "frostShatter"]);
const GLACIAL_FROST_WEAR_KINDS = Object.freeze(["frostLance", "frostDetonate", "frostShard", "frostNova", "frostKill", "frostShatter"]);
const smartTilePermanentWearFloor = new Uint8Array(128 * 128 * 4);
function markPermanentScarletFracture(wx, wy, worldRadiusPx) {
  const dm = state && state.dungeonMap;
  if (!dm || !dm.width || !dm.height) return;
  const cx = clamp((wx / dm.width) * 127, 0, 127);
  const cy = clamp((wy / dm.height) * 127, 0, 127);
  const rad = smartTileWearRadiusTexels(worldRadiusPx || 128);
  const rCeil = Math.ceil(rad);
  for (let ty = Math.max(0, Math.floor(cy - rCeil)); ty <= Math.min(127, Math.ceil(cy + rCeil)); ty++) {
    for (let tx = Math.max(0, Math.floor(cx - rCeil)); tx <= Math.min(127, Math.ceil(cx + rCeil)); tx++) {
      const d = Math.hypot(tx - cx, ty - cy) / Math.max(1, rad);
      if (d >= 1) continue;
      const w = (1 - d * d);
      const b = (ty * 128 + tx) * 4;
      smartTilePermanentWearFloor[b] = Math.max(smartTilePermanentWearFloor[b], Math.round(72 * w));
      smartTilePermanentWearFloor[b + 1] = Math.max(smartTilePermanentWearFloor[b + 1], Math.round(165 * w));
    }
  }
}

// Wear upload throttling: stamps are queued during the frame and flushed once per frame.
// Nearby same-frame stamps merge, and at most SMART_TILE_WEAR_UPLOADS_PER_FRAME (<= 4) texSubImage2D
// uploads happen per frame, so 30+ projectile waves never stall the render loop.
const SMART_TILE_WEAR_UPLOADS_PER_FRAME = 4;
let smartTileWearQueue = [];
let smartTileWearUploads = 0;
let smartTileWearMerged = 0;
let smartTileWearMaxUploadsInFrame = 0;
let smartTileWearFramesFlushed = 0;

function stampScarletWear(wx, wy, radiusTexels, wearOpts) {
  if (!isCrimsonDungeon() || !scarletSmartTileBridge || !scarletSmartTileBridge.isReady()) return;
  const dm = state.dungeonMap;
  if (!dm || !dm.width || !dm.height) return;
  const o = wearOpts || {};
  smartTileWearQueue.push({
    nx: clamp(wx / dm.width, 0, 1), ny: clamp(wy / dm.height, 0, 1), r: Math.max(1, radiusTexels),
    scorch: o.scorch || 0, crack: o.crack || 0, wet: o.wet || 0,
  });
  smartTileWearStamps++;
}

function flushScarletWearQueue() {
  if (!smartTileWearQueue.length) return 0;
  if (!scarletSmartTileBridge || !scarletSmartTileBridge.isReady()) { smartTileWearQueue = []; return 0; }
  const q = smartTileWearQueue;
  smartTileWearQueue = [];
  // 1. merge stamps whose centres fall within ~2.5 wear texels of each other
  const merged = [];
  for (const st of q) {
    let host = null;
    for (const m of merged) {
      if (Math.hypot((m.nx - st.nx) * 127, (m.ny - st.ny) * 127) <= 2.5) { host = m; break; }
    }
    if (!host) { merged.push({ ...st, n: 1 }); continue; }
    const n = host.n + 1;
    host.nx = (host.nx * host.n + st.nx) / n;
    host.ny = (host.ny * host.n + st.ny) / n;
    host.n = n;
    host.r = Math.min(7.0, Math.max(host.r, st.r) + 0.35);
    host.scorch = Math.min(1, Math.max(host.scorch, st.scorch) + 0.12 * Math.min(st.scorch, host.scorch));
    host.crack = Math.min(1, Math.max(host.crack, st.crack) + 0.12 * Math.min(st.crack, host.crack));
    host.wet = Math.min(1, Math.max(host.wet, st.wet) + 0.12 * Math.min(st.wet, host.wet));
    smartTileWearMerged++;
  }
  // 2. hard cap: keep merging the closest pair until <= 4 uploads remain
  while (merged.length > SMART_TILE_WEAR_UPLOADS_PER_FRAME) {
    let bi = 0, bj = 1, bd = Infinity;
    for (let i = 0; i < merged.length; i++) for (let j = i + 1; j < merged.length; j++) {
      const d = Math.hypot(merged[i].nx - merged[j].nx, merged[i].ny - merged[j].ny);
      if (d < bd) { bd = d; bi = i; bj = j; }
    }
    const a = merged[bi], b = merged[bj];
    const n = a.n + b.n;
    a.r = Math.min(7.0, Math.max(a.r, b.r) + bd * 127 * 0.5);
    a.nx = (a.nx * a.n + b.nx * b.n) / n;
    a.ny = (a.ny * a.n + b.ny * b.n) / n;
    a.n = n;
    a.scorch = Math.max(a.scorch, b.scorch); a.crack = Math.max(a.crack, b.crack); a.wet = Math.max(a.wet, b.wet);
    merged.splice(bj, 1);
    smartTileWearMerged++;
  }
  for (const m of merged) scarletSmartTileBridge.stampWear(m.nx, m.ny, m.r, { scorch: m.scorch, crack: m.crack, wet: m.wet });
  smartTileWearUploads += merged.length;
  smartTileWearUploadsThisFrame += merged.length;
  smartTileWearMaxUploadsInFrame = Math.max(smartTileWearMaxUploadsInFrame, merged.length);
  smartTileWearFramesFlushed++;
  return merged.length;
}

function stampScarletWearKind(wx, wy, kind, radiusScale) {
  const k = SCARLET_WEAR[kind];
  if (!k || !SCARLET_WEAR_HEAVY_KINDS.includes(kind)) return; // heavy moments only
  if (GLACIAL_FROST_WEAR_KINDS.includes(kind) && !isGlacialCloisterDungeon()) return;
  stampScarletWear(wx, wy, smartTileWearRadiusTexels(k.r * (radiusScale || 1)), { scorch: k.scorch, crack: k.crack, wet: k.wet });
  smartTileWearByKind[kind] = (smartTileWearByKind[kind] || 0) + 1;
}

// ---- Slow natural wear fade: ~10/255 per second (~25 s from full to clean), ticked every 0.5 s ----
const SMART_TILE_WEAR_DECAY_INTERVAL = 0.5;
const SMART_TILE_WEAR_DECAY_PER_SEC = 10; // 255 / 25.5 s
let smartTileWearBuffer = null;     // { gl, tex, data } captured wear CPU buffer
let smartTileWearCandidates = 0;
let smartTileWearDecayT = 0;
let smartTileWearDecays = 0;
let smartTileWearDecayUploads = 0;
let smartTileWearLevel = 0;         // sum of RGB wear over the buffer after the last tick
let smartTileWearUploadsThisFrame = 0;
function scarletWearLevel() {
  if (!smartTileWearBuffer) return 0;
  const d = smartTileWearBuffer.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
  return sum;
}
function stepScarletWearDecay(dt) {
  smartTileWearDecayT += dt;
  if (smartTileWearDecayT < SMART_TILE_WEAR_DECAY_INTERVAL) return;
  if (!smartTileWearBuffer || !scarletSmartTileBridge || !scarletSmartTileBridge.isReady()) { smartTileWearDecayT = 0; return; }
  // never exceed the <= 4 uploads/frame budget together with this frame's stamp flush
  if (smartTileWearUploadsThisFrame >= SMART_TILE_WEAR_UPLOADS_PER_FRAME) return;
  const elapsed = smartTileWearDecayT;
  smartTileWearDecayT = 0;
  const d = smartTileWearBuffer.data;
  const sub = Math.max(1, Math.round(SMART_TILE_WEAR_DECAY_PER_SEC * elapsed));
  let x0 = 128, y0 = 128, x1 = -1, y1 = -1, sum = 0;
  for (let p = 0; p < 128 * 128; p++) {
    const b = p * 4;
    let touched = false;
    for (let c = 0; c < 3; c++) {
      const v = d[b + c];
      const floorMin = smartTilePermanentWearFloor[b + c];
      if (v > floorMin) { d[b + c] = Math.max(floorMin, v - sub); touched = true; }
    }
    sum += d[b] + d[b + 1] + d[b + 2];
    if (touched) {
      const x = p & 127, y = p >> 7;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  smartTileWearLevel = sum;
  if (x1 < 0) return; // nothing worn: no upload
  // Re-upload through the bridge's own stampWear with zero amounts: it adds nothing but uploads the
  // stamped rect from the (now decayed) wear buffer into the wear texture. One upload per decay tick.
  const ccx = (x0 + x1) * 0.5, ccy = (y0 + y1) * 0.5;
  const rad = Math.max(1, Math.ceil(Math.max(ccx - x0, x1 - ccx, ccy - y0, y1 - ccy)) + 1);
  scarletSmartTileBridge.stampWear(ccx / 127, ccy / 127, rad, { scorch: 0, crack: 0, wet: 0 });
  smartTileWearDecays++;
  smartTileWearDecayUploads++;
  smartTileWearUploadsThisFrame++;
  smartTileWearMaxUploadsInFrame = Math.max(smartTileWearMaxUploadsInFrame, smartTileWearUploadsThisFrame);
}

// ---- Cellular automata reactivity (ice -> water beside FIRE / WATER, water -> electrified beside ELECTRIFIED_WATER) ----
function scarletCaReady() {
  return isCrimsonDungeon() && !!scarletSmartTileBridge && scarletSmartTileBridge.isReady() && !!scarletSmartTileBridge.ca && scarletSmartTileBridge.ca.isEnabled();
}

function scarletFrostStateAt(gx, gy) {
  return scarletSmartTileBridge.ca.getCell(gx, gy);
}

// Fire / heat (Cleave, braziers): frost within radius melts to water; returns melted cell count.
function scarletMeltFrost(wx, wy, radiusPx, source) {
  if (!scarletCaReady()) return 0;
  const ca = scarletSmartTileBridge.ca;
  const cs = state.dungeonMap.cellSize || 40;
  let melted = 0;
  for (const f of smartTileFrostCells) {
    if (Math.hypot(f.x - wx, f.y - wy) > radiusPx) continue;
    if (ca.getCell(f.gx, f.gy) !== ST_CA.ICE) continue;
    ca.setCell(f.gx, f.gy, ST_CA.WATER);
    melted++;
  }
  if (melted) {
    smartTileCa.melts += melted;
    if (source === "brazier") smartTileCa.brazierMelts += melted;
    // brief FIRE marker on a dry neighbour keeps the CA melt ripple spreading through the pool
    const gx = Math.floor(wx / cs), gy = Math.floor(wy / cs);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) {
      const x = gx + dx, y = gy + dy;
      if (ca.getCell(x, y) === ST_CA.DRY && !smartTileFrostCells.some((f) => f.gx === x && f.gy === y)) {
        ca.setCell(x, y, ST_CA.FIRE);
        scarletSmartTileBridge.stFires.push({ gx: x, gy: y, t: 0.6 });
        break;
      }
    }
    smartTileCa.fireTriggers++;
  }
  return melted;
}

// Shock (Sigil / Blood Rite): water within radius becomes electrified; frost is first melted by the arc heat.
function scarletShockPools(wx, wy, radiusPx) {
  if (!scarletCaReady()) return 0;
  const ca = scarletSmartTileBridge.ca;
  let shocked = 0;
  for (const f of smartTileFrostCells) {
    if (Math.hypot(f.x - wx, f.y - wy) > radiusPx) continue;
    const st = ca.getCell(f.gx, f.gy);
    if (st === ST_CA.WATER || st === ST_CA.ICE) {
      ca.setCell(f.gx, f.gy, ST_CA.ELECTRIFIED_WATER);
      shocked++;
    }
  }
  if (shocked) { smartTileCa.electrified += shocked; smartTileCa.shockTriggers++; }
  return shocked;
}

function stepScarletSmartTile(dt) {
  if (!scarletCaReady()) { smartTileWearUploadsThisFrame = 0; flushScarletWearQueue(); stepScarletWearDecay(dt); return; }
  const bridge = scarletSmartTileBridge;
  const ca = bridge.ca;
  // Lit braziers slowly thaw frost pools within their heat radius.
  bridge.stBrazierT = (bridge.stBrazierT || 0) + dt;
  if (bridge.stBrazierT >= 0.5) {
    bridge.stBrazierT = 0;
    if (Array.isArray(state.landmarks)) {
      for (const l of state.landmarks) {
        if (l.kind !== "brazier") continue;
        for (const f of smartTileFrostCells) {
          if (ca.getCell(f.gx, f.gy) !== ST_CA.ICE) continue;
          if (Math.hypot(f.x - l.x, f.y - l.y) > 105) continue;
          f.heat = (f.heat || 0) + 0.5;
          if (f.heat >= 14) scarletMeltFrost(f.x, f.y, 1, "brazier");
        }
      }
    }
  }
  // Electrified water relaxes back to plain water after a few seconds.
  bridge.stElecT = (bridge.stElecT || 0) + dt;
  ca.step(dt);
  for (let i = bridge.stFires.length - 1; i >= 0; i--) {
    const fr = bridge.stFires[i];
    fr.t -= dt;
    if (fr.t <= 0) {
      if (ca.getCell(fr.gx, fr.gy) === ST_CA.FIRE) ca.setCell(fr.gx, fr.gy, ST_CA.DRY);
      bridge.stFires.splice(i, 1);
    }
  }
  if (bridge.stElecT >= 0.5) {
    bridge.stElecT = 0;
    for (const f of smartTileFrostCells) {
      if (ca.getCell(f.gx, f.gy) !== ST_CA.ELECTRIFIED_WATER) { f.elec = 0; continue; }
      f.elec = (f.elec || 0) + 0.5;
      if (f.elec >= 2.0) { ca.setCell(f.gx, f.gy, ST_CA.WATER); f.elec = 0; }
    }
  }
  const dirty = ca.consumeDirtyRect();
  if (dirty) bridge.renderer.syncSim(ca.getGrid(), dirty);
  stepScarletShockDamage(dt);
  stepScarletTransientLights(dt);
  smartTileWearUploadsThisFrame = 0;
  flushScarletWearQueue();
  stepScarletWearDecay(dt);
}

// Electrified basins deal ticking shock damage (through the real damageEnemy pipeline) to enemies wading in them.
let smartTileElectrifiedShockHits = 0;
let smartTileShockKills = 0;
function scarletCellElectrified(wx, wy) {
  if (!scarletCaReady()) return false;
  const cs = state.dungeonMap.cellSize || 40;
  return scarletSmartTileBridge.ca.getCell(Math.floor(wx / cs), Math.floor(wy / cs)) === ST_CA.ELECTRIFIED_WATER;
}
function stepScarletShockDamage(dt) {
  if (!scarletCaReady() || !Array.isArray(state.enemies)) return;
  for (const e of state.enemies) {
    if (!e || e.dead) continue;
    if (!scarletCellElectrified(e.x, e.y)) { e._shockT = 0; continue; }
    e._shockT = (e._shockT || 0) + dt;
    if (e._shockT < 0.4) continue;
    e._shockT = 0;
    const dmg = e.isBoss ? 2 : 3;
    e._shockTick = true;
    damageEnemy(e, dmg, e.x, e.y - 30, { knock: 0, particles: "frostspark", sound: "hit", move: "sigil" });
    e._shockTick = false;
    smartTileElectrifiedShockHits++;
    if (e.dead || e.hp <= 0) smartTileShockKills++;
    fx.burst("iceshatter", e.x, e.y - e.h * 0.5, { count: 4, blend: "lighter", colorOverLife: ["#ffffff", "#8fe6ff", "#3aa0ff"] });
  }
}

// Short-lived Smart Tile combat flashes (radius 90-140 px, 120-180 ms decay) for heavy moments only:
// Sigil detonations, Blood Rite bursts, boss slams, barricade shatters. Never basic cleaves / slashes / bolts.
let smartTileTransientLights = [];
let smartTileTransientSpawned = 0;
let smartTileCombatFlashSeq = 0;
function addScarletTransientLight(x, y, o) {
  if (!isCrimsonDungeon() || !scarletSmartTileBridge || !scarletSmartTileBridge.isReady()) return;
  const q = o || {};
  if (smartTileTransientLights.length >= 12) smartTileTransientLights.shift();
  smartTileTransientLights.push({
    x, y,
    radius: clamp(q.radius || 120, 90, 140),
    intensity: q.intensity || 2.2,
    color: q.color || [1.0, 0.55, 0.25],
    life: clamp(q.life || 0.15, 0.12, 0.18),
    t: 0,
    seq: smartTileCombatFlashSeq++,
    kind: q.kind || "heavy",
  });
  smartTileTransientSpawned++;
}
// Visual Polish Pass 2: Vespera's weapons / projectiles / kills light the Smart Tile floor (cool cyan-ice) and
// leave frost wear, matching Scarlet Nave's heavy-moment combat lights. Throttled per kind so lance volleys and
// orbiting shards never flood the 6 combat slots.
const GLACIAL_COMBAT_LIGHT_COLOR = Object.freeze([0.45, 0.88, 1.0]);
const GLACIAL_COMBAT_FX = Object.freeze({
  frostLance: { gap: 0.22, radius: 112, intensity: 1.9, life: 0.15 },
  frostDetonate: { gap: 0.18, radius: 140, intensity: 2.6, life: 0.18 },
  frostShard: { gap: 0.30, radius: 100, intensity: 1.6, life: 0.14 },
  frostNova: { gap: 0.20, radius: 140, intensity: 2.5, life: 0.18 },
  frostKill: { gap: 0.16, radius: 104, intensity: 1.8, life: 0.14 },
});
const glacialCombatFxLast = {};
let glacialCombatFxSpawned = 0;
function glacialCombatFx(x, y, kind) {
  if (!isGlacialCloisterDungeon()) return false;
  const c = GLACIAL_COMBAT_FX[kind];
  if (!c) return false;
  const now = state ? state.t : 0;
  const last = glacialCombatFxLast[kind];
  if (last !== undefined && now >= last && now - last < c.gap) return false;
  glacialCombatFxLast[kind] = now;
  addScarletTransientLight(x, y, { radius: c.radius, intensity: c.intensity, color: GLACIAL_COMBAT_LIGHT_COLOR.slice(), life: c.life, kind });
  stampScarletWearKind(x, y, kind);
  glacialCombatFxSpawned++;
  return true;
}
function stepScarletTransientLights(dt) {
  for (let i = smartTileTransientLights.length - 1; i >= 0; i--) {
    smartTileTransientLights[i].t += dt;
    if (smartTileTransientLights[i].t >= smartTileTransientLights[i].life) smartTileTransientLights.splice(i, 1);
  }
}

// Slot 1 carpet (reshape): grounded walking, no footstep spark particles.
let smartTileCarpetSteps = 0; // stays 0: footstep sparks removed in the reshape pass
// Split-budget lighting (reshape): slots 0-9 = persistent room lights (Crimson's aura + nearest braziers,
// sconces, uncollected POIs), slots 10-15 = heavy combat flashes (Sigil, Blood Rite, boss slam, barricade
// shatter) + melted / electrified basin glow. Combat flashes never evict persistent room lights.
const SMART_TILE_PERSISTENT_LIGHT_SLOTS = 10;
const SMART_TILE_COMBAT_LIGHT_SLOTS = 6;
const SMART_TILE_EDGE_FADE_PX = 120;
let smartTilePersistentLightCount = 0;
let smartTileCombatLightCount = 0;
let smartTilePersistentEvictions = 0; // persistent lights dropped because of combat flashes (must stay 0)
let smartTileBasinPersistentCount = 0; // static basin glows kept in persistent slots 0-9
let smartTileBasinCombatSlotCount = 0; // static basin glows occupying combat slots 10-15 (must stay 0)
function stSmooth(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
function collectSmartTileLights(vx, vy) {
  const cx = vx + VIEW_W * 0.5;
  const cy = vy + VIEW_H * 0.5;
  const t = state ? state.t : 0;
  // soft viewport-edge fade: full inside, fades over ~120 px as a light nears / passes the viewport edge
  const edgeFade = (x, y) => {
    const dx = Math.min(x - vx, vx + VIEW_W - x);
    const dy = Math.min(y - vy, vy + VIEW_H - y);
    return stSmooth(-SMART_TILE_EDGE_FADE_PX, 40, dx) * stSmooth(-SMART_TILE_EDGE_FADE_PX, 40, dy);
  };
  // calm candlelight: 7% amplitude, ~1.3 Hz (8.2 rad/s) with a soft 1.45 Hz (9.1 rad/s) harmonic, no strobe
  const flame = (ph, amp) => 1 - amp * (0.5 + 0.5 * (0.68 * Math.sin(t * 8.2 + ph) + 0.32 * Math.sin(t * 9.1 + ph * 1.7 + 1.3)));

  // ---- Persistent room lights ----
  const persistent = [];
  let aura = null;
  if (state && state.hero) {
    const breathe = 0.96 + 0.04 * Math.sin(t * 2.4);
    const isGlacial = isGlacialCloisterDungeon();
    aura = isGlacial
      ? { x: state.hero.x, y: state.hero.y - 24, radius: 220, intensity: 0.46 * breathe, color: [0.80, 0.89, 0.96], z: 82 }
      : { x: state.hero.x, y: state.hero.y - 24, radius: 155, intensity: 0.42 * breathe, color: [0.96, 0.86, 0.72], z: 82 };
  }
  const addRoom = (x, y, radius, intensity, color, z) => {
    const fade = edgeFade(x, y);
    if (fade <= 0.01) return;
    persistent.push({ x, y, radius, intensity: intensity * fade, color, z, d: Math.hypot(x - cx, y - cy) });
  };
  const isGlac = isGlacialCloisterDungeon();
  const waveInt = getWaveChoreographyIntensity();
  const brazierCol = [
    1.0 - 0.14 * waveInt,
    0.70 - 0.46 * waveInt,
    0.34 + 0.22 * waveInt,
  ];
  if (state && Array.isArray(state.landmarks)) {
    for (const l of state.landmarks) {
      if (l.kind !== "brazier" || !l.light) continue;
      if (isGlac) addRoom(l.x, l.y - 42, 260, 0.46 * flame(l.light.phase || 0, 0.06), [0.78, 0.89, 0.98], 78);
      else addRoom(l.x, l.y - 36, 150, (0.40 + 0.02 * waveInt) * flame(l.light.phase || 0, 0.06 + 0.02 * waveInt), brazierCol, 74);
    }
  }
  if (state && Array.isArray(state.reliquaryMonoliths)) {
    for (const m of state.reliquaryMonoliths) {
      if (m.state !== "cracked") continue;
      if (isGlac) addRoom(m.x, m.y - 24, 110, 0.40 * flame(m.x * 0.017, 0.07), [0.42, 0.85, 1.0], 60);
      else addRoom(m.x, m.y - 24, 80, 0.36 * flame(m.x * 0.017, 0.07), [0.96, 0.22, 0.44], 60);
    }
  }
  if (state && Array.isArray(state.dungeonSconces)) {
    for (const sc of state.dungeonSconces) {
      if (isGlac) addRoom(sc.x, sc.y, 200, 0.40 * flame(sc.phase || 0, 0.06), [0.78, 0.88, 0.96], 72);
      else addRoom(sc.x, sc.y, 130, 0.38 * flame(sc.phase || 0, 0.06), [0.95, 0.82, 0.64], 68);
    }
  }
  if (state && state.dungeonMap && Array.isArray(state.dungeonMap.pois)) {
    for (const poi of state.dungeonMap.pois) {
      if (poi.collected) continue;
      if (isGlac) addRoom(poi.x, poi.y - 12, 185, 0.42, [0.80, 0.89, 0.96], 70);
      else addRoom(poi.x, poi.y - 12, 130, 0.38, hexToRgb01(poi.lightColor || "#facc15"), 68);
    }
  }
  // Visual Polish Pass 2: static ritual basin glow lives in the persistent room-light pool (slots 0-9), so all
  // 6 combat slots (10-15) stay exclusively available for combat flashes.
  smartTileBasinPersistentCount = 0;
  smartTileBasinCombatSlotCount = 0;
  if (scarletCaReady()) {
    const ca = scarletSmartTileBridge.ca;
    for (const bs of smartTileBasins) {
      let water = 0, elec = 0;
      for (const f of bs.cells) {
        const st = ca.getCell(f.gx, f.gy);
        if (st === ST_CA.WATER) water++;
        else if (st === ST_CA.ELECTRIFIED_WATER) elec++;
      }
      const wet = water + elec;
      if (!wet) continue;
      const frac = wet / Math.max(1, bs.cells.length);
      const pulse = 0.94 + 0.06 * Math.sin(t * 8.2 + bs.gx0);
      const before = persistent.length;
      if (elec > 0) addRoom(bs.cx, bs.cy, 170 + 110 * frac, 1.25 * pulse * (0.55 + 0.45 * (elec / Math.max(1, bs.cells.length))), [0.45, 0.85, 1.0], 60);
      else addRoom(bs.cx, bs.cy, 150 + 100 * frac, 0.8 * pulse * (0.5 + 0.5 * frac), [0.55, 0.80, 1.0], 72);
      if (persistent.length > before) {
        persistent[persistent.length - 1].basin = true;
        // basins are static room fixtures: rank them just behind nearby room lights but never let them evict the hero aura
        persistent[persistent.length - 1].d += 60;
      }
    }
  }
  persistent.sort((a, b) => a.d - b.d);
  const roomSlots = SMART_TILE_PERSISTENT_LIGHT_SLOTS - (aura ? 1 : 0);
  // smooth distance fade near the slot cutoff: the last kept room lights fade toward the first dropped one
  if (persistent.length > roomSlots && roomSlots >= 2) {
    const cut = persistent[roomSlots].d;             // nearest light that does not fit
    const band = persistent[roomSlots - 2].d;        // fade starts at the 2nd-to-last kept light's distance
    for (let i = 0; i < roomSlots; i++) {
      const L = persistent[i];
      if (L.d > band) L.intensity *= 1 - 0.85 * stSmooth(band, Math.max(cut, band + 1), L.d);
    }
  }
  const keptRoom = persistent.slice(0, roomSlots);
  const out = [];
  if (aura) out.push(aura);
  for (const L of keptRoom) {
    out.push({ x: L.x, y: L.y, radius: L.radius, intensity: L.intensity, color: L.color, z: L.z });
    if (L.basin) smartTileBasinPersistentCount++;
  }
  smartTilePersistentLightCount = out.length;

  // ---- Combat flashes (slots 10-15) ----
  const combat = [];
  const addCombat = (x, y, radius, intensity, color, z, prio) => {
    if (intensity <= 0.01) return;
    if (x + radius < vx - 40 || x - radius > vx + VIEW_W + 40 || y + radius < vy - 40 || y - radius > vy + VIEW_H + 40) return;
    combat.push({ x, y, radius, intensity, color, z, score: Math.hypot(x - cx, y - cy) - prio * 1e6 });
  };
  for (const tl of smartTileTransientLights) {
    const k = Math.max(0, 1 - tl.t / tl.life);
    if (k <= 0.02) continue;
    addCombat(tl.x, tl.y, tl.radius, tl.intensity * k, tl.color, 46, 3);
  }
  // (static basin glow moved to the persistent room-light pool above: Visual Polish Pass 2)
  combat.sort((a, b) => a.score - b.score);
  const keptCombat = combat.slice(0, SMART_TILE_COMBAT_LIGHT_SLOTS);
  smartTileCombatLightCount = keptCombat.length;
  for (const L of keptCombat) out.push({ x: L.x, y: L.y, radius: L.radius, intensity: L.intensity, color: L.color, z: L.z });
  smartTileLastLightCount = out.length;
  return out;
}

if (typeof Image !== "undefined" && typeof fetch === "function") {
  loadSmartTilePack(SMART_TILE_PACK_URL, { loadLock: true }).then((pack) => {
    scarletSmartTilePack = pack;
    if (isScarletStageOnly() && !scarletSmartTileBridge) {
      initScarletSmartTileBridge(state.dungeonMap);
      if (scarletSmartTileBridge && scarletSmartTileBridge.isReady()) {
        lighting.ambient("#1c0812", 0.22);
      }
    }
  }).catch((err) => {
    scarletSmartTileLoadError = err ? String(err.message || err) : "load error";
  });
  loadSmartTilePack(GLACIAL_TILE_PACK_URL, { loadLock: true }).then((pack) => {
    glacialSmartTilePack = pack;
    if (isGlacialCloisterDungeon() && !scarletSmartTileBridge) {
      initScarletSmartTileBridge(state.dungeonMap);
      if (scarletSmartTileBridge && scarletSmartTileBridge.isReady()) {
        lighting.ambient("#091626", 0.22);
      }
    }
  }).catch((err) => {
    glacialSmartTileLoadError = err ? String(err.message || err) : "load error";
  });
  loadSmartTilePack(CONSERVATORY_TILE_PACK_URL, { loadLock: true }).then((pack) => {
    conservatorySmartTilePack = pack;
    if (isConservatoryDungeon() && !scarletSmartTileBridge) {
      initScarletSmartTileBridge(state.dungeonMap);
      if (scarletSmartTileBridge && scarletSmartTileBridge.isReady()) {
        lighting.ambient("#071810", 0.22);
      }
    }
  }).catch((err) => {
    conservatorySmartTileLoadError = err ? String(err.message || err) : "load error";
  });
}
const CONSERVATORY_THEME = Object.freeze({
  bg: "#0e1615",
  wallFill: "#16201b",
  wallRim: "#52635a",
  floorPrimary: "#14261c",
  floorSecondary: "#1a3124",
  barricadeFill: "#4d8a58",
  fogFill: "rgba(5, 16, 10, 0.88)",
  landmarkGlow: "#68ffaa",
});
const GLACIAL_CLOISTER_THEME = Object.freeze({
  bg: "#0e141c",
  wallFill: "#161e28",
  wallRim: "#54616e",
  floorPrimary: "#162436",
  floorSecondary: "#1c2e44",
  barricadeFill: "#4a89b8",
  fogFill: "rgba(5, 11, 20, 0.88)",
  landmarkGlow: "#7ee8ff",
});
const SCARLET_NAVE_THEME = Object.freeze({
  bg: "#10131a",
  wallFill: "#1d1b22",
  wallRim: "#685c57",
  floorPrimary: "#2e1620",
  floorSecondary: "#371b27",
  barricadeFill: "#b86b24",
  fogFill: "rgba(12, 5, 9, 0.88)",
  landmarkGlow: "#ff9b42",
});

// Engine Front Door v1.13 (Scarlet Nave): Animation System v1 DSL + Combat Mastery v1 + Spatial Grid v1 + UI System v3.1 helpers.
const NAVE_ANIM_DSL = [
  "step 1/60",
  "clip hero_idle fps 6 loop",
  "  frames 0 1 2 3",
  "clip hero_run fps 10 loop",
  "  frames 0 1 2 3 4 5",
  "clip hero_strike fps 18 once",
  "  frames 0 1 2",
  "clip simp_hover fps 8 loop",
  "  frames 0 1 2 3",
].join("\n");
const NAVE_MASTERY_MULT = Object.freeze({ scrap: 1.0, honed: 1.06, mastered: 1.12, legendary: 1.20 });
const NAVE_MASTERY_COLOR = Object.freeze({ scrap: "#c99a86", honed: "#e8c47a", mastered: "#ff88a8", legendary: "#ffe47a" });

function initScarletNaveV113() {
  const grid = createSpatialHashGrid({ cellSize: DEFAULT_CELL_SIZE });
  const popupPool = createPool(() => ({ x: 0, y: 0, text: "", t: 0, color: "#ffe38c", _pooled: true }), {
    initial: 24, max: 180,
    reset(p, x, y, text, color) { p.x = x; p.y = y; p.text = text; p.t = 0; p.color = color || "#ffe38c"; },
  });
  const gemPool = createPool(() => ({ x: 0, y: 0, vx: 0, vy: 0, xp: 1, tier: "gemGreen", bob: 0, _pooled: true }), {
    initial: 40, max: 400,
    reset(g, x, y, xp, tier, bob) { g.x = x; g.y = y; g.vx = 0; g.vy = 0; g.xp = xp; g.tier = tier; g.bob = bob; },
  });
  const boltPool = createPool(() => ({
    kind: "bolt", _tid: "", x: 0, y: 0, vx: 0, vy: 0, angle: 0, dmg: 0, knock: 0,
    r: 9, life: 1, pierce: 0, pierceLeft: 1, hit: new Set(), fx: null, dead: false,
    simpBolt: false, behaviors: null, _pooled: true,
    bounds() { return { x: this.x - this.r, y: this.y - this.r, w: this.r * 2, h: this.r * 2 }; },
  }), {
    initial: 16, max: 160,
    reset(b, cfg) {
      b.kind = cfg.kind || "bolt"; b._tid = cfg._tid || "";
      b.x = cfg.x; b.y = cfg.y; b.vx = cfg.vx; b.vy = cfg.vy; b.angle = cfg.angle;
      b.dmg = cfg.dmg; b.knock = cfg.knock || 0; b.r = cfg.r || 9; b.life = cfg.life || 1;
      b.pierce = cfg.pierce || 0; b.pierceLeft = cfg.pierceLeft === undefined ? 1 : cfg.pierceLeft;
      b.hit.clear(); b.fx = cfg.fx || null; b.dead = false;
      b.simpBolt = !!cfg.simpBolt; b.behaviors = cfg.behaviors || null;
      delete b._box;
    },
  });
  const anim = animationSystem.createAnimation(NAVE_ANIM_DSL);
  const idlePlayer = anim.play("hero_idle");
  const runPlayer = anim.play("hero_run");
  const simpPlayer = anim.play("simp_hover");
  const cm = combatMastery.createCombat({
    config: { thresholds: { honed: 30, mastered: 90, legendary: 200 }, comboGap: 90 },
    gear: {
      scarlet_blade: {
        slot: "weapon", weight: 18, mods: { run: 0.04 },
        tiers: {
          honed: { rules: ["riposte"] },
          mastered: { rules: ["riposte", "iron-poise"] },
          legendary: { rules: ["riposte", "iron-poise", "second-wind"] },
        },
      },
      covenant_veil: { slot: "body", weight: 10, mods: { run: 0.02 } },
    },
    moves: {
      cleave: { w: 0, a: 2, r: 0, damage: 18, posture: 12 },
      bolt: { w: 0, a: 2, r: 0, damage: 12, posture: 8 },
      sigil: { w: 0, a: 2, r: 0, damage: 14, posture: 10 },
    },
    combos: {
      crimson_flurry: ["cleave", "cleave"],
      sanguine_chain: ["cleave", "bolt"],
      blood_rite: ["sigil", "cleave"],
    },
  });
  cm.fighter({ id: "crimson", hp: 99999 });
  cm.fighter({ id: "horde", hp: 99999 });
  const bladeUid = cm.give("crimson", "scarlet_blade");
  const veilUid = cm.give("crimson", "covenant_veil");
  cm.equip("crimson", bladeUid);
  cm.equip("crimson", veilUid);
  cm.events(); // clear initial equip events
  const uiDirty = uiSystem.createDirty({ dirty: ["mastery", "toast"] });
  return {
    grid,
    enemyById: new Map(),
    popupPool,
    gemPool,
    boltPool,
    anim,
    idlePlayer,
    runPlayer,
    simpPlayer,
    strikePlayer: null,
    cm,
    bladeUid,
    uiDirty,
    tier: "scrap",
    xp: 0,
    nextXp: 30,
    combos: 0,
    lastCombo: "",
    comboT: 0,
    spatialQueries: 0,
    spatialInserts: 0,
    spatialLastSize: 0,
    masteryHits: 0,
    toastsShown: 0,
  };
}

function pushPopup(x, y, text, color) {
  if (isCrimsonDungeon() && state.naveV113 && state.naveV113.popupPool) {
    const p = state.naveV113.popupPool.acquire(x, y, text, color || "#ffe38c");
    if (p) { state.popups.push(p); return; }
  }
  state.popups.push({ x, y, text, t: 0, color: color || "#ffe38c" });
}

// Visual Polish Pass 2: Combat Mastery HUD strings are themed per waifu (no Crimson leakage on Vespera / Drya).
const MASTERY_COMBO_LABELS = Object.freeze({
  vespera: Object.freeze({ "CRIMSON FLURRY": "GLACIAL FLURRY", "SANGUINE CHAIN": "FROSTBITE CHAIN", "BLOOD RITE": "WINTER RITE" }),
  drya: Object.freeze({ "CRIMSON FLURRY": "BRIAR FLURRY", "SANGUINE CHAIN": "VERDANT CHAIN", "BLOOD RITE": "WILDGROWTH RITE" }),
});
function masteryComboLabel(combo) {
  const c = String(combo || "");
  const map = state && MASTERY_COMBO_LABELS[state.runWaifu];
  return (map && map[c]) || c;
}
function masteryWeaponLabel() {
  if (isVespera()) return "FROST LANCE";
  if (isDrya()) return "BRIAR WHIP";
  return "SCARLET BLADE";
}
function naveMasteryDamageMul() {
  if (!isCrimsonDungeon() || !state.naveV113) return 1;
  return NAVE_MASTERY_MULT[state.naveV113.tier] || 1;
}

function recordNaveMasteryHit(moveId, killed) {
  if (!isCrimsonDungeon() || !state.naveV113) return;
  const nv = state.naveV113;
  const cm = nv.cm;
  const mv = (moveId === "bolt" || moveId === "sigil") ? moveId : "cleave";
  // Ensure horde dummy never runs out of HP and crimson stays ready for deterministic mastery tracking
  if (cm.read("horde").hp < 200) {
    const snap = cm.snapshot();
    for (const f of snap.f) { if (f.id === "horde") { f.hp = 99999; f.posture = 0; f.state = "idle"; f.kd = null; } }
    cm.restore(snap);
  }
  cm.control("crimson", { attack: mv });
  cm.step();
  const res = cm.hit("crimson", "horde");
  cm.control("crimson", null);
  cm.step();
  cm.step();
  if (res && res.applied) {
    nv.masteryHits += 1;
    if (killed) cm.upgrade("crimson", nv.bladeUid, 2);
  }
  if (nv.anim && mv === "cleave") {
    nv.strikePlayer = nv.anim.play("hero_strike");
  }
  const evs = cm.events();
  for (const ev of evs) {
    if (ev.k === "combo") {
      nv.combos += 1;
      nv.lastCombo = String(ev.combo || "COMBO").replace(/_/g, " ").toUpperCase();
      nv.comboT = 2.6;
      nv.uiDirty.mark("mastery");
      if (nv.lastCombo.includes("BLOOD RITE") && state.hero) {
        const hh = state.hero;
        if (Array.isArray(state.reliquaryMonoliths)) {
          for (const rm of state.reliquaryMonoliths) {
            if (rm.state !== "shattered" && dist(hh.x, hh.y, rm.x, rm.y) <= 260) {
              damageReliquaryMonolith(rm, 65, "player", hh.x, hh.y);
            }
          }
        }
        stampScarletWearKind(hh.x, hh.y, "bloodRite");
        scarletShockPools(hh.x, hh.y, 190);
        addScarletTransientLight(hh.x, hh.y - 24, { radius: 140, intensity: 2.8, color: [1.0, 0.80, 0.42], life: 0.18, kind: "bloodRite" });
        juiceLight(hh.x, hh.y - 24, { color: "#ffcf6a", radius: 300, intensity: 1.8, life: 0.45 });
      }
    }
  }
  const m = cm.mastery("crimson");
  const wp = m && m.pieces ? m.pieces[0] : null;
  if (wp) {
    const prevTier = nv.tier;
    nv.tier = wp.tier || "scrap";
    nv.xp = wp.xp || 0;
    nv.nextXp = wp.next || 200;
    if (nv.uiDirty.watch("tier", nv.tier, "mastery") && prevTier !== nv.tier) {
      nv.uiDirty.mark("toast");
      nv.toastsShown += 1;
      toasts.push("MASTERY RANK UP · " + masteryWeaponLabel() + " [" + nv.tier.toUpperCase() + "]!");
      pushPopup(state.hero.x, state.hero.y - HERO_H - 18, "MASTERY: " + nv.tier.toUpperCase() + "!", NAVE_MASTERY_COLOR[nv.tier] || "#ffe47a");
      if (state.hero) {
        juiceLight(state.hero.x, state.hero.y - 24, { color: "#ffd27a", radius: 340, intensity: 1.9, life: 0.6 });
      }
    }
  }
}
function bossHpScale() { return fastMode ? 0.35 : 1; }
// Progression System v1.1: ?fast=1 (or Title Mode toggle) runs pacing time 10x, so the 10-minute 6-ring arc plays in ~60 s.
function progTimeScale() { return fastMode ? 10 : 1; }

const E = createEngine({
  canvas: "c", seed: SEED, viewW: VIEW_W, viewH: VIEW_H,
  input: [
    "action left KeyA ArrowLeft",
    "action right KeyD ArrowRight",
    "action up KeyW ArrowUp",
    "action down KeyS ArrowDown",
    "action holdMouse Mouse0",
    "action pick1 Digit1",
    "action pick2 Digit2",
    "action pick3 Digit3",
    "action confirm Space Enter",
    "action pause Escape",
    "action restart KeyR",
  ].join("\n"),
  effects: {
    maxParticles: 1024,
    presets: {
      ember: { count: 1, speed: [14, 34], angle: [-Math.PI * 0.72, -Math.PI * 0.28], life: [1.4, 2.6], size: [1.5, 3], grow: 0.4,
        gravity: -14, drag: 0.4, alpha: 0.42, shape: "circle", blend: "lighter", colorOverLife: ["#fff4d6", "#ff9a3c", "#d82818"] },
      dust: { count: 1, speed: [4, 12], angle: [0, Math.PI * 2], life: [2.8, 4.5], size: [1.0, 1.8], grow: 1,
        gravity: -3, drag: 0.2, alpha: 0.3, shape: "circle", color: ["#c9b8c8", "#a898b0", "#e0c8b8"] },
      blood: { count: 6, speed: [60, 190], angle: [0, Math.PI * 2], life: [0.22, 0.45], size: [2, 4], grow: 0.5,
        gravity: 260, drag: 2.2, alpha: 0.9, shape: "circle", color: ["#c8102e", "#8e0b22", "#ff3b4e"] },
      deathburst: { count: 10, speed: [80, 260], angle: [0, Math.PI * 2], life: [0.26, 0.5], size: [2.5, 5], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 160, drag: 2.5, alpha: 0.42, shape: "diamond", blend: "lighter", colorOverLife: ["#fff4d6", "#ff5a3c", "#c8102e"] },
      slashspark: { count: 7, speed: [140, 320], angle: [0, Math.PI * 2], life: [0.14, 0.28], size: [2, 3.8], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 0, drag: 3.0, alpha: 0.42, shape: "spark", blend: "lighter", colorOverLife: ["#ffffff", "#ffd27a", "#ff4a3a"] },
      goldburst: { count: 12, speed: [90, 300], angle: [0, Math.PI * 2], life: [0.34, 0.68], size: [2.5, 5.5], sizeCurve: "popExpand", alphaCurve: "fadeTail",
        gravity: 100, drag: 2.0, alpha: 0.45, shape: "diamond", blend: "lighter", colorOverLife: ["#ffffff", "#ffd27a", "#ff6a2a"] },
      cleaveflare: { count: 10, speed: [160, 380], angle: [0, Math.PI * 2], life: [0.16, 0.32], size: [2.2, 4.5], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 30, drag: 2.6, alpha: 0.42, shape: "spark", blend: "lighter", colorOverLife: ["#ffffff", "#ffd27a", "#ff3a5a"] },
      boltimpact: { count: 8, speed: [140, 340], angle: [0, Math.PI * 2], life: [0.16, 0.32], size: [2.2, 4.5], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 40, drag: 2.8, alpha: 0.42, shape: "diamond", blend: "lighter", colorOverLife: ["#ffffff", "#ff6a9a", "#c8102e"] },
      frostspark: { count: 7, speed: [120, 300], angle: [0, Math.PI * 2], life: [0.15, 0.3], size: [2, 3.8], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 20, drag: 3.0, alpha: 0.42, shape: "diamond", blend: "lighter", colorOverLife: ["#ffffff", "#9fe8ff", "#3a7bff"] },
      iceshatter: { count: 10, speed: [90, 280], angle: [0, Math.PI * 2], life: [0.26, 0.54], size: [2.2, 4.8], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 120, drag: 2.2, alpha: 0.42, shape: "diamond", blend: "lighter", colorOverLife: ["#ffffff", "#bff4ff", "#4f8dff"] },
      frostdust: { count: 1, speed: [8, 26], angle: [Math.PI * 0.6, Math.PI * 1.4], life: [0.4, 0.8], size: [1.5, 3], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 30, drag: 1.2, alpha: 0.40, shape: "diamond", blend: "lighter", colorOverLife: ["#ffffff", "#a8ecff", "#5a8cff"] },
      snowfall: { count: 1, speed: [10, 26], angle: [Math.PI * 0.38, Math.PI * 0.62], life: [3.2, 5.2], size: [1.4, 3.0], grow: 1,
        gravity: 4, drag: 0.15, alpha: 0.38, shape: "circle", blend: "lighter", colorOverLife: ["#ffffff", "#c8f0ff", "#7fb8ff"] },
      lanternfrost: { count: 1, speed: [10, 26], angle: [-Math.PI * 0.7, -Math.PI * 0.3], life: [1.2, 2.2], size: [1.2, 2.6], grow: 0.4,
        gravity: -8, drag: 0.4, alpha: 0.40, shape: "diamond", blend: "lighter", colorOverLife: ["#ffffff", "#9ff0ff", "#3f8fe8"] },
      thornspark: { count: 7, speed: [120, 310], angle: [0, Math.PI * 2], life: [0.16, 0.32], size: [2, 4.0], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 25, drag: 2.8, alpha: 0.42, shape: "spark", blend: "lighter", colorOverLife: ["#f6ffd0", "#4dff88", "#128a42"] },
      sporeburst: { count: 10, speed: [70, 250], angle: [0, Math.PI * 2], life: [0.24, 0.50], size: [2.2, 4.8], sizeCurve: "popExpand", alphaCurve: "fadeTail",
        gravity: 40, drag: 2.2, alpha: 0.42, shape: "circle", blend: "lighter", colorOverLife: ["#fff6b8", "#5aff8c", "#188f46"] },
      leafdust: { count: 1, speed: [10, 28], angle: [Math.PI * 0.6, Math.PI * 1.4], life: [0.45, 0.85], size: [1.6, 3.2], sizeCurve: "shrink", alphaCurve: "fadeTail",
        gravity: 22, drag: 1.2, alpha: 0.40, shape: "diamond", blend: "lighter", colorOverLife: ["#f2ffba", "#4dff88", "#1d9c4c"] },
      pollen: { count: 1, speed: [8, 22], angle: [-Math.PI * 0.8, -Math.PI * 0.2], life: [3.0, 5.0], size: [1.4, 2.8], grow: 1,
        gravity: -4, drag: 0.2, alpha: 0.38, shape: "circle", blend: "lighter", colorOverLife: ["#fff4b0", "#6bff95", "#24a855"] },
      lanternemerald: { count: 1, speed: [10, 26], angle: [-Math.PI * 0.7, -Math.PI * 0.3], life: [1.2, 2.2], size: [1.3, 2.8], grow: 0.4,
        gravity: -10, drag: 0.4, alpha: 0.40, shape: "diamond", blend: "lighter", colorOverLife: ["#f4ffb8", "#52ff88", "#158f43"] },
      bossnova: { count: 12, speed: [120, 440], angle: [0, Math.PI * 2], life: [0.40, 0.80], size: [3.0, 6.5], sizeCurve: "popExpand", alphaCurve: "fadeTail",
        gravity: 50, drag: 1.7, alpha: 0.45, shape: "spark", blend: "lighter", colorOverLife: ["#ffffff", "#ffd27a", "#ff5a3c", "#c8102e"] },
    },
  },
  impact: { masses: { hero: 3, imp: 1, shambler: 2.2, wisp: 0.8, crawler: 1.6, gourd: 1.8, boss: 6, slash: 2, sigil: 1.2, bolt: 1.1 } },
  audio: {
    sound: [
      "snd slash noise d 0.16 a 0.004 v 0.45 bp 1800>700 vary 2 0.08 max 4",
      "snd sigil tri f 880>1320 d 0.09 a 0.002 v 0.22 vary 3 0.1 max 4",
      "snd bolt saw f 920>380 d 0.11 a 0.002 v 0.26 lp 2200 vary 3 0.08 max 5",
      "snd hit square f 220>110 d 0.08 a 0.002 v 0.25 vary 2 0.1 max 6",
      "snd kill noise d 0.28 a 0.003 v 0.5 lp 1400>300 + sine f 160>60 d 0.22 v 0.35 vary 2 0.08 max 5",
      "snd hurt saw f 180>70 d 0.3 a 0.004 v 0.5 lp 900 vary 1 0.05 max 2",
      "snd gem sine f 660>990 d 0.08 a 0.002 v 0.2 vary 4 0.06 max 6",
      "snd heal tri f 520>1040 d 0.24 a 0.004 v 0.35 vary 1 0.04 max 2",
      "snd levelup tri f 440>880 d 0.35 a 0.005 v 0.4 + sine f 660>1320 d 0.3 v 0.3 max 2",
      "snd boss saw f 110>55 d 0.55 a 0.01 v 0.55 lp 700 + noise d 0.4 v 0.3 lp 400 max 2",
      "snd victory tri f 523>1046 d 0.6 a 0.01 v 0.45 + sine f 784>1568 d 0.5 v 0.35 max 1",
      "snd defeat saw f 200>55 d 0.65 a 0.01 v 0.45 lp 600 max 1",
    ].join("\n"),
  },
  camera: { mode: "free", x: WORLD_W / 2, y: WORLD_H / 2, bounds: { x: 0, y: 0, w: 4000, h: 3200 }, free: { followEase: 0.0008 } },
  lighting: { seed: SEED + 7 },
  // Bot Sight (Debug Tools v1.2) is auto-wired by Front Door v1.3 to the loop, input, camera and telemetry.
  debug: { visible: params.get("cam") === "1", compact: false, edgeArrows: true, color: "#3ff0ff" },
  save: { name: "booba-survivors" },
});
const DBG = E.debug;
const SAVE = E.save;
const { ctx, input, camera: cam, fx, loop, lighting, canvas, toasts } = E;

// ============================================================================
// THE SUNKEN BLOOD-RELIQUARY CHASM — 4-Layer Parallax Abyss + 2.5D Drop-Off Skirt
// (Engine Front Door v1.16: Sprite System v2.6 + Effects System v2, zero raw ctx calls)
// ============================================================================
const ABYSS_PARALLAX = Object.freeze({
  base: 0.05,
  spires: 0.14,
  astrolabe: 0.24,
  mist: 0.38,
});
const ABYSS_ASTROLABE_OUTER_RAD_PER_SEC = 0.025;
const ABYSS_ASTROLABE_INNER_RAD_PER_SEC = -0.04;
const ABYSS_ASTROLABE_RAD_PER_SEC = ABYSS_ASTROLABE_OUTER_RAD_PER_SEC;
const DROP_OFF_SKIRT_DEPTH_PX = 48;

const abyssFx = modules.effectsSystem.createEffects({
  maxParticles: 128,
  seed: SEED + 913,
  presets: {
    chasmGoldSpark: {
      count: 1,
      speed: [10, 24],
      angle: [-Math.PI * 0.64, -Math.PI * 0.36],
      life: [3.0, 5.4],
      size: [2.4, 4.4],
      grow: 0.45,
      gravity: -8,
      drag: 0.22,
      alpha: 0.62,
      shape: "circle",
      colorOverLife: ["#c8a44e", "#9a6c28", "#422a12"],
    },
    chasmVioletWisp: {
      count: 1,
      speed: [7, 18],
      angle: [-Math.PI * 0.68, -Math.PI * 0.32],
      life: [3.8, 6.4],
      size: [3.2, 5.8],
      grow: 0.65,
      gravity: -6,
      drag: 0.28,
      alpha: 0.56,
      shape: "circle",
      colorOverLife: ["#9868d8", "#6236a8", "#24124e"],
    },
    chasmCyanMote: {
      count: 1,
      speed: [9, 21],
      angle: [-Math.PI * 0.60, -Math.PI * 0.40],
      life: [3.2, 5.2],
      size: [2.2, 4.0],
      grow: 0.5,
      gravity: -7,
      drag: 0.24,
      alpha: 0.52,
      shape: "circle",
      colorOverLife: ["#4eb8cc", "#267c98", "#102e46"],
    },
  },
});

const ABYSS_LANTERN_SPOTS = Object.freeze([
  { x: 110, y: 140, depth: 0.32, scale: 0.85, phase: 0.3 },
  { x: 260, y: 420, depth: 0.38, scale: 1.05, phase: 1.4 },
  { x: 430, y: 210, depth: 0.32, scale: 0.80, phase: 2.6 },
  { x: 610, y: 470, depth: 0.38, scale: 1.00, phase: 3.8 },
  { x: 780, y: 165, depth: 0.32, scale: 0.88, phase: 4.9 },
  { x: 890, y: 390, depth: 0.38, scale: 1.02, phase: 5.7 },
  { x: 185, y: 290, depth: 0.38, scale: 0.96, phase: 0.9 },
  { x: 520, y: 95,  depth: 0.32, scale: 0.78, phase: 2.1 },
  { x: 720, y: 310, depth: 0.38, scale: 0.94, phase: 3.3 },
  { x: 350, y: 495, depth: 0.32, scale: 0.84, phase: 4.4 },
]);

const scarletAbyssState = {
  mapId: null,
  southRuns: [],
  westFlanks: [],
  eastFlanks: [],
  northRims: [],
  southWallRuns: [],
  northWallCaps: [],
  westWallCaps: [],
  eastWallCaps: [],
  gothicButtressPiers: [],
  floorMedallions: [],
  stainedShafts: [],
  emberAcc: 0,
  lastOffsets: {
    camX: 0, camY: 0,
    l0x: 0, l0y: 0,
    l1x: 0, l1y: 0,
    l2x: 0, l2y: 0,
    l3x: 0, l3y: 0,
    astrolabeAngle: 0,
    activeEmbers: 0,
    skirtSegments: 0,
    active: false,
  },
};

function isScarletChasmActive() {
  return isCrimsonDungeon();
}

function initScarletParallaxAbyss(dmap) {
  scarletAbyssState.southRuns = [];
  scarletAbyssState.westFlanks = [];
  scarletAbyssState.eastFlanks = [];
  scarletAbyssState.northRims = [];
  scarletAbyssState.southWallRuns = [];
  scarletAbyssState.northWallCaps = [];
  scarletAbyssState.westWallCaps = [];
  scarletAbyssState.eastWallCaps = [];
  scarletAbyssState.gothicButtressPiers = [];
  scarletAbyssState.floorMedallions = [];
  scarletAbyssState.stainedShafts = [];
  scarletAbyssState.emberAcc = 0;
  scarletAbyssState.mapId = dmap || null;
  abyssFx.clear();
  if (!dmap) return;

  const cs = dmap.cellSize || 40;
  const cols = dmap.cols || Math.max(1, Math.round((dmap.width || 4000) / cs));
  const rows = dmap.rows || Math.max(1, Math.round((dmap.height || 3200) / cs));
  const walk = new Uint8Array(cols * rows);
  const fz = typeof dmap.getFloorZones === "function" ? dmap.getFloorZones() : null;
  for (let gy = 0; gy < rows; gy++) {
    const wy = (gy + 0.5) * cs;
    const rowOff = gy * cols;
    for (let gx = 0; gx < cols; gx++) {
      const wx = (gx + 0.5) * cs;
      const isW = typeof dmap.isWalkable === "function"
        ? dmap.isWalkable(wx, wy)
        : (fz && fz.zones ? fz.zones[rowOff + gx] > 0 : false);
      if (isW) walk[rowOff + gx] = 1;
    }
  }
  scarletAbyssState.walk = walk;
  scarletAbyssState.cols = cols;
  scarletAbyssState.rows = rows;
  scarletAbyssState.cs = cs;
  const kind = new Uint8Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    const rowOff = gy * cols;
    for (let gx = 0; gx < cols; gx++) {
      const idx = rowOff + gx;
      if (walk[idx] === 1) {
        kind[idx] = 1;
      } else {
        const nF = gy > 0 && walk[idx - cols] === 1;
        const sF = gy + 1 < rows && walk[idx + cols] === 1;
        const wF = gx > 0 && walk[idx - 1] === 1;
        const eF = gx + 1 < cols && walk[idx + 1] === 1;
        if (nF || sF || wF || eF) kind[idx] = 2;
      }
    }
  }
  const kindAt = (gx, gy) => (gx < 0 || gy < 0 || gx >= cols || gy >= rows) ? 0 : kind[gy * cols + gx];

  for (let gy = 0; gy < rows; gy++) {
    let runStart = -1;
    for (let gx = 0; gx <= cols; gx++) {
      const exposed = gx < cols && kindAt(gx, gy) === 2 && kindAt(gx, gy + 1) === 0;
      if (exposed && runStart < 0) runStart = gx;
      if (!exposed && runStart >= 0) {
        scarletAbyssState.southRuns.push({
          x: runStart * cs,
          y: (gy + 1) * cs - 2,
          w: (gx - runStart) * cs,
          h: DROP_OFF_SKIRT_DEPTH_PX,
        });
        runStart = -1;
      }
    }
  }

  for (let gy = 0; gy < rows; gy++) {
    let runStart = -1;
    for (let gx = 0; gx <= cols; gx++) {
      const exposed = gx < cols && kindAt(gx, gy) === 2 && kindAt(gx, gy - 1) === 0;
      if (exposed && runStart < 0) runStart = gx;
      if (!exposed && runStart >= 0) {
        scarletAbyssState.northRims.push({
          x: runStart * cs,
          y: gy * cs - 2,
          w: (gx - runStart) * cs,
          h: 3,
        });
        runStart = -1;
      }
    }
  }

  for (let gx = 0; gx < cols; gx++) {
    let wStart = -1, eStart = -1;
    for (let gy = 0; gy <= rows; gy++) {
      const wExp = gy < rows && kindAt(gx, gy) === 2 && kindAt(gx - 1, gy) === 0;
      if (wExp && wStart < 0) wStart = gy;
      if (!wExp && wStart >= 0) {
        scarletAbyssState.westFlanks.push({ x: gx * cs - 5, y: wStart * cs, w: 6, h: (gy - wStart) * cs });
        wStart = -1;
      }
      const eExp = gy < rows && kindAt(gx, gy) === 2 && kindAt(gx + 1, gy) === 0;
      if (eExp && eStart < 0) eStart = gy;
      if (!eExp && eStart >= 0) {
        scarletAbyssState.eastFlanks.push({ x: (gx + 1) * cs - 1, y: eStart * cs, w: 6, h: (gy - eStart) * cs });
        eStart = -1;
      }
    }
  }

  const cx = (dmap.width || 4000) * 0.5;
  const cy = (dmap.height || 3200) * 0.65;
  const presets = ["chasmGoldSpark", "chasmVioletWisp", "chasmCyanMote"];
  for (let i = 0; i < 36; i++) {
    const px = cx * ABYSS_PARALLAX.mist + (E.rng() - 0.5) * VIEW_W * 1.6;
    const py = cy * ABYSS_PARALLAX.mist + (E.rng() - 0.5) * VIEW_H * 1.6;
    abyssFx.burst(presets[i % presets.length], px, py);
  }
  // 1. Thick 64px carved charcoal-stone wall caps & 64px south-facing gothic blind-arch facades on ALL 4 sides
  const WALL_CAP_THICK = 64;
  const WALL_SOUTH_H = 64;
  for (let gy = 0; gy < rows; gy++) {
    let sStart = -1, nStart = -1;
    for (let gx = 0; gx <= cols; gx++) {
      const isS = gx < cols && kindAt(gx, gy) === 2 && kindAt(gx, gy + 1) === 1;
      if (isS && sStart < 0) sStart = gx;
      if (!isS && sStart >= 0) {
        scarletAbyssState.southWallRuns.push({ x: sStart * cs, y: (gy + 1) * cs, w: (gx - sStart) * cs, h: WALL_SOUTH_H, capThick: WALL_CAP_THICK });
        sStart = -1;
      }
      const isN = gx < cols && kindAt(gx, gy) === 2 && kindAt(gx, gy - 1) === 1;
      if (isN && nStart < 0) nStart = gx;
      if (!isN && nStart >= 0) {
        scarletAbyssState.northWallCaps.push({ x: nStart * cs, y: gy * cs, w: (gx - nStart) * cs, h: WALL_CAP_THICK });
        nStart = -1;
      }
    }
  }
  for (let gx = 0; gx < cols; gx++) {
    let eStart = -1, wStart = -1;
    for (let gy = 0; gy <= rows; gy++) {
      const isLeftWall = gy < rows && kindAt(gx, gy) === 2 && kindAt(gx + 1, gy) === 1;
      if (isLeftWall && eStart < 0) eStart = gy;
      if (!isLeftWall && eStart >= 0) {
        scarletAbyssState.westWallCaps.push({ x: (gx + 1) * cs - WALL_CAP_THICK, y: eStart * cs, w: WALL_CAP_THICK, h: (gy - eStart) * cs });
        eStart = -1;
      }
      const isRightWall = gy < rows && kindAt(gx, gy) === 2 && kindAt(gx - 1, gy) === 1;
      if (isRightWall && wStart < 0) wStart = gy;
      if (!isRightWall && wStart >= 0) {
        scarletAbyssState.eastWallCaps.push({ x: gx * cs, y: wStart * cs, w: WALL_CAP_THICK, h: (gy - wStart) * cs });
        wStart = -1;
      }
    }
  }

  // 3. Layer 2 v2: orthogonal 64x64 top-down square corner/jamb caps ONLY at major 90-degree room corners
  // (convex wall corners + concave inner corners, which include doorway jambs). No mid-wall piers, no isometric octagons.
  {
    const floorAt = (gx, gy) => kindAt(gx, gy) === 1;
    const T = WALL_CAP_THICK;
    for (let vy = 1; vy < rows; vy++) {
      for (let vx = 1; vx < cols; vx++) {
        const q = [floorAt(vx - 1, vy - 1), floorAt(vx, vy - 1), floorAt(vx - 1, vy), floorAt(vx, vy)];
        const nf = (q[0] ? 1 : 0) + (q[1] ? 1 : 0) + (q[2] ? 1 : 0) + (q[3] ? 1 : 0);
        if (nf !== 1 && nf !== 3) continue;
        // wall-side quadrant: the single wall quadrant for concave corners; the quadrant diagonal to the single floor for convex corners
        let wq = -1;
        if (nf === 3) wq = q.indexOf(false);
        else { const fq = q.indexOf(true); wq = 3 - fq; }
        const X = vx * cs, Y = vy * cs;
        const x = (wq === 0 || wq === 2) ? X - T : X;
        const y = (wq === 0 || wq === 1) ? Y - T : Y;
        scarletAbyssState.gothicButtressPiers.push({ x, y, w: T, h: T, vx: X, vy: Y, concave: nf === 3 });
      }
    }
  }

  // Painted Gothic Floor Inlay Medallions at major room centers (strictly calibrated L* 18-26)
  const rooms = Array.isArray(dmap.rooms) ? dmap.rooms : [];
  if (rooms.length > 0) {
    for (let i = 0; i < rooms.length; i++) {
      const rm = rooms[i];
      const rx = rm.cx != null ? rm.cx : ((rm.x || 0) + (rm.w || 0) * 0.5);
      const ry = rm.cy != null ? rm.cy : ((rm.y || 0) + (rm.h || 0) * 0.5);
      const rSpan = Math.min(rm.w || 400, rm.h || 400);
      if (rSpan >= 240) {
        scarletAbyssState.floorMedallions.push({ x: rx, y: ry, size: Math.min(240, Math.round(rSpan * 0.44)) });
      }
    }
  } else {
    const mapCx = (dmap.width || 4000) * 0.5;
    const mapCy = (dmap.height || 3200) * 0.5;
    // Spine medallions take their X from the N-S carpet runner centreline (never a hardcoded pixel).
    const spineCx = carpetSpineCenterX();
    scarletAbyssState.floorMedallions.push(
      { x: spineCx, y: mapCy, size: 224 },
      { x: spineCx, y: mapCy - 480, size: 176 },
      { x: spineCx, y: mapCy + 480, size: 176 },
      { x: mapCx - 640, y: mapCy, size: 176 },
      { x: mapCx + 640, y: mapCy, size: 176 }
    );
  }

  // Angled Amethyst-Violet & Sapphire-Blue Stained-Glass Light Shafts cutting across upper-wall nave floors (10-14% opacity)
  const shaftCells = [];
  for (let gy = 1; gy < rows - 5; gy++) {
    for (let gx = 2; gx < cols - 4; gx++) {
      if (kindAt(gx, gy) === 2 && kindAt(gx, gy + 1) === 1 && kindAt(gx, gy + 3) === 1 && kindAt(gx + 1, gy + 2) === 1) {
        const wx = (gx + 1.4) * cs;
        const wy = (gy + 3.1) * cs;
        let tooClose = false;
        for (const s of shaftCells) {
          if (Math.hypot(s.x - wx, s.y - wy) < 250) { tooClose = true; break; }
        }
        if (!tooClose) {
          const sh = { x: wx, y: wy, w: 176, h: 228, alpha: 0.13, phase: (gx * 0.37 + gy * 0.61) % 6.28 };
          shaftCells.push(sh);
          scarletAbyssState.stainedShafts.push(sh);
        }
      }
    }
  }

  abyssFx.step(0.5);
  scarletAbyssState.lastOffsets.skirtSegments =
    scarletAbyssState.southRuns.length + scarletAbyssState.westFlanks.length + scarletAbyssState.eastFlanks.length;
}

function stepScarletParallaxAbyss(dt) {
  if (!isScarletChasmActive()) return;
  if (scarletAbyssState.mapId !== state.dungeonMap) initScarletParallaxAbyss(state.dungeonMap);
  const camX = Math.round(viewX()), camY = Math.round(viewY());
  const p3x = Math.round(camX * ABYSS_PARALLAX.mist);
  const p3y = Math.round(camY * ABYSS_PARALLAX.mist);
  const presets = ["chasmGoldSpark", "chasmVioletWisp", "chasmCyanMote"];
  scarletAbyssState.emberAcc += dt * 5.5;
  while (scarletAbyssState.emberAcc >= 1) {
    scarletAbyssState.emberAcc -= 1;
    const kind = presets[Math.floor(E.rng() * presets.length)];
    abyssFx.burst(kind, p3x + E.rng() * VIEW_W, p3y + VIEW_H * (0.15 + E.rng() * 0.85));
  }
  abyssFx.step(dt);
}

function drawScarletLeyLineConduits(targetCtx, dmap, camX, camY, ovMode) {
  const cs = dmap.cellSize || 40;
  const ovTile = 7;
  const pxs = ovMode ? ovTile / cs : 1;
  const pox = ovMode ? Math.round((VIEW_W - dmap.cols * ovTile) * 0.5) : -camX;
  const poy = ovMode ? Math.round((VIEW_H - dmap.rows * ovTile) * 0.5) : -camY;
  const mapCx = (dmap.width || 4000) * 0.5;
  const mapCy = (dmap.height || 3200) * 0.5;
  const specs = (smartTileBasins && smartTileBasins.length >= 4)
    ? smartTileBasins
    : (dmap._reliquary ? RELIQUARY_BASIN_SPECS : SCARLET_BASIN_SPECS).map((sp) => ({
        cx: (sp.gx0 + sp.w * 0.5) * cs,
        cy: (sp.gy0 + sp.h * 0.5) * cs,
      }));
  for (let i = 0; i < specs.length; i++) {
    const b = specs[i];
    const dx = b.cx - mapCx;
    const dy = b.cy - mapCy;
    const len = Math.hypot(dx, dy) || 1;
    // Start deep in the outer chasm outside the arena perimeter and feed inward toward the basin
    const ox = b.cx + (dx / len) * 920;
    const oy = b.cy + (dy / len) * 920;
    const sx0 = Math.round(pox + ox * pxs);
    const sy0 = Math.round(poy + oy * pxs);
    const sx1 = Math.round(pox + b.cx * pxs);
    const sy1 = Math.round(poy + b.cy * pxs);
    const segDx = sx1 - sx0, segDy = sy1 - sy0;
    const segLen = Math.hypot(segDx, segDy);
    if (segLen < 8) continue;
    const ang = Math.atan2(segDy, segDx);
    const isRuby = (i & 1) === 1;
    const coreColor = isRuby ? "#d84878" : "#3ad8e8";
    const glowColor = isRuby ? "#8c2448" : "#c8a248";
    const pulse = 0.20 + 0.10 * Math.sin(state.t * 2.2 + i * 1.57);
    withTransform(targetCtx, sx0, sy0, ang, 1, 1, () => {
      drawRect(targetCtx, 0, -3, segLen, 6, glowColor, pulse * 0.55);
      drawRect(targetCtx, 0, -1, segLen, 2, coreColor, pulse);
      // Traveling arcane energy packets flowing upward from chasm toward the basin
      for (let k = 0; k < 3; k++) {
        const u = ((state.t * 0.32 + i * 0.19 + k / 3) % 1);
        const px = Math.round(u * segLen);
        const pktW = Math.max(10, Math.round((ovMode ? 18 : 34)));
        drawRect(targetCtx, px - pktW * 0.5, -2, pktW, 4, isRuby ? "#ff7ca8" : "#ffe694", 0.36 * Math.sin(u * Math.PI));
      }
    });
  }
}

// Visual Polish Pass 2: Glacial Cloister abyss = glacial chasm. The gold blood-astrolabe plates are re-graded to
// frost-blue ice rings (Band 1 L* 6-14, C* <= 12) so no Scarlet gold leaks into Vespera's stage.
const GLACIAL_ABYSS_ASTROLABE_FILTER = "grayscale(1) sepia(1) hue-rotate(165deg) saturate(1.5) brightness(0.62)";
const GLACIAL_FROST_CRYSTAL_FILTER = "grayscale(0.85) sepia(1) hue-rotate(160deg) saturate(2.1) brightness(1.22)";
const GLACIAL_FROST_STONE_FILTER = "sepia(0.55) hue-rotate(162deg) saturate(1.25) brightness(0.80)";
function drawScarletParallaxAbyss(targetCtx, camX, camY, ovMode) {
  const dmap = state.dungeonMap;
  if (!dmap) return;
  if (scarletAbyssState.mapId !== dmap) initScarletParallaxAbyss(dmap);
  const mapCx = (dmap.width || 4000) * 0.5 - VIEW_W * 0.5;
  const mapCy = (dmap.height || 3200) * 0.5 - VIEW_H * 0.5;
  const relX = ovMode ? 0 : (camX - mapCx);
  const relY = ovMode ? 0 : (camY - mapCy);

  // Layer 0 — Deep Chasm Atmosphere (Parallax 0.05x): midnight indigo-sapphire / glacial / twilight-emerald gradient (L* 8-16, zero #000000 crush)
  const l0x = ovMode ? 0 : Math.round(-relX * ABYSS_PARALLAX.base);
  const l0y = ovMode ? 0 : Math.round(-relY * ABYSS_PARALLAX.base);
  const abyssBg = isGlacialCloisterDungeon() ? "#111720" : (isConservatoryDungeon() ? "#111917" : "#14161e");
  drawRect(targetCtx, 0, 0, VIEW_W, VIEW_H, abyssBg, 1);
  drawRect(targetCtx, 0, Math.round(VIEW_H * 0.35), VIEW_W, Math.round(VIEW_H * 0.65), "#171922", 0.30);
  if (IMG.abyssChasmBase) {
    const bw = VIEW_W + 260, bh = VIEW_H + 180;
    const cx0 = Math.round(VIEW_W * 0.5 + clamp(l0x, -120, 120));
    const cy0 = Math.round(VIEW_H * 0.5 + clamp(l0y, -80, 80));
    drawSprite(targetCtx, lagFiltered(IMG.abyssChasmBase, "brightness(0.56) saturate(0.42)"), cx0, cy0, { w: bw, h: bh, alpha: 0.85 });
  }

  // Layer 1 — Sunken Cathedral & Stained-Glass Spires (Parallax 0.14x, Band 1 L* 6-14, C* <= 12)
  const l1x = ovMode ? 0 : Math.round(camX * ABYSS_PARALLAX.spires);
  const l1y = ovMode ? 0 : Math.round(camY * ABYSS_PARALLAX.spires);
  const spiresImg = IMG.abyssSpiresPlate || IMG.abyssCathedralSpires;
  if (spiresImg) {
    const tw = ovMode ? 420 : 640;
    const th = ovMode ? 420 : 640;
    const oy = ((l1y % th) + th) % th;
    let rowIdx = Math.floor(l1y / th);
    for (let y = -oy - th * 0.5; y < VIEW_H + th; y += th) {
      const stagger = (rowIdx & 1) ? Math.round(tw * 0.5) : 0;
      const sx0 = ((l1x + stagger) % tw + tw) % tw;
      for (let x = -sx0 - tw * 0.5; x < VIEW_W + tw; x += tw) {
        drawSprite(targetCtx, lagFiltered(spiresImg, "brightness(0.54) saturate(0.38)"), Math.round(x + tw * 0.5), Math.round(y + th * 0.5), { w: tw + 16, h: th + 16, alpha: 0.84 });
      }
      rowIdx++;
    }
  }

  // Clean gothic chasm framing (no straight vector ley-line bars)

  // Layer 2 — Sharp Counter-Rotating Celestial & Blood-Gold Astrolabe (Parallax 0.24x: outer +0.025 rad/s, inner -0.04 rad/s)
  const l2x = ovMode ? 0 : Math.round(-relX * ABYSS_PARALLAX.astrolabe);
  const l2y = ovMode ? 0 : Math.round(-relY * ABYSS_PARALLAX.astrolabe);
  const astroOuterAngle = state.t * ABYSS_ASTROLABE_OUTER_RAD_PER_SEC;
  const astroInnerAngle = state.t * ABYSS_ASTROLABE_INNER_RAD_PER_SEC;
  const astroOuterImg = IMG.abyssAstrolabePlate || IMG.abyssAstrolabeRings;
  const astroInnerImg = IMG.abyssAstrolabeInnerPlate || null;
  if (astroOuterImg) {
    const mainR = ovMode ? 760 : 840;
    const sideR = ovMode ? 480 : 620;
    const ringCenters = [
      { cx: Math.round(VIEW_W * 0.5 + l2x), cy: Math.round(VIEW_H * 0.5 + l2y), size: mainR, outerAng: astroOuterAngle, innerAng: astroInnerAngle, alpha: 0.72 },
      { cx: Math.round(VIEW_W * 0.5 + l2x - 620), cy: Math.round(VIEW_H * 0.5 + l2y + 220), size: sideR, outerAng: -astroOuterAngle, innerAng: -astroInnerAngle, alpha: 0.62 },
      { cx: Math.round(VIEW_W * 0.5 + l2x + 620), cy: Math.round(VIEW_H * 0.5 + l2y - 220), size: sideR, outerAng: -astroOuterAngle, innerAng: -astroInnerAngle, alpha: 0.62 },
    ];
    // World-anchored outer-chasm counter-rotating astrolabes in the exposed void flanking the arena
    const astroWorld = [
      { x: 5.5 * 40, y: 56.0 * 40, size: 580, dir: 1 },
      { x: 94.5 * 40, y: 26.0 * 40, size: 580, dir: -1 },
      { x: 82.0 * 40, y: 74.0 * 40, size: 460, dir: -1 },
      { x: 20.0 * 40, y: 7.0 * 40, size: 460, dir: 1 },
    ];
    const ovTile = 7;
    const pxs = ovMode ? ovTile / (dmap.cellSize || 40) : 1;
    const pox = ovMode ? Math.round((VIEW_W - dmap.cols * ovTile) * 0.5) : -camX;
    const poy = ovMode ? Math.round((VIEW_H - dmap.rows * ovTile) * 0.5) : -camY;
    for (const aw of astroWorld) {
      ringCenters.push({
        cx: Math.round(pox + aw.x * pxs),
        cy: Math.round(poy + aw.y * pxs),
        size: Math.max(32, Math.round(aw.size * pxs)),
        outerAng: aw.dir * astroOuterAngle,
        innerAng: aw.dir * astroInnerAngle,
        alpha: 0.86,
        flat: 1.0,
      });
    }
    for (const rc of ringCenters) {
      if (rc.cx + rc.size < -140 || rc.cx - rc.size > VIEW_W + 140 || rc.cy + rc.size < -140 || rc.cy - rc.size > VIEW_H + 140) continue;
      withTransform(targetCtx, rc.cx, rc.cy, 0, 1.0, rc.flat || 0.76, () => {
        drawSprite(targetCtx, lagFiltered(astroOuterImg, isGlacialCloisterDungeon() ? GLACIAL_ABYSS_ASTROLABE_FILTER : "brightness(0.46) saturate(0.30)"), 0, 0, { w: rc.size, h: rc.size, angle: rc.outerAng, alpha: rc.alpha * (isGlacialCloisterDungeon() ? 0.42 : 0.55) });
        if (astroInnerImg) {
          const innerSize = Math.round(rc.size * 0.60);
          drawSprite(targetCtx, lagFiltered(astroInnerImg, isGlacialCloisterDungeon() ? GLACIAL_ABYSS_ASTROLABE_FILTER : "brightness(0.46) saturate(0.30)"), 0, 0, { w: innerSize, h: innerSize, angle: rc.innerAng, alpha: Math.min(0.55, rc.alpha * (isGlacialCloisterDungeon() ? 0.44 : 0.58)) });
        }
      });
    }
  }

  // Layer 3 — Drifting Translucent Twilight Mist Ribbons clamped into Band 1 (L* 6-14, C* <= 12)
  const l3x = ovMode ? Math.round(state.t * 10) : Math.round(camX * ABYSS_PARALLAX.mist + state.t * 12);
  const l3y = ovMode ? Math.round(-state.t * 4) : Math.round(camY * ABYSS_PARALLAX.mist - state.t * 5);
  const mistImg = IMG.abyssTwilightMist || IMG.abyssChasmMist;
  if (mistImg) {
    const mw = ovMode ? 360 : 540, mh = ovMode ? 240 : 340;
    const mox = ((l3x % mw) + mw) % mw;
    const moy = ((l3y % mh) + mh) % mh;
    for (let my = -moy - mh * 0.5; my < VIEW_H + mh; my += mh) {
      for (let mx = -mox - mw * 0.5; mx < VIEW_W + mw; mx += mw) {
        drawSprite(targetCtx, lagFiltered(mistImg, "brightness(0.36) saturate(0.32)"), Math.round(mx + mw * 0.5), Math.round(my + mh * 0.5), { w: mw * 1.15, h: mh * 1.15, alpha: 0.14 });
      }
    }
  }
  if (IMG.abyssLanternSprite) {
    for (let i = 0; i < ABYSS_LANTERN_SPOTS.length; i++) {
      const lt = ABYSS_LANTERN_SPOTS[i];
      const lx = ovMode
        ? lt.x
        : ((((lt.x - Math.round(camX * lt.depth)) % (VIEW_W + 140)) + (VIEW_W + 140)) % (VIEW_W + 140)) - 70;
      const ly = ovMode
        ? lt.y
        : ((((lt.y - Math.round(camY * lt.depth) - Math.round(state.t * (4 + (i % 3) * 2))) % (VIEW_H + 120)) + (VIEW_H + 120)) % (VIEW_H + 120)) - 60;
      const sway = Math.sin(state.t * (1.2 + (i % 4) * 0.25) + lt.phase) * 0.09;
      const sz = Math.round((ovMode ? 24 : 38) * lt.scale);
      drawSprite(targetCtx, lagFiltered(IMG.abyssLanternSprite, "brightness(0.45) saturate(0.32)"), lx, ly, { w: sz, h: sz, angle: sway, alpha: 0.52 });
    }
  }
  const fxOffX = ovMode ? Math.round((dmap.width * 0.5) * ABYSS_PARALLAX.mist - VIEW_W * 0.5) : Math.round(camX * ABYSS_PARALLAX.mist);
  const fxOffY = ovMode ? Math.round((dmap.height * 0.5) * ABYSS_PARALLAX.mist - VIEW_H * 0.5) : Math.round(camY * ABYSS_PARALLAX.mist);
  withTransform(targetCtx, -fxOffX, -fxOffY, 0, 1, 1, () => {
    abyssFx.drawWorld(targetCtx);
  });

  const fxStats = abyssFx.getStats();
  scarletAbyssState.lastOffsets = {
    camX, camY,
    l0x, l0y,
    l1x, l1y,
    l2x, l2y,
    l3x, l3y,
    astrolabeAngle: +astroOuterAngle.toFixed(5),
    astrolabeInnerAngle: +astroInnerAngle.toFixed(5),
    activeEmbers: fxStats.activeParticles || 0,
    lanternCount: ABYSS_LANTERN_SPOTS.length,
    skirtSegments: scarletAbyssState.southRuns.length + scarletAbyssState.westFlanks.length + scarletAbyssState.eastFlanks.length,
    active: true,
  };
  if (typeof window !== "undefined") window.__scarletAbyss = scarletAbyssState.lastOffsets;
}

function drawSoftAOShadow(targetCtx, x, y, span, depthPx, baseAlpha, dir = "south") {
  const bands = [
    [0.00, 0.25, 1.00],
    [0.25, 0.25, 0.66],
    [0.50, 0.25, 0.34],
    [0.75, 0.25, 0.12],
  ];
  for (const [o, frac, mult] of bands) {
    const step = Math.max(1, Math.ceil(depthPx * frac));
    if (dir === "south") {
      drawRect(targetCtx, Math.round(x), Math.round(y + depthPx * o), Math.round(span), step, "#06030a", baseAlpha * mult);
    } else if (dir === "north") {
      drawRect(targetCtx, Math.round(x), Math.round(y - depthPx * o - step), Math.round(span), step, "#06030a", baseAlpha * mult);
    } else if (dir === "east") {
      drawRect(targetCtx, Math.round(x + depthPx * o), Math.round(y), step, Math.round(span), "#06030a", baseAlpha * mult);
    } else if (dir === "west") {
      drawRect(targetCtx, Math.round(x - depthPx * o - step), Math.round(y), step, Math.round(span), "#06030a", baseAlpha * mult);
    }
  }
}

// Crisp 2px L* 36-42 top-lip stone bevel separating Band 3 walls (L* 10-15) from Band 2 floor (L* 18-28).
function wallTopLipColor() {
  return isGlacialCloisterDungeon() ? "#54616e" : (isConservatoryDungeon() ? "#52635a" : "#685c57");
}
function drawScarletInnerStoneRim(targetCtx, x, y, w, h) {
  drawRect(targetCtx, Math.round(x), Math.round(y), Math.max(2, Math.round(w)), Math.max(2, Math.round(h)), wallTopLipColor(), 0.96);
}

// ======================= Pass 3: Carved Octagonal Plinths, Recessed Drop-Walls, Beveled Trims & Carpet Thresholds =======================
const pass3GroundingStats = { plinthDraws: 0, basinTrims: 0, carpetThresholds: 0, wallTrims: 0 };

// ======================= Pass 4: Texel Density Normalization (2.5-3.5 px/wu) & Core Game Feel =======================
const PASS4_TARGET_PX_PER_WU = 3.0;
const PASS4_MAX_PX_PER_WU = 3.5;
const PASS4_SPRITE_WORLD_H = Object.freeze({
  hero: HERO_H, heroVespera: HERO_H, heroDrya: HERO_H,
  gemGreen: 18, gemPurple: 21, gemGold: 24, heal: 30,
  brazier: 104, lantern: 104, sporeLantern: 108, bannerGlacial: 112,
  reliquaryMonolithIntact: 120, reliquaryMonolithCracked: 120, reliquaryMonolithRubble: 108,
  wallSconceScarlet: 42, sigil: 44, bolt: 15,
  thrall: 61, warden: 101, hexer: 88, vowhunter: 79,
  imp: 61, shambler: 101, wisp: 88, crawler: 79, gourd: 101,
  conclaveThrall: 74, conclaveGolem: 104, conclaveSeer: 90, conclaveShardslayer: 78, conclaveWarden: 148, mirrorQueen: 180,
  blightedHusk: 74, blightedHulk: 104, blightedAcolyte: 90, blightedStalker: 78, blightedAlchemist: 148, rotMother: 180,
  overlord: 148, matriarch: 176,
});
const PASS4_CRYSTAL_KEYS = new Set(["gemGreen", "gemPurple", "gemGold", "heal"]);
const pass4TexelReport = { targetBand: [2.5, 3.5], normalizedCount: 0, maxBeforePxPerWu: 0, maxAfterPxPerWu: 0, sprites: {} };
const pass4Feel = {
  recentKillTimes: [],
  hitStopsTriggered: 0,
  multiKillHitStops: 0,
  maxHitStopMs: 0,
  cameraPunchesTriggered: 0,
  swarmHitRecoils: 0,
  monolithChunksSpawned: 0,
  monolithDustCloudsSpawned: 0,
  surfaceSteps: { water: 0, carpet: 0, stone: 0, frost: 0 },
  waterShimmerDraws: 0,
};
const pass4CamPunch = { ox: 0, oy: 0 };

function resetPass4FeelCounters() {
  pass4Feel.recentKillTimes.length = 0;
  pass4Feel.hitStopsTriggered = 0;
  pass4Feel.multiKillHitStops = 0;
  pass4Feel.maxHitStopMs = 0;
  pass4Feel.cameraPunchesTriggered = 0;
  pass4Feel.swarmHitRecoils = 0;
  pass4Feel.monolithChunksSpawned = 0;
  pass4Feel.monolithDustCloudsSpawned = 0;
  pass4Feel.surfaceSteps = { water: 0, carpet: 0, stone: 0, frost: 0 };
  pass4Feel.waterShimmerDraws = 0;
  pass4CamPunch.ox = 0;
  pass4CamPunch.oy = 0;
}

function triggerCameraMicroPunch(dx, dy, mag) {
  const n = norm(dx, dy);
  const m = clamp(mag || 4, 2, 8.5);
  const px = (n.len > 0.001 ? n.x : 1) * m;
  const py = (n.len > 0.001 ? n.y : 0) * m;
  pass4CamPunch.ox = clamp(pass4CamPunch.ox * 0.45 + px, -9, 9);
  pass4CamPunch.oy = clamp(pass4CamPunch.oy * 0.45 + py, -9, 9);
  pass4Feel.cameraPunchesTriggered++;
}

function stepCameraMicroPunch(dt) {
  const k = Math.exp(-22 * dt);
  pass4CamPunch.ox *= k;
  pass4CamPunch.oy *= k;
  if (Math.abs(pass4CamPunch.ox) < 0.04) pass4CamPunch.ox = 0;
  if (Math.abs(pass4CamPunch.oy) < 0.04) pass4CamPunch.oy = 0;
}

// Multi-step progressive 2x mip-chain downsampler using strictly Sprite System v2.6 helpers (zero raw Canvas2D calls).
function normalizeSpriteTexelDensities(imgs) {
  if (!imgs || typeof document === "undefined" || !modules || !modules.spriteSystem) return;
  const get2D = modules.spriteSystem.getCanvas2D;
  if (typeof get2D !== "function") return;
  pass4TexelReport.normalizedCount = 0;
  pass4TexelReport.maxBeforePxPerWu = 0;
  pass4TexelReport.maxAfterPxPerWu = 0;
  pass4TexelReport.sprites = {};
  for (const [key, drawnH] of Object.entries(PASS4_SPRITE_WORLD_H)) {
    const img = imgs[key];
    if (!img) continue;
    const srcW = (img.naturalWidth || img.width) | 0;
    const srcH = (img.naturalHeight || img.height) | 0;
    if (!(srcW > 0 && srcH > 0 && drawnH > 0)) continue;
    const beforeDensity = srcH / drawnH;
    if (beforeDensity > pass4TexelReport.maxBeforePxPerWu) pass4TexelReport.maxBeforePxPerWu = +beforeDensity.toFixed(2);
    if (beforeDensity <= PASS4_MAX_PX_PER_WU) {
      if (beforeDensity > pass4TexelReport.maxAfterPxPerWu) pass4TexelReport.maxAfterPxPerWu = +beforeDensity.toFixed(2);
      pass4TexelReport.sprites[key] = { drawnH, beforeW: srcW, beforeH: srcH, beforePxPerWu: +beforeDensity.toFixed(2), afterW: srcW, afterH: srcH, afterPxPerWu: +beforeDensity.toFixed(2), steps: 0 };
      continue;
    }
    const targetH = Math.max(24, Math.round(drawnH * PASS4_TARGET_PX_PER_WU));
    const targetW = Math.max(16, Math.round(targetH * (srcW / srcH)));
    let cur = img;
    let cw = srcW, ch = srcH;
    let steps = 0;
    const isCrystal = PASS4_CRYSTAL_KEYS.has(key);
    while (ch > targetH * 1.65) {
      const nw = Math.max(targetW, Math.round(cw * 0.5));
      const nh = Math.max(targetH, Math.round(ch * 0.5));
      const c = document.createElement("canvas");
      c.width = nw; c.height = nh;
      const g = get2D(c, LAGFIX_CANVAS_OPTS);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      drawSprite(g, cur, nw * 0.5, nh * 0.5, { w: nw, h: nh });
      cur = c; cw = nw; ch = nh; steps++;
    }
    const fin = document.createElement("canvas");
    fin.width = targetW; fin.height = targetH;
    const fg = get2D(fin, LAGFIX_CANVAS_OPTS);
    fg.imageSmoothingEnabled = true;
    fg.imageSmoothingQuality = "high";
    drawSprite(fg, cur, targetW * 0.5, targetH * 0.5, {
      w: targetW, h: targetH,
      filter: isCrystal ? "contrast(1.16) saturate(1.12)" : "contrast(1.03)",
    });
    steps++;
    imgs[key] = fin;
    const afterDensity = targetH / drawnH;
    if (afterDensity > pass4TexelReport.maxAfterPxPerWu) pass4TexelReport.maxAfterPxPerWu = +afterDensity.toFixed(2);
    pass4TexelReport.normalizedCount++;
    pass4TexelReport.sprites[key] = {
      drawnH, beforeW: srcW, beforeH: srcH, beforePxPerWu: +beforeDensity.toFixed(2),
      afterW: targetW, afterH: targetH, afterPxPerWu: +afterDensity.toFixed(2), steps,
    };
  }
  if (typeof window !== "undefined") window.__pass4 = { texelDensity: pass4TexelReport, feel: pass4Feel };
}


// ======================= Lag Fix (2026-12-22): pre-baked filter variants + cached plinths (zero per-frame ctx.filter) =======================
const LAGFIX_CANVAS_OPTS = Object.freeze({ willReadFrequently: true });
const lagBakeStats = { bakedVariants: 0, bakedRims: 0, bakedPlinths: 0, bakeFailures: 0 };
const lagBakeIds = new WeakMap();
let lagBakeSeq = 0;
function lagImgId(img) {
  let id = lagBakeIds.get(img);
  if (id === undefined) { id = ++lagBakeSeq; lagBakeIds.set(img, id); }
  return id;
}
function lagImgW(img) { return (img && (img.naturalWidth || img.width)) | 0; }
function lagImgH(img) { return (img && (img.naturalHeight || img.height)) | 0; }
function lagMakeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}
const lagFilterCache = new WeakMap(); // img -> Map(filter -> baked canvas)
// Returns a canvas with `filter` baked in once (same pixel size as img). Falls back to img if baking is unavailable.
function lagFiltered(img, filter) {
  if (!img || !filter || typeof document === "undefined") return img;
  let m = lagFilterCache.get(img);
  if (!m) { m = new Map(); lagFilterCache.set(img, m); }
  const hit = m.get(filter);
  if (hit) return hit;
  const w = lagImgW(img), h = lagImgH(img);
  if (!(w > 0 && h > 0)) return img;
  try {
    const c = lagMakeCanvas(w, h);
    const g = modules.spriteSystem.getCanvas2D(c, LAGFIX_CANVAS_OPTS);
    drawSprite(g, img, w * 0.5, h * 0.5, { w, h, filter });
    m.set(filter, c);
    lagBakeStats.bakedVariants++;
    return c;
  } catch (err) { lagBakeStats.bakeFailures++; return img; }
}
// Quantized brightness for the decaying hit flash (e.flash 1 -> 0 over ~0.14s): bakes at most ~9 variants per lift level.
function lagLiftFilter(lift, flash) {
  const b = flash > 0 ? lift + flash * 1.4 : lift;
  return "brightness(" + (Math.round(b * 8) / 8).toFixed(3) + ") contrast(1.04)";
}
const LAG_WHITE_FILTER = "brightness(0) invert(1)";
const lagRimCache = new Map();
// Bakes the 3 offset silhouette rim draws (-2,-1),(+2,-1),(0,-2) world px into ONE padded canvas.
// kx/ky = source texels per world px for this draw size (quantized to 1/4 texel).
function lagRimmed(img, rimFilter, kx, ky) {
  if (!img || typeof document === "undefined") return null;
  const qkx = Math.max(0.25, Math.round(kx * 4) / 4), qky = Math.max(0.25, Math.round(ky * 4) / 4);
  const key = lagImgId(img) + "|" + rimFilter + "|" + qkx + "|" + qky;
  const hit = lagRimCache.get(key);
  if (hit) return hit;
  const w = lagImgW(img), h = lagImgH(img);
  if (!(w > 0 && h > 0)) return null;
  const ox = 2 * qkx, oy1 = 1 * qky, oy2 = 2 * qky;
  const padX = Math.ceil(ox) + 2, padT = Math.ceil(oy2) + 2, padB = Math.ceil(oy1) + 2;
  try {
    const sil = lagFiltered(img, rimFilter);
    const c = lagMakeCanvas(w + padX * 2, h + padT + padB);
    const g = modules.spriteSystem.getCanvas2D(c, LAGFIX_CANVAS_OPTS);
    const cx = padX + w * 0.5, cy = padT + h * 0.5;
    drawSprite(g, sil, cx - ox, cy - oy1, { w, h, alpha: 0.92 });
    drawSprite(g, sil, cx + ox, cy - oy1, { w, h, alpha: 0.92 });
    drawSprite(g, sil, cx, cy - oy2, { w, h, alpha: 0.95 });
    const out = { img: c, padX, padT, w, h, cw: c.width, ch: c.height };
    lagRimCache.set(key, out);
    lagBakeStats.bakedRims++;
    return out;
  } catch (err) { lagBakeStats.bakeFailures++; return null; }
}
// Draws a baked rim so the inner sprite rect lands exactly where the un-padded sprite would (anchor centre or feet).
function lagDrawRimmed(targetCtx, rim, x, y, dw, dh, anchorY, alpha) {
  if (!rim) return;
  const kw = dw / rim.w, kh = dh / rim.h;
  const rw = rim.cw * kw, rh = rim.ch * kh;
  const ax = (rim.padX + rim.w * 0.5) / rim.cw;
  const ay = anchorY === 1 ? (rim.padT + rim.h) / rim.ch : (rim.padT + rim.h * 0.5) / rim.ch;
  drawSprite(targetCtx, rim.img, x, y, { w: rw, h: rh, anchorX: ax, anchorY: ay, alpha });
}
if (typeof window !== "undefined") window.__lagBake = lagBakeStats;

function spawnMonolithShatterPhysics(m, glacMono) {
  if (!state) return;
  if (!Array.isArray(state.monolithDebris)) state.monolithDebris = [];
  if (!Array.isArray(state.monolithDustClouds)) state.monolithDustClouds = [];
  const chunkColors = glacMono
    ? [["#b8f2ff", "#e8fbff"], ["#66c8f2", "#c6f4ff"], ["#3989bd", "#9be2ff"]]
    : [["#4d3f4a", "#7a6672"], ["#66505b", "#967c88"], ["#7c2b3c", "#c85268"]];
  const chunkCount = 16;
  for (let i = 0; i < chunkCount; i++) {
    const ang = (i / chunkCount) * Math.PI * 2 + (E.rng() - 0.5) * 0.36;
    const spd = 85 + E.rng() * 195;
    const pal = chunkColors[i % chunkColors.length];
    state.monolithDebris.push({
      x: m.x + (E.rng() - 0.5) * 28,
      y: m.y - 10 + (E.rng() - 0.5) * 18,
      z: 18 + E.rng() * 58,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd * 0.68,
      vz: 140 + E.rng() * 210,
      rot: E.rng() * Math.PI * 2,
      vrot: (E.rng() - 0.5) * 13,
      w: 6 + E.rng() * 8,
      h: 5 + E.rng() * 7,
      bounces: 0,
      fill: pal[0],
      edge: pal[1],
      t: 0,
      life: 1.45 + E.rng() * 0.65,
    });
    pass4Feel.monolithChunksSpawned++;
  }
  const dustCount = 10;
  for (let i = 0; i < dustCount; i++) {
    const ang = (i / dustCount) * Math.PI * 2 + (E.rng() - 0.5) * 0.45;
    const spd = 16 + E.rng() * 34;
    state.monolithDustClouds.push({
      x: m.x + Math.cos(ang) * (8 + E.rng() * 16),
      y: m.y - 4 + Math.sin(ang) * (6 + E.rng() * 12),
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd * 0.62 - 6,
      r0: 18 + E.rng() * 14,
      r1: 58 + E.rng() * 34,
      t: 0,
      life: 1.5,
      peakAlpha: 0.24 + E.rng() * 0.14,
      color: glacMono ? "#9adcf2" : "#9c858b",
      ringColor: glacMono ? "#c8f4ff" : "#bfa6aa",
    });
    pass4Feel.monolithDustCloudsSpawned++;
  }
}

function stepMonolithShatterPhysics(dt) {
  if (!state) return;
  if (Array.isArray(state.monolithDebris)) {
    for (let i = state.monolithDebris.length - 1; i >= 0; i--) {
      const c = state.monolithDebris[i];
      c.t += dt;
      if (c.t >= c.life) { state.monolithDebris.splice(i, 1); continue; }
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.vz -= 680 * dt;
      c.z += c.vz * dt;
      if (c.z <= 0) {
        c.z = 0;
        if (c.bounces < 2 && Math.abs(c.vz) > 48) {
          c.vz = -c.vz * 0.42;
          c.vx *= 0.68;
          c.vy *= 0.68;
          c.vrot *= 0.62;
          c.bounces++;
        } else {
          c.vz = 0;
          c.vx *= Math.exp(-9 * dt);
          c.vy *= Math.exp(-9 * dt);
          c.vrot *= Math.exp(-10 * dt);
        }
      }
      c.rot += c.vrot * dt;
    }
  }
  if (Array.isArray(state.monolithDustClouds)) {
    for (let i = state.monolithDustClouds.length - 1; i >= 0; i--) {
      const d = state.monolithDustClouds[i];
      d.t += dt;
      if (d.t >= d.life) { state.monolithDustClouds.splice(i, 1); continue; }
      const drag = Math.exp(-1.8 * dt);
      d.vx *= drag;
      d.vy *= drag;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
    }
  }
}

function drawMonolithShatterDust(targetCtx, visX, visY, visW, visH) {
  if (!state || !Array.isArray(state.monolithDustClouds) || !state.monolithDustClouds.length) return;
  for (const d of state.monolithDustClouds) {
    if (d.x + 120 < visX || d.x - 120 > visX + visW || d.y + 120 < visY || d.y - 120 > visY + visH) continue;
    const p = clamp(d.t / d.life, 0, 1);
    const fadeIn = clamp(p / 0.14, 0, 1);
    const fadeOut = Math.pow(1 - p, 1.35);
    const a = clamp(d.peakAlpha * fadeIn * fadeOut, 0, 0.40);
    if (a <= 0.01) continue;
    const rx = lerp(d.r0, d.r1, Math.sqrt(p));
    const ry = rx * 0.56;
    if (IMG.shadow) drawDecal(targetCtx, IMG.shadow, d.x, d.y + 4, rx * 1.45, ry * 1.25, a * 0.62);
    drawEllipseStroke(targetCtx, d.x, d.y - p * 8, rx * 0.72, ry * 0.72, { color: d.color, width: Math.max(3, rx * 0.28), alpha: a * 0.55 });
    drawEllipseStroke(targetCtx, d.x, d.y - p * 10, rx * 0.92, ry * 0.88, { color: d.ringColor, width: 2.0, alpha: a * 0.42 });
  }
}

function drawMonolithShatterChunks(targetCtx, visX, visY, visW, visH) {
  if (!state || !Array.isArray(state.monolithDebris) || !state.monolithDebris.length) return;
  for (const c of state.monolithDebris) {
    if (c.x + 60 < visX || c.x - 60 > visX + visW || c.y + 60 < visY || c.y - 60 > visY + visH) continue;
    const p = clamp(c.t / c.life, 0, 1);
    const a = p < 0.72 ? 0.96 : clamp((1 - p) / 0.28, 0, 1) * 0.96;
    if (a <= 0.02) continue;
    if (IMG.shadow) {
      const shScale = clamp(1 - c.z / 180, 0.45, 1);
      drawDecal(targetCtx, IMG.shadow, c.x, c.y + 2, c.w * 1.55 * shScale, c.h * 0.72 * shScale, a * 0.62);
    }
    withTransform(targetCtx, c.x, c.y - c.z, c.rot, 1, 1, () => {
      drawRect(targetCtx, -c.w * 0.5, -c.h * 0.5, c.w, c.h, c.fill, a);
      drawRect(targetCtx, -c.w * 0.5, -c.h * 0.5, c.w, Math.max(1.5, c.h * 0.34), c.edge, a * 0.92);
    });
  }
}

function getHeroSurfaceKind(wx, wy) {
  const dmap = state && state.dungeonMap;
  if (dmap) {
    const cs = dmap.cellSize || 40;
    const gx = Math.floor(wx / cs);
    const gy = Math.floor(wy / cs);
    if (Array.isArray(smartTileBasins)) {
      for (const bs of smartTileBasins) {
        if (bs && gx >= bs.gx0 && gx < bs.gx0 + bs.w && gy >= bs.gy0 && gy < bs.gy0 + bs.h) return "water";
      }
    }
    const fz = typeof dmap.getFloorZones === "function" ? dmap.getFloorZones() : null;
    if (fz && fz.zones && gx >= 0 && gy >= 0 && gx < dmap.cols && gy < dmap.rows) {
      const z = fz.zones[gy * dmap.cols + gx];
      if (z === 2 || z === 3) return "carpet";
    }
  }
  return isCloister() ? "frost" : "stone";
}

function stepHeroSurfaceFootsteps(h, speed, dt) {
  if (!state) return;
  if (!Array.isArray(state.surfaceStepDecals)) state.surfaceStepDecals = [];
  for (let i = state.surfaceStepDecals.length - 1; i >= 0; i--) {
    const s = state.surfaceStepDecals[i];
    s.t += dt;
    if (s.t >= s.life) state.surfaceStepDecals.splice(i, 1);
  }
  if (!h || h.moveBlend <= 0.22 || speed < 24) return;
  h._stepDist = (h._stepDist || 0) + speed * dt;
  if (h._stepDist < 34) return;
  h._stepDist -= 34;
  h._stepSide = -(h._stepSide || 1);
  const surf = getHeroSurfaceKind(h.x, h.y);
  const fxX = h.x + h._stepSide * 5;
  const fxY = h.y + 1;
  if (surf === "water") {
    pass4Feel.surfaceSteps.water++;
    const glac = isGlacialCloisterDungeon() || isCloister();
    state.surfaceStepDecals.push({ kind: "water", x: fxX, y: fxY, t: 0, life: 0.58, r0: 6, r1: 28, color: glac ? "#9ceeff" : "#b8dce8", alpha: 0.36 });
    state.surfaceStepDecals.push({ kind: "water", x: fxX, y: fxY, t: 0.08, life: 0.52, r0: 4, r1: 19, color: glac ? "#dcf8ff" : "#e2f2f8", alpha: 0.28 });
  } else if (surf === "carpet") {
    smartTileCarpetSteps++;
    pass4Feel.surfaceSteps.carpet++;
    const glac = isGlacialCloisterDungeon() || isCloister();
    state.surfaceStepDecals.push({ kind: "carpet", x: fxX, y: fxY, t: 0, life: 0.40, r0: 4, r1: 13, color: glac ? "#88c8e2" : "#c48496", alpha: 0.24 });
  } else if (surf === "frost") {
    pass4Feel.surfaceSteps.frost++;
    state.surfaceStepDecals.push({ kind: "frost", x: fxX, y: fxY, t: 0, life: 0.46, r0: 3, r1: 11, color: "#a8ecff", alpha: 0.32 });
  } else {
    pass4Feel.surfaceSteps.stone++;
    state.surfaceStepDecals.push({ kind: "stone", x: fxX, y: fxY, t: 0, life: 0.36, r0: 3, r1: 11, color: "#9e9088", alpha: 0.22 });
  }
  if (state.surfaceStepDecals.length > 48) state.surfaceStepDecals.splice(0, state.surfaceStepDecals.length - 48);
}

function drawSurfaceFootsteps(targetCtx, visX, visY, visW, visH) {
  if (!state || !Array.isArray(state.surfaceStepDecals) || !state.surfaceStepDecals.length) return;
  for (const s of state.surfaceStepDecals) {
    if (s.x + 40 < visX || s.x - 40 > visX + visW || s.y + 40 < visY || s.y - 40 > visY + visH) continue;
    const p = clamp(s.t / s.life, 0, 1);
    const a = s.alpha * (1 - p);
    if (a <= 0.01) continue;
    const r = lerp(s.r0, s.r1, p);
    if (s.kind === "water") {
      drawEllipseStroke(targetCtx, s.x, s.y, r, r * 0.44, { color: s.color, width: 1.6 * (1 - p * 0.5), alpha: a });
    } else if (s.kind === "frost") {
      drawRect(targetCtx, s.x - 2.5, s.y - 1.5, 5, 3, s.color, a * 0.85);
      drawEllipseStroke(targetCtx, s.x, s.y, r * 0.8, r * 0.36, { color: s.color, width: 1.2, alpha: a * 0.72 });
    } else {
      drawEllipseStroke(targetCtx, s.x, s.y - p * 3, r * 0.72, r * 0.38, { color: s.color, width: 2.2, alpha: a });
    }
  }
}

// Subtle animated caustic & specular shimmer strictly inside water / glacial basin interiors (zero rim bleed, alpha <= 0.28).
function drawBasinWaterShimmer(targetCtx, visX, visY, visW, visH) {
  const dmap = state && state.dungeonMap;
  if (!dmap || !Array.isArray(smartTileBasins) || !smartTileBasins.length) return;
  const cs = dmap.cellSize || 40;
  const glac = isGlacialCloisterDungeon() || isCloister();
  const t = state.t || 0;
  const causticCol = glac ? "#8ce8ff" : "#9ad0e2";
  const glintCol = glac ? "#e8fbff" : "#ffe6d4";
  const pad = 64;
  for (let bi = 0; bi < smartTileBasins.length; bi++) {
    const bs = smartTileBasins[bi];
    if (!bs) continue;
    const ix = bs.gx0 * cs + 18;
    const iy = bs.gy0 * cs + 38;
    const iw = Math.max(12, bs.w * cs - 36);
    const ih = Math.max(12, bs.h * cs - 46);
    if (ix + iw < visX - pad || ix > visX + visW + pad || iy + ih < visY - pad || iy > visY + visH + pad) continue;

    for (let k = 0; k < 3; k++) {
      const phase = t * (0.55 + k * 0.14) + bi * 1.7 + k * 2.1;
      const u = 0.16 + 0.68 * (0.5 + 0.5 * Math.sin(phase));
      const v = 0.22 + 0.56 * ((k + 0.5) / 3 + 0.08 * Math.cos(phase * 0.8));
      const cx = ix + iw * u;
      const cy = iy + ih * v;
      const rx = Math.min(iw * 0.26, 18 + 8 * Math.sin(phase * 1.3));
      const ry = Math.min(ih * 0.22, 5.5 + 2.5 * Math.cos(phase * 1.1));
      const a = (glac ? 0.15 : 0.13) + 0.05 * Math.sin(phase * 1.7);
      drawEllipseStroke(targetCtx, cx, cy, rx, ry, { color: causticCol, width: 1.5, alpha: a });
    }
    for (let g = 0; g < 4; g++) {
      const gp = t * (1.35 + g * 0.22) + bi * 2.3 + g * 1.9;
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(gp), 3);
      if (pulse < 0.18) continue;
      const gx = ix + iw * (0.14 + 0.72 * (((bi * 3 + g * 7) % 11) / 10));
      const gy = iy + ih * (0.18 + 0.64 * (((bi * 5 + g * 3) % 9) / 8));
      const ga = (glac ? 0.26 : 0.22) * pulse;
      drawRect(targetCtx, gx - 4, gy - 0.8, 8, 1.6, glintCol, ga);
      drawRect(targetCtx, gx - 0.8, gy - 3, 1.6, 6, glintCol, ga * 0.85);
    }
    pass4Feel.waterShimmerDraws++;
  }
}


function pass3BiomeStonePalette() {
  if (isGlacialCloisterDungeon()) {
    return {
      top: "#3a4c60",
      inlay: "#273647",
      riserFront: "#1d2a39",
      riserWest: "#2a3c51",
      riserEast: "#141d29",
      lip: "#728fa8",
      groove: "#0d1622",
      mortar: "#121c28",
      dropFaceA: "#243446",
      dropFaceB: "#1e2c3c",
      wetRim: "#06111e",
      fringeMain: "#92bdd8",
      fringeDark: "#486b86",
      fringeBand: "#2a4966",
      threshTop: "#364759",
      threshBevel: "#5e7891",
    };
  }
  if (isConservatoryDungeon()) {
    return {
      top: "#334339",
      inlay: "#222f27",
      riserFront: "#19241d",
      riserWest: "#24342a",
      riserEast: "#111914",
      lip: "#5f7668",
      groove: "#0b130e",
      mortar: "#121b15",
      dropFaceA: "#233027",
      dropFaceB: "#1c2720",
      wetRim: "#07100a",
      fringeMain: "#99b37c",
      fringeDark: "#4c633c",
      fringeBand: "#293c28",
      threshTop: "#303e35",
      threshBevel: "#546b5c",
    };
  }
  return {
    top: "#3b343f",
    inlay: "#28222c",
    riserFront: "#1f1a24",
    riserWest: "#2d2634",
    riserEast: "#15111a",
    lip: "#6d6065",
    groove: "#100c14",
    mortar: "#141018",
    dropFaceA: "#28222d",
    dropFaceB: "#211b26",
    wetRim: "#08040c",
    fringeMain: "#b89352",
    fringeDark: "#6a4f25",
    fringeBand: "#5c1b28",
    threshTop: "#363039",
    threshBevel: "#65595e",
  };
}

// Carved octagonal stone plinth (2.5D ~58 deg projection) + tight per-foot contact AO.
// Uses strictly Sprite System v2.6 draw helpers (zero raw Canvas2D calls).
// Lag fix: plinths are static per biome/size/foot mode, so each variant is rasterized ONCE into a cached canvas
// and then drawn with a single drawSprite instead of ~25 polygon/helper calls per prop per frame.
const lagPlinthCache = new Map();
const LAG_PLINTH_SS = 2; // 2x supersample keeps the carved edges crisp
function drawOctagonalStonePlinth(targetCtx, x, y, opts = {}) {
  if (typeof document === "undefined" || !modules || !modules.spriteSystem) { drawOctagonalStonePlinthRaw(targetCtx, x, y, opts); return; }
  const rx = opts.rx || 32, ry = opts.ry || 14, rise = opts.rise || 9, footMode = opts.footMode || "tripod";
  const biome = isGlacialCloisterDungeon() ? "glacial" : (isConservatoryDungeon() ? "conservatory" : "scarlet");
  const shadowKey = IMG && IMG.shadow ? lagImgId(IMG.shadow) : 0;
  const key = biome + "|" + rx + "|" + ry + "|" + rise + "|" + footMode + "|" + shadowKey;
  let ent = lagPlinthCache.get(key);
  if (!ent) {
    try {
      const halfW = Math.ceil(rx * 1.2 + 8);
      const top = Math.ceil(ry + 6);
      const bot = Math.ceil(ry + rise + ry * 1.05 + 8);
      const cw = halfW * 2, ch = top + bot;
      const c = lagMakeCanvas(cw * LAG_PLINTH_SS, ch * LAG_PLINTH_SS);
      const g = modules.spriteSystem.getCanvas2D(c, LAGFIX_CANVAS_OPTS);
      withTransform(g, halfW * LAG_PLINTH_SS, top * LAG_PLINTH_SS, 0, LAG_PLINTH_SS, LAG_PLINTH_SS, () => {
        drawOctagonalStonePlinthRaw(g, 0, 0, { rx, ry, rise, footMode });
      });
      ent = { img: c, halfW, top, cw, ch };
      lagPlinthCache.set(key, ent);
      lagBakeStats.bakedPlinths++;
    } catch (err) { lagBakeStats.bakeFailures++; drawOctagonalStonePlinthRaw(targetCtx, x, y, opts); return; }
  }
  drawSprite(targetCtx, ent.img, Math.round(x) - ent.halfW, Math.round(y) - ent.top, { w: ent.cw, h: ent.ch, anchorX: 0, anchorY: 0 });
  pass3GroundingStats.plinthDraws++;
}

function drawOctagonalStonePlinthRaw(targetCtx, x, y, opts = {}) {
  const pal = pass3BiomeStonePalette();
  const rx = opts.rx || 32;
  const ry = opts.ry || 14;
  const rise = opts.rise || 9;
  const footMode = opts.footMode || "tripod"; // "tripod" | "pedestal" | "pole"
  const cx = Math.round(x);
  const cy = Math.round(y);
  const flatHalf = Math.round(rx * 0.56);
  const chamY = Math.max(3, Math.round(ry * 0.44));

  // 1. Tight base contact AO hugging the plinth foot
  if (IMG.shadow) {
    drawDecal(targetCtx, IMG.shadow, cx + 2, cy + rise + 2, rx * 2.22, ry * 1.98, 0.72);
    drawDecal(targetCtx, IMG.shadow, cx + 1, cy + rise + 1, rx * 1.85, ry * 1.45, 0.54);
  }
  drawRect(targetCtx, cx - flatHalf - 4, cy + ry + rise - 1, (flatHalf + 4) * 2, 3, "#06030a", 0.64);

  // 2. Carved octagonal vertical riser (SW chamfer, S front face, SE chamfer)
  const rTopY = cy + ry - chamY;
  const rBotY = cy + ry + rise;
  // Center front face
  drawRect(targetCtx, cx - flatHalf, cy + ry, flatHalf * 2, rise, pal.riserFront, 0.98);
  // Left (SW) & right (SE) 45-deg chamfered riser faces in 2px horizontal steps
  const steps = Math.max(2, Math.ceil(chamY / 2));
  for (let i = 0; i < steps; i++) {
    const frac = i / steps;
    const bandY = Math.round(rTopY + frac * chamY);
    const bandH = Math.max(2, Math.ceil(chamY / steps));
    const outerHalf = Math.round(rx - frac * (rx - flatHalf));
    const sideW = Math.max(2, outerHalf - flatHalf);
    drawRect(targetCtx, cx - outerHalf, bandY, sideW, rise + bandH, pal.riserWest, 0.98);
    drawRect(targetCtx, cx + flatHalf, bandY, sideW, rise + bandH, pal.riserEast, 0.98);
  }
  // Carved mid-riser molding groove + bottom plinth lip
  drawRect(targetCtx, cx - flatHalf, cy + ry + Math.floor(rise * 0.52), flatHalf * 2, 1, pal.groove, 0.85);
  drawRect(targetCtx, cx - flatHalf, rBotY - 2, flatHalf * 2, 2, pal.groove, 0.72);

  // 3. Carved octagonal top cap (45-deg chamfered north/south edges)
  const topSteps = Math.max(3, Math.ceil(chamY / 2));
  for (let i = 0; i < topSteps; i++) {
    const frac = i / topSteps;
    const halfW = Math.round(flatHalf + frac * (rx - flatHalf));
    const stepH = Math.max(2, Math.ceil(chamY / topSteps));
    const ny = Math.round(cy - ry + frac * chamY);
    const sy = Math.round(cy + ry - frac * chamY - stepH);
    drawRect(targetCtx, cx - halfW, ny, halfW * 2, stepH + 1, pal.top, 0.99);
    drawRect(targetCtx, cx - halfW, sy, halfW * 2, stepH + 1, pal.top, 0.99);
  }
  // Full-width center band of top cap
  drawRect(targetCtx, cx - rx, cy - ry + chamY, rx * 2, Math.max(2, (ry - chamY) * 2 + 1), pal.top, 0.99);

  // 4. Recessed carved inner octagonal inlay + chiseled bevel lip highlights
  const irx = Math.round(rx * 0.74);
  const iry = Math.round(ry * 0.68);
  const iflat = Math.round(irx * 0.58);
  drawRect(targetCtx, cx - irx, cy - Math.round(iry * 0.45), irx * 2, Math.max(2, Math.round(iry * 0.9)), pal.inlay, 0.95);
  drawRect(targetCtx, cx - iflat, cy - iry, iflat * 2, iry * 2, pal.inlay, 0.95);
  // Crisp north & south top-lip bevel highlights
  drawRect(targetCtx, cx - flatHalf, cy - ry, flatHalf * 2, 2, pal.lip, 0.92);
  drawRect(targetCtx, cx - flatHalf, cy + ry - 1, flatHalf * 2, 2, pal.lip, 0.78);
  drawRect(targetCtx, cx - rx, cy - ry + chamY, 2, Math.max(2, (ry - chamY) * 2), pal.lip, 0.55);

  // 5. Tight per-foot / socket contact AO directly on the plinth top surface
  if (footMode === "tripod") {
    const legSpan = Math.round(rx * 0.47);
    if (IMG.shadow) {
      drawDecal(targetCtx, IMG.shadow, cx - legSpan, cy + 1, 17, 7, 0.84);
      drawDecal(targetCtx, IMG.shadow, cx + legSpan, cy + 1, 17, 7, 0.84);
      drawDecal(targetCtx, IMG.shadow, cx, cy - 4, 16, 6, 0.78);
    }
    drawRect(targetCtx, cx - legSpan - 3, cy, 6, 2, "#06030a", 0.76);
    drawRect(targetCtx, cx + legSpan - 3, cy, 6, 2, "#06030a", 0.76);
  } else if (footMode === "pedestal") {
    drawRect(targetCtx, cx - 10, cy - 4, 20, 8, pal.groove, 0.72);
    if (IMG.shadow) drawDecal(targetCtx, IMG.shadow, cx, cy, 28, 10, 0.84);
  } else {
    drawRect(targetCtx, cx - 7, cy - 3, 14, 6, pal.groove, 0.78);
    if (IMG.shadow) drawDecal(targetCtx, IMG.shadow, cx, cy, 22, 9, 0.84);
  }
  pass3GroundingStats.plinthDraws++;
}

// Recessed 32px north drop-wall, 12px E/W beveled inner trim & wet-stone AO rim for sunken basins,
// plus worn stone thresholds & woven gold/frost fringe on carpet runner ends.
function drawArchitecturalGrounding(targetCtx, visX, visY, visW, visH) {
  const dmap = state.dungeonMap;
  if (!dmap) return;
  const cs = dmap.cellSize || 40;
  const pal = pass3BiomeStonePalette();
  const pad = 120;

  // --- A. Sunken Water / Glacial Basins: 32px recessed north drop-wall + 12px E/W beveled trim + wet-stone AO rim ---
  if (Array.isArray(smartTileBasins) && smartTileBasins.length) {
    const DROP_H = 32;
    const BEVEL_W = 12;
    const COPING = 5;
    for (const bs of smartTileBasins) {
      if (!bs) continue;
      const rx = bs.gx0 * cs;
      const ry = bs.gy0 * cs;
      const rw = bs.w * cs;
      const rh = bs.h * cs;
      if (rx + rw + 32 < visX - pad || rx - 32 > visX + visW + pad || ry + rh + 32 < visY - pad || ry - 32 > visY + visH + pad) continue;

      // 1. Outer wet-stone dampness / roughness AO rim around the basin perimeter
      drawRect(targetCtx, rx - 14, ry - 14, rw + 28, 14, pal.wetRim, 0.22);
      drawRect(targetCtx, rx - 14, ry + rh, rw + 28, 14, pal.wetRim, 0.24);
      drawRect(targetCtx, rx - 14, ry, 14, rh, pal.wetRim, 0.22);
      drawRect(targetCtx, rx + rw, ry, 14, rh, pal.wetRim, 0.22);
      drawRect(targetCtx, rx - 7, ry - 7, rw + 14, 7, pal.wetRim, 0.34);
      drawRect(targetCtx, rx - 7, ry + rh, rw + 14, 7, pal.wetRim, 0.36);
      drawRect(targetCtx, rx - 7, ry, 7, rh, pal.wetRim, 0.34);
      drawRect(targetCtx, rx + rw, ry, 7, rh, pal.wetRim, 0.34);

      // 2. 32px Recessed North Inner Drop-Wall (visible vertical masonry face + ashlar courses + cast AO)
      const innerX = rx + COPING;
      const innerW = Math.max(8, rw - COPING * 2);
      const dropY = ry + COPING;
      // Top overhang coping shadow
      drawRect(targetCtx, innerX, dropY, innerW, 6, "#06040a", 0.78);
      // Course 1 & Course 2 recessed vertical stone masonry
      const c1Y = dropY + 6;
      const c1H = 11;
      const c2Y = c1Y + c1H;
      const c2H = DROP_H - 6 - c1H;
      drawRect(targetCtx, innerX, c1Y, innerW, c1H, pal.dropFaceA, 0.96);
      drawRect(targetCtx, innerX, c2Y, innerW, c2H, pal.dropFaceB, 0.96);
      // Horizontal mortar seam between courses
      drawRect(targetCtx, innerX, c2Y, innerW, 2, pal.mortar, 0.85);
      // Staggered vertical ashlar mortar joints
      for (let mx = innerX + 24; mx < innerX + innerW - 12; mx += 32) {
        drawRect(targetCtx, mx, c1Y, 2, c1H, pal.mortar, 0.72);
        drawRect(targetCtx, mx - 14, c2Y + 1, 2, c2H - 1, pal.mortar, 0.72);
      }
      // Wet waterline darkening along the base of the drop-wall
      drawRect(targetCtx, innerX, dropY + DROP_H - 5, innerW, 5, pal.wetRim, 0.56);
      // Downward-cast floor/water AO below the recessed north drop-wall
      drawSoftAOShadow(targetCtx, innerX + BEVEL_W - 2, dropY + DROP_H, Math.max(8, innerW - (BEVEL_W - 2) * 2), 20, 0.68, "south");

      // 3. 12px East & West Beveled Inner Trim + inward-cast AO
      const trimY = ry + COPING;
      const trimH = Math.max(8, rh - COPING * 2);
      // West inner bevel (faces east into the basin)
      drawRect(targetCtx, rx + COPING, trimY, 4, trimH, pal.top, 0.96);
      drawRect(targetCtx, rx + COPING + 4, trimY, 5, trimH, pal.riserWest, 0.95);
      drawRect(targetCtx, rx + COPING + 9, trimY, 3, trimH, pal.groove, 0.88);
      drawSoftAOShadow(targetCtx, rx + COPING + BEVEL_W, trimY + DROP_H * 0.5, Math.max(8, trimH - DROP_H * 0.5), 14, 0.56, "east");
      // East inner bevel (faces west into the basin)
      drawRect(targetCtx, rx + rw - COPING - 4, trimY, 4, trimH, pal.riserFront, 0.96);
      drawRect(targetCtx, rx + rw - COPING - 9, trimY, 5, trimH, pal.riserEast, 0.95);
      drawRect(targetCtx, rx + rw - COPING - 12, trimY, 3, trimH, pal.groove, 0.88);
      drawSoftAOShadow(targetCtx, rx + rw - COPING - BEVEL_W, trimY + DROP_H * 0.5, Math.max(8, trimH - DROP_H * 0.5), 14, 0.58, "west");

      // 4. Outer Carved Stone Coping Lip (N, S, W, E) + crisp top-lip bevel highlights
      drawRect(targetCtx, rx, ry, rw, COPING, pal.top, 0.98);
      drawRect(targetCtx, rx, ry + rh - COPING, rw, COPING, pal.riserFront, 0.98);
      drawRect(targetCtx, rx, ry, COPING, rh, pal.top, 0.98);
      drawRect(targetCtx, rx + rw - COPING, ry, COPING, rh, pal.riserFront, 0.98);
      drawRect(targetCtx, rx, ry, rw, 2, pal.lip, 0.90);
      drawRect(targetCtx, rx, ry + rh - COPING, rw, 2, pal.lip, 0.84);
      drawSoftAOShadow(targetCtx, innerX + BEVEL_W, ry + rh - COPING, Math.max(8, innerW - BEVEL_W * 2), 10, 0.44, "north");
      pass3GroundingStats.basinTrims++;
    }
  }

  // --- B. Carpet Runner Thresholds & Woven Gold/Frost Fringe ---
  const drawCarpetEnd = (x, y, span, dir) => {
    // dir: "south" | "north" | "west" | "east" (direction facing outward from carpet onto stone)
    const isHoriz = dir === "south" || dir === "north";
    const bx = isHoriz ? x : (dir === "west" ? x - 24 : x);
    const by = isHoriz ? (dir === "north" ? y - 24 : y) : y;
    const bw = isHoriz ? span : 24;
    const bh = isHoriz ? 24 : span;
    if (bx + bw < visX - pad || bx > visX + visW + pad || by + bh < visY - pad || by > visY + visH + pad) return;

    const threshThick = 14;
    const overhang = 10;
    if (dir === "south") {
      // Worn stone threshold sill just beyond carpet end + outward drop shadow
      drawSoftAOShadow(targetCtx, x - overhang, y + threshThick, span + overhang * 2, 10, 0.48, "south");
      drawRect(targetCtx, x - overhang, y, span + overhang * 2, threshThick, pal.threshTop, 0.96);
      drawRect(targetCtx, x - overhang, y, span + overhang * 2, 2, pal.threshBevel, 0.86);
      drawRect(targetCtx, x - overhang, y + threshThick - 2, span + overhang * 2, 2, pal.groove, 0.82);
      // Woven embroidered end band on carpet edge
      drawRect(targetCtx, x + 2, y - 8, span - 4, 6, pal.fringeBand, 0.95);
      drawRect(targetCtx, x + 2, y - 9, span - 4, 2, pal.fringeMain, 0.90);
      drawRect(targetCtx, x + 2, y - 2, span - 4, 2, pal.groove, 0.72);
      // Individual woven fringe tassels overhanging the threshold
      for (let fx = x + 4; fx < x + span - 4; fx += 6) {
        drawRect(targetCtx, fx, y, 3, 8, pal.fringeMain, 0.92);
        drawRect(targetCtx, fx, y + 6, 3, 2, pal.fringeDark, 0.85);
      }
    } else if (dir === "north") {
      drawSoftAOShadow(targetCtx, x - overhang, y - threshThick, span + overhang * 2, 10, 0.48, "north");
      drawRect(targetCtx, x - overhang, y - threshThick, span + overhang * 2, threshThick, pal.threshTop, 0.96);
      drawRect(targetCtx, x - overhang, y - threshThick, span + overhang * 2, 2, pal.threshBevel, 0.86);
      drawRect(targetCtx, x - overhang, y - 2, span + overhang * 2, 2, pal.groove, 0.82);
      drawRect(targetCtx, x + 2, y + 2, span - 4, 6, pal.fringeBand, 0.95);
      drawRect(targetCtx, x + 2, y + 7, span - 4, 2, pal.fringeMain, 0.90);
      for (let fx = x + 4; fx < x + span - 4; fx += 6) {
        drawRect(targetCtx, fx, y - 8, 3, 8, pal.fringeMain, 0.92);
        drawRect(targetCtx, fx, y - 8, 3, 2, pal.fringeDark, 0.85);
      }
    } else if (dir === "west") {
      drawSoftAOShadow(targetCtx, x - threshThick, y - overhang, span + overhang * 2, 10, 0.48, "west");
      drawRect(targetCtx, x - threshThick, y - overhang, threshThick, span + overhang * 2, pal.threshTop, 0.96);
      drawRect(targetCtx, x - threshThick, y - overhang, 2, span + overhang * 2, pal.threshBevel, 0.86);
      drawRect(targetCtx, x - 2, y - overhang, 2, span + overhang * 2, pal.groove, 0.82);
      drawRect(targetCtx, x + 2, y + 2, 6, span - 4, pal.fringeBand, 0.95);
      drawRect(targetCtx, x + 7, y + 2, 2, span - 4, pal.fringeMain, 0.90);
      for (let fy = y + 4; fy < y + span - 4; fy += 6) {
        drawRect(targetCtx, x - 8, fy, 8, 3, pal.fringeMain, 0.92);
        drawRect(targetCtx, x - 8, fy, 2, 3, pal.fringeDark, 0.85);
      }
    } else if (dir === "east") {
      drawSoftAOShadow(targetCtx, x + threshThick, y - overhang, span + overhang * 2, 10, 0.48, "east");
      drawRect(targetCtx, x, y - overhang, threshThick, span + overhang * 2, pal.threshTop, 0.96);
      drawRect(targetCtx, x + threshThick - 2, y - overhang, 2, span + overhang * 2, pal.groove, 0.82);
      drawRect(targetCtx, x, y - overhang, 2, span + overhang * 2, pal.threshBevel, 0.86);
      drawRect(targetCtx, x - 8, y + 2, 6, span - 4, pal.fringeBand, 0.95);
      drawRect(targetCtx, x - 9, y + 2, 2, span - 4, pal.fringeMain, 0.90);
      for (let fy = y + 4; fy < y + span - 4; fy += 6) {
        drawRect(targetCtx, x, fy, 8, 3, pal.fringeMain, 0.92);
        drawRect(targetCtx, x + 6, fy, 2, 3, pal.fringeDark, 0.85);
      }
    }
    pass3GroundingStats.carpetThresholds++;
  };

  if (isGlacialCloisterDungeon()) {
    drawCarpetEnd(48 * cs, 62 * cs, 4 * cs, "south");
    drawCarpetEnd(48 * cs, 20 * cs, 4 * cs, "north");
    drawCarpetEnd(23 * cs, 39 * cs, 3 * cs, "west");
    drawCarpetEnd(77 * cs, 39 * cs, 3 * cs, "east");
  } else if (isSunkenReliquary()) {
    drawCarpetEnd(48 * cs, 62 * cs, 4 * cs, "south");
    drawCarpetEnd(48 * cs, 20 * cs, 4 * cs, "north");
    drawCarpetEnd(24 * cs, 39 * cs, 3 * cs, "west");
    drawCarpetEnd(76 * cs, 39 * cs, 3 * cs, "east");
  } else if (isScarletStageOnly()) {
    const [sx0, sy0, sx1, sy1] = l3FloorArch().spine;
    const span = (sx1 - sx0 + 1) * cs;
    drawCarpetEnd(sx0 * cs, (sy1 + 1) * cs, span, "south");
    drawCarpetEnd(sx0 * cs, sy0 * cs, span, "north");
  }
  if (typeof window !== "undefined") window.__pass3Grounding = pass3GroundingStats;
}

function drawTiledObsidianCap(targetCtx, x, y, w, h) {
  const capImg = IMG.gothicWallCap || IMG.wallCapObsidian;
  if (!capImg) return;
  const capFilter = isGlacialCloisterDungeon() ? GLACIAL_FROST_STONE_FILTER : "brightness(0.62) saturate(0.55)";
  const tile = 64;
  for (let ty = y; ty < y + h; ty += tile) {
    const sh = Math.min(tile, y + h - ty);
    for (let tx = x; tx < x + w; tx += tile) {
      const sw = Math.min(tile, x + w - tx);
      drawSprite(targetCtx, lagFiltered(capImg, capFilter), Math.round(tx + sw * 0.5), Math.round(ty + sh * 0.5), {
        w: sw + 1,
        h: sh + 1,
        alpha: 1.0,
      });
    }
  }
}

function scarletFloorChunkHash(tx, ty) {
  let h = ((Math.imul(tx | 0, 374761393) ^ Math.imul(ty | 0, 668265263)) >>> 0);
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h;
}

function scarletFloorChunkImage(tx, ty) {
  if (!IMG.floorStoneA) return IMG.floorStoneB || null;
  if (!IMG.floorStoneB) return IMG.floorStoneA;
  return (scarletFloorChunkHash(tx, ty) & 1) === 0 ? IMG.floorStoneA : IMG.floorStoneB;
}

function drawScarletBareFloor1to1(targetCtx, visX, visY, visW, visH) {
  if (!IMG.floorStoneA && !IMG.floorStoneB) return;
  const CHUNK = 1024;
  const tx0 = Math.floor(visX / CHUNK) - 1;
  const tx1 = Math.floor((visX + visW) / CHUNK) + 1;
  const ty0 = Math.floor(visY / CHUNK) - 1;
  const ty1 = Math.floor((visY + visH) / CHUNK) + 1;
  for (let ty = ty0; ty <= ty1; ty++) {
    const cy = ty * CHUNK + CHUNK * 0.5;
    for (let tx = tx0; tx <= tx1; tx++) {
      const img = scarletFloorChunkImage(tx, ty);
      if (!img) continue;
      drawSprite(targetCtx, img, tx * CHUNK + CHUNK * 0.5, cy, { w: CHUNK, h: CHUNK, alpha: 1 });
    }
  }
}

function drawScarletWalkableFloor1to1(targetCtx, visX, visY, visW, visH) {
  const walk = scarletAbyssState.walk;
  if (!walk || (!IMG.floorStoneA && !IMG.floorStoneB)) return;
  const cols = scarletAbyssState.cols || 100, rows = scarletAbyssState.rows || 80, cs = scarletAbyssState.cs || 40;
  const gx0 = Math.max(0, Math.floor(visX / cs) - 1);
  const gx1 = Math.min(cols - 1, Math.ceil((visX + visW) / cs) + 1);
  const gy0 = Math.max(0, Math.floor(visY / cs) - 1);
  const gy1 = Math.min(rows - 1, Math.ceil((visY + visH) / cs) + 1);
  const CELLS_PER_CHUNK = 26;
  const drawW = cs + 0.75, drawH = cs + 0.75;
  for (let gy = gy0; gy <= gy1; gy++) {
    const rowOff = gy * cols;
    const ty = Math.floor(gy / CELLS_PER_CHUNK);
    const ly = gy - ty * CELLS_PER_CHUNK;
    const cy = (gy + 0.5) * cs;
    for (let gx = gx0; gx <= gx1; gx++) {
      if (walk[rowOff + gx] !== 1) continue;
      const tx = Math.floor(gx / CELLS_PER_CHUNK);
      const lx = gx - tx * CELLS_PER_CHUNK;
      const plateImg = scarletFloorChunkImage(tx, ty);
      if (!plateImg) continue;
      const pw = plateImg.naturalWidth || plateImg.width || 1024;
      const ph = plateImg.naturalHeight || plateImg.height || 1024;
      const fw = pw / CELLS_PER_CHUNK, fh = ph / CELLS_PER_CHUNK;
      drawSpriteFrame(targetCtx, plateImg, lx, fw, fh, (gx + 0.5) * cs, cy, { row: ly, w: drawW, h: drawH, alpha: 1 });
    }
  }
}

function drawScarletPaintedRoomPlates(targetCtx, visX, visY, visW, visH) {
  if (!isScarletStageOnly() || smartTileDebugMode) return;
  const walk = scarletAbyssState.walk;
  if (!walk || (!IMG.floorStoneA && !IMG.floorStoneB)) return;
  const cols = scarletAbyssState.cols || 100, rows = scarletAbyssState.rows || 80, cs = scarletAbyssState.cs || 40;
  const gx0 = Math.max(0, Math.floor(visX / cs) - 1);
  const gx1 = Math.min(cols - 1, Math.ceil((visX + visW) / cs) + 1);
  const gy0 = Math.max(0, Math.floor(visY / cs) - 1);
  const gy1 = Math.min(rows - 1, Math.ceil((visY + visH) / cs) + 1);
  // Build fast basin + 1-cell feathered edge lookup so Slot 2 water basins blend organically into the 1:1 flagstones
  let basinSet = null, basinEdgeSet = null;
  if (Array.isArray(smartTileBasins) && smartTileBasins.length) {
    basinSet = new Set(); basinEdgeSet = new Set();
    for (const bs of smartTileBasins) {
      if (!bs || !Array.isArray(bs.cells)) continue;
      for (const c of bs.cells) basinSet.add(c.gy * cols + c.gx);
    }
    for (const idx of basinSet) {
      const bx = idx % cols, by = (idx - bx) / cols;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = bx + dx, ny = by + dy;
        if (nx >= 0 && ny >= 0 && nx < cols && ny < rows) {
          const ni = ny * cols + nx;
          if (!basinSet.has(ni)) basinEdgeSet.add(ni);
        }
      }
    }
  }
  // 26 cells * 40px = 1040px per 1024px seamless chunk (~1.015x native 1:1 texel density, zero stretched upscaling)
  const CELLS_PER_CHUNK = 26;
  const drawW = cs + 0.75, drawH = cs + 0.75;
  for (let gy = gy0; gy <= gy1; gy++) {
    const rowOff = gy * cols;
    const ty = Math.floor(gy / CELLS_PER_CHUNK);
    const ly = gy - ty * CELLS_PER_CHUNK;
    const cy = (gy + 0.5) * cs;
    for (let gx = gx0; gx <= gx1; gx++) {
      const idx = rowOff + gx;
      if (walk[idx] !== 1) continue;
      const tx = Math.floor(gx / CELLS_PER_CHUNK);
      const lx = gx - tx * CELLS_PER_CHUNK;
      const plateImg = scarletFloorChunkImage(tx, ty);
      if (!plateImg) continue;
      const pw = plateImg.naturalWidth || plateImg.width || 1024;
      const ph = plateImg.naturalHeight || plateImg.height || 1024;
      const fw = pw / CELLS_PER_CHUNK, fh = ph / CELLS_PER_CHUNK;
      const isBasin = basinSet ? basinSet.has(idx) : false;
      const isEdge = !isBasin && basinEdgeSet ? basinEdgeSet.has(idx) : false;
      // combineAB: out = alpha * 1:1PaintedStone + (1 - alpha) * SmartTile(10+6 dynamic lights + animated water + combat wear)
      const alpha = 0.86;
      drawSpriteFrame(targetCtx, plateImg, lx, fw, fh, (gx + 0.5) * cs, cy, { row: ly, w: drawW, h: drawH, alpha });
    }
  }
}

// Layer 3 (?layer=3): Floor Architecture overlay, drawn 1:1 (native texel density) over the Layer 1 floor + Layer 2 walls.
// Muted burgundy woven carpet runner along the central N-S nave spine + North High Altar dais (4px dark border),
// and 4 framed walkable ritual water basins (carved dark-slate rim, sapphire-cyan water hard-clipped inside the inner rim).
// Purely visual: no collision is added, every basin and rim cell stays walkable.
function drawScarletLayer3FloorArchitecture(targetCtx, alpha = 1) {
  if (!isScarletStageOnly() || smartTileDebugMode) return;
  const img = isSunkenReliquary() ? IMG.layer3FloorArchReliquary : IMG.layer3FloorArchScarlet;
  if (!img) return;
  const dmap = state.dungeonMap;
  if (!dmap) return;
  drawSprite(targetCtx, lagFiltered(img, "brightness(0.92) saturate(0.55)"), dmap.width * 0.5, dmap.height * 0.5, { w: dmap.width, h: dmap.height, alpha });
}

// ======================= Layer 4 (?layer=4): architectural props + split-budget lighting =======================
// Floor decal pass: muted carved stone medallions (< L* 26), drawn under contact shadows, Crimson and props.
function drawScarletLayer4Medallions(targetCtx, visX, visY, visW, visH) {
  const img = IMG.layer4MedallionMutedStone;
  if (!img) return;
  const pad = 260;
  for (const m of scarletAbyssState.floorMedallions) {
    if (m.x + m.size < visX - pad || m.x - m.size > visX + visW + pad || m.y + m.size < visY - pad || m.y - m.size > visY + visH + pad) continue;
    drawSprite(targetCtx, lagFiltered(img, "brightness(0.86) saturate(0.60)"), Math.round(m.x), Math.round(m.y), { w: m.size, h: m.size, alpha: 0.85 });
  }
  drawReliquaryMonolithRubbleDecals(targetCtx, visX, visY, visW, visH);
}

// Wall sconces (both Crimson stages) mounted on the south-facing blind-arch facades.
function drawScarletLayer4Sconces(targetCtx, visX, visY, visW, visH) {
  if (!IMG.wallSconceScarlet || !Array.isArray(state.dungeonSconces)) return;
  for (const sc of state.dungeonSconces) {
    if (sc.x + 60 < visX || sc.x - 60 > visX + visW || sc.y + 80 < visY || sc.y - 80 > visY + visH) continue;
    drawSprite(targetCtx, IMG.wallSconceScarlet, sc.x, sc.y + 20, { w: 28, h: 42, anchorY: 1 });
  }
}

// Destructible Slot 3 props: Sunken Reliquary 2x2 gothic pillars, Scarlet Nave breakable barricades.
function scarletLayer4Destructibles() {
  const dm = state.dungeonMap;
  const out = [];
  if (!dm || !Array.isArray(dm.barricades)) return out;
  const cs = dm.cellSize || 40;
  for (const b of dm.barricades) {
    if (b.broken) continue;
    const cells = Array.isArray(b.cells) ? b.cells : [];
    let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
    for (const c of cells) {
      const idx = typeof c === "number" ? c : (c.gy * dm.cols + c.gx);
      const gx = idx % dm.cols, gy = (idx - gx) / dm.cols;
      gx0 = Math.min(gx0, gx); gx1 = Math.max(gx1, gx); gy0 = Math.min(gy0, gy); gy1 = Math.max(gy1, gy);
    }
    if (!Number.isFinite(gx0)) continue;
    out.push({ b, x0: gx0 * cs, y0: gy0 * cs, x1: (gx1 + 1) * cs, y1: (gy1 + 1) * cs, pillar: !!dm._reliquary });
  }
  return out;
}

function drawScarletLayer4Destructible(targetCtx, p) {
  const cx = (p.x0 + p.x1) * 0.5;
  if (p.pillar) {
    // crisp dark directional contact shadow (cast down-right) under the pillar base
    drawDecal(targetCtx, IMG.shadow, cx + 6, p.y1 - 2, 92, 28, 0.86);
    drawDecal(targetCtx, IMG.shadow, cx, p.y1 - 4, 62, 20, 0.7);
    const img = IMG.sideJambScarlet;
    if (img) drawSprite(targetCtx, img, cx, p.y1 + 2, { w: 58, h: 132, anchorY: 1 });
  } else {
    drawDecal(targetCtx, IMG.shadow, cx + 6, p.y1 - 2, (p.x1 - p.x0) * 0.98, 26, 0.8);
    const img = IMG.barricadeScarlet;
    if (!img) return;
    const cs = 40;
    for (let y = p.y0; y < p.y1 - 0.5; y += cs) {
      for (let x = p.x0; x < p.x1 - 0.5; x += cs) {
        drawSprite(targetCtx, img, x + cs * 0.5, y + cs * 0.5, { w: cs + 0.5, h: cs + 0.5 });
      }
    }
  }
}

function drawScarletLayer4Brazier(targetCtx, l) {
  drawOctagonalStonePlinth(targetCtx, l.x, l.y - 11, { rx: 34, ry: 14, rise: 9, footMode: "tripod" });
  const img = IMG.brazier;
  if (img) drawSprite(targetCtx, img, l.x, l.y, { w: 78, h: 104, anchorY: 1 });
}


// ======================= Living Stone & Destructible Reliquary Monoliths =======================
const RELIQUARY_MONOLITH_R = 28;
const RELIQUARY_MONOLITH_CLEARANCE = 150;
let waveIntensitySmooth = 0;
let waveIntensityOverride = null;

function getWaveChoreographyIntensity() {
  if (typeof waveIntensityOverride === "number") return clamp(waveIntensityOverride, 0, 1);
  return waveIntensitySmooth;
}

function stepWaveChoreographyIntensity(dt) {
  let target = 0;
  if (choreo && typeof choreo.activePatterns === "function") {
    const ap = choreo.activePatterns();
    if (ap && ap.length > 0) {
      for (const p of ap) {
        if (p.pattern === "encirclement" || p.pattern === "pack-burst" || p.pattern === "stampede") target = Math.max(target, 0.92);
        else target = Math.max(target, 0.65);
      }
    }
  }
  if (state && Array.isArray(state.enemies) && state.enemies.some((e) => !e.dead && (e.isBoss || e.role === "miniboss"))) {
    target = Math.max(target, 1.0);
  }
  const rate = target > waveIntensitySmooth ? 3.2 : 1.6;
  waveIntensitySmooth += (target - waveIntensitySmooth) * Math.min(1, dt * rate);
}

function inDeformerViewport(x, y, vx, vy, vw, vh) {
  const margin = 128;
  return x >= vx - margin && x <= vx + vw + margin && y >= vy - margin && y <= vy + vh + margin;
}

function applyBrazierWaveSwell(mesh, intensity, t, phase) {
  if (!mesh || !mesh.verts || intensity <= 0.01) return;
  const pulse = 0.85 + 0.15 * Math.sin(t * 7.5 + phase);
  const stretchY = 0.15 * intensity * pulse;
  const flareX = 0.045 * intensity * pulse;
  for (let i = 0; i < mesh.verts.length; i++) {
    const v = mesh.verts[i];
    const lift = Math.pow(1 - v.v, 1.35);
    v.dy -= stretchY * lift;
    v.dx += (v.u - 0.5) * flareX * lift;
  }
}

function monolithClearancesAt(x, y, dmap, braziers, basins, existing) {
  const cs = (dmap && dmap.cellSize) || 40;
  const wallDist = dmap && typeof dmap.getSDF === "function" ? dmap.getSDF(x, y) : 0;
  let minBrazier = Infinity;
  for (const b of braziers) {
    const d = Math.hypot(x - b.x, y - b.y);
    if (d < minBrazier) minBrazier = d;
  }
  let minBasin = Infinity;
  for (const [bx, by, bw, bh] of basins) {
    const rx0 = bx * cs, ry0 = by * cs, rx1 = (bx + bw) * cs, ry1 = (by + bh) * cs;
    const dx = x < rx0 ? rx0 - x : (x > rx1 ? x - rx1 : 0);
    const dy = y < ry0 ? ry0 - y : (y > ry1 ? y - ry1 : 0);
    const d = Math.hypot(dx, dy);
    if (d < minBasin) minBasin = d;
  }
  let minMono = Infinity;
  for (const o of existing) {
    const d = Math.hypot(x - o.x, y - o.y);
    if (d < minMono) minMono = d;
  }
  return { wallDist, minBrazier, minBasin, minMono };
}

function buildScarletReliquaryMonoliths(dmap) {
  const out = [];
  if (!dmap || !isScarletChasmActive()) return out;
  const cs = dmap.cellSize || 40;
  const relq = isSunkenReliquary();
  const isGlOrCon = isGlacialCloisterDungeon() || isConservatoryDungeon();
  const spineCx = isGlOrCon ? 50 * cs : carpetSpineCenterX();
  const braziers = (state && Array.isArray(state.landmarks) ? state.landmarks : []).filter((l) => l.kind === "brazier");
  const basins = isScarletStageOnly()
    ? l3FloorArch().basins
    : (Array.isArray(smartTileBasins) && smartTileBasins.length
        ? smartTileBasins.map((b) => [b.gx0, b.gy0, b.w, b.h])
        : []);
  const meds = Array.isArray(scarletAbyssState.floorMedallions) ? scarletAbyssState.floorMedallions : [];
  const centerMed = meds.length ? meds.reduce((best, m) => (Math.abs(m.y - 1600) < Math.abs(best.y - 1600) ? m : best), meds[0]) : { x: spineCx, y: 1620 };
  const medY = isGlOrCon ? 40 * cs : (centerMed.y || 1620);

  const targets = isGlOrCon
    ? [
        { id: "mono_nw", x: 17 * cs, y: 38 * cs },
        { id: "mono_ne", x: 83 * cs, y: 38 * cs },
        { id: "mono_sw", x: 50 * cs - 260, y: 65.5 * cs - 170 },
        { id: "mono_se", x: 50 * cs + 260, y: 65.5 * cs - 170 },
      ]
    : (relq
        ? [
            { id: "mono_nw", x: spineCx - 240, y: medY - 220 },
            { id: "mono_ne", x: spineCx + 240, y: medY - 220 },
            { id: "mono_sw", x: spineCx - 240, y: medY + 220 },
            { id: "mono_se", x: spineCx + 240, y: medY + 220 },
          ]
        : [
            { id: "mono_nw", x: spineCx - 240, y: medY - 240 },
            { id: "mono_ne", x: spineCx + 240, y: medY - 240 },
            { id: "mono_sw", x: spineCx - 240, y: medY + 240 },
            { id: "mono_se", x: spineCx + 240, y: medY + 240 },
          ]);

  const minWallReq = RELIQUARY_MONOLITH_CLEARANCE + 4;
  const minBrazierReq = RELIQUARY_MONOLITH_CLEARANCE + 4;
  const minBasinReq = RELIQUARY_MONOLITH_CLEARANCE + 4;
  const minMonoReq = 180;

  for (const tgt of targets) {
    let chosen = null;
    for (let rad = 0; rad <= 640 && !chosen; rad += 20) {
      const steps = rad === 0 ? 1 : Math.max(12, Math.round((2 * Math.PI * rad) / 24));
      for (let s = 0; s < steps; s++) {
        const ang = (s / steps) * Math.PI * 2;
        const cx = Math.round(tgt.x + Math.cos(ang) * rad);
        const cy = Math.round(tgt.y + Math.sin(ang) * rad);
        if (cx < 200 || cx > dmap.width - 200 || cy < 200 || cy > dmap.height - 200) continue;
        if (typeof dmap.isWalkable === "function" && !dmap.isWalkable(cx, cy, RELIQUARY_MONOLITH_R)) continue;
        if (dmap.start && Math.hypot(cx - dmap.start.x, cy - dmap.start.y) < 140) continue;
        const cl = monolithClearancesAt(cx, cy, dmap, braziers, basins, out);
        if (cl.wallDist >= minWallReq && cl.minBrazier >= minBrazierReq && cl.minBasin >= minBasinReq && cl.minMono >= minMonoReq) {
          chosen = { x: cx, y: cy, ...cl };
          break;
        }
      }
    }
    if (chosen) {
      out.push({
        id: tgt.id,
        x: chosen.x,
        y: chosen.y,
        r: RELIQUARY_MONOLITH_R,
        hp: 100,
        maxHp: 100,
        state: "intact",
        colliderActive: true,
        recoilT: 0,
        recoilDir: 1,
        shatterT: 0,
        trashHitsIgnored: 0,
        lightAllocated: false,
        wallClearance: +chosen.wallDist.toFixed(1),
        brazierClearance: +chosen.minBrazier.toFixed(1),
        basinClearance: +chosen.minBasin.toFixed(1),
      });
    }
  }
  return out;
}

function resolveReliquaryMonolithCollision(x, y, rad, actorKind) {
  if (!state || !Array.isArray(state.reliquaryMonoliths)) return { x, y, hit: null };
  let nx = x, ny = y, hit = null;
  for (const m of state.reliquaryMonoliths) {
    if (!m.colliderActive) continue;
    const minD = m.r + rad;
    const dx = nx - m.x, dy = ny - m.y;
    const d = Math.hypot(dx, dy);
    if (d < minD) {
      const ux = d > 0.001 ? dx / d : 1;
      const uy = d > 0.001 ? dy / d : 0;
      nx = m.x + ux * minD;
      ny = m.y + uy * minD;
      hit = m;
      if (actorKind === "trash") {
        damageReliquaryMonolith(m, 8, "trash", x, y);
      }
    }
  }
  return { x: nx, y: ny, hit };
}

function damageReliquaryMonolith(m, dmg, source, hitX, hitY) {
  if (!m || m.state === "shattered" || !isScarletChasmActive()) return false;
  if (source !== "player" && source !== "boss") {
    m.trashHitsIgnored = (m.trashHitsIgnored || 0) + 1;
    return false;
  }
  const prevState = m.state;
  m.hp = Math.max(0, m.hp - Math.max(1, dmg));
  m.recoilT = 0.28;
  m.recoilDir = (hitX != null && hitX < m.x) ? 1 : -1;
  const hx = hitX != null ? hitX : m.x;
  const hy = hitY != null ? hitY : m.y - 36;
  const glacMono = isGlacialCloisterDungeon();
  fx.burst("slashspark", hx, hy, { count: 8, colorOverLife: glacMono ? ["#ffffff", "#8fe6ff", "#1d5f9a"] : ["#ffd8e2", "#e02454", "#4a0818"], blend: "lighter" });
  fx.shake(0.10, 0.07);

  if (m.hp > 0 && m.hp <= m.maxHp * 0.6 && m.state === "intact") {
    m.state = "cracked";
    m.lightAllocated = true;
    fx.burst("spark", m.x, m.y - 44, { count: 10, alpha: 0.42, colorOverLife: glacMono ? ["#ffffff", "#9fe8ff", "#2a7fc4"] : ["#ffffff", "#ff3b6b", "#7a0c28"], blend: "lighter" });
    state.popups.push({ x: m.x, y: m.y - 64, text: glacMono ? "FROST RELIQUARY CRACKED!" : "RELIQUARY CRACKED!", t: 0, color: glacMono ? "#9fe8ff" : "#ff6b8b" });
  } else if (m.hp <= 0) {
    m.state = "shattered";
    m.colliderActive = false;
    m.lightAllocated = false;
    m.recoilT = 0;
    m.shatterT = state.t || 0;
    layer4LightFade.delete("m_" + m.id);

    addScarletTransientLight(m.x, m.y - 16, { radius: 165, intensity: 2.8, color: glacMono ? [0.45, 0.88, 1.0] : [1.0, 0.20, 0.40], life: 0.22, kind: "monolithShatter" });
    markPermanentScarletFracture(m.x, m.y, 128);
    stampScarletWearKind(m.x, m.y, glacMono ? "frostShatter" : "monolithShatter");
    scarletShockPools(m.x, m.y, 190);

    fx.shockwave(m.x, m.y, { startRadius: 14, endRadius: 230, lifeSec: 0.42, lineWidth: 6.5, colorOverLife: glacMono ? ["#ffffff", "#8fe6ff", "#1f5f9e"] : ["#ffffff", "#ff3864", "#6e0820"], blend: "lighter" });
    fx.shockwave(m.x, m.y, { startRadius: 8, endRadius: 155, lifeSec: 0.30, lineWidth: 4.0, colorOverLife: glacMono ? ["#e8fbff", "#6fd8ff", "#174a80"] : ["#ffe6b3", "#ff5a7a", "#4a0818"], blend: "lighter" });
    fx.burst("spark", m.x, m.y - 24, { count: 12, alpha: 0.45, colorOverLife: glacMono ? ["#ffffff", "#9fe8ff", "#1d5f9a"] : ["#ffffff", "#ff3b6b", "#5c0a1e"], blend: "lighter" });
    fx.burst("slashspark", m.x, m.y - 18, { count: 12, alpha: 0.42, colorOverLife: glacMono ? ["#ffffff", "#7fdcff", "#123a66"] : ["#ffd8a8", "#c81e3a", "#2c0610"], blend: "lighter" });
    fx.shake(0.42, 0.28);
    spawnMonolithShatterPhysics(m, glacMono);
    triggerCameraMicroPunch((m.x - state.hero.x), (m.y - state.hero.y), 6.5);
    if (E && E.hitstop) {
      E.hitstop.remaining = Math.max(E.hitstop.remaining || 0, 0.045);
      E.hitstop.total = Math.max(E.hitstop.total || 0, 0.045);
      pass4Feel.hitStopsTriggered++;
      if (45 > pass4Feel.maxHitStopMs) pass4Feel.maxHitStopMs = 45;
    }

    let waveHits = 0;
    if (Array.isArray(state.enemies)) {
      for (const e of state.enemies) {
        if (e.dead) continue;
        const d = Math.hypot(e.x - m.x, e.y - m.y);
        if (d <= 230) {
          waveHits++;
          const ux = d > 0.001 ? (e.x - m.x) / d : 1;
          const uy = d > 0.001 ? (e.y - m.y) / d : 0;
          hitJuice(E, { target: e, dirX: ux, dirY: uy, knockback: 420, flashSec: 0.14, freezeSec: 0.02, shakeAmp: 0.18, shakeSec: 0.12 });
          damageEnemy(e, 48, m.x, m.y, { knock: 420, sound: "sigil", particles: "spark" });
        }
      }
    }
    m.bloodWaveHits = waveHits;
    state.monolithsShattered = (state.monolithsShattered || 0) + 1;
    state.popups.push({ x: m.x, y: m.y - 48, text: glacMono ? "FROST-WAVE SHATTER!" : "BLOOD-WAVE SHATTER!", t: 0, color: glacMono ? "#9fe8ff" : "#ff5a7a" });
    toasts.push("RELIQUARY SHATTERED · KITING LANE OPENED!");
  }
  return prevState !== m.state || true;
}

function drawReliquaryMonolithRubbleDecals(targetCtx, visX, visY, visW, visH) {
  if (!isScarletChasmActive() || !Array.isArray(state.reliquaryMonoliths)) return;
  const img = IMG.reliquaryMonolithRubble;
  if (!img) return;
  const glac = isGlacialCloisterDungeon();
  for (const m of state.reliquaryMonoliths) {
    if (m.state !== "shattered") continue;
    if (m.x + 120 < visX || m.x - 120 > visX + visW || m.y + 120 < visY || m.y - 120 > visY + visH) continue;
    const settleP = m.shatterT ? clamp(((state.t || 0) - m.shatterT) / 0.22, 0.18, 1) : 1;
    const rw = Math.round(108 * (0.86 + 0.14 * settleP));
    if (glac) drawSprite(targetCtx, lagFiltered(img, GLACIAL_FROST_CRYSTAL_FILTER), Math.round(m.x), Math.round(m.y), { w: rw, h: rw, alpha: 0.96 * settleP });
    else drawSprite(targetCtx, img, Math.round(m.x), Math.round(m.y), { w: rw, h: rw, alpha: 0.96 * settleP });
  }
}

function drawReliquaryMonolith(targetCtx, m, visX, visY, visW, visH) {
  if (!m || m.state === "shattered") return;
  const img = m.state === "cracked" ? IMG.reliquaryMonolithCracked : IMG.reliquaryMonolithIntact;
  if (!img) return;
  const glac = isGlacialCloisterDungeon();
  drawDecal(targetCtx, IMG.shadow, m.x + 5, m.y - 1, 78, 24, 0.72);
  drawDecal(targetCtx, IMG.shadow, m.x + 1, m.y - 2, 54, 16, 0.62);
  const mw = 90, mh = 120;
  if (m.recoilT > 0) {
    if (inDeformerViewport(m.x, m.y, visX, visY, visW, visH)) {
      resetMesh(MONOLITH_DEFORM_MESH);
      applyHitRecoil(MONOLITH_DEFORM_MESH, { progress: 1 - clamp(m.recoilT / 0.28, 0, 1), dirX: m.recoilDir || 1, dirY: -0.25, strength: 0.14 });
      guardAndRecordMesh(MONOLITH_DEFORM_MESH);
      drawDeformedSprite(targetCtx, img, MONOLITH_DEFORM_MESH, { x: m.x - mw * 0.5, y: m.y - mh, w: mw, h: mh }, glac
        ? { uvInsetPx: 0.5, clampUV: true, footPlant: true, preventFoldOver: true, tint: "#7fdcff", tintAlpha: 0.42 }
        : { uvInsetPx: 0.5, clampUV: true, footPlant: true, preventFoldOver: true });
      meshDeformerStats.monolithMeshDraws++;
      meshDeformerStats.propDraws++;
    } else {
      meshDeformerStats.viewportCulled++;
    }
  } else {
    if (glac) drawSprite(targetCtx, lagFiltered(img, GLACIAL_FROST_CRYSTAL_FILTER), m.x, m.y, { w: mw, h: mh, anchorY: 1 });
    else drawSprite(targetCtx, img, m.x, m.y, { w: mw, h: mh, anchorY: 1 });
    meshDeformerStats.idleMonolithPlainDraws++;
  }
}

// Base/foot Y-sorting across Crimson, braziers, Reliquary Monoliths and destructible props.
function drawScarletLayer4SortedProps(targetCtx) {
  const solids = [];
  const vx = viewX(), vy = viewY();
  for (const l of state.landmarks) if (l.kind === "brazier") solids.push({ kind: "brazier", l, y: l.y });
  if (Array.isArray(state.reliquaryMonoliths)) {
    for (const m of state.reliquaryMonoliths) if (m.state !== "shattered") solids.push({ kind: "monolith", m, y: m.y });
  }
  for (const p of scarletLayer4Destructibles()) solids.push({ kind: "dest", p, y: p.y1 });
  solids.push({ kind: "hero", y: state.hero.y });
  for (const s of sortByY(solids, (q) => q.y)) {
    if (s.kind === "hero") drawHero();
    else if (s.kind === "brazier") drawScarletLayer4Brazier(targetCtx, s.l);
    else if (s.kind === "monolith") drawReliquaryMonolith(targetCtx, s.m, vx, vy, VIEW_W, VIEW_H);
    else drawScarletLayer4Destructible(targetCtx, s.p);
  }
}

// ---- Split-budget lighting: slots 0-9 persistent room lights (Crimson aura + nearest 9 braziers / sconces / basin glints) ----
const L4_FADE_SEC = 0.25;           // smooth entry/exit fade when a room light enters / leaves the nearest-9 set
const L4_LIGHT_RADIUS = { aura: 80, brazier: 82, sconce: 72, basin: 76, monolithRuby: 80 };
const L4_LIGHT_ALPHA = { aura: 0.55, brazier: 0.82, sconce: 0.68, basin: 0.018, monolithRuby: 0.76 };
const L4_FLOOR_CEILING_L = 31.6;    // clamp combined overlapping light so lit floor stays <= L* 32
const layer4LightFade = new Map();  // id -> { v: 0..1, t: last update time }
let layer4LightStats = { persistent: 0, combat: 0, fading: 0, overlapClamped: 0, maxFloorL: 0, lights: [] };

function l4ToLin(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function l4FromLin(c) { return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; }
function l4YToL(Y) { return Y > 0.008856 ? 116 * Math.cbrt(Y) - 16 : 116 * (7.787 * Y + 16 / 116) - 16; }
function l4LToY(L) { if (L > 8) { const f = (L + 16) / 116; return f * f * f; } return L / 903.3; }
// floor colour under a light: carpet / basin colours from the Layer 3 architecture, otherwise Layer 1 slate
// Layer 3 floor-architecture layout (same definition the carpet runner / framed basins were painted from).
const L3_FLOOR_ARCH = {
  scarlet: { spine: [50, 5, 53, 74], basins: [[11, 32, 6, 4], [7, 50, 6, 4], [78, 22, 6, 4], [86, 40, 6, 4]] },
  reliquary: { spine: [48, 10, 51, 61], basins: [[14, 31, 6, 4], [14, 46, 6, 4], [80, 31, 6, 4], [80, 46, 6, 4]] },
};
function l3FloorArch() { return isSunkenReliquary() ? L3_FLOOR_ARCH.reliquary : L3_FLOOR_ARCH.scarlet; }
// N-S burgundy carpet runner centreline in world px, derived from the spine column span.
function carpetSpineCenterX() {
  const dm = state.dungeonMap;
  const cs = (dm && dm.cellSize) || 40;
  const [sx0, , sx1] = l3FloorArch().spine;
  return (sx0 + sx1 + 1) * 0.5 * cs;
}
function l4FloorUnder(x, y) {
  const dm = state.dungeonMap;
  const relq = isSunkenReliquary();
  const gx = Math.floor(x / 40), gy = Math.floor(y / 40);
  const basins = l3FloorArch().basins;
  for (const [bx, by, bw, bh] of basins) if (gx >= bx && gx < bx + bw && gy >= by && gy < by + bh) return [17, 75, 115];
  const sx0 = l3FloorArch().spine[0], sx1 = l3FloorArch().spine[2], sy0 = relq ? 10 : 5, sy1 = relq ? 61 : 74;
  const dx0 = relq ? 45 : 47, dx1 = relq ? 54 : 56, dy0 = relq ? 10 : 9, dy1 = relq ? 19 : 16;
  if ((gx >= sx0 && gx <= sx1 && gy >= sy0 && gy <= sy1) || (gx >= dx0 && gx <= dx1 && gy >= dy0 && gy <= dy1)) return [92, 38, 36];
  return [66, 71, 77];
}

function collectLayer4RoomLights() {
  const t = state.t;
  const hx = state.hero.x, hy = state.hero.y;
  const pulse = (ph, amp) => 1 + amp * Math.sin(2 * Math.PI * 1.3 * t + ph); // calm 6-8% candlelight pulse @ 1.3 Hz
  const all = [];
  let i = 0;
  const waveInt = getWaveChoreographyIntensity();
  for (const l of state.landmarks) {
    if (l.kind !== "brazier") continue;
    const ph = l.light && Number.isFinite(l.light.phase) ? l.light.phase : i * 1.7;
    all.push({ id: "b" + i, kind: "brazier", waveTint: waveInt, x: l.x, y: l.y - 6, r: L4_LIGHT_RADIUS.brazier, a: L4_LIGHT_ALPHA.brazier * pulse(ph, 0.07), d: Math.hypot(l.x - hx, l.y - hy) });
    i++;
  }
  if (Array.isArray(state.reliquaryMonoliths)) {
    for (const m of state.reliquaryMonoliths) {
      if (m.state !== "cracked") continue;
      all.push({ id: "m_" + m.id, kind: "monolithRuby", x: m.x, y: m.y - 8, r: L4_LIGHT_RADIUS.monolithRuby, a: L4_LIGHT_ALPHA.monolithRuby * pulse(m.x * 0.017, 0.07), d: Math.hypot(m.x - hx, m.y - hy) });
    }
  }
  if (Array.isArray(state.dungeonSconces)) {
    state.dungeonSconces.forEach((sc, k) => {
      all.push({ id: "s" + k, kind: "sconce", x: sc.x, y: sc.y + 4, r: L4_LIGHT_RADIUS.sconce, a: L4_LIGHT_ALPHA.sconce * pulse(sc.phase || k * 1.37, 0.065), d: Math.hypot(sc.x - hx, sc.y - hy) });
    });
  }
  const relq = isSunkenReliquary();
  const basins = relq ? [[14, 31, 6, 4], [14, 46, 6, 4], [80, 31, 6, 4], [80, 46, 6, 4]] : [[11, 32, 6, 4], [7, 50, 6, 4], [78, 22, 6, 4], [86, 40, 6, 4]];
  basins.forEach(([bx, by, bw, bh], k) => {
    const cx = (bx + bw * 0.5) * 40, cy = (by + bh * 0.5) * 40;
    all.push({ id: "w" + k, kind: "basin", x: cx, y: cy, r: L4_LIGHT_RADIUS.basin, a: L4_LIGHT_ALPHA.basin * pulse(k * 1.9, 0.06), d: Math.hypot(cx - hx, cy - hy) });
  });
  all.sort((a, b) => a.d - b.d);
  const keep = new Set(all.slice(0, SMART_TILE_PERSISTENT_LIGHT_SLOTS - 1).map((l) => l.id));
  // temporal entry/exit fade (~0.25 s) toward membership in the nearest-9 set
  const step = 1 / 60;
  const out = [];
  let fading = 0;
  for (const l of all) {
    let f = layer4LightFade.get(l.id);
    if (!f) { f = { v: keep.has(l.id) ? 1 : 0, t }; layer4LightFade.set(l.id, f); }
    const dt = clamp(t - f.t, 0, 0.1);
    f.t = t;
    const target = keep.has(l.id) ? 1 : 0;
    if (f.v < target) f.v = Math.min(target, f.v + dt / L4_FADE_SEC);
    else if (f.v > target) f.v = Math.max(target, f.v - dt / L4_FADE_SEC);
    if (f.v > 0.001 && f.v < 0.999) fading++;
    if (f.v > 0.001) out.push({ ...l, fade: f.v, a: l.a * stSmooth(0, 1, f.v) });
  }
  const breathe = 0.97 + 0.03 * Math.sin(t * 2.4);
  out.unshift({ id: "aura", kind: "aura", x: hx, y: hy - 10, r: L4_LIGHT_RADIUS.aura, a: L4_LIGHT_ALPHA.aura * breathe, fade: 1 });
  // overlap clamp: at each light centre and at midpoints between close lights, combined lift must keep floor <= L* 32
  const falloff = (L, px, py) => {
    const d = Math.hypot(px - L.x, py - L.y) / L.r;
    if (d >= 1) return 0;
    return Math.pow(1 - d * d, 1.6);
  };
  // overlap clamp: sample a grid around every active light; base = bright flagstone highlight (L* ~29) or basin water (L* ~31),
  // so combined overlapping light can never push walkable floor above L* 32 (checked at the candlelight pulse peak).
  const samples = [];
  for (const L of out) {
    for (let oy = -L.r; oy <= L.r; oy += 10) for (let ox = -L.r; ox <= L.r; ox += 10) {
      if (ox * ox + oy * oy <= L.r * L.r) samples.push({ x: L.x + ox, y: L.y + oy });
    }
  }
  const peakOf = (L) => L.kind === "aura" ? L.a : L.a * (1.08 / 0.92);
  let clamped = 0, maxL = 0;
  const evalAt = (sp, usePeak) => {
    const base = l4FloorUnder(sp.x, sp.y);
    const res = base.slice();
    for (const L of out) {
      const w = Math.min(1, (usePeak ? peakOf(L) : L.a) * falloff(L, sp.x, sp.y));
      if (w <= 0) continue;
      const wt = L.waveTint || 0;
      const c = L.kind === "basin" ? [164, 239, 251] : (L.kind === "monolithRuby" ? [112, 34, 62] : [88 + 24 * wt, 72 - 38 * wt, 42 + 20 * wt]);
      for (let k = 0; k < 3; k++) res[k] = res[k] + w * (c[k] - res[k]);
    }
    return { base, res, Lv: l4YToL(0.2126 * l4ToLin(res[0]) + 0.7152 * l4ToLin(res[1]) + 0.0722 * l4ToLin(res[2])) };
  };
  for (let iter = 0; iter < 6; iter++) {
    let changed = false;
    for (const sp of samples) {
      const e = evalAt(sp, true);
      if (e.Lv > L4_FLOOR_CEILING_L) {
        const Yc = l4LToY(L4_FLOOR_CEILING_L);
        const Yb = 0.2126 * l4ToLin(e.base[0]) + 0.7152 * l4ToLin(e.base[1]) + 0.0722 * l4ToLin(e.base[2]);
        const Yr = l4LToY(Math.min(99, e.Lv));
        const scale = Yr > Yb + 1e-6 ? clamp((Yc - Yb) / (Yr - Yb), 0, 1) : 1;
        for (const L of out) if (L.kind !== "aura" && falloff(L, sp.x, sp.y) > 0) L.a *= Math.min(scale, 0.97);
        clamped++; changed = true;
      }
    }
    if (!changed) break;
  }
  for (const sp of samples) maxL = Math.max(maxL, evalAt(sp, true).Lv);
  layer4LightStats = {
    persistent: out.length,
    combat: 0, // slots 10-15 reserved for heavy combat flashes; none on the Layer 4 architectural inspection
    fading,
    overlapClamped: clamped,
    maxFloorL: +maxL.toFixed(2),
    lights: out.map((L) => ({ id: L.id, kind: L.kind, r: L.r, alpha: +L.a.toFixed(3), fade: +L.fade.toFixed(3) })),
  };
  if (typeof window !== "undefined") window.__layer4Lights = layer4LightStats;
  return out;
}

function drawScarletLayer4Lighting(targetCtx) {
  const lights = collectLayer4RoomLights();
  const glacL4 = isGlacialCloisterDungeon();
  for (const L of lights) {
    if (L.a <= 0.002) continue;
    if (glacL4 && L.kind !== "basin" && IMG.layer4LightPoolCyan) {
      // Visual Polish Pass 2: Glacial Cloister cyan ice lanterns / sconces / frost-crystal reliquaries cast cool cyan
      // ice-light [0.42, 0.85, 1.0] pools, never Scarlet warm firelight or ruby glow.
      drawSprite(targetCtx, IMG.layer4LightPoolCyan, L.x, L.y, { w: L.r * 2, h: L.r * 2, alpha: clamp(L.a, 0, 1) });
    } else if (L.kind === "monolithRuby") {
      const rImg = IMG.layer4LightPoolRuby || IMG.layer4LightPoolWarm;
      if (rImg) drawSprite(targetCtx, rImg, L.x, L.y, { w: L.r * 2, h: L.r * 2, alpha: clamp(L.a, 0, 1) });
    } else if (L.kind === "brazier" && (L.waveTint || 0) > 0.05 && IMG.layer4LightPoolRuby && IMG.layer4LightPoolWarm) {
      const wt = clamp(L.waveTint, 0, 1);
      drawSprite(targetCtx, IMG.layer4LightPoolWarm, L.x, L.y, { w: L.r * 2, h: L.r * 2, alpha: clamp(L.a * (1 - wt * 0.72), 0, 1) });
      drawSprite(targetCtx, IMG.layer4LightPoolRuby, L.x, L.y, { w: L.r * 2, h: L.r * 2, alpha: clamp(L.a * wt * 0.92, 0, 1) });
    } else {
      const img = L.kind === "basin" ? IMG.layer4LightPoolCyan : IMG.layer4LightPoolWarm;
      if (img) drawSprite(targetCtx, img, L.x, L.y, { w: L.r * 2, h: L.r * 2, alpha: clamp(L.a, 0, 1) });
    }
  }
}

function drawScarletDropOffSkirt(targetCtx, visX, visY, visW, visH) {
  const skirtImg = IMG.wallSkirtAbyss || IMG.dropOffSkirtScarlet;
  if (!skirtImg) return;
  const pad = 120;
  const tileW = 160;
  // 1. 48px vertical masonry drop-off skirt along outer chasm drop-offs + subtle L* 18 top rim lip (#2c3342)
  for (const run of scarletAbyssState.southRuns) {
    if (run.x + run.w < visX - pad || run.x > visX + visW + pad || run.y + run.h < visY - pad || run.y > visY + visH + pad) continue;
    let x = run.x;
    const endX = run.x + run.w;
    while (x < endX) {
      const segW = Math.min(tileW, endX - x);
      drawSprite(targetCtx, skirtImg, Math.round(x + segW * 0.5), Math.round(run.y + run.h * 0.5), {
        w: segW + 2,
        h: run.h,
        alpha: 0.99,
      });
      x += segW;
    }
    // Crisp 2px L* 36-42 top-lip bevel separating playable stone from the chasm below
    drawRect(targetCtx, run.x, run.y, run.w, 2, wallTopLipColor(), 0.96);
  }
  for (const nr of scarletAbyssState.northRims) {
    if (nr.x + nr.w < visX - pad || nr.x > visX + visW + pad || nr.y + nr.h < visY - pad || nr.y > visY + visH + pad) continue;
    drawRect(targetCtx, nr.x, nr.y, nr.w, 2, wallTopLipColor(), 0.94);
  }

  // 2. Thick 64px carved stone wall caps + 12px E/W beveled inner trim + 22px cast floor AO
  const wPal = pass3BiomeStonePalette();
  for (const wc of scarletAbyssState.westWallCaps) {
    if (wc.x + wc.w + 36 < visX - pad || wc.x > visX + visW + pad || wc.y + wc.h < visY - pad || wc.y > visY + visH + pad) continue;
    // 12px beveled east-facing inner trim + 22px cast floor AO
    drawSoftAOShadow(targetCtx, wc.x + wc.w + 12, wc.y, wc.h, 22, 0.70, "east");
    drawRect(targetCtx, wc.x + wc.w, wc.y, 4, wc.h, wPal.top, 0.96);
    drawRect(targetCtx, wc.x + wc.w + 4, wc.y, 5, wc.h, wPal.riserWest, 0.96);
    drawRect(targetCtx, wc.x + wc.w + 9, wc.y, 3, wc.h, wPal.groove, 0.90);
    drawTiledObsidianCap(targetCtx, wc.x, wc.y, wc.w, wc.h);
    drawScarletInnerStoneRim(targetCtx, wc.x + wc.w - 2, wc.y, 2, wc.h);
    pass3GroundingStats.wallTrims++;
  }
  for (const ec of scarletAbyssState.eastWallCaps) {
    if (ec.x + ec.w < visX - pad || ec.x - 36 > visX + visW + pad || ec.y + ec.h < visY - pad || ec.y > visY + visH + pad) continue;
    // 12px beveled west-facing inner trim + 22px cast floor AO
    drawSoftAOShadow(targetCtx, ec.x - 12, ec.y, ec.h, 22, 0.70, "west");
    drawRect(targetCtx, ec.x - 4, ec.y, 4, ec.h, wPal.riserFront, 0.96);
    drawRect(targetCtx, ec.x - 9, ec.y, 5, ec.h, wPal.riserEast, 0.96);
    drawRect(targetCtx, ec.x - 12, ec.y, 3, ec.h, wPal.groove, 0.90);
    drawTiledObsidianCap(targetCtx, ec.x, ec.y, ec.w, ec.h);
    drawScarletInnerStoneRim(targetCtx, ec.x, ec.y, 2, ec.h);
    pass3GroundingStats.wallTrims++;
  }

  // 3. Thick 64px carved stone wall caps on BOTTOM (north-facing) walls + 10px beveled north inner trim + 22px cast AO
  for (const nc of scarletAbyssState.northWallCaps) {
    if (nc.x + nc.w < visX - pad || nc.x > visX + visW + pad || nc.y + nc.h < visY - pad || nc.y - 34 > visY + visH + pad) continue;
    drawSoftAOShadow(targetCtx, nc.x, nc.y - 10, nc.w, 22, 0.68, "north");
    drawRect(targetCtx, nc.x, nc.y - 4, nc.w, 4, wPal.top, 0.96);
    drawRect(targetCtx, nc.x, nc.y - 8, nc.w, 4, wPal.riserFront, 0.94);
    drawRect(targetCtx, nc.x, nc.y - 10, nc.w, 2, wPal.groove, 0.88);
    drawTiledObsidianCap(targetCtx, nc.x, nc.y, nc.w, nc.h);
    drawScarletInnerStoneRim(targetCtx, nc.x, nc.y, nc.w, 2);
    pass3GroundingStats.wallTrims++;
  }

  // 4. Thick 64px top cap + continuous 64px south-facing gothic wall facade + 32px recessed north inner drop-wall dado + 24px cast AO
  const southImg = IMG.gothicWallSouth || IMG.wallFacadeGothic;
  if (southImg) {
    for (const sr of scarletAbyssState.southWallRuns) {
      if (sr.x + sr.w < visX - pad || sr.x > visX + visW + pad || sr.y + sr.h + 56 < visY - pad || sr.y - sr.capThick > visY + visH + pad) continue;
      drawTiledObsidianCap(targetCtx, sr.x, sr.y - sr.capThick, sr.w, sr.capThick);
      // 32px recessed north inner drop-wall dado below facade + 24px downward-cast floor AO
      const dadoY = sr.y + sr.h - 2;
      const dadoH = 32;
      drawSoftAOShadow(targetCtx, sr.x, dadoY + dadoH - 2, sr.w, 24, 0.72, "south");
      drawRect(targetCtx, sr.x, dadoY, sr.w, 5, "#06040a", 0.76);
      drawRect(targetCtx, sr.x, dadoY + 5, sr.w, 12, wPal.dropFaceA, 0.96);
      drawRect(targetCtx, sr.x, dadoY + 17, sr.w, 12, wPal.dropFaceB, 0.96);
      drawRect(targetCtx, sr.x, dadoY + 17, sr.w, 2, wPal.mortar, 0.82);
      for (let mx = sr.x + 28; mx < sr.x + sr.w - 16; mx += 40) {
        drawRect(targetCtx, mx, dadoY + 5, 2, 12, wPal.mortar, 0.68);
        drawRect(targetCtx, mx - 18, dadoY + 18, 2, 11, wPal.mortar, 0.68);
      }
      drawRect(targetCtx, sr.x, dadoY + dadoH - 3, sr.w, 3, wPal.groove, 0.86);
      pass3GroundingStats.wallTrims++;
      const sw = southImg.naturalWidth || southImg.width || 320;
      const sh = southImg.naturalHeight || southImg.height || 128;
      const archCols = 5;
      const archSrcW = sw / archCols;
      const archWorldW = 64;
      let x = sr.x;
      const endX = sr.x + sr.w;
      let archIdx = 0;
      while (x < endX) {
        const segW = Math.min(archWorldW, endX - x);
        drawSpriteFrame(targetCtx, lagFiltered(southImg, isGlacialCloisterDungeon() ? "sepia(0.55) hue-rotate(162deg) saturate(1.25) brightness(0.84)" : "brightness(0.66) saturate(0.55)"), archIdx % archCols, archSrcW, sh, Math.round(x + segW * 0.5), Math.round(sr.y + sr.h * 0.5), {
          w: segW + 1,
          h: sr.h,
          alpha: 1.0,
        });
        x += segW;
        archIdx++;
      }
      drawScarletInnerStoneRim(targetCtx, sr.x, sr.y, sr.w, 2);
    }
  }

  // 5. Layer 2 v2: orthogonal 64x64 top-down square corner/jamb caps flush with the 64px wall caps
  const capImg = IMG.gothicCornerCapSquare || null;
  if (capImg) {
    for (const p of scarletAbyssState.gothicButtressPiers) {
      if (p.x + p.w < visX - pad || p.x > visX + visW + pad || p.y + p.h < visY - pad || p.y > visY + visH + pad) continue;
      drawSprite(targetCtx, lagFiltered(capImg, isGlacialCloisterDungeon() ? GLACIAL_FROST_STONE_FILTER : "brightness(0.65) saturate(0.55)"), Math.round(p.x + p.w * 0.5), Math.round(p.y + p.h * 0.5), {
        w: p.w,
        h: p.h,
        alpha: 1.0,
      });
    }
  }
}

function drawScarletFloorInlaysAndShafts(targetCtx, visX, visY, visW, visH) {
  if (!isScarletChasmActive()) return;
  const pad = 260;
  // Painted Gothic Floor Inlay Medallions (L* 18-26 calibrated so walkable floor stays inside L* 18-32)
  if (IMG.gothicFloorMedallion2x) {
    for (const m of scarletAbyssState.floorMedallions) {
      if (m.x + m.size < visX - pad || m.x - m.size > visX + visW + pad || m.y + m.size < visY - pad || m.y - m.size > visY + visH + pad) continue;
      // Grounded recessed stone rim shadow so the medallion sits inlaid into the painted cathedral plate
      if (IMG.shadow) drawDecal(targetCtx, IMG.shadow, Math.round(m.x) + 3, Math.round(m.y) + 5, m.size * 1.04, m.size * 0.96, 0.42);
      drawSprite(targetCtx, IMG.gothicFloorMedallion2x, Math.round(m.x), Math.round(m.y), {
        w: m.size,
        h: m.size,
        alpha: 0.78,
      });
    }
  }
  // Crisp low-opacity (10-14%) angled amethyst-violet & sapphire-blue stained-glass light shafts
  if (IMG.gothicStainedShaft2x) {
    for (const sh of scarletAbyssState.stainedShafts) {
      if (sh.x + sh.w < visX - pad || sh.x - sh.w > visX + visW + pad || sh.y + sh.h < visY - pad || sh.y - sh.h > visY + visH + pad) continue;
      const shimmer = sh.alpha * (0.94 + 0.06 * Math.sin(state.t * 0.9 + sh.phase));
      drawSprite(targetCtx, IMG.gothicStainedShaft2x, Math.round(sh.x), Math.round(sh.y), {
        w: sh.w,
        h: sh.h,
        alpha: shimmer,
      });
    }
  }
  if (typeof window !== "undefined") {
    const stStats = (scarletSmartTileBridge && typeof scarletSmartTileBridge.getStats === "function") ? scarletSmartTileBridge.getStats() : null;
    window.__scarletPainterly = {
      active: true,
      pierCount: scarletAbyssState.gothicButtressPiers.length,
      southFacadeRuns: scarletAbyssState.southWallRuns.length,
      westCapRuns: scarletAbyssState.westWallCaps.length,
      eastCapRuns: scarletAbyssState.eastWallCaps.length,
      northCapRuns: scarletAbyssState.northWallCaps.length,
      wallCapThickPx: 64,
      facadeHeightPx: 64,
      buttressPierSizePx: "64x96",
      brazierLightRadiusPx: 82,
      maxPointLightIntensity: 0.35,
      skirtDepthPx: DROP_OFF_SKIRT_DEPTH_PX,
      aoDepthPx: 20,
      aoAlpha: 0.65,
      thinVectorLinesRemoved: true,
      diagonalStickersRemoved: true,
      medallionCount: scarletAbyssState.floorMedallions.length,
      stainedShaftCount: scarletAbyssState.stainedShafts.length,
      shaftOpacity: 0.13,
      playerLightRadius: 78,
      paintedRoomPlates: true,
      plateResolution: "2048x1638",
      plateQuadrants: 4,
      plateBlendAlpha: 0.76,
      basinBlendAlpha: 0.22,
      hudStyle: "gothic-brass-v31",
      webgl2FallbackCount: stStats ? (stStats.fallbackCount || 0) : 0,
      webgl2Ready: !!(scarletSmartTileBridge && scarletSmartTileBridge.isReady && scarletSmartTileBridge.isReady()),
    };
    window.__scarletGothicWalls = window.__scarletPainterly;
  }
}

const ART = {
  floor: "./assets/floor-tile.png",
  wallScarlet: "./assets/wall-scarlet.png",
  wallFacadeScarlet: "./assets/wall-facade-scarlet.png",
  barricadeScarlet: "./assets/barricade-scarlet.png",
  poiReliquaryScarlet: "./assets/poi-reliquary-scarlet.png",
  poiSimpScarlet: "./assets/poi-simp-scarlet.png",
  decalMosaicScarlet: "./assets/decal-mosaic-scarlet.png",
  decalRubbleScarlet: "./assets/decal-rubble-scarlet.png",
  // Engine Front Door v1.11 / survivors-map-v1.3 pre-rendered 2.5D architecture (Sprite Maker v1.2, built-in image generator).
  abyssScarlet: "./assets/abyss-scarlet.png",
  // Sunken Blood-Reliquary Chasm: 4-layer parallax abyss + 2.5D vertical stone drop-off skirt (Grok Imagine + Sprite Maker v1.2)
  abyssChasmBase: "./assets/abyss-chasm-base.png",
  abyssCathedralSpires: "./assets/abyss-cathedral-spires.png",
  abyssAstrolabeRings: "./assets/abyss-astrolabe-rings.png",
  abyssChasmMist: "./assets/abyss-chasm-mist.png",
  abyssTwilightMist: "./assets/abyss-twilight-mist.png",
  dropOffSkirtScarlet: "./assets/drop-off-skirt-scarlet.png",
  wallCapObsidian: "./assets/wall-cap-obsidian.png",
  wallFacadeGothic: "./assets/wall-facade-gothic.png",
  wallPierGothic: "./assets/wall-pier-gothic.png",
  gothicWallCap: "./assets/gothic-wall-cap.png",
  gothicWallSouth: "./assets/gothic-wall-south.png",
  gothicButtressPier: "./assets/gothic-buttress-pier.png",
  gothicCornerCapSquare: "./assets/gothic-corner-cap-square.png",
  scarletPlateNW: "./assets/scarlet-plate-nw.png",
  scarletPlateNE: "./assets/scarlet-plate-ne.png",
  scarletPlateSW: "./assets/scarlet-plate-sw.png",
  scarletPlateSE: "./assets/scarlet-plate-se.png",
  floorStoneA: "./assets/floor-stone-a.png",
  // Layer 3 floor architecture (?layer=3 only): muted burgundy carpet runner + framed walkable ritual water basins
  layer3FloorArchScarlet: "./assets/layer3-floor-architecture-scarlet_nave.png",
  layer3FloorArchReliquary: "./assets/layer3-floor-architecture-reliquary.png",
  // Layer 4 (?layer=4): muted stone floor medallion + split-budget light pools
  layer4MedallionMutedStone: "./assets/gothic-floor-medallion-muted-stone.png",
  layer4LightPoolWarm: "./assets/light-pool-warm.png",
  layer4LightPoolCyan: "./assets/light-pool-cyan.png",
  floorStoneB: "./assets/floor-stone-b.png",
  wallSkirtAbyss: "./assets/wall-skirt-abyss.png",
  gothicCornerButtress2x: "./assets/gothic-corner-buttress-2x.png",
  gothicArchPortal2x: "./assets/gothic-arch-portal-2x.png",
  gothicFloorMedallion2x: "./assets/gothic-floor-medallion-2x.png",
  gothicStainedShaft2x: "./assets/gothic-stained-shaft-2x.png",
  iconCleave2x: "./assets/icon-cleave-2x.png",
  iconSigil2x: "./assets/icon-sigil-2x.png",
  // Twilight lifted-visibility plates (Grok Imagine + Sprite Maker v1.2)
  abyssSpiresPlate: "./assets/abyss-spires-plate.png",
  abyssAstrolabePlate: "./assets/abyss-astrolabe-plate.png",
  abyssAstrolabeInnerPlate: "./assets/abyss-astrolabe-inner-plate.png",
  abyssLanternSprite: "./assets/abyss-lantern-sprite.png",
  floorScarletV2: "./assets/floor-scarlet-v2.png",
  borderTrimScarlet: "./assets/border-trim-scarlet.png",
  carpetScarlet: "./assets/carpet-scarlet.png",
  daisScarlet: "./assets/dais-scarlet.png",
  wallNorthScarlet: "./assets/wall-north-scarlet.png",
  wallSideScarlet: "./assets/wall-side-scarlet.png",
  wallCornerScarlet: "./assets/wall-corner-scarlet.png",
  archLintelScarlet: "./assets/arch-lintel-scarlet.png",
  chandelierScarlet: "./assets/chandelier-scarlet.png",
  // Engine Front Door v1.14 / survivors-map-v1.4 visual overhaul (Sprite Maker v1.2, built-in image generator).
  sideJambScarlet: "./assets/side-jamb-scarlet.png",
  sideJambGlacial: "./assets/side-jamb-glacial.png",
  bannerGlacial: "./assets/banner-glacial.png",
  wallSconceScarlet: "./assets/wall-sconce-scarlet.png",
  hero: "./assets/hero.png",
  shadow: "./assets/shadow.png",
  brazier: "./assets/brazier.png",
  reliquaryMonolithIntact: "./assets/reliquary-monolith-intact.png",
  reliquaryMonolithCracked: "./assets/reliquary-monolith-cracked.png",
  reliquaryMonolithRubble: "./assets/reliquary-monolith-rubble.png",
  layer4LightPoolRuby: "./assets/light-pool-ruby.png",
  rune: "./assets/rune-circle.png",
  aura: "./assets/aura-ring.png",
  imp: "./assets/enemy-imp.png",
  shambler: "./assets/enemy-shambler.png",
  wisp: "./assets/enemy-wisp.png",
  crawler: "./assets/enemy-crawler.png",
  gourd: "./assets/enemy-gourd.png",
  thrall: "./assets/covenant-thrall.png",
  warden: "./assets/covenant-warden.png",
  hexer: "./assets/covenant-hexer.png",
  vowhunter: "./assets/covenant-vowhunter.png",
  matriarch: "./assets/boss-matriarch.png",
  overlord: "./assets/boss-overlord.png",
  slash: "./assets/slash-arc.png",
  sigil: "./assets/blood-sigil.png",
  bolt: "./assets/scarlet-bolt.png",
  gemGreen: "./assets/xp-gem-green.png",
  gemPurple: "./assets/xp-gem-purple.png",
  gemGold: "./assets/xp-gem-gold.png",
  heal: "./assets/heal-chalice.png",
  // Section 4 art pass: Grok Imagine Video animated card strips (12 unique 288x216 frames, ping-ponged), used only on the level-up cards
  cardCleave: "./assets/card-cleave-strip.png",
  cardSigil: "./assets/card-sigil-strip.png",
  cardBolt: "./assets/card-bolt-strip.png",
  cardHaste: "./assets/card-haste-strip.png",
  cardHeart: "./assets/card-heart-strip.png",
  cardMagnet: "./assets/card-magnet-strip.png",
  cardElixir: "./assets/card-elixir-strip.png",
  cardEvoNova: "./assets/card-evo-nova-strip.png",
  cardEvoHalo: "./assets/card-evo-halo-strip.png",
  cardEvoBarrage: "./assets/card-evo-barrage-strip.png",
  waifuCrimson: "./assets/waifu-crimson-select.png",
  // Chapter II Vespera art pack (adopted, provenance-listed)
  heroVespera: "./assets/hero-vespera.png",
  waifuVespera: "./assets/waifu-vespera-select.png",
  cardIceLance: "./assets/card-ice-lance-strip.png",
  cardIceRing: "./assets/card-ice-ring-strip.png",
  cardIceNova: "./assets/card-ice-nova-strip.png",
  cardEvoCataclysm: "./assets/card-evo-cataclysm-strip.png",
  cardEvoCrown: "./assets/card-evo-crown-strip.png",
  cardEvoWinter: "./assets/card-evo-winter-strip.png",
  // Stage 2: The Glacial Cloister environment + Vespera's ice passive cards (adopted, provenance-listed)
  floorCloister: "./assets/floor-cloister.png",
  lantern: "./assets/prop-lantern.png",
  frostSeal: "./assets/decal-frost-seal.png",
  // Stage 3: The Overgrown Conservatory environment for Drya (adopted, provenance-listed)
  floorConservatory: "./assets/floor-conservatory.png",
  sporeLantern: "./assets/prop-spore-lantern.png",
  rootSeal: "./assets/decal-root-seal.png",
  cardIceHeart: "./assets/card-ice-heart-strip.png",
  cardIceHaste: "./assets/card-ice-haste-strip.png",
  cardIceMagnet: "./assets/card-ice-magnet-strip.png",
  heroDrya: "./assets/hero-drya.png",
  waifuDrya: "./assets/waifu-drya-select.png",
  cardNatureWhip: "./assets/card-nature-whip-strip.png",
  cardNatureSeeds: "./assets/card-nature-seeds-strip.png",
  cardNatureSpores: "./assets/card-nature-spores-strip.png",
  cardNatureSap: "./assets/card-nature-sap-strip.png",
  cardNatureGrowth: "./assets/card-nature-growth-strip.png",
  cardNatureVines: "./assets/card-nature-vines-strip.png",
  cardEvoBriar: "./assets/card-evo-briar-strip.png",
  cardEvoWorldroot: "./assets/card-evo-worldroot-strip.png",
  cardEvoCanopy: "./assets/card-evo-canopy-strip.png",
  // Chapter II Frostspire Conclave roster (adopted, provenance-listed): used only during a Vespera run in The Glacial Cloister
  conclaveThrall: "./assets/conclave-thrall.png",
  conclaveGolem: "./assets/conclave-golem.png",
  conclaveSeer: "./assets/conclave-seer.png",
  conclaveShardslayer: "./assets/conclave-shardslayer.png",
  conclaveWarden: "./assets/conclave-warden.png",
  mirrorQueen: "./assets/boss-mirror-queen.png",
  // Chapter III Blighted Order roster (adopted, provenance-listed): used only during a Drya run in The Overgrown Conservatory
  blightedHusk: "./assets/blighted-husk.png",
  blightedHulk: "./assets/blighted-hulk.png",
  blightedAcolyte: "./assets/blighted-acolyte.png",
  blightedStalker: "./assets/blighted-stalker.png",
  blightedAlchemist: "./assets/blighted-alchemist.png",
  rotMother: "./assets/boss-rot-mother.png",
};
let IMG = {};
let audioUnlocked = false;

// ---------- pointer / touch via Input System v1.1 (pointer() + joy()); no hand-written canvas pointer listeners ----------
// mouse-hold walks toward cursor, touch drag = floating joystick (input.joy()), click/tap picks cards and restarts.
const pointer = { x: VIEW_W / 2, y: VIEW_H / 2, inside: false, tx0: 0, ty0: 0, tx: 0, ty: 0, touch: false, downMode: null, clicked: null };
function clearPointer() { pointer.touch = false; pointer.downMode = null; }
let ptrWasTouch = false;
function pointerScale() {
  if (!canvas) return { kx: 1, ky: 1 };
  const r = canvas.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return { kx: 1, ky: 1 };
  return { kx: VIEW_W / r.width, ky: VIEW_H / r.height };
}
function syncPointer() {
  const raw = input.pointer();
  const j = input.joy();
  const k = pointerScale();
  // Input System v1.1 reports CSS pixels inside the canvas; convert to the logical 960x540 view.
  const p = { x: raw.x * k.kx, y: raw.y * k.ky, active: raw.active, justDown: raw.justDown, justUp: raw.justUp, down: raw.down };
  if (p.active) { pointer.x = p.x; pointer.y = p.y; pointer.inside = true; }
  if (p.justDown) {
    pointer.downMode = state ? state.mode : null;
    ptrWasTouch = false;
    if (ui && state && (state.mode === "title" || state.mode === "pause")) ui.pointer("down", 1, p.x, p.y);
  } else if (p.down && ui && state && (state.mode === "title" || state.mode === "pause")) {
    ui.pointer("move", 1, p.x, p.y);
  }
  if (j.on) {
    if (!pointer.touch) { pointer.touch = true; pointer.tx0 = j.ox * k.kx; pointer.ty0 = j.oy * k.ky; }
    pointer.tx = j.x * k.kx; pointer.ty = j.y * k.ky;
    ptrWasTouch = true;
  }
  if (p.justUp) {
    if (ui && state && (state.mode === "title" || state.mode === "pause") && !ptrWasTouch) ui.pointer("up", 1, p.x, p.y);
    if (state && pointer.downMode === state.mode && state.mode !== "play" && !ptrWasTouch) pointer.clicked = { x: p.x, y: p.y, mode: state.mode };
    pointer.downMode = null;
    clearPointer();
  }
  if (!j.on && !p.down) pointer.touch = false;
}
if (typeof window !== "undefined") {
  const unlockAudio = () => {
    if (!E.audio || audioUnlocked) return;
    audioUnlocked = true;
    try {
      const AC = typeof AudioContext === "function" ? AudioContext : (typeof webkitAudioContext === "function" ? webkitAudioContext : null);
      E.audio.unlock(AC ? () => new AC() : null);
    } catch (err) { /* no audio output: stay silent */ }
  };
  window.addEventListener("keydown", unlockAudio);
  window.addEventListener("pointerdown", unlockAudio);
}

// ---------- world layout (seeded) ----------
function buildLandmarks() {
  const list = [];
  const cx = WORLD_W / 2, cy = WORLD_H / 2;
  list.push({ kind: "rune", x: cx, y: cy + 10, w: 330, h: 165 });
  const rings = [
    { r: 330, n: 6, kind: "brazier", off: Math.PI / 6 },
    { r: 820, n: 10, kind: "brazier", off: Math.PI / 10 },
  ];
  for (const ring of rings) {
    for (let i = 0; i < ring.n; i++) {
      const a = ring.off + (i / ring.n) * Math.PI * 2;
      const jr = (E.rng() - 0.5) * 40;
      const x = clamp(cx + Math.cos(a) * (ring.r + jr), 120, WORLD_W - 120);
      const y = clamp(cy + Math.sin(a) * (ring.r + jr), 160, WORLD_H - 80);
      list.push({ kind: ring.kind, x, y });
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    list.push({ kind: "rune", x: cx + Math.cos(a) * 690, y: cy + Math.sin(a) * 690, w: 220, h: 110 });
  }
  for (const [x, y] of [[170, 190], [WORLD_W - 170, 190], [170, WORLD_H - 150], [WORLD_W - 170, WORLD_H - 150]]) list.push({ kind: "brazier", x, y });
  return list;
}

// Stage 2: The Glacial Cloister layout (deterministic, fixed geometry; never touches E.rng so the Scarlet Nave layout is unchanged).
// A symmetrical cathedral-cloister (columns removed 2026-12-20 at Splaze's request): pale blue soul-lanterns ("brazier") at the cloister corners and colonnade, giant cyan frost-rune
// containment seals ("rune") at the crossing and the four cloister corners.
function buildCloisterLandmarks() {
  const list = [];
  const cx = WORLD_W / 2, cy = WORLD_H / 2;
  list.push({ kind: "rune", x: cx, y: cy + 10, w: 360, h: 180 });
  const S1 = 470;
  // soul-lanterns just outside the cloister corners and at the colonnade midpoints
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) list.push({ kind: "brazier", x: cx + dx * (S1 + 110), y: cy + dy * (S1 + 110) });
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) list.push({ kind: "brazier", x: cx + dx * (S1 + 150), y: cy + dy * (S1 + 150) });
  // giant frost-rune seals at the four cloister corners' outer courts + lanterns between them
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i / 4) * Math.PI * 2;
    list.push({ kind: "rune", x: cx + Math.cos(a) * 760, y: cy + Math.sin(a) * 760, w: 260, h: 130 });
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    list.push({ kind: "brazier", x: cx + Math.cos(a) * 800, y: cy + Math.sin(a) * 800 });
  }
  for (const [x, y] of [[170, 190], [WORLD_W - 170, 190], [170, WORLD_H - 150], [WORLD_W - 170, WORLD_H - 150]]) list.push({ kind: "brazier", x, y });
  return list;
}
// Stage 3: The Overgrown Conservatory layout (deterministic, fixed geometry; never touches E.rng so the Scarlet Nave and
// Glacial Cloister layouts are unchanged). Drya's ruined glasshouse: a great World-Root seal at the crossing ringed by
// spore-lanterns glowing around it (columns removed 2026-12-20 at Splaze's request), an outer ring of root-seals, and
// spore-lanterns in the four corners of the conservatory.
function buildConservatoryLandmarks() {
  const list = [];
  const cx = WORLD_W / 2, cy = WORLD_H / 2;
  list.push({ kind: "rune", x: cx, y: cy + 10, w: 350, h: 190 });
  // spore-lanterns around the crossing seal
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    list.push({ kind: "brazier", x: cx + Math.cos(a) * 640, y: cy + Math.sin(a) * 640 });
  }
  // outer root-seals around the garden beds
  for (let i = 0; i < 6; i++) {
    const a = 0.4 + (i / 6) * Math.PI * 2;
    list.push({ kind: "rune", x: cx + Math.cos(a) * 860, y: cy + Math.sin(a) * 860, w: 240, h: 130 });
  }
  for (const [x, y] of [[170, 190], [WORLD_W - 170, 190], [170, WORLD_H - 150], [WORLD_W - 170, WORLD_H - 150]]) list.push({ kind: "brazier", x, y });
  return list;
}
// ---- Layer 4 placement cleanup: >= 150px walkable clearance for freestanding floor props ----
const L4_PROP_WALL_CLEARANCE = 150;   // min prop-footprint-edge to wall distance (px)
const L4_BRAZIER_HALF = 30;           // brazier base footprint half-extent (px)
const L4_PROP_BASIN_MARGIN = 40;      // min gap from prop footprint to a framed basin rect (clears the carved rim)
const L4_PROP_PROP_GAP = 120;         // min footprint gap between freestanding floor props
function l4RectDist(a, b) {
  const dx = Math.max(0, b[0] - a[2], a[0] - b[2]);
  const dy = Math.max(0, b[1] - a[3], a[1] - b[3]);
  return Math.hypot(dx, dy);
}
function l4WallRects(dmap) {
  const g = dmap._internal && dmap._internal.grid;
  const cols = dmap.cols, rows = dmap.rows, cs = dmap.cellSize || 40;
  const barr = new Set();
  for (const b of (dmap.barricades || [])) for (const c of (b.cells || [])) barr.add(typeof c === "number" ? c : c.gy * cols + c.gx);
  const out = [];
  if (!g) return out;
  for (let gy = 0; gy < rows; gy++) for (let gx = 0; gx < cols; gx++) {
    const i = gy * cols + gx;
    if (g[i] !== 1 && !barr.has(i)) out.push([gx * cs, gy * cs, (gx + 1) * cs, (gy + 1) * cs]);
  }
  return out;
}
function l4BarricadeRects(dmap) {
  const cols = dmap.cols, cs = dmap.cellSize || 40;
  const out = [];
  for (const b of (dmap.barricades || [])) {
    const cells = b.cells || [];
    if (!cells.length) continue;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of cells) { const i = typeof c === "number" ? c : c.gy * cols + c.gx; const gx = i % cols, gy = (i - gx) / cols; x0 = Math.min(x0, gx); x1 = Math.max(x1, gx); y0 = Math.min(y0, gy); y1 = Math.max(y1, gy); }
    out.push([x0 * cs, y0 * cs, (x1 + 1) * cs, (y1 + 1) * cs]);
  }
  return out;
}
function l4BasinRects(dmap) {
  const cs = dmap.cellSize || 40;
  const arch = dmap._reliquary ? L3_FLOOR_ARCH.reliquary : L3_FLOOR_ARCH.scarlet;
  return arch.basins.map(([bx, by, bw, bh]) => [bx * cs, by * cs, (bx + bw) * cs, (by + bh) * cs]);
}
function l4FootprintClear(dmap, fp, walls) {
  let wc = Infinity;
  for (const w of walls) { const d = l4RectDist(fp, w); if (d < wc) wc = d; }
  return wc;
}
// Nudge freestanding braziers (and freestanding gothic pillars) until every one keeps >= 150px from walls,
// a clean margin outside every basin rect and a gap from other props; remove any that cannot fit.
function cleanupLayer4FloorProps(dmap, list) {
  if (!dmap || !dmap._internal) return list;
  const walls = l4WallRects(dmap);
  const barrs = l4BarricadeRects(dmap);
  const basins = l4BasinRects(dmap);
  const isFree = (l) => l.kind === "brazier" || l.kind === "gothicPillar";
  const half = (l) => (l.kind === "gothicPillar" ? 27 : L4_BRAZIER_HALF);
  const fpOf = (l, x = l.x, y = l.y) => { const h = half(l); return [x - h, y - h, x + h, y + h]; };
  const ok = (l, x, y, others) => {
    const fp = fpOf(l, x, y);
    if (!dmap.isWalkable(x, y, half(l) * 0.6)) return false;
    if (l4FootprintClear(dmap, fp, walls) < L4_PROP_WALL_CLEARANCE) return false;
    for (const b of basins) if (l4RectDist(fp, b) < L4_PROP_BASIN_MARGIN) return false;
    for (const b of barrs) if (l4RectDist(fp, b) < L4_PROP_PROP_GAP) return false;
    for (const o of others) if (o !== l && l4RectDist(fp, fpOf(o)) < L4_PROP_PROP_GAP) return false;
    return true;
  };
  const free = list.filter(isFree);
  const removed = new Set();
  for (const l of free) {
    if (ok(l, l.x, l.y, free.filter((o) => !removed.has(o)))) continue;
    let best = null;
    for (let r = 10; r <= 420 && !best; r += 10) {
      const steps = Math.max(16, Math.round(r * 0.6));
      for (let k = 0; k < steps; k++) {
        const a = (k / steps) * Math.PI * 2;
        const x = Math.round(l.x + Math.cos(a) * r), y = Math.round(l.y + Math.sin(a) * r);
        if (ok(l, x, y, free.filter((o) => !removed.has(o)))) { best = [x, y]; break; }
      }
    }
    if (best) { l.x = best[0]; l.y = best[1]; if (l.light) { l.light.x = l.x; l.light.y = l.y - 78; } }
    else removed.add(l);
  }
  return removed.size ? list.filter((l) => !removed.has(l)) : list;
}
// Snap sconces that are not on a south-facing wall face (wall cell with walkable floor directly south) onto the
// nearest such wall face; delete any sconce that has no south-facing wall within reach.
let l4DeletedSconces = [];
function cleanupLayer4Sconces(dmap, sconces) {
  if (!dmap || !dmap._internal || !Array.isArray(sconces)) return sconces;
  const g = dmap._internal.grid, cols = dmap.cols, rows = dmap.rows, cs = dmap.cellSize || 40;
  const faces = [];
  for (let gy = 1; gy < rows - 1; gy++) for (let gx = 1; gx < cols - 1; gx++) {
    const i = gy * cols + gx;
    if (g[i] !== 0 || g[i + cols] !== 1) continue;
    faces.push({ gx, gy, x: (gx + 0.5) * cs, y: (gy + 0.72) * cs });
  }
  const onFace = (sc) => {
    const gx = Math.floor(sc.x / cs), gy = Math.floor(sc.y / cs);
    if (gx < 0 || gy < 0 || gx >= cols || gy >= rows - 1) return false;
    const i = gy * cols + gx;
    return g[i] === 0 && g[i + cols] === 1;
  };
  const out = [];
  l4DeletedSconces = [];
  for (const sc of sconces) {
    if (onFace(sc)) { out.push(sc); continue; }
    let best = null, bd = Infinity;
    for (const f of faces) {
      if (out.some((o) => Math.hypot(o.x - f.x, o.y - f.y) < cs * 3)) continue;
      const d = Math.hypot(f.x - sc.x, f.y - sc.y);
      if (d < bd) { bd = d; best = f; }
    }
    if (best && bd <= cs * 14) { sc.x = best.x; sc.y = best.y; out.push(sc); }
    else l4DeletedSconces.push(sc); // orphaned sconce with no south-facing wall behind it -> deleted
  }
  return out;
}

function buildDungeonLandmarks(dmap) {
  const list = [];
  if (dmap && dmap._reliquary) {
    const cs = dmap.cellSize || 40;
    // Entry Vestibule (South): clean spawn rune + exactly 2 flanking low stone braziers (unobstructed sightlines, zero chandeliers)
    list.push({ kind: "rune", x: dmap.start.x, y: dmap.start.y + 8, w: 260, h: 130 });
    list.push({ kind: "brazier", x: 43.5 * cs, y: 62.5 * cs, role: "vestibule_west" });
    list.push({ kind: "brazier", x: 56.5 * cs, y: 62.5 * cs, role: "vestibule_east" });
    // Grand Nave crossing rune + 4 recessed colonnade braziers
    list.push({ kind: "rune", x: 50 * cs, y: 40.5 * cs, w: 220, h: 110 });
    list.push({ kind: "brazier", x: 37.5 * cs, y: 34.5 * cs });
    list.push({ kind: "brazier", x: 62.5 * cs, y: 34.5 * cs });
    list.push({ kind: "brazier", x: 37.5 * cs, y: 46.5 * cs });
    list.push({ kind: "brazier", x: 62.5 * cs, y: 46.5 * cs });
    // East & West Side Chapel apse braziers
    list.push({ kind: "brazier", x: 11.5 * cs, y: 37 * cs });
    list.push({ kind: "brazier", x: 11.5 * cs, y: 44 * cs });
    list.push({ kind: "brazier", x: 88.5 * cs, y: 37 * cs });
    list.push({ kind: "brazier", x: 88.5 * cs, y: 44 * cs });
    // High Altar Sanctum (North): elevated circular boss dais rune + 2 altar braziers + 6 tall Y-sorted gothic pillars
    list.push({ kind: "rune", x: 50 * cs, y: 14.5 * cs, w: 320, h: 160 });
    list.push({ kind: "brazier", x: 44.5 * cs, y: 10.5 * cs });
    list.push({ kind: "brazier", x: 55.5 * cs, y: 10.5 * cs });
    for (const [gx, gy] of [[40, 10], [59, 10], [37, 15.5], [62, 15.5], [41, 20], [58, 20]]) {
      list.push({ kind: "gothicPillar", x: gx * cs, y: gy * cs });
    }
    return cleanupLayer4FloorProps(dmap, list);
  }
  list.push({ kind: "rune", x: dmap.start.x, y: dmap.start.y + 8, w: 280, h: 140 });
  if (dmap.bossDen) list.push({ kind: "rune", x: dmap.bossDen.x, y: dmap.bossDen.y + 8, w: 340, h: 170 });
  for (const lm of dmap.landmarks) {
    if (lm.kind === "start_hearth" || lm.kind === "boss_sanctum") continue;
    list.push({ kind: "rune", x: lm.x, y: lm.y + 6, w: 190, h: 95 });
  }
  const addBrazierNear = (cx, cy, ox, oy) => {
    const bx = cx + ox, by = cy + oy;
    if (dmap.isWalkable(bx, by, 26)) list.push({ kind: "brazier", x: Math.round(bx), y: Math.round(by) });
  };
  for (const ch of dmap.chambers) {
    const r = Math.max(120, Math.min(220, ch.radius * 0.56));
    if (ch.role === "start" || ch.role === "boss") {
      addBrazierNear(ch.anchorX, ch.anchorY, -r, -r * 0.55);
      addBrazierNear(ch.anchorX, ch.anchorY, r, -r * 0.55);
      addBrazierNear(ch.anchorX, ch.anchorY, -r, r * 0.65);
      addBrazierNear(ch.anchorX, ch.anchorY, r, r * 0.65);
    } else {
      addBrazierNear(ch.anchorX, ch.anchorY, -r * 0.85, -r * 0.45);
      addBrazierNear(ch.anchorX, ch.anchorY, r * 0.85, r * 0.45);
    }
  }
  // Drop braziers that neighbouring chambers placed on top of each other (centres < 120px apart).
  const kept = [];
  for (const l of list) {
    if (l.kind === "brazier" && kept.some((k) => k.kind === "brazier" && Math.hypot(k.x - l.x, k.y - l.y) < 120)) continue;
    kept.push(l);
  }
  return cleanupLayer4FloorProps(dmap, kept);
}
function buildGlacialCloisterLandmarks() {
  const cs = (state && state.dungeonMap && state.dungeonMap.cellSize) || 40;
  return [
    // South Entry Courtyard: unobstructed spawn dais flanked by 2 low frost lanterns & 4 planted-sway frost banners
    { kind: "brazier", x: 44.5 * cs, y: 63.5 * cs },
    { kind: "brazier", x: 55.5 * cs, y: 63.5 * cs },
    { kind: "banner", x: 42.5 * cs, y: 61.0 * cs },
    { kind: "banner", x: 57.5 * cs, y: 61.0 * cs },
    { kind: "banner", x: 42.5 * cs, y: 69.5 * cs },
    { kind: "banner", x: 57.5 * cs, y: 69.5 * cs },
    // Central Cloister Nave flanking banners & lanterns
    { kind: "banner", x: 37.5 * cs, y: 40.5 * cs },
    { kind: "banner", x: 62.5 * cs, y: 40.5 * cs },
    { kind: "brazier", x: 38.5 * cs, y: 52.0 * cs },
    { kind: "brazier", x: 61.5 * cs, y: 52.0 * cs },
    { kind: "brazier", x: 38.5 * cs, y: 28.5 * cs },
    { kind: "brazier", x: 61.5 * cs, y: 28.5 * cs },
    // East & West Reliquary Bay lanterns
    { kind: "brazier", x: 17.5 * cs, y: 40.5 * cs },
    { kind: "brazier", x: 82.5 * cs, y: 40.5 * cs },
    // North Sanctum Dais: 6 tall Y-sorted icy gothic pillars + 2 braziers
    { kind: "brazier", x: 42.5 * cs, y: 17.5 * cs },
    { kind: "brazier", x: 57.5 * cs, y: 17.5 * cs },
    { kind: "gothicPillar", x: 41.0 * cs, y: 12.0 * cs },
    { kind: "gothicPillar", x: 59.0 * cs, y: 12.0 * cs },
    { kind: "gothicPillar", x: 38.0 * cs, y: 16.5 * cs },
    { kind: "gothicPillar", x: 62.0 * cs, y: 16.5 * cs },
    { kind: "gothicPillar", x: 44.0 * cs, y: 20.5 * cs },
    { kind: "gothicPillar", x: 56.0 * cs, y: 20.5 * cs },
  ];
}
function buildConservatoryDungeonLandmarks() {
  const cs = (state && state.dungeonMap && state.dungeonMap.cellSize) || 40;
  return [
    { kind: "brazier", x: 44.5 * cs, y: 63.5 * cs },
    { kind: "brazier", x: 55.5 * cs, y: 63.5 * cs },
    { kind: "brazier", x: 38.5 * cs, y: 52.0 * cs },
    { kind: "brazier", x: 61.5 * cs, y: 52.0 * cs },
    { kind: "brazier", x: 38.5 * cs, y: 28.5 * cs },
    { kind: "brazier", x: 61.5 * cs, y: 28.5 * cs },
    { kind: "brazier", x: 17.5 * cs, y: 40.5 * cs },
    { kind: "brazier", x: 82.5 * cs, y: 40.5 * cs },
    { kind: "brazier", x: 42.5 * cs, y: 17.5 * cs },
    { kind: "brazier", x: 57.5 * cs, y: 17.5 * cs },
    { kind: "gothicPillar", x: 41.0 * cs, y: 12.0 * cs },
    { kind: "gothicPillar", x: 59.0 * cs, y: 12.0 * cs },
    { kind: "gothicPillar", x: 38.0 * cs, y: 16.5 * cs },
    { kind: "gothicPillar", x: 62.0 * cs, y: 16.5 * cs },
  ];
}
function stageLandmarks() {
  if (isGlacialCloisterDungeon()) return buildGlacialCloisterLandmarks();
  if (isConservatoryDungeon()) return buildConservatoryDungeonLandmarks();
  if (isCrimsonDungeon()) return buildDungeonLandmarks(state.dungeonMap);
  return isCloister() ? buildCloisterLandmarks() : (isConservatory() ? buildConservatoryLandmarks() : buildLandmarks());
}
// Stage lighting: strict L* <= 32 Smart Tile readability budget across all 4 dungeons.
function applyStageLights() {
  lighting.clear();
  state.landmarks = stageLandmarks();
  state.reliquaryMonoliths = isScarletChasmActive() ? buildScarletReliquaryMonoliths(state.dungeonMap) : [];
  state.monolithsShattered = 0;
  state.monolithHintShown = false;
  state.monolithHintTimer = 0;
  state.monolithHintTarget = null;
  const clo = isCloister();
  const con = isConservatory();
  const dng = isCrimsonDungeon();
  const isGlac = isGlacialCloisterDungeon();
  const isConDng = isConservatoryDungeon();
  for (const l of state.landmarks) {
    l.light = null;
    if (l.kind === "brazier") {
      l.light = { x: l.x, y: l.y - 78, phase: (clo || con) ? 0 : E.rng() * 6.28 };
      if (isGlac) lighting.add(l.light, { color: "#5fd8ff", radius: 80, intensity: 0.35, bloom: 0.06 });
      else if (isConDng) lighting.add(l.light, { color: "#68ffaa", radius: 80, intensity: 0.35, bloom: 0.06 });
      else if (dng) lighting.add(l.light, { color: "#ff9b42", radius: 80, intensity: 0.35, bloom: 0.06 });
      else if (clo) lighting.add(l.light, { color: "#5fd8ff", radius: 240, intensity: 1.2, bloom: 0.32 });
      else if (con) lighting.add(l.light, { color: "#68ffaa", radius: 320, intensity: 1.45, bloom: 0.38 });
      else lighting.add(l.light, { color: "#ff7a3a", radius: 230, intensity: 1.25, bloom: 0.3 });
    }
  }
  if (dng) {
    state.dungeonSconces = [];
    for (const poi of state.dungeonMap.pois) {
      if (poi.collected) continue;
      poi._light = { x: poi.x, y: poi.y - 16 };
      lighting.add(poi._light, { color: poi.lightColor || "#facc15", radius: 78, intensity: 0.32, bloom: 0.05 });
    }
    const anchors = state.dungeonMap._reliquary && Array.isArray(state.dungeonMap._reliquarySconces)
      ? state.dungeonMap._reliquarySconces
      : (typeof state.dungeonMap.getWallSconces === "function" ? state.dungeonMap.getWallSconces() : []);
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const sc = {
        x: a.x,
        y: a.y,
        phase: Number.isFinite(a.flickerPhase) ? a.flickerPhase : i * 1.37,
        baseIntensity: 0.32,
        baseRadius: 74,
      };
      sc._handle = lighting.add(sc, {
        color: a.color || (isGlac ? "#6ad8ff" : (isConDng ? "#68ffaa" : "#ff8642")),
        radius: sc.baseRadius,
        intensity: sc.baseIntensity,
        bloom: 0.05,
      });
      state.dungeonSconces.push(sc);
    }
    if (isScarletStageOnly()) {
      state.dungeonSconces = cleanupLayer4Sconces(state.dungeonMap, state.dungeonSconces);
      for (const sc of l4DeletedSconces) lighting.remove(sc);
      l4DeletedSconces = [];
    }
  }
  if (isGlac) lighting.add(state.hero, { color: "#5ab8ff", radius: 80, intensity: 0.34, bloom: 0.05, offset: [0, -42] });
  else if (isConDng) lighting.add(state.hero, { color: "#7affb5", radius: 80, intensity: 0.34, bloom: 0.05, offset: [0, -42] });
  else if (dng) lighting.add(state.hero, { color: "#ffc25c", radius: 80, intensity: 0.34, bloom: 0.05, offset: [0, -42] });
  else if (clo) lighting.add(state.hero, { color: "#5ab8ff", radius: 185, intensity: 0.85, bloom: 0.26, offset: [0, -42] });
  else if (con) lighting.add(state.hero, { color: "#7affb5", radius: 245, intensity: 1.15, bloom: 0.30, offset: [0, -42] });
  else lighting.add(state.hero, { color: "#ffc25c", radius: 170, intensity: 0.75, bloom: 0.22, offset: [0, -42] });
  if (isGlac) lighting.ambient("#061224", (scarletSmartTileBridge && scarletSmartTileBridge.isReady()) ? 0.24 : 0.38);
  else if (isConDng) lighting.ambient("#071810", (scarletSmartTileBridge && scarletSmartTileBridge.isReady()) ? 0.24 : 0.38);
  else if (dng) lighting.ambient("#12050c", (scarletSmartTileBridge && scarletSmartTileBridge.isReady()) ? 0.24 : 0.38);
  else if (clo) lighting.ambient("#06122e", 0.52);
  else if (con) lighting.ambient("#124028", 0.30);
  else lighting.ambient("#1a0610", 0.5);
}

// ======================= Section 2 & 3: Combat, Rounds, Bosses, Pickups & Progression =======================
const ENEMY_CAP = 150;
const GEM_CAP = 260;
const HEAL_CAP = 8;
const HERO_IFRAMES = 0.7;
const BOSS_IFRAMES = 1.0;

const ENEMY_TYPES = {
  thrall:    { name: "Blood Thrall",   hp: 3,  speed: 100, dmg: 2, xp: 1, w: 66, h: 61,  r: 18, mass: "imp",      hop: { rate: 13, height: 7 } },
  warden:    { name: "Sanctum Warden", hp: 7,  speed: 46,  dmg: 2, xp: 1, w: 96, h: 101, r: 26, mass: "shambler", hop: { rate: 6,  height: 3 } },
  hexer:     { name: "Choir Hexer",    hp: 5,  speed: 72,  dmg: 2, xp: 1, w: 46, h: 88,  r: 19, mass: "wisp",     hop: { rate: 3,  height: 6 } },
  vowhunter: { name: "Vow-Hunter",     hp: 9,  speed: 62,  dmg: 3, xp: 3, w: 76, h: 79,  r: 20, mass: "crawler",  hop: { rate: 9,  height: 5 } },
  imp:       { name: "Blood Thrall",   hp: 3,  speed: 100, dmg: 2, xp: 1, w: 66, h: 61,  r: 18, mass: "imp",      hop: { rate: 13, height: 7 } },
  shambler:  { name: "Sanctum Warden", hp: 7,  speed: 46,  dmg: 2, xp: 1, w: 96, h: 101, r: 26, mass: "shambler", hop: { rate: 6,  height: 3 } },
  wisp:      { name: "Choir Hexer",    hp: 5,  speed: 72,  dmg: 2, xp: 1, w: 46, h: 88,  r: 19, mass: "wisp",     hop: { rate: 3,  height: 6 } },
  crawler:   { name: "Vow-Hunter",     hp: 9,  speed: 62,  dmg: 3, xp: 3, w: 76, h: 79,  r: 20, mass: "crawler",  hop: { rate: 9,  height: 5 } },
  gourd:     { name: "Sanctum Warden", hp: 8,  speed: 84,  dmg: 3, xp: 3, w: 96, h: 101, r: 26, mass: "gourd",    hop: { rate: 11, height: 8 } },
  // Chapter II Frostspire Conclave: same role stats / hitbox / hop as the matching Covenant role, draw size keeps each sprite's own aspect
  conclaveThrall:      { name: "Rime-Husk Thrall", hp: 3, speed: 100, dmg: 2, xp: 1, w: 44, h: 74, r: 18, mass: "imp",      hop: { rate: 13, height: 7 } },
  conclaveGolem:       { name: "Glacial Golem",    hp: 7, speed: 46,  dmg: 2, xp: 1, w: 76, h: 104, r: 26, mass: "shambler", hop: { rate: 6,  height: 3 } },
  conclaveSeer:        { name: "Mirror-Seer",      hp: 5, speed: 72,  dmg: 2, xp: 1, w: 64, h: 90, r: 19, mass: "wisp",     hop: { rate: 3,  height: 6 } },
  conclaveShardslayer: { name: "Shardslayer",      hp: 9, speed: 62,  dmg: 3, xp: 3, w: 83, h: 78, r: 20, mass: "crawler",  hop: { rate: 9,  height: 5 } },
  // Chapter III Blighted Order: same role stats / hitbox / hop as matching Covenant & Conclave roles, draw size keeps each sprite's exact aspect
  blightedHusk:        { name: "Blight-Spore Husk",    hp: 3, speed: 100, dmg: 2, xp: 1, w: 45, h: 74,  r: 18, mass: "imp",      hop: { rate: 13, height: 7 } },
  blightedHulk:        { name: "Ironbark Hulk",        hp: 7, speed: 46,  dmg: 2, xp: 1, w: 72, h: 104, r: 26, mass: "shambler", hop: { rate: 6,  height: 3 } },
  blightedAcolyte:     { name: "Venom-Bloom Acolyte",  hp: 5, speed: 72,  dmg: 2, xp: 1, w: 55, h: 90,  r: 19, mass: "wisp",     hop: { rate: 3,  height: 6 } },
  blightedStalker:     { name: "Razor-Mantis Stalker", hp: 9, speed: 62,  dmg: 3, xp: 3, w: 82, h: 78,  r: 20, mass: "crawler",  hop: { rate: 9,  height: 5 } },
};

// Progression System v1.1 drives HP, XP, the 6 outward rings (spawn interval, max active, unlocked kinds, enemy HP
// scale, enemy damage, gem XP value, heal drop chance), elite / boss beats and the upgrade ledger.
const PROG_CONFIG = {
  health: { maxHp: 20, iframeSec: HERO_IFRAMES },
  healAmount: 3,
  pacing: { timeScale: 1 },
  upgrades: {
    upgrades: [
      // discrete weapon tiers stay whole numbers (diminishing: false); cleave + sigil start owned at LV 1 (ledger stacks 0)
      { id: "cleave", name: "CRIMSON CLEAVE", stat: "cleave", amount: 1, maxStacks: 4, weight: 1.4, diminishing: false, meta: { kind: "weapon", artKey: "cardCleave" } },
      { id: "sigil", name: "BLOOD SIGIL", stat: "sigil", amount: 1, maxStacks: 4, weight: 1.4, diminishing: false, meta: { kind: "weapon", artKey: "cardSigil" } },
      { id: "bolt", name: "SCARLET BOLT", stat: "bolt", amount: 1, maxStacks: 4, weight: 1.4, diminishing: false, meta: { kind: "weapon", artKey: "cardBolt" } },
      { id: "haste", name: "FLEET HEELS", stat: "moveSpeed", amount: 0.08, maxStacks: 4, weight: 0.8, diminishing: false, meta: { kind: "passive", artKey: "cardHaste" } },
      { id: "heart", name: "CRIMSON VITALITY", stat: "maxHp", amount: 2, maxStacks: 4, weight: 0.8, diminishing: false, meta: { kind: "passive", artKey: "cardHeart" } },
      { id: "magnet", name: "SOUL MAGNET", stat: "pickupRange", amount: 0.15, maxStacks: 3, weight: 0.6, diminishing: false, meta: { kind: "passive", artKey: "cardMagnet" } },
    ],
    statCaps: { cleave: 4, sigil: 4, bolt: 4, moveSpeed: 0.32, maxHp: 8, pickupRange: 0.45 },
    fallbackCard: { id: "elixir", label: "BLOOD ELIXIR", stat: "heal", amount: 5, meta: { kind: "heal", artKey: "cardElixir" } },
  },
};
const WP_CONFIG_CRIMSON = {
  weapons: [
    {
      id: "cleave", name: "CRIMSON CLEAVE", kind: "melee", tags: ["blade", "crimson"],
      levels: [
        // Crimson Cleave slash scaling: Lv 1 starts small and tight (reach 50, halfArc 0.46), then grows every level up to Evolved Sanguine Nova.
        { damage: 3, cooldown: 0.75, reach: 50, area: 1.00, count: 1, pierce: 99, knockback: 260, halfArc: 0.46 },
        { damage: 4, cooldown: 0.67, reach: 88, area: 1.12, count: 1, pierce: 99, knockback: 270, halfArc: 0.72 },
        { damage: 5, cooldown: 0.59, reach: 128, area: 1.24, count: 1, pierce: 99, knockback: 280, halfArc: 1.00 },
        { damage: 6, cooldown: 0.51, reach: 170, area: 1.36, count: 1, pierce: 99, knockback: 290, halfArc: 1.28 },
        { damage: 7, cooldown: 0.43, reach: 212, area: 1.48, count: 1, pierce: 99, knockback: 300, halfArc: 1.58 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.30, palette: ["#fff1c8", "#ff3a5a", "#a00820"], ribbonWidth: 2,  trailLength: 6,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.30, intensity: 0.58, palette: ["#ffe39c", "#ff4d6d", "#b80c2e"], ribbonWidth: 5,  trailLength: 10, vfxFlags: ["glowLight", "doubleArc"], particleBudget: 28, additiveBudget: 14 },
        5: { scale: 1.56, intensity: 0.80, palette: ["#fff4d6", "#ff6b3d", "#c8102e"], ribbonWidth: 8,  trailLength: 14, vfxFlags: ["shockwaveOnHit"], particleBudget: 40, additiveBudget: 22 },
        evolved: { scale: 1.78, intensity: 0.96, palette: ["#ffffff", "#ffd166", "#ff2a6d", "#6e0b3a"], ribbonWidth: 11, trailLength: 18, vfxFlags: ["evolvedNova"], particleBudget: 56, additiveBudget: 30 },
      },
    },
    {
      id: "sigil", name: "BLOOD SIGILS", kind: "orbital", tags: ["arcane", "crimson"],
      levels: [
        { damage: 2, cooldown: 0.45, reach: 74, area: 1.00, count: 2, speed: 2.70, knockback: 150 },
        { damage: 3, cooldown: 0.42, reach: 80, area: 1.12, count: 3, speed: 3.05, knockback: 160 },
        { damage: 4, cooldown: 0.39, reach: 86, area: 1.24, count: 4, speed: 3.40, knockback: 170 },
        { damage: 5, cooldown: 0.36, reach: 92, area: 1.36, count: 5, speed: 3.75, knockback: 180 },
        { damage: 6, cooldown: 0.33, reach: 98, area: 1.48, count: 6, speed: 4.10, knockback: 190 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.30, palette: ["#ffd0e4", "#ff2a55", "#7a0820"], ribbonWidth: 6,  trailLength: 8,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.20, intensity: 0.58, palette: ["#ffe3f0", "#ff4d88", "#9e0b36"], ribbonWidth: 8,  trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 26, additiveBudget: 14 },
        5: { scale: 1.40, intensity: 0.80, palette: ["#ffffff", "#ff66aa", "#c81048"], ribbonWidth: 10, trailLength: 15, vfxFlags: ["hitSparks"], particleBudget: 38, additiveBudget: 20 },
        evolved: { scale: 1.72, intensity: 0.96, palette: ["#ffffff", "#ffe8f5", "#ff2a7a", "#780b48"], ribbonWidth: 13, trailLength: 20, vfxFlags: ["evolvedHalo"], particleBudget: 54, additiveBudget: 28 },
      },
    },
    {
      id: "bolt", name: "SCARLET BOLTS", kind: "projectile", tags: ["lance", "crimson"],
      levels: [
        { damage: 4, cooldown: 1.05, speed: 460, count: 1, pierce: 1, knockback: 180 },
        { damage: 5, cooldown: 0.94, speed: 485, count: 2, pierce: 1, knockback: 190 },
        { damage: 6, cooldown: 0.83, speed: 510, count: 2, pierce: 2, knockback: 200 },
        { damage: 7, cooldown: 0.72, speed: 535, count: 3, pierce: 2, knockback: 210 },
        { damage: 8, cooldown: 0.61, speed: 560, count: 4, pierce: 3, knockback: 225 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.32, palette: ["#ffffff", "#ff5a8a", "#c8102e"], ribbonWidth: 5,  trailLength: 8,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.22, intensity: 0.58, palette: ["#fff0c8", "#ff4d7a", "#a80c2c"], ribbonWidth: 7,  trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 28, additiveBudget: 14 },
        5: { scale: 1.44, intensity: 0.80, palette: ["#ffffff", "#ffd27a", "#ff2a55"], ribbonWidth: 9,  trailLength: 15, vfxFlags: ["shockwaveOnHit"], particleBudget: 40, additiveBudget: 22 },
        evolved: { scale: 1.76, intensity: 0.96, palette: ["#ffffff", "#ffe08a", "#ff2a6d", "#800828"], ribbonWidth: 12, trailLength: 20, vfxFlags: ["evolvedBarrage"], particleBudget: 56, additiveBudget: 30 },
      },
    },
  ],
  passives: [
    { id: "heart",  name: "CRIMSON VITALITY", maxLevel: 4, modifiers: { might: 0.08, maxHp: 2 } },
    { id: "haste",  name: "FLEET HEELS",      maxLevel: 4, modifiers: { haste: 0.07, moveSpeed: 0.08 } },
    { id: "magnet", name: "SOUL MAGNET",      maxLevel: 3, modifiers: { area: 0.08, pickupRange: 0.15 } },
  ],
  recipes: [
    { id: "sanguine_nova",   name: "SANGUINE NOVA",   baseWeapon: "cleave", requiresWeaponLevel: 5, catalystPassive: "heart",  requiresPassiveLevel: 1, evolvedStats: { damage: 13, cooldown: 0.36, reach: 248, area: 1.85, count: 2, pierce: 99, knockback: 350, halfArc: 1.85 } },
    { id: "covenant_halo",   name: "COVENANT HALO",   baseWeapon: "sigil",  requiresWeaponLevel: 5, catalystPassive: "haste",  requiresPassiveLevel: 1, evolvedStats: { damage: 11, cooldown: 0.25, reach: 114, area: 1.80, count: 7, speed: 5.00, knockback: 230 } },
    { id: "crimson_barrage", name: "CRIMSON BARRAGE", baseWeapon: "bolt",   requiresWeaponLevel: 5, catalystPassive: "magnet", requiresPassiveLevel: 1, evolvedStats: { damage: 14, cooldown: 0.44, speed: 640, count: 5, pierce: 5, knockback: 260 } },
  ],
  startingWeapons: ["cleave", "sigil"],
  startingPassives: [],
  maxWeapons: 4,
  maxPassives: 4,
  guaranteedEvolution: true,
  fallbackCard: { id: "elixir", name: "BLOOD ELIXIR", description: "INSTANT HEAL +5 HP" },
};
const WP_CONFIG_VESPERA = {
  weapons: [
    {
      id: "ice_lance", name: "GLACIAL LANCE", kind: "projectile", tags: ["lance", "ice"],
      levels: [
        // Glacial Lance: Lv 1 is a single crisp, narrow sapphire lance; count / damage / pierce / speed rise every level.
        { damage: 4, cooldown: 1.00, speed: 470, count: 1, pierce: 1, knockback: 170, length: 34, width: 6 },
        { damage: 5, cooldown: 0.90, speed: 495, count: 2, pierce: 1, knockback: 180, length: 38, width: 7 },
        { damage: 6, cooldown: 0.80, speed: 520, count: 3, pierce: 2, knockback: 190, length: 42, width: 8 },
        { damage: 7, cooldown: 0.70, speed: 545, count: 4, pierce: 2, knockback: 200, length: 46, width: 9 },
        { damage: 8, cooldown: 0.60, speed: 570, count: 5, pierce: 3, knockback: 210, length: 50, width: 10 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.30, palette: ["#ffffff", "#8fe6ff", "#2f6fe0"], ribbonWidth: 3,  trailLength: 7,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.22, intensity: 0.58, palette: ["#ffffff", "#7fdcff", "#3a7bff"], ribbonWidth: 5,  trailLength: 11, vfxFlags: ["glowLight"], particleBudget: 28, additiveBudget: 14 },
        5: { scale: 1.44, intensity: 0.80, palette: ["#ffffff", "#b8f2ff", "#4f8dff"], ribbonWidth: 8,  trailLength: 15, vfxFlags: ["glowLight", "shockwaveOnHit"], particleBudget: 40, additiveBudget: 22 },
        evolved: { scale: 1.78, intensity: 0.96, palette: ["#ffffff", "#e6fbff", "#6fd8ff", "#2a4fd0"], ribbonWidth: 11, trailLength: 20, vfxFlags: ["evolvedCataclysm"], particleBudget: 56, additiveBudget: 30 },
      },
    },
    {
      id: "ice_ring", name: "FROSTBITE RING", kind: "orbital", tags: ["orbital", "ice"],
      levels: [
        { damage: 2, cooldown: 0.45, reach: 74, area: 1.00, count: 2, speed: 2.70, knockback: 150 },
        { damage: 3, cooldown: 0.42, reach: 80, area: 1.12, count: 3, speed: 3.05, knockback: 160 },
        { damage: 4, cooldown: 0.39, reach: 86, area: 1.24, count: 4, speed: 3.40, knockback: 170 },
        { damage: 5, cooldown: 0.36, reach: 92, area: 1.36, count: 5, speed: 3.75, knockback: 180 },
        { damage: 6, cooldown: 0.33, reach: 98, area: 1.48, count: 6, speed: 4.10, knockback: 190 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.30, palette: ["#ffffff", "#9fe8ff", "#2f6fe0"], ribbonWidth: 5,  trailLength: 8,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.20, intensity: 0.58, palette: ["#ffffff", "#bfefff", "#3a7bff"], ribbonWidth: 8,  trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 26, additiveBudget: 14 },
        5: { scale: 1.40, intensity: 0.80, palette: ["#ffffff", "#d8f6ff", "#5a8cff"], ribbonWidth: 10, trailLength: 15, vfxFlags: ["hitSparks"], particleBudget: 38, additiveBudget: 20 },
        evolved: { scale: 1.72, intensity: 0.96, palette: ["#ffffff", "#eafcff", "#8fe6ff", "#5a4fe0"], ribbonWidth: 13, trailLength: 20, vfxFlags: ["evolvedCrown"], particleBudget: 54, additiveBudget: 28 },
      },
    },
    {
      id: "ice_nova", name: "SHATTER NOVA", kind: "nova", tags: ["nova", "ice"],
      levels: [
        // Shatter Nova: starts tight and compact at Lv 1 (reach 88), grows smoothly to Lv 5 (reach 210) and Evolved Eternal Winter (reach 255).
        { damage: 3, cooldown: 2.40, reach: 88,  area: 1.00, count: 1, knockback: 220 },
        { damage: 4, cooldown: 2.20, reach: 118, area: 1.12, count: 1, knockback: 230 },
        { damage: 5, cooldown: 2.00, reach: 148, area: 1.24, count: 1, knockback: 240 },
        { damage: 6, cooldown: 1.80, reach: 180, area: 1.36, count: 1, knockback: 250 },
        { damage: 7, cooldown: 1.60, reach: 210, area: 1.48, count: 1, knockback: 260 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.28, palette: ["#ffffff", "#9fe8ff", "#2f6fe0"], ribbonWidth: 2,  trailLength: 6,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.30, intensity: 0.56, palette: ["#ffffff", "#bfefff", "#3a7bff"], ribbonWidth: 5,  trailLength: 10, vfxFlags: ["glowLight"], particleBudget: 28, additiveBudget: 14 },
        5: { scale: 1.56, intensity: 0.80, palette: ["#ffffff", "#d8f6ff", "#5a8cff"], ribbonWidth: 8,  trailLength: 14, vfxFlags: ["shockwaveOnHit"], particleBudget: 40, additiveBudget: 22 },
        evolved: { scale: 1.80, intensity: 0.96, palette: ["#ffffff", "#eafcff", "#8fe6ff", "#3a3fc0"], ribbonWidth: 11, trailLength: 18, vfxFlags: ["evolvedWinter"], particleBudget: 56, additiveBudget: 30 },
      },
    },
  ],
  passives: [
    { id: "heart",  name: "ABSOLUTE ZERO",     maxLevel: 4, modifiers: { might: 0.08, maxHp: 2 } },
    { id: "haste",  name: "WINTER'S VEIL",     maxLevel: 4, modifiers: { haste: 0.07, moveSpeed: 0.08 } },
    { id: "magnet", name: "MIRROR RESONANCE",  maxLevel: 3, modifiers: { area: 0.08, pickupRange: 0.15 } },
  ],
  recipes: [
    { id: "boreal_cataclysm", name: "BOREAL CATACLYSM", baseWeapon: "ice_lance", requiresWeaponLevel: 5, catalystPassive: "heart",  requiresPassiveLevel: 1, evolvedStats: { damage: 14, cooldown: 0.50, speed: 640, count: 2, pierce: 6, knockback: 300, length: 72, width: 16 } },
    { id: "empress_crown",    name: "EMPRESS'S CROWN",  baseWeapon: "ice_ring",  requiresWeaponLevel: 5, catalystPassive: "haste",  requiresPassiveLevel: 1, evolvedStats: { damage: 11, cooldown: 0.25, reach: 114, area: 1.80, count: 7, speed: 5.00, knockback: 230 } },
    { id: "eternal_winter",   name: "ETERNAL WINTER",   baseWeapon: "ice_nova",  requiresWeaponLevel: 5, catalystPassive: "magnet", requiresPassiveLevel: 1, evolvedStats: { damage: 12, cooldown: 1.30, reach: 255, area: 1.85, count: 2, knockback: 320 } },
  ],
  startingWeapons: ["ice_lance"],
  startingPassives: [],
  maxWeapons: 4,
  maxPassives: 4,
  guaranteedEvolution: true,
  fallbackCard: { id: "elixir", name: "FROST ELIXIR", description: "INSTANT HEAL +5 HP" },
};
const WP_CONFIG_DRYA = {
  weapons: [
    {
      id: "thorn_whip", name: "THORN WHIP", kind: "melee", tags: ["whip", "nature"],
      levels: [
        // Thorn Whip: starts compact at Lv 1 (matching Crimson Cleave's small-to-huge progression) and scales into a massive emerald barbed vine-lash.
        { damage: 3, cooldown: 0.75, reach: 84,  area: 1.00, count: 1, pierce: 99, knockback: 255, halfArc: 0.70 },
        { damage: 4, cooldown: 0.67, reach: 116, area: 1.12, count: 1, pierce: 99, knockback: 265, halfArc: 0.92 },
        { damage: 5, cooldown: 0.59, reach: 148, area: 1.24, count: 1, pierce: 99, knockback: 275, halfArc: 1.14 },
        { damage: 6, cooldown: 0.51, reach: 180, area: 1.36, count: 1, pierce: 99, knockback: 285, halfArc: 1.36 },
        { damage: 7, cooldown: 0.43, reach: 212, area: 1.48, count: 1, pierce: 99, knockback: 295, halfArc: 1.58 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.30, palette: ["#f4ffcf", "#4dff88", "#0d7a38"], ribbonWidth: 2,  trailLength: 6,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.30, intensity: 0.58, palette: ["#f8ffc4", "#5eff92", "#149c46"], ribbonWidth: 5,  trailLength: 10, vfxFlags: ["glowLight", "doubleArc"], particleBudget: 28, additiveBudget: 14 },
        5: { scale: 1.56, intensity: 0.80, palette: ["#fff7c8", "#7aff9e", "#1ab852"], ribbonWidth: 8,  trailLength: 14, vfxFlags: ["shockwaveOnHit"], particleBudget: 40, additiveBudget: 22 },
        evolved: { scale: 1.80, intensity: 0.96, palette: ["#ffffff", "#ffe27a", "#38ff7a", "#0b5c2c"], ribbonWidth: 11, trailLength: 18, vfxFlags: ["evolvedBriar"], particleBudget: 56, additiveBudget: 30 },
      },
    },
    {
      id: "seed_pods", name: "SEED PODS", kind: "projectile", tags: ["homing", "nature"],
      levels: [
        { damage: 4, cooldown: 1.05, speed: 360, count: 1, pierce: 1, knockback: 165, burstRadius: 56 },
        { damage: 5, cooldown: 0.94, speed: 385, count: 2, pierce: 1, knockback: 175, burstRadius: 68 },
        { damage: 6, cooldown: 0.83, speed: 410, count: 3, pierce: 1, knockback: 185, burstRadius: 80 },
        { damage: 7, cooldown: 0.72, speed: 435, count: 4, pierce: 2, knockback: 195, burstRadius: 92 },
        { damage: 8, cooldown: 0.61, speed: 460, count: 5, pierce: 2, knockback: 205, burstRadius: 106 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.30, palette: ["#fff6b8", "#5aff8c", "#188f46"], ribbonWidth: 4,  trailLength: 7,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.22, intensity: 0.58, palette: ["#fff2a8", "#6eff9c", "#1ea852"], ribbonWidth: 6,  trailLength: 11, vfxFlags: ["glowLight"], particleBudget: 28, additiveBudget: 14 },
        5: { scale: 1.44, intensity: 0.80, palette: ["#ffffff", "#ffe27a", "#38ff7a"], ribbonWidth: 8,  trailLength: 15, vfxFlags: ["glowLight", "shockwaveOnHit"], particleBudget: 40, additiveBudget: 22 },
        evolved: { scale: 1.78, intensity: 0.96, palette: ["#ffffff", "#ffe880", "#4dff88", "#0f6e34"], ribbonWidth: 11, trailLength: 20, vfxFlags: ["evolvedWorldroot"], particleBudget: 56, additiveBudget: 30 },
      },
    },
    {
      id: "spore_ring", name: "SPORE RING", kind: "orbital", tags: ["orbital", "nature"],
      levels: [
        { damage: 2, cooldown: 0.45, reach: 74, area: 1.00, count: 2, speed: 2.70, knockback: 150 },
        { damage: 3, cooldown: 0.42, reach: 80, area: 1.12, count: 3, speed: 3.05, knockback: 160 },
        { damage: 4, cooldown: 0.39, reach: 86, area: 1.24, count: 4, speed: 3.40, knockback: 170 },
        { damage: 5, cooldown: 0.36, reach: 92, area: 1.36, count: 5, speed: 3.75, knockback: 180 },
        { damage: 6, cooldown: 0.33, reach: 98, area: 1.48, count: 6, speed: 4.10, knockback: 190 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.30, palette: ["#f4ffb8", "#5aff8c", "#148a40"], ribbonWidth: 5,  trailLength: 8,  vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.20, intensity: 0.58, palette: ["#fff4b8", "#74ff9e", "#1da84e"], ribbonWidth: 8,  trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 26, additiveBudget: 14 },
        5: { scale: 1.40, intensity: 0.80, palette: ["#ffffff", "#8fffad", "#24c45c"], ribbonWidth: 10, trailLength: 15, vfxFlags: ["hitSparks"], particleBudget: 38, additiveBudget: 20 },
        evolved: { scale: 1.72, intensity: 0.96, palette: ["#ffffff", "#ffe880", "#5aff8c", "#0f6e34"], ribbonWidth: 13, trailLength: 20, vfxFlags: ["evolvedCanopy"], particleBudget: 54, additiveBudget: 28 },
      },
    },
  ],
  passives: [
    { id: "heart",  name: "LIVING SAP",       maxLevel: 4, modifiers: { might: 0.08, maxHp: 2 } },
    { id: "magnet", name: "WILD GROWTH",      maxLevel: 3, modifiers: { area: 0.08, pickupRange: 0.15 } },
    { id: "haste",  name: "WINDRUNNER VINES", maxLevel: 4, modifiers: { haste: 0.07, moveSpeed: 0.08 } },
  ],
  recipes: [
    { id: "briar_cataclysm",   name: "BRIAR CATACLYSM",    baseWeapon: "thorn_whip", requiresWeaponLevel: 5, catalystPassive: "heart",  requiresPassiveLevel: 1, evolvedStats: { damage: 13, cooldown: 0.34, reach: 260, area: 1.85, count: 2, pierce: 99, knockback: 350, halfArc: 2.15 } },
    { id: "worldroot_barrage", name: "WORLD-ROOT BARRAGE", baseWeapon: "seed_pods",  requiresWeaponLevel: 5, catalystPassive: "magnet", requiresPassiveLevel: 1, evolvedStats: { damage: 12, cooldown: 0.44, speed: 520, count: 6, pierce: 3, knockback: 240, burstRadius: 136 } },
    { id: "queens_canopy",     name: "QUEEN'S CANOPY",     baseWeapon: "spore_ring", requiresWeaponLevel: 5, catalystPassive: "haste",  requiresPassiveLevel: 1, evolvedStats: { damage: 11, cooldown: 0.25, reach: 114, area: 1.80, count: 7, speed: 5.00, knockback: 230 } },
  ],
  startingWeapons: ["thorn_whip"],
  startingPassives: [],
  maxWeapons: 4,
  maxPassives: 4,
  guaranteedEvolution: true,
  fallbackCard: { id: "elixir", name: "WORLD-ROOT SAP", description: "INSTANT HEAL +5 HP" },
};
const WP_CONFIG = WP_CONFIG_CRIMSON; // legacy alias (Crimson kit)
let prog = null;
let wp = null;
function onWeaponEvolved(info) {
  const h = state && state.hero;
  if (info && info.baseWeapon === "sigil") rebuildSigils();
  if (info && info.baseWeapon === "ice_ring") rebuildIceRing();
  if (info && info.baseWeapon === "spore_ring") rebuildSporeRing();
  if (h) {
    fx.burst("goldburst", h.x, h.y - 40, { blend: "lighter" });
    fx.shockwave(h.x, h.y - 40, { startRadius: 16, endRadius: 240, lifeSec: 0.65, lineWidth: 6, colorOverLife: isDrya() ? ["#ffffff", "#ffe27a", "#38ff7a"] : ["#ffffff", "#ffd166", "#ff2a6d"], blend: "lighter" });
    juiceLight(h.x, h.y - 40, { color: isDrya() ? "#5aff8c" : "#ffd166", radius: 340, intensity: 2.0, bloom: 0.45, life: 0.85 });
    fx.shake(0.45, 0.35);
    state.popups.push({ x: h.x, y: h.y - HERO_H - 12, text: "EVOLVED: " + (info.evolvedName || (info.recipe && info.recipe.name) || info.recipeName || info.name || "WEAPON") + "!", t: 0, color: "#ffe28a" });
  }
  toasts.push("EVOLVED · " + (info.evolvedName || (info.recipe && info.recipe.name) || info.recipeName || info.name || "WEAPON") + "!");
  ev("evolve", { recipe: info.recipeId || info.id, weapon: info.baseWeapon });
}
function makeProgression() {
  prog = createProgression({ ...PROG_CONFIG, pacing: { timeScale: progTimeScale() } });
  // Weapon Progression v1: the selected Waifu's kit is bridged into Progression v1.1 via prog.use(wp.progressionPlugin()).
  const kit = state && state.runWaifu === "vespera" ? WP_CONFIG_VESPERA : (state && state.runWaifu === "drya" ? WP_CONFIG_DRYA : WP_CONFIG_CRIMSON);
  wp = createWeaponProgression({ ...kit, rng: E.rng, onEvolve: onWeaponEvolved });
  prog.use(wp.progressionPlugin());
}
function progStats() { return prog ? prog.stats() : {}; }
function syncHeroFromProg() {
  const h = state.hero;
  h.hp = prog.health.hp; h.maxHp = prog.health.maxHp;
  state.level = prog.xp.level;
  const xs = prog.xp.snapshot();
  state.xp = xs.xp; state.xpNext = Math.max(1, xs.xpToNext);
  state.pendingLevels = Math.max(0, (prog.xp.level - 1) - (wp ? wp.getStats().totalPicks : 0));
  const wb = wp ? wp.getBuildSummary() : { weapons: [], passives: [] };
  const wlv = (id) => { const w = wb.weapons.find((x) => x.id === id); return w ? w.level : 0; };
  const plv = (id) => { const p = wb.passives.find((x) => x.id === id); return p ? p.level : 0; };
  if (state.runWaifu === "vespera") {
    state.upgrades = {
      ice_lance: wlv("ice_lance") || 1,
      ice_ring: wlv("ice_ring"),
      ice_nova: wlv("ice_nova"),
      haste: plv("haste"),
      heart: plv("heart"),
      magnet: plv("magnet"),
      elixir: wp ? (wp.getStats().fallbackPicks || 0) : 0,
    };
    return;
  }
  if (state.runWaifu === "drya") {
    state.upgrades = {
      thorn_whip: wlv("thorn_whip") || 1,
      seed_pods: wlv("seed_pods"),
      spore_ring: wlv("spore_ring"),
      haste: plv("haste"),
      heart: plv("heart"),
      magnet: plv("magnet"),
      elixir: wp ? (wp.getStats().fallbackPicks || 0) : 0,
    };
    return;
  }
  state.upgrades = {
    cleave: wlv("cleave") || 1,
    sigil: wlv("sigil") || 1,
    bolt: wlv("bolt"),
    haste: plv("haste"),
    heart: plv("heart"),
    magnet: plv("magnet"),
    elixir: wp ? (wp.getStats().fallbackPicks || 0) : 0,
  };
}

// Front Door v1.5 Survivors companions: Enemy Roles v1, Swarm Density v1, Wave Choreography v1 (all on E.rng).
let roles = null;
let grid = null;
let swarm = null;
let choreo = null;
const SCARLET_TELEGRAPH_STYLE = Object.freeze({ color: "#ffc07a", width: 3.2 });
const CONCLAVE_TELEGRAPH_STYLE = Object.freeze({ color: "#ffc07a", width: 3.2 });
const BLIGHTED_TELEGRAPH_STYLE = Object.freeze({ color: "#ffc07a", width: 3.2 });
const ROLE_TO_SPRITE = { fodder: "thrall", bruiser: "warden", ranged: "hexer", dasher: "vowhunter", miniboss: "overlord" };
// Chapter II: Vespera's Glacial Cloister fields the Frostspire Conclave instead of the Scarlet Covenant (Crimson's mapping untouched).
const ROLE_TO_SPRITE_CONCLAVE = { fodder: "conclaveThrall", bruiser: "conclaveGolem", ranged: "conclaveSeer", dasher: "conclaveShardslayer", miniboss: "conclaveWarden" };
// Chapter III: Drya's Overgrown Conservatory fields the Blighted Order (Crimson & Vespera mappings untouched).
const ROLE_TO_SPRITE_BLIGHTED = { fodder: "blightedHusk", bruiser: "blightedHulk", ranged: "blightedAcolyte", dasher: "blightedStalker", miniboss: "blightedAlchemist" };
function spriteForRole(roleId) {
  if (isVespera()) return ROLE_TO_SPRITE_CONCLAVE[roleId] || "conclaveThrall";
  if (isDrya()) return ROLE_TO_SPRITE_BLIGHTED[roleId] || "blightedHusk";
  return ROLE_TO_SPRITE[roleId] || "thrall";
}
function makeSurvivorsDirectors() {
  roles = createRoleController({ rng: E.rng });
  grid = createSpatialGrid({ cell: 64 });
  swarm = createSwarmDirector({ rng: E.rng });
  const sched = fastMode ? DEFAULT_BEAT_SCHEDULE.map((b) => ({ ...b, atSec: b.atSec / progTimeScale() })) : DEFAULT_BEAT_SCHEDULE;
  const cdOpts = fastMode ? { globalCooldownSec: 3, patternCooldowns: { "pack-burst": 4, encirclement: 6, stampede: 5 } } : {};
  choreo = createChoreographyDirector(Object.assign({
    rng: E.rng,
    viewport: { x: viewX(), y: viewY(), width: VIEW_W, height: VIEW_H },
    beatSchedule: sched,
  }, cdOpts));
}

// Elite beats (rings 3-5) spawn a mini-boss; the Boss Gate beat (9:30 design time) spawns the final boss.
const ELITE_SPECS = [
  { id: "inquisitor", name: "ARCH-INQUISITOR", hp: 70, speed: 66, xp: 5, sprite: "overlord", w: 104, h: 140, r: 36, isFinal: false },
  { id: "highwarden", name: "SANCTUM HIGH WARDEN", hp: 110, speed: 58, xp: 5, sprite: "overlord", w: 110, h: 148, r: 38, isFinal: false },
  { id: "inquisitorprime", name: "INQUISITOR PRIME", hp: 150, speed: 74, xp: 10, sprite: "overlord", w: 116, h: 156, r: 40, isFinal: false },
];
const FINAL_BOSS = { id: "matriarch", name: "THE CRIMSON MATRIARCH", hp: 420, speed: 68, xp: 0, sprite: "matriarch", w: 92, h: 176, r: 40, isFinal: true };
// Chapter II elites (Rings 3-5) and Ring 6 boss: same hp / speed / xp / hitbox pacing, Conclave art and names.
const ELITE_SPECS_CONCLAVE = [
  { id: "cryowarden", name: "HIGH CRYO-WARDEN", hp: 70, speed: 66, xp: 5, sprite: "conclaveWarden", w: 87, h: 140, r: 36, isFinal: false },
  { id: "cryowarden", name: "HIGH CRYO-WARDEN", hp: 110, speed: 58, xp: 5, sprite: "conclaveWarden", w: 92, h: 148, r: 38, isFinal: false },
  { id: "cryowarden", name: "HIGH CRYO-WARDEN", hp: 150, speed: 74, xp: 10, sprite: "conclaveWarden", w: 97, h: 156, r: 40, isFinal: false },
];
const FINAL_BOSS_CONCLAVE = { id: "mirrorqueen", name: "THE MIRROR QUEEN", hp: 420, speed: 68, xp: 0, sprite: "mirrorQueen", w: 88, h: 180, r: 40, isFinal: true };
// Chapter III elites (Rings 3-5) and Ring 6 boss: same hp / speed / xp / hitbox pacing, Blighted Order art and names.
const ELITE_SPECS_BLIGHTED = [
  { id: "rotalchemist", name: "HIGH ROT-ALCHEMIST", hp: 70, speed: 66, xp: 5, sprite: "blightedAlchemist", w: 100, h: 140, r: 36, isFinal: false },
  { id: "rotalchemist", name: "HIGH ROT-ALCHEMIST", hp: 110, speed: 58, xp: 5, sprite: "blightedAlchemist", w: 105, h: 148, r: 38, isFinal: false },
  { id: "rotalchemist", name: "HIGH ROT-ALCHEMIST", hp: 150, speed: 74, xp: 10, sprite: "blightedAlchemist", w: 111, h: 156, r: 40, isFinal: false },
];
const FINAL_BOSS_BLIGHTED = { id: "rotmother", name: "THE ROT-MOTHER", hp: 420, speed: 68, xp: 0, sprite: "rotMother", w: 118, h: 180, r: 40, isFinal: true };
function eliteSpecs() { return isVespera() ? ELITE_SPECS_CONCLAVE : (isDrya() ? ELITE_SPECS_BLIGHTED : ELITE_SPECS); }
function finalBossSpec() { return isVespera() ? FINAL_BOSS_CONCLAVE : (isDrya() ? FINAL_BOSS_BLIGHTED : FINAL_BOSS); }

const UPGRADES = [
  { id: "cleave", name: "CRIMSON CLEAVE", max: 5, kind: "weapon", icon: "slash",
    desc: (lv) => "+1 DMG, WIDER ARC · LV " + (lv + 1) },
  { id: "sigil", name: "BLOOD SIGIL", max: 5, kind: "weapon", icon: "sigil",
    desc: (lv) => "+1 ORBIT SIGIL · +1 DMG · LV " + (lv + 1) },
  { id: "bolt", name: "SCARLET BOLT", max: 4, kind: "weapon", icon: "bolt",
    desc: (lv) => lv === 0 ? "NEW: FIRES CRIMSON LANCES (4 DMG)" : (lv === 1 || lv === 3 ? "+1 BOLT & +1 DMG · LV " + (lv + 1) : "+1 DMG & FASTER FIRE · LV " + (lv + 1)) },
  { id: "haste", name: "FLEET HEELS", max: 4, kind: "passive", icon: "aura",
    desc: (lv) => "+8% MOVE SPEED · LV " + (lv + 1) },
  { id: "heart", name: "CRIMSON VITALITY", max: 4, kind: "passive", icon: "heal",
    desc: (lv) => "+2 MAX HP & HEAL 2 · LV " + (lv + 1) },
  { id: "magnet", name: "SOUL MAGNET", max: 3, kind: "passive", icon: "gemGold",
    desc: (lv) => "+15% GEM PULL RANGE · LV " + (lv + 1) },
  { id: "elixir", name: "BLOOD ELIXIR", max: 99, kind: "heal", icon: "heal",
    desc: () => "HEAL 5 HP NOW" },
];
const UPGRADE_BY_ID = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));

const CARD_W = 248, CARD_H = 318, CARD_GAP = 26, CARD_Y = 118;
const CARD_ART = { cleave: "cardCleave", sigil: "cardSigil", bolt: "cardBolt", haste: "cardHaste", heart: "cardHeart", magnet: "cardMagnet", elixir: "cardElixir", sanguine_nova: "cardEvoNova", covenant_halo: "cardEvoHalo", crimson_barrage: "cardEvoBarrage",
  ice_lance: "cardIceLance", ice_ring: "cardIceRing", ice_nova: "cardIceNova",
  boreal_cataclysm: "cardEvoCataclysm", empress_crown: "cardEvoCrown", eternal_winter: "cardEvoWinter",
  thorn_whip: "cardNatureWhip", seed_pods: "cardNatureSeeds", spore_ring: "cardNatureSpores",
  briar_cataclysm: "cardEvoBriar", worldroot_barrage: "cardEvoWorldroot", queens_canopy: "cardEvoCanopy" };
const CARD_ART_W = 232, CARD_ART_H = 174;
// Animated card strips: 12 unique frames of 288x216. Ping-pong 0..11,10..1 (22 steps) at 12 FPS.
// Visual only: a render-only counter advanced once per drawn frame (never read by the simulation), so determinism is unchanged.
const CARD_STRIP_FW = 288, CARD_STRIP_FH = 216, CARD_STRIP_N = 12;
const CARD_RENDERS_PER_STEP = 5; // ~60 rendered frames per second / 12 animation steps per second
const CARD_PINGPONG_LEN = CARD_STRIP_N * 2 - 2;
let cardRenderCount = 0;
function cardAnimFrame() {
  const step = Math.floor(cardRenderCount / CARD_RENDERS_PER_STEP) % CARD_PINGPONG_LEN;
  return step < CARD_STRIP_N ? step : CARD_PINGPONG_LEN - step;
}
function cardRect(i) {
  const total = CARD_W * 3 + CARD_GAP * 2;
  const x0 = (VIEW_W - total) / 2;
  return { x: x0 + i * (CARD_W + CARD_GAP), y: CARD_Y, w: CARD_W, h: CARD_H };
}

function boxSprite(o, w, h, feet) {
  o.bounds = () => feet ? { x: o.x - w / 2, y: o.y - h, w, h } : { x: o.x - w / 2, y: o.y - h / 2, w, h };
  return o;
}

const WAVE_BASE_INTERVAL = 2.4; // ring 0 spawnIntervalSec; pacing interval is applied by scaling the spawner's dt
function makeWaves() {
  const dm = isCrimsonDungeon() ? state.dungeonMap : null;
  const bnd = dm ? { x: 80, y: 80, w: dm.width - 160, h: dm.height - 160 } : { x: BORDER, y: BORDER, w: WORLD_W - 2 * BORDER, h: WORLD_H - 2 * BORDER };
  return waveSpawner({
    seed: SEED + 11,
    viewport: { w: VIEW_W, h: VIEW_H },
    margin: 60,
    bounds: bnd,
    maxActive: ENEMY_CAP,
    waves: [
      { start: 0.6, burstInterval: WAVE_BASE_INTERVAL, burst: 1, weights: { imp: 5, shambler: 3, wisp: 2.5, crawler: 2.5, gourd: 2.5 } },
    ],
  });
}

function simpDmgMul() { return (state && state.activeSimp && state.activeSimp.type.id === "fury") ? 1.3 : 1; }
function simpAtkSpdMul() { return (state && state.activeSimp && state.activeSimp.type.id === "haste") ? 1.2 : 1; }
function cleaveStats() {
  const st = wp.getWeaponStats("cleave");
  const fxCfg = wp.toEffectsConfig("cleave");
  return {
    every: st.cooldown / simpAtkSpdMul(),
    dmg: Math.max(1, Math.round(st.damage * simpDmgMul())),
    reach: st.reach,
    half: st.halfArc || 1.2,
    life: 0.2,
    knock: st.knockback || 260,
    count: st.count || 1,
    fx: fxCfg,
  };
}
function sigilStats() {
  const st = wp.getWeaponStats("sigil");
  const fxCfg = wp.toEffectsConfig("sigil");
  return {
    count: Math.max(1, Math.round(st.count)),
    radius: st.reach || 74,
    spin: (st.speed || 2.7) * simpAtkSpdMul(),
    dmg: Math.max(1, Math.round(st.damage)),
    r: Math.round(17 * Math.min(1.38, fxCfg.sizeScale)),
    cooldown: st.cooldown,
    knock: st.knockback || 150,
    fx: fxCfg,
  };
}
function boltStats() {
  if (!wp || !wp.hasWeapon("bolt")) return null;
  const st = wp.getWeaponStats("bolt");
  const fxCfg = wp.toEffectsConfig("bolt");
  return {
    every: st.cooldown / simpAtkSpdMul(),
    count: Math.max(1, Math.round(st.count)),
    dmg: Math.max(1, Math.round(st.damage)),
    speed: st.speed || 460,
    pierce: Math.max(1, Math.round(st.pierce || 1)),
    life: 1.5,
    knock: st.knockback || 180,
    fx: fxCfg,
  };
}
// ======================= Chapter II: Vespera — The Frozen Empress (Weapon Progression v1 ice kit) =======================
// Glacial Lance (projectile) -> Boreal Cataclysm, Frostbite Ring (orbital) -> Empress's Crown, Shatter Nova (nova) -> Eternal Winter.
// All visuals come from wp.toEffectsConfig(<weapon>) and are drawn with Sprite System v2.6 draw helpers + Effects System v2.
function iceLanceStats() {
  const st = wp.getWeaponStats("ice_lance");
  const fxCfg = wp.toEffectsConfig("ice_lance");
  const evolved = !!fxCfg.evolved;
  return {
    every: st.cooldown,
    count: evolved ? 2 : Math.max(1, Math.round(st.count)),
    dmg: Math.max(1, Math.round(st.damage)),
    speed: st.speed || 470,
    pierce: Math.max(1, Math.round(st.pierce || 1)),
    life: 1.6,
    knock: st.knockback || 170,
    len: (st.length || 34) * (evolved ? 1.0 : Math.min(1.25, 0.85 + fxCfg.sizeScale * 0.15)),
    wid: st.width || 6,
    evolved,
    fx: fxCfg,
  };
}
function iceRingStats() {
  if (!wp || !wp.hasWeapon("ice_ring")) return null;
  const st = wp.getWeaponStats("ice_ring");
  const fxCfg = wp.toEffectsConfig("ice_ring");
  return {
    count: Math.max(1, Math.round(st.count)),
    radius: st.reach || 74,
    spin: st.speed || 2.7,
    dmg: Math.max(1, Math.round(st.damage)),
    r: Math.round(16 * Math.min(1.4, fxCfg.sizeScale)),
    cooldown: st.cooldown,
    knock: st.knockback || 150,
    evolved: !!fxCfg.evolved,
    fx: fxCfg,
  };
}
function iceNovaStats() {
  if (!wp || !wp.hasWeapon("ice_nova")) return null;
  const st = wp.getWeaponStats("ice_nova");
  const fxCfg = wp.toEffectsConfig("ice_nova");
  return {
    every: st.cooldown,
    reach: st.reach || 88,
    dmg: Math.max(1, Math.round(st.damage)),
    knock: st.knockback || 220,
    evolved: !!fxCfg.evolved,
    fx: fxCfg,
  };
}
function rebuildIceRing() {
  for (const sg of state.sigils) { E.hits.remove(sg); lighting.remove(sg); if (sg._tid) fx.clearTrail(sg._tid); }
  state.sigils = [];
  const S = iceRingStats();
  if (!S) return;
  const h = state.hero;
  const lightCol = S.fx.colorOverLife[1] || "#8fe6ff";
  for (let i = 0; i < S.count; i++) {
    const a = (i / S.count) * Math.PI * 2;
    const sg = { kind: "iceshard", _tid: "iceshard-" + i, x: h.x + Math.cos(a) * S.radius, y: h.y - 34 + Math.sin(a) * S.radius * 0.8, spin: 0,
      behaviors: [orbit({ radius: S.radius, angularSpeed: S.spin, angle: a })] };
    boxSprite(sg, S.r * 2, S.r * 2, false);
    E.hits.add(sg, { group: "sigil" });
    lighting.add(sg, { color: lightCol, radius: Math.round(80 + S.fx.intensity * 55), intensity: 0.6 + S.fx.intensity * 0.4, bloom: 0.32 });
    state.sigils.push(sg);
  }
}
function spawnIceLance(h, ang, L, heavy) {
  const b = { kind: "lance", ice: true, heavy: !!heavy, _tid: "lance-" + (state.boltTrailSeq++), x: h.x + Math.cos(ang) * 24, y: h.y - 40 + Math.sin(ang) * 24,
    vx: Math.cos(ang) * L.speed, vy: Math.sin(ang) * L.speed, angle: ang, dmg: L.dmg, knock: L.knock, pierceLeft: L.pierce, hit: new Set(), fx: L.fx,
    len: L.len, wid: L.wid, dead: false, behaviors: [despawnAfter({ ttl: L.life })] };
  const k = heavy ? 1.45 : 1;
  boxSprite(b, Math.round(L.len * 0.8 * k), Math.round(L.wid * 2.2 * k), false);
  E.hits.add(b, { group: "bolt" });
  lighting.add(b, { color: L.fx.colorOverLife[1] || "#8fe6ff", radius: Math.round((heavy ? 95 : 60) + L.fx.intensity * 35), intensity: 0.7 + L.fx.intensity * 0.35, bloom: 0.32 });
  state.bolts.push(b);
}
function iceLanceDetonate(b, pal) {
  // Boreal Cataclysm: heavy cryo-lances detonate into crystalline shockwaves on hit
  fx.shockwave(b.x, b.y, { startRadius: 8, endRadius: 96, lifeSec: 0.36, lineWidth: 5, colorOverLife: pal, blend: "lighter" });
  fx.burst("iceshatter", b.x, b.y, { count: 12, alpha: 0.42, blend: "lighter", colorOverLife: pal });
  juiceLight(b.x, b.y, { color: pal[1] || "#bff4ff", radius: 210, intensity: 1.5, life: 0.3 });
  for (const o of grid.queryCircle(b.x, b.y, 96)) {
    if (o.dead || b.hit.has(o)) continue;
    if (dist(o.x, o.y - o.h * 0.45, b.x, b.y) > 96 + o.r) continue;
    b.hit.add(o);
    damageEnemy(o, Math.max(1, Math.round(b.dmg * 0.6)), b.x, b.y, { knock: b.knock, particles: "frostspark", sound: "hit" });
  }
}
function castIceNova(h, N, reach, dmg, delayIdx) {
  h.swingT = 0.001; h.swingDir = h.facing || 1; meshDeformerStats.swings++;
  if (isCrimsonDungeon()) {
    glacialCombatFx(h.x, h.y - 20, "frostNova");
  }
  const pal = N.fx.colorOverLife;
  const lw = Math.max(2, N.fx.ribbonWidth);
  fx.shockwave(h.x, h.y - 30, { startRadius: Math.max(10, reach * (delayIdx ? 0.42 : 0.22)), endRadius: reach, lifeSec: 0.42, lineWidth: lw, colorOverLife: pal, blend: "lighter" });
  const shards = Math.min(22, Math.round(6 + N.fx.intensity * 14));
  fx.burst("iceshatter", h.x, h.y - 30, { count: Math.min(12, shards), alpha: 0.42, blend: "lighter", colorOverLife: pal });
  juiceLight(h.x, h.y - 30, { color: pal[1] || "#9fe8ff", radius: reach * 1.3, intensity: 0.8 + N.fx.intensity * 0.6, bloom: 0.32, life: 0.3 });
  for (const e of grid.queryCircle(h.x, h.y - 30, reach + 48)) {
    if (e.dead) continue;
    if (dist(e.x, e.y - e.h * 0.45, h.x, h.y - 30) > reach + e.r) continue;
    damageEnemy(e, dmg, h.x, h.y - 30, { knock: N.knock, particles: "frostspark", sound: "hit" });
  }
}
function stepVesperaWeapons(dt) {
  const h = state.hero;
  // Frostbite Ring orbitals
  for (const sg of state.sigils) {
    sg.behaviors[0].center = { x: h.x, y: h.y - 34 };
    sg.spin += dt * 3;
  }
  stepBehaviors(state.sigils, dt, null);
  const IR = iceRingStats();
  if (IR) {
    for (const sg of state.sigils) {
      sg.y = h.y - 34 + (sg.y - (h.y - 34)) * 0.8;
      if (sg._tid) fx.trailPoint(sg._tid, sg.x, sg.y, { width: IR.fx.ribbonWidth, endWidth: 1, lifeSec: 0.22, colorOverLife: IR.fx.colorOverLife, blend: IR.fx.blend, maxPoints: IR.fx.trailLength });
    }
  }

  // Glacial Lance (starter) / Boreal Cataclysm (evolved twin heavy cryo-lances)
  const L = iceLanceStats();
  state.boltT -= dt;
  if (state.boltT <= 0) {
    const tgts = nearestEnemies(h.x, h.y - 40, 560, L.count);
    if (tgts.length > 0) {
      state.boltT += L.every;
      for (let i = 0; i < L.count; i++) {
        const tgt = tgts[i % tgts.length];
        const baseAim = Math.atan2((tgt.y - tgt.h * 0.45) - (h.y - 40), tgt.x - h.x);
        const spread = L.evolved ? (i === 0 ? -0.07 : 0.07) : (L.count > 1 ? (i - (L.count - 1) / 2) * 0.14 : 0);
        spawnIceLance(h, baseAim + spread, L, L.evolved);
      }
      h.swingT = 0.001; h.swingDir = h.facing || 1; meshDeformerStats.swings++;
      fx.burst("frostspark", h.x, h.y - 40, { count: 4, blend: "lighter" });
      if (E.audio) E.audio.play("bolt", { vol: 0.6 });
    } else {
      state.boltT = 0.15;
    }
  }
  stepBehaviors(state.bolts, dt, null);
  for (const b of state.bolts) {
    b.x += b.vx * dt; b.y += b.vy * dt;
    const bf = b.fx;
    if (!b.dead && b._tid) fx.trailPoint(b._tid, b.x - Math.cos(b.angle) * b.len * 0.4, b.y - Math.sin(b.angle) * b.len * 0.4, { width: (bf ? bf.ribbonWidth : 4) * (b.heavy ? 1.4 : 1), endWidth: 1, lifeSec: 0.2, colorOverLife: bf ? bf.colorOverLife : ["#ffffff", "#8fe6ff", "#2f6fe0"], blend: bf ? bf.blend : "lighter", maxPoints: bf ? bf.trailLength : 10 });
  }

  // Shatter Nova / Eternal Winter (chained concentric double glacial shockwaves)
  const N = iceNovaStats();
  if (N) {
    state.novaT -= dt;
    if (state.novaT <= 0) {
      state.novaT += N.every;
      castIceNova(h, N, N.reach, N.dmg, 0);
      if (N.evolved) state.novaChainT = 0.22;
      if (E.audio) E.audio.play("sigil", { vol: 0.6 });
    }
  }
  if (state.novaChainT > 0) {
    state.novaChainT -= dt;
    if (state.novaChainT <= 0 && N) castIceNova(h, N, N.reach * 0.78, Math.max(1, Math.round(N.dmg * 0.7)), 1);
  }

  // hit-check overlaps
  const lanceHits = [], shardHits = [], contactHits = [];
  E.hits.update(dt);
  for (const b of state.bolts) {
    if (b.dead) continue;
    for (const e of grid.queryCircle(b.x, b.y, 56)) {
      if (e.dead) continue;
      if (E.hits.overlaps(b, e)) { lanceHits.push([b, e]); break; }
    }
  }
  if (IR) for (const sg of state.sigils) for (const e of grid.queryCircle(sg.x, sg.y, IR.r + 48)) {
    if (e.dead || e.sigilCd.has(sg)) continue;
    if (E.hits.overlaps(sg, e)) shardHits.push([sg, e]);
  }
  for (const e of state.enemies) if (!e.dead && E.hits.overlaps(h, e)) contactHits.push(e);

  for (const [b, e] of lanceHits) {
    if (b.dead || e.dead || b.hit.has(e)) continue;
    b.hit.add(e);
    const bf = b.fx;
    const pal = bf ? bf.colorOverLife : ["#ffffff", "#8fe6ff", "#2f6fe0"];
    damageEnemy(e, b.dmg, b.x - b.vx * 0.05, b.y - b.vy * 0.05, { knock: b.knock, particles: "frostspark", sound: "hit" });
    glacialCombatFx(b.x, b.y, b.heavy ? "frostDetonate" : "frostLance");
    fx.burst("frostspark", b.x, b.y, { angle: b.angle + Math.PI, spread: 1.1, colorOverLife: pal, blend: "lighter" });
    if (b.heavy) {
      iceLanceDetonate(b, pal);
    } else if (bf && (bf.vfxFlags.includes("shockwaveOnHit") || bf.intensity >= 0.75)) {
      fx.shockwave(b.x, b.y, { startRadius: 5, endRadius: 44, lifeSec: 0.26, lineWidth: 3, colorOverLife: pal, blend: "lighter" });
    }
    juiceLight(b.x, b.y, { color: pal[1] || "#8fe6ff", radius: b.heavy ? 170 : 120, intensity: 1.2, life: 0.24 });
    b.pierceLeft = (b.pierceLeft || 1) - 1;
    if (b.pierceLeft <= 0) {
      b.dead = true;
      lighting.remove(b);
      if (b._tid) fx.clearTrail(b._tid);
    }
  }
  if (IR) for (const [sg, e] of shardHits) {
    if (e.dead || e.sigilCd.has(sg)) continue;
    e.sigilCd.set(sg, IR.cooldown);
    damageEnemy(e, IR.dmg, sg.x, sg.y, { knock: IR.knock, particles: "frostspark", sound: "sigil" });
    glacialCombatFx(sg.x, sg.y, "frostShard");
    juiceLight(sg.x, sg.y, { color: IR.fx.colorOverLife[1] || "#8fe6ff", radius: IR.evolved ? 150 : 110, intensity: 1.1, life: 0.22 });
    if (IR.evolved) fx.burst("frostspark", sg.x, sg.y, { count: 4, blend: "lighter", colorOverLife: IR.fx.colorOverLife });
  }
  for (const e of contactHits) hurtHero(e);

  for (let i = state.bolts.length - 1; i >= 0; i--) if (state.bolts[i].dead) { E.hits.remove(state.bolts[i]); lighting.remove(state.bolts[i]); if (state.bolts[i]._tid) fx.clearTrail(state.bolts[i]._tid); state.bolts.splice(i, 1); }
}

function drawIceShards(behind) {
  const h = state.hero;
  const IR = iceRingStats();
  if (!IR) return;
  const pal = IR.fx.colorOverLife;
  const sc = Math.min(1.45, IR.fx.sizeScale) * (IR.evolved ? 1.15 : 1);
  for (const sg of state.sigils) {
    const isBehind = sg.y < h.y - 34;
    if (isBehind !== behind) continue;
    withTransform(ctx, sg.x, sg.y, sg.spin * 0.6, 1, 1, () => {
      // crystal ice mirror / frost shard: outer glow diamond, sapphire body, frost-silver core
      withTransform(ctx, 0, 0, Math.PI / 4, 1, 1, () => {
        drawRect(ctx, -13 * sc, -13 * sc, 26 * sc, 26 * sc, pal[2] || "#2f6fe0", 0.35 + IR.fx.intensity * 0.2);
        drawRect(ctx, -10 * sc, -10 * sc, 20 * sc, 20 * sc, pal[1] || "#9fe8ff", 0.9);
        drawRect(ctx, -5.5 * sc, -5.5 * sc, 11 * sc, 11 * sc, "#ffffff", 0.92);
      });
      drawStrokeRect(ctx, -10 * sc, -10 * sc, 20 * sc, 20 * sc, { color: IR.evolved ? "#eafcff" : "#d8f6ff", width: IR.evolved ? 2 : 1.2, alpha: 0.85 });
    });
  }
}
function drawIceLances() {
  for (const b of state.bolts) {
    if (!b.ice) continue;
    const pal = (b.fx && b.fx.colorOverLife) || ["#ffffff", "#8fe6ff", "#2f6fe0"];
    const k = b.heavy ? 1.45 : 1;
    const len = b.len * k, wid = b.wid * k;
    withTransform(ctx, b.x, b.y, b.angle, 1, 1, () => {
      // outer sapphire glow, cyan body, white frost core, pointed tip
      drawRect(ctx, -len * 0.5, -wid * 0.95, len * 0.86, wid * 1.9, pal[2] || "#2f6fe0", 0.45);
      drawRect(ctx, -len * 0.5, -wid * 0.5, len * 0.86, wid, pal[1] || "#8fe6ff", 0.95);
      drawRect(ctx, -len * 0.45, -wid * 0.18, len * 0.8, Math.max(1.5, wid * 0.36), "#ffffff", 0.95);
      withTransform(ctx, len * 0.36, 0, Math.PI / 4, 1, 1, () => {
        drawRect(ctx, -wid * 0.72, -wid * 0.72, wid * 1.44, wid * 1.44, pal[1] || "#8fe6ff", 0.95);
        drawRect(ctx, -wid * 0.34, -wid * 0.34, wid * 0.68, wid * 0.68, "#ffffff", 0.95);
      });
      withTransform(ctx, -len * 0.5, 0, Math.PI / 4, 1, 1, () => {
        drawRect(ctx, -wid * 0.55, -wid * 0.55, wid * 1.1, wid * 1.1, pal[2] || "#2f6fe0", 0.85);
      });
    });
  }
}

// ======================= Chapter III: Drya — The Briar Queen (Weapon Progression v1 nature kit) =======================
// Thorn Whip (melee) -> Briar Cataclysm, Seed Pods (homing explosive) -> World-Root Barrage, Spore Ring (orbital) -> Queen's Canopy.
function thornWhipStats() {
  const st = wp.getWeaponStats("thorn_whip");
  const fxCfg = wp.toEffectsConfig("thorn_whip");
  return {
    every: st.cooldown,
    dmg: Math.max(1, Math.round(st.damage)),
    reach: st.reach,
    half: st.halfArc || 0.70,
    life: 0.22,
    knock: st.knockback || 255,
    count: st.count || 1,
    evolved: !!fxCfg.evolved,
    fx: fxCfg,
  };
}
function seedPodsStats() {
  if (!wp || !wp.hasWeapon("seed_pods")) return null;
  const st = wp.getWeaponStats("seed_pods");
  const fxCfg = wp.toEffectsConfig("seed_pods");
  return {
    every: st.cooldown,
    count: Math.max(1, Math.round(st.count)),
    dmg: Math.max(1, Math.round(st.damage)),
    speed: st.speed || 360,
    pierce: Math.max(1, Math.round(st.pierce || 1)),
    burstRadius: st.burstRadius || 56,
    life: 1.9,
    knock: st.knockback || 165,
    evolved: !!fxCfg.evolved,
    fx: fxCfg,
  };
}
function sporeRingStats() {
  if (!wp || !wp.hasWeapon("spore_ring")) return null;
  const st = wp.getWeaponStats("spore_ring");
  const fxCfg = wp.toEffectsConfig("spore_ring");
  return {
    count: Math.max(1, Math.round(st.count)),
    radius: st.reach || 74,
    spin: st.speed || 2.7,
    dmg: Math.max(1, Math.round(st.damage)),
    r: Math.round(16 * Math.min(1.42, fxCfg.sizeScale)),
    cooldown: st.cooldown,
    knock: st.knockback || 150,
    evolved: !!fxCfg.evolved,
    fx: fxCfg,
  };
}
function rebuildSporeRing() {
  for (const sg of state.sigils) { E.hits.remove(sg); lighting.remove(sg); if (sg._tid) fx.clearTrail(sg._tid); }
  state.sigils = [];
  const SR = sporeRingStats();
  if (!SR) return;
  const h = state.hero;
  const lightCol = SR.fx.colorOverLife[1] || "#5aff8c";
  for (let i = 0; i < SR.count; i++) {
    const a = (i / SR.count) * Math.PI * 2;
    const sg = { kind: "spore", _tid: "spore-" + i, x: h.x + Math.cos(a) * SR.radius, y: h.y - 34 + Math.sin(a) * SR.radius * 0.8, spin: 0,
      behaviors: [orbit({ radius: SR.radius, angularSpeed: SR.spin, angle: a })] };
    boxSprite(sg, SR.r * 2, SR.r * 2, false);
    E.hits.add(sg, { group: "sigil" });
    lighting.add(sg, { color: lightCol, radius: Math.round(80 + SR.fx.intensity * 55), intensity: 0.65 + SR.fx.intensity * 0.4, bloom: 0.34 });
    state.sigils.push(sg);
  }
}
function explodeSeedPod(b) {
  const pal = (b.fx && b.fx.colorOverLife) || ["#fff6b8", "#5aff8c", "#188f46"];
  const br = b.burstRadius || 56;
  fx.shockwave(b.x, b.y, { startRadius: 8, endRadius: br, lifeSec: 0.30, lineWidth: b.evolved ? 5 : 3.2, colorOverLife: pal, blend: "lighter" });
  fx.burst("sporeburst", b.x, b.y, { count: b.evolved ? 12 : 8, alpha: 0.42, blend: "lighter", colorOverLife: pal });
  juiceLight(b.x, b.y, { color: pal[1] || "#5aff8c", radius: br * 1.45, intensity: b.evolved ? 1.2 : 0.85, bloom: 0.32, life: 0.22 });
  for (const o of grid.queryCircle(b.x, b.y, br + 36)) {
    if (o.dead || b.hit.has(o)) continue;
    if (dist(o.x, o.y - o.h * 0.45, b.x, b.y) > br + o.r) continue;
    b.hit.add(o);
    damageEnemy(o, Math.max(1, Math.round(b.dmg * (b.evolved ? 0.85 : 0.65))), b.x, b.y, { knock: b.knock * 0.7, particles: "thornspark", sound: "hit" });
  }
}
function stepDryaWeapons(dt) {
  const h = state.hero;
  for (const sg of state.sigils) {
    sg.behaviors[0].center = { x: h.x, y: h.y - 34 };
    sg.spin += dt * 3.2;
  }
  stepBehaviors(state.sigils, dt, null);
  const SR = sporeRingStats();
  if (SR) {
    for (const sg of state.sigils) {
      sg.y = h.y - 34 + (sg.y - (h.y - 34)) * 0.8;
      if (sg._tid) fx.trailPoint(sg._tid, sg.x, sg.y, { width: SR.fx.ribbonWidth, endWidth: 1, lifeSec: 0.22, colorOverLife: SR.fx.colorOverLife, blend: SR.fx.blend, maxPoints: SR.fx.trailLength });
    }
  }

  // Weapon 1: Thorn Whip (starter) -> Briar Cataclysm
  const TW = thornWhipStats();
  state.cleaveT -= dt;
  if (state.cleaveT <= 0) {
    state.cleaveT += TW.every;
    const tgts = nearestEnemies(h.x, h.y - 40, 440, 1);
    const tgt = tgts[0] || null;
    let aim;
    if (tgt) { aim = Math.atan2((tgt.y - tgt.h * 0.45) - (h.y - 40), tgt.x - h.x); h.facing = tgt.x < h.x ? -1 : 1; }
    else aim = h.facing < 0 ? Math.PI : 0;
    state.cleaveAim = aim;
    const wf = TW.fx;
    const swingCount = wf.vfxFlags.includes("doubleArc") || wf.vfxFlags.includes("evolvedBriar") ? 2 : 1;
    for (let si = 0; si < swingCount; si++) {
      const sAim = si === 0 ? aim : aim + Math.PI;
      const hx = h.x + Math.cos(sAim) * 50, hy = h.y - 40 + Math.sin(sAim) * 50;
      const slash = { kind: "slash", nature: true, evolved: TW.evolved, x: hx, y: hy, aim: sAim, t: 0, life: TW.life, reach: TW.reach, half: TW.half, dmg: TW.dmg, knock: TW.knock, fx: wf, hit: new Set(), flip: Math.cos(sAim) < 0, behaviors: [despawnAfter({ ttl: TW.life })] };
      boxSprite(slash, TW.reach * 1.6, TW.reach * 1.6, false);
      state.slashes.push(slash);
      E.hits.add(slash, { group: "slash" });
      fx.slash(h.x, h.y - 40, { angle: sAim, sweep: TW.half * 2, radius: TW.reach * 0.96, thickness: Math.round(3 + wf.ribbonWidth * 1.9), lifeSec: TW.life, colorOverLife: wf.colorOverLife, blend: wf.blend });
      fx.burst("thornspark", hx, hy, { count: Math.min(12, Math.round(6 + wf.intensity * 6)), alpha: 0.42, angle: sAim, spread: TW.half * 1.2, colorOverLife: wf.colorOverLife, blend: wf.blend });
    }
    if (wf.vfxFlags.includes("evolvedBriar")) {
      fx.shockwave(h.x, h.y - 40, { startRadius: TW.reach * 0.30, endRadius: TW.reach * 1.15, lifeSec: 0.34, lineWidth: 5.5, colorOverLife: wf.colorOverLife, blend: "lighter" });
    }
    const hx0 = h.x + Math.cos(aim) * 50, hy0 = h.y - 40 + Math.sin(aim) * 50;
    juiceLight(hx0, hy0, { color: wf.colorOverLife[1] || "#4dff88", radius: TW.reach * (1.55 + wf.intensity * 0.35), intensity: 0.95 + wf.intensity * 0.55, bloom: 0.36, life: 0.26 });
    if (E.audio) E.audio.play("slash", { vol: 0.7 });
  }
  stepBehaviors(state.slashes, dt, null);
  for (const sl of state.slashes) {
    sl.t += dt;
    const p = clamp(sl.t / sl.life, 0, 1);
    sl.sweep = sl.aim + (p - 0.5) * 0.95 * (sl.flip ? -1 : 1);
  }

  // Weapon 2: Seed Pods (homing explosive botanical volleys) -> World-Root Barrage
  const SP = seedPodsStats();
  if (SP) {
    state.boltT -= dt;
    if (state.boltT <= 0) {
      const tgts = nearestEnemies(h.x, h.y - 40, 580, SP.count);
      if (tgts.length > 0) {
        state.boltT += SP.every;
        for (let i = 0; i < SP.count; i++) {
          const tgt = tgts[i % tgts.length];
          const baseAim = Math.atan2((tgt.y - tgt.h * 0.45) - (h.y - 40), tgt.x - h.x);
          const spread = SP.count > 1 ? (i - (SP.count - 1) / 2) * 0.22 : 0;
          const ang = baseAim + spread;
          const b = { kind: "seedpod", nature: true, evolved: SP.evolved, _tid: "seed-" + (state.boltTrailSeq++), x: h.x + Math.cos(ang) * 24, y: h.y - 40 + Math.sin(ang) * 24, vx: Math.cos(ang) * SP.speed, vy: Math.sin(ang) * SP.speed, speed: SP.speed, angle: ang, dmg: SP.dmg, knock: SP.knock, burstRadius: SP.burstRadius, pierceLeft: SP.pierce, hit: new Set(), fx: SP.fx, dead: false, behaviors: [despawnAfter({ ttl: SP.life })] };
          boxSprite(b, Math.round(22 * Math.min(1.45, SP.fx.sizeScale)), Math.round(22 * Math.min(1.45, SP.fx.sizeScale)), false);
          E.hits.add(b, { group: "bolt" });
          lighting.add(b, { color: SP.fx.colorOverLife[1] || "#5aff8c", radius: Math.round(70 + SP.fx.intensity * 35), intensity: 0.78 + SP.fx.intensity * 0.35, bloom: 0.32 });
          state.bolts.push(b);
        }
        fx.burst("thornspark", h.x, h.y - 40, { count: 4, blend: "lighter" });
        if (E.audio) E.audio.play("bolt", { vol: 0.6 });
      } else {
        state.boltT = 0.15;
      }
    }
  }
  stepBehaviors(state.bolts, dt, null);
  for (const b of state.bolts) {
    if (!b.dead && b.nature) {
      const near = nearestEnemies(b.x, b.y, 260, 1)[0];
      if (near && !b.hit.has(near)) {
        const want = Math.atan2((near.y - near.h * 0.45) - b.y, near.x - b.x);
        const diff = Math.atan2(Math.sin(want - b.angle), Math.cos(want - b.angle));
        const turn = (b.evolved ? 6.5 : 4.8) * dt;
        b.angle += clamp(diff, -turn, turn);
        b.vx = Math.cos(b.angle) * b.speed;
        b.vy = Math.sin(b.angle) * b.speed;
      }
    }
    b.x += b.vx * dt; b.y += b.vy * dt;
    const bf = b.fx;
    if (!b.dead && b._tid) fx.trailPoint(b._tid, b.x, b.y, { width: bf ? bf.ribbonWidth : 6, endWidth: 1, lifeSec: 0.22, colorOverLife: bf ? bf.colorOverLife : ["#fff6b8", "#5aff8c", "#188f46"], blend: bf ? bf.blend : "lighter", maxPoints: bf ? bf.trailLength : 10 });
  }

  const slashHits = [], sigilHits = [], boltHits = [], contactHits = [];
  E.hits.update(dt);
  for (const sl of state.slashes) {
    for (const e of grid.queryCircle(h.x, h.y - 40, sl.reach + 48)) {
      if (e.dead || sl.hit.has(e)) continue;
      if (!E.hits.overlaps(sl, e)) continue;
      const dx = e.x - h.x, dy = (e.y - e.h * 0.45) - (h.y - 40);
      const d = Math.hypot(dx, dy);
      let da = Math.atan2(dy, dx) - sl.aim;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      if (d <= sl.reach + e.r && Math.abs(da) <= sl.half) slashHits.push([sl, e]);
    }
  }
  if (SR) for (const sg of state.sigils) for (const e of grid.queryCircle(sg.x, sg.y, SR.r + 48)) {
    if (e.dead || e.sigilCd.has(sg)) continue;
    if (E.hits.overlaps(sg, e)) sigilHits.push([sg, e]);
  }
  for (const b of state.bolts) {
    if (b.dead) continue;
    for (const e of grid.queryCircle(b.x, b.y, 56)) {
      if (e.dead || b.hit.has(e)) continue;
      if (E.hits.overlaps(b, e)) { boltHits.push([b, e]); break; }
    }
  }
  for (const e of grid.queryCircle(h.x, h.y - 24, 96)) {
    if (e.dead) continue;
    if (E.hits.overlaps(h, e)) contactHits.push([h, e]);
  }
  for (const [sl, e] of slashHits) {
    if (e.dead || sl.hit.has(e)) continue;
    sl.hit.add(e);
    damageEnemy(e, sl.dmg, h.x, h.y - 40, { knock: sl.knock, particles: "thornspark", sound: "hit" });
    if (sl.fx && sl.fx.vfxFlags.includes("shockwaveOnHit")) {
      fx.shockwave(e.x, e.y - e.h * 0.45, { startRadius: 8, endRadius: 56, lifeSec: 0.22, lineWidth: 2.5, colorOverLife: sl.fx.colorOverLife, blend: "lighter" });
    }
  }
  if (SR) for (const [sg, e] of sigilHits) {
    if (e.dead || e.sigilCd.has(sg)) continue;
    e.sigilCd.set(sg, SR.cooldown);
    damageEnemy(e, SR.dmg, sg.x, sg.y, { knock: SR.knock, particles: "thornspark", sound: "sigil" });
  }
  for (const [b, e] of boltHits) {
    if (e.dead || b.dead || b.hit.has(e)) continue;
    b.hit.add(e);
    damageEnemy(e, b.dmg, b.x, b.y, { knock: b.knock, particles: "sporeburst", sound: "hit" });
    explodeSeedPod(b);
    b.pierceLeft -= 1;
    if (b.pierceLeft <= 0) b.dead = true;
  }
  for (const [hh, e] of contactHits) {
    if (e.dead) continue;
    hurtHero(e);
  }
  for (let i = state.slashes.length - 1; i >= 0; i--) {
    if (state.slashes[i].dead) { E.hits.remove(state.slashes[i]); state.slashes.splice(i, 1); }
  }
  for (let i = state.bolts.length - 1; i >= 0; i--) {
    const b = state.bolts[i];
    if (b.dead || b.x < BORDER || b.x > WORLD_W - BORDER || b.y < BORDER || b.y > WORLD_H - BORDER) {
      if (b._tid) fx.clearTrail(b._tid);
      E.hits.remove(b); lighting.remove(b); state.bolts.splice(i, 1);
    }
  }
}
function drawSporeRing(behind) {
  const h = state.hero;
  const SR = sporeRingStats();
  if (!SR) return;
  const pal = SR.fx.colorOverLife;
  const sc = Math.min(1.45, SR.fx.sizeScale) * (SR.evolved ? 1.18 : 1);
  for (const sg of state.sigils) {
    const isBehind = sg.y < h.y - 34;
    if (isBehind !== behind) continue;
    withTransform(ctx, sg.x, sg.y, sg.spin * 0.7, 1, 1, () => {
      drawEllipseStroke(ctx, 0, 0, 14 * sc, 14 * sc, { color: pal[1] || "#5aff8c", width: SR.evolved ? 2.4 : 1.5, alpha: 0.78 });
      withTransform(ctx, 0, 0, Math.PI / 4, 1, 1, () => {
        drawRect(ctx, -11 * sc, -11 * sc, 22 * sc, 22 * sc, pal[2] || "#148a40", 0.42 + SR.fx.intensity * 0.22);
        drawRect(ctx, -8.5 * sc, -8.5 * sc, 17 * sc, 17 * sc, pal[1] || "#5aff8c", 0.92);
      });
      drawRect(ctx, -9 * sc, -3.5 * sc, 18 * sc, 7 * sc, pal[0] || "#f4ffb8", 0.85);
      drawRect(ctx, -3.5 * sc, -9 * sc, 7 * sc, 18 * sc, pal[0] || "#f4ffb8", 0.85);
      drawRect(ctx, -4.5 * sc, -4.5 * sc, 9 * sc, 9 * sc, SR.evolved ? "#ffe880" : "#ffffff", 0.96);
    });
  }
}
function drawSeedPods() {
  for (const b of state.bolts) {
    if (!b.nature) continue;
    const pal = (b.fx && b.fx.colorOverLife) || ["#fff6b8", "#5aff8c", "#188f46"];
    const sc = (b.fx ? Math.min(1.45, b.fx.sizeScale) : 1) * (b.evolved ? 1.25 : 1);
    withTransform(ctx, b.x, b.y, b.angle, 1, 1, () => {
      drawEllipseStroke(ctx, 0, 0, 12 * sc, 9 * sc, { color: pal[1] || "#5aff8c", width: b.evolved ? 2.6 : 1.8, alpha: 0.88 });
      withTransform(ctx, 0, 0, Math.PI / 4, 1.15, 0.85, () => {
        drawRect(ctx, -8 * sc, -8 * sc, 16 * sc, 16 * sc, pal[2] || "#188f46", 0.88);
        drawRect(ctx, -5.5 * sc, -5.5 * sc, 11 * sc, 11 * sc, pal[1] || "#5aff8c", 0.95);
        drawRect(ctx, -3 * sc, -3 * sc, 6 * sc, 6 * sc, pal[0] || "#fff6b8", 0.98);
      });
    });
  }
}

function heroSpeed() { return HERO_SPEED_BASE * (1 + (state.upgrades.haste || 0) * 0.08) * (state && state.activeSimp && state.activeSimp.type.id === "haste" ? 1.25 : 1); }
function magnetRadius() { return 110 * (1 + (state.upgrades.magnet || 0) * 0.15) * (state && state.activeSimp && state.activeSimp.type.id === "magnet" ? 1.8 : 1); }

function rebuildSigils() {
  for (const sg of state.sigils) { E.hits.remove(sg); lighting.remove(sg); if (sg._tid) fx.clearTrail(sg._tid); }
  state.sigils = [];
  const S = sigilStats();
  const h = state.hero;
  const lightCol = S.fx.colorOverLife[1] || S.fx.color || "#ff3a5a";
  for (let i = 0; i < S.count; i++) {
    const a = (i / S.count) * Math.PI * 2;
    const sg = { kind: "sigil", _tid: "sigil-" + i, x: h.x + Math.cos(a) * S.radius, y: h.y - 34 + Math.sin(a) * S.radius * 0.8, spin: 0,
      behaviors: [orbit({ radius: S.radius, angularSpeed: S.spin, angle: a })] };
    boxSprite(sg, S.r * 2, S.r * 2, false);
    E.hits.add(sg, { group: "sigil" });
    lighting.add(sg, { color: lightCol, radius: Math.round(90 + S.fx.intensity * 45), intensity: 0.65 + S.fx.intensity * 0.35, bloom: 0.3 });
    state.sigils.push(sg);
  }
}

let nextEntityId = 1;
function makeRoleEnemy(roleId, x, y, opts) {
  const o = opts || {};
  const P = prog.pacingNow();
  const ringIdx = P.ringIndex;
  const type = o.sprite || spriteForRole(roleId, ringIdx);
  const T = ENEMY_TYPES[type] || ENEMY_TYPES.thrall;
  const roleDef = roles.registry.get(roleId);
  const stats = scaleRoleForPacing(roleDef, P);
  const id = o.id ? String(o.id) : ("e" + (nextEntityId++));
  const actor = roles.spawn(roleId, { id, x, y, stats });
  const xpVal = roleId === "fodder" ? 0 : prog.xp.gemFor(Math.max(P.xpValue, T.xp));
  const e = {
    id: actor.id,
    kind: "enemy", role: roleId, actor, type, sprite: type, isBoss: false, isFinal: false, name: T.name || roleDef.name,
    choreoPattern: o.pattern || null, fixedHeading: !!o.fixedHeading,
    x: actor.x, y: actor.y, vx: 0, vy: 0, kx: 0, ky: 0,
    hp: actor.hp, maxHp: actor.maxHp, flash: 0, bobOffset: 0,
    r: roleDef.radius || T.r, w: T.w, h: T.h,
    dmg: actor.contactDamage, iframeSec: actor.contactIframeSec,
    xp: xpVal, speed: stats.speed, facing: 1, dead: false, hurtT: 0, sigilCd: new Map(), phase: E.rng() * 6.28,
    behaviors: [hopBob({ rate: T.hop.rate, height: T.hop.height, phase: E.rng() * 6 }), flashDecay({ rate: 7 })],
  };
  boxSprite(e, T.w * 0.72, T.h * 0.8, true);
  E.hits.add(e, { group: "enemy" });
  if (E.impact) E.impact.add(e, { mass: T.mass });
  state.rolesSpawned[roleId] = (state.rolesSpawned[roleId] || 0) + 1;
  return e;
}

function spawnBoss(spec) {
  const h = state.hero;
  const a = E.rng() * Math.PI * 2;
  let bx = clamp(h.x + Math.cos(a) * 340, BORDER + 60, WORLD_W - BORDER - 60);
  let by = clamp(h.y + Math.sin(a) * 240, EDGE_TOP + 40, WORLD_H - BORDER - 60);
  if (isCrimsonDungeon()) {
    const dm = state.dungeonMap;
    const desiredX = h.x + Math.cos(a) * 360;
    const desiredY = h.y + Math.sin(a) * 260;
    const rs = dm.resolveSpawnPoint(desiredX, desiredY, { playerX: h.x, playerY: h.y, minClearance: 32, minPlayerDist: 240 });
    if (rs.ok) { bx = rs.x; by = rs.y; }
    else { bx = dm.bossDen.x; by = dm.bossDen.y; }
  }
  const P = prog.pacingNow();
  const hp = Math.max(10, Math.round(spec.hp * P.enemyHpScale * bossHpScale()));
  const bdmg = P.enemyDamage + (spec.isFinal ? 2 : 1);
  const id = "b" + (nextEntityId++);
  const actor = roles.spawn("miniboss", { id, x: bx, y: by, stats: { hp, contactDamage: bdmg, speed: spec.speed } });
  const b = {
    id: actor.id,
    kind: "enemy", role: "miniboss", actor, type: spec.id, sprite: spec.sprite, isBoss: true, isFinal: !!spec.isFinal, name: spec.name,
    choreoPattern: null, fixedHeading: false,
    x: bx, y: by, vx: 0, vy: 0, kx: 0, ky: 0, hp: actor.hp, maxHp: actor.maxHp, flash: 0, bobOffset: 0,
    r: spec.r, w: spec.w, h: spec.h, dmg: bdmg, iframeSec: actor.contactIframeSec, xp: spec.xp, speed: spec.speed, facing: 1, dead: false, hurtT: 99, sigilCd: new Map(), phase: 0, phase2: false, p2VolleyT: 1.5,
    behaviors: [hopBob({ rate: 5, height: 5 }), flashDecay({ rate: 7 })],
  };
  boxSprite(b, spec.w * 0.72, spec.h * 0.82, true);
  E.hits.add(b, { group: "enemy" });
  if (E.impact) E.impact.add(b, { mass: "boss" });
  lighting.add(b, { color: isVespera() ? (spec.isFinal ? "#9fe8ff" : "#5ad1ff") : (isDrya() ? (spec.isFinal ? "#ffe055" : "#9dff47") : (spec.isFinal ? "#ffaa33" : "#ff3355")), radius: 220, intensity: 1.15, bloom: 0.3, offset: [0, -spec.h * 0.5] });
  state.enemies.push(b);
  state.boss = b;
  state.spawned += 1;
  state.rolesSpawned.miniboss = (state.rolesSpawned.miniboss || 0) + 1;
  fx.shake(0.5);
  fx.burst("goldburst", { x: bx, y: by - spec.h * 0.4 });
  if (E.audio) E.audio.play("boss", { vol: 0.85 });
  if (spec.isFinal) {
    const sub = isVespera() ? "SOVEREIGN OF THE FROSTSPIRE CONCLAVE" : (isDrya() ? "CROWNED ABOMINATION OF THE BLIGHTED ORDER" : "HIGH SOVEREIGN OF THE SCARLET NAVE");
    const acc = isVespera() ? "#7fe2ff" : (isDrya() ? "#9dff57" : "#ff5a72");
    const bg = isVespera() ? "rgba(6,18,40,0.92)" : (isDrya() ? "rgba(8,28,16,0.92)" : "rgba(28,6,14,0.92)");
    state.bossBanner = { title: spec.name, subtitle: sub, accent: acc, bg, t: 2.2, maxT: 2.2, phase: 1 };
    fx.shake(0.6, 0.35);
    fx.burst("bossnova", { x: bx, y: by - spec.h * 0.45 });
    fx.shockwave(bx, by - spec.h * 0.35, { startRadius: 18, endRadius: 260, lifeSec: 0.55, lineWidth: 5, colorOverLife: ["#ffffff", acc, "#200810"], blend: "lighter" });
    juiceLight(bx, by - spec.h * 0.4, { color: acc, radius: 360, intensity: 1.5, life: 0.55 });
  }
  toasts.push((spec.isFinal ? "FINAL BOSS: " : "ELITE: ") + spec.name);
  ev("boss-spawn", { name: spec.name, hp, ring: P.ringIndex });
}

function dropGem(x, y, xp) {
  if (xp <= 0) return;
  if (state.gems.length >= GEM_CAP) {
    state.gems[0].xp += xp;
    state.gems[0].tier = state.gems[0].xp >= 5 ? "gemGold" : state.gems[0].xp >= 3 ? "gemPurple" : "gemGreen";
    return;
  }
  const tier = xp >= 5 ? "gemGold" : xp >= 3 ? "gemPurple" : "gemGreen";
  const bob = E.rng() * 6.28;
  if (isCrimsonDungeon() && state.naveV113 && state.naveV113.gemPool) {
    const g = state.naveV113.gemPool.acquire(x, y, xp, tier, bob);
    if (g) { state.gems.push(g); return; }
  }
  state.gems.push({ x, y, vx: 0, vy: 0, xp, tier, bob });
}

function dropHeal(x, y) {
  if (state.heals.length >= HEAL_CAP) return;
  state.heals.push({ x, y, vx: 0, vy: 0, heal: 3, bob: E.rng() * 6.28 });
}

// ---------- Scene Manager v1 + UI System v3 (createUI3) own Title, Waifu Select, Pause & Over flows ----------
const scenes = createSceneManager({
  transition: 0.22, lock: 0,
  onLevel: () => { if (typeof world.step === "function") world.step(); },
});
// Scene System v1: the run's entity-component world record (hero + run entities mirrored for inspection).
const world = createScene("tick 1/60\nseed 42\norder input");

const WAIFU_STRIP_FW = 240, WAIFU_STRIP_FH = 320;
const TITLE_BTNS = {
  enter: { x: 360, y: 298, w: 520, h: 48 },
  mode:  { x: 360, y: 356, w: 252, h: 36 },
  fs:    { x: 628, y: 356, w: 252, h: 36 },
  stage: { x: 360, y: 398, w: 520, h: 32 },
  w0:    { x: 52,  y: 436, w: 274, h: 86 },
  w1:    { x: 343, y: 436, w: 274, h: 86 },
  w2:    { x: 634, y: 436, w: 274, h: 86 },
};
const PAUSE_BTNS = {
  resume:  { x: 320, y: 162, w: 320, h: 42 },
  fs:      { x: 320, y: 214, w: 320, h: 42 },
  restart: { x: 320, y: 266, w: 320, h: 42 },
  title:   { x: 320, y: 318, w: 320, h: 42 },
};
const PAUSE_ORDER = ["pause-resume", "pause-fs", "pause-restart", "pause-title"];
const TITLE_ORDER = ["enter-nave", "mode-toggle", "title-fs", "stage-toggle", "waifu-0", "waifu-1", "waifu-2"];
const OVER_BTNS = {
  again: { x: 376, y: 400, w: 204, h: 40 },
  title: { x: 594, y: 400, w: 204, h: 40 },
};
const OVER_ORDER = ["over-again", "over-title"];

let toggleFsHook = () => {};
const ui = createUI3({
  width: VIEW_W, height: VIEW_H, minTarget: 32, slop: 4,
  states: {
    title:      { modal: true, gates: true, interruptible: false },
    levelup:    { modal: true, gates: true, interruptible: false },
    simpchoice: { modal: true, gates: true, interruptible: false },
    over:       { modal: true, gates: true, interruptible: false },
  },
  transitions: {
    hud:        ["title", "pause", "levelup", "simpchoice", "over"],
    title:      ["hud"],
    pause:      ["hud", "title"],
    levelup:    ["hud", "over", "title"],
    simpchoice: ["hud", "over", "title"],
    over:       ["hud", "title"],
  },
});
// Register Title & Waifu Select + Esc Pause buttons with UI System v3 (hit-testing, slop, hysteresis, focus)
ui.button("enter-nave",  { ...TITLE_BTNS.enter, state: "title" });
ui.button("mode-toggle", { ...TITLE_BTNS.mode,  state: "title" });
ui.button("title-fs",    { ...TITLE_BTNS.fs,    state: "title" });
ui.button("stage-toggle", { ...TITLE_BTNS.stage, state: "title" });
ui.button("waifu-0",     { ...TITLE_BTNS.w0,    state: "title" });
ui.button("waifu-1",     { ...TITLE_BTNS.w1,    state: "title" });
ui.button("waifu-2",     { ...TITLE_BTNS.w2,    state: "title" });
ui.button("pause-resume",  { ...PAUSE_BTNS.resume,  state: "pause" });
ui.button("pause-fs",      { ...PAUSE_BTNS.fs,      state: "pause" });
ui.button("pause-restart", { ...PAUSE_BTNS.restart, state: "pause" });
ui.button("pause-title",   { ...PAUSE_BTNS.title,   state: "pause" });
ui.button("over-again", { ...OVER_BTNS.again, state: "over" });
ui.button("over-title", { ...OVER_BTNS.title, state: "over" });
ui.items("title", TITLE_ORDER.length);
ui.items("pause", PAUSE_ORDER.length);
ui.items("over", OVER_ORDER.length);

function handleUiAction(btnId) {
  if (!state) return;
  if (state.mode === "title") {
    if (btnId === "enter-nave") { startRun(); }
    else if (btnId === "mode-toggle") {
      fastMode = !fastMode;
      state.titleTeaser = fastMode ? "Fast Mode (10x): full 6-ring Scarlet Nave run in ~60 seconds." : "Normal Mode: full 10-minute gothic survival run.";
    } else if (btnId === "title-fs") { toggleFsHook(); }
    else if (btnId === "stage-toggle") {
      if (state.selectedWaifu === 0) {
        selectedCrimsonStage = selectedCrimsonStage === "reliquary" ? "scarlet_nave" : "reliquary";
        state.crimsonStage = selectedCrimsonStage;
        state.titleTeaser = selectedCrimsonStage === "reliquary"
          ? "Stage: The Sunken Reliquary — multi-chamber cathedral undercroft with ritual font basins."
          : "Stage: The Scarlet Nave — Jaquayed gothic nave.";
      }
    }
    else if (btnId === "waifu-0") {
      selectedWaifu = 0;
      const prev = state.selectedWaifu;
      state.selectedWaifu = 0;
      state.titleTeaser = "";
      if (prev !== 0) applyStageLights();
    } else if (btnId === "waifu-1") {
      // Chapter II Vespera is unlocked from the start
      selectedWaifu = 1;
      const prev = state.selectedWaifu;
      state.selectedWaifu = 1;
      state.titleTeaser = "";
      if (prev !== 1) applyStageLights();
    } else if (btnId === "waifu-2") {
      // Chapter III Drya is unlocked from the start
      selectedWaifu = 2;
      const prev = state.selectedWaifu;
      state.selectedWaifu = 2;
      state.titleTeaser = "";
      if (prev !== 2) applyStageLights();
    }
  } else if (state.mode === "pause") {
    if (btnId === "pause-resume") { setMode("play"); }
    else if (btnId === "pause-fs") { toggleFsHook(); }
    else if (btnId === "pause-restart") { startRun(); }
    else if (btnId === "pause-title") { openTitle(); }
  } else if (state.mode === "victory" || state.mode === "defeat") {
    if (btnId === "over-again") { startRun(); }
    else if (btnId === "over-title") { openTitle(); }
  }
}
ui.on("tap", ({ button }) => handleUiAction(button));
ui.on("confirm", ({ state: st, index }) => {
  if (st === "title") handleUiAction(TITLE_ORDER[index] || "enter-nave");
  else if (st === "pause") handleUiAction(PAUSE_ORDER[index] || "pause-resume");
  else if (st === "over") handleUiAction(OVER_ORDER[index] || "over-again");
});

function syncScene(mode) {
  const m = scenes.mode();
  if (mode === "title") {
    if (m !== "title") scenes.title();
    ui.go("title", "mode");
    ui.focus(0);
  } else if (mode === "play") {
    if (m === "title") scenes.play("scarlet-nave");
    else if (m === "pause") scenes.resume();
    else if (m === "over") scenes.restart();
    ui.go("hud", "mode");
  } else if (mode === "pause" || mode === "levelup" || mode === "simpchoice") {
    if (m === "play") scenes.pause();
    ui.go(mode === "pause" ? "pause" : (mode === "simpchoice" ? "simpchoice" : "levelup"), "mode");
    if (mode === "pause") ui.focus(0);
  } else if (mode === "victory" || mode === "defeat") {
    if (m === "play" || m === "pause") scenes.gameOver();
    ui.go("over", "mode");
    ui.focus(0);
  }
  scenes.step(0);
}
function setMode(mode) { state.mode = mode; syncScene(mode); }

// ---------- Save System v1: best run stats & per-chapter mastery goals (never read back into the simulation) ----------
const CHAPTER_GOAL_TARGETS = Object.freeze({ monoliths: 4, pois: 3, barricades: 3 });
function chapterKeyForWaifu(w) {
  return w === "vespera" || w === 1 ? "vespera" : (w === "drya" || w === 2 ? "drya" : "crimson");
}
function emptyChapterGoal() {
  return { monoliths: 0, pois: 0, barricades: 0, bestKills: 0, bestRound: 0, runs: 0 };
}
function readMetaProgress() {
  const best = (SAVE && SAVE.read("best")) || { kills: 0, round: 0, level: 0, runs: 0 };
  const rawProg = (SAVE && SAVE.read("progression")) || {};
  const cg = (rawProg && typeof rawProg === "object" && rawProg.chapterGoals && typeof rawProg.chapterGoals === "object")
    ? rawProg.chapterGoals
    : {};
  return {
    best: {
      kills: Number(best.kills) || 0,
      round: Number(best.round) || 0,
      level: Number(best.level) || 0,
      runs: Number(best.runs) || 0,
    },
    chapterGoals: {
      crimson: Object.assign(emptyChapterGoal(), cg.crimson || {}),
      vespera: Object.assign(emptyChapterGoal(), cg.vespera || {}),
      drya: Object.assign(emptyChapterGoal(), cg.drya || {}),
    },
  };
}
function recordBest() {
  if (!SAVE) return;
  const meta = readMetaProgress();
  const prev = meta.best;
  const chKey = chapterKeyForWaifu(state.runWaifu);
  const cg = meta.chapterGoals;
  const cur = cg[chKey] || emptyChapterGoal();
  const ringNow = prog ? prog.pacingNow().ringIndex : 0;
  cg[chKey] = {
    monoliths: (cur.monoliths || 0) + (state.monolithsShattered || 0),
    pois: (cur.pois || 0) + (state.poisCollected || 0),
    barricades: (cur.barricades || 0) + (state.barricadesBroken || 0),
    bestKills: Math.max(cur.bestKills || 0, state.kills || 0),
    bestRound: Math.max(cur.bestRound || 0, ringNow),
    runs: (cur.runs || 0) + 1,
  };
  const ser = prog ? prog.serialize() : {};
  const nextProg = (ser && typeof ser === "object") ? Object.assign({}, ser, { chapterGoals: cg }) : { chapterGoals: cg };
  SAVE.write("progression", nextProg);
  SAVE.write("best", {
    kills: Math.max(prev.kills || 0, state.kills || 0),
    round: Math.max(prev.round || 0, ringNow),
    level: Math.max(prev.level || 0, state.level || 0),
    runs: (prev.runs || 0) + 1,
  });
}

function setupCombat() {
  E.hits.clear();
  if (E.impact) E.impact.reset();
  toasts.clear();
  const h = state.hero;
  h.inv = 0; h.kx = 0; h.ky = 0; h.hurtFlash = 0;
  boxSprite(h, 40, 60, true);
  E.hits.add(h, { group: "hero" });
  if (E.impact) E.impact.add(h, { mass: "hero", dynamic: false });
  setMode(initialBootMode);
  state.uiGuard = 0;
  makeProgression();
  state.round = 0;
  state.roundT = 0;
  state.bossSpawned = false;
  state.boss = null;
  state.eliteCount = 0;
  state.pendingBoss = null;
  state.waves = makeWaves();
  state.ringSeen = [];
  state.eliteSeen = 0;
  state.bossSeen = false;
  state.bossBanner = null;
  state.beatsHandled = new Set();
  state.enemyProjectiles = [];
  state.deadChoreoIds = [];
  state.choreoPatternsSeen = [];
  state.peakEnemies = 0;
  state.fodderKills = 0;
  state.fodderXpDrops = 0;
  state.rolesSpawned = {};
  state.juiceLights = [];
  state.decals = [];
  state.cleaveKills = 0;
  state.cleaveKillT = 0;
  state.lowHpVignetteOn = false;
  state.boltTrailSeq = 1;
  fx.clearVignette();
  makeSurvivorsDirectors();
  state.enemies = [];
  state.popups = [];
  state.slashes = [];
  state.bolts = [];
  state.gems = [];
  state.heals = [];
  state.sigils = [];
  syncHeroFromProg();
  state.cards = [];
  state.cleaveT = 0.6;
  state.boltT = 0.4;
  state.novaT = 1.2;
  state.novaChainT = 0;
  if (state.runWaifu === "vespera") {
    // cool sapphire / cyan hero lighting for Vespera
    lighting.add(state.hero, { color: "#5ab8ff", radius: 185, intensity: 0.85, bloom: 0.26, offset: [0, -42] });
    rebuildIceRing();
  } else if (state.runWaifu === "drya") {
    // lush emerald hero lighting for Drya (brightened Conservatory pass)
    lighting.add(state.hero, { color: "#7affb5", radius: 245, intensity: 1.15, bloom: 0.30, offset: [0, -42] });
    rebuildSporeRing();
  }
  state.cleaveAim = 0;
  state.damageDealt = 0;
  state.spawned = 0;
  state.gemsCollected = 0;
  state.vacuumT = 0;
  state.heroHitFlash = 0;
  if (state.runWaifu === "crimson") rebuildSigils();
  E.hitstop = { remaining: 0, total: 0, hits: 0 };
  toasts.push("RING 0 · OPENING · SURVIVE THE HORDE");
}

function rollCards() {
  return wp.draftChoices({ count: 3, rng: E.rng });
}

function openLevelUp() {
  setMode("levelup");
  state.uiGuard = 0.35;
  state.cards = rollCards();
  ev("levelup", { level: state.level, cards: state.cards.map((c) => c.targetId || c.id).join("/") });
  clearPointer();
  pointer.clicked = null;
  if (E.audio) E.audio.play("levelup", { vol: 0.75 });
}

function applyUpgrade(u) {
  if (!u) return;
  const h = state.hero;
  const beforeMax = prog.health.maxHp;
  wp.applyPick(u);
  if (u.kind === "passive" && u.targetId === "heart") {
    prog.health.addMaxHp(2);
    prog.heal(2);
    state.popups.push({ x: h.x, y: h.y - HERO_H, text: "+2 MAX HP", t: 0, color: "#7dff8b" });
  }
  if (u.kind === "fallback" || u.targetId === "elixir") {
    const healed = prog.heal(5);
    const amt = healed ? healed.healed : 0;
    if (amt > 0) state.popups.push({ x: h.x, y: h.y - HERO_H, text: "+" + amt + " HP", t: 0, color: "#7dff8b" });
    if (E.audio) E.audio.play("heal", { vol: 0.8 });
  }
  syncHeroFromProg();
  if (u.targetId === "sigil" || u.targetId === "covenant_halo") rebuildSigils();
  if (u.targetId === "ice_ring" || u.targetId === "empress_crown") rebuildIceRing();
  if (u.targetId === "spore_ring" || u.targetId === "queens_canopy") rebuildSporeRing();
  if (!u.isEvolution) {
    toasts.push(u.name + (u.kind === "fallback" ? " USED" : " LV " + u.nextLevel));
  }
  ev("upgrade", { id: u.targetId || u.id, kind: u.kind, lv: u.nextLevel || 0, evolved: !!u.isEvolution });
  state.cards = [];
  if (state.pendingLevels > 0) openLevelUp();
  else setMode("play");
}

function nearestEnemies(x, y, maxD, count) {
  const src = grid && grid.size() > 0 ? grid.queryCircle(x, y, maxD + 48) : state.enemies;
  const list = [];
  for (const e of src) {
    if (e.dead) continue;
    const d = dist(x, y, e.x, e.y - e.h * 0.45);
    if (d < maxD) list.push({ e, d });
  }
  list.sort((a, b) => a.d - b.d);
  return list.slice(0, count).map((q) => q.e);
}

function onBossDefeated(boss) {
  state.boss = null;
  ev("boss-defeat", { name: boss.name, final: !!boss.isFinal });
  if (boss.isFinal) ev("victory", { kills: state.kills });
  fx.burst("goldburst", boss.x, boss.y - boss.h * 0.5, { blend: "lighter" });
  fx.burst("bossnova", boss.x, boss.y - boss.h * 0.5, { blend: "lighter" });
  fx.shake(boss.isFinal ? 0.75 : 0.55, boss.isFinal ? 0.55 : 0.4);
  fx.shockwave(boss.x, boss.y - boss.h * 0.3, { startRadius: 20, endRadius: boss.isFinal ? 340 : 220, lifeSec: boss.isFinal ? 0.85 : 0.55, lineWidth: 7, colorOverLife: ["#ffffff", "#ffb347", "#ff3b5c"], blend: "lighter" });
  fx.shockwave(boss.x, boss.y - boss.h * 0.3, { startRadius: 8, endRadius: boss.isFinal ? 240 : 150, lifeSec: boss.isFinal ? 0.65 : 0.45, lineWidth: 5, colorOverLife: ["#ffe2a0", "#ff3b5c", "#a00820"], blend: "lighter" });
  juiceLight(boss.x, boss.y - boss.h * 0.4, { color: boss.isFinal ? "#ffc14d" : "#ff5a3a", radius: boss.isFinal ? 460 : 340, intensity: 2.2, bloom: 0.5, life: boss.isFinal ? 1.1 : 0.7 });
  juiceDecal(boss.x, boss.y, { rx: 70, ry: 28, scorch: true, life: 12 });
  if (boss.isFinal) {
    setMode("victory");
    recordBest();
    state.uiGuard = 0.8;
    clearPointer();
    pointer.clicked = null;
    if (E.audio) E.audio.play("victory", { vol: 0.9 });
    toasts.push(isVespera() ? "VICTORY · THE MIRROR QUEEN SLAIN!" : (isDrya() ? "VICTORY · THE ROT-MOTHER SLAIN!" : "VICTORY · THE CRIMSON MATRIARCH SLAIN!"));
    return;
  }
  // Elite slain: heal 5 HP (+ heal upgrades), drop a 5 XP gem, pop regular enemies into gems, vacuum all gems!
  const h = state.hero;
  const hr = prog.heal(5 + Math.max(0, Math.round(progStats().healAmount || 0)));
  syncHeroFromProg();
  if (hr && hr.healed > 0) state.popups.push({ x: h.x, y: h.y - HERO_H - 8, text: "+" + hr.healed + " HP", t: 0, color: "#7dff8b" });
  if (E.audio) E.audio.play("heal", { vol: 0.85 });
  dropGem(boss.x, boss.y - 12, boss.xp || 5);
  for (const e of state.enemies) {
    if (e.dead || e.isBoss) continue;
    e.dead = true;
    state.kills += 1;
    roles.remove(e.id);
    if (e.role === "dasher") fx.clearTrail("dash-" + e.id);
    state.deadChoreoIds.push(e.id);
    E.hits.remove(e);
    if (E.impact) E.impact.remove(e);
    lighting.remove(e);
    fx.burst("deathburst", e.x, e.y - e.h * 0.5);
    if (e.role === "fodder") {
      state.fodderKills += 1;
      const fg = swarm.fodderKilled();
      if (fg.dropXp > 0) { state.fodderXpDrops += 1; dropGem(e.x, e.y - 12, fg.dropXp); }
    } else dropGem(e.x, e.y - 12, 1);
  }
  state.vacuumT = 2.6;
  toasts.push("ELITE SLAIN · " + boss.name);
  if (state.pendingBoss) { const pb = state.pendingBoss; state.pendingBoss = null; spawnBoss(pb); }
}

// Decay knockback on the kx/ky channel through Gameplay Presets v1.1 stepHitJuice (which decays vx/vy).
function decayKnock(o, dt) {
  const px = { vx: o.kx, vy: o.ky, _knockDecay: o._knockDecay || 9 };
  stepHitJuice(E, dt, { targets: [px] });
  o.kx = px.vx; o.ky = px.vy;
}

// ======================= Combat juice helpers (Front Door v1.6: Lighting + Effects System v2) =======================
const JUICE_LIGHT_CAP = 24, DECAL_CAP = 40;
function juiceLight(x, y, o) {
  if (!state.juiceLights) state.juiceLights = [];
  const q = o || {};
  if (state.juiceLights.length >= JUICE_LIGHT_CAP) lighting.remove(state.juiceLights.shift());
  const L = { x, y, t: 0, life: q.life || 0.3, color: q.color || "#ff6a3a", radius: q.radius || 170, intensity: q.intensity || 1.1, bloom: q.bloom === undefined ? 0.35 : q.bloom };
  state.juiceLights.push(L);
  lighting.add(L, { color: L.color, radius: L.radius, intensity: L.intensity, bloom: L.bloom });
  return L;
}
function juiceDecal(x, y, o) {
  if (!state.decals) state.decals = [];
  const q = o || {};
  if (state.decals.length >= DECAL_CAP) state.decals.shift();
  const k = ((state.tick || 0) * 0.6180339887 + state.decals.length * 0.37) % 1;
  state.decals.push({ x, y, t: 0, life: q.life || 7, rx: q.rx || 16, ry: q.ry || 7, color: q.color || "#5a0714", scorch: !!q.scorch, a: k * Math.PI * 2 });
}
function stepJuice(dt) {
  const ls = state.juiceLights || [];
  for (let i = ls.length - 1; i >= 0; i--) {
    const L = ls[i];
    L.t += dt;
    if (L.t >= L.life) { lighting.remove(L); ls.splice(i, 1); continue; }
    const k = 1 - L.t / L.life;
    lighting.add(L, { color: L.color, radius: L.radius * (0.75 + 0.25 * k), intensity: Math.max(0.001, L.intensity * k * k), bloom: L.bloom });
  }
  const ds = state.decals || [];
  for (let i = ds.length - 1; i >= 0; i--) { ds[i].t += dt; if (ds[i].t >= ds[i].life) ds.splice(i, 1); }
  state.cleaveKillT = (state.cleaveKillT || 0) + dt;
  if (state.cleaveKillT > 0.3) state.cleaveKills = 0;
  // Effects System v2 radial low-HP edge vignette (keeps center screen crystal clear)
  const h = state.hero;
  const wantLow = Boolean(h && h.hp > 0 && h.hp <= h.maxHp * 0.25 && state.mode === "play");
  if (wantLow && !state.lowHpVignetteOn) {
    fx.setVignette("#a8081e", 0.38, { minAlpha: 0.14, pulseHz: 1.2, innerRadius: 0.56, outerRadius: 1.0 });
    state.lowHpVignetteOn = true;
  } else if (!wantLow && state.lowHpVignetteOn) {
    fx.clearVignette();
    state.lowHpVignetteOn = false;
  }
}
function drawJuiceGround() {
  for (const d of state.decals || []) {
    const k = 1 - d.t / d.life;
    const a = Math.min(1, k * 1.6) * (d.scorch ? 0.5 : 0.42);
    drawEllipseStroke(ctx, d.x, d.y, d.rx, d.ry, { color: d.color, width: d.ry * 1.1, alpha: a });
    drawEllipseStroke(ctx, d.x + Math.cos(d.a) * d.rx * 0.9, d.y + Math.sin(d.a) * d.ry * 0.9, d.rx * 0.35, d.ry * 0.35, { color: d.color, width: d.ry * 0.5, alpha: a * 0.8 });
    if (d.scorch) drawEllipseStroke(ctx, d.x, d.y, d.rx * 1.25, d.ry * 1.25, { color: "#ff6a2a", width: 1.5, alpha: a * 0.5 });
  }
}

function damageEnemy(e, dmg, fromX, fromY, opts) {
  if (e.dead) return;
  const o = opts || {};
  const amt = Math.max(1, Math.round(dmg * naveMasteryDamageMul()));
  const kn = norm(e.x - fromX, (e.y - e.h * 0.5) - fromY);
  const kbBase = e.isBoss ? (o.knock || 120) * 0.2 : (o.knock || 160);
  const res = e.actor ? e.actor.takeDamage(amt, { knockbackX: kn.x * kbBase, knockbackY: kn.y * kbBase }) : null;
  e.hp = e.actor ? e.actor.hp : (e.hp - amt);
  e.hurtT = 1.6;
  state.damageDealt += amt;
  const killed = e.hp <= 0;
  if (!killed) ev("hit", { type: e.type, role: e.role, dmg: amt });
  if (isCrimsonDungeon()) {
    recordNaveMasteryHit(o.move || (o.sound === "sigil" ? "sigil" : "cleave"), killed);
  }
  if (res && res.staggered) {
    pushPopup(e.x, e.y - e.h - 14, "STAGGER!", "#ffe38c");
  }
  // Pass 4: Dynamic multi-kill hit-stop (35-50ms), directional camera micro-punch & swarm hit-recoil
  let dynHitstop = 0.015;
  if (killed) {
    const nowT = state.t || 0;
    pass4Feel.recentKillTimes.push(nowT);
    while (pass4Feel.recentKillTimes.length && nowT - pass4Feel.recentKillTimes[0] > 0.18) {
      pass4Feel.recentKillTimes.shift();
    }
    const multiKills = pass4Feel.recentKillTimes.length;
    if (e.isBoss) {
      dynHitstop = 0.15;
      triggerCameraMicroPunch(kn.x, kn.y, 7.5);
    } else if (multiKills >= 2) {
      dynHitstop = clamp(0.035 + (multiKills - 2) * 0.005, 0.035, 0.050);
      pass4Feel.multiKillHitStops++;
      triggerCameraMicroPunch(kn.x, kn.y, clamp(4.2 + (multiKills - 2) * 0.8, 4.2, 6.8));
    } else if (e.isElite || e.role !== "fodder") {
      dynHitstop = 0.045;
      triggerCameraMicroPunch(kn.x, kn.y, 5.2);
    } else {
      dynHitstop = 0.022;
      triggerCameraMicroPunch(kn.x, kn.y, 3.2);
    }
  } else if (e.isBoss || e.isElite || e.role !== "fodder") {
    dynHitstop = 0.038;
    triggerCameraMicroPunch(kn.x, kn.y, 3.5);
  }
  if (dynHitstop >= 0.020) {
    pass4Feel.hitStopsTriggered++;
    const ms = Math.round(dynHitstop * 1000);
    if (ms > pass4Feel.maxHitStopMs) pass4Feel.maxHitStopMs = ms;
  }
  e.recoilT = 0.13;
  e.recoilDir = kn.x >= 0 ? 1 : -1;
  e.whiteFlashFrames = 2;
  if (!e.isBoss && !e.isElite) pass4Feel.swarmHitRecoils++;

  const cy = e.y - e.h * 0.5;
  const hj = hitJuice(E, {
    x: e.x, y: cy, from: { x: fromX, y: fromY },
    intensity: killed ? (e.isBoss ? 1.5 : 1.25) : 0.8,
    hitstop: dynHitstop,
    shake: killed ? (e.isBoss ? 0.55 : (e.role === "fodder" ? 0.05 : 0.22)) : (e.role === "fodder" ? 0.03 : 0.06),
    flash: false,
    particles: killed ? (e.isBoss ? "goldburst" : "deathburst") : (o.particles || "blood"),
    knockback: kbBase,
    target: e,
    sound: killed ? "kill" : (o.sound || "hit"),
    volume: killed ? 0.9 : 0.55,
    popup: String(amt),
    popups: state.popups,
    targetFlash: 0.14,
    knockDecay: 9,
  });
  e.flash = 1;
  if (killed) {
    juiceDecal(e.x, e.y + 2, e.role === "fodder" ? { rx: 11, ry: 5, life: 6 } : { rx: 20, ry: 8, life: 8 });
    glacialCombatFx(e.x, e.y, "frostKill");
    if (e.role === "dasher") fx.clearTrail("dash-" + e.id);
    if (e.role !== "fodder" && !e.isBoss) {
      fx.shockwave(e.x, e.y - e.h * 0.4, { startRadius: 6, endRadius: e.role === "bruiser" ? 64 : 48, lifeSec: 0.3, lineWidth: 3.2, colorOverLife: ["#ffe2a0", "#ff4d6a", "#901020"], blend: "lighter" });
    }
  }
  // RoleActor owns knockback (with knockbackResist); clear hitJuice's vx/vy write
  e.vx = 0; e.vy = 0;
  void hj;
  if (killed) {
    e.dead = true;
    state.kills += 1;
    roles.remove(e.id);
    state.deadChoreoIds.push(e.id);
    E.hits.remove(e);
    if (E.impact) E.impact.remove(e);
    lighting.remove(e);
    const P = prog.pacingNow();
    if (!e.isBoss) ev("kill", { type: e.type, role: e.role, dmg: amt });
    if (e.role === "fodder") {
      state.fodderKills += 1;
      const fg = swarm.fodderKilled();
      if (fg.dropXp > 0) { state.fodderXpDrops += 1; dropGem(e.x, e.y - 10, fg.dropXp * (fastMode ? 3 : 1)); }
      if (E.rng() < swarm.fodderHealChance(P.healDropChance)) dropHeal(e.x + 10, e.y - 6);
    } else {
      if (e.xp > 0) dropGem(e.x, e.y - 10, e.xp);
      if (!e.isBoss && E.rng() < P.healDropChance) dropHeal(e.x + 10, e.y - 6);
    }
    if (e.isBoss) onBossDefeated(e);
  }
}

function hurtHeroDirect(dmg, iframeSec, by, fromX, fromY, isHeavy) {
  const h = state.hero;
  h.recoilT = 0.001;
  h.recoilDir = Number.isFinite(fromX) ? (h.x >= fromX ? 1 : -1) : -h.facing;
  meshDeformerStats.hitRecoils++;
  if (h.hp <= 0 || state.mode !== "play") return;
  const shieldMul = (state.activeSimp && state.activeSimp.type.id === "shield") ? 0.75 : 1;
  const dr = prog.takeDamage(Math.max(1, Math.round(dmg * shieldMul)), { iframeSec: iframeSec === undefined ? HERO_IFRAMES : iframeSec });
  if (!dr.applied) return;
  h.hp = prog.health.hp;
  h.inv = prog.health.snapshot().iframeLeft;
  state.heroHitFlash = 1;
  const n = norm(h.x - fromX, h.y - fromY);
  const shove = isHeavy ? 520 : 380;
  const hvx = h.vx, hvy = h.vy;
  hitTarget(E, h, {
    x: h.x, y: h.y - 30, from: { x: fromX, y: fromY },
    intensity: isHeavy ? 1.2 : 1, hitstop: 0, shake: 0, flash: false,
    particles: false, knockback: shove, targetFlash: 0.14, sound: "hurt", volume: 0.9,
  });
  fx.shake(isHeavy ? 0.45 : 0.28, 0.24, { dirX: n.x, dirY: n.y });
  fx.pulseVignette("#d8102e", isHeavy ? 0.4 : 0.3, 0.26, { innerRadius: 0.5, outerRadius: 1.0 });
  h.kx = h.vx - hvx; h.ky = h.vy - hvy;
  h.vx = hvx; h.vy = hvy;
  h._knockDecay = 8;
  if (!(h.kx || h.ky)) { h.kx = (n.len > 0.01 ? n.x : 1) * shove; h.ky = (n.len > 0.01 ? n.y : 0) * shove; }
  state.popups.push({ x: h.x, y: h.y - HERO_H - 6, text: "-" + String(dr.dealt), t: 0, color: "#ff5060" });
  ev("hero-hit", { by, dmg: dr.dealt, hp: h.hp });
  if (h.hp <= 0) {
    setMode("defeat");
    recordBest();
    ev("defeat", { kills: state.kills });
    state.uiGuard = 0.8;
    clearPointer();
    pointer.clicked = null;
    if (E.audio) E.audio.play("defeat", { vol: 0.9 });
  }
}

function hurtHero(e) {
  const dmg = e.actor ? e.actor.contactDamage : e.dmg;
  const ifr = e.actor ? e.actor.contactIframeSec : (e.isBoss ? BOSS_IFRAMES : HERO_IFRAMES);
  hurtHeroDirect(dmg, ifr, e.type, e.x, e.y, e.isBoss || e.role === "bruiser");
}

function hitShapeHero(shape, h) {
  const hx = h.x, hy = h.y - 30, hr = 18;
  if (shape.kind === "circle") return dist(hx, hy, shape.x, shape.y) <= shape.radius + hr;
  if (shape.kind === "arc") {
    const dx = hx - shape.x, dy = hy - shape.y;
    if (Math.hypot(dx, dy) > shape.radius + hr) return false;
    let da = Math.atan2(dy, dx) - shape.angle;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    return Math.abs(da) <= shape.arcSpan * 0.5 + 0.15;
  }
  if (shape.kind === "lane") {
    const dx = hx - shape.x, dy = hy - shape.y;
    const c = Math.cos(-shape.angle), sn = Math.sin(-shape.angle);
    const lx = dx * c - dy * sn, ly = dx * sn + dy * c;
    return lx >= -hr && lx <= shape.length + hr && Math.abs(ly) <= shape.width * 0.5 + hr;
  }
  return false;
}

function gainXp(amount) {
  const xpMul = (state && state.activeSimp && state.activeSimp.type.id === "magnet") ? 1.25 : 1;
  prog.collectGem(Math.max(0, Math.round(amount * xpMul)));
  state.gemsCollected += 1;
  syncHeroFromProg();
}

function damageDungeonBarricade(bar, dmg, hitX, hitY) {
  if (!bar || bar.broken || !isCrimsonDungeon()) return false;
  bar.hp = Math.max(0, bar.hp - dmg);
  const hx = hitX || bar.x, hy = hitY || bar.y;
  fx.burst("slashspark", hx, hy, { count: 9, colorOverLife: ["#fff4d6", "#d97736", "#5c2c16"], blend: "lighter" });
  fx.burst("spark", hx, hy, { count: 5, colorOverLife: ["#ffd27a", "#b84040", "#3a1414"] });
  fx.shake(0.10, 0.08);
  if (bar.hp <= 0) {
    const res = state.dungeonMap.breakBarricade(bar.id);
    if (res && res.ok) {
      state.barricadesBroken = (state.barricadesBroken || 0) + 1;
      if (scarletSmartTileBridge && scarletSmartTileBridge.isReady()) {
        const cs = state.dungeonMap.cellSize || 40;
        const fzb = typeof state.dungeonMap.getFloorZones === "function" ? state.dungeonMap.getFloorZones() : null;
        const bcols = fzb ? fzb.cols : 100, brows = fzb ? fzb.rows : 80;
        for (const c of smartTileBarricadeCells(bar, bcols, brows, cs)) {
          scarletSmartTileBridge.revealBaseFloor(c.gx, c.gy, fzb && fzb.zones[c.gy * bcols + c.gx] === 2 ? "nave_crimson_carpet" : "nave_flagstone");
          scarletSmartTileBridge.renderer.setPillar(c.gx, c.gy, false);
        }
        scarletSmartTileBridge.invalidateCache();
        stampScarletWearKind(bar.x, bar.y, "barricade");
        addScarletTransientLight(bar.x, bar.y - 10, { radius: 140, intensity: 2.8, color: [1.0, 0.62, 0.28], life: 0.18, kind: "barricade" });
        scarletMeltFrost(bar.x, bar.y, 170, "barricade");
      }
      fx.burst("goldburst", { x: bar.x, y: bar.y });
      fx.burst("slashspark", bar.x, bar.y, { count: 12, alpha: 0.42, colorOverLife: ["#ffe6b3", "#a85c28", "#4a2511"], blend: "lighter" });
      fx.burst("spark", bar.x, bar.y, { count: 10, alpha: 0.42, colorOverLife: ["#ff90a0", "#c81e3a", "#3a0812"], blend: "lighter" });
      fx.shockwave(bar.x, bar.y, { startRadius: 14, endRadius: 165, lifeSec: 0.38, lineWidth: 5.5, colorOverLife: ["#ffffff", "#ffd27a", "#b86b24"], blend: "lighter" });
      fx.shockwave(bar.x, bar.y, { startRadius: 8, endRadius: 112, lifeSec: 0.28, lineWidth: 3.5, colorOverLife: ["#ff8096", "#e02448", "#4a0818"], blend: "lighter" });
      fx.shake(0.38, 0.26);
      juiceLight(bar.x, bar.y, { color: "#ff9848", radius: 260, intensity: 1.55, life: 0.42 });
      state.popups.push({ x: bar.x, y: bar.y - 24, text: "SHORTCUT OPENED!", t: 0, color: "#ffd87a" });
      toasts.push("SHORTCUT BARRICADE SHATTERED!");
      if (E.audio) E.audio.play("kill", { vol: 0.7 });
    }
    return true;
  }
  return false;
}

const SIMP_TYPES = {
  fury:   { id: "fury",   name: "FURY SIMP",   color: "#ff5a6e", buffLabel: "+30% WEAPON DAMAGE (15s)",             shortLabel: "FURY +30% DMG" },
  haste:  { id: "haste",  name: "HASTE SIMP",  color: "#5ce1ff", buffLabel: "+25% MOVE SPD · +20% ATK SPD (15s)",  shortLabel: "HASTE +25% SPD" },
  magnet: { id: "magnet", name: "MAGNET SIMP", color: "#ffd866", buffLabel: "+80% PICKUP RAD · +25% XP GAIN (15s)", shortLabel: "MAGNET +80% PULL" },
  shield: { id: "shield", name: "SHIELD SIMP", color: "#b084ff", buffLabel: "-25% DMG TAKEN · PULSE KB (15s)",      shortLabel: "SHIELD -25% DMG" },
};
const SIMP_ORDER = ["fury", "haste", "magnet", "shield"];

function simpTypeForPoi(poi) {
  if (poi && poi.id === "poi_shrine_north") return SIMP_TYPES.haste;
  if (poi && poi.id === "poi_shrine_south") return SIMP_TYPES.fury;
  const idx = (state.simpsFreed || 0) % SIMP_ORDER.length;
  return SIMP_TYPES[SIMP_ORDER[idx]];
}

function simpCardRect(i) {
  const w = 310, h = 290, gap = 36;
  const total = w * 2 + gap;
  const x0 = Math.round((VIEW_W - total) / 2);
  return { x: x0 + i * (w + gap), y: 158, w, h };
}

function openSimpChoice(poi) {
  const st = simpTypeForPoi(poi);
  const healAmt = Math.max(10, Math.round(state.hero.maxHp * 0.35));
  state.pendingSimp = { poi, type: st, healAmt };
  state.simpsFreed = (state.simpsFreed || 0) + 1;
  setMode("simpchoice");
  clearPointer();
  pointer.clicked = null;
}

function resolveSimpChoice(choiceIdx) {
  if (!state.pendingSimp) { setMode("play"); return; }
  const { poi, type: st, healAmt } = state.pendingSimp;
  const h = state.hero;
  state.pendingSimp = null;
  if (choiceIdx === 0) {
    const before = prog.health.hp;
    prog.heal(healAmt);
    syncHeroFromProg();
    const gained = Math.max(1, Math.round(prog.health.hp - before) || healAmt);
    fx.burst("slashspark", h.x, h.y - 24, { count: 12, alpha: 0.42, colorOverLife: ["#ffd0dc", "#ff2855", "#6a081e"], blend: "lighter" });
    fx.shockwave(h.x, h.y - 20, { startRadius: 12, endRadius: 145, lifeSec: 0.38, lineWidth: 4.5, colorOverLife: ["#ffe0e8", "#ff2a5a", "#5a0618"], blend: "lighter" });
    juiceLight(h.x, h.y - 24, { color: "#ff3860", radius: 240, intensity: 1.45, life: 0.42 });
    pushPopup(h.x, h.y - HERO_H - 8, "CONSUMED SIMP! +" + gained + " HP", "#ff7088");
    toasts.push("CONSUMED SIMP! +" + gained + " HP");
    if (E.audio) E.audio.play("heal", { vol: 0.85 });
  } else {
    state.activeSimp = {
      type: st,
      x: poi ? poi.x : (h.x - 42 * (h.facing || 1)),
      y: poi ? poi.y : (h.y + 18),
      t: 15.0,
      maxT: 15.0,
      fireT: 0.45,
      pulseT: 3.0,
      bob: 0,
    };
    fx.burst("goldburst", { x: h.x, y: h.y - 20 });
    fx.shockwave(h.x, h.y - 16, { startRadius: 14, endRadius: 155, lifeSec: 0.40, lineWidth: 4, colorOverLife: ["#ffffff", st.color, "#6e1028"], blend: "lighter" });
    juiceLight(h.x, h.y - 20, { color: st.color, radius: 250, intensity: 1.4, life: 0.42 });
    pushPopup(h.x, h.y - HERO_H - 8, st.name + " RECRUITED!", st.color);
    toasts.push(st.name + " · " + st.shortLabel + " (15s)!");
    if (E.audio) E.audio.play("levelup", { vol: 0.78 });
  }
  setMode("play");
  clearPointer();
  pointer.clicked = null;
}

function stepActiveSimp(dt) {
  const s = state.activeSimp;
  if (!s) return;
  const h = state.hero;
  s.t -= dt;
  s.bob += dt * 9.5;
  if (s.t <= 0) {
    fx.burst("slashspark", s.x, s.y - 18, { count: 10, alpha: 0.42, colorOverLife: ["#ffe0ea", s.type.color, "#5c0c20"], blend: "lighter" });
    fx.shockwave(s.x, s.y - 16, { startRadius: 8, endRadius: 88, lifeSec: 0.30, lineWidth: 3, colorOverLife: ["#ffffff", s.type.color, "#4a0818"], blend: "lighter" });
    state.popups.push({ x: s.x, y: s.y - 42, text: "SIMP EXHAUSTED!", t: 0, color: "#ffb8c8" });
    toasts.push("SIMP EXHAUSTED!");
    state.activeSimp = null;
    return;
  }
  const tx = h.x - (h.facing || 1) * 44;
  const ty = h.y + 16;
  const k = Math.min(1, dt * 6.5);
  s.x += (tx - s.x) * k;
  s.y += (ty - s.y) * k;
  if (isCrimsonDungeon()) {
    const res = state.dungeonMap.resolveCircleCollision(s.x, s.y, 12);
    s.x = res.x; s.y = res.y;
  }
  s.fireT -= dt;
  if (s.fireT <= 0 && state.enemies.length > 0) {
    let best = null, bestD = 360;
    for (const e of state.enemies) {
      if (e.dead) continue;
      const d = dist(s.x, s.y, e.x, e.y);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) {
      s.fireT = 0.92;
      const dir = norm(best.x - s.x, (best.y - best.h * 0.45) - (s.y - 18));
      const spd = 460;
      const dmg = Math.max(4, Math.round(cleaveStats().dmg * 0.38));
      const bCfg = {
        x: s.x, y: s.y - 18, vx: dir.x * spd, vy: dir.y * spd,
        angle: Math.atan2(dir.y, dir.x), dmg, life: 0.95, r: 9, pierce: 0,
        fx: { colorOverLife: ["#ffffff", s.type.color, "#6e1028"], sizeScale: 0.72, intensity: 0.85, blend: "lighter", vfxFlags: [] },
        simpBolt: true,
      };
      const b = (state.naveV113 && state.naveV113.boltPool && state.naveV113.boltPool.acquire(bCfg)) || Object.assign(bCfg, {
        hit: new Set(),
        bounds() { return { x: this.x - this.r, y: this.y - this.r, w: this.r * 2, h: this.r * 2 }; },
      });
      state.bolts.push(b);
      E.hits.add(b, { kind: "circle", radius: b.r, layer: "playerAttack", mask: ["enemy"] });
      fx.burst("spark", s.x, s.y - 18, { count: 4, colorOverLife: ["#ffffff", s.type.color, "#6e1028"], blend: "lighter" });
    } else {
      s.fireT = 0.25;
    }
  }
  if (s.type.id === "shield") {
    s.pulseT -= dt;
    if (s.pulseT <= 0) {
      s.pulseT = 3.0;
      fx.shockwave(h.x, h.y - 18, { startRadius: 18, endRadius: 145, lifeSec: 0.34, lineWidth: 4, colorOverLife: ["#ffffff", "#b084ff", "#4a1c80"], blend: "lighter" });
      for (const e of state.enemies) {
        if (e.dead) continue;
        if (dist(h.x, h.y, e.x, e.y) <= 150) {
          damageEnemy(e, Math.max(3, Math.round(cleaveStats().dmg * 0.25)), h.x, h.y, { knock: 340 });
        }
      }
    }
  }
}

function stepDungeonPOIs() {
  if (!isCrimsonDungeon()) return;
  const dm = state.dungeonMap;
  const h = state.hero;
  for (const poi of dm.pois) {
    if (poi.collected) continue;
    const hitR = (poi.radius || 44) + 22;
    if (dist(h.x, h.y, poi.x, poi.y) > hitR) continue;
    const res = dm.interactPOI(poi.id, { weaponProgression: wp, elapsedSec: state.t });
    if (!res || !res.ok) continue;
    state.poisCollected = (state.poisCollected || 0) + 1;
    if (poi._light) { lighting.remove(poi._light); poi._light = null; }
    fx.burst("goldburst", { x: poi.x, y: poi.y - 12 });
    fx.burst("slashspark", poi.x, poi.y - 12, { count: 12, alpha: 0.42, colorOverLife: ["#ffffff", poi.lightColor || "#facc15", "#c81e3a"], blend: "lighter" });
    fx.shockwave(poi.x, poi.y, { startRadius: 16, endRadius: 185, lifeSec: 0.44, lineWidth: 5, colorOverLife: ["#ffffff", poi.lightColor || "#facc15", "#7d293e"], blend: "lighter" });
    fx.shockwave(poi.x, poi.y, { startRadius: 10, endRadius: 120, lifeSec: 0.30, lineWidth: 3.5, colorOverLife: ["#fff6d6", "#ff4868", "#4a0818"], blend: "lighter" });
    juiceLight(poi.x, poi.y, { color: poi.lightColor || "#facc15", radius: 290, intensity: 1.55, life: 0.48 });
    fx.shake(0.26, 0.20);
    if (poi.kind === "evolution_chest") {
      if (res.evolutionResult && res.evolutionResult.ok) {
        syncFromWp();
        rebuildSigils();
        state.popups.push({ x: poi.x, y: poi.y - 34, text: "EVOLUTION UNLOCKED!", t: 0, color: "#ffe27a" });
        toasts.push("EVOLUTION CHEST: " + String(res.evolutionResult.name || "EVOLVED!").toUpperCase());
      } else {
        gainXp(Math.max(state.xpNext, 12));
        state.popups.push({ x: poi.x, y: poi.y - 34, text: "RELIQUARY · LEVEL UP!", t: 0, color: "#ffe27a" });
        toasts.push("CRIMSON RELIQUARY: BONUS LEVEL UP!");
      }
    } else if (poi.kind === "relic_chest") {
      state.vacuumT = Math.max(state.vacuumT, 3.0);
      gainXp(Math.max(8, Math.ceil(state.xpNext * 0.65)));
      state.popups.push({ x: poi.x, y: poi.y - 34, text: "RELIQUARY · XP SURGE!", t: 0, color: "#facc15" });
      toasts.push(poi.label.toUpperCase() + " · XP SURGE!");
    } else if (poi.kind === "shrine") {
      openSimpChoice(poi);
      if (E.audio) E.audio.play("levelup", { vol: 0.72 });
      break;
    } else {
      prog.healPickup();
      syncHeroFromProg();
      gainXp(Math.max(10, Math.ceil(state.xpNext * 0.75)));
      state.popups.push({ x: poi.x, y: poi.y - 34, text: "SANCTUM ALTAR CLAIMED!", t: 0, color: "#ff7a8a" });
      toasts.push("SANCTUM ALTAR CLAIMED!");
    }
    if (E.audio) E.audio.play("levelup", { vol: 0.75 });
  }
}

function stepCombat(dt) {
  const h = state.hero;
  // Progression System v1.1: advance rings, fire one-shot elite / boss beats
  const tk = prog.tick(dt);
  // Progression v1.1 tick() can skip elite/boss beats on fixed 1/60 steps (beatsBetween lower-bound epsilon),
  // so beats are detected from pacing.beatsUpTo(elapsed) instead; each beat key is still handled once.
  const beatEvents = [];
  for (const key of prog.pacing.beatsUpTo(prog.elapsedSec)) {
    if (state.beatsHandled.has(key)) continue;
    state.beatsHandled.add(key);
    const parts = key.split(":");
    beatEvents.push({ type: parts[0], key, ringIndex: Number(parts[1]), beat: parts[2] ? Number(parts[2]) : 1 });
  }
  const stepEvents = tk.events.filter((e) => e.type === "ring").concat(beatEvents);
  for (const evt of stepEvents) {
    if (evt.type === "ring") {
      state.ringSeen.push(evt.ringIndex);
      ev("round", { ring: evt.ringIndex });
      toasts.push(String(evt.ring.name || evt.ring).toUpperCase());
    } else if (evt.type === "elite") {
      state.eliteSeen += 1;
      const ES = eliteSpecs();
      const spec = ES[Math.min(ES.length - 1, Math.max(0, evt.ringIndex - 3))];
      // elites stop once the Boss Gate boss has been announced; never overwrite a queued final boss
      if (!state.bossSeen) { if (state.boss) { if (state.pendingBoss !== finalBossSpec()) state.pendingBoss = spec; } else spawnBoss(spec); }
    } else if (evt.type === "boss") {
      state.bossSeen = true;
      if (state.boss) state.pendingBoss = finalBossSpec(); else spawnBoss(finalBossSpec());
    }
  }
  state.round = prog.pacingNow().ringIndex;
  if (!state.boss && state.pendingBoss) { const pb = state.pendingBoss; state.pendingBoss = null; spawnBoss(pb); }

  // Swarm Density v1: body cap (8 -> 84) + threat budget + role caps + weighted role selection
  const P = prog.pacingNow();
  swarm.setRing(P.ringIndex);
  const dn = swarm.densityNow();
  const bossActive = !!(state.boss && state.boss.isFinal);
  let spawnDt = dt * (WAVE_BASE_INTERVAL / dn.spawnIntervalSec) * (fastMode ? 1.65 : 1);
  if (state.boss) spawnDt *= 0.4;
  const liveRegular = state.enemies.filter((e) => !e.isBoss && !e.dead);
  const spawns = state.waves.step(spawnDt, { player: h, active: liveRegular.length + Math.max(0, ENEMY_CAP - dn.maxActive) });
  const burstSize = P.ringIndex >= 4 ? 3 : P.ringIndex >= 2 ? 2 : 1;
  for (const sp of spawns) {
    if (state.enemies.length >= ENEMY_CAP) break;
    const liveNow = state.enemies.filter((e) => !e.dead);
    const plan = swarm.planSpawnBatch(liveNow, undefined, burstSize, E.rng);
    for (let k = 0; k < plan.spawns.length; k++) {
      if (state.enemies.length >= ENEMY_CAP) break;
      const roleId = plan.spawns[k];
      if (!swarm.admit(roleId, state.enemies.filter((e) => !e.dead), undefined).ok) continue;
      const jx = k === 0 ? 0 : (E.rng() - 0.5) * 70;
      const jy = k === 0 ? 0 : (E.rng() - 0.5) * 70;
      let sx = clamp(sp.x + jx, BORDER + 16, WORLD_W - BORDER - 16);
      let sy = clamp(sp.y + jy, BORDER + 16, WORLD_H - BORDER - 16);
      if (isCrimsonDungeon()) {
        const rs = state.dungeonMap.resolveSpawnPoint(sp.x + jx, sp.y + jy, {
          playerX: h.x, playerY: h.y, minClearance: 24, minPlayerDist: 300,
          viewport: { x: viewX(), y: viewY(), w: VIEW_W, h: VIEW_H }, avoidViewport: true,
        });
        if (!rs.ok) continue;
        sx = rs.x; sy = rs.y;
      }
      state.enemies.push(makeRoleEnemy(roleId, sx, sy));
      state.spawned += 1;
    }
  }

  // Wave Choreography v1: Pack Bursts, Encirclement Rings (>=60 deg fodder weak sector), Directional Rushes (Stampedes)
  const deadIds = state.deadChoreoIds;
  state.deadChoreoIds = [];
  const vp = { x: viewX(), y: viewY(), width: VIEW_W, height: VIEW_H };
  const chOut = choreo.tick(dt, {
    elapsedSec: prog.elapsedSec,
    player: { x: h.x, y: h.y, vx: h.vx, vy: h.vy },
    viewport: vp,
    ringIndex: P.ringIndex,
    pacing: prog.pacing,
    bossActive,
    deadEnemyIds: deadIds,
  });
  const enemyById = new Map();
  for (const e of state.enemies) if (!e.dead) enemyById.set(e.id, e);
  const steeredIds = new Set();
  for (const ce of chOut.events) {
    if (ce.type === "choreography-start") {
      if (!state.choreoPatternsSeen.includes(ce.pattern)) state.choreoPatternsSeen.push(ce.pattern);
      const labelTxt = ce.pattern === "pack-burst" ? "PACK BURST!" : ce.pattern === "encirclement" ? "ENCIRCLEMENT RING!" : "STAMPEDE!";
      toasts.push(labelTxt);
      ev("round", { choreo: ce.pattern, ring: P.ringIndex });
    } else if (ce.type === "spawn") {
      if (state.enemies.length >= ENEMY_CAP || enemyById.has(ce.enemyId)) continue;
      let sx = ce.fixedHeading ? ce.x : clamp(ce.x, BORDER + 16, WORLD_W - BORDER - 16);
      let sy = ce.fixedHeading ? ce.y : clamp(ce.y, BORDER + 16, WORLD_H - BORDER - 16);
      if (isCrimsonDungeon()) {
        const rs = state.dungeonMap.resolveSpawnPoint(ce.x, ce.y, { playerX: h.x, playerY: h.y, minClearance: 24, minPlayerDist: 220 });
        if (!rs.ok) continue;
        sx = rs.x; sy = rs.y;
      }
      const en = makeRoleEnemy(ce.role, sx, sy, { id: ce.enemyId, pattern: ce.pattern, fixedHeading: ce.fixedHeading });
      state.enemies.push(en);
      enemyById.set(en.id, en);
      state.spawned += 1;
    } else if (ce.type === "steer") {
      const en = enemyById.get(ce.enemyId);
      if (!en || en.dead) continue;
      let nx = ce.fixedHeading ? ce.x : clamp(ce.x, BORDER + 10, WORLD_W - BORDER - 10);
      let ny = ce.fixedHeading ? ce.y : clamp(ce.y, BORDER + 10, WORLD_H - BORDER - 10);
      if (isCrimsonDungeon()) {
        // Released stampede members (hit a dungeon wall) stop following the fixed-heading lane and pursue normally.
        if (en.dungeonReleased) continue;
        const rad = dungeonEnemyRadius(en);
        // Stampede lanes and encirclement ring slots that land in/against a dungeon wall release the member to normal pursuit.
        const ringBlocked = ce.pattern === "encirclement" && state.dungeonMap.getSDF(nx, ny) <= rad + 4;
        if ((ce.fixedHeading && state.dungeonMap.getSDF(nx, ny) <= rad + 4) || ringBlocked) {
          en.dungeonReleased = true;
          en.fixedHeading = false;
          continue;
        }
        const sl = state.dungeonMap.resolveCircleCollision(nx, ny, rad);
        nx = sl.x; ny = sl.y;
      }
      en.x = nx; en.y = ny; en.vx = ce.vx; en.vy = ce.vy;
      if (en.actor) en.actor.setPosition(nx, ny);
      steeredIds.add(en.id);
    } else if (ce.type === "stampede-exit" && ce.exited) {
      // Stampede exit: despawn cleanly with awardXp: false, countAsKill: false
      const en = enemyById.get(ce.enemyId);
      if (en && !en.dead) {
        en.dead = true;
        roles.remove(en.id);
        if (en.role === "dasher") fx.clearTrail("dash-" + en.id);
        E.hits.remove(en);
        if (E.impact) E.impact.remove(en);
        lighting.remove(en);
        enemyById.delete(en.id);
      }
    }
  }

  if (isCrimsonDungeon()) {
    for (const e of state.enemies) { if (!e.dead) { e._px = e.x; e._py = e.y; } }
  }
  // Enemy Roles v1: step role AI state machines (APPROACH -> WINDUP -> COMMIT -> RECOVERY / STAGGER)
  const roleEvents = roles.step(dt, { target: { x: h.x, y: h.y - 24 } });
  for (const re of roleEvents) {
    if (re.type === "attack-commit" && re.shape) {
      if (re.role === "bruiser" || re.role === "miniboss") {
        const cx = re.shape.x, cy = re.shape.y;
        const rr = re.shape.kind === "lane" ? Math.max(40, re.shape.width || 40) : (re.shape.radius || 90);
        fx.shockwave(cx, cy, { startRadius: rr * 0.3, endRadius: rr * 1.15, lifeSec: re.role === "miniboss" ? 0.48 : 0.38, lineWidth: 5, colorOverLife: ["#ffe2a0", re.role === "miniboss" ? "#ffb347" : "#ff5a3a", "#901020"], blend: "lighter" });
        juiceLight(cx, cy, { color: "#ff6a2a", radius: rr * 2.2, intensity: 1.3, life: 0.32 });
        juiceDecal(cx, cy, { rx: rr * 0.7, ry: rr * 0.3, scorch: true, life: 9 });
        // heavy slam (elite miniboss or bruiser ground slam): one of the few heavy-moment wear stamps
        if ((re.role === "miniboss" || re.role === "boss") && Array.isArray(state.reliquaryMonoliths)) {
          for (const rm of state.reliquaryMonoliths) {
            if (rm.state !== "shattered" && dist(cx, cy, rm.x, rm.y) <= rr + 64) {
              damageReliquaryMonolith(rm, 60, "boss", cx, cy);
            }
          }
        }
        stampScarletWearKind(cx, cy, "bossSlam", re.role === "miniboss" ? 1.2 : 1);
        addScarletTransientLight(cx, cy, { radius: 140, intensity: 2.6, color: [1.0, 0.50, 0.22], life: 0.18, kind: "bossSlam" });
        if (re.role === "miniboss") fx.shake(0.28, 0.22);
      }
    }
    if (re.type === "attack-commit" && re.shape && hitShapeHero(re.shape, h)) {
      hurtHeroDirect(re.damage, re.iframeSec, re.role + ":" + re.attackId, re.shape.x, re.shape.y, re.role === "miniboss" || re.role === "bruiser");
    } else if (re.type === "projectile-spawn") {
      state.enemyProjectiles.push({
        x: re.x, y: re.y, vx: re.vx, vy: re.vy, r: re.radius || 7, dmg: re.damage, iframeSec: re.iframeSec, ttl: 2.6,
      });
    }
  }

  // Ring 6 Boss entrance banner timer + 50% HP Phase-2 Escalation (deterministic)
  if (state.bossBanner) {
    state.bossBanner.t -= dt;
    if (state.bossBanner.t <= 0) state.bossBanner = null;
  }
  if (state.boss && state.boss.isFinal && !state.boss.dead) {
    const b = state.boss;
    if (!b.phase2 && b.hp <= b.maxHp * 0.5) {
      b.phase2 = true;
      b.speed = Math.round(b.speed * 1.22);
      b.p2VolleyT = 0.7;
      const p2Sub = isVespera() ? "SHATTERED MIRROR TEMPEST" : (isDrya() ? "PLAGUE-ROOT SPORE DELUGE" : "CRIMSON CATACLYSM UNLEASHED");
      const p2Acc = isVespera() ? "#7fe2ff" : (isDrya() ? "#d8ff4d" : "#ff4d6d");
      const p2Bg = isVespera() ? "rgba(6,18,40,0.92)" : (isDrya() ? "rgba(10,30,14,0.92)" : "rgba(32,6,14,0.92)");
      state.bossBanner = { title: b.name + " · PHASE II", subtitle: p2Sub, accent: p2Acc, bg: p2Bg, t: 2.0, maxT: 2.0, phase: 2 };
      fx.shake(0.55, 0.35);
      fx.burst("bossnova", { x: b.x, y: b.y - b.h * 0.45 });
      fx.shockwave(b.x, b.y - b.h * 0.35, { startRadius: 16, endRadius: 280, lifeSec: 0.5, lineWidth: 5, colorOverLife: ["#ffffff", p2Acc, "#200810"], blend: "lighter" });
      fx.shockwave(b.x, b.y - b.h * 0.35, { startRadius: 8, endRadius: 180, lifeSec: 0.36, lineWidth: 3.5, colorOverLife: ["#fff4c2", p2Acc, "#100408"], blend: "lighter" });
      juiceLight(b.x, b.y - b.h * 0.4, { color: p2Acc, radius: 380, intensity: 1.6, life: 0.55 });
      toasts.push(b.name + " · PHASE II!");
      ev("boss-phase2", { name: b.name, hp: b.hp, maxHp: b.maxHp });
    }
    if (b.phase2) {
      b.p2VolleyT -= dt;
      if (b.p2VolleyT <= 0) {
        b.p2VolleyT = 2.6;
        const aim = Math.atan2((h.y - 30) - (b.y - b.h * 0.45), h.x - b.x);
        const count = isVespera() ? 6 : (isDrya() ? 7 : 5);
        const spread = isVespera() ? (Math.PI * 2) : (isDrya() ? 1.55 : 1.05);
        const spd = isVespera() ? 215 : (isDrya() ? 205 : 225);
        const p2Acc = isVespera() ? "#7fe2ff" : (isDrya() ? "#d8ff4d" : "#ff4d6d");
        for (let k = 0; k < count; k++) {
          const ang = isVespera()
            ? (aim + (k / count) * Math.PI * 2)
            : (aim - spread * 0.5 + (count > 1 ? (k / (count - 1)) * spread : 0));
          state.enemyProjectiles.push({
            x: b.x, y: b.y - b.h * 0.45,
            vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
            r: 8, dmg: b.dmg, iframeSec: b.iframeSec, ttl: 2.8,
          });
        }
        fx.shockwave(b.x, b.y - b.h * 0.45, { startRadius: 12, endRadius: 110, lifeSec: 0.32, lineWidth: 3.5, colorOverLife: ["#ffffff", p2Acc, "#180610"], blend: "lighter" });
      }
    }
  }

  // Sync visual entities from RoleActors (unless steered by choreography this frame) + hopBob / flashDecay
  stepBehaviors(state.enemies, dt, { player: { x: h.x, y: h.y } });
  for (const e of state.enemies) {
    if (e.dead) continue;
    if (e.actor && !steeredIds.has(e.id)) {
      if (isCrimsonDungeon()) {
        const dm = state.dungeonMap;
        const px = e._px !== undefined ? e._px : e.x;
        const py = e._py !== undefined ? e._py : e.y;
        let tx = e.actor.x, ty = e.actor.y;
        let slid = null;
        if (e.actor.state === "APPROACH") {
          // Front Door v1.9 anti-snag navigation: flow vector + SDF tangent glide + stalled-enemy rescue nudge.
          const stepDist = Math.hypot(e.actor.x - px, e.actor.y - py);
          const spd = stepDist > 0.01 ? stepDist / dt : (e.speed || 70);
          const st = dm.computeEnemyStep({ id: e.id, x: px, y: py, radius: dungeonEnemyRadius(e) }, spd, dt, { playerPos: h });
          tx = st.x; ty = st.y;
          slid = st;
        }
        const sl = slid || dm.resolveCircleCollision(tx, ty, dungeonEnemyRadius(e));
        e.x = sl.x; e.y = sl.y;
        e.actor.setPosition(e.x, e.y);
      } else {
        e.x = clamp(e.actor.x, BORDER + 10, WORLD_W - BORDER - 10);
        e.y = clamp(e.actor.y, BORDER + 10, WORLD_H - BORDER - 10);
        if (e.x !== e.actor.x || e.y !== e.actor.y) e.actor.setPosition(e.x, e.y);
      }
    }
    if (e.role === "dasher" && e.actor) {
      if (e.actor.state === "COMMIT") {
        fx.trailPoint("dash-" + e.id, e.x, e.y - e.h * 0.4, { width: 10, endWidth: 1, lifeSec: 0.24, colorOverLife: ["#ffe2a0", "#ff6a2a", "#901020"], blend: "lighter", maxPoints: 14 });
        if (state.tick % 3 === 0) fx.afterimage(e.x, e.y - e.h * 0.45, { color: "#ff5a3a", alpha: 0.35, radius: 13, lifeSec: 0.2 });
      } else if (e.actor.state === "RECOVERY") {
        fx.clearTrail("dash-" + e.id);
      }
    }
    if (e.hurtT > 0 && !e.isBoss) e.hurtT -= dt;
    if (e.recoilT > 0) e.recoilT = Math.max(0, e.recoilT - dt);
    if (e.flash > 0) e.flash = Math.max(0, e.flash - dt * 7);
    if (h.x !== e.x) e.facing = h.x < e.x ? -1 : 1;
    for (const [k, v] of e.sigilCd) { if (v - dt <= 0) e.sigilCd.delete(k); else e.sigilCd.set(k, v - dt); }
  }

  // Spatial Hash Grid v1: soft separation keeps 80+ bodies readable and accelerates weapon queries
  const liveAfter = state.enemies.filter((e) => !e.dead);
  grid.rebuild(liveAfter);
  for (const e of liveAfter) {
    if (e.fixedHeading) continue;
    const sep = grid.computeSeparation(e, { radius: e.isBoss ? 52 : 30, maxPush: 55, maxNeighbors: 8 });
    if (sep.neighbors > 0) {
      if (isCrimsonDungeon()) {
        // Dungeon separation: drop the part of the push that points against the flow field so crowding
        // spreads enemies sideways instead of cancelling their approach; never end inside a wall.
        let px2 = sep.x, py2 = sep.y;
        const fv = state.dungeonMap.getFlowVector(e.x, e.y);
        const fl = fv ? Math.hypot(fv.x, fv.y) : 0;
        if (fl > 1e-6) {
          const fx2 = fv.x / fl, fy2 = fv.y / fl;
          const along = px2 * fx2 + py2 * fy2;
          if (along < 0) { px2 -= along * fx2; py2 -= along * fy2; }
        }
        const rad = dungeonEnemyRadius(e);
        const sl = state.dungeonMap.resolveCircleCollision(e.x + px2 * dt, e.y + py2 * dt, rad);
        if (state.dungeonMap.getSDF(sl.x, sl.y) >= rad) { e.x = sl.x; e.y = sl.y; }
      } else {
        e.x = clamp(e.x + sep.x * dt, BORDER + 10, WORLD_W - BORDER - 10);
        e.y = clamp(e.y + sep.y * dt, BORDER + 10, WORLD_H - BORDER - 10);
      }
      if (e.actor) e.actor.setPosition(e.x, e.y);
    }
  }
  if (isCrimsonDungeon()) state.dungeonMap.reportEnemyPositions(liveAfter, dt, h);
  grid.rebuild(liveAfter);
  if (liveAfter.length > state.peakEnemies) state.peakEnemies = liveAfter.length;

  // Ranged enemy projectiles
  for (let i = state.enemyProjectiles.length - 1; i >= 0; i--) {
    const pr = state.enemyProjectiles[i];
    pr.x += pr.vx * dt; pr.y += pr.vy * dt; pr.ttl -= dt;
    const hitDungeonWall = isCrimsonDungeon() && !state.dungeonMap.isWalkable(pr.x, pr.y, 4);
    const outBounds = isCrimsonDungeon()
      ? (pr.x < 0 || pr.x > state.dungeonMap.width || pr.y < 0 || pr.y > state.dungeonMap.height)
      : (pr.x < BORDER || pr.x > WORLD_W - BORDER || pr.y < BORDER || pr.y > WORLD_H - BORDER);
    if (pr.ttl <= 0 || outBounds || hitDungeonWall) {
      if (hitDungeonWall) fx.burst("boltimpact", pr.x, pr.y, { count: 4, blend: "lighter" });
      state.enemyProjectiles.splice(i, 1);
      continue;
    }
    if (dist(pr.x, pr.y, h.x, h.y - 30) <= pr.r + 18) {
      hurtHeroDirect(pr.dmg, pr.iframeSec, "ranged-shot", pr.x, pr.y, false);
      state.enemyProjectiles.splice(i, 1);
    }
  }

  if (isVespera()) {
    stepVesperaWeapons(dt);
  } else if (isDrya()) {
    stepDryaWeapons(dt);
  } else {
    // sigils orbit hero
    for (const sg of state.sigils) {
      sg.behaviors[0].center = { x: h.x, y: h.y - 34 };
      sg.spin += dt * 3;
    }
    stepBehaviors(state.sigils, dt, null);
    const SGF = sigilStats().fx;
    for (const sg of state.sigils) {
      sg.y = h.y - 34 + (sg.y - (h.y - 34)) * 0.8;
      if (sg._tid) fx.trailPoint(sg._tid, sg.x, sg.y, { width: SGF.ribbonWidth, endWidth: 1, lifeSec: 0.22, colorOverLife: SGF.colorOverLife, blend: SGF.blend, maxPoints: SGF.trailLength });
    }

    // Weapon 1: Crimson Cleave
    const CL = cleaveStats();
    state.cleaveT -= dt;
    if (state.cleaveT <= 0) {
      state.cleaveT += CL.every;
      const tgts = nearestEnemies(h.x, h.y - 40, 420, 1);
      const tgt = tgts[0] || null;
      let aim;
      if (tgt) { aim = Math.atan2((tgt.y - tgt.h * 0.45) - (h.y - 40), tgt.x - h.x); h.facing = tgt.x < h.x ? -1 : 1; }
      else aim = h.facing < 0 ? Math.PI : 0;
      state.cleaveAim = aim;
      const cf = CL.fx;
      const swingCount = cf.vfxFlags.includes("doubleArc") || cf.vfxFlags.includes("evolvedNova") ? 2 : 1;
      for (let si = 0; si < swingCount; si++) {
        const sAim = si === 0 ? aim : aim + Math.PI;
        const hx = h.x + Math.cos(sAim) * 50, hy = h.y - 40 + Math.sin(sAim) * 50;
        const slash = { kind: "slash", x: hx, y: hy, aim: sAim, t: 0, life: CL.life, reach: CL.reach, half: CL.half, dmg: CL.dmg, knock: CL.knock, fx: cf, hit: new Set(), flip: Math.cos(sAim) < 0, behaviors: [despawnAfter({ ttl: CL.life })] };
        boxSprite(slash, CL.reach * 1.6, CL.reach * 1.6, false);
        state.slashes.push(slash);
        E.hits.add(slash, { group: "slash" });
        fx.slash(h.x, h.y - 40, { angle: sAim, sweep: CL.half * 2, radius: CL.reach * 0.96, thickness: Math.round(3 + cf.ribbonWidth * 1.9), lifeSec: CL.life, colorOverLife: cf.colorOverLife, blend: cf.blend });
        fx.burst("slashspark", hx, hy, { count: Math.min(12, Math.round(6 + cf.intensity * 6)), alpha: 0.42, angle: sAim, spread: CL.half * 1.2, colorOverLife: cf.colorOverLife, blend: cf.blend });
      }
      if (cf.vfxFlags.includes("evolvedNova")) {
        fx.shockwave(h.x, h.y - 40, { startRadius: CL.reach * 0.32, endRadius: CL.reach * 1.15, lifeSec: 0.32, lineWidth: 5, colorOverLife: cf.colorOverLife, blend: "lighter" });
      }
      const hx0 = h.x + Math.cos(aim) * 50, hy0 = h.y - 40 + Math.sin(aim) * 50;
      juiceLight(hx0, hy0, { color: cf.colorOverLife[1] || "#ffb347", radius: CL.reach * (1.55 + cf.intensity * 0.35), intensity: 0.95 + cf.intensity * 0.55, bloom: 0.35, life: 0.26 });
      if (isCrimsonDungeon()) {
        scarletMeltFrost(hx0, hy0 + 40, CL.reach + 50, "cleave");
      }
      if (E.audio) E.audio.play("slash", { vol: 0.7 });
    }
    stepBehaviors(state.slashes, dt, null);
    for (const sl of state.slashes) {
      sl.t += dt;
      const prog = clamp(sl.t / sl.life, 0, 1);
      sl.sweep = sl.aim + (prog - 0.5) * 0.9 * (sl.flip ? -1 : 1);
    }

    // Weapon 3: Scarlet Bolt (unlocked via level-up card)
    const BS = boltStats();
    if (BS) {
      state.boltT -= dt;
      if (state.boltT <= 0) {
        const tgts = nearestEnemies(h.x, h.y - 40, 560, BS.count);
        if (tgts.length > 0) {
          state.boltT += BS.every;
          for (let i = 0; i < BS.count; i++) {
            const tgt = tgts[i % tgts.length];
            const baseAim = Math.atan2((tgt.y - tgt.h * 0.45) - (h.y - 40), tgt.x - h.x);
            const spread = BS.count > 1 ? (i - (BS.count - 1) / 2) * 0.14 : 0;
            const ang = baseAim + spread;
            const bCfg = { kind: "bolt", _tid: "bolt-" + (state.boltTrailSeq++), x: h.x + Math.cos(ang) * 24, y: h.y - 40 + Math.sin(ang) * 24, vx: Math.cos(ang) * BS.speed, vy: Math.sin(ang) * BS.speed, angle: ang, dmg: BS.dmg, knock: BS.knock, pierceLeft: BS.pierce, fx: BS.fx, behaviors: [despawnAfter({ ttl: BS.life })] };
            const b = (isCrimsonDungeon() && state.naveV113 && state.naveV113.boltPool && state.naveV113.boltPool.acquire(bCfg)) || Object.assign(bCfg, { hit: new Set(), dead: false });
            boxSprite(b, Math.round(24 * Math.min(1.4, BS.fx.sizeScale)), Math.round(16 * Math.min(1.4, BS.fx.sizeScale)), false);
            E.hits.add(b, { group: "bolt" });
            lighting.add(b, { color: BS.fx.colorOverLife[1] || "#ff3a5a", radius: Math.round(65 + BS.fx.intensity * 35), intensity: 0.75 + BS.fx.intensity * 0.35, bloom: 0.3 });
            state.bolts.push(b);
          }
          if (E.audio) E.audio.play("bolt", { vol: 0.65 });
        } else {
          state.boltT = 0.15;
        }
      }
    }
    stepBehaviors(state.bolts, dt, null);
    for (const b of state.bolts) {
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (!b.dead && isCrimsonDungeon()) {
        const dm = state.dungeonMap;
        let hitBar = false;
        for (const bar of dm.barricades) {
          if (bar.broken) continue;
          if (dist(b.x, b.y, bar.x, bar.y) <= Math.max(bar.width || 80, bar.height || 80) * 0.55 + 14) {
            damageDungeonBarricade(bar, Math.max(18, b.dmg * 16), b.x, b.y);
            b.dead = true;
            hitBar = true;
            break;
          }
        }
        if (!hitBar && Array.isArray(state.reliquaryMonoliths)) {
          for (const rm of state.reliquaryMonoliths) {
            if (!rm.colliderActive) continue;
            if (dist(b.x, b.y, rm.x, rm.y - 28) <= rm.r + 18) {
              damageReliquaryMonolith(rm, Math.max(16, b.dmg * 14), "player", b.x, b.y);
              b.dead = true;
              hitBar = true;
              break;
            }
          }
        }
        if (!hitBar && !dm.isWalkable(b.x, b.y, 4)) {
          fx.burst("boltimpact", b.x, b.y, { count: 4, blend: "lighter" });
          b.dead = true;
        }
      }
      const bf = b.fx;
      if (!b.dead && b._tid) fx.trailPoint(b._tid, b.x, b.y, { width: bf ? bf.ribbonWidth : 7, endWidth: 1, lifeSec: 0.2, colorOverLife: bf ? bf.colorOverLife : ["#ffffff", "#ff5a8a", "#c8102e"], blend: bf ? bf.blend : "lighter", maxPoints: bf ? bf.trailLength : 12 });
    }

  }
  if (!isVespera() && !isDrya()) {
    // Engine Front Door v1.13: Spatial Grid v1 uniform hash grid broadphase for Crimson's Scarlet Nave
    const nv = isCrimsonDungeon() ? state.naveV113 : null;
    if (nv && nv.grid) {
      nv.grid.clear();
      nv.enemyById.clear();
      for (let i = 0; i < state.enemies.length; i++) {
        const e = state.enemies[i];
        if (e.dead) continue;
        const eid = "e" + i;
        nv.enemyById.set(eid, e);
        nv.grid.insert(eid, e.x, e.y, dungeonEnemyRadius(e), e.isBoss ? "boss" : "enemy");
        nv.spatialInserts += 1;
      }
      for (let i = 0; i < state.gems.length; i++) {
        const g = state.gems[i];
        nv.grid.insert("g" + i, g.x, g.y, 8, "gem");
        nv.spatialInserts += 1;
      }
      nv.spatialLastSize = nv.grid.size;
    }
    const queryEnemiesNear = (qx, qy, qr) => {
      if (nv && nv.grid) {
        nv.spatialQueries += 1;
        const ids = nv.grid.queryRadius(qx, qy, qr);
        const out = [];
        for (let i = 0; i < ids.length; i++) {
          const e = nv.enemyById.get(ids[i]);
          if (e && !e.dead) out.push(e);
        }
        return out;
      }
      return grid.queryCircle(qx, qy, qr);
    };
    // hit-check overlaps
    const slashHits = [], sigilHits = [], boltHits = [], contactHits = [];
    const SG = sigilStats();
    E.hits.update(dt);
    for (const sl of state.slashes) {
      for (const e of queryEnemiesNear(h.x, h.y - 40, sl.reach + 48)) {
        if (e.dead || sl.hit.has(e)) continue;
        if (!E.hits.overlaps(sl, e)) continue;
        const dx = e.x - h.x, dy = (e.y - e.h * 0.45) - (h.y - 40);
        const d = Math.hypot(dx, dy);
        let da = Math.atan2(dy, dx) - sl.aim;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        if (d <= sl.reach + e.r && Math.abs(da) <= sl.half) slashHits.push([sl, e]);
      }
    }
    for (const sg of state.sigils) for (const e of queryEnemiesNear(sg.x, sg.y, SG.r + 48)) {
      if (e.dead || e.sigilCd.has(sg)) continue;
      if (E.hits.overlaps(sg, e)) sigilHits.push([sg, e]);
    }
    for (const b of state.bolts) {
      if (b.dead) continue;
      for (const e of queryEnemiesNear(b.x, b.y, 48)) {
        if (e.dead) continue;
        if (E.hits.overlaps(b, e)) { boltHits.push([b, e]); break; }
      }
    }
    for (const e of queryEnemiesNear(h.x, h.y, 68)) if (!e.dead && E.hits.overlaps(h, e)) contactHits.push(e);

    for (const [sl, e] of slashHits) {
      if (e.dead || sl.hit.has(e)) continue;
      sl.hit.add(e);
      damageEnemy(e, sl.dmg, h.x, h.y - 40, { knock: sl.knock, particles: "slashspark", sound: "hit" });
      if (e.dead) {
        state.cleaveKills = (state.cleaveKills || 0) + 1;
        state.cleaveKillT = 0;
        if (state.cleaveKills >= 3 && state.cleaveKills % 3 === 0) {
          fx.burst("cleaveflare", e.x, e.y - e.h * 0.5, { count: 10, alpha: 0.42, angle: sl.aim, spread: 1.2, blend: "lighter" });
          fx.shockwave(h.x, h.y - 40, { startRadius: sl.reach * 0.45, endRadius: sl.reach * 1.22, lifeSec: 0.28, lineWidth: 4, colorOverLife: ["#ffffff", "#ffd27a", "#ff3a5a"], blend: "lighter" });
          juiceLight(e.x, e.y - e.h * 0.5, { color: "#ffd27a", radius: 200, intensity: 1.4, life: 0.3 });
          fx.shake(0.2, 0.18, { dirX: Math.cos(sl.aim), dirY: Math.sin(sl.aim) });
        }
      }
    }
    for (const [sg, e] of sigilHits) {
      if (e.dead || e.sigilCd.has(sg)) continue;
      e.sigilCd.set(sg, SG.cooldown);
      damageEnemy(e, SG.dmg, sg.x, sg.y, { knock: SG.knock, sound: "sigil" });
      juiceLight(sg.x, sg.y, { color: "#ff3a5a", radius: 170, intensity: 1.45, life: 0.26 });
      stampScarletWearKind(sg.x, sg.y, "sigil", 0.8);
      addScarletTransientLight(sg.x, sg.y, { radius: 120, intensity: 2.6, color: [1.0, 0.36, 0.55], life: 0.15, kind: "sigil" });
      scarletShockPools(sg.x, sg.y, 170);
    }
    for (const [b, e] of boltHits) {
      if (b.dead || e.dead || (b.hit && b.hit.has(e))) continue;
      if (b.hit) b.hit.add(e);
      const bf = b.fx;
      const pal = bf ? bf.colorOverLife : ["#ffffff", "#ff4d7a", "#c8102e"];
      damageEnemy(e, b.dmg, b.x - b.vx * 0.05, b.y - b.vy * 0.05, { knock: b.knock, particles: "slashspark", sound: "hit", move: "bolt" });
      const bfFlags = (bf && Array.isArray(bf.vfxFlags)) ? bf.vfxFlags : [];
      fx.burst("boltimpact", b.x, b.y, { angle: b.angle + Math.PI, spread: 1.1, colorOverLife: pal, blend: (bf && bf.blend) || "lighter" });
      if (!bf || bfFlags.includes("shockwaveOnHit") || bfFlags.includes("evolvedBarrage") || (b.pierceLeft || 1) <= 1) {
        fx.shockwave(b.x, b.y, { startRadius: 6, endRadius: bf && bf.evolved ? 72 : 52, lifeSec: 0.28, lineWidth: bf && bf.evolved ? 4.5 : 3.5, colorOverLife: pal, blend: "lighter" });
      }
      juiceLight(b.x, b.y, { color: pal[1] || "#ff4d6a", radius: bf && bf.evolved ? 185 : 150, intensity: 1.35, life: 0.26 });
      scarletMeltFrost(b.x, b.y, 70, "bolt");
      b.pierceLeft = (b.pierceLeft || 1) - 1;
      if (b.pierceLeft <= 0) {
        b.dead = true;
        lighting.remove(b);
        if (b._tid) fx.clearTrail(b._tid);
      }
    }
    for (const e of contactHits) hurtHero(e);
    // Player slashes, orbiting sigils & projectiles can smash Destructible Reliquary Monoliths across all chapters (trash-mob immune)
    if (isCrimsonDungeon() && Array.isArray(state.reliquaryMonoliths)) {
      if (state.monolithHintTimer > 0) state.monolithHintTimer = Math.max(0, state.monolithHintTimer - dt);
      for (const rm of state.reliquaryMonoliths) {
        if (rm.state === "shattered") continue;
        if (!state.monolithHintShown && rm.state === "intact" && dist(h.x, h.y, rm.x, rm.y) <= 360) {
          state.monolithHintShown = true;
          state.monolithHintTimer = 5.0;
          state.monolithHintTarget = rm;
          toasts.push(isGlacialCloisterDungeon() ? "FROST-CRYSTAL RELIQUARY · STRIKE TO SHATTER FOR FROST-WAVE & KITING LANE!" : "RELIQUARY MONOLITH · STRIKE TO SHATTER FOR BLOOD-WAVE & KITING LANE!");
        }
        for (const sl of state.slashes) {
          if (sl.hit.has(rm)) continue;
          if (dist(h.x, h.y - 24, rm.x, rm.y - 20) <= sl.reach + rm.r + 24) {
            sl.hit.add(rm);
            damageReliquaryMonolith(rm, Math.max(24, sl.dmg * 20), "player", h.x, h.y);
            if (rm.state === "shattered") break;
          }
        }
        if (rm.state === "shattered") continue;
        for (const sg of state.sigils) {
          if (dist(sg.x, sg.y, rm.x, rm.y - 16) <= SG.r + rm.r + 16) {
            damageReliquaryMonolith(rm, Math.max(10, SG.dmg * 16) * dt * 5, "player", sg.x, sg.y);
            if (rm.state === "shattered") break;
          }
        }
        if (rm.state === "shattered") continue;
        for (const b of state.bolts) {
          if (b.dead || b.simpBolt || b.hit.has(rm)) continue;
          if (dist(b.x, b.y, rm.x, rm.y - 16) <= b.r + rm.r + 8) {
            b.hit.add(rm);
            damageReliquaryMonolith(rm, Math.max(18, b.dmg * 14), "player", b.x, b.y);
            b.pierceLeft--;
            if (b.pierceLeft <= 0) { b.dead = true; lighting.remove(b); if (b._tid) fx.clearTrail(b._tid); }
            if (rm.state === "shattered") break;
          }
        }
      }
    }
    if (isCrimsonDungeon()) {
      for (const bar of state.dungeonMap.barricades) {
        if (bar.broken) continue;
        for (const sl of state.slashes) {
          if (sl.hit.has(bar)) continue;
          if (dist(h.x, h.y - 24, bar.x, bar.y) <= sl.reach + 68) {
            sl.hit.add(bar);
            damageDungeonBarricade(bar, Math.max(25, sl.dmg * 22), bar.x, bar.y);
            if (bar.broken) break;
          }
        }
        if (bar.broken) continue;
        for (const sg of state.sigils) {
          if (dist(sg.x, sg.y, bar.x, bar.y) <= SG.r + 54) {
            damageDungeonBarricade(bar, Math.max(8, SG.dmg * 14) * dt * 4, sg.x, sg.y);
            if (bar.broken) break;
          }
        }
      }
    }

    // retire finished slashes, bolts, and dead enemies
    for (let i = state.slashes.length - 1; i >= 0; i--) if (state.slashes[i].dead || state.slashes[i].t >= state.slashes[i].life) { E.hits.remove(state.slashes[i]); state.slashes.splice(i, 1); }
    for (let i = state.bolts.length - 1; i >= 0; i--) if (state.bolts[i].dead) { const db = state.bolts[i]; E.hits.remove(db); lighting.remove(db); if (db._tid) fx.clearTrail(db._tid); state.bolts.splice(i, 1); if (db._pooled && isCrimsonDungeon() && state.naveV113 && state.naveV113.boltPool) state.naveV113.boltPool.release(db); }
  }
  stepWaveChoreographyIntensity(dt);
  if (Array.isArray(state.reliquaryMonoliths)) {
    for (const rm of state.reliquaryMonoliths) {
      if (rm.recoilT > 0) rm.recoilT = Math.max(0, rm.recoilT - dt);
    }
  }
  stepJuice(dt);
  stepScarletSmartTile(dt);
  for (let i = state.enemies.length - 1; i >= 0; i--) if (state.enemies[i].dead) state.enemies.splice(i, 1);

  // magneticPickup for XP gems & Heal Chalices
  if (state.vacuumT > 0) state.vacuumT = Math.max(0, state.vacuumT - dt);
  const pullR = state.vacuumT > 0 ? 4000 : magnetRadius();
  const maxSpd = state.vacuumT > 0 ? 920 : 540;
  const pPos = { x: h.x, y: h.y - 26 };
  if (state.gems.length > 0) {
    magneticPickup(pPos, state.gems, {
      pullRadius: pullR, collectRadius: 26, accel: state.vacuumT > 0 ? 2800 : 1400, maxSpeed: maxSpd, curve: "smooth", dt, removeCollected: true,
      onCollect: (g) => { const xpAmt = fastMode ? g.xp * 3 : g.xp; gainXp(xpAmt); ev("pickup", { xp: xpAmt, level: state.level }); if (g._pooled && isCrimsonDungeon() && state.naveV113 && state.naveV113.gemPool) state.naveV113.gemPool.release(g); if (E.audio) { const pc = gemPitchChain ? gemPitchChain.trigger(state.t) : null; if (!pc || pc.played) E.audio.play("gem", { vol: 0.45, rate: pc && Number.isFinite(pc.rate) && pc.rate > 0 ? pc.rate : 1 }); } },
    });
  }
  if (state.heals.length > 0) {
    magneticPickup(pPos, state.heals, {
      pullRadius: 64, collectRadius: 28, accel: 900, maxSpeed: 320, curve: "smooth", dt, removeCollected: true,
      onCollect: (hl) => {
        const hr = prog.healPickup();
        syncHeroFromProg();
        ev("heal", { amount: hr.healed, hp: h.hp });
        if (hr && hr.healed > 0) state.popups.push({ x: h.x, y: h.y - HERO_H - 4, text: "+" + hr.healed + " HP", t: 0, color: "#7dff8b" });
        if (E.audio) E.audio.play("heal", { vol: 0.8 });
      },
    });
  }

  // hero timers + contact knockback push
  h.inv = prog.health.snapshot().iframeLeft;
  if (state.heroHitFlash > 0) state.heroHitFlash = Math.max(0, state.heroHitFlash - dt * 3.2);
  if (isCrimsonDungeon()) {
    const ks = state.dungeonMap.resolveCircleCollision(h.x + h.kx * dt, h.y + h.ky * dt, 18);
    h.x = ks.x; h.y = ks.y;
    stepDungeonPOIs();
    if (state.mode === "play") {
      stepActiveSimp(dt);
      if (state.dungeonSconces) {
        for (const sc of state.dungeonSconces) {
          if (sc._handle) {
            const fl = 0.90 + 0.14 * Math.sin(state.t * 5.4 + sc.phase) + 0.06 * Math.sin(state.t * 11.7 + sc.phase * 2.1);
            sc._handle.intensity = sc.baseIntensity * fl;
          }
        }
      }
      state.emberAcc += dt;
      if (state.emberAcc >= 0.42) {
        state.emberAcc -= 0.42;
        const vx = viewX(), vy = viewY();
        const ex = vx + ((Math.sin(state.t * 1.93) * 0.5 + 0.5) * VIEW_W);
        const ey = vy + ((Math.cos(state.t * 1.37) * 0.5 + 0.5) * VIEW_H);
        fx.burst("spark", ex, ey, { count: 1, colorOverLife: ["#ffd89a", "#ff5268", "#4a0818"], blend: "lighter" });
      }
    }
  } else {
    h.x = clamp(h.x + h.kx * dt, BORDER + EDGE_PAD, WORLD_W - BORDER - EDGE_PAD);
    h.y = clamp(h.y + h.ky * dt, EDGE_TOP, WORLD_H - BORDER - EDGE_PAD);
  }
  decayKnock(h, dt);

  for (const p of state.popups) p.t += dt;
  for (let i = state.popups.length - 1; i >= 0; i--) {
    if (state.popups[i].t > 0.9) {
      const deadP = state.popups[i];
      state.popups.splice(i, 1);
      if (deadP._pooled && isCrimsonDungeon() && state.naveV113 && state.naveV113.popupPool) state.naveV113.popupPool.release(deadP);
    }
  }
  if (E.impact) E.impact.update(dt);
  if (E.audio) E.audio.step(dt);

  if (state.mode === "play" && state.pendingLevels > 0) openLevelUp();
}

function drawPickups() {
  for (const g of state.gems) {
    const bob = Math.sin(state.t * 4.5 + g.bob) * 3;
    const sz = g.tier === "gemGold" ? 24 : g.tier === "gemPurple" ? 21 : 18;
    drawDecal(ctx, IMG.shadow, g.x, g.y + 8, sz * 0.8, sz * 0.35, 0.55);
    drawSprite(ctx, IMG[g.tier], g.x, g.y + bob, { w: sz * 0.72, h: sz });
  }
  for (const hl of state.heals) {
    const bob = Math.sin(state.t * 3.8 + hl.bob) * 3;
    drawDecal(ctx, IMG.shadow, hl.x, hl.y + 10, 22, 9, 0.65);
    drawSprite(ctx, IMG.heal, hl.x, hl.y + bob, { w: 18, h: 30 });
  }
}

function drawEnemy(e) {
  const bob = e.bobOffset;
  drawDecal(ctx, IMG.shadow, e.x, e.y + 1, e.w * 0.9, e.w * 0.32, 0.75);
  if (isConservatory() || isDrya()) {
    const rx = Math.max(18, e.w * (e.isBoss ? 0.48 : 0.42));
    const ry = Math.max(7, e.w * (e.isBoss ? 0.18 : 0.15));
    drawEllipseStroke(ctx, e.x, e.y + 1, rx, ry, { color: e.isBoss ? "#ffe066" : "#a6ff5e", width: e.isBoss ? 2.6 : 1.8, alpha: e.isBoss ? 0.82 : 0.56 });
    drawEllipseStroke(ctx, e.x, e.y + 1, rx * 0.76, ry * 0.76, { color: e.isBoss ? "#b4ff4d" : "#ecffaa", width: 1.1, alpha: e.isBoss ? 0.55 : 0.34 });
  } else if (isScarletChasmActive()) {
    const rx = Math.max(16, e.w * (e.isBoss ? 0.46 : 0.38));
    const ry = Math.max(6.5, e.w * (e.isBoss ? 0.17 : 0.14));
    const rimCol = e.isBoss ? "#b482ff" : (e.isElite ? "#9b6eff" : "#42e6d8");
    drawEllipseStroke(ctx, e.x, e.y + 1, rx + 2, ry + 1.4, { color: "#050208", width: e.isBoss ? 3.2 : 2.2, alpha: 0.82 });
    drawEllipseStroke(ctx, e.x, e.y + 1, rx, ry, { color: rimCol, width: e.isBoss ? 2.4 : 1.6, alpha: e.isBoss ? 0.86 : 0.62 });
  }
  const sq = E.impact ? (E.impact.state(e) && E.impact.state(e).squash) : null;
  const recP = (!e.isBoss && !e.isElite && e.recoilT > 0) ? clamp(e.recoilT / 0.13, 0, 1) : 0;
  const recAngle = recP * 0.24 * (e.recoilDir || 1);
  const sx = (sq ? sq.sx : 1) * (1 + recP * 0.14), sy = (sq ? sq.sy : 1) * (1 - recP * 0.10);
  withTransform(ctx, e.x, e.y, recAngle, e.facing * sx, sy, () => {
    const eImg = IMG[e.sprite];
    const isConclaveMob = isVespera() || String(e.sprite || "").startsWith("conclave");
    // Fast zero-convolution 2px directional silhouette rim (L* 68 bone #ada596 / cyan #5bb1c4)
    const eRimSilhouette = isConclaveMob
      ? "brightness(0) invert(0.68) sepia(0.85) hue-rotate(155deg) saturate(1.45)"
      : "brightness(0) invert(0.68) sepia(0.18)";
    const eLiftBright = isConclaveMob ? 1.48 : (e.sprite === "crawler" || e.sprite === "warden" || e.isBoss ? 1.72 : 2.05);
    if (eImg) {
      // Lag fix: the 3 filtered rim draws are pre-baked into one padded canvas (1 unfiltered draw).
      lagDrawRimmed(ctx, lagRimmed(eImg, eRimSilhouette, lagImgW(eImg) / Math.max(1, e.w), lagImgH(eImg) / Math.max(1, e.h)), 0, bob, e.w, e.h, 1, 1);
    }
    // Sprite Mesh Deformer v1 on heroes, bosses and elites only; regular swarm mobs use the standard fast sprite draw.
    const useMesh = eImg && isCrimsonDungeon() && (e.isBoss || e.isElite);
    if (useMesh) {
      const m = (e.isBoss || e.isElite) ? BOSS_DEFORM_MESH : ENEMY_DEFORM_MESH;
      resetMesh(m);
      applyJellyBounce(m, { phase: state.t * (e.isBoss ? 2.2 : 3.4) + (e.x * 0.02), amplitude: e.isBoss ? 0.042 : 0.028, decay: 0, anchorY: 1 });
      if (e.recoilT > 0 && e.recoilT < 0.38) {
        applyHitRecoil(m, { dirX: e.recoilDir || 1, intensity: e.isBoss ? 0.55 : 0.8, phase: e.recoilT, anchorY: 1 });
      }
      guardAndRecordMesh(m);
      drawDeformedSprite(ctx, eImg, m, { x: -e.w * 0.5, y: bob - e.h, w: e.w, h: e.h }, {
        uvInsetPx: 0.5, clampUV: true, footPlant: true, preventFoldOver: true,
        tint: isConclaveMob ? "#c8eaf2" : "#e8dfd0",
        tintAlpha: isConclaveMob ? 0.20 : 0.32,
        flash: e.flash > 0 ? clamp(e.flash * 0.85, 0, 0.9) : 0,
      });
      if (e.isBoss || e.isElite) meshDeformerStats.bossDraws++;
      else { meshDeformerStats.enemyDraws++; meshDeformEnemiesThisFrame++; }
    } else {
      if (e.whiteFlashFrames > 0) {
        drawSprite(ctx, lagFiltered(eImg, LAG_WHITE_FILTER), 0, bob, { w: e.w, h: e.h, anchorY: 1 });
        e.whiteFlashFrames--;
      } else {
        drawSprite(ctx, lagFiltered(eImg, lagLiftFilter(eLiftBright, e.flash)), 0, bob, { w: e.w, h: e.h, anchorY: 1 });
      }
    }
  });
  if (!e.isBoss && e.hp < e.maxHp && e.hurtT > 0) {
    drawBar(ctx, e.x, e.y - e.h - 10 + bob, e.w * 0.85, 5, e.hp / e.maxHp, { anchorX: 0.5, bg: "rgba(8,3,5,0.8)", fill: "#e8263f" });
  }
}

function drawSigils(behind) {
  const h = state.hero;
  for (const sg of state.sigils) {
    const isBehind = sg.y < h.y - 34;
    if (isBehind !== behind) continue;
    withTransform(ctx, sg.x, sg.y, sg.spin, 1, 1, () => {
      drawSprite(ctx, IMG.sigil, 0, 0, { w: 34, h: 44 });
    });
  }
}

function drawBolts() {
  for (const b of state.bolts) {
    withTransform(ctx, b.x, b.y, b.angle, 1, 1, () => {
      drawSprite(ctx, IMG.bolt, 0, 0, { w: 54, h: 15 });
    });
  }
}

function drawSlashes() {
  const h = state.hero;
  for (const sl of state.slashes) {
    const prog = clamp(sl.t / sl.life, 0, 1);
    const alpha = prog < 0.7 ? 1 : 1 - (prog - 0.7) / 0.3;
    const size = sl.reach * 2.1 * (0.85 + 0.2 * prog);
    const sweep = sl.sweep || sl.aim;
    // Data-driven slash arc powered by wp.toEffectsConfig(...)
    const rr = sl.reach * (0.8 + 0.2 * prog);
    const pal = (sl.fx && sl.fx.colorOverLife) || ["#fff1c8", "#ff3a5a", "#c8102e"];
    const rw = (sl.fx && sl.fx.ribbonWidth) || 5;
    if (sl.nature) {
      // Drya's Thorn Whip / Briar Cataclysm: multi-layered emerald & gilded barbed vine-lash
      drawArcStroke(ctx, h.x, h.y - 40, rr * 1.05, sweep - sl.half * 1.06, sweep + sl.half * 1.06, { color: pal[2] || "#0d7a38", width: rw * 2.1, alpha: alpha * 0.52 });
      drawArcStroke(ctx, h.x, h.y - 40, rr, sweep - sl.half, sweep + sl.half, { color: pal[1] || "#4dff88", width: rw * 1.15, alpha: alpha * 0.90 });
      drawArcStroke(ctx, h.x, h.y - 40, rr * 0.94, sweep - sl.half * 0.94, sweep + sl.half * 0.96, { color: pal[0] || "#f4ffcf", width: Math.max(2.4, rw * 0.48), alpha: alpha * 0.96 });
      if (sl.evolved) {
        drawArcStroke(ctx, h.x, h.y - 40, rr * 0.82, sweep - sl.half * 0.88, sweep + sl.half * 0.88, { color: "#ffe27a", width: Math.max(2.5, rw * 0.45), alpha: alpha * 0.85 });
      }
      const thorns = sl.evolved ? 9 : 6;
      for (let ti = 0; ti < thorns; ti++) {
        const ta = sweep - sl.half * 0.9 + (sl.half * 1.8) * (ti / (thorns - 1));
        const tx = h.x + Math.cos(ta) * rr, ty = h.y - 40 + Math.sin(ta) * rr;
        withTransform(ctx, tx, ty, ta + Math.PI / 4, 1, 1, () => {
          const ts = (sl.evolved ? 8 : 5.5) * alpha;
          drawRect(ctx, -ts * 0.5, -ts * 0.5, ts, ts, sl.evolved ? "#ffe27a" : "#b8ff88", alpha * 0.92);
        });
      }
    } else {
      withTransform(ctx, h.x, h.y - 40, sweep, sl.flip ? -1 : 1, 1, () => {
        drawSprite(ctx, IMG.slash, 30, 0, { w: size, h: size, alpha: alpha * 0.95 });
      });
      drawArcStroke(ctx, h.x, h.y - 40, rr * 1.04, sweep - sl.half * 1.05, sweep + sl.half * 1.05, { color: pal[2] || "#c8102e", width: rw * 1.8, alpha: alpha * 0.48 });
      drawArcStroke(ctx, h.x, h.y - 40, rr, sweep - sl.half, sweep + sl.half, { color: pal[1] || "#ff3a5a", width: rw * 0.95, alpha: alpha * 0.84 });
      drawArcStroke(ctx, h.x, h.y - 40, rr * 0.95, sweep - sl.half * 0.92, sweep + sl.half * 0.98, { color: pal[0] || "#fff1c8", width: Math.max(2.2, rw * 0.42), alpha: alpha * 0.96 });
    }
  }
}

let state;
let initialBootMode = AUTOSTART ? "play" : "title";
function startRun() { initialBootMode = "play"; reset(); }
function openTitle() { initialBootMode = "title"; reset(); }
function reset() {
  fx.clear();
  lighting.clear();
  resetPass4FeelCounters();
  state = {
    t: 0, tick: 0,
    hero: { x: WORLD_W / 2, y: WORLD_H / 2, vx: 0, vy: 0, hp: 20, maxHp: 20, facing: 1, moving: 0, moveBlend: 0, lean: 0, bobOffset: 0,
      behaviors: [hopBob({ rate: 12, height: 4 })] },
    landmarks: [],
    lookX: 0, lookY: 0,
    round: 0, level: 1, xp: 0, xpNext: 8, kills: 0,
    emberAcc: 0, dustAcc: 0,
    selectedWaifu, runWaifu: selectedWaifu === 1 ? "vespera" : (selectedWaifu === 2 ? "drya" : "crimson"), crimsonStage: selectedCrimsonStage, titleTeaser: "",
  };
  state.lights = [];
  state.dungeonMap = null;
  if (scarletSmartTileBridge) { scarletSmartTileBridge.destroy(); scarletSmartTileBridge = null; }
  dungeonAnalyzer = null;
  if (E.botSight && typeof E.botSight.detachMap === "function") E.botSight.detachMap();
  state.poisCollected = 0;
  state.barricadesBroken = 0;
  state.simpsFreed = 0;
  state.pendingSimp = null;
  state.activeSimp = null;
  state.dungeonSconces = [];
  state.naveV113 = null;
  state.ambientCritters = [];
  if (initialBootMode !== "title" && (state.runWaifu === "crimson" || state.runWaifu === "vespera" || state.runWaifu === "drya")) {
    const isGl = state.runWaifu === "vespera";
    const isCon = state.runWaifu === "drya";
    const dmap = createSurvivorsMap({
      preset: "classic-dungeon",
      seed: SEED + (isGl ? 202 : (isCon ? 303 : 101)),
      width: 4000,
      height: 3200,
      cellSize: 40,
      pillars: false,
      rockIslands: false,
      roomStyle: "architectural",
      idlePingSec: 0,
      sconceSpacingCells: 5,
      poiLabels: isGl ? {
        poi_hatchery_chest: "WEST GLACIAL RELIQUARY",
        poi_evolution_chest: "EAST GLACIAL RELIQUARY",
        poi_shrine_north: "FROZEN SHRINE (HASTE)",
        poi_shrine_south: "FROZEN SHRINE (FURY)",
        shrine: "FROZEN SHRINE",
      } : (isCon ? {
        poi_hatchery_chest: "WEST BOTANICAL RELIQUARY",
        poi_evolution_chest: "EAST BOTANICAL RELIQUARY",
        poi_shrine_north: "BRIAR SHRINE (HASTE)",
        poi_shrine_south: "BRIAR SHRINE (FURY)",
        shrine: "BRIAR SHRINE",
      } : {
        poi_hatchery_chest: "COVENANT RELIQUARY",
        poi_evolution_chest: "CRIMSON RELIQUARY",
        poi_shrine_north: "CAPTIVE SIMP (HASTE)",
        poi_shrine_south: "CAPTIVE SIMP (FURY)",
        shrine: "CAPTIVE SIMP",
      }),
      bossDenLabel: isGl ? "NORTH SANCTUM DAIS" : (isCon ? "WORLD-ROOT ROTUNDA" : "SANCTUM OF THE ABBOT"),
    });
    if (isGl) applyGlacialCloisterLayout(dmap);
    else if (isCon) applyConservatoryLayout(dmap);
    else if (state.crimsonStage === "reliquary") applySunkenReliquaryLayout(dmap);
    smoothDungeonStageGrid(dmap);
    state.dungeonMap = dmap;
    initScarletSmartTileBridge(dmap);
    dungeonAnalyzer = dmap.createRunAnalyzer({ snagWindowSec: 1.2, playerRadius: 18, ignoreStates: DEFAULT_IGNORE_STATES, stationaryRoles: DEFAULT_STATIONARY_ROLES });
    if (E.botSight && typeof E.botSight.attachMap === "function") {
      E.botSight.attachMap(dmap, dungeonAnalyzer, {
        hudPosition: "bottom",
        layers: { flow: true, sdf: true, snags: true, spawns: true, density: true, pois: true, hud: true },
      });
    }
    state.hero.x = dmap.start.x;
    state.hero.y = dmap.start.y;
    dmap.updateFlowField(state.hero.x, state.hero.y);
    dmap.revealFog(state.hero.x, state.hero.y, 440, 0);
    state.naveV113 = initScarletNaveV113();
    // Non-combat ambient alcove critters driven by vendored Entity Behaviors (patrol + hopBob)
    if (isGl) {
      const cs = dmap.cellSize || 40;
      const alcoveSpecs = [
        { id: "wisp_sw1", pts: [{ x: 40 * cs, y: 69 * cs }, { x: 43 * cs, y: 67 * cs }, { x: 41 * cs, y: 71 * cs }] },
        { id: "wisp_se1", pts: [{ x: 59 * cs, y: 69 * cs }, { x: 56 * cs, y: 67 * cs }, { x: 58 * cs, y: 71 * cs }] },
        { id: "wisp_w_apse1", pts: [{ x: 8 * cs, y: 38 * cs }, { x: 10 * cs, y: 42 * cs }, { x: 7.5 * cs, y: 40 * cs }] },
        { id: "wisp_w_apse2", pts: [{ x: 12 * cs, y: 29 * cs }, { x: 15 * cs, y: 31 * cs }, { x: 11 * cs, y: 32 * cs }] },
        { id: "wisp_e_apse1", pts: [{ x: 91 * cs, y: 38 * cs }, { x: 89 * cs, y: 42 * cs }, { x: 92 * cs, y: 40 * cs }] },
        { id: "wisp_e_apse2", pts: [{ x: 87 * cs, y: 29 * cs }, { x: 84 * cs, y: 31 * cs }, { x: 88 * cs, y: 32 * cs }] },
      ];
      state.ambientCritters = alcoveSpecs.map((sp, idx) => ({
        id: sp.id,
        kind: "frost_wisp",
        x: sp.pts[0].x,
        y: sp.pts[0].y,
        bobOffset: 0,
        phase: idx * 1.1,
        behaviors: [
          patrol({ waypoints: sp.pts, speed: 34 + (idx % 3) * 6, mode: "loop", waitTime: 0.4, arriveRadius: 6 }),
          hopBob({ rate: 4.5 + (idx % 2) * 0.8, height: 6, mode: "sine" }),
        ],
      }));
    }
  }
  applyStageLights();
  cam.jumpTo(state.hero.x, state.hero.y);
  setupCombat();
}

function readMove() {
  let mx = (input.down("right") ? 1 : 0) - (input.down("left") ? 1 : 0);
  let my = (input.down("down") ? 1 : 0) - (input.down("up") ? 1 : 0);
  if (mx || my) { const n = norm(mx, my); return { x: n.x, y: n.y, mag: 1, aimX: n.x }; }
  if (pointer.touch) {
    const dx = pointer.tx - pointer.tx0, dy = pointer.ty - pointer.ty0;
    const n = norm(dx, dy);
    if (n.len <= 4) return { x: 0, y: 0, mag: 0, aimX: 0 };
    return { x: n.x, y: n.y, mag: clamp((n.len - 4) / 32, 0, 1), aimX: n.x };
  }
  if (input.down("holdMouse") && pointer.inside) {
    const wx = viewX() + pointer.x, wy = viewY() + pointer.y;
    const n = norm(wx - state.hero.x, wy - (state.hero.y - 34));
    if (n.len <= 10) return { x: 0, y: 0, mag: 0, aimX: 0 };
    return { x: n.x, y: n.y, mag: 1, aimX: n.x };
  }
  return { x: 0, y: 0, mag: 0, aimX: 0 };
}

// Render interpolation (fixed 60 Hz logic -> variable display refresh): during render() the camera and moving
// entities are shown blended between the previous and current logic tick by the loop alpha, then restored.
let renderCamOverride = null;
const SMOOTH_SUBPIXEL_CAMERA = true;
const SMOOTH_RENDER_INTERP = true;
function viewX() { return (renderCamOverride ? renderCamOverride.x : cam.x) - VIEW_W / 2 + (renderCamOverride ? 0 : pass4CamPunch.ox); }
function viewY() { return (renderCamOverride ? renderCamOverride.y : cam.y) - VIEW_H / 2 + (renderCamOverride ? 0 : pass4CamPunch.oy); }

let motionPrev = null;
const MOTION_LISTS = ["enemies", "gems", "heals", "sigils", "bolts", "slashes", "enemyProjectiles", "popups", "ambientCritters"];
function captureMotionPrev() {
  if (!state || !state.hero) { motionPrev = null; return; }
  const m = { tick: state.tick, camX: cam.x, camY: cam.y, objs: new Map() };
  const put = (o) => { if (o && typeof o.x === "number" && typeof o.y === "number") m.objs.set(o, [o.x, o.y]); };
  put(state.hero);
  put(state.activeSimp);
  for (const k of MOTION_LISTS) { const arr = state[k]; if (Array.isArray(arr)) for (const o of arr) put(o); }
  motionPrev = m;
}
function beginRenderInterp(alpha) {
  if (!SMOOTH_RENDER_INTERP || !motionPrev || !state || !state.hero || state.mode === "title") return null;
  const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
  if (a >= 0.999) return null;
  const saved = [];
  // camera: skip if it teleported (stage reset / jump)
  if (Math.abs(cam.x - motionPrev.camX) < 240 && Math.abs(cam.y - motionPrev.camY) < 240) {
    renderCamOverride = { x: motionPrev.camX + (cam.x - motionPrev.camX) * a, y: motionPrev.camY + (cam.y - motionPrev.camY) * a };
  }
  for (const [o, p] of motionPrev.objs) {
    const dx = o.x - p[0], dy = o.y - p[1];
    if (Math.abs(dx) > 120 || Math.abs(dy) > 120) continue; // teleports / respawns draw at the current position
    saved.push(o, o.x, o.y);
    o.x = p[0] + dx * a;
    o.y = p[1] + dy * a;
  }
  return () => {
    renderCamOverride = null;
    for (let i = 0; i < saved.length; i += 3) { saved[i].x = saved[i + 1]; saved[i].y = saved[i + 2]; }
  };
}

function stepUi(dt) {
  toasts.tick(dt);
  scenes.step(dt);
  ui.update(dt);
  if (E.audio) E.audio.step(dt);

  // Keep the gothic cathedral backdrop alive on Title & Waifu Select (flickering braziers + rising additive embers)
  if (state.mode === "title") {
    state.t += dt;
    state.tick += 1;
    state.emberAcc += dt * 7;
    if (isCloister()) {
      state.snowAcc = (state.snowAcc || 0) + dt * 9;
      while (state.snowAcc >= 1) { state.snowAcc -= 1; fx.burst("snowfall", { x: viewX() + E.rng() * VIEW_W, y: viewY() - 10 + E.rng() * VIEW_H * 0.3 }); }
    } else if (isConservatory()) {
      state.pollenAcc = (state.pollenAcc || 0) + dt * 5;
      while (state.pollenAcc >= 1) { state.pollenAcc -= 1; fx.burst("pollen", { x: viewX() + E.rng() * VIEW_W, y: viewY() + E.rng() * VIEW_H }); }
    }
    while (state.emberAcc >= 1) {
      state.emberAcc -= 1;
      const b = state.lights[Math.floor(E.rng() * state.lights.length)];
      if (b && Math.abs(b.x - cam.x) < VIEW_W && Math.abs(b.y - cam.y) < VIEW_H) {
        if (isCloister()) fx.burst("lanternfrost", { x: b.x + (E.rng() - 0.5) * 30, y: b.y - 80 });
        else if (isConservatory()) fx.burst("lanternemerald", { x: b.x + (E.rng() - 0.5) * 30, y: b.y - 80 });
        else fx.burst("ember", { x: b.x + (E.rng() - 0.5) * 30, y: b.y - 80 });
      }
    }
    cam.follow(WORLD_W / 2, WORLD_H / 2 - 20, dt);
    fx.step(dt);
    lighting.update(dt);
  }

  if (state.uiGuard > 0) { state.uiGuard = Math.max(0, state.uiGuard - dt); pointer.clicked = null; return; }

  if (state.mode === "title") {
    if (input.pressed("pick1")) handleUiAction("waifu-0");
    else if (input.pressed("pick2")) handleUiAction("waifu-1");
    else if (input.pressed("pick3")) handleUiAction("waifu-2");
    if (input.pressed("down") || input.pressed("right")) ui.input("down");
    else if (input.pressed("up") || input.pressed("left")) ui.input("up");
    else if (input.pressed("confirm")) ui.input("confirm");
    pointer.clicked = null;
  } else if (state.mode === "pause") {
    if (input.pressed("pause")) { setMode("play"); pointer.clicked = null; return; }
    if (input.pressed("down") || input.pressed("right")) ui.input("down");
    else if (input.pressed("up") || input.pressed("left")) ui.input("up");
    else if (input.pressed("confirm")) ui.input("confirm");
    pointer.clicked = null;
  } else if (state.mode === "levelup") {
    let pick = -1;
    if (input.pressed("pick1")) pick = 0;
    else if (input.pressed("pick2")) pick = 1;
    else if (input.pressed("pick3")) pick = 2;
    else if (pointer.clicked && pointer.clicked.mode === "levelup") {
      const c = pointer.clicked;
      for (let i = 0; i < state.cards.length; i++) {
        const r = cardRect(i);
        if (c.x >= r.x && c.x <= r.x + r.w && c.y >= r.y && c.y <= r.y + r.h) { pick = i; break; }
      }
    }
    pointer.clicked = null;
    if (pick >= 0 && state.cards[pick]) applyUpgrade(state.cards[pick]);
  } else if (state.mode === "simpchoice") {
    let pick = -1;
    if (input.pressed("pick1")) pick = 0;
    else if (input.pressed("pick2")) pick = 1;
    else if (pointer.clicked && pointer.clicked.mode === "simpchoice") {
      const c = pointer.clicked;
      for (let i = 0; i < 2; i++) {
        const r = simpCardRect(i);
        if (c.x >= r.x && c.x <= r.x + r.w && c.y >= r.y && c.y <= r.y + r.h) { pick = i; break; }
      }
    }
    pointer.clicked = null;
    if (pick === 0 || pick === 1) resolveSimpChoice(pick);
  } else if (state.mode === "victory" || state.mode === "defeat") {
    if (input.pressed("pause")) { openTitle(); pointer.clicked = null; return; }
    if (input.pressed("restart")) { startRun(); pointer.clicked = null; return; }
    if (input.pressed("right") || input.pressed("down")) ui.input("down");
    else if (input.pressed("left") || input.pressed("up")) ui.input("up");
    else if (input.pressed("confirm")) ui.input("confirm");
    pointer.clicked = null;
  }
}

function step(dt) {
  if (state.mode !== "play") { stepUi(dt); return; }
  if (input.pressed("pause")) { setMode("pause"); clearPointer(); pointer.clicked = null; return; }
  scenes.step(dt);
  ui.update(dt);
  toasts.tick(dt);
  const h = state.hero;
  if (stepHitJuice(E, dt) > 0) { if (E.audio) E.audio.step(dt); return; }
  state.t += dt;
  state.tick += 1;
  if (input.pressed("restart")) { startRun(); return; }

  const spdMax = heroSpeed();
  const m = readMove();
  const tvx = m.x * spdMax * m.mag, tvy = m.y * spdMax * m.mag;
  const rate = m.mag > 0 ? HERO_ACCEL : HERO_BRAKE;
  const k = 1 - Math.exp(-rate * dt);
  h.vx = lerp(h.vx, tvx, k);
  h.vy = lerp(h.vy, tvy, k);
  if (Math.abs(h.vx) < 0.5 && !tvx) h.vx = 0;
  if (Math.abs(h.vy) < 0.5 && !tvy) h.vy = 0;
  if (isCrimsonDungeon()) {
    const dm = state.dungeonMap;
    const pSlide = dm.resolveCircleCollision(h.x + h.vx * dt, h.y + h.vy * dt, 18);
    const pm = resolveReliquaryMonolithCollision(pSlide.x, pSlide.y, 18, "hero");
    h.x = pm.x; h.y = pm.y;
    dm.updateFlowField(h.x, h.y);
    dm.revealFog(h.x, h.y, 440, state.t);
  } else {
    h.x = clamp(h.x + h.vx * dt, BORDER + EDGE_PAD, WORLD_W - BORDER - EDGE_PAD);
    h.y = clamp(h.y + h.vy * dt, EDGE_TOP, WORLD_H - BORDER - EDGE_PAD);
  }
  const speed = Math.hypot(h.vx, h.vy);
  h.moving = speed / spdMax;
  h.moveBlend = lerp(h.moveBlend, clamp(h.moving, 0, 1), 1 - Math.exp(-10 * dt));
  if (m.aimX > 0.15) h.facing = 1; else if (m.aimX < -0.15) h.facing = -1;
  h.lean = lerp(h.lean, (h.vx / spdMax) * 0.09, 1 - Math.exp(-9 * dt));

  stepCombat(dt);

  stepBehaviors([h], dt * (0.35 + 0.65 * h.moveBlend) * (h.moveBlend > 0.05 ? 1 : 0), null);
  if (isCrimsonDungeon() && state.naveV113) {
    const nv = state.naveV113;
    if (nv.anim) nv.anim.step(dt);
    if (nv.comboT > 0) nv.comboT = Math.max(0, nv.comboT - dt);
  }
  stepHeroSurfaceFootsteps(h, speed, dt);
  stepMonolithShatterPhysics(dt);
  stepCameraMicroPunch(dt);
  // Vespera & Drya: subtle movement sparkles (tick-driven, never consumes E.rng)
  if (isVespera() && h.moveBlend > 0.25 && state.tick % 5 === 0) {
    fx.burst("frostdust", h.x - h.facing * 10, h.y - 6, { blend: "lighter" });
  } else if (isDrya() && h.moveBlend > 0.25 && state.tick % 5 === 0) {
    fx.burst("leafdust", h.x - h.facing * 10, h.y - 6, { blend: "lighter" });
  }

  state.emberAcc += dt * 9;
  while (state.emberAcc >= 1) {
    state.emberAcc -= 1;
    const bs = state.landmarks.filter((l) => l.kind === "brazier");
    const b = bs[Math.floor(E.rng() * bs.length) % bs.length];
    if (b && Math.abs(b.x - cam.x) < VIEW_W && Math.abs(b.y - cam.y) < VIEW_H) {
      if (isCloister()) fx.burst("lanternfrost", { x: b.x + (E.rng() - 0.5) * 30, y: b.y - 80 });
      else if (isConservatory()) fx.burst("lanternemerald", { x: b.x + (E.rng() - 0.5) * 30, y: b.y - 80 });
      else fx.burst("ember", { x: b.x + (E.rng() - 0.5) * 30, y: b.y - 80 });
    }
  }
  state.dustAcc += dt * 5;
  while (state.dustAcc >= 1) {
    state.dustAcc -= 1;
    if (isCloister()) fx.burst("snowfall", { x: viewX() + E.rng() * VIEW_W, y: viewY() - 10 + E.rng() * VIEW_H * 0.4 });
    else if (isConservatory()) fx.burst("pollen", { x: viewX() + E.rng() * VIEW_W, y: viewY() + E.rng() * VIEW_H });
    else fx.burst("dust", { x: viewX() + E.rng() * VIEW_W, y: viewY() + E.rng() * VIEW_H });
  }
  fx.step(dt);

  const lk = 1 - Math.exp(-3 * dt);
  state.lookX = lerp(state.lookX, (h.vx / spdMax) * 70, lk);
  state.lookY = lerp(state.lookY, (h.vy / spdMax) * 50, lk);
  if (isCrimsonDungeon()) {
    cam.follow(h.x + state.lookX, h.y + state.lookY);
  } else {
    cam.follow(clamp(h.x + state.lookX, VIEW_W / 2, WORLD_W - VIEW_W / 2), clamp(h.y + state.lookY, VIEW_H / 2, WORLD_H - VIEW_H / 2));
  }
  cam.pan(dt, 0, 0);

  for (const l of state.landmarks) if (l.light) { l.light.x = l.x; }
  lighting.update(dt);
  // Snag fix: final wall-clearance pass so every dungeon enemy ends the tick outside solid walls,
  // whatever moved it (role AI, choreography steer, knockback, separation).
  if (isCrimsonDungeon()) {
    const dmEnd = state.dungeonMap;
    for (const e of state.enemies) {
      if (e.dead) continue;
      const rad = dungeonEnemyRadius(e);
      if (dmEnd.getSDF(e.x, e.y) < rad) {
        const sl = dmEnd.resolveCircleCollision(e.x, e.y, rad);
        e.x = sl.x; e.y = sl.y;
        if (e.actor) e.actor.setPosition(e.x, e.y);
      }
      const em = resolveReliquaryMonolithCollision(e.x, e.y, rad, (e.isBoss || e.role === "miniboss") ? "boss" : "trash");
      if (em.hit) { e.x = em.x; e.y = em.y; if (e.actor) e.actor.setPosition(e.x, e.y); }
    }
  }
  if (state.hero) {
    if (state.hero.recoilT > 0) { state.hero.recoilT += dt; if (state.hero.recoilT > 0.45) state.hero.recoilT = 0; }
    if (state.hero.swingT > 0) { state.hero.swingT += dt; if (state.hero.swingT > 0.50) state.hero.swingT = 0; }
  }
  for (const e of state.enemies) {
    if (e.recoilT > 0) { e.recoilT += dt; if (e.recoilT > 0.40) e.recoilT = 0; }
  }
  if (Array.isArray(state.ambientCritters) && state.ambientCritters.length) {
    stepBehaviors(state.ambientCritters, dt, null);
  }
  if (dungeonAnalyzer && isCrimsonDungeon()) {
    dungeonAnalyzer.sample({
      dt, elapsedSec: state.t,
      player: { x: h.x, y: h.y, radius: 18 },
      enemies: state.enemies.filter((e) => !e.dead).map((e) => {
        const st = e.actor ? e.actor.state : undefined;
        const isStat = Boolean(
          (st && (st === "WINDUP" || st === "RECOVERY" || st === "CAST" || st === "HOLD" || st === "CHARGE_WINDUP")) ||
          e.role === "ranged" ||
          (e._choreo && e._choreo.kind === "encirclement")
        );
        return { id: e.id, x: e.x, y: e.y, radius: dungeonEnemyRadius(e), role: e.role, speed: e.speed, state: st, stationary: isStat };
      }),
      ringIndex: prog ? prog.pacingNow().ringIndex : null,
    });
  }
}

// ---------- drawing ----------
const GOLD = "#e8c36a", GOLD_DIM = "#8a6a2e", CRIMSON = "#b3122e", INK = "#12060a";
function label(text, x, y, size, color) {
  nameTag(ctx, x, y, text, color, { font: "bold " + size + "px Georgia, 'Times New Roman', serif", stroke: INK, lineWidth: Math.max(2, size * 0.22) });
}
// Sprite System v2.7 nameTag align
function labelLeft(text, x, y, size, color) {
  nameTag(ctx, x, y, text, color, { font: "bold " + size + "px Georgia, 'Times New Roman', serif", stroke: INK, lineWidth: Math.max(2, size * 0.22), align: "left" });
}
function labelRight(text, x, y, size, color) {
  nameTag(ctx, x, y, text, color, { font: "bold " + size + "px Georgia, 'Times New Roman', serif", stroke: INK, lineWidth: Math.max(2, size * 0.22), align: "right" });
}

function drawBorder(vx, vy) {
  const B = BORDER;
  const clo = isCloister();
  const con = isConservatory();
  const wall = clo ? "#0e1a33" : (con ? "#0f2216" : "#24121a"), block = clo ? "#1b2f55" : (con ? "#1d3b27" : "#3b1e28"), blockHi = clo ? "#34568c" : (con ? "#35613f" : "#55303a"), seam = clo ? "#050a18" : (con ? "#06100a" : "#120810"), trim = clo ? "#9fc4e8" : (con ? "#8a7a3a" : GOLD_DIM);
  const band = clo ? "#2f6fc4" : (con ? "#1f8f4a" : CRIMSON);
  drawRect(ctx, 0, 0, WORLD_W, B, wall);
  drawRect(ctx, 0, WORLD_H - B, WORLD_W, B, wall);
  drawRect(ctx, 0, 0, B, WORLD_H, wall);
  drawRect(ctx, WORLD_W - B, 0, B, WORLD_H, wall);
  const P = 56;
  for (let x = Math.floor(vx / P) * P - P; x < vx + VIEW_W + P; x += P) {
    if (x + P < 0 || x > WORLD_W) continue;
    if (vy < B + 4) { drawRect(ctx, x + 3, 4, P - 6, B - 12, block); drawRect(ctx, x + 3, 4, P - 6, 2, blockHi); }
    if (vy + VIEW_H > WORLD_H - B - 4) { drawRect(ctx, x + 3 + P / 2 > WORLD_W ? x : x + 3, WORLD_H - B + 8, P - 6, B - 12, block); drawRect(ctx, x + 3, WORLD_H - 6, P - 6, 2, blockHi); }
  }
  for (let y = Math.floor(vy / P) * P - P; y < vy + VIEW_H + P; y += P) {
    if (y + P < 0 || y > WORLD_H) continue;
    if (vx < B + 4) { drawRect(ctx, 4, y + 3, B - 12, P - 6, block); drawRect(ctx, 4, y + 3, 2, P - 6, blockHi); }
    if (vx + VIEW_W > WORLD_W - B - 4) { drawRect(ctx, WORLD_W - B + 8, y + 3, B - 12, P - 6, block); drawRect(ctx, WORLD_W - 6, y + 3, 2, P - 6, blockHi); }
  }
  drawRect(ctx, B, B, WORLD_W - 2 * B, 5, seam, 0.7);
  drawRect(ctx, B, WORLD_H - B - 5, WORLD_W - 2 * B, 5, seam, 0.7);
  drawRect(ctx, B, B, 5, WORLD_H - 2 * B, seam, 0.7);
  drawRect(ctx, WORLD_W - B - 5, B, 5, WORLD_H - 2 * B, seam, 0.7);
  drawRect(ctx, 0, B - 5, WORLD_W, 5, band);
  drawRect(ctx, 0, WORLD_H - B, WORLD_W, 5, band);
  drawRect(ctx, B - 5, 0, 5, WORLD_H, band);
  drawRect(ctx, WORLD_W - B, 0, 5, WORLD_H, band);
  drawRect(ctx, 0, B - 7, WORLD_W, 2, trim);
  drawRect(ctx, 0, WORLD_H - B + 5, WORLD_W, 2, trim);
  drawRect(ctx, B - 7, 0, 2, WORLD_H, trim);
  drawRect(ctx, WORLD_W - B + 5, 0, 2, WORLD_H, trim);
}

// Front Door v1.9 textured sprite-tiling: Crimson's adopted Sprite Maker gothic floor tile; walls keep the procedural
// walls reuse the same gothic stone tile with the theme wall trim (reads as dark stone walls). Barricade/POI cells keep procedural fills
// because brazier.png is a tall prop and POIs are already drawn by drawDungeonWorldProps.
function dungeonSprites() {
  if (!IMG.floor) return null;
  const decals = [IMG.decalMosaicScarlet, IMG.decalRubbleScarlet].filter(Boolean);
  return {
    floorSprite: IMG.floor,
    wallSprite: (!isGlacialCloisterDungeon() && (IMG.gothicWallCap || IMG.wallCapObsidian)) ? (IMG.gothicWallCap || IMG.wallCapObsidian) : (IMG.wallScarlet || IMG.floor),
    wallFacadeSprite: (!isGlacialCloisterDungeon() && (IMG.gothicWallSouth || IMG.wallFacadeGothic)) ? (IMG.gothicWallSouth || IMG.wallFacadeGothic) : (IMG.wallFacadeScarlet || null),
    barricadeSprite: IMG.barricadeScarlet || null,
    floorDecalSprites: decals,
    poiSprite: IMG.poiReliquaryScarlet || null,
    bossDenSprite: IMG.poiReliquaryScarlet || null,
    // survivors-map-v1.3 4-layer 2.5D architecture slots (bespoke Scarlet Nave art, no procedural fallbacks).
    abyssSprite: IMG.abyssScarlet || null,
    floorSprites: [IMG.floor, IMG.floorScarletV2].filter(Boolean),
    borderTrimSprite: IMG.borderTrimScarlet || null,
    carpetSprite: IMG.carpetScarlet || null,
    daisSprite: IMG.daisScarlet || null,
    wallNorthSprite: (!isGlacialCloisterDungeon() && (IMG.gothicWallCap || IMG.wallCapObsidian)) ? (IMG.gothicWallCap || IMG.wallCapObsidian) : (IMG.wallNorthScarlet || null),
    wallSideSprite: (!isGlacialCloisterDungeon() && (IMG.gothicWallCap || IMG.wallCapObsidian)) ? (IMG.gothicWallCap || IMG.wallCapObsidian) : (IMG.wallSideScarlet || null),
    wallCornerSprite: (!isGlacialCloisterDungeon() && (IMG.gothicWallCap || IMG.wallCapObsidian)) ? (IMG.gothicWallCap || IMG.wallCapObsidian) : (IMG.wallCornerScarlet || null),
    // survivors-map-v1.4: bespoke wall sconce (sprites.sconceSprite) replaces the lo-fi sconce dashes.
    sconceSprite: IMG.wallSconceScarlet || null,
    poiSpritesByKind: {
      relic_chest: IMG.poiReliquaryScarlet || null,
      evolution_chest: IMG.poiReliquaryScarlet || null,
      shrine: IMG.poiSimpScarlet || null,
      boss_altar: IMG.poiReliquaryScarlet || null,
    },
  };
}

function drawDungeonWorldProps(vx, vy) {
  if (!isCrimsonDungeon()) return;
  const dm = state.dungeonMap;
  const h = state.hero;
  const pulse = 0.65 + 0.35 * Math.sin(state.t * 3.6);
  for (const poi of dm.pois) {
    if (poi.collected) continue;
    if (poi.x + 120 < vx || poi.x - 120 > vx + VIEW_W || poi.y + 120 < vy || poi.y - 120 > vy + VIEW_H) continue;
    const isSimp = poi.kind === "shrine";
    const col = isSimp ? "#ff7096" : (poi.lightColor || "#facc15");
    const r = (poi.radius || 44) * (0.76 + 0.1 * pulse);
    drawEllipseStroke(ctx, poi.x, poi.y + 4, r, r * 0.56, { color: col, width: 2.5, alpha: 0.58 + 0.3 * pulse });
    drawEllipseStroke(ctx, poi.x, poi.y + 4, r * 1.28, r * 0.74, { color: col, width: 1.5, alpha: 0.28 + 0.2 * pulse });
    const bob = Math.sin(state.t * 3.2 + poi.x * 0.02) * 3.5;
    label(poi.label.toUpperCase(), poi.x, poi.y - 40 + bob * 0.4, 11, col);
  }
  // Render breakable shortcut barricade indicators & HP bars
  for (const bar of dm.barricades) {
    if (bar.broken) continue;
    if (bar.x + 160 < vx || bar.x - 160 > vx + VIEW_W || bar.y + 160 < vy || bar.y - 160 > vy + VIEW_H) continue;
    const d = dist(h.x, h.y, bar.x, bar.y);
    if (bar.hp < bar.maxHp || d < 300) {
      drawBar(ctx, bar.x - 36, bar.y - 32, 72, 8, bar.hp / bar.maxHp, { bg: "#1c0a08", fill: "#f59e0b" });
      label("BREAKABLE SHORTCUT", bar.x, bar.y - 40, 10, "#ffd27a");
    }
  }
}

function drawLandmark(l) {
  const clo = isCloister();
  const con = isConservatory();
  if (l.kind === "rune") {
    if (con && IMG.rootSeal) {
      // World-Root seals breathe softly and brighten as the rings escalate
      const ring = prog && state.mode !== "title" ? prog.pacingNow().ringIndex : 0;
      const flare = clamp(ring / 6, 0, 1);
      const pulse = clamp(0.64 + 0.18 * flare + (0.12 + 0.08 * flare) * Math.sin(state.t * (1.4 + 0.25 * ring) + l.x * 0.01), 0, 1);
      drawSprite(ctx, lagFiltered(IMG.rootSeal, "brightness(0.55) saturate(0.42)"), l.x, l.y, { w: l.w, h: l.h, alpha: clamp(pulse * 0.62, 0.32, 0.54), });
      return;
    }
    if (clo) {
      // Band 2: clamp decal-frost-seal strictly below L* 26 so floor decals never outshine enemies
      const ring = prog && state.mode !== "title" ? prog.pacingNow().ringIndex : 0;
      const flare = clamp(ring / 6, 0, 1);
      const pulse = clamp(0.52 + 0.14 * flare + (0.08 + 0.06 * flare) * Math.sin(state.t * (1.6 + 0.25 * ring) + l.x * 0.01), 0.34, 0.58);
      drawSprite(ctx, lagFiltered(IMG.frostSeal, "brightness(0.42) saturate(0.38)"), l.x, l.y, { w: l.w, h: l.h, alpha: pulse, });
      return;
    }
    const pulse = 0.54 + 0.08 * Math.sin(state.t * 1.8 + l.x * 0.01);
    drawSprite(ctx, lagFiltered(IMG.rune, "brightness(0.56) saturate(0.44)"), l.x, l.y, { w: l.w, h: l.h, alpha: pulse, });
  } else if (l.kind === "banner") {
    drawOctagonalStonePlinth(ctx, l.x, l.y - 1, { rx: 26, ry: 11, rise: 7, footMode: "pole" });
    const bImg = IMG.bannerGlacial || IMG.lantern;
    if (bImg) {
      resetMesh(PROP_DEFORM_MESH);
      applyBendSway(PROP_DEFORM_MESH, { time: state.t, phase: l.x * 0.013 + l.y * 0.007, amplitude: 0.065, frequency: 1.35, anchorY: 1 });
      guardAndRecordMesh(PROP_DEFORM_MESH);
      const bw = 60, bh = 112;
      drawDeformedSprite(ctx, bImg, PROP_DEFORM_MESH, { x: l.x - bw * 0.5, y: l.y - bh, w: bw, h: bh }, { uvInsetPx: 0.5, clampUV: true, footPlant: true, preventFoldOver: true });
      meshDeformerStats.propDraws++;
    }
  } else if (l.kind === "brazier") {
    // Carved octagonal stone plinth + tight per-foot/pedestal contact AO (eliminates floating tripod oval)
    drawOctagonalStonePlinth(ctx, l.x, (clo || con) ? (l.y - 3) : (l.y - 11), { rx: 34, ry: 14, rise: 9, footMode: (clo || con) ? "pedestal" : "tripod" });
    if (!isScarletChasmActive() && !clo && !con && IMG.aura) {
      const flicker = 0.22 + 0.04 * Math.sin(state.t * 6.8 + l.x * 0.03);
      drawDecal(ctx, IMG.aura, l.x, l.y - 2, 132, 54, flicker);
    }
    const bImg = clo ? IMG.lantern : (con && IMG.sporeLantern ? IMG.sporeLantern : IMG.brazier);
    const bw = clo ? 74 : (con ? 70 : 78), bh = clo ? 104 : (con ? 108 : 104);
    const bvx = viewX(), bvy = viewY();
    if (bImg && (isHandcraftedDungeon() || isScarletChasmActive())) {
      if (inDeformerViewport(l.x, l.y, bvx, bvy, VIEW_W, VIEW_H)) {
        const wInt = getWaveChoreographyIntensity();
        resetMesh(BRAZIER_DEFORM_MESH);
        applyBendSway(BRAZIER_DEFORM_MESH, { time: state.t, phase: l.x * 0.011, amplitude: 0.022 + 0.018 * wInt, frequency: 1.3 + 0.6 * wInt, anchorY: 1 });
        if (wInt > 0.05) {
          applyBrazierWaveSwell(BRAZIER_DEFORM_MESH, wInt, state.t, l.x * 0.017);
          meshDeformerStats.brazierWaveSwells++;
        }
        guardAndRecordMesh(BRAZIER_DEFORM_MESH);
        drawDeformedSprite(ctx, bImg, BRAZIER_DEFORM_MESH, { x: l.x - bw * 0.5, y: l.y - bh, w: bw, h: bh }, { uvInsetPx: 0.5, clampUV: true, footPlant: true, preventFoldOver: true });
        meshDeformerStats.brazierMeshDraws++;
        meshDeformerStats.propDraws++;
      } else {
        meshDeformerStats.viewportCulled++;
      }
    } else if (bImg) {
      drawSprite(ctx, bImg, l.x, l.y, { w: bw, h: bh, anchorY: 1 });
    }
  } else if (l.kind === "gothicPillar") {
    drawDecal(ctx, IMG.shadow, l.x + 5, l.y + 2, 78, 26, 0.86);
    drawDecal(ctx, IMG.shadow, l.x, l.y - 1, 52, 18, 0.68);
    const jambImg = isGlacialCloisterDungeon() && IMG.sideJambGlacial ? IMG.sideJambGlacial : IMG.sideJambScarlet;
    if (jambImg) drawSprite(ctx, jambImg, l.x, l.y + 4, { w: 54, h: 124, anchorY: 1 });
  }
}

function drawReliquarySconces(vx, vy, vw, vh) {
  if (!isHandcraftedDungeon() || !IMG.wallSconceScarlet || !Array.isArray(state.dungeonSconces)) return;
  for (const sc of state.dungeonSconces) {
    if (sc.x + 60 < vx || sc.x - 60 > vx + vw || sc.y + 60 < vy || sc.y - 60 > vy + vh) continue;
    drawSprite(ctx, IMG.wallSconceScarlet, sc.x, sc.y, { w: 28, h: 42 });
  }
}

function drawReliquaryDoorways(vx, vy, vw, vh) {
  if (!isHandcraftedDungeon() || !state.dungeonMap || !Array.isArray(state.dungeonMap._reliquaryDoorways)) return;
  const cs = state.dungeonMap.cellSize || 40;
  const jambImg = isGlacialCloisterDungeon() && IMG.sideJambGlacial ? IMG.sideJambGlacial : IMG.sideJambScarlet;
  for (const d of state.dungeonMap._reliquaryDoorways) {
    const pad = Math.max(d.spanH || 0, d.spanW || 0) * 0.6 + cs;
    if (d.x + pad < vx || d.x - pad > vx + vw || d.y + pad < vy || d.y - pad > vy + vh) continue;
    if (d.orientation === "vertical") {
      // True 2.5D upright stone side-jamb doorway (never rotated N-S arches)
      const threshW = Math.round(cs * 0.9);
      drawRect(ctx, d.x - threshW * 0.5, d.y - d.spanH * 0.5, threshW, d.spanH, isGlacialCloisterDungeon() ? "#040c18" : "#080305", 0.28);
      const postW = Math.round(cs * 0.96);
      const postH = Math.round(cs * 1.48);
      const topBaseY = d.y - d.spanH * 0.5 + 8;
      const botBaseY = d.y + d.spanH * 0.5 + 8;
      const kitPierImg = IMG.gothicButtressPier || IMG.wallPierGothic;
      const pierImg = (!isGlacialCloisterDungeon() && kitPierImg) ? kitPierImg : jambImg;
      if (pierImg) {
        // Keep each pier plate's own aspect (gothic-buttress-pier is 78x192, wall-pier-gothic 160x184)
        const kitPier = !isGlacialCloisterDungeon() && !!kitPierImg;
        const ph = kitPier ? 72 : postH;
        const pw = kitPier ? Math.round(ph * ((pierImg.naturalWidth || pierImg.width) / (pierImg.naturalHeight || pierImg.height))) : postW;
        drawSoftAOShadow(ctx, d.x - pw * 0.48, topBaseY - 4, pw * 0.96, 22, 0.65);
        drawSprite(ctx, pierImg, d.x, topBaseY, { w: pw, h: ph, anchorY: 1 });
        drawSoftAOShadow(ctx, d.x - pw * 0.48, botBaseY - 4, pw * 0.96, 22, 0.65);
        drawSprite(ctx, pierImg, d.x, botBaseY, { w: pw, h: ph, anchorY: 1 });
      }
    } else if ((IMG.gothicArchPortal2x || IMG.archLintelScarlet) && !isGlacialCloisterDungeon()) {
      const portalImg = IMG.gothicArchPortal2x || IMG.archLintelScarlet;
      const w = d.spanW + cs * 1.05;
      const h = Math.round(Math.max(cs * 1.55, w * 0.44));
      drawSprite(ctx, portalImg, d.x, d.y - h * 0.18, { w, h, alpha: 0.96 });
    }
  }
}

function drawHero() {
  const h = state.hero;
  const heroImg = isVespera() && IMG.heroVespera ? IMG.heroVespera : (isDrya() && IMG.heroDrya ? IMG.heroDrya : IMG.hero);
  const aspect = heroImg ? (heroImg.naturalWidth || heroImg.width) / (heroImg.naturalHeight || heroImg.height) : 0.9;
  const idle = 1 - h.moveBlend;
  const nv = isCrimsonDungeon() ? state.naveV113 : null;
  const animIdleWave = nv && nv.idlePlayer ? Math.sin((nv.idlePlayer.frameIndex / 4) * Math.PI * 2) * 0.012 * idle : 0;
  const animRunWave = nv && nv.runPlayer ? Math.sin((nv.runPlayer.frameIndex / 6) * Math.PI * 2) * 0.025 * h.moveBlend : 0;
  const animStrike = nv && nv.strikePlayer && nv.strikePlayer.playing ? (1 - nv.strikePlayer.frameIndex / 3) * 0.065 : 0;
  const breath = breatheScale(state.t, 2.1, 0, 0.018 * idle + 0.004, 1) + animIdleWave;
  const bob = h.bobOffset * h.moveBlend - animStrike * 18;
  const squash = 1 + 0.03 * h.moveBlend * (bob / 4) + animRunWave + animStrike;
  const shW = 70 * (1 + bob / 40);
  drawDecal(ctx, IMG.shadow, h.x, h.y + 2, shW, 24, 0.9);
  if (!(isScarletChasmActive() && renderLayer <= 3)) drawDecal(ctx, IMG.aura, h.x, h.y + 2, 92, 34, 0.55 + 0.15 * Math.sin(state.t * 2.4));
  const iBlinkOn = h.inv > 0 && Math.floor(h.inv * 18) % 2 === 0;
  // Keep Vespera & all heroes >= 0.78 opacity during i-frame blinks with a high-contrast gold/ivory rim pulse
  const blink = iBlinkOn ? 0.78 : 1;
  const dw = HERO_H * aspect / breath, dh = HERO_H * breath * squash;
  // Fast zero-convolution 2px gold/ivory (L* 80) directional silhouette rim
  const heroRimSil = iBlinkOn
    ? "brightness(0) invert(0.92) sepia(0.45) saturate(1.4)"
    : "brightness(0) invert(0.82) sepia(0.48) saturate(1.35)";
  const needsHeroLift = !isVespera(); // Vespera is already L* 52.3; Crimson (18.6) & Drya (18.4) lift into L* 44-56
  withTransform(ctx, h.x, h.y, h.lean, h.facing, 1, () => {
    if (heroImg) {
      lagDrawRimmed(ctx, lagRimmed(heroImg, heroRimSil, lagImgW(heroImg) / Math.max(1, dw), lagImgH(heroImg) / Math.max(1, dh)), 0, bob, dw, dh, 1, blink);
    }
    if (heroImg && isCrimsonDungeon()) {
      resetMesh(HERO_DEFORM_MESH);
      applyJellyBounce(HERO_DEFORM_MESH, { phase: state.t * 2.8, amplitude: 0.032 * (0.4 + 0.6 * idle), decay: 0, anchorY: 1 });
      applyBendSway(HERO_DEFORM_MESH, { time: state.t, amplitude: 0.018 + 0.014 * h.moveBlend, frequency: 1.8, anchorY: 1 });
      if (h.swingT > 0 && h.swingT < 0.48) {
        applySwingFollowThrough(HERO_DEFORM_MESH, { dirX: h.swingDir || 1, intensity: 0.72, phase: h.swingT, anchorY: 1 });
      }
      if (h.recoilT > 0 && h.recoilT < 0.42) {
        applyHitRecoil(HERO_DEFORM_MESH, { dirX: h.recoilDir || -1, intensity: 0.85, phase: h.recoilT, anchorY: 1 });
      }
      guardAndRecordMesh(HERO_DEFORM_MESH);
      drawDeformedSprite(ctx, heroImg, HERO_DEFORM_MESH, { x: -dw * 0.5, y: bob - dh, w: dw, h: dh }, {
        uvInsetPx: 0.5, clampUV: true, footPlant: true, preventFoldOver: true, alpha: blink,
        tint: needsHeroLift ? "#f5ebd6" : undefined,
        tintAlpha: needsHeroLift ? 0.34 : 0,
        flash: iBlinkOn ? 0.26 : 0,
        flashColor: "#f5e6b3",
      });
      meshDeformerStats.heroDraws++;
    } else {
      const hFilter = needsHeroLift ? "brightness(1.85) contrast(1.04)" : undefined;
      drawSprite(ctx, hFilter ? lagFiltered(heroImg, hFilter) : heroImg, 0, bob, { w: dw, h: dh, anchorY: 1, alpha: blink });
    }
  });
  if (!(isScarletChasmActive() && renderLayer <= 4)) {
    drawBar(ctx, h.x, h.y + 21, 64, 7, h.hp / h.maxHp, { anchorX: 0.5, bg: "rgba(10,4,6,0.8)", fill: isVespera() ? "#3f8fe8" : (isDrya() ? "#28d668" : "#d81f3f") });
    drawRect(ctx, h.x - 32, h.y + 21, 64, 1, GOLD_DIM);
  }
}

function fmtTime(t) {
  const s = Math.floor(t);
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}

function h0hp() { return Math.ceil(state.hero.hp); }
function shortLoadoutLabel(id, name, isEvolved) {
  const MAP = {
    cleave: "CLEAVE", sigil: "SIGIL", bolt: "BOLT",
    sanguine_nova: "NOVA", covenant_halo: "HALO", crimson_barrage: "BARRAGE",
    ice_lance: "LANCE", ice_ring: "SHARDS", ice_nova: "NOVA",
    boreal_cataclysm: "CATACLYSM", empress_crown: "CROWN", eternal_winter: "WINTER",
    thorn_whip: "WHIP", seed_pods: "SEEDS", spore_ring: "SPORES",
    briar_cataclysm: "BRIAR", worldroot_barrage: "W-ROOT", queens_canopy: "CANOPY",
    heart: isVespera() ? "FROST" : (isDrya() ? "SAP" : "VITALITY"),
    haste: isVespera() ? "GALE" : (isDrya() ? "VINES" : "FLEET"),
    magnet: isVespera() ? "PULL" : (isDrya() ? "GROWTH" : "MAGNET"),
  };
  if (isEvolved && MAP[id]) return MAP[id];
  if (MAP[id]) return MAP[id];
  return String(name || id).toUpperCase().slice(0, 7);
}

function drawGothicBrassFrame(x, y, w, h, opts = {}) {
  const rx = Math.round(x), ry = Math.round(y), rw = Math.round(w), rh = Math.round(h);
  const bg = opts.bg || "rgba(12, 5, 11, 0.94)";
  const innerBg = opts.innerBg || "rgba(24, 9, 17, 0.86)";
  const rim = opts.rim || "#cfa452";
  const hi = opts.hi || "#f7e0a3";
  const lo = opts.lo || "#6b4e1e";
  const rivet = opts.rivet !== false;
  drawRect(ctx, rx - 1, ry - 1, rw + 2, rh + 2, "#070308", 0.92);
  drawRect(ctx, rx, ry, rw, rh, bg);
  if (rw > 8 && rh > 8) drawRect(ctx, rx + 2, ry + 2, rw - 4, rh - 4, innerBg);
  drawStrokeRect(ctx, rx + 0.5, ry + 0.5, rw - 1, rh - 1, { color: rim, width: 1.6 });
  drawRect(ctx, rx + 2, ry + 1, rw - 4, 1.2, hi, 0.72);
  drawRect(ctx, rx + 1, ry + 2, 1.2, rh - 4, hi, 0.42);
  drawRect(ctx, rx + 2, ry + rh - 2.2, rw - 4, 1.4, lo, 0.9);
  drawRect(ctx, rx + rw - 2.2, ry + 2, 1.4, rh - 4, lo, 0.85);
  if (rivet && rw >= 24 && rh >= 18) {
    const rsz = 3;
    drawRect(ctx, rx + 2, ry + 2, rsz, rsz, hi, 0.9);
    drawRect(ctx, rx + rw - 5, ry + 2, rsz, rsz, hi, 0.9);
    drawRect(ctx, rx + 2, ry + rh - 5, rsz, rsz, rim, 0.85);
    drawRect(ctx, rx + rw - 5, ry + rh - 5, rsz, rsz, rim, 0.85);
  }
}

function drawSegmentedRubyHpBar(x, y, w, h, curHp, maxHp) {
  const rx = Math.round(x), ry = Math.round(y), rw = Math.round(w), rh = Math.round(h);
  const segs = 10;
  const ratio = clamp(curHp / Math.max(1, maxHp), 0, 1);
  const low = ratio <= 0.25;
  drawGothicBrassFrame(rx, ry, rw, rh, { bg: "#0d0409", innerBg: "#1b060f", rim: low ? "#ff5c6c" : "#cfa452", rivet: false });
  const padX = 4, padY = 3, gap = 2;
  const innerW = rw - padX * 2;
  const innerH = rh - padY * 2;
  const segW = (innerW - gap * (segs - 1)) / segs;
  for (let i = 0; i < segs; i++) {
    const sx = rx + padX + i * (segW + gap);
    const segFill = clamp(ratio * segs - i, 0, 1);
    drawRect(ctx, sx, ry + padY, segW, innerH, "#240812", 0.95);
    if (segFill > 0.01) {
      const fw = Math.max(1, segW * segFill);
      drawRect(ctx, sx, ry + padY, fw, innerH, low ? "#ff2e48" : "#c81838", 0.98);
      drawRect(ctx, sx, ry + padY, fw, Math.max(2, Math.round(innerH * 0.36)), low ? "#ff98a4" : "#ff6b82", 0.72);
    }
  }
}

function drawHud() {
  const crimsonHud = isScarletChasmActive();
  const xpBg = isVespera() ? "#0c1e34" : (isDrya() ? "#0b2416" : "#1c060e");
  const xpFill = isVespera() ? "#5ce1ff" : (isDrya() ? "#4dff88" : "#d92248");
  const xpEdge = isVespera() ? "#9fe8ff" : (isDrya() ? "#b8ff70" : "#e8c36a");
  const hudAccent = isVespera() ? "#6fd8ff" : (isDrya() ? "#6eff96" : GOLD);
  if (crimsonHud) {
    drawRect(ctx, 0, 0, VIEW_W, 38, "rgba(10, 4, 9, 0.93)");
    drawBar(ctx, 0, 0, VIEW_W, 9, state.xp / state.xpNext, { bg: xpBg, fill: xpFill, inset: 0, insetY: 1 });
    drawRect(ctx, 0, 8.5, VIEW_W, 1.5, "#f0d284", 0.85);
    drawRect(ctx, 0, 36.5, VIEW_W, 2, "#cfa452", 0.92);
    drawRect(ctx, 0, 38.5, VIEW_W, 1.5, "#050207", 0.95);
    drawGothicBrassFrame(8, 12, 62, 22, { bg: "#12060c", innerBg: "#260b16" });
    labelLeft("LV " + state.level, 16, 27, 13, "#fff0cc");
    drawSegmentedRubyHpBar(76, 13, 136, 20, Math.max(0, h0hp()), state.hero.maxHp);
    labelLeft("HP " + Math.max(0, h0hp()) + "/" + state.hero.maxHp, 218, 27, 12.5, state.hero.hp <= state.hero.maxHp * 0.25 ? "#ff5c6c" : "#ffd6dc");
  } else {
    drawRect(ctx, 0, 0, VIEW_W, 34, isVespera() ? "rgba(6,12,24,0.86)" : (isDrya() ? "rgba(6,18,11,0.86)" : "rgba(12,4,8,0.86)"));
    drawBar(ctx, 0, 0, VIEW_W, 12, state.xp / state.xpNext, { bg: xpBg, fill: xpFill, inset: 0, insetY: 1 });
    drawRect(ctx, 0, 11, VIEW_W, 1.5, xpEdge, 0.7);
    drawRect(ctx, 0, 33, VIEW_W, 1.5, GOLD_DIM);
    drawRect(ctx, 10, 13, 62, 19, isVespera() ? "#0a1e38" : (isDrya() ? "#0b2917" : "#240a14"), 0.92);
    drawRect(ctx, 10, 13, 62, 1.5, hudAccent);
    labelLeft("LV " + state.level, 18, 27, 14, "#f4e6c6");
    labelLeft("HP " + Math.max(0, h0hp()) + "/" + state.hero.maxHp, 82, 27, 14, state.hero.hp <= state.hero.maxHp * 0.25 ? "#ff5060" : "#ffb3bf");
  }
  const PN = prog.pacingNow();
  const ringName = String(PN.ringName || PN.ring).toUpperCase();
  const roundLabel = state.boss ? (state.boss.isFinal ? "FINAL BOSS" : "ELITE · " + state.boss.name) : (ringName + " · " + fmtTime(Math.floor(state.t)));
  if (state.activeSimp) {
    const s = state.activeSimp;
    const bx = 10, by = 42, bw = 228, bh = 28;
    drawRect(ctx, bx, by, bw, bh, "rgba(20,6,14,0.88)");
    drawStrokeRect(ctx, bx, by, bw, bh, { color: s.type.color, width: 1.5 });
    drawBar(ctx, bx + 6, by + 20, bw - 12, 5, Math.max(0, s.t / s.maxT), { bg: "#2a0c18", fill: s.type.color });
    labelLeft(s.type.shortLabel + " · " + Math.max(0, s.t).toFixed(1) + "s", bx + 8, by + 15, 11, "#ffeef4");
  }
  label(roundLabel, VIEW_W / 2, 27, 15, "#f7ebd0");
  labelRight("KILLS " + state.kills, VIEW_W - 14, 27, 14, GOLD);

  // Boss HP bar under HUD
  if (state.boss && !state.boss.dead) {
    const bw = 440, bx = (VIEW_W - bw) / 2, by = 42;
    const bossFill = state.boss.phase2
      ? (isVespera() ? "#8ae8ff" : (isDrya() ? "#d8ff4d" : "#ff6b35"))
      : (isVespera() ? "#3ea6ff" : (isDrya() ? "#4dff88" : "#e61c3d"));
    drawRect(ctx, bx - 4, by - 4, bw + 8, 34, "rgba(14,4,8,0.88)");
    drawRect(ctx, bx - 4, by - 4, bw + 8, 2, state.boss.phase2 ? "#ffe27a" : GOLD);
    drawRect(ctx, bx - 4, by + 28, bw + 8, 2, GOLD_DIM);
    drawBar(ctx, bx, by + 12, bw, 13, state.boss.hp / state.boss.maxHp, { bg: "#1c0812", fill: bossFill });
    const p2Tag = state.boss.phase2 ? "  [PHASE II]" : "";
    label(state.boss.name + p2Tag + "  " + Math.max(0, Math.ceil(state.boss.hp)) + "/" + state.boss.maxHp, VIEW_W / 2, by + 10, 12, "#ffe5a8");
  }

  // Dramatic Boss Entrance / Phase-2 Banner
  if (state.bossBanner && state.bossBanner.t > 0) {
    const bb = state.bossBanner;
    const fadeIn = Math.min(1, (bb.maxT - bb.t) / 0.22);
    const fadeOut = Math.min(1, bb.t / 0.35);
    const a = Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut)));
    const bw = 540, bh = 58, bx = (VIEW_W - bw) / 2, by = 96;
    drawRect(ctx, bx, by, bw, bh, bb.bg, 0.94 * a);
    drawStrokeRect(ctx, bx + 1.5, by + 1.5, bw - 3, bh - 3, { color: bb.accent, width: 2.5, alpha: a });
    drawRect(ctx, bx + 24, by + 35, bw - 48, 1, bb.accent, 0.55 * a);
    label(bb.title, VIEW_W / 2, by + 26, 20, "#fff4d2");
    label(bb.subtitle, VIEW_W / 2, by + 50, 10.5, bb.accent);
  }

  // Engine Front Door v1.13: Combat Mastery HUD badge (Crimson's Scarlet Nave, top-left stacked cleanly under Simp bar, clear of top-right minimap)
  if (isCrimsonDungeon() && state.naveV113 && state.mode === "play") {
    const nv = state.naveV113;
    const mx = 8, my = state.activeSimp ? 80 : 44, mw = 232, mh = 34;
    const col = NAVE_MASTERY_COLOR[nv.tier] || GOLD;
    const pct = nv.nextXp > 0 ? clamp(nv.xp / nv.nextXp, 0, 1) : 1;
    const mulPct = Math.round(((NAVE_MASTERY_MULT[nv.tier] || 1) - 1) * 100);
    if (crimsonHud) {
      drawGothicBrassFrame(mx, my, mw, mh, { rim: col });
    } else {
      drawRect(ctx, mx, my, mw, mh, "rgba(18,5,11,0.88)");
      drawStrokeRect(ctx, mx + 0.5, my + 0.5, mw - 1, mh - 1, { color: col, width: 1.4 });
    }
    labelLeft("MASTERY · " + nv.tier.toUpperCase(), mx + 9, my + 15, 10.5, col);
    labelRight(mulPct > 0 ? ("+" + mulPct + "% DMG · " + nv.xp + "/" + nv.nextXp) : (nv.xp + "/" + nv.nextXp), mx + mw - 9, my + 15, 9.5, "#f5e6cc");
    drawBar(ctx, mx + 9, my + 21, mw - 18, 6, pct, { bg: "#1a060e", fill: col });
    if (nv.comboT > 0 && nv.lastCombo) {
      labelLeft(masteryComboLabel(nv.lastCombo) + " ×" + nv.combos, mx + 2, my + mh + 13, 10, isVespera() ? "#9fe8ff" : (isDrya() ? "#9dffb8" : "#ffd87a"));
    }
  }

  // Toast banner from ui-system v3.1 (pushed below bossBanner if both active)
  const ts = toasts.state();
  const toastText = ts && (ts.visible ? ts.text : ts.current);
  if (toastText && !(state.bossBanner && state.bossBanner.t > 0)) {
    const ty = state.boss ? 92 : 52;
    const alpha = ts && typeof ts.remaining === "number" ? clamp(ts.remaining / 0.4, 0, 1) : 1;
    drawRect(ctx, VIEW_W / 2 - 210, ty - 14, 420, 26, "rgba(18,5,11," + (0.88 * alpha).toFixed(2) + ")");
    drawStrokeRect(ctx, VIEW_W / 2 - 210, ty - 14, 420, 26, { color: GOLD, width: 1.2, alpha });
    label(toastText, VIEW_W / 2, ty + 4, 12.5, "#ffe8b0");
  }

  // Compact Active-Loadout HUD bar (bottom-left, clear of bottom-right Fullscreen button)
  if (wp && state.mode === "play") {
    const bs = wp.getBuildSummary();
    const items = [];
    for (const w of bs.weapons) items.push({ kind: "w", id: w.isEvolved ? (w.evolvedRecipeId || w.id) : w.id, name: w.name, lv: w.level, max: w.maxLevel, evo: !!w.isEvolved });
    for (const p of bs.passives) items.push({ kind: "p", id: p.id, name: p.name, lv: p.level, max: p.maxLevel, evo: false });
    if (items.length > 0) {
      let lx = 10;
      const pillH = crimsonHud ? 38 : 24;
      const ly = VIEW_H - pillH - 10;
      for (const it of items) {
        const tag = shortLoadoutLabel(it.id, it.name, it.evo);
        const lvTxt = it.evo ? "EVO" : ("LV" + it.lv);
        if (crimsonHud) {
          const iconImg = (it.id && /cleave|slash|blade|heart/i.test(it.id + " " + it.name)) ? IMG.iconCleave2x
            : ((it.id && /sigil|orb|rune|bolt/i.test(it.id + " " + it.name)) ? IMG.iconSigil2x : null);
          const hasIcon = !!iconImg;
          const pillW = Math.max(hasIcon ? 114 : 84, Math.min(138, (hasIcon ? 36 : 12) + tag.length * 7 + lvTxt.length * 7 + 16));
          if (lx + pillW > VIEW_W - 190) break;
          drawGothicBrassFrame(lx, ly, pillW, pillH, {
            bg: it.evo ? "rgba(38, 22, 6, 0.96)" : (it.kind === "w" ? "rgba(16, 5, 11, 0.95)" : "rgba(12, 10, 16, 0.92)"),
            innerBg: it.evo ? "rgba(56, 32, 8, 0.92)" : (it.kind === "w" ? "rgba(30, 9, 18, 0.88)" : "rgba(20, 17, 26, 0.84)"),
            rim: it.evo ? "#ffe27a" : (it.kind === "w" ? "#d4ab55" : "#8d7e94"),
            hi: it.evo ? "#fff4c2" : (it.kind === "w" ? "#fae3a6" : "#c8bed0"),
          });
          let tx = lx + 8;
          if (hasIcon) {
            drawRect(ctx, lx + 5, ly + 5, 28, 28, "#080308", 0.96);
            drawSprite(ctx, iconImg, lx + 19, ly + 19, { w: 26, h: 26 });
            drawStrokeRect(ctx, lx + 5, ly + 5, 28, 28, { color: "#cfa452", width: 1.2 });
            tx = lx + 38;
          }
          labelLeft(tag, tx, ly + 17, 10.5, it.evo ? "#fff2b0" : "#f7ebd2");
          labelLeft(lvTxt, tx, ly + 31, 9.5, it.evo ? "#ffd859" : (it.kind === "w" ? "#e8c36a" : "#b8aec2"));
          lx += pillW + 7;
        } else {
          const pillW = Math.max(76, Math.min(108, tag.length * 7 + lvTxt.length * 7 + 22));
          if (lx + pillW > VIEW_W - 190) break;
          const bg = it.evo ? "rgba(56,34,6,0.90)" : (it.kind === "w" ? (isVespera() ? "rgba(8,22,42,0.88)" : (isDrya() ? "rgba(8,28,16,0.88)" : "rgba(28,8,16,0.88)")) : "rgba(16,14,20,0.82)");
          const bd = it.evo ? "#ffe27a" : (it.kind === "w" ? hudAccent : "#8c8290");
          drawRect(ctx, lx, ly, pillW, pillH, bg);
          drawStrokeRect(ctx, lx + 0.75, ly + 0.75, pillW - 1.5, pillH - 1.5, { color: bd, width: it.evo ? 1.8 : 1.2 });
          labelLeft(tag, lx + 6, ly + 16, 10, it.evo ? "#fff2b0" : "#f2e6d2");
          labelRight(lvTxt, lx + pillW - 6, ly + 16, 10, it.evo ? "#ffd859" : (it.kind === "w" ? hudAccent : "#c8beca"));
          lx += pillW + 5;
        }
      }
    }
  }

  // All Chapters: Always-on Fog-of-war Minimap (with POI, Barricade & Monolith icons) + Always-on Edge Indicators
  if (isCrimsonDungeon() && state.mode === "play") {
    const dm = state.dungeonMap;
    const mmW = 176, mmH = Math.round((mmW * dm.rows) / dm.cols);
    const mmX = VIEW_W - mmW - 12, mmY = crimsonHud ? 48 : 44;
    const mmLabel = isConservatoryDungeon()
      ? "OVERGROWN CONSERVATORY"
      : (isGlacialCloisterDungeon() ? "GLACIAL CLOISTER" : (isSunkenReliquary() ? "SUNKEN RELIQUARY" : "SCARLET NAVE"));
    if (crimsonHud) {
      drawGothicBrassFrame(mmX - 6, mmY - 6, mmW + 12, mmH + 28, { bg: "rgba(9, 4, 9, 0.94)", innerBg: "rgba(18, 7, 14, 0.90)" });
      dm.drawMinimap(ctx, { x: mmX, y: mmY, w: mmW, h: mmH, playerPos: state.hero });
      drawStrokeRect(ctx, mmX - 0.5, mmY - 0.5, mmW + 1, mmH + 1, { color: "#6b4e1e", width: 1.1 });
      const pct = Math.round(dm.getExplorationRatio() * 100);
      labelRight(mmLabel + " · " + pct + "%", mmX + mmW - 2, mmY + mmH + 15, 9.5, "#f5dc9f");
    } else {
      dm.drawMinimap(ctx, { x: mmX, y: mmY, w: mmW, h: mmH, playerPos: state.hero });
      drawStrokeRect(ctx, mmX - 4, mmY - 4, mmW + 8, mmH + 8, { color: GOLD_DIM, width: 1.5 });
      const pct = Math.round(dm.getExplorationRatio() * 100);
      labelRight(mmLabel + " · " + pct + "%", mmX + mmW + 2, mmY + mmH + 15, 10, "#f2d49b");
    }
    const mmSx = mmW / (dm.width || 4000);
    const mmSy = mmH / (dm.height || 3200);
    if (Array.isArray(dm.barricades)) {
      for (const bar of dm.barricades) {
        if (bar.broken) continue;
        const bx = Math.round(mmX + bar.x * mmSx);
        const by = Math.round(mmY + bar.y * mmSy);
        drawRect(ctx, bx - 2, by - 2, 4, 4, "#e09040", 0.92);
      }
    }
    if (Array.isArray(dm.pois)) {
      for (const poi of dm.pois) {
        if (poi.collected) continue;
        const px = Math.round(mmX + poi.x * mmSx);
        const py = Math.round(mmY + poi.y * mmSy);
        const isEvo = poi.kind === "evolution_chest";
        const isShrine = poi.kind === "shrine";
        const col = isEvo ? "#ffd859" : (isShrine ? (isConservatoryDungeon() ? "#68ffaa" : "#5ce1ff") : "#f59e0b");
        const sz = isEvo ? 6 : 5;
        drawRect(ctx, px - (sz >> 1), py - (sz >> 1), sz, sz, col, 0.98);
        drawStrokeRect(ctx, px - (sz >> 1) - 0.5, py - (sz >> 1) - 0.5, sz + 1, sz + 1, { color: "#120810", width: 1 });
      }
    }
    if (Array.isArray(state.reliquaryMonoliths)) {
      const mPulse = 0.5 + 0.5 * Math.sin(state.t * 8.0);
      for (const rm of state.reliquaryMonoliths) {
        if (rm.state === "shattered") continue;
        const mx = Math.round(mmX + rm.x * mmSx);
        const my = Math.round(mmY + rm.y * mmSy);
        if (rm.state === "cracked") {
          drawEllipseStroke(ctx, mx, my, 4.5 + mPulse * 2.5, 4.5 + mPulse * 2.5, { color: "#ffffff", width: 1.2, alpha: 0.9 });
          drawRect(ctx, mx - 3, my - 3, 6, 6, "#ff2855", 1.0);
        } else {
          drawRect(ctx, mx - 2.5, my - 2.5, 5, 5, "#ff5a7a", 0.98);
          drawStrokeRect(ctx, mx - 3, my - 3, 6, 6, { color: "#ffe694", width: 1 });
        }
      }
    }

    const pings = dm.getGuidancePings(state.hero, state.t, { force: true, maxPings: 3 });
    if (Array.isArray(dm.barricades)) {
      let bestBar = null, bestD = Infinity;
      for (const bar of dm.barricades) {
        if (bar.broken) continue;
        const d = Math.hypot(bar.x - state.hero.x, bar.y - state.hero.y);
        if (d < bestD) { bestD = d; bestBar = bar; }
      }
      if (bestBar && bestD > 260) {
        pings.push({
          id: bestBar.id,
          kind: "barricade",
          x: bestBar.x,
          y: bestBar.y,
          angle: Math.atan2(bestBar.y - state.hero.y, bestBar.x - state.hero.x),
          dist: Math.round(bestD),
          urgency: 0.72,
          label: bestBar.label || "BARRICADE",
          color: "#e09040",
        });
      }
    }
    const placedPings = [];
    for (const pg of pings) {
      if (Math.abs(pg.x - state.hero.x) < VIEW_W * 0.44 && Math.abs(pg.y - state.hero.y) < VIEW_H * 0.44) continue;
      const cx = VIEW_W / 2, cy = VIEW_H / 2;
      const cos = Math.cos(pg.angle), sin = Math.sin(pg.angle);
      const edgeR = Math.min((VIEW_W / 2 - 62) / Math.max(0.05, Math.abs(cos)), (VIEW_H / 2 - 68) / Math.max(0.05, Math.abs(sin)));
      let px = clamp(cx + cos * edgeR, 62, VIEW_W - 62);
      let py = clamp(cy + sin * edgeR, 64, VIEW_H - 68);
      // Avoid minimap top-right corner & de-overlap adjacent edge pills
      if (px > mmX - 48 && py < mmY + mmH + 44) py = mmY + mmH + 54;
      for (const prev of placedPings) {
        if (Math.abs(px - prev.x) < 130 && Math.abs(py - prev.y) < 34) {
          if (Math.abs(py - (VIEW_H - 68)) < 24 || Math.abs(py - 64) < 24) px = clamp(px + (px < VIEW_W / 2 ? -140 : 140), 76, VIEW_W - 76);
          else py = clamp(py + 38, 64, VIEW_H - 68);
        }
      }
      placedPings.push({ x: px, y: py });
      const pPulse = 0.65 + 0.35 * Math.sin(state.t * 5.2);
      drawEllipseStroke(ctx, px, py, 11 + pPulse * 3, 11 + pPulse * 3, { color: pg.color || "#facc15", width: 2.0, alpha: 0.78 * pg.urgency });
      drawRect(ctx, px - 3.5, py - 3.5, 7, 7, pg.color || "#facc15", 0.92);
      label(pg.label.toUpperCase() + " · " + Math.round(pg.dist / 40) + "M", px, py + 20, 8.8, pg.color || "#ffe08a");
    }
    if (state.monolithHintTimer > 0) {
      const bw = 468, bh = 28, bx = Math.round((VIEW_W - bw) / 2), by = VIEW_H - 106;
      drawGothicBrassFrame(bx, by, bw, bh, { bg: "rgba(18, 6, 14, 0.92)", innerBg: "rgba(38, 10, 24, 0.88)", rim: "#ff6b8b", hi: "#ffe694" });
      label(isGlacialCloisterDungeon() ? "FROST-CRYSTAL RELIQUARY · STRIKE TO SHATTER FOR FROST-WAVE & KITING LANE" : "RELIQUARY MONOLITH · STRIKE TO SHATTER FOR BLOOD-WAVE & KITING LANE", VIEW_W / 2, by + 18, 10, "#ffe8b8");
    }
  }

  if (pointer.touch && state.mode === "play") {
    drawArcStroke(ctx, pointer.tx0, pointer.ty0, 36, 0, Math.PI * 2, { color: "rgba(232,195,106,0.35)", width: 2 });
    const dx = pointer.tx - pointer.tx0, dy = pointer.ty - pointer.ty0;
    const n = norm(dx, dy);
    const r = Math.min(n.len, 36);
    drawArcStroke(ctx, pointer.tx0 + n.x * r, pointer.ty0 + n.y * r, 12, 0, Math.PI * 2, { color: "rgba(255,95,105,0.7)", width: 3 });
  }
}

function formatCardDeltaLines(u) {
  let raw = String(u.deltaSummary || u.description || "").trim();
  if (!raw) return ["Rank Up"];
  if (/^Unlock\s+/i.test(raw)) {
    const cleanUnlock = raw.replace(/^Unlock\s+/i, "Unlock ").replace(/\s*\(Lv\s*1\)/i, " · Lv 1");
    if (cleanUnlock.length <= 32) return [cleanUnlock];
    return ["Unlock New Weapon · Lv 1"];
  }
  const mapToken = (tok) => tok.trim()
    .replace(/\bmaxHp\b/g, "Max HP")
    .replace(/\bmoveSpeed\b/g, "Move Speed")
    .replace(/\bpickupRadius\b/g, "Pickup Range")
    .replace(/\bhealAmount\b/g, "Heal")
    .replace(/\bcritChance\b/g, "Crit")
    .replace(/\bcooldown\b/gi, "CD")
    .replace(/\bdamage\b/gi, "DMG")
    .replace(/\breach\b/gi, "Reach")
    .replace(/\barea\b/gi, "Area")
    .replace(/\bcount\b/gi, "Count")
    .replace(/\bpierce\b/gi, "Pierce")
    .replace(/\bspeed\b/gi, "Speed")
    .replace(/\bknockback\b/gi, "KB")
    .replace(/\bduration\b/gi, "Dur")
    .replace(/\bmight\b/gi, "Might")
    .replace(/\bhaste\b/gi, "Haste")
    .replace(/\barmor\b/gi, "Armor");
  const parts = raw.split(/\s*,\s*/).filter(Boolean).map(mapToken);
  const single = parts.join(" · ");
  if (single.length <= 32) return [single];
  // Pack greedily onto up to 2 crisp lines (<= 32 chars each); drop trailing low-priority stats if >2 lines
  let l1 = parts[0], idx = 1;
  while (idx < parts.length && (l1 + " · " + parts[idx]).length <= 32) {
    l1 += " · " + parts[idx];
    idx++;
  }
  if (idx >= parts.length) return [l1];
  let l2 = parts[idx++];
  while (idx < parts.length && (l2 + " · " + parts[idx]).length <= 32) {
    l2 += " · " + parts[idx];
    idx++;
  }
  return [l1, l2];
}

function drawActiveSimp() {
  const s = state.activeSimp;
  if (!s) return;
  const hop = Math.abs(Math.sin(s.bob)) * 5;
  drawDecal(ctx, IMG.shadow, s.x, s.y + 2, 44, 16, 0.72);
  drawEllipseStroke(ctx, s.x, s.y + 2, 24, 11, { color: s.type.color, width: 2, alpha: 0.78 });
  if (IMG.poiSimpScarlet) {
    drawSprite(ctx, IMG.poiSimpScarlet, s.x, s.y - hop, { w: 42, h: 58, anchorY: 1 });
  }
  label(s.type.name, s.x, s.y - 62 - hop, 9.5, s.type.color);
}

function drawSimpChoiceOverlay() {
  if (!state.pendingSimp) return;
  const { type: st, healAmt } = state.pendingSimp;
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(8,2,6,0.80)");
  label("CAPTIVE SIMP FREED!", VIEW_W / 2, 82, 26, "#ff8ca8");
  label("PRESS 1 OR 2 · OR CLICK A CHOICE", VIEW_W / 2, 108, 13, "#e6c8b8");
  const choices = [
    {
      key: "1",
      title: "CONSUME SIMP",
      badge: "INSTANT +35% MAX HP HEAL",
      accent: "#ff4066",
      desc1: "Devour the captive thrall for",
      desc2: "+" + healAmt + " HP + crimson life-drain burst.",
    },
    {
      key: "2",
      title: "LET HIM SIMP (15s)",
      badge: st.name + " COMPANION",
      accent: st.color,
      desc1: st.buffLabel,
      desc2: "Trots beside you & fires loyal bolts!",
    },
  ];
  for (let i = 0; i < 2; i++) {
    const ch = choices[i], r = simpCardRect(i);
    const hover = pointer.inside && pointer.x >= r.x && pointer.x <= r.x + r.w && pointer.y >= r.y && pointer.y <= r.y + r.h;
    drawRect(ctx, r.x, r.y, r.w, r.h, hover ? "#2e0d1b" : "#1a0710", 0.97);
    drawStrokeRect(ctx, r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3, { color: hover ? "#fff0b8" : ch.accent, width: 3 });
    drawRect(ctx, r.x + 12, r.y + 12, 30, 26, "#3a0c1e");
    drawStrokeRect(ctx, r.x + 12, r.y + 12, 30, 26, { color: ch.accent, width: 1.5 });
    label(ch.key, r.x + 27, r.y + 30, 15, "#ffe8b0");
    if (IMG.poiSimpScarlet) {
      drawSprite(ctx, IMG.poiSimpScarlet, r.x + r.w / 2, r.y + 102, { w: 78, h: 118, anchorY: 0.5 });
    }
    label(ch.title, r.x + r.w / 2, r.y + 186, 18, "#ffe8b8");
    label(ch.badge, r.x + r.w / 2, r.y + 210, 11.5, ch.accent);
    drawRect(ctx, r.x + 18, r.y + 224, r.w - 36, 1, "rgba(255,190,140,0.4)");
    label(ch.desc1, r.x + r.w / 2, r.y + 248, 11, "#f4e2d2");
    label(ch.desc2, r.x + r.w / 2, r.y + 268, 10.5, "#dfc8b8");
  }
}

function drawLevelUpOverlay() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(8,2,6,0.78)");
  label("LEVEL " + state.level + " · CHOOSE AN UPGRADE", VIEW_W / 2, 78, 24, "#ffe39c");
  label("PRESS 1 / 2 / 3 OR CLICK A CARD", VIEW_W / 2, 101, 13, "#d8bfa0");
  for (let i = 0; i < state.cards.length; i++) {
    const u = state.cards[i], r = cardRect(i);
    const isEvo = !!u.isEvolution;
    const hover = pointer.inside && pointer.x >= r.x && pointer.x <= r.x + r.w && pointer.y >= r.y && pointer.y <= r.y + r.h;
    const dryaCard = isDrya();
    const cardBg = dryaCard
      ? (isEvo ? (hover ? "#123822" : "#0b2416") : (hover ? "#112b1b" : "#091a10"))
      : (isEvo ? (hover ? "#3e1120" : "#280915") : (hover ? "#2b0d19" : "#1a0710"));
    drawRect(ctx, r.x, r.y, r.w, r.h, cardBg, 0.97);
    drawStrokeRect(ctx, r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3, { color: isEvo ? "#ffe27a" : (dryaCard ? (hover ? "#b8ffca" : "#4dff88") : (hover ? "#fff0b8" : GOLD)), width: isEvo ? 3.5 : 3 });
    if (isEvo) drawStrokeRect(ctx, r.x + 5, r.y + 5, r.w - 10, r.h - 10, { color: dryaCard ? "#4dff88" : "#ff3a6a", width: 1.5 });
    const ax = r.x + (r.w - CARD_ART_W) / 2, ay = r.y + 8;
    let artKey = CARD_ART[u.targetId] || CARD_ART[u.id];
    if (isVespera()) {
      const pid = u.targetId || u.id;
      if (pid === "heart") artKey = "cardIceHeart"; else if (pid === "haste") artKey = "cardIceHaste"; else if (pid === "magnet") artKey = "cardIceMagnet";
    } else if (dryaCard) {
      const pid = u.targetId || u.id;
      if (pid === "heart" || pid === "elixir") artKey = "cardNatureSap";
      else if (pid === "magnet") artKey = "cardNatureGrowth";
      else if (pid === "haste") artKey = "cardNatureVines";
    }
    const art = IMG[artKey];
    drawRect(ctx, ax, ay, CARD_ART_W, CARD_ART_H, "#0c0307");
    if (art) drawSpriteFrame(ctx, art, cardAnimFrame(), CARD_STRIP_FW, CARD_STRIP_FH, ax + CARD_ART_W / 2, ay + CARD_ART_H / 2, { w: CARD_ART_W, h: CARD_ART_H });
    drawStrokeRect(ctx, ax - 1, ay - 1, CARD_ART_W + 2, CARD_ART_H + 2, { color: isEvo ? "#ffe27a" : (hover ? "#fff0b8" : GOLD), width: 2 });
    // key badge
    drawRect(ctx, r.x + 11, r.y + 11, 28, 24, isEvo ? "#6e1026" : "#360d1c");
    drawStrokeRect(ctx, r.x + 11, r.y + 11, 28, 24, { color: isEvo ? "#ffe27a" : GOLD, width: 1.5 });
    label(String(i + 1), r.x + 25, r.y + 28, 14, "#ffe8b0");
    // Golden EVOLUTION READY! ribbon on evolution cards
    if (isEvo) {
      drawRect(ctx, r.x + r.w - 146, r.y + 11, 134, 22, "#7a1228", 0.96);
      drawStrokeRect(ctx, r.x + r.w - 146, r.y + 11, 134, 22, { color: "#ffe27a", width: 1.5 });
      label("EVOLUTION READY!", r.x + r.w - 79, r.y + 26, 10, "#fff2b0");
    }
    label(u.name, r.x + r.w / 2, r.y + 206, 15, isEvo ? "#fff0a8" : "#ffe6a8");
    const badge = isEvo ? "EVOLVED WEAPON" : (u.kind === "fallback" ? "INSTANT HEAL" : (u.isNew ? (u.kind === "weapon" ? "NEW WEAPON" : "NEW PASSIVE") : "LV " + u.currentLevel + " -> " + u.nextLevel));
    label(badge, r.x + r.w / 2, r.y + 228, 11, isEvo ? "#ffd166" : "#ff7d8d");
    drawRect(ctx, r.x + 14, r.y + 240, r.w - 28, 1, isEvo ? "rgba(255,220,110,0.65)" : "rgba(201,162,74,0.45)");
    const lines = formatCardDeltaLines(u);
    if (lines.length === 1) {
      label(lines[0], r.x + r.w / 2, r.y + 263, 10.5, "#f0dfc8");
    } else {
      label(lines[0], r.x + r.w / 2, r.y + 256, 10, "#f0dfc8");
      label(lines[1], r.x + r.w / 2, r.y + 271, 10, "#f0dfc8");
    }
    const syn = u.synergyHint && u.synergyHint.badge ? u.synergyHint.badge : "";
    if (syn) {
      const ready = !!u.synergyHint.evolutionReady || isEvo;
      label(syn, r.x + r.w / 2, r.y + 294, 10, ready ? "#ffe27a" : "#ff9fb2");
    }
  }
}

function ptrIn(r) {
  return pointer.inside && pointer.x >= r.x && pointer.x <= r.x + r.w && pointer.y >= r.y && pointer.y <= r.y + r.h;
}

function drawTitleOverlay() {
  // Subtle dark cathedral scrim so live embers / frost / pollen shine through behind the UI
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, isCloister() ? "rgba(3,8,22,0.62)" : (isConservatory() ? "rgba(3,16,8,0.64)" : "rgba(10,3,7,0.68)"));
  // Top title header
  label("BOOBA SURVIVORS", VIEW_W / 2, 40, 30, "#ffe4a0");
  const vSel = state.selectedWaifu === 1;
  const dSel = state.selectedWaifu === 2;
  label(vSel ? "CHAPTER II  ·  THE GLACIAL CLOISTER" : (dSel ? "CHAPTER III  ·  THE OVERGROWN CONSERVATORY" : ("CHAPTER I  ·  " + crimsonStageLabel())), VIEW_W / 2, 61, 12, vSel ? "#9fe0ff" : (dSel ? "#7dff9e" : "#ff8ca0"));
  drawRect(ctx, 220, 68, VIEW_W - 440, 1.5, GOLD_DIM);

  // Left: selected Waifu's animated bouncy showcase portrait in an ornate gothic frame
  const px = 52, py = 78, pw = 256, ph = 344;
  drawRect(ctx, px, py, pw, ph, vSel ? "#050b1a" : (dSel ? "#06160c" : "#14050b"), 0.96);
  drawStrokeRect(ctx, px + 1.5, py + 1.5, pw - 3, ph - 3, { color: vSel ? "#cfe8ff" : (dSel ? "#7dff9e" : GOLD), width: 3 });
  const art = IMG.waifuCrimson;
  const vArt = IMG.waifuVespera;
  const dArt = IMG.waifuDrya;
  const pArt = vSel ? vArt : (dSel ? dArt : art);
  if (pArt) {
    drawSpriteFrame(ctx, pArt, cardAnimFrame(), WAIFU_STRIP_FW, WAIFU_STRIP_FH, px + pw / 2, py + ph / 2, { w: 240, h: 320 });
  }
  drawStrokeRect(ctx, px + 8, py + 12, 240, 320, { color: vSel ? "#3f8fe8" : (dSel ? "#28c85a" : "#b81d38"), width: 2 });

  // Right: selected Waifu's Lore & Launch Panel (grounded in LORE.md)
  const lx = 332, ly = 78, lw = 576, lh = 344;
  if (vSel) {
    drawRect(ctx, lx, ly, lw, lh, "#07101f", 0.94);
    drawStrokeRect(ctx, lx + 1.5, ly + 1.5, lw - 3, lh - 3, { color: "#5f86b8", width: 2 });
    drawRect(ctx, lx + 16, ly + 14, 128, 20, "#0d2a52");
    drawStrokeRect(ctx, lx + 16, ly + 14, 128, 20, { color: "#cfe8ff", width: 1 });
    label("WAIFU II · SELECTED", lx + 80, ly + 28, 10, "#e6f6ff");
    labelLeft("VESPERA", lx + 28, ly + 60, 26, "#e8f6ff");
    labelLeft("THE FROZEN EMPRESS  ·  FORMER HIGH CRYOMANCER", lx + 28, ly + 80, 12, "#8fd4ff");
    drawRect(ctx, lx + 28, ly + 91, lw - 56, 1, "rgba(150,200,255,0.45)");
    labelLeft("\"They sealed her in eternal ice to silence her.", lx + 28, ly + 112, 13, "#e2f0fa");
    labelLeft("Now winter kneels only to her.\"", lx + 28, ly + 130, 13, "#e2f0fa");
    drawRect(ctx, lx + 28, ly + 144, lw - 56, 1, "rgba(150,200,255,0.28)");
    labelLeft("WEAPON:  GLACIAL LANCE (Ice Arsenal)", lx + 28, ly + 150, 11.5, "#dceefa");
    labelLeft("STAGE:     The Glacial Cloister  ·  6 Rings · 20 HP", lx + 28, ly + 165, 11.5, "#dceefa");
    labelLeft("RIVAL:     The Mirror Queen (Frostspire Conclave)", lx + 28, ly + 180, 11.5, "#a8dcff");
  } else if (dSel) {
    drawRect(ctx, lx, ly, lw, lh, "#06190e", 0.94);
    drawStrokeRect(ctx, lx + 1.5, ly + 1.5, lw - 3, lh - 3, { color: "#3aa85c", width: 2 });
    drawRect(ctx, lx + 16, ly + 14, 132, 20, "#0e3d20");
    drawStrokeRect(ctx, lx + 16, ly + 14, 132, 20, { color: "#7dff9e", width: 1 });
    label("WAIFU III · SELECTED", lx + 82, ly + 28, 10, "#d8ffe4");
    labelLeft("DRYA", lx + 28, ly + 60, 26, "#e4ffec");
    labelLeft("THE BRIAR QUEEN  ·  FORMER WORLD-ROOT PRIESTESS", lx + 28, ly + 80, 12, "#6eff96");
    drawRect(ctx, lx + 28, ly + 91, lw - 56, 1, "rgba(100,235,140,0.45)");
    labelLeft('"They sealed her in glass to drain her immortal sap.', lx + 28, ly + 112, 13, "#e0f7e6");
    labelLeft('Now the wild briar answers only to her."', lx + 28, ly + 130, 13, "#e0f7e6");
    drawRect(ctx, lx + 28, ly + 144, lw - 56, 1, "rgba(100,235,140,0.28)");
    labelLeft("WEAPON:  THORN WHIP (Nature Arsenal)", lx + 28, ly + 150, 11.5, "#d8f5df");
    labelLeft("STAGE:     The Overgrown Conservatory  ·  6 Rings · 20 HP", lx + 28, ly + 165, 11.5, "#d8f5df");
    labelLeft("RIVAL:     The Rot-Mother (Blighted Order)", lx + 28, ly + 180, 11.5, "#8cffaa");
  } else {
    drawRect(ctx, lx, ly, lw, lh, "#16060d", 0.94);
    drawStrokeRect(ctx, lx + 1.5, ly + 1.5, lw - 3, lh - 3, { color: GOLD_DIM, width: 2 });
    drawRect(ctx, lx + 16, ly + 14, 122, 20, "#3a0b1a");
    drawStrokeRect(ctx, lx + 16, ly + 14, 122, 20, { color: GOLD, width: 1 });
    label("WAIFU I · SELECTED", lx + 77, ly + 28, 10, "#ffe4a0");
    labelLeft("CRIMSON", lx + 28, ly + 60, 26, "#ffe6a8");
    labelLeft("THE HERETIC BLADE  ·  REBEL FIRST EXECUTIONER", lx + 28, ly + 80, 12, "#ff7d92");
    drawRect(ctx, lx + 28, ly + 91, lw - 56, 1, "rgba(201,162,74,0.45)");
    labelLeft("\"She broke her vows in blood.", lx + 28, ly + 112, 13, "#f4e6d2");
    labelLeft("Now the whole Sanctum wants her heart back.\"", lx + 28, ly + 130, 13, "#f4e6d2");
    drawRect(ctx, lx + 28, ly + 144, lw - 56, 1, "rgba(201,162,74,0.28)");
    labelLeft("WEAPON:  Heartblade (Crimson Cleave)", lx + 28, ly + 150, 11.5, "#f0dfc8");
    labelLeft("STAGE I:   " + (selectedCrimsonStage === "reliquary" ? "The Sunken Reliquary" : "The Scarlet Nave") + "  ·  6 Rings · 20 HP", lx + 28, ly + 165, 11.5, "#f0dfc8");
    labelLeft("RIVAL:     The Crimson Matriarch (Scarlet Covenant)", lx + 28, ly + 180, 11.5, "#ff9aa8");
  }
  {
    const meta = readMetaProgress();
    const chKey = chapterKeyForWaifu(state.selectedWaifu);
    const cg = meta.chapterGoals[chKey] || emptyChapterGoal();
    const bx = lx + 28, by = ly + 187, bw = lw - 56, bh = 28;
    const rim = vSel ? "#69a6e8" : (dSel ? "#44c270" : GOLD_DIM);
    drawGothicBrassFrame(bx, by, bw, bh, { bg: "rgba(9, 5, 11, 0.94)", innerBg: "rgba(18, 10, 16, 0.90)", rim });
    const bestTxt = "BEST: " + meta.best.kills + " KILLS · RING " + meta.best.round + " · LV " + meta.best.level + " · " + meta.best.runs + " RUNS";
    const goalTxt = "MASTERY: MONO " + cg.monoliths + "/" + CHAPTER_GOAL_TARGETS.monoliths + " · POI " + cg.pois + "/" + CHAPTER_GOAL_TARGETS.pois + " · BAR " + cg.barricades + "/" + CHAPTER_GOAL_TARGETS.barricades;
    labelLeft(bestTxt, bx + 8, by + 12, 8.8, "#ffe4a0");
    labelLeft(goalTxt, bx + 8, by + 23, 8.6, vSel ? "#9fd8ff" : (dSel ? "#8cffaa" : "#f2c6a0"));
  }

  // Primary CTA button: ENTER THE NAVE (focus index 0)
  const foc = ui.focus();
  const bEnter = TITLE_BTNS.enter;
  const hEnter = ptrIn(bEnter) || foc === 0;
  if (vSel) {
    drawRect(ctx, bEnter.x, bEnter.y, bEnter.w, bEnter.h, hEnter ? "#1d4f8f" : "#12305e", 0.98);
    drawStrokeRect(ctx, bEnter.x + 1.5, bEnter.y + 1.5, bEnter.w - 3, bEnter.h - 3, { color: hEnter ? "#e8fbff" : "#bfe6ff", width: 3 });
    label("ENTER THE CLOISTER", bEnter.x + bEnter.w / 2, bEnter.y + 27, 17, "#eefaff");
  } else if (dSel) {
    drawRect(ctx, bEnter.x, bEnter.y, bEnter.w, bEnter.h, hEnter ? "#1a6b38" : "#104524", 0.98);
    drawStrokeRect(ctx, bEnter.x + 1.5, bEnter.y + 1.5, bEnter.w - 3, bEnter.h - 3, { color: hEnter ? "#e8ffef" : "#7dff9e", width: 3 });
    label("ENTER THE CONSERVATORY", bEnter.x + bEnter.w / 2, bEnter.y + 27, 17, "#e8ffef");
  } else {
  drawRect(ctx, bEnter.x, bEnter.y, bEnter.w, bEnter.h, hEnter ? "#6e1026" : "#4a0a1b", 0.98);
  drawStrokeRect(ctx, bEnter.x + 1.5, bEnter.y + 1.5, bEnter.w - 3, bEnter.h - 3, { color: hEnter ? "#fff0b8" : GOLD, width: 3 });
  label(selectedCrimsonStage === "reliquary" ? "ENTER THE RELIQUARY" : "ENTER THE NAVE", bEnter.x + bEnter.w / 2, bEnter.y + 27, 17, "#fff4d6");
  }
  label("PRESS ENTER / SPACE OR CLICK", bEnter.x + bEnter.w / 2, bEnter.y + 41, 9, "#e6c79c");

  // Secondary buttons: MODE toggle & FULLSCREEN (focus indices 1, 2)
  const bMode = TITLE_BTNS.mode;
  const hMode = ptrIn(bMode) || foc === 1;
  drawRect(ctx, bMode.x, bMode.y, bMode.w, bMode.h, hMode ? "#2f0e1c" : "#1e0812", 0.96);
  drawStrokeRect(ctx, bMode.x + 1, bMode.y + 1, bMode.w - 2, bMode.h - 2, { color: hMode ? "#fff0b8" : GOLD_DIM, width: 2 });
  label(fastMode ? "MODE: FAST (10x)" : "MODE: NORMAL", bMode.x + bMode.w / 2, bMode.y + 24, 13, fastMode ? "#ffd878" : "#f0dfc8");

  const bFs = TITLE_BTNS.fs;
  const hFs = ptrIn(bFs) || foc === 2;
  drawRect(ctx, bFs.x, bFs.y, bFs.w, bFs.h, hFs ? "#2f0e1c" : "#1e0812", 0.96);
  drawStrokeRect(ctx, bFs.x + 1, bFs.y + 1, bFs.w - 2, bFs.h - 2, { color: hFs ? "#fff0b8" : GOLD_DIM, width: 2 });
  label("FULLSCREEN  (F)", bFs.x + bFs.w / 2, bFs.y + 24, 13, "#f0dfc8");

  if (!vSel && !dSel) {
    const bStage = TITLE_BTNS.stage;
    const hStage = ptrIn(bStage) || foc === 3;
    drawRect(ctx, bStage.x, bStage.y, bStage.w, bStage.h, hStage ? "#3c1022" : "#220815", 0.96);
    drawStrokeRect(ctx, bStage.x + 1, bStage.y + 1, bStage.w - 2, bStage.h - 2, { color: hStage ? "#fff0b8" : GOLD, width: 2 });
    const stageTxt = selectedCrimsonStage === "reliquary"
      ? "STAGE: THE SUNKEN RELIQUARY   ⇄   SWITCH TO SCARLET NAVE"
      : "STAGE: THE SCARLET NAVE   ⇄   SWITCH TO SUNKEN RELIQUARY";
    label(stageTxt, bStage.x + bStage.w / 2, bStage.y + 21, 11, "#ffe6a8");
  }
  if (state.titleTeaser) {
    label(state.titleTeaser, lx + lw / 2, ly + lh - 12, 11, "#ffd88a");
  }

  // Bottom 3-slot Waifu Roster Strip (Slot 1 Crimson + Slot 2 Vespera unlocked from the start; Slot 3 locked for Waifu #3)
  const focW = ui.focus();
  const slots = [
    { r: TITLE_BTNS.w0, idx: 0, title: "I · CRIMSON", sub: "The Heretic Blade  ·  PLAYABLE", unlocked: true, art },
    { r: TITLE_BTNS.w1, idx: 1, title: "II · VESPERA", sub: "The Frozen Empress  ·  PLAYABLE", unlocked: true, art: vArt },
    { r: TITLE_BTNS.w2, idx: 2, title: "III · DRYA", sub: "The Briar Queen  ·  PLAYABLE", unlocked: true, art: dArt },
  ];
  for (const sl of slots) {
    const hv = ptrIn(sl.r);
    const sel = sl.unlocked && state.selectedWaifu === sl.idx;
    const ice = sl.idx === 1;
    const nat = sl.idx === 2;
    const kbd = sl.unlocked && focW === 4 + sl.idx;
    let bg, bd;
    if (!sl.unlocked) { bg = hv ? "#1b0b12" : "#12060b"; bd = hv ? "#8c5c6a" : "#4a2a36"; }
    else if (ice) { bg = sel || hv ? "#0e2448" : "#08162e"; bd = sel ? "#e6f6ff" : "#7fb4e8"; }
    else if (nat) { bg = sel || hv ? "#0f3b21" : "#082213"; bd = sel ? "#9effb8" : "#42c86e"; }
    else { bg = sel || hv ? "#2c0d1a" : "#210813"; bd = sel ? "#fff0b8" : GOLD; }
    drawRect(ctx, sl.r.x, sl.r.y, sl.r.w, sl.r.h, bg, 0.95);
    drawStrokeRect(ctx, sl.r.x + 1.5, sl.r.y + 1.5, sl.r.w - 3, sl.r.h - 3, { color: bd, width: sel ? 3.5 : (sl.unlocked ? 2.5 : 1.5) });
    if (kbd) drawStrokeRect(ctx, sl.r.x + 4.5, sl.r.y + 4.5, sl.r.w - 9, sl.r.h - 9, { color: "#ffffff", width: 1.2, alpha: 0.8 });
    if (sl.unlocked && sl.art) {
      drawSpriteFrame(ctx, sl.art, cardAnimFrame(), WAIFU_STRIP_FW, WAIFU_STRIP_FH, sl.r.x + 38, sl.r.y + 43, { w: 54, h: 72 });
      drawStrokeRect(ctx, sl.r.x + 11, sl.r.y + 7, 54, 72, { color: ice ? "#9fd0ff" : (nat ? "#6eff96" : GOLD), width: 1.5 });
      labelLeft(sl.title, sl.r.x + 78, sl.r.y + 34, 14, ice ? "#e6f6ff" : (nat ? "#e4ffec" : "#ffe4a0"));
      labelLeft(sl.sub, sl.r.x + 78, sl.r.y + 56, 10.5, ice ? "#8fd4ff" : (nat ? "#6eff96" : "#ff9aa8"));
      if (sel) labelRight("SELECTED", sl.r.x + sl.r.w - 8, sl.r.y + 14, 8.5, ice ? "#bfefff" : (nat ? "#9effb8" : "#ffe4a0"));
    } else {
      drawRect(ctx, sl.r.x + 11, sl.r.y + 7, 54, 72, "#0b0408");
      drawStrokeRect(ctx, sl.r.x + 11, sl.r.y + 7, 54, 72, { color: "#4a2a36", width: 1.5 });
      label("?", sl.r.x + 38, sl.r.y + 51, 24, "#6e4656");
      labelLeft(sl.title, sl.r.x + 78, sl.r.y + 34, 13, "#9c7a88");
      labelLeft(sl.sub, sl.r.x + 78, sl.r.y + 56, 11, "#6f5360");
    }
  }
}

function drawPauseOverlay() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(8,2,6,0.78)");
  const px = 270, py = 94, pw = 420, ph = 352;
  drawRect(ctx, px, py, pw, ph, "#18060e", 0.97);
  drawStrokeRect(ctx, px + 1.5, py + 1.5, pw - 3, ph - 3, { color: GOLD, width: 3 });
  label("PAUSED", VIEW_W / 2, py + 38, 26, "#ffe4a0");
  label("CRIMSON  ·  " + crimsonStageLabel(state.crimsonStage), VIEW_W / 2, py + 58, 11, "#ff9aa8");
  drawRect(ctx, px + 28, py + 68, pw - 56, 1, "rgba(201,162,74,0.45)");

  const foc = ui.focus();
  const items = [
    { r: PAUSE_BTNS.resume,  text: "RESUME  (ESC)", primary: true },
    { r: PAUSE_BTNS.fs,      text: "FULLSCREEN  (F)", primary: false },
    { r: PAUSE_BTNS.restart, text: "RESTART RUN", primary: false },
    { r: PAUSE_BTNS.title,   text: "WAIFU SELECT", primary: false },
  ];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const hv = ptrIn(it.r) || foc === i;
    const bg = it.primary ? (hv ? "#6e1026" : "#4a0a1b") : (hv ? "#300e1d" : "#200913");
    drawRect(ctx, it.r.x, it.r.y, it.r.w, it.r.h, bg, 0.98);
    drawStrokeRect(ctx, it.r.x + 1.5, it.r.y + 1.5, it.r.w - 3, it.r.h - 3, { color: hv ? "#fff0b8" : (it.primary ? GOLD : GOLD_DIM), width: hv ? 2.5 : 1.5 });
    label(it.text, it.r.x + it.r.w / 2, it.r.y + 26, 14, hv ? "#fff4d6" : "#f0dfc8");
  }

  drawRect(ctx, px + 28, py + 282, pw - 56, 1, "rgba(201,162,74,0.3)");
  label("WASD / ARROWS: MOVE  ·  AUTO-ATTACK  ·  1-3: CARD", VIEW_W / 2, py + 306, 10, "#cbb69e");
  label("F: FULLSCREEN  ·  ESC: PAUSE", VIEW_W / 2, py + 324, 10, "#cbb69e");
}

function drawEndOverlay() {
  const win = state.mode === "victory";
  const vRun = isVespera(), dRun = isDrya();
  const accent = vRun ? "#7fe2ff" : (dRun ? "#6eff96" : "#ff6b82");
  const panelBg = vRun ? "#071122" : (dRun ? "#07190e" : "#18060e");
  const rimCol = win ? "#ffe08a" : (vRun ? "#5ab8ff" : (dRun ? "#4dff88" : CRIMSON));
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, vRun ? "rgba(4,10,22,0.82)" : (dRun ? "rgba(4,16,9,0.82)" : "rgba(14,3,8,0.84)"));

  const pw = 684, ph = 392, px = (VIEW_W - pw) / 2, py = 74;
  drawRect(ctx, px, py, pw, ph, panelBg, 0.97);
  drawStrokeRect(ctx, px + 1.5, py + 1.5, pw - 3, ph - 3, { color: rimCol, width: 3 });

  // Left: Waifu animated portrait framed in her chapter palette
  const fx0 = px + 20, fy0 = py + 20, fw = 198, fh = 264;
  drawRect(ctx, fx0, fy0, fw, fh, vRun ? "#040a16" : (dRun ? "#05120a" : "#100308"), 0.98);
  const pArt = vRun ? IMG.waifuVespera : (dRun ? IMG.waifuDrya : IMG.waifuCrimson);
  if (pArt) {
    drawSpriteFrame(ctx, pArt, cardAnimFrame(), WAIFU_STRIP_FW, WAIFU_STRIP_FH, fx0 + fw / 2, fy0 + fh / 2, { w: fw - 8, h: fh - 8 });
  }
  drawStrokeRect(ctx, fx0, fy0, fw, fh, { color: accent, width: 2 });
  const wName = vRun ? "VESPERA" : (dRun ? "DRYA" : "CRIMSON");
  const wTitle = vRun ? "THE FROZEN EMPRESS" : (dRun ? "THE BRIAR QUEEN" : "THE HERETIC BLADE");
  label(wName, fx0 + fw / 2, fy0 + fh + 22, 16, "#fff2cf");
  label(wTitle, fx0 + fw / 2, fy0 + fh + 36, 9.5, accent);
  {
    const meta = readMetaProgress();
    const chKey = chapterKeyForWaifu(state.runWaifu);
    const cg = meta.chapterGoals[chKey] || emptyChapterGoal();
    const mbx = fx0, mby = fy0 + fh + 44, mbw = fw, mbh = 56;
    drawGothicBrassFrame(mbx, mby, mbw, mbh, { bg: "rgba(9, 5, 11, 0.95)", innerBg: "rgba(18, 10, 16, 0.92)", rim: rimCol });
    label("ALL-TIME BEST · " + meta.best.runs + " RUNS", mbx + mbw / 2, mby + 13, 8.3, "#ffe4a0");
    label(meta.best.kills + " KILLS · RING " + meta.best.round + " · LV " + meta.best.level, mbx + mbw / 2, mby + 25, 8.5, "#f2e6d2");
    label("MASTERY  M:" + cg.monoliths + "/" + CHAPTER_GOAL_TARGETS.monoliths + "  P:" + cg.pois + "/" + CHAPTER_GOAL_TARGETS.pois + "  B:" + cg.barricades + "/" + CHAPTER_GOAL_TARGETS.barricades, mbx + mbw / 2, mby + 39, 8.2, accent);
    label("RUN  +" + (state.monolithsShattered || 0) + "M  +" + (state.poisCollected || 0) + "P  +" + (state.barricadesBroken || 0) + "B", mbx + mbw / 2, mby + 50, 7.8, "#cbb8a0");
  }

  // Right: Victory/Defeat header, run stats, final loadout, and interactive buttons
  const rx = px + 238, rw = pw - 258;
  labelLeft(win ? "VICTORY" : "DEFEATED", rx, py + 52, 30, win ? "#ffe394" : "#ff5a70");
  const sub = win
    ? (vRun ? "THE MIRROR QUEEN HAS FALLEN" : (dRun ? "THE ROT-MOTHER HAS FALLEN" : "THE CRIMSON MATRIARCH HAS FALLEN"))
    : (vRun ? "THE FROZEN EMPRESS FELL IN BATTLE" : (dRun ? "THE BRIAR QUEEN FELL IN BATTLE" : "THE HERETIC BLADE FELL IN BATTLE"));
  labelLeft(sub, rx, py + 74, 11.5, "#e6d2b8");
  drawRect(ctx, rx, py + 84, rw, 1, "rgba(232,195,106,0.45)");

  // Stats grid
  const PN = prog.pacingNow();
  const sRow1 = py + 108, sRow2 = py + 132;
  labelLeft("TIME  " + fmtTime(Math.floor(state.t)), rx, sRow1, 13.5, "#f7ebd0");
  labelLeft("KILLS  " + state.kills, rx + 195, sRow1, 13.5, GOLD);
  labelLeft("LEVEL  " + state.level + "  ·  RING " + PN.ringIndex, rx, sRow2, 13.5, "#f7ebd0");
  labelLeft("DAMAGE  " + Math.round(state.damageDealt), rx + 195, sRow2, 13.5, accent);
  drawRect(ctx, rx, py + 146, rw, 1, "rgba(232,195,106,0.28)");

  // Final Loadout (weapons + passives, highlighting EVOLVED in gold)
  labelLeft("FINAL LOADOUT", rx, py + 166, 11, "#d8c5a8");
  if (wp) {
    const bs = wp.getBuildSummary();
    const list = [];
    for (const w of bs.weapons) list.push({ name: w.name, lv: w.level, evo: !!w.isEvolved, kind: "w" });
    for (const p of bs.passives) list.push({ name: p.name, lv: p.level, evo: false, kind: "p" });
    const colW = Math.floor((rw - 10) / 2);
    for (let i = 0; i < Math.min(list.length, 6); i++) {
      const it = list[i];
      const col = i % 2, row = Math.floor(i / 2);
      const bx = rx + col * (colW + 10), by = py + 178 + row * 36;
      const bg = it.evo ? "rgba(62,38,6,0.92)" : (it.kind === "w" ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.03)");
      const bd = it.evo ? "#ffe27a" : (it.kind === "w" ? accent : "#7e7684");
      drawRect(ctx, bx, by, colW, 28, bg);
      drawStrokeRect(ctx, bx + 0.75, by + 0.75, colW - 1.5, 26.5, { color: bd, width: it.evo ? 1.8 : 1.1 });
      const nm = String(it.name || "").toUpperCase();
      labelLeft(nm.length > 16 ? nm.slice(0, 15) + "…" : nm, bx + 8, by + 18, 10, it.evo ? "#fff2b0" : "#f2e6d2");
      labelRight(it.evo ? "EVOLVED" : ("LV " + it.lv), bx + colW - 8, by + 18, 10, it.evo ? "#ffd859" : (it.kind === "w" ? accent : "#c6bcc8"));
    }
  }

  // Interactive buttons: PLAY AGAIN + SWITCH WAIFU
  const ready = state.uiGuard <= 0;
  const foc = ui.focus();
  const btns = [
    { r: OVER_BTNS.again, text: "PLAY AGAIN", primary: true, idx: 0 },
    { r: OVER_BTNS.title, text: "SWITCH WAIFU", primary: false, idx: 1 },
  ];
  for (const b of btns) {
    const hv = ready && (ptrIn(b.r) || foc === b.idx);
    const fill = b.primary
      ? (hv ? (vRun ? "#1a5699" : (dRun ? "#186b35" : "#8c1530")) : (vRun ? "#0f386b" : (dRun ? "#104c25" : "#5a0e20")))
      : (hv ? "#2c1a24" : "#180d14");
    const bd = hv ? "#fff0b8" : (b.primary ? rimCol : GOLD_DIM);
    drawRect(ctx, b.r.x, b.r.y, b.r.w, b.r.h, fill, ready ? 0.96 : 0.5);
    drawStrokeRect(ctx, b.r.x + 1.5, b.r.y + 1.5, b.r.w - 3, b.r.h - 3, { color: bd, width: hv ? 2.5 : 1.6 });
    label(b.text, b.r.x + b.r.w / 2, b.r.y + 25, 13.5, ready ? (hv ? "#fff8de" : "#f5e8cf") : "#887680");
  }
  label(ready ? "ENTER: PLAY AGAIN  ·  ESC: SWITCH WAIFU" : "...", rx + rw / 2, py + ph - 12, 9.5, "#bda88e");
}

function render() {
  cardRenderCount++;
  const isTitleHi = state.mode === "title";
  syncCanvasResolution(isTitleHi);
  if (isTitleHi) {
    const hs = Display.hiScale || 1;
    clearFrame(ctx, canvas.width, canvas.height, "#0b1126");
    withTransform(ctx, 0, 0, 0, hs, hs, () => {
      const vxT = Math.round(viewX()), vyT = Math.round(viewY());
      if (isScarletChasmActive()) {
        drawScarletParallaxAbyss(ctx, vxT, vyT, false);
      } else if (IMG.floor) {
        drawTiledFloor(ctx, IMG.floor, vxT, vyT, VIEW_W, VIEW_H, TILE);
      }
      drawTitleOverlay();
    });
    return;
  }
  clearFrame(ctx, VIEW_W, VIEW_H, "#0b1126");
  const shake = fx.getShakeOffset ? fx.getShakeOffset() : fx.offset();
  const vx = viewX(), vy = viewY();
  // integer-aligned camera so the combineAB mask cache and the live Smart Tile / 2D passes never disagree by 1 px
  // Smooth pacing: keep the camera sub-pixel so slow camera drift (lookahead easing) no longer snaps in 0/1 px steps.
  const camX = SMOOTH_SUBPIXEL_CAMERA ? vx : Math.round(vx), camY = SMOOTH_SUBPIXEL_CAMERA ? vy : Math.round(vy);
  meshDeformEnemiesThisFrame = 0;
  const relq = isHandcraftedDungeon();
  const dTheme = activeDungeonTheme();
  const useScarletSmartTile = isCrimsonDungeon() && !!scarletSmartTileBridge && scarletSmartTileBridge.isReady();
  const ovMode = smartTileOverview && useScarletSmartTile;
  const ovTilePx = 7;
  const ovScale = ovTilePx / (state.dungeonMap ? (state.dungeonMap.cellSize || 40) : 40);
  const ovOffX = ovMode ? Math.round((VIEW_W - state.dungeonMap.cols * ovTilePx) * 0.5) : 0;
  const ovOffY = ovMode ? Math.round((VIEW_H - state.dungeonMap.rows * ovTilePx) * 0.5) : 0;
  const useScarletChasm = isScarletChasmActive();
  const abyssTick = useScarletChasm ? Math.floor(state.t * 10) : 0;
  // Non-destructive progressive layer toggle (?layer=1 bare floor+Crimson, ?layer=2 +walls, ?layer=3 +inlays/props, ?layer=4 full game)
  if (useScarletChasm && renderLayer < 5) {
    if (scarletAbyssState.mapId !== state.dungeonMap) initScarletParallaxAbyss(state.dungeonMap);
    const lScale = ovMode ? ovScale : inspectZoom;
    const lVisW = ovMode ? state.dungeonMap.width : (VIEW_W / lScale);
    const lVisH = ovMode ? state.dungeonMap.height : (VIEW_H / lScale);
    const lCamX = ovMode ? 0 : Math.round(state.hero.x - lVisW * 0.5);
    const lCamY = ovMode ? 0 : Math.round(state.hero.y - lVisH * 0.5);
    const lTx = ovMode ? ovOffX : (-lCamX * lScale);
    const lTy = ovMode ? ovOffY : (-lCamY * lScale);
    if (renderLayer >= 2) clearFrame(ctx, VIEW_W, VIEW_H, "#0c1018");
    withTransform(ctx, lTx, lTy, 0, lScale, lScale, () => {
      if (renderLayer === 1) {
        drawScarletBareFloor1to1(ctx, lCamX, lCamY, lVisW, lVisH);
      } else {
        drawScarletWalkableFloor1to1(ctx, lCamX, lCamY, lVisW, lVisH);
        drawScarletDropOffSkirt(ctx, lCamX, lCamY, lVisW, lVisH);
      }
      // Layer 3 isolation: ONLY floor + walls + floor architecture (carpet runner + framed basins) + Crimson.
      // Braziers, sconces, inlays/shafts, props, rune landmarks, doorways, enemies, combat FX, lighting and abyss stay hidden.
      if (renderLayer >= 3) drawScarletLayer3FloorArchitecture(ctx);
      if (renderLayer === 4) {
        // Layer 4: floor medallion decals (under everything), wall sconces, split-budget lighting on the floor, then
        // base/foot Y-sorted braziers, destructible pillars and Crimson. Outer parallax abyss, enemies and combat FX stay hidden.
        drawScarletLayer4Medallions(ctx, lCamX, lCamY, lVisW, lVisH);
        drawScarletLayer4Sconces(ctx, lCamX, lCamY, lVisW, lVisH);
        drawScarletLayer4Lighting(ctx);
        drawScarletLayer4SortedProps(ctx);
      } else {
        drawHero();
      }
      if (camOn()) drawObserverWorld();
    });
    if (DBG && camOn()) {
      updateBotSight();
      DBG.drawOverlay(ctx, VIEW_W, VIEW_H, { viewX: lCamX, viewY: lCamY, edgeArrows: true });
    }
    return;
  }
  if (useScarletSmartTile) {
    withTransform(ctx, ovMode ? 0 : shake.x, ovMode ? 0 : shake.y, 0, 1, 1, () => {
      const stSprites = dungeonSprites();
      const stMaskSprites = stSprites ? {
        ...stSprites,
        ...((relq || useScarletChasm) ? { wallSprite: null, wallCapSprite: (!isGlacialCloisterDungeon() && (IMG.gothicWallCap || IMG.wallCapObsidian)) ? (IMG.gothicWallCap || IMG.wallCapObsidian) : (IMG.wallScarlet || null) } : {}),
        floorSprite: null,
        stoneFloorSprite: null,
        cavernFloorSprite: null,
        floorSprites: null,
        carpetSprite: null,
        borderTrimSprite: null,
      } : null;
      const stView = ovMode
        ? { x: -ovOffX, y: -ovOffY, w: VIEW_W, h: VIEW_H, tilePx: ovTilePx, cacheKey: "ov," + ovTilePx + "," + (state.barricadesBroken || 0) + "," + (state.poisCollected || 0) + "," + abyssTick }
        : { x: camX, y: camY, w: VIEW_W, h: VIEW_H, tilePx: state.dungeonMap.cellSize || 40, cacheKey: camX + "," + camY + "," + (state.barricadesBroken || 0) + "," + (state.poisCollected || 0) + "," + abyssTick };
      scarletSmartTileBridge.draw(
        ctx,
        stView,
        (targetCtx, floorColor) => {
          const tx = ovMode ? ovOffX : -camX;
          const ty = ovMode ? ovOffY : -camY;
          const ts = ovMode ? ovScale : 1;
          if (useScarletChasm) drawScarletParallaxAbyss(targetCtx, camX, camY, ovMode);
          withTransform(targetCtx, tx, ty, 0, ts, ts, () => {
            const useSmartMask = typeof floorColor === "string";
            const mapCam = ovMode ? { x: 0, y: 0, w: state.dungeonMap.width, h: state.dungeonMap.height } : { x: camX, y: camY, w: VIEW_W, h: VIEW_H };
            const baseTheme = useScarletChasm ? { ...dTheme, wallFill: "rgba(0,0,0,0)", wallTrim: "rgba(0,0,0,0)", wallBorder: "rgba(0,0,0,0)", wallHighlight: "rgba(0,0,0,0)", wallShadow: "rgba(0,0,0,0)" } : dTheme;
            state.dungeonMap.drawMap(targetCtx, mapCam, {
              theme: useSmartMask ? { ...baseTheme, floorPrimary: floorColor, floorSecondary: floorColor } : baseTheme,
              elapsedSec: state.t,
              wallFacadeHeight: useScarletChasm ? 0 : 34,
              wallAutoTile: !useScarletChasm,
              wallTrim: !useScarletChasm,
              abyss: !useScarletChasm,
              abyssParallax: ovMode ? 0 : 0.35,
              floorZones: !useSmartMask,
              floorVariation: !useSmartMask,
              lightShafts: !relq && !useScarletChasm,
              lightShaftColors: ["#dc2626", "#f59e0b", "#b91c3c", "#fbbf24"],
              groundMist: false,
              mistAlpha: 0.15,
              drawSconces: !relq && !useScarletChasm,
              wallShadows: !useScarletChasm,
              shadowOffset: { x: 8, y: 12 },
              shadowAlpha: 0.34,
              seamAO: !useScarletChasm,
              floorDim: useSmartMask ? 0 : 0.2,
              carpetDim: useSmartMask ? 0 : 0.22,
              wallAOHeight: 18,
              voidVignette: !useScarletChasm,
              decalDensity: relq ? 0 : 1.0,
              poiScale: 1.25,
              poiGlow: true,
              useStaticCache: !useSmartMask,
              sprites: useSmartMask ? stMaskSprites : stSprites,
            });
            // Approved Layers 1-4 interior layered cleanly over the 4-layer Parallax Abyss (combineAB preserves Smart Tile CA water, combat wear & Slots 10-15 flashes)
            if (useScarletChasm && !smartTileDebugMode) {
              drawScarletPaintedRoomPlates(targetCtx, mapCam.x, mapCam.y, mapCam.w, mapCam.h);
              drawScarletDropOffSkirt(targetCtx, mapCam.x, mapCam.y, mapCam.w, mapCam.h);
              drawScarletLayer3FloorArchitecture(targetCtx, 0.92);
              drawArchitecturalGrounding(targetCtx, mapCam.x, mapCam.y, mapCam.w, mapCam.h);
              drawBasinWaterShimmer(targetCtx, mapCam.x, mapCam.y, mapCam.w, mapCam.h);
              drawScarletLayer4Medallions(targetCtx, mapCam.x, mapCam.y, mapCam.w, mapCam.h);
              drawScarletLayer4Sconces(targetCtx, mapCam.x, mapCam.y, mapCam.w, mapCam.h);
            } else if (useScarletChasm) {
              drawScarletDropOffSkirt(targetCtx, mapCam.x, mapCam.y, mapCam.w, mapCam.h);
            }
          });
        },
        {
          lights: ovMode
            ? (isGlacialCloisterDungeon() ? [
                { x: 50 * 40, y: 65 * 40, radius: 560, intensity: 0.40, color: [0.76, 0.88, 0.96], z: 120 },
                { x: 50 * 40, y: 40 * 40, radius: 700, intensity: 0.42, color: [0.78, 0.90, 0.98], z: 140 },
                { x: 50 * 40, y: 15 * 40, radius: 580, intensity: 0.42, color: [0.74, 0.86, 0.96], z: 120 },
                { x: 17 * 40, y: 40 * 40, radius: 540, intensity: 1.30, color: [0.46, 0.86, 1.0], z: 120 },
                { x: 83 * 40, y: 40 * 40, radius: 540, intensity: 1.30, color: [0.46, 0.86, 1.0], z: 120 },
              ] : [
                { x: 50 * 40, y: 65 * 40, radius: 520, intensity: 1.35, color: [1.0, 0.56, 0.32], z: 120 },
                { x: 50 * 40, y: 40 * 40, radius: 680, intensity: 1.40, color: [1.0, 0.54, 0.36], z: 140 },
                { x: 50 * 40, y: 15 * 40, radius: 560, intensity: 1.45, color: [1.0, 0.45, 0.42], z: 120 },
                { x: 18 * 40, y: 40 * 40, radius: 520, intensity: 1.25, color: [0.65, 0.85, 1.0], z: 120 },
                { x: 82 * 40, y: 40 * 40, radius: 520, intensity: 1.25, color: [0.65, 0.85, 1.0], z: 120 },
              ])
            : collectSmartTileLights(camX, camY),
          time: state.t,
          mode: 2,
          debug: smartTileDebugMode,
          binning: true,
        }
      );
    });
  }
  // when the Smart Tile floor is active, walls / entities use the same integer camera so both layers stay locked
  const wx0 = useScarletSmartTile ? camX : vx, wy0 = useScarletSmartTile ? camY : vy;
  const worldTx = ovMode ? ovOffX : (-wx0 + shake.x);
  const worldTy = ovMode ? ovOffY : (-wy0 + shake.y);
  const worldTs = ovMode ? ovScale : 1;
  const visX = ovMode ? 0 : wx0, visY = ovMode ? 0 : wy0;
  const visW = ovMode ? state.dungeonMap.width : VIEW_W, visH = ovMode ? state.dungeonMap.height : VIEW_H;
  withTransform(ctx, worldTx, worldTy, 0, worldTs, worldTs, () => {
    if (isCrimsonDungeon()) {
      if (!useScarletSmartTile) {
        if (useScarletChasm) {
          withTransform(ctx, -worldTx, -worldTy, 0, 1, 1, () => drawScarletParallaxAbyss(ctx, camX, camY, false));
        }
        const fbSprites = useScarletChasm ? { ...dungeonSprites(), wallSprite: null, wallCapSprite: IMG.gothicWallCap || IMG.wallCapObsidian || IMG.wallScarlet || null } : dungeonSprites();
        state.dungeonMap.drawMap(ctx, { x: vx, y: vy, w: VIEW_W, h: VIEW_H }, {
          theme: useScarletChasm ? { ...activeDungeonTheme(), wallFill: "rgba(0,0,0,0)" } : activeDungeonTheme(),
          elapsedSec: state.t,
          wallFacadeHeight: 34,
          wallAutoTile: true,
          // Layer 1: parallax abyss below the cathedral
          abyss: !useScarletChasm,
          abyssParallax: 0.35,
          // Layer 2: multi-zone floors (stone variants, border trim, carpet runner, dais)
          floorZones: true,
          // Layer 3: survivors-map-v1.4 soft feathered stained-glass light shafts (crimson/amber), ground mist off
          lightShafts: true,
          lightShaftColors: ["#dc2626", "#f59e0b", "#b91c3c", "#fbbf24"],
          groundMist: false,
          mistAlpha: 0.15,
          wallShadows: true,
          shadowOffset: { x: 8, y: 12 },
          shadowAlpha: 0.34,
          seamAO: true,
          // survivors-map-v1.4 combat-clarity veils + heavy wall-base AO contact shadows
          floorDim: 0.2,
          carpetDim: 0.22,
          wallAOHeight: 18,
          voidVignette: !useScarletChasm,
          decalDensity: 1.0,
          poiScale: 1.25,
          poiGlow: true,
          sprites: fbSprites,
        });
        if (useScarletChasm) drawScarletPaintedRoomPlates(ctx, camX, camY, VIEW_W, VIEW_H);
        if (useScarletChasm) drawScarletDropOffSkirt(ctx, camX, camY, VIEW_W, VIEW_H);
        if (useScarletChasm) {
          drawArchitecturalGrounding(ctx, camX, camY, VIEW_W, VIEW_H);
          drawBasinWaterShimmer(ctx, camX, camY, VIEW_W, VIEW_H);
        }
      }
      if (useScarletChasm && !smartTileDebugMode) {
        drawScarletLayer4Lighting(ctx);
        // CA water shock visual feedback strictly inside basin interior cells (zero rim bleed)
        if (scarletCaReady() && IMG.layer4LightPoolCyan && Array.isArray(smartTileBasins)) {
          const cs = state.dungeonMap.cellSize || 40;
          for (const bs of smartTileBasins) {
            if (!bs || !Array.isArray(bs.cells)) continue;
            for (const c of bs.cells) {
              if (scarletFrostStateAt(c.gx, c.gy) === ST_CA.ELECTRIFIED_WATER) {
                const wx = (c.gx + 0.5) * cs, wy = (c.gy + 0.5) * cs;
                const sh = 0.22 + 0.10 * Math.sin(state.t * 14 + c.gx * 1.3 + c.gy * 0.9);
                drawSprite(ctx, IMG.layer4LightPoolCyan, wx, wy, { w: cs * 1.15, h: cs * 1.15, alpha: sh });
              }
            }
          }
        }
      } else {
        drawReliquarySconces(visX, visY, visW, visH);
      }
      if (!useScarletChasm) for (const l of state.landmarks) if (l.kind === "rune") drawLandmark(l);
      drawJuiceGround();
      drawDungeonWorldProps(visX, visY);
      if (Array.isArray(state.ambientCritters) && state.ambientCritters.length) {
        for (const cr of state.ambientCritters) {
          const cy = cr.y - 10 + (cr.bobOffset || 0);
          drawDecal(ctx, IMG.shadow, cr.x, cr.y + 4, 22, 8, 0.45);
          drawDecal(ctx, IMG.aura, cr.x, cy, 34, 34, 0.42 + 0.15 * Math.sin(state.t * 3.1 + cr.phase));
          if (IMG.gemBlue) drawSprite(ctx, IMG.gemBlue, cr.x, cy, { w: 16, h: 20, alpha: 0.92 });
        }
      }
    } else {
      drawTiledFloor(ctx, isCloister() && IMG.floorCloister ? IMG.floorCloister : (isConservatory() && IMG.floorConservatory ? IMG.floorConservatory : IMG.floor), vx, vy, VIEW_W, VIEW_H, TILE, WORLD_W, WORLD_H);
      for (const l of state.landmarks) if (l.kind === "rune") drawLandmark(l);
      drawJuiceGround();
      drawBorder(vx, vy);
    }
    // Enemy Roles v1 + Wave Choreography v1 telegraphs (Sprite System v2.7 draw helpers, zero raw ctx calls)
    // Chapter II: Conclave danger telegraphs in high-contrast frost-crimson with a wider stroke so they read on the dark sapphire mirror-ice
    // Chapter III: Blighted Order danger telegraphs in high-contrast toxic-amber so they read clearly on the dark moss-obsidian Conservatory floor
    const teleStyle = isVespera() ? CONCLAVE_TELEGRAPH_STYLE : (isDrya() ? BLIGHTED_TELEGRAPH_STYLE : SCARLET_TELEGRAPH_STYLE);
    drawTelegraphs(ctx, roles.getActiveTelegraphs(), modules.spriteSystem, teleStyle);
    waveChoreography.drawTelegraphs(ctx, choreo.getActiveTelegraphs(), modules.spriteSystem, teleStyle);
    drawSurfaceFootsteps(ctx, visX, visY, visW, visH);
    drawMonolithShatterDust(ctx, visX, visY, visW, visH);
    drawPickups();
    if (isVespera()) drawIceShards(true); else if (isDrya()) drawSporeRing(true); else drawSigils(true);
    const solids = state.landmarks.filter((l) => l.kind !== "rune").map((l) => ({ l, y: l.y }));
    if (Array.isArray(state.reliquaryMonoliths)) {
      for (const m of state.reliquaryMonoliths) if (m.state !== "shattered") solids.push({ monolith: m, y: m.y });
    }
    solids.push({ hero: true, y: state.hero.y });
    if (state.activeSimp) solids.push({ simp: true, y: state.activeSimp.y });
    for (const e of state.enemies) solids.push({ e, y: e.y });
    for (const s of sortByY(solids, (q) => q.y)) {
      if (s.hero) drawHero();
      else if (s.simp) drawActiveSimp();
      else if (s.e) drawEnemy(s.e);
      else if (s.monolith) drawReliquaryMonolith(ctx, s.monolith, visX, visY, visW, visH);
      else drawLandmark(s.l);
    }
    if (isVespera()) drawIceShards(false); else if (isDrya()) drawSporeRing(false); else drawSigils(false);
    if (isVespera()) drawIceLances(); else if (isDrya()) drawSeedPods(); else drawBolts();
    drawMonolithShatterChunks(ctx, visX, visY, visW, visH);
    drawSlashes();
    // Effects System v2 world pass: trails, afterimages, additive sparks, shockwaves, slash smears
    fx.drawWorld(ctx);
    // Enemy projectiles rendered ABOVE world VFX so shots are never buried by additive particles
    for (const pr of state.enemyProjectiles) {
      // Chapter II: Mirror-Seer shots are bright ice-cyan orbs with a violet-white core (Crimson keeps her rose shots)
      // Chapter III: Venom-Bloom Acolyte shots are glowing toxic emerald-gold spore orbs with a bright chartreuse-cream core
      drawEllipseStroke(ctx, pr.x, pr.y, pr.r + 3, pr.r + 3, { color: isVespera() ? "#5cf0ff" : (isDrya() ? "#d8ff3b" : "#ff4080"), width: 2.5, alpha: 0.95 });
      drawRect(ctx, pr.x - pr.r * 0.6, pr.y - pr.r * 0.6, pr.r * 1.2, pr.r * 1.2, isVespera() ? "#f2e8ff" : (isDrya() ? "#fff6b0" : "#ffd0e4"), 0.98);
    }
    if (isCrimsonDungeon() && !useScarletChasm && typeof state.dungeonMap.drawMapForeground === "function") {
      state.dungeonMap.drawMapForeground(ctx, { x: visX, y: visY, w: visW, h: visH }, {
        // Phase 3 fix: foreground South-wall lip uses the warm Scarlet Nave theme (wallRim #7d293e) instead of the classic-dungeon slate fallback.
        theme: activeDungeonTheme(),
        sprites: {
          archLintelSprite: (!isGlacialCloisterDungeon() && IMG.gothicArchPortal2x) ? IMG.gothicArchPortal2x : (IMG.archLintelScarlet || null),
          chandelierSprite: relq ? null : (IMG.chandelierScarlet || null),
          sideJambSprite: (isGlacialCloisterDungeon() && IMG.sideJambGlacial) ? IMG.sideJambGlacial : (IMG.sideJambScarlet || null),
        },
        archLintels: !relq,
        // survivors-map-v1.4 draws N-S doorway arches with archLintelSprite and E-W doorways with upright
        // sideJambSprite posts natively (no rotated-arch workaround). Reliquary draws its handcrafted portals below.
        doorwayArches: !relq,
        chandeliers: !relq && !useScarletChasm,
        ceilingRibs: false,
        foregroundParallax: ovMode ? 1.0 : 1.14,
        // survivors-map-v1.4 South-wall occlusion cutaway: south-facing wall faces fade smoothly when Crimson walks behind them.
        occluderTarget: { x: state.hero.x, y: state.hero.y },
        occluderRadius: 84,
        occluderFadeAlpha: 0.34,
      });
      drawReliquaryDoorways(visX, visY, visW, visH);
    }
    drawPopups(ctx, state.popups, { font: "bold 20px Georgia, 'Times New Roman', serif", rise: 46 });
    if (!useScarletChasm) lighting.draw();
    if (camOn()) drawObserverWorld();
  });
  // Effects System v2 screen pass: radial low-HP edge vignette + hit pulse (above lighting, below HUD)
  fx.drawScreen(ctx, VIEW_W, VIEW_H);
  if (state.mode === "title") {
    drawTitleOverlay();
  } else {
    drawHud();
    if (state.mode === "pause") drawPauseOverlay();
    else if (state.mode === "levelup") drawLevelUpOverlay();
    else if (state.mode === "simpchoice") drawSimpChoiceOverlay();
    else if (state.mode === "victory" || state.mode === "defeat") drawEndOverlay();
  }
  scenes.draw(ctx, { width: VIEW_W, height: VIEW_H });
  // Bot Sight overlay LAST so it stays on top of level-up / victory / defeat modals
  if (DBG && camOn()) {
    updateBotSight();
    DBG.drawOverlay(ctx, VIEW_W, VIEW_H, { viewX: viewX(), viewY: viewY(), edgeArrows: true });
    const vs = fx.getStats();
    const vline = "VFX part " + vs.activeParticles + "/" + vs.peakParticles + " (ev:" + vs.evictions + ") | rib " + vs.activeRibbons + "/" + vs.peakRibbons + " add:" + vs.activeAdditive + " | ovl " + vs.maxScreenOverlayAlpha.toFixed(2) + "/" + vs.peakScreenOverlayAlpha.toFixed(2) + " | shk " + vs.shakeMagnitude.toFixed(2) + " (" + Math.round(vs.shakeDutyCycle * 100) + "%)";
    drawRect(ctx, 8, 118, 536, 22, "rgba(8,14,12,0.88)");
    drawStrokeRect(ctx, 8, 118, 536, 22, { color: "#4de8a8", width: 1 });
    labelLeft(vline, 16, 133, 11, "#9effd6");
  }
}


// ======================= Section 4 (incremental): Bot Sight observer camera (?cam=1) on Debug Tools v1.2 =======================
// Front Door v1.3 exports createDebug and auto-wires E.debug (DBG) to the loop (pause/step), input, camera and telemetry.
// E.debug draws the always-on-top telemetry panel, tracked entities with persistent IDs, onScreen flags and off-screen edge arrows.
// The game adds only its own world rings (cleave / sigil / magnet / spawn band / viewport / camera reticle), drawn with
// Sprite System v2.7 helpers. Read-only: never consumes E.rng, never writes gameplay state.
const OBS = { events: [], seq: 0 };
const OBS_EVENT_CAP = 64;
const OBS_NAMES = ["kill", "hit", "hero-hit", "pickup", "heal", "levelup", "upgrade", "boss-spawn", "boss-defeat", "victory", "defeat", "round", "restart"];
for (const n of OBS_NAMES) {
  E.events.on(n, (info) => {
    OBS.events.push({ seq: ++OBS.seq, tick: state ? state.tick : 0, t: state ? Math.round(state.t * 100) / 100 : 0, name: n, info: info || null });
    if (OBS.events.length > OBS_EVENT_CAP) OBS.events.shift();
    if (DBG) { DBG.log(n + " @" + (state ? state.tick : 0), info || undefined); DBG.incMetric("ev." + n, 1); }
  });
}
function ev(name, info) { E.events.emit(name, info); }
const camOn = () => !!(DBG && DBG.visible());

if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => {
    if (!DBG || e.repeat) return;
    if (e.code === "Backquote" || e.code === "F3") { DBG.toggle(); if (e.preventDefault) e.preventDefault(); }
    else if (e.code === "KeyC" && DBG.visible()) DBG.toggleCompact();
    else if (e.code === "KeyP" && DBG.visible()) { if (DBG.isPaused()) DBG.resume(); else DBG.pause(); }
    else if (e.code === "Period" && DBG.visible()) DBG.step(e.shiftKey ? 10 : 1);
  });
}

function obsRing(x, y, r, color, width, alpha) {
  drawArcStroke(ctx, x, y, Math.max(1, r), 0, Math.PI * 2, { color, width: width || 1.5, alpha: alpha === undefined ? 0.9 : alpha });
}
function obsCross(x, y, s, color) {
  drawRect(ctx, x - s, y - 0.75, s * 2, 1.5, color, 0.95);
  drawRect(ctx, x - 0.75, y - s, 1.5, s * 2, color, 0.95);
}
function obsText(text, x, y, color) {
  nameTag(ctx, x, y, text, color || "#e8f6ff", { font: "bold 11px monospace", stroke: "#05080c", lineWidth: 3 });
}

// Feed Bot Sight: tracked entities (hero, enemies, bosses, bolts, gems, chalices) + metrics. Runs only while the overlay is on.
function updateBotSight() {
  if (!DBG || !camOn()) return;
  const h = state.hero;
  DBG.clearTracked();
  DBG.track("hero", { x: h.x, y: h.y - 30, w: 40, h: 60, label: "hero", hp: h.hp, maxHp: h.maxHp, kind: "hero", color: "#3ff0ff" });
  for (const e of state.enemies) {
    if (e.dead) continue;
    DBG.track(e.id, { x: e.x, y: e.y - e.h * 0.45, w: e.w * 0.72, h: e.h * 0.8, label: e.isBoss ? e.name : e.type, hp: e.hp, maxHp: e.maxHp, kind: e.isBoss ? "boss" : "enemy", color: e.isBoss ? "#ff3cff" : "#ffb13c" });
  }
  state.bolts.forEach((b, i) => DBG.track("bolt" + i, { x: b.x, y: b.y, w: 26, h: 16, label: "bolt", kind: "bolt", color: "#ffe08a" }));
  state.gems.forEach((g, i) => DBG.track("gem" + i, { x: g.x, y: g.y, w: 18, h: 18, label: "gem", kind: "gem", color: "#5dff7a" }));
  state.heals.forEach((hl, i) => DBG.track("heal" + i, { x: hl.x, y: hl.y, w: 22, h: 22, label: "heal", kind: "heal", color: "#ff8fd0" }));
  DBG.metric("mode", state.mode);
  DBG.metric("scene", scenes.mode());
  DBG.metric("ring", prog.pacingNow().ringIndex + " " + prog.pacingNow().ring);
  DBG.metric("hp", Math.ceil(state.hero.hp) + "/" + state.hero.maxHp);
  DBG.metric("hitsToDie", prog.hitsToDie());
  DBG.metric("xp", state.xp + "/" + state.xpNext);
  if (wp) {
    const bs = wp.getBuildSummary();
    DBG.metric("weapons", bs.weapons.map((w) => (w.evolved ? "*" : "") + w.id + ":" + w.level).join(" "));
    DBG.metric("evolutions", bs.evolutionCount || 0);
  }
  DBG.metric("pendingLevels", prog.pendingLevels);
  DBG.metric("level", state.level);
  DBG.metric("kills", state.kills);
  const dn = swarm ? swarm.densityNow() : { maxActive: ENEMY_CAP, threatBudget: 0 };
  DBG.metric("enemies", state.enemies.length + "/" + dn.maxActive);
  DBG.metric("threat", (swarm ? swarm.currentThreat(state.enemies).toFixed(1) : "0") + "/" + dn.threatBudget);
  const ap = choreo ? choreo.activePatterns().map((p) => p.pattern) : [];
  DBG.metric("choreo", ap.length ? ap.join("+") : "idle");
  const vs = fx.getStats();
  DBG.metric("vfx.part", vs.activeParticles + "/" + vs.peakParticles + " ev:" + vs.evictions);
  DBG.metric("vfx.rib", vs.activeRibbons + "/" + vs.peakRibbons + " add:" + vs.activeAdditive);
  DBG.metric("vfx.ovl", vs.maxScreenOverlayAlpha.toFixed(2) + "/" + vs.peakScreenOverlayAlpha.toFixed(2));
  DBG.metric("vfx.shk", vs.shakeMagnitude.toFixed(2) + " " + Math.round(vs.shakeDutyCycle * 100) + "%");
  DBG.metric("gems", state.gems.length);

  DBG.metric("seed", SEED);
}

function drawObserverWorld() {
  const h = state.hero;
  const vx = viewX(), vy = viewY();
  // spawn perimeter: waveSpawner places enemies just outside the view (margin 60)
  drawStrokeRect(ctx, vx - 60, vy - 60, VIEW_W + 120, VIEW_H + 120, { color: "#ff9a3c", width: 1.5, alpha: 0.55 });
  // active viewport bounds (drawn just inside the view so they are visible on screen)
  drawStrokeRect(ctx, vx + 1, vy + 1, VIEW_W - 2, VIEW_H - 2, { color: "#7fd4ff", width: 2, alpha: 0.8 });
  // the spawn band (margin 60 outside the view) sits off-screen, so mark it with inward arrows at each edge midpoint
  const ax = vx + VIEW_W / 2, ay = vy + VIEW_H / 2;
  for (const [x, y, horiz] of [[ax, vy + 8, true], [ax, vy + VIEW_H - 8, true], [vx + 8, ay, false], [vx + VIEW_W - 8, ay, false]]) {
    if (horiz) { drawRect(ctx, x - 14, y - 1, 28, 2, "#ff9a3c", 0.9); drawRect(ctx, x - 1, y - 6, 2, 12, "#ff9a3c", 0.9); }
    else { drawRect(ctx, x - 1, y - 14, 2, 28, "#ff9a3c", 0.9); drawRect(ctx, x - 6, y - 1, 12, 2, "#ff9a3c", 0.9); }
  }
  obsText("SPAWN BAND (60px outside view)", ax, vy + VIEW_H - 22, "#ffb870");

  // combat + pickup radii
  if (isVespera()) {
    const NV = iceNovaStats(), IR = iceRingStats();
    if (NV) obsRing(h.x, h.y - 30, NV.reach, "#7fdcff", 1.5, 0.55);
    if (IR) obsRing(h.x, h.y - 34, IR.radius, "#bfefff", 1.2, 0.5);
  } else if (isDrya()) {
    const TW = thornWhipStats(), SR = sporeRingStats();
    if (TW) obsRing(h.x, h.y - 40, TW.reach, "#4dff88", 1.5, 0.55);
    if (SR) obsRing(h.x, h.y - 34, SR.radius, "#9effb8", 1.2, 0.5);
  } else {
    const CL = cleaveStats(), SG = sigilStats();
    obsRing(h.x, h.y - 40, CL.reach, "#ff4d6d", 1.5, 0.55);
    obsRing(h.x, h.y - 34, SG.radius, "#ff7ad9", 1.2, 0.5);
  }
  obsRing(h.x, h.y - 26, state.vacuumT > 0 ? 240 : magnetRadius(), "#6dff8f", 1.5, 0.6);
  // flat elliptical ground ring under the hero (Sprite System v2.7 drawEllipseStroke)
  drawEllipseStroke(ctx, h.x, h.y + 2, 40, 15, { color: "#3ff0ff", width: 1.5, alpha: 0.7 });

  // camera reticle: hero centre, look-ahead target, camera centre
  obsCross(h.x, h.y - 34, 10, "#3ff0ff");
  obsCross(h.x + state.lookX, h.y - 34 + state.lookY, 8, "#ffe66d");
  obsRing(cam.x, cam.y, 6, "#ffffff", 1.5, 0.8);
}

function obsHitboxes() {
  const list = [];
  const add = (kind, o, extra) => { const b = o && typeof o.bounds === "function" ? o.bounds() : null; list.push(Object.assign({ kind, x: o.x, y: o.y, bounds: b }, extra || {})); };
  add("hero", state.hero);
  for (const e of state.enemies) add(e.isBoss ? "boss" : "enemy", e, { id: e.id, type: e.type, hp: e.hp, maxHp: e.maxHp, r: e.r });
  for (const b of state.bolts) add("bolt", b);
  for (const sl of state.slashes) add("slash", sl);
  for (const g of state.gems) list.push({ kind: "gem", x: g.x, y: g.y, xp: g.xp, tier: g.tier });
  for (const hl of state.heals) list.push({ kind: "heal", x: hl.x, y: hl.y });
  return list;
}


// verification hook (read-only snapshot for deterministic replay checks)
if (typeof window !== "undefined") {
  window.__livingStone = {
    snapshot: () => ({
      stage: state && state.dungeonMap && state.dungeonMap._reliquary ? "reliquary" : "scarlet_nave",
      waveIntensity: +getWaveChoreographyIntensity().toFixed(3),
      monoliths: (state && Array.isArray(state.reliquaryMonoliths) ? state.reliquaryMonoliths : []).map((m) => ({
        id: m.id, x: m.x, y: m.y, r: m.r, hp: m.hp, maxHp: m.maxHp, state: m.state,
        colliderActive: m.colliderActive, recoilT: +m.recoilT.toFixed(3),
        lightAllocated: m.lightAllocated, trashHitsIgnored: m.trashHitsIgnored || 0,
        bloodWaveHits: m.bloodWaveHits || 0,
        wallClearance: m.wallClearance, brazierClearance: m.brazierClearance, basinClearance: m.basinClearance,
      })),
      meshStats: { ...meshDeformerStats },
      lights: layer4LightStats,
      smartTile: {
        persistentLights: smartTilePersistentLightCount,
        combatLights: smartTileCombatLightCount,
        persistentEvictions: smartTilePersistentEvictions,
        wearUploads: smartTileWearUploads,
        wearMaxUploadsInFrame: smartTileWearMaxUploadsInFrame,
        wearByKind: { ...smartTileWearByKind },
      },
    }),
    damageMonolith: (id, dmg, source) => {
      const m = (state.reliquaryMonoliths || []).find((q) => q.id === id) || (state.reliquaryMonoliths || [])[0];
      return m ? damageReliquaryMonolith(m, dmg, source, m.x - 20, m.y - 20) : false;
    },
    setWaveIntensity: (v) => { waveIntensityOverride = (v === null || v === undefined) ? null : clamp(Number(v), 0, 1); },
    moveHeroTo: (x, y) => { if (state && state.hero) { state.hero.x = x; state.hero.y = y; } },
    testCollision: (x, y, rad, actorKind) => resolveReliquaryMonolithCollision(x, y, rad || 18, actorKind || "hero"),
    spawnEnemiesNear: (x, y, count) => {
      if (!state || !Array.isArray(state.enemies)) return 0;
      let n = 0;
      for (let i = 0; i < (count || 6); i++) {
        const ang = (i / (count || 6)) * Math.PI * 2;
        const ex = x + Math.cos(ang) * 95, ey = y + Math.sin(ang) * 95;
        if (typeof spawnEnemyAt === "function") { spawnEnemyAt(ex, ey); n++; }
        else if (state.enemies.length > 0) {
          const tmpl = state.enemies[0];
          state.enemies.push({ ...tmpl, id: "ls_test_" + i + "_" + Math.floor(state.t * 100), x: ex, y: ey, hp: 30, maxHp: 30, dead: false, isBoss: false });
          n++;
        }
      }
      return n;
    },
  };
  window.__booba = {
    get layer() { return renderLayer; },
    setLayer(n) { renderLayer = clamp(Number(n) | 0, 1, 5); return renderLayer; },
    floorHash(tx, ty) { return scarletFloorChunkHash(tx, ty); },
    snapshot() {
      const h = state.hero;
      return {
        mode: state.mode, t: state.t, tick: state.tick, round: state.round, roundT: state.roundT,
        x: h.x, y: h.y, vx: h.vx, vy: h.vy, facing: h.facing, hp: h.hp, maxHp: h.maxHp,
        level: state.level, xp: state.xp, xpNext: state.xpNext, pendingLevels: state.pendingLevels,
        enemies: state.enemies.length, spawned: state.spawned, kills: state.kills, damageDealt: state.damageDealt,
        gems: state.gems.length, gemsCollected: state.gemsCollected, heals: state.heals.length,
        sigils: state.sigils.length, bolts: state.bolts.length, slashes: state.slashes.length, popups: state.popups.length,
        boss: state.boss ? { name: state.boss.name, hp: state.boss.hp, maxHp: state.boss.maxHp } : null,
        enemyList: state.enemies.filter((e) => !e.dead).map((e) => ({ x: Math.round(e.x), y: Math.round(e.y), boss: !!e.isBoss, hp: e.hp })),
        gemList: state.gems.map((g) => ({ x: Math.round(g.x), y: Math.round(g.y) })),
        healList: state.heals.map((g) => ({ x: Math.round(g.x), y: Math.round(g.y) })),
        ring: prog ? prog.pacingNow().ringIndex : 0, hitsToDie: prog ? prog.hitsToDie() : null,
        ringsSeen: state.ringSeen || [], elitesSeen: state.eliteSeen || 0, bossGateSeen: !!state.bossSeen,
        peakEnemies: state.peakEnemies || 0,
        fodderKills: state.fodderKills || 0,
        fodderXpDrops: state.fodderXpDrops || 0,
        rolesSpawned: { ...(state.rolesSpawned || {}) },
        choreoPatternsSeen: (state.choreoPatternsSeen || []).slice(),
        activeChoreo: choreo ? choreo.activePatterns().map((p) => p.pattern) : [],
        activeTelegraphs: (roles ? roles.getActiveTelegraphs().length : 0) + (choreo ? choreo.getActiveTelegraphs().length : 0),
        enemyProjectiles: (state.enemyProjectiles || []).length,
        vfxStats: fx.getStats(),
        progression: prog ? prog.serialize() : null,
        cards: state.cards.map((c) => c.targetId || c.id),
        cardDetails: state.cards.map((c) => ({ id: c.targetId || c.id, kind: c.kind, isEvolution: !!c.isEvolution, badge: c.synergyHint && c.synergyHint.badge || null })),
        upgrades: { ...state.upgrades },
        weaponBuild: wp ? wp.getBuildSummary() : null,
        weaponStats: wp ? wp.getStats() : null,
        ...(isVespera() ? { waifu: "vespera", selectedWaifu: state.selectedWaifu } : (isDrya() ? { waifu: "drya", selectedWaifu: state.selectedWaifu } : (isCrimsonDungeon() ? { dungeonMap: { preset: state.dungeonMap.preset, seed: state.dungeonMap.seed, explorationRatio: Math.round(state.dungeonMap.getExplorationRatio() * 1000) / 1000, poisCollected: state.poisCollected || 0, barricadesBroken: state.barricadesBroken || 0, stuckEnemyRatio: Math.round(state.dungeonMap.getStats().stuckRatio * 1000) / 1000 } } : {}))),
      };
    },
    selectWaifu(idx) {
      const i = clamp(Number(idx) | 0, 0, 2);
      selectedWaifu = i;
      if (state) state.selectedWaifu = i;
      startRun();
      return { selectedWaifu, runWaifu: state.runWaifu, stage: currentStageId() };
    },
    meshDeformer() { return { ...meshDeformerStats, presets: MESH_PRESETS }; },
    scarletAbyss() { return { ...scarletAbyssState.lastOffsets, parallax: ABYSS_PARALLAX, skirtDepthPx: DROP_OFF_SKIRT_DEPTH_PX, southRuns: scarletAbyssState.southRuns.length, westFlanks: scarletAbyssState.westFlanks.length, eastFlanks: scarletAbyssState.eastFlanks.length, northRims: scarletAbyssState.northRims.length }; },
    ambientCritters() { return Array.isArray(state && state.ambientCritters) ? state.ambientCritters.map((c) => ({ id: c.id, kind: c.kind, x: Math.round(c.x), y: Math.round(c.y) })) : []; },
    dungeonMap() { return state && state.dungeonMap ? state.dungeonMap : null; },
    analyzer() { return dungeonAnalyzer; },
    verifyMap() { return state && state.dungeonMap ? verifySurvivorsMap(state.dungeonMap) : null; },
    smartTile() {
      return {
        packLoaded: !!activeSmartTilePack(),
        glacialPackLoaded: !!glacialSmartTilePack,
      conservatoryPackLoaded: !!conservatorySmartTilePack,
        loadError: isGlacialCloisterDungeon() ? glacialSmartTileLoadError : scarletSmartTileLoadError,
        ready: !!(scarletSmartTileBridge && scarletSmartTileBridge.isReady()),
        debugMode: smartTileDebugMode,
        wearStamps: smartTileWearStamps,
        wearByKind: { ...smartTileWearByKind },
        lastLightCount: smartTileLastLightCount,
        frostCells: smartTileFrostCells.length,
        pillarCells: smartTilePillarCells,
        basins: smartTileBasins.map((b) => ({ id: b.id, gx0: b.gx0, gy0: b.gy0, w: b.w, h: b.h, cx: Math.round(b.cx), cy: Math.round(b.cy), cells: b.cells.length })),
        caEvents: { ...smartTileCa },
        electrifiedShockHits: smartTileElectrifiedShockHits,
        shockKills: smartTileShockKills,
        wearUploads: smartTileWearUploads,
        wearMerged: smartTileWearMerged,
        wearMaxUploadsInFrame: smartTileWearMaxUploadsInFrame,
        wearFramesFlushed: smartTileWearFramesFlushed,
        transientLightsSpawned: smartTileTransientSpawned,
        transientLightsActive: smartTileTransientLights.length,
        carpetSteps: smartTileCarpetSteps,
        pass4: { texelDensity: pass4TexelReport, feel: pass4Feel },
        persistentLightCount: smartTilePersistentLightCount,
        combatLightCount: smartTileCombatLightCount,
        persistentEvictions: smartTilePersistentEvictions,
        basinPersistentCount: smartTileBasinPersistentCount,
        basinInCombatSlots: smartTileBasinCombatSlotCount,
        combatSlotsTotal: SMART_TILE_COMBAT_LIGHT_SLOTS,
        combatSlotsAvailable: SMART_TILE_COMBAT_LIGHT_SLOTS,
        glacialCombatFxSpawned,
        lightBudget: { persistentSlots: "0-9", combatSlots: "10-15" },
        stageId: state ? (state.crimsonStage || selectedCrimsonStage) : selectedCrimsonStage,
        basinCount: smartTileBasins.length,
        basinCells: smartTileFrostCells.length,
        wearDecays: smartTileWearDecays,
        wearDecayUploads: smartTileWearDecayUploads,
        wearFadeHooked: !!smartTileWearBuffer,
        wearLevel: scarletWearLevel(),
        wearNonZeroTexels: smartTileWearBuffer ? (() => { const d = smartTileWearBuffer.data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] || d[i + 1] || d[i + 2]) n++; return n; })() : null,
        fallbackCount: scarletSmartTileBridge ? scarletSmartTileBridge.getStats().fallbackCount : null,
        wearCandidates: smartTileWearCandidates,
        combatFlashesSpawned: smartTileTransientSpawned,
        camAligned: true,
        slotCountsWalkable: scarletSmartTileBridge ? scarletSmartTileBridge.stSlotCounts : null,
        frostStates: (() => {
          if (!scarletSmartTileBridge || !scarletSmartTileBridge.ca) return null;
          const c = { ice: 0, water: 0, electrified: 0, other: 0 };
          for (const f of smartTileFrostCells) {
            const st = scarletSmartTileBridge.ca.getCell(f.gx, f.gy);
            if (st === 1) c.ice++; else if (st === 3) c.water++; else if (st === 4) c.electrified++; else c.other++;
          }
          return c;
        })(),
        tileCounts: (() => {
          if (!scarletSmartTileBridge || !scarletSmartTileBridge.renderer) return null;
          return { cols: scarletSmartTileBridge.stCols, rows: scarletSmartTileBridge.stRows };
        })(),
        stats: scarletSmartTileBridge ? scarletSmartTileBridge.getStats() : null,
      };
    },
    setSmartTileDebug(mode) {
      smartTileDebugMode = clamp(Number(mode || 0) | 0, 0, 5);
      return smartTileDebugMode;
    },
    setSmartTileOverview(on) {
      smartTileOverview = !!on;
      return smartTileOverview;
    },
    stage() {
      const dm = state ? state.dungeonMap : null;
      return {
        id: isGlacialCloisterDungeon() ? "glacial_cloister" : (state ? (state.crimsonStage || selectedCrimsonStage) : selectedCrimsonStage),
        label: isGlacialCloisterDungeon() ? "VESPERA'S GLACIAL CLOISTER" : crimsonStageLabel(state ? state.crimsonStage : selectedCrimsonStage),
        isReliquary: isSunkenReliquary(), isGlacialCloister: isGlacialCloisterDungeon(),
        chambers: dm && Array.isArray(dm.chambers) ? dm.chambers.map((c) => ({ id: c.id, role: c.role, x: c.x, y: c.y, bounds: c.bounds })) : [],
        doorways: dm && Array.isArray(dm._reliquaryDoorways) ? dm._reliquaryDoorways.slice() : [],
        basins: smartTileBasins.map((b) => ({ id: b.id, label: b.label, gx0: b.gx0, gy0: b.gy0, w: b.w, h: b.h, cells: b.cells.length, cx: b.cx, cy: b.cy })),
        basinCells: smartTileFrostCells.length,
        barricadeCount: dm && Array.isArray(dm.barricades) ? dm.barricades.length : 0,
        pillarCells: smartTilePillarCells,
        gothicPillars: state && Array.isArray(state.landmarks) ? state.landmarks.filter((l) => l.kind === "gothicPillar").length : 0,
        braziers: state && Array.isArray(state.landmarks) ? state.landmarks.filter((l) => l.kind === "brazier").length : 0,
        sconces: state && Array.isArray(state.dungeonSconces) ? state.dungeonSconces.length : 0,
      };
    },
    setStage(id) {
      const next = (String(id || "").toLowerCase() === "scarlet_nave" || String(id || "").toLowerCase() === "nave") ? "scarlet_nave" : "reliquary";
      selectedCrimsonStage = next;
      if (state) {
        state.crimsonStage = next;
        if (state.mode === "play" && state.runWaifu === "crimson") startRun();
      }
      return this.stage();
    },
    hash() { return hashHex(this.snapshot()); },
    cam: {
      toggle() { return DBG.toggle(); },
      setEnabled(v) { return DBG.toggle(!!v); },
      enabled() { return camOn(); },
      setCompact(v) { return DBG.setCompact(!!v); },
      toggleCompact() { return DBG.toggleCompact(); },
      pause() { DBG.pause(); return true; },
      resume() { DBG.resume(); return false; },
      step(n) { return DBG.step(n); },
      isPaused() { return DBG.isPaused(); },
      recentEvents() { return OBS.events.map((e) => ({ ...e, info: e.info ? { ...e.info } : null })); },
      summary() { return DBG.summary(); },
      snapshot() {
        const st = loop.stats || {};
        const sight = DBG.snapshot();
        return {
          camOn: camOn(), fps: st.fps || 0, frameMs: st.lastFrameMs || 0, seed: SEED, fast: fastMode,
          game: window.__booba.snapshot(), hash: window.__booba.hash(),
          camera: { x: cam.x, y: cam.y, lookX: state.lookX, lookY: state.lookY, view: { x: viewX(), y: viewY(), w: VIEW_W, h: VIEW_H } },
          radii: isVespera() ? { iceNova: (iceNovaStats() || { reach: 0 }).reach, iceRing: (iceRingStats() || { radius: 0 }).radius, magnet: magnetRadius(), vacuum: state.vacuumT > 0 } : (isDrya() ? { thornWhip: thornWhipStats().reach, sporeRing: (sporeRingStats() || { radius: 0 }).radius, magnet: magnetRadius(), vacuum: state.vacuumT > 0 } : { cleave: cleaveStats().reach, sigil: sigilStats().radius, magnet: magnetRadius(), vacuum: state.vacuumT > 0 }),
          recentByName: Object.fromEntries(OBS_NAMES.map((n) => [n, OBS.events.filter((e) => e.name === n).length])),
          recentEvents: this.recentEvents(),
          hitboxes: obsHitboxes(),
          sight,
          tracked: sight.tracked,
          onScreenCount: sight.onScreenCount, offScreenCount: sight.offScreenCount,
          inputs: sight.inputs,
          paused: sight.paused, compact: sight.compact,
          scene: scenes.state(),
          best: SAVE ? SAVE.read("best") : null,
      meta: readMetaProgress(),
      monolithHintShown: !!state.monolithHintShown,
        };
      },
    },
    debug: DBG,
  };
}

reset();
loadAssets(ART).then((imgs) => {
  IMG = imgs;
  normalizeSpriteTexelDensities(IMG);
  loop.on("input", () => { input.step(); syncPointer(); });
  loop.on("logic", (e) => { captureMotionPrev(); step(e.dt); });
  loop.on("render", (e) => { const restoreMotion = beginRenderInterp(e ? e.alpha : 1); try { render(); } finally { if (restoreMotion) restoreMotion(); } });
  loop.start();
}).catch((err) => { console.error("[booba survivors] fatal:", err); });

// ======================= Section 4 (incremental): Full-viewport display + browser Fullscreen (F / button) =======================
// Display only: the simulation keeps its fixed 960x540 logical view, so determinism is unchanged. The canvas is scaled
// uniformly to the window (centred, dark bars only when the window aspect is not 16:9). Input System v1.1 pointer()
// reports CSS pixels inside the canvas element, so pointer / joystick coordinates are mapped back to logical pixels.
const Display = { scale: 1, hiScale: 1 };
function syncCanvasResolution(hiRes) {
  if (!canvas) return;
  const targetScale = hiRes ? Display.hiScale : 1;
  const tw = Math.round(VIEW_W * targetScale);
  const th = Math.round(VIEW_H * targetScale);
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
  }
}
function fitCanvas() {
  if (!canvas || typeof window === "undefined") return;
  const ww = window.innerWidth || VIEW_W, wh = window.innerHeight || VIEW_H;
  const s = Math.max(0.05, Math.min(ww / VIEW_W, wh / VIEW_H));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  Display.scale = s;
  Display.hiScale = Math.min(2.5, Math.max(1, s * dpr));
  canvas.style.width = (VIEW_W * s) + "px";
  canvas.style.height = (VIEW_H * s) + "px";
  syncCanvasResolution(state.mode === "title");
}
if (typeof window !== "undefined" && canvas) {
  fitCanvas();
  window.addEventListener("resize", fitCanvas);
  document.addEventListener("fullscreenchange", fitCanvas);

  const fsBtn = document.getElementById("fsBtn");
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  function updateFsButton() {
    if (fsBtn) fsBtn.textContent = fsElement() ? "[x] EXIT FULLSCREEN (F)" : "[ ] FULLSCREEN (F)";
  }
  toggleFsHook = toggleFullscreen;
  function toggleFullscreen() {
    try {
      if (fsElement()) {
        const ex = document.exitFullscreen || document.webkitExitFullscreen;
        if (ex) { const p = ex.call(document); if (p && p.catch) p.catch(() => {}); }
      } else {
        const el = document.documentElement;
        const rq = el.requestFullscreen || el.webkitRequestFullscreen;
        if (rq) { const p = rq.call(el); if (p && p.catch) p.catch(() => {}); }
      }
    } catch (err) { /* fullscreen unavailable: stay windowed */ }
  }
  if (fsBtn) fsBtn.addEventListener("click", (e) => { toggleFullscreen(); if (e.currentTarget && e.currentTarget.blur) e.currentTarget.blur(); });
  window.addEventListener("keydown", (e) => {
    if (e.code === "KeyF" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) toggleFullscreen();
  });
  document.addEventListener("fullscreenchange", updateFsButton);
  document.addEventListener("webkitfullscreenchange", updateFsButton);
  updateFsButton();
}

// Front Door v1.9 read-only inspection hooks for Playwright / CI self-analysis (never mutate gameplay).
if (typeof window !== "undefined") {
  window.__boobaAnalyzer = () => (dungeonAnalyzer && typeof dungeonAnalyzer.getReport === "function" ? dungeonAnalyzer.getReport() : null);
  window.__boobaV113 = () => {
    const nv = state && state.naveV113 ? state.naveV113 : null;
    const ts = toasts ? toasts.state() : null;
    if (!nv) return { active: false, toastState: ts };
    return {
      active: true,
      spatialHashGrid: {
        cellSize: DEFAULT_CELL_SIZE,
        queries: nv.spatialQueries,
        inserts: nv.spatialInserts,
        lastSize: nv.spatialLastSize,
        stats: nv.grid.stats(),
      },
      pools: {
        popups: nv.popupPool.stats(),
        gems: nv.gemPool.stats(),
        bolts: nv.boltPool.stats(),
      },
      combatMastery: {
        tier: nv.tier,
        xp: nv.xp,
        nextXp: nv.nextXp,
        hits: nv.masteryHits,
        combos: nv.combos,
        lastCombo: nv.lastCombo,
        dmgMul: naveMasteryDamageMul(),
        tick: nv.cm.tick,
        hash: nv.cm.hash(),
      },
      animationSystem: {
        tickCount: nv.anim.tickCount,
        idleFrame: nv.idlePlayer ? nv.idlePlayer.frameIndex : 0,
        runFrame: nv.runPlayer ? nv.runPlayer.frameIndex : 0,
        simpFrame: nv.simpPlayer ? nv.simpPlayer.frameIndex : 0,
        errors: nv.anim.errors,
      },
      uiSystemV31: {
        toastState: ts,
        toastsShown: nv.toastsShown,
        dirtyHash: nv.uiDirty.hash(),
      },
    };
  };
  window.__boobaRenderHeatmap = (canvas, opts) => (dungeonAnalyzer && typeof dungeonAnalyzer.renderSummaryHeatmap === "function" ? dungeonAnalyzer.renderSummaryHeatmap(canvas, opts || {}) : null);
}
