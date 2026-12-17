import { MODULE_ID } from "../const.mjs";
import { automationIds } from "../registry.mjs";

/**
 * Character cleanup: find what is left over on a character, show it, and remove only
 * what the GM ticks. Nothing is removed without that.
 *
 * What counts as left over:
 * - Duplicates: two features (feat) with the same identifier. The one kept is this
 *   module's compendium version, else the 2024 one, else the first on the sheet.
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
  hint: "Adds a \"Clean up\" button to character sheets for the GM: lists duplicate, legacy 2014, above-level features and orphaned effects, and removes only what you tick.",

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

/** The level a class feature is measured against. */
function levelFor(actor, item) {
  const total = Number(actor.system?.details?.level) || 0;
  const wanted = String(item.system?.requirements ?? "").toLowerCase();
  const cls = actor.items.find(i => i.type === "class" && wanted.startsWith(i.name.toLowerCase()));
  return cls ? (Number(cls.system?.levels) || 0) : total;
}

/**
 * Everything left over, as `{id, kind, name, reason, checked, remove()}`. `remove` is
 * what happens if it stays ticked.
 */
export function findLeftovers(actor) {
  const found = [];
  if (!actor) return found;
  const feats = actor.items.filter(i => i.type === "feat");
  const classes = actor.items.filter(i => i.type === "class");
  const modern = classes.some(c => rulesOf(c) === "2024") || feats.some(i => FOCUS.includes(i.identifier));
  const removeItem = (item) => () => item.delete();
  const flagged = new Set();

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
      if (item === keep) continue;
      flagged.add(item.id);
      found.push({
        id: `dup-${item.id}`, kind: "Duplicate", name: item.name, img: item.img, checked: true,
        reason: `Same feature as "${keep.name}"${rulesOf(keep) ? ` (${rulesOf(keep)})` : ""}, which is kept.`,
        remove: removeItem(item)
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
      if (rulesOf(item) !== "2014") continue;
      flagged.add(item.id);
      found.push({
        id: `old-${item.id}`, kind: "Legacy (2014)", name: item.name, img: item.img, checked: false,
        reason: "Its source is the 2014 rules; this character's class is 2024.",
        remove: removeItem(item)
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
      id: `lvl-${item.id}`, kind: "Above level", name: item.name, img: item.img, checked: false,
      reason: `Needs level ${needed}; ${item.system?.requirements || "the character"} is level ${level}.`,
      remove: removeItem(item)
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
      id: `fx-${effect.id}`, kind: "Orphaned effect", name: effect.name, img: effect.img, checked: true,
      reason, remove: () => effect.delete()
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
  if (!found.length) return ui.notifications.info(`${actor.name}: nothing left over.`);
  const esc = (t) => (foundry.utils.escapeHTML ?? Handlebars.escapeExpression)(String(t ?? ""));
  const rows = found.map(f => `
    <label style="display:flex;gap:.6em;align-items:flex-start;margin:.35em 0">
      <input type="checkbox" name="${esc(f.id)}" ${f.checked ? "checked" : ""}>
      ${f.img ? `<img src="${esc(f.img)}" width="28" height="28" style="border:none;flex:none">` : ""}
      <span><strong>${esc(f.name)}</strong> <em>(${esc(f.kind)})</em><br>
      <span style="opacity:.8">${esc(f.reason)}</span></span>
    </label>`).join("");
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: `Clean up: ${actor.name}`, icon: "fa-solid fa-broom" },
    position: { width: 520 },
    content: `<p>Leftovers found on ${esc(actor.name)}. Ticked entries are removed; nothing else changes.</p>${rows}`,
    rejectClose: false,
    buttons: [
      {
        action: "remove", label: "Remove ticked", icon: "fa-solid fa-trash",
        callback: (event, button) => found.filter(f => button.form?.elements?.[f.id]?.checked).map(f => f.id)
      },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", default: true }
    ]
  });
  if (!Array.isArray(picked) || !picked.length) return;
  let removed = 0;
  for (const f of found.filter(x => picked.includes(x.id))) {
    try {
      await f.remove();
      removed++;
    } catch (err) {
      console.error(`${MODULE_ID} | cleanup could not remove ${f.name}`, err);
    }
  }
  ui.notifications.info(`${actor.name}: removed ${removed} of ${picked.length}.`);
}
