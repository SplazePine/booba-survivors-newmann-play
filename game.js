// Booba Survivors - STRIPPED CORE + STAGE LAYOUT + MINIMAP (2026-12-22).
// Splaze: "ok lets add minimap and stage layout" on top of the stripped core (floor tiles, velvet ropes, Crimson).
// ONE import line brings in the whole engine through the front door ./vendor/newmann.js. The Scarlet Nave multi-room layout,
// wall-slide collision and the minimap come from the engine's Survivors Map v1.4 (createSurvivorsMap / resolveCircleCollision /
// drawMinimap), exactly the map the pre-strip build used for Scarlet Nave (classic-dungeon, seed 42 + 101). Everything is drawn
// with Sprite System draw helpers: draw=0, no ctx filter, no getImageData, no WebGL.
import {
  createEngine, clamp, lerp, norm,
  clearFrame, drawTiledFloor, drawSprite, drawDecal, drawRect, drawStrokeRect, nameTag,
  withTransform, sortByY, bobOffset, loadAssets, getCanvas2D,
  createSurvivorsMap,
} from "./vendor/newmann.js";

const VIEW_W = 960, VIEW_H = 540;
const VOID = "#0c0608";
const FLOOR_TILE = 320;            // floor-stone-a.png (1024 px, seamless) drawn at 320 world px per repeat

// Velvet stanchion perimeter (Option 3: antique gold museum stanchions + sagging crimson velvet ropes)
const POST_H = 76;                 // drawn post height (world px)
const SPACING = 125;               // target post-to-post spacing
const ROPE_ATTACH = 0.36;          // rope hook height as a fraction of post height above the post base

// Crimson
const HERO_H = 104;
const HERO_SPEED = 230;
const HERO_RADIUS = 16;            // foot radius used for wall / rope-line collision

const params = new URLSearchParams(location.search);
const SEED = Number(params.get("seed") || 42);

// ======================= Stage layout: Survivors Map v1.4, Scarlet Nave (same settings as the pre-strip build) =======================
const MAP_W = 4000, MAP_H = 3200;
const stageMap = createSurvivorsMap({
  preset: "classic-dungeon",
  seed: SEED + 101,
  width: MAP_W,
  height: MAP_H,
  cellSize: 40,
  pillars: false,
  rockIslands: false,
  roomStyle: "architectural",
  idlePingSec: 0,
  sconceSpacingCells: 5,
  poiLabels: {
    poi_hatchery_chest: "COVENANT RELIQUARY",
    poi_evolution_chest: "CRIMSON RELIQUARY",
    poi_shrine_north: "CAPTIVE SIMP (HASTE)",
    poi_shrine_south: "CAPTIVE SIMP (FURY)",
    shrine: "CAPTIVE SIMP",
  },
  bossDenLabel: "SANCTUM OF THE ABBOT",
});
// Same stage-grid smoothing the pre-strip Scarlet Nave used: straightens small <=2-cell wall jogs into clean straight runs.
function smoothDungeonStageGrid(dmap) { return smoothCrimsonStageGrid(dmap); }
function smoothCrimsonStageGrid(dmap) {
  if (!dmap || !dmap._internal || !dmap._internal.grid || !dmap._internal.cellTypes) return null;
  const cols = dmap.cols, rows = dmap.rows;
  const grid = dmap._internal.grid;
  const cellTypes = dmap._internal.cellTypes;
  const JOG = 2;
  const isFloor = (gx, gy) => gx >= 0 && gy >= 0 && gx < cols && gy < rows && grid[gy * cols + gx] === 1;
  const isBarricade = (i) => cellTypes[i] === 3 || cellTypes[i] === 4;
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
const smoothedCells = smoothDungeonStageGrid(stageMap);
// No combat in the stripped core, so the two rubble barricade shortcuts are open: every corridor between rooms is walkable.
for (const b of stageMap.barricades.slice()) stageMap.breakBarricade(b.id);
const COLS = stageMap.cols, ROWS = stageMap.rows, CS = stageMap.cellSize;
const GRID = stageMap._internal.grid;
const floorCell = (gx, gy) => gx >= 0 && gy >= 0 && gx < COLS && gy < ROWS && GRID[gy * COLS + gx] === 1;
function isWalkableAt(x, y) { return floorCell(Math.floor(x / CS), Math.floor(y / CS)); }

const ROOM_NAMES = Object.freeze({
  start: "WESTERN NAVE (START)",
  c_nw: "NORTHWEST CHAPEL",
  c_sw: "SOUTHWEST CHAPEL",
  c_mid_n: "NORTH TRANSEPT",
  c_mid_c: "CENTRAL NAVE",
  c_mid_s: "SOUTH TRANSEPT",
  c_ne: "NORTHEAST CHAPEL",
  c_se: "SOUTHEAST CHAPEL",
  boss_den: "SANCTUM OF THE ABBOT",
  pocket_hatchery: "COVENANT RELIQUARY",
  pocket_vault: "CRIMSON RELIQUARY",
});
const chambers = (stageMap.chambers || []).map((c) => ({ id: c.id, name: ROOM_NAMES[c.id] || String(c.id).toUpperCase(), x: c.x, y: c.y, radius: c.radius || 350, bounds: c.bounds }));
function roomAt(x, y) {
  let best = null, bestD = Infinity;
  for (const c of chambers) {
    const b = c.bounds;
    const inside = b && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
    const d = Math.hypot(c.x - x, c.y - y) / (inside ? 1 : 1.6);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

const E = createEngine({
  canvas: "c", seed: SEED, viewW: VIEW_W, viewH: VIEW_H,
  input: [
    "action left KeyA ArrowLeft",
    "action right KeyD ArrowRight",
    "action up KeyW ArrowUp",
    "action down KeyS ArrowDown",
  ].join("\n"),
  // No camera bounds: near an edge the camera keeps following Crimson, so the full stanchions, ropes and the void past them stay in view.
  camera: { mode: "free", x: stageMap.start.x, y: stageMap.start.y, free: { followEase: 0.0008 } },
  lighting: false,
  debug: false,
});
const { ctx, input, camera: cam, loop, canvas } = E;

const ART = {
  floorStoneA: "./assets/floor-stone-a.png",
  stanchionVelvetPost: "./assets/stanchion-velvet-post.png",
  stanchionVelvetRopeH: "./assets/stanchion-velvet-rope-h.png",
  stanchionVelvetRopeV: "./assets/stanchion-velvet-rope-v.png",
  hero: "./assets/hero.png",
  shadow: "./assets/shadow.png",
};
let IMG = {};

// ======================= State =======================
const hero = {
  x: stageMap.start.x, y: stageMap.start.y, px: stageMap.start.x, py: stageMap.start.y,
  vx: 0, vy: 0, facing: 1, moving: false, walkT: 0,
};
let tick = 0;
let prevCamX = cam.x, prevCamY = cam.y;
let mode = "loading";
const stats = { frames: 0, drawCount: 0, posts: 0, ropesH: 0, ropesV: 0, runs: 0, floorCells: 0, voidCellsDrawn: 0 };

// ======================= Velvet perimeter around every room wall and outer edge =======================
const posts = [];
const ropes = [];
const runs = [];
const MERGE_DIST = 84;
function buildPerimeter() {
  // Horizontal boundary lines y = gy * CS between row gy-1 and row gy
  for (let gy = 0; gy <= ROWS; gy++) {
    for (const side of ["north", "south"]) {
      let start = -1;
      for (let gx = 0; gx <= COLS; gx++) {
        const on = gx < COLS && (side === "north"
          ? (floorCell(gx, gy) && !floorCell(gx, gy - 1))
          : (floorCell(gx, gy - 1) && !floorCell(gx, gy)));
        if (on && start < 0) start = gx;
        if (!on && start >= 0) { runs.push({ axis: "h", side, x0: start * CS, x1: gx * CS, y0: gy * CS, y1: gy * CS }); start = -1; }
      }
    }
  }
  // Vertical boundary lines x = gx * CS between column gx-1 and column gx
  for (let gx = 0; gx <= COLS; gx++) {
    for (const side of ["west", "east"]) {
      let start = -1;
      for (let gy = 0; gy <= ROWS; gy++) {
        const on = gy < ROWS && (side === "west"
          ? (floorCell(gx, gy) && !floorCell(gx - 1, gy))
          : (floorCell(gx - 1, gy) && !floorCell(gx, gy)));
        if (on && start < 0) start = gy;
        if (!on && start >= 0) { runs.push({ axis: "v", side, x0: gx * CS, x1: gx * CS, y0: start * CS, y1: gy * CS }); start = -1; }
      }
    }
  }
  const seen = new Set();
  const addPost = (x, y) => {
    const k = Math.round(x) + "," + Math.round(y);
    if (seen.has(k)) return;
    seen.add(k);
    posts.push({ x, y });
  };
  for (const run of runs) {
    const len = run.axis === "h" ? run.x1 - run.x0 : run.y1 - run.y0;
    const n = Math.max(1, Math.round(len / SPACING));
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const pt = { x: run.x0 + (run.x1 - run.x0) * t, y: run.y0 + (run.y1 - run.y0) * t };
      addPost(pt.x, pt.y);
      if (prev) ropes.push({ axis: run.axis, side: run.side, ax: prev.x, ay: prev.y, bx: pt.x, by: pt.y });
      prev = pt;
    }
  }
  mergeSteppedCornerPosts();
  posts.sort((a, b) => a.y - b.y || a.x - b.x);
  stats.runs = runs.length;
  stats.posts = posts.length;
  stats.ropesH = ropes.filter((r) => r.axis === "h").length;
  stats.ropesV = ropes.filter((r) => r.axis === "v").length;
  for (let i = 0; i < GRID.length; i++) if (GRID[i] === 1) stats.floorCells++;
}
// Post index for drawRope's link-end test (declared before buildPerimeter so indexPosts can run right after it).
const postKeys = new Set();
function indexPosts() { postKeys.clear(); for (const p of posts) postKeys.add(Math.round(p.x) + "," + Math.round(p.y)); }
function endOnPost(x, y) { return postKeys.has(Math.round(x) + "," + Math.round(y)); }
buildPerimeter();
indexPosts();

// Stepped corners: where the layout outline steps by one or two 40 px cells, the step's two corner posts stand only
// 40-80 px apart and read as a doubled post. Merge posts closer than MERGE_DIST into the cluster's corner post (a post
// where a horizontal and a vertical run meet), and re-anchor the ropes to the merged post so the rope line stays joined.
function sameBoundarySide(a, b) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const e = 3;
  const probes = [[mx + e, my + e], [mx - e, my - e], [mx + e, my - e], [mx - e, my + e]].map(([x, y]) => isWalkableAt(x, y));
  // A real step corner has floor on exactly the two diagonal probes of one side; across a thin spur the middle sits in wall.
  // Posts sit on the boundary line, so the midpoint may fall on either cell; a pair is a step double when the midpoint
  // or any probe beside it is floor. Across a thin wall spur or void gap every sample is wall.
  return isWalkableAt(mx, my) || probes.some(Boolean);
}

function mergeSteppedCornerPosts() {
  const n = posts.length;
  const parent = posts.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    // Only merge step corners: the segment between them must run along the boundary, not cut across a thin wall spur
    // or a narrow void gap (those pairs sit on opposite sides of the wall and must both stay).
    if (Math.hypot(posts[i].x - posts[j].x, posts[i].y - posts[j].y) < MERGE_DIST && sameBoundarySide(posts[i], posts[j])) { const a = find(i), b = find(j); if (a !== b) parent[b] = a; }
  }
  const hEnds = new Set(), vEnds = new Set();
  const key = (x, y) => Math.round(x) + "," + Math.round(y);
  for (const run of runs) {
    (run.axis === "h" ? hEnds : vEnds).add(key(run.x0, run.y0));
    (run.axis === "h" ? hEnds : vEnds).add(key(run.x1, run.y1));
  }
  const groups = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(posts[i]); }
  const remap = new Map();
  const kept = [];
  let merged = 0;
  for (const g of groups.values()) {
    let rep = g.find((p) => hEnds.has(key(p.x, p.y)) && vEnds.has(key(p.x, p.y))) || g[0];
    kept.push(rep);
    for (const p of g) { remap.set(key(p.x, p.y), rep); if (p !== rep) merged++; }
  }
  const out = [];
  for (const r of ropes) {
    const a = remap.get(key(r.ax, r.ay)) || { x: r.ax, y: r.ay };
    const b = remap.get(key(r.bx, r.by)) || { x: r.bx, y: r.by };
    if (key(a.x, a.y) === key(b.x, b.y)) continue;
    const movedA = a.x !== r.ax || a.y !== r.ay, movedB = b.x !== r.bx || b.y !== r.by;
    if (!movedA && !movedB) { out.push(r); continue; }
    if (r.axis === "h") {
      // Horizontal rope sprite is level: keep the line on the end that stayed put (or the first end if both moved).
      const y = movedA && !movedB ? b.y : a.y;
      out.push({ ...r, ax: a.x, ay: y, bx: b.x, by: y });
      if (a.y !== y) out.push({ axis: "v", side: r.side, ax: a.x, ay: y, bx: a.x, by: a.y, link: true });
      if (b.y !== y) out.push({ axis: "v", side: r.side, ax: b.x, ay: y, bx: b.x, by: b.y, link: true });
    } else {
      // Vertical rope sprite is plumb: keep the line on the end that stayed put, and bridge any sideways step.
      const x = movedA && !movedB ? b.x : a.x;
      out.push({ ...r, ax: x, ay: a.y, bx: x, by: b.y });
      if (a.x !== x) out.push({ axis: "h", side: r.side, ax: x, ay: a.y, bx: a.x, by: a.y, link: true });
      if (b.x !== x) out.push({ axis: "h", side: r.side, ax: x, ay: b.y, bx: b.x, by: b.y, link: true });
    }
  }
  posts.length = 0; posts.push(...kept);
  ropes.length = 0; ropes.push(...out);
  stats.mergedPosts = merged;
}

function postWidth() {
  const p = IMG.stanchionVelvetPost;
  const aspect = p ? (p.naturalWidth || p.width) / (p.naturalHeight || p.height) : 0.43;
  return POST_H * aspect;
}

// ======================= Simulation (fixed step) =======================
function step(dt) {
  tick++;
  hero.px = hero.x; hero.py = hero.y;
  prevCamX = cam.x; prevCamY = cam.y;

  const mx = (input.down("right") ? 1 : 0) - (input.down("left") ? 1 : 0);
  const my = (input.down("down") ? 1 : 0) - (input.down("up") ? 1 : 0);
  const dir = norm(mx, my);
  const tvx = dir.x * HERO_SPEED, tvy = dir.y * HERO_SPEED;
  const moving = dir.len > 0;
  const k = 1 - Math.exp(-(moving ? 18 : 24) * dt);
  hero.vx = lerp(hero.vx, tvx, k);
  hero.vy = lerp(hero.vy, tvy, k);
  if (!moving && Math.abs(hero.vx) < 1 && Math.abs(hero.vy) < 1) { hero.vx = 0; hero.vy = 0; }
  // Survivors Map SDF circle collision: smooth sliding along room walls, outer edges and doorway corners.
  const res = stageMap.resolveCircleCollision(hero.x + hero.vx * dt, hero.y + hero.vy * dt, HERO_RADIUS);
  if (res.collided) {
    // Drop the velocity component pushing into the wall so the slide stays smooth.
    const into = hero.vx * res.normalX + hero.vy * res.normalY;
    if (into < 0) { hero.vx -= into * res.normalX; hero.vy -= into * res.normalY; }
  }
  hero.x = res.x; hero.y = res.y;
  if (mx < 0) hero.facing = -1; else if (mx > 0) hero.facing = 1;
  hero.moving = moving;
  if (moving) hero.walkT += dt;

  cam.follow(hero.x, hero.y - HERO_H * 0.35);
  cam.pan(dt, 0, 0);
}

// ======================= Render =======================
function inView(x0, y0, x1, y1, vx, vy, pad) {
  return !(x1 < vx - pad || x0 > vx + VIEW_W + pad || y1 < vy - pad || y0 > vy + VIEW_H + pad);
}

function drawFloor(vx, vy) {
  // Layer 1: seamless stone floor tiles across the whole stage footprint ...
  let draws = drawTiledFloor(ctx, IMG.floorStoneA, vx, vy, VIEW_W, VIEW_H, FLOOR_TILE, MAP_W, MAP_H) || 0;
  // ... then the non-walkable cells (outside rooms and corridors) are covered with the solid dark void.
  const gx0 = Math.max(0, Math.floor((vx - 2) / CS)), gx1 = Math.min(COLS - 1, Math.floor((vx + VIEW_W + 2) / CS));
  const gy0 = Math.max(0, Math.floor((vy - 2) / CS)), gy1 = Math.min(ROWS - 1, Math.floor((vy + VIEW_H + 2) / CS));
  let covered = 0;
  // Merge horizontal runs of void cells into single rects to keep the draw count low.
  for (let gy = gy0; gy <= gy1; gy++) {
    let runStart = -1;
    for (let gx = gx0; gx <= gx1 + 1; gx++) {
      const voidCell = gx <= gx1 && !floorCell(gx, gy);
      if (voidCell && runStart < 0) runStart = gx;
      if (!voidCell && runStart >= 0) {
        drawRect(ctx, runStart * CS, gy * CS, (gx - runStart) * CS, CS, VOID);
        covered += gx - runStart; draws++;
        runStart = -1;
      }
    }
  }
  stats.voidCellsDrawn = covered;
  return draws;
}

function drawPostShadows(vx, vy) {
  if (!IMG.shadow) return;
  const pw = postWidth();
  for (const p of posts) {
    if (!inView(p.x - 40, p.y - 40, p.x + 40, p.y + 40, vx, vy, 0)) continue;
    drawDecal(ctx, IMG.shadow, Math.round(p.x) + 2, Math.round(p.y) + 3, pw * 1.35, pw * 0.55, 0.55);
  }
}

// Merged step corners add short link ropes whose free end meets another rope instead of a post. The normal rope art is
// pulled back from each end to sit on the post hooks, so a link end would stop short and leave a visible gap. These
// helpers say whether a rope end lands on a post; link ends are drawn all the way to the rope they join.

function drawRope(r) {
  if (r.axis === "h") {
    const img = IMG.stanchionVelvetRopeH;
    if (!img) return;
    const pw = postWidth();
    const x0 = Math.min(r.ax, r.bx), x1 = Math.max(r.ax, r.bx);
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const w = (x1 - x0) + pw * 0.5;
    const h = w * ih / iw;
    const attachY = r.ay - POST_H * ROPE_ATTACH;
    drawSprite(ctx, img, Math.round((x0 + x1) * 0.5), Math.round(attachY - h * 0.06), { w, h, anchorY: 0 });
  } else {
    const img = IMG.stanchionVelvetRopeV;
    if (!img) return;
    const y0 = Math.min(r.ay, r.by), y1 = Math.max(r.ay, r.by);
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const topIsPost = endOnPost(r.ax, y0), botIsPost = endOnPost(r.ax, y1);
    const top = topIsPost ? y0 - POST_H * 0.30 : y0 - POST_H * ROPE_ATTACH - 6;
    const bot = botIsPost ? y1 - POST_H * 0.62 : y1 - POST_H * ROPE_ATTACH + 14;
    const h = Math.max(8, bot - top);
    const w = h * iw / ih * 1.15;
    drawSprite(ctx, img, Math.round(r.ax), Math.round(top), { w, h, anchorY: 0 });
  }
}

function drawPost(p) {
  if (!IMG.stanchionVelvetPost) return;
  drawSprite(ctx, IMG.stanchionVelvetPost, Math.round(p.x), Math.round(p.y) + 2, { w: postWidth(), h: POST_H, anchorY: 1 });
}

function drawHero(hx, hy) {
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, hx, hy + 2, HERO_H * 0.62, HERO_H * 0.24, 0.5);
  const img = IMG.hero;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const bob = hero.moving ? bobOffset(hero.walkT, 11, 2.2) : bobOffset(tick / 60, 2.2, 0.8);
  const w = HERO_H * iw / ih;
  // Pure raw sprite: no tint, no flash, no rim.
  drawSprite(ctx, img, hx, hy - Math.abs(bob), { w, h: HERO_H, anchorY: 1, flipX: hero.facing < 0 });
}

// ======================= Minimap (top-right): Survivors Map v1.4 drawMinimap =======================
const MM_W = 176, MM_H = Math.round((MM_W * ROWS) / COLS);
const MM_X = VIEW_W - MM_W - 14, MM_Y = 14;
// The static minimap (frame + every stage cell + POI markers) is baked ONCE with the engine's drawMinimap into an
// offscreen canvas; each frame draws that one cached image, then Crimson's live dot. Keeps the minimap near zero cost.
const MM_PAD = 4;
let minimapCache = null;
function bakeMinimap() {
  if (typeof document === "undefined") return;
  const c = document.createElement("canvas");
  c.width = MM_W + MM_PAD * 2; c.height = MM_H + MM_PAD * 2;
  const g = getCanvas2D(c);
  stageMap.drawMinimap(g, { x: MM_PAD, y: MM_PAD, w: MM_W, h: MM_H, revealAll: true });
  minimapCache = c;
}
function drawMinimapHud(hx, hy) {
  if (minimapCache) drawSprite(ctx, minimapCache, MM_X - MM_PAD, MM_Y - MM_PAD, { anchorX: 0, anchorY: 0 });
  else stageMap.drawMinimap(ctx, { x: MM_X, y: MM_Y, w: MM_W, h: MM_H, revealAll: true });
  // Crimson's live position dot (same placement the engine minimap uses for playerPos).
  const dx = MM_X + (hx / MAP_W) * MM_W, dy = MM_Y + (hy / MAP_H) * MM_H;
  drawRect(ctx, dx - 4.5, dy - 4.5, 9, 9, "#0c0608", 0.85);
  drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, "#ff4d6d");
  drawStrokeRect(ctx, MM_X - 4, MM_Y - 4, MM_W + 8, MM_H + 8, { color: "#8a6a2e", width: 1.5 });
  const room = roomAt(hx, hy);
  drawRect(ctx, MM_X - 4, MM_Y + MM_H + 4, MM_W + 8, 30, "rgba(9, 4, 9, 0.86)");
  drawStrokeRect(ctx, MM_X - 4, MM_Y + MM_H + 4, MM_W + 8, 30, { color: "#8a6a2e", width: 1.2 });
  nameTag(ctx, MM_X + MM_W / 2, MM_Y + MM_H + 15, "SCARLET NAVE", "#f2d49b", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, MM_X + MM_W / 2, MM_Y + MM_H + 27, room ? room.name : "", "#e8c36a", { font: "9px Georgia, serif" });
}

function render(alpha) {
  const a = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1;
  const hx = lerp(hero.px, hero.x, a), hy = lerp(hero.py, hero.y, a);
  const cx = lerp(prevCamX, cam.x, a), cy = lerp(prevCamY, cam.y, a);
  const vx = cx - VIEW_W / 2, vy = cy - VIEW_H / 2;

  clearFrame(ctx, VIEW_W, VIEW_H, VOID);
  let draws = 0;
  withTransform(ctx, -Math.round(vx), -Math.round(vy), 0, 1, 1, () => {
    draws += drawFloor(vx, vy);
    // Layer 2 (ground): soft contact shadows under every stanchion.
    drawPostShadows(vx, vy);
    // Layer 2 + 3: ropes, posts and Crimson, Y-sorted so Crimson walks behind south-facing ropes and in front of north-facing ones.
    const items = [];
    for (const r of ropes) {
      const x0 = Math.min(r.ax, r.bx), x1 = Math.max(r.ax, r.bx);
      const y0 = Math.min(r.ay, r.by), y1 = Math.max(r.ay, r.by);
      if (!inView(x0 - 40, y0 - POST_H - 20, x1 + 40, y1 + 20, vx, vy, 60)) continue;
      const sy = r.axis === "h" ? r.ay - 0.5 : y1 - 0.5;
      items.push({ kind: "rope", r, sy });
    }
    for (const p of posts) {
      if (!inView(p.x - 60, p.y - POST_H - 20, p.x + 60, p.y + 20, vx, vy, 60)) continue;
      items.push({ kind: "post", p, sy: p.y });
    }
    items.push({ kind: "hero", sy: hy });
    for (const it of sortByY(items, (d) => d.sy)) {
      if (it.kind === "rope") drawRope(it.r);
      else if (it.kind === "post") drawPost(it.p);
      else drawHero(hx, hy);
      draws++;
    }
  });
  drawMinimapHud(hx, hy);
  stats.frames++;
  stats.drawCount = draws;
}

// ======================= Boot =======================
loadAssets(ART).then((imgs) => {
  IMG = imgs;
  bakeMinimap();
  cam.jumpTo(hero.x, hero.y - HERO_H * 0.35);
  prevCamX = cam.x; prevCamY = cam.y;
  mode = "play";
  loop.on("input", () => { input.step(); });
  loop.on("logic", (e) => { step(e.dt); });
  loop.on("render", (e) => { render(e ? e.alpha : 1); });
  loop.start();
}).catch((err) => { mode = "error"; console.error("[booba survivors] fatal:", err); });

// ======================= Display: fit the 960x540 logical view to the window + fullscreen (F / button) =======================
function fitCanvas() {
  if (!canvas || typeof window === "undefined") return;
  const ww = window.innerWidth || VIEW_W, wh = window.innerHeight || VIEW_H;
  const s = Math.max(0.05, Math.min(ww / VIEW_W, wh / VIEW_H));
  canvas.style.width = (VIEW_W * s) + "px";
  canvas.style.height = (VIEW_H * s) + "px";
}
if (typeof window !== "undefined" && canvas) {
  fitCanvas();
  window.addEventListener("resize", fitCanvas);
  document.addEventListener("fullscreenchange", fitCanvas);
  const fsBtn = document.getElementById("fsBtn");
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const updateFsButton = () => { if (fsBtn) fsBtn.textContent = fsElement() ? "[x] EXIT FULLSCREEN (F)" : "[ ] FULLSCREEN (F)"; };
  const toggleFullscreen = () => {
    try {
      if (fsElement()) { const ex = document.exitFullscreen || document.webkitExitFullscreen; if (ex) { const p = ex.call(document); if (p && p.catch) p.catch(() => {}); } }
      else { const el = document.documentElement; const rq = el.requestFullscreen || el.webkitRequestFullscreen; if (rq) { const p = rq.call(el); if (p && p.catch) p.catch(() => {}); } }
    } catch (err) { /* fullscreen unavailable: stay windowed */ }
  };
  if (fsBtn) fsBtn.addEventListener("click", (e) => { toggleFullscreen(); if (e.currentTarget && e.currentTarget.blur) e.currentTarget.blur(); });
  window.addEventListener("keydown", (e) => { if (e.code === "KeyF" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) toggleFullscreen(); });
  document.addEventListener("fullscreenchange", updateFsButton);
  updateFsButton();
}

// ======================= Tiny diagnostic hook for bend tests =======================
if (typeof window !== "undefined") {
  window.__booba = {
    snapshot() {
      const st = loop.stats || {};
      const room = roomAt(hero.x, hero.y);
      return {
        mode, tick,
        x: hero.x, y: hero.y, vx: hero.vx, vy: hero.vy, facing: hero.facing, moving: hero.moving,
        walkable: isWalkableAt(hero.x, hero.y),
        sdf: stageMap.getSDF(hero.x, hero.y),
        room: room ? { id: room.id, name: room.name } : null,
        start: { x: stageMap.start.x, y: stageMap.start.y },
        arena: { x: 0, y: 0, w: MAP_W, h: MAP_H },
        camera: { x: cam.x, y: cam.y },
        fps: st.fps || 0,
        drawCount: stats.drawCount,
        renderedFrames: stats.frames,
        perimeter: { runs: stats.runs, posts: stats.posts, ropesH: stats.ropesH, ropesV: stats.ropesV },
        floorCells: stats.floorCells,
        minimap: { x: MM_X, y: MM_Y, w: MM_W, h: MM_H, revealAll: true, cached: !!minimapCache, label: "SCARLET NAVE" },
        layers: ["floor-stone-a", "velvet-stanchions-ropes", "crimson", "stage-layout", "minimap"],
      };
    },
    layout() {
      return {
        cols: COLS, rows: ROWS, cellSize: CS, width: MAP_W, height: MAP_H,
        chambers: chambers.map((c) => ({ id: c.id, name: c.name, x: c.x, y: c.y, bounds: c.bounds })),
        doorways: stageMap.getDoorwayArches().map((d) => ({ id: d.id, x: d.x, y: d.y, orientation: d.orientation, widthPx: d.widthPx })),
        barricadesOpen: stageMap.barricades.every((b) => b.broken),
        grid: Array.from(GRID, (v) => (v === 1 ? 1 : 0)),
      };
    },
    isWalkable(x, y) { return isWalkableAt(x, y); },
    moveHeroTo(x, y) {
      const r = stageMap.resolveCircleCollision(Number(x), Number(y), HERO_RADIUS);
      hero.x = r.x; hero.y = r.y;
      hero.px = hero.x; hero.py = hero.y; hero.vx = 0; hero.vy = 0;
      cam.jumpTo(hero.x, hero.y - HERO_H * 0.35);
      return { x: hero.x, y: hero.y };
    },
  };
}
