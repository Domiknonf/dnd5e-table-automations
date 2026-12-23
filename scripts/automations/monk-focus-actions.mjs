import { MODULE_ID } from "../const.mjs";
import { untilEndOfTurn, untilStartOfNextTurn } from "../lib/next-turn.mjs";
import { change } from "../lib/effects.mjs";
import { combatantOf } from "../lib/actors.mjs";

/**
 * Monk - Patient Defense and Step of the Wind (2024) really take their actions:
 *
 *   Patient Defense: Disengage as a Bonus Action; with 1 Focus Point Disengage AND
 *   Dodge.
 *   Step of the Wind: Dash as a Bonus Action; with 1 Focus Point Disengage AND Dash,
 *   and the jump distance is doubled for the turn.
 *
 * dnd5e's activities on Monk's Focus point at the Dodge/Disengage/Dash rule effects,
 * which do not always come along with the item, and then the use changes nothing. So
 * after a use the effects are put on the monk here:
 *
 * - Dodge: the `dodging` status; attacks against the monk have Disadvantage and its
 *   Dexterity saves Advantage (Midi QoL flags), until the start of its next turn
 *   (this module's expiry, see lib/next-turn.mjs).
 * - Disengage: a marker that no Opportunity Attacks are provoked, until the end of the
 *   turn.
 * - Dash: extra movement equal to the Speed (every movement it has), until the end of
 *   the turn; with the Focus Point version, the jump note too. A second Dash in the same
 *   turn (an action and a Bonus Action) adds the Speed once more, as the rules say.
 *
 * Skipped when the activity brings real effects of its own (they apply instead). Each
 * new use replaces the monk's earlier effects of the same kind (Dash only outside an
 * encounter, where no turn would ever end a pile of them).
 */

const ID = "monkFocusActions";
const FOCUS = ["monks-focus", "focus-points", "ki"];
const MOVES = ["walk", "fly", "swim", "climb", "burrow"];

export default {
  id: ID,
  name: "Monk: Patient Defense and Step of the Wind apply Dodge, Disengage and Dash",
  hint: "After Patient Defense or Step of the Wind, the monk gets the Dodge, Disengage and Dash effects the option grants (Dodge until the start of its next turn, the others until the end of the turn).",

  register(ctx) {
    ctx.on("dnd5e.postUseActivity", (activity) => {
      const actor = activity?.actor;
      if (!actor?.isOwner || !FOCUS.includes(activity.item?.identifier)) return;
      const kinds = kindsFor(activity.name ?? "");
      if (!kinds.length) return;
      if ((activity.effects ?? []).some(e => e.effect)) return;
      return apply(actor, activity, kinds);
    });
  },

  api: {
    /** By hand: `api.monkFocusActions.apply(actor, ["dodge", "disengage"])`. */
    apply(actor, kinds = []) {
      actor = actor?.actor ?? actor;
      if (!actor?.isOwner) return ui.notifications.warn("Select a creature you own first.");
      return apply(actor, null, kinds);
    }
  }
};

/** What an activity grants, read from its name. */
export function kindsFor(name) {
  const focus = /focus|heightened/i.test(name);
  if (/^patient defense/i.test(name)) return focus ? ["disengage", "dodge"] : ["disengage"];
  if (/^step of the wind/i.test(name)) return focus ? ["disengage", "dash", "jump"] : ["dash"];
  return [];
}

/** Where dnd5e keeps the speeds: `movement.walk` on 5.x, `movement.speeds.walk` on 6.x. */
function speedsOf(actor) {
  const movement = actor.system?.attributes?.movement ?? {};
  return movement.speeds ? { speeds: movement.speeds, path: "system.attributes.movement.speeds" }
    : { speeds: movement, path: "system.attributes.movement" };
}

const dashesOn = (actor) => [...(actor.effects ?? [])]
  .filter(e => e.flags?.[MODULE_ID]?.automation === ID && e.flags[MODULE_ID].kind === "dash" && !e.disabled);

function effectData(actor, kind, origin, jump) {
  // Shown on the token although core would not (no core duration, no status for
  // Disengage and Dash): the table should see what the monk did. Foundry 13+.
  const icon = CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS;
  const base = { origin, flags: { [MODULE_ID]: { automation: ID, kind } }, ...(icon !== undefined ? { showIcon: icon } : {}) };
  if (kind === "dodge") return {
    ...base, name: "Dodge", img: "systems/dnd5e/icons/svg/statuses/dodging.svg",
    statuses: CONFIG.statusEffects?.some?.(s => s.id === "dodging") ? ["dodging"] : [],
    description: "<p>Attack rolls against you have Disadvantage (unless you are Incapacitated or your Speed is 0), and you have Advantage on Dexterity saving throws. Until the start of your next turn.</p>",
    changes: [
      change("flags.midi-qol.grants.disadvantage.attack.all", "custom", "1"),
      change("flags.midi-qol.advantage.ability.save.dex", "custom", "1")
    ],
    flags: { ...base.flags, [MODULE_ID]: { ...base.flags[MODULE_ID], expiry: untilStartOfNextTurn() } }
  };
  if (kind === "disengage") return {
    ...base, name: "Disengage", img: "icons/skills/movement/feet-winged-boots-brown.webp",
    description: "<p>Your movement doesn't provoke Opportunity Attacks for the rest of the turn.</p>",
    flags: { ...base.flags, [MODULE_ID]: { ...base.flags[MODULE_ID], expiry: untilEndOfTurn() } }
  };
  // The Speed itself, without what an earlier Dash this turn already added.
  const { speeds, path } = speedsOf(actor);
  const dashed = dashesOn(actor);
  const added = {};
  for (const m of MOVES) {
    const speed = Number(speeds[m]) - dashed.reduce((sum, e) => sum + (Number(e.flags[MODULE_ID].added?.[m]) || 0), 0);
    if (speed > 0) added[m] = speed;
  }
  return {
    ...base, name: jump ? "Dash (jump distance doubled)" : "Dash",
    img: "icons/skills/movement/figure-running-gray.webp",
    description: `<p>Extra movement equal to your Speed for the rest of the turn.${jump ? " Your jump distance is doubled for the turn." : ""}</p>`,
    changes: Object.entries(added).map(([m, speed]) => change(`${path}.${m}`, "add", speed)),
    flags: { ...base.flags, [MODULE_ID]: { ...base.flags[MODULE_ID], added, expiry: untilEndOfTurn() } }
  };
}

/**
 * Puts Dodge / Disengage / Dash (and the jump note) on a creature. Also used by the
 * Rogue's Cunning Action (rogue-cunning-action.mjs) and everyone's actions
 * (general-actions.mjs).
 */
export function takeActions(actor, activity, kinds) {
  return apply(actor, activity, kinds);
}

async function apply(actor, activity, kinds) {
  const jump = kinds.includes("jump");
  const wanted = kinds.filter(k => k !== "jump");
  const stacks = game.combat?.started && !!combatantOf(actor);
  const old = [...(actor.effects ?? [])]
    .filter(e => e.flags?.[MODULE_ID]?.automation === ID && wanted.includes(e.flags[MODULE_ID].kind))
    .filter(e => !(stacks && e.flags[MODULE_ID].kind === "dash"))
    .map(e => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
  const origin = activity?.item?.uuid ?? actor.uuid;
  return actor.createEmbeddedDocuments("ActiveEffect", wanted.map(kind => effectData(actor, kind, origin, jump)));
}
