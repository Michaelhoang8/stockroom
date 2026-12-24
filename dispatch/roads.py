"""Shrink the national highway map to the roads that join Canadian cities.

    pip install pyshp
    python roads.py /folder/with/natural-earth/files

Natural Earth draws each highway as its own line, and lines that meet on the ground often miss each
other on the map by a few hundred metres. Loose ends are joined to any road within half a kilometre.
"""

from __future__ import annotations

import heapq
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

JOIN_KM = 0.5
SMALLEST = 45_000  # people


def km(a, b) -> float:
    rad = math.pi / 180
    x = math.sin((b[1] - a[1]) * rad / 2) ** 2
    y = math.cos(a[1] * rad) * math.cos(b[1] * rad) * math.sin((b[0] - a[0]) * rad / 2) ** 2
    return 12742 * math.asin(math.sqrt(x + y))


def read_roads(folder: Path):
    import shapefile

    graph, ends = defaultdict(dict), set()
    for s in shapefile.Reader(str(folder / "ne_10m_roads_north_america"), encoding="latin1").iterShapeRecords():
        d = s.record.as_dict()
        if d["country"] != "Canada" or d["type"] in ("Winter", "Unpaved") or "Ferry" in d["type"]:
            continue
        parts = [*s.shape.parts, len(s.shape.points)]
        for a, b in zip(parts, parts[1:]):
            points = [(round(x, 4), round(y, 4)) for x, y in s.shape.points[a:b]]
            ends |= {points[0], points[-1]}
            for p, q in zip(points, points[1:]):
                if p != q:
                    graph[p][q] = graph[q][p] = km(p, q)
    cells = defaultdict(list)
    for v in graph:
        cells[int(v[0] / 0.05), int(v[1] / 0.05)].append(v)
    for p in sorted(ends & set(graph)):
        i, j = int(p[0] / 0.05), int(p[1] / 0.05)
        close = [(km(p, v), v) for a in (-1, 0, 1) for b in (-1, 0, 1) for v in cells[i + a, j + b] if v != p and v not in graph[p]]
        for w, v in sorted(close)[:3]:
            if w < JOIN_KM:
                graph[p][v] = graph[v][p] = w
    return graph


def shortest(graph, start):
    far, back, queue = {start: 0.0}, {}, [(0.0, start)]
    while queue:
        d, u = heapq.heappop(queue)
        if d > far[u]:
            continue
        for v, w in graph[u].items():
            if d + w < far.get(v, math.inf):
                far[v], back[v] = d + w, u
                heapq.heappush(queue, (d + w, v))
    return far, back


def main(folder: Path) -> None:
    import shapefile
    from shapely.geometry import LineString

    graph = read_roads(folder)
    cities = {}
    for s in shapefile.Reader(str(folder / "ne_10m_populated_places"), encoding="utf-8").iterShapeRecords():
        d, (x, y) = s.record.as_dict(), s.shape.points[0]
        if d["ADM0NAME"] == "Canada" and d["POP_MAX"] >= SMALLEST and y < 60:
            w, v = min((km((x, y), v), v) for v in graph if abs(v[0] - x) < 0.6 and abs(v[1] - y) < 0.4) if any(abs(v[0] - x) < 0.6 and abs(v[1] - y) < 0.4 for v in graph) else (99, None)
            if w < 8:
                cities[d["NAME"]] = v
    hub = cities["Calgary"]
    reach, _ = shortest(graph, hub)
    cities = {n: v for n, v in sorted(cities.items()) if v in reach}
    used = defaultdict(dict)
    table = {}
    for name, v in cities.items():
        far, back = shortest(graph, v)
        table[name] = {n: round(far[u], 1) for n, u in cities.items()}
        for u in cities.values():
            while u != v:
                p = back[u]
                used[u][p] = used[p][u] = graph[u][p]
                u = p
    # Keep only cities and junctions as nodes. Everything between them becomes one stretch of road.
    keep = {v for v in used if len(used[v]) != 2} | set(cities.values())
    number = {v: i for i, v in enumerate(sorted(keep))}
    stretches, seen = [], set()
    for a in sorted(keep):
        for b in sorted(used[a]):
            path, length, previous, here = [a, b], used[a][b], a, b
            while here not in keep:
                following = next(v for v in used[here] if v != previous)
                length += used[here][following]
                previous, here = here, following
                path.append(here)
            key = (min(number[a], number[here]), max(number[a], number[here]), round(length, 3))
            if key in seen or a == here:
                continue
            seen.add(key)
            line = LineString(path).simplify(0.02)
            stretches.append([number[a], number[here], round(length, 1), [[round(x, 2), round(y, 2)] for x, y in line.coords]])
    out = {"cities": {n: number[v] for n, v in cities.items()}, "nodes": [list(v) for v in sorted(keep)], "roads": stretches}
    here = Path(__file__).parent
    (here / "network.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(len(cities), "cities", len(keep), "nodes", len(stretches), "stretches", (here / "network.json").stat().st_size // 1024, "KB")
    for a, b in (("Calgary", "Edmonton"), ("Calgary", "Vancouver"), ("Calgary", "Winnipeg"), ("Toronto", "Winnipeg")):
        print(a, b, table[a][b])
    print(", ".join(cities))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
