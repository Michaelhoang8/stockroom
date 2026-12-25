// Work out the best box sizes for all the parcels, for one size up to twelve: node boxes/shelves.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { choose, shelf, volume, ways } from './pack.js';

export const LONGEST = 60;
const at = (name) => new URL(name, import.meta.url);

/** Everything that packs down to 60 cm or less on every side. The rest is too big for a shelf of boxes. */
export function pile(rows) {
  const fits = [];
  let big = 0;
  for (const [count, ...things] of rows) {
    const sizes = ways(things, LONGEST).map((w) => w.size);
    if (sizes.length) fits.push({ sizes, count, full: things.reduce((s, t) => s + volume(t) * t[3], 0) });
    else big += count;
  }
  return { fits, big };
}

export function measure(fits, boxes) {
  const used = boxes.map(() => 0);
  let space = 0, full = 0, parcels = 0;
  for (const p of fits) {
    const i = choose(p.sizes, boxes);
    if (i < 0) throw new Error('Something goes in no box');
    used[i] += p.count; space += p.count * volume(boxes[i]); full += p.count * p.full; parcels += p.count;
  }
  return { boxes, used, parcels, litres: space / parcels / 1000, air: 1 - full / space };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const { fits, big } = pile(JSON.parse(readFileSync(at('parcels.json'), 'utf8')));
  const [, , from = 1, to = 12, tries = 60000] = process.argv.map(Number), rows = [];
  for (let k = from; k <= to; k++) {
    const goes = [1, 2, 3].map((seed) => measure(fits, shelf(fits, k, { tries: k > 2 ? tries : 5000, seed })));
    const best = goes.reduce((a, b) => (b.litres < a.litres ? b : a));
    rows.push(best);
    console.log(k, goes.map((g) => g.litres.toFixed(3)).join(' '), best.boxes.map((b) => b.join('×')).join('  '));
  }
  writeFileSync(at(from > 1 || to < 12 ? `../.runtime/shelves-${from}.json` : 'shelves.json'), JSON.stringify({ longest: LONGEST, big, shelves: rows.map(({ boxes, used, litres, air }) => ({ boxes, used, litres: +litres.toFixed(4), air: +air.toFixed(5) })) }, null, 1) + '\n');
}
