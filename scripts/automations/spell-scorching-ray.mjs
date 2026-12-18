import { registerBeams } from "../lib/beams.mjs";

/**
 * Scorching Ray (2024):
 *
 *   You hurl three fiery rays. You can hurl them at one target within range or at
 *   several. Make a ranged spell attack for each ray. On a hit, the target takes 2d6
 *   Fire damage. Using a Higher-Level Spell Slot: one additional ray for each spell
 *   slot level above 2.
 *
 * One cast is one ray at one target (the item's own targeting: one creature). The
 * first cast spends the slot and leaves an effect with the rays left; the further
 * casts of `scorching-ray` take one each, with no action (the HUD's `freeUses`) and
 * no spell slot (dnd5e's slot consumption off, its slot question skipped - the rays
 * do not get stronger with the slot, only more). See lib/beams.mjs. Use this module's
 * compendium version: one whose activity rolls every ray itself would add rays.
 */

const ID = "spellScorchingRay";

export default {
  id: ID,
  name: "Spell: Scorching Ray rays",
  hint: "One cast of Scorching Ray is one ray at one target. The first cast spends the slot; the further rays (3, +1 per slot level above 2) are cast again with no action and no spell slot.",

  register(ctx) {
    registerBeams(ctx, {
      id: ID, identifier: "scorching-ray", name: "Scorching Ray", beam: "ray",
      img: "icons/magic/fire/projectiles-salvo-trio-orange.webp",
      count: (actor, level) => Math.max(2, level) + 1
    });
  }
};
