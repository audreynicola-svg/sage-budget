// Spending analytics. Only expenses (minus refunds) count as spending — transfers, savings
// contributions, debt payments and balance adjustments are never counted as spending.
import { addDays, diffDays, startOfWeek, startOfMonth, endOfMonth, monthKey, addMonthKey, monthRange, startOfYear, today, fmt, fmtMonth, parts } from './dates.js';
import { sum } from './money.js';
import { spendAmount, isSpendingType, categoryById, accountById, rangeActuals, memo } from './ledger.js';

export const PERIODS = {
  week: 'This week', month: 'This month', lastMonth: 'Last month', last3: 'Last 3 months', last6: 'Last 6 months', ytd: 'Year to date',
  last12: 'Last 12 months', lastYear: 'Last year', all: 'All time', custom: 'Custom range',
};

export function periodRange(state, preset, custom = {}) {
  const T = today();
  switch (preset) {
    case 'week': { const s = startOfWeek(T, state.settings.weekStartDay || 0); return [s, addDays(s, 6)]; }
    case 'month': return monthRange(monthKey(T));
    case 'lastMonth': return monthRange(addMonthKey(monthKey(T), -1));
    case 'last3': return [startOfMonth(addMonthKey(monthKey(T), -2) + '-01'), endOfMonth(T)];
    case 'last6': return [addMonthKey(monthKey(T), -5) + '-01', endOfMonth(T)];
    case 'ytd': return [startOfYear(T), T];
    case 'last12': return [addMonthKey(monthKey(T), -11) + '-01', endOfMonth(T)];
    case 'lastYear': { const y = parts(T).y - 1; return [`${y}-01-01`, `${y}-12-31`]; }
    case 'all': {
      const ds = state.transactions.map((t) => t.date).sort();
      return [ds[0] || T, ds[ds.length - 1] > T ? ds[ds.length - 1] : T];
    }
    case 'custom': return [custom.from || T, custom.to || T];
    default: return monthRange(monthKey(T));
  }
}

export function spendingTx(state, from, to, f = {}) {
  return state.transactions.filter((t) => isSpendingType(t.type) && t.date >= from && t.date <= to
    && (!f.categoryId || (f.categoryId === '_none' ? !t.categoryId : t.categoryId === f.categoryId))
    && (!f.subcategoryId || t.subcategoryId === f.subcategoryId)
    && (!f.accountId || t.accountId === f.accountId));
}

export function byCategory(state, from, to) {
  return memo(state, `bycat:${from}:${to}`, () => {
    const m = new Map();
    for (const t of spendingTx(state, from, to)) {
      const k = t.categoryId || '_none';
      const e = m.get(k) || { amount: 0, count: 0 };
      e.amount += spendAmount(t); e.count++;
      m.set(k, e);
    }
    const total = sum([...m.values()], (e) => e.amount);
    return [...m.entries()].map(([id, e]) => {
      const c = categoryById(state, id);
      return { id, name: c?.name || 'Uncategorized', color: c?.color || '#9a9a94', amount: e.amount, count: e.count, pct: total > 0 ? (e.amount / total) * 100 : 0, limit: c?.monthlyLimit ?? null };
    }).sort((a, b) => b.amount - a.amount);
  });
}

export function bySubcategory(state, from, to, categoryId) {
  const m = new Map();
  for (const t of spendingTx(state, from, to, { categoryId })) {
    const k = t.subcategoryId || '_none';
    m.set(k, (m.get(k) || 0) + spendAmount(t));
  }
  return [...m.entries()].map(([id, amount]) => ({ id, name: id === '_none' ? 'No subcategory' : categoryById(state, id)?.name || 'Unknown', color: categoryById(state, id)?.color || '#b7b7a4', amount }))
    .sort((a, b) => b.amount - a.amount);
}

export function byAccount(state, from, to) {
  const m = new Map();
  for (const t of spendingTx(state, from, to)) m.set(t.accountId, (m.get(t.accountId) || 0) + spendAmount(t));
  return [...m.entries()].map(([id, amount]) => ({ id, name: accountById(state, id)?.name || 'Unknown', color: accountById(state, id)?.color || '#8e9aaf', amount })).sort((a, b) => b.amount - a.amount);
}

/** Spending per day/week/month bucket within the range (empty buckets included). */
export function series(state, from, to, gran = 'auto', f = {}) {
  const days = diffDays(from, to) + 1;
  if (gran === 'auto') gran = days <= 45 ? 'day' : days <= 190 ? 'week' : 'month';
  const keyOf = (d) => (gran === 'day' ? d : gran === 'week' ? startOfWeek(d, state.settings.weekStartDay || 0) : monthKey(d));
  const buckets = new Map();
  if (gran === 'month') for (let k = monthKey(from); k <= monthKey(to); k = addMonthKey(k, 1)) buckets.set(k, 0);
  else for (let d = keyOf(from); d <= to; d = addDays(d, gran === 'day' ? 1 : 7)) buckets.set(d, 0);
  for (const t of spendingTx(state, from, to, f)) { const k = keyOf(t.date); buckets.set(k, (buckets.get(k) || 0) + spendAmount(t)); }
  return { gran, points: [...buckets.entries()].map(([key, amount]) => ({ key, amount, label: gran === 'month' ? fmt(key + '-01', { month: 'short' }) : fmt(key, { month: 'numeric', day: 'numeric' }) })) };
}

export function monthlyTrend(state, months = 12, endKey = monthKey(today())) {
  const out = [];
  for (let k = addMonthKey(endKey, -(months - 1)); k <= endKey; k = addMonthKey(k, 1)) {
    const a = rangeActuals(state, ...monthRange(k));
    out.push({ key: k, label: fmt(k + '-01', { month: 'short' }), spending: a.spending, income: a.income, savings: a.savings, debt: a.debtPayments });
  }
  return out;
}

export function summary(state, from, to) {
  const a = rangeActuals(state, from, to);
  const days = Math.max(1, diffDays(from, minDay(to, today())) + 1);
  return {
    total: a.spending, income: a.income, savings: a.savings, debt: a.debtPayments,
    perDay: Math.round(a.spending / days), perWeek: Math.round((a.spending / days) * 7), perMonth: Math.round((a.spending / days) * 30.4375),
    pctOfIncome: a.income > 0 ? (a.spending / a.income) * 100 : null, days,
  };
}
const minDay = (a, b) => (a < b ? a : b);

/** Budgeted vs actual for categories that have limits (monthly limits and weekly lines, scaled to the range). */
export function budgetVsActual(state, from, to) {
  const days = diffDays(from, to) + 1;
  const spent = new Map(byCategory(state, from, to).map((c) => [c.id, c.amount]));
  const weekly = new Map((state.settings.weekly?.lines || []).map((l) => [l.categoryId, l.amount]));
  const out = [];
  for (const c of state.categories.filter((x) => !x.parentId && !x.archived)) {
    let budget = null, basis = '';
    if (c.monthlyLimit) { budget = Math.round((c.monthlyLimit * days) / 30.4375); basis = 'monthly limit'; }
    else if (weekly.has(c.id)) { budget = Math.round((weekly.get(c.id) * days) / 7); basis = 'weekly budget'; }
    if (budget === null) continue;
    const actual = spent.get(c.id) || 0;
    out.push({ id: c.id, name: c.name, color: c.color, budget, actual, diff: budget - actual, pct: budget > 0 ? (actual / budget) * 100 : 0, basis });
  }
  return out.sort((a, b) => b.pct - a.pct);
}

export function compareMonths(state, keyA, keyB) {
  const a = new Map(byCategory(state, ...monthRange(keyA)).map((c) => [c.id, c]));
  const b = new Map(byCategory(state, ...monthRange(keyB)).map((c) => [c.id, c]));
  const ids = new Set([...a.keys(), ...b.keys()]);
  return [...ids].map((id) => {
    const x = a.get(id), y = b.get(id);
    const c = categoryById(state, id);
    return { id, name: c?.name || 'Uncategorized', color: c?.color || '#9a9a94', a: x?.amount || 0, b: y?.amount || 0, diff: (y?.amount || 0) - (x?.amount || 0) };
  }).sort((p, q) => Math.max(q.a, q.b) - Math.max(p.a, p.b));
}

export function annualTotals(state) {
  const m = new Map();
  for (const t of state.transactions) if (isSpendingType(t.type)) { const y = t.date.slice(0, 4); m.set(y, (m.get(y) || 0) + spendAmount(t)); }
  return [...m.entries()].sort().map(([year, amount]) => ({ year, amount }));
}
export { fmtMonth };
