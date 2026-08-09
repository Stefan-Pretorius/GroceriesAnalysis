import fs from 'node:fs';
import path from 'node:path';
import { PDFParse } from 'pdf-parse';

export function extractPdfText(filePath) {
  const dataBuffer = fs.readFileSync(filePath);
  const bytes = new Uint8Array(dataBuffer);
  const parser = new PDFParse(bytes);
  return parser.getText().then((res) => res.text);
}

export function listReceipts(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.pdf'))
    .sort();
}

const PRICE_RE = /^(\d+(?:\.\d{1,2})?)$/;

function isPriceToken(tok) {
  return PRICE_RE.test(tok);
}

const SIZE_RE = /^(\d+(?:\.\d+)?)\s*(g|kg|ml|l|lt|mg)\b/;
const PACK_RE = /^(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*(g|kg|ml|l|lt)\b/;

export function parseStoreBlock(lines) {
  const items = [];
  let pendingName = '';

  const push = (it) => {
    if (it && it.price != null) {
      it.name = (it.name || it.rawName || '').trim();
      it.rawName = it.name;
      items.push(it);
    }
    pendingName = '';
  };

  for (let line of lines) {
    line = line.trim();
    if (!line) continue;

    // Skip noise lines
    if (/^(SUBTOTAL|TOTAL|Description|\$|TAX INVOICE|You saved|EVERYDAY|Rewards|T&Cs|THANK|WOOLWORTHS|MERCH|Visa|AID|TVR|ARQC|ATC|PSN|TERM|CARD|PURCHASE|Change|#Taxable|TOTAL includes|APPROVED|X-|POS\b)/i.test(line)) {
      continue;
    }
    if (/^\d{1,3}\s+SUBTOTAL/i.test(line)) continue;

    // Weighted line: "1.370 kg NET @ $4.50/kg 6.17"
    let m = line.match(/^([\d.]+)\s*(kg|g)\s+NET\s+@\s+\$([\d.]+)\/kg\s+([\d.]+)$/i);
    if (m) {
      push({
        rawName: pendingName,
        qty: 1,
        unitPrice: parseFloat(m[3]),
        price: parseFloat(m[4]),
        weight: parseFloat(m[1]),
        weightUnit: m[2],
        unitPricePerKg: parseFloat(m[3]),
      });
      continue;
    }

    // Qty line: "Qty 2 @ $9.00 each 18.00"
    m = line.match(/^Qty\s+([\d.]+)\s+@\s+\$([\d.]+)\s+each\s+([\d.]+)$/i);
    if (m) {
      push({
        rawName: pendingName,
        qty: parseFloat(m[1]),
        unitPrice: parseFloat(m[2]),
        price: parseFloat(m[3]),
      });
      continue;
    }

    // Discount / price-reduced lines
    if (/^(PRICE REDUCED|ANY \d+ for|ANY \d+(?: -[\d.]+)?|\^Promotional|Promotional)/i.test(line)) continue;
    if (/^[\w &'.%:0-9-]+ OFFER -[\d.]+$/i.test(line)) continue;

    // Remove leading markers like #, ^, *  and promo prefixes like "BUY 2 for $10.00 -2.60 "
    line = line.replace(/^[#\^*]+/, '').trim();
    line = line.replace(/^(BUY \d+ for \$[\d.]+(?: -[\d.]+)?|[\w &'.%:0-9-]+ OFFER -[\d.]+|\^?VAR OFFER -[\d.]+)\s+/i, '');
    line = line.trim();
    if (!line) continue;

    // Line ends with a price -> completes an item
    const tokens = line.split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (isPriceToken(last)) {
      const name = (pendingName ? pendingName + ' ' : '') + tokens.slice(0, -1).join(' ');
      push({
        rawName: name,
        qty: 1,
        unitPrice: parseFloat(last),
        price: parseFloat(last),
      });
      continue;
    }

    // Otherwise it's a plain description line - accumulate (may wrap)
    pendingName = (pendingName ? pendingName + ' ' : '') + line;
  }
  push({ price: null });
  return items;
}

export function parseOnlineBlock(lines) {
  const items = [];
  let category = '';
  let pending = null;

  const flush = () => {
    if (pending && pending.price != null) {
      items.push(pending);
    }
    pending = null;
  };

  for (let line of lines) {
    line = line.trim();
    if (!line) continue;

    if (/^(Subtotal|Delivery Fee|Packing Fee|Our WW Brand|INVOICE TOTAL|\* TOTAL|Paid Amount|CreditCard|Refund Amount)/i.test(line)) {
      flush();
      break;
    }

    // Category header ends with ":"
    if (line.endsWith(':')) {
      flush();
      category = line.slice(0, -1).trim();
      continue;
    }

    // Qty continuation line for pending item: "Qty 2 @ $2.50 each"
    let m = line.match(/^Qty\s+([\d.]+)\s+@\s+\$([\d.]+)\s+each$/i);
    if (m) {
      if (pending && pending.price != null) {
        pending.qty = parseFloat(m[1]);
        pending.unitPrice = parseFloat(m[2]);
        // price on the description line is total = qty * unit
        pending.price = pending.unitPrice * pending.qty;
      }
      continue;
    }

    // (Sub) marker lines
    line = line.replace(/^\((?:Sub|sub)\)\s*/i, '').trim();

    // Remove leading markers like *, ~, ^, #
    line = line.replace(/^[#\^*~]+/, '').trim();
    if (!line) continue;

    // Continuation of a pending item's description (wrapped lines after the price).
    if (pending && pending.price != null) {
      // Weighted produce range like "1.5kg - 1.8kg"
      m = line.match(/^([\d.]+)\s*kg\s*-\s*[\d.]+\s*kg$/i);
      if (m) {
        pending.name += ' ' + line;
        pending.rawName = pending.name;
        pending.weight = (parseFloat(m[1]) + parseFloat(m[1])) / 2; // rough midpoint
        pending.weightUnit = 'kg';
        pending.weightMin = parseFloat(m[1]);
        continue;
      }
      // Pure size wrap like "100g", "150g", "57g", "500ml" -> part of the name
      m = line.match(/^(\d+(?:\.\d+)?)\s*(g|kg|ml|l)\s*$/i);
      if (m) {
        pending.name += ' ' + line;
        pending.rawName = pending.name;
        continue;
      }
    }

    // Description line with trailing price
    const tokens = line.split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (isPriceToken(last)) {
      const name = (pending && pending.price == null ? pending.name + ' ' : '') + tokens.slice(0, -1).join(' ');
      pending = {
        rawName: name,
        name,
        qty: 1,
        unitPrice: parseFloat(last),
        price: parseFloat(last),
        weight: null,
        weightUnit: null,
        unitPricePerKg: null,
        category,
      };
      continue;
    }

    // Description line without trailing price - may be continuation
    if (pending && pending.price != null) {
      // continuation of description (shouldn't normally happen for online)
      pending.name += ' ' + line;
      pending.rawName = pending.name;
      continue;
    }

    // Standalone description line with price coming later (unlikely)
    pending = { rawName: line, name: line, qty: null, unitPrice: null, price: null, weight: null, weightUnit: null, unitPricePerKg: null, category };
  }
  flush();
  return items;
}

export function parseReceiptText(text) {
  const lines = text.split(/\r?\n/);
  const lower = text.toLowerCase();
  const isOnline = /woolworths online/i.test(text) || /invoice\/order number/i.test(text);

  let blockLines = lines;
  let startIdx = 0;

  if (isOnline) {
    const idx = lines.findIndex((l) => /^Description\s*\$?$/.test(l.trim()));
    startIdx = idx >= 0 ? idx + 1 : 0;
    blockLines = lines.slice(startIdx);
    return { kind: 'online', items: parseOnlineBlock(blockLines) };
  }

  const idx = lines.findIndex((l) => /^Description\s*\$?$/.test(l.trim()));
  startIdx = idx >= 0 ? idx + 1 : 0;
  blockLines = lines.slice(startIdx);
  // Stop at SUBTOTAL
  const endIdx = blockLines.findIndex((l) => /SUBTOTAL/i.test(l));
  if (endIdx >= 0) blockLines = blockLines.slice(0, endIdx);
  return { kind: 'instore', items: parseStoreBlock(blockLines) };
}

export function extractTotal(text) {
  let m = text.match(/\b(?:INVOICE )?TOTAL\s+\$([\d.]+)/i);
  if (m) return parseFloat(m[1]);
  m = text.match(/^TOTAL\s+\$([\d.]+)/m);
  if (m) return parseFloat(m[1]);
  return null;
}

export function extractDateFromFilename(filename) {
  const m = filename.match(/(\d{2})(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(\d{4})/i);
  if (!m) return null;
  const months = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  const d = new Date(Date.UTC(parseInt(m[3]), months[m[2]], parseInt(m[1])));
  return d.toISOString().slice(0, 10);
}

export function extractDateFromText(text) {
  // Online: "Date 11 Jul 2025"
  let m = text.match(/\bDate\s+(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\b/i);
  if (m) {
    const months = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
    return `${m[3]}-${String(months[m[2]]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  }
  // In-store footer: "... 20:00 03/04/2025"
  m = text.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  if (m) {
    return `${m[3]}-${m[2]}-${m[1]}`;
  }
  return null;
}
