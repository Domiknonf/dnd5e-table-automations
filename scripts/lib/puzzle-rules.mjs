/**
 * The puzzle board's rules, without any Foundry in them: which slot a piece may go
 * into, and what a move turns the board into.
 *
 * `slots` is a list of piece ids or null, row by row. A rule is
 * `{ centre: id|null, rivals: [[id, id], ...] }`: the centre piece belongs in the middle,
 * and every rival straight across the middle from its partner.
 */

/** An empty board. A reset (`old`) leaves the group its pieces. */
export const freshSlots = (def, old) => ({ available: old?.available ?? [], slots: Array(def.cols * def.rows).fill(null) });

/** Is `piece` wrong in `slot`, given what is already in place? */
export function isMisplaced(rule, slots, piece, slot) {
  const last = slots.length - 1;
  const middle = last / 2;                       // no whole number: no middle slot
  if (rule.centre) {
    if ((piece === rule.centre) !== (slot === middle)) return true;
    if (piece === rule.centre) return false;
  }
  const pair = (rule.rivals ?? []).find(p => p.includes(piece));
  if (!pair) return false;
  const rival = pair[0] === piece ? pair[1] : pair[0];
  const across = slots[last - slot];
  if (across && across !== piece && across !== rival) return true;
  const rivalAt = slots.indexOf(rival);
  return rivalAt >= 0 && rivalAt !== last - slot;
}

/**
 * The board after `piece` goes to `slot` (null: back to the tray). Returns null for a
 * move that does nothing: piece not available, slot taken, board solved.
 */
export function applyMove(state, rule, { piece, slot = null, by = "" }) {
  if (state.solved || !state.available.includes(piece)) return null;
  const from = state.slots.indexOf(piece);
  if (slot === null) {
    if (from < 0) return null;
  } else if (!Number.isInteger(slot) || slot < 0 || slot >= state.slots.length || state.slots[slot]) return null;

  const slots = state.slots.map(p => (p === piece ? null : p));
  const event = { n: (state.event?.n ?? 0) + 1, kind: "take", piece, slot, by };
  if (slot === null) return { ...state, slots, event };

  const wrong = isMisplaced(rule, slots, piece, slot);
  slots[slot] = piece;
  if (wrong) {
    // `seen` is what the players look at while the lightning strikes; the pieces are out.
    return { ...state, slots: slots.map(() => null), event: { ...event, kind: "shock", seen: slots } };
  }
  const solved = slots.every(Boolean);
  return { ...state, slots, solved, event: { ...event, kind: solved ? "solved" : "place" } };
}

/* -------------------------------------------- */
/*  Keys                                         */
/* -------------------------------------------- */

/**
 * The second kind: keys lying in rows, any number to a row, and one keyhole. `at` maps
 * a key to "row0".."rowN", "lock", or - for a key of the workshop - "shelf". A rule is
 * `{ rows, right, warnings }`: `right` opens the lock, the first `warnings` wrong turns
 * only make it glow. The puzzle's pieces are the keys, those of the workshop "shop...".
 *
 * `out` are the workshop keys someone has ruled out, `looking` which board of hooks each
 * user has in front of them (by user id): both only help the players divide the search.
 *
 * `chamber` (the niches and the statue) and `workshop` are the parts on show, `found` the
 * niches' keys that the players can see: the GM reveals them one by one. The `inLock`
 * key hangs in no niche: it sticks in the keyhole from the start, and has a spare row.
 */
export const isShopKey = (id) => id.startsWith("shop");
export const nicheKeys = (def) => def.pieces.filter(p => !isShopKey(p.id));
export const shopKeys = (def) => def.pieces.filter(p => isShopKey(p.id));

/** Hooks on one board of the workshop. */
export const BOARD = 10;
export const boardCount = (def) => Math.ceil(shopKeys(def).length / BOARD);

const keyHome = (def, id) => (isShopKey(id) ? "shelf" : `row${nicheKeys(def).findIndex(p => p.id === id)}`);

export const freshKeys = (def, old) => ({
  at: Object.fromEntries(def.pieces.map(p => [p.id, p.inLock ? "lock" : keyHome(def, p.id)])),
  order: def.pieces.map(p => p.id),                   // last: on top of its row
  flipped: Object.fromEntries(def.pieces.map(p => [p.id, !!p.flipped])),
  chamber: old?.chamber ?? true,
  found: old?.found ?? [],
  workshop: old?.workshop ?? false,
  out: [],
  looking: old?.looking ?? {},
  wrong: 0
});

/** Is a stored state still about these keys? An update may have changed the puzzle. */
export const keysFit = (def, state) =>
  Array.isArray(state.out) && Array.isArray(state.found) && state.order?.length === def.pieces.length && def.pieces.every(p => p.id in state.at);

/** Can the players see this key? */
export const isShown = (state, { id, inLock }) => (isShopKey(id) ? !!state.workshop : state.chamber && (!!inLock || state.found.includes(id)));

/** The state with these keys revealed, or hidden again in their own rows. */
export function reveal(state, def, ids, on) {
  if (state.solved) return null;
  const found = nicheKeys(def).filter(p => !p.inLock).map(p => p.id).filter(id => (ids.includes(id) ? on : state.found.includes(id)));
  if (found.length === state.found.length) return null;
  const at = { ...state.at };
  if (!on) for (const id of ids) at[id] = keyHome(def, id);
  return { ...state, found, at, event: { n: (state.event?.n ?? 0) + 1, kind: "found" } };
}

/** The state with other parts on show. A workshop key goes back to its hook when either part is hidden. */
export function showParts(state, def, { chamber, workshop }) {
  if (state.solved || (!chamber && !workshop) || (chamber === state.chamber && workshop === !!state.workshop)) return null;
  const at = { ...state.at };
  if (!chamber || !workshop) for (const { id } of shopKeys(def)) at[id] = "shelf";
  return { ...state, chamber, workshop, at, event: { n: (state.event?.n ?? 0) + 1, kind: "parts" } };
}

/**
 * The keys after a move: `{ piece, slot }` lays a key somewhere (null: where it came
 * from), `{ piece, flip: true }` turns it over (teeth up or down) if it lies alone,
 * `{ piece, mark: true }` rules a workshop key out or in again, `{ look: n }` is a player
 * stepping up to a board, and `{ turn: true }` turns the key in the keyhole. Null for a
 * move that does nothing.
 */
export function applyKeyMove(state, def, { piece, slot = null, turn = false, flip = false, mark = false, look = null, by = "", user = "" }) {
  if (look !== null) {
    if (!user || !Number.isInteger(look) || look < 0 || look >= boardCount(def) || state.looking[user] === look) return null;
    return { ...state, looking: { ...state.looking, [user]: look } };
  }
  if (state.solved) return null;
  const { rule } = def;
  const event = { n: (state.event?.n ?? 0) + 1, by };
  const inLock = Object.keys(state.at).find(id => state.at[id] === "lock");

  if (turn) {
    if (!inLock || !state.chamber) return null;
    if (inLock === rule.right) return { ...state, solved: true, event: { ...event, kind: "solved", piece: inLock } };
    const wrong = state.wrong + 1;
    // The key comes back out; the windows show it turning first.
    return {
      ...state, wrong, at: { ...state.at, [inLock]: keyHome(def, inLock) },
      out: isShopKey(inLock) && !state.out.includes(inLock) ? [...state.out, inLock] : state.out,
      event: { ...event, kind: wrong > (rule.warnings ?? 0) ? "shock" : "glow", piece: inLock }
    };
  }

  const key = def.pieces.find(p => p.id === piece);
  if (!key || !isShown(state, key)) return null;
  if (mark) {
    if (!isShopKey(piece)) return null;
    const was = state.out.includes(piece);
    return {
      ...state, out: was ? state.out.filter(id => id !== piece) : [...state.out, piece],
      event: { ...event, kind: was ? "unmark" : "mark", piece }
    };
  }
  if (flip) {
    // Not in a stack: nobody could tell which of its keys is meant.
    const at = state.at[piece];
    if (at.startsWith("row") && def.pieces.some(p => p.id !== piece && state.at[p.id] === at && isShown(state, p))) return null;
    return { ...state, flipped: { ...state.flipped, [piece]: !state.flipped[piece] }, event: { ...event, kind: "flip", piece } };
  }
  if (!state.chamber) return null;                 // nowhere to lay it
  const home = keyHome(def, piece);
  const to = slot ?? home;
  const row = /^row(\d+)$/.exec(to);
  if (row ? Number(row[1]) >= rule.rows : !["lock", home].includes(to)) return null;
  if (state.at[piece] === to || (to === "lock" && inLock)) return null;
  return {
    ...state, at: { ...state.at, [piece]: to },
    order: [...state.order.filter(id => id !== piece), piece],
    event: { ...event, kind: to === "lock" ? "insert" : "lay", piece }
  };
}
