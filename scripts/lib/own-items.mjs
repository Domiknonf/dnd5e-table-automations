import { MODULE_ID } from "../const.mjs";
import { PACK_ID, ACTION_KINDS, ACTIONS_ITEM, identifierOf, premade, premadeSource, slug } from "./conflicts.mjs";
import { medkitNote } from "./medkit.mjs";

/**
 * Turning a character's items into this module's versions, all in one go.
 *
 * The item is rewritten IN PLACE, as CPR's Medkit does it (1.5.51 medkit-item.js update,
 * and Coven's Automation Toolkit alike): it keeps its id, so the class advancement, what
 * other items consume from it and enchantments on it go on finding it.
 */

const HUD_ID = "dnd5e-hud-to-rule-them-all";

/** dnd5e's own, unchanged but for the marker: only worth a swap from a premade or a 2014 version. */
const SAME_AS_DND5E = new Set(["monks-focus", "uncanny-metabolism", "action-surge", "empowered-strikes"]);
/** The Actions item takes these over, not a swap one by one (general-actions.mjs). */
const NOT_HERE = new Set([...ACTION_KINDS, ACTIONS_ITEM]);
const ALIASES = { "hex-powerful": "great-old-one-hex" };

const isOurs = (item) => !!item?.flags?.[MODULE_ID]?.medkit;
const rulesOf = (data) => String(data?.system?.source?.rules ?? "");
const list = (all) => all?.contents ?? (all?.[Symbol.iterator] ? [...all] : Object.values(all ?? {}));

/** The compendium's items by identifier, from its index. */
export async function ownVersions() {
  const pack = game.packs?.get(PACK_ID);
  if (!pack) return new Map();
  // Never "system.source.rules" (see replacementFor).
  const index = await pack.getIndex({ fields: ["system.identifier", "system.source", "type"] });
  return new Map([...index].map(entry => [entry.system?.identifier || slug(entry.name), entry]));
}

/**
 * Which of our items this one is, or null. By identifier, else by name: CPR gives Agonizing
 * Blast an identifier of its own, and calls it "Eldritch Invocations: Agonizing Blast".
 */
function matchOf(item, versions) {
  const data = item.toObject?.() ?? item; // an enchantment changes the name of the prepared item
  const name = String(data.name ?? "").replace(/^Eldritch Invocations?:\s*/i, "").replace(/\s*\(Eldritch Blast\)$/i, "");
  for (const key of [identifierOf(item), slug(name)]) {
    const identifier = ALIASES[key] ?? key;
    const entry = versions.get(identifier);
    if (entry && entry.type === item.type && !NOT_HERE.has(identifier)) return { identifier, entry };
  }
  return null;
}

/** Two copies of a spell from different sources (class, feat) are two spells. */
const copyKey = (item, identifier) => item.type === "spell"
  ? [identifier, item.system?.sourceClass ?? "", item.system?.method ?? item.system?.preparation?.mode ?? ""].join("|") : identifier;

/** What could be swapped on this character: `{item, identifier, entry, note, checked}`. */
export function swapsFor(actor, versions) {
  const items = list(actor?.items);
  const modern = items.some(i => i.type === "class" && rulesOf(i) === "2024");
  const have = new Set(items.filter(isOurs).map(i => copyKey(i, identifierOf(i))));
  const rows = [];
  for (const item of items) {
    // A spell another item casts belongs to that item, which writes it anew by itself.
    if (isOurs(item) || !["feat", "spell"].includes(item.type) || item.flags?.dnd5e?.cachedFor) continue;
    const match = matchOf(item, versions);
    if (!match || have.has(copyKey(item, match.identifier))) continue;
    const rules = rulesOf(item);
    const newer = rulesOf(match.entry) === "2024" && rules !== "2024";
    if (newer && !modern) continue;
    const from = premade(item) ? premadeSource(item) : "";
    if (!from && rules !== "2014" && SAME_AS_DND5E.has(match.identifier)) continue;
    const ownUses = item.type === "spell" && !!item.system?.uses?.max;
    rows.push({
      item, ...match, checked: !ownUses,
      note: [from ? `now ${from}'s version` : "now without this module's version", rules === "2014" && newer ? "2014 rules" : "",
        ownUses ? "has uses of its own, which the swap would lose" : ""].filter(Boolean).join("; ")
    });
  }
  return rows;
}

const getPath = (obj, dotted) => dotted.split(".").reduce((node, key) => node?.[key], obj);
function setPath(obj, dotted, value) {
  const keys = dotted.split(".");
  let node = obj;
  for (const key of keys.slice(0, -1)) node = node[key] ??= {};
  node[keys.at(-1)] = value;
}

function merge(into, from) {
  for (const [key, value] of Object.entries(from)) {
    if (value && typeof value === "object" && into[key]) merge(into[key], value);
    else into[key] = value;
  }
}

const KEEP = [
  "_stats.compendiumSource", "folder", "sort", "img",
  "flags.core.sourceId", "flags.dnd5e.sourceId", "flags.dnd5e.advancementOrigin", "flags.dnd5e.advancementRoot",
  "flags.ddbimporter", "flags.tidy5e-sheet", "flags.custom-character-sheet-sections",
  "system.uses.spent", "system.sourceClass", "system.sourceItem", "system.method", "system.prepared", "system.preparation"
];

/** The compendium's item as it goes onto the character's. */
export function swappedData(old, source, { newRules = false, note = medkitNote } = {}) {
  const data = structuredClone(source);
  delete data._id;
  delete data.ownership;
  for (const key of KEEP) {
    const value = getPath(old, key);
    if (value !== undefined && value !== null && value !== "") setPath(data, key, structuredClone(value));
  }
  // The character's own text stays, unless it describes the older rules.
  if (!newRules) {
    if (old.system?.description?.value) data.system.description = structuredClone(old.system.description);
    if (old.system?.source) data.system.source = structuredClone(old.system.source);
  }
  const hud = { ...old.flags?.[HUD_ID], ...source.flags?.[HUD_ID] };
  if (Object.keys(hud).length) data.flags[HUD_ID] = hud;
  merge(data.flags, note(data) ?? {});
  // What something else put on the item (an invocation, a blessing) is not the item's own.
  const applied = (old.effects ?? []).filter(e => e.type === "enchantment" && e.origin && !e.origin.includes(`.Item.${old._id}`));
  data.effects = [...(data.effects ?? []), ...structuredClone(applied)];
  return data;
}

/** Rewrite one item. When Foundry refuses the new version, the old effects are put back. */
export async function swapItem({ item, entry }) {
  const source = await game.packs.get(PACK_ID).getDocument(entry._id);
  if (!source) throw new Error(`No ${item.name} in the Table Automations compendium.`);
  const old = item.toObject();
  const data = swappedData(old, source.toObject(), { newRules: rulesOf(entry) === "2024" && rulesOf(old) === "2014" });
  data.name = identifierOf(item) === (entry.system?.identifier || slug(entry.name)) ? old.name : source.name;
  const effects = old.effects ?? [];
  if (effects.length) await item.deleteEmbeddedDocuments("ActiveEffect", effects.map(e => e._id));
  try {
    await item.update(data, { diff: false, recursive: false });
  } catch (err) {
    if (effects.length) await item.createEmbeddedDocuments("ActiveEffect", effects, { keepId: true });
    throw err;
  }
}
