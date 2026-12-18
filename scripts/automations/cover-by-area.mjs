/**
 * COVER BY AREA (Player's Handbook 2024): "A target has Half Cover if at least half of
 * it is blocked by an obstacle", Three-Quarters Cover "if about three-quarters of it is
 * blocked". Simple Cover 5e decides cover with the DMG's corner rule instead: from the
 * attacker's best corner, four lines to the four corners of the target's space; three
 * or more blocked lines make Three-Quarters, one or two Half - however little of the
 * token is left to see (live: Brombert mostly behind a diagonal wall got Half).
 *
 * This counts how much of the target's space walls hide: a 5x5 grid of points over its
 * space, seen from the attacker's centre - where Foundry draws vision and shadows from,
 * so what the table sees is what counts (the owner's choice, 2026-12-18).
 * At least half of the points hidden makes Half Cover, at least three-quarters makes
 * Three-Quarters. Walls only: creatures still give Half Cover through Simple Cover. Total
 * cover from Simple Cover's line-of-sight check is lowered when part of the target's space
 * is still in sight from the attacker's centre.
 *
 * It wraps Simple Cover's api.getCover - what Midi QoL calls for every attack under
 * "Calculate Cover: Simple Cover" (and what the HUD's target picker shows through
 * Midi) - and otherwise only ever raises the result. When a rule already took the cover away
 * (Simple Cover reports less with the activity than without it), or the attacker
 * ignores cover by a rule this file knows (Sharpshooter, Spell Sniper, the ignore-cover
 * flags and item property, Wand of the War Mage for Half), the area result is dropped
 * the same way. Simple Cover's own hover badge on the token still uses corners.
 */
const SC = "simplecover5e";
const ORDER = { none: 0, half: 1, threeQuarters: 2, total: 3 };
const BONUS = { none: 0, half: 2, threeQuarters: 5 };
const GRID = 5;

export default {
  id: "coverByArea",
  name: "Cover by area (PHB 2024)",
  hint: "With Simple Cover 5e: cover follows how much of the target walls hide (half or more: Half Cover, three-quarters or more: Three-Quarters) instead of the corner count. Raises Simple Cover's result, and lowers total cover to the area result when part of the target is still in sight.",
  register(ctx) {
    Hooks.once("ready", () => wrapSimpleCover(ctx));
  },
  api: { areaCover, hiddenShare, wrapSimpleCover, ignoredBy }
};

/** Put the area check around Simple Cover's getCover, once. */
export function wrapSimpleCover(ctx) {
  const mod = game.modules.get(SC);
  const api = mod?.active ? mod.api : null;
  if (!api || typeof api.getCover !== "function" || api.getCover.taArea) return false;
  const original = api.getCover;
  const wrapped = function (options = {}) {
    const result = original.call(this, options);
    if (!ctx.enabled()) return result;
    try {
      return raise(result, options, (o) => original.call(this, o));
    } catch (err) {
      console.error("dnd5e-table-automations | Cover by area failed", err);
      return result;
    }
  };
  wrapped.taArea = true;
  api.getCover = wrapped;
  return true;
}

function raise(result, options, getCover) {
  if (!result) return result;
  const { attacker, target, activity } = options;
  if (result.cover === "total" || result.bonus == null) {
    // Simple Cover calls it total when the few points around the target's centre are out
    // of sight. If part of its space can still be seen from the attacker's centre, it is
    // not total cover (live: Therax 92 % hidden, a corner in view, Simple Cover: total).
    // Midi's "walls block range" asks this same function, so the attack goes ahead.
    const share = hiddenShare(attacker, target);
    if (share === null || share >= 1) return result;
    const area = share >= 0.75 ? "threeQuarters" : share >= 0.5 ? "half" : "none";
    if (area === "none" || (activity && ignoredBy(activity, area))) return { ...result, cover: "none", bonus: 0 };
    return { ...result, cover: area, bonus: BONUS[area] };
  }
  if (activity) {
    const plain = getCover({ ...options, activity: null, debug: false });
    if (plain && plain.cover !== result.cover) return result;   // a rule changed it
  }
  const area = areaCover(attacker, target);
  if ((ORDER[area] ?? 0) <= (ORDER[result.cover] ?? 0)) return result;
  if (activity && ignoredBy(activity, area)) return result;
  return { ...result, cover: area, bonus: BONUS[area] };
}

/** "none", "half" or "threeQuarters" from the share of the target's space walls hide. */
export function areaCover(attacker, target) {
  const share = hiddenShare(attacker, target);
  if (share === null || share >= 1) return "none";   // fully hidden: line of sight decides
  if (share >= 0.75) return "threeQuarters";
  if (share >= 0.5) return "half";
  return "none";
}

/**
 * The share (0..1) of sample points on the target's space that walls hide from the
 * attacker's centre, or null when the two can't be measured (no canvas, a template
 * origin without a token shape is measured from its centre).
 */
export function hiddenShare(attacker, target) {
  // Called on the backend class: testCollision is static and uses `this` (Foundry 13
  // threw "this is not a constructor" when it was called loose - live, 0.15.0).
  const backend = CONFIG.Canvas?.polygonBackends?.sight;
  const box = rect(target);
  const from = rect(attacker) ?? point(attacker);
  if (typeof backend?.testCollision !== "function" || !box || !from) return null;
  const samples = [];
  const inset = Math.min(box.width, box.height) * 0.05;
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      samples.push({
        x: box.x + inset + (box.width - 2 * inset) * i / (GRID - 1),
        y: box.y + inset + (box.height - 2 * inset) * j / (GRID - 1)
      });
    }
  }
  const o = from.width === undefined ? from : { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  let hidden = 0;
  for (const p of samples) {
    if (backend.testCollision(o, p, { type: "sight", mode: "any" })) hidden += 1;
  }
  return hidden / samples.length;
}

/** A token's space in canvas pixels (Token or TokenDocument). */
function rect(t) {
  const doc = t?.document ?? t;
  const size = canvas?.grid?.size ?? canvas?.dimensions?.size;
  if (!doc || !Number.isFinite(doc.x) || !Number.isFinite(doc.y) || !size) return null;
  if (!Number.isFinite(doc.width) || !Number.isFinite(doc.height)) return null;
  return { x: doc.x, y: doc.y, width: doc.width * size, height: doc.height * size };
}

/** A bare position (Midi's template origin). */
function point(a) {
  const c = a?.center ?? a?.getCenterPoint?.();
  return c && Number.isFinite(c.x) && Number.isFinite(c.y) ? { x: c.x, y: c.y } : null;
}

/**
 * Whether the attacker ignores this cover by a rule Simple Cover applies: its flags
 * (ignoreAllCover, ignoreThreeQuartersCover, ignoreHalfCover), Sharpshooter on ranged
 * weapon attacks, Spell Sniper on ranged spell attacks, an item with the ignoreCover
 * property, Wand of the War Mage (equipped, attuned) against Half Cover on spell attacks.
 */
export function ignoredBy(activity, cover) {
  const actor = activity?.actor;
  const isAttack = activity?.type === "attack", isSave = activity?.type === "save";
  if (!isAttack && !isSave) return false;
  const kind = isSave ? "save" : "attack";
  const flags = actor?.flags?.[SC] ?? {};
  const on = (f) => !!(f?.all || f?.[kind] || (isAttack && f === true));
  if (on(flags.ignoreAllCover)) return true;
  if (on(flags.ignoreThreeQuartersCover)) return true;
  if (cover === "half" && on(flags.ignoreHalfCover)) return true;
  if (activity.item?.system?.properties?.has?.("ignoreCover")) return true;
  if (!isAttack) return false;
  const has = (id, name) => actor?.items?.some?.(i => i.system?.identifier === id || i.name === name);
  const type = activity.actionType;
  if (type === "rwak" && has("sharpshooter", "Sharpshooter")) return true;
  if (type === "rsak" && has("spell-sniper", "Spell Sniper")) return true;
  if (cover === "half" && (type === "rsak" || type === "msak")) {
    const wand = actor?.items?.find?.(i => /wand of the war mage/i.test(i.name ?? ""));
    if (wand?.system?.equipped && wand?.system?.attuned) return true;
  }
  return false;
}
