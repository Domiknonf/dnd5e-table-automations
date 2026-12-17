# D&D 5e Table Automations

A grab bag of rule automations for D&D 5e in Foundry VTT: monster traits, class
features, house rules, whatever this table wants played out by itself. Each one sits
behind its own switch in the module settings.

Made to be played together with
[A DnD 5e HUD To Rule Them All](https://github.com/Domiknonf/dnd5e-hud-to-rule-them-all),
which it requires: what an automation takes away from a creature (a reaction,
Multiattack) shows up on the HUD's bar.

**Foundry v13–v14** · **dnd5e 5.x–6.x** · requires the HUD **1.23.0+** · MIT · `0.3.0`

## Compatibility

| | Version |
| --- | --- |
| Foundry VTT | 13–14 (verified 14.371) |
| dnd5e system | 5.0.0+ (verified 6.1.2) |
| Requires | [A DnD 5e HUD To Rule Them All](https://github.com/Domiknonf/dnd5e-hud-to-rule-them-all) 1.23.0+ |

Plays alongside Midi QoL, DAE and Times Up. The effects this module makes carry no
duration of their own, so neither DAE nor Times Up ends them early; the module ends
them itself (see each automation).

## Automations

### Froghemoth: Shock Susceptibility

> If the froghemoth takes lightning damage, it suffers several effects until the end of
> its next turn: its speed is halved, it takes a −2 penalty to AC and Dexterity saving
> throws, it can't use reactions or Multiattack, and on its turn, it can use either an
> action or a bonus action, not both.

When a creature with **Shock Susceptibility** takes lightning damage, it gets an effect
named after the feature:

- **On the effect, so the sheet and every roll know it:** every speed it has halved
  (a froghemoth's walk *and* swim), −2 AC, −2 to Dexterity saving throws.
- **On the HUD's bar, for the GM:** a notice on top of the creature's bar — *Shock
  Susceptibility: Until the end of its next turn: speed halved, −2 to AC and Dexterity
  saving throws · No Reaction · No Multiattack · Action or Bonus Action, not both*.
  Multiattack and the reactions are greyed, with *Not while Shock Susceptibility lasts*
  on the hover card. It is the GM's monster, so this is a reminder, not a lock — a
  greyed slot still works.

It ends by itself at the end of the creature's next turn: hit on somebody else's turn,
it lasts through its own next turn; hit on its own turn, it lasts through that one and
the next. Hit again while it lasts, it starts over. The end of the encounter removes it
as well.

The details:

- **"Takes lightning damage"** means lightning that got through: after resistance (a
  froghemoth resists lightning, and half still counts), not lightning it is immune to.
  It counts once the hit points actually drop — with Midi QoL applying the damage, or
  with *Apply* on dnd5e's chat card. Rolling the damage alone does nothing.
- **Found by the feature, not the name.** Any creature with an item identified as
  `shock-susceptibility` (dnd5e's identifier, or simply an item named *Shock
  Susceptibility*) is covered, whatever its token is called. Multiattack is found the
  same way, as `multiattack`.
- **A flat AC** (the sheet's *Flat* calculation) takes the penalty on the number itself,
  because dnd5e adds no bonus to a flat AC.
- **Needs a GM online** to end the effect at the end of the turn. Putting it on happens
  on whichever client applies the damage (the GM's, with Midi QoL or the chat card).
- **Out of combat** there are no turns: an effect put on then lasts until the
  creature's first turn ends once an encounter starts, or until you remove it.
- **By hand**, from a macro or the console, with the token selected:

  ```js
  game.modules.get("dnd5e-table-automations").api
    .froghemothShockSusceptibility.apply(canvas.tokens.controlled[0].actor);
  ```

### Monk: Flurry of Blows

> You can expend 1 Focus Point to make two Unarmed Strikes as a Bonus Action.

dnd5e's Flurry of Blows spends the point and posts a card; the strikes themselves are
made with Unarmed Strike, which the sheet calls an Action. After Flurry of Blows the
monk gets an effect *Flurry of Blows* until the end of the turn, which tells the HUD
(its `freeUses` flag) that the next **two Unarmed Strikes cost no action** — three with
Heightened Focus. The HUD rings the Unarmed Strike slot with the number left and shows
a notice; a strike it takes is not one of the Extra Attacks either.

**Warrior of Mercy:** *Hand of Healing* is on that list too, at most once. Used while
the HUD still owes a strike, it costs **no action and no Focus Point** — the use goes
through with dnd5e's consumption switched off. Whether a strike is left is read from
the HUD's own count, so both modules agree on which use is the free one.

- Found by identifier: the activity of `monks-focus` whose name starts with *Flurry of
  Blows*, or an item `flurry-of-blows`. Strikes: `unarmed-strike`; healing:
  `hand-of-healing`.
- Only in a running encounter. The effect goes at the end of the monk's turn (needs a GM
  online) or with the encounter.
- A premade Flurry that rolls the two attacks by itself uses up both free strikes on
  its own, so Hand of Healing cannot replace one. Use dnd5e's own Monk's Focus for it.
- By hand: `game.modules.get("dnd5e-table-automations").api.monkFlurryOfBlows.apply(actor, 2)`.

### Monk: Uncanny Metabolism refills Focus

dnd5e's Uncanny Metabolism heals and refills Focus through a consumption target that
points at Monk's Focus. That link only exists if Monk's Focus was on the sheet before
Uncanny Metabolism arrived, so some sheets heal and leave the points spent. With this
switch on, every use of `uncanny-metabolism` also sets Monk's Focus (or `ki` /
`focus-points`) back to full. It stays a choice: you use it yourself when you roll
initiative.

By hand: `game.modules.get("dnd5e-table-automations").api.monkUncannyMetabolism.refill(actor)`.

## Install

Paste this manifest URL into Foundry's *Install Module* dialog:

```
https://github.com/Domiknonf/dnd5e-table-automations/releases/latest/download/module.json
```

Foundry installs the HUD along with it if it is missing.

## Adding an automation

Every automation is one file in `scripts/automations/`, listed once in
`scripts/automations/index.mjs`. That is all: the file brings its own switch, its own
text and its own hooks.

```js
import { onDamageTaken } from "../lib/damage-taken.mjs";

export default {
  id: "trollRegeneration",                 // camelCase, unique: the setting's key
  name: "Troll: Regeneration",             // the switch in the module settings
  hint: "What it does, in a sentence or two.",
  register(ctx) {
    // ctx.on(hook, fn): Hooks.on, but only while the switch is on, errors logged.
    ctx.on("combatTurnChange", (combat, prior, current) => { /* ... */ });
    // ctx.guard(fn): the same wrapper, for a listener handed to a helper.
    onDamageTaken(ctx.guard(({ actor, types }) => { /* types.fire, types.acid ... */ }));
  },
  api: { /* optional: game.modules.get(...).api.trollRegeneration */ }
};
```

The switches are world settings, read whenever something fires: turning one off or on
needs no reload.

What the helpers in `scripts/lib/` do:

| Helper | |
| --- | --- |
| `onDamageTaken(listener)` | after damage is applied: `{ actor, amount, types, options }`, with `types` the damage per type after resistance and immunity. Chat-card previews never count. |
| `untilEndOfNextTurn()`, `rearm()` | the flag that makes an effect end at the end of its creature's next turn, and the update that restarts the count. |
| `untilEndOfTurn()` | the flag that makes an effect end when its creature's current turn ends (Flurry of Blows). |
| `change(key, kind, value)` | one effect change (`"add"`, `"multiply"`, …), written for the Foundry version it runs on. |
| `effectFrom(actor, MODULE_ID, id)` | the effect a given automation put on a creature. |
| `featureOf(actor, identifier)` | an item by dnd5e identifier. |
| `combatantOf(actor)` | the creature's combatant in the running encounter, found the way the HUD finds it. |
| `whisperToGM(actor, html)` | a chat line for the GMs, spoken by the creature. |
| `displayName(actor)` | the token's name for an unlinked creature, the actor's otherwise. |

To have the HUD show what an effect takes away, put the HUD's `restrictions` flag on the
effect (see the HUD's README, *Effects that restrict*):

```js
flags: {
  "dnd5e-hud-to-rule-them-all": {
    restrictions: {
      blocked: ["reaction"], exclusive: ["action", "bonus"], items: ["multiattack"],
      note: "Speed halved"     // shown first in the notice on the bar
    }
  }
}
```

## Development

No build step. Plain ESM, loaded directly by Foundry.

```bash
git clone https://github.com/Domiknonf/dnd5e-table-automations
ln -s "$(pwd)/dnd5e-table-automations" <foundry-data>/Data/modules/dnd5e-table-automations
```

- `node tools/verify.mjs` checks that every script parses, that the imports resolve,
  that every file in `scripts/automations/` is on the list in `index.mjs`, and that every
  automation has an id, a name, a hint and `register()`. The release runs it first.
- `node tools/automation-test.mjs` plays the automations through against a stubbed
  Foundry and dnd5e: chat-card previews, resistance and immunity, turns, hits that
  land together, the switch, the encounter ending.

Neither replaces a try in a real world. Seen live (Foundry 14, dnd5e 6, Midi QoL): dnd5e
hands the damage types to `dnd5e.calculateDamage`, and Midi then writes the hit points
itself, so `dnd5e.applyDamage` never fires — which is why `scripts/lib/damage-taken.mjs`
also listens to the HP update (`dnd5e.damageActor`); the stubbed test plays that order
through. Still to see live: dnd5e's own *Apply* button without Midi, and Foundry 14
taking effect changes as `scripts/lib/effects.mjs` writes them. Both files' comments
hold a console check.

Releases are cut by pushing a tag; the workflow stamps `module.json` and publishes the zip:

```bash
git tag v0.1.0 && git push --tags
```

## License

MIT.
