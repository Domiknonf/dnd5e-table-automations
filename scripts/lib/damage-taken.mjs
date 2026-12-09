/**
 * "If the creature takes X damage" - for every automation that asks it (Shock
 * Susceptibility today; a troll's Regeneration or a golem's Absorption would ask
 * the same). One set of dnd5e hooks, however many listeners.
 *
 * A listener gets, once per application of damage, after the hit points are written:
 *
 *   { actor, amount, types, options }
 *
 * - `types` is { lightning: 7, piercing: 4, ... }: what each damage type came to
 *   AFTER immunity, resistance and vulnerability - what the creature actually took.
 *   A type it is immune to is not in it at all.
 * - `amount` is dnd5e's total, temporary hit points included (a creature whose
 *   temporary hit points soak the blow has still taken the damage).
 * - `options` is what the damage was applied with (Midi QoL's `options.midi` and so on).
 *
 * Listeners run on the client that applied the damage - the GM's under Midi QoL and
 * for the chat card's Apply button on a monster, the owner's otherwise. Whoever that
 * is may write to the creature: dnd5e has just done so on that very client.
 *
 * HOW: Actor5e#applyDamage(damages, options) calls calculateDamage(damages, options)
 * - whose hook, dnd5e.calculateDamage, sees every part with its type and its final
 * value - then fires dnd5e.preApplyDamage, writes the hit points, and fires
 * dnd5e.applyDamage, which only knows the total. The parts are picked up on the way
 * in and handed over on the way out.
 *
 * THE TRAP: calculateDamage is also how the chat card's damage tray PREVIEWS what
 * each selected token would take, every time it renders - without ever applying it.
 * A calculation only counts once dnd5e.preApplyDamage confirms it, and only if it is
 * the one that preApplyDamage belongs to: the same options object, or computed in the
 * same synchronous run (applyDamage reaches preApplyDamage before its first await).
 * A preview is neither.
 *
 * TODO verify live, without and with Midi QoL. Console check, on the GM's client:
 *   Hooks.on("dnd5e.calculateDamage", (a, d, o) => console.log("calc", a.name, d.map(x => [x.type, x.value]), o));
 *   Hooks.on("dnd5e.preApplyDamage", (a, n, u, o) => console.log("pre", a.name, n, o));
 * Applying a lightning hit should log "calc" with ["lightning", <value>] and then
 * "pre" for the same creature. If Midi QoL hands applyDamage a bare number instead of
 * typed parts, "calc" shows [undefined, <value>] - then nothing here can see the type,
 * and Midi's own damage list has to be read instead.
 */

const listeners = [];
/** actor.uuid -> { options, types, sameRun } - the latest calculation per creature. */
const calculated = new Map();
/** actor.uuid -> types - confirmed by preApplyDamage, delivered by applyDamage. */
const confirmed = new Map();

export function onDamageTaken(listener) {
  if (!listeners.length) {
    Hooks.on("dnd5e.calculateDamage", onCalculate);
    Hooks.on("dnd5e.preApplyDamage", onPreApply);
    Hooks.on("dnd5e.applyDamage", onApplied);
  }
  listeners.push(listener);
}

/**
 * Only what hurts: healing and temporary hit points come out of calculateDamage as
 * negative values, a type the creature is immune to as 0.
 */
function typesOf(damages) {
  const types = {};
  for (const part of Array.isArray(damages) ? damages : []) {
    const value = Number(part?.value) || 0;
    if (!part?.type || value <= 0) continue;
    if (part.type === "healing" || part.type === "temphp") continue;
    types[part.type] = (types[part.type] ?? 0) + value;
  }
  return types;
}

function onCalculate(actor, damages, options) {
  if (!actor?.uuid) return;
  const entry = { options, types: typesOf(damages), sameRun: true };
  calculated.set(actor.uuid, entry);
  // Anything that runs after this microtask is no longer the same synchronous run.
  queueMicrotask(() => { entry.sameRun = false; });
}

function onPreApply(actor, amount, updates, options) {
  if (!actor?.uuid) return;
  const entry = calculated.get(actor.uuid);
  calculated.delete(actor.uuid);
  const belongs = !!entry && (entry.options === options || entry.sameRun);
  // Always written, empty or not: a damage application another module cancels never
  // reaches onApplied, and what it left here must not be handed to the next one.
  confirmed.set(actor.uuid, belongs ? entry.types : {});
}

function onApplied(actor, amount, options) {
  const types = confirmed.get(actor?.uuid);
  if (!types) return;
  confirmed.delete(actor.uuid);
  if (!(amount > 0) || !Object.keys(types).length) return;
  const event = { actor, amount, types, options };
  for (const listener of listeners) listener(event);
}
