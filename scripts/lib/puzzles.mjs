import { MODULE_ID } from "../const.mjs";

/**
 * The puzzles of the puzzle board (automations/puzzle-board.mjs), by id. SPOILERS.
 *
 * `kind` is "cubes" (the default), "keys", "treasure" or "masks".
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
 * The `inLock` key hangs in no niche but sticks in the keyhole from the start.
 *
 * Treasure: `pieces` are what everyone can pocket in secret; the door opens for whoever is
 * the only one carrying any. `rooms` are the views from inside; those with treasure in them
 * are the corners the GM can fill with items (lib/puzzle-loot.mjs).
 *
 * Masks: through each of the `pieces` (the masks) one sees light fall on one `limb` of the
 * statue. Water poured on `rule.right` brings the cube, on any other up to `rule.steam`
 * steam mephits in all. `rooms` are the corridors behind the masks, by mask, and `statue`.
 */
const photo = (name) => `modules/${MODULE_ID}/assets/puzzles/${name}.webp`;
const art = (name) => `modules/${MODULE_ID}/assets/puzzles/${name}.svg`;
/** The hooks of a workshop, from 1: "^" in front of the teeth is a key that starts teeth up. */
const hooks = (...keys) => keys.map((key, i) =>
  ({ id: `shop${i + 1}`, name: String(i + 1), teeth: key.replace("^", ""), flipped: key.startsWith("^") }));
const treasure = (id, name, corner, value) => ({ id, name, corner, value, img: art(`treasure-${id}`) });
/** One of Nangnang's corners full of treasure: its picture, and the outline of the treasure in it. */
const corner = (name, image, at, area) => ({
  name, images: { base: photo(image) }, spots: [{ id: "treasure", name: "Treasure", opens: "treasure", at, areas: [area] }]
});
/** One of Wongo's viewing corridors: the hollow back of a mask, its saying below it, and the look through its eyes. */
const corridor = (mask) => ({
  title: `Behind the ${mask} mask`,
  images: { base: photo(`wongo-${mask}`), german: photo(`wongo-${mask}-german`) },
  spots: [{ id: "mask", name: "Look through the mask", shows: "through", at: [50, 57], areas: [[[38.8, 17.5], [61.2, 17.5], [61.2, 62], [38.8, 62]]] }],
  scenes: { through: { images: { base: photo(`wongo-through-${mask}`) }, spots: [], eyes: true, move: { look: mask } } }
});
/** A cupped hand or foot of the statue, around `[x, y]` in its picture. */
const limb = (id, name, [x, y]) => ({ id, name, pour: id, at: [x, y], areas: [[[x - 4.6, y - 7.5], [x + 4.6, y - 7.5], [x + 4.6, y + 5], [x + 2.5, y + 8], [x - 2.5, y + 8], [x - 4.6, y + 5]]] });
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
  // and one match among hundreds; the stray key in a niche with one of the six in the keyhole instead, keys lying upside down and the
  // harmless first mistake are the owner's. No. 34 is what the six make with the stray.
  unkhKeys: {
    kind: "keys",
    title: "Shrine of Unkh",
    statue: art("unkh"),
    pieces: [
      { id: "niche1", teeth: "200001000300" },
      { id: "niche2", teeth: "003002000000", flipped: true },
      { id: "niche3", teeth: "100000020001" },
      { id: "niche4", teeth: "300000002100", flipped: true, stray: true },
      { id: "niche5", teeth: "001000030000", flipped: true },
      { id: "niche6", teeth: "000200000010" },
      { id: "first", teeth: "000100000103", inLock: true },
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
      gm: "The key in niche 4 does not belong, the one already in the keyhole does. No. 34 is the outline of all seven.",
      inscription: "Unkh urges us to lay everything side by side before we act.",   // shown in a script nobody can read
      glow: "The snail's shell glows white and hums. Your skin grows warm. The hum dies down, the light stays.",
      shock: "Dazzling rays burst from the snail's shell in every direction.",
      solved: "The pedestal grinds around. A stone cube corkscrews up out of it."
    }
  },

  // Chapter 3, area 18B. The light in the door's joints is the owner's.
  nangnangTreasure: {
    kind: "treasure",
    title: "Shrine of Nangnang",
    statue: art("nangnang"),
    relief: photo("nangnang-relief"),
    bag: art("pouch"),
    // What one sees from each place in the shrine (lib/puzzle-room.mjs), and where treasure lies.
    angle: 100,
    rooms: {
      hall: {
        images: { base: photo("nangnang-hall"), lit: photo("nangnang-hall-lit"), solved: photo("nangnang-hall-open") },
        spots: [
          { id: "door", name: "Door", move: { door: true }, at: [49.7, 41], areas: [[[39.4, 28.4], [60, 28.4], [60, 71.5], [39.4, 71.5]]] },
          { id: "relief", name: "Relief", closer: photo("nangnang-relief"), at: [71.6, 41.5], areas: [[[64, 33], [79.4, 32], [79.4, 50.5], [64, 50]]] },
          { id: "mosaic", name: "Mosaic", closer: photo("nangnang-mosaic"), at: [50, 79.5], areas: [[[38, 75.5], [62, 75.5], [70.5, 99], [29.5, 99]]] }
        ]
      },
      northwest: corner("Northwest", "nangnang-northwest", [47, 71], [[25, 56], [33, 49], [43, 40], [57, 40], [75, 47], [75, 60], [89, 80], [92, 100], [38, 100], [26, 88]]),
      west: corner("West", "nangnang-west", [50, 72], [[24, 44], [32, 46], [44, 54], [45, 36], [62, 39], [62, 52], [84, 60], [92, 64], [100, 80], [100, 100], [30, 100], [23, 78]]),
      southwest: corner("Southwest", "nangnang-southwest", [52, 78], [[12, 66], [32, 60], [44, 58], [60, 62], [72, 30], [74, 5], [97, 5], [95, 100], [12, 100]]),
      southeast: corner("Southeast", "nangnang-southeast", [50, 74], [[31, 38], [42, 38], [44, 62], [53, 57], [54, 38], [76, 41], [75, 82], [79, 100], [28, 100]]),
      east: corner("East", "nangnang-east", [47, 72], [[28, 14], [42, 14], [43, 48], [53, 48], [58, 56], [59, 47], [76, 49], [72, 84], [60, 100], [4, 100], [2, 68], [32, 80]]),
      north: corner("North, beside the cube room", "nangnang-north", [46, 72], [[34, 50], [43, 45], [43, 37], [55, 38], [57, 41], [70, 40], [70, 64], [62, 78], [58, 90], [30, 100], [4, 100], [4, 84], [30, 74]]),
      northeast: corner("Northeast", "nangnang-northeast", [53, 70], [[33, 46], [45, 46], [46, 36], [58, 38], [60, 40], [68, 40], [77, 58], [78, 78], [64, 82], [46, 92], [44, 100], [28, 98], [28, 60]])
    },
    // What lies there until the GM has put items of their own into the corners.
    pieces: [
      treasure("coins", "Gold coins", "northwest", 30), treasure("chalice", "Jeweled chalice", "west", 75), treasure("amphora", "Amphora", "southwest", 25),
      treasure("scarab", "Golden scarab", "southwest", 85), treasure("pearls", "String of pearls", "southeast", 60), treasure("armor", "Ornate armor", "east", 140),
      treasure("crown", "Crown", "north", 150), treasure("pendant", "Ruby pendant", "northeast", 90)
    ],
    text: {
      gm: "The door opens for the only one in the shrine who carries treasure. Its joints glow as long as exactly one does.",
      inscription: "Whoever among you is the richest, bring me your gifts.",
      solved: "The doors swing open."
    }
  },

  // Chapter 3, area 12B/12C. Left and right are the statue's own. What is carved there is part
  // of the pictures, once in Old Omuan and once in the table's own German: `translated` of the
  // state says which one shows. The texts below are what the pictures were made from.
  wongoMasks: {
    kind: "masks",
    title: "Shrine of Wongo",
    statue: art("wongo"),
    water: art("waterskin"),
    pieces: [
      { id: "lion", name: "Lion", limb: "rightHand", inscription: "Ich habe einen von den Freunden des Ebers gefressen." },
      { id: "boar", name: "Boar", limb: "leftFoot", inscription: "Der Geier hat Glück, dass er noch lebt." },
      { id: "zebra", name: "Zebra", limb: "rightFoot", inscription: "Mein einziger Freund ist verhungert." },
      { id: "vulture", name: "Vulture", limb: "leftHand", inscription: "Einer von den anderen hat keine Freunde." }
    ],
    rule: { right: "leftHand", steam: 6 },
    angle: 100,
    rooms: {
      lion: corridor("lion"), boar: corridor("boar"), zebra: corridor("zebra"), vulture: corridor("vulture"),
      statue: {
        title: "Wongo's statue",
        images: { base: photo("wongo-statue"), german: photo("wongo-statue-german"), cube: photo("wongo-statue-cube") },
        spots: [
          limb("rightHand", "The statue's right hand", [37.2, 34]), limb("leftHand", "The statue's left hand", [62.8, 34]),
          limb("rightFoot", "The statue's right foot", [38, 58]), limb("leftFoot", "The statue's left foot", [62, 58]),
          { id: "cube", name: "The cube", take: true, at: [50, 18], areas: [[[47, 12], [53, 12], [53, 23], [47, 23]]] }
        ],
        // The masks of the boar and the zebra hang where one has the back to them.
        around: "Walk around the statue",
        scenes: { behind: { images: { base: photo("wongo-behind"), cube: photo("wongo-behind-cube") }, spots: [] } }
      }
    },
    text: {
      gm: "The vulture is Wongo's friend: water into the statue's left hand (on the right, seen from the front).",
      inscription: "Wongos Freund weiß, wohin das Wasser gehört.",
      voice: "Nimm den Preis und verfluche deine Freunde, oder kämpfe gegen meine Kinder. Was wählst du?"
    }
  }
};
