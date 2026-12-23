import { MODULE_ID } from "../const.mjs";
import { takeActions } from "./monk-focus-actions.mjs";
import { esc, header, option, body } from "../lib/choice-dialog.mjs";
import { displayName } from "../lib/actors.mjs";

/**
 * Cunning Action (Rogue 2, and statblocks such as the Spy): a Bonus Action to take the
 * Dash, Disengage or Hide action. Used from the sheet or the HUD:
 *
 * - The activity's name says which ("Hide", "Dash", ...), or a question asks.
 * - Dash and Disengage: the same effects as the monk's (monk-focus-actions.mjs), until
 *   the end of the turn.
 * - Hide (PHB 2024): a Dexterity (Stealth) check against DC 15, rolled at once. On a
 *   success the creature gets the Invisible condition as an effect "Hidden (Stealth
 *   N)" - N is the DC to find it. Invisible gives its attacks Advantage (the
 *   invisibleAttacks automation, or Midi QoL's own rule), so Sneak Attack has it.
 *   On a failure, a notification and nothing else.
 *
 * Hidden ends when the creature makes an attack roll (after the roll: that attack
 * still has the Advantage) or casts a spell with a Verbal component. Being found, or a
 * loud noise, is the GM's call: delete the effect. Whether there is cover or
 * obscurement to hide in is the GM's call too - the question says so.
 */

const ID = "rogueCunningAction";
const FEATURE = "cunning-action";
const DC = 15;

/** Effects being deleted right now, so two hooks do not delete one twice. */
const ending = new Set();

export default {
  id: ID,
  name: "Rogue: Cunning Action (Dash, Disengage, Hide with a Stealth check)",
  hint: "Using Cunning Action asks Dash, Disengage or Hide. Hide rolls Stealth against DC 15 and on a success makes the creature Invisible (Hidden) until its next attack roll or a spell with a Verbal component - so its attack has Advantage and Sneak Attack applies.",

  register(ctx) {
    ctx.on("dnd5e.postUseActivity", (activity) => onUse(activity));
    // After the attack roll: Midi's workflow, or dnd5e's own roll without Midi.
    ctx.on("midi-qol.AttackRollComplete", (workflow) => endHidden(workflow?.actor));
    ctx.on("dnd5e.rollAttackV2", (rolls, data) => endHidden(data?.subject?.actor));
  },

  api: {
    /** By hand: `api.rogueCunningAction.hide(actor)` - the Stealth check and the effect. */
    hide: (actor) => hide(actor?.actor ?? actor, null),
    /** Ends the creature's Hidden effect (found, or it made noise). */
    reveal: (actor) => endHidden(actor?.actor ?? actor, true)
  }
};

/** Whether a spell has a Verbal component. */
export function hasVerbal(item) {
  const props = item?.system?.properties;
  return !!(props?.has?.("vocal") || (Array.isArray(props) && props.includes("vocal")));
}

const isCunning = (item) => !!item && (item.identifier === FEATURE || /^cunning action/i.test(item.name ?? ""));

async function onUse(activity) {
  const actor = activity?.actor;
  if (!actor?.isOwner) return;
  const item = activity.item;
  // A spell with a Verbal component ends Hidden.
  if (item?.type === "spell") {
    return hasVerbal(item) ? endHidden(actor) : undefined;
  }
  if (!isCunning(item)) return;
  const name = String(activity.name ?? "");
  const kind = /hide/i.test(name) ? "hide" : /disengage/i.test(name) ? "disengage" : /dash/i.test(name) ? "dash" : await ask(actor, item);
  if (!kind) return;
  if (kind === "hide") return hide(actor, item);
  return takeActions(actor, activity, [kind]);
}

async function ask(actor, item) {
  const options = [
    option({ type: "radio", name: "kind", value: "hide", img: "icons/magic/perception/silhouette-stealth-shadow.webp", title: "Hide", checked: true,
      effect: `Stealth check against <strong>DC ${DC}</strong>, rolled now. Success: <strong>Invisible</strong> until you attack or make noise - your attacks have Advantage.` }),
    option({ type: "radio", name: "kind", value: "dash", img: "icons/skills/movement/figure-running-gray.webp", title: "Dash",
      effect: "Extra movement equal to your Speed this turn." }),
    option({ type: "radio", name: "kind", value: "disengage", img: "icons/skills/movement/feet-winged-boots-brown.webp", title: "Disengage",
      effect: "Your movement doesn't provoke Opportunity Attacks this turn." })
  ];
  const content = body(
    header({ img: item.img ?? actor.img, title: `${esc(displayName(actor))}: Cunning Action`, sub: "Bonus Action" }),
    options,
    "Hide only works while Heavily Obscured or behind Three-Quarters or Total Cover, out of every enemy's line of sight."
  );
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: "Cunning Action", icon: "fa-solid fa-user-ninja" },
    position: { width: 440 },
    content,
    rejectClose: false,
    buttons: [
      { action: "ok", label: "Go", icon: "fa-solid fa-check", default: true,
        callback: (event, button) => button.form?.elements?.kind?.value ?? "hide" },
      { action: "cancel", label: "Nothing", icon: "fa-solid fa-xmark", callback: () => null }
    ]
  });
  return typeof answer === "string" ? answer : null;
}

/** The Stealth check, and the Hidden effect on a success. Returns the total, or null. */
export async function hide(actor, item) {
  if (!actor?.isOwner) {
    ui.notifications?.warn?.("Select a creature you own first.");
    return null;
  }
  const result = await actor.rollSkill({ skill: "ste", target: DC }, { configure: false }, {});
  const roll = Array.isArray(result) ? result[0] : result;
  const total = Number(roll?.total);
  if (!Number.isFinite(total)) return null;
  const who = displayName(actor);
  if (total < DC) {
    ui.notifications?.info?.(`${who} fails to hide (Stealth ${total} vs DC ${DC}).`);
    return total;
  }
  await endHidden(actor, true);
  const base = await ActiveEffect.implementation.fromStatusEffect("invisible");
  const data = base.toObject?.() ?? base;
  const icon = CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS;
  data.name = `Hidden (Stealth ${total})`;
  data.origin = item?.uuid ?? actor.uuid;
  data.description = `<p>Hidden: you have the Invisible condition. Finding you takes a Wisdom (Perception) check of `
    + `<strong>${total}</strong> or more. Ends when you make a sound louder than a whisper, an enemy finds you, `
    + `you make an attack roll, or you cast a spell with a Verbal component.</p>`;
  data.flags = foundry.utils.mergeObject(data.flags ?? {}, { [MODULE_ID]: { automation: ID, kind: "hidden", stealth: total } });
  if (icon !== undefined) data.showIcon = icon;
  await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  ui.notifications?.info?.(`${who} is hidden (Stealth ${total}). The next attack has Advantage.`);
  return total;
}

/** Removes the creature's Hidden effects (this module's only). */
export async function endHidden(actor, quiet = false) {
  if (!actor?.isOwner) return;
  const ids = [...(actor.effects ?? [])]
    .filter(e => e.flags?.[MODULE_ID]?.automation === ID && e.flags[MODULE_ID].kind === "hidden")
    .map(e => e.id)
    .filter(id => !ending.has(`${actor.uuid}:${id}`));
  if (!ids.length) return;
  ids.forEach(id => ending.add(`${actor.uuid}:${id}`));
  try {
    // Only what is still there: Midi QoL's own rule may have removed it already.
    const still = ids.filter(id => actor.effects?.has?.(id) ?? true);
    if (still.length) await actor.deleteEmbeddedDocuments("ActiveEffect", still);
    if (!quiet) ui.notifications?.info?.(`${displayName(actor)} is no longer hidden.`);
  } finally {
    ids.forEach(id => ending.delete(`${actor.uuid}:${id}`));
  }
}
