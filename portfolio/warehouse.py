"""Single-writer SQLite warehouse ledger with explicit custody buckets.

Each command and its idempotency receipt commit together. Cached positions are
checked against the append-only postings by audit(); they are not the audit log.
"""

import hashlib
import json
import re
import uuid

from .validation import ConflictError, NotFoundError, ValidationError

BUCKETS = ("AVAILABLE", "RESERVED", "TRANSIT", "QUARANTINE")
SCHEMA = """
CREATE TABLE IF NOT EXISTS stock_meta (version INTEGER PRIMARY KEY CHECK(version=1), workspace_id TEXT NOT NULL,
 fixture INTEGER NOT NULL DEFAULT 0 CHECK(fixture IN (0,1)));
CREATE TABLE IF NOT EXISTS stock_locations (
 code TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stock_positions (
 product_id INTEGER NOT NULL REFERENCES products(id),
 location TEXT NOT NULL REFERENCES stock_locations(code),
 bucket TEXT NOT NULL CHECK(bucket IN ('AVAILABLE','RESERVED','TRANSIT','QUARANTINE')),
 quantity INTEGER NOT NULL CHECK(quantity >= 0), version INTEGER NOT NULL CHECK(version >= 1),
 PRIMARY KEY(product_id,location,bucket));
CREATE TABLE IF NOT EXISTS stock_operations (
 id INTEGER PRIMARY KEY, kind TEXT NOT NULL, reference TEXT NOT NULL,
 actor TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS stock_postings (
 id INTEGER PRIMARY KEY, operation_id INTEGER NOT NULL REFERENCES stock_operations(id),
 product_id INTEGER NOT NULL REFERENCES products(id),
 location TEXT NOT NULL REFERENCES stock_locations(code), bucket TEXT NOT NULL,
 delta INTEGER NOT NULL CHECK(delta != 0));
CREATE INDEX IF NOT EXISTS stock_postings_position ON stock_postings(product_id,location,bucket);
CREATE TABLE IF NOT EXISTS stock_transfers (
 id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
 source TEXT NOT NULL REFERENCES stock_locations(code),
 destination TEXT NOT NULL REFERENCES stock_locations(code),
 quantity INTEGER NOT NULL CHECK(quantity > 0),
 good INTEGER NOT NULL DEFAULT 0, damaged INTEGER NOT NULL DEFAULT 0,
 lost INTEGER NOT NULL DEFAULT 0,
 state TEXT NOT NULL CHECK(state IN ('RESERVED','IN_TRANSIT','PARTIAL','RECEIVED','VARIANCE','CANCELLED')),
 version INTEGER NOT NULL DEFAULT 1,
 reference TEXT NOT NULL UNIQUE,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 CHECK(source != destination), CHECK(good >= 0 AND damaged >= 0 AND lost >= 0),
 CHECK(good + damaged + lost <= quantity));
CREATE TABLE IF NOT EXISTS stock_requests (
 request_key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, response TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS stock_operations_immutable_update BEFORE UPDATE ON stock_operations
 BEGIN SELECT RAISE(ABORT,'Operations are append-only'); END;
CREATE TRIGGER IF NOT EXISTS stock_operations_immutable_delete BEFORE DELETE ON stock_operations
 BEGIN SELECT RAISE(ABORT,'Operations are append-only'); END;
CREATE TRIGGER IF NOT EXISTS stock_postings_immutable_update BEFORE UPDATE ON stock_postings
 BEGIN SELECT RAISE(ABORT,'Postings are append-only'); END;
CREATE TRIGGER IF NOT EXISTS stock_postings_immutable_delete BEFORE DELETE ON stock_postings
 BEGIN SELECT RAISE(ABORT,'Postings are append-only'); END;
"""


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False
    )


def label(value, name, maximum=200):
    if (
        not isinstance(value, str)
        or not value.strip()
        or len(value) > maximum
        or any(ord(c) < 32 or ord(c) == 127 for c in value)
    ):
        raise ValidationError(f"{name} requires 1–{maximum} printable characters")
    return value.strip()


def number(value, name, low=0, high=1_000_000):
    if type(value) is not int or not low <= value <= high:
        raise ValidationError(f"{name} must be an integer from {low} to {high}")
    return value


def location_code(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Z][A-Z0-9-]{0,15}", value):
        raise ValidationError(
            "Location code requires 1–16 uppercase letters, digits or hyphens"
        )
    return value


def initialize(db):
    db.executescript(SCHEMA)
    with db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM stock_meta").fetchone():
            return
        db.execute("INSERT INTO stock_locations VALUES ('MAIN','Main warehouse')")
        rows = db.execute(
            "SELECT product_id,SUM(delta) quantity FROM movements GROUP BY product_id"
        ).fetchall()
        for row in rows:
            if row["quantity"] < 0:
                raise ValueError(
                    "Existing movement ledger has negative stock; migration stopped"
                )
            if row["quantity"]:
                op = operation(
                    db,
                    "MIGRATION",
                    "Legacy opening",
                    "Migration",
                    "Existing ledger carried into MAIN",
                    {},
                )
                post(db, op, row["product_id"], "MAIN", "AVAILABLE", row["quantity"])
        db.execute(
            "INSERT INTO stock_meta(version,workspace_id) VALUES (1,?)",
            (str(uuid.uuid4()),),
        )


def operation(db, kind, reference, actor, reason, payload):
    if db.execute("SELECT COUNT(*) FROM stock_operations").fetchone()[0] >= 100_000:
        raise ConflictError(
            "This local workspace has reached its 100,000-operation limit"
        )
    return db.execute(
        "INSERT INTO stock_operations(kind,reference,actor,reason,payload) VALUES (?,?,?,?,?)",
        (kind, reference, actor, reason, canonical(payload)),
    ).lastrowid


def position(db, product, location, bucket="AVAILABLE"):
    row = db.execute(
        "SELECT quantity,version FROM stock_positions WHERE product_id=? AND location=? AND bucket=?",
        (product, location, bucket),
    ).fetchone()
    return dict(row) if row else {"quantity": 0, "version": 0}


def post(db, op, product, location, bucket, delta):
    if not delta:
        return
    old = position(db, product, location, bucket)
    if old["quantity"] + delta < 0:
        raise ConflictError(
            f"Insufficient {bucket.lower()} stock at {location}: {old['quantity']} units"
        )
    db.execute(
        """INSERT INTO stock_positions VALUES (?,?,?,?,1)
        ON CONFLICT(product_id,location,bucket) DO UPDATE SET
        quantity=excluded.quantity, version=version+1""",
        (product, location, bucket, old["quantity"] + delta),
    )
    db.execute(
        "INSERT INTO stock_postings(operation_id,product_id,location,bucket,delta) VALUES (?,?,?,?,?)",
        (op, product, location, bucket, delta),
    )


def legacy_movement(db, product, delta, note, movement_id):
    """Called inside the original movement transaction; legacy API addresses MAIN."""
    if position(db, product, "MAIN")["quantity"] + delta < 0:
        raise ValidationError("Insufficient available stock at MAIN")
    op = operation(
        db,
        "RECEIPT" if delta > 0 else "ISSUE",
        f"Legacy movement {movement_id}",
        "Local operator",
        note,
        {"legacy_movement_id": movement_id},
    )
    post(db, op, product, "MAIN", "AVAILABLE", delta)


def external_movement(db, product, delta, reason, category):
    if delta:
        db.execute(
            "INSERT INTO movements(product_id,delta,note,category) VALUES (?,?,?,?)",
            (product, delta, reason, category),
        )


def transfer(db, identity):
    row = db.execute("SELECT * FROM stock_transfers WHERE id=?", (identity,)).fetchone()
    if row is None:
        raise NotFoundError("Transfer not found")
    return dict(row)


FIELDS = {
    "location": {"code", "name"},
    "receipt": {"product_id", "location", "quantity"},
    "issue": {"product_id", "location", "quantity"},
    "reserve": {"product_id", "source", "destination", "quantity"},
    "dispatch": {"expected_version"},
    "cancel": {"expected_version"},
    "receive": {"expected_version", "good", "damaged"},
    "shortfall": {"expected_version"},
    "count": {"product_id", "location", "observed", "expected_version"},
    "quarantine": {"product_id", "location", "quantity", "disposition"},
}
COMMON = {"request_key", "reference", "actor", "reason"}


def command(db, action, data, identity=None):
    """Apply one bounded command. Do not call with an already-open transaction."""
    if action not in FIELDS:
        raise NotFoundError("Unknown warehouse command")
    if not isinstance(data, dict) or set(data) != FIELDS[action] | COMMON:
        raise ValidationError("Command fields differ from the documented contract")
    key = data["request_key"]
    if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", key):
        raise ValidationError(
            "request_key requires 1–128 ASCII letters, digits or _ . : -"
        )
    reference = label(data["reference"], "reference", 80)
    actor = label(data["actor"], "actor", 80)
    reason = label(data["reason"], "reason", 500)
    fingerprint = hashlib.sha256(
        canonical([action, identity, data]).encode()
    ).hexdigest()
    if db.in_transaction:
        raise RuntimeError("Warehouse command requires ownership of its transaction")
    with db:
        db.execute("BEGIN IMMEDIATE")
        prior = db.execute(
            "SELECT fingerprint,response FROM stock_requests WHERE request_key=?",
            (key,),
        ).fetchone()
        if prior:
            if prior["fingerprint"] != fingerprint:
                raise ConflictError("This request key belongs to a different command")
            return {**json.loads(prior["response"]), "replayed": True}
        op = operation(
            db,
            action.upper(),
            reference,
            actor,
            reason,
            {"transfer_id": identity, **data},
        )
        result = {"operation_id": op, "replayed": False}
        if action == "location":
            code, name = location_code(data["code"]), label(data["name"], "name", 80)
            if db.execute("SELECT COUNT(*) FROM stock_locations").fetchone()[0] >= 100:
                raise ConflictError("Workspace supports at most 100 locations")
            db.execute("INSERT INTO stock_locations VALUES (?,?)", (code, name))
            result["location"] = code
        elif action in {"receipt", "issue", "reserve", "count", "quarantine"}:
            product = number(data["product_id"], "product_id", 1, 2**63 - 1)
            if not db.execute(
                "SELECT 1 FROM products WHERE id=?", (product,)
            ).fetchone():
                raise NotFoundError("Product not found")
            locations = (
                [data["source"], data["destination"]]
                if action == "reserve"
                else [data["location"]]
            )
            for loc in locations:
                location_code(loc)
                if not db.execute(
                    "SELECT 1 FROM stock_locations WHERE code=?", (loc,)
                ).fetchone():
                    raise NotFoundError("Location not found")
            loc = locations[0]
            if action in {"receipt", "issue"}:
                delta = number(data["quantity"], "quantity", 1) * (
                    1 if action == "receipt" else -1
                )
                post(db, op, product, loc, "AVAILABLE", delta)
                external_movement(
                    db, product, delta, f"{reference}: {reason}", action.upper()
                )
            elif action == "reserve":
                if locations[0] == locations[1]:
                    raise ValidationError("Transfer locations must differ")
                quantity = number(data["quantity"], "quantity", 1)
                post(db, op, product, loc, "AVAILABLE", -quantity)
                post(db, op, product, loc, "RESERVED", quantity)
                identity = db.execute(
                    """INSERT INTO stock_transfers(product_id,source,destination,quantity,state,reference)
                    VALUES (?,?,?,?,'RESERVED',?)""",
                    (product, loc, locations[1], quantity, reference),
                ).lastrowid
                result["transfer"] = transfer(db, identity)
            elif action == "count":
                old = position(db, product, loc)
                version = number(
                    data["expected_version"], "expected_version", 0, 2**63 - 1
                )
                if old["version"] != version:
                    raise ConflictError(
                        "The available bin changed during counting. Refresh and recount before posting."
                    )
                observed = number(data["observed"], "observed")
                delta = observed - old["quantity"]
                post(db, op, product, loc, "AVAILABLE", delta)
                external_movement(
                    db, product, delta, f"Count {reference}: {reason}", "COUNT"
                )
                result.update(before=old["quantity"], observed=observed, variance=delta)
            else:
                quantity = number(data["quantity"], "quantity", 1)
                if not isinstance(data["disposition"], str) or data[
                    "disposition"
                ] not in {"RELEASE", "DISCARD"}:
                    raise ValidationError("disposition must be RELEASE or DISCARD")
                post(db, op, product, loc, "QUARANTINE", -quantity)
                if data["disposition"] == "RELEASE":
                    post(db, op, product, loc, "AVAILABLE", quantity)
                else:
                    external_movement(
                        db,
                        product,
                        -quantity,
                        f"Quarantine {reference}: {reason}",
                        "QUARANTINE",
                    )
        else:
            row = transfer(db, number(identity, "transfer_id", 1, 2**63 - 1))
            if (
                number(data["expected_version"], "expected_version", 1, 2**63 - 1)
                != row["version"]
            ):
                raise ConflictError(
                    "This transfer changed. Refresh its current quantities before continuing."
                )
            product, loc = row["product_id"], row["source"]
            if action in {"dispatch", "cancel"}:
                if row["state"] != "RESERVED":
                    raise ConflictError(
                        "Only a reserved transfer can be dispatched or cancelled"
                    )
                post(db, op, product, loc, "RESERVED", -row["quantity"])
                post(
                    db,
                    op,
                    product,
                    loc,
                    "TRANSIT" if action == "dispatch" else "AVAILABLE",
                    row["quantity"],
                )
                state = "IN_TRANSIT" if action == "dispatch" else "CANCELLED"
                db.execute(
                    "UPDATE stock_transfers SET state=?,version=version+1 WHERE id=?",
                    (state, identity),
                )
            else:
                if row["state"] not in {"IN_TRANSIT", "PARTIAL"}:
                    raise ConflictError(
                        "Only dispatched stock can be received or reconciled"
                    )
                remaining = row["quantity"] - row["good"] - row["damaged"] - row["lost"]
                good = damaged = lost = 0
                if action == "receive":
                    good, damaged = (
                        number(data["good"], "good"),
                        number(data["damaged"], "damaged"),
                    )
                    if not 1 <= good + damaged <= remaining:
                        raise ValidationError(
                            f"Receipt must contain 1–{remaining} units in total"
                        )
                    post(db, op, product, row["destination"], "AVAILABLE", good)
                    post(db, op, product, row["destination"], "QUARANTINE", damaged)
                else:
                    lost = remaining
                    external_movement(
                        db,
                        product,
                        -lost,
                        f"Shortfall {reference}: {reason}",
                        "SHORTFALL",
                    )
                post(db, op, product, loc, "TRANSIT", -(good + damaged + lost))
                finished = good + damaged + lost == remaining
                state = (
                    (
                        "VARIANCE"
                        if row["damaged"] + damaged + row["lost"] + lost
                        else "RECEIVED"
                    )
                    if finished
                    else "PARTIAL"
                )
                db.execute(
                    """UPDATE stock_transfers SET good=good+?,damaged=damaged+?,lost=lost+?,state=?,version=version+1
                    WHERE id=?""",
                    (good, damaged, lost, state, identity),
                )
            result["transfer"] = transfer(db, identity)
        db.execute(
            "INSERT INTO stock_requests VALUES (?,?,?)",
            (key, fingerprint, canonical(result)),
        )
        return result


def snapshot(db):
    """One read transaction binds products, custody quantities, transfers and journal."""
    if db.in_transaction:
        return _snapshot(db)
    with db:
        db.execute("BEGIN")
        return _snapshot(db)


def _snapshot(db):
    return {
        "workspace_id": db.execute("SELECT workspace_id FROM stock_meta").fetchone()[0],
        "fictional_fixture": bool(
            db.execute("SELECT fixture FROM stock_meta").fetchone()[0]
        ),
        "locations": [
            dict(r) for r in db.execute("SELECT * FROM stock_locations ORDER BY code")
        ],
        "positions": [
            dict(r)
            for r in db.execute(
                "SELECT * FROM stock_positions ORDER BY location,product_id,bucket"
            )
        ],
        "transfers": [
            dict(r)
            for r in db.execute(
                "SELECT * FROM stock_transfers ORDER BY id DESC LIMIT 300"
            )
        ],
        "transfer_count": db.execute("SELECT COUNT(*) FROM stock_transfers").fetchone()[
            0
        ],
        "open_transfer_count": db.execute(
            "SELECT COUNT(*) FROM stock_transfers WHERE state IN ('RESERVED','IN_TRANSIT','PARTIAL')"
        ).fetchone()[0],
        "journal": [
            dict(r)
            for r in db.execute(
                "SELECT * FROM stock_operations ORDER BY id DESC LIMIT 100"
            )
        ],
        "operation_count": db.execute(
            "SELECT COUNT(*) FROM stock_operations"
        ).fetchone()[0],
        "products": [
            dict(r) for r in db.execute("SELECT * FROM products ORDER BY name,id")
        ],
        "policy": "Local operator identities are audit labels, not authenticated users.",
    }


def audit(db):
    """Independent reductions of persisted postings and transfer obligations."""
    with db:
        db.execute("BEGIN")
        expected = {
            (r[0], r[1], r[2]): r[3]
            for r in db.execute(
                "SELECT product_id,location,bucket,SUM(delta) FROM stock_postings GROUP BY product_id,location,bucket"
            )
        }
        actual = {
            (r[0], r[1], r[2]): r[3]
            for r in db.execute(
                "SELECT product_id,location,bucket,quantity FROM stock_positions"
            )
        }
        errors = []
        for key in expected.keys() | actual.keys():
            if expected.get(key, 0) != actual.get(key, 0):
                errors.append(
                    {
                        "type": "position",
                        "key": list(key),
                        "expected": expected.get(key, 0),
                        "actual": actual.get(key, 0),
                    }
                )
        for r in db.execute("SELECT id FROM products"):
            product = r[0]
            total = sum(q for (p, _, _), q in actual.items() if p == product)
            ledger = db.execute(
                "SELECT COALESCE(SUM(delta),0) FROM movements WHERE product_id=?",
                (product,),
            ).fetchone()[0]
            if total != ledger:
                errors.append(
                    {
                        "type": "global_stock",
                        "product_id": product,
                        "positions": total,
                        "movements": ledger,
                    }
                )
        obligations = {}
        for r in db.execute("SELECT * FROM stock_transfers"):
            delivered = r["good"] + r["damaged"] + r["lost"]
            invalid = (
                (
                    r["state"] in {"RESERVED", "CANCELLED", "IN_TRANSIT"}
                    and delivered != 0
                )
                or (r["state"] == "PARTIAL" and not 0 < delivered < r["quantity"])
                or (
                    r["state"] in {"RECEIVED", "VARIANCE"}
                    and delivered != r["quantity"]
                )
                or (r["state"] == "RECEIVED" and (r["damaged"] or r["lost"]))
                or (r["state"] == "VARIANCE" and not (r["damaged"] or r["lost"]))
            )
            if invalid:
                errors.append({"type": "transfer_state", "id": r["id"]})
            if r["state"] == "RESERVED":
                key, quantity = (
                    (r["product_id"], r["source"], "RESERVED"),
                    r["quantity"],
                )
            elif r["state"] in {"IN_TRANSIT", "PARTIAL"}:
                key = (r["product_id"], r["source"], "TRANSIT")
                quantity = r["quantity"] - r["good"] - r["damaged"] - r["lost"]
            else:
                continue
            obligations[key] = obligations.get(key, 0) + quantity
        for key in obligations.keys() | {
            k for k in actual if k[2] in {"RESERVED", "TRANSIT"}
        }:
            if obligations.get(key, 0) != actual.get(key, 0):
                errors.append({"type": "transfer_obligation", "key": list(key)})
        return {
            "passed": not errors,
            "errors": errors,
            "positions_checked": len(actual),
            "postings_checked": db.execute(
                "SELECT COUNT(*) FROM stock_postings"
            ).fetchone()[0],
        }


def journal_csv(db):
    from .data_apps import safe_csv

    cursor = db.execute("""SELECT o.id,o.created_at,o.kind,o.reference,o.actor,o.reason,p.sku,
        j.location,j.bucket,j.delta FROM stock_operations o LEFT JOIN stock_postings j ON j.operation_id=o.id
        LEFT JOIN products p ON p.id=j.product_id ORDER BY o.id,j.id""")
    try:
        yield safe_csv(
            [
                "Operation",
                "UTC",
                "Type",
                "Reference",
                "Operator",
                "Reason",
                "SKU",
                "Location",
                "Bucket",
                "Quantity change",
            ],
            [],
        )
        while batch := cursor.fetchmany(500):
            yield safe_csv(
                [],
                [["" if v is None else str(v) for v in row] for row in batch],
                include_header=False,
            )
    finally:
        cursor.close()
