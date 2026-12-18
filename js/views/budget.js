import { state, commit, setSettings } from '../store.js';
import { fmt, sum } from '../money.js';
import { today, addDays, fmt as fmtD, relDay, monthKey, addMonthKey, fmtMonth, monthRange, diffDays, WEEKDAYS, startOfWeek, endOfMonth } from '../dates.js';
import { uid } from '../model.js';
import * as L from '../ledger.js';
import { buildPaycheckPlan } from '../planner.js';
import { project } from '../projection.js';
import { esc, icon, money, progress, openSheet, confirmDialog, toast, field, moneyIn, textIn, selectIn, accountPairs, categoryPairs, needMoney, statusBadge, empty, toggle, weekdayPairs, optMoney } from '../ui.js';
import { openTxForm, deleteTxChanges } from '../forms.js';
import { setParams } from '../app.js';
import { billsTab, incomeTab, billActions, billChange } from './bills.js';

const TABS = [['paychecks', 'Paychecks'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['bills', 'Bills'], ['income', 'Income']];

// ======================= Paycheck planner =======================
function paychecksTab() {
  const plan = buildPaycheckPlan(state);
  const method = state.settings.planner?.method || 'jit';
  const cur = plan.current.length ? `<div class="card"><div class="card-h"><h2>Before the next payday</h2></div>
    ${plan.current.map((c) => {
      const a = L.accountById(state, c.accountId);
      return `<div class="li static"><div class="grow"><div class="t">${esc(a.name)}</div><div class="s">Balance ${fmt(c.balance)} · cushion <a href="#" data-act="cushion" data-id="${a.id}">${fmt(c.cushion)}</a> · due before payday ${fmt(c.dueBefore)}</div></div>
        <div class="right">${c.short > 0 ? `<span class="badge danger">Short ${fmt(c.short)}</span>` : `<span class="badge good">OK · ${fmt(c.available)} spare</span>`}</div></div>`;
    }).join('')}</div>` : '';
  const groups = plan.groups.map((g) => groupCard(g)).join('');
  return `<div class="seg"><button class="${method === 'jit' ? 'on' : ''}" data-act="method" data-v="jit">Just-in-time</button><button class="${method === 'even' ? 'on' : ''}" data-act="method" data-v="even">Even (sinking fund)</button></div>
    <p class="small muted" style="margin:-6px 4px 14px">${method === 'jit' ? 'Each paycheck covers the bills due before the next payday, and sets aside extra early when a later paycheck can’t cover its bills alone.' : 'Each paycheck also sets aside an equal share of the next 12 months of bills, so big and annual bills are funded gradually.'}</p>
    ${cur}${groups || `<div class="card">${empty('💵', 'Add your income sources to plan each paycheck.', '<a class="btn primary" href="#/budget?tab=income">Add income</a>')}</div>`}`;
}

function groupCard(g) {
  const T = today();
  const status = g.recorded ? '<span class="badge good">Recorded</span>' : g.received ? '<span class="badge good">Received</span>' : g.date < T ? '<span class="badge warn">Not received</span>' : '<span class="badge info">Expected</span>';
  return `<div class="card" id="pc-${g.date}">
    <div class="row between"><div><div class="small muted bold">${relDay(g.date)} · ${fmtD(g.date, { weekday: 'short', month: 'short', day: 'numeric' })}</div><div class="mid">${fmt(g.total)}</div></div>${status}</div>
    <div class="small muted">${g.occs.map((o) => `${esc(o.name)} ${fmt(o.status === 'received' ? o.paid : o.remaining)}`).join(' + ')} · covers ${fmtD(g.date)}–${fmtD(g.end)}</div>
    <div class="divider"></div>
    ${g.lines.map((l) => `<div class="li" data-act="override" data-date="${g.date}" data-key="${l.key}">
      <div class="grow"><div class="t">${esc(l.label)}</div><div class="s">${l.kind === 'bills' ? `${l.needs.length} bill${l.needs.length === 1 ? '' : 's'} due ${fmt(l.dueTotal)}${l.reserve > 0 ? ` · sets aside ${fmt(l.reserve)}` : ''}` : l.note ? esc(l.note) : ''}${l.overridden ? ` · <span class="warn-t">adjusted (suggested ${fmt(l.recommended)})</span>` : ''}</div>
      ${l.kind === 'bills' && l.needs.length ? `<div class="tiny faint mt8">${l.needs.slice(0, 6).map((o) => `${esc(o.name)} ${fmtD(o.date)}`).join(' · ')}${l.needs.length > 6 ? ' …' : ''}</div>` : ''}</div>
      <div class="amt">${fmt(l.value)}</div></div>`).join('')}
    <div class="row between mt8"><span class="bold">Left over</span><span class="mid money ${g.leftover < 0 ? 'neg' : 'pos'}">${fmt(g.leftover)}</span></div>
    ${g.leftover > 0 ? '<p class="tiny muted">Unallocated money stays where the paycheck lands. Tap a line to put more toward savings, spending or debt.</p>' : ''}
    ${g.warnings.map((w) => `<div class="alert ${w.type === 'bills' && w.belowZero ? 'danger' : 'warn'}" style="cursor:default"><div class="ai">!</div><div class="b" style="color:var(--text)">${esc(w.text.replace(/(\d+\.\d\d)/g, (x) => fmt(Math.round(parseFloat(x) * 100))))}</div></div>`).join('')}
    ${g.transfers.length ? `<div class="section-title" style="margin-top:12px">Moves to make</div>${g.transfers.map((m) => `<div class="row small mb8">${icon('transfer')}<span class="grow">${m.kind === 'debt' ? `Pay ${esc(L.debtById(state, m.debtId)?.name || 'debt')} from ${esc(L.accountName(state, m.from))}` : `${esc(L.accountName(state, m.from))} → ${esc(L.accountName(state, m.to))}`}</span><b>${fmt(m.amount)}</b></div>`).join('')}` : ''}
    <div class="btn-row mt8">${g.recorded ? `<button class="btn" data-act="unrecord" data-date="${g.date}">Undo recorded moves</button>` : g.transfers.length ? `<button class="btn primary" data-act="record" data-date="${g.date}">Record these moves</button>` : ''}
    ${Object.keys(g.overrides).length ? `<button class="btn ghost" data-act="resetPlan" data-date="${g.date}">Reset to suggested</button>` : ''}</div>
  </div>`;
}

const plannerActions = {
  method: (el) => setSettings({ planner: { method: el.dataset.v } }),
  cushion: (el) => {
    const a = L.accountById(state, el.dataset.id);
    openSheet({
      title: `Cushion for ${a.name}`, body: `<form>${field('Minimum cushion', moneyIn('c', a.minCushion || 0), 'The planner keeps at least this much in the account. Low-balance alerts use it too.')}<button class="btn primary block">Save</button></form>`,
      onSubmit: async (o) => { await commit([{ col: 'accounts', put: { ...a, minCushion: needMoney(o.c, 'Cushion', { allowZero: true }) } }]); },
    });
  },
  override: (el) => {
    const date = el.dataset.date, key = el.dataset.key;
    const g = buildPaycheckPlan(state).groups.find((x) => x.date === date);
    const line = g?.lines.find((l) => l.key === key);
    if (!line) return;
    openSheet({
      title: line.label,
      body: `<form><p class="small muted" style="margin-top:0">Suggested: <b>${fmt(line.recommended)}</b>${line.kind === 'bills' ? ` (bills due this period ${fmt(line.dueTotal)})` : ''}</p>
        ${field('Amount for this paycheck', moneyIn('amt', line.value, { cls: 'amount-input' }))}
        <p class="tiny muted">Changing this only affects the ${fmtD(date)} paycheck. If it causes a shortfall later, you’ll see a warning.</p>
        <div class="btn-row"><button type="button" class="btn" data-act="reset">Use suggested</button><button class="btn primary">Save</button></div></form>`,
      actions: { reset: async (b, ev, s) => { await saveOverride(date, key, undefined); s.close(); } },
      onSubmit: async (o) => saveOverride(date, key, needMoney(o.amt, 'Amount', { allowZero: true })),
    });
  },
  resetPlan: async (el) => { const p = state.paycheckPlans.find((x) => x.id === el.dataset.date); if (p) await commit([{ col: 'paycheckPlans', put: { ...p, overrides: {} } }]); },
  record: async (el) => {
    const date = el.dataset.date;
    const g = buildPaycheckPlan(state).groups.find((x) => x.date === date);
    if (!g || g.recorded) return;
    if (!g.received && !(await confirmDialog({ title: 'Paycheck not received yet', message: 'This paycheck isn’t marked received. Record the moves anyway (dated on payday)?', ok: 'Record anyway', danger: false }))) return;
    const ch = [], txIds = [];
    const d = g.date;
    for (const m of g.transfers) {
      const id = uid();
      const tx = { id, date: d, amount: m.amount, accountId: m.from, toAccountId: m.to, merchant: `Paycheck plan: ${m.label}`, notes: '', createdAt: Date.now(), categoryId: null, goalId: null, debtId: null, link: null, planDate: g.date };
      if (m.kind === 'goal') {
        tx.type = 'savings'; tx.goalId = m.goalId;
        const occ = m.occs?.find((o) => !state.transactions.some((t) => t.link?.kind === 'goal' && t.link.id === m.goalId && t.link.occ === o.occ));
        if (occ) tx.link = { kind: 'goal', id: m.goalId, occ: occ.occ };
        ch.push({ col: 'goalEntries', put: { id: uid(), goalId: m.goalId, date: d, amount: m.amount, txId: id, note: 'Paycheck plan' } });
      } else if (m.kind === 'debt') { tx.type = 'debtPayment'; tx.debtId = m.debtId; }
      else tx.type = 'transfer';
      if (tx.type === 'transfer' && (!tx.toAccountId || tx.toAccountId === tx.accountId)) continue;
      ch.push({ col: 'transactions', put: tx }); txIds.push(id);
    }
    const prev = state.paycheckPlans.find((x) => x.id === date) || { id: date, overrides: {} };
    ch.push({ col: 'paycheckPlans', put: { ...prev, recorded: true, txIds } });
    await commit(ch);
    toast(`Recorded ${txIds.length} move${txIds.length === 1 ? '' : 's'}`);
  },
  unrecord: async (el) => {
    const p = state.paycheckPlans.find((x) => x.id === el.dataset.date);
    if (!p) return;
    if (!(await confirmDialog({ title: 'Undo recorded moves?', message: 'The transfers created for this paycheck will be deleted and balances restored.', ok: 'Undo moves' }))) return;
    const txs = state.transactions.filter((t) => p.txIds?.includes(t.id));
    await commit([...txs.flatMap((t) => deleteTxChanges(t)).filter((c) => c.col !== 'paycheckPlans'), { col: 'paycheckPlans', put: { ...p, recorded: false, txIds: [] } }]);
  },
};
async function saveOverride(date, key, value) {
  const prev = state.paycheckPlans.find((x) => x.id === date) || { id: date, overrides: {}, recorded: false, txIds: [] };
  const overrides = { ...prev.overrides };
  if (value === undefined) delete overrides[key]; else overrides[key] = value;
  await commit([{ col: 'paycheckPlans', put: { ...prev, overrides } }]);
}

// ======================= Weekly =======================
function weeklyTab(p) {
  const T = today();
  const wk = p.wk || L.weekBounds(state, T).start;
  const w = L.weeklyStatus(state, wk);
  const W = state.settings.weekly;
  const thisWeek = wk === L.weekBounds(state, T).start;
  return `<div class="card">
    <div class="cal-head"><button class="icon-btn" data-act="wprev" aria-label="Previous week">${icon('left')}</button><div class="center"><div class="bold">${fmtD(w.start)} – ${fmtD(w.end)}</div><div class="tiny muted">${thisWeek ? 'This week' : w.start > T ? 'Future week' : 'Past week'}</div></div><button class="icon-btn" data-act="wnext" aria-label="Next week">${icon('right')}</button></div>
    ${W.total > 0 ? `<div class="row between mt8"><div><div class="big money ${w.remaining < 0 ? 'neg' : ''}">${fmt(w.remaining)}</div><div class="small muted">remaining of ${fmt(w.totalAvailable)}${w.totalCarry ? ` (incl. ${fmt(w.totalCarry, { sign: true })} rolled over)` : ''}</div></div>
      <div class="right"><div class="small muted">Spent</div><div class="mid money">${fmt(w.spent)}</div><div class="tiny muted">${Math.round(w.pct)}% used</div></div></div>
      <div class="mt12">${progress(w.pct)}</div>${thisWeek ? `<p class="small muted mt8">${w.daysLeft} day${w.daysLeft === 1 ? '' : 's'} left · about ${fmt(Math.max(0, Math.round(w.remaining / Math.max(1, w.daysLeft))))} per day</p>` : ''}` : empty('🗓️', 'Set a weekly spending allowance to start.', '<button class="btn primary" data-act="weeklySettings">Set up weekly budget</button>')}
  </div>
  ${W.total > 0 ? `<div class="card"><div class="card-h"><h2>Categories</h2><button class="link" data-act="weeklyLines">Edit amounts</button></div>
    ${w.lines.map((l) => {
      const c = L.categoryById(state, l.categoryId);
      return `<div class="prog-row" data-act="wcat" data-id="${l.categoryId}" data-wk="${w.start}" style="cursor:pointer">
        <div class="row between"><span class="bold"><i class="dot" style="background:${c?.color}"></i> ${esc(c?.name || '?')}</span><span class="money ${l.remaining < 0 ? 'neg' : ''}">${fmt(l.remaining)} left</span></div>
        ${progress(l.pct)}<div class="row between tiny muted mt8"><span>Spent ${fmt(l.spent)} of ${fmt(l.available)}${l.carry ? ` (${fmt(l.carry, { sign: true })} carried)` : ''}</span><span>${Math.round(l.pct)}%</span></div></div>`;
    }).join('')}
    <div class="prog-row" data-act="wcat" data-id="_other" data-wk="${w.start}" style="cursor:pointer"><div class="row between"><span class="bold"><i class="dot" style="background:var(--faint)"></i> Everything else</span><span class="money ${w.otherRemaining < 0 ? 'neg' : ''}">${fmt(w.otherRemaining)} left</span></div>
      ${progress(w.otherAvailable > 0 ? (w.otherSpent / w.otherAvailable) * 100 : w.otherSpent > 0 ? 100 : 0)}<div class="tiny muted mt8">Unassigned allowance ${fmt(w.unassigned)} · spent ${fmt(w.otherSpent)} in other categories</div></div>
  </div>` : ''}
  <div class="card"><div class="card-h"><h2>Weekly settings</h2><button class="link" data-act="weeklySettings">Edit</button></div>
    <div class="kv"><span>Weekly allowance</span><span>${fmt(W.total)}</span><span>Week starts on</span><span>${WEEKDAYS[state.settings.weekStartDay || 0]}</span>
    <span>Unused money</span><span>${W.rollover ? 'Rolls forward' : 'Resets each week'}</span><span>Spending account</span><span>${esc(L.accountName(state, W.spendingAccountId))}</span></div>
    <p class="tiny muted mt8">Counts expenses (minus refunds) in every account, except bill payments and categories marked “not weekly spending” (like Bills). Transfers, savings and debt payments never count.</p></div>`;
}

const weeklyActions = {
  wprev: (el, ev, p) => setParams({ wk: addDays(p.wk || L.weekBounds(state).start, -7) }),
  wnext: (el, ev, p) => setParams({ wk: addDays(p.wk || L.weekBounds(state).start, 7) }),
  wcat: (el) => {
    const wk = el.dataset.wk, id = el.dataset.id;
    const lineIds = new Set(state.settings.weekly.lines.map((l) => l.categoryId));
    const txs = state.transactions.filter((t) => t.date >= wk && t.date <= addDays(wk, 6) && L.countsWeekly(state, t) && (id === '_other' ? !lineIds.has(t.categoryId) : t.categoryId === id)).sort((a, b) => (a.date < b.date ? 1 : -1));
    openSheet({ title: id === '_other' ? 'Other spending this week' : L.categoryName(state, id), render: () => txs.length ? `<div class="list">${txs.map((t) => `<div class="li" data-act="tx" data-id="${t.id}"><div class="grow"><div class="t ellipsis">${esc(t.merchant || 'Expense')}</div><div class="s">${fmtD(t.date)} · ${esc(L.categoryName(state, t.categoryId))}</div></div><div class="amt">${fmt(L.spendAmount(t))}</div></div>`).join('')}</div>` : '<p class="muted">No transactions.</p>',
      actions: { tx: (b) => openTxForm({ tx: state.transactions.find((t) => t.id === b.dataset.id) }) } });
  },
  weeklySettings: () => {
    const W = state.settings.weekly;
    openSheet({
      title: 'Weekly spending budget',
      body: `<form>${field('Total weekly allowance', moneyIn('total', W.total, { cls: 'amount-input' }))}
        ${field('Budget week starts on', selectIn('ws', weekdayPairs(), state.settings.weekStartDay || 0))}
        ${field('Everyday spending account', selectIn('acc', accountPairs(state, { none: 'None' }), W.spendingAccountId), 'Used for projections and the paycheck planner’s spending transfer.')}
        ${toggle('rollover', W.rollover, 'Roll unused money forward', 'Leftover (or overspent) amounts carry into next week. Off = every week starts fresh.')}
        <button class="btn primary block">Save</button></form>`,
      onSubmit: async (o) => {
        const total = needMoney(o.total, 'Weekly allowance', { allowZero: true });
        const ws = +o.ws;
        const rolloverStart = o.rollover ? (W.rollover && W.rolloverStart ? W.rolloverStart : startOfWeek(today(), ws)) : null;
        await commit([], { weekStartDay: ws, weekly: { total, spendingAccountId: o.acc || null, rollover: !!o.rollover, rolloverStart } });
        toast('Weekly budget saved');
      },
    });
  },
  weeklyLines: () => {
    const draft = state.settings.weekly.lines.map((l) => ({ ...l }));
    openSheet({
      title: 'Category amounts',
      data: { draft },
      render: (s) => {
        const tot = sum(s.data.draft, (l) => l.amount || 0);
        const W = state.settings.weekly.total;
        const used = new Set(s.data.draft.map((l) => l.categoryId));
        return `<form id="wl"><p class="small muted" style="margin-top:0">Split your ${fmt(W)} weekly allowance. Categories don’t all need a limit.</p>
          ${s.data.draft.map((l, i) => `<div class="row mb8"><div class="grow">${selectIn('cat' + i, categoryPairs(state, { none: 'Choose…' }).filter(([v]) => !v || v === l.categoryId || !used.has(v)), l.categoryId, `data-change="cat" data-i="${i}"`)}</div><div style="width:120px">${moneyIn('amt' + i, l.amount)}</div><button type="button" class="icon-btn" data-act="rm" data-i="${i}" aria-label="Remove">${icon('trash')}</button></div>`).join('')}
          <button type="button" class="btn block" data-act="add">${icon('plus')} Add category</button>
          <div class="kv mt12"><span>Assigned</span><span>${fmt(tot)}</span><span>Unassigned (“everything else”)</span><span class="${W - tot < 0 ? 'neg' : ''}">${fmt(W - tot)}</span></div>
          ${W - tot < 0 ? '<p class="small neg">Category amounts are more than the weekly total — the total will be raised to match when you save.</p>' : ''}
          <button class="btn primary block mt12">Save</button></form>`;
      },
      actions: {
        add: (b, ev, s) => { grab(s); s.data.draft.push({ categoryId: '', amount: 0 }); s.refresh(); },
        rm: (b, ev, s) => { grab(s); s.data.draft.splice(+b.dataset.i, 1); s.refresh(); },
      },
      change: { cat: (b, ev, s) => { grab(s); s.refresh(); } },
      onSubmit: async (o, f, s) => {
        grab(s);
        const lines = s.data.draft.filter((l) => l.categoryId && l.amount > 0);
        const tot = sum(lines, (l) => l.amount);
        await setSettings({ weekly: { lines, total: Math.max(state.settings.weekly.total, tot) } });
        toast('Weekly categories saved');
      },
    });
    function grab(s) {
      const f = s.el.querySelector('#wl');
      s.data.draft.forEach((l, i) => { if (f.elements['cat' + i]) { l.categoryId = f.elements['cat' + i].value; l.amount = optMoney(f.elements['amt' + i].value) || 0; } });
    }
  },
};

// ======================= Monthly =======================
const SECTIONS = { income: 'Income', fixed: 'Fixed expenses (bills)', variable: 'Variable expenses', weekly: 'Weekly spending', savings: 'Savings', debt: 'Debt payments', oneTime: 'One-time expenses' };

function lineNumbers(line, mk) {
  const [ms, me] = monthRange(mk);
  const T = today();
  const r = line.ref || {};
  const txIn = state.transactions.filter((t) => t.date >= ms && t.date <= me);
  let actual = 0, projected = null;
  const occs = (kinds) => L.agenda(state, ms, me, kinds).filter((o) => o.id === r.id && o.status !== 'skipped');
  switch (r.type) {
    case 'income': actual = sum(txIn.filter((t) => t.type === 'income' && t.link?.id === r.id), (t) => t.amount); projected = sum(occs(['income']), (o) => (o.status === 'received' ? o.paid : o.status === 'missed' ? 0 : o.amount)); break;
    case 'bill': actual = sum(txIn.filter((t) => t.link?.kind === 'bill' && t.link.id === r.id), (t) => t.amount); projected = sum(occs(['bill']), (o) => Math.max(o.amount, o.paid)); break;
    case 'debtSched': actual = sum(txIn.filter((t) => t.type === 'debtPayment' && t.debtId === r.id), (t) => t.amount); projected = Math.max(actual, sum(occs(['debt']), (o) => o.amount)); break;
    case 'goal': actual = sum(txIn.filter((t) => t.type === 'savings' && t.goalId === r.id), (t) => t.amount); projected = Math.max(actual, sum(occs(['goal']), (o) => o.amount)); break;
    case 'category': actual = sum(txIn.filter((t) => L.isSpendingType(t.type) && t.categoryId === r.id && t.link?.kind !== 'bill'), L.spendAmount); break;
    case 'weekly': actual = sum(txIn.filter((t) => L.countsWeekly(state, t)), L.spendAmount); {
      const left = me < T ? 0 : Math.max(0, diffDays(T > ms ? T : ms, me) + 1);
      projected = actual + Math.round(((state.settings.weekly.total || 0) * left) / 7);
    } break;
    default: actual = line.actual || 0;
  }
  if (projected === null) projected = me < T ? actual : Math.max(actual, line.planned);
  return { actual, projected };
}

function generateLines(mk) {
  const [ms, me] = monthRange(mk);
  const lines = [];
  const add = (section, name, planned, ref = null) => lines.push({ id: uid(), section, name, planned, ref });
  const ag = L.agenda(state, ms, me).filter((o) => o.status !== 'skipped');
  const group = (kind, f = () => true) => { const m = new Map(); for (const o of ag.filter((x) => x.kind === kind && f(x))) { const e = m.get(o.id) || { name: o.name, amt: 0 }; e.amt += o.amount; m.set(o.id, e); } return m; };
  for (const [id, e] of group('income')) add('income', e.name, e.amt, { type: 'income', id });
  for (const [id, e] of group('bill', (o) => !o.item.debtId)) add('fixed', e.name, e.amt, { type: 'bill', id });
  for (const [id, e] of group('bill', (o) => o.item.debtId)) add('debt', e.name, e.amt, { type: 'bill', id });
  for (const [id, e] of group('debt')) add('debt', e.name, e.amt, { type: 'debtSched', id });
  for (const [id, e] of group('goal')) add('savings', e.name, e.amt, { type: 'goal', id: L.findItem(state, 'goal', id)?.goalId || id });
  const W = state.settings.weekly;
  if (W.total > 0) add('weekly', 'Weekly spending allowance', Math.round((W.total * (diffDays(ms, me) + 1)) / 7), { type: 'weekly' });
  const weeklyCats = new Set(W.lines.map((l) => l.categoryId));
  for (const c of state.categories) if (!c.archived && !c.parentId && c.monthlyLimit && !weeklyCats.has(c.id)) add('variable', c.name, c.monthlyLimit, { type: 'category', id: c.id });
  return lines;
}

function monthlyTab(p) {
  const T = today();
  const mk = p.mo || monthKey(T);
  const [ms, me] = monthRange(mk);
  const planRec = state.monthPlans.find((x) => x.id === mk);
  const lines = planRec ? planRec.lines : generateLines(mk);
  const rows = lines.map((l) => ({ ...l, ...lineNumbers(l, mk) }));
  const bySec = (s) => rows.filter((r) => r.section === s);
  const tot = (s, k) => sum(bySec(s), (r) => r[k]);
  const outSecs = ['fixed', 'variable', 'weekly', 'savings', 'debt', 'oneTime'];
  const col = (k) => tot('income', k) - sum(outSecs, (s) => tot(s, k));
  const startBal = L.totals(state, addDays(ms, -1)).available;
  let endBal, endLabel;
  if (me < T) { endBal = L.totals(state, me).available; endLabel = 'Ending balance (actual)'; }
  else { const pr = project(state, { from: T, to: me }); endBal = pr.days[pr.days.length - 1].available; endLabel = 'Ending balance (projected)'; }
  const prevPlan = state.monthPlans.find((x) => x.id === addMonthKey(mk, -1));
  return `<div class="card"><div class="cal-head"><button class="icon-btn" data-act="mprev" aria-label="Previous month">${icon('left')}</button><h2>${fmtMonth(mk)}</h2><button class="icon-btn" data-act="mnext" aria-label="Next month">${icon('right')}</button></div>
    ${planRec ? `<div class="row wrap gap4"><span class="badge accent">Saved plan</span>${planRec.copiedFrom ? `<span class="badge">Copied from ${fmtMonth(planRec.copiedFrom)}</span>` : ''}</div>` : `<div class="banner info" style="margin:6px 0 0"><span class="grow small">Showing an automatic plan from your schedules. Save it to customize.</span></div>
      <div class="btn-row mt8"><button class="btn sm primary" data-act="savePlan">Save &amp; customize</button>${prevPlan ? '<button class="btn sm" data-act="copyPrev">Copy last month</button>' : ''}</div>`}
    <div class="grid3 mt12"><div class="stat"><div class="lbl">Budgeted</div><div class="val money ${col('planned') < 0 ? 'neg' : ''}">${fmt(col('planned'), { noCents: true })}</div><div class="tiny muted">left over</div></div>
      <div class="stat"><div class="lbl">Actual</div><div class="val money ${col('actual') < 0 ? 'neg' : ''}">${fmt(col('actual'), { noCents: true })}</div><div class="tiny muted">so far</div></div>
      <div class="stat"><div class="lbl">Projected</div><div class="val money ${col('projected') < 0 ? 'neg' : ''}">${fmt(col('projected'), { noCents: true })}</div><div class="tiny muted">end of month</div></div></div>
    <div class="kv mt12 small"><span>Starting balance (available)</span><span>${fmt(startBal)}</span><span>${endLabel}</span><span class="${endBal < 0 ? 'neg' : ''}">${fmt(endBal)}</span></div></div>
    ${Object.entries(SECTIONS).map(([s, label]) => {
      const rs = bySec(s);
      if (!rs.length && !planRec) return '';
      return `<div class="card"><div class="card-h"><h2>${label}</h2>${planRec ? `<button class="link" data-act="addLine" data-sec="${s}">+ Add</button>` : ''}</div>
        <div class="row small muted bold" style="padding:0 4px"><span class="grow"></span><span style="width:74px" class="right">Budget</span><span style="width:74px" class="right">Actual</span><span style="width:74px" class="right">Proj.</span></div>
        <div class="list">${rs.map((r) => `<div class="li ${planRec ? '' : 'static'}" ${planRec ? `data-act="editLine" data-id="${r.id}"` : ''}><div class="grow ellipsis small bold">${esc(r.name)}</div>
          <span style="width:74px" class="right small money">${fmt(r.planned, { noCents: true })}</span><span style="width:74px" class="right small money ${s !== 'income' && r.actual > r.planned ? 'neg' : ''}">${fmt(r.actual, { noCents: true })}</span><span style="width:74px" class="right small money">${fmt(r.projected, { noCents: true })}</span></div>`).join('') || '<p class="small muted">Nothing here yet.</p>'}</div>
        ${rs.length ? `<div class="row small bold mt8" style="padding:0 4px"><span class="grow">Total</span><span style="width:74px" class="right">${fmt(tot(s, 'planned'), { noCents: true })}</span><span style="width:74px" class="right">${fmt(tot(s, 'actual'), { noCents: true })}</span><span style="width:74px" class="right">${fmt(tot(s, 'projected'), { noCents: true })}</span></div>` : ''}</div>`;
    }).join('')}
    ${planRec ? '<button class="btn danger block" data-act="delPlan">Delete this month’s plan</button>' : ''}
    <p class="tiny muted mt8">Actual amounts always come from your recorded transactions, so editing a plan never changes your history.</p>`;
}

const monthlyActions = {
  mprev: (el, ev, p) => setParams({ mo: addMonthKey(p.mo || monthKey(today()), -1) }),
  mnext: (el, ev, p) => setParams({ mo: addMonthKey(p.mo || monthKey(today()), 1) }),
  savePlan: async (el, ev, p) => { const mk = p.mo || monthKey(today()); await commit([{ col: 'monthPlans', put: { id: mk, lines: generateLines(mk), createdAt: Date.now() } }]); toast('Plan saved — tap any line to edit'); },
  copyPrev: async (el, ev, p) => {
    const mk = p.mo || monthKey(today());
    const prev = state.monthPlans.find((x) => x.id === addMonthKey(mk, -1));
    if (!prev) return;
    await commit([{ col: 'monthPlans', put: { id: mk, lines: prev.lines.map((l) => ({ ...l, id: uid(), actual: 0 })), copiedFrom: prev.id, createdAt: Date.now() } }]);
    toast(`Copied ${fmtMonth(prev.id)}’s budget`);
  },
  delPlan: async (el, ev, p) => {
    const mk = p.mo || monthKey(today());
    if (await confirmDialog({ title: 'Delete this month’s plan?', message: 'Only the budget plan is deleted. Transactions are not affected.' })) await commit([{ col: 'monthPlans', del: mk }]);
  },
  addLine: (el, ev, p) => lineForm(p.mo || monthKey(today()), null, el.dataset.sec),
  editLine: (el, ev, p) => lineForm(p.mo || monthKey(today()), el.dataset.id),
};
function lineForm(mk, id, section) {
  const plan = state.monthPlans.find((x) => x.id === mk);
  const line = id ? plan.lines.find((l) => l.id === id) : { id: uid(), section, name: '', planned: null, ref: null };
  const isManual = !line.ref;
  openSheet({
    title: id ? 'Edit budget line' : 'Add budget line',
    body: `<form>${field('Name', textIn('name', line.name, { required: true }))}
      ${field('Section', selectIn('section', Object.entries(SECTIONS), line.section))}
      ${field('Budgeted amount', moneyIn('planned', line.planned, { required: true }))}
      ${!line.ref && !id ? field('Track actual from', selectIn('cat', [['', 'Manual entry'], ...categoryPairs(state).slice(1).map(([v, l]) => ['cat:' + v, 'Category: ' + l])], '')) : ''}
      ${isManual && id ? field('Actual (manual)', moneyIn('actual', line.actual || 0)) : ''}
      ${line.ref ? `<p class="small muted">Actual is calculated automatically from your ${line.ref.type === 'category' ? 'category spending' : 'linked transactions'}.</p>` : ''}
      <div class="btn-row">${id ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button>` : ''}<button class="btn primary" style="flex:2">Save</button></div></form>`,
    actions: { del: async (b, ev, s) => { await commit([{ col: 'monthPlans', put: { ...plan, lines: plan.lines.filter((l) => l.id !== id) } }]); s.close(); } },
    onSubmit: async (o) => {
      const upd = { ...line, name: o.name.trim(), section: o.section, planned: needMoney(o.planned, 'Budgeted amount', { allowZero: true }) };
      if (o.cat) upd.ref = { type: 'category', id: o.cat.slice(4) };
      if (o.actual !== undefined) upd.actual = optMoney(o.actual) || 0;
      const lines = id ? plan.lines.map((l) => (l.id === id ? upd : l)) : [...plan.lines, upd];
      await commit([{ col: 'monthPlans', put: { ...plan, lines } }]);
    },
  });
}

export default {
  title: 'Budget',
  render(p) {
    const tab = p.tab || 'paychecks';
    const body = tab === 'weekly' ? weeklyTab(p) : tab === 'monthly' ? monthlyTab(p) : tab === 'bills' ? billsTab(p) : tab === 'income' ? incomeTab(p) : paychecksTab(p);
    return `<div class="tabs">${TABS.map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-act="tab" data-v="${k}">${l}</button>`).join('')}</div>${body}`;
  },
  actions: {
    tab: (el) => setParams({ tab: el.dataset.v }),
    addIncomeTx: () => openTxForm({ preset: { type: 'income' } }),
    ...plannerActions, ...weeklyActions, ...monthlyActions, ...billActions,
  },
  change: { ...billChange },
};
export { endOfMonth, statusBadge, money };
