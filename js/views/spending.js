import { state, commit } from '../store.js';
import { fmt, parseMoney, toInput, sum } from '../money.js';
import { today, fmt as fmtD, monthKey, addMonthKey, fmtMonth, isISO } from '../dates.js';
import { uid, TX_TYPES, PALETTE } from '../model.js';
import * as L from '../ledger.js';
import * as A from '../analytics.js';
import { donut, bars, lines, chartBox } from '../charts.js';
import { esc, icon, progress, openSheet, confirmDialog, toast, field, moneyIn, textIn, dateIn, selectIn, options, accountPairs, categoryPairs, subcategoryPairs, needMoney, optMoney, toggle, empty, $ } from '../ui.js';
import { openTxForm, deleteTx } from '../forms.js';
import { setParams } from '../app.js';

const COLS = [['date', 'Date'], ['merchant', 'Description'], ['amount', 'Amount'], ['categoryId', 'Category'], ['subcategoryId', 'Subcategory'], ['accountId', 'Account'], ['type', 'Type'], ['notes', 'Notes']];

// ======================= Tracker =======================
function filtered(p) {
  const q = (p.q || '').toLowerCase().trim();
  const [from, to] = p.per && p.per !== 'all' ? A.periodRange(state, p.per, { from: p.from, to: p.to }) : [null, null];
  const min = optMoney(p.min), max = optMoney(p.max);
  let rows = state.transactions.filter((t) => {
    if (p.type === 'spend' && !L.isSpendingType(t.type)) return false;
    if (p.type && p.type !== 'spend' && t.type !== p.type) return false;
    if (p.cat && (p.cat === '_none' ? t.categoryId : t.categoryId !== p.cat)) return false;
    if (p.acc && t.accountId !== p.acc && t.toAccountId !== p.acc) return false;
    if (from && (t.date < from || t.date > to)) return false;
    if (min != null && t.amount < min) return false;
    if (max != null && t.amount > max) return false;
    if (q) {
      const hay = `${t.merchant} ${t.notes} ${L.categoryName(state, t.categoryId)} ${L.accountName(state, t.accountId)} ${toInput(t.amount)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const sort = p.sort || 'date', dir = p.dir === 'asc' ? 1 : -1;
  const key = (t) => (sort === 'categoryId' ? L.categoryName(state, t.categoryId) : sort === 'subcategoryId' ? L.categoryName(state, t.subcategoryId) : sort === 'accountId' ? L.accountName(state, t.accountId) : t[sort] ?? '');
  rows.sort((a, b) => { const x = key(a), y = key(b); const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y)); return (c || (b.createdAt || 0) - (a.createdAt || 0)) * dir; });
  return rows;
}

function cellText(t, f) {
  switch (f) {
    case 'date': return fmtD(t.date, { month: 'short', day: 'numeric', year: '2-digit' });
    case 'amount': { const neg = t.type === 'expense' || t.type === 'transfer' || t.type === 'savings' || t.type === 'debtPayment'; return `<span class="${t.type === 'income' || t.type === 'refund' ? 'pos' : ''}">${neg ? '' : '+'}${fmt(t.amount)}</span>`; }
    case 'categoryId': return t.categoryId ? `<i class="dot" style="background:${L.categoryById(state, t.categoryId)?.color}"></i> ${esc(L.categoryName(state, t.categoryId))}` : L.isSpendingType(t.type) ? '<span class="faint">—</span>' : '';
    case 'subcategoryId': return t.subcategoryId ? esc(L.categoryName(state, t.subcategoryId)) : '';
    case 'accountId': return esc(L.accountName(state, t.accountId)) + (t.toAccountId ? ` → ${esc(L.accountName(state, t.toAccountId))}` : '');
    case 'type': return `<span class="badge">${TX_TYPES[t.type]}</span>`;
    default: return esc(t[f] || '');
  }
}

function trackerTab(p) {
  const rows = filtered(p);
  const lim = +p.lim || 150;
  const spend = sum(rows, L.spendAmount);
  const income = sum(rows.filter((t) => t.type === 'income'), (t) => t.amount);
  const chips = [];
  if (p.per && p.per !== 'all') chips.push(['per', A.PERIODS[p.per] + (p.per === 'custom' ? ` ${p.from || ''}–${p.to || ''}` : '')]);
  if (p.cat) chips.push(['cat', L.categoryName(state, p.cat)]);
  if (p.acc) chips.push(['acc', L.accountName(state, p.acc)]);
  if (p.type) chips.push(['type', p.type === 'spend' ? 'Spending only' : TX_TYPES[p.type]]);
  if (p.min) chips.push(['min', '≥ $' + p.min]);
  if (p.max) chips.push(['max', '≤ $' + p.max]);
  const sort = p.sort || 'date', dir = p.dir || 'desc';
  return `<div class="row mb8"><div class="grow" style="position:relative"><input id="tx-search" type="search" placeholder="Search transactions" value="${esc(p.q || '')}" data-input="search" autocomplete="off"></div>
      <button class="btn" data-act="filters" aria-label="Filters">${icon('filter')}</button></div>
    ${chips.length ? `<div class="chips mb8">${chips.map(([k, l]) => `<button class="chip on" data-act="clearF" data-k="${k}">${esc(l)} ✕</button>`).join('')}</div>` : ''}
    <div class="row between small mb8"><span class="muted">${rows.length} transaction${rows.length === 1 ? '' : 's'}</span><span>Spending <b>${fmt(spend)}</b>${income ? ` · Income <b class="pos">${fmt(income)}</b>` : ''}</span></div>
    <div class="sheet-wrap"><table class="grid" id="grid"><thead><tr>${COLS.map(([f, l]) => `<th><button data-act="sort" data-f="${f}">${l}${sort === f ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}<th></th></tr></thead>
      <tbody>${rows.slice(0, lim).map((t) => `<tr data-id="${t.id}">${COLS.map(([f]) => `<td class="c ${f === 'amount' ? 'amt' : ''}" data-act="cell" data-f="${f}" data-id="${t.id}">${cellText(t, f)}</td>`).join('')}<td><button class="row-act" data-act="rowMenu" data-id="${t.id}" aria-label="Row actions">⋯</button></td></tr>`).join('')}</tbody></table>
      ${!rows.length ? empty('🔎', state.transactions.length ? 'No transactions match.' : 'No transactions yet.', '<button class="btn primary" data-act="quickAdd">Add a transaction</button>') : ''}</div>
    ${rows.length > lim ? `<button class="btn block mt8" data-act="more">Show ${Math.min(150, rows.length - lim)} more</button>` : ''}
    <div class="btn-row mt12"><button class="btn primary" data-act="quickAdd">${icon('plus')} Add transaction</button><button class="btn" data-act="exportFiltered">${icon('download')} Export CSV</button></div>
    <p class="tiny muted mt8">Tap any cell to edit it in place. Tap ⋯ for duplicate / delete. Swipe sideways to see every column.</p>`;
}

function editCell(td) {
  const t = state.transactions.find((x) => x.id === td.dataset.id);
  const f = td.dataset.f;
  if (!t || td.querySelector('input,select')) return;
  if (f === 'type' || (f === 'accountId' && t.toAccountId)) return openTxForm({ tx: t });
  if ((f === 'categoryId' || f === 'subcategoryId') && !L.isSpendingType(t.type)) return openTxForm({ tx: t });
  let html;
  if (f === 'date') html = `<input type="date" value="${t.date}">`;
  else if (f === 'amount') html = `<input inputmode="decimal" value="${toInput(t.amount)}">`;
  else if (f === 'categoryId') html = `<select>${options(categoryPairs(state), t.categoryId)}</select>`;
  else if (f === 'subcategoryId') { if (!t.categoryId || !L.subcategories(state, t.categoryId).length) return toast('This category has no subcategories — add them in Categories.'); html = `<select>${options(subcategoryPairs(state, t.categoryId), t.subcategoryId)}</select>`; }
  else if (f === 'accountId') html = `<select>${options(accountPairs(state), t.accountId)}</select>`;
  else html = `<input type="text" value="${esc(t[f] || '')}">`;
  td.innerHTML = html;
  const el = td.firstElementChild;
  el.focus();
  if (el.select && el.type === 'text') el.select();
  let done = false;
  const save = async () => {
    if (done) return; done = true;
    let v = el.value;
    const upd = { ...t };
    try {
      if (f === 'amount') { v = parseMoney(v); if (Number.isNaN(v) || v <= 0) throw new Error('Enter an amount greater than $0'); }
      if (f === 'date' && !isISO(v)) throw new Error('Enter a valid date');
      if (f === 'categoryId') { upd.subcategoryId = null; v = v || null; }
      if (f === 'subcategoryId') v = v || null;
      if (upd[f] === v) { td.innerHTML = cellText(t, f); return; }
      upd[f] = v;
      const ch = [{ col: 'transactions', put: upd }];
      const ge = state.goalEntries.find((e) => e.txId === t.id);
      if (ge && (f === 'amount' || f === 'date')) ch.push({ col: 'goalEntries', put: { ...ge, [f]: v } });
      await commit(ch);
    } catch (e) { toast(e.message); td.innerHTML = cellText(t, f); }
  };
  el.addEventListener('blur', save);
  el.addEventListener('change', () => { if (el.tagName === 'SELECT') el.blur(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.blur(); if (e.key === 'Escape') { done = true; td.innerHTML = cellText(t, f); } });
}

const trackerActions = {
  sort: (el, ev, p) => setParams({ sort: el.dataset.f, dir: p.sort === el.dataset.f && p.dir !== 'asc' ? 'asc' : 'desc' }),
  cell: (el) => editCell(el),
  more: (el, ev, p) => setParams({ lim: (+p.lim || 150) + 150 }),
  clearF: (el) => { const k = el.dataset.k; setParams(k === 'per' ? { per: '', from: '', to: '' } : { [k]: '' }); },
  rowMenu: (el) => {
    const t = state.transactions.find((x) => x.id === el.dataset.id);
    openSheet({
      title: t.merchant || TX_TYPES[t.type],
      body: `<p class="muted" style="margin-top:0">${fmt(t.amount)} · ${fmtD(t.date, { month: 'short', day: 'numeric', year: 'numeric' })} · ${esc(L.accountName(state, t.accountId))}</p>
        <div class="list"><div class="li" data-act="edit">${icon('edit')}<span class="grow">Edit all fields</span></div><div class="li" data-act="dup">${icon('copy')}<span class="grow">Duplicate</span></div><div class="li" data-act="del" style="color:var(--danger)">${icon('trash')}<span class="grow">Delete</span></div></div>`,
      actions: {
        edit: (b, ev, s) => { s.close(); openTxForm({ tx: t }); },
        dup: async (b, ev, s) => { const { id, link, createdAt, ...rest } = t; const copy = { ...rest, id: uid(), createdAt: Date.now(), link: null }; await commit([{ col: 'transactions', put: copy }]); s.close(); toast('Duplicated', { action: 'Edit', onAction: () => openTxForm({ tx: state.transactions.find((x) => x.id === copy.id) }) }); },
        del: async (b, ev, s) => { if (await deleteTx(t)) s.close(); },
      },
    });
  },
  filters: (el, ev, p) => {
    openSheet({
      title: 'Filter transactions',
      body: `<form>
        ${field('Type', selectIn('type', [['', 'All types'], ['spend', 'Spending (expenses & refunds)'], ...Object.entries(TX_TYPES)], p.type || ''))}
        <div class="grid2">${field('Category', selectIn('cat', [['', 'All categories'], ['_none', 'Uncategorized'], ...categoryPairs(state).slice(1)], p.cat || ''))}${field('Account', selectIn('acc', [['', 'All accounts'], ...accountPairs(state, { includeArchived: true })], p.acc || ''))}</div>
        ${field('Dates', selectIn('per', [['', 'All dates'], ...Object.entries(A.PERIODS).filter(([k]) => k !== 'all')], p.per || ''))}
        <div class="grid2">${field('From (custom)', dateIn('from', p.from || '', { required: false }))}${field('To (custom)', dateIn('to', p.to || '', { required: false }))}</div>
        <div class="grid2">${field('Min amount', textIn('min', p.min || '', { placeholder: '0' }))}${field('Max amount', textIn('max', p.max || '', { placeholder: 'any' }))}</div>
        <div class="btn-row"><button type="button" class="btn" data-act="reset">Clear all</button><button class="btn primary">Apply</button></div></form>`,
      actions: { reset: (b, ev, s) => { s.close(); setParams({ type: '', cat: '', acc: '', per: '', from: '', to: '', min: '', max: '', q: '' }); } },
      onSubmit: (o) => { if (o.from || o.to) o.per = 'custom'; setParams({ ...o, lim: '' }); },
    });
  },
  exportFiltered: async (el, ev, p) => {
    const { transactionsToCSV } = await import('../csv.js');
    const { saveFile } = await import('../ui.js');
    await saveFile(`transactions-${today()}.csv`, transactionsToCSV(state, filtered(p)), 'text/csv');
  },
};
let searchTimer;
const trackerInput = { search: (el) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => setParams({ q: el.value, lim: '' }), 200); } };

// ======================= Reports =======================
function reportsTab(p) {
  const per = p.rp || 'month';
  const [from, to] = A.periodRange(state, per, { from: p.rfrom, to: p.rto });
  const s = A.summary(state, from, to);
  const cats = A.byCategory(state, from, to);
  const ser = A.series(state, from, to);
  const trend = A.monthlyTrend(state, 12);
  const accs = A.byAccount(state, from, to);
  const bva = A.budgetVsActual(state, from, to);
  const mA = p.ca || addMonthKey(monthKey(today()), -1), mB = p.cb || monthKey(today());
  const cmp = A.compareMonths(state, mA, mB);
  const annual = A.annualTotals(state);
  const merchants = new Map();
  for (const t of A.spendingTx(state, from, to)) { const k = (t.merchant || '—').trim(); merchants.set(k, (merchants.get(k) || 0) + L.spendAmount(t)); }
  const topM = [...merchants.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const monthOpts = Array.from({ length: 24 }, (_, i) => addMonthKey(monthKey(today()), -i)).map((k) => [k, fmtMonth(k)]);
  return `<div class="tabs">${Object.entries(A.PERIODS).map(([k, l]) => `<button class="${k === per ? 'on' : ''}" data-act="rp" data-v="${k}">${l}</button>`).join('')}</div>
    ${per === 'custom' ? `<div class="grid2 mb8">${field('From', `<input type="date" value="${p.rfrom || from}" data-change="rfrom">`)}${field('To', `<input type="date" value="${p.rto || to}" data-change="rto">`)}</div>` : ''}
    <div class="card"><div class="small muted bold">${fmtD(from, { month: 'short', day: 'numeric', year: 'numeric' })} – ${fmtD(to, { month: 'short', day: 'numeric', year: 'numeric' })}</div>
      <div class="big money">${fmt(s.total)}</div><div class="small muted">total spending${s.pctOfIncome !== null ? ` · ${Math.round(s.pctOfIncome)}% of ${fmt(s.income)} income` : ''}</div>
      <div class="grid3 mt12"><div class="stat"><div class="lbl">Per day</div><div class="val money">${fmt(s.perDay, { noCents: true })}</div></div><div class="stat"><div class="lbl">Per week</div><div class="val money">${fmt(s.perWeek, { noCents: true })}</div></div><div class="stat"><div class="lbl">Per month</div><div class="val money">${fmt(s.perMonth, { noCents: true })}</div></div></div>
      <p class="tiny muted mt8">Averages use the days elapsed in the period. Transfers, savings contributions and debt payments are not spending.</p></div>
    <div class="card"><div class="card-h"><h2>By category</h2></div>
      ${cats.length ? `<div class="chart-box"><div class="donut-wrap">${donut(cats.map((c) => ({ id: c.id, label: c.name, value: c.amount, color: c.color })), { center: fmt(s.total, { noCents: true }), sub: `${cats.length} categories`, act: 'catDrill' })}
        <div class="legend-list list">${cats.slice(0, 6).map((c) => `<div class="li" data-act="catDrill" data-id="${c.id}"><i class="dot" style="background:${c.color}"></i><span class="grow ellipsis small bold">${esc(c.name)}</span><span class="small">${Math.round(c.pct)}%</span></div>`).join('')}</div></div><div class="chart-tip">Tap a slice or category for its transactions</div></div>
      <div class="list mt8">${cats.map((c) => `<div class="li" data-act="catDrill" data-id="${c.id}"><div class="grow"><div class="row between"><span class="bold small"><i class="dot" style="background:${c.color}"></i> ${esc(c.name)}</span><span class="small"><b>${fmt(c.amount)}</b> · ${c.count}</span></div><div class="bar thin mt8"><i style="width:${Math.max(1, c.pct)}%;background:${c.color}"></i></div></div></div>`).join('')}</div>` : empty('📊', 'No spending in this period.')}</div>
    <div class="card"><div class="card-h"><h2>Spending by ${ser.gran}</h2></div>${chartBox(bars(ser.points.map((x) => ({ label: x.label, value: x.amount, tip: `${ser.gran === 'week' ? 'Week of ' : ''}${x.label}: ${fmt(x.amount)}` })), { line: ser.gran === 'week' && state.settings.weekly.total ? state.settings.weekly.total : null }))}</div>
    <div class="card"><div class="card-h"><h2>12-month trend</h2></div>${chartBox(lines([{ name: 'Spending', color: 'var(--danger)', points: trend.map((t) => ({ x: t.label, y: t.spending })) }, { name: 'Income', color: 'var(--good)', points: trend.map((t) => ({ x: t.label, y: t.income })) }]))}
      <div class="legend"><span><i class="dot" style="background:var(--danger)"></i>Spending</span><span><i class="dot" style="background:var(--good)"></i>Income</span></div>
      <div class="kv small mt12"><span>Average monthly spending (12 mo)</span><span>${fmt(Math.round(sum(trend, (t) => t.spending) / Math.max(1, trend.filter((t) => t.spending || t.income).length)))}</span></div></div>
    ${bva.length ? `<div class="card"><div class="card-h"><h2>Budgeted vs actual</h2></div>${bva.map((b) => `<div class="prog-row" data-act="catDrill" data-id="${b.id}" style="cursor:pointer"><div class="row between"><span class="small bold">${esc(b.name)}</span><span class="small ${b.diff < 0 ? 'neg' : 'muted'}">${fmt(b.actual)} / ${fmt(b.budget)}</span></div>${progress(b.pct)}<div class="tiny muted mt8">${b.diff >= 0 ? `${fmt(b.diff)} under` : `${fmt(-b.diff)} over`} · based on ${b.basis}</div></div>`).join('')}</div>` : ''}
    <div class="card"><div class="card-h"><h2>By account</h2></div>${accs.length ? chartBox(bars(accs.map((a) => ({ label: a.name.split(' ')[0], value: a.amount, color: a.color, tip: `${a.name}: ${fmt(a.amount)}` })), { height: 130 })) : '<p class="small muted">No spending.</p>'}</div>
    <div class="card"><div class="card-h"><h2>Top merchants</h2></div><div class="kv small">${topM.map(([m, v]) => `<span class="ellipsis">${esc(m)}</span><span>${fmt(v)}</span>`).join('') || '<span class="muted">None</span><span></span>'}</div></div>
    <div class="card"><div class="card-h"><h2>Month-to-month</h2></div>
      <div class="grid2">${selectIn('ca', monthOpts, mA, 'data-change="ca"')}${selectIn('cb', monthOpts, mB, 'data-change="cb"')}</div>
      <div class="scroll-x mt8"><table class="compare"><thead><tr><th>Category</th><th>${fmtD(mA + '-01', { month: 'short', year: '2-digit' })}</th><th>${fmtD(mB + '-01', { month: 'short', year: '2-digit' })}</th><th>Change</th></tr></thead>
      <tbody>${cmp.map((r) => `<tr><td><i class="dot" style="background:${r.color}"></i> ${esc(r.name)}</td><td>${fmt(r.a, { noCents: true })}</td><td>${fmt(r.b, { noCents: true })}</td><td class="${r.diff > 0 ? 'neg' : r.diff < 0 ? 'pos' : ''}">${fmt(r.diff, { sign: true, noCents: true })}</td></tr>`).join('')}
      <tr class="bold"><td>Total</td><td>${fmt(sum(cmp, (r) => r.a), { noCents: true })}</td><td>${fmt(sum(cmp, (r) => r.b), { noCents: true })}</td><td>${fmt(sum(cmp, (r) => r.diff), { sign: true, noCents: true })}</td></tr></tbody></table></div></div>
    ${annual.length ? `<div class="card"><div class="card-h"><h2>Annual spending</h2></div><div class="kv">${annual.map((a) => `<span>${a.year}</span><span>${fmt(a.amount)}</span>`).join('')}</div></div>` : ''}`;
}

export function openCategoryDrill(catId, from, to) {
  const c = L.categoryById(state, catId);
  openSheet({
    title: c?.name || 'Uncategorized',
    render: () => {
      const txs = A.spendingTx(state, from, to, { categoryId: catId }).sort((a, b) => (a.date < b.date ? 1 : -1));
      const total = sum(txs, L.spendAmount);
      const subs = A.bySubcategory(state, from, to, catId);
      const ser = A.series(state, from, to, 'auto', { categoryId: catId });
      return `<div class="muted small">${fmtD(from)} – ${fmtD(to)}</div><div class="big money">${fmt(total)}</div><div class="small muted">${txs.length} transactions${c?.monthlyLimit ? ` · monthly limit ${fmt(c.monthlyLimit)}` : ''}</div>
        ${subs.length > 1 || (subs[0] && subs[0].id !== '_none') ? `<div class="section-title">Subcategories</div>${subs.map((s) => `<div class="prog-row"><div class="row between small"><span>${esc(s.name)}</span><b>${fmt(s.amount)}</b></div><div class="bar thin"><i style="width:${total ? (s.amount / total) * 100 : 0}%;background:${s.color}"></i></div></div>`).join('')}` : ''}
        <div class="mt12">${chartBox(bars(ser.points.map((x) => ({ label: x.label, value: x.amount })), { height: 120, color: c?.color }))}</div>
        <div class="section-title">Transactions</div><div class="list">${txs.map((t) => `<div class="li" data-act="tx" data-id="${t.id}"><div class="grow"><div class="t ellipsis">${esc(t.merchant || 'Expense')}</div><div class="s">${fmtD(t.date, { month: 'short', day: 'numeric', year: 'numeric' })} · ${esc(L.accountName(state, t.accountId))}${t.subcategoryId ? ' · ' + esc(L.categoryName(state, t.subcategoryId)) : ''}</div></div><div class="amt ${t.type === 'refund' ? 'pos' : ''}">${t.type === 'refund' ? '−' : ''}${fmt(t.amount)}</div></div>`).join('') || '<p class="muted small">None.</p>'}</div>`;
    },
    actions: { tx: (el) => openTxForm({ tx: state.transactions.find((t) => t.id === el.dataset.id) }) },
  });
}

const reportActions = {
  rp: (el) => setParams({ rp: el.dataset.v }),
  catDrill: (el, ev, p) => { const [from, to] = A.periodRange(state, p.rp || 'month', { from: p.rfrom, to: p.rto }); openCategoryDrill(el.dataset.id, from, to); },
};
const reportChange = { rfrom: (el) => setParams({ rfrom: el.value }), rto: (el) => setParams({ rto: el.value }), ca: (el) => setParams({ ca: el.value }), cb: (el) => setParams({ cb: el.value }) };

// ======================= Categories =======================
function categoriesTab(p) {
  const showArch = p.carch === '1';
  const top = L.topCategories(state, true).filter((c) => !!c.archived === showArch);
  const weekly = new Map(state.settings.weekly.lines.map((l) => [l.categoryId, l.amount]));
  const counts = new Map();
  for (const t of state.transactions) if (t.categoryId) counts.set(t.categoryId, (counts.get(t.categoryId) || 0) + 1);
  return `<div class="btn-row mb8" style="margin-bottom:14px"><button class="btn primary" data-act="newCat">${icon('plus')} New category</button><button class="btn" data-act="carch">${showArch ? 'Show active' : 'Show archived'}</button></div>
    <div class="card"><div class="list">${top.map((c, i) => `<div class="li"><div class="swatch" style="background:${c.color}" data-act="editCat" data-id="${c.id}"></div>
      <div class="grow" data-act="editCat" data-id="${c.id}"><div class="t">${esc(c.name)} ${c.excludeWeekly ? '<span class="badge">Not weekly</span>' : ''}</div>
        <div class="s">${counts.get(c.id) || 0} transactions${c.monthlyLimit ? ` · ${fmt(c.monthlyLimit, { noCents: true })}/mo limit` : ''}${weekly.has(c.id) ? ` · ${fmt(weekly.get(c.id), { noCents: true })}/wk` : ''}${L.subcategories(state, c.id).length ? ` · ${L.subcategories(state, c.id).length} sub` : ''}</div></div>
      ${!showArch ? `<button class="icon-btn" data-act="catUp" data-id="${c.id}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up')}</button><button class="icon-btn" data-act="catDown" data-id="${c.id}" ${i === top.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('down')}</button>` : ''}</div>`).join('') || empty('🏷️', 'No categories.')}</div></div>
    <p class="tiny muted">Spending limits are optional. Savings contributions, transfers and debt payments are separate transaction types, so they never need a category.</p>`;
}

export function openCategoryForm(cat = null, parentId = null) {
  const c = cat || { name: '', color: PALETTE[state.categories.length % PALETTE.length], monthlyLimit: null, excludeWeekly: false, parentId, archived: false };
  const subs = cat ? state.categories.filter((x) => x.parentId === cat.id) : [];
  const usage = cat ? state.transactions.filter((t) => t.categoryId === cat.id || t.subcategoryId === cat.id).length : 0;
  openSheet({
    title: cat ? `Edit ${c.parentId ? 'subcategory' : 'category'}` : parentId ? 'New subcategory' : 'New category',
    data: { color: c.color },
    body: `<form>${field('Name', textIn('name', c.name, { required: true }))}
      <span class="lbl-t">Color</span><div class="chips mb8">${PALETTE.map((col) => `<button type="button" class="swatch" style="background:${col};border:3px solid ${col === c.color ? 'var(--text)' : 'transparent'}" data-act="color" data-v="${col}" aria-label="Color ${col}"></button>`).join('')}</div>
      ${field('Custom color', `<input type="color" name="color" value="${c.color}">`)}
      ${!c.parentId ? field('Monthly spending limit (optional)', moneyIn('limit', c.monthlyLimit, { placeholder: 'No limit' })) : ''}
      ${!c.parentId ? toggle('excludeWeekly', c.excludeWeekly, 'Not part of weekly spending', 'e.g. Bills — this spending won’t count against your weekly allowance.') : ''}
      ${cat ? toggle('archived', c.archived, 'Archived', 'Hidden from pickers; history is kept.') : ''}
      ${cat && !c.parentId ? `<div class="section-title">Subcategories</div><div class="list">${subs.map((s) => `<div class="li" data-act="editSub" data-id="${s.id}"><i class="dot" style="background:${s.color}"></i><span class="grow">${esc(s.name)} ${s.archived ? '<span class="badge">Archived</span>' : ''}</span>${icon('chev', 'faint')}</div>`).join('') || '<p class="small muted">None yet.</p>'}</div><button type="button" class="btn block" data-act="addSub">${icon('plus')} Add subcategory</button>` : ''}
      ${cat ? `<div class="section-title">Historical transactions (${usage})</div>${field('Move all of them to', selectIn('moveTo', [['', 'Keep as is'], ...(c.parentId ? subcategoryPairs(state, c.parentId).slice(1).filter(([v]) => v !== cat.id) : categoryPairs(state).slice(1).filter(([v]) => v !== cat.id))], ''), 'Use this to merge categories or fix past categorization.')}` : ''}
      <div class="btn-row mt8">${cat ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button>` : ''}<button class="btn primary" style="flex:2">Save</button></div></form>`,
    actions: {
      color: (el, ev, s) => { s.el.querySelector('[name=color]').value = el.dataset.v; s.el.querySelectorAll('[data-act=color]').forEach((b) => (b.style.borderColor = b === el ? 'var(--text)' : 'transparent')); },
      addSub: (el, ev, s) => { s.close(); openCategoryForm(null, cat.id); },
      editSub: (el, ev, s) => { s.close(); openCategoryForm(state.categories.find((x) => x.id === el.dataset.id)); },
      del: async (el, ev, s) => {
        if (usage) return toast(`${usage} transactions use this. Move them to another category first, or archive it.`, { ms: 5000 });
        if (subs.length) return toast('Delete or move its subcategories first.');
        if (!(await confirmDialog({ title: `Delete “${esc(cat.name)}”?`, message: 'This category is not used by any transactions.' }))) return;
        await commit([{ col: 'categories', del: cat.id }], { weekly: { lines: state.settings.weekly.lines.filter((l) => l.categoryId !== cat.id) } });
        s.close();
      },
    },
    onSubmit: async (o) => {
      const name = o.name.trim();
      if (!name) throw new Error('Enter a name.');
      if (state.categories.some((x) => x.id !== cat?.id && x.parentId === (c.parentId || null) && x.name.toLowerCase() === name.toLowerCase())) throw new Error('A category with that name already exists.');
      const rec = { ...(cat || { id: 'cat_' + uid(), order: state.categories.length, parentId }), name, color: o.color, monthlyLimit: c.parentId ? null : optMoney(o.limit), excludeWeekly: !!o.excludeWeekly, archived: !!o.archived };
      const ch = [{ col: 'categories', put: rec }];
      if (o.moveTo) {
        let n = 0;
        for (const t of state.transactions) {
          if (!c.parentId && t.categoryId === cat.id) { ch.push({ col: 'transactions', put: { ...t, categoryId: o.moveTo, subcategoryId: null } }); n++; }
          else if (c.parentId && t.subcategoryId === cat.id) { ch.push({ col: 'transactions', put: { ...t, subcategoryId: o.moveTo } }); n++; }
        }
        toast(`Moved ${n} transactions`);
      }
      await commit(ch);
    },
  });
}

const catActions = {
  newCat: () => openCategoryForm(),
  editCat: (el) => openCategoryForm(state.categories.find((c) => c.id === el.dataset.id)),
  carch: (el, ev, p) => setParams({ carch: p.carch === '1' ? '' : '1' }),
  catUp: (el) => moveCat(el.dataset.id, -1),
  catDown: (el) => moveCat(el.dataset.id, 1),
};
async function moveCat(id, dir) {
  const list = L.topCategories(state);
  const i = list.findIndex((c) => c.id === id), j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await commit(list.map((c, k) => ({ col: 'categories', put: { ...c, order: k } })));
}

export default {
  title: 'Spending',
  render(p) {
    const tab = p.tab || 'tracker';
    const body = tab === 'reports' ? reportsTab(p) : tab === 'categories' ? categoriesTab(p) : trackerTab(p);
    return `<div class="seg">${[['tracker', 'Tracker'], ['reports', 'Reports'], ['categories', 'Categories']].map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-act="tab" data-v="${k}">${l}</button>`).join('')}</div>${body}`;
  },
  mount(root, p) {
    if (p.drill && p.tab === 'reports') { const [from, to] = A.periodRange(state, p.rp || 'month', {}); const id = p.drill; setTimeout(() => { setParams({ drill: '' }); openCategoryDrill(id, from, to); }, 0); }
  },
  actions: { tab: (el) => setParams({ tab: el.dataset.v }), ...trackerActions, ...reportActions, ...catActions },
  change: { ...reportChange },
  input: { ...trackerInput },
};
export { $ };
