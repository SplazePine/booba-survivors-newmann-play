# Booba Survivors — Newmann Engine Wishlist

## 1. Dungeon & Map Self-Analysis Tool (`survivors-map` Bot Sight + Headless Run Analyzer)
**Requested:** 2026-12-20 (after shipping Chapter I Crimson on Engine Front Door v1.8 `survivors-map-v1` `classic-dungeon`).
**Why:** Moving off flat open arenas onto Jaquayed dungeons and braided caverns introduces corridor feel, chokepoint crowding, wall-snagging, flow-field eddies, spawn distribution, and POI/shortcut pacing that cannot be judged by `0 errors` alone. We need the same visual + headless self-analysis rigor that Bot Sight (`?cam=1`) brought to combat.

### A. Visual Bot-Sight Overlay (`?cam=1` / `map.drawDebugOverlay(ctx, camera, opts)`)
- **Live Flow-Field Vector Grid:** Directional arrows sampled every 1–2 cells, color-coded by distance gradient, to spot dead zones, eddies, or stale cells after barricade breaks.
- **SDF Clearance / Pinch-Point Heatmap:** Contour bands flagging tight clearances (`< 2.2x` player radius or `< 2.5x` brute/boss radius) where large units can wedge.
- **Enemy Snag / Stuck Tracker:** Live warning rings over any enemy with net displacement `< 15%` of `speed * dt` over `1.0–1.5s` outside melee range, plus persistent snag hotspot markers `(x, y, cell, role, wallNormal)`.
- **Spawn-Point Inspector:** Recent `resolveSpawnPoint()` accepted (green) vs. rejected/fallback (yellow/red) markers with player-distance & viewport checks.
- **Chokepoint & Crowd-Density Overlay:** Cell-level saturation heat showing whether enemies flank across Jaquayed loops or funnel into one single-file choke.
- **POI & Barricade Telemetry:** Trigger radii, guidance-ping timers, barricade HP/state, and live shortest-path distance before/after breaking shortcut barricades.
- **Compact Diagnostic HUD Strip:** `explored%`, `enemiesInWall`, `stuckRatio`, `flowRebuilds/s`, `spawnFallbackRate`, `chokepointPeakDensity`, `wallSlideRatio`, `poisCollected/total`.

### B. Headless Self-Analysis & Scoring API (`map.createRunAnalyzer()` / `verifySurvivorsMap` extensions)
- Structured JSON + compact summary pass/fail report for Playwright/CI:
  1. **Hard Geometry Safety:** `enemiesInWalls === 0`, `playerInWalls === 0`, `wallSpawnClips === 0`.
  2. **Navigation & Snag Feel:** `stuckEnemyRatio < 0.02`, `maxStuckDurationSec`, `wallSlideRatio`, top-5 snag `(x, y)` hotspots.
  3. **Jaquaying & Shortcut Effectiveness:** Multi-corridor flank count (`>= 2` distinct approach vectors during waves) and `shortcutGainRatio` when barricades break.
  4. **Chokepoint Fairness & Kiting Space:** `avgLocalWalkableRadius` and `cornerTrapEvents` (`< 60°` escape arc) during Rings 3–6.
  5. **Exploration & POI Pacing:** Time to first POI, `explored%` at Ring 3 / Ring 6, Boss Den reachability, guidance-ping firings.
  6. **Spawn Distribution Fairness:** `spawnFallbackRate`, off-screen %, and distance-band histogram.
- Optional top-down run-summary heatmap export (player path, death heat, snag hotspots, explored fog) for fast visual review.

## 2. `survivors-map` Visual & Lore Upgrades (from Live Scarlet Nave Playtest)
1. **Textured Sprite-Tiling Hooks in `map.drawMap(ctx, camera, { sprites, theme })`:** Allow passing Sprite Maker floor tiles, wall/trim sprites, ornate breakable barricade sprites, and POI/pillar sprites so `game.js` stays `draw=0` while dungeons match our high-res gothic art instead of flat solid color blocks.
2. **Customizable Per-Chapter POI & Boss Den Labels:** Allow `poiLabels` and `bossDenLabel` in `createSurvivorsMap()` options so `classic-dungeon` doesn't show Mud Burrow's default `"HATCHERY RELIC CHEST"` in Crimson's Scarlet Nave (or Vespera's Cloister / Drya's Conservatory).


## Status update — Engine Front Door v1.9 (`survivors-map-v1.1`) wired into Crimson (local audit, 2026-12-20, not deployed)
- **Delivered & verified (engine side):** per-chapter `poiLabels` / `bossDenLabel` (Crimson now shows COVENANT RELIQUARY, CRIMSON RELIQUARY, BLOOD ALTAR OF HASTE / MIGHT, SANCTUM OF THE ABBOT), textured `drawMap` sprite hooks (Crimson floor + walls use the adopted gothic `floor-tile.png`), `computeEnemyStep` anti-snag navigation, `createRunAnalyzer` + `renderSummaryHeatmap`, `benchmarkSurvivorsMapSeeds` (classic-dungeon / hybrid-ruin / mud-burrow 10/10 seeds pass).
- **Engine gap found — Bot Sight map overlay placement:** `E.debug.attachMap` draws `map.drawDebugOverlay` inside `E.debug.draw`, which runs in screen space, and passes `engine.camera.x/y` (the camera CENTER) as the top-left. In Booba Survivors the automatic overlay lands off-view. `game.js` also calls `DBG.drawOverlay`, which keeps the original unwrapped `draw`. Workaround in game: Crimson calls `DBG.draw` and additionally draws `map.drawDebugOverlay` inside the world camera transform when `?cam=1`. Ask Systems Specialist to make the attachMap hook accept a camera top-left / screen-vs-world option and wrap `drawOverlay` too.
- **Overlay readability:** the diagnostic HUD strip is drawn at the top of the view and is hidden behind the game HUD + Bot Sight log panel; spawn pins / snag markers / POI markers only show when present in view.
- **Gameplay findings from self-analysis (route-dependent, grade varied PASS / WARN / FAIL across repeat runs):** stuck-enemy ratio 1.3%–5.1% (warn > 2%), max stuck duration up to 3.6–6.1 s, recurring snag hotspots around cells (33–35, 57–59) and (26, 59); corner-trap events 0–10; one earlier run logged 59 enemy-in-wall samples (later runs 0). Player never collected a POI or broke a barricade in the ~35–42 s scripted kiting runs (explored ~23–25%, guidance pings fire 750–1450 times), so POI/shortcut pacing is still unmeasured.
- **Still open:** dedicated wall / barricade / pillar textures (none adopted yet; pillar.png and brazier.png are tall props), textured minimap, and extending maps to Vespera / Drya (still flat arenas).

## Status update — Columns removed (survivors-map-v1.2 `pillars: false` / `rockIslands: false`, 2026-12-20)
- **Shipped by Systems Specialist:** `createSurvivorsMap(config)` now accepts `pillars: false` and `rockIslands: false` (survivors-map-v1.2 re-sealed, Front Door v1.10). Re-vendored `vendor/survivors-map.js` book-identical.
- **Integrated:** Crimson's Scarlet Nave passes `pillars: false, rockIslands: false`; all column landmarks on every stage (Scarlet Nave dungeon columns, Glacial Cloister obelisks, Overgrown Conservatory briar columns, legacy arena rings) and the column drawing branch, column tile sprite and foreground column cap were removed. Unused column PNGs stay in `assets/` for provenance.

- **Smart Critters v1.3 (`ambient-critters.js`) in Engine Front Door:** `book/smart-critters-v1.3-ambient-20261213/generic/ambient-critters.js` is not yet vendored in Engine Front Door v1.16 (32 files). Vespera's Glacial Cloister currently drives its 6 non-combat alcove frost-wisp critters via vendored `vendor/entity-behaviors.js` (`patrol` + `hopBob`). Vendor `ambient-critters.js` into Front Door v1.17 for terrain-aware wander/flee/perch critters.

---

## Smart Tile v1.2.1 Runtime Normal & Specular Tuning
**Requested:** 2026-12-21 (during Scarlet Nave visual fidelity unification on Front Door v1.16).
**Why:** vendor/smart-tile.js already uploads atlas_a and atlas_b with gl.LINEAR, but FLOOR_FRAG_SHADER has no runtime normalAmplitude or specularScale uniform options on createSmartTileBridge. Exposing { normalAmplitude, specularScale } would let games dial in smooth painted stone vs. crisp relief per biome without having to smooth source tiles and recompile packs.

---

## Smart Tile v1.2.1 Native Painted Room Plate / Lighting-Only Overlay Mode
**Requested:** 2026-12-21 (during Scarlet Nave Hades/Bastion 2x2 Painted Room Plate upgrade on Front Door v1.16).
**Why:** vendor/smart-tile.js currently composites WebGL2 Smart Tile output through combineAB(A, B, W) over a solid floor mask, requiring games that use high-resolution non-repeating painted room plates to blend via translucent floor plates + borderless SmartTilePack sources. Adding a native `{ roomPlate, overlayMode: 'lightingAndWear' }` option on `createSmartTileBridge` would let the WebGL2 shader multiply/screen dynamic 10+6 lights, Slot 2 animated caustics, and combat wear directly over a high-res painted room texture in a single GPU pass.

---

## Smart Tile v1.2.1 Debug View 5 Lit-Luminance Readout
**Requested:** 2026-12-22 (Visual Polish Pass 1; reverted to the book copy 2026-12-22 so the Root & Reach seal could pass engine coverage).
**Why:** Visual Polish Pass 1 changed the Debug View 5 (uDebug == 5) branch in vendor/smart-tile.js from "float Ls = lstar(albRaw);" to "float Ls = lstar(col);", so the L* heatmap and red out-of-range flag measured the lit floor instead of the raw albedo. Because vendor/ must stay book-identical, that one-line edit was reverted (backup: /workspace/booba-visual-polish-seal/smart-tile.js.pass1-debug5, sha256 787234af...0038). Promote the lit lstar(col) Debug View 5 readout into the next sealed engine book update when /workspace/newmann-engine comes off standby.

---

## Combat pass: Scarlet Covenant enemies + Crimson evolving attacks (2026-12-23)
- **Effects System v2 lighter-blend sparks are costly under software rendering:** the Effects System v2 particle "spark" shape uses a per-particle lighter composite plus anti-aliased ring strokes, which cost about 30-50 ms per frame in software-rendered Chrome during dense combat. The game draws the same crimson sparks, death embers and shockwave rings as tiny pooled rects / ellipse strokes via Spatial Grid v1 `createPool` + Sprite System `drawRect` / `drawEllipseStroke`. A lighter-weight Effects v2 spark/ring path (batched, no per-particle composite switch) would let games use Effects v2 directly in dense swarms.
- **Telegraph crowding:** `drawTelegraphs` draws every active lane and circle telegraph at full strength, so in dense swarms the amber lanes overlap into a busy web around Crimson. An option for fading older telegraphs or capping simultaneous telegraph opacity would help readability.
- **Attack-tier VFX art:** Crimson's higher cleave tiers layer the registered slash-arc sprite with procedural arc strokes. Fresh Grok Imagine attack-tier VFX sprites (per-tier slash crescents, sigil halos, bolt trails) would be a good next polish step for richer tier looks.

---

## Enforcer pass: Enforcer class + Iron Golem (2026-12-23)
- **Native `enforcer` archetype in `enemy-roles.js`:** Enemy Roles v1 has five base archetypes (`fodder`, `bruiser`, `ranged`, `dasher`, `miniboss`). Enforcers currently borrow `baseRole: "miniboss"` for the >= 0.65 s windup floor and full state machine, and the game keeps its own `ENFORCER_DEFS` registry (spawn rule such as player level, `enforces` system tags like `movement` / `anti-melee`, per-attack commit hooks). A native `enforcer` archetype with `enforces` tags and spawn-condition hooks (player level, build stats) would let the engine schedule and describe Enforcers directly.
- **Native persistent floor hazards in `survivors-map.js`:** Iron Golem's abyss pits are tracked and drawn by the game. Survivors Map does not know about stamped pits, so its flow-field navigation, `resolveSpawnPoint` spawn checks and wall clearance ignore them. A native persistent floor-hazard registry (pitfalls / lethal craters) would let navigation and spawn checks account for stamped pits automatically.
- **Enforcer animation art:** Iron Golem is one Grok Imagine sprite with a subtle heavy hop. Optional Grok Imagine multi-frame slam / stomp animation frames, plus crack decals for the pound impact, would make Enforcer attacks read even better.

---

## HD pass: HiDPI rendering + HD art re-cut (2026-12-24 / 2026-12-25)
- **HiDPI / DPR canvas scaling helper in the engine display layer:** the engine has no helper for sizing the canvas backing store to CSS size x `devicePixelRatio` or for a scaled logical view. The game does it locally in `game.js` (`?v=hd1`): backing store at least 2x (1920x1080), capped at 3x (2880x1620), drawn through one engine `withTransform` scale after `clearFrame`. An engine helper (for example `fitCanvasHiDPI(canvas, viewW, viewH, { minScale, maxScale })`) would make this reusable.
- **`imageSmoothingQuality = "high"` without breaking `draw=0`:** Engine Guard counts a game-side `ctx.imageSmoothingQuality = ...` write as a raw canvas call, so the HD pass leaves the browser default smoothing. An engine draw option or display helper that sets smoothing quality would let painted art use high-quality resampling.
- **Video frame extraction / decoding:** Sprite Maker v1.2 `decode` reads PNG and JPEG only. Frames of the Grok Imagine `.mp4` card and portrait loops were decoded to PNG with external `ffmpeg` before the Sprite Maker recipe cropped them. A video-frame decode step (or an engine frame-extract tool) would keep this inside the engine.
- **Sprite Maker horizontal strip-pack / frame-concat recipe op:** recipe ops are decode, crop, cut, cutProp, largestComponent, defringe, trim, rename, seamless, resize, adopt, emit-meta, check-meta. `cut` packs frames into square cells on a grid, so it cannot lay 12 rectangular frames side by side. The HD strips were packed by a small script that copies pixels unchanged through Sprite Maker's own `decodePNG` / `encodePNG`. A `packStrip` op (inputs = frames, params `{ direction: "horizontal" }`) would let the recipe rebuild strips end to end.
- **Sprite Maker PNG palette quantization / optimization op:** Sprite Maker writes RGBA PNG only. The HD strips ship lossless RGBA, about 35 MB larger across the 13 re-cut files than the old 256-colour strips. A `quantize` / palette op (optionally with dithering) would shrink HD strips inside the recipe.
- **Sprite Maker fractional crop / non-integer resize:** `crop` takes integer boxes only (recipe crop windows were rounded to the nearest pixel), and `resize` supports `nearest` or whole-number `box` downscale only. The Fleet Feet (`haste`) HD frame stays at its native 497x360 crop and is drawn into the 4:3 card window.
- **Asset cache-busting:** image URLs in `game.js` had no `?v=` query, so browsers could keep stale PNGs after an art swap. The 13 re-cut files now load with `?v=hd2` (and `index.html` loads `game.js?v=hd2`). A standard asset cache-bust convention in the engine loader would help.
- **`engine-map.guard.json` audio version label:** the map lists part 11 Audio as `audio-system` 1.2, while `vendor/audio-system.js` is byte-identical to book `audio-system-v1.3-20261220`. Coverage still passes (`book-identical=32`); the label is just out of date. Left unchanged in this pass.

---

## Trap pass: looped spike grates + gargoyle dart emitters (2026-12-25)
- **Native timed trap / hazard cycles:** the engine has no trap, hazard, or looped phase-timer helper (engine-lookup: "hazard" 0, "projectile" 0, "emitter" 0, "grate" 0; "trap" only matches Smart Critters turn intents). Scarlet Nave spike grates (idle / warn / active / retract) and dart emitters (idle / warn / fire) are driven in `game.js` from the sim clock `combat.time` plus fixed phase offsets. A native `createHazardCycle({ phases, offset })` plus lane/area hazard hit queries would make timed traps reusable.
- **Hazard telegraphs:** Enemy Roles `drawTelegraphs` only draws role attack telegraphs. Spike warning rings use Sprite System `drawEllipseStroke`, and the dart sightline uses a thin `drawRect` rotated with `withTransform`. A small hazard-telegraph helper (ground ring, lane sightline, pulse by warning progress) would standardize these.
- **Trap projectile lanes:** there is no engine lane-projectile helper. Dart flight, pierce counts and expiry at the opposite velvet-rope line are stepped in `game.js`, with hits resolved against enemy feet / Crimson's foot point through the existing `hurtEnemy` / `hurtHero` paths.

---

## Iron Golem defense split: ranged vs melee armor (2026-12-25)
- **Typed armor (melee vs ranged) in Enemy Roles v1:** Enemy Roles v1 has no armor field at all (the registry drops unknown keys such as `armor`), and no per-damage-type defense. Role armor lives in `game.js` (`ROLE_ARMOR`), and the Iron Golem's split (ranged `bolt` / `dart` 0.90, melee `cleave` / `sigil` / `spike` 0.20, both 0 while staggered or exposed) is a game-side `ROLE_ARMOR_BY_TYPE` lookup keyed by the `hurtEnemy` source tag. A native role armor model with optional damage-type multipliers (for example `armor: { base, ranged, melee }`) and exposed/stagger overrides would let the engine own typed defenses.

---

## Gold abyss pass: parallax treasure pit under Scarlet Nave (2026-12-25)
- **Parallax background layer:** the engine has no parallax / background-layer helper (no camera-relative scroll factor for a layer behind the floor). The gold hoard is tiled in `game.js` with Sprite System `drawSprite`, shifted by `cam * (1 - 0.6)` inside the world transform so it scrolls at 0.6x camera speed. A native `drawParallaxLayer(img, cam, factor, tile)` would make depth layers reusable.
- **Transparent offscreen clear:** Sprite System `clearFrame` always paints an opaque colour, and there is no transparent-clear helper. To let the abyss show through non-walkable cells, the cached stone floor is cleared by resetting `floorCache.width = floorCache.width` (which wipes the backing store to transparent) before redrawing. A `clearFrameTransparent(ctx)` (or `clearFrame(..., { transparent: true })`) would avoid relying on that canvas side effect.
- **Automatic edge / drop-lip generation:** there is no helper that walks a tile mask and emits edge strips where walkable cells meet void. The carved stone underside lip (south 24 px, sides 9 px, north 6 px) and its drop-shadow bands are assembled in `game.js` by scanning `floorCell` neighbours and merging runs, drawing the Grok Imagine ledge strip with `drawSpriteFrame` / a rotated `drawSprite`.
- **Abyss masking for effects:** glints and motes are kept off the stone floor only by draw order (drawn before the opaque cached floor). A mask / clip-to-region helper for background effects would let effects be confined to the abyss explicitly, including inside open craters.

---

## Gold abyss v2: depth + anti-repetition pass (2026-12-25)
- **Parallax layer with props:** still no engine parallax helper (see Gold abyss pass). The v2 coin sea (0.38x camera speed), the deterministic landmark scatter (rotation + horizontal flip through `withTransform`) and the glints/motes are all placed in `game.js` in parallax space. A native parallax layer that also carries scattered props would remove this game-side bookkeeping.
- **Sprite Maker brightness / colour grade op:** Sprite Maker v1.2 has no brightness, tint or colour-grade step. The distant landmark clusters are drawn after the depth haze (still before the cached floor) so they stay readable instead of being darkened by a recipe grade. A `grade` op (brightness / contrast / tint) would let props be pre-hazed inside the recipe.
- **Edge drop-shadow gradient:** there is no gradient fill helper in Sprite System draw helpers, so the recessed drop shadow under each rim is built from stacked `drawRect` bands with falling alpha in `game.js`. A `drawGradientRect` helper would make depth falloffs cheaper and smoother.

---

## The Crimson Gorgon + Hybrid Gate pass (2026-12-26)
- **Boss passive regeneration & phase-switching pools in Enemy Roles v1:** Enemy Roles v1 has no native HP regeneration field (with automatic stagger pause) and no built-in phase-threshold attack pool switcher (e.g. unlocking Phase 2 Coil Slam at `<= 50% HP`). Both are currently stepped in `game.js` via `healEnemy` and `e.gorgonPhase`. Native `regenPerSec` (paused on `STAGGER`) and phase attack sets would keep raid-boss state machines inside the engine.
- **Player status effects (Petrification / Stun + anti-chain grace):** the engine has no generic status-effect controller for temporary movement/attack lockouts with grace windows. Stone Glare's 1.8 s petrification and 0.8 s anti-chain-stone immunity are tracked in `game.js` (`combat.petrifyT` / `combat.petrifyImmuneT`). A lightweight `createStatusController` would make petrify, freeze, and slow reusable across all 3 Gorgon stages.
- **Hybrid boss gate (level OR time) in Wave Choreography:** `waveSpawner` only schedules spawns by elapsed time. Stage 1's Hybrid Gate (`Lv 20 OR 8:00`, whichever comes first) and boss-fight crowd throttling are orchestrated in `game.js`. Native compound gate triggers would standardize all 3 stages' Gorgon awakenings.

---

## Full-screen WebGL2 Post-Process Shader Pass & Sprite Shaders (2026-12-26)
- **Full-screen WebGL2 post-process pass (`vendor/post-process.js` or hook on `newmann.js`):** `vendor/smart-tile.js` already runs a WebGL2 fragment shader (`FLOOR_FRAG_SHADER`) for floor lighting, caustics, and combat wear, and `vendor/lighting-system.js` handles 2D ambient, point lights, fireflies, god rays, and sprite shine — but there is no full-screen post-process shader pass over the final composited frame. Adding a lightweight WebGL2 post-process pass (bloom on spells/lanterns, screen-space frost/heat/shockwave distortion, drifting depth fog, and per-stage color grading) would give every stage GPU-grade polish with zero changes to game logic.
- **Optional WebGL2 sprite shader backend in `vendor/sprite-system.js`:** Upgrading Sprite System's renderer backend to support per-sprite GPU shaders (normal-mapped dynamic lantern lighting on heroes/enemies, petrify/freeze/dissolve shaders, higher swarm throughput) while keeping the exact `draw=0` public API intact.

## Canvas Menu & Focus-Navigation Widget (`ui-system`)
**Requested:** 2026-12-27 (during Stage Select & Progression).
**Why:** `ui-system-v3.1.js` currently focuses on DOM HTML string building (`renderDom`, `createInspector`, `createToasts`), whereas Booba Survivors' menus (Stage Select, Level-Up, Simp Choice, Death Choice, Victory) are rendered on the HD-scaled 960×540 canvas via Sprite System draw helpers so they scale uniformly in fullscreen. A declarative canvas menu / card-grid focus & hit-test helper in `ui-system` would let games build gothic multi-card menus with keyboard/pointer focus without hand-coding hit rects.

## Treasure chests & rare pickups pass (2026-12-28)
- **Map-wide magnet pull:** gameplay-presets `magneticPickup` only pulls pickups inside `pullRadius`, and the gem magnet needs to draw every XP gem and loose gold coin on the whole map. The magnet pull is stepped in `game.js` (`lootPullStep`) so gems fly in from any distance. A `pullRadius: Infinity` (or `mapWide: true`) option on `magneticPickup` would keep this inside the engine helper.
- **Canvas reward notice:** UI System `createToasts` builds DOM toasts, while Booba Survivors draws its HUD on the HD canvas. The chest / pickup reward notice is a small canvas panel drawn with Sprite System `drawRect`, `drawStrokeRect` and `nameTag`. A canvas toast helper with fade timing would make short reward notices reusable.
- **Chest / rare-drop table:** the engine has no drop-table helper for guaranteed drops (Enforcer chest) plus rare capped drops with a minimum gap. Drop rules and the seeded `mulberry32` stream live in `game.js`.

## Pause menu pass (2026-12-28)
- **Canvas pause / modal menu helper:** the engine has no canvas pause-menu or modal helper (UI System v3 knows a "pause" modal state but builds DOM, and SplazeLoop's `loop.pause()` stops logic entirely, which would also stop menu input). The pause menu (Esc / P toggle only in `mode === "play"`, frozen simulation, Up/Down or W/S + Enter/Space focus, pointer hit-testing, build summary) is built in `game.js` with Sprite System `drawRect`, `drawStrokeRect`, `drawSprite` and `nameTag`. A canvas modal helper with focus navigation, button hit rects and a dim backdrop would make pause, settings and confirm dialogs reusable.
- **Pause-aware timers:** there is no engine helper that reports simulation time excluding paused spans; the run timer relies on each stage's step returning early while `mode === "pause"`.

## Stage 2 & Stage 3 music pass (2026-12-28)
- **Offline music-theme renderer in Audio System:** Audio System v1.3 plays PCM samples on buses (and Tunescript sequences live), but there is no engine helper that renders a scored multi-voice theme offline (wavetables, envelopes, sends, echo with wrapped loop tails, master low-pass, soft ceiling). Stage 1's Scarlet Nave theme and the new Glacial Cloister and Overgrown Conservatory themes each carry their own copy of that renderer. A shared theme-renderer helper would keep stage themes as score data only.
- **Non-blocking sample pre-render:** there is no engine helper to build long procedural PCM in small chunks (or in a worker) before handing it to the music bus. The Stage 2 and 3 themes spread their pre-render over `setTimeout` macrotasks in the theme file so building about 2 minutes of PCM does not stall one frame.
- **Stage music controller:** unlock on first gesture, M mute, HUD mute button hit rect, pause suspend, level-up ducking and game-over fade are duplicated per theme file. A shared stage-music controller helper would give every stage the same music behaviour from one place.

## Crimson Stage 1 voice lines pass (2026-12-28)
- **Voice / dialogue channel helper (single channel, priority, cooldowns, ducking, autoplay queue):** Audio System v1.3 `audio.voice` is one lane that queues lines in order (no overlap) and ducks music, but it only registers decoded WAV / PCM (`decodeWav`), has no MP3 decode path, and has no priority classes (high interrupts, medium / low skip when busy), no per-class sim-time cooldowns, no seeded chance roll, no autoplay-blocked queue that fires on the first user gesture, and no peak-concurrency debug readout. Booba Survivors plays Crimson's locked ElevenLabs MP3 clips through a game-side single-slot channel (`audio/voice-channel.js`, HTMLAudioElement, one active clip, high / medium / low priority, ~2 s medium and ~6 s kill cooldowns on a step clock, 25% seeded kill roll, gesture queue, `window.__booba.voiceState()`), built so Vespera and Drya can reuse it. A native engine voice-channel helper with MP3 support would keep dialogue playback inside the engine.

## Vespera Stage 2 voice lines pass (2026-12-29)
- **Voice / dialogue channel helper reuse:** Vespera's 11 Stage 2 clips reuse the same game-side single-slot audio/voice-channel.js as Crimson (item above), so a native engine MP3 voice-channel helper would now serve both heroines and later Drya.
- **Voice clip loudness matcher:** there is no engine or CLI helper that measures dialogue clips and matches them to a target integrated loudness with a true-peak ceiling. Vespera's clips were matched to Crimson at about -15 LUFS with external ffmpeg. A newmann audio-prep tool could level a folder of voice clips consistently and report before/after LUFS while preserving the originals.
