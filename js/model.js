// Data model: collections, defaults, sample data, import validation and migrations.
import { addDays, makeDate, parts, startOfWeek, dow, isISO, today } from './dates.js';

export const SCHEMA_VERSION = 1;
export const COLLECTIONS = ['accounts', 'transactions', 'incomes', 'bills', 'categories', 'goals', 'goalEntries',
  'debts', 'transfers', 'overrides', 'paycheckPlans', 'monthPlans', 'scenarios'];

export const ACCOUNT_TYPES = {
  checking: 'Checking', bills: 'Bills', spending: 'Everyday spending', savings: 'Savings',
  emergency: 'Emergency fund', credit: 'Credit card', cash: 'Cash',
};
export const TX_TYPES = {
  expense: 'Expense', income: 'Income', refund: 'Refund / return', transfer: 'Transfer',
  savings: 'Savings contribution', debtPayment: 'Debt payment', adjustment: 'Balance adjustment',
};
export const INCOME_KINDS = { job: 'Job / salary', overtime: 'Overtime', prn: 'PRN', contract: 'Travel contract', bonus: 'Bonus', other: 'Other' };
export const DEBT_KINDS = { credit: 'Credit card', auto: 'Car loan', camper: 'Camper / RV loan', personal: 'Personal loan', student: 'Student loan', heloc: 'Home equity loan', bnpl: 'Buy now, pay later', tax: 'Tax debt', medical: 'Medical debt', other: 'Other' };

export const PALETTE = ['#7d9b84', '#c49a6c', '#6f8fa8', '#b5838d', '#8e9aaf', '#a3b18a', '#d4a373', '#6d8a96', '#9c89b8',
  '#c9ada7', '#84a59d', '#e5989b', '#b7b7a4', '#7f9172', '#a68a64', '#5e7d7e', '#c08497', '#8d99ae', '#bc8a5f', '#90a17d'];

export const DEFAULT_CATEGORY_NAMES = ['Groceries', 'Household', 'Gas', 'Bills', 'Extra', 'Person 1', 'Person 2', 'Person 3', 'Eating out',
  'Entertainment', 'Clothing', 'Personal care', 'Medical', 'Pets', 'Subscriptions', 'Home improvements',
  'Vehicle maintenance', 'Travel', 'Gifts', 'Miscellaneous'];

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export const DASHBOARD_CARDS = {
  warnings: 'Warnings & alerts', totals: 'Total available', accounts: 'Account balances', weekly: 'This week’s spending',
  paycheck: 'Next paycheck', upcoming: 'Upcoming bills', overdue: 'Overdue bills', month: 'This month (income, expenses, remaining)',
  savings: 'Savings goals', debt: 'Debt', projected: 'Projected end-of-month balances',
};

export function defaultSettings() {
  return {
    theme: 'system',
    weekStartDay: 0,
    weekly: { total: 100000, lines: [], rollover: false, rolloverStart: null, spendingAccountId: null },
    dashboard: Object.keys(DASHBOARD_CARDS).map((id) => ({ id, on: true })),
    calendarColors: { income: '#5f8f6e', bill: '#c58b3c', paid: '#9fb5a6', overdue: '#c0564b', transfer: '#6f83ad', savings: '#3f9289', debt: '#94709f', expense: '#9a9a94' },
    alerts: { upcomingBills: true, billDays: 3, overdue: true, payday: true, paydayDays: 2, lowBalance: true, shortfall: true,
      categoryLimits: true, categoryThreshold: 80, weeklyLimit: true, savingsMilestones: true, debtMilestones: true, device: false },
    planner: { method: 'jit', count: 6, projectTransfers: true },
    projection: { includeAllowance: true },
    bills: { autoRecordAutopay: true },
    debt: { strategy: 'avalanche', extra: 0 },
    recent: { accounts: [], categories: [] },
    backup: { lastBackupAt: null, remindDays: 7 },
    notified: {},
    seenAlerts: {},
    onboarded: false,
    sampleLoaded: false,
    sampleOpenings: {},
  };
}

export function emptyState() {
  const s = { meta: { schemaVersion: SCHEMA_VERSION, createdAt: new Date().toISOString() }, settings: defaultSettings(), _v: 0 };
  for (const c of COLLECTIONS) s[c] = [];
  return s;
}

export function defaultCategories() {
  return DEFAULT_CATEGORY_NAMES.map((name, i) => ({
    id: 'cat_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name, color: PALETTE[i % PALETTE.length], order: i,
    parentId: null, monthlyLimit: null, excludeWeekly: name === 'Bills', archived: false,
  }));
}

export function defaultAccounts(t = today()) {
  const mk = (id, name, type, order, includeInAvailable, color) => ({ id, name, type, openingBalance: 0, openingDate: t,
    minCushion: 0, includeInAvailable, color, archived: false, order, notes: '' });
  return [
    mk('acc_bills', 'Bills account', 'bills', 0, true, '#7d9b84'),
    mk('acc_spending', 'Everyday spending', 'spending', 1, true, '#6f8fa8'),
    mk('acc_savings', 'Savings', 'savings', 2, false, '#c49a6c'),
    mk('acc_emergency', 'Emergency Fund', 'emergency', 3, false, '#b5838d'),
  ];
}

export function initialState(t = today()) {
  const s = emptyState();
  s.accounts = defaultAccounts(t);
  s.categories = defaultCategories();
  s.settings.weekly.spendingAccountId = 'acc_spending';
  return s;
}

/** Normalize a schedule spec. */
export function spec(freq, anchor, extra = {}) { return { freq, anchor, interval: 1, days: null, dates: [], start: null, end: null, weekendAdjust: 'none', ...extra }; }

/** Sample data relative to today. Every record is tagged sample:true so it can be removed. */
export function sampleRecords(state, t = today()) {
  const S = { sample: true };
  const out = { accounts: [], transactions: [], incomes: [], bills: [], goals: [], goalEntries: [], debts: [], transfers: [], categories: [], openings: {} };
  const start = addDays(t, -63);
  const cat = (name) => state.categories.find((c) => c.name === name)?.id || null;
  // Opening balances for the core accounts (restored when sample data is cleared)
  out.openings = { acc_bills: 240000, acc_spending: 65000, acc_savings: 300000, acc_emergency: 320000 };

  const visa = { id: 'acc_sample_visa', name: 'Visa (sample)', type: 'credit', openingBalance: -234000, openingDate: start, minCushion: 0,
    includeInAvailable: false, color: '#8e9aaf', archived: false, order: 10, notes: '', ...S };
  out.accounts.push(visa);

  // Next Friday payday, biweekly
  let payday = addDays(t, (5 - dow(t) + 7) % 7);
  const job = { id: 'inc_sample_job', name: 'Hospital — RN (sample)', kind: 'job', amount: 315000, spec: spec('biweekly', payday, { start: addDays(start, -14) }),
    accountId: 'acc_bills', variable: false, archived: false, notes: '', ...S };
  const prn = { id: 'inc_sample_prn', name: 'PRN shifts (sample)', kind: 'prn', amount: 64000, spec: spec('irregular', addDays(t, 9), { dates: [addDays(t, 23), addDays(t, 37)] }),
    accountId: 'acc_spending', variable: true, archived: false, notes: '', ...S };
  out.incomes.push(job, prn);

  const { y, m } = parts(t);
  const bill = (id, name, amount, day, extra = {}) => ({ id: 'bill_sample_' + id, name, amount, spec: spec('monthly', makeDate(y, m, day), { start }),
    accountId: 'acc_bills', categoryId: cat('Bills'), autopay: false, notes: '', debtId: null, archived: false, autoFrom: t, ...S, ...extra });
  out.bills.push(
    bill('mortgage', 'Mortgage', 165000, 1),
    bill('internet', 'Internet', 7500, 8, { autopay: true }),
    bill('electric', 'Electric', 14500, 12),
    bill('insurance', 'Car insurance', 21000, 15),
    bill('car', 'Car loan payment', 48500, 18, { debtId: 'debt_sample_car' }),
    bill('water', 'Water', 6200, 20),
    bill('phone', 'Phone', 12000, 22),
    bill('streaming', 'Streaming', 2299, 5, { autopay: true, categoryId: cat('Subscriptions') }),
    bill('visa', 'Visa payment', 7500, 25, { debtId: 'debt_sample_visa' }),
    { ...bill('prime', 'Amazon Prime', 13900, 1), spec: spec('annual', makeDate(y + 1, 3, 1)), categoryId: cat('Subscriptions') },
  );

  out.debts.push(
    { id: 'debt_sample_visa', name: 'Visa (sample)', kind: 'credit', startingBalance: 300000, balance: 234000, balanceDate: start, apr: 24.99, minPayment: 7500,
      spec: spec('monthly', makeDate(y, m, 25)), accountId: 'acc_bills', linkedAccountId: visa.id, extraPayment: 0, order: 0, archived: false, ...S },
    { id: 'debt_sample_car', name: 'Car loan (sample)', kind: 'auto', startingBalance: 2200000, balance: 1420000, balanceDate: start, apr: 6.9, minPayment: 48500,
      spec: spec('monthly', makeDate(y, m, 18)), accountId: 'acc_bills', linkedAccountId: null, extraPayment: 0, order: 1, archived: false, ...S },
    { id: 'debt_sample_camper', name: 'Camper loan (sample)', kind: 'camper', startingBalance: 1500000, balance: 980000, balanceDate: start, apr: 8.5, minPayment: 21000,
      spec: spec('monthly', makeDate(y, m, 10), { start }), accountId: 'acc_bills', linkedAccountId: null, extraPayment: 0, order: 2, archived: false, ...S },
  );

  out.goals.push(
    { id: 'goal_sample_ef', name: 'Emergency fund', target: 1000000, deadline: null, contribution: 10000, spec: spec('biweekly', payday), accountId: 'acc_emergency', fundingAccountId: 'acc_bills', color: '#b5838d', archived: false, allowShared: false, order: 0, ...S },
    { id: 'goal_sample_bath', name: 'Bathroom renovation', target: 800000, deadline: makeDate(y, m + 10, 1), contribution: 15000, spec: spec('biweekly', payday), accountId: 'acc_savings', fundingAccountId: 'acc_bills', color: '#6f8fa8', archived: false, allowShared: false, order: 1, ...S },
    { id: 'goal_sample_xmas', name: 'Christmas', target: 120000, deadline: makeDate(y + 1, 12, 1), contribution: 5000, spec: spec('monthly', makeDate(y, m + 1, 1)), accountId: 'acc_savings', fundingAccountId: 'acc_spending', color: '#c0564b', archived: false, allowShared: false, order: 2, ...S },
  );
  out.goalEntries.push(
    { id: 'ge_sample_1', goalId: 'goal_sample_ef', date: start, amount: 320000, txId: null, note: 'Starting balance', ...S },
    { id: 'ge_sample_2', goalId: 'goal_sample_bath', date: start, amount: 150000, txId: null, note: 'Starting balance', ...S },
    { id: 'ge_sample_3', goalId: 'goal_sample_xmas', date: start, amount: 90000, txId: null, note: 'Starting balance', ...S },
  );

  // Received paychecks & paid bills in the past (one bill deliberately left overdue: Water)
  const tx = (o) => out.transactions.push({ id: uid(), notes: '', subcategoryId: null, toAccountId: null, categoryId: null, goalId: null, debtId: null, link: null, createdAt: Date.now(), ...S, ...o });
  for (let d = job.spec.anchor; d > start; d = addDays(d, -14)) {
    if (d > t) continue;
    tx({ date: d, type: 'income', amount: 315000, accountId: 'acc_bills', merchant: job.name, link: { kind: 'income', id: job.id, occ: d } });
    tx({ date: d, type: 'transfer', amount: 120000, accountId: 'acc_bills', toAccountId: 'acc_spending', merchant: 'Paycheck → spending' });
  }
  for (const b of out.bills) {
    if (b.spec.freq !== 'monthly') continue;
    for (let k = -3; k <= 0; k++) {
      const d = makeDate(y, m + k, parts(b.spec.anchor).d);
      if (d >= t || d < start) continue;
      if (b.id === 'bill_sample_water' && k === -1) continue; // left unpaid on purpose to demo an overdue bill
      const base = { date: d, amount: b.amount, accountId: b.accountId, merchant: b.name, link: { kind: 'bill', id: b.id, occ: d } };
      if (b.debtId) { const dbt = out.debts.find((x) => x.id === b.debtId); tx({ ...base, type: 'debtPayment', debtId: b.debtId, toAccountId: dbt.linkedAccountId }); }
      else tx({ ...base, type: 'expense', categoryId: b.categoryId });
    }
  }
  const camper = out.debts.find((x) => x.id === 'debt_sample_camper');
  for (let k = -3; k <= 0; k++) {
    const d = makeDate(y, m + k, 10);
    if (d >= t || d < start) continue;
    tx({ date: d, type: 'debtPayment', amount: camper.minPayment, accountId: 'acc_bills', debtId: camper.id, merchant: camper.name, link: { kind: 'debt', id: camper.id, occ: d } });
  }
  // Everyday spending (deterministic pseudo-random)
  let seed = 7;
  const rnd = (lo, hi) => { seed = (seed * 9301 + 49297) % 233280; return Math.round(lo + (seed / 233280) * (hi - lo)); };
  const shops = [['Groceries', ['Kroger', 'Aldi', 'Costco'], 2, 6000, 18000], ['Household', ['Target', 'Walmart'], 1, 2000, 7000],
    ['Gas', ['Shell', 'Speedway'], 2, 3500, 7500], ['Eating out', ['Chipotle', 'Panera', 'Pizza night'], 1, 1500, 6500],
    ['Person 1', ['Fun money'], 1, 1000, 4500], ['Person 2', ['Fun money'], 1, 1000, 4500], ['Person 3', ['School supplies', 'Activities'], 1, 800, 4000],
    ['Extra', ['Misc'], 1, 500, 3000], ['Pets', ['Chewy'], 0.3, 3000, 6000], ['Entertainment', ['Movies'], 0.3, 2000, 5000]];
  for (let w = startOfWeek(start); w <= t; w = addDays(w, 7)) {
    for (const [c, names, perWeek, lo, hi] of shops) {
      const n = perWeek >= 1 ? perWeek : rnd(0, 100) < perWeek * 100 ? 1 : 0;
      for (let i = 0; i < n; i++) {
        const d = addDays(w, rnd(0, 6));
        if (d < start || d > t) continue;
        const onCard = c === 'Household' && rnd(0, 1);
        tx({ date: d, type: 'expense', amount: rnd(lo, hi), accountId: onCard ? visa.id : 'acc_spending', categoryId: cat(c), merchant: names[rnd(0, names.length - 1)] });
      }
    }
  }
  return out;
}

export function sampleWeeklyLines(state) {
  const cat = (name) => state.categories.find((c) => c.name === name)?.id;
  return [['Groceries', 22000], ['Household', 6000], ['Gas', 18000], ['Person 1', 7000], ['Person 2', 7000], ['Extra', 10000]]
    .filter(([n]) => cat(n)).map(([n, amount]) => ({ categoryId: cat(n), amount }));
}

// ---------- Validation & migration ----------
const num = (v) => Number.isSafeInteger(v);

export function validateState(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object') return { ok: false, errors: ['File is not a Sage Budget backup.'] };
  const data = obj.data && obj.app === 'sage-budget' ? obj.data : obj;
  for (const c of COLLECTIONS) {
    if (data[c] === undefined) data[c] = [];
    if (!Array.isArray(data[c])) errors.push(`“${c}” must be a list.`);
  }
  if (errors.length) return { ok: false, errors };
  const ids = new Set();
  for (const c of COLLECTIONS) for (const r of data[c]) {
    if (!r || typeof r.id !== 'string') { errors.push(`A record in ${c} has no id.`); continue; }
    if (ids.has(c + r.id)) errors.push(`Duplicate id ${r.id} in ${c}.`);
    ids.add(c + r.id);
  }
  const accIds = new Set(data.accounts.map((a) => a.id));
  for (const a of data.accounts) if (!num(a.openingBalance)) errors.push(`Account “${a.name}” has an invalid balance.`);
  for (const t of data.transactions) {
    if (!isISO(t.date)) errors.push(`Transaction ${t.id} has an invalid date.`);
    if (!num(t.amount)) errors.push(`Transaction ${t.id} has an invalid amount.`);
    if (!accIds.has(t.accountId)) errors.push(`Transaction ${t.id} references a missing account.`);
    if (errors.length > 25) break;
  }
  if (!data.categories.length) data.categories = defaultCategories();
  const settings = { ...defaultSettings(), ...(data.settings || {}) };
  for (const k of Object.keys(defaultSettings())) {
    const d = defaultSettings()[k];
    if (d && typeof d === 'object' && !Array.isArray(d)) settings[k] = { ...d, ...(settings[k] || {}) };
  }
  data.settings = settings;
  data.meta = { schemaVersion: SCHEMA_VERSION, ...(data.meta || {}) };
  return { ok: errors.length === 0, errors, state: data };
}

/** Upgrade older data in place. Add new steps here as the schema grows — never drop user data. */
export function migrate(state) {
  const v = state.meta?.schemaVersion || 1;
  if (v < SCHEMA_VERSION) { /* future migrations */ }
  const defs = defaultSettings();
  state.settings = { ...defs, ...(state.settings || {}) };
  for (const k of Object.keys(defs)) {
    const d = defs[k];
    if (d && typeof d === 'object' && !Array.isArray(d)) state.settings[k] = { ...d, ...(state.settings[k] || {}) };
  }
  // ensure every dashboard card exists (new cards added in updates appear, nothing is removed)
  const have = new Set(state.settings.dashboard.map((c) => c.id));
  for (const id of Object.keys(DASHBOARD_CARDS)) if (!have.has(id)) state.settings.dashboard.push({ id, on: true });
  state.meta = { ...(state.meta || {}), schemaVersion: SCHEMA_VERSION };
  return state;
}
