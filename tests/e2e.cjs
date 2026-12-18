// Browser test on an iPhone viewport. Run: python3 -m http.server 8765 (in the app folder), then node tests/e2e.cjs
const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.env.APP_URL || 'http://localhost:8765/';
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failures++; };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 14'], deviceScaleFactor: 1, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const bal = (id) => p.evaluate((id) => {
    const s = window.__sage.state; const a = s.accounts.find((x) => x.id === id);
    let v = a.openingBalance; for (const t of s.transactions) { if (t.date < a.openingDate) continue;
      if (t.accountId === id) v += t.type === 'income' || t.type === 'refund' ? t.amount : t.type === 'adjustment' ? t.amount : -t.amount;
      if (t.toAccountId === id && t.toAccountId !== t.accountId) v += t.amount; }
    return v; }, id);
  const sheet = '.sheet.show';
  const submit = async () => { await p.click(`${sheet} button.btn.primary[type=submit], ${sheet} form button.btn.primary:not([type=button])`); await p.waitForTimeout(450); };

  console.log('Onboarding');
  await p.goto(URL); await p.waitForTimeout(800);
  await p.fill('#personalize [name=acc_bills]', 'My Bank — Bills');
  await p.fill('#personalize [name=cat_person_1]', 'Kid A');
  await p.click('[data-act=welcomeFresh]'); await p.waitForTimeout(600);
  const v0 = await p.textContent('#view');
  ok(v0.includes('My Bank — Bills') && v0.includes('Everyday spending'), 'personalized + default account names saved');
  ok(await p.evaluate(() => window.__sage.state.categories.find((c) => c.id === 'cat_person_1').name === 'Kid A'), 'personalized category name saved');

  console.log('Account starting balance');
  await p.goto(URL + '#/accounts?id=acc_bills'); await p.waitForTimeout(400);
  await p.click('[data-act=edit]'); await p.waitForTimeout(400);
  await p.fill(`${sheet} [name=opening]`, '1,000.00'); await submit();
  ok(await bal('acc_bills') === 100000, 'Bills account balance = $1,000.00');

  console.log('Quick Add expense');
  await p.goto(URL + '#/home'); await p.waitForTimeout(300);
  await p.click('#fab'); await p.waitForTimeout(400);
  await p.fill(`${sheet} [name=amount]`, '12.34');
  await p.fill(`${sheet} [name=merchant]`, 'Kroger');
  await p.selectOption(`${sheet} [name=categoryId]`, 'cat_groceries'); await p.waitForTimeout(300);
  await p.selectOption(`${sheet} [name=accountId]`, 'acc_spending');
  await submit();
  ok(await bal('acc_spending') === -1234, 'Spending balance = −$12.34');
  console.log('Duplicate warning');
  await p.click('#fab'); await p.waitForTimeout(400);
  await p.fill(`${sheet} [name=amount]`, '12.34'); await p.fill(`${sheet} [name=merchant]`, 'Kroger');
  await p.selectOption(`${sheet} [name=accountId]`, 'acc_spending');
  await p.click(`${sheet} form button.btn.primary`); await p.waitForTimeout(500);
  ok((await p.textContent('.sheet.show:last-of-type')).includes('Possible duplicate'), 'duplicate prompt shown');
  await p.click('.sheet.show:last-of-type [data-act=no]'); await p.waitForTimeout(400);
  await p.click(`${sheet} [data-sheet-close]`); await p.waitForTimeout(400);
  ok(await p.evaluate(() => window.__sage.state.transactions.length) === 1, 'duplicate not saved');

  console.log('Bill: add & mark paid');
  await p.goto(URL + '#/budget?tab=bills&bv=all'); await p.waitForTimeout(400);
  await p.click('[data-act=newBill]'); await p.waitForTimeout(400);
  await p.fill(`${sheet} [name=name]`, 'Electric'); await p.fill(`${sheet} [name=amount]`, '100');
  const due = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 3); return d.toISOString().slice(0, 10); });
  await p.fill(`${sheet} [name=anchor]`, due);
  await submit();
  await p.goto(URL + '#/budget?tab=bills&bv=upcoming'); await p.waitForTimeout(400);
  await p.click('#view [data-act=pay]'); await p.waitForTimeout(400);
  await submit();
  ok(await bal('acc_bills') === 90000, 'paying bill reduces Bills account to $900');
  const tx = await p.evaluate(() => window.__sage.state.transactions.find((t) => t.link?.kind === 'bill'));
  ok(tx && tx.type === 'expense' && tx.categoryId === 'cat_bills', 'linked expense created in Bills category');
  ok(!(await p.$(`#view [data-act=pay][data-key$=":${due}"]`)), 'paid occurrence has no Pay button (prevents duplicate)');
  ok((await p.textContent('#view')).includes('Paid'), 'occurrence shows Paid');

  console.log('Income received');
  await p.goto(URL + '#/budget?tab=income'); await p.waitForTimeout(300);
  await p.click('#view [data-act=newIncome]'); await p.waitForTimeout(400);
  await p.fill(`${sheet} [name=name]`, 'Job'); await p.fill(`${sheet} [name=amount]`, '2000');
  await p.fill(`${sheet} [name=anchor]`, await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }));
  await submit();
  await p.click('#view [data-act=pay]'); await p.waitForTimeout(400);
  await p.fill(`${sheet} [name=amount]`, '1987.65'); await submit();
  ok(await bal('acc_bills') === 90000 + 198765, 'received paycheck (actual amount) added to Bills account');

  console.log('Spreadsheet inline edit');
  await p.goto(URL + '#/spending'); await p.waitForTimeout(400);
  const cell = await p.$('td[data-f=amount]:has-text("12.34")');
  await cell.click(); await p.waitForTimeout(200);
  await p.fill('td[data-f=amount] input', '15.00'); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
  ok(await bal('acc_spending') === -1500, 'inline amount edit updates balance');

  console.log('Persistence after reload');
  const before = await p.evaluate(() => window.__sage.state.transactions.length);
  await p.reload(); await p.waitForTimeout(900);
  ok(await p.evaluate(() => window.__sage.state.transactions.length) === before, `still ${before} transactions after reload`);
  ok(await bal('acc_bills') === 90000 + 198765, 'balances persisted');

  console.log('Offline');
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload(); await p.waitForTimeout(800);
  await ctx.setOffline(true);
  await p.reload(); await p.waitForTimeout(1000);
  ok((await p.textContent('#nav')).includes('Calendar'), 'app loads offline');
  ok(await p.evaluate(() => window.__sage.state.transactions.length) === before, 'data available offline');
  await ctx.setOffline(false);

  console.log('Backup → erase → restore');
  await p.goto(URL + '#/settings'); await p.waitForTimeout(500);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-act=backup]')]);
  const file = '/tmp/sage-e2e-backup.json';
  await dl.saveAs(file);
  ok(JSON.parse(fs.readFileSync(file, 'utf8')).data.transactions.length === before, 'backup file contains all transactions');
  await p.click('[data-act=erase]'); await p.waitForTimeout(400);
  await p.click('.sheet.show [data-act=yes]'); await p.waitForTimeout(500);
  await p.click('.sheet.show [data-act=yes]'); await p.waitForTimeout(800);
  ok(await p.evaluate(() => window.__sage.state.transactions.length) === 0, 'erased');
  await p.goto(URL + '#/settings'); await p.waitForTimeout(500);
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-act=restoreFile]')]);
  await fc.setFiles(file); await p.waitForTimeout(600);
  await p.click('.sheet.show [data-act=yes]'); await p.waitForTimeout(900);
  ok(await p.evaluate(() => window.__sage.state.transactions.length) === before, 'restored all transactions');
  ok(await bal('acc_bills') === 90000 + 198765, 'restored balances');

  console.log('Delete transaction');
  await p.goto(URL + '#/spending'); await p.waitForTimeout(400);
  await p.click('td[data-f=merchant]:has-text("Kroger") ~ td [data-act=rowMenu]').catch(async () => { await p.click('tr:has-text("Kroger") [data-act=rowMenu]'); });
  await p.waitForTimeout(400);
  await p.click('.sheet.show [data-act=del]'); await p.waitForTimeout(400);
  await p.click('.sheet.show:last-of-type [data-act=yes]'); await p.waitForTimeout(500);
  ok(await bal('acc_spending') === 0, 'deleting restores Spending to $0');

  console.log('Sample data load/clear');
  await p.goto(URL + '#/settings'); await p.waitForTimeout(400);
  await p.click('[data-act=loadSample]'); await p.waitForTimeout(800);
  const withSample = await p.evaluate(() => window.__sage.state.transactions.length);
  ok(withSample > before, 'sample loaded');
  await p.click('[data-act=clearSample]'); await p.waitForTimeout(400);
  await p.click('.sheet.show [data-act=yes]'); await p.waitForTimeout(900);
  ok(await p.evaluate(() => window.__sage.state.transactions.length) === before - 1, 'sample removed, own data kept');
  ok(await bal('acc_bills') === 90000 + 198765, 'own balances intact after clearing sample');

  ok(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})();
