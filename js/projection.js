// Day-by-day projected balances. Scheduled paychecks only affect PROJECTIONS until marked received.
// Scenarios are applied to a COPY of the data — they can never change real balances.
import { addDays, addMonths, today, diffDays } from './dates.js';
import { sum } from './money.js';
import { uid } from './model.js';
import { accountBalances, scheduleItems, occurrenceList, txEffects, weeklyStatus, activeAccounts, goalSaved, debtBalance, countsForAccount, accountById, spendAmount } from './ledger.js';
import { buildPaycheckPlan } from './planner.js';
import { simulatePayoff } from './debt.js';

const LOOKBACK = 90;

export function project(state, opts = {}) {
  const T = opts.from || today();
  const to = opts.to || addDays(T, 60);
  const S = state.settings;
  const start = { ...accountBalances(state, T) };
  const events = [];
  const push = (date, accountId, amount, kind, label, extra = {}) => { if (accountId && start[accountId] !== undefined && amount) events.push({ date, accountId, amount, kind, label, ...extra }); };

  // recorded future-dated transactions
  for (const tx of state.transactions) {
    if (tx.date <= T || tx.date > to) continue;
    for (const e of txEffects(tx)) if (countsForAccount(state, tx, e.accountId)) push(tx.date, e.accountId, e.amount, 'recorded', tx.merchant || tx.type, { type: tx.type, spend: spendAmount(tx), txId: tx.id });
  }
  // scheduled items
  for (const item of scheduleItems(state)) {
    for (const o of occurrenceList(state, item, addDays(T, -LOOKBACK), to)) {
      if (o.status === 'skipped' || o.remaining <= 0) continue;
      let date = o.date;
      if (date < T) { if (item.kind === 'bill' || item.kind === 'debt') date = T; else continue; }
      const lbl = item.name + (o.date < T ? ' (overdue)' : '');
      if (item.kind === 'income') push(date, item.accountId, o.remaining, 'income', lbl, { ref: o.key });
      else {
        const kind = item.kind === 'bill' ? (item.debtId ? 'debt' : 'bill') : item.kind;
        push(date, item.accountId, -o.remaining, kind, lbl, { ref: o.key, toAccountId: item.toAccountId });
        if (item.toAccountId) push(date, item.toAccountId, o.remaining, kind, lbl, { ref: o.key, inflow: true });
      }
    }
  }
  // weekly spending allowance (from the everyday spending account)
  const W = S.weekly || {};
  if ((opts.includeAllowance ?? S.projection?.includeAllowance) && W.total > 0 && W.spendingAccountId && start[W.spendingAccountId] !== undefined) {
    const ws = weeklyStatus(state, T);
    if (ws.remaining > 0) push(T, W.spendingAccountId, -ws.remaining, 'allowance', 'Remaining weekly spending');
    for (let w = addDays(ws.start, 7); w <= to; w = addDays(w, 7)) push(w, W.spendingAccountId, -W.total, 'allowance', 'Weekly spending allowance');
  }
  // planned paycheck transfers (not yet recorded)
  if (opts.includePlanner ?? S.planner?.projectTransfers) {
    const plan = buildPaycheckPlan(state, { from: T, until: to });
    for (const g of plan.groups) {
      if (g.recorded || g.date < T) continue;
      for (const m of g.transfers) {
        if (m.kind === 'goal') continue; // goal contributions are already scheduled items
        push(g.date, m.from, -m.amount, 'planned', `Plan: ${m.label}`);
        if (m.to) push(g.date, m.to, m.amount, 'planned', `Plan: ${m.label}`, { inflow: true });
      }
    }
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // daily balances
  const accs = activeAccounts(state);
  const bal = { ...start };
  const days = [];
  const min = {};
  for (const a of accs) min[a.id] = { date: T, balance: bal[a.id] };
  let i = 0;
  for (let d = T; d <= to; d = addDays(d, 1)) {
    while (i < events.length && events[i].date === d) { bal[events[i].accountId] += events[i].amount; i++; }
    const snapshot = {};
    let available = 0, cash = 0;
    for (const a of accs) {
      snapshot[a.id] = bal[a.id];
      if (a.type !== 'credit') { cash += bal[a.id]; if (a.includeInAvailable) available += bal[a.id]; }
      if (bal[a.id] < min[a.id].balance) min[a.id] = { date: d, balance: bal[a.id] };
    }
    days.push({ date: d, balances: snapshot, available, cash });
  }
  // shortfalls: first day an account falls below its cushion / below zero
  const shortfalls = [];
  for (const a of accs) {
    if (a.type === 'credit') continue;
    const cushion = a.minCushion || 0;
    const day = days.find((x) => x.balances[a.id] < cushion);
    if (day) shortfalls.push({ accountId: a.id, name: a.name, date: day.date, balance: day.balances[a.id], cushion, belowZero: day.balances[a.id] < 0, lowest: min[a.id] });
  }
  const tally = (pred) => sum(events.filter(pred), (e) => e.amount);
  return {
    from: T, to, start, end: { ...bal }, events, days, min, shortfalls,
    totals: {
      income: tally((e) => e.kind === 'income'),
      bills: -tally((e) => e.kind === 'bill' && !e.inflow),
      debt: -tally((e) => e.kind === 'debt' && !e.inflow),
      savings: tally((e) => e.kind === 'goal' && e.inflow),
      allowance: -tally((e) => e.kind === 'allowance'),
      recordedSpend: sum(events.filter((e) => e.kind === 'recorded' && e.amount < 0 && e.spend > 0), (e) => e.spend),
    },
  };
}

export function balancesOn(proj, date) { return proj.days.find((d) => d.date === date) || null; }

// ---------------- What-if scenarios ----------------
export const CHANGE_TYPES = {
  removeIncome: 'Lose / end an income source',
  addIncome: 'Add income (new job, PRN, contract, overtime, bonus)',
  changeIncome: 'Change a paycheck amount (raise, wage change)',
  addBill: 'Add a new bill',
  changeBill: 'Increase / decrease a bill',
  removeBill: 'Cancel a bill',
  weekly: 'Change weekly spending allowance',
  purchase: 'Make a large purchase',
  payoffDebt: 'Pay off a debt',
  extraDebt: 'Extra monthly debt payment',
  savings: 'Change a savings contribution',
  addSavings: 'New recurring savings transfer',
};

/** Returns a modified deep-enough COPY of state. The original is untouched. */
export function applyScenario(state, scenario) {
  const s = {
    ...state, _v: 0,
    incomes: state.incomes.map((x) => ({ ...x, spec: { ...x.spec } })),
    bills: state.bills.map((x) => ({ ...x, spec: { ...x.spec } })),
    debts: state.debts.map((x) => ({ ...x })),
    goals: state.goals.map((x) => ({ ...x })),
    transfers: state.transfers.map((x) => ({ ...x })),
    transactions: state.transactions.slice(),
    settings: { ...state.settings, weekly: { ...state.settings.weekly } },
  };
  s.scenarioExtraDebt = 0;
  s.scenarioLumps = [];
  const T = today();
  for (const c of scenario?.changes || []) {
    const eff = c.date || T;
    switch (c.type) {
      case 'removeIncome': { const i = s.incomes.find((x) => x.id === c.incomeId); if (i) i.spec.end = addDays(eff, -1); break; }
      case 'addIncome':
        s.incomes.push({ id: 'sc_' + uid(), name: c.name || 'New income', kind: c.kind || 'job', amount: c.amount || 0,
          spec: { freq: c.freq || 'biweekly', anchor: c.anchor || eff, interval: c.interval || 1, start: eff, end: c.end || null, days: c.days || null, dates: c.dates || [] },
          accountId: c.accountId, variable: true, archived: false });
        break;
      case 'changeIncome': {
        const i = s.incomes.find((x) => x.id === c.incomeId);
        if (!i) break;
        const copy = { ...i, id: 'sc_' + uid(), spec: { ...i.spec, start: eff }, amount: c.amount ?? i.amount };
        i.spec.end = addDays(eff, -1);
        s.incomes.push(copy);
        break;
      }
      case 'addBill':
        s.bills.push({ id: 'sc_' + uid(), name: c.name || 'New bill', amount: c.amount || 0, spec: { freq: c.freq || 'monthly', anchor: c.anchor || eff, interval: 1, start: null, end: c.end || null },
          accountId: c.accountId, categoryId: null, autopay: false, archived: false });
        break;
      case 'changeBill': {
        const b = s.bills.find((x) => x.id === c.billId);
        if (!b) break;
        const copy = { ...b, id: 'sc_' + uid(), spec: { ...b.spec, start: eff }, amount: c.amount ?? b.amount };
        b.spec.end = addDays(eff, -1);
        s.bills.push(copy);
        break;
      }
      case 'removeBill': { const b = s.bills.find((x) => x.id === c.billId); if (b) b.spec.end = addDays(eff, -1); break; }
      case 'weekly': s.settings.weekly.total = c.amount ?? s.settings.weekly.total; s.settings.weekly.lines = []; break;
      case 'purchase':
        s.transactions.push({ id: 'sc_' + uid(), date: eff < T ? T : eff, type: 'expense', amount: c.amount || 0, accountId: c.accountId, merchant: c.name || 'Large purchase', categoryId: null, createdAt: Date.now(), hypothetical: true });
        break;
      case 'payoffDebt': {
        const d = s.debts.find((x) => x.id === c.debtId);
        if (!d) break;
        const bal = debtBalance(state, d);
        const date = eff < T ? T : eff;
        s.transactions.push({ id: 'sc_' + uid(), date, type: 'debtPayment', amount: bal, accountId: c.accountId || d.accountId, toAccountId: d.linkedAccountId || null, debtId: d.id, merchant: `Pay off ${d.name}`, createdAt: Date.now(), hypothetical: true });
        d.payoffDate = date;
        for (const b of s.bills) if (b.debtId === d.id) b.spec.end = date;
        d.schedule = false;
        break;
      }
      case 'extraDebt':
        s.scenarioExtraDebt += c.amount || 0;
        s.transfers.push({ id: 'sc_' + uid(), name: 'Extra debt payment', amount: c.amount || 0, spec: { freq: 'monthly', anchor: c.anchor || eff, interval: 1 }, fromAccountId: c.accountId, toAccountId: null });
        break;
      case 'savings': { const g = s.goals.find((x) => x.id === c.goalId); if (g) g.contribution = c.amount ?? g.contribution; break; }
      case 'addSavings':
        s.transfers.push({ id: 'sc_' + uid(), name: c.name || 'Savings', amount: c.amount || 0, spec: { freq: c.freq || 'monthly', anchor: c.anchor || eff, interval: 1 }, fromAccountId: c.accountId, toAccountId: c.toAccountId || null, isSavings: true });
        break;
    }
  }
  return s;
}

/** Summaries for 1/3/6/12-month horizons. */
export function forecast(state, scenario = null, months = [1, 3, 6, 12]) {
  const T = today();
  const s = scenario ? applyScenario(state, scenario) : state;
  const maxTo = addMonths(T, Math.max(...months));
  const proj = project(s, { from: T, to: maxTo });
  const accs = activeAccounts(s);
  const activeDebts = s.debts.filter((d) => !d.archived);
  const debtInput = activeDebts.map((d) => ({ id: d.id, name: d.name, balance: debtBalance(state, d), apr: d.apr || 0, minPayment: d.minPayment + (d.extraPayment || 0), order: d.order }));
  const lumps = [];
  for (const d of activeDebts) if (d.payoffDate) lumps.push({ month: Math.max(1, Math.ceil(diffDays(T, d.payoffDate) / 30.44)), id: d.id });
  const debtSim = simulatePayoff(debtInput,
    { strategy: s.settings.debt?.strategy, extra: (s.settings.debt?.extra || 0) + (s.scenarioExtraDebt || 0), maxMonths: 13 * 12 });
  const savingsNow = sum(s.goals.filter((g) => !g.archived), (g) => goalSaved(state, g.id));
  return months.map((m) => {
    const to = addMonths(T, m);
    const ev = proj.events.filter((e) => e.date <= to);
    const day = proj.days.find((d) => d.date === to) || proj.days[proj.days.length - 1];
    const income = sum(ev.filter((e) => e.kind === 'income'), (e) => e.amount);
    // transfers between your own accounts are not expenses; only outflow-only transfers (e.g. extra debt payments) count
    const bills = -sum(ev.filter((e) => (e.kind === 'bill' || (e.kind === 'transfer' && !e.toAccountId)) && !e.inflow && e.amount < 0), (e) => e.amount);
    const debtPay = -sum(ev.filter((e) => e.kind === 'debt' && !e.inflow), (e) => e.amount) + sum(ev.filter((e) => e.kind === 'recorded' && e.type === 'debtPayment' && e.amount < 0), (e) => -e.amount);
    const allowance = -sum(ev.filter((e) => e.kind === 'allowance'), (e) => e.amount);
    const other = sum(ev.filter((e) => e.kind === 'recorded' && e.spend > 0 && e.amount < 0), (e) => e.spend);
    const savings = sum(ev.filter((e) => e.kind === 'goal' && e.inflow), (e) => e.amount);
    const point = debtSim.timeline[Math.min(m, debtSim.timeline.length - 1)];
    let debt = point ? point.total : 0;
    // debts paid off by a scenario before this horizon are removed from the simulation
    if (lumps.length) {
      const remaining = debtInput.filter((d) => !lumps.some((l) => l.id === d.id && l.month <= m));
      debt = simulatePayoff(remaining, { strategy: s.settings.debt?.strategy, extra: (s.settings.debt?.extra || 0) + (s.scenarioExtraDebt || 0), maxMonths: m }).timeline.slice(-1)[0]?.total ?? 0;
    }
    const balances = {};
    for (const a of accs) balances[a.id] = day.balances[a.id];
    return {
      months: m, to, income, expenses: bills + debtPay + allowance + other, bills, debtPayments: debtPay, allowance, other, savings,
      savingsTotal: savingsNow + savings, net: income - (bills + debtPay + allowance + other),
      available: day.available, cash: day.cash, balances, debt,
      weeklyAllowance: s.settings.weekly.total,
      lowest: Math.min(...proj.days.filter((d) => d.date <= to).map((d) => d.available)),
      shortfalls: proj.shortfalls.filter((x) => x.date <= to),
    };
  });
}

export function scenarioSeries(state, scenario, months = 12) {
  const T = today();
  const s = scenario ? applyScenario(state, scenario) : state;
  const p = project(s, { from: T, to: addMonths(T, months) });
  return p.days.filter((_, i) => i % 3 === 0 || i === p.days.length - 1).map((d) => ({ date: d.date, value: d.available }));
}

/** Hourly paycheck estimate (per pay period, cents). */
export function hourlyPaycheck(c) {
  const rate = Number(c.rate) || 0, reg = Number(c.regularHours) || 0, ot = Number(c.overtimeHours) || 0;
  const mult = Number(c.otMultiplier) || 1.5, diff = Number(c.differential) || 0, diffHours = Number(c.differentialHours) || 0;
  const gross = rate * reg + rate * mult * ot + diff * diffHours;
  const deductions = Number(c.deductions) || 0; // dollars per paycheck (pre-tax benefits, 401k, etc.)
  const taxable = Math.max(0, gross - (c.deductionsPreTax ? deductions : 0));
  const tax = taxable * ((Number(c.taxRate) || 0) / 100);
  const net = gross - tax - deductions;
  return { gross: Math.round(gross * 100), tax: Math.round(tax * 100), deductions: Math.round(deductions * 100), net: Math.round(net * 100) };
}
export { accountById };
