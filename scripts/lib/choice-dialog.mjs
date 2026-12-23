/**
 * The look of every question this module asks at the table (on-hit techniques,
 * Deflect Attacks, Uncanny Metabolism): one card per option - icon, name, cost, what
 * it does in plain numbers - a points bar on top, and options that cannot be taken
 * greyed out with the reason. The stylesheet is put into the page's <head> once, from
 * here, scoped to `.ta-choice` - NOT as a <style> inside the dialog's content: Foundry's
 * DialogV2 drops that (live, 0.5.1: full-size icons, word-per-line text). Sizes that
 * matter carry !important, because core's own rules for dialog inputs and images are
 * at least as specific.
 */

export const esc = (t) => (foundry.utils.escapeHTML ?? Handlebars.escapeExpression)(String(t ?? ""));

const CSS = `
.ta-choice { display: flex; flex-direction: column; gap: 8px; margin: 2px 0 6px; }
.ta-choice .ta-head { display: flex; align-items: center; gap: 10px; }
.ta-choice .ta-head > img { width: 40px !important; height: 40px !important; flex: none; max-width: none; border-radius: 6px; border: 1px solid var(--color-border-light-2, #7a7971); object-fit: cover; }
.ta-choice .ta-head .ta-title { font-weight: 700; font-size: 1.05em; line-height: 1.2; }
.ta-choice .ta-head .ta-sub { opacity: .75; font-size: .9em; }
.ta-choice .ta-points { margin-left: auto; text-align: right; font-size: .85em; white-space: nowrap; }
.ta-choice .ta-pips { display: flex; gap: 3px; justify-content: flex-end; margin-top: 3px; }
.ta-choice .ta-pip { width: 10px; height: 10px; border-radius: 50%; background: #3fb6d6; box-shadow: 0 0 0 1px rgba(0,0,0,.35) inset; }
.ta-choice .ta-pip.spent { background: transparent; box-shadow: 0 0 0 1px rgba(127,127,127,.7) inset; }
.ta-choice .ta-pip.pending { background: #e0a33a; }
.ta-choice .ta-opt { display: grid !important; margin: 0; grid-template-columns: 36px 1fr auto; gap: 4px 10px; align-items: center;
  padding: 7px 10px; border-radius: 8px; border: 1px solid rgba(127,127,127,.35); cursor: pointer; position: relative; }
.ta-choice .ta-opt:hover { border-color: rgba(127,127,127,.8); }
.ta-choice .ta-opt:has(input:checked) { border-color: #3fb6d6; background: rgba(63,182,214,.12); }
.ta-choice .ta-opt > input[type] { position: absolute !important; opacity: 0 !important; width: 1px !important; height: 1px !important; margin: 0 !important; pointer-events: none; }
.ta-choice .ta-opt > img { width: 36px !important; height: 36px !important; max-width: none; margin: 0; border-radius: 6px; border: none; grid-row: span 2; object-fit: cover; }
.ta-choice .ta-opt .ta-name { font-weight: 700; }
.ta-choice .ta-opt .ta-effect { grid-column: 2 / 4; font-size: .9em; opacity: .85; }
.ta-choice .ta-opt .ta-cost { font-size: .8em; font-weight: 700; padding: 1px 7px; border-radius: 10px;
  background: rgba(63,182,214,.2); color: inherit; white-space: nowrap; }
.ta-choice .ta-opt .ta-cost.free { background: rgba(127,127,127,.2); }
.ta-choice .ta-opt .ta-check { position: absolute; top: 6px; right: 8px; opacity: 0; color: #3fb6d6; }
.ta-choice .ta-opt:has(input:checked) .ta-check { opacity: 1; }
.ta-choice .ta-opt:has(input:checked) .ta-cost { visibility: hidden; }
.ta-choice .ta-opt.sub { margin-left: 46px; padding: 5px 10px; grid-template-columns: 1fr auto; }
.ta-choice .ta-opt.sub .ta-effect { grid-column: 1 / 3; }
.ta-choice .ta-opt.off, .ta-choice .ta-opt:has(input:disabled) { opacity: .45; cursor: not-allowed; }
.ta-choice .ta-opt .ta-why { grid-column: 2 / 4; font-size: .8em; font-style: italic; }
.ta-choice .ta-scroll { display: flex; flex-direction: column; gap: 8px; max-height: 50vh; overflow-y: auto; padding-right: 4px; }
.ta-choice .ta-hint { font-size: .85em; opacity: .75; }
.ta-choice .ta-roll-line { line-height: 1.4; }
.ta-choice .ta-verdict { font-size: 1.5em; font-weight: 700; text-align: center; margin: 4px 0 0; }
.ta-choice .ta-roll-line.ta-sub, .ta-choice .ta-roll-line .ta-sub { opacity: .7; font-size: .9em; }
.ta-choice .ta-dice { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.ta-choice .ta-die { position: relative; margin: 0; cursor: pointer; }
.ta-choice .ta-die > input { position: absolute !important; opacity: 0 !important; width: 1px !important; height: 1px !important; margin: 0 !important; pointer-events: none; }
.ta-choice .ta-die > span { display: flex; flex-direction: column; align-items: center; justify-content: center; min-width: 38px; height: 40px;
  padding: 0 4px; border-radius: 8px; border: 1px solid rgba(127,127,127,.45); font-weight: 700; font-size: 1.1em; line-height: 1; }
.ta-choice .ta-die > span small { font-weight: 400; font-size: .65em; opacity: .7; margin-top: 2px; }
.ta-choice .ta-die:hover > span { border-color: rgba(127,127,127,.9); }
.ta-choice .ta-die:has(input:checked) > span { border-color: #3fb6d6; background: rgba(63,182,214,.18); }
.ta-three .form-footer { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.ta-three .form-footer > button { width: 100%; margin: 0; }
`;

/** The heading: who did what, with a picture, and the points bar if there is one. */
export function header({ img, title, sub, points = null }) {
  const bar = points ? `<div class="ta-points">${esc(points.label ?? "Focus Points")}: <strong data-ta-left>${points.left}</strong> / ${points.max}
      <div class="ta-pips" data-ta-pips>${Array.from({ length: points.max }, (_, i) =>
        `<span class="ta-pip ${i < points.left ? "" : "spent"}"></span>`).join("")}</div></div>` : "";
  return `<div class="ta-head">${img ? `<img src="${esc(img)}" width="40" height="40" alt="">` : ""}
    <div><div class="ta-title">${title}</div>${sub ? `<div class="ta-sub">${sub}</div>` : ""}</div>${bar}</div>`;
}

/**
 * One option. `type` is "checkbox" or "radio"; `cost` a number of points (0 shows
 * "Free"), or a string; `why` greys it out and says why.
 */
export function option({ type = "checkbox", name, value = "on", img, title, effect, cost = null, checked = false, why = null, sub = false, costLabel = "FP" }) {
  const costText = cost === null ? "" : typeof cost === "number"
    ? `<span class="ta-cost ${cost ? "" : "free"}">${cost ? `${cost} ${esc(costLabel)}` : "Free"}</span>` : `<span class="ta-cost free">${esc(cost)}</span>`;
  return `<label class="ta-opt ${sub ? "sub" : ""} ${why ? "off" : ""}">
    <input type="${type}" name="${esc(name)}" value="${esc(value)}" data-ta-cost="${typeof cost === "number" ? cost : 0}"
      ${checked && !why ? "checked" : ""} ${why ? "disabled" : ""}>
    ${img && !sub ? `<img src="${esc(img)}" width="36" height="36" alt="">` : ""}
    <span class="ta-name">${title}</span>${costText}
    <i class="fa-solid fa-circle-check ta-check"></i>
    ${effect ? `<span class="ta-effect">${effect}</span>` : ""}
    ${why ? `<span class="ta-why">${esc(why)}</span>` : ""}
  </label>`;
}

/** The stylesheet, into the page once. */
export function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById("ta-choice-styles")) return;
  const style = document.createElement("style");
  style.id = "ta-choice-styles";
  style.textContent = CSS;
  document.head.append(style);
}

/** The whole body: heading, options, an optional hint line. */
export function body(head, options, hint = "") {
  ensureStyles();
  return `<div class="ta-choice">${head}${options.join("")}${hint ? `<div class="ta-hint">${hint}</div>` : ""}</div>`;
}

/**
 * DialogV2 `render` callback: keeps the points honest while the player ticks. Pips
 * about to be spent turn amber; once the points are all spoken for, the other paid
 * options are disabled. `requires` maps a dependent input to the one it needs
 * (Physician's Touch needs Hand of Harm).
 */
export function budget(left, requires = {}) {
  return (event, dialog) => {
    const root = dialog?.element ?? event?.target?.element;
    const form = root?.querySelector?.("form") ?? root;
    if (!form) return;
    const inputs = [...form.querySelectorAll("input[data-ta-cost]")];
    const update = () => {
      const spent = inputs.filter(i => i.checked).reduce((n, i) => n + Number(i.dataset.taCost || 0), 0);
      for (const i of inputs) {
        if (i.dataset.taFixed === undefined) i.dataset.taFixed = i.disabled ? "1" : "";
        const cost = Number(i.dataset.taCost || 0);
        let off = i.dataset.taFixed === "1" || (!i.checked && cost > 0 && spent + cost > left);
        const need = requires[i.name];
        if (need) {
          const parent = form.querySelector(`input[name="${need}"]`);
          if (!parent?.checked) off = true;
        }
        i.disabled = off;
      }
      root.querySelectorAll("[data-ta-pips] .ta-pip").forEach((pip, n) => {
        pip.classList.toggle("pending", n >= left - spent && n < left);
      });
    };
    form.addEventListener("change", update);
    update();
  };
}
