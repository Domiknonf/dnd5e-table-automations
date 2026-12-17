import { MODULE_ID, HUD_ID } from "../const.mjs";
import { untilEndOfTurn } from "../lib/next-turn.mjs";

/**
 * Fighter - Action Surge:
 *
 *   On your turn, you can take one additional action, except the Magic action.
 *
 * Used, it puts an effect "Action Surge" on the fighter until the end of the turn
 * whose HUD flag `pools` raises the Action pool by one for as long as it lasts - the
 * HUD shows a second action pip and lets the second action through its gate. (The
 * HUD used to do this itself, by the feature's name; that moved here with HUD 1.23.)
 *
 * Found by identifier, `action-surge`, or by the name with a use count after it
 * ("Action Surge (1/Rest)", as older imports call it). Only in a running encounter -
 * outside one there is nothing to count. The Magic-action exception is the player's
 * to keep: the HUD only knows that an action is an action.
 */

const ID = "fighterActionSurge";
const IDENTIFIER = "action-surge";
const FALLBACK_IMG = "icons/magic/time/clock-stopwatch-white-blue.webp";

export default {
  id: ID,
  name: "Fighter: Action Surge",
  hint: "Using Action Surge gives the fighter one more action on the HUD until the end of the turn.",

  register(ctx) {
    ctx.on("dnd5e.postUseActivity", (activity) => {
      if (!isActionSurge(activity?.item) || !game.combat?.started) return;
      const actor = activity.actor;
      if (!actor?.isOwner) return;
      return surge(actor, activity.item);
    });
  },

  api: {
    /** By hand: `api.fighterActionSurge.apply(actor)`. */
    async apply(actor) {
      actor = actor?.actor ?? actor;
      if (!actor?.isOwner) return ui.notifications.warn("Select a creature you own first.");
      return surge(actor, actor.items?.find(isActionSurge) ?? null);
    }
  }
};

export function isActionSurge(item) {
  if (!item) return false;
  if (item.identifier === IDENTIFIER) return true;
  return (item.name ?? "").trim().toLowerCase().replace(/\s*\([^)]*\)\s*$/, "") === "action surge";
}

/**
 * One more action per use. A second Action Surge in the same turn (the 2024 rules
 * forbid it, a level 17 fighter in 2014 could) stacks a second effect - two uses, two
 * actions - and both end with the turn.
 */
async function surge(actor, item) {
  const count = [...(actor.effects ?? [])].filter(e => e.flags?.[MODULE_ID]?.automation === ID).length;
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: count ? `Action Surge (${count + 1})` : "Action Surge",
    img: item?.img || FALLBACK_IMG,
    origin: item?.uuid ?? actor.uuid,
    description: "<p>One additional action this turn, except the Magic action.</p>"
      + "<p><em>Counted on the HUD's bar. Removed at the end of the turn.</em></p>",
    flags: {
      [MODULE_ID]: { automation: ID, expiry: untilEndOfTurn() },
      [HUD_ID]: { pools: { action: 1 } }
    }
  }]);
}

