// Booba Survivors - STRIPPED CORE (2026-12-22): floor tiles, velvet rope perimeter, and Crimson only.
// Splaze: "i want to strip it all down. only the floortiles, ropes, and waifu. remove everything else because we will rebuild."
// ONE import line brings in the whole engine through the front door ./vendor/newmann.js. Everything is drawn with
// Sprite System draw helpers (drawTiledFloor / drawSprite / drawDecal / withTransform): draw=0, no ctx.filter, no getImageData.
import {
  createEngine, clamp, lerp, norm,
  clearFrame, drawTiledFloor, drawSprite, drawDecal, withTransform, sortByY, bobOffset, loadAssets,
} from "./vendor/newmann.js";

const VIEW_W = 960, VIEW_H = 540;
// Rectangular arena, world px. The floor is exactly [0, ARENA_W] x [0, ARENA_H]; outside is the solid dark void.
const ARENA_W = 2000, ARENA_H = 1500;
const VOID = "#0c0608";
const FLOOR_TILE = 320;            // floor-stone-a.png (1024 px, seamless) drawn at 320 world px per repeat

// Velvet stanchion perimeter (Option 3: antique gold museum stanchions + sagging crimson velvet ropes)
const POST_H = 76;                 // drawn post height (world px)
const SPACING = 125;               // target post-to-post spacing
const ROPE_ATTACH = 0.36;          // rope hook height as a fraction of post height above the post base

// Crimson
const HERO_H = 104;
const HERO_SPEED = 230;
const HERO_RADIUS = 16;            // foot radius used for the rope-perimeter clamp

const params = new URLSearchParams(location.search);
const SEED = Number(params.get("seed") || 42);

const E = createEngine({
  canvas: "c", seed: SEED, viewW: VIEW_W, viewH: VIEW_H,
  input: [
    "action left KeyA ArrowLeft",
    "action right KeyD ArrowRight",
    "action up KeyW ArrowUp",
    "action down KeyS ArrowDown",
  ].join("\n"),
  // No camera bounds: near an edge the camera keeps following Crimson, so the full stanchions, ropes and the void past them stay in view.
  camera: { mode: "free", x: ARENA_W / 2, y: ARENA_H / 2, free: { followEase: 0.0008 } },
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
  x: ARENA_W / 2, y: ARENA_H / 2, px: ARENA_W / 2, py: ARENA_H / 2,
  vx: 0, vy: 0, facing: 1, moving: false, walkT: 0,
};
const BOUNDS = Object.freeze({
  minX: HERO_RADIUS, maxX: ARENA_W - HERO_RADIUS,
  minY: HERO_RADIUS + 6, maxY: ARENA_H - HERO_RADIUS + 4,
});
let tick = 0;
let prevCamX = cam.x, prevCamY = cam.y;
let mode = "loading";
const stats = { frames: 0, drawCount: 0, posts: 0, ropesH: 0, ropesV: 0, lastDraws: {} };

// ======================= Perimeter layout =======================
const posts = [];
const ropes = [];
function buildPerimeter() {
  const seen = new Set();
  const addPost = (x, y, side) => {
    const k = Math.round(x) + "," + Math.round(y);
    if (seen.has(k)) return;
    seen.add(k);
    posts.push({ x, y, side });
  };
  const runs = [
    { axis: "h", side: "north", x0: 0, y0: 0, x1: ARENA_W, y1: 0 },
    { axis: "h", side: "south", x0: 0, y0: ARENA_H, x1: ARENA_W, y1: ARENA_H },
    { axis: "v", side: "west", x0: 0, y0: 0, x1: 0, y1: ARENA_H },
    { axis: "v", side: "east", x0: ARENA_W, y0: 0, x1: ARENA_W, y1: ARENA_H },
  ];
  for (const run of runs) {
    const len = run.axis === "h" ? run.x1 - run.x0 : run.y1 - run.y0;
    const n = Math.max(1, Math.round(len / SPACING));
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const pt = { x: run.x0 + (run.x1 - run.x0) * t, y: run.y0 + (run.y1 - run.y0) * t };
      addPost(pt.x, pt.y, run.side);
      if (prev) ropes.push({ axis: run.axis, side: run.side, ax: prev.x, ay: prev.y, bx: pt.x, by: pt.y });
      prev = pt;
    }
  }
  stats.posts = posts.length;
  stats.ropesH = ropes.filter((r) => r.axis === "h").length;
  stats.ropesV = ropes.filter((r) => r.axis === "v").length;
}
buildPerimeter();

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
  hero.x = clamp(hero.x + hero.vx * dt, BOUNDS.minX, BOUNDS.maxX);
  hero.y = clamp(hero.y + hero.vy * dt, BOUNDS.minY, BOUNDS.maxY);
  if (hero.x === BOUNDS.minX || hero.x === BOUNDS.maxX) hero.vx = 0;
  if (hero.y === BOUNDS.minY || hero.y === BOUNDS.maxY) hero.vy = 0;
  if (mx < 0) hero.facing = -1; else if (mx > 0) hero.facing = 1;
  hero.moving = moving;
  if (moving) hero.walkT += dt;

  cam.follow(hero.x, hero.y - HERO_H * 0.35);
  cam.pan(dt, 0, 0);
}

// ======================= Render =======================
function drawPostShadows() {
  if (!IMG.shadow) return;
  const pw = postWidth();
  for (const p of posts) drawDecal(ctx, IMG.shadow, Math.round(p.x) + 2, Math.round(p.y) + 3, pw * 1.35, pw * 0.55, 0.55);
}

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
    const top = y0 - POST_H * 0.30;
    const bot = y1 - POST_H * 0.62;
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
  // Pure raw sprite: no tint, no flash, no filter, no rim.
  drawSprite(ctx, img, hx, hy - Math.abs(bob), { w, h: HERO_H, anchorY: 1, flipX: hero.facing < 0 });
}

function render(alpha) {
  const a = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1;
  const hx = lerp(hero.px, hero.x, a), hy = lerp(hero.py, hero.y, a);
  const cx = lerp(prevCamX, cam.x, a), cy = lerp(prevCamY, cam.y, a);
  const vx = cx - VIEW_W / 2, vy = cy - VIEW_H / 2;

  clearFrame(ctx, VIEW_W, VIEW_H, VOID);
  let draws = 0;
  withTransform(ctx, -Math.round(vx), -Math.round(vy), 0, 1, 1, () => {
    // Layer 1: seamless stone floor tiles, only inside the arena.
    draws += drawTiledFloor(ctx, IMG.floorStoneA, vx, vy, VIEW_W, VIEW_H, FLOOR_TILE, ARENA_W, ARENA_H) || 0;
    // Layer 2 (ground): soft contact shadows under every stanchion.
    drawPostShadows();
    // Layer 2 + 3: ropes, posts and Crimson, Y-sorted so Crimson walks behind the south rope and in front of the north rope.
    const items = [];
    for (const r of ropes) {
      // Horizontal ropes sort at their baseline; vertical ropes sort at their lower end so the lower post overlaps them.
      const sy = r.axis === "h" ? r.ay - 0.5 : Math.max(r.ay, r.by) - 0.5;
      items.push({ kind: "rope", r, sy });
    }
    for (const p of posts) items.push({ kind: "post", p, sy: p.y });
    items.push({ kind: "hero", sy: hy });
    for (const it of sortByY(items, (d) => d.sy)) {
      if (it.kind === "rope") drawRope(it.r);
      else if (it.kind === "post") drawPost(it.p);
      else drawHero(hx, hy);
      draws++;
    }
  });
  stats.frames++;
  stats.drawCount = draws;
}

// ======================= Boot =======================
loadAssets(ART).then((imgs) => {
  IMG = imgs;
  cam.jumpTo ? cam.jumpTo(hero.x, hero.y - HERO_H * 0.35) : null;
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

// ======================= Tiny read-only diagnostic hook for bend tests =======================
if (typeof window !== "undefined") {
  window.__booba = {
    snapshot() {
      const st = loop.stats || {};
      return {
        mode, tick,
        x: hero.x, y: hero.y, vx: hero.vx, vy: hero.vy, facing: hero.facing, moving: hero.moving,
        arena: { x: 0, y: 0, w: ARENA_W, h: ARENA_H },
        bounds: { ...BOUNDS },
        camera: { x: cam.x, y: cam.y },
        fps: st.fps || 0,
        drawCount: stats.drawCount,
        renderedFrames: stats.frames,
        perimeter: { posts: stats.posts, ropesH: stats.ropesH, ropesV: stats.ropesV },
        layers: ["floor-stone-a", "velvet-stanchions-ropes", "crimson"],
      };
    },
    moveHeroTo(x, y) {
      hero.x = clamp(Number(x), BOUNDS.minX, BOUNDS.maxX);
      hero.y = clamp(Number(y), BOUNDS.minY, BOUNDS.maxY);
      hero.px = hero.x; hero.py = hero.y; hero.vx = 0; hero.vy = 0;
      return { x: hero.x, y: hero.y };
    },
  };
}
