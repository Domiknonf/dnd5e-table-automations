const MAX_SCALE = 2;         // on a big screen
const MIN_SCALE = 0.3;
const ROOM = 0.95;           // of the screen, at most

/**
 * What every puzzle window has in common, whatever the puzzle looks like: the shared
 * state drawn once and then only kept in step, pieces dragged or clicked into place,
 * the GM's row of buttons. lib/puzzle-cubes.mjs and lib/puzzle-keys.mjs are the two
 * kinds there are; each fills in the methods marked "for a kind".
 *
 * The window is built once and then only its pieces are moved about (sync): replacing
 * the HTML would cancel the drag of whoever is holding a piece at that moment.
 *
 * In the HTML of a kind: `data-piece` is a piece, `data-slot` a place for one,
 * `data-tray` where pieces go back to, `data-do` a button.
 *
 * `board` is the automation's side: { read, puzzle, change, move, damage, closed, secret,
 * changeBoth }.
 * A function, not a class: Foundry's classes are not there when this file is loaded.
 */
export function definePuzzleWindow(board) {
  return class PuzzleWindow extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "ta-puzzle-{id}",
      classes: ["ta-puzzle"],
      window: { icon: "fa-solid fa-cube", resizable: true },
      position: { width: 470, height: "auto" }
    };

    root = null;
    pieces = new Map();   // id -> element
    held = null;
    seen = null;          // number of the last event played; null: the window just opened
    timer = null;         // an animation is running

    get title() { return board.puzzle()?.title ?? "Puzzle"; }

    #sizes = null;        // watches the board and the window for changes of size
    #screen = () => this.fit();
    #given = null;        // the height this class last gave the window

    /* ---- for a kind ---- */

    /** How large the board may get, on a big screen. */
    get mostScale() { return MAX_SCALE; }

    /** The GM's row of buttons under the board. */
    get gmBar() { return game.user.isGM; }

    /** How wide the board is drawn, in px before it is scaled. */
    boardWidth(state) { return 468; }

    /** The HTML between the frame and the GM's buttons. */
    boardHTML() { return ""; }
    /** The kind's own GM buttons, above the shared ones. */
    gmHTML() { return ""; }
    /** Fill `this.pieces` and whatever else needs elements. */
    built() {}
    /** Draw `state`; `fresh` is the event that just happened, if one did. */
    draw(state, fresh) {}
    /** The line under the board. */
    statusText(def, state) { return ""; }
    /** The kind's own GM buttons, kept in step. */
    drawGM(state) {}
    /** A click on a button of the kind. */
    action(button) {}
    /** May a piece be dropped here? */
    accepts(slot) { return true; }
    /** What `move` gets for this element. */
    slotId(slot) { return slot.dataset.slot; }

    /* ---- shared ---- */

    async _renderHTML() {
      const def = board.puzzle();
      const root = document.createElement("div");
      root.className = "ta-pz";
      root.innerHTML = `${this.boardHTML(def)}
        ${this.gmBar ? `<div class="ta-pz-gm">${this.gmHTML(def)}
          <div class="ta-pz-row"><button type="button" class="main" data-do="show"></button>
            <button type="button" data-do="hide">Hide from players</button>
            <button type="button" data-do="reset">Reset</button></div>
          <div class="ta-pz-row"><button type="button" class="main" data-do="damage" hidden></button></div>
        </div>` : ""}`;
      this.pieces = new Map();
      this.built(root, def);
      this.#listen(root);
      return root;
    }

    _replaceHTML(root, content) {
      const frame = document.createElement("div");
      frame.className = "ta-pz-frame";
      frame.append(root);
      content.replaceChildren(frame);
      this.root = root;
      this.#sizes?.disconnect();
      this.#sizes = new ResizeObserver(() => this.fit());
      this.#sizes.observe(root);
      this.#sizes.observe(content);
      window.addEventListener("resize", this.#screen);
      clearTimeout(this.timer);
      this.timer = this.seen = this.held = null;
      this.sync();
    }

    _onClose(options) {
      super._onClose(options);
      clearTimeout(this.timer);
      this.timer = null;
      this.#sizes?.disconnect();
      window.removeEventListener("resize", this.#screen);
      board.closed(this);
    }

    /**
     * Scales the board, so that nothing of it is ever cut off: into the window, once the
     * user has drawn that to a size of their own, else the window to the screen.
     */
    fit() {
      const { root } = this;
      const frame = root?.parentElement;
      const content = frame?.parentElement;
      if (!content?.isConnected || this.minimized) return;
      const width = this.boardWidth(board.read());
      root.style.width = `${width}px`;
      const height = root.offsetHeight;               // the scale does not count in this
      if (!height || !content.clientWidth) return;
      const { element } = this;
      // What the window has around the board: its header and borders.
      const around = { width: element.offsetWidth - content.clientWidth, height: element.offsetHeight - content.clientHeight };
      const drawn = this.#given !== null && typeof this.position.height === "number" && this.position.height !== this.#given;
      const room = drawn
        ? { width: content.clientWidth, height: content.clientHeight }
        : { width: window.innerWidth * ROOM - around.width, height: window.innerHeight * ROOM - around.height };
      const scale = Math.max(MIN_SCALE, Math.min(drawn ? Infinity : this.mostScale, room.width / width, room.height / height));
      const wide = Math.floor(width * scale);
      const high = Math.floor(height * scale);
      root.style.transform = `scale(${scale})`;
      frame.style.width = `${wide}px`;
      frame.style.height = `${high}px`;
      if (drawn) return;
      // Measured, not remembered: when Foundry sizes the window once more after the first
      // drawing, the board would stay cut off until somebody resizes it (live, 0.33.0).
      const box = element.getBoundingClientRect();
      const fits = Math.abs(content.clientWidth - wide) <= 1 && Math.abs(content.clientHeight - high) <= 1;
      const inside = box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
      if (this.#given !== null && fits && inside) return;
      const outer = { width: wide + around.width, height: high + around.height };
      // In the middle of the screen, or around the middle of where the user has moved it.
      const anew = this.#given === null || this.position.height !== this.#given;
      const place = (from, to, size, screen) => Math.max(0, Math.min(screen - size, ((anew ? screen : from + to) - size) / 2));
      this.setPosition({
        ...outer,
        left: place(box.left, box.right, outer.width, window.innerWidth),
        top: place(box.top, box.bottom, outer.height, window.innerHeight)
      });
      this.#given = this.position.height;
    }

    /** The board has another shape now: back to a window that suits it. */
    refit() {
      // The first drawing comes before Foundry has put the window on the page, and its
      // setPosition throws there. The ResizeObserver fits the board once it is.
      if (!this.root?.isConnected) return;
      if (this.#given !== null) this.#given = this.position.height;   // no longer drawn by the user
      this.fit();
    }

    /** Draws the current state; plays what happened since the last time. */
    sync() {
      if (!this.root || this.timer) return;          // an animation ends with a sync
      const state = board.read();
      const event = state.event;
      const fresh = this.seen !== null && !!event && event.n !== this.seen ? event : null;
      this.seen = event?.n ?? 0;
      this.#drawGM(state);
      const status = this.root.querySelector(".ta-pz-status");
      if (status) status.textContent = this.statusText(board.puzzle(), state);
      this.draw(state, fresh);
    }

    /** Runs `after` once the animation is over, then catches up with the state. */
    animate(ms, after) {
      this.timer = setTimeout(() => {
        this.timer = null;
        after();
      }, ms);
    }

    hold(piece) {
      this.held = piece;
      for (const [id, element] of this.pieces) element.classList.toggle("held", id === piece);
      this.root.classList.toggle("holding", !!piece);
    }

    #put(piece, slot) {
      this.hold(null);
      if (piece && !this.timer) board.move({ piece, slot });
    }

    #drawGM(state) {
      if (!this.gmBar) return;
      const button = (name) => this.root.querySelector(`[data-do="${name}"]`);
      button("show").textContent = state.show ? "Players see this - show again" : "Show to all players";
      button("show").classList.toggle("on", !!state.show);
      button("hide").hidden = !state.show;
      const shock = board.puzzle()?.shock;
      button("damage").hidden = !(shock && state.event?.kind === "shock");
      if (shock) {
        button("damage").textContent = `Roll ${shock.formula} ${shock.type}${shock.area ? ` (${shock.area})` : ""}`;
        button("damage").title = "The tokens you have selected take the damage. With none selected it is only rolled.";
      }
      this.drawGM(state);
    }

    #listen(root) {
      let dragged = null;
      const pieceOf = (event) => event.target.closest?.("[data-piece][draggable]");
      const slotOf = (event) => event.target.closest?.("[data-slot]");
      const trayOf = (event) => event.target.closest?.("[data-tray]");
      const unmark = () => root.querySelectorAll(".over").forEach(e => e.classList.remove("over"));

      root.addEventListener("dragstart", (event) => {
        const piece = pieceOf(event);
        if (!piece || this.timer) return event.preventDefault();
        event.stopPropagation();
        dragged = piece.dataset.piece;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", "");  // nothing the canvas could take for a document
        piece.classList.add("dragging");
      });
      root.addEventListener("dragover", (event) => {
        const slot = slotOf(event);
        unmark();
        if (!dragged || !((slot && this.accepts(slot)) || trayOf(event))) return;
        event.preventDefault();
        slot?.classList.add("over");
      });
      root.addEventListener("drop", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const slot = slotOf(event);
        if (dragged && slot) this.#put(dragged, this.slotId(slot));
        else if (dragged && trayOf(event)) this.#put(dragged, null);
      });
      root.addEventListener("dragend", () => {
        dragged = null;
        unmark();
        for (const piece of this.pieces.values()) piece.classList.remove("dragging");
      });

      // Without dragging: click a piece, then a slot (or the tray). Enter does the same.
      const pick = (event) => {
        const piece = pieceOf(event);
        const slot = slotOf(event);
        // With a piece in hand, a click on another one that lies in a place open to both
        // means that place (keys are stacked); anywhere else it picks that one up.
        const onto = this.held && piece && piece.dataset.piece !== this.held && slot && this.accepts(slot);
        if (piece && !onto) return this.timer ? null : this.hold(this.held === piece.dataset.piece ? null : piece.dataset.piece);
        if (!this.held) return;
        if (slot) this.#put(this.held, this.slotId(slot));
        else if (trayOf(event)) this.#put(this.held, null);
      };
      root.addEventListener("click", (event) => {
        const button = event.target.closest("[data-do]");
        if (button) this.#click(button);
        else pick(event);
      });
      root.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.target.closest("button")) return;
        event.preventDefault();
        const button = event.target.closest("[data-do]");
        if (button) this.#click(button);
        else pick(event);
      });
    }

    async #click(button) {
      const shared = {
        show: () => board.change(state => ({ ...state, show: true, shown: (state.shown ?? 0) + 1 })),
        hide: () => board.change(state => ({ ...state, show: false })),
        reset: () => board.reset(),
        damage: async () => {
          button.disabled = true;
          try { await board.damage(); } finally { button.disabled = false; }
        }
      }[button.dataset.do];
      if (!shared) return this.action(button);
      if (game.user.isGM) return shared();
    }
  };
}

/** The stylesheet of the frame and one per kind, into the page once. */
export function ensurePuzzleStyles(css) {
  if (document.getElementById("ta-puzzle-styles")) return;
  const style = document.createElement("style");
  style.id = "ta-puzzle-styles";
  style.textContent = css;
  document.head.append(style);
}

/** Weathered stone as a CSS background image. */
export const stone = (seed, freq) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='4' seed='${seed}' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .1  0 0 0 0 .1  0 0 0 0 .08  .9 .5 0 0 -.45'/></filter><rect width='240' height='240' filter='url(#n)'/></svg>`)}")`;

export const FRAME_CSS = `
.ta-puzzle .window-content { padding: 0; overflow: hidden; background: #17150f; color: #ddd6c4; }
.ta-pz-frame { flex: none; margin: auto; overflow: hidden; }
.ta-pz { display: flex; flex-direction: column; gap: 10px; padding: 12px; box-sizing: border-box; user-select: none; transform-origin: 0 0; }
.ta-pz-status { min-height: 1.4em; text-align: center; font-style: italic; }
.ta-pz-gm { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid #4a4433; }
.ta-pz-row { display: flex; flex-wrap: wrap; gap: 6px; }
.ta-pz button { width: auto; height: auto; min-height: 28px; margin: 0; padding: 3px 9px; line-height: 1.3; color: #ddd6c4; background: #2c271b; border: 1px solid #5d5641; }
.ta-pz button:hover { border-color: #e2b65c; }
.ta-pz button:disabled { opacity: .45; }
.ta-pz button.on { background: #5b4a22; border-color: #e2b65c; color: #fff; }
.ta-pz button.main { flex: 1; font-weight: 700; }
.ta-pz [hidden] { display: none; }
`;
