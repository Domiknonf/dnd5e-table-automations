import { combatantOf } from "./actors.mjs";

/**
 * Reactions this module asks for itself (Halo of Spores, Deflect Attacks): whether the
 * creature has one to spend, and keeping Midi QoL from offering the same item on its own.
 */

const INCAPACITATING = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious", "dead"];

/** Why the creature cannot react right now, or null. */
export function cannotReact(actor) {
  if (!actor) return "no creature";
  if (!((Number(actor.system?.attributes?.hp?.value) || 0) > 0)) return "at 0 hit points";
  const statuses = actor.statuses ?? new Set();
  const status = INCAPACITATING.find(s => statuses.has?.(s));
  if (status) return status;
  if (reactionSpent(actor)) return "reaction already used";
  return null;
}

function reactionSpent(actor) {
  try {
    if (globalThis.MidiQOL?.hasUsedReaction?.(actor)) return true;
  } catch { /* an older Midi: ask the HUD below */ }
  return hudReactionSpent(actor);
}

/**
 * The HUD's own count, read from the combatant's economy flag - never written. An
 * economy from an earlier round counts only while the creature's own turn has not come
 * round yet (the HUD refills at the start of that turn).
 */
function hudReactionSpent(actor) {
  const combatant = combatantOf(actor);
  const econ = combatant?.getFlag?.("dnd5e-hud-to-rule-them-all", "economy");
  if (!econ || !((Number(econ.used?.reaction) || 0) > 0)) return false;
  const round = combatant.combat?.round ?? game.combat?.round;
  if (!Number.isFinite(econ.resetRound) || econ.resetRound === round) return true;
  return !turnHasBegun(combatant);
}

function turnHasBegun(combatant) {
  const combat = combatant?.combat ?? game.combat;
  if (!combat?.started || !combatant) return false;
  const index = combat.turns?.findIndex?.(t => t.id === combatant.id) ?? -1;
  if (index < 0) return false;
  return index <= (combat.turn ?? 0);
}

/**
 * For midi-qol.ReactionFilter: takes the activities `unwanted` accepts out of Midi's "you
 * were hit" list. Both arrays are Midi's own and are read after the hook, so they are
 * changed in place.
 */
export function dropMidiReactions(reactions, uuids, unwanted) {
  if (!Array.isArray(reactions)) return;
  const dropped = new Set();
  for (let i = reactions.length - 1; i >= 0; i--) {
    if (!unwanted(reactions[i])) continue;
    dropped.add(reactions[i].uuid);
    reactions.splice(i, 1);
  }
  if (!dropped.size || !Array.isArray(uuids)) return;
  for (let i = uuids.length - 1; i >= 0; i--) {
    const entry = uuids[i];
    if (dropped.has(typeof entry === "string" ? entry : entry?.uuid)) uuids.splice(i, 1);
  }
}
