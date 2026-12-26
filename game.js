// Booba Survivors - STRIPPED CORE + STAGE LAYOUT + MINIMAP + COMBAT + ENFORCERS (2026-12-23).
// Splaze: "ok lets add the enemies and their attack patterns and crimsons attacks. remember her attacks should start as smaller basic visual animations that progress not only in strength but in apperence as well.."
// Splaze: "ok lets add minimap and stage layout" on top of the stripped core (floor tiles, velvet ropes, Crimson).
// ONE import line brings in the whole engine through the front door ./vendor/newmann.js. The Scarlet Nave multi-room layout,
// wall-slide collision and the minimap come from the engine's Survivors Map v1.4 (createSurvivorsMap / resolveCircleCollision /
// drawMinimap), exactly the map the pre-strip build used for Scarlet Nave (classic-dungeon, seed 42 + 101). Everything is drawn
// with Sprite System draw helpers: draw=0, no ctx filter, no getImageData, no WebGL.
import {
  createEngine, clamp, lerp, norm,
  clearFrame, drawTiledFloor, hash01, drawSprite, drawSpriteFrame, drawDecal, drawRect, drawStrokeRect, nameTag,
  withTransform, sortByY, bobOffset, loadAssets, getCanvas2D, drawBar, drawArcStroke, drawPopups, drawEllipseStroke,
  createSurvivorsMap,
  // Combat (2026-12-23): every combat system below is an engine helper from the same front door.
  waveSpawner, magneticPickup,   createXp, createHealth,
  createRoleRegistry, createRoleController, drawTelegraphs,
  createSwarmDirector, createSpatialHashGrid, createPool,
  createWeaponProgression, resolveWeaponStats, resolveVisualProfile,
  stepBehaviors, hopBob, swingCurve,
  createAudio,
  // Crimson combo animation (2026-12-25): sprite-mesh swing follow-through + hit recoil.
  createMeshGrid, resetMesh, drawDeformedSprite, applyHitRecoil, applySwingFollowThrough, applyBendSway, applyJellyBounce, MESH_PRESETS,
  // Crimson socketed sword (?v=crimsonsockets1, 2026-12-26): Sprite Mesh Deformer v1.1 hand socket + Sprite System v2.8 socketed child.
  sampleMeshSocket, resolveSocket, drawSocketedChildFrame,
} from "./vendor/newmann.js";
import * as SPRITE_HELPERS from "./vendor/newmann.js";
// Scarlet Nave stage theme (2026-12-23): deterministic SNES-style track played through the engine Audio System music bus.
import { createScarletNaveMusic } from "./audio/scarlet-nave-theme.js";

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
// Stage select (2026-12-26): default / ?stage=nave is Stage 1 Scarlet Nave, unchanged. ?stage=cloister (or ?stage=2) is
// Stage 2 The Glacial Cloister, stripped down to ONLY the seamless HD glacial tile floor + Vespera walking on it.
const STAGE_PARAM = (params.get("stage") || "nave").toLowerCase();
const IS_CLOISTER = STAGE_PARAM === "cloister" || STAGE_PARAM === "glacial" || STAGE_PARAM === "stage2" || STAGE_PARAM === "2";

// ======================= Stage layout: Survivors Map v1.4, Scarlet Nave (same settings as the pre-strip build) =======================
// Stage expansion (2026-12-25): Scarlet Nave grown from 4000x3200 to 5400x4320 (~35% larger per side, ~1.82x area).
const MAP_W = 5400, MAP_H = 4320;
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
    "action pause KeyP Escape",
    "action pick1 Digit1 Numpad1",
    "action pick2 Digit2 Numpad2",
    "action pick3 Digit3 Numpad3",
    "action tier4 Digit4",
    "action tier5 Digit5",
    "action tier6 Digit6",
    "action retry KeyR Enter",
    "action revive KeyE",
    "action confirm Space Enter",
  ].join("\n"),
  // No camera bounds: near an edge the camera keeps following Crimson, so the full stanchions, ropes and the void past them stay in view.
  camera: { mode: "free", x: stageMap.start.x, y: stageMap.start.y, free: { followEase: 0.0008 } },
  lighting: false,
  debug: false,
});
const { ctx, input, camera: cam, loop, canvas } = E;

// ======================= HD rendering (?v=hd1, 2026-12-24) =======================
// The logical view stays exactly 960x540 (gameplay, hitboxes, camera, minimap and UI layout unchanged). Only the canvas
// backing store grows to the real device pixels the canvas covers on screen: at least 2x (1920x1080) and up to 3x
// (2880x1620) on Retina / 1440p / 4K screens. Every frame the engine's clearFrame resets the transform, so the world and UI
// are drawn inside one engine withTransform scaled by HD, and text, sprites and cached surfaces are rasterised at HD pixels.
const HD_MIN = 2, HD_MAX = 3;
let HD = 1;            // backing px per logical px (canvas.width / VIEW_W)
let hdDirty = false;   // set when HD changes; caches are re-baked at the start of the next render
let hdSized = false;   // true once the backing store was sized at least once
const hdCaches = [];   // re-bake hooks for offscreen caches
function hdTargetScale() {
  if (typeof window === "undefined" || !canvas) return 1;
  const dpr = Number(window.devicePixelRatio) > 0 ? Number(window.devicePixelRatio) : 1;
  const rc = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
  const cssW = rc && rc.width > 0 ? rc.width : (window.innerWidth || VIEW_W);
  const want = (cssW * dpr) / VIEW_W;
  // Snap up to quarter steps so tiny layout jitter never re-bakes, never below the real pixel need.
  return clamp(Math.ceil(want * 4 - 1e-6) / 4, HD_MIN, HD_MAX);
}
function applyHdScale(force) {
  if (!canvas || typeof document === "undefined") return;
  const s = hdTargetScale();
  const w = Math.round(VIEW_W * s), h = Math.round(VIEW_H * s);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const nh = canvas.width / VIEW_W;
  hdSized = true;
  if (force || Math.abs(nh - HD) > 1e-9) { HD = nh; hdDirty = true; }
}
function rebakeHdCaches() {
  hdDirty = false;
  for (const fn of hdCaches) fn();
}

const ART = {
  floorStoneA: "./assets/floor-stone-a.png",
  stanchionVelvetPost: "./assets/stanchion-velvet-post.png",
  stanchionVelvetRopeH: "./assets/stanchion-velvet-rope-h.png",
  stanchionVelvetRopeV: "./assets/stanchion-velvet-rope-v.png",
  hero: "./assets/hero.png",
  heroIdle: "./assets/hero-idle-strip.png?v=crimsonanim2",
  heroRun: "./assets/hero-run-strip.png?v=crimsonanim2",
  heroIdleBody: "./assets/hero-idle-body-strip.png?v=crimsonanim2",
  heroRunBody: "./assets/hero-run-body-strip.png?v=crimsonanim2",
  heroIdleSword: "./assets/hero-idle-sword-strip.png?v=crimsonanim2",
  heroRunSword: "./assets/hero-run-sword-strip.png?v=crimsonanim2",
  shadow: "./assets/shadow.png",
  thrall: "./assets/covenant-thrall.png",
  warden: "./assets/covenant-warden.png",
  hexer: "./assets/covenant-hexer.png",
  vowhunter: "./assets/covenant-vowhunter.png",
  overlord: "./assets/boss-overlord.png?v=hd2",
  matriarch: "./assets/boss-matriarch.png?v=hd2",
  crimsonGorgon: "./assets/boss-crimson-gorgon.png?v=crimsongorgon1",
  crimsonViper: "./assets/enemy-crimson-viper.png?v=crimsongorgon1",
  slashArc: "./assets/slash-arc.png",
  bolt: "./assets/scarlet-bolt.png",
  sigil: "./assets/blood-sigil.png",
  rune: "./assets/rune-circle.png",
  aura: "./assets/aura-ring.png",
  gemGreen: "./assets/xp-gem-green.png",
  gemPurple: "./assets/xp-gem-purple.png",
  gemGold: "./assets/xp-gem-gold.png",
  heal: "./assets/heal-chalice.png",
  iconCleave: "./assets/icon-cleave-2x.png",
  iconSigil: "./assets/icon-sigil-2x.png",
  // Bouncy animated card strips restored (2026-12-23): Grok Imagine Video strips, 12 unique 288x216 frames each, drawn only on the level-up cards.
  cardCleave: "./assets/card-cleave-strip.png?v=hd2",
  cardSigil: "./assets/card-sigil-strip.png?v=hd2",
  cardBolt: "./assets/card-bolt-strip.png?v=hd2",
  cardHaste: "./assets/card-haste-strip.png?v=hd2",
  cardHeart: "./assets/card-heart-strip.png?v=hd2",
  cardMagnet: "./assets/card-magnet-strip.png?v=hd2",
  cardElixir: "./assets/card-elixir-strip.png?v=hd2",
  cardEvoNova: "./assets/card-evo-nova-strip.png?v=hd2",
  cardEvoHalo: "./assets/card-evo-halo-strip.png?v=hd2",
  cardEvoBarrage: "./assets/card-evo-barrage-strip.png?v=hd2",
  // Crimson's animated bouncy showcase portrait, 12 frames of 240x320, shown on the level-up screen.
  waifuCrimson: "./assets/waifu-crimson-select.png?v=hd2",
  // Simps (2026-12-25): captive + freed companion sprites (Grok Imagine, Sprite Maker v1.2 cutProp + trim + defringe) and two
  // animated 12-frame choice card strips (Grok Imagine Video), drawn with drawSpriteFrame ping-pong like the level-up cards.
  simpCaptive: "./assets/simp-captive.png?v=stagesimps1",
  simpAlly: "./assets/simp-ally.png?v=stagesimps1",
  cardSimpConsume: "./assets/card-simp-consume-strip.png?v=stagesimps1",
  cardSimpAlly: "./assets/card-simp-ally-strip.png?v=stagesimps1",
  // Enforcers (2026-12-23): Iron Golem + the shattered abyss pit he pounds into the floor (Grok Imagine, Sprite Maker v1.2 cutProp).
  ironGolem: "./assets/enforcer-iron-golem.png",
  bloodCantor: "./assets/enforcer-blood-cantor.png",
  // Gold abyss (2026-12-25): the crater shaft now shows dimmed gold, a goblet and a sword deep below (Grok Imagine edit, Sprite Maker cutProp).
  abyssPit: "./assets/abyss-pit-crater-gold.png?v=goldabyss2",
  // Gold abyss (2026-12-25): seamless Grok Imagine treasure hoard + carved slate underside ledge (Sprite Maker v1.2 seamless / crop).
  // Gold abyss v2 (2026-12-25): high-altitude coin-sea base + three distant treasure landmark clusters (Grok Imagine, Sprite Maker v1.2).
  abyssCoinSea: "./assets/abyss-coin-sea.png?v=goldabyss2",
  abyssLandmarkArmor: "./assets/abyss-landmark-armor.png?v=goldabyss2",
  abyssLandmarkChalices: "./assets/abyss-landmark-chalices.png?v=goldabyss2",
  abyssLandmarkBlades: "./assets/abyss-landmark-blades.png?v=goldabyss2",
  abyssStoneLedge: "./assets/abyss-stone-ledge.png?v=goldabyss2",
  // Gold abyss v3 (2026-12-25): dark stone treasure-vault floor + three new treasure-pile props (Grok Imagine, Sprite Maker v1.2).
  abyssVaultFloor: "./assets/abyss-vault-floor.png?v=goldabyss3",
  abyssPileCoinsLarge: "./assets/abyss-pile-coins-large.png?v=goldabyss3",
  abyssPileChestHoard: "./assets/abyss-pile-chest-hoard.png?v=goldabyss3",
  abyssPileCrownRelics: "./assets/abyss-pile-crown-relics.png?v=goldabyss3",
  // Scarlet Nave traps (2026-12-25): Grok Imagine spike grates + gargoyle dart emitter + dart bolt, Sprite Maker v1.2 cutProp.
  trapSpikeIdle: "./assets/trap-spike-idle.png?v=traps1",
  trapSpikeWarn: "./assets/trap-spike-warn.png?v=traps1",
  trapSpikeActive: "./assets/trap-spike-active.png?v=traps1",
  trapSpikeBlades: "./assets/trap-spike-blades.png?v=goldabyss2-spikes2",
  trapSpikeBlade: "./assets/trap-spike-blade.png?v=goldabyss2-spikes2",
  trapDartEmitter: "./assets/trap-dart-emitter.png?v=traps1",
  trapDartBolt: "./assets/trap-dart-bolt.png?v=traps1",
};
// Stage 2 stripped Glacial Cloister art (only requested when ?stage=cloister / ?stage=2, so Stage 1 loads exactly as before).
if (IS_CLOISTER) {
  ART.floorCloisterHd = "./assets/floor-cloister-hd.png?v=cloisterstrip1";
  delete ART.floorStoneA; // Stage 2 never draws the Scarlet Nave floor
  ART.vespera = "./assets/hero-vespera.png?v=cloisterstrip1";
}
let IMG = {};
// Combat sprites are 500-1100 px sources drawn at 15-200 px. Downscaling them every frame is costly on a software renderer,
// so each one is baked ONCE at startup into a small offscreen canvas near its largest on-screen size (Sprite System drawSprite).
const BAKE_H = { thrall: 128, warden: 208, hexer: 184, vowhunter: 164, overlord: 288, matriarch: 360, slashArc: 420, bolt: 64, sigil: 96,
  rune: 420, aura: 420, gemGreen: 48, gemPurple: 48, gemGold: 56, heal: 56, shadow: 128,
  ironGolem: 280, abyssPit: 320, bloodCantor: 280, crimsonGorgon: 720, crimsonViper: 160,
  trapSpikeIdle: 150, trapSpikeWarn: 150, trapSpikeActive: 170, trapDartEmitter: 150, trapDartBolt: 24 };
// The 1024 px floor tile is drawn at 320 world px, so every frame paid a 1024 -> 320 downscale per tile. Bake it once at 320 px.
function bakeFloorTile() {
  const img = IMG.floorStoneA;
  if (!img || typeof document === "undefined") return;
  const src = HD_SRC.floorStoneA || img;
  const px = Math.round(FLOOR_TILE * HD);
  const c = document.createElement("canvas");
  c.width = px; c.height = px;
  const g = getCanvas2D(c);
  withTransform(g, 0, 0, 0, px / FLOOR_TILE, px / FLOOR_TILE, () => {
    drawSprite(g, src, FLOOR_TILE / 2, FLOOR_TILE / 2, { w: FLOOR_TILE, h: FLOOR_TILE });
  });
  IMG.floorStoneA = c;
  floorCache = null; // the floor chunk cache holds the old tile bake
}
function bakeCombatSprites() {
  if (typeof document === "undefined") return;
  for (const [k, h0] of Object.entries(BAKE_H)) {
    const img = HD_SRC[k] || IMG[k];
    if (!img) continue;
    const h = Math.round(h0 * HD); // baked at HD pixels so crowds stay crisp on 1080p+ screens
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (ih <= h) { IMG[k] = img; continue; }
    const w = Math.max(1, Math.round(h * iw / ih));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = getCanvas2D(c);
    drawSprite(g, img, w / 2, h / 2, { w, h });
    IMG[k] = c;
  }
}
// Original decoded images, kept so the HD bakes can be redone from the source pixels when the backing scale changes.
const HD_SRC = {};
function keepHdSources() { for (const k of Object.keys(IMG)) if (!(k in HD_SRC)) HD_SRC[k] = IMG[k]; }
hdCaches.push(() => { bakeFloorTile(); bakeCombatSprites(); });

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


// ======================= COMBAT (2026-12-23): Scarlet Covenant enemies + attack patterns, Crimson's evolving attacks =======================
// Engine pieces used: Enemy Roles v1 (createRoleRegistry / createRoleController: APPROACH -> WINDUP telegraph -> COMMIT -> RECOVERY,
// poise / stagger, knockback channel, takeDamage), Survivors Map v1.4 (resolveSpawnPoint wall-aware spawns, updateFlowField +
// computeEnemyStep anti-snag navigation, resolveCircleCollision wall slide), Gameplay Presets (waveSpawner ring placement around the
// player, magneticPickup gem pull), Swarm Density v1 (ring body caps + role mix), Progression System v1.1 (createXp curve, createHealth
// i-frames), Weapon Progression v1 (Crimson kit levels, visual tiers, evolution recipes), Effects System v2 (pooled slash crescents,
// hit sparks, shockwave rings, capped), Spatial Grid v1 (createSpatialHashGrid enemy queries, createPool), Entity Behaviors v1 (hopBob),
// Sprite System (drawSprite / drawDecal / drawArcStroke / drawEllipseStroke / drawBar / drawPopups / nameTag).
const WEAPON_LV_PARAM = params.get("weaponLv");
const DEBUG_TIERS = params.get("debug") === "1" || WEAPON_LV_PARAM !== null;
const NO_SPAWN = params.get("nospawn") === "1";
const GOD = params.get("god") === "1";
const BOSS_PARAM = params.get("boss");
const HYBRID_GATE_LEVEL = 20, HYBRID_GATE_TIME = 480;
const GORGON_REGEN_PER_SEC = 18, GORGON_MAX_VIPERS = 12, GORGON_CROWD_CAP = 8;
const GORGON_PETRIFY_SEC = 1.8, GORGON_PETRIFY_GRACE = 0.8;

// ---------- Enemy roster (pre-strip Scarlet Covenant stats) ----------
const ENEMY_INFO = Object.freeze({
  fodder:   { name: "BLOOD THRALL",    sprite: "thrall",    w: 66,  h: 61,  r: 16, hop: { rate: 13, height: 5 }, xp: 1 },
  bruiser:  { name: "SANCTUM WARDEN",  sprite: "warden",   w: 96,  h: 101, r: 24, hop: { rate: 6,  height: 3 }, xp: 2 },
  ranged:   { name: "CHOIR HEXER",     sprite: "hexer",    w: 46,  h: 88,  r: 18, hop: { rate: 3,  height: 5 }, xp: 2 },
  dasher:   { name: "VOW-HUNTER",      sprite: "vowhunter", w: 76, h: 79,  r: 19, hop: { rate: 9,  height: 4 }, xp: 3 },
  miniboss: { name: "ARCH-INQUISITOR", sprite: "overlord", w: 104, h: 140, r: 34, hop: { rate: 5,  height: 3 }, xp: 8 },
  final:    { name: "THE CRIMSON GORGON", sprite: "crimsonGorgon", w: 140, h: 215, r: 44, hop: { rate: 3.2, height: 2 }, xp: 0 },
  gorgon_viper: { name: "CRIMSON VIPER", sprite: "crimsonViper", w: 54, h: 46, r: 15, hop: { rate: 11, height: 3.5 }, xp: 1 },
  enforcer_iron_golem: { name: "IRON GOLEM", sprite: "ironGolem", w: 120, h: 130, r: 36, hop: { rate: 4, height: 2.5 }, xp: 12 },
  enforcer_blood_cantor: { name: "BLOOD CANTOR", sprite: "bloodCantor", w: 112, h: 142, r: 34, hop: { rate: 3.5, height: 3 }, xp: 16 },
});
// Role attack patterns straight from the pre-strip build's Enemy Roles v1 defaults, with the Covenant's own HP / speed.
const roleRegistry = createRoleRegistry({
  roles: {
    fodder:   { id: "fodder", name: "Blood Thrall", hp: 4, contactDamage: 2, speed: 100, threatWeight: 0.25, knockbackResist: 0, poise: 0, radius: 16, iframeSec: 0.6, contactIframeSec: 0.6, attacks: [] },
    bruiser:  { id: "bruiser", name: "Sanctum Warden", hp: 32, contactDamage: 2, speed: 46, threatWeight: 5, knockbackResist: 0.7, poise: 14, poiseRecoverSec: 3, staggerSec: 0.8, radius: 24, iframeSec: 0.8, contactIframeSec: 0.8,
      attacks: [{ id: "slam", kind: "circle", anchor: "self", windupSec: 0.9, commitSec: 0.15, recoverySec: 1.1, damage: 3, range: 95, radius: 105, iframeSec: 0.8 }] },
    ranged:   { id: "ranged", name: "Choir Hexer", hp: 9, contactDamage: 2, speed: 72, threatWeight: 3, knockbackResist: 0.1, poise: 0, radius: 18, iframeSec: 0.6, contactIframeSec: 0.6,
      band: { min: 220, max: 300, orbitSpeed: 0.9 },
      attacks: [{ id: "shot", kind: "lane", windupSec: 0.7, commitSec: 0.1, recoverySec: 0.8, damage: 2, range: 340, length: 360, width: 14, projectileSpeed: 310, projectileRadius: 6, iframeSec: 0.6 }] },
    dasher:   { id: "dasher", name: "Vow-Hunter", hp: 20, contactDamage: 3, speed: 62, threatWeight: 4, knockbackResist: 0.3, poise: 8, poiseRecoverSec: 3, staggerSec: 0.6, radius: 20, iframeSec: 0.8, contactIframeSec: 0.8,
      attacks: [{ id: "lunge", kind: "lane", windupSec: 0.6, commitSec: 0.55, recoverySec: 0.8, damage: 3, range: 300, length: 260, width: 44, dashSpeed: 420, iframeSec: 0.8 }] },
    miniboss: { id: "miniboss", name: "Arch-Inquisitor", hp: 220, contactDamage: 4, speed: 66, threatWeight: 10, knockbackResist: 0.9, poise: 28, poiseRecoverSec: 4, staggerSec: 1.0, radius: 34, iframeSec: 1.0, contactIframeSec: 1.0, attackChoice: "cycle",
      attacks: [
        { id: "heavy-slam", kind: "circle", anchor: "target", windupSec: 1.0, commitSec: 0.2, recoverySec: 1.2, damage: 4, range: 260, radius: 120, iframeSec: 1.0 },
        { id: "charge", kind: "lane", windupSec: 0.85, commitSec: 0.6, recoverySec: 1.0, damage: 4, range: 380, length: 340, width: 60, dashSpeed: 460, iframeSec: 1.0 },
        { id: "sweep", kind: "arc", windupSec: 0.8, commitSec: 0.25, recoverySec: 1.0, damage: 3, range: 150, radius: 160, arcSpan: 2.2, iframeSec: 1.0 },
      ] },
    // Enforcer class (2026-12-23): Enforcers borrow the miniboss archetype so the engine keeps its >= 0.65 s minimum windup
    // fairness and the full APPROACH -> WINDUP -> COMMIT -> RECOVERY -> STAGGER -> DEAD state machine.
    enforcer_iron_golem: { id: "enforcer_iron_golem", name: "Iron Golem", baseRole: "miniboss", hp: 170, contactDamage: 3, speed: 82, threatWeight: 12, knockbackResist: 0.92, poise: 32, armor: 0.45, poiseRecoverSec: 4, staggerSec: 0.9, radius: 36, iframeSec: 1.0, contactIframeSec: 1.0, attackChoice: "cycle",
      attacks: [
        // Movement check: locks onto Crimson at windup start and pounds a persistent lethal abyss pit there.
        { id: "pit-pound", kind: "circle", anchor: "target", windupSec: 1.15, commitSec: 0.25, recoverySec: 0.7, damage: 5, range: 280, radius: 62, iframeSec: 1.0 },
        // Anti-melee check: a devastating close-range ground stomp around himself.
        { id: "seismic-stomp", kind: "circle", anchor: "self", windupSec: 0.95, commitSec: 0.25, recoverySec: 0.75, damage: 12, range: 170, radius: 135, iframeSec: 1.0 },
      ] },
    // Second Enforcer (2026-12-23): the Blood Cantor checks attack speed / DPS uptime by mending himself and nearby thralls
    // unless Crimson keeps hitting him (rapid hits suppress his healing).
    enforcer_blood_cantor: { id: "enforcer_blood_cantor", name: "Blood Cantor", baseRole: "miniboss", hp: 210, contactDamage: 3, speed: 62, threatWeight: 12, knockbackResist: 0.9, poise: 26, poiseRecoverSec: 4, staggerSec: 0.9, radius: 34, iframeSec: 1.0, contactIframeSec: 1.0, attackChoice: "cycle",
      attacks: [
        // DPS-uptime check: a long-reach hymn that heals the Cantor and nearby enemies.
        { id: "mending-hymn", kind: "circle", anchor: "self", windupSec: 1.0, commitSec: 0.35, recoverySec: 1.1, damage: 1, range: 520, radius: 175, iframeSec: 1.0 },
        // Drain: a marked circle under Crimson that hurts her and siphons blood back to the Cantor.
        { id: "chalice-siphon", kind: "circle", anchor: "target", windupSec: 0.95, commitSec: 0.25, recoverySec: 1.0, damage: 6, range: 340, radius: 82, iframeSec: 1.0 },
      ] },
    gorgon_viper: { id: "gorgon_viper", name: "Crimson Viper", hp: 35, contactDamage: 3, speed: 155, threatWeight: 0.5, knockbackResist: 0.15, poise: 0, radius: 15, iframeSec: 0.6, contactIframeSec: 0.6, attacks: [] },
    final: { id: "final", name: "The Crimson Gorgon", baseRole: "miniboss", hp: 4800, contactDamage: 5, speed: 72, threatWeight: 12, knockbackResist: 0.98, poise: 75, poiseRecoverSec: 4.5, staggerSec: 1.4, radius: 44, iframeSec: 1.0, contactIframeSec: 1.0, attackChoice: "cycle",
      attacks: [
        // 1. Short-Range Stone Glare: 0.85 s molten-gold cone telegraph (~210 px, +/-50 deg) that petrifies Crimson for 1.8 s.
        { id: "gorgon-glare", kind: "arc", windupSec: 0.85, commitSec: 0.30, recoverySec: 1.15, damage: 3, range: 225, radius: 210, arcSpan: 1.745, iframeSec: 0.9 },
        // 2. Snake Toss: hurls a fan of 3 (Phase 1) or 5 (Phase 2) live HD Crimson Vipers.
        { id: "gorgon-snakes", kind: "arc", windupSec: 0.78, commitSec: 0.25, recoverySec: 1.05, damage: 2, range: 460, radius: 170, arcSpan: 1.4, iframeSec: 0.9 },
        // 3. Cursed Ruby Spear Thrust & Sweep: telegraphed crimson-gold crescent sweep + forward lunge.
        { id: "gorgon-spear", kind: "arc", windupSec: 0.82, commitSec: 0.28, recoverySec: 1.0, damage: 7, range: 210, radius: 195, arcSpan: 2.35, iframeSec: 1.0 },
        // 4. Tail Slither Dash: rapid slither across the Nave floor to close distance and set up Stone Glare.
        { id: "gorgon-slither", kind: "lane", windupSec: 0.72, commitSec: 0.52, recoverySec: 0.85, damage: 6, range: 440, length: 340, width: 68, dashSpeed: 540, iframeSec: 1.0 },
      ] },
  },
});
const roles = createRoleController({ rng: E.rng, registry: roleRegistry });
// ---------- Defense & wave scaling (2026-12-23) ----------
// Role armor lives in game code: the Enemy Roles registry validates and freezes its own fields and drops unknown keys such
// as "armor", so per-role armor is kept here (the Iron Golem's 0.45 stays as his baseline / fallback).
const ROLE_ARMOR = Object.freeze({
  fodder: 0, ranged: 0, dasher: 0.20, bruiser: 0.40, miniboss: 0.35, final: 0.55, gorgon_viper: 0,
  enforcer_iron_golem: 0.45, enforcer_blood_cantor: 0,
});
// Iron Golem defense split (2026-12-25): 2x his baseline 0.45 against ranged attacks, weaker against melee.
//   ranged ("bolt" blood bolts, "dart" trap darts): 0.90 -> takes 10% of the hit, rounded, at least 1.
//   melee  ("cleave" slash + its Lv 5 shockwave, "sigil" orbiting sigils, "spike" spike grates): 0.20 -> takes 80%, at least 1.
// Both drop to 0 while armorExposed(e) is true (STAGGER or his 2 s post-stomp EXPOSED window).
// Unknown / omitted sources fall back to the ROLE_ARMOR baseline.
const ROLE_ARMOR_BY_TYPE = Object.freeze({
  enforcer_iron_golem: Object.freeze({ ranged: 0.90, melee: 0.20 }),
});
const ATTACK_TYPE_BY_SRC = Object.freeze({ bolt: "ranged", dart: "ranged", cleave: "melee", sigil: "melee", spike: "melee" });
// Wave HP scaling for every non-Enforcer role (bosses included): 1 + 0.25 * ring, ring = ringIndex().
// ringIndex() at the Arch-Inquisitor (2:30 = 150 s) is 2 -> 1.50x (220 -> 330 HP);
// at the Crimson Matriarch (6:00 = 360 s) it is 4 -> 2.00x (1100 -> 2200 HP). Rings top out at 5 (2.25x).
const WAVE_HP_STEP = 0.25;
function waveHpScale(ring) { return 1 + WAVE_HP_STEP * ring; }
// Repeat Enforcers: each repeat appearance of an Enforcer type adds +30% of its base HP (1st = 1.0x, 2nd = 1.3x, 3rd = 1.6x).
const REPEAT_ENFORCER_HP_STEP = 0.30;
// Active non-boss crowd cap (was 46).
const ACTIVE_CAP = 80;
// Crowd cap 80 (2026-12-23): the engine's default density rings stop late crowds at a threat budget of 88 (about 45 bodies),
// so the late rings get a bigger threat budget and higher heavy-role caps. Rings 0-2 (before 2:30) are the engine defaults,
// so early waves are unchanged. Same ring ids / start times / spawn intervals / role weights as the defaults.
const DR = (id, name, startSec, maxConcurrent, threatBudget, spawnIntervalSec, roleCaps, roleWeights) =>
  ({ id, name, startSec, maxConcurrent, threatBudget, spawnIntervalSec, roleCaps, roleWeights });
const DENSITY_RINGS_80 = [
  DR("opening", "Ring 0 - Opening", 0, 8, 8, 2.4, { fodder: 8, bruiser: 0, ranged: 0, dasher: 0, miniboss: 0 }, { fodder: 6, bruiser: 0, ranged: 0, dasher: 0, miniboss: 0 }),
  DR("first-pressure", "Ring 1 - First Pressure", 60, 16, 22, 1.8, { fodder: 16, bruiser: 3, ranged: 0, dasher: 0, miniboss: 0 }, { fodder: 6, bruiser: 2, ranged: 0, dasher: 0, miniboss: 0 }),
  DR("mixed-threat", "Ring 2 - Mixed Threat", 150, 28, 36, 1.35, { fodder: 28, bruiser: 4, ranged: 4, dasher: 0, miniboss: 0 }, { fodder: 6, bruiser: 2, ranged: 1.5, dasher: 0, miniboss: 0 }),
  DR("elite-check", "Ring 3 - Elite Check", 270, 58, 84, 1.05, { fodder: 58, bruiser: 9, ranged: 8, dasher: 5, miniboss: 1 }, { fodder: 7, bruiser: 2, ranged: 1.5, dasher: 1, miniboss: 0 }),
  DR("swarm-squeeze", "Ring 4 - Swarm Squeeze", 390, 68, 118, 0.8, { fodder: 68, bruiser: 12, ranged: 11, dasher: 8, miniboss: 1 }, { fodder: 8, bruiser: 2, ranged: 1.5, dasher: 1.2, miniboss: 0 }),
  DR("boss-gate", "Ring 5 - Boss Gate", 510, 84, 200, 0.7, { fodder: 84, bruiser: 16, ranged: 15, dasher: 12, miniboss: 1 }, { fodder: 9, bruiser: 2, ranged: 1.5, dasher: 1.5, miniboss: 0 }),
];
const swarm = createSwarmDirector({ rng: E.rng, table: { rings: DENSITY_RINGS_80 } });
const waves = waveSpawner({
  seed: SEED + 11, viewport: { w: VIEW_W, h: VIEW_H }, margin: 60,
  bounds: { x: 40, y: 40, w: MAP_W - 80, h: MAP_H - 80 },
  waves: [{ start: 0.8, burstInterval: 2.4, burst: 1, type: "pack" }],
});
const enemyGrid = createSpatialHashGrid({ cell: 96 });
const enemyById = new Map();
function nearEnemies(x, y, r) { const out = []; for (const id of enemyGrid.queryRadius(x, y, r)) { const e = enemyById.get(id); if (e) out.push(e); } return out; }

// ---------- Crimson's kit: Weapon Progression v1, same Crimson config as the pre-strip build ----------
const WP_CONFIG_CRIMSON = {
  weapons: [
    {
      id: "cleave", name: "CRIMSON CLEAVE", kind: "melee", tags: ["blade", "crimson"],
      levels: [
        { damage: 3, cooldown: 0.75, reach: 50, area: 1.00, count: 1, pierce: 99, knockback: 260, halfArc: 0.46 },
        { damage: 4, cooldown: 0.67, reach: 88, area: 1.12, count: 1, pierce: 99, knockback: 270, halfArc: 0.72 },
        { damage: 5, cooldown: 0.59, reach: 128, area: 1.24, count: 1, pierce: 99, knockback: 280, halfArc: 1.00 },
        { damage: 6, cooldown: 0.51, reach: 170, area: 1.36, count: 1, pierce: 99, knockback: 290, halfArc: 1.28 },
        { damage: 7, cooldown: 0.43, reach: 212, area: 1.48, count: 1, pierce: 99, knockback: 300, halfArc: 1.58 },
      ],
      visual: {
        1: { scale: 1.00, intensity: 0.30, palette: ["#fff1c8", "#ff3a5a", "#a00820"], ribbonWidth: 2, trailLength: 6, vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.30, intensity: 0.58, palette: ["#ffe39c", "#ff4d6d", "#b80c2e"], ribbonWidth: 5, trailLength: 10, vfxFlags: ["glowLight", "doubleArc"], particleBudget: 28, additiveBudget: 14 },
        5: { scale: 1.56, intensity: 0.80, palette: ["#fff4d6", "#ff6b3d", "#c8102e"], ribbonWidth: 8, trailLength: 14, vfxFlags: ["shockwaveOnHit"], particleBudget: 40, additiveBudget: 22 },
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
        1: { scale: 1.00, intensity: 0.30, palette: ["#ffd0e4", "#ff2a55", "#7a0820"], ribbonWidth: 6, trailLength: 8, vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.20, intensity: 0.58, palette: ["#ffe3f0", "#ff4d88", "#9e0b36"], ribbonWidth: 8, trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 26, additiveBudget: 14 },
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
        1: { scale: 1.00, intensity: 0.32, palette: ["#ffffff", "#ff5a8a", "#c8102e"], ribbonWidth: 5, trailLength: 8, vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
        3: { scale: 1.22, intensity: 0.58, palette: ["#fff0c8", "#ff4d7a", "#a80c2c"], ribbonWidth: 7, trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 28, additiveBudget: 14 },
        5: { scale: 1.44, intensity: 0.80, palette: ["#ffffff", "#ffd27a", "#ff2a55"], ribbonWidth: 9, trailLength: 15, vfxFlags: ["shockwaveOnHit"], particleBudget: 40, additiveBudget: 22 },
        evolved: { scale: 1.76, intensity: 0.96, palette: ["#ffffff", "#ffe08a", "#ff2a6d", "#800828"], ribbonWidth: 12, trailLength: 20, vfxFlags: ["evolvedBarrage"], particleBudget: 56, additiveBudget: 30 },
      },
    },
  ],
  passives: [
    { id: "heart", name: "CRIMSON VITALITY", maxLevel: 4, modifiers: { might: 0.08, maxHp: 2 } },
    { id: "haste", name: "FLEET HEELS", maxLevel: 4, modifiers: { haste: 0.07, moveSpeed: 0.08 } },
    { id: "magnet", name: "SOUL MAGNET", maxLevel: 3, modifiers: { area: 0.08, pickupRange: 0.15 } },
  ],
  recipes: [
    { id: "sanguine_nova", name: "SANGUINE NOVA", baseWeapon: "cleave", requiresWeaponLevel: 5, catalystPassive: "heart", requiresPassiveLevel: 1, evolvedStats: { damage: 13, cooldown: 0.36, reach: 248, area: 1.85, count: 2, pierce: 99, knockback: 350, halfArc: 1.85 } },
    { id: "covenant_halo", name: "COVENANT HALO", baseWeapon: "sigil", requiresWeaponLevel: 5, catalystPassive: "haste", requiresPassiveLevel: 1, evolvedStats: { damage: 11, cooldown: 0.25, reach: 114, area: 1.80, count: 7, speed: 5.00, knockback: 230 } },
    { id: "crimson_barrage", name: "CRIMSON BARRAGE", baseWeapon: "bolt", requiresWeaponLevel: 5, catalystPassive: "magnet", requiresPassiveLevel: 1, evolvedStats: { damage: 14, cooldown: 0.44, speed: 640, count: 5, pierce: 5, knockback: 260 } },
  ],
  startingWeapons: ["cleave"],
  startingPassives: [],
  maxWeapons: 4,
  maxPassives: 4,
  guaranteedEvolution: true,
  fallbackCard: { id: "elixir", name: "BLOOD ELIXIR", description: "INSTANT HEAL +5 HP" },
};
const wp = createWeaponProgression(WP_CONFIG_CRIMSON);
const xpSys = createXp({});
const health = createHealth({ maxHp: 20, iframeSec: 0.7 });
// Death choice (2026-12-25): starter snapshots so RETRY RUN can rebuild a truly fresh run. health.heal() refuses to heal
// the dead (progression-system createHealth: "The dead cannot be healed"), so a retry after death used to restart at 0 HP.
// hydrate() sets HP directly and revives, so the fresh run restores these exact starter states.
const START_HEALTH = health.serialize();
const START_XP = xpSys.serialize();
const START_WP = wp.serialize();
// Lightweight pooled spark / ring effects (Spatial Grid v1 createPool). The Effects System v2 particles looked right but its
// per-particle lighter-blend "spark" shape and anti-aliased ring strokes cost ~30-50 ms per frame in software-rendered Chrome
// during dense combat, so the same crimson sparks, death embers and shockwave rings are drawn as tiny pooled rects / ellipse strokes.
const sparks = [], gorgonFx = [];
const sparkPool = createPool(() => ({ x: 0, y: 0, vx: 0, vy: 0, t: 0, life: 0.3, size: 3, color: "#d4143a", grav: 200 }));
const rings = [];
function sparkBurst(x, y, count, colors, opt) {
  const o = opt || {};
  for (let i = 0; i < count; i++) {
    if (sparks.length >= 160) { const old = sparks.shift(); sparkPool.release(old); }
    const p = sparkPool.acquire();
    const a = E.rng() * Math.PI * 2, sp = (o.speed || 170) * (0.45 + E.rng() * 0.8);
    p.x = x; p.y = y; p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp - (o.up || 40);
    p.t = 0; p.life = (o.life || 0.3) * (0.7 + E.rng() * 0.6); p.size = (o.size || 3) * (0.7 + E.rng() * 0.6);
    p.color = colors[(E.rng() * colors.length) | 0]; p.grav = o.grav === undefined ? 220 : o.grav;
    sparks.push(p);
  }
}
function ringFx(x, y, r0, r1, life, color, width) {
  if (rings.length >= 12) rings.shift();
  rings.push({ x, y, r0, r1, t: 0, life, color, width });
}
function stepFxLite(dt) {
  for (let i = sparks.length - 1; i >= 0; i--) {
    const p = sparks[i];
    p.t += dt;
    if (p.t >= p.life) { sparks.splice(i, 1); sparkPool.release(p); continue; }
    p.vy += p.grav * dt; p.vx *= 1 - 2.5 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
  }
  for (let i = rings.length - 1; i >= 0; i--) { rings[i].t += dt; if (rings[i].t >= rings[i].life) rings.splice(i, 1); }
}
function drawFxLite() {
  for (const r of rings) {
    const p = r.t / r.life, rad = r.r0 + (r.r1 - r.r0) * (1 - (1 - p) * (1 - p));
    drawEllipseStroke(ctx, r.x, r.y, rad, rad * 0.55, { color: r.color, width: Math.max(1, r.width * (1 - p * 0.7)), alpha: 0.8 * (1 - p) });
  }
  for (const p of sparks) {
    const k = 1 - p.t / p.life, sz = Math.max(1, p.size * k);
    drawRect(ctx, p.x - sz / 2, p.y - sz / 2, sz, sz, p.color, 0.35 + 0.65 * k);
  }
}

// Visual tiers for Crimson's attacks. Splaze: the starter arc was way too big, so Lv 1 is a small, simple, close swipe and every
// tier grows BOTH strength (Weapon Progression stats above) AND appearance (size, layers, trails, extra arcs, colour, glyphs).
// size = drawn crescent height in world px; arcSprite = slash-arc.png crescent vs Effects v2 procedural slash crescent.
const CLEAVE_VIS = Object.freeze([
  null,
  { size: 36,  sprite: false, arcs: 1, layers: 1, trail: 0, wake: false, after: false, sparks: 0, shock: false, echo: false, wave: false, glyphs: 0, gold: 0.0, alpha: 0.9 },
  { size: 64,  sprite: true,  arcs: 1, layers: 1, trail: 1, wake: false, after: false, sparks: 2, shock: false, echo: false, wave: false, glyphs: 0, gold: 0.25, alpha: 0.95 },
  { size: 96,  sprite: true,  arcs: 2, layers: 2, trail: 2, wake: true,  after: false, sparks: 4, shock: false, echo: false, wave: false, glyphs: 0, gold: 0.35, alpha: 1 },
  { size: 132, sprite: true,  arcs: 2, layers: 3, trail: 3, wake: true,  after: true,  sparks: 7, shock: true,  echo: false, wave: false, glyphs: 2, gold: 0.7, alpha: 1 },
  { size: 168, sprite: true,  arcs: 3, layers: 4, trail: 4, wake: true,  after: true,  sparks: 10, shock: true, echo: true,  wave: true,  glyphs: 4, gold: 1.0, alpha: 1 },
  { size: 200, sprite: true,  arcs: 3, layers: 5, trail: 5, wake: true,  after: true,  sparks: 14, shock: true, echo: true,  wave: true,  glyphs: 6, gold: 1.0, alpha: 1 },
]);
const SIGIL_VIS = Object.freeze([
  null,
  { h: 15, orbit: 44, ghosts: 0, ring: false, halo: false, glyphs: 0 },
  { h: 20, orbit: 54, ghosts: 0, ring: false, halo: false, glyphs: 0 },
  { h: 25, orbit: 62, ghosts: 1, ring: false, halo: false, glyphs: 0 },
  { h: 30, orbit: 70, ghosts: 2, ring: true,  halo: false, glyphs: 0 },
  { h: 35, orbit: 78, ghosts: 2, ring: true,  halo: true,  glyphs: 0 },
  { h: 42, orbit: 90, ghosts: 3, ring: true,  halo: true,  glyphs: 6 },
]);
const BOLT_VIS = Object.freeze([
  null,
  { len: 22, trail: 0, sparks: 0, gold: 0 },
  { len: 30, trail: 1, sparks: 0, gold: 0.2 },
  { len: 38, trail: 2, sparks: 1, gold: 0.35 },
  { len: 46, trail: 3, sparks: 2, gold: 0.6 },
  { len: 56, trail: 4, sparks: 3, gold: 0.85 },
  { len: 66, trail: 5, sparks: 4, gold: 1 },
]);
const TIER_NAMES = Object.freeze({ cleave: ["", "CRIMSON CLEAVE", "CRIMSON CLEAVE", "TWIN CLEAVE", "SANGUINE CRESCENT", "GRAND CRESCENT", "SANGUINE NOVA"],
  sigil: ["", "BLOOD SIGIL", "BLOOD SIGILS", "BLOOD SIGILS", "SIGIL RING", "SIGIL HALO", "COVENANT HALO"],
  bolt: ["", "SCARLET BOLT", "SCARLET BOLTS", "SCARLET BOLTS", "SCARLET LANCES", "SCARLET LANCES", "CRIMSON BARRAGE"] });

// ---------- Combat state ----------
const enemies = [];
const enemyPool = createPool(() => ({ id: "", role: "fodder", actor: null, info: ENEMY_INFO.fodder, x: 0, y: 0, px: 0, py: 0, r: 16, hp: 1, maxHp: 1,
  facing: 1, hurtT: 0, dead: false, dying: 0, phase: 0, bobOffset: 0, behaviors: null, isBoss: false, contactCd: 0, sigilCd: 0, laneHit: false, xp: 1, speed: 80, vx: 0, vy: 0 }));
let enemySeq = 0;
const eShots = [];      // hexer bolts
const slashes = [];     // active cleave swings (visual + hit window)
const cBolts = [];      // Crimson's scarlet bolts
const gems = [];
const heals = [];
const popups = [];
const wavesFx = [];     // Lv 5 piercing blood waves
const sigils = { angle: 0, list: [] };
const combat = {
  time: 0, kills: 0, wave: 1, spawned: 0, spawnOffWalkable: 0, eliteSpawned: false, finalSpawned: false, finalSpawnReason: null, victory: false, victoryTime: 0,
  petrifyT: 0, petrifyImmuneT: 0, petrifyCount: 0,
  cleaveT: 0.35, boltT: 1.2, swingSide: 1, aim: 0,
  heroHurtT: 0, heroIframe: 0,
  levelQueue: 0, cards: null, banner: null, bannerT: 0,
  attackEvents: { slam: 0, shot: 0, lunge: 0, elite: 0, telegraphs: 0, heroHits: 0, pitPound: 0, stomp: 0, hymn: 0, siphon: 0, siphonHits: 0 }, cantorHeals: [], lastSiphonDrain: 0,
  bannerSub: null, deathCause: null,
  revivesUsed: 0,
  forcedTier: 0, paused: false,
};
hero.hp = 20; hero.maxHp = 20;

function tierOf(id) {
  if (!wp.hasWeapon(id)) return 0;
  return wp.isEvolved(id) ? 6 : wp.getWeaponLevel(id);
}
function setWeaponTier(id, tier) {
  if (!wp.hasWeapon(id)) return;
  const t = clamp(Math.round(tier), 1, 6);
  // levelUpWeapon raises by one; rebuild by setting through repeated level ups from the current level.
  let guard = 0;
  while (wp.getWeaponLevel(id) < Math.min(5, t) && guard++ < 6) wp.levelUpWeapon(id);
  if (t >= 6 && !wp.isEvolved(id)) {
    const passive = id === "cleave" ? "heart" : id === "sigil" ? "haste" : "magnet";
    guard = 0; while (wp.getPassiveLevel(passive) < 1 && guard++ < 3) wp.levelUpPassive(passive);
    try { wp.triggerEvolution(id === "cleave" ? "sanguine_nova" : id === "sigil" ? "covenant_halo" : "crimson_barrage"); } catch (err) { /* evolution unavailable: stay at Lv 5 */ }
  }
}
function applyForcedTier(n) {
  const t = clamp(Math.round(n), 1, 6);
  combat.forcedTier = t;
  for (const id of ["cleave", "sigil", "bolt"]) {
    if (id !== "cleave" && t < 2 && !wp.hasWeapon(id)) continue;
    if (!wp.hasWeapon(id)) { try { wp.applyPick({ kind: "weapon", targetId: id }); } catch (err) { /* already owned */ } }
    setWeaponTier(id, t);
  }
  rebuildSigils();
}
const statsCache = new Map();
function weaponStats(id) {
  const key = id + ":" + wp.getWeaponLevel(id) + ":" + (wp.isEvolved(id) ? 1 : 0);
  const hit = statsCache.get(key);
  if (hit) return hit;
  const st = weaponStatsUncached(id);
  statsCache.set(key, st);
  return st;
}
function weaponStatsUncached(id) {
  const evo = wp.isEvolved(id);
  const def = WP_CONFIG_CRIMSON.weapons.find((w) => w.id === id);
  const recipe = WP_CONFIG_CRIMSON.recipes.find((r) => r.baseWeapon === id);
  return resolveWeaponStats(def, wp.getWeaponLevel(id), evo ? { isEvolved: true, evolvedStats: recipe.evolvedStats } : {});
}
function weaponVisual(id) {
  const def = WP_CONFIG_CRIMSON.weapons.find((w) => w.id === id);
  return resolveVisualProfile(def, wp.isEvolved(id) ? 6 : wp.getWeaponLevel(id));
}
function rebuildSigils() {
  sigils.list.length = 0;
  if (!wp.hasWeapon("sigil")) return;
  const st = weaponStats("sigil");
  const tier = tierOf("sigil");
  const n = tier === 1 ? 1 : Math.max(1, Math.round(st.count));   // Lv 1 secondary starts as ONE small sigil
  for (let i = 0; i < n; i++) sigils.list.push({ a: (i / n) * Math.PI * 2, hitCd: new Map() });
}

// ---------- Spawning ----------
function ringIndex() { const t = combat.time; return t < 45 ? 0 : t < 110 ? 1 : t < 190 ? 2 : t < 280 ? 3 : t < 380 ? 4 : 5; }
function spawnEnemy(roleId, x, y, infoKey) {
  const info = ENEMY_INFO[infoKey || roleId] || ENEMY_INFO.fodder;
  const id = "e" + (++enemySeq);
  // Per-instance HP: the scaled HP goes to this actor only (spawn opts.hp), so the shared role definition is never mutated.
  const baseHp = roleRegistry.get(roleId).hp;
  let scale = 1, appearance = 0;
  const enfDef = ENFORCER_BY_ROLE[roleId];
  if (enfDef) {
    appearance = enforcerState[enfDef.id] ? enforcerState[enfDef.id].spawnCount : 0;   // 0-based: spawns so far of this type
    scale = 1 + REPEAT_ENFORCER_HP_STEP * appearance;
  } else if (roleId === "final" || roleId === "gorgon_viper") {
    scale = 1; // Fixed Stage-1 Lv-20 tuned raid-boss HP (4800) & viper HP (35); never inflated by time ring.
  } else scale = waveHpScale(ringIndex());
  const scaledHp = Math.max(1, Math.round(baseHp * scale));
  const actor = roles.spawn(roleId, scaledHp === baseHp ? { id, x, y } : { id, x, y, hp: scaledHp });
  const e = enemyPool.acquire();
  e.id = id; e.role = roleId; e.actor = actor; e.info = info;
  e.x = x; e.y = y; e.px = x; e.py = y; e.r = info.r;
  e.hp = actor.hp; e.maxHp = actor.maxHp; e.facing = 1; e.hurtT = 0; e.dead = false; e.dying = 0;
  e.phase = E.rng() * 6.28; e.bob = 0; e.behaviors = [hopBob({ rate: info.hop.rate, height: info.hop.height, phase: E.rng() * 6 })];
  e.isBoss = roleId === "miniboss" || roleId === "final" || !!ENFORCER_BY_ROLE[roleId]; e.contactCd = 0;
  e.enforcer = ENFORCER_BY_ROLE[roleId] || null; e.sigilCd = 0; e.laneHit = false;
  e.exposedT = 0; e.suppressTimer = 0; e.lastHitAt = -99; e.hitCount = 0;
  e.xp = info.xp; e.speed = actor.definition ? info.r : 0; e.vx = 0; e.vy = 0;
  e.hpScale = scale; e.appearance = enfDef ? appearance + 1 : 0; e.armorTagT = 0;
  e.gorgonPhase = 1; e.regenAccum = 0; e.regenFxT = 0; e.coilSlamCd = 0;
  e.mesh = roleId === "final" ? createMeshGrid(MESH_PRESETS.boss.cols, MESH_PRESETS.boss.rows) : null;
  e.tossT = 0; e.tossDur = 0; e.tossSX = x; e.tossSY = y; e.tossEX = x; e.tossEY = y; e.tossZ = 0;
  enemies.push(e);
  combat.spawned++;
  if (!isWalkableAt(x, y)) combat.spawnOffWalkable++;
  return e;
}
function findSpawn(dx, dy, minDist) {
  const rs = stageMap.resolveSpawnPoint(dx, dy, {
    playerX: hero.x, playerY: hero.y, minClearance: 26, minPlayerDist: minDist,
    viewport: { x: cam.x - VIEW_W / 2, y: cam.y - VIEW_H / 2, w: VIEW_W, h: VIEW_H }, avoidViewport: true,
  });
  if (rs && rs.ok && isWalkableAt(rs.x, rs.y)) return rs;
  return null;
}
function activeFinalBoss() {
  for (const e of enemies) if (!e.dead && e.role === "final") return e;
  return null;
}
function findBossSpot(minDist, maxDist) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const a = attempt === 0 ? -0.15 : (attempt / 24) * Math.PI * 2;
    const dist = minDist + (maxDist - minDist) * ((attempt % 3) / 2);
    const tx = hero.x + Math.cos(a) * dist, ty = hero.y + Math.sin(a) * dist;
    if (isWalkableAt(tx, ty) && stageMap.getSDF(tx, ty) >= 52) return { x: tx, y: ty };
  }
  const rs = stageMap.resolveSpawnPoint(hero.x + minDist, hero.y, { playerX: hero.x, playerY: hero.y, minClearance: 44, minPlayerDist: 160, avoidViewport: false });
  if (rs && rs.ok && isWalkableAt(rs.x, rs.y)) return { x: rs.x, y: rs.y };
  return { x: hero.x + 180, y: hero.y };
}
function spawnCrimsonGorgon(opts) {
  const existing = activeFinalBoss();
  if (existing) return existing;
  const preview = !!(opts && opts.preview);
  const spot = findBossSpot(preview ? 250 : 320, preview ? 320 : 420);
  const boss = spawnEnemy("final", spot.x, spot.y, "final");
  combat.finalSpawned = true;
  combat.finalSpawnReason = (opts && opts.reason) || (preview ? "param" : "gate");
  banner("THE CRIMSON GORGON AWAKENS", 4.0, "STAGE I BOSS · STONE GLARE & CURSED SPEAR");
  ringFx(boss.x, boss.y, 20, 170, 0.55, "#c8102e", 4);
  sparkBurst(boss.x, boss.y - 90, 20, ["#ff4d6d", "#ffd166", "#8e0b24"], { speed: 180, life: 0.6 });
  return boss;
}
function despawnGorgonVipers() {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.role !== "gorgon_viper") continue;
    sparkBurst(e.x, e.y - 16, 6, ["#ff4d6d", "#8e0b24", "#2a0810"], { speed: 110, life: 0.4 });
    roles.remove(e.id);
    enemies.splice(i, 1);
    enemyPool.release(e);
  }
}
function spawnGorgonVipers(boss, aimAngle) {
  const count = boss.gorgonPhase >= 2 ? 5 : 3;
  let liveVipers = 0;
  for (const q of enemies) if (!q.dead && q.role === "gorgon_viper") liveVipers++;
  const canSpawn = Math.max(0, Math.min(count, GORGON_MAX_VIPERS - liveVipers));
  const spread = boss.gorgonPhase >= 2 ? 1.35 : 0.95;
  for (let i = 0; i < canSpawn; i++) {
    const frac = canSpawn === 1 ? 0 : (i / (canSpawn - 1)) - 0.5;
    const a = aimAngle + frac * spread;
    const dist = 165 + (i % 2) * 55;
    const rx = boss.x + Math.cos(a) * dist, ry = boss.y + Math.sin(a) * dist;
    const sl = stageMap.resolveCircleCollision(rx, ry, 18);
    const sx = boss.x + Math.cos(a) * 38, sy = boss.y - 44 + Math.sin(a) * 20;
    const v = spawnEnemy("gorgon_viper", sx, sy, "gorgon_viper");
    v.tossSX = sx; v.tossSY = sy;
    v.tossEX = isWalkableAt(sl.x, sl.y) ? sl.x : boss.x;
    v.tossEY = isWalkableAt(sl.x, sl.y) ? sl.y : boss.y;
    v.tossDur = 0.42; v.tossT = 0.42; v.tossZ = 18;
  }
  sparkBurst(boss.x, boss.y - 80, 12, ["#ff4d6d", "#c8102e", "#ffd166"], { speed: 160, life: 0.42 });
}
function triggerGorgonCoilSlam(boss) {
  gorgonFx.push({ kind: "coil-slam", x: boss.x, y: boss.y, r: 30, maxR: 265, dmg: 8, t: 0, dur: 0.58, hitHero: false });
  ringFx(boss.x, boss.y, 26, 265, 0.55, "#ff2a4a", 5);
  ringFx(boss.x, boss.y, 18, 220, 0.45, "#ffd166", 3);
  sparkBurst(boss.x, boss.y - 30, 22, ["#ff2a4a", "#ffd166", "#8e0b24"], { speed: 220, life: 0.55 });
  popup(boss.x, boss.y - boss.info.h - 10, "COIL SLAM!", "#ff6b8a");
}
function petrifyHero(sec) {
  if (mode !== "play") return false;
  if (combat.petrifyImmuneT > 0 || combat.heroIframe > 0) return false;
  combat.petrifyT = Math.max(combat.petrifyT, sec || GORGON_PETRIFY_SEC);
  combat.petrifyCount++;
  hero.vx = 0; hero.vy = 0; hero.moving = false;
  sparkBurst(hero.x, hero.y - HERO_H * 0.45, 14, ["#b8bec8", "#7a808a", "#e4e8f0"], { speed: 140, life: 0.45 });
  ringFx(hero.x, hero.y - 8, 10, 56, 0.35, "#c6ccd6", 3);
  popup(hero.x, hero.y - HERO_H - 34, "PETRIFIED!", "#e4e8f0");
  return true;
}
function stepSpawns(dt) {
  // Hybrid Gate (Stage 1 Scarlet Nave): The Crimson Gorgon awakens at Lv 20 OR 8:00 (480 s), whichever comes first.
  const xs = xpSys.snapshot();
  if (!combat.finalSpawned && !NO_SPAWN && (xs.level >= HYBRID_GATE_LEVEL || combat.time >= HYBRID_GATE_TIME)) {
    spawnCrimsonGorgon({ reason: xs.level >= HYBRID_GATE_LEVEL ? "level" : "time" });
  }
  if (NO_SPAWN) return;
  const ring = ringIndex();
  combat.wave = ring + 1;
  swarm.setRing(ring);
  const dn = swarm.densityNow();
  const gorgonAlive = !!activeFinalBoss();
  const live = enemies.filter((e) => !e.dead && !e.isBoss && e.role !== "gorgon_viper");
  // Opening minutes field a fuller nave than the engine's ring-0 cap of 8; during The Crimson Gorgon fight throttle regular mobs to a light trickle.
  const floorCap = combat.time < 45 ? 14 : combat.time < 110 ? 22 : 0;
  const cap = gorgonAlive ? GORGON_CROWD_CAP : Math.min(ACTIVE_CAP, Math.max(floorCap, dn.maxActive + 2));
  const spawnDt = dt * (2.4 / dn.spawnIntervalSec) * (gorgonAlive ? 0.45 : 1);
  const orders = waves.step(spawnDt, { player: hero, active: live.length + Math.max(0, ACTIVE_CAP - cap) });
  const burst = gorgonAlive ? 1 : (ring >= 3 ? 3 : ring >= 1 ? 2 : 1);
  for (const sp of orders) {
    if (live.length >= cap) break;
    const plan = swarm.planSpawnBatch(live, ring, burst, E.rng);
    for (let k = 0; k < plan.spawns.length; k++) {
      if (live.length >= cap) break;
      const roleId = plan.spawns[k];
      if (roleId === "miniboss") continue;
      if (!swarm.admit(roleId, live, ring).ok) continue;
      const jx = k === 0 ? 0 : (E.rng() - 0.5) * 70, jy = k === 0 ? 0 : (E.rng() - 0.5) * 70;
      const rs = findSpawn(sp.x + jx, sp.y + jy, 300);
      if (!rs) continue;
      live.push(spawnEnemy(roleId, rs.x, rs.y));
    }
  }
  // Elite beat: the Arch-Inquisitor arrives at 2:30.
  if (!combat.eliteSpawned && combat.time >= 150) {
    const a = E.rng() * Math.PI * 2;
    const rs = findSpawn(hero.x + Math.cos(a) * 520, hero.y + Math.sin(a) * 520, 320);
    if (rs) { spawnEnemy("miniboss", rs.x, rs.y, "miniboss"); combat.eliteSpawned = true; banner("ARCH-INQUISITOR APPROACHES", 3); }
  }
}

// ---------- Popups / banner ----------
function popup(x, y, text, color) {
  if (popups.length >= 40) popups.shift();
  popups.push({ x, y, text, color, t: 0 });
}
function banner(text, sec, sub) { combat.banner = text; combat.bannerT = sec || 2.2; combat.bannerSub = sub || null; }

// ---------- Damage to enemies (pure hit feedback: knockback + recoil squash + crimson spark + damage number; never a white flash) ----------
// Iron Golem armor (split 2026-12-25): 90% damage reduction against ranged (bolts, dart traps) and 20% against melee
// (cleave, cleave shockwave, orbiting sigils, spike traps), always at least 1 damage, unless he is staggered or inside
// the 2 s exposed window right after his seismic-stomp commit.
function golemExposed(e) { return e.actor.state === "STAGGER" || e.exposedT > 0; }
// Generalized role armor: every role's armor from ROLE_ARMOR (Iron Golem: from ROLE_ARMOR_BY_TYPE for the attack source
// src, else his 0.45 baseline), dropped to 0 while staggered (poise broken) and, for the Iron Golem, during his 2 s
// post-stomp EXPOSED window.
function baseArmorOf(e, src) {
  const split = ROLE_ARMOR_BY_TYPE[e.role];
  if (split && src !== undefined) {
    const type = ATTACK_TYPE_BY_SRC[src];
    if (type !== undefined && split[type] !== undefined) return split[type];
  }
  return ROLE_ARMOR[e.role] || 0;
}
function armorExposed(e) { return e.actor.state === "STAGGER" || (!!e.enforcer && e.enforcer.id === "iron_golem" && e.exposedT > 0); }
// armorOf(e) with no src stays backward-compatible: baseline armor, or 0 while exposed.
function armorOf(e, src) {
  const base = baseArmorOf(e, src);
  if (base <= 0) return 0;
  return armorExposed(e) ? 0 : base;
}
function hurtEnemy(e, dmg, kx, ky, src, poise) {
  if (e.dead) return false;
  if (simpBuffActive("fury") && SIMP_WEAPON_SRC.has(src)) dmg = dmg * SIMP_FURY_MUL;   // Simp companion FURY: +35% weapon damage
  const raw = Math.max(1, Math.round(dmg));
  const armor = armorOf(e, src);
  const dealt = armor > 0 ? Math.max(1, Math.round(raw * (1 - armor))) : raw;
  const res = roles.takeDamage(e.id, dealt, poise === undefined ? { knockbackX: kx, knockbackY: ky } : { knockbackX: kx, knockbackY: ky, stagger: poise });
  e.hp = res.hp;
  e.hurtT = 0.14;
  if (baseArmorOf(e) > 0) e.armorTagT = ARMOR_TAG_SEC;
  if (e.enforcer && e.enforcer.id === "blood_cantor") { e.suppressTimer = CANTOR_SUPPRESS_SEC; e.lastHitAt = combat.time; e.hitCount++; }
  if (armor > 0) {
    popup(e.x + (E.rng() - 0.5) * 12, e.y - e.info.h * 0.85, String(dealt), "#c9d0dc");
    sparkBurst(e.x, e.y - e.info.h * 0.45, 3, ["#d8d8e0", "#9a9aa6", "#6e6e78"]);
  } else popup(e.x + (E.rng() - 0.5) * 12, e.y - e.info.h * 0.85, String(dealt), src === "sigil" ? "#ffb3c8" : "#ffd9a0");
  sparkBurst(e.x, e.y - e.info.h * 0.45, 4, ["#ff3a5a", "#d4143a", "#8e0b24"]);
  if (res.died) killEnemy(e);
  return res.died;
}
function killEnemy(e) {
  if (e.dead) return;
  e.dead = true; e.dying = 0.22;
  combat.kills++;
  sparkBurst(e.x, e.y - e.info.h * 0.4, e.isBoss ? 22 : 8, ["#ff4d6d", "#a30f2c", "#6e0b1e"], { speed: 120, life: 0.55, grav: -40, up: 30 });
  if (e.xp > 0) dropGem(e.x, e.y, e.xp);
  if (e.isBoss) { for (let i = 0; i < 4; i++) dropGem(e.x + (E.rng() - 0.5) * 60, e.y + (E.rng() - 0.5) * 40, 5); dropHeal(e.x, e.y); }
  else if (E.rng() < 0.035) dropHeal(e.x, e.y);
  if (e.role === "final") { despawnGorgonVipers(); combat.victory = true; combat.victoryTime = combat.time; combat.petrifyT = 0; mode = "victory"; banner("THE CRIMSON GORGON SLAIN", 5, "STAGE I · SCARLET NAVE CLEARED"); ringFx(e.x, e.y - 40, 20, 240, 0.7, "#ffd166", 4); sparkBurst(e.x, e.y - 80, 28, ["#ffd166", "#ff4d6d", "#fff1c8"], { speed: 210, life: 0.75 }); }
  if (e.enforcer) { const st = enforcerState[e.enforcer.id]; st.defeated = true; st.defeatedCount++; if (e.enforcer.onDefeated) e.enforcer.onDefeated(e); }
}
function dropGem(x, y, xp) {
  if (gems.length >= 220) { gems[0].xp += xp; gems[0].tier = gems[0].xp >= 5 ? "gemGold" : gems[0].xp >= 3 ? "gemPurple" : "gemGreen"; return; }
  gems.push({ x, y, vx: 0, vy: 0, xp, tier: xp >= 5 ? "gemGold" : xp >= 3 ? "gemPurple" : "gemGreen", bob: E.rng() * 6.28, collected: false, pulled: false });
}
function dropHeal(x, y) { if (heals.length < 8) heals.push({ x, y, vx: 0, vy: 0, heal: 3, bob: E.rng() * 6.28, collected: false, pulled: false }); }

function hurtHero(dmg, fromX, fromY) {
  if (GOD || mode !== "play" || combat.heroIframe > 0) return;
  if (simpBuffActive("shield")) dmg = Math.max(1, Math.round(dmg * SIMP_SHIELD_MUL));   // Simp companion SHIELD: -40% incoming, at least 1
  const r = health.damage(Math.max(1, Math.round(dmg)));
  if (r && r.applied === false) return;
  const hs = health.snapshot();
  hero.hp = hs.hp;
  combat.heroIframe = 0.7; combat.heroHurtT = 0.18;
  triggerHeroRecoil(Number.isFinite(fromX) && fromX !== hero.x ? (hero.x - fromX > 0 ? 1 : -1) : -hero.facing);
  combat.attackEvents.heroHits++;
  popup(hero.x, hero.y - HERO_H - 6, "-" + Math.max(1, Math.round(dmg)), "#ff5a6e");
  sparkBurst(hero.x, hero.y - HERO_H * 0.5, 7, ["#ff5a6e", "#a30f2c", "#6e0b1e"]);
  if (hs.hp <= 0) { mode = "over"; combat.deathCause = null; }
}

// ---------- Crimson's attacks ----------
// Range tuning (2026-12-23, Splaze): "The cleave and melee slashes are too close to the body and should be a little off of her,
// also the bolts shoot too far, we need to scale the range down."
// Every cleave slash (visual + hit test) is centred this far FORWARD of Crimson's chest along its own facing angle, so the arc
// swings off her body/sword instead of cutting across her torso. Lv 1 stays modest; higher tiers step up only slightly.
const CLEAVE_OFF = Object.freeze([0, 26, 28, 30, 32, 34, 36]);
function cleaveOffset(tier) { return CLEAVE_OFF[Math.max(1, Math.min(6, tier | 0))] || 26; }
// Scarlet Bolts / Crimson Barrage: max travel = BOLT_RANGE_SCALE x the old speed x 1.4 s life (speed unchanged, so bolts stay snappy).
const BOLT_LIFE = 1.4;
const BOLT_RANGE_SCALE = 0.57;
function boltMaxRange(speed) { return speed * BOLT_LIFE * BOLT_RANGE_SCALE; }
const boltTrack = { fired: 0, maxTravel: 0, lastRange: 0, lastSpeed: 0, lastTier: 0, endedByRange: 0 };
function nearestEnemy(x, y, maxD) {
  let best = null, bd = maxD;
  for (const e of enemies) { if (e.dead) continue; const d = Math.hypot(e.x - x, (e.y - e.info.h * 0.4) - y); if (d < bd) { bd = d; best = e; } }
  return best;
}
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }

function doCleave() {
  const tier = Math.max(1, tierOf("cleave"));
  const st = weaponStats("cleave");
  const vis = CLEAVE_VIS[tier];
  const cx = hero.x, cy = hero.y - HERO_H * 0.45;
  const tgt = nearestEnemy(cx, cy, Math.max(260, st.reach + 120));
  let ang = hero.facing < 0 ? Math.PI : 0;
  if (tgt) ang = Math.atan2((tgt.y - tgt.info.h * 0.4) - cy, tgt.x - cx);
  combat.aim = ang;
  if (Math.cos(ang) < -0.2) hero.facing = -1; else if (Math.cos(ang) > 0.2) hero.facing = 1;
  triggerHeroSwing(Math.cos(ang) < 0 ? -1 : 1);
  const reach = st.reach;
  const half = st.halfArc || 0.46;
  const arcs = vis.arcs;
  const off = cleaveOffset(tier);
  const fx = cx + Math.cos(ang) * off, fy = cy + Math.sin(ang) * off;
  for (let i = 0; i < arcs; i++) {
    const side = i === 0 ? combat.swingSide : -combat.swingSide;
    slashes.push({ x: fx, y: fy, hx: cx, hy: cy, off, ang, tier, reach, half, dmg: st.damage, knock: st.knockback, t: -i * 0.11, life: tier >= 4 ? 0.26 : 0.2,
      side, sweepFrom: side > 0 ? -half - 0.35 : half + 0.35, hits: new Set(), vis, echo: false, idx: i });
  }
  if (vis.echo) { const ra = ang + Math.PI;
    slashes.push({ x: cx + Math.cos(ra) * off, y: cy + Math.sin(ra) * off, hx: cx, hy: cy, off, ang: ra, tier, reach: reach * 0.8, half: half * 0.8, dmg: Math.max(1, Math.round(st.damage * 0.6)), knock: st.knockback * 0.7,
    t: -0.2, life: 0.24, side: -combat.swingSide, sweepFrom: 0, hits: new Set(), vis, echo: true, idx: 9 }); }
  if (vis.wave) wavesFx.push({ x: cx, y: cy, ang, dist: 20, speed: 420, maxDist: reach + 90, width: 34 + tier * 6, dmg: Math.max(1, Math.round(st.damage * 0.7)), hits: new Set(), t: 0 });
  if (vis.shock) ringFx(cx, cy + HERO_H * 0.3, 10, reach * 0.9, 0.32, tier >= 5 ? "#ffbf5a" : "#e0304f", 3 + tier);
  combat.swingSide = -combat.swingSide;
}
function stepSlashes(dt) {
  for (let i = slashes.length - 1; i >= 0; i--) {
    const s = slashes[i];
    s.t += dt;
    if (s.t < 0) continue;
    if (!s.struck) {
      s.struck = true;
      // Hit test at the strike moment: enemies inside reach and within the arc (generous body allowance).
      const near = nearEnemies(s.x, s.y, s.reach + 60);
      for (const e of near) {
        if (e.dead || s.hits.has(e.id)) continue;
        const ex = e.x, ey = e.y - e.info.h * 0.4;
        const d = Math.hypot(ex - s.x, ey - s.y);
        if (d > s.reach + e.r) continue;
        const a = Math.atan2(ey - s.y, ex - s.x);
        // Close-body allowance stays tied to Crimson herself (the slash centre now sits s.off px in front of her).
        const dh = Math.hypot(ex - (s.hx === undefined ? s.x : s.hx), ey - (s.hy === undefined ? s.y : s.hy));
        if (Math.abs(angDiff(a, s.ang)) > s.half + 0.25 && dh > e.r + 22) continue;
        s.hits.add(e.id);
        const nx = d > 0 ? (ex - s.x) / d : 1, ny = d > 0 ? (ey - s.y) / d : 0;
        hurtEnemy(e, s.dmg, nx * s.knock, ny * s.knock, "cleave");
        if (s.vis.sparks > 0) sparkBurst(ex, ey, s.vis.sparks, s.tier >= 4 ? ["#ffd166", "#ff9a4a", "#e0243f"] : ["#ff4d6d", "#e0243f", "#a30f2c"], { speed: 230, life: 0.35 });
      }
    }
    if (s.t >= s.life) slashes.splice(i, 1);
  }
  for (let i = wavesFx.length - 1; i >= 0; i--) {
    const w = wavesFx[i];
    w.dist += w.speed * dt; w.t += dt;
    const wx = w.x + Math.cos(w.ang) * w.dist, wy = w.y + Math.sin(w.ang) * w.dist;
    for (const e of nearEnemies(wx, wy, w.width + 50)) {
      if (e.dead || w.hits.has(e.id)) continue;
      if (Math.hypot(e.x - wx, (e.y - e.info.h * 0.4) - wy) > w.width * 0.6 + e.r) continue;
      w.hits.add(e.id);
      hurtEnemy(e, w.dmg, Math.cos(w.ang) * 200, Math.sin(w.ang) * 200, "cleave");   // Lv 5 shockwave originates from the melee cleave
    }
    if (w.dist >= w.maxDist) wavesFx.splice(i, 1);
  }
}
function stepSigils(dt) {
  if (!sigils.list.length) return;
  const tier = tierOf("sigil");
  const st = weaponStats("sigil");
  const vis = SIGIL_VIS[tier];
  sigils.angle += (st.speed || 2.7) * dt;
  const cx = hero.x, cy = hero.y - HERO_H * 0.38;
  const sr = vis.h * 0.42;
  for (const sg of sigils.list) {
    const a = sg.a + sigils.angle;
    const sx = cx + Math.cos(a) * vis.orbit, sy = cy + Math.sin(a) * vis.orbit * 0.72;
    sg.x = sx; sg.y = sy;
    for (const [id, cd] of sg.hitCd) { if (cd - dt <= 0) sg.hitCd.delete(id); else sg.hitCd.set(id, cd - dt); }
    for (const e of nearEnemies(sx, sy, sr + 40)) {
      if (e.dead || sg.hitCd.has(e.id)) continue;
      if (Math.hypot(e.x - sx, (e.y - e.info.h * 0.4) - sy) > sr + e.r) continue;
      sg.hitCd.set(e.id, Math.max(0.25, st.cooldown));
      const d = Math.hypot(e.x - cx, e.y - cy) || 1;
      hurtEnemy(e, st.damage, ((e.x - cx) / d) * (st.knockback || 150), ((e.y - cy) / d) * (st.knockback || 150), "sigil");
    }
  }
}
function fireBolts() {
  const tier = tierOf("bolt");
  if (!tier) return;
  const st = weaponStats("bolt");
  const maxRange = boltMaxRange(st.speed);
  // Aim only at enemies a bolt can still reach (shortened range + a small body allowance).
  const tgt = nearestEnemy(hero.x, hero.y - HERO_H * 0.45, maxRange + 40);
  if (!tgt) return;
  const base = Math.atan2((tgt.y - tgt.info.h * 0.4) - (hero.y - HERO_H * 0.45), tgt.x - hero.x);
  const n = Math.max(1, Math.round(st.count));
  for (let i = 0; i < n; i++) {
    const spread = n === 1 ? 0 : (i - (n - 1) / 2) * 0.16;
    const a = base + spread;
    if (cBolts.length >= 40) cBolts.shift();
    cBolts.push({ x: hero.x, y: hero.y - HERO_H * 0.5, px: hero.x, py: hero.y - HERO_H * 0.5, ang: a, vx: Math.cos(a) * st.speed, vy: Math.sin(a) * st.speed,
      dmg: st.damage, pierce: Math.max(1, Math.round(st.pierce || 1)), knock: st.knockback || 180, life: BOLT_LIFE, tier, hits: new Set(), trail: [],
      sx: hero.x, sy: hero.y - HERO_H * 0.5, traveled: 0, maxDist: maxRange });
    boltTrack.fired++; boltTrack.lastRange = maxRange; boltTrack.lastSpeed = st.speed; boltTrack.lastTier = tier;
  }
}
function stepBolts(dt) {
  for (let i = cBolts.length - 1; i >= 0; i--) {
    const b = cBolts[i];
    b.px = b.x; b.py = b.y;
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    b.traveled = Math.hypot(b.x - b.sx, b.y - b.sy);
    if (b.traveled > boltTrack.maxTravel) boltTrack.maxTravel = b.traveled;
    b.trail.unshift({ x: b.x, y: b.y }); if (b.trail.length > 6) b.trail.pop();
    let gone = b.life <= 0 || b.traveled >= b.maxDist || !isWalkableAt(b.x, b.y);
    if (b.traveled >= b.maxDist) boltTrack.endedByRange++;
    if (!gone) for (const e of nearEnemies(b.x, b.y, 50)) {
      if (e.dead || b.hits.has(e.id)) continue;
      if (Math.hypot(e.x - b.x, (e.y - e.info.h * 0.4) - b.y) > e.r + 8) continue;
      b.hits.add(e.id);
      hurtEnemy(e, b.dmg, Math.cos(b.ang) * b.knock, Math.sin(b.ang) * b.knock, "bolt");
      b.pierce--;
      if (b.pierce <= 0) { gone = true; break; }
    }
    if (gone) cBolts.splice(i, 1);
  }
}

// ---------- Enemies ----------
function stepEnemies(dt) {
  // The flow field only steers enemies that are navigating around walls, so refresh it every 6th step (~10 Hz).
  if ((tick % 6) === 0) stageMap.updateFlowField(hero.x, hero.y);
  const target = { x: hero.x, y: hero.y - 24 };
  const events = roles.step(dt, { target });
  stepBehaviors(enemies, dt, { player: hero });
  for (const e of enemies) {
    e.px = e.x; e.py = e.y;
    if (e.dead) { e.dying -= dt; continue; }
    const a = e.actor;
    // Airborne thrown Crimson Viper arc
    if (e.role === "gorgon_viper" && e.tossT > 0) {
      e.tossT = Math.max(0, e.tossT - dt);
      const p = 1 - e.tossT / Math.max(0.01, e.tossDur);
      e.x = lerp(e.tossSX, e.tossEX, p);
      e.y = lerp(e.tossSY, e.tossEY, p);
      e.tossZ = Math.sin(p * Math.PI) * 58;
      a.setPosition(e.x, e.y);
      if (e.tossT <= 0) { e.tossZ = 0; sparkBurst(e.x, e.y, 5, ["#c8102e", "#5a1420"], { speed: 90, life: 0.3 }); }
      if (e.hurtT > 0) e.hurtT -= dt;
      continue;
    }
    // The Crimson Gorgon: Phase 2 at <= 50% HP + slow passive regen (+18 HP/s, paused while staggered)
    if (e.role === "final") {
      if (e.gorgonPhase === 1 && e.hp <= e.maxHp * 0.5) {
        e.gorgonPhase = 2;
        e.coilSlamCd = 9.0;
        banner("THE CRIMSON GORGON · BLOOD-SCALE FURY", 4.0, "PHASE II · COIL SLAM & TAIL SLITHER UNLEASHED");
        triggerGorgonCoilSlam(e);
      }
      if (a.state !== "STAGGER" && e.hp < e.maxHp) {
        e.regenAccum += GORGON_REGEN_PER_SEC * dt;
        if (e.regenAccum >= 1) {
          const whole = Math.floor(e.regenAccum);
          e.regenAccum -= whole;
          healEnemy(e, whole);
        }
        e.regenFxT += dt;
        if (e.regenFxT >= 0.85) {
          e.regenFxT = 0;
          sparkBurst(e.x + (E.rng() - 0.5) * 50, e.y - e.info.h * 0.55, 2, ["#5fd38a", "#c8102e"], { speed: 45, life: 0.45, up: 35 });
        }
      }
      if (e.gorgonPhase >= 2 && a.state === "APPROACH") {
        e.coilSlamCd -= dt;
        if (e.coilSlamCd <= 0) {
          triggerGorgonCoilSlam(e);
          e.coilSlamCd = 9.5;
        }
      }
    }
    let tx = a.x, ty = a.y;
    if (a.state === "APPROACH") {
      // Open floor: chase Crimson directly (cheap). Near walls / corridor corners: engine anti-snag flow navigation.
      if (e.role !== "ranged" && stageMap.getSDF(e.x, e.y) > e.r * 1.65 + 28) {
        const dx = hero.x - e.x, dy = hero.y - e.y, d = Math.hypot(dx, dy);
        const sp = Math.hypot(a.x - e.x, a.y - e.y) / dt;
        const move = d > e.r ? Math.min(sp, Math.max(0, d - e.r) / dt) : 0;
        if (d > 0) { tx = e.x + (dx / d) * move * dt; ty = e.y + (dy / d) * move * dt; }
        const sl = stageMap.resolveCircleCollision(tx, ty, e.r);
        tx = sl.x; ty = sl.y;
      } else if (e.role !== "ranged") {
        const stepDist = Math.hypot(a.x - e.x, a.y - e.y);
        const spd = stepDist > 0.01 ? stepDist / dt : 70;
        const st = stageMap.computeEnemyStep({ id: e.id, x: e.x, y: e.y, radius: e.r }, spd, dt, { playerPos: hero });
        tx = st.x; ty = st.y;
      }
      if (e.role === "ranged") { const sl = stageMap.resolveCircleCollision(a.x, a.y, e.r); tx = sl.x; ty = sl.y; }
    } else {
      const sl = stageMap.resolveCircleCollision(tx, ty, e.r);
      tx = sl.x; ty = sl.y;
    }
    e.vx = (tx - e.x) / dt; e.vy = (ty - e.y) / dt;
    e.x = tx; e.y = ty;
    if (a.x !== e.x || a.y !== e.y) a.setPosition(e.x, e.y);
    if (e.x < hero.x - 4) e.facing = -1; else if (e.x > hero.x + 4) e.facing = 1;
    if (e.hurtT > 0) e.hurtT -= dt;
    if (e.armorTagT > 0) e.armorTagT = Math.max(0, e.armorTagT - dt);
    if (e.contactCd > 0) e.contactCd -= dt;
    if (e.enforcer) {
      if (e.exposedT > 0) e.exposedT = Math.max(0, e.exposedT - dt);
      if (e.suppressTimer > 0) e.suppressTimer = Math.max(0, e.suppressTimer - dt);
    }
    // Contact damage
    const d = Math.hypot(e.x - hero.x, (e.y - 10) - hero.y);
    if (d < e.r + HERO_RADIUS + 4 && e.contactCd <= 0) { hurtHero(a.contactDamage, e.x, e.y); e.contactCd = 0.6; }
  }
  for (const ev of events) {
    if (ev.type === "telegraph-start") combat.attackEvents.telegraphs++;
    if (ev.type === "projectile-spawn") {
      combat.attackEvents.shot++;
      if (eShots.length < 60) eShots.push({ x: ev.x, y: ev.y - 40, px: ev.x, py: ev.y - 40, vx: ev.vx, vy: ev.vy, r: ev.radius || 6, dmg: ev.damage, life: 2.4, ang: ev.angle });
    } else if (ev.type === "attack-commit") {
      const e = enemies.find((q) => q.id === ev.enemyId);
      if (!e || e.dead) continue;
      if (ev.attackId === "shot") continue; // damage travels with the projectile
      if (e.enforcer) {
        const hook = e.enforcer.attacks[ev.attackId];
        if (hook && hook.onCommit) hook.onCommit(e, ev);
        continue;
      }
      if (e.role === "final") {
        combat.attackEvents.elite++;
        const hx = hero.x, hy = hero.y - 20;
        const sh = ev.shape;
        if (ev.attackId === "gorgon-glare") {
          gorgonFx.push({ kind: "glare", x: sh.x, y: sh.y - 28, angle: sh.angle, radius: sh.radius, arcSpan: sh.arcSpan, t: 0, dur: 0.30 });
          const d = Math.hypot(hx - sh.x, hy - sh.y);
          const inCone = d <= sh.radius + HERO_RADIUS * 0.5 && Math.abs(angDiff(Math.atan2(hy - sh.y, hx - sh.x), sh.angle)) <= sh.arcSpan / 2 + 0.14;
          if (inCone) {
            petrifyHero(GORGON_PETRIFY_SEC);
            hurtHero(ev.damage, e.x, e.y);
          }
          continue;
        }
        if (ev.attackId === "gorgon-snakes") {
          spawnGorgonVipers(e, sh.angle);
          continue;
        }
        if (ev.attackId === "gorgon-spear") {
          const lx = e.x + Math.cos(sh.angle) * 56, ly = e.y + Math.sin(sh.angle) * 56;
          const sl = stageMap.resolveCircleCollision(lx, ly, e.r);
          e.x = sl.x; e.y = sl.y; e.actor.setPosition(e.x, e.y);
          gorgonFx.push({ kind: "spear", x: e.x, y: e.y - 45, angle: sh.angle, radius: sh.radius, arcSpan: sh.arcSpan, t: 0, dur: 0.28 });
          sparkBurst(e.x + Math.cos(sh.angle) * 90, e.y - 45 + Math.sin(sh.angle) * 90, 12, ["#ffd166", "#ff2a4a", "#c8102e"], { speed: 190, life: 0.4 });
          const d = Math.hypot(hx - e.x, hy - e.y);
          if (d <= sh.radius + HERO_RADIUS * 0.5 && Math.abs(angDiff(Math.atan2(hy - e.y, hx - e.x), sh.angle)) <= sh.arcSpan / 2 + 0.2) hurtHero(ev.damage, e.x, e.y);
          continue;
        }
        if (ev.attackId === "gorgon-slither") {
          e.laneHit = false; e.laneDmg = ev.damage;
          sparkBurst(e.x, e.y - 24, 10, ["#ff2a4a", "#8e0b24", "#ffd166"], { speed: 150, life: 0.35 });
          continue;
        }
      }
      if (e.role === "bruiser") combat.attackEvents.slam++;
      else if (e.role === "dasher") combat.attackEvents.lunge++;
      else combat.attackEvents.elite++;
      const hx = hero.x, hy = hero.y - 20;
      const sh = ev.shape;
      let hit = false;
      if (sh.kind === "circle") hit = Math.hypot(hx - sh.x, hy - sh.y) <= sh.radius + HERO_RADIUS * 0.5;
      else if (sh.kind === "arc") {
        const d = Math.hypot(hx - sh.x, hy - sh.y);
        hit = d <= sh.radius + HERO_RADIUS * 0.5 && Math.abs(angDiff(Math.atan2(hy - sh.y, hx - sh.x), sh.angle)) <= sh.arcSpan / 2 + 0.2;
      } else if (sh.kind === "lane") {
        // Dash lanes: the Vow-Hunter / elite runs the lane during COMMIT; hits are checked every commit frame below.
        e.laneHit = false; e.laneDmg = ev.damage;
        continue;
      }
      if (hit) hurtHero(ev.damage, e.x, e.y);
    }
  }
  // Dash lanes hurt on contact while the dash is committed.
  for (const e of enemies) {
    if (e.dead || !e.actor) continue;
    if (e.actor.state === "COMMIT" && (e.role === "dasher" || e.isBoss) && !e.laneHit) {
      const atk = e.actor.currentAttack();
      if (atk && atk.dashSpeed !== undefined && Math.hypot(e.x - hero.x, e.y - 10 - hero.y) < e.r + HERO_RADIUS + 8) { e.laneHit = true; hurtHero(atk.damage, e.x, e.y); }
    }
  }
  // Hexer bolts
  for (let i = eShots.length - 1; i >= 0; i--) {
    const s = eShots[i];
    s.px = s.x; s.py = s.y;
    s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
    let gone = s.life <= 0 || !isWalkableAt(s.x, s.y);
    if (!gone && Math.hypot(s.x - hero.x, s.y - (hero.y - HERO_H * 0.45)) < s.r + 18) { hurtHero(s.dmg, s.x, s.y); gone = true; }
    if (gone) eShots.splice(i, 1);
  }
  // Cull dead after the short recoil fade; keep the pool bounded.
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.dead && e.dying <= 0) { roles.remove(e.id); enemies.splice(i, 1); enemyPool.release(e); }
  }
  // Far-away stragglers are recycled so the swarm stays around Crimson.
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (!e.dead && !e.isBoss && Math.hypot(e.x - hero.x, e.y - hero.y) > 1500) { roles.remove(e.id); enemies.splice(i, 1); enemyPool.release(e); }
  }
}

// ---------- Pickups + leveling ----------
function stepPickups(dt) {
  const pull = 110 * (1 + wp.getPassiveLevel("magnet") * 0.15) * (simpBuffActive("magnet") ? SIMP_MAGNET_MUL : 1);   // Simp companion MAGNET: 2.2x pull
  magneticPickup({ x: hero.x, y: hero.y - 20 }, gems, { pullRadius: pull, collectRadius: 22, dt, accel: 900, maxSpeed: 520, removeCollected: false,
    onCollect: (g) => { const r = xpSys.collectGem(g.xp); for (let i = 0; i < r.levelUps.length; i++) combat.levelQueue++; } });
  for (let i = gems.length - 1; i >= 0; i--) if (gems[i].collected) gems.splice(i, 1);
  magneticPickup({ x: hero.x, y: hero.y - 20 }, heals, { pullRadius: pull * 0.8, collectRadius: 24, dt, accel: 800, maxSpeed: 480, removeCollected: false,
    onCollect: (h) => { health.heal(h.heal); hero.hp = health.snapshot().hp; popup(hero.x, hero.y - HERO_H - 4, "+" + h.heal, "#ff8aa0"); } });
  for (let i = heals.length - 1; i >= 0; i--) if (heals[i].collected) heals.splice(i, 1);
  if (combat.levelQueue > 0 && !combat.cards && mode === "play") openLevelUp();
}
const CARD_INFO = Object.freeze({
  cleave: { name: "CRIMSON CLEAVE", icon: "iconCleave" }, sigil: { name: "BLOOD SIGIL", icon: "iconSigil" }, bolt: { name: "SCARLET BOLT", icon: "bolt" },
  heart: { name: "CRIMSON VITALITY", icon: "heal" }, haste: { name: "FLEET HEELS", icon: "gemGold" }, magnet: { name: "SOUL MAGNET", icon: "gemPurple" },
  sanguine_nova: { name: "SANGUINE NOVA", icon: "iconCleave" }, covenant_halo: { name: "COVENANT HALO", icon: "iconSigil" }, crimson_barrage: { name: "CRIMSON BARRAGE", icon: "bolt" },
  elixir: { name: "BLOOD ELIXIR", icon: "heal" },
});
function cardText(c) {
  const id = c.targetId || c.id;
  if (c.kind === "evolution") return "EVOLUTION: MAX TIER LOOK + POWER";
  if (c.kind === "fallback" || id === "elixir") return "HEAL 5 HP NOW";
  if (id === "cleave") return c.isNew ? "NEW: SMALL CLOSE SLASH" : "BIGGER, RICHER SLASH - LV " + ((c.toLevel || (wp.getWeaponLevel("cleave") + 1)));
  if (id === "sigil") return c.isNew ? "NEW: ONE SMALL ORBITING SIGIL" : "MORE + LARGER SIGILS - LV " + ((c.toLevel || (wp.getWeaponLevel("sigil") + 1)));
  if (id === "bolt") return c.isNew ? "NEW: ONE SMALL CRIMSON BOLT" : "MORE + LARGER BOLTS - LV " + ((c.toLevel || (wp.getWeaponLevel("bolt") + 1)));
  if (id === "heart") return "+2 MAX HP, HEAL 2";
  if (id === "haste") return "+8% MOVE SPEED";
  if (id === "magnet") return "+15% GEM PULL RANGE";
  return String(c.description || c.name || "");
}
function openLevelUp() {
  let choices = [];
  try { choices = wp.draftChoices({ count: 3, rng: E.rng }) || []; } catch (err) { choices = []; }
  if (!choices.length) { combat.levelQueue = Math.max(0, combat.levelQueue - 1); health.heal(3); hero.hp = health.snapshot().hp; return; }
  combat.cards = choices;
  mode = "levelup";
}
function pickCard(i) {
  if (!combat.cards || !combat.cards[i]) return;
  const c = combat.cards[i];
  try { wp.applyPick(c); } catch (err) { /* ignore an invalid pick */ }
  const id = c.targetId || c.id;
  if (id === "heart") { const add = 2; hero.maxHp += add; health.addMaxHp(add); health.heal(2); hero.hp = health.snapshot().hp; }
  if (id === "elixir" || c.kind === "fallback") { health.heal(5); hero.hp = health.snapshot().hp; }
  rebuildSigils();
  const t = tierOf(id === "sanguine_nova" ? "cleave" : id === "covenant_halo" ? "sigil" : id === "crimson_barrage" ? "bolt" : id);
  if (TIER_NAMES[id]) banner(TIER_NAMES[id][t] + "  LV " + t, 1.8);
  else if (c.kind === "evolution") banner(String(c.name || "EVOLVED"), 2.2);
  combat.cards = null;
  combat.levelQueue = Math.max(0, combat.levelQueue - 1);
  mode = "play";
}

// ---------- Combat step ----------
function stepCombat(dt) {
  if (mode !== "play") return;
  combat.time += dt;
  health.tick(dt);
  if (combat.heroIframe > 0) combat.heroIframe -= dt;
  if (combat.heroHurtT > 0) combat.heroHurtT -= dt;
  if (combat.bannerT > 0) combat.bannerT -= dt;
  if (combat.petrifyImmuneT > 0) combat.petrifyImmuneT = Math.max(0, combat.petrifyImmuneT - dt);
  if (combat.petrifyT > 0) {
    combat.petrifyT = Math.max(0, combat.petrifyT - dt);
    if (combat.petrifyT <= 0) {
      combat.petrifyImmuneT = GORGON_PETRIFY_GRACE;
      sparkBurst(hero.x, hero.y - HERO_H * 0.45, 16, ["#cfd4dc", "#9aa0a8", "#6d737c"], { speed: 185, life: 0.5 });
      ringFx(hero.x, hero.y - 10, 12, 68, 0.32, "#cfd4dc", 3);
      popup(hero.x, hero.y - HERO_H - 10, "SHATTERED!", "#e4e8f0");
    }
  }
  for (let i = gorgonFx.length - 1; i >= 0; i--) {
    const fx = gorgonFx[i];
    fx.t += dt;
    if (fx.kind === "coil-slam") {
      fx.r = lerp(30, fx.maxR, clamp(fx.t / fx.dur, 0, 1));
      if (!fx.hitHero) {
        const d = Math.hypot(hero.x - fx.x, hero.y - fx.y);
        if (Math.abs(d - fx.r) <= 28) { fx.hitHero = true; hurtHero(fx.dmg, fx.x, fx.y); }
      }
    }
    if (fx.t >= fx.dur) gorgonFx.splice(i, 1);
  }
  stepSpawns(dt);
  stepEnemies(dt);
  enemyGrid.clear(); enemyById.clear();
  for (const e of enemies) { enemyById.set(e.id, e); if (!e.dead) enemyGrid.insert(e.id, e.x, e.y - e.info.h * 0.4, e.r); }
  // Crimson auto-attacks (paused while petrified by Stone Glare)
  if (combat.petrifyT <= 0 && wp.hasWeapon("cleave")) {
    combat.cleaveT -= dt;
    if (combat.cleaveT <= 0) { doCleave(); combat.cleaveT += Math.max(0.2, weaponStats("cleave").cooldown); }
  }
  stepSlashes(dt);
  stepSigils(dt);
  if (combat.petrifyT <= 0 && wp.hasWeapon("bolt")) {
    combat.boltT -= dt;
    if (combat.boltT <= 0) { fireBolts(); combat.boltT += Math.max(0.2, weaponStats("bolt").cooldown); }
  }
  stepBolts(dt);
  stepPickups(dt);
  stepEnforcers(dt);
  stepPits();
  stepTraps(dt);
  stepFxLite(dt);
  for (let i = popups.length - 1; i >= 0; i--) { popups[i].t += dt; if (popups[i].t > 0.8) popups.splice(i, 1); }
}

// ---------- Level-up cards, pause, game over input ----------
// Level-up card click: the engine Input System v1.1 reports the pointer in canvas pixels (already scaled to the 960x540 view).
// A click counts when the press started and ended on the level-up screen. Tracked only for UI, never read by the simulation.
const luPointer = { downMode: null, clicked: null };
const music = createScarletNaveMusic(createAudio);
const musicPointer = { downOnButton: false };
// The engine pointer comes back in CSS pixels of the displayed canvas, so rescale it to the logical 960x540 view
// (the canvas is scaled uniformly to fit the window / fullscreen).
function levelUpPointer() {
  const p = input.pointer();
  const rc = canvas && canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
  if (!rc || !(rc.width > 0) || !(rc.height > 0)) return { x: p.x, y: p.y, active: p.active, justDown: p.justDown, justUp: p.justUp };
  return { x: p.x * VIEW_W / rc.width, y: p.y * VIEW_H / rc.height, active: p.active, justDown: p.justDown, justUp: p.justUp };
}
function trackLevelUpPointer() {
  const p = levelUpPointer();
  if (p.justDown) luPointer.downMode = mode;
  if (p.justUp) {
    if (luPointer.downMode === "levelup" && mode === "levelup") luPointer.clicked = { x: p.x, y: p.y };
    if (luPointer.downMode === "over" && mode === "over") deathPointer.clicked = { x: p.x, y: p.y };
    if (luPointer.downMode === "simp" && mode === "simp") simpPointer.clicked = { x: p.x, y: p.y };
    if (luPointer.downMode === "victory" && mode === "victory") victoryPointer.clicked = { x: p.x, y: p.y };
    luPointer.downMode = null;
  }
}
// Music HUD button: a click (press + release on the button) toggles the music mute, in any mode.
function trackMusicPointer() {
  const p = levelUpPointer();
  if (p.justDown) musicPointer.downOnButton = music.hitButton(p.x, p.y);
  if (p.justUp) {
    if (musicPointer.downOnButton && music.hitButton(p.x, p.y)) { music.unlock(); music.toggleMute(); luPointer.clicked = null; }
    musicPointer.downOnButton = false;
  }
}
function stepCombatInput() {
  trackMusicPointer();
  trackLevelUpPointer();
  if (mode === "levelup") {
    if (luPointer.clicked) {
      const c = luPointer.clicked; luPointer.clicked = null;
      const n = (combat.cards || []).length;
      for (let i = 0; i < n; i++) {
        const r = levelCardRect(i);
        if (c.x >= r.x && c.x <= r.x + r.w && c.y >= r.y && c.y <= r.y + r.h) { pickCard(i); return; }
      }
    }
    if (input.pressed("pick1")) pickCard(0);
    else if (input.pressed("pick2")) pickCard(1);
    else if (input.pressed("pick3")) pickCard(2);
    return;
  }
  if (mode === "simp") {
    if (simpPointer.clicked) {
      const c = simpPointer.clicked; simpPointer.clicked = null;
      const hit = simpChoiceAt(c.x, c.y);
      if (hit === 0 || hit === 1) { chooseSimp(hit); return; }
    }
    if (input.pressed("pick1")) { chooseSimp(0); return; }
    if (input.pressed("pick2")) { chooseSimp(1); return; }
    return;
  }
  simpPointer.clicked = null;
  if (mode === "over") {
    if (deathPointer.clicked) {
      const c = deathPointer.clicked; deathPointer.clicked = null;
      const hit = deathChoiceAt(c.x, c.y);
      if (hit === 0) { retryRun(); return; }
      if (hit === 1 && bloodPactAvailable()) { bloodPactRevive(); return; }
    }
    if (input.pressed("pick1") || input.pressed("retry")) { retryRun(); return; }
    if ((input.pressed("pick2") || input.pressed("revive")) && bloodPactAvailable()) { bloodPactRevive(); return; }
    return;
  }
  deathPointer.clicked = null;
  if (mode === "victory") {
    if (victoryPointer.clicked) {
      const c = victoryPointer.clicked; victoryPointer.clicked = null;
      const b = victoryButtonRect();
      if (c.x >= b.x && c.x <= b.x + b.w && c.y >= b.y && c.y <= b.y + b.h) { retryRun(); return; }
    }
    if (input.pressed("pick1") || input.pressed("retry")) { retryRun(); return; }
    return;
  }
  victoryPointer.clicked = null;
  if (input.pressed("pause") && (mode === "play" || mode === "pause")) mode = mode === "play" ? "pause" : "play";
  if (DEBUG_TIERS && mode === "play") {
    for (let n = 1; n <= 3; n++) if (input.pressed("pick" + n)) applyForcedTier(n);
    for (let n = 4; n <= 6; n++) if (input.pressed("tier" + n)) applyForcedTier(n);
  }
}
function resetRun() { retryRun(); }

// ---------- Death choice (2026-12-25): RETRY RUN (fresh run) or BLOOD PACT - REVIVE (once per run) ----------
const deathPointer = { clicked: null };
const simpPointer = { clicked: null };
const victoryPointer = { clicked: null };
const REVIVES_PER_RUN = 1;
const REVIVE_IFRAMES = 2.2, RETRY_IFRAMES = 1.0;
const REVIVE_PULSE_R = 230;
function bloodPactAvailable() { return (combat.revivesUsed || 0) < REVIVES_PER_RUN; }
// Restore Crimson to full HP even when she is dead. health.heal() ignores the dead, so set the state through hydrate().
function restoreFullHealth(fresh) {
  if (fresh) {
    health.hydrate(Object.assign({}, START_HEALTH, { stats: undefined }));
  } else {
    const cur = health.serialize();
    health.hydrate(Object.assign({}, cur, { hp: cur.maxHp }));
  }
  const hs = health.snapshot();
  hero.maxHp = hs.maxHp; hero.hp = hs.hp;
}
function clearRunEntities() {
  for (const e of enemies) roles.remove(e.id);
  enemies.length = 0; eShots.length = 0; slashes.length = 0; cBolts.length = 0; gems.length = 0; heals.length = 0; popups.length = 0; wavesFx.length = 0;
  sparks.length = 0; rings.length = 0; gorgonFx.length = 0;
}
// RETRY RUN: a completely fresh run. Starter health (20/20), Lv 1, starter weapon kit, counters / waves / revives reset.
function retryRun() {
  clearRunEntities();
  restoreFullHealth(true);
  xpSys.hydrate(Object.assign({}, START_XP));
  wp.hydrate(JSON.parse(JSON.stringify(START_WP)));
  waves.reset();   // wave schedule + its seeded spawn RNG back to the opening burst
  statsCache.clear();
  combat.forcedTier = 0;
  if (WEAPON_LV_PARAM !== null && Number.isFinite(Number(WEAPON_LV_PARAM))) applyForcedTier(Number(WEAPON_LV_PARAM));
  rebuildSigils();
  combat.time = 0; combat.kills = 0; combat.spawned = 0; combat.wave = 1; combat.spawnOffWalkable = 0;
  combat.eliteSpawned = false; combat.finalSpawned = false; combat.finalSpawnReason = null; combat.victory = false; combat.victoryTime = 0;
  combat.petrifyT = 0; combat.petrifyImmuneT = 0; combat.petrifyCount = 0;
  combat.levelQueue = 0; combat.cards = null; combat.heroIframe = RETRY_IFRAMES; combat.heroHurtT = 0;
  combat.cleaveT = 0.35; combat.boltT = 1.2; combat.swingSide = 1;
  combat.banner = null; combat.bannerT = 0; combat.bannerSub = null;
  combat.cantorHeals = []; combat.lastSiphonDrain = 0;
  combat.revivesUsed = 0;
  resetEnforcers();
  resetTraps();
  resetSimps();
  if (stageMap.start) { hero.x = stageMap.start.x; hero.y = stageMap.start.y; }
  hero.px = hero.x; hero.py = hero.y; hero.vx = 0; hero.vy = 0; hero.moving = false;
  cam.jumpTo(hero.x, hero.y - HERO_H * 0.35);
  luPointer.clicked = null; deathPointer.clicked = null; simpPointer.clicked = null; victoryPointer.clicked = null;
  mode = "play";
  if (BOSS_PARAM === "final") spawnCrimsonGorgon({ preview: true, reason: "param" });
}
// A revive spot is safe when it is walkable floor, clear of every open pit (lip included) and off every spike grate.
function reviveSpotSafe(x, y) {
  if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < HERO_RADIUS + 2) return false;
  for (const p of pits) if (p.open && Math.hypot(x - p.x, y - p.y) < PIT_OUTER_R + HERO_RADIUS) return false;
  for (const tr of spikeTraps) if (spikeCovers(tr, x, y, HERO_RADIUS + 6)) return false;
  return true;
}
function rescueHeroToSafeSpot() {
  if (reviveSpotSafe(hero.x, hero.y)) return false;
  for (let rad = 24; rad <= 640; rad += 16) {
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2 - Math.PI / 2;
      const x = hero.x + Math.cos(a) * rad, y = hero.y + Math.sin(a) * rad;
      if (!reviveSpotSafe(x, y)) continue;
      const rr = stageMap.resolveCircleCollision(x, y, HERO_RADIUS);
      if (Math.hypot(rr.x - x, rr.y - y) > 0.5 || !reviveSpotSafe(rr.x, rr.y)) continue;
      hero.x = rr.x; hero.y = rr.y;
      return true;
    }
  }
  if (stageMap.start) { hero.x = stageMap.start.x; hero.y = stageMap.start.y; }
  return true;
}
// BLOOD PACT - REVIVE: continue the current run at full HP, keeping level, XP, weapons, kills and the wave timer.
function bloodPactRevive() {
  if (!bloodPactAvailable()) return false;
  combat.revivesUsed = (combat.revivesUsed || 0) + 1;
  restoreFullHealth(false);
  rescueHeroToSafeSpot();
  hero.px = hero.x; hero.py = hero.y; hero.vx = 0; hero.vy = 0; hero.moving = false;
  combat.heroIframe = REVIVE_IFRAMES; combat.heroHurtT = 0;
  combat.levelQueue = 0; combat.cards = null;
  // Radial clear pulse: push nearby enemies away and wipe enemy / trap projectiles so she is not hit again at once.
  eShots.length = 0; trapDarts.length = 0;
  for (const e of enemies) {
    if (e.dead) continue;
    let dx = e.x - hero.x, dy = e.y - hero.y, d = Math.hypot(dx, dy);
    if (d > REVIVE_PULSE_R) continue;
    if (d < 0.001) { dx = 1; dy = 0; d = 1; }
    const push = 120 + (1 - d / REVIVE_PULSE_R) * 90;
    const sl = stageMap.resolveCircleCollision(e.x + (dx / d) * push, e.y + (dy / d) * push, e.r);
    e.x = sl.x; e.y = sl.y; e.px = e.x; e.py = e.y; e.contactCd = Math.max(e.contactCd || 0, 1.0);
    if (e.actor && e.actor.setPosition) e.actor.setPosition(e.x, e.y);
  }
  ringFx(hero.x, hero.y, 16, REVIVE_PULSE_R, 0.55, "#ff3a6a", 4);
  ringFx(hero.x, hero.y, 8, REVIVE_PULSE_R * 0.6, 0.4, "#e8c36a", 2);
  sparkBurst(hero.x, hero.y - HERO_H * 0.5, 18, ["#ff3a6a", "#e8c36a", "#a30f2c"], { speed: 160, life: 0.6 });
  popup(hero.x, hero.y - HERO_H - 8, "BLOOD PACT", "#ff8aa0");
  cam.jumpTo(hero.x, hero.y - HERO_H * 0.35);
  luPointer.clicked = null; deathPointer.clicked = null;
  mode = "play";
  return true;
}
// Death-choice layout on the 960x540 view: two gothic cards side by side under the run summary.
const DC_CARD = Object.freeze({ x0: 150, y: 206, w: 318, h: 262, gap: 24 });
function deathCardRect(i) { return { x: DC_CARD.x0 + i * (DC_CARD.w + DC_CARD.gap), y: DC_CARD.y, w: DC_CARD.w, h: DC_CARD.h }; }
function deathChoiceAt(x, y) {
  for (let i = 0; i < 2; i++) { const r = deathCardRect(i); if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return i; }
  return -1;
}
function fmtRunTime(t) { const s = Math.max(0, Math.floor(t)); const m = Math.floor(s / 60), r = s % 60; return m + ":" + (r < 10 ? "0" : "") + r; }
function drawDeathChoiceCard(i, ptr) {
  const r = deathCardRect(i), x = r.x, y = r.y, cw = r.w, ch = r.h, cx = x + cw / 2;
  const spent = i === 1 && !bloodPactAvailable();
  const hover = !spent && ptr.active && deathChoiceAt(ptr.x, ptr.y) === i;
  drawRect(ctx, x, y, cw, ch, spent ? "rgba(12, 8, 10, 0.96)" : (i === 1 ? "rgba(40, 9, 21, 0.97)" : "rgba(16, 6, 11, 0.96)"));
  drawStrokeRect(ctx, x, y, cw, ch, { color: spent ? "#4a4046" : (hover ? "#fff0b8" : (i === 1 ? "#c9a24a" : "#8a6a2e")), width: hover ? 3 : 2 });
  drawStrokeRect(ctx, x + 5, y + 5, cw - 10, ch - 10, { color: spent ? "rgba(90, 80, 86, 0.5)" : "rgba(201, 162, 74, 0.45)", width: 1 });
  // Key badge
  const bx = cx, by = y + 44;
  drawRect(ctx, bx - 20, by - 20, 40, 40, spent ? "rgba(30, 26, 28, 0.9)" : "rgba(70, 12, 26, 0.95)");
  drawStrokeRect(ctx, bx - 20, by - 20, 40, 40, { color: spent ? "#5a5056" : "#e8c36a", width: 2 });
  nameTag(ctx, bx, by, String(i + 1), spent ? "#8a8086" : "#ffe9b0", { font: "bold 24px Georgia, serif" });
  if (i === 0) {
    nameTag(ctx, cx, y + 98, "RETRY RUN", "#ffd166", { font: "bold 26px Georgia, serif" });
    nameTag(ctx, cx, y + 132, "START A FRESH RUN", "#f2d49b", { font: "bold 14px Georgia, serif" });
    nameTag(ctx, cx, y + 158, "FULL HP  -  LEVEL 1  -  STARTER KIT", "#d8bfa0", { font: "13px Georgia, serif" });
    nameTag(ctx, cx, y + 222, "PRESS [1] OR [R]  -  OR CLICK", "#e8c36a", { font: "bold 13px Georgia, serif" });
  } else if (!spent) {
    nameTag(ctx, cx, y + 98, "BLOOD PACT", "#ff5a6e", { font: "bold 26px Georgia, serif" });
    nameTag(ctx, cx, y + 124, "REVIVE", "#ff8aa0", { font: "bold 18px Georgia, serif" });
    nameTag(ctx, cx, y + 156, "1 PER RUN  -  KEEPS LEVEL & WEAPONS", "#f2d49b", { font: "bold 13px Georgia, serif" });
    nameTag(ctx, cx, y + 180, "FULL HP  -  2.2s WARD  -  CLEARING PULSE", "#d8bfa0", { font: "12px Georgia, serif" });
    nameTag(ctx, cx, y + 222, "PRESS [2] OR [E]  -  OR CLICK", "#e8c36a", { font: "bold 13px Georgia, serif" });
  } else {
    nameTag(ctx, cx, y + 98, "BLOOD PACT", "#7a7076", { font: "bold 26px Georgia, serif" });
    nameTag(ctx, cx, y + 130, "PACT SPENT", "#a89aa0", { font: "bold 20px Georgia, serif" });
    nameTag(ctx, cx, y + 160, "ALREADY USED THIS RUN", "#8a8086", { font: "13px Georgia, serif" });
    nameTag(ctx, cx, y + 222, "CHOOSE RETRY RUN", "#8a8086", { font: "bold 13px Georgia, serif" });
  }
}
function victoryButtonRect() { return { x: VIEW_W / 2 - 125, y: VIEW_H / 2 + 64, w: 250, h: 46 }; }
function drawVictoryOverlay() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(8, 2, 6, 0.78)");
  const px = VIEW_W / 2 - 260, py = VIEW_H / 2 - 145, pw = 520, ph = 290;
  drawRect(ctx, px, py, pw, ph, "rgba(18, 5, 11, 0.96)");
  drawStrokeRect(ctx, px, py, pw, ph, { color: "#c9a24a", width: 2.5 });
  drawStrokeRect(ctx, px + 6, py + 6, pw - 12, ph - 12, { color: "#8e0b24", width: 1.5 });
  nameTag(ctx, VIEW_W / 2, py + 44, "STAGE CLEAR", "#ffd166", { font: "bold 30px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 76, "THE CRIMSON GORGON SLAIN", "#ff6b8a", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 102, "STAGE I · SCARLET NAVE CONQUERED", "#d8bfa0", { font: "12px Georgia, serif" });
  const t = combat.victoryTime || combat.time;
  const mm = Math.floor(t / 60), ss = Math.floor(t % 60);
  const xs = xpSys.snapshot();
  const sy = py + 148;
  drawRect(ctx, px + 36, sy - 22, pw - 72, 48, "rgba(32, 8, 16, 0.85)");
  drawStrokeRect(ctx, px + 36, sy - 22, pw - 72, 48, { color: "#8a6a2e", width: 1.2 });
  nameTag(ctx, VIEW_W / 2 - 140, sy - 6, "TIME", "#c9a24a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 140, sy + 12, mm + ":" + String(ss).padStart(2, "0"), "#fff0f3", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, sy - 6, "LEVEL", "#c9a24a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, sy + 12, "LV " + xs.level, "#fff0f3", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 140, sy - 6, "KILLS", "#c9a24a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 140, sy + 12, String(combat.kills), "#fff0f3", { font: "bold 16px Georgia, serif" });
  const b = victoryButtonRect();
  const ptr = levelUpPointer();
  const hover = ptr.active && ptr.x >= b.x && ptr.x <= b.x + b.w && ptr.y >= b.y && ptr.y <= b.y + b.h;
  drawRect(ctx, b.x, b.y, b.w, b.h, hover ? "#5a0e22" : "#3a0917");
  drawStrokeRect(ctx, b.x, b.y, b.w, b.h, { color: hover ? "#ffe27a" : "#c9a24a", width: 2 });
  nameTag(ctx, b.x + b.w / 2, b.y + b.h / 2 + 1, "PLAY AGAIN", "#ffe27a", { font: "bold 15px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, b.y + b.h + 18, "CLICK OR PRESS R / 1 TO RESTART", "#c9b092", { font: "11px Georgia, serif" });
}
function drawDeathChoice() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(6, 2, 5, 0.72)");
  const px = 110, py = 44, pw = 740, ph = 456;
  drawRect(ctx, px, py, pw, ph, "rgba(14, 5, 10, 0.96)");
  drawStrokeRect(ctx, px, py, pw, ph, { color: "#8a6a2e", width: 2 });
  drawStrokeRect(ctx, px + 5, py + 5, pw - 10, ph - 10, { color: "rgba(201, 162, 74, 0.4)", width: 1 });
  const abyss = combat.deathCause === "abyss";
  nameTag(ctx, VIEW_W / 2, py + 44, abyss ? "FELL INTO THE ABYSS" : "CRIMSON HAS FALLEN", "#ff5a6e", { font: "bold 32px Georgia, serif" });
  const xs = xpSys.snapshot();
  nameTag(ctx, VIEW_W / 2, py + 86, "TIME " + fmtRunTime(combat.time) + "     LEVEL " + xs.level + "     KILLS " + combat.kills, "#f2d49b", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 114, "CAUSE OF DEATH: " + (abyss ? "THE ABYSS" : "FALLEN IN BATTLE"), "#d8bfa0", { font: "13px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 140, "CHOOSE YOUR FATE", "#e8c36a", { font: "bold 13px Georgia, serif" });
  const ptr = levelUpPointer();
  drawDeathChoiceCard(0, ptr);
  drawDeathChoiceCard(1, ptr);
}


// ---------- Combat drawing ----------
function drawTelegraphLayer() {
  const all = roles.getActiveTelegraphs();
  const customIds = new Set(["pit-pound", "seismic-stomp", "mending-hymn", "chalice-siphon", "gorgon-glare", "gorgon-snakes", "gorgon-spear", "gorgon-slither"]);
  const list = all.filter((t) => !customIds.has(t.attackId));
  if (list.length) drawTelegraphs(ctx, list, SPRITE_HELPERS, { color: "#ffb15a", width: 3 });
  // Crimson Gorgon telegraphs: Stone Glare = molten gold cone, Snake Toss = ruby fan, Ruby Spear = crimson-gold crescent, Tail Slither = crimson lane.
  const glareT = all.filter((t) => t.attackId === "gorgon-glare");
  if (glareT.length) {
    drawTelegraphs(ctx, glareT, SPRITE_HELPERS, { color: "#ffd24a", width: 4 });
    for (const t of glareT) {
      drawArcStroke(ctx, t.x, t.y, t.radius * 0.72, t.angle - t.arcSpan / 2, t.angle + t.arcSpan / 2, { color: "#ff8c2a", width: 3, alpha: 0.75 });
      nameTag(ctx, t.x, t.y - 120, "STONE GLARE!", "#ffd24a", { font: "bold 13px Georgia, serif" });
    }
  }
  const snakeT = all.filter((t) => t.attackId === "gorgon-snakes");
  if (snakeT.length) drawTelegraphs(ctx, snakeT, SPRITE_HELPERS, { color: "#ff4a6e", width: 3 });
  const spearT = all.filter((t) => t.attackId === "gorgon-spear");
  if (spearT.length) {
    drawTelegraphs(ctx, spearT, SPRITE_HELPERS, { color: "#ff2a4a", width: 4 });
    for (const t of spearT) drawArcStroke(ctx, t.x, t.y, t.radius * 0.88, t.angle - t.arcSpan / 2, t.angle + t.arcSpan / 2, { color: "#ffd166", width: 2.5, alpha: 0.85 });
  }
  const slitherT = all.filter((t) => t.attackId === "gorgon-slither");
  if (slitherT.length) drawTelegraphs(ctx, slitherT, SPRITE_HELPERS, { color: "#e03060", width: 4 });
  // Active Gorgon combat FX (Stone Glare flash, Ruby Spear crescent, Coil Slam expanding shockwave ring)
  for (const fx of gorgonFx) {
    const p = clamp(fx.t / fx.dur, 0, 1);
    const fade = 1 - p;
    if (fx.kind === "glare") {
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * (0.45 + 0.55 * p), fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#ffe27a", width: 14 * fade + 3, alpha: 0.88 * fade });
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * (0.3 + 0.55 * p), fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#ff7a2a", width: 7 * fade + 2, alpha: 0.78 * fade });
    } else if (fx.kind === "spear") {
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * 0.92, fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#ff2a4a", width: 12 * fade + 3, alpha: 0.9 * fade });
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * 0.82, fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#ffd166", width: 5 * fade + 2, alpha: 0.9 * fade });
    } else if (fx.kind === "coil-slam") {
      drawEllipseStroke(ctx, fx.x, fx.y, fx.r, fx.r * 0.78, { color: "#ff2a4a", width: 9 * fade + 3, alpha: 0.9 * fade });
      drawEllipseStroke(ctx, fx.x, fx.y, fx.r * 0.9, fx.r * 0.7, { color: "#ffd166", width: 4 * fade + 1.5, alpha: 0.8 * fade });
    }
  }
  // Enforcer telegraphs read by colour: pit-pound stays amber (leave the marked spot), seismic stomp is crimson (leave melee range).
  const pitT = all.filter((t) => t.attackId === "pit-pound");
  if (pitT.length) drawTelegraphs(ctx, pitT, SPRITE_HELPERS, { color: "#ffb15a", width: 3 });
  const stompT = all.filter((t) => t.attackId === "seismic-stomp");
  if (stompT.length) drawTelegraphs(ctx, stompT, SPRITE_HELPERS, { color: "#ff2a4a", width: 4 });
  // Blood Cantor telegraphs: mending hymn is emerald (interrupt him), chalice siphon is crimson danger (leave the mark).
  const hymnT = all.filter((t) => t.attackId === "mending-hymn");
  if (hymnT.length) drawTelegraphs(ctx, hymnT, SPRITE_HELPERS, { color: "#44e58a", width: 3 });
  const siphonT = all.filter((t) => t.attackId === "chalice-siphon");
  if (siphonT.length) {
    drawTelegraphs(ctx, siphonT, SPRITE_HELPERS, { color: "#ff5577", width: 3 });
    for (const t of siphonT) drawEllipseStroke(ctx, t.x, t.y, t.radius * 0.55, t.radius * 0.55, { color: "#7cf29c", width: 2, alpha: 0.85 });
  }
  // Dash lanes stay faintly visible through the commit so the charge reads.
}
function drawGroundFx() {
  drawPits();
  // Gems and heal drops on the floor.
  for (const g of gems) {
    const img = IMG[g.tier];
    if (!img) continue;
    const bob = bobOffset(combat.time * 3 + g.bob, 1, 2);
    drawSprite(ctx, img, g.x, g.y - 8 + bob, { h: g.tier === "gemGold" ? 24 : 20, w: (g.tier === "gemGold" ? 24 : 20) * ((img.naturalWidth || img.width) / (img.naturalHeight || img.height)), anchorY: 1 });
  }
  for (const h of heals) if (IMG.heal) drawSprite(ctx, IMG.heal, h.x, h.y - 4 + bobOffset(combat.time * 3 + h.bob, 1, 2), { h: 26, w: 26 * ((IMG.heal.naturalWidth || IMG.heal.width) / (IMG.heal.naturalHeight || IMG.heal.height)), anchorY: 1 });
}
// Status tag above an Enforcer's HP bar (text only; the sprite itself stays pure raw art).
function enforcerStatusTag(e) {
  if (e.enforcer.id === "iron_golem") return golemExposed(e) ? { text: "EXPOSED", color: "#ffb13c" } : { text: "ARMORED", color: "#c9d0dc" };
  if (e.enforcer.id === "blood_cantor") return e.suppressTimer > 0 ? { text: "SUPPRESSED", color: "#ffb347" } : { text: "MENDING", color: "#44e58a" };
  return null;
}
function drawEnemy(e, ex, ey) {
  const img = IMG[e.info.sprite];
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, ex, ey + 2, e.info.w * 0.7, e.info.w * 0.26, 0.45);
  if (!img) return;
  const bob = e.dead ? 0 : Math.abs(e.bobOffset || 0);
  const hurt = e.hurtT > 0 ? e.hurtT / 0.14 : 0;
  // Recoil squash on hit (pure sprite transform), shrink + fade while dying. No tint, no flash, no outline.
  const sx = 1 + 0.14 * hurt, sy = 1 - 0.12 * hurt;
  const fade = e.dead ? clamp(e.dying / 0.22, 0, 1) : 1;
  const h = e.info.h * sy * (e.dead ? 0.8 + 0.2 * fade : 1), w = e.info.w * sx * (e.dead ? 0.8 + 0.2 * fade : 1);
  const tossLift = e.role === "gorgon_viper" ? (e.tossZ || 0) : 0;
  if (e.role === "final" && e.mesh && !e.dead) {
    resetMesh(e.mesh);
    // Subtle breathing + coiled-tail sway via Sprite Mesh Deformer v1.1 (pure HD raw sprite, zero tint/outline).
    const breathPhase = combat.time * (e.gorgonPhase >= 2 ? 3.2 : 2.1) + e.phase;
    applyJellyBounce(e.mesh, { amplitude: 0.018, phase: breathPhase, anchorY: 1 });
    applyBendSway(e.mesh, { amplitude: e.gorgonPhase >= 2 ? 0.038 : 0.024, phase: combat.time * 1.9 + e.phase, anchorY: 1 });
    if (hurt > 0) applyHitRecoil(e.mesh, { dirX: e.facing > 0 ? -1 : 1, intensity: 0.55 * hurt, phase: (1 - hurt) * 0.25, anchorY: 1 });
    withTransform(ctx, ex, ey - bob, 0, e.facing > 0 ? -1 : 1, 1, () => {
      drawDeformedSprite(ctx, img, e.mesh, { x: -w / 2, y: -h, w, h }, { alpha: fade, uvInsetPx: 1, clampUV: true });
    });
  } else {
    drawSprite(ctx, img, ex, ey - bob - tossLift, { w, h, anchorY: 1, flipX: e.facing > 0, alpha: fade });
  }
  if (e.isBoss && !e.dead) drawBar(ctx, ex - 36, ey - e.info.h - 14, 72, 7, e.hp / e.maxHp, { bg: "rgba(10,4,8,0.8)", fill: e.enforcer ? "#8f8f9c" : "#c8102e" });
  // Bosses (Arch-Inquisitor, Matriarch) keep a full ARMORED / EXPOSED tag above their bar, like the Enforcers.
  if (!e.enforcer && e.isBoss && !e.dead && baseArmorOf(e) > 0) {
    const ex2 = armorExposed(e);
    nameTag(ctx, ex, ey - e.info.h - 26, ex2 ? "EXPOSED" : "ARMORED", ex2 ? "#ffb13c" : "#c9d0dc", { font: "bold 11px Georgia, serif" });
  }
  // Wardens / Vow-Hunters: only a small HP bar + short tag, and only while recently hurt or staggered, so big crowds stay clean.
  if (!e.isBoss && !e.dead && baseArmorOf(e) > 0 && (e.armorTagT > 0 || e.actor.state === "STAGGER")) {
    const ex2 = armorExposed(e);
    drawBar(ctx, ex - 18, ey - e.info.h - 9, 36, 4, e.hp / e.maxHp, { bg: "rgba(10,4,8,0.75)", fill: ex2 ? "#ffb13c" : "#9aa3b2" });
    nameTag(ctx, ex, ey - e.info.h - 19, ex2 ? "EXPOSED" : "ARMORED", ex2 ? "#ffb13c" : "#c9d0dc", { font: "bold 9px Georgia, serif" });
  }
  if (e.enforcer && !e.dead) {
    const a = e.actor;
    const atk = (a.state === "WINDUP" || a.state === "COMMIT") ? a.currentAttack() : null;
    const cue = atk && e.enforcer.attacks[atk.id] ? e.enforcer.attacks[atk.id].cue : null;
    nameTag(ctx, ex + (ex >= hero.x ? -1 : 1) * (e.info.w * 0.5 + 44), ey - e.info.h * 0.72, cue ? cue.text : "ENFORCER", cue ? cue.color : "#d8d8e0", { font: "bold 13px Georgia, serif" });
    const tag = enforcerStatusTag(e);
    if (tag) nameTag(ctx, ex, ey - e.info.h - 26, tag.text, tag.color, { font: "bold 11px Georgia, serif" });
  }
}
function drawSlashFx(s, alpha) {
  if (s.t < 0) return;
  const p = clamp(s.t / s.life, 0, 1);
  const vis = s.vis;
  const fade = (1 - p) * vis.alpha;
  const sweep = s.side >= 0 ? 1 : -1;
  const cx = s.x, cy = s.y;
  withTransform(ctx, cx, cy, s.ang, 1, sweep, () => {
    const reach = s.reach;
    if (!vis.sprite) {
      // Lv 1: a small, simple, thin crescent close in front of Crimson.
      const lead = -s.half - 0.3 + p * (2 * s.half + 0.6);
      drawArcStroke(ctx, 0, 0, reach * 0.7, -s.half - 0.1, s.half + 0.1, { color: "#b3122e", width: 5, alpha: fade * 0.85 });
      drawArcStroke(ctx, 0, 0, reach * 0.7, -s.half, s.half, { color: "#ff4d6d", width: 2.4, alpha: fade });
      drawArcStroke(ctx, 0, 0, reach * 0.7, lead - 0.25, lead + 0.25, { color: "#ffd0da", width: 2.6, alpha: fade });
      return;
    }
    const img = IMG.slashArc;
    const size = vis.size * (0.9 + 0.1 * p);
    const rot = s.sweepFrom * (1 - p) * 0.55;
    if (img) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      // slash-arc.png crescent bulges to the right: centre it so the crescent edge sits near the reach.
      const w = size * iw / ih;
      if (vis.wake) drawSprite(ctx, img, reach * 0.42 - 10, 4, { w: w * 1.08, h: size * 1.08, angle: rot - 0.28 * sweep, alpha: fade * 0.35 });
      for (let L = vis.layers - 1; L >= 1; L--) {
        drawSprite(ctx, img, reach * 0.42 - L * 7, 0, { w: w * (1 - L * 0.08), h: size * (1 - L * 0.08), angle: rot - L * 0.12, alpha: fade * (0.55 - L * 0.08) });
      }
      drawSprite(ctx, img, reach * 0.42, 0, { w, h: size, angle: rot, alpha: fade });
    }
    if (vis.gold > 0) {
      drawArcStroke(ctx, reach * 0.42, 0, size * 0.5, -1.25 + rot, 1.25 + rot, { color: "#ffd166", width: 2 + vis.gold * 3, alpha: fade * vis.gold * 0.85 });
      drawArcStroke(ctx, reach * 0.42, 0, size * 0.43, -1.1 + rot, 1.1 + rot, { color: "#fff1c8", width: 1.5, alpha: fade * vis.gold * 0.6 });
    }
    if (vis.after) drawArcStroke(ctx, 0, 0, reach * 0.98, -s.half - 0.2, s.half + 0.1, { color: "#ffbf5a", width: 3, alpha: fade * 0.8 });
    if (vis.trail > 0) drawArcStroke(ctx, 0, 0, reach * 0.8, -s.half - 0.5 + p * 0.4, s.half, { color: "#ff2a55", width: 2 + vis.trail, alpha: fade * 0.45 });
    for (let gI = 0; gI < vis.glyphs; gI++) {
      const ga = -s.half + (gI + 0.5) * (2 * s.half / vis.glyphs);
      if (IMG.sigil) drawSprite(ctx, IMG.sigil, Math.cos(ga) * reach * 0.95, Math.sin(ga) * reach * 0.95, { h: 16 + s.tier * 2, w: (16 + s.tier * 2) * 0.76, angle: ga, alpha: fade * 0.85 });
    }
  });
}
function drawWaves() {
  for (const w of wavesFx) {
    const wx = w.x + Math.cos(w.ang) * w.dist, wy = w.y + Math.sin(w.ang) * w.dist;
    const fade = 1 - w.dist / w.maxDist;
    withTransform(ctx, wx, wy, w.ang, 1, 1, () => {
      drawArcStroke(ctx, -w.width * 0.8, 0, w.width, -1.1, 1.1, { color: "#ff2a55", width: 7, alpha: 0.75 * fade + 0.2 });
      drawArcStroke(ctx, -w.width * 0.8, 0, w.width * 0.8, -1.0, 1.0, { color: "#ffbf5a", width: 3, alpha: 0.8 * fade + 0.15 });
    });
  }
}
function drawSigils(behind) {
  if (!sigils.list.length) return;
  const tier = tierOf("sigil");
  const vis = SIGIL_VIS[tier];
  const cx = hero.x, cy = hero.y - HERO_H * 0.38;
  if (!behind && vis.ring && IMG.rune) drawDecal(ctx, IMG.rune, cx, cy + 8, vis.orbit * 2.3, vis.orbit * 1.7, 0.35, sigils.angle * 0.3);
  if (!behind && vis.halo && IMG.aura) drawDecal(ctx, IMG.aura, cx, cy, vis.orbit * 2.6, vis.orbit * 2.0, 0.4, -sigils.angle * 0.5);
  for (const sg of sigils.list) {
    const back = sg.y < cy;
    if (back !== behind) continue;
    for (let g = vis.ghosts; g >= 1; g--) {
      const a = sg.a + sigils.angle - g * 0.16;
      if (IMG.sigil) drawSprite(ctx, IMG.sigil, cx + Math.cos(a) * vis.orbit, cy + Math.sin(a) * vis.orbit * 0.72, { h: vis.h * (1 - g * 0.12), w: vis.h * (1 - g * 0.12) * 0.76, alpha: 0.32 / g });
    }
    if (IMG.sigil) drawSprite(ctx, IMG.sigil, sg.x, sg.y, { h: vis.h, w: vis.h * 0.76, angle: swingCurve(combat.time, 3, 0.15) });
  }
  if (!behind && vis.glyphs > 0) for (let i = 0; i < vis.glyphs; i++) {
    const a = sigils.angle * -0.7 + (i / vis.glyphs) * Math.PI * 2;
    drawArcStroke(ctx, cx + Math.cos(a) * vis.orbit * 1.25, cy + Math.sin(a) * vis.orbit * 0.9, 5, 0, Math.PI * 2, { color: "#ffd166", width: 2, alpha: 0.8 });
  }
}
function drawBoltList() {
  for (const b of cBolts) {
    const vis = BOLT_VIS[b.tier] || BOLT_VIS[1];
    const img = IMG.bolt;
    if (!img) continue;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const w = vis.len * 1.0, h = w * ih / iw * 1.2 + 4;
    for (let t = Math.min(vis.trail, b.trail.length - 1); t >= 1; t--) drawSprite(ctx, img, b.trail[t].x, b.trail[t].y, { w: w * (1 - t * 0.1), h: h * (1 - t * 0.08), angle: b.ang, alpha: 0.35 / t });
    drawSprite(ctx, img, b.x, b.y, { w, h, angle: b.ang });
  }
  for (const s of eShots) {
    // Choir Hexer bolt: the registered scarlet-bolt sprite, small, flying point-first.
    const img = IMG.bolt;
    if (img) drawSprite(ctx, img, s.x, s.y, { w: 24, h: 11, angle: s.ang });
  }
}

// ---------- HUD ----------
function drawCombatHud() {
  const xs = xpSys.snapshot();
  // Slim HP bar (top-left)
  drawRect(ctx, 12, 12, 236, 50, "rgba(9, 4, 9, 0.78)");
  drawStrokeRect(ctx, 12, 12, 236, 50, { color: "#8a6a2e", width: 1.2 });
  drawBar(ctx, 20, 19, 220, 14, hero.hp / hero.maxHp, { bg: "rgba(30, 6, 12, 0.9)", fill: "#c8102e" });
  nameTag(ctx, 130, 26, Math.ceil(hero.hp) + " / " + hero.maxHp, "#ffe3ea", { font: "bold 10px Georgia, serif" });
  drawBar(ctx, 20, 38, 220, 8, xs.progress, { bg: "rgba(8, 20, 12, 0.9)", fill: "#5fd38a" });
  const ct = Math.max(1, tierOf("cleave"));
  nameTag(ctx, 20, 55, "LV " + xs.level + "   " + TIER_NAMES.cleave[ct] + (ct >= 6 ? " (EVOLVED)" : " LV " + ct), "#f2d49b", { font: "bold 10px Georgia, serif", align: "left" });
  // Wave / kills (top-centre)
  const mm = Math.floor(combat.time / 60), ss = Math.floor(combat.time % 60);
  drawRect(ctx, VIEW_W / 2 - 110, 12, 220, 26, "rgba(9, 4, 9, 0.78)");
  drawStrokeRect(ctx, VIEW_W / 2 - 110, 12, 220, 26, { color: "#8a6a2e", width: 1.2 });
  nameTag(ctx, VIEW_W / 2, 25, "WAVE " + combat.wave + "   KILLS " + combat.kills + "   " + mm + ":" + String(ss).padStart(2, "0"), "#f2d49b", { font: "bold 11px Georgia, serif" });
  const boss = activeFinalBoss();
  if (boss) {
    const bx = VIEW_W / 2 - 224, by = 44, bw = 448, bh = 52;
    drawRect(ctx, bx, by, bw, bh, "rgba(14, 4, 9, 0.90)");
    drawStrokeRect(ctx, bx, by, bw, bh, { color: "#c9a24a", width: 1.8 });
    drawStrokeRect(ctx, bx + 3, by + 3, bw - 6, bh - 6, { color: "#8e0b24", width: 1 });
    nameTag(ctx, bx + 12, by + 14, "THE CRIMSON GORGON", "#ffd166", { font: "bold 12px Georgia, serif", align: "left" });
    nameTag(ctx, bx + bw - 12, by + 14, boss.gorgonPhase >= 2 ? "PHASE II · BLOOD-SCALE FURY" : "PHASE I", boss.gorgonPhase >= 2 ? "#ff6b8a" : "#f2d49b", { font: "bold 10px Georgia, serif", align: "right" });
    drawBar(ctx, bx + 12, by + 22, bw - 24, 13, boss.hp / boss.maxHp, { bg: "rgba(32, 6, 12, 0.95)", fill: boss.gorgonPhase >= 2 ? "#ff1e4a" : "#c8102e" });
    nameTag(ctx, VIEW_W / 2, by + 29, Math.ceil(boss.hp) + " / " + boss.maxHp, "#fff0f3", { font: "bold 10px Georgia, serif" });
    const stg = boss.actor.state === "STAGGER";
    const armPct = Math.round(armorOf(boss) * 100);
    nameTag(ctx, bx + 12, by + 44, stg ? "STAGGERED · ARMOR BROKEN" : "ARMOR " + armPct + "%", stg ? "#ffb13c" : "#d8d8e0", { font: "bold 10px Georgia, serif", align: "left" });
    nameTag(ctx, bx + bw - 12, by + 44, stg ? "REGEN PAUSED" : "REGEN +" + GORGON_REGEN_PER_SEC + "/s", stg ? "#ffb13c" : "#5fd38a", { font: "bold 10px Georgia, serif", align: "right" });
  }
  if (combat.bannerT > 0 && combat.banner && mode !== "levelup" && mode !== "victory") {
    const banY = boss ? 114 : 64;
    nameTag(ctx, VIEW_W / 2, banY, combat.banner, "#ffd166", { font: "bold 18px Georgia, serif" });
    if (combat.bannerSub) nameTag(ctx, VIEW_W / 2, banY + 18, combat.bannerSub, "#f2d49b", { font: "bold 11px Georgia, serif" });
  }
  if (DEBUG_TIERS) nameTag(ctx, 20, VIEW_H - 14, "DEBUG: 1-6 SET ATTACK TIER", "#9a8a70", { font: "10px Georgia, serif", align: "left" });
}
// Small music mute button, bottom-left of the canvas (bottom-right is taken by the fullscreen button), same gold-on-dark frame style as the HUD panels. M toggles too.
function drawMusicButton() {
  const b = music.button, muted = music.muted;
  drawRect(ctx, b.x, b.y, b.w, b.h, "rgba(12, 4, 8, 0.78)");
  drawStrokeRect(ctx, b.x, b.y, b.w, b.h, { color: muted ? "#6a5230" : "#8a6a2e", width: 1.2 });
  const ix = b.x + 15, iy = b.y + b.h / 2, col = muted ? "#8a7a66" : "#e8c36a";
  // speaker icon built from Sprite System rectangles: body + cone
  drawRect(ctx, ix - 6, iy - 3, 4, 6, col);
  drawRect(ctx, ix - 2, iy - 5, 2, 10, col);
  drawRect(ctx, ix, iy - 7, 2, 14, col);
  if (muted) {
    // muted: a stepped crimson slash across the speaker
    for (let k = 0; k < 7; k++) drawRect(ctx, ix - 8 + k * 2.4, iy + 6 - k * 2, 2.4, 2, "#ff5a6e");
  } else {
    drawRect(ctx, ix + 4, iy - 3, 1.6, 6, col);
    drawRect(ctx, ix + 7.5, iy - 6, 1.6, 12, col);
  }
  nameTag(ctx, b.x + 30, iy, muted ? "MUTED (M)" : "MUSIC (M)", col, { font: "bold 11px Georgia, serif", align: "left" });
}
function drawOverlayPanel(title, lines, color) {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(6, 2, 5, 0.62)");
  const w = 420, h = 90 + lines.length * 24;
  const x = (VIEW_W - w) / 2, y = (VIEW_H - h) / 2;
  drawRect(ctx, x, y, w, h, "rgba(14, 5, 10, 0.95)");
  drawStrokeRect(ctx, x, y, w, h, { color: "#8a6a2e", width: 2 });
  nameTag(ctx, VIEW_W / 2, y + 34, title, color || "#ffd166", { font: "bold 24px Georgia, serif" });
  lines.forEach((l, i) => nameTag(ctx, VIEW_W / 2, y + 72 + i * 24, l, "#f2d49b", { font: "14px Georgia, serif" }));
}
// ---------- Bouncy animated level-up art (restored 2026-12-23) ----------
// Animated card strips: 12 unique frames of 288x216. Ping-pong 0..11,10..1 (22 steps) at 12 FPS.
// Visual only: a render-only counter advanced once per drawn frame (never read by the simulation), so determinism is unchanged.
// render() runs every displayed frame even while mode === "levelup", so the cards and portrait keep bouncing while the game waits.
const CARD_STRIP_N = 12;
// HD re-cut (2026-12-25): frame size is read from the strip itself (width / 12 frames), so re-cut HD strips of any
// resolution slice correctly. Card windows keep the 4:3 layout of the original 288x216 frames.
const CARD_LAYOUT_ASPECT = 216 / 288;
function cardStripFrame(art) {
  if (!art) return { fw: 288, fh: 216 };
  return { fw: (art.naturalWidth || art.width) / CARD_STRIP_N, fh: art.naturalHeight || art.height };
}
const CARD_RENDERS_PER_STEP = 5; // ~60 rendered frames per second / 12 animation steps per second
const CARD_PINGPONG_LEN = CARD_STRIP_N * 2 - 2;
let cardRenderCount = 0;
function cardAnimFrame() {
  const step = Math.floor(cardRenderCount / CARD_RENDERS_PER_STEP) % CARD_PINGPONG_LEN;
  return step < CARD_STRIP_N ? step : CARD_PINGPONG_LEN - step;
}
// Portrait window keeps the 3:4 layout of the original 240x320 frames; the source frame size comes from the strip.
const WAIFU_LAYOUT_ASPECT = 320 / 240;
function waifuStripFrame(art) {
  if (!art) return { fw: 240, fh: 320 };
  return { fw: (art.naturalWidth || art.width) / CARD_STRIP_N, fh: art.naturalHeight || art.height };
}
const CARD_ART = Object.freeze({ cleave: "cardCleave", sigil: "cardSigil", bolt: "cardBolt", haste: "cardHaste", heart: "cardHeart", magnet: "cardMagnet",
  elixir: "cardElixir", sanguine_nova: "cardEvoNova", covenant_halo: "cardEvoHalo", crimson_barrage: "cardEvoBarrage" });
// Level-up layout on the 960x540 view: Crimson's animated portrait in a gold frame on the left, the 3 animated cards beside it.
const LU_PORT = Object.freeze({ x: 16, y: 112, w: 176, h: 318 });
const LU_CARD = Object.freeze({ x0: 206, y: 112, w: 240, h: 318, gap: 12 });
function levelCardRect(i) { return { x: LU_CARD.x0 + i * (LU_CARD.w + LU_CARD.gap), y: LU_CARD.y, w: LU_CARD.w, h: LU_CARD.h }; }
function drawLevelUpPortrait() {
  const p = LU_PORT;
  drawRect(ctx, p.x, p.y, p.w, p.h, "rgba(16, 6, 11, 0.96)");
  drawStrokeRect(ctx, p.x, p.y, p.w, p.h, { color: "#8a6a2e", width: 2 });
  drawStrokeRect(ctx, p.x + 4, p.y + 4, p.w - 8, p.h - 8, { color: "rgba(201, 162, 74, 0.45)", width: 1 });
  const art = IMG.waifuCrimson;
  const aw = 162, ah = Math.round(aw * WAIFU_LAYOUT_ASPECT); // 162x216, same 3:4 frame aspect
  const ax = p.x + (p.w - aw) / 2, ay = p.y + 8;
  drawRect(ctx, ax, ay, aw, ah, "#0c0307");
  if (art) { const wf = waifuStripFrame(art); drawSpriteFrame(ctx, art, cardAnimFrame(), wf.fw, wf.fh, ax + aw / 2, ay + ah / 2, { w: aw, h: ah }); }
  drawStrokeRect(ctx, ax - 1, ay - 1, aw + 2, ah + 2, { color: "#c9a24a", width: 2 });
  nameTag(ctx, p.x + p.w / 2, p.y + 252, "CRIMSON", "#f2d49b", { font: "bold 15px Georgia, serif" });
  nameTag(ctx, p.x + p.w / 2, p.y + 276, "LEVEL " + xpSys.snapshot().level, "#e8c36a", { font: "11px Georgia, serif" });
}
function drawLevelUpCards() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(6, 2, 5, 0.55)");
  nameTag(ctx, VIEW_W / 2, 72, "LEVEL " + xpSys.snapshot().level + "  -  CHOOSE AN UPGRADE", "#ffd166", { font: "bold 24px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 96, "PRESS 1 / 2 / 3 OR CLICK A CARD", "#d8bfa0", { font: "12px Georgia, serif" });
  drawLevelUpPortrait();
  const cards = combat.cards || [];
  const ptr = levelUpPointer();
  const frame = cardAnimFrame();
  cards.forEach((c, i) => {
    const r = levelCardRect(i), x = r.x, y = r.y, cw = r.w, ch = r.h;
    const isEvo = c.kind === "evolution";
    const hover = ptr.active && ptr.x >= x && ptr.x <= x + cw && ptr.y >= y && ptr.y <= y + ch;
    drawRect(ctx, x, y, cw, ch, isEvo ? "rgba(40, 9, 21, 0.97)" : "rgba(16, 6, 11, 0.96)");
    drawStrokeRect(ctx, x, y, cw, ch, { color: isEvo ? "#ffe27a" : (hover ? "#fff0b8" : "#8a6a2e"), width: isEvo ? 3 : 2 });
    if (isEvo) drawStrokeRect(ctx, x + 4, y + 4, cw - 8, ch - 8, { color: "#ff3a6a", width: 1.5 });
    const id = c.targetId || c.id;
    const info = CARD_INFO[id] || { name: String(c.name || id).toUpperCase(), icon: "gemGreen" };
    // Animated strip for this card (every Crimson weapon / passive / evolution / elixir card has one); static icon only if a strip failed to load.
    const art = IMG[CARD_ART[id]] || (c.kind === "fallback" ? IMG.cardElixir : null);
    const aw = cw - 16, ah = Math.round(aw * CARD_LAYOUT_ASPECT); // 224x168, same 4:3 frame aspect
    const ax = x + 8, ay = y + 8;
    drawRect(ctx, ax, ay, aw, ah, "#0c0307");
    if (art) { const cf = cardStripFrame(art); drawSpriteFrame(ctx, art, frame, cf.fw, cf.fh, ax + aw / 2, ay + ah / 2, { w: aw, h: ah }); }
    else {
      const icon = IMG[info.icon];
      if (icon) {
        const iw = icon.naturalWidth || icon.width, ih = icon.naturalHeight || icon.height;
        const sc = Math.min(120 / iw, 120 / ih);
        drawSprite(ctx, icon, ax + aw / 2, ay + ah / 2, { w: iw * sc, h: ih * sc });
      }
    }
    drawStrokeRect(ctx, ax - 1, ay - 1, aw + 2, ah + 2, { color: isEvo ? "#ffe27a" : (hover ? "#fff0b8" : "#c9a24a"), width: 2 });
    // key badge
    drawRect(ctx, x + 12, y + 12, 26, 22, isEvo ? "#6e1026" : "#360d1c");
    drawStrokeRect(ctx, x + 12, y + 12, 26, 22, { color: isEvo ? "#ffe27a" : "#c9a24a", width: 1.5 });
    nameTag(ctx, x + 25, y + 23, String(i + 1), "#ffe8b0", { font: "bold 13px Georgia, serif" });
    if (isEvo) {
      drawRect(ctx, x + cw - 132, y + 12, 120, 22, "#7a1228");
      drawStrokeRect(ctx, x + cw - 132, y + 12, 120, 22, { color: "#ffe27a", width: 1.5 });
      nameTag(ctx, x + cw - 72, y + 23, "EVOLUTION READY!", "#fff2b0", { font: "bold 10px Georgia, serif" });
    }
    nameTag(ctx, x + cw / 2, y + 206, info.name, isEvo ? "#fff0a8" : "#f2d49b", { font: "bold 15px Georgia, serif" });
    drawRect(ctx, x + 16, y + 222, cw - 32, 1, isEvo ? "rgba(255,220,110,0.65)" : "rgba(201,162,74,0.45)");
    nameTag(ctx, x + cw / 2, y + 246, cardText(c), "#e8c36a", { font: "11px Georgia, serif" });
    nameTag(ctx, x + cw / 2, y + 288, "PRESS " + (i + 1), "#ff8aa0", { font: "bold 12px Georgia, serif" });
  });
}

// ======================= ENFORCERS (2026-12-23) =======================
// Splaze: "Lets create a class of monsters called Enforcer, the role of the enforcer is to really enforce the systems of the game."
// An Enforcer is not just a bigger HP bar: each one checks that the player's build and movement are balanced, through attacks with a
// purpose. Every Enforcer is a registry entry (spawn rule, what it enforces, its Enemy Roles role, and per-attack commit hooks), so
// future Enforcers (e.g. a Healing Enforcer that checks attack speed) plug in by adding one ENFORCER_DEFS entry + one role.
const ENFORCER_PARAM = params.get("enforcer");
const MAX_ENFORCER_PITS = 6;          // persistent open pits are capped so the nave never fills with clutter; each stays open for the run
const PIT_DRAW_W = 150, PIT_DRAW_H = 142;
const PIT_OUTER_R = 72;               // outer cracked-stone lip of the drawn pit
const PIT_KILL_R = 34;                // inner pitch-black shaft: only stepping in here kills (grazing the cracked lip is safe)
const PIT_WALL_CLEAR = 58;            // pit centre must be this far from walls, so Crimson always has room to walk around it
const pits = [];                      // { x, y, killR, open, born }
const DOORWAY_ARCHES = stageMap.getDoorwayArches();
const DOORWAY_KEEP_CLEAR = 170;
let pitCollapsed = 0;
const enforcerState = {};             // id -> { spawned, defeated, spawnCount, defeatedCount, enemyId, nextLevel }
const CANTOR_SUPPRESS_SEC = 0.85;   // each hit on the Blood Cantor suppresses his healing for this long
const ARMOR_TAG_SEC = 1.4;        // how long a hurt Warden / Vow-Hunter keeps its small armor bar + tag
const GOLEM_EXPOSED_SEC = 2.0;      // Iron Golem armor stays down this long after his seismic-stomp commit

// Pit placement: open room floor only (never in a doorway / narrow chokepoint): the centre and a ring of samples around the pit
// must be walkable, and the Survivors Map SDF must leave wall clearance all round.
function pitSpotOk(x, y) {
  if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < PIT_WALL_CLEAR) return false;
  // Never stamp a pit in a doorway mouth: keep every arch clear so rooms stay connected.
  for (const d of DOORWAY_ARCHES) if (Math.hypot(x - d.x, y - d.y) < DOORWAY_KEEP_CLEAR) return false;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    for (const rr of [PIT_OUTER_R * 0.6, PIT_WALL_CLEAR + HERO_RADIUS]) {
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (!isWalkableAt(px, py)) return false;
    }
  }
  // Narrow passage test: count walkable directions across the pit; a doorway corridor has walls on two opposite sides.
  let blocked = 0;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (!isWalkableAt(x + Math.cos(a) * (PIT_OUTER_R + 40), y + Math.sin(a) * (PIT_OUTER_R + 40))) blocked++;
  }
  return blocked <= 2;
}
function choosePitSpot(x, y) {
  if (pitSpotOk(x, y)) return { x, y, moved: 0 };
  for (let ring = 20; ring <= 140; ring += 20) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + ring * 0.05;
      const px = x + Math.cos(a) * ring, py = y + Math.sin(a) * ring;
      if (pitSpotOk(px, py)) return { x: px, y: py, moved: ring };
    }
  }
  return null;
}
function placePit(x, y) {
  const spot = choosePitSpot(x, y);
  if (!spot) return null;
  // Do not stack pits on top of each other.
  for (const p of pits) if (p.open && Math.hypot(p.x - spot.x, p.y - spot.y) < PIT_KILL_R * 1.6) return p;
  const open = pits.filter((p) => p.open);
  if (open.length >= MAX_ENFORCER_PITS) { open[0].open = false; pitCollapsed++; }
  const pit = { x: spot.x, y: spot.y, killR: PIT_KILL_R, open: true, born: combat.time, moved: spot.moved };
  pits.push(pit);
  sparkBurst(pit.x, pit.y, 14, ["#6e6258", "#3a3330", "#a30f2c"], { speed: 150, life: 0.5 });
  ringFx(pit.x, pit.y, 12, PIT_OUTER_R, 0.35, "#7a1428", 3);
  return pit;
}
function fallIntoAbyss() {
  if (mode !== "play") return;
  hero.hp = 0;
  combat.deathCause = "abyss";
  mode = "over";
  sparkBurst(hero.x, hero.y - 10, 16, ["#3a0208", "#6e0b1e", "#1a0509"], { speed: 60, life: 0.6 });
}
function stepPits() {
  if (mode !== "play" || GOD || pits.length === 0) return;
  for (const p of pits) {
    if (!p.open) continue;
    // Crimson's feet point. A bottomless hole kills regardless of HP or i-frames.
    if (Math.hypot(hero.x - p.x, hero.y - p.y) < p.killR) { fallIntoAbyss(); return; }
  }
}

const ENFORCER_DEFS = Object.freeze({
  iron_golem: {
    id: "iron_golem",
    name: "IRON GOLEM",
    roleId: "enforcer_iron_golem",
    param: "1",
    spawnRule: { kind: "level", firstLevel: 10, repeatEvery: 5, skipLevels: [15, 20] },
    enforces: ["movement", "anti-melee"],
    spawnDist: [320, 420],
    banner: "ENFORCER: IRON GOLEM",
    bannerSub: "WATCH THE FLOOR & KEEP YOUR DISTANCE",
    defeatBanner: "IRON GOLEM DEFEATED",
    attacks: {
      "pit-pound": {
        enforces: "movement",
        cue: { text: "PIT POUND!", color: "#ffcf6a" },
        onCommit(e, ev) {
          combat.attackEvents.pitPound++;
          const sh = ev.shape;
          // Target lock is Crimson's body centre (hero.y - 24); put the pit under her feet.
          placePit(sh.x, sh.y + 24);
          const hx = hero.x, hy = hero.y - 20;
          if (Math.hypot(hx - sh.x, hy - sh.y) <= sh.radius + HERO_RADIUS * 0.5) hurtHero(ev.damage, e.x, e.y);
        },
      },
      "seismic-stomp": {
        enforces: "anti-melee",
        cue: { text: "STOMP!", color: "#ff4d6d" },
        onCommit(e, ev) {
          combat.attackEvents.stomp++;
          // Counter-play window: his armor drops for 2 s right after the stomp lands.
          e.exposedT = GOLEM_EXPOSED_SEC;
          sparkBurst(e.x, e.y - e.info.h * 0.5, 14, ["#ffb13c", "#ff7a2a", "#ffe08a"], { speed: 170, life: 0.5 });
          const sh = ev.shape;
          ringFx(sh.x, sh.y, 16, sh.radius, 0.4, "#c8102e", 5);
          ringFx(sh.x, sh.y, 8, sh.radius * 0.6, 0.3, "#ff7a8c", 3);
          sparkBurst(sh.x, sh.y, 16, ["#6e6258", "#3a3330", "#c8102e"], { speed: 200, life: 0.45 });
          const hx = hero.x, hy = hero.y - 20;
          const d = Math.hypot(hx - sh.x, hy - sh.y);
          if (d <= sh.radius + HERO_RADIUS * 0.5) {
            hurtHero(ev.damage, e.x, e.y);
            // Heavy knockback throws Crimson out of melee range.
            const nx = d > 0 ? (hx - sh.x) / d : 1, ny = d > 0 ? (hy - sh.y) / d : 0;
            const kb = stageMap.resolveCircleCollision(hero.x + nx * 90, hero.y + ny * 90, HERO_RADIUS);
            hero.x = kb.x; hero.y = kb.y; hero.vx = nx * 260; hero.vy = ny * 260;
          }
        },
      },
    },
    onDefeated(e) {
      banner(this.defeatBanner, 3.2, "THE PITS HE POUNDED STAY OPEN");
      for (let i = 0; i < 3; i++) dropGem(e.x + (E.rng() - 0.5) * 70, e.y + (E.rng() - 0.5) * 40, 6);
    },
  },
  blood_cantor: {
    id: "blood_cantor",
    name: "BLOOD CANTOR",
    roleId: "enforcer_blood_cantor",
    param: "2",
    spawnRule: { kind: "level", firstLevel: 15, once: true },
    enforces: ["attack-speed", "dps-uptime"],
    spawnDist: [320, 420],
    banner: "ENFORCER: BLOOD CANTOR",
    bannerSub: "KEEP HITTING HIM OR HE MENDS HIMSELF & HIS THRALLS",
    defeatBanner: "BLOOD CANTOR DEFEATED",
    attacks: {
      "mending-hymn": {
        enforces: "dps-uptime",
        cue: { text: "MENDING HYMN!", color: "#44e58a" },
        onCommit(e, ev) {
          combat.attackEvents.hymn++;
          const suppressed = e.suppressTimer > 0;
          const selfHeal = healEnemy(e, suppressed ? 4 : 18);
          let allies = 0, allyHealed = 0;
          for (const o of enemies) {
            if (o === e || o.dead || o.enforcer) continue;
            if (Math.hypot(o.x - e.x, o.y - e.y) > 175) continue;
            const h = healEnemy(o, suppressed ? 2 : 6);
            if (h > 0) { allies++; allyHealed += h; popup(o.x, o.y - o.info.h - 6, "+" + h + " HP", "#7cf29c"); }
          }
          if (selfHeal > 0) popup(e.x, e.y - e.info.h - 22, "+" + selfHeal + " HP", "#44e58a");
          sparkBurst(e.x, e.y - e.info.h * 0.5, 18, ["#44e58a", "#7cf29c", "#b9ffd6"], { speed: 150, life: 0.6 });
          ringFx(e.x, e.y, 16, 175, 0.45, "#44e58a", 3);
          combat.cantorHeals.push({ suppressed, selfHeal, allies, allyHealed });
          if (combat.cantorHeals.length > 20) combat.cantorHeals.shift();
        },
      },
      "chalice-siphon": {
        enforces: "attack-speed",
        cue: { text: "SIPHON!", color: "#ff5577" },
        onCommit(e, ev) {
          combat.attackEvents.siphon++;
          const sh = ev.shape;
          ringFx(sh.x, sh.y, 12, sh.radius, 0.35, "#ff5577", 4);
          const hx = hero.x, hy = hero.y - 20;
          if (Math.hypot(hx - sh.x, hy - sh.y) <= sh.radius + HERO_RADIUS * 0.5) {
            const before = hero.hp;
            hurtHero(ev.damage, e.x, e.y);
            if (hero.hp < before) {
              const drained = healEnemy(e, e.suppressTimer > 0 ? 3 : 14);
              combat.attackEvents.siphonHits++;
              sparkBurst(hx, hy, 10, ["#44e58a", "#7cf29c", "#ff5577"], { speed: 160, life: 0.45 });
              if (drained > 0) popup(e.x, e.y - e.info.h - 22, "+" + drained + " HP", "#44e58a");
              combat.lastSiphonDrain = drained;
            }
          }
        },
      },
    },
    onDefeated(e) {
      banner(this.defeatBanner, 3.2, "HIS HYMNS FALL SILENT");
      for (let i = 0; i < 2; i++) dropGem(e.x + (E.rng() - 0.5) * 70, e.y + (E.rng() - 0.5) * 40, 8);
    },
  },
});

// Heal an enemy through the Enemy Roles actor (no public heal API): restore the serialized state with a higher hp, capped at maxHp.
function healEnemy(e, amount) {
  if (!e || e.dead || !(amount > 0)) return 0;
  const a = e.actor;
  const before = a.hp, want = Math.min(a.maxHp, before + amount);
  if (want <= before) return 0;
  const st = a.serialize();
  st.s.hp = want;
  a.hydrate(st);
  e.hp = a.hp;
  return a.hp - before;
}
const ENFORCER_BY_ROLE = Object.freeze(Object.fromEntries(Object.values(ENFORCER_DEFS).map((d) => [d.roleId, d])));
for (const d of Object.values(ENFORCER_DEFS)) enforcerState[d.id] = { spawned: false, defeated: false, spawnCount: 0, defeatedCount: 0, enemyId: null, nextLevel: d.spawnRule.firstLevel };
function enforcerByParam(v) {
  const k = String(v);
  return Object.values(ENFORCER_DEFS).find((d) => d.id === k || d.param === k) || null;
}
function findEnforcerSpawn(def) {
  for (let tries = 0; tries < 24; tries++) {
    const a = E.rng() * Math.PI * 2;
    const dist = def.spawnDist[0] + E.rng() * (def.spawnDist[1] - def.spawnDist[0]);
    const x = hero.x + Math.cos(a) * dist, y = hero.y + Math.sin(a) * dist;
    if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < 44) continue;
    const rs = stageMap.resolveCircleCollision(x, y, 36);
    if (rs.collided || Math.hypot(rs.x - hero.x, rs.y - hero.y) < 300) continue;
    if (!isWalkableAt(rs.x, rs.y)) continue;
    // Keep Enforcers that arrive together from stacking on the same spot.
    if (enemies.some((o) => o.enforcer && !o.dead && Math.hypot(o.x - rs.x, o.y - rs.y) < 150)) continue;
    return rs;
  }
  // Fallback: Survivors Map wall-aware spawn bridge.
  for (let tries = 0; tries < 12; tries++) {
    const a = E.rng() * Math.PI * 2;
    const rs = stageMap.resolveSpawnPoint(hero.x + Math.cos(a) * 380, hero.y + Math.sin(a) * 380, { playerX: hero.x, playerY: hero.y, minClearance: 44, minPlayerDist: 300 });
    if (rs && rs.ok && isWalkableAt(rs.x, rs.y) && Math.hypot(rs.x - hero.x, rs.y - hero.y) >= 300) return rs;
  }
  return null;
}
function spawnEnforcer(id, opt) {
  const def = ENFORCER_DEFS[id];
  if (!def) return null;
  const st = enforcerState[id];
  const rs = findEnforcerSpawn(def);
  if (!rs) return null;
  const e = spawnEnemy(def.roleId, rs.x, rs.y, def.roleId);
  st.spawned = true; st.spawnCount++; st.enemyId = e.id;
  if (!(opt && opt.quiet)) banner(def.banner, 3.6, def.bannerSub);
  return e;
}
// Enforcer schedule (2026-12-25): Iron Golem at player Lv 10, then every 5 levels after 15 (Lv 20, 25, 30, 35...);
// Blood Cantor once at Lv 15 (moved up from Lv 20). Lv 15 belongs to the Blood Cantor, so the Iron Golem skips it.
// A one-time rule (once: true) sets nextLevel to Infinity after its single spawn. Every crossed threshold is consumed,
// so a jump across several levels still spawns each Enforcer that was due (repeat Iron Golems keep the +30% HP step).
// When several are due on the same level they spawn together under one combined banner.
function stepEnforcers(dt) {
  const lvl = xpSys.snapshot().level;
  const due = [];
  for (const def of Object.values(ENFORCER_DEFS)) {
    const st = enforcerState[def.id];
    if (def.spawnRule.kind !== "level") continue;
    const rule = def.spawnRule;
    while (lvl >= st.nextLevel) {
      if (!(rule.skipLevels && rule.skipLevels.includes(st.nextLevel))) due.push(def);
      st.nextLevel = rule.once || !(rule.repeatEvery > 0) ? Infinity : st.nextLevel + rule.repeatEvery;
    }
  }
  if (!due.length) return;
  const spawned = due.filter((def) => spawnEnforcer(def.id, { quiet: true }));
  if (!spawned.length) return;
  if (spawned.length === 1) banner(spawned[0].banner, 3.6, "LEVEL " + lvl + " - " + spawned[0].bannerSub);
  else banner("ENFORCERS: " + spawned.map((d) => d.name).join(" & "), 4.0, "LEVEL " + lvl + " - TWO ENFORCERS WALK THE NAVE");
}
function spawnEnforcerPreviews() {
  if (!ENFORCER_PARAM) return;
  const k = String(ENFORCER_PARAM).toLowerCase();
  let list = [];
  if (k === "both" || k === "all") list = Object.values(ENFORCER_DEFS);
  else list = k.split(",").map((x) => enforcerByParam(x.trim())).filter(Boolean);
  list = [...new Set(list)];
  const spawned = list.filter((def) => spawnEnforcer(def.id, { quiet: true }));
  if (spawned.length === 1) banner(spawned[0].banner, 3.6, spawned[0].bannerSub);
  else if (spawned.length > 1) banner("ENFORCERS: " + spawned.map((d) => d.name).join(" & "), 4.0, "TWO ENFORCERS WALK THE NAVE");
}
function resetEnforcers() {
  pits.length = 0; pitCollapsed = 0;
  for (const d of Object.values(ENFORCER_DEFS)) enforcerState[d.id] = { spawned: false, defeated: false, spawnCount: 0, defeatedCount: 0, enemyId: null, nextLevel: d.spawnRule.firstLevel };
  combat.deathCause = null;
}

function drawPits() {
  const img = IMG.abyssPit;
  for (const p of pits) {
    if (!p.open) {
      drawEllipseStroke(ctx, p.x, p.y, PIT_OUTER_R * 0.8, PIT_OUTER_R * 0.5, { color: "#2a2224", width: 2, alpha: 0.6 });
      continue;
    }
    // Pure raw pit sprite, centred on the pound point, drawn on the floor under every actor.
    if (img) drawDecal(ctx, img, p.x, p.y, PIT_DRAW_W, PIT_DRAW_H, 1);
    // Faint dark-crimson rim pulse for instant readability (a thin stroke, no neon ring).
    const pulse = 0.28 + 0.14 * Math.sin(tick / 14);
    drawEllipseStroke(ctx, p.x, p.y, PIT_OUTER_R - 2, (PIT_OUTER_R - 2) * 0.92, { color: "#6e0b1e", width: 1.5, alpha: pulse });
  }
}


// ======================= Simulation (fixed step) =======================
function step(dt) {
  tick++;
  music.update(mode, dt);
  stepCombatInput();
  if (mode === "pause" || mode === "levelup" || mode === "over" || mode === "simp" || mode === "victory") return;
  hero.px = hero.x; hero.py = hero.y;
  prevCamX = cam.x; prevCamY = cam.y;

  const stoned = combat.petrifyT > 0;
  const mx = stoned ? 0 : ((input.down("right") ? 1 : 0) - (input.down("left") ? 1 : 0));
  const my = stoned ? 0 : ((input.down("down") ? 1 : 0) - (input.down("up") ? 1 : 0));
  const dir = norm(mx, my);
  const simpSpeed = HERO_SPEED * (simpBuffActive("haste") ? SIMP_HASTE_MUL : 1);   // Simp companion HASTE: +25% move speed
  const tvx = dir.x * simpSpeed, tvy = dir.y * simpSpeed;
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
  if (combat.petrifyT <= 0) stepHeroAnim(dt);
  stepCombat(dt);
  stepSimps(dt);

  cam.follow(hero.x, hero.y - HERO_H * 0.35);
  cam.pan(dt, 0, 0);
}

// ======================= Render =======================
function inView(x0, y0, x1, y1, vx, vy, pad) {
  return !(x1 < vx - pad || x0 > vx + VIEW_W + pad || y1 < vy - pad || y0 > vy + VIEW_H + pad);
}

// Floor cache: the stone tiles + void cover are static, so they are baked into an offscreen canvas covering the view plus a
// 160 px margin, and each frame blits just the visible window (one drawSprite). Re-baked only when the camera nears the margin.
const FLOOR_PAD = 160;
let floorCache = null, floorCacheX = 0, floorCacheY = 0, floorBakes = 0;
hdCaches.push(() => { floorCache = null; });
function bakeFloorCache(vx, vy) {
  if (typeof document === "undefined") return;
  if (!floorCache) {
    floorCache = document.createElement("canvas");
    floorCache.width = Math.round((VIEW_W + FLOOR_PAD * 2) * HD); floorCache.height = Math.round((VIEW_H + FLOOR_PAD * 2) * HD);
  }
  const g = getCanvas2D(floorCache);
  const ox = Math.round(vx) - FLOOR_PAD, oy = Math.round(vy) - FLOOR_PAD;
  const lw = VIEW_W + FLOOR_PAD * 2, lh = VIEW_H + FLOOR_PAD * 2; // logical cache size; the backing store is HD x larger
  // Transparent clear: resetting the canvas width wipes the backing store to transparent (no engine transparent-clear helper exists),
  // so the parallax gold abyss drawn underneath shows through every non-walkable cell.
  floorCache.width = floorCache.width;
  withTransform(g, 0, 0, 0, floorCache.width / lw, floorCache.height / lh, () => {
    withTransform(g, -ox, -oy, 0, 1, 1, () => { drawFloorDirect(ox, oy, lw, lh, g); });
  });
  floorCacheX = ox; floorCacheY = oy; floorBakes++;
}
function drawFloorCached(vx, vy) {
  const rx = Math.round(vx), ry = Math.round(vy);
  const lw = VIEW_W + FLOOR_PAD * 2, lh = VIEW_H + FLOOR_PAD * 2;
  if (!floorCache || rx < floorCacheX || ry < floorCacheY || rx + VIEW_W > floorCacheX + lw || ry + VIEW_H > floorCacheY + lh) bakeFloorCache(vx, vy);
  if (!floorCache) return drawFloorDirect(vx, vy, VIEW_W, VIEW_H);
  drawSprite(ctx, floorCache, floorCacheX, floorCacheY, { anchorX: 0, anchorY: 0, w: lw, h: lh });
  return 1;
}

function drawFloorDirect(vx, vy, vw = VIEW_W, vh = VIEW_H, tc = ctx) {
  // Layer 1: ONLY the walkable stone sanctuary floor. Each walkable 40 px cell takes its matching piece of the seamless
  // 320 px stone tile (8 x 8 cells per repeat), so the tiling stays aligned in world coordinates. Non-walkable cells stay
  // transparent, letting the parallax gold hoard underneath show through as the abyss.
  let draws = 0;
  const tile = IMG.floorStoneA;
  const gx0 = Math.floor((vx - 2) / CS) - 1, gx1 = Math.floor((vx + vw + 2) / CS) + 1;
  const gy0 = Math.floor((vy - 2) / CS) - 1, gy1 = Math.floor((vy + vh + 2) / CS) + 1;
  let floorDrawn = 0;
  if (tile) {
    const tw = tile.naturalWidth || tile.width, th = tile.naturalHeight || tile.height;
    const per = Math.round(FLOOR_TILE / CS); // cells per tile repeat (8)
    const fw = tw / per, fh = th / per;
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        if (!floorCell(gx, gy)) continue;
        const cx = ((gx % per) + per) % per, cy = ((gy % per) + per) % per;
        drawSpriteFrame(tc, tile, cy * per + cx, fw, fh, gx * CS, gy * CS, { w: CS, h: CS, anchorX: 0, anchorY: 0, cols: per });
        draws++; floorDrawn++;
      }
    }
  }
  stats.floorCells = floorDrawn;
  // Carved stone underside drop-lip + soft drop shadow wherever a walkable cell meets the void.
  draws += drawAbyssEdges(gx0, gx1, gy0, gy1, tc);
  stats.voidCellsDrawn = 0;
  return draws;
}

// ======================= Gold treasure abyss under Scarlet Nave (2026-12-25) =======================
// v2 depth pass: high-altitude coin sea + sparse distant treasure landmarks, scrolling at 0.38x camera speed.
// Layer 0: seamless Grok Imagine hoard (coins, goblets, armor, crowns, swords) scrolling at 0.6x camera speed (parallax),
// Layer 0b: warm dark-amber depth haze, Layer 0c: deterministic coin glints + rising warm motes. All drawn BEFORE the
// cached stone floor (transparent outside walkable cells), so they only ever show in the abyss and inside open craters.
const ABYSS_PARALLAX = 0.22;          // v3: even deeper abyss (v2 was 0.38, v1 was 0.6)
const VAULT_TILE = 512;             // v3: dark vault flagstone repeat, small enough to read as far below
const HOARD_TILE = 760;             // v2: coin-sea repeat; coins are tiny, so the pit reads far below
const LEDGE_SOUTH_H = 24;          // south-facing vertical stone thickness (world px)
const LEDGE_SIDE_W = 9;            // east / west rim thickness
const LEDGE_NORTH_H = 6;           // north rim thickness
const abyssStats = { piles: 0, pileCells: 0, hoardDraws: 0, hoardTiles: 0, landmarks: 0, glints: 0, motes: 0, edgeDraws: 0, ledgeRuns: { south: 0, north: 0, west: 0, east: 0 } };

// Bake the big hoard + ledge sources once near their on-screen HD size so each frame is a cheap 1:1 blit.
function bakeAbyssArt() {
  if (typeof document === "undefined") return;
  const bake = (key, wWorld, hWorld) => {
    const src = HD_SRC[key] || IMG[key];
    if (!src) return;
    const w = Math.max(1, Math.round(wWorld * HD)), h = Math.max(1, Math.round(hWorld * HD));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = getCanvas2D(c);
    drawSprite(g, src, w / 2, h / 2, { w, h });
    IMG[key] = c;
  };
  bake("abyssCoinSea", HOARD_TILE, HOARD_TILE);
  bake("abyssVaultFloor", VAULT_TILE, VAULT_TILE);
  for (const k of PILE_KEYS) {
    const src = HD_SRC[k] || IMG[k];
    if (!src) continue;
    const iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    bake(k, LANDMARK_BAKE_H * iw / ih, LANDMARK_BAKE_H);
  }
  const ledge = HD_SRC.abyssStoneLedge || IMG.abyssStoneLedge;
  if (ledge) {
    const lw = ledge.naturalWidth || ledge.width, lh = ledge.naturalHeight || ledge.height;
    bake("abyssStoneLedge", 320, 320 * lh / lw);
  }
  floorCache = null;
}
hdCaches.push(() => { bakeAbyssArt(); });

// v3 treasure-room piles: deterministic, dense, organic piles of riches on the dark vault floor (hash01 only).
// Six cut varieties: three new pile props + the three v2 landmark heaps. All drawn BEFORE the depth haze.
const LANDMARK_KEYS = ["abyssLandmarkArmor", "abyssLandmarkChalices", "abyssLandmarkBlades"];
const PILE_KEYS = ["abyssPileCoinsLarge", "abyssPileChestHoard", "abyssPileCrownRelics", "abyssLandmarkArmor", "abyssLandmarkChalices", "abyssLandmarkBlades"];
const LANDMARK_BAKE_H = 200;        // largest on-screen pile height, baked once
const PILE_CELL = 168;             // jittered candidate grid in parallax space
function drawPileSprite(key, x, y, h, ang, flip, alpha) {
  const img = IMG[key];
  if (!img) return 0;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const w = h * iw / ih;
  withTransform(ctx, x, y, ang, flip, 1, () => {
    drawSprite(ctx, img, 0, 0, { w, h, alpha });
  });
  return 1;
}
function drawAbyssPiles(rx, ry, ox, oy) {
  let draws = 0, n = 0, cells = 0;
  const px0 = rx - ox, py0 = ry - oy;
  const cx0 = Math.floor(px0 / PILE_CELL) - 2, cx1 = Math.floor((px0 + VIEW_W) / PILE_CELL) + 2;
  const cy0 = Math.floor(py0 / PILE_CELL) - 2, cy1 = Math.floor((py0 + VIEW_H) / PILE_CELL) + 2;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      // ~14% of cells stay bare vault floor so the dark flagstones read clearly between clusters.
      if (hash01(cx, cy, 41) < 0.14) continue;
      const key = PILE_KEYS[Math.floor(hash01(cx, cy, 42) * PILE_KEYS.length) % PILE_KEYS.length];
      const hero = hash01(cx, cy, 43) > 0.86;          // occasional hero mound
      const h = hero ? 118 + hash01(cx, cy, 44) * 22 : 62 + hash01(cx, cy, 44) * 40; // ~0.45-0.85x of a hero mound
      const x = cx * PILE_CELL + (0.12 + 0.76 * hash01(cx, cy, 45)) * PILE_CELL + ox;
      const y = cy * PILE_CELL + (0.12 + 0.76 * hash01(cx, cy, 46)) * PILE_CELL + oy;
      if (x < rx - 220 || x > rx + VIEW_W + 220 || y < ry - 220 || y > ry + VIEW_H + 220) continue;
      const ang = (hash01(cx, cy, 47) - 0.5) * 1.2;
      const flip = hash01(cx, cy, 48) < 0.5 ? -1 : 1;
      // soft contact shade so each pile sits on the flagstones instead of floating
      draws += drawPileSprite(key, x, y, h, ang, flip, 1);
      n++; cells++;
      // clusters of 2-3 overlapping piles: "a ton of riches" without covering the floor
      const extra = hash01(cx, cy, 49);
      const sats = extra > 0.62 ? 2 : extra > 0.28 ? 1 : 0;
      for (let sIdx = 0; sIdx < sats; sIdx++) {
        const k2 = PILE_KEYS[Math.floor(hash01(cx, cy, 50 + sIdx) * PILE_KEYS.length) % PILE_KEYS.length];
        const a2 = hash01(cx, cy, 53 + sIdx) * Math.PI * 2;
        const d2 = h * (0.42 + 0.22 * hash01(cx, cy, 56 + sIdx));
        const h2 = h * (0.55 + 0.3 * hash01(cx, cy, 59 + sIdx));
        const ang2 = (hash01(cx, cy, 62 + sIdx) - 0.5) * 1.4;
        const flip2 = hash01(cx, cy, 65 + sIdx) < 0.5 ? -1 : 1;
        draws += drawPileSprite(k2, x + Math.cos(a2) * d2, y + Math.sin(a2) * d2 * 0.8, h2, ang2, flip2, 1);
        n++;
      }
    }
  }
  abyssStats.piles = n;
  abyssStats.pileCells = cells;
  abyssStats.landmarks = n;
  return draws;
}

function drawGoldAbyss(vx, vy) {
  const img = IMG.abyssVaultFloor || IMG.abyssCoinSea;
  let draws = 0, tiles = 0;
  const rx = Math.round(vx), ry = Math.round(vy);
  if (img) {
    // Drawn inside the world transform (screen = world - cam). Shifting the pattern by cam * (1 - 0.22) makes the vault
    // slide across the screen at 0.22x the floor's speed, so the treasure room reads as lying far below the sanctuary.
    const ox = rx * (1 - ABYSS_PARALLAX), oy = ry * (1 - ABYSS_PARALLAX);
    const T = VAULT_TILE;
    const x0 = Math.floor((rx - ox) / T) * T + ox, y0 = Math.floor((ry - oy) / T) * T + oy;
    for (let y = y0; y < ry + VIEW_H; y += T) {
      for (let x = x0; x < rx + VIEW_W; x += T) {
        drawSprite(ctx, img, x, y, { w: T, h: T, anchorX: 0, anchorY: 0 });
        tiles++;
      }
    }
    draws += tiles;
  } else {
    drawRect(ctx, rx, ry, VIEW_W, VIEW_H, VOID);
    draws++;
  }
  // Treasure piles sit on the vault floor BEFORE the depth haze, so they inherit the same atmospheric depth.
  if (img) draws += drawAbyssPiles(rx, ry, ox0(rx), oy0(ry));
  // v3: dark chasm haze tuned so the stone vault stays readable as floor while the gold piles still gleam warmly.
  drawRect(ctx, rx, ry, VIEW_W, VIEW_H, "#120905", 0.16);
  drawRect(ctx, rx, ry, VIEW_W, VIEW_H, "#070403", 0.06);
  draws += 2;
  draws += drawAbyssGlints(rx, ry, ox0(rx), oy0(ry));
  abyssStats.hoardDraws = draws;
  abyssStats.hoardTiles = tiles;
  return draws;
}
function ox0(rx) { return rx * (1 - ABYSS_PARALLAX); }
function oy0(ry) { return ry * (1 - ABYSS_PARALLAX); }

// Deterministic glints and motes, anchored to the parallax hoard and driven by the sim clock (combat.time).
const GLINT_CELL = 150, MOTE_CELL = 230; // v2: sparser, smaller, distant
function drawAbyssGlints(rx, ry, ox, oy) {
  const t = combat.time;
  let draws = 0, glints = 0, motes = 0;
  // Parallax-space view origin
  const px0 = rx - ox, py0 = ry - oy;
  const cx0 = Math.floor(px0 / GLINT_CELL) - 1, cx1 = Math.floor((px0 + VIEW_W) / GLINT_CELL) + 1;
  const cy0 = Math.floor(py0 / GLINT_CELL) - 1, cy1 = Math.floor((py0 + VIEW_H) / GLINT_CELL) + 1;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      if (hash01(cx, cy, 11) < 0.6) continue; // only some cells carry a glint
      const gx = cx * GLINT_CELL + hash01(cx, cy, 12) * GLINT_CELL + ox;
      const gy = cy * GLINT_CELL + hash01(cx, cy, 13) * GLINT_CELL + oy;
      const phase = hash01(cx, cy, 14) * Math.PI * 2;
      const speed = 1.1 + hash01(cx, cy, 15) * 1.3;
      const tw = Math.sin(t * speed + phase);
      const a = Math.max(0, tw) ** 3 * 0.6;
      if (a < 0.04) continue;
      const s = 1.2 + 1.2 * a;
      drawRect(ctx, gx - s, gy - 0.4, s * 2, 0.8, "#ffe6a0", a);
      drawRect(ctx, gx - 0.4, gy - s, 0.8, s * 2, "#fff3c8", a);
      draws += 2; glints++;
    }
  }
  const mx0 = Math.floor(px0 / MOTE_CELL) - 1, mx1 = Math.floor((px0 + VIEW_W) / MOTE_CELL) + 1;
  const my0 = Math.floor(py0 / MOTE_CELL) - 1, my1 = Math.floor((py0 + VIEW_H) / MOTE_CELL) + 1;
  for (let cy = my0; cy <= my1; cy++) {
    for (let cx = mx0; cx <= mx1; cx++) {
      const bx = cx * MOTE_CELL + hash01(cx, cy, 21) * MOTE_CELL;
      const by = cy * MOTE_CELL + hash01(cx, cy, 22) * MOTE_CELL;
      const rise = (t * (6 + hash01(cx, cy, 23) * 6) + hash01(cx, cy, 24) * MOTE_CELL) % MOTE_CELL;
      const sway = Math.sin(t * 0.7 + hash01(cx, cy, 25) * 6.28) * 5;
      const x = bx + sway + ox, y = by - rise + oy;
      if (x < rx - 4 || x > rx + VIEW_W + 4 || y < ry - 4 || y > ry + VIEW_H + 4) continue;
      const a = 0.10 + 0.09 * (0.5 + 0.5 * Math.sin(t * 1.3 + hash01(cx, cy, 26) * 6.28));
      drawRect(ctx, x, y, 1.3, 1.3, "#f2c46a", a);
      draws++; motes++;
    }
  }
  abyssStats.glints = glints;
  abyssStats.motes = motes;
  return draws;
}

// Edge lips are baked into floorCache with the stone floor. Runs of consecutive edge cells merge into one strip.
function drawLedgeStrip(tc, x, y, w, h, flipY) {
  const img = IMG.abyssStoneLedge;
  if (!img || w <= 0 || h <= 0) return 0;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  // Repeat the ledge texture horizontally at its natural aspect for the drawn height.
  const segW = Math.max(8, h * iw / ih * (flipY ? 1 : 1));
  let n = 0;
  const period = 320; // ledge baked 320 world px wide
  for (let sx = x; sx < x + w - 0.01; sx += period) {
    const sw = Math.min(period, x + w - sx);
    const srcW = iw * sw / period;
    drawSpriteFrame(tc, img, 0, srcW, ih, sx, flipY ? y + h : y, { w: sw, h, anchorX: 0, anchorY: flipY ? 1 : 0, scaleY: flipY ? -1 : 1 });
    n++;
  }
  return n;
}

function drawAbyssEdges(gx0, gx1, gy0, gy1, tc) {
  let draws = 0;
  const runs = { south: 0, north: 0, west: 0, east: 0 };
  // South-facing edges: walkable cell with void below. Shadow first (under the lip), then the carved stone face.
  for (let gy = gy0; gy <= gy1; gy++) {
    let rs = -1;
    for (let gx = gx0; gx <= gx1 + 1; gx++) {
      const edge = gx <= gx1 && floorCell(gx, gy) && !floorCell(gx, gy + 1);
      if (edge && rs < 0) rs = gx;
      if (!edge && rs >= 0) {
        const x = rs * CS, w = (gx - rs) * CS, y = (gy + 1) * CS;
        // v2: long recessed drop shadow fading down into the pit (sheer drop).
        const sy0 = y + LEDGE_SOUTH_H;
        // Bands abut exactly (height == step) so semi-transparent overlaps cannot print horizontal seam lines.
        for (let i = 0; i < 12; i++) { drawRect(tc, x - 2, sy0 + i * 8, w + 4, 8, "#030101", 0.66 * (1 - i / 12) ** 1.5); draws++; }
        drawRect(tc, x - 1, sy0 - 1, w + 2, 1, "#020101", 0.55);
        draws += 1 + drawLedgeStrip(tc, x, y, w, LEDGE_SOUTH_H, false);
        runs.south++; rs = -1;
      }
    }
  }
  // North-facing edges: thin rim above the floor edge.
  for (let gy = gy0; gy <= gy1; gy++) {
    let rs = -1;
    for (let gx = gx0; gx <= gx1 + 1; gx++) {
      const edge = gx <= gx1 && floorCell(gx, gy) && !floorCell(gx, gy - 1);
      if (edge && rs < 0) rs = gx;
      if (!edge && rs >= 0) {
        const x = rs * CS, w = (gx - rs) * CS, y = gy * CS - LEDGE_NORTH_H;
        for (let i = 0; i < 5; i++) { drawRect(tc, x, y - (i + 1) * 6, w, 6, "#040201", 0.42 * (1 - i / 5) ** 1.3); draws++; }
        draws += 1 + drawLedgeStrip(tc, x, y, w, LEDGE_NORTH_H, true);
        runs.north++; rs = -1;
      }
    }
  }
  // West / east edges: thin vertical stone rims.
  for (let gx = gx0; gx <= gx1; gx++) {
    for (const side of ["west", "east"]) {
      let rs = -1;
      for (let gy = gy0; gy <= gy1 + 1; gy++) {
        const edge = gy <= gy1 && floorCell(gx, gy) && !floorCell(side === "west" ? gx - 1 : gx + 1, gy);
        if (edge && rs < 0) rs = gy;
        if (!edge && rs >= 0) {
          const y = rs * CS, h = (gy - rs) * CS;
          if (side === "west") {
            const x = gx * CS - LEDGE_SIDE_W;
            for (let i = 0; i < 6; i++) { drawRect(tc, x - (i + 1) * 6, y, 6, h, "#040201", 0.46 * (1 - i / 6) ** 1.3); draws++; }
            draws += 1 + drawSideLedge(tc, x, y, LEDGE_SIDE_W, h);
          } else {
            const x = (gx + 1) * CS;
            for (let i = 0; i < 6; i++) { drawRect(tc, x + LEDGE_SIDE_W + i * 6, y, 6, h, "#040201", 0.46 * (1 - i / 6) ** 1.3); draws++; }
            draws += 1 + drawSideLedge(tc, x, y, LEDGE_SIDE_W, h);
          }
          runs[side]++; rs = -1;
        }
      }
    }
  }
  abyssStats.edgeDraws = draws;
  abyssStats.ledgeRuns = runs;
  return draws;
}

// Side rim: the ledge texture turned on its side (lip facing outward), repeated vertically.
function drawSideLedge(tc, x, y, w, h) {
  const img = IMG.abyssStoneLedge;
  if (!img || w <= 0 || h <= 0) return 0;
  let n = 0;
  const period = 320;
  for (let sy = y; sy < y + h - 0.01; sy += period) {
    const sh = Math.min(period, y + h - sy);
    // Rotate 90 degrees: draw the strip centred so its length runs vertically.
    withTransform(tc, x + w / 2, sy + sh / 2, Math.PI / 2, 1, 1, () => {
      drawSprite(tc, img, 0, 0, { w: sh, h: w });
    });
    n++;
  }
  return n;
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

// ======================= Crimson combo animation (?v=crimsonanim2, 2026-12-25) =======================
// Grok Imagine Idle (12 frames, ping-pong) and Run (12 frames, seamless loop) strips, 478x422 cells, feet planted on a
// shared bottom anchor (y=1252). Layered with the engine's sprite-mesh swing follow-through (each Crimson Cleave) and
// hit recoil (each hurtHero). Pure raw sprites: no tint, flash, outline or wash.
const HERO_STRIP_FRAMES = 12;
const HERO_CELL_W = 478, HERO_CELL_H = 422;   // shipped cells (full-res 1434x1265 master downscaled; Sprite Maker decode limit 8192 px)
const HERO_STRIP_FOOT_Y = 1252 * 422 / 1265; // lowest opaque foot pixel inside a cell
const HERO_STRIP_BODY_H = 1232 * 422 / 1265; // idle content height (top 21 .. feet 1252 at full res), matched to hero.png's body
const HERO_PNG_BODY_FRAC = 1011 / 1024;  // hero.png content height / image height
const HERO_RUN_STRIDE_PX = 150;          // world px travelled per full run cycle at base speed
const HERO_IDLE_FPS = 9;
const HERO_SWING_DUR = 0.9, HERO_RECOIL_DUR = 0.6;
const heroAnim = {
  idleT: 0, runPhase: 0, clip: "idle", frame: 0,
  swingT: -1, swingDir: 1, recoilT: -1, recoilDir: 1, swordT: -1, swordAngle: 0, flip: 1, swordSwings: 0,
  swings: 0, recoils: 0, mesh: null, lastMesh: "none", lastDrawn: 0,
};
function heroStripReady() { return !!(IMG.heroIdle && IMG.heroRun); }
function heroIdleFrame() {
  const n = HERO_STRIP_FRAMES, span = (n - 1) * 2;
  const k = Math.floor(heroAnim.idleT * HERO_IDLE_FPS) % span;
  return k < n ? k : span - k;
}
function heroRunFrame() {
  const p = heroAnim.runPhase - Math.floor(heroAnim.runPhase);
  return Math.min(HERO_STRIP_FRAMES - 1, Math.floor(p * HERO_STRIP_FRAMES));
}
function stepHeroAnim(dt) {
  heroAnim.idleT += dt;
  if (hero.moving) {
    // Stride phase follows actual distance travelled, so Haste / Simp Haste visibly speeds the stride up.
    const dist = Math.hypot(hero.x - hero.px, hero.y - hero.py);
    heroAnim.runPhase += dist / HERO_RUN_STRIDE_PX;
  }
  if (heroAnim.swingT >= 0) { heroAnim.swingT += dt; if (heroAnim.swingT > HERO_SWING_DUR) heroAnim.swingT = -1; }
  if (heroAnim.recoilT >= 0) { heroAnim.recoilT += dt; if (heroAnim.recoilT > HERO_RECOIL_DUR) heroAnim.recoilT = -1; }
  if (heroAnim.swordT >= 0) { heroAnim.swordT += dt; if (heroAnim.swordT > HERO_SWORD_DUR) { heroAnim.swordT = -1; heroAnim.swordAngle = 0; } }
}
function triggerHeroSwing(dirX) {
  heroAnim.swingT = 0; heroAnim.swingDir = dirX < 0 ? -1 : 1; heroAnim.swings++;
  heroAnim.swordT = 0; heroAnim.swordSwings++;
}
function triggerHeroRecoil(dirX) {
  heroAnim.recoilT = 0; heroAnim.recoilDir = dirX < 0 ? -1 : 1; heroAnim.recoils++;
}


// ======================= Crimson up-down sword swing (?v=crimsonanim2, 2026-12-25) =======================
// Splaze: "make sure she faces left when running left and right when running right. Also can the sword swing up down
// when it attacks, a simple swing". Crimson's own crimson greatsword was cut out of every Idle/Run frame (body strips +
// sword strips, same 478x422 cells). At rest the sword stays part of the original strip frame; on every Crimson Cleave
// the body strip (sword removed) is drawn and her cut sword pivots at her grip: rest -> raised overhead -> brisk
// downward chop -> back to rest over HERO_SWORD_DUR seconds. Pure raw sprites via drawSpriteFrame; no tint/flash/outline.
const HERO_SWORD_DUR = 0.26;
const HERO_SWORD_RAISED = 160 * Math.PI / 180;   // canvas angle (clockwise +): tip straight up, left-facing local space
const HERO_SWORD_LOW = -52 * Math.PI / 180;      // tip down in front, past the resting down-left carry
// Hand socket per frame, cell px: the grip-end pixel of each cut sword that rests in her gloved fist. These are the
// rest-pose socket points; the engine moves them with the deformed body mesh.
// (?v=crimsonsockets1, 2026-12-26) The sword is a socketed child sprite. Sprite Mesh Deformer v1.1 sampleMeshSocket()
// reads where that hand point landed on the deformed body mesh (swing follow-through / hit recoil), and Sprite System
// v2.8 resolveSocket() + drawSocketedChildFrame() place the sword frame's own hilt anchor on that sampled socket, with
// the overhead-to-downward swing angle added on top of the socket transform. This replaces the manual hilt-pivot
// placement and the old hand-written mesh-displacement formula.
const HERO_HAND_SOCKET = {
  idle: [[186, 180], [185, 181], [186, 181], [185, 182], [185, 182], [184, 182], [185, 182], [184, 181], [182, 180], [182, 180], [182, 180], [185, 179]],
  run: [[215, 173], [216, 166], [215, 180], [222, 179], [224, 180], [227, 177], [226, 172], [225, 168], [210, 181], [210, 185], [214, 186], [213, 176]],
};
function heroSwordEase(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }
function heroSwordAngle(t) {
  if (!(t >= 0) || t >= HERO_SWORD_DUR) return 0;
  const u = t / HERO_SWORD_DUR;
  if (u < 0.24) return HERO_SWORD_RAISED * heroSwordEase(u / 0.24);
  if (u < 0.62) return HERO_SWORD_RAISED + (HERO_SWORD_LOW - HERO_SWORD_RAISED) * heroSwordEase((u - 0.24) / 0.38);
  return HERO_SWORD_LOW * (1 - heroSwordEase((u - 0.62) / 0.38));
}
function drawHeroSword(running, frame, dw, dh, topLocal, angle, alpha) {
  const img = running ? IMG.heroRunSword : IMG.heroIdleSword;
  const mesh = heroAnim.mesh;
  if (!img || !mesh) return;
  const table = HERO_HAND_SOCKET[running ? "run" : "idle"];
  const hand = table[frame] || table[0];
  const u = hand[0] / HERO_CELL_W, v = hand[1] / HERO_CELL_H;
  // Same dest rect the body mesh is drawn into. This runs inside the hero-local withTransform, whose scaleX = flip
  // mirrors body and sword together for a right-facing Crimson, so the socket is sampled unmirrored (flipX false) and
  // the outer mirror carries it to the right-facing side. tangentAxis "v" follows the body's vertical lean.
  const bodyRect = { x: -dw / 2, y: topLocal, w: dw, h: dh };
  const flipX = false;
  const meshSample = sampleMeshSocket(mesh, u, v, bodyRect, { flipX, tangentAxis: "v" });
  // Parent = the body rect, anchored at its centre (anchor 0.5), carrying the sampled hand socket.
  const parent = {
    x: bodyRect.x + dw / 2, y: bodyRect.y + dh / 2, w: dw, h: dh,
    anchorX: 0.5, anchorY: 0.5, angle: 0, flipX, meshSample,
  };
  // The swing angle rides on the socket, on top of the mesh tangent the socket inherits.
  const socket = { u, v, angle };
  // Child anchor = the sword's own hilt pixel, so the hilt sits on the resolved hand socket at every swing angle.
  // inheritScale false: the sword keeps its painted size; the socket supplies position, mirror and angle only.
  const childOpts = { w: dw, h: dh, anchorX: u, anchorY: v, alpha };
  const resolved = resolveSocket(parent, socket);
  const sword = drawSocketedChildFrame(ctx, img, frame, HERO_CELL_W, HERO_CELL_H, parent, socket, childOpts);
  heroAnim.swordAngle = angle;
  heroAnim.swordSocket = resolved.visible ? { x: resolved.x, y: resolved.y, angle: resolved.angle, drawn: !!(sword && sword.drawn) } : null;
}

function drawHero(hx, hy) {
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, hx, hy + 2, HERO_H * 0.62, HERO_H * 0.24, 0.5);
  const blink = combat.heroIframe > 0 && Math.floor(combat.heroIframe * 14) % 2 === 1 ? 0.55 : 1;
  if (!heroStripReady()) {
    const img = IMG.hero;
    if (!img) return;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const bob = hero.moving ? bobOffset(hero.walkT, 11, 2.2) : bobOffset(tick / 60, 2.2, 0.8);
    const w = HERO_H * iw / ih;
    // Pure raw sprite: no tint, no flash, no rim.
    const hurt = combat.heroHurtT > 0 ? combat.heroHurtT / 0.18 : 0;
    drawSprite(ctx, img, hx, hy - Math.abs(bob), { w: w * (1 + 0.08 * hurt), h: HERO_H * (1 - 0.07 * hurt), anchorY: 1, flipX: hero.facing > 0, alpha: blink });
    return;
  }
  const running = !!hero.moving;
  const sheet = running ? IMG.heroRun : IMG.heroIdle;
  const frame = running ? heroRunFrame() : heroIdleFrame();
  heroAnim.clip = running ? "run" : "idle";
  heroAnim.frame = frame;
  // Scale so the idle body matches the old hero.png body height at HERO_H; feet sit where hero.png's feet sat.
  const dh = HERO_H * HERO_PNG_BODY_FRAC * HERO_CELL_H / HERO_STRIP_BODY_H;
  const dw = dh * HERO_CELL_W / HERO_CELL_H;
  const footBelow = HERO_H * (1 - 4 / 1024);
  const bottom = hy + (HERO_CELL_H - HERO_STRIP_FOOT_Y) * dh / HERO_CELL_H - (HERO_H - footBelow);
  const top = bottom - dh;
  if (!heroAnim.mesh) heroAnim.mesh = createMeshGrid(MESH_PRESETS.hero.cols, MESH_PRESETS.hero.rows);
  const mesh = heroAnim.mesh;
  mesh.source = { sx: frame * HERO_CELL_W, sy: 0, sw: HERO_CELL_W, sh: HERO_CELL_H };
  resetMesh(mesh);
  // Recoil wins over a swing while both are active (a hit interrupts the follow-through).
  // The pose itself is applied below, after the facing mirror is known.
  heroAnim.lastMesh = heroAnim.recoilT >= 0 ? "hitRecoil" : heroAnim.swingT >= 0 ? "swingFollowThrough" : "none";
  // Both strips are drawn facing LEFT (sword, head and stride point left; hair/cape trail right), so mirror only when
  // she faces RIGHT. Idle and Run share this rule, so stopping never flips her.
  const flip = hero.facing > 0 ? -1 : 1;
  // Mesh leans are authored in local (unflipped) space; convert the world-space direction through the mirror.
  if (heroAnim.recoilT >= 0) applyHitRecoil(mesh, { dirX: heroAnim.recoilDir * flip, intensity: 1, phase: heroAnim.recoilT, anchorY: 1 });
  else if (heroAnim.swingT >= 0) applySwingFollowThrough(mesh, { dirX: heroAnim.swingDir * flip, intensity: 1, phase: heroAnim.swingT, anchorY: 1 });
  heroAnim.flip = flip;
  const swinging = heroAnim.swordT >= 0 && !!(running ? IMG.heroRunBody && IMG.heroRunSword : IMG.heroIdleBody && IMG.heroIdleSword);
  const bodySheet = swinging ? (running ? IMG.heroRunBody : IMG.heroIdleBody) : sheet;
  // Draw in hero-local space so a right-facing flip mirrors the mesh pose together with the sprite and sword.
  withTransform(ctx, hx, hy, 0, flip, 1, () => {
    const st = drawDeformedSprite(ctx, bodySheet, mesh, { x: -dw / 2, y: top - hy, w: dw, h: dh }, { alpha: blink, uvInsetPx: 1, clampUV: true });
    heroAnim.lastDrawn = st && st.drawn ? st.drawn : 0;
    if (swinging) drawHeroSword(running, frame, dw, dh, top - hy, heroSwordAngle(heroAnim.swordT), blink);
  });
  if (combat.petrifyT > 0) {
    const frac = clamp(combat.petrifyT / GORGON_PETRIFY_SEC, 0, 1);
    drawEllipseStroke(ctx, hx, hy - 2, 34, 15, { color: "#cfd4dc", width: 3.5, alpha: 0.92 });
    drawEllipseStroke(ctx, hx, hy - HERO_H * 0.48, 30, 44, { color: "#9aa0a8", width: 3, alpha: 0.85 });
    drawArcStroke(ctx, hx, hy - HERO_H * 0.48, 42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, { color: "#e8ecf2", width: 4, alpha: 0.95 });
    nameTag(ctx, hx, hy - HERO_H - 18, "PETRIFIED " + combat.petrifyT.toFixed(1) + "s", "#e8ecf2", { font: "bold 12px Georgia, serif" });
  }
}

// ======================= Minimap (top-right): Survivors Map v1.4 drawMinimap =======================
const MM_W = 176, MM_H = Math.round((MM_W * ROWS) / COLS);
const MM_X = VIEW_W - MM_W - 14, MM_Y = 14;
// The static minimap (frame + every stage cell + POI markers) is baked ONCE with the engine's drawMinimap into an
// offscreen canvas; each frame draws that one cached image, then Crimson's live dot. Keeps the minimap near zero cost.
const MM_PAD = 4;
let minimapCache = null;
hdCaches.push(() => bakeMinimap());
function bakeMinimap() {
  if (typeof document === "undefined") return;
  const c = document.createElement("canvas");
  c.width = Math.round((MM_W + MM_PAD * 2) * HD); c.height = Math.round((MM_H + MM_PAD * 2) * HD);
  const g = getCanvas2D(c);
  withTransform(g, 0, 0, 0, c.width / (MM_W + MM_PAD * 2), c.height / (MM_H + MM_PAD * 2), () => {
    stageMap.drawMinimap(g, { x: MM_PAD, y: MM_PAD, w: MM_W, h: MM_H, revealAll: true });
  });
  minimapCache = c;
}
function drawMinimapHud(hx, hy) {
  if (minimapCache) drawSprite(ctx, minimapCache, MM_X - MM_PAD, MM_Y - MM_PAD, { anchorX: 0, anchorY: 0, w: MM_W + MM_PAD * 2, h: MM_H + MM_PAD * 2 });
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

const popupScreen = [];
function drawPitDots() {
  for (const p of pits) {
    if (!p.open) continue;
    const dx = MM_X + (p.x / MAP_W) * MM_W, dy = MM_Y + (p.y / MAP_H) * MM_H;
    drawRect(ctx, dx - 2.5, dy - 2.5, 5, 5, "#3a0208");
    drawStrokeRect(ctx, dx - 2.5, dy - 2.5, 5, 5, { color: "#a30f2c", width: 1 });
  }
}
function drawEnemyDots() {
  // Cheap minimap enemy dots drawn over the cached minimap bitmap (never a per-frame drawMinimap call).
  for (const e of enemies) {
    if (e.dead) continue;
    const dx = MM_X + (e.x / MAP_W) * MM_W, dy = MM_Y + (e.y / MAP_H) * MM_H;
    if (e.enforcer) {
      // Enforcers read distinctly: Iron Golem is a steel square, Blood Cantor an emerald diamond.
      if (e.enforcer.id === "blood_cantor") {
        drawRect(ctx, dx - 3, dy - 3, 6, 6, "#44e58a");
        drawStrokeRect(ctx, dx - 4.5, dy - 4.5, 9, 9, { color: "#b9ffd6", width: 1 });
      } else drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, "#d8d8e0");
      continue;
    }
    const sz = e.isBoss ? 5 : 3;
    drawRect(ctx, dx - sz / 2, dy - sz / 2, sz, sz, e.isBoss ? "#ffb13c" : "#c8102e");
  }
}

function render(alpha) {
  cardRenderCount++; // render-only animation clock for the bouncy level-up art
  const a = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1;
  const hx = lerp(hero.px, hero.x, a), hy = lerp(hero.py, hero.y, a);
  const cx = lerp(prevCamX, cam.x, a), cy = lerp(prevCamY, cam.y, a);
  const vx = cx - VIEW_W / 2, vy = cy - VIEW_H / 2;

  if (!hdSized) applyHdScale(true);
  if (hdDirty) rebakeHdCaches();
  clearFrame(ctx, VIEW_W, VIEW_H, VOID); // resets the transform to identity
  let draws = 0;
  withTransform(ctx, 0, 0, 0, HD, HD, () => {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, VOID); // full backing clear at HD (clearFrame only covers the 1x corner)
  withTransform(ctx, -Math.round(vx), -Math.round(vy), 0, 1, 1, () => {
    draws += drawGoldAbyss(vx, vy);
    draws += drawFloorCached(vx, vy);
    drawGroundFx();
    drawSpikeTraps();
    drawDartSightlines();
    drawTelegraphLayer();
    drawWaves();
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
    for (const tr of dartTraps) {
      if (!inView(tr.x - 80, tr.y - DART_EMITTER_H - 20, tr.x + 80, tr.y + 20, vx, vy, 60)) continue;
      items.push({ kind: "dartEmitter", tr, sy: tr.y });
    }
    items.push({ kind: "hero", sy: hy });
    drawCaptiveSimps(vx, vy);
    if (simpState.ally && inView(simpState.ally.x - 80, simpState.ally.y - SIMP_ALLY_H - 20, simpState.ally.x + 80, simpState.ally.y + 20, vx, vy, 60)) {
      items.push({ kind: "simpAlly", sy: simpState.ally.y, ax: lerp(simpState.ally.px, simpState.ally.x, a), ay: lerp(simpState.ally.py, simpState.ally.y, a) });
    }
    for (const e of enemies) {
      if (!inView(e.x - 80, e.y - e.info.h - 20, e.x + 80, e.y + 20, vx, vy, 60)) continue;
      items.push({ kind: "enemy", e, ex: lerp(e.px, e.x, a), ey: lerp(e.py, e.y, a), sy: e.y });
    }
    for (const it of sortByY(items, (d) => d.sy)) {
      if (it.kind === "rope") drawRope(it.r);
      else if (it.kind === "post") drawPost(it.p);
      else if (it.kind === "dartEmitter") drawDartEmitter(it.tr);
      else if (it.kind === "enemy") drawEnemy(it.e, it.ex, it.ey);
      else if (it.kind === "simpAlly") drawSimpAlly(it, it.ax, it.ay);
      else { drawSigils(true); drawHero(hx, hy); drawSigils(false); }
      draws++;
    }
    for (const s of slashes) drawSlashFx(s, a);
    drawBoltList();
    drawTrapDarts();
    drawFxLite();
  });
  drawPopups(ctx, popupScreen, { font: "bold 14px Georgia, serif", stroke: "#1a0509", rise: 34 });
  popupScreen.length = 0;
  for (const p of popups) popupScreen.push({ x: p.x - Math.round(vx), y: p.y - Math.round(vy), text: p.text, color: p.color, t: p.t });
  drawMinimapHud(hx, hy);
  drawPitDots();
  drawEnemyDots();
  drawSimpDots();
  drawCombatHud();
  if (mode !== "over") drawSimpHud();
  drawMusicButton();
  if (mode === "levelup") drawLevelUpCards();
  else if (mode === "pause") drawOverlayPanel("PAUSED", ["PRESS P OR ESC TO RESUME"], "#ffd166");
  else if (mode === "over") drawDeathChoice();
  else if (mode === "victory") drawVictoryOverlay();
  else if (mode === "simp") drawSimpChoice();
  }); // end HD transform
  stats.frames++;
  stats.drawCount = draws;
}


// ======================= SCARLET NAVE TRAPS (2026-12-25): looped spike grates + gargoyle dart emitters =======================
// Deterministic: every phase is a pure function of the sim clock combat.time plus a fixed per-trap phase offset (no RNG, no wall clock).
// Spike grate loop 4.0 s: idle 2.0 -> warn 0.9 -> active 0.7 -> retract 0.4. Dart emitter loop 4.0 s: idle 2.6 -> warn 0.8 -> fire 0.6.
// Both trap kinds hurt enemies (through hurtEnemy, so ROLE_ARMOR / poise / STAGGER apply) and Crimson (through hurtHero, so i-frames and god=1 apply).
const SPIKE_IDLE = 2.0, SPIKE_WARN = 0.9, SPIKE_ACTIVE = 0.7, SPIKE_RETRACT = 0.4;
const SPIKE_LOOP = SPIKE_IDLE + SPIKE_WARN + SPIKE_ACTIVE + SPIKE_RETRACT;
const SPIKE_TICK = 0.35;             // re-hit interval while standing inside an active grate
const SPIKE_ENEMY_DMG = 10, SPIKE_ENEMY_POISE = 4, SPIKE_HERO_DMG = 12;
const SPIKE_W = 124;                 // drawn grate width (world px); height follows the sprite aspect
const SPIKE_HIT_RX = 46, SPIKE_HIT_RY = 36;   // damaging footprint inside the stone frame
const DART_IDLE = 2.6, DART_WARN = 0.8, DART_FIRE = 0.6;
const DART_LOOP = DART_IDLE + DART_WARN + DART_FIRE;
const DART_SPEED = 300;              // world px / s, dodgeable (Crimson runs at 230)
const DART_VOLLEY_GAP = 0.22;        // second dart of a 2-dart volley leaves this long after the first
const DART_ENEMY_DMG = 12, DART_ENEMY_POISE = 3, DART_HERO_DMG = 10, DART_PIERCE = 2;
const DART_R = 7;
const DART_EMITTER_H = 112;          // drawn pedestal height (world px)
const TRAP_SPAWN_CLEAR = 170;        // no grate footprint within this distance of Crimson's spawn

// Placements (room-relative offsets from each chamber centre, world px), so the traps follow their chambers when the stage grows.
// Stage expansion (2026-12-25, 5400x4320): the 8 spike grates + 6 dart emitters of the 4000x3200 nave keep their chamber-relative
// spots, plus 2 spike grates (Southwest Chapel, Southeast Chapel) and 2 dart emitters (Southwest Chapel, Northeast Chapel) so the
// bigger floor stays evenly trapped: 10 spike grates / 8 dart emitters. Each spot is snapped to safe floor at boot if needed.
const SPIKE_TRAP_REL = [
  { room: "start", ox: -150, oy: -189, phase: 0.0 },
  { room: "pocket_hatchery", ox: 130, oy: 278, phase: 1.0 },
  { room: "start", ox: -150, oy: 211, phase: 2.0 },
  { room: "start", ox: 250, oy: 211, phase: 3.0 },
  { room: "c_nw", ox: -15, oy: 76, phase: 0.5 },
  { room: "c_mid_c", ox: -7, oy: -73, phase: 1.5 },
  { room: "boss_den", ox: -50, oy: -101, phase: 2.5 },
  { room: "c_mid_s", ox: -255, oy: -62, phase: 3.5 },
  { room: "c_sw", ox: 40, oy: -120, phase: 0.8 },
  { room: "c_se", ox: -60, oy: 90, phase: 2.2 },
];
// Dart emitters stand just inside the velvet-rope line, facing inward across a lane (dir = unit travel direction).
const DART_TRAP_REL = [
  { room: "start", ox: -290, oy: -229, dx: 1, dy: 0, phase: 0.0, volley: 2 },
  { room: "start", ox: 330, oy: 231, dx: -1, dy: 0, phase: 2.0, volley: 1 },
  { room: "c_mid_n", ox: -320, oy: -321, dx: 0, dy: 1, phase: 1.0, volley: 2 },
  { room: "c_ne", ox: -276, oy: -268, dx: 0, dy: 1, phase: 3.0, volley: 1 },
  { room: "boss_den", ox: 500, oy: -301, dx: -1, dy: 0, phase: 0.7, volley: 2 },
  { room: "pocket_vault", ox: 200, oy: 88, dx: 0, dy: -1, phase: 2.6, volley: 1 },
  { room: "c_sw", ox: -380, oy: -220, dx: 1, dy: 0, phase: 1.6, volley: 2 },
  { room: "c_ne", ox: 440, oy: 160, dx: -1, dy: 0, phase: 0.3, volley: 1 },
];
function chamberById(id) { return chambers.find((c) => c.id === id) || null; }
// A spike grate spot is good when its whole footprint is walkable floor with wall clearance and it is not on Crimson's spawn.
function spikeSpotOk(x, y) {
  if (Math.hypot(x - stageMap.start.x, y - stageMap.start.y) < TRAP_SPAWN_CLEAR) return false;
  for (const [ox, oy] of [[0, 0], [-SPIKE_HIT_RX, 0], [SPIKE_HIT_RX, 0], [0, -SPIKE_HIT_RY], [0, SPIKE_HIT_RY], [-SPIKE_HIT_RX, -SPIKE_HIT_RY], [SPIKE_HIT_RX, SPIKE_HIT_RY], [-SPIKE_HIT_RX, SPIKE_HIT_RY], [SPIKE_HIT_RX, -SPIKE_HIT_RY]]) {
    if (!isWalkableAt(x + ox, y + oy)) return false;
  }
  return stageMap.getSDF(x, y) >= SPIKE_HIT_RY + 8;
}
// A dart emitter spot is good when it stands on floor and its lane runs inward across open floor for a useful distance.
function dartSpotOk(x, y, dx, dy) {
  if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < 6) return false;
  let run = 0;
  for (let d = 8; d <= 320; d += 8) { if (!isWalkableAt(x + dx * d, y + dy * d)) break; run = d; }
  return run >= 240;
}
function snapSpot(x, y, ok, maxR) {
  if (ok(x, y)) return { x, y };
  for (let rad = 12; rad <= (maxR || 260); rad += 12) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const px = Math.round(x + Math.cos(a) * rad), py = Math.round(y + Math.sin(a) * rad);
      if (ok(px, py)) return { x: px, y: py };
    }
  }
  return { x, y };
}
const SPIKE_TRAP_DEFS = SPIKE_TRAP_REL.map((d) => {
  const c = chamberById(d.room);
  const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
  const p = snapSpot(x0, y0, spikeSpotOk, 300);
  return { x: p.x, y: p.y, phase: d.phase, room: d.room, moved: Math.round(Math.hypot(p.x - x0, p.y - y0)) };
});
const DART_TRAP_DEFS = DART_TRAP_REL.map((d) => {
  const c = chamberById(d.room);
  const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
  const p = snapSpot(x0, y0, (x, y) => dartSpotOk(x, y, d.dx, d.dy), 320);
  return { x: p.x, y: p.y, dx: d.dx, dy: d.dy, phase: d.phase, volley: d.volley, room: d.room, moved: Math.round(Math.hypot(p.x - x0, p.y - y0)) };
});

function trapLoopT(t, phase, loop) { let u = (t + phase) % loop; if (u < 0) u += loop; return u; }
function spikePhaseAt(t, phase) {
  const u = trapLoopT(t, phase, SPIKE_LOOP);
  if (u < SPIKE_IDLE) return { phase: "idle", u, left: SPIKE_IDLE - u };
  if (u < SPIKE_IDLE + SPIKE_WARN) return { phase: "warn", u, left: SPIKE_IDLE + SPIKE_WARN - u };
  if (u < SPIKE_IDLE + SPIKE_WARN + SPIKE_ACTIVE) return { phase: "active", u, left: SPIKE_IDLE + SPIKE_WARN + SPIKE_ACTIVE - u };
  return { phase: "retract", u, left: SPIKE_LOOP - u };
}
function dartPhaseAt(t, phase) {
  const u = trapLoopT(t, phase, DART_LOOP);
  if (u < DART_IDLE) return { phase: "idle", u, left: DART_IDLE - u };
  if (u < DART_IDLE + DART_WARN) return { phase: "warn", u, left: DART_IDLE + DART_WARN - u };
  return { phase: "fire", u, left: DART_LOOP - u };
}
// Lane end: march from the emitter along its direction until the floor ends (the opposite velvet-rope line), then a little past it.
function dartLaneEnd(x, y, dx, dy) {
  let d = 0;
  while (d < 2400 && isWalkableAt(x + dx * (d + 8), y + dy * (d + 8))) d += 8;
  return d + 14;
}
const spikeTraps = SPIKE_TRAP_DEFS.map((d, i) => ({
  id: "spike-" + (i + 1), kind: "spike", x: d.x, y: d.y, phase: d.phase,
  inside: new Map(), heroInside: false, enemyHits: 0, heroHits: 0,
  spawnDist: Math.hypot(d.x - stageMap.start.x, d.y - stageMap.start.y),
}));
const dartTraps = DART_TRAP_DEFS.map((d, i) => {
  const len = dartLaneEnd(d.x, d.y, d.dx, d.dy);
  // distance from Crimson's spawn point to the lane segment
  const sx = stageMap.start.x - d.x, sy = stageMap.start.y - d.y;
  const along = clamp(sx * d.dx + sy * d.dy, 0, len);
  const spawnDist = Math.hypot(sx - d.dx * along, sy - d.dy * along);
  return { id: "dart-" + (i + 1), kind: "dart", x: d.x, y: d.y, dx: d.dx, dy: d.dy, phase: d.phase, volley: d.volley, len, spawnDist,
    lastU: null, pending: [], fired: 0, enemyHits: 0, heroHits: 0 };
});
const trapDarts = [];   // { trap, x, y, px, py, dx, dy, travelled, hitIds:Set, hitHero }
const trapStats = { enemySpikeHits: 0, heroSpikeHits: 0, enemyDartHits: 0, heroDartHits: 0, dartsFired: 0, dartsExpired: 0 };

// ======================= CAPTIVE SIMPS (2026-12-25) =======================
// Splaze: "lets make the stages a bit bigger, and add the simps. We need animated cards in the same art style." / "the simps dont bounce tho".
// Four captive Simps wait in four non-start chambers. Walking up to one pauses the run (mode = "simp") and offers two animated
// gothic cards: CONSUME (+8 HP, or +1 max HP when already full) or LET THEM SIMP (a devoted companion follows Crimson for 15 s
// and grants that Simp's buff: FURY / HASTE / MAGNET / SHIELD). Sprites are drawn raw (no bob, no tint, no halo).
const SIMP_BUFFS = Object.freeze({
  fury:   { id: "fury",   name: "FURY",   card: "15S COMPANION - FURY (+35% DMG)",       hud: "FURY +35% DMG" },
  haste:  { id: "haste",  name: "HASTE",  card: "15S COMPANION - HASTE (+25% SPEED)",    hud: "HASTE +25% SPEED" },
  magnet: { id: "magnet", name: "MAGNET", card: "15S COMPANION - MAGNET (2.2X PULL)",    hud: "MAGNET 2.2X PULL" },
  shield: { id: "shield", name: "SHIELD", card: "15S COMPANION - SHIELD (-40% DMG)",     hud: "SHIELD -40% DMG" },
});
const SIMP_DEFS = [
  { id: "simp-haste",  room: "c_mid_n", ox: 0,    oy: 120,  buff: "haste" },
  { id: "simp-fury",   room: "c_mid_s", ox: 0,    oy: -130, buff: "fury" },
  { id: "simp-magnet", room: "c_nw",    ox: 150,  oy: -40,  buff: "magnet" },
  { id: "simp-shield", room: "c_se",    ox: -140, oy: -60,  buff: "shield" },
];
const SIMP_RESCUE_R = 62;
const SIMP_LABEL_R = 190;
const SIMP_COMPANION_SEC = 15;
const SIMP_CAPTIVE_H = 92, SIMP_ALLY_H = 96;
const SIMP_FURY_MUL = 1.35, SIMP_HASTE_MUL = 1.25, SIMP_MAGNET_MUL = 2.2, SIMP_SHIELD_MUL = 0.6;
const SIMP_WEAPON_SRC = new Set(["cleave", "bolt", "sigil"]);
function simpSpotOk(x, y) {
  if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < 48) return false;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    if (!isWalkableAt(x + Math.cos(a) * 44, y + Math.sin(a) * 44)) return false;
  }
  for (const d of DOORWAY_ARCHES) if (Math.hypot(x - d.x, y - d.y) < 120) return false;
  for (const tr of SPIKE_TRAP_DEFS) if (Math.hypot(x - tr.x, y - tr.y) < 110) return false;
  for (const tr of DART_TRAP_DEFS) if (Math.hypot(x - tr.x, y - tr.y) < 90) return false;
  return true;
}
const captiveSimps = SIMP_DEFS.map((d) => {
  const c = chamberById(d.room);
  const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
  const p = snapSpot(x0, y0, simpSpotOk, 320);
  return { id: d.id, room: d.room, buff: d.buff, x: p.x, y: p.y, freed: false, fate: null, walkable: isWalkableAt(p.x, p.y) };
});
const simpState = { active: null, ally: null, consumed: 0, freedCount: 0, lastChoice: null };
function simpBuffActive(id) { return !!(simpState.ally && simpState.ally.buff === id && simpState.ally.t > 0); }
function resetSimps() {
  for (const s of captiveSimps) { s.freed = false; s.fate = null; }
  simpState.active = null; simpState.ally = null; simpState.consumed = 0; simpState.freedCount = 0; simpState.lastChoice = null;
}
function openSimpChoice(s) {
  simpState.active = s;
  hero.vx = 0; hero.vy = 0; hero.moving = false;
  luPointer.clicked = null;
  mode = "simp";
}
function stepSimps(dt) {
  const ally = simpState.ally;
  if (ally) {
    ally.t -= dt;
    ally.px = ally.x; ally.py = ally.y;
    // Follow slightly behind Crimson (opposite her facing), on walkable floor.
    const tx = hero.x - hero.facing * 58, ty = hero.y + 22;
    const dx = tx - ally.x, dy = ty - ally.y, d = Math.hypot(dx, dy);
    ally.moving = d > 6;
    if (d > 6) {
      const sp = Math.min(d, Math.max(HERO_SPEED * 1.15, d * 3.2) * dt);
      const res = stageMap.resolveCircleCollision(ally.x + (dx / d) * sp, ally.y + (dy / d) * sp, 12);
      if (isWalkableAt(res.x, res.y)) { ally.x = res.x; ally.y = res.y; }
      if (dx < -2) ally.facing = -1; else if (dx > 2) ally.facing = 1;
    }
    if (d > 520) { ally.x = tx; ally.y = ty; ally.px = tx; ally.py = ty; }   // catch up if left far behind through a corridor
    if (ally.t <= 0) {
      sparkBurst(ally.x, ally.y - SIMP_ALLY_H * 0.5, 16, ["#ff3a6a", "#e8c36a", "#ff9ec4"], { speed: 140, life: 0.6 });
      popup(ally.x, ally.y - SIMP_ALLY_H - 6, "SIMP DEPARTS", "#ff9ec4");
      simpState.ally = null;
    }
  }
  if (mode !== "play") return;
  for (const s of captiveSimps) {
    if (s.freed) continue;
    if (Math.hypot(hero.x - s.x, hero.y - s.y) <= SIMP_RESCUE_R) { openSimpChoice(s); return; }
  }
}
function chooseSimp(i) {
  const s = simpState.active;
  if (mode !== "simp" || !s) return;
  s.freed = true;
  simpState.freedCount++;
  if (i === 0) {
    s.fate = "consumed"; simpState.consumed++;
    const before = health.snapshot();
    let text;
    if (before.hp >= before.maxHp) {
      health.addMaxHp(1); health.heal(1);
      hero.maxHp = health.snapshot().maxHp;
      text = "+1 MAX HP";
    } else {
      health.heal(8);
      text = "+8 HP";
    }
    hero.hp = health.snapshot().hp;
    popup(hero.x, hero.y - HERO_H - 8, text, "#ff8aa0");
    sparkBurst(s.x, s.y - SIMP_CAPTIVE_H * 0.5, 18, ["#ff3a6a", "#c8102e", "#ff9ec4"], { speed: 150, life: 0.6 });
    ringFx(s.x, s.y, 10, 70, 0.45, "#ff3a6a", 3);
    simpState.lastChoice = { simp: s.id, choice: "consume", text };
  } else {
    s.fate = "ally";
    const b = SIMP_BUFFS[s.buff];
    const ax = hero.x - hero.facing * 58, ay = hero.y + 22;
    simpState.ally = { buff: s.buff, simp: s.id, t: SIMP_COMPANION_SEC, x: ax, y: ay, px: ax, py: ay, facing: hero.facing, moving: false };
    popup(hero.x, hero.y - HERO_H - 8, "SIMP: " + b.name, "#ff9ec4");
    sparkBurst(ax, ay - SIMP_ALLY_H * 0.5, 14, ["#ff9ec4", "#e8c36a", "#ff3a6a"], { speed: 130, life: 0.55 });
    simpState.lastChoice = { simp: s.id, choice: "ally", buff: s.buff };
  }
  simpState.active = null;
  luPointer.clicked = null;
  mode = "play";
}
// Simp choice layout: two gothic cards side by side, same frame style as the level-up cards.
const SC_CARD = Object.freeze({ x0: 176, y: 104, w: 290, h: 344, gap: 28 });
function simpCardRect(i) { return { x: SC_CARD.x0 + i * (SC_CARD.w + SC_CARD.gap), y: SC_CARD.y, w: SC_CARD.w, h: SC_CARD.h }; }
function simpChoiceAt(x, y) {
  for (let i = 0; i < 2; i++) { const r = simpCardRect(i); if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return i; }
  return -1;
}
function drawCaptiveSimps(vx, vy) {
  for (const s of captiveSimps) {
    if (s.freed) continue;
    if (!inView(s.x - 80, s.y - SIMP_CAPTIVE_H - 40, s.x + 80, s.y + 30, vx, vy, 60)) continue;
    const dist = Math.hypot(hero.x - s.x, hero.y - s.y);
    // Subtle pulsing crimson-gold floor ring.
    const pulse = 0.5 + 0.5 * Math.sin(combat.time * 3.2 + s.x * 0.01);
    drawEllipseStroke(ctx, s.x, s.y + 2, 40 + pulse * 5, 17 + pulse * 2, { color: "#c9a24a", width: 2, alpha: 0.45 + 0.3 * pulse });
    drawEllipseStroke(ctx, s.x, s.y + 2, 32 + pulse * 3, 13 + pulse * 1.5, { color: "#c8102e", width: 1.5, alpha: 0.4 + 0.3 * (1 - pulse) });
    if (IMG.shadow) drawDecal(ctx, IMG.shadow, s.x, s.y + 2, 54, 20, 0.45);
    const img = IMG.simpCaptive;
    if (img) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      drawSprite(ctx, img, s.x, s.y, { w: SIMP_CAPTIVE_H * iw / ih, h: SIMP_CAPTIVE_H, anchorY: 1 });
    }
    if (dist <= SIMP_LABEL_R) {
      const k = clamp((SIMP_LABEL_R - dist) / 40, 0, 1);
      nameTag(ctx, s.x, s.y - SIMP_CAPTIVE_H - 14, "SIMP", "#ffb3cc", { font: "bold 12px Georgia, serif", alpha: k });
    }
  }
}
function drawSimpAlly(a, ex, ey) {
  const ally = simpState.ally;
  if (!ally) return;
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, ex, ey + 2, 50, 18, 0.45);
  drawEllipseStroke(ctx, ex, ey + 2, 30, 12, { color: "#ff9ec4", width: 1.5, alpha: 0.55 });
  const img = IMG.simpAlly;
  if (img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const fade = ally.t < 1.2 ? 0.45 + 0.55 * (ally.t / 1.2) : 1;
    drawSprite(ctx, img, ex, ey, { w: SIMP_ALLY_H * iw / ih, h: SIMP_ALLY_H, anchorY: 1, flipX: ally.facing < 0, alpha: fade });
  }
}
function drawSimpHud() {
  const ally = simpState.ally;
  if (!ally) return;
  const b = SIMP_BUFFS[ally.buff];
  const x = 12, y = 70, w = 236, h = 24;
  drawRect(ctx, x, y, w, h, "rgba(30, 6, 18, 0.84)");
  drawStrokeRect(ctx, x, y, w, h, { color: "#c9557a", width: 1.2 });
  drawBar(ctx, x + 6, y + h - 5, w - 12, 3, clamp(ally.t / SIMP_COMPANION_SEC, 0, 1), { bg: "rgba(40, 10, 22, 0.9)", fill: "#ff7aa8" });
  nameTag(ctx, x + w / 2, y + 10, "SIMP: " + b.name + " " + Math.max(0, ally.t).toFixed(1) + "s", "#ffd0e0", { font: "bold 11px Georgia, serif" });
}
function drawSimpDots() {
  for (const s of captiveSimps) {
    if (s.freed) continue;
    const dx = MM_X + (s.x / MAP_W) * MM_W, dy = MM_Y + (s.y / MAP_H) * MM_H;
    drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, "#ff7ab8");
    drawStrokeRect(ctx, dx - 4.5, dy - 4.5, 9, 9, { color: "#ffe0ee", width: 1 });
  }
}
function drawSimpChoice() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(6, 2, 5, 0.6)");
  nameTag(ctx, VIEW_W / 2, 56, "CAPTIVE SIMP FREED", "#ffd166", { font: "bold 26px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 84, "CHOOSE THEIR FATE", "#d8bfa0", { font: "bold 13px Georgia, serif" });
  const s = simpState.active;
  const b = s ? SIMP_BUFFS[s.buff] : SIMP_BUFFS.fury;
  const ptr = levelUpPointer();
  const frame = cardAnimFrame();
  const hoverIdx = ptr.active ? simpChoiceAt(ptr.x, ptr.y) : -1;
  for (let i = 0; i < 2; i++) {
    const r = simpCardRect(i), x = r.x, y = r.y, cw = r.w, ch = r.h;
    const hover = hoverIdx === i;
    drawRect(ctx, x, y, cw, ch, i === 0 ? "rgba(40, 9, 21, 0.97)" : "rgba(16, 6, 11, 0.96)");
    drawStrokeRect(ctx, x, y, cw, ch, { color: hover ? "#fff0b8" : "#8a6a2e", width: hover ? 3 : 2 });
    drawStrokeRect(ctx, x + 4, y + 4, cw - 8, ch - 8, { color: "rgba(201, 162, 74, 0.45)", width: 1 });
    const art = i === 0 ? IMG.cardSimpConsume : IMG.cardSimpAlly;
    const aw = cw - 16, ah = Math.round(aw * CARD_LAYOUT_ASPECT);
    const ax = x + 8, ay = y + 8;
    drawRect(ctx, ax, ay, aw, ah, "#0c0307");
    if (art) { const cf = cardStripFrame(art); drawSpriteFrame(ctx, art, frame, cf.fw, cf.fh, ax + aw / 2, ay + ah / 2, { w: aw, h: ah }); }
    drawStrokeRect(ctx, ax - 1, ay - 1, aw + 2, ah + 2, { color: hover ? "#fff0b8" : "#c9a24a", width: 2 });
    drawRect(ctx, x + 12, y + 12, 26, 22, i === 0 ? "#6e1026" : "#360d1c");
    drawStrokeRect(ctx, x + 12, y + 12, 26, 22, { color: "#c9a24a", width: 1.5 });
    nameTag(ctx, x + 25, y + 23, String(i + 1), "#ffe8b0", { font: "bold 13px Georgia, serif" });
    const ty = ay + ah;
    nameTag(ctx, x + cw / 2, ty + 28, i === 0 ? "CONSUME" : "LET THEM SIMP", "#f2d49b", { font: "bold 17px Georgia, serif" });
    drawRect(ctx, x + 16, ty + 44, cw - 32, 1, "rgba(201,162,74,0.45)");
    if (i === 0) {
      nameTag(ctx, x + cw / 2, ty + 64, "+8 HP INSTANT HEAL", "#e8c36a", { font: "bold 12px Georgia, serif" });
      nameTag(ctx, x + cw / 2, ty + 80, "(+1 MAX HP IF FULL)", "#e8c36a", { font: "11px Georgia, serif" });
    } else {
      nameTag(ctx, x + cw / 2, ty + 64, "15S COMPANION", "#e8c36a", { font: "bold 12px Georgia, serif" });
      nameTag(ctx, x + cw / 2, ty + 80, b.name + "  " + b.hud.slice(b.name.length).trim(), "#ffb3cc", { font: "bold 11px Georgia, serif" });
    }
    nameTag(ctx, x + cw / 2, y + ch - 18, "PRESS " + (i + 1) + " OR CLICK", "#ff8aa0", { font: "bold 12px Georgia, serif" });
  }
}


function spikeCovers(tr, x, y, r) {
  const nx = (x - tr.x) / (SPIKE_HIT_RX + r), ny = (y - tr.y) / (SPIKE_HIT_RY + r * 0.6);
  return nx * nx + ny * ny <= 1;
}
function trapHurtEnemy(e, dmg, poise, kx, ky, src) {
  if (e.dead) return false;
  hurtEnemy(e, dmg, kx, ky, src, poise);
  return true;
}
function trapHurtHero(dmg, x, y) {
  const before = hero.hp;
  hurtHero(dmg, x, y);
  return hero.hp < before;
}
function stepSpikeTraps() {
  const t = combat.time;
  for (const tr of spikeTraps) {
    const ph = spikePhaseAt(t, tr.phase);
    if (ph.phase !== "active") { tr.inside.clear(); tr.heroInside = false; continue; }
    const activeT = ph.u - (SPIKE_IDLE + SPIKE_WARN);   // seconds since the spikes came up
    const seen = new Set();
    for (const e of enemies) {
      if (e.dead) continue;
      if (!spikeCovers(tr, e.x, e.y, e.r * 0.5)) continue;
      seen.add(e.id);
      const next = tr.inside.get(e.id);
      if (next === undefined || activeT >= next) {
        if (trapHurtEnemy(e, SPIKE_ENEMY_DMG, SPIKE_ENEMY_POISE, 0, 0, "spike")) { tr.enemyHits++; trapStats.enemySpikeHits++; }   // melee-type trap
        tr.inside.set(e.id, (next === undefined ? activeT : next) + SPIKE_TICK);
      }
    }
    for (const id of [...tr.inside.keys()]) if (!seen.has(id)) tr.inside.delete(id);
    const heroIn = spikeCovers(tr, hero.x, hero.y, HERO_RADIUS * 0.5);
    if (heroIn) {
      if (!tr.heroInside || activeT >= (tr.heroNext || 0)) {
        if (trapHurtHero(SPIKE_HERO_DMG, tr.x, tr.y)) { tr.heroHits++; trapStats.heroSpikeHits++; }
        tr.heroNext = (tr.heroInside ? (tr.heroNext || 0) : activeT) + SPIKE_TICK;
      }
    }
    tr.heroInside = heroIn;
  }
}
function launchDart(tr) {
  const nx = -tr.dy, ny = tr.dx;
  trapDarts.push({ trap: tr, x: tr.x + tr.dx * 26, y: tr.y + tr.dy * 26, px: tr.x, py: tr.y, dx: tr.dx, dy: tr.dy, travelled: 0, hitIds: new Set(), hitHero: false, side: 0 });
  tr.fired++; trapStats.dartsFired++;
}
function stepDartTraps(dt) {
  const t = combat.time;
  for (const tr of dartTraps) {
    const ph = dartPhaseAt(t, tr.phase);
    // Fire exactly when the loop crosses from warn into fire (handles dt steps and stays deterministic).
    if (tr.lastU !== null && ph.phase === "fire" && (tr.prevPhase === "warn" || ph.u < tr.lastU)) {
      launchDart(tr);
      if (tr.volley > 1) tr.pending.push(DART_VOLLEY_GAP);
    }
    tr.lastU = ph.u; tr.prevPhase = ph.phase;
    for (let i = tr.pending.length - 1; i >= 0; i--) { tr.pending[i] -= dt; if (tr.pending[i] <= 0) { launchDart(tr); tr.pending.splice(i, 1); } }
  }
  for (let i = trapDarts.length - 1; i >= 0; i--) {
    const d = trapDarts[i];
    d.px = d.x; d.py = d.y;
    const step = DART_SPEED * dt;
    d.x += d.dx * step; d.y += d.dy * step; d.travelled += step;
    let gone = d.travelled >= d.trap.len || !isWalkableAt(d.x, d.y);
    if (!gone) {
      for (const e of enemies) {
        if (e.dead || d.hitIds.has(e.id)) continue;
        if (Math.hypot(d.x - e.x, d.y - e.y) < DART_R + e.r) {
          d.hitIds.add(e.id);
          if (trapHurtEnemy(e, DART_ENEMY_DMG, DART_ENEMY_POISE, d.dx * 90, d.dy * 90, "dart")) { d.trap.enemyHits++; trapStats.enemyDartHits++; }   // ranged-type trap
          if (d.hitIds.size >= DART_PIERCE) { gone = true; break; }
        }
      }
    }
    if (!gone && !d.hitHero && Math.hypot(d.x - hero.x, d.y - hero.y) < DART_R + HERO_RADIUS) {
      d.hitHero = true;
      if (trapHurtHero(DART_HERO_DMG, d.x, d.y)) { d.trap.heroHits++; trapStats.heroDartHits++; }
      gone = true;
    }
    if (gone) { trapDarts.splice(i, 1); trapStats.dartsExpired++; }
  }
}
function stepTraps(dt) { stepSpikeTraps(); stepDartTraps(dt); }
function resetTraps() {
  trapDarts.length = 0;
  for (const tr of spikeTraps) { tr.inside.clear(); tr.heroInside = false; }
  for (const tr of dartTraps) { tr.lastU = null; tr.prevPhase = null; tr.pending.length = 0; }
}

// ---------- Trap drawing (Sprite System helpers only) ----------
// Long forged iron blades (Grok Imagine, Sprite Maker v1.2 cutProp) drawn in two rows, bases planted inside the idle grate,
// back row rising well above the top edge of the stone frame. Full size for the whole active window (no squash).
const SPIKE_BLADE_ROWS = Object.freeze([
  { n: 3, w: 0.130, base: 0.50, shift: 0 },     // back row: 3 thick blades, rising well above the stone frame
  { n: 4, w: 0.135, base: 0.82, shift: 0 },     // front row: 4 thick blades, bases planted inside the grate
]);
const SPIKE_BLADE_SPAN = 0.66;   // row span as a fraction of grate width (inside the stone frame)
function drawSpikeBlades(tr, gh) {
  const img = IMG.trapSpikeBlade;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const top = tr.y - gh / 2;
  for (const row of SPIKE_BLADE_ROWS) {
    const w = SPIKE_W * row.w, h = w * ih / iw;
    const span = SPIKE_W * SPIKE_BLADE_SPAN;
    for (let i = 0; i < row.n; i++) {
      const cx = tr.x - span / 2 + span * (i + 0.5) / row.n + SPIKE_W * row.shift;
      drawSprite(ctx, img, cx, top + gh * row.base, { w, h, anchorY: 1 });
    }
  }
}
function drawSpikeTraps() {
  const t = combat.time;
  for (const tr of spikeTraps) {
    const ph = spikePhaseAt(t, tr.phase);
    // Long-spike pass (2026-12-25): the active state keeps the stationary idle grate and raises the long blade rows out of it.
    const key = ph.phase === "active" ? "trapSpikeIdle" : (ph.phase === "warn" || ph.phase === "retract") ? "trapSpikeWarn" : "trapSpikeIdle";
    const img = IMG[key];
    if (!img) continue;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const gh = SPIKE_W * ih / iw;
    drawDecal(ctx, img, tr.x, tr.y, SPIKE_W, gh, 1, 0);
    if (ph.phase === "active") drawSpikeBlades(tr, gh);
    if (ph.phase === "warn") {
      // Subtle crimson telegraph ring that tightens as the spikes rise.
      const k = 1 - ph.left / SPIKE_WARN;
      drawEllipseStroke(ctx, tr.x, tr.y, SPIKE_HIT_RX + 10 - k * 6, SPIKE_HIT_RY + 8 - k * 5, { color: "#ff2a4a", width: 2.5, alpha: 0.35 + 0.45 * k });
    }
  }
}
function drawDartSightlines() {
  const t = combat.time;
  for (const tr of dartTraps) {
    const ph = dartPhaseAt(t, tr.phase);
    if (ph.phase !== "warn") continue;
    const k = 1 - ph.left / DART_WARN;
    const ang = Math.atan2(tr.dy, tr.dx);
    const x0 = tr.x + tr.dx * 24, y0 = tr.y - 40 + tr.dy * 24;
    withTransform(ctx, x0, y0, ang, 1, 1, () => {
      drawRect(ctx, 0, -1.5, tr.len - 24, 3, "#ff2a4a", 0.16 + 0.22 * k);
    });
    // Ruby nozzle glow.
    drawEllipseStroke(ctx, x0, y0, 9 + 3 * k, 9 + 3 * k, { color: "#ff3a5a", width: 3, alpha: 0.45 + 0.45 * k });
  }
}
function drawDartEmitter(tr) {
  const img = IMG.trapDartEmitter;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const w = DART_EMITTER_H * iw / ih;
  // Sprite faces right: mirror for leftward lanes; vertical lanes keep it upright facing the camera side.
  const flip = tr.dx < 0;
  drawSprite(ctx, img, tr.x, tr.y, { w, h: DART_EMITTER_H, anchorY: 1, flipX: flip });
}
function drawTrapDarts() {
  const img = IMG.trapDartBolt;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (const d of trapDarts) {
    const w = 58, h = w * ih / iw;
    drawSprite(ctx, img, d.x, d.y - 26, { w, h, angle: Math.atan2(d.dy, d.dx) });
  }
}
function trapsReport() {
  const t = combat.time;
  return {
    time: +t.toFixed(3),
    spawn: { x: stageMap.start.x, y: stageMap.start.y },
    spikeLoop: { idle: SPIKE_IDLE, warn: SPIKE_WARN, active: SPIKE_ACTIVE, retract: SPIKE_RETRACT, total: SPIKE_LOOP, tick: SPIKE_TICK, enemyDamage: SPIKE_ENEMY_DMG, enemyPoise: SPIKE_ENEMY_POISE, heroDamage: SPIKE_HERO_DMG },
    dartLoop: { idle: DART_IDLE, warn: DART_WARN, fire: DART_FIRE, total: DART_LOOP, speed: DART_SPEED, pierce: DART_PIERCE, enemyDamage: DART_ENEMY_DMG, enemyPoise: DART_ENEMY_POISE, heroDamage: DART_HERO_DMG },
    spikes: spikeTraps.map((tr) => { const p = spikePhaseAt(t, tr.phase); return { id: tr.id, x: tr.x, y: tr.y, phaseOffset: tr.phase, phase: p.phase, phaseLeft: +p.left.toFixed(3), loopT: +p.u.toFixed(3), spawnDist: +tr.spawnDist.toFixed(1), walkable: isWalkableAt(tr.x, tr.y), enemyHits: tr.enemyHits, heroHits: tr.heroHits }; }),
    darts: dartTraps.map((tr) => { const p = dartPhaseAt(t, tr.phase); return { id: tr.id, x: tr.x, y: tr.y, dx: tr.dx, dy: tr.dy, laneLen: tr.len, volley: tr.volley, phaseOffset: tr.phase, phase: p.phase, phaseLeft: +p.left.toFixed(3), loopT: +p.u.toFixed(3), spawnLineDist: +tr.spawnDist.toFixed(1), walkable: isWalkableAt(tr.x, tr.y), fired: tr.fired, enemyHits: tr.enemyHits, heroHits: tr.heroHits }; }),
    activeDarts: trapDarts.map((d) => ({ trap: d.trap.id, x: +d.x.toFixed(1), y: +d.y.toFixed(1), dx: d.dx, dy: d.dy, travelled: +d.travelled.toFixed(1), enemiesHit: d.hitIds.size })),
    hits: { ...trapStats },
    god: GOD,
  };
}


// ======================= Stage 2: The Glacial Cloister, STRIPPED (?stage=cloister / ?stage=2, 2026-12-26) =======================
// Splaze: "strip down the next stage the same way we did leaving only the tilefloor". Only two things are drawn: the seamless
// HD glacial floor (assets/floor-cloister-hd.png, 1024x1024, baked once at FLOOR_TILE * HD px like floor-stone-a and repeated
// every FLOOR_TILE = 320 world px through Sprite System drawTiledFloor) and Vespera (assets/hero-vespera.png) walking on it.
// No walls, ropes, abyss, props, enemies, traps, simps, enforcers, boss, minimap, HUD or music auto-play.
const CLOISTER_WORLD = 153600;      // large open floor (480 tile repeats per side); Vespera starts at its centre
const CLOISTER_MARGIN = 640;
const VESPERA_H = 132;             // drawn sprite height (world px), full 1024 px source kept crisp at HD >= 2
const cloister = { floor: null, musicOn: false, floorTiles: 0 };
function bakeCloisterFloor() {
  const src = HD_SRC.floorCloisterHd;
  if (!src || typeof document === "undefined") return;
  const px = Math.round(FLOOR_TILE * HD);
  const c = document.createElement("canvas");
  c.width = px; c.height = px;
  const g = getCanvas2D(c);
  withTransform(g, 0, 0, 0, px / FLOOR_TILE, px / FLOOR_TILE, () => {
    drawSprite(g, src, FLOOR_TILE / 2, FLOOR_TILE / 2, { w: FLOOR_TILE, h: FLOOR_TILE });
  });
  cloister.floor = c;
}
function stepCloister(dt) {
  tick++;
  if (cloister.musicOn) music.update(mode, dt); // Scarlet Nave theme stays silent unless toggled on with M
  hero.px = hero.x; hero.py = hero.y;
  prevCamX = cam.x; prevCamY = cam.y;
  const mx = (input.down("right") ? 1 : 0) - (input.down("left") ? 1 : 0);
  const my = (input.down("down") ? 1 : 0) - (input.down("up") ? 1 : 0);
  const dir = norm(mx, my);
  const moving = dir.len > 0;
  const k = 1 - Math.exp(-(moving ? 18 : 24) * dt);
  hero.vx = lerp(hero.vx, dir.x * HERO_SPEED, k);
  hero.vy = lerp(hero.vy, dir.y * HERO_SPEED, k);
  if (!moving && Math.abs(hero.vx) < 1 && Math.abs(hero.vy) < 1) { hero.vx = 0; hero.vy = 0; }
  hero.x = clamp(hero.x + hero.vx * dt, CLOISTER_MARGIN, CLOISTER_WORLD - CLOISTER_MARGIN);
  hero.y = clamp(hero.y + hero.vy * dt, CLOISTER_MARGIN, CLOISTER_WORLD - CLOISTER_MARGIN);
  if (mx < 0) hero.facing = -1; else if (mx > 0) hero.facing = 1;
  hero.moving = moving;
  if (moving) hero.walkT += dt;
  cam.follow(hero.x, hero.y - VESPERA_H * 0.35);
  cam.pan(dt, 0, 0);
}
function drawVespera(hx, hy) {
  const img = IMG.vespera;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const bob = hero.moving ? bobOffset(hero.walkT, 11, 2.2) : bobOffset(tick / 60, 2.2, 0.8);
  const w = VESPERA_H * iw / ih;
  // Pure raw sprite: no tint, no flash, no rim, no outline.
  drawSprite(ctx, img, hx, hy - Math.abs(bob), { w, h: VESPERA_H, anchorY: 1, flipX: hero.facing < 0 });
}
function renderCloister(alpha) {
  const a = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1;
  const hx = lerp(hero.px, hero.x, a), hy = lerp(hero.py, hero.y, a);
  const cx = lerp(prevCamX, cam.x, a), cy = lerp(prevCamY, cam.y, a);
  const vx = Math.round(cx - VIEW_W / 2), vy = Math.round(cy - VIEW_H / 2);
  if (!hdSized) applyHdScale(true);
  if (hdDirty) rebakeHdCaches();
  clearFrame(ctx, VIEW_W, VIEW_H, VOID);
  withTransform(ctx, 0, 0, 0, HD, HD, () => {
    drawRect(ctx, 0, 0, VIEW_W, VIEW_H, VOID);
    withTransform(ctx, -vx, -vy, 0, 1, 1, () => {
      cloister.floorTiles = drawTiledFloor(ctx, cloister.floor || IMG.floorCloisterHd, vx, vy, VIEW_W, VIEW_H, FLOOR_TILE, CLOISTER_WORLD, CLOISTER_WORLD);
      drawVespera(hx, hy);
    });
  });
}
function bootCloister() {
  keepHdSources();
  applyHdScale(true);
  hdDirty = false;
  bakeCloisterFloor();
  hdCaches.push(() => bakeCloisterFloor());
  hero.x = hero.px = CLOISTER_WORLD / 2;
  hero.y = hero.py = CLOISTER_WORLD / 2;
  hero.vx = 0; hero.vy = 0; hero.facing = 1; hero.moving = false;
  cam.jumpTo(hero.x, hero.y - VESPERA_H * 0.35);
  prevCamX = cam.x; prevCamY = cam.y;
  mode = "play";
  if (typeof window !== "undefined") {
    window.addEventListener("keydown", (e) => {
      if (e.code === "KeyM" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) cloister.musicOn = !cloister.musicOn;
    });
  }
  loop.on("input", () => { input.step(); });
  loop.on("logic", (e) => { stepCloister(e.dt); });
  loop.on("render", (e) => { renderCloister(e ? e.alpha : 1); });
  loop.start();
}

// ======================= Boot =======================
loadAssets(ART).then((imgs) => {
  IMG = imgs;
  if (IS_CLOISTER) { bootCloister(); return; }
  keepHdSources();
  applyHdScale(true);
  hdDirty = false;
  bakeMinimap();
  bakeFloorTile();
  bakeCombatSprites();
  bakeAbyssArt();
  rebuildSigils();
  if (WEAPON_LV_PARAM !== null && Number.isFinite(Number(WEAPON_LV_PARAM))) applyForcedTier(Number(WEAPON_LV_PARAM));
  cam.jumpTo(hero.x, hero.y - HERO_H * 0.35);
  prevCamX = cam.x; prevCamY = cam.y;
  mode = "play";
  spawnEnforcerPreviews();
  if (BOSS_PARAM === "final") spawnCrimsonGorgon({ preview: true, reason: "param" });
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
  applyHdScale(false); // HD backing store follows the displayed size x devicePixelRatio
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
function rangeReport() {
  const ct = Math.max(1, tierOf("cleave")), cst = weaponStats("cleave"), cv = CLEAVE_VIS[ct];
  const off = cleaveOffset(ct);
  // drawn crescent geometry along the facing axis, relative to the slash centre (measured from slash-arc.png alpha: inner edge
  // ~0.14 w right of sprite centre, outer ~0.484 w; sprite centre sits at reach*0.42; Lv 1 procedural arc radius reach*0.7, stroke 5).
  const inner = cv.sprite ? cst.reach * 0.42 + 0.1403 * cv.size : cst.reach * 0.7 - 2.5;
  const outer = cv.sprite ? cst.reach * 0.42 + 0.4839 * cv.size : cst.reach * 0.7 + 2.5;
  const bt = tierOf("bolt");
  const bst = bt ? weaponStats("bolt") : null;
  return {
    hero: { x: hero.x, y: hero.y, chestY: hero.y - HERO_H * 0.45, drawnH: HERO_H },
    cleave: { tier: ct, reach: cst.reach, offset: off, drawnInnerFromCenter: +(off + inner).toFixed(1), drawnOuterFromCenter: +(off + outer).toFixed(1),
      hitOuterFromCenter: +(off + cst.reach).toFixed(1) },
    bolt: bst ? { tier: bt, speed: bst.speed, life: BOLT_LIFE, maxRange: +boltMaxRange(bst.speed).toFixed(1), oldMaxRange: +(bst.speed * BOLT_LIFE).toFixed(1),
      aimRange: +(boltMaxRange(bst.speed) + 40).toFixed(1) } : null,
    boltTrack: { ...boltTrack, maxTravel: +boltTrack.maxTravel.toFixed(1), lastRange: +boltTrack.lastRange.toFixed(1) },
  };
}
if (typeof window !== "undefined") {
  window.__booba = {
    stageInfo() {
      const f = IS_CLOISTER ? (HD_SRC.floorCloisterHd || IMG.floorCloisterHd) : (HD_SRC.floorStoneA || IMG.floorStoneA);
      const h = IS_CLOISTER ? IMG.vespera : null;
      return {
        stage: IS_CLOISTER ? "cloister" : "nave", stripped: IS_CLOISTER,
        floorAsset: IS_CLOISTER ? "assets/floor-cloister-hd.png" : "assets/floor-stone-a.png",
        heroAsset: IS_CLOISTER ? "assets/hero-vespera.png" : "assets/hero-idle-strip.png",
        floorSize: f ? { w: f.naturalWidth || f.width, h: f.naturalHeight || f.height } : null,
        heroSize: h ? { w: h.naturalWidth || h.width, h: h.naturalHeight || h.height } : null,
        floorTile: FLOOR_TILE, floorTilesDrawn: IS_CLOISTER ? cloister.floorTiles : null,
        hero: { x: hero.x, y: hero.y, facing: hero.facing, moving: hero.moving },
        camera: { x: cam.x, y: cam.y }, mode,
        enemies: enemies.length, musicOn: IS_CLOISTER ? cloister.musicOn : null,
      };
    },
    heroAnim() {
      return {
        clip: heroAnim.clip, frame: heroAnim.frame, idleT: +heroAnim.idleT.toFixed(3), runPhase: +heroAnim.runPhase.toFixed(3),
        moving: hero.moving, facing: hero.facing, speed: +Math.hypot(hero.vx, hero.vy).toFixed(1),
        mesh: heroAnim.lastMesh, swingT: +heroAnim.swingT.toFixed(3), recoilT: +heroAnim.recoilT.toFixed(3),
        swings: heroAnim.swings, recoils: heroAnim.recoils, triangles: heroAnim.lastDrawn,
        flip: heroAnim.flip, swordT: +heroAnim.swordT.toFixed(3), swordAngle: +heroAnim.swordAngle.toFixed(3), swordSwings: heroAnim.swordSwings,
        swordLayers: !!(IMG.heroIdleBody && IMG.heroRunBody && IMG.heroIdleSword && IMG.heroRunSword),
        strips: heroStripReady(), mode,
        idle: IMG.heroIdle ? [IMG.heroIdle.naturalWidth || IMG.heroIdle.width, IMG.heroIdle.naturalHeight || IMG.heroIdle.height] : null,
        run: IMG.heroRun ? [IMG.heroRun.naturalWidth || IMG.heroRun.width, IMG.heroRun.naturalHeight || IMG.heroRun.height] : null,
      };
    },
    abyss() {
      return {
        parallax: ABYSS_PARALLAX, hoardTile: HOARD_TILE, vaultTile: VAULT_TILE, piles: abyssStats.piles, pileCells: abyssStats.pileCells, hoardDraws: abyssStats.hoardDraws, hoardTiles: abyssStats.hoardTiles,
        floorBakes, floorCacheTransparent: true, floorCells: stats.floorCells,
        landmarks: abyssStats.landmarks, glints: abyssStats.glints, motes: abyssStats.motes, edgeDraws: abyssStats.edgeDraws, ledgeRuns: { ...abyssStats.ledgeRuns },
        ledge: { south: LEDGE_SOUTH_H, side: LEDGE_SIDE_W, north: LEDGE_NORTH_H },
        assets: {
          hoard: IMG.abyssCoinSea ? { w: IMG.abyssCoinSea.naturalWidth || IMG.abyssCoinSea.width, h: IMG.abyssCoinSea.naturalHeight || IMG.abyssCoinSea.height } : null,
          landmarks: LANDMARK_KEYS.map((k) => IMG[k] ? { key: k, w: IMG[k].naturalWidth || IMG[k].width, h: IMG[k].naturalHeight || IMG[k].height } : null),
          vault: IMG.abyssVaultFloor ? { w: IMG.abyssVaultFloor.naturalWidth || IMG.abyssVaultFloor.width, h: IMG.abyssVaultFloor.naturalHeight || IMG.abyssVaultFloor.height } : null,
          pileKeys: PILE_KEYS.map((k) => IMG[k] ? k : null),
          ledge: IMG.abyssStoneLedge ? { w: IMG.abyssStoneLedge.naturalWidth || IMG.abyssStoneLedge.width, h: IMG.abyssStoneLedge.naturalHeight || IMG.abyssStoneLedge.height } : null,
          crater: IMG.abyssPit ? { w: IMG.abyssPit.naturalWidth || IMG.abyssPit.width, h: IMG.abyssPit.naturalHeight || IMG.abyssPit.height } : null,
        },
        camera: { x: cam.x, y: cam.y },
      };
    },
    music() { return music.debug(); },
    simps() {
      return {
        mode, mapW: MAP_W, mapH: MAP_H, cols: COLS, rows: ROWS,
        captives: captiveSimps.map((s) => ({ id: s.id, room: s.room, buff: s.buff, x: s.x, y: s.y, freed: s.freed, fate: s.fate, walkable: isWalkableAt(s.x, s.y), sdf: +stageMap.getSDF(s.x, s.y).toFixed(1), onSpike: spikeTraps.some((tr) => spikeCovers(tr, s.x, s.y, 20)), room2: (roomAt(s.x, s.y) || {}).id })),
        active: simpState.active ? simpState.active.id : null,
        ally: simpState.ally ? { buff: simpState.ally.buff, t: +simpState.ally.t.toFixed(2), x: +simpState.ally.x.toFixed(1), y: +simpState.ally.y.toFixed(1), walkable: isWalkableAt(simpState.ally.x, simpState.ally.y) } : null,
        consumed: simpState.consumed, freedCount: simpState.freedCount, lastChoice: simpState.lastChoice,
        cardFrame: cardAnimFrame(), cardRenderCount,
        cards: [simpCardRect(0), simpCardRect(1)],
        strips: { captive: IMG.simpCaptive ? [IMG.simpCaptive.naturalWidth || IMG.simpCaptive.width, IMG.simpCaptive.naturalHeight || IMG.simpCaptive.height] : null, ally: IMG.simpAlly ? [IMG.simpAlly.naturalWidth || IMG.simpAlly.width, IMG.simpAlly.naturalHeight || IMG.simpAlly.height] : null, consume: IMG.cardSimpConsume ? [IMG.cardSimpConsume.naturalWidth || IMG.cardSimpConsume.width, IMG.cardSimpConsume.naturalHeight || IMG.cardSimpConsume.height] : null, allyCard: IMG.cardSimpAlly ? [IMG.cardSimpAlly.naturalWidth || IMG.cardSimpAlly.width, IMG.cardSimpAlly.naturalHeight || IMG.cardSimpAlly.height] : null },
        heroSpeedMul: simpBuffActive("haste") ? SIMP_HASTE_MUL : 1,
        buffs: { fury: simpBuffActive("fury"), haste: simpBuffActive("haste"), magnet: simpBuffActive("magnet"), shield: simpBuffActive("shield") },
        pullRadius: +(110 * (1 + wp.getPassiveLevel("magnet") * 0.15) * (simpBuffActive("magnet") ? SIMP_MAGNET_MUL : 1)).toFixed(2),
        heroHp: hero.hp, heroMaxHp: hero.maxHp, health: health.snapshot(),
      };
    },
    trapDefs() { return { spikes: SPIKE_TRAP_DEFS.map((d) => ({ ...d, walkable: isWalkableAt(d.x, d.y), room2: (roomAt(d.x, d.y) || {}).id })), darts: DART_TRAP_DEFS.map((d) => ({ ...d, walkable: isWalkableAt(d.x, d.y), room2: (roomAt(d.x, d.y) || {}).id, len: dartLaneEnd(d.x, d.y, d.dx, d.dy) })) }; },
    placeHero(x, y) { hero.x = x; hero.y = y; hero.px = x; hero.py = y; hero.vx = 0; hero.vy = 0; cam.jumpTo(x, y - HERO_H * 0.35); return { x: hero.x, y: hero.y, walkable: isWalkableAt(x, y) }; },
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
        cardAnim: { renderCount: cardRenderCount, frame: cardAnimFrame(), portrait: LU_PORT, cards: [0, 1, 2].map(levelCardRect),
          strips: Object.fromEntries(Object.entries(CARD_ART).map(([id, k]) => [id, IMG[k] ? { w: IMG[k].naturalWidth || IMG[k].width, h: IMG[k].naturalHeight || IMG[k].height } : null])),
          waifu: IMG.waifuCrimson ? { w: IMG.waifuCrimson.naturalWidth || IMG.waifuCrimson.width, h: IMG.waifuCrimson.naturalHeight || IMG.waifuCrimson.height } : null },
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
    combat() {
      const xs = xpSys.snapshot();
      const tiers = {};
      for (const id of ["cleave", "sigil", "bolt"]) {
        if (!wp.hasWeapon(id)) { tiers[id] = null; continue; }
        const st = weaponStats(id); const vis = weaponVisual(id);
        tiers[id] = { tier: tierOf(id), level: wp.getWeaponLevel(id), evolved: wp.isEvolved(id), damage: st.damage, cooldown: st.cooldown, reach: st.reach, halfArc: st.halfArc, count: st.count, pierce: st.pierce,
          visualScale: vis.scale, visualIntensity: vis.intensity, look: id === "cleave" ? CLEAVE_VIS[tierOf(id)] : id === "sigil" ? SIGIL_VIS[tierOf(id)] : BOLT_VIS[tierOf(id)] };
      }
      return {
        mode, time: +combat.time.toFixed(2), wave: combat.wave, kills: combat.kills, spawned: combat.spawned, spawnOffWalkable: combat.spawnOffWalkable,
        enemies: enemies.filter((e) => !e.dead).length,
        enemiesOffWalkable: enemies.filter((e) => !e.dead && !isWalkableAt(e.x, e.y)).length,
        roles: enemies.reduce((m, e) => { if (!e.dead) m[e.role] = (m[e.role] || 0) + 1; return m; }, {}),
        enemyList: enemies.filter((e) => !e.dead).map((e) => ({ id: e.id, role: e.role, x: +e.x.toFixed(1), y: +e.y.toFixed(1), hp: e.hp, state: e.actor.state, walkable: isWalkableAt(e.x, e.y) })),
        enemyShots: eShots.length, telegraphs: roles.getActiveTelegraphs().length, attackEvents: { ...combat.attackEvents },
        hero: { hp: hero.hp, maxHp: hero.maxHp, level: xs.level, xp: xs.xp, progress: xs.progress },
        gems: gems.length, levelQueue: combat.levelQueue, cards: combat.cards ? combat.cards.map((c) => ({ kind: c.kind, id: c.targetId || c.id })) : null,
        tiers, slashes: slashes.length, forcedTier: combat.forcedTier,
        range: rangeReport(),
        slashList: slashes.map((s) => ({ x: +s.x.toFixed(1), y: +s.y.toFixed(1), hx: s.hx, hy: s.hy, off: s.off, ang: +s.ang.toFixed(3), t: +s.t.toFixed(3), life: s.life, reach: s.reach, tier: s.tier, echo: s.echo })),
        boltList: cBolts.map((b) => ({ x: +b.x.toFixed(1), y: +b.y.toFixed(1), traveled: +b.traveled.toFixed(1), maxDist: +b.maxDist.toFixed(1), tier: b.tier })),
      };
    },
    range() { return rangeReport(); },
    spawnEnemyAt(role, x, y) { const e = spawnEnemy(String(role), Number(x), Number(y), String(role) === "final" ? "final" : undefined); return e.id; },
    giveXp(n) { const r = xpSys.gain(Math.max(0, Math.round(n))); for (let i = 0; i < r.levelUps.length; i++) combat.levelQueue++; if (combat.levelQueue > 0 && !combat.cards && mode === "play") openLevelUp(); return xpSys.snapshot(); },
    setTier(n) { applyForcedTier(Number(n)); return tierOf("cleave"); },
    // Debug only: damage Crimson through the normal hurtHero path (ignores nothing except the caller's timing).
    debugHurtHero(dmg) { combat.heroIframe = 0; hurtHero(Number(dmg) || 1, hero.x, hero.y); return { hp: hero.hp, mode }; },
    hurtAll(dmg) { for (const e of enemies.slice()) if (!e.dead) hurtEnemy(e, Number(dmg) || 1, 0, 0, "cleave"); return combat.kills; },
    enforcers() {
      return {
        defs: Object.values(ENFORCER_DEFS).map((d) => ({ id: d.id, name: d.name, roleId: d.roleId, spawnRule: d.spawnRule, enforces: d.enforces, attacks: Object.fromEntries(Object.entries(d.attacks).map(([k, v]) => [k, { enforces: v.enforces, cue: v.cue.text }])) })),
        state: JSON.parse(JSON.stringify(enforcerState)),
        roles: Object.values(ENFORCER_DEFS).map((d) => { const r = roleRegistry.get(d.roleId); return { id: r.id, baseRole: r.baseRole, hp: r.hp, speed: r.speed, attackChoice: r.attackChoice, poise: r.poise, armor: r.armor || 0, attacks: r.attacks.map((a) => ({ id: a.id, kind: a.kind, anchor: a.anchor, windupSec: a.windupSec, commitSec: a.commitSec, recoverySec: a.recoverySec, radius: a.radius, damage: a.damage, range: a.range })) }; }),
        level: xpSys.snapshot().level,
        live: enemies.filter((e) => e.enforcer && !e.dead).map((e) => ({ id: e.id, role: e.role, x: +e.x.toFixed(1), y: +e.y.toFixed(1), hp: e.hp, maxHp: e.maxHp, state: e.actor.state, attack: (e.actor.currentAttack() || {}).id || null, dist: +Math.hypot(e.x - hero.x, e.y - hero.y).toFixed(1), walkable: isWalkableAt(e.x, e.y), w: e.info.w, h: e.info.h, armor: armorOf(e), exposed: e.enforcer.id === "iron_golem" ? golemExposed(e) : null, exposedT: +e.exposedT.toFixed(2), suppressTimer: +e.suppressTimer.toFixed(2), status: (enforcerStatusTag(e) || {}).text || null, hits: e.hitCount, poise: e.actor.poise })),
        cantorHeals: combat.cantorHeals.slice(), lastSiphonDrain: combat.lastSiphonDrain, gems: gems.map((g) => ({ xp: g.xp, x: +g.x.toFixed(0), y: +g.y.toFixed(0) })),
        pits: pits.map((p) => ({ x: +p.x.toFixed(1), y: +p.y.toFixed(1), killR: p.killR, open: p.open, moved: p.moved, spotOk: pitSpotOk(p.x, p.y), sdf: +stageMap.getSDF(p.x, p.y).toFixed(1) })),
        openPits: pits.filter((p) => p.open).length, pitCollapsed, maxPits: MAX_ENFORCER_PITS,
        deathCause: combat.deathCause, revivesUsed: combat.revivesUsed, bloodPactAvailable: bloodPactAvailable(), heroIframe: +combat.heroIframe.toFixed(2),
        health: (() => { const h = health.snapshot(); return { hp: h.hp, maxHp: h.maxHp, alive: h.alive }; })(),
        deathCards: [0, 1].map(deathCardRect), xp: xpSys.snapshot().xp,
        banner: combat.bannerT > 0 ? combat.banner : null, bannerSub: combat.bannerT > 0 ? combat.bannerSub : null,
        god: GOD,
      };
    },
    // Debug-only: deal damage to one enemy by id through the normal hurtEnemy path (armor, suppression, popups included).
    hurtEnemyById(id, dmg, src) { const e = enemies.find((q) => q.id === String(id) && !q.dead); if (!e) return null; const before = e.hp; hurtEnemy(e, Number(dmg) || 1, 0, 0, src === undefined ? "cleave" : String(src)); return { before, after: e.hp, dealt: before - e.hp, dead: e.dead, src: src === undefined ? "cleave" : String(src) }; },
    setEnemyHp(id, hp) { const e = enemies.find((q) => q.id === String(id) && !q.dead); if (!e) return null; const cur = e.hp; if (Number(hp) < cur) return window.__booba.hurtEnemyById(id, cur - Number(hp)); healEnemy(e, Number(hp) - cur); return { before: cur, after: e.hp }; },
    spawnEnforcer(id) { const d = ENFORCER_DEFS[String(id)] || enforcerByParam(id) || ENFORCER_DEFS.iron_golem; const e = spawnEnforcer(d.id, { again: true }); return e ? e.id : null; },
    // Read-only defense snapshot: role base stats, crowd cap, wave multiplier, repeat Enforcer counters, live enemies.
    defense() {
      const ring = ringIndex();
      const live = enemies.filter((e) => !e.dead);
      const dn = swarm.densityNow();
      const floorCap = combat.time < 45 ? 14 : combat.time < 110 ? 22 : 0;
      return {
        roles: Object.fromEntries(roleRegistry.ids().map((id) => { const r = roleRegistry.get(id); return [id, { hp: r.hp, poise: r.poise, armor: ROLE_ARMOR[id] || 0, ...(ROLE_ARMOR_BY_TYPE[id] ? { armorRanged: ROLE_ARMOR_BY_TYPE[id].ranged, armorMelee: ROLE_ARMOR_BY_TYPE[id].melee } : {}), speed: r.speed, projectileSpeed: (r.attacks.find((a) => a.projectileSpeed !== undefined) || {}).projectileSpeed ?? null }]; })),
        activeCap: ACTIVE_CAP, currentCap: Math.min(ACTIVE_CAP, Math.max(floorCap, dn.maxActive + 2)),
        activeNonBoss: live.filter((e) => !e.isBoss).length,
        time: +combat.time.toFixed(2), ring, wave: ring + 1, waveMultiplier: waveHpScale(ring), waveStep: WAVE_HP_STEP,
        repeatStep: REPEAT_ENFORCER_HP_STEP,
        swarmCounts: swarm.counts(enemies.filter((e) => !e.dead && !e.isBoss), ring), density: { maxActive: dn.maxActive, threatBudget: dn.threatBudget, roleCaps: dn.roleCaps }, swarmCounters: swarm.counters(),
        enforcerSpawns: Object.fromEntries(Object.entries(enforcerState).map(([k, v]) => [k, v.spawnCount])),
        enemies: live.map((e) => ({ id: e.id, role: e.role, hp: e.hp, maxHp: e.maxHp, baseHp: roleRegistry.get(e.role).hp, scale: +e.hpScale.toFixed(3), appearance: e.appearance, armor: armorOf(e), baseArmor: baseArmorOf(e), ...(ROLE_ARMOR_BY_TYPE[e.role] ? { armorRanged: armorOf(e, "bolt"), armorMelee: armorOf(e, "cleave") } : {}), exposed: baseArmorOf(e) > 0 ? armorExposed(e) : null, state: e.actor.state, poise: e.actor.poise, armorTagT: +e.armorTagT.toFixed(2) })),
      };
    },
    // Debug-only: jump the combat clock (wave / ring) so later-wave scaling can be inspected without waiting.
    debugSetTime(t) { combat.time = Math.max(0, Number(t) || 0); return { time: combat.time, ring: ringIndex(), waveMultiplier: waveHpScale(ringIndex()) }; },
    pitSpotOk(x, y) { return pitSpotOk(Number(x), Number(y)); },
    placePitAt(x, y) { const p = placePit(Number(x), Number(y)); return p ? { x: p.x, y: p.y, open: p.open } : null; },
    traps() { return trapsReport(); },
    spawnFinalBoss(opts) { const b = spawnCrimsonGorgon(opts || { preview: true, reason: "debug" }); return b ? b.id : null; },
    bossState() {
      const b = activeFinalBoss();
      const vipers = enemies.filter((e) => !e.dead && e.role === "gorgon_viper");
      const regular = enemies.filter((e) => !e.dead && !e.isBoss && e.role !== "gorgon_viper");
      return {
        alive: !!b,
        boss: b ? {
          id: b.id, name: b.info.name, hp: b.hp, maxHp: b.maxHp, phase: b.gorgonPhase,
          armor: armorOf(b), baseArmor: baseArmorOf(b), staggered: b.actor.state === "STAGGER",
          poise: b.actor.poise, regenPerSec: GORGON_REGEN_PER_SEC, state: b.actor.state,
          attack: (b.actor.currentAttack() || {}).id || null,
          x: +b.x.toFixed(1), y: +b.y.toFixed(1), dist: +Math.hypot(b.x - hero.x, b.y - hero.y).toFixed(1),
          w: b.info.w, h: b.info.h, hasMesh: !!b.mesh,
          spriteNat: IMG.crimsonGorgon ? [IMG.crimsonGorgon.naturalWidth || IMG.crimsonGorgon.width, IMG.crimsonGorgon.naturalHeight || IMG.crimsonGorgon.height] : null,
        } : null,
        activeVipers: vipers.length,
        regularMobs: regular.length,
        petrifyT: +combat.petrifyT.toFixed(2),
        petrifyImmuneT: +combat.petrifyImmuneT.toFixed(2),
        petrifyCount: combat.petrifyCount,
        victory: combat.victory,
        victoryTime: +combat.victoryTime.toFixed(2),
        mode,
        level: xpSys.snapshot().level,
        time: +combat.time.toFixed(2),
        hybridGate: { level: HYBRID_GATE_LEVEL, time: HYBRID_GATE_TIME, finalSpawned: combat.finalSpawned, reason: combat.finalSpawnReason },
      };
    },
    triggerGorgonMove(moveId) {
      const b = activeFinalBoss();
      if (!b) return null;
      const ang = Math.atan2((hero.y - 20) - b.y, hero.x - b.x);
      if (moveId === "gorgon-glare") {
        gorgonFx.push({ kind: "glare", x: b.x, y: b.y - 28, angle: ang, radius: 210, arcSpan: 1.745, t: 0, dur: 0.30 });
        const d = Math.hypot(hero.x - b.x, (hero.y - 20) - b.y);
        if (d <= 210 + HERO_RADIUS * 0.5) petrifyHero(GORGON_PETRIFY_SEC);
        return { move: moveId, petrifyT: combat.petrifyT };
      }
      if (moveId === "gorgon-snakes") { spawnGorgonVipers(b, ang); return { move: moveId, vipers: enemies.filter((e) => !e.dead && e.role === "gorgon_viper").length }; }
      if (moveId === "gorgon-spear") { gorgonFx.push({ kind: "spear", x: b.x, y: b.y - 45, angle: ang, radius: 195, arcSpan: 2.35, t: 0, dur: 0.28 }); return { move: moveId }; }
      if (moveId === "gorgon-coil-slam") { triggerGorgonCoilSlam(b); return { move: moveId }; }
      return null;
    },
    staggerBoss() {
      const b = activeFinalBoss();
      if (!b) return null;
      const r = roles.takeDamage(b.id, 1, { knockbackX: 0, knockbackY: 0, stagger: b.actor.poise + 25 }); b.hp = r.hp;
      b.hp = b.actor.hp;
      return { state: b.actor.state, armor: armorOf(b), hp: b.hp };
    },
    moveHeroTo(x, y) {
      const r = stageMap.resolveCircleCollision(Number(x), Number(y), HERO_RADIUS);
      hero.x = r.x; hero.y = r.y;
      hero.px = hero.x; hero.py = hero.y; hero.vx = 0; hero.vy = 0;
      cam.jumpTo(hero.x, hero.y - HERO_H * 0.35);
      return { x: hero.x, y: hero.y };
    },
  };
}
