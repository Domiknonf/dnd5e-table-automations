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
