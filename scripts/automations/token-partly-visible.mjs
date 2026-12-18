/**
 * PARTLY VISIBLE TOKENS. Foundry shows a token only when its centre (or a few points
 * close around it) is in sight. A creature whose centre stands just behind the end of a
 * wall vanishes, though a corner of its space is in plain view - and what can't be seen
 * can't be clicked in the target picker (live, 2026-12-18: Therax behind a wall end,
 * three-quarters cover by area, not shown to Brombert at all).
 *
 * This widens the test, for tokens only: when Foundry's own test says no, a 5x5 grid of
 * points over the token's space is tried, each with Foundry's own visibility test (so
 * light, darkvision, detection modes and the Invisible condition still decide). One
 * point in sight shows the token. Hidden tokens, and tokens fully behind walls, stay
 * hidden. It wraps CanvasVisibility#testVisibility; switched off, Foundry's own test runs
 * unchanged. The owner chose this over a picker-only outline: it applies always, for
 * every player.
 */
const GRID = 5;

export default {
  id: "tokenPartlyVisible",
  name: "Partly visible tokens",
  hint: "Show a token when any part of its space is in sight, not only its centre - a creature just behind the end of a wall can still be seen and targeted. Light, darkvision and invisibility still apply.",
  register(ctx) {
    Hooks.once("canvasInit", () => wrapVisibility(ctx));
    Hooks.once("ready", () => wrapVisibility(ctx));
  },
  api: { wrapVisibility, spacePoints }
};

/** Put the wider test around CanvasVisibility#testVisibility, once. */
export function wrapVisibility(ctx) {
  const cls = globalThis.foundry?.canvas?.groups?.CanvasVisibility ?? globalThis.CanvasVisibility
    ?? globalThis.canvas?.visibility?.constructor;
  const proto = cls?.prototype;
  if (!proto || typeof proto.testVisibility !== "function" || proto.testVisibility.taPartly) return false;
  const original = proto.testVisibility;
  const wrapped = function (point, options = {}) {
    const seen = original.call(this, point, options);
    if (seen || !ctx.enabled()) return seen;
    const token = options?.object;
    if (!isToken(token)) return seen;
    try {
      for (const p of spacePoints(token)) {
        if (original.call(this, p, { ...options, tolerance: 0 })) return true;
      }
    } catch (err) {
      console.error("dnd5e-table-automations | Partly visible tokens failed", err);
    }
    return seen;
  };
  wrapped.taPartly = true;
  proto.testVisibility = wrapped;
  return true;
}

function isToken(object) {
  const cls = globalThis.foundry?.canvas?.placeables?.Token ?? globalThis.Token;
  if (typeof cls === "function" && object instanceof cls) return true;
  return object?.document?.documentName === "Token";
}

/** A 5x5 grid of points over the token's space, a little inside its edge. */
export function spacePoints(token) {
  const doc = token.document;
  const size = canvas?.grid?.size ?? canvas?.dimensions?.size;
  if (!doc || !size || !Number.isFinite(doc.x) || !Number.isFinite(doc.y)) return [];
  const w = (doc.width ?? 1) * size, h = (doc.height ?? 1) * size;
  const inset = Math.min(w, h) * 0.05;
  const points = [];
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      if (i === (GRID - 1) / 2 && j === (GRID - 1) / 2) continue;   // the centre: Foundry tried it
      points.push({
        x: doc.x + inset + (w - 2 * inset) * i / (GRID - 1),
        y: doc.y + inset + (h - 2 * inset) * j / (GRID - 1),
        elevation: doc.elevation ?? 0
      });
    }
  }
  return points;
}
