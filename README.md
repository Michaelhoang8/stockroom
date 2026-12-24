# Stockroom

The interface uses a dark charcoal and orange palette with locally bundled Chivo and Chivo Mono. [Font licences, sources and hashes](portfolio/static/fonts/sources.json).

Multi-location inventory transfers with reservations, partial receiving, quarantine, cycle counts and an append-only custody journal.

It also answers the question that comes after "it has shipped": **when will the truck really get there?**

## Trip planner: legal driving hours

<p align="center"><img src="docs/screenshots/dispatch.webp" alt="A Calgary to Toronto trip: the map, the arrival time and the driver's log, first within the rules and then without rest" width="100%"></p>

A map says how long a drive is. The law says how long a driver may drive. **Download the repo and open [`dispatch/index.html`](dispatch/index.html) in a browser.** Nothing to install. Choose a trip across Canada, add stops, and get the earliest arrival that breaks no rules, with the driver's log for each day.

- **Real rules.** Canada's Hours of Service Regulations: 13 hours of driving, 14 hours of work, a 16-hour shift, 10 hours off a day and 70 hours a week.
- **Real roads.** 42 cities joined by the highways of the public-domain Natural Earth map. Stops are put in the shortest order.
- **Leaving an hour later can cost six more.** Calgary to Toronto with a stop in Regina takes 56.5 hours if you leave at 10:00 and 62.5 if you leave at 11:00.
- **See the violations.** One button removes the rest breaks and marks every hour that breaks a rule, and which one.

<details>
<summary>How it is checked, and its limits</summary>

- On 150 random trips, an exhaustive search that shares no code with the planner found no legal trip that finishes sooner.
- Six well-known distances agree with road signs to within 5%, and the stop order is compared with every possible order.
- `node --test tests/dispatch.test.mjs` runs these. `python dispatch/build.py` rebuilds the page.
- It covers one driver south of 60° north on cycle 1. Split sleeper berths, team drivers, ferries, border crossings and oil-field exemptions are left out. Loading and each stop count as one hour. It is a planning aid, not legal advice.
</details>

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
| Inventory report     | Export an Excel workbook: missing parts, cycle-count variance, inventory accuracy and loss root causes, all as live formulas.  |

![A partially received transfer with quarantined units and an outstanding balance](docs/screenshots/transfer-partial.jpg)

![Quarantine disposition from the destination inventory](docs/screenshots/quarantine.jpg)

![A stale count is rejected without replacing its entered values](docs/screenshots/conflict.jpg)

![Journal and ledger reconciliation](docs/screenshots/journal.jpg)

[Mobile inventory](docs/screenshots/mobile.jpg) · [Architecture and failure boundaries](docs/ARCHITECTURE.md) · [API contract](docs/API.md) · [Validation evidence](docs/VALIDATION.md)

Screenshots show the running local application and fictional fixtures, not a real warehouse or production system. The warehouse illustration and parcel drawings were made for this interface.

## Inventory control report (Excel)

One command turns the ledger into a workbook a supervisor can open in Excel and keep working in:

```sh
pip install openpyxl
python scripts/seed_demo.py --database .runtime/report.db --count-cycle
python scripts/inventory_report.py --database .runtime/report.db --output inventory-report.xlsx
```

![Summary, cycle count and root cause sheets of the exported workbook](docs/screenshots/inventory-report.jpg)

| Sheet               | What it answers                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| Summary             | Count accuracy by line, inventory accuracy by units, stockouts, transit losses and the top root cause. |
| Missing parts       | Which items are below their reorder point across every site, net of stock already on the way.          |
| Cycle counts        | System quantity vs counted quantity for every count, with variance, variance % and short/over flags.   |
| Transfer exceptions | Shipped, received, damaged, missing and outstanding units per transfer, with the receiving notes.       |
| Discrepancy log     | Every unit lost or found: count variances, transit damage, confirmed shortfalls and quarantine discards. |
| Root causes         | Events and units per cause, and each cause's share of all affected units.                              |

Totals, variances, accuracy rates and flags are formulas rather than pasted numbers, so correcting a count in the sheet updates the summary. The system quantity for each count is rebuilt from the immutable postings, not copied from a cache. The database is opened read-only. openpyxl is needed only for this export; the application itself has no third-party dependencies. [Sample workbook from the fictional demonstration](docs/inventory-report-demo.xlsx).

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
