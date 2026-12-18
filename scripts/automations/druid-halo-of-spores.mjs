import { MODULE_ID } from "../const.mjs";
import { combatantOf, featureOf } from "../lib/actors.mjs";
import { tokenDistance } from "../lib/zero-hp.mjs";
import { esc, header, body } from "../lib/choice-dialog.mjs";
import { dieFaces, symbiosisActive } from "./symbiotic-entity.mjs";

/**
 * Halo of Spores (Circle of Spores, TCE):
 *
 *   When a creature you can see moves into a space within 10 feet of you or starts its
 *   turn there, you can use your reaction to deal 1d4 necrotic damage to that creature
 *   unless it succeeds on a Constitution saving throw against your spell save DC.
 *   (1d6 at 6th level, 1d8 at 10th, 1d10 at 14th.)
 *
 * dnd5e has no trigger for either moment, and Midi QoL only offers reactions when the
 * druid is attacked or targeted. So, on the GM's client, during a running encounter:
 *
 * - a token that ENDS a move within 10 ft of the druid, having been farther away, or
 * - a combatant whose turn starts within 10 ft of the druid
 *
 * gets the druid's player asked (the GM with no player online): "use your reaction?".
 * On yes, the player's own client targets the creature and uses the item's save
 * activity - so the reaction is booked like any other (the HUD's gate, Midi's
 * reaction marker), Midi rolls the save and applies the damage, and Symbiotic
 * Entity's second die is added by symbiotic-entity.mjs on the damage roll.
 *
 * Only creatures of another disposition than the druid's token, not hidden, above 0
 * HP. Not asked while the druid is incapacitated, at 0 HP, or has spent the reaction
 * (Midi's marker, the HUD's economy flag, or a yes here this round). A move that only
 * passes through the halo and ends outside it is not caught: only where a move ends
 * is known for certain.
 *
 * The item needs a SAVE activity. Imported 2014 items often have an attack activity
 * instead (Plutonium's TCE import: a melee spell attack); with one of those the GM is
 * warned once and nothing is asked - use this module's compendium version (Medkit).
 */

const ID = "druidHaloOfSpores";
const HALO = "halo-of-spores";
const RANGE = 10;
// Concatenated, not a template literal: tools/verify.mjs reads those as i18n keys.
const QUERY = MODULE_ID + ".haloOfSpores";
const QUERY_TIMEOUT = 30000;
const INCAPACITATING = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious", "dead"];

/** tokenId -> { x, y } where the GM's client last saw it: where a move started. */
const lastSeen = new Map();
/** Druids (actor uuid) whose reaction a yes here spent; back at the start of their turn. */
const spentHere = new Set();
/** druid actor uuid -> the question in flight; a second trigger meanwhile waits for it. */
const pending = new Map();
/** Items already warned about, by uuid. */
const warned = new Set();

export default {
  id: ID,
  name: "Druid (Spores): Halo of Spores",
  hint: "During an encounter, when a creature of another disposition moves to within 10 feet of a Circle of Spores druid, or starts its turn there, the druid's player (or the GM) is asked whether to use the reaction: the item's Constitution save and necrotic damage, with Symbiotic Entity's second die. Needs a GM online and a Halo of Spores item with a save activity (this module's compendium version).",

  register(ctx) {
    // On every client, whatever the switch says: any client may be the one asked.
    CONFIG.queries[QUERY] = answerQuery;
    // Midi QoL offers every reaction-activated activity when its owner is hit. Halo of
    // Spores is not a reaction to being hit; its trigger is handled here.
    Hooks.on("midi-qol.ReactionFilter", filterMidiReactions);
    Hooks.on("ready", rememberAll);
    Hooks.on("canvasReady", rememberAll);
    Hooks.on("createToken", (token) => remember(token));
    ctx.on("updateToken", onUpdateToken);
    ctx.on("combatTurnChange", onTurnChange);
    Hooks.on("deleteCombat", () => spentHere.clear());
    // A position change seen with the switch off must still be remembered.
    Hooks.on("updateToken", (token, changed) => {
      if (!ctx.enabled() && ("x" in (changed ?? {}) || "y" in (changed ?? {}))) remember(token);
    });
  },

  api: {
    /** By hand (GM): `api.druidHaloOfSpores.offer(druidToken, creatureToken)`. */
    offer(druidToken, creatureToken) {
      const druid = druidToken?.document ?? druidToken;
      const creature = creatureToken?.document ?? creatureToken;
      if (!druid?.actor || !creature?.actor) return ui.notifications.warn("Give the druid's token and the creature's token.");
      return offer(druid, creature, "is within 10 feet");
    },
    /** Whether the druid could react now: `{ ok, why }`. */
    check(druidActor) {
      const why = cannotReact(druidActor?.actor ?? druidActor);
      return { ok: !why, why };
    }
  }
};

/* -------------------------------------------- */
/*  Where tokens were                            */
/* -------------------------------------------- */

function remember(token) {
  if (token?.id) lastSeen.set(token.id, { x: token.x, y: token.y });
}

function rememberAll() {
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) remember(token);
}

/**
 * Where the move started. Foundry 13+ passes the movement with the update (origin);
 * otherwise the position this client saw last.
 */
function origin(token, options) {
  const move = options?.movement?.[token.id];
  const from = move?.origin;
  if (Number.isFinite(from?.x) && Number.isFinite(from?.y)) return { x: from.x, y: from.y };
  return lastSeen.get(token.id) ?? null;
}

/* -------------------------------------------- */
/*  The triggers                                 */
/* -------------------------------------------- */

const isGM = () => game.user?.isGM && (!game.users?.activeGM || game.users.activeGM === game.user);

function onUpdateToken(token, changed, options) {
  if (!("x" in (changed ?? {})) && !("y" in (changed ?? {}))) return;
  const from = origin(token, options);
  remember(token);
  if (!isGM() || !from || !inEncounter(token)) return;
  const scene = token.parent;
  const before = { x: from.x, y: from.y, width: token.width, height: token.height };
  for (const druid of druidsNear(token)) {
    // Already inside before the move: it did not move INTO the halo.
    if (tokenDistance(scene, before, druid) <= RANGE) continue;
    queue(druid, token, "moves to within 10 feet");
  }
}

function onTurnChange(combat, prior, current) {
  if (!isGM() || !combat?.started) return;
  const combatant = combat.combatants?.get?.(current?.combatantId)
    ?? combat.combatants?.find?.(c => c.id === current?.combatantId);
  // A new turn of the druid's: its reaction is back.
  if (combatant?.actor) spentHere.delete(combatant.actor.uuid);
  const token = combatant?.token;
  if (!token?.actor) return;
  for (const druid of druidsNear(token)) queue(druid, token, "starts its turn within 10 feet");
}

function inEncounter(token) {
  const combat = game.combat;
  if (!combat?.started) return false;
  return !combat.scene || combat.scene.id === token.parent?.id;
}

/** The druids' tokens on the creature's scene that could use the halo on it now. */
function druidsNear(token) {
  const creature = token.actor;
  if (!creature || token.hidden) return [];
  if (!((Number(creature.system?.attributes?.hp?.value) || 0) > 0)) return [];
  const scene = token.parent;
  const seen = new Set();
  const found = [];
  for (const other of scene?.tokens ?? []) {
    const druid = other.actor;
    if (!druid || other.id === token.id || seen.has(druid.uuid)) continue;
    if (!featureOf(druid, HALO)) continue;
    seen.add(druid.uuid);
    if (other.disposition === token.disposition) continue;
    if (tokenDistance(scene, token, other) > RANGE) continue;
    if (cannotReact(druid)) continue;
    found.push(other);
  }
  return found;
}

/** Why the druid cannot react right now, or null. */
function cannotReact(druid) {
  if (!druid) return "no druid";
  if (!((Number(druid.system?.attributes?.hp?.value) || 0) > 0)) return "at 0 hit points";
  const statuses = druid.statuses ?? new Set();
  const status = INCAPACITATING.find(s => statuses.has?.(s));
  if (status) return status;
  if (reactionSpent(druid)) return "reaction already used";
  return null;
}

function reactionSpent(druid) {
  if (spentHere.has(druid.uuid)) return true;
  try {
    if (globalThis.MidiQOL?.hasUsedReaction?.(druid)) return true;
  } catch { /* an older Midi: ask the HUD below */ }
  return hudReactionSpent(druid);
}

/**
 * The HUD's own count, read from the combatant's economy flag - never written. An
 * economy from an earlier round counts only while the druid's own turn has not come
 * round yet (the HUD refills at the start of that turn).
 */
function hudReactionSpent(druid) {
  const combatant = combatantOf(druid);
  const econ = combatant?.getFlag?.("dnd5e-hud-to-rule-them-all", "economy");
  if (!econ || !((Number(econ.used?.reaction) || 0) > 0)) return false;
  const round = combatant.combat?.round ?? game.combat?.round;
  if (!Number.isFinite(econ.resetRound) || econ.resetRound === round) return true;
  return !turnHasBegun(combatant);
}

function turnHasBegun(combatant) {
  const combat = combatant?.combat ?? game.combat;
  if (!combat?.started || !combatant) return false;
  const index = combat.turns?.findIndex?.(t => t.id === combatant.id) ?? -1;
  if (index < 0) return false;
  return index <= (combat.turn ?? 0);
}

/* -------------------------------------------- */
/*  The question                                 */
/* -------------------------------------------- */

/** One question per druid at a time; the next trigger is looked at once it is answered. */
function queue(druidToken, creatureToken, why) {
  const key = druidToken.actor.uuid;
  const before = pending.get(key) ?? Promise.resolve();
  const next = before.then(() => {
    // Asked again after the earlier answer: maybe the reaction is gone by now.
    if (cannotReact(druidToken.actor)) return;
    if (tokenDistance(creatureToken.parent, creatureToken, druidToken) > RANGE) return;
    return offer(druidToken, creatureToken, why);
  }).catch(err => console.error(`${MODULE_ID} | Halo of Spores failed`, err));
  pending.set(key, next);
  next.finally(() => { if (pending.get(key) === next) pending.delete(key); });
  return next;
}

/** The save activity Halo of Spores is used with, or null. */
export function haloActivity(item) {
  const activities = [...(item?.system?.activities ?? [])];
  return activities.find(a => a.type === "save" && a.activation?.type === "reaction")
    ?? activities.find(a => a.type === "save")
    ?? null;
}

async function offer(druidToken, creatureToken, why) {
  const druid = druidToken.actor;
  const item = featureOf(druid, HALO);
  const activity = haloActivity(item);
  if (!activity) {
    if (item && !warned.has(item.uuid)) {
      warned.add(item.uuid);
      ui.notifications.warn(`Halo of Spores on ${druid.name} has no saving throw activity, so it cannot be used for the reaction. Replace it with the Table Automations compendium version (CPR Medkit).`, { permanent: true });
    }
    return false;
  }

  const levels = Number(druid.classes?.druid?.system?.levels) || 0;
  const formula = haloFormula(item, activity, druid, levels);
  const request = {
    actorUuid: druid.uuid,
    itemId: item.id,
    activityId: activity.id,
    sceneId: creatureToken.parent?.id,
    tokenId: creatureToken.id,
    creatureName: creatureToken.name,
    druidImg: druidToken.texture?.src ?? druid.img,
    why,
    dc: Number(druid.system?.attributes?.spell?.dc) || null,
    formula,
    doubled: symbiosisActive(druid),
    timeout: QUERY_TIMEOUT
  };

  const user = (game.users ?? [])
    .filter(u => u.active && !u.isGM && druid.testUserPermission(u, "OWNER"))
    .sort((a, b) => a.id.localeCompare(b.id))[0] ?? game.user;
  let used = false;
  try {
    used = user === game.user ? await answerQuery(request) : await user.query(QUERY, request, { timeout: QUERY_TIMEOUT });
  } catch (err) {
    // A timeout lands here as well: no answer is a no.
    console.warn(`${MODULE_ID} | Halo of Spores: no answer from ${user?.name}`, err);
  }
  if (used === true) spentHere.add(druid.uuid);
  return used === true;
}

/** "1d6", from the item's damage when it is a die, else from the druid level. */
function haloFormula(item, activity, druid, levels) {
  const part = activity.damage?.parts?.[0];
  const raw = part?.custom?.enabled ? part.custom.formula
    : part?.number && part?.denomination ? `${part.number}d${part.denomination}` : null;
  const faces = raw ? dieFaces(raw, druid.getRollData?.() ?? {}) : null;
  return `1d${faces ?? (levels >= 14 ? 10 : levels >= 10 ? 8 : levels >= 6 ? 6 : 4)}`;
}

/**
 * CONFIG.queries handler, on the client of whoever is asked. True only once the
 * activity has actually been used.
 */
export async function answerQuery(request) {
  const { actorUuid, itemId, activityId, sceneId, tokenId, creatureName, druidImg, why, dc, formula, doubled, timeout } = request ?? {};
  const asked = Date.now();
  try {
    const actor = await fromUuid(actorUuid);
    const item = actor?.items?.get(itemId);
    const activity = item?.system?.activities?.get?.(activityId) ?? haloActivity(item);
    if (!activity) return false;

    const onCanvas = globalThis.canvas?.scene?.id === sceneId;
    const target = onCanvas ? canvas.tokens?.get(tokenId) : null;
    if (target) canvas.ping?.(target.center);

    const damage = doubled ? `${formula} + ${formula}` : formula;
    const content = body(
      header({
        img: druidImg,
        title: `${esc(creatureName)} ${esc(why)}`,
        sub: `Halo of Spores: use your reaction?`
      }),
      [`<p class="ta-roll-line">${dc ? `DC ${esc(dc)} ` : ""}Constitution save. Fail: <strong>${esc(damage)} necrotic</strong>${doubled ? " (Symbiotic Entity)" : ""}.</p>`]
    );
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: item.name, icon: "fa-solid fa-disease" },
      content,
      rejectClose: false,
      yes: { label: "Use reaction", icon: "fa-solid fa-disease", default: true },
      no: { label: "Not now", icon: "fa-solid fa-xmark" }
    });
    if (!confirmed) return false;
    // The GM stopped waiting; using the reaction now would spend it for nothing.
    if (timeout && Date.now() - asked > timeout - 1000) {
      ui.notifications.warn("Too late for Halo of Spores - nothing was spent.");
      return false;
    }
    return await useOn(activity, target, sceneId && tokenId ? `Scene.${sceneId}.Token.${tokenId}` : null);
  } catch (err) {
    console.error(`${MODULE_ID} | Halo of Spores prompt failed`, err);
    return false;
  }
}

/**
 * The activity, with the creature as this user's only target - Midi QoL and dnd5e
 * both take the targets from there; Midi gets them in its own options as well.
 *
 * The user's own targets come back only once Midi QoL has FINISHED the roll: its
 * activity.use() returns while the workflow still runs, and the save step reads the
 * user's targets later. Putting them back at once left it with none (live, 0.12.0:
 * "No targets to save").
 */
const MIDI_WAIT = 20000;

async function useOn(activity, target, tokenUuid = null) {
  const layer = globalThis.canvas?.tokens;
  const before = [...(game.user?.targets ?? [])].map(t => t.id);
  const aim = (ids) => {
    if (!layer) return;
    if (layer.setTargets) layer.setTargets(ids);
    else {
      for (const t of [...(game.user.targets ?? [])]) t.setTarget(false, { releaseOthers: false, groupSelection: true });
      for (const id of ids) layer.get(id)?.setTarget(true, { releaseOthers: false, groupSelection: true });
    }
  };
  const restore = () => {
    try { aim(before); } catch (err) { console.warn(`${MODULE_ID} | could not restore your targets`, err); }
  };
  const uuid = tokenUuid ?? target?.document?.uuid ?? null;
  const usage = uuid ? { midiOptions: { targetUuids: [uuid] } } : {};
  const finished = globalThis.MidiQOL ? midiFinished(activity) : null;
  if (target) aim([target.id]);
  let result;
  try {
    result = await activity.use(usage, { configure: false });
  } catch (err) {
    if (target) restore();
    throw err;
  }
  if (target) {
    if (finished && result) finished.then(restore);
    else restore();
  }
  return !!result;
}

/** Resolves when Midi QoL's workflow for this item is over, or after MIDI_WAIT. */
function midiFinished(activity) {
  const itemUuid = activity?.item?.uuid;
  return new Promise(resolve => {
    let id = null;
    const done = () => {
      clearTimeout(timer);
      if (id !== null) Hooks.off("midi-qol.RollComplete", id);
      resolve();
    };
    const timer = setTimeout(done, MIDI_WAIT);
    id = Hooks.on("midi-qol.RollComplete", (workflow) => {
      const uuid = workflow?.item?.uuid ?? workflow?.activity?.item?.uuid;
      if (!itemUuid || uuid === itemUuid) done();
    });
  });
}

/**
 * midi-qol.ReactionFilter, on every client: Halo of Spores out of Midi's "you were
 * hit" list, unless the table gave it a Midi reaction condition of its own.
 * Both arrays are Midi's and are changed in place.
 */
export function filterMidiReactions(reactions, options, triggerType, uuids) {
  if (!Array.isArray(reactions)) return;
  const unwanted = new Set();
  for (let i = reactions.length - 1; i >= 0; i--) {
    const activity = reactions[i];
    if (activity?.item?.identifier !== HALO) continue;
    const condition = String(activity.reactionCondition ?? "").trim();
    if (condition && condition !== "false") continue;
    unwanted.add(activity.uuid);
    reactions.splice(i, 1);
  }
  if (!unwanted.size || !Array.isArray(uuids)) return;
  for (let i = uuids.length - 1; i >= 0; i--) {
    const entry = uuids[i];
    if (unwanted.has(typeof entry === "string" ? entry : entry?.uuid)) uuids.splice(i, 1);
  }
}
