import { MODULE_ID } from "../const.mjs";

/**
 * Items that clash with an automation of this module: one place that knows them, for
 * the GM's Clean up (character-cleanup.mjs) and for the one-line warning an automation
 * gives when it meets such an item in play.
 *
 * Two kinds:
 * - PREMADE: the item carries a CPR or Gambit's automation that does the same thing
 *   on its own - a second push, a second on-hit question, every beam at once.
 * - WRONG ACTIVITY: the item lacks the activity the automation fires (Plutonium's
 *   Halo of Spores is an attack, not a save).
 *
 * Both are fixed the same way: swap the item for this module's compendium version (or,
 * for Wild Shape, dnd5e's own - this module hangs on dnd5e's transform activity, which
 * CPR's version replaces). Nothing here
 * changes anything by itself; replaceItem() runs only when the GM ticks it.
 */

export const PACK_ID = `${MODULE_ID}.ta-class-features`;

/**
 * CPR stamps `chris-premades` (Medkit) and its automation under `cat`; Gambit's its own.
 * The Medkit stamps its info flag on EVERY item it swaps in, this module's too: an item
 * carrying this module's marker (or Medkit info naming it) is ours, whatever else.
 */
export function premade(item) {
  if (!item || item.flags?.[MODULE_ID]?.medkit) return false;
  const cpr = item.flags?.["chris-premades"];
  if (cpr?.info && JSON.stringify(cpr.info).includes(MODULE_ID)) return false;
  return !!(cpr || item.flags?.["gambits-premades"] || item.flags?.cat?.automation?.source === "chris-premades");
}

/** Whose premade it is, for the texts. */
export function premadeSource(item) {
  if (item?.flags?.["gambits-premades"]) return "Gambit's Premades";
  if (item?.flags?.["chris-premades"] || item?.flags?.cat) return "CPR";
  return "";
}

/** The actions this module's "Actions" item takes (general-actions.mjs). */
export const ACTION_KINDS = ["dodge", "disengage", "dash", "stabilize", "hide"];
export const ACTIONS_ITEM = "general-actions";

/** CPR's or Gambit's own item for one of these actions ("Disengage"), which "Actions" replaces. */
export function premadeActionsOf(actor) {
  return [...(actor?.items ?? [])].filter(i => i.type === "feat" && premade(i) && ACTION_KINDS.includes(identifierOf(i)));
}

/** Every action CPR can put on a creature (the "Actions" folder of its misc compendiums, 1.5 and 2.1). */
const CPR_ACTIONS = new Set([...ACTION_KINDS, "generic-actions", "help", "search", "ready", "attack", "magic", "influence",
  "study", "utilize", "check-cover", "disarm", "extinguish", "fall", "grapple", "hold-breath", "jump", "knock-out", "mount",
  "prone", "shove", "squeeze", "underwater"]);

/** Where a copy came from still says so when its flags do not. */
const fromPremadePack = (item) => /chris-premades|gambits-premades/.test(`${item._stats?.compendiumSource ?? ""} ${item.flags?.core?.sourceId ?? ""}`);

/**
 * Every single general action a creature has beside "Actions": the premade ones, also those
 * "Actions" has nothing for. And of the actions it does have, any other plain copy: this
 * module's own single "Dash" from the Medkit, one whose flags are gone (live, 0.29.0: a Dash
 * stayed). A class's, species' or monster's feature of that name is left alone.
 */
export function singleActionsOf(actor) {
  return [...(actor?.items ?? [])].filter(i => {
    if (i.type !== "feat") return false;
    const names = [identifierOf(i), slug(i.name)];
    if (names.includes(ACTIONS_ITEM)) return false;
    if ((premade(i) || (fromPremadePack(i) && !i.flags?.[MODULE_ID]?.medkit)) && names.some(n => CPR_ACTIONS.has(n))) return true;
    return names.some(n => ACTION_KINDS.includes(n)) && (!!i.flags?.[MODULE_ID]?.medkit || !i.system?.type?.value);
  });
}

/**
 * Puts the Actions item on a creature (unless it has one) and takes those single items
 * away - in that order, so a missing compendium costs nobody their actions. Returns
 * `{given, removed}`.
 */
export async function giveActions(actor, remove = premadeActionsOf(actor)) {
  const has = [...(actor.items ?? [])].some(i => identifierOf(i) === ACTIONS_ITEM);
  if (!has) {
    const source = await replacementFor({ type: "feat" }, "ta", ACTIONS_ITEM);
    if (!source) throw new Error("The Actions item is missing from the Table Automations compendium.");
    const data = source.toObject();
    delete data._id;
    data._stats = { ...data._stats, compendiumSource: source.uuid };
    const [created] = await actor.createEmbeddedDocuments("Item", [data]);
    if (!created) throw new Error(`Could not create the Actions item on ${actor.name}.`);
  }
  // Ticked one by one in Clean up, or gone meanwhile: only what is still there.
  const ids = remove.map(i => i.id).filter(id => actor.items.has?.(id) ?? true);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  return { given: !has, removed: ids.length };
}

const BEAMS = "fires every beam from one cast by itself; this module's beam count would add more on top.";
const ON_HIT = "asks on a hit by itself; this module's monk on-hit dialog asks as well.";

/**
 * The features this module automates where a premade or a wrong activity is known to
 * clash. `needs`: the activity type the automation fires. `from`: where the clean
 * version comes from ("ta" = this module's compendium, "dnd5e" = dnd5e's own).
 */
export const RULES = {
  "repelling-blast": { why: "pushes the target by itself - every hit would push twice.", from: "ta" },
  "eldritch-blast": { why: BEAMS, needs: "attack", from: "ta" },
  "agonizing-blast": { why: "adds its bonus its own way; this module adds it per beam of its own Eldritch Blast.", from: "ta" },
  "scorching-ray": { why: BEAMS, needs: "attack", from: "ta" },
  "mirror-image": { why: "rolls for the duplicates by itself - every hit would be rolled twice.", from: "ta" },
  "halo-of-spores": { why: "asks for the reaction by itself; this module asks as well.", needs: "save", needsWhy: "so it cannot be used for the reaction", from: "ta" },
  "stunning-strike": { why: ON_HIT, needs: "save", from: "ta" },
  "hand-of-harm": { why: ON_HIT, needs: "damage", from: "ta" },
  "empowered-strikes": { why: ON_HIT, from: "ta" },
  "physicians-touch": { why: ON_HIT, from: "ta" },
  "uncanny-metabolism": { why: "asks at initiative by itself; this module asks as well.", from: "ta" },
  "wild-shape": { why: "replaces dnd5e's transformation, which this module's Wild Shape uses count on.", from: "dnd5e" },
  "wild-companion": { why: "replaces dnd5e's summon, which this module's Wild Companion counts on.", needs: "summon", from: "ta" },
  "deflect-attacks": { why: "asks for the reaction and the redirect by itself; this module offers the redirect as well.", from: "ta" },
  hex: { why: "moves the curse with an extra action; this module's Hex does it all with one.", from: "ta", exact: true }
};

const ACTIVITY_WORDS = { save: "saving throw", attack: "attack", damage: "damage", transform: "transform", summon: "summon" };

function activityTypes(item) {
  const all = item?.system?.activities;
  const list = all?.contents ?? (all?.[Symbol.iterator] ? [...all] : Object.values(all ?? {}));
  return list.map(a => a?.type).filter(Boolean);
}

/** dnd5e's identifier, or the slugified name (as dnd5e's getter does). */
export function identifierOf(item) {
  return item?.identifier || item?.system?.identifier || slug(item?.name);
}

export function slug(name) {
  return String(name ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/**
 * What clashes on this item, or null: `{kind, reason, from, identifier}`. `kind` is
 * "Premade clash" or "Wrong activity".
 */
export function conflictOf(item) {
  if (!item || item.flags?.[MODULE_ID]?.medkit) return null;
  // "Repelling Blast (Fire Bolt)" and the like count as the feature they extend.
  const own = identifierOf(item);
  const identifier = RULES[own] ? own : Object.keys(RULES).find(key => !RULES[key].exact && own.startsWith(key + "-"));
  const rule = RULES[identifier];
  if (!rule) return null;
  if (premade(item)) {
    return { kind: "Premade clash", identifier, from: rule.from,
      reason: `Carries ${premadeSource(item) || "a premade"}'s automation, which ${rule.why}` };
  }
  if (rule.needs) {
    const types = activityTypes(item);
    if (!types.includes(rule.needs)) {
      const has = types.length ? ` (it has: ${[...new Set(types)].join(", ")})` : "";
      return { kind: "Wrong activity", identifier, from: rule.from,
        reason: `Has no ${ACTIVITY_WORDS[rule.needs] ?? rule.needs} activity${has}, ${rule.needsWhy ?? "so this module's automation cannot use it"}.` };
    }
  }
  return null;
}

/** Every clashing item on an actor, as `{item, ...conflictOf(item)}`. */
export function conflictsOf(actor) {
  const found = [];
  for (const item of actor?.items ?? []) {
    const conflict = conflictOf(item);
    if (conflict) found.push({ item, ...conflict });
  }
  return found;
}

const warned = new Set();

/**
 * In play: say once per item and session that it clashes, and where it is fixed.
 * Returns the conflict (or null), so a caller can also skip what cannot work.
 */
export function warnConflict(actor, item) {
  const conflict = conflictOf(item);
  if (!conflict || warned.has(item.uuid ?? item.id)) return conflict;
  warned.add(item.uuid ?? item.id);
  const fix = conflict.from === "dnd5e" ? "dnd5e's own version" : "the Table Automations version";
  ui.notifications?.warn?.(`${actor?.name ?? "This character"}'s ${item.name}: ${conflict.reason} The GM's "Clean up" on the character sheet replaces it with ${fix}.`, { permanent: true });
  return conflict;
}

/* -------------------------------------------- */
/*  Replacing                                    */
/* -------------------------------------------- */

/** Packs dnd5e's own content lives in: the system's and the official modules' ("dnd-..."). */
function officialPacks() {
  return [...(game.packs ?? [])].filter(p => p.documentName === "Item" && (
    (p.metadata?.packageType === "system" && p.metadata?.packageName === "dnd5e")
    || String(p.metadata?.packageName ?? "").startsWith("dnd-")));
}

/** The clean item to swap in: this module's, or dnd5e's own (2024 first), or null. */
export async function replacementFor(item, from, identifier = identifierOf(item)) {
  const packs = from === "dnd5e" ? officialPacks() : [game.packs?.get(PACK_ID)].filter(Boolean);
  const candidates = [];
  for (const pack of packs) {
    // The whole source, never "system.source.rules": dnd5e 6 indexes "system.source" already, and
    // Foundry's server cannot take a path together with one under it (live, 0.29.1).
    const index = await pack.getIndex({ fields: ["system.identifier", "system.source", "type"] });
    for (const entry of index) {
      if (entry.type !== item.type) continue;
      if ((entry.system?.identifier || slug(entry.name)) !== identifier) continue;
      candidates.push({ pack, entry });
    }
  }
  candidates.sort((a, b) => (b.entry.system?.source?.rules === "2024") - (a.entry.system?.source?.rules === "2024"));
  for (const { pack, entry } of candidates) {
    const doc = await pack.getDocument(entry._id);
    if (doc && !premade(doc)) return doc;
  }
  return null;
}

/** What the character's copy keeps through the swap: where it came from and how it is used. */
const KEEP = [
  "sort", "folder",
  "flags.dnd5e.advancementOrigin", "flags.dnd5e.advancementRoot",
  "system.uses.spent",
  "system.sourceClass", "system.method", "system.prepared", "system.preparation"
];

function getPath(obj, dotted) {
  return dotted.split(".").reduce((node, key) => node?.[key], obj);
}
function setPath(obj, dotted, value) {
  const keys = dotted.split(".");
  let node = obj;
  for (const key of keys.slice(0, -1)) node = node[key] ??= {};
  node[keys.at(-1)] = value;
}

/**
 * Swap the item for its clean version: the new one is made first, the old one deleted
 * only once that worked. Throws with a readable message when there is no clean version.
 */
export async function replaceItem(actor, item, from, identifier) {
  const source = await replacementFor(item, from, identifier);
  if (!source) {
    throw new Error(from === "dnd5e"
      ? `No dnd5e version of ${item.name} found in the system's or the Player's Handbook's compendiums.`
      : `No ${item.name} in the Table Automations compendium.`);
  }
  const data = source.toObject();
  delete data._id;
  const old = item.toObject?.() ?? item;
  for (const key of KEEP) {
    const value = getPath(old, key);
    if (value !== undefined && value !== null) setPath(data, key, foundry.utils.deepClone?.(value) ?? structuredClone(value));
  }
  data._stats ??= {};
  data._stats.compendiumSource = source.uuid;
  const [created] = await actor.createEmbeddedDocuments("Item", [data]);
  if (!created) throw new Error(`Could not create ${source.name} on ${actor.name}.`);
  await item.delete();
  return created;
}
