// Single source of truth. Every change updates memory, then IndexedDB (atomically), then notifies views.
import * as db from './db.js';
import { COLLECTIONS, emptyState, initialState, migrate, validateState, uid, sampleRecords, sampleWeeklyLines } from './model.js';
import { touch } from './ledger.js';
import { addDays, today } from './dates.js';

export const state = emptyState();
const subs = new Set();
export let storageOK = true;
export let storageError = null;

export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
function changed() { touch(state); for (const fn of subs) { try { fn(); } catch (e) { console.error(e); } } }

function assign(data) {
  for (const c of COLLECTIONS) state[c] = Array.isArray(data[c]) ? data[c] : [];
  state.settings = data.settings || state.settings;
  state.meta = data.meta || state.meta;
  migrate(state);
}

export async function load() {
  try {
    const data = await db.loadAll();
    const isNew = !data.settings;
    if (isNew) {
      assign(initialState(today()));
      await persistAll();
    } else {
      assign(data);
    }
    try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch { /* optional */ }
    return { isNew };
  } catch (e) {
    console.error(e);
    storageOK = false; storageError = e.message;
    assign(initialState(today()));
    return { isNew: true, error: e };
  } finally { changed(); }
}

async function persist(ops) {
  if (!storageOK) return;
  try { await db.write(ops); }
  catch (e) { console.error(e); storageError = e.message; window.dispatchEvent(new CustomEvent('storage-error', { detail: e.message })); throw e; }
}

async function persistAll() {
  const ops = [];
  for (const c of COLLECTIONS) { ops.push({ store: c, op: 'clear' }); for (const r of state[c]) ops.push({ store: c, op: 'put', value: r }); }
  ops.push({ store: 'kv', op: 'put', value: { key: 'settings', value: state.settings } }, { store: 'kv', op: 'put', value: { key: 'meta', value: state.meta } });
  await persist(ops);
}

const clean = (r) => JSON.parse(JSON.stringify(r)); // structured-clone-safe copy

/**
 * Apply many changes atomically.
 * changes: [{col, put: record} | {col, del: id}] ; settings: optional patch (deep-merged one level)
 */
export async function commit(changes = [], settingsPatch = null) {
  const ops = [];
  for (const ch of changes) {
    const list = state[ch.col];
    if (!list) throw new Error('Unknown collection ' + ch.col);
    if (ch.put) {
      const rec = clean(ch.put);
      if (!rec.id) rec.id = uid();
      rec.updatedAt = Date.now();
      const i = list.findIndex((x) => x.id === rec.id);
      if (i >= 0) list[i] = rec; else list.push(rec);
      ops.push({ store: ch.col, op: 'put', value: rec });
    } else if (ch.del) {
      const i = list.findIndex((x) => x.id === ch.del);
      if (i >= 0) list.splice(i, 1);
      ops.push({ store: ch.col, op: 'delete', key: ch.del });
    }
  }
  if (settingsPatch) {
    for (const [k, v] of Object.entries(settingsPatch)) {
      state.settings[k] = v && typeof v === 'object' && !Array.isArray(v) && state.settings[k] && typeof state.settings[k] === 'object' && !Array.isArray(state.settings[k]) ? { ...state.settings[k], ...v } : v;
    }
    ops.push({ store: 'kv', op: 'put', value: { key: 'settings', value: clean(state.settings) } });
  }
  changed();
  await persist(ops);
}
export const put = (col, rec) => commit([{ col, put: rec }]);
export const del = (col, id) => commit([{ col, del: id }]);
export const setSettings = (patch) => commit([], patch);

// ---------- backups ----------
export function exportData() {
  const data = {};
  for (const c of COLLECTIONS) data[c] = state[c];
  data.settings = state.settings; data.meta = state.meta;
  return { app: 'sage-budget', version: 1, exportedAt: new Date().toISOString(), data: clean(data) };
}
export async function snapshot(reason) {
  if (!storageOK) return;
  const snap = { id: uid(), createdAt: new Date().toISOString(), reason, counts: { transactions: state.transactions.length, accounts: state.accounts.length }, payload: exportData() };
  await db.putSnapshot(snap);
}
export const listSnapshots = () => (storageOK ? db.listSnapshots() : Promise.resolve([]));
export const deleteSnapshot = (id) => db.deleteSnapshot(id);

/** Replace everything (restore/import). A safety snapshot is taken first. */
export async function replaceAll(obj, reason = 'Before restore') {
  const v = validateState(obj);
  if (!v.ok) return v;
  await snapshot(reason);
  assign(v.state);
  await persistAll();
  changed();
  return v;
}
export async function restoreSnapshot(id) {
  const snap = await db.getSnapshot(id);
  if (!snap) throw new Error('Snapshot not found');
  return replaceAll(snap.payload, 'Before restoring an automatic snapshot');
}
export async function eraseAll() {
  await snapshot('Before erasing all data');
  assign(initialState(today()));
  state.settings.onboarded = true;
  await persistAll();
  changed();
}

// ---------- sample data ----------
export async function loadSample() {
  const t = today();
  const r = sampleRecords(state, t);
  const ch = [];
  for (const k of ['accounts', 'transactions', 'incomes', 'bills', 'goals', 'goalEntries', 'debts', 'transfers']) for (const rec of r[k]) ch.push({ col: k, put: rec });
  const prev = {};
  for (const [id, v] of Object.entries(r.openings)) {
    const a = state.accounts.find((x) => x.id === id);
    if (!a) continue;
    prev[id] = { openingBalance: a.openingBalance, openingDate: a.openingDate };
    ch.push({ col: 'accounts', put: { ...a, openingBalance: v, openingDate: addDays(t, -63) } });
  }
  const patch = { sampleLoaded: true, sampleOpenings: prev, onboarded: true };
  if (!state.settings.weekly.lines.length) patch.weekly = { lines: sampleWeeklyLines(state), total: 70000, spendingAccountId: state.settings.weekly.spendingAccountId || 'acc_spending' };
  await commit(ch, patch);
}
export async function clearSample() {
  await snapshot('Before removing sample data');
  const ch = [];
  for (const c of COLLECTIONS) for (const r of state[c]) if (r.sample) ch.push({ col: c, del: r.id });
  const sampleIds = new Set(ch.map((x) => x.del));
  // anything linked to removed sample records (e.g. payments you made against sample bills) is removed too
  for (const t of state.transactions) if (!t.sample && (sampleIds.has(t.accountId) || sampleIds.has(t.toAccountId) || (t.link && sampleIds.has(t.link.id)))) ch.push({ col: 'transactions', del: t.id });
  for (const o of state.overrides) if (sampleIds.has(o.sourceId) || [...sampleIds].some((id) => o.id.includes(':' + id + ':'))) ch.push({ col: 'overrides', del: o.id });
  for (const [id, prev] of Object.entries(state.settings.sampleOpenings || {})) {
    const a = state.accounts.find((x) => x.id === id);
    if (a) ch.push({ col: 'accounts', put: { ...a, ...prev } });
  }
  const lines = state.settings.weekly.lines;
  await commit(ch, { sampleLoaded: false, sampleOpenings: {}, weekly: { lines } });
}
