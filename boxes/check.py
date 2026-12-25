"""Check the box sizes and the packing by other means: every possible size, and every possible way to pack.

python boxes/check.py
Needs numpy. Shares no code with pack.js.
"""

import itertools
import json
import pathlib
import subprocess

import numpy as np

HERE = pathlib.Path(__file__).parent
BIG = 60


def every_box():
    side = np.arange(1, BIG + 1)
    a, b, c = np.meshgrid(side, side, side, indexing="ij")
    return np.stack([a, b, c], -1)[(a >= b) & (b >= c)]


def singles(rows):
    """How many parcels with one thing in go in each size of box, by adding up."""
    grid = np.zeros((BIG + 1,) * 3)
    for count, *things in rows:
        if len(things) == 1 and things[0][3] == 1 and things[0][0] <= BIG:
            grid[tuple(things[0][:3])] += count
    return grid.cumsum(0).cumsum(1).cumsum(2)


def best_two(total):
    """The best one or two sizes beside the 60 cm cube, trying every size there is. Somebody did send a 60 cm cube."""
    boxes = every_box()
    volume = boxes.prod(1).astype(float)
    inside = total[tuple(boxes.T)]
    n, everything = total[-1, -1, -1], float(BIG**3)
    saved = inside * (everything - volume)
    order = np.argsort(volume)
    boxes, volume, inside, saved = boxes[order], volume[order], inside[order], saved[order]
    best, pair = 0, None
    for i in range(len(boxes) - 1):
        # What the smaller takes is a gain on the bigger. Anything both could take goes in the smaller.
        if saved[i] + saved[i + 1 :].max() <= best:
            continue
        maybe = i + 1 + np.flatnonzero(saved[i] + saved[i + 1 :] > best)
        both = np.minimum(boxes[i], boxes[maybe])
        gain = saved[i] + (inside[maybe] - total[tuple(both.T)]) * (everything - volume[maybe])
        j = gain.argmax()
        if gain[j] > best:
            best, pair = gain[j], (i, maybe[j])
    litres = lambda s: (n * everything - s) / n / 1000  # noqa: E731
    return n, litres(saved.max()), litres(best), [boxes[k].tolist() for k in pair]


def really_goes(things, box):
    """Is there any way at all? Tries every way round and every way each pair can sit beside each other."""
    turns = [sorted(set(itertools.permutations(t))) for t in things]
    pairs = list(itertools.combinations(range(len(things)), 2))
    for way in itertools.product(*turns):
        if any(s > b for t in way for s, b in zip(t, box)):
            continue
        # Along each side, x before y means x's far edge is no further than y's near one. The longest chain must fit.
        for choice in itertools.product(range(6), repeat=len(pairs)):
            if fits(way, pairs, choice, box):
                return True
    return False


def fits(way, pairs, choice, box):
    n = len(way)
    for k in range(3):
        after = [(p, q) if c < 3 else (q, p) for (p, q), c in zip(pairs, choice) if c % 3 == k]
        start = [0] * n
        for _ in range(n):
            moved = False
            for p, q in after:
                if start[p] + way[p][k] > start[q]:
                    start[q] = start[p] + way[p][k]
                    moved = True
                    if start[q] + way[q][k] > box[k]:
                        return False
            if not moved:
                break
        else:
            return False
    return True


JS = """
import { ways, shelf } from './pack.js';
import { measure } from './shelves.mjs';
import { readFileSync } from 'node:fs';
const { sets, singles } = JSON.parse(readFileSync(0, 'utf8'));
const fits = singles.map(([count, t]) => ({ sizes: [t.slice(0, 3)], count, full: 0 }));
console.log(JSON.stringify({
  sizes: sets.map((s) => ways(s).map((w) => w.size)),
  shelves: [2, 3].map((k) => measure(fits, shelf(fits, k, { tries: 30000 })).litres),
}));
"""


def main():
    rows = json.loads((HERE / "parcels.json").read_text())
    alone = [r for r in rows if len(r) == 2 and r[1][3] == 1 and r[1][0] <= BIG]
    # Small whole numbers, so that every way can be tried. Three things already has odd ways that no straight cut gives.
    rng = np.random.default_rng(7)
    sets = [[[*map(int, rng.integers(1, 7, 3)), 1] for _ in range(n)] for n in [2] * 60 + [3] * 60]
    run = subprocess.run(
        ["node", "--input-type=module", "-e", JS], input=json.dumps({"sets": sets, "singles": alone}), capture_output=True, text=True, cwd=HERE
    )
    if run.returncode:
        raise SystemExit(run.stderr)
    ours = json.loads(run.stdout)

    n, one, two, pair = best_two(singles(rows))
    print(f"{n:.0f} parcels with one thing in. Best with 2 sizes {one:.4f} litres, with 3 {two:.4f} ({pair} and the big one)")
    print("Ours:", *(f"{v:.4f}" for v in ours["shelves"]))
    assert ours["shelves"][0] <= one * 1.0005 and ours["shelves"][1] <= two * 1.002
    assert ours["shelves"][0] >= one - 1e-6 and ours["shelves"][1] >= two - 1e-6

    missed = tried = 0
    for things, sizes in zip(sets, ours["sizes"]):
        plain = [t[:3] for t in things]
        for size in sizes:
            assert really_goes(plain, size), (plain, size)
        # Every box a little bigger or smaller than ours: do we say yes exactly when there's a way?
        for size in sizes[:4]:
            for by in itertools.product((-1, 0), repeat=3):
                box = sorted((s + d for s, d in zip(size, by)), reverse=True)
                if box[2] < 1:
                    continue
                we = any(all(s <= b for s, b in zip(way, box)) for way in sizes)
                tried += 1
                truth = really_goes(plain, box)
                assert truth or not we
                missed += truth and not we
    print(f"Packing: {tried} boxes tried every way. We say no when there is a way {missed} times.")
    assert missed <= tried * 0.01


if __name__ == "__main__":
    main()
