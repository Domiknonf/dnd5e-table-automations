import { MODULE_ID } from "../const.mjs";
import { esc } from "../lib/choice-dialog.mjs";
import { PUZZLES } from "../lib/puzzles.mjs";
import { applyMove } from "../lib/puzzle-rules.mjs";
import { playSound } from "../lib/puzzle-sounds.mjs";

/**
 * Puzzle board: a window every player sees at once, with slots in a wall and pieces to
 * put into them. The puzzles themselves - pieces, pictures, texts, solution, damage -
 * are data in lib/puzzles.mjs.
 *
 * STATE (world setting) is all that changes: which puzzle, the pieces handed out, the
 * slots, shown or not, the last event. Its onChange keeps every window in step; there
 * is no socket of our own.
 *
 * A player's move is a query to the active GM's client, which judges it and writes the
 * new state. Moves are taken one after the other, so two players cannot fill one slot.
 *
 * The window is built once and then only its pieces are moved about (sync): replacing
 * the HTML would cancel the drag of whoever is holding a piece at that moment.
 */

const ID = "puzzleBoard";
const STATE = "puzzleBoardState";
const QUERY = `${MODULE_ID}.puzzleBoardMove`;
const QUERY_TIMEOUT = 10_000;
const SHOCK_MS = 1100;

let app = null;
let AppClass = null;
let queue = Promise.resolve();
let shownCount = null;

const read = () => game.settings.get(MODULE_ID, STATE) ?? {};
const write = (state) => game.settings.set(MODULE_ID, STATE, state);
const puzzle = () => PUZZLES[read().id];

export default {
  id: ID,
  name: "Puzzle board",
  hint: "A window all players share, with slots to put pieces into. The GM opens it from a macro, picks which pieces the group has, and shows it to everyone (see the README).",

  register(ctx) {
    const changed = ctx.guard(onChange);
    game.settings.register(MODULE_ID, STATE, { scope: "world", config: false, type: Object, default: {}, onChange: () => changed() });
    CONFIG.queries[QUERY] = ctx.guard(move);
    // A player who joins or reloads while the board is up gets it too.
    ctx.on("ready", onChange);
  },

  api: {
    /** GM: open the window for a puzzle of lib/puzzles.mjs. Players see nothing yet. */
    open: openBoard
  }
};

/* -------------------------------------------- */
/*  The GM's side                                */
/* -------------------------------------------- */

async function openBoard(id = Object.keys(PUZZLES)[0]) {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can set up a puzzle board.");
  const def = PUZZLES[id];
  if (!def) return ui.notifications.error(`Puzzle board: there is no puzzle "${id}".`);
  const old = read();
  // The same puzzle again: carry on where the group stopped.
  if (old.id !== id) {
    await write({ id, show: false, shown: old.shown ?? 0, available: [], slots: Array(def.cols * def.rows).fill(null), solved: false, event: null });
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

/** CONFIG.queries handler on the active GM's client, and the GM's own moves. */
function move({ id, piece, slot, by }) {
  return change(state => (state.id === id ? applyMove(state, PUZZLES[id].rule, { piece, slot, by }) : null));
}

/** Any client: ask for a move. */
async function requestMove(piece, slot) {
  const request = { id: read().id, piece, slot, by: game.user.name };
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
  if (!PUZZLES[state.id]) return;
  if (!game.user.isGM) {
    if (!state.show) { shownCount = null; return app?.close(); }
    // `shown` counts the GM's "Show" clicks: a window a player closed comes back only then.
    if (state.shown !== shownCount) { shownCount = state.shown; return openWindow(); }
  }
  app?.sync();
}

async function openWindow() {
  AppClass ??= defineApp();
  ensureStyles();
  app ??= new AppClass();
  await app.render({ force: true });
  app.bringToFront?.();
}

const stone = (seed, freq) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='4' seed='${seed}' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .1  0 0 0 0 .1  0 0 0 0 .08  .9 .5 0 0 -.45'/></filter><rect width='240' height='240' filter='url(#n)'/></svg>`)}")`;

const STYLES = `
.ta-puzzle .window-content { padding: 0; overflow: hidden auto; background: #17150f; color: #ddd6c4; }
.ta-pz { display: flex; flex-direction: column; gap: 10px; padding: 12px; user-select: none; }
.ta-pz-door { position: relative; overflow: hidden; border-radius: 4px; background: radial-gradient(ellipse at 50% 45%, #000 40%, #15110b); box-shadow: 0 0 0 3px #0b0a07, 0 0 22px #000; }
.ta-pz-slab { position: relative; display: grid; place-items: center; padding: 58px; background-color: #6f6a5a;
  background-image: var(--slab, none), ${stone(3, "0.035")}, linear-gradient(160deg, #8b8570, #57523f); background-size: 100% 100%, auto, 100% 100%; }
.ta-pz-grid { display: grid; grid-template-columns: repeat(var(--cols), 84px); gap: 16px; }
.ta-pz-slot { width: 84px; height: 84px; border-radius: 4px; background: #1c1912; box-shadow: inset 0 9px 14px #000, inset 0 0 6px #000, 0 1px 0 rgba(255,250,220,.28); }
.ta-pz-slot.over, .ta-pz.holding .ta-pz-slot:empty:hover { background: #3a3220; box-shadow: inset 0 9px 14px #000, 0 0 0 2px #e2b65c; }
.ta-pz-tray { display: grid; grid-template-columns: repeat(auto-fit, 72px); justify-content: center; gap: 8px; min-height: 92px; padding: 10px; border-radius: 4px; background: #221e15; box-shadow: inset 0 2px 8px #000; }
.ta-pz-home { width: 72px; text-align: center; }
.ta-pz-home > div { width: 72px; height: 72px; border-radius: 4px; box-shadow: inset 0 0 0 1px rgba(255,250,220,.1); }
.ta-pz-home > span { display: block; margin-top: 3px; font-size: 12px; line-height: 1.1; opacity: .85; }
.ta-pz-none { grid-column: 1 / -1; align-self: center; text-align: center; opacity: .7; }
.ta-pz-cube { width: 100%; height: 100%; display: grid; place-items: center; cursor: grab; border-radius: 4px; box-sizing: border-box;
  background-color: #a39b82; background-image: ${stone(8, "0.06")}, linear-gradient(145deg, #c9c1a4, #857d65);
  border: 5px solid; border-color: #d6ceb2 #756e58 #5d5745 #bab295; box-shadow: 0 4px 8px rgba(0,0,0,.65); }
.ta-pz-cube:hover { filter: brightness(1.12); }
.ta-pz-cube:focus-visible, .ta-pz-slot:focus-visible { outline: 2px solid #e2b65c; outline-offset: 2px; }
.ta-pz-cube.held { outline: 3px solid #e2b65c; outline-offset: 1px; }
.ta-pz-cube.dragging { opacity: .35; }
.ta-pz-cube img { width: 88% !important; height: 88% !important; max-width: none; margin: 0; border: none !important; pointer-events: none; object-fit: contain; }
.ta-pz-cube b { font-size: 13px; color: #2a261b; text-align: center; }
.ta-pz-slot .ta-pz-cube { box-shadow: 0 0 5px #000; }
.ta-pz-cube.drop { animation: ta-pz-drop .22s ease-in; }
.ta-pz-cube.out { animation: ta-pz-out .4s ease-out; }
.ta-pz-status { min-height: 1.4em; text-align: center; font-style: italic; }
.ta-pz-bolts { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: 0; }
.ta-pz-bolts path { fill: none; stroke: #eaf6ff; stroke-width: 2.5; stroke-linejoin: round; filter: drop-shadow(0 0 5px #57b4ff) drop-shadow(0 0 12px #2a7dff); }
.ta-pz.shock .ta-pz-bolts { animation: ta-pz-flash ${SHOCK_MS}ms linear; }
.ta-pz.shock .ta-pz-slab { animation: ta-pz-shake .11s linear 8; }
.ta-pz.shock .ta-pz-cube.wrong { box-shadow: 0 0 26px 8px #7cc6ff; filter: brightness(1.7) saturate(.4); }
.ta-pz.solved .ta-pz-slab { visibility: hidden; transform: translateY(-100%); }
.ta-pz.solved .ta-pz-tray { visibility: hidden; }
.ta-pz.opening .ta-pz-slab { visibility: visible; animation: ta-pz-rise 4s 1.4s cubic-bezier(.5,.02,.7,1) both; }
.ta-pz.opening .ta-pz-cube { animation: ta-pz-flare 1.4s ease-in both; }
.ta-pz-gm { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid #4a4433; }
.ta-pz-row { display: flex; flex-wrap: wrap; gap: 6px; }
.ta-pz-gm button { width: auto; height: auto; min-height: 28px; margin: 0; padding: 3px 9px; line-height: 1.3; color: #ddd6c4; background: #2c271b; border: 1px solid #5d5641; }
.ta-pz-gm button:hover { border-color: #e2b65c; }
.ta-pz-gm button.on { background: #5b4a22; border-color: #e2b65c; color: #fff; }
.ta-pz-gm button.main { flex: 1; font-weight: 700; }
.ta-pz-gm [hidden] { display: none; }
@keyframes ta-pz-drop { from { transform: scale(1.35); } }
@keyframes ta-pz-out { from { transform: translateY(-60px) rotate(12deg); opacity: 0; } 70% { transform: translateY(4px); opacity: 1; } }
@keyframes ta-pz-flash { 0%, 14%, 30%, 52%, 72% { opacity: 1; } 9%, 22%, 44%, 64%, 100% { opacity: .1; } }
@keyframes ta-pz-shake { 25% { transform: translate(3px, -2px); } 75% { transform: translate(-3px, 2px); } }
@keyframes ta-pz-flare { 40% { filter: brightness(2.2); box-shadow: 0 0 34px 12px #ffe9a8; opacity: 1; } 100% { filter: brightness(4); box-shadow: 0 0 60px 24px #ffe9a8; opacity: 0; } }
@keyframes ta-pz-rise { from { transform: none; } to { transform: translateY(-100%); } }
@media (prefers-reduced-motion: reduce) { .ta-pz.shock .ta-pz-slab { animation: none; } .ta-pz.shock .ta-pz-bolts { animation: none; opacity: .8; } }
`;

function ensureStyles() {
  if (document.getElementById("ta-puzzle-styles")) return;
  const style = document.createElement("style");
  style.id = "ta-puzzle-styles";
  style.textContent = STYLES;
  document.head.append(style);
}

/** Jagged lines from a point to the edges of a width x height box. */
function bolts(x, y, width, height) {
  return Array.from({ length: 7 }, (_, i) => {
    const angle = (i / 7) * Math.PI * 2 + Math.random() * 0.6;
    const reach = Math.max(width, height) * (0.45 + Math.random() * 0.35);
    let d = `M${x} ${y}`;
    for (let step = 1; step <= 8; step++) {
      const r = (reach * step) / 8;
      const off = (Math.random() - 0.5) * 44;
      d += `L${(x + Math.cos(angle) * r - Math.sin(angle) * off).toFixed(1)} ${(y + Math.sin(angle) * r + Math.cos(angle) * off).toFixed(1)}`;
    }
    return `<path d="${d}"/>`;
  }).join("");
}

/** Built on first use: Foundry's classes are not there when this file is loaded. */
function defineApp() {
  return class PuzzleBoard extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "ta-puzzle-board",
      classes: ["ta-puzzle"],
      window: { icon: "fa-solid fa-cube", resizable: false },
      position: { width: 470, height: "auto" }
    };

    #root = null;
    #cubes = new Map();
    #held = null;
    #seen = null;      // number of the last event played; null: the window just opened
    #timer = null;

    get title() { return puzzle()?.title ?? "Puzzle"; }

    async _renderHTML() {
      const def = puzzle();
      const root = document.createElement("div");
      root.className = "ta-pz";
      root.style.setProperty("--cols", def.cols);
      if (def.slab) root.style.setProperty("--slab", `url("${def.slab}")`);
      root.innerHTML = `
        <div class="ta-pz-door"><div class="ta-pz-slab"><div class="ta-pz-grid">
          ${Array.from({ length: def.cols * def.rows }, (_, i) => `<div class="ta-pz-slot" data-slot="${i}" tabindex="0"></div>`).join("")}
        </div></div><svg class="ta-pz-bolts"></svg></div>
        <div class="ta-pz-status" aria-live="polite"></div>
        <div class="ta-pz-tray">${def.pieces.map(p => `<div class="ta-pz-home" data-home="${esc(p.id)}"><div></div><span>${esc(p.name)}</span></div>`).join("")}
          <div class="ta-pz-none">${esc(def.text?.none ?? "You have no pieces yet.")}</div></div>
        ${game.user.isGM ? `<div class="ta-pz-gm">
          <div>Pieces the group has:</div>
          <div class="ta-pz-row">${def.pieces.map(p => `<button type="button" data-do="give" data-piece="${esc(p.id)}">${esc(p.name)}</button>`).join("")}
            <button type="button" data-do="all">All / none</button></div>
          <div class="ta-pz-row"><button type="button" class="main" data-do="show"></button>
            <button type="button" data-do="hide">Hide from players</button>
            <button type="button" data-do="reset">Reset</button></div>
          <div class="ta-pz-row"><button type="button" class="main" data-do="damage" hidden></button></div>
        </div>` : ""}`;
      this.#cubes = new Map(def.pieces.map(p => {
        const cube = document.createElement("div");
        cube.className = "ta-pz-cube";
        cube.draggable = true;
        cube.tabIndex = 0;
        cube.dataset.piece = p.id;
        cube.title = p.name;
        cube.innerHTML = p.img ? `<img src="${esc(p.img)}" alt="${esc(p.name)}" draggable="false">` : `<b>${esc(p.name)}</b>`;
        return [p.id, cube];
      }));
      this.#listen(root);
      return root;
    }

    _replaceHTML(root, content) {
      content.replaceChildren(root);
      this.#root = root;
      clearTimeout(this.#timer);
      this.#timer = this.#seen = this.#held = null;
      this.sync();
    }

    _onClose(options) {
      super._onClose(options);
      clearTimeout(this.#timer);
      this.#timer = null;
      app = null;
      // The GM's window is the board: closing it takes it off the players' screens too.
      if (game.user.isGM && read().show) change(state => ({ ...state, show: false }));
    }

    /** Draws the current state; plays what happened since the last time. */
    sync() {
      if (!this.#root || this.#timer) return;          // an animation ends with a sync
      const state = read();
      const def = puzzle();
      const event = state.event;
      const fresh = this.#seen !== null && !!event && event.n !== this.#seen;
      this.#seen = event?.n ?? 0;
      this.#drawGM(state);
      this.#status(def, state);

      if (fresh && event.kind === "shock") return this.#playShock(event);
      this.#draw(state.slots, state.available, fresh ? event.piece : null);
      if (!(fresh && event.kind === "solved")) this.#root.classList.remove("opening");
      else this.#root.classList.add("opening");
      this.#root.classList.toggle("solved", !!state.solved);
      if (fresh && ["place", "solved"].includes(event.kind)) playSound("place");
      if (fresh && event.kind === "solved") playSound("solved");
    }

    #draw(slots, available, moved = null) {
      for (const [id, cube] of this.#cubes) {
        const at = slots.indexOf(id);
        const has = available.includes(id);
        const home = this.#root.querySelector(`[data-home="${CSS.escape(id)}"]`);
        home.style.display = has ? "" : "none";
        const parent = at >= 0 ? this.#root.querySelector(`[data-slot="${at}"]`) : home.firstElementChild;
        if (cube.parentElement === parent) continue;
        parent.append(cube);
        cube.classList.remove("drop", "out");
        if (id === moved && at >= 0) cube.classList.add("drop");
      }
      this.#root.querySelector(".ta-pz-none").style.display = available.length ? "none" : "";
      if (this.#held && !available.includes(this.#held)) this.#hold(null);
    }

    #playShock(event) {
      const root = this.#root;
      this.#hold(null);
      this.#draw(event.seen, read().available, event.piece);
      const door = root.querySelector(".ta-pz-door");
      const slot = root.querySelector(`[data-slot="${event.slot}"]`);
      const a = door.getBoundingClientRect(), b = slot.getBoundingClientRect();
      const svg = root.querySelector(".ta-pz-bolts");
      svg.setAttribute("viewBox", `0 0 ${a.width} ${a.height}`);
      svg.innerHTML = bolts(b.left - a.left + b.width / 2, b.top - a.top + b.height / 2, a.width, a.height);
      this.#cubes.get(event.piece)?.classList.add("wrong");
      root.classList.add("shock");
      playSound("shock");
      this.#timer = setTimeout(() => {
        this.#timer = null;
        root.classList.remove("shock");
        this.#cubes.get(event.piece)?.classList.remove("wrong");
        this.sync();
        for (const id of event.seen) {
          const cube = this.#cubes.get(id);
          if (cube && !cube.closest(".ta-pz-slot")) cube.classList.add("out");
        }
      }, SHOCK_MS);
    }

    #status(def, state) {
      const { kind, by, piece } = state.event ?? {};
      const name = def.pieces.find(p => p.id === piece)?.name ?? "";
      const text = state.solved ? def.text?.solved ?? "It opens."
        : kind === "shock" ? def.text?.shock ?? "Wrong. Every piece drops out."
        : kind === "place" ? `${by} sets ${name}.`
        : kind === "take" ? `${by} takes ${name} back.`
        : def.text?.intro ?? "";
      this.#root.querySelector(".ta-pz-status").textContent = text;
    }

    #drawGM(state) {
      if (!game.user.isGM) return;
      const button = (name) => this.#root.querySelector(`[data-do="${name}"]`);
      for (const b of this.#root.querySelectorAll('[data-do="give"]')) {
        const on = state.available.includes(b.dataset.piece);
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", on);
      }
      button("show").textContent = state.show ? "Players see this - show again" : "Show to all players";
      button("show").classList.toggle("on", !!state.show);
      button("hide").hidden = !state.show;
      const shock = puzzle()?.shock;
      button("damage").hidden = !(shock && state.event?.kind === "shock");
      if (shock) {
        button("damage").textContent = `Roll ${shock.formula} ${shock.type}${shock.area ? ` (${shock.area})` : ""}`;
        button("damage").title = "The tokens you have selected take the damage. With none selected it is only rolled.";
      }
    }

    #hold(piece) {
      this.#held = piece;
      for (const [id, cube] of this.#cubes) cube.classList.toggle("held", id === piece);
      this.#root.classList.toggle("holding", !!piece);
    }

    #put(piece, slot) {
      this.#hold(null);
      if (piece && !this.#timer) requestMove(piece, slot);
    }

    #listen(root) {
      let dragged = null;
      const slotOf = (event) => event.target.closest?.(".ta-pz-slot");
      const trayOf = (event) => event.target.closest?.(".ta-pz-tray");
      const unmark = () => root.querySelectorAll(".over").forEach(e => e.classList.remove("over"));

      root.addEventListener("dragstart", (event) => {
        const cube = event.target.closest?.(".ta-pz-cube");
        if (!cube || this.#timer) return event.preventDefault();
        event.stopPropagation();
        dragged = cube.dataset.piece;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", "");  // nothing the canvas could take for a document
        cube.classList.add("dragging");
      });
      root.addEventListener("dragover", (event) => {
        const slot = slotOf(event);
        unmark();
        if (!dragged || !((slot && !slot.firstElementChild) || trayOf(event))) return;
        event.preventDefault();
        slot?.classList.add("over");
      });
      root.addEventListener("drop", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const slot = slotOf(event);
        if (dragged && slot) this.#put(dragged, Number(slot.dataset.slot));
        else if (dragged && trayOf(event)) this.#put(dragged, null);
      });
      root.addEventListener("dragend", () => {
        dragged = null;
        unmark();
        for (const cube of this.#cubes.values()) cube.classList.remove("dragging");
      });

      // Without dragging: click a piece, then a slot (or the tray). Enter does the same.
      const pick = (event) => {
        const cube = event.target.closest(".ta-pz-cube");
        if (cube) return this.#timer ? null : this.#hold(this.#held === cube.dataset.piece ? null : cube.dataset.piece);
        if (!this.#held) return;
        const slot = slotOf(event);
        if (slot) this.#put(this.#held, Number(slot.dataset.slot));
        else if (trayOf(event)) this.#put(this.#held, null);
      };
      root.addEventListener("click", (event) => {
        const button = event.target.closest("[data-do]");
        if (button) this.#gmAction(button);
        else pick(event);
      });
      root.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.target.closest("button")) return;
        event.preventDefault();
        pick(event);
      });
    }

    async #gmAction(button) {
      if (!game.user.isGM) return;
      const all = puzzle().pieces.map(p => p.id);
      const give = (state, available) =>
        ({ ...state, available, slots: state.slots.map(p => (available.includes(p) ? p : null)) });
      switch (button.dataset.do) {
        case "give": return change(state => {
          const id = button.dataset.piece;
          if (state.solved) return null;
          return give(state, all.filter(p => (p === id) !== state.available.includes(p)));
        });
        case "all": return change(state => (state.solved ? null : give(state, state.available.length === all.length ? [] : all)));
        case "show": return change(state => ({ ...state, show: true, shown: (state.shown ?? 0) + 1 }));
        case "hide": return change(state => ({ ...state, show: false }));
        case "reset": return change(state => ({ ...state, slots: state.slots.map(() => null), solved: false,
          event: { n: (state.event?.n ?? 0) + 1, kind: "reset" } }));
        case "damage":
          button.disabled = true;
          try { await rollShock(); } finally { button.disabled = false; }
      }
    }
  };
}
