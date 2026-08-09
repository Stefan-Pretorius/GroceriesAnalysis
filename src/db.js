import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDb(dbPath) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT UNIQUE,
      kind TEXT,
      store TEXT,
      date TEXT,
      total REAL
    );
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_id INTEGER,
      category TEXT,
      name TEXT,
      qty REAL,
      unit_price REAL,
      price REAL,
      weight REAL,
      weight_unit TEXT,
      unit_per_g REAL,
      unit_per_ml REAL,
      product_id INTEGER,
      FOREIGN KEY (receipt_id) REFERENCES receipts(id)
    );
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS idx_items_product ON items(product_id);
    CREATE INDEX IF NOT EXISTS idx_items_receipt ON items(receipt_id);
  `);
  return db;
}

export function upsertProduct(db, name) {
  const existing = db.prepare('SELECT id FROM products WHERE name = ?').get(name);
  if (existing) return existing.id;
  const info = db.prepare('INSERT INTO products (name) VALUES (?)').run(name);
  return info.lastInsertRowid;
}

export function insertReceipt(db, receipt) {
  db.prepare(
    'INSERT OR REPLACE INTO receipts (id, filename, kind, store, date, total) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    receipt.id ?? null,
    receipt.filename,
    receipt.kind,
    receipt.store,
    receipt.date,
    receipt.total ?? null
  );
  return db.prepare('SELECT id FROM receipts WHERE filename = ?').get(receipt.filename).id;
}

export function insertItem(db, receiptId, item) {
  db.prepare(
    `INSERT INTO items (receipt_id, category, name, qty, unit_price, price, weight, weight_unit, unit_per_g, unit_per_ml, product_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    receiptId,
    item.category ?? null,
    item.name,
    item.qty,
    item.unitPrice,
    item.price,
    item.weight ?? null,
    item.weightUnit ?? null,
    item.unitPerG ?? null,
    item.unitPerMl ?? null,
    item.productId ?? null
  );
}

export function deleteReceiptData(db, filename) {
  const r = db.prepare('SELECT id FROM receipts WHERE filename = ?').get(filename);
  if (!r) return;
  db.prepare('DELETE FROM items WHERE receipt_id = ?').run(r.id);
  db.prepare('DELETE FROM receipts WHERE id = ?').run(r.id);
}
