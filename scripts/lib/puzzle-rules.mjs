/**
 * The puzzle board's rules, without any Foundry in them: which slot a piece may go
 * into, and what a move turns the board into.
 *
 * `slots` is a list of piece ids or null, row by row. A rule is
 * `{ centre: id|null, rivals: [[id, id], ...] }`: the centre piece belongs in the middle,
 * and every rival straight across the middle from its partner.
 */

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
