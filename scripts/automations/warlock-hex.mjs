import { MODULE_ID, HUD_ID } from "../const.mjs";
import { withChanges, lasting } from "../lib/effects.mjs";
import { featureOf, displayName } from "../lib/actors.mjs";
import { identifierOf, premade } from "../lib/conflicts.mjs";
import { castLevel } from "../lib/beams.mjs";
import { esc, header, body } from "../lib/choice-dialog.mjs";

/**
 * Hex (2024), and the Great Old One's "Hex (Powerful)":
 *
 *   Until the spell ends, you deal an extra 1d6 Necrotic damage to the target whenever
 *   you hit it with an attack roll. Also, choose one ability when you cast the spell. The
 *   target has Disadvantage on ability checks made with the chosen ability. If the target
 *   drops to 0 Hit Points before this spell ends, you can take a Bonus Action on a later
 *   turn to curse a new creature. Concentration: 1 hour; slot level 2: 4 hours, 3-4: 8
 *   hours, 5+: 24 hours.
 *   Eldritch Hex (Great Old One 10): also Disadvantage on saves of the chosen ability.
 *
 * dnd5e's item brings one effect per ability and leaves it to the player to apply the
 * right one; Midi QoL would put all six on the target. So, under Midi:
 *
 * 1. `midi-qol.preItemRollV2` (awaited, before a slot is spent): which ability? Closing
 *    the question calls the cast off. Midi's own six effects are kept off the target.
 * 2. `midi-qol.RollComplete`: one effect "Hexed (Strength)" on the target, put there by
 *    the GM's client. It hangs on the caster's concentration (dnd5e's `dependentOn`), so
 *    it has no duration of its own.
 * 3. `dnd5e.preRollDamageV2`: an attack that hit a creature cursed by this attacker gets
 *    1d6 Necrotic as a damage roll of its own - its own type, doubled on a critical hit.
 * 4. Moving the curse is the same button: cast while concentrating on it and the cursed
 *    creature is at 0 Hit Points (or gone), it goes to the new target with the ability
 *    chosen at the cast - no question, no slot, the concentration runs on. The Player's
 *    Handbook item's own "Curse New Creature" (no concentration) does the same.
 *
 * This module's compendium item has that one activity only, so casting it opens no list
 * of activities to choose from; the Player's Handbook's has three.
 *
 * On the map (Sequencer, JB2A): a rune under the cursed token for as long as the curse is on
 * it, with a PSFX sound when it lands. Without those modules the effect's icon has to do.
 *
 * The disadvantage is dnd5e's own `roll.mode`, which its rolls and Midi's both read.
 * A plain Hex with a premade's automation (CPR has one) is left to it. Nobody has one for
 * Hex (Powerful), so whatever flags that item carries, it is handled here.
 */

const ID = "warlockHex";
const HEX = "hex";
const POWERFUL = "great-old-one-hex";
const ELDRITCH_HEX = "eldritch-hex";
const FORMULA = "1d6";
const TYPE = "necrotic";
// Concatenated, not a template literal: tools/verify.mjs reads those as i18n keys.
const QUERY = MODULE_ID + ".hexCurse";
const QUERY_TIMEOUT = 10000;
/** How long a hit waits for its damage roll when the roll does not name its workflow. */
const PENDING_MS = 60000;
/** How long after its chat card a cast may take to reach RollComplete. */
const UNFINISHED_MS = 6000;

/** What was chosen, by Midi workflow, between the question and the end of the cast. */
const chosen = new WeakMap();
/** The last attack that hit, by attacker, for a damage roll without its workflow. */
const lastHit = new Map();

export default {
  id: ID,
  name: "Warlock: Hex",
  hint: "Casting Hex or the Great Old One's Hex (Powerful) asks for the ability and curses the target: Disadvantage on its checks (Powerful, or with Eldritch Hex: its saving throws too), and 1d6 Necrotic on every attack of the caster that hits it. Casting it again once the target is at 0 Hit Points moves it, without a slot. Needs Midi QoL. A plain Hex with CPR's own automation is left alone.",

  register(ctx) {
    CONFIG.queries[QUERY] = ctx.guard(answerCurse);
    ctx.on("midi-qol.preItemRollV2", ({ workflow, usage, dialog } = {}) => beforeCast(workflow, usage, dialog));
    ctx.on("dnd5e.postUseActivity", (activity, usageConfig) => { if (usageConfig?.workflow) watch(usageConfig.workflow); });
    ctx.on("midi-qol.RollComplete", finish);
    ctx.on("midi-qol.AttackRollComplete", (workflow) => {
      if (workflow?.actor) lastHit.set(workflow.actor.uuid, { workflow, at: Date.now() });
    });
    ctx.on("createActiveEffect", (effect, options, userId) => showRune(effect, userId));
    ctx.on("deleteActiveEffect", (effect, options, userId) => hideRune(effect, userId));
    ctx.on("dnd5e.preRollDamageV2", (config) => addDamage(config));
  },

  api: {
    /** Whether `target` is cursed by `caster`: the effect, or null. */
    curseOn: (target, caster) => curseOn(target?.actor ?? target, (caster?.actor ?? caster)?.uuid)
  }
};

/* -------------------------------------------- */
/*  Which item, which activity                   */
/* -------------------------------------------- */

const isHex = (item) => {
  if (item?.type !== "spell") return false;
  const identifier = identifierOf(item);
  return identifier === POWERFUL || (identifier === HEX && !premade(item));
};
const isPowerful = (actor, item) => identifierOf(item) === POWERFUL || !!featureOf(actor, ELDRITCH_HEX);

/** "cast" starts the concentration, "move" is the utility activity that does not; else null (the damage button). */
export function stepOf(activity) {
  if (!activity || !isHex(activity.item) || ["damage", "attack", "heal"].includes(activity.type)) return null;
  if (activity.duration?.concentration) return "cast";
  return activity.type === "utility" ? "move" : null;
}

/** The caster's concentration on this item. */
function concentrationOn(actor, item) {
  return [...(actor?.effects ?? [])].filter(e => e.statuses?.has?.("concentrating")
    && (e.flags?.dnd5e?.item?.id === item.id || e.origin === item.uuid)).at(-1) ?? null;
}

const docOf = (token) => token?.document ?? token;
const abilityName = (key) => CONFIG.DND5E.abilities?.[key]?.label ?? key;

/* -------------------------------------------- */
/*  1. The question                              */
/* -------------------------------------------- */

/** False calls the use off, before anything is spent. */
async function beforeCast(workflow, usage, dialog) {
  const actor = workflow?.actor;
  let step = stepOf(workflow?.activity);
  if (!step || !actor?.isOwner) return;
  const item = workflow.activity.item;
  const token = [...(workflow.targets ?? [])][0];
  if (!token) {
    ui.notifications.warn(`${item.name}: target a creature first.`);
    return false;
  }
  const concentration = concentrationOn(actor, item);
  const state = concentration?.flags?.[MODULE_ID]?.hex ?? {};
  const before = state.target ? await fromUuid(state.target) : null;
  const alive = Number(before?.actor?.system?.attributes?.hp?.value) > 0;
  let ability;
  if (step === "move") {
    if (!concentration) {
      ui.notifications.warn(`${item.name}: ${displayName(actor)} is not concentrating on it, so there is no curse to move.`);
      return false;
    }
    ability = state.ability;
    if (alive) ui.notifications.info(`${item.name}: ${before.name} still has Hit Points. By the rules the curse moves only once its target dropped to 0.`);
  } else if (usage && state.ability && state.target && !alive && state.target !== docOf(token).uuid) {
    step = "move";
    ability = state.ability;
    withoutCost(usage, dialog);
    ui.notifications.info(`${item.name}: the curse moves to ${docOf(token).name}, no spell slot spent.`);
  }
  if (!ability) {
    try {
      ability = await askAbility(actor, item, token);
    } catch (err) {
      // Said out loud: the registry would only log it, and the slot would be gone for nothing.
      console.error(`${MODULE_ID} | Hex: the question failed`, err);
      ui.notifications.error(`${item.name}: the question for the ability failed (${err.message}). Nothing was spent.`);
      return false;
    }
  }
  if (!ability) return false;
  chosen.set(workflow, { step, ability, target: docOf(token).uuid });
  if ([...(workflow.activity.effects ?? [])].length) keepEffectsOff(workflow);
}

/**
 * Midi would apply every effect of the activity, one per ability, to its `effectTargets`,
 * which it fills right before it does. Whatever set it puts there stays empty, but a set of
 * ITS kind: Midi 14.6.9+ has its own (TokenDocumentSet, read through `.documents`), and a
 * plain Set there ended the whole workflow with an error before RollComplete - the question
 * was asked, then nothing happened (live, 0.31.0).
 */
function keepEffectsOff(workflow) {
  let empty;
  Object.defineProperty(workflow, "effectTargets", {
    configurable: true, enumerable: true, get: () => empty, set(targets) { empty = targets ? new targets.constructor() : targets; }
  });
}

/**
 * The curse does not hang on Midi's workflow alone: an error inside it ends it silently, long
 * after slot and concentration are gone. Once the cast has its chat card it is paid for, so
 * without a RollComplete the curse is placed anyway.
 */
function watch(workflow) {
  if (!chosen.has(workflow)) return;
  setTimeout(() => {
    if (!chosen.has(workflow)) return;
    if (workflow.aborted) return chosen.delete(workflow);
    console.warn(`${MODULE_ID} | Hex: Midi QoL did not finish the cast (see its error above), placing the curse without it`);
    return finish(workflow);
  }, UNFINISHED_MS);
}

const finish = (workflow) => afterCast(workflow).catch(err => failed(workflow?.activity?.item, "The effect could not be created", err));

function failed(item, why, err) {
  console.error(`${MODULE_ID} | Hex: ${why}`, err);
  ui.notifications.error(`${item?.name ?? "Hex"}: no curse was placed. ${why}: ${err.message}. The browser console (F12) has the details.`, { permanent: true });
}

/** Midi hands the same `usage` and `dialog` on to dnd5e: no slot, no new concentration, no slot dialog. */
function withoutCost(usage, dialog) {
  if (usage.consume === true || !usage.consume) usage.consume = {};
  usage.consume.spellSlot = false;
  usage.concentration = { ...(usage.concentration ?? {}), begin: false };
  if (dialog) dialog.configure = false;
}

async function askAbility(actor, item, token) {
  const powerful = isPowerful(actor, item);
  const abilities = ["str", "dex", "con", "int", "wis", "cha"].filter(key => CONFIG.DND5E.abilities?.[key]);
  const answer = await foundry.applications.api.DialogV2.wait({
    classes: ["ta-three"], // two rows of three equal buttons (lib/choice-dialog.mjs)
    window: { title: item.name, icon: "fa-solid fa-hand-sparkles" },
    position: { width: 460 },
    content: body(header({
      img: docOf(token).texture?.src ?? token.actor?.img, title: `${esc(displayName(actor))} curses ${esc(docOf(token).name)}`,
      sub: `Choose an ability: Disadvantage on its ability checks${powerful ? " and saving throws" : ""}.`
    }), []),
    rejectClose: false,
    buttons: abilities.map((key, i) => ({ action: key, label: abilityName(key), default: i === 0, callback: () => key }))
  });
  return abilities.includes(answer) ? answer : null;
}

/* -------------------------------------------- */
/*  2. The curse                                 */
/* -------------------------------------------- */

/** 1 hour; slot level 2: 4 hours, 3-4: 8, 5 and up: 24. */
export const hoursOf = (level) => (level >= 5 ? 24 : level >= 3 ? 8 : level === 2 ? 4 : 1);

async function afterCast(workflow) {
  const choice = chosen.get(workflow);
  if (!choice) return;
  chosen.delete(workflow);
  const actor = workflow.actor;
  const item = workflow.activity.item;
  const concentration = concentrationOn(actor, item);
  const request = {
    casterUuid: actor.uuid, itemUuid: item.uuid, targetUuid: choice.target, ability: choice.ability,
    powerful: isPowerful(actor, item), concentrationUuid: concentration?.uuid ?? null,
    previousUuid: choice.step === "move" ? concentration?.flags?.[MODULE_ID]?.hex?.target ?? null : null,
    userId: game.user.id
  };
  let seconds = 3600;
  if (choice.step === "cast") {
    seconds = hoursOf(Number(workflow.castData?.castLevel) || castLevel(workflow.activity)) * 3600;
  }
  if (concentration) {
    const update = { [`flags.${MODULE_ID}.hex`]: { ability: choice.ability, target: choice.target } };
    if (seconds > 3600) for (const [key, value] of Object.entries(lasting(seconds))) update[`duration.${key}`] = value;
    await concentration.update(update);
  } else request.seconds = seconds;
  if (game.user.isGM) return curse(request);
  const gm = game.users.activeGM;
  if (!gm) return ui.notifications.warn(`${item.name}: no GM online to put the curse on the target.`);
  return gm.query(QUERY, request, { timeout: QUERY_TIMEOUT }).catch(err => {
    console.warn(`${MODULE_ID} | Hex: no answer from the GM's client`, err);
    ui.notifications.warn(`${item.name}: the GM's client did not answer, the curse may be missing.`);
  });
}

/** CONFIG.queries handler, on the GM's client. Only for a player who owns the caster. */
async function answerCurse(request = {}) {
  if (!game.user.isGM) return false;
  const caster = await fromUuid(request.casterUuid);
  const user = game.users.get(request.userId);
  if (!caster || !user || !caster.testUserPermission(user, "OWNER")) return false;
  return curse(request);
}

const cursesOf = (actor, casterUuid) => [...(actor?.effects ?? [])]
  .filter(e => e.flags?.[MODULE_ID]?.automation === ID && e.flags[MODULE_ID].caster === casterUuid);
const curseOn = (actor, casterUuid) => cursesOf(actor, casterUuid).find(e => !e.disabled) ?? null;

async function curse({ casterUuid, itemUuid, targetUuid, ability, powerful, concentrationUuid, previousUuid, seconds }) {
  const [caster, item, target, previous] = await Promise.all([casterUuid, itemUuid, targetUuid, previousUuid]
    .map(uuid => (uuid ? fromUuid(uuid) : null)));
  const actor = target?.actor;
  if (!actor || !caster || !CONFIG.DND5E.abilities?.[ability]) return false;

  // Gone afterwards: this caster's older curse, here and on the creature it moves from,
  // and whatever Midi or the chat card put here from the same casting.
  const origins = new Set([concentrationUuid, itemUuid, ...[...(item?.effects ?? [])].map(e => e.uuid)].filter(Boolean));
  const old = new Map([[actor, [...new Set([...cursesOf(actor, casterUuid),
    ...[...actor.effects].filter(e => origins.has(e.origin) && !e.statuses?.has?.("concentrating"))])]]]);
  if (previous?.actor && previous.actor !== actor) old.set(previous.actor, cursesOf(previous.actor, casterUuid));

  const name = abilityName(ability);
  const what = `Disadvantage on ${name} checks${powerful ? " and saving throws" : ""}`;
  const mode = (path) => [`system.${path}.roll.mode`, "add", -1];
  const changes = [mode(`abilities.${ability}.check`)];
  if (powerful) {
    changes.push(mode(`abilities.${ability}.save`));
    // dnd5e 5.x lets the concentration's own mode win over the ability's on that save.
    if (ability === (actor.system?.attributes?.concentration?.ability || "con")) changes.push(mode("attributes.concentration"));
  }
  const icon = CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS;
  const [created] = await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: `Hexed (${name})`,
    img: item?.img || "icons/magic/symbols/star-yellow.webp",
    origin: itemUuid,
    ...(icon !== undefined ? { showIcon: icon } : {}),
    // With concentration it ends with that, and only with that.
    ...(concentrationUuid ? {} : { duration: lasting(seconds ?? 3600) }),
    description: `<p>${what}. ${esc(displayName(caster))} deals an extra ${FORMULA} Necrotic damage to this creature with every attack roll that hits it.</p>`,
    ...withChanges(changes),
    flags: {
      // isTemporary: without a duration, Foundry 13 shows no icon on the token (it has no showIcon).
      ...(concentrationUuid ? { dnd5e: { dependentOn: concentrationUuid, isTemporary: true } } : {}),
      [MODULE_ID]: { automation: ID, caster: casterUuid, ability },
      [HUD_ID]: { restrictions: { note: what } }
    }
  }]);
  if (!created) throw new Error(`Foundry did not create the effect on ${target.name}`);
  // After the new one is there: Midi ends a concentration that nothing hangs on any more.
  for (const [holder, effects] of old) {
    const ids = effects.map(e => e.id).filter(id => holder.effects.has?.(id) ?? true);
    if (ids.length) await holder.deleteEmbeddedDocuments("ActiveEffect", ids, { noConcentrationCheck: true });
  }
  return true;
}

/* -------------------------------------------- */
/*  3. The damage                                */
/* -------------------------------------------- */

export function addDamage(config) {
  const activity = config?.subject;
  const actor = activity?.actor;
  if (!actor || activity.type !== "attack") return;
  let workflow = config.workflow ?? config.midiOptions?.workflow;
  if (!workflow) {
    const last = lastHit.get(actor.uuid);
    if (last && Date.now() - last.at < PENDING_MS) workflow = last.workflow;
  }
  lastHit.delete(actor.uuid);
  const hits = [...(workflow?.hitTargets ?? [])];
  const cursed = hits.filter(t => curseOn(t.actor, actor.uuid));
  if (!cursed.length) return;
  if (cursed.length < hits.length) {
    // One damage roll for all of them: the extra die would hurt the others too.
    ui.notifications.warn(`Hex: this attack also hit creatures without the curse. Roll ${FORMULA} Necrotic for ${cursed.map(t => t.name).join(", ")} by hand.`);
    return;
  }
  config.rolls ??= [];
  config.rolls.push({ parts: [FORMULA], data: { ...(config.rolls[0]?.data ?? {}) }, options: { type: TYPE, types: [TYPE] } });
}

/* -------------------------------------------- */
/*  4. On the map                                */
/* -------------------------------------------- */

/**
 * Best first. Asked of Sequencer's database, never assumed: the free JB2A and PSFX lack most
 * of the Patreon ones, and Sequencer takes an unknown name for a file path (a 404).
 */
export const RUNES = ["jb2a.ward.rune.dark_purple.01", "jb2a.ward.rune.purple.01", "jb2a.ward.rune.yellow"];
export const SOUNDS = ["psfx.magic-signs.rune.v1.enchantment.complete", "psfx.impacts.magicaleffects.necrotic"];
export const firstEntry = (keys) => keys.find(key => globalThis.Sequencer?.Database?.entryExists?.(key)) ?? null;
const runeName = (effect) => `ta-hex-${effect.id}`;

/** One client plays (Sequencer shares it with everyone): the GM, else the one who changed the effect. */
function playsHere(effect, userId) {
  if (effect?.flags?.[MODULE_ID]?.automation !== ID) return false;
  if (!globalThis.Sequence || !game.modules.get("sequencer")?.active) return false;
  return game.users.activeGM ? game.user.isActiveGM : userId === game.user.id;
}

function showRune(effect, userId) {
  if (!playsHere(effect, userId)) return;
  const tokens = effect.parent?.getActiveTokens?.() ?? [];
  const rune = firstEntry(RUNES);
  const sound = firstEntry(SOUNDS);
  if (!tokens.length || (!rune && !sound)) return;
  const sequence = new Sequence();
  if (sound) sequence.sound().file(sound).volume(0.5);
  if (rune) {
    for (const token of tokens) {
      sequence.effect().name(runeName(effect)).file(rune).attachTo(token).scaleToObject(1.6).belowTokens()
        .opacity(0.8).fadeIn(500).fadeOut(800).persist();
    }
  }
  return sequence.play();
}

function hideRune(effect, userId) {
  if (!playsHere(effect, userId)) return;
  return globalThis.Sequencer?.EffectManager?.endEffects?.({ name: runeName(effect) });
}
