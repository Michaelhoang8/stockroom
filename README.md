# Stockroom

The interface uses a dark charcoal and orange palette with locally bundled Chivo and Chivo Mono. [Font licences, sources and hashes](portfolio/static/fonts/sources.json).

Multi-location inventory transfers with reservations, partial receiving, quarantine, cycle counts and an append-only custody journal.

![Inventory at the main warehouse, with available and reserved stock](docs/screenshots/inventory.jpg)

## Use it

Python 3.11+; no third-party runtime dependencies.

```sh
python run.py
```

Open [the local workspace](http://127.0.0.1:8000/). It starts empty. Create an item and another location, receive stock, then create and dispatch a transfer. At the destination, record good and damaged units separately. Partial deliveries leave the remaining units in transit. Resolve missing units only after the remaining delivery has been investigated.

For the **fictional demonstration** shown in the screenshots:

```sh
python scripts/seed_demo.py --database .runtime/demo.db
python run.py --database .runtime/demo.db --port 8892
```

The seed refuses to overwrite a database. Reuse that database to continue your work, or choose a different filename for a fresh demonstration. Databases are ignored by Git.

## In practice

| Workflow             | Saved behavior                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Reserve and dispatch | Available → reserved → in transit, with an atomic posting pair at each step.                                                   |
| Partial receiving    | Good stock becomes available at the destination; damaged stock enters quarantine. The rest stays in transit.                   |
| Delivery exceptions  | Confirmed shortfalls remove remaining in-transit units with a recorded reason. Quarantine can be released or discarded.        |
| Cycle count          | Reconcile the available bin against an observed count. A changed bin version rejects an outdated count.                        |
| Request recovery     | Retry the original key and body after an uncertain response. A committed command returns its original result.                  |
| Replenishment        | Inspect a trailing 30-day issue scenario, using available stock across all locations. Export its assumptions as CSV.           |
| Reconciliation       | Compare cached positions with immutable postings, global movements and open transfer obligations. Export the complete journal. |

![A partially received transfer with quarantined units and an outstanding balance](docs/screenshots/transfer-partial.jpg)

![Quarantine disposition from the destination inventory](docs/screenshots/quarantine.jpg)

![A stale count is rejected without replacing its entered values](docs/screenshots/conflict.jpg)

![Journal and ledger reconciliation](docs/screenshots/journal.jpg)

[Mobile inventory](docs/screenshots/mobile.jpg) · [Architecture and failure boundaries](docs/ARCHITECTURE.md) · [API contract](docs/API.md) · [Interview walkthrough](docs/INTERVIEW.md) · [Validation evidence](docs/VALIDATION.md)

Screenshots show the running local application and fictional fixtures, not a real warehouse or employer system. The warehouse illustration and parcel drawings were made for this interface.

## Job reference

This rebuild was informed by Amazon's [Software Development Engineer — Supply Chain Optimization Tech, Inbound Systems](https://amazon.jobs/en-gb/jobs/10482782/software-development-engineer-supply-chain-optimization-tech-inbound-systems) posting in Toronto, verified live on **29 November 2026**. The official search result lists a **23 July 2026** posting date. Responsibilities include transactional inventory transfers, fault tolerance and end-to-end operation. Those responsibilities informed the custody model, failure drills and transfer workflow.

It is an **experienced stretch reference**: 3+ years of non-internship development and 2+ years of design/architecture. This independent portfolio project does not claim Amazon affiliation, employer data, production traffic or distributed-service scale. [Exact source and mapping](docs/job-source.json).

## Verify

```sh
python -m unittest discover -s tests -v
python scripts/validate_warehouse.py
python check_js.py
node --test
```

Node.js 22+ is needed only for JavaScript checks. CI runs Python 3.11–3.13 on Linux and Python 3.13 on Windows, including actual writer-process termination and recovery. [Retained recovery report](docs/validation/warehouse-recovery.json).

## Boundaries

The application binds to loopback. Operator names are audit labels, not authentication. SQLite serializes writers; the HTTP server is a local demonstration, not a production internet service. Every warehouse command commits its postings, transfer state, cached balances and request receipt together. This provides **idempotent effects for retries with the same key**, not exactly-once message delivery.

The tests cover process kills, not power loss or hardware durability. This is a unit-based model: no lots, serial numbers, expiry dates, currencies, carrier integration or shipment scheduling. Counts and losses depend on the operator's evidence. Quarantine disposition is per product/location, not individually traceable to a particular damaged unit. The UI lists the latest 300 transfers and 100 operations; exact-reference lookup and full journal CSV remain available for older records. Workspaces are limited to 100 locations and 100,000 ledger operations.

## Existing data and history

Existing product metadata, stock movements and idempotency receipts are retained. The first startup carries each product's original balance into the `MAIN` available bin once. Negative legacy balances stop migration for investigation. The original movement API now addresses available stock at `MAIN`; global CSV exports still include all external stock changes. [Migration details](docs/ARCHITECTURE.md#existing-databases).

Originally extracted from [Portfolio Lab](https://github.com/Michaelhoang8/portfolio-lab) at commit `ce14f2cf297c6dfbd5895b9138626b7e69530ec0`. The repository retains its genuine development history; dates have not been backdated. No credentials or runtime databases are included.
