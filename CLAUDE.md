# Notes for Claude: dnd5e-table-automations

Foundry VTT module: a grab bag of D&D 5e rule automations, each one file in
`scripts/automations/` plus one line in `scripts/automations/index.mjs`. Requires the
HUD module `dnd5e-hud-to-rule-them-all` (same owner). README.md explains the shape of
an automation and the helpers in `scripts/lib/`.

## The table this runs at

- Foundry 14.371, dnd5e 6.1.2, **Midi QoL** (applies damage automatically), DAE,
  Times Up, Automated Animations. The owner is the GM, plays on Windows 11.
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
- Froghemoth: Shock Susceptibility works end to end in the owner's world (0.2.1).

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
Action Surge talks to the HUD through `flags[HUD].pools = { action: 1 }`. Planned: make
this module selectable as a source in CPR's Medkit (CPR 1.5.x reads any compendium listed
in its "Additional Compendiums" setting).

## Checks

- `node tools/verify.mjs` - parse, imports, every automation file listed, well-formed.
- `node tools/automation-test.mjs` - stubbed Foundry/dnd5e/Midi flows. When a live bug
  is found, reproduce the live hook order here first and make sure the old code fails.

## Releasing

- This repo: commits go straight to `main` (owner's choice).
- Claude **cannot push tags** from a cloud session (git proxy 403), and creating
  releases via the API is blocked too. The owner tags with a PowerShell paste
  (Windows PowerShell 5.1: no `&&`). It reads the version from `module.json` on
  `origin/main` of both repos and pushes `v<version>` where missing - so: bump
  `version` + `download` in `module.json`, push to main, then ask the owner to run it:

```powershell
foreach ($repo in "dnd5e-hud-to-rule-them-all", "dnd5e-table-automations") {
  $dir = "C:\Users\Dominik\Desktop\$repo"
  Write-Host "`n== $repo" -ForegroundColor Cyan
  git -C $dir fetch origin --quiet
  if ($LASTEXITCODE -ne 0) { Write-Host "Fetch fehlgeschlagen - abgebrochen." -ForegroundColor Red; break }
  $version = ((git -C $dir show origin/main:module.json) -join "`n" | ConvertFrom-Json).version
  if ($version -notmatch '^\d+\.\d+\.\d+$') { Write-Host "Version '$version' ist kein x.y.z - abgebrochen." -ForegroundColor Red; break }
  $tag = "v$version"
  if (git -C $dir ls-remote --tags origin "refs/tags/$tag") { Write-Host "$tag gibt es schon - nichts zu tun." -ForegroundColor Yellow; continue }
  git -C $dir tag -f $tag origin/main | Out-Null
  git -C $dir push origin $tag
  if ($LASTEXITCODE -ne 0) { Write-Host "Push von $tag fehlgeschlagen - abgebrochen." -ForegroundColor Red; break }
  Write-Host "$tag gepusht: https://github.com/Domiknonf/$repo/releases/tag/$tag" -ForegroundColor Green
}
```

- Tags are `vX.Y.Z`, never `v.X.Y.Z`: the workflow strips only the `v`, and `.1.21.0`
  broke Foundry's update check once.
- After a release, check the published `module.json` asset (version, HUD minimum).
- Keep `compatibility.verified` in line with the HUD (14.371 / dnd5e 6.1.2).
- Debugging in the owner's world: give a console snippet that reports through
  `ui.notifications.info(..., {permanent: true})` - one screenshot answers it.
