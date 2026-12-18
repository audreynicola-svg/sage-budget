import { state, commit } from '../store.js';
import { fmt } from '../money.js';
import { today, endOfMonth, addDays, fmt as fmtD, relDay } from '../dates.js';
import { describe, FREQS } from '../recurrence.js';
import { parseDate } from '../csv.js';
import { uid, ACCOUNT_TYPES, TX_TYPES, PALETTE } from '../model.js';
import * as L from '../ledger.js';
import { project } from '../projection.js';
import { esc, icon, openSheet, confirmDialog, toast, field, moneyIn, textIn, dateIn, selectIn, accountPairs, accountTypePairs, needMoney, toggle, empty, initials, statusBadge, scheduleFields, syncScheduleFields, readSchedule } from '../ui.js';
import { openTxForm, openTransferSheet } from '../forms.js';
import { setParams } from '../app.js';

const showBal = (a, b) => (a.type === 'credit' ? `${fmt(Math.max(0, -b))} owed` : fmt(b));

export function openAccountForm(acc = null) {
  const a = acc || { name: '', type: 'checking', openingBalance: 0, openingDate: today(), minCushion: 0, includeInAvailable: true, color: PALETTE[state.accounts.length % PALETTE.length], notes: '' };
  const isCredit = a.type === 'credit';
  openSheet({
    title: acc ? 'Edit account' : 'New account',
    body: `<form>${field('Account name', textIn('name', a.name, { required: true, placeholder: 'e.g. Bank name — Bills' }))}
      ${field('Type', selectIn('type', accountTypePairs(), a.type))}
      <div class="grid2">${field(isCredit ? 'Starting balance owed' : 'Starting balance', moneyIn('opening', isCredit ? -a.openingBalance : a.openingBalance, { required: true }), 'For credit cards enter the amount owed.')}${field('As of date', dateIn('openingDate', a.openingDate))}</div>
      <p class="tiny muted" style="margin-top:-6px">Transactions dated before this date are kept as history but don’t change the balance. Tip: enter today’s real bank balance and today’s date.</p>
      ${field('Minimum cushion', moneyIn('cushion', a.minCushion || 0), 'The paycheck planner keeps at least this much here, and low-balance alerts use it.')}
      ${toggle('avail', a.includeInAvailable, 'Count in “Total available”', 'Usually on for checking, bills, spending and cash; off for savings and emergency funds.')}
      ${field('Color', `<input type="color" name="color" value="${a.color || '#7d9b84'}">`)}
      ${field('Notes', textIn('notes', a.notes || ''))}
      ${acc ? toggle('archived', a.archived, 'Archived (closed)', 'Hidden from lists and pickers. History is kept.') : ''}
      <div class="btn-row mt8">${acc ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button>` : ''}<button class="btn primary" style="flex:2">${acc ? 'Save' : 'Add account'}</button></div></form>`,
    actions: {
      del: async (el, ev, s) => {
        const used = state.transactions.filter((t) => t.accountId === acc.id || t.toAccountId === acc.id).length;
        const refs = state.bills.some((b) => b.accountId === acc.id) || state.incomes.some((b) => b.accountId === acc.id) || state.goals.some((g) => g.accountId === acc.id);
        if (used || refs) return toast(`This account has ${used} transactions${refs ? ' and is used by bills/income/goals' : ''}. Archive it instead to keep your history.`, { ms: 6000 });
        if (!(await confirmDialog({ title: `Delete “${esc(acc.name)}”?`, message: 'This account has no transactions.' }))) return;
        await commit([{ col: 'accounts', del: acc.id }]); s.close(); location.hash = '#/accounts';
      },
    },
    onSubmit: async (o) => {
      if (!o.name.trim()) throw new Error('Enter a name.');
      const ob = needMoney(o.opening, 'Starting balance', { allowZero: true, allowNeg: true });
      const rec = { ...(acc || { id: 'acc_' + uid(), order: state.accounts.length, archived: false }), name: o.name.trim(), type: o.type, openingBalance: o.type === 'credit' ? -Math.abs(ob) : ob, openingDate: o.openingDate,
        minCushion: needMoney(o.cushion, 'Cushion', { allowZero: true }), includeInAvailable: o.type === 'credit' ? false : !!o.avail, color: o.color, notes: o.notes, archived: !!o.archived };
      await commit([{ col: 'accounts', put: rec }]);
      toast(acc ? 'Account saved' : 'Account added');
    },
  });
}

function reconcile(a) {
  const bal = L.balanceOf(state, a.id, today());
  openSheet({
    title: `Reconcile ${a.name}`,
    body: `<form><p class="muted" style="margin-top:0">The app shows <b>${showBal(a, bal)}</b>. Enter the balance your bank shows right now${a.type === 'credit' ? ' (amount owed)' : ''}.</p>
      ${field('Actual balance', moneyIn('actual', a.type === 'credit' ? -bal : bal, { cls: 'amount-input' }))}
      <p class="small muted">If they differ, a “balance adjustment” is recorded for the difference. Adjustments never count as income or spending. Look for missing transactions first if the difference is large.</p>
      <button class="btn primary block">Reconcile</button></form>`,
    onSubmit: async (o) => {
      let actual = needMoney(o.actual, 'Balance', { allowZero: true, allowNeg: true });
      if (a.type === 'credit') actual = -actual;
      const diff = actual - bal;
      if (diff === 0) { toast('Balances match — nothing to adjust ✓'); return; }
      await commit([{ col: 'transactions', put: { id: uid(), type: 'adjustment', amount: diff, date: today(), accountId: a.id, merchant: 'Reconciliation adjustment', notes: `App showed ${fmt(bal)}; bank showed ${fmt(actual)}`, createdAt: Date.now() } }]);
      toast(`Adjusted by ${fmt(diff, { sign: true })}`);
    },
  });
}

function openRecurringTransfer(t = null) {
  const r = t || { name: '', amount: null, fromAccountId: L.activeAccounts(state)[0]?.id, toAccountId: L.activeAccounts(state)[1]?.id, spec: { freq: 'biweekly', anchor: today() } };
  openSheet({
    title: t ? 'Edit recurring transfer' : 'New recurring transfer',
    body: `<form>${field('Name', textIn('name', r.name, { required: true, placeholder: 'e.g. Weekly to savings' }))}${field('Amount', moneyIn('amount', r.amount, { required: true }))}
      <div class="grid2">${field('From', selectIn('from', accountPairs(state), r.fromAccountId))}${field('To', selectIn('to', accountPairs(state), r.toAccountId))}</div>
      ${scheduleFields(r.spec, Object.keys(FREQS), { anchorLabel: 'Next transfer date' })}
      <div class="btn-row">${t ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button>` : ''}<button class="btn primary" style="flex:2">Save</button></div></form>`,
    onMount: (s) => syncScheduleFields(s.el),
    change: { freq: (el, ev, s) => syncScheduleFields(s.el) },
    actions: { del: async (el, ev, s) => { if (await confirmDialog({ title: 'Delete recurring transfer?', message: 'Past transfers stay in your history.' })) { await commit([{ col: 'transfers', del: t.id }]); s.close(); } } },
    onSubmit: async (o) => {
      if (o.from === o.to) throw new Error('Choose two different accounts.');
      await commit([{ col: 'transfers', put: { ...(t || { id: uid() }), name: o.name.trim(), amount: needMoney(o.amount, 'Amount'), fromAccountId: o.from, toAccountId: o.to, spec: readSchedule(o, parseDate), archived: false } }]);
    },
  });
}

function listView(p) {
  const bal = L.accountBalances(state, today());
  const eom = project(state, { to: endOfMonth(today()) });
  const t = L.totals(state);
  const showArch = p.arch === '1';
  const accs = state.accounts.filter((a) => !!a.archived === showArch).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const T = today();
  return `<div class="card"><div class="muted small bold">Total available</div><div class="big money">${fmt(t.available)}</div>
      <div class="kv small mt8"><span>All cash & savings</span><span>${fmt(t.cash)}</span><span>Credit cards owed</span><span>${fmt(t.creditOwed)}</span><span>Projected available ${fmtD(endOfMonth(T))}</span><span>${fmt(eom.days[eom.days.length - 1].available)}</span></div>
      <div class="btn-row mt12"><button class="btn primary" data-act="transfer">${icon('transfer')} Transfer</button><button class="btn" data-act="newAcc">${icon('plus')} Account</button></div></div>
    <div class="card"><div class="list">${accs.map((a, i) => `<div class="li"><div class="icon-chip" style="background:${a.color}" data-act="open" data-id="${a.id}">${initials(a.name)}</div>
      <div class="grow" data-act="open" data-id="${a.id}"><div class="t ellipsis">${esc(a.name)}</div><div class="s">${ACCOUNT_TYPES[a.type]} · end of month ${showBal(a, eom.end[a.id] ?? bal[a.id])}</div></div>
      <div class="amt money ${bal[a.id] < 0 && a.type !== 'credit' ? 'neg' : ''}" data-act="open" data-id="${a.id}">${showBal(a, bal[a.id])}</div>
      ${!showArch ? `<div style="display:flex;flex-direction:column"><button class="icon-btn" style="height:26px" data-act="accUp" data-id="${a.id}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up')}</button><button class="icon-btn" style="height:26px" data-act="accDown" data-id="${a.id}" ${i === accs.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('down')}</button></div>` : ''}</div>`).join('') || empty('🏦', 'No accounts.')}</div>
      <button class="btn ghost block" data-act="arch">${showArch ? 'Show active accounts' : 'Show archived accounts'}</button></div>
    <div class="card"><div class="card-h"><h2>Recurring transfers</h2><button class="link" data-act="newRT">+ Add</button></div>
      <div class="list">${state.transfers.filter((x) => !x.archived).map((r) => `<div class="li" data-act="editRT" data-id="${r.id}"><div class="grow"><div class="t">${esc(r.name)}</div><div class="s">${esc(L.accountName(state, r.fromAccountId))} → ${esc(L.accountName(state, r.toAccountId))} · ${describe(r.spec)}</div></div><div class="amt">${fmt(r.amount)}</div></div>`).join('') || '<p class="small muted">Scheduled moves between accounts (e.g. to savings) appear on the calendar and in projections.</p>'}</div></div>`;
}

function detailView(id, p) {
  const a = L.accountById(state, id);
  if (!a) return empty('🤷', 'Account not found.');
  const T = today();
  const bal = L.balanceOf(state, id, T);
  const pr = project(state, { to: addDays(T, 45) });
  const hist = L.accountHistory(state, id);
  const lim = +p.lim || 60;
  const upcoming = L.agenda(state, T, addDays(T, 30)).filter((o) => (o.item.accountId === id || o.item.toAccountId === id) && L.isOpenStatus(o.status));
  const low = pr.min[id];
  const alloc = L.goalAllocations(state)[id];
  return `<div class="card"><div class="row between"><div><div class="muted small bold">${ACCOUNT_TYPES[a.type]}${a.archived ? ' · archived' : ''}</div><div class="big money ${bal < 0 && a.type !== 'credit' ? 'neg' : ''}">${showBal(a, bal)}</div></div><div class="icon-chip" style="background:${a.color}">${initials(a.name)}</div></div>
      <div class="kv small mt12"><span>Projected ${fmtD(endOfMonth(T))}</span><span>${showBal(a, project(state, { to: endOfMonth(T) }).end[id])}</span>
      <span>Lowest in next 45 days</span><span class="${low.balance < (a.minCushion || 0) && a.type !== 'credit' ? 'neg' : ''}">${showBal(a, low.balance)} (${fmtD(low.date)})</span>
      <span>Cushion</span><span>${fmt(a.minCushion || 0)}</span><span>Starting balance</span><span>${showBal(a, a.openingBalance)} on ${fmtD(a.openingDate)}</span>
      ${alloc ? `<span>Allocated to savings goals</span><span>${fmt(alloc.allocated)}</span><span>Unallocated</span><span class="${alloc.unallocated < 0 ? 'neg' : ''}">${fmt(alloc.unallocated)}</span>` : ''}</div>
      <div class="btn-row mt12"><button class="btn sm primary" data-act="addTx">${icon('plus')} Transaction</button><button class="btn sm" data-act="transfer" data-from="${id}">${icon('transfer')} Transfer</button><button class="btn sm" data-act="reconcile">${icon('check')} Reconcile</button><button class="btn sm" data-act="edit">${icon('edit')} Edit</button></div></div>
    ${upcoming.length ? `<div class="card"><div class="card-h"><h2>Scheduled · next 30 days</h2></div><div class="list">${upcoming.map((o) => `<div class="li" data-act="occ" data-key="${o.key}"><div class="grow"><div class="t ellipsis">${esc(o.name)}</div><div class="s">${relDay(o.date)} · ${fmtD(o.date)}</div></div><div class="right"><div class="amt ${o.item.toAccountId === id || o.kind === 'income' ? 'pos' : ''}">${o.item.toAccountId === id || o.kind === 'income' ? '+' : '−'}${fmt(o.remaining)}</div>${statusBadge(o.status)}</div></div>`).join('')}</div></div>` : ''}
    <div class="card"><div class="card-h"><h2>Transaction history</h2><span class="small muted">${hist.length}</span></div>
      <div class="list">${hist.slice(0, lim).map((h) => `<div class="li" data-act="tx" data-id="${h.tx.id}"><div class="grow"><div class="t ellipsis">${esc(h.tx.merchant || TX_TYPES[h.tx.type])}</div><div class="s">${fmtD(h.tx.date, { month: 'short', day: 'numeric', year: 'numeric' })} · ${TX_TYPES[h.tx.type]}${h.tx.categoryId ? ' · ' + esc(L.categoryName(state, h.tx.categoryId)) : ''}${!h.counted ? ' · <span class="warn-t">before starting balance</span>' : ''}</div></div>
        <div class="right"><div class="amt ${h.delta > 0 ? 'pos' : ''}">${fmt(h.delta, { sign: true })}</div><div class="tiny muted">${h.balance === null ? '' : showBal(a, h.balance)}</div></div></div>`).join('') || empty('📒', 'No transactions yet.')}</div>
      ${hist.length > lim ? `<button class="btn block mt8" data-act="more">Show more</button>` : ''}</div>`;
}

async function moveAcc(id, dir) {
  const list = state.accounts.filter((a) => !a.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const i = list.findIndex((a) => a.id === id), j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await commit(list.map((a, k) => ({ col: 'accounts', put: { ...a, order: k } })));
}

export default {
  title: (p) => (p.id ? L.accountName(state, p.id) : 'Accounts'),
  back: (p) => (p.id ? '#/accounts' : '#/more'),
  render: (p) => (p.id ? detailView(p.id, p) : listView(p)),
  actions: {
    open: (el) => { location.hash = `#/accounts?id=${el.dataset.id}`; },
    newAcc: () => openAccountForm(),
    edit: (el, ev, p) => openAccountForm(L.accountById(state, p.id)),
    transfer: (el, ev, p) => openTransferSheet({ from: el.dataset.from || p.id }),
    reconcile: (el, ev, p) => reconcile(L.accountById(state, p.id)),
    addTx: (el, ev, p) => openTxForm({ preset: { accountId: p.id } }),
    more: (el, ev, p) => setParams({ lim: (+p.lim || 60) + 100 }),
    arch: (el, ev, p) => setParams({ arch: p.arch === '1' ? '' : '1' }),
    accUp: (el) => moveAcc(el.dataset.id, -1),
    accDown: (el) => moveAcc(el.dataset.id, 1),
    newRT: () => openRecurringTransfer(),
    editRT: (el) => openRecurringTransfer(state.transfers.find((t) => t.id === el.dataset.id)),
  },
};
