// ---- the page ----
const $ = (id) => document.getElementById(id);
const per = (v) => `${Math.round(v * 100)}%`;
const name = (b) => b.join(' × ');
const litres = (cc) => { const l = cc / 1000; return l < 10 ? l.toFixed(1) : String(Math.round(l)); };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** Real parcels, unpacked from bytes: [how many, [long, wide, high, count], …]. */
const parcels = (() => {
  const b = Uint8Array.from(atob(PARCELS), (c) => c.charCodeAt(0)), out = [];
  for (let i = 0; i < b.length; ) {
    let n = 0, s = 0;
    do { n |= (b[i] & 127) << s; s += 7; } while (b[i++] & 128);
    const row = [n];
    for (let k = b[i++]; k > 0; k--) { row.push([b[i], b[i + 1], b[i + 2], b[i + 3]]); i += 4; }
    out.push(row);
  }
  return out;
})();
const total = parcels.reduce((s, p) => s + p[0], 0);
let ready = null;
/** Every way each parcel can go. It takes a moment, so only when someone changes a size. */
const all = () => (ready ??= parcels.map(([count, ...things]) => ({ sizes: ways(things, SHELVES.longest).map((w) => w.size), count, full: things.reduce((s, t) => s + volume(t) * t[3], 0) })));

let many = 5, boxes = [], used = [], mine = false, parcel = null, room = 0;
const hero = turntable($('hero')), yours = turntable($('yours'));

function take(k) {
  many = k;
  const s = SHELVES.shelves[k - 1];
  boxes = s.boxes; used = s.used; room = s.air; mine = false;
  shelfUp();
}

function shelfUp(redraw = true) {
  $('manyo').textContent = many; $('many').value = many;
  $('air').innerHTML = `<b>${per(room)} air</b>That’s what you’d be posting with ${many === 1 ? 'one box size' : `these ${WORDS[many]} box sizes`}${many === 1 ? '. Add some more.' : '.'}`;
  const here = parcel ? choose(parcel.sizes, boxes) : -1;
  if (redraw) {
    const long = boxes.reduce((s, b) => s + b[0] + b[1] * 0.42 + 6, 0), zoom = innerWidth < 700 ? 2.3 : Math.min(3.4, Math.max(1.15, (many > 7 ? 1.5 : 1) * (Math.min(1220, innerWidth - 40) - boxes.length * 26) / long));
    $('rack').innerHTML = boxes.map((b, i) => `<figure data-i="${i}"><div class="stand">${carton(b, zoom)}</div><figcaption><div class="dims">${b.map((v, k) => `<input type="number" min="1" max="99" value="${v}" data-i="${i}" data-k="${k}" aria-label="Box ${i + 1}, ${['long', 'wide', 'high'][k]}">`).join('×')}</div><span class="share"></span></figcaption></figure>`).join('');
  }
  [...$('rack').children].forEach((f, i) => {
    f.classList.toggle('on', i === here);
    f.querySelector('.share').innerHTML = `${used[i] / total < 0.01 && used[i] ? 'Under 1' : Math.round((used[i] / total) * 100)} in 100 parcels<br><span class="here"${i === here ? '' : ' hidden'}>This parcel’s in here</span>`;
  });
  $('back').hidden = !mine;
  const theirs = SHELVES.shelves[many - 1];
  if (!mine) $('say').textContent = '';
  else {
    const lost = total - used.reduce((a, b) => a + b, 0), gap = (room - theirs.air) * 100;
    $('say').textContent = lost ? `${plural(lost.toLocaleString('en-CA'), 'parcel').replace(/^1 .*/, '1 parcel')} won’t go in any of these.` : gap < -0.005 ? `${(room * 100).toFixed(1)}% air. You beat the computer’s ${(theirs.air * 100).toFixed(1)}%!` : gap < 0.05 ? `${(room * 100).toFixed(1)}% air, the same as the computer’s.` : `Yours: ${(room * 100).toFixed(1)}% air. The computer’s: ${(theirs.air * 100).toFixed(1)}%.`;
  }
}
$('rack').addEventListener('change', (e) => {
  const { i, k } = e.target.dataset;
  if (i === undefined) return;
  const next = boxes.map((b) => [...b]);
  next[i][k] = Math.max(1, Math.min(99, Math.round(+e.target.value) || 1));
  boxes = next.map((b) => b.sort((x, y) => y - x)).sort((x, y) => volume(x) - volume(y));
  used = boxes.map(() => 0); mine = true;
  let space = 0, full = 0;
  for (const p of all()) { const at = choose(p.sizes, boxes); if (at < 0) continue; used[at] += p.count; space += p.count * volume(boxes[at]); full += p.count * p.full; }
  room = space ? 1 - full / space : 0;
  shelfUp(); pack(true); packYours();
});
$('back').addEventListener('click', () => { take(many); pack(true); packYours(); });
$('many').addEventListener('input', () => { take(+$('many').value); pack(true); packYours(); });

/** Someone's real parcel, picked as often as it was sent. */
function another() {
  let at = Math.random() * total, row;
  // Half the time one with a few things in, because they're better to look at.
  if (Math.random() < 0.5) { const few = parcels.filter((p) => p.slice(1).reduce((s, t) => s + t[3], 0) > 1); row = few[Math.floor(Math.random() * few.length)]; }
  else for (row of parcels) if ((at -= row[0]) < 0) break;
  open(row);
}
function open(row) {
  const list = ways(row.slice(1), SHELVES.longest);
  parcel = { things: row.slice(1), count: row[0], ways: list, sizes: list.map((w) => w.size) };
  shelfUp(false); pack();
}
function pack(quiet) {
  const at = choose(parcel.sizes, boxes), n = parcel.things.reduce((s, t) => s + t[3], 0), full = parcel.things.reduce((s, t) => s + volume(t) * t[3], 0);
  if (at < 0) { $('what').textContent = 'This one doesn’t go in any of the boxes.'; return; }
  const box = boxes[at], way = parcel.ways.find((w) => goesIn(w.size, box));
  hero.set({ box, tree: lay(way, box) }, quiet);
  const what = parcel.things.length === 1 ? `${n === 1 ? 'one thing' : `${n} the same`}, ${name(parcel.things[0].slice(0, 3))} cm${n > 1 ? ' each' : ''}` : `${n} things`;
  const text = `A real parcel: ${what}. It’s in the ${name(box)}, with ${litres(volume(box) - full)} litres of air.`;
  $('what').textContent = text; $('hero').setAttribute('aria-label', `An open box. ${text} The gaps are full of packing peanuts.`);
  [...$('rack').children].forEach((f, i) => f.classList.toggle('on', i === at));
  shelfUp(false);
}
$('next').addEventListener('click', another);

// ---- how many ----
function chart() {
  const S = SHELVES.shelves, x = (i) => 62 + i * 61, y = (l) => 372 - l * 1.55, full = S[0].litres * (1 - S[0].air);
  $('chart').innerHTML = `<path d="M50 372H790" stroke="#16130f" stroke-width="3"/>` + S.map((s, i) => `<g data-k="${i + 1}" role="button" tabindex="0" aria-label="${plural(i + 1, 'size')}, ${litres((s.litres - full) * 1000)} litres of air a parcel"><rect x="${x(i)}" y="${y(s.litres)}" width="48" height="${(s.litres - full) * 1.55}" fill="#fff" stroke="#16130f" stroke-width="2.5"/><rect x="${x(i)}" y="${y(full)}" width="48" height="${full * 1.55}" fill="#e2231a" stroke="#16130f" stroke-width="2.5"/><text x="${x(i) + 24}" y="${y(s.litres) - 9}" text-anchor="middle">${Math.round(s.litres - full)}</text><text x="${x(i) + 24}" y="396" text-anchor="middle">${i + 1}</text></g>`).join('') +
    `<text x="428" y="424" text-anchor="middle">Box sizes on the shelf</text><rect x="330" y="30" width="24" height="24" fill="#fff" stroke="#16130f" stroke-width="2.5"/><text x="364" y="48">Litres of air in the average parcel</text><rect x="330" y="66" width="24" height="24" fill="#e2231a" stroke="#16130f" stroke-width="2.5"/><text x="364" y="84">What’s actually being sent, ${Math.round(full)} litres</text>`;
  const cut = (a, b) => S[a - 1].litres - S[b - 1].litres;
  $('charttext').innerHTML = `<p>With one size, everything goes in a ${S[0].boxes[0][0]} cm cube. A second size gets rid of ${Math.round(cut(1, 2))} litres of that straight away.</p><p>Going from ${WORDS[5]} to ${WORDS[6]} gets rid of ${cut(5, 6).toFixed(1)}. From ${WORDS[11]} to ${WORDS[12]}, only ${cut(11, 12).toFixed(1)}. Every size takes up room and somebody has to pick the right one, so most places stop somewhere in the middle.</p><p>Going from ${WORDS[5]} to ${WORDS[8]} would save ${Math.round((cut(5, 8) * total) / 1e6 * 10) * 100} cubic metres over all ${Math.round(total / 1000)},000 parcels.</p>`;
}
const jump = (e) => { const g = e.target.closest('[data-k]'); if (!g) return; take(+g.dataset.k); pack(true); packYours(); scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
$('chart').addEventListener('click', jump);
$('chart').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jump(e); } });

// ---- yours ----
let things = [[24, 17, 8, 2], [30, 22, 3, 1], [12, 12, 10, 1]], steps = [], upto = 0;
const COLOURS = ['Blue', 'Yellow', 'Green', 'Purple', 'Orange', 'Teal', 'Pink', 'Olive'];
function rows() {
  $('things').innerHTML = things.map((t, i) => `<tr><td><i style="background:${INKS[i]}"></i></td>${t.map((v, k) => `<td><input type="number" min="1" max="${k < 3 ? 99 : 20}" value="${v}" data-i="${i}" data-k="${k}" aria-label="${COLOURS[i]}, ${['long', 'wide', 'high', 'how many'][k]}"></td>`).join('')}<td>${things.length > 1 ? `<button class="plain" data-x="${i}" aria-label="Take ${COLOURS[i].toLowerCase()} out">Take out</button>` : ''}</td></tr>`).join('');
  $('add').disabled = things.length >= 6;
}
function packYours() {
  const n = things.reduce((s, t) => s + t[3], 0), work = things.reduce((s, t) => s * (t[3] + 1), 1), full = things.reduce((s, t) => s + volume(t) * t[3], 0);
  const stop = (text) => { $('fit').textContent = text; $('steps').innerHTML = ''; steps = []; walk(0); };
  if (work > 700) return stop('That’s too many to work out here. Try fewer things.');
  const list = ways(things, 120), sizes = list.map((w) => w.size), at = choose(sizes, boxes), snug = list[0];
  if (!snug) return stop('That’s over a metre long however it’s packed. Best send it on its own.');
  const box = at < 0 ? snug.size : boxes[at], tree = lay(at < 0 ? snug : list.find((w) => goesIn(w.size, box)), box);
  $('fit').textContent = at < 0 ? `Too big for anything on the shelf. You’d need a ${name(box)}.` : `Use the ${name(box)}. It’ll be ${per(1 - full / volume(box))} air${volume(snug.size) < volume(box) * 0.97 ? `, and the snuggest box would be ${name(snug.size)}` : ''}.`;
  yours.set({ box, tree, numbers: true }, true);
  $('yours').setAttribute('aria-label', `An open ${name(box)} box with ${plural(n, 'thing')} in it.`);
  steps = leaves(tree).filter((l) => l.thing !== undefined);
  $('steps').innerHTML = steps.map((l, i) => { const [x, y, z] = l.at, side = x === 0 && y === 0 ? 'in the near corner' : x === 0 ? `on the left side, ${y} cm back` : y === 0 ? `on the right side, ${x} cm along` : `${x} cm along and ${y} cm back`; return `<li>${COLOURS[l.thing]}, ${z ? `${z} cm up` : 'on the bottom'}, ${side}. ${l.size[2]} cm stands upright${l.size[0] === l.size[1] ? '' : `, and the ${l.size[0]} cm side runs along the right`}.</li>`; }).join('') + '<li>Fill the gaps, then tape it shut.</li>';
  upto = steps.length + 1; walk(0);
}
function walk(by) {
  upto = Math.max(1, Math.min(steps.length + 1, upto + by));
  $('prev').disabled = upto <= 1 || !steps.length; $('on').disabled = upto > steps.length;
  if (by) yours.upto(upto > steps.length ? Infinity : upto);
  [...$('steps').children].forEach((li, i) => li.classList.toggle('now', i === upto - 1 && upto <= steps.length));
}
$('prev').addEventListener('click', () => walk(-1));
$('on').addEventListener('click', () => walk(1));
$('things').addEventListener('change', (e) => { const { i, k } = e.target.dataset; if (i === undefined) return; things[i][k] = Math.max(1, Math.min(+k < 3 ? 99 : 20, Math.round(+e.target.value) || 1)); e.target.value = things[i][k]; packYours(); });
$('things').addEventListener('click', (e) => { const i = e.target.dataset.x; if (i === undefined) return; things.splice(+i, 1); rows(); packYours(); });
$('add').addEventListener('click', () => { things.push([15, 10, 5, 1]); rows(); packYours(); $('things').lastElementChild.querySelector('input').focus(); });

// ---- your list ----
$('list').value = parcels.filter((p) => p.length === 2 && p[1][3] === 1 && p[0] > 60).slice(0, 40).map(([n, [a, b, c]]) => `${a}\t${b}\t${c}\t${n}`).join('\n');
$('want').addEventListener('input', () => { $('wanto').textContent = $('want').value; });
$('find').addEventListener('click', () => {
  const bad = [], list = [];
  $('list').value.split(/\r?\n/).forEach((line, i) => {
    const v = (line.match(/\d+(?:[.,]\d+)?/g) ?? []).map((t) => +t.replace(',', '.'));
    if (!line.trim()) return;
    const size = v.slice(0, 3).map(Math.ceil), n = v[3] === undefined ? 1 : Math.round(v[3]);
    if (v.length < 3 || v.length > 4 || size.some((s) => s < 1 || s > 300) || n < 1) bad.push(i + 1);
    else list.push({ sizes: [size.sort((x, y) => y - x)], count: n });
  });
  const note = bad.length ? `<p>Left out line${bad.length > 1 ? 's' : ''} ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? ' and more' : ''}. Each needs three sizes from 1 to 300.</p>` : '';
  if (!list.length || list.length > 5000) { $('found').innerHTML = `${note}<p>${list.length ? 'That’s over 5,000 lines. Try fewer.' : 'Nothing to work with yet.'}</p>`; return; }
  const k = Math.min(+$('want').value, new Set(list.map((p) => p.sizes[0].join())).size), best = shelf(list, k, { tries: Math.max(1500, Math.min(20000, Math.round(3e6 / list.length))) });
  const n = list.reduce((s, p) => s + p.count, 0), use = best.map(() => 0);
  let space = 0, full = 0;
  for (const p of list) { const i = choose(p.sizes, best); use[i] += p.count; space += p.count * volume(best[i]); full += p.count * volume(p.sizes[0]); }
  $('found').innerHTML = `${note}<table class="out"><thead><tr><th>Box</th><th>How many you’d use</th></tr></thead><tbody>${best.map((b, i) => `<tr><td><b>${name(b)}</b></td><td>${use[i].toLocaleString('en-CA')}</td></tr>`).join('')}</tbody></table><p style="margin-top:16px"><b>${per(1 - full / space)} air</b>, over ${n.toLocaleString('en-CA')} parcels.</p>`;
});

$('count').textContent = total.toLocaleString('en-CA');
$('wanto').textContent = $('want').value;
$('big').textContent = `${SHELVES.big.toLocaleString('en-CA')} more parcels had something over ${SHELVES.longest} cm long in them, or came to more than that together. Those are left out, because they’d go in their own wrapping.`;
rows();
take(5);
open(parcels.find((p) => p.slice(1).reduce((s, t) => s + t[3], 0) === 4 && p.length === 4 && volume(p[1]) > 1500) ?? parcels[0]);
packYours();
chart();
