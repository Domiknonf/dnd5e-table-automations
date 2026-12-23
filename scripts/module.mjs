import { MODULE_ID } from "./const.mjs";
import { registerAutomations, automationApi } from "./registry.mjs";
import { registerExpiry } from "./lib/next-turn.mjs";
import AUTOMATIONS from "./automations/index.mjs";
import { registerWithMedkit, noteNewItem, noteExistingItems } from "./lib/medkit.mjs";
import { ensureStyles } from "./lib/choice-dialog.mjs";

/**
 * Entry point. Each automation registers its own switch and its own hooks at init
 * (registry.mjs); what every automation's effects share - ending them at the end of a
 * creature's next turn - is registered once, here, and runs whatever the switches say.
 */
Hooks.once("init", () => {
  registerExpiry();
  registerAutomations(AUTOMATIONS);
});

Hooks.on("preCreateItem", noteNewItem);

Hooks.once("catReady", () => {
  registerWithMedkit();
  // Only now is it known under which name the Medkit lists this module.
  if (game.ready) noteExistingItems();
  else Hooks.once("ready", () => noteExistingItems());
});

Hooks.once("ready", () => {
  ensureStyles();
  if (!game.modules.get("cat")?.active) noteExistingItems();
  // Per automation, by id: api.froghemothShockSusceptibility.apply(actor).
  game.modules.get(MODULE_ID).api = automationApi();
});
