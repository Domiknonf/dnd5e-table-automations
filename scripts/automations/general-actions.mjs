import { MODULE_ID } from "../const.mjs";
import { takeActions } from "./monk-focus-actions.mjs";
import { hide, endHidden, hasVerbal } from "./rogue-cunning-action.mjs";
import { haloDistance } from "./druid-halo-of-spores.mjs";
import { targetOfRoll, usesMidi, attackerToken } from "./invisible-attacks.mjs";
import { premade, identifierOf, premadeActionsOf, singleActionsOf, giveActions, replacementFor, replaceItem, ACTION_KINDS as KINDS, ACTIONS_ITEM } from "../lib/conflicts.mjs";
import { esc, header, option, body } from "../lib/choice-dialog.mjs";
import { linkToCanvas } from "../lib/canvas-pick.mjs";
import { displayName } from "../lib/actors.mjs";

/**
 * The actions every creature has (PHB 2024) that the owner wants played out: Dodge,
 * Disengage, Dash, Stabilize and Hide. dnd5e has no item for them, so nothing on the
 * sheet or the HUD could take them. This module's compendium has one item, "Actions",
 * with an activity for each; the GM is offered once to put it on the player characters.
 * (Help, Search and Ready were in it up to 0.27.1; the owner did not want them.)
 *
 * - Dash, Disengage, Dodge: the effects the monk's options use (monk-focus-actions.mjs).
 * - Hide: the Stealth check and the Hidden effect of Cunning Action.
 * - Stabilize (the Help action's first aid): a Medicine check against DC 10 for a creature
 *   at 0 HP within 5 feet. On a success its death saves are cleared and it is Stable, until
 *   it regains hit points or fails a death save again (damage at 0 HP is one). The GM's
 *   client writes it, since the player rarely owns the patient. With a Healer's Kit on the
 *   sheet the player is asked: one of its uses and no check, or the check. Using the kit
 *   itself stabilizes too; dnd5e has taken the use by then.
 *
 * CPR's or Gambit's single items for these actions are replaced by it (give() and the
 * GM's Clean up); the compendium has each action as an item of its own too, so CPR's
 * Medkit can swap a single "Disengage" for ours.
 *
 * An item simply named after one of the actions (or Nimble Escape) counts too, unless it
 * is a CPR / Gambit's one or brings effects of its own: those do it themselves.
 */

const ID = "generalActions";
const QUERY = `${MODULE_ID}.${ID}`;
const QUERY_TIMEOUT = 15_000;
const OFFERED = "generalActionsOffered";
const SWEPT = "generalActionsSwept";
const SECOND_GM_WAIT = 10_000;
const MEDICINE_DC = 10;
const KIT = "healers-kit";
const STABLE_IMG = "systems/dnd5e/icons/svg/statuses/stable.svg";

export default {
  id: ID,
  name: "Actions for everyone: Dodge, Disengage, Dash, Stabilize, Hide",
  hint: "Using the \"Actions\" item (this module's compendium) takes the action: Dodge and Disengage put on their effect, Dash adds your Speed, Stabilize rolls Medicine against DC 10 for a creature at 0 HP or spends a use of a Healer's Kit, Hide rolls Stealth against DC 15. The GM is offered once to give the item to the player characters.",

  register(ctx) {
    game.settings.register(MODULE_ID, OFFERED, { scope: "world", config: false, type: Boolean, default: false });
    game.settings.register(MODULE_ID, SWEPT, { scope: "world", config: false, type: Boolean, default: false });
    CONFIG.queries ??= {};
    CONFIG.queries[QUERY] = ctx.guard(answer);

    ctx.on("dnd5e.postUseActivity", (activity) => onUse(activity));

    // Hidden also ends with Cunning Action's switch off; ending it twice does nothing.
    ctx.on("midi-qol.AttackRollComplete", (workflow) => endHidden(workflow?.actor));
    ctx.on("dnd5e.rollAttackV2", (rolls, data) => endHidden(data?.subject?.actor));

    // Without Midi QoL; under it the Dodge effect's own flag does this.
    ctx.on("dnd5e.preRollAttackV2", (config) => {
      if (!usesMidi() && dodges(targetOfRoll()?.actor)) config.disadvantage = true;
    });

    ctx.on("updateActor", (actor, changes) => endStable(actor, changes));

    Hooks.once("ready", ctx.guard(() => {
      if (game.user.isGM) return atLogin();
    }));
  },

  api: {
    /** By hand: `api.generalActions.take(actor, "dash")`. */
    take: (actor, kind) => take(actor?.actor ?? actor, KINDS.includes(kind) ? kind : null, null),
    /**
     * Gives the Actions item to the selected tokens, in place of CPR's single ones; with none selected, the question
     * for all player characters.
     */
    give: async () => {
      if (!game.user.isGM) return ui.notifications.warn("Only the GM can hand out the Actions item.");
      await refresh();
      const picked = (canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(Boolean);
      return picked.length ? give(picked) : offer(true);
    },
    /**
     * Every actor of the world and every unlinked token: CPR's general actions off, the
     * Actions item on. Shows first whom it finds and what would go.
     */
    replaceAll: () => replaceAll(),
    /** Swaps outdated Actions items now, and says how many there were. */
    refresh: () => game.user.isGM ? refresh({ report: true }) : ui.notifications.warn("Only the GM can update the Actions items.")
  }
};

/* -------------------------------------------- */
/*  1. The use                                   */
/* -------------------------------------------- */

const kindIn = (name) => KINDS.find(kind => new RegExp(`\\b${kind}\\b`, "i").test(String(name ?? ""))) ?? null;

/** The action an activity takes: a kind, "ask" (Nimble Escape with one activity), or null. */
export function kindOf(activity) {
  const item = activity?.item;
  if (item?.type !== "feat") return null;
  const identifier = identifierOf(item);
  if (identifier === ACTIONS_ITEM) return kindIn(activity.name);
  const named = KINDS.includes(identifier);
  if (!named && identifier !== "nimble-escape") return null;
  // A premade, or an item with effects of its own (dnd5e 6 may only name their uuid).
  if (premade(item) || [...(activity.effects ?? [])].some(e => e.effect || e.uuid)) return null;
  if (named) return identifier;
  const kind = kindIn(activity.name);
  return ["hide", "disengage"].includes(kind) ? kind : "ask";
}

function onUse(activity) {
  const actor = activity?.actor;
  if (!actor?.isOwner) return;
  // As for Cunning Action: a spell with a Verbal component gives a hidden creature away.
  if (activity.item?.type === "spell") return hasVerbal(activity.item) ? endHidden(actor) : undefined;
  if (isKit(activity.item) && activity.type === "utility" && !premade(activity.item))
    return stabilize(actor, targetOfRoll(), { kit: "used" });
  const kind = kindOf(activity);
  if (!kind) return;
  // Read now: the HUD and Midi put the user's old targets back once the use is over.
  return take(actor, kind, activity, targetOfRoll());
}

async function take(actor, kind, activity, target = targetOfRoll()) {
  if (!actor?.isOwner) return ui.notifications.warn("Select a creature you own first.");
  if (kind === "ask") kind = await askNimble(actor, activity?.item);
  switch (kind) {
    case "dash": case "disengage": case "dodge": return takeActions(actor, activity, [kind]);
    case "hide": return hide(actor, activity?.item);
    case "stabilize": return stabilize(actor, target);
  }
}

async function askNimble(actor, item) {
  const options = [
    option({ type: "radio", name: "kind", value: "hide", img: "icons/magic/perception/silhouette-stealth-shadow.webp", title: "Hide", checked: true,
      effect: "Stealth check against <strong>DC 15</strong>. Success: <strong>Invisible</strong> until it attacks or makes noise." }),
    option({ type: "radio", name: "kind", value: "disengage", img: "icons/skills/movement/feet-winged-boots-brown.webp", title: "Disengage",
      effect: "Its movement doesn't provoke Opportunity Attacks this turn." })
  ];
  return pick("Nimble Escape", "kind", body(
    header({ img: item?.img ?? actor.img, title: `${esc(displayName(actor))}: Nimble Escape`, sub: "Bonus Action" }), options));
}

/** A radio question; the picked value, or null. `scene` ties the options to the map. */
async function pick(title, name, content, sceneId = null) {
  let unlink = () => {};
  try {
    const answer = await foundry.applications.api.DialogV2.wait({
      window: { title, icon: "fa-solid fa-person-running" },
      position: { width: 440 },
      content,
      rejectClose: false,
      render: (event, dialog) => { if (sceneId) unlink = linkToCanvas(dialog?.element, { sceneId, name }); },
      buttons: [
        { action: "ok", label: "Go", icon: "fa-solid fa-check", default: true,
          callback: (event, button) => button.form?.elements?.[name]?.value ?? null },
        { action: "cancel", label: "Nothing", icon: "fa-solid fa-xmark", callback: () => null }
      ]
    });
    return typeof answer === "string" && answer !== "ok" && answer !== "cancel" ? answer : null;
  } finally { unlink(); }
}

/** Dodging, and able to: not Incapacitated, not at Speed 0. */
function dodges(actor) {
  if (!actor?.statuses?.has?.("dodging")) return false;
  return !["incapacitated", "stunned", "paralyzed", "petrified", "unconscious", "grappled", "restrained"].some(s => actor.statuses.has(s));
}

/* -------------------------------------------- */
/*  2. Stabilize                                 */
/* -------------------------------------------- */

const docOf = (token) => token?.document ?? token ?? null;

/** At 0 HP, not dead and not stable yet. */
function dying(actor) {
  const hp = Number(actor?.system?.attributes?.hp?.value);
  return hp <= 0 && !["dead", "stable"].some(s => actor.statuses?.has?.(s));
}

const isKit = (item) => identifierOf(item) === KIT;
const usesLeft = (item) => Number(item?.system?.uses?.value ?? (Number(item?.system?.uses?.max) - (Number(item?.system?.uses?.spent) || 0))) || 0;

/** A check, or no check and a use of the Healer's Kit; null when the player backs out. */
async function askHow(actor, target, kit) {
  const left = usesLeft(kit);
  return pick("Stabilize", "how", body(
    header({ img: actor.img, title: `${esc(displayName(actor))}: Stabilize ${esc(docOf(target).name)}` }),
    [
      option({ type: "radio", name: "how", value: "kit", checked: true, img: kit.img, title: esc(kit.name),
        cost: `${left} left`, effect: "No check. Spends one use." }),
      option({ type: "radio", name: "how", value: "check", img: "icons/magic/life/crosses-trio-red.webp", title: "Medicine check",
        effect: `Against <strong>DC ${MEDICINE_DC}</strong>.` })
    ]));
}

/** One use off the kit, the way dnd5e does it: an empty one is thrown away, or the next of the stack opened. */
async function spendKit(kit) {
  if (usesLeft(kit) > 1 || !kit.system.uses.autoDestroy) {
    return kit.update({ "system.uses.spent": (Number(kit.system.uses.spent) || 0) + 1 });
  }
  const quantity = Number(kit.system.quantity) || 1;
  if (quantity > 1) return kit.update({ "system.uses.spent": 0, "system.quantity": quantity - 1 });
  return kit.delete();
}

/** `kit: "used"`: the kit itself was used, its use is spent already. */
async function stabilize(actor, target, { kit = null } = {}) {
  const me = attackerToken(actor);
  if (!dying(target?.actor) || target.actor.uuid === actor.uuid) target = await askPatient(actor, me);
  if (!target) return null;
  const name = docOf(target).name;
  const carried = kit ? null : [...(actor.items ?? [])].find(i => isKit(i) && usesLeft(i) > 0);
  const how = kit ? "kit" : carried ? await askHow(actor, target, carried) : "check";
  if (!how) return null;
  if (how === "kit") {
    if (!await askGM({ what: "stabilize", uuid: target.actor.uuid })) return null;
    if (carried) await spendKit(carried);
    ui.notifications.info(`${name} is Stable (Healer's Kit).`);
    return true;
  }
  const result = await actor.rollSkill({ skill: "med", target: MEDICINE_DC }, { configure: false }, {});
  const roll = Array.isArray(result) ? result[0] : result;
  const total = Number(roll?.total);
  if (!Number.isFinite(total)) return null;
  if (total < MEDICINE_DC) {
    ui.notifications.info(`${displayName(actor)} fails to stabilize ${name} (Medicine ${total} vs DC ${MEDICINE_DC}).`);
    return total;
  }
  if (await askGM({ what: "stabilize", uuid: target.actor.uuid })) ui.notifications.info(`${name} is Stable.`);
  return total;
}

/** The dying creature within 5 feet: the only one, or a question. */
async function askPatient(actor, me) {
  const scene = docOf(me)?.parent;
  const near = !me ? [] : [...(canvas?.tokens?.placeables ?? [])].filter(t => t?.actor && t.actor.uuid !== actor.uuid
    && dying(t.actor) && !docOf(t).hidden && haloDistance(scene, docOf(me), docOf(t)) <= 5);
  if (!near.length) {
    ui.notifications.warn("Stabilize: no dying creature within 5 feet.");
    return null;
  }
  if (near.length === 1) return near[0];
  const id = await pick("Stabilize", "target", body(
    header({ img: actor.img, title: `${esc(displayName(actor))}: Stabilize`, sub: `Medicine against DC ${MEDICINE_DC}` }),
    near.map((t, i) => option({ type: "radio", name: "target", value: t.id, checked: i === 0,
      img: docOf(t).texture?.src ?? t.actor.img, title: esc(docOf(t).name) }))
  ), scene?.id);
  return near.find(t => t.id === id) ?? null;
}

/** On the GM's client: the death saves cleared and the Stable condition on. */
async function makeStable(actor) {
  if (!dying(actor)) return false;
  if (actor.system.attributes.death) {
    await actor.update({ "system.attributes.death.success": 0, "system.attributes.death.failure": 0 });
  }
  const known = CONFIG.statusEffects?.some?.(s => s.id === "stable");
  const base = known ? await ActiveEffect.implementation.fromStatusEffect("stable") : { name: "Stable", img: STABLE_IMG, statuses: ["stable"] };
  const data = base.toObject?.() ?? base;
  const icon = CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS;
  if (icon !== undefined) data.showIcon = icon;
  data.description = "<p>Stable: no death saving throws, but still Unconscious at 0 Hit Points. Regains 1 Hit Point after 1d4 hours. Damage ends it.</p>";
  data.flags = foundry.utils.mergeObject(data.flags ?? {}, { [MODULE_ID]: { automation: ID, kind: "stable" } });
  await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  return true;
}

/** Hit points back, or a failed death save: no longer Stable. One client does it. */
async function endStable(actor, changes) {
  if (!game.user.isActiveGM) return;
  const changed = changes?.system?.attributes ?? {};
  if (!(Number(changed.hp?.value) > 0) && !(Number(changed.death?.failure) > 0)) return;
  const ids = [...(actor.effects ?? [])]
    .filter(e => e.flags?.[MODULE_ID]?.automation === ID && e.flags[MODULE_ID].kind === "stable")
    .map(e => e.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

/* -------------------------------------------- */
/*  3. The GM's client                           */
/* -------------------------------------------- */

async function askGM(request) {
  if (game.user.isGM) return answer(request);
  const gm = game.users?.activeGM;
  if (!gm) return ui.notifications.warn("No GM online to finish this action.");
  return gm.query(QUERY, request, { timeout: QUERY_TIMEOUT }).catch(err =>
    console.warn(`${MODULE_ID} | ${ID}: the GM's client did not answer`, err));
}

/** CONFIG.queries handler. Only ever makes a dying creature Stable. */
async function answer({ what, uuid } = {}) {
  if (!game.user.isGM || what !== "stabilize") return false;
  const actor = uuid ? await fromUuid(uuid) : null;
  return actor ? makeStable(actor) : false;
}

/* -------------------------------------------- */
/*  4. Handing out the item                      */
/* -------------------------------------------- */

const hasItem = (actor) => [...(actor?.items ?? [])].some(i => identifierOf(i) === ACTIONS_ITEM);

/** CPR's own setting puts its actions on every token placed: ours would be joined by them again. */
function cprAddsActions() {
  if (!game.modules.get("chris-premades")?.active) return false;
  try { return Number(game.settings.get("chris-premades", "addActions")) > 0; } catch { return false; }
}
const CPR_HINT = "CPR adds its own actions to every token placed. Switch that off: Cauldron of Plentiful Resources, Mechanics, \"Add Actions to Tokens\": Disabled.";

/** Unlinked tokens of every scene that have items of their own, beside their actor's. */
const ownItemTokens = () => [...(game.scenes ?? [])].flatMap(scene => [...(scene.tokens ?? [])])
  .filter(t => !t.actorLink && t.delta?._source?.items?.length && t.actor);

const activityIds = (item) => {
  const all = item?.system?.activities;
  const list = all?.contents ?? (all?.[Symbol.iterator] ? [...all] : Object.values(all ?? {}));
  return list.map(a => a?.id ?? a?._id).filter(Boolean).sort().join();
};
const versionOf = (item) => item?.flags?.[MODULE_ID]?.version ?? null;

/**
 * An Actions item from an earlier version of the compendium is swapped for the current
 * one (0.28.0 changed which actions it has), on actors and on unlinked tokens with items
 * of their own. Told apart by the activities it has as well as by the version flag, and
 * found by its identifier alone: a copy may have lost this module's flags (live, 0.28.0:
 * old copies stayed, without a word). `report` says what was found even if nothing was
 * done. Returns `{found, updated, failed, version}`.
 */
async function refresh({ report = false } = {}) {
  const itemOf = (actor) => [...(actor?.items ?? [])].find(i => i.type === "feat" && identifierOf(i) === ACTIONS_ITEM);
  const holders = [...(game.actors ?? []), ...ownItemTokens().map(t => t.actor)].filter(itemOf);
  const result = { found: holders.length, updated: 0, failed: 0, version: null };
  if (!holders.length) {
    if (report) ui.notifications.info("No creature has an Actions item.");
    return result;
  }
  const source = await replacementFor({ type: "feat" }, "ta", ACTIONS_ITEM);
  if (!source) {
    ui.notifications.error("The Actions item is missing from the Table Automations compendium.");
    return result;
  }
  result.version = versionOf(source);
  let why = "";
  for (const actor of holders) {
    // Looked up now: a token that shares its actor's item has the new one by this time.
    const item = itemOf(actor);
    if (!item || (versionOf(item) === result.version && activityIds(item) === activityIds(source))) continue;
    try {
      await replaceItem(actor, item, "ta", ACTIONS_ITEM);
      result.updated++;
    } catch (err) {
      result.failed++;
      why ||= `${actor.name}: ${err.message}`;
      console.error(`${MODULE_ID} | updating the Actions item of ${actor.name} failed`, err);
    }
  }
  if (result.updated || report) ui.notifications.info(`Actions item (${result.version}): ${result.updated} of ${result.found} updated.`);
  if (result.failed) ui.notifications.error(`Actions item: ${result.failed} could not be updated. ${why}`, { permanent: true });
  return result;
}

/**
 * Where the Actions item is in use, single actions left beside it are shown to the GM once,
 * without having to know the macro.
 */
async function sweepOnce() {
  if (game.settings.get(MODULE_ID, SWEPT)) return;
  const inUse = [...(game.actors ?? []), ...ownItemTokens().map(t => t.actor)].some(hasItem);
  if (!inUse || !cprHolders().some(row => row.names.size)) return;
  await replaceAll();
  await game.settings.set(MODULE_ID, SWEPT, true);
}

/** At a GM's login. A second GM waits first, so that two clients never swap the same item. */
async function atLogin() {
  if (!game.user.isActiveGM) {
    await new Promise(resolve => setTimeout(resolve, SECOND_GM_WAIT));
    await refresh();
    return sweepOnce();
  }
  await refresh();
  if (!game.settings.get(MODULE_ID, OFFERED)) await offer();
  return sweepOnce();
}

/** Once per world (or by hand): which player characters get the item. */
async function offer(byHand = false) {
  const open = [...(game.actors ?? [])].filter(a => a.type === "character" && a.hasPlayerOwner
    && (!hasItem(a) || premadeActionsOf(a).length));
  if (!open.length) {
    if (byHand) ui.notifications.info("Every player character has the Actions item already.");
    return;
  }
  const replaces = (actor) => {
    const names = premadeActionsOf(actor).map(i => i.name);
    return names.length ? `Replaces the premade ${esc(names.join(", "))}.` : "";
  };
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Table Automations: Actions", icon: "fa-solid fa-person-running" },
    position: { width: 440 },
    content: body(
      header({ img: "icons/skills/movement/figure-running-gray.webp", title: "Give the Actions item to these characters?",
        sub: "One slot on the bar for Dodge, Disengage, Dash, Stabilize and Hide" }),
      open.map(a => option({ name: `give-${a.id}`, checked: true, img: a.img, title: esc(a.name), effect: replaces(a) })),
      cprAddsActions() ? esc(CPR_HINT) : ""),
    rejectClose: false,
    buttons: [
      { action: "ok", label: "Give", icon: "fa-solid fa-check", default: true,
        callback: (event, button) => open.filter(a => button.form?.elements?.[`give-${a.id}`]?.checked).map(a => a.id) },
      { action: "cancel", label: "No, thanks", icon: "fa-solid fa-xmark", callback: () => [] }
    ]
  });
  // Closed without an answer: asked again next time.
  if (!Array.isArray(picked)) return;
  if (picked.length) await give(open.filter(a => picked.includes(a.id)));
  await game.settings.set(MODULE_ID, OFFERED, true);
}
/**
 * Whom CPR gave its actions: `{id, name, img, where, actors, names}`, one row per actor and
 * one per kind of unlinked token on a scene (six goblins are one row). A player character
 * without the Actions item is on the list too, with nothing to remove.
 */
export function cprHolders() {
  const rows = new Map();
  const add = (key, base, actor, items) => {
    const row = rows.get(key) ?? { id: `row${rows.size}`, ...base, actors: [], names: new Set() };
    row.actors.push(actor);
    items.forEach(i => row.names.add(i.name));
    rows.set(key, row);
  };
  for (const actor of game.actors ?? []) {
    const items = singleActionsOf(actor);
    const player = actor.type === "character" && actor.hasPlayerOwner;
    if (!items.length && (!player || hasItem(actor))) continue;
    add(actor.id, { name: actor.name, img: actor.img, where: "", player }, actor, items);
  }
  for (const token of ownItemTokens()) {
    // Only what the token has itself: the rest goes with its actor's.
    const own = new Set(token.delta._source.items.map(i => i._id));
    const items = singleActionsOf(token.actor).filter(i => own.has(i.id));
    if (!items.length) continue;
    const scene = token.parent;
    add(`${scene?.id}.${token.actorId ?? token.id}`, { name: token.name, img: token.texture?.src, where: scene?.name ?? "", player: false }, token.actor, items);
  }
  return [...rows.values()].sort((a, b) => (b.player - a.player) || a.name.localeCompare(b.name));
}

async function replaceAll() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can replace the actions.");
  await refresh();
  const hint = cprAddsActions() ? CPR_HINT : "";
  const rows = cprHolders();
  if (!rows.length) {
    ui.notifications.info("No single actions left on any actor or token.");
    if (hint) ui.notifications.warn(hint, { permanent: true });
    return;
  }
  const effect = (row) => row.names.size ? `Removes ${esc([...row.names].sort().join(", "))}.` : "Has none, gets the Actions item.";
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Replace single actions", icon: "fa-solid fa-broom" },
    position: { width: 520 },
    content: body(
      header({ img: "icons/skills/movement/figure-running-gray.webp", title: "Replace these single actions with the Actions item?",
        sub: "Ticked: the actions listed are deleted, Actions is added. Nothing else changes." }),
      [`<div class="ta-scroll">${rows.map(row => option({ name: row.id, checked: true, img: row.img,
        title: `${esc(row.name)}${row.actors.length > 1 ? ` (${row.actors.length} tokens)` : ""}`,
        cost: row.where ? row.where : null, effect: effect(row) })).join("")}</div>`],
      esc(hint)),
    rejectClose: false,
    buttons: [
      { action: "ok", label: "Replace", icon: "fa-solid fa-check",
        callback: (event, button) => rows.filter(r => button.form?.elements?.[r.id]?.checked).map(r => r.id) },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", default: true, callback: () => null }
    ]
  });
  if (!Array.isArray(picked) || !picked.length) return;
  // Actors come before tokens: a token then finds the item its actor just got.
  const actors = rows.filter(r => picked.includes(r.id)).sort((a, b) => !!a.where - !!b.where).flatMap(r => r.actors);
  return give(actors, (actor) => ownSingles(actor));
}

/** The premade actions that can be deleted here: an unlinked token's own, or all of an actor's. */
function ownSingles(actor) {
  const items = singleActionsOf(actor);
  const delta = actor.isToken ? actor.token?.delta?._source?.items : null;
  if (!actor.isToken) return items;
  const own = new Set((delta ?? []).map(i => i._id));
  return items.filter(i => own.has(i.id));
}

/** The item for each of them, in place of CPR's or Gambit's single ones. */
async function give(actors, removing = premadeActionsOf) {
  let given = 0, removed = 0;
  for (const actor of new Set(actors)) {
    try {
      const done = await giveActions(actor, removing(actor));
      given += done.given ? 1 : 0;
      removed += done.removed;
    } catch (err) {
      console.error(`${MODULE_ID} | Actions for ${actor.name} failed`, err);
      ui.notifications.error(`${actor.name}: ${err.message}`);
    }
  }
  ui.notifications.info(`Actions item given to ${given} ${given === 1 ? "creature" : "creatures"}`
    + `${removed ? `, ${removed} single ${removed === 1 ? "action" : "actions"} removed` : ""}.`);
  if (removed && cprAddsActions()) ui.notifications.warn(CPR_HINT, { permanent: true });
  return given;
}
