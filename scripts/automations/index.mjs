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
import monkUncannyMetabolism from "./monk-uncanny-metabolism.mjs";

export default [
  froghemothShockSusceptibility,
  monkFlurryOfBlows,
  monkUncannyMetabolism
];
