import { F, inFolder } from './shared.ts'

const spend = (day: string, category: string, amount: number, account = 'Card') => `---
date: {{month}}-${day}
category: "[[${category}]]"
amount: ${amount}
account: ${account}
---
`

const category = (planned: number, about: string) => `---
planned: ${planned}
---
${about}

## This month

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("amount")
properties:
  note.date:
    displayName: Date
  note.amount:
    displayName: Amount
views:
  - type: table
    name: Spent
    order:
      - file.name
      - amount
      - date
    sort:
      - property: date
        direction: DESC
    summaries:
      amount: Sum
${F}
`

// Budget: what each category gets this month, every expense as a small note, and what's left
export const BUDGET: Record<string, string> = {
  'Start here.md': `# Budget

Decide where the month's money goes before it arrives, write down what you spend, and see what's left in each category.

${F}steps
step: Set the plan
Open [[Monthly plan.base|the monthly plan]] and set what each category gets in a month. Add or remove categories to suit you.

step: Write down what you spend
Press New in [[Spending log.base|the spending log]] for each purchase and pick its category. Card statements work too, once a week.

step: Check in on Sunday
Look at what's left below. If a category runs low, lower another one's plan to match now, not at the end of the month.
${F}

## This month

![[Monthly plan.base#This month]]

## Where it's going

![[Spending log.base#By category]]
`,
  'Categories/Rent.md': category(1450, 'Rent, paid on the first.'),
  'Categories/Groceries.md': category(500, 'Food and household things from the supermarket and the market.'),
  'Categories/Eating out.md': category(200, 'Restaurants, takeaway and coffee.'),
  'Categories/Transport.md': category(150, 'The monthly pass, the odd taxi.'),
  'Categories/Bills.md': category(220, 'Phone, internet, electricity and water.'),
  'Categories/Fun.md': category(180, 'Films, gigs, hobbies.'),
  'Categories/Gifts.md': category(300, 'Birthdays and holidays. Higher in December.'),
  'Categories/Savings.md': category(1000, 'Moved to savings on payday, before anything else.'),
  'Spending/Monthly rent.md': spend('01', 'Rent', 1450, 'Bank transfer'),
  'Spending/Savings transfer.md': spend('01', 'Savings', 1000, 'Bank transfer'),
  'Spending/Train pass.md': spend('01', 'Transport', 120),
  'Spending/Weekly shop.md': spend('02', 'Groceries', 86.4),
  'Spending/Phone bill.md': spend('03', 'Bills', 35),
  'Spending/Electricity.md': spend('03', 'Bills', 74.2, 'Bank transfer'),
  'Spending/Pizza with Sam.md': spend('04', 'Eating out', 32.5),
  'Spending/Cinema.md': spend('05', 'Fun', 24),
  'Spending/Market veg.md': spend('05', 'Groceries', 18.75, 'Cash'),
  'Spending/Present for Mum.md': spend('06', 'Gifts', 65),
  'Spending/Big shop.md': `${spend('07', 'Groceries', 112.3)}
Stocked up on cleaning things too.
`,
  'Spending/Coffee and cake.md': spend('07', 'Eating out', 9.8),
  'Monthly plan.base': `${inFolder('Categories')}formulas:
  spent: file.backlinks.map(value.asFile()).filter(value.properties.amount && value.properties.date && date(value.properties.date).format("YYYY-MM") == today().format("YYYY-MM")).map(value.properties.amount).reduce(acc + value, 0).round(2)
  left: (planned - formula.spent).round(2)
properties:
  note.planned:
    displayName: Planned
  formula.spent:
    displayName: Spent this month
  formula.left:
    displayName: Left
views:
  - type: table
    name: This month
    order:
      - file.name
      - planned
      - formula.spent
      - formula.left
    sort:
      - property: planned
        direction: DESC
    summaries:
      planned: Sum
      formula.spent: Sum
      formula.left: Sum
  - type: chart
    name: Left to spend
    chart: hbar
    x: file.basename
    y: formula.left
    aggregate: sum
    title: Left to spend this month
`,
  'Spending log.base': `${inFolder('Spending')}properties:
  note.date:
    displayName: Date
  note.category:
    displayName: Category
  note.amount:
    displayName: Amount
  note.account:
    displayName: Paid with
views:
  - type: table
    name: Log
    template: "{{template:Expense.md}}"
    order:
      - file.name
      - amount
      - category
      - date
      - account
    sort:
      - property: date
        direction: DESC
    summaries:
      amount: Sum
  - type: table
    name: Biggest first
    template: "{{template:Expense.md}}"
    order:
      - file.name
      - amount
      - category
      - date
    sort:
      - property: amount
        direction: DESC
  - type: chart
    name: By category
    chart: hbar
    x: category
    y: amount
    aggregate: sum
    title: Spent by category
`,
  '@templates/Expense.md': `---
date: {{date}}
category: ""
amount:
account: Card
---
`,
}
