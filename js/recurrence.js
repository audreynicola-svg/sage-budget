// Recurring schedules for paychecks, bills, transfers, savings contributions and debt payments.
// spec = { freq, anchor, interval, days:[d1,d2], dates:[], start, end, weekendAdjust }
//  - anchor: a known (usually the next) occurrence date
//  - occurrences are keyed by their NOMINAL date ("occ"); weekend adjustment can move the actual date.
import { addDays, diffDays, makeDate, parts, monthIndex, dow, fmt } from './dates.js';

export const FREQS = {
  once: 'One time',
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  semimonthly: 'Twice a month',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Yearly',
  everyNDays: 'Every N days',
  everyNWeeks: 'Every N weeks',
  everyNMonths: 'Every N months',
  irregular: 'Irregular (list of dates)',
};
export const INCOME_FREQS = ['weekly', 'biweekly', 'semimonthly', 'monthly', 'irregular', 'once', 'everyNDays', 'everyNWeeks', 'everyNMonths'];
export const BILL_FREQS = ['monthly', 'weekly', 'biweekly', 'semimonthly', 'quarterly', 'annual', 'once', 'everyNDays', 'everyNWeeks', 'everyNMonths', 'irregular'];

export function stepOf(spec) {
  const n = Math.max(1, parseInt(spec.interval, 10) || 1);
  switch (spec.freq) {
    case 'weekly': return { days: 7 };
    case 'biweekly': return { days: 14 };
    case 'everyNDays': return { days: n };
    case 'everyNWeeks': return { days: 7 * n };
    case 'monthly': return { months: 1 };
    case 'quarterly': return { months: 3 };
    case 'annual': return { months: 12 };
    case 'everyNMonths': return { months: n };
    default: return null;
  }
}

export function adjustWeekend(iso, mode) {
  if (!mode || mode === 'none') return iso;
  const w = dow(iso);
  if (w !== 0 && w !== 6) return iso;
  if (mode === 'before') return addDays(iso, w === 6 ? -1 : -2);
  if (mode === 'after') return addDays(iso, w === 6 ? 2 : 1);
  if (mode === 'nearest') return addDays(iso, w === 6 ? -1 : 1);
  return iso;
}

function semiDays(spec) {
  if (Array.isArray(spec.days) && spec.days.length === 2) return spec.days.map((d) => parseInt(d, 10)).filter((d) => d >= 1 && d <= 31);
  const d = parts(spec.anchor).d;
  return d <= 15 ? [d, Math.min(d + 15, 31)] : [d - 15, d];
}

// Nominal dates within [from, to], ignoring start/end bounds.
function nominal(spec, from, to) {
  const out = [];
  const anchor = spec.anchor;
  if (spec.freq === 'once') return anchor >= from && anchor <= to ? [anchor] : [];
  if (spec.freq === 'irregular') {
    for (const d of [anchor, ...(spec.dates || [])]) if (d && d >= from && d <= to) out.push(d);
    return [...new Set(out)].sort();
  }
  if (spec.freq === 'semimonthly') {
    const days = semiDays(spec);
    for (let mi = monthIndex(from) - 1; mi <= monthIndex(to) + 1; mi++) {
      const y = Math.floor(mi / 12), m = (mi % 12) + 1;
      for (const d of days) { const iso = makeDate(y, m, d); if (iso >= from && iso <= to) out.push(iso); }
    }
    return [...new Set(out)].sort();
  }
  const st = stepOf(spec);
  if (!st) return out;
  if (st.days) {
    let k = Math.ceil(diffDays(anchor, from) / st.days);
    for (let d = addDays(anchor, k * st.days); d <= to; k++, d = addDays(anchor, k * st.days)) if (d >= from) out.push(d);
    return out;
  }
  // Month-based: keep the intended day (31st → Feb 28/29 → Mar 31). Leap-day anchors fall back to Feb 28.
  const day = parseInt(spec.day, 10) || parts(anchor).d;
  const { y, m } = parts(anchor);
  let k = Math.floor((monthIndex(from) - monthIndex(anchor)) / st.months) - 1;
  for (let guard = 0; guard < 5000; k++, guard++) {
    const d = makeDate(y, m + k * st.months, day);
    if (d > to) break;
    if (d >= from) out.push(d);
  }
  return out;
}

/** Occurrences whose actual (adjusted) date falls within [from, to]. Returns [{occ, date}] sorted by date. */
export function occurrences(spec, from, to) {
  if (!spec || !spec.anchor || !from || !to || from > to) return [];
  const single = spec.freq === 'once' || spec.freq === 'irregular';
  const lower = spec.start || (single ? null : spec.anchor);
  const res = [];
  for (const occ of nominal(spec, addDays(from, -3), addDays(to, 3))) {
    if (lower && occ < lower) continue;
    if (spec.end && occ > spec.end) continue;
    const date = adjustWeekend(occ, spec.weekendAdjust);
    if (date >= from && date <= to) res.push({ occ, date });
  }
  return res.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function nextOccurrence(spec, from) {
  return occurrences(spec, from, addDays(from, 800))[0] || null;
}

/** Approximate occurrences per year — used for monthly normalization. */
export function perYear(spec) {
  const n = Math.max(1, parseInt(spec.interval, 10) || 1);
  switch (spec.freq) {
    case 'weekly': return 52;
    case 'biweekly': return 26;
    case 'semimonthly': return 24;
    case 'monthly': return 12;
    case 'quarterly': return 4;
    case 'annual': return 1;
    case 'everyNDays': return 365.25 / n;
    case 'everyNWeeks': return 52.18 / n;
    case 'everyNMonths': return 12 / n;
    default: return 0;
  }
}
export const monthlyEquivalent = (amount, spec) => Math.round((amount * perYear(spec)) / 12);

export function describe(spec) {
  if (!spec || !spec.anchor) return '';
  const n = parseInt(spec.interval, 10) || 1;
  switch (spec.freq) {
    case 'once': return `Once on ${fmt(spec.anchor)}`;
    case 'irregular': return `${1 + (spec.dates || []).length} scheduled date(s)`;
    case 'semimonthly': return `Twice a month (${semiDays(spec).map((d) => (d >= 31 ? 'last day' : ordinal(d))).join(' & ')})`;
    case 'monthly': return `Monthly on the ${ordinal(parseInt(spec.day, 10) || parts(spec.anchor).d)}`;
    case 'quarterly': return `Quarterly from ${fmt(spec.anchor)}`;
    case 'annual': return `Yearly on ${fmt(spec.anchor)}`;
    case 'everyNDays': return `Every ${n} days`;
    case 'everyNWeeks': return `Every ${n} weeks`;
    case 'everyNMonths': return `Every ${n} months`;
    default: return FREQS[spec.freq] || spec.freq;
  }
}
export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
