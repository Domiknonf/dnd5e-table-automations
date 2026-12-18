import { MODULE_ID, HUD_ID } from "../const.mjs";
import { untilEndOfTurn } from "../lib/next-turn.mjs";
import { effectFrom } from "../lib/effects.mjs";
import { combatantOf } from "../lib/actors.mjs";

/**
 * Warlock - Eldritch Blast's beams and Agonizing Blast (2024):
 *
 *   Eldritch Blast. A ranged spell attack against one creature or object; 1d10 Force.
 *   Two beams at level 5, three at 11, four at 17, at the same target or different
 *   ones, a separate attack roll for each.
 *   Agonizing Blast. Add your Charisma modifier to that cantrip's damage rolls.
 *
 * One cast is one beam at one target (the item's own targeting: one creature). The
 * other beams of the same action are casts too:
 *
 * - Beams. The first cast in a turn puts an effect "Eldritch Blast" on the warlock
 *   until the end of the turn, with the HUD's `freeUses` flag: the next beams - 1
 *   casts of `eldritch-blast` cost no action. The HUD counts them and shows what is
 *   left. A cast after those (Action Surge) starts a fresh effect. Only in a running
 *   encounter; outside one, just cast again.
 * - Agonizing Blast. With an item `agonizing-blast`, every Eldritch Blast damage roll
 *   (every beam) gets + the Charisma modifier - another cantrip when the invocation's
 *   name says so, "Agonizing Blast (Fire Bolt)". Left alone when the invocation
 *   carries a premade's automation (it adds the bonus itself) or the cantrip was
 *   enchanted with dnd5e's "Make Agonizing" (its name says "(Agonizing)").
 *
 * Repelling Blast asks per beam that hits (warlock-repelling-blast.mjs), since every
 * beam is its own attack. The compendium's Eldritch Blast is dnd5e's own 2024 item:
 * a CPR version fires all beams from one cast by itself, which with this would mean
 * extra beams - warned about once.
 *
 * Counterspell would stop one beam, not the whole spell: the one place this differs
 * from casting the spell once.
 */

const ID = "warlockEldritchBlast";
const BLAST = "eldritch-blast";
const AGONIZING = "agonizing-blast";
const FALLBACK_IMG = "icons/magic/lightning/projectiles-tendril-salvo-pink.webp";

/** Casts that the HUD pays for out of an existing effect: decided before the use. */
const freeCast = new Map();
const warned = new Set();

export default {
  id: ID,
  name: "Warlock: Eldritch Blast beams and Agonizing Blast",
  hint: "One cast of Eldritch Blast is one beam at one target; in combat the further beams of the level (2 at 5, 3 at 11, 4 at 17) cost no action on the HUD. Agonizing Blast adds the Charisma modifier to every beam's damage.",

  register(ctx) {
    // Synchronous: reads the HUD's count before the HUD books this use.
    ctx.on("dnd5e.preUseActivity", (activity) => {
      if (activity?.item?.identifier !== BLAST || !game.combat?.started) return;
      const actor = activity.actor;
      if (actor?.isOwner) freeCast.set(actor.uuid, beamLeft(actor));
    });
    ctx.on("dnd5e.postUseActivity", (activity) => {
      if (activity?.item?.identifier !== BLAST) return;
      const actor = activity.actor;
      if (!actor?.isOwner) return;
      warnPremade(activity.item);
      if (!game.combat?.started) return;
      const free = freeCast.get(actor.uuid);
      freeCast.delete(actor.uuid);
      if (!free) return startBeams(actor, activity.item);
    });
    ctx.on("dnd5e.preRollDamageV2", (config) => agonize(config));
  },

  api: {
    beams: beamsOf,
    /** By hand: `api.warlockEldritchBlast.start(actor)` - the effect, as after a first cast. */
    start(actor) {
      actor = actor?.actor ?? actor;
      if (!actor?.isOwner) return ui.notifications.warn("Select a creature you own first.");
      return startBeams(actor, actor.items.find(i => i.identifier === BLAST));
    }
  }
};

/* -------------------------------------------- */
/*  Beams                                        */
/* -------------------------------------------- */

/** 1, 2 at level 5, 3 at 11, 4 at 17: the character's level, a monster's caster level or CR. */
export function beamsOf(actor) {
  const s = actor?.system ?? {};
  const level = Number(s.details?.level ?? s.attributes?.spell?.level ?? s.details?.cr) || 0;
  return Math.floor((level + 1) / 6) + 1;
}

/** Whether the effect on the warlock still has a free beam, by the HUD's count. */
function beamLeft(actor) {
  const effect = effectFrom(actor, MODULE_ID, ID);
  const grant = effect?.flags?.[HUD_ID]?.freeUses;
  if (!effect || effect.disabled || !grant) return false;
  const used = combatantOf(actor)?.flags?.[HUD_ID]?.economy?.freeUsed?.[effect.id];
  return (Number(used?.n) || 0) < (Number(grant.count) || 0);
}

async function startBeams(actor, item) {
  const old = effectFrom(actor, MODULE_ID, ID);
  if (old) await actor.deleteEmbeddedDocuments("ActiveEffect", [old.id]);
  const more = beamsOf(actor) - 1;
  if (more < 1) return;
  const beams = more === 1 ? "1 more beam" : `${more} more beams`;
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Eldritch Blast",
    img: item?.img || FALLBACK_IMG,
    origin: item?.uuid ?? actor.uuid,
    description: `<p>${beams} of this Eldritch Blast: cast it again, at the same target or another - no action.</p>`
      + "<p><em>Counted on the HUD's bar. Removed at the end of the turn.</em></p>",
    flags: {
      [MODULE_ID]: { automation: ID, expiry: untilEndOfTurn() },
      [HUD_ID]: { freeUses: { count: more, items: [BLAST], note: `Eldritch Blast: ${beams}, no action` } }
    }
  }]);
}

/** CPR stamps `chris-premades` (Medkit) and its automation under `cat`; Gambit's its own. */
const premade = (item) => !item.flags?.[MODULE_ID]?.medkit && !!(item.flags?.["chris-premades"]
  || item.flags?.["gambits-premades"] || item.flags?.cat?.automation?.source === "chris-premades");

/** A premade on the item that fires every beam from one cast would add beams to ours. */
function warnPremade(item) {
  if (!item || warned.has(item.uuid)) return;
  if (!premade(item)) return;
  warned.add(item.uuid);
  ui.notifications.warn(`${item.name} still carries a premade automation that fires all beams at once. Replace it in the Medkit with the D&D 5e Table Automations version.`, { permanent: true });
}

/* -------------------------------------------- */
/*  Agonizing Blast                              */
/* -------------------------------------------- */

function agonize(config) {
  const activity = config?.subject;
  const item = activity?.item;
  const actor = activity?.actor;
  if (!item || !actor || item.type !== "spell" || Number(item.system?.level) !== 0) return;
  if (/\(agonizing\)/i.test(item.name ?? "")) return;
  const name = (item.name ?? "").toLowerCase();
  const invocation = actor.items?.find?.(i => i.identifier === AGONIZING
    && (item.identifier === BLAST || (!!name && (i.name ?? "").toLowerCase().includes(name))));
  if (!invocation || premade(invocation)) return;
  const cha = Number(actor.system?.abilities?.cha?.mod) || 0;
  const roll = config.rolls?.[0];
  if (!cha || !roll) return;
  roll.parts = [...(roll.parts ?? []), String(cha)];
}
