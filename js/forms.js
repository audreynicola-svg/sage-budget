// Shared sheets used across screens: transaction editor / Quick Add, mark paid / received, occurrence editing, transfers.
import { state, commit } from './store.js';
import { fmt, toInput, parseMoney } from './money.js';
import { today, fmt as fmtD, fmtFull, addDays, diffDays } from './dates.js';
import { TX_TYPES, uid } from './model.js';
import { describe } from './recurrence.js';
import { parseDate } from './csv.js';
import * as L from './ledger.js';
import { esc, openSheet, confirmDialog, toast, field, moneyIn, textIn, dateIn, selectIn, options, accountPairs, categoryPairs, subcategoryPairs, needMoney, money, statusBadge, icon } from './ui.js';

const QUICK_TYPES = [['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer'], ['savings', 'Savings'], ['debtPayment', 'Debt pmt'], ['refund', 'Refund']];

function recentFirst(pairs, recent) {
  const r = (recent || []).filter((id) => pairs.some(([v]) => v === id));
  return [...r.map((id) => pairs.find(([v]) => v === id)), ...pairs.filter(([v]) => !r.includes(v))];
}
function merchants() {
  const seen = new Set(); const out = [];
  for (let i = state.transactions.length - 1; i >= 0 && out.length < 60; i--) {
    const m = state.transactions[i].merchant;
    if (m && !seen.has(m.toLowerCase())) { seen.add(m.toLowerCase()); out.push(m); }
  }
  return out;
}

/** Delete a transaction and anything that depends on it (goal entries, plan records). */
export function deleteTxChanges(tx) {
  const ch = [{ col: 'transactions', del: tx.id }];
  for (const e of state.goalEntries) if (e.txId === tx.id) ch.push({ col: 'goalEntries', del: e.id });
  for (const p of state.paycheckPlans) if (p.txIds?.includes(tx.id)) {
    const txIds = p.txIds.filter((x) => x !== tx.id);
    ch.push({ col: 'paycheckPlans', put: { ...p, txIds, recorded: txIds.length > 0 && p.recorded } });
  }
  return ch;
}
export async function deleteTx(tx, { confirm = true } = {}) {
  if (confirm && !(await confirmDialog({ title: 'Delete transaction?', message: `${esc(tx.merchant || TX_TYPES[tx.type])} · ${fmt(tx.amount)} on ${fmtD(tx.date)}${tx.link ? '<br><br>This transaction is a payment for a scheduled item — deleting it marks that item unpaid again.' : ''}` }))) return false;
  const copy = JSON.parse(JSON.stringify(tx));
  const entries = state.goalEntries.filter((e) => e.txId === tx.id).map((e) => ({ ...e }));
  await commit(deleteTxChanges(tx));
  toast('Transaction deleted', { action: 'Undo', onAction: () => commit([{ col: 'transactions', put: copy }, ...entries.map((e) => ({ col: 'goalEntries', put: e }))]) });
  return true;
}

function rememberRecent(tx) {
  const r = state.settings.recent || {};
  const push = (list, id) => (id ? [id, ...(list || []).filter((x) => x !== id)].slice(0, 8) : list || []);
  return { recent: { accounts: push(r.accounts, tx.accountId), categories: push(r.categories, tx.categoryId) } };
}

/** Quick Add / edit transaction. opts: {tx (edit), preset (new defaults), quick (simplified)} */
export function openTxForm(opts = {}) {
  const editing = !!opts.tx;
  const t = { type: 'expense', date: today(), amount: null, merchant: '', accountId: null, toAccountId: null, categoryId: null, subcategoryId: null, notes: '', goalId: null, debtId: null, ...(opts.tx || opts.preset || {}) };
  const recent = state.settings.recent || {};
  if (!t.accountId) t.accountId = recent.accounts?.find((id) => L.accountById(state, id) && !L.accountById(state, id).archived) || state.settings.weekly?.spendingAccountId || L.activeAccounts(state)[0]?.id;
  const sheet = openSheet({
    title: editing ? 'Edit transaction' : opts.title || 'Quick add',
    data: { type: t.type, categoryId: t.categoryId },
    render: (s) => {
      const type = s.data.type;
      const cats = recentFirst(categoryPairs(state).slice(1), recent.categories);
      const accs = recentFirst(accountPairs(state, { includeArchived: editing }), recent.accounts);
      const subs = s.data.categoryId ? L.subcategories(state, s.data.categoryId) : [];
      const goals = state.goals.filter((g) => !g.archived);
      const debts = state.debts.filter((d) => !d.archived);
      const needsTo = type === 'transfer' || type === 'savings' || type === 'debtPayment';
      return `<form id="txf">
        ${t.link ? `<div class="banner info" style="margin:0 0 12px">Linked to a scheduled ${esc(t.link.kind)} (${fmtD(t.link.occ)}). Editing keeps the link.</div>` : ''}
        ${type !== 'adjustment' ? `<div class="seg" style="flex-wrap:wrap">${QUICK_TYPES.map(([v, l]) => `<button type="button" class="${v === type ? 'on' : ''}" data-act="type" data-v="${v}">${l}</button>`).join('')}</div>` : '<div class="badge info mb8">Balance adjustment (can be negative)</div>'}
        <input type="hidden" name="type" value="${type}">
        ${moneyIn('amount', t.amount, { cls: 'amount-input', required: true, autofocus: !editing, placeholder: '$0.00' })}
        <div class="mt12">${field(type === 'income' ? 'Source' : 'Merchant / description', textIn('merchant', t.merchant, { placeholder: type === 'income' ? 'e.g. Paycheck' : 'e.g. Kroger', list: 'merch-list' }))}</div>
        <datalist id="merch-list">${merchants().map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
        ${type === 'expense' || type === 'refund' ? `
          <span class="lbl-t">Category</span>
          <div class="chips mb8">${cats.slice(0, 8).map(([v, l]) => `<button type="button" class="chip ${v === s.data.categoryId ? 'on' : ''}" data-act="cat" data-v="${v}"><i class="dot" style="background:${L.categoryById(state, v)?.color}"></i>${esc(l)}</button>`).join('')}</div>
          ${field('', selectIn('categoryId', [['', 'Uncategorized'], ...cats], s.data.categoryId, 'data-change="cat"'))}
          ${subs.length ? field('Subcategory (optional)', selectIn('subcategoryId', subcategoryPairs(state, s.data.categoryId), t.subcategoryId)) : ''}` : ''}
        <div class="grid2">
          ${field(type === 'income' || type === 'refund' ? 'Into account' : needsTo ? 'From account' : 'Account', selectIn('accountId', accs, t.accountId))}
          ${field('Date', dateIn('date', t.date))}
        </div>
        ${type === 'transfer' ? field('To account', selectIn('toAccountId', accountPairs(state, { none: 'Choose…' }), t.toAccountId)) : ''}
        ${type === 'savings' ? `<div class="grid2">${field('Savings goal', selectIn('goalId', [['', 'None'], ...goals.map((g) => [g.id, g.name])], t.goalId, 'data-change="goal"'))}${field('To account', selectIn('toAccountId', accountPairs(state, { none: 'Same account (allocate only)' }), t.toAccountId ?? goals.find((g) => g.id === t.goalId)?.accountId))}</div>` : ''}
        ${type === 'debtPayment' ? `<div class="grid2">${field('Debt', selectIn('debtId', [['', 'Choose…'], ...debts.map((d) => [d.id, d.name])], t.debtId, 'data-change="debt"'))}${field('Pays into account', selectIn('toAccountId', accountPairs(state, { none: 'None (loan)', filter: (a) => a.type === 'credit' }), t.toAccountId), 'Pick the card account for credit cards.')}</div>` : ''}
        ${field('Notes (optional)', textIn('notes', t.notes))}
        <div class="btn-row mt8">
          ${editing ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button><button type="button" class="btn" data-act="dup">${icon('copy')} Duplicate</button>` : ''}
          <button class="btn primary" type="submit" style="flex:2">${editing ? 'Save changes' : 'Add'}</button>
        </div>
        ${!editing ? '<button type="submit" name="again" value="1" class="btn ghost block mt8">Save &amp; add another</button>' : ''}
      </form>`;
    },
    actions: {
      type: (el, ev, s) => { capture(s); s.data.type = el.dataset.v; s.refresh(); },
      cat: (el, ev, s) => { capture(s); s.data.categoryId = s.data.categoryId === el.dataset.v ? null : el.dataset.v; t.subcategoryId = null; s.refresh(); },
      del: async (el, ev, s) => { if (await deleteTx(opts.tx)) s.close(); },
      dup: (el, ev, s) => { s.close(); const { id, link, createdAt, ...rest } = opts.tx; openTxForm({ preset: { ...rest, date: today() }, title: 'Duplicate transaction' }); },
    },
    change: {
      cat: (el, ev, s) => { capture(s); s.data.categoryId = el.value || null; t.subcategoryId = null; s.refresh(); },
      goal: (el, ev, s) => { capture(s); const g = L.goalById(state, el.value); t.goalId = el.value; if (g) t.toAccountId = g.accountId === t.accountId ? '' : g.accountId; s.refresh(); },
      debt: (el, ev, s) => { capture(s); const d = L.debtById(state, el.value); t.debtId = el.value; if (d) { t.toAccountId = d.linkedAccountId || ''; if (d.accountId) t.accountId = d.accountId; } s.refresh(); },
    },
    onSubmit: async (o, form, s, submitter) => {
      const type = o.type;
      const amount = needMoney(o.amount, 'Amount', { allowNeg: type === 'adjustment' });
      if (!o.date) throw new Error('Choose a date.');
      if (!L.accountById(state, o.accountId)) throw new Error('Choose an account.');
      const rec = { ...(opts.tx || {}), id: opts.tx?.id || uid(), type, amount, date: o.date, merchant: o.merchant.trim(), accountId: o.accountId, notes: o.notes.trim(),
        categoryId: null, subcategoryId: null, toAccountId: null, goalId: null, debtId: null, createdAt: opts.tx?.createdAt || Date.now() };
      if (type === 'expense' || type === 'refund') { rec.categoryId = o.categoryId || null; rec.subcategoryId = o.subcategoryId || null; }
      if (type === 'transfer') { if (!o.toAccountId) throw new Error('Choose the account to transfer to.'); if (o.toAccountId === o.accountId) throw new Error('Choose two different accounts.'); rec.toAccountId = o.toAccountId; }
      if (type === 'savings') { rec.goalId = o.goalId || null; rec.toAccountId = o.toAccountId || null; if (!rec.goalId && !rec.toAccountId) throw new Error('Choose a savings goal or destination account.'); }
      if (type === 'debtPayment') { rec.debtId = o.debtId || null; rec.toAccountId = o.toAccountId || null; if (!rec.debtId && !rec.toAccountId) throw new Error('Choose which debt this pays.'); }
      if (rec.toAccountId === rec.accountId && type !== 'savings') throw new Error('Choose two different accounts.');
      const dupe = L.findDuplicate(state, rec, opts.tx?.id);
      if (dupe && !(await confirmDialog({ title: 'Possible duplicate', message: `You already have <b>${esc(dupe.merchant || TX_TYPES[dupe.type])}</b> for ${fmt(dupe.amount)} on ${fmtD(dupe.date)} in this account. Save anyway?`, ok: 'Save anyway', danger: false }))) return false;
      const ch = [{ col: 'transactions', put: rec }];
      // keep the savings goal ledger in sync with this transaction
      const existing = state.goalEntries.find((e) => e.txId === rec.id);
      if (type === 'savings' && rec.goalId) ch.push({ col: 'goalEntries', put: { ...(existing || { id: uid(), note: 'Contribution' }), goalId: rec.goalId, date: rec.date, amount: rec.amount, txId: rec.id } });
      else if (existing) ch.push({ col: 'goalEntries', del: existing.id });
      await commit(ch, editing ? null : rememberRecent(rec));
      toast(editing ? 'Saved' : `Added ${fmt(amount)}`);
      if (submitter?.name === 'again') { s.close(); openTxForm({ preset: { type, accountId: rec.accountId, date: rec.date } }); }
    },
  });
  function capture(s) { // keep typed values when the form re-renders
    const f = s.el.querySelector('#txf'); if (!f) return;
    const v = (n) => f.elements[n]?.value;
    if (v('amount') !== undefined) { const c = parseMoney(v('amount')); t.amount = Number.isNaN(c) ? null : c; }
    for (const k of ['merchant', 'date', 'notes', 'accountId', 'toAccountId', 'goalId', 'debtId', 'subcategoryId']) if (v(k) !== undefined) t[k] = v(k);
  }
  return sheet;
}

/** Mark a scheduled occurrence as paid / received (full or partial), or link an existing transaction. */
export function openPaySheet(o, { partial = false } = {}) {
  const item = o.item;
  const isIncome = item.kind === 'income';
  const verb = isIncome ? 'received' : 'paid';
  const amt = isIncome ? o.amount : o.remaining;
  const date = o.date <= today() ? o.date : today();
  const candidates = state.transactions.filter((t) => !t.link && Math.abs(diffDays(t.date, o.date)) <= 10 && (t.accountId === item.accountId)
    && (isIncome ? t.type === 'income' : ['expense', 'debtPayment', 'transfer', 'savings'].includes(t.type))).sort((a, b) => Math.abs(a.amount - amt) - Math.abs(b.amount - amt)).slice(0, 6);
  openSheet({
    title: `${isIncome ? 'Receive' : 'Pay'}: ${item.name}`,
    body: `<form>
      <p class="muted small" style="margin-top:0">${isIncome ? 'Expected' : 'Due'} ${fmtFull(o.date)} · ${isIncome ? 'expected' : 'amount due'} ${fmt(o.amount)}${o.paid ? ` · already ${verb} ${fmt(o.paid)}` : ''}</p>
      ${field(partial ? 'Partial payment amount' : `Amount ${verb}`, moneyIn('amount', partial ? null : amt, { cls: 'amount-input', required: true }), isIncome && item.src?.variable ? 'Variable income — enter the actual amount.' : '')}
      <div class="grid2">${field(isIncome ? 'Into account' : 'From account', selectIn('accountId', accountPairs(state), item.accountId))}${field('Date', dateIn('date', date))}</div>
      ${field('Note (optional)', textIn('note'))}
      <p class="small muted">This creates the matching ${isIncome ? 'income' : item.kind === 'goal' ? 'savings' : item.debtId ? 'debt payment' : item.kind === 'transfer' ? 'transfer' : 'expense'} transaction and updates the account balance${item.debtId ? ' and debt balance' : ''}.</p>
      <button class="btn primary block" type="submit">Mark ${verb}</button>
      ${candidates.length ? `<div class="section-title">Or link an existing transaction</div><div class="list">${candidates.map((t) => `
        <div class="li" data-act="link" data-id="${t.id}"><div class="grow"><div class="t">${esc(t.merchant || TX_TYPES[t.type])}</div><div class="s">${fmtD(t.date)} · ${esc(L.accountName(state, t.accountId))}</div></div><div class="amt">${fmt(t.amount)}</div></div>`).join('')}</div>
        <p class="tiny muted">Linking uses a transaction you already entered, so the payment is not counted twice.</p>` : ''}
    </form>`,
    actions: {
      link: async (el, ev, s) => {
        const t = state.transactions.find((x) => x.id === el.dataset.id);
        const upd = { ...t, link: { kind: item.kind, id: item.id, occ: o.occ } };
        if (item.kind === 'bill' && !item.debtId && t.type === 'expense' && !t.categoryId) upd.categoryId = item.categoryId;
        if (item.debtId && t.type === 'debtPayment' && !t.debtId) upd.debtId = item.debtId;
        const ch = [{ col: 'transactions', put: upd }];
        if (item.kind === 'goal' && !state.goalEntries.some((e) => e.txId === t.id)) ch.push({ col: 'goalEntries', put: { id: uid(), goalId: item.goalId, date: t.date, amount: t.amount, txId: t.id, note: 'Linked contribution' } });
        await commit(ch);
        toast(`Linked — ${item.name} marked ${verb}`);
        s.close();
      },
    },
    onSubmit: async (f) => {
      const amount = needMoney(f.amount, 'Amount');
      if (L.paidFor(state, item.kind, item.id, o.occ) >= o.amount && !isIncome && o.amount > 0) throw new Error('This is already fully paid.');
      if (isIncome && o.status === 'received' && !(await confirmDialog({ title: 'Already received', message: 'This paycheck is already marked received. Add another deposit for it?', ok: 'Add deposit', danger: false }))) return false;
      const p = L.buildPayment(state, o, { amount, date: f.date, accountId: f.accountId, note: f.note });
      const ch = [{ col: 'transactions', put: p.tx }];
      if (p.goalEntry) ch.push({ col: 'goalEntries', put: p.goalEntry });
      await commit(ch);
      toast(`${item.name} marked ${verb}`);
    },
  });
}

/** Details for one occurrence with all actions. */
export function openOccurrenceSheet(key, { onEditSeries } = {}) {
  const [kind, id, occ] = key.split(':');
  openSheet({
    title: 'Scheduled item',
    render: () => {
      const item = L.findItem(state, kind, id);
      if (!item) return '<p class="muted">This item no longer exists.</p>';
      const o = L.occurrenceList(state, item, addDays(occ, -60), addDays(occ, 120)).find((x) => x.occ === occ);
      if (!o) return '<p class="muted">This occurrence is outside the schedule.</p>';
      const pays = L.paymentsFor(state, kind, id, occ);
      const isIncome = kind === 'income';
      const open = o.status !== 'paid' && o.status !== 'received' && o.status !== 'skipped';
      return `<div class="row between"><div><div class="mid">${esc(item.name)}</div><div class="muted small">${describe(item.spec)}</div></div>${statusBadge(o.status)}</div>
        <div class="kv mt12"><span>${isIncome ? 'Expected date' : 'Due date'}</span><span>${fmtFull(o.date)}${o.override?.date ? ' <span class="badge info">moved</span>' : ''}</span>
          <span>${isIncome ? 'Expected amount' : 'Amount'}</span><span>${fmt(o.amount)}${o.override?.amount != null ? ' <span class="badge info">edited</span>' : ''}</span>
          <span>${isIncome ? 'Received' : 'Paid so far'}</span><span>${fmt(o.paid)}</span>
          ${!isIncome ? `<span>Remaining</span><span>${fmt(o.remaining)}</span>` : ''}
          <span>Account</span><span>${esc(L.accountName(state, item.accountId))}</span>
          ${item.autopay ? '<span>Payment</span><span>Automatic</span>' : ''}</div>
        ${o.override?.note ? `<p class="small muted">${esc(o.override.note)}</p>` : ''}
        <div class="btn-row mt16">
          ${open ? `<button class="btn primary" data-act="pay">${isIncome ? 'Mark received' : 'Mark paid'}</button>` : ''}
          ${open && !isIncome ? '<button class="btn" data-act="partial">Partial payment</button>' : ''}
        </div>
        ${pays.length ? `<div class="section-title">${isIncome ? 'Deposits' : 'Payments'}</div><div class="list">${pays.map((t) => `<div class="li" data-act="tx" data-id="${t.id}"><div class="grow"><div class="t">${fmtD(t.date)}</div><div class="s">${esc(L.accountName(state, t.accountId))}${t.notes ? ' · ' + esc(t.notes) : ''}</div></div><div class="amt">${fmt(t.amount)}</div></div>`).join('')}</div>
          <button class="btn danger block mt8" data-act="unpay">${isIncome ? 'Mark not received' : 'Mark unpaid'} (delete ${pays.length > 1 ? 'payments' : 'payment'})</button>` : ''}
        <div class="section-title">Change only this ${isIncome ? 'paycheck' : 'occurrence'}</div>
        <form id="ovf"><div class="grid2">${field('Amount', moneyIn('amount', o.amount))}${field('Date', dateIn('date', o.date))}</div>${field('Note', textIn('note', o.override?.note || ''))}
          <div class="btn-row"><button type="button" class="btn" data-act="saveov">Save for this one only</button>${o.override ? '<button type="button" class="btn ghost" data-act="clearov">Reset</button>' : ''}</div></form>
        <div class="btn-row mt12"><button class="btn" data-act="skip">${o.status === 'skipped' ? 'Un-skip' : 'Skip this one'}</button>${onEditSeries ? '<button class="btn" data-act="series">Edit whole series</button>' : ''}</div>
        <p class="tiny muted mt8">Changes here never affect other ${isIncome ? 'paychecks' : 'occurrences'} in the schedule.</p>`;
    },
    actions: {
      pay: () => { const item = L.findItem(state, kind, id); const o = L.occurrenceList(state, item, addDays(occ, -60), addDays(occ, 120)).find((x) => x.occ === occ); openPaySheet(o); },
      partial: () => { const item = L.findItem(state, kind, id); const o = L.occurrenceList(state, item, addDays(occ, -60), addDays(occ, 120)).find((x) => x.occ === occ); openPaySheet(o, { partial: true }); },
      tx: (el) => openTxForm({ tx: state.transactions.find((t) => t.id === el.dataset.id) }),
      unpay: async () => {
        const pays = L.paymentsFor(state, kind, id, occ);
        if (!(await confirmDialog({ title: 'Mark as unpaid?', message: `This deletes ${pays.length} linked transaction(s) totaling ${fmt(pays.reduce((t, x) => t + x.amount, 0))} and restores the account balance.` }))) return;
        await commit(pays.flatMap((t) => deleteTxChanges(t)));
        toast('Marked unpaid');
      },
      saveov: async (el, ev, s) => {
        const f = s.el.querySelector('#ovf');
        const amount = needMoney(f.elements.amount.value, 'Amount', { allowZero: true });
        const date = f.elements.date.value;
        if (!date) throw new Error('Choose a date.');
        const oid = L.overrideId(kind, id, occ);
        const prev = state.overrides.find((x) => x.id === oid) || {};
        const item = L.findItem(state, kind, id);
        await commit([{ col: 'overrides', put: { ...prev, id: oid, kind, sourceId: id, occ, amount: amount === item.amount ? null : amount, date: date === occ ? null : date, note: f.elements.note.value.trim() } }]);
        toast('Updated this occurrence only');
      },
      clearov: async () => { const oid = L.overrideId(kind, id, occ); const prev = state.overrides.find((x) => x.id === oid); if (!prev) return; await commit([{ col: 'overrides', put: { ...prev, amount: null, date: null, note: '', skip: false } }]); },
      skip: async () => {
        const oid = L.overrideId(kind, id, occ);
        const prev = state.overrides.find((x) => x.id === oid) || { id: oid, kind, sourceId: id, occ };
        await commit([{ col: 'overrides', put: { ...prev, skip: !prev.skip } }]);
      },
      series: (el, ev, s) => { s.close(); onEditSeries?.(kind, id); },
    },
  });
}

export function openTransferSheet(preset = {}) {
  openSheet({
    title: 'Transfer between accounts',
    body: `<form>
      ${field('Amount', moneyIn('amount', preset.amount ?? null, { cls: 'amount-input', required: true, autofocus: true }))}
      <div class="grid2">${field('From', selectIn('from', accountPairs(state), preset.from))}${field('To', selectIn('to', accountPairs(state), preset.to || L.activeAccounts(state)[1]?.id))}</div>
      ${field('Date', dateIn('date', preset.date || today()))}
      ${field('Note', textIn('note', preset.note || ''))}
      <p class="small muted">Transfers move money between your accounts. They are never counted as income or spending.</p>
      <button class="btn primary block" type="submit">Transfer</button></form>`,
    onSubmit: async (o) => {
      const amount = needMoney(o.amount, 'Amount');
      if (o.from === o.to) throw new Error('Choose two different accounts.');
      const to = L.accountById(state, o.to);
      const type = to.type === 'credit' ? 'debtPayment' : 'transfer';
      const debt = type === 'debtPayment' ? state.debts.find((d) => d.linkedAccountId === to.id) : null;
      await commit([{ col: 'transactions', put: { id: uid(), type, amount, date: o.date, accountId: o.from, toAccountId: o.to, debtId: debt?.id || null, merchant: o.note.trim() || (type === 'debtPayment' ? `Payment to ${to.name}` : `Transfer to ${to.name}`), notes: '', createdAt: Date.now() } }]);
      toast(`Moved ${fmt(amount)}`);
    },
  });
}

export { options, toInput, parseDate, money };
