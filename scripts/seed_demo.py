"""Create a fresh, explicitly fictional warehouse demonstration. Never overwrite."""

import argparse
import sys
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from portfolio import services, warehouse as w
from portfolio.db import connect, initialize


def seed(path, count_cycle=False):
    if Path(path).exists():
        raise SystemExit(
            "Refusing to overwrite an existing database. Choose a new --database path."
        )
    initialize(path)
    with closing(connect(path)) as db:
        with db:
            db.execute("UPDATE stock_meta SET fixture=1")
        counter = 0

        def command(action, identity=None, **fields):
            nonlocal counter
            counter += 1
            return w.command(
                db,
                action,
                {
                    "request_key": f"fixture-{counter}",
                    "reference": f"FIX-{counter:04d}",
                    "actor": "Fixture operator",
                    "reason": "Fictional warehouse demonstration",
                    **fields,
                },
                identity,
            )

        for code, name in [("EAST", "East fulfilment"), ("NORTH", "North collection")]:
            command("location", code=code, name=name)
        catalog = [
            ("BX-041", "Archive box", 25, 248),
            ("CR-018", "Foldable crate", 12, 84),
            ("LB-210", "Thermal label roll", 30, 326),
            ("ML-065", "Padded mailer", 80, 640),
            ("PL-024", "Reusable pallet", 10, 22),
            ("TP-050", "Paper packing tape", 40, 18),
            ("WR-300", "Protective wrap", 15, 96),
            ("BN-012", "Picking bin", 20, 120),
        ]
        ids = []
        for sku, name, reorder, quantity in catalog:
            pid = services.product_create(
                db, {"sku": sku, "name": name, "reorder_point": reorder}
            )["id"]
            ids.append(pid)
            command(
                "receipt",
                product_id=pid,
                location="MAIN",
                quantity=quantity,
                reason="Fictional opening receipt",
            )

        def transfer(pid, quantity, destination, reference):
            return command(
                "reserve",
                product_id=pid,
                quantity=quantity,
                source="MAIN",
                destination=destination,
                reference=reference,
            )["transfer"]

        row = transfer(ids[0], 48, "EAST", "TR-2601")
        command("dispatch", row["id"], expected_version=1, reference="DSP-2601")
        command(
            "receive",
            row["id"],
            expected_version=2,
            good=32,
            damaged=4,
            reference="RCV-2601",
            reason="Partial fixture delivery; four crushed boxes isolated",
        )
        transfer(ids[2], 60, "NORTH", "TR-2602")
        row = transfer(ids[1], 24, "EAST", "TR-2603")
        command("dispatch", row["id"], expected_version=1, reference="DSP-2603")
        row = transfer(ids[3], 90, "NORTH", "TR-2604")
        command("dispatch", row["id"], expected_version=1, reference="DSP-2604")
        command(
            "receive",
            row["id"],
            expected_version=2,
            good=88,
            damaged=0,
            reference="RCV-2604",
        )
        command(
            "shortfall",
            row["id"],
            expected_version=3,
            reference="VAR-2604",
            reason="Two fixture mailers confirmed missing after carrier check",
        )
        command(
            "issue",
            product_id=ids[6],
            location="MAIN",
            quantity=14,
            reason="Fictional packing line issue",
        )
        command(
            "count",
            product_id=ids[4],
            location="MAIN",
            observed=21,
            expected_version=w.position(db, ids[4], "MAIN")["version"],
            reason="Fictional available-bin recount",
        )
        if count_cycle:
            count_round(db, command, ids)
        result = w.audit(db)
        if not result["passed"]:
            raise RuntimeError(result)
        print(
            f"Created fictional demo: {path}. {result['postings_checked']} reconciled postings."
        )


def count_round(db, command, ids):
    """A fictional end-of-week cycle count across all three sites, plus one discard."""
    plan = [
        (0, "MAIN", 0, "Fictional recount; bin matched"),
        (2, "MAIN", -3, "Fictional recount; three rolls short of the system"),
        (3, "MAIN", 0, "Fictional recount; bin matched"),
        (5, "MAIN", -2, "Fictional recount; two rolls short of the system"),
        (6, "MAIN", 1, "Fictional recount; one roll found in the returns cage"),
        (7, "MAIN", 0, "Fictional recount; bin matched"),
        (0, "EAST", 0, "Fictional recount; bin matched"),
        (3, "NORTH", -1, "Fictional recount; one mailer short of the system"),
    ]
    for index, location, variance, reason in plan:
        bin_ = w.position(db, ids[index], location)
        command(
            "count",
            product_id=ids[index],
            location=location,
            observed=bin_["quantity"] + variance,
            expected_version=bin_["version"],
            reason=reason,
        )
    command(
        "quarantine",
        product_id=ids[0],
        location="EAST",
        quantity=2,
        disposition="DISCARD",
        reason="Fictional disposal of two crushed boxes",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", default=".runtime/demo.db")
    parser.add_argument(
        "--count-cycle",
        action="store_true",
        help="Also post a fictional cycle-count round (used for the inventory report demo)",
    )
    args = parser.parse_args()
    seed(args.database, args.count_cycle)
