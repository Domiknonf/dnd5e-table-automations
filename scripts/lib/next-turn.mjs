import { MODULE_ID } from "../const.mjs";

/**
 * "Until the end of its next turn", for effects any automation creates.
 *
 * An effect carrying the flag from untilEndOfNextTurn() ends when a turn of the
 * creature that carries it ends - but only a turn that STARTED after the effect was
 * put on:
 * - put on during somebody else's turn: gone at the end of the creature's own next one;
 * - put on during the creature's own turn: survives the rest of it, gone at the end
 *   of the following one;
 * - put on again while it lasts: the count starts over from the newest one - the
 *   automation resets `armed` to false (see rearm()).
 *
 * Arm, then fire: the creature's turn starting arms the effect, its turn ending
 * removes an armed one. No turn indices are compared, so combatants joining, leaving
 * or being re-rolled mid-round change nothing.
 *
 * Core's duration fields stay empty on purpose. Times Up, DAE and Foundry's own
 * expiry each read rounds and turns their own way, and every one of them would end
 * the effect at a different moment from this rule. The effect's description says
 * how long it lasts instead.
 *
 * Runs on the active GM's client, and always - not behind any automation's switch:
 * turning an automation off must not leave its last effect stuck on a creature. Out
 * of combat there are no turns: an effect put on then is armed by the creature's
 * first turn once an encounter starts, and every such effect is removed when the
 * encounter ends.
 */

const FLAG = "expiry";
const UNTIL = "endOfNextTurn";
const THIS_TURN = "endOfTurn";

/** The flag value, for `flags[MODULE_ID].expiry` of a new effect. */
export function untilEndOfNextTurn() {
  return { until: UNTIL, armed: false };
}

/**
 * "Until the end of this turn", for something a creature does on its own turn (Flurry
 * of Blows): the effect goes when the turn of the creature that carries it ends - the
 * first one, whichever it is. Put on outside combat it lasts until the encounter that
 * follows ends its first turn, or until removed.
 */
export function untilEndOfTurn() {
  return { until: THIS_TURN };
}

/** The update that makes an existing effect count from now again. */
export function rearm() {
  return { [`flags.${MODULE_ID}.${FLAG}.armed`]: false };
}

export function registerExpiry() {
  Hooks.on("combatTurnChange", onTurnChange);
  Hooks.on("deleteCombat", onCombatEnd);
}

const marked = (actor, until = UNTIL) => [...(actor?.effects ?? [])]
  .filter(effect => effect.flags?.[MODULE_ID]?.[FLAG]?.until === until);

/**
 * Only forward. The tracker's "previous turn" button fires the same hook, and
 * stepping back into a turn must neither end nor arm anything.
 */
function isForward(prior, current) {
  const round = (x) => Number(x?.round) || 0;
  const turn = (x) => Number(x?.turn) || 0;
  if (round(current) !== round(prior)) return round(current) > round(prior);
  return turn(current) > turn(prior);
}

/**
 * The ended turn first, the started one second: a creature that acts twice in a row
 * (alone in the encounter) ends one turn and begins the next, in that order.
 */
async function onTurnChange(combat, prior, current) {
  if (!game.user.isActiveGM) return;
  if (!isForward(prior, current)) return;
  try {
    const ended = combat.combatants.get(prior?.combatantId);
    if (ended?.actor) await expire(ended.actor);
    const started = combat.combatants.get(current?.combatantId);
    if (started?.actor) await arm(started.actor);
  } catch (err) {
    console.error(`${MODULE_ID} | ending "until the end of its next turn" effects failed`, err);
  }
}

async function expire(actor) {
  const ids = [
    ...marked(actor).filter(effect => effect.flags[MODULE_ID][FLAG].armed),
    ...marked(actor, THIS_TURN)
  ].map(effect => effect.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

async function arm(actor) {
  const updates = marked(actor)
    .filter(effect => !effect.flags[MODULE_ID][FLAG].armed)
    .map(effect => ({ _id: effect.id, [`flags.${MODULE_ID}.${FLAG}.armed`]: true }));
  if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
}

/** No more turns to wait for: everything still waiting goes with the encounter. */
async function onCombatEnd(combat) {
  if (!game.user.isActiveGM) return;
  for (const combatant of combat.combatants ?? []) {
    const actor = combatant.actor;
    const ids = [...marked(actor), ...marked(actor, THIS_TURN)].map(effect => effect.id);
    if (!ids.length) continue;
    try {
      await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    } catch (err) {
      console.error(`${MODULE_ID} | could not clear ${actor.name}'s effects at the end of combat`, err);
    }
  }
}
