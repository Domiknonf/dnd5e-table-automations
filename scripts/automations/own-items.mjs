import { MODULE_ID } from "../const.mjs";
import { esc, header, option, body } from "../lib/choice-dialog.mjs";
import { ownVersions, swapsFor, swapItem } from "../lib/own-items.mjs";

/**
 * USE THIS MODULE'S ITEMS. CPR's Medkit never changes the source of an item: what carries
 * CPR's version stays CPR's, whatever the priorities say (1.5.51, compendiumUtils
 * getAppliedOrPreferredAutomation), so every item had to be switched by hand.
 *
 * Here one list shows, per player character, the items this module has a version of, all
 * ticked, and one button swaps them. It opens by itself for the GM at login when the
 * compendium has something these characters were not asked about yet, from the module's
 * settings for everyone, and from a character sheet's header for that one.
 */

const ID = "ownItems";
const ASKED = "ownItemsAsked";

export default {
  id: ID,
  name: "Use Table Automations items (GM)",
  hint: "Lists the items on player characters that this module has its own version of, and swaps the ticked ones in one step. Asked at the GM's login when there are new ones; also a button here and on character sheets.",

  register(ctx) {
    game.settings.register(MODULE_ID, ASKED, { scope: "world", config: false, type: Object, default: {} });
    const { ApplicationV2 } = foundry.applications?.api ?? {};
    if (ApplicationV2 && game.settings.registerMenu) {
      game.settings.registerMenu(MODULE_ID, "ownItemsMenu", {
        name: "Swap items for all player characters", label: "Show the list", icon: "fa-solid fa-right-left",
        hint: "Items with a version from CPR, Gambit's Premades or a book, replaced by this module's.",
        restricted: true,
        // Foundry wants an application here; the list is a dialog of its own.
        type: class extends ApplicationV2 { async render() { await openSwap(); return this; } }
      });
    }
    ctx.on("getHeaderControlsApplicationV2", (app, controls) => {
      const actor = app?.document ?? app?.actor;
      if (!game.user.isGM || !(actor instanceof Actor) || actor.type !== "character") return;
      if (controls.some(c => c.action === "ta-own-items")) return;
      controls.push({
        action: "ta-own-items", icon: "fa-solid fa-right-left", label: "Use Table Automations items",
        onClick: () => openSwap(actor)
      });
    });
    Hooks.once("ready", ctx.guard(() => askNew()));
  },

  api: {
    /** The list for one character, or for all player characters. */
    open(actor) { return openSwap(actor?.actor ?? actor); }
  }
};

const playerCharacters = () => [...(game.actors ?? [])].filter(a => a.type === "character" && a.hasPlayerOwner);

/** `{actor, rows}` for every character with something to swap. */
async function find(actors) {
  const versions = await ownVersions();
  return actors.map(actor => ({ actor, rows: swapsFor(actor, versions) })).filter(g => g.rows.length);
}

const askedKey = (actor, row) => `${actor.id}_${row.identifier}`;

/** At login: only when something is on the list that was not on an answered one. */
async function askNew() {
  if (!game.user.isActiveGM) return;
  const asked = game.settings.get(MODULE_ID, ASKED) ?? {};
  const groups = await find(playerCharacters());
  if (!groups.some(({ actor, rows }) => rows.some(row => !asked[askedKey(actor, row)]))) return;
  return ask(groups);
}

async function openSwap(actor = null) {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can swap items.");
  const groups = await find(actor ? [actor] : playerCharacters());
  if (!groups.length) {
    return ui.notifications.info(`${actor ? actor.name : "Player characters"}: every item this module has a version of is that version already.`);
  }
  return ask(groups);
}

async function ask(groups) {
  const entries = groups.flatMap(({ actor, rows }) => rows.map(row => ({ ...row, actor, field: `swap-${actor.id}-${row.item.id}` })));
  const sections = groups.map(({ actor }) => `<strong>${esc(actor.name)}</strong>`
    + entries.filter(e => e.actor === actor).map(e => option({
      name: e.field, checked: e.checked, img: e.item.img, title: esc(e.item.name), effect: esc(e.note)
    })).join(""));
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Table Automations: items", icon: "fa-solid fa-right-left" },
    position: { width: 480 },
    content: body(
      header({ title: "Use this module's version of these items?", sub: "Uses spent, preparation and class links stay. Untick what should stay as it is." }),
      [`<div class="ta-scroll">${sections.join("")}</div>`]),
    rejectClose: false,
    buttons: [
      { action: "swap", label: "Swap ticked", icon: "fa-solid fa-right-left", default: true,
        callback: (event, button) => entries.filter(e => button.form?.elements?.[e.field]?.checked).map(e => e.field) },
      { action: "no", label: "Not now", icon: "fa-solid fa-xmark", callback: () => [] }
    ]
  });
  // Closed without an answer: asked again at the next login.
  if (!Array.isArray(picked)) return;
  const asked = { ...(game.settings.get(MODULE_ID, ASKED) ?? {}) };
  for (const e of entries) asked[askedKey(e.actor, e)] = true;
  await game.settings.set(MODULE_ID, ASKED, asked);

  const chosen = entries.filter(e => picked.includes(e.field));
  if (!chosen.length) return;
  let done = 0;
  for (const e of chosen) {
    const { name } = e.item;
    try {
      await swapItem(e);
      done++;
    } catch (err) {
      console.error(`${MODULE_ID} | swapping ${name} of ${e.actor.name} failed`, err);
      ui.notifications.error(`${e.actor.name}, ${name}: ${err.message}`, { permanent: true });
    }
  }
  ui.notifications.info(`${done} of ${chosen.length} items are now this module's version.`);
  return done;
}
