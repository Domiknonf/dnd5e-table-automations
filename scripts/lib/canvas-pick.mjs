/**
 * Ties a dialog's radio list of tokens to the canvas, so the player sees WHICH token
 * an option means and may pick on the map instead:
 *
 * - the ticked option is this user's target on the canvas (the target marker), and
 *   the canvas pings it whenever the choice changes;
 * - targeting one of the listed tokens on the canvas (T, or a double right-click)
 *   ticks its option.
 *
 * Only on the client that shows the dialog, and only while its canvas shows the scene
 * the tokens are on. The user's own targets come back when the dialog closes.
 *
 * @param {HTMLElement} root   The dialog's element.
 * @param {object} options
 * @param {string} options.sceneId
 * @param {string} [options.name]  The radio group's name.
 * @returns {() => void}  Undo: call it once the dialog is closed.
 */
export function linkToCanvas(root, { sceneId, name = "target" } = {}) {
  const layer = globalThis.canvas?.tokens;
  if (!root || !layer || canvas.scene?.id !== sceneId) return () => {};
  const before = [...(game.user.targets ?? [])].map(t => t.id);
  const radios = () => [...root.querySelectorAll(`input[type=radio][name="${name}"]`)];
  let quiet = false;

  const aim = (id, ping = true) => {
    const token = layer.get(id);
    if (!token) return;
    quiet = true;
    try {
      if (layer.setTargets) layer.setTargets([id]);
      else token.setTarget?.(true, { releaseOthers: true, groupSelection: false });
    } finally {
      quiet = false;
    }
    if (ping) canvas.ping?.(token.center);
  };

  const onChange = (event) => {
    if (event.target?.name === name && event.target.checked) aim(event.target.value);
  };
  root.addEventListener("change", onChange);

  const hook = Hooks.on("targetToken", (user, token, targeted) => {
    if (quiet || !targeted || user !== game.user) return;
    const radio = radios().find(r => r.value === token.id && !r.disabled);
    if (!radio) return;
    radio.checked = true;
    aim(token.id, false);
  });

  const first = radios().find(r => r.checked);
  if (first) aim(first.value);

  return () => {
    root.removeEventListener("change", onChange);
    Hooks.off("targetToken", hook);
    quiet = true;
    try {
      if (layer.setTargets) layer.setTargets(before);
      else {
        for (const t of [...game.user.targets]) t.setTarget(false, { releaseOthers: false, groupSelection: true });
        for (const id of before) layer.get(id)?.setTarget(true, { releaseOthers: false, groupSelection: true });
      }
    } catch (err) {
      console.warn("dnd5e-table-automations | could not restore your targets", err);
    }
  };
}

/** "Goblin", "Goblin", "Ogre" -> "Goblin 1", "Goblin 2", "Ogre": a list tells them apart. */
export function numberDuplicates(list, key = "name") {
  const count = new Map();
  for (const item of list) count.set(item[key], (count.get(item[key]) ?? 0) + 1);
  const seen = new Map();
  return list.map(item => {
    if (count.get(item[key]) < 2) return item;
    const n = (seen.get(item[key]) ?? 0) + 1;
    seen.set(item[key], n);
    return { ...item, [key]: `${item[key]} ${n}` };
  });
}
