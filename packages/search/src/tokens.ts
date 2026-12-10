/** Lowercase, and accents off: "Café" and "cafe" are the same word */
export function fold(s: string): string {
  const low = s.toLowerCase()
  // Most text is plain ASCII: skip the Unicode work for it
  return /[^\x00-\x7f]/.test(low) ? low.normalize('NFKD').replace(/\p{M}+/gu, '') : low
}

const WORD = /[\p{L}\p{N}]+/gu
/** Chinese and Japanese, written without spaces between words */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc]/u
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc]+/gu

/** Text is Chinese or Japanese here, so a word may start anywhere in it */
export const isCjk = (w: string) => CJK.test(w)

/**
 * The words in a text, folded, in groups: one group for each run of letters
 * and digits. "v0.1" gives [v0] and [1], "#cabin" gives [cabin].
 *
 * Chinese and Japanese have no spaces between words, so a run of them is
 * read the way search engines read it, as every pair of characters: "東京都"
 * gives [東京, 京都], and a search for "東京" or "京都" finds it. What's
 * indexed (`forIndex`) also keeps each character on its own, so a search
 * for one character finds it anywhere.
 */
export function tokenGroups(text: string, forIndex = false): string[][] {
  const folded = fold(text)
  const runs = folded.match(WORD) ?? []
  // Most notes have no Chinese or Japanese: one check for the whole text, not one per word
  if (!CJK.test(folded)) return runs.map((run) => [run])
  const groups: string[][] = []
  for (const run of runs) {
    if (!CJK.test(run)) {
      groups.push([run])
      continue
    }
    const group: string[] = []
    for (const part of run.match(CJK_RUN) ?? []) {
      if (!CJK.test(part)) {
        group.push(part)
        continue
      }
      // By character, not UTF-16 unit: rare Han characters take two
      const chars = Array.from(part)
      if (forIndex || chars.length === 1) group.push(...chars)
      for (let i = 0; i + 1 < chars.length; i++) group.push(chars[i]! + chars[i + 1]!)
    }
    groups.push(group)
  }
  return groups
}

/**
 * The words in a text, folded. "v0.1" gives "v0" and "1", "#cabin" gives "cabin", "東京都" gives "東京" and "京都"
 * (and, `forIndex`, each character too)
 */
export function tokenize(text: string, forIndex = false): string[] {
  const folded = fold(text)
  if (!CJK.test(folded)) return folded.match(WORD) ?? []
  return tokenGroups(text, forIndex).flat()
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
