# Sage Budget — Architecture & Plan

## 1. Application architecture

```
┌──────────────────────────── iPhone (Safari / Home-Screen PWA) ────────────────────────────┐
│  index.html  ──  app.js (router, bottom nav, sheets, toasts, update banner)              │
│        │                                                                                  │
│   Views (js/views/*.js)  Home · Calendar · Budget · Spending · Accounts · Savings ·      │
│                          Debt · Forecast · Settings   (render → HTML, actions → store)   │
│        │                                                                                  │
│   Financial engine (pure functions, no DOM — unit tested in Node)                        │
│     money.js       integer-cent math, parsing, formatting                                │
│     dates.js       timezone-safe YYYY-MM-DD date math (month lengths, leap years)        │
│     recurrence.js  weekly/biweekly/semimonthly/monthly/quarterly/annual/custom/irregular │
│     ledger.js      balances, occurrence status (paid/partial/overdue), weekly budget,     │
│                    monthly actuals, goal allocations, debt balances                      │
│     projection.js  day-by-day projected balances + what-if scenario application          │
│     planner.js     paycheck-based allocation planner                                      │
│     debt.js        snowball / avalanche / custom payoff simulation                        │
│     analytics.js   spending reports       alerts.js  alert engine     csv.js  CSV I/O    │
│        │                                                                                  │
│   store.js  — in-memory state, write-through persistence, change notifications          │
│   db.js     — IndexedDB (one object store per collection + snapshots + key/value)        │
│   sw.js     — service worker: offline app shell, versioned cache, safe updates           │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

All data stays on the device. No server, no bank credentials, no third-party services.

## 2. Technology stack

| Concern | Choice | Why |
|---|---|---|
| Language | Modern JavaScript (ES modules) | Runs natively on iOS Safari 16.4+; **no build step** so it can be hosted anywhere as static files |
| UI | Hand-written views + CSS variables | Small, fast, no framework lock-in, easy to update |
| Charts | Custom SVG (donut, bars, lines, progress) | Interactive, crisp, works offline, no libraries |
| Storage | IndexedDB (+ `navigator.storage.persist()`) | Durable, large capacity, survives restarts |
| Offline | Service worker cache | Works with no connection |
| Money | Integer cents everywhere | No floating-point rounding errors |
| Tests | `node --test` (engine) + Playwright (iPhone viewport) | Accuracy + real-browser checks |
| Hosting | Any static host (GitHub Pages, Netlify, Cloudflare Pages) | Free, HTTPS (required for PWA) |

## 3. Feature list

See README.md → "Feature map". Every requested section (1–19) is implemented.

## 4. Data model (all amounts are integer cents, all dates `YYYY-MM-DD`)

| Collection | Key fields |
|---|---|
| `accounts` | id, name, type (checking/bills/spending/savings/emergency/credit/cash), openingBalance, openingDate, minCushion, includeInAvailable, color, archived, order |
| `transactions` | id, date, type (expense/income/refund/transfer/savings/debtPayment/adjustment), amount (>0; adjustment signed), accountId, toAccountId, categoryId, subcategoryId, merchant, notes, goalId, debtId, link {kind, id, occ}, importKey |
| `incomes` | id, name, kind (job/overtime/prn/contract/bonus/other), amount, spec (schedule), accountId, variable, archived |
| `bills` | id, name, amount, spec, accountId, categoryId, autopay, notes, debtId, archived, autoFrom |
| `transfers` | recurring transfers: id, name, amount, spec, fromAccountId, toAccountId |
| `overrides` | per-occurrence edits: id `kind:sourceId:occ`, amount, date, skip, note, autoDone |
| `categories` | id, name, color, order, parentId (subcategories), monthlyLimit, excludeWeekly, archived |
| `goals` / `goalEntries` | goal: target, deadline, contribution + spec, accountId, fundingAccountId, allowShared · entries: signed amounts, optional txId |
| `debts` | name, kind, startingBalance, balance + balanceDate, apr, minPayment, spec (due date), accountId, linkedAccountId, extraPayment, order |
| `paycheckPlans` | id = pay date, overrides per allocation line, recorded txIds |
| `monthPlans` | id = `YYYY-MM`, budget lines (section, name, planned, categoryId) |
| `scenarios` | name, list of changes (hypothetical only) |
| `kv:settings` | theme, week start, weekly budget lines, rollover, dashboard cards, alert prefs, colors, planner method… |

**Schedule spec:** `{freq, anchor, interval, days[], dates[], start, end, weekendAdjust}`.
Each occurrence is identified by its *nominal* date (`occ`). A transaction that pays a bill/receives a
paycheck carries `link {kind, id, occ}` — that is how status is derived and how duplicates are prevented.

**Balance rule:** balance = openingBalance + effects of transactions dated on/after openingDate.
- expense: −account · refund/income: +account · transfer/savings/debtPayment: −from, +to (if any)
- adjustment: ± account (reconciliation). Only expense/refund count as spending; only income counts as income.
- A credit card is an account with a negative balance; purchases are expenses, paying it is a
  debtPayment/transfer into it, so purchases are never double-counted.

## 5. Screen layout (iPhone)

Bottom bar: **Home · Calendar · Budget · Spending · More** with a floating **+** (Quick Add).
More → Accounts, Savings, Debt, Forecast, Settings. Budget has tabs: Paychecks · Weekly · Monthly · Bills · Income.
Spending has tabs: Tracker (spreadsheet) · Reports · Categories. Forms open as bottom sheets.

## 6. Implementation plan (stages)

1. Engine: money, dates, recurrence, ledger (+ unit tests)
2. Projection, paycheck planner, debt payoff, analytics, alerts, CSV (+ unit tests)
3. Storage: IndexedDB, store, migrations, backups/snapshots
4. UI shell: theme, navigation, sheets, quick add
5. Views: Home, Calendar, Budget (paychecks/weekly/monthly/bills/income), Spending, Accounts, Savings, Debt, Forecast, Settings
6. PWA: manifest, icons, service worker, update flow, notifications
7. Browser tests on an iPhone viewport: persistence, offline, editing, backups
