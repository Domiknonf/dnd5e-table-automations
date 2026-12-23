import { MODULE_ID, HUD_ID } from "../const.mjs";
import { takeActions } from "./monk-focus-actions.mjs";
import { hide, endHidden, hasVerbal } from "./rogue-cunning-action.mjs";
import { haloDistance } from "./druid-halo-of-spores.mjs";
import { targetOfRoll, usesMidi, attackerToken } from "./invisible-attacks.mjs";
import { untilStartOfNextTurn } from "../lib/next-turn.mjs";
import { premade, identifierOf, premadeActionsOf, giveActions, ACTION_KINDS as KINDS, ACTIONS_ITEM } from "../lib/conflicts.mjs";
import { esc, header, option, body } from "../lib/choice-dialog.mjs";
import { linkToCanvas } from "../lib/canvas-pick.mjs";
import { displayName } from "../lib/actors.mjs";

/**
 * The actions every creature has (PHB 2024): Dash, Disengage, Dodge, Hide, Help, Search
 * and Ready. dnd5e has no item for them, so nothing on the sheet or the HUD could take
 * them. This module's compendium has one item, "Actions", with an activity for each; the
 * GM is offered once to put it on the player characters.
 *
 * - Dash, Disengage, Dodge: the effects the monk's options use (monk-focus-actions.mjs).
 * - Hide: the Stealth check and the Hidden effect of Cunning Action.
 * - Help (the attack kind): a marker "Help" on the HELPER that names the enemy. The next
 *   attack roll of one of the helper's allies against it has Advantage and uses it up;
 *   otherwise it ends at the start of the helper's next turn. On the helper and not on
 *   the enemy, because the player owns the helper and the end hangs on its turn.
 * - Search: a Perception check. The GM is asked whether it finds the hidden enemies whose
 *   Stealth it reaches; whether they can be seen at all from there is the GM's call.
 * - Ready: a marker until the start of the next turn.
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
const IMG = {
  help: "icons/skills/social/diplomacy-handshake-yellow.webp",
  ready: "icons/magic/time/hourglass-yellow-green.webp"
};

export default {
  id: ID,
  name: "Actions for everyone: Dash, Disengage, Dodge, Hide, Help, Search, Ready",
  hint: "Using the \"Actions\" item (this module's compendium) takes the action: Dash adds your Speed, Disengage and Dodge put on their effect, Hide rolls Stealth against DC 15, Help gives an ally's next attack Advantage, Search rolls Perception against hidden enemies, Ready marks the creature. The GM is offered once to give the item to the player characters.",

  register(ctx) {
    game.settings.register(MODULE_ID, OFFERED, { scope: "world", config: false, type: Boolean, default: false });
    CONFIG.queries ??= {};
    CONFIG.queries[QUERY] = ctx.guard(answer);

    ctx.on("dnd5e.postUseActivity", (activity) => onUse(activity));

    // Hidden also ends with Cunning Action's switch off; ending it twice does nothing.
    ctx.on("midi-qol.AttackRollComplete", async (workflow) => {
      await endHidden(workflow?.actor);
      await spendHelp(workflow?.token ?? workflow?.actor, [...(workflow?.targets ?? [])][0]);
    });
    ctx.on("dnd5e.rollAttackV2", async (rolls, data) => {
      const actor = data?.subject?.actor;
      if (usesMidi()) return;
      const target = targetOfRoll();
      await endHidden(actor);
      await spendHelp(attackerToken(actor), target);
    });

    // Advantage: Midi's own moment (see invisible-attacks.mjs), or dnd5e's without Midi.
    ctx.on("midi-qol.preAttackRollConfig", (workflow) => {
      const target = [...(workflow?.targets ?? [])][0];
      if (helpersAgainst(workflow?.token ?? workflow?.actor, target).length)
        workflow.attackRollModifierTracker?.advantage?.add?.("TA: Help", "Help");
    });
    ctx.on("dnd5e.preRollAttackV2", (config) => {
      if (usesMidi()) return;
      const target = targetOfRoll();
      if (helpersAgainst(attackerToken(config?.subject?.actor), target).length) config.advantage = true;
      // Under Midi QoL the Dodge effect's own flag does this.
      if (dodges(target?.actor)) config.disadvantage = true;
    });

    Hooks.once("ready", ctx.guard(() => {
      if (!game.user.isGM || !game.user.isActiveGM || game.settings.get(MODULE_ID, OFFERED)) return;
      return offer();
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
      const picked = (canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(Boolean);
      return picked.length ? give(picked) : offer(true);
    }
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
    case "help": return help(actor, activity, target);
    case "search": return search(actor);
    case "ready": return mark(actor, activity, "ready", {
      name: "Ready", img: IMG.ready,
      note: "Readied: when the trigger happens, use your Reaction",
      description: "<p>You readied an action. When its trigger happens before the start of your next turn, you can take it with your Reaction. A readied spell is cast now and needs Concentration until you release it.</p>"
    });
  }
}

/** Puts a marker effect on the creature, in place of its earlier one of that kind. */
async function mark(actor, activity, kind, { name, img, note, description, data = {} }) {
  await removeEffects(ours(actor, kind));
  const icon = CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS;
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name, img, description,
    origin: activity?.item?.uuid ?? actor.uuid,
    ...(icon !== undefined ? { showIcon: icon } : {}),
    flags: {
      [MODULE_ID]: { automation: ID, kind, ...data, expiry: untilStartOfNextTurn() },
      [HUD_ID]: { restrictions: { note } }
    }
  }]);
}

const ours = (actor, kind) => [...(actor?.effects ?? [])]
  .filter(e => e.flags?.[MODULE_ID]?.automation === ID && e.flags[MODULE_ID].kind === kind);

async function removeEffects(effects) {
  for (const effect of effects) {
    const actor = effect.parent;
    if (actor?.effects?.has && !actor.effects.has(effect.id)) continue;
    await (actor ? actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]) : effect.delete());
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

/* -------------------------------------------- */
/*  2. Help                                      */
/* -------------------------------------------- */

const docOf = (token) => token?.document ?? token ?? null;
const isEnemy = (a, b) => docOf(a)?.disposition !== docOf(b)?.disposition;
const tokensOnMap = () => [...(canvas?.tokens?.placeables ?? [])].filter(t => t?.actor);

async function help(actor, activity, target) {
  const me = attackerToken(actor);
  if (!me) return ui.notifications.warn("Help: no token on this scene.");
  if (!target || docOf(target).uuid === docOf(me).uuid || !isEnemy(me, target)) target = await askEnemy(actor, me);
  if (!target) return;
  const name = docOf(target).name;
  const made = await mark(actor, activity, "help", {
    name: `Help (against ${name})`, img: IMG.help,
    note: `The next attack of an ally against ${name} has Advantage`,
    description: `<p>You distract ${esc(name)}: the next attack roll by one of your allies against it has Advantage. Until the start of your next turn.</p>`,
    data: { target: docOf(target).uuid, helper: docOf(me).uuid }
  });
  ui.notifications.info(`${displayName(actor)} helps: the next attack of an ally against ${name} has Advantage.`);
  return made;
}

/** The enemy within 5 feet: the only one, or a question. */
async function askEnemy(actor, me) {
  const scene = docOf(me).parent;
  const near = tokensOnMap().filter(t => isEnemy(me, t) && !docOf(t).hidden
    && Number(t.actor.system?.attributes?.hp?.value ?? 1) > 0
    && haloDistance(scene, docOf(me), docOf(t)) <= 5);
  if (!near.length) {
    ui.notifications.warn("Help: no enemy within 5 feet to distract. For an ability check, the ally just rolls with Advantage.");
    return null;
  }
  if (near.length === 1) return near[0];
  const id = await pick("Help", "target", body(
    header({ img: actor.img, title: `${esc(displayName(actor))}: Help`, sub: "Whom do you distract?" }),
    near.map((t, i) => option({ type: "radio", name: "target", value: t.id, checked: i === 0,
      img: docOf(t).texture?.src ?? t.actor.img, title: esc(docOf(t).name) }))
  ), scene?.id);
  return near.find(t => t.id === id) ?? null;
}

/** The Help markers an attack of `attacker` against `target` can use: an ally's, for this target. */
export function helpersAgainst(attacker, target) {
  const me = docOf(attacker);
  const it = docOf(target);
  if (!me?.uuid || !it?.uuid) return [];
  const found = [];
  const seen = new Set();
  for (const token of tokensOnMap()) {
    const doc = docOf(token);
    if (seen.has(token.actor.uuid) || doc.uuid === me.uuid || token.actor.uuid === me.actor?.uuid || isEnemy(doc, me)) continue;
    seen.add(token.actor.uuid);
    found.push(...ours(token.actor, "help").filter(e => !e.disabled && e.flags[MODULE_ID].target === it.uuid));
  }
  return found;
}

/** After the attack roll: the Help it used is gone. The GM's client removes what this one may not. */
async function spendHelp(attacker, target) {
  const used = helpersAgainst(attacker, target);
  await removeEffects(used.filter(e => e.isOwner !== false));
  const rest = used.filter(e => e.isOwner === false).map(e => e.uuid);
  if (rest.length) await askGM({ what: "spendHelp", uuids: rest });
}

/** Dodging, and able to: not Incapacitated, not at Speed 0. */
function dodges(actor) {
  if (!actor?.statuses?.has?.("dodging")) return false;
  return !["incapacitated", "stunned", "paralyzed", "petrified", "unconscious", "grappled", "restrained"].some(s => actor.statuses.has(s));
}

/* -------------------------------------------- */
/*  3. Search                                    */
/* -------------------------------------------- */

async function search(actor) {
  const result = await actor.rollSkill({ skill: "prc" }, { configure: false }, {});
  const roll = Array.isArray(result) ? result[0] : result;
  const total = Number(roll?.total);
  if (!Number.isFinite(total)) return null;
  // What there is to find stays with the GM: the player's client says nothing about it.
  await askGM({ what: "search", token: docOf(attackerToken(actor))?.uuid ?? null, total });
  return total;
}

/** Hidden enemies of the searcher whose Stealth the check reaches. */
export function foundBy(searcher, total) {
  const me = docOf(searcher);
  const hiddenOf = (actor) => [...(actor?.effects ?? [])].find(e => e.flags?.[MODULE_ID]?.kind === "hidden" && !e.disabled);
  return tokensOnMap()
    .filter(t => docOf(t).parent?.id === me?.parent?.id && isEnemy(t, me))
    .map(token => ({ token, stealth: Number(hiddenOf(token.actor)?.flags[MODULE_ID].stealth) }))
    .filter(f => Number.isFinite(f.stealth) && f.stealth <= total);
}

async function askReveal(tokenUuid, total) {
  const searcher = tokenUuid ? await fromUuid(tokenUuid) : null;
  if (!searcher) return;
  const found = foundBy(searcher, total);
  if (!found.length) return;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Search", icon: "fa-solid fa-magnifying-glass" },
    position: { width: 440 },
    content: body(
      header({ img: searcher.texture?.src, title: `${esc(searcher.name)} searches`, sub: `Perception ${total}` }),
      found.map(({ token, stealth }) => option({ name: `found-${token.id}`, checked: true, img: docOf(token).texture?.src ?? token.actor.img,
        title: esc(docOf(token).name), effect: `Hidden with Stealth ${stealth}. Ticked: no longer hidden.` })),
      "Untick whoever cannot be noticed from there."),
    rejectClose: false,
    buttons: [
      { action: "ok", label: "Found", icon: "fa-solid fa-eye", default: true,
        callback: (event, button) => found.filter(f => button.form?.elements?.[`found-${f.token.id}`]?.checked).map(f => f.token.id) },
      { action: "cancel", label: "Not found", icon: "fa-solid fa-xmark", callback: () => [] }
    ]
  });
  if (!Array.isArray(picked)) return;
  for (const { token } of found) if (picked.includes(token.id)) await endHidden(token.actor);
}

/* -------------------------------------------- */
/*  4. The GM's client                           */
/* -------------------------------------------- */

async function askGM(request) {
  if (game.user.isGM) return answer(request);
  const gm = game.users?.activeGM;
  if (!gm) return ui.notifications.warn("No GM online to finish this action.");
  return gm.query(QUERY, request, { timeout: QUERY_TIMEOUT }).catch(err =>
    console.warn(`${MODULE_ID} | ${ID}: the GM's client did not answer`, err));
}

/** CONFIG.queries handler. Only ever removes Help markers of this automation, or asks the GM. */
async function answer({ what, uuids, token, total } = {}) {
  if (!game.user.isGM) return false;
  if (what === "spendHelp") {
    const effects = (await Promise.all((uuids ?? []).map(uuid => fromUuid(uuid))))
      .filter(e => e?.flags?.[MODULE_ID]?.automation === ID && e.flags[MODULE_ID].kind === "help");
    await removeEffects(effects);
    return true;
  }
  if (what === "search") {
    // Not awaited: the player's client must not wait for the GM's answer.
    askReveal(token, Number(total)).catch(err => console.error(`${MODULE_ID} | Search failed`, err));
    return true;
  }
  return false;
}

/* -------------------------------------------- */
/*  5. Handing out the item                      */
/* -------------------------------------------- */

const hasItem = (actor) => [...(actor?.items ?? [])].some(i => identifierOf(i) === ACTIONS_ITEM);

/** CPR's own setting puts its actions on every token placed: ours would be joined by them again. */
function cprAddsActions() {
  if (!game.modules.get("chris-premades")?.active) return false;
  try { return Number(game.settings.get("chris-premades", "addActions")) > 0; } catch { return false; }
}
const CPR_HINT = "CPR adds its own actions to every token placed. Switch that off: Cauldron of Plentiful Resources, Mechanics, \"Add Actions to Tokens\": Disabled.";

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
        sub: "One slot on the bar for Dash, Disengage, Dodge, Hide, Help, Search and Ready" }),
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

/** The item for each of them, in place of CPR's or Gambit's single ones. */
async function give(actors) {
  let given = 0, removed = 0;
  for (const actor of new Set(actors)) {
    try {
      const done = await giveActions(actor);
      given += done.given ? 1 : 0;
      removed += done.removed;
    } catch (err) {
      console.error(`${MODULE_ID} | Actions for ${actor.name} failed`, err);
      ui.notifications.error(`${actor.name}: ${err.message}`);
    }
  }
  ui.notifications.info(`Actions item given to ${given} ${given === 1 ? "creature" : "creatures"}`
    + `${removed ? `, ${removed} premade ${removed === 1 ? "action" : "actions"} removed` : ""}.`);
  if (removed && cprAddsActions()) ui.notifications.warn(CPR_HINT, { permanent: true });
  return given;
}
