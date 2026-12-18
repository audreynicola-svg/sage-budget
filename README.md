# Sage Budget

A private, offline personal finance app for iPhone, built as an installable web app (PWA). It is designed around budgeting **by paycheck**: you plan from the date money actually arrives.

Everything is stored on your phone. There is no server, no account, and no bank login, and nothing is sent anywhere.

---

## 1. Put it online (free, about 10 minutes)

The iPhone needs to load the app once from an **HTTPS** web address. After that it works offline. Any free static host works. GitHub Pages is the simplest:

1. Create a free account at github.com.
2. Click **New repository**, name it `sage-budget`, and choose **Public**. (Free GitHub Pages needs a public repo. The repo holds only the app's code. Your financial data never leaves your phone.)
3. Click **uploading an existing file** and drag in **the contents of this folder** (`index.html`, `manifest.webmanifest`, `sw.js`, and the `css/`, `js/` and `icons/` folders). You don't need `tests/` or `docs/`. Click **Commit changes**.
4. Go to **Settings → Pages**. Under "Branch" choose `main` and `/ (root)`, then click **Save**.
5. After a minute your app is live at `https://YOUR-USERNAME.github.io/sage-budget/`.

Alternatives: **Netlify Drop** (drag the folder onto app.netlify.com/drop) or **Cloudflare Pages**. Both are free.

> ⚠️ **Keep the same web address forever.** Your data is tied to the exact address (for example `your-name.github.io/sage-budget`). If you ever change hosts, back up first and restore on the new address.

To try it on a computer first, run `python3 -m http.server 8080` inside the folder and open http://localhost:8080.

## 2. Install it on your iPhone

1. Open the address in **Safari**. (It must be Safari: other browsers on iOS can't add web apps with offline storage.)
2. Tap the **Share** button (square with an arrow) → **Add to Home Screen** → **Add**.
3. Open **Sage Budget** from your Home Screen. It runs full-screen like a normal app and works offline.
4. Choose **Start with my real information**, or **Explore with sample data first**. You can remove sample data later in Settings → Sample data.

Suggested first steps with real data:

- Go to **More → Accounts**. In each account tap **Edit** and enter today's real balance as the *starting balance* with today's date. Set a *minimum cushion* for each account if you want one.
- Go to **Budget → Income**: add each job, PRN, contract, and so on, with the next payday.
- Go to **Budget → Bills**: add your bills and choose the account each one is paid from.
- Go to **Budget → Weekly**: set your weekly allowance (for example $1,000) and split it by category.
- Open **Budget → Paychecks** to see what each paycheck needs to cover.

## 3. Back up your data (important)

Your data lives in the app's private storage on this phone. Know the limitations:

- Deleting the Home Screen app, or *Settings → Safari → Clear History and Website Data*, **erases it**.
- iOS may clear storage for web apps that go unused for weeks. Installing to the Home Screen and opening the app regularly prevents this.
- Data does **not** sync between devices automatically.

**Reliable routine (weekly):** go to **Settings → Back up now**, then **Save to Files → iCloud Drive**. The app reminds you when a backup is due; you can change the interval.

- **Restore** or **move to a new phone:** install the app on the new phone, then go to **Settings → Restore backup** and pick the file.
- **Automatic snapshots:** before any risky action (restoring, importing, erasing, updating, removing sample data) the app saves a snapshot on the device. You can restore it from **Settings → Snapshots**. Snapshots are *not* a substitute for backups stored off the phone.
- **CSV:** in **Settings**, **Export CSV** gives you every transaction for a spreadsheet. **Import CSV** loads bank exports, lets you map the columns, and flags duplicates before importing.

## 4. Update the app without losing records

1. Upload the changed files to the same place (for example, replace them in your GitHub repository).
2. Open the app on your iPhone. Within a moment a banner appears: **"A new version is ready — Update."** You can also tap **Settings → Check for updates**.
3. Tap **Update**. The app saves a safety snapshot, then reloads with the new version.

Your records are never touched by updates. The app's code is cached separately from your data (IndexedDB), and data changes between versions only add fields; they never remove your data. When you publish a new version, change the `VERSION` string at the top of `sw.js` (for example `sage-budget-v1.0.1`) so phones detect it.

## 5. Notifications

Go to **Settings → Device notifications**. This needs iOS 16.4 or later and the app installed on the Home Screen. Because nothing runs on a server, alerts are checked **when you open the app**: overdue bills, upcoming bills and paydays, low balances, projected shortfalls, limits, and milestones. All alerts also appear on the Home dashboard. You can turn each type on or off.

---

## Feature map

| Area | Where |
|---|---|
| Dashboard with customizable cards (available money, accounts, weekly progress, next paycheck plus its plan, upcoming/overdue bills, month income/expenses/remaining, goals, debt, projected end-of-month balances, warnings) and Quick Add | **Home** (sliders icon to choose and reorder cards) |
| Interactive calendar: paydays, bills (paid, unpaid, overdue), transfers, savings, debt payments, running balances (total or any account), day details with actual or projected balances | **Calendar** |
| Paycheck planner: bills per paycheck, cushions, transfers to make, spending, savings and extra debt, overrides, shortfall warnings, one tap to record the moves | **Budget → Paychecks** |
| Weekly allowance split by category, rollover or reset, choice of week start day | **Budget → Weekly** |
| Monthly planner: budgeted, actual and projected; plan future months; copy the previous month | **Budget → Monthly** |
| Bills: recurring or one-time, autopay, partial payments, per-month edits, skip, archive, history | **Budget → Bills** |
| Income: unlimited sources, all schedules, expected vs received, per-paycheck edits | **Budget → Income** |
| Spreadsheet tracker: edit in place, sort, search, filter, duplicate, delete, CSV export | **Spending → Tracker** |
| Reports: category donut (tap to see transactions), trends, by account, budgeted vs actual, month-to-month, annual, top merchants | **Spending → Reports** |
| Categories: colors, order, subcategories, limits, archive, move past transactions to another category | **Spending → Categories** |
| Accounts: transfers, reconciliation, history with running balance, recurring transfers | **More → Accounts** |
| Savings goals and sinking funds: deposits and withdrawals, projected completion, needed contributions, protection against counting money twice | **More → Savings** |
| Debt: avalanche, snowball or custom order; extra-payment simulator; interest saved; debt-free date | **More → Debt** |
| What-if scenarios side by side (1/3/6/12 months) and an hourly pay calculator | **More → Forecast** |
| Backups, CSV import/export, snapshots, alerts, theme, colors | **More → Settings** |

## How the money math works (financial rules)

- All money is stored as **whole cents** (integers), so there are no rounding errors. Dates are calendar dates with no time zone, so daylight saving time can't shift them.
- **Spending** = expenses minus refunds. **Transfers, savings contributions, debt payments and balance adjustments are never spending or income.**
- A credit card is an account with a balance owed. Purchases on it count as spending once. Paying the card is a debt payment into it, so purchases are never double-counted.
- **Scheduled paychecks only affect projections.** They update real balances and actual income only once you tap **Received**.
- Paying a bill creates (or links) one transaction tagged to that specific due date. The bill then shows Paid, its Pay button disappears, and autopay recording runs only once. This is how duplicates are prevented.
- Changing one paycheck or bill occurrence (amount, date or skip) never changes the rest of the schedule.
- Monthly due dates keep their intended day: the 31st becomes Feb 28/29, then Mar 31. Leap-day annual bills fall on Feb 28 in non-leap years. Biweekly schedules count exact 14-day steps across months and years.
- What-if scenarios run on a temporary copy of your data and can never change it.

## Project layout & tests

```
index.html  manifest.webmanifest  sw.js  css/app.css  icons/
js/  money · dates · recurrence · model · ledger · planner · projection · debt · analytics · alerts · csv   ← financial engine (no UI)
     db · store                                                                                           ← IndexedDB persistence
     app · ui · charts · forms · views/*                                                                  ← interface
tests/engine.test.mjs   17 unit tests for the calculation engine:  npm test
tests/e2e.cjs           iPhone-viewport browser test (serve the folder on :8765, then node tests/e2e.cjs)
docs/ARCHITECTURE.md    architecture, stack, data model, screen layout, plan
```

No build step and no dependencies: the files you upload are the app.
