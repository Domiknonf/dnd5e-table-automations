import { MODULE_ID } from "../const.mjs";
import { tokenDistance } from "../lib/zero-hp.mjs";
import { focusPool } from "./monk-uncanny-metabolism.mjs";
import { esc, header, option, body } from "../lib/choice-dialog.mjs";
import { linkToCanvas, numberDuplicates } from "../lib/canvas-pick.mjs";
import { featureOf } from "../lib/actors.mjs";
import { cannotReact, dropMidiReactions } from "../lib/reactions.mjs";
import { damageIn, reduceDamage } from "../lib/reduce-damage.mjs";

/**
 * Monk - Deflect Attacks (2024):
 *
 *   When an attack roll hits you and its damage includes Bludgeoning, Piercing or Slashing
 *   damage, you can take a Reaction to reduce the attack's total damage against you by
 *   1d10 plus your Dexterity modifier and Monk level.
 *   If you reduce the damage to 0, you can expend 1 Focus Point to redirect some of the
 *   attack's force: a creature you can see within 5 feet (melee attack) or 60 feet (ranged
 *   attack) makes a Dexterity save against your Focus DC, taking two rolls of your Martial
 *   Arts die plus your Dexterity modifier on a failure, of the attack's damage type.
 *
 * With THIS MODULE'S compendium item both happen here, on the client that ran the attack.
 * Midi QoL awaits `midi-qol.preTargetDamageApplication` between working the damage out and
 * applying it: the monk's player is asked (the GM, with no player online), the reaction is
 * used and the damage in Midi's entry goes down. With Deflect Energy (level 13), any type.
 *
 * With any other Deflect Attacks (CPR's), the reduction stays with that item, and only the
 * redirect is offered: when the monk took 0 damage and the item was used in the last minute.
 *
 * The redirect comes at `midi-qol.RollComplete`, with the creatures in range to click. The
 * chosen one rolls its save, the damage is rolled and, on a failure, applied. That needs the
 * GM's client (the target is usually not the player's); a player attacking a monk gets the
 * reduction, not the redirect.
 */

const ID = "monkDeflectAttacks";
const DEFLECT = "deflect-attacks";
const PHYSICAL = new Set(["bludgeoning", "piercing", "slashing"]);
const RECENT_MS = 60000;
// Concatenated, not a template literal: tools/verify.mjs reads those as i18n keys.
const QUERY = MODULE_ID + ".deflectRedirect";
const QUERY_TIMEOUT = 90000;
const REDUCE_QUERY = MODULE_ID + ".deflectReduce";
const REDUCE_TIMEOUT = 45000; // the attack waits for this answer

/** What was deflected: attack workflow -> token uuid -> { left, zero }. Never on the workflow itself. */
const deflected = new WeakMap();
/** Items being used for an answered question, on this client: their card needs no roll of its own. */
const answering = new Set();

const isOurItem = (item) => item?.identifier === DEFLECT && item.flags?.[MODULE_ID]?.automation === ID;

export default {
  id: ID,
  name: "Monk: Deflect Attacks",
  hint: "With this module's Deflect Attacks, the monk's player is asked on a hit and the damage is reduced before it is applied. When Deflect Attacks (this one or another) brings an attack's damage to 0, the monk's player may spend 1 Focus Point to redirect it: pick a creature in range, it makes a Dexterity save or takes 2 Martial Arts dice + Dexterity of the attack's type. Needs Midi QoL.",

  register(ctx) {
    CONFIG.queries[QUERY] = ctx.guard(answerAsk);
    CONFIG.queries[REDUCE_QUERY] = ctx.guard(answerReduce);
    ctx.on("midi-qol.preTargetDamageApplication", (token, data) => onDamage(token, data));
    ctx.on("midi-qol.RollComplete", (workflow) => onAttack(workflow));
    ctx.on("midi-qol.ReactionFilter", (reactions, options, triggerType, uuids) =>
      dropMidiReactions(reactions, uuids, (activity) => isOurItem(activity?.item)));
    ctx.on("dnd5e.postUseActivity", usedByHand);
  },

  api: {
    /** By hand (GM): `api.monkDeflectAttacks.redirect(monkToken, "bludgeoning", false)`. */
    redirect(monkToken, type = "bludgeoning", ranged = false) {
      const token = monkToken?.document ?? monkToken ?? canvas.tokens.controlled[0]?.document;
      if (!game.user.isGM || !token?.actor) return ui.notifications.warn("GM only: select the monk's token first.");
      return offer(token, type, ranged);
    }
  }
};

/* -------------------------------------------- */
/*  The attack                                   */
/* -------------------------------------------- */

async function onAttack(workflow) {
  if (!game.user.isGM && game.users.activeGM) return;
  if (!workflow?.activity || workflow.activity.type !== "attack") return;
  const ranged = isRanged(workflow);
  for (const hit of workflow.hitTargets ?? []) {
    const token = hit.document ?? hit;
    const actor = token.actor;
    const deflect = featureOf(actor, DEFLECT);
    if (!deflect) continue;
    const type = attackType(workflow, actor);
    if (!type) continue;
    const done = isOurItem(deflect)
      ? deflected.get(workflow)?.get(token.uuid)?.zero
      : tookNothing(workflow, token) && usedRecently(actor, deflect);
    if (done) await offer(token, type, ranged);
  }
}

/** A thrown dagger is a melee weapon making a ranged attack. */
function isRanged(workflow) {
  return workflow.activity.attack?.type?.value === "ranged" || String(workflow.attackMode ?? "").startsWith("thrown");
}

/**
 * The type the monk can deflect, or null: the first of Bludgeoning, Piercing, Slashing among
 * the attack's damage rolls; with Deflect Energy, else simply the first.
 */
function attackType(workflow, monk) {
  const rolls = workflow.damageRolls?.length ? workflow.damageRolls : [workflow.damageRoll];
  const types = rolls.map(roll => roll?.options?.type).filter(Boolean);
  if (!types.length) types.push(...(workflow.damageDetail ?? []).map(d => d.type).filter(Boolean));
  return types.find(t => PHYSICAL.has(t)) ?? (featureOf(monk, "deflect-energy") ? types[0] : null) ?? null;
}

function tookNothing(workflow, token) {
  const ids = new Set([token.id, token.uuid, token.object?.id].filter(Boolean));
  const entry = (workflow.damageList ?? []).find(d => ids.has(d.tokenId) || ids.has(d.tokenUuid) || ids.has(d.targetUuid));
  if (!entry) return false;
  return Number(entry.hpDamage ?? 0) + Number(entry.tempDamage ?? 0) <= 0;
}

/** Deflect Attacks' card in the chat within the last minute. */
function usedRecently(actor, item) {
  const now = Date.now();
  return (game.messages?.contents ?? []).slice(-30).some(m => {
    if (now - (m.timestamp ?? 0) > RECENT_MS) return false;
    if (m.flags?.dnd5e?.item?.uuid === item.uuid) return true;
    return m.speaker?.actor === actor.id && /deflect attacks/i.test(`${m.flavor ?? ""} ${m.content ?? ""}`);
  });
}

function focusLeft(actor) {
  const uses = focusPool(actor)?.system?.uses;
  if (!uses) return 0;
  if (uses.value !== undefined && uses.value !== null) return Number(uses.value) || 0;
  return (Number(uses.max) || 0) - (Number(uses.spent) || 0);
}

/** The player to ask: the first of the monk's owners who is online. */
function playerOf(monk) {
  return (game.users ?? [])
    .filter(u => u.active && !u.isGM && monk.testUserPermission(u, "OWNER"))
    .sort((a, b) => a.id.localeCompare(b.id))[0];
}

/* -------------------------------------------- */
/*  The reduction                                */
/* -------------------------------------------- */

function reductionFormula(monk) {
  const dex = Number(monk.system?.abilities?.dex?.mod) || 0;
  const level = Number(monk.classes?.monk?.system?.levels) || 0;
  return `1d10 ${dex < 0 ? "-" : "+"} ${Math.abs(dex)} + ${level}`;
}

/** midi-qol.preTargetDamageApplication, awaited by Midi; `ditem` is what it will apply. */
export async function onDamage(target, { workflow, ditem } = {}) {
  if (!ditem || workflow?.activity?.type !== "attack" || !(ditem.isHit ?? ditem.wasHit)) return;
  const token = target?.document ?? target;
  const monk = token?.actor;
  const item = featureOf(monk, DEFLECT);
  if (!isOurItem(item) || !attackType(workflow, monk)) return;
  const damage = damageIn(ditem);
  if (damage <= 0) return;

  let marks = deflected.get(workflow);
  if (!marks) deflected.set(workflow, marks = new Map());
  // Midi may apply one attack in two parts: one question, and what is left counts for the second.
  let mark = marks.get(token.uuid);
  if (!mark) {
    if (cannotReact(monk)) return;
    marks.set(token.uuid, mark = { left: 0, total: 0, zero: true });
    const total = await askReduce(token, item, damage, workflow);
    mark.left = mark.total = total ?? 0;
  }
  if (mark.total) mark.left = reduceDamage(ditem, mark.left, monk.system.attributes.hp, `Deflect Attacks: -${mark.total}`);
  mark.zero = mark.zero && mark.total > 0 && damageIn(ditem) === 0;
}

/** The reduction rolled, or null: declined, no answer, or the reaction could not be used. */
async function askReduce(token, item, damage, workflow) {
  const monk = token.actor;
  const request = {
    actorUuid: monk.uuid, itemId: item.id, monkImg: token.texture?.src ?? monk.img, damage,
    attacker: workflow.token?.name ?? workflow.actor?.name ?? "", attack: workflow.item?.name ?? "", timeout: REDUCE_TIMEOUT
  };
  const user = playerOf(monk) ?? game.users?.activeGM ?? game.user;
  try {
    const total = user === game.user ? await answerReduce(request) : await user.query(REDUCE_QUERY, request, { timeout: REDUCE_TIMEOUT });
    return Number(total) > 0 ? Number(total) : null;
  } catch (err) {
    // A timeout lands here as well: no answer is a no.
    console.warn(`${MODULE_ID} | Deflect Attacks: no answer from ${user?.name}`, err);
    return null;
  }
}

/** CONFIG.queries handler, on the client of whoever is asked. The roll's total, or null. */
export async function answerReduce(request) {
  const { actorUuid, itemId, monkImg, damage, attacker, attack, timeout } = request ?? {};
  const asked = Date.now();
  const monk = await fromUuid(actorUuid);
  const item = monk?.items?.get(itemId);
  const activity = [...(item?.system?.activities ?? [])][0];
  if (!activity) return null;
  const formula = reductionFormula(monk);
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: item.name, icon: "fa-solid fa-hand" },
    content: body(header({
      img: monkImg, title: `${esc(attacker || "An attack")} hits ${esc(monk.name)}${attack ? ` with ${esc(attack)}` : ""}`,
      sub: "Deflect Attacks: use your reaction?"
    }), [`<p class="ta-roll-line"><strong>${esc(damage)}</strong> damage, reduced by <strong>${esc(formula)}</strong>.</p>`]),
    rejectClose: false,
    yes: { label: "Use reaction", icon: "fa-solid fa-hand", default: true },
    no: { label: "Not now", icon: "fa-solid fa-xmark" }
  });
  if (!confirmed) return null;
  // The attack went on without the answer; using the reaction now would spend it for nothing.
  if (timeout && Date.now() - asked > timeout - 1000) {
    ui.notifications.warn("Too late for Deflect Attacks - nothing was spent.");
    return null;
  }
  answering.add(item.uuid);
  try {
    if (!await activity.use({}, { configure: false })) return null;
  } finally {
    answering.delete(item.uuid);
  }
  return rollReduction(monk);
}

async function rollReduction(monk) {
  const roll = await new Roll(reductionFormula(monk)).evaluate();
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: monk }), flavor: "Deflect Attacks: damage reduced by" });
  return roll.total;
}

/** dnd5e.postUseActivity: clicked by hand (no Midi, or the question missed) - the number, for the GM to apply. */
function usedByHand(activity) {
  if (!isOurItem(activity?.item) || answering.has(activity.item.uuid)) return;
  rollReduction(activity.actor).catch(err => console.error(`${MODULE_ID} | Deflect Attacks roll failed`, err));
}

/* -------------------------------------------- */
/*  The offer                                    */
/* -------------------------------------------- */

async function offer(token, type, ranged) {
  const monk = token.actor;
  if (focusLeft(monk) < 1) return;
  const scene = token.parent;
  const reach = ranged ? 60 : 5;
  const candidates = numberDuplicates([...(scene?.tokens ?? [])]
    .filter(t => t.id !== token.id && t.actor && !t.hidden)
    .map(t => ({ id: t.id, name: t.name, img: t.texture?.src ?? t.actor?.img, distance: tokenDistance(scene, t, token) }))
    .filter(c => c.distance <= reach)
    .sort((a, b) => a.distance - b.distance));
  if (!candidates.length) return;

  const data = monk.getRollData?.() ?? {};
  const faces = Number(data.scale?.monk?.die?.faces ?? data.scale?.monk?.["martial-arts"]?.faces) || 6;
  const dex = Number(monk.system?.abilities?.dex?.mod) || 0;
  const dc = 8 + (Number(monk.system?.attributes?.prof) || 0) + (Number(monk.system?.abilities?.wis?.mod) || 0);
  const left = focusLeft(monk);
  const request = {
    sceneId: scene?.id, monkName: monk.name, monkImg: token.texture?.src ?? monk.img, candidates, dc, formula: `2d${faces} + ${dex}`, type, reach,
    points: { left, max: Number(focusPool(monk)?.system?.uses?.max) || left }
  };

  const player = playerOf(monk);
  let chosen = null;
  try {
    chosen = player ? await player.query(QUERY, request, { timeout: QUERY_TIMEOUT }) : await ask(request);
  } catch (err) {
    console.warn(`${MODULE_ID} | no answer to Deflect Attacks' redirect`, err);
  }
  const target = chosen ? scene.tokens.get(chosen) : null;
  if (!target?.actor || !candidates.some(c => c.id === target.id)) return;
  return redirect(monk, target, request);
}

/** CONFIG.queries handler, on the monk player's client. */
function answerAsk(request) {
  return ask(request ?? {});
}

async function ask({ sceneId, monkName, monkImg, candidates = [], dc, formula, type, reach, points }) {
  const content = body(
    header({
      img: monkImg, title: `${esc(monkName)} deflects the attack to 0`,
      sub: `Redirect it for 1 Focus Point? Pick a creature within ${esc(reach)} ft.`, points
    }),
    candidates.map((c, i) => option({
      type: "radio", name: "target", value: c.id, img: c.img, title: esc(c.name), cost: `${c.distance} ft`,
      checked: i === 0,
      effect: `DC ${esc(dc)} Dexterity save. Fail: <strong>${esc(formula)} ${esc(type)}</strong> damage.`
    })),
    "The ticked creature is targeted on the map. Or target one there (T) to pick it."
  );
  let unlink = () => {};
  let answer;
  try {
    answer = await foundry.applications.api.DialogV2.wait({
      window: { title: "Deflect Attacks: redirect", icon: "fa-solid fa-hand" },
      position: { width: 440 },
      content,
      rejectClose: false,
      render: (event, dialog) => {
        unlink();
        unlink = linkToCanvas(dialog?.element ?? event?.target?.element, { sceneId });
      },
      buttons: [
        {
          action: "redirect", label: "Redirect (1 FP)", icon: "fa-solid fa-share", default: true,
          callback: (event, button) => button.form?.elements?.target?.value ?? null
        },
        { action: "no", label: "Not now", icon: "fa-solid fa-xmark" }
      ]
    });
  } finally {
    unlink();
  }
  return answer && answer !== "no" ? answer : null;
}

/* -------------------------------------------- */
/*  The redirect                                 */
/* -------------------------------------------- */

async function redirect(monk, target, { dc, formula, type }) {
  const pool = focusPool(monk);
  if (pool) await pool.update({ "system.uses.spent": (Number(pool.system.uses.spent) || 0) + 1 });

  const saves = await target.actor.rollSavingThrow?.({ ability: "dex", target: dc }, { configure: false }, {});
  const save = Array.isArray(saves) ? saves[0] : saves;
  const saved = Number(save?.total) >= dc;

  const DamageRoll = CONFIG.Dice?.DamageRoll ?? Roll;
  const roll = await new DamageRoll(formula, {}, { type }).evaluate();
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor: monk }),
    flavor: `Deflect Attacks: redirected at ${target.name} (${type}) - ${saved ? "saved, no damage" : "failed the save"}`
  });
  if (!saved) await target.actor.applyDamage([{ value: roll.total, type }]);
  return { saved, damage: saved ? 0 : roll.total };
}
