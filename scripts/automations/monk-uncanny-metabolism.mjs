import { MODULE_ID } from "../const.mjs";
import { esc, header, body } from "../lib/choice-dialog.mjs";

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
 * It stays a choice, so it is ASKED, not done: when the monk's initiative is set in a
 * running encounter and a use is left, "Use Uncanny Metabolism?" goes to the monk's
 * player (the first active one who owns it; the client that rolled when nobody
 * does). Yes uses the feature's own activity - its healing, its use - and the points
 * come back as after any use. Found by identifier, `uncanny-metabolism`; the pool is the monk's
 * `monks-focus` (or `ki` / `focus-points` on older and imported sheets).
 */

const ID = "monkUncannyMetabolism";
const FEATURE = "uncanny-metabolism";
const POOLS = ["monks-focus", "focus-points", "ki", "ki-points"];
const asked = new Set();

export default {
  id: ID,
  name: "Monk: Uncanny Metabolism refills Focus",
  hint: "When a monk rolls initiative with Uncanny Metabolism unused, the player is asked whether to use it. Any use also regains all expended Focus Points, even where the item's own refill does not reach Monk's Focus.",

  register(ctx) {
    ctx.on("dnd5e.postUseActivity", (activity) => {
      if (activity?.item?.identifier !== FEATURE) return;
      const actor = activity.actor;
      if (!actor?.isOwner) return;
      return refill(actor);
    });
    ctx.on("updateCombatant", (combatant, changes, options, userId) => {
      if (changes?.initiative === undefined || changes.initiative === null) return;
      return offer(combatant, userId);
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

/* -------------------------------------------- */
/*  Asked at initiative                          */
/* -------------------------------------------- */

/** Uses left on the feature, read the same way on dnd5e 5 and 6. */
function usesLeft(item) {
  const uses = item?.system?.uses ?? {};
  if (Number.isFinite(Number(uses.value)) && uses.value !== null && uses.value !== undefined) return Number(uses.value);
  return (Number(uses.max) || 0) - (Number(uses.spent) || 0);
}

/**
 * Who gets the question: the first active player who owns the monk (by id, so every
 * client agrees), or the user who set the initiative when no such player is online.
 */
function whoAsks(actor, userId) {
  const player = (game.users ?? [])
    .filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"))
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  return player ?? game.users.get(userId) ?? null;
}

async function offer(combatant, userId) {
  const actor = combatant?.actor;
  const item = actor?.items?.find(i => i.identifier === FEATURE);
  if (!item || usesLeft(item) < 1) return;
  if (whoAsks(actor, userId)?.id !== game.user.id) return;
  // One question per roll: a re-roll of the same combatant in the same round asks again
  // only if the use is still there, which the check above already covers.
  const key = `${combatant.parent?.id}:${combatant.id}:${combatant.parent?.round ?? 0}`;
  if (asked.has(key)) return;
  asked.add(key);
  const activity = item.system.activities?.contents?.[0];
  if (!activity) return;
  const pool = focusPool(actor)?.system?.uses ?? {};
  const max = Number(pool.max) || 0;
  const left = pool.value ?? (max - (Number(pool.spent) || 0));
  const data = actor.getRollData?.() ?? {};
  const faces = Number(data.scale?.monk?.die?.faces ?? data.scale?.monk?.["martial-arts"]?.faces) || 6;
  const level = Number(actor.items.find(i => i.type === "class" && i.identifier === "monk")?.system?.levels)
    || Number(actor.system?.details?.level) || 0;
  const hp = actor.system?.attributes?.hp ?? {};
  const content = body(
    header({
      img: item.img, title: "Use Uncanny Metabolism?", sub: `${esc(actor.name)} rolled initiative.`,
      points: max ? { left: Number(left) || 0, max } : null
    }),
    [],
    `Hit Points now: <strong>${hp.value ?? "?"} / ${hp.max ?? "?"}</strong>${hp.temp ? ` (+${hp.temp} temp)` : ""}. `
      + `Regain <strong>all Focus Points</strong> and heal <strong>1d${faces} + ${level}</strong> Hit Points. Once per Long Rest.`
  );
  const yes = await foundry.applications.api.DialogV2.confirm({
    window: { title: "Uncanny Metabolism", icon: "fa-solid fa-heart-pulse" },
    position: { width: 420 },
    content,
    yes: { label: "Use it", icon: "fa-solid fa-check" },
    no: { label: "Not now", icon: "fa-solid fa-xmark" },
    rejectClose: false
  });
  if (yes !== true) return;
  return activity.use({}, { configure: false }, {});
}
