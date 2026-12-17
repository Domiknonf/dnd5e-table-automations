import { MODULE_ID } from "../const.mjs";

/**
 * Monk - Uncanny Metabolism (2024):
 *
 *   When you roll Initiative, you can regain all expended Focus Points. When you do
 *   so, roll your Martial Arts die, and regain a number of Hit Points equal to your
 *   Monk level plus the number rolled. Once you use this feature, you can't use it
 *   again until you finish a Long Rest.
 *
 * dnd5e's own activity heals and is meant to refill Focus through a consumption
 * target with a negative value that points at Monk's Focus ("feat:monks-focus"). That
 * pointer only becomes a real link if Monk's Focus was already on the actor when
 * Uncanny Metabolism arrived; imports that bring them the other way round, and
 * premade versions without the target, heal and leave the points spent. So after
 * every use the points are refilled here, whatever the item says - a second refill of
 * a pool that is already full writes nothing.
 *
 * Used by hand (the rules make it a choice): the switch only makes sure the points
 * come back. Found by identifier, `uncanny-metabolism`; the pool is the monk's
 * `monks-focus` (or `ki` / `focus-points` on older and imported sheets).
 */

const ID = "monkUncannyMetabolism";
const FEATURE = "uncanny-metabolism";
const POOLS = ["monks-focus", "focus-points", "ki", "ki-points"];

export default {
  id: ID,
  name: "Monk: Uncanny Metabolism refills Focus",
  hint: "Using Uncanny Metabolism also regains all expended Focus Points, even where the item's own refill does not reach Monk's Focus.",

  register(ctx) {
    ctx.on("dnd5e.postUseActivity", (activity) => {
      if (activity?.item?.identifier !== FEATURE) return;
      const actor = activity.actor;
      if (!actor?.isOwner) return;
      return refill(actor);
    });
  },

  api: {
    /** By hand: `api.monkUncannyMetabolism.refill(actor)`. */
    refill(actor) {
      actor = actor?.actor ?? actor;
      if (!actor?.isOwner) return ui.notifications.warn("Select a creature you own first.");
      return refill(actor);
    }
  }
};

/** The monk's Focus Point pool, or null. */
export function focusPool(actor) {
  for (const id of POOLS) {
    const item = actor?.items?.find(i => i.identifier === id && Number(i.system?.uses?.max) > 0);
    if (item) return item;
  }
  return null;
}

async function refill(actor) {
  const pool = focusPool(actor);
  if (!pool) {
    console.warn(`${MODULE_ID} | Uncanny Metabolism: ${actor.name} has no Monk's Focus to refill`);
    return;
  }
  if (!(Number(pool.system?.uses?.spent) > 0)) return;
  return pool.update({ "system.uses.spent": 0 });
}
