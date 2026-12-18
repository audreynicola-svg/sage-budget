// Timezone-safe calendar dates as "YYYY-MM-DD" strings. All math is done in UTC so
// daylight-saving changes never shift a date.

let fixedToday = null;
export function setToday(iso) { fixedToday = iso; }
export const pad = (n) => String(n).padStart(2, '0');

export function today() {
  if (fixedToday) return fixedToday;
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parse(iso) {
  return new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
}
export function toISO(dt) {
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
export function isISO(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(parse(s)) === s;
}
export function addDays(iso, n) {
  const d = parse(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return toISO(d);
}
/** Number of days from a to b (b − a). */
export function diffDays(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
export const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export function daysInMonth(y, m) { return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }
export function parts(iso) { return { y: +iso.slice(0, 4), m: +iso.slice(5, 7), d: +iso.slice(8, 10) }; }

/** Build a date; month may overflow (13 → next January); day is clamped to the month length. */
export function makeDate(y, m, d) {
  const mi = y * 12 + (m - 1);
  const yy = Math.floor(mi / 12);
  const mm = mi - yy * 12 + 1;
  const dd = Math.min(Math.max(1, d), daysInMonth(yy, mm));
  return `${yy}-${pad(mm)}-${pad(dd)}`;
}
export function monthIndex(iso) { const { y, m } = parts(iso); return y * 12 + m - 1; }
export function addMonths(iso, n, day) { const { y, m, d } = parts(iso); return makeDate(y, m + n, day ?? d); }
export function dow(iso) { return parse(iso).getUTCDay(); }
export function startOfWeek(iso, weekStart = 0) { return addDays(iso, -((dow(iso) - weekStart + 7) % 7)); }
export function startOfMonth(iso) { return iso.slice(0, 8) + '01'; }
export function endOfMonth(iso) { const { y, m } = parts(iso); return makeDate(y, m, 31); }
export function monthKey(iso) { return iso.slice(0, 7); }
export function addMonthKey(key, n) { return makeDate(+key.slice(0, 4), +key.slice(5, 7) + n, 1).slice(0, 7); }
export function monthRange(key) { const s = key + '-01'; return [s, endOfMonth(s)]; }
export function startOfYear(iso) { return iso.slice(0, 4) + '-01-01'; }
export const minDate = (a, b) => (a < b ? a : b);
export const maxDate = (a, b) => (a > b ? a : b);

export function fmt(iso, opts = { month: 'short', day: 'numeric' }) {
  if (!iso) return '';
  return parse(iso).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
}
export const fmtFull = (iso) => fmt(iso, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
export const fmtShortYear = (iso) => fmt(iso, { month: 'short', day: 'numeric', year: 'numeric' });
export const fmtMonth = (key) => fmt(key + '-01', { month: 'long', year: 'numeric' });
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function relDay(iso, ref = today()) {
  const n = diffDays(ref, iso);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return `In ${n} days`;
  if (n < -1 && n > -31) return `${-n} days ago`;
  return fmt(iso);
}
