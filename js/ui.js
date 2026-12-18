// Shared UI helpers: escaping, icons, sheets, confirm dialogs, toasts, form fields.
import { fmt, parseMoney, toInput } from './money.js';
import { FREQS } from './recurrence.js';
import { today, WEEKDAYS } from './dates.js';
import { activeAccounts, topCategories, subcategories } from './ledger.js';
import { ACCOUNT_TYPES } from './model.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const P = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
  budget: '<path d="M4 19V9M10 19V5M16 19v-7M21 19H3"/>',
  spending: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  accounts: '<path d="M3 9.5 12 4l9 5.5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20.5h18"/>',
  savings: '<path d="M19 9.5c0-3-3-5.5-7.5-5.5S4 6.5 4 10c0 2 1 3.5 2.5 4.5V19h3v-2h4v2h3v-3c1.3-.8 2.2-1.8 2.5-3H21V10z"/><circle cx="15.5" cy="9.5" r=".8"/>',
  debt: '<path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3S9.5 10.6 12 11.5s4.5 1.8 4.5 3.7-2 3.3-4.5 3.3-4.5-1.3-4.5-3"/>',
  forecast: '<path d="M3 17l5-5 4 3 8-8M15 7h5v5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  filter: '<path d="M4 5h16l-6 7.5V19l-4 2v-8.5z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  transfer: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  bills: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M5 12l7 7 7-7"/>',
};
export const icon = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

export const money = (c, opts = {}) => `<span class="money ${opts.color && c < 0 ? 'neg' : ''} ${opts.color && c > 0 && opts.posColor ? 'pos' : ''}">${fmt(c, opts)}</span>`;
export function progress(pct, { warnAt = 80, cls = '', invert = false } = {}) {
  const p = Math.max(0, Math.min(100, pct || 0));
  const state = invert ? '' : pct >= 100 ? 'danger' : pct >= warnAt ? 'warn' : '';
  return `<div class="bar ${state} ${cls}" role="progressbar" aria-valuenow="${Math.round(pct || 0)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p}%"></i></div>`;
}
export function ring(pct, color = 'var(--accent)') {
  const r = 27, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct || 0));
  return `<div class="ring"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="var(--card2)" stroke-width="7"/><circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(c * p) / 100} ${c}"/></svg><b>${Math.round(pct || 0)}%</b></div>`;
}
export const empty = (ico, text, action = '') => `<div class="empty"><div class="e-ico">${ico}</div><div>${text}</div>${action ? `<div class="mt12">${action}</div>` : ''}</div>`;
export const initials = (name) => esc(String(name || '?').replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '•');
export const statusBadge = (s) => ({
  paid: '<span class="badge good">Paid</span>', received: '<span class="badge good">Received</span>', partial: '<span class="badge warn">Partial</span>',
  overdue: '<span class="badge danger">Overdue</span>', missed: '<span class="badge warn">Not marked received</span>', due: '<span class="badge warn">Due today</span>',
  upcoming: '<span class="badge">Upcoming</span>', skipped: '<span class="badge">Skipped</span>',
}[s] || '');

// ---------- toast ----------
let toastTimer;
export function toast(msg, { action, onAction, ms = 3200 } = {}) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  el.classList.add('show');
  if (action) el.querySelector('button').onclick = () => { el.classList.remove('show'); onAction?.(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------- sheets ----------
const openSheets = [];
export function topSheet() { return openSheets[openSheets.length - 1] || null; }
export function refreshSheets() { for (const s of openSheets) if (s.render && !s.el.contains(document.activeElement)) s.refresh(); }

/**
 * openSheet({title, body | render(), footer, actions:{name:(el,ev,sheet)}, onSubmit(data, form, sheet), onMount(sheet), change:{name:fn}})
 * onSubmit may return false to keep the sheet open, or throw an Error to show a message.
 */
export function openSheet(o) {
  const back = document.createElement('div');
  back.className = 'backdrop';
  const el = document.createElement('div');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  const sheet = { el, render: o.render || null, close, refresh, set: setBody, data: o.data || {} };
  const bodyHTML = () => (o.render ? o.render(sheet) : o.body);
  el.innerHTML = `<div class="sheet-grab"></div><div class="sheet-h"><h2>${esc(o.title)}</h2><button class="icon-btn" data-sheet-close aria-label="Close">${icon('close')}</button></div>
    <div class="sheet-b">${bodyHTML()}</div>${o.footer ? `<div class="sheet-f">${o.footer}</div>` : ''}`;
  document.body.append(back, el);
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => { back.classList.add('show'); el.classList.add('show'); });
  openSheets.push(sheet);
  function setBody(html) { el.querySelector('.sheet-b').innerHTML = html; o.onMount?.(sheet); }
  function refresh() { if (o.render) setBody(o.render(sheet)); }
  function close() {
    const i = openSheets.indexOf(sheet);
    if (i >= 0) openSheets.splice(i, 1);
    el.classList.remove('show'); back.classList.remove('show');
    setTimeout(() => { el.remove(); back.remove(); }, 260);
    if (!openSheets.length) document.body.style.overflow = '';
    o.onClose?.();
  }
  back.addEventListener('click', close);
  el.addEventListener('click', async (ev) => {
    if (ev.target.closest('[data-sheet-close]')) return close();
    const a = ev.target.closest('[data-act]');
    if (a && el.contains(a) && o.actions?.[a.dataset.act]) { ev.preventDefault(); try { await o.actions[a.dataset.act](a, ev, sheet); } catch (e) { showErr(e); } }
    const tip = ev.target.closest('[data-tip]');
    if (tip) { const box = tip.closest('.chart-box'); const out = box?.querySelector('.chart-tip'); if (out) out.textContent = tip.dataset.tip; }
  });
  el.addEventListener('change', (ev) => { const c = ev.target.closest('[data-change]'); if (c && o.change?.[c.dataset.change]) o.change[c.dataset.change](c, ev, sheet); });
  el.addEventListener('input', (ev) => { const c = ev.target.closest('[data-input]'); if (c && o.input?.[c.dataset.input]) o.input[c.dataset.input](c, ev, sheet); });
  const showErr = (e) => {
    console.error(e);
    let box = el.querySelector('.form-err');
    if (!box) { box = document.createElement('div'); box.className = 'form-err'; el.querySelector('.sheet-b').prepend(box); }
    box.textContent = e.message || String(e);
    el.querySelector('.sheet-b').scrollTop = 0;
  };
  sheet.error = showErr;
  if (o.onSubmit) {
    el.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const form = ev.target;
      const btns = $$('button[type=submit], [form] ', el).filter((b) => b.type === 'submit');
      btns.forEach((b) => (b.disabled = true)); // prevents double-taps creating duplicates
      try {
        const r = await o.onSubmit(formObj(form), form, sheet, ev.submitter);
        if (r !== false) close();
      } catch (e) { showErr(e); }
      finally { btns.forEach((b) => (b.disabled = false)); }
    });
  }
  o.onMount?.(sheet);
  return sheet;
}
export function closeAllSheets() { while (openSheets.length) openSheets[openSheets.length - 1].close(); }

export function confirmDialog({ title = 'Are you sure?', message = '', ok = 'Delete', danger = true, cancel = 'Cancel' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const s = openSheet({
      title, body: `<p class="muted" style="margin-top:0">${message}</p>`,
      footer: `<button class="btn" data-act="no">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-act="yes">${esc(ok)}</button>`,
      actions: { yes: () => { answered = true; s.close(); resolve(true); }, no: () => { answered = true; s.close(); resolve(false); } },
      onClose: () => { if (!answered) resolve(false); },
    });
    s.el.querySelector('.sheet-f').addEventListener('click', (ev) => { const a = ev.target.closest('[data-act]'); if (a) { answered = true; s.close(); resolve(a.dataset.act === 'yes'); } });
  });
}

// ---------- forms ----------
export function formObj(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') { if (el.dataset.multi) { (o[el.name] ||= []); if (el.checked) o[el.name].push(el.value); } else o[el.name] = el.checked; }
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else if (el.multiple) o[el.name] = [...el.selectedOptions].map((x) => x.value);
    else o[el.name] = el.value;
  }
  return o;
}
export function needMoney(v, label, { allowZero = false, allowNeg = false } = {}) {
  const c = parseMoney(v);
  if (Number.isNaN(c)) throw new Error(`Enter a valid amount for ${label}.`);
  if (!allowNeg && c < 0) throw new Error(`${label} can’t be negative.`);
  if (!allowZero && c === 0) throw new Error(`${label} must be more than $0.`);
  return c;
}
export const optMoney = (v) => { const c = parseMoney(v); return Number.isNaN(c) || v === '' ? null : c; };

export const field = (label, inner, hint = '') => `<label class="field"><span>${esc(label)}</span>${inner}${hint ? `<small>${hint}</small>` : ''}</label>`;
export const moneyIn = (name, cents, { placeholder = '0.00', required = false, cls = '', autofocus = false } = {}) =>
  `<input name="${name}" inputmode="decimal" autocomplete="off" placeholder="${placeholder}" class="${cls}" value="${cents == null ? '' : toInput(cents)}" ${required ? 'required' : ''} ${autofocus ? 'autofocus' : ''}>`;
export const textIn = (name, v = '', { placeholder = '', required = false, list = '' } = {}) => `<input name="${name}" type="text" value="${esc(v)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} ${list ? `list="${list}"` : ''} autocomplete="off">`;
export const dateIn = (name, v = today(), { required = true } = {}) => `<input name="${name}" type="date" value="${esc(v || '')}" ${required ? 'required' : ''}>`;
export const options = (pairs, sel) => pairs.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
export const selectIn = (name, pairs, sel, attrs = '') => `<select name="${name}" ${attrs}>${options(pairs, sel)}</select>`;
export const toggle = (name, on, label, hint = '') => `<label class="check"><span class="grow"><span class="bold" style="font-size:15px">${esc(label)}</span>${hint ? `<br><span class="small muted">${hint}</span>` : ''}</span><span class="switch"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><i></i></span></label>`;

export function accountPairs(state, { none = null, filter = null, includeArchived = false } = {}) {
  const list = (includeArchived ? state.accounts : activeAccounts(state)).filter((a) => !filter || filter(a));
  return [...(none !== null ? [['', none]] : []), ...list.map((a) => [a.id, a.name])];
}
export function categoryPairs(state, { none = 'Uncategorized' } = {}) {
  return [['', none], ...topCategories(state).map((c) => [c.id, c.name])];
}
export function subcategoryPairs(state, parentId) {
  return [['', '—'], ...subcategories(state, parentId).map((c) => [c.id, c.name])];
}
export const accountTypePairs = () => Object.entries(ACCOUNT_TYPES);
export const weekdayPairs = () => WEEKDAYS.map((d, i) => [i, d]);

// ---------- schedule editor ----------
export function scheduleFields(spec = {}, freqs = Object.keys(FREQS), { anchorLabel = 'Next date' } = {}) {
  const f = spec.freq || freqs[0];
  const days = spec.days || [15, 31];
  return `<div class="sched" data-freq="${f}">
    ${field('How often', selectIn('freq', freqs.map((k) => [k, FREQS[k]]), f, 'data-change="freq"'))}
    ${field(anchorLabel, dateIn('anchor', spec.anchor || today()), 'For repeating schedules, any real occurrence works — usually the next one.')}
    <div data-show="everyNDays everyNWeeks everyNMonths">${field('Repeat every (N)', `<input name="interval" type="number" inputmode="numeric" min="1" value="${spec.interval || 2}">`)}</div>
    <div data-show="semimonthly" class="grid2">${field('First day of month', `<input name="day1" type="number" inputmode="numeric" min="1" max="31" value="${days[0]}">`)}${field('Second day (31 = last)', `<input name="day2" type="number" inputmode="numeric" min="1" max="31" value="${days[1]}">`)}</div>
    <div data-show="irregular">${field('Other dates', `<textarea name="dates" placeholder="One date per line, e.g. 2027-01-15">${esc((spec.dates || []).join('\n'))}</textarea>`, 'Add every expected date (YYYY-MM-DD or MM/DD/YYYY).')}</div>
    <div data-hide="once irregular" class="grid2">${field('Start date (optional)', dateIn('start', spec.start || '', { required: false }))}${field('End date (optional)', dateIn('end', spec.end || '', { required: false }))}</div>
    <div data-hide="once irregular">${field('If it lands on a weekend', selectIn('weekendAdjust', [['none', 'Keep the date'], ['before', 'Move to Friday before'], ['after', 'Move to Monday after'], ['nearest', 'Nearest weekday']], spec.weekendAdjust || 'none'))}</div>
  </div>`;
}
export function syncScheduleFields(root) {
  for (const box of $$('.sched', root)) {
    const f = box.querySelector('[name=freq]').value;
    box.dataset.freq = f;
    for (const el of $$('[data-show]', box)) el.classList.toggle('hidden', !el.dataset.show.split(' ').includes(f));
    for (const el of $$('[data-hide]', box)) el.classList.toggle('hidden', el.dataset.hide.split(' ').includes(f));
  }
}
export function readSchedule(o, parseDate) {
  if (!o.anchor) throw new Error('Choose a date.');
  const spec = { freq: o.freq, anchor: o.anchor, interval: Math.max(1, parseInt(o.interval, 10) || 1), days: null, dates: [], start: o.start || null, end: o.end || null, weekendAdjust: o.weekendAdjust || 'none' };
  if (o.freq === 'semimonthly') {
    const a = parseInt(o.day1, 10), b = parseInt(o.day2, 10);
    if (!(a >= 1 && a <= 31 && b >= 1 && b <= 31) || a === b) throw new Error('Choose two different days of the month (1–31).');
    spec.days = [Math.min(a, b), Math.max(a, b)];
  }
  if (o.freq === 'irregular') {
    const lines = String(o.dates || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    for (const l of lines) { const d = parseDate(l); if (!d) throw new Error(`“${l}” is not a valid date.`); spec.dates.push(d); }
  }
  if (spec.end && spec.end < (spec.start || spec.anchor) && o.freq !== 'once' && o.freq !== 'irregular') throw new Error('End date must be after the start.');
  if (o.freq === 'once' || o.freq === 'irregular') { spec.start = null; spec.end = null; }
  return spec;
}

// ---------- files ----------
export async function saveFile(name, text, mime = 'application/json') {
  const blob = new Blob([text], { type: mime });
  const file = new File([blob], name, { type: mime });
  if (navigator.canShare?.({ files: [file] }) && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}
export function pickFile(accept) {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = () => resolve(i.files[0] || null);
    i.click();
  });
}
