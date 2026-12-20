import { MODULE_ID } from "../const.mjs";
import { featureOf, combatantOf, displayName } from "../lib/actors.mjs";
import { premade, premadeSource } from "../lib/conflicts.mjs";

/**
 * Sneak Attack, for a Rogue (PHB 2024) and for any statblock that has it (Spy, Bandit
 * Captain's kin, homebrew):
 *
 *   Once per turn, you can deal extra damage to one creature you hit with an attack
 *   roll if you have Advantage on the roll and the attack uses a Finesse or a Ranged
 *   weapon. The extra damage's type is the same as the weapon's type. You don't need
 *   Advantage on the attack roll if at least one of your allies is within 5 feet of
 *   the target, the ally doesn't have the Incapacitated condition, and you don't have
 *   Disadvantage on the attack roll.
 *
 * Under Midi QoL, no question asked - the first hit of a turn that qualifies gets it:
 *
 * 1. `midi-qol.AttackRollComplete` (the hits and the roll's Advantage are known, the
 *    damage is not rolled yet): weapon, Finesse/Ranged, Advantage or an ally next to
 *    the target, not used this turn. If it qualifies, the workflow is marked and the
 *    turn is stamped as used.
 * 2. `dnd5e.preRollDamageV2`: the marked workflow's damage roll gets the Sneak Attack
 *    dice as a part of its first roll - so they take the weapon's damage type and are
 *    doubled on a critical hit like the weapon's own dice.
 *
 * The dice: the Rogue's scale value (`@scale.rogue.sneak-attack`), else the formula of
 * the feature's own damage, else the "(2d6)" in its description - a monster's Sneak
 * Attack names its dice there. A Sneak Attack item carrying a premade's automation
 * (CPR, Gambit's) is left to that premade, or the dice would come twice.
 *
 * Once per turn means every turn, the enemies' too (an Opportunity Attack can have it):
 * the stamp is `${combat}:${round}:${turn}` in a flag on the actor, so every client
 * agrees. Out of combat there are no turns, and every qualifying hit gets it.
 */

const ID = "sneakAttack";
const FEATURE = "sneak-attack";
const USED_FLAG = "sneakAttackUsed";
const INCAPACITATING = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious", "dead"];
/** How long a hit waits for its damage roll when the roll does not name its workflow. */
const PENDING_MS = 60000;

/** Marked workflows: what to add to their damage. */
const pending = new WeakMap();
/** The same by actor, for a damage roll whose config does not carry the workflow. */
const pendingByActor = new Map();
/** Turns this client already stamped, before the flag's round trip is back. */
const usedHere = new Set();
const warned = new Set();

export default {
  id: ID,
  name: "Sneak Attack",
  hint: "The first hit of a turn with a Finesse or Ranged weapon that has Advantage, or an ally within 5 ft of the target (and no Disadvantage), adds the Sneak Attack dice to the damage roll - the Rogue's scale value, or a monster feature's own dice. Needs Midi QoL.",

  register(ctx) {
    ctx.on("midi-qol.AttackRollComplete", (workflow) => onHit(workflow));
    ctx.on("dnd5e.preRollDamageV2", (config) => addDice(config));
  },

  api: {
    /** Why (or why not) this workflow's hit gets Sneak Attack: `{ok, dice, reason}`. */
    check: (workflow) => qualifies(workflow),
    /** The Sneak Attack dice of a creature ("3d6"), or null. */
    dice: (actor) => diceOf(actor?.actor ?? actor),
    /** Lets the creature use Sneak Attack again this turn. */
    reset: (actor) => (actor?.actor ?? actor)?.unsetFlag?.(MODULE_ID, USED_FLAG)
  }
};

/* -------------------------------------------- */
/*  1. The hit                                   */
/* -------------------------------------------- */

async function onHit(workflow) {
  const result = qualifies(workflow);
  if (!result.ok) return;
  const actor = workflow.actor;
  const entry = { dice: result.dice, reason: result.reason, at: Date.now() };
  pending.set(workflow, entry);
  pendingByActor.set(actor.uuid, entry);
  await stampUsed(actor);
  ui.notifications?.info?.(`${displayName(actor)}: Sneak Attack +${result.dice} (${result.reason}).`);
}

/**
 * `{ok, dice, reason}` - reason says what made it count, or why it did not.
 */
export function qualifies(workflow) {
  const no = (reason) => ({ ok: false, dice: null, reason });
  const actor = workflow?.actor;
  if (!actor) return no("No attacker.");
  const feature = featureOf(actor, FEATURE) ?? actor.items?.find(i => /^sneak attack/i.test(i.name ?? ""));
  if (!feature) return no("No Sneak Attack.");
  if (premade(feature)) {
    if (!warned.has(feature.uuid ?? feature.id)) {
      warned.add(feature.uuid ?? feature.id);
      ui.notifications?.warn?.(`${actor.name}'s ${feature.name} carries ${premadeSource(feature) || "a premade"}'s automation, so Table Automations leaves Sneak Attack to it. Replace the item with a plain one to use this module's.`, { permanent: true });
    }
    return no("Premade automation on the feature.");
  }
  const activity = workflow.activity;
  if (activity && activity.type !== "attack") return no("Not an attack.");
  const item = workflow.item;
  if (item?.type !== "weapon") return no("Not a weapon attack.");
  if (!finesseOrRanged(item, activity, workflow)) return no("Neither Finesse nor Ranged.");
  const target = first(workflow.hitTargets);
  if (!target) return no("No hit.");
  if (usedThisTurn(actor)) return no("Already used this turn.");
  const dice = diceOf(actor, feature);
  if (!dice) return no("No dice found on the Sneak Attack feature.");

  const { advantage, disadvantage } = advantageOf(workflow);
  if (advantage) return { ok: true, dice, reason: "Advantage" };
  if (disadvantage) return no("Disadvantage on the attack.");
  const ally = allyNextTo(workflow.token ?? tokenOf(actor), target.object ?? target);
  if (ally) return { ok: true, dice, reason: `${ally.name} next to the target` };
  return no("No Advantage and no ally within 5 ft of the target.");
}

const first = (set) => (set ? [...set][0] : undefined);
const tokenOf = (actor) => actor?.token?.object ?? actor?.getActiveTokens?.()?.[0] ?? null;

/**
 * Finesse: the weapon's property. Ranged: a ranged weapon attack, or a melee weapon
 * thrown (dnd5e's attack mode).
 */
function finesseOrRanged(item, activity, workflow) {
  const props = item.system?.properties;
  if (props?.has?.("fin") || (Array.isArray(props) && props.includes("fin"))) return true;
  const mode = String(workflow.attackMode ?? workflow.rollOptions?.attackMode ?? "");
  if (/ranged|thrown/.test(mode)) return true;
  const type = activity?.actionType ?? activity?.attack?.type?.value;
  if (type === "rwak" || type === "ranged") return true;
  return item.system?.actionType === "rwak";
}

/**
 * The roll's net Advantage: dnd5e's D20Roll knows it (`hasAdvantage` is false when
 * Advantage and Disadvantage cancel). Midi's own flags when there is no roll.
 */
function advantageOf(workflow) {
  const roll = workflow.attackRoll;
  if (roll && ("hasAdvantage" in roll || "hasDisadvantage" in roll)) {
    return { advantage: !!roll.hasAdvantage, disadvantage: !!roll.hasDisadvantage };
  }
  const adv = !!workflow.advantage, dis = !!workflow.disadvantage;
  return { advantage: adv && !dis, disadvantage: dis && !adv };
}

/**
 * Another creature on the attacker's side within 5 ft of the target that is not
 * Incapacitated (or worse) and not at 0 HP. "On the attacker's side": the same
 * disposition as the attacker, or the opposite of the target's.
 */
function allyNextTo(attacker, target) {
  const tokens = globalThis.canvas?.tokens?.placeables ?? [];
  if (!attacker || !target || !tokens.length) return null;
  const mine = attacker.document?.disposition;
  const theirs = target.document?.disposition;
  return tokens.find(t => {
    if (t === attacker || t === target || t.id === attacker.id || t.id === target.id) return false;
    const d = t.document?.disposition;
    const side = (d === mine && mine !== theirs) || (d !== 0 && theirs !== 0 && d === -theirs);
    if (!side || !t.actor) return false;
    if (INCAPACITATING.some(s => t.actor.statuses?.has?.(s))) return false;
    if ((Number(t.actor.system?.attributes?.hp?.value) || 0) <= 0 && t.actor.system?.attributes?.hp?.max) return false;
    return within5(t, target);
  }) ?? null;
}

function within5(a, b) {
  const measure = globalThis.MidiQOL?.computeDistance;
  if (typeof measure === "function") {
    try {
      const d = measure(a, b, { wallsBlock: false });
      if (d >= 0) return d <= 5;
    } catch { /* below */ }
  }
  // No Midi to measure: grid squares edge to edge.
  const size = globalThis.canvas?.grid?.size ?? 100;
  const box = (t) => ({ x: t.document.x, y: t.document.y, w: t.document.width * size, h: t.document.height * size });
  const p = box(a), q = box(b);
  const gapX = Math.max(0, q.x - (p.x + p.w), p.x - (q.x + q.w));
  const gapY = Math.max(0, q.y - (p.y + p.h), p.y - (q.y + q.h));
  return gapX < size && gapY < size;
}

/* -------------------------------------------- */
/*  Once per turn                                */
/* -------------------------------------------- */

function turnKey() {
  const combat = game.combat;
  if (!combat?.started) return null;
  return `${combat.id}:${combat.round ?? 0}:${combat.turn ?? 0}`;
}

function usedThisTurn(actor) {
  const key = turnKey();
  if (!key) return false;
  if (!combatantOf(actor)) return false;
  return actor.getFlag?.(MODULE_ID, USED_FLAG) === key || usedHere.has(`${actor.uuid}:${key}`);
}

async function stampUsed(actor) {
  const key = turnKey();
  if (!key || !combatantOf(actor)) return;
  usedHere.add(`${actor.uuid}:${key}`);
  try {
    await actor.setFlag?.(MODULE_ID, USED_FLAG, key);
  } catch (err) {
    console.warn(`${MODULE_ID} | Sneak Attack: could not stamp the turn on ${actor.name}`, err);
  }
}

/* -------------------------------------------- */
/*  The dice                                     */
/* -------------------------------------------- */

/**
 * "3d6": the Rogue's scale value first (it grows with the level), then the feature's
 * own damage formula, then the dice its description names.
 */
export function diceOf(actor, feature = featureOf(actor, FEATURE)) {
  if (!actor) return null;
  const data = actor.getRollData?.() ?? {};
  const scale = data.scale?.rogue?.[FEATURE] ?? data.scale?.rogue?.sneakAttack;
  const fromScale = scale?.formula ?? (typeof scale === "string" ? scale : null);
  if (fromScale && /d\d/.test(fromScale)) return String(fromScale);

  for (const activity of activitiesOf(feature)) {
    for (const part of activity?.damage?.parts ?? []) {
      const formula = part?.formula ?? (part?.number && part?.denomination ? `${part.number}d${part.denomination}` : part?.custom?.formula);
      const resolved = resolve(formula, data);
      if (resolved) return resolved;
    }
  }
  const text = String(feature?.system?.description?.value ?? "");
  const match = text.match(/\((\d+d\d+)\)/) ?? text.match(/\b(\d+d\d+)\b/);
  if (match) return match[1];
  // A Rogue without the scale value (an old character): half the level, rounded up.
  const level = Number(actor.classes?.rogue?.system?.levels ?? data.classes?.rogue?.levels) || 0;
  return level ? `${Math.ceil(level / 2)}d6` : null;
}

function activitiesOf(item) {
  const all = item?.system?.activities;
  return all?.contents ?? (all?.[Symbol.iterator] ? [...all] : Object.values(all ?? {}));
}

function resolve(formula, data) {
  if (!formula) return null;
  let text = String(formula);
  try {
    if (globalThis.Roll?.replaceFormulaData) text = Roll.replaceFormulaData(text, data, { missing: "0" });
  } catch { /* keep it as it is */ }
  return /\d+d\d+/.test(text) ? text.trim() : null;
}

/* -------------------------------------------- */
/*  2. The damage roll                           */
/* -------------------------------------------- */

export function addDice(config) {
  const activity = config?.subject;
  const actor = activity?.actor;
  if (!actor) return;
  const workflow = config.workflow ?? config.midiOptions?.workflow;
  // With the workflow named, only its own mark counts: a mark left by a hit whose
  // damage never came must not land on the next attack.
  let entry;
  if (workflow) {
    entry = pending.get(workflow);
    pending.delete(workflow);
  } else {
    const byActor = pendingByActor.get(actor.uuid);
    if (byActor && Date.now() - byActor.at < PENDING_MS) entry = byActor;
  }
  if (!entry || entry.used) return;
  entry.used = true;
  pendingByActor.delete(actor.uuid);

  const rolls = config.rolls ?? [];
  const roll = rolls.find(r => r?.base) ?? rolls[0];
  if (!roll) return;
  roll.parts ??= [];
  roll.parts.push(entry.dice);
}
