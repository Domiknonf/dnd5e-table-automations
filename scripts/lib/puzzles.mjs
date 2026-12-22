import { MODULE_ID } from "../const.mjs";

/**
 * The puzzles of the puzzle board (automations/puzzle-board.mjs), by id. SPOILERS.
 *
 * `kind` is "cubes" (the default) or "keys".
 *
 * Cubes: `rule.centre` belongs in the middle slot, each pair in `rule.rivals` straight across
 * the middle from each other (lib/puzzle-rules.mjs). `shock` is the damage the GM can
 * roll after a wrong piece. `slab` is the picture behind the slots.
 *
 * Keys: `teeth` maps a position along the shaft (0-11) to a length (1-3). Laid over each
 * other, the longest tooth at each position is what one sees; the workshop key with
 * exactly that outline is the right one (a test holds the data to it). `flipped` keys
 * start with their teeth up; a stack only shows its outline with all of them one way.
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
   },

  // Tomb of Annihilation, chapter 3, area 8 (the shrine of Unkh). The ten workshop keys,
  // keys lying upside down and the harmless first mistake are the owner's; the book has hundreds, and no warning.
  unkhKeys: {
    kind: "keys",
    title: "The Snail's Keyhole",
    statue: art("unkh"),
    pieces: [
      { id: "niche1", teeth: { 0: 2, 5: 1, 9: 3 } },
      { id: "niche2", teeth: { 2: 3, 5: 2 }, flipped: true },
      { id: "niche3", teeth: { 0: 1, 7: 2, 11: 1 } },
      { id: "niche4", teeth: { 3: 1, 9: 1, 11: 3 }, flipped: true },
      { id: "niche5", teeth: { 2: 1, 7: 3 }, flipped: true },
      { id: "niche6", teeth: { 3: 2, 10: 1 } },
      { id: "shop1", name: "1", teeth: { 0: 2, 2: 3, 3: 2, 5: 2, 7: 3, 9: 3, 11: 3 }, flipped: true },
      { id: "shop2", name: "2", teeth: { 0: 2, 2: 3, 3: 2, 5: 1, 7: 3, 9: 3, 10: 1, 11: 3 } },
      { id: "shop3", name: "3", teeth: { 0: 3, 2: 3, 3: 2, 5: 2, 7: 3, 9: 3, 10: 1, 11: 3 } },
      { id: "shop4", name: "4", teeth: { 0: 2, 2: 3, 3: 2, 5: 2, 7: 3, 9: 3, 10: 1, 11: 3 }, flipped: true },
      { id: "shop5", name: "5", teeth: { 0: 1, 2: 3, 3: 2, 5: 2, 7: 3, 9: 3, 10: 1, 11: 3 }, flipped: true },
      { id: "shop6", name: "6", teeth: { 0: 2, 2: 3, 3: 2, 5: 2, 7: 3, 8: 1, 9: 3, 10: 1, 11: 3 } },
      { id: "shop7", name: "7", teeth: { 0: 2, 2: 3, 3: 2, 5: 2, 7: 2, 9: 3, 10: 1, 11: 3 }, flipped: true },
      { id: "shop8", name: "8", teeth: { 0: 2, 2: 3, 3: 2, 5: 2, 7: 3, 9: 3, 10: 2, 11: 3 } },
      { id: "shop9", name: "9", teeth: { 0: 2, 2: 3, 3: 2, 5: 3, 7: 3, 9: 3, 10: 1, 11: 3 } },
      { id: "shop10", name: "10", teeth: { 0: 2, 2: 3, 3: 1, 5: 2, 7: 3, 9: 1, 10: 1, 11: 3 }, flipped: true }
    ],
    rule: {
      keys: ["niche1", "niche2", "niche3", "niche4", "niche5", "niche6"],
      workshop: ["shop1", "shop2", "shop3", "shop4", "shop5", "shop6", "shop7", "shop8", "shop9", "shop10"],
      rows: 6, right: "shop4", warnings: 1
    },
    shock: { formula: "6d10", type: "radiant", area: "everyone in the shrine who fails DC 18 Dexterity" },
    text: {
      intro: "Six iron keys, and a keyhole at the foot of the pedestal.",
      glow: "The snail's shell glows white and hums. Your skin grows warm. Then the light fades.",
      shock: "Dazzling rays burst from the snail's shell in every direction.",
      solved: "The pedestal grinds around. A stone cube corkscrews up out of it."
    }
  }
};
