// All money is stored and calculated as INTEGER CENTS to avoid floating-point errors.

/** Parse user text ("$1,234.56", "-12", "(4.50)", "12.345") into integer cents. Returns NaN when invalid. */
export function parseMoney(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return NaN;
    return parseMoney(String(input));
  }
  if (input == null) return NaN;
  let s = String(input).trim();
  if (!s) return NaN;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
  s = s.replace(/[$,\s]/g, '').replace(/^USD/i, '').replace('−', '-');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('$')) s = s.slice(1);
  if (/e/i.test(s)) { // scientific notation from a number
    const n = Number(s);
    if (!Number.isFinite(n)) return NaN;
    s = n.toFixed(3);
  }
  if (!/^\d*(\.\d*)?$/.test(s) || s === '' || s === '.') return NaN;
  const [whole, frac = ''] = s.split('.');
  let cents = parseInt(whole || '0', 10) * 100 + parseInt((frac + '00').slice(0, 2), 10);
  if (frac.length > 2 && parseInt(frac[2], 10) >= 5) cents += 1; // round half up
  if (!Number.isSafeInteger(cents)) return NaN;
  return neg ? -cents : cents;
}

/** Cents → plain decimal string for inputs and CSV ("1234.56"). */
export function toInput(cents) {
  if (cents == null || Number.isNaN(cents)) return '';
  const neg = cents < 0;
  const a = Math.abs(Math.round(cents));
  return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

const cache = new Map();
function formatter(showCents, compact) {
  const key = `${showCents}|${compact}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat('en-US', {
      style: 'currency', currency: 'USD',
      minimumFractionDigits: compact ? 0 : showCents ? 2 : 0,
      maximumFractionDigits: compact ? 1 : showCents ? 2 : 0,
      notation: compact ? 'compact' : 'standard',
    });
    cache.set(key, f);
  }
  return f;
}

/** Cents → "$1,234.56". Options: sign (show +), noCents, compact. */
export function fmt(cents, { sign = false, noCents = false, compact = false } = {}) {
  if (cents == null || Number.isNaN(cents)) return '—';
  const s = formatter(!noCents, compact).format(Math.abs(cents) / 100);
  if (cents < 0) return '−' + s;
  return (sign && cents > 0 ? '+' : '') + s;
}

export const sum = (arr, f = (x) => x) => arr.reduce((t, x) => t + (f(x) || 0), 0);

/** Multiply cents by a rate and round to the nearest cent. */
export const mul = (cents, rate) => Math.round(cents * rate);

/** Split cents into n parts that add back up exactly. */
export function split(cents, n) {
  if (n <= 0) return [];
  const base = Math.trunc(cents / n);
  const out = new Array(n).fill(base);
  let rem = cents - base * n;
  for (let i = 0; rem !== 0; i++, rem -= Math.sign(rem)) out[i % n] += Math.sign(rem);
  return out;
}

export const pct = (part, whole) => (whole ? (part / whole) * 100 : 0);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
