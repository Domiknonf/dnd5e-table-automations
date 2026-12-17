import { MODULE_ID } from "./const.mjs";

/**
 * THE SHAPE OF AN AUTOMATION. One file in scripts/automations/, default export:
 *
 *   export default {
 *     id: "froghemothShockSusceptibility",   // unique, camelCase: the setting's key
 *     name: "Froghemoth: Shock Susceptibility",
 *     hint: "What it does, in a sentence or two.",
 *     default: true,                          // optional: on unless it says otherwise
 *     register(ctx) { ... },                  // once, at init
 *     api: { ... }                            // optional: game.modules.get(...).api[id]
 *   };
 *
 * Every automation gets its own world setting, an on/off switch in the module
 * settings. It is read when something fires, never cached, so flipping it needs no
 * reload - which is why register() hands out hooks through `ctx` rather than letting
 * an automation call Hooks.on itself:
 *
 *   ctx.on(hook, fn)   Hooks.on, but fn only runs while the switch is on, and an
 *                      error in it is logged under the automation's name instead of
 *                      breaking whatever fired the hook.
 *   ctx.guard(fn)      The same wrapper, for a listener handed to a helper from lib/
 *                      (onDamageTaken) rather than to Hooks.on.
 *   ctx.enabled()      Whether the switch is on right now.
 *
 * Name and hint are plain English text rather than i18n keys: Foundry localizes a
 * setting's name and hint, and a string that is not a key comes back as itself. That
 * keeps an automation to one file - the point of a module things get thrown into.
 */

const registered = new Map();

export function registerAutomations(list) {
  for (const automation of list ?? []) {
    const id = automation?.id;
    if (!id || typeof automation.register !== "function") {
      console.error(`${MODULE_ID} | an automation without an id or register() was skipped`, automation);
      continue;
    }
    if (registered.has(id)) {
      console.error(`${MODULE_ID} | two automations share the id "${id}" - the second was skipped`);
      continue;
    }
    game.settings.register(MODULE_ID, id, {
      name: automation.name ?? id,
      hint: automation.hint ?? "",
      scope: "world",
      config: true,
      type: Boolean,
      default: automation.default ?? true,
      requiresReload: false
    });
    registered.set(id, automation);
    try {
      automation.register(contextFor(automation));
    } catch (err) {
      console.error(`${MODULE_ID} | ${automation.name ?? id}: register() failed`, err);
    }
  }
}

/** The ids of every automation registered - what an effect's `automation` flag may name. */
export function automationIds() {
  return new Set(registered.keys());
}

/** Every automation's own api, by id - for macros and the console. */
export function automationApi() {
  const api = {};
  for (const [id, automation] of registered) {
    if (automation.api) api[id] = automation.api;
  }
  return api;
}

function contextFor(automation) {
  const label = automation.name ?? automation.id;
  const enabled = () => game.settings.get(MODULE_ID, automation.id) === true;
  const fail = (err) => console.error(`${MODULE_ID} | ${label} failed`, err);

  /**
   * A synchronous return value is passed through, so a listener on a Hooks.call hook
   * (dnd5e.pre...) can still cancel with `false`. A promise is passed through too, with
   * its rejection caught here: Midi QoL awaits what its hooks return.
   */
  const guard = (fn) => (...args) => {
    if (!enabled()) return;
    try {
      const result = fn(...args);
      // Handed back, with its rejection caught: Midi QoL AWAITS its hooks
      // (midi-qol.AttackRollComplete), and a listener that asks the player must hold
      // the workflow until the answer is in. Hooks.call ignores a promise anyway.
      if (result instanceof Promise) return result.catch(fail);
      return result;
    } catch (err) {
      fail(err);
    }
  };

  return {
    id: automation.id,
    enabled,
    guard,
    on: (hook, fn) => Hooks.on(hook, guard(fn))
  };
}
