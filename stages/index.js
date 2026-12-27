// Stage registry & resolver for Booba Survivors multi-stage core.
import { SCARLET_NAVE } from "./scarlet-nave.js";
import { GLACIAL_CLOISTER } from "./glacial-cloister.js";
import { OVERGROWN_CONSERVATORY } from "./overgrown-conservatory.js";

export { SCARLET_NAVE, GLACIAL_CLOISTER, OVERGROWN_CONSERVATORY };

export const STAGES = Object.freeze([
  SCARLET_NAVE,
  GLACIAL_CLOISTER,
  OVERGROWN_CONSERVATORY,
]);

export function resolveStageConfig(stageParam) {
  const key = String(stageParam || "nave").trim().toLowerCase();
  for (const stage of STAGES) {
    if (stage.id === key || stage.aliases.includes(key)) return stage;
  }
  return SCARLET_NAVE;
}
