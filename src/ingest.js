import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listReceipts,
  extractPdfText,
  parseReceiptText,
  extractDateFromText,
  extractDateFromFilename,
  extractTotal,
} from './pdf.js';
import { openDb, insertReceipt, insertItem, upsertProduct, deleteReceiptData } from './db.js';
import { extractSize, normalizeName, extractBrand } from './normalize.js';
import { itemSizeKey, clusterProducts } from './match.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RECEIPTS_DIR = path.resolve(__dirname, '..', 'GroceriesCompare');
const DEFAULT_DB_PATH = path.resolve(__dirname, '..', 'data', 'groceries.db');

function storeFromFilename(filename) {
  const m = filename.match(/_(\d{4})_([^_]+)_/);
  if (!m) return null;
  return { code: m[1], name: m[2].trim() };
}

export async function ingest(receiptsDir, dbPath, { verbose = true } = {}) {
  const db = openDb(dbPath);
  const files = listReceipts(receiptsDir);

  // Read all receipts first
  const parsed = [];
  for (const f of files) {
    const filePath = path.join(receiptsDir, f);
    const text = await extractPdfText(filePath);
    const { kind, items } = parseReceiptText(text);
    const date = extractDateFromText(text) || extractDateFromFilename(f);
    const total = extractTotal(text);
    const store = storeFromFilename(f);
    parsed.push({
      filename: f,
      kind,
      store: store ? store.name : null,
      date,
      total,
      items,
    });
  }

  // Compute per-unit and normalized for matching
  const matchItems = [];
  for (const r of parsed) {
    for (const it of r.items) {
      it.unitPerG = null;
      it.unitPerMl = null;
      const size = extractSize(it.name);
      if (it.unitPrice != null && it.unitPrice > 0) {
        if (size?.grams) it.unitPerG = it.unitPrice / size.grams;
        else if (size?.ml) it.unitPerMl = it.unitPrice / size.ml;
      }
      const normalized = normalizeName(it.name);
      const sizeKey = itemSizeKey(it);
      const brand = extractBrand(it.name);
      matchItems.push({ name: it.name, brand, normalized, sizeKey });
    }
  }

  // Cluster into products (matching is deterministic, run over all items)
  const { result, canonical } = clusterProducts(matchItems);
  let itemIdx = 0;

  for (const r of parsed) {
    deleteReceiptData(db, r.filename);
    const rid = insertReceipt(db, { filename: r.filename, kind: r.kind, store: r.store, date: r.date, total: r.total });
    for (const it of r.items) {
      const item = result[itemIdx++];
      const pid = upsertProduct(db, canonical[item.productId].name);
      insertItem(db, rid, { ...it, productId: pid });
    }
  }

  // Clean up orphan products
  db.exec(`
    DELETE FROM products WHERE id NOT IN (SELECT DISTINCT product_id FROM items)
  `);

  const stats = db.prepare(`
    SELECT (SELECT COUNT(*) FROM receipts) receipts,
           (SELECT COUNT(*) FROM items) items,
           (SELECT COUNT(*) FROM products) products
  `).get();

  if (verbose) {
    console.log(`Ingested ${stats.receipts} receipts, ${stats.items} items, grouped into ${stats.products} products.`);
  }
  db.close();
  return stats;
}

// CLI entry
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const receiptsDir = process.argv[2] || DEFAULT_RECEIPTS_DIR;
  const dbPath = process.argv[3] || DEFAULT_DB_PATH;
  ingest(receiptsDir, dbPath).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
