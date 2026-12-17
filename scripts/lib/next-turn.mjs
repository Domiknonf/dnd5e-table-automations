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
const NEXT_START = "startOfNextTurn";

/**
 * The flag value, for `flags[MODULE_ID].expiry` of a new effect.
 *
 * @param {Actor} [of]  Whose turn counts, when it is not the carrier's: Physician's
 *   Touch poisons the target "until the end of YOUR next turn" - the monk's. The
 *   effect sits on the target and is armed and ended by the monk's turns. By uuid, so
 *   an unlinked token's actor is told apart from its siblings.
 */
export function untilEndOfNextTurn(of = null) {
  return of?.uuid ? { until: UNTIL, armed: false, of: of.uuid } : { until: UNTIL, armed: false };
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

/**
 * "Until the start of your next turn" (Dodge): the effect goes when the next turn of
 * the creature that carries it STARTS. Kept here instead of in core's duration or a
 * DAE special duration: Times Up then ended the same effect twice at once (rounds 1
 * and turnStart), and the second delete raised "ActiveEffect ... does not exist!"
 * (live, 0.5.3).
 */
export function untilStartOfNextTurn() {
  return { until: NEXT_START };
}

/** The update that makes an existing effect count from now again. */
export function rearm() {
  return { [`flags.${MODULE_ID}.${FLAG}.armed`]: false };
}

export function registerExpiry() {
  Hooks.on("combatTurnChange", onTurnChange);
  Hooks.on("deleteCombat", onCombatEnd);
}

/** The carrier's own effects of one kind - not those timed by someone else's turns. */
const marked = (actor, until = UNTIL) => [...(actor?.effects ?? [])]
  .filter(effect => effect.flags?.[MODULE_ID]?.[FLAG]?.until === until && !effect.flags[MODULE_ID][FLAG].of);

/**
 * Effects on anyone in the encounter that run on this creature's turns (`of`), by
 * the actor that carries them.
 */
function timedBy(combat, actor) {
  const byCarrier = new Map();
  if (!actor?.uuid) return byCarrier;
  const seen = new Set();
  for (const combatant of combat?.combatants ?? []) {
    const carrier = combatant.actor;
    if (!carrier || seen.has(carrier.uuid)) continue;
    seen.add(carrier.uuid);
    const found = [...(carrier.effects ?? [])]
      .filter(effect => effect.flags?.[MODULE_ID]?.[FLAG]?.of === actor.uuid);
    if (found.length) byCarrier.set(carrier, found);
  }
  return byCarrier;
}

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
    if (ended?.actor) {
      await expire(ended.actor);
      await expireTimedBy(combat, ended.actor);
    }
    const started = combat.combatants.get(current?.combatantId);
    if (started?.actor) {
      await remove(started.actor, marked(started.actor, NEXT_START).map(effect => effect.id));
      await arm(started.actor);
      await armTimedBy(combat, started.actor);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | ending "until the end of its next turn" effects failed`, err);
  }
}

async function expire(actor) {
  const ids = [
    ...marked(actor).filter(effect => effect.flags[MODULE_ID][FLAG].armed),
    ...marked(actor, THIS_TURN)
  ].map(effect => effect.id);
  await remove(actor, ids);
}

/**
 * Deletes what is still there. Another module (or a player's click) may have removed
 * an effect a moment earlier; deleting it again makes Foundry say it does not exist.
 */
async function remove(actor, ids) {
  const left = ids.filter(id => actor?.effects?.has?.(id) ?? true);
  if (!left.length) return;
  try {
    await actor.deleteEmbeddedDocuments("ActiveEffect", left);
  } catch (err) {
    console.warn(`${MODULE_ID} | ${actor.name}: effects already gone`, err);
  }
}

async function arm(actor) {
  const updates = marked(actor)
    .filter(effect => !effect.flags[MODULE_ID][FLAG].armed)
    .map(effect => ({ _id: effect.id, [`flags.${MODULE_ID}.${FLAG}.armed`]: true }));
  if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
}

async function expireTimedBy(combat, actor) {
  for (const [carrier, effects] of timedBy(combat, actor)) {
    const ids = effects.filter(effect => effect.flags[MODULE_ID][FLAG].armed).map(effect => effect.id);
    await remove(carrier, ids);
  }
}

async function armTimedBy(combat, actor) {
  for (const [carrier, effects] of timedBy(combat, actor)) {
    const updates = effects.filter(effect => !effect.flags[MODULE_ID][FLAG].armed)
      .map(effect => ({ _id: effect.id, [`flags.${MODULE_ID}.${FLAG}.armed`]: true }));
    if (updates.length) await carrier.updateEmbeddedDocuments("ActiveEffect", updates);
  }
}

/** No more turns to wait for: everything still waiting goes with the encounter. */
async function onCombatEnd(combat) {
  if (!game.user.isActiveGM) return;
  for (const combatant of combat.combatants ?? []) {
    const actor = combatant.actor;
    const ids = [...(actor?.effects ?? [])]
      .filter(effect => [UNTIL, THIS_TURN, NEXT_START].includes(effect.flags?.[MODULE_ID]?.[FLAG]?.until))
      .map(effect => effect.id);
    if (!ids.length) continue;
    try {
      await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    } catch (err) {
      console.error(`${MODULE_ID} | could not clear ${actor.name}'s effects at the end of combat`, err);
    }
  }
}
