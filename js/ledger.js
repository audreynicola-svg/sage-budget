// The ledger: one consistent set of rules every screen uses for balances, schedules and budgets.
import { addDays, startOfWeek, today, monthRange, diffDays } from './dates.js';
import { occurrences } from './recurrence.js';
import { sum } from './money.js';
import { uid } from './model.js';

// ---------- caching (state._v is bumped by the store on every change) ----------
const CACHE = new WeakMap();
export function touch(state) { state._v = (state._v || 0) + 1; }
function index(state) {
  let c = CACHE.get(state);
  const day = today();
  if (c && c.v === state._v && c.day === day) return c;
  c = { v: state._v, day, paid: new Map(), paidTx: new Map(), overrides: new Map(), memo: new Map(),
    acc: new Map(state.accounts.map((a) => [a.id, a])), cat: new Map(state.categories.map((x) => [x.id, x])),
    debts: new Map(state.debts.map((d) => [d.id, d])), goals: new Map(state.goals.map((g) => [g.id, g])) };
  for (const tx of state.transactions) {
    if (!tx.link) continue;
    const k = `${tx.link.kind}:${tx.link.id}:${tx.link.occ}`;
    c.paid.set(k, (c.paid.get(k) || 0) + tx.amount);
    if (!c.paidTx.has(k)) c.paidTx.set(k, []);
    c.paidTx.get(k).push(tx);
  }
  for (const o of state.overrides) c.overrides.set(o.id, o);
  CACHE.set(state, c);
  return c;
}
export function memo(state, key, fn) {
  const m = index(state).memo;
  if (!m.has(key)) m.set(key, fn());
  return m.get(key);
}
export const accountById = (state, id) => index(state).acc.get(id);
export const categoryById = (state, id) => index(state).cat.get(id);
export const debtById = (state, id) => index(state).debts.get(id);
export const goalById = (state, id) => index(state).goals.get(id);
export const accountName = (state, id) => accountById(state, id)?.name || '—';
export const categoryName = (state, id) => categoryById(state, id)?.name || 'Uncategorized';

// ---------- transactions ----------
export const isSpendingType = (t) => t === 'expense' || t === 'refund';
/** Signed spending amount: expenses positive, refunds negative, everything else 0. */
export function spendAmount(tx) { return tx.type === 'expense' ? tx.amount : tx.type === 'refund' ? -tx.amount : 0; }

/** How a transaction changes account balances. */
export function txEffects(tx) {
  switch (tx.type) {
    case 'expense': return [{ accountId: tx.accountId, amount: -tx.amount }];
    case 'income':
    case 'refund': return [{ accountId: tx.accountId, amount: tx.amount }];
    case 'adjustment': return [{ accountId: tx.accountId, amount: tx.amount }];
    case 'transfer':
    case 'savings':
    case 'debtPayment': {
      if (tx.toAccountId && tx.toAccountId === tx.accountId) return [];
      const out = [{ accountId: tx.accountId, amount: -tx.amount }];
      if (tx.toAccountId) out.push({ accountId: tx.toAccountId, amount: tx.amount });
      return out;
    }
    default: return [];
  }
}

/** Does this transaction count toward the account balance? (Transactions before the starting-balance date are history only.) */
export function countsForAccount(state, tx, accountId) {
  const a = accountById(state, accountId);
  return !!a && tx.date >= a.openingDate;
}

/** Balances of every account as of a date (inclusive). asOf=null → all recorded transactions. */
export function accountBalances(state, asOf = null) {
  return memo(state, 'bal:' + asOf, () => {
    const bal = {};
    for (const a of state.accounts) bal[a.id] = a.openingBalance || 0;
    for (const tx of state.transactions) {
      if (asOf && tx.date > asOf) continue;
      for (const e of txEffects(tx)) if (bal[e.accountId] !== undefined && countsForAccount(state, tx, e.accountId)) bal[e.accountId] += e.amount;
    }
    return bal;
  });
}
export const balanceOf = (state, id, asOf = today()) => accountBalances(state, asOf)[id] || 0;
export const activeAccounts = (state) => state.accounts.filter((a) => !a.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

export function totals(state, asOf = today()) {
  const bal = accountBalances(state, asOf);
  let available = 0, cash = 0, creditOwed = 0;
  for (const a of activeAccounts(state)) {
    const b = bal[a.id];
    if (a.type === 'credit') { creditOwed += Math.max(0, -b); continue; }
    cash += b;
    if (a.includeInAvailable) available += b;
  }
  return { available, cash, creditOwed };
}

/** Running balance history for one account, newest first. */
export function accountHistory(state, accountId) {
  const acc = accountById(state, accountId);
  const rows = state.transactions.filter((t) => t.accountId === accountId || t.toAccountId === accountId)
    .sort((a, b) => (a.date === b.date ? (a.createdAt || 0) - (b.createdAt || 0) : a.date < b.date ? -1 : 1));
  let bal = acc.openingBalance || 0;
  const out = [];
  for (const t of rows) {
    const delta = sum(txEffects(t).filter((e) => e.accountId === accountId), (e) => e.amount);
    const counted = t.date >= acc.openingDate;
    if (counted) bal += delta;
    out.push({ tx: t, delta, balance: counted ? bal : null, counted });
  }
  return out.reverse();
}

// ---------- schedules (paychecks, bills, recurring transfers, savings contributions, debt payments) ----------
export function scheduleItems(state, { includeArchived = false } = {}) {
  return memo(state, 'items:' + includeArchived, () => {
    const items = [];
    const ok = (x) => includeArchived || !x.archived;
    for (const i of state.incomes) if (ok(i) && i.spec) items.push({ kind: 'income', id: i.id, name: i.name, amount: i.amount, spec: i.spec, accountId: i.accountId, toAccountId: null, src: i });
    const billDebt = new Set();
    for (const b of state.bills) {
      if (!ok(b) || !b.spec) continue;
      const debt = b.debtId ? debtById(state, b.debtId) : null;
      if (debt && !b.archived) billDebt.add(debt.id);
      items.push({ kind: 'bill', id: b.id, name: b.name, amount: b.amount, spec: b.spec, accountId: b.accountId, toAccountId: debt?.linkedAccountId || null,
        categoryId: b.categoryId, debtId: debt ? debt.id : null, autopay: !!b.autopay, src: b });
    }
    for (const t of state.transfers) if (ok(t) && t.spec) items.push({ kind: 'transfer', id: t.id, name: t.name, amount: t.amount, spec: t.spec, accountId: t.fromAccountId, toAccountId: t.toAccountId || null, src: t });
    for (const g of state.goals) {
      if (!ok(g) || !g.spec || !(g.contribution > 0)) continue;
      const moves = g.fundingAccountId && g.fundingAccountId !== g.accountId;
      items.push({ kind: 'goal', id: g.id, name: `${g.name} (savings)`, amount: g.contribution, spec: g.spec, accountId: moves ? g.fundingAccountId : null, toAccountId: moves ? g.accountId : null, goalId: g.id, src: g });
    }
    for (const d of state.debts) {
      if (!ok(d) || d.archived || !d.spec || billDebt.has(d.id) || d.schedule === false || !(d.minPayment > 0)) continue;
      items.push({ kind: 'debt', id: d.id, name: `${d.name} payment`, amount: d.minPayment + (d.extraPayment || 0), spec: d.spec, accountId: d.accountId, toAccountId: d.linkedAccountId || null, debtId: d.id, src: d });
    }
    return items;
  });
}
export const findItem = (state, kind, id) => scheduleItems(state, { includeArchived: true }).find((i) => i.kind === kind && i.id === id);
export const overrideId = (kind, id, occ) => `${kind}:${id}:${occ}`;
export const paidFor = (state, kind, id, occ) => index(state).paid.get(overrideId(kind, id, occ)) || 0;
export const paymentsFor = (state, kind, id, occ) => index(state).paidTx.get(overrideId(kind, id, occ)) || [];

/** Occurrences of a schedule item with overrides applied and status computed. */
export function occurrenceList(state, item, from, to) {
  const ix = index(state);
  const T = today();
  const out = [];
  // Overrides may move an occurrence into or out of the range; widen the search to catch moved dates.
  for (const { occ, date: natural } of occurrences(item.spec, addDays(from, -45), addDays(to, 45))) {
    const key = overrideId(item.kind, item.id, occ);
    const ov = ix.overrides.get(key);
    const date = ov?.date || natural;
    if (date < from || date > to) continue;
    const amount = ov?.amount ?? item.amount;
    const paid = ix.paid.get(key) || 0;
    // A paycheck counts as received once any deposit is recorded (actual amount may differ from expected).
    const remaining = item.kind === 'income' && paid > 0 ? 0 : Math.max(0, amount - paid);
    let status;
    if (ov?.skip) status = 'skipped';
    else if (item.kind === 'income' ? paid > 0 : amount > 0 ? paid >= amount : paid > 0) status = item.kind === 'income' ? 'received' : 'paid';
    else if (paid > 0) status = 'partial';
    else if (date < T) status = item.kind === 'income' ? 'missed' : 'overdue';
    else if (date === T) status = 'due';
    else status = 'upcoming';
    out.push({ key, kind: item.kind, id: item.id, item, name: item.name, occ, date, amount, paid, remaining: ov?.skip ? 0 : remaining, status, override: ov || null });
  }
  return out;
}

/** All occurrences for the given kinds in a date range, sorted by date. */
export function agenda(state, from, to, kinds = ['income', 'bill', 'transfer', 'goal', 'debt']) {
  return memo(state, `agenda:${from}:${to}:${kinds}`, () => {
    const out = [];
    for (const item of scheduleItems(state)) if (kinds.includes(item.kind)) out.push(...occurrenceList(state, item, from, to));
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));
  });
}

export const isOpenStatus = (s) => s === 'overdue' || s === 'due' || s === 'upcoming' || s === 'partial' || s === 'missed';
export function upcomingBills(state, days = 14) {
  const T = today();
  return agenda(state, T, addDays(T, days), ['bill', 'debt']).filter((o) => isOpenStatus(o.status));
}
export function overdueBills(state, lookback = 120) {
  const T = today();
  return agenda(state, addDays(T, -lookback), addDays(T, -1), ['bill', 'debt']).filter((o) => o.status === 'overdue' || (o.status === 'partial' && o.date < T));
}
export function nextPaychecks(state, n = 3) {
  const T = today();
  return agenda(state, T, addDays(T, 120), ['income']).filter((o) => o.status !== 'skipped' && o.status !== 'received').slice(0, n);
}
export function missedIncome(state, lookback = 30) {
  const T = today();
  return agenda(state, addDays(T, -lookback), addDays(T, -1), ['income']).filter((o) => o.status === 'missed');
}

/** Build the transaction (and goal entry) that records an occurrence as paid/received. Nothing is saved here. */
export function buildPayment(state, o, { amount, date, accountId, note = '' } = {}) {
  const item = o.item;
  const amt = amount ?? o.remaining;
  const base = { id: uid(), date: date || today(), amount: amt, accountId: accountId || item.accountId, merchant: item.name, notes: note,
    categoryId: null, subcategoryId: null, toAccountId: null, goalId: null, debtId: null, createdAt: Date.now(),
    link: { kind: item.kind, id: item.id, occ: o.occ } };
  const res = { tx: base, goalEntry: null };
  switch (item.kind) {
    case 'income': base.type = 'income'; break;
    case 'bill':
      if (item.debtId) { base.type = 'debtPayment'; base.debtId = item.debtId; base.toAccountId = item.toAccountId; }
      else { base.type = 'expense'; base.categoryId = item.categoryId; }
      break;
    case 'debt': base.type = 'debtPayment'; base.debtId = item.debtId; base.toAccountId = item.toAccountId; break;
    case 'transfer': base.type = item.toAccountId ? 'transfer' : 'expense'; base.toAccountId = item.toAccountId; break;
    case 'goal':
      base.type = 'savings'; base.goalId = item.goalId; base.toAccountId = item.toAccountId;
      if (!base.accountId) { base.accountId = item.src.accountId; base.toAccountId = item.src.accountId; } // allocation only, no money moves
      res.goalEntry = { id: uid(), goalId: item.goalId, date: base.date, amount: amt, txId: base.id, note: 'Scheduled contribution' };
      break;
  }
  return res;
}

/** Autopay bills that are due and not yet recorded (setting-controlled). */
export function autopayDue(state) {
  if (!state.settings.bills?.autoRecordAutopay) return [];
  const T = today();
  return agenda(state, addDays(T, -60), T, ['bill']).filter((o) => o.item.autopay && o.paid === 0 && o.status !== 'skipped'
    && !o.override?.autoDone && o.occ >= (o.item.src.autoFrom || '0000') && o.date <= T);
}

// ---------- savings goals ----------
export function goalSaved(state, goalId) {
  return memo(state, 'goal:' + goalId, () => sum(state.goalEntries.filter((e) => e.goalId === goalId), (e) => e.amount));
}
/** Per account: balance, money allocated to goals, unallocated. */
export function goalAllocations(state) {
  return memo(state, 'goalAlloc', () => {
    const bal = accountBalances(state, today());
    const out = {};
    for (const g of state.goals) {
      if (g.archived || !g.accountId) continue;
      const o = (out[g.accountId] ||= { balance: bal[g.accountId] || 0, allocated: 0, shared: 0, goals: [] });
      const saved = goalSaved(state, g.id);
      if (g.allowShared) o.shared += saved; else o.allocated += saved;
      o.goals.push(g.id);
    }
    for (const o of Object.values(out)) o.unallocated = o.balance - o.allocated;
    return out;
  });
}

// ---------- debts ----------
export function debtBalance(state, debt) {
  if (debt.linkedAccountId) {
    const a = accountById(state, debt.linkedAccountId);
    if (a) return Math.max(0, -balanceOf(state, a.id, today()));
  }
  let bal = debt.balance || 0;
  for (const t of state.transactions) {
    if (t.debtId !== debt.id || t.type !== 'debtPayment') continue;
    if (t.date > debt.balanceDate || (t.date === debt.balanceDate && (t.createdAt || 0) > (debt.balanceSetAt || 0))) bal -= t.amount;
  }
  return Math.max(0, bal);
}
export function totalDebt(state) {
  return memo(state, 'totalDebt', () => sum(state.debts.filter((d) => !d.archived), (d) => debtBalance(state, d)));
}

// ---------- weekly spending budget ----------
export function weekBounds(state, iso = today()) {
  const start = startOfWeek(iso, state.settings.weekStartDay || 0);
  return { start, end: addDays(start, 6) };
}
/** Does a transaction count toward the weekly spending allowance? */
export function countsWeekly(state, tx) {
  if (!isSpendingType(tx.type) || tx.link?.kind === 'bill') return false;
  const c = categoryById(state, tx.categoryId);
  return !(c && c.excludeWeekly);
}
function weeklySpendIndex(state) {
  return memo(state, 'wkidx:' + state.settings.weekStartDay, () => {
    const m = new Map();
    for (const t of state.transactions) {
      if (!countsWeekly(state, t)) continue;
      const w = startOfWeek(t.date, state.settings.weekStartDay || 0);
      if (!m.has(w)) m.set(w, new Map());
      const wm = m.get(w);
      const k = t.categoryId || '_none';
      wm.set(k, (wm.get(k) || 0) + spendAmount(t));
    }
    return m;
  });
}
export function weeklyStatus(state, iso = today(), weeklyOverride = null) {
  const W = { ...state.settings.weekly, ...(weeklyOverride || {}) };
  const { start, end } = weekBounds(state, iso);
  const idx = weeklySpendIndex(state);
  const lineIds = new Set(W.lines.map((l) => l.categoryId));
  const unassigned = W.total - sum(W.lines, (l) => l.amount);
  const spentIn = (wk) => {
    const m = idx.get(wk) || new Map();
    const byLine = {}; let other = 0, total = 0;
    for (const [k, v] of m) { total += v; if (lineIds.has(k)) byLine[k] = v; else other += v; }
    return { byLine, other, total };
  };
  const carry = {}; let otherCarry = 0;
  if (W.rollover && W.rolloverStart && W.rolloverStart < start) {
    for (let w = startOfWeek(W.rolloverStart, state.settings.weekStartDay || 0); w < start; w = addDays(w, 7)) {
      const s = spentIn(w);
      for (const l of W.lines) carry[l.categoryId] = (carry[l.categoryId] || 0) + l.amount - (s.byLine[l.categoryId] || 0);
      otherCarry += unassigned - s.other;
    }
  }
  const cur = spentIn(start);
  const lines = W.lines.map((l) => {
    const c = carry[l.categoryId] || 0;
    const available = l.amount + c;
    const spent = cur.byLine[l.categoryId] || 0;
    return { categoryId: l.categoryId, budget: l.amount, carry: c, available, spent, remaining: available - spent, pct: available > 0 ? (spent / available) * 100 : spent > 0 ? 100 : 0 };
  });
  const otherAvailable = unassigned + otherCarry;
  const totalCarry = sum(Object.values(carry)) + otherCarry;
  const totalAvailable = W.total + totalCarry;
  return { start, end, total: W.total, lines, unassigned, otherCarry, otherAvailable, otherSpent: cur.other, otherRemaining: otherAvailable - cur.other,
    totalCarry, totalAvailable, spent: cur.total, remaining: totalAvailable - cur.total, pct: totalAvailable > 0 ? (cur.total / totalAvailable) * 100 : 0,
    daysLeft: Math.max(0, diffDays(today(), end) + 1) };
}

// ---------- monthly actuals ----------
export function rangeActuals(state, from, to) {
  return memo(state, `act:${from}:${to}`, () => {
    const r = { income: 0, spending: 0, billSpending: 0, variableSpending: 0, savings: 0, debtPayments: 0, transfers: 0, adjustments: 0, byCategory: new Map(), count: 0 };
    for (const t of state.transactions) {
      if (t.date < from || t.date > to) continue;
      r.count++;
      switch (t.type) {
        case 'income': r.income += t.amount; break;
        case 'expense': case 'refund': {
          const a = spendAmount(t);
          r.spending += a;
          if (t.link?.kind === 'bill') r.billSpending += a; else r.variableSpending += a;
          const k = t.categoryId || '_none';
          r.byCategory.set(k, (r.byCategory.get(k) || 0) + a);
          break;
        }
        case 'savings': r.savings += t.amount; break;
        case 'debtPayment': r.debtPayments += t.amount; break;
        case 'transfer': r.transfers += t.amount; break;
        case 'adjustment': r.adjustments += t.amount; break;
      }
    }
    return r;
  });
}
export const monthActuals = (state, key) => rangeActuals(state, ...monthRange(key));

/** Expected (scheduled) amounts in a range, by kind — includes items already paid. */
export function scheduledInRange(state, from, to) {
  const r = { income: 0, bills: 0, debt: 0, goal: 0, transfer: 0, incomeRemaining: 0, billsRemaining: 0, debtRemaining: 0, goalRemaining: 0 };
  for (const o of agenda(state, from, to)) {
    if (o.status === 'skipped') continue;
    if (o.kind === 'income') { r.income += o.amount; r.incomeRemaining += o.status === 'missed' ? 0 : o.remaining; }
    else if (o.kind === 'bill') { if (o.item.debtId) { r.debt += o.amount; r.debtRemaining += o.remaining; } else { r.bills += o.amount; r.billsRemaining += o.remaining; } }
    else if (o.kind === 'debt') { r.debt += o.amount; r.debtRemaining += o.remaining; }
    else if (o.kind === 'goal') { r.goal += o.amount; r.goalRemaining += o.remaining; }
    else r.transfer += o.amount;
  }
  return r;
}

/** Possible duplicate of a new transaction: same date, amount, account and similar description. */
export function findDuplicate(state, tx, ignoreId = null) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return state.transactions.find((t) => t.id !== ignoreId && t.id !== tx.id && t.date === tx.date && t.amount === tx.amount && t.accountId === tx.accountId
    && t.type === tx.type && (norm(t.merchant) === norm(tx.merchant) || !norm(t.merchant) || !norm(tx.merchant))) || null;
}

/** Categories in display order; subcategories of a parent. */
export const topCategories = (state, includeArchived = false) => state.categories.filter((c) => !c.parentId && (includeArchived || !c.archived)).sort((a, b) => a.order - b.order);
export const subcategories = (state, parentId) => state.categories.filter((c) => c.parentId === parentId && !c.archived).sort((a, b) => a.order - b.order);
