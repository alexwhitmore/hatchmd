import { useId, useMemo } from 'react'
import type { CardDef } from '../cards.ts'
import { liveSteps, useCardView } from '../cards.ts'
import { sidebarCards } from '../guides.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Button, IconButton } from './ui.tsx'

interface ViewProps {
  card: CardDef
  /** Finished step ids, for a guide */
  done: ReadonlySet<string>
  folded: boolean
  onStep(id: string): void
  onFold(folded: boolean): void
  onDismiss(): void
  onAction?(): void
}

/**
 * One quiet card at the foot of the sidebar: a short guide with its progress,
 * or an announcement. Drawn from props so the kit page can show every state.
 */
export function SidebarCardView({ card, done, folded, onStep, onFold, onDismiss, onAction }: ViewProps) {
  const id = useId()
  const head = `${id}-title`
  if (card.kind === 'announcement')
    return (
      <section className="h-side-card" aria-labelledby={head} data-card={card.id}>
        <div className="h-side-card-head">
          <h2 id={head} className="h-side-card-title">
            {card.title}
          </h2>
          <IconButton size="sm" icon="x" label={`Hide ${card.title}`} tooltip="Hide" onClick={onDismiss} />
        </div>
        <p className="h-side-card-body">{card.body}</p>
        {card.action && (
          <Button size="sm" className="h-side-card-action" onClick={onAction}>
            {card.action.label}
          </Button>
        )}
      </section>
    )

  const total = card.steps.length
  const count = card.steps.filter((s) => done.has(s.id)).length
  const list = `${id}-steps`
  return (
    <section className="h-side-card" aria-labelledby={head} data-card={card.id}>
      <div className="h-side-card-head">
        <h2 className="h-side-card-title">
          <button type="button" id={head} className="h-row h-side-card-fold" aria-expanded={!folded} aria-controls={list} onClick={() => onFold(!folded)}>
            <span>{card.title}</span>
            <Icon name={folded ? 'chevron' : 'chevronDown'} size={12} />
          </button>
        </h2>
        <span className="h-side-card-count">{count === total ? 'Done' : `${count} of ${total}`}</span>
        <IconButton size="sm" icon="x" label={`Hide ${card.title}`} tooltip="Hide" onClick={onDismiss} />
      </div>
      <div
        className="h-side-card-bar"
        role="progressbar"
        aria-label={`${card.title} progress`}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={count}
        aria-valuetext={`${count} of ${total} done`}
      >
        <span style={{ inlineSize: `${(count / total) * 100}%` }} />
      </div>
      {!folded && (
        <ul id={list} className="h-side-card-steps">
          {card.steps.map((s) => {
            const d = done.has(s.id)
            return (
              <li key={s.id}>
                <button type="button" className="h-row h-side-card-step" data-done={d || undefined} aria-label={d ? `${s.label}, done` : s.label} onClick={() => onStep(s.id)}>
                  {/* The shared tick box, for the eye. The row's name says whether it's done */}
                  <span className="h-checkbox" role="checkbox" aria-checked={d} aria-hidden="true" />
                  <span>{s.label}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** The card the sidebar shows now, if any */
export function SidebarCard() {
  const store = useStore()
  const cards = sidebarCards(store)
  const { card: def, done, folded } = useCardView(cards)
  // A step for a feature turned off (Settings, Features) leaves the guide
  const features = useAppState((s) => s.features)
  const card = useMemo(() => (def?.kind === 'guide' ? { ...def, steps: liveSteps(def, { ...store.state, features }) } : def), [def, features, store])
  if (!card || cards.hidden) return null

  const dismiss = () => {
    cards.dismiss(card.id)
    // The card is gone: focus stays in the sidebar, on the row under it
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.h-sidebar-foot .h-account-btn')?.focus())
  }
  return (
    <SidebarCardView
      card={card}
      done={done}
      folded={folded}
      onFold={(f) => cards.fold(card.id, f)}
      onDismiss={dismiss}
      onStep={(step) => {
        if (card.kind === 'guide') card.steps.find((s) => s.id === step)?.run(store)
      }}
      onAction={() => {
        if (card.kind === 'announcement' && card.action) {
          card.action.run(store)
          cards.dismiss(card.id)
        }
      }}
    />
  )
}
