import { MODULE_ID } from "../const.mjs";
import { identifierOf } from "../lib/conflicts.mjs";

/**
 * Invisibility (2024):
 *
 *   A creature you touch has the Invisible condition until the spell ends. The spell
 *   ends early immediately after the target makes an attack roll, deals damage, or
 *   casts a spell. (Concentration, up to 1 hour.)
 *
 * 1. THE DURATION. Live (2026-12-20, Maleth's quasit from dnd5e's `actors24`): the
 *    quasit's Invisibility feature has a Utility activity with an instantaneous
 *    duration, next to the cast Invisibility spell. The "Invisibility" effect that
 *    ended up on it had `rounds: 1` - Midi/DAE's stand-in for an effect without a
 *    duration of its own - while "Concentrating: Invisibility" had its 3600 seconds.
 *    Times Up removed the Invisible condition at the start of round 2. Fix: an
 *    Invisibility effect with that one-round stand-in, whose caster concentrates on
 *    Invisibility, takes the concentration's duration and is made one of its
 *    dependents, so it lasts as long as the concentration and ends with it. Run by
 *    the active GM when either effect is created, whichever comes second.
 *    Greater Invisibility gets the same duration fix.
 * 2. THE EARLY END. The effect has no special duration (the console showed none), so
 *    an invisible quasit could attack for an hour. The creature's own attack roll
 *    (Midi's AttackRollComplete, or dnd5e's roll without Midi) or a spell it casts
 *    ends it, and with it the caster's concentration when no other creature is still
 *    invisible from the same casting. Not Greater Invisibility: that one does not end
 *    early. "Deals damage" without an attack or a spell is left to the GM.
 */

const ID = "spellInvisibility";
const SPELLS = new Set(["invisibility", "greater-invisibility"]);
const ENDS_EARLY = "invisibility";
const INVISIBLE = "invisible";
const CONCENTRATING = "concentrating";

export default {
  id: ID,
  name: "Spell: Invisibility lasts and ends right",
  hint: "An Invisibility effect that Midi/DAE gave only one round (a creature's 'casts Invisibility' feature, like the quasit's) lasts as long as the caster's concentration and ends with it. Invisibility ends after the invisible creature's attack roll or a spell it casts. Greater Invisibility only gets the duration fix.",

  register(ctx) {
    ctx.on("createActiveEffect", (effect) => onCreate(effect));
    ctx.on("midi-qol.AttackRollComplete", (workflow) => endInvisibility(workflow?.actor, "attacks"));
    ctx.on("dnd5e.rollAttackV2", (rolls, data) => endInvisibility(data?.subject?.actor, "attacks"));
    ctx.on("dnd5e.postUseActivity", (activity) => onUse(activity));
  },

  api: {
    /** By hand: `api.spellInvisibility.mend(actor)` - fixes the duration of its Invisibility. */
    mend: (actor) => mendActor(actor?.actor ?? actor),
    /** By hand: ends the creature's Invisibility (and the caster's concentration). */
    end: (actor) => endInvisibility(actor?.actor ?? actor, null)
  }
};

/* -------------------------------------------- */
/*  Finding the pieces                           */
/* -------------------------------------------- */

const has = (set, value) => !!(set?.has?.(value) || (Array.isArray(set) && set.includes(value)));
const nameKey = (name) => identifierOf({ name: String(name ?? "").replace(/^concentrating:\s*/i, "") });
const lookup = (uuid) => {
  if (!uuid) return null;
  try { return globalThis.fromUuidSync?.(uuid) ?? null; } catch { return null; }
};

/** Which spell a concentration effect is for: "invisibility", ... or "". */
function concentrationSpell(effect) {
  if (!has(effect?.statuses, CONCENTRATING)) return "";
  const item = lookup(effect.origin);
  const fromItem = item?.documentName === "Item" || item?.type ? identifierOf(item) : "";
  if (SPELLS.has(fromItem)) return fromItem;
  const fromFlag = effect.flags?.dnd5e?.item?.data?.name ?? effect.flags?.dnd5e?.itemData?.name;
  const key = nameKey(fromFlag ?? effect.name);
  return SPELLS.has(key) ? key : "";
}

/** The spell an Invisible effect comes from ("invisibility", ...), or "". */
function invisibilitySpell(effect) {
  if (!has(effect?.statuses, INVISIBLE)) return "";
  if (effect.flags?.[MODULE_ID]?.automation) return "";   // Cunning Action's Hidden and the like
  const key = nameKey(effect.name);
  if (SPELLS.has(key)) return key;
  const origin = lookup(effect.origin);
  const spell = concentrationSpell(origin);
  if (spell) return spell;
  const id = origin ? identifierOf(origin) : "";
  return SPELLS.has(id) ? id : "";
}

/** Midi/DAE's stand-in for "no duration": one round (or one turn), nothing else. */
function isStandIn(effect) {
  const d = effect?._source?.duration ?? effect?.duration ?? {};
  if (Number(d.seconds) > 0) return false;
  const rounds = Number(d.rounds) || 0;
  const turns = Number(d.turns) || 0;
  return (rounds > 0 || turns > 0) && rounds <= 1 && (rounds === 0 || turns === 0);
}

/**
 * The concentration that keeps this Invisible effect: the effect its origin names, the
 * caster's (origin item's actor) concentration on the spell, or the carrier's own.
 */
function concentrationFor(effect, spell) {
  const origin = lookup(effect.origin);
  if (concentrationSpell(origin)) return origin;
  const casters = [origin?.actor ?? origin?.parent, effect.parent].filter(a => a?.effects);
  for (const caster of casters) {
    const found = [...caster.effects].find(e => concentrationSpell(e) === spell);
    if (found) return found;
  }
  return null;
}

/* -------------------------------------------- */
/*  1. The duration                              */
/* -------------------------------------------- */

function onCreate(effect) {
  if (!game.user?.isActiveGM) return;
  const actor = effect?.parent;
  if (!actor?.effects) return;
  if (has(effect.statuses, INVISIBLE)) return mend(effect);
  if (concentrationSpell(effect)) return mendActor(actor);
}

async function mendActor(actor) {
  for (const effect of [...(actor?.effects ?? [])]) await mend(effect);
}

async function mend(effect) {
  const spell = invisibilitySpell(effect);
  if (!spell || !isStandIn(effect)) return;
  const concentration = concentrationFor(effect, spell);
  if (!concentration) return;
  const d = concentration._source?.duration ?? concentration.duration ?? {};
  const seconds = Number(d.seconds) || (spell === ENDS_EARLY ? 3600 : 60);
  await effect.update({
    "duration.seconds": seconds,
    "duration.rounds": null,
    "duration.turns": null,
    "duration.startTime": d.startTime ?? game.time?.worldTime ?? 0,
    "duration.startRound": d.startRound ?? null,
    "duration.startTurn": d.startTurn ?? null
  });
  try {
    const dependents = concentration.getDependents?.() ?? [];
    if (!dependents.some(e => e?.uuid === effect.uuid)) await concentration.addDependent?.(effect);
  } catch (err) {
    console.warn(`${MODULE_ID} | Invisibility: could not tie ${effect.name} to the concentration`, err);
  }
}

/* -------------------------------------------- */
/*  2. The early end                             */
/* -------------------------------------------- */

function onUse(activity) {
  const item = activity?.item;
  if (item?.type !== "spell") return;
  // Casting Invisibility is what made it: that cast does not end it.
  if (SPELLS.has(identifierOf(item))) return;
  return endInvisibility(activity.actor ?? item.actor, "casts a spell");
}

const ending = new Set();

export async function endInvisibility(actor, why) {
  if (!actor?.isOwner) return;
  const found = [...(actor.effects ?? [])]
    .filter(e => invisibilitySpell(e) === ENDS_EARLY && !ending.has(e.uuid ?? e.id));
  if (!found.length) return;
  found.forEach(e => ending.add(e.uuid ?? e.id));
  try {
    const concentrations = found.map(e => concentrationFor(e, ENDS_EARLY)).filter(Boolean);
    // The plain Invisible condition hangs on the spell's effect (live: a second effect
    // "Invisible" without origin); dnd5e takes it along, this catches what it leaves.
    const riders = found.flatMap(e => { try { return e.getDependents?.() ?? []; } catch { return []; } })
      .filter(e => e?.parent === actor && has(e.statuses, INVISIBLE));
    const still = found.filter(e => actor.effects?.has?.(e.id) ?? true).map(e => e.id);
    if (still.length) await actor.deleteEmbeddedDocuments("ActiveEffect", still);
    const left = riders.filter(e => actor.effects?.has?.(e.id)).map(e => e.id);
    if (left.length) await actor.deleteEmbeddedDocuments("ActiveEffect", left).catch(() => {});
    for (const concentration of new Set(concentrations)) {
      const caster = concentration.parent;
      if (!caster?.isOwner || !(caster.effects?.has?.(concentration.id) ?? true)) continue;
      const others = (concentration.getDependents?.() ?? [])
        .filter(e => has(e?.statuses, INVISIBLE) && !found.includes(e) && (e.parent?.effects?.has?.(e.id) ?? false));
      if (others.length) continue;
      await caster.deleteEmbeddedDocuments("ActiveEffect", [concentration.id]);
    }
    if (why) ui.notifications?.info?.(`${actor.name} ${why} and is no longer invisible.`);
  } catch (err) {
    console.warn(`${MODULE_ID} | ending ${actor.name}'s Invisibility`, err);
  } finally {
    found.forEach(e => ending.delete(e.uuid ?? e.id));
  }
}
