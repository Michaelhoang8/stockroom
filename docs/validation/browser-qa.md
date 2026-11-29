# Running application checks — 29 November 2026

These observations came from the actual local application on port 8892, using the isolated, explicitly fictional database created by `scripts/seed_demo.py`. Browser interactions and captures were performed through the computer-use browser tool. No employer inventory or carrier traffic was used.

| Action | Observed state |
| --- | --- |
| Open inventory | Eight fixture products; available, reserved, in-transit and quarantine columns; three open transfers. |
| Open `TR-2601` and record 8 good / 2 damaged units | Transfer becomes 40 good, 6 damaged, 2 outstanding. This remains a partial delivery. |
| Open EAST Archive box and release 2 quarantined units | EAST available becomes 42; quarantine becomes 4. |
| Open available-bin count at 42 units, revision 3 | Form retains the saved version and entered reason. |
| Send a separate actual HTTP receipt of 1 unit | Operation 25 commits; EAST available becomes 43, revision 4. |
| Submit the still-open revision-3 count | HTTP 409 rejects the stale count; entered values remain visible. No count replacement is applied. |
| Reconcile the journal | 36 postings and 18 custody positions agree with global stock and transfer obligations. |

Desktop captures: [inventory](../screenshots/inventory.jpg), [partial transfer](../screenshots/transfer-partial.jpg), [quarantine](../screenshots/quarantine.jpg), [stale count](../screenshots/conflict.jpg), [journal](../screenshots/journal.jpg). They show different points in this sequence; the initial inventory image is not a final-balance report.

The full process-kill and concurrent-writer scenarios use separate temporary databases. See [warehouse-recovery.json](warehouse-recovery.json) for those results; they are not inferred from screenshots.

## Final dark-theme review

The six current JPEGs were recaptured after the Chivo/Chivo Mono dark revision. Inventory initially showed 25 operations. The partial transfer remained 40 good, 6 damaged and 2 outstanding; the quarantine view showed EAST available 43 and quarantine 4 before the new receipt. For the new conflict check, a count opened at 43 units/version 4; a separate browser receipt `REC-DARK-REVIEW-1` added one unit as operation 26, producing 44/version 5. Submitting the saved count rejected it and retained the entered values. The final journal now has **26 operations, 37 postings and 18 custody positions**. The earlier 36-posting observation above remains historical, not a caption for the current images.

The actual [browser CSV](browser-dark-custody.csv) was reduced independently against separately captured position and global-product snapshots: all 18 balances and eight product totals match. [Independent result](browser-dark-oracle.json) · [Reproducer](../../scripts/verify_browser_dark.py). No stock command is executed by the verifier.

Body Chivo and bundled fonts loaded; no error or warning logs were observed. Final mobile validation confirmed Add location is fully visible (approximately 86.9 px wide) on its own wrapped line.

## Mobile containment

At a 390 × 844 viewport, the final document and body widths are 375 px (the remaining width is the vertical scrollbar). No whole-page horizontal overflow remains. The inventory table retains horizontal scrolling within its own wrapper. The fix positions that wrapper so the visually hidden action-column header remains inside its clipping boundary. [Mobile capture](../screenshots/mobile.jpg) · [Image hashes, dimensions and file timestamps](screenshots.json).
