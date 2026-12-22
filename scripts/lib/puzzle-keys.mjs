import { esc } from "./choice-dialog.mjs";
import { playSound } from "./puzzle-sounds.mjs";
import { scriptSVG } from "./puzzle-script.mjs";
import { stone } from "./puzzle-window.mjs";
import { BOARD, boardCount, isShopKey, isShown, nicheKeys, reveal, shopKeys, showParts } from "./puzzle-rules.mjs";

/**
 * The puzzle window's second kind: keys to lay over each other, and a keyhole. Every
 * key is drawn at the same scale and starts at the same place in its row, so keys in
 * one row show the outline they make together. Stacked keys cannot be told apart by
 * pointing, so a row has one set of buttons, beside the keys, and a number for each key:
 * the chosen one lies on top, and it is the one that is turned, dragged and picked up.
 *
 * The workshop's keys hang on boards of ten. Which board one looks at is one's own
 * affair, so that a group can divide them; who stands at which, and which keys are ruled
 * out, everybody sees.
 */

const GLOW_MS = 2800;
const RAYS_MS = 2200;
const COLUMN = 372;       // px, one column of keys with its padding
const SIDE = 196;          // px beside the keys of a row, for its buttons
const IRON = ["#7f858b", "#8b8278", "#74807f", "#8d8a80", "#7b7a86", "#868f86", "#87817a"];
const BRONZE = "#a06f36";

/** A snail shell's spiral around 0 0, from the middle out to the right. */
const SPIRAL = Array.from({ length: 61 }, (_, i) => {
  const angle = (i / 60) * Math.PI * 3.5 - Math.PI * 1.5;
  const r = 0.5 + (i / 60) * 12;
  return `${i ? "L" : "M"}${(r * Math.cos(angle)).toFixed(1)} ${(r * Math.sin(angle)).toFixed(1)}`;
}).join("");

/**
 * One key as SVG, 340 x 52 px: a snail-shell bow, the shaft across the middle, the teeth
 * hanging down. The spiral of a `stray` key turns the other way.
 */
export function keySVG({ teeth, stray = false }, colour) {
  const along = [...teeth].map((length, position) => [position, Number(length)]).filter(([, length]) => length)
    .reverse()                                     // the edge is drawn right to left
    .map(([position, length]) => `H${111 + position * 19}v${length * 6}h-11v-${length * 6}`).join("");
  return `<svg viewBox="0 -9 340 52" width="340" height="52" aria-hidden="true">
    <g stroke="#14120d" stroke-width="1.4" stroke-linejoin="round" fill="${colour}">
      <path d="M34 13H336v8${along}H34z"/><circle cx="20" cy="17" r="16"/>
    </g>
    <path d="${SPIRAL}" transform="translate(20 17)${stray ? " scale(1 -1)" : ""}" fill="none" stroke="#14120d" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M38 15H334" stroke="#fff" stroke-opacity=".3"/>
  </svg>`;
}

/** What is carved into the pedestal: as many keys as belong together, without their real teeth. */
const carvedKey = `<svg viewBox="0 0 54 32" width="50" height="30" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="14" cy="14" r="12.5"/><path d="${SPIRAL}" transform="translate(14 14) scale(.78)" stroke-width="2.4"/><path d="M26.5 12H52v4h-3v7h-5v-7h-4v7h-5v-7h-8.5"/></g></svg>`;

const KEY_BUTTONS = `<div class="ta-pk-do"><button type="button" data-do="flip">Turn over</button><button type="button" data-do="insert">Into the keyhole</button></div>`;

/** What the GM can put on the board: the group may find either part first. */
const PARTS = {
  chamber: { label: "Niches and statue", chamber: true, workshop: false },
  workshop: { label: "Workshop", chamber: false, workshop: true },
  both: { label: "Both", chamber: true, workshop: true }
};

export const KEY_CSS = `
.ta-pk-parts { align-items: center; }
.ta-pk-parts button { min-width: 30px; }
.ta-pz.nochamber .ta-pk-do [data-do="insert"] { display: none !important; }
.ta-pk-part { display: flex; flex-direction: column; gap: 4px; width: ${COLUMN}px; }
.ta-pk-niches { width: ${COLUMN + SIDE}px; }
.ta-pk-left:not(.wide) .ta-pk-part { width: ${COLUMN + SIDE}px; }
.ta-pk-part > small { font-size: 12px; opacity: .8; }
.ta-pk-statuebox { flex: 1; display: flex; flex-direction: column; }
.ta-pk-left.wide { flex-direction: row; }
.ta-pk-statuebox { border-radius: 4px; overflow: hidden; box-shadow: 0 0 0 3px #0b0a07; }
.ta-pk-frieze { padding: 7px 10px 6px; text-align: center; color: #1d1a12; background-color: #7d7763; background-image: ${stone(7, "0.05")}, linear-gradient(#968f79, #6d6752); border-top: 2px solid #35311f; }
.ta-pk-frieze div { display: flex; justify-content: space-evenly; }
.ta-pk-frieze svg { display: block; filter: drop-shadow(0 1px 0 rgba(255,255,255,.35)); }
.ta-pk { display: flex; gap: 12px; }
.ta-pk-left { display: flex; flex-direction: column; gap: 10px; }
.ta-pk-rows, .ta-pk-shelf { border-radius: 4px; padding: 8px; }
.ta-pk-rows { background-color: #6f6a5a; background-image: ${stone(5, "0.035")}, linear-gradient(160deg, #8b8570, #57523f); box-shadow: 0 0 0 3px #0b0a07; }
.ta-pk-row { position: relative; height: 54px; border-bottom: 1px solid rgba(0,0,0,.35); box-sizing: border-box; border-radius: 3px; }
.ta-pk-row:last-child { border-bottom: none; }
.ta-pk-row.over, .ta-pk-lock.over, .ta-pz.holding .ta-pk-row:hover, .ta-pz.holding .ta-pk-lock:hover { box-shadow: 0 0 0 2px #e2b65c; background-color: rgba(226,182,92,.14); }
.ta-pk-side { position: absolute; left: 354px; right: 2px; top: 0; bottom: 0; display: flex; flex-direction: column; gap: 4px; padding-top: 5px; }
.ta-pk-chips { display: flex; min-height: 20px; gap: 3px; overflow-x: auto; scrollbar-width: none; }
.ta-pk-chips button { flex: none; width: 22px; min-height: 0; padding: 0; font-size: 12px; line-height: 18px; font-weight: 700; border-radius: 9px; }
.ta-pz.holding .ta-pk-row:not(:has(.held)) .ta-pk-side { pointer-events: none; }
.ta-pk-row > .ta-pk-key.chosen { z-index: 1; }
.ta-pk-row.stack:hover > .ta-pk-key.chosen, .ta-pk-row > .ta-pk-key.peeked { filter: drop-shadow(0 0 3px #ffd277) brightness(1.25); }
.ta-pk-row.peek > .ta-pk-key:not(.peeked) { opacity: .25; }
.ta-pk-row > .ta-pk-key.peeked { z-index: 2; }
.ta-pk-key { position: absolute; left: 8px; top: 0; width: 340px; height: 52px; cursor: grab; border-radius: 4px; }
.ta-pk-key svg { display: block; pointer-events: none; max-width: none; transition: transform .25s; }
.ta-pk-key.flipped svg { transform: scaleY(-1); }
.ta-pk-key:hover { filter: brightness(1.15); }
.ta-pk-do { position: absolute; left: 44px; top: 0; display: none; gap: 4px; }
.ta-pk-key.flipped .ta-pk-do { top: 31px; }
.ta-pk-side .ta-pk-do { position: static; }
.ta-pk-home > .ta-pk-key:is(:hover, .held, :focus-visible, :has(:focus-visible)) .ta-pk-do, .ta-pk-row:is(:hover, :has(.held), :has(:focus-visible)) .ta-pk-side:not(.empty) .ta-pk-do { display: flex; }
.ta-pz.holding .ta-pk-key:not(.held) .ta-pk-do, .ta-pz.holding .ta-pk-row:not(:has(.held)) .ta-pk-side .ta-pk-do, .ta-pk-key.dragging .ta-pk-do, .ta-pk-row:has(.dragging) .ta-pk-side .ta-pk-do, .ta-pk-lock .ta-pk-do, .ta-pz.solved .ta-pk-do, .ta-pz.full .ta-pk-do [data-do="insert"] { display: none; }
.ta-pk-do button { min-height: 0; padding: 1px 8px; font-size: 12px; line-height: 17px; white-space: nowrap; color: #fff; background: #5b4a22; border-color: #e2b65c; border-radius: 9px; }
.ta-pk-do button:hover { background: #8a6d2c; }
.ta-pk-key.held { z-index: 1; filter: drop-shadow(0 0 4px #ffd277) brightness(1.2); }
.ta-pk-key.dragging { opacity: .35; }
.ta-pk-key:focus-visible { outline: 2px solid #e2b65c; }
.ta-pk-key.drop { animation: ta-pz-drop .18s ease-in; }
.ta-pk-shelf { box-sizing: border-box; width: ${COLUMN + 26}px; background: #4a3120; box-shadow: inset 0 0 14px #000; }
.ta-pk-home { position: relative; height: 51px; border-bottom: 2px solid #2c1c11; box-sizing: border-box; }
.ta-pk-home > button { position: absolute; left: 0; top: 13px; width: 26px !important; min-height: 24px !important; padding: 0 !important; font-size: 13px; font-weight: 700; color: #2a261b !important; background: #d8c591 !important; border-radius: 2px; }
.ta-pk-home.out > button { color: #fff !important; background: #8c2f22 !important; text-decoration: line-through; }
.ta-pk-home.out > .ta-pk-key { opacity: .28; }
.ta-pk-tabs { display: flex; gap: 4px; margin-bottom: 6px; }
.ta-pk-tabs button { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 0; min-width: 0; padding: 3px 2px !important; line-height: 1.2; white-space: nowrap; align-self: stretch; }
.ta-pk-tabs small { max-width: 100%; font-size: 11px; opacity: .85; overflow: hidden; text-overflow: ellipsis; }
.ta-pk-tabs small:empty { display: none; }
.ta-pk-tabs small + small { color: #ffd98a; }
.ta-pk-home > .ta-pk-key { left: 32px; top: -1px; }
.ta-pk-pedestal { position: relative; display: flex; align-items: stretch; flex: 1; min-height: 112px; background-color: #5f5b4c; background-image: ${stone(9, "0.05")}, linear-gradient(#807a66, #4d4838); }
.ta-pk-lock { position: relative; flex: 1; overflow: hidden; border-radius: 4px; }
.ta-pk-lock .ta-pk-key, .ta-pk-lock .ta-pk-key svg { width: 250px; height: 38px; }
.ta-pk-lock .ta-pk-key { left: 20px; top: calc(50% - 45px); animation: ta-pk-in .35s ease-out; }
.ta-pk-lock .ta-pk-key.turn { animation: ta-pk-turn .8s ease-in-out both; transform-origin: 50% 50%; }
.ta-pk-lock .ta-pk-key.jam { animation: ta-pk-jam .5s linear; transform-origin: 50% 50%; }
.ta-pk-in { position: absolute; left: 8px; bottom: 9px; display: flex; gap: 5px; }
.ta-pk-in button { padding: 3px 8px; font-size: 13px; white-space: nowrap; }
.ta-pk-empty { position: absolute; inset: 14px 22px 14px 14px; display: grid; place-items: center; text-align: center; border: 2px dashed rgba(20,18,13,.55); border-radius: 6px; color: #14120d; font-weight: 700; pointer-events: none; }
.ta-pz.holding .ta-pk-empty, .ta-pk-lock.over .ta-pk-empty { border-color: #ffd98a; color: #ffd98a; }
.ta-pk-shell { position: relative; flex: none; width: 104px; display: grid; place-items: center; background: radial-gradient(circle at 50% 45%, #6e6856, #38342a); border-left: 3px solid #1a1812; }
.ta-pz img.ta-pk-statue { width: 84px !important; height: 84px !important; max-width: none; border: none !important; opacity: .8; pointer-events: none; }
.ta-pk-hole { position: absolute; left: -9px; top: calc(50% - 42px); width: 16px; height: 32px; border-radius: 8px; background: #000; box-shadow: 0 0 0 3px #8f8a76, 0 0 6px 4px #000; }
.ta-pz img.ta-pk-cube { position: absolute; width: 58px !important; height: 58px !important; opacity: 0; box-sizing: border-box; border: 4px solid !important; border-color: #d6ceb2 #756e58 #5d5745 #bab295 !important; background: #a39b82; border-radius: 4px; pointer-events: none; }
.ta-pz.solved img.ta-pk-statue { opacity: .15; }
.ta-pz.solved img.ta-pk-cube { opacity: 1; }
.ta-pz.opening img.ta-pk-cube { animation: ta-pk-rise 2.4s .8s cubic-bezier(.3,.1,.3,1) both; }
.ta-pz.lit img.ta-pk-statue { opacity: 1; filter: brightness(2.3) drop-shadow(0 0 8px #fff) drop-shadow(0 0 16px #fff8d8); animation: ta-pk-lit 3.5s ease-in-out infinite alternate; }
.ta-pz.glow img.ta-pk-statue { animation: ta-pk-glow ${GLOW_MS}ms ease-in-out; }
.ta-pk-flash { position: absolute; inset: 0; pointer-events: none; opacity: 0; background: radial-gradient(circle at var(--x) var(--y), #fff 0 4%, transparent 40%),
  repeating-conic-gradient(from 0deg at var(--x) var(--y), rgba(255,255,255,.95) 0 3deg, rgba(255,246,205,.1) 7deg 13deg, rgba(255,250,225,.75) 17deg); }
.ta-pz.rays .ta-pk-flash { animation: ta-pk-rays ${RAYS_MS}ms ease-out; }
.ta-pk-bar { display: flex; align-items: center; gap: 10px; }
.ta-pk-bar .ta-pz-status { flex: 1; }
.ta-pk-hint { opacity: .8; font-size: .92em; }
.ta-pk-frieze p { margin: 5px 0 0; }
.ta-pk-frieze p svg { width: 100%; max-width: 400px; height: auto; margin: 0 auto; }
@keyframes ta-pk-in { from { transform: translateX(-70px); } }
@keyframes ta-pk-turn { from { transform: perspective(400px) rotateX(0); } to { transform: perspective(400px) rotateX(-82deg); } }
@keyframes ta-pk-jam { 25%, 75% { transform: perspective(400px) rotateX(-22deg); } 50%, 100% { transform: none; } }
@keyframes ta-pk-rise { from { transform: translateY(80px) rotate(-540deg) scale(.4); opacity: 0; } 20% { opacity: 1; } to { transform: none; opacity: 1; } }
@keyframes ta-pk-glow { 15% { filter: none; opacity: .8; } 60% { filter: brightness(3) drop-shadow(0 0 18px #fff) drop-shadow(0 0 30px #fff8d8); opacity: 1; } }
@keyframes ta-pk-lit { to { filter: brightness(1.8) drop-shadow(0 0 5px #fff) drop-shadow(0 0 11px #fff8d8); } }
@keyframes ta-pk-rays { 0%, 28% { opacity: 0; } 32% { opacity: 1; } 55% { opacity: .85; } 100% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .ta-pz.opening img.ta-pk-cube, .ta-pk-lock .ta-pk-key.jam, .ta-pz.lit img.ta-pk-statue { animation: none; } }
`;

/** @param {typeof ApplicationV2} Base  What definePuzzleWindow made. */
export const defineKeyWindow = (Base, board) => class KeyWindow extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-key" },
    position: { width: 2 * COLUMN + SIDE + 38, height: "auto" }
  };

  boardHTML(def) {
    const { rows } = def.rule;
    const carved = nicheKeys(def).filter(p => !p.stray).length;
    return `
      <div class="ta-pk">
        <div class="ta-pk-left">
          <div class="ta-pk-part ta-pk-niches"><small>The niches</small>
          <div class="ta-pk-rows">${Array.from({ length: rows }, (_, i) => `<div class="ta-pk-row" data-slot="row${i}" tabindex="0"><div class="ta-pk-side"><div class="ta-pk-chips"></div>${KEY_BUTTONS}</div></div>`).join("")}</div>
          </div><div class="ta-pk-part"><small>The statue and its pedestal</small>
          <div class="ta-pk-statuebox"><div class="ta-pk-pedestal">
            <div class="ta-pk-lock" data-slot="lock" tabindex="0"><div class="ta-pk-empty">Drag a key here to try it</div>
              <div class="ta-pk-in" hidden><button type="button" class="on" data-do="turn">Turn the key</button><button type="button" data-do="flip">Turn over</button><button type="button" data-do="takeout">Take out</button></div></div>
            <div class="ta-pk-shell"><img class="ta-pk-statue" src="${esc(def.statue)}" alt="" draggable="false"><img class="ta-pk-cube" src="${esc(def.statue)}" alt="" draggable="false"><div class="ta-pk-hole"></div></div>
          </div>
          <div class="ta-pk-frieze"><div title="${carved} keys, carved into the stone">${carvedKey.repeat(carved)}</div>${def.text.inscription ? `<p title="Writing you cannot read">${scriptSVG(def.text.inscription, 400)}</p>` : ""}</div></div></div>
        </div>
        <div class="ta-pk-shelf" data-tray hidden>
          <div class="ta-pk-tabs">${Array.from({ length: boardCount(def) }, (_, n) => `<button type="button" data-do="board" data-board="${n}"></button>`).join("")}</div>
          ${shopKeys(def).map((p, i) => `<div class="ta-pk-home" data-home="${esc(p.id)}" data-on="${Math.floor(i / BOARD)}">
            <button type="button" data-do="mark" data-key="${esc(p.id)}" title="Rule this key out for everyone, or in again">${esc(p.name)}</button></div>`).join("")}
        </div>
      </div>
      <div class="ta-pk-bar"><div class="ta-pz-status" aria-live="polite"></div></div>
      <div class="ta-pk-flash"></div>`;
  }

  gmHTML(def) {
    const { right, warnings } = def.rule;
    return `
      <div class="ta-pk-hint">Right key: no. ${esc(def.pieces.find(p => p.id === right).name)}. ${warnings ? `Wrong keys that only make the shell glow: ${warnings}. After that it fires.` : "Every wrong key fires."} ${esc(def.text.gm ?? "")} <span data-wrong></span></div>
      <div class="ta-pz-row ta-pk-parts"><span>On the board:</span>${Object.entries(PARTS).map(([id, { label }]) => `<button type="button" data-do="parts" data-parts="${id}">${label}</button>`).join("")}</div>
      <div class="ta-pz-row ta-pk-parts"><span>Keys shown, niche:</span>${nicheKeys(def).filter(p => !p.inLock).map((p, i) => `<button type="button" data-do="reveal" data-keys="${esc(p.id)}">${i + 1}</button>`).join("")}
        <button type="button" data-do="reveal" data-keys="${nicheKeys(def).filter(p => !p.inLock).map(p => esc(p.id)).join(" ")}">All</button></div>`;
  }

  built(root, def) {
    for (const p of def.pieces) {
      const niche = nicheKeys(def).indexOf(p);
      const key = document.createElement("div");
      key.className = "ta-pk-key";
      key.draggable = true;
      key.tabIndex = 0;
      key.dataset.piece = p.id;
      key.setAttribute("aria-label", niche < 0 ? `Workshop key ${p.name}` : p.inLock ? "The key from the keyhole" : `Key from niche ${niche + 1}`);
      // On a hook the buttons sit on the side of the shaft that has no teeth.
      key.innerHTML = `${keySVG(p, niche < 0 ? BRONZE : IRON[niche % IRON.length])}${niche < 0 ? KEY_BUTTONS : ""}`;
      this.pieces.set(p.id, key);
    }
    const flip = (event) => {
      const id = event.target.closest?.(".ta-pk-key")?.dataset.piece;
      if (!id) return;
      if (event.type === "dblclick" && event.target.closest("button")) return;   // each click counted already
      event.preventDefault();
      event.stopPropagation();
      this.#flip(id);
    };
    root.addEventListener("dblclick", flip);
    root.addEventListener("contextmenu", flip);
    root.addEventListener("focusin", ({ target }) => {     // the Tab key goes through a stack
      if (target.matches(".ta-pk-row > .ta-pk-key:focus-visible")) this.#choose(target.dataset.piece);
    });
    const peek = (event) => this.#peek(event.type === "pointerover" ? event.target.closest('[data-do="choose"]')?.dataset.key : null);
    root.addEventListener("pointerover", peek);
    root.addEventListener("pointerleave", peek);
  }

  chosen = new Map();          // row -> the key in it that this user's buttons and mouse work on

  #choose(piece) {
    this.chosen.set(this.pieces.get(piece).parentElement.dataset.slot, piece);
    this.#drawRows();
  }

  /** Shows which key of a stack a number stands for. */
  #peek(piece = null) {
    for (const [id, key] of this.pieces) key.classList.toggle("peeked", id === piece);
    for (const row of this.root.querySelectorAll(".ta-pk-row")) row.classList.toggle("peek", !!row.querySelector(".peeked"));
  }

  #drawRows() {
    const ids = [...this.pieces.keys()];
    for (const row of this.root.querySelectorAll(".ta-pk-row")) {
      const here = [...row.querySelectorAll(".ta-pk-key:not([hidden])")].map(key => key.dataset.piece);
      const slot = row.dataset.slot;
      if (!here.includes(this.chosen.get(slot))) this.chosen.set(slot, here.at(-1));
      const chosen = this.chosen.get(slot);
      for (const id of here) this.pieces.get(id).classList.toggle("chosen", id === chosen);
      row.classList.toggle("stack", here.length > 1);
      row.querySelector(".ta-pk-side").classList.toggle("empty", !here.length);
      // Numbered in a fixed order, and only redrawn when a key comes or goes: not under the mouse.
      const chips = row.querySelector(".ta-pk-chips");
      const listed = here.length > 1 ? here.sort((a, b) => ids.indexOf(a) - ids.indexOf(b)) : [];
      if (chips.dataset.keys !== listed.join(" ")) {
        chips.dataset.keys = listed.join(" ");
        chips.innerHTML = listed.map((id, i) => `<button type="button" data-do="choose" data-key="${esc(id)}" title="Key ${i + 1} of this stack">${i + 1}</button>`).join("");
        this.#peek();
      }
      for (const chip of chips.children) chip.classList.toggle("on", chip.dataset.key === chosen);
    }
  }

  page = null;                 // the board of hooks this user looks at

  /** Where a user stands: where they last went, or else the players spread out. */
  #lookingAt(state, user) {
    const known = state.looking[user.id];
    if (known !== undefined || user.isGM) return known ?? 0;
    const players = game.users.filter(u => u.active && !u.isGM).map(u => u.id).sort();
    return Math.max(0, players.indexOf(user.id)) % boardCount(board.puzzle());
  }

  #drawShelf(state) {
    const def = board.puzzle();
    this.page ??= this.#lookingAt(state, game.user);
    const keys = shopKeys(def);
    const there = game.users.filter(u => u.active && !u.isGM).map(u => ({ name: u.name, at: this.#lookingAt(state, u) }));
    for (const tab of this.root.querySelectorAll('[data-do="board"]')) {
      const n = Number(tab.dataset.board);
      const mine = keys.slice(n * BOARD, (n + 1) * BOARD);
      const left = mine.filter(p => !state.out.includes(p.id)).length;
      const names = there.filter(u => u.at === n).map(u => u.name).join(", ");
      tab.classList.toggle("on", n === this.page);
      tab.innerHTML = `${esc(mine[0].name)}-${esc(mine.at(-1).name)}<small>${left} left</small><small>${esc(names)}</small>`;
      tab.title = names;
    }
    for (const home of this.root.querySelectorAll(".ta-pk-home")) {
      home.hidden = Number(home.dataset.on) !== this.page;
      home.classList.toggle("out", state.out.includes(home.dataset.home));
    }
  }

  boardWidth(state) { return !state.chamber ? COLUMN + 50 : 2 * COLUMN + SIDE + (state.workshop ? 62 : 36); }

  accepts(slot) { return slot.dataset.slot !== "lock" || !slot.querySelector(".ta-pk-key"); }

  #flip(piece) {
    if (!this.timer) board.move({ piece, flip: true });
  }

  draw(state, fresh) {
    const root = this.root;
    const shelf = root.querySelector(".ta-pk-shelf");
    const left = root.querySelector(".ta-pk-left");
    const chamber = state.chamber;
    left.classList.toggle("wide", !state.workshop);
    if (shelf.hidden === !!state.workshop || left.hidden === chamber) {
      if (shelf.hidden && state.workshop && !game.user.isGM) board.move({ look: this.#lookingAt(state, game.user) });
      shelf.hidden = !state.workshop;
      left.hidden = !chamber;
      root.classList.toggle("nochamber", !chamber);
      this.hold(null);
      this.refit();
    }
    this.#drawShelf(state);
    if (["glow", "shock"].includes(fresh?.kind)) return this.#playWrong(state, fresh);
    this.#place(state, fresh);
    root.classList.toggle("opening", fresh?.kind === "solved");
    root.classList.toggle("solved", !!state.solved);
    root.classList.toggle("lit", state.wrong > 0 && !state.solved);   // a warning that stays
    if (state.solved) this.pieces.get(board.puzzle().rule.right).classList.add("turn");
    if (["lay", "insert", "flip"].includes(fresh?.kind)) playSound("key");
    if (fresh?.kind === "solved") playSound("unlock");
  }

  #place(state, fresh = null) {
    const shown = (id) => isShown(state, board.puzzle().pieces.find(p => p.id === id));
    for (const id of state.order) {
      const key = this.pieces.get(id);
      const at = state.at[id];
      const parent = this.root.querySelector(at === "shelf" ? `[data-home="${CSS.escape(id)}"]` : `[data-slot="${CSS.escape(at)}"]`);
      key.classList.remove("turn", "jam");
      key.classList.toggle("flipped", !!state.flipped[id]);
      key.hidden = !shown(id);
      // In `order`: the last one laid down lies on top. Untouched rows stay as they are.
      if (key.parentElement !== parent || (fresh?.piece === id && fresh.kind !== "flip")) {
        key.classList.remove("drop");
        parent.append(key);
        if (fresh?.piece === id && at !== "lock") key.classList.add("drop");
      }
    }
    if (this.held && !shown(this.held)) this.hold(null);
    // What one lays down oneself is what one goes on with; others do not change one's choice.
    if (fresh?.kind === "lay" && fresh.by === game.user.name) this.chosen.set(state.at[fresh.piece], fresh.piece);
    this.#drawRows();
    const full = Object.values(state.at).includes("lock");
    this.root.classList.toggle("full", full);
    this.root.querySelector(".ta-pk-in").hidden = !full || !!state.solved;
    this.root.querySelector(".ta-pk-empty").hidden = full;
  }

  #playWrong(state, event) {
    const root = this.root;
    const shock = event.kind === "shock";
    this.hold(null);
    this.#place({ ...state, at: { ...state.at, [event.piece]: "lock" } });
    root.querySelector(".ta-pk-in").hidden = true;
    this.pieces.get(event.piece).classList.add("jam");
    const flash = root.querySelector(".ta-pk-flash");
    const a = flash.getBoundingClientRect(), b = root.querySelector(".ta-pk-shell").getBoundingClientRect();
    flash.style.setProperty("--x", `${((b.left - a.left + b.width / 2) / a.width) * 100}%`);
    flash.style.setProperty("--y", `${((b.top - a.top + b.height / 2) / a.height) * 100}%`);
    root.classList.add("glow", ...(shock ? ["rays"] : []));
    playSound(shock ? "rays" : "glow");
    this.animate(shock ? RAYS_MS : GLOW_MS, () => {
      root.classList.remove("glow", "rays");
      this.sync();
    });
  }

  statusText(def, state) {
    const { kind, by, piece } = state.event ?? {};
    const name = def.pieces.find(p => p.id === piece)?.name;
    return state.solved ? def.text.solved
      : kind === "shock" ? def.text.shock
      : kind === "glow" ? def.text.glow
      : kind === "insert" ? `${by} puts a key into the keyhole.`
      : kind === "mark" ? `${by} rules out key ${name}.`
      : kind === "unmark" ? `${by} puts key ${name} back in question.`
      : kind === "flip" ? `${by} turns a key over.`
      : kind === "lay" ? `${by} moves a key.`
      : "";
  }

  drawGM(state) {
    for (const button of this.root.querySelectorAll('[data-do="parts"]')) {
      const { chamber, workshop } = PARTS[button.dataset.parts];
      button.classList.toggle("on", chamber === state.chamber && workshop === !!state.workshop);
    }
    for (const button of this.root.querySelectorAll('[data-do="reveal"]')) {
      button.classList.toggle("on", button.dataset.keys.split(" ").every(id => state.found.includes(id)));
    }
    this.root.querySelector("[data-wrong]").textContent = `Wrong so far: ${state.wrong}.`;
  }

  action(button) {
    if (button.dataset.do === "board") {
      this.page = Number(button.dataset.board);
      this.#drawShelf(board.read());
      return game.user.isGM ? null : board.move({ look: this.page });
    }
    if (this.timer) return;
    if (button.dataset.do === "choose") {
      this.hold(null);
      return this.#choose(button.dataset.key);
    }
    if (button.dataset.do === "mark") return board.move({ piece: button.dataset.key, mark: true });
    if (button.dataset.do === "turn") return board.move({ turn: true });
    const piece = (button.closest(".ta-pk-key") ?? button.closest(".ta-pk-lock")?.querySelector(".ta-pk-key")
      ?? button.closest(".ta-pk-row")?.querySelector(".ta-pk-key.chosen:not([hidden])"))?.dataset.piece;
    if (button.dataset.do === "flip") return piece && this.#flip(piece);
    if (["insert", "takeout"].includes(button.dataset.do)) {
      this.hold(null);
      return piece && board.move({ piece, slot: button.dataset.do === "insert" ? "lock" : null });
    }
    if (!game.user.isGM) return;
    if (button.dataset.do === "reveal") {
      const ids = button.dataset.keys.split(" ");
      return board.change(state => reveal(state, board.puzzle(), ids, !ids.every(id => state.found.includes(id))));
    }
    return board.change(state => showParts(state, board.puzzle(), PARTS[button.dataset.parts]));
  }
};
