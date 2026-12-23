import { esc } from "./choice-dialog.mjs";
import { carriers } from "./puzzle-shrine-rules.mjs";
import { scriptSVG } from "./puzzle-script.mjs";
import { playSound } from "./puzzle-sounds.mjs";
import { stone } from "./puzzle-window.mjs";
import { gold, total } from "./puzzle-loot.mjs";

/**
 * The puzzle window's third kind: a stone door that everybody sees, with the relief beside it, and apart from it the
 * treasure in one corner of the shrine (defineTreasureView), which opens only for whoever
 * clicks it there. Who pocketed what only they themselves and the GM can see (board.secret());
 * that it is gone, everybody.
 */

export const TREASURE_CSS = `
.ta-pt-left { display: flex; flex-direction: column; gap: 14px; }
.ta-pt-room { min-height: 190px; padding: 22px 14px; border-radius: 4px; background-color: #2b2113;
  background-image: radial-gradient(circle at 10% 0, rgba(255,176,64,.5), transparent 45%), radial-gradient(circle at 90% 0, rgba(255,176,64,.5), transparent 45%), radial-gradient(ellipse at 50% 100%, rgba(255,205,90,.35), transparent 60%), ${stone(4, "0.04")}; box-shadow: 0 0 0 3px #0b0a07; }
.ta-pt-bag { min-height: 150px; padding: 10px 14px 14px; border-radius: 10px; background: radial-gradient(ellipse at 50% 20%, #6d4524, #351e0e); box-shadow: 0 0 0 3px #0b0a07, inset 0 0 26px #000; }
.ta-pt-bag.over { box-shadow: 0 0 0 3px #e2b65c, inset 0 0 26px #000; }
.ta-pt-bag header { display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 16px; font-weight: 700; }
.ta-pt-items { display: grid; grid-template-columns: repeat(auto-fill, 118px); justify-content: center; gap: 10px; }
.ta-pt-item { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 6px 4px; text-align: center; font-size: 13.5px; line-height: 1.2; color: #fbeccb; text-shadow: 0 1px 3px #000, 0 0 5px #000; cursor: grab; border-radius: 8px; overflow-wrap: anywhere; }
.ta-pt-item b { color: #ffd66e; }
.ta-pt-item:hover { background: rgba(255,214,110,.16); }
.ta-pt-item:focus-visible { outline: 2px solid #e2b65c; }
.ta-pt-item.dragging { opacity: .35; }
.ta-pz .ta-pt-item img { width: 72px !important; height: 72px !important; max-width: none; margin: 0; object-fit: contain; border: none !important; border-radius: 6px; pointer-events: none; filter: drop-shadow(0 4px 5px #000); }
.ta-pt-item:hover img { filter: drop-shadow(0 0 8px #ffd66e); }
.ta-pt-empty { padding: 34px 0; text-align: center; font-style: italic; }
.ta-pt-wall { display: grid; grid-template-columns: 330px 1fr; align-items: center; gap: 34px; padding: 16px 28px 24px 34px; box-sizing: border-box; border-radius: 4px; color: #1d1a12; background-color: #7d7763; background-image: ${stone(7, "0.05")}, linear-gradient(#968f79, #5f5946); box-shadow: 0 0 0 3px #0b0a07; }
.ta-pt-entry { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.ta-pt-entry > p { width: 100%; margin: 0; }
.ta-pt-entry > p svg { display: block; width: 100%; height: auto; }
.ta-pz img.ta-pt-relief { display: block; width: 100% !important; height: auto !important; aspect-ratio: 16 / 9; max-width: none; margin: 0; box-sizing: border-box; border: none !important; border-radius: 3px; box-shadow: 0 0 0 5px #4b4636, 0 0 0 7px #1c1a12; }
.ta-pt-door { position: relative; width: 264px; height: 300px; overflow: hidden; background: radial-gradient(ellipse at 50% 70%, #55492c, #0a0805 75%); box-shadow: 0 0 0 7px #4b4636, 0 0 0 9px #1c1a12; perspective: 700px; }
.ta-pt-leaf { position: absolute; top: 0; width: 50%; height: 100%; background-color: #6b6654; background-image: ${stone(11, "0.045")}, linear-gradient(#807a66, #4d4838); }
.ta-pt-leaf svg { width: 100%; height: 100%; }
.ta-pt-leaf path { fill: none; stroke: #211e14; stroke-width: 3; transition: stroke 1.2s, filter 1.2s; }
.ta-pt-leaf.l { left: 0; transform-origin: 0 50%; }
.ta-pt-leaf.r { right: 0; transform-origin: 100% 50%; }
.ta-pt-leaf.r svg { transform: scaleX(-1); }
.ta-pt-leaf, .ta-pt-frog { transition: transform 2.4s ease-in, opacity 1s; }
.ta-pz.lit .ta-pt-leaf path { stroke: #ffe28a; filter: drop-shadow(0 0 3px #ffc83d) drop-shadow(0 0 9px #ffb31f); }
.ta-pz.lit .ta-pt-door { box-shadow: 0 0 0 7px #4b4636, 0 0 0 9px #1c1a12, 0 0 34px 10px rgba(255,196,70,.6); }
.ta-pz img.ta-pt-frog { position: absolute; left: 82px; top: 92px; width: 100px !important; height: 100px !important; max-width: none; border: none !important; opacity: .55; pointer-events: none; filter: brightness(.45); }
.ta-pt-cube { position: absolute; left: 92px; top: 118px; width: 80px; height: 80px; box-sizing: border-box; border: 5px solid; border-color: #d6ceb2 #756e58 #5d5745 #bab295; background: #a39b82; border-radius: 4px; }
.ta-pz .ta-pt-cube img { width: 100% !important; height: 100% !important; border: none !important; }
.ta-pt-foot { position: absolute; left: 72px; top: 198px; width: 120px; height: 110px; background: linear-gradient(90deg, #35502c, #6f9a50 45%, #2f4726); border-radius: 26px 26px 0 0; }
.ta-pz.solved .ta-pt-leaf.l { transform: rotateY(-102deg); }
.ta-pz.solved .ta-pt-leaf.r { transform: rotateY(102deg); }
.ta-pz.solved .ta-pt-frog { opacity: 0; }
.ta-pz.solved .ta-pt-item { pointer-events: none; }
.ta-pt-who { display: grid; gap: 4px; }
.ta-pt-who > div { display: flex; align-items: center; gap: 6px; min-height: 30px; }
.ta-pz .ta-pt-who img { width: 26px !important; height: 26px !important; border: none !important; }
`;

const LEAF = `<svg viewBox="0 0 132 300" preserveAspectRatio="none" aria-hidden="true"><path d="M131 0V300M0 52H131M0 104H131M0 156H131M0 208H131M0 260H131M70 0V52M34 52V104M92 104V156M44 156V208M84 208V260M30 260V300"/></svg>`;

/** Items as they lie in a corner or a bag. `doing` is what a click on one does. */
export const itemsHTML = (pieces, doing, hint) => `<div class="ta-pt-items">${pieces.map(p =>
  `<div class="ta-pt-item" role="button" tabindex="0" draggable="${doing !== "look"}" data-piece="${esc(p.id)}" data-do="${doing}" title="${hint}" aria-label="${hint}: ${esc(p.name)}"><img src="${esc(p.img)}" alt="" draggable="false"><span>${esc(p.name)}</span><b>${gold(p.value)}</b></div>`).join("")}</div>`;

/** @param {typeof ApplicationV2} Base  What definePuzzleWindow made. */
export const defineTreasureWindow = (Base, board) => class TreasureWindow extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-gem" },
    position: { width: 1162, height: "auto" }
  };

  boardWidth() { return 1160; }

  boardHTML(def) {
    return `
      <div class="ta-pt-wall"><div class="ta-pt-entry">
        <p title="Writing you cannot read">${scriptSVG(def.text.inscription, 330)}</p>
        <div class="ta-pt-door"><div class="ta-pt-foot"></div><div class="ta-pt-cube"><img src="${esc(def.statue)}" alt=""></div>
          <div class="ta-pt-leaf l">${LEAF}</div><div class="ta-pt-leaf r">${LEAF}</div><img class="ta-pt-frog" src="${esc(def.statue)}" alt="" draggable="false"></div></div>
        <img class="ta-pt-relief" src="${esc(def.relief)}" alt="Relief beside the door" draggable="false">
      </div>
      <div class="ta-pz-status" aria-live="polite"></div>`;
  }

  gmHTML(def) {
    return `<div class="ta-pk-hint">${esc(def.text.gm)}</div><div class="ta-pt-who"></div>
      <div class="ta-pz-row"><button type="button" data-do="loot">Put items into the corners</button></div>`;
  }

  draw(state, fresh) {
    this.root.classList.toggle("lit", state.lit || !!state.solved);
    this.root.classList.toggle("solved", !!state.solved);
    const sound = { lit: "hum", shut: "place", solved: "unlock" }[fresh?.kind];
    if (sound) playSound(sound);
  }

  statusText(def, state) {
    const { kind } = state.event ?? {};
    return state.solved ? def.text.solved : kind === "shut" ? shut(state) : "";
  }

  drawGM() {
    const bags = board.secret();
    const def = board.puzzle();
    this.root.querySelector(".ta-pt-who").innerHTML = carriers(bags).map(id => `<div><b>${esc(bags[id].name)}</b> ${gold(total(def.pieces.filter(p => bags[id].pieces.includes(p.id))))}
      ${bags[id].pieces.map(piece => def.pieces.find(p => p.id === piece)).filter(Boolean).map(p => `<img src="${esc(p.img)}" alt="${esc(p.name)}" title="${esc(p.name)}">`).join("")}
      <button type="button" data-do="empty" data-who="${esc(id)}">Put it all back</button></div>`).join("")
      || "<div>Nobody carries anything.</div>";
  }

  action(button) {
    if (button.dataset.do === "loot" && game.user.isGM) return board.fill();
    if (button.dataset.do === "empty" && game.user.isGM) return board.move({ empty: button.dataset.who });
  }
};

const shut = ({ event }) => `${event.by} steps up to the door. It stays shut.`;
/** What the GM is told, whether or not the door is on the screen. */
export const doorNotice = (state) => (state.solved ? `${state.event.by} steps up to the door. It opens.` : shut(state));

/** The treasure in one corner and one creature's bag. `board.who` is that creature. */
export const defineTreasureView = (Base, board) => class TreasureView extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-gem" },
    position: { width: 566, height: "auto" }
  };

  get gmBar() { return false; }
  get title() { return "Treasure"; }
  get mostScale() { return 1.4; }
  boardWidth() { return 564; }

  boardHTML() {
    return `<div class="ta-pt-left"><div class="ta-pt-room" data-tray></div><div class="ta-pt-bag" data-slot="bag"></div></div>`;
  }

  draw(state) {
    const has = board.secret()[board.who.id]?.pieces ?? [];
    const { pieces } = board.puzzle();
    const here = pieces.filter(p => p.corner === board.corner && !state.gone.includes(p.id) && !has.includes(p.id));
    const mine = pieces.filter(p => has.includes(p.id));
    if (this.carried !== undefined && mine.length > this.carried) playSound("coin");
    this.carried = mine.length;
    // Only when something changed: new HTML would cancel the drag of whoever is holding a piece.
    const now = JSON.stringify([here, mine].map(list => list.map(p => [p.id, p.name, p.value])));
    if (now === this.drawn && this.root.querySelector(".ta-pt-bag").firstChild) return;
    this.drawn = now;
    this.root.querySelector(".ta-pt-room").innerHTML = here.length ? itemsHTML(here, "pocket", "Take") : `<div class="ta-pt-empty">Nothing left here.</div>`;
    this.root.querySelector(".ta-pt-bag").innerHTML = `<header><span>${esc(board.who.name)}'s bag</span><span>${gold(total(mine))}</span></header>${itemsHTML(mine, "putback", "Put back")}`;
  }

  action(button) {
    return board.move({ piece: button.dataset.piece, slot: button.dataset.do === "pocket" ? "bag" : null });
  }
};
