# Finance plugin

It reads `Accounts.md`, `Categories.md` and `Budget.md` (the first table in each) and the exports `Accounts.md` names, in `Bank exports/` or by path. Every source is public: any component or chart may read it. `month` is `YYYY-MM`, or `latest` for the newest month in the exports. Amounts the components show are formatted text, like `$1,234`; the chart sources answer plain numbers.

- `finance/summary?month=`: `{ label, net, change, tone, assets, debts, income, incomeChange, before, spent, saved, rate, budgeted, budgetPercent, over, level, left, hasBudget, problems }`.
- `finance/accounts?detail=yes|no`: `{ net, count, problems, rows: [{ group, name, meta, from, total }] }`. A `group: true` row heads each kind (Cash, Credit cards, Investments, Property, Loans) with its total (empty for a kind with one account). detail=no answers only those.
- `finance/budget?month=&show=all|watch`: `{ label, spent, total, percent, level, left, over, near, watch, fine, others, rows: [{ name, spent, budget, percent, level, left }] }`. level is `ok`, `near` (90% or more) or `over`. show=watch answers only the near and over rows, and `fine` counts the rest.
- `finance/spending?month=`: `{ label, before, total, count, rows: [{ name, amount, share, percent, change, trend, uncategorized }] }`. trend is `up`, `down` or `flat` against the month before.
- `finance/transactions?month=&account=&category=&limit=`: `{ scope, count, shown, capped, inflow, outflow, rows: [{ date, iso, payee, category, account, amount, tone, chip }] }`. month may be `all`; account and category take a name or `all`; limit is up to 500 (the default). The component shows 50 and the rest behind Show more (`more: { key: rows, step: 50 }`).
- `finance/networth`: `{ months: [{ month, assets, debts, net }] }` for the last 12 months.
- `finance/cashflow`: `{ months: [{ month, income, spending, saved }] }` for the last 12 months.
- `finance/categories?month=`: `{ categories: [{ name, amount }] }`, biggest first, past seven as Other.

Spending and income count only Cash and Credit card accounts, and never the Transfer category. Income is the Income category. Refunds come off their category.

Components: `finance-summary` and `finance-spending` (key `month`), `finance-budget` (keys `month`, `show`), `finance-accounts` (key `detail`), and `finance-transactions` (keys `month`, `account`, `category`, `limit`). See `Money.md` for a dashboard.
