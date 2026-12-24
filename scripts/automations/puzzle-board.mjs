import { MODULE_ID } from "../const.mjs";
import { esc } from "../lib/choice-dialog.mjs";
import { PUZZLES } from "../lib/puzzles.mjs";
import { applyKeyMove, applyMove, freshKeys, freshSlots, keysFit } from "../lib/puzzle-rules.mjs";
import { applyMaskMove, applyTreasureMove, audience, freshMasks, freshTreasure, maskLooks, masksFit, maskSpot, treasureFits, treasureView } from "../lib/puzzle-shrine-rules.mjs";
import { definePuzzleWindow, ensurePuzzleStyles, FRAME_CSS } from "../lib/puzzle-window.mjs";
import { CUBE_CSS, defineCubeWindow } from "../lib/puzzle-cubes.mjs";
import { KEY_CSS, defineKeyWindow } from "../lib/puzzle-keys.mjs";
import { TREASURE_CSS, defineTreasureView, defineTreasureWindow, doorNotice } from "../lib/puzzle-treasure.mjs";
import { LOOT_CSS, defineLootView, gold } from "../lib/puzzle-loot.mjs";
import { ROOM_CSS, defineBagView, defineRoomView, drawEye, drawPouch } from "../lib/puzzle-room.mjs";
import { confirmMask, MASK_CSS, MASK_SOUNDS, defineMaskWindow, maskNotice } from "../lib/puzzle-masks.mjs";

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
const LOOT = "puzzleBoardLoot";                       // the GM's own treasure, by puzzle
const POUCH = "puzzleBoardPouch";                     // where on the screen the bag hangs
const CARRIED = "nangnangTreasure";                   // the puzzle with something to carry
const VIEW_QUERY = `${MODULE_ID}.puzzleBoardView`;
const SHOW_QUERY = `${MODULE_ID}.puzzleBoardShow`;
const QUERY_TIMEOUT = 10_000;

/**
 * How a puzzle starts, whether a stored state still fits it, what a move makes of it, and its
 * window. For the views from inside: which pictures show, which spots can be used, what is told
 * of an event and which sound it makes. `confirm` asks whoever moves before a move that counts.
 */
const KINDS = {
  cubes: { fresh: freshSlots, fits: () => true, move: (state, def, what) => applyMove(state, def.rule, what), define: defineCubeWindow },
  keys: { fresh: freshKeys, fits: keysFit, move: applyKeyMove, define: defineKeyWindow },
  masks: { fresh: freshMasks, fits: masksFit, onScene: true, move: applyMaskMove, define: defineMaskWindow,
    confirm: confirmMask, looks: maskLooks, can: maskSpot,
    // Behind the masks one notices nothing of the statue, but the portcullises slam there too.
    near: ({ kind }, room) => room === "statue" || kind === "children", said: (event, state) => maskNotice(state), sounds: MASK_SOUNDS },
  // `move` gets the secret as well and returns what changed of the two: { state, secret }.
  treasure: { fresh: freshTreasure, fits: treasureFits, onScene: true, move: applyTreasureMove, view: treasureView, define: defineTreasureWindow,
    looks: (state) => ["base", ...(state.solved ? ["solved"] : state.lit ? ["lit"] : [])],
    said: (event, state) => (["shut", "solved"].includes(event.kind) ? doorNotice(state) : ""),
    sounds: { lit: "hum", shut: "place", solved: "unlock" } }
};

/** What a region's macro can stand for: `api.puzzleBoard.region(place, event)`. */
const wongo = (room) => ({ puzzle: "wongoMasks", room, define: defineRoomView });
const PLACES = {
  // Wongo's shrine: the corridors behind the four masks, and the statue.
  lion: wongo("lion"), boar: wongo("boar"), zebra: wongo("zebra"), vulture: wongo("vulture"), "wongo-statue": wongo("statue"),
  door: { puzzle: CARRIED, move: { door: true } },
  // Nangnang's shrine as one sees it from each of its parts: "nangnang-hall", "nangnang-west", ...
  ...Object.fromEntries(Object.keys(PUZZLES[CARRIED].rooms).map(room => [`nangnang-${room}`, { puzzle: CARRIED, room, define: defineRoomView }]))
};

let app = null;
let view = null;                                    // the window of a place: { place, who, app }
let inner = null;                                   // the treasure that was clicked in there
let eye = null;                                     // where the eye on the screen looks: { place, who }
let filling = null;                                 // the GM's window for the treasure
let sheet = null;                                   // an item looked at from there
let bag = null;                                     // the window with what this user carries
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
const puzzle = () => (PUZZLES[read().id] ? defOf(read().id) : undefined);
/** Without a state that fits, what is left of an older one counts for nothing. */
const secretOf = (id) => (begun(id) ? game.settings.get(MODULE_ID, SECRETS)?.[id] ?? {} : {});
const begun = (id) => {
  const state = read();
  const own = state.id === id ? state : state.kept?.[id];
  return !!own && kindOf(PUZZLES[id]).fits(PUZZLES[id], own);
};
const knownOf = (id) => (game.user.isActiveGM ? secretOf(id) : mine[id] ?? {});
/** A puzzle with the treasure the GM has put into it, if any. */
const defOf = (id) => {
  const own = game.settings.get(MODULE_ID, LOOT)?.[id];
  return own?.length ? { ...PUZZLES[id], pieces: own } : PUZZLES[id];
};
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
  changeBoth, fill: openLoot,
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
    const changed = ctx.guard(() => {
      syncPlaces();                                  // what somebody else took is gone here too
      return onChange();
    });
    game.settings.register(MODULE_ID, STATE, { scope: "world", config: false, type: Object, default: {}, onChange: () => changed() });
    game.settings.register(MODULE_ID, SECRETS, { scope: "client", config: false, type: Object, default: {} });
    game.settings.register(MODULE_ID, LOOT, { scope: "world", config: false, type: Object, default: {}, onChange: ctx.guard(syncAll) });
    game.settings.register(MODULE_ID, POUCH, { scope: "client", config: false, type: Array, default: [0.01, 0.58] });
    CONFIG.queries[QUERY] = ctx.guard(move);
    CONFIG.queries[VIEW_QUERY] = ctx.guard(learn);
    CONFIG.queries[SHOW_QUERY] = ctx.guard(showPlace);
    // A player who joins or reloads while the board is up gets it too.
    ctx.on("ready", onChange);
    ctx.on("ready", recall);
    // Another scene: nobody steps out of the places of this one any more.
    ctx.on("canvasTearDown", () => showEye(null));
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
  if (request.ask) return kindOf(PUZZLES[id]).view && viewOf(id, game.users.get(request.user));
  const kind = kindOf(PUZZLES[id]);
  if (kind.onScene) {
    return changeBoth((state, secret) => {
      if (kind.view) return kind.move(state, defOf(id), request, secret);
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
  if (await kindOf(PUZZLES[id]).confirm?.(what) === false) return null;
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
  await show(app);
}

const addStyles = () => ensurePuzzleStyles(FRAME_CSS + CUBE_CSS + KEY_CSS + MASK_CSS + TREASURE_CSS + ROOM_CSS + LOOT_CSS);

function syncAll() {
  app?.sync();
  syncPlaces();
}

function syncPlaces() {
  view?.app.sync();
  inner?.sync();
  bag?.sync();
  syncPouch();
}

/* -------------------------------------------- */
/*  What one carries                             */
/* -------------------------------------------- */

const myBags = () => Object.values(knownOf(CARRIED)).filter(b => b.user === game.user.id);

/** After a reload: a player's bag is known only to the active GM. */
function recall() {
  if (begun(CARRIED) && !game.user.isActiveGM && game.users.activeGM) return ask(CARRIED);
}

const ask = (id) => requestMove({ ask: true }, id).then(known => known && learn({ id, view: known }));

/** Whoever carries something has the bag on the screen, wherever they go. The GM sees all bags in the door's window. */
function syncPouch() {
  if (game.user.isGM) return;
  // Inside Nangnang's shrine the view has a bag of its own.
  const count = view && PUZZLES[PLACES[view.place].puzzle].bag ? 0 : myBags().reduce((sum, b) => sum + b.pieces.length, 0);
  if (count) addStyles();
  drawPouch({
    count, img: PUZZLES[CARRIED].bag, open: openBag,
    place: { get: () => game.settings.get(MODULE_ID, POUCH), set: (at) => game.settings.set(MODULE_ID, POUCH, at) }
  });
}

async function openBag() {
  if (!bag) {
    addStyles();
    const board = {
      read: () => ({}), puzzle: () => defOf(CARRIED), bags: myBags, look: lookAt,
      closed(which) { if (bag === which) bag = null; }
    };
    bag = new (defineBagView(definePuzzleWindow(board), board))();
  }
  await show(bag);
}

/** The item itself, as a sheet nobody can change. The treasure that comes with the module has none. */
async function lookAt({ name, img, value, data }) {
  if (data) {
    try {
      const ownership = { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER };
      const price = { value, denomination: "gp" };
      const item = new Item.implementation(foundry.utils.mergeObject(data, { ownership, "system.price": price }, { inplace: false }));
      sheet = item.sheet;
      return await sheet.render({ force: true, editable: false });
    } catch (err) {
      console.warn(`${MODULE_ID} | puzzle board: no sheet for ${name}`, err);
    }
  }
  const secret = (html) => String(html ?? "").replace(/<section[^>]*secret[\s\S]*?<\/section>/g, "");
  return foundry.applications.api.DialogV2.prompt({
    window: { title: name }, ok: { label: "Close" }, rejectClose: false,
    content: `<p style="text-align:center"><img src="${esc(img)}" alt="" style="width:96px;height:96px;border:none;object-fit:contain"><br><b>${gold(value)}</b></p>${secret(data?.system?.description?.value)}`
  });
}

/** GM: the window to fill the corners with items. */
async function openLoot() {
  if (!filling) {
    addStyles();
    const board = {
      read: () => ({}), puzzle: () => PUZZLES[CARRIED],
      corners: Object.entries(PUZZLES[CARRIED].rooms).filter(([, room]) => room.name).map(([id, room]) => [id, room.name]),
      loot: () => game.settings.get(MODULE_ID, LOOT)?.[CARRIED] ?? [],
      async confirm(pieces) {
        await game.settings.set(MODULE_ID, LOOT, { ...game.settings.get(MODULE_ID, LOOT), [CARRIED]: pieces });
        // Whoever carries something that is no longer there has it no longer.
        if (begun(CARRIED)) await requestMove({ keep: defOf(CARRIED).pieces.map(p => p.id) }, CARRIED);
        ui.notifications.info(pieces.length ? `${pieces.length} item${pieces.length > 1 ? "s lie" : " lies"} in the shrine now.` : "The shrine has the module's own treasure again.");
        await filling?.close();
      },
      closed(which) { if (filling === which) filling = null; }
    };
    filling = new (defineLootView(definePuzzleWindow(board), board))();
  }
  await show(filling);
}

/**
 * Escape closes what is in front, one thing at a time: an item, the bag, the treasure, a picture
 * shown large, and at last the view. Only then is the key Foundry's again.
 */
function escape(event) {
  if (event.key !== "Escape" || event.target?.closest?.("dialog, input, textarea, [contenteditable]")) return;
  const height = (app) => Number(app.position?.zIndex) || 0;
  const [front] = [sheet?.rendered && sheet, bag, inner, view?.app].filter(Boolean).sort((a, b) => height(b) - height(a));
  if (!front) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!front.back?.()) return front.close();
}

async function show(window) {
  globalThis.window.addEventListener("keydown", escape, { capture: true });   // the same one is added only once
  await window.render({ force: true });
  window.bringToFront?.();
}

/* -------------------------------------------- */
/*  Places on the scene                          */
/* -------------------------------------------- */

/**
 * A region's macro (event: Token Enters / Token Exits). Foundry runs it on one client only,
 * chosen by who may run the macro: the player's or, if they may not, a GM's. So whoever runs
 * it passes it on to the one it is for (audience). Without an event it is for whoever ran it.
 */
function enterRegion(name, event) {
  const place = String(name).trim().toLowerCase();
  if (!Object.hasOwn(PLACES, place)) return ui.notifications.error(`Puzzle board: there is no region "${name}". Known: ${Object.keys(PLACES).join(", ")}.`);
  const token = event?.data?.token;
  const mover = token ? event.user : null;
  const user = audience({ mover, actor: token?.actor, users: game.users, self: game.user });
  const who = token ? { id: token.actor?.uuid ?? token.uuid, name: token.name } : { id: `user.${user.id}`, name: user.name };
  const request = { place, who, eye: !!token, leave: /Exit$|Out$/.test(token ? event.name : "") };
  if (user.id === game.user.id) return showPlace(request);
  // With "Everyone" ticked it runs on all clients: the others have nothing to do with it.
  if (!game.user.isGM && mover.id !== game.user.id) return;
  return user.query(SHOW_QUERY, request, { timeout: QUERY_TIMEOUT })
    .catch(err => console.warn(`${MODULE_ID} | puzzle board: nothing opened for ${user.name}`, err));
}

/** On the screen of the one it is for. Also the CONFIG.queries handler for that. */
async function showPlace({ place, who, eye: first, leave }) {
  const { puzzle: id, room, move: what } = PLACES[place] ?? {};
  if (!id) return false;
  if (what) return leave ? false : requestMove({ ...what, who }, id);
  const isHere = (at) => at?.place === place && at.who.id === who.id;
  if (leave) {
    if (isHere(eye)) showEye(null);
    if (!isHere(view)) return false;
    await view.app.close();
    return true;
  }
  // A part of a shrine does not open by itself: an eye appears, and a click on it opens the view.
  if (room && first) {
    if (view && !isHere(view)) await view.app.close();
    showEye({ place, who });
    return true;
  }
  if (!isHere(view)) {
    await view?.app.close({ animate: false });
    const board = placeBoard(place, who);
    view = { place, who, app: new (PLACES[place].define(definePuzzleWindow(board), board))() };
    // What this creature has already, after a reload too.
    if (kindOf(PUZZLES[id]).view && !game.user.isActiveGM) ask(id);
  }
  drawEye(null);                                     // it is back once the view is closed
  syncPouch();
  await show(view.app);
  return true;
}

function showEye(at) {
  eye = at;
  addStyles();
  drawEye(at && (() => showPlace(at)));
}

function placeBoard(place, who) {
  const { puzzle: id, room } = PLACES[place];
  const { looks, can, near, said, sounds } = kindOf(PUZZLES[id]);
  addStyles();
  const board = {
    who, corner: room, room: PUZZLES[id].rooms?.[room],
    puzzle: () => defOf(id), secret: () => knownOf(id),
    read: () => stateOf(id),
    looks: (state) => looks(state, room), can: (spot, state) => can?.(state, spot) ?? true, near: (event) => near?.(event, room) ?? true, sounds,
    async move(request) {
      const moved = await requestMove({ ...request, who }, id);
      if (moved === false && request.slot === "bag" && !stateOf(id).solved) ui.notifications.info("Somebody was faster.");
      return moved;
    },
    openBag,
    /** The treasure in this corner, over the view and gone with it. */
    async open() {
      inner ??= new (defineTreasureView(definePuzzleWindow(board), board))();
      await show(inner);
    },
    /** What to tell of an event here, and whether the shared window makes its sound already. */
    said: (event) => said(event, stateOf(id)),
    heard: () => !!app && read().id === id,
    closed(which) {
      if (inner === which) inner = null;
      if (view?.app !== which) return;
      view = null;
      inner?.close();
      if (eye) showEye(eye);
      syncPouch();
    }
  };
  return board;
}
