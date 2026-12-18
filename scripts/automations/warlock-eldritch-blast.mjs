import { MODULE_ID } from "../const.mjs";
import { registerBeams, premade } from "../lib/beams.mjs";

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
 * - Beams (lib/beams.mjs). The first cast puts an effect "Eldritch Blast" on the
 *   warlock: the next beams - 1 casts of `eldritch-blast` cost no action (the HUD's
 *   `freeUses`, counted on the bar in combat). A cast after those (Action Surge)
 *   starts over.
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

export default {
  id: ID,
  name: "Warlock: Eldritch Blast beams and Agonizing Blast",
  hint: "One cast of Eldritch Blast is one beam at one target; in combat the further beams of the level (2 at 5, 3 at 11, 4 at 17) cost no action on the HUD. Agonizing Blast adds the Charisma modifier to every beam's damage.",

  register(ctx) {
    registerBeams(ctx, { id: ID, identifier: BLAST, name: "Eldritch Blast", beam: "beam", img: FALLBACK_IMG,
      count: (actor) => beamsOf(actor) });
    ctx.on("dnd5e.preRollDamageV2", (config) => agonize(config));
  },

  api: {
    beams: beamsOf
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
