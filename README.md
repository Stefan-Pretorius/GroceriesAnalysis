# GroceriesCompare

Parses Woolworths e-receipts (PDF), stores them in SQLite, and reports price trends — how the price of each product changes over time, in $/kg or $/L — so you can budget for grocery inflation.

## Quick start

```bash
npm install
npm run ingest    # parse all receipts in GroceriesCompare/ into data/groceries.db
npm run report    # print CLI summary and write out/report.html
```

Add new receipts as PDFs to `GroceriesCompare/` and re-run `npm run ingest` — re-ingesting is idempotent (existing receipts are replaced).

## Commands

| Command | What it does |
|---|---|
| `node src/ingest.js [receiptsDir] [dbPath]` | Parse PDFs, group items into products, store in SQLite. Defaults: `GroceriesCompare/`, `data/groceries.db`. |
| `node src/report.js [dbPath] [outDir]` | Print CLI tables (top price increases/decreases, year-over-year averages) and write an HTML report with a monthly-spend chart and per-product sparklines. |
| `node src/report.js --search "milk"` | Show the price history of every product whose name matches. Prints average $/kg or $/L per month. |

## What it measures

- **Unit prices**: every item is converted to $/kg (weights) or $/L (liquids), so pack-size changes and multi-buys don't distort comparisons.
- **Products**: similar raw names are fuzzy-matched into one product using:
  - brand extraction (with aliases, e.g. `WW` → `woolworths`, `Free From` → `woolworths`),
  - pack-size keys with 5% tolerance,
  - a similarity score combining word-bigram Dice and bag-of-words Jaccard (`src/match.js:62`).
- **Trends**: a product must have ≥3 purchases spanning ≥2 years to be analysed.

## Database

`data/groceries.db` (SQLite) holds three tables:

- `receipts` — one row per PDF: filename, store, date, total.
- `items` — one row per line item: name, qty, unit price, weight, computed `unit_per_g` / `unit_per_ml`, product id.
- `products` — canonical product name per matched group.

Inspect it directly, e.g. `sqlite3 data/groceries.db "SELECT name, COUNT(*) FROM products GROUP BY id ORDER BY 2 DESC LIMIT 10;"`.

## Tuning the matcher

- `MATCH_THRESHOLD` in `src/match.js` controls how similar two names must be to merge. Lower = more merging; raise it if products get wrongly combined.
- `ABBREV` in `src/normalize.js` expands in-store abbreviations (e.g. `clsc` → `classic`, `drk` → `dark`). Add entries if some store abbreviations aren't being expanded.
- `BRAND_ALIASES` in `src/normalize.js` maps brand synonyms.
