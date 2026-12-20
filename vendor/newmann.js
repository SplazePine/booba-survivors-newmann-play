/**
 * Newmann Game Engine front door (engine-frontdoor v1.8, PROPOSED 2026-12-20; v1.7 kept unchanged).
 * ONE import line for a game:  import { createEngine } from "./newmann.js" (inside vendor/);
 * Re-exports the 12 core modules (splazeloop, math-library, input-system v1.1, event-system, hit-check, weight-impact,
 * effects-system, lighting-system, sprite-system v2.7, sidescroll-camera, audio-system, ui-system v3.1) plus
 * gameplay-presets v1.1 (unified hitJuice + weight-impact, hitTarget, stepHitJuice, waveSpawner, magneticPickup),
 * entity-behaviors v1, debug-tools v1.1 (Sprite-System-only draw path), scene-manager v1, scene-system v1, and save-system v1.
 * Also instruments createEngine() with live runtime call telemetry (globalThis.__NEWMANN_CALLS__ & engine.telemetry()).
 */
import * as splazeloop from "./splazeloop.js";
import * as mathLibrary from "./math-library.js";
import * as inputSystem from "./input-system.js";
import * as eventSystem from "./event-system.js";
import * as hitCheck from "./hit-check.js";
import * as weightImpact from "./weight-impact.js";
import * as effectsSystem from "./effects-system.js";
import * as lightingSystem from "./lighting-system.js";
import * as spriteSystem from "./sprite-system.js";
import * as sidescrollCamera from "./sidescroll-camera.js";
import * as audioSystem from "./audio-system.js";
import * as uiSystem from "./ui-system-v3.1.js";
import * as gameplayPresets from "./gameplay-presets.js";
import * as entityBehaviors from "./entity-behaviors.js";
import * as debugTools from "./debug-tools.js";
import * as sceneManager from "./scene-manager.js";
import * as sceneSystem from "./scene-system.js";
import * as saveSystem from "./save-system.js";
import * as progressionSystem from "./progression-system.js";
import * as enemyRoles from "./enemy-roles.js";
import * as swarmDensity from "./swarm-density.js";
import * as waveChoreography from "./wave-choreography.js";
import * as weaponProgression from "./weapon-progression.js";
import * as survivorsMap from "./survivors-map.js";

export const FRONTDOOR_VERSION = "1.8.0-proposed";
export const modules = Object.freeze({
  splazeloop, mathLibrary, inputSystem, eventSystem, hitCheck, weightImpact, effectsSystem,
  lightingSystem, spriteSystem, sidescrollCamera, audioSystem, uiSystem, gameplayPresets, entityBehaviors,
  debugTools, sceneManager, sceneSystem, saveSystem,
});

// splazeloop
export { createLoop, PHASES, PHASE_FLUSH, hashState, hashHex, serialize, fnv1a32, lerp, lerpN, slerp, nlerp, copyState, interpState } from "./splazeloop.js";
export { mulberry32 } from "./splazeloop.js";
// math-library
export { createMath, EPS } from "./math-library.js";
// input-system v1.1 (includes pointer() readout)
export { createInput } from "./input-system.js";
export { parse as parseInput } from "./input-system.js";
// event-system
export { createEvents } from "./event-system.js";
// hit-check
export { createHits, boxOf } from "./hit-check.js";
// weight-impact
export { createImpact, hitEnergy, knockAsk } from "./weight-impact.js";
// effects-system v2 (backward-compatible with v0.1 + additive glow, 8 shapes, color-over-life, curves, trails, radial vignette, priority eviction, world/screen layering, shockwave/slash/afterimage/floatText, Bot Sight telemetry)
export { effectsSystem };
export {
  createEffects, createTrail, interpolateColor,
  BLEND_MODES, EFFECT_SHAPES, CURVES,
  DEFAULT_MAX_PARTICLES, HARD_MAX_PARTICLES,
  DEFAULT_MAX_POPUPS, DEFAULT_MAX_TRAIL_POINTS, DEFAULT_MAX_AFTERIMAGES,
} from "./effects-system.js";
// lighting-system
export { createLighting, createOrbitFireflies, createWorldLook, ambientLevel, blinkLevel, fireflyFade, dayLook, hash01 } from "./lighting-system.js";
// sprite-system v2.7 (all v2.6 exports + nameTag align/baseline + drawStrokeRect + drawEllipseStroke)
export {
  createSprites, parseClips, sheetName, SpriteSystemError, EFFECT_LIMITS, RELEASE, SUN, windAt, swaySkew, rustleStep, walksThrough, occludes, sortByY,
  createWorldFX, clipFrame, hopOffset, flapScale, breatheScale, swingCurve, bobOffset, swingAngle, alphaMask, alphaMaskFromRGBA, alphaMaskFromRows, alphaAt,
  spriteBounds, hitAlpha, hitAlphaBox, pickAlpha, OVERLAY_DEFAULTS, contactShadow, selectionRing, nameTag, popupAlpha, popupY, drawPopups, clearFrame,
  FRIEND_HEART_DEFAULTS, friendHeartY, drawFriendHeart,
  DRAW_DEFAULTS, getCanvas2D, loadAssets, drawSprite, drawSpriteFrame, drawDecal, drawTiledFloor, drawBar, drawRect,
  drawScreenFlash, drawArcStroke, drawStrokeRect, drawEllipseStroke, withTransform,
} from "./sprite-system.js";
// sidescroll-camera
export { createCamera, dampY } from "./sidescroll-camera.js";
// audio-system
export { createAudio, renderOffline } from "./audio-system.js";
// ui-system v3.1 (+ v3 + v2 peers)
export { createToasts, createDirty, createInspector, renderDom, syncText, escapeText, escapeAttr, user, ITEM, createUI3, createUI, createHud } from "./ui-system-v3.1.js";
// gameplay-presets v1.1 (unified hitJuice + weight-impact, hitTarget, stepHitJuice, waveSpawner, magneticPickup)
export { hitJuice, stepHitJuice, hitTarget, waveSpawner, magneticPickup } from "./gameplay-presets.js";
// entity-behaviors v1
export { stepBehaviors, createBehaviorRunner, attachBehavior, detachBehavior, chase, orbit, patrol, magnet, flashDecay, despawnAfter, hopBob, behaviors, BEHAVIORS } from "./entity-behaviors.js";
// debug-tools v1.1 (Sprite-System-only draw path)
export { createDebug } from "./debug-tools.js";
// scene-manager v1 (title / play / pause / over screen state machine)
export { createSceneManager, MODES as SCENE_MODES } from "./scene-manager.js";
// scene-system v1
export { createScene } from "./scene-system.js";
// save-system v1
export { createSave } from "./save-system.js";
// progression-system v1.1 (slow, deliberate Survivors progression: health, XP, rings, upgrade ledger, simulation + verifier)
// progression mulberry32 is reachable as progressionSystem.mulberry32 (named namespace export; bare mulberry32 stays splazeloop's).
export { progressionSystem };
export {
  createProgression, createHealth, createXp, createPacing, createUpgradeLedger, simulateProgression, verifyProgression,
  HOOKS as PROGRESSION_HOOKS, COMPATIBLE_VERSIONS as PROGRESSION_COMPATIBLE_VERSIONS,
} from "./progression-system.js";

// ---- v1.5: Survivors companions (Enemy Roles v1, Swarm Density v1, Wave Choreography v1) ----
// Name collisions are kept apart by namespaces: enemyRoles, swarmDensity and waveChoreography each expose every export
// of their module (including their own NAME, VERSION, STATUS and mulberry32). Bare mulberry32 stays splazeloop's.
// drawTelegraphs / telegraphDrawPlan / TELEGRAPH_STYLE / TELEGRAPH_KINDS are the Enemy Roles v1 versions (canonical);
// the Wave Choreography v1 versions use the same descriptor grammar and are reachable as waveChoreography.*.
export { enemyRoles, swarmDensity, waveChoreography };
// enemy-roles v1
export {
  STATES as ROLE_STATES, MIN_WINDUP_SEC, ROLE_MIN_WINDUP, DEFAULT_ROLES, createRoleRegistry, scaleRoleForPacing,
  createRoleActor, createRoleController, telegraphOf, createSpatialGrid, roleBehavior,
  TELEGRAPH_KINDS, TELEGRAPH_STYLE, telegraphDrawPlan, drawTelegraphs,
} from "./enemy-roles.js";
// swarm-density v1
export {
  ROLES as SWARM_ROLES, THREAT_WEIGHTS, DEFAULT_LATE_CAP, HIGH_DENSITY_LATE_CAP, DEFAULT_DENSITY_RINGS, HIGH_DENSITY_PRESET,
  createDensityTable, createFodderXpBank, createSwarmDirector, simulateDensityEconomy,
} from "./swarm-density.js";
// wave-choreography v1
export {
  PATTERNS as CHOREOGRAPHY_PATTERNS, ROLE_IDS as CHOREOGRAPHY_ROLE_IDS, MIN_WEAK_SECTOR_DEG, MIN_WARNING_LEAD_SEC,
  HARD_MAX_CONCURRENT_PATTERNS, DEFAULT_VIEWPORT as CHOREOGRAPHY_DEFAULT_VIEWPORT, weakSectorOf, DEFAULT_PATTERN_CONFIG,
  DEFAULT_BEAT_SCHEDULE, ELITE_BEAT_PATTERNS, createChoreographyDirector,
} from "./wave-choreography.js";

// ---- v1.7: Weapon, Ability & Evolution Progression (weapon-progression v1) ----
export { weaponProgression };
export {
  WEAPON_DRAFT_KINDS, DEFAULT_VISUAL_TIERS, DEFAULT_READABILITY_BUDGET,
  resolveWeaponStats, resolveVisualProfile, toEffectsConfig, estimateWeaponDps,
  createWeaponProgression, simulateWeaponProgression, verifyWeaponProgression,
} from "./weapon-progression.js";

// ---- v1.8: Survivors Dungeon & Cavern Map System (survivors-map v1) ----
export { survivorsMap };
export {
  SurvivorsMap, SURVIVORS_MAP_PRESETS,
  CELL_WALL, CELL_FLOOR_CAVERN, CELL_FLOOR_STONE, CELL_BARRICADE, CELL_PILLAR,
  createSurvivorsMap, verifySurvivorsMap,
} from "./survivors-map.js";

// ---- ergonomic scalar helpers ----
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function dist(x1, y1, x2, y2) { return Math.hypot(x2 - x1, y2 - y1); }
export function norm(x, y) { const len = Math.hypot(x, y); return len > 0 ? { x: x / len, y: y / len, len } : { x: 0, y: 0, len: 0 }; }

function _instrumentEngine(engine) {
  const counts = {};
  const track = (obj, method, key) => {
    if (!obj || typeof obj[method] !== "function") return;
    if (!(key in counts)) counts[key] = 0;
    const orig = obj[method].bind(obj);
    obj[method] = function (...args) {
      counts[key] = (counts[key] || 0) + 1;
      return orig(...args);
    };
  };
  track(engine.impact, "hit", "impact.hit");
  track(engine.fx, "burst", "fx.burst");
  track(engine.fx, "shake", "fx.shake");
  track(engine.hits, "overlaps", "hits.overlaps");
  track(engine.audio, "play", "audio.play");
  track(engine.events, "emit", "events.emit");
  track(engine.camera, "follow", "camera.follow");
  track(engine.camera, "jumpTo", "camera.follow");
  track(engine.lighting, "update", "lighting.update");
  track(engine.lighting, "draw", "lighting.update");
  track(engine.toasts, "push", "toasts.push");
  try {
    if (typeof globalThis !== "undefined") {
      globalThis.__NEWMANN_CALLS__ = counts;
    }
  } catch (_) {}
  engine.telemetry = () => Object.assign({}, counts);
  return engine;
}

/**
 * createEngine(config?) -> engine bundle.
 * config: canvas, seed, hz, viewW, viewH, input, events, effects, impact, camera, audio, lighting, debug, scenes, save, loop.
 */
export function createEngine(config = {}) {
  const c = config && typeof config === "object" ? config : {};
  const seed = Number.isFinite(c.seed) ? c.seed : 1;
  let canvas = c.canvas === undefined ? null : c.canvas;
  if (typeof canvas === "string") canvas = typeof document !== "undefined" ? document.getElementById(canvas) : null;
  const ctx = canvas ? spriteSystem.getCanvas2D(canvas) : null;
  const viewW = Number.isFinite(c.viewW) ? c.viewW : canvas && canvas.width ? canvas.width : 1280;
  const viewH = Number.isFinite(c.viewH) ? c.viewH : canvas && canvas.height ? canvas.height : 720;
  const engine = {
    version: FRONTDOOR_VERSION,
    canvas, ctx, seed, viewW, viewH,
    rng: splazeloop.mulberry32(seed),
    math: mathLibrary.createMath({ seed }),
    events: eventSystem.createEvents(c.events),
    input: typeof c.input === "string" ? inputSystem.createInput(c.input, { target: typeof window !== "undefined" ? window : undefined }) : null,
    hits: hitCheck.createHits(),
    impact: c.impact && c.impact.masses ? weightImpact.createImpact({ rng: splazeloop.mulberry32(seed + 101), ...c.impact }) : null,
    fx: effectsSystem.createEffects({ seed: seed + 202, ...(c.effects || {}) }),
    audio: c.audio !== undefined ? audioSystem.createAudio(c.audio) : null,
    toasts: uiSystem.createToasts({ max: 3, ttl: 2.8 }),
    camera: c.camera ? sidescrollCamera.createCamera({ viewW, viewH, ...c.camera }) : null,
    lighting: ctx && c.lighting !== false ? lightingSystem.createLighting(ctx, { width: viewW, height: viewH, ...(c.lighting || {}) }) : null,
    debug: c.debug === false ? null : debugTools.createDebug(typeof c.debug === "object" ? Object.assign({ sprite: spriteSystem }, c.debug) : { sprite: spriteSystem, visible: c.debug === true }),
    scenes: c.scenes ? sceneManager.createSceneManager(typeof c.scenes === "object" ? c.scenes : {}) : null,
    save: c.save ? saveSystem.createSave(typeof c.save === "object" ? c.save : { name: typeof c.save === "string" ? c.save : "game" }) : null,
    modules,
    draw: Object.freeze({
      clearFrame: spriteSystem.clearFrame, drawSprite: spriteSystem.drawSprite, drawSpriteFrame: spriteSystem.drawSpriteFrame, drawDecal: spriteSystem.drawDecal,
      drawTiledFloor: spriteSystem.drawTiledFloor, drawBar: spriteSystem.drawBar, drawRect: spriteSystem.drawRect, drawScreenFlash: spriteSystem.drawScreenFlash,
      drawArcStroke: spriteSystem.drawArcStroke, drawStrokeRect: spriteSystem.drawStrokeRect, drawEllipseStroke: spriteSystem.drawEllipseStroke,
      nameTag: spriteSystem.nameTag, withTransform: spriteSystem.withTransform, contactShadow: spriteSystem.contactShadow, drawPopups: spriteSystem.drawPopups,
    }),
    loadAssets: spriteSystem.loadAssets,
  };
  engine.loop = splazeloop.createLoop({ hz: Number.isFinite(c.hz) ? c.hz : 60, maxSteps: 6, seed, visibility: null, ...(c.loop || {}) });
  _instrumentEngine(engine);
  if (engine.debug) {
    engine.debug.attachLoop(engine.loop);
    if (engine.input) engine.debug.setInput(engine.input);
    if (engine.camera) engine.debug.setCamera(engine.camera);
    if (typeof engine.telemetry === "function") engine.debug.setTelemetry(engine.telemetry);
  }
  try {
    if (typeof globalThis !== "undefined") {
      globalThis.__NEWMANN_ENGINE__ = engine;
      globalThis.__NEWMANN_DEBUG__ = engine.debug;
    }
  } catch (_) {}
  return engine;
}

export default { createEngine, modules, clamp, lerp: splazeloop.lerp, dist, norm, FRONTDOOR_VERSION };
