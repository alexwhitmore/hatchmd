/**
 * The longest common subsequence of two lists of lines, by Myers' O(ND) algorithm in linear
 * space (the bisect of diff-match-patch): time grows with the size of the change, not with the
 * size of the note, so two small edits in a 10,000 line note take milliseconds. One copy is
 * shared by diffs and merges.
 */

/** Most steps one comparison may take before giving up. A whole-note rewrite of a huge note hits it */
const BUDGET = 40_000_000

/**
 * For each line of `a`, the index of the line of `b` it matches, or -1. Matches go forward in
 * both lists and are as many as possible. Null when the lists are too different to compare in
 * reasonable time.
 */
export function matchLines(a: readonly string[], b: readonly string[], budget = BUDGET): Int32Array | null {
  const at = new Int32Array(a.length).fill(-1)
  // Lines become numbers, so comparing them is cheap
  const ids = new Map<string, number>()
  const id = (s: string) => {
    let v = ids.get(s)
    if (v === undefined) ids.set(s, (v = ids.size))
    return v
  }
  const A = Int32Array.from(a, id)
  const B = Int32Array.from(b, id)
  let left = budget

  /** Match a[a0, a1) with b[b0, b1). False when the budget ran out */
  const solve = (a0: number, a1: number, b0: number, b1: number): boolean => {
    while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) at[a0++] = b0++
    while (a1 > a0 && b1 > b0 && A[a1 - 1] === B[b1 - 1]) at[--a1] = --b1
    if (a0 === a1 || b0 === b1) return true
    const split = bisect(a0, a1, b0, b1)
    if (split === false) return false
    if (split === null) return true
    return solve(a0, split[0], b0, split[1]) && solve(split[0], a1, split[1], b1)
  }

  /**
   * Where the middle of a shortest edit script crosses, as [x, y] in a and b, or null when the
   * two share nothing. Walks forward from the start and back from the end until the paths meet
   */
  const bisect = (a0: number, a1: number, b0: number, b1: number): [number, number] | null | false => {
    const n = a1 - a0
    const m = b1 - b0
    const maxD = Math.ceil((n + m) / 2)
    const offset = maxD
    const size = 2 * maxD + 2
    const v1 = new Int32Array(size).fill(-1)
    const v2 = new Int32Array(size).fill(-1)
    v1[offset + 1] = 0
    v2[offset + 1] = 0
    const delta = n - m
    // When the difference in length is odd, the forward walk is the one that meets the other
    const front = (delta & 1) !== 0
    let k1start = 0
    let k1end = 0
    let k2start = 0
    let k2end = 0
    for (let d = 0; d < maxD; d++) {
      for (let k1 = -d + k1start; k1 <= d - k1end; k1 += 2) {
        const k1o = offset + k1
        let x1 = k1 === -d || (k1 !== d && v1[k1o - 1]! < v1[k1o + 1]!) ? v1[k1o + 1]! : v1[k1o - 1]! + 1
        let y1 = x1 - k1
        const from1 = x1
        while (x1 < n && y1 < m && A[a0 + x1] === B[b0 + y1]) {
          x1++
          y1++
        }
        if ((left -= 1 + x1 - from1) < 0) return false
        v1[k1o] = x1
        if (x1 > n) k1end += 2
        else if (y1 > m) k1start += 2
        else if (front) {
          const k2o = offset + delta - k1
          if (k2o >= 0 && k2o < size && v2[k2o] !== -1 && x1 >= n - v2[k2o]!) return [a0 + x1, b0 + y1]
        }
      }
      for (let k2 = -d + k2start; k2 <= d - k2end; k2 += 2) {
        const k2o = offset + k2
        let x2 = k2 === -d || (k2 !== d && v2[k2o - 1]! < v2[k2o + 1]!) ? v2[k2o + 1]! : v2[k2o - 1]! + 1
        let y2 = x2 - k2
        const from2 = x2
        while (x2 < n && y2 < m && A[a1 - x2 - 1] === B[b1 - y2 - 1]) {
          x2++
          y2++
        }
        if ((left -= 1 + x2 - from2) < 0) return false
        v2[k2o] = x2
        if (x2 > n) k2end += 2
        else if (y2 > m) k2start += 2
        else if (!front) {
          const k1o = offset + delta - k2
          if (k1o >= 0 && k1o < size && v1[k1o] !== -1) {
            const x1 = v1[k1o]!
            const y1 = offset + x1 - k1o
            if (x1 >= n - x2) return [a0 + x1, b0 + y1]
          }
        }
      }
    }
    return null
  }

  return solve(0, A.length, 0, B.length) ? at : null
}
