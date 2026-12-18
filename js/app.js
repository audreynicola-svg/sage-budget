// App shell: routing, navigation, rendering, background housekeeping (autopay, alerts, updates).
import { state, load, subscribe, commit, setSettings, storageOK, storageError, snapshot, loadSample } from './store.js';
import { today } from './dates.js';
import { fmt } from './money.js';
import * as L from './ledger.js';
import { computeAlerts } from './alerts.js';
import { esc, icon, toast, refreshSheets, topSheet, closeAllSheets } from './ui.js';
import { openTxForm, openOccurrenceSheet, openPaySheet } from './forms.js';
import home from './views/home.js';
import calendar from './views/calendar.js';
import budget from './views/budget.js';
import spending from './views/spending.js';
import accounts from './views/accounts.js';
import savings from './views/savings.js';
import debt from './views/debt.js';
import forecast from './views/forecast.js';
import settings from './views/settings.js';
import more from './views/more.js';
import { openBillForm, openIncomeForm } from './views/bills.js';

export const APP_VERSION = '1.0.0';
const ROUTES = { home, calendar, budget, spending, accounts, savings, debt, forecast, settings, more };
const NAV = [['home', 'Home', 'home'], ['calendar', 'Calendar', 'calendar'], ['budget', 'Budget', 'budget'], ['spending', 'Spending', 'spending'], ['more', 'More', 'more']];
const MORE_ROUTES = new Set(['more', 'accounts', 'savings', 'debt', 'forecast', 'settings']);
let current = { route: 'home', params: {}, view: home };
let welcome = false;

export function parseHash() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, '')) || 'home';
  const [route, q = ''] = h.split('?');
  return { route: ROUTES[route] ? route : 'home', params: Object.fromEntries(new URLSearchParams(q)) };
}
const toHash = (route, params = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
  return `#/${route}${q ? '?' + q : ''}`;
};
export function go(route, params = {}) { location.hash = toHash(route, params); }
/** Update the current screen's parameters (tab, filters…) without adding history entries. */
export function setParams(patch) {
  const p = { ...current.params, ...patch };
  history.replaceState(null, '', toHash(current.route, p));
  current.params = p;
  render();
}

function applyTheme() {
  const t = state.settings.theme || 'system';
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('sage-theme', t); } catch { /* optional */ }
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0f1110' : '#f4f3ef');
}

function renderNav() {
  document.getElementById('nav').innerHTML = NAV.map(([r, label, ic]) =>
    `<a href="#/${r}" class="${current.route === r || (r === 'more' && MORE_ROUTES.has(current.route)) ? 'on' : ''}" aria-label="${label}">${icon(ic)}<span>${label}</span></a>`).join('');
}

let renderQueued = false;
export function render() {
  renderQueued = false;
  applyTheme();
  const root = document.getElementById('view');
  const top = document.getElementById('topbar');
  if (welcome) { top.innerHTML = ''; root.innerHTML = welcomeHTML(); document.getElementById('nav').style.display = 'none'; document.getElementById('fab').style.display = 'none'; return; }
  document.getElementById('nav').style.display = ''; document.getElementById('fab').style.display = '';
  const { view, params } = current;
  const active = document.activeElement;
  const focusId = active && root.contains(active) ? active.id : null;
  const caret = focusId && active.selectionStart != null ? [active.selectionStart, active.selectionEnd] : null;
  const back = view.back?.(params);
  const title = typeof view.title === 'function' ? view.title(params) : view.title;
  top.innerHTML = `${back ? `<a class="icon-btn back" href="${back}" aria-label="Back">${icon('back')}</a>` : ''}<h1>${esc(title)}</h1>${view.head?.(params) || ''}`;
  let html;
  try { html = view.render(params); }
  catch (e) { console.error(e); html = `<div class="card"><b>Something went wrong showing this screen.</b><p class="small muted">${esc(e.message)}</p><p class="small muted">Your data is safe. Try going back, or export a backup from Settings.</p></div>`; }
  root.innerHTML = (storageOK ? '' : `<div class="banner danger" style="margin:0 0 12px">⚠️ Storage unavailable (${esc(storageError)}). Changes will NOT be saved. If you're in Private Browsing, switch to a normal tab.</div>`) + html;
  view.mount?.(root, params);
  renderNav();
  if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus(); if (caret) try { el.setSelectionRange(...caret); } catch { /* not text */ } } }
}
export function scheduleRender() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { render(); refreshSheets(); }); } }

const GLOBAL = {
  quickAdd: () => openTxForm(),
  occ: (el) => openOccurrenceSheet(el.dataset.key, { onEditSeries: editSeries }),
  pay: (el) => {
    const [kind, id, occ] = el.dataset.key.split(':');
    const item = L.findItem(state, kind, id);
    const o = item && L.occurrenceList(state, item, addDaysSafe(occ, -60), addDaysSafe(occ, 120)).find((x) => x.occ === occ);
    if (o) openPaySheet(o);
  },
  tx: (el) => { const t = state.transactions.find((x) => x.id === el.dataset.id); if (t) openTxForm({ tx: t }); },
  alert: async (el) => {
    const id = el.dataset.id;
    if (/^(goal|debt):/.test(id)) await setSettings({ seenAlerts: { ...state.settings.seenAlerts, [id]: true } });
    if (el.dataset.route) location.hash = el.dataset.route;
  },
  go: (el) => { location.hash = el.dataset.href; },
  welcomeSample: async () => { await loadSample(); welcome = false; await setSettings({ onboarded: true }); go('home'); render(); toast('Sample data loaded — remove it anytime in Settings'); },
  welcomeFresh: async () => {
    const f = document.getElementById('personalize');
    const changes = [];
    if (f) for (const inp of f.querySelectorAll('input')) {
      const name = inp.value.trim().slice(0, 60); if (!name) continue;
      const col = inp.name.startsWith('acc_') ? 'accounts' : 'categories';
      const rec = state[col].find((r) => r.id === inp.name);
      if (rec) changes.push({ col, put: { ...rec, name } });
    }
    if (changes.length) await commit(changes);
    welcome = false; await setSettings({ onboarded: true }); go('accounts'); render(); toast('Start by setting your account balances'); },
};
import { addDays as addDaysSafe } from './dates.js';
export function editSeries(kind, id) {
  if (kind === 'bill') openBillForm(state.bills.find((b) => b.id === id));
  else if (kind === 'income') openIncomeForm(state.incomes.find((b) => b.id === id));
  else if (kind === 'goal') go('savings');
  else if (kind === 'debt') go('debt');
  else if (kind === 'transfer') go('accounts', { tab: 'recurring' });
}

function welcomeHTML() {
  return `<div class="onboard">
    <img class="logo" src="icons/icon-192.png" alt="">
    <h1 style="font-size:30px;margin:0 0 6px">Sage Budget</h1>
    <p class="muted">Paycheck-based budgeting, bills, spending, savings, debt and forecasts — all private, on this device.</p>
    <div class="card" style="text-align:left">
      <div class="bold">Make it yours</div>
      <p class="small muted">These names are saved only on this phone. Leave any blank to keep the default; you can rename everything later.</p>
      <div id="personalize">
        <label class="field"><span>Bills account name</span><input class="input" name="acc_bills" placeholder="Bills account" autocomplete="off"></label>
        <label class="field"><span>Everyday spending account name</span><input class="input" name="acc_spending" placeholder="Everyday spending" autocomplete="off"></label>
        <div class="small muted mt8">Personal spending categories (for example, one per family member)</div>
        <div class="grid3">
          <input class="input" name="cat_person_1" placeholder="Person 1" aria-label="Person 1 category name" autocomplete="off">
          <input class="input" name="cat_person_2" placeholder="Person 2" aria-label="Person 2 category name" autocomplete="off">
          <input class="input" name="cat_person_3" placeholder="Person 3" aria-label="Person 3 category name" autocomplete="off">
        </div>
      </div>
      <p class="small muted mt8">Savings and Emergency Fund accounts and 20 spending categories are also ready.</p>
      <button class="btn primary block" data-act="welcomeFresh">Start with my real information</button>
      <button class="btn block mt8" data-act="welcomeSample">Explore with sample data first</button>
      <p class="tiny muted mt8">Sample data is clearly labeled and can be removed in Settings → Data with one tap. Nothing leaves your phone.</p>
    </div></div>`;
}

// ---------- event delegation ----------
function bind() {
  document.addEventListener('click', async (ev) => {
    if (ev.target.closest('.sheet') || ev.target.closest('#toast')) return;
    const tip = ev.target.closest('[data-tip]');
    if (tip) { const box = tip.closest('.chart-box'); const out = box?.querySelector('.chart-tip'); if (out) out.textContent = tip.dataset.tip; }
    const a = ev.target.closest('[data-act]');
    if (!a) return;
    const fn = current.view.actions?.[a.dataset.act] || GLOBAL[a.dataset.act];
    if (!fn) return;
    ev.preventDefault();
    try { await fn(a, ev, current.params); } catch (e) { console.error(e); toast(e.message || 'Something went wrong'); }
  });
  const delegate = (type, attr) => document.getElementById('view').addEventListener(type, async (ev) => {
    const el = ev.target.closest(`[${attr}]`);
    if (!el) return;
    const fn = current.view[type === 'change' ? 'change' : 'input']?.[el.getAttribute(attr)];
    if (fn) { try { await fn(el, ev, current.params); } catch (e) { console.error(e); toast(e.message); } }
  });
  delegate('change', 'data-change');
  delegate('input', 'data-input');
  document.getElementById('fab').addEventListener('click', () => openTxForm());
  window.addEventListener('hashchange', () => { closeAllSheets(); current = { ...parseHash() }; current.view = ROUTES[current.route]; render(); window.scrollTo(0, 0); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
  window.addEventListener('storage-error', (e) => toast('Could not save: ' + e.detail, { ms: 6000 }));
  let lastDay = today();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (today() !== lastDay) { lastDay = today(); L.touch(state); render(); }
    housekeeping();
  });
}

// ---------- housekeeping: autopay bills & notifications ----------
let busy = false;
async function housekeeping() {
  if (busy || !state.settings.onboarded) return;
  busy = true;
  try {
    const due = L.autopayDue(state);
    if (due.length) {
      const ch = [];
      for (const o of due) {
        const p = L.buildPayment(state, o, { amount: o.remaining, date: o.date, note: 'Autopay (recorded automatically)' });
        p.tx.auto = true;
        ch.push({ col: 'transactions', put: p.tx });
        const oid = L.overrideId(o.kind, o.id, o.occ);
        ch.push({ col: 'overrides', put: { ...(state.overrides.find((x) => x.id === oid) || { id: oid, kind: o.kind, sourceId: o.id, occ: o.occ }), autoDone: true } });
      }
      await commit(ch);
      toast(`Recorded ${due.length} autopay bill${due.length > 1 ? 's' : ''} (${fmt(due.reduce((t, o) => t + o.remaining, 0))})`, { ms: 5000 });
    }
    await notify();
  } catch (e) { console.error(e); }
  finally { busy = false; }
}
async function notify() {
  if (!state.settings.alerts?.device || !('Notification' in window) || Notification.permission !== 'granted') return;
  const sent = { ...(state.settings.notified || {}) };
  const fresh = computeAlerts(state).filter((a) => a.level !== 'info' && !sent[a.id]);
  if (!fresh.length) return;
  const reg = await navigator.serviceWorker?.getRegistration?.();
  for (const a of fresh.slice(0, 4)) {
    try { if (reg?.showNotification) await reg.showNotification(a.title, { body: a.body, tag: a.id, icon: 'icons/icon-192.png', data: { route: a.route } }); else new Notification(a.title, { body: a.body, tag: a.id }); } catch (e) { console.warn(e); }
    sent[a.id] = today();
  }
  const pruned = Object.fromEntries(Object.entries(sent).sort((x, y) => (x[1] < y[1] ? 1 : -1)).slice(0, 300));
  await setSettings({ notified: pruned });
}

// ---------- service worker & safe updates ----------
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const offer = (w) => {
      const b = document.getElementById('update');
      b.innerHTML = `<span class="grow">A new version of Sage Budget is ready. Your data is kept.</span><button class="btn sm primary" id="upd-btn">Update</button>`;
      b.classList.remove('hidden');
      document.getElementById('upd-btn').onclick = async () => {
        try { await snapshot('Before app update'); } catch { /* best effort */ }
        w.postMessage({ type: 'SKIP_WAITING' });
      };
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch((e) => console.warn('SW registration failed', e));
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'NAVIGATE' && e.data.route) location.hash = e.data.route; });
}
export async function checkForUpdate() {
  const reg = await navigator.serviceWorker?.getRegistration?.();
  if (!reg) return toast('Updates are available only when the app is installed from a web address.');
  await reg.update();
  toast(reg.waiting || reg.installing ? 'Update found — tap Update in the banner' : 'You have the latest version');
}

async function boot() {
  bind();
  await load();
  current = { ...parseHash() }; current.view = ROUTES[current.route];
  welcome = !state.settings.onboarded;
  subscribe(scheduleRender);
  render();
  registerSW();
  housekeeping();
  window.__sage = { state, version: APP_VERSION }; // handy for troubleshooting from Safari's console
}
boot();
export { current, topSheet };
