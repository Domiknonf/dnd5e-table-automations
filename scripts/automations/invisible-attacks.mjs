/**
 * Invisible (2024), the attack part:
 *
 *   Attacks Affected. Attack rolls against you have Disadvantage, and your attack rolls
 *   have Advantage. If a creature can somehow see you, you don't gain this benefit
 *   against that creature.
 *
 * Midi QoL can do this itself (its "Unseen/Invisible attackers" rule), but it asks
 * Foundry's token vision: an NPC token without sight, darkness or a wall end and every
 * attack gets "Attacker not detected". The owner switched that rule off (2026-12-19);
 * this is the replacement, by condition only, no vision test:
 *
 * - The attacker has the Invisible condition and the (first) target cannot see
 *   invisible creatures: Advantage, "Attacker invisible".
 * - The target has the Invisible condition and the attacker cannot: Disadvantage,
 *   "Target invisible".
 *
 * "Can see invisible" = Truesight or Blindsight on the actor (in range when the
 * distance can be measured), or Foundry's "See Invisibility" detection mode switched
 * on for the token (what See Invisibility does to a token).
 *
 * The moment: `midi-qol.preAttackRollConfig` (Midi 13, awaited, on the attacker's
 * client). Midi has just worked out advantage (checkAttackAdvantage resets its tracker,
 * so earlier would be wiped) and turns the tracker into the roll's advantage right
 * after this hook. Midi only looks at the first target too.
 */

const ID = "invisibleAttacks";
const INVISIBLE = "invisible";

export default {
  id: ID,
  name: "Condition: Invisible on attacks",
  hint: "An Invisible attacker has Advantage, attacks against an Invisible target have Disadvantage - unless the other creature has Truesight, Blindsight (in range) or See Invisibility. By condition only, no token vision test. Replaces Midi QoL's 'Unseen/Invisible attackers' rule: set that one to 'Do not apply'. Needs Midi QoL.",

  register(ctx) {
    ctx.on("midi-qol.preAttackRollConfig", (workflow) => onAttack(workflow));
  },

  api: {
    /** Whether `viewer` (token or actor) sees an Invisible `other` token. */
    seesInvisible: (viewer, other) => seesInvisible(viewer, other)
  }
};

export function onAttack(workflow) {
  const tracker = workflow?.attackRollModifierTracker;
  const target = first(workflow?.targets);
  const attacker = workflow?.token ?? workflow?.actor;
  if (!tracker || !target || !attacker) return;
  const attackerActor = actorOf(attacker);
  const targetActor = actorOf(target);
  if (!attackerActor || !targetActor) return;

  if (isInvisible(attackerActor) && !seesInvisible(target, attacker))
    tracker.advantage?.add?.("TA: Attacker invisible", "Attacker invisible");
  if (isInvisible(targetActor) && !seesInvisible(attacker, target))
    tracker.disadvantage?.add?.("TA: Target invisible", "Target invisible");
}

const first = (set) => (set ? [...set][0] : undefined);
const actorOf = (x) => x?.actor ?? (x?.documentName === "Actor" ? x : x?.object?.actor) ?? null;
const isInvisible = (actor) => !!actor?.statuses?.has?.(INVISIBLE);

/**
 * Truesight / Blindsight of the viewer's actor (dnd5e 5.x: senses.truesight, 6.x:
 * senses.ranges.truesight) reaching the other token, or the token's See Invisibility
 * detection mode switched on.
 */
export function seesInvisible(viewer, other) {
  const actor = actorOf(viewer);
  if (!actor) return false;
  const senses = actor.system?.attributes?.senses ?? {};
  const ranges = senses.ranges ?? senses;
  const reach = Math.max(0, ...["truesight", "blindsight"].map(s => Number(ranges?.[s]) || 0));
  if (reach > 0 && inRange(viewer, other, reach)) return true;
  const doc = viewer?.document ?? viewer;
  const modes = doc?.detectionModes;
  const list = Array.isArray(modes) ? modes : Object.entries(modes ?? {}).map(([id, m]) => ({ id, ...m }));
  return list.some(m => m?.id === "seeInvisibility" && m.enabled !== false
    && (!(Number(m.range) > 0) || inRange(viewer, other, Number(m.range))));
}

/** Within `range` feet; true when it cannot be measured (no canvas, an actor only). */
function inRange(a, b, range) {
  const measure = globalThis.MidiQOL?.computeDistance;
  if (typeof measure !== "function" || !a?.document || !b) return true;
  try {
    const d = measure(a, b, { wallsBlock: false });
    return !(d >= 0) || d <= range;
  } catch {
    return true;
  }
}
