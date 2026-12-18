// CSV export/import for transactions, with duplicate detection.
import { parseMoney, toInput } from './money.js';
import { isISO, pad } from './dates.js';
import { categoryName, accountName } from './ledger.js';
import { uid, TX_TYPES } from './model.js';

export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const cell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+@\t]/.test(s) || /^-[^\d.]/.test(s)) s = "'" + s; // spreadsheet formula-injection guard
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCSV = (rows) => rows.map((r) => r.map(cell).join(',')).join('\r\n');

export function transactionsToCSV(state, txs = state.transactions) {
  const head = ['Date', 'Type', 'Description', 'Amount', 'Category', 'Subcategory', 'Account', 'To account', 'Notes', 'ID'];
  const rows = txs.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map((t) => [t.date, TX_TYPES[t.type] || t.type, t.merchant || '', toInput(t.amount),
    t.categoryId ? categoryName(state, t.categoryId) : '', t.subcategoryId ? categoryName(state, t.subcategoryId) : '', accountName(state, t.accountId),
    t.toAccountId ? accountName(state, t.toAccountId) : '', t.notes || '', t.id]);
  return toCSV([head, ...rows]);
}

/** Parse many date styles: 2026-12-18, 12/18/2026, 12/18/26, 12-18-2026. */
export function parseDate(s) {
  s = String(s || '').trim();
  if (isISO(s)) return s;
  let m = s.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/);
  if (m) { const d = `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`; return isISO(d) ? d : null; }
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) { let y = +m[3]; if (y < 100) y += 2000; const d = `${y}-${pad(+m[1])}-${pad(+m[2])}`; return isISO(d) ? d : null; }
  return null;
}

/** Guess which column is which from the header row. */
export function guessMapping(header) {
  const h = header.map((x) => x.toLowerCase().trim());
  const find = (...names) => h.findIndex((x) => names.some((n) => x === n || x.includes(n)));
  return {
    date: find('date', 'posted'), description: find('description', 'merchant', 'payee', 'name', 'memo'), amount: find('amount', 'value'),
    debit: find('debit', 'withdrawal'), credit: find('credit', 'deposit'), category: find('category'), subcategory: find('subcategory'),
    account: find('account'), type: find('type'), notes: find('notes', 'note'),
  };
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const importKey = (t) => `${t.date}|${t.amount}|${t.accountId}|${norm(t.merchant).slice(0, 24)}`;

/**
 * Convert CSV rows into transactions. Returns {rows:[{tx, dup, error}]}.
 * opts: {mapping, accountId (default), negativeIsExpense (true), hasHeader}
 */
export function buildImport(state, rows, opts) {
  const map = opts.mapping;
  const data = opts.hasHeader ? rows.slice(1) : rows;
  const existing = new Set(state.transactions.map(importKey));
  const seen = new Set();
  const catByName = new Map(state.categories.map((c) => [c.name.toLowerCase(), c]));
  const accByName = new Map(state.accounts.map((a) => [a.name.toLowerCase(), a]));
  const typeByLabel = new Map(Object.entries(TX_TYPES).map(([k, v]) => [v.toLowerCase(), k]));
  return data.map((r) => {
    const get = (k) => (map[k] >= 0 ? (r[map[k]] ?? '').trim() : '');
    const date = parseDate(get('date'));
    let amt = NaN;
    if (map.amount >= 0) amt = parseMoney(get('amount'));
    else {
      const d = parseMoney(get('debit')), c = parseMoney(get('credit'));
      amt = !Number.isNaN(d) && d !== 0 ? -Math.abs(d) : !Number.isNaN(c) ? Math.abs(c) : NaN;
    }
    if (!date) return { error: 'Invalid date', raw: r };
    if (Number.isNaN(amt) || amt === 0) return { error: 'Invalid amount', raw: r };
    let type = typeByLabel.get(get('type').toLowerCase()) || null;
    if (!type) type = opts.negativeIsExpense === false ? (amt > 0 ? 'expense' : 'income') : amt < 0 ? 'expense' : 'income';
    const acc = accByName.get(get('account').toLowerCase())?.id || opts.accountId;
    const cat = catByName.get(get('category').toLowerCase());
    const sub = catByName.get(get('subcategory').toLowerCase());
    const tx = { id: uid(), date, type, amount: Math.abs(amt), accountId: acc, toAccountId: null, merchant: get('description'), notes: get('notes'),
      categoryId: type === 'expense' || type === 'refund' ? cat?.id || null : null, subcategoryId: sub && sub.parentId === cat?.id ? sub.id : null,
      goalId: null, debtId: null, link: null, createdAt: Date.now(), imported: true };
    if (type === 'adjustment') tx.amount = amt;
    const key = importKey(tx);
    const dup = existing.has(key) ? 'Already in your data' : seen.has(key) ? 'Repeated in this file' : null;
    seen.add(key);
    return { tx, dup };
  });
}
