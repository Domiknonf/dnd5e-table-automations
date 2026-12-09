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
 * value - then fires dnd5e.preApplyDamage and writes the hit points. The parts are
 * picked up on the way in and handed over once the hit points have actually gone:
 * at dnd5e.damageActor (fired by the HP update itself) or dnd5e.applyDamage
 * (fired after it), whichever comes first - and only once.
 *
 * BOTH, because of Midi QoL. Verified live (Foundry 14, dnd5e 6, Midi QoL): Midi
 * lets dnd5e calculate - calculateDamage shows ["lightning", 1] - and reach
 * preApplyDamage, then takes over and writes the hit points itself (its
 * "reverse damage" card). dnd5e.applyDamage never fires. The HP update does, and
 * with it dnd5e.damageActor.
 *
 * THE TRAP: calculateDamage is also how the chat card's damage tray PREVIEWS what
 * each selected token would take, every time it renders - without ever applying it.
 * A calculation only counts once dnd5e.preApplyDamage confirms it: the LATEST one for
 * that creature, and only if it is a few seconds old at most. That is always the
 * application's own: dnd5e's applyDamage calculates right before it confirms, and
 * Midi QoL calculates for its workflow right before it does - so any preview has been
 * replaced by then, and one left over from earlier is too old to be picked up.
 *
 * NOT "the same options object, or the same synchronous run", which this asked at
 * first. Seen live under Midi QoL: ONE calculation, then preApplyDamage and
 * applyDamage fired by Midi itself (dnd5e's applyDamage would have calculated a
 * second time) - with options of Midi's own and after an await. Neither test ever
 * held, the lightning was dropped, and nothing happened, without an error.
 *
 * Without Midi QoL, the chat card's Apply button: TODO verify live. Console check:
 *   Hooks.on("dnd5e.calculateDamage", (a, d, o) => console.log("calc", a.name, d.map(x => [x.type, x.value]), o));
 *   Hooks.on("dnd5e.preApplyDamage", (a, n, u, o) => console.log("pre", a.name, n, o));
 * Applying a lightning hit should log "calc" with ["lightning", <value>] and then
 * "pre" for the same creature - as it does under Midi QoL.
 */

const listeners = [];
/** actor.uuid -> { types, at } - the latest calculation per creature. */
const calculated = new Map();
/** How old a calculation may be when its damage is confirmed (see THE TRAP above). */
const CALC_TTL = 5000;
/** actor.uuid -> { types, options, at } - confirmed by preApplyDamage, taken once. */
const confirmed = new Map();
/**
 * How long a confirmation waits for its hit points. Midi QoL builds a chat card
 * between the two (a few hundred ms); the limit only exists so a damage application
 * somebody cancelled cannot hand its types to an HP edit on the sheet a minute later.
 */
const CONFIRM_TTL = 10000;

export function onDamageTaken(listener) {
  if (!listeners.length) {
    Hooks.on("dnd5e.calculateDamage", onCalculate);
    Hooks.on("dnd5e.preApplyDamage", onPreApply);
    Hooks.on("dnd5e.damageActor", onDamaged);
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

function onCalculate(actor, damages) {
  if (!actor?.uuid) return;
  calculated.set(actor.uuid, { types: typesOf(damages), at: Date.now() });
}

function onPreApply(actor, amount, updates, options) {
  if (!actor?.uuid) return;
  const entry = calculated.get(actor.uuid);
  calculated.delete(actor.uuid);
  const fresh = !!entry && Date.now() - entry.at <= CALC_TTL;
  // Always written, empty or not: a damage application another module cancels never
  // reaches the HP update, and what it left here must not be handed to the next one.
  confirmed.set(actor.uuid, { types: fresh ? entry.types : {}, options, at: Date.now() });
}

/** The confirmation for this creature, once: whoever asks second gets nothing. */
function take(actor) {
  const entry = confirmed.get(actor?.uuid);
  if (!entry) return null;
  confirmed.delete(actor.uuid);
  return Date.now() - entry.at <= CONFIRM_TTL ? entry : null;
}

/**
 * The HP update, on every client - but only the one that confirmed the damage holds
 * an entry, so only that one delivers. `changes.total` counts temporary hit points
 * too: a blow they soak is still damage taken.
 */
function onDamaged(actor, changes) {
  const amount = -(Number(changes?.total) || 0);
  if (!(amount > 0)) return;
  const entry = take(actor);
  if (entry) deliver(actor, amount, entry.types, entry.options);
}

function onApplied(actor, amount, options) {
  const entry = take(actor);
  if (entry && amount > 0) deliver(actor, amount, entry.types, options);
}

function deliver(actor, amount, types, options) {
  if (!Object.keys(types).length) return;
  const event = { actor, amount, types, options };
  for (const listener of listeners) listener(event);
}
