export const MODULE_ID = "dnd5e-table-automations";

/**
 * The HUD this module is played with (module.json requires it). Only ever used as a
 * flag scope: an effect made here says what it takes away under the HUD's own key
 * (`restrictions`, see the HUD's README, "Effects that restrict"), and the HUD greys
 * the slots and closes the pools. No code of the HUD is imported - the flag is the
 * whole contract, so either side can change its insides without breaking the other.
 */
export const HUD_ID = "dnd5e-hud-to-rule-them-all";
