/**
 * Add Markdown at the end of the section under a heading: after its last
 * non-blank line, before the next heading of the same or a higher level, with
 * one blank line around it. A missing heading is added at the end as `##`.
 * Headings inside code fences don't count.
 */
export function addToSection(text: string, heading: string, add: string): { text: string; created: boolean } {
  // Work in \n and give the note back in its own line endings
  const crlf = text.includes('\r\n')
  const out = (t: string, created: boolean) => ({ text: crlf ? t.replace(/\n/g, '\r\n') : t, created })
  const src = crlf ? text.replace(/\r\n/g, '\n') : text
  const title = heading.replace(/^#+\s*/, '').trim()
  const want = title.toLowerCase()
  const body = add.replace(/\r\n/g, '\n').replace(/\n*$/, '')
  const lines = src.split('\n')
  // Properties at the top are YAML, not headings: "# Reading" there is a comment
  let first = 0
  if (lines[0] === '---') {
    const close = lines.findIndex((l, i) => i > 0 && (l === '---' || l === '...'))
    if (close > 0) first = close + 1
  }
  let fence: string | null = null
  let start = -1
  let level = 0
  let end = lines.length
  for (let i = first; i < lines.length; i++) {
    const l = lines[i]!
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)
    if (fence) {
      // A fence closes on the same character, at least as long, with nothing after it
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && !l.slice(f[0].length).trim()) fence = null
      continue
    }
    if (f) {
      fence = f[1]!
      continue
    }
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l)
    if (!m) continue
    if (start < 0 && m[2]!.toLowerCase() === want) {
      start = i
      level = m[1]!.length
    } else if (start >= 0 && m[1]!.length <= level) {
      end = i
      break
    }
  }
  if (start < 0) {
    const before = src.replace(/\n*$/, '')
    return out(`${before ? `${before}\n\n` : ''}## ${title}\n\n${body}\n`, true)
  }
  let at = end
  while (at > start + 1 && lines[at - 1]!.trim() === '') at--
  let rest = lines.slice(at)
  while (rest.length && rest[0]!.trim() === '') rest = rest.slice(1)
  return out([...lines.slice(0, at), '', body, ...(rest.length ? ['', ...rest] : [''])].join('\n'), false)
}
