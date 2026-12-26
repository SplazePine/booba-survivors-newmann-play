/**
 * Newmann Game Engine front door (engine-frontdoor v1.13, PROPOSED 2026-12-20; v1.12 kept unchanged).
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
import * as animationSystem from "./animation-system.js";
import * as combatMastery from "./combat-mastery.js";
import * as spatialGrid from "./spatial-grid.js";
import * as smartTile from "./smart-tile.js";
import * as spriteMeshDeformer from "./sprite-mesh-deformer.js";

export const FRONTDOOR_VERSION = "1.18.0-proposed";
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
  resolveSocket, drawSocketedChild, drawSocketedChildFrame, drawWithSockets, socketLayerKey,
} from "./sprite-system.js";
// sidescroll-camera
export { createCamera, dampY } from "./sidescroll-camera.js";
// audio-system v1.3 (all v1.2 exports + rapid-pickup pitch chains + Grok Voice xAI TTS runtime hook)
export { audioSystem };
export { createAudio, renderOffline, PITCH_CHAIN, GROK_VOICES, isGrokVoice, createPitchChain, createGrokVoice } from "./audio-system.js";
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

// ---- v1.8 / v1.9 / v1.10 / v1.11 / v1.14: Survivors Dungeon & Cavern Map System (survivors-map v1.4) ----
export { survivorsMap };
export {
  SurvivorsMap, SURVIVORS_MAP_PRESETS, DIAGNOSTIC_THRESHOLDS, DEFAULT_PRESET_LABELS,
  DEFAULT_IGNORE_STATES, DEFAULT_STATIONARY_ROLES,
  FLOOR_ZONE_STONE, FLOOR_ZONE_PERIMETER, FLOOR_ZONE_CARPET, FLOOR_ZONE_DAIS,
  ROOM_TEMPLATES, ROOM_STYLES, DEFAULT_LIGHT_SHAFT_COLORS,
  CELL_WALL, CELL_FLOOR_CAVERN, CELL_FLOOR_STONE, CELL_BARRICADE, CELL_PILLAR,
  deriveThemePalette, createSurvivorsMap, verifySurvivorsMap, benchmarkSurvivorsMapSeeds,
} from "./survivors-map.js";

// ---- v1.12: wire existing sealed tools (Side-Scroll Camera v1.1, Animation System v1, UI System v3.1, Combat Mastery v1) ----
// Side-Scroll Camera v1.1 (sidescroll-camera.js, vendored since v1.0): createCamera + dampY stay bare; the whole module
// (DEFAULTS, VERSION, NAME, STEP) is reachable as sidescrollCamera. Top-down free-pan: createCamera({ mode: "free", ... }).
export { sidescrollCamera };
// UI System v3.1 (+ v3 + v2 peers, vendored since v1.0): the whole module is reachable as uiSystem. v3.1 panel/inspector/toast
// renderers and the v3 helpers below are re-exported bare; NAME, VERSION, STEP, TIERS, LAYERS, create and fnv1a stay inside
// uiSystem so no existing bare export changes meaning.
export { uiSystem };
export {
  itemHtml, panelBodyHtml, panelTab, panelHtml, tabsHtml, chipsHtml, inspectorHtml, inspectorKey,
  ESCAPE_MODES, PANEL_ITEM_KINDS, TOAST_DEFAULTS, INSPECTOR_DEFAULTS, V31_NAME, V31_VERSION, V3_NAME, V3_VERSION,
  tabularLayout, baselineAlign, springStep, contrastRatio, over, stableJSON,
  parseMenu, parseHud, parse as parseUI, HUD_DEFAULTS, HUD_ANCHORS,
} from "./ui-system-v3.1.js";
// Animation System v1 (animation-system.js, new in v1.12): sprite frame clips, frame events, tweens + easing, 2-bone IK.
// animationSystem.create is the alias of createAnimation; NAME, VERSION, STEP and EPS stay inside animationSystem.
export { animationSystem };
export {
  createAnimation, parse as parseAnimation, twoBoneIK, ease, validEase, normalizeEase,
  clipTotal, clipPos, frameAt, frameEntries, wrapPi, lerpAngle,
} from "./animation-system.js";
// Combat Mastery v1 (combat-mastery.js, new in v1.12): move state machine, tells/windups, parry/guard/dodge, hitstop events,
// gear-feel physics patch. Bare STATES stays Combat Mastery's; Enemy Roles states stay ROLE_STATES.
export { combatMastery };
export {
  createCombat, recoveryCurve, hashString as combatHashString,
  STATES as COMBAT_STATES, TIERS as COMBAT_TIERS, RULES as COMBAT_RULES, FUNDAMENTALS as COMBAT_FUNDAMENTALS,
  PHYS_BASE as COMBAT_PHYS_BASE, PHYS_BOUNDS as COMBAT_PHYS_BOUNDS, DEFAULTS as COMBAT_DEFAULTS,
  TIER_WEIGHT_PCT, TIER_DAMAGE_PCT, TIER_COOLDOWN_PCT, TIER_PALETTE,
} from "./combat-mastery.js";

// ---- v1.13: Spatial Grid v1 (spatial-grid.js) + Audio System v1.3 (audio-system.js) ----
// Bare createSpatialGrid stays Enemy Roles v1's so all v1.5-v1.12 floor checks remain 100% unchanged.
// Spatial Grid v1's uniform spatial hash grid and object pool are exposed via the spatialGrid namespace
// (spatialGrid.createSpatialGrid, spatialGrid.createPool, spatialGrid.DEFAULT_CELL_SIZE) plus direct bare
// exports createSpatialHashGrid, createPool, and DEFAULT_CELL_SIZE.
export { spatialGrid };
export { createSpatialGrid as createSpatialHashGrid, createPool, DEFAULT_CELL_SIZE } from "./spatial-grid.js";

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

    // v1.9 Bot Sight (?cam=1) SurvivorsMap overlay attachment (keeps game.js strictly draw=0)
    // Patch: E.debug.draw/drawOverlay run in SCREEN space, and E.camera stores the camera CENTRE.
    // The hook resolves the view top-left, draws the 6 world layers translated into screen space, and keeps the HUD strip in screen space.
    let _attachedMap = null;
    let _attachedAnalyzer = null;
    let _attachedMapOpts = {};
    let _mapOverlayDraws = 0;
    const _origDraw = typeof engine.debug.draw === "function" ? engine.debug.draw.bind(engine.debug) : null;
    const _origDrawOverlay = typeof engine.debug.drawOverlay === "function" ? engine.debug.drawOverlay.bind(engine.debug) : null;
    const _fin = (v) => typeof v === "number" && Number.isFinite(v);
    engine.debug.attachMap = function attachMap(map, analyzer = null, opts = {}) {
      _attachedMap = map || null;
      _attachedAnalyzer = analyzer || null;
      _attachedMapOpts = opts && typeof opts === "object" ? Object.assign({}, opts) : {};
      return engine.debug;
    };
    engine.debug.detachMap = function detachMap() {
      _attachedMap = null;
      _attachedAnalyzer = null;
      _attachedMapOpts = {};
      return engine.debug;
    };
    engine.debug.getAttachedMap = function getAttachedMap() {
      return { map: _attachedMap, analyzer: _attachedAnalyzer, opts: _attachedMapOpts };
    };
    function _debugVisible() {
      if (typeof engine.debug.visible === "function") return !!engine.debug.visible();
      if (typeof engine.debug.isVisible === "function") return !!engine.debug.isVisible();
      return true;
    }
    function _resolveViewTopLeft(vw, vh, dOpts, o) {
      // Returns { x, y, source } top-left in world coordinates.
      const camOpt = o.camera && typeof o.camera === "object" ? o.camera : dOpts.camera && typeof dOpts.camera === "object" ? dOpts.camera : null;
      const origin = typeof o.cameraOrigin === "string" ? o.cameraOrigin : null;
      if (_fin(o.viewX) && _fin(o.viewY)) return { x: o.viewX, y: o.viewY, source: "opts.view" };
      if (camOpt && _fin(camOpt.x) && _fin(camOpt.y)) {
        const co = origin || (typeof camOpt.origin === "string" ? camOpt.origin : "center");
        return co === "topLeft" ? { x: camOpt.x, y: camOpt.y, source: "opts.camera" } : { x: camOpt.x - vw / 2, y: camOpt.y - vh / 2, source: "opts.camera" };
      }
      if (_fin(dOpts.viewX) && _fin(dOpts.viewY) && origin !== "center") return { x: dOpts.viewX, y: dOpts.viewY, source: "drawOpts.view" };
      const ec = engine.camera;
      if (ec && _fin(ec.x) && _fin(ec.y)) {
        return origin === "topLeft" ? { x: ec.x, y: ec.y, source: "engine.camera" } : { x: ec.x - vw / 2, y: ec.y - vh / 2, source: "engine.camera" };
      }
      if (ec && typeof ec.view === "function") {
        // Side-scroll mode exposes no x/y; view() reports the centre (x, y) and the top-left (left, top).
        try {
          const v = ec.view();
          if (v && _fin(v.left) && _fin(v.top) && origin !== "center") return { x: v.left, y: v.top, source: "engine.camera.view" };
          if (v && _fin(v.x) && _fin(v.y)) return origin === "topLeft" ? { x: v.x, y: v.y, source: "engine.camera.view" } : { x: v.x - vw / 2, y: v.y - vh / 2, source: "engine.camera.view" };
        } catch (_) {}
      }
      if (_fin(dOpts.viewX) && _fin(dOpts.viewY)) return { x: dOpts.viewX, y: dOpts.viewY, source: "drawOpts.view" };
      return { x: 0, y: 0, source: "none" };
    }
    function _drawAttachedMapOverlay(ctxArg, viewWArg, viewHArg, drawOptsArg) {
      if (!_attachedMap || typeof _attachedMap.drawDebugOverlay !== "function" || !ctxArg) return null;
      if (!_debugVisible()) return null;
      const dOpts = drawOptsArg && typeof drawOptsArg === "object" ? drawOptsArg : {};
      const vw = _fin(viewWArg) && viewWArg > 0 ? viewWArg : engine.viewW;
      const vh = _fin(viewHArg) && viewHArg > 0 ? viewHArg : engine.viewH;
      const o = Object.assign({}, _attachedMapOpts, dOpts.mapOverlay && typeof dOpts.mapOverlay === "object" ? dOpts.mapOverlay : {});
      const tl = _resolveViewTopLeft(vw, vh, dOpts, o);
      const worldSpace = o.worldSpace === true;
      const overlayOpts = Object.assign({}, o, {
        cameraOrigin: "topLeft",
        worldSpace,
        analyzer: o.analyzer || _attachedAnalyzer || undefined,
      });
      delete overlayOpts.camera;
      const res = _attachedMap.drawDebugOverlay(ctxArg, { x: tl.x, y: tl.y, w: vw, h: vh }, overlayOpts);
      _mapOverlayDraws++;
      engine.debug.lastMapOverlay = Object.assign({ viewSource: tl.source }, res || {});
      return res;
    }
    engine.debug.drawMapOverlay = function drawMapOverlay(ctxArg, viewWArg, viewHArg, drawOptsArg) {
      return _drawAttachedMapOverlay(ctxArg, viewWArg, viewHArg, drawOptsArg);
    };
    engine.debug.mapOverlayDrawCount = function mapOverlayDrawCount() { return _mapOverlayDraws; };
    if (_origDraw) {
      engine.debug.draw = function drawWithMapOverlay(ctxArg, viewWArg, viewHArg, drawOptsArg) {
        const r = _origDraw(ctxArg, viewWArg, viewHArg, drawOptsArg);
        _drawAttachedMapOverlay(ctxArg, viewWArg, viewHArg, drawOptsArg);
        return r;
      };
    }
    if (_origDrawOverlay) {
      engine.debug.drawOverlay = _origDrawOverlay === _origDraw && _origDraw
        ? engine.debug.draw
        : function drawOverlayWithMapOverlay(ctxArg, viewWArg, viewHArg, drawOptsArg) {
            const r = _origDrawOverlay(ctxArg, viewWArg, viewHArg, drawOptsArg);
            _drawAttachedMapOverlay(ctxArg, viewWArg, viewHArg, drawOptsArg);
            return r;
          };
    }
    engine.botSight = Object.freeze({
      attachMap: engine.debug.attachMap,
      detachMap: engine.debug.detachMap,
      getAttachedMap: engine.debug.getAttachedMap,
      drawMapOverlay: engine.debug.drawMapOverlay,
    });
  }
  try {
    if (typeof globalThis !== "undefined") {
      globalThis.__NEWMANN_ENGINE__ = engine;
      globalThis.__NEWMANN_DEBUG__ = engine.debug;
    }
  } catch (_) {}
  return engine;
}

// ---- v1.15: Smart Tile System v1.2.1 (smart-tile-v1-20261221) ----
export { smartTile };
export {
  SMART_TILE_SCHEMA_PACK, SMART_TILE_SCHEMA_LOCK, WEAR_SIZE, CA_STATE,
  validateSmartTilePackManifest, loadSmartTilePack, computeLightBins,
  createCellularAutomata, createSmartTileRenderer, combineAB, createSmartTileBridge,
} from "./smart-tile.js";

// ---- v1.16: Sprite Mesh Deformer v1 upgraded (sprite-mesh-deformer-v1-20261221) ----
// Vendored byte-for-byte as vendor/sprite-mesh-deformer.js. Namespace spriteMeshDeformer plus every named export
// (none collide with existing front door names; the deformer's own default export stays inside the namespace).
export { spriteMeshDeformer };
export {
  createMeshGrid, resetMesh, cloneMesh, applyJellyBounce, applyLiquidSlosh, applyBendSway, applyTurn25D,
  applyCageOffsets, clampDisplacement, computeMaxDisplacement, computeMeshBounds, lockFootPlant, measureFootPlant,
  checkMeshWinding, preventFoldOver, drawDeformedSprite, createPresetDriver, createSpriteMeshDeformer,
  applyHitRecoil, applySwingFollowThrough, MESH_PRESETS, getScratchCanvasInfo,
  sampleMeshSocket, sampleMeshSockets, SOCKET_RELEASE,
  SPRITE_MESH_DEFORMER_VERSION, DEFAULT_MAX_DISPLACEMENT, DEFAULT_BLEED_PX,
} from "./sprite-mesh-deformer.js";

export default { createEngine, modules, smartTile, spriteMeshDeformer, clamp, lerp: splazeloop.lerp, dist, norm, FRONTDOOR_VERSION };

