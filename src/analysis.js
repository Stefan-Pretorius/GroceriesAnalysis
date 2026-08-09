export function comparablePrice(item) {
  // Weighted produce: unit_price is $/kg
  if (item.weight != null && item.weightUnit === 'kg') return { value: item.unit_price, unit: '$/kg' };
  if (item.unit_per_g != null) return { value: item.unit_per_g * 1000, unit: '$/kg' };
  if (item.unit_per_ml != null) return { value: item.unit_per_ml * 1000, unit: '$/L' };
  if (item.weight != null && item.weightUnit === 'g') return { value: item.unit_price / (item.weight / 1000), unit: '$/kg' };
  return null;
}

export function loadObservations(db) {
  const rows = db.prepare(`
    SELECT i.product_id, p.name AS product, r.date, i.unit_price, i.unit_per_g, i.unit_per_ml,
           i.weight, i.weight_unit, i.qty, i.price, i.category
    FROM items i
    JOIN products p ON p.id = i.product_id
    JOIN receipts r ON r.id = i.receipt_id
    WHERE r.date IS NOT NULL
    ORDER BY r.date
  `).all();

  const products = new Map(); // productId -> {name, observations: [{date, value, unit}]}
  for (const row of rows) {
    const cp = comparablePrice(row);
    if (!cp) continue;
    if (!products.has(row.product_id)) {
      products.set(row.product_id, { name: row.product, observations: [] });
    }
    products.get(row.product_id).observations.push({ date: row.date, value: cp.value, unit: cp.unit });
  }
  return products;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function monthKey(date) {
  return date.slice(0, 7); // YYYY-MM
}

export function yearKey(date) {
  return date.slice(0, 4);
}

// Average comparable unit price per month (only months with observations)
export function monthlySeries(obs) {
  const byMonth = new Map();
  for (const o of obs) {
    const k = monthKey(o.date);
    if (!byMonth.has(k)) byMonth.set(k, { sum: 0, n: 0 });
    const b = byMonth.get(k);
    b.sum += o.value;
    b.n++;
  }
  const months = [...byMonth.keys()].sort();
  return months.map((k) => ({ key: k, avg: byMonth.get(k).sum / byMonth.get(k).n }));
}

export function yearlySeries(obs) {
  const byYear = new Map();
  for (const o of obs) {
    const k = yearKey(o.date);
    if (!byYear.has(k)) byYear.set(k, { sum: 0, n: 0 });
    const b = byYear.get(k);
    b.sum += o.value;
    b.n++;
  }
  const years = [...byYear.keys()].sort();
  return years.map((k) => ({ key: k, avg: byYear.get(k).sum / byYear.get(k).n }));
}

export function pctChange(from, to) {
  if (!from) return null;
  return ((to - from) / from) * 100;
}

export function formatMoney(v) {
  return '$' + v.toFixed(2);
}

export function formatPct(v, digits = 1) {
  if (v === null || v === undefined) return '—';
  const sign = v > 0 ? '+' : '';
  return sign + v.toFixed(digits) + '%';
}

export function analyzeProducts(products) {
  const results = [];
  for (const [id, prod] of products) {
    const obs = prod.observations;
    if (obs.length < 3) continue;
    const months = monthlySeries(obs);
    const years = yearlySeries(obs);
    if (years.length < 2) continue;

    const firstYear = years[0];
    const lastYear = years[years.length - 1];
    const overall = pctChange(firstYear.avg, lastYear.avg);
    const unit = obs[0].unit;

    const yoy = [];
    for (let i = 1; i < years.length; i++) {
      yoy.push({
        fromYear: years[i - 1].key,
        toYear: years[i].key,
        from: years[i - 1].avg,
        to: years[i].avg,
        change: pctChange(years[i - 1].avg, years[i].avg),
      });
    }

    results.push({
      id,
      name: prod.name,
      unit,
      n: obs.length,
      firstDate: obs[0].date,
      lastDate: obs[obs.length - 1].date,
      months,
      years,
      firstYear,
      lastYear,
      overall,
      yoy,
    });
  }
  return results;
}

export function monthlySpend(db) {
  const rows = db.prepare(`
    SELECT r.date, r.total total
    FROM receipts r
    WHERE r.total IS NOT NULL
  `).all();
  const byMonth = new Map();
  for (const r of rows) {
    const k = monthKey(r.date);
    byMonth.set(k, (byMonth.get(k) || 0) + r.total);
  }
  return [...byMonth.keys()].sort().map((k) => ({ key: k, total: byMonth.get(k) }));
}
