import { MODULE_ID, HUD_ID } from "../const.mjs";
import { effectFrom } from "../lib/effects.mjs";
import { identifierOf, warnConflict } from "../lib/conflicts.mjs";

/**
 * Mirror Image (2024):
 *
 *   Three illusory duplicates of yourself appear in your space. Until the spell ends,
 *   the duplicates move with you and mimic your actions. Each time a creature hits you
 *   with an attack roll during the spell's duration, roll a d6 for each of your
 *   remaining duplicates. If any of the d6s rolls a 3 or higher, one of the duplicates
 *   is hit instead of you, and the duplicate is destroyed. The duplicates otherwise
 *   ignore all other damage and effects. The spell ends when all three duplicates are
 *   destroyed.
 *
 *   A creature is unaffected by this spell if it has the Blinded condition, Blindsight,
 *   or Truesight.
 *
 * 1. The cast (`dnd5e.postUseActivity`, the caster's client): an effect "Mirror Image"
 *    with 3 duplicates and dnd5e's 1 minute as its core duration (Times Up ends it).
 *    The count is on the HUD's bar (the effect's `restrictions.note`). Casting it again
 *    starts over with 3.
 * 2. A hit (`midi-qol.hitsChecked`, the attacker's client - Midi awaits it, after it
 *    decided the hits and BEFORE it shows them or rolls damage): for every creature
 *    hit that has duplicates left, Nd6 are rolled to chat. Any 3+: the creature is
 *    taken out of Midi's hits (a miss on the card, no damage, no on-hit riders) and one
 *    duplicate is gone; the last one ends the spell.
 *
 * Needs Midi QoL with hit checking on (its "auto check hit" setting); without it there
 * is no moment between the attack roll and the damage to step in.
 *
 * 3. On the map (with Sequencer): as many tinted, half-transparent copies of the
 *    caster's token as duplicates are left, drifting around it while the spell lasts.
 *    A destroyed duplicate fades out; the end of the spell takes the rest. Played by
 *    one client (the active GM, else whoever changed the effect) from the effect's
 *    own create / update / delete, so it follows the count however it changed.
 */

const ID = "spellMirrorImage";
const IDENTIFIER = "mirror-image";
const DUPLICATES = 3;
const IMG = "icons/magic/control/silhouette-hold-change-blue.webp";
// Concatenated, not a template literal: tools/verify.mjs reads those as i18n keys.
const QUERY = MODULE_ID + ".mirrorImageDestroy";
const QUERY_TIMEOUT = 10000;

export default {
  id: ID,
  name: "Spell: Mirror Image duplicates",
  hint: "Casting Mirror Image gives the caster 3 duplicates (shown on the HUD). Each time an attack hits the caster, a d6 per duplicate is rolled; on any 3+ the attack hits a duplicate instead and it is destroyed. Blinded attackers and those with Blindsight or Truesight ignore it. Needs Midi QoL.",

  register(ctx) {
    CONFIG.queries[QUERY] = ctx.guard(answerDestroy);
    ctx.on("dnd5e.postUseActivity", (activity) => onCast(activity));
    ctx.on("midi-qol.hitsChecked", (workflow) => onHits(workflow));
    ctx.on("createActiveEffect", (effect, options, userId) => onEffect(effect, userId));
    ctx.on("updateActiveEffect", (effect, changes, options, userId) => onEffect(effect, userId));
    ctx.on("deleteActiveEffect", (effect, options, userId) => onEffect(effect, userId, true));
  },

  api: {
    /** By hand: `api.spellMirrorImage.apply(actor)` - 3 fresh duplicates. */
    apply(actor = canvas.tokens.controlled[0]?.actor) {
      if (!actor?.isOwner) return ui.notifications.warn("Select a creature you own first.");
      return start(actor, null);
    },
    /** The duplicates left on a creature, 0 without the spell. */
    duplicatesLeft: (actor) => duplicatesLeft(actor)
  }
};

const isMirrorImage = (item) => !!item && identifierOf(item) === IDENTIFIER;

/* -------------------------------------------- */
/*  1. The cast                                  */
/* -------------------------------------------- */

function onCast(activity) {
  const item = activity?.item;
  const actor = activity?.actor ?? item?.actor;
  if (!isMirrorImage(item) || !actor?.isOwner) return;
  warnConflict(actor, item);
  return start(actor, item);
}

async function start(actor, item) {
  const old = effectFrom(actor, MODULE_ID, ID);
  if (old) await actor.deleteEmbeddedDocuments("ActiveEffect", [old.id]);
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Mirror Image",
    img: item?.img || IMG,
    origin: item?.uuid ?? actor.uuid,
    // One end moment only, the core one: Times Up ends it after the minute.
    duration: { seconds: 60 },
    description: "<p>Three illusory duplicates. Each time a creature hits you with an attack roll, "
      + "roll a d6 for each duplicate left: on any 3 or higher, a duplicate is hit instead of you and destroyed. "
      + "Creatures that are Blinded or have Blindsight or Truesight are unaffected.</p>"
      + "<p><em>Rolled by Table Automations on each hit (Midi QoL). Ends with the last duplicate.</em></p>",
    flags: {
      [MODULE_ID]: { automation: ID, duplicates: DUPLICATES },
      [HUD_ID]: { restrictions: { note: noteFor(DUPLICATES) } }
    }
  }]);
}

const noteFor = (n) => `${n} ${n === 1 ? "duplicate" : "duplicates"} left - a hit rolls ${n}d6, any 3+ hits a duplicate instead`;

function duplicatesLeft(actor) {
  const effect = effectFrom(actor, MODULE_ID, ID);
  if (!effect || effect.disabled) return 0;
  return Math.max(0, Number(effect.flags?.[MODULE_ID]?.duplicates ?? DUPLICATES) || 0);
}

/* -------------------------------------------- */
/*  2. The hit                                   */
/* -------------------------------------------- */

/** Blinded, or Blindsight / Truesight of any range (dnd5e 5.x and 6.x senses). */
export function seesThrough(actor) {
  if (!actor) return false;
  if (actor.statuses?.has?.("blinded")) return true;
  const senses = actor.system?.attributes?.senses ?? {};
  const ranges = senses.ranges ?? senses;
  return ["blindsight", "truesight"].some(sense => Number(ranges?.[sense]) > 0);
}

async function onHits(workflow) {
  if (!workflow?.attackRoll && workflow?.activity?.type !== "attack") return;
  const hits = [...(workflow.hitTargets ?? []), ...(workflow.hitTargetsEC ?? [])];
  if (!hits.length || seesThrough(workflow.actor)) return;
  const seen = new Set();
  for (const hit of hits) {
    const token = hit.object ?? hit;
    const actor = token.actor;
    if (!actor || seen.has(actor.uuid)) continue;
    seen.add(actor.uuid);
    const n = duplicatesLeft(actor);
    if (n < 1) continue;
    if (await rollDuplicates(actor, n, workflow)) {
      missed(workflow, token);
      await destroyOne(actor);
    }
  }
}

/** Nd6 to chat; true when any shows 3 or more. */
async function rollDuplicates(actor, n, workflow) {
  const roll = await new Roll(`${n}d6`).evaluate();
  const faces = (roll.dice?.[0]?.results ?? []).map(r => Number(r.result));
  const decoy = faces.some(f => f >= 3);
  const attacker = workflow.token?.name ?? workflow.actor?.name ?? "The attacker";
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: `Mirror Image: ${attacker} hits ${actor.name} - `
      + (decoy ? "a duplicate is hit instead and destroyed." : `the real ${actor.name} is hit.`)
  });
  return decoy;
}

/** The hit goes to a duplicate: out of Midi's hits, shown as a miss on the card. */
function missed(workflow, token) {
  const same = (t) => (t.object ?? t) === token || (t.document ?? t)?.uuid === (token.document ?? token).uuid;
  // Fresh sets, assigned: Midi's setters store what they are given ("force update").
  workflow.hitTargets = new Set([...(workflow.hitTargets ?? [])].filter(t => !same(t)));
  workflow.hitTargetsEC = new Set([...(workflow.hitTargetsEC ?? [])].filter(t => !same(t)));
  const shown = workflow.hitDisplayData?.[(token.document ?? token).uuid];
  if (shown) {
    Object.assign(shown, { isHit: false, hitClass: "failure", hitSymbol: "fa-xmark" });
    shown.acIcons = [...(shown.acIcons ?? []),
      { img: effectFrom(token.actor, MODULE_ID, ID)?.img || IMG, tooltip: "Mirror Image: a duplicate was hit", cssClass: "midi-qol-ac-icon-img" }];
  }
}

/** One duplicate fewer; the last one ends the spell. The GM does it for a creature this client does not own. */
async function destroyOne(actor) {
  const effect = effectFrom(actor, MODULE_ID, ID);
  if (!effect) return;
  if (effect.isOwner === false && !game.user.isGM) {
    const gm = game.users.activeGM;
    if (!gm) return ui.notifications.warn(`Mirror Image: no GM online to take ${actor.name}'s duplicate away - remove one by hand.`);
    return gm.query(QUERY, { uuid: effect.uuid }, { timeout: QUERY_TIMEOUT }).catch(err =>
      console.warn(`${MODULE_ID} | Mirror Image: the GM did not take the duplicate away`, err));
  }
  return takeOne(effect);
}

async function answerDestroy({ uuid } = {}) {
  if (!game.user.isGM) return false;
  const effect = await fromUuid(uuid);
  if (!effect) return false;
  await takeOne(effect);
  return true;
}

async function takeOne(effect) {
  const left = Math.max(0, (Number(effect.flags?.[MODULE_ID]?.duplicates ?? DUPLICATES) || 0) - 1);
  const actor = effect.parent;
  // Times Up may have ended it meanwhile: delete only what is still there.
  if (actor?.effects?.has && !actor.effects.has(effect.id)) return;
  if (left <= 0) return actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
  return effect.update({
    [`flags.${MODULE_ID}.duplicates`]: left,
    [`flags.${HUD_ID}.restrictions.note`]: noteFor(left)
  });
}

/* -------------------------------------------- */
/*  3. On the map                                */
/* -------------------------------------------- */

/** Where each duplicate drifts, in grid units around the token: [x, y, drift ms]. */
const SPOTS = [[-0.45, -0.1, 2300], [0.45, -0.1, 2700], [0, -0.45, 3100]];
const visualName = (token, i) => `ta-mirror-image-${token.id}-${i}`;

function onEffect(effect, userId, deleted = false) {
  if (effect?.flags?.[MODULE_ID]?.automation !== ID) return;
  if (!globalThis.Sequence || !game.modules.get("sequencer")?.active) return;
  // One client plays (Sequencer shares it with everyone): the GM, else the one who changed it.
  if (game.users.activeGM ? !game.user.isActiveGM : userId !== game.user.id) return;
  const actor = effect.parent;
  const n = deleted || effect.disabled ? 0 : Math.max(0, Number(effect.flags[MODULE_ID].duplicates ?? DUPLICATES) || 0);
  for (const token of actor?.getActiveTokens?.() ?? []) showDuplicates(token, n);
}

export function showDuplicates(token, n) {
  for (let i = n; i < SPOTS.length; i++) {
    globalThis.Sequencer?.EffectManager?.endEffects?.({ name: visualName(token, i), object: token });
  }
  const playing = (i) => (globalThis.Sequencer?.EffectManager?.getEffects?.({ name: visualName(token, i), object: token }) ?? []).length > 0;
  const sequence = new Sequence();
  let any = false;
  for (let i = 0; i < Math.min(n, SPOTS.length); i++) {
    if (playing(i)) continue;
    const [x, y, ms] = SPOTS[i];
    any = true;
    sequence.effect()
      .name(visualName(token, i))
      .copySprite(token)
      // Offset on the attachment, not the sprite: the drift below loops the sprite's x.
      .attachTo(token, { bindAlpha: false, offset: { x, y }, gridUnits: true })
      .opacity(0.45)
      .tint("#9fd4ff")
      .belowTokens()
      .loopProperty("sprite", "position.x", { from: -0.12, to: 0.12, duration: ms, pingPong: true, gridUnits: true, ease: "easeInOutSine" })
      .loopProperty("alphaFilter", "alpha", { from: 0.6, to: 1, duration: ms * 0.7, pingPong: true })
      .fadeIn(500)
      .fadeOut(500)
      .persist();
  }
  if (any) return sequence.play();
}
