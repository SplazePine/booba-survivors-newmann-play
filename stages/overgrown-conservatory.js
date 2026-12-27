// Stage 3: The Overgrown Conservatory — declarative stage configuration.
// Mirrors GLACIAL_CLOISTER's schema so each layer (abyss, perimeter, hero combat kit & HUD, enemies,
// traps, simps, enforcers, and Stage 3's boss) lights up step-by-step on top of the shared core.
// Step 1 (2026-12-26): moss-obsidian conservatory stone floor + Drya + Wrought-Iron Briar Balustrade perimeter
// (approved Border #1) + deep parallax Sunken Anunnaki Ziggurat Canopy abyss (approved Abyss #1) + emerald-and-gold
// Stage 3 HUD header & minimap. No enemies, traps, boss, simps, or music yet.
// Step 2 (2026-12-26): Drya's upgraded Briar Queen sprite, 12-frame idle/run strips + localized bust bounce matched to
// Crimson and Vespera, her LORE.md nature arsenal (Thorn Whip starter sweep, Seed Pods auto-aimed volleys, Spore Ring
// orbit + ?weapons=all preview), emerald-and-gold weapon HUD badges, and the inner-corner vertical railing draw-order fix.

export const OVERGROWN_CONSERVATORY = Object.freeze({
  id: "conservatory",
  aliases: Object.freeze(["conservatory", "overgrown", "stage3", "3"]),
  stageNum: 3,
  stageRoman: "III",
  title: "THE OVERGROWN CONSERVATORY",
  subtitle: "STAGE III · THE OVERGROWN CONSERVATORY",
  stripped: true,

  map: Object.freeze({
    preset: "classic-dungeon",
    seedOffset: 303,
    width: 5400,
    height: 4320,
    cellSize: 40,
    pillars: false,
    rockIslands: false,
    roomStyle: "architectural",
    idlePingSec: 0,
    sconceSpacingCells: 5,
    floorTileSize: 320,
    bossDenLabel: "RELIQUARY OF THE ROT-MOTHER",
    poiLabels: Object.freeze({}),
    roomNames: Object.freeze({
      start: "GLASSHOUSE ATRIUM (START)",
      c_nw: "NORTHWEST BRIAR ARBORETUM",
      c_sw: "SOUTHWEST BRIAR ARBORETUM",
      c_mid_n: "NORTH GLASSHOUSE GALLERY",
      c_mid_c: "WORLD-ROOT COURTYARD",
      c_mid_s: "SOUTH GLASSHOUSE GALLERY",
      c_ne: "NORTHEAST SPORE ORANGERY",
      c_se: "SOUTHEAST SPORE ORANGERY",
      boss_den: "RELIQUARY OF THE ROT-MOTHER",
      pocket_hatchery: "BLIGHTED ORDER NURSERY",
      pocket_vault: "SAP RELIQUARY",
    }),
  }),

  // Emerald-and-gold Stage 3 palette (Drya's venom-green and tarnished gold)
  palette: Object.freeze({
    voidColor: "#030a06",
    bannerGold: "#e8c36a",
    bannerSub: "#b8e8c4",
    bossBarFill: "#2f9a52",
    bossBarBorder: "#c9a24a",
    bossBarText: "#eafff0",
    hudBg: "rgba(4, 16, 10, 0.84)",
    hudBorder: "#b8923e",
    hudInnerBorder: "#2c6b40",
    hpBg: "rgba(6, 26, 14, 0.94)",
    hpFill: "#3fbf68",
    hpText: "#ecfff2",
    xpBg: "rgba(5, 20, 12, 0.92)",
    xpFill: "#9be86a",
    hudAccent: "#e8c36a",
    hudSub: "#9fdcb0",
    minimapTitle: "#e8c36a",
    minimapRoom: "#9fe0b0",
    minimapBorder: "#b8923e",
    minimapDot: "#7dffb0",
  }),

  assets: Object.freeze({
    floorConservatory: "./assets/floor-conservatory.png?v=conservatoryabyss1",
    drya: "./assets/hero-drya.png?v=dryacombat1",
    dryaIdle: "./assets/drya-idle-strip.png?v=dryacombat1",
    dryaRun: "./assets/drya-run-strip.png?v=dryacombat1",
    fxThornWhip: "./assets/fx-thorn-whip.png?v=dryacombat1",
    fxSeedPod: "./assets/fx-seed-pod.png?v=dryacombat1",
    fxSporeBlossom: "./assets/fx-spore-blossom.png?v=dryacombat1",
    shadow: "./assets/shadow.png",
    balustradeConservatoryPost: "./assets/balustrade-conservatory-post.png?v=conservatoryabyss1",
    balustradeConservatoryRailH: "./assets/balustrade-conservatory-rail-h.png?v=conservatoryabyss1",
    balustradeConservatoryRailV: "./assets/balustrade-conservatory-rail-v.png?v=conservatoryabyss1",
    abyssConservatoryBg: "./assets/abyss-conservatory-bg.png?v=conservatoryabyss1",
    abyssConservatoryLedge: "./assets/abyss-conservatory-ledge.png?v=conservatoryabyss1",
    abyssConservatoryZiggurat: "./assets/abyss-conservatory-ziggurat.png?v=conservatoryabyss1",
    abyssConservatoryMonolith: "./assets/abyss-conservatory-monolith.png?v=conservatoryabyss1",
    abyssConservatoryTerrace: "./assets/abyss-conservatory-terrace.png?v=conservatoryabyss1",
    abyssConservatoryGate: "./assets/abyss-conservatory-gate.png?v=conservatoryabyss1",
  }),

  bakeHeights: Object.freeze({
    shadow: 128,
    balustradeConservatoryPost: 220,
    fxThornWhip: 360,
    fxSeedPod: 64,
    fxSporeBlossom: 96,
  }),

  // Step 1a: Sunken Anunnaki Ziggurat Canopy abyss (approved Abyss #1): deep jungle canopy + emerald mist far below,
  // with sunken ziggurat, monolith, terrace ruin and ruined gateway props scattered through the canopy.
  abyss: Object.freeze({
    parallax: 0.24,
    vaultTile: 512,
    hoardTile: 760,
    ledgeSouthH: 28,
    ledgeSideW: 11,
    ledgeNorthH: 8,
    landmarkBakeH: 260,
    pileCell: 220,
    glintCell: 140,
    moteCell: 200,
    uprightProps: true,
    propBaseMin: 115,
    propBaseSpan: 60,
    propHeroMin: 180,
    propHeroSpan: 45,
    floorKey: "abyssConservatoryBg",
    ledgeKey: "abyssConservatoryLedge",
    landmarkKeys: Object.freeze(["abyssConservatoryZiggurat", "abyssConservatoryGate", "abyssConservatoryMonolith"]),
    pileKeys: Object.freeze([
      "abyssConservatoryZiggurat",
      "abyssConservatoryTerrace",
      "abyssConservatoryMonolith",
      "abyssConservatoryGate",
      "abyssConservatoryTerrace",
    ]),
    satelliteKeys: Object.freeze(["abyssConservatoryMonolith", "abyssConservatoryTerrace"]),
    haze: Object.freeze([
      Object.freeze({ color: "#03140a", alpha: 0.18 }),
      Object.freeze({ color: "#0a2a16", alpha: 0.08 }),
    ]),
    edgeShadowColor: "#010603",
    glintColorH: "#b8ffd0",
    glintColorV: "#e8fff0",
    moteColor: "#c8e87a",
  }),

  // Step 1b: Wrought-Iron Briar Balustrade perimeter (approved Border #1)
  perimeter: Object.freeze({
    style: "balustrade",
    postKey: "balustradeConservatoryPost",
    ropeHKey: "balustradeConservatoryRailH",
    ropeVKey: "balustradeConservatoryRailV",
    postH: 92,
    railH: 38,
    railVW: 20,
    spacing: 160,
    ropeAttach: 0.36,
  }),

  hero: Object.freeze({
    id: "drya",
    name: "DRYA",
    h: 132,
    speed: 230,
    radius: 16,
    maxHp: 20,
    assetKey: "drya",
    floorAssetKey: "floorConservatory",
    floorAssetLabel: "assets/floor-conservatory.png",
    heroAssetLabel: "assets/hero-drya.png",
    iframeSec: 0.7,
    starterWeapon: "whip",
    weaponOrder: Object.freeze(["whip", "seeds", "spores"]),
    tierNames: Object.freeze({
      whip: Object.freeze(["", "THORN WHIP", "THORN WHIP", "BARBED LASH", "BRIAR LASH", "THORNSTORM", "BRIAR CATACLYSM"]),
      seeds: Object.freeze(["", "SEED PODS", "SEED PODS", "TWIN PODS", "SEED VOLLEY", "BLOOM BURST", "WORLD-ROOT BARRAGE"]),
      spores: Object.freeze(["", "SPORE RING", "SPORE RING", "NIGHTSHADE RING", "VENOM HALO", "BLOOM CROWN", "QUEEN'S CANOPY"]),
    }),
    weaponSprites: Object.freeze({
      whip: "fxThornWhip",
      seeds: "fxSeedPod",
      spores: "fxSporeBlossom",
    }),
    weaponConfig: {
      weapons: [
        {
          id: "whip", name: "THORN WHIP", kind: "melee", tags: ["whip", "nature"],
          levels: [
            { damage: 5, cooldown: 1.05, reach: 118, area: 1.00, count: 1, knockback: 170, duration: 0.30 },
            { damage: 6, cooldown: 0.98, reach: 132, area: 1.08, count: 1, knockback: 180, duration: 0.31 },
            { damage: 8, cooldown: 0.90, reach: 148, area: 1.16, count: 2, knockback: 195, duration: 0.32 },
            { damage: 10, cooldown: 0.82, reach: 164, area: 1.26, count: 2, knockback: 210, duration: 0.34 },
            { damage: 13, cooldown: 0.74, reach: 182, area: 1.36, count: 2, knockback: 230, duration: 0.36 },
          ],
          visual: {
            1: { scale: 1.00, intensity: 0.36, palette: ["#d8ffd0", "#6fe08a", "#1f6b38"], ribbonWidth: 4, trailLength: 8, vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
            3: { scale: 1.18, intensity: 0.64, palette: ["#ecffe4", "#8cf0a0", "#2a8a48"], ribbonWidth: 6, trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 28, additiveBudget: 14 },
            5: { scale: 1.36, intensity: 0.86, palette: ["#f4ffe8", "#b0ffb8", "#3aa85a"], ribbonWidth: 8, trailLength: 16, vfxFlags: ["shockwaveOnHit"], particleBudget: 40, additiveBudget: 20 },
            evolved: { scale: 1.56, intensity: 0.98, palette: ["#ffffff", "#d4ffd8", "#5ad07a", "#144820"], ribbonWidth: 10, trailLength: 20, vfxFlags: ["briarCataclysm"], particleBudget: 54, additiveBudget: 28 },
          },
        },
        {
          id: "seeds", name: "SEED PODS", kind: "projectile", tags: ["seeds", "nature"],
          levels: [
            { damage: 4, cooldown: 1.00, speed: 470, count: 1, pierce: 1, knockback: 150, range: 470, scale: 1.00 },
            { damage: 5, cooldown: 0.92, speed: 490, count: 2, pierce: 1, knockback: 160, range: 500, scale: 1.06 },
            { damage: 6, cooldown: 0.84, speed: 510, count: 2, pierce: 2, knockback: 170, range: 530, scale: 1.12 },
            { damage: 8, cooldown: 0.76, speed: 535, count: 3, pierce: 2, knockback: 185, range: 560, scale: 1.20 },
            { damage: 10, cooldown: 0.68, speed: 560, count: 4, pierce: 3, knockback: 200, range: 590, scale: 1.28 },
          ],
          visual: {
            1: { scale: 1.00, intensity: 0.36, palette: ["#eaffd0", "#9be86a", "#2f7a3a"], ribbonWidth: 4, trailLength: 8, vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
            3: { scale: 1.16, intensity: 0.62, palette: ["#f6ffe0", "#b8f07a", "#3a8a44"], ribbonWidth: 6, trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 26, additiveBudget: 14 },
            5: { scale: 1.32, intensity: 0.84, palette: ["#ffffff", "#d0ff90", "#4aa050"], ribbonWidth: 8, trailLength: 15, vfxFlags: ["shockwaveOnHit"], particleBudget: 38, additiveBudget: 20 },
            evolved: { scale: 1.52, intensity: 0.98, palette: ["#ffffff", "#e8ffb0", "#6ad060", "#1a4a20"], ribbonWidth: 10, trailLength: 20, vfxFlags: ["worldRootBarrage"], particleBudget: 54, additiveBudget: 28 },
          },
        },
        {
          id: "spores", name: "SPORE RING", kind: "orbital", tags: ["spores", "nature"],
          levels: [
            { damage: 3, cooldown: 0.42, reach: 84, area: 1.00, count: 3, speed: 2.35, knockback: 150 },
            { damage: 4, cooldown: 0.39, reach: 90, area: 1.08, count: 4, speed: 2.65, knockback: 160 },
            { damage: 5, cooldown: 0.36, reach: 96, area: 1.16, count: 5, speed: 2.95, knockback: 175 },
            { damage: 6, cooldown: 0.33, reach: 102, area: 1.24, count: 6, speed: 3.25, knockback: 190 },
            { damage: 8, cooldown: 0.29, reach: 108, area: 1.34, count: 7, speed: 3.55, knockback: 205 },
          ],
          visual: {
            1: { scale: 1.00, intensity: 0.34, palette: ["#e8ffd8", "#7dffb0", "#1f6b40"], ribbonWidth: 5, trailLength: 8, vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
            3: { scale: 1.16, intensity: 0.62, palette: ["#f4ffe8", "#9dffc0", "#2a8a50"], ribbonWidth: 7, trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 26, additiveBudget: 14 },
            5: { scale: 1.32, intensity: 0.84, palette: ["#ffffff", "#c2ffd4", "#3ab868"], ribbonWidth: 9, trailLength: 15, vfxFlags: ["hitSparks"], particleBudget: 38, additiveBudget: 20 },
            evolved: { scale: 1.54, intensity: 0.98, palette: ["#ffffff", "#dcffe4", "#5ae088", "#164a28"], ribbonWidth: 11, trailLength: 20, vfxFlags: ["queensCanopy"], particleBudget: 54, additiveBudget: 28 },
          },
        },
      ],
    },
  }),

  // Remaining placeholder slots to light up step-by-step:
  enemies: null,    // Next: Blighted Order enemy roster + wave density rings
  enforcers: null,  // Next: Stage 3 Enforcers
  boss: null,       // Next: The Rot-Mother + Hybrid Gate
  traps: null,      // Next: Stage 3 environmental traps
  simps: null,      // Next: Stage 3 captive simps
  music: null,      // Audio always done last per owner preference
});
