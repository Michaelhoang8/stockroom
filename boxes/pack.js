// Put things in a box, and work out which few box sizes suit a lot of parcels.
// Every size is whole centimetres, longest side first.

const bySize = (a, b) => b - a;
export const volume = ([a, b, c]) => a * b * c;
export const goesIn = (size, box) => size[0] <= box[0] && size[1] <= box[1] && size[2] <= box[2];

/** Keep a way only if nothing we have is as small in every direction. */
function keep(list, way) {
  for (const w of list) if (goesIn(w.size, way.size)) return;
  let n = 0;
  for (const w of list) if (!goesIn(way.size, w.size)) list[n++] = w;
  list.length = n;
  list.push(way);
}

/**
 * Every useful way to pack some things together, as the size of the block they make.
 * things: [[a, b, c, how many], …]. Blocks are only ever put side by side or on top of each other,
 * which is how people pack, so a way can be read back as a list of steps.
 */
export function ways(things, longest = 1000) {
  const counts = things.map((t) => t[3] ?? 1), step = counts.map((_, i) => counts.slice(0, i).reduce((p, c) => p * (c + 1), 1));
  const total = counts.reduce((p, c) => p * (c + 1), 1), found = Array.from({ length: total }, () => []);
  things.forEach((t, i) => { const size = t.slice(0, 3).sort(bySize); if (size[0] <= longest) found[step[i]].push({ size, thing: i }); });
  for (let all = 1; all < total; all++) {
    for (let some = 1; some * 2 <= all; some++) {
      if (counts.some((c, i) => Math.floor(some / step[i]) % (c + 1) > Math.floor(all / step[i]) % (c + 1))) continue;
      for (const one of found[some]) for (const two of found[all - some])
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
          const long = one.size[i] + two.size[j];
          if (long > longest) continue;
          const [p, q] = one.size.filter((_, k) => k !== i), [r, s] = two.size.filter((_, k) => k !== j);
          keep(found[all], { size: [long, Math.max(p, r), Math.max(q, s)].sort(bySize), long, parts: [[one, i], [two, j]] });
        }
    }
  }
  return found[total - 1].sort((a, b) => volume(a.size) - volume(b.size));
}

/**
 * Where everything goes. Gives back a tree: { at, size, thing } for a thing, { at, size, empty } for a gap,
 * and { cut, at, size, first, second } where a straight cut splits the space in two.
 */
export function lay(way, box) {
  const gap = (at, size, inner) => {
    // Cut the leftover off one side at a time: right, back, then top.
    for (const k of [0, 1, 2]) if (size[k] > inner.size[k]) {
      const small = [...size], rest = [...size], from = [...at];
      small[k] = inner.size[k]; rest[k] -= inner.size[k]; from[k] += inner.size[k];
      return { cut: k, at, size, first: gap(at, small, inner), second: { at: from, size: rest, empty: true } };
    }
    return place(inner.way, at, inner.size);
  };
  // size is the block's three sides, put along x, y and up.
  function place(w, at, size) {
    if (w.thing !== undefined) return { at, size, thing: w.thing };
    const order = rank(size), along = order[w.size.indexOf(w.long)], other = order.filter((k) => k !== along);
    const parts = w.parts.map(([part, i]) => {
      const s = [0, 0, 0], left = part.size.filter((_, k) => k !== i);
      s[along] = part.size[i]; s[other[0]] = left[0]; s[other[1]] = left[1];
      return { way: part, size: s };
    }).sort((a, b) => volume(b.size) - volume(a.size)); // the big one first, so it's underneath
    const half = [...size], rest = [...size], from = [...at];
    half[along] = parts[0].size[along]; rest[along] -= half[along]; from[along] += half[along];
    return { cut: along, at, size, first: gap(at, half, parts[0]), second: gap(from, rest, parts[1]) };
  }
  return gap([0, 0, 0], box, { way, size: way.size });
}
/** Which of three sides is longest, next and shortest. */
const rank = (size) => [0, 1, 2].sort((a, b) => size[b] - size[a] || a - b);

export const leaves = (tree) => (tree.cut === undefined ? [tree] : [...leaves(tree.first), ...leaves(tree.second)]);

/**
 * The best few box sizes for a pile of parcels. parcels: [{ sizes: [[a, b, c], …], count }], where sizes are all the
 * blocks its things can make. The same seed always gives the same answer.
 */
export function shelf(parcels, howMany, { tries = 20000, seed = 1, start } = {}) {
  let r = seed;
  const random = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
  const pile = sort(parcels);
  // Everything has to go in something, so start from one box that takes the lot.
  const most = [1, 1, 1], grown = (s) => volume(s.map((v, k) => Math.max(v, most[k])));
  for (const p of parcels) if (!p.sizes.some((s) => goesIn(s, most))) {
    const s = p.sizes.reduce((a, b) => (grown(b) < grown(a) ? b : a));
    s.forEach((v, k) => { most[k] = Math.max(most[k], v); });
  }
  let now = start?.map((b) => [...b]) ?? [most];
  while (now.length < howMany) now.push(pile.pick(random()));
  let cost = pile.air(now), best = now.map((b) => [...b]), least = cost;
  // A short list can get stuck, so start that over a few times from boxes grown around different parcels.
  const goes = parcels.length < 200 ? 8 : 1, long = Math.ceil(tries / goes);
  for (let t = 0; t < tries; t++) {
    if (t && t % long === 0) {
      now = Array.from({ length: howMany }, () => pile.pick(random()));
      for (const p of parcels) {
        let least = Infinity, into, bigger;
        now.forEach((b, i) => { for (const s of p.sizes) { const grown = b.map((v, k) => Math.max(v, s[k])), more = volume(grown) - volume(b); if (more < least) { least = more; into = i; bigger = grown; } } });
        now[into] = bigger;
      }
      cost = pile.air(now);
      if (cost < least) { least = cost; best = now.map((b) => [...b]); }
    }
    const heat = 0.004 * (1 - (t % long) / long) ** 2, i = Math.floor(random() * now.length), old = now[i], before = now, roll = random();
    let next;
    if (roll < 0.05) {
      // Let one box take a parcel from another, then shrink them all around what's left in them.
      next = pile.pick(random()).map((v, k) => Math.max(v, old[k]));
      now = pile.snug(now.map((b, j) => (j === i ? next : b)));
      const c = pile.air(now);
      if (c <= cost || random() < Math.exp((cost - c) / (heat * cost + 1e-9))) { cost = c; if (c < least) { least = c; best = now.map((b) => [...b]); } } else now = before;
      continue;
    }
    if (roll < 0.1) next = [...pile.pick(random())];
    else if (roll < 0.14) next = old.map((v) => Math.max(1, v + Math.round((random() - 0.5) * 12)));
    else { next = [...old]; const k = Math.floor(random() * 3); next[k] = Math.max(1, next[k] + (random() < 0.5 ? -1 : 1) * (1 + Math.floor(random() ** 3 * 8))); }
    now[i] = next.sort(bySize);
    const c = pile.air(now);
    if (c <= cost || random() < Math.exp((cost - c) / (heat * cost + 1e-9))) { cost = c; if (c < least) { least = c; best = now.map((b) => [...b]); } } else now[i] = old;
  }
  // Take off every centimetre that isn't needed.
  for (let better = true; better; ) {
    better = false;
    for (let i = 0; i < best.length; i++) for (let k = 0; k < 3; k++) for (const by of [-1, 1, -2, 2, -3, 3]) {
      const old = best[i];
      best[i] = old.map((v, j) => (j === k ? Math.max(1, v + by) : v)).sort(bySize);
      const c = pile.air(best);
      if (c < least) { least = c; better = true; } else best[i] = old;
    }
  }
  return best.sort((a, b) => volume(a) - volume(b));
}

/** The pile in flat arrays, so it can be added up quickly. */
function sort(parcels) {
  const n = parcels.reduce((s, p) => s + p.sizes.length, 0), side = new Int16Array(n * 3), last = new Int32Array(parcels.length), count = new Float64Array(parcels.length);
  let at = 0;
  parcels.forEach((p, i) => { for (const s of p.sizes) { side.set(s, at * 3); at++; } last[i] = at * 3; count[i] = p.count; });
  return {
    pick: (v) => { const i = Math.floor(v * n) * 3; return [...side.subarray(i, i + 3)]; },
    /** Each box, no bigger than what goes in it. One with nothing in stays as it is. */
    snug(boxes) {
      const b = [...boxes].sort((x, y) => volume(x) - volume(y)), out = b.map(() => [0, 0, 0]);
      let from = 0;
      for (let i = 0; i < count.length; i++) {
        let use = b.length, way = 0;
        for (let s = from; s < last[i]; s += 3) for (let j = 0; j < use; j++) if (side[s] <= b[j][0] && side[s + 1] <= b[j][1] && side[s + 2] <= b[j][2]) { use = j; way = s; break; }
        if (use < b.length) for (let k = 0; k < 3; k++) if (side[way + k] > out[use][k]) out[use][k] = side[way + k];
        from = last[i];
      }
      return out.map((o, i) => (o[0] ? o : b[i]));
    },
    /** Litres of box used. A parcel that goes in none of them costs more than everything else put together. */
    air(boxes) {
      const b = [...boxes].sort((x, y) => volume(x) - volume(y)), m = b.length, flat = new Int16Array(m * 3), size = b.map(volume);
      b.forEach((x, i) => flat.set(x, i * 3));
      let sum = 0, from = 0;
      for (let i = 0; i < count.length; i++) {
        const to = last[i];
        let use = m;
        for (let s = from; s < to; s += 3) {
          const p = side[s], q = side[s + 1], t = side[s + 2];
          for (let j = 0; j < use; j++) if (p <= flat[j * 3] && q <= flat[j * 3 + 1] && t <= flat[j * 3 + 2]) { use = j; break; }
        }
        sum += count[i] * (use < m ? size[use] : 1e12);
        from = to;
      }
      return sum;
    },
  };
}

/** Which box each parcel goes in: its number on the shelf (smallest first), or -1. */
export const choose = (sizes, boxes) => boxes.findIndex((b) => sizes.some((s) => goesIn(s, b)));
