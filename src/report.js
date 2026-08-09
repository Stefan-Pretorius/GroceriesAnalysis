import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import {
  loadObservations,
  analyzeProducts,
  monthlySpend,
  formatPct,
  formatMoney,
} from './analysis.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB_PATH = path.resolve(__dirname, '..', 'data', 'groceries.db');
const DEFAULT_OUT_DIR = path.resolve(__dirname, '..', 'out');

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

export function buildReportData(db) {
  const products = loadObservations(db);
  const results = analyzeProducts(products);

  const spend = monthlySpend(db);
  const totals = db.prepare(`
    SELECT (SELECT COUNT(*) FROM receipts) receipts,
           (SELECT COUNT(*) FROM items) items,
           (SELECT COALESCE(SUM(total),0) FROM receipts) total_spend,
           (SELECT MIN(date) FROM receipts) first_date,
           (SELECT MAX(date) FROM receipts) last_date
  `).get();

  // Overall like-for-like "basket" change: weighted by observation count
  const infl = [];
  for (const r of results) {
    infl.push({ change: r.overall, n: r.n });
  }
  const totalN = infl.reduce((s, x) => s + x.n, 0) || 1;
  const basketChange = infl.reduce((s, x) => s + x.change * x.n, 0) / totalN;

  return {
    totals,
    basketChange,
    products: results,
    history: results.map((r) => ({
      name: r.name,
      unit: r.unit,
      n: r.n,
      months: r.months.map((m) => [m.key, m.avg]),
    })),
    spend,
    generatedAt: new Date().toISOString(),
  };
}

function printCLI(data) {
  const { totals, products } = data;
  console.log('='.repeat(80));
  console.log('GROCERIES PRICE TREND REPORT');
  console.log('='.repeat(80));
  console.log(
    `${totals.receipts} receipts, ${totals.items} items, ` +
      `${formatMoney(totals.total_spend)} total spend, ${totals.first_date} to ${totals.last_date}`
  );
  console.log(
    `Like-for-like basket unit-price change (observation-weighted avg): ${formatPct(data.basketChange)}`
  );
  console.log('');

  const byChange = [...products].sort((a, b) => b.overall - a.overall);

  console.log('TOP 25 PRICE INCREASES (first-year avg vs last-year avg)');
  console.log('='.repeat(80));
  for (const r of byChange.slice(0, 25)) {
    const line =
      `${pad(r.name, 55)} ${formatPct(r.overall, 1).padStart(9)}  ` +
      `${formatMoney(r.firstYear.avg)} -> ${formatMoney(r.lastYear.avg)} ${r.unit}  ` +
      `[${r.n} purchases, ${r.firstDate}..${r.lastDate}]`;
    console.log(line);
  }
  console.log('');
  console.log('TOP 25 PRICE DECREASES');
  console.log('='.repeat(80));
  for (const r of byChange.slice(-25).reverse()) {
    const line =
      `${pad(r.name, 55)} ${formatPct(r.overall, 1).padStart(9)}  ` +
      `${formatMoney(r.firstYear.avg)} -> ${formatMoney(r.lastYear.avg)} ${r.unit}  ` +
      `[${r.n} purchases]`;
    console.log(line);
  }

  console.log('');
  console.log('YEAR-OVER-YEAR CHANGES (avg unit price, all products with data in both years)');
  console.log('='.repeat(80));
  const yoyAgg = new Map();
  for (const r of products) {
    for (const y of r.yoy) {
      if (y.change == null) continue;
      const key = `${y.fromYear}->${y.toYear}`;
      if (!yoyAgg.has(key)) yoyAgg.set(key, { sum: 0, n: 0 });
      const b = yoyAgg.get(key);
      b.sum += y.change;
      b.n++;
    }
  }
  for (const [key, v] of [...yoyAgg.entries()].sort()) {
    console.log(`${key}: ${formatPct(v.sum / v.n, 1)} (avg across ${v.n} products)`);
  }
}

export function writeHTML(data, outDir) {
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, 'report.html');
  const html = renderHTML(data);
  fs.writeFileSync(filePath, html, 'utf-8');
  return filePath;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function sparklineSvg(values, width, height, color) {
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - 2 - ((v - min) / span) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return `<svg width="${width}" height="${height}" class="spark"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5"/></svg>`;
}

function renderHTML(data) {
  const { totals, products, spend } = data;
  const upSign = data.basketChange >= 0;
  const nYears = Math.max(1, Math.round(
    (new Date(totals.last_date) - new Date(totals.first_date)) / (365.25 * 24 * 3600 * 1000)
  ));

  // Aggregate year-on-year change across products (e.g. 2024->2025: +5.0%)
  const yoyAgg = new Map();
  for (const r of products) {
    for (const y of r.yoy) {
      if (y.change == null) continue;
      const key = `${y.fromYear}\u2192${y.toYear}`;
      if (!yoyAgg.has(key)) yoyAgg.set(key, { sum: 0, n: 0 });
      const b = yoyAgg.get(key);
      b.sum += y.change;
      b.n++;
    }
  }
  const yoySummary = [...yoyAgg.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, v]) => ({ from: key.slice(0, 4), to: key.slice(5), change: v.sum / v.n, n: v.n }));

  const latestYoY = yoySummary.length ? yoySummary[yoySummary.length - 1] : null;

  // Each product's most recent year-on-year change (prefers latest year pair overall)
  const withLatestYoY = products
    .map((r) => {
      const yoy = [...r.yoy].sort((a, b) => a.toYear.localeCompare(b.toYear));
      const last = yoy[yoy.length - 1] || null;
      return { ...r, latest: last };
    })
    .filter((r) => r.latest && r.latest.change != null);

  const byLatestYoY = [...withLatestYoY].sort((a, b) => b.latest.change - a.latest.change);
  const topIncr = byLatestYoY.slice(0, 20);
  const topDecr = byLatestYoY.slice(-20).reverse();
  const biggestUp = topIncr[0];
  const biggestDown = topDecr[0];

  const spendRows = spend
    .map(
      (s) => `<tr><td>${s.key}</td><td class="num">${formatMoney(s.total)}</td></tr>`
    )
    .join('\n');

  const incrRows = topIncr
    .map((r) => {
      const sp = sparklineSvg(r.months.map((m) => m.avg), 120, 28, '#d64541');
      return `<tr>
        <td>${esc(r.name)}</td>
        <td class="num">${r.n}</td>
        <td class="num">${r.latest.fromYear}</td>
        <td class="num">${r.latest.toYear}</td>
        <td class="num">${formatMoney(r.latest.from)} ${r.unit}</td>
        <td class="num">${formatMoney(r.latest.to)} ${r.unit}</td>
        <td class="num up">${formatPct(r.latest.change, 1)}</td>
        <td>${sp}</td>
      </tr>`;
    })
    .join('\n');

  const decrRows = topDecr
    .map((r) => {
      const sp = sparklineSvg(r.months.map((m) => m.avg), 120, 28, '#2e8b57');
      return `<tr>
        <td>${esc(r.name)}</td>
        <td class="num">${r.n}</td>
        <td class="num">${r.latest.fromYear}</td>
        <td class="num">${r.latest.toYear}</td>
        <td class="num">${formatMoney(r.latest.from)} ${r.unit}</td>
        <td class="num">${formatMoney(r.latest.to)} ${r.unit}</td>
        <td class="num down">${formatPct(r.latest.change, 1)}</td>
        <td>${sp}</td>
      </tr>`;
    })
    .join('\n');

  const monthlyChart = renderLineChart(
    'Monthly total spend',
    spend.map((s) => s.key),
    spend.map((s) => s.total)
  );

  const mostBought = [...products]
    .sort((a, b) => b.n - a.n)
    .slice(0, 30);
  const mostBoughtRows = mostBought
    .map((r) => {
      const last = [...r.yoy].sort((a, b) => a.toYear.localeCompare(b.toYear)).pop() || null;
      const has = last && last.change != null;
      const sp = has
        ? sparklineSvg(r.months.map((m) => m.avg), 120, 28, last.change >= 0 ? '#d64541' : '#2e8b57')
        : '';
      const change = has
        ? `<td class="num ${last.change >= 0 ? 'up' : 'down'}">${formatPct(last.change, 1)}</td>`
        : '<td class="num muted">too few</td>';
      const prices = has
        ? `<td class="num">${formatMoney(last.from)} &rarr; ${formatMoney(last.to)} ${r.unit}</td>`
        : '<td class="num muted">n/a</td>';
      return `<tr>
        <td class="rank">${mostBought.indexOf(r) + 1}</td>
        <td>${esc(r.name)}</td>
        <td class="num">${r.n}</td>
        <td class="num">${last ? `${last.fromYear}&rarr;${last.toYear}` : '&mdash;'}</td>
        ${prices}
        ${change}
        <td>${sp}</td>
      </tr>`;
    })
    .join('\n');

  const yoySection = byLatestYoY.length
    ? `<section>
        <h2>Year-over-year changes, product by product</h2>
        <p class="muted">How each regularly-bought product\u2019s average unit price changed from one year to the next.</p>
        <table>
          <thead><tr><th>Product</th><th class="num">Purchases</th><th>Yearly avg unit price</th><th class="num">YoY change</th></tr></thead>
          <tbody>
          ${byLatestYoY
            .map((r) => {
              const years = r.years.map((y) => `${y.key}: ${formatMoney(y.avg)}`).join(' &middot; ');
              const yoy = r.yoy
                .map((y) => `${y.fromYear}&rarr;${y.toYear}: <span class="${y.change >= 0 ? 'up' : 'down'}">${formatPct(y.change, 1)}</span>`)
                .join(' &middot; ');
              return `<tr><td>${esc(r.name)}</td><td class="num">${r.n}</td><td>${years}</td><td>${yoy}</td></tr>`;
            })
            .join('\n')}
          </tbody>
        </table>
      </section>`
    : '';

  const yoySummaryCards = yoySummary
    .map(
      (s) => `<div class="card"><div class="label">${s.from} &rarr; ${s.to}</div><div class="value ${s.change >= 0 ? 'up' : 'down'}">${formatPct(s.change, 1)}</div><div class="sub">avg across ${s.n} products</div></div>`
    )
    .join('\n');

  const takeawayLines = [
    `Over ${nYears} ${nYears === 1 ? 'year' : 'years'} (${totals.first_date} to ${totals.last_date}), the same grocery basket rose by <strong>${formatPct(Math.abs(data.basketChange), 1)}</strong> when prices are compared per kilogram or litre.`,
  ];
  if (latestYoY) {
    takeawayLines.push(
      `In the latest year (${latestYoY.from} &rarr; ${latestYoY.to}), prices rose by an average of <strong>${formatPct(latestYoY.change, 1)}</strong> across ${latestYoY.n} products.`
    );
  }
  if (biggestUp) {
    takeawayLines.push(
      `The biggest recent increase was <strong>${esc(biggestUp.name)}</strong>, up ${formatPct(biggestUp.latest.change, 1)} (${biggestUp.latest.fromYear}&rarr;${biggestUp.latest.toYear}) from ${formatMoney(biggestUp.latest.from)} to ${formatMoney(biggestUp.latest.to)} ${biggestUp.unit}.`
    );
  }
  if (biggestDown) {
    takeawayLines.push(
      `The biggest recent decrease was <strong>${esc(biggestDown.name)}</strong>, down ${formatPct(Math.abs(biggestDown.latest.change), 1).replace('+', '')} (${biggestDown.latest.fromYear}&rarr;${biggestDown.latest.toYear}) to ${formatMoney(biggestDown.latest.to)} ${biggestDown.unit}.`
    );
  }  takeawayLines.push('Prices are normalised to $/kg or $/L so pack-size and multi-buy changes don\u2019t distort the trend.');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Grocery Price Trends Report</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #fafafa; --fg: #1c1c1e; --muted: #6b6b70; --line: #e3e3e6;
    --card: #ffffff; --accent: #1f6feb; --up: #d64541; --down: #2e8b57;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #16161a; --fg: #ececef; --muted: #9b9ba3; --line: #2c2c33; --card: #1f1f25; }
  }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; padding: 32px 24px 64px; background: var(--bg); color: var(--fg); line-height: 1.45; }
  .wrap { max-width: 1080px; margin: 0 auto; }
  h1 { font-size: 26px; margin: 0 0 4px; letter-spacing: -0.02em; }
  h2 { font-size: 18px; margin: 8px 0 12px; }
  p { margin: 8px 0; }
  .subtitle { color: var(--muted); font-size: 13px; margin: 0 0 24px; }
  .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 14px; margin: 0 0 20px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; }
  .card .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 6px; }
  .card .value { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .card .sub { font-size: 11px; color: var(--muted); margin-top: 4px; }
  .takeaway { background: var(--card); border: 1px solid var(--line); border-left: 4px solid var(--accent); border-radius: 10px; padding: 16px 20px; margin: 0 0 32px; font-size: 14.5px; }
  .takeaway p { margin: 4px 0; }
  .basket { font-weight: 700; font-size: 16px; margin: 10px 0 4px; }
  .basket.up { color: var(--up); }
  .basket.down { color: var(--down); }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 20px 22px; margin: 0 0 28px; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  thead th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); border-bottom: 2px solid var(--line); white-space: nowrap; }
  tbody tr:nth-child(even) { background: color-mix(in srgb, var(--fg) 3%, transparent); }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rank { color: var(--muted); font-variant-numeric: tabular-nums; width: 2.2em; }
  .up { color: var(--up); font-weight: 600; }
  .down { color: var(--down); font-weight: 600; }
  .spark { display: block; }
  .muted { color: var(--muted); font-size: 12.5px; }
  .footer { color: var(--muted); font-size: 12px; margin-top: 8px; border-top: 1px solid var(--line); padding-top: 16px; }
  .chart-holder { max-width: 560px; }
  .chip-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 16px; }
  .chip { background: var(--card); border: 1px solid var(--line); border-radius: 999px; padding: 5px 12px; font-size: 12.5px; cursor: pointer; color: var(--fg); }
  .chip:hover { border-color: var(--accent); }
  input[type=text] { background: var(--card); border: 1px solid var(--line); border-radius: 8px; color: var(--fg); padding: 8px 12px; font-size: 14px; width: 100%; max-width: 340px; margin: 6px 0 4px; }
  .chart-title { font-size: 13.5px; font-weight: 600; margin: 10px 0 6px; }
  svg text { font-size: 10px; }
  @media (max-width: 720px) {
    body { padding: 20px 14px 40px; }
    .card .value { font-size: 19px; }
  }
  @media print {
    :root { --bg: #fff; --fg: #111; --muted: #555; --line: #ddd; --card: #fff; }
    body { padding: 0; }
    section, .card, .takeaway { break-inside: avoid; }
    .spark { max-width: 120px; }
  }
</style>
</head>
<body>
<div class="wrap">
<h1>Grocery Price Trends</h1>
<p class="subtitle">${totals.receipts} receipts &middot; ${totals.items} line items &middot; ${formatMoney(totals.total_spend)} total spend &middot; ${totals.first_date} &rarr; ${totals.last_date} &middot; generated ${data.generatedAt.slice(0, 10)}</p>

<div class="summary">
  <div class="card"><div class="label">Receipts</div><div class="value">${totals.receipts}</div></div>
  <div class="card"><div class="label">Line items</div><div class="value">${totals.items}</div></div>
  <div class="card"><div class="label">Total spend</div><div class="value">${formatMoney(totals.total_spend)}</div></div>
  <div class="card"><div class="label">Basket change</div><div class="value ${upSign ? 'up' : 'down'}">${formatPct(Math.abs(data.basketChange), 1)}</div></div>
</div>

<div class="summary">
  ${yoySummaryCards}
</div>

<div class="takeaway">
  <p class="basket ${upSign ? 'up' : 'down'}">${upSign ? 'Cost of the regular basket: up' : 'Cost of the regular basket: down'} ${formatPct(Math.abs(data.basketChange), 1)}</p>
  <p>${takeawayLines.slice(1).join(' ')}</p>
  <p class="muted">${takeawayLines[0]}</p>
</div>

<section>
  <h2>Monthly spend</h2>
  <div class="chart-holder">${monthlyChart}</div>
  <details>
    <summary class="muted">Show monthly totals</summary>
    <table>
      <thead><tr><th>Month</th><th class="num">Total</th></tr></thead>
      <tbody>${spendRows}</tbody>
    </table>
  </details>
</section>

<section>
  <h2>Biggest year-on-year increases</h2>
  <p class="muted">Most recent year-on-year change per product, from the earlier year\u2019s average unit price to the later year\u2019s.</p>
  <table>
    <thead><tr><th>Product</th><th class="num">Purchases</th><th class="num">From&nbsp;yr</th><th class="num">To&nbsp;yr</th><th class="num">Avg&nbsp;before</th><th class="num">Avg&nbsp;after</th><th class="num">Change</th><th>Trend</th></tr></thead>
    <tbody>${incrRows}</tbody>
  </table>
</section>

<section>
  <h2>Biggest year-on-year decreases</h2>
  <p class="muted">Most recent year-on-year change per product, from the earlier year\u2019s average unit price to the later year\u2019s.</p>
  <table>
    <thead><tr><th>Product</th><th class="num">Purchases</th><th class="num">From&nbsp;yr</th><th class="num">To&nbsp;yr</th><th class="num">Avg&nbsp;before</th><th class="num">Avg&nbsp;after</th><th class="num">Change</th><th>Trend</th></tr></thead>
    <tbody>${decrRows}</tbody>
  </table>
</section>

<section>
  <h2>What we buy most</h2>
  <p class="muted">The 30 most-purchased products and their most recent year-on-year unit-price change.</p>
  <table>
    <thead><tr><th>#</th><th>Product</th><th class="num">Purchases</th><th class="num">YoY</th><th class="num">Unit&nbsp;price&nbsp;change</th><th class="num">Change</th><th>Trend</th></tr></thead>
    <tbody>${mostBoughtRows}</tbody>
  </table>
</section>

${yoySection}

<section>
  <h2>Product price history</h2>
  <p class="muted">Pick a product to see its average unit price month by month. Note: these are averages of the prices actually paid, so specials are already included.</p>
  <label for="prodSearch" class="muted">Search:</label>
  <input type="text" id="prodSearch" placeholder="e.g. milk, coffee, banana..." autocomplete="off">
  <div id="prodList" class="chip-list"></div>
  <div id="prodChart"></div>
  <table id="prodTable" style="display:none">
    <thead><tr><th>Month</th><th class="num">Avg unit price</th></tr></thead>
    <tbody></tbody>
  </table>
</section>

<div class="footer">
  Prices are normalised to $/kg (weights) or $/L (liquids) so pack-size and multi-buy changes don\u2019t distort comparisons. Products are fuzzy-matched by name, brand and pack size; a product must have at least 3 purchases spanning 2+ years to appear. Prices shown are averages of the amount actually paid, so specials and promotions are included. Generated by GroceriesCompare.
</div>
</div>

<script>
  var HISTORY = ${JSON.stringify(data.history)};
  var MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]); }); }
  function escAttr(s) { return esc(s).replace(/"/g, '&quot;'); }
  function fmtMoney(v) { return '$' + v.toFixed(2); }
  function fmtMonth(key) { var p = key.split('-'); return MONTH_NAMES[+p[1] - 1] + ' ' + p[0]; }

  function renderChips(filter) {
    var list = document.getElementById('prodList');
    var f = (filter || '').toLowerCase().trim();
    var matches = f
      ? HISTORY.filter(function (p) { return p.name.toLowerCase().indexOf(f) !== -1; }).slice(0, 40)
      : HISTORY.slice(0, 40);
    if (!matches.length) { list.innerHTML = '<span class="muted">No products match.</span>'; return; }
    var html = '';
    for (var i = 0; i < matches.length; i++) {
      html += '<button class="chip" data-name="' + escAttr(matches[i].name) + '">' + esc(matches[i].name) + '</button>';
    }
    list.innerHTML = html;
    var chips = list.querySelectorAll('.chip');
    for (var j = 0; j < chips.length; j++) {
      chips[j].addEventListener('click', function () { showProduct(this.dataset.name); });
    }
  }

  function showProduct(name) {
    var p = null;
    for (var i = 0; i < HISTORY.length; i++) { if (HISTORY[i].name === name) { p = HISTORY[i]; break; } }
    if (!p) return;
    var holder = document.getElementById('prodChart');
    var table = document.getElementById('prodTable');
    var tbody = table.querySelector('tbody');
    var rows = '';
    for (var m = 0; m < p.months.length; m++) {
      rows += '<tr><td>' + fmtMonth(p.months[m][0]) + '</td><td class="num">' + fmtMoney(p.months[m][1]) + ' ' + esc(p.unit) + '</td></tr>';
    }
    tbody.innerHTML = rows;
    table.style.display = '';
    var labels = [], values = [];
    for (var k = 0; k < p.months.length; k++) { labels.push(p.months[k][0]); values.push(p.months[k][1]); }
    holder.innerHTML = drawChart(p.name, labels, values, p.unit);
  }

  function drawChart(title, labels, values, unit) {
    var w = 560, h = 220, padL = 60, padB = 30, padT = 10, padR = 10;
    var max = Math.max.apply(null, values) * 1.1 || 1;
    function x(i) { return padL + (i / (labels.length - 1)) * (w - padL - padR); }
    function y(v) { return padT + (1 - v / max) * (h - padT - padB); }
    var grid = '';
    var gf = [0, 0.25, 0.5, 0.75, 1];
    for (var g = 0; g < gf.length; g++) {
      var yy = padT + (1 - gf[g]) * (h - padT - padB);
      var vv = max * gf[g];
      grid += '<line x1="' + padL + '" y1="' + yy + '" x2="' + (w - padR) + '" y2="' + yy + '" stroke="#8882"/>'
        + '<text x="' + (padL - 6) + '" y="' + (yy + 3) + '" text-anchor="end">' + vv.toFixed(max > 100 ? 0 : 1) + '</text>';
    }
    var pts = '';
    for (var i = 0; i < values.length; i++) {
      pts += x(i).toFixed(1) + ',' + y(values[i]).toFixed(1) + (i < values.length - 1 ? ' ' : '');
    }
    var xl = '';
    for (var t = 0; t < labels.length; t++) {
      if (t % 2 === 0) xl += '<text x="' + x(t).toFixed(1) + '" y="' + (h - 8) + '" text-anchor="middle">' + fmtMonth(labels[t]) + '</text>';
    }
    return '<div class="chart-title">' + esc(title) + ' &mdash; ' + fmtMoney(values[0]) + ' &rarr; ' + fmtMoney(values[values.length - 1]) + ' ' + esc(unit) + '</div>'
      + '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" style="max-width:560px">' + grid
      + '<polyline points="' + pts + '" fill="none" stroke="#1f6feb" stroke-width="2"/>' + xl + '</svg>';
  }

  document.getElementById('prodSearch').addEventListener('input', function (e) { renderChips(e.target.value); });
  renderChips('');
</script>
</body>
</html>`;
}

function renderLineChart(title, labels, values) {
  const w = 560;
  const h = 220;
  const padL = 60;
  const padB = 30;
  const padT = 10;
  const padR = 10;
  const max = Math.max(...values) * 1.1 || 1;
  const min = 0;
  const x = (i) => padL + (i / (labels.length - 1)) * (w - padL - padR);
  const y = (v) => padT + (1 - (v - min) / (max - min)) * (h - padT - padB);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const grid = [0, 0.25, 0.5, 0.75, 1].map(
    (f) => {
      const yy = padT + (1 - f) * (h - padT - padB);
      return `<line x1="${padL}" y1="${yy}" x2="${w - padR}" y2="${yy}" stroke="#8882"/><text x="${padL - 6}" y="${yy + 3}" text-anchor="end">${(max * f).toFixed(0)}</text>`;
    }
  ).join('');
  const xl = labels.map((l, i) => (i % 2 === 0 ? `<text x="${x(i)}" y="${h - 8}" text-anchor="middle">${esc(l.slice(2))}</text>` : '')).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:560px">
    ${grid}
    <polyline points="${pts}" fill="none" stroke="#3a7bd5" stroke-width="2"/>
    ${xl}
  </svg>`;
}

export function productSearch(db, query) {
  const products = loadObservations(db);
  const matches = [...products.values()].filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));
  const results = analyzeProducts(products);
  const byId = new Map(results.map((r) => [r.id, r]));
  return matches.map((p) => {
    const info = byId.get(p.id);
    return { name: p.name, n: p.observations.length, observations: p.observations, trend: info };
  });
}

export function printProductCLI(db, query) {
  const matches = productSearch(db, query);
  if (matches.length === 0) {
    console.log(`No products match "${query}".`);
    return;
  }
  console.log(`Products matching "${query}":\n`);
  for (const m of matches.slice(0, 20)) {
    const t = m.trend;
    const range = `${m.observations[0].date} .. ${m.observations[m.observations.length - 1].date}`;
    let line = `- ${m.name} [${m.n} purchases, ${range}]`;
    if (t) {
      line += `  first-yr avg ${formatMoney(t.firstYear.avg)}, last-yr avg ${formatMoney(t.lastYear.avg)}, overall ${formatPct(t.overall, 1)}`;
    }
    console.log(line);
    console.log('  observations (avg $/unit per month):');
    const byMonth = {};
    for (const o of m.observations) {
      const k = o.date.slice(0, 7);
      if (!byMonth[k]) byMonth[k] = [];
      byMonth[k].push(o.value);
    }
    const months = Object.keys(byMonth).sort();
    for (const k of months) {
      const avg = byMonth[k].reduce((s, v) => s + v, 0) / byMonth[k].length;
      console.log(`    ${k}: ${formatMoney(avg)} ${m.observations[0].unit} (n=${byMonth[k].length})`);
    }
    console.log('');
  }
}

export function generate(dbPath = DEFAULT_DB_PATH, outDir = DEFAULT_OUT_DIR, search = null) {
  const db = openDb(dbPath);
  if (search) {
    printProductCLI(db, search);
    db.close();
    return;
  }
  const data = buildReportData(db);
  printCLI(data);
  const htmlPath = writeHTML(data, outDir);
  db.close();
  console.log('');
  console.log(`HTML report written to: ${htmlPath}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const searchIdx = args.indexOf('--search');
  if (searchIdx >= 0) {
    generate(DEFAULT_DB_PATH, DEFAULT_OUT_DIR, args[searchIdx + 1]);
  } else {
    generate(args[0] || DEFAULT_DB_PATH, args[1] || DEFAULT_OUT_DIR, null);
  }
}
