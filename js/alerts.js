// In-app financial alerts. Each alert has a stable id so device notifications are sent only once.
import { addDays, today, relDay, monthKey, diffDays, fmt as fmtD } from './dates.js';
import { fmt } from './money.js';
import { upcomingBills, overdueBills, nextPaychecks, missedIncome, activeAccounts, accountBalances, weeklyStatus, monthActuals, goalSaved, debtBalance, categoryById, memo } from './ledger.js';
import { project } from './projection.js';
import { buildPaycheckPlan } from './planner.js';

export function computeAlerts(state) {
  return memo(state, 'alerts', () => {
    const A = state.settings.alerts || {};
    const T = today();
    const out = [];
    const add = (id, level, title, body, route) => out.push({ id, level, title, body, route });

    if (A.overdue) for (const o of overdueBills(state)) add(`overdue:${o.key}`, 'danger', `${o.name} is overdue`, `${fmt(o.remaining)} was due ${relDay(o.date)}.`, '#/budget?tab=bills');
    if (A.upcomingBills) for (const o of upcomingBills(state, A.billDays ?? 3)) add(`bill:${o.key}`, 'warn', `${o.name} due ${relDay(o.date).toLowerCase()}`, `${fmt(o.remaining)}${o.item.autopay ? ' · autopay' : ''}`, '#/budget?tab=bills');
    if (A.payday) {
      for (const o of nextPaychecks(state, 5)) if (diffDays(T, o.date) <= (A.paydayDays ?? 2)) add(`pay:${o.key}`, 'info', `Payday ${relDay(o.date).toLowerCase()}: ${o.name}`, `Expected ${fmt(o.remaining)}.`, '#/budget?tab=paychecks');
      for (const o of missedIncome(state, 21)) add(`missed:${o.key}`, 'warn', `Was ${o.name} received?`, `${fmt(o.amount)} expected ${relDay(o.date).toLowerCase()} — mark it received so balances stay accurate.`, '#/budget?tab=income');
    }
    if (A.lowBalance) {
      const bal = accountBalances(state, T);
      for (const a of activeAccounts(state)) {
        if (a.type === 'credit') continue;
        const b = bal[a.id];
        if (b < 0) add(`neg:${a.id}`, 'danger', `${a.name} is negative`, `Balance ${fmt(b)}.`, `#/accounts?id=${a.id}`);
        else if (a.minCushion && b < a.minCushion) add(`low:${a.id}`, 'warn', `${a.name} is below its cushion`, `Balance ${fmt(b)} · cushion ${fmt(a.minCushion)}.`, `#/accounts?id=${a.id}`);
      }
    }
    if (A.shortfall) {
      const p = project(state, { from: T, to: addDays(T, 35) });
      for (const s of p.shortfalls) {
        if (s.date === T) continue; // already covered by low-balance alerts
        add(`short:${s.accountId}`, s.belowZero ? 'danger' : 'warn', `Projected shortfall: ${s.name}`,
          `${s.belowZero ? 'Projected to go negative' : 'Projected below cushion'} on ${fmtD(s.date)} (${fmt(s.balance)}). Lowest: ${fmt(s.lowest.balance)} on ${fmtD(s.lowest.date)}.`, '#/calendar');
      }
      const plan = buildPaycheckPlan(state, { count: 2 });
      for (const c of plan.current) if (c.short > 0) add(`preplan:${c.accountId}`, 'danger', 'Not enough before next payday', `${state.accounts.find((a) => a.id === c.accountId)?.name} needs ${fmt(c.short)} more to cover bills due before the next paycheck.`, '#/budget?tab=paychecks');
      for (const g of plan.groups.slice(0, 2)) for (const w of g.warnings) if (w.type !== 'spending') add(`plan:${g.date}:${w.type}:${w.accountId || ''}`, 'warn', `Paycheck ${fmtD(g.date)}: allocation issue`, w.text.replace(/(\d+\.\d\d)/g, (x) => fmt(Math.round(parseFloat(x) * 100))), '#/budget?tab=paychecks');
    }
    const threshold = A.categoryThreshold ?? 80;
    if (A.weeklyLimit) {
      const ws = weeklyStatus(state, T);
      if (ws.totalAvailable > 0 && ws.pct >= 100) add(`wk:${ws.start}:over`, 'danger', 'Weekly spending limit exceeded', `${fmt(-ws.remaining)} over this week’s ${fmt(ws.totalAvailable)}.`, '#/budget?tab=weekly');
      else if (ws.totalAvailable > 0 && ws.pct >= threshold) add(`wk:${ws.start}:near`, 'warn', 'Approaching weekly spending limit', `${Math.round(ws.pct)}% used · ${fmt(ws.remaining)} left.`, '#/budget?tab=weekly');
      for (const l of ws.lines) {
        const c = categoryById(state, l.categoryId);
        if (!c || l.available <= 0) continue;
        if (l.pct >= 100) add(`wkc:${ws.start}:${l.categoryId}:over`, 'danger', `${c.name}: weekly budget exceeded`, `Spent ${fmt(l.spent)} of ${fmt(l.available)}.`, '#/budget?tab=weekly');
        else if (l.pct >= threshold) add(`wkc:${ws.start}:${l.categoryId}:near`, 'warn', `${c.name}: ${Math.round(l.pct)}% of weekly budget`, `${fmt(l.remaining)} left this week.`, '#/budget?tab=weekly');
      }
    }
    if (A.categoryLimits) {
      const mk = monthKey(T);
      const act = monthActuals(state, mk);
      for (const c of state.categories) {
        if (!c.monthlyLimit || c.archived) continue;
        const s = act.byCategory.get(c.id) || 0;
        const p = (s / c.monthlyLimit) * 100;
        if (p >= 100) add(`cat:${mk}:${c.id}:over`, 'danger', `${c.name}: monthly limit exceeded`, `${fmt(s)} of ${fmt(c.monthlyLimit)}.`, `#/spending?tab=reports&drill=${c.id}`);
        else if (p >= threshold) add(`cat:${mk}:${c.id}:near`, 'warn', `${c.name}: ${Math.round(p)}% of monthly limit`, `${fmt(c.monthlyLimit - s)} left this month.`, `#/spending?tab=reports&drill=${c.id}`);
      }
    }
    if (A.savingsMilestones) for (const g of state.goals) {
      if (g.archived || !g.target) continue;
      const p = (goalSaved(state, g.id) / g.target) * 100;
      const m = [100, 75, 50, 25].find((x) => p >= x);
      if (m && !state.settings.seenAlerts?.[`goal:${g.id}:${m}`]) add(`goal:${g.id}:${m}`, 'good', m === 100 ? `🎉 ${g.name} is fully funded!` : `${g.name} reached ${m}%`, `${fmt(goalSaved(state, g.id))} of ${fmt(g.target)} saved.`, '#/savings');
    }
    if (A.debtMilestones) for (const d of state.debts) {
      if (d.archived || !d.startingBalance) continue;
      const bal = debtBalance(state, d);
      const p = ((d.startingBalance - bal) / d.startingBalance) * 100;
      const m = [100, 75, 50, 25].find((x) => p >= x);
      if (m && !state.settings.seenAlerts?.[`debt:${d.id}:${m}`]) add(`debt:${d.id}:${m}`, 'good', m === 100 ? `🎉 ${d.name} is paid off!` : `${d.name} is ${m}% paid off`, `Balance ${fmt(bal)} (started at ${fmt(d.startingBalance)}).`, '#/debt');
    }
    const last = state.settings.backup?.lastBackupAt;
    const remind = state.settings.backup?.remindDays ?? 7;
    const hasData = state.transactions.length > 0;
    if (remind > 0 && hasData && (!last || diffDays(last.slice(0, 10), T) >= remind)) add(`backup:${T}`, 'info', 'Time to back up', last ? `Last backup ${relDay(last.slice(0, 10)).toLowerCase()}.` : 'You haven’t made a backup yet.', '#/settings');
    const rank = { danger: 0, warn: 1, good: 2, info: 3 };
    return out.sort((a, b) => rank[a.level] - rank[b.level]);
  });
}
