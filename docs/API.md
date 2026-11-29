# Local API

Start `python run.py`. JSON writes need `Content-Type: application/json` and `X-Portfolio-Client: browser`. Browser clients also send the current `/api/warehouse/state` `workspace_id` as `X-Workspace-ID`; a different database UUID conflicts. This optional header fences client workspace selection, not identity.

## Warehouse commands

All commands require exactly the listed fields plus:

```json
{
  "request_key": "operator-unique-command-001",
  "reference": "TR-2601",
  "actor": "Local operator",
  "reason": "Move packing supplies to the east store"
}
```

Keys are 1–128 ASCII letters, digits, `_ . : -`. References and operator labels allow 1–80 printable characters; reasons allow 1–500. Quantities must be JSON integers, not floats, booleans or numeric strings. Unknown/missing fields are rejected. Transfer references must be unique; other operation references need not be.

| POST path                                 | Additional fields                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| `/api/warehouse/location`                 | `code`, `name`                                                               |
| `/api/warehouse/receipt`                  | `product_id`, `location`, `quantity`                                         |
| `/api/warehouse/issue`                    | `product_id`, `location`, `quantity`                                         |
| `/api/warehouse/reserve`                  | `product_id`, `source`, `destination`, `quantity`                            |
| `/api/warehouse/transfers/{id}/dispatch`  | `expected_version`                                                           |
| `/api/warehouse/transfers/{id}/cancel`    | `expected_version`                                                           |
| `/api/warehouse/transfers/{id}/receive`   | `expected_version`, `good`, `damaged`                                        |
| `/api/warehouse/transfers/{id}/shortfall` | `expected_version`                                                           |
| `/api/warehouse/count`                    | `product_id`, `location`, `observed`, `expected_version`                     |
| `/api/warehouse/quarantine`               | `product_id`, `location`, `quantity`, `disposition` (`RELEASE` or `DISCARD`) |

Location codes use `[A-Z][A-Z0-9-]{0,15}`. An absent available position has version zero. The reserve response includes the new transfer and its version; later actions return the updated transfer. Version-fenced operations require the latest version, except a valid replay returns the original recorded response even when that response contains an older version. Refresh the current transfer before a new decision.

New non-transfer commands return 201; their replays return 200. Transfer actions return 200. `replayed` distinguishes a replay. Reusing a request key with any different body/action/transfer ID returns 409. No key is recorded for a rejected command.

## Read and export

| GET path                                    | Result                                                                                                                  |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `/api/warehouse/state`                      | One saved snapshot: products, locations, positions, recent transfers/journal, counts, workspace UUID and fixture label. |
| `/api/warehouse/transfer?reference=TR-2601` | Exact reference lookup, including records outside the recent preview.                                                   |
| `/api/warehouse/audit`                      | Custody, global stock, transfer-obligation and state checks.                                                            |
| `/api/warehouse/journal.csv`                | All operations and postings, including operation labels/reasons.                                                        |
| `/api/movements.csv`                        | All external/global movements and running product balances.                                                             |
| `/api/state`                                | Retained legacy product totals and latest 100 movements.                                                                |

CSV cells that could be interpreted as spreadsheet formulas are escaped. Negative numeric quantities remain numeric. Internal transfers do not appear as new global movements because they do not change total stock.

The retained product API is `POST /api/products` (`sku`, `name`, `reorder_point`) and `POST /api/products/{id}/details` (`name`, `reorder_point`, `expected_version`). Original `POST /api/movements` takes `product_id`, signed `delta`, `note` and optional `request_key`; it acts on `MAIN` available stock while returning the global product total. `POST /api/extensions/stock-plan` accepts optional integer `lead_days` (1–365) and `safety_days` (0–365); it is a read-only calculation despite its POST method.

## Recovery contract

A completed success response means the transaction committed. A timeout, disconnected response or unreadable response leaves the outcome uncertain. Keep the same key and body; retry explicitly. A 409 requires inspecting current state or correcting a reused key. A busy 503 can be retried with the same key/body. Never invent a new key solely because a response was lost. Product creation has no idempotency receipt: inspect saved SKUs after an uncertain response before deciding whether to create another item.
