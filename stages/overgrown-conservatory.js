// Stage 3: The Overgrown Conservatory — declarative stage configuration.
// Mirrors GLACIAL_CLOISTER's schema so each layer (abyss, perimeter, hero combat kit & HUD, enemies,
// traps, simps, enforcers, and Stage 3's boss) lights up step-by-step on top of the shared core.
// Step 1 (2026-12-26): moss-obsidian conservatory stone floor + Drya + Wrought-Iron Briar Balustrade perimeter
// (approved Border #1) + deep parallax Sunken Anunnaki Ziggurat Canopy abyss (approved Abyss #1) + emerald-and-gold
// Stage 3 HUD header & minimap. No enemies, traps, boss, simps, or music yet.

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
    drya: "./assets/hero-drya.png?v=conservatoryabyss1",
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
  }),

  // Remaining placeholder slots to light up step-by-step:
  enemies: null,    // Next: Blighted Order enemy roster + wave density rings
  enforcers: null,  // Next: Stage 3 Enforcers
  boss: null,       // Next: The Rot-Mother + Hybrid Gate
  traps: null,      // Next: Stage 3 environmental traps
  simps: null,      // Next: Stage 3 captive simps
  music: null,      // Audio always done last per owner preference
});
