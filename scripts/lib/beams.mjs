import { MODULE_ID, HUD_ID } from "../const.mjs";
import { untilEndOfTurn } from "./next-turn.mjs";
import { effectFrom } from "./effects.mjs";
import { premade, warnConflict } from "./conflicts.mjs";

export { premade };

/**
 * Spells of several beams or rays, each its own attack (Eldritch Blast, Scorching Ray):
 * one cast is one beam at one target, the item's own targeting. The first cast leaves
 * an effect on the caster that says how many beams are left; each further cast of the
 * same spell takes one:
 *
 * - no action: the effect carries the HUD's `freeUses` flag for the spell, so the HUD
 *   books those casts on no pool (in a running encounter; outside one it counts
 *   nothing);
 * - no spell slot and no slot question: the cast goes through with dnd5e's slot
 *   consumption switched off and its dialog skipped (the beams do not get stronger
 *   with the slot, only more).
 *
 * The count is this module's own (`freeUses.left` in the HUD's flag on the effect,
 * which the HUD reads to bring its target picker back after each beam - with the
 * item flagged `flags[HUD].repeat`, set here on first use), so it holds outside
 * combat too. The effect ends at the end of the caster's turn, or after
 * OUT_OF_COMBAT_MS outside an encounter, or with its last beam. A cast while it lasts
 * but with none left starts over (Action Surge).
 *
 * @param {object} ctx          The automation's context (registry.mjs).
 * @param {object} spell
 * @param {string} spell.id          The automation's id: the effect's marker.
 * @param {string} spell.identifier  The spell's dnd5e identifier.
 * @param {string} spell.name        The effect's name.
 * @param {(actor, level) => number} spell.count  Beams of one cast at this cast level.
 * @param {string} spell.beam        "beam" or "ray", for the texts.
 * @param {string} [spell.img]
 */
export function registerBeams(ctx, spell) {
  const pending = new Map();
  ctx.on("dnd5e.preUseActivity", (activity, usageConfig, dialogConfig) => {
    if (activity?.item?.identifier !== spell.identifier || !activity.actor?.isOwner) return;
    const actor = activity.actor;
    const free = beamsLeft(actor, spell.id) > 0;
    pending.set(actor.uuid, free);
    if (!free || !usageConfig) return;
    // `true` means "consume everything": spelled out, minus the slot.
    if (usageConfig.consume === true || !usageConfig.consume) usageConfig.consume = { action: true, resources: true };
    usageConfig.consume.spellSlot = false;
    if (dialogConfig) dialogConfig.configure = false;
  });
  ctx.on("dnd5e.postUseActivity", async (activity, usageConfig, results) => {
    if (activity?.item?.identifier !== spell.identifier || !activity.actor?.isOwner) return;
    const actor = activity.actor;
    warnConflict(actor, activity.item);
    markRepeat(actor, activity.item);
    const free = pending.get(actor.uuid);
    pending.delete(actor.uuid);
    const id = results?.message?.id;
    const at = Date.now();
    const done = free ? takeBeam(actor, spell.id) : start(actor, activity, usageConfig, spell);
    if (id) undo.set(id, { actor, id: spell.id, free, at, done });
    return done;
  });
  // Midi QoL calls a cast off after dnd5e ran it (range, total cover): it refunds what
  // dnd5e consumed and deletes the card. The beam goes back too.
  Hooks.on("deleteChatMessage", async (message) => {
    const entry = undo.get(message?.id);
    if (!entry || entry.id !== spell.id) return;
    undo.delete(message.id);
    if (Date.now() - entry.at > UNDO_WINDOW_MS) return;
    await entry.done;
    const effect = effectFrom(entry.actor, MODULE_ID, spell.id);
    if (!effect) return;
    if (!entry.free) return entry.actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
    const left = (Number(effect.flags?.[HUD_ID]?.freeUses?.left) || 0) + 1;
    return effect.update({ [`flags.${HUD_ID}.freeUses.left`]: left });
  });
}


/** The HUD aims an item flagged so again after each use, while beams are left. */
function markRepeat(actor, item) {
  const own = actor.items?.get?.(item?.id);
  if (!own || own.flags?.[HUD_ID]?.repeat === true || !own.update) return;
  return own.update({ [`flags.${HUD_ID}.repeat`]: true });
}

/** Usage cards of beams, by message id, for a cast Midi calls off right after. */
const undo = new Map();
const UNDO_WINDOW_MS = 15000;

/** Out of combat there are no turns: the beams left go stale after this long. */
export const OUT_OF_COMBAT_MS = 120000;

/** The beams left from the last cast, 0 when there is no live effect. */
export function beamsLeft(actor, id) {
  const effect = effectFrom(actor, MODULE_ID, id);
  if (!effect || effect.disabled) return 0;
  const at = Number(effect.flags?.[MODULE_ID]?.at) || 0;
  if (!game.combat?.started && Date.now() - at > OUT_OF_COMBAT_MS) return 0;
  return Number(effect.flags?.[HUD_ID]?.freeUses?.left) || 0;
}

/** The level a spell was cast at: the slot used, else the item's level plus its scaling. */
export function castLevel(activity, usageConfig) {
  const item = activity?.item;
  const slot = usageConfig?.spell?.slot;
  if (slot === "pact") return Number(activity.actor?.system?.spells?.pact?.level) || Number(item?.system?.level) || 0;
  const n = /^spell(\d+)$/.exec(slot ?? "")?.[1];
  if (n) return Number(n);
  const scaling = Number(item?.flags?.dnd5e?.scaling ?? usageConfig?.scaling ?? 0) || 0;
  return (Number(item?.system?.level) || 0) + scaling;
}

async function takeBeam(actor, id) {
  const effect = effectFrom(actor, MODULE_ID, id);
  if (!effect) return;
  const left = (Number(effect.flags?.[HUD_ID]?.freeUses?.left) || 0) - 1;
  if (left <= 0 && !game.combat?.started) return actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
  // In combat it stays to the end of the turn: the HUD's count is keyed to its id.
  return effect.update({ [`flags.${HUD_ID}.freeUses.left`]: Math.max(0, left) });
}

async function start(actor, activity, usageConfig, spell) {
  const old = effectFrom(actor, MODULE_ID, spell.id);
  if (old) await actor.deleteEmbeddedDocuments("ActiveEffect", [old.id]);
  const more = spell.count(actor, castLevel(activity, usageConfig)) - 1;
  if (more < 1) return;
  const item = activity.item;
  const what = more === 1 ? `1 more ${spell.beam}` : `${more} more ${spell.beam}s`;
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: spell.name,
    img: item?.img || spell.img,
    origin: item?.uuid ?? actor.uuid,
    description: `<p>${what} of this ${spell.name}: cast it again, at the same target or another - no action, no spell slot.</p>`
      + "<p><em>Counted on the HUD's bar. Removed at the end of the turn.</em></p>",
    flags: {
      [MODULE_ID]: { automation: spell.id, expiry: untilEndOfTurn(), at: Date.now() },
      [HUD_ID]: { freeUses: { count: more, left: more, items: [spell.identifier], note: `${spell.name}: ${what}, no action` } }
    }
  }]);
}
