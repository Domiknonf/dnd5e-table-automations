/**
 * One ActiveEffect change, written for the Foundry this runs on.
 *
 * Foundry 13 describes a change as { key, mode, value } with mode a number from
 * CONST.ACTIVE_EFFECT_MODES. Newer versions may describe it by a named `type`
 * instead. The effect's own schema is asked which of the two it has, so an
 * automation only ever says "add" or "multiply" and never touches the difference.
 *
 * TODO verify live on Foundry 14: `CONFIG.ActiveEffect.documentClass.schema.fields
 * .changes.element.fields` lists `mode` (or `type`), and an effect created through
 * here shows its changes on the effect's sheet.
 *
 * @param {string} key     The data path, "system.attributes.ac.bonus".
 * @param {"add"|"multiply"|"override"|"upgrade"|"downgrade"|"custom"} kind
 * @param {string|number} value
 */
export function change(key, kind, value) {
  const fields = CONFIG.ActiveEffect?.documentClass?.schema?.fields?.changes?.element?.fields ?? {};
  if (!("mode" in fields) && "type" in fields) return { key, type: kind, value: String(value) };
  const mode = CONST.ACTIVE_EFFECT_MODES?.[kind.toUpperCase()] ?? CONST.ACTIVE_EFFECT_MODES?.ADD ?? 2;
  return { key, mode, value: String(value) };
}

/** The one effect a given automation put on this creature, if it is there. */
export function effectFrom(actor, moduleId, automationId) {
  return [...(actor?.effects ?? [])]
    .find(effect => effect.flags?.[moduleId]?.automation === automationId) ?? null;
}

const effectFields = () => CONFIG.ActiveEffect?.documentClass?.schema?.fields ?? {};

/**
 * An effect's changes, `[key, kind, value]` each, where this Foundry keeps them: on the
 * effect itself (13), or under its `system` with a named type (14; dnd5e 6.0.6's own Hex
 * is written that way). Spread it into the effect's data.
 */
export function withChanges(list) {
  if ("changes" in effectFields()) return { changes: list.map(([key, kind, value]) => change(key, kind, value)) };
  return { system: { changes: list.map(([key, type, value]) => ({ key, type, value })) } };
}

/** So many seconds, as this Foundry writes a duration: `seconds` (13) or `value` + `units` (14). */
export function lasting(seconds) {
  return "value" in (effectFields().duration?.fields ?? {}) ? { value: seconds, units: "seconds" } : { seconds };
}
