// Pack the page into one file that opens anywhere: node boxes/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { pile } from './shelves.mjs';

const at = (name) => new URL(name, import.meta.url);
const text = (name) => readFileSync(at(name), 'utf8').replaceAll('\r\n', '\n');
const base64 = (name) => readFileSync(at(name)).toString('base64');

/** Parcels as bytes: how many (seven bits at a time), how many kinds of thing, then three sides and a count for each. */
function squash(rows) {
  const out = [];
  for (const [count, ...things] of rows) {
    if (!pile([[count, ...things]]).fits.length) continue;
    for (let n = count; ; n >>= 7) { out.push((n & 127) | (n > 127 ? 128 : 0)); if (n <= 127) break; }
    out.push(things.length, ...things.flat());
  }
  return Buffer.from(out).toString('base64');
}

let page = text('page/source.html');
for (const [key, value] of Object.entries({
  '@@TAPE@@': base64('page/Tape.woff2'),
  '@@TEXT@@': base64('page/Text400.woff2'),
  '@@BOLD@@': base64('page/Text700.woff2'),
  '@@SHELVES@@': JSON.stringify(JSON.parse(text('shelves.json'))),
  '@@PARCELS@@': squash(JSON.parse(text('parcels.json'))),
  '@@CODE@@': (text('pack.js') + text('page/draw.js') + text('page/page.js')).replace(/^export |^import .*\n/gm, ''),
}))
  page = page.replace(key, () => value);
writeFileSync(at('index.html'), page);
