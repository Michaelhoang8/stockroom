"""Warehouse contracts: custody conservation, stale decisions and real writers."""

import csv
import io
import json
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from portfolio import capabilities, services, warehouse as w
from portfolio.db import SCHEMA, connect, initialize
from portfolio.server import handler_for
from portfolio.validation import ConflictError, ValidationError


class WarehouseFixture(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "warehouse.db"
        initialize(self.path)
        self.db = connect(self.path)
        self.pid = services.product_create(
            self.db, {"sku": "CR-01", "name": "Crate", "reorder_point": 4}
        )["id"]
        self.serial = 0
        self.call("location", code="EAST", name="East store")
        self.call("receipt", product_id=self.pid, location="MAIN", quantity=100)

    def tearDown(self):
        self.db.close()
        self.folder.cleanup()

    def payload(self, **fields):
        self.serial += 1
        return {
            "request_key": f"test-{self.serial}",
            "reference": f"REF-{self.serial}",
            "actor": "Test operator",
            "reason": "Generated test fixture",
            **fields,
        }

    def call(self, action, identity=None, **fields):
        return w.command(self.db, action, self.payload(**fields), identity)

    def reserve(self, quantity=20):
        return self.call(
            "reserve",
            product_id=self.pid,
            source="MAIN",
            destination="EAST",
            quantity=quantity,
        )["transfer"]

    def dispatch(self, row):
        return self.call("dispatch", row["id"], expected_version=row["version"])[
            "transfer"
        ]

    def check(self):
        result = w.audit(self.db)
        self.assertTrue(result["passed"], result)
        return result


class WarehouseCase(WarehouseFixture):
    def test_partial_damaged_delivery_shortfall_and_disposition(self):
        row = self.dispatch(self.reserve())
        row = self.call("receive", row["id"], expected_version=2, good=12, damaged=3)[
            "transfer"
        ]
        self.assertEqual((row["state"], row["version"]), ("PARTIAL", 3))
        self.assertEqual(
            w.position(self.db, self.pid, "MAIN", "TRANSIT")["quantity"], 5
        )
        self.check()
        row = self.call("shortfall", row["id"], expected_version=3)["transfer"]
        self.assertEqual(
            (row["good"], row["damaged"], row["lost"], row["state"]),
            (12, 3, 5, "VARIANCE"),
        )
        self.call(
            "quarantine",
            product_id=self.pid,
            location="EAST",
            quantity=2,
            disposition="RELEASE",
        )
        self.call(
            "quarantine",
            product_id=self.pid,
            location="EAST",
            quantity=1,
            disposition="DISCARD",
        )
        self.assertEqual(w.position(self.db, self.pid, "EAST")["quantity"], 14)
        self.assertEqual(services.snapshot(self.db)["products"][0]["stock"], 94)
        self.assertEqual(
            capabilities.stock_plan(self.db, {})["items"][0]["withdrawals_30d"], 0
        )
        self.check()

    def test_full_receipt_and_replay_returns_original_version(self):
        reserved = self.reserve()
        body = self.payload(expected_version=reserved["version"])
        first = w.command(self.db, "dispatch", body, reserved["id"])
        self.call("receive", reserved["id"], expected_version=2, good=20, damaged=0)
        replay = w.command(self.db, "dispatch", body, reserved["id"])
        self.assertEqual(replay, {**first, "replayed": True})
        self.assertEqual(w.transfer(self.db, reserved["id"])["state"], "RECEIVED")
        self.check()

    def test_cancel_releases_only_reservation_and_fences_dispatch(self):
        row = self.reserve()
        self.call("cancel", row["id"], expected_version=1)
        with self.assertRaises(ConflictError):
            self.call("dispatch", row["id"], expected_version=2)
        self.assertEqual(w.position(self.db, self.pid, "MAIN")["quantity"], 100)
        self.check()

    def test_receipt_overage_rolls_back_operation_and_destination(self):
        row = self.dispatch(self.reserve())
        before = w.snapshot(self.db)
        with self.assertRaises(ValidationError):
            self.call("receive", row["id"], expected_version=2, good=21, damaged=0)
        self.assertEqual(before, w.snapshot(self.db))

    def test_same_key_different_command_is_rejected(self):
        body = self.payload(product_id=self.pid, location="MAIN", quantity=3)
        w.command(self.db, "receipt", body)
        with self.assertRaises(ConflictError):
            w.command(self.db, "receipt", {**body, "quantity": 4})
        with self.assertRaises(ConflictError):
            w.command(self.db, "issue", body)
        self.check()

    def test_rejected_request_is_not_consumed(self):
        body = self.payload(product_id=self.pid, location="MAIN", quantity=101)
        with self.assertRaises(ConflictError):
            w.command(self.db, "issue", body)
        self.call("receipt", product_id=self.pid, location="MAIN", quantity=1)
        w.command(self.db, "issue", body)
        self.assertEqual(w.position(self.db, self.pid, "MAIN")["quantity"], 0)
        self.check()

    def parallel(self, action, bodies, identity=None):
        barrier = threading.Barrier(len(bodies))

        def invoke(body):
            with closing(connect(self.path)) as db:
                barrier.wait(timeout=5)
                try:
                    return w.command(db, action, body, identity)
                except ConflictError:
                    return "conflict"

        with ThreadPoolExecutor(max_workers=len(bodies)) as executor:
            return list(executor.map(invoke, bodies))

    def test_concurrent_reservations_cannot_double_allocate(self):
        bodies = [
            self.payload(
                product_id=self.pid, source="MAIN", destination="EAST", quantity=70
            )
            for _ in range(2)
        ]
        results = self.parallel("reserve", bodies)
        self.assertEqual(results.count("conflict"), 1)
        self.assertEqual(w.position(self.db, self.pid, "MAIN")["quantity"], 30)
        self.check()

    def test_concurrent_duplicate_receipt_has_one_effect(self):
        body = self.payload(product_id=self.pid, location="MAIN", quantity=7)
        results = self.parallel("receipt", [body] * 8)
        self.assertEqual(sum(r["replayed"] for r in results), 7)
        self.assertEqual(w.position(self.db, self.pid, "MAIN")["quantity"], 107)
        self.check()

    def test_concurrent_partial_receipts_use_version_fence(self):
        row = self.dispatch(self.reserve())
        results = self.parallel(
            "receive",
            [self.payload(expected_version=2, good=5, damaged=0) for _ in range(2)],
            row["id"],
        )
        self.assertEqual(results.count("conflict"), 1)
        self.assertEqual(w.transfer(self.db, row["id"])["good"], 5)
        self.check()

    def test_count_requires_unchanged_available_bucket(self):
        version = w.position(self.db, self.pid, "MAIN")["version"]
        self.reserve(30)
        before = w.snapshot(self.db)
        with self.assertRaises(ConflictError):
            self.call(
                "count",
                product_id=self.pid,
                location="MAIN",
                observed=99,
                expected_version=version,
            )
        self.assertEqual(before, w.snapshot(self.db))
        result = self.call(
            "count",
            product_id=self.pid,
            location="MAIN",
            observed=68,
            expected_version=version + 1,
        )
        self.assertEqual(result["variance"], -2)
        self.assertEqual(
            w.position(self.db, self.pid, "MAIN", "RESERVED")["quantity"], 30
        )
        self.check()

    def test_replenishment_excludes_nonavailable_custody_and_losses(self):
        self.call("issue", product_id=self.pid, location="MAIN", quantity=60)
        row = self.dispatch(self.reserve(30))
        self.call("receive", row["id"], expected_version=2, good=8, damaged=2)
        self.call("shortfall", row["id"], expected_version=3)
        report = capabilities.stock_plan(self.db, {"lead_days": 10, "safety_days": 5})[
            "items"
        ][0]
        self.assertEqual(
            (report["stock"], report["available_stock"], report["withdrawals_30d"]),
            (20, 18, 60),
        )
        self.assertEqual((report["target"], report["order_quantity"]), (30, 12))

    def test_legacy_issue_cannot_consume_reserved_stock(self):
        self.reserve(90)
        with self.assertRaises(ValidationError):
            services.movement_create(
                self.db, {"product_id": self.pid, "delta": -11, "note": "Issue"}
            )
        services.movement_create(
            self.db, {"product_id": self.pid, "delta": -10, "note": "Issue"}
        )
        self.check()

    def test_bad_numeric_and_extra_fields_do_not_change_ledger(self):
        before = w.snapshot(self.db)
        for value in (True, 1.5, "3", None, 0, -1, 1000001):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                self.call(
                    "receipt", product_id=self.pid, location="MAIN", quantity=value
                )
        with self.assertRaises(ValidationError):
            self.call(
                "receipt",
                product_id=self.pid,
                location="MAIN",
                quantity=1,
                surprise="ignored?",
            )
        with self.assertRaises(ValidationError):
            self.call("location", code="BAD\n", name="Bad")
        self.assertEqual(before, w.snapshot(self.db))

    def test_quarantine_disposition_rejects_json_containers_without_writes(self):
        before = w.snapshot(self.db)
        for value in ([], {}, None, True, 1, "OTHER"):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                self.call(
                    "quarantine",
                    product_id=self.pid,
                    location="MAIN",
                    quantity=1,
                    disposition=value,
                )
        self.assertEqual(before, w.snapshot(self.db))

    def test_immutable_postings_and_audit_detects_cache_corruption(self):
        for sql in (
            "DELETE FROM stock_postings",
            "UPDATE stock_operations SET actor='Other'",
        ):
            with self.assertRaises(sqlite3.IntegrityError), self.db:
                self.db.execute(sql)
        with self.db:
            self.db.execute(
                "UPDATE stock_positions SET quantity=quantity+1 WHERE bucket='AVAILABLE'"
            )
        self.assertEqual(
            {e["type"] for e in w.audit(self.db)["errors"]},
            {"position", "global_stock"},
        )

    def test_export_reconstructs_positions_and_escapes_operator_formula(self):
        self.call(
            "receipt",
            product_id=self.pid,
            location="MAIN",
            quantity=5,
            actor="=DANGEROUS()",
        )
        self.dispatch(self.reserve())
        rows = list(csv.DictReader(io.StringIO("".join(w.journal_csv(self.db)))))
        reductions = {}
        for row in rows:
            if row["Quantity change"]:
                key = (row["SKU"], row["Location"], row["Bucket"])
                reductions[key] = reductions.get(key, 0) + int(row["Quantity change"])
        for row in w.snapshot(self.db)["positions"]:
            self.assertEqual(
                row["quantity"], reductions[("CR-01", row["location"], row["bucket"])]
            )
        self.assertIn("'=DANGEROUS()", [row["Operator"] for row in rows])

    def test_reopen_preserves_idempotency_receipts(self):
        body = self.payload(product_id=self.pid, location="MAIN", quantity=5)
        first = w.command(self.db, "receipt", body)
        self.db.close()
        initialize(self.path)
        self.db = connect(self.path)
        self.assertEqual(
            w.command(self.db, "receipt", body), {**first, "replayed": True}
        )
        self.check()


class MigrationCase(unittest.TestCase):
    def test_concurrent_old_schema_migration_posts_opening_balance_once(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "old.db"
            with closing(sqlite3.connect(path)) as db:
                db.execute("PRAGMA journal_mode=WAL")
                db.executescript(SCHEMA)
                with db:
                    db.execute("INSERT INTO products VALUES (1,'OLD','Existing',3,1)")
                    db.execute(
                        "INSERT INTO movements(product_id,delta,note) VALUES (1,13,'Opening')"
                    )
            barrier = threading.Barrier(4)

            def migrate(_):
                barrier.wait(timeout=5)
                initialize(path)

            with ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(migrate, range(4)))
            with closing(connect(path)) as db:
                self.assertEqual(w.position(db, 1, "MAIN")["quantity"], 13)
                self.assertEqual(
                    db.execute("SELECT COUNT(*) FROM stock_postings").fetchone()[0], 1
                )
                self.assertTrue(w.audit(db)["passed"])

    def test_old_database_migrates_once_without_rewriting_history(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "old.db"
            with closing(sqlite3.connect(path)) as db:
                db.executescript(SCHEMA)
                with db:
                    db.execute(
                        "INSERT INTO products VALUES (1,'OLD','Existing item',3,7)"
                    )
                    db.execute(
                        "INSERT INTO movements(product_id,delta,note) VALUES (1,13,'Original')"
                    )
                    db.execute(
                        "INSERT INTO movement_requests VALUES ('saved',1,1,13,'Original',13)"
                    )
            initialize(path)
            initialize(path)
            with closing(connect(path)) as db:
                self.assertEqual(w.position(db, 1, "MAIN")["quantity"], 13)
                self.assertEqual(
                    db.execute("SELECT COUNT(*) FROM stock_postings").fetchone()[0], 1
                )
                self.assertEqual(
                    db.execute("SELECT version FROM products").fetchone()[0], 7
                )
                self.assertTrue(
                    services.movement_create(
                        db,
                        {
                            "product_id": 1,
                            "delta": 13,
                            "note": "Original",
                            "request_key": "saved",
                        },
                    )["replayed"]
                )
                self.assertTrue(w.audit(db)["passed"])


class HttpCase(WarehouseFixture):
    def test_actual_http_contract_conflict_retry_export_and_security(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler_for(self.path))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"

        def request(path, body=None, extra=None):
            headers = {
                "Content-Type": "application/json",
                "X-Portfolio-Client": "browser",
                **(extra or {}),
            }
            raw = (
                body
                if isinstance(body, bytes)
                else json.dumps(body).encode()
                if body is not None
                else None
            )
            try:
                with urlopen(
                    Request(base + path, data=raw, headers=headers), timeout=5
                ) as response:
                    return response.status, response.read()
            except HTTPError as error:
                with error:
                    return error.code, error.read()

        try:
            body = self.payload(
                product_id=self.pid, source="MAIN", destination="EAST", quantity=8
            )
            status, raw = request("/api/warehouse/reserve", body)
            self.assertEqual(status, 201)
            row = json.loads(raw)["transfer"]
            status, raw = request("/api/warehouse/reserve", body)
            self.assertEqual((status, json.loads(raw)["replayed"]), (200, True))
            self.assertEqual(
                request("/api/warehouse/reserve", {**body, "quantity": 9})[0], 409
            )
            self.assertEqual(
                request(
                    f"/api/warehouse/transfers/{row['id']}/dispatch",
                    self.payload(expected_version=7),
                )[0],
                409,
            )
            self.assertEqual(
                request("/api/warehouse/receipt", b'{"quantity":1,"quantity":2}')[0],
                400,
            )
            self.assertEqual(
                request(
                    "/api/warehouse/receipt", body, {"Origin": "https://example.com"}
                )[0],
                403,
            )
            self.assertEqual(
                request("/api/warehouse/receipt", body, {"Host": "evil.example"})[0],
                400,
            )
            self.assertTrue(json.loads(request("/api/warehouse/audit")[1])["passed"])
            self.assertIn(b"RESERVED", request("/api/warehouse/journal.csv")[1])
            self.assertEqual(request("/api/warehouse/state")[0], 200)
            self.assertEqual(
                request("/api/warehouse/transfer?reference=" + body["reference"])[0],
                200,
            )
            self.assertEqual(
                request("/api/warehouse/transfer?reference=missing")[0], 404
            )
            self.assertEqual(
                request("/api/warehouse/transfer?reference=a&reference=b")[0], 400
            )
            self.assertEqual(
                request(
                    "/api/warehouse/receipt",
                    self.payload(product_id=self.pid, location="MAIN", quantity=1),
                    {"X-Workspace-ID": "different-database"},
                )[0],
                409,
            )
            for value in ([], {}, None, True):
                self.assertEqual(
                    request(
                        "/api/warehouse/quarantine",
                        self.payload(
                            product_id=self.pid,
                            location="MAIN",
                            quantity=1,
                            disposition=value,
                        ),
                    )[0],
                    400,
                )
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)
