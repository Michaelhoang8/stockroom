// Shortest way between cities on the highway network, and the best order for the stops in between.
export function network(data) {
  const near = data.nodes.map(() => []);
  data.roads.forEach(([a, b, km], i) => {
    near[a].push([b, km, i]);
    near[b].push([a, km, i]);
  });
  const trees = new Map();
  const tree = (from) => {
    if (trees.has(from)) return trees.get(from);
    const far = data.nodes.map(() => Infinity), back = [], done = new Set();
    far[from] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < far.length; i++) if (!done.has(i) && far[i] < Infinity && (u < 0 || far[i] < far[u])) u = i;
      if (u < 0) break;
      done.add(u);
      for (const [v, km, road] of near[u])
        if (far[u] + km < far[v]) {
          far[v] = far[u] + km;
          back[v] = [u, road];
        }
    }
    trees.set(from, { far, back });
    return trees.get(from);
  };
  const id = (city) => data.cities[city];
  const km = (a, b) => tree(id(a)).far[id(b)];
  // The line on the map from a to b.
  const path = (a, b) => {
    const { back } = tree(id(a)), pieces = [];
    for (let v = id(b); v !== id(a); v = back[v][0]) {
      const [from, , , line] = data.roads[back[v][1]];
      pieces.unshift(from === back[v][0] ? line : [...line].reverse());
    }
    return pieces.flat();
  };
  // Try every order of the middle stops, building up from small sets, and keep the shortest.
  const order = (start, stops, end) => {
    const n = stops.length;
    if (n < 2) return [start, ...stops, end];
    const best = Array.from({ length: 1 << n }, () => Array(n).fill(null));
    stops.forEach((s, i) => (best[1 << i][i] = [km(start, s), -1]));
    for (let set = 1; set < 1 << n; set++)
      for (let last = 0; last < n; last++) {
        if (!best[set][last]) continue;
        for (let next = 0; next < n; next++) {
          if (set & (1 << next)) continue;
          const d = best[set][last][0] + km(stops[last], stops[next]), into = set | (1 << next);
          if (!best[into][next] || d < best[into][next][0]) best[into][next] = [d, last];
        }
      }
    let set = (1 << n) - 1, last = stops.map((s, i) => [best[set][i][0] + km(s, end), i]).sort((a, b) => a[0] - b[0])[0][1];
    const out = [];
    while (last >= 0) {
      out.unshift(stops[last]);
      const before = best[set][last][1];
      set ^= 1 << last;
      last = before;
    }
    return [start, ...out, end];
  };
  return { km, path, order, cities: Object.keys(data.cities), at: (c) => data.nodes[id(c)] };
}
