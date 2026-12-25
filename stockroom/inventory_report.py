"""Inventory control workbook: positions, missing parts, cycle-count variance and root causes.

`collect` reads one consistent snapshot of the ledger using only the standard library.
`write_workbook` turns it into an Excel file whose totals, variances, accuracy rates and
shortage flags are live formulas, so the sheet keeps working when a reviewer edits a count.
It needs openpyxl (``pip install openpyxl``); the warehouse application itself does not.
"""

import json
from collections import defaultdict

BUCKETS = ("AVAILABLE", "RESERVED", "TRANSIT", "QUARANTINE")
CAUSES = (
    "Count shortage",
    "Count overage",
    "Damaged in transit",
    "Missing in transit",
    "Quarantine discard",
)


def collect(db):
    """Return plain rows for the workbook from a single read transaction."""
    own = not db.in_transaction
    if own:
        db.execute("BEGIN")
    try:
        return _collect(db)
    finally:
        if own:
            db.execute("COMMIT")


def _collect(db):
    products = {
        r["id"]: dict(r)
        for r in db.execute("SELECT id,sku,name,reorder_point FROM products ORDER BY sku")
    }
    locations = [dict(r) for r in db.execute("SELECT code,name FROM stock_locations ORDER BY code")]
    qty = defaultdict(int)
    for r in db.execute("SELECT product_id,location,bucket,quantity FROM stock_positions"):
        qty[(r["product_id"], r["location"], r["bucket"])] = r["quantity"]
    positions = []
    for pid, p in sorted(products.items(), key=lambda kv: kv[1]["sku"]):
        for loc in locations:
            row = [qty[(pid, loc["code"], b)] for b in BUCKETS]
            if any(row):
                positions.append(
                    {"sku": p["sku"], "name": p["name"], "location": loc["code"],
                     **dict(zip(BUCKETS, row))}
                )

    deltas = defaultdict(int)
    for r in db.execute(
        """SELECT j.operation_id,SUM(j.delta) d FROM stock_postings j
        JOIN stock_operations o ON o.id=j.operation_id WHERE o.kind='COUNT'
        AND j.bucket='AVAILABLE' GROUP BY j.operation_id"""
    ):
        deltas[r["operation_id"]] = r["d"]
    counts, log = [], []
    for r in db.execute(
        "SELECT id,created_at,reference,actor,reason,payload FROM stock_operations WHERE kind='COUNT' ORDER BY id"
    ):
        body = json.loads(r["payload"])
        p = products[body["product_id"]]
        observed, variance = body["observed"], deltas[r["id"]]
        counts.append(
            {"date": r["created_at"][:10], "reference": r["reference"], "sku": p["sku"],
             "name": p["name"], "location": body["location"], "system": observed - variance,
             "counted": observed, "counter": r["actor"], "reason": r["reason"]}
        )
        if variance:
            log.append(
                {"date": r["created_at"][:10], "reference": r["reference"], "sku": p["sku"],
                 "location": body["location"],
                 "cause": "Count shortage" if variance < 0 else "Count overage",
                 "units": variance, "reason": r["reason"]}
            )

    ops = defaultdict(list)
    for r in db.execute(
        "SELECT kind,created_at,reference,reason,payload FROM stock_operations WHERE kind IN ('RECEIVE','SHORTFALL','QUARANTINE') ORDER BY id"
    ):
        body = json.loads(r["payload"])
        ops[(r["kind"], body.get("transfer_id"))].append((r, body))
    transfers = []
    for t in db.execute("SELECT * FROM stock_transfers ORDER BY id"):
        if t["state"] == "CANCELLED":
            continue
        sku = products[t["product_id"]]["sku"]
        notes = [o["reason"] for o, _ in ops[("RECEIVE", t["id"])] + ops[("SHORTFALL", t["id"])]]
        transfers.append(
            {"reference": t["reference"], "date": t["created_at"][:10], "sku": sku,
             "source": t["source"], "destination": t["destination"], "shipped": t["quantity"],
             "good": t["good"], "damaged": t["damaged"], "lost": t["lost"],
             "state": t["state"], "notes": "; ".join(notes)}
        )
        for o, body in ops[("RECEIVE", t["id"])]:
            if body["damaged"]:
                log.append(
                    {"date": o["created_at"][:10], "reference": o["reference"], "sku": sku,
                     "location": t["destination"], "cause": "Damaged in transit",
                     "units": -body["damaged"], "reason": o["reason"]}
                )
        for o, _ in ops[("SHORTFALL", t["id"])]:
            log.append(
                {"date": o["created_at"][:10], "reference": o["reference"], "sku": sku,
                 "location": t["destination"], "cause": "Missing in transit",
                 "units": -t["lost"], "reason": o["reason"]}
            )
    for o, body in ops[("QUARANTINE", None)]:
        if body["disposition"] == "DISCARD":
            log.append(
                {"date": o["created_at"][:10], "reference": o["reference"],
                 "sku": products[body["product_id"]]["sku"], "location": body["location"],
                 "cause": "Quarantine discard", "units": -body["quantity"], "reason": o["reason"]}
            )
    log.sort(key=lambda e: (e["date"], e["reference"]))
    fixture = db.execute("SELECT fixture FROM stock_meta").fetchone()
    return {
        "fixture": bool(fixture and fixture[0]),
        "products": [products[k] for k in sorted(products, key=lambda k: products[k]["sku"])],
        "positions": positions,
        "counts": counts,
        "transfers": transfers,
        "discrepancies": log,
    }


def write_workbook(data, path):
    from openpyxl import Workbook
    from openpyxl.formatting.rule import CellIsRule, FormulaRule
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    ink, tape, paper = "16130F", "E2231A", "FFE3E9"
    head_font = Font(name="Arial", bold=True, color="FFFFFF", size=10)
    head_fill = PatternFill("solid", fgColor=ink)
    body = Font(name="Arial", size=10)
    calc = Font(name="Arial", size=10, color="000000")
    link = Font(name="Arial", size=10, color="2F2D2A")
    rule = Border(bottom=Side(style="thin", color=tape))
    red = Font(name="Arial", size=10, color="B42318", bold=True)
    INT, PCT = '#,##0;[Red]-#,##0;"-"', "0.0%"

    wb = Workbook()

    def table(ws, headers, rows, widths, formats=None):
        """Write a header row and data rows; return the last data row (>=2 even when empty)."""
        for c, (h, w) in enumerate(zip(headers, widths), 1):
            cell = ws.cell(1, c, h)
            cell.font, cell.fill, cell.border = head_font, head_fill, rule
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            ws.column_dimensions[get_column_letter(c)].width = w
        ws.row_dimensions[1].height = 30
        for r, row in enumerate(rows, 2):
            for c, v in enumerate(row, 1):
                cell = ws.cell(r, c, v)
                is_formula = isinstance(v, str) and v.startswith("=")
                cell.font = (link if "!" in v else calc) if is_formula else body
                if formats and formats.get(c):
                    cell.number_format = formats[c]
        ws.freeze_panes = "A2"
        last = max(len(rows) + 1, 2)
        ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{last}"
        return last

    # Positions ------------------------------------------------------------------------
    pos = wb.active
    pos.title = "Positions"
    rows = []
    for i, p in enumerate(data["positions"], 2):
        rows.append([p["sku"], p["name"], p["location"], p["AVAILABLE"], p["RESERVED"],
                     p["TRANSIT"], p["QUARANTINE"], f"=SUM(D{i}:G{i})"])
    pos_last = table(
        pos, ["SKU", "Item", "Location", "Available", "Reserved", "In transit (from here)",
              "Quarantine", "Total custody"], rows, [11, 24, 11, 11, 11, 14, 12, 13],
        {c: INT for c in range(4, 9)})

    # Missing parts --------------------------------------------------------------------
    mp = wb.create_sheet("Missing parts")
    P = f"Positions!$A$2:$A${pos_last}"
    rows = []
    for i, p in enumerate(data["products"], 2):
        rows.append([
            p["sku"], p["name"], p["reorder_point"],
            f"=SUMIFS(Positions!$D$2:$D${pos_last},{P},A{i})",
            f"=SUMIFS(Positions!$E$2:$E${pos_last},{P},A{i})",
            f"=SUMIFS(Positions!$F$2:$F${pos_last},{P},A{i})",
            f"=SUMIFS(Positions!$G$2:$G${pos_last},{P},A{i})",
            f"=MAX(0,C{i}-D{i})",
            f"=MAX(0,H{i}-F{i})",
            f'=IF(D{i}=0,"Stockout",IF(I{i}>0,"Reorder",IF(H{i}>0,"Covered by inbound","OK")))',
        ])
    mp_last = table(
        mp, ["SKU", "Item", "Reorder point", "Available (all sites)", "Reserved", "In transit",
             "Quarantine", "Below reorder by", "Still to order", "Status"],
        rows, [11, 24, 11, 13, 11, 11, 12, 13, 12, 18], {c: INT for c in range(3, 10)})
    mp.conditional_formatting.add(
        f"J2:J{mp_last}", FormulaRule(formula=['OR(J2="Reorder",J2="Stockout")'],
                                      font=red, fill=PatternFill("solid", fgColor=paper)))
    mp["L1"], mp["L2"] = "How to read", (
        "Reorder point is the item's saved minimum. 'Below reorder by' compares it with "
        "available stock at every site; 'Still to order' nets off units already in transit.")
    mp.merge_cells("L2:L6")
    mp["L1"].font, mp["L2"].font = Font(name="Arial", bold=True, size=10), body
    mp["L2"].alignment = Alignment(wrap_text=True, vertical="top")
    mp.column_dimensions["L"].width = 46

    # Cycle counts ---------------------------------------------------------------------
    cc = wb.create_sheet("Cycle counts")
    rows = []
    for i, c in enumerate(data["counts"], 2):
        rows.append([c["date"], c["reference"], c["sku"], c["name"], c["location"],
                     c["system"], c["counted"], f"=G{i}-F{i}", f"=ABS(H{i})",
                     f'=IF(F{i}=0,IF(G{i}=0,0,1),I{i}/F{i})',
                     f'=IF(H{i}=0,"Match",IF(H{i}<0,"Short","Over"))', c["counter"], c["reason"]])
    cc_last = table(
        cc, ["Date", "Count ref", "SKU", "Item", "Location", "System qty", "Counted qty",
             "Variance", "Abs variance", "Variance %", "Result", "Counted by", "Note"],
        rows, [11, 12, 10, 22, 10, 11, 11, 10, 11, 11, 9, 16, 36],
        {6: INT, 7: INT, 8: INT, 9: INT, 10: PCT})
    for col in ("H", "K"):
        cc.conditional_formatting.add(
            f"{col}2:{col}{cc_last}",
            FormulaRule(formula=["$H2<>0"], font=red, fill=PatternFill("solid", fgColor=paper)))

    # Transfers ------------------------------------------------------------------------
    tr = wb.create_sheet("Transfer exceptions")
    rows = []
    for i, t in enumerate(data["transfers"], 2):
        rows.append([t["reference"], t["date"], t["sku"], t["source"], t["destination"],
                     t["shipped"], t["good"], t["damaged"], t["lost"],
                     f"=F{i}-G{i}-H{i}-I{i}", f"=IF(F{i}=0,0,G{i}/F{i})", t["state"], t["notes"]])
    tr_last = table(
        tr, ["Transfer", "Created", "SKU", "From", "To", "Shipped", "Received good",
             "Damaged", "Missing", "Outstanding", "Fill rate", "State", "Receiving notes"],
        rows, [11, 11, 10, 9, 9, 10, 11, 10, 10, 12, 10, 12, 44],
        {6: INT, 7: INT, 8: INT, 9: INT, 10: INT, 11: PCT})
    tr.conditional_formatting.add(f"H2:I{tr_last}", CellIsRule(operator="greaterThan", formula=["0"], font=red))

    # Discrepancy log & root causes -----------------------------------------------------
    dl = wb.create_sheet("Discrepancy log")
    rows = [[e["date"], e["reference"], e["sku"], e["location"], e["cause"], e["units"],
             f"=ABS(F{i})", e["reason"]] for i, e in enumerate(data["discrepancies"], 2)]
    dl_last = table(dl, ["Date", "Reference", "SKU", "Location", "Root cause", "Unit change",
                         "Units affected", "Recorded reason"], rows,
                    [11, 12, 10, 10, 20, 11, 12, 52], {6: INT, 7: INT})

    rc = wb.create_sheet("Root causes")
    E, G = f"'Discrepancy log'!$E$2:$E${dl_last}", f"'Discrepancy log'!$G$2:$G${dl_last}"
    rows = []
    n = len(CAUSES)
    for i, cause in enumerate(CAUSES, 2):
        rows.append([cause, f"=COUNTIF({E},A{i})", f"=SUMIFS({G},{E},A{i})",
                     f"=IF(SUM($C$2:$C${n + 1})=0,0,C{i}/SUM($C$2:$C${n + 1}))",
                     f"=IF(B{i}=0,0,C{i}/B{i})"])
    rows.append(["Total", f"=SUM(B2:B{n + 1})", f"=SUM(C2:C{n + 1})", f"=SUM(D2:D{n + 1})",
                 f"=IF(B{n + 2}=0,0,C{n + 2}/B{n + 2})"])
    table(rc, ["Root cause", "Events", "Units affected", "Share of units", "Units per event"],
          rows, [22, 10, 14, 14, 15], {2: INT, 3: INT, 4: PCT, 5: "0.0"})
    rc.auto_filter.ref = None
    for c in range(1, 6):
        rc.cell(n + 2, c).font = Font(name="Arial", bold=True, size=10)
        rc.cell(n + 2, c).border = Border(top=Side(style="thin", color=ink))
    rc.conditional_formatting.add(
        f"D2:D{n + 1}", FormulaRule(formula=[f"AND(D2>0,D2=MAX($D$2:$D${n + 1}))"], font=red,
                                    fill=PatternFill("solid", fgColor=paper)))

    # Summary --------------------------------------------------------------------------
    sm = wb.create_sheet("Summary", 0)
    sm.column_dimensions["A"].width, sm.column_dimensions["B"].width = 36, 20
    sm.column_dimensions["C"].width = 62
    sm["A1"] = "Inventory control report"
    sm["A1"].font = Font(name="Arial", bold=True, size=16, color=ink)
    sm["A2"] = ("Made-up stock, to show how it works" if data["fixture"] else "Generated from the Stockroom ledger")
    sm["A2"].font = Font(name="Arial", italic=True, size=10, color="6B6B6B")
    cr = f"'Cycle counts'!$H$2:$H${cc_last}"
    kpis = [
        ("Stock position", None, None, None),
        ("SKUs on file", f"=COUNTA('Missing parts'!$A$2:$A${mp_last})", INT, "Items in the catalog"),
        ("Units in custody", f"=SUM(Positions!$H$2:$H${pos_last})", INT, "Available + reserved + in transit + quarantine"),
        ("SKUs below reorder point", f"=COUNTIF('Missing parts'!$H$2:$H${mp_last},\">0\")", INT, "Listed on the Missing parts sheet"),
        ("SKUs out of stock", f"=COUNTIF('Missing parts'!$J$2:$J${mp_last},\"Stockout\")", INT, "No available units at any site"),
        ("Cycle counting", None, None, None),
        ("Count lines", f"=COUNTA('Cycle counts'!$B$2:$B${cc_last})", INT, "Bins counted"),
        ("Lines matching the system", f"=COUNTIF({cr},0)", INT, None),
        ("Count accuracy (lines)", "=IF(B10=0,0,B11/B10)", PCT, "Share of counted bins with zero variance"),
        ("System units in counted bins", f"=SUM('Cycle counts'!$F$2:$F${cc_last})", INT, None),
        ("Net variance (units)", f"=SUM({cr})", INT, "Negative means stock was missing"),
        ("Absolute variance (units)", f"=SUM('Cycle counts'!$I$2:$I${cc_last})", INT, None),
        ("Inventory accuracy (units)", "=IF(B13=0,0,1-B15/B13)", PCT, "1 - absolute variance / system units"),
        ("Transit and losses", None, None, None),
        ("Units shipped between sites", f"=SUM('Transfer exceptions'!$F$2:$F${tr_last})", INT, None),
        ("Units damaged in transit", f"=SUM('Transfer exceptions'!$H$2:$H${tr_last})", INT, None),
        ("Units missing in transit", f"=SUM('Transfer exceptions'!$I$2:$I${tr_last})", INT, "Confirmed shortfalls"),
        ("Units still outstanding", f"=SUM('Transfer exceptions'!$J$2:$J${tr_last})", INT, "Reserved or on the road"),
        ("Top root cause (by units)", f"=IF(MAX('Root causes'!$C$2:$C${n + 1})=0,\"None recorded\",INDEX('Root causes'!$A$2:$A${n + 1},MATCH(MAX('Root causes'!$C$2:$C${n + 1}),'Root causes'!$C$2:$C${n + 1},0)))", None, "See the Root causes sheet"),
    ]
    r = 4
    for name, formula, fmt, note in kpis:
        if formula is None:
            sm.cell(r, 1, name).font = Font(name="Arial", bold=True, size=11, color=tape)
            sm.cell(r, 1).border = rule
            sm.cell(r, 2).border = sm.cell(r, 3).border = rule
        else:
            sm.cell(r, 1, name).font = body
            v = sm.cell(r, 2, formula)
            v.font = Font(name="Arial", size=11, bold=True, color=ink)
            v.alignment = Alignment(horizontal="right")
            if fmt:
                v.number_format = fmt
            if note:
                sm.cell(r, 3, note).font = Font(name="Arial", size=9, color="6B6B6B")
                sm.cell(r, 3).alignment = Alignment(indent=2)
        r += 1
    assert sm["A10"].value == "Count lines" and sm["A16"].value == "Inventory accuracy (units)"
    sm.conditional_formatting.add(
        "B16", CellIsRule(operator="lessThan", formula=["0.95"], font=red))
    sm.sheet_view.showGridLines = False
    for ws in wb.worksheets:
        ws.sheet_properties.tabColor = tape if ws.title == "Summary" else ink
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.print_options.gridLines = False
        ws.page_margins.left = ws.page_margins.right = 0.4
        if ws.title != "Summary":
            ws.print_title_rows = "1:1"
    wb.calculation.fullCalcOnLoad = True
    wb.save(path)
    return path
