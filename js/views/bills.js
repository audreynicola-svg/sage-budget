// Bills and Income tabs (inside Budget) and their editor forms.
import { state, commit } from '../store.js';
import { fmt } from '../money.js';
import { today, addDays, fmt as fmtD, relDay, monthKey, monthRange } from '../dates.js';
import { describe, BILL_FREQS, INCOME_FREQS, monthlyEquivalent } from '../recurrence.js';
import { parseDate } from '../csv.js';
import { uid, INCOME_KINDS, TX_TYPES } from '../model.js';
import * as L from '../ledger.js';
import { esc, icon, openSheet, confirmDialog, toast, field, moneyIn, textIn, selectIn, accountPairs, categoryPairs, scheduleFields, syncScheduleFields, readSchedule, needMoney, statusBadge, toggle, empty, initials } from '../ui.js';
import { setParams } from '../app.js';

export function openBillForm(bill = null, preset = {}) {
  const b = bill || { name: '', amount: null, spec: { freq: 'monthly', anchor: today() }, accountId: state.accounts.find((a) => a.type === 'bills')?.id || L.activeAccounts(state)[0]?.id, categoryId: 'cat_bills', autopay: false, notes: '', debtId: null, ...preset };
  openSheet({
    title: bill ? 'Edit bill' : preset.spec?.freq === 'once' ? 'One-time bill' : 'New bill',
    body: `<form>
      ${field('Bill name', textIn('name', b.name, { required: true, placeholder: 'e.g. Electric' }))}
      ${field('Amount', moneyIn('amount', b.amount, { required: true }), 'For bills that vary, enter your best estimate — adjust individual months when the bill arrives.')}
      ${scheduleFields(b.spec, BILL_FREQS, { anchorLabel: 'Next due date' })}
      <div class="grid2">${field('Paid from', selectIn('accountId', accountPairs(state, { includeArchived: !!bill }), b.accountId))}${field('Category', selectIn('categoryId', categoryPairs(state), b.categoryId))}</div>
      ${field('Pays down a debt (optional)', selectIn('debtId', [['', 'No'], ...state.debts.filter((d) => !d.archived || d.id === b.debtId).map((d) => [d.id, d.name])], b.debtId), 'Linked bills are recorded as debt payments (not spending) and reduce the debt balance.')}
      ${toggle('autopay', b.autopay, 'Automatic payment', 'Autopay bills are recorded automatically on the due date (turn off in Settings).')}
      ${field('Notes', `<textarea name="notes" placeholder="Account number hint, website, etc.">${esc(b.notes || '')}</textarea>`)}
      ${bill ? toggle('archived', b.archived, 'Archived (canceled)', 'Archived bills stop appearing in schedules; their history is kept.') : ''}
      <div class="btn-row mt8">${bill ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button>` : ''}<button class="btn primary" type="submit" style="flex:2">${bill ? 'Save' : 'Add bill'}</button></div>
    </form>`,
    onMount: (s) => syncScheduleFields(s.el),
    change: { freq: (el, ev, s) => syncScheduleFields(s.el) },
    actions: {
      del: async (el, ev, s) => {
        const pays = state.transactions.filter((t) => t.link?.kind === 'bill' && t.link.id === bill.id);
        if (!(await confirmDialog({ title: `Delete “${esc(bill.name)}”?`, message: `This permanently deletes the bill and its schedule. ${pays.length} past payment transaction(s) stay in your history as regular transactions. Tip: use <b>Archived</b> instead to keep it for reference.` }))) return;
        await commit([{ col: 'bills', del: bill.id }, ...pays.map((t) => ({ col: 'transactions', put: { ...t, link: null } })), ...state.overrides.filter((o) => o.id.startsWith(`bill:${bill.id}:`)).map((o) => ({ col: 'overrides', del: o.id }))]);
        toast('Bill deleted'); s.close();
      },
    },
    onSubmit: async (o) => {
      if (!o.name.trim()) throw new Error('Enter a bill name.');
      const rec = { ...(bill || { id: uid(), createdAt: Date.now(), autoFrom: today() }), name: o.name.trim(), amount: needMoney(o.amount, 'Amount'), spec: readSchedule(o, parseDate),
        accountId: o.accountId, categoryId: o.categoryId || null, debtId: o.debtId || null, autopay: !!o.autopay, notes: o.notes, archived: !!o.archived };
      if (rec.autopay && (!bill || !bill.autopay)) rec.autoFrom = today(); // never back-fill old occurrences
      await commit([{ col: 'bills', put: rec }]);
      toast(bill ? 'Bill updated' : 'Bill added');
    },
  });
}

export function openIncomeForm(inc = null) {
  const i = inc || { name: '', kind: 'job', amount: null, spec: { freq: 'biweekly', anchor: today() }, accountId: state.accounts.find((a) => a.type === 'bills')?.id || L.activeAccounts(state)[0]?.id, variable: false, notes: '' };
  openSheet({
    title: inc ? 'Edit income' : 'New income source',
    body: `<form>
      ${field('Name', textIn('name', i.name, { required: true, placeholder: 'e.g. Hospital — RN' }))}
      <div class="grid2">${field('Type', selectIn('kind', Object.entries(INCOME_KINDS), i.kind))}${field('Fixed or variable', selectIn('variable', [['0', 'Fixed'], ['1', 'Variable']], i.variable ? '1' : '0'))}</div>
      ${field('Paycheck amount (take-home)', moneyIn('amount', i.amount, { required: true }), 'Use the Forecast → hourly calculator to estimate. You can change single paychecks later without changing this.')}
      ${scheduleFields(i.spec, INCOME_FREQS, { anchorLabel: 'Next payday' })}
      ${field('Deposits into', selectIn('accountId', accountPairs(state, { includeArchived: !!inc }), i.accountId))}
      ${field('Notes', textIn('notes', i.notes || ''))}
      ${inc ? toggle('archived', i.archived, 'Archived (ended)', 'Archived income no longer appears in projections.') : ''}
      <div class="btn-row mt8">${inc ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button>` : ''}<button class="btn primary" type="submit" style="flex:2">${inc ? 'Save' : 'Add income'}</button></div>
    </form>`,
    onMount: (s) => syncScheduleFields(s.el),
    change: { freq: (el, ev, s) => syncScheduleFields(s.el) },
    actions: {
      del: async (el, ev, s) => {
        const pays = state.transactions.filter((t) => t.link?.kind === 'income' && t.link.id === inc.id);
        if (!(await confirmDialog({ title: `Delete “${esc(inc.name)}”?`, message: `The schedule is deleted. ${pays.length} received paycheck transaction(s) stay in your history. Tip: set an end date or archive instead.` }))) return;
        await commit([{ col: 'incomes', del: inc.id }, ...pays.map((t) => ({ col: 'transactions', put: { ...t, link: null } }))]);
        toast('Income deleted'); s.close();
      },
    },
    onSubmit: async (o) => {
      if (!o.name.trim()) throw new Error('Enter a name.');
      const rec = { ...(inc || { id: uid(), createdAt: Date.now() }), name: o.name.trim(), kind: o.kind, amount: needMoney(o.amount, 'Amount'), variable: o.variable === '1',
        spec: readSchedule(o, parseDate), accountId: o.accountId, notes: o.notes, archived: !!o.archived };
      await commit([{ col: 'incomes', put: rec }]);
      toast(inc ? 'Income updated' : 'Income added');
    },
  });
}

const occLi = (o) => `<div class="li" data-act="occ" data-key="${o.key}">
  <div class="icon-chip" style="background:${o.kind === 'income' ? 'var(--good)' : o.status === 'overdue' ? 'var(--danger)' : o.status === 'paid' ? 'var(--faint)' : 'var(--warn)'}">${initials(o.name)}</div>
  <div class="grow"><div class="t ellipsis">${esc(o.name)}</div><div class="s">${relDay(o.date)} · ${fmtD(o.date)}${o.item.autopay ? ' · autopay' : ''}${o.override ? ' · edited' : ''}</div></div>
  <div class="right"><div class="amt">${fmt(o.status === 'partial' ? o.remaining : o.amount)}</div>${L.isOpenStatus(o.status) ? `<button class="btn sm ${o.status === 'overdue' || o.status === 'missed' ? 'primary' : ''} mt8" data-act="pay" data-key="${o.key}">${o.kind === 'income' ? 'Received' : 'Pay'}</button>` : statusBadge(o.status)}</div></div>`;

export function billsTab(p) {
  const v = p.bv || 'upcoming';
  const T = today();
  let body = '';
  if (v === 'upcoming') {
    const list = L.agenda(state, addDays(T, -7), addDays(T, 45), ['bill', 'debt']).filter((o) => o.date >= T || o.status === 'paid' || o.status === 'partial');
    const due = list.filter((o) => L.isOpenStatus(o.status));
    body = `<div class="card"><div class="row between"><div><div class="muted small bold">Due in the next 45 days</div><div class="mid">${fmt(due.reduce((t, o) => t + o.remaining, 0))}</div></div><span class="badge">${due.length} bills</span></div>
      <div class="list mt8">${list.map(occLi).join('') || empty('🧾', 'No bills in this period.')}</div></div>`;
  } else if (v === 'overdue') {
    const od = L.overdueBills(state, 365);
    body = `<div class="card">${od.length ? `<div class="list">${od.map(occLi).join('')}</div>` : empty('✅', 'No overdue bills.')}</div>`;
  } else if (v === 'all') {
    const show = p.arch === '1';
    const bills = state.bills.filter((b) => !!b.archived === show).sort((a, b) => a.name.localeCompare(b.name));
    const monthly = state.bills.filter((b) => !b.archived).reduce((t, b) => t + monthlyEquivalent(b.amount, b.spec), 0);
    body = `<div class="card"><div class="row between"><div><div class="muted small bold">${show ? 'Archived bills' : 'Active bills'}</div>${!show ? `<div class="mid">${fmt(monthly)}<span class="small muted"> /month avg</span></div>` : ''}</div>
      <button class="btn sm" data-act="arch">${show ? 'Show active' : 'Show archived'}</button></div>
      <div class="list mt8">${bills.map((b) => {
        const next = L.findItem(state, 'bill', b.id) && L.occurrenceList(state, L.findItem(state, 'bill', b.id), T, addDays(T, 400))[0];
        return `<div class="li" data-act="editBill" data-id="${b.id}"><div class="icon-chip" style="background:${L.categoryById(state, b.categoryId)?.color || 'var(--accent)'}">${initials(b.name)}</div>
        <div class="grow"><div class="t ellipsis">${esc(b.name)} ${b.autopay ? '<span class="badge info">Auto</span>' : ''} ${b.debtId ? '<span class="badge accent">Debt</span>' : ''}</div><div class="s">${describe(b.spec)} · ${esc(L.accountName(state, b.accountId))}${next && !b.archived ? ` · next ${fmtD(next.date)}` : ''}</div></div>
        <div class="amt">${fmt(b.amount)}</div></div>`;
      }).join('') || empty('🧾', show ? 'No archived bills.' : 'No bills yet.')}</div></div>`;
  } else {
    const hist = state.transactions.filter((t) => t.link && (t.link.kind === 'bill' || t.link.kind === 'debt') && (!p.bill || t.link.id === p.bill)).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 300);
    body = `<div class="card">${field('Bill', selectIn('billFilter', [['', 'All bills'], ...state.bills.map((b) => [b.id, b.name]), ...state.debts.map((d) => [d.id, d.name + ' (debt)'])], p.bill || '', 'data-change="billFilter"'))}
      <div class="list">${hist.map((t) => `<div class="li" data-act="tx" data-id="${t.id}"><div class="grow"><div class="t ellipsis">${esc(t.merchant)}</div><div class="s">Paid ${fmtD(t.date, { month: 'short', day: 'numeric', year: 'numeric' })} · for ${fmtD(t.link.occ)} · ${esc(L.accountName(state, t.accountId))}${t.auto ? ' · auto' : ''}</div></div><div class="amt">${fmt(t.amount)}</div></div>`).join('') || empty('📜', 'No bill payments recorded yet.')}</div>
      ${hist.length ? `<div class="row between mt8 small"><span class="muted">Total shown</span><b>${fmt(hist.reduce((t, x) => t + x.amount, 0))}</b></div>` : ''}</div>`;
  }
  return `<div class="seg">${[['upcoming', 'Upcoming'], ['overdue', `Overdue${L.overdueBills(state).length ? ` (${L.overdueBills(state).length})` : ''}`], ['all', 'All bills'], ['history', 'History']].map(([k, l]) => `<button class="${k === v ? 'on' : ''}" data-act="bv" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="btn-row mb8" style="margin-bottom:14px"><button class="btn primary" data-act="newBill">${icon('plus')} New bill</button><button class="btn" data-act="oneTime">One-time bill</button></div>${body}`;
}

export function incomeTab(p) {
  const T = today();
  const mk = monthKey(T);
  const [ms, me] = monthRange(mk);
  const month = L.agenda(state, ms, me, ['income']).filter((o) => o.status !== 'skipped');
  const expected = month.reduce((t, o) => t + (o.status === 'received' ? o.paid : o.amount), 0);
  const actual = L.monthActuals(state, mk).income;
  const next = L.agenda(state, addDays(T, -21), addDays(T, 60), ['income']).filter((o) => o.date >= T || o.status === 'missed' || o.date >= addDays(T, -7));
  const recent = state.transactions.filter((t) => t.type === 'income').sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 15);
  return `<div class="card"><div class="grid2"><div class="stat"><div class="lbl">Received this month</div><div class="val pos money">${fmt(actual)}</div></div><div class="stat"><div class="lbl">Expected this month</div><div class="val money">${fmt(expected)}</div></div></div>
      <p class="tiny muted mt8">Expected paychecks only affect projections. Tap “Received” when money arrives — that updates the account balance and actual income.</p></div>
    <div class="card"><div class="card-h"><h2>Paychecks</h2></div><div class="list">${next.map(occLi).join('') || empty('💵', 'No paychecks scheduled.')}</div><p class="tiny muted">Tap a paycheck to change just that one (amount, date, skip).</p></div>
    <div class="card"><div class="card-h"><h2>Income sources</h2><button class="link" data-act="newIncome">+ Add</button></div>
      <div class="list">${state.incomes.slice().sort((a, b) => !!a.archived - !!b.archived).map((i) => `<div class="li" data-act="editIncome" data-id="${i.id}"><div class="icon-chip" style="background:var(--good)">${initials(i.name)}</div>
        <div class="grow"><div class="t ellipsis">${esc(i.name)} ${i.archived ? '<span class="badge">Archived</span>' : ''} ${i.variable ? '<span class="badge warn">Variable</span>' : ''}</div><div class="s">${INCOME_KINDS[i.kind] || ''} · ${describe(i.spec)} → ${esc(L.accountName(state, i.accountId))}</div></div>
        <div class="amt">${fmt(i.amount)}</div></div>`).join('') || empty('💼', 'Add each job, PRN, contract or other income.', '<button class="btn primary" data-act="newIncome">Add income</button>')}</div></div>
    <div class="card"><div class="card-h"><h2>Recent income received</h2><button class="link" data-act="addIncomeTx">+ Record other income</button></div>
      <div class="list">${recent.map((t) => `<div class="li" data-act="tx" data-id="${t.id}"><div class="grow"><div class="t ellipsis">${esc(t.merchant || 'Income')}</div><div class="s">${fmtD(t.date)} · ${esc(L.accountName(state, t.accountId))}${t.link ? '' : ' · unscheduled'}</div></div><div class="amt pos">+${fmt(t.amount)}</div></div>`).join('') || '<p class="muted small">None yet.</p>'}</div></div>`;
}

export const billActions = {
  bv: (el) => setParams({ bv: el.dataset.v }),
  arch: (el, ev, p) => setParams({ arch: p.arch === '1' ? '' : '1' }),
  newBill: () => openBillForm(),
  oneTime: () => openBillForm(null, { spec: { freq: 'once', anchor: today() } }),
  editBill: (el) => openBillForm(state.bills.find((b) => b.id === el.dataset.id)),
  newIncome: () => openIncomeForm(),
  editIncome: (el) => openIncomeForm(state.incomes.find((b) => b.id === el.dataset.id)),
};
export const billChange = { billFilter: (el) => setParams({ bill: el.value }) };
export { TX_TYPES };
