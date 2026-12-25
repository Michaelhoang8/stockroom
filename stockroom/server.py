"""Local-only HTTP adapter; no third-party runtime dependencies."""

import argparse
import json
import os
import re
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from .db import connect, initialize
from . import capabilities, services, warehouse
from .validation import ValidationError, NotFoundError, ConflictError
from .json_input import decode, read_exact

STATIC = Path(__file__).parent / "static"
PAGES = {
    "/boxes": Path(__file__).parents[1] / "boxes" / "index.html",
    "/trips": Path(__file__).parents[1] / "dispatch" / "index.html",
}


def record_id(value):
    # SQLite row IDs are signed 64-bit integers; reject impossible IDs before binding.
    digits = value.lstrip("0")
    if (
        not digits
        or len(digits) > 19
        or (len(digits) == 19 and digits > "9223372036854775807")
    ):
        raise NotFoundError("Record not found")
    return int(digits)


def handler_for(database, api_key=None):
    api_key = os.environ.get("STOCKROOM_API_KEY", "") if api_key is None else api_key

    class Handler(BaseHTTPRequestHandler):
        body_timeout = 15

        def setup(self):
            super().setup()
            self.connection.settimeout(15)

        def parse_request(self):
            if not super().parse_request():
                return False
            hosts = self.headers.get_all("Host", [])
            match = (
                re.fullmatch(
                    r"(?:localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?",
                    hosts[0].strip(),
                    re.I,
                )
                if len(hosts) == 1
                else None
            )
            if (
                not match
                or match.group(1) is not None
                and not 1 <= int(match.group(1)) <= 65535
            ):
                self.close_connection = True
                self.reply(
                    400,
                    {
                        "error": "Use one loopback Host header: localhost, 127.0.0.1, or [::1]"
                    },
                )
                return False
            return True

        def is_rest(self):
            return False

        def do_PATCH(self):
            if self.is_rest():
                self.reply(404, {"error": "Not found"})
            else:
                self.reply(404, {"error": "Not found"})

        do_PUT = do_PATCH
        do_DELETE = do_PATCH
        do_OPTIONS = do_PATCH

        def reply(
            self,
            status,
            body,
            content_type="application/json; charset=utf-8",
            policy="default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        ):
            raw = (
                json.dumps(body).encode()
                if content_type.startswith("application/json")
                else body
            )
            try:
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Security-Policy", policy)
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(raw)
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True

        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            if self.is_rest():
                self.reply(404, {"error": "Not found"})
                return
            path = self.path.split("?", 1)[0]
            if path == "/api/warehouse/transfer":
                parameters = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
                if (
                    set(parameters) != {"reference"}
                    or len(parameters["reference"]) != 1
                    or not 1 <= len(parameters["reference"][0]) <= 80
                ):
                    self.reply(
                        400,
                        {
                            "error": "Provide one exact transfer reference (1–80 characters)"
                        },
                    )
                    return
                db = connect(database)
                try:
                    row = db.execute(
                        "SELECT * FROM stock_transfers WHERE reference=?",
                        (parameters["reference"][0],),
                    ).fetchone()
                    self.reply(200, dict(row)) if row else self.reply(
                        404, {"error": "Transfer reference not found"}
                    )
                finally:
                    db.close()
                return
            downloads = {
                "/api/movements.csv": (services.movement_csv, "stock-movements.csv"),
                "/api/warehouse/journal.csv": (
                    warehouse.journal_csv,
                    "custody-journal.csv",
                ),
            }
            if path in downloads:
                export, filename = downloads[path]
                db = connect(database)
                chunks = export(db)
                try:
                    first = next(chunks)
                    self.send_response(200)
                    self.send_header("Content-Type", "text/csv; charset=utf-8")
                    self.send_header(
                        "Content-Disposition", f'attachment; filename="{filename}"'
                    )
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Connection", "close")
                    self.close_connection = True
                    self.end_headers()
                    if self.command == "HEAD":
                        return
                    self.wfile.write(first.encode("utf-8"))
                    for chunk in chunks:
                        self.wfile.write(chunk.encode("utf-8"))
                except (BrokenPipeError, ConnectionResetError):
                    pass  # The download was cancelled; close its read cursor below.
                finally:
                    chunks.close()
                    db.close()
                return
            reads = {
                "/api/state": services.snapshot,
                "/api/warehouse/state": warehouse.snapshot,
                "/api/warehouse/audit": warehouse.audit,
            }
            if path in reads:
                db = connect(database)
                try:
                    self.reply(200, reads[path](db))
                finally:
                    db.close()
                return
            if path in PAGES:
                # One closed file each: everything is inside, and it can't fetch anything.
                self.reply(
                    200,
                    PAGES[path].read_bytes(),
                    "text/html; charset=utf-8",
                    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; "
                    "img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
                )
                return
            files = {
                "/": ("index.html", "text/html; charset=utf-8"),
                "/rest_transport.js": (
                    "rest_transport.js",
                    "text/javascript; charset=utf-8",
                ),
                "/app.js": ("app.js", "text/javascript; charset=utf-8"),
                "/fonts/Tape.woff2": ("fonts/Tape.woff2", "font/woff2"),
                "/fonts/Text400.woff2": ("fonts/Text400.woff2", "font/woff2"),
                "/fonts/Text700.woff2": ("fonts/Text700.woff2", "font/woff2"),
                "/style.css": ("style.css", "text/css; charset=utf-8"),
            }
            if path not in files:
                self.reply(404, {"error": "Not found"})
                return
            name, mime = files[path]
            raw = (STATIC / name).read_bytes()
            self.reply(200, json.loads(raw) if name == "openapi.json" else raw, mime)

        def do_POST(self):
            if self.is_rest():
                self.reply(404, {"error": "Not found"})
                return
            # Custom header + JSON prevent browser cross-origin form submissions.
            if (
                self.headers.get_all("X-Stockroom-Client") != ["browser"]
                or self.headers.get_content_type() != "application/json"
            ):
                self.reply(
                    403, {"error": "JSON requests require X-Stockroom-Client: browser"}
                )
                return
            origins = self.headers.get_all("Origin", [])
            if origins and origins != ["http://" + self.headers["Host"]]:
                self.reply(403, {"error": "Origin must match this local workspace"})
                return
            db = connect(database)
            try:
                if (
                    self.headers.get("Transfer-Encoding")
                    or len(self.headers.get_all("Content-Length", [])) != 1
                ):
                    raise ValidationError(
                        "Provide one Content-Length; transfer encoding is not supported"
                    )
                raw_length = self.headers.get("Content-Length", "")
                if not re.fullmatch(r"[0-9]{1,8}", raw_length):
                    raise ValidationError("A valid Content-Length is required")
                length = int(raw_length)
                limit = (
                    6_100_000
                    if self.path.startswith(
                        (
                            "/api/data/",
                            "/api/security/",
                            "/api/ml/",
                            "/api/devops/",
                            "/api/extensions/",
                        )
                    )
                    else 16384
                )
                if not 0 < length <= limit:
                    raise ValidationError(f"Request must contain 1–{limit} bytes")
                data = decode(
                    read_exact(self.rfile, length, self.connection, self.body_timeout)
                )
                if not isinstance(data, dict):
                    raise ValidationError("Expected a JSON object")
                if self.headers.get("X-Workspace-ID"):
                    current = db.execute(
                        "SELECT workspace_id FROM stock_meta"
                    ).fetchone()[0]
                    if self.headers.get_all("X-Workspace-ID") != [current]:
                        raise ConflictError(
                            "The workspace database changed. Reload before creating a new request."
                        )
                match = re.fullmatch(
                    r"/api/warehouse/(location|receipt|issue|reserve|count|quarantine)",
                    self.path,
                )
                if match:
                    result = warehouse.command(db, match[1], data)
                    self.reply(200 if result["replayed"] else 201, result)
                    return
                match = re.fullmatch(
                    r"/api/warehouse/transfers/([0-9]+)/(dispatch|cancel|receive|shortfall)",
                    self.path,
                )
                if match:
                    result = warehouse.command(db, match[2], data, record_id(match[1]))
                    self.reply(200, result)
                    return
                if self.path == "/api/extensions/stock-plan":
                    self.reply(200, capabilities.stock_plan(db, data))
                    return
                if self.path == "/api/products":
                    self.reply(201, services.product_create(db, data))
                    return
                if self.path == "/api/movements":
                    self.reply(201, services.movement_create(db, data))
                    return
                match = re.fullmatch("/api/products/(\\d+)/details", self.path)
                if match:
                    self.reply(
                        200, services.product_details(db, record_id(match[1]), data)
                    )
                    return
                raise NotFoundError("Route not found")
            except TimeoutError:
                self.reply(408, {"error": "Request body timed out"})
            except NotFoundError as error:
                self.reply(404, {"error": str(error)})
            except ConflictError as error:
                self.reply(409, {"error": str(error)})
            except sqlite3.IntegrityError:
                self.reply(
                    409,
                    {
                        "error": "Record conflicts with existing data. Check SKU, location and transfer reference uniqueness."
                    },
                )
            except sqlite3.OperationalError:
                self.reply(
                    503,
                    {
                        "error": "Workspace is temporarily busy. Retry the same request key and body."
                    },
                )
            except (ValueError, UnicodeError) as error:
                self.reply(400, {"error": str(error)})
            except Exception:
                self.log_error("Unexpected server error")
                self.reply(500, {"error": "Unexpected server error"})
            finally:
                db.close()

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--database", default="data/stockroom.db")
    args = parser.parse_args()
    initialize(args.database)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler_for(args.database))
    print(f"Stockroom: http://127.0.0.1:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
