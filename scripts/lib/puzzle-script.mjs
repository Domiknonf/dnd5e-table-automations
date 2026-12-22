/**
 * Writing nobody at the table can read: a made-up flowing script, drawn, so that no font
 * has to come along. A consonant is a stem with one or two bows, a vowel a mark over it.
 * The same letter always looks the same, so it reads as writing and not as ornament.
 */

const BOW = 8;               // px, width of one bow
const GAP = 5;
const LINE = 38;

// Per consonant: how far the stem goes (up, short, down), and its bows: ")" right of the
// stem, "(" left of it, "|" at the end closes the last one.
const LETTERS = {
  b: "up )", c: "short (", d: "up ))", f: "down ))", g: "down (", h: "up (", j: "down ((", k: "up (|",
  l: "short ()", m: "short ))|", n: "short ))", p: "down )", q: "down )|", r: "short )", s: "down (|",
  t: "up )|", v: "down ))|", w: "up ((", x: "up ((|", y: "short ((", z: "short (|"
};
const STEMS = { up: [2, 22], short: [11, 22], down: [11, 32] };
const MARKS = {
  a: "M-3 6h.1M0 3h.1M3 6h.1", e: "M-1.5 7L2 2", i: "M0 5h.1", o: "M-1.5 7q5-1 2.5-5q-3-1-3 1", u: "M1.5 7q-5-1-2.5-5q3-1 3 1"
};

/** One word: its path, and how wide it is. */
function word(letters) {
  let d = "", x = 0, middle = null;
  const mark = (vowel) => {
    if (middle === null) { d += `M${x} 11v11`; middle = x; x += GAP; }        // a vowel without a consonant
    d += MARKS[vowel].replaceAll(/M(-?[\d.]+)/g, (_, at) => `M${Number(at) + middle}`).replace(/L(-?[\d.]+)/, (_, at) => `L${Number(at) + middle}`);
    middle = null;
  };
  for (const letter of letters) {
    if (MARKS[letter]) { mark(letter); continue; }
    const [stem, bows] = LETTERS[letter]?.split(" ") ?? [];
    if (!stem) continue;
    const [top, bottom] = STEMS[stem];
    const closed = bows.endsWith("|");
    const left = bows.split("(").length - 1, right = bows.split(")").length - 1;
    const at = x + left * BOW;
    d += `M${at} ${top}V${bottom}`;
    for (let i = 0; i < left; i++) d += `M${at - i * BOW} 20q-3 4-6.5 1q-3-5 0-9q3-2 6.5 1`;
    for (let i = 0; i < right; i++) d += `M${at + i * BOW} 13q3-4 6.5-1q3 5 0 9q-3 2-6.5-1`;
    if (closed) d += `M${x} 25h${(left + right) * BOW}`;
    middle = x + ((left + right) * BOW) / 2;
    x += (left + right) * BOW + GAP;
  }
  return { d, width: x };
}

/** A text in that script as SVG, broken into lines of about `width` px. */
export function scriptSVG(text, width) {
  const lines = [[]];
  let x = 0;
  for (const { d, width: w } of text.toLowerCase().split(/\s+/).map(word).filter(w => w.d)) {
    if (x && x + w > width) { lines.push([]); x = 0; }
    lines.at(-1).push({ d, x });
    x += w + 9;
    lines.at(-1).width = x - 9 - GAP;
  }
  const drawn = lines.map((line, i) => `<g transform="translate(${(width - line.width) / 2} ${i * LINE})">${
    line.map(w => `<path transform="translate(${w.x})" d="${w.d}"/>`).join("")}</g>`).join("");
  // Twice, a little apart: the strokes swell like those of a broad pen.
  return `<svg viewBox="-2 0 ${width + 4} ${lines.length * LINE}" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" transform="skewX(-9) translate(4)">
    ${drawn}<g transform="translate(.9 -.5)">${drawn}</g></g></svg>`;
}
