# Custody ledger

The page shows the stock as it was last read. Commands run through the loopback HTTP adapter into a single SQLite database. `BEGIN IMMEDIATE` obtains the writer lock **before** checking a balance or expected version. A second writer waits, then evaluates the updated state; two reservations cannot both spend the same available units.

## One command, one commit

Within one transaction:

1. Find the request key. An identical action, transfer ID and body returns the original response; a different fingerprint conflicts.
2. Validate product/location, quantities, workflow state and expected version.
3. Append an operation and its signed postings; update cached custody positions and transfer state.
4. Append a global movement only when total stock changes externally.
5. Persist the result under the request key and commit.

The operation insertion happens before some validation, but any rejection rolls the entire transaction back, including that operation. A failed request does not consume its key. Replays are looked up before stale-state validation, so an old successful dispatch can still be recovered after later receiving has occurred.

The HTTP success response follows commit. If the response is lost, the caller cannot infer failure. The browser retains the original request in memory and session storage, offers an explicit retry, and never automatically repeats a write. Workspace UUIDs prevent the browser replaying a remembered command into a different database at the same local address. Requests from other API clients should also send `X-Workspace-ID`.

Product creation is a retained legacy endpoint without a request receipt. Its uncertain-response panel asks the operator to inspect inventory; it does not offer automatic or blind replay. Product metadata uses a version fence. Browser storage may be unavailable; then the current page still retains the request, but reload recovery is unavailable.

## Custody rules

| Operation                | Source posting                | Destination posting           | Global stock |
| ------------------------ | ----------------------------- | ----------------------------- | ------------ |
| Reserve                  | Available −q                  | Reserved +q, same location    | Unchanged    |
| Dispatch                 | Reserved −q                   | Transit +q, source location   | Unchanged    |
| Cancel                   | Reserved −q                   | Available +q, source location | Unchanged    |
| Receive good units       | Transit −q                    | Available +q, destination     | Unchanged    |
| Receive damaged units    | Transit −q                    | Quarantine +q, destination    | Unchanged    |
| Confirm shortfall        | Transit −remaining            | None                          | Decreases    |
| Release quarantine       | Quarantine −q                 | Available +q, same location   | Unchanged    |
| Discard quarantine       | Quarantine −q                 | None                          | Decreases    |
| External receipt / issue | Available ±q                  | External system boundary      | Changes      |
| Available-bin count      | Available +(observed − saved) | Physical count boundary       | Changes      |

Every position remains nonnegative. Transfer terminal states preserve historical good/damaged/lost quantities; releasing damaged units later does not rewrite the original receipt. A partial receipt must account for at least one and at most the outstanding quantity. Only a reserved transfer can be cancelled; a dispatched transfer must be received or reconciled.

Counts carry the version of the **available** bucket read when their form opened. They never overwrite reservations or transit. A zero-variance count records the observation without changing that bucket version. This is optimistic concurrency, not a physical bin lock: real staff coordination is outside the project.

## Reconciliation and failure evidence

`warehouse.audit()` compares signed postings against cached positions, global movement totals against all custody buckets, and reserved/transit quantities against transfer obligations. It also checks terminal/partial transfer counters. SQL triggers reject updates/deletes to operations and postings. This is application-level append-only behavior, not tamper-proof storage against a database owner.

`scripts/validate_warehouse.py` independently reduces the exported CSV with Python dictionaries and checks internal-operation conservation. It does not call the application's audit verifier. A deliberately corrupted cache must fail this oracle. Both derive from the same recorded domain operations, so this is useful implementation diversity, not proof that the original physical counts were correct.

The failure worker pauses before its request-receipt insertion, with earlier writes still uncommitted, or immediately after command commit. The parent observes a consistent WAL read, kills that exact child process, reconnects and retries. The before-commit state disappears; the after-commit state replays once. `PRAGMA synchronous=FULL`, foreign keys and WAL are enabled. These are **process-termination** experiments, not power-cut, disk-loss, network-filesystem or distributed-consensus tests.

## Existing databases

The old `products`, `movements` and `movement_requests` tables are preserved. An additive `category` column defaults to `LEGACY`; its original negative movements remain counted as demand because their original reasons cannot reliably distinguish a sale from a loss. New `COUNT`, `SHORTFALL` and `QUARANTINE` movements are excluded from the replenishment demand calculation.

Warehouse initialization runs under the writer lock, creates `MAIN`, posts one opening balance per nonzero product and stores a migration marker. Repeated startup does not repost balances. A negative old balance aborts migration. Original movement IDs, product versions and replay receipts remain intact. The original stock API's total still represents all units; new negative legacy movements can only spend `MAIN` available stock.

Take a normal SQLite backup before migrating an important database. Do not copy only a live `.db` while ignoring its WAL. This app supplies no in-place rollback migration or production backup service. Direct SQL writes to old movement tables bypass the custody layer and will fail reconciliation; use the APIs for new operations.

## Scale and trust

Quantity inputs are whole units, capped at 1,000,000 per command. There are at most 100 locations and 100,000 operations. Transfers show the most recent 300 in the UI; exact-reference lookup accesses older transfers. Journal preview is capped at 100; CSV is streamed in 500-row chunks. The full snapshot still includes all products and positions, so this is not a benchmark of unbounded catalogs or high concurrency.

The server binds only to `127.0.0.1`, validates loopback Host values, accepts JSON mutations with a custom browser header, checks an Origin header when present and does not enable CORS. Strict JSON parsing rejects duplicate keys and nonfinite constants. Those checks reduce browser cross-origin misuse; they do not authenticate another local process. Use a trusted local machine. TLS, users/roles, tenancy, network deployment and supply-chain compliance are outside scope.
