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
 * carries what is the secret, `{ [user id]: [piece ids] }`. An event that comes of it names
 * nobody, and when the light does not change there is no event at all.
 */
export const freshTreasure = () => ({ lit: false });
export const treasureFits = (def, state) => typeof state.lit === "boolean";

/** What a user may know: their own bag, or as a GM everyone's. */
export const treasureView = (bags, { id, isGM }) => (isGM ? bags : { [id]: bags[id] ?? [] });

export const carriers = (bags) => Object.keys(bags).filter(id => bags[id].length);

/**
 * `{ piece, slot: "bag" }` pockets a treasure, `{ piece, slot: null }` puts it back,
 * `{ empty: user id }` puts back all someone has, and `{ door: true }` is a user stepping up
 * to the door. Returns `{ state, secret }`, each only if it changes, or null.
 */
export function applyTreasureMove(state, def, { piece, slot = null, empty = null, door = false, user = "", by = "" }, bags) {
  if (state.solved || !user) return null;
  if (door) {
    const [only, ...others] = carriers(bags);
    const solved = only === user && !others.length;
    return { state: { ...state, solved, event: next(state, { kind: solved ? "solved" : "shut", by }) } };
  }
  const secret = { ...bags };
  if (empty) {
    if (!bags[empty]?.length) return null;
    secret[empty] = [];
  } else {
    const bag = bags[user] ?? [];
    if (!def.pieces.some(p => p.id === piece) || bag.includes(piece) === (slot === "bag")) return null;
    secret[user] = slot === "bag" ? [...bag, piece] : bag.filter(id => id !== piece);
  }
  const lit = carriers(secret).length === 1;
  return lit === state.lit ? { secret } : { secret, state: { ...state, lit, event: next(state, { kind: lit ? "lit" : "dark" }) } };
}

/* -------------------------------------------- */
/*  Masks (Wongo)                                */
/* -------------------------------------------- */

/**
 * `looking` is who stands at which mask, `last` the last mask each has looked through (for
 * the curse). What one sees there is drawn on their own screen only and never put in here.
 * `phase`: "statue", then with the water in the right place "cube", then perhaps "children"
 * (the su-monsters have come), and `solved` once somebody has taken the cube.
 */
export const LIMBS = { rightHand: "right hand", leftHand: "left hand", rightFoot: "right foot", leftFoot: "left foot" };

export const freshMasks = (def, old) =>
  ({ looking: {}, last: {}, phase: "statue", steam: 0, pourer: null, cursed: false, inscription: old?.inscription ?? false });
export const masksFit = (def, state) => typeof state.phase === "string" && !!state.looking && !!state.last;

/**
 * `{ look: mask id or null }` goes to a mask or back, `{ piece: "water", slot: limb }` pours,
 * `{ take: true }` takes the cube. `d3` rolls the mephits. Null for a move that does nothing.
 */
export function applyMaskMove(state, def, { look, piece, slot, take = false, user = "", by = "" }, d3 = () => Math.ceil(Math.random() * 3)) {
  if (state.solved || !user) return null;
  if (look !== undefined) {
    if ((state.looking[user] ?? null) === look || (look !== null && !def.pieces.some(p => p.id === look))) return null;
    return { ...state, looking: { ...state.looking, [user]: look }, last: look ? { ...state.last, [user]: look } : state.last };
  }
  if (state.looking[user]) return null;             // one stands in a corridor, not at the statue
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
