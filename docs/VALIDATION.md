# Validation

The retained [recovery report](validation/warehouse-recovery.json) was produced by executing `python scripts/validate_warehouse.py` on Windows with Python 3.13 and SQLite 3.50.4. It records exact versions, normalized source hashes, process IDs and observed outcomes. Re-running the script creates independent temporary databases and overwrites only its report.

| Experiment                                               | Observed outcome                                                                                                                                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kill writer before commit                                | Concurrent reader sees zero units and no receipt. Reconnection sees no partial effect. Retry applies 17 units once.                                                                             |
| Kill writer after domain commit; discard its result      | Concurrent reader sees the complete 34-unit balance and request receipt. Retry replays the original result without adding stock. This is a staged writer process, not a killed HTTP connection. |
| Twelve concurrent identical receipts                     | One effect, eleven replays.                                                                                                                                                                     |
| Partial/damaged delivery, shortfall, release and discard | Independent CSV reduction matches custody positions, external balance and remaining transfer obligations. Final fixture balance: 32 units.                                                      |
| Deliberately corrupt cached available stock              | The independent reducer rejects the mismatch; the test rolls the mutation back.                                                                                                                 |
| SQLite integrity                                         | `PRAGMA integrity_check` returns `ok`.                                                                                                                                                          |

The Python suite additionally covers competing reservations, competing version-fenced deliveries, failed-command rollback, stale counts, over-receiving, immutable journal triggers, migration from the original schema, legacy idempotency, complete CSV export, HTTP errors/origin checks and workspace UUID conflicts. JavaScript transport checks cover complete-response deadlines, cancellation, HTTP errors and uncertain-write messages. These checks use generated fixtures; no employer or real warehouse data is involved.

The final local run passed 44 Python tests and 4 JavaScript transport tests. HTTP regressions include container-valued quarantine dispositions returning 400 without saving an operation. Four concurrent initializers of an original-schema WAL database migrate the opening balance once.

The server does not contain a crash endpoint. The failure script installs its pause only in its own child process and kills that exact owned PID. This is process-kill recovery, **not power-loss testing**. `synchronous=FULL` is a configured SQLite policy, not a claim that the host storage survives every power-loss mode.

## Browser evidence

The repository screenshots are captured from the running local application with its fictional fixture database. They cover inventory, partial transfer receiving, quarantine, a stale-count rejection, ledger reconciliation and a mobile viewport. They are UI observations, not image-generated mockups. The original `docs/app.png` remains a historical pre-rebuild image and is not the current interface.

[Recorded browser actions and observed balances](validation/browser-qa.md).

## Reproduce

```sh
python -m unittest discover -s tests -v
python scripts/validate_warehouse.py
python check_js.py
node --test
```

CI runs these against supported Python versions on Linux and Windows. It uploads each run's recovery report. Passing unit tests do not replace browser review, and the local HTTP server is not a production server or throughput benchmark.
