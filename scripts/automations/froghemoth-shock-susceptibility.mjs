import { MODULE_ID, HUD_ID } from "../const.mjs";
import { onDamageTaken } from "../lib/damage-taken.mjs";
import { untilEndOfNextTurn, rearm } from "../lib/next-turn.mjs";
import { change, effectFrom } from "../lib/effects.mjs";
import { featureOf, displayName, whisperToGM } from "../lib/actors.mjs";

/**
 * Froghemoth - Shock Susceptibility:
 *
 *   If the froghemoth takes lightning damage, it suffers several effects until the
 *   end of its next turn: its speed is halved, it takes a -2 penalty to AC and
 *   Dexterity saving throws, it can't use reactions or Multiattack, and on its turn,
 *   it can use either an action or a bonus action, not both.
 *
 * Keyed on the FEATURE, not on the creature's name: whatever carries an item
 * identified as `shock-susceptibility` gets it - a renamed token, a homebrew variant.
 *
 * What the effect does by itself: speed, AC, Dexterity saves. What no effect in
 * dnd5e can do - no reactions, no Multiattack, an action or a bonus action - goes
 * three places: the effect's description, a whisper to the GM, and the HUD's
 * `restrictions` flag, which greys Multiattack and the reactions on the bar and
 * puts "an action or a bonus action, not both" on the rest. It is the GM's monster,
 * so it is a reminder, not a lock.
 *
 * "Takes lightning damage" means lightning that got through: after resistance (a
 * froghemoth resists lightning, and half still counts) - not lightning it is immune
 * to, and not a hit that does nothing. Hit again while it lasts, it starts over.
 */

const ID = "froghemothShockSusceptibility";
const FEATURE = "shock-susceptibility";
const DAMAGE_TYPE = "lightning";
const PENALTY = -2;
const FALLBACK_IMG = "icons/svg/lightning.svg";

export default {
  id: ID,
  name: "Froghemoth: Shock Susceptibility",
  hint: "A creature with Shock Susceptibility that takes lightning damage gets an effect until the end of its next turn: half speed, -2 to AC and Dexterity saves (applied), and no reactions, no Multiattack, an action or a bonus action (shown on the HUD's bar and whispered to the GM).",

  register(ctx) {
    onDamageTaken(ctx.guard(async ({ actor, types }) => {
      if (!(types[DAMAGE_TYPE] > 0)) return;
      const feature = featureOf(actor, FEATURE);
      if (!feature || !actor.isOwner) return;
      // Dead is dead: an effect on the corpse helps nobody.
      if (!(Number(actor.system?.attributes?.hp?.value) > 0)) return;
      await queued(actor, () => shock(actor, feature));
    }));
  },

  api: {
    /**
     * By hand, from a macro or the console - for a hit the automatic path missed, or
     * to try it out: `game.modules.get("dnd5e-table-automations").api
     * .froghemothShockSusceptibility.apply(canvas.tokens.controlled[0].actor)`.
     * Works with the switch off, and on a creature without the feature.
     */
    async apply(actor) {
      actor = actor?.actor ?? actor;
      if (!actor?.isOwner) return ui.notifications.warn("Select a creature you own first.");
      return queued(actor, () => shock(actor, featureOf(actor, FEATURE)));
    }
  }
};

/**
 * One at a time per creature. A Lightning Bolt applied to a crowd, or two hits landing
 * back to back, each fire their own listener - and both would find no effect yet and
 * create one each.
 */
const running = new Map();
function queued(actor, task) {
  const key = actor.uuid;
  // The one before failing is no reason to skip this one: run on either outcome.
  const next = (running.get(key) ?? Promise.resolve()).then(task, task);
  running.set(key, next);
  // Cleanup on either outcome too, without making a second promise that could
  // reject unhandled - the caller awaits `next` and deals with its error.
  const cleanup = () => { if (running.get(key) === next) running.delete(key); };
  next.then(cleanup, cleanup);
  return next;
}

async function shock(actor, feature) {
  const name = Handlebars.escapeExpression(displayName(actor));
  const featureName = Handlebars.escapeExpression(feature?.name ?? "Shock Susceptibility");
  const existing = effectFrom(actor, MODULE_ID, ID);
  if (existing) {
    await existing.update(rearm());
    await whisperToGM(actor,
      `<p><strong>${name}</strong> takes lightning damage again: <em>${featureName}</em> `
      + `starts over and now lasts until the end of its next turn.</p>`);
    return;
  }
  await actor.createEmbeddedDocuments("ActiveEffect", [effectData(actor, feature)]);
  await whisperToGM(actor,
    `<p><strong>${name}</strong> takes lightning damage: <em>${featureName}</em> until the end of its next turn.</p>`
    + `<ul>`
    + `<li>Speed halved, ${PENALTY} to AC and Dexterity saving throws <em>(on the effect)</em></li>`
    + `<li>No reactions, no Multiattack</li>`
    + `<li>On its turn: an action <strong>or</strong> a bonus action, not both</li>`
    + `</ul>`);
}

function effectData(actor, feature) {
  return {
    name: feature?.name ?? "Shock Susceptibility",
    img: feature?.img || FALLBACK_IMG,
    origin: feature?.uuid ?? actor.uuid,
    description: "<p>Took lightning damage. Until the end of its next turn its speed is halved, "
      + "it takes a -2 penalty to AC and Dexterity saving throws, it can't use reactions or "
      + "Multiattack, and on its turn it can use either an action or a bonus action, not both.</p>"
      + "<p><em>Speed, AC and Dexterity saves are applied by this effect. Reactions, Multiattack "
      + "and the action-or-bonus-action limit are shown on the HUD's bar, not enforced. The "
      + "effect removes itself at the end of the creature's next turn, or when the encounter ends.</em></p>",
    changes: [
      ...halfSpeed(actor),
      armorClassPenalty(actor),
      change("system.abilities.dex.bonuses.save", "add", PENALTY)
    ],
    flags: {
      [MODULE_ID]: { automation: ID, expiry: untilEndOfNextTurn() },
      [HUD_ID]: {
        restrictions: {
          blocked: ["reaction"],
          exclusive: ["action", "bonus"],
          items: ["multiattack"]
        }
      }
    }
  };
}

/**
 * Every speed the creature has, halved: a froghemoth walks AND swims 30 ft. A speed
 * it does not have is left out rather than multiplied, so no 0 turns up on the sheet.
 */
function halfSpeed(actor) {
  const movement = actor.system?.attributes?.movement ?? {};
  return Object.keys(CONFIG.DND5E?.movementTypes ?? {})
    .filter(type => Number(movement[type]) > 0)
    .map(type => change(`system.attributes.movement.${type}`, "multiply", 0.5));
}

/**
 * dnd5e adds the AC bonus to every calculation except a flat one, which is the number
 * as typed and nothing else - so on a flat AC the penalty has to go on the number.
 * A statblock from the compendium uses natural armour, where the bonus applies.
 */
function armorClassPenalty(actor) {
  return actor.system?.attributes?.ac?.calc === "flat"
    ? change("system.attributes.ac.flat", "add", PENALTY)
    : change("system.attributes.ac.bonus", "add", PENALTY);
}
