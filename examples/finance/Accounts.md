---
width: wide
---
# Accounts

```finance-accounts
```

## Your accounts

One row per account. **Export** is the file in `Bank exports` that holds its transactions: a CSV, an OFX or QFX file, or a Plaid transactions JSON. The balance comes from the file. Accounts with no export, like a home or a loan, use the **Balance** you write here. A card whose export lists purchases as positive amounts takes `flip` in a **Signs** column.

| Account | Export | Balance | Type | Institution |
| --- | --- | ---: | --- | --- |
| Everyday Checking | checking.csv |  | Checking | Harbor Credit Union |
| High Yield Savings | savings.csv |  | Savings | Harbor Credit Union |
| Freedom Card | credit-card.ofx |  | Credit card | Chase |
| Rewards Visa | rewards-card.json |  | Credit card | Capital One |
| Brokerage | brokerage.csv |  | Investment | Brightpath |
| Home |  | 486,000 | Property | Estimate |
| Mortgage |  | -361,240 | Loan | Harbor Home Loans |

Types: Checking, Savings, Credit card, Investment, Retirement, Property, Vehicle, Loan, Mortgage.
