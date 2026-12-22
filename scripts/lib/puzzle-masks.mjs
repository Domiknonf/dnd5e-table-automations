import { esc } from "./choice-dialog.mjs";
import { LIMBS } from "./puzzle-shrine-rules.mjs";
import { playSound } from "./puzzle-sounds.mjs";
import { stone } from "./puzzle-window.mjs";

/**
 * The puzzle window's fourth kind: a statue with four cupped limbs that everybody sees, and
 * apart from it the view through one of the masks (defineMaskView), which opens only for
 * whoever steps up to that mask on the scene.
 */

const SIZE = { width: 560, height: 540 };
/** Where the water would go, on a drawing of that size. The statue faces us: its right is our left. */
const CUPS = { rightHand: [104, 150], leftHand: [456, 150], rightFoot: [104, 372], leftFoot: [456, 372] };

const cup = ([x, y]) => `<g transform="translate(${x} ${y})"><path d="M-44 0C-42 30-22 42 0 42S42 30 44 0Z" fill="url(#ta-pm-stone)" stroke="#17140d" stroke-width="3"/>
  <ellipse rx="44" ry="13" fill="#8f8972" stroke="#17140d" stroke-width="3"/><ellipse rx="35" ry="8" fill="#1d1a12"/></g>`;
const LIMB_PATHS = "M252 226C200 240 150 226 108 182M308 226C360 240 410 226 452 182M258 330C220 330 160 360 118 398M302 330C340 330 400 360 442 398";
const TAIL = "M280 340C300 400 216 410 236 446C250 474 330 470 322 436C314 412 282 424 290 446";
const statueSVG = (face) => `<svg class="ta-pm-statue" viewBox="0 0 ${SIZE.width} ${SIZE.height}" aria-hidden="true">
  <defs><linearGradient id="ta-pm-stone" x1="0" y1="0" x2=".3" y2="1"><stop stop-color="#a59e86"/><stop offset="1" stop-color="#4f4a3a"/></linearGradient></defs>
  <path d="M150 474H410L440 540H120Z" fill="url(#ta-pm-stone)" stroke="#17140d" stroke-width="3"/>
  <g fill="none" stroke-linecap="round"><path d="${TAIL}" stroke="#17140d" stroke-width="28"/><path d="${TAIL}" stroke="#7a745f" stroke-width="22"/>
    <path d="${LIMB_PATHS}" stroke="#17140d" stroke-width="44"/><path d="${LIMB_PATHS}" stroke="#7f7963" stroke-width="38"/><path d="${LIMB_PATHS}" stroke="#a09a82" stroke-width="10" transform="translate(-3 -10)" opacity=".5"/></g>
  <path d="M280 186C336 186 346 240 336 290C330 336 310 356 280 356S230 336 224 290C214 240 224 186 280 186Z" fill="url(#ta-pm-stone)" stroke="#17140d" stroke-width="3"/>
  <path d="M280 218C308 218 314 250 308 288C304 316 296 330 280 330S256 316 252 288C246 250 252 218 280 218Z" fill="#8d8771" opacity=".7"/>
  <circle cx="280" cy="142" r="64" fill="url(#ta-pm-stone)" stroke="#17140d" stroke-width="3"/><image href="${esc(face)}" x="222" y="86" width="116" height="116"/>
  ${Object.values(CUPS).map(cup).join("")}</svg>`;

/** What a mask looks like from behind: stone with two eyes to look through. */
const EYES = "M30 230C26 80 58 30 150 30C240 30 262 84 262 240C262 386 240 436 150 436C60 436 34 370 30 230ZM530 230C534 80 502 30 410 30C320 30 298 84 298 240C298 386 320 436 410 436C500 436 526 370 530 230Z";
const beam = ([x, y]) => `<g><path class="beam" d="M${x - 16} 0H${x + 16}L${x + 34} ${y}A34 9 0 0 1 ${x - 34} ${y}Z" fill="url(#ta-pm-light)"/><ellipse cx="${x}" cy="${y}" rx="36" ry="10" fill="#bfe6ff" class="beam"/></g>`;
const peepSVG = (limb) => `<svg viewBox="0 0 ${SIZE.width} ${SIZE.height}" aria-hidden="true"><defs>
    <linearGradient id="ta-pm-light" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#5db4ff" stop-opacity=".35"/><stop offset="1" stop-color="#8fd2ff" stop-opacity=".95"/></linearGradient></defs>
  ${beam(CUPS[limb])}<path d="M0 0H560V540H0Z${EYES}" fill="#211e16" fill-rule="evenodd"/><path d="${EYES}" fill="none" stroke="#57513f" stroke-width="7"/></svg>`;

export const MASK_CSS = `
.ta-pm-scene { position: relative; height: ${SIZE.height}px; overflow: hidden; border-radius: 4px; background-color: #35322a; background-image: ${stone(10, "0.03")}, radial-gradient(ellipse at 50% 45%, #6d6856, #1c1a14 80%); box-shadow: 0 0 0 3px #0b0a07; }
.ta-pm-scene svg { display: block; }
.ta-pm-statue { position: absolute; inset: 0; width: 100%; height: 100%; }
.ta-pm-limb { position: absolute; width: 104px; height: 88px; margin: -34px 0 0 -52px; border-radius: 40px; }
.ta-pz.holding .ta-pm-limb { cursor: pointer; box-shadow: 0 0 0 3px #6fc3ff, 0 0 14px #6fc3ff; }
.ta-pm-limb.over, .ta-pz.holding .ta-pm-limb:hover { background: rgba(111,195,255,.35); }
.ta-pm-limb:focus-visible { outline: 2px solid #e2b65c; }
.ta-pm-limb i { position: absolute; inset: -70px 0 40px; opacity: 0; pointer-events: none; background: radial-gradient(ellipse at 50% 80%, rgba(255,255,255,.95), transparent 60%); filter: blur(5px); }
.ta-pm-limb.steam i { animation: ta-pm-steam 2.6s ease-out; }
.ta-pm-base { position: absolute; left: 150px; bottom: 9px; width: 260px; text-align: center; font: 700 17px/1.25 Georgia, "Times New Roman", serif; color: #17140d; text-shadow: 0 1px 0 rgba(255,250,220,.35); }
.ta-pm-cube { position: absolute; left: 246px; top: 12px; width: 68px; height: 68px; box-sizing: border-box; border: 5px solid; border-color: #d6ceb2 #756e58 #5d5745 #bab295; background: #a39b82; border-radius: 4px; box-shadow: 0 0 22px 6px #ffe9a8; animation: ta-pm-cube 1s ease-out; }
.ta-pz .ta-pm-cube img { width: 100% !important; height: 100% !important; border: none !important; }
.ta-pz button.ta-pm-take { position: absolute; left: 326px; top: 30px; font-weight: 700; color: #fff; background: #5b4a22; border-color: #e2b65c; }
.ta-pm-voice { position: absolute; left: 60px; right: 60px; top: 214px; padding: 12px 16px; text-align: center; font-size: 18px; font-style: italic; color: #ffe9e0; background: rgba(40,6,4,.88); border: 1px solid #b3402c; border-radius: 6px; }
.ta-pm-voice small { display: block; margin-top: 4px; font-size: 12px; font-style: normal; opacity: .8; }
.ta-pm-peep { position: absolute; inset: 0; }
.ta-pm-peep .beam { animation: ta-pm-beam 2.4s ease-in-out infinite alternate; }
.ta-pm-peep p { position: absolute; left: 40px; right: 40px; top: 456px; margin: 0; text-align: center; font: 700 23px/1.25 Georgia, "Times New Roman", serif; color: #d8cfae; text-shadow: 0 -1px 0 #000; }
.ta-pm-bar { display: flex; align-items: center; justify-content: center; gap: 14px; min-height: 66px; }
.ta-pm-water { display: flex; align-items: center; gap: 8px; padding: 4px 16px 4px 8px; cursor: grab; font-size: 15px; font-weight: 700; color: #fff; background: #23455c; border: 1px solid #6fc3ff; border-radius: 30px; }
.ta-pm-water:hover, .ta-pm-water.held { background: #2f617f; box-shadow: 0 0 10px #6fc3ff; }
.ta-pm-water:focus-visible { outline: 2px solid #e2b65c; }
.ta-pz .ta-pm-water img { width: 48px !important; height: 48px !important; border: none !important; pointer-events: none; }
.ta-pm-bar .ta-pz-status:empty { display: none; }
@keyframes ta-pm-steam { 0% { opacity: 0; transform: translateY(30px) scale(.4); } 25% { opacity: 1; } 100% { opacity: 0; transform: translateY(-60px) scale(1.7); } }
@keyframes ta-pm-cube { from { opacity: 0; transform: scale(.3); } }
@keyframes ta-pm-beam { from { opacity: .75; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .ta-pm-peep .beam { animation: none; } }
`;

/** @param {typeof ApplicationV2} Base  What definePuzzleWindow made. */
export const defineMaskWindow = (Base, board) => class MaskWindow extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-masks-theater" },
    position: { width: 586, height: "auto" }
  };

  boardWidth() { return 584; }

  boardHTML(def) {
    return `
        <div class="ta-pm-scene">${statueSVG(def.statue)}
          <div class="ta-pm-base" hidden>${esc(def.text.inscription)}</div>
          ${Object.entries(CUPS).map(([id, [x, y]]) => `<div class="ta-pm-limb" data-slot="${id}" tabindex="0" title="The statue's ${LIMBS[id]}" style="left:${x}px;top:${y}px"><i></i></div>`).join("")}
          <div class="ta-pm-cube" hidden><img src="${esc(def.statue)}" alt="The cube"></div><button type="button" class="ta-pm-take" data-do="take" hidden>Take the cube</button>
          <div class="ta-pm-voice" hidden>${esc(def.text.voice)}<small></small></div>
        </div>
      <div class="ta-pm-bar"><div class="ta-pz-status" aria-live="polite"></div></div>`;
  }

  gmHTML(def) {
    return `<div class="ta-pk-hint">${esc(def.text.gm)} <span data-looked></span></div>
      <div class="ta-pz-row"><button type="button" data-do="base"></button><button type="button" data-do="children">Nobody takes it: the su-monsters come</button></div>`;
  }

  built(root, def) {
    const water = document.createElement("div");
    water.className = "ta-pm-water";
    water.draggable = true;
    water.tabIndex = 0;
    water.setAttribute("role", "button");
    water.dataset.piece = "water";
    water.innerHTML = `<img src="${esc(def.water)}" alt="" draggable="false">Pour water`;
    this.pieces.set("water", water);
    root.querySelector(".ta-pm-bar").prepend(water);
  }

  accepts() { return board.read().phase === "statue"; }

  draw(state, fresh) {
    const { root } = this;
    const pouring = state.phase === "statue" && !state.solved;
    const water = this.pieces.get("water");
    water.hidden = !pouring;
    if (water.hidden && this.held) this.hold(null);
    const cube = state.phase !== "statue" && !state.solved;
    root.querySelector(".ta-pm-cube").hidden = root.querySelector(".ta-pm-take").hidden = !cube;
    root.querySelector(".ta-pm-base").hidden = !state.inscription;
    // The voice is in one head only.
    const voice = root.querySelector(".ta-pm-voice");
    voice.hidden = state.phase !== "cube" || !!state.solved || !(game.user.isGM || state.pourer === game.user.id);
    voice.querySelector("small").textContent = game.user.isGM ? `Only ${game.users.get(state.pourer)?.name ?? "the one who poured"} hears this.` : "Only you hear this.";
    root.classList.toggle("solved", !!state.solved);

    if (fresh?.kind === "steam") {
      const limb = root.querySelector(`[data-slot="${fresh.slot}"]`);
      limb.classList.remove("steam");
      void limb.offsetWidth;                         // starts the animation again
      limb.classList.add("steam");
    }
    const sound = { steam: "steam", cube: "glow", children: "slam", cursed: "glow", solved: "place" }[fresh?.kind];
    if (sound) playSound(sound);
  }

  statusText(def, state) {
    const { kind, by, slot, count } = state.event ?? {};
    return kind === "steam" ? `${by} pours water into the statue's ${LIMBS[slot]}. It hisses ${count ? `and turns into ${count === 1 ? "a figure" : `${count} figures`} of hot steam.` : "and is gone."}`
      : kind === "cube" ? `${by} pours water into the statue's ${LIMBS[slot]}. A stone cube appears on its head.`
      : kind === "children" ? "The portcullises slam shut. Four su-monsters cling to the statue."
      : kind === "cursed" ? `${by} takes the cube. The eyes of the masks light up.`
      : kind === "solved" ? `${by} takes the cube.` : "";
  }

  drawGM(state) {
    const { root } = this;
    const def = board.puzzle();
    const looked = Object.values(state.last).map(({ name, mask }) => `${name} (${def.pieces.find(p => p.id === mask)?.name.toLowerCase()})`).join(", ");
    root.querySelector("[data-looked]").textContent = `${looked ? `Last looked through: ${looked}.` : ""}${
      state.cursed && looked ? " Whoever did in the last hour: DC 15 Constitution, or 24 hours as that animal." : ""} Steam mephits so far: ${state.steam} of ${def.rule.steam} until dawn.`;
    const base = root.querySelector('[data-do="base"]');
    base.textContent = state.inscription ? "Hide the inscription on the base" : "Show the inscription on the base";
    base.classList.toggle("on", state.inscription);
    root.querySelector('[data-do="children"]').hidden = state.phase !== "cube" || !!state.solved;
  }

  action(button) {
    const what = button.dataset.do;
    if (what === "take") return board.move({ take: true });
    if (!game.user.isGM) return;
    if (what === "base") return board.change(state => ({ ...state, inscription: !state.inscription }));
    if (what === "children") {
      return board.change(state => (state.phase !== "cube" || state.solved ? null
        : { ...state, phase: "children", event: { n: (state.event?.n ?? 0) + 1, kind: "children" } }));
    }
  }
};

/** The view through one mask, `board.mask`. */
export const defineMaskView = (Base, board) => class MaskView extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-masks-theater" },
    position: { width: 586, height: "auto" }
  };

  get gmBar() { return false; }
  get title() { return `Through the ${board.mask.name.toLowerCase()} mask`; }
  boardWidth() { return 584; }

  boardHTML(def) {
    const { limb, inscription } = board.mask;
    return `<div class="ta-pm-scene">${statueSVG(def.statue)}
      <div class="ta-pm-peep">${peepSVG(limb)}<p>${esc(inscription)}</p></div></div>`;
  }
};
