---
width: wide
---
# Spending

```finance-spending
month: latest
```

```chart
type: bar
title: Spending and income by month
source: finance/cashflow
x: months.*.month
series:
  - title: Spending
    y: months.*.spending
  - title: Income
    y: months.*.income
format: currency
colors: [default, teal]
```
