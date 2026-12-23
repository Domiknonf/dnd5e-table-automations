import { MODULE_ID } from "../const.mjs";
import { automationIds } from "../registry.mjs";
import { conflictsOf, premade, premadeSource, replaceItem, premadeActionsOf, giveActions, identifierOf } from "../lib/conflicts.mjs";

/**
 * Character cleanup: find what is left over or clashing on a character, show it, and
 * change only what the GM ticks. Nothing is removed or replaced without that.
 *
 * What it lists:
 * - Clashes with this module (lib/conflicts.mjs): an item whose CPR or Gambit's
 *   automation does what an automation here does too (Repelling Blast pushing twice,
 *   Eldritch Blast firing every beam, the monk's on-hit features asking twice, ...), or
 *   one without the activity the automation fires (Plutonium's Halo of Spores, an
 *   attack). Offered for replacement by this module's compendium version - Wild Shape
 *   by dnd5e's own. Not ticked by default.
 * - Premade actions: CPR's or Gambit's own Dash, Disengage, Dodge... - replaced by the one
 *   "Actions" item (general-actions.mjs). CPR's "Generic Actions", which holds more than
 *   ours, is listed but not ticked.
 * - Duplicates: two features (feat) with the same identifier. The one kept is this
 *   module's compendium version, else the 2024 one, else the first on the sheet.
 *   Two copies of one spell for the same class and the same way of casting (Command
 *   from CPR and from Gambit's) as well - not ticked by default.
 * - Legacy features: a feat whose source says 2014 on a character whose class is
 *   2024. Not ticked by default.
 * - Above the level: a class feature whose prerequisite level is above the class's
 *   level (or the character's level when the class is not on the sheet). Not ticked by
 *   default: a GM may have given it on purpose.
 * - Orphaned effects: an effect on the character whose source item is gone from it, or
 *   one an automation of this module made that no longer exists (renamed or removed),
 *   or a turn-timed one of this module's while no encounter is running.
 *
 * GM only. A "Clean up" button in the header of a character's sheet, or by hand:
 * `game.modules.get("dnd5e-table-automations").api.characterCleanup.open(actor)`.
 */

const ID = "characterCleanup";
const FOCUS = ["monks-focus", "focus-points"];

export default {
  id: ID,
  name: "Character cleanup (GM)",
  hint: "Adds a \"Clean up\" button to character sheets for the GM: lists items whose CPR / Gambit's automation clashes with this module (and offers this module's version), duplicate, legacy 2014 and above-level features and orphaned effects, and changes only what you tick.",

  register(ctx) {
    ctx.on("getHeaderControlsApplicationV2", (app, controls) => {
      const actor = app?.document ?? app?.actor;
      if (!game.user.isGM || !(actor instanceof Actor) || actor.type !== "character") return;
      if (controls.some(c => c.action === "ta-cleanup")) return;
      controls.push({
        action: "ta-cleanup", icon: "fa-solid fa-broom", label: "Clean up",
        onClick: () => openCleanup(actor)
      });
    });
  },

  api: {
    /** The findings, without asking or removing anything. */
    findings(actor) { return findLeftovers(actor?.actor ?? actor); },
    /** The dialog for this character. */
    open(actor) { return openCleanup(actor?.actor ?? actor); }
  }
};

/* -------------------------------------------- */
/*  Finding                                      */
/* -------------------------------------------- */

const rulesOf = (item) => String(item?.system?.source?.rules ?? "");
const isOurs = (item) => !!item?.flags?.[MODULE_ID]?.medkit;

/** Which of several same-identifier features stays. */
function keeper(items) {
  return items.find(isOurs) ?? items.find(i => rulesOf(i) === "2024") ?? items[0];
}

/** Which of two copies of a spell stays: ours, else CPR's, else 2024, else the first. */
function spellKeeper(items) {
  return items.find(isOurs) ?? items.find(i => i.flags?.["chris-premades"]) ?? items.find(i => rulesOf(i) === "2024") ?? items[0];
}

/** How a spell is cast: dnd5e 6.x `method`, 5.x `preparation.mode`. */
const methodOf = (spell) => String(spell.system?.method ?? spell.system?.preparation?.mode ?? "");

/** The level a class feature is measured against. */
function levelFor(actor, item) {
  const total = Number(actor.system?.details?.level) || 0;
  const wanted = String(item.system?.requirements ?? "").toLowerCase();
  const cls = actor.items.find(i => i.type === "class" && wanted.startsWith(i.name.toLowerCase()));
  return cls ? (Number(cls.system?.levels) || 0) : total;
}

/**
 * Everything found, as `{id, kind, action, name, reason, checked, apply()}`. `action`
 * ("Remove" / "Replace") and `apply` are what happens if it is ticked.
 */
export function findLeftovers(actor) {
  const found = [];
  if (!actor) return found;
  const feats = actor.items.filter(i => i.type === "feat");
  const classes = actor.items.filter(i => i.type === "class");
  const modern = classes.some(c => rulesOf(c) === "2024") || feats.some(i => FOCUS.includes(i.identifier));
  const removeItem = (item) => () => item.delete();
  const flagged = new Set();

  // Clashes with this module's automations.
  for (const conflict of conflictsOf(actor)) {
    const item = conflict.item;
    // This module's version is on the sheet already: the clashing copy is a duplicate.
    if (actor.items.some(o => o !== item && isOurs(o) && o.type === item.type && o.identifier === item.identifier)) continue;
    flagged.add(item.id);
    const by = conflict.from === "dnd5e" ? "dnd5e's own version" : "the Table Automations version";
    found.push({
      id: `clash-${item.id}`, kind: conflict.kind, action: "Replace", name: item.name, img: item.img, checked: false,
      reason: `${conflict.reason} Ticked: replaced by ${by}.`,
      apply: () => replaceItem(actor, item, conflict.from, conflict.identifier)
    });
  }

  // CPR's / Gambit's own actions, which the Actions item takes over.
  for (const item of premadeActionsOf(actor)) {
    flagged.add(item.id);
    found.push({
      id: `action-${item.id}`, kind: "Premade action", action: "Replace", name: item.name, img: item.img, checked: true,
      reason: `${premadeSource(item)}'s own version. Ticked: taken over by the one "Actions" item of Table Automations.`,
      apply: () => giveActions(actor, [item])
    });
  }
  for (const item of feats.filter(i => premade(i) && identifierOf(i) === "generic-actions")) {
    flagged.add(item.id);
    found.push({
      id: `action-${item.id}`, kind: "Premade action", action: "Replace", name: item.name, img: item.img, checked: false,
      reason: `${premadeSource(item)}'s own actions in one item. It also has some the "Actions" item of Table Automations lacks. Ticked: replaced by that one.`,
      apply: () => giveActions(actor, [item])
    });
  }

  // Duplicates.
  const byIdentifier = new Map();
  for (const item of feats) {
    const key = item.identifier;
    if (!key) continue;
    if (!byIdentifier.has(key)) byIdentifier.set(key, []);
    byIdentifier.get(key).push(item);
  }
  for (const items of byIdentifier.values()) {
    if (items.length < 2) continue;
    const keep = keeper(items);
    for (const item of items) {
      if (item === keep || flagged.has(item.id)) continue;
      flagged.add(item.id);
      found.push({
        id: `dup-${item.id}`, kind: "Duplicate", action: "Remove", name: item.name, img: item.img, checked: true,
        reason: `Same feature as "${keep.name}"${rulesOf(keep) ? ` (${rulesOf(keep)})` : ""}, which is kept.`,
        apply: removeItem(item)
      });
    }
  }

  // The same spell twice, for the same class and cast the same way. A spell known
  // twice on purpose (a class and a feat, or innate) differs in one of those.
  const spells = new Map();
  for (const item of actor.items.filter(i => i.type === "spell")) {
    const key = [item.identifier, item.system?.sourceClass ?? "", methodOf(item)].join("|");
    if (!item.identifier) continue;
    if (!spells.has(key)) spells.set(key, []);
    spells.get(key).push(item);
  }
  const automation = (item) => isOurs(item) ? "Table Automations" : premade(item) ? premadeSource(item) : "no automation";
  for (const items of spells.values()) {
    if (items.length < 2) continue;
    const keep = spellKeeper(items);
    for (const item of items) {
      if (item === keep || flagged.has(item.id)) continue;
      flagged.add(item.id);
      found.push({
        id: `dup-${item.id}`, kind: "Duplicate spell", action: "Remove", name: item.name, img: item.img, checked: false,
        reason: `The same spell as the "${keep.name}" kept (${automation(keep)}); this copy: ${automation(item)}.`,
        apply: removeItem(item)
      });
    }
  }

  // Legacy 2014 features on a 2024 character.
  if (modern) {
    for (const item of feats) {
      if (flagged.has(item.id)) continue;
      // By the source's rules only. NOT by the "ki" subtype: dnd5e's own 2024 monk
      // features carry it too ("Ki Ability" on Stunning Strike and Hand of Healing),
      // and 0.4.0 offered them all for removal.
      // Nor this module's own Circle of Spores features, which exist in no newer version.
      if (rulesOf(item) !== "2014" || isOurs(item)) continue;
      flagged.add(item.id);
      found.push({
        id: `old-${item.id}`, kind: "Legacy (2014)", action: "Remove", name: item.name, img: item.img, checked: false,
        reason: "Its source is the 2014 rules; this character's class is 2024.",
        apply: removeItem(item)
      });
    }
  }

  // Above the level.
  for (const item of feats) {
    if (flagged.has(item.id) || item.system?.type?.value !== "class") continue;
    const needed = Number(item.system?.prerequisites?.level) || 0;
    const level = levelFor(actor, item);
    if (!needed || needed <= level) continue;
    found.push({
      id: `lvl-${item.id}`, kind: "Above level", action: "Remove", name: item.name, img: item.img, checked: false,
      reason: `Needs level ${needed}; ${item.system?.requirements || "the character"} is level ${level}.`,
      apply: removeItem(item)
    });
  }

  // Orphaned effects.
  const known = automationIds();
  for (const effect of actor.effects ?? []) {
    const ours = effect.flags?.[MODULE_ID] ?? {};
    let reason = null;
    if (ours.automation && !known.has(ours.automation)) {
      reason = `Made by an automation that no longer exists ("${ours.automation}").`;
    } else if (ours.expiry && !game.combat?.started) {
      reason = "Meant to end with a turn, but no encounter is running.";
    } else if (effect.origin?.startsWith(`${actor.uuid}.Item.`)) {
      const itemId = effect.origin.slice(actor.uuid.length + 6).split(".")[0];
      if (!actor.items.has(itemId)) reason = "Its source item is no longer on the character.";
    }
    if (!reason) continue;
    found.push({
      id: `fx-${effect.id}`, kind: "Orphaned effect", action: "Remove", name: effect.name, img: effect.img, checked: true,
      reason, apply: () => effect.delete()
    });
  }
  return found;
}

/* -------------------------------------------- */
/*  Asking                                       */
/* -------------------------------------------- */

async function openCleanup(actor) {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can clean up a character.");
  if (!actor) return ui.notifications.warn("Select a character first.");
  const found = findLeftovers(actor);
  if (!found.length) return ui.notifications.info(`${actor.name}: nothing left over, nothing clashing.`);
  const esc = (t) => (foundry.utils.escapeHTML ?? Handlebars.escapeExpression)(String(t ?? ""));
  const rows = found.map(f => `
    <label style="display:flex;gap:.6em;align-items:flex-start;margin:.35em 0">
      <input type="checkbox" name="${esc(f.id)}" ${f.checked ? "checked" : ""}>
      ${f.img ? `<img src="${esc(f.img)}" width="28" height="28" style="border:none;flex:none">` : ""}
      <span><strong>${esc(f.action)}: ${esc(f.name)}</strong> <em>(${esc(f.kind)})</em><br>
      <span style="opacity:.8">${esc(f.reason)}</span></span>
    </label>`).join("");
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: `Clean up: ${actor.name}`, icon: "fa-solid fa-broom" },
    position: { width: 520 },
    content: `<p>Found on ${esc(actor.name)}. Ticked entries are removed or replaced as they say; nothing else changes.</p>${rows}`,
    rejectClose: false,
    buttons: [
      {
        action: "apply", label: "Apply ticked", icon: "fa-solid fa-check",
        callback: (event, button) => found.filter(f => button.form?.elements?.[f.id]?.checked).map(f => f.id)
      },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", default: true }
    ]
  });
  if (!Array.isArray(picked) || !picked.length) return;
  let done = 0;
  for (const f of found.filter(x => picked.includes(x.id))) {
    try {
      await f.apply();
      done++;
    } catch (err) {
      console.error(`${MODULE_ID} | cleanup could not ${f.action.toLowerCase()} ${f.name}`, err);
      ui.notifications.error(`${f.action} ${f.name}: ${err.message}`, { permanent: true });
    }
  }
  ui.notifications.info(`${actor.name}: ${done} of ${picked.length} done.`);
}
