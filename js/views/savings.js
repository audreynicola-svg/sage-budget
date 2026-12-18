import { state, commit } from '../store.js';
import { fmt, sum } from '../money.js';
import { today, addDays, addMonths, fmt as fmtD, diffDays } from '../dates.js';
import { occurrences, describe, FREQS, perYear } from '../recurrence.js';
import { parseDate } from '../csv.js';
import { uid, PALETTE } from '../model.js';
import * as L from '../ledger.js';
import { esc, icon, ring, progress, openSheet, confirmDialog, toast, field, moneyIn, textIn, dateIn, selectIn, accountPairs, categoryPairs, needMoney, toggle, empty, scheduleFields, syncScheduleFields, readSchedule } from '../ui.js';

const FREQ_OPTS = ['weekly', 'biweekly', 'semimonthly', 'monthly', 'quarterly', 'annual', 'everyNWeeks', 'everyNMonths'];

export function goalStats(g) {
  const T = today();
  const saved = L.goalSaved(state, g.id);
  const remaining = Math.max(0, g.target - saved);
  const pct = g.target ? (saved / g.target) * 100 : 0;
  let completion = null, recommended = null, perMonthNeeded = null, onTrack = null;
  if (remaining === 0) completion = T;
  else if (g.contribution > 0 && g.spec) {
    const n = Math.ceil(remaining / g.contribution);
    const occ = occurrences(g.spec, T, addDays(T, 365 * 30));
    completion = occ[n - 1]?.date || null;
  }
  if (g.deadline && remaining > 0) {
    const k = g.spec ? occurrences(g.spec, T, g.deadline).length : 0;
    recommended = k > 0 ? Math.ceil(remaining / k) : remaining;
    const months = Math.max(1, diffDays(T, g.deadline) / 30.4375);
    perMonthNeeded = Math.ceil(remaining / months);
    onTrack = completion ? completion <= g.deadline : false;
  }
  return { saved, remaining, pct, completion, recommended, perMonthNeeded, onTrack };
}

function openGoalForm(goal = null) {
  const g = goal || { name: '', target: null, deadline: '', contribution: null, spec: { freq: 'biweekly', anchor: today() }, accountId: state.accounts.find((a) => a.type === 'savings')?.id, fundingAccountId: state.accounts.find((a) => a.type === 'bills')?.id || '', color: PALETTE[state.goals.length % PALETTE.length], allowShared: false };
  openSheet({
    title: goal ? 'Edit goal' : 'New savings goal',
    body: `<form>${field('Goal name', textIn('name', g.name, { required: true, placeholder: 'e.g. Bathroom renovation' }))}
      <div class="grid2">${field('Target amount', moneyIn('target', g.target, { required: true }))}${field('Deadline (optional)', dateIn('deadline', g.deadline || '', { required: false }))}</div>
      ${!goal ? field('Already saved toward it', moneyIn('starting', 0), 'Money already sitting in the savings account for this goal.') : ''}
      ${field('Savings account', selectIn('accountId', accountPairs(state), g.accountId))}
      ${field('Planned contribution (optional)', moneyIn('contribution', g.contribution))}
      ${scheduleFields(g.spec || { freq: 'biweekly', anchor: today() }, FREQ_OPTS, { anchorLabel: 'Next contribution date' })}
      ${field('Contributions come from', selectIn('fundingAccountId', accountPairs(state, { none: 'Same account (just allocate)' }), g.fundingAccountId), 'Scheduled contributions appear on the calendar, in projections and in the paycheck planner.')}
      ${toggle('allowShared', g.allowShared, 'Allow this goal to share money', 'Off (recommended): money counted toward this goal can’t also be counted toward another goal in the same account.')}
      ${field('Color', `<input type="color" name="color" value="${g.color}">`)}
      ${goal ? toggle('archived', g.archived, 'Archived', 'Hide a completed or canceled goal.') : ''}
      <div class="btn-row">${goal ? `<button type="button" class="btn danger" data-act="del">${icon('trash')}</button>` : ''}<button class="btn primary" style="flex:2">Save</button></div></form>`,
    onMount: (s) => syncScheduleFields(s.el),
    change: { freq: (el, ev, s) => syncScheduleFields(s.el) },
    actions: {
      del: async (el, ev, s) => {
        if (!(await confirmDialog({ title: `Delete “${esc(goal.name)}”?`, message: 'The goal and its allocation history are deleted. Real transactions (transfers into savings) stay in your accounts.' }))) return;
        await commit([{ col: 'goals', del: goal.id }, ...state.goalEntries.filter((e) => e.goalId === goal.id).map((e) => ({ col: 'goalEntries', del: e.id })), ...state.transactions.filter((t) => t.goalId === goal.id).map((t) => ({ col: 'transactions', put: { ...t, goalId: null, link: t.link?.kind === 'goal' ? null : t.link } }))]);
        s.close();
      },
    },
    onSubmit: async (o) => {
      if (!o.name.trim()) throw new Error('Enter a name.');
      const contribution = o.contribution ? needMoney(o.contribution, 'Contribution', { allowZero: true }) : 0;
      const rec = { ...(goal || { id: 'goal_' + uid(), order: state.goals.length }), name: o.name.trim(), target: needMoney(o.target, 'Target'), deadline: o.deadline || null,
        contribution, spec: readSchedule(o, parseDate), accountId: o.accountId, fundingAccountId: o.fundingAccountId || null, allowShared: !!o.allowShared, color: o.color, archived: !!o.archived };
      const ch = [{ col: 'goals', put: rec }];
      if (!goal && o.starting) {
        const start = needMoney(o.starting, 'Already saved', { allowZero: true });
        if (start > 0) {
          checkAllocation(rec, start);
          ch.push({ col: 'goalEntries', put: { id: uid(), goalId: rec.id, date: today(), amount: start, txId: null, note: 'Starting amount' } });
        }
      }
      await commit(ch);
    },
  });
}

/** Prevent counting the same dollars toward two goals unless the goal explicitly allows sharing. */
function checkAllocation(goal, amount) {
  if (goal.allowShared) return;
  const al = L.goalAllocations(state)[goal.accountId];
  const bal = L.balanceOf(state, goal.accountId, today());
  const allocated = al ? al.allocated : 0;
  const free = bal - allocated;
  if (amount > free) throw new Error(`Only ${fmt(Math.max(0, free))} in ${L.accountName(state, goal.accountId)} isn’t already assigned to a goal. Move money in first, or turn on “Allow this goal to share money”.`);
}

function openMoveSheet(goal, dir) {
  const isIn = dir === 'in';
  const st = goalStats(goal);
  openSheet({
    title: `${isIn ? 'Add to' : 'Withdraw from'} ${goal.name}`,
    data: { mode: isIn ? (goal.fundingAccountId && goal.fundingAccountId !== goal.accountId ? 'move' : 'alloc') : 'unalloc' },
    render: (s) => `<form id="mv"><p class="small muted" style="margin-top:0">Saved ${fmt(st.saved)} of ${fmt(goal.target)} · account: ${esc(L.accountName(state, goal.accountId))}</p>
      ${field('Amount', moneyIn('amount', isIn ? goal.contribution || null : null, { cls: 'amount-input', required: true }))}
      <div class="seg" style="flex-wrap:wrap">${(isIn ? [['move', 'Transfer in'], ['alloc', 'Already in account']] : [['unalloc', 'Unassign only'], ['move', 'Transfer out'], ['spend', 'Spend it']]).map(([k, l]) => `<button type="button" class="${s.data.mode === k ? 'on' : ''}" data-act="mode" data-v="${k}">${l}</button>`).join('')}</div>
      <input type="hidden" name="mode" value="${s.data.mode}">
      ${s.data.mode === 'move' ? field(isIn ? 'From account' : 'To account', selectIn('other', accountPairs(state, { filter: (a) => a.id !== goal.accountId }), isIn ? goal.fundingAccountId : state.accounts.find((a) => a.type === 'spending')?.id)) : ''}
      ${s.data.mode === 'spend' ? field('Category', selectIn('cat', categoryPairs(state), '')) + field('Description', textIn('merchant', goal.name)) : ''}
      ${field('Date', dateIn('date', today()))}
      <p class="tiny muted">${s.data.mode === 'move' ? (isIn ? 'Moves real money into the savings account and counts it toward this goal.' : 'Moves money out of the savings account and reduces this goal.') : s.data.mode === 'alloc' ? 'Counts money that’s already in the savings account toward this goal (no money moves). Blocked if it’s already assigned to another goal.' : s.data.mode === 'spend' ? 'Records a purchase paid from the savings account and reduces this goal.' : 'Reduces this goal without moving money — the money becomes unassigned in the account.'}</p>
      <button class="btn primary block">${isIn ? 'Add' : 'Withdraw'}</button></form>`,
    actions: { mode: (el, ev, s) => { s.data.mode = el.dataset.v; s.refresh(); } },
    onSubmit: async (o) => {
      const amount = needMoney(o.amount, 'Amount');
      const date = o.date;
      const ch = [];
      const entry = { id: uid(), goalId: goal.id, date, amount: isIn ? amount : -amount, txId: null, note: '' };
      if (!isIn && amount > st.saved) throw new Error(`Only ${fmt(st.saved)} is saved toward this goal.`);
      if (o.mode === 'alloc') { checkAllocation(goal, amount); entry.note = 'Allocated existing money'; }
      else if (o.mode === 'move') {
        const tx = { id: uid(), type: isIn ? 'savings' : 'transfer', amount, date, accountId: isIn ? o.other : goal.accountId, toAccountId: isIn ? goal.accountId : o.other, goalId: isIn ? goal.id : null, merchant: `${isIn ? 'Save for' : 'Withdraw from'} ${goal.name}`, notes: '', createdAt: Date.now() };
        ch.push({ col: 'transactions', put: tx }); entry.txId = isIn ? tx.id : null; entry.note = isIn ? 'Transfer in' : `Transfer to ${L.accountName(state, o.other)}`;
      } else if (o.mode === 'spend') {
        const tx = { id: uid(), type: 'expense', amount, date, accountId: goal.accountId, categoryId: o.cat || null, merchant: o.merchant || goal.name, notes: `Paid from ${goal.name} savings`, createdAt: Date.now() };
        ch.push({ col: 'transactions', put: tx }); entry.note = 'Spent';
      } else entry.note = 'Unassigned';
      ch.push({ col: 'goalEntries', put: entry });
      await commit(ch);
      const after = goalStats(goal);
      toast(isIn && after.remaining === 0 ? `🎉 ${goal.name} is fully funded!` : `${isIn ? 'Added' : 'Withdrew'} ${fmt(amount)}`);
    },
  });
}

function openHistory(goal) {
  openSheet({
    title: `${goal.name} history`,
    render: () => {
      const es = state.goalEntries.filter((e) => e.goalId === goal.id).sort((a, b) => (a.date < b.date ? 1 : -1));
      return `<div class="list">${es.map((e) => `<div class="li static"><div class="grow"><div class="t">${esc(e.note || (e.amount > 0 ? 'Deposit' : 'Withdrawal'))}</div><div class="s">${fmtD(e.date, { month: 'short', day: 'numeric', year: 'numeric' })}${e.txId ? ' · linked transaction' : ''}</div></div><div class="amt ${e.amount > 0 ? 'pos' : 'neg'}">${fmt(e.amount, { sign: true })}</div>${!e.txId ? `<button class="icon-btn" data-act="rm" data-id="${e.id}" aria-label="Delete entry">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="muted">No entries yet.</p>'}</div>
        <p class="tiny muted">Entries tied to a transaction are removed by deleting that transaction.</p>`;
    },
    actions: { rm: async (el) => { if (await confirmDialog({ title: 'Delete this entry?', message: 'This changes the goal’s saved amount only.' })) await commit([{ col: 'goalEntries', del: el.dataset.id }]); } },
  });
}

export default {
  title: 'Savings',
  back: () => '#/more',
  head: () => `<button class="icon-btn" data-act="newGoal" aria-label="New goal">${icon('plus')}</button>`,
  render(p) {
    const goals = state.goals.filter((g) => !!g.archived === (p.arch === '1')).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const active = state.goals.filter((g) => !g.archived);
    const totalSaved = sum(active, (g) => L.goalSaved(state, g.id));
    const totalTarget = sum(active, (g) => g.target);
    const alloc = L.goalAllocations(state);
    return `<div class="card"><div class="muted small bold">Saved toward goals</div><div class="big money">${fmt(totalSaved)}</div><div class="small muted">of ${fmt(totalTarget)} in ${active.length} goal${active.length === 1 ? '' : 's'}</div>
        <div class="mt8">${progress(totalTarget ? (totalSaved / totalTarget) * 100 : 0, { invert: true })}</div>
        ${Object.entries(alloc).map(([accId, a]) => `<div class="divider"></div><div class="row between small"><span class="bold">${esc(L.accountName(state, accId))}</span><span>${fmt(a.balance)} balance</span></div>
          <div class="row between tiny muted mt8"><span>Assigned to goals ${fmt(a.allocated)}${a.shared ? ` (+${fmt(a.shared)} shared)` : ''}</span><span class="${a.unallocated < 0 ? 'neg' : ''}">${a.unallocated < 0 ? `Over-assigned by ${fmt(-a.unallocated)}` : `${fmt(a.unallocated)} unassigned`}</span></div>`).join('')}</div>
      ${goals.map((g) => {
        const s = goalStats(g);
        return `<div class="card"><div class="row"><div class="grow"><div class="bold" style="font-size:17px">${esc(g.name)}</div><div class="small muted">${fmt(s.saved)} of ${fmt(g.target)} · ${fmt(s.remaining)} to go</div></div>${ring(s.pct, g.color)}</div>
          <div class="kv small mt12">${g.deadline ? `<span>Deadline</span><span>${fmtD(g.deadline, { month: 'short', day: 'numeric', year: 'numeric' })}</span>` : ''}
            ${g.contribution ? `<span>Planned</span><span>${fmt(g.contribution)} · ${FREQS[g.spec?.freq]?.toLowerCase() || ''}</span>` : ''}
            <span>Projected completion</span><span>${s.remaining === 0 ? '<span class="badge good">Complete</span>' : s.completion ? fmtD(s.completion, { month: 'short', year: 'numeric' }) : '—'}</span>
            ${s.recommended ? `<span>Needed to hit deadline</span><span class="${s.onTrack === false ? 'warn-t' : ''}">${fmt(s.recommended)} per contribution (${fmt(s.perMonthNeeded)}/mo)</span>` : ''}
            <span>Account</span><span>${esc(L.accountName(state, g.accountId))}</span></div>
          ${s.onTrack === false ? '<div class="mt8"><span class="badge warn">Behind schedule at the planned contribution</span></div>' : s.onTrack ? '<div class="mt8"><span class="badge good">On track</span></div>' : ''}
          <div class="btn-row mt12"><button class="btn sm primary" data-act="dep" data-id="${g.id}">Add</button><button class="btn sm" data-act="wd" data-id="${g.id}">Withdraw</button><button class="btn sm" data-act="hist" data-id="${g.id}">History</button><button class="btn sm" data-act="edit" data-id="${g.id}">${icon('edit')}</button></div></div>`;
      }).join('') || `<div class="card">${empty('🐖', p.arch === '1' ? 'No archived goals.' : 'Create goals and sinking funds like Emergency fund, Christmas, Taxes or Vacation.', '<button class="btn primary" data-act="newGoal">New goal</button>')}</div>`}
      <button class="btn ghost block" data-act="arch">${p.arch === '1' ? 'Show active goals' : 'Show archived goals'}</button>
      <p class="tiny muted mt8">Projected dates assume your planned contribution on its schedule. Goal balances track money assigned to each goal; account balances track the real money.</p>`;
  },
  actions: {
    newGoal: () => openGoalForm(),
    edit: (el) => openGoalForm(state.goals.find((g) => g.id === el.dataset.id)),
    dep: (el) => openMoveSheet(state.goals.find((g) => g.id === el.dataset.id), 'in'),
    wd: (el) => openMoveSheet(state.goals.find((g) => g.id === el.dataset.id), 'out'),
    hist: (el) => openHistory(state.goals.find((g) => g.id === el.dataset.id)),
    arch: (el, ev, p) => { location.hash = p.arch === '1' ? '#/savings' : '#/savings?arch=1'; },
  },
};
export { perYear, addMonths };
