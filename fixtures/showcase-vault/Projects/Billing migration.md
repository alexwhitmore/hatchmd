---
status: planned
priority: medium
owner: Maya Chen
due: 2027-01-15
tags: [infra]
---
# Billing migration

Move subscriptions to the new billing provider before annual renewals start in February.

## Steps

1. Export plans and prices
2. Dual-write for two weeks
3. Switch reads, then turn off the old webhooks
