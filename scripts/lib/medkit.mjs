import { MODULE_ID } from "../const.mjs";
import { PACK_ID } from "./conflicts.mjs";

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
