import { diffLines, diffWords, foldDiff } from '@hatch/text'

/** The lines of a diff, with long unchanged runs folded away */
export type FoldedDiff = ReturnType<typeof foldDiff>

/** How a note changed from `then` to `now`, ready for `DiffView` */
export function noteDiff(then: string, now: string, context = 2): FoldedDiff {
  return foldDiff(diffLines(then, now), context)
}

/** True when the two texts were the same */
export function diffIsEmpty(diff: FoldedDiff): boolean {
  return diff.every((d) => d.kind === 'same' || d.kind === 'fold')
}

/**
 * Shows what changed between two versions of a note: removed lines, added
 * lines and, when one line changed in place, the words that differ.
 * Used by the History panel for versions on this device and for GitHub backups.
 */
export function DiffView({ diff, label }: { diff: FoldedDiff; label: string }) {
  return (
    // A bare <pre> has no role, so its label would be ignored. As a group it is
    // announced, and it can be focused so the keyboard can scroll a long diff
    <pre className="h-diff" role="group" aria-label={label} tabIndex={0}>
      {diff.map((d, k) => {
        if (d.kind === 'fold')
          return (
            <span key={k} className="h-diff-fold">
              {d.count} unchanged {d.count === 1 ? 'line' : 'lines'}
              {'\n'}
            </span>
          )
        // A line changed in place: mark just the words that differ
        const prev = diff[k - 1]
        const next = diff[k + 1]
        const pair =
          d.kind === 'del' && next?.kind === 'add' && diff[k + 2]?.kind !== 'add' && prev?.kind !== 'del'
            ? next.text
            : d.kind === 'add' && prev?.kind === 'del' && diff[k - 2]?.kind !== 'del' && next?.kind !== 'add'
              ? prev.text
              : null
        const words = pair !== null && d.kind !== 'same' ? diffWords(d.kind === 'del' ? d.text : pair, d.kind === 'del' ? pair : d.text) : null
        return (
          <span key={k} className={`h-diff-${d.kind}`}>
            <span className="h-diff-sign" aria-hidden="true">
              {d.kind === 'add' ? '+' : d.kind === 'del' ? '−' : ' '}
            </span>
            {d.kind !== 'same' && <span className="h-visually-hidden">{d.kind === 'add' ? 'Added: ' : 'Removed: '}</span>}
            {words
              ? words.map((w, i) =>
                  w.kind === 'same' ? (
                    w.text
                  ) : w.kind === (d.kind === 'del' ? 'del' : 'add') ? (
                    <mark key={i} className="h-diff-word">
                      {w.text}
                    </mark>
                  ) : null,
                )
              : d.text}
            {'\n'}
          </span>
        )
      })}
    </pre>
  )
}
