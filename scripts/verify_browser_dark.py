"""Reduce the actual browser CSV independently of the warehouse implementation."""

import argparse
from collections import defaultdict
import csv
import hashlib
import json
from pathlib import Path
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
VALIDATION = ROOT / "docs/validation"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--live-port", type=int)
    args = parser.parse_args()
    observed = VALIDATION / "browser-dark-state.json"
    if args.live_port:
        data = {}
        for key, route in (("warehouse", "/api/warehouse/state"), ("global", "/api/state")):
            with urllib.request.urlopen(f"http://127.0.0.1:{args.live_port}{route}", timeout=5) as response:
                data[key] = json.load(response)
        observed.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8", newline="\n")
    data = json.loads(observed.read_text(encoding="utf-8"))
    export = VALIDATION / "browser-dark-custody.csv"
    with export.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    totals = defaultdict(int)
    operations = set()
    postings = 0
    for row in rows:
        operations.add(int(row["Operation"]))
        if row["Quantity change"]:
            postings += 1
            totals[row["SKU"], row["Location"], row["Bucket"]] += int(row["Quantity change"])
    products = {p["id"]: p for p in data["global"]["products"]}
    positions = {(products[p["product_id"]]["sku"], p["location"], p["bucket"]): p["quantity"] for p in data["warehouse"]["positions"]}
    assert dict(totals) == positions
    assert operations == set(range(1, 27)) and postings == 37 and len(totals) == 18
    for product in products.values():
        assert sum(q for (sku, _, _), q in totals.items() if sku == product["sku"]) == product["stock"]
    east = totals["BX-041", "EAST", "AVAILABLE"]
    assert east == 44 and totals["BX-041", "EAST", "QUARANTINE"] == 4
    transfer = next(t for t in data["warehouse"]["transfers"] if t["reference"] == "TR-2601")
    assert (transfer["quantity"], transfer["good"], transfer["damaged"], transfer["version"]) == (48, 40, 6, 4)
    assert transfer["quantity"] - transfer["good"] - transfer["damaged"] - transfer["lost"] == 2
    report = {"passed": True, "csv_sha256": hashlib.sha256(export.read_bytes()).hexdigest(), "state_sha256": hashlib.sha256(observed.read_bytes()).hexdigest(), "operations": 26, "postings": 37, "positions": 18, "products_reconciled": 8, "east_archive_available": east, "east_archive_quarantine": 4, "transfer_outstanding": 2, "method": "Standard-library CSV reduction compared with separately captured live position/global-product snapshots. No warehouse implementation imported; fictional fixtures only."}
    (VALIDATION / "browser-dark-oracle.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
