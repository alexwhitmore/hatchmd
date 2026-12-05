/**
 * Dates and templates, shared by the app, its plugins and the MCP server, so
 * a template comes out the same whoever fills it in.
 *
 * formatDate speaks Moment's format tokens, which is what Obsidian uses:
 * YYYY MM DD, dddd, Do, HH mm ss, A, Q, DDD, w/ww (US weeks), W/WW (ISO
 * weeks), gggg/GGGG (week years), E/e, Z, X/x, L/LL/LLL/LLLL/LT/LTS and
 * [literal text].
 */

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function formatDate(t: Date, fmt: string): string {
  // Moment's long formats first, so their parts are formatted too
  fmt = fmt.replace(/\[[^\]]*\]|LTS|LT|LLLL|LLL|LL|L/g, (tok) => LONG[tok] ?? tok)
  return fmt.replace(/\[([^\]]*)\]|YYYY|YY|gggg|gg|GGGG|GG|Q|MMMM|MMM|MM|M|DDDD|DDD|DD|Do|D|dddd|ddd|dd|d|E|e|ww|w|WW|W|HH|H|hh|h|mm|m|ss|s|SSS|A|a|X|x|ZZ|Z/g, (tok, lit: string | undefined) => {
    if (lit !== undefined) return lit
    const h = t.getHours()
    switch (tok) {
      case 'Q':
        return String(Math.floor(t.getMonth() / 3) + 1)
      case 'DDDD':
        return pad(dayOfYear(t), 3)
      case 'DDD':
        return String(dayOfYear(t))
      case 'E':
        return String(t.getDay() || 7)
      case 'e':
        return String(t.getDay())
      case 'ww':
        return pad(localWeek(t)[1])
      case 'w':
        return String(localWeek(t)[1])
      case 'gggg':
        return String(localWeek(t)[0])
      case 'gg':
        return pad(localWeek(t)[0] % 100)
      case 'WW':
        return pad(isoWeek(t)[1])
      case 'W':
        return String(isoWeek(t)[1])
      case 'GGGG':
        return String(isoWeek(t)[0])
      case 'GG':
        return pad(isoWeek(t)[0] % 100)
      case 'Z':
      case 'ZZ': {
        const off = -t.getTimezoneOffset()
        const a = Math.abs(off)
        return `${off < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}${tok === 'Z' ? ':' : ''}${pad(a % 60)}`
      }
      case 'YYYY':
        return String(t.getFullYear())
      case 'YY':
        return pad(t.getFullYear() % 100)
      case 'MMMM':
        return MONTHS[t.getMonth()]!
      case 'MMM':
        return MONTHS[t.getMonth()]!.slice(0, 3)
      case 'MM':
        return pad(t.getMonth() + 1)
      case 'M':
        return String(t.getMonth() + 1)
      case 'DD':
        return pad(t.getDate())
      case 'Do': {
        const n = t.getDate()
        const s = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'
        return n + s
      }
      case 'D':
        return String(t.getDate())
      case 'dddd':
        return DAYS[t.getDay()]!
      case 'ddd':
        return DAYS[t.getDay()]!.slice(0, 3)
      case 'dd':
        return DAYS[t.getDay()]!.slice(0, 2)
      case 'd':
        return String(t.getDay())
      case 'HH':
        return pad(h)
      case 'H':
        return String(h)
      case 'hh':
        return pad(h % 12 || 12)
      case 'h':
        return String(h % 12 || 12)
      case 'mm':
        return pad(t.getMinutes())
      case 'm':
        return String(t.getMinutes())
      case 'ss':
        return pad(t.getSeconds())
      case 's':
        return String(t.getSeconds())
      case 'SSS':
        return pad(t.getMilliseconds(), 3)
      case 'A':
        return h < 12 ? 'AM' : 'PM'
      case 'a':
        return h < 12 ? 'am' : 'pm'
      case 'X':
        return String(Math.floor(t.getTime() / 1000))
      case 'x':
        return String(t.getTime())
    }
    return tok
  })
}

const LONG: Record<string, string> = { LT: 'h:mm A', LTS: 'h:mm:ss A', L: 'MM/DD/YYYY', LL: 'MMMM D, YYYY', LLL: 'MMMM D, YYYY h:mm A', LLLL: 'dddd, MMMM D, YYYY h:mm A' }

/** Whole days between two calendar dates, ignoring clock changes */
const dayNum = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m, d) / 86_400_000)
const dayOfYear = (t: Date) => dayNum(t.getFullYear(), t.getMonth(), t.getDate()) - dayNum(t.getFullYear(), 0, 1) + 1

/** Week year and week as Obsidian's default (US) locale counts them: weeks start Sunday, week 1 holds 1 January */
function localWeek(t: Date): [number, number] {
  const today = dayNum(t.getFullYear(), t.getMonth(), t.getDate())
  const start = (y: number) => {
    const jan1 = dayNum(y, 0, 1)
    return jan1 - new Date(Date.UTC(y, 0, 1)).getUTCDay()
  }
  let y = t.getFullYear()
  if (today >= start(y + 1)) y++
  return [y, Math.floor((today - start(y)) / 7) + 1]
}

/** ISO week year and week: weeks start Monday, week 1 holds the first Thursday */
function isoWeek(t: Date): [number, number] {
  const today = dayNum(t.getFullYear(), t.getMonth(), t.getDate())
  const thursday = today + 3 - ((t.getDay() + 6) % 7)
  const y = new Date(thursday * 86_400_000).getUTCFullYear()
  return [y, Math.floor((thursday - dayNum(y, 0, 1)) / 7) + 1]
}

/**
 * Fill in {{title}}, {{date}}, {{time}} and their {{date:FORMAT}} forms, the
 * way Obsidian's Templates plugin does. Case and spaces inside the braces
 * don't matter.
 */
export function fillTemplate(text: string, vars: { title: string; date?: Date; dateFormat?: string; timeFormat?: string }): string {
  const at = vars.date ?? new Date()
  return text.replace(/\{\{\s*(title|date|time)\s*(?::\s*([^}]*?)\s*)?\}\}/gi, (_, kind: string, fmt: string | undefined) => {
    const k = kind.toLowerCase()
    if (k === 'title') return vars.title
    return formatDate(at, fmt || (k === 'date' ? (vars.dateFormat ?? 'YYYY-MM-DD') : (vars.timeFormat ?? 'HH:mm')))
  })
}
