import { MODULE_ID } from "../const.mjs";
import { tokenDistance } from "../lib/zero-hp.mjs";
import { focusPool } from "./monk-uncanny-metabolism.mjs";
import { esc, header, option, body } from "../lib/choice-dialog.mjs";
import { linkToCanvas, numberDuplicates } from "../lib/canvas-pick.mjs";

/**
 * Monk - Deflect Attacks, the redirect (2024):
 *
 *   If the reduction brings the attack's damage to 0, you can expend 1 Focus Point to
 *   redirect some of its force: a creature you can see within 5 feet (melee attack) or
 *   60 feet (ranged attack) makes a Dexterity save against your Focus DC, taking two
 *   rolls of your Martial Arts die plus your Dexterity modifier on a failure, of the
 *   attack's damage type.
 *
 * The reduction itself is left to the Deflect Attacks item and whatever automates it
 * (CPR's version does it well). What was missing is the redirect. Here, on the client
 * that ran the attack (Midi QoL, `midi-qol.RollComplete` - the GM's for a monster):
 * when a monk with `deflect-attacks` was hit by a Bludgeoning, Piercing or Slashing
 * attack, took 0 damage from it, used Deflect Attacks in the last minute and has a
 * Focus Point, the monk's player is asked (or the GM, with no player online) - with
 * the creatures in range to click. The chosen one rolls its save, the damage is rolled
 * and, on a failure, applied; the Focus Point is spent.
 *
 * Needs the GM's client to run it (the target is usually not the player's); a player
 * attacking a monk is not covered.
 */

const ID = "monkDeflectAttacks";
const DEFLECT = "deflect-attacks";
const PHYSICAL = new Set(["bludgeoning", "piercing", "slashing"]);
const RECENT_MS = 60000;
// Concatenated, not a template literal: tools/verify.mjs reads those as i18n keys.
const QUERY = MODULE_ID + ".deflectRedirect";
const QUERY_TIMEOUT = 90000;

export default {
  id: ID,
  name: "Monk: Deflect Attacks redirect",
  hint: "When Deflect Attacks brings an attack's damage to 0, the monk's player may spend 1 Focus Point to redirect it: pick a creature in range, it makes a Dexterity save or takes 2 Martial Arts dice + Dexterity of the attack's type. Needs Midi QoL.",

  register(ctx) {
    CONFIG.queries[QUERY] = ctx.guard(answerAsk);
    ctx.on("midi-qol.RollComplete", (workflow) => onAttack(workflow));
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
  const type = attackType(workflow);
  if (!PHYSICAL.has(type)) return;
  const ranged = workflow.activity.attack?.type?.value === "ranged";
  for (const hit of workflow.hitTargets ?? []) {
    const token = hit.document ?? hit;
    const actor = token.actor;
    const deflect = actor?.items?.find(i => i.identifier === DEFLECT);
    if (!deflect || !tookNothing(workflow, token) || !usedRecently(actor, deflect)) continue;
    await offer(token, type, ranged);
  }
}

/** The attack's damage type: its first damage roll's. */
function attackType(workflow) {
  const roll = (workflow.damageRolls ?? [])[0] ?? workflow.damageRoll;
  return roll?.options?.type ?? workflow.damageDetail?.[0]?.type ?? null;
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

  const player = (game.users ?? [])
    .filter(u => u.active && !u.isGM && monk.testUserPermission(u, "OWNER"))
    .sort((a, b) => a.id.localeCompare(b.id))[0];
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
