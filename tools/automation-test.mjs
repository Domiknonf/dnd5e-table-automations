#!/usr/bin/env node
/**
 * The automations against a stubbed Foundry and dnd5e, in plain Node:
 *
 *   node tools/automation-test.mjs
 *
 * The stubs copy what this module relies on - the order of dnd5e's damage hooks, the
 * combat tracker's turn hook, embedded effects - not the whole of either. A pass here
 * says the logic holds; it does not say dnd5e still fires its hooks that way. That
 * part is the "TODO verify live" in lib/damage-taken.mjs.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MODULE_ID = "dnd5e-table-automations";
const HUD_ID = "dnd5e-hud-to-rule-them-all";

/* ------------------------------------------------------------------ */
/*  Foundry, as little of it as the module touches                     */
/* ------------------------------------------------------------------ */

const hooks = new Map();
globalThis.Hooks = {
  on(name, fn) { (hooks.get(name) ?? hooks.set(name, []).get(name)).push(fn); return fn; },
  off(name, fn) { const list = hooks.get(name) ?? []; if (list.includes(fn)) list.splice(list.indexOf(fn), 1); },
  once(name, fn) { this.on(name, fn); },
  call(name, ...args) {
    for (const fn of hooks.get(name) ?? []) if (fn(...args) === false) return false;
    return true;
  },
  callAll(name, ...args) { for (const fn of hooks.get(name) ?? []) fn(...args); return true; }
};

const settings = new Map();
const chat = [];
globalThis.game = {
  settings: {
    register(scope, key, data) { settings.set(`${scope}.${key}`, data.default); },
    get(scope, key) { return settings.get(`${scope}.${key}`); },
    set(scope, key, value) { settings.set(`${scope}.${key}`, value); }
  },
  user: { isActiveGM: true },
  users: [{ id: "gm", isGM: true }, { id: "player", isGM: false }],
  modules: new Map([[MODULE_ID, {}]])
};
globalThis.CONST = { ACTIVE_EFFECT_MODES: { CUSTOM: 0, MULTIPLY: 1, ADD: 2, DOWNGRADE: 3, UPGRADE: 4, OVERRIDE: 5 } };
globalThis.CONFIG = {
  ActiveEffect: {
    documentClass: { schema: { fields: { changes: { element: { fields: { key: {}, mode: {}, value: {}, priority: {} } } } } } }
  },
  DND5E: { movementTypes: { burrow: {}, climb: {}, fly: {}, swim: {}, walk: {} } },
  queries: {}
};
globalThis.ChatMessage = {
  getSpeaker: ({ actor }) => ({ alias: actor?.name }),
  async create(data) { chat.push(data); return data; }
};
globalThis.Handlebars = { escapeExpression: (s) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`) };
globalThis.ui = { notifications: { warn() {} } };

/** Writes a dotted update path into a plain object. */
function setPath(target, dotted, value) {
  const keys = dotted.split(".");
  let node = target;
  for (const key of keys.slice(0, -1)) node = node[key] ??= {};
  node[keys.at(-1)] = value;
}

let nextId = 1;
function makeActor({ name = "Froghemoth", feature = true, ac = "natural", hp = 184 } = {}) {
  const effects = new Map();
  const actor = {
    name, uuid: `Actor.${name}${nextId++}`, isOwner: true, token: null,
    // Not on any scene: the 0 HP trigger (Fungal Infestation, Dark One's Blessing) has
    // no token to work from and leaves it alone.
    getActiveTokens: () => [],
    system: { attributes: { hp: { value: hp }, ac: { calc: ac }, movement: { walk: 30, swim: 30, fly: 0, climb: null } } },
    items: feature
      ? [{ identifier: "shock-susceptibility", name: "Shock Susceptibility", img: "frog.webp", uuid: "Item.shock" },
         { identifier: "multiattack", name: "Multiattack", uuid: "Item.multi" }]
      : [],
    effects: { [Symbol.iterator]: () => effects.values(), get size() { return effects.size; },
      has: (id) => effects.has(id), drop: (id) => effects.delete(id) },
    async createEmbeddedDocuments(type, list) {
      // A real round trip: what Foundry's create costs, and what lets two hits race.
      await new Promise(r => setTimeout(r, 5));
      return list.map(data => {
        const effect = structuredClone(data);
        effect.id = `fx${nextId++}`;
        Object.defineProperty(effect, "parent", { value: actor, configurable: true, writable: true });
        effect.update = async (changes) => { for (const [k, v] of Object.entries(changes)) setPath(effect, k, v); };
        effects.set(effect.id, effect);
        return effect;
      });
    },
    async updateEmbeddedDocuments(type, updates) {
      for (const { _id, ...changes } of updates) await effects.get(_id)?.update(changes);
    },
    async deleteEmbeddedDocuments(type, ids) { for (const id of ids) effects.delete(id); }
  };
  return actor;
}

const settle = () => new Promise(r => setTimeout(r, 30));

/**
 * The HP write, as Actor5e#_onUpdate reports it: dnd5e.damageActor with the change,
 * fired by the update itself (on every client; this stub is the one that matters).
 */
async function writeHp(actor, amount) {
  await new Promise(r => setTimeout(r, 1));
  actor.system.attributes.hp.value -= amount;
  if (amount > 0) Hooks.callAll("dnd5e.damageActor", actor, { hp: -amount, temp: 0, total: -amount }, {}, "gm");
}

/**
 * dnd5e's Actor5e#applyDamage, in the order this module depends on: calculateDamage
 * (with its hook), preApplyDamage, the HP write (damageActor inside it), applyDamage.
 * `midi: true` is what the console showed under Midi QoL: dnd5e calculates and reaches
 * preApplyDamage, then Midi writes the hit points itself - no dnd5e.applyDamage.
 */
async function applyDamage(actor, damages, options = {}, { midi = false } = {}) {
  const resist = new Set(actor.resist ?? []);
  const immune = new Set(actor.immune ?? []);
  const parts = damages.map(d => ({
    ...d, value: immune.has(d.type) ? 0 : resist.has(d.type) ? Math.floor(d.value / 2) : d.value
  }));
  Hooks.call("dnd5e.calculateDamage", actor, parts, options);
  const amount = parts.reduce((sum, d) => sum + d.value, 0);
  if (Hooks.call("dnd5e.preApplyDamage", actor, amount, {}, options) === false) return;
  if (midi) {
    await new Promise(r => setTimeout(r, 20));     // Midi's reverse-damage card first
    await writeHp(actor, amount);
    await settle();
    return;
  }
  await writeHp(actor, amount);
  Hooks.callAll("dnd5e.applyDamage", actor, amount, options);
  await settle();
}

/** The chat card's damage tray: it only ever calculates. */
const preview = (actor, damages) => Hooks.call("dnd5e.calculateDamage", actor, damages, {});

/** A combat with the given combatants, and the turn hook as the tracker fires it. */
/** Foundry's Collection: a Map whose iterator yields the values, not the pairs. */
class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
  find(fn) { return [...this.values()].find(fn); }
}

function makeCombat(...actors) {
  const combatants = new Collection(actors.map((actor, i) => [`c${i}`, { id: `c${i}`, actor }]));
  return { combatants, ids: [...combatants.keys()] };
}
async function turn(combat, [r0, t0], [r1, t1]) {
  Hooks.callAll("combatTurnChange", combat,
    { round: r0, turn: t0, combatantId: combat.ids[t0] },
    { round: r1, turn: t1, combatantId: combat.ids[t1] });
  await settle();
}

const shocks = (actor) => [...actor.effects].filter(e => e.flags?.[MODULE_ID]?.automation === "froghemothShockSusceptibility");

/* ------------------------------------------------------------------ */
/*  Load the module the way Foundry does                               */
/* ------------------------------------------------------------------ */

await import(pathToFileURL(path.resolve("scripts/module.mjs")).href);
const { onDamageTaken } = await import(pathToFileURL(path.resolve("scripts/lib/damage-taken.mjs")).href);
Hooks.callAll("init");
Hooks.callAll("ready");

let passed = 0;
async function test(name, fn) {
  chat.length = 0;
  await fn();
  passed++;
  console.log("ok    " + name);
}

/* ------------------------------------------------------------------ */
/*  The cases                                                          */
/* ------------------------------------------------------------------ */

await test("the switch exists and is on by default", () => {
  assert.equal(game.settings.get(MODULE_ID, "froghemothShockSusceptibility"), true);
});

await test("a preview on the chat card changes nothing", async () => {
  const frog = makeActor();
  preview(frog, [{ type: "lightning", value: 10 }]);
  await settle();
  // ...not even when a plain number is applied afterwards (HP typed into the token HUD).
  await applyDamage(frog, [{ value: 5 }]);
  assert.equal(shocks(frog).length, 0);
  assert.equal(chat.length, 0);
});

await test("lightning through resistance: the effect, its changes and the HUD flag", async () => {
  const frog = makeActor();
  frog.resist = ["lightning"];
  await applyDamage(frog, [{ type: "lightning", value: 9 }, { type: "piercing", value: 6 }]);
  const [effect] = shocks(frog);
  assert.ok(effect, "effect created");
  assert.equal(shocks(frog).length, 1);
  assert.equal(effect.name, "Shock Susceptibility");
  assert.equal(effect.origin, "Item.shock");
  const changes = Object.fromEntries(effect.changes.map(c => [c.key, [c.mode, c.value]]));
  assert.deepEqual(changes, {
    "system.attributes.movement.walk": [1, "0.5"],
    "system.attributes.movement.swim": [1, "0.5"],
    "system.attributes.ac.bonus": [2, "-2"],
    "system.abilities.dex.bonuses.save": [2, "-2"]
  });
  assert.deepEqual(effect.flags[HUD_ID].restrictions, {
    blocked: ["reaction"], exclusive: ["action", "bonus"], items: ["multiattack"],
    note: "Until the end of its next turn: speed halved, -2 to AC and Dexterity saving throws"
  });
  assert.deepEqual(effect.flags[MODULE_ID].expiry, { until: "endOfNextTurn", armed: false });
  assert.equal(chat.length, 0, "the notice is the HUD's, not the chat's");
});

await test("under Midi QoL: no dnd5e.applyDamage, the HP update is enough", async () => {
  const frog = makeActor();
  frog.resist = ["lightning"];
  await applyDamage(frog, [{ type: "lightning", value: 3 }], { midi: {} }, { midi: true });
  assert.equal(shocks(frog).length, 1);
});

await test("without Midi: damageActor and applyDamage both fire, the listener runs once", async () => {
  const frog = makeActor({ name: "Counted" });
  let calls = 0;
  onDamageTaken(({ actor }) => { if (actor === frog) calls++; });
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);
  await applyDamage(frog, [{ type: "lightning", value: 8 }], {}, { midi: true });
  assert.equal(calls, 2, "one call per application");
});

await test("a damage application nobody finished does not leak into a later HP edit", async () => {
  const frog = makeActor();
  // Confirmed, then cancelled before any hit points went.
  Hooks.call("dnd5e.calculateDamage", frog, [{ type: "lightning", value: 8 }], {});
  Hooks.call("dnd5e.preApplyDamage", frog, 8, {}, {});
  const now = Date.now;
  Date.now = () => now() + 60000;                    // a minute later: HP typed on the sheet
  try {
    await writeHp(frog, 5);
    await settle();
  } finally {
    Date.now = now;
  }
  assert.equal(shocks(frog).length, 0);
});

await test("a flat AC takes the penalty on the number itself", async () => {
  const frog = makeActor({ ac: "flat" });
  await applyDamage(frog, [{ type: "lightning", value: 4 }]);
  const keys = shocks(frog)[0].changes.map(c => c.key);
  assert.ok(keys.includes("system.attributes.ac.flat"));
  assert.ok(!keys.includes("system.attributes.ac.bonus"));
});

await test("nothing without lightning, through immunity, without the feature, or on a corpse", async () => {
  const fire = makeActor();
  await applyDamage(fire, [{ type: "fire", value: 10 }]);
  const immune = makeActor();
  immune.immune = ["lightning"];
  await applyDamage(immune, [{ type: "lightning", value: 10 }, { type: "slashing", value: 3 }]);
  const plain = makeActor({ name: "Owlbear", feature: false });
  await applyDamage(plain, [{ type: "lightning", value: 10 }]);
  const dying = makeActor({ hp: 5 });
  await applyDamage(dying, [{ type: "lightning", value: 10 }]);
  for (const actor of [fire, immune, plain, dying]) assert.equal(shocks(actor).length, 0, actor.name);
});

await test("hit on somebody else's turn: lasts through its own next turn, then goes", async () => {
  const pc = makeActor({ name: "Wizard", feature: false });
  const frog = makeActor();
  const combat = makeCombat(pc, frog);               // c0 wizard, c1 froghemoth
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);   // round 1, the wizard's turn
  await turn(combat, [1, 0], [1, 1]);                // wizard ends, froghemoth starts
  assert.equal(shocks(frog).length, 1, "still on during its turn");
  assert.equal(shocks(frog)[0].flags[MODULE_ID].expiry.armed, true);
  await turn(combat, [1, 1], [2, 0]);                // froghemoth ends
  assert.equal(shocks(frog).length, 0, "gone at the end of its turn");
});

await test("hit on its own turn: survives that turn, goes at the end of the next", async () => {
  const pc = makeActor({ name: "Wizard", feature: false });
  const frog = makeActor();
  const combat = makeCombat(pc, frog);
  await turn(combat, [1, 0], [1, 1]);                // froghemoth's turn starts
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);   // a readied Shocking Grasp
  await turn(combat, [1, 1], [2, 0]);                // that turn ends
  assert.equal(shocks(frog).length, 1, "still on");
  await turn(combat, [2, 0], [2, 1]);
  await turn(combat, [2, 1], [3, 0]);
  assert.equal(shocks(frog).length, 0);
});

await test("hit again while it lasts: it starts over", async () => {
  const pc = makeActor({ name: "Wizard", feature: false });
  const frog = makeActor();
  const combat = makeCombat(pc, frog);
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);
  await turn(combat, [1, 0], [1, 1]);                // armed
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);   // hit during its own turn
  assert.equal(shocks(frog).length, 1, "one effect, not two");
  assert.equal(shocks(frog)[0].flags[MODULE_ID].expiry.armed, false);
  await turn(combat, [1, 1], [2, 0]);
  assert.equal(shocks(frog).length, 1, "the new count runs to the end of the next turn");
  await turn(combat, [2, 0], [2, 1]);
  await turn(combat, [2, 1], [3, 0]);
  assert.equal(shocks(frog).length, 0);
});

await test("alone in the encounter: ends one turn, starts the next, in that order", async () => {
  const frog = makeActor();
  const combat = makeCombat(frog);
  await turn(combat, [0, 0], [1, 0]);
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);
  await turn(combat, [1, 0], [2, 0]);
  assert.equal(shocks(frog).length, 1);
  await turn(combat, [2, 0], [3, 0]);
  assert.equal(shocks(frog).length, 0);
});

await test("stepping the tracker back neither ends nor arms", async () => {
  const pc = makeActor({ name: "Wizard", feature: false });
  const frog = makeActor();
  const combat = makeCombat(pc, frog);
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);
  await turn(combat, [1, 0], [1, 1]);                // armed
  await turn(combat, [1, 1], [1, 0]);                // back to the wizard
  assert.equal(shocks(frog).length, 1);
});

await test("the end of the encounter takes it away", async () => {
  const frog = makeActor();
  const combat = makeCombat(frog);
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);
  Hooks.callAll("deleteCombat", combat);
  await settle();
  assert.equal(shocks(frog).length, 0);
});

await test("two hits landing together make one effect", async () => {
  const frog = makeActor();
  await Promise.all([
    applyDamage(frog, [{ type: "lightning", value: 8 }]),
    applyDamage(frog, [{ type: "lightning", value: 6 }])
  ]);
  assert.equal(shocks(frog).length, 1);
});

await test("Midi QoL as seen live: one calculation, then its own hooks, own options, after an await", async () => {
  // What the console showed: calc, pre, damageActor, applied - and only ONE calc, so
  // not dnd5e's applyDamage (which calculates again). Options are Midi's own objects.
  const frog = makeActor();
  frog.resist = ["lightning"];
  Hooks.call("dnd5e.calculateDamage", frog, [{ type: "lightning", value: 2.5 }], { workflow: true });
  await settle();
  Hooks.call("dnd5e.preApplyDamage", frog, 2, {}, { midi: {} });
  await writeHp(frog, 2);
  Hooks.callAll("dnd5e.applyDamage", frog, 2, { midi: {} });
  await settle();
  assert.equal(shocks(frog).length, 1);
});

await test("a preview from a while ago is not picked up by a later application", async () => {
  const frog = makeActor();
  preview(frog, [{ type: "lightning", value: 8 }]);
  const now = Date.now;
  Date.now = () => now() + 60000;
  try {
    Hooks.call("dnd5e.preApplyDamage", frog, 5, {}, {});
    await writeHp(frog, 5);
    await settle();
  } finally {
    Date.now = now;
  }
  assert.equal(shocks(frog).length, 0);
});

await test("switched off: nothing happens, and an effect already on still ends", async () => {
  const pc = makeActor({ name: "Wizard", feature: false });
  const frog = makeActor();
  const combat = makeCombat(pc, frog);
  await applyDamage(frog, [{ type: "lightning", value: 8 }]);
  game.settings.set(MODULE_ID, "froghemothShockSusceptibility", false);
  const other = makeActor();
  await applyDamage(other, [{ type: "lightning", value: 8 }]);
  assert.equal(shocks(other).length, 0);
  await turn(combat, [1, 0], [1, 1]);
  await turn(combat, [1, 1], [2, 0]);
  assert.equal(shocks(frog).length, 0);
  game.settings.set(MODULE_ID, "froghemothShockSusceptibility", true);
});

await test("the api puts it on by hand", async () => {
  const frog = makeActor();
  await game.modules.get(MODULE_ID).api.froghemothShockSusceptibility.apply({ actor: frog });
  assert.equal(shocks(frog).length, 1);
});


/* ------------------------------------------------------------------ */
/*  Monk                                                               */
/* ------------------------------------------------------------------ */

/** A monk: Monk's Focus with uses, Unarmed Strike, optionally Hand of Healing. */
function makeMonk({ healing = true, spent = 2 } = {}) {
  const monk = makeActor({ name: "Artimus", feature: false });
  const focus = {
    identifier: "monks-focus", name: "Monk's Focus", uuid: "Item.focus",
    system: { uses: { max: 6, spent } },
    async update(changes) { for (const [k, v] of Object.entries(changes)) setPath(this, k, v); }
  };
  monk.items = [
    focus,
    { identifier: "unarmed-strike", name: "Unarmed Strike", uuid: "Item.us" },
    { identifier: "uncanny-metabolism", name: "Uncanny Metabolism", uuid: "Item.um" },
    ...(healing ? [{ identifier: "hand-of-healing", name: "Hand of Healing", uuid: "Item.hoh" }] : [])
  ];
  return monk;
}
const itemOf = (actor, id) => actor.items.find(i => i.identifier === id);
const activityOf = (actor, id, name = "") => ({ actor, item: itemOf(actor, id), name, img: "a.svg" });
const flurries = (actor) => [...actor.effects].filter(e => e.flags?.[MODULE_ID]?.automation === "monkFlurryOfBlows");

/** An encounter with this monk in it, whose combatant carries the HUD's economy flag. */
function encounter(monk, freeUsed = {}) {
  const combatant = { id: "c0", actor: monk, tokenId: null, flags: { [HUD_ID]: { economy: { freeUsed } } } };
  game.combat = { started: true, combatants: { find: (fn) => [combatant].find(fn) } };
  return combatant;
}

await test("Flurry of Blows: an effect that gives the HUD two free strikes, one of them Hand of Healing", async () => {
  const monk = makeMonk();
  encounter(monk);
  Hooks.callAll("dnd5e.postUseActivity", activityOf(monk, "monks-focus", "Flurry of Blows"));
  await settle();
  const [effect] = flurries(monk);
  assert.ok(effect);
  assert.deepEqual(effect.flags[HUD_ID].freeUses, {
    count: 2, items: ["unarmed-strike", "hand-of-healing"], limits: { "hand-of-healing": 1 },
    note: "2 Unarmed Strikes, no action"
  });
  assert.deepEqual(effect.flags[MODULE_ID].expiry, { until: "endOfTurn" });
  game.combat = null;
});

await test("Flurry of Blows: three with Heightened Focus, no healing without the feature, nothing out of combat", async () => {
  const monk = makeMonk({ healing: false });
  Hooks.callAll("dnd5e.postUseActivity", activityOf(monk, "monks-focus", "Flurry of Blows"));
  await settle();
  assert.equal(flurries(monk).length, 0, "out of combat");
  encounter(monk);
  Hooks.callAll("dnd5e.postUseActivity", activityOf(monk, "monks-focus", "Patient Defense"));
  await settle();
  assert.equal(flurries(monk).length, 0, "another activity of Monk's Focus");
  Hooks.callAll("dnd5e.postUseActivity", activityOf(monk, "monks-focus", "Flurry of Blows (Heightened)"));
  await settle();
  const [effect] = flurries(monk);
  assert.equal(effect.flags[HUD_ID].freeUses.count, 3);
  assert.deepEqual(effect.flags[HUD_ID].freeUses.items, ["unarmed-strike"]);
  game.combat = null;
});

await test("Flurry of Blows: gone at the end of the monk's turn, a second one replaces the first", async () => {
  const pc = makeActor({ name: "Wizard", feature: false });
  const monk = makeMonk();
  const combat = makeCombat(monk, pc);
  encounter(monk);
  Hooks.callAll("dnd5e.postUseActivity", activityOf(monk, "monks-focus", "Flurry of Blows"));
  await settle();
  Hooks.callAll("dnd5e.postUseActivity", activityOf(monk, "monks-focus", "Flurry of Blows"));
  await settle();
  assert.equal(flurries(monk).length, 1);
  await turn(combat, [1, 0], [1, 1]);
  assert.equal(flurries(monk).length, 0);
  game.combat = null;
});

await test("Hand of Healing inside the Flurry costs no Focus Point - while the HUD still owes a strike", async () => {
  const monk = makeMonk();
  const combatant = encounter(monk);
  const usage = () => ({ consume: { action: false, resources: [0], spellSlot: false } });
  const hoh = activityOf(monk, "hand-of-healing", "Hand of Healing");

  let config = usage();
  Hooks.call("dnd5e.preUseActivity", hoh, config, {}, {});
  assert.deepEqual(config.consume.resources, [0], "no Flurry: the point is paid");

  Hooks.callAll("dnd5e.postUseActivity", activityOf(monk, "monks-focus", "Flurry of Blows"));
  await settle();
  const effect = flurries(monk)[0];
  config = usage();
  Hooks.call("dnd5e.preUseActivity", hoh, config, {}, {});
  assert.equal(config.consume.resources, false, "inside the Flurry: free");

  combatant.flags[HUD_ID].economy.freeUsed[effect.id] = { n: 1, by: { "hand-of-healing": 1 } };
  config = usage();
  Hooks.call("dnd5e.preUseActivity", hoh, config, {}, {});
  assert.deepEqual(config.consume.resources, [0], "only once per Flurry");

  combatant.flags[HUD_ID].economy.freeUsed[effect.id] = { n: 2, by: { "unarmed-strike": 2 } };
  config = usage();
  Hooks.call("dnd5e.preUseActivity", hoh, config, {}, {});
  assert.deepEqual(config.consume.resources, [0], "both strikes already made");

  const all = { consume: true };
  combatant.flags[HUD_ID].economy.freeUsed[effect.id] = { n: 0, by: {} };
  Hooks.call("dnd5e.preUseActivity", hoh, all, {}, {});
  assert.deepEqual(all.consume, { action: true, spellSlot: true, resources: false }, "'consume everything' minus the points");
  game.combat = null;
});

await test("Uncanny Metabolism refills Monk's Focus", async () => {
  const monk = makeMonk({ spent: 4 });
  Hooks.callAll("dnd5e.postUseActivity", activityOf(monk, "uncanny-metabolism", "Uncanny Metabolism"));
  await settle();
  assert.equal(itemOf(monk, "monks-focus").system.uses.spent, 0);
  const other = makeMonk({ spent: 3 });
  Hooks.callAll("dnd5e.postUseActivity", activityOf(other, "unarmed-strike", "Attack"));
  await settle();
  assert.equal(itemOf(other, "monks-focus").system.uses.spent, 3, "other features leave it alone");
});

await test("Action Surge: one more action on the HUD until the end of the turn", async () => {
  const fighter = makeActor({ name: "Fighter", feature: false });
  fighter.items = [{ identifier: "action-surge", name: "Action Surge", uuid: "Item.as", img: "as.webp" }];
  const pc = makeActor({ name: "Wizard", feature: false });
  const combat = makeCombat(fighter, pc);
  const use = () => Hooks.callAll("dnd5e.postUseActivity", { actor: fighter, item: fighter.items[0], name: "" });
  use();
  await settle();
  assert.equal(fighter.effects.size, 0, "out of combat: nothing");
  game.combat = { started: true, combatants: { find: () => null } };
  use();
  await settle();
  const [effect] = [...fighter.effects];
  assert.deepEqual(effect.flags[HUD_ID].pools, { action: 1 });
  assert.deepEqual(effect.flags[MODULE_ID].expiry, { until: "endOfTurn" });
  await turn(combat, [1, 0], [1, 1]);
  assert.equal(fighter.effects.size, 0, "gone with the turn");
  game.combat = null;
});

/* Monk on-hit: what the dialogs answer, what fromUuid finds. */
let dialogAnswer = null;
let confirmAnswer = false;
const dialogs = [];
const byUuid = new Map();
globalThis.foundry = {
  applications: { api: { DialogV2: {
    // A person takes a while to answer: longer than settle(), so a hook that is not
    // awaited has long moved on by the time the answer is there.
    async wait(config) { dialogs.push(config); await new Promise(r => setTimeout(r, 60)); return dialogAnswer; },
    async confirm(config) { dialogs.push(config); return confirmAnswer; }
  } } },
  utils: {
    escapeHTML: (s) => Handlebars.escapeExpression(s),
    mergeObject: (a, b) => Object.assign(a, b),
    hasProperty: (o, path) => path.split(".").every(k => (o = o?.[k]) !== undefined)
  }
};
globalThis.fromUuid = async (uuid) => byUuid.get(uuid) ?? null;
globalThis.ActiveEffect = {
  implementation: {
    async fromStatusEffect(id) {
      return { toObject: () => ({ name: "Poisoned", statuses: [id], flags: {} }) };
    }
  }
};

function feature(identifier, name, type, log) {
  return {
    identifier, name, uuid: `Item.${identifier}`, flags: {},
    system: { activities: { contents: type ? [{ type, async use(...args) { log.push(identifier); return {}; } }] : [] } }
  };
}
function makeMercyMonk({ touch = true, spent = 2, stun = true, empowered = true } = {}) {
  const monk = makeActor({ name: "Artimus", feature: false });
  const used = [];
  const flags = {};
  monk.getFlag = (scope, key) => flags[`${scope}.${key}`];
  monk.setFlag = async (scope, key, value) => { flags[`${scope}.${key}`] = value; };
  monk.items = [
    { identifier: "monks-focus", name: "Monk's Focus", uuid: "Item.focus", system: { uses: { max: 6, spent } },
      async update(changes) { for (const [k, v] of Object.entries(changes)) setPath(this, k, v); } },
    { identifier: "unarmed-strike", name: "Unarmed Strike", uuid: "Item.us" },
    feature("hand-of-harm", "Hand of Harm", "damage", used),
    ...(stun ? [feature("stunning-strike", "Stunning Strike", "save", used)] : []),
    ...(empowered ? [feature("empowered-strikes", "Empowered Strikes", null, used)] : []),
    ...(touch ? [feature("physicians-touch", "Physician's Touch", null, used)] : [])
  ];
  monk.used = used;
  return monk;
}
function makeTarget() {
  const actor = makeActor({ name: "Goblin", feature: false });
  const doc = { uuid: `Scene.s.Token.${actor.name}${nextId++}`, actor };
  actor.token = { id: `t${nextId++}`, name: "Goblin", document: doc, setTarget() {} };
  byUuid.set(doc.uuid, doc);
  return actor;
}
function hitWorkflow(monk, target, { damage = 7, item = "unarmed-strike", hit = true } = {}) {
  return {
    actor: monk, item: itemOf(monk, item), activity: { type: "attack" },
    hitTargets: new Set(hit ? [target.token] : []),
    damageList: [{ tokenId: target.token.id, hpDamage: damage, tempDamage: 0, totalDamage: damage }],
    damageTotal: damage
  };
}
/** Midi's order: hits checked (awaited), damage, the end of the roll. */
async function strike(workflow) {
  for (const fn of hooks.get("midi-qol.AttackRollComplete") ?? []) await fn(workflow);
  await settle();
  Hooks.callAll("midi-qol.RollComplete", workflow);
  await settle();
}

await test("On a hit: one question; ticked features are used, poison lasts to the end of the MONK's next turn", async () => {
  const monk = makeMercyMonk();
  const goblin = makeTarget();
  const combat = makeCombat(monk, goblin);
  game.combat = { id: "cb", started: true, round: 1, turn: 0, combatants: combat.combatants };
  dialogs.length = 0;
  dialogAnswer = { stun: true, harm: true, poison: true, force: true };
  await strike(hitWorkflow(monk, goblin));
  assert.equal(dialogs.length, 1, "asked once");
  for (const text of ["Stunning Strike", "Hand of Harm", "Physician's Touch", "Empowered Strikes"]) {
    assert.match(dialogs[0].content, new RegExp(text));
  }
  assert.deepEqual(monk.used, ["stunning-strike", "hand-of-harm"], "each feature's own activity, stun first");
  const [poisoned] = [...goblin.effects];
  assert.deepEqual(poisoned.statuses, ["poisoned"]);
  assert.deepEqual(poisoned.flags[MODULE_ID].expiry, { until: "endOfNextTurn", armed: false, of: monk.uuid });

  await strike(hitWorkflow(monk, goblin));
  assert.equal(dialogs.length, 1, "both used this turn: no second question");

  await turn(combat, [1, 0], [1, 1]);
  assert.equal(goblin.effects.size, 1, "survives the rest of the monk's turn");
  await turn(combat, [1, 1], [2, 0]);
  assert.equal(goblin.effects.size, 1, "the goblin's own turn does not end it");
  await turn(combat, [2, 0], [2, 1]);
  assert.equal(goblin.effects.size, 0, "gone at the end of the monk's next turn");
  game.combat = null;
});

await test("On a hit: nothing asked on a miss, for another item, or without Focus Points; one point buys one", async () => {
  const goblin = makeTarget();
  dialogs.length = 0;
  const monk = makeMercyMonk({ touch: false });
  await strike(hitWorkflow(monk, goblin, { hit: false }));
  await strike(hitWorkflow(monk, goblin, { item: "hand-of-harm" }));
  await strike(hitWorkflow(makeMercyMonk({ spent: 6 }), goblin));
  assert.equal(dialogs.length, 0);

  const poor = makeMercyMonk({ spent: 5 });
  dialogAnswer = { stun: true, harm: true, poison: false, force: true };
  await strike(hitWorkflow(poor, goblin));
  assert.match(dialogs[0].content, /One Focus Point left/);
  assert.deepEqual(poor.used, ["stunning-strike"], "the second one is dropped");

  dialogs.length = 0;
  dialogAnswer = null;
  await strike(hitWorkflow(monk, goblin));
  assert.equal(dialogs.length, 1);
  assert.doesNotMatch(dialogs[0].content, /Physician's Touch/, "no poison without the feature");
  assert.deepEqual(monk.used, [], "closed: nothing used");
  assert.equal(goblin.effects.size, 0);
});

await test("On a hit: Hand of Harm needs damage dealt; Stunning Strike does not", async () => {
  const goblin = makeTarget();
  const monk = makeMercyMonk();
  dialogAnswer = { stun: true, harm: true, poison: true, force: true };
  await strike(hitWorkflow(monk, goblin, { damage: 0 }));
  assert.deepEqual(monk.used, ["stunning-strike"]);
  assert.equal(goblin.effects.size, 0);
});

await test("On a hit: a Midi that does not wait still gets the features used once the player answers", async () => {
  const goblin = makeTarget();
  const monk = makeMercyMonk();
  dialogAnswer = { stun: true, harm: true, poison: false, force: true };
  const workflow = hitWorkflow(monk, goblin);
  Hooks.callAll("midi-qol.AttackRollComplete", workflow);
  Hooks.callAll("midi-qol.RollComplete", workflow);
  await new Promise(r => setTimeout(r, 120));
  assert.deepEqual(monk.used, ["stunning-strike", "hand-of-harm"]);
});

await test("Empowered Strikes: Force by default, the dialog's answer is remembered", async () => {
  const monk = makeMercyMonk();
  const goblin = makeTarget();
  const roll = () => {
    const config = { subject: { actor: monk, item: itemOf(monk, "unarmed-strike") }, rolls: [{ options: { types: ["bludgeoning"], type: "bludgeoning" } }] };
    Hooks.call("dnd5e.preRollDamageV2", config, {}, {});
    return config.rolls[0].options.type;
  };
  assert.equal(roll(), "force", "never asked: Force");
  dialogAnswer = { stun: false, harm: false, poison: false, force: false };
  await strike(hitWorkflow(monk, goblin));
  assert.equal(roll(), "bludgeoning", "unticked: its own type from now on");
  const plain = makeMercyMonk({ empowered: false });
  const config = { subject: { actor: plain, item: itemOf(plain, "unarmed-strike") }, rolls: [{ options: { type: "bludgeoning" } }] };
  Hooks.call("dnd5e.preRollDamageV2", config, {}, {});
  assert.equal(config.rolls[0].options.type, "bludgeoning", "without the feature: untouched");
});

await test("Uncanny Metabolism: asked at initiative while a use is left, used on yes", async () => {
  const monk = makeMonk();
  const used = [];
  monk.items.find(i => i.identifier === "uncanny-metabolism").system = {
    uses: { max: 1, spent: 0 },
    activities: { contents: [{ async use() { used.push("um"); return {}; } }] }
  };
  monk.testUserPermission = () => true;
  game.users.get = (id) => game.users.find(u => u.id === id);
  game.user.id = "gm";
  const combatant = { id: "c0", actor: monk, parent: { id: "cb", round: 1 } };
  dialogs.length = 0;
  confirmAnswer = true;
  Hooks.callAll("updateCombatant", combatant, { initiative: 14 }, {}, "gm");
  await settle();
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].content, /Use Uncanny Metabolism\?/);
  assert.deepEqual(used, ["um"]);
  Hooks.callAll("updateCombatant", combatant, { initiative: 14 }, {}, "gm");
  Hooks.callAll("updateCombatant", combatant, { hidden: true }, {}, "gm");
  await settle();
  assert.equal(dialogs.length, 1, "once per roll, and only for initiative");
  monk.items.find(i => i.identifier === "uncanny-metabolism").system.uses.spent = 1;
  Hooks.callAll("updateCombatant", { ...combatant, parent: { id: "cb2", round: 1 } }, { initiative: 9 }, {}, "gm");
  await settle();
  assert.equal(dialogs.length, 1, "used up: not asked");
});

await test("Cleanup: duplicates, 2014 Ki features, above-level features and orphaned effects - nothing removed by itself", async () => {
  const { findLeftovers } = await import(pathToFileURL(path.resolve("scripts/automations/character-cleanup.mjs")).href);
  const pc = makeActor({ name: "Artimus", feature: false });
  pc.system.details = { level: 6 };
  const deleted = [];
  const item = (id, name, identifier, system = {}, flags = {}) => ({
    id, name, identifier, type: "feat", img: "", flags,
    system: { source: { rules: "2024" }, type: { value: "class" }, requirements: "Monk", prerequisites: {}, ...system },
    delete: async () => deleted.push(id)
  });
  const list = [
    { id: "cls", name: "Monk", type: "class", identifier: "monk", system: { levels: 6, source: { rules: "2024" } }, flags: {} },
    item("f1", "Monk's Focus", "monks-focus"),
    item("s1", "Stunning Strike", "stunning-strike"),
    item("s2", "Stunning Strike", "stunning-strike", {}, { [MODULE_ID]: { medkit: true } }),
    item("pt", "Physician's Touch", "physicians-touch", { source: { rules: "2014" } }),
    item("hh", "Hand of Healing", "hand-of-healing", { type: { value: "class", subtype: "ki" } }),
    item("hf", "Heightened Focus", "heightened-focus", { prerequisites: { level: 10 } })
  ];
  pc.items = Object.assign(list, { has: (id) => list.some(i => i.id === id) });
  await pc.createEmbeddedDocuments("ActiveEffect", [
    { name: "Old", flags: { [MODULE_ID]: { automation: "monkHandOfHarm" } } },
    { name: "Gone item", origin: `${pc.uuid}.Item.zzz` },
    { name: "Fine", origin: `${pc.uuid}.Item.f1` }
  ]);
  for (const e of pc.effects) e.delete = async () => deleted.push(e.name);
  const found = findLeftovers(pc);
  const by = Object.fromEntries(found.map(f => [f.name + ":" + f.kind, f]));
  assert.ok(by["Stunning Strike:Duplicate"], "the non-compendium copy");
  assert.match(by["Stunning Strike:Duplicate"].reason, /kept/);
  assert.ok(by["Physician's Touch:Legacy (2014)"]);
  assert.ok(!found.some(f => f.name === "Hand of Healing"), "a 2024 Ki Ability is not legacy");
  assert.equal(by["Heightened Focus:Above level"].checked, false, "not ticked by default");
  assert.ok(by["Old:Orphaned effect"] && by["Gone item:Orphaned effect"]);
  assert.equal(found.length, 5, JSON.stringify(found.map(f => f.name)));
  assert.deepEqual(deleted, [], "finding removes nothing");
  await by["Old:Orphaned effect"].apply();
  assert.deepEqual(deleted, ["Old"]);
});

await test("Clean up: premade and wrong-activity clashes offered for replacement, nothing ticked; the swap keeps the character's data", async () => {
  const { findLeftovers } = await import(pathToFileURL(path.resolve("scripts/automations/character-cleanup.mjs")).href);
  const { warnConflict } = await import(pathToFileURL(path.resolve("scripts/lib/conflicts.mjs")).href);
  const pc = makeActor({ name: "Maleth", feature: false });
  pc.system.details = { level: 6 };
  const deleted = [];
  const created = [];
  const CPR = { "chris-premades": { info: { identifier: "x" } } };
  const GPS = { "gambits-premades": { gpsUuid: "y" } };
  const item = (id, name, type, { identifier, flags = {}, activities = [], system = {} } = {}) => {
    const it = {
      id, uuid: `Actor.Maleth.Item.${id}`, name, type, img: "", flags, identifier: identifier ?? name.toLowerCase().replace(/[^a-z]+/g, "-"),
      system: { source: { rules: "2024" }, type: { value: "class" }, prerequisites: {}, activities, ...system },
      delete: async () => deleted.push(id)
    };
    it.toObject = () => structuredClone({ ...it, delete: undefined, toObject: undefined });
    return it;
  };
  const list = [
    { id: "cls", name: "Warlock", type: "class", identifier: "warlock", system: { levels: 6, source: { rules: "2024" } }, flags: {} },
    item("rb", "Repelling Blast", "feat", { flags: CPR, system: { uses: { spent: 0 } } }),
    item("halo", "Halo of Spores", "feat", { activities: [{ type: "attack" }], system: { uses: { spent: 1 } } }),
    item("ss", "Stunning Strike", "feat", { activities: [{ type: "save" }] }),
    item("ws", "Wild Shape", "feat", { flags: GPS, activities: [{ type: "transform" }] }),
    item("eb1", "Eldritch Blast", "spell", { flags: { [MODULE_ID]: { medkit: true }, ...CPR }, activities: [{ type: "attack" }], system: { sourceClass: "warlock", method: "spell" } }),
    item("eb2", "Eldritch Blast", "spell", { flags: CPR, activities: [{ type: "attack" }], system: { sourceClass: "warlock", method: "spell" } }),
    item("c1", "Command", "spell", { flags: GPS, system: { sourceClass: "cleric", method: "spell" } }),
    item("c2", "Command", "spell", { flags: CPR, system: { sourceClass: "cleric", method: "spell" } }),
    item("c3", "Command", "spell", { system: { sourceClass: "", method: "innate" } })
  ];
  pc.items = Object.assign(list, { has: (id) => list.some(i => i.id === id) });
  pc.createEmbeddedDocuments = async (type, data) => { created.push(...data); return data; };

  const found = findLeftovers(pc);
  const by = Object.fromEntries(found.map(f => [f.id, f]));
  assert.equal(by["clash-rb"].kind, "Premade clash");
  assert.match(by["clash-rb"].reason, /CPR.*push twice/);
  assert.equal(by["clash-halo"].kind, "Wrong activity");
  assert.match(by["clash-halo"].reason, /no saving throw activity \(it has: attack\)/);
  assert.match(by["clash-ws"].reason, /Gambit's.*dnd5e's own version/);
  assert.ok(!by["clash-ss"], "a plain 2024 Stunning Strike with its save is fine");
  assert.ok(!by["clash-eb1"], "ours, though the Medkit stamped its CPR info on it");
  assert.equal(by["dup-eb2"]?.action, "Remove", "CPR's Eldritch Blast beside ours: a duplicate, not a swap");
  assert.ok(!by["clash-eb2"]);
  assert.match(by["dup-c1"].reason, /CPR\); this copy: Gambit's/, "Lays' Command: CPR's kept");
  assert.ok(!by["dup-c2"] && !by["dup-c3"], "an innate copy is on purpose");
  assert.ok(found.every(f => !f.id.startsWith("clash-") && !f.kind.startsWith("Duplicate spell") || !f.checked), "nothing of these ticked");
  assert.deepEqual(deleted, []);

  // The swap: this module's compendium version, the character's uses and origin kept.
  const pack = {
    documentName: "Item", metadata: { packageType: "module", packageName: MODULE_ID },
    getIndex: async () => [{ _id: "taHalo", name: "Halo of Spores", type: "feat", system: { identifier: "halo-of-spores", source: { rules: "2024" } } }],
    getDocument: async () => ({ uuid: `Compendium.${MODULE_ID}.ta-class-features.Item.taHalo`, name: "Halo of Spores", flags: { [MODULE_ID]: { medkit: true } },
      toObject: () => ({ _id: "taHalo", name: "Halo of Spores", type: "feat", flags: { [MODULE_ID]: { medkit: true } }, system: { uses: { spent: 0, max: "@prof" }, activities: { a: { type: "save" } } } }) })
  };
  game.packs = new Map([[`${MODULE_ID}.ta-class-features`, pack]]);
  globalThis.foundry ??= {};
  list.find(i => i.id === "halo").flags = { dnd5e: { advancementOrigin: "cls.adv" } };
  await by["clash-halo"].apply();
  assert.equal(created.length, 1);
  assert.equal(created[0].system.uses.spent, 1, "uses spent carried over");
  assert.equal(created[0].system.uses.max, "@prof");
  assert.equal(created[0].flags.dnd5e.advancementOrigin, "cls.adv");
  assert.ok(!("_id" in created[0]));
  assert.match(created[0]._stats.compendiumSource, /taHalo/);
  assert.deepEqual(deleted, ["halo"], "the old one goes once the new one is there");
  await assert.rejects(by["clash-rb"].apply(), /No Repelling Blast in the Table Automations compendium/);
  assert.deepEqual(deleted, ["halo"], "no replacement: nothing deleted");
  delete game.packs;

  const warnings = [];
  ui.notifications.warn = (m) => warnings.push(m);
  warnConflict(pc, list.find(i => i.id === "rb"));
  warnConflict(pc, list.find(i => i.id === "rb"));
  warnConflict(pc, list.find(i => i.id === "ss"));
  assert.equal(warnings.length, 1, "once per item, and only for a clash");
  assert.match(warnings[0], /Clean up/);
  ui.notifications.warn = () => {};
});

await test("Patient Defense / Step of the Wind put Dodge, Disengage and Dash on the monk", async () => {
  const monk = makeMonk();
  monk.system.attributes.movement = { walk: 45, fly: 0 };
  const use = (name) => Hooks.callAll("dnd5e.postUseActivity", { ...activityOf(monk, "monks-focus", name), effects: [] });
  use("Patient Defense");
  await settle();
  assert.deepEqual([...monk.effects].map(e => e.name), ["Disengage"]);
  use("Patient Defense (Focus Point)");
  await settle();
  assert.deepEqual([...monk.effects].map(e => e.name).sort(), ["Disengage", "Dodge"], "replaced, not doubled");
  const dodge = [...monk.effects].find(e => e.name === "Dodge");
  assert.deepEqual(dodge.flags[MODULE_ID].expiry, { until: "startOfNextTurn" });
  assert.equal(dodge.duration, undefined, "no core duration: Times Up would end it a second time");
  assert.ok(dodge.changes.some(c => c.key === "flags.midi-qol.grants.disadvantage.attack.all"));
  use("Step of the Wind (Focus Point)");
  await settle();
  const dash = [...monk.effects].find(e => e.name.startsWith("Dash"));
  assert.match(dash.name, /jump distance doubled/);
  assert.deepEqual(dash.changes.map(c => [c.key, c.value]), [["system.attributes.movement.walk", "45"]]);
  assert.deepEqual(dash.flags[MODULE_ID].expiry, { until: "endOfTurn" });
  const before = monk.effects.size;
  use("Flurry of Blows");
  Hooks.callAll("dnd5e.postUseActivity", { ...activityOf(monk, "monks-focus", "Patient Defense"), effects: [{ effect: {} }] });
  await settle();
  assert.equal(monk.effects.size, before, "Flurry adds nothing; real activity effects are left to the activity");

  // The turns: Dash and Disengage end with the monk's turn, Dodge when its next one starts.
  game.user.isActiveGM = true;
  const other = makeActor({ name: "Ogre", feature: false });
  const combat = makeCombat(monk, other);
  await turn(combat, [1, 0], [1, 1]);
  assert.deepEqual([...monk.effects].map(e => e.name), ["Dodge"]);
  await turn(combat, [1, 1], [2, 0]);
  assert.deepEqual([...monk.effects].map(e => e.name), [], "Dodge gone at the start of the next turn");
  // Already removed by someone else: no second delete.
  use("Patient Defense (Focus Point)");
  await settle();
  const strict = monk.deleteEmbeddedDocuments;
  monk.deleteEmbeddedDocuments = async (type, ids) => {
    for (const id of ids) if (!monk.effects.has(id)) throw new Error(`ActiveEffect "${id}" does not exist!`);
    return strict.call(monk, type, ids);
  };
  monk.effects.drop([...monk.effects].find(e => e.name === "Dodge").id);
  await turn(combat, [2, 0], [2, 1]);
  await turn(combat, [2, 1], [3, 0]);
  assert.equal(monk.effects.size, 0);
  monk.deleteEmbeddedDocuments = strict;
});

await test("Deflect Attacks: brought to 0 -> the player picks a creature in range, save, damage, 1 FP", async () => {
  const monk = makeMercyMonk({ spent: 2 });
  monk.id = "monk";
  monk.system.abilities = { dex: { mod: 4 }, wis: { mod: 3 } };
  monk.system.attributes.prof = 3;
  monk.getRollData = () => ({ scale: { monk: { die: { faces: 8 } } } });
  monk.testUserPermission = () => true;
  monk.items.push({ identifier: "deflect-attacks", name: "Deflect Attacks", uuid: "Item.deflect" });
  const ogre = makeActor({ name: "Ogre", feature: false });
  const saves = [];
  const damage = [];
  ogre.rollSavingThrow = async (config) => { saves.push(config); return [{ total: 5 }]; };
  ogre.applyDamage = async (list) => { damage.push(...list); };
  const far = makeActor({ name: "Far", feature: false });
  const tokens = new Collection([
    ["tm", { id: "tm", name: "Artimus", actor: monk, x: 0, y: 0, width: 1, height: 1 }],
    ["to", { id: "to", name: "Ogre", actor: ogre, x: 100, y: 0, width: 2, height: 2 }],
    ["tf", { id: "tf", name: "Far", actor: far, x: 1000, y: 0, width: 1, height: 1 }]
  ]);
  const scene = { tokens, grid: { type: 1, size: 100, sizeX: 100, sizeY: 100,
    measurePath: ([a, b]) => ({ distance: Math.round(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / 100) * 5 }) } };
  for (const t of tokens) t.parent = scene;
  globalThis.CONST.GRID_TYPES = { SQUARE: 1 };
  const monkToken = tokens.get("tm");
  game.user.isGM = true;
  game.messages = { contents: [{ timestamp: Date.now(), flags: { dnd5e: { item: { uuid: "Item.deflect" } } } }] };
  const rolled = [];
  CONFIG.Dice = { DamageRoll: class { constructor(f, d, o) { this.formula = f; this.options = o; } async evaluate() { this.total = 11; return this; } async toMessage(m) { rolled.push([this.formula, this.options.type, m.flavor]); } } };
  dialogs.length = 0;
  dialogAnswer = "to";
  const workflow = {
    activity: { type: "attack", attack: { type: { value: "melee" } } },
    hitTargets: new Set([monkToken]),
    damageRolls: [{ options: { type: "bludgeoning" } }],
    damageList: [{ tokenId: "tm", hpDamage: 0, tempDamage: 0 }]
  };
  Hooks.callAll("midi-qol.RollComplete", workflow);
  await new Promise(r => setTimeout(r, 150));
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].content, /Ogre/);
  assert.doesNotMatch(dialogs[0].content, /Far/, "out of reach for a melee attack");
  assert.match(dialogs[0].content, /DC 14 Dexterity/);
  assert.deepEqual(saves.map(s => [s.ability, s.target]), [["dex", 14]]);
  assert.deepEqual(rolled.map(r => r.slice(0, 2)), [["2d8 + 4", "bludgeoning"]]);
  assert.deepEqual(damage, [{ value: 11, type: "bludgeoning" }]);
  assert.equal(itemOf(monk, "monks-focus").system.uses.spent, 3, "1 Focus Point");

  dialogs.length = 0;
  Hooks.callAll("midi-qol.RollComplete", { ...workflow, damageList: [{ tokenId: "tm", hpDamage: 3, tempDamage: 0 }] });
  Hooks.callAll("midi-qol.RollComplete", { ...workflow, damageRolls: [{ options: { type: "fire" } }] });
  game.messages = { contents: [] };
  Hooks.callAll("midi-qol.RollComplete", workflow);
  await settle();
  assert.equal(dialogs.length, 0, "not when damage got through, not for fire, not without Deflect Attacks used");
  game.user.isGM = false;
});

await test("Deflect redirect dialog: the ticked creature is targeted on the map, and targeting there ticks it", async () => {
  const { linkToCanvas, numberDuplicates } = await import(pathToFileURL(path.resolve("scripts/lib/canvas-pick.mjs")).href);
  assert.deepEqual(numberDuplicates([{ name: "Goblin" }, { name: "Ogre" }, { name: "Goblin" }]).map(c => c.name),
    ["Goblin 1", "Ogre", "Goblin 2"]);

  const radio = (value, checked) => ({ name: "target", value, checked, disabled: false });
  const radios = [radio("gob1", true), radio("gob2", false)];
  let listener = null;
  const root = {
    querySelectorAll: () => radios,
    addEventListener: (type, fn) => { listener = fn; },
    removeEventListener: () => { listener = null; }
  };
  const targets = [];
  const pings = [];
  const tokens = { gob1: { id: "gob1", center: 1 }, gob2: { id: "gob2", center: 2 }, pc: { id: "pc", center: 3 } };
  const user = { targets: [tokens.pc] };
  const savedUser = game.user;
  game.user = user;
  globalThis.canvas = {
    scene: { id: "scene" },
    ping: (point) => pings.push(point),
    tokens: {
      get: (id) => tokens[id],
      setTargets(ids) {
        targets.push([...ids]);
        user.targets = [...ids].map(id => tokens[id]);
        for (const id of ids) Hooks.callAll("targetToken", user, tokens[id], true);
      }
    }
  };
  const unlink = linkToCanvas(root, { sceneId: "scene" });
  assert.deepEqual(targets.at(-1), ["gob1"], "the ticked one is targeted at once");
  assert.deepEqual(pings, [1]);

  radios[0].checked = false; radios[1].checked = true;
  listener({ target: radios[1] });
  assert.deepEqual(targets.at(-1), ["gob2"]);

  Hooks.callAll("targetToken", user, tokens.gob1, true);
  assert.ok(radios[0].checked, "targeting on the canvas ticks its option");
  assert.deepEqual(targets.at(-1), ["gob1"], "and leaves only that one targeted");
  Hooks.callAll("targetToken", user, tokens.pc, true);
  assert.ok(radios[0].checked, "a creature not in the list changes nothing");

  unlink();
  assert.deepEqual(targets.at(-1), ["pc"], "the player's own targets come back");
  Hooks.callAll("targetToken", user, tokens.gob2, true);
  assert.ok(radios[0].checked, "no longer listening once closed");

  const other = linkToCanvas(root, { sceneId: "elsewhere" });
  assert.equal(targets.at(-1)[0], "pc", "another scene on the canvas: the map is left alone");
  other();
  game.user = savedUser;
  delete globalThis.canvas;
});

await test("Resourceful: a long rest grants Heroic Inspiration, a short rest does not", async () => {
  assert.equal(game.settings.get(MODULE_ID, "humanResourceful"), true);
  const human = (has = true, inspiration = false) => ({
    system: { attributes: { inspiration } },
    items: has ? [{ identifier: "resourceful" }] : []
  });
  const rest = (actor, type) => {
    const result = { type, longRest: type === "long", updateData: { "system.attributes.hp.value": 10 } };
    assert.equal(Hooks.call("dnd5e.preRestCompleted", actor, result, { type }), true, "the rest goes on");
    return result.updateData;
  };
  assert.equal(rest(human(), "long")["system.attributes.inspiration"], true);
  assert.equal(rest(human(), "long")["system.attributes.hp.value"], 10, "the rest's own update is kept");
  assert.equal(rest(human(), "short")["system.attributes.inspiration"], undefined);
  assert.equal(rest(human(false), "long")["system.attributes.inspiration"], undefined, "no feature, nothing");
  assert.equal(rest(human(true, true), "long")["system.attributes.inspiration"], undefined, "already inspired");
  game.settings.set(MODULE_ID, "humanResourceful", false);
  assert.equal(rest(human(), "long")["system.attributes.inspiration"], undefined, "switched off");
  game.settings.set(MODULE_ID, "humanResourceful", true);
});

/* Warlock: Repelling Blast. A square grid of 100 px = 5 ft, 5/10/5 diagonals. */
{
  CONST.GRID_TYPES = { GRIDLESS: 0, SQUARE: 1 };
  CONST.GRID_SNAPPING_MODES = { CENTER: 1 };
  const repel = (await import(pathToFileURL(path.resolve("scripts/automations/warlock-repelling-blast.mjs")).href)).default;
  const measurePath = ([a, b]) => {
    const dx = Math.abs(Math.round((b.x - a.x) / 100)), dy = Math.abs(Math.round((b.y - a.y) / 100));
    const diag = Math.min(dx, dy);
    return { distance: (Math.max(dx, dy) - diag) * 5 + diag * 5 + Math.floor(diag / 2) * 5 };
  };
  const walls = [];   // vertical walls: { x, y0, y1 }
  CONFIG.Canvas = { polygonBackends: { move: { testCollision: (a, b) =>
    walls.some(w => (a.x - w.x) * (b.x - w.x) < 0 && Math.max(a.y, b.y) >= w.y0 && Math.min(a.y, b.y) <= w.y1) } } };
  const scene = { id: "scene", grid: { type: 1, size: 100, distance: 5, measurePath }, dimensions: { width: 3000, height: 3000 }, tokens: [] };
  globalThis.canvas = { scene, ping() {}, tokens: { controlled: [] } };
  const updates = [];
  const queries = [];
  const damage = [];
  const tok = (name, x, y, { size = "med", owner = false } = {}) => {
    const actor = { name, uuid: `Actor.${name}`, isOwner: owner, system: { traits: { size } },
      testUserPermission: (user) => owner || user.isGM,
      async applyDamage(list) { damage.push([name, list[0].value, list[0].type]); } };
    const d = { id: name, name, x, y, width: 1, height: 1, uuid: `Scene.scene.Token.${name}`, parent: scene, actor, hidden: false,
      texture: { src: `${name}.webp` },
      canUserModify: () => owner,
      async update(changes) { updates.push([name, changes.x, changes.y]); Object.assign(d, changes); } };
    actor.token = d;
    byUuid.set(d.uuid, d);
    byUuid.set(actor.uuid, actor);
    scene.tokens.push(d);
    return d;
  };
  const warlock = tok("Maleth", 0, 1000, { owner: true });
  warlock.actor.items = [{ identifier: "eldritch-blast", name: "Eldritch Blast", type: "spell", system: { level: 0 } },
    { identifier: "fire-bolt", name: "Fire Bolt", type: "spell", system: { level: 0 } },
    { identifier: "repelling-blast", name: "Repelling Blast" }];
  const blast = (target, item = "eldritch-blast") => Hooks.callAll("midi-qol.RollComplete", {
    actor: warlock.actor, token: warlock, item: warlock.actor.items.find(i => i.identifier === item),
    activity: { type: "attack" }, hitTargets: new Set([target])
  });
  const asPlayer = () => {
    game.user = { id: "player", isGM: false, targets: new Set() };
    game.users.get = (id) => game.users.find(u => u.id === id);
    game.users.activeGM = { async query(name, data) {
      queries.push(data);
      const gmUser = game.user;
      game.user = { id: "gm", isGM: true };
      try { return await CONFIG.queries[name](data); } finally { game.user = gmUser; }
    } };
  };
  const savedUser = game.user;

  await test("Repelling Blast: the path stops at 10 ft, at a wall, before a creature", () => {
    const goblin = tok("Goblin", 500, 1000);
    let p = repel.api.pushPath(warlock, goblin);
    assert.deepEqual(p.steps.map(s => [s.x, s.y, s.feet]), [[600, 1000, 5], [700, 1000, 10]]);
    assert.equal(p.stop, null);
    walls.push({ x: 680, y0: 900, y1: 1200 });
    p = repel.api.pushPath(warlock, goblin);
    assert.deepEqual(p.steps.map(s => s.feet), [5]);
    assert.equal(p.stop, "wall");
    walls.length = 0;
    const ogre = tok("Ogre", 600, 1000);
    p = repel.api.pushPath(warlock, goblin);
    assert.deepEqual([p.steps.length, p.stop, p.by], [0, "creature", "Ogre"]);
    scene.tokens.splice(scene.tokens.indexOf(ogre), 1);
    const diag = tok("Kobold", 500, 1500);
    p = repel.api.pushPath(warlock, diag);
    assert.deepEqual(p.steps.map(s => [s.x, s.y, s.feet]), [[600, 1600, 5]], "a diagonal: the second square would be 15 ft");
  });

  await test("Repelling Blast: the player picks, the GM moves the enemy; Huge and other cantrips are left alone", async () => {
    asPlayer();
    const goblin = tok("Goblin2", 500, 1000);
    dialogs.length = 0; updates.length = 0;
    dialogAnswer = "0";
    blast(goblin);
    await new Promise(r => setTimeout(r, 120));
    assert.equal(dialogs.length, 1);
    assert.match(dialogs[0].content, /Push 10 ft/);
    assert.match(dialogs[0].content, /Push 5 ft/);
    assert.equal(queries.length, 1, "asked the GM");
    assert.deepEqual(updates, [["Goblin2", 700, 1000]]);

    dialogAnswer = "1";
    blast(goblin);
    await new Promise(r => setTimeout(r, 120));
    assert.deepEqual(updates.at(-1), ["Goblin2", 800, 1000], "5 ft");

    dialogAnswer = "none";
    blast(goblin);
    await new Promise(r => setTimeout(r, 120));
    assert.equal(updates.length, 2, "left where it is");

    const giant = tok("Giant", 500, 1400, { size: "huge" });
    dialogs.length = 0;
    blast(giant);
    blast(goblin, "fire-bolt");
    await new Promise(r => setTimeout(r, 120));
    assert.equal(dialogs.length, 0, "Huge, and Fire Bolt not named on the invocation");

    warlock.actor.items[2].name = "Repelling Blast (Fire Bolt)";
    blast(goblin, "fire-bolt");
    await new Promise(r => setTimeout(r, 120));
    assert.equal(dialogs.length, 1, "named on the invocation: covered");
    warlock.actor.items[2].name = "Repelling Blast";
    const warnings = [];
    ui.notifications.warn = (m) => warnings.push(m);
    warlock.actor.items[2].flags = { "chris-premades": { info: {} } };
    warlock.actor.items[2].uuid = "Item.rb";
    dialogAnswer = "none";
    blast(goblin); blast(goblin);
    await new Promise(r => setTimeout(r, 200));
    assert.equal(warnings.length, 1, "CPR's own push on the invocation: warned once");
    delete warlock.actor.items[2].flags;
    ui.notifications.warn = () => {};
    game.user = savedUser;
  });

  await test("Repelling Blast: the wall slam is a house rule, off by default", async () => {
    asPlayer();
    const goblin = tok("Goblin3", 500, 2000);
    warlock.y = 2000;
    walls.push({ x: 680, y0: 1900, y1: 2200 });
    damage.length = 0; dialogs.length = 0;
    dialogAnswer = "0";
    blast(goblin);
    await new Promise(r => setTimeout(r, 120));
    assert.doesNotMatch(dialogs[0].content, /1d6/);
    assert.deepEqual(updates.at(-1), ["Goblin3", 600, 2000]);
    assert.equal(damage.length, 0);

    game.settings.set(MODULE_ID, "warlockRepellingBlastWallSlam", true);
    dialogs.length = 0;
    goblin.x = 500;
    blast(goblin);
    await new Promise(r => setTimeout(r, 120));
    assert.match(dialogs[0].content, /1d6 bludgeoning/);
    assert.deepEqual(damage, [["Goblin3", 11, "bludgeoning"]]);

    goblin.x = 600; damage.length = 0;   // right against the wall
    blast(goblin);
    await new Promise(r => setTimeout(r, 120));
    assert.match(dialogs.at(-1).content, /Into the wall/);
    assert.deepEqual(damage, [["Goblin3", 11, "bludgeoning"]]);
    game.settings.set(MODULE_ID, "warlockRepellingBlastWallSlam", false);
    walls.length = 0;
    game.user = savedUser;
    delete globalThis.canvas;
  });
}

await test("Heroic Inspiration: asked only on a miss or failure, rerolls the lowest d20, one die of damage", async () => {
  const hi = (await import(pathToFileURL(path.resolve("scripts/automations/heroic-inspiration.mjs")).href)).default;
  // dnd5e's rolls, as far as the wrap reads them: terms with results, keep modifiers, a total.
  class FakeRoll {
    constructor(terms, bonus = 0, options = {}) { this.terms = terms; this.bonus = bonus; this.options = options; this._evaluated = true; this.formula = "f"; }
    get total() {
      return this.terms.reduce((n, t) => n + t.results.filter(r => r.active !== false).reduce((a, r) => a + r.result, 0), 0) + this.bonus;
    }
    get result() { return `${this.total - this.bonus} + ${this.bonus}`; }
    get isCritical() { return false; }
    get isFumble() { return this.terms[0].results.some(r => r.active !== false && r.result === 1); }
    _evaluateTotal() { return this.total; }
  }
  const d = (faces, values, modifiers = []) => {
    const term = { faces, modifiers, results: values.map(result => ({ result, active: true })) };
    return term;
  };
  const d20 = (values, mod) => {
    const term = d(20, values, mod ? [mod] : []);
    hi.api.applyKeep(term);
    return term;
  };
  class D20Roll { static async buildEvaluate() {} }
  class DamageRoll { static async buildEvaluate() {} }
  hi.api.patchRolls({ enabled: () => true }, { D20Roll, DamageRoll });
  let nextDie = 17;
  globalThis.Roll = class { constructor() {} async evaluate() { this.total = nextDie; return this; } };
  const pc = {
    name: "Artimus", uuid: "Actor.artimus", img: "a.webp", isOwner: true, documentName: "Actor",
    system: { attributes: { inspiration: true } },
    async update(changes) { for (const [k, v] of Object.entries(changes)) setPath(this, k, v); }
  };
  const attack = { subject: { actor: pc }, hookNames: ["attack", "d20Test"] };
  dialogs.length = 0;

  // A hit: nothing asked.
  await D20Roll.buildEvaluate([new FakeRoll([d20([12])], 5, { target: 15 })], attack, {});
  assert.equal(dialogs.length, 0);

  // A miss with advantage (4, 9 +5 = 14 vs 15): the 4 is rerolled, 17 counts -> 22.
  dialogAnswer = "reroll";
  let roll = new FakeRoll([d20([4, 9], "kh")], 5, { target: 15 });
  await D20Roll.buildEvaluate([roll], attack, {});
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].content, /Miss - reroll\?/);
  assert.match(dialogs[0].content, /Attack: 9 \+ 5 = 14/);
  assert.doesNotMatch(dialogs[0].content, /AC|15/, "the AC is never shown");
  assert.equal(roll.total, 22);
  assert.equal(roll.terms[0].results[0].rerolled, true);
  assert.equal(pc.system.attributes.inspiration, false);

  // Without inspiration: nothing asked.
  await D20Roll.buildEvaluate([new FakeRoll([d20([2])], 0, { target: 15 })], attack, {});
  assert.equal(dialogs.length, 1);

  // Disadvantage (12, 6 +2 = 8 vs DC 10): the kept 6 is rerolled, min(12, 15) = 12 -> 14.
  pc.system.attributes.inspiration = true;
  nextDie = 15;
  roll = new FakeRoll([d20([12, 6], "kl")], 2, { target: 10 });
  await D20Roll.buildEvaluate([roll], { subject: pc, hookNames: ["dex", "savingThrow", "d20Test"] }, { data: { flavor: "Dexterity Saving Throw" } });
  assert.match(dialogs.at(-1).content, /Dexterity Saving Throw: 8 \+ 2 = 8|Dexterity Saving Throw: 6 \+ 2 = 8/);
  assert.equal(roll.total, 14);

  // A check without a DC, a death save of 12: nothing. A death save of 7: asked.
  pc.system.attributes.inspiration = true;
  const before = dialogs.length;
  await D20Roll.buildEvaluate([new FakeRoll([d20([3])], 1, {})], { subject: pc, hookNames: ["skill", "abilityCheck", "d20Test"] }, {});
  await D20Roll.buildEvaluate([new FakeRoll([d20([12])], 0, {})], { subject: pc, hookNames: ["deathSave"] }, {});
  assert.equal(dialogs.length, before);
  dialogAnswer = "keep";
  await D20Roll.buildEvaluate([new FakeRoll([d20([7])], 0, {})], { subject: pc, hookNames: ["deathSave"] }, {});
  assert.equal(dialogs.length, before + 1);
  assert.match(dialogs.at(-1).content, /Failed - reroll\?/);
  assert.doesNotMatch(dialogs.at(-1).content, /DC/);
  assert.equal(pc.system.attributes.inspiration, true, "kept: not spent");

  // Damage after an attack: the attack line on top, the dice as chips, the 1 preselected.
  await D20Roll.buildEvaluate([new FakeRoll([d20([16])], 5, { target: 15 })], attack, {});
  roll = new FakeRoll([d(6, [5, 1, 4])], 2, { type: "fire" });
  dialogAnswer = "0-0-1";
  nextDie = 6;
  await DamageRoll.buildEvaluate([roll], { subject: { actor: pc }, hookNames: ["damage"] }, {});
  const content = dialogs.at(-1).content;
  assert.match(content, /Attack: 16 \+ 5 = 21/);
  assert.match(content, /Damage \(fire\): 10 \+ 2 = 12/);
  assert.match(content, /value="0-0-1" checked/);
  assert.equal((content.match(/class="ta-die"/g) ?? []).length, 3);
  assert.equal(roll.total, 17);
  assert.equal(pc.system.attributes.inspiration, false);

  // Max damage (and a die on its maximum): nothing to gain, nothing asked / not offered.
  pc.system.attributes.inspiration = true;
  const asked = dialogs.length;
  await DamageRoll.buildEvaluate([new FakeRoll([d(6, [6, 6, 6])], 2, { type: "fire" })], { subject: { actor: pc }, hookNames: ["damage"] }, {});
  assert.equal(dialogs.length, asked);
  dialogAnswer = "keep";
  await DamageRoll.buildEvaluate([new FakeRoll([d(6, [6, 2])], 0, { type: "fire" })], { subject: { actor: pc }, hookNames: ["damage"] }, {});
  assert.equal((dialogs.at(-1).content.match(/class="ta-die"/g) ?? []).length, 1);
  delete globalThis.Roll;
});

await test("Eldritch Blast and Scorching Ray: one beam per cast, the rest free of action and slot, then it starts over", async () => {
  const warlock = makeActor({ name: "Maleth", feature: false });
  warlock.system.details = { level: 11 };
  warlock.system.abilities = { cha: { mod: 4 } };
  const blast = { identifier: "eldritch-blast", name: "Eldritch Blast", type: "spell", uuid: "Item.eb", img: "eb.webp", flags: {}, system: { level: 0 } };
  const ray = { identifier: "scorching-ray", name: "Scorching Ray", type: "spell", uuid: "Item.sr", flags: {}, system: { level: 2 } };
  warlock.items = [blast, { identifier: "agonizing-blast", name: "Agonizing Blast", flags: {} }, ray];
  game.combat = { started: true, combatants: makeCombat(warlock).combatants };
  const cast = async (item, slot = undefined) => {
    const activity = { item, actor: warlock, type: "attack" };
    const usage = { consume: true, ...(slot ? { spell: { slot } } : {}) };
    const dialog = { configure: true };
    Hooks.call("dnd5e.preUseActivity", activity, usage, dialog, {});
    Hooks.callAll("dnd5e.postUseActivity", activity, usage, {});
    await settle();
    return { usage, dialog };
  };
  const fx = (id) => [...warlock.effects].find(e => e.flags[MODULE_ID].automation === id);

  let used = await cast(blast);
  assert.equal(used.usage.consume, true, "the first cast is a normal one");
  const first = fx("warlockEldritchBlast");
  assert.deepEqual(first.flags[HUD_ID].freeUses, { count: 2, left: 2, items: ["eldritch-blast"], note: "Eldritch Blast: 2 more beams, no action" });
  used = await cast(blast);
  assert.equal(used.usage.consume.spellSlot, false);
  assert.equal(used.dialog.configure, false, "no question for a free beam");
  await cast(blast);
  assert.equal(fx("warlockEldritchBlast").id, first.id, "beams 2 and 3 are the free ones");
  assert.equal(fx("warlockEldritchBlast").flags[HUD_ID].freeUses.left, 0);
  used = await cast(blast);
  assert.equal(used.usage.consume, true, "a fourth cast (Action Surge) is a normal one");
  assert.notEqual(fx("warlockEldritchBlast").id, first.id, "and starts over");

  used = await cast(ray, "spell3");
  assert.equal(used.usage.consume, true, "the first ray spends the slot");
  assert.equal(fx("spellScorchingRay").flags[HUD_ID].freeUses.left, 3, "a 3rd-level slot: 4 rays, 3 more");
  for (let i = 0; i < 3; i++) assert.equal((await cast(ray)).usage.consume.spellSlot, false);
  assert.equal((await cast(ray, "spell2")).usage.consume, true, "rays used up: the next cast is a new spell");
  assert.equal(fx("spellScorchingRay").flags[HUD_ID].freeUses.left, 2, "2nd level: 3 rays");

  // Midi calls a cast off (total cover): the card is deleted, the beam comes back.
  let n = 0;
  const castCard = async (item) => {
    const activity = { item, actor: warlock, type: "attack" };
    const usage = { consume: true }, id = `msg${++n}`;
    Hooks.call("dnd5e.preUseActivity", activity, usage, {}, {});
    Hooks.callAll("dnd5e.postUseActivity", activity, usage, { message: { id } });
    await settle();
    return id;
  };
  const before = fx("spellScorchingRay").flags[HUD_ID].freeUses.left;
  Hooks.callAll("deleteChatMessage", { id: await castCard(ray) });
  await settle();
  assert.equal(fx("spellScorchingRay").flags[HUD_ID].freeUses.left, before, "a free ray called off is given back");
  for (const e of [...warlock.effects]) warlock.effects.drop(e.id);
  Hooks.callAll("deleteChatMessage", { id: await castCard(ray) });
  await settle();
  assert.equal(fx("spellScorchingRay"), undefined, "a first cast called off leaves no rays behind");

  game.combat = null;
  for (const e of [...warlock.effects]) warlock.effects.drop(e.id);
  await cast(ray, "spell2");
  await cast(ray); await cast(ray);
  assert.equal(fx("spellScorchingRay"), undefined, "out of combat the effect goes with its last ray");
  game.combat = { started: true, combatants: makeCombat(warlock).combatants };

  const damage = (item = blast) => {
    const config = { subject: { item, actor: warlock }, rolls: [{ parts: ["1d10"] }] };
    Hooks.call("dnd5e.preRollDamageV2", config, {}, {});
    return config.rolls[0].parts;
  };
  assert.deepEqual(damage(), ["1d10", "4"], "Agonizing Blast: + Cha on every beam");
  assert.deepEqual(damage({ ...blast, name: "Eldritch Blast (Agonizing)" }), ["1d10"], "dnd5e's enchantment already adds it");
  assert.deepEqual(damage({ ...blast, identifier: "fire-bolt", name: "Fire Bolt" }), ["1d10"], "another cantrip only when named");
  warlock.items[1].name = "Agonizing Blast (Fire Bolt)";
  assert.deepEqual(damage({ ...blast, identifier: "fire-bolt", name: "Fire Bolt" }), ["1d10", "4"]);
  warlock.items[1].flags = { "chris-premades": { info: {} } };
  assert.deepEqual(damage(), ["1d10"], "a premade invocation adds it itself");

  const young = makeActor({ name: "Novice", feature: false });
  young.system.details = { level: 4 };
  assert.equal((await import(pathToFileURL(path.resolve("scripts/automations/warlock-eldritch-blast.mjs")).href)).beamsOf(young), 1);
  game.combat = null;
});

await test("Halo of Spores: asked when a foe moves within 10 ft or starts its turn there; yes uses the save on it", async () => {
  const druid = makeActor({ name: "Xaloc", feature: false });
  druid.statuses = new Set();
  druid.classes = { druid: { system: { levels: 6 } } };
  druid.system.attributes.spell = { dc: 14 };
  druid.getRollData = () => ({ classes: { druid: { levels: 6 } } });
  druid.testUserPermission = () => true;
  const uses = [];
  const save = { id: "sv", type: "save", activation: { type: "reaction" }, damage: { parts: [{ custom: { enabled: true, formula: "1d(min(10, 4 + 2 * floor((@classes.druid.levels - 2) / 4)))" } }] },
    async use(usage) { uses.push([...game.user.targets].map(t => t.id)); lastUsage = usage; return {}; } };
  let lastUsage = null;
  const activities = [save];
  activities.get = (id) => activities.find(a => a.id === id);
  const halo = { id: "halo", identifier: "halo-of-spores", name: "Halo of Spores", uuid: "Item.halo", system: { activities } };
  save.item = halo;
  druid.items = [halo];
  druid.items.get = (id) => druid.items.find(i => i.id === id);
  byUuid.set(druid.uuid, druid);
  const ogre = makeActor({ name: "Ogre", feature: false });
  const ally = makeActor({ name: "Pyroth", feature: false });
  const tokens = new Collection([
    ["td", { id: "td", name: "Xaloc", actor: druid, x: 0, y: 0, width: 1, height: 1, disposition: 1 }],
    ["to", { id: "to", uuid: "Scene.scene.Token.to", name: "Ogre", actor: ogre, x: 1000, y: 0, width: 2, height: 2, disposition: -1 }],
    ["ta", { id: "ta", name: "Pyroth", actor: ally, x: 1000, y: 500, width: 1, height: 1, disposition: 1 }]
  ]);
  const scene = { id: "scene", tokens, grid: { type: 1, size: 100, sizeX: 100, sizeY: 100,
    measurePath: ([a, b]) => ({ distance: Math.round(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / 100) * 5 }) } };
  for (const t of tokens) t.parent = scene;
  globalThis.CONST.GRID_TYPES = { SQUARE: 1 };
  game.scenes = [scene];
  const savedUser = game.user;
  const gm = { id: "gm", isGM: true, active: true, targets: [] };
  game.user = gm;
  game.users = [gm];
  game.users.activeGM = gm;
  globalThis.canvas = { scene: { id: "scene" }, ping() {}, tokens: {
    get: (id) => ({ id, center: 0 }),
    setTargets(ids) { gm.targets = ids.map(id => ({ id })); }
  } };
  const druidCombatant = { id: "c0", actor: druid, token: tokens.get("td"), combat: null, getFlag: () => undefined };
  const ogreCombatant = { id: "c1", actor: ogre, token: tokens.get("to"), combat: null, getFlag: () => undefined };
  const combatants = new Collection([["c0", druidCombatant], ["c1", ogreCombatant]]);
  const combat = { started: true, round: 1, turn: 0, scene, combatants, turns: [druidCombatant, ogreCombatant], ids: ["c0", "c1"] };
  druidCombatant.combat = combat; ogreCombatant.combat = combat;
  game.combat = combat;
  Hooks.callAll("ready");
  const move = async (id, x, y, options = {}) => {
    const token = tokens.get(id);
    token.x = x; token.y = y;
    Hooks.callAll("updateToken", token, { x, y }, options, "gm");
    await new Promise(r => setTimeout(r, 30));
  };

  dialogs.length = 0;
  confirmAnswer = false;
  await move("ta", 100, 0);
  assert.equal(dialogs.length, 0, "an ally is not asked about");
  await move("to", 700, 0);
  assert.equal(dialogs.length, 0, "still 30 ft away");
  await move("to", 200, 0);
  assert.equal(dialogs.length, 1, "moved to within 10 ft: asked");
  assert.match(dialogs[0].content, /Ogre moves to within 10 feet/);
  assert.match(dialogs[0].content, /DC 14 Constitution save\. Fail: <strong>1d6 necrotic/);
  assert.equal(uses.length, 0, "no: nothing used");
  await move("to", 100, 100);
  assert.equal(dialogs.length, 1, "moving about inside the halo is not moving into it");

  await move("to", 1000, 0);
  confirmAnswer = true;
  await move("to", 200, 0);
  assert.equal(dialogs.length, 2);
  assert.deepEqual(uses, [["to"]], "yes: the save activity, on the ogre");
  assert.deepEqual(gm.targets, [], "the user's own targets are back");

  await move("to", 1000, 0);
  await move("to", 200, 0);
  assert.equal(dialogs.length, 2, "the reaction is spent until the druid's turn");

  await turn(combat, [1, 1], [2, 0]);
  await turn(combat, [2, 0], [2, 1]);
  assert.equal(dialogs.length, 3, "the ogre starts its turn within 10 ft, the reaction is back");
  assert.match(dialogs[2].content, /Ogre starts its turn within 10 feet/);
  assert.equal(uses.length, 2);

  await turn(combat, [2, 1], [3, 0]);
  druid.statuses.add("incapacitated");
  await turn(combat, [3, 0], [3, 1]);
  assert.equal(dialogs.length, 3, "not while incapacitated");
  druid.statuses.clear();

  // Plutonium's TCE import: an attack activity, no save.
  const savedActivities = halo.system.activities;
  const attack = [{ id: "at", type: "attack", activation: { type: "reaction" } }];
  halo.system.activities = attack;
  const warnings = [];
  ui.notifications.warn = (text) => warnings.push(text);
  await turn(combat, [3, 1], [4, 0]);
  await turn(combat, [4, 0], [4, 1]);
  assert.equal(dialogs.length, 3, "no save activity: not asked");
  assert.match(warnings[0], /no saving throw activity/);
  halo.system.activities = savedActivities;
  ui.notifications.warn = () => {};

  // Under Midi QoL: use() returns while the workflow still runs - the targets stay
  // until its RollComplete (live, 0.12.0: "No targets to save").
  globalThis.MidiQOL = {};
  await turn(combat, [4, 1], [5, 0]);
  gm.targets = [{ id: "mine" }];
  const used = await game.modules.get(MODULE_ID).api.druidHaloOfSpores.offer(tokens.get("td"), tokens.get("to"));
  assert.equal(used, true);
  assert.deepEqual(lastUsage, { midiOptions: { targetUuids: ["Scene.scene.Token.to"] } });
  assert.deepEqual(gm.targets.map(t => t.id), ["to"], "still targeted while Midi works");
  Hooks.callAll("midi-qol.RollComplete", { item: { uuid: "Item.other" } });
  await settle();
  assert.deepEqual(gm.targets.map(t => t.id), ["to"], "another item's workflow changes nothing");
  Hooks.callAll("midi-qol.RollComplete", { item: { uuid: "Item.halo" } });
  await settle();
  assert.deepEqual(gm.targets.map(t => t.id), ["mine"], "back once Midi is done");
  delete globalThis.MidiQOL;

  // Through the halo and out again: asked, RAW "moves into a space within 10 feet".
  await turn(combat, [5, 0], [5, 1]);
  await turn(combat, [5, 1], [6, 0]);
  await move("to", 1000, 300);
  dialogs.length = 0;
  confirmAnswer = false;
  await move("to", -1000, 300);
  assert.equal(dialogs.length, 0, "15 ft at the closest: not asked");
  await move("to", 1000, 200);
  assert.equal(dialogs.length, 1, "passed at 10 ft: asked");
  assert.match(dialogs[0].content, /Ogre moved through your Halo of Spores/);
  await move("to", 1000, 0, { movement: { to: { origin: { x: 1000, y: 300 }, passed: { waypoints: [{ x: 300, y: 300 }, { x: 200, y: 100 }, { x: 1000, y: 0 }] } } } });
  assert.equal(dialogs.length, 2, "a waypoint inside the halo counts, from Foundry's movement data");

  const { filterMidiReactions, haloDistance } = await import(pathToFileURL(path.resolve("scripts/automations/druid-halo-of-spores.mjs")).href);
  const square = { grid: { type: 1, size: 100, distance: 5 } };
  const at = (x, y, w = 1) => ({ x, y, width: w, height: w });
  assert.equal(haloDistance(square, at(0, 0), at(100, 100)), 5, "adjacent diagonally");
  assert.equal(haloDistance(square, at(0, 0), at(200, 200)), 10, "two squares diagonally: 10 ft, not 15 (live, 0.12.1)");
  assert.equal(haloDistance(square, at(0, 0), at(300, 0)), 15);
  assert.equal(haloDistance(square, at(0, 0), at(300, 0, 2)), 15, "a Large creature: to its nearest square");
  assert.equal(haloDistance(square, at(0, 0), at(-300, -300, 2)), 10);
  const gridless = { grid: { type: 0, size: 100, distance: 5 } };
  assert.equal(haloDistance(gridless, at(0, 0), at(100, 0)), 5, "gridless, touching");
  assert.equal(haloDistance(gridless, at(0, 0), at(200, 0)), 10);
  const reactions = [{ uuid: "a", item: { identifier: "halo-of-spores" } }, { uuid: "b", item: { identifier: "shield" } },
    { uuid: "c", item: { identifier: "halo-of-spores" }, reactionCondition: "false" }];
  const uuids = ["a", "b", { uuid: "c" }];
  filterMidiReactions(reactions, {}, "isHit", uuids);
  assert.deepEqual(reactions.map(r => r.uuid), ["b"], "not offered by Midi when the druid is hit");
  assert.deepEqual(uuids, ["b"]);

  game.combat = null;
  game.user = savedUser;
  game.users = [{ id: "gm", isGM: true }, { id: "player", isGM: false }];
  delete globalThis.canvas;
});

await test("Cover by area: walls hiding half or three-quarters of the target raise Simple Cover's corner result", async () => {
  const area = (await import(pathToFileURL(path.resolve("scripts/automations/cover-by-area.mjs")).href));
  let wallX = 1070;
  globalThis.canvas = { grid: { size: 100 } };
  // Like Foundry's: a static method that needs its class as `this` (live, 0.15.0).
  class Sight { static testCollision(a, b) { if (this !== Sight) throw new TypeError("this is not a constructor"); return (a.x - wallX) * (b.x - wallX) < 0; } }
  CONFIG.Canvas = { polygonBackends: { sight: Sight } };
  const attacker = { document: { x: 0, y: 0, width: 1, height: 1 } };
  const target = { document: { x: 1000, y: 0, width: 1, height: 1 } };
  let corner = { bonus: 2, cover: "half" };
  const sniper = { name: "Spell Sniper", system: { identifier: "spell-sniper" } };
  const sc = { active: true, api: { getCover: (o) => (o.activity?.actor?.items?.some(i => i === sniper) ? { bonus: 0, cover: "none" } : { ...corner }) } };
  game.modules.set("simplecover5e", sc);
  assert.equal(area.wrapSimpleCover({ enabled: () => game.settings.get(MODULE_ID, "coverByArea") }), true);
  assert.equal(area.wrapSimpleCover({ enabled: () => true }), false, "wrapped once");

  assert.equal(area.areaCover(attacker, target), "none", "2 of 5 columns hidden: 40 %");
  wallX = 1040;
  assert.equal(area.areaCover(attacker, target), "half", "60 % hidden");
  wallX = 1020;
  assert.equal(area.areaCover(attacker, target), "threeQuarters", "80 % hidden");
  wallX = 500;
  assert.equal(area.areaCover(attacker, target), "none", "all hidden: line of sight decides, not this");
  const from = [];
  CONFIG.Canvas.polygonBackends.sight = { testCollision: (a, b) => { from.push(`${a.x},${a.y}`); return false; } };
  area.hiddenShare(attacker, target);
  assert.deepEqual([...new Set(from)], ["50,50"], "measured from the attacker's centre, like Foundry's shadows (owner's choice)");
  CONFIG.Canvas.polygonBackends.sight = Sight;

  wallX = 1020;
  const bow = { type: "attack", actionType: "rwak", actor: { items: [], flags: {} }, item: { system: { properties: new Set() } } };
  assert.deepEqual(sc.api.getCover({ attacker, target, activity: bow }), { bonus: 5, cover: "threeQuarters" }, "corners said Half, the area says Three-Quarters");
  wallX = 1070;
  assert.deepEqual(sc.api.getCover({ attacker, target, activity: bow }), { bonus: 2, cover: "half" }, "never lowered");
  wallX = 1020;
  const blast = { type: "attack", actionType: "rsak", actor: { items: [sniper], flags: {} }, item: { system: { properties: new Set() } } };
  assert.equal(sc.api.getCover({ attacker, target, activity: blast }).cover, "none", "Spell Sniper: Simple Cover took it away, stays away");
  corner = { bonus: 0, cover: "none" };
  assert.equal(sc.api.getCover({ attacker, target, activity: blast }).cover, "none", "Spell Sniper with no corner cover: area cover ignored too");
  assert.equal(sc.api.getCover({ attacker, target, activity: bow }).cover, "threeQuarters");
  corner = { bonus: null, cover: "total" };
  assert.deepEqual(sc.api.getCover({ attacker, target, activity: bow }), { bonus: 5, cover: "threeQuarters" }, "Simple Cover says total, a corner is in sight: three-quarters (live, 0.15.1)");
  assert.equal(sc.api.getCover({ attacker, target, activity: blast }).cover, "none", "...which Spell Sniper ignores");
  wallX = 500;
  assert.equal(sc.api.getCover({ attacker, target, activity: bow }).cover, "total", "fully hidden: total stays");
  wallX = 1020;
  corner = { bonus: 2, cover: "half" };
  game.settings.set(MODULE_ID, "coverByArea", false);
  assert.equal(sc.api.getCover({ attacker, target, activity: bow }).cover, "half", "switched off: Simple Cover's own result");
  game.settings.set(MODULE_ID, "coverByArea", true);

  game.modules.delete("simplecover5e");
  delete CONFIG.Canvas;
  delete globalThis.canvas;
});

await test("Partly visible tokens: a token shows when any part of its space is in sight", async () => {
  const pv = await import(pathToFileURL(path.resolve("scripts/automations/token-partly-visible.mjs")).href);
  let wallX = 1040;   // everything right of it is out of sight; the centre (1050) too
  // Foundry 13's Token#isVisible tests the centre itself, not through a wrapped
  // testVisibility (live, 0.15.0: 2 of 24 points in sight, still hidden).
  const centreOnly = (p) => p.x < wallX;
  class Token { get isVisible() { return centreOnly(this.center); } }
  globalThis.CONFIG.Token = { objectClass: class extends Token {} };
  globalThis.canvas = { grid: { size: 100 }, visibility: { testVisibility: (p) => p.x < wallX } };
  const savedUser = game.user;
  game.user = { isGM: false };
  const ctx = { enabled: () => game.settings.get(MODULE_ID, "tokenPartlyVisible") };
  assert.equal(pv.wrapVisibility(ctx), true);
  assert.equal(pv.wrapVisibility(ctx), false, "wrapped once");
  const token = Object.assign(new CONFIG.Token.objectClass(), { document: { x: 1000, y: 0, width: 1, height: 1 }, center: { x: 1050, y: 50 } });
  assert.equal(token.isVisible, true, "centre hidden, the left of its space in sight: shown");
  wallX = 1000;
  assert.equal(token.isVisible, false, "fully behind the wall: hidden");
  wallX = 1040;
  token.document.hidden = true;
  assert.equal(token.isVisible, false, "a hidden token stays hidden for players");
  token.document.hidden = false;
  game.settings.set(MODULE_ID, "tokenPartlyVisible", false);
  assert.equal(token.isVisible, false, "switched off: Foundry's own answer");
  game.settings.set(MODULE_ID, "tokenPartlyVisible", true);
  assert.equal(pv.spacePoints(token).length, 24);
  game.user = savedUser;
  delete CONFIG.Token;
  delete globalThis.canvas;
});

await test("Mirror Image: 3 duplicates on a cast; a hit rolls a d6 each, any 3+ turns it into a miss and takes one", async () => {
  const caster = makeActor({ name: "Maleth", feature: false });
  const spell = { identifier: "mirror-image", name: "Mirror Image", type: "spell", uuid: "Item.mi", img: "mi.webp", flags: {}, system: { level: 2 } };
  caster.items = [spell];
  const fx = () => [...caster.effects].find(e => e.flags[MODULE_ID]?.automation === "spellMirrorImage");
  // Every effect knows its parent, as Foundry's do.
  const create = caster.createEmbeddedDocuments.bind(caster);
  caster.createEmbeddedDocuments = async (type, list) => (await create(type, list)).map(e => Object.assign(e, { parent: caster, isOwner: true }));

  Hooks.callAll("dnd5e.postUseActivity", { item: spell, actor: caster, type: "utility" }, {}, {});
  await settle();
  assert.equal(fx().flags[MODULE_ID].duplicates, 3);
  assert.equal(fx().duration.seconds, 60, "dnd5e's minute, the only end moment");
  assert.match(fx().flags[HUD_ID].restrictions.note, /^3 duplicates left/);

  let faces = [];
  const rolled = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { rolled.push(this.formula); this.dice = [{ results: faces.map(result => ({ result })) }]; return this; }
    async toMessage(data) { chat.push(data); }
  };
  const token = { name: "Maleth", actor: caster, document: { uuid: "Scene.s.Token.maleth" } };
  const other = { name: "Guard", actor: makeActor({ name: "Guard", feature: false }), document: { uuid: "Scene.s.Token.guard" } };
  const goblin = makeActor({ name: "Goblin", feature: false });
  const attack = (attacker = goblin, targets = [token]) => {
    const workflow = {
      actor: attacker, token: { name: attacker.name }, attackRoll: { total: 18 }, activity: { type: "attack" },
      hitTargets: new Set(targets), hitTargetsEC: new Set(),
      hitDisplayData: Object.fromEntries(targets.map(t => [t.document.uuid, { isHit: true, hitClass: "success", hitSymbol: "fa-check", acIcons: [] }]))
    };
    return { workflow, done: Promise.all((hooks.get("midi-qol.hitsChecked") ?? []).map(fn => fn(workflow))) };
  };

  faces = [1, 2, 6];
  let { workflow, done } = attack(goblin, [token, other]);
  await done;
  assert.deepEqual(rolled, ["3d6"]);
  assert.deepEqual([...workflow.hitTargets], [other], "the duplicate takes it; the other target is still hit");
  assert.equal(workflow.hitDisplayData[token.document.uuid].isHit, false, "the card shows a miss");
  assert.equal(workflow.hitDisplayData[other.document.uuid].isHit, true);
  assert.equal(fx().flags[MODULE_ID].duplicates, 2);
  assert.match(fx().flags[HUD_ID].restrictions.note, /^2 duplicates left/);
  assert.match(chat.at(-1).flavor, /duplicate is hit instead/);

  faces = [1, 2];
  ({ workflow, done } = attack());
  await done;
  assert.deepEqual([...workflow.hitTargets], [token], "no 3+: the caster is hit");
  assert.equal(fx().flags[MODULE_ID].duplicates, 2, "and keeps both duplicates");
  assert.equal(rolled.at(-1), "2d6", "a d6 per duplicate left");

  rolled.length = 0;
  goblin.statuses = new Set(["blinded"]);
  ({ workflow, done } = attack());
  await done;
  goblin.statuses = new Set();
  const bat = makeActor({ name: "Bat", feature: false });
  bat.system.attributes.senses = { blindsight: 60 };
  ({ workflow, done } = attack(bat));
  await done;
  const seer = makeActor({ name: "Seer", feature: false });
  seer.system.attributes.senses = { ranges: { truesight: 30 } };
  ({ workflow, done } = attack(seer));
  await done;
  assert.equal(rolled.length, 0, "Blinded, Blindsight or Truesight: no roll, the hit stands");
  assert.deepEqual([...workflow.hitTargets], [token]);

  faces = [3, 1];
  await attack().done;
  faces = [4];
  await attack().done;
  assert.equal(fx(), undefined, "the last duplicate ends the spell");
  faces = [6];
  ({ workflow, done } = attack());
  await done;
  assert.deepEqual([...workflow.hitTargets], [token], "with none left every hit lands");

  Hooks.callAll("dnd5e.postUseActivity", { item: spell, actor: caster, type: "utility" }, {}, {});
  await settle();
  Hooks.callAll("dnd5e.postUseActivity", { item: spell, actor: caster, type: "utility" }, {}, {});
  await settle();
  assert.equal([...caster.effects].filter(e => e.flags[MODULE_ID]?.automation === "spellMirrorImage").length, 1, "a recast starts over, one effect");
  assert.equal(fx().flags[MODULE_ID].duplicates, 3);
  delete globalThis.Roll;
});

await test("Invisible: Advantage for an Invisible attacker, Disadvantage against an Invisible target, unless the other one sees it", async () => {
  const tracker = () => {
    const make = () => ({ by: [], add(source, label) { this.by.push(label); } });
    return { advantage: make(), disadvantage: make() };
  };
  const tokenFor = (actor, extra = {}) => ({ actor, document: { detectionModes: [], ...extra } });
  const attack = async (attacker, target) => {
    const workflow = { actor: attacker.actor, token: attacker, targets: new Set([target]), attackRollModifierTracker: tracker() };
    await Promise.all((hooks.get("midi-qol.preAttackRollConfig") ?? []).map(fn => fn(workflow)));
    return { adv: workflow.attackRollModifierTracker.advantage.by, dis: workflow.attackRollModifierTracker.disadvantage.by };
  };
  const quasit = makeActor({ name: "Quasit", feature: false });
  const pc = makeActor({ name: "Brombert", feature: false });
  quasit.statuses = new Set(["invisible"]);
  pc.statuses = new Set();
  const q = tokenFor(quasit), b = tokenFor(pc);

  assert.deepEqual(await attack(q, b), { adv: ["Attacker invisible"], dis: [] });
  assert.deepEqual(await attack(b, q), { adv: [], dis: ["Target invisible"] });
  pc.system.attributes.senses = { ranges: { truesight: 60 } };
  assert.deepEqual(await attack(q, b), { adv: [], dis: [] }, "Truesight (6.x shape): the target sees it");
  assert.deepEqual(await attack(b, q), { adv: [], dis: [] });
  pc.system.attributes.senses = { blindsight: 10 };
  globalThis.MidiQOL = { computeDistance: () => 30 };
  assert.deepEqual(await attack(b, q), { adv: [], dis: ["Target invisible"] }, "Blindsight 10 ft at 30 ft: out of range");
  globalThis.MidiQOL.computeDistance = () => 5;
  assert.deepEqual(await attack(b, q), { adv: [], dis: [] }, "Blindsight 10 ft at 5 ft");
  pc.system.attributes.senses = {};
  const seer = tokenFor(pc, { detectionModes: [{ id: "seeInvisibility", enabled: true, range: 0 }] });
  assert.deepEqual(await attack(seer, q), { adv: [], dis: [] }, "See Invisibility on the token");
  delete globalThis.MidiQOL;
  quasit.statuses = new Set();
  assert.deepEqual(await attack(q, b), { adv: [], dis: [] }, "nobody invisible: nothing, whatever the token vision says");
  game.settings.set(MODULE_ID, "invisibleAttacks", false);
  quasit.statuses = new Set(["invisible"]);
  assert.deepEqual(await attack(q, b), { adv: [], dis: [] }, "switched off");
  game.settings.set(MODULE_ID, "invisibleAttacks", true);
});

await test("Sneak Attack: the first qualifying hit of a turn adds the dice to the weapon's damage roll", async () => {
  const flags = {};
  const spy = makeActor({ name: "Orvex", feature: false });
  spy.getFlag = (scope, key) => flags[key];
  spy.setFlag = async (scope, key, value) => { flags[key] = value; };
  spy.getRollData = () => ({});
  spy.items = [{ identifier: "sneak-attack", name: "Sneak Attack (1/Turn)", flags: {},
    system: { description: { value: "<p>The spy deals an extra 7 (2d6) damage when it hits...</p>" }, activities: [] } }];
  const shortsword = { type: "weapon", name: "Shortsword", system: { properties: new Set(["fin", "lgt"]) } };
  const club = { type: "weapon", name: "Club", system: { properties: new Set(["lgt"]) } };
  const crossbow = { type: "weapon", name: "Hand Crossbow", system: { properties: new Set(["lgt"]) } };
  const tok = (id, actor, disposition, x) => ({ id, name: actor.name, actor, document: { disposition, x, y: 0, width: 1, height: 1 } });
  const ally = makeActor({ name: "Brombert", feature: false });
  ally.statuses = new Set();
  const foe = makeActor({ name: "Yuan-ti", feature: false });
  const me = tok("t1", spy, 1, 0), target = tok("t2", foe, -1, 1000), friend = tok("t3", ally, 1, 1100);
  globalThis.canvas = { grid: { size: 100 }, tokens: { placeables: [me, target, friend] } };
  globalThis.ui.notifications.info = () => {};
  const combatant = { id: "c0", actor: spy, tokenId: "t1", flags: {} };
  game.combat = { id: "fight", started: true, round: 1, turn: 0, combatants: { find: (fn) => [combatant].find(fn) } };

  const swing = async (item, { adv = false, dis = false, hit = true, type = "rwak" } = {}) => {
    const activity = { type: "attack", actionType: type, actor: spy, item };
    const workflow = { actor: spy, token: me, item, activity, hitTargets: new Set(hit ? [target] : []),
      attackRoll: { hasAdvantage: adv, hasDisadvantage: dis } };
    await Promise.all((hooks.get("midi-qol.AttackRollComplete") ?? []).map(fn => fn(workflow)));
    const config = { subject: activity, workflow, rolls: [{ base: true, parts: ["1d6", "@mod"], options: { type: "piercing" } }] };
    Hooks.callAll("dnd5e.preRollDamageV2", config, {}, {});
    return config.rolls[0].parts;
  };

  assert.deepEqual(await swing(club, { adv: true, type: "mwak" }), ["1d6", "@mod"], "a Club is neither Finesse nor Ranged");
  assert.deepEqual(await swing(shortsword, { hit: false, adv: true }), ["1d6", "@mod"], "a miss");
  friend.document.x = 3000;
  assert.deepEqual(await swing(shortsword, { type: "mwak" }), ["1d6", "@mod"], "no Advantage, no ally next to the target");
  assert.deepEqual(await swing(shortsword, { adv: true, type: "mwak" }), ["1d6", "@mod", "2d6"], "Advantage: the description's 2d6");
  assert.equal(flags.sneakAttackUsed, "fight:1:0");
  assert.deepEqual(await swing(crossbow, { adv: true }), ["1d6", "@mod"], "once per turn");

  game.combat.turn = 1;
  friend.document.x = 1100;
  assert.deepEqual(await swing(crossbow, { dis: true }), ["1d6", "@mod"], "ally next to the target, but Disadvantage");
  ally.statuses = new Set(["unconscious"]);
  assert.deepEqual(await swing(crossbow), ["1d6", "@mod"], "the ally is down");
  ally.statuses = new Set();
  assert.deepEqual(await swing(crossbow), ["1d6", "@mod", "2d6"], "on another creature's turn, ally within 5 ft: an Opportunity Attack can have it");

  game.combat.turn = 2;
  spy.items[0].flags = { "chris-premades": { info: { identifier: "sneakAttack" } } };
  const warns = [];
  globalThis.ui.notifications.warn = (m) => warns.push(m);
  assert.deepEqual(await swing(shortsword, { adv: true }), ["1d6", "@mod"], "CPR's own Sneak Attack is left to CPR");
  assert.equal(warns.length, 1);
  globalThis.ui.notifications.warn = () => {};
  spy.items[0].flags = {};

  // A Rogue: the scale value wins over anything the feature says.
  spy.getRollData = () => ({ scale: { rogue: { "sneak-attack": { formula: "3d6" } } } });
  assert.deepEqual(await swing(shortsword, { adv: true }), ["1d6", "@mod", "3d6"]);

  game.settings.set(MODULE_ID, "sneakAttack", false);
  game.combat.turn = 3;
  assert.deepEqual(await swing(shortsword, { adv: true }), ["1d6", "@mod"], "switched off");
  game.settings.set(MODULE_ID, "sneakAttack", true);
  delete game.combat;
  delete globalThis.canvas;
});

await test("Cunning Action: Hide rolls Stealth against DC 15, Invisible on a success, gone after the next attack roll", async () => {
  const orvex = makeActor({ name: "Orvex", feature: false });
  const notes = [];
  globalThis.ui.notifications.info = (m) => notes.push(m);
  let stealth = 17;
  orvex.rollSkill = async (config) => { assert.equal(config.skill, "ste"); return [{ total: stealth }]; };
  const cunning = { identifier: "cunning-action", name: "Cunning Action", type: "feat", img: "c.webp", uuid: "Item.cunning" };
  const use = async (name) => {
    await Promise.all((hooks.get("dnd5e.postUseActivity") ?? []).map(fn => fn({ actor: orvex, item: cunning, name, effects: [] })));
    await settle();
  };
  const hidden = () => [...orvex.effects].filter(e => e.flags?.[MODULE_ID]?.kind === "hidden");

  await use("Hide");
  assert.equal(hidden().length, 1);
  assert.equal(hidden()[0].name, "Hidden (Stealth 17)");
  assert.deepEqual(hidden()[0].statuses, ["invisible"], "the Invisible condition, which gives the attack Advantage");

  stealth = 12;
  await use("Hide");
  assert.equal(hidden().length, 1, "a failed second try leaves the first one standing");
  assert.ok(notes.some(n => /fails to hide \(Stealth 12 vs DC 15\)/.test(n)));

  await Promise.all((hooks.get("midi-qol.AttackRollComplete") ?? []).map(fn => fn({ actor: orvex, item: { type: "weapon" }, hitTargets: new Set() })));
  await settle();
  assert.equal(hidden().length, 0, "the attack roll ends it");

  // No activity name: the question asks, Dash/Disengage go to the shared effects.
  stealth = 20;
  dialogAnswer = "hide";
  await use("Cunning Action");
  assert.equal(hidden()[0]?.name, "Hidden (Stealth 20)");
  dialogAnswer = null;
  const spell = { type: "spell", system: { properties: new Set(["vocal", "somatic"]) } };
  await Promise.all((hooks.get("dnd5e.postUseActivity") ?? []).map(fn => fn({ actor: orvex, item: spell, name: "Cast", effects: [] })));
  await settle();
  assert.equal(hidden().length, 0, "a spell with a Verbal component ends it");
  globalThis.ui.notifications.info = () => {};
});

await test("Mirror Image on the map: one copy of the token per duplicate, a destroyed one fades out", async () => {
  const { showDuplicates } = await import(pathToFileURL(path.resolve("scripts/automations/spell-mirror-image.mjs")).href);
  const live = new Set();
  const chain = (names) => new Proxy({}, { get: (o, k) => k === "name" ? (n) => { names.push(n); return chain(names); } : () => chain(names) });
  globalThis.Sequence = class {
    constructor() { this.names = []; }
    effect() { return chain(this.names); }
    play() { for (const n of this.names) live.add(n); }
  };
  globalThis.Sequencer = { EffectManager: {
    getEffects: ({ name }) => live.has(name) ? [name] : [],
    endEffects: ({ name }) => live.delete(name)
  } };
  const token = { id: "lays" };
  showDuplicates(token, 3);
  assert.equal(live.size, 3);
  showDuplicates(token, 3);
  assert.equal(live.size, 3, "already playing: not played twice");
  showDuplicates(token, 2);
  assert.deepEqual([...live].sort(), ["ta-mirror-image-lays-0", "ta-mirror-image-lays-1"]);
  showDuplicates(token, 0);
  assert.equal(live.size, 0, "the end of the spell takes the rest");
  delete globalThis.Sequence;
  delete globalThis.Sequencer;
});

await test("Invisibility: the quasit's one-round stand-in lasts as long as the concentration, an attack ends both", async () => {
  // Live 2026-12-20: "Concentrating: Invisibility" 3600 s, "Invisibility" rounds 1 with
  // the concentration as origin, and Times Up took it away in round 2.
  const docs = new Map();
  globalThis.fromUuidSync = (uuid) => docs.get(uuid) ?? null;
  const notes = [];
  globalThis.ui.notifications.info = (m) => notes.push(m);
  const effects = new Map();
  const quasit = {
    name: "Quasit", uuid: "Scene.s.Token.t.Actor.q", isOwner: true,
    effects: { [Symbol.iterator]: () => effects.values(), has: (id) => effects.has(id) },
    async deleteEmbeddedDocuments(type, ids) {
      for (const id of ids) { const e = effects.get(id); effects.delete(id); docs.delete(e?.uuid); }
    }
  };
  const spell = { documentName: "Item", type: "spell", name: "Invisibility", identifier: "invisibility", uuid: quasit.uuid + ".Item.spell", actor: quasit };
  docs.set(spell.uuid, spell);
  const add = (data) => {
    const id = `fx${nextId++}`;
    const effect = { id, uuid: `${quasit.uuid}.ActiveEffect.${id}`, parent: quasit, flags: {}, ...data };
    effect._source = { duration: effect.duration };
    effect.update = async (changes) => { for (const [k, v] of Object.entries(changes)) setPath(effect, k, v); effect._source = { duration: effect.duration }; };
    const deps = [];
    effect.getDependents = () => deps.filter(d => effects.has(d.id));
    effect.addDependent = async (d) => { deps.push(d); };
    effects.set(id, effect); docs.set(effect.uuid, effect);
    Hooks.callAll("createActiveEffect", effect, {}, "gm");
    return effect;
  };
  const conc = add({ name: "Concentrating: Invisibility", statuses: new Set(["concentrating"]), origin: spell.uuid,
    duration: { seconds: 3600, startTime: 100, startRound: 1, startTurn: 0 } });
  const invis = add({ name: "Invisibility", statuses: new Set(["invisible"]), origin: conc.uuid,
    duration: { rounds: 1, turns: 0, startTime: 100, startRound: 1, startTurn: 0 } });
  await settle();
  assert.equal(invis.duration.seconds, 3600, "the concentration's hour, not one round");
  assert.equal(invis.duration.rounds, null);
  assert.ok(conc.getDependents().includes(invis), "tied to the concentration");

  // Cunning Action's Hidden (also Invisible) is not touched by any of this.
  const hidden = add({ name: "Hidden (Stealth 17)", statuses: new Set(["invisible"]), flags: { [MODULE_ID]: { automation: "rogueCunningAction" } },
    duration: { rounds: 1, turns: 0 } });
  await settle();
  assert.equal(hidden.duration.rounds, 1);
  effects.delete(hidden.id);

  // Casting Invisibility itself does not end it; its attack roll does, concentration too.
  await Promise.all((hooks.get("dnd5e.postUseActivity") ?? []).map(fn => fn({ actor: quasit, item: spell })));
  await settle();
  assert.ok(effects.has(invis.id));
  await Promise.all((hooks.get("midi-qol.AttackRollComplete") ?? []).map(fn => fn({ actor: quasit })));
  await settle();
  assert.ok(!effects.has(invis.id), "the attack roll ends it");
  assert.ok(!effects.has(conc.id), "and the concentration with it");
  assert.ok(notes.some(n => /Quasit attacks and is no longer invisible/.test(n)));
  delete globalThis.fromUuidSync;
  globalThis.ui.notifications.info = () => {};
});

await test("Quiet double deletes: an effect already gone or being deleted is not sent again", async () => {
  const { wrapDeletes } = await import(pathToFileURL(path.resolve("scripts/automations/quiet-double-deletes.mjs")).href);
  const sent = [];
  const effects = new Map([["a", {}], ["b", {}]]);
  const cls = { async deleteDocuments(ids, operation) {
    for (const id of ids) {
      if (!operation.parent.effects.has(id)) throw new Error(`ActiveEffect "${id}" does not exist!`);
    }
    sent.push([...ids]);
    await new Promise(r => setTimeout(r, 10));            // the round trip to the server
    ids.forEach(id => effects.delete(id));
    return ids;
  } };
  const before = CONFIG.ActiveEffect.documentClass;
  CONFIG.ActiveEffect.documentClass = cls;
  wrapDeletes({ enabled: () => true });
  wrapDeletes({ enabled: () => true });                    // once only
  const parent = { name: "Quasit", uuid: "Actor.q", effects };
  // Times Up deletes "a" and, while that is underway, dnd5e's rider cascade and Times Up
  // both delete "b"; afterwards something deletes "a" again.
  await Promise.all([
    cls.deleteDocuments(["a"], { parent }),
    cls.deleteDocuments(["b"], { parent }),
    cls.deleteDocuments(["b"], { parent })
  ]);
  assert.deepEqual(await cls.deleteDocuments(["a"], { parent }), []);
  assert.deepEqual(sent, [["a"], ["b"]], "each effect sent once, no error");
  CONFIG.ActiveEffect.documentClass = before;
});

await test("Puzzle board: rivals across, centre in the middle, a wrong piece empties it", async () => {
  const { applyMove } = await import(pathToFileURL(path.resolve("scripts/lib/puzzle-rules.mjs")).href);
  const rule = { centre: "x", rivals: [["a", "A"], ["b", "B"], ["c", "C"], ["d", "D"]] };
  const all = ["x", "a", "A", "b", "B", "c", "C", "d", "D"];
  const empty = { available: all, slots: Array(9).fill(null), solved: false, event: null };
  const run = (moves, state = empty) => moves.reduce((s, [piece, slot]) => applyMove(s, rule, { piece, slot }) ?? s, state);
  const kind = (moves) => run(moves).event.kind;

  assert.equal(kind([["a", 0], ["A", 8]]), "place", "straight across");
  assert.equal(kind([["a", 0], ["b", 8]]), "shock", "a stranger across");
  assert.equal(kind([["a", 0], ["A", 5]]), "shock", "the rival is elsewhere, the slot across is empty");
  assert.equal(kind([["a", 4]]), "shock", "only the centre piece in the middle");
  assert.equal(kind([["x", 0]]), "shock", "the centre piece only in the middle");
  assert.equal(kind([["a", 0], ["A", 8], ["a", 1]]), "shock", "moved away from its rival");
  assert.equal(kind([["a", 0], ["a", 1], ["A", 7]]), "place", "a piece moved leaves its old slot");
  const shocked = run([["a", 0], ["b", 8]]);
  assert.ok(shocked.slots.every(s => s === null));
  assert.deepEqual([shocked.event.seen[0], shocked.event.seen[8]], ["a", "b"]);
  assert.equal(applyMove(run([["a", 0]]), rule, { piece: "b", slot: 0 }), null, "slot taken");
  assert.equal(applyMove({ ...empty, available: ["a"] }, rule, { piece: "b", slot: 0 }), null, "not handed out");
  for (const bad of [-1, 9, 1.5, "0"]) assert.equal(applyMove(empty, rule, { piece: "a", slot: bad }), null);

  const done = run([["d", 3], ["a", 6], ["x", 4], ["A", 2], ["b", 0], ["B", 8], ["C", 1], ["c", 7], ["D", 5]]);
  assert.equal(done.solved, true);
  assert.equal(done.event.kind, "solved");
  assert.equal(applyMove(done, rule, { piece: "a", slot: null }), null, "nothing moves once solved");
});

await test("Puzzles: every piece has a picture and exactly one place in the rule", async () => {
  const { PUZZLES } = await import(pathToFileURL(path.resolve("scripts/lib/puzzles.mjs")).href);
  const { existsSync } = await import("node:fs");
  for (const [id, def] of Object.entries(PUZZLES)) {
    if (def.kind === "keys") continue;
    if (def.kind) {
      for (const src of [def.statue, def.water, ...def.pieces.map(p => p.img)].filter(Boolean)) {
        assert.ok(existsSync(src.replace(`modules/${MODULE_ID}/`, "")), src);
      }
      continue;
    }
    assert.equal(def.pieces.length, def.cols * def.rows, id);
    assert.deepEqual([def.rule.centre, ...def.rule.rivals.flat()].sort(), def.pieces.map(p => p.id).sort(), id);
    for (const src of [def.slab, ...def.pieces.map(p => p.img)]) {
      assert.ok(existsSync(src.replace(`modules/${MODULE_ID}/`, "")), src);
    }
  }
});

await test("Puzzle keys: only one workshop key has the outline of the six that belong", async () => {
  const { PUZZLES } = await import(pathToFileURL(path.resolve("scripts/lib/puzzles.mjs")).href);
  const { nicheKeys, shopKeys } = await import(pathToFileURL(path.resolve("scripts/lib/puzzle-rules.mjs")).href);
  const def = PUZZLES.unkhKeys;
  for (const p of def.pieces) assert.match(p.teeth, /^[0-3]{12}$/, p.id);
  const outline = (keys) => Array.from({ length: 12 }, (_, i) => Math.max(...keys.map(p => Number(p.teeth[i])))).join("");
  const matching = (teeth) => shopKeys(def).filter(p => p.teeth === teeth).map(p => p.id);
  const six = nicheKeys(def).filter(p => !p.stray);
  assert.equal(six.length, 6);
  assert.equal(nicheKeys(def).length, def.rule.rows);
  assert.equal(shopKeys(def).length, 50);
  assert.deepEqual(matching(outline(six)), [def.rule.right]);
  assert.deepEqual(matching(outline(nicheKeys(def))), ["shop34"], "the trap: the stray key left in");
  assert.equal(new Set(shopKeys(def).map(p => p.teeth)).size, 50, "no two workshop keys alike");
});

await test("Puzzle keys: stacking, ruling out, the keyhole, one warning and then the rays", async () => {
  const { PUZZLES } = await import(pathToFileURL(path.resolve("scripts/lib/puzzles.mjs")).href);
  const { applyKeyMove, freshKeys, keysFit, nicheKeys, reveal, showParts } = await import(pathToFileURL(path.resolve("scripts/lib/puzzle-rules.mjs")).href);
  const def = PUZZLES.unkhKeys;
  const go = (state, move) => applyKeyMove(state, def, move);
  const all = nicheKeys(def).filter(p => !p.inLock).map(p => p.id);
  const fresh = { ...freshKeys(def), solved: false, event: null };
  assert.equal(fresh.at.first, "lock", "one of the six is in the keyhole already");
  assert.equal(go(fresh, { piece: "first", slot: null }).at.first, "row6", "taken out: the spare row");
  const first = go(fresh, { turn: true });
  assert.deepEqual([first.event.kind, first.at.first, first.wrong], ["glow", "row6", 1]);
  const start = { ...fresh, found: all, at: { ...fresh.at, first: "row6" } };

  let s = go(start, { piece: "niche3", slot: "row0" });
  assert.equal(s.at.niche3, "row0");
  assert.equal(s.order.at(-1), "niche3", "on top");
  assert.equal(go(s, { piece: "niche3", slot: null }).at.niche3, "row2", "back to its own row");
  assert.equal(go(start, { piece: "niche2", flip: true }).flipped.niche2, false, "it started teeth up");
  for (const move of [{ slot: "lock" }, { flip: true }, { mark: true }]) {
    assert.equal(go(start, { piece: "shop27", ...move }), null, "the workshop is not found yet");
  }
  assert.equal(go(start, { turn: true }), null, "nothing to turn");
  for (const slot of ["row7", "shelf", "nowhere", 3]) assert.equal(go(start, { piece: "niche1", slot }), null, String(slot));

  s = go(start, { look: 4, user: "u1" });
  assert.deepEqual([s.looking, s.event], [{ u1: 4 }, null], "stepping up to a board is no event");
  for (const look of [5, -1, "1"]) assert.equal(go(start, { look, user: "u1" }), null, String(look));

  s = { ...start, workshop: true };
  assert.deepEqual(go(s, { piece: "shop2", mark: true }).out, ["shop2"]);
  assert.deepEqual(go(go(s, { piece: "shop2", mark: true }), { piece: "shop2", mark: true }).out, []);
  assert.equal(go(s, { piece: "niche5", mark: true }), null);
  s = go(s, { piece: "shop1", slot: "lock" });
  assert.equal(go(s, { piece: "shop27", slot: "lock" }), null, "one key at a time");
  s = go(s, { turn: true });
  assert.deepEqual([s.event.kind, s.wrong, s.at.shop1, s.out], ["glow", 1, "shelf", ["shop1"]]);
  s = go(go(s, { piece: "niche1", slot: "lock" }), { turn: true });
  assert.deepEqual([s.event.kind, s.at.niche1, s.out], ["shock", "row0", ["shop1"]]);
  assert.deepEqual([freshKeys(def, s).workshop, freshKeys(def, s).out], [true, []], "a reset leaves the workshop found");
  s = go(go(s, { piece: "shop27", slot: "lock" }), { turn: true });
  assert.deepEqual([s.event.kind, s.solved], ["solved", true]);
  assert.equal(go(s, { piece: "niche1", slot: "row3" }), null, "nothing moves once solved");

  assert.equal(keysFit(def, start), true);

  // The workshop alone: its keys can be turned and ruled out, but there is no keyhole yet.
  const parts = (state, chamber, workshop) => showParts(state, def, { chamber, workshop });
  s = parts(go({ ...start, workshop: true }, { piece: "shop5", slot: "lock" }), false, true);
  assert.deepEqual([s.chamber, s.workshop, s.at.shop5], [false, true, "shelf"]);
  assert.ok(go(s, { piece: "shop2", flip: true }) && go(s, { piece: "shop2", mark: true }));
  for (const move of [{ piece: "shop2", slot: "lock" }, { piece: "shop2", slot: "row0" }, { piece: "niche1", flip: true }, { turn: true }]) {
    assert.equal(go(s, move), null, JSON.stringify(move));
  }
  assert.equal(freshKeys(def, s).chamber, false, "a reset keeps what is on the board");
  assert.ok(go(parts(s, true, true), { piece: "shop2", slot: "lock" }));
  assert.equal(parts(s, false, true), null);
  assert.equal(parts(s, false, false), null);
  const { found, ...stored } = start;             // 0.25.1
  assert.equal(keysFit(def, stored), false);

  // The niches one by one.
  s = fresh;
  assert.equal(go(s, { piece: "niche1", slot: "row3" }), null, "nobody has looked there yet");
  s = go(reveal(s, def, ["niche1"], true), { piece: "niche1", slot: "row3" });
  assert.deepEqual([s.found, s.at.niche1], [["niche1"], "row3"]);
  assert.equal(reveal(s, def, ["niche1"], true), null);
  assert.deepEqual(freshKeys(def, s).found, ["niche1"], "a reset hides nothing");
  s = reveal(s, def, ["niche1"], false);
  assert.deepEqual([s.found, s.at.niche1], [[], "row0"]);

  // Turned over only where it lies alone; a key nobody can see yet does not count.
  s = go(start, { piece: "niche2", slot: "row0" });
  for (const piece of ["niche1", "niche2"]) assert.equal(go(s, { piece, flip: true }), null, "in a stack");
  assert.ok(go(go(s, { piece: "niche2", slot: "row1" }), { piece: "niche1", flip: true }));
  s = go(reveal(fresh, def, ["niche1"], true), { piece: "niche1", slot: "row1" });
  assert.ok(go(s, { piece: "niche1", flip: true }), "niche 2 is still hidden");
  const { out, ...before } = start;               // what 0.24.0 stored: ten keys, no `out`
  assert.equal(keysFit(def, before), false);
});

await test("Puzzle treasure: first come, first served, and the shared state names nobody", async () => {
  const { PUZZLES } = await import("../scripts/lib/puzzles.mjs");
  const { applyTreasureMove, freshTreasure, treasureView } = await import("../scripts/lib/puzzle-shrine-rules.mjs");
  const def = PUZZLES.nangnangTreasure;
  let state = { ...freshTreasure(), solved: false, event: null }, bags = {};
  const go = (id, what) => {
    const result = applyTreasureMove(state, def, { user: `user of ${id}`, who: { id, name: id }, ...what }, bags);
    if (result?.secret) bags = result.secret;
    if (result?.state) state = result.state;
    return result;
  };
  const take = (id, piece = "crown") => go(id, { piece, slot: "bag" });
  const isPublic = () => assert.ok(!/ann|bob|cat/.test(JSON.stringify(state)), JSON.stringify(state));

  go("ann", { door: true });
  assert.deepEqual([state.solved, state.event.kind], [false, "shut"], "nobody carries anything");
  state = { ...state, event: null };
  take("ann"); isPublic();
  assert.deepEqual([state.lit, state.event.kind], [true, "lit"]);
  assert.equal(take("ann"), null, "has it already");
  const { event } = state;
  take("ann", "coins"); isPublic();
  assert.deepEqual([state.gone, state.event], [["coins", "crown"], event], "more of it for the same one: no event");
  assert.equal(take("bob"), null, "somebody was faster");
  take("bob", "pearls"); isPublic();
  assert.deepEqual([state.lit, state.event.kind], [false, "dark"]);
  take("cat", "armor");
  assert.equal(state.event.kind, "dark");
  assert.deepEqual(treasureView(bags, { id: "user of ann" }), { ann: { name: "ann", user: "user of ann", pieces: ["crown", "coins"] } });
  assert.deepEqual(Object.keys(treasureView(bags, { id: "gm", isGM: true })), ["ann", "bob", "cat"]);
  go("ann", { door: true });
  assert.equal(state.solved, false);
  go("gm", { empty: "cat" });
  go("bob", { piece: "pearls", slot: null });
  assert.deepEqual(state.gone, ["coins", "crown"], "put back: there for everybody again");
  assert.equal(state.lit, true);
  go("bob", { door: true });
  assert.equal(state.solved, false, "not the one who carries");
  go("ann", { door: true });
  assert.equal(state.solved, true);
  assert.equal(go("ann", { door: true }), null, "open is open");
  take("bob", "pearls");
  assert.deepEqual([state.solved, state.lit, state.gone.length], [true, true, 3], "the rest can still be taken");
  assert.equal(applyTreasureMove({ ...state, solved: false }, def, { piece: "sword", slot: "bag", who: { id: "bob" } }, {}), null);

  go("gm", { keep: ["coins", "sword"] });
  assert.deepEqual([bags.ann.pieces, state.gone], [["coins"], ["coins"]], "the GM took the crown out of the shrine");
});

await test("Puzzle treasure: items get a low value, whatever they are called", async () => {
  const { treasureOf, worth, total, gold } = await import("../scripts/lib/puzzle-loot.mjs");
  const value = (name, system) => worth({ name, system }, { gp: { conversion: 1 }, sp: { conversion: 10 } });
  for (const [name, gp] of [["Lute", 35], ["Battleaxe +1", 110], ["+1 Battleaxe", 110], ["Battleaxe, +1", 110], ["Stone of Good Luck (Luckstone)", 90], ["Breastplate", 140]]) {
    assert.equal(value(name, { rarity: "rare", price: { value: 5000, denomination: "gp" } }), gp, name);
  }
  assert.equal(value("Rope", { price: { value: 1, denomination: "gp" } }), 1);
  assert.equal(value("Candles", { price: { value: 30, denomination: "sp" } }), 3);
  assert.equal(value("Plate Armor", { price: { value: 1500, denomination: "gp" } }), 140);
  const vorpal = value("Vorpal Sword", { rarity: "legendary", price: { value: 200000, denomination: "gp" } });
  assert.ok(vorpal >= 180 && vorpal <= 220, String(vorpal));
  assert.equal(value("Thing"), 5);
  assert.equal(value("constructor", {}), 5);

  const kept = globalThis.foundry.utils;
  globalThis.foundry.utils = { ...kept, randomID: () => "x1" };
  try {
    const source = { _id: "i1", name: "Lute", folder: "f", system: { price: { value: 999 } } };
    const item = { name: "Lute", img: "lute.webp", system: { quantity: 1 }, toObject: () => structuredClone(source) };
    const piece = treasureOf(item, "west");
    assert.deepEqual([piece.id, piece.corner, piece.value, piece.data.folder], ["x1", "west", 35, undefined]);
    assert.equal(source.system.price.value, 999, "the original stays as it is");
  } finally { globalThis.foundry.utils = kept; }
  assert.equal(gold(total([{ value: 35 }, { value: 1200 }, {}])), "1,235 gp");
});

await test("Puzzle rooms: every corner with treasure can be clicked, and its files are there", async () => {
  const { PUZZLES } = await import("../scripts/lib/puzzles.mjs");
  const { existsSync } = await import("node:fs");
  const def = PUZZLES.nangnangTreasure;
  const corners = Object.entries(def.rooms).filter(([, room]) => room.spots.some(s => s.opens === "treasure")).map(([id]) => id);
  assert.equal(corners.length, 7);
  assert.deepEqual([...new Set(def.pieces.map(p => p.corner))].sort(), [...corners].sort());
  const filesOf = (r) => [...Object.values(r.images), ...r.spots.map(s => s.closer).filter(Boolean), ...Object.values(r.scenes ?? {}).flatMap(filesOf)];
  const files = [def.bag, ...def.pieces.map(p => p.img), ...[def, PUZZLES.wongoMasks].flatMap(d => Object.values(d.rooms).flatMap(filesOf))];
  for (const file of files) assert.ok(existsSync(new URL(`../${file.replace(/^.*?assets/, "assets")}`, import.meta.url)), file);
});

await test("Puzzle masks: water, steam, the voice and the curse", async () => {
  const { PUZZLES } = await import("../scripts/lib/puzzles.mjs");
  const { applyMaskMove, freshMasks, LIMBS } = await import("../scripts/lib/puzzle-shrine-rules.mjs");
  const def = PUZZLES.wongoMasks;
  assert.deepEqual(def.pieces.map(p => p.limb).sort(), Object.keys(LIMBS).sort(), "every limb once");
  assert.equal(def.pieces.find(p => p.id === "vulture").limb, def.rule.right);
  const start = { ...freshMasks(def), solved: false, event: null };
  const go = (state, what, roll = 3) => applyMaskMove(state, def, { user: "ann", by: "Ann", ...what }, () => roll);
  const pour = (slot) => ({ piece: "water", slot });
  const who = { id: "Actor.lays", name: "Lays" };

  let s = go(start, { look: "lion", who });
  assert.deepEqual([s.last[who.id], s.event], [{ name: "Lays", mask: "lion" }, null], "no event: nobody else is told");
  assert.equal(go(s, { look: "lion", who }), null);
  assert.equal(go(s, { look: "ape", who }), null);
  s = go(s, { look: "zebra", who });
  assert.equal(s.last[who.id].mask, "zebra", "the last mask counts");
  assert.equal(go(s, { take: true }), null, "no cube yet");
  s = go(s, pour("rightHand"), 2);
  assert.deepEqual([s.event.kind, s.event.count, s.phase], ["steam", 2, "statue"]);
  s = go(go(s, pour("leftFoot"), 3), pour("rightFoot"), 3);
  assert.deepEqual([s.steam, s.event.count], [6, 1], "six at most");
  assert.equal(go(s, pour("leftFoot")).event.count, 0);
  s = go(s, pour("leftHand"));
  assert.deepEqual([s.phase, s.pourer, s.solved], ["cube", "ann", false]);
  assert.equal(go(s, pour("leftFoot")), null);
  assert.deepEqual([go(s, { take: true }).solved, go(s, { take: true }).cursed], [true, true]);
  const fought = go({ ...s, phase: "children" }, { take: true });
  assert.deepEqual([fought.solved, fought.cursed], [true, false], "no curse once the su-monsters came");
});

await test("Puzzle masks: the rooms, their inscriptions, and what can be done there", async () => {
  const { PUZZLES } = await import("../scripts/lib/puzzles.mjs");
  const { freshMasks, LIMBS, maskLooks, masksFit, maskSpot } = await import("../scripts/lib/puzzle-shrine-rules.mjs");
  const { confirmMask } = await import("../scripts/lib/puzzle-masks.mjs");
  const def = PUZZLES.wongoMasks;
  for (const { id } of def.pieces) {
    const { spots, scenes } = def.rooms[id];
    assert.deepEqual(scenes[spots[0].shows].move, { look: id }, "only looking through the eyes counts for the curse");
  }
  const { spots } = def.rooms.statue;
  assert.deepEqual(spots.filter(s => s.pour).map(s => s.pour).sort(), Object.keys(LIMBS).sort());
  const x = (id) => spots.find(s => s.id === id).at[0];
  assert.ok(x("leftHand") > 50 && x("rightHand") < 50 && x("leftFoot") > 50 && x("rightFoot") < 50, "left and right are the statue's own");

  const old = { last: {}, phase: "statue", steam: 0, pourer: null, cursed: false, inscription: true, solved: false };
  assert.ok(masksFit(def, old), "a state from before 0.35.0 still counts");
  assert.deepEqual(maskLooks(old, "lion"), ["base"]);
  const state = { ...freshMasks(def, { translated: ["lion"] }), solved: false };
  assert.deepEqual([maskLooks(state, "lion"), maskLooks(state, "boar")], [["base", "german"], ["base"]], "kept by a reset, one at a time");
  const can = (now) => spots.filter(s => maskSpot(now, s)).map(s => s.id);
  assert.deepEqual(can(state), ["rightHand", "leftHand", "rightFoot", "leftFoot"]);
  assert.deepEqual([can({ ...state, phase: "cube" }), maskLooks({ ...state, phase: "cube" }, "statue")], [["cube"], ["base", "cube"]]);
  assert.deepEqual([can({ ...state, phase: "children" }), can({ ...state, phase: "cube", solved: true })], [["cube"], []]);

  const kept = globalThis.foundry.applications;
  const asked = [];
  let answer = null;
  globalThis.foundry.applications = { api: { DialogV2: { confirm: async ({ content }) => { asked.push(content); return answer; } } } };
  try {
    assert.equal(await confirmMask({ look: "lion" }), true);
    assert.equal(asked.length, 0, "looking needs no question");
    assert.equal(await confirmMask({ piece: "water", slot: "leftHand" }), false, "closed without an answer");
    assert.match(asked[0], /left hand[\s\S]*on the right/);
    answer = true;
    assert.deepEqual([await confirmMask({ piece: "water", slot: "rightFoot" }), await confirmMask({ take: true })], [true, true]);
  } finally { globalThis.foundry.applications = kept; }
});

await test("Puzzle regions: a window for the one who moved the token, or whose token the GM moved", async () => {
  const { audience } = await import("../scripts/lib/puzzle-shrine-rules.mjs");
  const lays = { id: "Lays", active: true, character: { id: "a1" } };
  const pyroth = { id: "Pyroth", active: true, character: { id: "a2" } };
  const gm = { id: "GM", active: true, isGM: true };
  const users = [gm, pyroth, lays];
  const actor = (id, owner) => ({ id, testUserPermission: (user) => user === owner });
  const to = (mover, a, all = users) => audience({ mover, actor: a, users: all, self: gm }).id;
  assert.equal(to(pyroth, actor("a1", lays)), "Pyroth", "whoever moved it, whoever it is");
  assert.equal(to(gm, actor("a1", pyroth)), "Lays", "the character of a player comes first");
  assert.equal(to(gm, actor("a3", pyroth)), "Pyroth", "then an owner");
  assert.equal(to(gm, actor("npc")), "GM");
  assert.equal(to(gm, undefined), "GM", "a token without an actor");
  assert.equal(to(gm, actor("a1", lays), [gm, pyroth, { ...lays, active: false }]), "GM", "the player is not there");
  assert.equal(to(null), "GM", "from the hotbar");
});

await test("Puzzle window: its first drawing may not touch the window's position", async () => {
  const kept = globalThis.foundry.applications;
  globalThis.foundry.applications = { api: { ApplicationV2: class { setPosition() { throw new Error("not on the page yet"); } } } };
  try {
    const { definePuzzleWindow } = await import("../scripts/lib/puzzle-window.mjs");
    const window = new (definePuzzleWindow({}))();
    window.root = { isConnected: false };
    window.refit();
  } finally { globalThis.foundry.applications = kept; }
});

await test("Puzzle window: fits a 16:9 screen from the start, also after Foundry's own sizing", async () => {
  const kept = [globalThis.foundry.applications, globalThis.window];
  // A window with a header of 36 px and borders of 1 px around the content.
  class FakeApplication {
    position = { width: 1162, height: "auto", left: 0, top: 0 };
    setPosition(position) { Object.assign(this.position, position); }
  }
  globalThis.foundry.applications = { api: { ApplicationV2: FakeApplication } };
  globalThis.window = { innerWidth: 1920, innerHeight: 1080 };
  try {
    const { definePuzzleWindow } = await import("../scripts/lib/puzzle-window.mjs");
    const window = new (definePuzzleWindow({ read: () => ({}) }))();
    window.boardWidth = () => 1160;
    const { position } = window;
    const tall = () => (position.height === "auto" ? (parseFloat(frame.style.height) || 620) + 38 : position.height);
    const content = { isConnected: true, get clientWidth() { return position.width - 2; }, get clientHeight() { return tall() - 38; } };
    const frame = { style: {}, parentElement: content };
    window.root = { isConnected: true, style: {}, offsetHeight: 620, parentElement: frame };
    window.element = {
      get offsetWidth() { return position.width; }, get offsetHeight() { return tall(); },
      getBoundingClientRect: () => ({ left: position.left, top: position.top, right: position.left + position.width, bottom: position.top + tall() })
    };
    const whole = (width, height) => {
      assert.ok(parseFloat(frame.style.width) <= content.clientWidth && parseFloat(frame.style.height) <= content.clientHeight, "nothing cut off");
      assert.ok(position.left >= 0 && position.top >= 0 && position.left + position.width <= width && position.top + tall() <= height, "on the screen");
    };
    window.fit();
    whole(1920, 1080);
    const first = { ...position };
    assert.ok(first.width > 1700, "uses the screen");
    window.setPosition({ width: 1162, height: "auto" });     // Foundry's own, a moment later
    window.fit();
    assert.deepEqual(position, first);
    window.setPosition({ width: 700, height: 500 });         // the user draws it smaller
    window.fit();
    whole(1920, 1080);
    assert.deepEqual([position.width, position.height], [700, 500], "and keeps that size");
    window.refit();
    assert.equal(position.width, first.width, "until the board has another shape");
    window.setPosition({ left: 1500 });                      // moved, then the board grows
    window.root.offsetHeight = 500;
    window.fit();
    whole(1920, 1080);
    Object.assign(globalThis.window, { innerWidth: 1366, innerHeight: 768 });
    window.fit();
    whole(1366, 768);
  } finally { [globalThis.foundry.applications, globalThis.window] = kept; }
});

await test("General actions: which items count, Dash stacks within a turn, dnd5e 6 speeds", async () => {
  const { kindOf } = await import(pathToFileURL(path.resolve("scripts/automations/general-actions.mjs")).href);
  const act = (item, name, effects = []) => ({ item: { type: "feat", ...item }, name, effects });
  const actions = { identifier: "general-actions", name: "Actions" };
  assert.deepEqual(["Dash", "Disengage", "Dodge", "Hide", "Stabilize", "Help", "Other"].map(n => kindOf(act(actions, n))),
    ["dash", "disengage", "dodge", "hide", "stabilize", null, null]);
  assert.equal(kindOf(act({ name: "Dash" }, "Utility")), "dash", "an item named after the action");
  assert.equal(kindOf(act({ name: "Dash", flags: { "chris-premades": { info: {} } } }, "Dash")), null, "CPR's does it itself");
  assert.equal(kindOf(act({ name: "Dash" }, "Dash", [{ uuid: "Compendium.x" }])), null, "brings its own effect");
  assert.equal(kindOf(act({ name: "Hide", type: "spell" }, "Hide")), null);
  assert.equal(kindOf(act({ name: "Cunning Action" }, "Dash")), null, "left to its own automation");
  assert.deepEqual([kindOf(act({ name: "Nimble Escape" }, "Hide")), kindOf(act({ name: "Nimble Escape" }, "Use"))], ["hide", "ask"]);

  const rogue = makeActor({ name: "Rogue", feature: false });
  rogue.system.attributes.movement = { speeds: { walk: 30, fly: 0 } };
  const use = async (item, name) => { Hooks.callAll("dnd5e.postUseActivity", { ...act(item, name), actor: rogue }); await settle(); };
  const dashes = () => [...rogue.effects].filter(e => e.name === "Dash").map(e => e.changes.map(c => [c.key, c.value]));
  const once = [["system.attributes.movement.speeds.walk", "30"]];
  await use(actions, "Dash");
  await use(actions, "Dash");
  assert.deepEqual(dashes(), [once], "outside an encounter: replaced");
  const combat = makeCombat(rogue, makeActor({ name: "Ogre", feature: false }));
  game.combat = { ...combat, started: true };
  rogue.system.attributes.movement.speeds.walk = 60;   // what the first Dash made of it
  await use({ name: "Cunning Action" }, "Dash");
  assert.deepEqual(dashes(), [once, once], "action and Bonus Action: the Speed twice, not the dashed Speed");
  await turn(combat, [1, 0], [1, 1]);
  assert.equal(rogue.effects.size, 0, "both gone with the turn");
  game.combat = null;
});

await test("General actions: Stabilize rolls Medicine for a dying creature in reach; Dodge and Invisible without Midi QoL", async () => {
  const [brombert, therax, ogre] = ["Brombert", "Therax", "Ogre"].map(name => makeActor({ name, feature: false }));
  const scene = { id: "s1", grid: { type: 1, size: 100, distance: 5 } };
  const tok = (actor, x) => {
    actor.statuses = new Set();
    actor.update = async (changes) => { for (const [k, v] of Object.entries(changes)) setPath(actor, k, v); };
    byUuid.set(actor.uuid, actor);
    const token = { id: `t${actor.name}`, actor, document: { uuid: `Token.${actor.name}`, name: actor.name, actor, disposition: 1, x, y: 0, width: 1, height: 1, parent: scene } };
    actor.getActiveTokens = () => [token];
    return token;
  };
  const [B, T, O] = [tok(brombert, 0), tok(therax, 100), tok(ogre, 900)];
  const canvasBefore = globalThis.canvas;
  globalThis.canvas = { scene, tokens: { placeables: [B, T, O] } };
  const said = [];
  globalThis.ui.notifications.info = globalThis.ui.notifications.warn = (m) => said.push(m);
  const isGM = game.user.isGM;
  game.user.isGM = true;
  let total = 9, rolls = 0;
  brombert.rollSkill = async (config) => { rolls++; assert.deepEqual([config.skill, config.target], ["med", 10]); return [{ total }]; };
  const use = async () => {
    said.length = 0;
    Hooks.callAll("dnd5e.postUseActivity", { item: { type: "feat", identifier: "general-actions" }, name: "Stabilize", actor: brombert, effects: [] });
    await settle();
  };
  const stable = () => [...therax.effects].filter(e => e.flags[MODULE_ID]?.kind === "stable");

  game.user.targets = new Set([T]);
  await use();
  assert.deepEqual([rolls, said.length], [0, 1], "nobody is dying: no roll");
  therax.system.attributes.hp.value = 0;
  therax.system.attributes.death = { success: 1, failure: 2 };
  await use();
  assert.deepEqual([rolls, stable().length, therax.system.attributes.death.failure], [1, 0, 2], "9 is not enough");
  total = 10;
  game.user.targets = new Set([O]);
  await use();
  assert.equal(stable().length, 1, "a wrong target: the dying one next to it is meant");
  assert.deepEqual(stable()[0].statuses, ["stable"]);
  assert.deepEqual(therax.system.attributes.death, { success: 0, failure: 0 });
  therax.statuses = new Set(["stable"]);
  await use();
  assert.equal(rolls, 2, "stable already");

  Hooks.callAll("updateActor", therax, { system: { attributes: { death: { success: 0, failure: 0 } } } });
  await settle();
  assert.equal(stable().length, 1);
  Hooks.callAll("updateActor", therax, { system: { attributes: { death: { failure: 1 } } } });
  await settle();
  assert.equal(stable().length, 0, "damage at 0 HP ends it");

  // A player's client leaves the writing to the GM's.
  therax.statuses = new Set();
  game.user.isGM = false;
  const asked = [];
  game.users.activeGM = { async query(name, request) {
    asked.push(request.what); game.user.isGM = true;
    try { return await CONFIG.queries[name](request); } finally { game.user.isGM = false; }
  } };
  await use();
  assert.deepEqual([asked, stable().length], [["stabilize"], 1]);
  Hooks.callAll("updateActor", therax, { system: { attributes: { hp: { value: 4 } } } });
  await settle();
  assert.equal(stable().length, 0, "healed");
  delete game.users.activeGM;
  game.user.isGM = true;

  // Healer's Kit: no check, one use; the player may still roll.
  const kit = (uses, quantity = 1) => {
    const item = { id: "kit", type: "consumable", name: "Healer's Kit", system: { quantity, uses: { max: "10", autoDestroy: true, ...uses } },
      gone: false, async update(c) { for (const [k, v] of Object.entries(c)) setPath(item, k, v); }, async delete() { item.gone = true; } };
    return item;
  };
  const withKit = async (item, answer) => {
    for (const e of stable()) therax.effects.drop(e.id);
    therax.system.attributes.hp.value = 0;
    therax.statuses = new Set();
    brombert.items = [item];
    dialogAnswer = answer;
    rolls = 0;
    await use();
    await new Promise(r => setTimeout(r, 80));
    return [rolls, stable().length];
  };
  let box = kit({ spent: 3 });
  assert.deepEqual(await withKit(box, "kit"), [0, 1]);
  assert.equal(box.system.uses.spent, 4);
  assert.deepEqual(await withKit(box, null), [0, 0], "backed out");
  assert.deepEqual(await withKit(box, "check"), [1, 1]);
  assert.equal(box.system.uses.spent, 4, "the check costs no use");
  await withKit(box = kit({ spent: 9 }), "kit");
  assert.equal(box.gone, true, "the last use");
  await withKit(box = kit({ spent: 9 }, 2), "kit");
  assert.deepEqual([box.gone, box.system.quantity, box.system.uses.spent], [false, 1, 0], "the next kit of the stack");
  assert.deepEqual(await withKit(kit({ spent: 10 }), "kit"), [1, 1], "an empty kit is no choice");
  for (const e of stable()) therax.effects.drop(e.id);
  rolls = 0;
  box = kit({ spent: 5 });
  Hooks.callAll("dnd5e.postUseActivity", { item: box, type: "utility", name: "Stabilize", actor: brombert, effects: [] });
  await settle();
  assert.deepEqual([rolls, stable().length, box.system.uses.spent], [0, 1, 5], "the kit itself: dnd5e has spent the use");
  brombert.items = [];
  dialogAnswer = null;
  game.user.isGM = isGM;

  // Without Midi QoL: dnd5e's own roll configuration.
  const plain = () => {
    game.user.targets = new Set([O]);
    const config = { subject: { actor: brombert }, rolls: [] };
    Hooks.callAll("dnd5e.preRollAttackV2", config, {}, {});
    return [!!config.advantage, !!config.disadvantage];
  };
  assert.deepEqual(plain(), [false, false]);
  ogre.statuses = new Set(["dodging"]);
  assert.deepEqual(plain(), [false, true]);
  ogre.statuses = new Set(["dodging", "stunned"]);
  assert.deepEqual(plain(), [false, false], "no Dodge while Incapacitated");
  brombert.statuses = new Set(["invisible"]);
  assert.deepEqual(plain(), [true, false]);
  game.modules.set("midi-qol", { active: true });
  assert.deepEqual(plain(), [false, false], "Midi's hooks do it there");
  game.modules.delete("midi-qol");
  game.user.targets = new Set();
  globalThis.ui.notifications.info = globalThis.ui.notifications.warn = () => {};
  globalThis.canvas = canvasBefore;
});

await test("General actions: the item is offered once, takes the place of CPR's, and is kept up to date", async () => {
  const isGM = game.user.isGM;
  game.user.isGM = true;
  const canvasBefore = globalThis.canvas;
  globalThis.canvas = { tokens: { placeables: [] } };
  const made = [];
  const pc = (id, items = []) => ({ id, name: id, type: "character", hasPlayerOwner: true, items,
    async createEmbeddedDocuments(type, list) { made.push([id, list[0].name, list[0]._id]); return list; } });
  game.actors = [pc("a"), pc("b", [{ identifier: "general-actions" }]), pc("c")];
  game.packs = { get: () => ({
    getIndex: async () => [{ _id: "x", type: "feat", system: { identifier: "general-actions" } }],
    getDocument: async () => ({ uuid: "Compendium.x", name: "Actions", flags: { [MODULE_ID]: { medkit: true, version: "2" } }, toObject: () => ({ _id: "x", name: "Actions" }) })
  }) };
  const { default: automation } = await import(pathToFileURL(path.resolve("scripts/automations/general-actions.mjs")).href);
  globalThis.canvas.tokens.controlled = [];
  dialogAnswer = ["a"];
  await automation.api.give();
  assert.deepEqual(made, [["a", "Actions", undefined]], "only who was ticked and has none");

  // CPR's single items go, its own and hand-made ones stay; Clean up offers the same.
  const cpr = { "chris-premades": { info: {} } };
  const list = [
    { id: "i1", type: "feat", name: "Disengage", flags: cpr }, { id: "i2", type: "feat", name: "Dash", flags: cpr },
    { id: "i3", type: "feat", name: "Hide", flags: { [MODULE_ID]: { medkit: true }, ...cpr } },
    { id: "i4", type: "feat", name: "Generic Actions", flags: cpr }, { id: "i5", type: "spell", name: "Help", flags: cpr }
  ].map(i => ({ system: {}, identifier: i.name.toLowerCase().replace(" ", "-"), ...i }));
  const order = [];
  const balasar = { ...pc("d", list), effects: [], system: {},
    async createEmbeddedDocuments(type, data) { order.push("give"); list.push({ id: "new", type: "feat", system: {}, identifier: "general-actions", name: "Actions", flags: { [MODULE_ID]: { medkit: true, version: "2" } } }); return data; },
    async deleteEmbeddedDocuments(type, ids) { order.push(...ids); for (const id of ids) list.splice(list.findIndex(i => i.id === id), 1); } };
  const { findLeftovers } = await import(pathToFileURL(path.resolve("scripts/automations/character-cleanup.mjs")).href);
  const rows = findLeftovers(balasar).filter(f => f.kind === "Premade action");
  assert.deepEqual(rows.map(f => [f.name, f.checked]), [["Disengage", true], ["Dash", true], ["Generic Actions", false]]);
  await rows[0].apply();
  assert.deepEqual(order, ["give", "i1"], "ours first, then CPR's goes");
  game.actors = [balasar];
  dialogs.length = 0;
  dialogAnswer = ["d"];
  await automation.api.give();
  assert.match(dialogs[0].content, /Replaces the premade Dash\./);
  assert.deepEqual(order, ["give", "i1", "i2"], "has the item already: only the rest of CPR's goes");
  assert.deepEqual(list.map(i => i.name), ["Hide", "Generic Actions", "Help", "Actions"]);

  // The whole world: PCs, monsters, and what unlinked tokens have themselves.
  const creature = (id, items, extra = {}) => {
    const all = items.map(([iid, name, ours]) => ({ id: iid, name, type: "feat", system: {}, identifier: name.toLowerCase().replaceAll(" ", "-"),
      flags: ours ? {} : cpr }));
    const self = { id, name: id, type: "npc", hasPlayerOwner: false, items: all, log: [],
      async createEmbeddedDocuments() { self.log.push("give"); return [{}]; }, async deleteEmbeddedDocuments(type, ids) { self.log.push(...ids); }, ...extra };
    return self;
  };
  const goblin = creature("Goblin", [["g1", "Dash"], ["g2", "Scimitar", true]]);
  const clean = creature("Ogre", [["o1", "Help", true]]);
  const hero = creature("Balasar", [["b1", "Help"], ["b2", "Grapple"], ["b3", "Generic Actions"]], { type: "character", hasPlayerOwner: true });
  const token = (id) => {
    const doc = { id, name: "Goblin", actorId: "Goblin", actorLink: false, parent: { id: "s", name: "Cave" }, delta: { _source: { items: [{ _id: "t1" }] } } };
    doc.actor = creature(id, [["g1", "Dash"], ["t1", "Hide"]], { isToken: true, token: doc });
    return doc;
  };
  const tokens = [token("T1"), token("T2")];
  game.actors = [goblin, clean, hero];
  game.scenes = [{ tokens }];
  const { cprHolders } = await import(pathToFileURL(path.resolve("scripts/automations/general-actions.mjs")).href);
  assert.deepEqual(cprHolders().map(r => [r.name, r.where, r.actors.length, [...r.names]]), [
    ["Balasar", "", 1, ["Help", "Grapple", "Generic Actions"]], ["Goblin", "", 1, ["Dash"]], ["Goblin", "Cave", 2, ["Hide"]]]);
  dialogAnswer = null;
  await automation.api.replaceAll();
  assert.deepEqual([goblin.log, hero.log], [[], []], "cancelled: nothing happens");
  dialogAnswer = cprHolders().map(r => r.id);
  await automation.api.replaceAll();
  assert.deepEqual([goblin.log, clean.log, hero.log], [["give", "g1"], [], ["give", "b1", "b2", "b3"]]);
  assert.deepEqual(tokens.map(t => t.actor.log), [["give", "t1"], ["give", "t1"]], "not the actor's own Dash a second time");
  delete game.scenes;

  // A Dash that is not recognisably CPR's any more.
  const odd = creature("Lost Dash", [["d1", "Dash", true], ["d2", "Hide", true], ["d3", "Dodge", true], ["d4", "Help", true], ["d5", "Dash 2", true]]);
  odd.items[1].flags = { [MODULE_ID]: { medkit: true } };
  odd.items[2].system = { type: { value: "class" } };
  odd.items[3]._stats = { compendiumSource: "Compendium.chris-premades.CPRMisc2024.Item.x" };
  odd.items[4].name = "Dash";
  game.actors = [odd];
  assert.deepEqual([...cprHolders()[0].names], ["Dash", "Hide", "Help"], "the class's Dodge stays");
  dialogAnswer = [cprHolders()[0].id];
  await automation.api.replaceAll();
  assert.deepEqual(odd.log, ["give", "d1", "d2", "d4", "d5"]);
  // Beside an Actions item it is shown once at login, by itself.
  odd.log.length = 0;
  odd.items.push({ id: "act", type: "feat", name: "Actions", identifier: "general-actions", system: {}, flags: { [MODULE_ID]: { medkit: true, version: "2" } } });
  for (const fn of hooks.get("ready")) await fn();
  assert.deepEqual(odd.log, ["d1", "d2", "d4", "d5"]);
  dialogs.length = 0;
  for (const fn of hooks.get("ready")) await fn();
  assert.equal(dialogs.length, 0);

  // At login: an older copy is swapped, a current one and a stranger's are not.
  const holder = (id, version) => {
    const log = [];
    const items = [{ id: "old", type: "feat", name: "Actions", identifier: "general-actions", system: {}, flags: { [MODULE_ID]: { medkit: true, version } }, async delete() { log.push("delete"); } }];
    return { ...pc(id, items), log, async createEmbeddedDocuments() { log.push("create"); return [{}]; } };
  };
  game.actors = [holder("e", "1"), holder("f", "2"), pc("g")];
  dialogs.length = 0;
  for (const fn of hooks.get("ready")) await fn();
  assert.deepEqual([game.actors[0].log, game.actors[1].log], [["create", "delete"], []]);
  assert.equal(dialogs.length, 0, "asked before: not again");

  // A copy that lost the module's flags, and one with the right flag but the old actions.
  const bare = holder("h", "1");
  delete bare.items[0].flags[MODULE_ID];
  const stale = holder("i", "2");
  stale.items[0].system = { activities: { taActHelp: { _id: "taActHelp" } } };
  const broken = holder("j", "1");
  broken.createEmbeddedDocuments = async () => { throw new Error("no permission"); };
  game.actors = [bare, stale, broken, holder("k", "2")];
  const errors = [];
  globalThis.ui.notifications.error = (m) => errors.push(m);
  const logged = console.error;
  console.error = () => {};
  const { version, ...counts } = await automation.api.refresh();
  console.error = logged;
  assert.deepEqual([bare.log, stale.log, counts, version], [["create", "delete"], ["create", "delete"], { found: 4, updated: 2, failed: 1 }, "2"]);
  assert.match(errors[0], /1 could not be updated. j: no permission/);
  assert.equal(game.settings.get(MODULE_ID, "generalActionsOffered"), true);
  dialogAnswer = null;
  delete game.actors; delete game.packs;
  game.user.isGM = isGM;
  globalThis.canvas = canvasBefore;
});

await test("Replacements: the index never asks for a path under one that is indexed already", async () => {
  // Foundry's server turns the asked fields and the pack's own into one projection of 1s, so
  // "system.source" beside "system.source.rules" throws (live, dnd5e 6.0.6, 0.29.1).
  const project = (fields) => {
    const projection = {};
    for (const field of fields) {
      const keys = field.split(".");
      let node = projection;
      for (const key of keys.slice(0, -1)) {
        if (!(key in node)) node[key] = {};
        node = node[key];
      }
      if (!(keys.at(-1) in node)) node[keys.at(-1)] = 1;
    }
  };
  assert.throws(() => project(["system.source", "system.source.rules"]), /Cannot use 'in' operator to search for 'rules' in 1/);
  const packOf = (defaults, packageType, packageName, entries) => ({
    documentName: "Item", metadata: { packageType, packageName },
    async getIndex({ fields = [] } = {}) { project(new Set([...defaults, ...fields])); return entries; },
    getDocument: async (id) => ({ id, flags: {} })
  });
  const entry = (_id, identifier, rules) => ({ _id, name: _id, type: "feat", system: { identifier, source: { rules } } });
  const { replacementFor } = await import(pathToFileURL(path.resolve("scripts/lib/conflicts.mjs")).href);
  for (const defaults of [["system.container", "system.identifier"], ["system.container", "system.identifier", "system.source"]]) {
    const ours = packOf(defaults, "module", MODULE_ID, [entry("actions", "general-actions", "2024")]);
    const official = packOf(defaults, "system", "dnd5e", [entry("old", "wild-shape", "2014"), entry("new", "wild-shape", "2024")]);
    game.packs = new Map([[`${MODULE_ID}.ta-class-features`, ours], ["dnd5e.classes", official]]);
    game.packs[Symbol.iterator] = game.packs.values;
    assert.equal((await replacementFor({ type: "feat" }, "ta", "general-actions"))?.id, "actions");
    assert.equal((await replacementFor({ type: "feat" }, "dnd5e", "wild-shape"))?.id, "new", "2024 first");
  }
  delete game.packs;
});

await test("Action Surge: uses that every dnd5e version can work out, old copies repaired at login", async () => {
  // Only scale values the classes have in 5.3, 6.0 and 6.1 alike (live, 0.29.2: a warning on the sheet, 0 uses).
  const dir = "packs/_source/ta-class-features";
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".yml"))) {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    for (const [, ref] of text.matchAll(/@scale\.([\w.-]+)/g)) assert.ok(["monk.focus", "monk.die"].includes(ref), `${file}: @scale.${ref}`);
  }
  const uses = fs.readFileSync(path.join(dir, "action-surge.yml"), "utf8").match(/max: (1 \+ .*)/)[1];
  const at = (level) => new Function("floor", `return ${uses.replace("@classes.fighter.levels", level)}`)(Math.floor);
  assert.deepEqual([2, 16, 17, 20].map(at), [1, 1, 2, 2]);

  const fighter = (name, { max = "@scale.action-surge.uses", ours = true, scale = {} } = {}) => {
    const log = [];
    return { name, log, system: { scale },
      items: [{ id: "as", identifier: "action-surge", name: "Action Surge", flags: ours ? { [MODULE_ID]: { medkit: true } } : {}, _source: { system: { uses: { max } } } }],
      async updateEmbeddedDocuments(type, list) { log.push(...list); } };
  };
  const fixed = [{ _id: "as", "system.uses.max": uses }];
  const works = { "action-surge": { uses: { value: 1 } } };
  game.actors = [fighter("ours"), fighter("flags lost", { ours: false }), fighter("dnd5e 6.1's own", { ours: false, scale: works }),
    fighter("SRD 5.3", { max: "@scale.fighter.action-surge", ours: false })];
  const isGM = game.user.isGM;
  const { default: automation } = await import(pathToFileURL(path.resolve("scripts/automations/fighter-action-surge.mjs")).href);
  const listeners = {};
  automation.register({ on: (hook, fn) => { listeners[hook] = fn; } });
  game.user.isGM = false;
  await listeners.ready();
  assert.deepEqual(game.actors.map(a => a.log), [[], [], [], []], "a player repairs nothing");
  game.user.isGM = true;
  await listeners.ready();
  assert.deepEqual(game.actors.map(a => a.log), [fixed, fixed, [], []]);
  game.user.isGM = isGM;
  delete game.actors;
});

await test("Hex (Powerful): asks before the slot, one effect instead of six, 1d6 Necrotic on hits, moves with its ability", async () => {
  const savedUser = game.user, savedUuid = globalThis.fromUuid;
  game.user = { id: "gm", isGM: true, isActiveGM: true };
  CONFIG.DND5E.abilities = Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { label: k.toUpperCase() }]));
  const notes = [];
  globalThis.ui.notifications.warn = globalThis.ui.notifications.info = (m) => notes.push(m);
  const docs = new Map();
  globalThis.fromUuid = async (uuid) => docs.get(uuid) ?? null;
  const { stepOf, hoursOf } = await import(pathToFileURL(path.resolve("scripts/automations/warlock-hex.mjs")).href);

  const warlock = makeActor({ name: "Warlock", feature: false });
  const item = { id: "hex", type: "spell", name: "Hex (Powerful)", identifier: "great-old-one-hex", uuid: "Item.hex", img: "hex.webp",
    flags: {}, system: { level: 1 }, effects: [{ uuid: "Item.hex.ActiveEffect.str" }] };
  warlock.items = [item];
  docs.set(warlock.uuid, warlock); docs.set(item.uuid, item);
  const activity = (type, concentration, of = item) => ({ type, item: of, actor: warlock, duration: { concentration } });
  const place = { ...activity("utility", true), effects: [{ _id: "str" }, { _id: "dex" }] }, own = { ...place, effects: [] }, move = activity("utility", false);
  const tokenOf = (name) => {
    const actor = makeActor({ name, feature: false });
    const doc = { uuid: `Scene.s.Token.${name}`, name, actor };
    docs.set(doc.uuid, doc);
    return { name, actor, document: doc };
  };
  const goblin = tokenOf("Goblin"), ogre = tokenOf("Ogre"), bear = tokenOf("Bear"), wolf = tokenOf("Wolf");
  const curses = (t) => [...t.actor.effects].filter(e => e.flags?.[MODULE_ID]?.automation === "warlockHex");
  const hook = async (name, ...args) => { const out = []; for (const fn of hooks.get(name) ?? []) out.push(await fn(...args)); return out; };
  // Midi 14.6.9+ keeps its targets in a set of its own and reads it through `documents` (tokenDocumentSet.ts).
  class DocumentSet extends Set { get documents() { return [...this]; } }
  const midiApplied = [];
  const cast = async (act, targets, castLevel = 1, usage = {}, dialog = {}) => {
    const workflow = { actor: warlock, activity: act, item: act.item, targets: new Set(targets), castData: { castLevel } };
    const off = (await hook("midi-qol.preItemRollV2", { workflow, usage, dialog })).includes(false);
    if (off) return { workflow, off };
    workflow.targets = new DocumentSet(targets);
    workflow.effectTargets = new DocumentSet();                // Midi 14.6.15, effectsSelectTargets
    workflow.effectTargets = workflow.targets;
    workflow.effectTargets = new DocumentSet(workflow.effectTargets.documents);
    if (workflow.effectTargets.documents.length && act.effects?.length) midiApplied.push(...act.effects);
    await hook("midi-qol.RollComplete", workflow);
    return { workflow, off };
  };

  assert.equal(stepOf(place), "cast");
  assert.equal(stepOf(move), "move");
  assert.equal(stepOf(activity("damage", false)), null, "the item's damage button is left alone");
  assert.equal(stepOf(activity("utility", true, { ...item, identifier: "hex", flags: { "chris-premades": { info: {} } } })), null, "CPR's Hex is CPR's");
  assert.equal(stepOf(activity("utility", true, { ...item, flags: { "chris-premades": {} } })), "cast", "nobody else has Hex (Powerful): leftover flags do not switch it off");
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(hoursOf), [1, 4, 8, 8, 24, 24]);

  assert.equal((await cast(place, [])).off, true, "no target: called off");
  dialogAnswer = null;
  assert.equal((await cast(place, [goblin])).off, true, "question closed: called off before the slot");
  assert.equal((await cast(move, [goblin])).off, true, "nothing to move yet");

  const [conc] = await warlock.createEmbeddedDocuments("ActiveEffect", [{ name: "Concentrating: Hex", origin: item.uuid,
    flags: { dnd5e: { item: { id: "hex" } } }, duration: { seconds: 3600 } }]);
  conc.statuses = new Set(["concentrating"]);
  conc.uuid = "Actor.w.ActiveEffect.conc";
  dialogs.length = 0;
  dialogAnswer = "con";
  const { workflow } = await cast(place, [goblin], 3);
  assert.match(dialogs[0].content, /checks and saving throws/);
  assert.equal(workflow.effectTargets.size, 0);
  assert.deepEqual(midiApplied, [], "Midi's six effects stay off");
  assert.equal(curses(goblin)[0].flags.dnd5e.isTemporary, true, "an icon on the token on Foundry 13");
  assert.equal(curses(goblin).length, 1);
  const [hexed] = curses(goblin);
  assert.deepEqual(hexed.changes.map(c => [c.key, c.mode, c.value]), [
    ["system.abilities.con.check.roll.mode", 2, "-1"],
    ["system.abilities.con.save.roll.mode", 2, "-1"],
    ["system.attributes.concentration.roll.mode", 2, "-1"]
  ]);
  assert.equal(hexed.flags.dnd5e.dependentOn, conc.uuid, "ends with the concentration");
  assert.equal(hexed.duration, undefined, "and only with it");
  assert.equal(conc.duration.seconds, 8 * 3600, "level 3 slot");

  const damage = (attacker, hits, type = "attack", named = true) => {
    const wf = { actor: attacker, hitTargets: new Set(hits) };
    Hooks.callAll("midi-qol.AttackRollComplete", wf);
    const config = { subject: { type, actor: attacker, item: { type: "weapon", name: "Dagger" } }, ...(named ? { workflow: wf } : {}),
      rolls: [{ parts: ["1d4"], data: { mod: 3 }, options: { type: "piercing" } }] };
    Hooks.callAll("dnd5e.preRollDamageV2", config, {}, {});
    return config.rolls.slice(1).map(r => [r.parts.join("+"), r.options.type]);
  };
  assert.deepEqual(damage(warlock, [goblin]), [["1d6", "necrotic"]]);
  assert.deepEqual(damage(warlock, [goblin], "attack", false), [["1d6", "necrotic"]], "found without the workflow on the config");
  assert.deepEqual(damage(warlock, [ogre]), [], "not cursed");
  assert.deepEqual(damage(warlock, []), [], "a miss");
  assert.deepEqual(damage(warlock, [goblin], "save"), [], "no attack roll");
  assert.deepEqual(damage(makeActor({ name: "Ally", feature: false }), [goblin]), [], "somebody else's attack");

  goblin.actor.system.attributes.hp.value = 0;
  dialogs.length = 0;
  await cast(move, [ogre]);
  assert.equal(dialogs.length, 0, "the ability stays the one chosen at the cast");
  assert.equal(curses(goblin).length, 0);
  assert.equal(curses(ogre)[0].flags[MODULE_ID].ability, "con");
  assert.equal(conc.duration.seconds, 8 * 3600, "moving it does not reset the time");
  assert.deepEqual(damage(warlock, [ogre]), [["1d6", "necrotic"]]);

  // One button (this module's item): with the cursed creature down, casting it moves the curse for free.
  ogre.actor.system.attributes.hp.value = 0;
  const free = { usage: {}, dialog: {} };
  await cast(own, [bear], 1, free.usage, free.dialog);
  assert.equal(dialogs.length, 0, "no question");
  assert.deepEqual([free.usage.consume.spellSlot, free.usage.concentration.begin, free.dialog.configure], [false, false, false]);
  assert.equal(curses(ogre).length, 0);
  assert.equal(curses(bear)[0].flags[MODULE_ID].ability, "con");
  assert.equal(conc.duration.seconds, 8 * 3600, "the concentration runs on");
  // A cast whose effect cannot be created says so.
  const create = wolf.actor.createEmbeddedDocuments, errors = [], consoleError = console.error;
  globalThis.ui.notifications.error = (m) => errors.push(m);
  console.error = () => {};
  wolf.actor.createEmbeddedDocuments = async () => { throw new Error("no"); };
  dialogAnswer = "str";
  await cast(own, [wolf]);
  assert.match(errors[0], /no curse was placed/);
  wolf.actor.createEmbeddedDocuments = create;
  console.error = consoleError;
  globalThis.ui.notifications.error = () => {};
  dialogs.length = 0;
  // Midi's workflow ends with an error: no RollComplete, the curse comes anyway.
  const timer = globalThis.setTimeout, warn = console.warn;
  const waiting = [];
  globalThis.setTimeout = (fn, ms, ...rest) => (ms === 6000 ? waiting.push(fn) : timer(fn, ms, ...rest));
  console.warn = () => {};
  const stuck = { actor: warlock, activity: own, item, targets: new DocumentSet([wolf]) };
  await hook("midi-qol.preItemRollV2", { workflow: stuck, usage: {}, dialog: {} });
  await hook("dnd5e.postUseActivity", own, { workflow: stuck });
  const before = curses(wolf).length;
  for (const fn of waiting) await fn();
  globalThis.setTimeout = timer;
  console.warn = warn;
  assert.deepEqual([before, curses(wolf).length], [0, 1]);

  // On the map: a rune and a sound, only from entries Sequencer's database has.
  const { firstEntry, SOUNDS, RUNES } = await import(pathToFileURL(path.resolve("scripts/automations/warlock-hex.mjs")).href);
  const savedSequencer = globalThis.Sequencer;
  globalThis.Sequencer = { Database: { entryExists: (key) => key === "psfx.impacts.magicaleffects.necrotic" } };
  assert.equal(firstEntry(SOUNDS), "psfx.impacts.magicaleffects.necrotic", "the free PSFX has no enchantment rune");
  assert.equal(firstEntry(RUNES), null, "no JB2A: no rune");
  globalThis.Sequencer = savedSequencer;
  dialogs.length = 0;
  // While it still stands, casting is a new cast: asked, and paid for.
  const paid = {};
  dialogAnswer = "str";
  await cast(place, [wolf], 1, paid);
  assert.equal(dialogs.length, 1);
  assert.deepEqual(paid, {});
  assert.equal(curses(wolf)[0].flags[MODULE_ID].ability, "str");

  // Plain Hex: checks only, unless the warlock has Eldritch Hex. Foundry 14 keeps changes under system.
  const fields = CONFIG.ActiveEffect.documentClass.schema.fields;
  CONFIG.ActiveEffect.documentClass.schema.fields = { duration: { fields: { value: {}, units: {} } } };
  item.identifier = "hex";
  dialogAnswer = "wis";
  await cast(place, [goblin], 5);
  assert.deepEqual(curses(goblin)[0].system.changes, [{ key: "system.abilities.wis.check.roll.mode", type: "add", value: -1 }]);
  assert.deepEqual([conc.duration.value, conc.duration.units], [24 * 3600, "seconds"]);
  warlock.items.push({ identifier: "eldritch-hex", name: "Eldritch Hex" });
  await cast(place, [goblin]);
  assert.equal(curses(goblin).length, 1, "a recast replaces its own curse");
  assert.equal(curses(goblin)[0].system.changes.length, 2);
  CONFIG.ActiveEffect.documentClass.schema.fields = fields;
  delete CONFIG.DND5E.abilities;
  game.user = savedUser;
  globalThis.fromUuid = savedUuid;
  globalThis.ui.notifications.warn = globalThis.ui.notifications.info = () => {};
});

await test("Medkit: registers itself with CPR 2, and offers Hex (Powerful)", async () => {
  const { registerWithMedkit } = await import(pathToFileURL(path.resolve("scripts/lib/medkit.mjs")).href);
  const calls = [];
  const cat = (sources) => ({ api: { registerSourceName: (id) => calls.push(["name", id]), registerAutomationModule: async (id) => { calls.push(["module", id]); } },
    lib: { constants: { automations: { sources: new Set(sources) } } } });
  assert.equal(registerWithMedkit(undefined), false, "no CPR 2: nothing happens");
  assert.equal(registerWithMedkit(cat([`${MODULE_ID}.ta-class-features`])), false, "added by hand: left as it is");
  assert.deepEqual(calls, []);
  assert.equal(registerWithMedkit(cat([])), true);
  assert.deepEqual(calls, [["name", MODULE_ID], ["module", MODULE_ID]]);
  const text = fs.readFileSync("packs/_source/ta-class-features/hex-powerful.yml", "utf8");
  assert.match(text, /^  identifier: great-old-one-hex$/m);
  assert.equal(text.match(/^ {6}_id: /gm).length, 1, "one activity: casting it opens no list to choose from");
  const { premade } = await import(pathToFileURL(path.resolve("scripts/lib/conflicts.mjs")).href);
  assert.equal(premade({ flags: { cat: { automation: { source: MODULE_ID } }, [MODULE_ID]: { medkit: true } } }), false, "applied by the Medkit it is still ours");
});

await test("Six own items: one activity each, found by their automation, no field dnd5e 5.3 does not know", async () => {
  const items = { hex: "warlockHex", invisibility: "spellInvisibility", "symbiotic-entity": "symbioticEntity",
    "fungal-infestation": "fungalInfestation", "wild-companion": "wildCompanion", "deflect-attacks": "monkDeflectAttacks" };
  const { default: automations } = await import(pathToFileURL(path.resolve("scripts/automations/index.mjs")).href);
  for (const [identifier, automation] of Object.entries(items)) {
    const text = fs.readFileSync(`packs/_source/ta-class-features/${identifier}.yml`, "utf8");
    assert.match(text, new RegExp(`^  identifier: ${identifier}$`, "m"));
    assert.equal(text.match(/^ {6}_id: \S{16}$/gm)?.length, 1, `${identifier}: one activity`);
    assert.match(text, new RegExp(`^    automation: ${automation}$`, "m"));
    assert.ok(automations.some(a => a.id === automation), automation);
    assert.doesNotMatch(text, /type: usage/, "6.1's scale value");
  }
});

await test("Reducing damage: before Resistance, temporary hit points, several types", async () => {
  const { damageIn, reduceDamage } = await import(pathToFileURL(path.resolve("scripts/lib/reduce-damage.mjs")).href);
  const entry = (list) => ({
    damageDetail: list.map(([type, raw, multiplier = 1]) => ({ type, value: Math.trunc(raw * multiplier), active: { multiplier } })),
    rawDamageDetail: list.map(([type, raw]) => ({ type, value: raw })), details: []
  });
  const hp = { value: 30, max: 40, temp: 0, damage: 10 };
  let d = entry([["slashing", 15, 0.5]]);
  assert.equal(damageIn(d), 7);
  assert.equal(reduceDamage(d, 10, hp, "why"), 0);
  assert.deepEqual([d.hpDamage, d.newHP, d.totalDamage, d.details], [2, 28, 2, ["why"]], "(15 - 10) / 2");
  d = entry([["slashing", 6], ["fire", 9]]);
  reduceDamage(d, 10, { ...hp, temp: 3 });
  assert.deepEqual([d.hpDamage, d.tempDamage, d.newTempHP, d.newHP], [2, 3, 0, 28], "total damage, temporary hit points first");
  d = entry([["piercing", 6], ["poison", 9, 0]]);
  assert.equal(reduceDamage(d, 10, hp), 4, "immune: nothing to reduce there");
  assert.deepEqual([damageIn(d), d.hpDamage, d.newHP], [0, 0, 30]);
});

await test("Own Deflect Attacks: asked before the damage is applied, reduced, redirect only at 0", async () => {
  const { onDamage } = await import(pathToFileURL(path.resolve("scripts/automations/monk-deflect-attacks.mjs")).href);
  const monk = makeMercyMonk({ spent: 0 });
  monk.system.abilities = { dex: { mod: 4 }, wis: { mod: 3 } };
  monk.system.attributes = { ...monk.system.attributes, prof: 3, hp: { value: 30, max: 30, temp: 0, damage: 0 } };
  monk.classes = { monk: { system: { levels: 7 } } };
  monk.getRollData = () => ({ scale: { monk: { die: { faces: 8 } } } });
  monk.testUserPermission = () => true;
  let uses = 0;
  let allowed = true;
  const deflect = { id: "deflect", identifier: "deflect-attacks", name: "Deflect Attacks", uuid: "Item.own", flags: { [MODULE_ID]: { medkit: true, automation: "monkDeflectAttacks" } },
    system: { activities: [{ type: "utility", use: async () => { uses++; return allowed ? {} : undefined; } }] } };
  monk.items.push(deflect);
  const byId = monk.items.get;
  monk.items.get = (id) => id === "deflect" ? deflect : byId?.call(monk.items, id);
  const ogre = makeActor({ name: "Ogre", feature: false });
  ogre.rollSavingThrow = async () => [{ total: 20 }];
  const tokens = new Collection([
    ["tm", { id: "tm", uuid: "Token.tm", name: "Artimus", actor: monk, x: 0, y: 0, width: 1, height: 1 }],
    ["to", { id: "to", uuid: "Token.to", name: "Ogre", actor: ogre, x: 100, y: 0, width: 2, height: 2 }]
  ]);
  const scene = { tokens, grid: { type: 1, size: 100, sizeX: 100, sizeY: 100, measurePath: () => ({ distance: 5 }) } };
  for (const t of tokens) t.parent = scene;
  const savedUuid = globalThis.fromUuid;
  const savedRoll = globalThis.Roll;
  const rolls = [];
  globalThis.fromUuid = async () => monk;
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 15; return this; } async toMessage() { rolls.push(this.formula); } };
  CONFIG.Dice = { DamageRoll: globalThis.Roll };
  game.user.isGM = true;
  game.messages = { contents: [] };
  const attack = (value, type = "slashing", more = {}) => {
    const workflow = { activity: { type: "attack", attack: { type: { value: "melee" } } }, hitTargets: new Set([tokens.get("tm")]), damageRolls: [{ options: { type } }] };
    const ditem = { isHit: true, damageDetail: [{ type, value, active: { multiplier: 1 } }], rawDamageDetail: [{ type, value }], details: [], hpDamage: value, ...more };
    return { workflow, ditem };
  };
  const run = async (data) => { dialogs.length = 0; await onDamage(tokens.get("tm"), data); return data.ditem.hpDamage; };

  confirmAnswer = true;
  let hit = attack(20);
  assert.equal(await run(hit), 5, "20 - 15");
  assert.match(dialogs[0].content, /20.*1d10 \+ 4 \+ 7/s);
  assert.deepEqual([uses, rolls], [1, ["1d10 + 4 + 7"]]);
  dialogs.length = 0;
  dialogAnswer = "to";
  Hooks.callAll("midi-qol.RollComplete", hit.workflow);
  await settle();
  assert.equal(dialogs.length, 0, "5 got through: no redirect");

  hit = attack(12);
  assert.equal(await run(hit), 0);
  await run({ workflow: hit.workflow, ditem: attack(3).ditem });
  assert.equal(dialogs.length, 0, "the second part of one attack asks nothing");
  Hooks.callAll("midi-qol.RollComplete", hit.workflow);
  await new Promise(r => setTimeout(r, 150));
  assert.equal(dialogs.length, 1, "at 0: the redirect, without looking for a chat card");
  assert.equal(itemOf(monk, "monks-focus").system.uses.spent, 1);

  uses = 0;
  assert.equal(await run(attack(12, "fire")), 12, "fire alone cannot be deflected");
  assert.equal(await run(attack(12, "slashing", { isHit: false })), 12, "Graze on a miss is no hit");
  assert.equal(dialogs.length, 0);
  confirmAnswer = false;
  assert.equal(await run(attack(12)), 12, "declined");
  assert.equal(uses, 0);
  confirmAnswer = true;
  allowed = false;
  assert.equal(await run(attack(12)), 12, "the use was blocked: nothing reduced");
  monk.items.push({ identifier: "deflect-energy", name: "Deflect Energy" });
  allowed = true;
  assert.equal(await run(attack(12, "fire")), 0, "Deflect Energy: any type");
  globalThis.MidiQOL = { ...(globalThis.MidiQOL ?? {}), hasUsedReaction: () => true };
  assert.equal(await run(attack(12)), 12, "reaction already used");
  assert.equal(dialogs.length, 0);
  delete globalThis.MidiQOL.hasUsedReaction;

  const list = [{ uuid: "a", item: deflect }, { uuid: "b", item: { identifier: "shield" } }];
  Hooks.callAll("midi-qol.ReactionFilter", list, {}, "", []);
  assert.deepEqual(list.map(a => a.uuid), ["b"], "Midi does not ask a second time");
  globalThis.fromUuid = savedUuid;
  globalThis.Roll = savedRoll;
  game.user.isGM = false;
});

await test("Own Wild Companion: one activity, Wild Shape or the lowest slot, asked only with both", async () => {
  const { settlePrice } = await import(pathToFileURL(path.resolve("scripts/automations/wild-companion.mjs")).href);
  const warned = [];
  globalThis.ui.notifications.warn = (text) => warned.push(text);
  const savedI18n = game.i18n;
  game.i18n = { format: (key) => key };
  const make = (uses, spells, ours = true) => {
    const wildShape = { id: "ws", identifier: "wild-shape", system: { uses: { value: uses } } };
    const items = [wildShape];
    items.has = (id) => id === "ws";
    return { type: "summon", actor: { items, system: { spells } }, consumption: { targets: [{ type: "itemUses", target: "feat:wild-shape", value: "1" }] },
      item: { identifier: "wild-companion", name: "Wild Companion", flags: ours ? { [MODULE_ID]: { medkit: true } } : {} } };
  };
  const target = (a) => [a.consumption.targets[0].type, a.consumption.targets[0].target];
  const slots = { spell1: { value: 0 }, spell2: { value: 1 }, spell3: { value: 2 } };

  let a = make(2, { spell1: { value: 0 } }); let dialog = {};
  settlePrice(a, {}, dialog);
  assert.deepEqual([dialog.configure, dialog.applicationClass, ...target(a)], [false, undefined, "itemUses", "ws"], "only Wild Shape");
  a = make(0, slots); dialog = {};
  settlePrice(a, {}, dialog);
  assert.deepEqual([dialog.configure, ...target(a)], [false, "spellSlots", "2"], "only slots: the lowest");
  assert.equal(settlePrice(make(0, {}), {}, {}), false);
  assert.equal(warned.length, 1);

  dialogs.length = 0;
  a = make(1, slots); dialog = {};
  settlePrice(a, {}, dialog);
  assert.equal(dialog.configure, true);
  dialogAnswer = "slot";
  await dialog.applicationClass.create(a);
  assert.deepEqual(target(a), ["spellSlots", "2"]);
  assert.equal(dialogs.length, 1);
  a = make(1, slots);
  dialogAnswer = "wildShape";
  await dialog.applicationClass.create(a);
  assert.equal(target(a)[0], "itemUses");
  dialogAnswer = null;
  await assert.rejects(dialog.applicationClass.create(a), "closed: dnd5e calls the use off");

  dialog = {};
  settlePrice(make(1, slots, false), {}, dialog);
  assert.deepEqual(dialog, {}, "dnd5e's own item keeps its two activities");
  settlePrice(make(1, slots), { consume: false }, dialog);
  assert.deepEqual(dialog, {}, "nothing is paid: nothing is asked");
  game.i18n = savedI18n;
  globalThis.ui.notifications.warn = () => {};
});

await test("Clean up: Hex and Deflect Attacks of a premade are swapped, Hex Warrior is not Hex, our Spores items stay", async () => {
  const { conflictOf } = await import(pathToFileURL(path.resolve("scripts/lib/conflicts.mjs")).href);
  const { findLeftovers } = await import(pathToFileURL(path.resolve("scripts/automations/character-cleanup.mjs")).href);
  const cpr = (name) => ({ name, type: "feat", flags: { "chris-premades": { info: { identifier: "x" } } }, system: {} });
  assert.equal(conflictOf(cpr("Hex"))?.from, "ta");
  assert.equal(conflictOf(cpr("Deflect Attacks"))?.from, "ta");
  assert.equal(conflictOf(cpr("Hex Warrior")), null);
  const own = { id: "o", name: "Fungal Infestation", identifier: "fungal-infestation", type: "feat", flags: { [MODULE_ID]: { medkit: true } }, system: { source: { rules: "2014" } } };
  assert.equal(JSON.stringify(findLeftovers({ items: [own], effects: [], system: {} }) ?? []).includes("Fungal"), false);
});

await test("Medkit: our items count as applied, dnd5e's Wild Shape and Wild Companion are not offered CPR's", async () => {
  const { medkitNote, noteNewItem, noteExistingItems } = await import(pathToFileURL(path.resolve("scripts/lib/medkit.mjs")).href);
  const { premade } = await import(pathToFileURL(path.resolve("scripts/lib/conflicts.mjs")).href);
  const pack = `${MODULE_ID}.ta-class-features`;
  const savedModules = game.modules;
  const savedUser = game.user;
  const savedActors = game.actors;
  const own = { id: "a", name: "Actions", flags: { [MODULE_ID]: { medkit: true } }, system: {} };
  const shape = { id: "s", name: "Wild Shape", flags: {}, system: { identifier: "wild-shape", activities: [{ type: "transform" }] } };
  const cprShape = { ...shape, flags: { "chris-premades": { info: { source: "chris-premades", identifier: "wildShape" } } } };
  const other = { id: "o", name: "Lucky", flags: {}, system: {} };
  game.modules = new Map([[MODULE_ID, {}]]);
  assert.equal(medkitNote(own), null, "no CPR: nothing is written");

  game.modules.set("chris-premades", { active: true });
  // As CPR 1.5.51's ActorMedkit.readyData decides "available": no source, or one with a dot that is not up to date.
  const noted = (item) => ({ ...item, flags: { ...item.flags, ...medkitNote(item) } });
  assert.equal(noted(own).flags["chris-premades"].info.source, pack);
  assert.equal(premade(noted(own)), false);
  assert.equal(noted(shape).flags["chris-premades"].info.source.includes("."), false);
  assert.equal(premade(noted(shape)), false, "still dnd5e's own to Clean up");
  assert.equal(medkitNote(noted(shape)), null, "once");
  assert.equal(medkitNote(cprShape), null, "applied by the GM: left as it is");
  assert.equal(medkitNote(other), null);
  assert.equal(medkitNote({ ...shape, system: { identifier: "wild-shape", activities: [] } }), null);

  const sent = [];
  game.user = { isActiveGM: true };
  game.actors = [{ name: "Xaloc", items: [own, shape, other], updateEmbeddedDocuments: async (type, list) => sent.push(...list) }];
  assert.equal(await noteExistingItems(), 2);
  assert.deepEqual(sent.map(u => u._id), ["a", "s"]);
  let written = null;
  const fresh = { ...own, updateSource: (data) => { written = data; } };
  noteNewItem({ ...fresh, parent: null });
  assert.equal(written, null, "not in the sidebar or a compendium");
  noteNewItem({ ...fresh, parent: { documentName: "Actor" } });
  assert.equal(written.flags["chris-premades"].info.source, pack);

  game.modules.set("cat", { active: true });
  assert.deepEqual(medkitNote(own), { cat: { automation: { source: MODULE_ID } } });
  assert.deepEqual(medkitNote(shape), { cat: { ignoreItem: true } });
  assert.equal(medkitNote({ ...shape, flags: { cat: { ignoreItem: false } } }), null, "the GM's own choice stays");
  game.modules = savedModules; game.user = savedUser; game.actors = savedActors;
});

await test("Own items: everything with a version of ours is listed and rewritten in place, nothing else", async () => {
  const { ownVersions, swapsFor, swapItem, swappedData } = await import(pathToFileURL(path.resolve("scripts/lib/own-items.mjs")).href);
  const { default: automation } = await import(pathToFileURL(path.resolve("scripts/automations/own-items.mjs")).href);
  const docs = new Map();
  const add = (identifier, name, type = "feat", rules = "2024") => docs.set(identifier, { _id: `p-${identifier}`, name, type, img: "ours.webp",
    system: { identifier, source: { rules }, description: { value: "ours" }, uses: { spent: 0, max: "" }, activities: { one: { type: "utility" } } },
    effects: [{ _id: "e1", name: "own effect" }], flags: { [MODULE_ID]: { medkit: true }, cat: { automation: { version: "1" } } } });
  add("hex", "Hex", "spell"); add("great-old-one-hex", "Hex (Powerful)", "spell"); add("agonizing-blast", "Agonizing Blast"); add("monks-focus", "Monk's Focus");
  add("deflect-attacks", "Deflect Attacks"); add("symbiotic-entity", "Symbiotic Entity", "feat", "2014"); add("dash", "Dash"); add("invisibility", "Invisibility", "spell");
  game.packs = new Map([[`${MODULE_ID}.ta-class-features`, { getIndex: async () => [...docs.values()],
    getDocument: async (id) => { const d = [...docs.values()].find(x => x._id === id); return { name: d.name, toObject: () => structuredClone(d) }; } }]]);

  const CPR = { "chris-premades": { info: { source: "chris-premades", identifier: "x" } } };
  const calls = [];
  const item = (id, name, type, { identifier, rules = "2024", flags = {}, system = {}, effects = [] } = {}) => {
    const data = { _id: id, name, type, img: "mine.webp", flags, effects, sort: 7, folder: null, _stats: { compendiumSource: `src.${id}` },
      system: { identifier, source: { rules }, description: { value: "mine" }, uses: { spent: 1, max: "" }, activities: {}, ...system } };
    return { ...data, id, identifier, toObject: () => structuredClone(data),
      deleteEmbeddedDocuments: async (t, ids) => calls.push(["delete", id, ids]), createEmbeddedDocuments: async (t, list) => calls.push(["create", id, list]),
      update: async (d, options) => { calls.push(["update", id, d, options]); } };
  };
  const cls = item("cls", "Warlock", "class", { identifier: "warlock" });
  const hex = item("h", "Hex", "spell", { identifier: "hex", flags: { ...CPR, dnd5e: { advancementOrigin: "a.b" } }, system: { method: "pact", prepared: 2 },
    effects: [{ _id: "c1", name: "CPR's" }, { _id: "en", name: "Blessed", type: "enchantment", origin: "Actor.a.Item.other" }] });
  const items = [cls, hex,
    item("ag", "Eldritch Invocations: Agonizing Blast", "feat", { identifier: "eldritch-invocations-agonizing-blast-eldritch-blast", flags: CPR }),
    item("hw", "Hex Warrior", "feat", { identifier: "hex-warrior", flags: CPR }),
    item("mf", "Monk's Focus", "feat", { identifier: "monks-focus" }),
    item("da", "Deflect Attacks", "feat", { identifier: "deflect-attacks", flags: { [MODULE_ID]: { medkit: true } } }),
    item("se", "Symbiotic Entity", "feat", { identifier: "symbiotic-entity", rules: "2014" }),
    item("dash", "Dash", "feat", { identifier: "dash", flags: CPR }),
    item("ws", "Wild Shape", "feat", { identifier: "wild-shape", flags: CPR }),
    item("in", "Invisibility", "spell", { identifier: "invisibility", system: { uses: { max: "1", spent: 0 }, method: "innate" } }),
    item("cached", "Invisibility", "spell", { identifier: "invisibility", flags: { dnd5e: { cachedFor: ".Item.x" } } })];
  const actor = { id: "act", name: "Maleth", type: "character", hasPlayerOwner: true, items };
  const versions = await ownVersions();
  const rows = swapsFor(actor, versions);
  assert.deepEqual(rows.map(r => [r.item.id, r.checked]), [["h", true], ["ag", true], ["se", true], ["in", false]]);
  assert.match(rows[0].note, /CPR/);
  const old2014 = item("old", "Hex", "spell", { identifier: "hex", rules: "2014" });
  assert.equal(swapsFor({ items: [item("c", "Warlock", "class", { rules: "2014" }), old2014] }, versions).length, 0, "a 2014 character keeps the 2014 rules");
  assert.match(swapsFor({ items: [cls, old2014] }, versions)[0].note, /2014 rules/);
  assert.equal(swapsFor({ items: [item("mf", "Monk's Focus", "feat", { identifier: "monks-focus", flags: CPR })] }, versions).length, 1, "a premade Monk's Focus is");

  const savedModules = game.modules;
  game.modules = new Map([["chris-premades", { active: true }]]);
  await swapItem(rows[0]);
  assert.deepEqual(calls.map(c => c[0]), ["delete", "update"], "the item stays, with its id");
  const [, , data, options] = calls[1];
  assert.deepEqual(options, { diff: false, recursive: false });
  assert.deepEqual([data._id, data.name, data.img, data.sort, data._stats.compendiumSource], [undefined, "Hex", "mine.webp", 7, "src.h"]);
  assert.deepEqual([data.system.uses.spent, data.system.method, data.system.prepared, data.system.description.value], [1, "pact", 2, "mine"]);
  assert.deepEqual(Object.keys(data.system.activities), ["one"], "only ours");
  assert.deepEqual(data.effects.map(e => e.name), ["own effect", "Blessed"], "CPR's effect goes, another item's enchantment stays");
  assert.equal(data.flags["chris-premades"].info.source, `${MODULE_ID}.ta-class-features`);
  assert.equal(data.flags["chris-premades"].info.identifier, undefined);
  assert.equal(data.flags.dnd5e.advancementOrigin, "a.b");
  game.modules.set("cat", { active: true });
  assert.deepEqual(swappedData(hex.toObject(), docs.get("hex")).flags.cat, { automation: { version: "1", source: MODULE_ID } });
  assert.equal(swappedData(old2014.toObject(), docs.get("hex"), { newRules: true }).system.description.value, "ours");
  game.modules = savedModules;
  calls.length = 0;
  hex.update = async () => { throw new Error("refused"); };
  await assert.rejects(swapItem(rows[0]), /refused/);
  assert.deepEqual(calls.map(c => c[0]), ["delete", "create"], "the old effects come back");
  hex.update = async (d) => { calls.push(["update", "h", d]); };

  // At login: asked once, again only for something new.
  const savedUser = game.user, savedActors = game.actors, savedNote = globalThis.ui.notifications;
  globalThis.ui.notifications = { info() {}, warn() {}, error() {} };
  game.user = { isGM: true, isActiveGM: true };
  game.actors = [actor];
  let ready;
  const once = Hooks.once;
  Hooks.once = (name, fn) => { ready = fn; };
  automation.register({ on() {}, guard: (fn) => fn });
  Hooks.once = once;
  dialogs.length = 0;
  dialogAnswer = null;
  await ready();
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].content, /Maleth/);
  const elements = Object.fromEntries(["h", "se"].map(id => [`swap-act-${id}`, { checked: true }]));
  assert.deepEqual(dialogs[0].buttons[0].callback(null, { form: { elements } }), ["swap-act-h", "swap-act-se"]);
  await ready();
  assert.equal(dialogs.length, 2, "closed without an answer: asked again");
  calls.length = 0;
  dialogAnswer = ["swap-act-h"];
  await ready();
  assert.deepEqual(calls.filter(c => c[0] === "update").map(c => c[1]), ["h"], "only the ticked one");
  await ready();
  assert.equal(dialogs.length, 3, "answered: not again");
  items.push(item("goo", "Hex (Powerful)", "spell", { identifier: "hex-powerful" }));
  dialogAnswer = [];
  await ready();
  assert.equal(dialogs.length, 4, "something new");
  game.user = savedUser; game.actors = savedActors; globalThis.ui.notifications = savedNote;
  delete game.packs;
});

console.log(`\n${passed} passed`);
