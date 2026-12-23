import { MODULE_ID } from "../const.mjs";
import { PACK_ID, identifierOf } from "./conflicts.mjs";

/**
 * CPR 2 keeps its Medkit in the module "cat" (Coven's Automation Toolkit), which lists a
 * module's compendiums as a source once the module registers itself at `catReady`, as CPR
 * does. (CPR 1.5 has no such call: there the GM adds the compendium in its settings.)
 *
 * Not when the GM already added the compendium by hand: it is registered under its own id
 * then, and items it was applied to would lose their source.
 */
export function registerWithMedkit(cat = globalThis.cat) {
  const api = cat?.api;
  if (!api?.registerAutomationModule || cat.lib?.constants?.automations?.sources?.has?.(PACK_ID)) return false;
  api.registerSourceName?.(MODULE_ID, "Table Automations");
  Promise.resolve(api.registerAutomationModule(MODULE_ID, {}))
    .catch(err => console.error(`${MODULE_ID} | could not register with the Medkit`, err));
  return true;
}

/**
 * WHAT THE MEDKIT CALLS "AVAILABLE". It offers a version for every item that does not say
 * where it comes from. Items handed out here (Actions, Clean up, dragged from the compendium)
 * did not, so the Medkit offered them to themselves; and it offers CPR's Wild Shape and Wild
 * Companion in place of dnd5e's, which this module's automations need (live, 2026-12-23).
 *
 * So the item gets the note the Medkit itself would have left. Read in CPR 1.5.51
 * (medkit-actor.js readyData, itemUtils.isUpToDate) and Coven's Automation Toolkit 0.1.14 / 1.0:
 * - this module's items name its compendium as their source: "Up to date". No version for CPR 1.5,
 *   it then compares when the two items were last changed.
 * - dnd5e's own two are left alone: "cat" has a flag for that (`ignoreItem`). CPR 1.5 has none,
 *   but does not offer anything for a source that is no compendium - the module's bare id.
 * A source the Medkit or the GM set stays, and every version can still be picked on the item itself.
 */
const LEFT_ALONE = { "wild-shape": "transform", "wild-companion": "summon" };

const active = (id) => !!game.modules.get(id)?.active;

/** The flags this item lacks, or null. */
export function medkitNote(item) {
  const cat = active("cat");
  if (!cat && !active("chris-premades")) return null;
  const flags = item?.flags ?? {};
  const info = flags["chris-premades"]?.info;
  const source = cat ? flags.cat?.automation?.source : info?.source;
  if (source) return null;

  if (flags[MODULE_ID]?.medkit) {
    if (!cat) return { "chris-premades": { info: { source: PACK_ID } } };
    const byHand = globalThis.cat?.lib?.constants?.automations?.sources?.has?.(PACK_ID);
    return { cat: { automation: { source: byHand ? PACK_ID : MODULE_ID } } };
  }
  const needs = LEFT_ALONE[identifierOf(item)];
  if (!needs || info?.identifier || flags["gambits-premades"]) return null;
  if (![...(item.system?.activities ?? [])].some(a => a?.type === needs)) return null;
  if (!cat) return { "chris-premades": { info: { source: MODULE_ID } } };
  return flags.cat?.ignoreItem === undefined ? { cat: { ignoreItem: true } } : null;
}

/** preCreateItem: a new item on a creature gets its note with its own creation. */
export function noteNewItem(item) {
  if (item?.parent?.documentName !== "Actor") return;
  const note = medkitNote(item);
  if (note) item.updateSource({ flags: note });
}

/** Items already on the world's actors, once at the GM's login. */
export async function noteExistingItems() {
  if (!game.user.isActiveGM) return 0;
  let count = 0;
  for (const actor of game.actors ?? []) {
    const updates = [...actor.items].map(item => ({ _id: item.id, flags: medkitNote(item) })).filter(u => u.flags);
    if (!updates.length) continue;
    try {
      await actor.updateEmbeddedDocuments("Item", updates);
      count += updates.length;
    } catch (err) {
      console.error(`${MODULE_ID} | could not leave the Medkit its note on ${actor.name}`, err);
    }
  }
  return count;
}
