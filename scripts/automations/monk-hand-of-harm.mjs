import { MODULE_ID, HUD_ID } from "../const.mjs";
import { untilEndOfNextTurn } from "../lib/next-turn.mjs";
import { featureOf, combatantOf } from "../lib/actors.mjs";

/**
 * Monk (Warrior of Mercy) - Hand of Harm, and Physician's Touch on top of it (2024):
 *
 *   Hand of Harm. Once per turn when you hit a creature with an Unarmed Strike and
 *   deal damage, you can expend 1 Focus Point to deal extra Necrotic damage equal to
 *   one roll of your Martial Arts die plus your Wisdom modifier.
 *
 *   Physician's Touch (level 6). When you use Hand of Harm on a creature, you can
 *   also give that creature the Poisoned condition until the end of your next turn.
 *
 * dnd5e has no "on hit" trigger, so the Hand of Harm feature just sits on the sheet
 * and is never offered. Here: after an Unarmed Strike's attack hits and deals damage
 * (Midi QoL's RollComplete, on the client that made the attack), the attacker is
 * asked. Yes uses the Hand of Harm feature's own activity on that creature - its
 * damage, its Focus Point, its card, exactly as from the sheet - and the HUD marks it
 * used this turn as it would for any use. With Physician's Touch the same question
 * carries a checkbox for the poison, which this module puts on the target and ends
 * at the end of the MONK's next turn (lib/next-turn.mjs, `of`).
 *
 * Not offered when: no Focus Point is left, Hand of Harm was already used this turn
 * (the HUD's once-per-turn stamp, or this client's own memory of it), or the strike
 * dealt no damage. Needs Midi QoL: without it there is no hit to react to.
 */

const ID = "monkHandOfHarm";
const HARM = "hand-of-harm";
const TOUCH = "physicians-touch";
const STRIKE = "unarmed-strike";
const FOCUS = ["monks-focus", "focus-points", "ki", "ki-points"];
// Concatenated, not a template literal: tools/verify.mjs reads those as i18n keys.
const QUERY = MODULE_ID + ".poisonByHandOfHarm";
const QUERY_TIMEOUT = 30000;

/** Turns this client already spent it in, for when the HUD is not there to ask. */
const usedHere = new Set();

export default {
  id: ID,
  name: "Monk: Hand of Harm",
  hint: "After an Unarmed Strike hits and deals damage, a Warrior of Mercy is asked whether to use Hand of Harm (1 Focus Point, once per turn). With Physician's Touch the target can also be poisoned until the end of the monk's next turn. Needs Midi QoL.",

  register(ctx) {
    CONFIG.queries[QUERY] = ctx.guard(answerPoison);
    ctx.on("midi-qol.RollComplete", (workflow) => onRollComplete(workflow));
  },

  api: {
    /** By hand: `api.monkHandOfHarm.offer(actor, targetToken)` - the question, as after a hit. */
    async offer(actor, target) {
      actor = actor?.actor ?? actor;
      target = target?.object ?? target ?? [...game.user.targets][0];
      if (!actor?.isOwner || !target) return ui.notifications.warn("Select your monk and target a creature first.");
      return offer(actor, target, { force: true });
    }
  }
};

/* -------------------------------------------- */
/*  The hit                                      */
/* -------------------------------------------- */

async function onRollComplete(workflow) {
  const actor = workflow?.actor;
  const item = workflow?.item;
  if (!actor?.isOwner || !isUnarmedStrike(item)) return;
  if (workflow.activity && workflow.activity.type !== "attack") return;
  if (!harmItem(actor)) return;
  const target = [...(workflow.hitTargets ?? [])].find(t => dealtDamage(workflow, t));
  if (!target) return;
  return offer(actor, target.object ?? target);
}

function isUnarmedStrike(item) {
  if (!item) return false;
  if (item.identifier === STRIKE) return true;
  return /^unarmed strike/i.test(item.name ?? "");
}

/**
 * Whether this token took damage from the workflow. Midi's damage list when it has
 * one (per target, after resistances); the rolled total otherwise.
 */
function dealtDamage(workflow, token) {
  const list = workflow.damageList;
  if (Array.isArray(list) && list.length) {
    const ids = new Set([token?.id, token?.document?.id, token?.uuid, token?.document?.uuid].filter(Boolean));
    const entry = list.find(d => ids.has(d.tokenId) || ids.has(d.tokenUuid) || ids.has(d.targetUuid));
    if (entry) {
      const dealt = Number(entry.hpDamage ?? 0) + Number(entry.tempDamage ?? 0);
      if (dealt > 0 || Number(entry.totalDamage ?? entry.appliedDamage ?? 0) > 0) return true;
      return false;
    }
  }
  return Number(workflow.damageTotal ?? 0) > 0;
}

/* -------------------------------------------- */
/*  The question                                 */
/* -------------------------------------------- */

const harmItem = (actor) => featureOf(actor, HARM)
  ?? actor.items.find(i => /^hand of harm/i.test(i.name ?? "")) ?? null;

function focusItem(actor) {
  for (const id of FOCUS) {
    const item = featureOf(actor, id);
    if (item) return item;
  }
  return null;
}

/** Focus Points left, or null when the monk has no pool to ask about. */
function focusLeft(actor) {
  const uses = focusItem(actor)?.system?.uses;
  if (!uses) return null;
  return Number(uses.value ?? ((Number(uses.max) || 0) - (Number(uses.spent) || 0)));
}

const turnKey = (combat = game.combat) => `${combat?.round ?? 0}:${combat?.turn ?? 0}`;

/** Used this turn - by the HUD's stamp (read only), or by this client. */
function usedThisTurn(actor) {
  if (!game.combat?.started) return false;
  const combatant = combatantOf(actor);
  const key = turnKey();
  if (combatant?.flags?.[HUD_ID]?.economy?.oncePerTurn?.[HARM] === key) return true;
  return usedHere.has(`${game.combat.id}:${combatant?.id ?? actor.uuid}:${key}`);
}

function markUsed(actor) {
  if (!game.combat?.started) return;
  const combatant = combatantOf(actor);
  usedHere.add(`${game.combat.id}:${combatant?.id ?? actor.uuid}:${turnKey()}`);
}

async function offer(actor, target, { force = false } = {}) {
  const item = harmItem(actor);
  const activities = item?.system?.activities?.contents ?? [];
  const activity = activities.find(a => a.type === "damage") ?? activities[0] ?? null;
  if (!activity) return;
  if (!force && usedThisTurn(actor)) return;
  const left = focusLeft(actor);
  if (left !== null && left < 1) return;

  const touch = !!featureOf(actor, TOUCH);
  const esc = (t) => (foundry.utils.escapeHTML ?? Handlebars.escapeExpression)(String(t ?? ""));
  const content = `<p>${esc(actor.name)} hit ${esc(target.name)} with an Unarmed Strike.
    Use <strong>Hand of Harm</strong> (1 Focus Point${left !== null ? `, ${left} left` : ""})
    for extra Necrotic damage?</p>`
    + (touch ? `<label class="checkbox"><input type="checkbox" name="poison" checked>
      Physician's Touch: also poison ${esc(target.name)} until the end of your next turn</label>` : "");

  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: "Hand of Harm", icon: "fa-solid fa-hand-fist" },
    content,
    rejectClose: false,
    buttons: [
      {
        action: "yes", label: "Use it", icon: "fa-solid fa-check", default: true,
        callback: (event, button) => ({ poison: !!button.form?.elements?.poison?.checked })
      },
      { action: "no", label: "Not now", icon: "fa-solid fa-xmark" }
    ]
  });
  if (!answer || answer === "no") return;

  // Hand of Harm's own activity rolls against the user's targets: make that the
  // creature just hit, and nothing else.
  target.setTarget?.(true, { releaseOthers: true, groupSelection: false });
  const result = await activity.use({}, { configure: false }, {});
  if (!result) return;
  markUsed(actor);
  if (answer.poison) await poison(actor, target);
}

/* -------------------------------------------- */
/*  Physician's Touch                            */
/* -------------------------------------------- */

async function poison(actor, target) {
  const request = { actorUuid: actor.uuid, targetUuid: target.document?.uuid ?? target.uuid, userId: game.user.id };
  const gm = game.users.activeGM;
  if (game.user.isGM || !gm) return poisonHere(actor, request.targetUuid);
  try {
    await gm.query(QUERY, request, { timeout: QUERY_TIMEOUT });
  } catch (err) {
    console.warn(`${MODULE_ID} | no answer from the GM to Physician's Touch`, err);
  }
}

/** CONFIG.queries handler, on the GM's client. Only for a player who owns the monk. */
async function answerPoison({ actorUuid, targetUuid, userId } = {}) {
  if (!game.user.isGM) return false;
  const actor = await fromUuid(actorUuid);
  const user = game.users.get(userId);
  if (!actor || !user || !actor.testUserPermission(user, "OWNER")) return false;
  return poisonHere(actor, targetUuid);
}

async function poisonHere(monk, targetUuid) {
  const doc = await fromUuid(targetUuid);
  const target = doc?.actor ?? doc;
  if (!target?.createEmbeddedDocuments) return false;
  const base = await ActiveEffect.implementation.fromStatusEffect("poisoned");
  const data = base.toObject();
  data.name = `${data.name} (Physician's Touch)`;
  data.origin = harmItem(monk)?.uuid ?? monk.uuid;
  data.description = `Poisoned by ${monk.name}'s Hand of Harm, until the end of ${monk.name}'s next turn.`;
  data.flags = foundry.utils.mergeObject(data.flags ?? {}, {
    [MODULE_ID]: { automation: ID, expiry: untilEndOfNextTurn(monk) }
  });
  await target.createEmbeddedDocuments("ActiveEffect", [data]);
  return true;
}
