import { extractSize, normalizeName, extractBrand } from './normalize.js';

export function itemSizeKey(item) {
  const size = extractSize(item.name || item.rawName || '');
  if (!size) return null;
  if (size.grams) return `g:${Math.round(size.grams)}`;
  if (size.ml) return `ml:${Math.round(size.ml)}`;
  if (size.packCount) return `pk:${size.packCount}`;
  return null;
}

// Sizes within 5% considered equivalent
export function sameSizeKey(a, b) {
  if (a === null || b === null) return a === b;
  if (a === b) return true;
  const aNum = parseFloat(a.slice(2));
  const bNum = parseFloat(b.slice(2));
  if (!aNum || !bNum) return false;
  return a.slice(0, 1) === b.slice(0, 1) && Math.abs(aNum - bNum) / Math.min(aNum, bNum) <= 0.05;
}

// Word-bigram Dice similarity (order-sensitive, tolerates abbreviation expansion)
export function wordBigramDice(a, b) {
  const ta = a.split(' ').filter(Boolean);
  const tb = b.split(' ').filter(Boolean);
  if (ta.length < 2 && tb.length < 2) {
    // fall back to set overlap for very short names
    const sa = new Set(ta);
    const sb = new Set(tb);
    if (!sa.size || !sb.size) return 0;
    let inter = 0;
    for (const t of sa) if (sb.has(t)) inter++;
    return inter / Math.max(sa.size, sb.size);
  }
  const mk = (arr) => {
    const s = new Set();
    for (let i = 0; i < arr.length - 1; i++) s.add(arr[i] + ' ' + arr[i + 1]);
    return s;
  };
  const ga = mk(ta);
  const gb = mk(tb);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return (2 * inter) / (ga.size + gb.size);
}

// Bag-of-words Jaccard (order-insensitive) — catches word-swapped names
export function wordJaccard(a, b) {
  const ta = a.split(' ').filter(Boolean);
  const tb = b.split(' ').filter(Boolean);
  const sa = new Set(ta);
  const sb = new Set(tb);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  const union = new Set([...sa, ...sb]).size;
  return inter / union;
}

// Combined similarity: prefers the more informative of bigram order and word overlap
export function similarityScore(a, b) {
  return Math.max(wordBigramDice(a, b), wordJaccard(a, b) * 0.92);
}

const MATCH_THRESHOLD = 0.72;

// Assign items to products. `items` is [{name, brand, normalized, sizeKey}]
// Returns {result: [{productId, name, brand, normalized, sizeKey}], canonical: [{id, name}]}
export function clusterProducts(items) {
  const clusters = []; // {brand, normalized, sizeKey, count}
  const result = [];

  for (const item of items) {
    let best = null;
    let bestScore = MATCH_THRESHOLD;

    for (let ci = 0; ci < clusters.length; ci++) {
      const c = clusters[ci];
      let score = similarityScore(c.normalized, item.normalized);
      // brand mismatch slightly penalizes
      if (item.brand && c.brand && item.brand !== c.brand) score -= 0.12;
      // same-size boost, different-size penalty (soft)
      if (item.sizeKey !== null && c.sizeKey !== null) {
        if (sameSizeKey(c.sizeKey, item.sizeKey)) score += 0.08;
        else score -= 0.12;
      }
      if (score > bestScore) {
        bestScore = score;
        best = ci;
      }
    }

    if (best === null) {
      clusters.push({ brand: item.brand, normalized: item.normalized, sizeKey: item.sizeKey, count: 1 });
      result.push({ productId: clusters.length - 1, ...item });
    } else {
      clusters[best].count++;
      result.push({ productId: best, ...item });
    }
  }

  // canonical name = most common raw name in each cluster
  const nameCounts = new Map();
  for (const { productId, name } of result) {
    if (!nameCounts.has(productId)) nameCounts.set(productId, new Map());
    const m = nameCounts.get(productId);
    m.set(name, (m.get(name) || 0) + 1);
  }
  const canonical = [];
  for (let i = 0; i < clusters.length; i++) {
    const m = nameCounts.get(i) || new Map();
    const bestName = [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    canonical.push({ id: i, name: bestName });
  }

  return { result, canonical };
}
