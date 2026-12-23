/**
 * THE LIST. Every automation is one file in this folder (see registry.mjs for its
 * shape); importing it here and adding it to the array is all it takes to switch it
 * on. The order here is the order of the switches in the module settings.
 *
 * `node tools/verify.mjs` fails when a file in this folder is missing from the list,
 * so one dropped in and forgotten is caught before it ships.
 */
import froghemothShockSusceptibility from "./froghemoth-shock-susceptibility.mjs";
import monkFlurryOfBlows from "./monk-flurry-of-blows.mjs";
import monkOnHit from "./monk-on-hit.mjs";
import monkFocusActions from "./monk-focus-actions.mjs";
import monkDeflectAttacks from "./monk-deflect-attacks.mjs";
import monkUncannyMetabolism from "./monk-uncanny-metabolism.mjs";
import fighterActionSurge from "./fighter-action-surge.mjs";
import sneakAttack from "./sneak-attack.mjs";
import rogueCunningAction from "./rogue-cunning-action.mjs";
import generalActions from "./general-actions.mjs";
import wildShapeUses from "./wild-shape-uses.mjs";
import symbioticEntity from "./symbiotic-entity.mjs";
import wildCompanion from "./wild-companion.mjs";
import fungalInfestation from "./fungal-infestation.mjs";
import druidHaloOfSpores from "./druid-halo-of-spores.mjs";
import darkOnesBlessing from "./dark-ones-blessing.mjs";
import warlockEldritchBlast from "./warlock-eldritch-blast.mjs";
import spellScorchingRay from "./spell-scorching-ray.mjs";
import spellMirrorImage from "./spell-mirror-image.mjs";
import spellInvisibility from "./spell-invisibility.mjs";
import warlockRepellingBlast from "./warlock-repelling-blast.mjs";
import warlockHex from "./warlock-hex.mjs";
import humanResourceful from "./human-resourceful.mjs";
import heroicInspiration from "./heroic-inspiration.mjs";
import invisibleAttacks from "./invisible-attacks.mjs";
import coverByArea from "./cover-by-area.mjs";
import tokenPartlyVisible from "./token-partly-visible.mjs";
import quietDoubleDeletes from "./quiet-double-deletes.mjs";
import puzzleBoard from "./puzzle-board.mjs";
import characterCleanup from "./character-cleanup.mjs";
import ownItems from "./own-items.mjs";

export default [
  froghemothShockSusceptibility,
  monkFlurryOfBlows,
  monkOnHit,
  monkFocusActions,
  monkDeflectAttacks,
  monkUncannyMetabolism,
  fighterActionSurge,
  sneakAttack,
  rogueCunningAction,
  generalActions,
  // Before the features that spend a Wild Shape use: their targets are mended first.
  wildShapeUses,
  symbioticEntity,
  wildCompanion,
  fungalInfestation,
  druidHaloOfSpores,
  darkOnesBlessing,
  warlockEldritchBlast,
  warlockRepellingBlast,
  warlockHex,
  spellScorchingRay,
  spellMirrorImage,
  spellInvisibility,
  humanResourceful,
  heroicInspiration,
  invisibleAttacks,
  coverByArea,
  tokenPartlyVisible,
  quietDoubleDeletes,
  puzzleBoard,
  characterCleanup,
  ownItems
];
