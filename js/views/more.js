import { state } from '../store.js';
import { fmt } from '../money.js';
import * as L from '../ledger.js';
import { icon, esc } from '../ui.js';
import { computeAlerts } from '../alerts.js';

const item = (href, ic, title, sub) => `<a class="li" href="${href}" style="color:inherit"><div class="icon-chip" style="background:var(--accent-soft);color:var(--accent-strong)">${icon(ic)}</div><div class="grow"><div class="t">${title}</div><div class="s">${sub}</div></div>${icon('chev', 'faint')}</a>`;

export default {
  title: 'More',
  render() {
    const t = L.totals(state);
    const goals = state.goals.filter((g) => !g.archived);
    const alerts = computeAlerts(state).filter((a) => a.level === 'danger' || a.level === 'warn').length;
    return `<div class="card"><div class="list">
      ${item('#/accounts', 'accounts', 'Accounts', `${L.activeAccounts(state).length} accounts · ${fmt(t.available)} available`)}
      ${item('#/savings', 'savings', 'Savings goals', `${goals.length} goals · ${fmt(goals.reduce((s, g) => s + L.goalSaved(state, g.id), 0))} saved`)}
      ${item('#/debt', 'debt', 'Debt payoff', `${fmt(L.totalDebt(state))} outstanding`)}
      ${item('#/forecast', 'forecast', 'Forecast & what-if', `${state.scenarios.length} scenarios · hourly calculator`)}
      ${item('#/settings', 'settings', 'Settings & backups', alerts ? `${alerts} active alerts · data, notifications, theme` : 'Data, notifications, theme')}
    </div></div>
    <div class="section-title">Shortcuts</div>
    <div class="card"><div class="list">
      ${item('#/budget?tab=bills', 'bills', 'Bills', 'Upcoming, overdue, history')}
      ${item('#/budget?tab=income', 'budget', 'Income & paychecks', 'Expected vs received')}
      ${item('#/spending?tab=categories', 'spending', 'Categories', 'Colors, limits, subcategories')}
      ${item('#/spending?tab=reports', 'forecast', 'Spending reports', 'Charts and comparisons')}
    </div></div>
    <p class="tiny muted center">Sage Budget · your data stays on this device${state.settings.sampleLoaded ? ' · <b>sample data loaded</b>' : ''}</p>`;
  },
};
export { esc };
