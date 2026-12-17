import { MODULE_ID, HUD_ID } from "../const.mjs";
import { untilEndOfTurn } from "../lib/next-turn.mjs";
import { effectFrom } from "../lib/effects.mjs";
import { featureOf, combatantOf } from "../lib/actors.mjs";

/**
 * Monk - Flurry of Blows (2024), and Warrior of Mercy's Hand of Healing inside it:
 *
 *   Flurry of Blows. You can expend 1 Focus Point to make two Unarmed Strikes as a
 *   Bonus Action. (Heightened Focus: three.)
 *
 *   Hand of Healing. [...] When you use your Flurry of Blows, you can replace one of
 *   the Unarmed Strikes with a use of this feature without expending a Focus Point
 *   for the healing.
 *
 * dnd5e's Flurry of Blows (an activity on Monk's Focus) spends the point and posts a
 * card; the strikes are then made with the Unarmed Strike item, each of which is an
 * Action as far as the sheet is concerned. So after the Bonus Action:
 *
 * - The monk gets an effect "Flurry of Blows" until the end of the turn, which tells
 *   the HUD (its `freeUses` flag) that the next two Unarmed Strikes cost no action -
 *   the HUD counts them down, rings the slots and says how many are left. Hand of
 *   Healing is on that list too, at most once, if the monk has it.
 * - Hand of Healing used while one of those strikes is left costs no Focus Point: the
 *   use goes through with dnd5e's consumption switched off. Whether a strike is left
 *   is read from the HUD's own count (the economy flag on the combatant, the read
 *   half of the `freeUses` contract), so both modules agree on which use is the free
 *   one.
 *
 * Found by identifier: the activity on `monks-focus` whose name starts with "Flurry
 * of Blows", or an item `flurry-of-blows` (older imports carry it as its own feature).
 * Only in a running encounter - outside one nothing is counted.
 */

const ID = "monkFlurryOfBlows";
const FOCUS = "monks-focus";
const FLURRY = "flurry-of-blows";
const STRIKE = "unarmed-strike";
const HEALING = "hand-of-healing";
const FALLBACK_IMG = "icons/skills/melee/unarmed-punch-fist.webp";

export default {
  id: ID,
  name: "Monk: Flurry of Blows",
  hint: "After Flurry of Blows, the next two Unarmed Strikes this turn cost no action on the HUD (three with Heightened Focus). A Warrior of Mercy may replace one of them with Hand of Healing, which then costs no Focus Point.",

  register(ctx) {
    ctx.on("dnd5e.postUseActivity", (activity) => {
      if (!isFlurry(activity) || !game.combat?.started) return;
      const actor = activity.actor;
      if (!actor?.isOwner) return;
      return flurry(actor, activity);
    });
    // Synchronous on purpose: a Hooks.call listener whose change to the usage config
    // has to be in place before dnd5e reads it.
    ctx.on("dnd5e.preUseActivity", (activity, usageConfig) => {
      if (activity?.item?.identifier !== HEALING) return;
      if (!usageConfig || usageConfig.consume === false) return;
      if (!replacesStrike(activity.actor)) return;
      // `true` means "consume everything": spelled out, minus the resources.
      if (usageConfig.consume === true) usageConfig.consume = { action: true, spellSlot: true };
      else if (!usageConfig.consume) usageConfig.consume = {};
      usageConfig.consume.resources = false;
    });
  },

  api: {
    /** By hand: `api.monkFlurryOfBlows.apply(actor, 2)` - the effect, as after the use. */
    async apply(actor, strikes = 2) {
      actor = actor?.actor ?? actor;
      if (!actor?.isOwner) return ui.notifications.warn("Select a creature you own first.");
      return flurry(actor, null, strikes);
    }
  }
};

/** Flurry of Blows, as an activity of Monk's Focus or as an item of its own. */
function isFlurry(activity) {
  const item = activity?.item;
  if (item?.identifier === FLURRY) return true;
  return item?.identifier === FOCUS && /^flurry of blows/i.test(activity?.name ?? "");
}

/** Two strikes, three for the Heightened version (its name says so). */
function strikesOf(activity) {
  return /heightened/i.test(activity?.name ?? "") ? 3 : 2;
}

/**
 * The effect, made fresh each time: a new id means a new count on the HUD, so a second
 * Flurry in one turn (Action Surge does not allow that, but a GM might) starts over
 * rather than inheriting what the first one used.
 */
async function flurry(actor, activity, strikes = strikesOf(activity)) {
  const old = effectFrom(actor, MODULE_ID, ID);
  if (old) await actor.deleteEmbeddedDocuments("ActiveEffect", [old.id]);
  const healing = featureOf(actor, HEALING);
  const items = healing ? [STRIKE, HEALING] : [STRIKE];
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Flurry of Blows",
    img: activity?.img || activity?.item?.img || FALLBACK_IMG,
    origin: activity?.item?.uuid ?? actor.uuid,
    description: `<p>${strikes} Unarmed Strikes this turn, as part of the Bonus Action - they cost no action.`
      + (healing ? " One of them may be Hand of Healing instead, without a Focus Point." : "")
      + "</p><p><em>Counted on the HUD's bar. Removed at the end of the turn.</em></p>",
    flags: {
      [MODULE_ID]: { automation: ID, expiry: untilEndOfTurn() },
      [HUD_ID]: {
        freeUses: {
          count: strikes,
          items,
          ...(healing ? { limits: { [HEALING]: 1 } } : {}),
          note: `${strikes} Unarmed Strikes, no action`
        }
      }
    }
  }]);
}

/**
 * Whether this Hand of Healing will be one of the Flurry's strikes: the effect is on,
 * and by the HUD's count a strike is left and Hand of Healing has not had its one.
 * The same test the HUD makes when it books the use, read from the same flag.
 */
export function replacesStrike(actor) {
  const effect = effectFrom(actor, MODULE_ID, ID);
  if (!effect || effect.disabled) return false;
  const grant = effect.flags?.[HUD_ID]?.freeUses;
  if (!grant?.items?.includes(HEALING)) return false;
  const used = combatantOf(actor)?.flags?.[HUD_ID]?.economy?.freeUsed?.[effect.id] ?? {};
  const n = Number(used.n) || 0;
  const healed = Number(used.by?.[HEALING]) || 0;
  return n < (Number(grant.count) || 0) && healed < (Number(grant.limits?.[HEALING]) || 0);
}
