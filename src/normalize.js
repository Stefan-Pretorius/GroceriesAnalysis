const SIZE_RE = /(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/i;
const PACK_RE = /(\d+)\s*[xX]\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/i;
const QTY_RE = /(\d+)\s*(pk|pack|ct|s)\b/i;

export const ABBREV = {
  ww: 'woolworths',
  chkn: 'chicken',
  bltong: 'biltong',
  clsc: 'classic',
  clasc: 'classic',
  classico: 'classic',
  drk: 'dark',
  rst: 'roast',
  'f/d': 'freeze dried',
  'f/drd': 'freeze dried',
  fd: 'freeze dried',
  grlc: 'garlic',
  smkd: 'smoked',
  crm: 'cream',
  psce: 'passata',
  mato: 'tomato',
  tmato: 'tomato',
  's/d': 'sundried',
  sundrid: 'sundried',
  drd: 'dried',
  bblgum: 'bubblegum',
  freeyog: 'yoghurt',
  trpl: 'triple',
  dble: 'double',
  vegtbls: 'vegetables',
  'w/meal': 'wholemeal',
  's/wich': 'sandwich',
  'l/f': 'lactose free',
  'f/f': 'fat free',
  bsl: 'basil',
  cin: 'cinnamon',
  prbtyc: 'probiotic',
  ygurt: 'yoghurt',
  pckd: 'packed',
  srndrg: 'sundried',
  frzn: 'frozen',
  mpl: 'maple',
  cinn: 'cinnamon',
  pn: 'peanut',
  choc: 'chocolate',
  stl: 'steel',
  swt: 'sweet',
  rsh: 'red',
  tom: 'tomato',
  tms: 'tomatoes',
  scs: 'sauce',
  sce: 'sauce',
  vgr: 'vinegar',
  chve: 'cheese',
  pch: 'peach',
  grps: 'grapes',
  strw: 'strawberry',
  blck: 'black',
  bttr: 'butter',
  bttrfly: 'butterfly',
  rce: 'rice',
  flvr: 'flavour',
  slcl: 'slice',
  srvd: 'served',
  reg: 'regular',
  sml: 'small',
  med: 'medium',
  lg: 'large',
  exlrg: 'extra large',
  ognc: 'organic',
  grn: 'green',
  ckn: 'cooking',
  pb: 'peanut butter',
  sf: 'sugar free',
  lch: 'leach',
  smk: 'smoked',
  rf: 'refrigerated',
  pas: 'passata',
  fzn: 'frozen',
  brn: 'brown',
  wht: 'white',
  gldn: 'golden',
  crnch: 'crunch',
  sknls: 'skinless',
  sknl: 'skinless',
  sl: 'slice',
  pp: '',
  'p/p': '',
  pdm: '',
  'l/sundried': 'sundried',
  dbl: 'double',
  bttrl: 'butter',
  bbq: 'barbecue',
  chry: 'cherry',
  grpe: 'grape',
  swch: 'sandwich',
  stk: 'steak',
  crmchse: 'cream cheese',
  yog: 'yoghurt',
  yogt: 'yoghurt',
  drkd: 'dark',
  chocchips: 'chocolate',
  chilli: 'chili',
  ckd: 'cooked',
  's/r': 'self raising',
  sr: 'self raising',
  'a/f': 'air fryer',
  'r/on': 'roll on',
  shrdd: 'shredded',
  lrg: 'large',
  xlg: 'extra large',
  sss: 'sausages',
  lwr: 'lower',
  'n&g': 'no garlic',
  krnls: 'kernels',
  inst: 'instant',
  powd: 'powder',
  spt: 'sport',
  cntr: 'container',
  pmse: 'parmesan',
  prmesan: 'parmesan',
  vg: 'vegetarian',
  'b/fast': 'breakfast',
  bfast: 'breakfast',
  'm/l': 'low lactose',
  srt: 'short',
  'c/j': 'cranberry juice',
  bgls: 'bagels',
  msrms: 'mushrooms',
  gsps: 'grapes',
  rd: 'red',
  bl: 'blue',
  'p/towel': 'paper towel',
  'f/b': 'fibre',
  'v/egg': 'vegetable',
  toffe: 'toffee',
  'd/g': 'freeze dried',
  'm/f': 'multipack',
  wght: 'weight',
  'w/s': 'white sugar',
  hms: 'honey',
  kttl: 'kettle',
  ognc: 'organic',
  cbd: 'cubed',
  grd: 'ground',
  hndl: 'handful',
  'h/i': 'herbs and',
  cosmc: 'cosmic',
  bttr: 'butter',
};

const BRAND_ALIASES = {
  'd orsogna': 'dorsogna',
  "d'orsogna": 'dorsogna',
  dorsogna: 'dorsogna',
  ww: 'woolworths',
  wow: 'woolworths',
  woolworths: 'woolworths',
  'woolwrths': 'woolworths',
  'mr chen': 'mr chen',
  "mr chen's": 'mr chen',
  leggos: 'leggos',
  "leggo's": 'leggos',
  'dorsogna': 'dorsogna',
  'la molisana': 'lamolisana',
  lamolisana: 'lamolisana',
  'della rosa': 'dellarosa',
  'st dalfour': 'stdalfour',
  'free from': 'woolworths',
  'free from lactose': 'woolworths',
  'free range': 'free range',
  'la ice': 'la ice',
};

const STOPWORDS = new Set([
  'the', 'and', 'with', 'for', 'of', 'a', 'an', 'to', 'in', 'on', 'at',
  'flavour', 'flavours', 'style', 'each', 'pack', 'pk', 'everyday', 'fresh',
  'new', 'pdm', 'p/p', 'pp', 'type', 'plus', 'value', 'bottle', 'pouch',
]);

// Pack size normalization: returns {grams, ml, packCount, sizeLabel} or null
export function extractSize(name) {
  let m = name.match(PACK_RE); // e.g. 24x70ml, 12x250ml
  if (m) {
    const n = parseInt(m[1]);
    const per = parseFloat(m[2]);
    const unit = m[3].toLowerCase();
    if (unit === 'g') return { grams: n * per, sizeLabel: `${n}x${per}g` };
    if (unit === 'kg') return { grams: n * per * 1000, sizeLabel: `${n}x${per}kg` };
    if (unit === 'ml') return { ml: n * per, sizeLabel: `${n}x${per}ml` };
    if (unit === 'l') return { ml: n * per * 1000, sizeLabel: `${n}x${per}l` };
  }
  m = name.match(SIZE_RE);
  if (m) {
    const v = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === 'g') return { grams: v, sizeLabel: `${v}g` };
    if (unit === 'kg') return { grams: v * 1000, sizeLabel: `${v}kg` };
    if (unit === 'ml') return { ml: v, sizeLabel: `${v}ml` };
    if (unit === 'l') return { ml: v * 1000, sizeLabel: `${v}l` };
  }
  m = name.match(QTY_RE);
  if (m) {
    return { packCount: parseInt(m[1]), sizeLabel: `${m[1]}pk` };
  }
  return null;
}

// Returns first token(s) as a normalized brand key
export function extractBrand(name) {
  const lower = name.toLowerCase().replace(/[^a-z0-9\s'/-]/g, ' ');
  let tokens = lower.split(/\s+/).filter(Boolean);
  let candidate = tokens.slice(0, 2).join(' ');
  if (BRAND_ALIASES[candidate]) return BRAND_ALIASES[candidate];
  let first = tokens[0] || null;
  if (first && ABBREV[first] !== undefined) return ABBREV[first] || first;
  return first;
}

// Split glued words like "PastaMacaroni" -> "Pasta Macaroni", "DooperCosmc" -> "Dooper Cosmc"
function splitGlued(name) {
  // insert space between a lowercase letter/digit followed by an uppercase letter
  let s = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  // also split between two uppercase letters where the second starts a new word:
  // e.g. "RSPCA Chicken" -> keep; "ChickadeesChicken" -> "Chickadees Chicken"
  s = s.replace(/([a-z])([A-Z][a-z])/g, '$1 $2');
  return s;
}

// Normalize a product name to a comparable token sequence (sizes removed).
export function normalizeName(rawName) {
  let name = splitGlued(rawName).toLowerCase();
  name = name.replace(/\b\d+(?:\.\d+)?\s*(kg|g|ml|l)\b/g, ' ');
  name = name.replace(/\b\d+\s*x\s*\d+(?:\.\d+)?\s*(kg|g|ml|l)\b/g, ' ');
  name = name.replace(/\b\d+\s*(pk|pack|ct|s)\b/g, ' ');
  name = name.replace(/[^a-z0-9\s/\-]/g, ' ');
  const tokens = name.split(/[\s/\-]+/).filter((t) => t.length > 0);
  const out = [];
  for (let t of tokens) {
    const key = t.replace(/\./g, '');
    if (ABBREV[key] !== undefined) {
      if (ABBREV[key]) out.push(...ABBREV[key].split(' '));
    } else if (!STOPWORDS.has(key)) {
      out.push(key);
    }
  }
  return out.join(' ');
}

// Word-level Jaccard similarity between two normalized token strings
export function jaccard(a, b) {
  const sa = new Set(a.split(' ').filter(Boolean));
  const sb = new Set(b.split(' ').filter(Boolean));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

// Composite name score: Jaccard on word sets
export function similarity(a, b) {
  return jaccard(a, b);
}
