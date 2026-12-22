import { MODULE_ID } from "../const.mjs";
import { esc } from "../lib/choice-dialog.mjs";
import { PUZZLES } from "../lib/puzzles.mjs";
import { applyKeyMove, applyMove, freshKeys, freshSlots, keysFit } from "../lib/puzzle-rules.mjs";
import { applyMaskMove, applyTreasureMove, audience, freshMasks, freshTreasure, masksFit, treasureFits, treasureView } from "../lib/puzzle-shrine-rules.mjs";
import { definePuzzleWindow, ensurePuzzleStyles, FRAME_CSS } from "../lib/puzzle-window.mjs";
import { CUBE_CSS, defineCubeWindow } from "../lib/puzzle-cubes.mjs";
import { KEY_CSS, defineKeyWindow } from "../lib/puzzle-keys.mjs";
import { TREASURE_CSS, defineTreasureView, defineTreasureWindow, doorNotice } from "../lib/puzzle-treasure.mjs";
import { MASK_CSS, defineMaskView, defineMaskWindow } from "../lib/puzzle-masks.mjs";

/**
 * Puzzle board: a window every player sees at once, with pieces to move about in it.
 * The puzzles themselves - pieces, pictures, texts, solution, damage - are data in
 * lib/puzzles.mjs; each names its kind (KINDS below: how it looks, what a move does).
 *
 * STATE (world setting) is all that changes: which puzzle, where its pieces are, shown
 * or not, the last event, and `kept`, where the other puzzles were left. Its onChange keeps every window in step; there
 * is no socket of our own.
 *
 * A player's move is a query to the active GM's client, which judges it and writes the
 * new state. Moves are taken one after the other, so two players cannot fill one slot.
 *
 * What only some may know (a kind with a `view`) never goes into STATE, which every client
 * receives: it stays in the GM's browser (SECRETS), and each user is sent their own view.
 *
 * Some puzzles are played on the scene as well: macros on its regions (PLACES) open a second
 * window for one user only, for as long as their token stands there. That works whether or
 * not the puzzle is the one on the board.
 */

const ID = "puzzleBoard";
const STATE = "puzzleBoardState";
const QUERY = `${MODULE_ID}.puzzleBoardMove`;
const SECRETS = "puzzleBoardSecrets";
const VIEW_QUERY = `${MODULE_ID}.puzzleBoardView`;
const SHOW_QUERY = `${MODULE_ID}.puzzleBoardShow`;
const QUERY_TIMEOUT = 10_000;

/** How a puzzle starts, whether a stored state still fits it, what a move makes of it, and its window. */
const KINDS = {
  cubes: { fresh: freshSlots, fits: () => true, move: (state, def, what) => applyMove(state, def.rule, what), define: defineCubeWindow },
  keys: { fresh: freshKeys, fits: keysFit, move: applyKeyMove, define: defineKeyWindow },
  masks: { fresh: freshMasks, fits: masksFit, onScene: true, move: applyMaskMove, define: defineMaskWindow },
  // `move` gets the secret as well and returns what changed of the two: { state, secret }.
  treasure: { fresh: freshTreasure, fits: treasureFits, onScene: true, move: applyTreasureMove, view: treasureView, define: defineTreasureWindow }
};

/** What a region's macro can stand for: `api.puzzleBoard.region(place, event)`. */
const mask = (id) => ({ puzzle: "wongoMasks", mask: id, define: defineMaskView });
const PLACES = {
  lion: mask("lion"), boar: mask("boar"), zebra: mask("zebra"), vulture: mask("vulture"),
  treasure: { puzzle: "nangnangTreasure", define: defineTreasureView },
  door: { puzzle: "nangnangTreasure", move: { door: true } }
};

let app = null;
let view = null;                                    // the window of a place: { place, who, app }
const classes = {};
let queue = Promise.resolve();
let shownCount = null;
let mine = {};                                      // this user's view of the secret, by puzzle

const read = () => game.settings.get(MODULE_ID, STATE) ?? {};
const write = (state) => game.settings.set(MODULE_ID, STATE, state);
/** The state of any puzzle: on the board, put aside, or not begun yet. */
const stateOf = (id) => {
  const state = read();
  if (state.id === id) return state;
  const kept = state.kept?.[id];
  return kept && kindOf(PUZZLES[id]).fits(PUZZLES[id], kept) ? kept : { solved: false, event: null, ...kindOf(PUZZLES[id]).fresh(PUZZLES[id]) };
};
const writeOf = (id, next) => {
  const state = read();
  return write(state.id === id ? next : { ...state, kept: { ...state.kept, [id]: next } });
};
const puzzle = () => PUZZLES[read().id];
const secretOf = (id) => game.settings.get(MODULE_ID, SECRETS)?.[id] ?? {};
const knownOf = (id) => (game.user.isActiveGM ? secretOf(id) : mine[id] ?? {});
const kindOf = (def) => KINDS[def.kind ?? "cubes"];

/** What the windows work with. */
const board = {
  read, puzzle, change, move: requestMove, damage: rollShock,
  reset: () => changeBoth((state) => ({
    state: {
      ...state, ...kindOf(puzzle()).fresh(puzzle(), state), solved: false,
      event: { n: (state.event?.n ?? 0) + 1, kind: "reset" }
    },
    secret: {}
  })),
  changeBoth,
  /** What this user may know of the puzzle's secret; the active GM knows all of it. */
  secret: () => knownOf(read().id),
  closed(which) {
    if (app !== which) return;                      // already replaced by another puzzle's
    app = null;
    // The GM's window is the board: closing it takes it off the players' screens too.
    if (game.user.isGM && read().show) change(state => ({ ...state, show: false }));
  }
};

export default {
  id: ID,
  name: "Puzzle board",
  hint: "A window all players share, with a puzzle whose pieces everyone can move. The GM opens it from a macro and shows it to everyone (see the README).",

  register(ctx) {
    const changed = ctx.guard(onChange);
    game.settings.register(MODULE_ID, STATE, { scope: "world", config: false, type: Object, default: {}, onChange: () => changed() });
    game.settings.register(MODULE_ID, SECRETS, { scope: "client", config: false, type: Object, default: {} });
    CONFIG.queries[QUERY] = ctx.guard(move);
    CONFIG.queries[VIEW_QUERY] = ctx.guard(learn);
    CONFIG.queries[SHOW_QUERY] = ctx.guard(showPlace);
    // A player who joins or reloads while the board is up gets it too.
    ctx.on("ready", onChange);
  },

  api: {
    /** GM: open the window for a puzzle of lib/puzzles.mjs. Players see nothing yet. */
    open: openBoard,
    /** For the macro on a scene region: `region("lion", event)`. See the README. */
    region: enterRegion
  }
};

/* -------------------------------------------- */
/*  The GM's side                                */
/* -------------------------------------------- */

async function openBoard(id = Object.keys(PUZZLES)[0]) {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can set up a puzzle board.");
  const def = PUZZLES[id];
  if (!def) return ui.notifications.error(`Puzzle board: there is no puzzle "${id}".`);
  const { kept = {}, ...old } = read();
  // The same puzzle again: carry on where the group stopped. Another one: put this one
  // aside as it is, and take that one up where it was left.
  // An update may have changed the puzzle: then it starts anew.
  if (old.id !== id || !kindOf(def).fits(def, old)) {
    if (old.id && old.id !== id) kept[old.id] = old;
    if (kept[id] && !kindOf(def).fits(def, kept[id])) delete kept[id];
    if (!kept[id]) await saveSecret(id, {});
    await write({
      solved: false, event: null, ...kindOf(def).fresh(def), ...kept[id],
      id, show: false, shown: old.shown ?? 0, kept
    });
  }
  await openWindow();
}

/** Changes the state from the GM's window, in line with the players' moves. */
function change(fn) {
  const next = queue.then(async () => {
    const state = read();
    const result = fn(foundry.utils.deepClone(state));
    if (result) await write(result);
    return !!result;
  });
  queue = next.catch(() => {});
  return next;
}

/** The same for state and secret: `fn(state, secret)` returns the parts that change, or null. */
function changeBoth(fn, id = read().id) {
  const next = queue.then(async () => {
    const before = secretOf(id);
    const { state, secret } = fn(foundry.utils.deepClone(stateOf(id)), foundry.utils.deepClone(before)) ?? {};
    // The secret first: whoever acted has their own view before all see what comes of it.
    if (secret && kindOf(PUZZLES[id]).view) {
      await saveSecret(id, secret);
      tell(id, before, secret);
    }
    if (state) await writeOf(id, state);
    return !!(state || secret);
  });
  queue = next.catch(() => {});
  return next;
}

const saveSecret = (id, secret) =>
  game.settings.set(MODULE_ID, SECRETS, { ...game.settings.get(MODULE_ID, SECRETS), [id]: secret });

const viewOf = (id, user, secret = secretOf(id)) => kindOf(PUZZLES[id]).view(secret, user);

/** Sends their new view to those, and only those, for whom something changed. */
function tell(id, before, secret) {
  for (const user of game.users.filter(u => u.active)) {
    const known = viewOf(id, user, secret);
    if (user.id === game.user.id) syncAll();
    else if (JSON.stringify(known) !== JSON.stringify(viewOf(id, user, before))) {
      user.query(VIEW_QUERY, { id, view: known }, { timeout: QUERY_TIMEOUT })
        .catch(err => console.warn(`${MODULE_ID} | puzzle board: ${user.name} was not told`, err));
    }
  }
}

/** CONFIG.queries handler on everyone else's client. */
function learn({ id, view: known }) {
  mine = { ...mine, [id]: known };
  syncAll();
  return true;
}

/** CONFIG.queries handler on the active GM's client, and the GM's own moves. */
function move({ id, ...request }) {
  if (!PUZZLES[id]) return null;
  if (request.ask) return viewOf(id, game.users.get(request.user));
  const kind = kindOf(PUZZLES[id]);
  if (kind.onScene) {
    return changeBoth((state, secret) => {
      if (kind.view) return kind.move(state, PUZZLES[id], request, secret);
      const result = kind.move(state, PUZZLES[id], request);
      return result && { state: result };
    }, id).then(changed => {
      // The door may not be on the screen at all, and it is the GM who opens the one on the scene.
      if (changed && request.door) ui.notifications.info(doorNotice(stateOf(id)));
      return changed;
    });
  }
  return change(state => (state.id === id ? kindOf(PUZZLES[id]).move(state, PUZZLES[id], request) : null));
}

/** Any client: ask for a move, `{ piece, slot }` or what else the kind knows. */
async function requestMove(what, id = read().id) {
  const request = { ...what, id, by: game.user.name, user: game.user.id };
  if (game.user.isActiveGM) return move(request);
  const gm = game.users.activeGM;
  if (!gm) return ui.notifications.warn("No GM is online to move the piece.");
  try {
    return await gm.query(QUERY, request, { timeout: QUERY_TIMEOUT });
  } catch (err) {
    console.warn(`${MODULE_ID} | puzzle board: the move did not reach the GM`, err);
  }
}

/** Rolls the shock's damage; whoever the GM has selected takes it. */
async function rollShock() {
  const shock = puzzle()?.shock;
  if (!shock) return;
  const DamageRoll = CONFIG.Dice?.DamageRoll ?? Roll;
  const roll = await new DamageRoll(shock.formula, {}, { type: shock.type }).evaluate();
  const actors = (canvas.tokens?.controlled ?? []).map(t => t.actor).filter(Boolean);
  await roll.toMessage({
    flavor: `${esc(puzzle().title)}: ${esc(shock.type)} damage${actors.length ? ` - applied to ${actors.map(a => esc(a.name)).join(", ")}` : ""}`
  });
  for (const actor of actors) await actor.applyDamage([{ value: roll.total, type: shock.type }]);
}

/* -------------------------------------------- */
/*  Every client                                 */
/* -------------------------------------------- */

/** The world's board changed (or the world just loaded): open, close or update. */
function onChange() {
  const state = read();
  const def = PUZZLES[state.id];
  if (!def || !kindOf(def).fits(def, state)) return;
  if (!game.user.isGM) {
    if (!state.show) { shownCount = null; return app?.close(); }
    // `shown` counts the GM's "Show" clicks: a window a player closed comes back only then.
    if (state.shown !== shownCount) { shownCount = state.shown; return openWindow(); }
  }
  if (app && app.puzzleId !== state.id) return openWindow();   // another puzzle now
  app?.sync();
}

async function openWindow() {
  const id = read().id;
  if (app && app.puzzleId !== id) {
    const old = app;
    app = null;
    await old.close({ animate: false });
  }
  if (!app) {
    addStyles();
    classes.base ??= definePuzzleWindow(board);
    const kind = kindOf(PUZZLES[id]);
    const Window = classes[PUZZLES[id].kind ?? "cubes"] ??= kind.define(classes.base, board);
    app = new Window();
    app.puzzleId = id;
  }
  const window = app;
  await window.render({ force: true });
  window.bringToFront?.();
}

const addStyles = () => ensurePuzzleStyles(FRAME_CSS + CUBE_CSS + KEY_CSS + MASK_CSS + TREASURE_CSS);

function syncAll() {
  app?.sync();
  view?.app.sync();
}

/* -------------------------------------------- */
/*  Places on the scene                          */
/* -------------------------------------------- */

/**
 * A region's macro (event: Token Enters / Token Exits). Foundry runs it on one client only,
 * chosen by who may run the macro: the player's or, if they may not, a GM's. So whoever runs
 * it passes it on to the one it is for (audience). Without an event it is for whoever ran it.
 */
function enterRegion(place, event) {
  if (!Object.hasOwn(PLACES, place)) return ui.notifications.error(`Puzzle board: there is no region "${place}". Known: ${Object.keys(PLACES).join(", ")}.`);
  const token = event?.data?.token;
  const mover = token ? event.user : null;
  const user = audience({ mover, actor: token?.actor, users: game.users, self: game.user });
  const who = token ? { id: token.actor?.uuid ?? token.uuid, name: token.name } : { id: `user.${user.id}`, name: user.name };
  const request = { place, who, leave: /Exit$|Out$/.test(token ? event.name : "") };
  if (user.id === game.user.id) return showPlace(request);
  // With "Everyone" ticked it runs on all clients: the others have nothing to do with it.
  if (!game.user.isGM && mover.id !== game.user.id) return;
  return user.query(SHOW_QUERY, request, { timeout: QUERY_TIMEOUT })
    .catch(err => console.warn(`${MODULE_ID} | puzzle board: nothing opened for ${user.name}`, err));
}

/** On the screen of the one it is for. Also the CONFIG.queries handler for that. */
async function showPlace({ place, who, leave }) {
  const { puzzle: id, mask: maskId, define, move: what } = PLACES[place] ?? {};
  if (!id) return false;
  if (what) return leave ? false : requestMove({ ...what, who }, id);
  const here = view?.place === place && view.who.id === who.id;
  if (leave) {
    if (here) await view.app.close();
    return here;
  }
  if (!here) {
    await view?.app.close({ animate: false });
    addStyles();
    const board = {
      who, read: () => ({}), puzzle: () => PUZZLES[id], secret: () => knownOf(id),
      mask: PUZZLES[id].pieces.find(p => p.id === maskId),
      move: (request) => requestMove({ ...request, who }, id),
      closed(which) { if (view?.app === which) view = null; }
    };
    const Window = define(definePuzzleWindow(board), board);
    view = { place, who, app: new Window() };
    if (maskId) requestMove({ look: maskId, who }, id);
    // What this creature has already, after a reload too.
    else if (!game.user.isActiveGM) requestMove({ ask: true }, id).then(known => known && learn({ id, view: known }));
  }
  const { app: window } = view;
  await window.render({ force: true });
  window.bringToFront?.();
  return true;
}
