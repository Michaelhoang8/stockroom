"""Export an Excel inventory control report from a Stockroom database.

    python scripts/inventory_report.py --database .runtime/demo.db --output inventory-report.xlsx

Requires openpyxl (pip install openpyxl). The database is opened read-only.
"""

import argparse
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stockroom import inventory_report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--database", default="data/stockroom.db")
    parser.add_argument("--output", default="inventory-report.xlsx")
    args = parser.parse_args(argv)
    if not Path(args.database).exists():
        raise SystemExit(f"No database at {args.database}")
    uri = Path(args.database).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        data = inventory_report.collect(db)
    inventory_report.write_workbook(data, args.output)
    print(
        f"Wrote {args.output}: {len(data['positions'])} positions, {len(data['counts'])} counts, "
        f"{len(data['discrepancies'])} discrepancies."
    )


if __name__ == "__main__":
    main()
