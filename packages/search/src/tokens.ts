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
