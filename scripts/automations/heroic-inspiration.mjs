import { MODULE_ID } from "../const.mjs";
import { esc, header, body } from "../lib/choice-dialog.mjs";

/**
 * HEROIC INSPIRATION (Player's Handbook 2024): "If you have Heroic Inspiration, you can
 * expend it to reroll any die immediately after rolling it, and you must use the new
 * roll."
 *
 * Replaces CPR's "Heroic Inspiration" mechanic, which asks after EVERY roll and lists
 * every die on its own line with a checkbox (eight lines for a Fireball). Turn that
 * setting off in CPR when this one is on, or both ask.
 *
 * Where: dnd5e rolls everything through BasicRoll.build -> buildConfigure ->
 * buildEvaluate -> buildPost (5.x and 6.x). This wraps buildEvaluate of D20Roll and
 * DamageRoll: the dice are rolled, nothing has been posted, and Midi QoL has not seen
 * the result yet - it checks hits and saves against the roll as it comes back from
 * here (Midi's own rollSkill/rollSavingThrow wrappers call dnd5e's, which builds; its
 * attack and damage activities call super). So the changed roll is the only roll:
 * one chat card, hits and saves judged on the new number, no extra workflow step.
 *
 * When it asks, on the client that rolled, only for a creature that has Heroic
 * Inspiration and is owned by that user:
 * - d20 rolls (attack, save, ability check, skill, tool, concentration, death save):
 *   only when the roll FAILS against a known number - the target's AC (several
 *   targets: misses at least one), the save DC, 10 for a death save - or is a natural
 *   1 on an attack. A hit, a success, or a check without a known DC asks nothing.
 *   The die rerolled is the lowest d20: with advantage that is the discarded one, with
 *   disadvantage the kept one - the only choice that can help either way.
 * - Damage (and healing) rolls: one line per roll with its total, the dice as a row of
 *   chips, the lowest preselected. "Reroll" rerolls that one die, "Keep" keeps all.
 *   The attack that led to it is shown above, so the whole hit reads in one place.
 * A d20 check without a known DC (the GM says "roll Perception") asks nothing; the
 * chat message's context menu has "Heroic Inspiration: reroll d20", which posts the
 * reroll as a new message.
 *
 * The rerolled die stays in the roll as rerolled (struck through in the tooltip), the
 * new one counts. Heroic Inspiration is spent on the actor.
 */

const ID = "heroicInspiration";
const INSPIRATION = "system.attributes.inspiration";
/** How long an attack is shown above the damage it led to. */
const ATTACK_MEMORY_MS = 60000;
/** The last attack per actor, for the damage dialog: { line, at }. */
const lastAttack = new Map();

export default {
  id: ID,
  name: "Heroic Inspiration: reroll one die after the roll",
  hint: "Offers Heroic Inspiration only when it can matter: a missed attack, a failed save, check or death save (rerolls the lowest d20), or a damage roll (pick one die from a compact row). Replaces CPR's Heroic Inspiration mechanic - switch that one off.",

  register(ctx) {
    Hooks.once("setup", () => patchRolls(ctx));
    ctx.on("getChatMessageContextOptions", (app, options) => addContextOption(options));
  },

  api: { patchRolls, rerollDie, lowestD20, applyKeep, d20Failure, rollLine }
};

/* -------------------------------------------- */
/*  The wrap                                    */
/* -------------------------------------------- */

/**
 * Wraps buildEvaluate on D20Roll and DamageRoll (own statics, so subclasses that do not
 * override it get it too). The switch is read on every roll.
 */
export function patchRolls(ctx, dice = CONFIG.Dice) {
  for (const [key, kind] of [["D20Roll", "d20"], ["DamageRoll", "damage"]]) {
    const cls = dice?.[key];
    if (!cls?.buildEvaluate || cls.buildEvaluate[MODULE_ID]) continue;
    const original = cls.buildEvaluate;
    const wrapped = async function (rolls, config = {}, message = {}) {
      const result = await original.call(this, rolls, config, message);
      if (ctx.enabled()) {
        try {
          await offer(kind, rolls, config, message);
        } catch (err) {
          console.error(`${MODULE_ID} | Heroic Inspiration failed`, err);
        }
      }
      return result;
    };
    wrapped[MODULE_ID] = true;
    cls.buildEvaluate = wrapped;
  }
}

function actorOf(config) {
  const subject = config?.subject;
  if (!subject) return null;
  if (subject.documentName === "Actor") return subject;
  return subject.actor ?? subject.parent?.actor ?? null;
}

function inspired(actor) {
  return !!actor && actor.isOwner === true && actor.system?.attributes?.inspiration === true;
}

async function offer(kind, rolls, config, message) {
  const actor = actorOf(config);
  if (!rolls?.length || !rolls.every(r => r?._evaluated)) return;
  if (kind === "d20") return offerD20(actor, rolls[0], config, message);
  return offerDamage(actor, rolls, config, message);
}

/* -------------------------------------------- */
/*  d20 rolls                                   */
/* -------------------------------------------- */

const hookNames = (config) => config?.hookNames ?? [];

/** What kind of d20 roll this is, for the dialog's line. */
function d20Label(config, message) {
  const names = hookNames(config);
  const flavor = message?.data?.flavor;
  if (names.includes("attack")) return "Attack";
  if (names.includes("deathSave")) return "Death save";
  if (flavor) return String(flavor).replace(/<[^>]*>/g, "");
  if (names.includes("concentration")) return "Concentration";
  if (names.includes("savingThrow")) return "Saving throw";
  return "Check";
}

/**
 * The ACs to beat: the roll's own target (dnd5e sets it for one target), else every
 * creature this user targets.
 */
function attackTargets(roll) {
  if (Number.isFinite(Number(roll.options?.target)) && roll.options.target !== null) return [Number(roll.options.target)];
  return [...(game.user?.targets ?? [])]
    .map(t => Number(t.actor?.system?.attributes?.ac?.value))
    .filter(Number.isFinite);
}

/**
 * Why this d20 roll is worth a reroll, or null: { against: "AC 15" | "DC 14", outcome }.
 */
export function d20Failure(roll, config) {
  const names = hookNames(config);
  const total = Number(roll.total);
  if (names.includes("attack")) {
    if (roll.isCritical) return null;
    const acs = attackTargets(roll);
    if (roll.isFumble) return { against: acs.length ? `AC ${Math.max(...acs)}` : "", outcome: "natural 1, a miss" };
    const missed = acs.filter(ac => total < ac);
    if (!missed.length) return null;
    const ac = Math.min(...missed);
    return { against: `AC ${acs.length > 1 ? missed.join(", ") : ac}`, outcome: acs.length > 1 && missed.length < acs.length ? "misses some targets" : "a miss" };
  }
  if (names.includes("deathSave")) {
    const d20 = lowestD20(roll)?.result?.result;
    if (roll.isCritical || (d20 === 20)) return null;
    const target = Number(roll.options?.target ?? 10);
    if (total >= target) return null;
    return { against: `DC ${target}`, outcome: roll.isFumble ? "natural 1, two failures" : "a failure" };
  }
  const target = Number(roll.options?.target);
  if (roll.options?.target === undefined || roll.options?.target === null || !Number.isFinite(target)) return null;
  if (total >= target) return null;
  return { against: `DC ${target}`, outcome: "fails" };
}

/** The d20 to reroll: the lowest one that still counts or was dropped by advantage. */
export function lowestD20(roll) {
  const termIndex = roll.terms.findIndex(t => Number(t?.faces) === 20 && Array.isArray(t.results));
  if (termIndex < 0) return null;
  const term = roll.terms[termIndex];
  let best = null;
  term.results.forEach((result, resultIndex) => {
    if (result.rerolled) return;
    if (!best || result.result < best.result.result) best = { termIndex, resultIndex, result };
  });
  return best;
}

/** "Attack: 7 + 5 = 12" - dice totals as rolled, the modifiers, the total. */
export function rollLine(label, roll) {
  const parts = String(roll.result ?? "").trim();
  const total = roll.total;
  return parts && String(parts) !== String(total) ? `${label}: ${parts} = ${total}` : `${label}: ${total}`;
}

async function offerD20(actor, roll, config, message) {
  if (!inspired(actor) || !roll?.terms) return;
  const names = hookNames(config);
  const failure = d20Failure(roll, config);
  const label = d20Label(config, message);
  if (names.includes("attack")) lastAttack.set(actor.uuid, { line: rollLine(label, roll), at: Date.now() });
  if (!failure) return;
  const pick = lowestD20(roll);
  if (!pick) return;

  const d20s = roll.terms[pick.termIndex].results.filter(r => !r.rerolled).map(r => r.result);
  const kept = d20s.length > 1 ? ` <span class="ta-sub">(d20s: ${d20s.join(", ")})</span>` : "";
  const content = body(
    header({ img: actor.img, title: "Heroic Inspiration", sub: esc(actor.name) }),
    [`<div class="ta-roll-line"><strong>${esc(rollLine(label, roll))}</strong>${failure.against ? ` vs ${esc(failure.against)}` : ""} - ${esc(failure.outcome)}${kept}</div>`],
    `Reroll the d20 that shows ${pick.result.result}? The new roll counts, even if it is lower.`
  );
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: "Heroic Inspiration", icon: "fa-solid fa-star" },
    position: { width: 400 },
    content,
    buttons: [
      { action: "reroll", label: `Reroll the ${pick.result.result}`, icon: "fa-solid fa-dice-d20" },
      { action: "keep", label: "Keep", icon: "fa-solid fa-xmark", default: true }
    ],
    rejectClose: false
  });
  if (answer !== "reroll") return;
  await rerollDie(roll, pick.termIndex, pick.resultIndex);
  await spend(actor);
  if (names.includes("attack")) lastAttack.set(actor.uuid, { line: rollLine(label, roll), at: Date.now() });
}

/* -------------------------------------------- */
/*  Damage rolls                                */
/* -------------------------------------------- */

function damageLabel(roll) {
  const type = roll.options?.type;
  const config = CONFIG.DND5E?.damageTypes?.[type] ?? CONFIG.DND5E?.healingTypes?.[type];
  const name = config?.label ?? (type ? String(type).capitalize?.() ?? type : "");
  return name ? `Damage (${name})` : "Damage";
}

/** Every die that counts, over all rolls: { rollIndex, termIndex, resultIndex, faces, value }. */
function countingDice(rolls) {
  const dice = [];
  rolls.forEach((roll, rollIndex) => roll.terms?.forEach((term, termIndex) => {
    if (!Array.isArray(term?.results) || !Number(term.faces)) return;
    term.results.forEach((result, resultIndex) => {
      if (result.active === false || result.rerolled || result.discarded) return;
      dice.push({ rollIndex, termIndex, resultIndex, faces: Number(term.faces), value: result.result });
    });
  }));
  return dice;
}

async function offerDamage(actor, rolls, config, message) {
  if (!inspired(actor)) return;
  const dice = countingDice(rolls);
  if (!dice.length) return;
  // Preselected: the die furthest below its maximum, relative to its size.
  const worst = dice.reduce((a, b) => (b.value / b.faces < a.value / a.faces ? b : a));
  const key = (d) => `${d.rollIndex}-${d.termIndex}-${d.resultIndex}`;

  const recent = lastAttack.get(actor.uuid);
  const lines = [];
  if (recent && Date.now() - recent.at < ATTACK_MEMORY_MS) lines.push(`<div class="ta-roll-line ta-sub">${esc(recent.line)}</div>`);
  for (const roll of rolls) {
    lines.push(`<div class="ta-roll-line"><strong>${esc(rollLine(damageLabel(roll), roll))}</strong> <span class="ta-sub">(${esc(roll.formula)})</span></div>`);
  }
  const chips = [...dice]
    .sort((a, b) => a.value / a.faces - b.value / b.faces)
    .map(d => `<label class="ta-die" title="d${d.faces}"><input type="radio" name="die" value="${key(d)}" ${d === worst ? "checked" : ""}>
      <span>${d.value}<small>d${d.faces}</small></span></label>`).join("");
  lines.push(`<div class="ta-dice">${chips}</div>`);
  const content = body(
    header({ img: actor.img, title: "Heroic Inspiration", sub: esc(actor.name) }),
    lines,
    "Pick one die to reroll. The new roll counts, even if it is lower."
  );
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: "Heroic Inspiration", icon: "fa-solid fa-star" },
    position: { width: 420 },
    content,
    buttons: [
      { action: "reroll", label: "Reroll", icon: "fa-solid fa-dice", callback: (event, button) => button.form?.elements?.die?.value ?? null },
      { action: "keep", label: "Keep", icon: "fa-solid fa-xmark", default: true }
    ],
    rejectClose: false
  });
  if (!answer || answer === "keep") return;
  const [rollIndex, termIndex, resultIndex] = String(answer).split("-").map(Number);
  const roll = rolls[rollIndex];
  if (!roll?.terms?.[termIndex]?.results?.[resultIndex]) return;
  await rerollDie(roll, termIndex, resultIndex);
  await spend(actor);
}

/* -------------------------------------------- */
/*  The reroll itself                           */
/* -------------------------------------------- */

async function rollOne(faces) {
  const roll = await new Roll(`1d${faces}`).evaluate();
  return Number(roll.total);
}

/**
 * Rerolls one result of a die term in place: the old one stays, marked rerolled and
 * inactive (Foundry's own "r" modifier does the same, so the tooltip strikes it
 * through); the new one is pushed. min/max modifiers still bound it, keep/drop
 * modifiers are applied again, and the roll's total is recalculated.
 * Returns { from, to }.
 */
export async function rerollDie(roll, termIndex, resultIndex, roller = rollOne) {
  const term = roll.terms[termIndex];
  const old = term.results[resultIndex];
  let value = await roller(term.faces);
  for (const modifier of term.modifiers ?? []) {
    const min = /^min(\d+)$/i.exec(modifier);
    if (min) value = Math.max(value, Number(min[1]));
    const max = /^max(\d+)$/i.exec(modifier);
    if (max) value = Math.min(value, Number(max[1]));
  }
  old.rerolled = true;
  old.active = false;
  term.results.push({ result: value, active: true });
  applyKeep(term);
  roll._total = typeof roll._evaluateTotal === "function" ? roll._evaluateTotal() : roll._total;
  return { from: old.result, to: value };
}

/** kh / kl / dh / dl again, over the results that were not rerolled. */
export function applyKeep(term) {
  const live = term.results.filter(r => !r.rerolled);
  for (const r of live) { r.active = true; delete r.discarded; }
  for (const modifier of term.modifiers ?? []) {
    const keep = /^k([hl])?(\d+)?$/i.exec(modifier);
    const drop = /^d([hl])?(\d+)?$/i.exec(modifier);
    if (!keep && !drop) continue;
    const highest = keep ? (keep[1] ?? "h").toLowerCase() === "h" : (drop[1] ?? "l").toLowerCase() === "h";
    const n = Number((keep ?? drop)[2] ?? 1);
    const sorted = [...live].filter(r => r.active).sort((a, b) => highest ? b.result - a.result : a.result - b.result);
    const discard = keep ? sorted.slice(n) : sorted.slice(0, n);
    for (const r of discard) { r.active = false; r.discarded = true; }
  }
}

async function spend(actor) {
  await actor.update({ [INSPIRATION]: false });
}

/* -------------------------------------------- */
/*  A check without a DC: the chat message      */
/* -------------------------------------------- */

function messageOf(li) {
  const id = li?.dataset?.messageId ?? li?.[0]?.dataset?.messageId;
  return id ? game.messages?.get(id) : null;
}

function speakerActor(message) {
  return ChatMessage.getSpeakerActor?.(message.speaker) ?? null;
}

function addContextOption(options) {
  if (!Array.isArray(options)) return;
  options.push({
    name: "Heroic Inspiration: reroll d20",
    icon: '<i class="fa-solid fa-star"></i>',
    condition: (li) => {
      const message = messageOf(li);
      const roll = message?.rolls?.[0];
      const D20Roll = CONFIG.Dice?.D20Roll;
      if (!roll || (D20Roll && !(roll instanceof D20Roll)) || !lowestD20(roll)) return false;
      if (message.getFlag?.(MODULE_ID, ID)) return false;
      return inspired(speakerActor(message));
    },
    callback: async (li) => {
      const message = messageOf(li);
      const actor = speakerActor(message);
      if (!message || !inspired(actor)) return;
      const roll = message.rolls[0].constructor.fromData(message.rolls[0].toJSON());
      const pick = lowestD20(roll);
      if (!pick) return;
      const { from, to } = await rerollDie(roll, pick.termIndex, pick.resultIndex);
      await spend(actor);
      if (message.isOwner) await message.setFlag(MODULE_ID, ID, true);
      const flavor = `${message.flavor ? `${message.flavor} - ` : ""}Heroic Inspiration (d20 ${from} rerolled: ${to})`;
      await roll.toMessage({ speaker: message.speaker, flavor });
    }
  });
}
