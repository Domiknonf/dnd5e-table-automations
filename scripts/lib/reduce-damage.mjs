/**
 * Taking a flat amount off an attack's damage in Midi QoL's damage entry, at
 * `midi-qol.preTargetDamageApplication` (before it is applied).
 *
 * A reduction comes BEFORE Resistance and Vulnerability (2024: adjustments first), so it is
 * taken from the damage as rolled and the multiplier applied again: 14 slashing, resisted
 * to 7, reduced by 10 leaves 2, not 0. Midi works out the hit points once more from
 * `damageDetail` when it applies them and complains when `hpDamage` disagrees, so both are
 * kept in step (Midi 13.0.73 GMAction createReverseDamageCard, 14.6.15 hpChangeFromDetail).
 */

const NOT_DAMAGE = new Set(["temphp", "healing", "maximum", "vitality", "midi-none"]);
const isDamage = (d) => !NOT_DAMAGE.has(d.type) && !d.active?.absorption && !d.active?.type?.absorption;
const sum = (list) => list.reduce((total, d) => total + (Number(d.value) || 0), 0);

/** The damage in the entry, after Resistance and the like, never below 0. */
export function damageIn(ditem) {
  return Math.max(0, Math.floor(sum((ditem?.damageDetail ?? []).filter(isDamage))));
}

/** One entry's damage before its multiplier: as rolled if that is known for certain. */
function beforeMultiplier(d, multiplier, ditem) {
  const same = (list) => (list ?? []).filter(o => o.type === d.type);
  const raw = same(ditem.rawDamageDetail);
  if (raw.length === 1 && same(ditem.damageDetail).length === 1
    && Math.trunc(raw[0].value * multiplier) === Math.trunc(d.value)) return raw[0].value;
  return d.value / multiplier;
}

/** Take up to `amount` off. Returns what was not needed. */
export function reduceDamage(ditem, amount, hp, reason = "") {
  let left = Math.max(0, Number(amount) || 0);
  let taken = 0;
  let takenRaw = 0;
  for (const d of ditem.damageDetail ?? []) {
    if (left <= 0) break;
    const multiplier = Number(d.active?.multiplier ?? 1);
    if (!isDamage(d) || !(d.value > 0) || !(multiplier > 0)) continue;
    const raw = beforeMultiplier(d, multiplier, ditem);
    const cut = Math.min(raw, left);
    const after = cut >= raw ? 0 : Math.trunc((raw - cut) * multiplier);
    left -= cut;
    takenRaw += cut;
    taken += d.value - after;
  }
  if (!takenRaw) return left;
  const less = (value) => ({ value: -value, type: "none", active: { multiplier: 1 }, properties: new Set() });
  ditem.damageDetail.push(less(taken));
  ditem.rawDamageDetail?.push?.(less(takenRaw));
  if (reason) ditem.details?.push?.(reason);

  const healing = sum(ditem.damageDetail.filter(d => d.type === "healing" || d.active?.absorption || d.active?.type?.absorption));
  const granted = sum(ditem.damageDetail.filter(d => d.type === "temphp"));
  const total = Math.max(0, sum(ditem.damageDetail.filter(isDamage)));
  const change = total + healing > 0 ? Math.floor(total + healing) : Math.ceil(total + healing);
  const temp = Number(hp.temp) || 0;
  const fromTemp = change > 0 ? Math.min(temp, change) : 0;
  const missing = Number(hp.damage ?? (hp.effectiveMax ?? hp.max ?? hp.value) - hp.value) || 0;
  const hpDamage = Math.max(-missing, Math.min(hp.value, change - fromTemp));
  const newTempHP = Math.max(temp - fromTemp, granted);
  Object.assign(ditem, {
    totalDamage: total, healingAdjustedTotalDamage: change,
    hpDamage, newHP: hp.value - hpDamage, tempDamage: temp - newTempHP, newTempHP
  });
  return left;
}
