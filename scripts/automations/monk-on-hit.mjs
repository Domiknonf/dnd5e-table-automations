import { MODULE_ID, HUD_ID } from "../const.mjs";
import { untilEndOfNextTurn } from "../lib/next-turn.mjs";
import { featureOf, combatantOf } from "../lib/actors.mjs";
import { focusPool } from "./monk-uncanny-metabolism.mjs";
import { esc, header, option, body, budget } from "../lib/choice-dialog.mjs";

/**
 * Monk - everything that happens ON an Unarmed Strike hit, in ONE question (2024):
 *
 *   Empowered Strikes (6). The Unarmed Strike can deal Force damage instead of its
 *   normal type.
 *   Stunning Strike (5). Once per turn on a hit, 1 Focus Point: Constitution save or
 *   Stunned until the start of the monk's next turn; on a success Speed halved and
 *   the next attack against it has Advantage.
 *   Hand of Harm (Warrior of Mercy 3). Once per turn on a hit that deals damage,
 *   1 Focus Point: Martial Arts die + Wisdom modifier extra Necrotic damage.
 *   Physician's Touch (Warrior of Mercy 6). Hand of Harm can also poison the target
 *   until the end of the monk's next turn.
 *
 * dnd5e has no on-hit trigger, and premades that add one each ask on their own -
 * three questions per hit. Here, under Midi QoL:
 *
 * 1. `midi-qol.AttackRollComplete` (Midi awaits it; the hits are known, damage is not
 *    rolled yet): if Stunning Strike or Hand of Harm can be used, the player gets one
 *    dialog with a checkbox each, plus "Force damage" for Empowered Strikes and the
 *    poison for Physician's Touch.
 * 2. `dnd5e.preRollDamageV2`: the Unarmed Strike's damage turns Force when the monk's
 *    remembered Empowered Strikes choice says so (a flag on the actor, set by the
 *    checkbox; Force until changed). No question needed for that alone.
 * 3. `midi-qol.RollComplete`: what was ticked is used - each feature's OWN activity on
 *    the creature that was hit (its save, its damage, its Focus Point, its card), so
 *    the items decide the numbers. Hand of Harm only if the strike dealt damage.
 *    The poison is put on by this module and ends at the end of the MONK's next turn.
 *
 * Once per turn: the HUD's stamp (read only) or this client's memory. Focus Points:
 * a feature is only offered while one is left. The items to use are the ones in this
 * module's compendium (or any with the same identifiers and no premade automation of
 * their own - a premade would ask a second time).
 */

const ID = "monkOnHit";
const STRIKE = "unarmed-strike";
const STUN = "stunning-strike";
const HARM = "hand-of-harm";
const TOUCH = "physicians-touch";
const EMPOWERED = "empowered-strikes";
const FORCE_FLAG = "empoweredForce";
// Concatenated, not a template literal: tools/verify.mjs reads those as i18n keys.
const QUERY = MODULE_ID + ".poisonByHandOfHarm";
const QUERY_TIMEOUT = 30000;

/** What the player ticked, by Midi workflow, between the hit and the end of the roll. */
const chosen = new WeakMap();
/** Workflows that finished before the player answered (a Midi that did not wait). */
const finished = new WeakSet();
/** Turns this client already spent a feature in: `${feature}:${combat}:${combatant}:${turn}`. */
const usedHere = new Set();
/** Items already warned about once this session for carrying a premade's automation. */
const warned = new Set();

export default {
  id: ID,
  name: "Monk: one question on a hit (Stunning Strike, Hand of Harm, Empowered Strikes)",
  hint: "After an Unarmed Strike hits, one dialog offers Stunning Strike, Hand of Harm (with Physician's Touch) and Force damage for Empowered Strikes. Ticked features are used with their own items. Needs Midi QoL; use this module's compendium versions of those items.",

  register(ctx) {
    CONFIG.queries[QUERY] = ctx.guard(answerPoison);
    ctx.on("midi-qol.AttackRollComplete", (workflow) => onHit(workflow));
    ctx.on("midi-qol.RollComplete", (workflow) => onComplete(workflow));
    ctx.on("dnd5e.preRollDamageV2", (config) => empower(config));
  },

  api: {
    /** By hand: `api.monkOnHit.offer(actor, targetToken)` - the question, then the features. */
    async offer(actor, target) {
      actor = actor?.actor ?? actor;
      target = target?.object ?? target ?? [...game.user.targets][0];
      if (!actor?.isOwner || !target) return ui.notifications.warn("Select your monk and target a creature first.");
      const choice = await ask(actor, target);
      if (choice) await useChosen(actor, target, choice, true);
    }
  }
};

/* -------------------------------------------- */
/*  1. The hit                                   */
/* -------------------------------------------- */

const isStrike = (item) => !!item && (item.identifier === STRIKE || /^unarmed strike/i.test(item.name ?? ""));

async function onHit(workflow) {
  const actor = workflow?.actor;
  if (!actor?.isOwner || !isStrike(workflow.item)) return;
  if (workflow.activity && workflow.activity.type !== "attack") return;
  const target = [...(workflow.hitTargets ?? [])][0];
  if (!target) return;
  const token = target.object ?? target;
  const choice = await ask(actor, token);
  if (!choice) return;
  // Midi awaits this hook, so the roll normally waits for the answer. Should it not
  // have, the roll is already over: use the features now rather than never.
  if (finished.has(workflow)) return useChosen(actor, token, { ...choice, harm: choice.harm && dealtDamage(workflow, token) });
  chosen.set(workflow, { ...choice, target: token });
}

/* -------------------------------------------- */
/*  The question                                 */
/* -------------------------------------------- */

const turnKey = () => `${game.combat?.round ?? 0}:${game.combat?.turn ?? 0}`;

function usedThisTurn(actor, feature) {
  if (!game.combat?.started) return false;
  const combatant = combatantOf(actor);
  if (combatant?.flags?.[HUD_ID]?.economy?.oncePerTurn?.[feature] === turnKey()) return true;
  return usedHere.has(`${feature}:${game.combat.id}:${combatant?.id ?? actor.uuid}:${turnKey()}`);
}

function markUsed(actor, feature) {
  if (!game.combat?.started) return;
  const combatant = combatantOf(actor);
  usedHere.add(`${feature}:${game.combat.id}:${combatant?.id ?? actor.uuid}:${turnKey()}`);
}

function focusLeft(actor) {
  const uses = focusPool(actor)?.system?.uses;
  if (!uses) return 0;
  if (uses.value !== undefined && uses.value !== null) return Number(uses.value) || 0;
  return (Number(uses.max) || 0) - (Number(uses.spent) || 0);
}

/** The activity to fire for a feature: its first of the wanted type, else its first. */
function activityOf(item, type) {
  const all = item?.system?.activities?.contents ?? [];
  return all.find(a => a.type === type) ?? all[0] ?? null;
}

/** A premade's own automation on the item would ask a second time: say so, once. */
function warnPremade(item) {
  if (!item || warned.has(item.uuid)) return;
  // The Medkit stamps its own info flag on EVERY item it swaps in, ours included: an
  // item carrying this module's marker is ours, whatever else it carries.
  if (item.flags?.[MODULE_ID]?.medkit) return;
  const info = item.flags?.["chris-premades"]?.info;
  if (info && JSON.stringify(info).includes(MODULE_ID)) return;
  const premade = info || item.flags?.["gambits-premades"];
  if (!premade) return;
  warned.add(item.uuid);
  ui.notifications.warn(`${item.name} still carries a premade automation and may ask again. Replace it in the Medkit with the D&D 5e Table Automations version.`, { permanent: true });
}

const forceChosen = (actor) => actor.getFlag?.(MODULE_ID, FORCE_FLAG) !== false;

/**
 * Asks, and returns `{stun, harm, poison}` - or null when there was nothing to ask or
 * the dialog was closed. Empowered Strikes' answer is stored on the actor at once,
 * because the damage roll that needs it comes next.
 */
async function ask(actor, target) {
  const left = focusLeft(actor);
  const max = Number(focusPool(actor)?.system?.uses?.max) || left;
  const stunItem = featureOf(actor, STUN);
  const harmItem = featureOf(actor, HARM);
  const stunWhy = !activityOf(stunItem, "save") ? null
    : usedThisTurn(actor, STUN) ? "Already used this turn." : left < 1 ? "No Focus Points left." : "";
  const harmWhy = !activityOf(harmItem, "damage") ? null
    : usedThisTurn(actor, HARM) ? "Already used this turn." : left < 1 ? "No Focus Points left." : "";
  const canStun = stunWhy === "";
  const canHarm = harmWhy === "";
  if (!canStun && !canHarm) return null;
  warnPremade(stunItem);
  warnPremade(harmItem);
  const empItem = featureOf(actor, EMPOWERED);
  const touchItem = harmWhy !== null ? featureOf(actor, TOUCH) : null;

  // The numbers as the table says them.
  const data = actor.getRollData?.() ?? {};
  const faces = Number(data.scale?.monk?.die?.faces ?? data.scale?.monk?.["martial-arts"]?.faces) || 6;
  const wis = Number(actor.system?.abilities?.wis?.mod) || 0;
  const dc = 8 + (Number(actor.system?.attributes?.prof) || 0) + wis;
  const signed = (n) => (n < 0 ? `- ${-n}` : `+ ${n}`);
  const name = esc(target.name);

  const options = [];
  if (stunWhy !== null) options.push(option({
    name: "stun", img: stunItem.img, title: "Stunning Strike", cost: 1, why: stunWhy || null,
    effect: `DC ${dc} Constitution save. Fail: <strong>Stunned</strong> until the start of your next turn. `
      + `Success: Speed halved and the next attack against it has Advantage.`
  }));
  if (harmWhy !== null) options.push(option({
    name: "harm", img: harmItem.img, title: "Hand of Harm", cost: 1, why: harmWhy || null,
    effect: `<strong>+1d${faces} ${signed(wis)} Necrotic</strong> damage to ${name}.`
  }));
  if (touchItem) options.push(option({
    name: "poison", sub: true, title: "Physician's Touch", cost: "with Hand of Harm", checked: true,
    why: harmWhy || null,
    effect: `${name} is also <strong>Poisoned</strong> until the end of your next turn.`
  }));
  if (empItem) options.push(option({
    name: "force", img: empItem.img, title: "Empowered Strikes", cost: 0, checked: forceChosen(actor),
    effect: `This strike deals <strong>Force</strong> damage instead of its normal type. Remembered for the next strikes.`
  }));
  const content = body(
    header({
      img: target.document?.texture?.src ?? target.actor?.img, title: `${esc(actor.name)} hits ${name}`,
      sub: "Unarmed Strike - add a technique before the damage is rolled",
      points: { left, max }
    }),
    options,
    left < 2 && canStun && canHarm ? "One Focus Point left: pick one of the two." : ""
  );

  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: "Unarmed Strike: on a hit", icon: "fa-solid fa-hand-fist" },
    position: { width: 460 },
    content,
    render: budget(left, { poison: "harm" }),
    rejectClose: false,
    buttons: [
      {
        action: "ok", label: "Strike", icon: "fa-solid fa-hand-fist", default: true,
        callback: (event, button) => {
          const el = button.form?.elements ?? {};
          return {
            stun: !!el.stun?.checked && !el.stun.disabled, harm: !!el.harm?.checked && !el.harm.disabled,
            poison: !!el.poison?.checked, force: el.force ? !!el.force.checked : null
          };
        }
      },
      { action: "plain", label: "Just the strike", icon: "fa-solid fa-xmark",
        callback: (event, button) => ({ stun: false, harm: false, poison: false,
          force: button.form?.elements?.force ? !!button.form.elements.force.checked : null }) }
    ]
  });
  if (!answer || typeof answer !== "object") return null;
  if (answer.force !== null && answer.force !== forceChosen(actor)) {
    await actor.setFlag(MODULE_ID, FORCE_FLAG, answer.force);
  }
  // Two ticked on one point: the first one wins, as it would at the table.
  if (answer.stun && answer.harm && left < 2) answer.harm = false;
  return answer.stun || answer.harm ? answer : null;
}

/* -------------------------------------------- */
/*  2. Empowered Strikes                         */
/* -------------------------------------------- */

function empower(config) {
  const activity = config?.subject;
  const actor = activity?.actor;
  if (!actor || !isStrike(activity.item) || !featureOf(actor, EMPOWERED)) return;
  if (!forceChosen(actor)) return;
  for (const roll of config.rolls ?? []) {
    roll.options ??= {};
    const types = new Set(roll.options.types ?? (roll.options.type ? [roll.options.type] : []));
    types.add("force");
    roll.options.types = [...types];
    roll.options.type = "force";
  }
}

/* -------------------------------------------- */
/*  3. After the roll                            */
/* -------------------------------------------- */

async function onComplete(workflow) {
  const choice = chosen.get(workflow);
  if (!choice) {
    if (workflow) finished.add(workflow);
    return;
  }
  chosen.delete(workflow);
  const actor = workflow.actor;
  const damaged = dealtDamage(workflow, choice.target);
  return useChosen(actor, choice.target, { ...choice, harm: choice.harm && damaged });
}

/**
 * Whether this token took damage from the workflow: Midi's per-target damage list
 * when it has one, the rolled total otherwise.
 */
function dealtDamage(workflow, token) {
  const list = workflow.damageList;
  if (Array.isArray(list) && list.length) {
    const ids = new Set([token?.id, token?.document?.id, token?.uuid, token?.document?.uuid].filter(Boolean));
    const entry = list.find(d => ids.has(d.tokenId) || ids.has(d.tokenUuid) || ids.has(d.targetUuid));
    if (entry) return Number(entry.hpDamage ?? 0) + Number(entry.tempDamage ?? 0) > 0
      || Number(entry.totalDamage ?? entry.appliedDamage ?? 0) > 0;
  }
  return Number(workflow.damageTotal ?? 0) > 0;
}

async function useChosen(actor, target, { stun, harm, poison }, force = false) {
  const fire = async (feature, type) => {
    const activity = activityOf(featureOf(actor, feature), type);
    if (!activity || (!force && usedThisTurn(actor, feature))) return false;
    target.setTarget?.(true, { releaseOthers: true, groupSelection: false });
    const result = await activity.use({}, { configure: false }, {});
    if (!result) return false;
    markUsed(actor, feature);
    return true;
  };
  if (stun) await fire(STUN, "save");
  if (harm && await fire(HARM, "damage") && poison && featureOf(actor, TOUCH)) await poisonTarget(actor, target);
}

/* -------------------------------------------- */
/*  Physician's Touch                            */
/* -------------------------------------------- */

async function poisonTarget(actor, target) {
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
  data.origin = featureOf(monk, HARM)?.uuid ?? monk.uuid;
  data.description = `Poisoned by ${monk.name}'s Hand of Harm, until the end of ${monk.name}'s next turn.`;
  data.flags = foundry.utils.mergeObject(data.flags ?? {}, {
    [MODULE_ID]: { automation: ID, expiry: untilEndOfNextTurn(monk) }
  });
  await target.createEmbeddedDocuments("ActiveEffect", [data]);
  return true;
}
