// Stage 2: The Glacial Cloister — declarative stage configuration.
// Mirrors SCARLET_NAVE's schema so each layer (abyss, perimeter, traps, simps, enemies, enforcers,
// and Stage 2's Gorgon sister) lights up step-by-step on top of the shared core.
// Step 1 (2026-12-26): HD glacial tile floor + Vespera + obsidian-and-silver frost-lantern balustrade perimeter
// + deep parallax Frozen Cathedral Chasm abyss. No enemies, traps, boss, simps, HUD, or music yet.

export const GLACIAL_CLOISTER = Object.freeze({
  id: "cloister",
  aliases: Object.freeze(["cloister", "glacial", "stage2", "2"]),
  stageNum: 2,
  stageRoman: "II",
  title: "THE GLACIAL CLOISTER",
  subtitle: "STAGE II · THE GLACIAL CLOISTER",
  stripped: true,

  map: Object.freeze({
    preset: "classic-dungeon",
    seedOffset: 202,
    width: 5400,
    height: 4320,
    cellSize: 40,
    pillars: false,
    rockIslands: false,
    roomStyle: "architectural",
    idlePingSec: 0,
    sconceSpacingCells: 5,
    floorTileSize: 320,
    bossDenLabel: "SANCTUM OF THE FROST GORGON",
    poiLabels: Object.freeze({}),
    roomNames: Object.freeze({}),
  }),

  palette: Object.freeze({
    voidColor: "#050912",
    bannerGold: "#9ad8ff",
    bannerSub: "#c5dff0",
    bossBarFill: "#2884b8",
    bossBarBorder: "#9ad8ff",
    bossBarText: "#e6f6ff",
    hudAccent: "#9ad8ff",
    hudSub: "#b6d4e8",
    minimapTitle: "#c5e9ff",
    minimapRoom: "#9ad8ff",
  }),

  assets: Object.freeze({
    floorCloisterHd: "./assets/floor-cloister-hd.png?v=cloisterabyss1",
    vespera: "./assets/hero-vespera.png?v=cloisterabyss1",
    shadow: "./assets/shadow.png",
    balustradeCloisterPost: "./assets/balustrade-cloister-post.png?v=cloisterabyss1",
    balustradeCloisterRailH: "./assets/balustrade-cloister-rail-h.png?v=cloisterabyss1",
    balustradeCloisterRailV: "./assets/balustrade-cloister-rail-v.png?v=cloisterabyss1",
    abyssCloisterBg: "./assets/abyss-cloister-bg.png?v=cloisterabyss1",
    abyssCloisterLedge: "./assets/abyss-cloister-ledge.png?v=cloisterabyss1",
    abyssCloisterStatueA: "./assets/abyss-cloister-statue-a.png?v=cloisterabyss1",
    abyssCloisterStatueB: "./assets/abyss-cloister-statue-b.png?v=cloisterabyss1",
    abyssCloisterCrystalA: "./assets/abyss-cloister-crystal-a.png?v=cloisterabyss1",
    abyssCloisterCrystalB: "./assets/abyss-cloister-crystal-b.png?v=cloisterabyss1",
    abyssCloisterArch: "./assets/abyss-cloister-arch.png?v=cloisterabyss1",
  }),

  bakeHeights: Object.freeze({
    shadow: 128,
    balustradeCloisterPost: 220,
  }),

  // Step 1a: Frozen Cathedral Chasm abyss (Concept 1)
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
    floorKey: "abyssCloisterBg",
    ledgeKey: "abyssCloisterLedge",
    landmarkKeys: Object.freeze(["abyssCloisterStatueA", "abyssCloisterStatueB", "abyssCloisterArch"]),
    pileKeys: Object.freeze([
      "abyssCloisterStatueA",
      "abyssCloisterStatueB",
      "abyssCloisterCrystalA",
      "abyssCloisterCrystalB",
      "abyssCloisterArch",
    ]),
    satelliteKeys: Object.freeze(["abyssCloisterCrystalA", "abyssCloisterCrystalB"]),
    haze: Object.freeze([
      Object.freeze({ color: "#061020", alpha: 0.22 }),
      Object.freeze({ color: "#0a1c36", alpha: 0.10 }),
    ]),
    edgeShadowColor: "#02060e",
    glintColorH: "#b8f2ff",
    glintColorV: "#e8fcff",
    moteColor: "#78c8f5",
  }),

  // Step 1b: Obsidian-and-silver frost-lantern gothic balustrade perimeter (Concept 2)
  perimeter: Object.freeze({
    style: "balustrade",
    postKey: "balustradeCloisterPost",
    ropeHKey: "balustradeCloisterRailH",
    ropeVKey: "balustradeCloisterRailV",
    postH: 92,
    railH: 38,
    railVW: 20,
    spacing: 160,
    ropeAttach: 0.36,
  }),

  hero: Object.freeze({
    id: "vespera",
    name: "VESPERA",
    h: 132,
    speed: 230,
    radius: 16,
    assetKey: "vespera",
    floorAssetKey: "floorCloisterHd",
    floorAssetLabel: "assets/floor-cloister-hd.png",
    heroAssetLabel: "assets/hero-vespera.png",
  }),

  // Remaining placeholder slots to light up step-by-step:
  enemies: null,    // Next: Glacial Cloister enemy roster + wave density rings
  enforcers: null,  // Next: Stage 2 Enforcers
  boss: null,       // Next: Stage 2 Gorgon sister + Hybrid Gate
  traps: null,      // Next: Stage 2 environmental traps
  simps: null,      // Next: Stage 2 captive simps
  music: null,      // Audio always done last per owner preference
});
