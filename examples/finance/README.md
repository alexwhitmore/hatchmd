# Finance: your money, from your bank's own exports

A Hatch vault that turns the files your bank lets you download into a dashboard: accounts and net worth, spending by category, a monthly budget and every transaction. It's one plugin, `.hatch/plugins/finance`, and a few notes. No server, no build step, and no bank login: the exports stay in this folder on your computer.

## Try it

1. Open this folder as a vault in Hatch.
2. In Settings, Plugins, turn on Finance. It asks to read the vault and nothing else.
3. Open `Money.md`. It starts on a year of made-up exports for one household, in `Bank exports`.

| Note | What it shows |
| --- | --- |
| Money | Net worth, the month's income, spending and savings, net worth over a year, totals by kind of account, and the budget categories that need a look |
| Spending | Where the month went by category, against the month before, and spending against income for a year |
| Budget | Each category's budget for the month, and the amounts as a table you edit |
| Transactions | Every transaction of the month, and the ones no rule put in a category |
| Accounts | Balances grouped into cash, cards, investments, property and loans, and the table that says which export is which |

## Use your own

1. Download your accounts' transactions from your bank's website. Most offer CSV, and many offer OFX or QFX (sometimes called Quicken or Money). Put the files in `Bank exports`.
2. In `Accounts.md`, add a row for each account with the file's name under **Export**. Accounts with no export, like a home or a loan, take a **Balance** you write.
3. In `Categories.md`, add rules: a payee that contains these words goes in that category. Anything left over shows under Uncategorized in `Transactions.md`.
4. In `Budget.md`, set each category's monthly amount.

Each time you download a newer export, replace the old file. The dashboard follows within a minute. Every component but the accounts takes `month: 2026-11` to show another month. `finance-transactions` also takes `account` and `category` (it shows 50 and the rest behind Show more), `finance-budget` takes `show: watch` for only the categories that need a look, and `finance-accounts` takes `detail: no` for a total per kind.

What it reads:

- **CSV**: the header row and the columns are found by name, with commas, semicolons or tabs between them. It needs a date and an amount (or debit and credit columns, or an amount and a type that says debit or credit), and uses a description, a balance and a category when there are some. Day-first dates (25/03/2026) and comma decimals (1.234,56) work. Rows it can't read are counted under the dashboard, never skipped quietly.
- **OFX and QFX**: the transactions and the ledger balance, as banks send them.
- **Plaid**: if you already pull your accounts with Plaid, save its `/transactions/sync` or `/transactions/get` answer as JSON. Its categories are used when no rule matches. For a file with several accounts, write `file.json#1234` with the account's last four digits.

Transfers between your own accounts (card payments, moving money to savings) go in the **Transfer** category, so they never count as spending or income. Investment, property and loan accounts count toward net worth only.

## How it's built

`main.js` is about 550 lines of plain JavaScript that read the files and add up the numbers, plus about 400 lines for the five components it draws (`finance-summary`, `finance-accounts`, `finance-budget`, `finance-spending`, `finance-transactions`). The charts are Hatch's own `chart` blocks reading the plugin's public sources. The notes are plain Markdown, so you can move the blocks around, add your own, or ask an agent to build a page from them. `AGENTS.md` beside the plugin lists what each source answers, and [plugins](../../docs/plugins.md#data-sources) shows how to write your own.

If you sync this vault, the exports sync with it. Keep it on this computer only if that matters to you.
