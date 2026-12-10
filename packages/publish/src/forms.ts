import { parseFrontmatter } from '@hatch/markdown'
import { type FormAlign, formAlign } from '@hatch/blocks'
import { esc, slugify } from '@hatch/text'

/**
 * Forms on published sites. A note describes a form in a ```form block:
 *
 *   ```form
 *   title: Suggest an idea
 *   folder: Ideas
 *   fields:
 *     - Idea*
 *     - Details (long)
 *     - Email (email)
 *     - Area (Editor | Sync | Publishing)
 *   button: Send idea
 *   align: center
 *   ```
 *
 * A star makes a field required. In brackets: long (a text box), email,
 * checkbox, or choices separated by |. `align` is left (the default), center,
 * right or full (the whole width of the text). Submissions go to the Hatch server
 * hosting the site, which checks them against forms.json, and the app
 * brings each one into the vault as a note in `folder`.
 */

export interface FormField {
  name: string
  label: string
  type: 'text' | 'long' | 'email' | 'checkbox' | 'choice'
  required: boolean
  options: string[]
}

export interface FormSpec {
  id: string
  title: string
  folder: string
  fields: FormField[]
  button: string
  /** Shown after someone sends it */
  thanks: string
  /** Where the form sits in the page. Left unless the block says otherwise */
  align?: FormAlign
  /** The address of the page it's on, as site analytics count it ("/contact/"), so views and responses can be compared */
  page?: string
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

/** A name the form server accepts (a to z, digits, dashes): a label in another script gets the fallback */
const asciiKey = (s: string, fallback: string) => ((k) => (/^[a-z0-9-]+$/.test(k) ? k : fallback))(slugify(s))

export function parseField(spec: string): FormField | null {
  const m = /^(.*?)(\*)?\s*(?:\(([^)]*)\))?\s*(\*)?$/.exec(spec.trim())
  const label = m?.[1]?.trim().replace(/\*$/, '').trim()
  if (!m || !label) return null
  const kind = (m[3] ?? '').trim()
  const required = !!(m[2] || m[4])
  const base = { name: asciiKey(label, 'field').slice(0, 40), label: label.slice(0, 200), required, options: [] as string[] }
  if (!kind) return { ...base, type: 'text' }
  if (/^(long|textarea|paragraph)$/i.test(kind)) return { ...base, type: 'long' }
  if (/^email$/i.test(kind)) return { ...base, type: 'email' }
  if (/^(checkbox|yes\/no)$/i.test(kind)) return { ...base, type: 'checkbox' }
  // Choices are separated by |, like (Free | Pro | Team), so a label like "Name (first, last)" stays a label
  if (!kind.includes('|')) return { ...base, label: `${base.label} (${kind})`.slice(0, 200), type: 'text' }
  const options = kind
    .split('|')
    .map((o) => o.trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((o) => o.slice(0, 100))
  return options.length > 1 ? { ...base, type: 'choice', options } : { ...base, type: 'text' }
}

/**
 * The `fields:` list as written. Field specs aren't YAML: `- Question: your idea`
 * or `- *Name` must stay text, so each item line is read as it is. Null when
 * the fields are written another way, like an inline [a, b] list.
 */
function fieldLines(src: string): string[] | null {
  const lines = src.split(/\r?\n/)
  const at = lines.findIndex((l) => /^fields\s*:\s*$/.test(l))
  if (at === -1) return null
  const out: string[] = []
  for (const l of lines.slice(at + 1)) {
    if (!l.trim() || /^\s*#/.test(l)) continue
    const item = /^\s*-\s+(.*?)\s*$/.exec(l)
    if (!item) break
    const t = item[1]!
    out.push(t.length > 1 && (t[0] === '"' || t[0] === "'") && t.at(-1) === t[0] ? t.slice(1, -1) : t)
  }
  return out
}

/** Read a ```form block. Returns null when it doesn't describe a usable form. */
export function parseForm(src: string, fallbackId: string): FormSpec | null {
  const fm = parseFrontmatter(`---\n${src}\n---`)
  const fields: FormField[] = []
  const seen = new Set<string>()
  for (const raw of fieldLines(src) ?? (Array.isArray(fm.fields) ? fm.fields : [])) {
    const f = parseField(str(raw))
    if (!f || !f.name) continue
    let name = f.name
    for (let i = 2; seen.has(name); i++) name = `${f.name}-${i}`
    seen.add(name)
    fields.push({ ...f, name })
    if (fields.length >= 20) break
  }
  if (!fields.length) return null
  const title = str(fm.title).slice(0, 200) || 'Contact'
  const folder = str(fm.folder)
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..' && !s.startsWith('.'))
    .join('/')
    .slice(0, 200)
  return {
    id: asciiKey(str(fm.id) || title, fallbackId).slice(0, 60),
    title,
    folder: folder || 'Inbox',
    fields,
    button: str(fm.button).slice(0, 60) || 'Send',
    thanks: str(fm.thanks).slice(0, 300) || 'Thanks. It came through.',
    // Only written when it isn't the default, so forms.json stays as it was for forms without it
    ...(formAlign(fm.align) === 'left' ? {} : { align: formAlign(fm.align) }),
  }
}

/** The form as HTML. Without a server to post to, it says so instead of failing silently. */
export function formHtml(f: FormSpec, root: string, hosted: boolean, embed = false): string {
  if (!hosted) return `<p class="form-off">${esc(f.title)}: this form works once the site is published on a Hatch server.</p>`
  const id = (name: string) => `f-${f.id}-${name}`
  const req = (x: FormField) => (x.required ? ' required' : '')
  const fields = f.fields
    .map((x) => {
      const label = `${esc(x.label)}${x.required ? '' : ' <small>optional</small>'}`
      if (x.type === 'checkbox') return `<label class="check"><input type="checkbox" class="h-checkbox" name="${x.name}" value="yes"${req(x)}> ${esc(x.label)}</label>`
      if (x.type === 'choice')
        return `<div class="field"><label for="${id(x.name)}">${label}</label><select id="${id(x.name)}" name="${x.name}"${req(x)}><option value="">Choose</option>${x.options.map((o) => `<option>${esc(o)}</option>`).join('')}</select></div>`
      if (x.type === 'long') return `<div class="field"><label for="${id(x.name)}">${label}</label><textarea id="${id(x.name)}" name="${x.name}" rows="5" maxlength="5000"${req(x)}></textarea></div>`
      return `<div class="field"><label for="${id(x.name)}">${label}</label><input id="${id(x.name)}" name="${x.name}" type="${x.type === 'email' ? 'email' : 'text'}" maxlength="${x.type === 'email' ? 254 : 300}"${x.type === 'email' ? ' autocomplete="email"' : ''}${req(x)}></div>`
    })
    .join('\n')
  const align = f.align && f.align !== 'left' ? ` align-${f.align}` : ''
  return `<section class="site-form${align}" aria-labelledby="${id('h')}">
<h2 id="${id('h')}">${esc(f.title)}</h2>
<form method="post" action="${root}__form${embed ? '?embed=1' : ''}">
<input type="hidden" name="_form" value="${esc(f.id)}">
<label class="hp" aria-hidden="true">Leave this empty <input name="_hp" tabindex="-1" autocomplete="off"></label>
${fields}
<button type="submit">${esc(f.button)}</button>
</form>
</section>`
}

/** Where a form's embed page is published: embed/form-<id>.html, the only pages besides embed.html another site may frame */
export const formEmbedPath = (f: FormSpec) => `embed/form-${f.id.replace(/[^a-z0-9-]/g, '')}.html`

/**
 * A form on a page of its own, for another site to show in an iframe. Its
 * answer page stays in the frame too, with a way back to the form.
 */
export function formEmbed(f: FormSpec, siteTitle: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${esc(f.title || siteTitle)}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="../site.css">
</head>
<body class="form-embed">
<main>
${formHtml(f, '../', true, true)}
</main>
</body>
</html>
`
}

export function formsJson(forms: FormSpec[]): string {
  return JSON.stringify({ forms })
}

export const FORMS_CSS = `
.site-form{max-width:480px;margin:40px 0;padding:24px;border:1px solid var(--h-border);border-radius:var(--h-radius-xl);background:var(--h-bg-subtle)}
.site-form.align-center{margin-inline:auto}
.site-form.align-right{margin-left:auto}
.site-form.align-full{max-width:none}
.form-embed{min-height:0}
.form-embed .site-form{max-width:none;margin:0;border:0;background:none;padding:16px}
.site-form h2{margin:0 0 20px;font-size:var(--h-text-lg);font-weight:var(--h-weight-medium);letter-spacing:-.01em;font-family:"Inter Variable",Inter,system-ui,sans-serif}
.site-form .field{display:flex;flex-direction:column;gap:6px;margin:0 0 16px}
.site-form label{font-weight:var(--h-weight-medium);font-size:var(--h-text-base);font-family:"Inter Variable",Inter,system-ui,sans-serif}
.site-form label small{font-weight:var(--h-weight-regular);color:var(--h-text-muted);font-size:var(--h-text-ui);margin-left:4px}
.site-form .check{display:flex;gap:10px;align-items:flex-start;font-weight:var(--h-weight-regular);margin:0 0 16px}
.site-form button[type=submit]{margin-top:4px}
.form-off{padding:12px 16px;border-radius:var(--h-radius-lg);background:var(--h-bg-subtle);border:1px solid var(--h-border);color:var(--h-text-muted)}
`
