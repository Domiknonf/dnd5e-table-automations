# Notes for Claude: dnd5e-table-automations

Foundry VTT module: a grab bag of D&D 5e rule automations, each one file in
`scripts/automations/` plus one line in `scripts/automations/index.mjs`. Requires the
HUD module `dnd5e-hud-to-rule-them-all` (same owner). README.md explains the shape of
an automation and the helpers in `scripts/lib/`.

## The table this runs at

- Main world: Foundry 13, dnd5e 5.3 (a separate v14 test world exists), **Midi QoL**
  (applies damage automatically), DAE, Times Up, Automated Animations. The owner is the
  GM, plays on Windows 11.
- The owner writes German; code, comments, README and in-game text are English.
- The GM wants reminders **on the HUD's bar, not in chat** (no whispers).

## Things learned live - do not relearn them

- **Damage taken under Midi QoL** (verified in the owner's world): Midi calculates the
  damage ONCE (`dnd5e.calculateDamage` shows the types) and then fires
  `dnd5e.preApplyDamage` / `dnd5e.applyDamage` itself, with its own options object and
  after an await - dnd5e's own `applyDamage` is not what runs. Sometimes
  `dnd5e.applyDamage` does not fire at all; `dnd5e.damageActor` (the HP update, with
  `{hp, temp, total}`) always does. `scripts/lib/damage-taken.mjs` therefore takes the
  latest calculation per creature (max 5 s old) at preApplyDamage and delivers at
  damageActor or applyDamage, whichever comes first, once. Never go back to "same
  options object / same synchronous run": that silently dropped every hit.
- Rolling damage does nothing; only damage that is applied (HP drop) counts.
- The owner's world runs dnd5e **5.x** (2026-12-17: activity.isHidden, a 6.x getter,
  was missing). Code must work on 5.x and 6.x.
- On-hit questions: Midi AWAITS `midi-qol.AttackRollComplete` (hits known, damage not
  rolled) - ask there; use the features at `midi-qol.RollComplete`. Checked against
  Midi's source (Workflow.ts, callMidiHooks -> asyncHooksCallAll). The registry's
  guard must RETURN the listener's promise, or Midi does not wait: 0.4.0 dropped it,
  the dialog came after the roll was over and nothing ticked was ever used (live).
- In-game text (dialogs, notifications) is English, as the owner asked.
- DialogV2 content: a `<style>` inside it does NOT apply (live, 0.5.1: full-size
  icons). Dialog CSS goes into document.head (lib/choice-dialog.mjs ensureStyles),
  with !important on sizes core also styles.
- Never give an effect core duration AND a DAE special duration for the same moment:
  Times Up ended Dodge (rounds 1 + turnStart) twice and Foundry said "ActiveEffect
  ... does not exist!" (live, 0.5.3). Turn-bound effects use lib/next-turn.mjs, whose
  deletes skip what is already gone. No core duration means no token icon: set
  `showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS` (Foundry 13+).
- General actions (0.27.0): one item "Actions" (`general-actions`), never a slot each - the
  HUD dropped generic action buttons on purpose. Gambit's Opportunity Attack skips a mover
  with an effect named exactly "Disengage": do not rename it. dnd5e 6 keeps speeds under
  `movement.speeds`. Only Dodge, Disengage, Dash, Stabilize, Hide, with core's icons (owner,
  0.28.0; no Help, Search, Ready). Raise `version` in the item's YAML when it changes: that is
  what makes refresh() swap the copies on characters. Live 0.29.0: old copies stayed (login swap ran
  only for the active GM and only for flagged copies, silently) and a Dash survived replaceAll():
  never rely on flags or on being the active GM alone, and say in a notification what was done. The owner does not want CPR's own action items; CPR re-adds them on token
  placement while its setting `addActions` is not 0. A friend's world runs Foundry 14 / dnd5e 6.0.6 with Midi QoL.
- `pack.getIndex({ fields })`: ask for `system.source`, never `system.source.rules`. dnd5e 6 indexes
  the parent already, and the server throws "Cannot use 'in' operator to search for 'rules' in 1"
  (live, 0.29.1 on dnd5e 6). The pack then fails for everyone until the world is reloaded.
- Compendium items must work on dnd5e 5.3, 6.0 and 6.1: never copy a formula from the newest SRD
  unseen. 6.1's Action Surge has its own scale value of type "usage", which 5.x does not know: a
  warning on the sheet and 0 uses (live, 0.29.2). Class levels (`@classes.fighter.levels`) work everywhere.
- Hex (0.30.0, `warlock-hex.mjs`; checked against Midi 13.0.73 / 14.6.8 and dnd5e 5.3.3 / 6.0.6 source, the question comes up live
  with this module's item in 0.31.0, damage and Disadvantage not confirmed yet):
  Midi applies EVERY effect of an activity, so an item with one effect per choice (Hexed Strength, ...)
  needs its `effectTargets` kept empty - with a set of Midi's own kind: a plain Set there killed
  the workflow before RollComplete on Midi 14.6.9+ (live, 0.31.0). Never put a plain Set or a
  getter of one's own shape on a workflow, and read Midi at github.com/tposney/midi-qol, by tag
  (dnd5e 6.0: v14.6.15; 6.1: 14.7+); GitLab is an old copy. CONST.ACTIVE_EFFECT_SHOW_ICON exists
  only from Foundry 14; on 13 an effect without duration needs `flags.dnd5e.isTemporary`. Foundry 14 keeps an effect's changes under `system.changes`:
  use `withChanges()` and `lasting()` from lib/effects.mjs for new effects.
- Sequencer entries (JB2A, PSFX): ask `Sequencer.Database.entryExists` first, best key first, a free one
  last (warlock-hex.mjs firstEntry). An unknown key is loaded as a file path: 404 (live). The free PSFX
  has magic-signs only for abjuration, conjuration and divination.
- CPR 2's Medkit is the module `cat` (repo covens-automation-toolkit). It lists only registered sources: lib/medkit.mjs
  registers this module at `catReady` (0.31.0, read in its source, not live). An automation without a compendium
  item shows "No automation registered" there, which the owner reads as missing: ship an item for each.
- The owner wants OWN compendium items, not automations on top of the Player's Handbook's (2026-12-23): its
  Hex asks curse / damage / save on every cast. One activity per item, so using it opens no choice; what
  else the item can do follows from the situation (Hex: target at 0 HP, the cast moves the curse for free).
- 0.32.0, checked against source, not live yet: own items for Hex, Invisibility, Symbiotic Entity, Fungal
  Infestation, Wild Companion, Deflect Attacks. Midi awaits `midi-qol.preTargetDamageApplication` (13 and 14)
  between working damage out and applying it: change `ditem.damageDetail` AND hpDamage/newHP/tempDamage
  (lib/reduce-damage.mjs), Midi recomputes from the detail. To ask before dnd5e takes the price, set
  `dialog.applicationClass = { create }` in preUseActivity: dnd5e awaits it; throwing cancels the use.
- CPR 1.5's Medkit shows an item as "Available" when `flags.chris-premades.info.source` is missing (or names a
  compendium and is not up to date). lib/medkit.mjs writes it. The owner does not want our items, nor Wild
  Shape / Wild Companion, listed there (2026-12-23). Never put a version there: it is compared as a timestamp.
- 0.33.0 (`own-items.mjs`, not live yet): CPR 1.5.51 never moves an item from one source to another, so the owner
  wants one step for all characters. Swaps rewrite the item in place (`update` with `recursive: false`, as the
  Medkit does): a new id breaks class advancement and other items' consumption targets.
- Froghemoth: Shock Susceptibility works end to end in the owner's world (0.2.1).

## Puzzle board (0.23.0; keys 0.24.0; treasure and masks 0.26.0)

`automations/puzzle-board.mjs` is the state and the moves, `lib/puzzle-window.mjs` the
shared window, `lib/puzzle-cubes.mjs` / `lib/puzzle-keys.mjs` what each kind looks like,
`lib/puzzle-rules.mjs` the judging, `lib/puzzles.mjs` the puzzles (data). State is one world setting whose onChange syncs all
clients; players' moves go to the active GM by `User#query`. Spoilers in this repo are fine
with the owner (2026-12-22). Files Foundry must serve go in `assets/` (zipped by release.yml).

`lib/puzzle-treasure.mjs` and `lib/puzzle-masks.mjs` are the shrines where players know
different things (rules: `lib/puzzle-shrine-rules.mjs`). A world setting reaches every client,
so who carries treasure lives in a client setting of the GM's browser; `changeBoth`/`tell`
send each user only their own view by `User#query`. Nothing secret may go into the state or its
events. What a mask shows is only drawn on the looker's screen. They are played through macros on scene regions (`region(place, event)`, PLACES), as the
owner asked (2026-12-22): Execute Macro runs on ONE client, picked by the macro's permission and
not by who moved the token, hence the hand-over by query. The sayings at the masks and on
Wongo's statue are Old Omuan until the GM switches them to German (0.35.0), the voice is German; buttons stay English.

Nangnang (0.34.0, the view works live and the owner loves it): regions `nangnang-*` show an EYE, never a window by themselves; the owner wants
players to walk about and click it. `lib/puzzle-room.mjs` turns one wide picture (100 degrees, rendered with Blender after
the owner's map) in CSS perspective; spots are percent of that picture, so new pictures need new outlines. Treasure is the
owner's REAL items (`lib/puzzle-loot.mjs`, world setting with copies), low values filled in by name, each there once.
The view turns by one step per frame (`turnHead`): a CSS transition on it was started anew by every mouse move, so the
picture stood still until the mouse did (live, 0.34.0; measured: 175 of 180 frames). Nothing in it may be animated inside the
SVG either, that paints the whole picture every frame. Escape closes what is in front, one thing at a time (owner, 0.34.1).
What is `gone` is public, who took it is not. Bags live in the shrine, never on the character sheet.

Wongo (0.35.0, not live yet; the owner asked for the same as Nangnang): regions `lion`, `boar`, `zebra`, `vulture` and
`wongo-statue`. The FACES look into the chamber at the statue; in the corridor one sees the hollow BACK with open eyes (the
owner, 2026-12-24; the book says the same). The words are carved in the pictures, Old Omuan in `base` and German in a cut-out over it
(`german`), so a changed saying needs a new render. The GM switches them (`translated` in the state, kept by a reset). Only the look
through the eyes is the move that counts for the curse. Pouring and taking the cube always ask first (`confirmMask`, in
`requestMove`, so in every window). The cube appears on the statue's HEAD. Which mask hangs in which corridor is an assumption (left to right: lion, boar, zebra, vulture).

The window measures itself against the screen on every change of size (`fit()`, 0.33.1) and never
trusts what it set before: the board was cut off until somebody resized it (live, 0.33.0), as
happens when Foundry sizes it once more after the first drawing (reproduced in a browser, the cause live is inferred). It fills 95% of the screen, up to twice its own size.

The window's first `sync()` runs inside `_replaceHTML`, before Foundry has put the element on
the page: `setPosition` throws there (live, 0.25.3/0.25.4: the window did not open while the
workshop was on the board). The owner wants the controls idiot-proof: as few as possible, the
players should think about the puzzle, never about the window.

## How to talk to the HUD

Put `flags["dnd5e-hud-to-rule-them-all"].restrictions = { blocked, exclusive, items,
note }` on the ActiveEffect. The HUD greys barred slots/items and shows a notice strip
with the effect name, `note`, and the restrictions in words (HUD 1.22.0+). Never import
HUD code; the flag is the whole contract.

Free uses (HUD 1.23.0+): `flags["dnd5e-hud-to-rule-them-all"].freeUses = { count, items,
limits, note }` on an effect makes the listed items (by identifier) cost no pool. The
HUD counts them in the combatant's economy flag, `freeUsed[effectId] = { n, by }`; this
module may READ that (Flurry of Blows does, for Hand of Healing), never write it.

The owner wants: the HUD stays a HUD (display, action counting); rules and automations
live here. The HUD's own automations (Fungal Infestation, Dark One's Blessing, Symbiotic
Entity, Wild Companion, Wild Shape uses, Action Surge) moved here with 0.3.0 / HUD 1.23.0.
Action Surge talks to the HUD through `flags[HUD].pools = { action: 1 }`. The
compendium `ta-class-features` is selectable as a source in CPR's Medkit (CPR 1.5.x reads
any compendium listed in its "Additional Compendiums" setting).

## Checks

- `node tools/verify.mjs` - parse, imports, every automation file listed, well-formed.
- `node tools/automation-test.mjs` - stubbed Foundry/dnd5e/Midi flows. When a live bug
  is found, reproduce the live hook order here first and make sure the old code fails.

## Releasing

- This repo: commits go straight to `main` (owner's choice).
- Releases are automatic (both repos, since 2026-12-18): `.github/workflows/release.yml`
  runs on every push to `main` that touches `module.json`. If `v<version>` has no tag
  yet, it runs the checks, stamps the URLs, builds the packs, zips, and creates tag +
  release (module.json, module.zip) itself. A version that already has a tag is skipped.
  So: bump `version` + `download` in `module.json` and push to main (HUD: merge the PR) -
  that is the release. Claude cannot push tags or create releases from a cloud session
  (git proxy 403, API blocked); it does not need to. Pushing a tag `vX.Y.Z` by hand still
  builds a release the old way (fallback; the owner's old PowerShell paste does that and
  skips tags that exist). If a release is missing, look at the Actions tab first.
- Tags are `vX.Y.Z`, never `v.X.Y.Z`: the workflow strips only the `v`, and `.1.21.0`
  broke Foundry's update check once.
- After a push, check the Actions run and the published `module.json` asset (version, HUD minimum).
- Keep `compatibility.verified` in line with the HUD (14.371 / dnd5e 6.1.2).
- Debugging in the owner's world: give a console snippet that reports through
  `ui.notifications.info(..., {permanent: true})` - one screenshot answers it.
