/**
 * RESOURCEFUL (Human, Player's Handbook 2024): "You gain Heroic Inspiration whenever you
 * finish a Long Rest." dnd5e's item only carries a note - "Usage of this feature's
 * activity does not automatically grant Heroic Inspiration" - so nothing happens unless
 * someone remembers it.
 *
 * At dnd5e.preRestCompleted the inspiration goes into the rest's own actor update
 * (result.updateData): one update, written by the client that rests. Same hook and fields on
 * dnd5e 5.x and 6.x (checked against release-5.2.0 and release-6.1.2 actor.mjs).
 * A short rest, or a creature without the feature, is left alone; one that already has
 * Heroic Inspiration keeps it (it is a yes/no, not a count).
 */
import { featureOf } from "../lib/actors.mjs";

const RESOURCEFUL = "resourceful";
const INSPIRATION = "system.attributes.inspiration";

export default {
  id: "humanResourceful",
  name: "Human: Resourceful",
  hint: "A creature with Resourceful gains Heroic Inspiration when it finishes a Long Rest.",
  register(ctx) {
    ctx.on("dnd5e.preRestCompleted", grantInspiration);
  },
  api: { grantInspiration }
};

/**
 * dnd5e.preRestCompleted(actor, result, config). Returns nothing: a handler returning
 * false would cancel the rest.
 */
export function grantInspiration(actor, result, config) {
  const longRest = result?.longRest ?? (result?.type ?? config?.type) === "long";
  if (!longRest || !featureOf(actor, RESOURCEFUL)) return;
  if (actor.system?.attributes?.inspiration === true) return;
  result.updateData ??= {};
  result.updateData[INSPIRATION] = true;
}
