import { state, commit, setSettings, exportData, replaceAll, listSnapshots, restoreSnapshot, deleteSnapshot, snapshot, eraseAll, loadSample, clearSample, storageOK } from '../store.js';
import { fmt } from '../money.js';
import { today, fmt as fmtD, relDay, WEEKDAYS } from '../dates.js';
import { parseCSV, guessMapping, buildImport, transactionsToCSV } from '../csv.js';
import { TX_TYPES } from '../model.js';
import * as L from '../ledger.js';
import { esc, icon, openSheet, confirmDialog, toast, field, selectIn, accountPairs, toggle, saveFile, pickFile, weekdayPairs } from '../ui.js';
import { checkForUpdate, APP_VERSION, scheduleRender } from '../app.js';

const COLOR_LABELS = { income: 'Paydays / income', bill: 'Bills due', paid: 'Paid bills', overdue: 'Overdue', transfer: 'Transfers', savings: 'Savings', debt: 'Debt payments', expense: 'Spending' };
let storageInfo = null;
async function refreshStorageInfo() {
  try {
    const est = await navigator.storage?.estimate?.();
    const persisted = await navigator.storage?.persisted?.();
    storageInfo = { used: est?.usage, quota: est?.quota, persisted };
  } catch { storageInfo = {}; }
}
const mb = (b) => (b == null ? '?' : (b / 1024 / 1024).toFixed(b > 1e8 ? 0 : 1) + ' MB');

async function backupNow() {
  const data = JSON.stringify(exportData(), null, 1);
  const ok = await saveFile(`sage-budget-backup-${today()}.json`, data);
  if (ok) { await setSettings({ backup: { lastBackupAt: new Date().toISOString() } }); toast('Backup created — keep it in iCloud Drive or Files'); }
}

async function restoreFromFile() {
  const f = await pickFile('application/json,.json');
  if (!f) return;
  let obj;
  try { obj = JSON.parse(await f.text()); } catch { return toast('That file isn’t valid JSON.'); }
  const d = obj?.data || obj;
  const n = (k) => (Array.isArray(d?.[k]) ? d[k].length : 0);
  if (!(await confirmDialog({ title: 'Restore this backup?', message: `<b>${esc(f.name)}</b>${obj.exportedAt ? `<br>Created ${new Date(obj.exportedAt).toLocaleString()}` : ''}<br><br>${n('transactions')} transactions · ${n('accounts')} accounts · ${n('bills')} bills · ${n('incomes')} income sources.<br><br>This <b>replaces</b> all current data. A safety snapshot of your current data is saved first, so you can undo.`, ok: 'Replace my data' }))) return;
  const r = await replaceAll(obj, 'Before restoring a backup file');
  if (!r.ok) return openSheet({ title: 'Backup not restored', body: `<p>The file has problems, so nothing was changed:</p><ul class="small">${r.errors.slice(0, 20).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` });
  toast('Backup restored');
}

function csvImport(text, name) {
  const rows = parseCSV(text);
  if (!rows.length) return toast('That CSV file is empty.');
  const guess = guessMapping(rows[0]);
  const headerish = rows[0].some((c) => /date|amount|description|payee/i.test(c));
  const fields = [['date', 'Date *'], ['description', 'Description'], ['amount', 'Amount (single column)'], ['debit', 'Debit / withdrawal column'], ['credit', 'Credit / deposit column'], ['category', 'Category'], ['subcategory', 'Subcategory'], ['account', 'Account name'], ['type', 'Type'], ['notes', 'Notes']];
  const cols = (hasHeader) => [['-1', '— none —'], ...rows[0].map((c, i) => [String(i), hasHeader ? c || `Column ${i + 1}` : `Column ${i + 1} (e.g. “${c}”)`])];
  openSheet({
    title: 'Import transactions',
    data: { map: { ...guess }, hasHeader: headerish, acc: state.settings.weekly.spendingAccountId || L.activeAccounts(state)[0]?.id, neg: '1', dups: false },
    render: (s) => {
      const d = s.data;
      const out = buildImport(state, rows, { mapping: d.map, hasHeader: d.hasHeader, accountId: d.acc, negativeIsExpense: d.neg === '1' });
      const ok = out.filter((r) => r.tx && !r.dup), dup = out.filter((r) => r.dup), bad = out.filter((r) => r.error);
      s.data.out = out;
      return `<p class="small muted" style="margin-top:0">${esc(name)} · ${rows.length} rows</p>
        <label class="check"><input type="checkbox" data-change="hdr" ${d.hasHeader ? 'checked' : ''}><span>First row is a header</span></label>
        ${fields.map(([k, l]) => field(l, selectIn('m_' + k, cols(d.hasHeader), d.map[k] ?? -1, `data-change="map" data-k="${k}"`))).join('')}
        ${field('Default account', selectIn('acc', accountPairs(state), d.acc, 'data-change="acc"'), 'Used when there is no account column (or the name doesn’t match).')}
        ${field('Amount signs', selectIn('neg', [['1', 'Negative = money out (most banks)'], ['0', 'Positive = money out (credit-card exports)']], d.neg, 'data-change="neg"'))}
        <div class="row wrap gap4 mt8"><span class="badge good">${ok.length} new</span><span class="badge warn">${dup.length} possible duplicates</span><span class="badge danger">${bad.length} errors</span></div>
        <label class="check"><input type="checkbox" data-change="dups" ${d.dups ? 'checked' : ''}><span>Also import possible duplicates</span></label>
        <div class="sheet-wrap mt8" style="max-height:300px"><table class="grid"><thead><tr><th><button>Date</button></th><th><button>Description</button></th><th><button>Amount</button></th><th><button>Type</button></th><th><button>Category</button></th><th><button>Status</button></th></tr></thead><tbody>
          ${out.slice(0, 60).map((r) => r.tx ? `<tr><td class="c">${r.tx.date}</td><td class="c">${esc(r.tx.merchant)}</td><td class="c amt">${fmt(r.tx.amount)}</td><td class="c">${TX_TYPES[r.tx.type]}</td><td class="c">${esc(r.tx.categoryId ? L.categoryName(state, r.tx.categoryId) : '')}</td><td class="c">${r.dup ? `<span class="badge warn">${r.dup}</span>` : '<span class="badge good">New</span>'}</td></tr>` : `<tr><td class="c" colspan="6"><span class="badge danger">${esc(r.error)}</span> ${esc(r.raw.join(', ').slice(0, 60))}</td></tr>`).join('')}
        </tbody></table></div>
        <button class="btn primary block mt12" data-act="go" ${ok.length + (d.dups ? dup.length : 0) ? '' : 'disabled'}>Import ${ok.length + (d.dups ? dup.length : 0)} transactions</button>
        <p class="tiny muted">Duplicates are matched on date, amount, account and description. A snapshot is saved before importing.</p>`;
    },
    change: {
      hdr: (el, ev, s) => { s.data.hasHeader = el.checked; s.refresh(); },
      map: (el, ev, s) => { s.data.map[el.dataset.k] = +el.value; if (el.dataset.k === 'amount' && +el.value >= 0) { s.data.map.debit = -1; s.data.map.credit = -1; } if ((el.dataset.k === 'debit' || el.dataset.k === 'credit') && +el.value >= 0) s.data.map.amount = -1; s.refresh(); },
      acc: (el, ev, s) => { s.data.acc = el.value; s.refresh(); },
      neg: (el, ev, s) => { s.data.neg = el.value; s.refresh(); },
      dups: (el, ev, s) => { s.data.dups = el.checked; s.refresh(); },
    },
    actions: {
      go: async (el, ev, s) => {
        const list = s.data.out.filter((r) => r.tx && (!r.dup || s.data.dups)).map((r) => r.tx);
        await snapshot('Before CSV import');
        await commit(list.map((t) => ({ col: 'transactions', put: t })));
        toast(`Imported ${list.length} transactions`);
        s.close();
      },
    },
  });
}

async function openSnapshots() {
  const snaps = await listSnapshots();
  openSheet({
    title: 'Automatic safety snapshots',
    body: `<p class="small muted" style="margin-top:0">Saved on this device before risky actions (restores, imports, updates, erasing). The newest 8 are kept. These are <b>not</b> a substitute for backups saved off your phone.</p>
      <div class="list">${snaps.map((s) => `<div class="li static"><div class="grow"><div class="t">${esc(s.reason)}</div><div class="s">${new Date(s.createdAt).toLocaleString()} · ${s.counts?.transactions ?? '?'} transactions</div></div>
        <button class="btn sm" data-act="restore" data-id="${s.id}">Restore</button><button class="icon-btn" data-act="del" data-id="${s.id}" aria-label="Delete">${icon('trash')}</button></div>`).join('') || '<p class="muted">No snapshots yet.</p>'}</div>
      <button class="btn block mt8" data-act="now">Create a snapshot now</button>`,
    actions: {
      restore: async (el, ev, sh) => { if (await confirmDialog({ title: 'Restore this snapshot?', message: 'Your current data is replaced (a snapshot of it is saved first).', ok: 'Restore' })) { await restoreSnapshot(el.dataset.id); sh.close(); toast('Snapshot restored'); } },
      del: async (el, ev, sh) => { await deleteSnapshot(el.dataset.id); sh.close(); openSnapshots(); },
      now: async (el, ev, sh) => { await snapshot('Manual snapshot'); sh.close(); openSnapshots(); toast('Snapshot saved'); },
    },
  });
}

export default {
  title: 'Settings',
  back: () => '#/more',
  render() {
    if (!storageInfo) refreshStorageInfo().then(() => scheduleRender());
    const S = state.settings, A = S.alerts, C = S.calendarColors;
    const last = S.backup?.lastBackupAt;
    const notifSupported = 'Notification' in window;
    const perm = notifSupported ? Notification.permission : 'unsupported';
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    return `
    <div class="section-title">Backup & data</div>
    <div class="card"><div class="row between"><div><div class="bold">Last backup</div><div class="small ${!last ? 'neg' : 'muted'}">${last ? `${relDay(last.slice(0, 10))} (${new Date(last).toLocaleDateString()})` : 'Never — please back up!'}</div></div><button class="btn primary" data-act="backup">${icon('download')} Back up now</button></div>
      <div class="btn-row mt12"><button class="btn" data-act="restoreFile">${icon('upload')} Restore backup</button><button class="btn" data-act="snapshots">Snapshots</button></div>
      <div class="btn-row mt8"><button class="btn" data-act="csvOut">${icon('download')} Export CSV</button><button class="btn" data-act="csvIn">${icon('upload')} Import CSV</button></div>
      ${field('Remind me to back up every', selectIn('remind', [['0', 'Never'], ['3', '3 days'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days']], String(S.backup?.remindDays ?? 7), 'data-change="remind"'))}
      <div class="kv small mt8"><span>Stored on this device</span><span>${storageOK ? 'Yes (IndexedDB)' : '<span class="neg">Unavailable</span>'}</span><span>Space used</span><span>${storageInfo ? `${mb(storageInfo.used)} of ${mb(storageInfo.quota)}` : '…'}</span>
        <span>Protected from automatic cleanup</span><span>${storageInfo?.persisted ? '<span class="pos">Yes</span>' : standalone ? 'Not confirmed' : 'Install to Home Screen'}</span>
        <span>Records</span><span>${state.transactions.length} transactions · ${state.accounts.length} accounts</span></div>
      <details class="mt12"><summary class="bold small" style="cursor:pointer">How your data is stored (please read)</summary><div class="small muted">
        <p>Everything is saved only on this iPhone, inside this app’s private storage. Nothing is sent anywhere, and no bank logins are used.</p>
        <p><b>Limitations:</b> data is tied to this device and this exact web address. Deleting the Home Screen app, clearing Safari website data, or switching to a different web address means starting over. iOS can also clear storage for web apps that aren’t used for a long time (installing to the Home Screen greatly reduces this).</p>
        <p><b>Reliable routine:</b> tap <b>Back up now</b> weekly and save the file to iCloud Drive (Files app). To move to a new phone, install the app there and use <b>Restore backup</b>.</p></div></details></div>

    <div class="section-title">Sample data</div>
    <div class="card">${S.sampleLoaded ? `<p class="small muted" style="margin-top:0">Sample data is loaded. Removing it deletes every sample record (and anything you linked to them) and restores your accounts’ starting balances. Your own entries stay.</p><button class="btn danger block" data-act="clearSample">Remove sample data</button>` : `<p class="small muted" style="margin-top:0">Load clearly labeled example data to explore. You can remove it with one tap.</p><button class="btn block" data-act="loadSample">Load sample data</button>`}</div>

    <div class="section-title">Appearance</div>
    <div class="card"><div class="seg" style="margin:0">${[['system', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => `<button class="${S.theme === k ? 'on' : ''}" data-act="theme" data-v="${k}">${l}</button>`).join('')}</div>
      <a class="btn block mt12" href="#/home" data-act="dash">Customize dashboard cards</a></div>

    <div class="section-title">Budgeting</div>
    <div class="card">
      ${field('Budget week starts on', selectIn('ws', weekdayPairs(), S.weekStartDay || 0, 'data-change="ws"'))}
      ${toggle('rollover', S.weekly.rollover, 'Roll unused weekly money forward', 'Off = each week resets.').replace('<input', '<input data-change="rollover"')}
      ${field('Paycheck planner bill funding', selectIn('method', [['jit', 'Just-in-time (cover bills before next payday)'], ['even', 'Even (sinking fund for all bills)']], S.planner.method, 'data-change="method"'))}
      ${field('Paychecks to plan ahead', selectIn('count', [3, 4, 6, 8, 10, 12].map((n) => [n, n]), S.planner.count, 'data-change="count"'))}
      ${toggle('pt', S.planner.projectTransfers, 'Include planned paycheck moves in projections', 'Shows money moving between your bills and spending accounts on paydays.').replace('<input', '<input data-change="pt"')}
      ${toggle('pa', S.projection.includeAllowance, 'Include weekly spending in projections', 'Subtracts your weekly allowance from the spending account each week.').replace('<input', '<input data-change="pa"')}
      ${toggle('auto', S.bills.autoRecordAutopay, 'Record autopay bills automatically', 'On the due date, autopay bills are marked paid and the payment is recorded once (never twice).').replace('<input', '<input data-change="autopay"')}
    </div>

    <div class="section-title">Alerts & notifications</div>
    <div class="card">
      ${[['upcomingBills', 'Upcoming bills'], ['overdue', 'Overdue bills'], ['payday', 'Paydays & unreceived paychecks'], ['lowBalance', 'Low / negative balances'], ['shortfall', 'Projected shortfalls'], ['categoryLimits', 'Category monthly limits'], ['weeklyLimit', 'Weekly spending limits'], ['savingsMilestones', 'Savings milestones'], ['debtMilestones', 'Debt payoff milestones']].map(([k, l]) => toggle(k, A[k], l).replace('<input', `<input data-change="alert" data-k="${k}"`)).join('')}
      <div class="grid2 mt8">${field('Warn about bills', selectIn('billDays', [1, 2, 3, 5, 7, 10, 14].map((n) => [n, `${n} day${n > 1 ? 's' : ''} before`]), A.billDays, 'data-change="anum" data-k="billDays"'))}${field('Limit warning at', selectIn('thr', [70, 75, 80, 85, 90, 95].map((n) => [n, n + '%']), A.categoryThreshold, 'data-change="anum" data-k="categoryThreshold"'))}</div>
      <div class="divider"></div>
      ${toggle('device', A.device && perm === 'granted', 'Device notifications', notifSupported ? `Permission: ${perm}. On iPhone this works only after adding the app to your Home Screen (iOS 16.4+), and alerts are checked when you open the app.` : 'Not supported here. On iPhone, add the app to your Home Screen first (iOS 16.4+).').replace('<input', '<input data-change="device"')}
      ${perm === 'granted' ? '<button class="btn sm" data-act="testNotif">Send a test notification</button>' : ''}
    </div>

    <div class="section-title">Calendar colors</div>
    <div class="card"><div class="grid2">${Object.entries(COLOR_LABELS).map(([k, l]) => `<label class="row" style="gap:8px"><input type="color" value="${C[k]}" data-change="color" data-k="${k}" style="width:48px;min-height:40px;height:40px;padding:2px"><span class="small">${l}</span></label>`).join('')}</div></div>

    <div class="section-title">App</div>
    <div class="card"><div class="kv small"><span>Version</span><span>${APP_VERSION}</span><span>Installed to Home Screen</span><span>${standalone ? 'Yes' : 'No'}</span><span>Today</span><span>${fmtD(today(), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · weeks start ${WEEKDAYS[S.weekStartDay || 0]}</span></div>
      <button class="btn block mt12" data-act="update">Check for updates</button>
      <p class="tiny muted mt8">Updates never touch your data: the app’s code is cached separately from your financial records, and a safety snapshot is taken before an update is applied.</p></div>

    <div class="section-title">Danger zone</div>
    <div class="card"><button class="btn danger block" data-act="erase">Erase all data…</button></div>`;
  },
  actions: {
    backup: backupNow,
    restoreFile: restoreFromFile,
    snapshots: openSnapshots,
    csvOut: () => saveFile(`sage-budget-transactions-${today()}.csv`, transactionsToCSV(state), 'text/csv'),
    csvIn: async () => { const f = await pickFile('.csv,text/csv,text/plain'); if (f) csvImport(await f.text(), f.name); },
    loadSample: async () => { await loadSample(); toast('Sample data loaded'); },
    clearSample: async () => { if (await confirmDialog({ title: 'Remove sample data?', message: 'All sample records are deleted. Your own accounts, categories and anything you entered yourself are kept.', ok: 'Remove' })) { await clearSample(); toast('Sample data removed'); } },
    theme: (el) => setSettings({ theme: el.dataset.v }),
    dash: (el, ev) => { ev.preventDefault(); location.hash = '#/home'; setTimeout(() => document.querySelector('[data-act=customize]')?.click(), 50); },
    update: () => checkForUpdate(),
    testNotif: async () => { const reg = await navigator.serviceWorker?.getRegistration(); const body = 'Notifications are working.'; if (reg) reg.showNotification('Sage Budget', { body, icon: 'icons/icon-192.png' }); else new Notification('Sage Budget', { body }); },
    erase: async () => {
      if (!(await confirmDialog({ title: 'Erase ALL data?', message: 'Every account, transaction, bill, goal, debt and setting on this device will be deleted. Make a backup first! A safety snapshot is kept on this device.', ok: 'Continue' }))) return;
      if (!(await confirmDialog({ title: 'Are you absolutely sure?', message: 'This cannot be undone except from a backup or snapshot.', ok: 'Erase everything' }))) return;
      await eraseAll(); toast('All data erased'); location.hash = '#/home';
    },
  },
  change: {
    remind: (el) => setSettings({ backup: { remindDays: +el.value } }),
    ws: (el) => setSettings({ weekStartDay: +el.value }),
    rollover: (el) => setSettings({ weekly: { rollover: el.checked, rolloverStart: el.checked ? state.settings.weekly.rolloverStart || L.weekBounds(state).start : null } }),
    method: (el) => setSettings({ planner: { method: el.value } }),
    count: (el) => setSettings({ planner: { count: +el.value } }),
    pt: (el) => setSettings({ planner: { projectTransfers: el.checked } }),
    pa: (el) => setSettings({ projection: { includeAllowance: el.checked } }),
    autopay: (el) => setSettings({ bills: { autoRecordAutopay: el.checked } }),
    alert: (el) => setSettings({ alerts: { [el.dataset.k]: el.checked } }),
    anum: (el) => setSettings({ alerts: { [el.dataset.k]: +el.value } }),
    color: (el) => setSettings({ calendarColors: { [el.dataset.k]: el.value } }),
    device: async (el) => {
      if (!el.checked) return setSettings({ alerts: { device: false } });
      if (!('Notification' in window)) { el.checked = false; return toast('Add the app to your Home Screen first (iOS 16.4+), then try again.', { ms: 5000 }); }
      const p = await Notification.requestPermission();
      if (p !== 'granted') { el.checked = false; return toast('Notifications were not allowed. You can change this in iPhone Settings → Notifications.', { ms: 6000 }); }
      await setSettings({ alerts: { device: true } });
      toast('Device notifications on');
    },
  },
};
