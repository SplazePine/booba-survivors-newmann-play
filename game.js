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
  createAudio, createSave, mulberry32,
  // Crimson combo animation (2026-12-25): sprite-mesh swing follow-through + hit recoil.
  createMeshGrid, resetMesh, drawDeformedSprite, applyHitRecoil, applySwingFollowThrough, applyBendSway, applyJellyBounce, applyCageOffsets, MESH_PRESETS,
  // Crimson socketed sword (?v=crimsonsockets1, 2026-12-26): Sprite Mesh Deformer v1.1 hand socket + Sprite System v2.8 socketed child.
  sampleMeshSocket, resolveSocket, drawSocketedChildFrame,
} from "./vendor/newmann.js";
import * as SPRITE_HELPERS from "./vendor/newmann.js";
// Stage registry & resolver: every stage supplies its own declarative config (map, floor, abyss, perimeter, hero, enemies, enforcers, boss, traps, simps, music).
import { STAGES, resolveStageConfig, SCARLET_NAVE } from "./stages/index.js";
// Crimson voice lines (2026-12-28): single-slot voice channel, so no two voice lines ever overlap.
import { createVoiceChannel } from "./audio/voice-channel.js";

const VIEW_W = 960, VIEW_H = 540;
const params = new URLSearchParams(location.search);
const SEED = Number(params.get("seed") || 42);
const HAS_STAGE_PARAM = params.has("stage") && String(params.get("stage") || "").trim().length > 0;
const STAGE_SELECT_MODE = !HAS_STAGE_PARAM;
const STAGE_PARAM = (params.get("stage") || "nave").toLowerCase();
const STAGE = resolveStageConfig(STAGE_PARAM);

// ======================= Stage Select & Progression (Engine Save System v1) =======================
const progressSave = createSave({ name: "booba-survivors-progress" });
const STAGE_ORDER = Object.freeze(["nave", "cloister", "conservatory"]);


// ======================= Permanent Upgrades: gold, meta save, shop, run summary (2026-12-28) =======================
// Gold dropped by enemies on every stage is collected during a run and banked into the meta save when the run ends
// (death or victory). Banked gold buys permanent upgrades in the shop off Stage Select (button or U).
const metaSave = createSave({ name: "booba-survivors-meta" });
const META_UPGRADES = Object.freeze([
  Object.freeze({ id: "vitality", name: "VITALITY", icon: "upgradeVitality", costs: Object.freeze([40, 60, 90, 130, 180]), per: 2, desc: (r) => "+" + (2 * r) + " MAX HP" , step: "+2 MAX HP PER RANK" }),
  Object.freeze({ id: "might", name: "MIGHT", icon: "upgradeMight", costs: Object.freeze([45, 70, 100, 140, 190]), per: 0.06, desc: (r) => "+" + Math.round(6 * r) + "% DAMAGE", step: "+6% DAMAGE PER RANK" }),
  Object.freeze({ id: "swift", name: "SWIFT", icon: "upgradeSwift", costs: Object.freeze([40, 60, 90, 130, 180]), per: 0.04, desc: (r) => "+" + Math.round(4 * r) + "% MOVE SPEED", step: "+4% MOVE SPEED PER RANK" }),
  Object.freeze({ id: "magnet", name: "MAGNET", icon: "upgradeMagnet", costs: Object.freeze([35, 55, 85, 120, 165]), per: 0.10, desc: (r) => "+" + Math.round(10 * r) + "% PICKUP RANGE", step: "+10% PICKUP RANGE PER RANK" }),
  Object.freeze({ id: "wisdom", name: "WISDOM", icon: "upgradeWisdom", costs: Object.freeze([38, 58, 88, 125, 170]), per: 0.08, desc: (r) => "+" + Math.round(8 * r) + "% XP GAIN", step: "+8% XP GAIN PER RANK" }),
]);
const META_IDS = META_UPGRADES.map((u) => u.id);
function metaInt(v) { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; }
function metaReadGold() { return metaInt(metaSave.read("gold")); }
function metaReadUpgrades() {
  const raw = metaSave.read("upgrades");
  const out = { vitality: 0, might: 0, swift: 0, magnet: 0, wisdom: 0 };
  if (raw && typeof raw === "object") for (const u of META_UPGRADES) out[u.id] = Math.min(u.costs.length, metaInt(raw[u.id]));
  return out;
}
function metaReadBest() {
  const raw = metaSave.read("bestTimes");
  const out = { nave: 0, cloister: 0, conservatory: 0 };
  if (raw && typeof raw === "object") for (const id of STAGE_ORDER) { const n = Number(raw[id]); out[id] = Number.isFinite(n) && n > 0 ? n : 0; }
  return out;
}
const META_RANKS = metaReadUpgrades();
const META = Object.freeze({
  bonusHp: META_RANKS.vitality * 2,
  damageMul: 1 + 0.06 * META_RANKS.might,
  speedMul: 1 + 0.04 * META_RANKS.swift,
  pickupMul: 1 + 0.10 * META_RANKS.magnet,
  xpMul: 1 + 0.08 * META_RANKS.wisdom,
});
const meta = {
  runGold: 0, bankedThisRun: 0, drops: [], ended: false, summary: null, xpCarry: 0, dmgCarry: 0, appliedStage: false,
  shopSel: 0, shopMsg: "", shopMsgT: 0, bob: 0,
  smallKills: 0, goldPopups: 0,
};
// Economy (polish 2026-12-28): the first regular kill of a run always drops gold, then every META_SMALL_DROP_EVERY-th
// regular kill. Enforcers and bosses always drop. Loose coins merge when closer than META_MERGE_DIST, and once
// META_DROP_CAP coins are loose a new coin merges into the nearest one, so crowds never pile up hundreds of coins.
const META_SMALL_DROP_EVERY = 10;
const META_DROP_CAP = 40;
const META_MERGE_DIST = 44;
const META_HUD_RECT = Object.freeze({ x: 622, y: 12, w: 140, h: 26 });
const META_SELECT_BTN = Object.freeze({ x: 724, y: 28, w: 206, h: 40 });
const SHOP_PANEL = Object.freeze({ x: 110, y: 26, w: 740, h: 468 });   // bottom 494: clear of the FULLSCREEN (F) button (top y 503 at 960x540)
function shopRowRect(i) { return { x: 136, y: 142 + i * 62, w: 688, h: 56 }; }
function shopBuyRect(i) { const r = shopRowRect(i); return { x: r.x + r.w - 176, y: r.y + 9, w: 162, h: 38 }; }
const SHOP_BACK_BTN = Object.freeze({ x: 136, y: 454, w: 190, h: 34 });
const SHOP_RESET_BTN = Object.freeze({ x: 634, y: 454, w: 190, h: 34 });

function metaGoldValue(e) {
  if (!e) return 1;
  if (e.role === "final" || e.isBoss) return 12;
  if (e.enforcer) return 5;
  if (e.role === "bruiser" || e.role === "elite") return 3;
  return 1;
}
function metaIsBigDrop(e) { return !!(e && (e.enforcer || e.role === "final" || e.isBoss)); }
function metaDropGold(e) {
  if (STAGE_SELECT_MODE || !e) return;
  const big = metaIsBigDrop(e);
  if (!big) {
    meta.smallKills++;
    if (meta.smallKills !== 1 && meta.smallKills % META_SMALL_DROP_EVERY !== 0) return;
  }
  const value = metaGoldValue(e);
  const x = e.x + 14, y = e.y + 4;
  const live = meta.drops.filter((g) => !g.collected);
  let target = null, best = Infinity;
  for (const g of live) { const d = Math.hypot(g.x - x, g.y - y); if (d < best) { best = d; target = g; } }
  if (target && (best <= META_MERGE_DIST || live.length >= META_DROP_CAP)) {
    target.value += value;
    if (big) target.big = true;
    return;
  }
  meta.drops.push({ x, y, vx: 0, vy: 0, value, big, collected: false, pulled: false, bob: ((meta.drops.length * 1.7) % 6.28) });
}
function metaStepGold(dt) {
  meta.bob += dt;
  lootStep(dt);
  if (mode !== "play" || !meta.drops.length) return;
  const pull = 120 * META.pickupMul;
  magneticPickup({ x: hero.x, y: hero.y - 18 }, meta.drops, { pullRadius: pull, collectRadius: 30, dt, accel: 900, maxSpeed: 520, removeCollected: false,
    onCollect: (g) => { meta.runGold += g.value; if (g.big) popupGold(g.value); } });
  for (let i = meta.drops.length - 1; i >= 0; i--) if (meta.drops[i].collected) meta.drops.splice(i, 1);
}
function popupGold(v) {
  meta.goldPopups++;
  try {
    if (IS_CLOISTER) cloisterPopup(hero.x, hero.y - 70, "+" + v + " GOLD", "#ffd166");
    else if (IS_CONSERVATORY) dryaPopup(hero.x, hero.y - 70, "+" + v + " GOLD", "#ffd166");
    else popup(hero.x, hero.y - HERO_H - 16, "+" + v + " GOLD", "#ffd166");
  } catch (err) { /* popup is cosmetic */ }
}
function drawMetaGoldDrops(vx, vy) {
  const img = IMG.goldCoin;
  if (!img || !meta.drops.length) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (let i = 0; i < meta.drops.length; i++) {
    const g = meta.drops[i];
    if (!inView(g.x - 24, g.y - 36, g.x + 24, g.y + 16, vx, vy, 30)) continue;
    const bob = bobOffset(meta.bob * 3 + g.bob, 1, 2.5);
    drawSprite(ctx, img, g.x, g.y - 6 + bob, { h: 22, w: 22 * (iw / ih) });
  }
}
function drawMetaGoldHud() {
  const r = META_HUD_RECT;
  drawRect(ctx, r.x, r.y, r.w, r.h, "rgba(9, 4, 9, 0.80)");
  drawStrokeRect(ctx, r.x, r.y, r.w, r.h, { color: "#c9a24a", width: 1.2 });
  const img = IMG.goldCoin;
  if (img) { const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height; drawSprite(ctx, img, r.x + 15, r.y + r.h / 2, { h: 19, w: 19 * (iw / ih) }); }
  nameTag(ctx, r.x + 30, r.y + r.h / 2 + 1, "GOLD " + meta.runGold, "#ffd166", { font: "bold 12px Georgia, serif", align: "left" });
}
function metaXp(v) {
  const base = Math.max(0, Number(v) || 0);
  if (META.xpMul === 1) return base;
  meta.xpCarry += base * META.xpMul;
  const give = Math.floor(meta.xpCarry + 1e-9);
  meta.xpCarry -= give;
  return give;
}
// Might permanent upgrade: the hit is computed without Might (armor and rounding as before); the fractional Might bonus
// (dealt * 6% per rank) is carried forward and only its whole part is added to this hit, so over many hits the average
// bonus is 6% per rank instead of being inflated by rounding. Might 0 leaves the damage exactly unchanged.
function metaMightCarry(dealt) {
  if (META.damageMul === 1) return dealt;
  if (dealt >= 100000) return dealt;   // debug overkill (hurtEnemyById with a huge amount) does not disturb the carry
  meta.dmgCarry += dealt * (META.damageMul - 1);
  const extra = Math.floor(meta.dmgCarry + 1e-9);
  meta.dmgCarry -= extra;
  return dealt + extra;
}
function metaStageKills() {
  if (IS_CLOISTER) return cloister.kills || 0;
  if (IS_CONSERVATORY) return conservatoryRun.kills || 0;
  return combat.kills || 0;
}
function metaStageTime() {
  if (mode === "victory") {
    if (IS_CLOISTER && typeof clBoss !== "undefined" && clBoss.victoryTime) return clBoss.victoryTime;
    if (IS_CONSERVATORY && typeof cvBoss !== "undefined" && cvBoss.victoryTime) return cvBoss.victoryTime;
    if (combat.victoryTime) return combat.victoryTime;
  }
  return combat.time || 0;
}
function metaBankRun() {
  const delta = meta.runGold - meta.bankedThisRun;
  if (delta > 0) {
    metaSave.write("gold", metaReadGold() + delta);
    meta.bankedThisRun = meta.runGold;
  }
}
function metaEndRun() {
  metaBankRun();
  const t = Math.max(0, metaStageTime());
  const best = metaReadBest();
  const id = STAGE.id;
  if (t > (best[id] || 0)) { best[id] = t; metaSave.write("bestTimes", best); }
  meta.summary = { stage: id, kills: metaStageKills(), goldEarned: meta.runGold, time: t, bestTime: Math.max(best[id] || 0, t), outcome: mode };
  meta.ended = true;
}
function metaResetRun() {
  meta.runGold = 0; meta.bankedThisRun = 0; meta.drops.length = 0; meta.ended = false; meta.summary = null; meta.xpCarry = 0; meta.dmgCarry = 0;
  meta.smallKills = 0; meta.goldPopups = 0;
  lootResetRun();
}

// ======================= Treasure Chests & Rare Pickups (2026-12-28) =======================
// Each Enforcer kill drops one chest; walking over it opens it. If an evolution is available the chest grants that
// evolution (through the weapon progression's own triggerEvolution, same rules as the level-up cards); otherwise it
// grants one free level-up through the existing level-up card flow. Regular enemies occasionally drop a rare pickup:
// a gem magnet (pulls in every XP gem and loose gold coin on the map) or a screen-clearing blast (kills regular enemies
// on screen; Enforcers and Gorgons take only a small hit). Rare drops use their own engine seeded RNG (mulberry32) so the
// existing spawn / heal / card RNG streams are untouched. Gold economy, upgrades and the Might carry are unchanged.
const lootRng = mulberry32(((SEED >>> 0) ^ 0x5bd1e995) >>> 0);
const LOOT_RARE_CHANCE = 0.012;       // per regular-enemy kill
const LOOT_RARE_CAP = 6;              // at most this many rare pickups dropped per run
const LOOT_RARE_MIN_GAP = 20;         // regular kills between two rare drops
const LOOT_CHEST_RADIUS = 36;
const LOOT_PICKUP_RADIUS = 30;
const LOOT_MAGNET_SEC = 1.3;
const LOOT_BLAST_REG_DMG = 60;        // regular enemies on screen: killed (or heavily damaged if very tough)
const LOOT_BLAST_BIG_FRAC = 0.03;     // Enforcers / Gorgons: 3% of max HP ...
const LOOT_BLAST_BIG_CAP = 40;        // ... capped, and never lethal
const LOOT_NOTICE_SEC = 2.6;
const loot = {
  items: [], fx: [], bob: 0, uid: 0,
  notice: null, noticeT: 0,
  magnetT: 0,
  chestsDropped: 0, chestsOpened: 0, rewards: 0, lastReward: null,
  regularKills: 0, sinceRare: 999, rareDropped: 0, magnetsDropped: 0, blastsDropped: 0,
  magnetsCollected: 0, blastsCollected: 0, blastHits: { regular: 0, big: 0 },
};
function lootResetRun() {
  loot.items.length = 0; loot.fx.length = 0; loot.notice = null; loot.noticeT = 0; loot.magnetT = 0;
  loot.chestsDropped = 0; loot.chestsOpened = 0; loot.rewards = 0; loot.lastReward = null;
  loot.regularKills = 0; loot.sinceRare = 999; loot.rareDropped = 0; loot.magnetsDropped = 0; loot.blastsDropped = 0;
  loot.magnetsCollected = 0; loot.blastsCollected = 0; loot.blastHits = { regular: 0, big: 0 };
}
function lootIsBig(e) { return !!(e && (e.enforcer || e.role === "final" || e.isBoss)); }
function lootDropItem(kind, x, y) {
  loot.items.push({ uid: ++loot.uid, kind, x, y, bob: (loot.uid * 1.9) % 6.28, age: 0 });
}
// The chest lands LOOT_CHEST_OFFSET px from the Enforcer's corpse, on walkable ground, so the XP gems it drops are not
// picked up together with the chest (the chest reward stays a single reward).
const LOOT_CHEST_OFFSET = 150;
function lootChestSpot(x, y) {
  for (const d of [LOOT_CHEST_OFFSET, 120, 180, 90]) {
    for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d], [d * 0.7, d * 0.7], [-d * 0.7, d * 0.7], [d * 0.7, -d * 0.7], [-d * 0.7, -d * 0.7]]) {
      const cx = x + dx, cy = y + dy;
      try { if (isWalkableAt(cx, cy)) return { x: cx, y: cy }; } catch (err) { return { x: cx, y: cy }; }
    }
  }
  return { x: x + LOOT_CHEST_OFFSET, y };
}
function lootOnKill(e) {
  if (STAGE_SELECT_MODE || !e) return;
  if (e.enforcer) { const spot = lootChestSpot(e.x, e.y); lootDropItem("chest", spot.x, spot.y); loot.chestsDropped++; return; }
  if (e.role === "final" || e.isBoss) return;
  loot.regularKills++; loot.sinceRare++;
  if (loot.rareDropped >= LOOT_RARE_CAP || loot.sinceRare < LOOT_RARE_MIN_GAP) { lootRng(); return; }
  if (lootRng() < LOOT_RARE_CHANCE) {
    const kind = lootRng() < 0.5 ? "magnet" : "blast";
    lootDropItem(kind, e.x, e.y - 4);
    loot.rareDropped++; loot.sinceRare = 0;
    if (kind === "magnet") loot.magnetsDropped++; else loot.blastsDropped++;
  }
}
function lootWp() {
  if (IS_CLOISTER) return cloister.wp;
  if (IS_CONSERVATORY) return conservatoryKit.wp;
  return wp;
}
function lootNotice(title, sub, color) { loot.notice = { title, sub: sub || "", color: color || "#ffe27a" }; loot.noticeT = LOOT_NOTICE_SEC; }
function lootStageBanner(text) {
  try {
    if (IS_CLOISTER) cloisterBanner(text, 2.2);
    else if (IS_CONSERVATORY) dryaBanner(text, 2.2);
    else banner(text, 2.2);
  } catch (err) { /* banner is cosmetic */ }
}
function lootGrantFreeLevel() {
  if (IS_CLOISTER) { cloister.levelQueue++; if (cloister.levelQueue > 0 && !cloister.cards && mode === "play") openCloisterLevelUp(); }
  else if (IS_CONSERVATORY) { conservatoryRun.levelQueue++; if (conservatoryRun.levelQueue > 0 && !conservatoryRun.cards && mode === "play") openDryaLevelUp(); }
  else { combat.levelQueue++; if (combat.levelQueue > 0 && !combat.cards && mode === "play") openLevelUp(); }
}
function lootOpenChest(c) {
  loot.chestsOpened++;
  const w = lootWp();
  let evo = null;
  try { const el = w && typeof w.getEligibleEvolutions === "function" ? w.getEligibleEvolutions() : []; if (el && el.length) evo = el[0]; } catch (err) { evo = null; }
  if (evo) {
    let ok = false;
    try { w.triggerEvolution(evo.id); ok = w.isEvolved(evo.baseWeapon); } catch (err) { ok = false; }
    if (ok) {
      loot.rewards++; loot.lastReward = { kind: "evolution", id: evo.id, name: evo.name || evo.id };
      const nm = String(evo.name || evo.id).toUpperCase();
      lootStageBanner("EVOLVED · " + nm);
      lootNotice("CHEST OPENED", "EVOLUTION: " + nm, "#ffd166");
      voiceMedium();
      if (!IS_CLOISTER && !IS_CONSERVATORY) rebuildSigils();
      return;
    }
  }
  loot.rewards++; loot.lastReward = { kind: "levelup" };
  lootNotice("CHEST OPENED", "FREE LEVEL-UP", "#ffe27a");
  voiceMedium();
  lootGrantFreeLevel();
}
function lootGemList() {
  if (IS_CLOISTER) return cloister.gems.filter((g) => g.kind !== "heal");
  if (IS_CONSERVATORY) return conservatoryRun.gems.filter((g) => g.kind !== "heal");
  return gems;
}
function lootGemListAll() {
  if (IS_CLOISTER) return cloister.gems;
  if (IS_CONSERVATORY) return conservatoryRun.gems;
  return gems;
}
function lootUseMagnet() {
  loot.magnetsCollected++;
  loot.magnetT = LOOT_MAGNET_SEC;
  for (const g of lootGemListAll()) g.lootPull = true;
  for (const g of meta.drops) g.lootPull = true;
  lootNotice("GEM MAGNET", "ALL GEMS AND GOLD DRAWN IN", "#9eeeff");
  voiceMedium();
}
function lootPullStep(dt) {
  if (loot.magnetT <= 0) return;
  loot.magnetT = Math.max(0, loot.magnetT - dt);
  const tx = hero.x, ty = hero.y - 18;
  const pull = (g) => {
    if (!g.lootPull) return;
    const dx = tx - g.x, dy = ty - g.y, d = Math.hypot(dx, dy);
    if (d < 24) return;
    const spd = 520 + d * 1.6;
    const step = Math.min(d - 20, spd * dt);
    g.x += (dx / d) * step; g.y += (dy / d) * step;
  };
  for (const g of lootGemListAll()) if (!g.collected) pull(g);
  for (const g of meta.drops) if (!g.collected) pull(g);
  if (loot.magnetT <= 0) { for (const g of lootGemListAll()) g.lootPull = false; for (const g of meta.drops) g.lootPull = false; }
}
function lootOnScreen(e) {
  const vx = cam.x - VIEW_W / 2, vy = cam.y - VIEW_H / 2;
  return e.x >= vx - 20 && e.x <= vx + VIEW_W + 20 && e.y >= vy - 20 && e.y <= vy + VIEW_H + 40;
}
function lootBlastDamage(e, amount, lethalOk) {
  if (!e || e.dead || !(amount > 0)) return;
  if (!lethalOk && e.hp - amount < 1) amount = Math.max(0, e.hp - 1);
  if (!(amount > 0)) return;
  if (IS_CLOISTER) damageCloisterEnemy(e, amount, e.x, e.y + 1, 0, "trap");
  else if (IS_CONSERVATORY) damageDryaEnemy(e, amount, e.x, e.y + 1, 0, "trap");
  else hurtEnemy(e, amount, 0, 0, "trap");
}
function lootUseBlast() {
  loot.blastsCollected++;
  loot.fx.push({ x: hero.x, y: hero.y - 20, t: 0, dur: 0.7 });
  let killed = 0;
  if (VOICE_STAGE2) { cloisterBlastVoice = true; cloisterBlastKills = 0; }
  for (const e of enemies.slice()) {
    if (e.dead || !lootOnScreen(e)) continue;
    if (lootIsBig(e)) {
      const amt = Math.max(1, Math.min(LOOT_BLAST_BIG_CAP, Math.round((e.maxHp || e.hp) * LOOT_BLAST_BIG_FRAC)));
      lootBlastDamage(e, amt, false);
      loot.blastHits.big++;
    } else {
      const before = e.hp;
      const amt = Math.max(LOOT_BLAST_REG_DMG, Math.ceil(before * 0.6));
      lootBlastDamage(e, amt, true);
      loot.blastHits.regular++;
      if (e.dead || e.hp < before) killed++;
    }
  }
  voiceMedium();
  if (VOICE_STAGE2) {
    cloisterBlastVoice = false;
    // The pickup's medium line takes precedence over low-priority calls for its own kills.
    for (let k = 0; k < cloisterBlastKills && !voice.busy(); k++) voice.low(VESPERA_KILLS, 0.25);
    cloisterBlastKills = 0;
  }
  lootNotice("SCREEN-CLEARING BLAST", "ENEMIES ON SCREEN STRUCK", "#ff8a6a");
}
function lootStep(dt) {
  loot.bob += dt;
  if (loot.noticeT > 0) { loot.noticeT -= dt; if (loot.noticeT <= 0) loot.notice = null; }
  for (let i = loot.fx.length - 1; i >= 0; i--) { loot.fx[i].t += dt; if (loot.fx[i].t >= loot.fx[i].dur) loot.fx.splice(i, 1); }
  if (mode !== "play") return;
  lootPullStep(dt);
  for (let i = loot.items.length - 1; i >= 0; i--) {
    const it = loot.items[i];
    it.age += dt;
    const d = Math.hypot(hero.x - it.x, (hero.y - 10) - it.y);
    const r = it.kind === "chest" ? LOOT_CHEST_RADIUS : LOOT_PICKUP_RADIUS;
    if (d > r) continue;
    loot.items.splice(i, 1);
    if (it.kind === "chest") { lootOpenChest(it); if (mode !== "play") break; }
    else if (it.kind === "magnet") lootUseMagnet();
    else if (it.kind === "blast") { lootUseBlast(); if (mode !== "play") break; }
  }
}
const LOOT_ART = Object.freeze({ chest: "treasureChest", magnet: "magnetPickup", blast: "blastPickup" });
const LOOT_SIZE = Object.freeze({ chest: 46, magnet: 40, blast: 38 });
function drawLootItems(vx, vy) {
  for (const it of loot.items) {
    const img = IMG[LOOT_ART[it.kind]];
    if (!img) continue;
    if (!inView(it.x - 40, it.y - 60, it.x + 40, it.y + 20, vx, vy, 40)) continue;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const h = LOOT_SIZE[it.kind];
    const bob = bobOffset(loot.bob * 3 + it.bob, 1, 3);
    const pulse = it.kind === "chest" ? 1 : 1 + 0.05 * Math.sin(loot.bob * 5 + it.bob);
    drawSprite(ctx, img, it.x, it.y - h * 0.45 + bob, { h: h * pulse, w: h * pulse * (iw / ih) });
  }
  const fx = IMG.blastFx;
  for (const f of loot.fx) {
    if (!fx) continue;
    const p = clamp(f.t / f.dur, 0, 1);
    const size = lerp(160, 1180, Math.sqrt(p));
    drawSprite(ctx, fx, f.x, f.y, { w: size, h: size, alpha: Math.max(0, 1 - p * p) });
  }
}
const LOOT_NOTICE_RECT = Object.freeze({ x: 300, y: 432, w: 360, h: 50 });
function drawLootNotice() {
  if (!loot.notice || loot.noticeT <= 0 || mode === "levelup") return;
  const r = LOOT_NOTICE_RECT;
  const a = Math.min(1, loot.noticeT / 0.4, (LOOT_NOTICE_SEC - loot.noticeT) / 0.2 + 0.001);
  const img = loot.lastReward && loot.notice.title === "CHEST OPENED" ? IMG.treasureChest : null;
  drawRect(ctx, r.x, r.y, r.w, r.h, "rgba(9, 4, 9, " + (0.84 * a).toFixed(3) + ")");
  drawStrokeRect(ctx, r.x, r.y, r.w, r.h, { color: "#c9a24a", width: 1.4 });
  nameTag(ctx, r.x + r.w / 2, r.y + 17, loot.notice.title, loot.notice.color, { font: "bold 15px Georgia, serif" });
  nameTag(ctx, r.x + r.w / 2, r.y + 36, loot.notice.sub, "#f2e2c4", { font: "bold 12px Georgia, serif" });
}
function lootStateSnapshot() {
  const gl = lootGemList();
  return {
    items: loot.items.map((it) => ({ uid: it.uid, kind: it.kind, x: +it.x.toFixed(1), y: +it.y.toFixed(1) })),
    chests: loot.items.filter((it) => it.kind === "chest").map((it) => ({ uid: it.uid, x: +it.x.toFixed(1), y: +it.y.toFixed(1) })),
    chestsDropped: loot.chestsDropped, chestsOpened: loot.chestsOpened, rewards: loot.rewards, lastReward: loot.lastReward,
    rareDropped: loot.rareDropped, magnetsDropped: loot.magnetsDropped, blastsDropped: loot.blastsDropped,
    magnetsCollected: loot.magnetsCollected, blastsCollected: loot.blastsCollected, magnetT: +loot.magnetT.toFixed(2),
    blastHits: { ...loot.blastHits }, notice: loot.notice ? { ...loot.notice } : null, noticeRect: { ...LOOT_NOTICE_RECT },
    gems: gl.filter((g) => !g.collected).map((g, i) => { if (!g.lootUid) g.lootUid = "g" + (++loot.uid); return { uid: g.lootUid, x: +g.x.toFixed(1), y: +g.y.toFixed(1) }; }),
    gold: meta.drops.filter((g) => !g.collected).map((g) => { if (!g.lootUid) g.lootUid = "c" + (++loot.uid); return { uid: g.lootUid, x: +g.x.toFixed(1), y: +g.y.toFixed(1), value: g.value }; }),
    enemies: enemies.filter((e) => !e.dead).map((e) => ({ id: e.id, role: e.role, big: lootIsBig(e), enforcer: !!e.enforcer, x: +e.x.toFixed(1), y: +e.y.toFixed(1), hp: e.hp, maxHp: e.maxHp })),
    eligibleEvolutions: (() => { try { const w = lootWp(); return w ? w.getEligibleEvolutions().map((r) => r.id) : []; } catch (err) { return []; } })(),
  };
}
// Called once per logic tick on every stage: banks gold exactly once per ending, applies vitality on a fresh run.
function metaTick() {
  if (STAGE_SELECT_MODE) return;
  // Gem magnet pull runs here (once per tick on every stage) so it keeps drawing gems in while a level-up screen pauses the stage.
  if (loot.magnetT > 0 && mode === "levelup") lootPullStep(1 / 60);
  if (mode === "over" || mode === "victory") {
    if (!meta.ended) metaEndRun();
    else metaBankRun();
  } else if (mode === "play" && meta.ended) {
    // Revived by a pact: the same run continues, so later gold is banked as a delta at the next ending.
    meta.ended = false;
    meta.summary = null;
  }
}
function metaApplyVitality() {
  if (META.bonusHp <= 0) return;
  if (!IS_CLOISTER && !IS_CONSERVATORY) {
    health.addMaxHp(META.bonusHp);
    health.heal(META.bonusHp);
    const hs = health.snapshot();
    hero.maxHp = hs.maxHp; hero.hp = hs.hp;
  } else {
    hero.maxHp += META.bonusHp;
    hero.hp = hero.maxHp;
  }
}
function metaShopCost(u, rank) { return rank < u.costs.length ? u.costs[rank] : null; }
function metaBuy(id) {
  const u = META_UPGRADES.find((q) => q.id === id);
  if (!u) return false;
  const ranks = metaReadUpgrades();
  const rank = ranks[u.id];
  const cost = metaShopCost(u, rank);
  if (cost === null) { meta.shopMsg = u.name + " IS AT MAX RANK"; meta.shopMsgT = 2; return false; }
  const gold = metaReadGold();
  if (gold < cost) { meta.shopMsg = "NOT ENOUGH GOLD FOR " + u.name; meta.shopMsgT = 2; return false; }
  ranks[u.id] = rank + 1;
  metaSave.write("gold", gold - cost);
  metaSave.write("upgrades", ranks);
  meta.shopMsg = u.name + " RAISED TO RANK " + (rank + 1); meta.shopMsgT = 2;
  return true;
}
function metaRefundAll() {
  const ranks = metaReadUpgrades();
  let refund = 0;
  for (const u of META_UPGRADES) { for (let i = 0; i < ranks[u.id]; i++) refund += u.costs[i]; ranks[u.id] = 0; }
  if (refund <= 0) { meta.shopMsg = "NO UPGRADES TO REFUND"; meta.shopMsgT = 2; return false; }
  metaSave.write("gold", metaReadGold() + refund);
  metaSave.write("upgrades", ranks);
  meta.shopMsg = "REFUNDED " + refund + " GOLD"; meta.shopMsgT = 2;
  return true;
}
function metaOpenShop() { mode = "shop"; selectPointer.clicked = null; meta.shopMsg = ""; }
function metaCloseShop() { mode = "select"; selectPointer.clicked = null; }
function stepMetaShop() {
  if (meta.shopMsgT > 0) meta.shopMsgT -= 1 / 60;
  if (input.pressed("pause")) { metaCloseShop(); return; }
  if (input.pressed("up")) meta.shopSel = (meta.shopSel + META_UPGRADES.length - 1) % META_UPGRADES.length;
  if (input.pressed("down")) meta.shopSel = (meta.shopSel + 1) % META_UPGRADES.length;
  if (input.pressed("confirm")) metaBuy(META_UPGRADES[meta.shopSel].id);
  if (selectPointer.clicked) {
    const c = selectPointer.clicked; selectPointer.clicked = null;
    if (ptInRect(c.x, c.y, SHOP_BACK_BTN)) { metaCloseShop(); return; }
    if (ptInRect(c.x, c.y, SHOP_RESET_BTN)) { metaRefundAll(); return; }
    for (let i = 0; i < META_UPGRADES.length; i++) {
      if (ptInRect(c.x, c.y, shopBuyRect(i))) { meta.shopSel = i; metaBuy(META_UPGRADES[i].id); return; }
      if (ptInRect(c.x, c.y, shopRowRect(i))) { meta.shopSel = i; return; }
    }
  }
}
function drawGoldAmount(x, y, amount, size, align) {
  // x is the left edge of the coin; the amount starts just right of the coin.
  const img = IMG.goldCoin;
  const label = String(amount);
  const cw = img ? size * ((img.naturalWidth || img.width) / (img.naturalHeight || img.height)) : size;
  if (img) drawSprite(ctx, img, x + cw / 2, y, { h: size, w: cw });
  nameTag(ctx, x + cw + 8, y + 1, label, "#ffd166", { font: "bold " + Math.round(size * 0.8) + "px Georgia, serif", align: "left" });
}
function drawMetaShop() {
  if (!hdSized) applyHdScale(true);
  clearFrame(ctx, "#090306");
  withTransform(ctx, 0, 0, 0, HD, HD, () => {
    drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "#090306");
    // Outer frame ends at y 498, above the FULLSCREEN (F) button (top y 503 at a 960x540 window).
    drawStrokeRect(ctx, 10, 8, VIEW_W - 20, 490, { color: "#8a6a2e", width: 2 });
    drawStrokeRect(ctx, 15, 13, VIEW_W - 30, 480, { color: "rgba(201, 162, 74, 0.35)", width: 1 });
    const P = SHOP_PANEL;
    drawRect(ctx, P.x, P.y, P.w, P.h, "rgba(16, 6, 11, 0.96)");
    drawStrokeRect(ctx, P.x, P.y, P.w, P.h, { color: "#c9a24a", width: 2 });
    drawStrokeRect(ctx, P.x + 5, P.y + 5, P.w - 10, P.h - 10, { color: "rgba(201, 162, 74, 0.4)", width: 1 });
    nameTag(ctx, VIEW_W / 2, 54, "PERMANENT UPGRADES", "#f2d49b", { font: "bold 28px Georgia, serif" });
    nameTag(ctx, VIEW_W / 2, 82, "GOLD CARRIED BETWEEN RUNS  ·  BOOSTS APPLY TO ALL THREE HEROINES", "#c9a24a", { font: "bold 11px Georgia, serif" });
    const gold = metaReadGold();
    nameTag(ctx, 150, 114, "YOUR GOLD", "#d8bfa0", { font: "bold 12px Georgia, serif", align: "left" });
    drawGoldAmount(232, 114, gold, 22);
    if (meta.shopMsg && meta.shopMsgT > 0) nameTag(ctx, 810, 114, meta.shopMsg, "#f2d49b", { font: "bold 12px Georgia, serif", align: "right" });
    const ranks = metaReadUpgrades();
    const ptr = levelUpPointer();
    for (let i = 0; i < META_UPGRADES.length; i++) {
      const u = META_UPGRADES[i];
      const r = shopRowRect(i);
      const sel = i === meta.shopSel;
      const hov = ptr.active && ptInRect(ptr.x, ptr.y, r);
      drawRect(ctx, r.x, r.y, r.w, r.h, sel || hov ? "rgba(42, 16, 12, 0.96)" : "rgba(22, 8, 12, 0.94)");
      drawStrokeRect(ctx, r.x, r.y, r.w, r.h, { color: sel ? "#ffd166" : "#8a6a2e", width: sel ? 2.2 : 1.2 });
      const icon = IMG[u.icon];
      drawRect(ctx, r.x + 6, r.y + 5, 46, 46, "#080408");
      if (icon) {
        const iw = icon.naturalWidth || icon.width, ih = icon.naturalHeight || icon.height;
        const sc = Math.min(42 / iw, 42 / ih);
        drawSprite(ctx, icon, r.x + 29, r.y + 28, { w: iw * sc, h: ih * sc });
      }
      drawStrokeRect(ctx, r.x + 6, r.y + 5, 46, 46, { color: "#8a6a2e", width: 1 });
      const rank = ranks[u.id];
      nameTag(ctx, r.x + 62, r.y + 19, u.name, "#ffe27a", { font: "bold 16px Georgia, serif", align: "left" });
      nameTag(ctx, r.x + 160, r.y + 19, "RANK " + rank + " / " + u.costs.length, "#d8bfa0", { font: "bold 11px Georgia, serif", align: "left" });
      // Description on its own line area (x r.x+62 .. r.x+372); rank pips get a separate column at r.x+392 .. r.x+482.
      nameTag(ctx, r.x + 62, r.y + 40, u.step, "#f2d49b", { font: "12px Georgia, serif", align: "left" });
      if (rank > 0) nameTag(ctx, r.x + 246, r.y + 19, "NOW " + u.desc(rank), "#ffe27a", { font: "bold 12px Georgia, serif", align: "left" });
      for (let k = 0; k < u.costs.length; k++) {
        const px = r.x + 392 + k * 18;
        drawRect(ctx, px, r.y + 22, 12, 12, k < rank ? "#e8c36a" : "rgba(60, 40, 20, 0.9)");
        drawStrokeRect(ctx, px, r.y + 22, 12, 12, { color: "#c9a24a", width: 1 });
      }
      const b = shopBuyRect(i);
      const cost = metaShopCost(u, rank);
      const afford = cost !== null && gold >= cost;
      const bhov = ptr.active && ptInRect(ptr.x, ptr.y, b);
      drawRect(ctx, b.x, b.y, b.w, b.h, cost === null ? "rgba(30, 24, 20, 0.9)" : (afford ? (bhov ? "#6e1129" : "#4b0b1d") : "rgba(34, 14, 18, 0.9)"));
      drawStrokeRect(ctx, b.x, b.y, b.w, b.h, { color: cost === null ? "#6a5a40" : (afford ? "#ffd166" : "#6a5a40"), width: 1.6 });
      const blabel = cost === null ? "MAX RANK" : ("BUY  " + cost + " G");
      nameTag(ctx, b.x + b.w / 2, b.y + b.h / 2 + 1, blabel, cost === null ? "#a89070" : (afford ? "#fff0b8" : "#9a8060"), { font: "bold 13px Georgia, serif" });
    }
    const backHov = ptr.active && ptInRect(ptr.x, ptr.y, SHOP_BACK_BTN);
    drawRect(ctx, SHOP_BACK_BTN.x, SHOP_BACK_BTN.y, SHOP_BACK_BTN.w, SHOP_BACK_BTN.h, backHov ? "#4a0e1e" : "#2b0712");
    drawStrokeRect(ctx, SHOP_BACK_BTN.x, SHOP_BACK_BTN.y, SHOP_BACK_BTN.w, SHOP_BACK_BTN.h, { color: "#c9a24a", width: 1.6 });
    nameTag(ctx, SHOP_BACK_BTN.x + SHOP_BACK_BTN.w / 2, SHOP_BACK_BTN.y + 18, "BACK  [ESC]", "#f2d49b", { font: "bold 13px Georgia, serif" });
    nameTag(ctx, VIEW_W / 2, 471, "UP / DOWN: CHOOSE   ·   ENTER: BUY", "#d8bfa0", { font: "12px Georgia, serif" });
    const refHov = ptr.active && ptInRect(ptr.x, ptr.y, SHOP_RESET_BTN);
    drawRect(ctx, SHOP_RESET_BTN.x, SHOP_RESET_BTN.y, SHOP_RESET_BTN.w, SHOP_RESET_BTN.h, refHov ? "#4a0e1e" : "#2b0712");
    drawStrokeRect(ctx, SHOP_RESET_BTN.x, SHOP_RESET_BTN.y, SHOP_RESET_BTN.w, SHOP_RESET_BTN.h, { color: "#c9a24a", width: 1.6 });
    nameTag(ctx, SHOP_RESET_BTN.x + SHOP_RESET_BTN.w / 2, SHOP_RESET_BTN.y + 18, "REFUND ALL", "#f2d49b", { font: "bold 13px Georgia, serif" });
  });
  stats.frames++;
}
// Polish (2026-12-28): the run summary is drawn inside each end screen's own stats (GOLD and BEST beside TIME / LEVEL / KILLS),
// so there is no separate summary bar. Values come from meta.summary, which is set when the run ends.
function metaSummaryGold() { return meta.summary ? meta.summary.goldEarned : meta.runGold; }
function metaSummaryBest() { return meta.summary ? meta.summary.bestTime : (metaReadBest()[STAGE.id] || 0); }
function metaStateSnapshot() {
  const ranks = metaReadUpgrades();
  const inStage = !STAGE_SELECT_MODE;
  const ended = mode === "over" || mode === "victory";
  return {
    mode,
    bankGold: metaReadGold(),
    runGold: meta.runGold,
    goldPopups: meta.goldPopups,
    hudGoldRect: inStage ? { x: META_HUD_RECT.x, y: META_HUD_RECT.y, w: META_HUD_RECT.w, h: META_HUD_RECT.h } : null,
    goldDrops: meta.drops.filter((g) => !g.collected).map((g) => ({ x: g.x, y: g.y, value: g.value })),
    select: STAGE_SELECT_MODE ? { upgradesBtn: { x: META_SELECT_BTN.x, y: META_SELECT_BTN.y, w: META_SELECT_BTN.w, h: META_SELECT_BTN.h } } : null,
    shop: {
      upgrades: META_UPGRADES.map((u, i) => ({ id: u.id, rank: ranks[u.id], maxRank: u.costs.length, costs: u.costs.slice(), rowRect: shopRowRect(i), buyRect: shopBuyRect(i) })),
      backBtn: { x: SHOP_BACK_BTN.x, y: SHOP_BACK_BTN.y, w: SHOP_BACK_BTN.w, h: SHOP_BACK_BTN.h },
      resetBtn: { x: SHOP_RESET_BTN.x, y: SHOP_RESET_BTN.y, w: SHOP_RESET_BTN.w, h: SHOP_RESET_BTN.h },
      selected: META_UPGRADES[meta.shopSel].id,
    },
    applied: inStage ? { maxHp: hero.maxHp, damageMul: META.damageMul, speedMul: META.speedMul, pickupMul: META.pickupMul, xpMul: META.xpMul } : null,
    summary: ended ? meta.summary : null,
  };
}

function getClearedStages() {
  const raw = progressSave.read("clearedStages");
  const out = { nave: false, cloister: false, conservatory: false };
  if (raw && typeof raw === "object") {
    for (const id of STAGE_ORDER) out[id] = !!raw[id];
  }
  return out;
}
function isStageCleared(stageId) { return !!getClearedStages()[stageId]; }
function markStageCleared(stageId) {
  if (!STAGE_ORDER.includes(stageId)) return getClearedStages();
  const next = getClearedStages();
  next[stageId] = true;
  progressSave.write("clearedStages", next);
  return next;
}
function allStagesCleared() {
  const c = getClearedStages();
  return STAGE_ORDER.every((id) => !!c[id]);
}
function clearProgress() {
  const empty = { nave: false, cloister: false, conservatory: false };
  progressSave.write("clearedStages", empty);
  return empty;
}
function getNextStageId(stageId) {
  const idx = STAGE_ORDER.indexOf(stageId);
  return idx >= 0 && idx + 1 < STAGE_ORDER.length ? STAGE_ORDER[idx + 1] : null;
}
function stageLaunchUrl(stageId) {
  const u = new URL(location.href);
  u.searchParams.set("stage", stageId);
  u.searchParams.delete("boss");
  return u.toString();
}
function stageSelectUrl() {
  const u = new URL(location.href);
  u.searchParams.delete("stage");
  u.searchParams.delete("boss");
  u.searchParams.delete("weapons");
  u.searchParams.delete("god");
  u.searchParams.delete("nospawn");
  return u.toString();
}
function navigateToStage(stageId) {
  if (VOICE_ENABLED) voice.stop();
  if (typeof location !== "undefined" && location.assign) location.assign(stageLaunchUrl(stageId));
}
function navigateToStageSelect() {
  if (VOICE_ENABLED) voice.stop();
  if (typeof location !== "undefined" && location.assign) location.assign(stageSelectUrl());
}
function ptInRect(x, y, r) {
  return !!r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

const STAGE_SELECT_CARDS = Object.freeze([
  Object.freeze({
    id: "nave", stageNum: 1, roman: "I", title: "THE SCARLET NAVE", heroine: "CRIMSON",
    bossName: "The Crimson Gorgon", portraitKey: "waifuCrimson",
    portraitUrl: "./assets/waifu-crimson-select.png?v=hd2",
    pal: Object.freeze({
      bg: "rgba(24, 5, 12, 0.96)", bgHover: "rgba(42, 9, 21, 0.98)",
      border: "#c9a24a", inner: "#8e0b24", accent: "#ff6b8a",
      hero: "#f2d49b", title: "#ffe27a", sub: "#d8bfa0",
      btnBg: "#3a0917", btnHover: "#641028", btnBorder: "#c9a24a", btnText: "#ffe27a",
    }),
  }),
  Object.freeze({
    id: "cloister", stageNum: 2, roman: "II", title: "THE GLACIAL CLOISTER", heroine: "VESPERA",
    bossName: "The Glacial Gorgon", portraitKey: "waifuVespera",
    portraitUrl: "./assets/waifu-vespera-select.png",
    pal: Object.freeze({
      bg: "rgba(6, 16, 36, 0.96)", bgHover: "rgba(11, 28, 60, 0.98)",
      border: "#9ad8ff", inner: "#2b5c8a", accent: "#9eeeff",
      hero: "#e6f6ff", title: "#9ad8ff", sub: "#b8d4e8",
      btnBg: "#0b2740", btnHover: "#154670", btnBorder: "#9ad8ff", btnText: "#e6f6ff",
    }),
  }),
  Object.freeze({
    id: "conservatory", stageNum: 3, roman: "III", title: "THE OVERGROWN CONSERVATORY", heroine: "DRYA",
    bossName: "The Overgrown Gorgon", portraitKey: "waifuDrya",
    portraitUrl: "./assets/waifu-drya-select.png?v=conservatorymobs1",
    pal: Object.freeze({
      bg: "rgba(4, 18, 11, 0.96)", bgHover: "rgba(8, 34, 20, 0.98)",
      border: "#e8c36a", inner: "#2d6b47", accent: "#9be86a",
      hero: "#ecfff2", title: "#e8c36a", sub: "#b8d8c2",
      btnBg: "#0b2e1b", btnHover: "#165432", btnBorder: "#e8c36a", btnText: "#ecfff2",
    }),
  }),
]);
const STAGE_SELECT_ART = Object.freeze({
  waifuCrimson: STAGE_SELECT_CARDS[0].portraitUrl,
  waifuVespera: STAGE_SELECT_CARDS[1].portraitUrl,
  waifuDrya: STAGE_SELECT_CARDS[2].portraitUrl,
  goldCoin: "./assets/gold-coin.png",
  upgradeVitality: "./assets/upgrade-vitality.png",
  upgradeMight: "./assets/upgrade-might.png",
  upgradeSwift: "./assets/upgrade-swift.png",
  upgradeMagnet: "./assets/upgrade-magnet.png",
  upgradeWisdom: "./assets/upgrade-wisdom.png",
});
const SELECT_CARD = Object.freeze({ x0: 46, y: 112, w: 276, h: 372, gap: 20 });
function stageSelectCardRect(i) {
  return { x: SELECT_CARD.x0 + i * (SELECT_CARD.w + SELECT_CARD.gap), y: SELECT_CARD.y, w: SELECT_CARD.w, h: SELECT_CARD.h };
}
function stageSelectCardAt(x, y) {
  for (let i = 0; i < STAGE_SELECT_CARDS.length; i++) {
    if (ptInRect(x, y, stageSelectCardRect(i))) return i;
  }
  return -1;
}
function defaultSelectIndex() {
  const c = getClearedStages();
  for (let i = 0; i < STAGE_SELECT_CARDS.length; i++) {
    if (!c[STAGE_SELECT_CARDS[i].id]) return i;
  }
  return 0;
}
let selectCursor = defaultSelectIndex();
const selectPointer = { clicked: null };

function victoryButtonsLayout(stageId) {
  const px = VIEW_W / 2 - 270, py = VIEW_H / 2 - 168, pw = 540, ph = 336;
  const nextId = getNextStageId(stageId);
  if (nextId) {
    const nextLabel = nextId === "cloister"
      ? "NEXT STAGE: GLACIAL CLOISTER"
      : "NEXT STAGE: OVERGROWN CONSERVATORY";
    return {
      panel: { x: px, y: py, w: pw, h: ph },
      nextBtn: { x: VIEW_W / 2 - 200, y: py + 182, w: 400, h: 44, stageId: nextId, label: nextLabel },
      retryBtn: { x: VIEW_W / 2 - 200, y: py + 238, w: 192, h: 38, label: "PLAY AGAIN" },
      menuBtn: { x: VIEW_W / 2 + 8, y: py + 238, w: 192, h: 38, label: "STAGE SELECT" },
    };
  }
  return {
    panel: { x: px, y: py, w: pw, h: ph },
    nextBtn: null,
    retryBtn: { x: VIEW_W / 2 - 200, y: py + 224, w: 192, h: 42, label: "PLAY AGAIN" },
    menuBtn: { x: VIEW_W / 2 + 8, y: py + 224, w: 192, h: 42, label: "STAGE SELECT" },
  };
}
function gameOverMenuButtonRect(stageId) {
  if (stageId === "conservatory") return { x: VIEW_W / 2 - 120, y: 340, w: 240, h: 40 };
  return { x: VIEW_W / 2 - 120, y: 468, w: 240, h: 32 };
}
const IS_CLOISTER = STAGE.id === "cloister";
const IS_CONSERVATORY = STAGE.id === "conservatory";
// Full-stage runtime config fallback for Stage 1 module-scope constants when running Stage 2's declarative pipeline.
const CFG = (IS_CLOISTER || IS_CONSERVATORY) ? SCARLET_NAVE : STAGE;
const MAP_CFG = STAGE.map || SCARLET_NAVE.map;
const ABYSS_CFG = STAGE.abyss || SCARLET_NAVE.abyss;
const PERIM_CFG = STAGE.perimeter || SCARLET_NAVE.perimeter;
const FLOOR_KEY = (STAGE.hero && STAGE.hero.floorAssetKey) || "floorStoneA";

const VOID = STAGE.palette.voidColor;
const FLOOR_TILE = MAP_CFG.floorTileSize;

// Perimeter (velvet stanchions on Stage 1; obsidian frost-lantern balustrade on Stage 2; swappable per stage)
const POST_H = PERIM_CFG.postH;
const SPACING = PERIM_CFG.spacing;
const ROPE_ATTACH = PERIM_CFG.ropeAttach;

// Active stage hero dimensions & physics
const HERO_H = (STAGE.hero && STAGE.hero.h) || CFG.hero.h;
const HERO_SPEED = (STAGE.hero && STAGE.hero.speed) || CFG.hero.speed;
const HERO_RADIUS = (STAGE.hero && STAGE.hero.radius) || CFG.hero.radius;

// ======================= Stage layout: Survivors Map v1.4 =======================
const MAP_W = MAP_CFG.width, MAP_H = MAP_CFG.height;
const stageMap = createSurvivorsMap({
  preset: MAP_CFG.preset,
  seed: SEED + MAP_CFG.seedOffset,
  width: MAP_W,
  height: MAP_H,
  cellSize: MAP_CFG.cellSize,
  pillars: !!MAP_CFG.pillars,
  rockIslands: !!MAP_CFG.rockIslands,
  roomStyle: MAP_CFG.roomStyle || "architectural",
  idlePingSec: MAP_CFG.idlePingSec || 0,
  sconceSpacingCells: MAP_CFG.sconceSpacingCells || 5,
  poiLabels: MAP_CFG.poiLabels || {},
  bossDenLabel: MAP_CFG.bossDenLabel || "",
});
// Stage-grid smoothing: straightens small <=2-cell wall jogs into clean straight runs.
function smoothStageGrid(dmap) {
  if (!dmap || !dmap._internal || !dmap._internal.grid || !dmap._internal.cellTypes) return null;
  const cols = dmap.cols, rows = dmap.rows;
  const grid = dmap._internal.grid;
  const cellTypes = dmap._internal.cellTypes;
  const JOG = 2;
  const isFloor = (gx, gy) => gx >= 0 && gy >= 0 && gx < cols && gy < rows && grid[gy * cols + gx] === 1;
  const isBarricade = (i) => cellTypes[i] === 3 || cellTypes[i] === 4;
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
const smoothedCells = smoothStageGrid(stageMap);
// No combat in the stripped core, so the two rubble barricade shortcuts are open: every corridor between rooms is walkable.
for (const b of stageMap.barricades.slice()) stageMap.breakBarricade(b.id);
const COLS = stageMap.cols, ROWS = stageMap.rows, CS = stageMap.cellSize;
const GRID = stageMap._internal.grid;
const floorCell = (gx, gy) => gx >= 0 && gy >= 0 && gx < COLS && gy < ROWS && GRID[gy * COLS + gx] === 1;
function isWalkableAt(x, y) { return floorCell(Math.floor(x / CS), Math.floor(y / CS)); }

const ROOM_NAMES = (STAGE.map && STAGE.map.roomNames && Object.keys(STAGE.map.roomNames).length) ? STAGE.map.roomNames : CFG.map.roomNames;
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
    "action retry KeyR",
    "action revive KeyE",
    "action confirm Space Enter",
    "action shop KeyU",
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

const ART = STAGE.assets;
let IMG = {};
// Combat sprites are baked once at startup into offscreen canvases near their largest on-screen size.
const BAKE_H = STAGE.bakeHeights;
// The 1024 px floor tile is drawn at 320 world px, so every frame paid a 1024 -> 320 downscale per tile. Bake it once at 320 px.
function bakeFloorTile() {
  const img = IMG[FLOOR_KEY];
  if (!img || typeof document === "undefined") return;
  const src = HD_SRC[FLOOR_KEY] || img;
  const px = Math.round(FLOOR_TILE * HD);
  const c = document.createElement("canvas");
  c.width = px; c.height = px;
  const g = getCanvas2D(c);
  withTransform(g, 0, 0, 0, px / FLOOR_TILE, px / FLOOR_TILE, () => {
    drawSprite(g, src, FLOOR_TILE / 2, FLOOR_TILE / 2, { w: FLOOR_TILE, h: FLOOR_TILE });
  });
  IMG[FLOOR_KEY] = c;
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
  const p = IMG[PERIM_CFG.postKey];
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
const WEAPONS_ALL_PARAM = (params.get("weapons") || "").toLowerCase() === "all";
const DEBUG_TIERS = params.get("debug") === "1" || WEAPON_LV_PARAM !== null;
const NO_SPAWN = params.get("nospawn") === "1";
const GOD = params.get("god") === "1";
const BOSS_PARAM = params.get("boss");
const HYBRID_GATE_LEVEL = CFG.boss.hybridGate.level, HYBRID_GATE_TIME = CFG.boss.hybridGate.timeSec;
const GORGON_REGEN_PER_SEC = CFG.boss.regenPerSec, GORGON_MAX_VIPERS = CFG.boss.maxVipers, GORGON_CROWD_CAP = CFG.boss.crowdCap;
const GORGON_PETRIFY_SEC = CFG.boss.petrifySec, GORGON_PETRIFY_GRACE = CFG.boss.petrifyGraceSec;

// ---------- Enemy roster (stage-config driven) ----------
const ENEMY_INFO = CFG.enemies.info;
const roleRegistry = createRoleRegistry({ roles: CFG.enemies.roles });
const roles = createRoleController({ rng: E.rng, registry: roleRegistry });
// ---------- Defense & wave scaling ----------
const ROLE_ARMOR = CFG.enemies.armor;
const ROLE_ARMOR_BY_TYPE = CFG.enemies.armorByType;
const ATTACK_TYPE_BY_SRC = CFG.enemies.attackTypeBySrc;
const WAVE_HP_STEP = CFG.enemies.waveHpStep;
function waveHpScale(ring) { return 1 + WAVE_HP_STEP * ring; }
const REPEAT_ENFORCER_HP_STEP = CFG.enemies.repeatEnforcerHpStep;
const ACTIVE_CAP = CFG.enemies.activeCap;
const DENSITY_RINGS_80 = CFG.enemies.densityRings;
const swarm = createSwarmDirector({ rng: E.rng, table: { rings: DENSITY_RINGS_80 } });
const waves = waveSpawner({
  seed: SEED + 11, viewport: { w: VIEW_W, h: VIEW_H }, margin: 60,
  bounds: { x: 40, y: 40, w: MAP_W - 80, h: MAP_H - 80 },
  waves: [{ start: 0.8, burstInterval: 2.4, burst: 1, type: "pack" }],
});
const enemyGrid = createSpatialHashGrid({ cell: 96 });
const enemyById = new Map();
const _nearOut = [], _liveEnemies = [];
function nearEnemies(x, y, r) {
  _nearOut.length = 0;
  for (const id of enemyGrid.queryRadius(x, y, r)) {
    const e = enemyById.get(id);
    if (e) _nearOut.push(e);
  }
  return _nearOut;
}

// ---------- Hero kit: Weapon Progression v1 ----------
const WP_CONFIG_CRIMSON = CFG.hero.weaponConfig;
const wp = createWeaponProgression(WP_CONFIG_CRIMSON);
const xpSys = createXp({});
const health = createHealth({ maxHp: CFG.hero.maxHp, iframeSec: CFG.hero.iframeSec });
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
  voiceHigh("boss-intro");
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
  _liveEnemies.length = 0;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e.dead && !e.isBoss && e.role !== "gorgon_viper") _liveEnemies.push(e);
  }
  const live = _liveEnemies;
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
  if (!combat.eliteSpawned && combat.time >= CFG.enemies.eliteBeatSec) {
    const a = E.rng() * Math.PI * 2;
    const rs = findSpawn(hero.x + Math.cos(a) * 520, hero.y + Math.sin(a) * 520, 320);
    if (rs) { spawnEnemy("miniboss", rs.x, rs.y, "miniboss"); combat.eliteSpawned = true; banner(CFG.enemies.eliteBanner, 3); }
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
  const dealt = metaMightCarry(armor > 0 ? Math.max(1, Math.round(raw * (1 - armor))) : raw);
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
  metaDropGold(e);
  lootOnKill(e);
  sparkBurst(e.x, e.y - e.info.h * 0.4, e.isBoss ? 22 : 8, ["#ff4d6d", "#a30f2c", "#6e0b1e"], { speed: 120, life: 0.55, grav: -40, up: 30 });
  if (e.xp > 0) dropGem(e.x, e.y, e.xp);
  if (e.isBoss) { for (let i = 0; i < 4; i++) dropGem(e.x + (E.rng() - 0.5) * 60, e.y + (E.rng() - 0.5) * 40, 5); dropHeal(e.x, e.y); }
  else if (E.rng() < 0.035) dropHeal(e.x, e.y);
  if (e.role === "final") voiceHigh("victory"); else voiceKillCallout();
  if (e.role === "final") { despawnGorgonVipers(); combat.victory = true; combat.victoryTime = combat.time; combat.petrifyT = 0; markStageCleared("nave"); mode = "victory"; banner("THE CRIMSON GORGON SLAIN", 5, "STAGE I · SCARLET NAVE CLEARED"); ringFx(e.x, e.y - 40, 20, 240, 0.7, "#ffd166", 4); sparkBurst(e.x, e.y - 80, 28, ["#ffd166", "#ff4d6d", "#fff1c8"], { speed: 210, life: 0.75 }); }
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
  let best = null, bd2 = maxD * maxD;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.dead) continue;
    const dx = e.x - x, dy = (e.y - e.info.h * 0.4) - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bd2) { bd2 = d2; best = e; }
  }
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
      const dx = e.x - wx, dy = (e.y - e.info.h * 0.4) - wy, rad = w.width * 0.6 + e.r;
      if (dx * dx + dy * dy > rad * rad) continue;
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
      const dx = e.x - sx, dy = (e.y - e.info.h * 0.4) - sy, rad = sr + e.r;
      if (dx * dx + dy * dy > rad * rad) continue;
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
      const dx = e.x - b.x, dy = (e.y - e.info.h * 0.4) - b.y, rad = e.r + 8;
      if (dx * dx + dy * dy > rad * rad) continue;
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
      if (e.gorgonPhase === 1 && e.hp <= e.maxHp * CFG.boss.phase2Ratio) {
        e.gorgonPhase = 2;
        e.coilSlamCd = 9.0;
        banner(CFG.boss.phase2Banner, 4.0, CFG.boss.phase2Sub);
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
    if (!e.dead && !e.isBoss) {
      const dx = e.x - hero.x, dy = e.y - hero.y;
      if (dx * dx + dy * dy > 2250000) { roles.remove(e.id); enemies.splice(i, 1); enemyPool.release(e); }
    }
  }
}

// ---------- Pickups + leveling ----------
function stepPickups(dt) {
  metaStepGold(dt);
  const pull = 110 * META.pickupMul * (1 + wp.getPassiveLevel("magnet") * 0.15) * (simpBuffActive("magnet") ? SIMP_MAGNET_MUL : 1);   // Simp companion MAGNET: 2.2x pull
  magneticPickup({ x: hero.x, y: hero.y - 20 }, gems, { pullRadius: pull, collectRadius: 22, dt, accel: 900, maxSpeed: 520, removeCollected: false,
    onCollect: (g) => { const r = xpSys.collectGem(metaXp(g.xp)); for (let i = 0; i < r.levelUps.length; i++) combat.levelQueue++; } });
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
  voiceMedium();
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
// Each stage plays its own theme: Stage 2 / Stage 3 supply their music factory in STAGE.music (2026-12-28).
const music = (typeof STAGE.music === "function" ? STAGE.music : CFG.music)(createAudio);
const musicPointer = { downOnButton: false };
// ---------- Heroine voice lines: Crimson on Stage 1, Vespera on Stage 2 ----------
// High: stage start, Simp CONSUME / LET THEM SIMP, Gorgon boss intro, victory (interrupt any line).
// Medium: level-up pick, chest, evolution, gem magnet, blast (only when idle, ~2 s sim cooldown).
// Low: kill callouts (25% seeded roll, ~6 s sim cooldown, only when idle).
const VOICE_STAGE1 = !STAGE_SELECT_MODE && STAGE.id === "nave";
const VOICE_STAGE2 = !STAGE_SELECT_MODE && STAGE.id === "cloister";
const VOICE_ENABLED = VOICE_STAGE1 || VOICE_STAGE2;
const voice = createVoiceChannel({
  stageId: STAGE.id, enabled: VOICE_ENABLED, volume: 0.9,
  clock: () => voiceClock, rng: mulberry32((SEED ^ 0x5bd1e995) >>> 0),
});
if (VOICE_STAGE2) voice.register("vespera", ["stage-start", "kill-1", "kill-2", "kill-3", "kill-4", "powerup-1", "powerup-2", "boss-intro", "victory", "simp-consume", "simp-summon"]);
else voice.register("crimson", ["stage-start", "kill-1", "kill-2", "kill-3", "powerup-1", "powerup-2", "boss-intro", "victory", "simp-consume", "simp-summon"]);
const VESPERA_KILLS = ["kill-1", "kill-2", "kill-3", "kill-4"];
const CRIMSON_KILLS = ["kill-1", "kill-2", "kill-3"];
const CRIMSON_POWERUPS = ["powerup-1", "powerup-2"];
function voiceHigh(id) { if (VOICE_STAGE1) voice.high(id); }
function voiceMedium() { if (VOICE_ENABLED) voice.medium(CRIMSON_POWERUPS); }
function cloisterVoiceHigh(id) { if (VOICE_STAGE2) voice.high(id); }
function cloisterVoiceKill() {
  if (!VOICE_STAGE2) return;
  if (cloisterBlastVoice) { cloisterBlastKills++; return; }
  voice.low(VESPERA_KILLS, 0.25);
}
function voiceKillCallout() { if (VOICE_STAGE1) voice.low(CRIMSON_KILLS, 0.25); }
let voiceOverStopped = false;
// Voice cooldowns use a clock that keeps counting fixed steps while level-up / Simp / pause screens freeze combat.time.
let voiceClock = 0;
let voiceSimpOverLevelUp = false;
let cloisterBlastVoice = false;
let cloisterBlastKills = 0;
function voiceLifecycle(dt) {
  if (!VOICE_ENABLED) return;
  voiceClock += dt > 0 ? dt : 0;
  voice.update();
  if (mode === "over") { if (!voiceOverStopped) { voice.stop(); voiceOverStopped = true; } }
  else voiceOverStopped = false;
}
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
    if (luPointer.downMode === "select" && mode === "select") selectPointer.clicked = { x: p.x, y: p.y };
    if (luPointer.downMode === "shop" && mode === "shop") selectPointer.clicked = { x: p.x, y: p.y };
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
    const mBtn = gameOverMenuButtonRect("nave");
    if (deathPointer.clicked) {
      const c = deathPointer.clicked; deathPointer.clicked = null;
      if (ptInRect(c.x, c.y, mBtn)) { navigateToStageSelect(); return; }
      const hit = deathChoiceAt(c.x, c.y);
      if (hit === 0) { retryRun(); return; }
      if (hit === 1 && bloodPactAvailable()) { bloodPactRevive(); return; }
    }
    if (input.pressed("pick3")) { navigateToStageSelect(); return; }
    if (input.pressed("pick1") || input.pressed("retry")) { retryRun(); return; }
    if ((input.pressed("pick2") || input.pressed("revive")) && bloodPactAvailable()) { bloodPactRevive(); return; }
    return;
  }
  deathPointer.clicked = null;
  if (mode === "victory") {
    const vl = victoryButtonsLayout("nave");
    if (victoryPointer.clicked) {
      const c = victoryPointer.clicked; victoryPointer.clicked = null;
      if (vl.nextBtn && ptInRect(c.x, c.y, vl.nextBtn)) { navigateToStage(vl.nextBtn.stageId); return; }
      if (ptInRect(c.x, c.y, vl.retryBtn)) { retryRun(); return; }
      if (ptInRect(c.x, c.y, vl.menuBtn)) { navigateToStageSelect(); return; }
    }
    if (vl.nextBtn && input.pressed("confirm")) { navigateToStage(vl.nextBtn.stageId); return; }
    if (input.pressed("pick1") || input.pressed("retry")) { retryRun(); return; }
    if (input.pressed("pick2")) { navigateToStageSelect(); return; }
    return;
  }
  victoryPointer.clicked = null;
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
  metaResetRun();
  metaApplyVitality();
  if (VOICE_STAGE1) { voice.reset(); voiceHigh("stage-start"); }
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
const DC_CARD = Object.freeze({ x0: 150, y: 196, w: 318, h: 256, gap: 24 });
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
function victoryButtonRect() { return victoryButtonsLayout(STAGE.id).retryBtn; }
function drawVictoryOverlay() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(8, 2, 6, 0.78)");
  const vl = victoryButtonsLayout("nave");
  const { x: px, y: py, w: pw, h: ph } = vl.panel;
  drawRect(ctx, px, py, pw, ph, "rgba(18, 5, 11, 0.96)");
  drawStrokeRect(ctx, px, py, pw, ph, { color: "#c9a24a", width: 2.5 });
  drawStrokeRect(ctx, px + 6, py + 6, pw - 12, ph - 12, { color: "#8e0b24", width: 1.5 });
  nameTag(ctx, VIEW_W / 2, py + 40, CFG.boss.victoryTitle, CFG.palette.bannerGold, { font: "bold 30px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 72, CFG.boss.victoryBossLine, "#ff6b8a", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 96, CFG.boss.victoryStageLine, CFG.palette.bannerSub, { font: "12px Georgia, serif" });
  const t = combat.victoryTime || combat.time;
  const mm = Math.floor(t / 60), ss = Math.floor(t % 60);
  const xs = xpSys.snapshot();
  const sy = py + 140;
  drawRect(ctx, px + 36, sy - 22, pw - 72, 46, "rgba(32, 8, 16, 0.85)");
  drawStrokeRect(ctx, px + 36, sy - 22, pw - 72, 46, { color: "#8a6a2e", width: 1.2 });
  nameTag(ctx, VIEW_W / 2 - 184, sy - 6, "TIME", "#c9a24a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 184, sy + 11, mm + ":" + String(ss).padStart(2, "0"), "#fff0f3", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 92, sy - 6, "LEVEL", "#c9a24a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 92, sy + 11, "LV " + xs.level, "#fff0f3", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, sy - 6, "KILLS", "#c9a24a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, sy + 11, String(combat.kills), "#fff0f3", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 92, sy - 6, "GOLD", "#c9a24a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 92, sy + 11, String(metaSummaryGold()), "#fff0f3", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 184, sy - 6, "BEST", "#c9a24a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 184, sy + 11, fmtRunTime(metaSummaryBest()), "#fff0f3", { font: "bold 16px Georgia, serif" });
  const ptr = levelUpPointer();
  const nb = vl.nextBtn;
  const nhov = ptr.active && ptInRect(ptr.x, ptr.y, nb);
  drawRect(ctx, nb.x, nb.y, nb.w, nb.h, nhov ? "#6e1129" : "#4b0b1d");
  drawStrokeRect(ctx, nb.x, nb.y, nb.w, nb.h, { color: nhov ? "#fff0b8" : "#ffd166", width: 2.5 });
  nameTag(ctx, nb.x + nb.w / 2, nb.y + nb.h / 2 + 1, nb.label, "#fff0b8", { font: "bold 14px Georgia, serif" });
  const rb = vl.retryBtn;
  const rhov = ptr.active && ptInRect(ptr.x, ptr.y, rb);
  drawRect(ctx, rb.x, rb.y, rb.w, rb.h, rhov ? "#4a0e1e" : "#2b0712");
  drawStrokeRect(ctx, rb.x, rb.y, rb.w, rb.h, { color: rhov ? "#ffe27a" : "#c9a24a", width: 1.8 });
  nameTag(ctx, rb.x + rb.w / 2, rb.y + rb.h / 2 + 1, rb.label, "#ffe27a", { font: "bold 13px Georgia, serif" });
  const mb = vl.menuBtn;
  const mhov = ptr.active && ptInRect(ptr.x, ptr.y, mb);
  drawRect(ctx, mb.x, mb.y, mb.w, mb.h, mhov ? "#4a0e1e" : "#2b0712");
  drawStrokeRect(ctx, mb.x, mb.y, mb.w, mb.h, { color: mhov ? "#ffe27a" : "#c9a24a", width: 1.8 });
  nameTag(ctx, mb.x + mb.w / 2, mb.y + mb.h / 2 + 1, mb.label, "#f2d49b", { font: "bold 13px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 302, "ENTER: NEXT STAGE   ·   R / 1: PLAY AGAIN   ·   2: STAGE SELECT", "#c9b092", { font: "11px Georgia, serif" });
}
function drawDeathChoice() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(6, 2, 5, 0.72)");
  const px = 110, py = 32, pw = 740, ph = 482;
  drawRect(ctx, px, py, pw, ph, "rgba(14, 5, 10, 0.96)");
  drawStrokeRect(ctx, px, py, pw, ph, { color: "#8a6a2e", width: 2 });
  drawStrokeRect(ctx, px + 5, py + 5, pw - 10, ph - 10, { color: "rgba(201, 162, 74, 0.4)", width: 1 });
  const abyss = combat.deathCause === "abyss";
  nameTag(ctx, VIEW_W / 2, py + 40, abyss ? "FELL INTO THE ABYSS" : "CRIMSON HAS FALLEN", "#ff5a6e", { font: "bold 32px Georgia, serif" });
  const xs = xpSys.snapshot();
  nameTag(ctx, VIEW_W / 2, py + 82, "TIME " + fmtRunTime(combat.time) + "    LEVEL " + xs.level + "    KILLS " + combat.kills + "    GOLD " + metaSummaryGold() + "    BEST " + fmtRunTime(metaSummaryBest()), "#f2d49b", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 110, "CAUSE OF DEATH: " + (abyss ? "THE ABYSS" : "FALLEN IN BATTLE"), "#d8bfa0", { font: "13px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 136, "CHOOSE YOUR FATE", "#e8c36a", { font: "bold 13px Georgia, serif" });
  const ptr = levelUpPointer();
  drawDeathChoiceCard(0, ptr);
  drawDeathChoiceCard(1, ptr);
  const mb = gameOverMenuButtonRect("nave");
  const mhov = ptr.active && ptInRect(ptr.x, ptr.y, mb);
  drawRect(ctx, mb.x, mb.y, mb.w, mb.h, mhov ? "#4a0e1e" : "#260711");
  drawStrokeRect(ctx, mb.x, mb.y, mb.w, mb.h, { color: mhov ? "#ffe27a" : "#c9a24a", width: 1.6 });
  nameTag(ctx, mb.x + mb.w / 2, mb.y + mb.h / 2 + 1, "STAGE SELECT  [3]", "#f2d49b", { font: "bold 12px Georgia, serif" });
}


// ---------- Combat drawing ----------
const _tgDefault = [], _tgGlare = [], _tgSnakes = [], _tgSpear = [], _tgSlither = [];
const _tgPit = [], _tgStomp = [], _tgHymn = [], _tgSiphon = [];
function drawTelegraphLayer() {
  const all = roles.getActiveTelegraphs();
  if (all.length) {
    _tgDefault.length = _tgGlare.length = _tgSnakes.length = _tgSpear.length = _tgSlither.length = 0;
    _tgPit.length = _tgStomp.length = _tgHymn.length = _tgSiphon.length = 0;
    for (let i = 0; i < all.length; i++) {
      const t = all[i];
      switch (t.attackId) {
        case "gorgon-glare": _tgGlare.push(t); break;
        case "gorgon-snakes": _tgSnakes.push(t); break;
        case "gorgon-spear": _tgSpear.push(t); break;
        case "gorgon-slither": _tgSlither.push(t); break;
        case "pit-pound": _tgPit.push(t); break;
        case "seismic-stomp": _tgStomp.push(t); break;
        case "mending-hymn": _tgHymn.push(t); break;
        case "chalice-siphon": _tgSiphon.push(t); break;
        default: _tgDefault.push(t); break;
      }
    }
    if (_tgDefault.length) drawTelegraphs(ctx, _tgDefault, SPRITE_HELPERS, { color: "#ffb15a", width: 3 });
    if (_tgGlare.length) {
      drawTelegraphs(ctx, _tgGlare, SPRITE_HELPERS, { color: "#ffd24a", width: 4 });
      for (let i = 0; i < _tgGlare.length; i++) {
        const t = _tgGlare[i];
        drawArcStroke(ctx, t.x, t.y, t.radius * 0.72, t.angle - t.arcSpan / 2, t.angle + t.arcSpan / 2, { color: "#ff8c2a", width: 3, alpha: 0.75 });
        nameTag(ctx, t.x, t.y - 120, "STONE GLARE!", "#ffd24a", { font: "bold 13px Georgia, serif" });
      }
    }
    if (_tgSnakes.length) drawTelegraphs(ctx, _tgSnakes, SPRITE_HELPERS, { color: "#ff4a6e", width: 3 });
    if (_tgSpear.length) {
      drawTelegraphs(ctx, _tgSpear, SPRITE_HELPERS, { color: "#ff2a4a", width: 4 });
      for (let i = 0; i < _tgSpear.length; i++) {
        const t = _tgSpear[i];
        drawArcStroke(ctx, t.x, t.y, t.radius * 0.88, t.angle - t.arcSpan / 2, t.angle + t.arcSpan / 2, { color: "#ffd166", width: 2.5, alpha: 0.85 });
      }
    }
    if (_tgSlither.length) drawTelegraphs(ctx, _tgSlither, SPRITE_HELPERS, { color: "#e03060", width: 4 });
    if (_tgPit.length) drawTelegraphs(ctx, _tgPit, SPRITE_HELPERS, { color: "#ffb15a", width: 3 });
    if (_tgStomp.length) drawTelegraphs(ctx, _tgStomp, SPRITE_HELPERS, { color: "#ff2a4a", width: 4 });
    if (_tgHymn.length) drawTelegraphs(ctx, _tgHymn, SPRITE_HELPERS, { color: "#44e58a", width: 3 });
    if (_tgSiphon.length) {
      drawTelegraphs(ctx, _tgSiphon, SPRITE_HELPERS, { color: "#ff5577", width: 3 });
      for (let i = 0; i < _tgSiphon.length; i++) {
        const t = _tgSiphon[i];
        drawEllipseStroke(ctx, t.x, t.y, t.radius * 0.55, t.radius * 0.55, { color: "#7cf29c", width: 2, alpha: 0.85 });
      }
    }
  }
  for (let i = 0; i < gorgonFx.length; i++) {
    const fx = gorgonFx[i];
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
}
function drawGroundFx(vx, vy) {
  drawPits(vx, vy);
  for (let i = 0; i < gems.length; i++) {
    const g = gems[i];
    if (!inView(g.x - 24, g.y - 32, g.x + 24, g.y + 8, vx, vy, 30)) continue;
    const img = IMG[g.tier];
    if (!img) continue;
    const bob = bobOffset(combat.time * 3 + g.bob, 1, 2);
    const gh = g.tier === "gemGold" ? 24 : 20;
    drawSprite(ctx, img, g.x, g.y - 8 + bob, { h: gh, w: gh * ((img.naturalWidth || img.width) / (img.naturalHeight || img.height)), anchorY: 1 });
  }
  if (IMG.heal) {
    const hAsp = (IMG.heal.naturalWidth || IMG.heal.width) / (IMG.heal.naturalHeight || IMG.heal.height);
    for (let i = 0; i < heals.length; i++) {
      const h = heals[i];
      if (!inView(h.x - 24, h.y - 36, h.x + 24, h.y + 8, vx, vy, 30)) continue;
      drawSprite(ctx, IMG.heal, h.x, h.y - 4 + bobOffset(combat.time * 3 + h.bob, 1, 2), { h: 26, w: 26 * hAsp, anchorY: 1 });
    }
  }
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
const MAX_ENFORCER_PITS = CFG.enforcers.maxPits;
const PIT_DRAW_W = CFG.enforcers.pitDrawW, PIT_DRAW_H = CFG.enforcers.pitDrawH;
const PIT_OUTER_R = CFG.enforcers.pitOuterR;
const PIT_KILL_R = CFG.enforcers.pitKillR;
const PIT_WALL_CLEAR = CFG.enforcers.pitWallClear;
const pits = [];
const DOORWAY_ARCHES = stageMap.getDoorwayArches();
const DOORWAY_KEEP_CLEAR = CFG.enforcers.doorwayKeepClear;
let pitCollapsed = 0;
const enforcerState = {};
const CANTOR_SUPPRESS_SEC = CFG.enforcers.cantorSuppressSec;
const ARMOR_TAG_SEC = CFG.enforcers.armorTagSec;
const GOLEM_EXPOSED_SEC = CFG.enforcers.golemExposedSec;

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
const ENFORCER_LIST = Object.freeze(Object.values(ENFORCER_DEFS));
const ENFORCER_BY_ROLE = Object.freeze(Object.fromEntries(ENFORCER_LIST.map((d) => [d.roleId, d])));
for (const d of ENFORCER_LIST) enforcerState[d.id] = { spawned: false, defeated: false, spawnCount: 0, defeatedCount: 0, enemyId: null, nextLevel: d.spawnRule.firstLevel };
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
  for (let i = 0; i < ENFORCER_LIST.length; i++) {
    const def = ENFORCER_LIST[i];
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

function drawPits(vx, vy) {
  const img = IMG.abyssPit;
  for (let i = 0; i < pits.length; i++) {
    const p = pits[i];
    if (vx !== undefined && !inView(p.x - PIT_DRAW_W, p.y - PIT_DRAW_H, p.x + PIT_DRAW_W, p.y + PIT_DRAW_H, vx, vy, 40)) continue;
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
  metaTick();
  music.update(mode, dt);
  voiceLifecycle(dt);
  stepCombatInput();
  if (stepPauseMenu()) return;
  if (mode === "pause" || mode === "levelup" || mode === "over" || mode === "simp" || mode === "victory") return;
  hero.px = hero.x; hero.py = hero.y;
  prevCamX = cam.x; prevCamY = cam.y;

  const stoned = combat.petrifyT > 0;
  const mx = stoned ? 0 : ((input.down("right") ? 1 : 0) - (input.down("left") ? 1 : 0));
  const my = stoned ? 0 : ((input.down("down") ? 1 : 0) - (input.down("up") ? 1 : 0));
  const dir = norm(mx, my);
  const simpSpeed = HERO_SPEED * META.speedMul * (simpBuffActive("haste") ? SIMP_HASTE_MUL : 1);   // Simp companion HASTE: +25% move speed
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
  const tile = IMG[FLOOR_KEY];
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
const ABYSS_PARALLAX = ABYSS_CFG.parallax;
const VAULT_TILE = ABYSS_CFG.vaultTile;
const HOARD_TILE = ABYSS_CFG.hoardTile;
const LEDGE_SOUTH_H = ABYSS_CFG.ledgeSouthH;
const LEDGE_SIDE_W = ABYSS_CFG.ledgeSideW;
const LEDGE_NORTH_H = ABYSS_CFG.ledgeNorthH;
const LANDMARK_KEYS = ABYSS_CFG.landmarkKeys;
const PILE_KEYS = ABYSS_CFG.pileKeys;
const SAT_KEYS = ABYSS_CFG.satelliteKeys || PILE_KEYS;
const LANDMARK_BAKE_H = ABYSS_CFG.landmarkBakeH;
const PILE_CELL = ABYSS_CFG.pileCell;
const abyssStats = { piles: 0, pileCells: 0, hoardDraws: 0, hoardTiles: 0, landmarks: 0, glints: 0, motes: 0, edgeDraws: 0, ledgeRuns: { south: 0, north: 0, west: 0, east: 0 } };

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
  bake(ABYSS_CFG.floorKey, VAULT_TILE, VAULT_TILE);
  for (const k of PILE_KEYS) {
    const src = HD_SRC[k] || IMG[k];
    if (!src) continue;
    const iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    bake(k, LANDMARK_BAKE_H * iw / ih, LANDMARK_BAKE_H);
  }
  const ledge = HD_SRC[ABYSS_CFG.ledgeKey] || IMG[ABYSS_CFG.ledgeKey];
  if (ledge) {
    const lw = ledge.naturalWidth || ledge.width, lh = ledge.naturalHeight || ledge.height;
    bake(ABYSS_CFG.ledgeKey, 320, 320 * lh / lw);
  }
  floorCache = null;
}
hdCaches.push(() => { bakeAbyssArt(); });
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
      const isHero = hash01(cx, cy, 43) > 0.86;
      const h = isHero
        ? (ABYSS_CFG.propHeroMin || 118) + hash01(cx, cy, 44) * (ABYSS_CFG.propHeroSpan || 22)
        : (ABYSS_CFG.propBaseMin || 62) + hash01(cx, cy, 44) * (ABYSS_CFG.propBaseSpan || 40);
      const x = cx * PILE_CELL + (0.12 + 0.76 * hash01(cx, cy, 45)) * PILE_CELL + ox;
      const y = cy * PILE_CELL + (0.12 + 0.76 * hash01(cx, cy, 46)) * PILE_CELL + oy;
      if (x < rx - 240 || x > rx + VIEW_W + 240 || y < ry - 240 || y > ry + VIEW_H + 240) continue;
      const ang = ABYSS_CFG.uprightProps ? 0 : (hash01(cx, cy, 47) - 0.5) * 1.2;
      const flip = hash01(cx, cy, 48) < 0.5 ? -1 : 1;
      draws += drawPileSprite(key, x, y, h, ang, flip, 1);
      n++; cells++;
      const extra = hash01(cx, cy, 49);
      const sats = ABYSS_CFG.uprightProps ? (extra > 0.52 ? 1 : 0) : (extra > 0.62 ? 2 : extra > 0.28 ? 1 : 0);
      for (let sIdx = 0; sIdx < sats; sIdx++) {
        const k2 = SAT_KEYS[Math.floor(hash01(cx, cy, 50 + sIdx) * SAT_KEYS.length) % SAT_KEYS.length];
        const a2 = hash01(cx, cy, 53 + sIdx) * Math.PI * 2;
        const d2 = h * (0.42 + 0.22 * hash01(cx, cy, 56 + sIdx));
        const h2 = h * (ABYSS_CFG.uprightProps ? (0.42 + 0.22 * hash01(cx, cy, 59 + sIdx)) : (0.55 + 0.3 * hash01(cx, cy, 59 + sIdx)));
        const ang2 = ABYSS_CFG.uprightProps ? 0 : (hash01(cx, cy, 62 + sIdx) - 0.5) * 1.4;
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
  const img = IMG[ABYSS_CFG.floorKey];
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
  for (let i = 0; i < ABYSS_CFG.haze.length; i++) {
    const hz = ABYSS_CFG.haze[i];
    drawRect(ctx, rx, ry, VIEW_W, VIEW_H, hz.color, hz.alpha);
    draws++;
  }
  draws += drawAbyssGlints(rx, ry, ox0(rx), oy0(ry));
  abyssStats.hoardDraws = draws;
  abyssStats.hoardTiles = tiles;
  return draws;
}
function ox0(rx) { return rx * (1 - ABYSS_PARALLAX); }
function oy0(ry) { return ry * (1 - ABYSS_PARALLAX); }

// Deterministic glints and motes, anchored to the parallax hoard and driven by the sim clock (combat.time).
const GLINT_CELL = ABYSS_CFG.glintCell, MOTE_CELL = ABYSS_CFG.moteCell;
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
      drawRect(ctx, gx - s, gy - 0.4, s * 2, 0.8, ABYSS_CFG.glintColorH, a);
      drawRect(ctx, gx - 0.4, gy - s, 0.8, s * 2, ABYSS_CFG.glintColorV, a);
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
      drawRect(ctx, x, y, 1.3, 1.3, ABYSS_CFG.moteColor, a);
      draws++; motes++;
    }
  }
  abyssStats.glints = glints;
  abyssStats.motes = motes;
  return draws;
}

// Edge lips are baked into floorCache with the stone floor. Runs of consecutive edge cells merge into one strip.
function drawLedgeStrip(tc, x, y, w, h, flipY) {
  const img = IMG[ABYSS_CFG.ledgeKey];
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
        const esCol = ABYSS_CFG.edgeShadowColor || "#030101";
        for (let i = 0; i < 12; i++) { drawRect(tc, x - 2, sy0 + i * 8, w + 4, 8, esCol, 0.66 * (1 - i / 12) ** 1.5); draws++; }
        drawRect(tc, x - 1, sy0 - 1, w + 2, 1, esCol, 0.55);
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
  const img = IMG[ABYSS_CFG.ledgeKey];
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
  if (PERIM_CFG.style === "balustrade") {
    if (r.axis === "h") {
      const img = IMG[PERIM_CFG.ropeHKey];
      if (!img) return;
      const x0 = Math.min(r.ax, r.bx), x1 = Math.max(r.ax, r.bx);
      const span = x1 - x0;
      if (span <= 2) return;
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const railH = PERIM_CFG.railH || 38;
      const natW = Math.max(16, railH * iw / ih);
      const yBase = Math.round(r.ay) + 3;
      for (let sx = x0; sx < x1 - 0.5; sx += natW) {
        const segW = Math.min(natW, x1 - sx);
        const srcW = Math.max(1, iw * (segW / natW));
        drawSpriteFrame(ctx, img, 0, srcW, ih, Math.round(sx), yBase, { w: segW, h: railH, anchorX: 0, anchorY: 1 });
      }
    } else {
      const img = IMG[PERIM_CFG.ropeVKey];
      if (!img) return;
      const y0 = Math.min(r.ay, r.by), y1 = Math.max(r.ay, r.by);
      const span = y1 - y0;
      if (span <= 2) return;
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const railVW = PERIM_CFG.railVW || 20;
      const natH = Math.max(16, railVW * ih / iw);
      const xBase = Math.round(r.ax);
      for (let sy = y0; sy < y1 - 0.5; sy += natH) {
        const segH = Math.min(natH, y1 - sy);
        const srcH = Math.max(1, ih * (segH / natH));
        drawSpriteFrame(ctx, img, 0, iw, srcH, xBase, Math.round(sy), { w: railVW, h: segH, anchorX: 0.5, anchorY: 0 });
      }
    }
    return;
  }
  if (r.axis === "h") {
    const img = IMG[PERIM_CFG.ropeHKey];
    if (!img) return;
    const pw = postWidth();
    const x0 = Math.min(r.ax, r.bx), x1 = Math.max(r.ax, r.bx);
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const w = (x1 - x0) + pw * 0.5;
    const h = w * ih / iw;
    const attachY = r.ay - POST_H * ROPE_ATTACH;
    drawSprite(ctx, img, Math.round((x0 + x1) * 0.5), Math.round(attachY - h * 0.06), { w, h, anchorY: 0 });
  } else {
    const img = IMG[PERIM_CFG.ropeVKey];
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
  const img = IMG[PERIM_CFG.postKey];
  if (!img) return;
  drawSprite(ctx, img, Math.round(p.x), Math.round(p.y) + 2, { w: postWidth(), h: POST_H, anchorY: 1 });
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
const HERO_SWORD_DUR = CFG.hero.swordDur;
const HERO_SWORD_RAISED = CFG.hero.swordRaisedDeg * Math.PI / 180;
const HERO_SWORD_LOW = CFG.hero.swordLowDeg * Math.PI / 180;
const HERO_HAND_SOCKET = CFG.hero.handSocket;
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
  nameTag(ctx, MM_X + MM_W / 2, MM_Y + MM_H + 15, CFG.title, CFG.palette.minimapTitle, { font: "bold 10px Georgia, serif" });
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

const _renderPool = [], _renderItems = [];
let _renderCount = 0;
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
    drawGroundFx(vx, vy);
    drawMetaGoldDrops(vx, vy);
    drawSpikeTraps();
    drawDartSightlines();
    drawTelegraphLayer();
    drawWaves();
    // Layer 2 (ground): soft contact shadows under every stanchion.
    drawPostShadows(vx, vy);
    // Layer 2 + 3: ropes, posts, emitters, hero, ally and enemies, Y-sorted with pooled item slots (zero per-frame allocations).
    _renderCount = 0;
    const pushItem = (kind, sy, ref, px, py) => {
      let it = _renderPool[_renderCount];
      if (!it) { it = { kind: "", sy: 0, r: null, p: null, tr: null, a: null, e: null, ex: 0, ey: 0, ax: 0, ay: 0 }; _renderPool[_renderCount] = it; }
      it.kind = kind; it.sy = sy; it.r = null; it.p = null; it.tr = null; it.a = null; it.e = null;
      if (kind === "rope") it.r = ref;
      else if (kind === "post") it.p = ref;
      else if (kind === "dartEmitter") it.tr = ref;
      else if (kind === "simpAlly") { it.a = ref; it.ax = px; it.ay = py; }
      else if (kind === "enemy") { it.e = ref; it.ex = px; it.ey = py; }
      _renderItems[_renderCount++] = it;
    };
    for (let i = 0; i < ropes.length; i++) {
      const r = ropes[i];
      const x0 = Math.min(r.ax, r.bx), x1 = Math.max(r.ax, r.bx);
      const y0 = Math.min(r.ay, r.by), y1 = Math.max(r.ay, r.by);
      if (!inView(x0 - 40, y0 - POST_H - 20, x1 + 40, y1 + 20, vx, vy, 60)) continue;
      pushItem("rope", r.axis === "h" ? r.ay - 0.5 : y1 - 0.5, r);
    }
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      if (!inView(p.x - 60, p.y - POST_H - 20, p.x + 60, p.y + 20, vx, vy, 60)) continue;
      pushItem("post", p.y, p);
    }
    for (let i = 0; i < dartTraps.length; i++) {
      const tr = dartTraps[i];
      if (!inView(tr.x - 80, tr.y - DART_EMITTER_H - 20, tr.x + 80, tr.y + 20, vx, vy, 60)) continue;
      pushItem("dartEmitter", tr.y, tr);
    }
    pushItem("hero", hy, null);
    drawCaptiveSimps(vx, vy);
    if (simpState.ally && inView(simpState.ally.x - 80, simpState.ally.y - SIMP_ALLY_H - 20, simpState.ally.x + 80, simpState.ally.y + 20, vx, vy, 60)) {
      pushItem("simpAlly", simpState.ally.y, simpState.ally, lerp(simpState.ally.px, simpState.ally.x, a), lerp(simpState.ally.py, simpState.ally.y, a));
    }
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      const ex = lerp(e.px, e.x, a), ey = lerp(e.py, e.y, a);
      if (!inView(ex - 90, ey - 160, ex + 90, ey + 40, vx, vy, 60)) continue;
      pushItem("enemy", ey, e, ex, ey);
    }
    _renderItems.length = _renderCount;
    for (const it of sortByY(_renderItems, (d) => d.sy)) {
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
    drawLootItems(vx, vy);
  });
  drawPopups(ctx, popupScreen, { font: "bold 14px Georgia, serif", stroke: "#1a0509", rise: 34 });
  popupScreen.length = 0;
  for (const p of popups) popupScreen.push({ x: p.x - Math.round(vx), y: p.y - Math.round(vy), text: p.text, color: p.color, t: p.t });
  drawMinimapHud(hx, hy);
  drawPitDots();
  drawEnemyDots();
  drawSimpDots();
  drawCombatHud();
  drawMetaGoldHud();
  drawLootNotice();
  if (mode !== "over") drawSimpHud();
  drawMusicButton();
  drawPauseHudButton();
  if (mode === "levelup") drawLevelUpCards();
  else if (mode === "pause") drawPauseMenu();
  else if (mode === "over") { drawDeathChoice(); }
  else if (mode === "victory") { drawVictoryOverlay(); }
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
const SPIKE_TRAP_REL = CFG.traps.spikeRel;
const DART_TRAP_REL = CFG.traps.dartRel;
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
const SIMP_BUFFS = CFG.simps.buffs;
const SIMP_DEFS = CFG.simps.defs;
const SIMP_RESCUE_R = CFG.simps.rescueR;
const SIMP_LABEL_R = CFG.simps.labelR;
const SIMP_COMPANION_SEC = CFG.simps.companionSec;
const SIMP_CAPTIVE_H = CFG.simps.captiveH, SIMP_ALLY_H = CFG.simps.allyH;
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
    voiceHigh("simp-consume");
  } else {
    s.fate = "ally";
    const b = SIMP_BUFFS[s.buff];
    const ax = hero.x - hero.facing * 58, ay = hero.y + 22;
    simpState.ally = { buff: s.buff, simp: s.id, t: SIMP_COMPANION_SEC, x: ax, y: ay, px: ax, py: ay, facing: hero.facing, moving: false };
    popup(hero.x, hero.y - HERO_H - 8, "SIMP: " + b.name, "#ff9ec4");
    sparkBurst(ax, ay - SIMP_ALLY_H * 0.5, 14, ["#ff9ec4", "#e8c36a", "#ff3a6a"], { speed: 130, life: 0.55 });
    simpState.lastChoice = { simp: s.id, choice: "ally", buff: s.buff };
    voiceHigh("simp-summon");
  }
  simpState.active = null;
  luPointer.clicked = null;
  mode = "play";
  // A debug placement opened this Simp over a pending level-up screen: put the level-up back.
  if (voiceSimpOverLevelUp) { voiceSimpOverLevelUp = false; if (combat.cards) mode = "levelup"; else if (combat.levelQueue > 0) openLevelUp(); }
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


// ======================= Stage 2: The Glacial Cloister (?stage=cloister / ?stage=2, 2026-12-26) =======================
// Step 1: HD glacial tile floor + Vespera + obsidian-and-silver frost-lantern balustrade perimeter + Frozen Cathedral Chasm abyss.
// Step 2: Vespera's Mesh Deformer v1.1 animations, 3 declarative LORE.md frost weapons (Glacial Lance, Frostbite Ring,
// Shatter Nova + ?weapons=all preview), and midnight-sapphire & frost-silver Glacial HUD + minimap.
// Still NO enemies, traps, boss, simps, or music yet (added step-by-step next).
const VESPERA_H = IS_CLOISTER ? STAGE.hero.h : 132;
const VESPERA_CFG = IS_CLOISTER ? STAGE.hero : null;
const VESPERA_PAL = STAGE.palette;
const VESPERA_ENEMIES = IS_CLOISTER ? STAGE.enemies : null;
const CLOISTER_CARD_ART = (VESPERA_CFG && VESPERA_CFG.cardArt) || {};
const CLOISTER_CARD_INFO = (VESPERA_CFG && VESPERA_CFG.cardInfo) || {};
const cloister = {
  musicOn: false,
  floorTiles: 0,
  wp: null,
  xp: null,
  health: null,
  mesh: null,
  meshDrawn: 0,
  castT: -1,
  castDir: 1,
  aimX: 1,
  aimY: 0,
  lanceCd: 0.30,
  novaCd: 0.55,
  ringAngle: 0,
  hitstopT: 0,
  spawnT: 1.0,   // Stage 2 polish: calm opening, first Rime-Husk arrives ~1 s in (gradual like Stage 1)
  nextEnemyId: 1,
  lances: [],       // active Glacial Lance projectiles
  novas: [],        // active Shatter Nova expanding shockwave rings
  novaQueue: [],    // staggered concentric nova rings
  motes: [],        // pooled pale-cyan frost sparks & impact shards (drawRect only, zero raw canvas)
  ringPts: [],      // reusable orbit scratch array
  orbs: [],         // Mirror-Seer Frost Orb enemy projectiles
  afterimages: [],  // Shardslayer icy dash afterimages
  gems: [],         // XP shard & Frost Elixir drops
  popups: [],       // floating damage & status popups
  lancesFired: 0,
  novasFired: 0,
  orbsFired: 0,
  kills: 0,
  ringIdx: 0,
  cards: null,
  levelQueue: 0,
  revivesUsed: 0,
  heroIframe: 0,
  heroHurtT: 0,
  bannerText: "",
  bannerT: 0,
  hudRendered: false,
  rolesSeen: new Set(),
};

function cloisterWeaponDef(id) {
  return (VESPERA_CFG && VESPERA_CFG.weaponConfig && VESPERA_CFG.weaponConfig.weapons.find((w) => w.id === id)) || null;
}
function cloisterWeaponLevel(id) {
  if (!cloister.wp || !cloister.wp.hasWeapon(id)) return 0;
  return cloister.wp.getWeaponLevel(id);
}
function cloisterWeaponEvolved(id) {
  return !!(cloister.wp && cloister.wp.hasWeapon(id) && cloister.wp.isEvolved(id));
}
function cloisterWeaponTier(id) {
  const lv = cloisterWeaponLevel(id);
  if (lv <= 0) return 0;
  return cloisterWeaponEvolved(id) ? 6 : clamp(lv, 1, 5);
}
function cloisterPassiveMods() {
  if (!cloister.wp) return { might: 0, haste: 0, moveSpeed: 0, area: 0, pickupRange: 0, armor: 0, wardSec: 0, pierce: 0, knockback: 0 };
  const mightLv = cloister.wp.getPassiveLevel("might") || 0;
  const hasteLv = cloister.wp.getPassiveLevel("haste") || 0;
  const magnetLv = cloister.wp.getPassiveLevel("magnet") || 0;
  const heartLv = cloister.wp.getPassiveLevel("heart") || 0;
  const wardLv = cloister.wp.getPassiveLevel("ward") || 0;
  const permaLv = cloister.wp.getPassiveLevel("permafrost") || 0;
  return {
    wardSec: wardLv * 0.25,
    pierce: permaLv,
    knockback: permaLv * 0.12,
    might: mightLv * 0.12,
    haste: hasteLv * 0.08,
    moveSpeed: hasteLv * 0.08,
    area: magnetLv * 0.10,
    pickupRange: magnetLv * 0.18,
    armor: Math.min(0.45, heartLv * 0.08),
  };
}
function cloisterWeaponStats(id) {
  const def = cloisterWeaponDef(id);
  const lv = cloisterWeaponLevel(id);
  if (!def || lv <= 0) return null;
  const mods = cloisterPassiveMods();
  let st = null;
  if (cloisterWeaponEvolved(id) && VESPERA_CFG && VESPERA_CFG.weaponConfig && VESPERA_CFG.weaponConfig.recipes) {
    const rec = VESPERA_CFG.weaponConfig.recipes.find((r) => r.baseWeapon === id);
    if (rec && rec.evolvedStats) st = { ...rec.evolvedStats };
  }
  if (!st) st = resolveWeaponStats(def, lv, {});
  const out = { ...st };
  out.damage = Math.max(1, Math.round((out.damage || 1) * (1 + mods.might)));
  out.cooldown = Math.max(0.18, (out.cooldown || 0.8) / (1 + mods.haste));
  out.area = (out.area || 1) * (1 + mods.area);
  if (out.knockback) out.knockback = Math.round(out.knockback * (1 + (mods.knockback || 0)));
  if (id === "lance" && out.pierce) out.pierce = Math.round(out.pierce) + (mods.pierce || 0);
  return out;
}
function cloisterWeaponVisual(id) {
  const def = cloisterWeaponDef(id);
  if (!def) return { scale: 1, intensity: 0.4, palette: ["#e8fbff", "#7ce4ff", "#1e6fa8"] };
  const tier = Math.max(1, cloisterWeaponTier(id));
  return resolveVisualProfile(def, tier);
}
function grantCloisterWeapon(id, targetLv) {
  if (!cloister.wp || targetLv <= 0) return;
  if (!cloister.wp.hasWeapon(id)) cloister.wp.applyPick({ kind: "weapon", targetId: id });
  let guard = 0;
  while (cloister.wp.getWeaponLevel(id) < Math.min(5, targetLv) && guard++ < 6) cloister.wp.levelUpWeapon(id);
}
function cloisterBanner(text, dur) {
  cloister.bannerText = String(text || "");
  cloister.bannerT = dur || 1.9;
}
function cloisterPopup(x, y, text, color) {
  if (cloister.popups.length >= 48) cloister.popups.shift();
  cloister.popups.push({ x, y, text: String(text), color: color || "#b8f4ff", t: 0 });
}
function spawnCloisterMote(x, y, vx, vy, size, color, life) {
  if (cloister.motes.length >= 160) return;
  cloister.motes.push({ x, y, vx, vy, size, color, t: 0, life });
}
function spawnCloisterFrostBurst(x, y, count, speedMul) {
  const n = Math.min(20, count || 10);
  const sp = speedMul || 1;
  for (let i = 0; i < n; i++) {
    const h1 = hash01(i * 19 + tick * 7, Math.round(x), Math.round(y));
    const h2 = hash01(i * 31 + tick * 11, Math.round(y), Math.round(x));
    const ang = (i / n) * Math.PI * 2 + (h1 - 0.5) * 0.45;
    const spd = (55 + h2 * 115) * sp;
    const col = i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#9eeeff" : "#44b4f0";
    spawnCloisterMote(x, y, Math.cos(ang) * spd, Math.sin(ang) * spd, 2.2 + h1 * 2.6, col, 0.24 + h2 * 0.22);
  }
}
function findNearestCloisterEnemy(hx, hy, maxR) {
  let best = null, bestD2 = maxR * maxR;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.dead) continue;
    const dx = e.x - hx, dy = (e.y - e.info.h * 0.45) - hy;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = { x: e.x, y: e.y - e.info.h * 0.45 }; }
  }
  return best;
}

// ---------- Stage 2: Frostspire Conclave Spawning & AI ----------
function cloisterRingForTime(t) {
  const rings = (VESPERA_ENEMIES && VESPERA_ENEMIES.densityRings) || [];
  let idx = 0;
  for (let i = 0; i < rings.length; i++) {
    if (t >= rings[i].atSec) idx = i;
  }
  cloister.ringIdx = idx;
  return rings[idx] || null;
}
function spawnCloisterEnemy(roleId, x, y) {
  if (!VESPERA_ENEMIES) return null;
  const info = VESPERA_ENEMIES.info[roleId] || VESPERA_ENEMIES.info.fodder;
  const st = VESPERA_ENEMIES.stats[roleId] || VESPERA_ENEMIES.stats.fodder;
  const hpMul = (roleId === "final" || roleId === "gorgon_viper") ? 1 : 1 + cloister.ringIdx * (VESPERA_ENEMIES.waveHpStep || 0.22);
  const maxHp = Math.max(4, Math.round(st.hp * hpMul));
  const e = {
    id: "c" + (cloister.nextEnemyId++),
    role: roleId,
    info,
    st,
    x, y, px: x, py: y,
    vx: 0, vy: 0, kbVx: 0, kbVy: 0,
    hp: maxHp, maxHp,
    r: info.r,
    facing: x >= hero.x ? -1 : 1,
    hopPhase: E.rng() * Math.PI * 2,
    hurtT: 0,
    contactCd: 0.25,
    state: "chase",     // chase | windup | dash | recover
    stateT: 0,
    atkCd: 0.7 + E.rng() * 1.1,
    ringHitCd: 0,
    dashDx: 1, dashDy: 0,
    dashX0: x, dashY0: y,
    afterT: 0,
    dead: false,
  };
  enemies.push(e);
  cloister.rolesSeen.add(roleId);
  return e;
}
function findCloisterSpawnPoint() {
  for (let tries = 0; tries < 20; tries++) {
    const ang = E.rng() * Math.PI * 2;
    const dist = 360 + E.rng() * 210;
    const sx = clamp(hero.x + Math.cos(ang) * dist, 120, MAP_W - 120);
    const sy = clamp(hero.y + Math.sin(ang) * dist, 120, MAP_H - 120);
    if (isWalkableAt(sx, sy) && stageMap.getSDF(sx, sy) >= 34) return { x: sx, y: sy };
  }
  return null;
}
function stepCloisterSpawns(dt) {
  if (!VESPERA_ENEMIES || NO_SPAWN) return;
  const ring = cloisterRingForTime(combat.time);
  if (!ring) return;
  const gorgonAlive = !!(CL_BOSS_CFG && clActiveGorgon());
  const cap = gorgonAlive ? CL_BOSS_CFG.crowdCap : Math.min(VESPERA_ENEMIES.activeCap || 76, ring.maxLive || 24);
  cloister.spawnT -= dt;
  let liveCount = enemies.length;
  if (gorgonAlive) {
    liveCount = 0;
    for (let i = 0; i < enemies.length; i++) {
      const rr = enemies[i].role;
      if (rr !== "final" && rr !== "gorgon_viper") liveCount++;
    }
  }
  // Stage 2 polish (2026-12-26): gradual opening like Stage 1. Spawns always respect the ring timer and arrive one at a
  // time (never an instant dump up to minLive at t = 0); below minLive the cadence is only mildly faster.
  if (cloister.spawnT > 0) return;
  if (liveCount >= cap) { cloister.spawnT = 0.5; return; }
  // Count active per role
  const counts = { fodder: 0, bruiser: 0, ranged: 0, dasher: 0 };
  for (let i = 0; i < enemies.length; i++) {
    const r = enemies[i].role;
    if (counts[r] !== undefined) counts[r]++;
  }
  const roleOrder = ["fodder", "bruiser", "ranged", "dasher"];
  const batch = 1;
  for (let b = 0; b < batch; b++) {
    if (enemies.length >= cap) break;
    // Prefer roles under their cap; ensure non-fodder roles appear cleanly early too
    const candidates = [];
    for (let i = 0; i < roleOrder.length; i++) {
      const r = roleOrder[i];
      const maxR = (ring.maxActiveByRole && ring.maxActiveByRole[r]) || 0;
      if (counts[r] < maxR) {
        const w = r === "fodder" ? 4 : (counts[r] === 0 ? 5 : 2);
        for (let k = 0; k < w; k++) candidates.push(r);
      }
    }
    if (!candidates.length) break;
    const picked = candidates[Math.floor(E.rng() * candidates.length)];
    const pt = findCloisterSpawnPoint();
    if (pt) {
      spawnCloisterEnemy(picked, pt.x, pt.y);
      counts[picked]++;
    }
  }
  const cd = ring.cooldown || 1.3;
  const belowFloor = liveCount + 1 < (ring.minLive || 0);
  cloister.spawnT = belowFloor ? Math.max(0.45, cd * 0.6) : Math.max(0.45, cd);
}

function damageCloisterEnemy(e, dmg, srcX, srcY, kbForce, src) {
  if (!e || e.dead) return;
  if (src !== "trap" && clSimpBuff("fury")) dmg = dmg * SIMP_FURY_MUL;   // Frostbound Simp companion FURY: +35% weapon damage
  if (e.enforcer && CL_ENF_CFG) dmg = dmg * clEnforcerArmorMul(e, src || "ranged");
  if (e.role === "final" && CL_BOSS_CFG) {
    const arm = clBossArmor(e);
    if (arm > 0) dmg = dmg * (1 - arm);
  }
  const amount = metaMightCarry(Math.max(1, Math.round(dmg)));
  e.hp -= amount;
  if (e.enforcer && CL_ENF_CFG) clOnEnforcerHit(e);
  if (e.role === "final" && CL_BOSS_CFG && e.hp > 0) clOnGorgonHit(e, amount);
  e.hurtT = 0.14;
  const resist = (VESPERA_ENEMIES && VESPERA_ENEMIES.knockbackResist && VESPERA_ENEMIES.knockbackResist[e.role]) || 0;
  const kb = (kbForce || 160) * (1 - resist);
  if (kb > 4) {
    const d = norm(e.x - srcX, e.y - srcY);
    e.kbVx += d.x * kb;
    e.kbVy += d.y * kb;
  }
  cloister.hitstopT = Math.max(cloister.hitstopT, 0.022);
  cloisterPopup(e.x + (E.rng() - 0.5) * 18, e.y - e.info.h * 0.75, "-" + amount, "#b8f4ff");
  spawnCloisterFrostBurst(e.x, e.y - e.info.h * 0.45, 7, 0.85);
  if (e.hp <= 0) {
    e.dead = true;
    cloister.kills++;
    metaDropGold(e);
  lootOnKill(e);
    spawnCloisterFrostBurst(e.x, e.y - e.info.h * 0.45, 15, 1.3);
    // Drop XP gem (and occasional Frost Elixir heal chalice)
    const xpVal = e.info.xp || 1;
    const gemKey = xpVal >= 5 ? "gemGold" : xpVal >= 2 ? "gemPurple" : "gemGreen";
    cloister.gems.push({ kind: "xp", x: e.x, y: e.y - 6, xp: xpVal, sprite: gemKey, age: 0 });
    if (E.rng() < 0.065 && hero.hp < hero.maxHp) {
      cloister.gems.push({ kind: "heal", x: e.x + 12, y: e.y - 4, heal: 4, sprite: "healChalice", age: 0 });
    }
    if (e.enforcer && CL_ENF_CFG) clOnEnforcerDefeated(e);
    if (e.role === "gorgon_viper" && CL_BOSS_CFG) clBoss.events.viperKills++;
    if (e.role === "final" && CL_BOSS_CFG) clOnGorgonDefeated(e);
    else cloisterVoiceKill();
  }
}

function hurtCloisterHero(rawDmg, srcX, srcY) {
  if (mode !== "play" || GOD || cloister.heroIframe > 0) return false;
  const mods = cloisterPassiveMods();
  let dmg = Math.max(1, Math.round(rawDmg * (1 - mods.armor)));
  if (clSimpBuff("shield")) dmg = Math.max(1, Math.round(dmg * SIMP_SHIELD_MUL));   // Frostbound Simp companion SHIELD: -40% incoming
  hero.hp = Math.max(0, hero.hp - dmg);
  cloister.heroIframe = ((VESPERA_CFG && VESPERA_CFG.iframeSec) || 0.7) + (mods.wardSec || 0);   // Cryo Ward: +0.25 s post-hit ward per level
  cloister.heroHurtT = 0.24;
  const d = norm(hero.x - srcX, hero.y - srcY);
  hero.vx += d.x * 160;
  hero.vy += d.y * 160;
  cloisterPopup(hero.x, hero.y - VESPERA_H - 6, "-" + dmg, "#82d8ff");
  spawnCloisterFrostBurst(hero.x, hero.y - VESPERA_H * 0.45, 10, 1.1);
  if (hero.hp <= 0) {
    mode = "over";
    if (VOICE_STAGE2) { voice.stop(); voiceOverStopped = true; }
    luPointer.clicked = null;
    deathPointer.clicked = null;
  }
  return true;
}

function stepCloisterEnemies(dt) {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.dead) { enemies.splice(i, 1); continue; }
    e.px = e.x; e.py = e.y;
    if (e.hurtT > 0) e.hurtT = Math.max(0, e.hurtT - dt);
    if (e.contactCd > 0) e.contactCd = Math.max(0, e.contactCd - dt);
    if (e.atkCd > 0) e.atkCd = Math.max(0, e.atkCd - dt);
    if (e.ringHitCd > 0) e.ringHitCd = Math.max(0, e.ringHitCd - dt);
    e.hopPhase += dt * (e.info.hop ? e.info.hop.rate : 8);

    const dx = hero.x - e.x, dy = hero.y - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist, ny = dy / dist;
    if (e.state !== "dash") e.facing = dx < 0 ? -1 : 1;

    let moveX = 0, moveY = 0;
    if (e.role === "gorgon_viper" && e.tossT > 0) {
      e.tossT = Math.max(0, e.tossT - dt);
      const p = 1 - e.tossT / Math.max(0.01, e.tossDur);
      e.x = lerp(e.tossSX, e.tossEX, p);
      e.y = lerp(e.tossSY, e.tossEY, p);
      e.tossZ = Math.sin(p * Math.PI) * 58;
      if (e.tossT <= 0) e.tossZ = 0;
      continue;
    }
    if (e.role === "final" && CL_BOSS_CFG) {
      const mv = stepCloisterGorgonAI(e, dt, dist, nx, ny);
      moveX = mv[0]; moveY = mv[1];
    } else if (e.enforcer && CL_ENF_CFG) {
      const mv = stepCloisterEnforcerAI(e, dt, dist, nx, ny);
      moveX = mv[0]; moveY = mv[1];
    } else if (e.role === "bruiser") {
      // Glacial Golem: lumbers in, winds up telegraphed Frost-Quake Slam
      if (e.state === "windup") {
        e.stateT += dt;
        if (e.stateT >= e.st.slamWindup) {
          // Commit Frost-Quake Slam
          spawnCloisterFrostBurst(e.x, e.y - 10, 18, 1.55);
          if (dist <= e.st.slamRadius + HERO_RADIUS) {
            hurtCloisterHero(e.st.dmg, e.x, e.y);
          }
          e.state = "chase";
          e.stateT = 0;
          e.atkCd = e.st.slamCd;
        }
      } else {
        if (dist <= e.st.slamRange && e.atkCd <= 0) {
          e.state = "windup";
          e.stateT = 0;
        } else {
          moveX = nx * e.st.speed;
          moveY = ny * e.st.speed;
        }
      }
    } else if (e.role === "ranged") {
      // Mirror-Seer: kites at mid-range, charges, fires Mirror-Seer Frost Orb
      if (e.state === "windup") {
        e.stateT += dt;
        if (e.stateT >= e.st.castWindup) {
          const sx = e.x, sy = e.y - e.info.h * 0.48;
          const aim = norm(hero.x - sx, (hero.y - VESPERA_H * 0.42) - sy);
          cloister.orbs.push({
            x: sx, y: sy, px: sx, py: sy,
            vx: aim.x * e.st.orbSpeed, vy: aim.y * e.st.orbSpeed,
            r: e.st.orbRadius || 11, dmg: e.st.dmg,
            t: 0, life: 2.8, rot: Math.atan2(aim.y, aim.x),
          });
          cloister.orbsFired++;
          spawnCloisterFrostBurst(sx, sy, 6, 0.7);
          e.state = "chase";
          e.stateT = 0;
          e.atkCd = e.st.castCd;
        }
      } else {
        if (dist < e.st.keepMin) { moveX = -nx * e.st.speed * 0.85; moveY = -ny * e.st.speed * 0.85; }
        else if (dist > e.st.keepMax) { moveX = nx * e.st.speed; moveY = ny * e.st.speed; }
        else if (e.atkCd <= 0) { e.state = "windup"; e.stateT = 0; }
        else { moveX = -ny * e.st.speed * 0.45; moveY = nx * e.st.speed * 0.45; }
      }
    } else if (e.role === "dasher") {
      // Shardslayer: locks cyan frost-lane dash telegraph, then skates with icy afterimages
      if (e.state === "windup") {
        e.stateT += dt;
        if (e.stateT >= e.st.dashWindup) {
          e.state = "dash";
          e.stateT = 0;
          e.afterT = 0;
          spawnCloisterFrostBurst(e.x, e.y - 20, 8, 1.0);
        }
      } else if (e.state === "dash") {
        e.stateT += dt;
        e.afterT += dt;
        moveX = e.dashDx * e.st.dashSpeed;
        moveY = e.dashDy * e.st.dashSpeed;
        if (e.afterT >= 0.055) {
          e.afterT = 0;
          if (cloister.afterimages.length < 28) {
            cloister.afterimages.push({ x: e.x, y: e.y, sprite: e.info.sprite, w: e.info.w, h: e.info.h, facing: e.facing, t: 0, life: 0.24 });
          }
        }
        if (e.stateT >= e.st.dashDur) {
          e.state = "chase";
          e.stateT = 0;
          e.atkCd = e.st.dashCd;
        }
      } else {
        if (dist <= e.st.dashTrigger && dist >= 70 && e.atkCd <= 0) {
          e.state = "windup";
          e.stateT = 0;
          e.dashDx = nx; e.dashDy = ny;
          e.dashX0 = e.x; e.dashY0 = e.y;
          e.facing = nx < 0 ? -1 : 1;
        } else {
          moveX = nx * e.st.speed;
          moveY = ny * e.st.speed;
        }
      }
    } else {
      // Rime-Husk Thrall (Fodder): relentless swarm
      moveX = nx * e.st.speed;
      moveY = ny * e.st.speed;
    }

    // Soft enemy-enemy separation
    for (let j = 0; j < enemies.length; j++) {
      if (i === j) continue;
      const o = enemies[j];
      if (o.dead) continue;
      const sx = e.x - o.x, sy = e.y - o.y;
      const minD = e.r + o.r;
      const d2 = sx * sx + sy * sy;
      if (d2 > 0.1 && d2 < minD * minD) {
        const d = Math.sqrt(d2);
        const push = ((minD - d) / minD) * 140;
        moveX += (sx / d) * push;
        moveY += (sy / d) * push;
      }
    }

    // Apply knockback decay
    e.kbVx *= Math.exp(-9 * dt);
    e.kbVy *= Math.exp(-9 * dt);
    const tx = clamp(e.x + (moveX + e.kbVx) * dt, e.r + 16, MAP_W - e.r - 16);
    const ty = clamp(e.y + (moveY + e.kbVy) * dt, e.r + 16, MAP_H - e.r - 16);
    const col = stageMap.resolveCircleCollision(tx, ty, e.r);
    e.x = col.x; e.y = col.y;

    // Contact damage with Vespera
    const cdx = hero.x - e.x, cdy = hero.y - e.y;
    const hitR = HERO_RADIUS + e.r * 0.85;
    if (cdx * cdx + cdy * cdy <= hitR * hitR && e.contactCd <= 0) {
      e.contactCd = e.st.contactCd || 0.75;
      hurtCloisterHero(e.st.dmg, e.x, e.y);
    }
  }

  // Advance Mirror-Seer Frost Orbs
  for (let i = cloister.orbs.length - 1; i >= 0; i--) {
    const o = cloister.orbs[i];
    o.px = o.x; o.py = o.y;
    o.t += dt;
    o.x += o.vx * dt;
    o.y += o.vy * dt;
    o.rot += dt * 4.5;
    const dx = hero.x - o.x, dy = (hero.y - VESPERA_H * 0.42) - o.y;
    if (dx * dx + dy * dy <= (HERO_RADIUS + o.r) * (HERO_RADIUS + o.r)) {
      hurtCloisterHero(o.dmg, o.x, o.y);
      spawnCloisterFrostBurst(o.x, o.y, 8, 0.9);
      cloister.orbs.splice(i, 1);
      continue;
    }
    if (o.t >= o.life || !isWalkableAt(o.x, o.y)) {
      spawnCloisterFrostBurst(o.x, o.y, 5, 0.6);
      cloister.orbs.splice(i, 1);
    }
  }

  // Advance Shardslayer afterimages
  for (let i = cloister.afterimages.length - 1; i >= 0; i--) {
    const af = cloister.afterimages[i];
    af.t += dt;
    if (af.t >= af.life) cloister.afterimages.splice(i, 1);
  }
}

function stepCloisterPickups(dt) {
  metaStepGold(dt);
  const mods = cloisterPassiveMods();
  const pullR = 115 * META.pickupMul * (1 + mods.pickupRange) * (clSimpBuff("magnet") ? SIMP_MAGNET_MUL : 1);   // Frostbound Simp companion MAGNET: 2.2x pull
  const pullR2 = pullR * pullR;
  for (let i = cloister.gems.length - 1; i >= 0; i--) {
    const g = cloister.gems[i];
    g.age += dt;
    const dx = hero.x - g.x, dy = (hero.y - 18) - g.y;
    const d2 = dx * dx + dy * dy;
    if (d2 <= 28 * 28) {
      if (g.kind === "heal") {
        const before = hero.hp;
        hero.hp = Math.min(hero.maxHp, hero.hp + (g.heal || 4));
        cloisterPopup(hero.x, hero.y - VESPERA_H - 4, "+" + Math.round(hero.hp - before) + " HP", "#8ef7c8");
      } else if (cloister.xp) {
        const r = cloister.xp.collectGem(metaXp(g.xp || 1));
        for (let k = 0; k < r.levelUps.length; k++) cloister.levelQueue++;
      }
      cloister.gems.splice(i, 1);
      continue;
    }
    if (d2 <= pullR2) {
      const d = Math.sqrt(d2) || 1;
      const spd = 290 + (1 - d / pullR) * 260;
      g.x += (dx / d) * spd * dt;
      g.y += (dy / d) * spd * dt;
    }
  }
  if (cloister.levelQueue > 0 && !cloister.cards && mode === "play") {
    openCloisterLevelUp();
  }
}

// ---------- Stage 2: Vespera's Frost Weapons (Real Damage + Knockback + Hitstop) ----------
function fireGlacialLance() {
  const st = cloisterWeaponStats("lance");
  if (!st) return;
  const vis = cloisterWeaponVisual("lance");
  const count = Math.max(1, Math.round(st.count || 1));
  const speed = st.speed || 540;
  const range = (st.range || 460) * (st.area || 1);
  const scale = (st.scale || 1) * (0.92 + 0.08 * (vis.scale || 1));
  const sx = hero.x + cloister.aimX * 16;
  const sy = hero.y - VESPERA_H * 0.46 + cloister.aimY * 8;
  const tgt = findNearestCloisterEnemy(sx, sy, Math.max(580, range + 80));
  const baseAng = tgt ? Math.atan2(tgt.y - sy, tgt.x - sx) : Math.atan2(cloister.aimY, cloister.aimX);
  const spread = count > 1 ? 0.14 : 0;
  for (let i = 0; i < count; i++) {
    const off = (i - (count - 1) * 0.5) * spread;
    const ang = baseAng + off;
    cloister.lances.push({
      x: sx, y: sy, px: sx, py: sy,
      vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
      ang, travel: 0, maxRange: range, scale,
      damage: st.damage || 4,
      knockback: st.knockback || 185,
      pierceLeft: Math.max(1, Math.round(st.pierce || 2)),
      hitIds: new Set(),
      moteAcc: 0,
    });
  }
  cloister.lancesFired += count;
  cloister.castT = 0;
  cloister.castDir = Math.cos(baseAng) < 0 ? -1 : 1;
  spawnCloisterFrostBurst(sx + Math.cos(baseAng) * 18, sy + Math.sin(baseAng) * 18, 5, 0.55);
}

function fireShatterNova() {
  const st = cloisterWeaponStats("nova");
  if (!st) return;
  const vis = cloisterWeaponVisual("nova");
  const rings = Math.max(1, Math.round(st.count || 1));
  const reach = (st.reach || 155) * (st.area || 1);
  const dur = st.duration || 0.76;
  const tier = cloisterWeaponTier("nova");
  for (let i = 0; i < rings; i++) {
    if (i === 0) {
      cloister.novas.push({
        x: hero.x, y: hero.y - VESPERA_H * 0.22,
        t: 0, dur, reach: reach * (0.94 + 0.06 * (vis.scale || 1)),
        rot0: (cloister.novasFired * 0.45) % (Math.PI * 2),
        spin: i % 2 === 0 ? 1.15 : -1.15,
        tier, damage: st.damage || 5, knockback: st.knockback || 230,
        hitIds: new Set(),
      });
      cloister.novasFired++;
      spawnCloisterFrostBurst(hero.x, hero.y - VESPERA_H * 0.22, 12, 1.15);
    } else {
      cloister.novaQueue.push({
        delay: i * 0.17, dur: dur * 0.96,
        reach: reach * (0.86 + i * 0.12),
        spin: i % 2 === 0 ? 1.15 : -1.15,
        tier, damage: st.damage || 5, knockback: st.knockback || 230,
      });
    }
  }
  cloister.castT = 0;
  cloister.castDir = hero.facing;
}

function stepCloisterWeapons(dt) {
  if (!cloister.wp) return;
  if (cloister.castT >= 0) {
    cloister.castT += dt;
    if (cloister.castT >= 0.34) cloister.castT = -1;
  }
  // 1. Glacial Lance auto-fire
  const lanceSt = cloisterWeaponStats("lance");
  if (lanceSt) {
    cloister.lanceCd -= dt;
    if (cloister.lanceCd <= 0) {
      fireGlacialLance();
      cloister.lanceCd = Math.max(0.20, lanceSt.cooldown || 0.90);
    }
  }
  // Advance active Glacial Lances & hit Frostspire Conclave enemies
  for (let i = cloister.lances.length - 1; i >= 0; i--) {
    const l = cloister.lances[i];
    l.px = l.x; l.py = l.y;
    const stepX = l.vx * dt, stepY = l.vy * dt;
    l.x += stepX; l.y += stepY;
    l.travel += Math.hypot(stepX, stepY);
    l.moteAcc += dt;
    if (l.moteAcc >= 0.032) {
      l.moteAcc = 0;
      spawnCloisterMote(l.x - Math.cos(l.ang) * 18, l.y - Math.sin(l.ang) * 18, -l.vx * 0.08, -l.vy * 0.08, 2.4 * l.scale, "#9eeeff", 0.20);
    }
    let expired = false;
    for (let j = 0; j < enemies.length; j++) {
      const e = enemies[j];
      if (e.dead || l.hitIds.has(e.id)) continue;
      const ex = e.x, ey = e.y - e.info.h * 0.44;
      const hr = e.r + 16 * l.scale;
      const dx = l.x - ex, dy = l.y - ey;
      if (dx * dx + dy * dy <= hr * hr) {
        l.hitIds.add(e.id);
        damageCloisterEnemy(e, l.damage, l.x - l.vx * 0.02, l.y - l.vy * 0.02, l.knockback, "ranged");
        l.pierceLeft--;
        if (l.pierceLeft <= 0) { expired = true; break; }
      }
    }
    if (expired || l.travel >= l.maxRange || !isWalkableAt(l.x, l.y)) {
      spawnCloisterFrostBurst(l.x, l.y, 7, 0.72);
      cloister.lances.splice(i, 1);
    }
  }

  // 2. Frostbite Ring orbiting crystal shards + contact damage
  const ringSt = cloisterWeaponStats("ring");
  cloister.ringPts.length = 0;
  if (ringSt) {
    const vis = cloisterWeaponVisual("ring");
    const count = Math.max(1, Math.round(ringSt.count || 3));
    const reach = (ringSt.reach || 84) * (ringSt.area || 1);
    const rotSpd = ringSt.speed || 2.45;
    cloister.ringAngle = (cloister.ringAngle + rotSpd * dt) % (Math.PI * 2);
    const cy = hero.y - VESPERA_H * 0.34;
    const sc = 0.92 + 0.14 * (vis.scale || 1);
    for (let i = 0; i < count; i++) {
      const a = cloister.ringAngle + (i / count) * Math.PI * 2;
      const sx = hero.x + Math.cos(a) * reach;
      const sy = cy + Math.sin(a) * reach * 0.56;
      cloister.ringPts.push({ x: sx, y: sy, a, behind: Math.sin(a) < 0, scale: sc });
      // Damage any enemy touched by this shard
      for (let j = 0; j < enemies.length; j++) {
        const e = enemies[j];
        if (e.dead || e.ringHitCd > 0) continue;
        const dx = sx - e.x, dy = sy - (e.y - e.info.h * 0.44);
        const hr = e.r + 18 * sc;
        if (dx * dx + dy * dy <= hr * hr) {
          e.ringHitCd = Math.max(0.18, ringSt.cooldown || 0.38);
          damageCloisterEnemy(e, ringSt.damage || 3, hero.x, hero.y, ringSt.knockback || 155, "melee");
        }
      }
    }
  }

  // 3. Shatter Nova expanding shockwaves + wavefront damage
  const novaSt = cloisterWeaponStats("nova");
  if (novaSt) {
    cloister.novaCd -= dt;
    if (cloister.novaCd <= 0) {
      fireShatterNova();
      cloister.novaCd = Math.max(0.75, novaSt.cooldown || 2.75);
    }
  }
  for (let i = cloister.novaQueue.length - 1; i >= 0; i--) {
    const q = cloister.novaQueue[i];
    q.delay -= dt;
    if (q.delay <= 0) {
      cloister.novas.push({
        x: hero.x, y: hero.y - VESPERA_H * 0.22,
        t: 0, dur: q.dur, reach: q.reach,
        rot0: (cloister.novasFired * 0.55) % (Math.PI * 2),
        spin: q.spin, tier: q.tier,
        damage: q.damage, knockback: q.knockback,
        hitIds: new Set(),
      });
      cloister.novasFired++;
      spawnCloisterFrostBurst(hero.x, hero.y - VESPERA_H * 0.22, 10, 1.0);
      cloister.novaQueue.splice(i, 1);
    }
  }
  for (let i = cloister.novas.length - 1; i >= 0; i--) {
    const n = cloister.novas[i];
    n.t += dt;
    const u = clamp(n.t / n.dur, 0, 1);
    const ease = 1 - Math.pow(1 - u, 2.4);
    const curR = n.reach * (0.24 + 0.76 * ease);
    for (let j = 0; j < enemies.length; j++) {
      const e = enemies[j];
      if (e.dead || n.hitIds.has(e.id)) continue;
      const d = Math.hypot(e.x - n.x, (e.y - e.info.h * 0.35) - n.y);
      if (d <= curR + e.r) {
        n.hitIds.add(e.id);
        damageCloisterEnemy(e, n.damage, n.x, n.y, n.knockback, "melee");
      }
    }
    if (n.t >= n.dur) cloister.novas.splice(i, 1);
  }

  // 4. Advance frost motes & floating popups
  for (let i = cloister.motes.length - 1; i >= 0; i--) {
    const m = cloister.motes[i];
    m.t += dt;
    m.x += m.vx * dt; m.y += m.vy * dt;
    m.vx *= 0.94; m.vy *= 0.94;
    if (m.t >= m.life) cloister.motes.splice(i, 1);
  }
  for (let i = cloister.popups.length - 1; i >= 0; i--) {
    cloister.popups[i].t += dt;
    if (cloister.popups[i].t >= 0.78) cloister.popups.splice(i, 1);
  }
}

// ---------- Stage 2: Vespera's Gothic Level-Up Cards & Death Screen ----------
function cloisterCardText(c) {
  const id = c.targetId || c.id;
  if (c.kind === "evolution") return "EVOLVED: " + String(c.name || id).toUpperCase();
  if (id === "lance") return c.isNew ? "NEW: PIERCING ICE SPEAR" : "MORE LANCES + PIERCE · LV " + (c.toLevel || (cloisterWeaponLevel("lance") + 1));
  if (id === "ring") return c.isNew ? "NEW: ORBITING MIRROR SHARDS" : "+1 SHARD + FASTER ORBIT · LV " + (c.toLevel || (cloisterWeaponLevel("ring") + 1));
  if (id === "nova") return c.isNew ? "NEW: RADIAL CRYO SHOCKWAVE" : "WIDER + CHAINED NOVA · LV " + (c.toLevel || (cloisterWeaponLevel("nova") + 1));
  if (id === "might") return "+12% FROST MIGHT";
  if (id === "haste") return "+8% HASTE & MOVE SPEED";
  if (id === "magnet") return "+10% AREA & +18% GEM PULL";
  if (id === "heart") return "+2 MAX HP, HEAL 2, +8% ARMOR";
  if (id === "ward") return "+0.25S WARD AFTER EACH HIT";
  if (id === "permafrost") return "+1 LANCE PIERCE, +12% KNOCKBACK";
  if (id === "elixir" || c.kind === "fallback") return "INSTANT HEAL +5 HP";
  return String(c.description || c.name || "");
}
function openCloisterLevelUp() {
  if (!cloister.wp) return;
  let choices = [];
  try { choices = cloister.wp.draftChoices({ count: 3, rng: E.rng }) || []; } catch (err) { choices = []; }
  if (!choices.length) {
    cloister.levelQueue = Math.max(0, cloister.levelQueue - 1);
    hero.hp = Math.min(hero.maxHp, hero.hp + 4);
    return;
  }
  cloister.cards = choices;
  luPointer.clicked = null;
  mode = "levelup";
}
function pickCloisterCard(i) {
  if (!cloister.cards || !cloister.cards[i] || !cloister.wp) return false;
  const c = cloister.cards[i];
  try { cloister.wp.applyPick(c); } catch (err) { /* ignore invalid pick */ }
  const id = c.targetId || c.id;
  if (id === "heart") {
    hero.maxHp += 2;
    hero.hp = Math.min(hero.maxHp, hero.hp + 2);
  }
  if (id === "elixir" || c.kind === "fallback") {
    hero.hp = Math.min(hero.maxHp, hero.hp + 5);
  }
  const tierNames = (VESPERA_CFG && VESPERA_CFG.tierNames) || {};
  const baseId = id === "boreal_cataclysm" ? "lance" : id === "empress_crown" ? "ring" : id === "eternal_winter" ? "nova" : id;
  const t = cloisterWeaponTier(baseId);
  if (c.kind === "evolution") cloisterBanner("EVOLVED · " + String(c.name || id).toUpperCase(), 2.2);
  else if (tierNames[id] && t > 0) cloisterBanner(tierNames[id][t] + "  LV " + t, 1.8);
  else cloisterBanner(String((CLOISTER_CARD_INFO[id] && CLOISTER_CARD_INFO[id].name) || c.name || id).toUpperCase(), 1.6);
  voiceMedium();
  cloister.cards = null;
  cloister.levelQueue = Math.max(0, cloister.levelQueue - 1);
  luPointer.clicked = null;
  mode = "play";
  if (cloister.levelQueue > 0) openCloisterLevelUp();
  return true;
}
function cloisterFrostPactAvailable() {
  return cloister.revivesUsed < 1;
}
function retryCloisterRun() {
  enemies.length = 0;
  cloister.lances.length = 0;
  cloister.novas.length = 0;
  cloister.novaQueue.length = 0;
  cloister.orbs.length = 0;
  cloister.afterimages.length = 0;
  cloister.gems.length = 0;
  cloister.motes.length = 0;
  cloister.popups.length = 0;
  cloister.cards = null;
  cloister.levelQueue = 0;
  cloister.kills = 0;
  cloister.revivesUsed = 0;
  cloister.ringIdx = 0;
  cloister.spawnT = 1.0;
  cloister.heroIframe = 1.0;
  cloister.heroHurtT = 0;
  combat.time = 0;
  hero.maxHp = (VESPERA_CFG && VESPERA_CFG.maxHp) || 20;
  hero.hp = hero.maxHp;
  hero.x = hero.px = stageMap.start.x;
  hero.y = hero.py = stageMap.start.y;
  hero.vx = 0; hero.vy = 0; hero.facing = 1; hero.moving = false;
  cloister.xp = createXp({});
  cloister.wp = VESPERA_CFG && VESPERA_CFG.weaponConfig ? createWeaponProgression(VESPERA_CFG.weaponConfig) : null;
  if (cloister.wp) {
    const starter = (VESPERA_CFG && VESPERA_CFG.starterWeapon) || "lance";
    grantCloisterWeapon(starter, WEAPONS_ALL_PARAM ? 3 : 1);
    if (WEAPONS_ALL_PARAM) { grantCloisterWeapon("ring", 3); grantCloisterWeapon("nova", 3); }
  }
  cam.jumpTo(hero.x, hero.y - VESPERA_H * 0.35);
  prevCamX = cam.x; prevCamY = cam.y;
  luPointer.clicked = null; deathPointer.clicked = null; simpPointer.clicked = null;
  resetCloisterTraps();
  resetCloisterSimps();
  resetCloisterEnforcers();
  resetCloisterBoss();
  mode = "play";
  if (VOICE_STAGE2) { voiceSimpOverLevelUp = false; voiceOverStopped = false; voice.reset(); cloisterVoiceHigh("stage-start"); }
  cloisterBanner("THE GLACIAL CLOISTER · FRESH RUN", 1.8);
  spawnCloisterBossPreview();
  metaResetRun();
  metaApplyVitality();
  return true;
}
function reviveCloisterRun() {
  if (!cloisterFrostPactAvailable()) return false;
  cloister.revivesUsed++;
  hero.hp = hero.maxHp;
  cloister.heroIframe = 2.2;
  cloister.heroHurtT = 0;
  cloister.orbs.length = 0;
  // Clearing frost pulse pushes nearby enemies away
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const d = Math.hypot(e.x - hero.x, e.y - hero.y);
    if (d > 240) continue;
    const dir = norm(e.x - hero.x, e.y - hero.y);
    const push = 160 + (1 - d / 240) * 140;
    e.kbVx += dir.x * push;
    e.kbVy += dir.y * push;
  }
  spawnCloisterFrostBurst(hero.x, hero.y - VESPERA_H * 0.35, 20, 1.6);
  cloisterPopup(hero.x, hero.y - VESPERA_H - 10, "FROST PACT!", "#9eeeff");
  luPointer.clicked = null; deathPointer.clicked = null;
  mode = "play";
  return true;
}

function stepCloister(dt) {
  tick++;
  metaTick();
  music.update(mode, dt);   // Stage 2 theme: start, M mute, pause suspend, level-up duck, game-over fade
  voiceLifecycle(dt);
  // Stage 2 never ran the pointer tracker, so card / death-screen clicks were never recorded.
  trackMusicPointer();
  trackLevelUpPointer();
  if (mode === "levelup") {
    // The engine input map binds Digit1/2/3 to pick1/pick2/pick3 (there is no "choose*" action).
    if (input.pressed("pick1")) { pickCloisterCard(0); return; }
    if (input.pressed("pick2")) { pickCloisterCard(1); return; }
    if (input.pressed("pick3")) { pickCloisterCard(2); return; }
    if (luPointer.clicked) {
      const { x, y } = luPointer.clicked; luPointer.clicked = null;
      const cards = cloister.cards || [];
      for (let i = 0; i < cards.length; i++) {
        const r = levelCardRect(i);
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { pickCloisterCard(i); return; }
      }
    }
    return;
  }
  if (mode === "simp") { stepCloisterSimpChoice(); return; }
  if (mode === "victory") { stepCloisterVictory(); return; }
  if (mode === "over") {
    const mBtn = gameOverMenuButtonRect("cloister");
    if (input.pressed("pick3")) { navigateToStageSelect(); return; }
    if (input.pressed("pick1") || input.pressed("retry")) { retryCloisterRun(); return; }
    if ((input.pressed("pick2") || input.pressed("revive")) && cloisterFrostPactAvailable()) { reviveCloisterRun(); return; }
    if (deathPointer.clicked) {
      const { x, y } = deathPointer.clicked; deathPointer.clicked = null;
      if (ptInRect(x, y, mBtn)) { navigateToStageSelect(); return; }
      const idx = deathChoiceAt(x, y);
      if (idx === 0) retryCloisterRun();
      else if (idx === 1 && cloisterFrostPactAvailable()) reviveCloisterRun();
    }
    return;
  }
  if (stepPauseMenu()) return;
  if (cloister.hitstopT > 0) {
    cloister.hitstopT = Math.max(0, cloister.hitstopT - dt);
    return;
  }
  combat.time += dt;
  if (cloister.heroIframe > 0) cloister.heroIframe = Math.max(0, cloister.heroIframe - dt);
  if (cloister.heroHurtT > 0) cloister.heroHurtT = Math.max(0, cloister.heroHurtT - dt);
  if (cloister.bannerT > 0) cloister.bannerT = Math.max(0, cloister.bannerT - dt);

  hero.px = hero.x; hero.py = hero.y;
  prevCamX = cam.x; prevCamY = cam.y;
  const mods = cloisterPassiveMods();
  const moveSpd = HERO_SPEED * META.speedMul * (1 + mods.moveSpeed) * (clSimpBuff("haste") ? SIMP_HASTE_MUL : 1);   // Frostbound Simp companion HASTE: +25% speed
  const frozen = CL_BOSS_CFG && clBoss.petrifyT > 0;
  const mx = frozen ? 0 : (input.down("right") ? 1 : 0) - (input.down("left") ? 1 : 0);
  const my = frozen ? 0 : (input.down("down") ? 1 : 0) - (input.down("up") ? 1 : 0);
  const dir = norm(mx, my);
  const moving = dir.len > 0;
  const k = 1 - Math.exp(-(moving ? 18 : 24) * dt);
  hero.vx = lerp(hero.vx, dir.x * moveSpd, k);
  hero.vy = lerp(hero.vy, dir.y * moveSpd, k);
  if (!moving && Math.abs(hero.vx) < 1 && Math.abs(hero.vy) < 1) { hero.vx = 0; hero.vy = 0; }
  const nx = clamp(hero.x + hero.vx * dt, HERO_RADIUS, MAP_W - HERO_RADIUS);
  const ny = clamp(hero.y + hero.vy * dt, HERO_RADIUS, MAP_H - HERO_RADIUS);
  const res = stageMap.resolveCircleCollision(nx, ny, HERO_RADIUS);
  hero.x = res.x; hero.y = res.y;
  if (mx < 0) hero.facing = -1; else if (mx > 0) hero.facing = 1;
  if (moving) { cloister.aimX = dir.x; cloister.aimY = dir.y; }
  else { cloister.aimX = hero.facing; cloister.aimY = 0; }
  hero.moving = moving;
  if (moving) hero.walkT += dt;
  stepVesperaAnim(dt);

  stepCloisterSpawns(dt);
  stepCloisterEnemies(dt);
  if (!(CL_BOSS_CFG && clBoss.petrifyT > 0)) stepCloisterWeapons(dt);
  if (CL_BOSS_CFG) { stepCloisterBossGate(); stepCloisterBossFx(dt); }
  stepCloisterPickups(dt);
  stepCloisterTraps(dt);
  stepCloisterSimps(dt);
  if (CL_ENF_CFG) { stepCloisterEnforcerSchedule(); stepCloisterCrevasses(); }

  cam.follow(hero.x, hero.y - VESPERA_H * 0.35);
  cam.pan(dt, 0, 0);
}

// ---------- Stage 2: Vespera walk cycle + bust bounce (?v=vesperabounce1, 2026-12-26) ----------
// Same Idle (12-frame ping-pong) and Run (12-frame distance-driven loop) structure Crimson uses, on Vespera's own
// Grok Imagine strips (780x970 cells, feet planted at y=958). The bust then gets a localized sprite-mesh bounce:
// a soft idle breath, a two-beat jiggle locked to the stride, and a short impulse when she casts.
const VESPERA_STRIP_FRAMES = 12;
const VESPERA_CELL_W = 660, VESPERA_CELL_H = 821;   // shipped cells (full-res 780x970 master downscaled; Sprite Maker decode limit 8192 px)
const VESPERA_STRIP_FOOT_Y = 958 * 821 / 970;
const VESPERA_STRIP_BODY_H = 927 * 821 / 970;      // run/idle content height inside a cell (top ~32 .. feet 958 at full res)
const VESPERA_PNG_BODY_FRAC = 1003 / 1024; // hero-vespera.png content height / image height
const VESPERA_RUN_STRIDE_PX = 150;         // same world px per full cycle as Crimson's run
const VESPERA_IDLE_FPS = 9;
// Bust centre measured on the packed cells: run u~0.52 v~0.25, idle u~0.50 v~0.26.
const VESPERA_BUST = { run: { u: 0.52, v: 0.25, ru: 0.16, rv: 0.10 }, idle: { u: 0.50, v: 0.26, ru: 0.17, rv: 0.10 } };
const vesperaAnim = {
  idleT: 0, runPhase: 0, clip: "idle", frame: 0,
  bounce: 0, bouncePhase: 0, impulse: 0, wasCast: false,
};
function vesperaStripReady() { return !!(IMG.vesperaIdle && IMG.vesperaRun); }
function vesperaIdleFrame() {
  const n = VESPERA_STRIP_FRAMES, span = (n - 1) * 2;
  const k = Math.floor(vesperaAnim.idleT * VESPERA_IDLE_FPS) % span;
  return k < n ? k : span - k;
}
function vesperaRunFrame() {
  const p = vesperaAnim.runPhase - Math.floor(vesperaAnim.runPhase);
  return Math.min(VESPERA_STRIP_FRAMES - 1, Math.floor(p * VESPERA_STRIP_FRAMES));
}
function stepVesperaAnim(dt) {
  vesperaAnim.idleT += dt;
  if (hero.moving) {
    const dist = Math.hypot(hero.x - hero.px, hero.y - hero.py);
    vesperaAnim.runPhase += dist / VESPERA_RUN_STRIDE_PX;
  }
  const casting = cloister.castT >= 0;
  if (casting && !vesperaAnim.wasCast) vesperaAnim.impulse = 1;
  vesperaAnim.wasCast = casting;
  if (vesperaAnim.impulse > 0) vesperaAnim.impulse = Math.max(0, vesperaAnim.impulse - dt * 3.2);
}
function applyVesperaBustBounce(mesh, clip) {
  const bust = VESPERA_BUST[clip] || VESPERA_BUST.idle;
  const moving = !!hero.moving;
  // Two vertical beats per stride, phase-locked to the run frames, plus a lighter idle breath.
  const stride = vesperaAnim.runPhase * Math.PI * 4;
  const breath = vesperaAnim.idleT * 2.6;
  const amp = moving ? 0.034 : 0.014;
  const wave = moving ? Math.sin(stride) : Math.sin(breath);
  const kick = vesperaAnim.impulse * 0.028 * Math.sin(vesperaAnim.impulse * Math.PI);
  const bounce = amp * wave + kick;
  vesperaAnim.bounce = bounce;
  vesperaAnim.bouncePhase = moving ? stride : breath;
  applyCageOffsets(mesh, (pt) => {
    const du = (pt.u - bust.u) / bust.ru;
    const dv = (pt.v - bust.v) / bust.rv;
    const w = Math.exp(-(du * du + dv * dv));
    if (w < 0.02) return null;
    // Vertical jiggle, with a little horizontal volume so the bust reads as soft rather than sliding.
    return { dx: (pt.u - bust.u) * bounce * 0.55 * w, dy: bounce * w };
  });
}

// ---------- Stage 2: Rendering (Pure Raw Sprites, Zero Raw Canvas Calls) ----------
function drawVespera(hx, hy) {
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, Math.round(hx), Math.round(hy) + 3, 52, 22, 0.56);
  const flip = hero.facing < 0 ? -1 : 1;
  if (!vesperaStripReady()) {
    const img = IMG.vespera;
    if (!img) return;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const bob = hero.moving ? bobOffset(hero.walkT, 11, 2.4) : bobOffset(combat.time, 2.2, 0.9);
    const w = VESPERA_H * iw / ih;
    if (!cloister.mesh) cloister.mesh = createMeshGrid(MESH_PRESETS.hero.cols, MESH_PRESETS.hero.rows);
    const mesh = cloister.mesh;
    mesh.source = { sx: 0, sy: 0, sw: iw, sh: ih };
    resetMesh(mesh);
    const t = combat.time;
    const breathe = (hero.moving ? 0.022 : 0.018) * Math.sin(t * (hero.moving ? 7.5 : 2.6));
    const swayBend = (hero.moving ? 0.042 * Math.sin(hero.walkT * 10.5) : 0.020 * Math.sin(t * 2.1));
    const leanAngle = hero.moving ? 0.038 * Math.sin(hero.walkT * 5.5) : 0.012 * Math.sin(t * 1.7);
    applyBendSway(mesh, { angle: leanAngle, bend: swayBend, breathe, anchorY: 1 });
    applyVesperaBustBounce(mesh, "idle");
    withTransform(ctx, hx, hy, 0, flip, 1, () => {
      const st = drawDeformedSprite(ctx, img, mesh, { x: -w / 2, y: -VESPERA_H - Math.abs(bob), w, h: VESPERA_H }, { uvInsetPx: 1, clampUV: true });
      cloister.meshDrawn = st && st.drawn ? st.drawn : 0;
    });
    return;
  }
  const running = !!hero.moving;
  const sheet = running ? IMG.vesperaRun : IMG.vesperaIdle;
  const frame = running ? vesperaRunFrame() : vesperaIdleFrame();
  const clip = running ? "run" : "idle";
  vesperaAnim.clip = clip;
  vesperaAnim.frame = frame;
  // Scale so the strip body matches hero-vespera.png's body height at VESPERA_H; feet stay planted.
  const dh = VESPERA_H * VESPERA_PNG_BODY_FRAC * VESPERA_CELL_H / VESPERA_STRIP_BODY_H;
  const dw = dh * VESPERA_CELL_W / VESPERA_CELL_H;
  const bottom = hy + (VESPERA_CELL_H - VESPERA_STRIP_FOOT_Y) * dh / VESPERA_CELL_H;
  const top = bottom - dh;
  if (!cloister.mesh) cloister.mesh = createMeshGrid(MESH_PRESETS.hero.cols, MESH_PRESETS.hero.rows);
  const mesh = cloister.mesh;
  mesh.source = { sx: frame * VESPERA_CELL_W, sy: 0, sw: VESPERA_CELL_W, sh: VESPERA_CELL_H };
  resetMesh(mesh);
  const t = combat.time;
  // Same stride sway / lean family as before, now layered under the frame cycle instead of standing in for it.
  const breathe = (running ? 0.016 : 0.014) * Math.sin(t * (running ? 7.5 : 2.6));
  const swayBend = running ? 0.028 * Math.sin(hero.walkT * 10.5) : 0.016 * Math.sin(t * 2.1);
  const leanAngle = running ? 0.026 * Math.sin(hero.walkT * 5.5) : 0.010 * Math.sin(t * 1.7);
  applyBendSway(mesh, { angle: leanAngle, bend: swayBend, breathe, anchorY: 1 });
  applyVesperaBustBounce(mesh, clip);
  if (cloister.castT >= 0) {
    applySwingFollowThrough(mesh, { dirX: cloister.castDir * flip, intensity: 0.42, phase: cloister.castT, anchorY: 1 });
  }
  if (cloister.heroHurtT > 0) {
    applyHitRecoil(mesh, { dirX: -flip, intensity: 0.5, phase: (0.24 - cloister.heroHurtT) / 0.24, anchorY: 1 });
  }
  // Pure raw sprite: zero white outline, zero wash, zero tint, zero flash.
  withTransform(ctx, hx, hy, 0, flip, 1, () => {
    const st = drawDeformedSprite(ctx, sheet, mesh, { x: -dw / 2, y: top - hy, w: dw, h: dh }, { uvInsetPx: 1, clampUV: true });
    cloister.meshDrawn = st && st.drawn ? st.drawn : 0;
  });
}

function drawCloisterTelegraphs(vx, vy) {
  const fill = VESPERA_PAL.telegraphFill || "rgba(72, 188, 255, 0.22)";
  const border = VESPERA_PAL.telegraphBorder || "#8ee8ff";
  const warn = VESPERA_PAL.telegraphWarn || "#c8f6ff";
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.dead || e.state !== "windup" || e.enforcer) continue;
    if (!inView(e.x - 260, e.y - 260, e.x + 260, e.y + 260, vx, vy, 60)) continue;
    if (e.role === "bruiser") {
      // Glacial Golem Frost-Quake Slam expanding ring telegraph
      const u = clamp(e.stateT / e.st.slamWindup, 0, 1);
      const R = e.st.slamRadius;
      drawEllipseStroke(ctx, e.x, e.y - 4, R, R * 0.62, { color: border, width: 2.2, alpha: 0.85 });
      drawEllipseStroke(ctx, e.x, e.y - 4, R * u, R * 0.62 * u, { color: warn, width: 3.0, alpha: 0.92 });
    } else if (e.role === "dasher") {
      // Shardslayer Frost-Lane Dash telegraph
      const u = clamp(e.stateT / e.st.dashWindup, 0, 1);
      const len = e.st.dashLen || 235;
      const w = e.st.dashWidth || 34;
      const ang = Math.atan2(e.dashDy, e.dashDx);
      withTransform(ctx, e.dashX0, e.dashY0 - 8, ang, 1, 1, () => {
        drawRect(ctx, 0, -w * 0.5, len, w, fill, 0.55 + u * 0.35);
        drawRect(ctx, 0, -w * 0.24, len * u, w * 0.48, warn, 0.35);
        drawStrokeRect(ctx, 0, -w * 0.5, len, w, { color: border, width: 1.8 });
      });
    } else if (e.role === "ranged") {
      // Mirror-Seer frost charge halo
      const u = clamp(e.stateT / e.st.castWindup, 0, 1);
      const r = 16 + (1 - u) * 20;
      drawEllipseStroke(ctx, e.x, e.y - e.info.h * 0.46, r, r, { color: warn, width: 2, alpha: 0.78 });
    }
  }
}

function drawCloisterGems(vx, vy) {
  for (let i = 0; i < cloister.gems.length; i++) {
    const g = cloister.gems[i];
    if (!inView(g.x - 24, g.y - 36, g.x + 24, g.y + 16, vx, vy, 30)) continue;
    const img = IMG[g.sprite];
    if (!img) continue;
    const bob = Math.sin(combat.time * 5 + g.x * 0.05) * 3;
    const h = g.kind === "heal" ? 28 : 22;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const w = h * (iw / ih);
    if (IMG.shadow) drawDecal(ctx, IMG.shadow, Math.round(g.x), Math.round(g.y) + 4, 18, 8, 0.38);
    drawSprite(ctx, img, g.x, g.y - h * 0.5 + bob, { w, h });
  }
}

function drawCloisterAfterimages(vx, vy) {
  for (let i = 0; i < cloister.afterimages.length; i++) {
    const af = cloister.afterimages[i];
    if (!inView(af.x - 60, af.y - af.h - 20, af.x + 60, af.y + 20, vx, vy, 40)) continue;
    const img = IMG[af.sprite];
    if (!img) continue;
    const alpha = clamp(1 - af.t / af.life, 0, 1) * 0.38;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const w = af.h * (iw / ih);
    drawSprite(ctx, img, af.x, af.y - af.h * 0.5, { w, h: af.h, flipX: af.facing < 0, alpha });
  }
}

function drawCloisterEnemy(e, a) {
  const ex = lerp(e.px, e.x, a), ey = lerp(e.py, e.y, a);
  const img = IMG[e.info.sprite];
  if (!img) return;
  const sw = Math.max(30, e.r * 2.2);
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, Math.round(ex), Math.round(ey) + 3, sw, Math.round(sw * 0.42), 0.52);
  const hop = e.info.hop ? Math.abs(Math.sin(e.hopPhase)) * e.info.hop.height : 0;
  const recoilLift = e.hurtT > 0 ? Math.sin((e.hurtT / 0.14) * Math.PI) * 5 : 0;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const h = e.info.h;
  const w = h * (iw / ih);
  // Pure raw sprite: zero white outline, zero wash, zero tint, zero flash.
  const tossLift = e.role === "gorgon_viper" ? (e.tossZ || 0) : 0;
  if (e.role === "final" && e.mesh) {
    resetMesh(e.mesh);
    const breathPhase = combat.time * (e.gorgonPhase >= 2 ? 3.2 : 2.1) + (e.phase || 0);
    applyJellyBounce(e.mesh, { amplitude: 0.018, phase: breathPhase, anchorY: 1 });
    applyBendSway(e.mesh, { amplitude: e.gorgonPhase >= 2 ? 0.038 : 0.024, phase: combat.time * 1.9 + (e.phase || 0), anchorY: 1 });
    withTransform(ctx, ex, ey - hop, 0, e.facing < 0 ? -1 : 1, 1, () => {
      drawDeformedSprite(ctx, img, e.mesh, { x: -w / 2, y: -h, w, h }, { uvInsetPx: 1, clampUV: true });
    });
  } else {
    drawSprite(ctx, img, ex, ey - h * 0.5 - hop - recoilLift - tossLift, { w, h, flipX: e.facing < 0 });
  }
  if (e.enforcer) { drawCloisterEnforcerOverlay(e, a); return; }
  if (e.role === "final") {
    drawBar(ctx, ex - 42, ey - h - 16, 84, 7, e.hp / e.maxHp, { bg: "rgba(5, 12, 26, 0.85)", fill: "#2884b8" });
    nameTag(ctx, ex, ey - h - 28, clBossStaggered(e) ? "EXPOSED" : "ARMORED", clBossStaggered(e) ? "#ffb13c" : "#c9e6f6", { font: "bold 11px Georgia, serif" });
    return;
  }
  if (e.hp < e.maxHp) {
    const bw = Math.min(54, Math.max(28, e.r * 1.9));
    drawBar(ctx, ex - bw * 0.5, ey - h - 10, bw, 4, e.hp / e.maxHp, { bg: "rgba(5, 12, 26, 0.85)", fill: "#6cd8ff" });
  }
}

function drawCloisterOrbs(a, vx, vy) {
  const img = IMG.fxFrostOrb;
  if (!img || !cloister.orbs.length) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (let i = 0; i < cloister.orbs.length; i++) {
    const o = cloister.orbs[i];
    const ox = lerp(o.px, o.x, a), oy = lerp(o.py, o.y, a);
    if (!inView(ox - 32, oy - 32, ox + 32, oy + 32, vx, vy, 30)) continue;
    const h = 30;
    const w = h * (iw / ih);
    drawSprite(ctx, img, ox, oy, { w, h, rot: o.rot });
  }
}

function drawCloisterNovas(vx, vy) {
  const img = IMG.fxShatterNova;
  if (!img || !cloister.novas.length) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (let i = 0; i < cloister.novas.length; i++) {
    const n = cloister.novas[i];
    const u = clamp(n.t / n.dur, 0, 1);
    const ease = 1 - Math.pow(1 - u, 2.4);
    const radius = n.reach * (0.24 + 0.76 * ease);
    if (!inView(n.x - radius, n.y - radius, n.x + radius, n.y + radius, vx, vy, 40)) continue;
    const alpha = u < 0.14 ? (u / 0.14) * 0.94 : (1 - (u - 0.14) / 0.86) * 0.94;
    const d = radius * 2;
    const h = d * (ih / iw);
    drawSprite(ctx, img, n.x, n.y, { w: d, h, rot: n.rot0 + n.spin * u, alpha: clamp(alpha, 0, 1) });
  }
}

function drawCloisterRing(behind) {
  const img = IMG.fxFrostbiteShard;
  if (!img || !cloister.ringPts.length) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (let i = 0; i < cloister.ringPts.length; i++) {
    const pt = cloister.ringPts[i];
    if (pt.behind !== behind) continue;
    const h = 36 * pt.scale;
    const w = h * (iw / ih);
    const tilt = Math.sin(pt.a * 2 + combat.time * 3) * 0.22;
    drawSprite(ctx, img, pt.x, pt.y, { w, h, rot: tilt });
  }
}

function drawCloisterLances(a, vx, vy) {
  const img = IMG.fxGlacialLance;
  if (!img || !cloister.lances.length) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (let i = 0; i < cloister.lances.length; i++) {
    const l = cloister.lances[i];
    const lx = lerp(l.px, l.x, a), ly = lerp(l.py, l.y, a);
    const w = 116 * l.scale;
    const h = w * (ih / iw);
    if (!inView(lx - w, ly - w, lx + w, ly + w, vx, vy, 40)) continue;
    drawSprite(ctx, img, lx, ly, { w, h, rot: l.ang });
  }
}

function drawCloisterMotes(vx, vy) {
  for (let i = 0; i < cloister.motes.length; i++) {
    const m = cloister.motes[i];
    if (!inView(m.x - 6, m.y - 6, m.x + 6, m.y + 6, vx, vy, 20)) continue;
    const alpha = clamp(1 - m.t / m.life, 0, 1) * 0.88;
    const s = m.size * (0.45 + 0.55 * (1 - m.t / m.life));
    drawRect(ctx, m.x - s * 0.5, m.y - s * 0.5, s, s, m.color, alpha);
  }
}

function drawCloisterLevelUpCards() {
  const p = VESPERA_PAL;
  const xs = cloister.xp ? cloister.xp.snapshot() : { level: 1 };
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(3, 8, 18, 0.62)");
  nameTag(ctx, VIEW_W / 2, 72, "LEVEL " + xs.level + "  -  CHOOSE A FROST UPGRADE", "#9eeeff", { font: "bold 24px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 96, "PRESS 1 / 2 / 3 OR CLICK A CARD", "#b8daf2", { font: "12px Georgia, serif" });

  // Left Gothic Portrait Card (Vespera animated 12-frame strip)
  const port = LU_PORT;
  drawRect(ctx, port.x, port.y, port.w, port.h, p.cardBg || "rgba(6, 14, 30, 0.96)");
  drawStrokeRect(ctx, port.x, port.y, port.w, port.h, { color: p.cardBorder || "#5b98c6", width: 2 });
  drawStrokeRect(ctx, port.x + 4, port.y + 4, port.w - 8, port.h - 8, { color: "rgba(154, 216, 255, 0.45)", width: 1 });
  const vArt = IMG.waifuVespera;
  const aw = 162, ah = Math.round(aw * WAIFU_LAYOUT_ASPECT);
  const ax = port.x + (port.w - aw) / 2, ay = port.y + 8;
  drawRect(ctx, ax, ay, aw, ah, "#050b18");
  if (vArt) {
    const wf = waifuStripFrame(vArt);
    drawSpriteFrame(ctx, vArt, cardAnimFrame(), wf.fw, wf.fh, ax + aw / 2, ay + ah / 2, { w: aw, h: ah });
  }
  drawStrokeRect(ctx, ax - 1, ay - 1, aw + 2, ah + 2, { color: "#8ad4ff", width: 2 });
  nameTag(ctx, port.x + port.w / 2, port.y + 252, "VESPERA", "#e6f6ff", { font: "bold 15px Georgia, serif" });
  nameTag(ctx, port.x + port.w / 2, port.y + 276, "LEVEL " + xs.level, "#8ad4ff", { font: "11px Georgia, serif" });

  // 3 Gothic Sapphire-and-Silver Upgrade Cards
  const cards = cloister.cards || [];
  const ptr = levelUpPointer();
  const frame = cardAnimFrame();
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const r = levelCardRect(i), x = r.x, y = r.y, cw = r.w, ch = r.h;
    const isEvo = c.kind === "evolution";
    const hover = ptr.active && ptr.x >= x && ptr.x <= x + cw && ptr.y >= y && ptr.y <= y + ch;
    drawRect(ctx, x, y, cw, ch, isEvo ? (p.cardEvoBg || "rgba(10, 28, 56, 0.97)") : (p.cardBg || "rgba(6, 14, 30, 0.96)"));
    drawStrokeRect(ctx, x, y, cw, ch, { color: isEvo ? (p.cardEvoBorder || "#9beeff") : (hover ? (p.cardHover || "#c8f4ff") : (p.cardBorder || "#5b98c6")), width: isEvo ? 3 : 2 });
    if (isEvo) drawStrokeRect(ctx, x + 4, y + 4, cw - 8, ch - 8, { color: "#4ac4ff", width: 1.5 });
    const id = c.targetId || c.id;
    const info = CLOISTER_CARD_INFO[id] || { name: String(c.name || id).toUpperCase(), icon: "fxGlacialLance" };
    const art = IMG[CLOISTER_CARD_ART[id]] || (c.kind === "fallback" ? IMG.cardElixir : null);
    const caw = cw - 16, cah = Math.round(caw * CARD_LAYOUT_ASPECT);
    const cax = x + 8, cay = y + 8;
    drawRect(ctx, cax, cay, caw, cah, "#050b18");
    if (art) {
      const cf = cardStripFrame(art);
      drawSpriteFrame(ctx, art, frame, cf.fw, cf.fh, cax + caw / 2, cay + cah / 2, { w: caw, h: cah });
    } else {
      const icon = IMG[info.icon];
      if (icon) {
        const iw = icon.naturalWidth || icon.width, ih = icon.naturalHeight || icon.height;
        const sc = Math.min(120 / iw, 120 / ih);
        drawSprite(ctx, icon, cax + caw / 2, cay + cah / 2, { w: iw * sc, h: ih * sc });
      }
    }
    drawStrokeRect(ctx, cax - 1, cay - 1, caw + 2, cah + 2, { color: isEvo ? "#9beeff" : (hover ? "#d8f8ff" : "#6cb4e4"), width: 2 });
    // Key badge
    drawRect(ctx, x + 12, y + 12, 26, 22, isEvo ? "#14487a" : "#0b2242");
    drawStrokeRect(ctx, x + 12, y + 12, 26, 22, { color: isEvo ? "#b8f4ff" : "#7cc4f0", width: 1.5 });
    nameTag(ctx, x + 25, y + 23, String(i + 1), "#eaf8ff", { font: "bold 13px Georgia, serif" });
    if (isEvo) {
      drawRect(ctx, x + cw - 132, y + 12, 120, 22, "#124270");
      drawStrokeRect(ctx, x + cw - 132, y + 12, 120, 22, { color: "#b8f4ff", width: 1.5 });
      nameTag(ctx, x + cw - 72, y + 23, "EVOLUTION READY!", "#eafaff", { font: "bold 10px Georgia, serif" });
    }
    nameTag(ctx, x + cw / 2, y + 206, info.name, isEvo ? "#d8faff" : "#e6f6ff", { font: "bold 15px Georgia, serif" });
    drawRect(ctx, x + 16, y + 222, cw - 32, 1, isEvo ? "rgba(155,238,255,0.65)" : "rgba(108,180,228,0.45)");
    nameTag(ctx, x + cw / 2, y + 246, cloisterCardText(c), "#9ad8ff", { font: "11px Georgia, serif" });
    nameTag(ctx, x + cw / 2, y + 288, "PRESS " + (i + 1), "#7ce4ff", { font: "bold 12px Georgia, serif" });
  }
}

function drawCloisterDeathChoice() {
  const p = VESPERA_PAL;
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(3, 8, 18, 0.76)");
  const px = 110, py = 32, pw = 740, ph = 482;
  drawRect(ctx, px, py, pw, ph, p.cardBg || "rgba(6, 14, 30, 0.96)");
  drawStrokeRect(ctx, px, py, pw, ph, { color: p.cardBorder || "#5b98c6", width: 2 });
  drawStrokeRect(ctx, px + 5, py + 5, pw - 10, ph - 10, { color: "rgba(154, 216, 255, 0.4)", width: 1 });
  nameTag(ctx, VIEW_W / 2, py + 40, "VESPERA HAS FALLEN", "#8ad8ff", { font: "bold 32px Georgia, serif" });
  const xs = cloister.xp ? cloister.xp.snapshot() : { level: 1 };
  nameTag(ctx, VIEW_W / 2, py + 86, "TIME " + fmtRunTime(combat.time) + "    LEVEL " + xs.level + "    KILLS " + cloister.kills + "    GOLD " + metaSummaryGold() + "    BEST " + fmtRunTime(metaSummaryBest()), "#d8f2ff", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 114, "THE GLACIAL CLOISTER · FROSTSPIRE CONCLAVE", "#8ec4e8", { font: "13px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 140, "CHOOSE YOUR FATE", "#b8e6ff", { font: "bold 13px Georgia, serif" });
  const ptr = levelUpPointer();
  for (let i = 0; i < 2; i++) {
    const r = deathCardRect(i), x = r.x, y = r.y, cw = r.w, ch = r.h, cx = x + cw / 2;
    const spent = i === 1 && !cloisterFrostPactAvailable();
    const hover = !spent && ptr.active && deathChoiceAt(ptr.x, ptr.y) === i;
    drawRect(ctx, x, y, cw, ch, spent ? "rgba(8, 12, 20, 0.96)" : (i === 1 ? "rgba(10, 28, 54, 0.97)" : "rgba(6, 16, 34, 0.96)"));
    drawStrokeRect(ctx, x, y, cw, ch, { color: spent ? "#3d4e5e" : (hover ? "#d8f8ff" : (i === 1 ? "#8ad8ff" : "#5b98c6")), width: hover ? 3 : 2 });
    const bx = cx, by = y + 44;
    drawRect(ctx, bx - 20, by - 20, 40, 40, spent ? "rgba(22, 30, 40, 0.9)" : "rgba(14, 48, 86, 0.95)");
    drawStrokeRect(ctx, bx - 20, by - 20, 40, 40, { color: spent ? "#506478" : "#9ad8ff", width: 2 });
    nameTag(ctx, bx, by, String(i + 1), spent ? "#7a8ea0" : "#eaf8ff", { font: "bold 24px Georgia, serif" });
    if (i === 0) {
      nameTag(ctx, cx, y + 98, "RETRY RUN", "#9eeeff", { font: "bold 26px Georgia, serif" });
      nameTag(ctx, cx, y + 132, "START A FRESH RUN", "#d8f2ff", { font: "bold 14px Georgia, serif" });
      nameTag(ctx, cx, y + 158, "FULL HP  -  LEVEL 1  -  GLACIAL LANCE", "#8ec4e8", { font: "13px Georgia, serif" });
      nameTag(ctx, cx, y + 222, "PRESS [1] OR [R]  -  OR CLICK", "#9ad8ff", { font: "bold 13px Georgia, serif" });
    } else if (!spent) {
      nameTag(ctx, cx, y + 98, "FROST PACT", "#7ce4ff", { font: "bold 26px Georgia, serif" });
      nameTag(ctx, cx, y + 124, "REVIVE", "#c8f6ff", { font: "bold 18px Georgia, serif" });
      nameTag(ctx, cx, y + 156, "1 PER RUN  -  KEEPS LEVEL & WEAPONS", "#d8f2ff", { font: "bold 13px Georgia, serif" });
      nameTag(ctx, cx, y + 180, "FULL HP  -  2.2s WARD  -  CRYO PULSE", "#8ec4e8", { font: "12px Georgia, serif" });
      nameTag(ctx, cx, y + 222, "PRESS [2] OR [E]  -  OR CLICK", "#9ad8ff", { font: "bold 13px Georgia, serif" });
    } else {
      nameTag(ctx, cx, y + 98, "FROST PACT", "#60768a", { font: "bold 26px Georgia, serif" });
      nameTag(ctx, cx, y + 130, "PACT SPENT", "#7e96aa", { font: "bold 20px Georgia, serif" });
      nameTag(ctx, cx, y + 160, "ALREADY USED THIS RUN", "#60768a", { font: "13px Georgia, serif" });
      nameTag(ctx, cx, y + 222, "CHOOSE RETRY RUN", "#60768a", { font: "bold 13px Georgia, serif" });
    }
  }
  const mb = gameOverMenuButtonRect("cloister");
  const mhov = ptr.active && ptInRect(ptr.x, ptr.y, mb);
  drawRect(ctx, mb.x, mb.y, mb.w, mb.h, mhov ? "#123a5c" : "#0a2238");
  drawStrokeRect(ctx, mb.x, mb.y, mb.w, mb.h, { color: mhov ? "#e6f6ff" : "#9ad8ff", width: 1.6 });
  nameTag(ctx, mb.x + mb.w / 2, mb.y + mb.h / 2 + 1, "STAGE SELECT  [3]", "#d8f2ff", { font: "bold 12px Georgia, serif" });
}

function drawCloisterMinimap(hx, hy) {
  const p = VESPERA_PAL;
  if (minimapCache) drawSprite(ctx, minimapCache, MM_X - MM_PAD, MM_Y - MM_PAD, { anchorX: 0, anchorY: 0, w: MM_W + MM_PAD * 2, h: MM_H + MM_PAD * 2 });
  else stageMap.drawMinimap(ctx, { x: MM_X, y: MM_Y, w: MM_W, h: MM_H, revealAll: true });
  const dx = MM_X + (hx / MAP_W) * MM_W, dy = MM_Y + (hy / MAP_H) * MM_H;
  drawRect(ctx, dx - 4.5, dy - 4.5, 9, 9, "#050c1a", 0.9);
  drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, p.minimapDot || "#7ce4ff");
  drawStrokeRect(ctx, MM_X - 4, MM_Y - 4, MM_W + 8, MM_H + 8, { color: p.minimapBorder || "#6ca8d4", width: 1.5 });
  const room = roomAt(hx, hy);
  drawRect(ctx, MM_X - 4, MM_Y + MM_H + 4, MM_W + 8, 30, p.hudBg || "rgba(5, 11, 24, 0.84)");
  drawStrokeRect(ctx, MM_X - 4, MM_Y + MM_H + 4, MM_W + 8, 30, { color: p.minimapBorder || "#6ca8d4", width: 1.2 });
  nameTag(ctx, MM_X + MM_W / 2, MM_Y + MM_H + 15, STAGE.title, p.minimapTitle || "#c5e9ff", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, MM_X + MM_W / 2, MM_Y + MM_H + 27, room ? room.name : "", p.minimapRoom || "#88c9f2", { font: "9px Georgia, serif" });
}

function drawCloisterHud() {
  const p = VESPERA_PAL;
  const xs = cloister.xp ? cloister.xp.snapshot() : { level: 1, progress: 0 };
  drawRect(ctx, 12, 12, 268, 56, p.hudBg || "rgba(5, 11, 24, 0.84)");
  drawStrokeRect(ctx, 12, 12, 268, 56, { color: p.hudBorder || "#6ca8d4", width: 1.4 });
  drawStrokeRect(ctx, 14, 14, 264, 52, { color: p.hudInnerBorder || "#2b5c8a", width: 0.8 });
  drawBar(ctx, 20, 19, 252, 14, hero.hp / hero.maxHp, { bg: p.hpBg || "rgba(8, 22, 42, 0.94)", fill: p.hpFill || "#2f94d4" });
  nameTag(ctx, 146, 26, Math.ceil(hero.hp) + " / " + hero.maxHp, p.hpText || "#eaf7ff", { font: "bold 10px Georgia, serif" });
  drawBar(ctx, 20, 38, 252, 8, xs.progress, { bg: p.xpBg || "rgba(6, 18, 34, 0.92)", fill: p.xpFill || "#7ce4ff" });
  nameTag(ctx, 20, 56, "LV " + xs.level + " · KILLS " + cloister.kills, p.hudAccent || "#b8e6ff", { font: "bold 10px Georgia, serif", align: "left" });
  nameTag(ctx, 272, 56, "STAGE II · CLOISTER", p.hudSub || "#8ec4e8", { font: "bold 9px Georgia, serif", align: "right" });

  // Active Frost Weapon Slot Badges
  const order = (VESPERA_CFG && VESPERA_CFG.weaponOrder) || ["lance", "ring", "nova"];
  const tierNames = (VESPERA_CFG && VESPERA_CFG.tierNames) || {};
  const sprites = (VESPERA_CFG && VESPERA_CFG.weaponSprites) || {};
  let wy = 74;
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const lv = cloisterWeaponLevel(id);
    const active = lv > 0;
    const tier = cloisterWeaponTier(id);
    const label = active ? ((tierNames[id] && tierNames[id][tier]) || id.toUpperCase()) : ((tierNames[id] && tierNames[id][1]) || id.toUpperCase());
    drawRect(ctx, 12, wy, 208, 24, p.weaponBadgeBg || "rgba(7, 16, 34, 0.86)", active ? 0.92 : 0.52);
    drawStrokeRect(ctx, 12, wy, 208, 24, { color: active ? (p.weaponBadgeActive || "#9ad8ff") : "#28445e", width: active ? 1.2 : 0.9 });
    const sKey = sprites[id];
    const icon = sKey ? IMG[sKey] : null;
    if (icon) {
      const iw = icon.naturalWidth || icon.width, ih = icon.naturalHeight || icon.height;
      const sc = Math.min(28 / iw, 17 / ih);
      drawSprite(ctx, icon, 27, wy + 12, { w: iw * sc, h: ih * sc, alpha: active ? 1 : 0.32 });
    }
    nameTag(ctx, 44, wy + 12, label, active ? (p.hudAccent || "#b8e6ff") : "#587690", { font: "bold 9px Georgia, serif", align: "left" });
    nameTag(ctx, 212, wy + 12, active ? (tier >= 6 ? "EVO" : "LV " + lv) : "LOCKED", active ? "#7ce4ff" : "#445d74", { font: "bold 9px Georgia, serif", align: "right" });
    wy += 28;
  }

  // Top-center timer & wave badge
  const mm = Math.floor(combat.time / 60), ss = Math.floor(combat.time % 60);
  drawRect(ctx, VIEW_W / 2 - 130, 12, 260, 26, p.hudBg || "rgba(5, 11, 24, 0.84)");
  drawStrokeRect(ctx, VIEW_W / 2 - 130, 12, 260, 26, { color: p.hudBorder || "#6ca8d4", width: 1.2 });
  const centerLabel = "VESPERA   " + mm + ":" + String(ss).padStart(2, "0") + "   FOES " + enemies.length + (WEAPONS_ALL_PARAM ? "   FULL KIT" : "");
  nameTag(ctx, VIEW_W / 2, 25, centerLabel, p.hudAccent || "#b8e6ff", { font: "bold 11px Georgia, serif" });

  if (cloister.bannerT > 0 && cloister.bannerText && mode !== "victory") {
    const ba = clamp(cloister.bannerT / 0.4, 0, 1);
    // Keep the banner inside the gap between the left HUD (ends x=280) and the minimap (starts x=770).
    const leftLimit = 288, rightLimit = 762;
    const avail = rightLimit - leftLimit;
    const text = cloister.bannerText;
    const est12 = text.length * 7.1;
    const fontPx = est12 + 28 <= avail ? 12 : (text.length * 5.6 + 28 <= avail ? 10 : 9);
    const est = text.length * (fontPx === 12 ? 7.1 : fontPx === 10 ? 5.9 : 5.3);
    const bw = Math.min(avail, Math.max(400, Math.ceil(est + 28)));
    const bx = Math.round(clamp(VIEW_W / 2 - bw / 2, leftLimit, rightLimit - bw));
    const by = clActiveGorgon() ? 102 : 48;
    drawRect(ctx, bx, by, bw, 28, "rgba(6, 16, 36, 0.9)", ba);
    drawStrokeRect(ctx, bx, by, bw, 28, { color: "#8ad8ff", width: 1.4 });
    nameTag(ctx, bx + bw / 2, by + 14, text, "#d8f8ff", { font: "bold " + fontPx + "px Georgia, serif" });
  }
  cloister.hudRendered = true;
}

function renderCloister(alpha) {
  cardRenderCount++; // render-only animation clock for Vespera's bouncy level-up portrait + card strips (mirrors render())
  const a = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1;
  const hx = lerp(hero.px, hero.x, a), hy = lerp(hero.py, hero.y, a);
  const cx = lerp(prevCamX, cam.x, a), cy = lerp(prevCamY, cam.y, a);
  const vx = cx - VIEW_W / 2, vy = cy - VIEW_H / 2;
  if (!hdSized) applyHdScale(true);
  if (hdDirty) rebakeHdCaches();
  clearFrame(ctx, VIEW_W, VIEW_H, VOID);
  let draws = 0;
  withTransform(ctx, 0, 0, 0, HD, HD, () => {
    drawRect(ctx, 0, 0, VIEW_W, VIEW_H, VOID);
    withTransform(ctx, -Math.round(vx), -Math.round(vy), 0, 1, 1, () => {
      draws += drawGoldAbyss(vx, vy);
      draws += drawFloorCached(vx, vy);
      drawPostShadows(vx, vy);
      drawCloisterSpikeTraps();
      drawCloisterCrevasses(vx, vy);
      drawCloisterDartSightlines();
      drawCloisterTelegraphs(vx, vy);
      drawCloisterEnforcerTelegraphs(vx, vy);
      if (CL_BOSS_CFG) { drawCloisterGorgonTelegraphs(); drawCloisterGorgonFx(); }
      drawCloisterNovas(vx, vy);
      drawCloisterGems(vx, vy);
      drawMetaGoldDrops(vx, vy);
      drawCloisterAfterimages(vx, vy);
      _renderCount = 0;
      const pushItem = (kind, sy, ref, px, py) => {
        let it = _renderPool[_renderCount];
        if (!it) { it = { kind: "", sy: 0, r: null, p: null, tr: null, a: null, e: null, ex: 0, ey: 0, ax: 0, ay: 0 }; _renderPool[_renderCount] = it; }
        it.kind = kind; it.sy = sy; it.r = null; it.p = null; it.tr = null; it.a = null; it.e = null;
        if (kind === "rope") it.r = ref;
        else if (kind === "post") it.p = ref;
        else if (kind === "enemy") it.e = ref;
        else if (kind === "dartEmitter") it.tr = ref;
        else if (kind === "simpAlly") { it.a = ref; it.ax = px; it.ay = py; }
        _renderItems[_renderCount++] = it;
      };
      for (let i = 0; i < ropes.length; i++) {
        const r = ropes[i];
        const x0 = Math.min(r.ax, r.bx), x1 = Math.max(r.ax, r.bx);
        const y0 = Math.min(r.ay, r.by), y1 = Math.max(r.ay, r.by);
        if (!inView(x0 - 40, y0 - POST_H - 20, x1 + 40, y1 + 20, vx, vy, 60)) continue;
        pushItem("rope", r.axis === "h" ? r.ay - 0.5 : y1 - 0.5, r);
      }
      for (let i = 0; i < posts.length; i++) {
        const p = posts[i];
        if (!inView(p.x - 60, p.y - POST_H - 20, p.x + 60, p.y + 20, vx, vy, 60)) continue;
        pushItem("post", p.y, p);
      }
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e.dead) continue;
        if (!inView(e.x - 90, e.y - e.info.h - 20, e.x + 90, e.y + 30, vx, vy, 60)) continue;
        pushItem("enemy", e.y, e);
      }
      for (let i = 0; i < clDartTraps.length; i++) {
        const tr = clDartTraps[i];
        if (!inView(tr.x - 80, tr.y - DART_EMITTER_H - 20, tr.x + 80, tr.y + 20, vx, vy, 60)) continue;
        pushItem("dartEmitter", tr.y, tr);
      }
      pushItem("hero", hy, null);
      drawCloisterCaptiveSimps(vx, vy);
      if (clSimp.ally && inView(clSimp.ally.x - 80, clSimp.ally.y - 120, clSimp.ally.x + 80, clSimp.ally.y + 20, vx, vy, 60)) {
        pushItem("simpAlly", clSimp.ally.y, clSimp.ally, lerp(clSimp.ally.px, clSimp.ally.x, a), lerp(clSimp.ally.py, clSimp.ally.y, a));
      }
      _renderItems.length = _renderCount;
      for (const it of sortByY(_renderItems, (d) => d.sy)) {
        if (it.kind === "rope") drawRope(it.r);
        else if (it.kind === "post") drawPost(it.p);
        else if (it.kind === "dartEmitter") drawCloisterDartEmitter(it.tr);
        else if (it.kind === "simpAlly") drawCloisterSimpAlly(it.ax, it.ay);
        else if (it.kind === "enemy") drawCloisterEnemy(it.e, a);
        else { drawCloisterRing(true); drawVespera(hx, hy); drawCloisterRing(false); if (CL_BOSS_CFG) drawCloisterPetrify(hx, hy); }
        draws++;
      }
      drawCloisterLances(a, vx, vy);
      drawCloisterOrbs(a, vx, vy);
      drawCloisterMotes(vx, vy);
      drawCloisterTrapDarts(a, vx, vy);
      drawLootItems(vx, vy);
      if (cloister.popups.length) drawPopups(ctx, cloister.popups);
    });
    drawCloisterMinimap(hx, hy);
    drawCloisterSimpDots();
    drawCloisterEnforcerDots();
    if (CL_BOSS_CFG) drawCloisterBossDots();
    drawCloisterHud();
    drawMetaGoldHud();
  drawLootNotice();
    drawCloisterEnforcerHudBar();
    if (CL_BOSS_CFG) drawCloisterBossHudBar();
    if (mode !== "over") drawCloisterSimpHud();
    if (mode === "levelup") drawCloisterLevelUpCards();
    else if (mode === "over") { drawCloisterDeathChoice(); }
    else if (mode === "simp") drawCloisterSimpChoice();
    else if (mode === "victory") { drawCloisterVictoryOverlay(); }
    drawMusicButton();
    drawPauseHudButton();
    if (mode === "pause") drawPauseMenu();
  });
  stats.frames++;
  stats.drawCount = draws;
  cloister.floorTiles = stats.floorCells;
}

// ======================= STAGE 2 STEP 4: GLACIAL CLOISTER FROST TRAPS + FROSTBOUND CAPTIVE SIMPS (2026-12-26) =======================
// Mirrors the Scarlet Nave trap and captive-Simp systems on Stage 2's own runtime, driven by GLACIAL_CLOISTER.traps / .simps.
// Frost-Spike Grate loop 4.0 s: idle 2.0 -> cyan warn 0.9 -> erupted crystal-ice spikes 0.7 -> retract 0.4.
// Frost gargoyle Icicle-Dart loop 4.0 s: idle 2.6 -> cyan sightline warn 0.8 -> fire 0.6. Deterministic from combat.time + phase offsets.
// Both hurt Conclave creatures (through damageCloisterEnemy) and Vespera (through hurtCloisterHero, so i-frames and god=1 apply).
// Four frostbound captive Simps: walking up pauses the run (mode = "simp") with CONSUME (+8 HP / +1 max HP) or LET THEM SIMP
// (15 s companion: FURY / HASTE / MAGNET / SHIELD). Sprites drawn raw: no bob, no bounce, no tint (Splaze: "the simps dont bounce tho").
const CL_TRAPS_CFG = IS_CLOISTER ? STAGE.traps : null;
const CL_SIMPS_CFG = IS_CLOISTER ? STAGE.simps : null;
const clSpikeTraps = [];
const clDartTraps = [];
const clTrapDarts = [];
const clTrapStats = { enemySpikeHits: 0, heroSpikeHits: 0, enemyDartHits: 0, heroDartHits: 0, dartsFired: 0, dartsExpired: 0 };
const clCaptiveSimps = [];
const clSimp = { active: null, ally: null, consumed: 0, freedCount: 0, lastChoice: null };
const CL_SIMP_BUFFS = (CL_SIMPS_CFG && CL_SIMPS_CFG.buffs) || {};

function clSimpBuff(id) { return !!(clSimp.ally && clSimp.ally.buff === id && clSimp.ally.t > 0); }

function buildCloisterTrapsAndSimps() {
  if (!IS_CLOISTER || !CL_TRAPS_CFG) return;
  for (const d of CL_TRAPS_CFG.spikeRel) {
    const c = chamberById(d.room);
    const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
    const p = snapSpot(x0, y0, spikeSpotOk, 300);
    clSpikeTraps.push({ id: "frost-spike-" + (clSpikeTraps.length + 1), kind: "spike", x: p.x, y: p.y, phase: d.phase, room: d.room,
      moved: Math.round(Math.hypot(p.x - x0, p.y - y0)), inside: new Map(), heroInside: false, heroNext: 0, enemyHits: 0, heroHits: 0,
      spawnDist: Math.hypot(p.x - stageMap.start.x, p.y - stageMap.start.y) });
  }
  for (const d of CL_TRAPS_CFG.dartRel) {
    const c = chamberById(d.room);
    const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
    const p = snapSpot(x0, y0, (x, y) => dartSpotOk(x, y, d.dx, d.dy), 320);
    const len = dartLaneEnd(p.x, p.y, d.dx, d.dy);
    const sx = stageMap.start.x - p.x, sy = stageMap.start.y - p.y;
    const along = clamp(sx * d.dx + sy * d.dy, 0, len);
    clDartTraps.push({ id: "icicle-dart-" + (clDartTraps.length + 1), kind: "dart", x: p.x, y: p.y, dx: d.dx, dy: d.dy, phase: d.phase, volley: d.volley, room: d.room,
      moved: Math.round(Math.hypot(p.x - x0, p.y - y0)), len, spawnDist: Math.hypot(sx - d.dx * along, sy - d.dy * along),
      lastU: null, prevPhase: null, pending: [], fired: 0, enemyHits: 0, heroHits: 0 });
  }
  if (!CL_SIMPS_CFG) return;
  for (const d of CL_SIMPS_CFG.defs) {
    const c = chamberById(d.room);
    const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
    const p = snapSpot(x0, y0, clSimpSpotOk, 320);
    clCaptiveSimps.push({ id: d.id, room: d.room, buff: d.buff, x: p.x, y: p.y, freed: false, fate: null });
  }
}
function clSimpSpotOk(x, y) {
  if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < 48) return false;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    if (!isWalkableAt(x + Math.cos(a) * 44, y + Math.sin(a) * 44)) return false;
  }
  for (const d of DOORWAY_ARCHES) if (Math.hypot(x - d.x, y - d.y) < 120) return false;
  for (const tr of clSpikeTraps) if (Math.hypot(x - tr.x, y - tr.y) < 110) return false;
  for (const tr of clDartTraps) if (Math.hypot(x - tr.x, y - tr.y) < 90) return false;
  return true;
}

function clTrapHurtEnemy(e, dmg, kx, ky, trapSrc) {
  if (!e || e.dead) return false;
  const before = e.hp;
  damageCloisterEnemy(e, dmg, e.x - kx, e.y - ky, Math.hypot(kx, ky), trapSrc || "melee");
  return e.hp < before || e.dead;
}
function clTrapHurtHero(dmg, x, y) {
  return hurtCloisterHero(dmg, x, y);
}
function stepCloisterSpikeTraps() {
  const t = combat.time;
  for (const tr of clSpikeTraps) {
    const ph = spikePhaseAt(t, tr.phase);
    if (ph.phase !== "active") { tr.inside.clear(); tr.heroInside = false; continue; }
    const activeT = ph.u - (SPIKE_IDLE + SPIKE_WARN);
    const seen = new Set();
    for (const e of enemies) {
      if (e.dead) continue;
      if (!spikeCovers(tr, e.x, e.y, e.r * 0.5)) continue;
      seen.add(e.id);
      const next = tr.inside.get(e.id);
      if (next === undefined || activeT >= next) {
        if (clTrapHurtEnemy(e, SPIKE_ENEMY_DMG, 0, 0, "melee")) { tr.enemyHits++; clTrapStats.enemySpikeHits++; }
        tr.inside.set(e.id, (next === undefined ? activeT : next) + SPIKE_TICK);
      }
    }
    for (const id of [...tr.inside.keys()]) if (!seen.has(id)) tr.inside.delete(id);
    const heroIn = spikeCovers(tr, hero.x, hero.y, HERO_RADIUS * 0.5);
    if (heroIn) {
      if (!tr.heroInside || activeT >= (tr.heroNext || 0)) {
        if (clTrapHurtHero(SPIKE_HERO_DMG, tr.x, tr.y)) { tr.heroHits++; clTrapStats.heroSpikeHits++; }
        tr.heroNext = (tr.heroInside ? (tr.heroNext || 0) : activeT) + SPIKE_TICK;
      }
    }
    tr.heroInside = heroIn;
  }
}
function launchCloisterDart(tr) {
  clTrapDarts.push({ trap: tr, x: tr.x + tr.dx * 26, y: tr.y + tr.dy * 26, px: tr.x, py: tr.y, dx: tr.dx, dy: tr.dy, travelled: 0, hitIds: new Set(), hitHero: false });
  tr.fired++; clTrapStats.dartsFired++;
}
function stepCloisterDartTraps(dt) {
  const t = combat.time;
  for (const tr of clDartTraps) {
    const ph = dartPhaseAt(t, tr.phase);
    if (tr.lastU !== null && ph.phase === "fire" && (tr.prevPhase === "warn" || ph.u < tr.lastU)) {
      launchCloisterDart(tr);
      if (tr.volley > 1) tr.pending.push(DART_VOLLEY_GAP);
    }
    tr.lastU = ph.u; tr.prevPhase = ph.phase;
    for (let i = tr.pending.length - 1; i >= 0; i--) { tr.pending[i] -= dt; if (tr.pending[i] <= 0) { launchCloisterDart(tr); tr.pending.splice(i, 1); } }
  }
  for (let i = clTrapDarts.length - 1; i >= 0; i--) {
    const d = clTrapDarts[i];
    d.px = d.x; d.py = d.y;
    const step = DART_SPEED * dt;
    d.x += d.dx * step; d.y += d.dy * step; d.travelled += step;
    let gone = d.travelled >= d.trap.len || !isWalkableAt(d.x, d.y);
    if (!gone) {
      for (const e of enemies) {
        if (e.dead || d.hitIds.has(e.id)) continue;
        if (Math.hypot(d.x - e.x, d.y - e.y) < DART_R + e.r) {
          d.hitIds.add(e.id);
          if (clTrapHurtEnemy(e, DART_ENEMY_DMG, d.dx * 90, d.dy * 90, "ranged")) { d.trap.enemyHits++; clTrapStats.enemyDartHits++; }
          spawnCloisterFrostBurst(d.x, d.y - 26, 5, 0.7);
          if (d.hitIds.size >= DART_PIERCE) { gone = true; break; }
        }
      }
    }
    if (!gone && !d.hitHero && Math.hypot(d.x - hero.x, d.y - hero.y) < DART_R + HERO_RADIUS) {
      d.hitHero = true;
      if (clTrapHurtHero(DART_HERO_DMG, d.x, d.y)) { d.trap.heroHits++; clTrapStats.heroDartHits++; }
      gone = true;
    }
    if (gone) { clTrapDarts.splice(i, 1); clTrapStats.dartsExpired++; }
  }
}
function stepCloisterTraps(dt) { if (!CL_TRAPS_CFG) return; stepCloisterSpikeTraps(); stepCloisterDartTraps(dt); }
function resetCloisterTraps() {
  clTrapDarts.length = 0;
  for (const tr of clSpikeTraps) { tr.inside.clear(); tr.heroInside = false; tr.heroNext = 0; tr.enemyHits = 0; tr.heroHits = 0; }
  for (const tr of clDartTraps) { tr.lastU = null; tr.prevPhase = null; tr.pending.length = 0; tr.fired = 0; tr.enemyHits = 0; tr.heroHits = 0; }
  for (const k of Object.keys(clTrapStats)) clTrapStats[k] = 0;
}

// ---------- Frostbound captive Simps ----------
function resetCloisterSimps() {
  for (const s of clCaptiveSimps) { s.freed = false; s.fate = null; }
  clSimp.active = null; clSimp.ally = null; clSimp.consumed = 0; clSimp.freedCount = 0; clSimp.lastChoice = null;
}
function openCloisterSimpChoice(s) {
  clSimp.active = s;
  hero.vx = 0; hero.vy = 0; hero.moving = false;
  luPointer.clicked = null; simpPointer.clicked = null;
  mode = "simp";
}
function stepCloisterSimps(dt) {
  if (!CL_SIMPS_CFG) return;
  const ally = clSimp.ally;
  if (ally) {
    ally.t -= dt;
    ally.px = ally.x; ally.py = ally.y;
    const tx = hero.x - hero.facing * 58, ty = hero.y + 22;
    const dx = tx - ally.x, dy = ty - ally.y, d = Math.hypot(dx, dy);
    ally.moving = d > 6;
    if (d > 6) {
      const sp = Math.min(d, Math.max(HERO_SPEED * 1.15, d * 3.2) * dt);
      const res = stageMap.resolveCircleCollision(ally.x + (dx / d) * sp, ally.y + (dy / d) * sp, 12);
      if (isWalkableAt(res.x, res.y)) { ally.x = res.x; ally.y = res.y; }
      if (dx < -2) ally.facing = -1; else if (dx > 2) ally.facing = 1;
    }
    if (d > 520) { ally.x = tx; ally.y = ty; ally.px = tx; ally.py = ty; }
    if (ally.t <= 0) {
      spawnCloisterFrostBurst(ally.x, ally.y - CL_SIMPS_CFG.allyH * 0.5, 16, 1.0);
      cloisterPopup(ally.x, ally.y - CL_SIMPS_CFG.allyH - 6, "SIMP DEPARTS", "#bfefff");
      clSimp.ally = null;
    }
  }
  if (mode !== "play") return;
  for (const s of clCaptiveSimps) {
    if (s.freed) continue;
    if (Math.hypot(hero.x - s.x, hero.y - s.y) <= CL_SIMPS_CFG.rescueR) { openCloisterSimpChoice(s); return; }
  }
}
function chooseCloisterSimp(i) {
  const s = clSimp.active;
  if (mode !== "simp" || !s || !CL_SIMPS_CFG) return false;
  s.freed = true;
  clSimp.freedCount++;
  if (i === 0) {
    s.fate = "consumed"; clSimp.consumed++;
    let text;
    if (hero.hp >= hero.maxHp) { hero.maxHp += 1; hero.hp = hero.maxHp; text = "+1 MAX HP"; }
    else { hero.hp = Math.min(hero.maxHp, hero.hp + 8); text = "+8 HP"; }
    cloisterPopup(hero.x, hero.y - VESPERA_H - 8, text, "#9ef0ff");
    spawnCloisterFrostBurst(s.x, s.y - CL_SIMPS_CFG.captiveH * 0.5, 18, 1.1);
    clSimp.lastChoice = { simp: s.id, choice: "consume", text };
    cloisterVoiceHigh("simp-consume");
  } else {
    s.fate = "ally";
    const b = CL_SIMP_BUFFS[s.buff];
    const ax = hero.x - hero.facing * 58, ay = hero.y + 22;
    clSimp.ally = { buff: s.buff, simp: s.id, t: CL_SIMPS_CFG.companionSec, x: ax, y: ay, px: ax, py: ay, facing: hero.facing, moving: false };
    cloisterPopup(hero.x, hero.y - VESPERA_H - 8, "SIMP: " + b.name, "#bfefff");
    spawnCloisterFrostBurst(ax, ay - CL_SIMPS_CFG.allyH * 0.5, 14, 1.0);
    clSimp.lastChoice = { simp: s.id, choice: "ally", buff: s.buff };
    cloisterVoiceHigh("simp-summon");
  }
  clSimp.active = null;
  luPointer.clicked = null; simpPointer.clicked = null;
  mode = "play";
  // A debug placement opened this Simp over a pending level-up screen: put the level-up back.
  if (VOICE_STAGE2 && voiceSimpOverLevelUp) { voiceSimpOverLevelUp = false; if (cloister.cards) mode = "levelup"; else if (cloister.levelQueue > 0) openCloisterLevelUp(); }
  return true;
}
function stepCloisterSimpChoice() {
  if (input.pressed("pick1")) { chooseCloisterSimp(0); return; }
  if (input.pressed("pick2")) { chooseCloisterSimp(1); return; }
  if (simpPointer.clicked) {
    const c = simpPointer.clicked; simpPointer.clicked = null;
    const hit = simpChoiceAt(c.x, c.y);
    if (hit === 0 || hit === 1) chooseCloisterSimp(hit);
  }
}

// ---------- Drawing (Sprite System helpers only) ----------
function drawCloisterSpikeBlades(tr, gh) {
  const img = IMG.frostSpikeBlade;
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
function drawCloisterSpikeTraps() {
  if (!CL_TRAPS_CFG) return;
  const t = combat.time;
  for (const tr of clSpikeTraps) {
    const ph = spikePhaseAt(t, tr.phase);
    const key = (ph.phase === "warn" || ph.phase === "retract") ? "frostSpikeWarn" : "frostSpikeIdle";
    const img = IMG[key];
    if (!img) continue;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const gh = SPIKE_W * ih / iw;
    drawDecal(ctx, img, tr.x, tr.y, SPIKE_W, gh, 1, 0);
    if (ph.phase === "active") drawCloisterSpikeBlades(tr, gh);
    if (ph.phase === "warn") {
      const k = 1 - ph.left / SPIKE_WARN;
      drawEllipseStroke(ctx, tr.x, tr.y, SPIKE_HIT_RX + 10 - k * 6, SPIKE_HIT_RY + 8 - k * 5, { color: "#7ce4ff", width: 2.5, alpha: 0.35 + 0.45 * k });
    }
  }
}
function drawCloisterDartSightlines() {
  if (!CL_TRAPS_CFG) return;
  const t = combat.time;
  for (const tr of clDartTraps) {
    const ph = dartPhaseAt(t, tr.phase);
    if (ph.phase !== "warn") continue;
    const k = 1 - ph.left / DART_WARN;
    const ang = Math.atan2(tr.dy, tr.dx);
    const x0 = tr.x + tr.dx * 24, y0 = tr.y - 40 + tr.dy * 24;
    withTransform(ctx, x0, y0, ang, 1, 1, () => {
      drawRect(ctx, 0, -1.5, tr.len - 24, 3, "#6fdcff", 0.16 + 0.22 * k);
    });
    drawEllipseStroke(ctx, x0, y0, 9 + 3 * k, 9 + 3 * k, { color: "#9eeeff", width: 3, alpha: 0.45 + 0.45 * k });
  }
}
function drawCloisterDartEmitter(tr) {
  const img = IMG.frostDartEmitter;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const w = DART_EMITTER_H * iw / ih;
  drawSprite(ctx, img, tr.x, tr.y, { w, h: DART_EMITTER_H, anchorY: 1, flipX: tr.dx < 0 });
}
function drawCloisterTrapDarts(a, vx, vy) {
  const img = IMG.frostDartBolt;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (const d of clTrapDarts) {
    const x = lerp(d.px, d.x, a), y = lerp(d.py, d.y, a);
    if (!inView(x - 70, y - 70, x + 70, y + 30, vx, vy, 60)) continue;
    const w = 58, h = w * ih / iw;
    drawSprite(ctx, img, x, y - 26, { w, h, angle: Math.atan2(d.dy, d.dx) });
  }
}
function drawCloisterCaptiveSimps(vx, vy) {
  if (!CL_SIMPS_CFG) return;
  for (const s of clCaptiveSimps) {
    if (s.freed) continue;
    if (!inView(s.x - 80, s.y - CL_SIMPS_CFG.captiveH - 40, s.x + 80, s.y + 30, vx, vy, 60)) continue;
    const dist = Math.hypot(hero.x - s.x, hero.y - s.y);
    // Subtle pulsing frost-silver / glacier-cyan floor ring (floor only; the Simp sprite itself never bobs).
    const pulse = 0.5 + 0.5 * Math.sin(combat.time * 3.2 + s.x * 0.01);
    drawEllipseStroke(ctx, s.x, s.y + 2, 40 + pulse * 5, 17 + pulse * 2, { color: "#b8d8ee", width: 2, alpha: 0.45 + 0.3 * pulse });
    drawEllipseStroke(ctx, s.x, s.y + 2, 32 + pulse * 3, 13 + pulse * 1.5, { color: "#5fd4ff", width: 1.5, alpha: 0.4 + 0.3 * (1 - pulse) });
    if (IMG.shadow) drawDecal(ctx, IMG.shadow, s.x, s.y + 2, 54, 20, 0.45);
    const img = IMG.frostSimpCaptive;
    if (img) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      drawSprite(ctx, img, s.x, s.y, { w: CL_SIMPS_CFG.captiveH * iw / ih, h: CL_SIMPS_CFG.captiveH, anchorY: 1 });
    }
    if (dist <= CL_SIMPS_CFG.labelR) {
      const k = clamp((CL_SIMPS_CFG.labelR - dist) / 40, 0, 1);
      nameTag(ctx, s.x, s.y - CL_SIMPS_CFG.captiveH - 14, "FROSTBOUND SIMP", "#bfefff", { font: "bold 12px Georgia, serif", alpha: k });
    }
  }
}
function drawCloisterSimpAlly(ex, ey) {
  const ally = clSimp.ally;
  if (!ally || !CL_SIMPS_CFG) return;
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, ex, ey + 2, 50, 18, 0.45);
  drawEllipseStroke(ctx, ex, ey + 2, 30, 12, { color: "#8ee4ff", width: 1.5, alpha: 0.55 });
  const img = IMG.frostSimpAlly;
  if (img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const fade = ally.t < 1.2 ? 0.45 + 0.55 * (ally.t / 1.2) : 1;
    drawSprite(ctx, img, ex, ey, { w: CL_SIMPS_CFG.allyH * iw / ih, h: CL_SIMPS_CFG.allyH, anchorY: 1, flipX: ally.facing < 0, alpha: fade });
  }
}
function drawCloisterSimpHud() {
  const ally = clSimp.ally;
  if (!ally || !CL_SIMPS_CFG) return;
  const b = CL_SIMP_BUFFS[ally.buff];
  const x = 12, y = 162, w = 236, h = 24;   // just below Vespera's three weapon badges (74 + 3 x 28)
  drawRect(ctx, x, y, w, h, "rgba(6, 16, 36, 0.86)");
  drawStrokeRect(ctx, x, y, w, h, { color: "#6cc4ee", width: 1.2 });
  drawBar(ctx, x + 6, y + h - 5, w - 12, 3, clamp(ally.t / CL_SIMPS_CFG.companionSec, 0, 1), { bg: "rgba(8, 22, 42, 0.9)", fill: "#7ce4ff" });
  nameTag(ctx, x + w / 2, y + 10, "SIMP: " + b.name + " " + Math.max(0, ally.t).toFixed(1) + "s", "#d8f6ff", { font: "bold 11px Georgia, serif" });
}
function drawCloisterSimpDots() {
  for (const s of clCaptiveSimps) {
    if (s.freed) continue;
    const dx = MM_X + (s.x / MAP_W) * MM_W, dy = MM_Y + (s.y / MAP_H) * MM_H;
    drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, "#7ce4ff");
    drawStrokeRect(ctx, dx - 4.5, dy - 4.5, 9, 9, { color: "#e6f8ff", width: 1 });
  }
}
function drawCloisterSimpChoice() {
  const p = VESPERA_PAL;
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(3, 7, 16, 0.62)");
  nameTag(ctx, VIEW_W / 2, 56, "FROSTBOUND SIMP FREED", "#c8f4ff", { font: "bold 26px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 84, "CHOOSE THEIR FATE", "#a8cce4", { font: "bold 13px Georgia, serif" });
  const s = clSimp.active;
  const b = (s && CL_SIMP_BUFFS[s.buff]) || CL_SIMP_BUFFS.fury || { name: "FURY", hud: "FURY" };
  const ptr = levelUpPointer();
  const frame = cardAnimFrame();
  const hoverIdx = ptr.active ? simpChoiceAt(ptr.x, ptr.y) : -1;
  for (let i = 0; i < 2; i++) {
    const r = simpCardRect(i), x = r.x, y = r.y, cw = r.w, ch = r.h;
    const hover = hoverIdx === i;
    drawRect(ctx, x, y, cw, ch, i === 0 ? "rgba(8, 22, 46, 0.97)" : "rgba(5, 12, 28, 0.96)");
    drawStrokeRect(ctx, x, y, cw, ch, { color: hover ? "#e6fbff" : "#4f86b0", width: hover ? 3 : 2 });
    drawStrokeRect(ctx, x + 4, y + 4, cw - 8, ch - 8, { color: "rgba(140, 200, 236, 0.45)", width: 1 });
    const art = i === 0 ? IMG.cardFrostSimpConsume : IMG.cardFrostSimpAlly;
    const aw = cw - 16, ah = Math.round(aw * CARD_LAYOUT_ASPECT);
    const ax = x + 8, ay = y + 8;
    drawRect(ctx, ax, ay, aw, ah, "#040a16");
    if (art) { const cf = cardStripFrame(art); drawSpriteFrame(ctx, art, frame, cf.fw, cf.fh, ax + aw / 2, ay + ah / 2, { w: aw, h: ah }); }
    drawStrokeRect(ctx, ax - 1, ay - 1, aw + 2, ah + 2, { color: hover ? "#e6fbff" : "#8cc8ec", width: 2 });
    drawRect(ctx, x + 12, y + 12, 26, 22, i === 0 ? "#123a66" : "#0c2444");
    drawStrokeRect(ctx, x + 12, y + 12, 26, 22, { color: "#8cc8ec", width: 1.5 });
    nameTag(ctx, x + 25, y + 23, String(i + 1), "#e6f8ff", { font: "bold 13px Georgia, serif" });
    const ty = ay + ah;
    nameTag(ctx, x + cw / 2, ty + 28, i === 0 ? "CONSUME" : "LET THEM SIMP", "#d8f2ff", { font: "bold 17px Georgia, serif" });
    drawRect(ctx, x + 16, ty + 44, cw - 32, 1, "rgba(140,200,236,0.45)");
    if (i === 0) {
      nameTag(ctx, x + cw / 2, ty + 64, "+8 HP INSTANT HEAL", "#b8e6ff", { font: "bold 12px Georgia, serif" });
      nameTag(ctx, x + cw / 2, ty + 80, "(+1 MAX HP IF FULL)", "#b8e6ff", { font: "11px Georgia, serif" });
    } else {
      nameTag(ctx, x + cw / 2, ty + 64, "15S COMPANION", "#b8e6ff", { font: "bold 12px Georgia, serif" });
      nameTag(ctx, x + cw / 2, ty + 80, b.name + "  " + b.hud.slice(b.name.length).trim(), "#9ee6ff", { font: "bold 11px Georgia, serif" });
    }
    nameTag(ctx, x + cw / 2, y + ch - 18, "PRESS " + (i + 1) + " OR CLICK", "#7cc8f0", { font: "bold 12px Georgia, serif" });
  }
}
function cloisterTrapsReport() {
  const t = combat.time;
  return {
    time: +t.toFixed(3),
    spawn: { x: stageMap.start.x, y: stageMap.start.y },
    spikes: clSpikeTraps.map((tr) => { const p = spikePhaseAt(t, tr.phase); return { id: tr.id, room: tr.room, x: tr.x, y: tr.y, phaseOffset: tr.phase, phase: p.phase, phaseLeft: +p.left.toFixed(3), spawnDist: +tr.spawnDist.toFixed(1), walkable: isWalkableAt(tr.x, tr.y), enemyHits: tr.enemyHits, heroHits: tr.heroHits }; }),
    darts: clDartTraps.map((tr) => { const p = dartPhaseAt(t, tr.phase); return { id: tr.id, room: tr.room, x: tr.x, y: tr.y, dx: tr.dx, dy: tr.dy, laneLen: tr.len, volley: tr.volley, phaseOffset: tr.phase, phase: p.phase, phaseLeft: +p.left.toFixed(3), walkable: isWalkableAt(tr.x, tr.y), fired: tr.fired, enemyHits: tr.enemyHits, heroHits: tr.heroHits }; }),
    activeDarts: clTrapDarts.map((d) => ({ trap: d.trap.id, x: +d.x.toFixed(1), y: +d.y.toFixed(1), dx: d.dx, dy: d.dy, travelled: +d.travelled.toFixed(1) })),
    hits: { ...clTrapStats },
  };
}
function cloisterSimpsReport() {
  return {
    mode,
    captives: clCaptiveSimps.map((s) => ({ id: s.id, room: s.room, buff: s.buff, x: s.x, y: s.y, freed: s.freed, fate: s.fate, walkable: isWalkableAt(s.x, s.y), room2: (roomAt(s.x, s.y) || {}).id, onSpike: clSpikeTraps.some((tr) => spikeCovers(tr, s.x, s.y, 20)) })),
    active: clSimp.active ? clSimp.active.id : null,
    ally: clSimp.ally ? { buff: clSimp.ally.buff, t: +clSimp.ally.t.toFixed(2), x: +clSimp.ally.x.toFixed(1), y: +clSimp.ally.y.toFixed(1) } : null,
    consumed: clSimp.consumed, freedCount: clSimp.freedCount, lastChoice: clSimp.lastChoice,
    cards: [simpCardRect(0), simpCardRect(1)],
    buffs: { fury: clSimpBuff("fury"), haste: clSimpBuff("haste"), magnet: clSimpBuff("magnet"), shield: clSimpBuff("shield") },
    heroHp: hero.hp, heroMaxHp: hero.maxHp,
  };
}

function bootCloister() {
  keepHdSources();
  applyHdScale(true);
  hdDirty = false;
  bakeMinimap();
  bakeFloorTile();
  bakeCombatSprites();
  bakeAbyssArt();
  hero.maxHp = (VESPERA_CFG && VESPERA_CFG.maxHp) || 20;
  hero.hp = hero.maxHp;
  hero.x = hero.px = stageMap.start.x;
  hero.y = hero.py = stageMap.start.y;
  hero.vx = 0; hero.vy = 0; hero.facing = 1; hero.moving = false;
  cloister.aimX = 1; cloister.aimY = 0;
  cloister.xp = createXp({});
  cloister.wp = VESPERA_CFG && VESPERA_CFG.weaponConfig ? createWeaponProgression(VESPERA_CFG.weaponConfig) : null;
  if (cloister.wp) {
    const forcedLv = (WEAPON_LV_PARAM !== null && Number.isFinite(Number(WEAPON_LV_PARAM))) ? clamp(Math.round(Number(WEAPON_LV_PARAM)), 1, 5) : null;
    const starter = (VESPERA_CFG && VESPERA_CFG.starterWeapon) || "lance";
    const starterTarget = WEAPONS_ALL_PARAM ? (forcedLv || 3) : (forcedLv || 1);
    grantCloisterWeapon(starter, starterTarget);
    if (WEAPONS_ALL_PARAM) {
      const kitLv = forcedLv || 3;
      grantCloisterWeapon("ring", kitLv);
      grantCloisterWeapon("nova", kitLv);
    }
  }
  buildCloisterTrapsAndSimps();
  spawnCloisterEnforcerPreviews();
  spawnCloisterBossPreview();
  cam.jumpTo(hero.x, hero.y - VESPERA_H * 0.35);
  prevCamX = cam.x; prevCamY = cam.y;
  mode = "play";
  metaApplyVitality();
  if (typeof window !== "undefined") {
    window.addEventListener("keydown", (e) => {
      if (e.code === "KeyM" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) cloister.musicOn = !cloister.musicOn;
    });
  }
  loop.on("input", () => { input.step(); });
  loop.on("logic", (e) => { stepCloister(e.dt); });
  loop.on("render", (e) => { renderCloister(e ? e.alpha : 1); });
  loop.start();
  if (!(CL_BOSS_CFG && clActiveGorgon())) cloisterVoiceHigh("stage-start");
}


// ======================= STAGE 2 STEP 5: GLACIAL CLOISTER FROST ENFORCERS (2026-12-26) =======================
// Mirrors Stage 1's Enforcer system (Iron Golem + Blood Cantor) inside Stage 2's own Cloister loop:
// Frostbite Colossus at Lv 10 then every 5 levels after 15 (skipping Lv 15 and 20), Boreal Cantor once at Lv 15,
// repeat appearances +30% HP, pit-pound frozen crevasses, seismic stomp + EXPOSED window, mending hymn, chalice siphon,
// overhead Enforcer HP bar + status/cue tags, sapphire HUD Enforcer bar, banner announcements, minimap markers and drops.
const CL_ENF_CFG = IS_CLOISTER ? STAGE.enforcers : null;
const CL_ENF_ROSTER = (CL_ENF_CFG && CL_ENF_CFG.roster) || [];
const clEnf = { state: {}, pits: [], pitCollapsed: 0, events: { pitPound: 0, stomp: 0, hymn: 0, siphon: 0, siphonHits: 0, crevasseFalls: 0 }, cantorHeals: [], deathCause: null };
function resetCloisterEnforcers() {
  clEnf.pits.length = 0; clEnf.pitCollapsed = 0; clEnf.cantorHeals = []; clEnf.deathCause = null;
  for (const k of Object.keys(clEnf.events)) clEnf.events[k] = 0;
  for (const d of CL_ENF_ROSTER) clEnf.state[d.id] = { spawned: false, defeated: false, spawnCount: 0, defeatedCount: 0, enemyId: null, nextLevel: d.spawnRule.firstLevel };
}
resetCloisterEnforcers();
function clEnfAttack(def, id) { return def.attacks.find((a) => a.id === id) || null; }
function clEnfByParam(v) {
  const k = String(v).toLowerCase();
  return CL_ENF_ROSTER.find((d) => d.id === k || d.param === k || (d.aliases || []).includes(k)) || null;
}
function clEnfLevel() { return cloister.xp ? cloister.xp.snapshot().level : 1; }

// Crevasse placement: open room floor only, clear of walls and doorway mouths (same rules as Stage 1 pits).
function clCrevasseSpotOk(x, y) {
  const C = CL_ENF_CFG;
  if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < C.pitWallClear) return false;
  for (const d of stageMap.getDoorwayArches()) if (Math.hypot(x - d.x, y - d.y) < C.doorwayKeepClear) return false;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    for (const rr of [C.pitOuterR * 0.6, C.pitWallClear + HERO_RADIUS]) {
      if (!isWalkableAt(x + Math.cos(a) * rr, y + Math.sin(a) * rr)) return false;
    }
  }
  let blocked = 0;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (!isWalkableAt(x + Math.cos(a) * (C.pitOuterR + 40), y + Math.sin(a) * (C.pitOuterR + 40))) blocked++;
  }
  return blocked <= 2;
}
function clChooseCrevasseSpot(x, y) {
  if (clCrevasseSpotOk(x, y)) return { x, y, moved: 0 };
  for (let ring = 20; ring <= 140; ring += 20) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + ring * 0.05;
      const px = x + Math.cos(a) * ring, py = y + Math.sin(a) * ring;
      if (clCrevasseSpotOk(px, py)) return { x: px, y: py, moved: ring };
    }
  }
  return null;
}
function clPlaceCrevasse(x, y) {
  const C = CL_ENF_CFG;
  const spot = clChooseCrevasseSpot(x, y);
  if (!spot) return null;
  for (const p of clEnf.pits) if (p.open && Math.hypot(p.x - spot.x, p.y - spot.y) < C.pitKillR * 1.6) return p;
  const open = clEnf.pits.filter((p) => p.open);
  if (open.length >= C.maxPits) { open[0].open = false; clEnf.pitCollapsed++; }
  const pit = { x: spot.x, y: spot.y, killR: C.pitKillR, open: true, born: combat.time, moved: spot.moved };
  clEnf.pits.push(pit);
  spawnCloisterFrostBurst(pit.x, pit.y, 14, 1.2);
  return pit;
}
function clFallIntoCrevasse() {
  if (mode !== "play") return;
  hero.hp = 0;
  clEnf.deathCause = "crevasse";
  clEnf.events.crevasseFalls++;
  mode = "over";
  luPointer.clicked = null;
  deathPointer.clicked = null;
  spawnCloisterFrostBurst(hero.x, hero.y - 10, 16, 0.6);
}
function stepCloisterCrevasses() {
  if (mode !== "play" || GOD || !clEnf.pits.length) return;
  for (const p of clEnf.pits) {
    if (p.open && Math.hypot(hero.x - p.x, hero.y - p.y) < p.killR) { clFallIntoCrevasse(); return; }
  }
}

function clFindEnforcerSpawn(def) {
  const sd = (CL_ENF_CFG && CL_ENF_CFG.spawnDist) || [320, 420];
  for (let tries = 0; tries < 24; tries++) {
    const a = E.rng() * Math.PI * 2;
    const dist = sd[0] + E.rng() * (sd[1] - sd[0]);
    const x = hero.x + Math.cos(a) * dist, y = hero.y + Math.sin(a) * dist;
    if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < 44) continue;
    const rs = stageMap.resolveCircleCollision(x, y, 36);
    if (rs.collided || Math.hypot(rs.x - hero.x, rs.y - hero.y) < 300) continue;
    if (!isWalkableAt(rs.x, rs.y)) continue;
    if (enemies.some((o) => o.enforcer && !o.dead && Math.hypot(o.x - rs.x, o.y - rs.y) < 150)) continue;
    return rs;
  }
  for (let tries = 0; tries < 12; tries++) {
    const a = E.rng() * Math.PI * 2;
    const rs = stageMap.resolveSpawnPoint(hero.x + Math.cos(a) * 380, hero.y + Math.sin(a) * 380, { playerX: hero.x, playerY: hero.y, minClearance: 44, minPlayerDist: 300 });
    if (rs && rs.ok && isWalkableAt(rs.x, rs.y) && Math.hypot(rs.x - hero.x, rs.y - hero.y) >= 300) return rs;
  }
  return null;
}
function spawnCloisterEnforcer(id, opt) {
  if (!CL_ENF_CFG) return null;
  const def = CL_ENF_ROSTER.find((d) => d.id === id) || clEnfByParam(id);
  if (!def) return null;
  const rs = clFindEnforcerSpawn(def);
  if (!rs) return null;
  const st = clEnf.state[def.id];
  const e = spawnCloisterEnemy(def.roleId, rs.x, rs.y);
  if (!e) return null;
  // Enforcers ignore the wave HP multiplier; repeat appearances scale by repeatHpStep (Stage 1: +30%).
  const scale = 1 + (CL_ENF_CFG.repeatHpStep || 0.3) * st.spawnCount;
  e.maxHp = Math.round(e.st.hp * scale); e.hp = e.maxHp;
  e.enforcer = def;
  e.state = "chase"; e.stateT = 0; e.atkCd = 1.2;
  e.atkIdx = 0; e.atk = null; e.tx = e.x; e.ty = e.y;
  e.exposedT = 0; e.suppressTimer = 0; e.lastHitAt = -99; e.hitCount = 0;
  e.appearance = st.spawnCount;
  st.spawned = true; st.spawnCount++; st.enemyId = e.id;
  if (!(opt && opt.quiet)) cloisterBanner(def.banner + "  -  " + def.bannerSub, 3.6);
  spawnCloisterFrostBurst(e.x, e.y - e.info.h * 0.4, 18, 1.4);
  return e;
}
function stepCloisterEnforcerSchedule() {
  if (!CL_ENF_CFG || !cloister.xp) return;
  const lvl = clEnfLevel();
  const due = [];
  for (const def of CL_ENF_ROSTER) {
    const st = clEnf.state[def.id];
    const rule = def.spawnRule;
    if (rule.kind !== "level") continue;
    while (lvl >= st.nextLevel) {
      if (!(rule.skipLevels && rule.skipLevels.includes(st.nextLevel))) due.push(def);
      st.nextLevel = rule.once || !(rule.repeatEvery > 0) ? Infinity : st.nextLevel + rule.repeatEvery;
    }
  }
  if (!due.length) return;
  const spawned = due.filter((def) => spawnCloisterEnforcer(def.id, { quiet: true }));
  if (!spawned.length) return;
  if (spawned.length === 1) cloisterBanner(spawned[0].banner + "  -  LEVEL " + lvl + " - " + spawned[0].bannerSub, 3.6);
  else cloisterBanner("ENFORCERS: " + spawned.map((d) => d.name).join(" & ") + "  -  LEVEL " + lvl, 4.0);
}
function spawnCloisterEnforcerPreviews() {
  const v = params.get("enforcer");
  if (!CL_ENF_CFG || !v) return;
  const k = String(v).toLowerCase();
  let list = [];
  if (k === "both" || k === "all") list = CL_ENF_ROSTER.slice();
  else list = k.split(",").map((x) => clEnfByParam(x.trim())).filter(Boolean);
  list = [...new Set(list)];
  const spawned = list.filter((def) => spawnCloisterEnforcer(def.id, { quiet: true }));
  if (spawned.length === 1) cloisterBanner(spawned[0].banner + "  -  " + spawned[0].bannerSub, 3.6);
  else if (spawned.length > 1) cloisterBanner("ENFORCERS: " + spawned.map((d) => d.name).join(" & ") + "  -  TWO ENFORCERS WALK THE CLOISTER", 4.0);
}

// Armor: Frostbite Colossus takes 90% less from ranged hits (Glacial Lance, icicle darts) and 20% less from melee
// (Frostbite Ring, Shatter Nova); armor drops to 0 while EXPOSED for 2 s after his stomp lands.
function clEnforcerArmorMul(e, src) {
  const def = e.enforcer;
  if (!def) return 1;
  if (def.id === "frostbite_colossus" && e.exposedT > 0) return 1;
  let armor = def.armor || 0;
  if (def.armorByType && src && def.armorByType[src] !== undefined) armor = def.armorByType[src];
  return 1 - armor;
}
function clHealEnemy(e, amount) {
  if (!e || e.dead || !(amount > 0)) return 0;
  const before = e.hp;
  e.hp = Math.min(e.maxHp, e.hp + amount);
  return e.hp - before;
}
function clOnEnforcerHit(e) {
  if (e.enforcer && e.enforcer.id === "boreal_cantor") { e.suppressTimer = CL_ENF_CFG.cantorSuppressSec; e.lastHitAt = combat.time; e.hitCount++; }
}
function clOnEnforcerDefeated(e) {
  const def = e.enforcer;
  const st = clEnf.state[def.id];
  st.defeated = true; st.defeatedCount++;
  cloisterBanner(def.defeatBanner + "  -  " + def.defeatSub, 3.2);
  const n = (def.drops && def.drops.count) || 2, xp = (def.drops && def.drops.xp) || 6;
  for (let i = 0; i < n; i++) cloister.gems.push({ kind: "xp", x: e.x + (E.rng() - 0.5) * 70, y: e.y - 6 + (E.rng() - 0.5) * 40, xp, sprite: "gemGold", age: 0 });
}

function clEnforcerCommit(e) {
  const def = e.enforcer, atk = e.atk;
  if (!atk) return;
  const hx = hero.x, hy = hero.y - 20;
  if (atk.id === "pit-pound") {
    clEnf.events.pitPound++;
    clPlaceCrevasse(e.tx, e.ty + 24);
    if (Math.hypot(hx - e.tx, hy - e.ty) <= atk.radius + HERO_RADIUS * 0.5) hurtCloisterHero(atk.damage, e.x, e.y);
  } else if (atk.id === "seismic-stomp") {
    clEnf.events.stomp++;
    e.exposedT = CL_ENF_CFG.golemExposedSec;
    spawnCloisterFrostBurst(e.x, e.y - 6, 20, 1.8);
    const d = Math.hypot(hx - e.x, hy - e.y);
    if (d <= atk.radius + HERO_RADIUS * 0.5) {
      hurtCloisterHero(atk.damage, e.x, e.y);
      const nx = d > 0 ? (hx - e.x) / d : 1, ny = d > 0 ? (hy - e.y) / d : 0;
      const kb = stageMap.resolveCircleCollision(hero.x + nx * 90, hero.y + ny * 90, HERO_RADIUS);
      hero.x = kb.x; hero.y = kb.y; hero.vx = nx * 260; hero.vy = ny * 260;
    }
  } else if (atk.id === "mending-hymn") {
    clEnf.events.hymn++;
    const suppressed = e.suppressTimer > 0;
    const selfHeal = clHealEnemy(e, suppressed ? 4 : 18);
    let allies = 0, allyHealed = 0;
    for (const o of enemies) {
      if (o === e || o.dead || o.enforcer) continue;
      if (Math.hypot(o.x - e.x, o.y - e.y) > atk.radius) continue;
      const h = clHealEnemy(o, suppressed ? 2 : 6);
      if (h > 0) { allies++; allyHealed += h; cloisterPopup(o.x, o.y - o.info.h - 6, "+" + h + " HP", "#8fffe0"); }
    }
    if (selfHeal > 0) cloisterPopup(e.x, e.y - e.info.h - 22, "+" + selfHeal + " HP", "#8fffe0");
    spawnCloisterFrostBurst(e.x, e.y - e.info.h * 0.5, 18, 1.3);
    clEnf.cantorHeals.push({ suppressed, selfHeal, allies, allyHealed });
    if (clEnf.cantorHeals.length > 20) clEnf.cantorHeals.shift();
  } else if (atk.id === "chalice-siphon") {
    clEnf.events.siphon++;
    spawnCloisterFrostBurst(e.tx, e.ty, 10, 1.0);
    if (Math.hypot(hx - e.tx, hy - e.ty) <= atk.radius + HERO_RADIUS * 0.5) {
      const before = hero.hp;
      hurtCloisterHero(atk.damage, e.x, e.y);
      if (hero.hp < before) {
        const drained = clHealEnemy(e, e.suppressTimer > 0 ? 3 : 14);
        clEnf.events.siphonHits++;
        spawnCloisterFrostBurst(hx, hy, 10, 1.0);
        if (drained > 0) cloisterPopup(e.x, e.y - e.info.h - 22, "+" + drained + " HP", "#8fffe0");
      }
    }
  }
}

// Per-frame Enforcer AI: returns the desired movement. Cycles attacks (attackChoice: cycle) like Stage 1.
function stepCloisterEnforcerAI(e, dt, dist, nx, ny) {
  const def = e.enforcer;
  if (e.exposedT > 0) e.exposedT = Math.max(0, e.exposedT - dt);
  if (e.suppressTimer > 0) e.suppressTimer = Math.max(0, e.suppressTimer - dt);
  if (e.state === "windup") {
    e.stateT += dt;
    if (e.atk && e.atk.anchor === "self") { e.tx = e.x; e.ty = e.y; }
    if (e.stateT >= e.atk.windupSec) {
      clEnforcerCommit(e);
      e.state = "commit"; e.stateT = 0;
    }
    return [0, 0];
  }
  if (e.state === "commit") {
    e.stateT += dt;
    if (e.stateT >= e.atk.commitSec) { e.state = "recover"; e.stateT = 0; }
    return [0, 0];
  }
  if (e.state === "recover") {
    e.stateT += dt;
    if (e.stateT >= e.atk.recoverySec) {
      e.state = "chase"; e.stateT = 0;
      e.atkIdx = (e.atkIdx + 1) % def.attacks.length;
      e.atkCd = 0.35;
    }
    return [0, 0];
  }
  const next = def.attacks[e.atkIdx % def.attacks.length];
  if (e.atkCd <= 0 && dist <= next.range) {
    e.atk = next;
    e.state = "windup"; e.stateT = 0;
    e.tx = hero.x; e.ty = hero.y - 24;
    return [0, 0];
  }
  return [nx * e.st.speed, ny * e.st.speed];
}

function drawCloisterCrevasses(vx, vy) {
  if (!CL_ENF_CFG || !clEnf.pits.length) return;
  const C = CL_ENF_CFG, img = IMG.frostCrevassePit;
  for (const p of clEnf.pits) {
    if (!inView(p.x - C.pitDrawW, p.y - C.pitDrawH, p.x + C.pitDrawW, p.y + C.pitDrawH, vx, vy, 40)) continue;
    if (!p.open) { drawEllipseStroke(ctx, p.x, p.y, C.pitOuterR * 0.8, C.pitOuterR * 0.5, { color: "#1a2a3c", width: 2, alpha: 0.6 }); continue; }
    // Pure raw crevasse sprite, centred on the pound point, drawn on the floor under every actor.
    if (img) drawDecal(ctx, img, p.x, p.y, C.pitDrawW, C.pitDrawH, 1);
    const pulse = 0.28 + 0.14 * Math.sin(tick / 14);
    drawEllipseStroke(ctx, p.x, p.y, C.pitOuterR - 2, (C.pitOuterR - 2) * 0.92, { color: "#3fa8e0", width: 1.5, alpha: pulse });
  }
}
function drawCloisterEnforcerTelegraphs(vx, vy) {
  for (const e of enemies) {
    if (e.dead || !e.enforcer || e.state !== "windup" || !e.atk) continue;
    const atk = e.atk;
    const cx = atk.anchor === "self" ? e.x : e.tx, cy = (atk.anchor === "self" ? e.y : e.ty + 24);
    if (!inView(cx - 220, cy - 220, cx + 220, cy + 220, vx, vy, 60)) continue;
    const u = clamp(e.stateT / atk.windupSec, 0, 1);
    const R = atk.radius;
    drawEllipseStroke(ctx, cx, cy, R, R * 0.62, { color: atk.telegraph, width: atk.id === "seismic-stomp" ? 3.4 : 2.6, alpha: 0.88 });
    drawEllipseStroke(ctx, cx, cy, R * u, R * 0.62 * u, { color: "#e6fbff", width: 2.6, alpha: 0.92 });
    if (atk.id === "chalice-siphon") drawEllipseStroke(ctx, cx, cy, R * 0.55, R * 0.55 * 0.62, { color: "#8fffe0", width: 2, alpha: 0.85 });
    if (atk.id === "pit-pound") drawEllipseStroke(ctx, cx, cy, R * 0.5, R * 0.5 * 0.62, { color: atk.telegraph, width: 1.6, alpha: 0.7 });
  }
}
function clEnforcerStatusTag(e) {
  if (e.enforcer.id === "frostbite_colossus") return e.exposedT > 0 ? { text: "EXPOSED", color: "#ffd27a" } : { text: "ARMORED", color: "#cfe6f5" };
  if (e.enforcer.id === "boreal_cantor") return e.suppressTimer > 0 ? { text: "SUPPRESSED", color: "#ffc27a" } : { text: "MENDING", color: "#8fffe0" };
  return null;
}
function drawCloisterEnforcerOverlay(e, a) {
  if (!e.enforcer || e.dead) return;
  const ex = lerp(e.px, e.x, a), ey = lerp(e.py, e.y, a), h = e.info.h;
  // Overhead Enforcer HP bar (always visible, unlike the small hurt-only bars on Conclave foes).
  drawBar(ctx, ex - 36, ey - h - 14, 72, 7, e.hp / e.maxHp, { bg: "rgba(4, 10, 22, 0.85)", fill: "#8fb8d8" });
  const cue = e.state === "windup" && e.atk ? e.atk.cue : null;
  nameTag(ctx, ex + (ex >= hero.x ? -1 : 1) * (e.info.w * 0.5 + 44), ey - h * 0.72, cue ? cue.text : "ENFORCER", cue ? cue.color : "#d8ecf8", { font: "bold 13px Georgia, serif" });
  const tag = clEnforcerStatusTag(e);
  if (tag) nameTag(ctx, ex, ey - h - 26, tag.text, tag.color, { font: "bold 11px Georgia, serif" });
}
// Top-center sapphire HUD Enforcer bar for the live Enforcer (midnight-sapphire & frost-silver theme).
function drawCloisterEnforcerHudBar() {
  const live = enemies.filter((e) => e.enforcer && !e.dead);
  if (!live.length) return;
  const p = VESPERA_PAL;
  // Below the announcement banner (banner occupies y 48..76) so the two never overlap.
  let y = 100;
  for (const e of live.slice(0, 2)) {
    const w = 300, x = VIEW_W / 2 - w / 2;
    drawRect(ctx, x, y, w, 22, p.hudBg || "rgba(5, 11, 24, 0.84)");
    drawStrokeRect(ctx, x, y, w, 22, { color: p.bossBarBorder || "#9ad8ff", width: 1.3 });
    drawBar(ctx, x + 4, y + 12, w - 8, 7, e.hp / e.maxHp, { bg: "rgba(6, 18, 34, 0.92)", fill: p.bossBarFill || "#2884b8" });
    const tag = clEnforcerStatusTag(e);
    nameTag(ctx, VIEW_W / 2, y + 7, e.enforcer.name + "   " + Math.ceil(e.hp) + " / " + e.maxHp + (tag ? "   " + tag.text : ""), p.bossBarText || "#e6f6ff", { font: "bold 9px Georgia, serif" });
    y += 26;
  }
}
function drawCloisterEnforcerDots() {
  if (!CL_ENF_CFG) return;
  for (const p of clEnf.pits) {
    if (!p.open) continue;
    const dx = MM_X + (p.x / MAP_W) * MM_W, dy = MM_Y + (p.y / MAP_H) * MM_H;
    drawRect(ctx, dx - 2.5, dy - 2.5, 5, 5, "#04101e");
    drawStrokeRect(ctx, dx - 2.5, dy - 2.5, 5, 5, { color: "#3fa8e0", width: 1 });
  }
  for (const e of enemies) {
    if (e.dead || !e.enforcer) continue;
    const dx = MM_X + (e.x / MAP_W) * MM_W, dy = MM_Y + (e.y / MAP_H) * MM_H;
    const m = e.enforcer.minimap || {};
    if (m.shape === "diamond") {
      withTransform(ctx, dx, dy, Math.PI / 4, 1, 1, () => {
        drawRect(ctx, -3, -3, 6, 6, m.fill || "#7cf2ff");
        drawStrokeRect(ctx, -4.5, -4.5, 9, 9, { color: m.border || "#d8fbff", width: 1 });
      });
    } else {
      drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, m.fill || "#bfe9ff");
      drawStrokeRect(ctx, dx - 4.5, dy - 4.5, 9, 9, { color: "#2b5c8a", width: 1 });
    }
  }
}
function cloisterEnforcersReport() {
  return {
    defs: CL_ENF_ROSTER.map((d) => ({ id: d.id, name: d.name, roleId: d.roleId, spawnRule: d.spawnRule, enforces: d.enforces, attacks: d.attacks.map((a) => ({ id: a.id, windupSec: a.windupSec, damage: a.damage, radius: a.radius, range: a.range })) })),
    state: JSON.parse(JSON.stringify(clEnf.state)),
    level: clEnfLevel(),
    live: enemies.filter((e) => e.enforcer && !e.dead).map((e) => ({ id: e.id, role: e.role, enforcer: e.enforcer.id, x: +e.x.toFixed(1), y: +e.y.toFixed(1), hp: e.hp, maxHp: e.maxHp, state: e.state, attack: e.atk ? e.atk.id : null, exposedT: +e.exposedT.toFixed(2), suppressTimer: +e.suppressTimer.toFixed(2), appearance: e.appearance, dist: +Math.hypot(e.x - hero.x, e.y - hero.y).toFixed(1), spriteLoaded: !!IMG[e.info.sprite] })),
    events: { ...clEnf.events }, cantorHeals: clEnf.cantorHeals.slice(), deathCause: clEnf.deathCause,
    pits: clEnf.pits.map((p) => ({ x: +p.x.toFixed(1), y: +p.y.toFixed(1), killR: p.killR, open: p.open, moved: p.moved })),
    openPits: clEnf.pits.filter((p) => p.open).length, pitCollapsed: clEnf.pitCollapsed,
    gems: cloister.gems.map((g) => ({ kind: g.kind, xp: g.xp || 0, x: +g.x.toFixed(0), y: +g.y.toFixed(0) })),
    banner: cloister.bannerT > 0 ? cloister.bannerText : null,
  };
}


// ======================= STAGE 2 STEP 6: THE GLACIAL GORGON + HYBRID GATE (2026-12-26) =======================
// Mirrors Stage 1's Crimson Gorgon raid boss inside Stage 2's own Cloister loop, driven by GLACIAL_CLOISTER.boss.
// Hybrid Gate: awakens at Lv 20 OR 8:00 (480 s), whichever comes first. ?boss=gorgon (or ?boss=final) previews her immediately.
// 4,800 HP, 55% armor dropped to 0 while staggered (poise 75, 1.4 s stagger, poise refills after 4.5 s without hits),
// +18 HP/s regen paused while staggered. Cycle: Frost Glare (petrifying cone), Snake Toss (Glacial Vipers, 35 HP),
// Glacial Spear sweep, Tail Slither lane. Phase II at <= 50% HP adds Coil Slam. Defeat opens the Stage 2 victory overlay.
const CL_BOSS_CFG = IS_CLOISTER ? STAGE.boss : null;
const clBoss = {
  spawned: false, reason: null, victory: false, victoryTime: 0,
  petrifyT: 0, petrifyImmuneT: 0, petrifyCount: 0,
  fx: [], telegraphs: [],
  events: { glare: 0, snakes: 0, spear: 0, slither: 0, coilSlam: 0, petrify: 0, staggers: 0, viperKills: 0 },
};
function resetCloisterBoss() {
  clBoss.spawned = false; clBoss.reason = null; clBoss.victory = false; clBoss.victoryTime = 0;
  clBoss.petrifyT = 0; clBoss.petrifyImmuneT = 0; clBoss.petrifyCount = 0;
  clBoss.fx.length = 0; clBoss.telegraphs.length = 0;
  for (const k of Object.keys(clBoss.events)) clBoss.events[k] = 0;
}
function clActiveGorgon() {
  for (const e of enemies) if (!e.dead && e.role === "final") return e;
  return null;
}
function clBossAttacks() { return (CL_BOSS_CFG && CL_BOSS_CFG.attacks) || []; }
function clFindBossSpot(minDist, maxDist) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const a = attempt === 0 ? -0.15 : (attempt / 24) * Math.PI * 2;
    const dist = minDist + (maxDist - minDist) * ((attempt % 3) / 2);
    const tx = hero.x + Math.cos(a) * dist, ty = hero.y + Math.sin(a) * dist;
    if (isWalkableAt(tx, ty) && stageMap.getSDF(tx, ty) >= 52) return { x: tx, y: ty };
  }
  return { x: hero.x + 180, y: hero.y };
}
function spawnGlacialGorgon(opts) {
  if (!CL_BOSS_CFG) return null;
  const existing = clActiveGorgon();
  if (existing) return existing;
  const preview = !!(opts && opts.preview);
  const spot = clFindBossSpot(preview ? 250 : 320, preview ? 320 : 420);
  const boss = spawnCloisterEnemy("final", spot.x, spot.y);
  if (!boss) return null;
  boss.maxHp = CL_BOSS_CFG.hp; boss.hp = boss.maxHp;
  boss.isBoss = true;
  boss.gorgonPhase = 1; boss.regenAccum = 0; boss.regenFxT = 0; boss.coilSlamCd = 0;
  boss.poise = CL_BOSS_CFG.poise; boss.poiseIdle = 0; boss.staggerT = 0;
  boss.atkIdx = 0; boss.atk = null; boss.aimA = 0; boss.laneHit = false; boss.laneDmg = 0;
  boss.dashDx = 1; boss.dashDy = 0;
  boss.state = "chase"; boss.stateT = 0; boss.atkCd = 0.8;
  boss.mesh = createMeshGrid(MESH_PRESETS.boss.cols, MESH_PRESETS.boss.rows);
  boss.phase = E.rng() * 6.28;
  clBoss.spawned = true;
  clBoss.reason = (opts && opts.reason) || (preview ? "param" : "gate");
  cloisterBanner(CL_BOSS_CFG.spawnBanner + "  -  " + CL_BOSS_CFG.spawnSub, 4.0);
  cloisterVoiceHigh("boss-intro");
  spawnCloisterFrostBurst(boss.x, boss.y - 90, 22, 1.6);
  return boss;
}
function spawnCloisterBossPreview() {
  if (!CL_BOSS_CFG || !BOSS_PARAM) return;
  const k = String(BOSS_PARAM).toLowerCase();
  if (k === "gorgon" || k === "final" || k === "glacial" || k === "1") spawnGlacialGorgon({ preview: true, reason: "param" });
}
function stepCloisterBossGate() {
  if (!CL_BOSS_CFG || clBoss.spawned || NO_SPAWN) return;
  const lvl = cloister.xp ? cloister.xp.snapshot().level : 1;
  const gate = CL_BOSS_CFG.hybridGate;
  if (lvl >= gate.level || combat.time >= gate.timeSec) {
    spawnGlacialGorgon({ reason: lvl >= gate.level ? "level" : "time" });
  }
}
function clBossStaggered(e) { return !!(e && e.staggerT > 0); }
function clBossArmor(e) {
  if (!e || e.role !== "final" || !CL_BOSS_CFG) return 0;
  return clBossStaggered(e) ? 0 : CL_BOSS_CFG.armor;
}
function despawnCloisterVipers() {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.role !== "gorgon_viper") continue;
    spawnCloisterFrostBurst(e.x, e.y - 16, 6, 0.8);
    enemies.splice(i, 1);
  }
}
function spawnCloisterVipers(boss, aimAngle) {
  const count = boss.gorgonPhase >= 2 ? 5 : 3;
  let liveVipers = 0;
  for (const q of enemies) if (!q.dead && q.role === "gorgon_viper") liveVipers++;
  const canSpawn = Math.max(0, Math.min(count, CL_BOSS_CFG.maxVipers - liveVipers));
  const spread = boss.gorgonPhase >= 2 ? 1.35 : 0.95;
  for (let i = 0; i < canSpawn; i++) {
    const frac = canSpawn === 1 ? 0 : (i / (canSpawn - 1)) - 0.5;
    const a = aimAngle + frac * spread;
    const dist = 165 + (i % 2) * 55;
    const rx = boss.x + Math.cos(a) * dist, ry = boss.y + Math.sin(a) * dist;
    const sl = stageMap.resolveCircleCollision(rx, ry, 18);
    const sx = boss.x + Math.cos(a) * 38, sy = boss.y - 44 + Math.sin(a) * 20;
    const v = spawnCloisterEnemy("gorgon_viper", sx, sy);
    if (!v) continue;
    v.maxHp = 35; v.hp = 35;
    v.tossSX = sx; v.tossSY = sy;
    v.tossEX = isWalkableAt(sl.x, sl.y) ? sl.x : boss.x;
    v.tossEY = isWalkableAt(sl.x, sl.y) ? sl.y : boss.y;
    v.tossDur = 0.42; v.tossT = 0.42; v.tossZ = 18;
  }
  spawnCloisterFrostBurst(boss.x, boss.y - 80, 12, 1.2);
}
function triggerCloisterCoilSlam(boss) {
  clBoss.fx.push({ kind: "coil-slam", x: boss.x, y: boss.y, r: 30, maxR: 265, dmg: 8, t: 0, dur: 0.58, hitHero: false });
  spawnCloisterFrostBurst(boss.x, boss.y - 30, 22, 1.7);
  cloisterPopup(boss.x, boss.y - boss.info.h - 10, "COIL SLAM!", "#9eeeff");
  clBoss.events.coilSlam++;
}
function petrifyCloisterHero(sec) {
  if (mode !== "play") return false;
  if (clBoss.petrifyImmuneT > 0 || cloister.heroIframe > 0) return false;
  clBoss.petrifyT = Math.max(clBoss.petrifyT, sec || CL_BOSS_CFG.petrifySec);
  clBoss.petrifyCount++;
  clBoss.events.petrify++;
  hero.vx = 0; hero.vy = 0; hero.moving = false;
  spawnCloisterFrostBurst(hero.x, hero.y - VESPERA_H * 0.45, 14, 1.1);
  cloisterPopup(hero.x, hero.y - VESPERA_H - 34, "PETRIFIED!", "#e6f6ff");
  return true;
}
function clOnGorgonDefeated(e) {
  despawnCloisterVipers();
  clBoss.victory = true;
  clBoss.victoryTime = combat.time;
  clBoss.petrifyT = 0;
  combat.victory = true;
  combat.victoryTime = combat.time;
  markStageCleared("cloister");
  mode = "victory";
  cloisterVoiceHigh("victory");
  cloisterBanner(CL_BOSS_CFG.slainBanner, 5);
  spawnCloisterFrostBurst(e.x, e.y - 80, 28, 1.8);
}
function clOnGorgonHit(e, dealt) {
  if (e.role !== "final" || !CL_BOSS_CFG) return;
  if (e.staggerT > 0) return;
  e.poise -= dealt;
  e.poiseIdle = 0;
  if (e.poise <= 0) {
    e.poise = 0;
    e.staggerT = CL_BOSS_CFG.staggerSec;
    e.state = "stagger"; e.stateT = 0;
    clBoss.events.staggers++;
    cloisterPopup(e.x, e.y - e.info.h - 18, "STAGGERED", "#ffb13c");
  }
}
function clInArc(hx, hy, ox, oy, angle, radius, arcSpan, pad) {
  const d = Math.hypot(hx - ox, hy - oy);
  return d <= radius + HERO_RADIUS * 0.5 && Math.abs(angDiff(Math.atan2(hy - oy, hx - ox), angle)) <= arcSpan / 2 + pad;
}
function clGorgonCommit(e) {
  const atk = e.atk;
  if (!atk) return;
  const hx = hero.x, hy = hero.y - 20;
  if (atk.id === "gorgon-glare") {
    clBoss.events.glare++;
    clBoss.fx.push({ kind: "glare", x: e.x, y: e.y - 28, angle: e.aimA, radius: atk.radius, arcSpan: atk.arcSpan, t: 0, dur: 0.30 });
    if (clInArc(hx, hy, e.x, e.y - 28, e.aimA, atk.radius, atk.arcSpan, 0.14)) {
      petrifyCloisterHero(CL_BOSS_CFG.petrifySec);
      hurtCloisterHero(atk.damage, e.x, e.y);
    }
    return;
  }
  if (atk.id === "gorgon-snakes") {
    clBoss.events.snakes++;
    spawnCloisterVipers(e, e.aimA);
    return;
  }
  if (atk.id === "gorgon-spear") {
    clBoss.events.spear++;
    const lx = e.x + Math.cos(e.aimA) * 56, ly = e.y + Math.sin(e.aimA) * 56;
    const sl = stageMap.resolveCircleCollision(lx, ly, e.r);
    e.x = sl.x; e.y = sl.y;
    clBoss.fx.push({ kind: "spear", x: e.x, y: e.y - 45, angle: e.aimA, radius: atk.radius, arcSpan: atk.arcSpan, t: 0, dur: 0.28 });
    spawnCloisterFrostBurst(e.x + Math.cos(e.aimA) * 90, e.y - 45 + Math.sin(e.aimA) * 90, 12, 1.3);
    if (clInArc(hx, hy, e.x, e.y, e.aimA, atk.radius, atk.arcSpan, 0.2)) hurtCloisterHero(atk.damage, e.x, e.y);
    return;
  }
  if (atk.id === "gorgon-slither") {
    clBoss.events.slither++;
    e.laneHit = false; e.laneDmg = atk.damage;
    e.dashDx = Math.cos(e.aimA); e.dashDy = Math.sin(e.aimA);
    spawnCloisterFrostBurst(e.x, e.y - 24, 10, 1.1);
  }
}
function stepCloisterGorgonAI(e, dt, dist, nx, ny) {
  const B = CL_BOSS_CFG;
  // Phase II + regen
  if (e.gorgonPhase === 1 && e.hp <= e.maxHp * B.phase2Ratio) {
    e.gorgonPhase = 2;
    e.coilSlamCd = 9.0;
    cloisterBanner(B.phase2Banner + "  -  " + B.phase2Sub, 4.0);
    triggerCloisterCoilSlam(e);
  }
  if (e.staggerT > 0) {
    e.staggerT = Math.max(0, e.staggerT - dt);
    if (e.staggerT <= 0) {
      e.poise = B.poise; e.poiseIdle = 0;
      e.state = "chase"; e.stateT = 0;
    }
    return [0, 0];
  }
  if (e.poise < B.poise) {
    e.poiseIdle += dt;
    if (e.poiseIdle >= B.poiseRecoverSec) { e.poise = B.poise; e.poiseIdle = 0; }
  }
  if (e.hp < e.maxHp) {
    e.regenAccum += B.regenPerSec * dt;
    if (e.regenAccum >= 1) {
      const whole = Math.floor(e.regenAccum);
      e.regenAccum -= whole;
      e.hp = Math.min(e.maxHp, e.hp + whole);
    }
    e.regenFxT += dt;
    if (e.regenFxT >= 0.85) {
      e.regenFxT = 0;
      spawnCloisterMote(e.x + (E.rng() - 0.5) * 50, e.y - e.info.h * 0.55, 0, -28, 2.2, "#8fffe0", 0.45);
    }
  }
  if (e.gorgonPhase >= 2 && e.state === "chase") {
    e.coilSlamCd -= dt;
    if (e.coilSlamCd <= 0) {
      triggerCloisterCoilSlam(e);
      e.coilSlamCd = 9.5;
    }
  }
  const attacks = clBossAttacks();
  if (e.state === "windup") {
    e.stateT += dt;
    if (e.stateT >= e.atk.windupSec) {
      clGorgonCommit(e);
      e.state = e.atk.id === "gorgon-slither" ? "dash" : "commit";
      e.stateT = 0;
    }
    return [0, 0];
  }
  if (e.state === "dash") {
    e.stateT += dt;
    const mv = [e.dashDx * e.atk.dashSpeed, e.dashDy * e.atk.dashSpeed];
    if (!e.laneHit) {
      const d = Math.hypot(hero.x - e.x, hero.y - e.y);
      if (d <= e.atk.width * 0.5 + HERO_RADIUS) {
        e.laneHit = true;
        hurtCloisterHero(e.laneDmg || e.atk.damage, e.x, e.y);
      }
    }
    if (e.stateT >= e.atk.commitSec) { e.state = "recover"; e.stateT = 0; }
    return mv;
  }
  if (e.state === "commit") {
    e.stateT += dt;
    if (e.stateT >= e.atk.commitSec) { e.state = "recover"; e.stateT = 0; }
    return [0, 0];
  }
  if (e.state === "recover") {
    e.stateT += dt;
    if (e.stateT >= e.atk.recoverySec) {
      e.state = "chase"; e.stateT = 0;
      e.atkIdx = (e.atkIdx + 1) % Math.max(1, attacks.length);
      e.atkCd = 0.25;
    }
    return [0, 0];
  }
  const next = attacks[e.atkIdx % Math.max(1, attacks.length)];
  if (next && e.atkCd <= 0 && dist <= next.range) {
    e.atk = next;
    e.state = "windup"; e.stateT = 0;
    e.aimA = Math.atan2((hero.y - 20) - e.y, hero.x - e.x);
    e.facing = Math.cos(e.aimA) < 0 ? -1 : 1;
    return [0, 0];
  }
  return [nx * e.st.speed, ny * e.st.speed];
}
function stepCloisterBossFx(dt) {
  if (!CL_BOSS_CFG) return;
  if (clBoss.petrifyImmuneT > 0) clBoss.petrifyImmuneT = Math.max(0, clBoss.petrifyImmuneT - dt);
  if (clBoss.petrifyT > 0) {
    clBoss.petrifyT = Math.max(0, clBoss.petrifyT - dt);
    if (clBoss.petrifyT <= 0) {
      clBoss.petrifyImmuneT = CL_BOSS_CFG.petrifyGraceSec;
      spawnCloisterFrostBurst(hero.x, hero.y - VESPERA_H * 0.45, 16, 1.2);
      cloisterPopup(hero.x, hero.y - VESPERA_H - 10, "SHATTERED!", "#e6f6ff");
    }
  }
  for (let i = clBoss.fx.length - 1; i >= 0; i--) {
    const fx = clBoss.fx[i];
    fx.t += dt;
    if (fx.kind === "coil-slam") {
      fx.r = lerp(30, fx.maxR, clamp(fx.t / fx.dur, 0, 1));
      if (!fx.hitHero) {
        const d = Math.hypot(hero.x - fx.x, hero.y - fx.y);
        if (Math.abs(d - fx.r) <= 28) { fx.hitHero = true; hurtCloisterHero(fx.dmg, fx.x, fx.y); }
      }
    }
    if (fx.t >= fx.dur) clBoss.fx.splice(i, 1);
  }
}
function stepCloisterVictory() {
  if (mode !== "victory") return;
  const vl = victoryButtonsLayout("cloister");
  if (victoryPointer.clicked) {
    const c = victoryPointer.clicked; victoryPointer.clicked = null;
    if (vl.nextBtn && ptInRect(c.x, c.y, vl.nextBtn)) { navigateToStage(vl.nextBtn.stageId); return; }
    if (ptInRect(c.x, c.y, vl.retryBtn)) { retryCloisterRun(); return; }
    if (ptInRect(c.x, c.y, vl.menuBtn)) { navigateToStageSelect(); return; }
  }
  if (vl.nextBtn && input.pressed("confirm")) { navigateToStage(vl.nextBtn.stageId); return; }
  if (input.pressed("pick1") || input.pressed("retry")) { retryCloisterRun(); return; }
  if (input.pressed("pick2")) navigateToStageSelect();
}
function drawCloisterGorgonTelegraphs() {
  const boss = clActiveGorgon();
  if (!boss || boss.state !== "windup" || !boss.atk) return;
  const t = boss.atk;
  const p = clamp(boss.stateT / Math.max(0.01, t.windupSec), 0, 1);
  if (t.kind === "lane") {
    const len = t.length || 340, wid = t.width || 68;
    const cx = boss.x + Math.cos(boss.aimA) * len * 0.5;
    const cy = boss.y + Math.sin(boss.aimA) * len * 0.5;
    withTransform(ctx, cx, cy, boss.aimA, 1, 1, () => {
      drawRect(ctx, -len * 0.5, -wid * 0.5, len, wid, "rgba(72, 188, 255, 0.22)", 0.35 + 0.45 * p);
      drawStrokeRect(ctx, -len * 0.5, -wid * 0.5, len, wid, { color: "#8ee8ff", width: 3 });
    });
    nameTag(ctx, boss.x, boss.y - boss.info.h - 28, "TAIL SLITHER!", "#9eeeff", { font: "bold 13px Georgia, serif" });
    return;
  }
  const col = t.id === "gorgon-glare" ? "#c8f6ff" : t.id === "gorgon-spear" ? "#7cc8ff" : "#8ad8ff";
  drawArcStroke(ctx, boss.x, boss.y, t.radius, boss.aimA - t.arcSpan / 2, boss.aimA + t.arcSpan / 2, { color: col, width: 4, alpha: 0.55 + 0.4 * p });
  if (t.id === "gorgon-glare") {
    drawArcStroke(ctx, boss.x, boss.y, t.radius * 0.72, boss.aimA - t.arcSpan / 2, boss.aimA + t.arcSpan / 2, { color: "#7ce4ff", width: 3, alpha: 0.8 });
    nameTag(ctx, boss.x, boss.y - 120, "FROST GLARE!", "#c8f6ff", { font: "bold 13px Georgia, serif" });
  } else if (t.id === "gorgon-spear") {
    drawArcStroke(ctx, boss.x, boss.y, t.radius * 0.88, boss.aimA - t.arcSpan / 2, boss.aimA + t.arcSpan / 2, { color: "#e6f6ff", width: 2.5, alpha: 0.85 });
    nameTag(ctx, boss.x, boss.y - boss.info.h - 28, "GLACIAL SPEAR!", "#b8e6ff", { font: "bold 13px Georgia, serif" });
  } else if (t.id === "gorgon-snakes") {
    nameTag(ctx, boss.x, boss.y - boss.info.h - 28, "VIPER TOSS!", "#9eeeff", { font: "bold 13px Georgia, serif" });
  }
}
function drawCloisterGorgonFx() {
  for (let i = 0; i < clBoss.fx.length; i++) {
    const fx = clBoss.fx[i];
    const p = clamp(fx.t / fx.dur, 0, 1);
    const fade = 1 - p;
    if (fx.kind === "glare") {
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * (0.45 + 0.55 * p), fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#e6f6ff", width: 14 * fade + 3, alpha: 0.88 * fade });
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * (0.3 + 0.55 * p), fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#5ec8ff", width: 7 * fade + 2, alpha: 0.78 * fade });
    } else if (fx.kind === "spear") {
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * 0.92, fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#7cc8ff", width: 12 * fade + 3, alpha: 0.9 * fade });
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * 0.82, fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#e6f6ff", width: 5 * fade + 2, alpha: 0.9 * fade });
    } else if (fx.kind === "coil-slam") {
      drawEllipseStroke(ctx, fx.x, fx.y, fx.r, fx.r * 0.78, { color: "#5ec8ff", width: 9 * fade + 3, alpha: 0.9 * fade });
      drawEllipseStroke(ctx, fx.x, fx.y, fx.r * 0.9, fx.r * 0.7, { color: "#e6f6ff", width: 4 * fade + 1.5, alpha: 0.8 * fade });
    }
  }
}
function drawCloisterPetrify(hx, hy) {
  if (clBoss.petrifyT <= 0 || !CL_BOSS_CFG) return;
  const frac = clamp(clBoss.petrifyT / CL_BOSS_CFG.petrifySec, 0, 1);
  drawEllipseStroke(ctx, hx, hy - 2, 34, 15, { color: "#c8e8f8", width: 3.5, alpha: 0.92 });
  drawEllipseStroke(ctx, hx, hy - VESPERA_H * 0.48, 30, 44, { color: "#8ec4e8", width: 3, alpha: 0.85 });
  drawArcStroke(ctx, hx, hy - VESPERA_H * 0.48, 42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, { color: "#e6f6ff", width: 4, alpha: 0.95 });
  nameTag(ctx, hx, hy - VESPERA_H - 18, "PETRIFIED " + clBoss.petrifyT.toFixed(1) + "s", "#e6f6ff", { font: "bold 12px Georgia, serif" });
}
function drawCloisterBossHudBar() {
  const boss = clActiveGorgon();
  if (!boss || !CL_BOSS_CFG) return;
  const pal = STAGE.palette;
  const bx = VIEW_W / 2 - 224, by = 44, bw = 448, bh = 52;
  drawRect(ctx, bx, by, bw, bh, "rgba(5, 12, 28, 0.92)");
  drawStrokeRect(ctx, bx, by, bw, bh, { color: pal.bossBarBorder || "#9ad8ff", width: 1.8 });
  drawStrokeRect(ctx, bx + 3, by + 3, bw - 6, bh - 6, { color: "#2b5c8a", width: 1 });
  nameTag(ctx, bx + 12, by + 14, CL_BOSS_CFG.name, pal.bossBarText || "#e6f6ff", { font: "bold 12px Georgia, serif", align: "left" });
  nameTag(ctx, bx + bw - 12, by + 14, boss.gorgonPhase >= 2 ? "PHASE II · GLACIER-SCALE FURY" : "PHASE I", boss.gorgonPhase >= 2 ? "#9eeeff" : "#b8e6ff", { font: "bold 10px Georgia, serif", align: "right" });
  drawBar(ctx, bx + 12, by + 22, bw - 24, 13, boss.hp / boss.maxHp, { bg: "rgba(6, 18, 36, 0.95)", fill: boss.gorgonPhase >= 2 ? "#7ce4ff" : (pal.bossBarFill || "#2884b8") });
  nameTag(ctx, VIEW_W / 2, by + 29, Math.ceil(boss.hp) + " / " + boss.maxHp, "#eaf7ff", { font: "bold 10px Georgia, serif" });
  const stg = clBossStaggered(boss);
  const armPct = Math.round(clBossArmor(boss) * 100);
  nameTag(ctx, bx + 12, by + 44, stg ? "STAGGERED · ARMOR BROKEN" : "ARMOR " + armPct + "%", stg ? "#ffb13c" : "#d8e8f4", { font: "bold 10px Georgia, serif", align: "left" });
  nameTag(ctx, bx + bw - 12, by + 44, stg ? "REGEN PAUSED" : "REGEN +" + CL_BOSS_CFG.regenPerSec + "/s", stg ? "#ffb13c" : "#8fffe0", { font: "bold 10px Georgia, serif", align: "right" });
}
function drawCloisterBossDots() {
  for (const e of enemies) {
    if (e.dead || (e.role !== "final" && e.role !== "gorgon_viper")) continue;
    const dx = MM_X + (e.x / MAP_W) * MM_W, dy = MM_Y + (e.y / MAP_H) * MM_H;
    if (e.role === "final") {
      drawRect(ctx, dx - 4, dy - 4, 8, 8, "#7ce4ff");
      drawStrokeRect(ctx, dx - 5.5, dy - 5.5, 11, 11, { color: "#e6f6ff", width: 1.2 });
    } else {
      drawRect(ctx, dx - 2, dy - 2, 4, 4, "#9eeeff");
    }
  }
}
function drawCloisterVictoryOverlay() {
  const B = CL_BOSS_CFG || {};
  const pal = STAGE.palette;
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(3, 8, 18, 0.78)");
  const vl = victoryButtonsLayout("cloister");
  const { x: px, y: py, w: pw, h: ph } = vl.panel;
  drawRect(ctx, px, py, pw, ph, "rgba(6, 16, 36, 0.96)");
  drawStrokeRect(ctx, px, py, pw, ph, { color: pal.bossBarBorder || "#9ad8ff", width: 2.5 });
  drawStrokeRect(ctx, px + 6, py + 6, pw - 12, ph - 12, { color: "#2b5c8a", width: 1.5 });
  nameTag(ctx, VIEW_W / 2, py + 40, B.victoryTitle || "STAGE CLEAR", pal.bannerGold || "#9ad8ff", { font: "bold 30px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 72, B.victoryBossLine || "THE GLACIAL GORGON SLAIN", "#9eeeff", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 96, B.victoryStageLine || "STAGE II · GLACIAL CLOISTER CONQUERED", pal.bannerSub || "#c5dff0", { font: "12px Georgia, serif" });
  const t = clBoss.victoryTime || combat.time;
  const mm = Math.floor(t / 60), ss = Math.floor(t % 60);
  const xs = cloister.xp ? cloister.xp.snapshot() : { level: 1 };
  const sy = py + 140;
  drawRect(ctx, px + 36, sy - 22, pw - 72, 46, "rgba(8, 24, 48, 0.85)");
  drawStrokeRect(ctx, px + 36, sy - 22, pw - 72, 46, { color: "#5c9bc8", width: 1.2 });
  nameTag(ctx, VIEW_W / 2 - 184, sy - 6, "TIME", "#9ad8ff", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 184, sy + 11, mm + ":" + String(ss).padStart(2, "0"), "#eaf7ff", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 92, sy - 6, "LEVEL", "#9ad8ff", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 92, sy + 11, "LV " + xs.level, "#eaf7ff", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, sy - 6, "KILLS", "#9ad8ff", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, sy + 11, String(cloister.kills), "#eaf7ff", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 92, sy - 6, "GOLD", "#9ad8ff", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 92, sy + 11, String(metaSummaryGold()), "#eaf7ff", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 184, sy - 6, "BEST", "#9ad8ff", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 184, sy + 11, fmtRunTime(metaSummaryBest()), "#eaf7ff", { font: "bold 16px Georgia, serif" });
  const ptr = levelUpPointer();
  const nb = vl.nextBtn;
  const nhov = ptr.active && ptInRect(ptr.x, ptr.y, nb);
  drawRect(ctx, nb.x, nb.y, nb.w, nb.h, nhov ? "#164973" : "#0e3252");
  drawStrokeRect(ctx, nb.x, nb.y, nb.w, nb.h, { color: nhov ? "#ffffff" : "#ffd166", width: 2.5 });
  nameTag(ctx, nb.x + nb.w / 2, nb.y + nb.h / 2 + 1, nb.label, "#fff0b8", { font: "bold 14px Georgia, serif" });
  const rb = vl.retryBtn;
  const rhov = ptr.active && ptInRect(ptr.x, ptr.y, rb);
  drawRect(ctx, rb.x, rb.y, rb.w, rb.h, rhov ? "#123a5c" : "#0b2740");
  drawStrokeRect(ctx, rb.x, rb.y, rb.w, rb.h, { color: rhov ? "#e6f6ff" : "#9ad8ff", width: 1.8 });
  nameTag(ctx, rb.x + rb.w / 2, rb.y + rb.h / 2 + 1, rb.label, "#e6f6ff", { font: "bold 13px Georgia, serif" });
  const mb = vl.menuBtn;
  const mhov = ptr.active && ptInRect(ptr.x, ptr.y, mb);
  drawRect(ctx, mb.x, mb.y, mb.w, mb.h, mhov ? "#123a5c" : "#0b2740");
  drawStrokeRect(ctx, mb.x, mb.y, mb.w, mb.h, { color: mhov ? "#e6f6ff" : "#9ad8ff", width: 1.8 });
  nameTag(ctx, mb.x + mb.w / 2, mb.y + mb.h / 2 + 1, mb.label, "#d8f2ff", { font: "bold 13px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 302, "ENTER: NEXT STAGE   ·   R / 1: PLAY AGAIN   ·   2: STAGE SELECT", "#b8d4e8", { font: "11px Georgia, serif" });
}
function cloisterBossReport() {
  const b = clActiveGorgon();
  const vipers = enemies.filter((e) => !e.dead && e.role === "gorgon_viper");
  const regular = enemies.filter((e) => !e.dead && e.role !== "final" && e.role !== "gorgon_viper" && !e.enforcer);
  return {
    alive: !!b,
    boss: b ? {
      id: b.id, name: b.info.name, hp: b.hp, maxHp: b.maxHp, phase: b.gorgonPhase,
      armor: clBossArmor(b), baseArmor: CL_BOSS_CFG ? CL_BOSS_CFG.armor : 0, staggered: clBossStaggered(b),
      poise: b.poise, regenPerSec: CL_BOSS_CFG ? CL_BOSS_CFG.regenPerSec : 0, state: b.state,
      attack: b.atk ? b.atk.id : null,
      x: +b.x.toFixed(1), y: +b.y.toFixed(1), dist: +Math.hypot(b.x - hero.x, b.y - hero.y).toFixed(1),
      w: b.info.w, h: b.info.h, spriteLoaded: !!IMG.glacialGorgon,
      spriteNat: IMG.glacialGorgon ? [IMG.glacialGorgon.naturalWidth || IMG.glacialGorgon.width, IMG.glacialGorgon.naturalHeight || IMG.glacialGorgon.height] : null,
    } : null,
    vipers: vipers.map((v) => ({ id: v.id, hp: v.hp, maxHp: v.maxHp, x: +v.x.toFixed(1), y: +v.y.toFixed(1), spriteLoaded: !!IMG.frostViper })),
    activeVipers: vipers.length,
    regularMobs: regular.length,
    petrifyT: +clBoss.petrifyT.toFixed(2),
    petrifyImmuneT: +clBoss.petrifyImmuneT.toFixed(2),
    petrifyCount: clBoss.petrifyCount,
    victory: clBoss.victory || mode === "victory",
    victoryTime: +clBoss.victoryTime.toFixed(2),
    mode,
    level: cloister.xp ? cloister.xp.snapshot().level : 1,
    time: +combat.time.toFixed(2),
    hybridGate: CL_BOSS_CFG ? { level: CL_BOSS_CFG.hybridGate.level, time: CL_BOSS_CFG.hybridGate.timeSec, finalSpawned: clBoss.spawned, reason: clBoss.reason } : null,
    events: { ...clBoss.events },
    banner: cloister.bannerT > 0 ? cloister.bannerText : null,
    music: STAGE.music,
  };
}

// ======================= Stage 3: The Overgrown Conservatory, Step 1 (?stage=conservatory / ?stage=3, 2026-12-26) =======================
// Perimeter & Abyss: moss-obsidian conservatory stone floor (assets/floor-conservatory.png, repeated every FLOOR_TILE world px),
// Drya (assets/hero-drya.png) walking with WASD / arrows, the Wrought-Iron Briar Balustrade along every floor edge, and the deep
// parallax Sunken Anunnaki Ziggurat Canopy abyss, plus the emerald-and-gold Stage 3 HUD header and minimap. Same solid-bounds
// collision, parallax abyss, balustrade and camera patterns as Stage 2 Step 1. No enemies, traps, boss, simps or music yet.
const DRYA_H = IS_CONSERVATORY ? STAGE.hero.h : 132;
const DRYA_PAL = STAGE.palette;
const conservatory = { floorTiles: 0 };
function stepConservatory(dt) {
  tick++;
  metaTick();
  music.update(mode, dt);   // Stage 3 theme: start, M mute, pause suspend, level-up duck, game-over fade
  trackMusicPointer();
  trackLevelUpPointer();
  if (mode === 'levelup') {
    if (input.pressed('pick1')) { pickDryaCard(0); return; }
    if (input.pressed('pick2')) { pickDryaCard(1); return; }
    if (input.pressed('pick3')) { pickDryaCard(2); return; }
    if (luPointer.clicked) {
      const { x, y } = luPointer.clicked; luPointer.clicked = null;
      const cards = conservatoryRun.cards || [];
      for (let i = 0; i < cards.length; i++) {
        const r = levelCardRect(i);
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { pickDryaCard(i); return; }
      }
    }
    return;
  }
  if (mode === "simp") { stepConservatorySimpChoice(); return; }
  if (mode === "victory") { stepConservatoryVictory(); return; }
  if (mode === 'over') {
    const mBtn = gameOverMenuButtonRect("conservatory");
    if (input.pressed('pick3')) { navigateToStageSelect(); return; }
    if (input.pressed('pick1') || input.pressed('retry')) { retryConservatoryRun(); return; }
    const click = deathPointer.clicked || luPointer.clicked;
    if (click) {
      const { x, y } = click; deathPointer.clicked = null; luPointer.clicked = null;
      if (ptInRect(x, y, mBtn)) { navigateToStageSelect(); return; }
      if (x >= VIEW_W / 2 - 120 && x <= VIEW_W / 2 + 120 && y >= 280 && y <= 326) retryConservatoryRun();
    }
    return;
  }
  if (stepPauseMenu()) return;
  if (conservatoryRun.hitstopT > 0) {
    conservatoryRun.hitstopT = Math.max(0, conservatoryRun.hitstopT - dt);
    return;
  }
  combat.time += dt;
  if (conservatoryRun.heroIframe > 0) conservatoryRun.heroIframe = Math.max(0, conservatoryRun.heroIframe - dt);
  if (conservatoryRun.heroHurtT > 0) conservatoryRun.heroHurtT = Math.max(0, conservatoryRun.heroHurtT - dt);
  if (conservatoryRun.bannerT > 0) conservatoryRun.bannerT = Math.max(0, conservatoryRun.bannerT - dt);
  hero.px = hero.x; hero.py = hero.y;
  prevCamX = cam.x; prevCamY = cam.y;
  const frozen = CV_BOSS_CFG && cvBoss.petrifyT > 0;
  const mx = frozen ? 0 : ((input.down("right") ? 1 : 0) - (input.down("left") ? 1 : 0));
  const my = frozen ? 0 : ((input.down("down") ? 1 : 0) - (input.down("up") ? 1 : 0));
  const dir = norm(mx, my);
  const moving = dir.len > 0;
  const moveSpd = HERO_SPEED * META.speedMul * (1 + dryaPassiveMods().moveSpeed) * (cvSimpBuff("haste") ? SIMP_HASTE_MUL : 1);
  const k = 1 - Math.exp(-(moving ? 18 : 24) * dt);
  hero.vx = lerp(hero.vx, dir.x * moveSpd, k);
  hero.vy = lerp(hero.vy, dir.y * moveSpd, k);
  if (!moving && Math.abs(hero.vx) < 1 && Math.abs(hero.vy) < 1) { hero.vx = 0; hero.vy = 0; }
  const nx = clamp(hero.x + hero.vx * dt, HERO_RADIUS, MAP_W - HERO_RADIUS);
  const ny = clamp(hero.y + hero.vy * dt, HERO_RADIUS, MAP_H - HERO_RADIUS);
  const res = stageMap.resolveCircleCollision(nx, ny, HERO_RADIUS);
  hero.x = res.x; hero.y = res.y;
  if (mx < 0) hero.facing = -1; else if (mx > 0) hero.facing = 1;
  if (moving) { conservatoryKit.aimX = dir.x; conservatoryKit.aimY = dir.y; }
  else { conservatoryKit.aimX = hero.facing; conservatoryKit.aimY = 0; }
  hero.moving = moving;
  if (moving) hero.walkT += dt;
  stepDryaAnim(dt);
  stepConservatorySpawns(dt);
  stepConservatoryEnemies(dt);
  if (!(CV_BOSS_CFG && cvBoss.petrifyT > 0)) stepConservatoryWeapons(dt);
  stepConservatoryPickups(dt);
  stepConservatoryTraps(dt);
  stepConservatorySimps(dt);
  if (CV_ENF_CFG) { stepConservatoryEnforcerSchedule(); stepConservatorySinkholes(); }
  if (CV_BOSS_CFG) { stepConservatoryBossGate(); stepConservatoryBossFx(dt); }
  for (let i = conservatoryRun.popups.length - 1; i >= 0; i--) {
    conservatoryRun.popups[i].t += dt;
    if (conservatoryRun.popups[i].t >= 0.78) conservatoryRun.popups.splice(i, 1);
  }
  cam.follow(hero.x, hero.y - DRYA_H * 0.35);
  cam.pan(dt, 0, 0);
}
// ---------- Stage 3 Step 2: Drya walk cycle + bust bounce (?v=dryacombat1, 2026-12-26) ----------
// Same Idle (12-frame ping-pong) and Run (12-frame distance-driven loop) structure Crimson and Vespera use, on Drya's own
// Grok Imagine strips (660x821 cells, feet planted at y=811). The bust then gets a localized sprite-mesh bounce:
// a soft idle breath, a two-beat jiggle locked to the stride, and a short impulse when she lashes or casts.
const DRYA_CFG = IS_CONSERVATORY ? STAGE.hero : null;
const DRYA_STRIP_FRAMES = 12;
const DRYA_CELL_W = 660, DRYA_CELL_H = 821;
const DRYA_STRIP_FOOT_Y = 811;
const DRYA_STRIP_BODY_H = 786;            // run/idle content height inside a cell (top ~25 .. feet 811)
const DRYA_PNG_BODY_FRAC = 1010 / 1024;   // hero-drya.png content height / image height
const DRYA_RUN_STRIDE_PX = 150;
const DRYA_IDLE_FPS = 9;
// Bust centre measured on the packed cells: run u~0.53 v~0.27, idle u~0.51 v~0.26.
const DRYA_BUST = { run: { u: 0.53, v: 0.27, ru: 0.16, rv: 0.10 }, idle: { u: 0.51, v: 0.26, ru: 0.17, rv: 0.10 } };
const dryaAnim = {
  idleT: 0, runPhase: 0, clip: "idle", frame: 0,
  bounce: 0, bouncePhase: 0, impulse: 0, wasCast: false,
};
const conservatoryKit = {
  wp: null,
  mesh: null,
  meshDrawn: 0,
  castT: -1,
  castDir: 1,
  aimX: 1,
  aimY: 0,
  whipCd: 0.35,
  seedCd: 0.55,
  ringAngle: 0,
  whips: [],        // active Thorn Whip sweeps
  whipQueue: [],    // second mirrored sweep at higher tiers
  seeds: [],        // active Seed Pod projectiles
  ringPts: [],      // reusable Spore Ring orbit scratch
  motes: [],        // venom-green leaf / spore motes (drawRect only)
  whipsFired: 0,
  seedsFired: 0,
  whipCdMax: 1.05,
  seedCdMax: 1.0,
};

function dryaStripReady() { return !!(IMG.dryaIdle && IMG.dryaRun); }
function dryaIdleFrame() {
  const n = DRYA_STRIP_FRAMES, span = (n - 1) * 2;
  const k = Math.floor(dryaAnim.idleT * DRYA_IDLE_FPS) % span;
  return k < n ? k : span - k;
}
function dryaRunFrame() {
  const p = dryaAnim.runPhase - Math.floor(dryaAnim.runPhase);
  return Math.min(DRYA_STRIP_FRAMES - 1, Math.floor(p * DRYA_STRIP_FRAMES));
}
function stepDryaAnim(dt) {
  dryaAnim.idleT += dt;
  if (hero.moving) {
    const dist = Math.hypot(hero.x - hero.px, hero.y - hero.py);
    dryaAnim.runPhase += dist / DRYA_RUN_STRIDE_PX;
  }
  const casting = conservatoryKit.castT >= 0;
  if (casting && !dryaAnim.wasCast) dryaAnim.impulse = 1;
  dryaAnim.wasCast = casting;
  if (dryaAnim.impulse > 0) dryaAnim.impulse = Math.max(0, dryaAnim.impulse - dt * 3.2);
}
function applyDryaBustBounce(mesh, clip) {
  const bust = DRYA_BUST[clip] || DRYA_BUST.idle;
  const moving = !!hero.moving;
  const stride = dryaAnim.runPhase * Math.PI * 4;
  const breath = dryaAnim.idleT * 2.6;
  const amp = moving ? 0.034 : 0.014;
  const wave = moving ? Math.sin(stride) : Math.sin(breath);
  const kick = dryaAnim.impulse * 0.028 * Math.sin(dryaAnim.impulse * Math.PI);
  const bounce = amp * wave + kick;
  dryaAnim.bounce = bounce;
  dryaAnim.bouncePhase = moving ? stride : breath;
  applyCageOffsets(mesh, (pt) => {
    const du = (pt.u - bust.u) / bust.ru;
    const dv = (pt.v - bust.v) / bust.rv;
    const w = Math.exp(-(du * du + dv * dv));
    if (w < 0.02) return null;
    return { dx: (pt.u - bust.u) * bounce * 0.55 * w, dy: bounce * w };
  });
}

function drawDrya(hx, hy) {
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, Math.round(hx), Math.round(hy) + 3, 52, 22, 0.56);
  const flip = hero.facing < 0 ? -1 : 1;
  if (!dryaStripReady()) {
    const img = IMG.drya;
    if (!img) return;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const bob = hero.moving ? bobOffset(hero.walkT, 11, 2.2) : bobOffset(tick / 60, 2.2, 0.8);
    const w = DRYA_H * iw / ih;
    if (!conservatoryKit.mesh) conservatoryKit.mesh = createMeshGrid(MESH_PRESETS.hero.cols, MESH_PRESETS.hero.rows);
    const mesh = conservatoryKit.mesh;
    mesh.source = { sx: 0, sy: 0, sw: iw, sh: ih };
    resetMesh(mesh);
    applyDryaBustBounce(mesh, "idle");
    withTransform(ctx, hx, hy, 0, flip, 1, () => {
      const st = drawDeformedSprite(ctx, img, mesh, { x: -w / 2, y: -DRYA_H - Math.abs(bob), w, h: DRYA_H }, { uvInsetPx: 1, clampUV: true });
      conservatoryKit.meshDrawn = st && st.drawn ? st.drawn : 0;
    });
    return;
  }
  const running = !!hero.moving;
  const sheet = running ? IMG.dryaRun : IMG.dryaIdle;
  const frame = running ? dryaRunFrame() : dryaIdleFrame();
  const clip = running ? "run" : "idle";
  dryaAnim.clip = clip;
  dryaAnim.frame = frame;
  const dh = DRYA_H * DRYA_PNG_BODY_FRAC * DRYA_CELL_H / DRYA_STRIP_BODY_H;
  const dw = dh * DRYA_CELL_W / DRYA_CELL_H;
  const bottom = hy + (DRYA_CELL_H - DRYA_STRIP_FOOT_Y) * dh / DRYA_CELL_H;
  const top = bottom - dh;
  if (!conservatoryKit.mesh) conservatoryKit.mesh = createMeshGrid(MESH_PRESETS.hero.cols, MESH_PRESETS.hero.rows);
  const mesh = conservatoryKit.mesh;
  mesh.source = { sx: frame * DRYA_CELL_W, sy: 0, sw: DRYA_CELL_W, sh: DRYA_CELL_H };
  resetMesh(mesh);
  const t = combat.time;
  const breathe = (running ? 0.016 : 0.014) * Math.sin(t * (running ? 7.5 : 2.6));
  const swayBend = running ? 0.028 * Math.sin(hero.walkT * 10.5) : 0.016 * Math.sin(t * 2.1);
  const leanAngle = running ? 0.026 * Math.sin(hero.walkT * 5.5) : 0.010 * Math.sin(t * 1.7);
  applyBendSway(mesh, { angle: leanAngle, bend: swayBend, breathe, anchorY: 1 });
  applyDryaBustBounce(mesh, clip);
  if (conservatoryKit.castT >= 0) {
    applySwingFollowThrough(mesh, { dirX: conservatoryKit.castDir * flip, intensity: 0.42, phase: conservatoryKit.castT, anchorY: 1 });
  }
  // Pure raw sprite: zero white outline, zero wash, zero tint, zero flash.
  withTransform(ctx, hx, hy, 0, flip, 1, () => {
    const st = drawDeformedSprite(ctx, sheet, mesh, { x: -dw / 2, y: top - hy, w: dw, h: dh }, { uvInsetPx: 1, clampUV: true });
    conservatoryKit.meshDrawn = st && st.drawn ? st.drawn : 0;
  });
}

// ---------- Stage 3 Step 2: Drya's Briar Queen combat kit (Thorn Whip, Seed Pods, Spore Ring) ----------
function dryaWeaponDef(id) {
  return (DRYA_CFG && DRYA_CFG.weaponConfig && DRYA_CFG.weaponConfig.weapons.find((w) => w.id === id)) || null;
}
function dryaWeaponLevel(id) {
  if (!conservatoryKit.wp || !conservatoryKit.wp.hasWeapon(id)) return 0;
  return conservatoryKit.wp.getWeaponLevel(id);
}
function dryaWeaponTier(id) {
  const lv = dryaWeaponLevel(id);
  if (lv <= 0) return 0;
  return dryaWeaponEvolved(id) ? 6 : clamp(lv, 1, 5);
}
function dryaWeaponStats(id) {
  const def = dryaWeaponDef(id);
  const lv = dryaWeaponLevel(id);
  if (!def || lv <= 0) return null;
  const mods = dryaPassiveMods();
  let st = null;
  if (dryaWeaponEvolved(id) && DRYA_CFG && DRYA_CFG.weaponConfig && DRYA_CFG.weaponConfig.recipes) {
    const rec = DRYA_CFG.weaponConfig.recipes.find((r) => r.baseWeapon === id);
    if (rec && rec.evolvedStats) st = { ...rec.evolvedStats };
  }
  if (!st) st = resolveWeaponStats(def, lv, {});
  const out = { ...st };
  out.damage = Math.max(1, Math.round((out.damage || 1) * (1 + mods.might)));
  out.cooldown = Math.max(0.18, (out.cooldown || 0.8) / (1 + mods.haste));
  out.area = (out.area || 1) * (1 + mods.area);
  if (out.knockback) out.knockback = Math.round(out.knockback * (1 + (mods.knockback || 0)));
  if (id === 'seeds' && out.pierce) out.pierce = Math.round(out.pierce) + (mods.pierce || 0);
  return out;
}
function dryaWeaponVisual(id) {
  const def = dryaWeaponDef(id);
  if (!def) return { scale: 1, intensity: 0.4, palette: ["#eaffd0", "#7dffb0", "#1f6b38"] };
  return resolveVisualProfile(def, Math.max(1, dryaWeaponTier(id)));
}
function grantDryaWeapon(id, targetLv) {
  if (!conservatoryKit.wp || targetLv <= 0) return;
  if (!conservatoryKit.wp.hasWeapon(id)) conservatoryKit.wp.applyPick({ kind: "weapon", targetId: id });
  let guard = 0;
  while (conservatoryKit.wp.getWeaponLevel(id) < Math.min(5, targetLv) && guard++ < 6) conservatoryKit.wp.levelUpWeapon(id);
}
function spawnDryaMote(x, y, vx, vy, size, color, life) {
  if (conservatoryKit.motes.length >= 160) return;
  conservatoryKit.motes.push({ x, y, vx, vy, size, color, t: 0, life });
}
function spawnDryaBurst(x, y, count, speedMul) {
  const n = Math.min(20, count || 10);
  const sp = speedMul || 1;
  for (let i = 0; i < n; i++) {
    const h1 = hash01(i * 19 + tick * 7, Math.round(x), Math.round(y));
    const h2 = hash01(i * 31 + tick * 11, Math.round(y), Math.round(x));
    const ang = (i / n) * Math.PI * 2 + (h1 - 0.5) * 0.45;
    const spd = (55 + h2 * 115) * sp;
    const col = i % 3 === 0 ? "#e8c36a" : i % 3 === 1 ? "#9be86a" : "#3fbf68";
    spawnDryaMote(x, y, Math.cos(ang) * spd, Math.sin(ang) * spd, 2.2 + h1 * 2.6, col, 0.24 + h2 * 0.22);
  }
}
function findNearestDryaEnemy(hx, hy, maxR) {
  let best = null, bestD2 = maxR * maxR;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.dead) continue;
    const dx = e.x - hx, dy = (e.y - e.info.h * 0.45) - hy;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = e; }
  }
  return best;
}
function damageDryaEnemy(e, dmg, fromX, fromY, knockback, src) {
  if (!e || e.dead) return;
  if (src !== "trap" && cvSimpBuff("fury")) dmg = dmg * SIMP_FURY_MUL;
  if (e.enforcer && CV_ENF_CFG) dmg = dmg * cvEnforcerArmorMul(e, src || "ranged");
  if (e.role === "final" && CV_BOSS_CFG) dmg = dmg * (1 - cvBossArmor(e));
  const dir = norm(e.x - fromX, e.y - fromY);
  const amount = metaMightCarry(Math.max(1, Math.round(dmg)));
  e.hp -= amount;
  if (e.enforcer && CV_ENF_CFG) cvOnEnforcerHit(e);
  if (e.role === "final" && CV_BOSS_CFG && e.hp > 0) cvOnGorgonHit(e, amount);
  e.hurtT = 0.14;
  const resist = (DRYA_ENEMIES && DRYA_ENEMIES.knockbackResist && DRYA_ENEMIES.knockbackResist[e.role]) || 0;
  const kb = (knockback || 0) * (1 - resist);
  e.kbVx = (e.kbVx || 0) + dir.x * kb;
  e.kbVy = (e.kbVy || 0) + dir.y * kb;
  conservatoryRun.hitstopT = Math.max(conservatoryRun.hitstopT, 0.022);
  const hh = (e.info && e.info.h) ? e.info.h : 70;
  dryaPopup(e.x + (E.rng() - 0.5) * 18, e.y - hh * 0.75, '-' + amount, '#d8ffd0');
  spawnDryaBurst(e.x, e.y - hh * 0.45, 7, 0.85);
  if (e.hp <= 0) {
    e.dead = true;
    conservatoryRun.kills++;
    metaDropGold(e);
  lootOnKill(e);
    spawnDryaBurst(e.x, e.y - hh * 0.45, 15, 1.3);
    const xpVal = (e.info && e.info.xp) || 1;
    const gemKey = xpVal >= 5 ? 'gemGold' : xpVal >= 2 ? 'gemPurple' : 'gemGreen';
    conservatoryRun.gems.push({ kind: 'xp', x: e.x, y: e.y - 6, xp: xpVal, sprite: gemKey, age: 0 });
    if (E.rng() < 0.065 && hero.hp < hero.maxHp) {
      conservatoryRun.gems.push({ kind: 'heal', x: e.x + 12, y: e.y - 4, heal: 4, sprite: 'healChalice', age: 0 });
    }
    if (e.enforcer && CV_ENF_CFG) cvOnEnforcerDefeated(e);
    if (e.role === "gorgon_viper" && CV_BOSS_CFG) cvBoss.events.viperKills++;
    if (e.role === "final" && CV_BOSS_CFG) cvOnGorgonDefeated(e);
  }
}
function dryaAimAngle() {
  const sx = hero.x, sy = hero.y - DRYA_H * 0.46;
  const tgt = findNearestDryaEnemy(sx, sy, 620);
  if (tgt) return Math.atan2((tgt.y - tgt.info.h * 0.45) - sy, tgt.x - sx);
  return Math.atan2(conservatoryKit.aimY, conservatoryKit.aimX);
}
function startThornWhip(ang, mirror) {
  const st = dryaWeaponStats("whip");
  if (!st) return;
  const vis = dryaWeaponVisual("whip");
  const reach = (st.reach || 118) * (st.area || 1) * (0.94 + 0.06 * (vis.scale || 1));
  conservatoryKit.whips.push({
    ang, mirror: !!mirror, t: 0, dur: st.duration || 0.3,
    reach, tier: dryaWeaponTier("whip"),
    damage: st.damage || 5, knockback: st.knockback || 170,
    hitIds: new Set(),
  });
  conservatoryKit.whipsFired++;
}
function fireThornWhip() {
  const st = dryaWeaponStats("whip");
  if (!st) return;
  const ang = dryaAimAngle();
  startThornWhip(ang, false);
  const swings = Math.max(1, Math.round(st.count || 1));
  if (swings >= 2) conservatoryKit.whipQueue.push({ delay: 0.16, ang: ang + Math.PI });
  conservatoryKit.castT = 0;
  conservatoryKit.castDir = Math.cos(ang) < 0 ? -1 : 1;
  spawnDryaBurst(hero.x + Math.cos(ang) * 46, hero.y - DRYA_H * 0.42 + Math.sin(ang) * 30, 5, 0.55);
}
function fireSeedPods() {
  const st = dryaWeaponStats("seeds");
  if (!st) return;
  const vis = dryaWeaponVisual("seeds");
  const count = Math.max(1, Math.round(st.count || 1));
  const speed = st.speed || 470;
  const range = (st.range || 470) * (st.area || 1);
  const scale = (st.scale || 1) * (0.92 + 0.08 * (vis.scale || 1));
  const sx = hero.x + conservatoryKit.aimX * 14;
  const sy = hero.y - DRYA_H * 0.48;
  const baseAng = dryaAimAngle();
  const spread = count > 1 ? 0.16 : 0;
  for (let i = 0; i < count; i++) {
    const ang = baseAng + (i - (count - 1) * 0.5) * spread;
    conservatoryKit.seeds.push({
      x: sx, y: sy, px: sx, py: sy,
      vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
      ang, travel: 0, maxRange: range, scale, speed,
      damage: st.damage || 4, knockback: st.knockback || 150,
      pierceLeft: Math.max(1, Math.round(st.pierce || 1)),
      hitIds: new Set(), moteAcc: 0, rot: 0,
    });
  }
  conservatoryKit.seedsFired += count;
  conservatoryKit.castT = 0;
  conservatoryKit.castDir = Math.cos(baseAng) < 0 ? -1 : 1;
  spawnDryaBurst(sx + Math.cos(baseAng) * 18, sy + Math.sin(baseAng) * 18, 4, 0.5);
}
function stepConservatoryWeapons(dt) {
  if (!conservatoryKit.wp) return;
  if (conservatoryKit.castT >= 0) {
    conservatoryKit.castT += dt;
    if (conservatoryKit.castT >= 0.34) conservatoryKit.castT = -1;
  }
  // 1. Thorn Whip starter sweep (scales in reach, damage and look with level)
  const whipSt = dryaWeaponStats("whip");
  if (whipSt) {
    conservatoryKit.whipCd -= dt;
    conservatoryKit.whipCdMax = Math.max(0.22, whipSt.cooldown || 1.05);
    if (conservatoryKit.whipCd <= 0) {
      fireThornWhip();
      conservatoryKit.whipCd = conservatoryKit.whipCdMax;
    }
  }
  for (let i = conservatoryKit.whipQueue.length - 1; i >= 0; i--) {
    const q = conservatoryKit.whipQueue[i];
    q.delay -= dt;
    if (q.delay <= 0) { startThornWhip(q.ang, true); conservatoryKit.whipQueue.splice(i, 1); }
  }
  for (let i = conservatoryKit.whips.length - 1; i >= 0; i--) {
    const w = conservatoryKit.whips[i];
    w.t += dt;
    const u = clamp(w.t / w.dur, 0, 1);
    const ext = dryaWhipExtend(u);
    const reachNow = w.reach * ext;
    const ca = Math.cos(w.ang), sa = Math.sin(w.ang);
    const baseX = hero.x + ca * 16;
    const baseY = hero.y - DRYA_H * 0.46 + sa * 8;
    const tipX = baseX + ca * reachNow;
    const tipY = baseY + sa * reachNow;
    for (let j = 0; j < enemies.length; j++) {
      const e = enemies[j];
      if (e.dead || w.hitIds.has(e.id)) continue;
      const dx = e.x - baseX, dy = (e.y - e.info.h * 0.4) - baseY;
      const along = dx * ca + dy * sa;
      const perp = -dx * sa + dy * ca;
      const halfW = 22 + (e.r || 0);
      if (along >= -10 && along <= reachNow + (e.r || 0) && Math.abs(perp) <= halfW) {
        w.hitIds.add(e.id);
        damageDryaEnemy(e, w.damage, hero.x, hero.y, w.knockback, "melee");
        spawnDryaBurst(tipX, tipY, 5, 0.7);
      }
    }
    if (w.t >= w.dur) conservatoryKit.whips.splice(i, 1);
  }

  // 2. Seed Pods auto-aimed volleys (gentle homing toward the nearest foe)
  const seedSt = dryaWeaponStats("seeds");
  if (seedSt) {
    conservatoryKit.seedCd -= dt;
    conservatoryKit.seedCdMax = Math.max(0.2, seedSt.cooldown || 1.0);
    if (conservatoryKit.seedCd <= 0) {
      fireSeedPods();
      conservatoryKit.seedCd = conservatoryKit.seedCdMax;
    }
  }
  for (let i = conservatoryKit.seeds.length - 1; i >= 0; i--) {
    const s = conservatoryKit.seeds[i];
    s.px = s.x; s.py = s.y;
    const tgt = findNearestDryaEnemy(s.x, s.y, 260);
    if (tgt) {
      const want = Math.atan2((tgt.y - tgt.info.h * 0.45) - s.y, tgt.x - s.x);
      let da = want - s.ang;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      s.ang += clamp(da, -3.2 * dt, 3.2 * dt);
      s.vx = Math.cos(s.ang) * s.speed; s.vy = Math.sin(s.ang) * s.speed;
    }
    const stepX = s.vx * dt, stepY = s.vy * dt;
    s.x += stepX; s.y += stepY;
    s.travel += Math.hypot(stepX, stepY);
    s.rot += dt * 6;
    s.moteAcc += dt;
    if (s.moteAcc >= 0.036) {
      s.moteAcc = 0;
      spawnDryaMote(s.x - Math.cos(s.ang) * 14, s.y - Math.sin(s.ang) * 14, -s.vx * 0.06, -s.vy * 0.06, 2.2 * s.scale, "#9be86a", 0.2);
    }
    let expired = false;
    for (let j = 0; j < enemies.length; j++) {
      const e = enemies[j];
      if (e.dead || s.hitIds.has(e.id)) continue;
      const hr = e.r + 14 * s.scale;
      const dx = s.x - e.x, dy = s.y - (e.y - e.info.h * 0.44);
      if (dx * dx + dy * dy <= hr * hr) {
        s.hitIds.add(e.id);
        damageDryaEnemy(e, s.damage, s.x - s.vx * 0.02, s.y - s.vy * 0.02, s.knockback, "ranged");
        spawnDryaBurst(s.x, s.y, 7, 0.8);
        s.pierceLeft--;
        if (s.pierceLeft <= 0) { expired = true; break; }
      }
    }
    if (expired || s.travel >= s.maxRange || !isWalkableAt(s.x, s.y)) {
      spawnDryaBurst(s.x, s.y, 6, 0.7);
      conservatoryKit.seeds.splice(i, 1);
    }
  }

  // 3. Spore Ring orbiting nightshade blossoms
  const ringSt = dryaWeaponStats("spores");
  conservatoryKit.ringPts.length = 0;
  if (ringSt) {
    const vis = dryaWeaponVisual("spores");
    const count = Math.max(1, Math.round(ringSt.count || 3));
    const reach = (ringSt.reach || 84) * (ringSt.area || 1);
    conservatoryKit.ringAngle = (conservatoryKit.ringAngle + (ringSt.speed || 2.35) * dt) % (Math.PI * 2);
    const cy = hero.y - DRYA_H * 0.34;
    const sc = 0.92 + 0.14 * (vis.scale || 1);
    for (let i = 0; i < count; i++) {
      const a = conservatoryKit.ringAngle + (i / count) * Math.PI * 2;
      conservatoryKit.ringPts.push({ x: hero.x + Math.cos(a) * reach, y: cy + Math.sin(a) * reach * 0.56, a, behind: Math.sin(a) < 0, scale: sc });
      const pt = conservatoryKit.ringPts[i];
      for (let j = 0; j < enemies.length; j++) {
        const e = enemies[j];
        if (e.dead || e.ringHitCd > 0) continue;
        const dx = pt.x - e.x, dy = pt.y - (e.y - e.info.h * 0.44);
        const hr = e.r + 18 * sc;
        if (dx * dx + dy * dy <= hr * hr) {
          e.ringHitCd = Math.max(0.18, ringSt.cooldown || 0.42);
          damageDryaEnemy(e, ringSt.damage || 3, hero.x, hero.y, ringSt.knockback || 150, "melee");
        }
      }
    }
  }
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.ringHitCd > 0) e.ringHitCd = Math.max(0, e.ringHitCd - dt);
  }

  for (let i = conservatoryKit.motes.length - 1; i >= 0; i--) {
    const m = conservatoryKit.motes[i];
    m.t += dt;
    m.x += m.vx * dt; m.y += m.vy * dt;
    m.vx *= 0.94; m.vy *= 0.94;
    if (m.t >= m.life) conservatoryKit.motes.splice(i, 1);
  }
}

function drawDryaRing(behind) {
  const img = IMG.fxSporeBlossom;
  if (!img || !conservatoryKit.ringPts.length) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (let i = 0; i < conservatoryKit.ringPts.length; i++) {
    const pt = conservatoryKit.ringPts[i];
    if (pt.behind !== behind) continue;
    const h = 34 * pt.scale;
    const w = h * (iw / ih);
    drawSprite(ctx, img, pt.x, pt.y, { w, h, rot: pt.a * 0.6 });
  }
}
// Outward Thorn Whip (?v=dryawhip2): extend from ~15% to full reach, hold the crack, then retract.
function dryaWhipExtend(u) {
  if (u < 0.34) {
    const k = u / 0.34;
    return 0.15 + 0.85 * (1 - (1 - k) * (1 - k));
  }
  if (u < 0.58) return 1;
  const k = (u - 0.58) / 0.42;
  return 1 - 0.88 * k * k;
}
function drawDryaWhips() {
  const img = IMG.fxThornWhip;
  if (!img || !conservatoryKit.whips.length) return;
  for (let i = 0; i < conservatoryKit.whips.length; i++) {
    const w = conservatoryKit.whips[i];
    const u = clamp(w.t / w.dur, 0, 1);
    const ext = dryaWhipExtend(u);
    const len = Math.max(8, w.reach * 1.22 * ext);
    const thick = Math.max(18, w.reach * 0.20);
    const ca = Math.cos(w.ang), sa = Math.sin(w.ang);
    const baseX = hero.x + ca * 16;
    const baseY = hero.y - DRYA_H * 0.46 + sa * 8;
    const crack = (u > 0.30 && u < 0.62) ? Math.sin(((u - 0.30) / 0.32) * Math.PI) * 0.07 : 0;
    const alpha = u < 0.08 ? 0.45 + 0.55 * (u / 0.08) : (u > 0.86 ? 1 - 0.55 * ((u - 0.86) / 0.14) : 1);
    drawSprite(ctx, img, baseX, baseY, { w: len, h: thick, anchorX: 0.01, anchorY: 0.5, angle: w.ang + crack, alpha: clamp(alpha, 0, 1) });
  }
}
function drawDryaSeeds(a, vx, vy) {
  const img = IMG.fxSeedPod;
  if (!img || !conservatoryKit.seeds.length) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (let i = 0; i < conservatoryKit.seeds.length; i++) {
    const s = conservatoryKit.seeds[i];
    const lx = lerp(s.px, s.x, a), ly = lerp(s.py, s.y, a);
    const w = 46 * s.scale;
    const h = w * (ih / iw);
    if (!inView(lx - w, ly - w, lx + w, ly + w, vx, vy, 40)) continue;
    drawSprite(ctx, img, lx, ly, { w, h, rot: s.ang });
  }
}
function drawDryaMotes() {
  for (let i = 0; i < conservatoryKit.motes.length; i++) {
    const m = conservatoryKit.motes[i];
    const alpha = clamp(1 - m.t / m.life, 0, 1);
    drawRect(ctx, m.x - m.size * 0.5, m.y - m.size * 0.5, m.size, m.size, m.color, alpha);
  }
}

// ---------- Stage 3 Step 2: inner-corner vertical balustrade draw order ----------
// A vertical railing run is one tall sprite-stack sorted by its BOTTOM end, so a vertical rail at an inner corner drew
// over Drya whenever she stood flush beside it with her feet above that bottom. Split each vertical rail into short
// slices and sort every slice by its own bottom, so the rail behind her (north of her feet) stays behind and only the
// part south of her feet draws in front. Stage 3 only; Stages 1 and 2 keep their own render paths.
const DRYA_RAIL_SLICE = 6;
const dryaRailSlices = [];
let dryaRailSliceCount = 0;
function dryaRailSlice(r, y0, y1) {
  let s = dryaRailSlices[dryaRailSliceCount];
  if (!s) { s = { axis: "v", side: "", ax: 0, ay: 0, bx: 0, by: 0 }; dryaRailSlices[dryaRailSliceCount] = s; }
  s.side = r.side; s.ax = r.ax; s.bx = r.bx; s.ay = y0; s.by = y1;
  dryaRailSliceCount++;
  return s;
}

function drawConservatoryMinimap(hx, hy) {
  const p = DRYA_PAL;
  if (minimapCache) drawSprite(ctx, minimapCache, MM_X - MM_PAD, MM_Y - MM_PAD, { anchorX: 0, anchorY: 0, w: MM_W + MM_PAD * 2, h: MM_H + MM_PAD * 2 });
  else stageMap.drawMinimap(ctx, { x: MM_X, y: MM_Y, w: MM_W, h: MM_H, revealAll: true });
  const dx = MM_X + (hx / MAP_W) * MM_W, dy = MM_Y + (hy / MAP_H) * MM_H;
  drawRect(ctx, dx - 4.5, dy - 4.5, 9, 9, "#03100a", 0.9);
  drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, p.minimapDot || "#7dffb0");
  drawStrokeRect(ctx, MM_X - 4, MM_Y - 4, MM_W + 8, MM_H + 8, { color: p.minimapBorder || "#b8923e", width: 1.5 });
  const room = roomAt(hx, hy);
  drawRect(ctx, MM_X - 4, MM_Y + MM_H + 4, MM_W + 8, 30, p.hudBg || "rgba(4, 16, 10, 0.84)");
  drawStrokeRect(ctx, MM_X - 4, MM_Y + MM_H + 4, MM_W + 8, 30, { color: p.minimapBorder || "#b8923e", width: 1.2 });
  nameTag(ctx, MM_X + MM_W / 2, MM_Y + MM_H + 15, STAGE.title, p.minimapTitle || "#e8c36a", { font: "bold 9px Georgia, serif" });
  nameTag(ctx, MM_X + MM_W / 2, MM_Y + MM_H + 27, room ? room.name : "", p.minimapRoom || "#9fe0b0", { font: "9px Georgia, serif" });
}
function drawConservatoryHud() {
  const p = DRYA_PAL;
  drawRect(ctx, 12, 12, 268, 56, p.hudBg || "rgba(4, 16, 10, 0.84)");
  drawStrokeRect(ctx, 12, 12, 268, 56, { color: p.hudBorder || "#b8923e", width: 1.4 });
  drawStrokeRect(ctx, 14, 14, 264, 52, { color: p.hudInnerBorder || "#2c6b40", width: 0.8 });
  const xs = conservatoryRun.xp ? conservatoryRun.xp.snapshot() : { level: 1, progress: 0 };
  drawBar(ctx, 20, 19, 252, 14, hero.maxHp > 0 ? hero.hp / hero.maxHp : 0, { bg: p.hpBg || "rgba(6, 26, 14, 0.94)", fill: p.hpFill || "#3fbf68" });
  nameTag(ctx, 146, 26, Math.ceil(hero.hp) + " / " + hero.maxHp, p.hpText || "#ecfff2", { font: "bold 10px Georgia, serif" });
  drawBar(ctx, 20, 38, 252, 8, xs.progress || 0, { bg: p.xpBg || "rgba(5, 20, 12, 0.92)", fill: p.xpFill || "#9be86a" });
  nameTag(ctx, 20, 56, "LV " + xs.level + " · K " + conservatoryRun.kills, p.hudAccent || "#e8c36a", { font: "bold 10px Georgia, serif", align: "left" });
  nameTag(ctx, 272, 56, "STAGE III · CONSERVATORY", p.hudSub || "#9fdcb0", { font: "bold 9px Georgia, serif", align: "right" });

  // Active Briar Queen weapon slot badges (emerald-and-gold), mirroring Vespera's Glacial HUD slots
  const order = (DRYA_CFG && DRYA_CFG.weaponOrder) || ["whip", "seeds", "spores"];
  const tierNames = (DRYA_CFG && DRYA_CFG.tierNames) || {};
  const sprites = (DRYA_CFG && DRYA_CFG.weaponSprites) || {};
  let wy = 74;
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const lv = dryaWeaponLevel(id);
    const active = lv > 0;
    const tier = dryaWeaponTier(id);
    const label = (tierNames[id] && tierNames[id][active ? tier : 1]) || id.toUpperCase();
    drawRect(ctx, 12, wy, 208, 24, "rgba(4, 16, 10, 0.86)", active ? 0.92 : 0.52);
    drawStrokeRect(ctx, 12, wy, 208, 24, { color: active ? (p.hudBorder || "#b8923e") : "#2c4a34", width: active ? 1.2 : 0.9 });
    const icon = sprites[id] ? IMG[sprites[id]] : null;
    if (icon) {
      const iw = icon.naturalWidth || icon.width, ih = icon.naturalHeight || icon.height;
      const sc = Math.min(28 / iw, 17 / ih);
      drawSprite(ctx, icon, 27, wy + 12, { w: iw * sc, h: ih * sc, alpha: active ? 1 : 0.32 });
    }
    nameTag(ctx, 44, wy + 12, label, active ? (p.hudAccent || "#e8c36a") : "#5f7f68", { font: "bold 9px Georgia, serif", align: "left" });
    nameTag(ctx, 212, wy + 12, active ? "LV " + lv : "LOCKED", active ? "#9be86a" : "#4d6656", { font: "bold 9px Georgia, serif", align: "right" });
    if (active && (id === "whip" || id === "seeds")) {
      const cd = id === "whip" ? conservatoryKit.whipCd : conservatoryKit.seedCd;
      const cdMax = id === "whip" ? conservatoryKit.whipCdMax : conservatoryKit.seedCdMax;
      const frac = clamp(1 - cd / Math.max(0.01, cdMax), 0, 1);
      drawBar(ctx, 44, wy + 19, 128, 2.5, frac, { bg: "rgba(6, 26, 14, 0.9)", fill: "#7dffb0" });
    }
    wy += 28;
  }
  const mm = Math.floor(combat.time / 60), ss = Math.floor(combat.time % 60);
  drawRect(ctx, VIEW_W / 2 - 130, 12, 260, 26, p.hudBg || "rgba(4, 16, 10, 0.84)");
  drawStrokeRect(ctx, VIEW_W / 2 - 130, 12, 260, 26, { color: p.hudBorder || "#b8923e", width: 1.2 });
  nameTag(ctx, VIEW_W / 2, 25, "DRYA   " + mm + ":" + String(ss).padStart(2, "0") + "   FOES " + enemies.length + (WEAPONS_ALL_PARAM ? "   FULL KIT" : ""), p.hudAccent || "#e8c36a", { font: "bold 11px Georgia, serif" });
  const passIds = ["sap", "growth", "vines", "venom", "ward", "barbs", "pollen", "bloom"];
  const passNames = { sap: "LIVING SAP", growth: "WILD GROWTH", vines: "WINDRUNNER VINES", venom: "NIGHTSHADE VENOM", ward: "BRIAR WARD", barbs: "BARBED BRIARS", pollen: "GOLDEN POLLEN", bloom: "BLOOM CANOPY" };
  let py = wy;
  if (conservatoryKit.wp) {
    for (let i = 0; i < passIds.length; i++) {
      const id = passIds[i];
      const lv = conservatoryKit.wp.getPassiveLevel(id) || 0;
      if (lv <= 0) continue;
      drawRect(ctx, 12, py, 208, 20, "rgba(4, 16, 10, 0.82)");
      drawStrokeRect(ctx, 12, py, 208, 20, { color: "#b8923e", width: 1 });
      nameTag(ctx, 20, py + 10, passNames[id], "#e8c36a", { font: "bold 8px Georgia, serif", align: "left" });
      nameTag(ctx, 212, py + 10, "LV " + lv, "#9be86a", { font: "bold 8px Georgia, serif", align: "right" });
      py += 22;
    }
  }
  if (conservatoryRun.bannerT > 0 && conservatoryRun.bannerText && mode !== "levelup" && mode !== "victory") {
    const ba = clamp(conservatoryRun.bannerT / 0.4, 0, 1);
    const bl = conservatoryBannerLayout(conservatoryRun.bannerText);
    drawRect(ctx, bl.x, bl.y, bl.w, bl.h, "rgba(4, 16, 10, 0.9)", ba);
    drawStrokeRect(ctx, bl.x, bl.y, bl.w, bl.h, { color: "#e8c36a", width: 1.4 });
    nameTag(ctx, bl.x + bl.w / 2, bl.y + 14, conservatoryRun.bannerText, "#ecfff2", { font: "bold " + bl.fontPx + "px Georgia, serif" });
  }
}
function renderConservatory(alpha) {
  cardRenderCount++;
  const a = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1;
  const hx = lerp(hero.px, hero.x, a), hy = lerp(hero.py, hero.y, a);
  const cx = lerp(prevCamX, cam.x, a), cy = lerp(prevCamY, cam.y, a);
  const vx = cx - VIEW_W / 2, vy = cy - VIEW_H / 2;
  if (!hdSized) applyHdScale(true);
  if (hdDirty) rebakeHdCaches();
  clearFrame(ctx, VIEW_W, VIEW_H, VOID);
  let draws = 0;
  withTransform(ctx, 0, 0, 0, HD, HD, () => {
    drawRect(ctx, 0, 0, VIEW_W, VIEW_H, VOID);
    withTransform(ctx, -Math.round(vx), -Math.round(vy), 0, 1, 1, () => {
      draws += drawGoldAbyss(vx, vy);
      draws += drawFloorCached(vx, vy);
      drawPostShadows(vx, vy);
      drawConservatorySpikeTraps();
      if (CV_ENF_CFG) drawConservatorySinkholes(vx, vy);
      drawConservatoryDartSightlines();
      drawConservatoryTelegraphs(vx, vy);
      if (CV_ENF_CFG) drawConservatoryEnforcerTelegraphs(vx, vy);
      if (CV_BOSS_CFG) { drawConservatoryGorgonTelegraphs(); drawConservatoryGorgonFx(); }
      drawConservatoryGems(vx, vy);
      drawMetaGoldDrops(vx, vy);
      drawConservatoryAfterimages(vx, vy);
      dryaRailSliceCount = 0;
      _renderCount = 0;
      const pushItem = (kind, sy, ref, px, py) => {
        let it = _renderPool[_renderCount];
        if (!it) { it = { kind: "", sy: 0, r: null, p: null, tr: null, a: null, e: null, ex: 0, ey: 0, ax: 0, ay: 0 }; _renderPool[_renderCount] = it; }
        it.kind = kind; it.sy = sy; it.r = null; it.p = null; it.tr = null; it.a = null; it.e = null;
        if (kind === "rope") it.r = ref;
        else if (kind === "post") it.p = ref;
        else if (kind === "enemy") it.e = ref;
        else if (kind === "dartEmitter") it.tr = ref;
        else if (kind === "simpAlly") { it.a = ref; it.ax = px; it.ay = py; }
        _renderItems[_renderCount++] = it;
      };
      for (let i = 0; i < ropes.length; i++) {
        const r = ropes[i];
        const x0 = Math.min(r.ax, r.bx), x1 = Math.max(r.ax, r.bx);
        const y0 = Math.min(r.ay, r.by), y1 = Math.max(r.ay, r.by);
        if (!inView(x0 - 40, y0 - POST_H - 20, x1 + 40, y1 + 20, vx, vy, 60)) continue;
        if (r.axis === "v" && y1 - y0 > DRYA_RAIL_SLICE) {
          for (let sy0 = y0; sy0 < y1 - 0.5; sy0 += DRYA_RAIL_SLICE) {
            const sy1 = Math.min(y1, sy0 + DRYA_RAIL_SLICE);
            pushItem("rope", sy1 - 0.5, dryaRailSlice(r, sy0, sy1));
          }
        } else {
          pushItem("rope", r.axis === "h" ? r.ay - 0.5 : y1 - 0.5, r);
        }
      }
      for (let i = 0; i < posts.length; i++) {
        const p = posts[i];
        if (!inView(p.x - 60, p.y - POST_H - 20, p.x + 60, p.y + 20, vx, vy, 60)) continue;
        pushItem("post", p.y, p);
      }
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e.dead) continue;
        if (!inView(e.x - 100, e.y - 240, e.x + 100, e.y + 40, vx, vy, 40)) continue;
        pushItem("enemy", e.y, e);
      }
      for (let i = 0; i < cvDartTraps.length; i++) {
        const tr = cvDartTraps[i];
        if (!inView(tr.x - 80, tr.y - DART_EMITTER_H - 20, tr.x + 80, tr.y + 20, vx, vy, 60)) continue;
        pushItem("dartEmitter", tr.y, tr);
      }
      pushItem("hero", hy, null);
      drawConservatoryCaptiveSimps(vx, vy);
      if (cvSimp.ally && inView(cvSimp.ally.x - 80, cvSimp.ally.y - 120, cvSimp.ally.x + 80, cvSimp.ally.y + 20, vx, vy, 60)) {
        pushItem("simpAlly", cvSimp.ally.y, cvSimp.ally, lerp(cvSimp.ally.px, cvSimp.ally.x, a), lerp(cvSimp.ally.py, cvSimp.ally.y, a));
      }
      _renderItems.length = _renderCount;
      for (const it of sortByY(_renderItems, (d) => d.sy)) {
        if (it.kind === "rope") drawRope(it.r);
        else if (it.kind === "post") drawPost(it.p);
        else if (it.kind === "dartEmitter") drawConservatoryDartEmitter(it.tr);
        else if (it.kind === "simpAlly") drawConservatorySimpAlly(it.ax, it.ay);
        else if (it.kind === "enemy") drawConservatoryEnemy(it.e, a);
        else { drawDryaRing(true); drawDrya(hx, hy); drawDryaRing(false); if (CV_BOSS_CFG) drawConservatoryPetrify(hx, hy); }
        draws++;
      }
      drawDryaWhips();
      drawDryaSeeds(a, vx, vy);
      drawConservatoryOrbs(a, vx, vy);
      drawDryaMotes();
      drawConservatoryTrapDarts(a, vx, vy);
      drawLootItems(vx, vy);
      if (conservatoryRun.popups.length) drawPopups(ctx, conservatoryRun.popups);
    });
    drawConservatoryHud();
    drawMetaGoldHud();
  drawLootNotice();
    drawConservatoryMinimap(hx, hy);
    drawConservatorySimpDots();
    if (CV_ENF_CFG) drawConservatoryEnforcerDots();
    if (CV_BOSS_CFG) drawConservatoryBossDots();
    if (mode !== "over" && mode !== "victory") drawConservatorySimpHud();
    if (CV_ENF_CFG && mode !== "over" && mode !== "victory") drawConservatoryEnforcerHudBar();
    if (CV_BOSS_CFG && mode !== "over" && mode !== "victory") drawConservatoryBossHudBar();
    if (mode === "levelup") drawDryaLevelUpCards();
    if (mode === "over") { drawDryaDeathChoice(); }
    if (mode === "simp") drawConservatorySimpChoice();
    if (mode === "victory") { drawConservatoryVictoryOverlay(); }
    drawMusicButton();
    drawPauseHudButton();
    if (mode === "pause") drawPauseMenu();
  });
  stats.frames++;
  stats.drawCount = draws;
  conservatory.floorTiles = stats.floorCells;
}
// ======================= Stage 3 Step 4: Overgrown Conservatory botanical traps + Briarbound captive Simps (?v=conservatorytraps1, 2026-12-27) =======================
// Mirrors the Glacial Cloister trap and captive-Simp systems on Stage 3's own runtime, driven by OVERGROWN_CONSERVATORY.traps / .simps.
// Briar-Spike Grate loop 4.0 s: idle 2.0 -> venom-green warn 0.9 -> erupted barbed briar spikes 0.7 -> retract 0.4.
// Thornbloom dart-plant loop 4.0 s: idle 2.6 -> venom sightline warn 0.8 -> fire 0.6. Deterministic from combat.time + phase offsets.
// Both hurt Blighted Order creatures (through damageDryaEnemy) and Drya (through hurtDryaHero, so i-frames and god=1 apply).
// Four briarbound captive Simps: walking up pauses the run (mode = "simp") with CONSUME (+8 HP / +1 max HP) or LET THEM SIMP
// (15 s companion: FURY / HASTE / MAGNET / SHIELD). Sprites drawn raw: no bob, no bounce, no tint (Splaze: "the simps dont bounce tho").
const CV_TRAPS_CFG = IS_CONSERVATORY ? STAGE.traps : null;
const CV_SIMPS_CFG = IS_CONSERVATORY ? STAGE.simps : null;
const cvSpikeTraps = [];
const cvDartTraps = [];
const cvTrapDarts = [];
const cvTrapStats = { enemySpikeHits: 0, heroSpikeHits: 0, enemyDartHits: 0, heroDartHits: 0, dartsFired: 0, dartsExpired: 0 };
const cvCaptiveSimps = [];
const cvSimp = { active: null, ally: null, consumed: 0, freedCount: 0, lastChoice: null };
const CV_SIMP_BUFFS = (CV_SIMPS_CFG && CV_SIMPS_CFG.buffs) || {};

function cvSimpBuff(id) { return !!(cvSimp.ally && cvSimp.ally.buff === id && cvSimp.ally.t > 0); }

function buildConservatoryTrapsAndSimps() {
  if (!IS_CONSERVATORY || !CV_TRAPS_CFG) return;
  for (const d of CV_TRAPS_CFG.spikeRel) {
    const c = chamberById(d.room);
    const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
    const p = snapSpot(x0, y0, spikeSpotOk, 300);
    cvSpikeTraps.push({ id: "briar-spike-" + (cvSpikeTraps.length + 1), kind: "spike", x: p.x, y: p.y, phase: d.phase, room: d.room,
      moved: Math.round(Math.hypot(p.x - x0, p.y - y0)), inside: new Map(), heroInside: false, heroNext: 0, enemyHits: 0, heroHits: 0,
      spawnDist: Math.hypot(p.x - stageMap.start.x, p.y - stageMap.start.y) });
  }
  for (const d of CV_TRAPS_CFG.dartRel) {
    const c = chamberById(d.room);
    const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
    const p = snapSpot(x0, y0, (x, y) => dartSpotOk(x, y, d.dx, d.dy), 320);
    const len = dartLaneEnd(p.x, p.y, d.dx, d.dy);
    const sx = stageMap.start.x - p.x, sy = stageMap.start.y - p.y;
    const along = clamp(sx * d.dx + sy * d.dy, 0, len);
    cvDartTraps.push({ id: "thorn-dart-" + (cvDartTraps.length + 1), kind: "dart", x: p.x, y: p.y, dx: d.dx, dy: d.dy, phase: d.phase, volley: d.volley, room: d.room,
      moved: Math.round(Math.hypot(p.x - x0, p.y - y0)), len, spawnDist: Math.hypot(sx - d.dx * along, sy - d.dy * along),
      lastU: null, prevPhase: null, pending: [], fired: 0, enemyHits: 0, heroHits: 0 });
  }
  if (!CV_SIMPS_CFG) return;
  for (const d of CV_SIMPS_CFG.defs) {
    const c = chamberById(d.room);
    const x0 = Math.round((c ? c.x : 0) + d.ox), y0 = Math.round((c ? c.y : 0) + d.oy);
    const p = snapSpot(x0, y0, cvSimpSpotOk, 320);
    cvCaptiveSimps.push({ id: d.id, room: d.room, buff: d.buff, x: p.x, y: p.y, freed: false, fate: null });
  }
}
function cvSimpSpotOk(x, y) {
  if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < 48) return false;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    if (!isWalkableAt(x + Math.cos(a) * 44, y + Math.sin(a) * 44)) return false;
  }
  for (const d of DOORWAY_ARCHES) if (Math.hypot(x - d.x, y - d.y) < 120) return false;
  for (const tr of cvSpikeTraps) if (Math.hypot(x - tr.x, y - tr.y) < 110) return false;
  for (const tr of cvDartTraps) if (Math.hypot(x - tr.x, y - tr.y) < 90) return false;
  return true;
}

function cvTrapHurtEnemy(e, dmg, kx, ky, trapSrc) {
  if (!e || e.dead) return false;
  const before = e.hp;
  damageDryaEnemy(e, dmg, e.x - kx, e.y - ky, Math.hypot(kx, ky), trapSrc || "melee");
  return e.hp < before || e.dead;
}
function cvTrapHurtHero(dmg, x, y) {
  return hurtDryaHero(dmg, x, y);
}
function stepConservatorySpikeTraps() {
  const t = combat.time;
  for (const tr of cvSpikeTraps) {
    const ph = spikePhaseAt(t, tr.phase);
    if (ph.phase !== "active") { tr.inside.clear(); tr.heroInside = false; continue; }
    const activeT = ph.u - (SPIKE_IDLE + SPIKE_WARN);
    const seen = new Set();
    for (const e of enemies) {
      if (e.dead) continue;
      if (!spikeCovers(tr, e.x, e.y, e.r * 0.5)) continue;
      seen.add(e.id);
      const next = tr.inside.get(e.id);
      if (next === undefined || activeT >= next) {
        if (cvTrapHurtEnemy(e, SPIKE_ENEMY_DMG, 0, 0, "melee")) { tr.enemyHits++; cvTrapStats.enemySpikeHits++; }
        tr.inside.set(e.id, (next === undefined ? activeT : next) + SPIKE_TICK);
      }
    }
    for (const id of [...tr.inside.keys()]) if (!seen.has(id)) tr.inside.delete(id);
    const heroIn = spikeCovers(tr, hero.x, hero.y, HERO_RADIUS * 0.5);
    if (heroIn) {
      if (!tr.heroInside || activeT >= (tr.heroNext || 0)) {
        if (cvTrapHurtHero(SPIKE_HERO_DMG, tr.x, tr.y)) { tr.heroHits++; cvTrapStats.heroSpikeHits++; }
        tr.heroNext = (tr.heroInside ? (tr.heroNext || 0) : activeT) + SPIKE_TICK;
      }
    }
    tr.heroInside = heroIn;
  }
}
function launchConservatoryDart(tr) {
  cvTrapDarts.push({ trap: tr, x: tr.x + tr.dx * 26, y: tr.y + tr.dy * 26, px: tr.x, py: tr.y, dx: tr.dx, dy: tr.dy, travelled: 0, hitIds: new Set(), hitHero: false });
  tr.fired++; cvTrapStats.dartsFired++;
}
function stepConservatoryDartTraps(dt) {
  const t = combat.time;
  for (const tr of cvDartTraps) {
    const ph = dartPhaseAt(t, tr.phase);
    if (tr.lastU !== null && ph.phase === "fire" && (tr.prevPhase === "warn" || ph.u < tr.lastU)) {
      launchConservatoryDart(tr);
      if (tr.volley > 1) tr.pending.push(DART_VOLLEY_GAP);
    }
    tr.lastU = ph.u; tr.prevPhase = ph.phase;
    for (let i = tr.pending.length - 1; i >= 0; i--) { tr.pending[i] -= dt; if (tr.pending[i] <= 0) { launchConservatoryDart(tr); tr.pending.splice(i, 1); } }
  }
  for (let i = cvTrapDarts.length - 1; i >= 0; i--) {
    const d = cvTrapDarts[i];
    d.px = d.x; d.py = d.y;
    const step = DART_SPEED * dt;
    d.x += d.dx * step; d.y += d.dy * step; d.travelled += step;
    let gone = d.travelled >= d.trap.len || !isWalkableAt(d.x, d.y);
    if (!gone) {
      for (const e of enemies) {
        if (e.dead || d.hitIds.has(e.id)) continue;
        if (Math.hypot(d.x - e.x, d.y - e.y) < DART_R + e.r) {
          d.hitIds.add(e.id);
          if (cvTrapHurtEnemy(e, DART_ENEMY_DMG, d.dx * 90, d.dy * 90, "ranged")) { d.trap.enemyHits++; cvTrapStats.enemyDartHits++; }
          spawnDryaBurst(d.x, d.y - 26, 5, 0.7);
          if (d.hitIds.size >= DART_PIERCE) { gone = true; break; }
        }
      }
    }
    if (!gone && !d.hitHero && Math.hypot(d.x - hero.x, d.y - hero.y) < DART_R + HERO_RADIUS) {
      d.hitHero = true;
      if (cvTrapHurtHero(DART_HERO_DMG, d.x, d.y)) { d.trap.heroHits++; cvTrapStats.heroDartHits++; }
      gone = true;
    }
    if (gone) { cvTrapDarts.splice(i, 1); cvTrapStats.dartsExpired++; }
  }
}
function stepConservatoryTraps(dt) { if (!CV_TRAPS_CFG) return; stepConservatorySpikeTraps(); stepConservatoryDartTraps(dt); }
function resetConservatoryTraps() {
  cvTrapDarts.length = 0;
  for (const tr of cvSpikeTraps) { tr.inside.clear(); tr.heroInside = false; tr.heroNext = 0; tr.enemyHits = 0; tr.heroHits = 0; }
  for (const tr of cvDartTraps) { tr.lastU = null; tr.prevPhase = null; tr.pending.length = 0; tr.fired = 0; tr.enemyHits = 0; tr.heroHits = 0; }
  for (const k of Object.keys(cvTrapStats)) cvTrapStats[k] = 0;
}

// ---------- Briarbound captive Simps ----------
function resetConservatorySimps() {
  for (const s of cvCaptiveSimps) { s.freed = false; s.fate = null; }
  cvSimp.active = null; cvSimp.ally = null; cvSimp.consumed = 0; cvSimp.freedCount = 0; cvSimp.lastChoice = null;
}
function openConservatorySimpChoice(s) {
  cvSimp.active = s;
  hero.vx = 0; hero.vy = 0; hero.moving = false;
  luPointer.clicked = null; simpPointer.clicked = null;
  mode = "simp";
}
function stepConservatorySimps(dt) {
  if (!CV_SIMPS_CFG) return;
  const ally = cvSimp.ally;
  if (ally) {
    ally.t -= dt;
    ally.px = ally.x; ally.py = ally.y;
    const tx = hero.x - hero.facing * 58, ty = hero.y + 22;
    const dx = tx - ally.x, dy = ty - ally.y, d = Math.hypot(dx, dy);
    ally.moving = d > 6;
    if (d > 6) {
      const sp = Math.min(d, Math.max(HERO_SPEED * 1.15, d * 3.2) * dt);
      const res = stageMap.resolveCircleCollision(ally.x + (dx / d) * sp, ally.y + (dy / d) * sp, 12);
      if (isWalkableAt(res.x, res.y)) { ally.x = res.x; ally.y = res.y; }
      if (dx < -2) ally.facing = -1; else if (dx > 2) ally.facing = 1;
    }
    if (d > 520) { ally.x = tx; ally.y = ty; ally.px = tx; ally.py = ty; }
    if (ally.t <= 0) {
      spawnDryaBurst(ally.x, ally.y - CV_SIMPS_CFG.allyH * 0.5, 16, 1.0);
      dryaPopup(ally.x, ally.y - CV_SIMPS_CFG.allyH - 6, "SIMP DEPARTS", "#d8ffd0");
      cvSimp.ally = null;
    }
  }
  if (mode !== "play") return;
  for (const s of cvCaptiveSimps) {
    if (s.freed) continue;
    if (Math.hypot(hero.x - s.x, hero.y - s.y) <= CV_SIMPS_CFG.rescueR) { openConservatorySimpChoice(s); return; }
  }
}
function chooseConservatorySimp(i) {
  const s = cvSimp.active;
  if (mode !== "simp" || !s || !CV_SIMPS_CFG) return false;
  s.freed = true;
  cvSimp.freedCount++;
  if (i === 0) {
    s.fate = "consumed"; cvSimp.consumed++;
    let text;
    if (hero.hp >= hero.maxHp) { hero.maxHp += 1; hero.hp = hero.maxHp; text = "+1 MAX HP"; }
    else { hero.hp = Math.min(hero.maxHp, hero.hp + 8); text = "+8 HP"; }
    dryaPopup(hero.x, hero.y - DRYA_H - 8, text, "#c8f5a0");
    spawnDryaBurst(s.x, s.y - CV_SIMPS_CFG.captiveH * 0.5, 18, 1.1);
    cvSimp.lastChoice = { simp: s.id, choice: "consume", text };
  } else {
    s.fate = "ally";
    const b = CV_SIMP_BUFFS[s.buff];
    const ax = hero.x - hero.facing * 58, ay = hero.y + 22;
    cvSimp.ally = { buff: s.buff, simp: s.id, t: CV_SIMPS_CFG.companionSec, x: ax, y: ay, px: ax, py: ay, facing: hero.facing, moving: false };
    dryaPopup(hero.x, hero.y - DRYA_H - 8, "SIMP: " + b.name, "#d8ffd0");
    spawnDryaBurst(ax, ay - CV_SIMPS_CFG.allyH * 0.5, 14, 1.0);
    cvSimp.lastChoice = { simp: s.id, choice: "ally", buff: s.buff };
  }
  cvSimp.active = null;
  luPointer.clicked = null; simpPointer.clicked = null;
  mode = "play";
  return true;
}
function stepConservatorySimpChoice() {
  if (input.pressed("pick1")) { chooseConservatorySimp(0); return; }
  if (input.pressed("pick2")) { chooseConservatorySimp(1); return; }
  if (simpPointer.clicked) {
    const c = simpPointer.clicked; simpPointer.clicked = null;
    const hit = simpChoiceAt(c.x, c.y);
    if (hit === 0 || hit === 1) chooseConservatorySimp(hit);
  }
}

// ---------- Drawing (Sprite System helpers only) ----------
function drawConservatorySpikeBlades(tr, gh) {
  const img = IMG.briarSpikeBlade;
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
function drawConservatorySpikeTraps() {
  if (!CV_TRAPS_CFG) return;
  const t = combat.time;
  for (const tr of cvSpikeTraps) {
    const ph = spikePhaseAt(t, tr.phase);
    const key = (ph.phase === "warn" || ph.phase === "retract") ? "briarSpikeWarn" : "briarSpikeIdle";
    const img = IMG[key];
    if (!img) continue;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const gh = SPIKE_W * ih / iw;
    drawDecal(ctx, img, tr.x, tr.y, SPIKE_W, gh, 1, 0);
    if (ph.phase === "active") drawConservatorySpikeBlades(tr, gh);
    if (ph.phase === "warn") {
      const k = 1 - ph.left / SPIKE_WARN;
      drawEllipseStroke(ctx, tr.x, tr.y, SPIKE_HIT_RX + 10 - k * 6, SPIKE_HIT_RY + 8 - k * 5, { color: "#b6f07a", width: 2.5, alpha: 0.35 + 0.45 * k });
    }
  }
}
function drawConservatoryDartSightlines() {
  if (!CV_TRAPS_CFG) return;
  const t = combat.time;
  for (const tr of cvDartTraps) {
    const ph = dartPhaseAt(t, tr.phase);
    if (ph.phase !== "warn") continue;
    const k = 1 - ph.left / DART_WARN;
    const ang = Math.atan2(tr.dy, tr.dx);
    const x0 = tr.x + tr.dx * 24, y0 = tr.y - 40 + tr.dy * 24;
    withTransform(ctx, x0, y0, ang, 1, 1, () => {
      drawRect(ctx, 0, -1.5, tr.len - 24, 3, "#8ee06a", 0.16 + 0.22 * k);
    });
    drawEllipseStroke(ctx, x0, y0, 9 + 3 * k, 9 + 3 * k, { color: "#d4ff9a", width: 3, alpha: 0.45 + 0.45 * k });
  }
}
function drawConservatoryDartEmitter(tr) {
  const img = IMG.briarDartEmitter;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const w = DART_EMITTER_H * iw / ih;
  drawSprite(ctx, img, tr.x, tr.y, { w, h: DART_EMITTER_H, anchorY: 1, flipX: tr.dx < 0 });
}
function drawConservatoryTrapDarts(a, vx, vy) {
  const img = IMG.briarDartBolt;
  if (!img) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  for (const d of cvTrapDarts) {
    const x = lerp(d.px, d.x, a), y = lerp(d.py, d.y, a);
    if (!inView(x - 70, y - 70, x + 70, y + 30, vx, vy, 60)) continue;
    const w = 58, h = w * ih / iw;
    drawSprite(ctx, img, x, y - 26, { w, h, angle: Math.atan2(d.dy, d.dx) });
  }
}
function drawConservatoryCaptiveSimps(vx, vy) {
  if (!CV_SIMPS_CFG) return;
  for (const s of cvCaptiveSimps) {
    if (s.freed) continue;
    if (!inView(s.x - 80, s.y - CV_SIMPS_CFG.captiveH - 40, s.x + 80, s.y + 30, vx, vy, 60)) continue;
    const dist = Math.hypot(hero.x - s.x, hero.y - s.y);
    // Subtle pulsing emerald / antique-gold floor ring (floor only; the Simp sprite itself never bobs).
    const pulse = 0.5 + 0.5 * Math.sin(combat.time * 3.2 + s.x * 0.01);
    drawEllipseStroke(ctx, s.x, s.y + 2, 40 + pulse * 5, 17 + pulse * 2, { color: "#c6e8a0", width: 2, alpha: 0.45 + 0.3 * pulse });
    drawEllipseStroke(ctx, s.x, s.y + 2, 32 + pulse * 3, 13 + pulse * 1.5, { color: "#7dcc62", width: 1.5, alpha: 0.4 + 0.3 * (1 - pulse) });
    if (IMG.shadow) drawDecal(ctx, IMG.shadow, s.x, s.y + 2, 54, 20, 0.45);
    const img = IMG.conservatorySimpCaptive;
    if (img) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      drawSprite(ctx, img, s.x, s.y, { w: CV_SIMPS_CFG.captiveH * iw / ih, h: CV_SIMPS_CFG.captiveH, anchorY: 1 });
    }
    if (dist <= CV_SIMPS_CFG.labelR) {
      const k = clamp((CV_SIMPS_CFG.labelR - dist) / 40, 0, 1);
      nameTag(ctx, s.x, s.y - CV_SIMPS_CFG.captiveH - 14, "BRIARBOUND SIMP", "#d8ffd0", { font: "bold 12px Georgia, serif", alpha: k });
    }
  }
}
function drawConservatorySimpAlly(ex, ey) {
  const ally = cvSimp.ally;
  if (!ally || !CV_SIMPS_CFG) return;
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, ex, ey + 2, 50, 18, 0.45);
  drawEllipseStroke(ctx, ex, ey + 2, 30, 12, { color: "#9be86a", width: 1.5, alpha: 0.55 });
  const img = IMG.conservatorySimpAlly;
  if (img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const fade = ally.t < 1.2 ? 0.45 + 0.55 * (ally.t / 1.2) : 1;
    drawSprite(ctx, img, ex, ey, { w: CV_SIMPS_CFG.allyH * iw / ih, h: CV_SIMPS_CFG.allyH, anchorY: 1, flipX: ally.facing < 0, alpha: fade });
  }
}
function drawConservatorySimpHud() {
  const ally = cvSimp.ally;
  if (!ally || !CV_SIMPS_CFG) return;
  const b = CV_SIMP_BUFFS[ally.buff];
  const x = 12, y = 162, w = 236, h = 24;   // just below Vespera's three weapon badges (74 + 3 x 28)
  drawRect(ctx, x, y, w, h, "rgba(4, 16, 10, 0.86)");
  drawStrokeRect(ctx, x, y, w, h, { color: "#6fbf62", width: 1.2 });
  drawBar(ctx, x + 6, y + h - 5, w - 12, 3, clamp(ally.t / CV_SIMPS_CFG.companionSec, 0, 1), { bg: "rgba(6, 26, 14, 0.9)", fill: "#b6f07a" });
  nameTag(ctx, x + w / 2, y + 10, "SIMP: " + b.name + " " + Math.max(0, ally.t).toFixed(1) + "s", "#eafff0", { font: "bold 11px Georgia, serif" });
}
function drawConservatorySimpDots() {
  for (const s of cvCaptiveSimps) {
    if (s.freed) continue;
    const dx = MM_X + (s.x / MAP_W) * MM_W, dy = MM_Y + (s.y / MAP_H) * MM_H;
    drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, "#b6f07a");
    drawStrokeRect(ctx, dx - 4.5, dy - 4.5, 9, 9, { color: "#ecfff2", width: 1 });
  }
}
function drawConservatorySimpChoice() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(2, 8, 4, 0.64)");
  nameTag(ctx, VIEW_W / 2, 56, "BRIARBOUND SIMP FREED", "#d8ffd0", { font: "bold 26px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 84, "CHOOSE THEIR FATE", "#b8e8c4", { font: "bold 13px Georgia, serif" });
  const s = cvSimp.active;
  const b = (s && CV_SIMP_BUFFS[s.buff]) || CV_SIMP_BUFFS.fury || { name: "FURY", hud: "FURY" };
  const ptr = levelUpPointer();
  const frame = cardAnimFrame();
  const hoverIdx = ptr.active ? simpChoiceAt(ptr.x, ptr.y) : -1;
  for (let i = 0; i < 2; i++) {
    const r = simpCardRect(i), x = r.x, y = r.y, cw = r.w, ch = r.h;
    const hover = hoverIdx === i;
    drawRect(ctx, x, y, cw, ch, i === 0 ? "rgba(8, 28, 16, 0.97)" : "rgba(4, 16, 10, 0.96)");
    drawStrokeRect(ctx, x, y, cw, ch, { color: hover ? "#f2ffe8" : "#3f7a48", width: hover ? 3 : 2 });
    drawStrokeRect(ctx, x + 4, y + 4, cw - 8, ch - 8, { color: "rgba(150, 210, 120, 0.45)", width: 1 });
    const art = i === 0 ? IMG.cardConservatorySimpConsume : IMG.cardConservatorySimpAlly;
    const aw = cw - 16, ah = Math.round(aw * CARD_LAYOUT_ASPECT);
    const ax = x + 8, ay = y + 8;
    drawRect(ctx, ax, ay, aw, ah, "#031008");
    if (art) { const cf = cardStripFrame(art); drawSpriteFrame(ctx, art, frame, cf.fw, cf.fh, ax + aw / 2, ay + ah / 2, { w: aw, h: ah }); }
    drawStrokeRect(ctx, ax - 1, ay - 1, aw + 2, ah + 2, { color: hover ? "#f2ffe8" : "#8fd48a", width: 2 });
    drawRect(ctx, x + 12, y + 12, 26, 22, i === 0 ? "#1a4a28" : "#0e301c");
    drawStrokeRect(ctx, x + 12, y + 12, 26, 22, { color: "#8fd48a", width: 1.5 });
    nameTag(ctx, x + 25, y + 23, String(i + 1), "#ecfff2", { font: "bold 13px Georgia, serif" });
    const ty = ay + ah;
    nameTag(ctx, x + cw / 2, ty + 28, i === 0 ? "CONSUME" : "LET THEM SIMP", "#e4ffd8", { font: "bold 17px Georgia, serif" });
    drawRect(ctx, x + 16, ty + 44, cw - 32, 1, "rgba(150,210,120,0.45)");
    if (i === 0) {
      nameTag(ctx, x + cw / 2, ty + 64, "+8 HP INSTANT HEAL", "#c8f0b4", { font: "bold 12px Georgia, serif" });
      nameTag(ctx, x + cw / 2, ty + 80, "(+1 MAX HP IF FULL)", "#c8f0b4", { font: "11px Georgia, serif" });
    } else {
      nameTag(ctx, x + cw / 2, ty + 64, "15S COMPANION", "#c8f0b4", { font: "bold 12px Georgia, serif" });
      nameTag(ctx, x + cw / 2, ty + 80, b.name + "  " + b.hud.slice(b.name.length).trim(), "#b6f07a", { font: "bold 11px Georgia, serif" });
    }
    nameTag(ctx, x + cw / 2, y + ch - 18, "PRESS " + (i + 1) + " OR CLICK", "#8fd48a", { font: "bold 12px Georgia, serif" });
  }
}
function conservatoryTrapsReport() {
  const t = combat.time;
  return {
    time: +t.toFixed(3),
    spawn: { x: stageMap.start.x, y: stageMap.start.y },
    spikes: cvSpikeTraps.map((tr) => { const p = spikePhaseAt(t, tr.phase); return { id: tr.id, room: tr.room, x: tr.x, y: tr.y, phaseOffset: tr.phase, phase: p.phase, phaseLeft: +p.left.toFixed(3), spawnDist: +tr.spawnDist.toFixed(1), walkable: isWalkableAt(tr.x, tr.y), enemyHits: tr.enemyHits, heroHits: tr.heroHits }; }),
    darts: cvDartTraps.map((tr) => { const p = dartPhaseAt(t, tr.phase); return { id: tr.id, room: tr.room, x: tr.x, y: tr.y, dx: tr.dx, dy: tr.dy, laneLen: tr.len, volley: tr.volley, phaseOffset: tr.phase, phase: p.phase, phaseLeft: +p.left.toFixed(3), walkable: isWalkableAt(tr.x, tr.y), fired: tr.fired, enemyHits: tr.enemyHits, heroHits: tr.heroHits }; }),
    activeDarts: cvTrapDarts.map((d) => ({ trap: d.trap.id, x: +d.x.toFixed(1), y: +d.y.toFixed(1), dx: d.dx, dy: d.dy, travelled: +d.travelled.toFixed(1) })),
    hits: { ...cvTrapStats },
  };
}
function conservatorySimpsReport() {
  return {
    mode,
    captives: cvCaptiveSimps.map((s) => ({ id: s.id, room: s.room, buff: s.buff, x: s.x, y: s.y, freed: s.freed, fate: s.fate, walkable: isWalkableAt(s.x, s.y), room2: (roomAt(s.x, s.y) || {}).id, onSpike: cvSpikeTraps.some((tr) => spikeCovers(tr, s.x, s.y, 20)) })),
    active: cvSimp.active ? cvSimp.active.id : null,
    ally: cvSimp.ally ? { buff: cvSimp.ally.buff, t: +cvSimp.ally.t.toFixed(2), x: +cvSimp.ally.x.toFixed(1), y: +cvSimp.ally.y.toFixed(1) } : null,
    consumed: cvSimp.consumed, freedCount: cvSimp.freedCount, lastChoice: cvSimp.lastChoice,
    cards: [simpCardRect(0), simpCardRect(1)],
    buffs: { fury: cvSimpBuff("fury"), haste: cvSimpBuff("haste"), magnet: cvSimpBuff("magnet"), shield: cvSimpBuff("shield") },
    heroHp: hero.hp, heroMaxHp: hero.maxHp,
  };
}


function bootConservatory() {
  keepHdSources();
  applyHdScale(true);
  hdDirty = false;
  bakeMinimap();
  bakeFloorTile();
  bakeCombatSprites();
  bakeAbyssArt();
  hero.maxHp = (DRYA_CFG && DRYA_CFG.maxHp) || 20;
  hero.hp = hero.maxHp;
  hero.x = hero.px = stageMap.start.x;
  hero.y = hero.py = stageMap.start.y;
  hero.vx = 0; hero.vy = 0; hero.facing = 1; hero.moving = false;
  conservatoryKit.aimX = 1; conservatoryKit.aimY = 0;
  conservatoryRun.xp = createXp({});
  conservatoryRun.spawnT = 1.0;
  conservatoryKit.wp = DRYA_CFG && DRYA_CFG.weaponConfig ? createWeaponProgression(DRYA_CFG.weaponConfig) : null;
  if (conservatoryKit.wp) {
    const forcedLv = (WEAPON_LV_PARAM !== null && Number.isFinite(Number(WEAPON_LV_PARAM))) ? clamp(Math.round(Number(WEAPON_LV_PARAM)), 1, 5) : null;
    const starter = (DRYA_CFG && DRYA_CFG.starterWeapon) || "whip";
    grantDryaWeapon(starter, WEAPONS_ALL_PARAM ? (forcedLv || 3) : (forcedLv || 1));
    if (WEAPONS_ALL_PARAM) {
      const kitLv = forcedLv || 3;
      grantDryaWeapon("seeds", kitLv);
      grantDryaWeapon("spores", kitLv);
    }
  }
  buildConservatoryTrapsAndSimps();
  spawnConservatoryEnforcerPreviews();
  spawnConservatoryBossPreview();
  cam.jumpTo(hero.x, hero.y - DRYA_H * 0.35);
  prevCamX = cam.x; prevCamY = cam.y;
  mode = "play";
  metaApplyVitality();
  loop.on("input", () => { input.step(); });
  loop.on("logic", (e) => { stepConservatory(e.dt); });
  loop.on("render", (e) => { renderConservatory(e ? e.alpha : 1); });
  loop.start();
}


// ---------- Stage 3 Step 3: Blighted Order creatures, gradual waves, XP, Drya level-up cards (?v=conservatorymobs1) ----------
const DRYA_ENEMIES = IS_CONSERVATORY ? STAGE.enemies : null;
const DRYA_CARD_ART = (DRYA_CFG && DRYA_CFG.cardArt) || {};
const DRYA_CARD_INFO = (DRYA_CFG && DRYA_CFG.cardInfo) || {};
const conservatoryRun = {
  xp: null,
  spawnT: 1.0,
  nextEnemyId: 1,
  kills: 0,
  ringIdx: 0,
  cards: null,
  levelQueue: 0,
  heroIframe: 0,
  heroHurtT: 0,
  bannerText: "",
  bannerT: 0,
  hitstopT: 0,
  gems: [],
  orbs: [],
  afterimages: [],
  popups: [],
  rolesSeen: new Set(),
  orbsFired: 0,
};

function dryaWeaponEvolved(id) {
  return !!(conservatoryKit.wp && conservatoryKit.wp.hasWeapon(id) && conservatoryKit.wp.isEvolved(id));
}
function dryaPassiveMods() {
  const wp = conservatoryKit.wp;
  if (!wp) return { might: 0, haste: 0, moveSpeed: 0, area: 0, pickupRange: 0, armor: 0, wardSec: 0, pierce: 0, knockback: 0 };
  const lv = (id) => wp.getPassiveLevel(id) || 0;
  return {
    might: lv("venom") * 0.12,
    haste: lv("pollen") * 0.08,
    moveSpeed: lv("vines") * 0.08,
    area: lv("bloom") * 0.10,
    pickupRange: lv("growth") * 0.18,
    armor: Math.min(0.40, lv("sap") * 0.06),
    wardSec: lv("ward") * 0.25,
    pierce: lv("barbs"),
    knockback: lv("barbs") * 0.12,
  };
}
function dryaBanner(text, dur) {
  conservatoryRun.bannerText = String(text || "");
  conservatoryRun.bannerT = dur || 1.8;
}
function dryaPopup(x, y, text, color) {
  if (conservatoryRun.popups.length >= 48) conservatoryRun.popups.shift();
  conservatoryRun.popups.push({ x, y, text: String(text), color: color || "#d8ffd0", t: 0 });
}
function conservatoryRingForTime(t) {
  const rings = (DRYA_ENEMIES && DRYA_ENEMIES.densityRings) || [];
  let idx = 0;
  for (let i = 0; i < rings.length; i++) if (t >= rings[i].atSec) idx = i;
  conservatoryRun.ringIdx = idx;
  return rings[idx] || null;
}
function spawnConservatoryEnemy(roleId, x, y) {
  if (!DRYA_ENEMIES) return null;
  const info = DRYA_ENEMIES.info[roleId] || DRYA_ENEMIES.info.fodder;
  const st = DRYA_ENEMIES.stats[roleId] || DRYA_ENEMIES.stats.fodder;
  const hpMul = 1 + conservatoryRun.ringIdx * (DRYA_ENEMIES.waveHpStep || 0.22);
  const maxHp = Math.max(4, Math.round(st.hp * hpMul));
  const e = {
    id: "d" + (conservatoryRun.nextEnemyId++),
    role: roleId, info, st,
    x, y, px: x, py: y,
    vx: 0, vy: 0, kbVx: 0, kbVy: 0,
    hp: maxHp, maxHp, r: info.r,
    facing: x >= hero.x ? -1 : 1,
    hopPhase: E.rng() * Math.PI * 2,
    hurtT: 0, contactCd: 0.25,
    state: "chase", stateT: 0,
    atkCd: 0.7 + E.rng() * 1.1,
    ringHitCd: 0,
    dashDx: 1, dashDy: 0, dashX0: x, dashY0: y, afterT: 0,
    dead: false,
  };
  enemies.push(e);
  conservatoryRun.rolesSeen.add(roleId);
  return e;
}
function findConservatorySpawnPoint() {
  for (let tries = 0; tries < 20; tries++) {
    const ang = E.rng() * Math.PI * 2;
    const dist = 360 + E.rng() * 210;
    const sx = clamp(hero.x + Math.cos(ang) * dist, 120, MAP_W - 120);
    const sy = clamp(hero.y + Math.sin(ang) * dist, 120, MAP_H - 120);
    if (isWalkableAt(sx, sy) && stageMap.getSDF(sx, sy) >= 34) return { x: sx, y: sy };
  }
  return null;
}
function stepConservatorySpawns(dt) {
  if (!DRYA_ENEMIES) return;
  const ring = conservatoryRingForTime(combat.time);
  if (!ring) return;
  const gorgonAlive = !!(CV_BOSS_CFG && cvActiveGorgon());
  const cap = gorgonAlive ? CV_BOSS_CFG.crowdCap : Math.min(DRYA_ENEMIES.activeCap || 76, ring.maxLive || 24);
  conservatoryRun.spawnT -= dt;
  const liveCount = enemies.length;
  if (conservatoryRun.spawnT > 0) return;
  if (liveCount >= cap) { conservatoryRun.spawnT = 0.5; return; }
  const counts = { fodder: 0, bruiser: 0, ranged: 0, dasher: 0 };
  for (let i = 0; i < enemies.length; i++) {
    const r = enemies[i].role;
    if (counts[r] !== undefined) counts[r]++;
  }
  const roleOrder = ["fodder", "bruiser", "ranged", "dasher"];
  const batch = 1;
  for (let b = 0; b < batch; b++) {
    if (enemies.length >= cap) break;
    const candidates = [];
    for (let i = 0; i < roleOrder.length; i++) {
      const r = roleOrder[i];
      const maxR = (ring.maxActiveByRole && ring.maxActiveByRole[r]) || 0;
      if (counts[r] < maxR) {
        const w = r === "fodder" ? 4 : (counts[r] === 0 ? 5 : 2);
        for (let k = 0; k < w; k++) candidates.push(r);
      }
    }
    if (!candidates.length) break;
    const picked = candidates[Math.floor(E.rng() * candidates.length)];
    const pt = findConservatorySpawnPoint();
    if (pt) {
      spawnConservatoryEnemy(picked, pt.x, pt.y);
      counts[picked]++;
    }
  }
  const cd = ring.cooldown || 1.3;
  const belowFloor = liveCount + 1 < (ring.minLive || 0);
  conservatoryRun.spawnT = belowFloor ? Math.max(0.45, cd * 0.6) : Math.max(0.45, cd);
}
function hurtDryaHero(rawDmg, srcX, srcY) {
  if (mode !== "play" || GOD || conservatoryRun.heroIframe > 0) return false;
  const mods = dryaPassiveMods();
  let dmg = Math.max(1, Math.round(rawDmg * (1 - mods.armor)));
  if (cvSimpBuff("shield")) dmg = Math.max(1, Math.round(dmg * SIMP_SHIELD_MUL));
  hero.hp = Math.max(0, hero.hp - dmg);
  conservatoryRun.heroIframe = ((DRYA_CFG && DRYA_CFG.iframeSec) || 0.7) + (mods.wardSec || 0);
  conservatoryRun.heroHurtT = 0.24;
  const d = norm(hero.x - srcX, hero.y - srcY);
  hero.vx += d.x * 160;
  hero.vy += d.y * 160;
  dryaPopup(hero.x, hero.y - DRYA_H - 6, "-" + dmg, "#9be86a");
  spawnDryaBurst(hero.x, hero.y - DRYA_H * 0.45, 10, 1.1);
  if (hero.hp <= 0) {
    mode = "over";
    luPointer.clicked = null;
  }
  return true;
}
function stepConservatoryEnemies(dt) {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.dead) { enemies.splice(i, 1); continue; }
    e.px = e.x; e.py = e.y;
    if (e.hurtT > 0) e.hurtT = Math.max(0, e.hurtT - dt);
    if (e.contactCd > 0) e.contactCd = Math.max(0, e.contactCd - dt);
    if (e.atkCd > 0) e.atkCd = Math.max(0, e.atkCd - dt);
    e.hopPhase += dt * (e.info.hop ? e.info.hop.rate : 8);
    const dx = hero.x - e.x, dy = hero.y - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist, ny = dy / dist;
    if (e.state !== "dash") e.facing = dx < 0 ? -1 : 1;
    let moveX = 0, moveY = 0;
    if (e.role === "gorgon_viper" && e.tossT > 0) {
      e.tossT = Math.max(0, e.tossT - dt);
      const p = 1 - e.tossT / Math.max(0.01, e.tossDur);
      e.x = lerp(e.tossSX, e.tossEX, p);
      e.y = lerp(e.tossSY, e.tossEY, p);
      e.tossZ = Math.sin(p * Math.PI) * 58;
      if (e.tossT <= 0) e.tossZ = 0;
      continue;
    }
    if (e.role === "final" && CV_BOSS_CFG) {
      const mv = stepConservatoryGorgonAI(e, dt, dist, nx, ny);
      moveX = mv[0]; moveY = mv[1];
    } else if (e.enforcer && CV_ENF_CFG) {
      const mv = stepConservatoryEnforcerAI(e, dt, dist, nx, ny);
      moveX = mv[0]; moveY = mv[1];
    } else if (e.role === "bruiser") {
      if (e.state === "windup") {
        e.stateT += dt;
        if (e.stateT >= e.st.slamWindup) {
          spawnDryaBurst(e.x, e.y - 10, 18, 1.55);
          if (dist <= e.st.slamRadius + HERO_RADIUS) hurtDryaHero(e.st.dmg, e.x, e.y);
          e.state = "chase"; e.stateT = 0; e.atkCd = e.st.slamCd;
        }
      } else if (dist <= e.st.slamRange && e.atkCd <= 0) {
        e.state = "windup"; e.stateT = 0;
      } else {
        moveX = nx * e.st.speed; moveY = ny * e.st.speed;
      }
    } else if (e.role === "ranged") {
      if (e.state === "windup") {
        e.stateT += dt;
        if (e.stateT >= e.st.castWindup) {
          const sx = e.x, sy = e.y - e.info.h * 0.48;
          const aim = norm(hero.x - sx, (hero.y - DRYA_H * 0.42) - sy);
          conservatoryRun.orbs.push({
            x: sx, y: sy, px: sx, py: sy,
            vx: aim.x * e.st.orbSpeed, vy: aim.y * e.st.orbSpeed,
            r: e.st.orbRadius || 11, dmg: e.st.dmg,
            t: 0, life: 2.8, rot: Math.atan2(aim.y, aim.x),
          });
          conservatoryRun.orbsFired++;
          spawnDryaBurst(sx, sy, 6, 0.7);
          e.state = "chase"; e.stateT = 0; e.atkCd = e.st.castCd;
        }
      } else if (dist < e.st.keepMin) { moveX = -nx * e.st.speed * 0.85; moveY = -ny * e.st.speed * 0.85; }
      else if (dist > e.st.keepMax) { moveX = nx * e.st.speed; moveY = ny * e.st.speed; }
      else if (e.atkCd <= 0) { e.state = "windup"; e.stateT = 0; }
      else { moveX = -ny * e.st.speed * 0.45; moveY = nx * e.st.speed * 0.45; }
    } else if (e.role === "dasher") {
      if (e.state === "windup") {
        e.stateT += dt;
        if (e.stateT >= e.st.dashWindup) {
          e.state = "dash"; e.stateT = 0; e.afterT = 0;
          spawnDryaBurst(e.x, e.y - 20, 8, 1.0);
        }
      } else if (e.state === "dash") {
        e.stateT += dt; e.afterT += dt;
        moveX = e.dashDx * e.st.dashSpeed;
        moveY = e.dashDy * e.st.dashSpeed;
        if (e.afterT >= 0.055) {
          e.afterT = 0;
          if (conservatoryRun.afterimages.length < 28) {
            conservatoryRun.afterimages.push({ x: e.x, y: e.y, sprite: e.info.sprite, h: e.info.h, facing: e.facing, t: 0, life: 0.24 });
          }
        }
        if (e.stateT >= e.st.dashDur) { e.state = "chase"; e.stateT = 0; e.atkCd = e.st.dashCd; }
      } else if (dist <= e.st.dashTrigger && dist >= 70 && e.atkCd <= 0) {
        e.state = "windup"; e.stateT = 0;
        e.dashDx = nx; e.dashDy = ny; e.dashX0 = e.x; e.dashY0 = e.y;
        e.facing = nx < 0 ? -1 : 1;
      } else {
        moveX = nx * e.st.speed; moveY = ny * e.st.speed;
      }
    } else {
      moveX = nx * e.st.speed; moveY = ny * e.st.speed;
    }
    for (let j = 0; j < enemies.length; j++) {
      if (i === j) continue;
      const o = enemies[j];
      if (o.dead) continue;
      const sx = e.x - o.x, sy = e.y - o.y;
      const minD = e.r + o.r;
      const d2 = sx * sx + sy * sy;
      if (d2 > 0.1 && d2 < minD * minD) {
        const d = Math.sqrt(d2);
        const push = ((minD - d) / minD) * 140;
        moveX += (sx / d) * push;
        moveY += (sy / d) * push;
      }
    }
    e.kbVx *= Math.exp(-9 * dt);
    e.kbVy *= Math.exp(-9 * dt);
    const tx = clamp(e.x + (moveX + e.kbVx) * dt, e.r + 16, MAP_W - e.r - 16);
    const ty = clamp(e.y + (moveY + e.kbVy) * dt, e.r + 16, MAP_H - e.r - 16);
    const col = stageMap.resolveCircleCollision(tx, ty, e.r);
    e.x = col.x; e.y = col.y;
    const cdx = hero.x - e.x, cdy = hero.y - e.y;
    const hitR = HERO_RADIUS + e.r * 0.85;
    if (cdx * cdx + cdy * cdy <= hitR * hitR && e.contactCd <= 0) {
      e.contactCd = e.st.contactCd || 0.75;
      hurtDryaHero(e.st.dmg, e.x, e.y);
    }
  }
  for (let i = conservatoryRun.orbs.length - 1; i >= 0; i--) {
    const o = conservatoryRun.orbs[i];
    o.px = o.x; o.py = o.y;
    o.t += dt;
    o.x += o.vx * dt; o.y += o.vy * dt;
    o.rot += dt * 4.5;
    const dx = hero.x - o.x, dy = (hero.y - DRYA_H * 0.42) - o.y;
    if (dx * dx + dy * dy <= (HERO_RADIUS + o.r) * (HERO_RADIUS + o.r)) {
      hurtDryaHero(o.dmg, o.x, o.y);
      spawnDryaBurst(o.x, o.y, 8, 0.9);
      conservatoryRun.orbs.splice(i, 1);
      continue;
    }
    if (o.t >= o.life || !isWalkableAt(o.x, o.y)) {
      spawnDryaBurst(o.x, o.y, 5, 0.6);
      conservatoryRun.orbs.splice(i, 1);
    }
  }
  for (let i = conservatoryRun.afterimages.length - 1; i >= 0; i--) {
    const af = conservatoryRun.afterimages[i];
    af.t += dt;
    if (af.t >= af.life) conservatoryRun.afterimages.splice(i, 1);
  }
}
function stepConservatoryPickups(dt) {
  metaStepGold(dt);
  const mods = dryaPassiveMods();
  const pullR = 115 * META.pickupMul * (1 + mods.pickupRange) * (cvSimpBuff("magnet") ? SIMP_MAGNET_MUL : 1);
  const pullR2 = pullR * pullR;
  for (let i = conservatoryRun.gems.length - 1; i >= 0; i--) {
    const g = conservatoryRun.gems[i];
    g.age += dt;
    const dx = hero.x - g.x, dy = (hero.y - 18) - g.y;
    const d2 = dx * dx + dy * dy;
    if (d2 <= 28 * 28) {
      if (g.kind === "heal") {
        const before = hero.hp;
        hero.hp = Math.min(hero.maxHp, hero.hp + (g.heal || 4));
        dryaPopup(hero.x, hero.y - DRYA_H - 4, "+" + Math.round(hero.hp - before) + " HP", "#b8ffd0");
      } else if (conservatoryRun.xp) {
        const r = conservatoryRun.xp.collectGem(metaXp(g.xp || 1));
        for (let k = 0; k < r.levelUps.length; k++) conservatoryRun.levelQueue++;
      }
      conservatoryRun.gems.splice(i, 1);
      continue;
    }
    if (d2 <= pullR2) {
      const d = Math.sqrt(d2) || 1;
      const spd = 290 + (1 - d / pullR) * 260;
      g.x += (dx / d) * spd * dt;
      g.y += (dy / d) * spd * dt;
    }
  }
  if (conservatoryRun.levelQueue > 0 && !conservatoryRun.cards && mode === "play") openDryaLevelUp();
}
function openDryaLevelUp() {
  if (!conservatoryKit.wp) return;
  let choices = [];
  try { choices = conservatoryKit.wp.draftChoices({ count: 3, rng: E.rng }) || []; } catch (err) { choices = []; }
  if (!choices.length) {
    conservatoryRun.levelQueue = Math.max(0, conservatoryRun.levelQueue - 1);
    hero.hp = Math.min(hero.maxHp, hero.hp + 4);
    return;
  }
  conservatoryRun.cards = choices;
  luPointer.clicked = null;
  mode = "levelup";
}
function pickDryaCard(i) {
  if (!conservatoryRun.cards || !conservatoryRun.cards[i] || !conservatoryKit.wp) return false;
  const c = conservatoryRun.cards[i];
  try { conservatoryKit.wp.applyPick(c); } catch (err) { /* ignore invalid pick */ }
  const id = c.targetId || c.id;
  if (id === "sap") {
    hero.maxHp += 2;
    hero.hp = Math.min(hero.maxHp, hero.hp + 2);
  }
  if (id === "elixir" || c.kind === "fallback") hero.hp = Math.min(hero.maxHp, hero.hp + 5);
  const tierNames = (DRYA_CFG && DRYA_CFG.tierNames) || {};
  const baseId = id === "briar_cataclysm" ? "whip" : id === "worldroot_barrage" ? "seeds" : id === "queens_canopy" ? "spores" : id;
  const t = dryaWeaponTier(baseId);
  if (c.kind === "evolution") dryaBanner("EVOLVED · " + String(c.name || id).toUpperCase(), 2.2);
  else if (tierNames[id] && t > 0) dryaBanner(tierNames[id][t] + "  LV " + t, 1.8);
  else dryaBanner(String((DRYA_CARD_INFO[id] && DRYA_CARD_INFO[id].name) || c.name || id).toUpperCase(), 1.6);
  conservatoryRun.cards = null;
  conservatoryRun.levelQueue = Math.max(0, conservatoryRun.levelQueue - 1);
  luPointer.clicked = null;
  mode = "play";
  if (conservatoryRun.levelQueue > 0) openDryaLevelUp();
  return true;
}
function retryConservatoryRun() {
  enemies.length = 0;
  conservatoryKit.whips.length = 0;
  conservatoryKit.whipQueue.length = 0;
  conservatoryKit.seeds.length = 0;
  conservatoryKit.motes.length = 0;
  conservatoryRun.gems.length = 0;
  conservatoryRun.orbs.length = 0;
  conservatoryRun.afterimages.length = 0;
  conservatoryRun.popups.length = 0;
  conservatoryRun.cards = null;
  conservatoryRun.levelQueue = 0;
  conservatoryRun.kills = 0;
  conservatoryRun.ringIdx = 0;
  conservatoryRun.spawnT = 1.0;
  conservatoryRun.heroIframe = 1.0;
  conservatoryRun.heroHurtT = 0;
  combat.time = 0;
  hero.maxHp = (DRYA_CFG && DRYA_CFG.maxHp) || 20;
  hero.hp = hero.maxHp;
  hero.x = hero.px = stageMap.start.x;
  hero.y = hero.py = stageMap.start.y;
  hero.vx = 0; hero.vy = 0; hero.facing = 1; hero.moving = false;
  conservatoryRun.xp = createXp({});
  conservatoryKit.wp = DRYA_CFG && DRYA_CFG.weaponConfig ? createWeaponProgression(DRYA_CFG.weaponConfig) : null;
  if (conservatoryKit.wp) {
    const starter = (DRYA_CFG && DRYA_CFG.starterWeapon) || "whip";
    grantDryaWeapon(starter, WEAPONS_ALL_PARAM ? 3 : 1);
    if (WEAPONS_ALL_PARAM) { grantDryaWeapon("seeds", 3); grantDryaWeapon("spores", 3); }
  }
  cam.jumpTo(hero.x, hero.y - DRYA_H * 0.35);
  prevCamX = cam.x; prevCamY = cam.y;
  luPointer.clicked = null; simpPointer.clicked = null;
  resetConservatoryTraps();
  resetConservatorySimps();
  resetConservatoryEnforcers();
  resetConservatoryBoss();
  mode = "play";
  dryaBanner("THE OVERGROWN CONSERVATORY · FRESH RUN", 1.8);
  metaResetRun();
  metaApplyVitality();
  return true;
}
function dryaCardText(c) {
  const id = c.targetId || c.id;
  if (c.kind === "evolution") return "EVOLVED: " + String(c.name || id).toUpperCase();
  if (id === "whip") return c.isNew ? "NEW: OUTWARD BARBED LASH" : "LONGER THORN WHIP · LV " + (c.toLevel || (dryaWeaponLevel("whip") + 1));
  if (id === "seeds") return c.isNew ? "NEW: HOMING SEED VOLLEY" : "MORE SEED PODS · LV " + (c.toLevel || (dryaWeaponLevel("seeds") + 1));
  if (id === "spores") return c.isNew ? "NEW: ORBITING NIGHTSHADE" : "+1 BLOSSOM + WIDER RING · LV " + (c.toLevel || (dryaWeaponLevel("spores") + 1));
  if (id === "sap") return "+2 MAX HP, HEAL 2, +6% ARMOR";
  if (id === "growth") return "+18% GEM PULL";
  if (id === "vines") return "+8% MOVE SPEED";
  if (id === "venom") return "+12% NATURE MIGHT";
  if (id === "ward") return "+0.25S WARD AFTER EACH HIT";
  if (id === "barbs") return "+1 SEED PIERCE, +12% KNOCKBACK";
  if (id === "pollen") return "+8% ATTACK HASTE";
  if (id === "bloom") return "+10% WEAPON AREA";
  if (id === "elixir" || c.kind === "fallback") return "INSTANT HEAL +5 HP";
  return String(c.description || c.name || "");
}
function drawConservatoryGems(vx, vy) {
  for (let i = 0; i < conservatoryRun.gems.length; i++) {
    const g = conservatoryRun.gems[i];
    if (!inView(g.x - 24, g.y - 36, g.x + 24, g.y + 16, vx, vy, 30)) continue;
    const img = IMG[g.sprite];
    if (!img) continue;
    const bob = Math.sin(combat.time * 5 + g.x * 0.05) * 3;
    const h = g.kind === "heal" ? 28 : 22;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const w = h * (iw / ih);
    if (IMG.shadow) drawDecal(ctx, IMG.shadow, Math.round(g.x), Math.round(g.y) + 4, 18, 8, 0.38);
    drawSprite(ctx, img, g.x, g.y - h * 0.5 + bob, { w, h });
  }
}
function drawConservatoryAfterimages(vx, vy) {
  for (let i = 0; i < conservatoryRun.afterimages.length; i++) {
    const af = conservatoryRun.afterimages[i];
    if (!inView(af.x - 60, af.y - af.h - 20, af.x + 60, af.y + 20, vx, vy, 40)) continue;
    const img = IMG[af.sprite];
    if (!img) continue;
    const alpha = clamp(1 - af.t / af.life, 0, 1) * 0.38;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const w = af.h * (iw / ih);
    drawSprite(ctx, img, af.x, af.y - af.h * 0.5, { w, h: af.h, flipX: af.facing < 0, alpha });
  }
}
function drawConservatoryEnemy(e, a) {
  const ex = lerp(e.px, e.x, a), ey = lerp(e.py, e.y, a);
  const img = IMG[e.info.sprite];
  if (!img) return;
  const sw = Math.max(30, e.r * 2.2);
  if (IMG.shadow) drawDecal(ctx, IMG.shadow, Math.round(ex), Math.round(ey) + 3, sw, Math.round(sw * 0.42), 0.52);
  const hop = e.info.hop ? Math.abs(Math.sin(e.hopPhase)) * e.info.hop.height : 0;
  const recoilLift = e.hurtT > 0 ? Math.sin((e.hurtT / 0.14) * Math.PI) * 5 : 0;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const h = e.info.h;
  const w = h * (iw / ih);
  const tossLift = e.role === "gorgon_viper" ? (e.tossZ || 0) : 0;
  if (e.role === "final" && e.mesh) {
    resetMesh(e.mesh);
    const breathPhase = combat.time * (e.gorgonPhase >= 2 ? 3.2 : 2.1) + (e.phase || 0);
    applyJellyBounce(e.mesh, { amplitude: 0.018, phase: breathPhase, anchorY: 1 });
    applyBendSway(e.mesh, { amplitude: e.gorgonPhase >= 2 ? 0.038 : 0.024, phase: combat.time * 1.9 + (e.phase || 0), anchorY: 1 });
    withTransform(ctx, ex, ey - hop, 0, e.facing < 0 ? -1 : 1, 1, () => {
      drawDeformedSprite(ctx, img, e.mesh, { x: -w / 2, y: -h, w, h }, { uvInsetPx: 1, clampUV: true });
    });
  } else {
    drawSprite(ctx, img, ex, ey - h * 0.5 - hop - recoilLift - tossLift, { w, h, flipX: e.facing < 0 });
  }
  if (e.enforcer && CV_ENF_CFG) { drawConservatoryEnforcerOverlay(e, a); return; }
  if (e.role === "final") {
    drawBar(ctx, ex - 42, ey - h - 16, 84, 7, e.hp / e.maxHp, { bg: "rgba(4, 16, 10, 0.85)", fill: "#46d87d" });
    nameTag(ctx, ex, ey - h - 28, cvBossStaggered(e) ? "EXPOSED" : "ARMORED", cvBossStaggered(e) ? "#ffb13c" : "#d8ffe0", { font: "bold 11px Georgia, serif" });
    return;
  }
  if (e.hp < e.maxHp) {
    const bw = Math.min(54, Math.max(28, e.r * 1.9));
    drawBar(ctx, ex - bw * 0.5, ey - h - 10, bw, 4, e.hp / e.maxHp, { bg: "rgba(4, 16, 10, 0.85)", fill: "#7dffb0" });
  }
}
function drawConservatoryOrbs(a, vx, vy) {
  const img = IMG.fxSporeBlossom;
  for (let i = 0; i < conservatoryRun.orbs.length; i++) {
    const o = conservatoryRun.orbs[i];
    const ox = lerp(o.px, o.x, a), oy = lerp(o.py, o.y, a);
    if (!inView(ox - 30, oy - 30, ox + 30, oy + 30, vx, vy, 20)) continue;
    if (!img) continue;
    const h = 26;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    drawSprite(ctx, img, ox, oy, { w: h * (iw / ih), h, rotation: o.rot });
  }
}
function drawConservatoryTelegraphs(vx, vy) {
  const p = DRYA_PAL;
  const fill = p.telegraphFill || "rgba(90, 210, 110, 0.22)";
  const border = p.telegraphBorder || "#9be86a";
  const warn = p.telegraphWarn || "#e8c36a";
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.dead || e.state !== "windup") continue;
    if (!inView(e.x - 260, e.y - 260, e.x + 260, e.y + 260, vx, vy, 60)) continue;
    if (e.role === "bruiser") {
      const u = clamp(e.stateT / e.st.slamWindup, 0, 1);
      const R = e.st.slamRadius;
      drawEllipseStroke(ctx, e.x, e.y - 4, R, R * 0.62, { color: border, width: 2.2, alpha: 0.85 });
      drawEllipseStroke(ctx, e.x, e.y - 4, R * u, R * 0.62 * u, { color: warn, width: 3.0, alpha: 0.92 });
    } else if (e.role === "dasher") {
      const u = clamp(e.stateT / e.st.dashWindup, 0, 1);
      const len = e.st.dashLen || 235;
      const w = e.st.dashWidth || 34;
      const ang = Math.atan2(e.dashDy, e.dashDx);
      withTransform(ctx, e.dashX0, e.dashY0 - 8, ang, 1, 1, () => {
        drawRect(ctx, 0, -w * 0.5, len, w, fill, 0.55 + u * 0.35);
        drawRect(ctx, 0, -w * 0.24, len * u, w * 0.48, warn, 0.35);
        drawStrokeRect(ctx, 0, -w * 0.5, len, w, { color: border, width: 1.8 });
      });
    } else if (e.role === "ranged") {
      const u = clamp(e.stateT / e.st.castWindup, 0, 1);
      const r = 16 + (1 - u) * 20;
      drawEllipseStroke(ctx, e.x, e.y - e.info.h * 0.46, r, r, { color: warn, width: 2, alpha: 0.78 });
    }
  }
}
function drawDryaLevelUpCards() {
  const p = DRYA_PAL;
  const xs = conservatoryRun.xp ? conservatoryRun.xp.snapshot() : { level: 1 };
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(2, 10, 6, 0.62)");
  nameTag(ctx, VIEW_W / 2, 72, "LEVEL " + xs.level + "  -  CHOOSE A BRIAR UPGRADE", "#e8c36a", { font: "bold 24px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 96, "PRESS 1 / 2 / 3 OR CLICK A CARD", "#b8e8c4", { font: "12px Georgia, serif" });
  const port = LU_PORT;
  drawRect(ctx, port.x, port.y, port.w, port.h, p.cardBg || "rgba(4, 16, 10, 0.96)");
  drawStrokeRect(ctx, port.x, port.y, port.w, port.h, { color: p.cardBorder || "#b8923e", width: 2 });
  drawStrokeRect(ctx, port.x + 4, port.y + 4, port.w - 8, port.h - 8, { color: "rgba(155, 232, 106, 0.45)", width: 1 });
  const vArt = IMG.waifuDrya;
  const aw = 162, ah = Math.round(aw * WAIFU_LAYOUT_ASPECT);
  const ax = port.x + (port.w - aw) / 2, ay = port.y + 8;
  drawRect(ctx, ax, ay, aw, ah, "#04100a");
  if (vArt) {
    const wf = waifuStripFrame(vArt);
    drawSpriteFrame(ctx, vArt, cardAnimFrame(), wf.fw, wf.fh, ax + aw / 2, ay + ah / 2, { w: aw, h: ah });
  }
  drawStrokeRect(ctx, ax - 1, ay - 1, aw + 2, ah + 2, { color: "#9be86a", width: 2 });
  nameTag(ctx, port.x + port.w / 2, port.y + 252, "DRYA", "#ecfff2", { font: "bold 15px Georgia, serif" });
  nameTag(ctx, port.x + port.w / 2, port.y + 276, "LEVEL " + xs.level, "#9be86a", { font: "11px Georgia, serif" });

  const cards = conservatoryRun.cards || [];
  const ptr = levelUpPointer();
  const frame = cardAnimFrame();
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const r = levelCardRect(i), x = r.x, y = r.y, cw = r.w, ch = r.h;
    const isEvo = c.kind === "evolution";
    const hover = ptr.active && ptr.x >= x && ptr.x <= x + cw && ptr.y >= y && ptr.y <= y + ch;
    drawRect(ctx, x, y, cw, ch, isEvo ? (p.cardEvoBg || "rgba(8, 32, 18, 0.97)") : (p.cardBg || "rgba(4, 16, 10, 0.96)"));
    drawStrokeRect(ctx, x, y, cw, ch, { color: isEvo ? (p.cardEvoBorder || "#9be86a") : (hover ? (p.cardHover || "#e8c36a") : (p.cardBorder || "#b8923e")), width: isEvo ? 3 : 2 });
    const id = c.targetId || c.id;
    const info = DRYA_CARD_INFO[id] || { name: String(c.name || id).toUpperCase(), icon: "fxThornWhip" };
    const art = IMG[DRYA_CARD_ART[id]] || (c.kind === "fallback" ? IMG.cardElixir : null);
    const caw = cw - 16, cah = Math.round(caw * CARD_LAYOUT_ASPECT);
    const cax = x + 8, cay = y + 8;
    drawRect(ctx, cax, cay, caw, cah, "#04100a");
    if (art) {
      const cf = cardStripFrame(art);
      drawSpriteFrame(ctx, art, frame, cf.fw, cf.fh, cax + caw / 2, cay + cah / 2, { w: caw, h: cah });
    }
    drawStrokeRect(ctx, cax - 1, cay - 1, caw + 2, cah + 2, { color: isEvo ? "#9be86a" : (hover ? "#f0d890" : "#c9a24a"), width: 2 });
    drawRect(ctx, x + 12, y + 12, 26, 22, "#12351f");
    drawStrokeRect(ctx, x + 12, y + 12, 26, 22, { color: "#e8c36a", width: 1.5 });
    nameTag(ctx, x + 25, y + 23, String(i + 1), "#ecfff2", { font: "bold 13px Georgia, serif" });
    if (isEvo) {
      drawRect(ctx, x + cw - 132, y + 12, 120, 22, "#1a4a28");
      drawStrokeRect(ctx, x + cw - 132, y + 12, 120, 22, { color: "#d8ffd0", width: 1.5 });
      nameTag(ctx, x + cw - 72, y + 23, "EVOLUTION READY!", "#ecfff2", { font: "bold 10px Georgia, serif" });
    }
    nameTag(ctx, x + cw / 2, y + 206, info.name, "#ecfff2", { font: "bold 15px Georgia, serif" });
    drawRect(ctx, x + 16, y + 222, cw - 32, 1, "rgba(201, 162, 74, 0.55)");
    nameTag(ctx, x + cw / 2, y + 246, dryaCardText(c), "#b8e8c4", { font: "11px Georgia, serif" });
    nameTag(ctx, x + cw / 2, y + 288, "PRESS " + (i + 1), "#9be86a", { font: "bold 12px Georgia, serif" });
  }
}
function drawDryaDeathChoice() {
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(2, 8, 4, 0.72)");
  nameTag(ctx, VIEW_W / 2, 186, "THE BRIAR QUEEN FALLS", "#e8c36a", { font: "bold 28px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 226, "TIME " + fmtRunTime(combat.time) + "    KILLS " + conservatoryRun.kills + "    GOLD " + metaSummaryGold() + "    BEST " + fmtRunTime(metaSummaryBest()), "#d8f2ff", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 254, "PRESS 1 / R TO RETRY   ·   3 FOR STAGE SELECT", "#b8e8c4", { font: "13px Georgia, serif" });
  const ptr = levelUpPointer();
  const rb = { x: VIEW_W / 2 - 120, y: 280, w: 240, h: 46 };
  const rhov = ptr.active && ptInRect(ptr.x, ptr.y, rb);
  drawRect(ctx, rb.x, rb.y, rb.w, rb.h, rhov ? "#124228" : "rgba(4, 16, 10, 0.94)");
  drawStrokeRect(ctx, rb.x, rb.y, rb.w, rb.h, { color: rhov ? "#ecfff2" : "#b8923e", width: 2 });
  nameTag(ctx, rb.x + rb.w / 2, rb.y + rb.h / 2 + 1, "RETRY RUN", "#ecfff2", { font: "bold 16px Georgia, serif" });
  const mb = gameOverMenuButtonRect("conservatory");
  const mhov = ptr.active && ptInRect(ptr.x, ptr.y, mb);
  drawRect(ctx, mb.x, mb.y, mb.w, mb.h, mhov ? "#124228" : "rgba(4, 16, 10, 0.94)");
  drawStrokeRect(ctx, mb.x, mb.y, mb.w, mb.h, { color: mhov ? "#ecfff2" : "#9be86a", width: 1.8 });
  nameTag(ctx, mb.x + mb.w / 2, mb.y + mb.h / 2 + 1, "STAGE SELECT  [3]", "#c8f0d4", { font: "bold 13px Georgia, serif" });
}

// ======================= Stage Select Menu (bare URL, no ?stage=) =======================
function stepStageSelect() {
  trackLevelUpPointer();
  if (mode === "shop") { stepMetaShop(); return; }
  if (mode !== "select") return;
  if (input.pressed("shop")) { metaOpenShop(); return; }
  if (input.pressed("pick1")) { navigateToStage("nave"); return; }
  if (input.pressed("pick2")) { navigateToStage("cloister"); return; }
  if (input.pressed("pick3")) { navigateToStage("conservatory"); return; }
  if (input.pressed("left")) selectCursor = (selectCursor + STAGE_SELECT_CARDS.length - 1) % STAGE_SELECT_CARDS.length;
  if (input.pressed("right")) selectCursor = (selectCursor + 1) % STAGE_SELECT_CARDS.length;
  if (input.pressed("confirm")) { navigateToStage(STAGE_SELECT_CARDS[selectCursor].id); return; }
  if (selectPointer.clicked) {
    const c = selectPointer.clicked; selectPointer.clicked = null;
    if (ptInRect(c.x, c.y, META_SELECT_BTN)) { metaOpenShop(); return; }
    const hit = stageSelectCardAt(c.x, c.y);
    if (hit >= 0) { selectCursor = hit; navigateToStage(STAGE_SELECT_CARDS[hit].id); return; }
  }
}
function renderStageSelect() {
  if (!hdSized) applyHdScale(true);
  cardRenderCount++;
  clearFrame(ctx, "#090306");
  withTransform(ctx, 0, 0, 0, HD, HD, () => {
    // Gothic obsidian backdrop & ornate gold outer frame
    drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "#090306");
    drawStrokeRect(ctx, 10, 10, VIEW_W - 20, VIEW_H - 20, { color: "#8a6a2e", width: 2 });
    drawStrokeRect(ctx, 15, 15, VIEW_W - 30, VIEW_H - 30, { color: "rgba(201, 162, 74, 0.35)", width: 1 });

    // Header
    nameTag(ctx, VIEW_W / 2, 42, "BOOBA SURVIVORS", "#f2d49b", { font: "bold 30px Georgia, serif" });
    nameTag(ctx, VIEW_W / 2, 68, "SELECT YOUR STAGE", "#c9a24a", { font: "bold 13px Georgia, serif" });
    const cleared = getClearedStages();
    const cCount = STAGE_ORDER.filter((id) => cleared[id]).length;
    const progText = cCount === 3 ? "★  ALL 3 STAGES CONQUERED  ★" : (cCount + " / 3 STAGES CLEARED");
    nameTag(ctx, VIEW_W / 2, 90, progText, cCount === 3 ? "#ffd166" : "#d8bfa0", { font: "bold 11px Georgia, serif" });

    // 3 Stage Cards side by side
    const ptr = levelUpPointer();
    const hoverIdx = ptr.active ? stageSelectCardAt(ptr.x, ptr.y) : -1;
    const activeIdx = hoverIdx >= 0 ? hoverIdx : selectCursor;
    const frame = cardAnimFrame();
    for (let i = 0; i < STAGE_SELECT_CARDS.length; i++) {
      const sc = STAGE_SELECT_CARDS[i];
      const pal = sc.pal;
      const r = stageSelectCardRect(i);
      const isSel = i === activeIdx;
      const isClr = !!cleared[sc.id];
      drawRect(ctx, r.x, r.y, r.w, r.h, isSel ? pal.bgHover : pal.bg);
      drawStrokeRect(ctx, r.x, r.y, r.w, r.h, { color: isSel ? "#ffd166" : pal.border, width: isSel ? 3 : 2 });
      drawStrokeRect(ctx, r.x + 5, r.y + 5, r.w - 10, r.h - 10, { color: pal.inner, width: 1.2 });

      // Top bar: Stage numeral + optional CLEARED badge
      nameTag(ctx, isClr ? r.x + 62 : r.x + r.w / 2, r.y + 23, "STAGE " + sc.roman, pal.title, { font: "bold 12px Georgia, serif" });
      if (isClr) {
        const bx = r.x + r.w - 98, by = r.y + 12, bw = 86, bh = 21;
        drawRect(ctx, bx, by, bw, bh, "rgba(62, 42, 8, 0.92)");
        drawStrokeRect(ctx, bx, by, bw, bh, { color: "#ffd166", width: 1.2 });
        nameTag(ctx, bx + bw / 2, by + bh / 2 + 1, "★ CLEARED", "#ffd166", { font: "bold 10px Georgia, serif" });
      }

      // Animated heroine portrait (3:4 aspect, 12-frame bouncy strip)
      const aw = 162, ah = Math.round(aw * WAIFU_LAYOUT_ASPECT); // 162x216
      const ax = r.x + (r.w - aw) / 2, ay = r.y + 40;
      drawRect(ctx, ax, ay, aw, ah, "#080408");
      const art = IMG[sc.portraitKey];
      if (art) {
        const wf = waifuStripFrame(art);
        drawSpriteFrame(ctx, art, frame, wf.fw, wf.fh, ax + aw / 2, ay + ah / 2, { w: aw, h: ah });
      }
      drawStrokeRect(ctx, ax - 1, ay - 1, aw + 2, ah + 2, { color: isSel ? "#ffd166" : pal.border, width: 2 });

      // Heroine name, Stage title, Boss subtitle
      nameTag(ctx, r.x + r.w / 2, r.y + 275, sc.heroine, pal.hero, { font: "bold 17px Georgia, serif" });
      nameTag(ctx, r.x + r.w / 2, r.y + 298, sc.title, pal.title, { font: "bold 12px Georgia, serif" });
      nameTag(ctx, r.x + r.w / 2, r.y + 317, "Boss: " + sc.bossName, pal.sub, { font: "11px Georgia, serif" });

      // Play CTA pill
      const pw = 196, ph = 28, px = r.x + (r.w - pw) / 2, py = r.y + 332;
      drawRect(ctx, px, py, pw, ph, isSel ? pal.btnHover : pal.btnBg);
      drawStrokeRect(ctx, px, py, pw, ph, { color: isSel ? "#ffd166" : pal.btnBorder, width: isSel ? 2 : 1.4 });
      nameTag(ctx, px + pw / 2, py + ph / 2 + 1, "PLAY STAGE " + sc.roman + "  [" + sc.stageNum + "]", isSel ? "#fff0b8" : pal.btnText, { font: "bold 11px Georgia, serif" });
    }

    // Permanent upgrades entry (top-right) and banked gold (top-left)
    const ub = META_SELECT_BTN;
    const uHov = ptr.active && ptInRect(ptr.x, ptr.y, ub);
    drawRect(ctx, ub.x, ub.y, ub.w, ub.h, uHov ? "#4a0e1e" : "#2b0712");
    drawStrokeRect(ctx, ub.x, ub.y, ub.w, ub.h, { color: uHov ? "#ffe27a" : "#c9a24a", width: 1.8 });
    if (IMG.goldCoin) { const ci = IMG.goldCoin; const iw = ci.naturalWidth || ci.width, ih = ci.naturalHeight || ci.height; drawSprite(ctx, ci, ub.x + 20, ub.y + ub.h / 2, { h: 24, w: 24 * (iw / ih) }); }
    nameTag(ctx, ub.x + 38, ub.y + ub.h / 2 + 1, "UPGRADES  [U]", "#ffe27a", { font: "bold 14px Georgia, serif", align: "left" });
    drawRect(ctx, 30, 28, 150, 40, "rgba(22, 8, 12, 0.92)");
    drawStrokeRect(ctx, 30, 28, 150, 40, { color: "#c9a24a", width: 1.6 });
    if (IMG.goldCoin) { const ci = IMG.goldCoin; const iw = ci.naturalWidth || ci.width, ih = ci.naturalHeight || ci.height; drawSprite(ctx, ci, 50, 48, { h: 24, w: 24 * (iw / ih) }); }
    nameTag(ctx, 68, 49, "GOLD " + metaReadGold(), "#ffd166", { font: "bold 14px Georgia, serif", align: "left" });

    // Footer controls hint
    nameTag(ctx, VIEW_W / 2, 509, "CLICK A STAGE   ·   PRESS 1 / 2 / 3   ·   ARROWS + ENTER TO PLAY", "#d8bfa0", { font: "12px Georgia, serif" });
  });
  stats.frames++;
}


// ======================= Pause Menu (2026-12-28) =======================
// Escape / P (or the HUD [P] PAUSE hint) pauses active gameplay only (mode "play"). While mode === "pause" every stage's
// step returns right after handling the menu input, so the timer, enemies, spawns, projectiles, hazards and damage stay frozen.
// RESUME returns to the exact same state; RESTART STAGE uses the stage's own fresh-run retry; STAGE SELECT goes back to the menu.
const pauseMenu = { sel: 0, hover: -1, downTarget: null, openedAtTick: 0 };
const PAUSE_HUD_BTN = Object.freeze({ x: 690, y: 506, w: 104, h: 26 });
const PAUSE_PANEL = Object.freeze({ x: 60, y: 18, w: 840, h: 480 });
const PAUSE_ITEMS = Object.freeze([
  Object.freeze({ id: "resume", label: "RESUME" }),
  Object.freeze({ id: "restart", label: "RESTART STAGE" }),
  Object.freeze({ id: "select", label: "STAGE SELECT" }),
]);
function pauseButtonRect(i) { return { x: 96 + i * 262, y: 428, w: 244, h: 42 }; }
function pauseStageCard() { return STAGE_SELECT_CARDS.find((c) => c.id === STAGE.id) || STAGE_SELECT_CARDS[0]; }
function pauseLevel() {
  if (IS_CLOISTER) return cloister.xp ? cloister.xp.snapshot().level : 1;
  if (IS_CONSERVATORY) return conservatoryRun.xp ? conservatoryRun.xp.snapshot().level : 1;
  return xpSys.snapshot().level;
}
function pauseKills() { return IS_CLOISTER ? cloister.kills : IS_CONSERVATORY ? conservatoryRun.kills : combat.kills; }
function pauseTimeText(t) { const s = Math.max(0, Math.floor(t)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
function pauseWeapons() {
  const out = [];
  if (IS_CLOISTER) {
    const order = (VESPERA_CFG && VESPERA_CFG.weaponOrder) || ["lance", "ring", "nova"];
    const names = (VESPERA_CFG && VESPERA_CFG.tierNames) || {};
    for (const id of order) {
      const lv = cloisterWeaponLevel(id), tier = cloisterWeaponTier(id), evolved = cloisterWeaponEvolved(id);
      out.push({ id, name: (names[id] && names[id][lv > 0 ? tier : 1]) || id.toUpperCase(), level: lv, evolved, owned: lv > 0 });
    }
    const passNames = { might: "ABSOLUTE ZERO", haste: "WINTER'S VEIL", magnet: "MIRROR RESONANCE", heart: "GLACIAL PLATE", ward: "CRYO WARD", permafrost: "PERMAFROST SIGIL" };
    if (cloister.wp) for (const id of Object.keys(passNames)) { const lv = cloister.wp.getPassiveLevel(id) || 0; if (lv > 0) out.push({ id, name: passNames[id], level: lv, evolved: false, owned: true, passive: true }); }
  } else if (IS_CONSERVATORY) {
    const order = (DRYA_CFG && DRYA_CFG.weaponOrder) || ["whip", "seeds", "spores"];
    const names = (DRYA_CFG && DRYA_CFG.tierNames) || {};
    for (const id of order) {
      const lv = dryaWeaponLevel(id), tier = dryaWeaponTier(id), evolved = dryaWeaponEvolved(id);
      out.push({ id, name: (names[id] && names[id][lv > 0 ? tier : 1]) || id.toUpperCase(), level: lv, evolved, owned: lv > 0 });
    }
    const passNames = { sap: "LIVING SAP", growth: "WILD GROWTH", vines: "WINDRUNNER VINES", venom: "NIGHTSHADE VENOM", ward: "BRIAR WARD", barbs: "BARBED BRIARS", pollen: "GOLDEN POLLEN", bloom: "BLOOM CANOPY" };
    if (conservatoryKit.wp) for (const id of Object.keys(passNames)) { const lv = conservatoryKit.wp.getPassiveLevel(id) || 0; if (lv > 0) out.push({ id, name: passNames[id], level: lv, evolved: false, owned: true, passive: true }); }
  } else {
    for (const id of ["cleave", "sigil", "bolt"]) {
      const t = tierOf(id);
      out.push({ id, name: TIER_NAMES[id][t > 0 ? t : 1], level: t > 0 ? wp.getWeaponLevel(id) : 0, evolved: t >= 6, owned: t > 0 });
    }
  }
  return out;
}
function pauseSummary() {
  const card = pauseStageCard();
  const ranks = metaReadUpgrades();
  return {
    stage: card.title, heroine: card.heroine, stageId: STAGE.id,
    level: pauseLevel(), time: +combat.time.toFixed(2), timeText: pauseTimeText(combat.time), kills: pauseKills(),
    runGold: meta.runGold, bankGold: metaReadGold(),
    weapons: pauseWeapons(),
    upgrades: { vitality: ranks.vitality, might: ranks.might, swift: ranks.swift, magnet: ranks.magnet, wisdom: ranks.wisdom },
  };
}
function pauseStateSnapshot() {
  const buttons = {};
  PAUSE_ITEMS.forEach((it, i) => { buttons[it.id] = pauseButtonRect(i); });
  return {
    mode, paused: mode === "pause", available: !STAGE_SELECT_MODE, selected: pauseMenu.sel,
    time: +combat.time.toFixed(2), summary: STAGE_SELECT_MODE ? null : pauseSummary(), buttons,
    hudButton: { ...PAUSE_HUD_BTN }, panel: { ...PAUSE_PANEL },
  };
}
function pauseOpen() {
  if (STAGE_SELECT_MODE || mode !== "play") return false;
  mode = "pause";
  pauseMenu.sel = 0; pauseMenu.hover = -1; pauseMenu.downTarget = null; pauseMenu.openedAtTick = tick;
  luPointer.clicked = null;
  return true;
}
function pauseResume() { if (mode !== "pause") return false; mode = "play"; pauseMenu.downTarget = null; luPointer.clicked = null; return true; }
function pauseRestart() {
  pauseMenu.downTarget = null; pauseMenu.sel = 0;
  mode = "play";
  if (IS_CLOISTER) retryCloisterRun();
  else if (IS_CONSERVATORY) retryConservatoryRun();
  else retryRun();
  mode = "play";
  return true;
}
function pauseActivate(i) {
  const it = PAUSE_ITEMS[i];
  if (!it) return;
  if (it.id === "resume") pauseResume();
  else if (it.id === "restart") pauseRestart();
  else if (it.id === "select") navigateToStageSelect();
}
function pauseTargetAt(x, y) {
  for (let i = 0; i < PAUSE_ITEMS.length; i++) if (ptInRect(x, y, pauseButtonRect(i))) return "btn" + i;
  if (ptInRect(x, y, PAUSE_HUD_BTN)) return "hud";
  return null;
}
// Called once per logic tick on each stage, after the pointer trackers. Returns true when the simulation must not advance.
function stepPauseMenu() {
  if (STAGE_SELECT_MODE) return false;
  const p = levelUpPointer();
  if (p.justDown) pauseMenu.downTarget = (mode === "pause" || mode === "play") ? pauseTargetAt(p.x, p.y) : null;
  let released = null;
  if (p.justUp) { const t = pauseMenu.downTarget; pauseMenu.downTarget = null; if (t && t === pauseTargetAt(p.x, p.y)) released = t; }
  if (mode === "pause") {
    if (input.pressed("pause")) { pauseResume(); return true; }
    if (input.pressed("up")) pauseMenu.sel = (pauseMenu.sel + PAUSE_ITEMS.length - 1) % PAUSE_ITEMS.length;
    if (input.pressed("down")) pauseMenu.sel = (pauseMenu.sel + 1) % PAUSE_ITEMS.length;
    if (p.active) {
      pauseMenu.hover = -1;
      for (let i = 0; i < PAUSE_ITEMS.length; i++) if (ptInRect(p.x, p.y, pauseButtonRect(i))) pauseMenu.hover = i;
    } else pauseMenu.hover = -1;
    if (released && released.startsWith("btn")) { const i = Number(released.slice(3)); pauseMenu.sel = i; pauseActivate(i); return true; }
    if (released === "hud") { pauseResume(); return true; }
    if (input.pressed("confirm")) { pauseActivate(pauseMenu.sel); return true; }
    return true;
  }
  if (mode === "play") {
    if (released === "hud") { pauseOpen(); return true; }
    if (input.pressed("pause")) { pauseOpen(); return true; }
  }
  return false;
}
function drawPauseHudButton() {
  if (STAGE_SELECT_MODE || mode !== "play") return;
  const b = PAUSE_HUD_BTN;
  const p = levelUpPointer();
  const hov = p.active && ptInRect(p.x, p.y, b);
  drawRect(ctx, b.x, b.y, b.w, b.h, "rgba(12, 4, 8, 0.78)");
  drawStrokeRect(ctx, b.x, b.y, b.w, b.h, { color: hov ? "#e8c36a" : "#8a6a2e", width: 1.5 });
  // pause glyph: two gold bars
  drawRect(ctx, b.x + 12, b.y + 7, 3.5, 12, "#e8c36a");
  drawRect(ctx, b.x + 18.5, b.y + 7, 3.5, 12, "#e8c36a");
  nameTag(ctx, b.x + 30, b.y + b.h / 2 + 1, "[P] PAUSE", "#e8c36a", { font: "bold 12px Georgia, serif", align: "left" });
}
function drawPauseMenu() {
  if (mode !== "pause") return;
  const P = PAUSE_PANEL;
  const sm = pauseSummary();
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(4, 2, 4, 0.70)");
  drawRect(ctx, P.x, P.y, P.w, P.h, "rgba(12, 6, 10, 0.97)");
  drawStrokeRect(ctx, P.x, P.y, P.w, P.h, { color: "#c9a24a", width: 2.2 });
  drawStrokeRect(ctx, P.x + 5, P.y + 5, P.w - 10, P.h - 10, { color: "rgba(201, 162, 74, 0.38)", width: 1 });
  nameTag(ctx, VIEW_W / 2, 50, "PAUSED", "#ffe27a", { font: "bold 30px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, 80, sm.stage + "   ·   " + sm.heroine, "#f2d49b", { font: "bold 15px Georgia, serif" });
  drawRect(ctx, P.x + 30, 96, P.w - 60, 1.5, "rgba(201, 162, 74, 0.55)");
  // Three columns: run stats | weapons | permanent upgrades
  const cols = [84, 356, 628];
  const colW = 248;
  const heads = ["RUN STATS", "WEAPONS & EVOLUTIONS", "PERMANENT UPGRADES"];
  for (let c = 0; c < 3; c++) {
    drawRect(ctx, cols[c], 108, colW, 304, "rgba(20, 8, 13, 0.92)");
    drawStrokeRect(ctx, cols[c], 108, colW, 304, { color: "#8a6a2e", width: 1.3 });
    nameTag(ctx, cols[c] + colW / 2, 126, heads[c], "#c9a24a", { font: "bold 13px Georgia, serif" });
    drawRect(ctx, cols[c] + 14, 140, colW - 28, 1, "rgba(201, 162, 74, 0.4)");
  }
  const statRows = [
    ["STAGE", sm.stage.replace(/^THE /, "")],
    ["HEROINE", sm.heroine],
    ["LEVEL", String(sm.level)],
    ["TIME", sm.timeText],
    ["KILLS", String(sm.kills)],
    ["GOLD (RUN)", String(sm.runGold)],
    ["GOLD (TOTAL)", String(sm.bankGold)],
  ];
  statRows.forEach((r, i) => {
    const y = 164 + i * 34;
    nameTag(ctx, cols[0] + 16, y, r[0], "#d8bfa0", { font: "bold 12px Georgia, serif", align: "left" });
    // Long stage names (OVERGROWN CONSERVATORY) use a smaller face so they never run into the STAGE label.
    const vf = r[0] === "STAGE" && r[1].length > 14 ? "bold 11px Georgia, serif" : "bold 13px Georgia, serif";
    nameTag(ctx, cols[0] + colW - 16, y, r[1], "#ffe27a", { font: vf, align: "right" });
  });
  const ws = sm.weapons.slice(0, 9);
  ws.forEach((w, i) => {
    const y = 160 + i * 28;
    const x0 = cols[1];
    if (!w.owned) {
      nameTag(ctx, x0 + 16, y, w.name, "#7a6a58", { font: "bold 12px Georgia, serif", align: "left" });
      nameTag(ctx, x0 + colW - 16, y, "LOCKED", "#6a5a4a", { font: "bold 11px Georgia, serif", align: "right" });
      return;
    }
    nameTag(ctx, x0 + 16, y, w.name, w.passive ? "#d8bfa0" : "#f2d49b", { font: "bold 12px Georgia, serif", align: "left" });
    nameTag(ctx, x0 + colW - 16, y, w.evolved ? "EVOLVED" : "LV " + w.level, w.evolved ? "#ff9fbe" : "#ffe27a", { font: "bold 12px Georgia, serif", align: "right" });
  });
  META_UPGRADES.forEach((u, i) => {
    const y = 168 + i * 46;
    const x0 = cols[2];
    const rank = sm.upgrades[u.id] || 0;
    const icon = IMG[u.icon];
    drawRect(ctx, x0 + 12, y - 16, 32, 32, "#080408");
    if (icon) {
      const iw = icon.naturalWidth || icon.width, ih = icon.naturalHeight || icon.height;
      const sc = Math.min(28 / iw, 28 / ih);
      drawSprite(ctx, icon, x0 + 28, y, { w: iw * sc, h: ih * sc });
    }
    drawStrokeRect(ctx, x0 + 12, y - 16, 32, 32, { color: "#8a6a2e", width: 1 });
    nameTag(ctx, x0 + 54, y - 7, u.name, rank > 0 ? "#ffe27a" : "#b8a488", { font: "bold 13px Georgia, serif", align: "left" });
    nameTag(ctx, x0 + colW - 16, y - 7, "RANK " + rank + " / " + u.costs.length, rank > 0 ? "#ffe27a" : "#9a8a70", { font: "bold 11px Georgia, serif", align: "right" });
    nameTag(ctx, x0 + 54, y + 9, rank > 0 ? "NOW " + u.desc(rank) : "NO BONUS", rank > 0 ? "#f2d49b" : "#7a6a58", { font: "11px Georgia, serif", align: "left" });
  });
  const ptr = levelUpPointer();
  for (let i = 0; i < PAUSE_ITEMS.length; i++) {
    const r = pauseButtonRect(i);
    const sel = i === pauseMenu.sel;
    const hov = ptr.active && ptInRect(ptr.x, ptr.y, r);
    drawRect(ctx, r.x, r.y, r.w, r.h, sel || hov ? "#4a0e1e" : "#2b0712");
    drawStrokeRect(ctx, r.x, r.y, r.w, r.h, { color: sel ? "#ffe27a" : hov ? "#e8c36a" : "#c9a24a", width: sel ? 2.4 : 1.6 });
    if (sel) drawStrokeRect(ctx, r.x + 3, r.y + 3, r.w - 6, r.h - 6, { color: "rgba(255, 226, 122, 0.45)", width: 1 });
    nameTag(ctx, r.x + r.w / 2, r.y + r.h / 2 + 1, PAUSE_ITEMS[i].label, sel || hov ? "#fff0b8" : "#ffe27a", { font: "bold 16px Georgia, serif" });
  }
  nameTag(ctx, VIEW_W / 2, 484, "UP / DOWN OR W / S TO CHOOSE   ·   ENTER / SPACE TO SELECT   ·   ESC / P TO RESUME", "#d8bfa0", { font: "11px Georgia, serif" });
}

// ======================= Boot =======================
if (STAGE_SELECT_MODE) {
  loadAssets(STAGE_SELECT_ART).then((imgs) => {
    IMG = imgs;
    applyHdScale(true);
    hdDirty = false;
    selectCursor = defaultSelectIndex();
    mode = "select";
    loop.on("input", () => { input.step(); });
    loop.on("logic", () => { stepStageSelect(); });
    loop.on("render", () => { if (mode === "shop") drawMetaShop(); else renderStageSelect(); });
    loop.start();
  }).catch((err) => { mode = "error"; console.error("[booba survivors] stage select fatal:", err); });
} else loadAssets(ART).then((imgs) => {
  IMG = imgs;
  if (IS_CLOISTER) { bootCloister(); return; }
  if (IS_CONSERVATORY) { bootConservatory(); return; }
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
  metaApplyVitality();
  spawnEnforcerPreviews();
  if (BOSS_PARAM === "final") spawnCrimsonGorgon({ preview: true, reason: "param" });
  loop.on("input", () => { input.step(); });
  loop.on("logic", (e) => { step(e.dt); });
  loop.on("render", (e) => { render(e ? e.alpha : 1); });
  loop.start();
  voiceHigh("stage-start");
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
    voiceState() { return voice.state(); },
    metaState() { return metaStateSnapshot(); },
    pauseState() { return pauseStateSnapshot(); },
    lootState() { return lootStateSnapshot(); },
    lootSpawn(kind, x, y) { const k = String(kind); if (!["chest", "magnet", "blast"].includes(k)) return null; lootDropItem(k, Number(x), Number(y)); return loot.items[loot.items.length - 1].uid; },
    stageInfo() {
      const f = IS_CLOISTER ? (HD_SRC.floorCloisterHd || IMG.floorCloisterHd) : (HD_SRC.floorStoneA || IMG.floorStoneA);
      const h = IS_CLOISTER ? IMG.vespera : null;
      return {
        stage: STAGE.id, stageNum: STAGE.stageNum, title: STAGE.title, stripped: !!STAGE.stripped,
        floorAsset: IS_CLOISTER ? STAGE.hero.floorAssetLabel : "assets/floor-stone-a.png",
        heroAsset: IS_CLOISTER ? STAGE.hero.heroAssetLabel : "assets/hero-idle-strip.png",
        floorSize: f ? { w: f.naturalWidth || f.width, h: f.naturalHeight || f.height } : null,
        heroSize: h ? { w: h.naturalWidth || h.width, h: h.naturalHeight || h.height } : null,
        floorTile: FLOOR_TILE, floorTilesDrawn: IS_CLOISTER ? cloister.floorTiles : null,
        hero: { x: hero.x, y: hero.y, facing: hero.facing, moving: hero.moving },
        camera: { x: cam.x, y: cam.y }, mode,
        enemies: enemies.length, musicOn: IS_CLOISTER ? cloister.musicOn : null,
        weaponsAll: WEAPONS_ALL_PARAM,
      };
    },
    cloisterCombat() {
      if (!IS_CLOISTER) return null;
      const room = roomAt(hero.x, hero.y);
      const xs = cloister.xp ? cloister.xp.snapshot() : { level: 1, xp: 0, progress: 0 };
      const roleCounts = { fodder: 0, bruiser: 0, ranged: 0, dasher: 0 };
      for (let i = 0; i < enemies.length; i++) {
        const r = enemies[i].role;
        if (roleCounts[r] !== undefined) roleCounts[r]++;
      }
      return {
        mode, hp: hero.hp, maxHp: hero.maxHp,
        level: xs.level, xp: xs.xp, kills: cloister.kills,
        facing: hero.facing, moving: hero.moving,
        aim: { x: +cloister.aimX.toFixed(2), y: +cloister.aimY.toFixed(2) },
        meshDrawn: cloister.meshDrawn, castT: +cloister.castT.toFixed(3),
        anim: { clip: vesperaAnim.clip, frame: vesperaAnim.frame, runPhase: +vesperaAnim.runPhase.toFixed(3), idleT: +vesperaAnim.idleT.toFixed(3), bounce: +vesperaAnim.bounce.toFixed(4), bouncePhase: +vesperaAnim.bouncePhase.toFixed(3), walkT: +hero.walkT.toFixed(3) },
        hudRendered: cloister.hudRendered, minimapCached: !!minimapCache,
        room: room ? room.name : null,
        enemies: enemies.length,
        enemyList: enemies.filter((e) => !e.dead).map((e) => ({ id: e.id, role: e.role, x: +e.x.toFixed(1), y: +e.y.toFixed(1), hp: e.hp, maxHp: e.maxHp })),
        roleCounts,
        rolesSeen: Array.from(cloister.rolesSeen),
        passives: cloister.wp ? Object.fromEntries(["might", "haste", "magnet", "heart", "ward", "permafrost"].map((id) => [id, cloister.wp.getPassiveLevel(id) || 0])) : null,
        cards: cloister.cards ? cloister.cards.map((c) => ({ id: c.targetId || c.id, name: c.name, kind: c.kind })) : null,
        weapons: {
          lance: cloisterWeaponLevel("lance"),
          ring: cloisterWeaponLevel("ring"),
          nova: cloisterWeaponLevel("nova"),
        },
        active: {
          lances: cloister.lances.length,
          ringShards: cloister.ringPts.length,
          novas: cloister.novas.length,
          orbs: cloister.orbs.length,
          gems: cloister.gems.length,
          motes: cloister.motes.length,
        },
        totals: {
          lancesFired: cloister.lancesFired,
          novasFired: cloister.novasFired,
          orbsFired: cloister.orbsFired,
          revivesUsed: cloister.revivesUsed,
        },
      };
    },
    cloisterSpawn(role, x, y) {
      if (!IS_CLOISTER) return null;
      const e = spawnCloisterEnemy(String(role), Number(x), Number(y));
      return e ? e.id : null;
    },
    cloisterGiveXp(n) {
      if (!IS_CLOISTER || !cloister.xp) return null;
      const r = cloister.xp.gain(Math.max(0, Math.round(Number(n) || 0)));
      for (let i = 0; i < r.levelUps.length; i++) cloister.levelQueue++;
      if (cloister.levelQueue > 0 && !cloister.cards && mode === "play") openCloisterLevelUp();
      return cloister.xp.snapshot();
    },
    cloisterPickCard(i) { return IS_CLOISTER ? pickCloisterCard(Number(i)) : false; },
    cloisterHurtHero(dmg) { return IS_CLOISTER ? hurtCloisterHero(Number(dmg) || 1, hero.x + 20, hero.y) : false; },
    cloisterRetry() { return IS_CLOISTER ? retryCloisterRun() : false; },
    cloisterRevive() { return IS_CLOISTER ? reviveCloisterRun() : false; },
    cloisterTraps() { return IS_CLOISTER ? cloisterTrapsReport() : null; },
    cloisterSimps() { return IS_CLOISTER ? cloisterSimpsReport() : null; },
    conservatoryTraps() { return IS_CONSERVATORY ? conservatoryTrapsReport() : null; },
    conservatorySimps() { return IS_CONSERVATORY ? conservatorySimpsReport() : null; },
    conservatoryEnforcers() { return IS_CONSERVATORY ? conservatoryEnforcersReport() : null; },
    // Debug-only (Step 5 checks): pause the real-time loop and advance the Conservatory simulation by n fixed
    // 60 Hz ticks through the engine loop's own tick path (loop.run), so the real update logic runs unchanged.
    conservatoryAdvance(n) {
      if (!IS_CONSERVATORY) return null;
      const k = Math.max(0, Math.min(36000, Math.round(Number(n) || 0)));
      loop.pause();
      loop.run(k);
      return { advanced: k, tick: loop.tick, mode };
    },
    conservatorySpawnEnforcer(id) { if (!IS_CONSERVATORY || !CV_ENF_CFG) return null; const e = spawnConservatoryEnforcer(String(id), { quiet: false }); return e ? e.id : null; },
    conservatoryBoss() { return IS_CONSERVATORY ? conservatoryBossReport() : null; },
    conservatorySpawnBoss() { if (!IS_CONSERVATORY || !CV_BOSS_CFG) return null; const b = spawnOvergrownGorgon({ preview: true, reason: "debug" }); return b ? b.id : null; },
    conservatoryTriggerGorgonMove(moveId) {
      if (!IS_CONSERVATORY) return null;
      const b = cvActiveGorgon();
      if (!b) return null;
      b.aimA = Math.atan2((hero.y - 20) - b.y, hero.x - b.x);
      const atk = cvBossAttacks().find((a) => a.id === moveId);
      if (moveId === "gorgon-coil-slam") { triggerConservatoryCoilSlam(b); return { move: moveId }; }
      if (!atk) return null;
      b.atk = atk;
      cvGorgonCommit(b);
      return { move: moveId, vipers: enemies.filter((e) => !e.dead && e.role === "gorgon_viper").length, petrifyT: cvBoss.petrifyT };
    },
    conservatoryStaggerBoss() {
      if (!IS_CONSERVATORY || !CV_BOSS_CFG) return null;
      const b = cvActiveGorgon();
      if (!b) return null;
      b.poise = 0; b.staggerT = CV_BOSS_CFG.staggerSec; b.state = "stagger";
      cvBoss.events.staggers++;
      return { staggered: true, armor: cvBossArmor(b), hp: b.hp, state: b.state };
    },
    conservatoryDamageBoss(n) {
      if (!IS_CONSERVATORY) return null;
      const b = cvActiveGorgon();
      if (!b) return null;
      damageDryaEnemy(b, Number(n) || 1, hero.x, hero.y, 0, "melee");
      return conservatoryBossReport();
    },
    cloisterChooseSimp(i) { return IS_CLOISTER ? chooseCloisterSimp(Number(i)) : false; },
    cloisterEnforcers() { return IS_CLOISTER ? cloisterEnforcersReport() : null; },
    cloisterSpawnEnforcer(id) { if (!IS_CLOISTER || !CL_ENF_CFG) return null; const e = spawnCloisterEnforcer(String(id), { quiet: false }); return e ? e.id : null; },
    cloisterBoss() { return IS_CLOISTER ? cloisterBossReport() : null; },
    cloisterSpawnBoss() { if (!IS_CLOISTER || !CL_BOSS_CFG) return null; const b = spawnGlacialGorgon({ preview: true, reason: "debug" }); return b ? b.id : null; },
    cloisterTriggerGorgonMove(moveId) {
      if (!IS_CLOISTER) return null;
      const b = clActiveGorgon();
      if (!b) return null;
      b.aimA = Math.atan2((hero.y - 20) - b.y, hero.x - b.x);
      const atk = clBossAttacks().find((a) => a.id === moveId);
      if (moveId === "gorgon-coil-slam") { triggerCloisterCoilSlam(b); return { move: moveId }; }
      if (!atk) return null;
      b.atk = atk;
      clGorgonCommit(b);
      return { move: moveId, vipers: enemies.filter((e) => !e.dead && e.role === "gorgon_viper").length, petrifyT: clBoss.petrifyT };
    },
    cloisterStaggerBoss() {
      if (!IS_CLOISTER || !CL_BOSS_CFG) return null;
      const b = clActiveGorgon();
      if (!b) return null;
      b.poise = 0; b.staggerT = CL_BOSS_CFG.staggerSec; b.state = "stagger";
      clBoss.events.staggers++;
      return { staggered: true, armor: clBossArmor(b), hp: b.hp, state: b.state };
    },
    cloisterDamageBoss(n) {
      if (!IS_CLOISTER) return null;
      const b = clActiveGorgon();
      if (!b) return null;
      damageCloisterEnemy(b, Number(n) || 1, hero.x, hero.y, 0, "melee");
      return cloisterBossReport();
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
          hoard: IMG[ABYSS_CFG.floorKey] ? { w: IMG[ABYSS_CFG.floorKey].naturalWidth || IMG[ABYSS_CFG.floorKey].width, h: IMG[ABYSS_CFG.floorKey].naturalHeight || IMG[ABYSS_CFG.floorKey].height } : null,
          landmarks: LANDMARK_KEYS.map((k) => IMG[k] ? { key: k, w: IMG[k].naturalWidth || IMG[k].width, h: IMG[k].naturalHeight || IMG[k].height } : null),
          vault: IMG[ABYSS_CFG.floorKey] ? { w: IMG[ABYSS_CFG.floorKey].naturalWidth || IMG[ABYSS_CFG.floorKey].width, h: IMG[ABYSS_CFG.floorKey].naturalHeight || IMG[ABYSS_CFG.floorKey].height } : null,
          pileKeys: PILE_KEYS.map((k) => IMG[k] ? k : null),
          ledge: IMG[ABYSS_CFG.ledgeKey] ? { w: IMG[ABYSS_CFG.ledgeKey].naturalWidth || IMG[ABYSS_CFG.ledgeKey].width, h: IMG[ABYSS_CFG.ledgeKey].naturalHeight || IMG[ABYSS_CFG.ledgeKey].height } : null,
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
    placeHero(x, y) { hero.x = x; hero.y = y; hero.px = x; hero.py = y; hero.vx = 0; hero.vy = 0; cam.jumpTo(x, y - HERO_H * 0.35); if (VOICE_STAGE1 && mode === "levelup") { for (const s of captiveSimps) { if (!s.freed && Math.hypot(hero.x - s.x, hero.y - s.y) <= SIMP_RESCUE_R) { voiceSimpOverLevelUp = true; openSimpChoice(s); break; } } } if (VOICE_STAGE2 && mode === "levelup" && CL_SIMPS_CFG) { for (const s of clCaptiveSimps) { if (!s.freed && Math.hypot(hero.x - s.x, hero.y - s.y) <= CL_SIMPS_CFG.rescueR) { voiceSimpOverLevelUp = true; openCloisterSimpChoice(s); break; } } } return { x: hero.x, y: hero.y, walkable: isWalkableAt(x, y) }; },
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
    hurtEnemyById(id, dmg, src) { const e = enemies.find((q) => q.id === String(id) && !q.dead); if (!e) return null; const before = e.hp; if (IS_CLOISTER) damageCloisterEnemy(e, Number(dmg) || 1, e.x, e.y + 1, 0, src === undefined ? "lance" : String(src)); else if (IS_CONSERVATORY) damageDryaEnemy(e, Number(dmg) || 1, e.x, e.y + 1, 0, src === undefined ? "whip" : String(src)); else hurtEnemy(e, Number(dmg) || 1, 0, 0, src === undefined ? "cleave" : String(src)); return { before, after: e.hp, dealt: before - e.hp, dead: e.dead, src: src === undefined ? "cleave" : String(src) }; },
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
    stageSelectState() {
      const cleared = getClearedStages();
      return {
        mode,
        stageSelectMode: STAGE_SELECT_MODE,
        selectedIndex: selectCursor,
        stages: STAGE_SELECT_CARDS.map((sc, i) => ({
          id: sc.id, stageNum: sc.stageNum, title: sc.title, heroine: sc.heroine,
          cleared: !!cleared[sc.id], rect: stageSelectCardRect(i), spriteLoaded: !!IMG[sc.portraitKey],
        })),
        cleared,
        allCleared: allStagesCleared(),
        saveBackend: progressSave.backend(),
        nextStageId: getNextStageId(STAGE.id),
        victoryLayout: victoryButtonsLayout(STAGE.id),
        gameOverMenuRect: gameOverMenuButtonRect(STAGE.id),
      };
    },
    clearProgress() { return clearProgress(); },
    markStageCleared(id) { return markStageCleared(String(id)); },
    triggerGameOver() { mode = "over"; return { mode, stage: STAGE.id }; },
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
    conservatorySpawn(role, x, y) {
      if (!IS_CONSERVATORY) return null;
      const e = spawnConservatoryEnemy(String(role), Number(x), Number(y));
      return e ? e.id : null;
    },
    conservatoryGiveXp(n) {
      if (!IS_CONSERVATORY || !conservatoryRun.xp) return null;
      const r = conservatoryRun.xp.gain(Math.max(0, Math.round(Number(n) || 0)));
      for (let i = 0; i < r.levelUps.length; i++) conservatoryRun.levelQueue++;
      if (conservatoryRun.levelQueue > 0 && !conservatoryRun.cards && mode === "play") openDryaLevelUp();
      return conservatoryRun.xp.snapshot();
    },
    conservatoryPickCard(i) { return IS_CONSERVATORY ? pickDryaCard(Number(i)) : false; },
    conservatoryCombat() {
      if (!IS_CONSERVATORY) return null;
      const xs = conservatoryRun.xp ? conservatoryRun.xp.snapshot() : { level: 1, xp: 0, progress: 0 };
      const roleCounts = { fodder: 0, bruiser: 0, ranged: 0, dasher: 0 };
      for (let i = 0; i < enemies.length; i++) {
        const rr = enemies[i].role;
        if (roleCounts[rr] !== undefined) roleCounts[rr]++;
      }
      return {
        mode,
        hp: hero.hp, maxHp: hero.maxHp,
        level: xs.level, xp: xs.xp, progress: xs.progress,
        kills: conservatoryRun.kills,
        time: +combat.time.toFixed(2),
        enemies: enemies.filter((e) => !e.dead).length,
        roleCounts,
        rolesSeen: Array.from(conservatoryRun.rolesSeen),
        gems: conservatoryRun.gems.length,
        gemList: conservatoryRun.gems.map((g) => ({ x: +g.x.toFixed(1), y: +g.y.toFixed(1), kind: g.kind, xp: g.xp || 0 })),
        cards: conservatoryRun.cards ? conservatoryRun.cards.map((c) => ({ id: c.targetId || c.id, name: c.name, kind: c.kind })) : null,
        passives: conservatoryKit.wp ? Object.fromEntries(["sap","growth","vines","venom","ward","barbs","pollen","bloom"].map((id) => [id, conservatoryKit.wp.getPassiveLevel(id) || 0])) : null,
        spawnT: +conservatoryRun.spawnT.toFixed(2),
        ringIdx: conservatoryRun.ringIdx,
        clip: dryaAnim.clip, frame: dryaAnim.frame, bounce: +dryaAnim.bounce.toFixed(4), strips: dryaStripReady(),
        meshDrawn: conservatoryKit.meshDrawn,
        weapons: { whip: dryaWeaponLevel("whip"), seeds: dryaWeaponLevel("seeds"), spores: dryaWeaponLevel("spores") },
        whips: conservatoryKit.whips.length, seeds: conservatoryKit.seeds.length, ring: conservatoryKit.ringPts.length,
        whipsFired: conservatoryKit.whipsFired, seedsFired: conservatoryKit.seedsFired,
        hero: { x: hero.x, y: hero.y, facing: hero.facing, moving: hero.moving },
      };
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
// ======================= STAGE 3 STEP 5: OVERGROWN CONSERVATORY ENFORCERS (2026-12-27) =======================
// Mirrors Stage 2's Frost Enforcers (Frostbite Colossus + Boreal Cantor) inside Stage 3's own Conservatory loop:
// Rootbreaker Colossus at Lv 10 then every 5 levels after 15 (skipping Lv 15 and 20), Verdant Cantor once at Lv 15,
// repeat appearances +30% HP, pit-pound root-torn sinkholes, seismic stomp + EXPOSED window, mending hymn, chalice siphon,
// overhead Enforcer HP bar + status/cue tags, emerald-and-gold HUD Enforcer bar, banner announcements, minimap markers and drops.
const CV_ENF_CFG = IS_CONSERVATORY ? STAGE.enforcers : null;
const CV_ENF_ROSTER = (CV_ENF_CFG && CV_ENF_CFG.roster) || [];
const cvEnf = { state: {}, pits: [], pitCollapsed: 0, events: { pitPound: 0, stomp: 0, hymn: 0, siphon: 0, siphonHits: 0, sinkholeFalls: 0 }, cantorHeals: [], deathCause: null };
function resetConservatoryEnforcers() {
  cvEnf.pits.length = 0; cvEnf.pitCollapsed = 0; cvEnf.cantorHeals = []; cvEnf.deathCause = null;
  for (const k of Object.keys(cvEnf.events)) cvEnf.events[k] = 0;
  for (const d of CV_ENF_ROSTER) cvEnf.state[d.id] = { spawned: false, defeated: false, spawnCount: 0, defeatedCount: 0, enemyId: null, nextLevel: d.spawnRule.firstLevel };
}
resetConservatoryEnforcers();
function cvEnfAttack(def, id) { return def.attacks.find((a) => a.id === id) || null; }
function cvEnfByParam(v) {
  const k = String(v).toLowerCase();
  return CV_ENF_ROSTER.find((d) => d.id === k || d.param === k || (d.aliases || []).includes(k)) || null;
}
function cvEnfLevel() { return conservatoryRun.xp ? conservatoryRun.xp.snapshot().level : 1; }

// Sinkhole placement: open room floor only, clear of walls and doorway mouths (same rules as Stage 1 pits).
function cvSinkholeSpotOk(x, y) {
  const C = CV_ENF_CFG;
  if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < C.pitWallClear) return false;
  for (const d of stageMap.getDoorwayArches()) if (Math.hypot(x - d.x, y - d.y) < C.doorwayKeepClear) return false;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    for (const rr of [C.pitOuterR * 0.6, C.pitWallClear + HERO_RADIUS]) {
      if (!isWalkableAt(x + Math.cos(a) * rr, y + Math.sin(a) * rr)) return false;
    }
  }
  let blocked = 0;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (!isWalkableAt(x + Math.cos(a) * (C.pitOuterR + 40), y + Math.sin(a) * (C.pitOuterR + 40))) blocked++;
  }
  return blocked <= 2;
}
function cvChooseSinkholeSpot(x, y) {
  if (cvSinkholeSpotOk(x, y)) return { x, y, moved: 0 };
  for (let ring = 20; ring <= 140; ring += 20) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + ring * 0.05;
      const px = x + Math.cos(a) * ring, py = y + Math.sin(a) * ring;
      if (cvSinkholeSpotOk(px, py)) return { x: px, y: py, moved: ring };
    }
  }
  return null;
}
function cvPlaceSinkhole(x, y) {
  const C = CV_ENF_CFG;
  const spot = cvChooseSinkholeSpot(x, y);
  if (!spot) return null;
  for (const p of cvEnf.pits) if (p.open && Math.hypot(p.x - spot.x, p.y - spot.y) < C.pitKillR * 1.6) return p;
  const open = cvEnf.pits.filter((p) => p.open);
  if (open.length >= C.maxPits) { open[0].open = false; cvEnf.pitCollapsed++; }
  const pit = { x: spot.x, y: spot.y, killR: C.pitKillR, open: true, born: combat.time, moved: spot.moved };
  cvEnf.pits.push(pit);
  spawnDryaBurst(pit.x, pit.y, 14, 1.2);
  return pit;
}
function cvFallIntoSinkhole() {
  if (mode !== "play") return;
  hero.hp = 0;
  cvEnf.deathCause = "sinkhole";
  cvEnf.events.sinkholeFalls++;
  mode = "over";
  luPointer.clicked = null;
  deathPointer.clicked = null;
  spawnDryaBurst(hero.x, hero.y - 10, 16, 0.6);
}
function stepConservatorySinkholes() {
  if (mode !== "play" || GOD || !cvEnf.pits.length) return;
  for (const p of cvEnf.pits) {
    if (p.open && Math.hypot(hero.x - p.x, hero.y - p.y) < p.killR) { cvFallIntoSinkhole(); return; }
  }
}

function cvFindEnforcerSpawn(def) {
  const sd = (CV_ENF_CFG && CV_ENF_CFG.spawnDist) || [320, 420];
  for (let tries = 0; tries < 24; tries++) {
    const a = E.rng() * Math.PI * 2;
    const dist = sd[0] + E.rng() * (sd[1] - sd[0]);
    const x = hero.x + Math.cos(a) * dist, y = hero.y + Math.sin(a) * dist;
    if (!isWalkableAt(x, y) || stageMap.getSDF(x, y) < 44) continue;
    const rs = stageMap.resolveCircleCollision(x, y, 36);
    if (rs.collided || Math.hypot(rs.x - hero.x, rs.y - hero.y) < 300) continue;
    if (!isWalkableAt(rs.x, rs.y)) continue;
    if (enemies.some((o) => o.enforcer && !o.dead && Math.hypot(o.x - rs.x, o.y - rs.y) < 150)) continue;
    return rs;
  }
  for (let tries = 0; tries < 12; tries++) {
    const a = E.rng() * Math.PI * 2;
    const rs = stageMap.resolveSpawnPoint(hero.x + Math.cos(a) * 380, hero.y + Math.sin(a) * 380, { playerX: hero.x, playerY: hero.y, minClearance: 44, minPlayerDist: 300 });
    if (rs && rs.ok && isWalkableAt(rs.x, rs.y) && Math.hypot(rs.x - hero.x, rs.y - hero.y) >= 300) return rs;
  }
  return null;
}
function spawnConservatoryEnforcer(id, opt) {
  if (!CV_ENF_CFG) return null;
  const def = CV_ENF_ROSTER.find((d) => d.id === id) || cvEnfByParam(id);
  if (!def) return null;
  const rs = cvFindEnforcerSpawn(def);
  if (!rs) return null;
  const st = cvEnf.state[def.id];
  const e = spawnConservatoryEnemy(def.roleId, rs.x, rs.y);
  if (!e) return null;
  // Enforcers ignore the wave HP multiplier; repeat appearances scale by repeatHpStep (Stage 1: +30%).
  const scale = 1 + (CV_ENF_CFG.repeatHpStep || 0.3) * st.spawnCount;
  e.maxHp = Math.round(e.st.hp * scale); e.hp = e.maxHp;
  e.enforcer = def;
  e.state = "chase"; e.stateT = 0; e.atkCd = 1.2;
  e.atkIdx = 0; e.atk = null; e.tx = e.x; e.ty = e.y;
  e.exposedT = 0; e.suppressTimer = 0; e.lastHitAt = -99; e.hitCount = 0;
  e.appearance = st.spawnCount;
  st.spawned = true; st.spawnCount++; st.enemyId = e.id;
  if (!(opt && opt.quiet)) dryaBanner(def.banner + "  -  " + def.bannerSub, 3.6);
  spawnDryaBurst(e.x, e.y - e.info.h * 0.4, 18, 1.4);
  return e;
}
function stepConservatoryEnforcerSchedule() {
  if (!CV_ENF_CFG || !conservatoryRun.xp) return;
  const lvl = cvEnfLevel();
  const due = [];
  for (const def of CV_ENF_ROSTER) {
    const st = cvEnf.state[def.id];
    const rule = def.spawnRule;
    if (rule.kind !== "level") continue;
    while (lvl >= st.nextLevel) {
      if (!(rule.skipLevels && rule.skipLevels.includes(st.nextLevel))) due.push(def);
      st.nextLevel = rule.once || !(rule.repeatEvery > 0) ? Infinity : st.nextLevel + rule.repeatEvery;
    }
  }
  if (!due.length) return;
  const spawned = due.filter((def) => spawnConservatoryEnforcer(def.id, { quiet: true }));
  if (!spawned.length) return;
  if (spawned.length === 1) dryaBanner(spawned[0].banner + "  -  LEVEL " + lvl, 3.6);
  else dryaBanner("ENFORCERS: " + spawned.map((d) => d.name).join(" & "), 4.0);
}
function spawnConservatoryEnforcerPreviews() {
  const v = params.get("enforcer");
  if (!CV_ENF_CFG || !v) return;
  const k = String(v).toLowerCase();
  let list = [];
  if (k === "both" || k === "all") list = CV_ENF_ROSTER.slice();
  else list = k.split(",").map((x) => cvEnfByParam(x.trim())).filter(Boolean);
  list = [...new Set(list)];
  const spawned = list.filter((def) => spawnConservatoryEnforcer(def.id, { quiet: true }));
  if (spawned.length === 1) dryaBanner(spawned[0].banner + "  -  " + spawned[0].bannerSub, 3.6);
  else if (spawned.length > 1) dryaBanner("ENFORCERS: " + spawned.map((d) => d.name).join(" & "), 4.0);
}

// Armor: Rootbreaker Colossus takes 90% less from ranged hits (Seed Pods) and 20% less from melee
// (Thorn Whip, Spore Ring); armor drops to 0 while EXPOSED for 2 s after its stomp lands.
function cvEnforcerArmorMul(e, src) {
  const def = e.enforcer;
  if (!def) return 1;
  if (def.id === "rootbreaker_colossus" && e.exposedT > 0) return 1;
  let armor = def.armor || 0;
  if (def.armorByType && src && def.armorByType[src] !== undefined) armor = def.armorByType[src];
  return 1 - armor;
}
function cvHealEnemy(e, amount) {
  if (!e || e.dead || !(amount > 0)) return 0;
  const before = e.hp;
  e.hp = Math.min(e.maxHp, e.hp + amount);
  return e.hp - before;
}
function cvOnEnforcerHit(e) {
  if (e.enforcer && e.enforcer.id === "verdant_cantor") { e.suppressTimer = CV_ENF_CFG.cantorSuppressSec; e.lastHitAt = combat.time; e.hitCount++; }
}
function cvOnEnforcerDefeated(e) {
  const def = e.enforcer;
  const st = cvEnf.state[def.id];
  st.defeated = true; st.defeatedCount++;
  dryaBanner(def.defeatBanner + "  -  " + def.defeatSub, 3.2);
  const n = (def.drops && def.drops.count) || 2, xp = (def.drops && def.drops.xp) || 6;
  for (let i = 0; i < n; i++) conservatoryRun.gems.push({ kind: "xp", x: e.x + (E.rng() - 0.5) * 70, y: e.y - 6 + (E.rng() - 0.5) * 40, xp, sprite: "gemGold", age: 0 });
}

function cvEnforcerCommit(e) {
  const def = e.enforcer, atk = e.atk;
  if (!atk) return;
  const hx = hero.x, hy = hero.y - 20;
  if (atk.id === "pit-pound") {
    cvEnf.events.pitPound++;
    cvPlaceSinkhole(e.tx, e.ty + 24);
    if (Math.hypot(hx - e.tx, hy - e.ty) <= atk.radius + HERO_RADIUS * 0.5) hurtDryaHero(atk.damage, e.x, e.y);
  } else if (atk.id === "seismic-stomp") {
    cvEnf.events.stomp++;
    e.exposedT = CV_ENF_CFG.golemExposedSec;
    spawnDryaBurst(e.x, e.y - 6, 20, 1.8);
    const d = Math.hypot(hx - e.x, hy - e.y);
    if (d <= atk.radius + HERO_RADIUS * 0.5) {
      hurtDryaHero(atk.damage, e.x, e.y);
      const nx = d > 0 ? (hx - e.x) / d : 1, ny = d > 0 ? (hy - e.y) / d : 0;
      const kb = stageMap.resolveCircleCollision(hero.x + nx * 90, hero.y + ny * 90, HERO_RADIUS);
      hero.x = kb.x; hero.y = kb.y; hero.vx = nx * 260; hero.vy = ny * 260;
    }
  } else if (atk.id === "mending-hymn") {
    cvEnf.events.hymn++;
    const suppressed = e.suppressTimer > 0;
    const selfHeal = cvHealEnemy(e, suppressed ? 4 : 18);
    let allies = 0, allyHealed = 0;
    for (const o of enemies) {
      if (o === e || o.dead || o.enforcer) continue;
      if (Math.hypot(o.x - e.x, o.y - e.y) > atk.radius) continue;
      const h = cvHealEnemy(o, suppressed ? 2 : 6);
      if (h > 0) { allies++; allyHealed += h; dryaPopup(o.x, o.y - o.info.h - 6, "+" + h + " HP", "#b8f07a"); }
    }
    if (selfHeal > 0) dryaPopup(e.x, e.y - e.info.h - 22, "+" + selfHeal + " HP", "#b8f07a");
    spawnDryaBurst(e.x, e.y - e.info.h * 0.5, 18, 1.3);
    cvEnf.cantorHeals.push({ suppressed, selfHeal, allies, allyHealed });
    if (cvEnf.cantorHeals.length > 20) cvEnf.cantorHeals.shift();
  } else if (atk.id === "chalice-siphon") {
    cvEnf.events.siphon++;
    spawnDryaBurst(e.tx, e.ty, 10, 1.0);
    if (Math.hypot(hx - e.tx, hy - e.ty) <= atk.radius + HERO_RADIUS * 0.5) {
      const before = hero.hp;
      hurtDryaHero(atk.damage, e.x, e.y);
      if (hero.hp < before) {
        const drained = cvHealEnemy(e, e.suppressTimer > 0 ? 3 : 14);
        cvEnf.events.siphonHits++;
        spawnDryaBurst(hx, hy, 10, 1.0);
        if (drained > 0) dryaPopup(e.x, e.y - e.info.h - 22, "+" + drained + " HP", "#b8f07a");
      }
    }
  }
}

// Per-frame Enforcer AI: returns the desired movement. Cycles attacks (attackChoice: cycle) like Stage 1.
function stepConservatoryEnforcerAI(e, dt, dist, nx, ny) {
  const def = e.enforcer;
  if (e.exposedT > 0) e.exposedT = Math.max(0, e.exposedT - dt);
  if (e.suppressTimer > 0) e.suppressTimer = Math.max(0, e.suppressTimer - dt);
  if (e.state === "windup") {
    e.stateT += dt;
    if (e.atk && e.atk.anchor === "self") { e.tx = e.x; e.ty = e.y; }
    if (e.stateT >= e.atk.windupSec) {
      cvEnforcerCommit(e);
      e.state = "commit"; e.stateT = 0;
    }
    return [0, 0];
  }
  if (e.state === "commit") {
    e.stateT += dt;
    if (e.stateT >= e.atk.commitSec) { e.state = "recover"; e.stateT = 0; }
    return [0, 0];
  }
  if (e.state === "recover") {
    e.stateT += dt;
    if (e.stateT >= e.atk.recoverySec) {
      e.state = "chase"; e.stateT = 0;
      e.atkIdx = (e.atkIdx + 1) % def.attacks.length;
      e.atkCd = 0.35;
    }
    return [0, 0];
  }
  const next = def.attacks[e.atkIdx % def.attacks.length];
  if (e.atkCd <= 0 && dist <= next.range) {
    e.atk = next;
    e.state = "windup"; e.stateT = 0;
    e.tx = hero.x; e.ty = hero.y - 24;
    return [0, 0];
  }
  return [nx * e.st.speed, ny * e.st.speed];
}

function drawConservatorySinkholes(vx, vy) {
  if (!CV_ENF_CFG || !cvEnf.pits.length) return;
  const C = CV_ENF_CFG, img = IMG.rootSinkholePit;
  for (const p of cvEnf.pits) {
    if (!inView(p.x - C.pitDrawW, p.y - C.pitDrawH, p.x + C.pitDrawW, p.y + C.pitDrawH, vx, vy, 40)) continue;
    if (!p.open) { drawEllipseStroke(ctx, p.x, p.y, C.pitOuterR * 0.8, C.pitOuterR * 0.5, { color: "#2a2410", width: 2, alpha: 0.6 }); continue; }
    // Pure raw sinkhole sprite, centred on the pound point, drawn on the floor under every actor.
    if (img) drawDecal(ctx, img, p.x, p.y, C.pitDrawW, C.pitDrawH, 1);
    const pulse = 0.28 + 0.14 * Math.sin(tick / 14);
    drawEllipseStroke(ctx, p.x, p.y, C.pitOuterR - 2, (C.pitOuterR - 2) * 0.92, { color: "#e0b44a", width: 1.5, alpha: pulse });
  }
}
function drawConservatoryEnforcerTelegraphs(vx, vy) {
  for (const e of enemies) {
    if (e.dead || !e.enforcer || e.state !== "windup" || !e.atk) continue;
    const atk = e.atk;
    const cx = atk.anchor === "self" ? e.x : e.tx, cy = (atk.anchor === "self" ? e.y : e.ty + 24);
    if (!inView(cx - 220, cy - 220, cx + 220, cy + 220, vx, vy, 60)) continue;
    const u = clamp(e.stateT / atk.windupSec, 0, 1);
    const R = atk.radius;
    drawEllipseStroke(ctx, cx, cy, R, R * 0.62, { color: atk.telegraph, width: atk.id === "seismic-stomp" ? 3.4 : 2.6, alpha: 0.88 });
    drawEllipseStroke(ctx, cx, cy, R * u, R * 0.62 * u, { color: "#f4ffd8", width: 2.6, alpha: 0.92 });
    if (atk.id === "chalice-siphon") drawEllipseStroke(ctx, cx, cy, R * 0.55, R * 0.55 * 0.62, { color: "#f0c860", width: 2, alpha: 0.85 });
    if (atk.id === "pit-pound") drawEllipseStroke(ctx, cx, cy, R * 0.5, R * 0.5 * 0.62, { color: atk.telegraph, width: 1.6, alpha: 0.7 });
  }
}
function cvEnforcerStatusTag(e) {
  if (e.enforcer.id === "rootbreaker_colossus") return e.exposedT > 0 ? { text: "EXPOSED", color: "#ffd27a" } : { text: "ARMORED", color: "#d8e8b8" };
  if (e.enforcer.id === "verdant_cantor") return e.suppressTimer > 0 ? { text: "SUPPRESSED", color: "#ffc27a" } : { text: "MENDING", color: "#b8f07a" };
  return null;
}
function drawConservatoryEnforcerOverlay(e, a) {
  if (!e.enforcer || e.dead) return;
  const ex = lerp(e.px, e.x, a), ey = lerp(e.py, e.y, a), h = e.info.h;
  // Overhead Enforcer HP bar (always visible, unlike the small hurt-only bars on Conclave foes).
  drawBar(ctx, ex - 36, ey - h - 14, 72, 7, e.hp / e.maxHp, { bg: "rgba(4, 10, 22, 0.85)", fill: "#6fcf7a" });
  const cue = e.state === "windup" && e.atk ? e.atk.cue : null;
  nameTag(ctx, ex + (ex >= hero.x ? -1 : 1) * (e.info.w * 0.5 + 44), ey - h * 0.72, cue ? cue.text : "ENFORCER", cue ? cue.color : "#e8f4c8", { font: "bold 13px Georgia, serif" });
  const tag = cvEnforcerStatusTag(e);
  if (tag) nameTag(ctx, ex, ey - h - 26, tag.text, tag.color, { font: "bold 11px Georgia, serif" });
}
// Top-center emerald-and-gold HUD Enforcer bar for the live Enforcer (emerald-and-gold Conservatory theme).
function drawConservatoryEnforcerHudBar() {
  const live = enemies.filter((e) => e.enforcer && !e.dead);
  if (!live.length) return;
  const p = DRYA_PAL;
  // Below the announcement banner (banner occupies y 48..76) so the two never overlap.
  let y = 100;
  for (const e of live.slice(0, 2)) {
    const w = 300, x = VIEW_W / 2 - w / 2;
    drawRect(ctx, x, y, w, 22, p.hudBg || "rgba(5, 11, 24, 0.84)");
    drawStrokeRect(ctx, x, y, w, 22, { color: p.bossBarBorder || "#9ad8ff", width: 1.3 });
    drawBar(ctx, x + 4, y + 12, w - 8, 7, e.hp / e.maxHp, { bg: "rgba(6, 18, 34, 0.92)", fill: p.bossBarFill || "#2884b8" });
    const tag = cvEnforcerStatusTag(e);
    nameTag(ctx, VIEW_W / 2, y + 7, e.enforcer.name + "   " + Math.ceil(e.hp) + " / " + e.maxHp + (tag ? "   " + tag.text : ""), p.bossBarText || "#e6f6ff", { font: "bold 9px Georgia, serif" });
    y += 26;
  }
}
function drawConservatoryEnforcerDots() {
  if (!CV_ENF_CFG) return;
  for (const p of cvEnf.pits) {
    if (!p.open) continue;
    const dx = MM_X + (p.x / MAP_W) * MM_W, dy = MM_Y + (p.y / MAP_H) * MM_H;
    drawRect(ctx, dx - 2.5, dy - 2.5, 5, 5, "#04101e");
    drawStrokeRect(ctx, dx - 2.5, dy - 2.5, 5, 5, { color: "#e0b44a", width: 1 });
  }
  for (const e of enemies) {
    if (e.dead || !e.enforcer) continue;
    const dx = MM_X + (e.x / MAP_W) * MM_W, dy = MM_Y + (e.y / MAP_H) * MM_H;
    const m = e.enforcer.minimap || {};
    if (m.shape === "diamond") {
      withTransform(ctx, dx, dy, Math.PI / 4, 1, 1, () => {
        drawRect(ctx, -3, -3, 6, 6, m.fill || "#7cf2ff");
        drawStrokeRect(ctx, -4.5, -4.5, 9, 9, { color: m.border || "#d8fbff", width: 1 });
      });
    } else {
      drawRect(ctx, dx - 3.5, dy - 3.5, 7, 7, m.fill || "#bfe9ff");
      drawStrokeRect(ctx, dx - 4.5, dy - 4.5, 9, 9, { color: "#6b5420", width: 1 });
    }
  }
}
function conservatoryEnforcersReport() {
  return {
    defs: CV_ENF_ROSTER.map((d) => ({ id: d.id, name: d.name, roleId: d.roleId, spawnRule: d.spawnRule, enforces: d.enforces, attacks: d.attacks.map((a) => ({ id: a.id, windupSec: a.windupSec, damage: a.damage, radius: a.radius, range: a.range })) })),
    state: JSON.parse(JSON.stringify(cvEnf.state)),
    level: cvEnfLevel(),
    live: enemies.filter((e) => e.enforcer && !e.dead).map((e) => ({ id: e.id, role: e.role, enforcer: e.enforcer.id, x: +e.x.toFixed(1), y: +e.y.toFixed(1), hp: e.hp, maxHp: e.maxHp, state: e.state, attack: e.atk ? e.atk.id : null, exposedT: +e.exposedT.toFixed(2), suppressTimer: +e.suppressTimer.toFixed(2), appearance: e.appearance, dist: +Math.hypot(e.x - hero.x, e.y - hero.y).toFixed(1), spriteLoaded: !!IMG[e.info.sprite] })),
    events: { ...cvEnf.events }, cantorHeals: cvEnf.cantorHeals.slice(), deathCause: cvEnf.deathCause,
    pits: cvEnf.pits.map((p) => ({ x: +p.x.toFixed(1), y: +p.y.toFixed(1), killR: p.killR, open: p.open, moved: p.moved })),
    openPits: cvEnf.pits.filter((p) => p.open).length, pitCollapsed: cvEnf.pitCollapsed,
    gems: conservatoryRun.gems.map((g) => ({ kind: g.kind, xp: g.xp || 0, x: +g.x.toFixed(0), y: +g.y.toFixed(0) })),
    banner: conservatoryRun.bannerT > 0 ? conservatoryRun.bannerText : null,
  };
}




// ======================= Stage 3 Step 6: The Overgrown Gorgon (?v=conservatorygorgon1, 2026-12-27) =======================
// Mirrors Stage 2's Glacial Gorgon (4,800 HP, 55% armor / 0% on stagger, +18 HP/s regen paused on stagger, Hybrid Gate at
// Lv 20 or 8:00): Venom Glare petrify cone, Briar Viper toss (35 HP killable adds), Briar Trident sweep, Tail Slither lane.
// Phase II at <= 50% HP adds Coil Slam. Defeat despawns vipers and opens the Stage 3 Victory overlay.
const CV_BOSS_CFG = IS_CONSERVATORY ? STAGE.boss : null;
const cvBoss = {
  spawned: false, reason: null, victory: false, victoryTime: 0,
  petrifyT: 0, petrifyImmuneT: 0, petrifyCount: 0,
  fx: [], telegraphs: [],
  events: { glare: 0, snakes: 0, spear: 0, slither: 0, coilSlam: 0, petrify: 0, staggers: 0, viperKills: 0 },
};
function resetConservatoryBoss() {
  cvBoss.spawned = false; cvBoss.reason = null; cvBoss.victory = false; cvBoss.victoryTime = 0;
  cvBoss.petrifyT = 0; cvBoss.petrifyImmuneT = 0; cvBoss.petrifyCount = 0;
  cvBoss.fx.length = 0; cvBoss.telegraphs.length = 0;
  for (const k of Object.keys(cvBoss.events)) cvBoss.events[k] = 0;
}
function cvActiveGorgon() {
  for (const e of enemies) if (!e.dead && e.role === "final") return e;
  return null;
}
function cvBossAttacks() { return (CV_BOSS_CFG && CV_BOSS_CFG.attacks) || []; }
function cvFindBossSpot(minDist, maxDist) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const a = attempt === 0 ? -0.15 : (attempt / 24) * Math.PI * 2;
    const dist = minDist + (maxDist - minDist) * ((attempt % 3) / 2);
    const tx = hero.x + Math.cos(a) * dist, ty = hero.y + Math.sin(a) * dist;
    if (isWalkableAt(tx, ty) && stageMap.getSDF(tx, ty) >= 52) return { x: tx, y: ty };
  }
  return { x: hero.x + 180, y: hero.y };
}
function spawnOvergrownGorgon(opts) {
  if (!CV_BOSS_CFG) return null;
  const existing = cvActiveGorgon();
  if (existing) return existing;
  const preview = !!(opts && opts.preview);
  const spot = cvFindBossSpot(preview ? 250 : 320, preview ? 320 : 420);
  const boss = spawnConservatoryEnemy("final", spot.x, spot.y);
  if (!boss) return null;
  boss.maxHp = CV_BOSS_CFG.hp; boss.hp = boss.maxHp;
  boss.isBoss = true;
  boss.gorgonPhase = 1; boss.regenAccum = 0; boss.regenFxT = 0; boss.coilSlamCd = 0;
  boss.poise = CV_BOSS_CFG.poise; boss.poiseIdle = 0; boss.staggerT = 0;
  boss.atkIdx = 0; boss.atk = null; boss.aimA = 0; boss.laneHit = false; boss.laneDmg = 0;
  boss.dashDx = 1; boss.dashDy = 0;
  boss.state = "chase"; boss.stateT = 0; boss.atkCd = 0.8;
  boss.mesh = createMeshGrid(MESH_PRESETS.boss.cols, MESH_PRESETS.boss.rows);
  boss.phase = E.rng() * 6.28;
  cvBoss.spawned = true;
  cvBoss.reason = (opts && opts.reason) || (preview ? "param" : "gate");
  dryaBanner(CV_BOSS_CFG.spawnBanner + "  -  " + CV_BOSS_CFG.spawnSub, 4.0);
  spawnDryaBurst(boss.x, boss.y - 90, 22, 1.6);
  return boss;
}
function spawnConservatoryBossPreview() {
  if (!CV_BOSS_CFG || !BOSS_PARAM) return;
  const k = String(BOSS_PARAM).toLowerCase();
  if (k === "gorgon" || k === "final" || k === "overgrown" || k === "1") spawnOvergrownGorgon({ preview: true, reason: "param" });
}
function stepConservatoryBossGate() {
  if (!CV_BOSS_CFG || cvBoss.spawned || NO_SPAWN) return;
  const lvl = conservatoryRun.xp ? conservatoryRun.xp.snapshot().level : 1;
  const gate = CV_BOSS_CFG.hybridGate;
  if (lvl >= gate.level || combat.time >= gate.timeSec) {
    spawnOvergrownGorgon({ reason: lvl >= gate.level ? "level" : "time" });
  }
}
function cvBossStaggered(e) { return !!(e && e.staggerT > 0); }
function cvBossArmor(e) {
  if (!e || e.role !== "final" || !CV_BOSS_CFG) return 0;
  return cvBossStaggered(e) ? 0 : CV_BOSS_CFG.armor;
}
function despawnConservatoryVipers() {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.role !== "gorgon_viper") continue;
    spawnDryaBurst(e.x, e.y - 16, 6, 0.8);
    enemies.splice(i, 1);
  }
}
function spawnConservatoryVipers(boss, aimAngle) {
  const count = boss.gorgonPhase >= 2 ? 5 : 3;
  let liveVipers = 0;
  for (const q of enemies) if (!q.dead && q.role === "gorgon_viper") liveVipers++;
  const canSpawn = Math.max(0, Math.min(count, CV_BOSS_CFG.maxVipers - liveVipers));
  const spread = boss.gorgonPhase >= 2 ? 1.35 : 0.95;
  for (let i = 0; i < canSpawn; i++) {
    const a = aimAngle + (canSpawn === 1 ? 0 : (i / (canSpawn - 1) - 0.5) * spread);
    const sx = boss.x + Math.cos(a) * 46, sy = boss.y - 54 + Math.sin(a) * 24;
    const landD = 120 + E.rng() * 140;
    const lx = clamp(boss.x + Math.cos(a) * landD, 48, MAP_W - 48);
    const ly = clamp(boss.y + Math.sin(a) * landD, 48, MAP_H - 48);
    const sl = stageMap.resolveCircleCollision(lx, ly, 16);
    const v = spawnConservatoryEnemy("gorgon_viper", sx, sy);
    if (!v) continue;
    v.maxHp = 35; v.hp = 35;
    v.tossSX = sx; v.tossSY = sy;
    v.tossEX = isWalkableAt(sl.x, sl.y) ? sl.x : boss.x;
    v.tossEY = isWalkableAt(sl.x, sl.y) ? sl.y : boss.y;
    v.tossDur = 0.42; v.tossT = 0.42; v.tossZ = 18;
  }
  spawnDryaBurst(boss.x, boss.y - 80, 12, 1.2);
}
function triggerConservatoryCoilSlam(boss) {
  cvBoss.fx.push({ kind: "coil-slam", x: boss.x, y: boss.y, r: 30, maxR: 265, dmg: 8, t: 0, dur: 0.58, hitHero: false });
  spawnDryaBurst(boss.x, boss.y - 30, 22, 1.7);
  dryaPopup(boss.x, boss.y - boss.info.h - 10, "COIL SLAM!", "#9be86a");
  cvBoss.events.coilSlam++;
}
function petrifyConservatoryHero(sec) {
  if (mode !== "play") return false;
  if (cvBoss.petrifyImmuneT > 0 || conservatoryRun.heroIframe > 0) return false;
  cvBoss.petrifyT = Math.max(cvBoss.petrifyT, sec || CV_BOSS_CFG.petrifySec);
  cvBoss.petrifyCount++;
  cvBoss.events.petrify++;
  hero.vx = 0; hero.vy = 0; hero.moving = false;
  spawnDryaBurst(hero.x, hero.y - DRYA_H * 0.45, 14, 1.1);
  dryaPopup(hero.x, hero.y - DRYA_H - 34, "PETRIFIED!", "#d8ffe0");
  return true;
}
function cvOnGorgonDefeated(e) {
  despawnConservatoryVipers();
  cvBoss.victory = true;
  cvBoss.victoryTime = combat.time;
  cvBoss.petrifyT = 0;
  combat.victory = true;
  combat.victoryTime = combat.time;
  markStageCleared("conservatory");
  mode = "victory";
  dryaBanner(CV_BOSS_CFG.slainBanner, 5);
  spawnDryaBurst(e.x, e.y - 80, 28, 1.8);
}
function cvOnGorgonHit(e, dealt) {
  if (e.role !== "final" || !CV_BOSS_CFG) return;
  if (e.staggerT > 0) return;
  e.poise -= dealt;
  e.poiseIdle = 0;
  if (e.poise <= 0) {
    e.poise = 0;
    e.staggerT = CV_BOSS_CFG.staggerSec;
    e.state = "stagger"; e.stateT = 0;
    cvBoss.events.staggers++;
    dryaPopup(e.x, e.y - e.info.h - 18, "STAGGERED", "#ffb13c");
  }
}
function cvInArc(hx, hy, ox, oy, angle, radius, arcSpan, pad) {
  const d = Math.hypot(hx - ox, hy - oy);
  return d <= radius + HERO_RADIUS * 0.5 && Math.abs(angDiff(Math.atan2(hy - oy, hx - ox), angle)) <= arcSpan / 2 + pad;
}
function cvGorgonCommit(e) {
  const atk = e.atk;
  if (!atk) return;
  const hx = hero.x, hy = hero.y - 20;
  if (atk.id === "gorgon-glare") {
    cvBoss.events.glare++;
    cvBoss.fx.push({ kind: "glare", x: e.x, y: e.y - 28, angle: e.aimA, radius: atk.radius, arcSpan: atk.arcSpan, t: 0, dur: 0.30 });
    if (cvInArc(hx, hy, e.x, e.y - 28, e.aimA, atk.radius, atk.arcSpan, 0.14)) {
      petrifyConservatoryHero(CV_BOSS_CFG.petrifySec);
      hurtDryaHero(atk.damage, e.x, e.y);
    }
    return;
  }
  if (atk.id === "gorgon-snakes") {
    cvBoss.events.snakes++;
    spawnConservatoryVipers(e, e.aimA);
    return;
  }
  if (atk.id === "gorgon-spear") {
    cvBoss.events.spear++;
    const lx = e.x + Math.cos(e.aimA) * 56, ly = e.y + Math.sin(e.aimA) * 56;
    const sl = stageMap.resolveCircleCollision(lx, ly, e.r);
    e.x = sl.x; e.y = sl.y;
    cvBoss.fx.push({ kind: "spear", x: e.x, y: e.y - 45, angle: e.aimA, radius: atk.radius, arcSpan: atk.arcSpan, t: 0, dur: 0.28 });
    spawnDryaBurst(e.x + Math.cos(e.aimA) * 90, e.y - 45 + Math.sin(e.aimA) * 90, 12, 1.3);
    if (cvInArc(hx, hy, e.x, e.y, e.aimA, atk.radius, atk.arcSpan, 0.2)) hurtDryaHero(atk.damage, e.x, e.y);
    return;
  }
  if (atk.id === "gorgon-slither") {
    cvBoss.events.slither++;
    e.laneHit = false; e.laneDmg = atk.damage;
    e.dashDx = Math.cos(e.aimA); e.dashDy = Math.sin(e.aimA);
    spawnDryaBurst(e.x, e.y - 24, 10, 1.1);
  }
}
function stepConservatoryGorgonAI(e, dt, dist, nx, ny) {
  const B = CV_BOSS_CFG;
  if (e.gorgonPhase === 1 && e.hp <= e.maxHp * B.phase2Ratio) {
    e.gorgonPhase = 2;
    e.coilSlamCd = 9.0;
    dryaBanner(B.phase2Banner + "  -  " + B.phase2Sub, 4.0);
    triggerConservatoryCoilSlam(e);
  }
  if (e.staggerT > 0) {
    e.staggerT = Math.max(0, e.staggerT - dt);
    if (e.staggerT <= 0) {
      e.poise = B.poise; e.poiseIdle = 0;
      e.state = "chase"; e.stateT = 0;
    }
    return [0, 0];
  }
  if (e.poise < B.poise) {
    e.poiseIdle += dt;
    if (e.poiseIdle >= B.poiseRecoverSec) { e.poise = B.poise; e.poiseIdle = 0; }
  }
  if (e.hp < e.maxHp) {
    e.regenAccum += B.regenPerSec * dt;
    if (e.regenAccum >= 1) {
      const whole = Math.floor(e.regenAccum);
      e.regenAccum -= whole;
      e.hp = Math.min(e.maxHp, e.hp + whole);
    }
    e.regenFxT += dt;
    if (e.regenFxT >= 0.85) {
      e.regenFxT = 0;
      spawnDryaBurst(e.x + (E.rng() - 0.5) * 50, e.y - e.info.h * 0.55, 2, 0.5);
    }
  }
  if (e.gorgonPhase >= 2 && e.state === "chase") {
    e.coilSlamCd -= dt;
    if (e.coilSlamCd <= 0) {
      triggerConservatoryCoilSlam(e);
      e.coilSlamCd = 9.5;
    }
  }
  const attacks = cvBossAttacks();
  if (e.state === "windup") {
    e.stateT += dt;
    if (e.stateT >= e.atk.windupSec) {
      cvGorgonCommit(e);
      e.state = e.atk.id === "gorgon-slither" ? "dash" : "commit";
      e.stateT = 0;
    }
    return [0, 0];
  }
  if (e.state === "dash") {
    e.stateT += dt;
    const mv = [e.dashDx * e.atk.dashSpeed, e.dashDy * e.atk.dashSpeed];
    if (!e.laneHit) {
      const d = Math.hypot(hero.x - e.x, hero.y - e.y);
      if (d <= e.atk.width * 0.5 + HERO_RADIUS) {
        e.laneHit = true;
        hurtDryaHero(e.laneDmg || e.atk.damage, e.x, e.y);
      }
    }
    if (e.stateT >= e.atk.commitSec) { e.state = "recover"; e.stateT = 0; }
    return mv;
  }
  if (e.state === "commit") {
    e.stateT += dt;
    if (e.stateT >= e.atk.commitSec) { e.state = "recover"; e.stateT = 0; }
    return [0, 0];
  }
  if (e.state === "recover") {
    e.stateT += dt;
    if (e.stateT >= e.atk.recoverySec) {
      e.state = "chase"; e.stateT = 0;
      e.atkIdx = (e.atkIdx + 1) % Math.max(1, attacks.length);
      e.atkCd = 0.25;
    }
    return [0, 0];
  }
  const next = attacks[e.atkIdx % Math.max(1, attacks.length)];
  if (next && e.atkCd <= 0 && dist <= next.range) {
    e.atk = next;
    e.state = "windup"; e.stateT = 0;
    e.aimA = Math.atan2((hero.y - 20) - e.y, hero.x - e.x);
    e.facing = Math.cos(e.aimA) < 0 ? -1 : 1;
    return [0, 0];
  }
  return [nx * e.st.speed, ny * e.st.speed];
}
function stepConservatoryBossFx(dt) {
  if (!CV_BOSS_CFG) return;
  if (cvBoss.petrifyImmuneT > 0) cvBoss.petrifyImmuneT = Math.max(0, cvBoss.petrifyImmuneT - dt);
  if (cvBoss.petrifyT > 0) {
    cvBoss.petrifyT = Math.max(0, cvBoss.petrifyT - dt);
    if (cvBoss.petrifyT <= 0) {
      cvBoss.petrifyImmuneT = CV_BOSS_CFG.petrifyGraceSec;
      spawnDryaBurst(hero.x, hero.y - DRYA_H * 0.45, 16, 1.2);
      dryaPopup(hero.x, hero.y - DRYA_H - 10, "SHATTERED!", "#d8ffe0");
    }
  }
  for (let i = cvBoss.fx.length - 1; i >= 0; i--) {
    const fx = cvBoss.fx[i];
    fx.t += dt;
    if (fx.kind === "coil-slam") {
      fx.r = lerp(30, fx.maxR, clamp(fx.t / fx.dur, 0, 1));
      if (!fx.hitHero) {
        const d = Math.hypot(hero.x - fx.x, hero.y - fx.y);
        if (Math.abs(d - fx.r) <= 28) { fx.hitHero = true; hurtDryaHero(fx.dmg, fx.x, fx.y); }
      }
    }
    if (fx.t >= fx.dur) cvBoss.fx.splice(i, 1);
  }
}
function stepConservatoryVictory() {
  if (mode !== "victory") return;
  const vl = victoryButtonsLayout("conservatory");
  if (victoryPointer.clicked) {
    const c = victoryPointer.clicked; victoryPointer.clicked = null;
    if (ptInRect(c.x, c.y, vl.retryBtn)) { retryConservatoryRun(); return; }
    if (ptInRect(c.x, c.y, vl.menuBtn)) { navigateToStageSelect(); return; }
  }
  if (input.pressed("pick1") || input.pressed("retry")) { retryConservatoryRun(); return; }
  if (input.pressed("pick2")) navigateToStageSelect();
}
function drawConservatoryGorgonTelegraphs() {
  const boss = cvActiveGorgon();
  if (!boss || boss.state !== "windup" || !boss.atk) return;
  const t = boss.atk;
  const p = clamp(boss.stateT / Math.max(0.01, t.windupSec), 0, 1);
  if (t.kind === "lane") {
    const len = t.length || 340, wid = t.width || 68;
    const cx = boss.x + Math.cos(boss.aimA) * len * 0.5;
    const cy = boss.y + Math.sin(boss.aimA) * len * 0.5;
    withTransform(ctx, cx, cy, boss.aimA, 1, 1, () => {
      drawRect(ctx, -len * 0.5, -wid * 0.5, len, wid, "rgba(70, 216, 125, 0.22)", 0.35 + 0.45 * p);
      drawStrokeRect(ctx, -len * 0.5, -wid * 0.5, len, wid, { color: "#9be86a", width: 3 });
    });
    nameTag(ctx, boss.x, boss.y - boss.info.h - 28, "TAIL SLITHER!", "#9be86a", { font: "bold 13px Georgia, serif" });
    return;
  }
  const col = t.id === "gorgon-glare" ? "#b8ffbe" : t.id === "gorgon-spear" ? "#e8c36a" : "#7dffb0";
  drawArcStroke(ctx, boss.x, boss.y, t.radius, boss.aimA - t.arcSpan / 2, boss.aimA + t.arcSpan / 2, { color: col, width: 4, alpha: 0.55 + 0.4 * p });
  if (t.id === "gorgon-glare") {
    drawArcStroke(ctx, boss.x, boss.y, t.radius * 0.72, boss.aimA - t.arcSpan / 2, boss.aimA + t.arcSpan / 2, { color: "#58e88a", width: 3, alpha: 0.8 });
    nameTag(ctx, boss.x, boss.y - 120, "VENOM GLARE!", "#b8ffbe", { font: "bold 13px Georgia, serif" });
  } else if (t.id === "gorgon-spear") {
    drawArcStroke(ctx, boss.x, boss.y, t.radius * 0.88, boss.aimA - t.arcSpan / 2, boss.aimA + t.arcSpan / 2, { color: "#f5e3a3", width: 2.5, alpha: 0.85 });
    nameTag(ctx, boss.x, boss.y - boss.info.h - 28, "BRIAR TRIDENT!", "#e8c36a", { font: "bold 13px Georgia, serif" });
  } else if (t.id === "gorgon-snakes") {
    nameTag(ctx, boss.x, boss.y - boss.info.h - 28, "BRIAR VIPERS!", "#7dffb0", { font: "bold 13px Georgia, serif" });
  }
}
function drawConservatoryGorgonFx() {
  for (let i = 0; i < cvBoss.fx.length; i++) {
    const fx = cvBoss.fx[i];
    const p = clamp(fx.t / fx.dur, 0, 1);
    const fade = 1 - p;
    if (fx.kind === "glare") {
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * (0.45 + 0.55 * p), fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#d8ffe0", width: 14 * fade + 3, alpha: 0.88 * fade });
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * (0.3 + 0.55 * p), fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#46d87d", width: 7 * fade + 2, alpha: 0.78 * fade });
    } else if (fx.kind === "spear") {
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * 0.92, fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#e8c36a", width: 12 * fade + 3, alpha: 0.9 * fade });
      drawArcStroke(ctx, fx.x, fx.y, fx.radius * 0.82, fx.angle - fx.arcSpan / 2, fx.angle + fx.arcSpan / 2, { color: "#b8ffbe", width: 5 * fade + 2, alpha: 0.9 * fade });
    } else if (fx.kind === "coil-slam") {
      drawEllipseStroke(ctx, fx.x, fx.y, fx.r, fx.r * 0.78, { color: "#46d87d", width: 9 * fade + 3, alpha: 0.9 * fade });
      drawEllipseStroke(ctx, fx.x, fx.y, fx.r * 0.9, fx.r * 0.7, { color: "#e8c36a", width: 4 * fade + 1.5, alpha: 0.8 * fade });
    }
  }
}
function drawConservatoryPetrify(hx, hy) {
  if (cvBoss.petrifyT <= 0 || !CV_BOSS_CFG) return;
  const frac = clamp(cvBoss.petrifyT / CV_BOSS_CFG.petrifySec, 0, 1);
  drawEllipseStroke(ctx, hx, hy - 2, 34, 15, { color: "#b8ffbe", width: 3.5, alpha: 0.92 });
  drawEllipseStroke(ctx, hx, hy - DRYA_H * 0.48, 30, 44, { color: "#46d87d", width: 3, alpha: 0.85 });
  drawArcStroke(ctx, hx, hy - DRYA_H * 0.48, 42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, { color: "#e8c36a", width: 4, alpha: 0.95 });
  nameTag(ctx, hx, hy - DRYA_H - 18, "PETRIFIED " + cvBoss.petrifyT.toFixed(1) + "s", "#d8ffe0", { font: "bold 12px Georgia, serif" });
}
function conservatoryBannerLayout(text) {
  // Keep Stage 3 banners inside the gap between the left HUD (ends x=280) and the minimap (starts x=770).
  const leftLimit = 288, rightLimit = 762, avail = rightLimit - leftLimit;
  const s = String(text || "");
  const fontPx = s.length * 8.2 + 28 <= avail ? 12 : (s.length * 6.9 + 28 <= avail ? 10 : 9);
  const est = s.length * (fontPx === 12 ? 8.2 : fontPx === 10 ? 6.9 : 6.2);
  const bw = Math.min(avail, Math.max(400, Math.ceil(est + 28)));
  const bx = Math.round(clamp(VIEW_W / 2 - bw / 2, leftLimit, rightLimit - bw));
  const by = (CV_BOSS_CFG && cvActiveGorgon()) ? 102 : 48;
  return { x: bx, y: by, w: bw, h: 28, right: bx + bw, fontPx, estTextW: Math.ceil(est), avail, leftLimit, rightLimit };
}
function conservatoryBossHudLayout() {
  const leftLimit = 288, rightLimit = 762, avail = rightLimit - leftLimit;
  const bw = Math.min(448, avail);
  const bx = Math.round((leftLimit + rightLimit - bw) / 2);
  const by = 44, bh = 52;
  return { x: bx, y: by, w: bw, h: bh, right: bx + bw, leftLimit, rightLimit, phase2Label: "PHASE II · CANOPY FURY" };
}
function drawConservatoryBossHudBar() {
  const boss = cvActiveGorgon();
  if (!boss || !CV_BOSS_CFG) return;
  const pal = STAGE.palette;
  const hl = conservatoryBossHudLayout();
  const bx = hl.x, by = hl.y, bw = hl.w, bh = hl.h;
  drawRect(ctx, bx, by, bw, bh, "rgba(4, 16, 10, 0.92)");
  drawStrokeRect(ctx, bx, by, bw, bh, { color: pal.hudBorder || "#e8c36a", width: 1.8 });
  drawStrokeRect(ctx, bx + 3, by + 3, bw - 6, bh - 6, { color: "#2d6b47", width: 1 });
  nameTag(ctx, bx + 12, by + 14, CV_BOSS_CFG.name, "#ecfff2", { font: "bold 12px Georgia, serif", align: "left" });
  nameTag(ctx, bx + bw - 12, by + 14, boss.gorgonPhase >= 2 ? hl.phase2Label : "PHASE I", boss.gorgonPhase >= 2 ? "#9be86a" : "#e8c36a", { font: "bold 10px Georgia, serif", align: "right" });
  drawBar(ctx, bx + 12, by + 22, bw - 24, 13, boss.hp / boss.maxHp, { bg: "rgba(4, 18, 10, 0.95)", fill: boss.gorgonPhase >= 2 ? "#7dffb0" : "#34a862" });
  nameTag(ctx, bx + bw / 2, by + 29, Math.ceil(boss.hp) + " / " + boss.maxHp, "#ecfff2", { font: "bold 10px Georgia, serif" });
  const stg = cvBossStaggered(boss);
  const armPct = Math.round(cvBossArmor(boss) * 100);
  nameTag(ctx, bx + 12, by + 44, stg ? "STAGGERED · ARMOR BROKEN" : "ARMOR " + armPct + "%", stg ? "#ffb13c" : "#d8f0dd", { font: "bold 10px Georgia, serif", align: "left" });
  nameTag(ctx, bx + bw - 12, by + 44, stg ? "REGEN PAUSED" : "REGEN +" + CV_BOSS_CFG.regenPerSec + "/s", stg ? "#ffb13c" : "#9be86a", { font: "bold 10px Georgia, serif", align: "right" });
}
function drawConservatoryBossDots() {
  for (const e of enemies) {
    if (e.dead || (e.role !== "final" && e.role !== "gorgon_viper")) continue;
    const dx = MM_X + (e.x / MAP_W) * MM_W, dy = MM_Y + (e.y / MAP_H) * MM_H;
    if (e.role === "final") {
      drawRect(ctx, dx - 4, dy - 4, 8, 8, "#58e88a");
      drawStrokeRect(ctx, dx - 5.5, dy - 5.5, 11, 11, { color: "#e8c36a", width: 1.2 });
    } else {
      drawRect(ctx, dx - 2, dy - 2, 4, 4, "#9be86a");
    }
  }
}
function drawConservatoryVictoryOverlay() {
  const B = CV_BOSS_CFG || {};
  const pal = STAGE.palette;
  drawRect(ctx, 0, 0, VIEW_W, VIEW_H, "rgba(3, 12, 7, 0.78)");
  const vl = victoryButtonsLayout("conservatory");
  const { x: px, y: py, w: pw, h: ph } = vl.panel;
  drawRect(ctx, px, py, pw, ph, "rgba(4, 18, 10, 0.96)");
  drawStrokeRect(ctx, px, py, pw, ph, { color: "#ffd166", width: 2.5 });
  drawStrokeRect(ctx, px + 6, py + 6, pw - 12, ph - 12, { color: "#2d6b47", width: 1.5 });
  nameTag(ctx, VIEW_W / 2, py + 40, "FINAL VICTORY", "#ffd166", { font: "bold 30px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 72, B.victoryBossLine || "THE OVERGROWN GORGON SLAIN", "#9be86a", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 96, "ALL THREE STAGES CONQUERED  ·  BOOBA SURVIVORS COMPLETE", "#cce8d4", { font: "12px Georgia, serif" });
  const t = cvBoss.victoryTime || combat.time;
  const mm = Math.floor(t / 60), ss = Math.floor(t % 60);
  const xs = conservatoryRun.xp ? conservatoryRun.xp.snapshot() : { level: 1 };
  const sy = py + 140;
  drawRect(ctx, px + 36, sy - 22, pw - 72, 46, "rgba(6, 26, 14, 0.85)");
  drawStrokeRect(ctx, px + 36, sy - 22, pw - 72, 46, { color: "#4d9e6a", width: 1.2 });
  nameTag(ctx, VIEW_W / 2 - 184, sy - 6, "TIME", "#e8c36a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 184, sy + 11, mm + ":" + String(ss).padStart(2, "0"), "#ecfff2", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 92, sy - 6, "LEVEL", "#e8c36a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 - 92, sy + 11, "LV " + xs.level, "#ecfff2", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, sy - 6, "KILLS", "#e8c36a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, sy + 11, String(conservatoryRun.kills), "#ecfff2", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 92, sy - 6, "GOLD", "#e8c36a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 92, sy + 11, String(metaSummaryGold()), "#ecfff2", { font: "bold 16px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 184, sy - 6, "BEST", "#e8c36a", { font: "bold 10px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2 + 184, sy + 11, fmtRunTime(metaSummaryBest()), "#ecfff2", { font: "bold 16px Georgia, serif" });
  const cleared = getClearedStages();
  const cCount = STAGE_ORDER.filter((id) => cleared[id]).length;
  nameTag(ctx, VIEW_W / 2, py + 194, cCount === 3 ? "★  I. SCARLET NAVE   ·   II. GLACIAL CLOISTER   ·   III. CONSERVATORY  ★" : "STAGE III CONQUERED  (" + cCount + " / 3 STAGES CLEARED)", "#ffd166", { font: "bold 11px Georgia, serif" });
  const ptr = levelUpPointer();
  const rb = vl.retryBtn;
  const rhov = ptr.active && ptInRect(ptr.x, ptr.y, rb);
  drawRect(ctx, rb.x, rb.y, rb.w, rb.h, rhov ? "#124228" : "#0b2e1b");
  drawStrokeRect(ctx, rb.x, rb.y, rb.w, rb.h, { color: rhov ? "#ecfff2" : "#e8c36a", width: 2 });
  nameTag(ctx, rb.x + rb.w / 2, rb.y + rb.h / 2 + 1, rb.label, "#ecfff2", { font: "bold 14px Georgia, serif" });
  const mb = vl.menuBtn;
  const mhov = ptr.active && ptInRect(ptr.x, ptr.y, mb);
  drawRect(ctx, mb.x, mb.y, mb.w, mb.h, mhov ? "#124228" : "#0b2e1b");
  drawStrokeRect(ctx, mb.x, mb.y, mb.w, mb.h, { color: mhov ? "#fff0b8" : "#ffd166", width: 2 });
  nameTag(ctx, mb.x + mb.w / 2, mb.y + mb.h / 2 + 1, mb.label, "#fff0b8", { font: "bold 14px Georgia, serif" });
  nameTag(ctx, VIEW_W / 2, py + 296, "R / 1: PLAY AGAIN   ·   2: STAGE SELECT", "#b8d8c2", { font: "11px Georgia, serif" });
}
function conservatoryBossReport() {
  const b = cvActiveGorgon();
  const vipers = enemies.filter((e) => !e.dead && e.role === "gorgon_viper");
  const regular = enemies.filter((e) => !e.dead && e.role !== "final" && e.role !== "gorgon_viper" && !e.enforcer);
  return {
    alive: !!b,
    boss: b ? {
      id: b.id, name: b.info.name, hp: b.hp, maxHp: b.maxHp, phase: b.gorgonPhase || 1,
      armor: cvBossArmor(b), baseArmor: CV_BOSS_CFG ? CV_BOSS_CFG.armor : 0, staggered: cvBossStaggered(b),
      poise: b.poise, regenPerSec: CV_BOSS_CFG ? CV_BOSS_CFG.regenPerSec : 0, state: b.state,
      x: +b.x.toFixed(1), y: +b.y.toFixed(1), dist: +Math.hypot(b.x - hero.x, b.y - hero.y).toFixed(1),
      w: b.info.w, h: b.info.h, spriteLoaded: !!IMG.overgrownGorgon,
      spriteNat: IMG.overgrownGorgon ? [IMG.overgrownGorgon.naturalWidth || IMG.overgrownGorgon.width, IMG.overgrownGorgon.naturalHeight || IMG.overgrownGorgon.height] : null,
    } : null,
    vipers: vipers.map((v) => ({ id: v.id, hp: v.hp, maxHp: v.maxHp, x: +v.x.toFixed(1), y: +v.y.toFixed(1), spriteLoaded: !!IMG.briarViper })),
    activeVipers: vipers.length,
    regularMobs: regular.length,
    petrifyT: +cvBoss.petrifyT.toFixed(2),
    petrifyImmuneT: +cvBoss.petrifyImmuneT.toFixed(2),
    petrifyCount: cvBoss.petrifyCount,
    victory: cvBoss.victory || mode === "victory",
    victoryTime: +cvBoss.victoryTime.toFixed(2),
    mode,
    level: conservatoryRun.xp ? conservatoryRun.xp.snapshot().level : 1,
    time: +combat.time.toFixed(2),
    hybridGate: CV_BOSS_CFG ? { level: CV_BOSS_CFG.hybridGate.level, time: CV_BOSS_CFG.hybridGate.timeSec, finalSpawned: cvBoss.spawned, reason: cvBoss.reason } : null,
    events: { ...cvBoss.events },
    banner: conservatoryRun.bannerT > 0 ? conservatoryRun.bannerText : null,
    hudLayout: {
      bossBar: conservatoryBossHudLayout(),
      banner: (conservatoryRun.bannerT > 0 && conservatoryRun.bannerText && mode !== "levelup" && mode !== "victory")
        ? conservatoryBannerLayout(conservatoryRun.bannerText)
        : null,
    },
    music: STAGE.music,
  };
}

