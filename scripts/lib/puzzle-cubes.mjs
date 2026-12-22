import { esc } from "./choice-dialog.mjs";
import { playSound } from "./puzzle-sounds.mjs";
import { stone } from "./puzzle-window.mjs";

/** The puzzle window's first kind: slots in a stone door, a cube for each. */

const SHOCK_MS = 1100;

export const CUBE_CSS = `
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
.ta-pz-bolts { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: 0; }
.ta-pz-bolts path { fill: none; stroke: #eaf6ff; stroke-width: 2.5; stroke-linejoin: round; filter: drop-shadow(0 0 5px #57b4ff) drop-shadow(0 0 12px #2a7dff); }
.ta-pz.shock .ta-pz-bolts { animation: ta-pz-flash ${SHOCK_MS}ms linear; }
.ta-pz.shock .ta-pz-slab { animation: ta-pz-shake .11s linear 8; }
.ta-pz.shock .ta-pz-cube.wrong { box-shadow: 0 0 26px 8px #7cc6ff; filter: brightness(1.7) saturate(.4); }
.ta-pz.solved .ta-pz-slab { visibility: hidden; transform: translateY(-100%); }
.ta-pz.solved .ta-pz-tray { visibility: hidden; }
.ta-pz.opening .ta-pz-slab { visibility: visible; animation: ta-pz-rise 4s 1.4s cubic-bezier(.5,.02,.7,1) both; }
.ta-pz.opening .ta-pz-cube { animation: ta-pz-flare 1.4s ease-in both; }
@keyframes ta-pz-drop { from { transform: scale(1.35); } }
@keyframes ta-pz-out { from { transform: translateY(-60px) rotate(12deg); opacity: 0; } 70% { transform: translateY(4px); opacity: 1; } }
@keyframes ta-pz-flash { 0%, 14%, 30%, 52%, 72% { opacity: 1; } 9%, 22%, 44%, 64%, 100% { opacity: .1; } }
@keyframes ta-pz-shake { 25% { transform: translate(3px, -2px); } 75% { transform: translate(-3px, 2px); } }
@keyframes ta-pz-flare { 40% { filter: brightness(2.2); box-shadow: 0 0 34px 12px #ffe9a8; opacity: 1; } 100% { filter: brightness(4); box-shadow: 0 0 60px 24px #ffe9a8; opacity: 0; } }
@keyframes ta-pz-rise { from { transform: none; } to { transform: translateY(-100%); } }
@media (prefers-reduced-motion: reduce) { .ta-pz.shock .ta-pz-slab { animation: none; } .ta-pz.shock .ta-pz-bolts { animation: none; opacity: .8; } }
`;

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

/** @param {typeof ApplicationV2} Base  What definePuzzleWindow made. */
export const defineCubeWindow = (Base, board) => class CubeWindow extends Base {
  boardHTML(def) {
    return `
      <div class="ta-pz-door" style="--cols: ${def.cols};${def.slab ? ` --slab: url('${def.slab}');` : ""}"><div class="ta-pz-slab"><div class="ta-pz-grid">
        ${Array.from({ length: def.cols * def.rows }, (_, i) => `<div class="ta-pz-slot" data-slot="${i}" tabindex="0"></div>`).join("")}
      </div></div><svg class="ta-pz-bolts"></svg></div>
      <div class="ta-pz-status" aria-live="polite"></div>
      <div class="ta-pz-tray" data-tray>${def.pieces.map(p => `<div class="ta-pz-home" data-home="${esc(p.id)}"><div></div><span>${esc(p.name)}</span></div>`).join("")}
        <div class="ta-pz-none">${esc(def.text?.none ?? "You have no pieces yet.")}</div></div>`;
  }

  gmHTML(def) {
    return `
      <div>Pieces the group has:</div>
      <div class="ta-pz-row">${def.pieces.map(p => `<button type="button" data-do="give" data-give="${esc(p.id)}">${esc(p.name)}</button>`).join("")}
        <button type="button" data-do="all">All / none</button></div>`;
  }

  built(root, def) {
    for (const p of def.pieces) {
      const cube = document.createElement("div");
      cube.className = "ta-pz-cube";
      cube.draggable = true;
      cube.tabIndex = 0;
      cube.dataset.piece = p.id;
      cube.title = p.name;
      cube.innerHTML = p.img ? `<img src="${esc(p.img)}" alt="${esc(p.name)}" draggable="false">` : `<b>${esc(p.name)}</b>`;
      this.pieces.set(p.id, cube);
    }
  }

  accepts(slot) { return !slot.firstElementChild; }
  slotId(slot) { return Number(slot.dataset.slot); }

  draw(state, fresh) {
    if (fresh?.kind === "shock") return this.#playShock(fresh);
    this.#place(state.slots, state.available, fresh?.piece);
    this.root.classList.toggle("opening", fresh?.kind === "solved");
    this.root.classList.toggle("solved", !!state.solved);
    if (["place", "solved"].includes(fresh?.kind)) playSound("place");
    if (fresh?.kind === "solved") playSound("solved");
  }

  #place(slots, available, moved = null) {
    for (const [id, cube] of this.pieces) {
      const at = slots.indexOf(id);
      const has = available.includes(id);
      const home = this.root.querySelector(`[data-home="${CSS.escape(id)}"]`);
      home.style.display = has ? "" : "none";
      const parent = at >= 0 ? this.root.querySelector(`[data-slot="${at}"]`) : home.firstElementChild;
      if (cube.parentElement === parent) continue;
      parent.append(cube);
      cube.classList.remove("drop", "out");
      if (id === moved && at >= 0) cube.classList.add("drop");
    }
    this.root.querySelector(".ta-pz-none").style.display = available.length ? "none" : "";
    if (this.held && !available.includes(this.held)) this.hold(null);
  }

  #playShock(event) {
    const root = this.root;
    this.hold(null);
    this.#place(event.seen, board.read().available, event.piece);
    const door = root.querySelector(".ta-pz-door");
    const slot = root.querySelector(`[data-slot="${event.slot}"]`);
    const a = door.getBoundingClientRect(), b = slot.getBoundingClientRect();
    const svg = root.querySelector(".ta-pz-bolts");
    svg.setAttribute("viewBox", `0 0 ${a.width} ${a.height}`);
    svg.innerHTML = bolts(b.left - a.left + b.width / 2, b.top - a.top + b.height / 2, a.width, a.height);
    this.pieces.get(event.piece)?.classList.add("wrong");
    root.classList.add("shock");
    playSound("shock");
    this.animate(SHOCK_MS, () => {
      root.classList.remove("shock");
      this.pieces.get(event.piece)?.classList.remove("wrong");
      this.sync();
      for (const id of event.seen) {
        const cube = this.pieces.get(id);
        if (cube && !cube.closest(".ta-pz-slot")) cube.classList.add("out");
      }
    });
  }

  statusText(def, state) {
    const { kind, by, piece } = state.event ?? {};
    const name = def.pieces.find(p => p.id === piece)?.name ?? "";
    return state.solved ? def.text?.solved ?? "It opens."
      : kind === "shock" ? def.text?.shock ?? "Wrong. Every piece drops out."
      : kind === "place" ? `${by} sets ${name}.`
      : kind === "take" ? `${by} takes ${name} back.`
      : def.text?.intro ?? "";
  }

  drawGM(state) {
    for (const b of this.root.querySelectorAll('[data-do="give"]')) {
      const on = state.available.includes(b.dataset.give);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on);
    }
  }

  action(button) {
    if (!game.user.isGM) return;
    const all = board.puzzle().pieces.map(p => p.id);
    const give = (state, available) =>
      ({ ...state, available, slots: state.slots.map(p => (available.includes(p) ? p : null)) });
    return board.change(state => {
      if (state.solved) return null;
      if (button.dataset.do === "all") return give(state, state.available.length === all.length ? [] : all);
      const id = button.dataset.give;
      return give(state, all.filter(p => (p === id) !== state.available.includes(p)));
    });
  }
};
