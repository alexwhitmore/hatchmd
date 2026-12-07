---
width: wide
---
# Accounts

```finance-accounts
```

## Your accounts

One row per account. **Export** is the file in `Bank exports` that holds its transactions: a CSV, an OFX or QFX file, or a Plaid transactions JSON. The balance comes from the file. Accounts with no export, like a home or a loan, use the **Balance** you write here. A card whose export lists purchases as positive amounts takes `flip` in a **Signs** column.

| Account | Type | Export | Balance | Institution |
| --- | --- | --- | ---: | --- |
| Everyday Checking | Checking | checking.csv |  | Harbor Credit Union |
| High Yield Savings | Savings | savings.csv |  | Harbor Credit Union |
| Freedom Card | Credit card | credit-card.ofx |  | Chase |
| Rewards Visa | Credit card | rewards-card.json |  | Capital One |
| Brokerage | Investment | brokerage.csv |  | Brightpath |
| Home | Property |  | 486,000 | Estimate |
| Mortgage | Loan |  | -361,240 | Harbor Home Loans |

Types: Checking, Savings, Credit card, Investment, Retirement, Property, Vehicle, Loan, Mortgage.
