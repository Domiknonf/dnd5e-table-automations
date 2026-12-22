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
 * `{ keys, workshop, rows, right, warnings }`: `right` opens the lock, the first
 * `warnings` wrong turns only make it glow.
 */
export const freshKeys = (def, old) => ({
  at: { ...Object.fromEntries(def.rule.keys.map((id, i) => [id, `row${i}`])), ...Object.fromEntries(def.rule.workshop.map(id => [id, "shelf"])) },
  order: [...def.rule.keys, ...def.rule.workshop],    // last: on top of its row
  flipped: Object.fromEntries(def.pieces.map(p => [p.id, !!p.flipped])),
  workshop: old?.workshop ?? false,
  wrong: 0
});

const keyHome = (rule, id) => (rule.workshop.includes(id) ? "shelf" : `row${rule.keys.indexOf(id)}`);

/**
 * The keys after a move: `{ piece, slot }` lays a key somewhere (null: where it came
 * from), `{ piece, flip: true }` turns it over where it lies (teeth up or down), and
 * `{ turn: true }` turns the one in the keyhole. Null for a move that does nothing.
 */
export function applyKeyMove(state, rule, { piece, slot = null, turn = false, flip = false, by = "" }) {
  if (state.solved) return null;
  const event = { n: (state.event?.n ?? 0) + 1, by };
  const inLock = Object.keys(state.at).find(id => state.at[id] === "lock");

  if (turn) {
    if (!inLock) return null;
    if (inLock === rule.right) return { ...state, solved: true, event: { ...event, kind: "solved", piece: inLock } };
    const wrong = state.wrong + 1;
    // The key comes back out; the windows show it turning first.
    return {
      ...state, wrong, at: { ...state.at, [inLock]: keyHome(rule, inLock) },
      event: { ...event, kind: wrong > (rule.warnings ?? 0) ? "shock" : "glow", piece: inLock }
    };
  }

  if (!(piece in state.at) || (rule.workshop.includes(piece) && !state.workshop)) return null;
  if (flip) {
    return { ...state, flipped: { ...state.flipped, [piece]: !state.flipped[piece] }, event: { ...event, kind: "flip", piece } };
  }
  const to = slot ?? keyHome(rule, piece);
  const row = /^row(\d+)$/.exec(to);
  if (row ? Number(row[1]) >= rule.rows : !["lock", keyHome(rule, piece)].includes(to)) return null;
  if (state.at[piece] === to || (to === "lock" && inLock)) return null;
  return {
    ...state, at: { ...state.at, [piece]: to },
    order: [...state.order.filter(id => id !== piece), piece],
    event: { ...event, kind: to === "lock" ? "insert" : "lay", piece }
  };
}
