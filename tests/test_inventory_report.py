"""Inventory control report: ledger extraction and workbook formulas."""

import importlib.util
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from portfolio import inventory_report as report
from portfolio.db import connect
import seed_demo

HAS_OPENPYXL = importlib.util.find_spec("openpyxl") is not None


class InventoryReport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.path = Path(cls.folder.name) / "demo.db"
        seed_demo.seed(cls.path, count_cycle=True)
        with closing(connect(cls.path)) as db:
            cls.data = report.collect(db)

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def test_counts_recover_system_quantity_from_postings(self):
        rows = {(c["sku"], c["location"], c["reference"]): c for c in self.data["counts"]}
        self.assertEqual(len(rows), 9)
        labels = [c for c in self.data["counts"] if c["sku"] == "LB-210"][0]
        self.assertEqual((labels["system"], labels["counted"]), (266, 263))
        matched = [c for c in self.data["counts"] if c["system"] == c["counted"]]
        self.assertEqual(len(matched), 4)

    def test_discrepancy_log_covers_every_loss_source(self):
        by_cause = {}
        for e in self.data["discrepancies"]:
            by_cause[e["cause"]] = by_cause.get(e["cause"], 0) + e["units"]
        self.assertEqual(
            by_cause,
            {"Count shortage": -7, "Count overage": 1, "Damaged in transit": -4,
             "Missing in transit": -2, "Quarantine discard": -2},
        )

    def test_positions_match_cached_custody(self):
        total = sum(sum(p[b] for b in report.BUCKETS) for p in self.data["positions"])
        with closing(connect(self.path)) as db:
            cached = db.execute("SELECT SUM(quantity) FROM stock_positions").fetchone()[0]
        self.assertEqual(total, cached)
        self.assertTrue(self.data["fixture"])

    def test_cancelled_transfers_are_not_exceptions(self):
        self.assertNotIn("CANCELLED", {t["state"] for t in self.data["transfers"]})

    @unittest.skipUnless(HAS_OPENPYXL, "openpyxl is optional")
    def test_workbook_keeps_live_formulas(self):
        from openpyxl import load_workbook

        out = Path(self.folder.name) / "report.xlsx"
        report.write_workbook(self.data, out)
        wb = load_workbook(out)
        self.assertEqual(
            wb.sheetnames,
            ["Summary", "Positions", "Missing parts", "Cycle counts",
             "Transfer exceptions", "Discrepancy log", "Root causes"],
        )
        self.assertEqual(wb["Summary"]["B16"].value, "=IF(B13=0,0,1-B15/B13)")
        self.assertEqual(wb["Cycle counts"]["H2"].value, "=G2-F2")
        self.assertTrue(wb["Missing parts"]["H2"].value.startswith("=MAX(0,"))
        self.assertTrue(wb.calculation.fullCalcOnLoad)

    @unittest.skipUnless(HAS_OPENPYXL, "openpyxl is optional")
    def test_empty_workspace_still_builds(self):
        from openpyxl import load_workbook
        from portfolio.db import initialize

        path = Path(self.folder.name) / "empty.db"
        initialize(path)
        with closing(connect(path)) as db:
            data = report.collect(db)
        out = Path(self.folder.name) / "empty.xlsx"
        report.write_workbook(data, out)
        self.assertEqual(load_workbook(out)["Root causes"]["A7"].value, "Total")


if __name__ == "__main__":
    unittest.main()
