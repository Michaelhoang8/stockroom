# Explain Stockroom

## A 45–60 second introduction

“Stockroom is a local warehouse transfer application. I rebuilt the original inventory counter around the kinds of transactional transfer problems described in an Amazon supply-chain engineering posting. The main distinction is custody: an item can be available, reserved, in transit or quarantined. Dispatching doesn't make stock disappear, and a partial delivery doesn't magically complete a shipment.

“The Python backend uses SQLite transactions to save the journal, balances, transfer revision and retry receipt together. I tested competing reservations, duplicate receipts and stale cycle counts. I also killed a separate writer before and after commit and checked recovery with an independent CSV reduction. The interface lets you inspect the actual inventory, then open the relevant transfer or exception task. The warehouse data is fictional, and this is a local correctness demonstration rather than a production logistics service.”

## Questions worth preparing for

**What was the hardest failure case?** A request can commit while its response is lost. Retrying with a new key could double the receipt. Stockroom stores the result in the same transaction as the stock change. Repeating the original key/body returns that result. The browser keeps an unresolved request for explicit retry, including across a tab reload when session storage is available. This is idempotent effects, not exactly-once delivery.

**How do two operators avoid reserving the same stock?** `BEGIN IMMEDIATE` obtains SQLite's writer lock before reading available stock. The next writer sees the first committed reservation, so it either reserves what remains or fails. This is a single-database serialization mechanism; it isn't a distributed lock service.

**What happens to damaged and missing units?** Good units enter destination available stock. Damaged units enter destination quarantine. Units not yet delivered stay in source transit. A confirmed shortfall removes the remaining transit balance with an external loss movement. Quarantine release moves custody without changing the total; discard records a loss. Historical transfer receipt counts remain intact.

**What if someone counts a bin while a transfer is reserved?** The count carries the available bucket version it observed. If a receipt, issue or reservation changed that bucket, the count is rejected. The UI preserves its entered values and tells the operator to refresh and recount. It never replaces reserved/transit amounts with a physical available-bin count.

**Why SQLite?** It makes the entire local invariant boundary visible and reproducible without paid infrastructure. WAL permits readers during the writer's transaction, and the tests exercise actual concurrent connections. The tradeoff is serialized writes and a local deployment model. A production design would require measured throughput targets, an authenticated service boundary, a suitable database deployment and operational recovery planning.

**How independent is the verification?** The app's verifier reduces persisted postings and transfer obligations. A separate script parses exported CSV into dictionaries, checks internal conservation and compares it to saved positions/global totals. A deliberate cache mutation must be rejected. It checks implementation consistency, not whether a real worker counted a shelf correctly.

**Is the replenishment calculation machine learning?** No. It is a transparent scenario: gross issues divided by 30 calendar days, multiplied by lead-plus-safety days, with a reorder-point floor. Available units exclude reserved/transit/quarantine stock. New count adjustments, shortfalls and discards do not inflate demand. The CSV includes the exact assumptions and time window.

**What does the evidence actually prove?** Actual local SQLite writes, HTTP validation, conflicting writers, forced process termination and recovery. Browser screenshots show running workflows with labeled fixtures. They do not show production warehouse traffic, employer systems, a power outage, physical equipment or manually performed warehouse work.

## A short demonstration

```sh
python scripts/seed_demo.py --database .runtime/interview.db
python run.py --database .runtime/interview.db --port 8892
```

Use a new filename if that fixture database already exists. In the browser:

1. Show `MAIN` inventory: available, reserved and in-transit quantities are separate.
2. Open transfer `TR-2601`: 48 units dispatched, 32 good and 4 damaged received, 12 outstanding.
3. Record part of the outstanding delivery with an operator label and reason. Explain the new revision.
4. Select `EAST`, open Archive box, and inspect quarantine disposition.
5. Open Journal, reconcile it and export the full custody CSV.

```sh
python -m unittest discover -s tests -v
python scripts/validate_warehouse.py
```

Read [the recovery report](validation/warehouse-recovery.json), [transaction boundaries](ARCHITECTURE.md), [API contract](API.md), [core implementation](../portfolio/warehouse.py) and [job-source record](job-source.json). The [Amazon posting](https://amazon.jobs/en-gb/jobs/10482782/software-development-engineer-supply-chain-optimization-tech-inbound-systems) is a 3+ year experienced stretch reference, not proof of junior-role eligibility or employer affiliation. Describe the work you can actually explain and demonstrate; do not claim employment or production deployment.
