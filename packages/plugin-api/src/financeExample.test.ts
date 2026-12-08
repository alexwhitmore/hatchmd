// examples/finance: the plugin read against its own sample exports, the way the app runs it.
// Keeps the numbers the dashboard shows adding up, and its five components valid, as the plugin changes.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readComponent } from '@hatch/blocks'

const VAULT = join(import.meta.dirname, '../../../examples/finance')
const PLUGIN = join(VAULT, '.hatch/plugins/finance/main.js')

type Read = (params: Record<string, string>) => Promise<Record<string, unknown>>

async function start(files: Record<string, string> = {}) {
  const text = (p: string) => files[p] ?? readFileSync(join(VAULT, p), 'utf8')
  const has = (p: string) => p in files || existsSync(join(VAULT, p))
  const sources: Record<string, Read> = {}
  const components: Record<string, string> = {}
  const ctx = {
    subscriptions: [] as unknown[],
    vault: {
      findPath: async (p: string) => (has(p) ? p : null),
      read: async (p: string) => text(p),
      readBinary: async (p: string) => new TextEncoder().encode(text(p)),
      on: () => ({ dispose() {} }),
    },
    data: { addSource: (s: { name: string; read: Read }) => ((sources[s.name] = s.read), { dispose() {} }), refresh() {} },
    site: { addComponent: (c: { name: string; source: string }) => ((components[c.name] = c.source), { dispose() {} }) },
  }
  // A fresh copy each time: the plugin keeps its parsed ledger in the module
  const mod = await import(`${PLUGIN}?t=${Math.random()}`)
  mod.default.activate(ctx)
  return { sources, components }
}

const acct = (rows: string) => `| Account | Type | Export | Signs |\n| --- | --- | --- | --- |\n${rows}`
const dollars = (s: unknown) =>
  Number(
    String(s)
      .replace(/[^\d.−-]/g, '')
      .replace('−', '-'),
  )

describe('finance example', () => {
  it('reads every kind of export into accounts that add up to net worth', async () => {
    const { sources } = await start()
    const a = await sources.accounts!({})
    const rows = a.rows as { group: boolean; name: string; total: string; from: string }[]
    const accounts = rows.filter((r) => !r.group)
    expect(accounts.map((r) => r.name)).toEqual(['Everyday Checking', 'High Yield Savings', 'Freedom Card', 'Rewards Visa', 'Brokerage', 'Home', 'Mortgage'])
    expect(accounts.map((r) => r.from)).toEqual(['CSV export', 'CSV export', 'OFX export', 'Plaid', 'CSV export', 'Kept by hand', 'Kept by hand'])
    // Cards are owed: OFX's ledger balance and Plaid's positive "current" both come out negative
    expect(dollars(accounts[2]!.total)).toBeLessThan(0)
    expect(dollars(accounts[3]!.total)).toBeLessThan(0)
    const sum = accounts.reduce((s, r) => s + dollars(r.total), 0)
    // Whole dollars, added up as they show: the rows on screen sum to each total exactly
    expect(dollars(a.net)).toBe(sum)
    const cards = rows.find((r) => r.name === 'Credit cards')!
    expect(dollars(cards.total)).toBe(dollars(accounts[2]!.total) + dollars(accounts[3]!.total))
    expect(accounts[2]!.total.startsWith('−')).toBe(true)
    expect((await sources.accounts!({ detail: 'no' })).rows).toHaveLength(5)
    expect(a.problems).toBe('')
  })

  it('counts spending without transfers between your own accounts', async () => {
    const { sources } = await start()
    const s = await sources.summary!({ month: 'latest' })
    expect(s.label).toMatch(/2026/)
    const cats = (await sources.categories!({ month: 'latest' })).categories as { name: string; amount: number }[]
    expect(cats.map((c) => c.name)).not.toContain('Transfer')
    expect(cats.map((c) => c.name)).not.toContain('Income')
    // The summary's spending is every category's, the card payments not counted twice
    expect(dollars(s.spent)).toBeCloseTo(
      cats.reduce((t, c) => t + c.amount, 0),
      -1,
    )
    const flow = (await sources.cashflow!({})).months as { income: number; spending: number }[]
    expect(flow).toHaveLength(12)
    expect(flow.at(-1)!.spending).toBe(Math.round(dollars(s.spent)))
    const worth = (await sources.networth!({})).months as { net: number }[]
    expect(worth.at(-1)!.net).toBe(Math.round(dollars(s.net)))
  })

  it('filters transactions and leaves out empty months', async () => {
    const { sources } = await start()
    const t = await sources.transactions!({ month: '2026-11', account: 'Rewards Visa', category: 'all', limit: '10' })
    const rows = t.rows as { account: string; amount: string }[]
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.account === 'Rewards Visa')).toBe(true)
    expect((await sources.transactions!({ month: 'all', account: 'all', category: 'Uncategorized', limit: '25' })).count).toBe(0)
  })

  it('follows the budget table, rules and a missing export', async () => {
    const { sources } = await start({
      'Budget.md': '| Category | Monthly |\n| --- | --- |\n| Groceries | 10 |\n',
      'Categories.md': '| Payee has | Category |\n| --- | --- |\n| trader joes | Treats |\n| whole foods | Groceries |\n',
      'Accounts.md': '| Account | Type | Export |\n| --- | --- | --- |\n| Card | Credit card | credit-card.ofx |\n| Old | Checking | gone.csv |\n',
    })
    const b = await sources.budget!({ month: '2026-11' })
    expect((b.rows as { name: string; level: string }[])[0]).toMatchObject({ name: 'Groceries', level: 'over' })
    expect(String(b.others)).toContain('Treats')
    expect((await sources.summary!({})).problems).toBe('Old: no file named gone.csv')
  })

  it('reads the CSV, OFX and Plaid files real banks send', async () => {
    const { sources } = await start({
      'Accounts.md': acct(
        '| Euro | Checking | eu.csv | |\n| Typed | Checking | typed.csv | |\n| Amex | Credit card | amex.csv | flip |\n| Plaid | Credit card | p.json#2 | |\n| Ofx | Checking | a.ofx | |\n| Newest | Checking | newest.csv | |\n',
      ),
      'Categories.md': '',
      // A few lines about the account first, semicolons, day-first dates and comma decimals
      'eu.csv': 'Account;DE00 1234\nExported;today\nBooking date;Narrative;Amount;Balance\n25/03/2026;SQ *BLUE BOTTLE;-1.234,56;100,00\n03/04/2026;Salary;2.000,00;2.100,00\n',
      // "Transaction Date" must not be taken for the payee, and a Type column gives the sign
      'typed.csv': 'Transaction Date,Description,Type,Amount\n2026-04-02,"Coffee, large",Debit,5.00\n2026-04-03,Refund,Credit,2.00\nbad,row,Debit,x\n',
      'amex.csv': 'Date,Description,Amount\n04/05/2026,Dinner,80.00\n',
      'p.json': JSON.stringify({
        accounts: [
          { account_id: 'a', mask: '1', type: 'depository', balances: { current: 5 } },
          { account_id: 'b', mask: '2', type: 'credit', balances: { current: 40 } },
        ],
        added: [
          { transaction_id: 't1', account_id: 'b', date: '2026-04-01', amount: 10, name: 'Old' },
          { transaction_id: 't2', account_id: 'b', date: '2026-04-01', amount: 9, name: 'Gone' },
          { transaction_id: 't3', account_id: 'a', date: '2026-04-01', amount: 1, name: 'Other' },
        ],
        modified: [{ transaction_id: 't1', account_id: 'b', date: '2026-04-01', amount: 12, name: 'New' }],
        removed: [{ transaction_id: 't2' }],
      }),
      'a.ofx': '<OFX><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>20260401<TRNAMT>-5,25<NAME>Ann &lt;Co&gt; &amp; Sons</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>10.00</LEDGERBAL></STMTRS></OFX>',
      // Newest first, three rows on the last day: the balance is the day's last row, at the top
      'newest.csv': 'Date,Description,Amount,Balance\n04/30/2026,C,-1,97\n04/30/2026,B,-1,98\n04/30/2026,A,-1,99\n',
    })
    const tx = async (account: string) => (await sources.transactions!({ month: 'all', account, category: 'all', limit: '100' })).rows as { payee: string; amount: string; iso: string }[]
    expect((await tx('Euro')).map((r) => [r.iso, r.payee, r.amount])).toEqual([
      ['2026-04-03', 'Salary', '+$2,000.00'],
      ['2026-03-25', 'Blue Bottle', '−$1,234.56'],
    ])
    expect((await tx('Typed')).map((r) => [r.payee, r.amount])).toEqual([
      ['Refund', '+$2.00'],
      ['Coffee, large', '−$5.00'],
    ])
    expect((await tx('Amex'))[0]!.amount).toBe('−$80.00')
    expect((await tx('Plaid')).map((r) => [r.payee, r.amount])).toEqual([['New', '−$12.00']])
    expect((await tx('Ofx'))[0]).toMatchObject({ payee: 'Ann <Co> & Sons', amount: '−$5.25' })
    const accounts = (await sources.accounts!({})).rows as { name: string; total: string }[]
    expect(accounts.find((r) => r.name === 'Plaid')!.total).toBe('−$40')
    expect(accounts.find((r) => r.name === 'Newest')!.total).toBe('$97')
    const s = await sources.summary!({})
    expect(s.problems).toContain('Typed: 1 row of typed.csv had no date or amount')
    expect(s.problems).toContain('Typed: typed.csv has no balance')
  })

  it('ships components Hatch accepts', async () => {
    const { components } = await start()
    expect(Object.keys(components)).toHaveLength(5)
    for (const [name, source] of Object.entries(components)) expect(readComponent(`.hatch/components/${name}.yaml`, source).error, name).toBeNull()
  })
})
