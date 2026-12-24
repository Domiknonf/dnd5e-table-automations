import { esc } from "./choice-dialog.mjs";
import { cubeThere, LIMBS, maskLooks } from "./puzzle-shrine-rules.mjs";
import { playSound } from "./puzzle-sounds.mjs";

/**
 * The puzzle window's fourth kind: the statue with its four cupped limbs, for the GM and, if
 * the GM shows it, for everybody. What one sees standing in the shrine, at the statue or behind
 * one of the masks, are the rooms of lib/puzzle-room.mjs.
 */

const SIZE = { width: 1000, height: 562 };

/** What just happened at the statue, for everybody who sees it. */
export function maskNotice({ event }) {
  const { kind, by, slot, count } = event ?? {};
  return kind === "steam" ? `${by} pours water into the statue's ${LIMBS[slot]}. It hisses ${count ? `and turns into ${count === 1 ? "a figure" : `${count} figures`} of hot steam.` : "and is gone."}`
    : kind === "cube" ? `${by} pours water into the statue's ${LIMBS[slot]}. A stone cube appears on its head.`
    : kind === "children" ? "The portcullises slam shut. Four su-monsters cling to the statue."
    : kind === "cursed" ? `${by} takes the cube. The eyes of the masks light up.`
    : kind === "solved" ? `${by} takes the cube.` : "";
}
export const MASK_SOUNDS = { steam: "steam", cube: "glow", children: "slam", cursed: "glow", solved: "place" };

/** The voice is in one head only: that of the one who poured. The GM may read along. */
export const hearsVoice = (state) => state.phase === "cube" && !state.solved && (game.user.isGM || state.pourer === game.user.id);
export const voiceHTML = (def) => `<div class="ta-pm-voice" hidden>${esc(def.text.voice)}<small></small></div>`;
export function drawVoice(root, state) {
  const voice = root.querySelector(".ta-pm-voice");
  if (!voice) return;
  voice.hidden = !hearsVoice(state);
  voice.querySelector("small").textContent = game.user.isGM ? `Only ${game.users.get(state.pourer)?.name ?? "the one who poured"} hears this.` : "Only you hear this.";
}

/**
 * Water poured or a cube taken cannot be undone, so the one who clicked is asked first (the
 * owner's wish). Everything else needs no question.
 */
export async function confirmMask({ piece, slot, take }) {
  if (!take && piece !== "water") return true;
  const side = /right/.test(slot) ? "left" : "right";
  return !!await foundry.applications.api.DialogV2.confirm({
    window: { title: take ? "Take the cube?" : "Pour the water?" },
    content: take ? "<p>Do you really take the cube from the statue's head?</p>"
      : `<p>Do you really pour water into the statue's <b>${LIMBS[slot]}</b>?</p><p>That is the one on the ${side}, seen from the front.</p>`,
    yes: { label: take ? "Take it" : "Pour" }, no: { label: "Cancel", default: true }, rejectClose: false, modal: true
  });
}

export const MASK_CSS = `
.ta-pm-scene { position: relative; height: ${SIZE.height}px; overflow: hidden; border-radius: 4px; background: #0b0a07; box-shadow: 0 0 0 3px #0b0a07; }
.ta-pz .ta-pm-scene > img { position: absolute; inset: 0; width: 100% !important; height: 100% !important; border: none !important; opacity: 0; transition: opacity 1.2s; pointer-events: none; }
.ta-pz .ta-pm-scene > img.on { opacity: 1; }
.ta-pm-limb { position: absolute; width: 100px; height: 96px; margin: -48px 0 0 -50px; border-radius: 40px; }
.ta-pz.holding .ta-pm-limb { cursor: pointer; box-shadow: 0 0 0 3px #6fc3ff, 0 0 14px #6fc3ff; }
.ta-pm-limb.over, .ta-pz.holding .ta-pm-limb:hover { background: rgba(111,195,255,.35); }
.ta-pm-limb:focus-visible { outline: 2px solid #e2b65c; }
.ta-pm-steam { opacity: 0; pointer-events: none; background: radial-gradient(ellipse at 50% 80%, rgba(255,255,255,.95), transparent 60%); filter: blur(5px); }
.ta-pm-limb .ta-pm-steam { position: absolute; inset: -70px 0 40px; }
.steam .ta-pm-steam, .ta-pm-steam.steam { animation: ta-pm-steam 2.6s ease-out; }
.ta-pz button.ta-pm-take { position: absolute; left: 540px; top: 84px; font-weight: 700; color: #fff; background: #5b4a22; border-color: #e2b65c; }
.ta-pm-voice { position: absolute; left: 50%; width: 460px; margin-left: -230px; box-sizing: border-box; bottom: 20px; padding: 12px 16px; text-align: center; font-size: 18px; font-style: italic; color: #ffe9e0; background: rgba(40,6,4,.88); border: 1px solid #b3402c; border-radius: 6px; }
.ta-pm-voice small { display: block; margin-top: 4px; font-size: 12px; font-style: normal; opacity: .8; }
.ta-pm-german { align-items: center; }
.ta-pm-bar { display: flex; align-items: center; justify-content: center; gap: 14px; min-height: 66px; }
.ta-pm-water { display: flex; align-items: center; gap: 8px; padding: 4px 16px 4px 8px; cursor: grab; font-size: 15px; font-weight: 700; color: #fff; background: #23455c; border: 1px solid #6fc3ff; border-radius: 30px; }
.ta-pm-water:hover, .ta-pm-water.held { background: #2f617f; box-shadow: 0 0 10px #6fc3ff; }
.ta-pm-water:focus-visible { outline: 2px solid #e2b65c; }
.ta-pz .ta-pm-water img { width: 48px !important; height: 48px !important; border: none !important; pointer-events: none; }
.ta-pm-bar .ta-pz-status:empty { display: none; }
@keyframes ta-pm-steam { 0% { opacity: 0; transform: translateY(30px) scale(.4); } 25% { opacity: 1; } 100% { opacity: 0; transform: translateY(-60px) scale(1.7); } }
`;

/** Where something is written: at the four masks and at the statue. */
const places = (def) => [...def.pieces.map(p => p.id), "statue"];

/** @param {typeof ApplicationV2} Base  What definePuzzleWindow made. */
export const defineMaskWindow = (Base, board) => class MaskWindow extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-masks-theater" },
    position: { width: SIZE.width + 26, height: "auto" }
  };

  boardWidth() { return SIZE.width + 24; }

  boardHTML(def) {
    const { images, spots } = def.rooms.statue;
    return `
        <div class="ta-pm-scene">${Object.entries(images).map(([id, src]) => `<img src="${esc(src)}" alt="" data-look="${id}" draggable="false">`).join("")}
          ${spots.filter(s => s.pour).map(({ pour, name, at: [x, y] }) => `<div class="ta-pm-limb" data-slot="${pour}" tabindex="0" title="${esc(name)}" style="left:${x}%;top:${y}%"><i class="ta-pm-steam"></i></div>`).join("")}
          <button type="button" class="ta-pm-take" data-do="take" hidden>Take the cube</button>
          ${voiceHTML(def)}
        </div>
      <div class="ta-pm-bar"><div class="ta-pz-status" aria-live="polite"></div></div>`;
  }

  gmHTML(def) {
    return `<div class="ta-pk-hint">${esc(def.text.gm)} <span data-looked></span></div>
      <div class="ta-pz-row ta-pm-german"><span>Inscriptions in German:</span>${
        [...def.pieces, { id: "statue", name: "Statue" }].map(({ id, name }) => `<button type="button" data-do="german" data-place="${id}">${esc(name)}</button>`).join("")
      }<button type="button" data-do="german" data-place="all">All</button></div>
      <div class="ta-pz-row"><button type="button" data-do="children">Nobody takes it: the su-monsters come</button></div>`;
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
    root.querySelector(".ta-pm-take").hidden = !cubeThere(state);
    const looks = maskLooks(state, "statue");
    for (const img of root.querySelectorAll("[data-look]")) img.classList.toggle("on", looks.includes(img.dataset.look));
    drawVoice(root, state);
    root.classList.toggle("solved", !!state.solved);

    if (fresh?.kind === "steam") {
      const limb = root.querySelector(`[data-slot="${fresh.slot}"]`);
      limb.classList.remove("steam");
      void limb.offsetWidth;                         // starts the animation again
      limb.classList.add("steam");
    }
    const sound = MASK_SOUNDS[fresh?.kind];
    if (sound) playSound(sound);
  }

  statusText(def, state) { return maskNotice(state); }

  drawGM(state) {
    const { root } = this;
    const def = board.puzzle();
    const looked = Object.values(state.last).map(({ name, mask }) => `${name} (${def.pieces.find(p => p.id === mask)?.name.toLowerCase()})`).join(", ");
    root.querySelector("[data-looked]").textContent = `${looked ? `Last looked through: ${looked}.` : ""}${
      state.cursed && looked ? " Whoever did in the last hour: DC 15 Constitution, or 24 hours as that animal." : ""} Steam mephits so far: ${state.steam} of ${def.rule.steam} until dawn.`;
    const { translated = [] } = state;
    for (const button of root.querySelectorAll('[data-do="german"]')) {
      const { place } = button.dataset;
      button.classList.toggle("on", place === "all" ? places(def).every(id => translated.includes(id)) : translated.includes(place));
    }
    root.querySelector('[data-do="children"]').hidden = state.phase !== "cube" || !!state.solved;
  }

  action(button) {
    const what = button.dataset.do;
    if (what === "take") return board.move({ take: true });
    if (!game.user.isGM) return;
    if (what === "german") {
      const { place } = button.dataset;
      return board.change(({ translated = [], ...state }) => {
        const all = places(board.puzzle());
        const now = place === "all" ? (all.every(id => translated.includes(id)) ? [] : all)
          : translated.includes(place) ? translated.filter(id => id !== place) : [...translated, place];
        return { ...state, translated: now };
      });
    }
    if (what === "children") {
      return board.change(state => (state.phase !== "cube" || state.solved ? null
        : { ...state, phase: "children", event: { n: (state.event?.n ?? 0) + 1, kind: "children" } }));
    }
  }
};
