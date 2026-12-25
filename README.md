# Stockroom

Know what you've got, where it is and what's on its way. Then pack it without posting air.

![The same parcel in better and better boxes as more sizes go on the shelf, from 94% air down to 47%](docs/images/boxes.webp)

## Stop posting air

If you only had one size of box, almost everything you posted would be air. This works out which few sizes to keep, from 92,652 real parcels.

**Try it:** download [`boxes/index.html`](boxes/index.html) and open it. Nothing to install.

| Box sizes on the shelf | Air in the average parcel |
| ---: | ---: |
| 1 | 94% |
| 2 | 82% |
| 3 | 73% |
| 5 | 63% |
| 8 | 54% |
| 12 | 47% |

You can also:

- **Try to beat it.** Change any size on the shelf and see how much worse it gets. Or better.
- **Pack your own things.** Type in the sizes and it picks the box and gives you the steps, one thing at a time, with a picture you can turn.
- **Find sizes for what you send.** Paste a list from a spreadsheet and get the best boxes to buy.

<details>
<summary>Good to know</summary>

- The orders are from [Olist](https://github.com/olist/work-at-olist-data), a Brazilian online shop that put 100,000 of them out for anyone to use. What one person bought from one seller at once counts as a parcel.
- 7,342 parcels had something over 60 cm long in them, or came to more than that together. They're left out, since they'd go in their own wrapping.
- Things are put side by side or on top of each other in straight blocks, any way round. It doesn't know what's fragile or heavy.
- Finding the sizes means trying one after another and keeping what helps. It isn't a promise that nothing better exists past three sizes.

</details>

## The stockroom

![A list of items with how many are free to use, set aside, on the way and damaged](docs/images/stock.webp)

A small app for stock in more than one place. Set things aside, send them off, check them in a few at a time, and keep damaged ones apart until you decide what to do with them.

- **Every change is kept.** Nothing can be edited or deleted afterwards, and one button checks that it all still adds up.
- **Two people can't use the same stock.** If something changes while you're counting, it asks you to count again.
- **Safe to try again.** If the answer gets lost, sending the same thing twice only counts once, even if the program was killed halfway.

You need Python 3.11 or newer, and nothing else.

```sh
python run.py
```

Then open http://127.0.0.1:8000. It starts empty. To try it with made-up stock:

```sh
python scripts/seed_demo.py --database .runtime/demo.db
python run.py --database .runtime/demo.db
```

### The Excel report

![Three sheets of the report: a summary, what to reorder and where the losses came from](docs/images/report.webp)

One command makes a workbook with what's running low, how good the counts were, and where things went missing. It's all formulas, so fixing a number fixes the totals too. [See one](docs/inventory-report-demo.xlsx).

```sh
pip install openpyxl
python scripts/inventory_report.py --database .runtime/demo.db --output report.xlsx
```

## Will the driver make it?

![A trip from Calgary to Toronto, with the map, the arrival time and the driver's log](docs/images/trips.webp)

A map says how long a drive is. The law says how long a driver may drive. Pick a trip across Canada, add stops, and get the earliest arrival that breaks no rules. Download [`dispatch/index.html`](dispatch/index.html) and open it.

- Leaving an hour later can cost six more. Calgary to Toronto with a stop in Regina takes 56.5 hours if you leave at 10:00 and 62.5 if you leave at 11:00.
- Take the rest breaks out and it marks every hour that breaks a rule, and which one.
- It covers one driver south of 60° north. It's for planning, not legal advice.

## Checking it

- **Box sizes:** for parcels with one thing in, every possible pair of sizes was tried, and ours were the best for two sizes and for three.
- **Packing:** 2,804 small boxes were tried against every possible way of packing two or three things. It never said something wouldn't fit when it would.
- **Stock:** the program is killed halfway through saving, on purpose, and twelve copies of the same change are sent at once. A separate script adds up the exported file and gets the same stock.
- **Trips:** on 150 random trips, trying everything found no legal trip that finishes sooner.
- A real browser clicks through all of it.

```sh
python -m unittest discover -s tests
python scripts/validate_warehouse.py
node --test
python boxes/check.py             # needs numpy
python scripts/browser_check.py   # needs playwright
```

[How the stock part works](docs/ARCHITECTURE.md) · [Using it from your own code](docs/API.md)

## Where things came from

The orders are © Olist, whose repository is under the MIT licence. The road map is Natural Earth, public domain. Fonts are Kanit and Overpass, under the SIL Open Font License.
