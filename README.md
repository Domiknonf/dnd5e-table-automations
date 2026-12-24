# D&D 5e Table Automations

A grab bag of rule automations for D&D 5e in Foundry VTT: monster traits, class
features, house rules, whatever this table wants played out by itself. Each one sits
behind its own switch in the module settings.

Made to be played together with
[A DnD 5e HUD To Rule Them All](https://github.com/Domiknonf/dnd5e-hud-to-rule-them-all),
which it requires: what an automation takes away from a creature (a reaction,
Multiattack) shows up on the HUD's bar.

**Foundry v13–v14** · **dnd5e 5.x–6.x** · requires the HUD **1.24.0+** · MIT · `0.31.0`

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

### Monk: one question on a hit

Stunning Strike, Hand of Harm (with Physician's Touch) and Empowered Strikes all act
on an Unarmed Strike hit, and dnd5e has no trigger for that. Premades that add one
each ask on their own. With this switch on (and Midi QoL) there is ONE dialog, after
the hit is known and before the damage is rolled:

- **Stunning Strike** (1 FP, once per turn) and **Hand of Harm** (1 FP, once per turn),
  each a checkbox, offered only while a Focus Point is left and the feature is unused
  this turn (the HUD's once-per-turn stamp). With one point left, ticking both uses the
  first.
- **Physician's Touch**: with Hand of Harm, the target is also Poisoned until the end
  of the **monk's** next turn (on by default).
- **Empowered Strikes**: "this strike deals Force damage". The answer is remembered on
  the monk and used for every Unarmed Strike until changed - Force by default - so a
  hit with nothing else to offer asks nothing.

What was ticked is used once the roll is over, with each feature's own item on the
creature that was hit: Stunning Strike's save and its effects, Hand of Harm's damage
(only if the strike dealt damage), each spending its own Focus Point. The items should
be this module's compendium versions (see *In CPR's Medkit*): a premade's own
automation on them would ask a second time; the module warns once when it sees one, and
the GM's *Clean up* swaps it.

By hand: `game.modules.get("dnd5e-table-automations").api.monkOnHit.offer(actor, targetToken)`.

### Monk: Patient Defense and Step of the Wind take their actions

After Patient Defense or Step of the Wind (activities of Monk's Focus) the monk gets the
effects of the actions the option grants: **Dodge** (the `dodging` status; attacks
against it have Disadvantage and its Dexterity saves Advantage through Midi QoL flags,
until the start of its next turn), **Disengage** and **Dash** (extra movement equal to
its Speed; the Focus Point version also notes the doubled jump), both until the end of
the turn. All three show their icon on the token. This module ends them itself (no
core duration, no DAE special duration), so no other module removes them a second
time. A new use replaces the earlier effect of the same kind. Skipped when the
activity carries real effects of its own.

### Monk: Deflect Attacks

With this module's own **Deflect Attacks** (Medkit, or the compendium) there is nothing to
click: when an attack hits and deals Bludgeoning, Piercing or Slashing damage, the monk's
player is asked before the damage is applied (no answer for 45 seconds is a no). On yes the
reaction is used and 1d10 + Dexterity + Monk level comes off the damage, before Resistance.
With *Deflect Energy* it is asked for any damage type. Needs Midi QoL's automatic damage.

With another Deflect Attacks (CPR's), the reduction stays with that item, and the redirect
needs it to have been used in the last minute.

**The redirect.** When Deflect Attacks brings a Bludgeoning, Piercing or Slashing attack's damage to 0 and a Focus Point is
left, the monk's player is asked (the GM with no player online) whether to redirect,
with the creatures in range to pick (5 ft for a melee attack, 60 ft for a ranged one).
The ticked creature is targeted and pinged on the map, and targeting a listed creature
on the map (T) ticks it; the player's own targets come back afterwards. Creatures with
the same name are numbered.
The pick makes a Dexterity save against the Focus DC; on a failure it takes two Martial
Arts dice + Dexterity of the attack's type. Runs on the GM's client, after Midi QoL has
finished the attack.

### Monk: Uncanny Metabolism refills Focus

dnd5e's Uncanny Metabolism heals and refills Focus through a consumption target that
points at Monk's Focus. That link only exists if Monk's Focus was on the sheet before
Uncanny Metabolism arrived, so some sheets heal and leave the points spent. With this
switch on, every use of `uncanny-metabolism` also sets Monk's Focus (or `ki` /
`focus-points`) back to full. And when the monk's initiative is rolled in an encounter
while a use is left, the monk's player is asked "Use Uncanny Metabolism?" - yes uses
the feature (healing and points); it stays a choice, as the rule says.

By hand: `game.modules.get("dnd5e-table-automations").api.monkUncannyMetabolism.refill(actor)`.

### Warlock: Eldritch Blast beams and Agonizing Blast

> Two beams at level 5, three at 11, four at 17 [...] Make a separate attack roll for
> each beam.

One cast of Eldritch Blast is **one beam at one target**, as the item's own targeting
says. The first cast puts an effect *Eldritch Blast* on the warlock that says how many
beams are left - 1 more at level 5, 2 at 11, 3 at 17 - and each further cast takes one,
**with no action** (the HUD's `freeUses`, counted on the bar in combat). A cast after
those (Action Surge) starts over. The effect goes at the end of the turn (outside
combat with its last beam, or after two minutes). A cast Midi QoL calls off after
it started (out of range, total cover) gives its beam back.

With the HUD 1.26.0 or later, a cast from the bar keeps the **target picker coming
back** after each beam (once the roll is over, Repelling Blast's question included)
until no beam is left; Escape stops, and a click on the slot carries on. The item
needs the HUD's `repeat` flag, which the compendium version has and the first cast
sets on any other.

- **Agonizing Blast**: with an item `agonizing-blast`, every beam's damage roll gets +
  the Charisma modifier. Another cantrip when the invocation's name says so,
  *Agonizing Blast (Fire Bolt)*. Not added twice: skipped when the invocation carries a
  CPR or Gambit's automation, or the cantrip was enchanted with dnd5e's *Make
  Agonizing* (its name ends in "(Agonizing)").
- **Repelling Blast** asks on every beam that hits, since every beam is its own attack.
- Use this module's Eldritch Blast (Medkit): CPR's version fires every beam from one
  cast by itself, which would add beams to these. The module warns once when it sees one;
  the GM's *Clean up* swaps it.
- A Counterspell would stop one beam, not the whole spell: the one difference from
  casting the spell once.

### Scorching Ray

> You hurl three fiery rays. [...] Make a ranged spell attack for each ray. [...] One
> additional ray for each spell slot level above 2.

The same as Eldritch Blast's beams: one cast is **one ray at one target**. The first
cast spends the slot and leaves an effect with the rays left (2 more at 2nd level, 3 at
3rd, ...). Each further cast of Scorching Ray takes one, with **no action and no spell
slot** - dnd5e's slot consumption is switched off and its slot question skipped, since
the rays get more with the slot, not stronger. Use this module's compendium version.

### Mirror Image

> Each time a creature hits you with an attack roll during the spell's duration, roll a
> d6 for each of your remaining duplicates. If any of the d6s rolls a 3 or higher, one
> of the duplicates is hit instead of you, and the duplicate is destroyed. [...] A
> creature is unaffected by this spell if it has the Blinded condition, Blindsight, or
> Truesight.

Casting Mirror Image (identifier `mirror-image`) puts an effect **Mirror Image** on the
caster with **3 duplicates** and dnd5e's 1 minute (core duration; Times Up ends it).
The HUD's bar says how many are left. Casting it again starts over with 3.

Each time an attack hits the caster (Midi QoL, `midi-qol.hitsChecked`: the hits are
decided, not yet shown, no damage rolled), a **d6 per duplicate** is rolled to chat.
Any 3 or higher: the attack is taken out of Midi's hits - a miss on the card, no
damage, nothing that comes with a hit (Stunning Strike, Repelling Blast...) - and one
duplicate is gone; the last one ends the spell. An attacker that is **Blinded** or has
**Blindsight** or **Truesight** (any range) rolls nothing.

- Needs Midi QoL with hit checking on ("auto check hit"). The dice are rolled on the
  attacker's client; when that client does not own the caster (a player hitting a
  monster's images), the GM's client takes the duplicate away.
- Use this module's compendium version: CPR's rolls for the duplicates itself, so a
  hit would be rolled twice. The GM's *Clean up* swaps it.
- **On the map** (with Sequencer): one tinted, half-transparent copy of the caster's
  token per duplicate drifts beside it while the spell lasts. A destroyed duplicate
  fades out, the end of the spell takes the rest. Played once, by the GM's client.
- By hand: `game.modules.get("dnd5e-table-automations").api.spellMirrorImage.apply(actor)`.

### Invisibility

> A creature you touch has the Invisible condition until the spell ends. The spell ends
> early immediately after the target makes an attack roll, deals damage, or casts a
> spell. (Concentration, up to 1 hour.)

- **It lasts.** A creature that "casts Invisibility" through a feature (dnd5e's 2024
  Quasit: a Utility activity with an instantaneous duration) got an Invisibility effect
  of **one round** - Midi/DAE's stand-in for an effect without a duration - and Times Up
  took the condition away at the start of the next round, while the concentration ran
  on for an hour. Such an effect now takes the caster's concentration duration and is
  tied to it: it ends when the concentration ends. Greater Invisibility gets the same fix.
- **It ends early.** The invisible creature's attack roll, or a spell it casts, ends
  Invisibility, and the caster's concentration with it when nobody else is still
  invisible from that casting. Not Greater Invisibility. Damage dealt without an attack
  or a spell is left to the GM.
- By hand: `api.spellInvisibility.mend(actor)` (the duration), `api.spellInvisibility.end(actor)`.

### Warlock: Hex

> Until the spell ends, you deal an extra 1d6 Necrotic damage to the target whenever you
> hit it with an attack roll. Also, choose one ability when you cast the spell. The target
> has Disadvantage on ability checks made with the chosen ability.

Use this module's own **Hex** or **Hex (Powerful)** (Medkit, or the compendium *Features & Spells*): each has
a single activity, so casting it opens no list to choose from. The Player's Handbook's *Hex*
(`hex`) and *Hex (Powerful)* (`great-old-one-hex`) work too, but ask which of their activities
to use on every cast.

- **The cast** asks for the ability first; closing the question calls the cast off before
  a slot is spent. The target gets one effect, *Hexed (Strength)*, with Disadvantage on
  that ability's checks. Hex (Powerful), or Hex on a warlock with *Eldritch Hex*
  (`eldritch-hex`): on its **saving throws** too. Midi would apply all six of the item's
  effects; this keeps them off.
- **The damage**: every attack roll of the caster that hits the cursed creature gets
  **1d6 Necrotic** as its own damage part, doubled on a critical hit. Every beam of
  Eldritch Blast counts. The item's own *Bonus Hex Damage* button is not needed.
- **Moving it**: once the cursed creature is at 0 Hit Points, cast the spell at the next one.
  The curse moves with the same ability, without a question or a spell slot. While the old
  target still has Hit Points, casting is a new cast and costs a slot. (The Player's Handbook
  item's *Curse New Creature* moves it as well.)
- **On the map**: the effect's icon on the token and, with Sequencer and JB2A, a rune under it
  while the curse lasts; with PSFX a sound when it lands. Only entries those modules really
  have are played, the free versions included.
- **How long**: it ends with the caster's concentration, which lasts 1 hour, 4 with a
  level 2 slot, 8 with level 3-4, 24 with level 5+.
- Needs Midi QoL with hit checking on, and a GM online. A plain Hex that carries
  CPR's or Gambit's automation is left to it.

### Warlock: Repelling Blast

> When you hit a Large or smaller creature with that cantrip, you can push the creature
> up to 10 feet straight away from you.

When Eldritch Blast hits a Large or smaller creature (with Midi QoL), the attacker is
asked how far to push it: **10 ft**, **5 ft** or **not at all**. Each option says where
the creature ends up and what stops it short, and picking one pings that spot on the
map. Every beam is its own attack, so every beam that hits asks on its own.

- **The path**: straight away from the attacker, one grid space at a time, measured by
  the scene's diagonal rule (so a diagonal push under 5/10/5 goes one space, not two).
  It stops before a wall that blocks movement, before a space another visible creature
  stands in, and at the edge of the map.
- **Who moves it**: the attacker's client if it may move the token, otherwise the GM's
  (needs a GM online). The GM's client checks that the asker owns the warlock and that
  the spot is no more than 10 ft away.
- **Which cantrip**: Eldritch Blast (`eldritch-blast`), and any other cantrip whose name
  is in the invocation's name - *Repelling Blast (Fire Bolt)* - since dnd5e does not
  record the 2024 choice. The invocation is found as `repelling-blast`.
- **Wall slam (house rule)**: its own switch, off by default. A creature that a wall
  stops takes 1d6 bludgeoning damage; with a wall right behind it, the dialog offers
  *Into the wall*. Not in the rules.
- Replaces the world script that did this over `game.socket` - remove that one, or the
  creature is pushed twice. The same goes for CPR's *Repelling Blast* (a 2014 automation
  that asks and slides the token itself): use the plain item from the Player's Handbook
  or the SRD. The module warns once per session when the invocation still carries a
  CPR or Gambit's automation.
- By hand: `game.modules.get("dnd5e-table-automations").api.warlockRepellingBlast.push(casterToken, targetToken)`.

### Druids and warlocks (moved from the HUD)

These ran inside the HUD up to its version 1.22 and live here since 0.3.0, each behind
its own switch in this module's settings (on by default; a switch the HUD had turned
off starts on again here). The first two fire when a creature drops to 0 HP:

- **Fungal Infestation** (*Druid (Spores): Fungal Infestation*) — a Small or Medium beast or
  humanoid dies within 10 ft of a Circle of Spores druid who still has a use left. The
  druid's player is asked (the GM, if that player is offline); yes uses the feature's
  reaction activity like a click on the bar would, so the reaction is booked and the
  enforcement setting applies. A zombie token with 1 HP then appears where the corpse
  lay, owned like the druid, on the druid's side, and in combat directly after the
  druid. It carries a one-hour effect as a reminder — remove it by hand. The corpse is
  hidden, not deleted, so it can still be looted. The zombie is made from a world actor
  named *Fungal Zombie*, imported once from the Zombie in the Player's Handbook (or the
  dnd5e SRD) compendium if it does not exist. Several druids in reach are asked one
  after the other, closest first, until one says yes.
- **Dark One's Blessing** (*Warlock (Fiend): Dark One's Blessing*) — when a Fiend warlock drops
  an enemy to 0 HP, or anyone does within 10 ft of the warlock, the warlock gains
  temporary hit points (Charisma modifier + warlock level, at least 1) and the chat says
  so. It costs nothing and asks nobody. "Enemy" means the opposite token disposition:
  friendly against hostile or secret; neutral tokens are nobody's enemy.
- **Symbiotic Entity** (*Druid (Spores): Symbiotic Entity*) — the Circle of Spores druid uses
  the feature (its action, from the bar or the sheet). If the feature's activity does
  not consume a Wild Shape use itself, the module takes one — and refuses the use with a
  warning when none is left. The druid gains 4 temporary hit points per druid level
  (24 at level 6; dnd5e's rule applies, the higher value wins) and a 10-minute effect
  with the feature's icon. While it is on:
  - **melee weapon attacks** roll an extra **1d6 necrotic** as a damage roll of its own,
    not folded into the weapon's slashing, so resistances see necrotic, and a critical
    hit doubles it like the weapon's dice. Ranged and thrown attacks get nothing. A
    table whose own effect already adds necrotic damage to melee weapon attacks keeps
    that and gets no second die;
  - **Halo of Spores** rolls its damage die a second time (1d4 becomes 1d4 + 1d4, and
    grows with the druid's level).

  It ends — effect removed, a line in the chat saying why — when those temporary hit
  points are gone, when the 10 minutes are up on the world clock, or when Wild Shape is
  used again. Used again while it lasts, it starts a fresh 10 minutes rather than
  stacking. A Wild Shape form never inherits it. An effect the feature or Midi QoL
  applies itself counts too and ends with it.
- **Wild Companion** (*Druid: Wild Companion*) — this module's own item has one
  button: pick the animal and the place. It costs a use of Wild Shape or the lowest spell
  slot, and asks which only when the druid has both. dnd5e's own item (one activity per
  price) works too. The module adds what the rules say next, and the chat says each time:
  - **One familiar only.** A familiar summoned through Wild Companion or Find Familiar
    replaces the druid's old one, from either and on any scene, instead of standing
    next to it.
  - **Gone after a long rest.** When the druid finishes a long rest, a familiar from
    Wild Companion disappears. One from the spell stays.

  Choosing the creature and the GM's help for players are the summon's own; see the HUD's
  [Summons](https://github.com/Domiknonf/dnd5e-hud-to-rule-them-all#summons).

- **Resourceful** (*Human: Resourceful*) — a creature with Resourceful (Human, Player's
  Handbook 2024) gains **Heroic Inspiration** when it finishes a Long Rest. It is written
  with the rest's own update, by the client that rests. A short rest gives nothing;
  the feature is found as an item identified as `resourceful`.

- **Heroic Inspiration** (*Heroic Inspiration: reroll one die after the roll*) — the
  2024 rule: spend it to reroll one die right after rolling, the new roll counts. It is
  offered only when it can matter, on the client that rolled, for a creature that has
  Heroic Inspiration:
  - a **missed attack** (against the target's AC; with several targets, a miss on any),
    a **failed save, check or death save** (against the DC; 10 for death saves), or a
    natural 1 on an attack. The dialog says only "Miss - reroll?" or "Failed -
    reroll?" with the roll below it; the AC or DC is never shown. "Reroll" rerolls the
    lowest d20 - with advantage the dropped die, with disadvantage the kept one, the
    only choice that can help.
  - a **damage roll**: one line per roll (`Damage (Fire): 23 = 23 (8d6)`), the attack
    that led to it above, and the dice as one row of chips, the lowest preselected.
    Dice on their maximum are left out; a max damage roll asks nothing.
  The roll is changed before it is posted and before Midi QoL checks hits or saves
  (dnd5e's `buildEvaluate` is wrapped for `D20Roll` and `DamageRoll`), so there is one
  card and Midi works with the new number. The old die stays in the tooltip, struck
  through. A check without a known DC asks nothing; its chat message has **Heroic
  Inspiration: reroll d20** in the context menu, which posts the reroll as a new
  message. Replaces CPR's own *Heroic Inspiration* mechanic: switch that one off.

The limits:

- **No line-of-sight check.** 10 ft is measured edge to edge on the token's own scene,
  using the world's diagonal rule on square grids; walls are not considered.
- **Player characters at 0 HP are not dead** — they never feed Fungal Infestation.
- **Who dealt the blow** is known when Midi QoL or dnd5e's chat card applies the damage.
  When HP are changed by hand, the creature whose turn it is counts as the attacker.
- **Nothing happens without a GM online**: the GM's client notices the death, creates
  the zombie and grants the temporary hit points. Symbiotic Entity is the exception: the
  player's own client runs the use, and its end runs on the GM's client, or on the
  owner's when no GM is online.
- **Symbiotic Entity is found by name** (an item identified as `symbiotic-entity`,
  Halo of Spores as `halo-of-spores`, Wild Shape as `wild-shape` or by its transform
  activity). The 10-minute end only notices world actors, which every player character
  is.
- **Wild Companion is found by name** too (`wild-companion`, `find-familiar`) and needs
  dnd5e's summon activity on the item, as the SRD's and the Player's Handbook's have. A
  familiar is recognised by the item that summoned it, so one placed by hand is left
  alone. The familiar's tokens are deleted by the GM's client, or by the druid's
  owner's when no GM is online.
- **A Wild Shape use that points nowhere** — a feature from one book next to a Wild
  Shape from another, so dnd5e reports that the item to consume "could not be found" —
  is pointed at the druid's own Wild Shape for the use: on Symbiotic Entity and Wild
  Companion always, on any other feature when its target names Wild Shape. The item
  itself is not changed; the sheet keeps dnd5e's warning until the target is set by
  hand.

### Druid (Spores): Halo of Spores

> When a creature you can see moves into a space within 10 feet of you or starts its
> turn there, you can use your reaction to deal necrotic damage to that creature unless
> it succeeds on a Constitution saving throw against your spell save DC.

dnd5e has no trigger for either moment, and Midi QoL only offers reactions when the
druid is attacked. During a running encounter, on the GM's client:

- a token whose move **goes into a space within 10 ft** of the druid, having started it
  farther away - on the way (Foundry's waypoints, and the straight line between them) or
  at its end - or
- a combatant whose **turn starts within 10 ft** of the druid

gets the druid's player asked (the GM, with no player online): *Ogre moves to within 10
feet - Halo of Spores: use your reaction?*, with the DC and the damage die (twice with
Symbiotic Entity). The creature is pinged on the map. **Use reaction** targets it and
uses the item's save activity from the player's own client, so the reaction is booked
like any other (the HUD, Midi's reaction marker); Midi QoL rolls the save and applies
the damage, and Symbiotic Entity adds its second die to the roll.

- Only creatures of another disposition than the druid's token, not hidden, above 0 HP.
  Not asked while the druid is incapacitated (or stunned, paralyzed, petrified,
  unconscious), at 0 HP, or has used the reaction (Midi's marker, the HUD's count, or a
  yes here - back at the start of the druid's turn). One question per druid at a time.
- The question comes once the move is done, also when the creature walked on out of the
  halo (*Ogre moved through your Halo of Spores*). Midi QoL's range check may then refuse
  the 10 ft range; the GM can still roll it from the card.
- 10 ft is counted the 2024 way: every square 5 ft, diagonals too, whatever the world's
  ruler does with diagonals. Large creatures from their nearest square.
- Midi QoL no longer offers Halo of Spores when the druid is hit.
- **The item needs a saving throw activity.** Plutonium's import of the TCE feature has a
  melee spell attack instead; with that one the GM gets a warning once and nothing is
  asked. The GM's *Clean up* (or the Medkit) swaps in this module's compendium version.
- By hand (GM): `game.modules.get("dnd5e-table-automations").api.druidHaloOfSpores.offer(druidToken, creatureToken)`.

### Druid: Wild Shape uses that point nowhere

A feature that spends a use of Wild Shape names the Wild Shape item in its consumption
target. dnd5e re-links that only to an item made from the very same compendium entry,
so a Symbiotic Entity from one book next to a Wild Shape from another (or the SRD's Wild
Companion next to the Player's Handbook's Wild Shape) stops with *Item configured to be
consumed … could not be found*. With this switch on, such a target is pointed at the
druid's own Wild Shape for that one use, in memory; nothing on the item is changed.

### Fighter: Action Surge

Using Action Surge puts an effect *Action Surge* on the fighter until the end of the
turn, with the HUD flag `pools: { action: 1 }`: a second action pip on the bar, and the
HUD's gate lets the second action through. (The HUD did this itself by the feature's
name up to 1.22.) Found as `action-surge`, or by the name with a use count after it.
Only in a running encounter.

### Sneak Attack (Rogue, and monsters that have it)

> Once per turn, you can deal extra damage to one creature you hit with an attack roll
> if you have Advantage on the roll and the attack uses a Finesse or a Ranged weapon.
> [...] You don't need Advantage on the attack roll if at least one of your allies is
> within 5 feet of the target, the ally doesn't have the Incapacitated condition, and
> you don't have Disadvantage on the attack roll.

With Midi QoL, no question is asked: the first hit of a turn that qualifies gets the
dice, and a notification says why (*Orvex: Sneak Attack +2d6 (Advantage)*).

- **When:** a weapon attack with a Finesse weapon, a Ranged weapon or a thrown one hits,
  and the roll has Advantage (net - Advantage and Disadvantage together cancel), or
  another creature on the attacker's side stands within 5 ft of the target, is not
  Incapacitated, Paralyzed, Petrified, Stunned or Unconscious and has hit points, and the
  roll has no Disadvantage. "On the attacker's side" is the token disposition: the same
  as the attacker's, or the opposite of the target's.
- **The dice** go into the weapon's damage roll (dnd5e.preRollDamageV2), so they take its
  damage type and are doubled on a critical hit. They come from the Rogue's scale value
  (`@scale.rogue.sneak-attack`), else the Sneak Attack feature's own damage formula, else
  the dice its description names - a statblock's *"an extra 7 (2d6) damage"*.
- **Once per turn**, every turn: an Opportunity Attack on someone else's turn can have it
  too. The turn is stamped on the actor (`flags.dnd5e-table-automations.sneakAttackUsed`),
  so every client agrees. Out of combat every qualifying hit gets it.
- **Found by** the identifier `sneak-attack` or an item named *Sneak Attack...*. One that
  carries CPR's or Gambit's automation is left to it (one warning), or the dice would come
  twice.
- By hand: `api.sneakAttack.check(workflow)` says why or why not, `api.sneakAttack.dice(actor)`
  gives the dice, `api.sneakAttack.reset(actor)` frees this turn's use.

### Rogue: Cunning Action, with Hide rolled

> On your turn, you can take one of the following actions as a Bonus Action: Dash,
> Disengage, or Hide.

Using Cunning Action (from the sheet or the HUD) takes the action its activity names -
this module's compendium version has one activity each, *Hide*, *Dash*, *Disengage* -
or asks which, when the item has only one.

- **Hide** rolls Dexterity (Stealth) against **DC 15** at once. On a success the creature
  gets an effect *Hidden (Stealth N)* with the **Invisible** condition (N is what a
  Perception check needs to find it); its next attack has Advantage (see *Invisible on
  attacks*), so Sneak Attack applies. On a failure, a notification. The cover or
  obscurement Hide needs is the GM's call; the question reminds of it.
- Hidden ends after the creature's next **attack roll** (that roll keeps the Advantage)
  or a spell with a **Verbal** component. Found by an enemy or loud: delete the effect,
  or `api.rogueCunningAction.reveal(actor)`.
- **Dash** and **Disengage** put on the same effects as the monk's Step of the Wind and
  Patient Defense, until the end of the turn.
- Found by the identifier `cunning-action` or an item named *Cunning Action*. By hand:
  `api.rogueCunningAction.hide(actor)`.

### Actions for everyone: Dodge, Disengage, Dash, Stabilize, Hide

dnd5e has no item for the actions every creature can take, so nothing on the sheet or the
HUD's bar could take them. The compendium has one: **Actions**, a single slot with a
choice of five. The GM is asked once, at login, which player characters get it. Later,
or for monsters: select tokens and run
`game.modules.get("dnd5e-table-automations").api.generalActions.give()` (nothing
selected: the question for the player characters again).

- **Dash**: extra movement equal to the Speed, until the end of the turn. A second Dash in
  the same turn (Cunning Action, Step of the Wind) adds the Speed once more.
- **Disengage**: the effect *Disengage* until the end of the turn. Gambit's Premades' Opportunity
  Attack looks for an effect of that name and does not ask.
- **Dodge**: attacks against the creature have Disadvantage, its Dexterity saves
  Advantage, until the start of its next turn.
- **Hide**: as under Cunning Action - Stealth against DC 15, *Hidden (Stealth N)* on a success.
- **Stabilize**: for the targeted creature at 0 HP, or the one within 5 feet: Medicine
  against DC 10. On a success its death saves are cleared and it is *Stable* until it
  regains hit points or fails a death save again. Needs a GM online. With a
  **Healer's Kit** on the sheet the player picks: one use of the kit and no check, or the
  check. Using the kit itself does the same (not CPR's kit, which has its own automation).

An *Actions* item from an earlier version is swapped for the current one when a GM logs
in, by `give()` and `replaceAll()`, or now, with a count:
`api.generalActions.refresh()`. Single actions left beside an *Actions* item (CPR's, or a
stray Dash) are shown to the GM once at login, with the same list as `replaceAll()`.

An item named after one of these actions, or *Nimble Escape*, works too - unless it is
CPR's or Gambit's or brings its own effect, which then does the job. By hand:
`api.generalActions.take(actor, "dash")`.

**Instead of CPR's actions.** CPR has its own Dash, Disengage and so on, and puts them on
tokens. Giving the *Actions* item (the question at login, or `give()`) removes those
single items; the GM's *Clean up* lists them as well, and CPR's all-in-one *Generic
Actions*, which is not ticked because it holds more than ours. So that CPR does not add
them again: *Cauldron of Plentiful Resources → Mechanics → Add Actions to Tokens →
Disabled*. For the whole world at once, as a macro:

```js
game.modules.get("dnd5e-table-automations").api.generalActions.replaceAll();
```

It lists every actor, and every unlinked token on any scene, that carries CPR's general
actions - all of them, Help, Grapple, Jump and the like included - with what would go, and
replaces them with *Actions* where ticked. To keep single items, swap each in the Medkit: the compendium has every action
on its own too.

Works with Midi QoL and without: without it, Advantage and Disadvantage go into dnd5e's
own attack roll, against the targeted creature.

### Invisible on attacks

> Attack rolls against you have Disadvantage, and your attack rolls have Advantage. If a
> creature can somehow see you, you don't gain this benefit against that creature.

An attacker with the **Invisible** condition gets Advantage ("Attacker invisible"); an
attack against an Invisible target gets Disadvantage ("Target invisible"). The other
creature "sees" it with **Truesight** or **Blindsight** (in range, measured by Midi) or
with Foundry's **See Invisibility** detection mode switched on for its token. By
condition only: token vision, light and walls play no part.

- Replaces Midi QoL's own rule, which asks token vision and so gave "Attacker not
  detected" whenever an NPC token had no sight or stood in the dark. Switch that one
  off: *Midi QoL → Workflow Settings → Rules → "Unseen/Invisible attackers have
  advantage/disadvantage on attacks" → "Do not apply"*.
- Runs at `midi-qol.preAttackRollConfig` (Midi 13: after Midi worked out advantage,
  before the roll). Like Midi, it looks at the first target. Without Midi QoL, at
  dnd5e's own `preRollAttackV2`, against the targeted creature.

### Cover by area (PHB 2024)

Needs Simple Cover 5e, set in Midi QoL under *Calculate Cover*. Simple Cover counts
corners (the DMG rule: from the attacker's best corner, four lines to the target's
corners; three blocked make Three-Quarters, one or two Half), so a creature mostly
behind a wall can still get only Half Cover. This automation follows the 2024 wording
instead: it looks at a 5x5 grid of points over the target's space from the attacker's
centre (where Foundry draws the shadows from, so what you see is what counts), and if walls hide at least half of them the target has Half Cover, at least
three-quarters, Three-Quarters Cover. It wraps Simple Cover's `api.getCover` (what Midi
QoL asks on every attack, and what the HUD's target picker shows) and raises the result;
creatures still give Half Cover. Total cover from Simple Cover's line-of-sight check (a
few points around the target's centre) is lowered to the area result when part of the
target's space is still in sight - Midi's *walls block range* asks the same function, so
the attack goes ahead. Only a target fully hidden stays behind total cover; and Sharpshooter, Spell Sniper, Simple Cover's ignore-cover flags and the item
property `ignoreCover` still remove it. Simple Cover's own hover badge on the token
still counts corners; turn it off under Simple Cover's *Hover* setting if the two
disagree. Switch: *Cover by area (PHB 2024)*.

### Partly visible tokens

Foundry shows a token only when its centre (or a few points close around it) is in
sight, so a creature whose centre stands just behind the end of a wall disappears, even
though a corner of its space is in view - and what you can't see you can't click in the
HUD's target picker. With this on, when Foundry's own test says no, a 5x5 grid of points
over the token's space is tried with Foundry's own test; one point in sight shows the
token. Light, darkvision, detection modes and the Invisible condition still decide,
hidden tokens stay hidden, and a token fully behind a wall stays out of sight. It wraps
`Token#isVisible` and applies for every player, always. Switch:
*Partly visible tokens*.

### Quiet double deletes of effects

Foundry's red **"ActiveEffect ... does not exist!"** comes from two deletes of the same
effect: Times Up ends an expired effect, dnd5e deletes the effects hanging on it (a
concentration's riders, the Invisible condition under Invisibility), and Times Up or
Midi QoL delete those riders again because they expired too. The effect is gone either
way. This wraps the ActiveEffect class's `deleteDocuments` (at `ready`, Midi's or
dnd5e's class) and leaves out effects this client no longer has or is already deleting;
with nothing left, nothing is sent. Two clients deleting the same effect in the same
instant still show it (rare).

## Puzzle board

A window every player sees at the same time, with a puzzle whose pieces everyone can move.
There are four so far, all from *Tomb of Annihilation* (**spoilers here and in
`scripts/lib/puzzles.mjs`**). Each opens from a script macro with one line. Only the GM
sees the window until **Show to all players**; from then on everyone can move the pieces
(drag them, or click a piece and then a place) and sees every move.

### The nine cubes (area 4A of the tomb)

Nine cubes, nine cavities:

```js
game.modules.get("dnd5e-table-automations").api.puzzleBoard.open();
```

1. Run it and click the cubes the group has, then **Show to all players**.
2. A cube can be taken back out.
3. Each cube is judged as it goes in. A wrong one sets off lightning and every cube drops
   out; the GM gets a button that rolls the damage and applies it to the tokens selected
   at that moment. With all nine in place, the slab slides up.

Cubes can be added or taken away while the board is up.

### The snail's keyhole (Unkh's shrine, area 8)

```js
game.modules.get("dnd5e-table-automations").api.puzzleBoard.open("unkhKeys");
```

The GM picks what is **on the board**: **Niches and statue**, **Workshop** or **Both**,
whichever the group finds first. Keys go into the keyhole once the statue is there.

1. Six niches hold a key each, and one more is in the keyhole already. The GM reveals the
   niches one by one, or **All**. Every key has its own row; keys laid into the same row lie
   exactly over each other and show the outline they make together. Some hang with their
   teeth up: point at a key and **Turn over** appears on it (a double-click or right-click
   does the same), and only a stack that lies all one way shows the outline. Keys turn over
   only while they lie alone: in a stack one takes the topmost off again first.
2. Only six of the seven belong together, and the one in the keyhole is among them; the
   stray one hangs in niche 4. With its teeth down, the snail shell on its bow winds the
   other way. The pedestal hints at it with six carved keys, teeth down, all wound the same
   way, over a line in a script the players cannot read (the shrine's inscription).
3. The workshop has fifty keys, on five boards of ten, partly upside down. Everyone leafs
   through the boards on their own, and each tab shows who is looking at it, so the group
   can split up. A click on a key's number rules it out, or back in, for everyone. Exactly
   one key has the outline of the six, and another has the outline of all seven
   (the GM's window says which).
4. **Into the keyhole** on the key, or dragging it there, puts it in, and **Turn the key**
   tries it. The first wrong key makes the shell glow, and it stays lit (a house rule; `warnings` in the
   puzzle's data). Every one after that fires the rays, and the GM gets a button that rolls 6d10 radiant and applies it to
   the selected tokens: select those who failed the DC 18 Dexterity save first.
5. The right key brings up the cube.

### The chamber of greed (Nangnang's shrine, area 18)

```js
game.modules.get("dnd5e-table-automations").api.puzzleBoard.open("nangnangTreasure");
```

This is the door with the relief beside it, for everyone to see, and the GM's controls. The
players walk about on the scene, whose regions (see *Regions* below) are the parts of the
shrine: **`nangnang-hall`**, **`nangnang-northwest`**, **`nangnang-west`**,
**`nangnang-southwest`**, **`nangnang-southeast`**, **`nangnang-east`**, **`nangnang-north`**
(beside the cube room) and **`nangnang-northeast`**.

1. Whoever steps into one gets an **eye** on their screen. A click on it shows the place as
   they see it from there; the mouse turns the head. **Escape** closes whatever is in front, and
   at last the view. Stepping out takes view and eye away.
2. In the hall they can click the relief and the mosaic, to see them large, and the door, to
   step up to it. In the seven corners they can click the treasure and take what they like.
   Every piece is there once: **first come, first served**, until it is put back.
3. The **bag** is in the view, and stays on the screen of whoever carries something. It shows
   what each piece is worth, and the total; a click opens the item. **Who has what only they
   themselves and the GM see**; it is kept in the GM's browser and never sent to the others.
4. The door opens for the only creature that carries any treasure, whatever it is worth. The GM
   gets a notification either way.

**Your own items as treasure:** *Put items into the corners* in the GM's window. Drag items from
the sidebar or a compendium into the corners and press *Confirm*. Each gets a low value by
itself, which you can change there. The shrine keeps copies; the originals and their prices stay as they
are, and nothing is put on a character's sheet. Without items of your own the module's treasure lies there.

The door's joints glow as long as exactly one creature carries treasure (a house rule), and go
dark with the second one. Nobody is named. The GM's window lists who carries what and can put
it back for them.

### The masks (Wongo's shrine, area 12)

```js
game.modules.get("dnd5e-table-automations").api.puzzleBoard.open("wongoMasks");
```

This is the statue, and the GM's controls. The players walk about on the scene, whose regions
(see *Regions* below) are **`lion`**, **`boar`**, **`zebra`** and **`vulture`**, the four
corridors behind the masks, and **`wongo-statue`**, the statue. As in Nangnang's shrine, whoever
steps into one gets an **eye** on their screen, and a click on it shows the place as they see it.

1. In a corridor one stands behind the mask: its hollow back with the open eyes, and its saying
   carved below. A click on the mask looks **through its eyes** at the statue, on which light
   falls that nobody else sees. The GM's window lists who last looked through which mask.
2. The sayings are in Old Omuan, which nobody can read, until the GM switches them to German with
   **Inscriptions in German**, one by one or all, for everyone who stands there. The words are
   part of the pictures. The one at the statue's base works the same way.
3. At the statue one clicks a hand or a foot to **pour water** into it. A question comes first. In a
   wrong place it turns into 1d3 steam mephits, six at most until a **Reset**; the GM places the
   tokens. The round button walks around the statue, where the other two masks are.
4. In the right one the cube appears on the statue's head, and only the one who poured reads what
   the voice says. A click on the cube, and another question, takes it and brings the curse. **Nobody takes it: the
   su-monsters come** is the GM's button for the other way.

**Show to all players** puts the statue on everyone's screen, wherever they are; one can pour and
take the cube there as well.

### Regions

One script macro does for all of them, if each region is named as above:

```js
game.modules.get("dnd5e-table-automations").api.puzzleBoard.region(region.name, event);
```

On the region, add the behavior **Execute Macro**, choose the macro, subscribe to **Token
Enters** and **Token Exits**, and leave **Everyone** off. The
players need no permission for the macro.

The window opens for the player who moved the token. When the GM moves it, it opens for the
player whose character it is (or who owns it), and for the GM if there is none online, so an
NPC can look and steal too. Run from the hotbar, the macro opens it for whoever ran it. A GM
has to be online.

### All of them

The window scales itself to the screen; drawn to another size at its corner, the board fills
that. The board is kept when it is closed; running the macro again carries on. **Reset** empties it. Closing the GM's window
closes it for everyone; a player who closed theirs gets it back with **show again**.
Moves need a GM online.

Another puzzle is another entry in `scripts/lib/puzzles.mjs`, opened by its id:
`puzzleBoard.open("id")`.

The animals, treasures and skulls are adapted from [game-icons.net](https://game-icons.net)
(Lorc, Delapouite and contributors), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## Character cleanup (GM)

A **Clean up** button in the header of every character sheet (GM only) lists what is
left over or clashing on that character, each with the reason, and removes or replaces
only what you tick:

- **Clashes** with an automation of this module - replaced, when ticked, by this
  module's compendium version (not ticked by default):
  - **Premade clash**: the item carries a CPR or Gambit's automation that does the same
    thing on its own. Repelling Blast (pushes twice), Eldritch Blast and Scorching Ray
    (every beam from one cast), Mirror Image (rolls twice), Agonizing Blast, Halo of Spores and Uncanny Metabolism
    (ask twice), Stunning Strike, Hand of Harm, Empowered Strikes and Physician's Touch
    (the on-hit dialog asks as well).
  - **Wrong activity**: the item lacks the activity the automation fires - Halo of
    Spores without a save (Plutonium's import is an attack), Stunning Strike without a
    save, Hand of Harm without damage, Eldritch Blast / Scorching Ray without an attack.
  - **Wild Shape** with a premade automation is swapped for dnd5e's own item (the
    system's or the Player's Handbook's compendium), never CPR's: this module counts on
    dnd5e's transform.
  - The swap makes the new item first and deletes the old one only then; it keeps the
    uses spent, the class advancement link and, for spells, the class and the way it
    is cast. Items this module's version is already next to show up as duplicates.
  - These are the same checks behind the one-time warnings in play, which point here.
- **Duplicate** features with the same identifier (this module's compendium version is
  kept, else the 2024 one, else the first).
- **Duplicate spell**: the same spell twice for the same class and cast the same way
  (Command from CPR and from Gambit's). This module's copy is kept, else CPR's, else
  the 2024 one - not ticked by default. A copy from a feat or an innate one is left alone.
- **Legacy (2014)** features (source rules 2014) on a 2024 character - not ticked by
  default. dnd5e's own 2024 monk features are labelled "Ki Ability" too, so that label
  says nothing.
- **Above level**: class features whose prerequisite level is above the class level
  (not ticked by default - you may have given it on purpose).
- **Orphaned effects**: from an item that is no longer there, from an automation that
  no longer exists, or turn-timed effects of this module outside an encounter.

By hand: `game.modules.get("dnd5e-table-automations").api.characterCleanup.open(actor)`.

## Use Table Automations items (GM)

Swaps the items on player characters for this module's versions, all in one step. The list
shows every item the module has a version of, by character, ticked:

- **By itself** when the GM logs in and there is something on it that was not asked about yet
  (after an update with new items, for example). *Not now* is an answer; closing the window is not.
- **For all player characters**: *Configure Settings → D&D 5e Table Automations → Show the list*.
- **For one character**: *Use Table Automations items* in the menu of its sheet's header.
- As a macro: `game.modules.get("dnd5e-table-automations").api.ownItems.open();`

The item keeps its place, picture, text, uses spent, preparation and class link; it is rewritten
in place, so whatever refers to it still finds it. An item of the 2014 rules gets the new text.
Not on the list: *Wild Shape* (stays dnd5e's own), the single actions (see *Actions*), and
*Monk's Focus*, *Uncanny Metabolism*, *Action Surge* and *Empowered Strikes* that carry no
premade automation, because this module's are the same. A spell with uses of its own (from a
feat) is listed, not ticked: the swap would lose them.

The Medkit does not do this: *Update* there keeps each item with the source it already has. The
priority under *Additional Compendiums* (the lower number wins) only counts for items without one.

## In CPR's Medkit

The module brings a compendium, **Table Automations: Features & Spells** (pack
`ta-class-features`), with the dnd5e 2024 (SRD 5.2) versions of the features its
automations are built on: *Monk's Focus*, *Uncanny Metabolism*, *Stunning Strike*,
*Empowered Strikes* and *Action Surge*, plus *Hand of Harm* and *Physician's Touch*
(Warrior of Mercy, in this module's own words), for warlocks *Eldritch Blast* (one
beam per cast) with *Agonizing Blast* and *Repelling Blast*, *Scorching Ray* (one ray
per cast) and *Mirror Image* (its duplicates rolled on each hit), for everyone *Actions* (and each action as a single item), for rogues *Cunning
Action* (one activity each for Hide, Dash and Disengage), and for Circle of Spores druids *Halo of Spores* (a save, not an attack), *Symbiotic Entity* and *Fungal Infestation* (all in this
module's own words), and *Hex*, *Hex (Powerful)*, *Invisibility*, *Wild Companion* and *Deflect Attacks*, each with a single activity (plain invocations; dnd5e
6's own use enchantments that dnd5e 5 cannot read).
Stunning Strike's save carries the Stunned effect for a failure and two for a success
(Speed halved; the next attack against it has Advantage), all ending at the start of
the monk's next turn (DAE `turnStartSource`). They are dnd5e's own items, unchanged except
for a marker flag - the automations work on hooks, so any version with the right
identifier works with them. The compendium is there so that a premade that gets in the
way (a Flurry of Blows that rolls its two attacks by itself uses up both free strikes)
can be swapped back from the Medkit.

With CPR 2 (Foundry 14) nothing has to be set up: the module registers itself with the
Medkit, which lists **Table Automations** as a source. In CPR 1.5:
*Configure Settings → Cauldron of Plentiful Resources → Compendium → Additional
Compendiums*, add `dnd5e-table-automations.ta-class-features`, and give it the
priority you want against CPR, Gambit's Premades and the rest (a lower number wins).
The Medkit on an item then lists it as a source like the others.

The Medkit's overview of a character does not list this module's items as *Available* once
they are on the sheet, however they got there, nor CPR's versions of dnd5e's *Wild Shape* and
*Wild Companion*, which would break this module's automations. The items get the Medkit's own
source note for that, at the GM's login and when they are added. The Medkit on the single
item still offers every version.

The item texts are from the System Reference Document 5.2 by Wizards of the Coast,
licensed under [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/), as packaged
in the dnd5e system.

## Install

Paste this manifest URL into Foundry's *Install Module* dialog:

```
https://github.com/Domiknonf/dnd5e-table-automations/releases/latest/download/module.json
```

Foundry installs the HUD along with it if it is missing.

## Adding an automation

Compendium items live as YAML in `packs/_source/<pack>/` and are compiled by the release
workflow (`node tools/build-packs.mjs` after `npm install --no-save
@foundryvtt/foundryvtt-cli`); the built packs are not in git.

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
| `whoEnds(actor)` | the one client that ends something for a creature: the GM's, or the first owner online. |
| `onZeroHp(name, id, run)` (`lib/zero-hp.mjs`) | a creature just dropped to 0 HP, on the GM's client: `{ actor, token, scene, killerUuid }`; `othersOnScene(event)` and `tokenDistance()` for who stood how close. |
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
