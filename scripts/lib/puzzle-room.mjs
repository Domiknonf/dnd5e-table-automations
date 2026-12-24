import { esc } from "./choice-dialog.mjs";
import { gold, total } from "./puzzle-loot.mjs";
import { drawVoice, voiceHTML } from "./puzzle-masks.mjs";
import { playSound } from "./puzzle-sounds.mjs";
import { itemsHTML } from "./puzzle-treasure.mjs";

/**
 * A place as whoever stands in it sees it: one wide picture, hung in front of the eye like the
 * wall of a room, which turns with the mouse. Its spots can be clicked, as in a point and click
 * game. What a room is made of is data (`rooms` of a puzzle in lib/puzzles.mjs):
 *
 * - `images`: the view as `base`, and what lies over it when the state says so (`looks` of its
 *   kind in the puzzle board): other pictures of the same view, or cut-outs of one.
 * - `angle` (of the puzzle): how many degrees across the pictures were taken with. The turning
 *   is only true to perspective with the right one.
 * - `spots`: `{ id, name, areas, at }` with outlines and the middle of the marker in percent of
 *   the picture, and what a click does: `opens` a place of the puzzle board, `closer` shows a
 *   picture large, `move` is a move of the puzzle, `shows` one of the `scenes`; `pour` (a limb)
 *   and `take` are Wongo's.
 * - `scenes`: other views from the same place, `{ images, spots }`, with `eyes` if it is through
 *   the eyes of a mask, and `move` if being there counts as one. `around` names the button that
 *   goes to the only one and back.
 * - `title` of the window, if not the puzzle's.
 */

const WIDTH = 1200;                  // of the view, 16:9
const HEIGHT = 675;
const SEEN = 80;                     // degrees across that are in view at once
const SPARE = 1.5;                   // degrees kept back, or a corner of the picture would show
const QUICK = 90;                    // ms the eye lags behind the mouse
const SLOW = 450;                    // and for the first glance
const rad = (degrees) => (degrees * Math.PI) / 180;
/** From the eye to the picture, in px. */
const DISTANCE = WIDTH / 2 / Math.tan(rad(SEEN / 2));

/** How large the picture hangs there and how far the view may turn each way. */
export function roomGeometry(angle) {
  const width = 2 * DISTANCE * Math.tan(rad(angle / 2));
  const height = (width * HEIGHT) / WIDTH;
  const degrees = (half) => (Math.atan(half / DISTANCE) * 180) / Math.PI;
  return {
    width, height,
    yaw: Math.max(0, degrees(width / 2) - degrees(WIDTH / 2) - SPARE),
    // Turned to the side, a corner reaches further up and down than the middle: half is safe.
    pitch: Math.max(0, (degrees(height / 2) - degrees(HEIGHT / 2)) / 2)
  };
}

export const ROOM_CSS = `
.ta-pr-view { position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: clip; border-radius: 4px; background: #0b0a07; perspective: ${DISTANCE.toFixed(2)}px; box-shadow: 0 0 0 3px #0b0a07; }
.ta-pr-wall[hidden], .ta-pr-spot[hidden], .ta-pr-mark[hidden] { display: none !important; }
.ta-pr-eyes { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; will-change: transform; animation: ta-pr-eyes .6s ease-out; }
.ta-pr-eyes[hidden] { display: none; }
@keyframes ta-pr-eyes { from { opacity: 0; transform: scale(1.5); } }
.ta-pz button.ta-pr-turn, .ta-pz button.ta-pr-leave { position: absolute; right: 18px; display: grid; place-items: center; padding: 0; border-radius: 50%; color: #ffe2a0; background: rgba(20,15,8,.72); border: 2px solid #8a6b36; }
.ta-pz button.ta-pr-turn { bottom: 16px; width: 72px; height: 72px; font-size: 32px; }
.ta-pz button.ta-pr-leave { top: 14px; width: 48px; height: 48px; font-size: 24px; }
.ta-pz button.ta-pr-turn[hidden], .ta-pz button.ta-pr-leave[hidden] { display: none; }
.ta-pz button.ta-pr-turn:hover, .ta-pz button.ta-pr-leave:hover { background: rgba(60,44,20,.85); }
.ta-pr-wall .ta-pm-steam { position: absolute; width: 190px; height: 240px; margin: -190px 0 0 -95px; }
.ta-pr-view .ta-pm-voice { bottom: 84px; width: 560px; margin-left: -280px; font-size: 22px; }
.ta-pr-wall { position: absolute; left: 50%; top: 50%; will-change: transform; }
.ta-pz .ta-pr-wall img { position: absolute; inset: 0; width: 100% !important; height: 100% !important; max-width: none; margin: 0; border: none !important; opacity: 0; visibility: hidden; transition: opacity 1.4s, visibility 1.4s; pointer-events: none; }
.ta-pz .ta-pr-wall img.on { opacity: 1; visibility: visible; }
.ta-pr-wall svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.ta-pr-spot { cursor: pointer; outline: none; }
.ta-pr-spot polygon { fill: transparent; stroke: transparent; stroke-width: 3; stroke-linejoin: round; vector-effect: non-scaling-stroke; transition: fill .2s, stroke .2s; }
.ta-pr-spot:hover polygon, .ta-pr-spot:focus-visible polygon { fill: rgba(255,214,110,.13); stroke: rgba(255,222,140,.85); }
.ta-pr-mark { position: absolute; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 50%; background: rgba(255,232,170,.9); box-shadow: 0 0 0 1.5px #2a2010; pointer-events: none; }
.ta-pr-mark::after { content: ""; position: absolute; inset: -9px; border-radius: 50%; border: 2.5px solid #ffe9ad; animation: ta-pr-ring 2.4s ease-out infinite; will-change: transform, opacity; }
@keyframes ta-pr-ring { from { transform: scale(.4); opacity: 1; } to { transform: scale(1.7); opacity: 0; } }
.ta-pr-said { position: absolute; left: 0; right: 0; bottom: 26px; text-align: center; font-size: 22px; font-style: italic; color: #fff3d6; text-shadow: 0 0 4px #000, 0 0 10px #000, 0 2px 2px #000; opacity: 0; transition: opacity .5s; pointer-events: none; }
.ta-pr-said.on { opacity: 1; }
.ta-pz button.ta-pr-bag { position: absolute; left: 18px; bottom: 16px; width: 92px; height: 92px; padding: 6px; border-radius: 50%; background: rgba(20,15,8,.72); border: 2px solid #8a6b36; }
.ta-pz button.ta-pr-bag:hover { background: rgba(60,44,20,.85); }
.ta-pz .ta-pr-bag img, .ta-pouch img { width: 100% !important; height: 100% !important; border: none !important; pointer-events: none; }
.ta-pr-count { position: absolute; right: -4px; top: -4px; min-width: 26px; height: 26px; box-sizing: border-box; padding: 0 6px; border-radius: 13px; display: grid; place-items: center; background: #d9a941; color: #221806; font-size: 16px; font-weight: 700; }
.ta-pr-count[hidden] { display: none; }
.ta-pr-close { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(8,6,3,.86); cursor: zoom-out; opacity: 0; visibility: hidden; transition: opacity .3s, visibility .3s; }
.ta-pr-close.on { opacity: 1; visibility: visible; }
.ta-pz .ta-pr-close img { max-width: 1120px; max-height: 630px; width: auto; height: auto; border: none !important; border-radius: 4px; box-shadow: 0 0 0 5px #4b4636, 0 0 40px #000; }
.ta-pz .ta-pr-close button { position: absolute; right: 16px; top: 14px; width: 44px; height: 44px; justify-content: center; font-size: 22px; border-radius: 50%; }
@media (prefers-reduced-motion: reduce) { .ta-pr-mark::after { animation: none; } }

.ta-pb { display: grid; gap: 14px; }
.ta-pb .ta-pt-item { cursor: pointer; }

.ta-pouch, .ta-eye { position: fixed; z-index: 70; min-height: 0; margin: 0; display: grid; place-items: center; border-radius: 50%; border: 2px solid #8a6b36; background: rgba(20,15,8,.82); color: #ffe2a0; cursor: pointer; }
.ta-pouch { width: 64px; height: 64px; padding: 5px; touch-action: none; }
.ta-eye { left: 50%; top: 16vh; width: 96px; height: 96px; margin-left: -48px; font-size: 46px; box-shadow: 0 0 0 0 rgba(255,214,110,.7); animation: ta-eye 2s ease-out infinite; }
.ta-pouch:hover, .ta-eye:hover { background: rgba(60,44,20,.94); border-color: #e2b65c; }
@keyframes ta-eye { to { box-shadow: 0 0 0 26px rgba(255,214,110,0); } }
`;

const points = (area) => area.map(([x, y]) => `${x},${y}`).join(" ");
/** Percent of the picture as the units of the drawing over it. */
const RATIO = HEIGHT / WIDTH;
const flat = ([x, y]) => [x, +(y * RATIO).toFixed(2)];

const spotHTML = ({ id, name, areas }) => `
  <g class="ta-pr-spot" role="button" tabindex="0" data-do="spot" data-spot="${esc(id)}" aria-label="${esc(name)}"><title>${esc(name)}</title>
    ${areas.map(area => `<polygon points="${points(area.map(flat))}"/>`).join("")}</g>`;
/**
 * The markers are elements of their own, not part of the drawing: a pulse inside the SVG has the
 * browser paint the whole picture anew for every frame.
 */
const markHTML = ({ id, at: [x, y] }) => `<i class="ta-pr-mark" data-mark="${esc(id)}" style="left:${x}%;top:${y}%"></i>`;
const steamHTML = ({ pour, at: [x, y] }) => `<i class="ta-pm-steam" data-steam="${pour}" style="left:${x}%;top:${y}%"></i>`;
/** The inside of a mask in front of one's face: two holes that meet over the nose. */
const EYES = "M30 340C26 170 170 40 390 34C480 32 540 48 600 48C660 48 720 32 810 34C1030 40 1174 170 1170 340C1166 520 990 622 830 606C716 594 668 500 600 474C532 500 484 594 370 606C210 622 34 520 30 340Z";
const eyesSVG = `<svg class="ta-pr-eyes" viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true" hidden>
  <path d="M0 0H${WIDTH}V${HEIGHT}H0Z${EYES}" fill="#14110b" fill-rule="evenodd"/>
  ${[[46, 0.35], [26, 0.45], [10, 0.7]].map(([w, o]) => `<path d="${EYES}" fill="none" stroke="#0d0b07" stroke-width="${w}" opacity="${o}"/>`).join("")}
  <path d="${EYES}" fill="none" stroke="#5a5038" stroke-width="3" opacity=".8"/></svg>`;

/**
 * The view for one creature. `board` has `who`, `open(place)`, `openBag()`, `looks(state)` (which
 * pictures show), `can(spot, state)` and `near(event)` (is it noticed here?) besides what every puzzle window works with.
 */
export const defineRoomView = (Base, board) => class RoomView extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-eye" },
    position: { width: WIDTH + 26, height: "auto" }
  };

  get gmBar() { return false; }
  get title() { return board.room.title ?? super.title; }
  boardWidth() { return WIDTH + 24; }
  /** The scene one is looking at: "main", or one of the room's `scenes`. */
  scene = "main";

  boardHTML(def) {
    const { angle, bag } = def;
    const { room } = board;
    this.scene = "main";
    this.turn = roomGeometry(angle);
    const { width, height } = this.turn;
    const wall = ([id, { images, spots }]) => `
      <div class="ta-pr-wall" data-scene="${id}" ${id === "main" ? "" : "hidden"} style="width:${width.toFixed(1)}px;height:${height.toFixed(1)}px;margin:${(-height / 2).toFixed(1)}px 0 0 ${(-width / 2).toFixed(1)}px">
        ${Object.entries(images).map(([look, src]) => `<img src="${esc(src)}" alt="" data-look="${look}" draggable="false">`).join("")}
        <svg viewBox="0 0 100 ${100 * RATIO}">${spots.map(spotHTML).join("")}</svg>
        ${spots.map(markHTML).join("")}${spots.filter(s => s.pour).map(steamHTML).join("")}
      </div>`;
    return `<div class="ta-pr-view">
      ${Object.entries({ main: room, ...room.scenes }).map(wall).join("")}
      ${eyesSVG}
      <div class="ta-pr-said" aria-live="polite"></div>
      ${room.spots.some(s => s.pour) ? voiceHTML(def) : ""}
      ${bag ? `<button type="button" class="ta-pr-bag" data-do="bag" title="Your bag" aria-label="Your bag"><img src="${esc(bag)}" alt=""><span class="ta-pr-count" hidden></span></button>` : ""}
      ${room.around ? `<button type="button" class="ta-pr-turn" data-do="around" title="${esc(room.around)}" aria-label="${esc(room.around)}"><i class="fa-solid fa-rotate" aria-hidden="true"></i></button>` : ""}
      <button type="button" class="ta-pr-leave" data-do="leave" aria-label="Back" hidden>&times;</button>
      <div class="ta-pr-close" data-do="back"><img alt="" draggable="false"><button type="button" data-do="back" aria-label="Back">&times;</button></div>
    </div>`;
  }

  built(root) {
    const view = root.querySelector(".ta-pr-view");
    this.wall = root.querySelector(`[data-scene="main"]`);
    // The mouse only says where to look. Turning there is one step per frame (turnHead), not a CSS
    // transition: every move of the mouse started that anew, and the picture hardly moved (live, 0.34.0).
    view.addEventListener("pointermove", (event) => {
      const box = view.getBoundingClientRect();
      this.look((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, QUICK);
    });
    // A glance from the left to the middle shows that there is more to see at the sides.
    this.eye = { x: 0, y: 0.5 };
    this.aim(this.eye);
    setTimeout(() => this.goal ?? this.look(0.5, 0.5, SLOW), 250);
  }

  /** Where to look, `x` and `y` from 0 to 1 across the view. `pace` is how many ms most of the way takes. */
  look(x, y, pace) {
    const part = (n) => Math.min(1, Math.max(0, n));
    this.goal = { x: part(x), y: part(y), pace };
    this.turning ??= requestAnimationFrame((now) => this.turnHead(now, now - 16));
  }

  turnHead(now, before) {
    this.turning = null;
    if (!this.wall?.isConnected) return;
    const { goal, eye } = this;
    // The same speed at any frame rate; after a hitch it goes on from where it was.
    const step = 1 - Math.exp(-Math.min(50, now - before) / goal.pace);
    eye.x += (goal.x - eye.x) * step;
    eye.y += (goal.y - eye.y) * step;
    const there = Math.hypot(goal.x - eye.x, goal.y - eye.y) < 0.0005;
    if (there) Object.assign(eye, { x: goal.x, y: goal.y });
    this.aim(eye);
    if (!there) this.turning = requestAnimationFrame((next) => this.turnHead(next, now));
  }

  aim({ x, y }) {
    const turned = (part, most) => ((part - 0.5) * 2 * most).toFixed(3);
    const near = DISTANCE.toFixed(2);
    this.wall.style.transform = `translateZ(${near}px) rotateX(${-turned(y, this.turn.pitch)}deg) rotateY(${turned(x, this.turn.yaw)}deg) translateZ(-${near}px)`;
  }

  draw(state, fresh) {
    const { root } = this;
    const looks = board.looks(state);
    for (const img of root.querySelectorAll("[data-look]")) img.classList.toggle("on", looks.includes(img.dataset.look));
    for (const spot of board.room.spots) {
      const hidden = !board.can(spot, state);
      for (const part of root.querySelectorAll(`[data-scene="main"] :is([data-spot="${spot.id}"], [data-mark="${spot.id}"])`)) part.toggleAttribute("hidden", hidden);
    }
    const count = root.querySelector(".ta-pr-count");
    if (count) {
      const has = board.secret()[board.who.id]?.pieces.length ?? 0;
      count.hidden = !has;
      count.textContent = has;
    }
    drawVoice(root, state);
    if (fresh?.kind === "steam") {
      const steam = root.querySelector(`[data-steam="${fresh.slot}"]`);
      steam?.classList.remove("steam");
      void steam?.offsetWidth;                       // starts the animation again
      steam?.classList.add("steam");
    }
    if (!fresh || !board.near(fresh)) return;
    const said = board.said(fresh);
    if (said) this.say(said);
    const sound = board.sounds[fresh.kind];
    if (sound && !board.heard()) playSound(sound);
  }

  say(text) {
    const line = this.root.querySelector(".ta-pr-said");
    line.textContent = text;
    line.classList.add("on");
    clearTimeout(this.saying);
    this.saying = setTimeout(() => line.classList.remove("on"), 5000);
  }

  /** Puts away what is shown large, or goes back to where one stood. False if there is nothing of either. */
  back() {
    const closer = this.root?.querySelector(".ta-pr-close.on");
    closer?.classList.remove("on");
    if (closer) return true;
    if (!this.root || this.scene === "main") return false;
    this.go("main");
    return true;
  }

  /** Looks at another scene of this place. */
  go(scene) {
    const { root } = this;
    this.scene = scene;
    const { eyes, move } = board.room.scenes?.[scene] ?? {};
    for (const wall of root.querySelectorAll(".ta-pr-wall")) wall.hidden = wall.dataset.scene !== scene;
    this.wall = root.querySelector(`[data-scene="${scene}"]`);
    // An <svg> has no `hidden` of its own.
    root.querySelector(".ta-pr-eyes").toggleAttribute("hidden", !eyes);
    root.querySelector(".ta-pr-leave").hidden = scene === "main" || !!board.room.around;
    this.aim(this.eye);
    if (move) board.move(move);
  }

  action(button) {
    const closer = this.root.querySelector(".ta-pr-close");
    const what = button.dataset.do;
    if (what === "back") return this.back();
    if (what === "leave") return this.go("main");
    if (what === "around") return this.go(this.scene === "main" ? Object.keys(board.room.scenes)[0] : "main");
    if (what === "bag") return board.openBag();
    const spot = board.room.spots.find(s => s.id === button.dataset.spot);
    if (spot?.opens) return board.open(spot.opens);
    if (spot?.shows) return this.go(spot.shows);
    if (spot?.pour) return board.move({ piece: "water", slot: spot.pour });
    if (spot?.take) return board.move({ take: true });
    if (spot?.move) return board.move(spot.move);
    if (!spot?.closer) return;
    closer.querySelector("img").src = spot.closer;
    closer.classList.add("on");
  }
};

/** What is in the bags of this user's creatures, wherever they are. Only for looking. */
export const defineBagView = (Base, board) => class BagView extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-sack" },
    position: { width: 566, height: "auto" }
  };

  get gmBar() { return false; }
  get title() { return "Your bag"; }
  boardWidth() { return 564; }
  /** A small window stays small: it is only a look into a bag. */
  get mostScale() { return 1.2; }

  boardHTML() { return `<div class="ta-pb"></div>`; }

  draw() {
    const { pieces } = board.puzzle();
    const bags = board.bags().map(bag => ({ name: bag.name, has: pieces.filter(p => bag.pieces.includes(p.id)) })).filter(bag => bag.has.length);
    this.root.querySelector(".ta-pb").innerHTML = bags.map(({ name, has }) =>
      `<div class="ta-pt-bag"><header><span>${esc(name)}'s bag</span><span>${gold(total(has))}</span></header>${itemsHTML(has, "look", "Look at it")}</div>`).join("")
      || `<div class="ta-pt-bag"><div class="ta-pt-empty">Your bag is empty.</div></div>`;
  }

  action(button) {
    const piece = board.puzzle().pieces.find(p => p.id === button.dataset.piece);
    if (piece) return board.look(piece);
  }
};

/** The eye on the screen of whoever stands where there is something to see; without `open` it goes. */
export function drawEye(open) {
  document.getElementById("ta-eye")?.remove();
  if (!open) return;
  const eye = document.createElement("button");
  eye.id = "ta-eye";
  eye.type = "button";
  eye.className = "ta-eye";
  eye.title = "Look around";
  eye.setAttribute("aria-label", "Look around");
  eye.innerHTML = `<i class="fa-solid fa-eye" aria-hidden="true"></i>`;
  eye.addEventListener("click", open);
  document.body.append(eye);
}

/**
 * The bag on the screen of a player who carries something: a click looks into it, dragging puts
 * it elsewhere. `place` is `{ get, set }` for where it was left, `[left, top]` as parts of the screen.
 */
export function drawPouch({ count, img, place, open }) {
  let pouch = document.getElementById("ta-pouch");
  if (!count) return pouch?.remove();
  if (!pouch) {
    pouch = document.createElement("button");
    pouch.id = "ta-pouch";
    pouch.type = "button";
    pouch.className = "ta-pouch";
    pouch.title = "Your bag";
    pouch.innerHTML = `<img src="${esc(img)}" alt="" draggable="false"><span class="ta-pr-count"></span>`;
    const put = ([x, y]) => {
      pouch.style.left = `min(${(x * 100).toFixed(2)}vw, calc(100vw - 72px))`;
      pouch.style.top = `min(${(y * 100).toFixed(2)}vh, calc(100vh - 72px))`;
    };
    let from = null, at = null;
    pouch.addEventListener("pointerdown", (event) => {
      const box = pouch.getBoundingClientRect();
      from = { x: event.clientX, y: event.clientY, dx: event.clientX - box.left, dy: event.clientY - box.top };
      at = null;
      pouch.setPointerCapture(event.pointerId);
    });
    pouch.addEventListener("pointermove", (event) => {
      if (!from || (!at && Math.hypot(event.clientX - from.x, event.clientY - from.y) < 6)) return;
      at = [Math.max(0, event.clientX - from.dx) / window.innerWidth, Math.max(0, event.clientY - from.dy) / window.innerHeight];
      put(at);
    });
    pouch.addEventListener("pointerup", () => {
      from = null;
      if (at) place.set(at);
    });
    pouch.addEventListener("click", () => {
      if (!at) open();
      at = null;
    });
    put(place.get());
    document.body.append(pouch);
  }
  pouch.querySelector(".ta-pr-count").textContent = count;
}
