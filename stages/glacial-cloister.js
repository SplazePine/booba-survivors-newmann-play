// Stage 2: The Glacial Cloister — declarative stage configuration.
// Mirrors SCARLET_NAVE's schema so each layer (abyss, perimeter, hero combat kit & HUD, traps, simps,
// enemies, enforcers, and Stage 2's Gorgon sister) lights up step-by-step on top of the shared core.
// Step 1 (2026-12-26): HD glacial tile floor + Vespera + obsidian-and-silver frost-lantern balustrade perimeter
// + deep parallax Frozen Cathedral Chasm abyss.
// Step 2 (2026-12-26): Vespera's Mesh Deformer animations, 3 LORE.md frost weapons (Glacial Lance, Frostbite Ring,
// Shatter Nova + ?weapons=all preview), and midnight-sapphire & frost-silver Glacial HUD + minimap.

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
    roomNames: Object.freeze({
      start: "FROZEN CLOISTER (START)",
      c_nw: "NORTHWEST RIME CHAPEL",
      c_sw: "SOUTHWEST RIME CHAPEL",
      c_mid_n: "NORTH GLACIAL TRANSEPT",
      c_mid_c: "HALL OF MIRRORS",
      c_mid_s: "SOUTH GLACIAL TRANSEPT",
      c_ne: "NORTHEAST CRYSTAL VAULT",
      c_se: "SOUTHEAST CRYSTAL VAULT",
      boss_den: "SANCTUM OF THE FROST GORGON",
      pocket_hatchery: "RIME RELIQUARY",
      pocket_vault: "EMPRESS'S TREASURY",
    }),
  }),

  palette: Object.freeze({
    voidColor: "#050912",
    bannerGold: "#9ad8ff",
    bannerSub: "#c5dff0",
    bossBarFill: "#2884b8",
    bossBarBorder: "#9ad8ff",
    bossBarText: "#e6f6ff",
    hudBg: "rgba(5, 11, 24, 0.84)",
    hudBorder: "#6ca8d4",
    hudInnerBorder: "#2b5c8a",
    hpBg: "rgba(8, 22, 42, 0.94)",
    hpFill: "#2f94d4",
    hpText: "#eaf7ff",
    xpBg: "rgba(6, 18, 34, 0.92)",
    xpFill: "#7ce4ff",
    hudAccent: "#b8e6ff",
    hudSub: "#8ec4e8",
    weaponBadgeBg: "rgba(7, 16, 34, 0.86)",
    weaponBadgeBorder: "#5c9bc8",
    weaponBadgeActive: "#9ad8ff",
    minimapTitle: "#c5e9ff",
    minimapRoom: "#88c9f2",
    minimapBorder: "#6ca8d4",
    minimapDot: "#7ce4ff",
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
    fxGlacialLance: "./assets/fx-glacial-lance.png?v=vesperacombat1",
    fxFrostbiteShard: "./assets/fx-frostbite-shard.png?v=vesperacombat1",
    fxShatterNova: "./assets/fx-shatter-nova.png?v=vesperacombat1",
  }),

  bakeHeights: Object.freeze({
    shadow: 128,
    balustradeCloisterPost: 220,
    fxGlacialLance: 48,
    fxFrostbiteShard: 72,
    fxShatterNova: 256,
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

  // Step 2: Vespera hero stats, Mesh Deformer animation profile, & 3 LORE.md frost weapons
  hero: Object.freeze({
    id: "vespera",
    name: "VESPERA",
    h: 132,
    speed: 230,
    radius: 16,
    maxHp: 20,
    iframeSec: 0.7,
    assetKey: "vespera",
    floorAssetKey: "floorCloisterHd",
    floorAssetLabel: "assets/floor-cloister-hd.png",
    heroAssetLabel: "assets/hero-vespera.png",
    starterWeapon: "lance",
    weaponOrder: Object.freeze(["lance", "ring", "nova"]),
    tierNames: Object.freeze({
      lance: Object.freeze(["", "GLACIAL LANCE", "GLACIAL LANCE", "TWIN LANCES", "RIME VOLLEY", "CRYSTAL SPEARS", "BOREAL CATACLYSM"]),
      ring: Object.freeze(["", "FROSTBITE RING", "FROSTBITE RING", "MIRROR RING", "CRYO CROWN", "FROST HALO", "EMPRESS'S CROWN"]),
      nova: Object.freeze(["", "SHATTER NOVA", "SHATTER NOVA", "GLACIAL PULSE", "RIME SHOCKWAVE", "CRYO TEMPEST", "ETERNAL WINTER"]),
    }),
    weaponSprites: Object.freeze({
      lance: "fxGlacialLance",
      ring: "fxFrostbiteShard",
      nova: "fxShatterNova",
    }),
    weaponConfig: {
      weapons: [
        {
          id: "lance", name: "GLACIAL LANCE", kind: "projectile", tags: ["lance", "frost"],
          levels: [
            { damage: 4, cooldown: 0.95, speed: 520, count: 1, pierce: 2, knockback: 180, range: 430, scale: 1.00 },
            { damage: 5, cooldown: 0.85, speed: 550, count: 1, pierce: 2, knockback: 190, range: 460, scale: 1.08 },
            { damage: 6, cooldown: 0.75, speed: 580, count: 2, pierce: 3, knockback: 205, range: 495, scale: 1.16 },
            { damage: 8, cooldown: 0.65, speed: 610, count: 3, pierce: 4, knockback: 220, range: 525, scale: 1.24 },
            { damage: 10, cooldown: 0.55, speed: 640, count: 4, pierce: 5, knockback: 240, range: 560, scale: 1.32 },
          ],
          visual: {
            1: { scale: 1.00, intensity: 0.36, palette: ["#e8fbff", "#7ce4ff", "#1e6fa8"], ribbonWidth: 4, trailLength: 8, vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
            3: { scale: 1.18, intensity: 0.64, palette: ["#ffffff", "#8eeeff", "#2884b8"], ribbonWidth: 6, trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 28, additiveBudget: 14 },
            5: { scale: 1.36, intensity: 0.86, palette: ["#ffffff", "#b8f4ff", "#38a4e0"], ribbonWidth: 8, trailLength: 16, vfxFlags: ["shockwaveOnHit"], particleBudget: 40, additiveBudget: 20 },
            evolved: { scale: 1.56, intensity: 0.98, palette: ["#ffffff", "#d4f8ff", "#52c4ff", "#144880"], ribbonWidth: 10, trailLength: 20, vfxFlags: ["borealCataclysm"], particleBudget: 54, additiveBudget: 28 },
          },
        },
        {
          id: "ring", name: "FROSTBITE RING", kind: "orbital", tags: ["mirror", "frost"],
          levels: [
            { damage: 2, cooldown: 0.45, reach: 82, area: 1.00, count: 3, speed: 2.35, knockback: 140 },
            { damage: 3, cooldown: 0.42, reach: 88, area: 1.08, count: 4, speed: 2.65, knockback: 150 },
            { damage: 4, cooldown: 0.39, reach: 94, area: 1.16, count: 5, speed: 2.95, knockback: 165 },
            { damage: 5, cooldown: 0.36, reach: 100, area: 1.24, count: 6, speed: 3.25, knockback: 180 },
            { damage: 7, cooldown: 0.32, reach: 106, area: 1.34, count: 7, speed: 3.55, knockback: 195 },
          ],
          visual: {
            1: { scale: 1.00, intensity: 0.34, palette: ["#e8fbff", "#78d8ff", "#1b5e94"], ribbonWidth: 5, trailLength: 8, vfxFlags: ["sparks"], particleBudget: 16, additiveBudget: 8 },
            3: { scale: 1.16, intensity: 0.62, palette: ["#ffffff", "#98e8ff", "#2682be"], ribbonWidth: 7, trailLength: 12, vfxFlags: ["glowLight"], particleBudget: 26, additiveBudget: 14 },
            5: { scale: 1.32, intensity: 0.84, palette: ["#ffffff", "#c2f4ff", "#3ca8e8"], ribbonWidth: 9, trailLength: 15, vfxFlags: ["hitSparks"], particleBudget: 38, additiveBudget: 20 },
            evolved: { scale: 1.54, intensity: 0.98, palette: ["#ffffff", "#dcf9ff", "#5ad0ff", "#16467a"], ribbonWidth: 11, trailLength: 20, vfxFlags: ["empressCrown"], particleBudget: 54, additiveBudget: 28 },
          },
        },
        {
          id: "nova", name: "SHATTER NOVA", kind: "aura", tags: ["nova", "frost"],
          levels: [
            { damage: 5, cooldown: 2.80, reach: 150, area: 1.00, count: 1, knockback: 220, duration: 0.72 },
            { damage: 6, cooldown: 2.55, reach: 175, area: 1.10, count: 1, knockback: 235, duration: 0.76 },
            { damage: 8, cooldown: 2.30, reach: 200, area: 1.22, count: 2, knockback: 255, duration: 0.82 },
            { damage: 10, cooldown: 2.00, reach: 225, area: 1.34, count: 2, knockback: 275, duration: 0.88 },
            { damage: 13, cooldown: 1.70, reach: 250, area: 1.46, count: 3, knockback: 300, duration: 0.94 },
          ],
          visual: {
            1: { scale: 1.00, intensity: 0.38, palette: ["#e8fbff", "#7ce4ff", "#1c6ba6"], ribbonWidth: 4, trailLength: 6, vfxFlags: ["sparks"], particleBudget: 18, additiveBudget: 8 },
            3: { scale: 1.20, intensity: 0.66, palette: ["#ffffff", "#9cecff", "#2a88c8"], ribbonWidth: 6, trailLength: 10, vfxFlags: ["glowLight"], particleBudget: 30, additiveBudget: 14 },
            5: { scale: 1.40, intensity: 0.88, palette: ["#ffffff", "#c8f6ff", "#40b0f0"], ribbonWidth: 8, trailLength: 14, vfxFlags: ["chainedNova"], particleBudget: 42, additiveBudget: 22 },
            evolved: { scale: 1.62, intensity: 0.98, palette: ["#ffffff", "#e0fbff", "#5cd4ff", "#144478"], ribbonWidth: 10, trailLength: 18, vfxFlags: ["eternalWinter"], particleBudget: 56, additiveBudget: 28 },
          },
        },
      ],
      passives: [
        { id: "heart", name: "GLACIAL AEGIS", maxLevel: 4, modifiers: { might: 0.08, maxHp: 2 } },
        { id: "haste", name: "CRYSTAL CADENCE", maxLevel: 4, modifiers: { cooldown: -0.07, speed: 0.05 } },
        { id: "magnet", name: "RIME ATTRACTION", maxLevel: 4, modifiers: { area: 0.08 } },
      ],
      evolutions: [
        { weapon: "lance", passive: "haste", result: { id: "boreal_cataclysm", name: "BOREAL CATACLYSM" } },
        { weapon: "ring", passive: "magnet", result: { id: "empress_crown", name: "EMPRESS'S CROWN" } },
        { weapon: "nova", passive: "heart", result: { id: "eternal_winter", name: "ETERNAL WINTER" } },
      ],
    },
  }),

  // Remaining placeholder slots to light up step-by-step:
  enemies: null,    // Next: Glacial Cloister enemy roster + wave density rings
  enforcers: null,  // Next: Stage 2 Enforcers
  boss: null,       // Next: Stage 2 Gorgon sister + Hybrid Gate
  traps: null,      // Next: Stage 2 environmental traps
  simps: null,      // Next: Stage 2 captive simps
  music: null,      // Audio always done last per owner preference
});
