import { esc } from "./choice-dialog.mjs";

/**
 * The GM's own items as treasure: dragged into the corners of the shrine, given a value and
 * confirmed once. What the shrine keeps is a copy of each, `{ id, corner, name, img, value,
 * data }`, `data` being the whole item; the one it came from is never touched.
 */

/** What the owner gives these for (2026-12-23), by name. The treasures are an illusion: cheap. */
const WORTH = {
  "lute": 35, "goggles of night": 60, "rope of climbing": 45,
  "longsword": 15, "ring of warmth": 70, "boots of elvenkind": 80,
  "pipes of haunting": 55, "gauntlets of ogre power": 120, "stone of good luck": 90,
  "battleaxe +1": 110, "cloak of protection": 130, "gem of brightness": 95,
  "staff of the python": 85, "bag of holding": 100, "shield": 10,
  "periapt of wound closure": 105, "bracers of archery": 75, "breastplate": 140,
  "ring of protection": 180, "winged boots": 160, "decanter of endless water": 50
};
const BY_RARITY = { common: 40, uncommon: 90, rare: 130, veryRare: 170, legendary: 200, artifact: 220 };
const DEAREST = 140;                 // of what is not magical

/** "+1 Battleaxe", "Battleaxe, +1" and "Battleaxe +1" are the same; "(Luckstone)" does not count. */
const plain = (name) => {
  const words = String(name).toLowerCase().replace(/\(.*?\)/g, " ").replace(/,/g, " ").split(/\s+/).filter(Boolean);
  return [...words.filter(w => !/^\+\d$/.test(w)), ...words.filter(w => /^\+\d$/.test(w))].join(" ");
};

/**
 * The value an item gets in the shrine, in gp. One that is not on the list gets one like it:
 * by its rarity, a little different for each name, or its own price if that is low already.
 * @param {{ name: string, system?: object }} item
 */
export function worth({ name, system = {} }, currencies = {}) {
  const key = plain(name);
  if (Object.hasOwn(WORTH, key)) return WORTH[key];
  const rare = BY_RARITY[system.rarity];
  if (rare) {
    const spread = [...key].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 997, 7) % 9 - 4;    // -4 to 4
    return rare + spread * 5;
  }
  const { value = 0, denomination = "gp" } = system.price ?? {};
  const price = Number(value) / (currencies[denomination]?.conversion || 1);
  return price > 0 ? Math.min(DEAREST, Math.max(1, Math.round(price))) : 5;
}

export const total = (pieces) => pieces.reduce((sum, p) => sum + (Number(p.value) || 0), 0);
export const gold = (value) => `${(Number(value) || 0).toLocaleString("en")} gp`;

/** An item as the shrine keeps it. */
export function treasureOf(item, corner, currencies) {
  const data = item.toObject();
  delete data.folder;
  const quantity = Number(item.system?.quantity) || 1;
  return {
    id: foundry.utils.randomID(), corner, data,
    name: quantity > 1 ? `${item.name} (${quantity})` : item.name,
    img: item.img, value: worth(item, currencies)
  };
}

export const LOOT_CSS = `
.ta-pl { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.ta-pl-corner { display: flex; flex-direction: column; gap: 6px; padding: 10px; border-radius: 6px; background: #241e13; box-shadow: inset 0 0 0 1px #4a4433; }
.ta-pl-corner.over { box-shadow: inset 0 0 0 2px #e2b65c; background: #3a2f1b; }
.ta-pl-corner > b { font-size: 14px; }
.ta-pl-corner > div { display: grid; gap: 6px; }
.ta-pl-slot { display: flex; align-items: center; gap: 7px; min-height: 44px; box-sizing: border-box; padding: 3px 5px; border-radius: 5px; background: #17130b; font-size: 13px; line-height: 1.15; }
.ta-pl-slot.empty { justify-content: center; border: 1px dashed #6d6246; background: none; color: #a99f86; }
.ta-pz .ta-pl-slot img { width: 36px !important; height: 36px !important; flex: none; object-fit: contain; border: none !important; pointer-events: none; }
.ta-pl-slot span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ta-pz .ta-pl-slot input { width: 54px; height: 28px; flex: none; padding: 0 4px; text-align: right; color: #ffd66e; background: #0e0b06; border: 1px solid #5d5641; }
.ta-pz .ta-pl-slot button { min-height: 0; width: 24px; height: 24px; padding: 0; flex: none; justify-content: center; }
.ta-pl-end { display: flex; flex-direction: column; justify-content: flex-end; gap: 8px; padding: 10px; }
.ta-pz .ta-pl-end button { flex: none; width: 100%; min-height: 40px; justify-content: center; font-size: 15px; }
`;

const SLOTS = 3;                     // empty places a corner starts with

/**
 * The GM's window for it. `board` has `corners` ([id, name]), `loot()`, the confirmed treasure, and
 * `confirm(pieces)`.
 */
export const defineLootView = (Base, board) => class LootView extends Base {
  static DEFAULT_OPTIONS = {
    window: { icon: "fa-solid fa-gem" },
    position: { width: 1062, height: "auto" }
  };

  draft = foundry.utils.deepClone(board.loot());

  get gmBar() { return false; }
  get title() { return "Items in the corners"; }
  get mostScale() { return 1.15; }
  boardWidth() { return 1060; }

  boardHTML() {
    return `<div class="ta-pl">${board.corners.map(([id, name]) => `<div class="ta-pl-corner" data-corner="${esc(id)}"><b>${esc(name)}</b><div data-list></div></div>`).join("")}
      <div class="ta-pl-end"><button type="button" class="main on" data-do="confirm">Confirm</button></div></div>`;
  }

  built(root) {
    for (const corner of root.querySelectorAll(".ta-pl-corner")) {
      corner.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.stopPropagation();
        corner.classList.add("over");
      });
      corner.addEventListener("dragleave", () => corner.classList.remove("over"));
      corner.addEventListener("drop", (event) => {
        event.preventDefault();
        event.stopPropagation();
        corner.classList.remove("over");
        return this.add(event, corner.dataset.corner);
      });
    }
    root.addEventListener("change", (event) => {
      const piece = this.draft.find(p => p.id === event.target.closest("[data-id]")?.dataset.id);
      if (piece) piece.value = Math.max(0, Math.round(Number(event.target.value) || 0));
    });
  }

  async add(event, corner) {
    const editor = foundry.applications.ux?.TextEditor?.implementation ?? TextEditor;
    const dropped = editor.getDragEventData(event);
    const item = dropped?.type === "Item" ? await Item.implementation.fromDropData(dropped) : null;
    if (!item) return ui.notifications.warn("Only items can be treasure.");
    this.draft.push(treasureOf(item, corner, CONFIG.DND5E?.currencies));
    this.draw();
  }

  draw() {
    for (const corner of this.root.querySelectorAll(".ta-pl-corner")) {
      const here = this.draft.filter(p => p.corner === corner.dataset.corner);
      const empty = Math.max(1, SLOTS - here.length);
      corner.querySelector("[data-list]").innerHTML = here.map(p => `<div class="ta-pl-slot" data-id="${esc(p.id)}"><img src="${esc(p.img)}" alt=""><span>${esc(p.name)}</span>
        <input type="number" min="0" value="${Number(p.value) || 0}" title="Value in gp" aria-label="Value in gp"><button type="button" data-do="remove" title="Remove" aria-label="Remove">&times;</button></div>`).join("")
        + `<div class="ta-pl-slot empty">Drop an item here</div>`.repeat(empty);
    }
  }

  action(button) {
    if (button.dataset.do === "confirm") return board.confirm(this.draft);
    if (button.dataset.do !== "remove") return;
    const { id } = button.closest("[data-id]").dataset;
    this.draft = this.draft.filter(p => p.id !== id);
    this.draw();
  }
};
