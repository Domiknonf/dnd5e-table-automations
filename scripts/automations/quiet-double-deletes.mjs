import { MODULE_ID } from "../const.mjs";

/**
 * No "ActiveEffect ... does not exist!" errors.
 *
 * Several modules end the same effect at once: Times Up ends an expired effect, dnd5e
 * then deletes the effects that hang on it (the plain Invisible condition under
 * Invisibility, the riders of a concentration), and Times Up or Midi QoL delete those
 * same riders a moment later because they expired too. The second delete reaches the
 * server after the first and Foundry shows the red error (live, 2026-12-20, the quasit's
 * Invisibility and elsewhere). Nothing is wrong, the effect is gone either way.
 *
 * The fix sits where every effect delete passes, on this client: the static
 * deleteDocuments of the ActiveEffect class in use (Midi's or dnd5e's), wrapped at
 * `ready` after the other modules set theirs. Before the request goes out, it leaves out
 * effects that this client no longer has, and effects that a delete still underway on
 * this client is already removing. If nothing is left, nothing is sent.
 *
 * What it cannot catch: two different clients deleting the same effect in the same
 * instant (a player and the GM). That is rare; it still shows the error.
 */

const ID = "quietDoubleDeletes";
const MARK = "taQuietDeletes";

export default {
  id: ID,
  name: "Quiet double deletes of effects",
  hint: "When two modules end the same effect at once (Times Up, dnd5e's concentration riders, Midi QoL), only the first delete is sent. Stops the red 'ActiveEffect ... does not exist!' errors.",

  register(ctx) {
    Hooks.once("ready", () => wrapDeletes(ctx));
  },

  api: { wrapDeletes }
};

/** parent uuid + effect id, for deletes this client has sent and not heard back on. */
const underway = new Set();

export function wrapDeletes(ctx) {
  const cls = CONFIG.ActiveEffect?.documentClass;
  const original = cls?.deleteDocuments;
  if (typeof original !== "function" || original[MARK]) return;
  const wrapped = async function (ids = [], operation = {}) {
    const parent = operation?.parent;
    const collection = parent?.effects;
    if (!ctx.enabled() || !Array.isArray(ids) || !collection || operation.pack || operation.deleteAll) {
      return original.call(this, ids, operation);
    }
    const key = (id) => `${parent.uuid}.${id}`;
    const keep = [...new Set(ids)].filter(id => (collection.has?.(id) ?? true) && !underway.has(key(id)));
    if (keep.length < ids.length) {
      console.debug(`${MODULE_ID} | ${parent.name}: skipped deleting effects already gone`, ids.filter(id => !keep.includes(id)));
    }
    if (!keep.length) return [];
    keep.forEach(id => underway.add(key(id)));
    try {
      return await original.call(this, keep, operation);
    } finally {
      keep.forEach(id => underway.delete(key(id)));
    }
  };
  wrapped[MARK] = true;
  cls.deleteDocuments = wrapped;
}
