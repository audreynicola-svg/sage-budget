import { state, commit, setSettings } from '../store.js';
import { fmt, parseMoney, toInput, sum } from '../money.js';
import { today, fmt as fmtD, addMonths, parts } from '../dates.js';
import { uid, DEBT_KINDS } from '../model.js';
import { ordinal } from '../recurrence.js';
import * as L from '../ledger.js';
import { comparePlans, ASSUMPTIONS } from '../debt.js';
import { lines, chartBox } from '../charts.js';
import { esc, icon, progress, openSheet, confirmDialog, toast, field, moneyIn, textIn, dateIn, selectIn, accountPairs, needMoney, toggle, empty } from '../ui.js';
import { openTxForm } from '../forms.js';
import { setParams } from '../app.js';

const mo = (d) => (d ? fmtD(d, { month: 'short', year: 'numeric' }) : 'Never');
const yrsMo = (m) => (m == null ? '—' : m >= 12 ? `${Math.floor(m / 12)} yr ${m % 12} mo` : `${m} mo`);

function inputs(order = null) {
  return state.debts.filter((d) => !d.archived).map((d) => ({ id: d.id, name: d.name, balance: L.debtBalance(state, d), apr: d.apr || 0, minPayment: (d.minPayment || 0) + (d.extraPayment || 0), order: order ? order.indexOf(d.id) : d.order ?? 0 }));
}

function openDebtForm(debt = null) {
  const d = debt || { name: '', kind: 'credit', balance: null, startingBalance: null, apr: '', minPayment: null, spec: { freq: 'monthly', anchor: today() }, accountId: state.accounts.find((a) => a.type === 'bills')?.id, linkedAccountId: '', extraPayment: 0, schedule: true };
  const cur = debt ? L.debtBalance(state, debt) : d.balance;
  openSheet({
    title: debt ? 'Edit debt' : 'New debt',
    body: `<form>${field('Name', textIn('name', d.name, { required: true, placeholder: 'e.g. Camper loan' }))}
      ${field('Type', selectIn('kind', Object.entries(DEBT_KINDS), d.kind))}
      ${field('Credit card account (optional)', selectIn('linked', accountPairs(state, { none: 'Not tracked as an account', filter: (a) => a.type === 'credit' }), d.linkedAccountId), 'If linked, the balance comes from that card account automatically (purchases add to it, payments reduce it).')}
      <div class="grid2">${field('Current balance', moneyIn('balance', cur), 'Ignored when linked to a card account.')}${field('Starting balance', moneyIn('starting', d.startingBalance ?? cur), 'For progress tracking.')}</div>
      <div class="grid2">${field('Interest rate (APR %)', `<input name="apr" inputmode="decimal" value="${esc(d.apr)}" placeholder="e.g. 7.9">`)}${field('Minimum monthly payment', moneyIn('min', d.minPayment, { required: true }))}</div>
      <div class="grid2">${field('Next due date', dateIn('due', d.spec?.anchor || today()))}${field('Extra monthly payment', moneyIn('extra', d.extraPayment || 0), 'Planned on top of the minimum.')}</div>
      ${field('Paid from account', selectIn('accountId', accountPairs(state), d.accountId))}
      ${toggle('schedule', d.schedule !== false, 'Show payments on calendar & projections', 'Turned off automatically when a bill is linked to this debt (the bill is used instead).')}
      ${debt ? toggle('archived', d.archived, 'Archived', 'Hide a paid-off or closed debt.') : ''}
      <div class="btn-row">${debt ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button>` : ''}<button class="btn primary" style="flex:2">Save</button></div></form>`,
    actions: {
      del: async (el, ev, s) => {
        if (!(await confirmDialog({ title: `Delete “${esc(debt.name)}”?`, message: 'Payment transactions stay in your history. Bills linked to it are unlinked.' }))) return;
        await commit([{ col: 'debts', del: debt.id }, ...state.bills.filter((b) => b.debtId === debt.id).map((b) => ({ col: 'bills', put: { ...b, debtId: null } }))]);
        s.close();
      },
    },
    onSubmit: async (o) => {
      if (!o.name.trim()) throw new Error('Enter a name.');
      const apr = o.apr === '' ? 0 : Number(o.apr);
      if (!(apr >= 0 && apr < 100)) throw new Error('Enter the APR as a percentage, e.g. 7.9');
      const bal = o.linked ? 0 : needMoney(o.balance, 'Current balance', { allowZero: true });
      const rec = { ...(debt || { id: 'debt_' + uid(), order: state.debts.length }), name: o.name.trim(), kind: o.kind, linkedAccountId: o.linked || null, apr, minPayment: needMoney(o.min, 'Minimum payment', { allowZero: true }),
        extraPayment: needMoney(o.extra || '0', 'Extra payment', { allowZero: true }), accountId: o.accountId, schedule: !!o.schedule, archived: !!o.archived,
        spec: { freq: 'monthly', anchor: o.due, interval: 1, start: debt?.spec?.start || null, end: null, weekendAdjust: 'none' } };
      if (!o.linked && (!debt || bal !== L.debtBalance(state, debt))) { rec.balance = bal; rec.balanceDate = today(); rec.balanceSetAt = Date.now(); }
      const curBal = o.linked ? Math.max(0, -L.balanceOf(state, o.linked, today())) : bal;
      rec.startingBalance = o.starting ? needMoney(o.starting, 'Starting balance', { allowZero: true }) : curBal;
      await commit([{ col: 'debts', put: rec }]);
    },
  });
}

function updateBalance(d) {
  if (d.linkedAccountId) return toast('This debt follows its card account — reconcile the card account instead.', { ms: 5000 });
  openSheet({
    title: `Update ${d.name} balance`,
    body: `<form><p class="small muted" style="margin-top:0">Enter the balance from your latest statement (includes interest charged). Payments recorded after today will reduce it.</p>${field('Current balance', moneyIn('b', L.debtBalance(state, d), { cls: 'amount-input' }))}<button class="btn primary block">Save</button></form>`,
    onSubmit: async (o) => { await commit([{ col: 'debts', put: { ...d, balance: needMoney(o.b, 'Balance', { allowZero: true }), balanceDate: today(), balanceSetAt: Date.now() } }]); toast('Balance updated'); },
  });
}

export default {
  title: 'Debt',
  back: () => '#/more',
  head: () => `<button class="icon-btn" data-act="newDebt" aria-label="New debt">${icon('plus')}</button>`,
  render(p) {
    const debts = state.debts.filter((d) => !d.archived);
    if (!debts.length) return `<div class="card">${empty('🎯', 'Track credit cards, car, camper, personal, student, home-equity, BNPL and tax debts here.', '<button class="btn primary" data-act="newDebt">Add a debt</button>')}</div>${archivedList()}`;
    const strategy = state.settings.debt?.strategy || 'avalanche';
    const savedExtra = state.settings.debt?.extra || 0;
    const extra = p.x !== undefined && p.x !== '' ? Math.max(0, parseMoney(p.x) || 0) : savedExtra;
    const lump = Math.max(0, parseMoney(p.lump || '') || 0);
    const customOrder = debts.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((d) => d.id);
    const inp = inputs(customOrder);
    const cmp = comparePlans(inp, { strategy, extra, startDate: today(), lumpSums: lump ? [{ month: 1, amount: lump }] : [] });
    const total = sum(inp, (d) => d.balance);
    const start = sum(debts, (d) => d.startingBalance || 0);
    const monthly = sum(inp, (d) => d.minPayment);
    const per = new Map(cmp.plan.perDebt.map((x) => [x.id, x]));
    const n = Math.min(cmp.plan.timeline.length, Math.max(cmp.minimum.timeline.length, 2));
    const step = Math.max(1, Math.ceil(n / 40));
    const idx = Array.from({ length: Math.ceil(n / step) }, (_, i) => i * step);
    const pt = (tl, i) => (tl[i] ? tl[i].total : 0);
    const label = (i) => { const d = addMonths(today(), i); return `${fmtD(d, { month: 'short' })} ’${d.slice(2, 4)}`; };
    const sorted = debts.slice().sort((a, b) => (strategy === 'custom' ? (a.order ?? 0) - (b.order ?? 0) : (per.get(a.id)?.payoffMonth ?? 1e9) - (per.get(b.id)?.payoffMonth ?? 1e9)));
    return `<div class="card"><div class="muted small bold">Total outstanding debt</div><div class="big money">${fmt(total)}</div>
        <div class="small muted">${fmt(monthly)}/mo in scheduled payments${start ? ` · ${Math.round(((start - total) / start) * 100)}% paid off` : ''}</div>
        <div class="mt8">${progress(start ? ((start - total) / start) * 100 : 0, { invert: true })}</div></div>
      <div class="card"><div class="card-h"><h2>Payoff plan</h2><span class="badge info">Estimate</span></div>
        <div class="seg">${[['avalanche', 'Avalanche'], ['snowball', 'Snowball'], ['custom', 'Custom']].map(([k, l]) => `<button class="${k === strategy ? 'on' : ''}" data-act="strategy" data-v="${k}">${l}</button>`).join('')}</div>
        <p class="tiny muted" style="margin-top:-6px">${strategy === 'avalanche' ? 'Extra money goes to the highest interest rate first — usually the least interest.' : strategy === 'snowball' ? 'Extra money goes to the smallest balance first — quick wins.' : 'Extra money follows your order (use the arrows below).'}</p>
        <div class="grid2">${field('Extra per month (what-if)', `<input id="dx" inputmode="decimal" value="${toInput(extra)}" data-change="extra">`)}${field('One-time lump sum', `<input id="dl" inputmode="decimal" value="${p.lump || ''}" placeholder="0.00" data-change="lump">`)}</div>
        ${extra !== savedExtra ? `<div class="row mb8"><span class="badge hypo">SIMULATION</span><span class="small muted grow">Not saved — your real balances never change here.</span><button class="btn sm" data-act="saveExtra">Use as my plan</button></div>` : ''}
        <div class="grid2"><div class="stat"><div class="lbl">Debt-free</div><div class="val">${mo(cmp.plan.debtFreeDate)}</div><div class="tiny muted">${yrsMo(cmp.plan.months)}</div></div>
          <div class="stat"><div class="lbl">Total interest</div><div class="val money">${cmp.plan.stuck ? '—' : fmt(cmp.plan.totalInterest, { noCents: true })}</div><div class="tiny muted">estimated</div></div></div>
        <div class="kv small mt12"><span>Minimum payments only</span><span>${mo(cmp.minimum.debtFreeDate)} · ${cmp.minimum.stuck ? 'never paid off' : fmt(cmp.minimum.totalInterest, { noCents: true }) + ' interest'}</span>
          <span class="bold">Interest saved by this plan</span><span class="pos bold">${cmp.interestSaved != null ? fmt(cmp.interestSaved, { noCents: true }) : '—'}</span>
          <span>Time saved</span><span>${cmp.monthsSaved != null ? yrsMo(cmp.monthsSaved) : '—'}</span></div>
        ${cmp.plan.stuck ? '<div class="alert danger mt8" style="cursor:default"><div class="ai">!</div><div class="b" style="color:var(--text)">At these payments at least one debt never gets paid off (the payment doesn’t cover the interest). Increase the payment.</div></div>' : ''}
        <div class="mt12">${chartBox(lines([{ name: 'This plan', color: 'var(--accent)', points: idx.map((i) => ({ x: label(i), y: pt(cmp.plan.timeline, i) })) }, { name: 'Minimums only', color: 'var(--faint)', dashed: true, points: idx.map((i) => ({ x: label(i), y: pt(cmp.minimum.timeline, i) })) }]))}
        <div class="legend"><span><i class="dot" style="background:var(--accent)"></i>This plan</span><span><i class="dot" style="background:var(--faint)"></i>Minimums only</span></div></div></div>
      <div class="section-title">Your debts${strategy !== 'custom' ? ' · in payoff order' : ''}</div>
      ${sorted.map((d, i) => {
        const bal = L.debtBalance(state, d);
        const x = per.get(d.id);
        const prog = d.startingBalance ? ((d.startingBalance - bal) / d.startingBalance) * 100 : 0;
        const billLinked = state.bills.find((b) => b.debtId === d.id && !b.archived);
        return `<div class="card"><div class="row between"><div class="grow"><div class="bold" style="font-size:16.5px">${esc(d.name)}</div><div class="small muted">${DEBT_KINDS[d.kind] || ''} · ${d.apr || 0}% APR · ${fmt(d.minPayment)}${d.extraPayment ? ` + ${fmt(d.extraPayment)}` : ''}/mo · due the ${ordinal(parts(d.spec?.anchor || today()).d)}</div></div>
          ${strategy === 'custom' ? `<button class="icon-btn" data-act="up" data-id="${d.id}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up')}</button><button class="icon-btn" data-act="down" data-id="${d.id}" ${i === sorted.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('down')}</button>` : `<span class="badge">#${i + 1}</span>`}</div>
          <div class="row between mt8"><span class="mid money">${fmt(bal)}</span><span class="small muted">${x?.payoffDate ? 'Paid off ' + mo(x.payoffDate) : bal ? 'Not paid off' : '<span class="badge good">Paid off</span>'}</span></div>
          ${progress(prog, { invert: true })}
          <div class="kv small mt8"><span>Est. interest remaining</span><span>${x ? fmt(x.interest, { noCents: true }) : '—'}</span><span>Paid from</span><span>${esc(L.accountName(state, d.accountId))}${billLinked ? ` (bill: ${esc(billLinked.name)})` : ''}</span>${x?.negative ? '<span class="neg">Payment ≤ monthly interest</span><span></span>' : ''}</div>
          <div class="btn-row mt12"><button class="btn sm primary" data-act="pay" data-id="${d.id}">Record payment</button><button class="btn sm" data-act="bal" data-id="${d.id}">Update balance</button><button class="btn sm" data-act="edit" data-id="${d.id}">${icon('edit')}</button></div></div>`;
      }).join('')}
      ${archivedList()}
      <div class="card flat"><div class="card-h"><h2>How these estimates work</h2></div><ul class="small muted" style="padding-left:18px;margin:0">${ASSUMPTIONS.map((a) => `<li>${a}</li>`).join('')}</ul>
        <p class="tiny muted">Linked credit-card balances update from card transactions. For loans, payments you record reduce the balance in full; use “Update balance” after each statement to include interest.</p></div>`;
  },
  actions: {
    newDebt: () => openDebtForm(),
    edit: (el) => openDebtForm(state.debts.find((d) => d.id === el.dataset.id)),
    bal: (el) => updateBalance(state.debts.find((d) => d.id === el.dataset.id)),
    pay: (el) => { const d = state.debts.find((x) => x.id === el.dataset.id); openTxForm({ preset: { type: 'debtPayment', debtId: d.id, accountId: d.accountId, toAccountId: d.linkedAccountId || null, amount: d.minPayment + (d.extraPayment || 0), merchant: `${d.name} payment` }, title: 'Record debt payment' }); },
    strategy: (el) => setSettings({ debt: { strategy: el.dataset.v } }),
    saveExtra: async (el, ev, p) => { await setSettings({ debt: { extra: Math.max(0, parseMoney(p.x) || 0) } }); setParams({ x: '' }); toast('Saved as your payoff plan'); },
    up: (el) => move(el.dataset.id, -1),
    down: (el) => move(el.dataset.id, 1),
  },
  change: { extra: (el) => setParams({ x: el.value }), lump: (el) => setParams({ lump: el.value }) },
};
function archivedList() {
  const a = state.debts.filter((d) => d.archived);
  return a.length ? `<div class="card"><div class="card-h"><h2>Archived / paid off</h2></div><div class="list">${a.map((d) => `<div class="li" data-act="edit" data-id="${d.id}"><span class="grow">${esc(d.name)}</span><span class="small muted">${fmt(L.debtBalance(state, d))}</span></div>`).join('')}</div></div>` : '';
}
async function move(id, dir) {
  const list = state.debts.filter((d) => !d.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const i = list.findIndex((d) => d.id === id), j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await commit(list.map((d, k) => ({ col: 'debts', put: { ...d, order: k } })));
}
