// Finance: your accounts, net worth, spending, budget and transactions, from your bank's own exports.
//
// A complete Hatch community plugin, written to be read and copied. It reads files in the vault,
// so nothing leaves your computer and no bank login is ever asked for:
//   Accounts.md      which export belongs to which account, and balances you keep by hand
//   Categories.md    rules that put a payee in a category
//   Budget.md        how much each category gets a month
//   Bank exports/    CSV and OFX (QFX) files from your bank, or a Plaid transactions JSON
//
// It uses the data hooks: ctx.data.addSource answers JSON that the five components below and
// Hatch's own charts show. Plain ES module, no build step, no imports. AGENTS.md beside it has
// what each source answers.

const KINDS = ['Cash', 'Credit card', 'Investment', 'Property', 'Loan']
/** Account types people write, and the group each goes in */
const TYPE_KIND = { checking: 'Cash', savings: 'Cash', cash: 'Cash', credit: 'Credit card', 'credit card': 'Credit card', card: 'Credit card', investment: 'Investment', brokerage: 'Investment', retirement: 'Investment', property: 'Property', home: 'Property', vehicle: 'Property', loan: 'Loan', mortgage: 'Loan' }
/** Groups whose money comes and goes as spending and income. Investments, property and loans only count toward net worth */
const SPENDS = new Set(['Cash', 'Credit card'])
/** Plaid's personal finance categories, in the words of Categories.md */
const PLAID = { FOOD_AND_DRINK: 'Dining out', GENERAL_MERCHANDISE: 'Shopping', TRAVEL: 'Travel', TRANSPORTATION: 'Transport', ENTERTAINMENT: 'Entertainment', RENT_AND_UTILITIES: 'Utilities', MEDICAL: 'Health', PERSONAL_CARE: 'Health', INCOME: 'Income', TRANSFER_IN: 'Transfer', TRANSFER_OUT: 'Transfer', LOAN_PAYMENTS: 'Transfer', BANK_FEES: 'Fees', GENERAL_SERVICES: 'Services', HOME_IMPROVEMENT: 'Home' }
const MONTH = /^\d{4}-\d{2}$/
const MAX_ROWS = 500

// -- Reading what's in the vault ---------------------------------------------------------

/** The first Markdown table in a note, as objects keyed by lowercase header. A Total row (Hatch adds one up as you type) isn't a row */
function readTable(md) {
  const lines = md.split('\n').map((l) => l.trim())
  const start = lines.findIndex((l, i) => l.startsWith('|') && /^\|?\s*:?-{2,}/.test(lines[i + 1] ?? ''))
  if (start < 0) return []
  const cells = (l) => l.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim().replace(/\\\|/g, '|'))
  const head = cells(lines[start]).map((h) => h.toLowerCase())
  const rows = []
  for (const l of lines.slice(start + 2)) {
    if (!l.startsWith('|')) break
    const c = cells(l)
    if (/^(\*\*|__)?\s*totals?\s*:?\s*(\*\*|__)?$/i.test(c[0] ?? '')) continue
    rows.push(Object.fromEntries(head.map((h, i) => [h, c[i] ?? ''])))
  }
  return rows
}

/** "1,234.56", "-$80", "−80", "(80.00)", "80.00-", "80.00 DR" and European "1.234,56" as numbers */
function amount(s) {
  let t = String(s ?? '')
    .trim()
    .replace(/−/g, '-')
  if (!t) return NaN
  const neg = /^\(.*\)$/.test(t) || /-$/.test(t) || /\bDR$/i.test(t) || /^-/.test(t.replace(/^[^\d(-]+/, ''))
  t = t.replace(/[^\d.,]/g, '')
  // A comma before the last two digits, after any dots, is the decimal point: 1.234,56 and -5,25
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.')
  else t = t.replace(/,/g, '')
  return t && Number.isFinite(Number(t)) ? (neg ? -1 : 1) * Number(t) : NaN
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const iso = (y, m, d) => {
  const year = y.length === 2 ? `20${y}` : y
  return +m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 && year.length === 4 ? `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : ''
}
/**
 * A date as YYYY-MM-DD: 2026-11-03, 2026/11/03, OFX's 20261103120000, 11/03/2026, 03.11.2026 and
 * "Nov 3, 2026". `dayFirst` reads 03/11/2026 as the 3rd of November (a file is day first when any
 * of its dates starts past 12)
 */
function day(s, dayFirst = false) {
  const t = String(s ?? '').trim()
  let m = /^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})/.exec(t)
  if (m) return iso(m[1], m[2], m[3])
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t)
  if (m) return dayFirst || /\./.test(t) ? iso(m[3], m[2], m[1]) : iso(m[3], m[1], m[2])
  m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/.exec(t) ?? /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/.exec(t)
  if (m) {
    const [mon, d] = /\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]]
    const n = MONTHS.indexOf(mon.toLowerCase()) + 1
    return n ? iso(m[3], String(n), d) : ''
  }
  return ''
}

/** Lines of a CSV split into fields, with quotes (a quoted field may hold the separator, quotes or a line break) */
function csvRows(text, sep) {
  const rows = []
  let row = []
  let cur = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') (cur += '"'), i++
      else if (ch === '"') q = false
      else cur += ch
    } else if (ch === '"') q = true
    else if (ch === sep) row.push(cur.trim()), (cur = '')
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cur.trim())
      if (row.some(Boolean)) rows.push(row)
      row = []
      cur = ''
    } else cur += ch
  }
  row.push(cur.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}

/** Column names banks use, best first. A name matches the whole header, or one of its words */
const COLUMNS = {
  date: ['date', 'posted date', 'posting date', 'transaction date', 'trans. date', 'booking date', 'value date', 'posted'],
  payee: ['description', 'payee', 'merchant', 'name', 'details', 'narrative', 'memo', 'action', 'reference'],
  amount: ['amount', 'value', 'transaction amount'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'money out', 'paid out'],
  credit: ['credit', 'deposit', 'deposits', 'money in', 'paid in'],
  balance: ['balance', 'running balance', 'ledger balance'],
  category: ['category'],
  kind: ['type', 'transaction type', 'debit/credit', 'dr/cr', 'cr/dr'],
}

/** A bank's CSV: finds the header row, the separator and the columns by name, and how the file writes dates and signs */
function parseCsv(text, flip = false) {
  text = text.replace(/^﻿/, '')
  // Some banks put a few lines about the account above the header: the header is the first line naming a date
  const lines = text.split(/\r?\n/)
  const top = Math.max(0, lines.findIndex((l, i) => i < 15 && /date|posted/i.test(l)))
  const header = lines[top] ?? ''
  const sep = [',', ';', '\t', '|'].map((c) => [c, header.split(c).length]).sort((a, b) => b[1] - a[1])[0][0]
  const rows = csvRows(lines.slice(top).join('\n'), sep)
  const head = (rows[0] ?? []).map((h) => h.toLowerCase().replace(/\s+/g, ' ').trim())
  const used = new Set()
  const col = (names, not = []) => {
    const ok = (i) => !used.has(i) && !not.some((n) => head[i].includes(n))
    for (const n of names) {
      const i = head.findIndex((h, j) => h === n && ok(j))
      if (i >= 0) return used.add(i), i
    }
    for (const n of names) {
      const i = head.findIndex((h, j) => ok(j) && new RegExp(`(^|[^a-z])${n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}([^a-z]|$)`).test(h))
      if (i >= 0) return used.add(i), i
    }
    return -1
  }
  const at = { date: col(COLUMNS.date), balance: col(COLUMNS.balance), amount: col(COLUMNS.amount), debit: col(COLUMNS.debit, ['card']), credit: col(COLUMNS.credit, ['card']), category: col(COLUMNS.category), kind: col(COLUMNS.kind) }
  at.payee = col(COLUMNS.payee, ['date', 'account'])
  if (at.date < 0 || (at.amount < 0 && at.debit < 0 && at.credit < 0)) throw new Error('needs Date and Amount columns (or Debit and Credit)')
  const body = rows.slice(1)
  const dayFirst = body.some((f) => /^(1[3-9]|2\d|3[01])[/.-]\d{1,2}[/.-]\d{2,4}$/.test(f[at.date] ?? ''))
  const txns = []
  let skipped = 0
  for (const f of body) {
    const date = day(f[at.date], dayFirst)
    let amt = at.amount >= 0 ? amount(f[at.amount]) : (amount(f[at.credit]) || 0) - (amount(f[at.debit]) || 0)
    // An amount without a sign, and a column that says which way it went
    const kind = at.kind >= 0 ? String(f[at.kind] ?? '').toLowerCase() : ''
    if (amt > 0 && /^(debit|dr|withdrawal|payment|purchase|sale|d)$/.test(kind)) amt = -amt
    if (!date || !Number.isFinite(amt)) {
      skipped++
      continue
    }
    txns.push({ date, payee: tidy(f[at.payee] ?? ''), amount: flip ? -amt : amt, balance: at.balance >= 0 ? amount(f[at.balance]) : NaN, category: at.category >= 0 ? f[at.category] : '' })
  }
  return { txns, balance: NaN, skipped, hasBalance: at.balance >= 0 }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const unescape = (s) => s.replace(/&(#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCharCode(Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m)))

/** OFX and QFX, both the old SGML kind (tags left open) and XML. A file with several accounts gives the first */
function parseOfx(text) {
  const tag = (block, name) => new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block)?.[1]?.trim() ?? ''
  const statements = text.split(/<\/(?:CC)?STMTRS>/i)
  const first = statements[0]
  const txns = [...first.matchAll(/<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi)].map(([, b]) => ({
    date: day(tag(b, 'DTPOSTED')),
    payee: tidy(unescape(tag(b, 'NAME') || tag(b, 'MEMO'))),
    amount: amount(tag(b, 'TRNAMT')),
    balance: NaN,
    category: '',
  }))
  const ok = txns.filter((t) => t.date && Number.isFinite(t.amount))
  const ledger = /<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|$)/i.exec(first)?.[1] ?? ''
  return { txns: ok, balance: amount(tag(ledger, 'BALAMT')), skipped: txns.length - ok.length, others: statements.filter((x) => /<STMTTRN>|<LEDGERBAL>/i.test(x)).length - 1, currency: /<CURDEF>([A-Z]{3})/i.exec(first)?.[1]?.toUpperCase() }
}

/**
 * Plaid's /transactions/get or /transactions/sync answer, saved as JSON. Plaid writes money out as
 * positive. A sync's modified transactions replace the added ones and removed ones go. `mask` picks
 * one of several accounts (its last four digits), else the first
 */
function parsePlaid(text, mask) {
  const j = JSON.parse(text)
  const accounts = j.accounts ?? []
  const acct = accounts.find((a) => mask && a.mask === mask) ?? accounts[0]
  const byId = new Map()
  for (const t of [...(j.transactions ?? []), ...(j.added ?? []), ...(j.modified ?? [])]) byId.set(t.transaction_id ?? byId.size, t)
  for (const r of j.removed ?? []) byId.delete(r.transaction_id ?? r)
  const txns = [...byId.values()]
    .filter((t) => !t.pending && (!acct || !t.account_id || t.account_id === acct.account_id))
    .map((t) => ({ date: day(t.date), payee: tidy(t.merchant_name || t.name || ''), amount: -Number(t.amount), balance: NaN, category: PLAID[t.personal_finance_category?.primary] ?? '' }))
    .filter((t) => t.date && Number.isFinite(t.amount))
  const cur = Number(acct?.balances?.current)
  // Plaid gives what's owed on a card or loan as positive
  return { txns, balance: Number.isFinite(cur) ? (acct.type === 'credit' || acct.type === 'loan' ? -cur : cur) : NaN, skipped: 0, currency: acct?.balances?.iso_currency_code }
}

/** "TRADER JOES #552" as "Trader Joes", "AMAZON MKTPL*2K4LP" as "Amazon Mktpl" */
function tidy(s) {
  // Payment processors write their name first: "SQ *BLUE BOTTLE" is Blue Bottle, "PAYPAL *SPOTIFY" is Spotify
  s = s.replace(/^(PAYPAL|SQ|TST|SP|PY|GOOGLE|APPLE\.COM\/BILL|PP)\s*\*\s*/i, '')
  const t = s
    .replace(/[*#].*$/, '')
    .replace(/\b(PPD|ACH|POS|DEBIT|PURCHASE|STORE)\b/gi, '')
    .replace(/\s\d{3,}\b.*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (t !== t.toUpperCase()) return t || s.trim()
  return (t || s.trim())
    .toLowerCase()
    .replace(/(^|[\s/&-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(Usa|Rei|Amc|Cvs|Irs|Atm)\b/g, (w) => w.toUpperCase())
}

// -- Money in words ----------------------------------------------------------------------

let currency = 'USD'
const fmt = (digits) => new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits })
/** Negative amounts with a real minus sign, the way the rest of the dashboard writes them */
const minus = (s) => s.replace('-', '−')
const money = (n) => minus(fmt(2).format(n))
const whole = (n) => minus(fmt(0).format(Math.round(n)))
/** What's left of a budget, from the rounded figures people see, so $5,270 and $5,242 leave $28 */
const left = (budget, used) => (Math.round(used) > Math.round(budget) ? `${whole(Math.round(used) - Math.round(budget))} over` : Math.round(used) === Math.round(budget) ? 'On budget' : `${whole(Math.round(budget) - Math.round(used))} left`)
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${whole(Math.abs(n))}`
const monthName = (ym, style = 'long') => new Date(`${ym}-15T12:00:00`).toLocaleDateString(undefined, style === 'long' ? { month: 'long', year: 'numeric' } : { month: 'short' })
const shortDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const prevMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0)

// -- The ledger: every account and transaction, read once per change ----------------------

/** Whether a file lists its newest transaction first: by its dates, or within one day by how its balances follow */
function newestFirst(t) {
  if (t.length < 2) return false
  if (t[0].date !== t.at(-1).date) return t[0].date > t.at(-1).date
  const close = (a, b) => Math.abs(a - b) < 0.005
  return Number.isFinite(t[0].balance) && Number.isFinite(t[1].balance) && close(t[1].balance + t[0].amount, t[0].balance) && !close(t[0].balance + t[1].amount, t[1].balance)
}

/** Accounts.md, Categories.md and Budget.md, or '' for one that isn't there */
const readNotes = (vault) =>
  Promise.all(
    ['Accounts', 'Categories', 'Budget'].map(async (name) => {
      const path = await vault.findPath(`${name}.md`)
      return path ? vault.read(path) : ''
    }),
  )

async function readLedger(vault) {
  const text = async (path) => new TextDecoder().decode(await vault.readBinary(path))
  const [accountsMd, rulesMd, budgetMd] = await readNotes(vault)
  const rules = readTable(rulesMd)
    .map((r) => ({ has: (r['payee has'] ?? r.payee ?? r.match ?? '').toLowerCase(), category: r.category ?? '' }))
    .filter((r) => r.has && r.category)
  // A rule, then the file's own category. Money in that no rule names is income on a bank account, and a refund or payment (Uncategorized) on a card
  const categorize = (t, kind) => rules.find((r) => t.payee.toLowerCase().includes(r.has))?.category || t.category || (t.amount > 0 && kind !== 'Credit card' ? 'Income' : 'Uncategorized')

  const accounts = []
  const problems = []
  for (const row of readTable(accountsMd)) {
    const name = row.account ?? ''
    if (!name) continue
    const kind = TYPE_KIND[(row.type ?? '').toLowerCase()] ?? 'Cash'
    const file = (row.export ?? row.file ?? '').replace(/^\[\[|\]\]$/g, '').trim()
    // A balance written by hand: what's owed on a loan or card counts against you, whichever sign it's written with
    let manual = amount(row.balance)
    if ((kind === 'Loan' || kind === 'Credit card') && manual > 0) manual = -manual
    const acct = { name, kind, type: row.type || kind, institution: row.institution ?? '', file, from: 'Kept by hand', txns: [], balance: manual, asOf: '' }
    if (file) {
      // "rewards.json#0921": one account of several in a Plaid file, by its last four digits
      const [fileName, mask] = file.split('#')
      const path = (await vault.findPath(fileName)) ?? (await vault.findPath(`Bank exports/${fileName}`))
      if (!path) {
        problems.push(`${name}: no file named ${fileName}`)
      } else {
        try {
          const raw = await text(path)
          const ext = path.split('.').pop().toLowerCase()
          // Some card exports write purchases as positive: "flip" in the Signs column turns them around
          const flip = /flip/i.test(row.signs ?? '')
          const got = ext === 'ofx' || ext === 'qfx' ? parseOfx(raw) : ext === 'json' ? parsePlaid(raw, mask) : parseCsv(raw, flip)
          if (flip && ext !== 'csv') for (const t of got.txns) t.amount = -t.amount
          acct.from = ext === 'ofx' || ext === 'qfx' ? 'OFX export' : ext === 'json' ? 'Plaid' : 'CSV export'
          // Oldest first, keeping the file's own order within a day (many banks list newest first)
          const rows = newestFirst(got.txns) ? got.txns.toReversed() : got.txns
          acct.txns = rows.map((t) => ({ ...t, account: name, kind, category: categorize(t, kind) })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
          if (got.currency) currency = got.currency
          // The balance: the file's own (OFX, Plaid), the last row's Balance column, or the Balance written in Accounts.md
          const last = acct.txns.at(-1)
          acct.balance = Number.isFinite(got.balance) ? got.balance : last && Number.isFinite(last.balance) ? last.balance : manual
          acct.asOf = last?.date ?? ''
          if (got.skipped) problems.push(`${name}: ${got.skipped} ${got.skipped === 1 ? 'row' : 'rows'} of ${fileName} had no date or amount Finance could read`)
          if (got.others > 0) problems.push(`${name}: ${fileName} holds more than one account, and only the first is read`)
          if (!Number.isFinite(acct.balance)) problems.push(`${name}: ${fileName} has no balance. Write today's under Balance in Accounts`)
        } catch (e) {
          problems.push(`${name}: ${fileName} couldn't be read (${e.message})`)
        }
      }
    }
    if (!Number.isFinite(acct.balance)) acct.balance = 0
    accounts.push(acct)
  }
  const budget = readTable(budgetMd)
    .map((r) => ({ category: r.category ?? '', amount: amount(r.monthly ?? r.amount ?? r.budget) }))
    .filter((r) => r.category && Number.isFinite(r.amount))
  const txns = accounts.flatMap((a) => a.txns).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const months = [...new Set(txns.map((t) => t.date.slice(0, 7)))].sort()
  return { accounts, txns, budget, months, problems, notes: accountsMd + rulesMd + budgetMd }
}

/** Money that counts as spending or income: cash and cards, not moves between your own accounts */
const counts = (t) => SPENDS.has(t.kind) && t.category !== 'Transfer'
const spent = (list) => -list.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0) + list.filter((t) => t.amount > 0 && t.category !== 'Income').reduce((s, t) => s - t.amount, 0)

function monthOf(L, param) {
  if (MONTH.test(param ?? '') ) return param
  return L.months.at(-1) ?? new Date().toISOString().slice(0, 7)
}

/** What each category took in a month: refunds come off, income and transfers don't count */
function byCategory(L, ym) {
  const sums = new Map()
  for (const t of L.txns) {
    if (!t.date.startsWith(ym) || !counts(t) || t.category === 'Income') continue
    sums.set(t.category, (sums.get(t.category) ?? 0) - t.amount)
  }
  return sums
}

/** An account's balance at the end of a month: its Balance column, or walked back from today's */
function balanceAt(a, ym) {
  if (!a.txns.length) return a.balance
  const end = `${ym}-31`
  const before = a.txns.filter((t) => t.date <= end)
  if (a.txns.every((t) => Number.isFinite(t.balance))) return before.length ? before.at(-1).balance : a.txns[0].balance - a.txns[0].amount
  return a.balance - a.txns.filter((t) => t.date > end).reduce((s, t) => s + t.amount, 0)
}

const axisMonth = (ym, i) => `${monthName(ym, 'short')}${i === 0 || ym.endsWith('-01') ? ` ’${ym.slice(2, 4)}` : ''}`

function totals(L, ym) {
  // In whole dollars, as they show, so the rows on screen add up to the totals
  const at = (a) => Math.round(ym ? balanceAt(a, ym) : a.balance)
  const assets = L.accounts.reduce((s, a) => s + Math.max(0, at(a)), 0)
  const debts = -L.accounts.reduce((s, a) => s + Math.min(0, at(a)), 0)
  return { assets, debts, net: assets - debts }
}

// -- The plugin ---------------------------------------------------------------------------

export default {
  activate(ctx) {
    // Read once for every source on screen, and again after 15 seconds, so a new export shows within a minute
    let cached = null
    let readAt = 0
    const ledger = () => {
      if (!cached || Date.now() - readAt > 15_000) {
        readAt = Date.now()
        cached = readLedger(ctx.vault).catch((e) => ((cached = null), Promise.reject(e)))
      }
      return cached
    }
    // A change to the notes or exports it reads: read them again now, and redraw what shows them
    let timer = 0
    ctx.subscriptions.push(
      ctx.vault.on((e) => {
        const paths = e.type === 'renamed' ? [e.from, e.to] : e.type === 'reindexed' ? [...(e.changed ?? []), ...(e.removed ?? [])] : [e.path]
        const again = () => {
          cached = null
          clearTimeout(timer)
          timer = setTimeout(() => ctx.data.refresh(), 400)
        }
        if (paths.some((p) => /(^|\/)(Accounts|Categories|Budget)\.md$|\.(csv|ofx|qfx|json)$/i.test(p ?? ''))) return again()
        // Not saying which files (a sandboxed plugin hears only that notes changed): read again only when one of the three notes did.
        // New exports show when the ledger is next read, within a minute
        if (e.type === 'reindexed' && !paths.length && cached)
          Promise.all([cached, readNotes(ctx.vault)]).then(
            ([L, notes]) => L.notes !== notes.join('') && again(),
            () => {},
          )
      }),
    )
    const source = (name, title, description, read) => ctx.data.addSource({ name, title, description, public: true, read: async (params) => read(await ledger(), params) })

    ctx.subscriptions.push(
      source('summary', 'Net worth and this month', 'Net worth, what it changed since last month, and the month\'s income, spending and budget. month=YYYY-MM, default the latest in your exports', (L, params) => {
        const ym = monthOf(L, params.month)
        const now = totals(L, ym)
        const before = totals(L, prevMonth(ym))
        const list = L.txns.filter((t) => t.date.startsWith(ym) && counts(t))
        const income = list.filter((t) => t.category === 'Income').reduce((s, t) => s + t.amount, 0)
        const incomeBefore = L.txns.filter((t) => t.date.startsWith(prevMonth(ym)) && counts(t) && t.category === 'Income').reduce((s, t) => s + t.amount, 0)
        const out = spent(list)
        const budgeted = L.budget.reduce((s, b) => s + b.amount, 0)
        const change = now.net - before.net
        return {
          label: monthName(ym),
          net: whole(now.net),
          change: signed(change),
          tone: change >= 0 ? 'pos' : 'neg',
          level: budgeted > 0 && out > budgeted ? 'over' : budgeted > 0 && pct(out, budgeted) >= 90 ? 'near' : 'ok',
          period: new Date(`${ym}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long' }),
          assets: whole(now.assets),
          debts: whole(now.debts),
          income: whole(income),
          incomeChange: signed(income - incomeBefore),
          incomeTone: income - incomeBefore >= 0 ? 'pos' : 'neg',
          before: monthName(prevMonth(ym), 'short'),
          spent: whole(out),
          saved: signed(income - out),
          rate: income > 0 ? `${Math.round(((income - out) / income) * 100)}%` : '',
          budgeted: whole(budgeted),
          budgetPercent: pct(out, budgeted),
          over: budgeted > 0 && out > budgeted,
          left: whole(Math.abs(Math.round(budgeted) - Math.round(out))),
          hasBudget: budgeted > 0,
          problems: L.problems.join('. '),
        }
      }),

      source('accounts', 'Accounts', 'Every account in Accounts.md with its balance, grouped into cash, cards, investments, property and loans. detail=no gives only the groups', (L, params) => {
        const detail = params.detail !== 'no'
        const rows = []
        for (const kind of KINDS) {
          const list = L.accounts.filter((a) => a.kind === kind)
          if (!list.length) continue
          const sum = list.reduce((s, a) => s + Math.round(a.balance), 0)
          const name = kind === 'Credit card' ? 'Credit cards' : kind === 'Property' ? kind : `${kind}s`.replace('Cashs', 'Cash')
          // Without detail, one row per kind. With it, a heading per kind (its total only when it has more than one account)
          if (!detail) {
            rows.push({ group: false, name, meta: list.length === 1 ? list[0].name : `${list.length} accounts`, from: '', total: whole(sum) })
            continue
          }
          rows.push({ group: true, name, total: list.length > 1 ? whole(sum) : '' })
          for (const a of list) {
            rows.push({ group: false, name: a.name, meta: [a.institution, a.asOf ? `Updated ${shortDay(a.asOf)}` : a.from].filter(Boolean).join(' · '), from: a.from, total: whole(a.balance) })
          }
        }
        const t = totals(L)
        return { rows, listed: detail, net: whole(t.net), count: L.accounts.length, problems: L.problems.join('. ') }
      }),

      source('budget', 'Budget', 'Each category in Budget.md: spent, budgeted, what\'s left, and spending in categories with no budget. month=YYYY-MM', (L, params) => {
        const ym = monthOf(L, params.month)
        const sums = byCategory(L, ym)
        const rows = L.budget.map((b) => {
          const got = Math.max(0, sums.get(b.category) ?? 0)
          const p = pct(got, b.amount)
          const l = left(b.amount, got)
          return { name: b.category, spent: whole(got), budget: whole(b.amount), percent: Math.min(100, p), level: l.endsWith('over') ? 'over' : p >= 90 && l.endsWith('left') ? 'near' : 'ok', left: l }
        })
        // show=watch: only the categories over or close to their budget, for a home page
        const shown = params.show === 'watch' ? rows.filter((r) => r.level !== 'ok') : rows
        const budgeted = new Set(L.budget.map((b) => b.category))
        const others = [...sums].filter(([c, v]) => !budgeted.has(c) && v > 0.5).sort((a, b) => b[1] - a[1])
        const total = L.budget.reduce((s, b) => s + b.amount, 0)
        const used = L.budget.reduce((s, b) => s + Math.max(0, sums.get(b.category) ?? 0), 0)
        return {
          label: monthName(ym),
          rows: shown,
          spent: whole(used),
          total: whole(total),
          percent: Math.min(100, pct(used, total)),
          level: left(total, used).endsWith('over') ? 'over' : pct(used, total) >= 90 && left(total, used).endsWith('left') ? 'near' : 'ok',
          left: left(total, used),
          watch: params.show === 'watch',
          fine: rows.length - shown.length,
          over: rows.filter((r) => r.level === 'over').length,
          near: rows.filter((r) => r.level === 'near').length,
          others: others.map(([c, v]) => `${c} ${whole(v)}`).join(' · '),
        }
      }),

      source('spending', 'Spending by category', 'What each category took in a month, its share, and the change from the month before. month=YYYY-MM', (L, params) => {
        const ym = monthOf(L, params.month)
        const now = byCategory(L, ym)
        const before = byCategory(L, prevMonth(ym))
        const total = [...now.values()].filter((v) => v > 0).reduce((s, v) => s + v, 0)
        const top = Math.max(1, ...now.values())
        const rows = [...now]
          .filter(([, v]) => v > 0.5)
          .sort((a, b) => b[1] - a[1])
          .map(([name, v]) => {
            const was = before.get(name) ?? 0
            const ch = was > 0 ? Math.round(((v - was) / was) * 100) : null
            return { name, amount: whole(v), share: `${pct(v, total)}%`, percent: Math.round((v / top) * 100), change: ch === null ? 'New' : ch === 0 ? 'Same' : `${ch > 0 ? '+' : '−'}${Math.abs(ch)}%`, trend: ch === null ? 'flat' : ch >= 15 ? 'up' : ch <= -15 ? 'down' : 'flat', uncategorized: name === 'Uncategorized' }
          })
        return { label: monthName(ym), before: monthName(prevMonth(ym), 'short'), total: whole(total), rows, count: rows.length }
      }),

      source('transactions', 'Transactions', 'Transactions, newest first. month=YYYY-MM or all, account=<name> or all, category=<name> or all, limit= (up to 500, the default)', (L, params) => {
        const ym = params.month === 'all' ? '' : monthOf(L, params.month)
        const only = (v) => (v && v.toLowerCase() !== 'all' ? v : '')
        const acct = only(params.account).toLowerCase()
        const cat = only(params.category).toLowerCase()
        const list = L.txns.filter((t) => (!ym || t.date.startsWith(ym)) && (!acct || t.account.toLowerCase() === acct) && (!cat || t.category.toLowerCase() === cat))
        const limit = Math.min(MAX_ROWS, Math.max(1, Number(params.limit) || MAX_ROWS))
        // In and out: money that counts as income or spending, not moves between your own accounts
        const inflow = list.filter((t) => counts(t) && t.amount > 0).reduce((s, t) => s + t.amount, 0)
        const outflow = -list.filter((t) => counts(t) && t.amount < 0).reduce((s, t) => s + t.amount, 0)
        // Dates in the newest year go without it, older ones with it
        const year = (list[0]?.date ?? '').slice(0, 4)
        return {
          scope: [ym ? monthName(ym) : 'All months', only(params.account), only(params.category)].filter(Boolean).join(' · '),
          count: list.length,
          shown: Math.min(limit, list.length),
          capped: list.length > limit,
          empty: cat === 'uncategorized' ? 'Every transaction has a category.' : 'No transactions match.',
          inflow: whole(inflow),
          outflow: whole(outflow),
          rows: list.slice(0, limit).map((t) => ({ date: t.date.startsWith(year) ? shortDay(t.date) : `${shortDay(t.date)}, ${t.date.slice(0, 4)}`, iso: t.date, payee: t.payee || 'No description', category: t.category, account: t.account, amount: `${t.amount > 0 ? '+' : '−'}${money(Math.abs(t.amount))}`, tone: t.category === 'Transfer' ? 'muted' : t.amount > 0 ? 'pos' : '', chip: t.category === 'Transfer' ? 'quiet' : t.category === 'Uncategorized' ? 'warn' : '' })),
        }
      }),

      // For Hatch's own charts: plain numbers, one row per month
      // A year on the first month and on each January, so a year's turn reads on the axis
      source('networth', 'Net worth by month', 'Assets, debts and net worth at the end of each of the last 12 months: { months: [{ month, assets, debts, net }] }', (L) => ({
        months: L.months.slice(-12).map((ym, i) => {
          const t = totals(L, ym)
          return { month: axisMonth(ym, i), assets: Math.round(t.assets), debts: Math.round(t.debts), net: Math.round(t.net) }
        }),
      })),
      source('cashflow', 'Income and spending by month', 'Income, spending and what was left in each of the last 12 months: { months: [{ month, income, spending, saved }] }', (L) => ({
        months: L.months.slice(-12).map((ym, i) => {
          const list = L.txns.filter((t) => t.date.startsWith(ym) && counts(t))
          const income = list.filter((t) => t.category === 'Income').reduce((s, t) => s + t.amount, 0)
          const out = spent(list)
          return { month: axisMonth(ym, i), income: Math.round(income), spending: Math.round(out), saved: Math.round(income - out) }
        }),
      })),
      source('categories', 'Spending by category, for charts', 'What each category took in a month, biggest first, the smallest together as Other so a pie keeps one color each: { categories: [{ name, amount }] }. month=YYYY-MM', (L, params) => {
        const list = [...byCategory(L, monthOf(L, params.month))].filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1])
        const rest = list.slice(7).reduce((s, [, v]) => s + v, 0)
        return { categories: [...list.slice(0, list.length > 8 ? 7 : 8), ...(list.length > 8 ? [['Other', rest]] : [])].map(([name, v]) => ({ name, amount: Math.round(v) })) }
      }),

      ctx.site.addComponent({ name: 'finance-summary', source: SUMMARY }),
      ctx.site.addComponent({ name: 'finance-accounts', source: ACCOUNTS }),
      ctx.site.addComponent({ name: 'finance-budget', source: BUDGET }),
      ctx.site.addComponent({ name: 'finance-spending', source: SPENDING }),
      ctx.site.addComponent({ name: 'finance-transactions', source: TRANSACTIONS }),
    )
  },
}

// -- The components the dashboard is made of ------------------------------------------------
// Plain component files (docs/components.md), checked like any other. Theme tokens only, so
// they match every theme, light and dark.

/** What every component shares, so they read as one dashboard */
const BASE = `  .fin { overflow: hidden; border: 1px solid var(--h-border); border-radius: var(--h-radius); background: var(--h-bg); font-family: var(--h-font-ui); font-size: var(--h-text-ui); line-height: 1.4; font-variant-numeric: tabular-nums; }
  .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--h-space-1) var(--h-space-3); min-height: 40px; padding: var(--h-space-3) var(--h-space-4); border-bottom: 1px solid var(--h-border); background: var(--h-surface); color: var(--h-text-muted); font-size: var(--h-text-sm); }
  .head h3 { margin: 0; margin-right: auto; color: var(--h-text); font-size: var(--h-text-ui); font-weight: var(--h-weight-medium); }
  .head strong { color: var(--h-text); font-weight: var(--h-weight-medium); }
  .rows { list-style: none; margin: 0; padding: 0; }
  .row { padding: var(--h-space-3) var(--h-space-4); border-bottom: 1px solid var(--h-border); }
  .row:last-child { border-bottom: 0; }
  .muted { color: var(--h-text-muted); }
  .faint { color: var(--h-text-faint); }
  .neg { color: var(--h-danger); }
  .pos { color: var(--h-success); }
  .track { display: block; height: 6px; border-radius: 3px; background: var(--h-surface-active); overflow: hidden; }
  .fill { display: block; height: 100%; width: var(--hb-percent); border-radius: inherit; background: var(--h-text-muted); }
  .over .fill { background: var(--h-danger); }
  .near .fill { background: var(--h-warning); }
  .head > span + span::before { content: "·"; margin-right: var(--h-space-3); color: var(--h-text-faint); }
  .note { margin: 0; padding: var(--h-space-3) var(--h-space-4); border-top: 1px solid var(--h-border); color: var(--h-text-muted); font-size: var(--h-text-sm); }
  .note.warn { background: var(--h-warning-bg); color: var(--h-warning); }
  .wait { margin: 0; padding: var(--h-space-4); color: var(--h-text-muted); font-size: var(--h-text-sm); }
  .cols { padding: var(--h-space-2) var(--h-space-4); border-bottom: 1px solid var(--h-border); }
  .cols span { color: var(--h-text-faint); font-size: var(--h-text-xs); }
  @media (max-width: 640px) { .head h3 { flex-basis: 100%; } .head > span + span::before { display: none; } }`

const MONTH_KEY = `  month:
    type: text
    default: latest
    doc: The month, like 2026-11. Default latest, the newest month in your exports`

const SUMMARY = `title: Finance summary
description: Net worth and how this month went, in four numbers.
icon: ◧
keywords: money net worth income spending savings finance
keys:
${MONTH_KEY}
data:
  source: finance/summary?month={{month}}
  every: 1m
  keys:
    label: { type: text }
    period: { type: text }
    net: { type: text }
    change: { type: text }
    tone: { type: text }
    level: { type: text }
    assets: { type: text }
    debts: { type: text }
    income: { type: text }
    incomeChange: { type: text }
    incomeTone: { type: text }
    before: { type: text }
    spent: { type: text }
    saved: { type: text }
    rate: { type: text }
    budgeted: { type: text }
    budgetPercent: { type: number }
    over: { type: boolean }
    left: { type: text }
    hasBudget: { type: boolean }
    problems: { type: text }
example: |
  month: latest
template: |
  <section class="sum" aria-label="Summary">
    <div class="tile">
      <span class="label">Net worth</span>
      <strong class="big">{{#if @data}}{{net}}{{else}}&nbsp;{{/if}}</strong>
      {{#if @data}}<span class="sub"><b class="{{tone}}">{{change}}</b> this month</span>{{else}}<span class="sub">Reading your accounts</span>{{/if}}
    </div>
    <div class="tile">
      <span class="label">Income{{#if @data}} in {{period}}{{/if}}</span>
      <strong class="big">{{#if @data}}{{income}}{{else}}&nbsp;{{/if}}</strong>
      <span class="sub">{{#if @data}}<b class="{{incomeTone}}">{{incomeChange}}</b> vs {{before}}{{else}}&nbsp;{{/if}}</span>
    </div>
    <div class="tile">
      <span class="label">Spent{{#if @data}} in {{period}}{{/if}}</span>
      <strong class="big">{{#if @data}}{{spent}}{{else}}&nbsp;{{/if}}</strong>
      {{#if hasBudget}}
      <span class="sub">{{#if over}}<b class="neg">{{left}} over</b> budget{{else}}{{budgetPercent}}% of {{budgeted}} budget{{/if}}</span>
      <span class="track {{level}}"><span class="fill" data-hb-percent="{{budgetPercent}}" aria-label="Budget used"></span></span>
      {{else}}<span class="sub">{{#if @data}}No budget yet{{else}}&nbsp;{{/if}}</span>{{/if}}
    </div>
    <div class="tile">
      <span class="label">Saved{{#if @data}} in {{period}}{{/if}}</span>
      <strong class="big">{{#if @data}}{{saved}}{{else}}&nbsp;{{/if}}</strong>
      <span class="sub">{{#if rate}}{{rate}} of income{{else}}&nbsp;{{/if}}</span>
    </div>
  </section>
  {{#if problems}}<p class="note warn" role="note">{{problems}}</p>{{/if}}
style: |
${BASE}
  .sum { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid var(--h-border); border-radius: var(--h-radius); background: var(--h-bg); font-family: var(--h-font-ui); font-variant-numeric: tabular-nums; }
  .tile { display: flex; flex-direction: column; gap: var(--h-space-1); min-width: 0; padding: var(--h-space-4); border-left: 1px solid var(--h-border); }
  .tile:first-child { border-left: 0; }
  .label { color: var(--h-text-muted); font-size: var(--h-text-sm); }
  .big { color: var(--h-text); font-size: var(--h-text-xl); font-weight: var(--h-weight-medium); line-height: 1.25; letter-spacing: -0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { color: var(--h-text-muted); font-size: var(--h-text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub b { font-weight: var(--h-weight-medium); }
  .tile .track { margin-top: auto; height: 4px; }
  .near .fill { background: var(--h-warning); }
  .note { margin-top: var(--h-space-2); border: 1px solid var(--h-warning-border); border-radius: var(--h-radius-sm); }
  @media (max-width: 760px) {
    .sum { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .tile:nth-child(3) { border-left: 0; }
    .tile:nth-child(n+3) { border-top: 1px solid var(--h-border); }
  }
`

const ACCOUNTS = `title: Finance accounts
description: Every account with its balance, grouped, and your net worth.
icon: ▤
keywords: money accounts balances bank net worth finance
keys:
  detail:
    type: enum
    values: [yes, no]
    default: yes
    doc: List each account, or only the totals of each kind
data:
  source: finance/accounts?detail={{detail}}
  every: 1m
  keys:
    net: { type: text }
    listed: { type: boolean }
    count: { type: number }
    problems: { type: text }
    rows:
      type: items
      keys:
        group: { type: boolean }
        name: { type: text }
        meta: { type: text }
        from: { type: text }
        total: { type: text }
template: |
  <section class="fin" aria-label="Accounts">
    <header class="head">{{#if listed}}<h3>Net worth</h3><span><strong>{{net}}</strong></span>{{else}}<h3>Accounts</h3>{{#if @data}}<span>{{count}} accounts</span><span>Net worth <strong>{{net}}</strong></span>{{/if}}{{/if}}</header>
    {{#if @data}}
    {{#if rows}}
    <ul class="rows">
      {{#each rows}}
      {{#if group}}
      <li class="group"><span>{{name}}</span><span>{{total}}</span></li>
      {{else}}
      <li class="row acct">
        <span class="who"><span class="name">{{name}}</span><small class="muted">{{meta}}</small></span>
        <span class="bal">{{total}}</span>
      </li>
      {{/if}}
      {{/each}}
    </ul>
    {{else}}
    <p class="wait">Add your accounts to the table in Accounts.</p>
    {{/if}}
    {{#if problems}}<p class="note warn" role="note">{{problems}}</p>{{/if}}
    {{else}}
    <p class="wait">Reading your accounts.</p>
    {{/if}}
  </section>
style: |
${BASE}
  .group { display: flex; align-items: baseline; justify-content: space-between; gap: var(--h-space-3); padding: var(--h-space-2) var(--h-space-4); border-bottom: 1px solid var(--h-border); background: var(--h-bg-subtle); color: var(--h-text-muted); font-size: var(--h-text-xs); font-weight: var(--h-weight-medium); letter-spacing: 0.04em; text-transform: uppercase; }
  .group span + span { color: var(--h-text-faint); font-weight: var(--h-weight-regular); letter-spacing: 0; }
  .group:not(:first-child) { border-top: 1px solid var(--h-border); }
  .acct { display: flex; align-items: center; justify-content: space-between; gap: var(--h-space-4); }
  .who { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .who small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--h-text-sm); }
  .bal { flex: none; font-weight: var(--h-weight-medium); }
`

const BUDGET = `title: Finance budget
description: Each category's budget for the month, what's spent and what's left.
icon: ◔
keywords: money budget envelopes categories spending finance
keys:
${MONTH_KEY}
  show:
    type: enum
    values: [all, watch]
    default: all
    doc: Every category, or only the ones over or close to their budget
data:
  source: finance/budget?month={{month}}&show={{show}}
  every: 1m
  keys:
    label: { type: text }
    spent: { type: text }
    total: { type: text }
    percent: { type: number }
    level: { type: text }
    left: { type: text }
    over: { type: number }
    near: { type: number }
    watch: { type: boolean }
    fine: { type: number }
    others: { type: text }
    rows:
      type: items
      keys:
        name: { type: text }
        spent: { type: text }
        budget: { type: text }
        percent: { type: number }
        level: { type: text }
        left: { type: text }
example: |
  month: latest
template: |
  <section class="fin" aria-label="Budget">
    <header class="head"><h3>{{#if @data}}Budget for {{label}}{{else}}Budget{{/if}}</h3>{{#if @data}}<span><strong>{{spent}}</strong> of {{total}}</span><span class="{{level}}-text">{{left}}</span>{{/if}}</header>
    {{#if @data}}
    <div class="all {{level}}"><span class="track"><span class="fill" data-hb-percent="{{percent}}" aria-label="All categories"></span></span></div>
    {{#if rows}}
    <ul class="rows">
      {{#each rows}}
      <li class="row cat {{level}}">
        <span class="name">{{name}} <small class="muted of"><b>{{spent}}</b> of {{budget}}</small></span>
        <span class="track"><span class="fill" data-hb-percent="{{percent}}" aria-label="{{name}}"></span></span>
        <span class="spent"><span>{{spent}}</span><span class="faint">of</span><span class="faint">{{budget}}</span></span>
        <span class="left {{level}}-text">{{left}}</span>
      </li>
      {{/each}}
    </ul>
    {{else}}
    {{#if watch}}<p class="wait">Every category is on track.</p>{{else}}<p class="wait">Add categories and monthly amounts to the table in Budget.</p>{{/if}}
    {{/if}}
    {{#if watch}}{{#if rows}}{{#if fine}}<p class="note">The other {{fine}} categories are on track.</p>{{/if}}{{/if}}{{/if}}
    {{#if others}}<p class="note">Not in the budget: {{others}}</p>{{/if}}
    {{else}}
    <p class="wait">Reading your budget.</p>
    {{/if}}
  </section>
style: |
${BASE}
  .all { padding: var(--h-space-3) var(--h-space-4); border-bottom: 1px solid var(--h-border); }
  .cat { display: grid; grid-template-columns: minmax(0, 9rem) minmax(0, 1fr) 9.5rem 6.5rem; align-items: center; gap: var(--h-space-4); }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name .of { display: none; font-size: var(--h-text-sm); }
  .of b { color: var(--h-text); font-weight: var(--h-weight-regular); }
  .spent { display: grid; grid-template-columns: minmax(0, 1fr) auto 3.75rem; gap: var(--h-space-1); text-align: right; white-space: nowrap; }
  .left { text-align: right; white-space: nowrap; }
  .left { color: var(--h-text-muted); }
  .near-text { color: var(--h-warning); }
  .over-text { color: var(--h-danger); font-weight: var(--h-weight-medium); }
  .ok-text { color: var(--h-text-muted); }
  @media (max-width: 640px) {
    .cat { grid-template-columns: minmax(0, 1fr) auto; row-gap: var(--h-space-2); }
    .cat .track { grid-column: 1 / -1; grid-row: 2; }
    .name .of { display: block; margin-top: 2px; }
    .spent { display: none; }
  }
`

const SPENDING = `title: Finance spending
description: Where the month's money went, by category, against the month before.
icon: ▥
keywords: money spending categories breakdown finance
keys:
${MONTH_KEY}
data:
  source: finance/spending?month={{month}}
  every: 1m
  keys:
    label: { type: text }
    before: { type: text }
    total: { type: text }
    count: { type: number }
    rows:
      type: items
      keys:
        name: { type: text }
        amount: { type: text }
        share: { type: text }
        percent: { type: number }
        change: { type: text }
        trend: { type: text }
        uncategorized: { type: boolean }
example: |
  month: latest
template: |
  <section class="fin" aria-label="Spending by category">
    <header class="head"><h3>{{#if @data}}Spending in {{label}}{{else}}Spending{{/if}}</h3>{{#if @data}}<span><strong>{{total}}</strong> in {{count}} categories</span><span class="vs">Change vs {{before}}</span>{{/if}}</header>
    {{#if @data}}
    {{#if rows}}
    <div class="cols" aria-hidden="true"><span>Category</span><span></span><span>Spent</span><span>Share</span><span>vs {{before}}</span></div>
    <ul class="rows">
      {{#each rows}}
      <li class="row cat">
        <span class="name">{{name}}{{#if uncategorized}} <small class="faint">add a rule in Categories</small>{{/if}}</span>
        <span class="track"><span class="fill" data-hb-percent="{{percent}}" aria-label="{{name}}"></span></span>
        <span class="amt">{{amount}}</span>
        <span class="share muted">{{share}}</span>
        <span class="change {{trend}}">{{change}}</span>
      </li>
      {{/each}}
    </ul>
    {{else}}
    <p class="wait">Nothing spent this month yet.</p>
    {{/if}}
    {{else}}
    <p class="wait">Reading your spending.</p>
    {{/if}}
  </section>
style: |
${BASE}
  .cat, .cols { display: grid; grid-template-columns: minmax(0, 11rem) minmax(0, 1fr) 6.5rem 3.5rem 5rem; align-items: center; gap: var(--h-space-4); }
  .cols span:nth-child(n+3), .amt, .share, .change { text-align: right; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .amt { font-weight: var(--h-weight-medium); }
  .cat .track { background: none; }
  .change { color: var(--h-text-muted); font-size: var(--h-text-sm); }
  .change.up { color: var(--h-danger); }
  .change.down { color: var(--h-success); }
  .vs { display: none; }
  @media (max-width: 640px) {
    .cols { display: none; }
    .cat { grid-template-columns: minmax(0, 1fr) auto 4rem; row-gap: var(--h-space-1); }
    .cat .track { grid-column: 1; grid-row: 2; align-self: center; }
    .share { grid-column: 2; grid-row: 2; font-size: var(--h-text-sm); }
    .vs { display: inline; }
  }
`

const TRANSACTIONS = `title: Finance transactions
description: Transactions from your exports, newest first, for a month, an account or a category.
icon: ≣
keywords: money transactions ledger register bank finance
keys:
${MONTH_KEY}
  account:
    type: text
    default: all
    doc: Only this account, by its name in Accounts. Default all
  category:
    type: text
    default: all
    doc: Only this category. Default all
  limit:
    type: number
    default: 500
    doc: How many to read, newest first, up to 500. 50 show at first, the rest behind Show more
data:
  source: finance/transactions?month={{month}}&account={{account}}&category={{category}}&limit={{limit}}
  every: 1m
  keys:
    scope: { type: text }
    empty: { type: text }
    count: { type: number }
    shown: { type: number }
    capped: { type: boolean }
    inflow: { type: text }
    outflow: { type: text }
    rows:
      type: items
      keys:
        date: { type: text }
        iso: { type: text }
        payee: { type: text }
        category: { type: text }
        account: { type: text }
        amount: { type: text }
        tone: { type: text }
        chip: { type: text }
more: { key: rows, step: 50 }
example: |
  month: latest
template: |
  <section class="fin" aria-label="Transactions">
    <header class="head"><h3>{{#if @data}}{{scope}}{{else}}Transactions{{/if}}</h3>{{#if rows}}<span><strong>{{count}}</strong> transactions{{#if capped}}, the newest {{shown}} here{{/if}}</span><span class="nowrap">{{inflow}} in · {{outflow}} out</span>{{/if}}</header>
    {{#if @data}}
    {{#if rows}}
    <div class="cols" aria-hidden="true"><span>Date</span><span>Payee</span><span>Category</span><span>Account</span><span>Amount</span></div>
    <ul class="rows">
      {{#each rows}}
      <li class="row tx">
        <time class="date muted" datetime="{{iso}}">{{date}}</time>
        <span class="payee">{{payee}}</span>
        <span class="cat">{{#if chip}}<span class="chip {{chip}}">{{category}}</span>{{else}}{{category}}{{/if}}</span>
        <span class="acct muted">{{account}}</span>
        <span class="amt {{tone}}">{{amount}}</span>
      </li>
      {{/each}}
    </ul>
    {{else}}
    <p class="wait">{{empty}}</p>
    {{/if}}
    {{else}}
    <p class="wait">Reading your transactions.</p>
    {{/if}}
  </section>
style: |
${BASE}
  .tx, .cols { display: grid; grid-template-columns: 6rem minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr) 7.5rem; align-items: center; gap: var(--h-space-4); }
  .nowrap { white-space: nowrap; }
  .amt.muted { color: var(--h-text-muted); }
  .hb-more { margin: 0; padding: var(--h-space-2) var(--h-space-4); border: 1px solid var(--h-border); border-top: 0; border-radius: 0 0 var(--h-radius) var(--h-radius); background: var(--h-surface); justify-content: space-between; }
  .fin:has(+ .hb-more:not([hidden])) { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
  .tx { align-items: baseline; padding-block: var(--h-space-3); }
  .cols span:last-child, .amt { text-align: right; }
  .date, .acct { font-size: var(--h-text-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .payee { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cat { min-width: 0; color: var(--h-text-muted); font-size: var(--h-text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip.quiet { color: var(--h-text-faint); }
  .chip.warn { display: inline-block; max-width: 100%; padding: 0 7px; border: 1px solid var(--h-warning-border); border-radius: var(--h-radius-xs); background: var(--h-warning-bg); color: var(--h-warning); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: middle; }
  .amt { font-weight: var(--h-weight-medium); white-space: nowrap; }
  @media (max-width: 640px) {
    .cols { display: none; }
    .tx { grid-template-columns: auto minmax(0, 1fr) auto; column-gap: var(--h-space-3); row-gap: var(--h-space-1); }
    .payee { grid-column: 1 / 3; grid-row: 1; }
    .amt { grid-column: 3; grid-row: 1; }
    .date { grid-column: 1; grid-row: 2; }
    .cat { grid-column: 2; grid-row: 2; }
    .acct { grid-column: 3; grid-row: 2; text-align: right; }
    .hb-more { flex-direction: column; align-items: stretch; }
    .hb-more-count { order: -1; text-align: center; }
    .hb-more .hb-button { justify-content: center; min-height: 44px; }
  }
`
