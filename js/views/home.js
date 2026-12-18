import { state, setSettings } from '../store.js';
import { fmt } from '../money.js';
import { today, endOfMonth, monthKey, monthRange, fmt as fmtD, relDay, diffDays, addDays, parts } from '../dates.js';
import * as L from '../ledger.js';
import { project } from '../projection.js';
import { computeAlerts } from '../alerts.js';
import { buildPaycheckPlan } from '../planner.js';
import { simulatePayoff } from '../debt.js';
import { DASHBOARD_CARDS } from '../model.js';
import { esc, icon, money, progress, openSheet, statusBadge, initials } from '../ui.js';

export function monthOutlook(st, T = today()) {
  const mk = monthKey(T);
  const [ms, me] = monthRange(mk);
  const act = L.monthActuals(st, mk);
  const sch = L.scheduledInRange(st, ms, me);
  const ws = L.weeklyStatus(st, T);
  const W = st.settings.weekly || {};
  const afterWeek = Math.max(0, diffDays(ws.end, me));
  const allowanceLeft = W.total > 0 ? Math.max(0, ws.remaining) + Math.round((W.total * afterWeek) / 7) : 0;
  const expectedIncome = act.income + sch.incomeRemaining;
  const committed = sch.billsRemaining + sch.debtRemaining + sch.goalRemaining;
  const spentSoFar = act.spending + act.debtPayments + act.savings;
  const remaining = expectedIncome - spentSoFar - committed - allowanceLeft;
  return { mk, act, sch, expectedIncome, committed, spentSoFar, allowanceLeft, remaining, expenses: act.spending + act.debtPayments };
}

const card = (id, title, body, link = '') => `<section class="card" data-card="${id}"><div class="card-h"><h2>${title}</h2>${link}</div>${body}</section>`;
const linkTo = (href, label = 'See all') => `<a class="link" href="${href}" style="font-size:14px;font-weight:600">${label}</a>`;

function occRow(o, { showPay = true } = {}) {
  const isIncome = o.kind === 'income';
  return `<div class="li" data-act="occ" data-key="${o.key}">
    <div class="icon-chip" style="background:${isIncome ? 'var(--good)' : o.status === 'overdue' ? 'var(--danger)' : 'var(--warn)'}">${initials(o.name)}</div>
    <div class="grow"><div class="t ellipsis">${esc(o.name)}</div><div class="s">${relDay(o.date)} · ${fmtD(o.date)} ${o.item.autopay ? '· autopay' : ''}</div></div>
    <div class="right"><div class="amt">${fmt(o.remaining || o.amount)}</div>${showPay && L.isOpenStatus(o.status) ? `<button class="btn sm primary mt8" data-act="pay" data-key="${o.key}">${isIncome ? 'Received' : 'Pay'}</button>` : statusBadge(o.status)}</div></div>`;
}

const CARDS = {
  warnings: () => {
    const al = computeAlerts(state);
    if (!al.length) return card('warnings', 'Alerts', '<div class="row"><span class="badge good">All clear</span><span class="small muted">No shortfalls, overdue bills or limits reached.</span></div>');
    return card('warnings', `Alerts (${al.length})`, al.slice(0, 4).map(alertHTML).join(''), al.length > 4 ? '<button class="link" data-act="allAlerts">See all</button>' : '');
  },
  totals: () => {
    const t = L.totals(state);
    const debt = L.totalDebt(state);
    return `<section class="card" data-card="totals"><div class="muted small bold">Total available money</div><div class="big money ${t.available < 0 ? 'neg' : ''}">${fmt(t.available)}</div>
      <div class="grid3 mt12"><div class="stat"><div class="lbl">All cash</div><div class="val money">${fmt(t.cash, { noCents: true })}</div></div>
      <div class="stat"><div class="lbl">Debt</div><div class="val money">${fmt(debt, { noCents: true })}</div></div>
      <div class="stat"><div class="lbl">Net</div><div class="val money ${t.cash - debt < 0 ? 'neg' : ''}">${fmt(t.cash - debt, { noCents: true })}</div></div></div>
      <button class="btn primary block mt12" data-act="quickAdd">${icon('plus')} Quick add transaction</button></section>`;
  },
  accounts: () => {
    const bal = L.accountBalances(state, today());
    const p = project(state, { to: endOfMonth(today()) });
    return card('accounts', 'Accounts', `<div class="list">${L.activeAccounts(state).map((a) => `<a class="li" href="#/accounts?id=${a.id}" style="color:inherit">
      <div class="icon-chip" style="background:${a.color || 'var(--accent)'}">${initials(a.name)}</div>
      <div class="grow"><div class="t ellipsis">${esc(a.name)}</div><div class="s">End of month: ${fmt(p.end[a.id])}</div></div>
      <div class="amt money ${bal[a.id] < 0 && a.type !== 'credit' ? 'neg' : ''}">${a.type === 'credit' ? fmt(-bal[a.id]) + ' owed' : fmt(bal[a.id])}</div></a>`).join('')}</div>`, linkTo('#/accounts', 'Manage'));
  },
  weekly: () => {
    const w = L.weeklyStatus(state);
    if (!(w.total > 0)) return card('weekly', 'This week’s spending', `<p class="muted small">Set a weekly spending allowance to track it here.</p><a class="btn sm" href="#/budget?tab=weekly">Set up weekly budget</a>`);
    return card('weekly', 'This week’s spending', `
      <div class="row between"><div><div class="mid money ${w.remaining < 0 ? 'neg' : ''}">${fmt(w.remaining)}</div><div class="small muted">left of ${fmt(w.totalAvailable)} · ${w.daysLeft} day${w.daysLeft === 1 ? '' : 's'} left</div></div>
      <div class="right small muted">Spent<br><b class="money" style="color:var(--text)">${fmt(w.spent)}</b></div></div>
      <div class="mt8">${progress(w.pct)}</div>
      ${w.lines.slice(0, 6).map((l) => `<div class="prog-row"><div class="row between"><span><i class="dot" style="background:${L.categoryById(state, l.categoryId)?.color}"></i> ${esc(L.categoryName(state, l.categoryId))}</span><span class="small ${l.remaining < 0 ? 'neg' : 'muted'}">${fmt(l.remaining)} left</span></div>${progress(l.pct, { cls: 'thin' })}</div>`).join('')}`,
      linkTo('#/budget?tab=weekly', 'Details'));
  },
  paycheck: () => {
    const next = L.nextPaychecks(state, 3);
    const missed = L.missedIncome(state, 14);
    if (!next.length && !missed.length) return card('paycheck', 'Next paycheck', `<p class="muted small">Add your income sources to see paydays and paycheck plans.</p><a class="btn sm" href="#/budget?tab=income">Add income</a>`);
    const n = next[0];
    let plan = '';
    if (n) {
      const g = buildPaycheckPlan(state, { count: 3 }).groups.find((x) => x.date === n.date);
      if (g) plan = `<div class="divider"></div><div class="small muted bold mb8">Plan for this paycheck</div><div class="kv small">${g.lines.map((l) => `<span>${esc(l.label)}</span><span>${fmt(l.value)}</span>`).join('')}<span class="bold">Left over</span><span class="${g.leftover < 0 ? 'neg' : 'pos'}">${fmt(g.leftover)}</span></div>
        ${g.warnings.length ? `<div class="mt8"><span class="badge danger">${g.warnings.length} issue${g.warnings.length > 1 ? 's' : ''}</span></div>` : '<div class="mt8"><span class="badge good">Covers bills until the next payday</span></div>'}`;
    }
    return card('paycheck', 'Next paycheck', `${missed.map((o) => occRow(o)).join('')}
      ${n ? `<div class="row between"><div><div class="mid money">${fmt(n.remaining)}</div><div class="small muted">${esc(n.name)} · ${relDay(n.date)} (${fmtD(n.date)})</div></div>${n.date <= today() ? `<button class="btn sm primary" data-act="pay" data-key="${n.key}">Received</button>` : `<span class="badge info">Expected</span>`}</div>` : ''}
      ${next.slice(1).map((o) => `<div class="row between small mt8"><span class="muted">${esc(o.name)} · ${fmtD(o.date)}</span><span>${fmt(o.remaining)}</span></div>`).join('')}${plan}`, linkTo('#/budget?tab=paychecks', 'Plan'));
  },
  upcoming: () => {
    const up = L.upcomingBills(state, 14);
    return card('upcoming', 'Upcoming bills · 14 days', up.length ? `<div class="list">${up.slice(0, 6).map((o) => occRow(o)).join('')}</div>
      <div class="row between small mt8"><span class="muted">Total due</span><b>${fmt(up.reduce((t, o) => t + o.remaining, 0))}</b></div>` : '<p class="muted small">Nothing due in the next two weeks.</p>', linkTo('#/budget?tab=bills'));
  },
  overdue: () => {
    const od = L.overdueBills(state);
    if (!od.length) return card('overdue', 'Overdue bills', '<div class="row"><span class="badge good">None</span><span class="small muted">You’re all caught up.</span></div>');
    return card('overdue', `Overdue bills (${od.length})`, `<div class="list">${od.map((o) => occRow(o)).join('')}</div>`);
  },
  month: () => {
    const m = monthOutlook(state);
    const pctSpent = m.expectedIncome > 0 ? ((m.spentSoFar + m.committed + m.allowanceLeft) / m.expectedIncome) * 100 : 0;
    return card('month', 'This month', `<div class="grid2">
      <div class="stat"><div class="lbl">Income received</div><div class="val money pos">${fmt(m.act.income)}</div><div class="tiny muted">of ${fmt(m.expectedIncome)} expected</div></div>
      <div class="stat"><div class="lbl">Expenses so far</div><div class="val money">${fmt(m.expenses)}</div><div class="tiny muted">spending + debt payments</div></div></div>
      <div class="mt12 row between"><span class="bold">Remaining monthly budget</span><span class="mid money ${m.remaining < 0 ? 'neg' : 'pos'}">${fmt(m.remaining)}</span></div>
      <div class="mt8">${progress(pctSpent)}</div>
      <p class="tiny muted mt8">Expected income − money already spent/saved − ${fmt(m.committed)} in unpaid bills, debt and savings − ${fmt(m.allowanceLeft)} of weekly spending still budgeted.</p>`, linkTo('#/budget?tab=monthly', 'Budget'));
  },
  savings: () => {
    const goals = state.goals.filter((g) => !g.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    if (!goals.length) return card('savings', 'Savings goals', '<p class="muted small">No savings goals yet.</p><a class="btn sm" href="#/savings">Create a goal</a>');
    return card('savings', 'Savings goals', goals.slice(0, 4).map((g) => {
      const s = L.goalSaved(state, g.id);
      return `<div class="prog-row"><div class="row between"><span>${esc(g.name)}</span><span class="small muted">${fmt(s, { noCents: true })} / ${fmt(g.target, { noCents: true })}</span></div>${progress(g.target ? (s / g.target) * 100 : 0, { invert: true })}</div>`;
    }).join(''), linkTo('#/savings'));
  },
  debt: () => {
    const ds = state.debts.filter((d) => !d.archived);
    if (!ds.length) return card('debt', 'Debt', '<p class="muted small">No debts tracked.</p><a class="btn sm" href="#/debt">Add a debt</a>');
    const total = L.totalDebt(state);
    const start = ds.reduce((t, d) => t + (d.startingBalance || 0), 0);
    const monthly = ds.reduce((t, d) => t + (d.minPayment || 0) + (d.extraPayment || 0), 0);
    const sim = simulatePayoff(ds.map((d) => ({ id: d.id, name: d.name, balance: L.debtBalance(state, d), apr: d.apr || 0, minPayment: (d.minPayment || 0) + (d.extraPayment || 0), order: d.order })), { strategy: state.settings.debt?.strategy, extra: state.settings.debt?.extra || 0 });
    return card('debt', 'Debt', `<div class="row between"><div><div class="mid money">${fmt(total)}</div><div class="small muted">${fmt(monthly)}/mo in payments</div></div>
      <div class="right small muted">Debt-free (est.)<br><b style="color:var(--text)">${sim.debtFreeDate ? fmtD(sim.debtFreeDate, { month: 'short', year: 'numeric' }) : '—'}</b></div></div>
      <div class="mt12">${progress(start ? ((start - total) / start) * 100 : 0, { invert: true })}</div><div class="tiny muted mt8">${start ? Math.round(((start - total) / start) * 100) : 0}% paid off since you started tracking</div>`, linkTo('#/debt', 'Payoff plan'));
  },
  projected: () => {
    const T = today(); const eom = endOfMonth(T);
    const p = project(state, { to: eom });
    return card('projected', `Projected on ${fmtD(eom)}`, `<div class="list">${L.activeAccounts(state).filter((a) => a.type !== 'credit').map((a) => {
      const low = p.min[a.id];
      return `<div class="li static"><div class="grow"><div class="t ellipsis">${esc(a.name)}</div><div class="s">Lowest: ${fmt(low.balance)} on ${fmtD(low.date)}</div></div><div class="amt money ${p.end[a.id] < (a.minCushion || 0) ? 'neg' : ''}">${fmt(p.end[a.id])}</div></div>`;
    }).join('')}</div><div class="row between mt8"><span class="bold">Total available</span><b class="money">${fmt(p.days[p.days.length - 1].available)}</b></div>
    <p class="tiny muted mt8">Includes unpaid bills, expected paychecks, scheduled transfers/savings, planned paycheck transfers and your remaining weekly spending.</p>`, linkTo('#/calendar', 'Calendar'));
  },
};

function alertHTML(a) {
  const ic = { danger: '!', warn: '!', info: 'i', good: '✓' }[a.level];
  return `<div class="alert ${a.level}" data-act="alert" data-id="${esc(a.id)}" data-route="${esc(a.route || '')}"><div class="ai">${ic}</div><div class="grow"><div class="t">${esc(a.title)}</div><div class="b">${esc(a.body)}</div></div></div>`;
}

export default {
  title: () => {
    const h = parts(today()); void h;
    const hr = new Date().getHours();
    return hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  },
  head: () => `<button class="icon-btn" data-act="customize" aria-label="Customize dashboard">${icon('sliders')}</button>`,
  render() {
    const sample = state.settings.sampleLoaded ? `<div class="banner info" style="margin:0 0 12px"><span class="grow">You’re viewing <b>sample data</b>. Remove it in Settings → Data when you’re ready.</span><a class="btn sm" href="#/settings">Settings</a></div>` : '';
    const cards = state.settings.dashboard.filter((c) => c.on && CARDS[c.id]).map((c) => { try { return CARDS[c.id](); } catch (e) { console.error(e); return ''; } }).join('');
    return `<div class="small muted" style="margin:-4px 2px 12px">${fmtD(today(), { weekday: 'long', month: 'long', day: 'numeric' })}</div>${sample}${cards || '<div class="card">All dashboard cards are hidden. Tap the sliders icon to choose cards.</div>'}`;
  },
  actions: {
    allAlerts: () => openSheet({ title: 'All alerts', render: () => computeAlerts(state).map(alertHTML).join('') || '<p class="muted">No alerts.</p>',
      actions: { alert: async (el, ev, s) => { s.close(); const id = el.dataset.id; if (/^(goal|debt):/.test(id)) await setSettings({ seenAlerts: { ...state.settings.seenAlerts, [id]: true } }); if (el.dataset.route) location.hash = el.dataset.route; } } }),
    customize: () => {
      openSheet({
        title: 'Customize dashboard',
        render: () => `<p class="small muted" style="margin-top:0">Choose which cards appear and their order.</p><div class="list">${state.settings.dashboard.map((c, i) => `
          <div class="li static"><label class="check grow" style="padding:0"><input type="checkbox" data-change="toggle" data-i="${i}" ${c.on ? 'checked' : ''}><span>${esc(DASHBOARD_CARDS[c.id] || c.id)}</span></label>
          <button class="icon-btn" data-act="up" data-i="${i}" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button><button class="icon-btn" data-act="down" data-i="${i}" aria-label="Move down" ${i === state.settings.dashboard.length - 1 ? 'disabled' : ''}>${icon('down')}</button></div>`).join('')}</div>`,
        change: { toggle: (el) => { const d = state.settings.dashboard.map((c) => ({ ...c })); d[+el.dataset.i].on = el.checked; setSettings({ dashboard: d }); } },
        actions: {
          up: (el, ev, s) => { const i = +el.dataset.i; const d = state.settings.dashboard.slice(); [d[i - 1], d[i]] = [d[i], d[i - 1]]; setSettings({ dashboard: d }).then(() => s.refresh()); },
          down: (el, ev, s) => { const i = +el.dataset.i; const d = state.settings.dashboard.slice(); [d[i + 1], d[i]] = [d[i], d[i + 1]]; setSettings({ dashboard: d }).then(() => s.refresh()); },
        },
      });
    },
  },
};
export { alertHTML, occRow, addDays };
