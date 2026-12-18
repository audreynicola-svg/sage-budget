import { state, commit } from '../store.js';
import { fmt, toInput } from '../money.js';
import { today, addMonths, fmt as fmtD } from '../dates.js';
import { FREQS, INCOME_FREQS, BILL_FREQS, perYear } from '../recurrence.js';
import { uid, INCOME_KINDS } from '../model.js';
import * as L from '../ledger.js';
import { forecast, scenarioSeries, CHANGE_TYPES, hourlyPaycheck } from '../projection.js';
import { lines, chartBox } from '../charts.js';
import { esc, icon, openSheet, confirmDialog, toast, field, moneyIn, textIn, dateIn, selectIn, accountPairs, needMoney, optMoney, empty, toggle } from '../ui.js';
import { setParams } from '../app.js';

const COLORS = ['var(--accent)', 'var(--info)', 'var(--warn)', '#b5838d'];
const F = {
  removeIncome: [['incomeId', 'income', 'Income source'], ['date', 'date', 'Last paycheck after']],
  addIncome: [['name', 'text', 'Name'], ['kind', 'kind', 'Type'], ['amount', 'money', 'Take-home per paycheck', true], ['freq', 'ifreq', 'How often'], ['anchor', 'date', 'First payday'], ['accountId', 'account', 'Deposits into'], ['end', 'optdate', 'End date (optional — e.g. contract end)']],
  changeIncome: [['incomeId', 'income', 'Income source'], ['amount', 'money', 'New take-home per paycheck', true], ['date', 'date', 'Starting']],
  addBill: [['name', 'text', 'Name'], ['amount', 'money', 'Amount'], ['freq', 'bfreq', 'How often'], ['anchor', 'date', 'First due date'], ['accountId', 'account', 'Paid from']],
  changeBill: [['billId', 'bill', 'Bill'], ['amount', 'money', 'New amount'], ['date', 'date', 'Starting']],
  removeBill: [['billId', 'bill', 'Bill'], ['date', 'date', 'Canceled starting']],
  weekly: [['amount', 'money', 'New weekly spending allowance']],
  purchase: [['name', 'text', 'What'], ['amount', 'money', 'Amount'], ['date', 'date', 'Date'], ['accountId', 'account', 'Paid from']],
  payoffDebt: [['debtId', 'debt', 'Debt'], ['date', 'date', 'Pay off on'], ['accountId', 'account', 'Paid from']],
  extraDebt: [['amount', 'money', 'Extra per month'], ['anchor', 'date', 'Starting'], ['accountId', 'account', 'Paid from']],
  savings: [['goalId', 'goal', 'Savings goal'], ['amount', 'money', 'New contribution per period']],
  addSavings: [['name', 'text', 'Name'], ['amount', 'money', 'Amount'], ['freq', 'bfreq', 'How often'], ['anchor', 'date', 'Starting'], ['accountId', 'account', 'From'], ['toAccountId', 'account', 'To']],
};

function describeChange(c) {
  const n = (col, id) => state[col].find((x) => x.id === id)?.name || '?';
  switch (c.type) {
    case 'removeIncome': return `Lose ${n('incomes', c.incomeId)} after ${fmtD(c.date)}`;
    case 'addIncome': return `Add ${c.name || 'income'}: ${fmt(c.amount)} ${FREQS[c.freq]?.toLowerCase()}${c.end ? ` until ${fmtD(c.end)}` : ''}`;
    case 'changeIncome': return `${n('incomes', c.incomeId)} → ${fmt(c.amount)} from ${fmtD(c.date)}`;
    case 'addBill': return `New bill ${c.name}: ${fmt(c.amount)} ${FREQS[c.freq]?.toLowerCase()}`;
    case 'changeBill': return `${n('bills', c.billId)} → ${fmt(c.amount)} from ${fmtD(c.date)}`;
    case 'removeBill': return `Cancel ${n('bills', c.billId)} from ${fmtD(c.date)}`;
    case 'weekly': return `Weekly spending → ${fmt(c.amount)}`;
    case 'purchase': return `Buy ${c.name || 'something'} for ${fmt(c.amount)} on ${fmtD(c.date)}`;
    case 'payoffDebt': return `Pay off ${n('debts', c.debtId)} on ${fmtD(c.date)}`;
    case 'extraDebt': return `Extra ${fmt(c.amount)}/mo toward debt`;
    case 'savings': return `${n('goals', c.goalId)} contribution → ${fmt(c.amount)}`;
    case 'addSavings': return `Save ${fmt(c.amount)} ${FREQS[c.freq]?.toLowerCase()} (${c.name || 'savings'})`;
    default: return c.type;
  }
}

function inputFor([name, kind, label, calc], v) {
  const val = v[name];
  switch (kind) {
    case 'text': return field(label, textIn(name, val || ''));
    case 'money': return field(label, `<div class="row">${moneyIn(name, val ?? null, { required: true })}${calc ? '<button type="button" class="btn sm" data-act="calc">Calculator</button>' : ''}</div>`);
    case 'date': return field(label, dateIn(name, val || today()));
    case 'optdate': return field(label, dateIn(name, val || '', { required: false }));
    case 'account': return field(label, selectIn(name, accountPairs(state), val));
    case 'kind': return field(label, selectIn(name, Object.entries(INCOME_KINDS), val || 'job'));
    case 'ifreq': return field(label, selectIn(name, INCOME_FREQS.filter((f) => f !== 'irregular').map((f) => [f, FREQS[f]]), val || 'biweekly'));
    case 'bfreq': return field(label, selectIn(name, BILL_FREQS.filter((f) => f !== 'irregular').map((f) => [f, FREQS[f]]), val || 'monthly'));
    case 'income': return field(label, selectIn(name, state.incomes.filter((i) => !i.archived).map((i) => [i.id, `${i.name} (${fmt(i.amount)})`]), val));
    case 'bill': return field(label, selectIn(name, state.bills.filter((i) => !i.archived).map((i) => [i.id, `${i.name} (${fmt(i.amount)})`]), val));
    case 'debt': return field(label, selectIn(name, state.debts.filter((i) => !i.archived).map((i) => [i.id, `${i.name} (${fmt(L.debtBalance(state, i))})`]), val));
    case 'goal': return field(label, selectIn(name, state.goals.filter((i) => !i.archived).map((i) => [i.id, i.name]), val));
    default: return '';
  }
}

export function openHourlyCalc(onUse = null) {
  const saved = state.settings.hourly || { rate: 40, regularHours: 72, overtimeHours: 0, otMultiplier: 1.5, differential: 0, differentialHours: 0, deductions: 0, deductionsPreTax: true, taxRate: 22, freq: 'biweekly' };
  openSheet({
    title: 'Hourly income calculator',
    data: { c: { ...saved } },
    render: (s) => {
      const c = s.data.c;
      const r = hourlyPaycheck(c);
      const py = perYear({ freq: c.freq });
      const num = (n, l, step = '0.01') => field(l, `<input name="${n}" type="number" inputmode="decimal" step="${step}" value="${esc(c[n])}" data-input="calc">`);
      return `<form id="hc"><div class="grid2">${num('rate', 'Base hourly wage ($)')}${field('Pay frequency', selectIn('freq', ['weekly', 'biweekly', 'semimonthly', 'monthly'].map((f) => [f, FREQS[f]]), c.freq, 'data-change="calc"'))}
        ${num('regularHours', 'Regular hours / paycheck', '0.25')}${num('overtimeHours', 'Overtime hours / paycheck', '0.25')}
        ${num('otMultiplier', 'Overtime multiplier')}${num('differential', 'Shift differential ($/hr)')}
        ${num('differentialHours', 'Differential hours / paycheck', '0.25')}${num('taxRate', 'Estimated taxes (%)', '0.1')}
        ${num('deductions', 'Deductions / paycheck ($)')}</div>
        <label class="check"><input type="checkbox" name="deductionsPreTax" ${c.deductionsPreTax ? 'checked' : ''} data-change="calc"><span>Deductions are pre-tax (health, 401k)</span></label>
        <div class="card flat mt8"><div class="kv"><span>Gross pay</span><span>${fmt(r.gross)}</span><span>Estimated taxes</span><span>−${fmt(r.tax)}</span><span>Deductions</span><span>−${fmt(r.deductions)}</span><span class="bold">Take-home per paycheck</span><span class="bold pos">${fmt(r.net)}</span>
          <span>Per month (avg)</span><span>${fmt(Math.round((r.net * py) / 12))}</span><span>Per year</span><span>${fmt(Math.round(r.net * py))}</span></div></div>
        <p class="tiny muted">Estimate only. Tax rate is your combined federal + state + FICA percentage — check a recent pay stub for accuracy.</p>
        ${onUse ? '<button type="button" class="btn primary block" data-act="use">Use this take-home amount</button>' : ''}<button type="button" class="btn block mt8" data-act="save">Remember these inputs</button></form>`;
    },
    input: { calc: (el, ev, s) => { grab(s); clearTimeout(s._t); s._t = setTimeout(() => { const f = document.activeElement?.name; s.refresh(); if (f) s.el.querySelector(`[name=${f}]`)?.focus(); }, 500); } },
    change: { calc: (el, ev, s) => { grab(s); s.refresh(); } },
    actions: {
      use: (el, ev, s) => { grab(s); onUse(hourlyPaycheck(s.data.c).net, s.data.c.freq); s.close(); },
      save: async (el, ev, s) => { grab(s); await commit([], { hourly: s.data.c }); toast('Saved'); },
    },
  });
  function grab(s) {
    const f = s.el.querySelector('#hc');
    for (const el of f.elements) if (el.name) s.data.c[el.name] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
  }
}

function openChangeForm(scenario, change = null, defaultType = 'addIncome') {
  openSheet({
    title: change ? 'Edit change' : 'Add a what-if change',
    data: { type: change?.type || defaultType },
    render: (s) => `<form id="cf">${field('Change', selectIn('type', Object.entries(CHANGE_TYPES), s.data.type, 'data-change="type"'))}
      ${F[s.data.type].map((f) => inputFor(f, change && change.type === s.data.type ? change : {})).join('')}
      <button class="btn primary block">Save change</button></form>`,
    change: { type: (el, ev, s) => { s.data.type = el.value; s.refresh(); } },
    actions: { calc: (el, ev, s) => openHourlyCalc((net, freq) => { s.el.querySelector('[name=amount]').value = toInput(net); const fr = s.el.querySelector('[name=freq]'); if (fr) fr.value = freq; }) },
    onSubmit: async (o) => {
      const c = { id: change?.id || uid(), type: o.type };
      for (const [name, kind, label] of F[o.type]) {
        if (kind === 'money') c[name] = needMoney(o[name], label, { allowZero: o.type === 'weekly' || o.type === 'savings' });
        else if (kind === 'optdate') c[name] = o[name] || null;
        else { if (!o[name] && kind !== 'text') throw new Error(`Choose ${label.toLowerCase()}.`); c[name] = o[name]; }
      }
      const changes = change ? scenario.changes.map((x) => (x.id === change.id ? c : x)) : [...scenario.changes, c];
      await commit([{ col: 'scenarios', put: { ...scenario, changes } }]);
    },
  });
}

function openScenario(id) {
  openSheet({
    title: 'Scenario',
    render: () => {
      const sc = state.scenarios.find((x) => x.id === id);
      if (!sc) return '<p class="muted">Deleted.</p>';
      return `<div class="row mb8"><span class="badge hypo">HYPOTHETICAL</span><span class="small muted">Never changes your real data.</span></div>
        <form id="sn">${field('Scenario name', `<input name="name" value="${esc(sc.name)}" data-change="rename">`)}</form>
        <div class="section-title">Changes</div><div class="list">${sc.changes.map((c) => `<div class="li" data-act="editC" data-id="${c.id}"><span class="grow small">${esc(describeChange(c))}</span><button class="icon-btn" data-act="rmC" data-id="${c.id}" aria-label="Remove">${icon('trash')}</button></div>`).join('') || '<p class="small muted">No changes yet — add one below.</p>'}</div>
        <button class="btn primary block mt8" data-act="addC">${icon('plus')} Add change</button>
        <div class="btn-row mt12"><button class="btn" data-act="dupS">${icon('copy')} Duplicate</button><button class="btn danger" data-act="delS">${icon('trash')} Delete</button></div>`;
    },
    change: { rename: async (el) => { const sc = state.scenarios.find((x) => x.id === id); await commit([{ col: 'scenarios', put: { ...sc, name: el.value.trim() || 'Scenario' } }]); } },
    actions: {
      addC: () => openChangeForm(state.scenarios.find((x) => x.id === id)),
      editC: (el, ev) => { if (ev.target.closest('[data-act=rmC]')) return; const sc = state.scenarios.find((x) => x.id === id); openChangeForm(sc, sc.changes.find((c) => c.id === el.dataset.id)); },
      rmC: async (el, ev) => { ev.stopPropagation(); const sc = state.scenarios.find((x) => x.id === id); await commit([{ col: 'scenarios', put: { ...sc, changes: sc.changes.filter((c) => c.id !== el.dataset.id) } }]); },
      dupS: async (el, ev, s) => { const sc = state.scenarios.find((x) => x.id === id); await commit([{ col: 'scenarios', put: { ...sc, id: uid(), name: sc.name + ' (copy)', changes: sc.changes.map((c) => ({ ...c, id: uid() })) } }]); s.close(); },
      delS: async (el, ev, s) => { if (await confirmDialog({ title: 'Delete scenario?', message: 'Only this what-if scenario is deleted.' })) { await commit([{ col: 'scenarios', del: id }]); s.close(); } },
    },
  });
}

export default {
  title: 'Forecast',
  back: () => '#/more',
  render(p) {
    const h = +(p.h || 3);
    const sel = (p.sel ? p.sel.split(',') : state.scenarios.slice(0, 2).map((s) => s.id)).filter((id) => state.scenarios.some((s) => s.id === id)).slice(0, 3);
    const cols = [{ id: 'base', name: 'Current plan', sc: null }, ...sel.map((id) => { const sc = state.scenarios.find((s) => s.id === id); return { id, name: sc.name, sc }; })];
    const res = cols.map((c) => ({ ...c, f: forecast(state, c.sc, [h])[0] }));
    const accs = L.activeAccounts(state);
    const row = (label, fn, opts = {}) => `<tr${opts.bold ? ' class="bold"' : ''}><td>${label}</td>${res.map((r, i) => { const v = fn(r.f); const base = fn(res[0].f); return `<td class="${opts.neg && v < 0 ? 'neg' : ''}">${opts.raw ? v : fmt(v, { noCents: true })}${i && !opts.raw && v !== base ? `<div class="tiny ${(v - base) * (opts.lowerBetter ? -1 : 1) > 0 ? 'pos' : 'neg'}">${fmt(v - base, { sign: true, noCents: true })}</div>` : ''}</td>`; }).join('')}</tr>`;
    const series = cols.map((c, i) => ({ name: c.name, color: COLORS[i], dashed: i > 0, raw: scenarioSeries(state, c.sc, 12) }));
    return `<div class="card hypo"><div class="row between"><span class="badge hypo">WHAT-IF · HYPOTHETICAL</span><button class="btn sm" data-act="calc">${icon('budget')} Hourly calculator</button></div>
        <p class="small muted mb8">Simulate changes side by side. Scenarios never change your real balances, bills or income.</p>
        <div class="seg">${[1, 3, 6, 12].map((m) => `<button class="${m === h ? 'on' : ''}" data-act="h" data-v="${m}">${m} mo</button>`).join('')}</div>
        <div class="small muted mb8">Through ${fmtD(addMonths(today(), h), { month: 'short', day: 'numeric', year: 'numeric' })}</div>
        <div class="scroll-x"><table class="compare"><thead><tr><th></th>${res.map((r, i) => `<th style="color:${COLORS[i]}">${esc(r.name)}</th>`).join('')}</tr></thead><tbody>
          ${row('Income', (f) => f.income)}
          ${row('Bills & transfers out', (f) => f.bills, { lowerBetter: true })}
          ${row('Debt payments', (f) => f.debtPayments, { lowerBetter: true })}
          ${row('Weekly spending', (f) => f.allowance, { lowerBetter: true })}
          ${row('Other planned spending', (f) => f.other, { lowerBetter: true })}
          ${row('Net cash flow', (f) => f.net, { bold: true, neg: true })}
          ${row('Saved toward goals', (f) => f.savings)}
          ${row('Total in goals', (f) => f.savingsTotal)}
          ${row('Ending available', (f) => f.available, { bold: true, neg: true })}
          ${row('Lowest available', (f) => f.lowest, { neg: true })}
          ${accs.map((a) => row(esc(a.name), (f) => (a.type === 'credit' ? -f.balances[a.id] : f.balances[a.id]), { neg: a.type !== 'credit', lowerBetter: a.type === 'credit' })).join('')}
          ${row('Debt balance (est.)', (f) => f.debt, { lowerBetter: true })}
          ${row('Weekly spending money', (f) => f.weeklyAllowance)}
          ${row('Shortfalls', (f) => (f.shortfalls.length ? `<span class="neg">${f.shortfalls.map((s) => esc(s.name.split(' ')[0]) + ' ' + fmtD(s.date)).join(', ')}</span>` : '<span class="pos">None</span>'), { raw: true })}
        </tbody></table></div></div>
      <div class="card"><div class="card-h"><h2>Available money · next 12 months</h2></div>
        ${chartBox(lines(series.map((s) => ({ name: s.name, color: s.color, dashed: s.dashed, points: s.raw.map((pt) => ({ x: fmtD(pt.date, { month: 'short' }), y: pt.value })) })), { height: 190 }))}
        <div class="legend">${series.map((s) => `<span><i class="dot" style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div></div>
      <div class="card"><div class="card-h"><h2>Scenarios</h2><button class="link" data-act="newS">+ New</button></div>
        <p class="tiny muted" style="margin-top:-4px">Check up to 3 to compare.</p>
        <div class="list">${state.scenarios.map((s) => `<div class="li"><input type="checkbox" style="width:24px;height:24px;accent-color:var(--accent)" data-change="pick" value="${s.id}" ${sel.includes(s.id) ? 'checked' : ''} aria-label="Compare ${esc(s.name)}">
          <div class="grow" data-act="openS" data-id="${s.id}"><div class="t">${esc(s.name)}</div><div class="s">${s.changes.length ? esc(s.changes.map(describeChange).join(' · ')) : 'No changes yet'}</div></div>${icon('chev', 'faint')}</div>`).join('') || empty('🔮', 'Try “Lose travel contract”, “New job”, “Extra overtime” or “Buy a car”.', '<button class="btn primary" data-act="newS">Create a scenario</button>')}</div>
        <div class="chips mt12">${[['Lose an income', 'removeIncome'], ['New job', 'addIncome'], ['Add PRN', 'addIncome'], ['Big purchase', 'purchase'], ['Pay off a debt', 'payoffDebt'], ['Save more', 'addSavings']].map(([l, t]) => `<button class="chip" data-act="quickS" data-t="${t}" data-n="${l}">+ ${l}</button>`).join('')}</div></div>
      <p class="tiny muted">Forecasts start from today’s actual balances and include expected paychecks, bills, scheduled transfers and savings, planned paycheck moves and your weekly spending allowance. Debt balances use the payoff estimate (see Debt).</p>`;
  },
  actions: {
    h: (el) => setParams({ h: el.dataset.v }),
    calc: () => openHourlyCalc(),
    newS: async () => { const s = { id: uid(), name: `Scenario ${state.scenarios.length + 1}`, changes: [], createdAt: Date.now() }; await commit([{ col: 'scenarios', put: s }]); openScenario(s.id); },
    quickS: async (el) => { const s = { id: uid(), name: el.dataset.n, changes: [], createdAt: Date.now() }; await commit([{ col: 'scenarios', put: s }]); const sel = [...new Set([...(state.scenarios.slice(-3).map((x) => x.id))])]; setParams({ sel: sel.slice(-3).join(',') }); openScenario(s.id); openChangeForm(state.scenarios.find((x) => x.id === s.id), null, el.dataset.t); },
    openS: (el) => openScenario(el.dataset.id),
  },
  change: {
    pick: (el, ev, p) => {
      let sel = p.sel ? p.sel.split(',') : state.scenarios.slice(0, 2).map((s) => s.id);
      sel = el.checked ? [...new Set([...sel, el.value])] : sel.filter((x) => x !== el.value);
      if (sel.length > 3) { el.checked = false; return toast('Compare up to 3 scenarios at a time'); }
      setParams({ sel: sel.join(',') || 'none' });
    },
  },
};
export { optMoney, toggle };
