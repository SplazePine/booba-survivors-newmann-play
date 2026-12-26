// Level Maker v1 — PLACEHOLDER parts catalog used by verify and the examples. Not Jungle Invaders' parts.
// The real Jungle Invaders v0.2 has only parrot, monkey and snake marching in one hard-coded grid (WAVE_TXT / RULES);
// it has NO toucan, NO boss and NO zigzag or dive moves. They are declared here so the frozen example can run against the
// placeholder reference sim (reference-sim.js). A real game declares its own parts. Status PROPOSED.
import { LIGHT_PRESETS } from "./level-maker.js";

export const referenceParts = Object.freeze({
  critters: Object.freeze({
    monkey: Object.freeze({ points: 20, w: 32, h: 22, color: "#b07a3c", about: "placeholder monkey" }),
    snake: Object.freeze({ points: 10, w: 32, h: 18, color: "#5fae3e", about: "placeholder snake" }),
    parrot: Object.freeze({ points: 30, w: 30, h: 22, color: "#e0463a", about: "placeholder parrot" }),
    toucan: Object.freeze({ points: 40, w: 30, h: 22, color: "#f2a81d", about: "placeholder toucan (not in Jungle Invaders v0.2)" }),
    boss: Object.freeze({ points: 300, w: 64, h: 40, hp: 12, color: "#8a3fb0", about: "placeholder boss (not in Jungle Invaders v0.2)" }),
  }),
  moves: Object.freeze({
    march: Object.freeze({ weight: 1, about: "the whole wave steps sideways and drops at the edges" }),
    zigzag: Object.freeze({ weight: 1.4, about: "each critter zigzags wall to wall while sinking (not in Jungle Invaders v0.2)" }),
    dive: Object.freeze({ weight: 1.8, about: "the wave sways; one critter at a time dives at the explorer (not in Jungle Invaders v0.2)" }),
  }),
  lights: LIGHT_PRESETS,
  scenery: Object.freeze({
    jungle: Object.freeze({ color: "#2f6b3a" }),
    swamp: Object.freeze({ color: "#3d5a48" }),
  }),
  hud: Object.freeze(["score", "lives", "wave"]),
});

export default referenceParts;
