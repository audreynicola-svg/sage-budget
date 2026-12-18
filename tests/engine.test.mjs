// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMoney, toInput, fmt, split } from '../js/money.js';
import * as D from '../js/dates.js';
import { occurrences, adjustWeekend } from '../js/recurrence.js';
import { initialState, sampleRecords, spec, uid, validateState } from '../js/model.js';
import * as L from '../js/ledger.js';
import { buildPaycheckPlan } from '../js/planner.js';
import { simulatePayoff, comparePlans } from '../js/debt.js';
import { project, applyScenario, forecast, hourlyPaycheck } from '../js/projection.js';
import { byCategory, summary } from '../js/analytics.js';
import { computeAlerts } from '../js/alerts.js';
import { parseCSV, buildImport, guessMapping, transactionsToCSV } from '../js/csv.js';

const T = '2026-12-18'; // a Friday
D.setToday(T);
const tx = (o) => ({ id: uid(), notes: '', toAccountId: null, categoryId: null, subcategoryId: null, link: null, createdAt: 1, merchant: '', ...o });
function fresh() { const s = initialState('2026-12-01'); s.settings.weekly.total = 0; return s; }

test('money parsing & formatting is exact', () => {
  assert.equal(parseMoney('$1,234.56'), 123456);
  assert.equal(parseMoney('0.1') + parseMoney('0.2'), 30);
  assert.equal(parseMoney('(4.50)'), -450);
  assert.equal(parseMoney('-12'), -1200);
  assert.equal(parseMoney('1.005'), 101);
  assert.equal(parseMoney(19.99), 1999);
  assert.ok(Number.isNaN(parseMoney('abc')));
  assert.equal(toInput(-5), '-0.05');
  assert.equal(fmt(123456), '$1,234.56');
  assert.equal(fmt(-500), '−$5.00');
  assert.deepEqual(split(1000, 3), [334, 333, 333]);
});

test('dates handle month lengths and leap years', () => {
  assert.equal(D.makeDate(2027, 2, 31), '2027-02-28');
  assert.equal(D.makeDate(2028, 2, 31), '2028-02-29');
  assert.equal(D.makeDate(2026, 13, 5), '2027-01-05');
  assert.equal(D.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(D.addDays('2026-03-07', 1), '2026-03-08'); // DST weekend
  assert.equal(D.diffDays('2026-12-18', '2027-01-01'), 14);
  assert.equal(D.startOfWeek('2026-12-18', 0), '2026-12-13');
  assert.equal(D.startOfWeek('2026-12-18', 1), '2026-12-14');
});

test('monthly on the 31st clamps per month without drifting', () => {
  const o = occurrences(spec('monthly', '2027-01-31'), '2027-01-01', '2027-05-31').map((x) => x.date);
  assert.deepEqual(o, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
});
test('annual leap-day bill', () => {
  const o = occurrences(spec('annual', '2028-02-29'), '2028-01-01', '2032-12-31').map((x) => x.date);
  assert.deepEqual(o, ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
});
test('biweekly paychecks across year end, back to start date', () => {
  const s = spec('biweekly', '2026-12-25', { start: '2026-11-01' });
  const o = occurrences(s, '2026-11-01', '2027-01-31').map((x) => x.date);
  assert.deepEqual(o, ['2026-11-13', '2026-11-27', '2026-12-11', '2026-12-25', '2027-01-08', '2027-01-22']);
  assert.equal(occurrences(s, '2027-01-01', '2027-12-31').length, 26);
});
test('semimonthly 15th & last day, quarterly, weekend adjust, end date, once, irregular', () => {
  const sm = occurrences(spec('semimonthly', '2027-01-15', { days: [15, 31] }), '2027-01-01', '2027-02-28').map((x) => x.date);
  assert.deepEqual(sm, ['2027-01-15', '2027-01-31', '2027-02-15', '2027-02-28']);
  const q = occurrences(spec('quarterly', '2026-11-30'), '2026-11-01', '2027-12-31').map((x) => x.date);
  assert.deepEqual(q, ['2026-11-30', '2027-02-28', '2027-05-30', '2027-08-30', '2027-11-30']);
  assert.equal(adjustWeekend('2027-01-16', 'before'), '2027-01-15'); // Sat → Fri
  const adj = occurrences(spec('semimonthly', '2027-01-15', { days: [15, 31], weekendAdjust: 'before' }), '2027-01-01', '2027-01-31');
  assert.deepEqual(adj.map((x) => [x.occ, x.date]), [['2027-01-15', '2027-01-15'], ['2027-01-31', '2027-01-29']]);
  assert.equal(occurrences(spec('weekly', '2026-12-01', { end: '2026-12-22' }), '2026-12-01', '2027-03-01').length, 4);
  assert.equal(occurrences(spec('once', '2027-01-05'), '2026-12-01', '2027-03-01').length, 1);
  assert.equal(occurrences(spec('irregular', '2027-01-05', { dates: ['2027-02-01', '2026-12-30'] }), '2026-12-01', '2027-03-01').length, 3);
  assert.equal(occurrences(spec('everyNWeeks', '2026-12-04', { interval: 3 }), '2026-12-01', '2027-01-31').length, 3);
});

test('balances: expenses, income, transfers, credit card purchases & payments are not double counted', () => {
  const s = fresh();
  s.accounts[0].openingBalance = 100000; // Bills account
  s.accounts.push({ id: 'cc', name: 'Visa', type: 'credit', openingBalance: 0, openingDate: '2026-12-01', includeInAvailable: false });
  s.transactions.push(
    tx({ date: '2026-12-02', type: 'income', amount: 200000, accountId: 'acc_bills' }),
    tx({ date: '2026-12-03', type: 'transfer', amount: 50000, accountId: 'acc_bills', toAccountId: 'acc_spending' }),
    tx({ date: '2026-12-04', type: 'expense', amount: 12345, accountId: 'acc_spending', categoryId: 'cat_groceries' }),
    tx({ date: '2026-12-05', type: 'expense', amount: 10000, accountId: 'cc', categoryId: 'cat_gas' }),
    tx({ date: '2026-12-06', type: 'debtPayment', amount: 10000, accountId: 'acc_bills', toAccountId: 'cc' }),
    tx({ date: '2026-12-07', type: 'refund', amount: 345, accountId: 'acc_spending', categoryId: 'cat_groceries' }),
    tx({ date: '2026-11-15', type: 'expense', amount: 99999, accountId: 'acc_spending' }), // before starting-balance date → history only
    tx({ date: '2026-12-25', type: 'expense', amount: 1000, accountId: 'acc_spending' }), // future dated
  );
  L.touch(s);
  const b = L.accountBalances(s, T);
  assert.equal(b.acc_bills, 100000 + 200000 - 50000 - 10000);
  assert.equal(b.acc_spending, 50000 - 12345 + 345);
  assert.equal(b.cc, 0);
  assert.equal(L.accountBalances(s, '2026-12-31').acc_spending, 50000 - 12345 + 345 - 1000);
  const a = L.rangeActuals(s, '2026-12-01', '2026-12-18');
  assert.equal(a.spending, 12345 + 10000 - 345); // CC payment & transfer excluded
  assert.equal(a.income, 200000);
  assert.equal(a.debtPayments, 10000);
  const t = L.totals(s, T);
  assert.equal(t.available, b.acc_bills + b.acc_spending);
});

test('bill occurrences: paid, partial, overdue, override, no duplicate payment', () => {
  const s = fresh();
  s.bills.push({ id: 'b1', name: 'Electric', amount: 15000, spec: spec('monthly', '2026-12-10', { start: '2026-11-10' }), accountId: 'acc_bills', categoryId: 'cat_bills', autopay: false });
  L.touch(s);
  let occ = L.occurrenceList(s, L.findItem(s, 'bill', 'b1'), '2026-11-01', '2027-01-31');
  assert.deepEqual(occ.map((o) => o.status), ['overdue', 'overdue', 'upcoming']);
  const p = L.buildPayment(s, occ[0], { amount: 5000, date: '2026-11-10' });
  assert.equal(p.tx.type, 'expense');
  s.transactions.push(p.tx); L.touch(s);
  occ = L.occurrenceList(s, L.findItem(s, 'bill', 'b1'), '2026-11-01', '2027-01-31');
  assert.equal(occ[0].status, 'partial');
  assert.equal(occ[0].remaining, 10000);
  s.transactions.push(L.buildPayment(s, occ[0]).tx); L.touch(s);
  occ = L.occurrenceList(s, L.findItem(s, 'bill', 'b1'), '2026-11-01', '2027-01-31');
  assert.equal(occ[0].status, 'paid');
  assert.equal(occ[0].remaining, 0);
  // change one month's amount & date only
  s.overrides.push({ id: L.overrideId('bill', 'b1', '2027-01-10'), amount: 22000, date: '2027-01-12' }); L.touch(s);
  occ = L.occurrenceList(s, L.findItem(s, 'bill', 'b1'), '2027-01-01', '2027-02-28');
  assert.deepEqual(occ.map((o) => [o.date, o.amount]), [['2027-01-12', 22000], ['2027-02-10', 15000]]);
  assert.equal(L.overdueBills(s).length, 1);
});

test('expected vs received paychecks; projections use expected only until received', () => {
  const s = fresh();
  s.incomes.push({ id: 'i1', name: 'Job', amount: 200000, spec: spec('biweekly', '2026-12-25'), accountId: 'acc_bills' });
  L.touch(s);
  let p = project(s, { from: T, to: '2026-12-31', includeAllowance: false, includePlanner: false });
  assert.equal(p.end.acc_bills, 200000);
  assert.equal(L.accountBalances(s, T).acc_bills, 0); // not received yet
  const o = L.nextPaychecks(s, 1)[0];
  s.transactions.push(L.buildPayment(s, o, { amount: 195000, date: '2026-12-25' }).tx); L.touch(s);
  p = project(s, { from: T, to: '2026-12-31', includeAllowance: false, includePlanner: false });
  assert.equal(p.end.acc_bills, 195000); // actual, not 395000
});

test('weekly budget with category lines and rollover', () => {
  const s = fresh();
  s.settings.weekly = { total: 100000, lines: [{ categoryId: 'cat_groceries', amount: 40000 }, { categoryId: 'cat_gas', amount: 28000 }], rollover: true, rolloverStart: '2026-12-06', spendingAccountId: 'acc_spending' };
  s.transactions.push(
    tx({ date: '2026-12-08', type: 'expense', amount: 30000, accountId: 'acc_spending', categoryId: 'cat_groceries' }), // last week: 100 under
    tx({ date: '2026-12-15', type: 'expense', amount: 45000, accountId: 'acc_spending', categoryId: 'cat_groceries' }),
    tx({ date: '2026-12-16', type: 'expense', amount: 5000, accountId: 'acc_spending', categoryId: 'cat_extra' }),
    tx({ date: '2026-12-16', type: 'expense', amount: 99900, accountId: 'acc_spending', categoryId: 'cat_bills' }), // excluded category
  );
  L.touch(s);
  const w = L.weeklyStatus(s, T);
  assert.equal(w.start, '2026-12-13');
  const g = w.lines.find((l) => l.categoryId === 'cat_groceries');
  assert.equal(g.carry, 10000);
  assert.equal(g.remaining, 40000 + 10000 - 45000);
  assert.equal(w.spent, 50000);
  assert.equal(w.totalAvailable, 100000 + 100000 - 30000);
  s.settings.weekly.rollover = false; L.touch(s);
  assert.equal(L.weeklyStatus(s, T).remaining, 100000 - 50000);
});

test('paycheck planner covers bills before the next payday and flags shortfalls', () => {
  const s = fresh();
  s.accounts[0].openingBalance = 20000;
  s.incomes.push({ id: 'i1', name: 'Job', amount: 150000, spec: spec('biweekly', '2026-12-25'), accountId: 'acc_bills' });
  s.bills.push(
    { id: 'rent', name: 'Rent', amount: 160000, spec: spec('monthly', '2027-01-01'), accountId: 'acc_bills' },
    { id: 'phone', name: 'Phone', amount: 10000, spec: spec('monthly', '2026-12-28'), accountId: 'acc_bills' },
  );
  s.settings.weekly = { total: 30000, lines: [], spendingAccountId: 'acc_spending' };
  L.touch(s);
  const plan = buildPaycheckPlan(s, { count: 4 });
  assert.equal(plan.groups[0].date, '2026-12-25');
  const g0 = plan.groups[0];
  const bills0 = g0.lines.find((l) => l.kind === 'bills');
  // Window 1 (Dec 25–Jan 7) needs 1,700 but the pool has only 200 → must allocate all 1,500.
  assert.equal(bills0.value, 150000);
  assert.equal(g0.leftover <= 0, true);
  assert.ok(g0.warnings.some((w) => w.type === 'spending'));
  // Override too low → future shortfall flagged
  s.paycheckPlans.push({ id: '2026-12-25', overrides: { 'bills:acc_bills': 100000 } }); L.touch(s);
  const p2 = buildPaycheckPlan(s, { count: 4 });
  assert.ok(p2.groups[0].warnings.some((w) => w.type === 'bills'));
  // Next paycheck must make up the 500 shortfall plus pre-fund 200 that the Jan 22 paycheck can't cover (rent+phone 1,700 > 1,500)
  assert.equal(p2.groups[1].lines.find((l) => l.kind === 'bills').value, 70000);
});

test('planner pre-funds a big bill that a later paycheck cannot cover alone', () => {
  const s = fresh();
  s.incomes.push({ id: 'i1', name: 'Job', amount: 100000, spec: spec('weekly', '2026-12-21'), accountId: 'acc_spending' });
  s.bills.push({ id: 'rent', name: 'Rent', amount: 250000, spec: spec('monthly', '2027-01-05'), accountId: 'acc_bills' });
  L.touch(s);
  const plan = buildPaycheckPlan(s, { count: 4 }); // Dec 21, 28, Jan 4, Jan 11
  const v = plan.groups.map((g) => g.lines.find((l) => l.kind === 'bills')?.value || 0);
  assert.equal(v[0] + v[1] + v[2], 250000);
  assert.ok(v[0] > 0 && v[1] > 0, 'earlier paychecks set money aside');
  assert.ok(plan.groups[0].transfers.some((t) => t.from === 'acc_spending' && t.to === 'acc_bills'));
});

test('debt payoff: avalanche beats minimums; interest savings; payoff dates', () => {
  const debts = [
    { id: 'a', name: 'Card', balance: 300000, apr: 24, minPayment: 9000 },
    { id: 'b', name: 'Car', balance: 1000000, apr: 6, minPayment: 30000 },
  ];
  const c = comparePlans(debts, { strategy: 'avalanche', extra: 20000, startDate: '2026-12-18' });
  assert.ok(c.plan.months < c.minimum.months);
  assert.ok(c.interestSaved > 0);
  const firstMonthInterest = Math.round((300000 * 24) / 100 / 12);
  assert.equal(firstMonthInterest, 6000);
  const snow = simulatePayoff(debts, { strategy: 'snowball', extra: 20000 });
  assert.equal(snow.perDebt.find((d) => d.id === 'a').payoffMonth <= snow.perDebt.find((d) => d.id === 'b').payoffMonth, true);
  const stuck = simulatePayoff([{ id: 'x', name: 'x', balance: 1000000, apr: 30, minPayment: 10000 }], {});
  assert.equal(stuck.stuck, true);
});

test('scenarios never modify real data', () => {
  const s = fresh();
  s.incomes.push({ id: 'i1', name: 'Job', amount: 200000, spec: spec('biweekly', '2026-12-25'), accountId: 'acc_bills' });
  L.touch(s);
  const before = JSON.stringify(s.incomes);
  const sc = { changes: [{ type: 'removeIncome', incomeId: 'i1', date: '2027-01-01' }, { type: 'purchase', amount: 500000, accountId: 'acc_bills', date: '2027-01-10' }] };
  const mod = applyScenario(s, sc);
  assert.equal(JSON.stringify(s.incomes), before);
  assert.equal(s.transactions.length, 0);
  const f0 = forecast(s, null, [1])[0];
  const f1 = forecast(s, sc, [1])[0];
  assert.ok(f1.income < f0.income);
  assert.equal(L.accountBalances(s, T).acc_bills, 0);
  assert.ok(mod.transactions.length === 1);
  const h = hourlyPaycheck({ rate: 40, regularHours: 72, overtimeHours: 8, otMultiplier: 1.5, taxRate: 20, deductions: 100 });
  assert.equal(h.gross, 336000);
  assert.equal(h.net, 336000 - 67200 - 10000);
});

test('goal allocations and debt balances', () => {
  const s = fresh();
  s.accounts[2].openingBalance = 100000;
  s.goals.push({ id: 'g1', name: 'Trip', target: 100000, accountId: 'acc_savings' }, { id: 'g2', name: 'Xmas', target: 50000, accountId: 'acc_savings' });
  s.goalEntries.push({ id: 'e1', goalId: 'g1', date: T, amount: 60000 }, { id: 'e2', goalId: 'g2', date: T, amount: 30000 });
  s.debts.push({ id: 'd1', name: 'Loan', balance: 500000, balanceDate: '2026-12-01', balanceSetAt: 0, apr: 5, minPayment: 10000 });
  s.transactions.push(tx({ date: '2026-12-10', type: 'debtPayment', amount: 10000, accountId: 'acc_bills', debtId: 'd1' }));
  L.touch(s);
  const al = L.goalAllocations(s).acc_savings;
  assert.equal(al.allocated, 90000);
  assert.equal(al.unallocated, 10000);
  assert.equal(L.debtBalance(s, s.debts[0]), 490000);
});

test('sample data loads cleanly; alerts, analytics, projections run', () => {
  const s = initialState('2026-10-01');
  const r = sampleRecords(s, T);
  for (const k of ['accounts', 'transactions', 'incomes', 'bills', 'goals', 'goalEntries', 'debts']) s[k].push(...r[k]);
  for (const [id, v] of Object.entries(r.openings)) { const a = s.accounts.find((x) => x.id === id); a.openingBalance = v; a.openingDate = D.addDays(T, -63); }
  s.settings.weekly.total = 100000;
  L.touch(s);
  assert.ok(s.transactions.length > 50);
  const bal = L.accountBalances(s, T);
  assert.ok(bal.acc_bills > 0, 'bills account positive: ' + bal.acc_bills);
  assert.ok(computeAlerts(s).length > 0);
  assert.ok(byCategory(s, '2026-11-01', T).length > 3);
  assert.ok(summary(s, '2026-11-01', T).total > 0);
  const p = project(s, { from: T, to: '2027-03-31' });
  assert.equal(p.days.length, D.diffDays(T, '2027-03-31') + 1);
  const plan = buildPaycheckPlan(s);
  assert.ok(plan.groups.length > 0);
  const f = forecast(s, null);
  assert.equal(f.length, 4);
  // validate a backup round trip
  const v = validateState(JSON.parse(JSON.stringify({ app: 'sage-budget', data: s })));
  assert.equal(v.ok, true, v.errors.join('\n'));
});

test('CSV import detects duplicates and parses formats', () => {
  const s = fresh();
  s.transactions.push(tx({ date: '2026-12-10', type: 'expense', amount: 4523, accountId: 'acc_spending', merchant: 'Kroger #123' }));
  L.touch(s);
  const rows = parseCSV('Date,Description,Amount,Category\n12/10/2026,Kroger #123,-45.23,Groceries\n2026-12-11,"Shell, Inc",-30.00,Gas\n2026-12-11,"Shell, Inc",-30.00,Gas\n12/12/26,Paycheck,1500,\n');
  const out = buildImport(s, rows, { mapping: guessMapping(rows[0]), hasHeader: true, accountId: 'acc_spending' });
  assert.equal(out.length, 4);
  assert.equal(out[0].dup, 'Already in your data');
  assert.equal(out[1].tx.merchant, 'Shell, Inc');
  assert.equal(out[1].tx.categoryId, 'cat_gas');
  assert.equal(out[2].dup, 'Repeated in this file');
  assert.equal(out[3].tx.type, 'income');
  assert.equal(out[3].tx.date, '2026-12-12');
  const csv = transactionsToCSV(s);
  assert.ok(csv.includes('45.23'));
});
