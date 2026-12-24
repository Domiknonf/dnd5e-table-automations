/**
 * The rules of the two shrine puzzles where not everyone knows the same, without any
 * Foundry in them.
 */

const next = (state, event) => ({ n: (state.event?.n ?? 0) + 1, ...event });

/* -------------------------------------------- */
/*  Treasure (Nangnang)                          */
/* -------------------------------------------- */

/**
 * The shared state holds only what everybody can see: `lit`, the light in the door. Who
 * carries what is the secret, `{ [creature id]: { name, user, pieces } }`, `user` being who
 * plays it. `gone` is what lies there no more: every treasure is there once, and first come,
 * first served. An event that comes of it names nobody, and when the light does not change
 * there is no event at all.
 */
export const freshTreasure = () => ({ lit: false, gone: [] });
export const treasureFits = (def, state) => typeof state.lit === "boolean" && Array.isArray(state.gone);

/** What a user may know: what their own creatures have, or as a GM everyone's. */
export const treasureView = (bags, { id, isGM }) =>
  (isGM ? bags : Object.fromEntries(Object.entries(bags).filter(([, bag]) => bag.user === id)));

export const carriers = (bags) => Object.keys(bags).filter(id => bags[id].pieces.length);

/**
 * `who` is the creature that acts, `{ id, name }`. `{ piece, slot: "bag" }` pockets a treasure,
 * `{ piece, slot: null }` puts it back, `{ empty: creature id }` puts back all it has, and
 * `{ door: true }` is it stepping up to the door. `{ keep: [ids] }` is the GM's new choice of
 * treasure: whatever is not in it leaves the bags. Returns `{ state, secret }`, each only if it
 * changes, or null.
 */
export function applyTreasureMove(state, def, { piece, slot = null, empty = null, door = false, keep = null, who, user = "" }, bags) {
  if (keep) {
    return lay(state, Object.fromEntries(Object.entries(bags).map(([id, bag]) => [id, { ...bag, pieces: bag.pieces.filter(p => keep.includes(p)) }])));
  }
  if (!who?.id && !empty) return null;
  if (door) {
    if (state.solved) return null;
    const [only, ...others] = carriers(bags);
    const solved = only === who.id && !others.length;
    return { state: { ...state, solved, event: next(state, { kind: solved ? "solved" : "shut", by: who.name }) } };
  }
  const secret = { ...bags };
  if (empty) {
    if (!bags[empty]?.pieces.length) return null;
    secret[empty] = { ...bags[empty], pieces: [] };
  } else {
    const has = bags[who.id]?.pieces ?? [];
    if (!def.pieces.some(p => p.id === piece) || has.includes(piece) === (slot === "bag")) return null;
    if (slot === "bag" && state.gone.includes(piece)) return null;       // somebody was faster
    secret[who.id] = { name: who.name, user, pieces: slot === "bag" ? [...has, piece] : has.filter(id => id !== piece) };
  }
  return lay(state, secret);
}

/** The state that goes with these bags. `gone` is sorted, so that it does not tell what went together. */
function lay(state, secret) {
  const lit = state.solved ? state.lit : carriers(secret).length === 1;   // the door is open: it stays as it is
  const gone = Object.values(secret).flatMap(bag => bag.pieces).sort();
  const event = lit === state.lit ? state.event : next(state, { kind: lit ? "lit" : "dark" });
  return { secret, state: { ...state, lit, gone, event } };
}

/* -------------------------------------------- */
/*  Masks (Wongo)                                */
/* -------------------------------------------- */

/**
 * `last` is the last mask each creature has looked through, `{ [creature id]: { name, mask } }`
 * (for the curse). What one sees there is drawn on their own screen only and never put in here.
 * `phase`: "statue", then with the water in the right place "cube", then perhaps "children"
 * (the su-monsters have come), and `solved` once somebody has taken the cube. `translated` are the
 * places whose inscription Orvex has read out: they show it in German (masks by id, and "statue").
 */
export const LIMBS = { rightHand: "right hand", leftHand: "left hand", rightFoot: "right foot", leftFoot: "left foot" };

export const freshMasks = (def, old) =>
  ({ last: {}, phase: "statue", steam: 0, pourer: null, cursed: false, translated: old?.translated ?? [] });
export const masksFit = (def, state) => typeof state.phase === "string" && !!state.last;
/** Is the cube on the statue's head? */
export const cubeThere = (state) => state.phase !== "statue" && !state.solved;
/** Which pictures of a room show, one over the other. A state from before 0.35.0 has no `translated`. */
export const maskLooks = (state, room) =>
  ["base", ...(state.translated?.includes(room) ? ["german"] : []), ...(cubeThere(state) ? ["cube"] : [])];
/** Can this spot be used now? */
export const maskSpot = (state, spot) => (spot.pour ? state.phase === "statue" && !state.solved : spot.take ? cubeThere(state) : true);

/**
 * `{ look: mask id, who }` is a creature looking through a mask, `{ piece: "water", slot: limb }`
 * pours, `{ take: true }` takes the cube. `d3` rolls the mephits. Null for a move that does
 * nothing.
 */
export function applyMaskMove(state, def, { look, who, piece, slot, take = false, user = "", by = "" }, d3 = () => Math.ceil(Math.random() * 3)) {
  if (state.solved || !user) return null;
  if (look) {
    if (!who?.id || state.last[who.id]?.mask === look || !def.pieces.some(p => p.id === look)) return null;
    return { ...state, last: { ...state.last, [who.id]: { name: who.name, mask: look } } };
  }
  if (take) {
    if (state.phase === "statue") return null;
    const cursed = state.phase === "cube";
    return { ...state, solved: true, cursed, event: next(state, { kind: cursed ? "cursed" : "solved", by }) };
  }
  if (piece !== "water" || !(slot in LIMBS) || state.phase !== "statue") return null;
  if (slot === def.rule.right) return { ...state, phase: "cube", pourer: user, event: next(state, { kind: "cube", slot, by }) };
  const count = Math.min(d3(), def.rule.steam - state.steam);
  return { ...state, steam: state.steam + count, event: next(state, { kind: "steam", slot, by, count }) };
}

/* -------------------------------------------- */
/*  Scene regions                                */
/* -------------------------------------------- */

/**
 * On whose screen something opens when a token steps into a region: the player who moved it.
 * If the GM moved it, the player it belongs to, if they are there, or else the GM. `actor`
 * is the token's; without a region (a macro from the hotbar) it is whoever ran it.
 */
export function audience({ mover, actor, users, self }) {
  if (!mover) return self;
  if (!mover.isGM) return mover;
  const players = users.filter(u => u.active && !u.isGM);
  return players.find(u => actor && u.character?.id === actor.id)
    ?? players.find(u => actor?.testUserPermission?.(u, "OWNER")) ?? mover;
}
