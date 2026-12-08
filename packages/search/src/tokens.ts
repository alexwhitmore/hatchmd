/** Lowercase, and accents off: "Café" and "cafe" are the same word */
export function fold(s: string): string {
  const low = s.toLowerCase()
  // Most text is plain ASCII: skip the Unicode work for it
  return /[^\x00-\x7f]/.test(low) ? low.normalize('NFKD').replace(/\p{M}+/gu, '') : low
}

const WORD = /[\p{L}\p{N}]+/gu

/** The words in a text, folded. "v0.1" gives "v0" and "1", "#cabin" gives "cabin" */
export function tokenize(text: string): string[] {
  return fold(text).match(WORD) ?? []
}

/** Words that say nothing about which note is meant. Dropped from longer, question-like queries */
export const STOPWORDS = new Set(
  'a an and are as at be but by do does for from how i in is it its me my of on or so that the this to was we what when where which who why will with you your'.split(' '),
)

/**
 * A word with its English ending taken off, for matching other forms of it as prefixes: "deploying",
 * "deployment" and "deploys" all give "deploy", "running" gives "run". Short words stay as they are, and
 * so does anything the rules don't know: a stem is only ever a start that other forms share.
 */
export function stem(w: string): string {
  if (w.length < 5 || /\d/.test(w)) return w
  let s = w
  if (s.endsWith('ies')) return s.slice(0, -3) + 'y'
  if (s.endsWith('s') && !s.endsWith('ss') && !s.endsWith('us') && !s.endsWith('is')) s = s.slice(0, -1)
  if (s.length > 7 && s.endsWith('ment')) return s.slice(0, -4)
  for (const end of ['ing', 'ed']) {
    // Three letters left is too little to tell words apart: "paged" isn't "page"
    if (s.length - end.length < 4 || !s.endsWith(end)) continue
    s = s.slice(0, -end.length)
    // A doubled last letter came with the ending: "running" is "run"
    if (/([b-df-hj-np-tv-z])\1$/.test(s) && !/(?:ll|ss|zz|ff)$/.test(s)) s = s.slice(0, -1)
    return s
  }
  return s
}
