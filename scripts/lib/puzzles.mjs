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
 * Keys: `teeth` are the lengths (0-3) along the shaft, one digit per position. Laid over
 * each other, the longest tooth at each position is what one sees; the workshop key with
 * exactly that outline is the right one (a test holds the data to it). `flipped` keys
 * start with their teeth up; a stack only shows its outline with all of them one way. The
 * `stray` key does not belong to the others: the spiral on its bow turns the other way.
 */
const art = (name) => `modules/${MODULE_ID}/assets/puzzles/${name}.svg`;
/** The hooks of a workshop, from 1: "^" in front of the teeth is a key that starts teeth up. */
const hooks = (...keys) => keys.map((key, i) =>
  ({ id: `shop${i + 1}`, name: String(i + 1), teeth: key.replace("^", ""), flipped: key.startsWith("^") }));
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

  // Tomb of Annihilation, chapter 3, area 8 (the shrine of Unkh). The book has six keys
  // and one match among hundreds; the stray seventh key in the keyhole, keys lying upside down and the
  // harmless first mistake are the owner's. No. 34 is what the six make with the stray.
  unkhKeys: {
    kind: "keys",
    title: "Shrine of Unkh",
    statue: art("unkh"),
    pieces: [
      { id: "niche1", teeth: "200001000300" },
      { id: "niche2", teeth: "003002000000", flipped: true },
      { id: "niche3", teeth: "100000020001" },
      { id: "niche4", teeth: "000100000103", flipped: true },
      { id: "niche5", teeth: "001000030000", flipped: true },
      { id: "niche6", teeth: "000200000010" },
      { id: "stray", teeth: "300000002100", stray: true },
      ...hooks(
          "^233202033313", "203202130313", "^201202030313", "203201030312", "^203202030310",
          "^203200032313", "^203222030313", "^203202030213", "203201030313", "^203202020303",
          "^203102030313", "203202030333", "203003030313", "200202030213", "103202030313",
          "203202030311", "^202202030313", "^213202330313", "^203200030313", "^203211030313",
          "^203202030323", "^303202030313", "203203030313", "203202030303", "^203000030313",
          "^203202020313", "^203202030313", "203202230313", "213202030313", "203102030303",
          "^203202020333", "203202000313", "203232033313", "303202032313", "^203202030111",
          "^203022030313", "223202030312", "^201302030313", "^233202030313", "^103202030113",
          "203202033313", "203302030313", "003202030313", "203202030013", "203202330313",
          "203002030313", "203202030312", "203202030113", "203212030313", "201201030313"
      )
    ],
    rule: { rows: 7, right: "shop27", warnings: 1 },
    shock: { formula: "6d10", type: "radiant", area: "everyone in the shrine who fails DC 18 Dexterity" },
    text: {
      gm: "The key already in the keyhole does not belong. No. 34 is the outline with that one left in.",
      inscription: "Unkh urges us to lay everything side by side before we act.",   // shown in a script nobody can read
      intro: "Six niches, and a snail on a pedestal. A key is already in the keyhole.",
      workshop: "Fifty keys in the workshop are still whole. They hang on five boards.",
      glow: "The snail's shell glows white and hums. Your skin grows warm. Then the light fades.",
      shock: "Dazzling rays burst from the snail's shell in every direction.",
      solved: "The pedestal grinds around. A stone cube corkscrews up out of it."
    }
  }
};
