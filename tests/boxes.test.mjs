import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { choose, goesIn, lay, leaves, shelf, volume, ways } from '../boxes/pack.js';
import { measure, pile } from '../boxes/shelves.mjs';

const at = (name) => new URL(`../boxes/${name}`, import.meta.url);
const read = (name) => readFileSync(at(name), 'utf8').replaceAll('\r\n', '\n');
const rows = JSON.parse(read('parcels.json')), saved = JSON.parse(read('shelves.json'));

test('packed things stay in the box, keep their size and never overlap', () => {
  let checked = 0;
  for (const [, ...things] of rows.filter((r) => r.length > 2 || r[1][3] > 1).filter((_, i) => i % 9 === 0))
    for (const way of ways(things, 60).slice(0, 3)) {
      const box = way.size.map((v, i) => v + [3, 0, 5][i]), all = leaves(lay(way, box)), put = all.filter((l) => l.thing !== undefined);
      const want = things.flatMap((t, i) => Array(t[3]).fill(`${i}:${t.slice(0, 3)}`)).sort();
      assert.deepEqual(put.map((l) => `${l.thing}:${[...l.size].sort((a, b) => b - a)}`).sort(), want);
      // Things and gaps together fill the box exactly, so with no overlaps nothing is missing.
      assert.equal(all.reduce((s, l) => s + volume(l.size), 0), volume(box));
      for (const [i, a] of all.entries()) {
        for (const k of [0, 1, 2]) assert.ok(a.at[k] >= 0 && a.at[k] + a.size[k] <= box[k]);
        for (const b of all.slice(i + 1)) assert.ok([0, 1, 2].some((k) => a.at[k] + a.size[k] <= b.at[k] || b.at[k] + b.size[k] <= a.at[k]));
      }
      checked++;
    }
  assert.ok(checked > 300);
});

test('no way of packing is bigger than another in every direction', () => {
  for (const things of [[[10, 7, 3, 4]], [[24, 17, 8, 2], [30, 22, 3, 1], [12, 12, 10, 1]]]) {
    const sizes = ways(things).map((w) => w.size);
    sizes.forEach((a, i) => sizes.forEach((b, j) => i !== j && assert.ok(!goesIn(a, b))));
  }
});

test('eight cubes make a bigger cube, a row, and slabs', () => {
  const sizes = ways([[5, 5, 5, 8]]).map((w) => w.size.join());
  assert.deepEqual(sizes.sort(), ['10,10,10', '15,15,5', '20,10,5', '40,5,5']);
});

test('the numbers on the page add up again from the parcels', () => {
  const { fits, big } = pile(rows);
  assert.equal(big, saved.big);
  assert.equal(saved.shelves.length, 12);
  saved.shelves.forEach((s, i) => {
    assert.equal(s.boxes.length, i + 1);
    const m = measure(fits, s.boxes);
    assert.deepEqual(m.used, s.used);
    assert.ok(Math.abs(m.litres - s.litres) < 1e-3 && Math.abs(m.air - s.air) < 1e-4);
    if (i) assert.ok(s.litres < saved.shelves[i - 1].litres);
  });
});

test('the search finds the best two sizes when every pair can be tried', () => {
  let r = 5;
  const random = (n) => (r = (r * 48271) % 2147483647) % n;
  for (let go = 0; go < 6; go++) {
    const list = Array.from({ length: 9 }, () => ({ sizes: [[1 + random(20), 1 + random(20), 1 + random(20)].sort((a, b) => b - a)], count: 1 + random(9) }));
    const cost = (boxes) => list.reduce((s, p) => { const i = choose(p.sizes, boxes); return s + (i < 0 ? Infinity : p.count * volume(boxes[i])); }, 0);
    // The best box for any group is just big enough for it, so trying every way to split them in two tries every pair worth having.
    const around = (g) => [0, 1, 2].map((k) => Math.max(...g.map((p) => p.sizes[0][k])));
    let best = Infinity;
    for (let g = 1; g < 511; g++) best = Math.min(best, cost([around(list.filter((_, i) => (g >> i) & 1)), around(list.filter((_, i) => !((g >> i) & 1)))].sort((a, b) => volume(a) - volume(b))));
    assert.equal(cost(shelf(list, 2, { tries: 6000 })), best);
  }
});

test('the committed page is current', () => {
  const before = read('index.html');
  execFileSync(process.execPath, [fileURLToPath(at('build.mjs'))]);
  assert.equal(read('index.html'), before);
  assert.ok(!/@@[A-Z]+@@|https?:\/\/(?!www\.w3\.org)/.test(before));
});
