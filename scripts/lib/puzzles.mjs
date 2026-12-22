import { MODULE_ID } from "../const.mjs";

/**
 * The puzzles of the puzzle board (automations/puzzle-board.mjs), by id. SPOILERS.
 *
 * `rule.centre` belongs in the middle slot, each pair in `rule.rivals` straight across
 * the middle from each other (lib/puzzle-rules.mjs). `shock` is the damage the GM can
 * roll after a wrong piece. `slab` is the picture behind the slots.
 */
const art = (name) => `modules/${MODULE_ID}/assets/puzzles/${name}.svg`;
const cube = (id, name) => ({ id, name, img: art(id) });

export const PUZZLES = {
  // Tomb of Annihilation, chapter 5, area 4A.
  tombOfTheNineGods: {
    title: "Stone Slab",
    cols: 3,
    rows: 3,
    slab: art("skull-slab"),
    pieces: [
      cube("ijin", "I'jin"), cube("kubazan", "Kubazan"), cube("moa", "Moa"),
      cube("nangnang", "Nangnang"), cube("obolaka", "Obo'laka"), cube("papazotl", "Papazotl"),
      cube("shagambi", "Shagambi"), cube("unkh", "Unkh"), cube("wongo", "Wongo")
    ],
    rule: {
      centre: "unkh",
      rivals: [["ijin", "obolaka"], ["kubazan", "papazotl"], ["moa", "wongo"], ["nangnang", "shagambi"]]
    },
    shock: { formula: "4d8", type: "lightning", area: "within 20 ft of the door" },
    text: {
      intro: "Nine cube-shaped cavities, cut into the stone.",
      none: "You have no cubes yet.",
      shock: "Lightning erupts from the cube. All cubes drop out.",
      solved: "The cubes flare with light and are gone. The slab slides up into the ceiling."
    }
  }
};
