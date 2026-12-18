import { state } from '../store.js';
import { fmt } from '../money.js';
import { today, monthKey, addMonthKey, fmtMonth, startOfWeek, addDays, endOfMonth, fmtFull, fmt as fmtD, WEEKDAYS } from '../dates.js';
import * as L from '../ledger.js';
import { project } from '../projection.js';
import { TX_TYPES } from '../model.js';
import { esc, icon, openSheet, statusBadge, selectIn, accountPairs } from '../ui.js';
import { openTxForm, openOccurrenceSheet } from '../forms.js';
import { setParams, editSeries } from '../app.js';

const LABELS = { income: 'Payday / income', bill: 'Bill due', paid: 'Paid', overdue: 'Overdue', transfer: 'Transfer', savings: 'Savings', debt: 'Debt payment', expense: 'Spending' };

function occColor(o) {
  if (o.kind === 'income') return 'income';
  if (o.status === 'paid') return 'paid';
  if (o.status === 'overdue') return 'overdue';
  if (o.kind === 'goal') return 'savings';
  if (o.kind === 'debt' || o.item.debtId) return 'debt';
  if (o.kind === 'transfer') return 'transfer';
  return 'bill';
}
function txColor(t) {
  return { expense: 'expense', refund: 'expense', income: 'income', transfer: 'transfer', savings: 'savings', debtPayment: 'debt', adjustment: 'expense' }[t.type];
}

/** End-of-day balance (actual for past/today, projected for future). which = 'avail' | accountId */
function balanceSeries(from, to, which) {
  const T = today();
  const out = new Map();
  const accs = L.activeAccounts(state);
  const pick = (bal) => (which === 'avail' ? accs.filter((a) => a.type !== 'credit' && a.includeInAvailable).reduce((t, a) => t + (bal[a.id] || 0), 0) : bal[which] || 0);
  for (let d = from; d <= to && d < T; d = addDays(d, 1)) out.set(d, pick(L.accountBalances(state, d)));
  if (to >= T) {
    const p = project(state, { from: T, to });
    for (const day of p.days) if (day.date >= from) out.set(day.date, pick(day.balances));
  }
  return out;
}

function dayDetail(date) {
  const T = today();
  const occs = L.agenda(state, date, date);
  const txs = state.transactions.filter((t) => t.date === date);
  let balances, label;
  if (date < T) { balances = L.accountBalances(state, date); label = 'Actual end-of-day balances'; }
  else { const p = project(state, { from: T, to: date }); balances = p.days[p.days.length - 1].balances; label = date === T ? 'Projected end of today' : 'Projected balances'; }
  const C = state.settings.calendarColors;
  return `<div class="muted small" style="margin-top:-6px">${date > T ? '<span class="badge info">Projected</span>' : date === T ? '<span class="badge accent">Today</span>' : ''}</div>
    <div class="section-title">Scheduled</div>
    ${occs.length ? `<div class="list">${occs.map((o) => `<div class="li" data-act="occ" data-key="${o.key}"><i class="dot" style="background:${C[occColor(o)]}"></i>
      <div class="grow"><div class="t">${esc(o.name)}</div><div class="s">${esc(L.accountName(state, o.item.accountId))}${o.item.toAccountId ? ' → ' + esc(L.accountName(state, o.item.toAccountId)) : ''}</div></div>
      <div class="right"><div class="amt">${o.kind === 'income' ? '+' : ''}${fmt(o.amount)}</div>${statusBadge(o.status)}</div></div>`).join('')}</div>` : '<p class="muted small">Nothing scheduled.</p>'}
    <div class="section-title">Transactions</div>
    ${txs.length ? `<div class="list">${txs.map((t) => `<div class="li" data-act="tx" data-id="${t.id}"><i class="dot" style="background:${C[txColor(t)]}"></i>
      <div class="grow"><div class="t ellipsis">${esc(t.merchant || TX_TYPES[t.type])}</div><div class="s">${TX_TYPES[t.type]} · ${esc(L.accountName(state, t.accountId))}${t.toAccountId ? ' → ' + esc(L.accountName(state, t.toAccountId)) : ''}</div></div>
      <div class="amt ${t.type === 'income' || t.type === 'refund' ? 'pos' : ''}">${t.type === 'income' || t.type === 'refund' ? '+' : ''}${fmt(t.amount)}</div></div>`).join('')}</div>` : '<p class="muted small">No transactions.</p>'}
    <button class="btn block mt8" data-act="addTx">${icon('plus')} Add transaction on this date</button>
    <div class="section-title">${label}</div>
    <div class="kv">${L.activeAccounts(state).map((a) => `<span>${esc(a.name)}</span><span class="${balances[a.id] < (a.type === 'credit' ? -Infinity : a.minCushion || 0) ? 'neg' : ''}">${a.type === 'credit' ? fmt(-balances[a.id]) + ' owed' : fmt(balances[a.id])}</span>`).join('')}</div>`;
}

export function openDay(date) {
  openSheet({
    title: fmtFull(date), render: () => dayDetail(date),
    actions: {
      occ: (el) => openOccurrenceSheet(el.dataset.key, { onEditSeries: editSeries }),
      tx: (el) => openTxForm({ tx: state.transactions.find((t) => t.id === el.dataset.id) }),
      addTx: () => openTxForm({ preset: { date } }),
    },
  });
}

export default {
  title: 'Calendar',
  head: () => `<button class="btn sm" data-act="today">Today</button>`,
  render(p) {
    const T = today();
    const mk = p.m || monthKey(T);
    const which = p.acc || 'avail';
    const ws = state.settings.weekStartDay || 0;
    const first = mk + '-01';
    const gridStart = startOfWeek(first, ws);
    const gridEnd = addDays(startOfWeek(endOfMonth(first), ws), 6);
    const occs = L.agenda(state, gridStart, gridEnd);
    const byDay = new Map();
    const addDot = (d, c) => { if (!byDay.has(d)) byDay.set(d, new Set()); byDay.get(d).add(c); };
    for (const o of occs) addDot(o.date, occColor(o));
    for (const t of state.transactions) if (t.date >= gridStart && t.date <= gridEnd && !t.link) addDot(t.date, txColor(t));
    const bal = balanceSeries(gridStart, gridEnd, which);
    const C = state.settings.calendarColors;
    const sel = p.sel;
    let cells = '';
    for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) {
      const dots = [...(byDay.get(d) || [])];
      const b = bal.get(d);
      cells += `<div class="d ${d.slice(0, 7) !== mk ? 'out' : ''} ${d === T ? 'today' : ''} ${d === sel ? 'sel' : ''}" data-act="day" data-d="${d}" role="button" aria-label="${fmtFull(d)}">
        <span class="n">${+d.slice(8)}</span><span class="dots">${dots.slice(0, 6).map((c) => `<i style="background:${C[c]}"></i>`).join('')}</span>
        ${b !== undefined ? `<span class="rb ${b < 0 ? 'neg' : ''}">${fmt(b, { compact: Math.abs(b) >= 100000, noCents: true })}</span>` : ''}</div>`;
    }
    const monthOccs = occs.filter((o) => o.date.slice(0, 7) === mk);
    const inc = monthOccs.filter((o) => o.kind === 'income' && o.status !== 'skipped').reduce((t, o) => t + (o.status === 'received' ? o.paid : o.amount), 0);
    const out = monthOccs.filter((o) => o.kind !== 'income' && o.status !== 'skipped').reduce((t, o) => t + o.amount, 0);
    return `<div class="card">
      <div class="cal-head"><button class="icon-btn" data-act="prev" aria-label="Previous month">${icon('left')}</button><h2>${fmtMonth(mk)}</h2><button class="icon-btn" data-act="next" aria-label="Next month">${icon('right')}</button></div>
      <div class="row mb8"><span class="small muted">Running balance:</span><div class="grow">${selectIn('acc', [['avail', 'Total available'], ...accountPairs(state)], which, 'data-change="acc" style="min-height:38px;padding:6px 34px 6px 10px;font-size:14px"')}</div></div>
      <div class="cal">${Array.from({ length: 7 }, (_, i) => `<div class="dow">${WEEKDAYS[(ws + i) % 7].slice(0, 2)}</div>`).join('')}${cells}</div>
      <div class="legend">${Object.entries(LABELS).map(([k, l]) => `<span><i class="dot" style="background:${C[k]}"></i>${l}</span>`).join('')}</div>
      <p class="tiny muted mt8">Past days show actual end-of-day balances; today and future days are projections. Tap any day for details.</p></div>
      <div class="card"><div class="card-h"><h2>${fmtMonth(mk)} schedule</h2></div>
        <div class="grid2"><div class="stat"><div class="lbl">Scheduled income</div><div class="val pos money">${fmt(inc)}</div></div><div class="stat"><div class="lbl">Scheduled outflows</div><div class="val money">${fmt(out)}</div></div></div>
        <div class="list mt8">${monthOccs.map((o) => `<div class="li" data-act="occ" data-key="${o.key}"><i class="dot" style="background:${C[occColor(o)]}"></i><div class="grow"><div class="t ellipsis">${esc(o.name)}</div><div class="s">${fmtD(o.date, { weekday: 'short', month: 'short', day: 'numeric' })}</div></div><div class="right"><div class="amt">${fmt(o.amount)}</div>${statusBadge(o.status)}</div></div>`).join('') || '<p class="muted small">Nothing scheduled this month.</p>'}</div></div>`;
  },
  actions: {
    prev: (el, ev, p) => setParams({ m: addMonthKey(p.m || monthKey(today()), -1), sel: '' }),
    next: (el, ev, p) => setParams({ m: addMonthKey(p.m || monthKey(today()), 1), sel: '' }),
    today: () => setParams({ m: monthKey(today()), sel: today() }),
    day: (el) => { setParams({ sel: el.dataset.d }); openDay(el.dataset.d); },
  },
  change: { acc: (el) => setParams({ acc: el.value }) },
};
