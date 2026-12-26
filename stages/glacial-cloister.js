// Stage 2: The Glacial Cloister — declarative stage configuration.
// Mirrors SCARLET_NAVE's schema so each layer (abyss, perimeter, traps, simps, enemies, enforcers,
// and Stage 2's Gorgon sister) can be lit up step-by-step on top of the shared core.
// Currently stripped to ONLY the seamless 1024x1024 HD glacial tile floor + Vespera walking on it.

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
    floorTileSize: 320,
    strippedWorldSize: 153600,
    strippedMargin: 640,
    bossDenLabel: "SANCTUM OF THE FROST GORGON",
    poiLabels: Object.freeze({}),
    roomNames: Object.freeze({}),
  }),

  palette: Object.freeze({
    voidColor: "#0c0608",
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
    floorCloisterHd: "./assets/floor-cloister-hd.png?v=cloisterstrip1",
    vespera: "./assets/hero-vespera.png?v=cloisterstrip1",
    shadow: "./assets/shadow.png",
  }),

  bakeHeights: Object.freeze({
    shadow: 128,
  }),

  // Placeholder slots to light up step-by-step mirroring Stage 1 (Scarlet Nave):
  abyss: null,      // Next: Frozen / Sapphire Abyss floor + glacial landmarks + rim ledges
  perimeter: null,  // Next: Frost-iron / cathedral-ice perimeter barriers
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
  enemies: null,    // Next: Glacial Cloister enemy roster + wave density rings
  enforcers: null,  // Next: Stage 2 Enforcers
  boss: null,       // Next: Stage 2 Gorgon sister + Hybrid Gate
  traps: null,      // Next: Stage 2 environmental traps
  simps: null,      // Next: Stage 2 captive simps
  music: null,      // Audio always done last per owner preference
});
