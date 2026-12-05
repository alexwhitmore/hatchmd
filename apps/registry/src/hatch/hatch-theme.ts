import type { CSSProperties } from 'react'

/**
 * Hatch's color tokens, pointed at your shadcn theme. Put it on the element
 * around a Hatch editor or grid, and they take your colors, radius and dark
 * mode: `<div style={shadcnTokens}>`.
 */
export const shadcnTokens = {
  '--h-bg': 'var(--background)',
  '--h-bg-subtle': 'var(--muted)',
  '--h-surface': 'var(--background)',
  '--h-surface-hover': 'var(--accent)',
  '--h-surface-active': 'var(--accent)',
  '--h-surface-elevated': 'var(--popover)',
  '--h-border': 'var(--border)',
  '--h-border-strong': 'var(--input)',
  '--h-border-control': 'var(--input)',
  '--h-text': 'var(--foreground)',
  '--h-text-muted': 'var(--muted-foreground)',
  '--h-text-faint': 'var(--muted-foreground)',
  '--h-accent': 'var(--primary)',
  '--h-accent-fg': 'var(--primary-foreground)',
  '--h-accent-text': 'var(--primary)',
  '--h-accent-soft': 'color-mix(in oklab, var(--primary) 12%, transparent)',
  '--h-accent-border': 'color-mix(in oklab, var(--primary) 40%, transparent)',
  '--h-selection': 'color-mix(in oklab, var(--primary) 22%, transparent)',
  '--h-focus': 'var(--ring)',
  '--h-link': 'var(--primary)',
  '--h-code-bg': 'var(--muted)',
  '--h-danger': 'var(--destructive)',
  '--h-font-ui': 'inherit',
} as CSSProperties
