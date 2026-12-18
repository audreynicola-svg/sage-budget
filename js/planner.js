// Paycheck-based budget planner: decides what each paycheck must cover, based on WHEN money arrives.
//
// Algorithm (per bill-paying account):
//  1. Group expected paychecks by pay date. Each pay date "owns" the window until the next pay date.
//  2. W[i] = unpaid bills/debt payments/transfers due from that account in window i.
//  3. Backward pass: D[i] = money that must already be on hand before paycheck i because later
//     paychecks are too small for their own windows:  D[i] = max(0, W[i] + D[i+1] − capacity[i]).
//  4. Forward pass: recommended X[i] = max(0, W[i] + D[i+1] − pool), where pool = money above the
//     account's cushion. "Even" mode also sets aside an equal share of the next 12 months of bills.
//  5. Remaining money → weekly spending, savings contributions, extra debt payments, leftover.
// User overrides replace recommendations; the pool is re-simulated so any shortfall is flagged.
import { addDays, diffDays, today } from './dates.js';
import { sum, fmt } from './money.js';
import { agenda, accountBalances, accountById, goalById, isOpenStatus, txEffects, debtBalance, countsForAccount } from './ledger.js';

export function payoffOrder(state, strategy = state.settings.debt?.strategy || 'avalanche') {
  const ds = state.debts.filter((d) => !d.archived).map((d) => ({ d, bal: debtBalance(state, d) })).filter((x) => x.bal > 0);
  if (strategy === 'snowball') ds.sort((a, b) => a.bal - b.bal || b.d.apr - a.d.apr);
  else if (strategy === 'custom') ds.sort((a, b) => (a.d.order ?? 0) - (b.d.order ?? 0));
  else ds.sort((a, b) => b.d.apr - a.d.apr || a.bal - b.bal);
  return ds.map((x) => x.d);
}

export function buildPaycheckPlan(state, opts = {}) {
  const T = opts.from || today();
  const S = state.settings;
  const method = opts.method || S.planner?.method || 'jit';
  const plans = new Map(state.paycheckPlans.map((p) => [p.id, p]));
  const scanEnd = opts.until ? addDays(opts.until, 60) : addDays(T, 400);

  // 1. paychecks grouped by date
  const incomeOccs = agenda(state, addDays(T, -3), scanEnd, ['income'])
    .filter((o) => o.status !== 'skipped' && (o.date >= T ? o.status !== 'missed' : o.status === 'received' && !plans.get(o.date)?.recorded));
  const byDate = new Map();
  for (const o of incomeOccs) { if (!byDate.has(o.date)) byDate.set(o.date, []); byDate.get(o.date).push(o); }
  const allDates = [...byDate.keys()].sort();
  let n = opts.until ? allDates.filter((d) => d <= opts.until).length : Math.min(opts.count || S.planner?.count || 6, allDates.length);
  const dates = allDates.slice(0, n);
  const groups = dates.map((date, i) => {
    const occs = byDate.get(date);
    const end = allDates[i + 1] ? addDays(allDates[i + 1], -1) : addDays(date, 13);
    const sources = {};
    let total = 0;
    for (const o of occs) {
      const amt = o.status === 'received' ? o.paid : o.remaining;
      total += amt;
      sources[o.item.accountId] = (sources[o.item.accountId] || 0) + amt;
    }
    const plan = plans.get(date);
    return { id: date, date, end, days: diffDays(date, end) + 1, occs, total, sources, received: occs.every((o) => o.status === 'received'),
      overrides: plan?.overrides || {}, recorded: !!plan?.recorded, txIds: plan?.txIds || [], lines: [], warnings: [], transfers: [] };
  });
  const result = { groups, current: [], method, poolAccounts: [] };
  if (!groups.length) return result;
  const lastEnd = groups[groups.length - 1].end;

  // 2. needs by account and window
  const needs = agenda(state, addDays(T, -120), lastEnd, ['bill', 'debt', 'transfer'])
    .filter((o) => isOpenStatus(o.status) && o.remaining > 0 && o.item.accountId);
  const winOf = (date) => { if (date < groups[0].date) return -1; for (let i = 0; i < groups.length; i++) if (date <= groups[i].end) return i; return groups.length; };
  const poolIds = [...new Set(needs.map((o) => o.item.accountId))].filter((id) => accountById(state, id));
  const W = {}, needList = {};
  for (const a of poolIds) { W[a] = new Array(groups.length).fill(0); needList[a] = groups.map(() => []); }
  const before = {};
  for (const o of needs) {
    const a = o.item.accountId; if (!W[a]) continue;
    const w = winOf(o.date);
    if (w === -1) before[a] = (before[a] || 0) + o.remaining;
    else if (w < groups.length) { W[a][w] += o.remaining; needList[a][w].push(o); }
  }

  // pool start = balance − cushion − needs before the first paycheck (+ received paychecks are re-added by the plan)
  const bal = accountBalances(state, T);
  const pool = {};
  for (const a of poolIds) {
    const acc = accountById(state, a);
    let p = (bal[a] || 0) - (acc.minCushion || 0) - (before[a] || 0);
    for (const g of groups) for (const o of g.occs) if (o.status === 'received' && o.item.accountId === a) p -= o.paid;
    for (const t of state.transactions) if (t.date > T && t.date < groups[0].date) for (const e of txEffects(t)) if (e.accountId === a && countsForAccount(state, t, a)) p += e.amount;
    pool[a] = p;
    result.current.push({ accountId: a, balance: bal[a] || 0, cushion: acc.minCushion || 0, dueBefore: before[a] || 0, available: p, short: p < 0 ? -p : 0 });
  }
  result.poolAccounts = poolIds;

  // even-funding share: next 12 months of needs ÷ paychecks in the next 12 months
  const even = {};
  if (method === 'even') {
    const yearEnd = addDays(T, 364);
    const payCount = Math.max(1, allDates.filter((d) => d <= yearEnd).length);
    const yearNeeds = agenda(state, T, yearEnd, ['bill', 'debt', 'transfer']).filter((o) => o.status !== 'skipped');
    for (const a of poolIds) even[a] = Math.round(sum(yearNeeds.filter((o) => o.item.accountId === a), (o) => o.amount) / payCount);
  }

  // 3. backward pass
  const D = {};
  for (const a of poolIds) {
    D[a] = new Array(groups.length + 1).fill(0);
    for (let i = groups.length - 1; i >= 0; i--) {
      const cap = Math.max(0, groups[i].total - sum(poolIds.filter((b) => b !== a), (b) => W[b][i]));
      D[a][i] = Math.max(0, W[a][i] + D[a][i + 1] - cap);
    }
  }

  const W8 = S.weekly || {};
  const spendAcc = W8.spendingAccountId && accountById(state, W8.spendingAccountId) ? W8.spendingAccountId : null;
  const goalOccs = agenda(state, groups[0].date, lastEnd, ['goal']).filter((o) => isOpenStatus(o.status) && o.remaining > 0);
  const extraDebts = state.debts.filter((d) => !d.archived && d.extraPayment > 0 && state.bills.some((b) => !b.archived && b.debtId === d.id) && debtBalance(state, d) > 0);
  const order = payoffOrder(state);

  // 4. forward pass
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    let left = g.total;
    const val = (key, rec) => (g.overrides[key] !== undefined && g.overrides[key] !== null ? g.overrides[key] : rec);
    for (const a of poolIds) {
      let X = Math.max(0, W[a][i] + D[a][i + 1] - pool[a]);
      if (method === 'even') X = Math.max(X, Math.min(even[a] || 0, Math.max(0, left)));
      X = Math.min(X, Math.max(0, left));
      const key = 'bills:' + a;
      const v = val(key, X);
      left -= v;
      pool[a] += v;
      // walk the window's bills in date order to find the first shortfall
      let p = pool[a]; let warned = false;
      for (const o of needList[a][i].slice().sort((x, y) => (x.date < y.date ? -1 : 1))) {
        p -= o.remaining;
        if (p < 0 && !warned) {
          warned = true;
          const acc = accountById(state, a);
          const belowZero = p + (acc.minCushion || 0) < 0;
          g.warnings.push({ type: 'bills', accountId: a, date: o.date, name: o.name, short: -p, belowZero,
            text: `${acc.name} ${belowZero ? 'goes negative' : 'drops below its cushion'} by ${(-p / 100).toFixed(2)} on ${o.date} (${o.name}).` });
        }
      }
      pool[a] -= W[a][i];
      if (W[a][i] > 0 || v > 0) g.lines.push({ key, kind: 'bills', label: `Bills — ${accountById(state, a).name}`, accountId: a, recommended: X, value: v, overridden: v !== X, needs: needList[a][i], dueTotal: W[a][i], reserve: Math.max(0, v - W[a][i]) });
    }
    if (spendAcc && W8.total > 0) {
      const need = Math.round((W8.total * g.days) / 7);
      const rec = Math.min(need, Math.max(0, left));
      const v = val('spending', rec);
      left -= v;
      g.lines.push({ key: 'spending', kind: 'spending', label: 'Weekly spending money', accountId: spendAcc, recommended: rec, value: v, overridden: v !== rec, need,
        note: `${g.days} days at ${fmt(W8.total)}/week` });
      if (v < need) g.warnings.push({ type: 'spending', short: need - v, text: `Spending money is ${((need - v) / 100).toFixed(2)} short of the weekly allowance for this period.` });
    }
    const goalsHere = new Map();
    for (const o of goalOccs) if (o.date >= g.date && o.date <= g.end) {
      const e = goalsHere.get(o.item.goalId) || { amt: 0, occs: [] };
      e.amt += o.remaining; e.occs.push(o); goalsHere.set(o.item.goalId, e);
    }
    for (const [goalId, e] of goalsHere) {
      const goal = goalById(state, goalId);
      const rec = Math.min(e.amt, Math.max(0, left));
      const key = 'goal:' + goalId;
      const v = val(key, rec);
      left -= v;
      g.lines.push({ key, kind: 'goal', label: `Savings — ${goal.name}`, accountId: goal.accountId, fromAccountId: goal.fundingAccountId, goalId, recommended: rec, value: v, overridden: v !== rec, occs: e.occs });
    }
    if (extraDebts.length) {
      const need = Math.round((sum(extraDebts, (d) => d.extraPayment) * g.days) / 30.4375);
      const rec = Math.min(need, Math.max(0, left));
      const v = val('debtExtra', rec);
      left -= v;
      const target = order.find((d) => extraDebts.includes(d)) || extraDebts[0];
      g.lines.push({ key: 'debtExtra', kind: 'debt', label: `Extra debt payment — ${target.name}`, debtId: target.id, accountId: target.linkedAccountId || null, recommended: rec, value: v, overridden: v !== rec });
    }
    g.leftover = left;
    if (left < 0) g.warnings.push({ type: 'over', short: -left, text: `Allocations exceed this paycheck by ${(-left / 100).toFixed(2)}.` });
    g.ok = g.warnings.length === 0;
    g.transfers = planTransfers(state, g);
  }
  return result;
}

/** Turn allocation lines into account-to-account moves, using money where it lands first. */
function planTransfers(state, g) {
  const src = { ...g.sources };
  const primary = Object.keys(src).sort((a, b) => src[b] - src[a])[0];
  const moves = [];
  for (const line of g.lines) {
    if (!(line.value > 0)) continue;
    let need = line.value;
    const target = line.accountId;
    if (line.kind !== 'debt' && target && src[target] > 0) { const t = Math.min(src[target], need); src[target] -= t; need -= t; }
    while (need > 0) {
      const from = Object.keys(src).filter((k) => src[k] > 0).sort((a, b) => src[b] - src[a])[0] || (line.kind === 'goal' && line.fromAccountId) || primary;
      const t = src[from] > 0 ? Math.min(src[from], need) : need;
      if (src[from] > 0) src[from] -= t;
      if (from !== target || line.kind === 'debt') moves.push({ from, to: target || null, amount: t, kind: line.kind, key: line.key, goalId: line.goalId || null, debtId: line.debtId || null, label: line.label, occs: line.occs || null });
      need -= t;
    }
  }
  // merge same from/to/kind
  const merged = [];
  for (const m of moves) {
    const x = merged.find((y) => y.from === m.from && y.to === m.to && y.kind === m.kind && y.key === m.key);
    if (x) x.amount += m.amount; else merged.push({ ...m });
  }
  return merged;
}
