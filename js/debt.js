// Debt payoff simulation (snowball / avalanche / custom). ESTIMATES ONLY.
// Assumptions: interest accrues monthly at APR ÷ 12 on the balance at the start of each month and is
// rounded to the cent; payments are applied at the end of the month; no new charges; APR and minimum
// payments stay fixed; freed-up minimum payments roll to the next debt ("rollover").
import { addMonths, today } from './dates.js';

export const ASSUMPTIONS = [
  'Interest is estimated monthly: balance × APR ÷ 12, rounded to the cent.',
  'Payments are applied once per month after interest is added.',
  'No new purchases or fees are added to any balance.',
  'Interest rates and minimum payments stay the same (real credit-card minimums usually shrink as the balance falls).',
  'When a debt is paid off, its minimum payment rolls to the next debt in your chosen order (except in the “minimums only” comparison).',
  'Promotional 0% periods, daily compounding and payment timing differences are not modeled.',
];

/**
 * debts: [{id, name, balance, apr, minPayment}]  (cents, APR as percent)
 * opts: {strategy:'avalanche'|'snowball'|'custom', extra (cents/month), rollover (bool), startDate, lumpSums:[{month, amount, debtId?}]}
 */
export function simulatePayoff(debts, opts = {}) {
  const strategy = opts.strategy || 'avalanche';
  const extra = Math.max(0, opts.extra || 0);
  const rollover = opts.rollover !== false;
  const start = opts.startDate || today();
  const maxMonths = opts.maxMonths || 600;
  const list = debts.filter((d) => d.balance > 0).map((d, i) => ({ ...d, bal: d.balance, interest: 0, paid: 0, payoffMonth: null, idx: i }));
  const order = () => {
    const open = list.filter((d) => d.bal > 0);
    if (strategy === 'snowball') return open.sort((a, b) => a.bal - b.bal || b.apr - a.apr);
    if (strategy === 'custom') return open.sort((a, b) => (a.order ?? a.idx) - (b.order ?? b.idx));
    return open.sort((a, b) => b.apr - a.apr || a.bal - b.bal);
  };
  const budget = list.reduce((t, d) => t + d.minPayment, 0) + extra;
  const timeline = [{ month: 0, date: start, total: list.reduce((t, d) => t + d.bal, 0) }];
  let month = 0, totalInterest = 0, stuck = false;
  while (list.some((d) => d.bal > 0) && month < maxMonths) {
    month++;
    for (const d of list) if (d.bal > 0) { const i = Math.round((d.bal * (d.apr || 0)) / 100 / 12); d.bal += i; d.interest += i; totalInterest += i; }
    let pool = rollover ? budget : extra;
    // minimums first
    for (const d of list) {
      if (d.bal <= 0) continue;
      const p = Math.min(d.bal, d.minPayment);
      d.bal -= p; d.paid += p;
      if (rollover) pool -= p;
    }
    for (const ls of opts.lumpSums || []) if (ls.month === month) pool += ls.amount;
    // extra / rolled-over money to target debts in order
    for (const d of order()) {
      if (pool <= 0) break;
      const p = Math.min(d.bal, pool);
      d.bal -= p; d.paid += p; pool -= p;
    }
    for (const d of list) if (d.bal <= 0 && d.payoffMonth === null) d.payoffMonth = month;
    const total = list.reduce((t, d) => t + Math.max(0, d.bal), 0);
    timeline.push({ month, date: addMonths(start, month), total });
    if (month > 24 && total >= timeline[month - 12].total) { stuck = true; break; } // not shrinking: payments don't cover interest
  }
  const done = list.every((d) => d.bal <= 0);
  return {
    months: done ? month : null,
    debtFreeDate: done ? addMonths(start, month) : null,
    totalInterest, stuck: stuck || !done,
    perDebt: list.map((d) => ({ id: d.id, name: d.name, payoffMonth: d.payoffMonth, payoffDate: d.payoffMonth ? addMonths(start, d.payoffMonth) : null,
      interest: d.interest, totalPaid: d.paid, negative: Math.round((d.balance * (d.apr || 0)) / 1200) >= d.minPayment && d.minPayment > 0 })),
    timeline,
  };
}

/** Compare a plan against paying only minimums (no rollover, no extra). */
export function comparePlans(debts, opts) {
  const plan = simulatePayoff(debts, opts);
  const minimum = simulatePayoff(debts, { ...opts, extra: 0, rollover: false });
  return {
    plan, minimum,
    interestSaved: minimum.stuck || plan.stuck ? null : minimum.totalInterest - plan.totalInterest,
    monthsSaved: minimum.months && plan.months ? minimum.months - plan.months : null,
  };
}
