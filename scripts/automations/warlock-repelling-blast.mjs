import { MODULE_ID } from "../const.mjs";
import { esc, header, option, body } from "../lib/choice-dialog.mjs";

/**
 * Warlock - Repelling Blast (Eldritch Invocation, 2024):
 *
 *   Choose one of your known Warlock cantrips that requires an attack roll. When you
 *   hit a Large or smaller creature with that cantrip, you can push the creature up
 *   to 10 feet straight away from you.
 *
 * Here, under Midi QoL, at `midi-qol.RollComplete` on the client that made the attack
 * (the player's; the GM's for a monster): for every Large or smaller creature that
 * Eldritch Blast hit, the attacker is asked how far to push - 10 ft, 5 ft or not at
 * all. Each option says where the creature ends up and what stops it (a wall that
 * blocks movement, another creature in the way); picking one pings that spot on the
 * map. Every beam is its own attack, so every beam that hits asks on its own.
 *
 * The path is worked out on the asking client, which shows the scene: straight away
 * from the attacker's centre, one grid space at a time, the distance measured by the
 * scene's own diagonal rule. The move itself is made by whoever may move the token:
 * the attacker's client when it owns it, else the GM's (a query; the GM checks that the
 * asker owns the warlock and that the spot is within 10 ft).
 *
 * Which cantrip: Eldritch Blast (`eldritch-blast`) always; another cantrip when the
 * invocation's name says so, as in "Repelling Blast (Fire Bolt)". dnd5e keeps no
 * record of the choice.
 *
 * House rule, its own switch, off by default: a creature that a wall stops takes 1d6
 * bludgeoning damage. Not in the rules - the world script this replaces did it.
 */

const ID = "warlockRepellingBlast";
const INVOCATION = "repelling-blast";
const CANTRIP = "eldritch-blast";
const SIZES = new Set(["tiny", "sm", "med", "lg"]);
const PUSH_FT = 10;
const WALL_SLAM = ID + "WallSlam";
// Concatenated, not a template literal: tools/verify.mjs reads those as i18n keys.
const QUERY = MODULE_ID + ".repellingBlastPush";
const QUERY_TIMEOUT = 30000;

export default {
  id: ID,
  name: "Warlock: Repelling Blast",
  hint: "When Eldritch Blast (or the cantrip named on the invocation) hits a Large or smaller creature, the attacker is asked whether to push it 10 ft or 5 ft straight away; walls and creatures in the way stop it. Needs Midi QoL.",

  register(ctx) {
    game.settings.register(MODULE_ID, WALL_SLAM, {
      name: "Warlock: Repelling Blast - wall slam (house rule)",
      hint: "A creature that Repelling Blast pushes into a wall takes 1d6 bludgeoning damage. Not in the rules; off by default.",
      scope: "world", config: true, type: Boolean, default: false, requiresReload: false
    });
    CONFIG.queries[QUERY] = ctx.guard(answerPush);
    ctx.on("midi-qol.RollComplete", (workflow) => onBlast(workflow));
  },

  api: {
    /**
     * By hand: `api.warlockRepellingBlast.push(casterToken, targetToken)` - the
     * question and the push, as on a hit. Defaults: the controlled token and the
     * first target.
     */
    async push(caster, target) {
      caster = caster?.object ?? caster ?? canvas.tokens.controlled[0];
      target = target?.object ?? target ?? [...game.user.targets][0];
      if (!caster?.actor?.isOwner || !target) return ui.notifications.warn("Select the warlock's token and target a creature first.");
      return offer(caster, target);
    },
    pushPath
  }
};

/* -------------------------------------------- */
/*  The hit                                      */
/* -------------------------------------------- */

/** The invocation, if it covers this item. */
function covers(actor, item) {
  const invocations = actor?.items?.filter?.(i => i.identifier === INVOCATION || i.identifier?.startsWith(INVOCATION + "-")) ?? [];
  if (!invocations.length || !item) return false;
  if (item.identifier === CANTRIP) return true;
  if (item.type !== "spell" || Number(item.system?.level) !== 0) return false;
  const name = (item.name ?? "").toLowerCase();
  return !!name && invocations.some(i => (i.name ?? "").toLowerCase().includes(name));
}

/** Items already warned about once this session. */
const warned = new Set();

/**
 * CPR's Repelling Blast (2014, `actorRollFinished`) asks and slides the token itself:
 * with it on the item, a hit would push twice. Say so once; the push here still runs.
 */
function warnPremade(actor) {
  for (const item of actor.items.filter(i => i.identifier === INVOCATION || i.identifier?.startsWith(INVOCATION + "-"))) {
    // The Medkit stamps its info flag on every item it swaps in, this module's too.
    if (warned.has(item.uuid) || item.flags?.[MODULE_ID]?.medkit) continue;
    if (!(item.flags?.["chris-premades"] || item.flags?.["gambits-premades"] || item.flags?.cat?.automation?.source === "chris-premades")) continue;
    warned.add(item.uuid);
    ui.notifications.warn(`${actor.name}'s ${item.name} still carries a premade automation that pushes on its own - every hit would push twice. Replace it in the Medkit with the D&D 5e Table Automations version.`, { permanent: true });
  }
}

async function onBlast(workflow) {
  const actor = workflow?.actor;
  if (!actor?.isOwner || !covers(actor, workflow.item)) return;
  warnPremade(actor);
  if (workflow.activity && workflow.activity.type !== "attack") return;
  const caster = workflow.token?.object ?? workflow.token ?? actor.getActiveTokens?.()[0];
  if (!caster) return;
  for (const hit of workflow.hitTargets ?? []) {
    const target = hit.object ?? hit;
    if (!SIZES.has(target.actor?.system?.traits?.size)) continue;
    await offer(caster, target);
  }
}

/* -------------------------------------------- */
/*  Where it would end up                        */
/* -------------------------------------------- */

const doc = (token) => token?.document ?? token;

function centreOf(token, size) {
  const d = doc(token);
  return { x: d.x + (d.width * size) / 2, y: d.y + (d.height * size) / 2 };
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Whether a wall that blocks movement lies between two points, on this client's canvas. */
function wallBetween(token, origin, destination) {
  const backend = CONFIG.Canvas?.polygonBackends?.move;
  if (backend?.testCollision) return !!backend.testCollision(origin, destination, { type: "move", mode: "any" });
  const object = token?.object ?? token;
  if (object?.checkCollision) return !!object.checkCollision(destination, { origin, type: "move", mode: "any" });
  return false;
}

/**
 * The spots a push walks through, straight away from `caster`, one grid space at a
 * time (5 ft steps on a gridless scene), as far as `feet` allows by the scene's own
 * measure. It stops before a wall that blocks movement and before a space another
 * visible creature stands in.
 *
 * @returns {{steps: {x, y, feet}[], stop: null|"wall"|"creature"|"edge", by: string|null}}
 *   `steps[i]` the token's top-left after step i+1, with the distance it has come.
 */
export function pushPath(caster, target, feet = PUSH_FT, scene = doc(target)?.parent) {
  const grid = scene?.grid;
  const size = grid?.size ?? 100;
  const per = grid?.distance || 5;
  const t = doc(target);
  const from = centreOf(target, size);
  const away = centreOf(caster, size);
  const dx = from.x - away.x;
  const dy = from.y - away.y;
  const out = { steps: [], stop: null, by: null };
  if (!dx && !dy) return out;

  const square = grid?.type === CONST.GRID_TYPES?.SQUARE;
  const gridless = !grid?.type || grid.type === CONST.GRID_TYPES?.GRIDLESS;
  // Square grid: the longer axis moves one space per step, the other follows the line.
  const long = Math.max(Math.abs(dx), Math.abs(dy));
  const length = Math.hypot(dx, dy);
  const unit = square ? { x: dx / long, y: dy / long } : { x: dx / length, y: dy / length };
  const others = [...(scene?.tokens ?? [])]
    .filter(o => o.id !== t.id && o.id !== doc(caster)?.id && o.actor && !o.hidden)
    .map(o => ({ name: o.name, x: o.x, y: o.y, w: o.width * size, h: o.height * size }));
  const box = (x, y) => ({ x: x + 1, y: y + 1, w: t.width * size - 2, h: t.height * size - 2 });
  const sceneW = scene?.dimensions?.width ?? Infinity;
  const sceneH = scene?.dimensions?.height ?? Infinity;

  let prev = from;
  for (let k = 1; k <= Math.ceil(feet / per) + 1; k++) {
    let x, y;
    if (square) {
      x = t.x + Math.round(unit.x * k) * size;
      y = t.y + Math.round(unit.y * k) * size;
    } else {
      x = t.x + unit.x * k * size;
      y = t.y + unit.y * k * size;
      if (!gridless && grid?.getSnappedPoint) {
        const c = grid.getSnappedPoint({ x: x + (t.width * size) / 2, y: y + (t.height * size) / 2 }, { mode: CONST.GRID_SNAPPING_MODES?.CENTER ?? 1 });
        x = c.x - (t.width * size) / 2;
        y = c.y - (t.height * size) / 2;
      }
    }
    const centre = { x: x + (t.width * size) / 2, y: y + (t.height * size) / 2 };
    const gone = gridless ? k * per : Number(grid.measurePath([from, centre]).distance);
    if (gone > feet + 0.01) break;
    if (x < 0 || y < 0 || x + t.width * size > sceneW || y + t.height * size > sceneH) { out.stop = "edge"; break; }
    if (wallBetween(target, prev, centre)) { out.stop = "wall"; break; }
    const blocker = others.find(o => overlaps(box(x, y), o));
    if (blocker) { out.stop = "creature"; out.by = blocker.name; break; }
    out.steps.push({ x, y, feet: Math.round(gone) });
    prev = centre;
  }
  return out;
}

/* -------------------------------------------- */
/*  The question                                 */
/* -------------------------------------------- */

async function offer(caster, target) {
  const scene = doc(target)?.parent;
  if (!scene || globalThis.canvas?.scene?.id !== scene.id) return;
  const path = pushPath(caster, target, PUSH_FT, scene);
  const name = esc(target.name);
  const why = path.stop === "wall" ? "A wall stops it there."
    : path.stop === "creature" ? `${esc(path.by)} stands in the way.`
    : path.stop === "edge" ? "The edge of the map stops it there." : "";

  // One option per distinct spot, the furthest first. A wall right behind the
  // creature still offers the slam when the house rule is on.
  const choices = [];
  for (const want of [PUSH_FT, 5]) {
    const reach = [...path.steps].reverse().find(s => s.feet <= want);
    if (!reach || choices.some(c => c.x === reach.x && c.y === reach.y)) continue;
    choices.push({ ...reach, short: reach.feet < want });
  }
  if (!choices.length && path.stop === "wall" && game.settings.get(MODULE_ID, WALL_SLAM)) {
    choices.push({ x: doc(target).x, y: doc(target).y, feet: 0, short: true });
  }
  if (!choices.length) return;

  const size = scene.grid?.size ?? 100;
  const spot = (c) => ({ x: c.x + (doc(target).width * size) / 2, y: c.y + (doc(target).height * size) / 2 });
  const options = choices.map((c, i) => option({
    type: "radio", name: "push", value: String(i), title: c.feet ? `Push ${c.feet} ft` : "Into the wall", cost: `${c.feet} ft`,
    img: target.document?.texture?.src ?? target.actor?.img, checked: i === 0,
    effect: (c.feet ? `${name} ends ${c.feet} ft further away.` : `${name} is pressed against the wall.`)
      + (c.short && why ? ` ${why}` : "") + (c.short && path.stop === "wall" && slams() ? " It takes 1d6 bludgeoning." : "")
  }));
  options.push(option({
    type: "radio", name: "push", value: "none", title: "No push", cost: "0 ft",
    effect: `${name} stays where it is.`
  }));
  const content = body(
    header({
      img: caster.document?.texture?.src ?? caster.actor?.img,
      title: `Repelling Blast: ${esc(caster.name)} hits ${name}`,
      sub: "Push it straight away from you, up to 10 ft?"
    }),
    options,
    "The spot is pinged on the map when you pick it."
  );

  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: "Repelling Blast", icon: "fa-solid fa-burst" },
    position: { width: 420 },
    content,
    rejectClose: false,
    render: (event, dialog) => {
      const root = dialog?.element ?? event?.target?.element;
      const ping = (value) => { const c = choices[Number(value)]; if (c) canvas.ping?.(spot(c)); };
      root?.addEventListener?.("change", (e) => { if (e.target?.name === "push") ping(e.target.value); });
      ping("0");
    },
    buttons: [
      { action: "push", label: "Push", icon: "fa-solid fa-burst", default: true,
        callback: (event, button) => button.form?.elements?.push?.value ?? null },
      { action: "no", label: "Leave it", icon: "fa-solid fa-xmark" }
    ]
  });
  const chosen = typeof answer === "string" ? choices[Number(answer)] : null;
  if (!chosen) return;
  return move(caster, target, chosen, chosen.short && path.stop === "wall");
}

/* -------------------------------------------- */
/*  The push                                     */
/* -------------------------------------------- */

async function move(caster, target, { x, y }, wall) {
  const token = doc(target);
  const request = {
    casterUuid: doc(caster).actor?.uuid ?? caster.actor?.uuid, tokenUuid: token.uuid, x, y,
    wall: !!wall, userId: game.user.id
  };
  if (token.canUserModify?.(game.user, "update") ?? game.user.isGM) return pushHere(request);
  const gm = game.users.activeGM;
  if (!gm) return ui.notifications.warn(`Repelling Blast: no GM online to move ${target.name}.`);
  try {
    await gm.query(QUERY, request, { timeout: QUERY_TIMEOUT });
  } catch (err) {
    console.warn(`${MODULE_ID} | no answer from the GM to Repelling Blast`, err);
  }
}

/** CONFIG.queries handler, on the GM's client. Only for a user who owns the warlock. */
async function answerPush(request = {}) {
  if (!game.user.isGM) return false;
  const caster = await fromUuid(request.casterUuid);
  const user = game.users.get(request.userId);
  if (!caster || !user || !caster.testUserPermission(user, "OWNER")) return false;
  return pushHere(request);
}

async function pushHere({ tokenUuid, x, y, wall }) {
  const token = await fromUuid(tokenUuid);
  if (!token?.update) return false;
  const grid = token.parent?.grid;
  const size = grid?.size ?? 100;
  const half = { x: (token.width * size) / 2, y: (token.height * size) / 2 };
  const far = grid?.measurePath?.([{ x: token.x + half.x, y: token.y + half.y }, { x: x + half.x, y: y + half.y }])?.distance ?? 0;
  if (far > PUSH_FT + 0.01) return false;
  await token.update({ x, y }, { animate: true, animation: { duration: 250 } });
  if (wall && slams()) await slam(token);
  return true;
}

const slams = () => game.settings.get(MODULE_ID, WALL_SLAM) === true;

/** The house rule: 1d6 bludgeoning for hitting a wall. Runs where the token was moved. */
async function slam(token) {
  const actor = token.actor;
  if (!actor) return;
  const DamageRoll = CONFIG.Dice?.DamageRoll ?? Roll;
  const roll = await new DamageRoll("1d6", {}, { type: "bludgeoning" }).evaluate();
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor, token }),
    flavor: `Repelling Blast: ${token.name} slams into a wall (bludgeoning)`
  });
  await actor.applyDamage([{ value: roll.total, type: "bludgeoning" }]);
}
