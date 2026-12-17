/**
 * A feature by its dnd5e identifier. item.identifier is dnd5e's getter: the explicit
 * identifier, or the slugified name when there is none - so a hand-made "Shock
 * Susceptibility" on a homebrew statblock is found as well as the compendium one.
 * The same lookup the HUD's own automations use.
 */
export function featureOf(actor, identifier) {
  return actor?.items?.find(item => item.identifier === identifier) ?? null;
}

/** What the table calls this creature: the token's name for an unlinked one. */
export function displayName(actor) {
  return actor?.token?.name ?? actor?.name ?? "";
}

/**
 * A chat line for the GMs only - a monster's numbers (its AC dropping by 2) are the
 * GM's to reveal. Spoken by the creature, so the chat log shows whose it is.
 */
export function whisperToGM(actor, content) {
  const whisper = game.users.filter(user => user.isGM).map(user => user.id);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor, token: actor?.token ?? undefined }),
    whisper,
    content
  });
}

/**
 * The combatant a creature fights as in the running encounter, or null. The token
 * first - five unlinked goblins share an actor id - then the actor. The same lookup the
 * HUD makes, so both read the same combatant's flags.
 */
export function combatantOf(actor) {
  const combat = game.combat;
  if (!actor || !combat) return null;
  const tokenId = actor.token?.id ?? actor.getActiveTokens?.(false, true)?.[0]?.id;
  return combat.combatants.find(c => tokenId && c.tokenId === tokenId)
    ?? combat.combatants.find(c => c.actor?.uuid === actor.uuid)
    ?? null;
}

/**
 * The one client that ends something for a creature: the active GM's, or without a
 * GM online the first of its owners who is (by user id, so every client agrees).
 */
export function whoEnds(actor) {
  const gm = game.users?.activeGM ?? null;
  if (gm) return gm;
  return (game.users ?? [])
    .filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"))
    .sort((a, b) => a.id.localeCompare(b.id))[0] ?? null;
}
