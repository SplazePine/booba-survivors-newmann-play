/**
 * Newmann Game Engine front door (engine-frontdoor v1, PROPOSED, not DONE).
 * ONE import line for a game:  import { createEngine } from "./newmann.js" (inside vendor/);
 * Re-exports the 12 core modules (splazeloop, math-library, input-system, event-system, hit-check, weight-impact,
 * effects-system, lighting-system, sprite-system v2.6, sidescroll-camera, audio-system, ui-system v3.1) plus
 * gameplay-presets v1 (hitJuice, stepHitJuice, waveSpawner, magneticPickup) and entity-behaviors v1 (behavior runner +
 * chase, orbit, patrol, magnet, flashDecay, despawnAfter, hopBob), and resolves
 * their peer files (ui-system-v3.js, ui-system.js) by sitting beside them in vendor/. The module files are unmodified,
 * book-identical copies; this file only re-exports them and adds small helpers.
 * Names that several modules share (NAME, VERSION, DEFAULTS, parse, create, rng, mulberry32, parseColor, STEP) are NOT
 * re-exported bare: read them from the module namespace, e.g. modules.lighting.parseColor.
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

export const FRONTDOOR_VERSION = "0.1.0-proposed";
export const modules = Object.freeze({
  splazeloop, mathLibrary, inputSystem, eventSystem, hitCheck, weightImpact, effectsSystem,
  lightingSystem, spriteSystem, sidescrollCamera, audioSystem, uiSystem, gameplayPresets, entityBehaviors,
});

// splazeloop
export { createLoop, PHASES, PHASE_FLUSH, hashState, hashHex, serialize, fnv1a32, lerp, lerpN, slerp, nlerp, copyState, interpState } from "./splazeloop.js";
export { mulberry32 } from "./splazeloop.js";
// math-library
export { createMath, EPS } from "./math-library.js";
// input-system
export { createInput } from "./input-system.js";
export { parse as parseInput } from "./input-system.js";
// event-system
export { createEvents } from "./event-system.js";
// hit-check
export { createHits, boxOf } from "./hit-check.js";
// weight-impact
export { createImpact, hitEnergy, knockAsk } from "./weight-impact.js";
// effects-system
export { createEffects } from "./effects-system.js";
// lighting-system
export { createLighting, createOrbitFireflies, createWorldLook, ambientLevel, blinkLevel, fireflyFade, dayLook, hash01 } from "./lighting-system.js";
// sprite-system v2.6 (all v2.5 exports + v2.6 draw helpers)
export {
  createSprites, parseClips, sheetName, SpriteSystemError, EFFECT_LIMITS, RELEASE, SUN, windAt, swaySkew, rustleStep, walksThrough, occludes, sortByY,
  createWorldFX, clipFrame, hopOffset, flapScale, breatheScale, swingCurve, bobOffset, swingAngle, alphaMask, alphaMaskFromRGBA, alphaMaskFromRows, alphaAt,
  spriteBounds, hitAlpha, hitAlphaBox, pickAlpha, OVERLAY_DEFAULTS, contactShadow, selectionRing, nameTag, popupAlpha, popupY, drawPopups, clearFrame,
  FRIEND_HEART_DEFAULTS, friendHeartY, drawFriendHeart,
  DRAW_RELEASE, DRAW_DEFAULTS, getCanvas2D, loadAssets, drawSprite, drawSpriteFrame, drawDecal, drawTiledFloor, drawBar, drawRect, drawScreenFlash, drawArcStroke, withTransform,
} from "./sprite-system.js";
// sidescroll-camera
export { createCamera, dampY } from "./sidescroll-camera.js";
// audio-system
export { createAudio, renderOffline } from "./audio-system.js";
// ui-system v3.1 (+ v3 + v2 peers)
export { createToasts, createDirty, createInspector, renderDom, syncText, escapeText, escapeAttr, user, ITEM, createUI3, createUI, createHud } from "./ui-system-v3.1.js";

// gameplay-presets v1 (hitJuice + stepHitJuice, waveSpawner, magneticPickup). Its mulberry32 is NOT re-exported bare because
// splazeloop's mulberry32 already is; read it as modules.gameplayPresets.mulberry32.
export { hitJuice, stepHitJuice, waveSpawner, magneticPickup } from "./gameplay-presets.js";

// entity-behaviors v1 (runner + 7 behavior builders). Shared metadata names (NAME, VERSION, STATUS, DEFAULTS) are not
// re-exported bare; read them as modules.entityBehaviors.NAME etc.
export { stepBehaviors, createBehaviorRunner, attachBehavior, detachBehavior, chase, orbit, patrol, magnet, flashDecay, despawnAfter, hopBob, behaviors, BEHAVIORS } from "./entity-behaviors.js";

// ---- ergonomic scalar helpers (the math-library keeps these on its vector objects; games kept rewriting them by hand) ----
/** clamp(v, lo, hi): v limited to [lo, hi]. */
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
/** dist(x1, y1, x2, y2): straight-line distance between two points. */
export function dist(x1, y1, x2, y2) { return Math.hypot(x2 - x1, y2 - y1); }
/** norm(x, y) -> { x, y, len }: unit vector plus the original length (zero vector stays zero). */
export function norm(x, y) { const len = Math.hypot(x, y); return len > 0 ? { x: x / len, y: y / len, len } : { x: 0, y: 0, len: 0 }; }

/**
 * createEngine(config?) -> engine bundle.
 * config: canvas (element or element id, optional), seed (default 1), hz (default 60), viewW, viewH, input (action map text, optional),
 *         events, effects, impact, camera, audio, lighting (option objects passed to each factory, optional), loop (options for createLoop).
 * Returns { version, canvas, ctx, seed, rng, math, events, input, hits, impact, fx, audio, toasts, camera, lighting, loop, modules, draw }
 * ctx is null when no canvas is given. camera/lighting are null unless config.camera / config.lighting (or a canvas, for lighting) is given.
 * loop is created but NOT started: call engine.loop.start() when assets are ready.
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
    modules,
    draw: Object.freeze({
      clearFrame: spriteSystem.clearFrame, drawSprite: spriteSystem.drawSprite, drawSpriteFrame: spriteSystem.drawSpriteFrame, drawDecal: spriteSystem.drawDecal,
      drawTiledFloor: spriteSystem.drawTiledFloor, drawBar: spriteSystem.drawBar, drawRect: spriteSystem.drawRect, drawScreenFlash: spriteSystem.drawScreenFlash,
      drawArcStroke: spriteSystem.drawArcStroke, withTransform: spriteSystem.withTransform, contactShadow: spriteSystem.contactShadow, drawPopups: spriteSystem.drawPopups,
    }),
    loadAssets: spriteSystem.loadAssets,
  };
  engine.loop = splazeloop.createLoop({ hz: Number.isFinite(c.hz) ? c.hz : 60, maxSteps: 6, seed, visibility: null, ...(c.loop || {}) });
  return engine;
}

export default { createEngine, modules, clamp, lerp: splazeloop.lerp, dist, norm, FRONTDOOR_VERSION };
