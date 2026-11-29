"""Process-kill drills plus an independent CSV custody reduction.

The failpoint is installed in this test process, never in the HTTP application.
This checks process termination and SQLite recovery, not machine power loss.
"""

import argparse
import csv
import hashlib
import io
import json
import os
import platform
import queue
import sqlite3
import subprocess
import sys
import tempfile
import threading
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from portfolio import services, warehouse as w
from portfolio.db import connect, initialize


def payload(key, **fields):
    return {
        "request_key": key,
        "reference": key,
        "actor": "Failure fixture",
        "reason": "Generated process-kill experiment",
        **fields,
    }


def worker(database, stage):
    with closing(connect(database)) as db:

        def pause():
            print(json.dumps({"stage": stage, "pid": os.getpid()}), flush=True)
            threading.Event().wait(60)
            raise RuntimeError("Parent failed to terminate the staged worker")

        if stage == "before_commit":

            def trace(sql):
                if sql.startswith("INSERT INTO stock_requests"):
                    pause()

            db.set_trace_callback(trace)
        result = w.command(
            db, "receipt", payload(stage, product_id=1, location="MAIN", quantity=17)
        )
        if stage == "after_commit":
            pause()
        raise RuntimeError(f"Worker escaped the intended failpoint: {result}")


def kill_at(database, stage):
    child = subprocess.Popen(
        [
            sys.executable,
            str(Path(__file__).resolve()),
            "--worker",
            stage,
            "--database",
            str(database),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    lines = queue.Queue()
    reader = threading.Thread(
        target=lambda: lines.put(child.stdout.readline()), daemon=True
    )
    reader.start()
    try:
        line = lines.get(timeout=12)
        marker = json.loads(line)
        if marker.get("stage") != stage or marker.get("pid") != child.pid:
            raise AssertionError(f"Unexpected failpoint marker: {marker}")
        with closing(connect(database)) as db:
            # WAL readers must see either the entire committed transaction or none.
            visible = w.position(db, 1, "MAIN")["quantity"]
            requests = db.execute(
                "SELECT COUNT(*) FROM stock_requests WHERE request_key=?", (stage,)
            ).fetchone()[0]
        child.kill()
        child.wait(timeout=10)
        return {
            "stage": stage,
            "marker": marker,
            "exit_code": child.returncode,
            "visible_before_kill": visible,
            "request_receipts_before_kill": requests,
        }
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(timeout=10)
        child.stdout.close()
        child.stderr.close()
        reader.join(timeout=2)


def independent_csv_check(db):
    """No call to the application's audit(): reconstruct each bucket from export."""
    records = list(csv.DictReader(io.StringIO("".join(w.journal_csv(db)))))
    totals = defaultdict(int)
    operation_sums = defaultdict(int)
    operations = {}
    for row in records:
        operations[row["Operation"]] = row["Type"]
        if row["Quantity change"]:
            amount = int(row["Quantity change"])
            totals[(row["SKU"], row["Location"], row["Bucket"])] += amount
            operation_sums[row["Operation"]] += amount
    for op, kind in operations.items():
        if kind in {"RESERVE", "DISPATCH", "RECEIVE", "CANCEL"}:
            assert operation_sums[op] == 0, (op, kind, operation_sums[op])
    persisted = {
        (row[0], row[1], row[2]): row[3]
        for row in db.execute(
            "SELECT p.sku,s.location,s.bucket,s.quantity FROM stock_positions s JOIN products p ON p.id=s.product_id"
        )
    }
    assert dict(totals) == persisted, (totals, persisted)
    for sku in {key[0] for key in totals}:
        physical = sum(value for key, value in totals.items() if key[0] == sku)
        global_balance = db.execute(
            "SELECT SUM(delta) FROM movements m JOIN products p ON p.id=m.product_id WHERE p.sku=?",
            (sku,),
        ).fetchone()[0]
        assert physical == global_balance, (sku, physical, global_balance)
    obligations = defaultdict(int)
    for row in db.execute(
        "SELECT p.sku,t.* FROM stock_transfers t JOIN products p ON p.id=t.product_id"
    ):
        if row["state"] == "RESERVED":
            obligations[(row["sku"], row["source"], "RESERVED")] += row["quantity"]
        if row["state"] in {"IN_TRANSIT", "PARTIAL"}:
            obligations[(row["sku"], row["source"], "TRANSIT")] += (
                row["quantity"] - row["good"] - row["damaged"] - row["lost"]
            )
    for key in totals.keys() | obligations.keys():
        if key[2] in {"RESERVED", "TRANSIT"}:
            assert totals.get(key, 0) == obligations.get(key, 0), key
    return {
        "passed": True,
        "csv_rows": len(records),
        "positions": len(persisted),
        "internal_operations_conserve_units": True,
        "csv_sha256": hashlib.sha256("".join(w.journal_csv(db)).encode()).hexdigest(),
    }


def validate(output):
    report = {
        "scope": "Generated local fixtures; real SQLite writers and process termination. No power-loss test.",
        "python": platform.python_version(),
        "platform": platform.platform(),
        "sqlite": sqlite3.sqlite_version,
    }
    with tempfile.TemporaryDirectory(prefix="stockroom-recovery-") as folder:
        path = Path(folder) / "recovery.db"
        initialize(path)
        with closing(connect(path)) as db:
            services.product_create(
                db, {"sku": "TEST-01", "name": "Failure fixture", "reorder_point": 3}
            )
        before = kill_at(path, "before_commit")
        with closing(connect(path)) as db:
            assert (
                before["visible_before_kill"] == 0
                and before["request_receipts_before_kill"] == 0
            )
            assert w.position(db, 1, "MAIN")["quantity"] == 0
            first = w.command(
                db,
                "receipt",
                payload("before_commit", product_id=1, location="MAIN", quantity=17),
            )
            assert not first["replayed"]
            assert w.position(db, 1, "MAIN")["quantity"] == 17
        before.update(retry_replayed=False, balance_after_retry=17)
        after = kill_at(path, "after_commit")
        with closing(connect(path)) as db:
            assert (
                after["visible_before_kill"] == 34
                and after["request_receipts_before_kill"] == 1
            )
            replay = w.command(
                db,
                "receipt",
                payload("after_commit", product_id=1, location="MAIN", quantity=17),
            )
            assert replay["replayed"] and w.position(db, 1, "MAIN")["quantity"] == 34
        after.update(retry_replayed=True, balance_after_retry=34)
        report["process_kill"] = [before, after]
        barrier = threading.Barrier(12)

        def duplicate(index):
            with closing(connect(path)) as db:
                barrier.wait(timeout=10)
                return w.command(
                    db,
                    "receipt",
                    payload(
                        "concurrent-retry", product_id=1, location="MAIN", quantity=6
                    ),
                )

        with ThreadPoolExecutor(max_workers=12) as pool:
            concurrent = list(pool.map(duplicate, range(12)))
        assert sum(result["replayed"] for result in concurrent) == 11
        report["concurrency"] = {"writers": 12, "new_effects": 1, "replays": 11}
        with closing(connect(path)) as db:
            w.command(
                db,
                "location",
                payload("location", code="EAST", name="Test destination"),
            )
            row = w.command(
                db,
                "reserve",
                payload(
                    "reserve",
                    product_id=1,
                    source="MAIN",
                    destination="EAST",
                    quantity=30,
                ),
            )["transfer"]
            w.command(
                db, "dispatch", payload("dispatch", expected_version=1), row["id"]
            )
            w.command(
                db,
                "receive",
                payload("receive", expected_version=2, good=19, damaged=4),
                row["id"],
            )
            w.command(
                db, "shortfall", payload("shortfall", expected_version=3), row["id"]
            )
            w.command(
                db,
                "quarantine",
                payload(
                    "release",
                    product_id=1,
                    location="EAST",
                    quantity=3,
                    disposition="RELEASE",
                ),
            )
            w.command(
                db,
                "quarantine",
                payload(
                    "discard",
                    product_id=1,
                    location="EAST",
                    quantity=1,
                    disposition="DISCARD",
                ),
            )
            report["independent_oracle"] = independent_csv_check(db)
            report["sqlite_integrity"] = db.execute(
                "PRAGMA integrity_check"
            ).fetchone()[0]
            assert report["sqlite_integrity"] == "ok"
            # Prove the independent verifier notices an incorrect cache, then roll it back.
            db.execute("BEGIN")
            db.execute(
                "UPDATE stock_positions SET quantity=quantity+1 WHERE location='EAST' AND bucket='AVAILABLE'"
            )
            try:
                independent_csv_check(db)
            except AssertionError:
                report["oracle_mutation_rejected"] = True
            else:
                raise AssertionError("Independent oracle accepted a mutated position")
            finally:
                db.rollback()
            report["final_global_units"] = db.execute(
                "SELECT SUM(delta) FROM movements"
            ).fetchone()[0]
            assert report["final_global_units"] == 32
    report["source_hash_format"] = "SHA-256 of source bytes with CRLF normalized to LF"
    report["source_sha256"] = {
        name: hashlib.sha256(
            (ROOT / name).read_bytes().replace(b"\r\n", b"\n")
        ).hexdigest()
        for name in [
            "portfolio/warehouse.py",
            "portfolio/db.py",
            "portfolio/services.py",
            "portfolio/server.py",
            "scripts/validate_warehouse.py",
        ]
    }
    report["passed"] = True
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--worker", choices=["before_commit", "after_commit"])
    parser.add_argument("--database")
    parser.add_argument(
        "--output", type=Path, default=ROOT / "docs/validation/warehouse-recovery.json"
    )
    args = parser.parse_args()
    worker(args.database, args.worker) if args.worker else validate(args.output)
