"""Boil 100,000 real online orders down to what the page needs: how many parcels, and the size of what's in them.

python boxes/prepare.py <folder with the olist csv files>
The files are in https://github.com/olist/work-at-olist-data, in datasets/.
"""

import collections
import csv
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).parent
SIDES = ("product_length_cm", "product_width_cm", "product_height_cm")


def table(folder, name):
    with open(pathlib.Path(folder) / f"olist_{name}_dataset.csv", encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def main(folder):
    products = {}
    for row in table(folder, "products"):
        if row[SIDES[0]]:
            products[row["product_id"]] = tuple(sorted((int(float(row[k])) for k in SIDES), reverse=True))
    # A shop posts what one person bought from it in one go, so that's a parcel.
    parcels, unknown = collections.defaultdict(list), set()
    for row in table(folder, "order_items"):
        key = row["order_id"], row["seller_id"]
        if row["product_id"] in products:
            parcels[key].append(products[row["product_id"]])
        else:
            unknown.add(key)
    for key in unknown:
        parcels.pop(key, None)
    pile = collections.Counter(tuple(sorted(collections.Counter(things).items())) for things in parcels.values())
    rows = [[count, *(list(size) + [n] for size, n in things)] for things, count in pile.items()]
    rows.sort(key=lambda r: (-r[0], r[1:]))
    text = "[\n" + ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n]\n"
    (HERE / "parcels.json").write_text(text, encoding="utf-8", newline="\n")
    print(len(parcels), "parcels,", len(rows), "different,", len(unknown), "left out with no size given")


if __name__ == "__main__":
    main(sys.argv[1])
