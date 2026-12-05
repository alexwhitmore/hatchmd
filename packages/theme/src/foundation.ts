/**
 * The tokens that aren't colors: spacing, radius, type scale, control sizes,
 * button shadows and the focus ring. The app gets them from base.css; published
 * sites get them from here. A test keeps the two the same.
 */
export const FOUNDATION: Record<string, string> = {
  '--h-space-1': '4px',
  '--h-space-2': '8px',
  '--h-space-3': '12px',
  '--h-space-4': '16px',
  '--h-space-5': '20px',
  '--h-space-6': '24px',
  '--h-space-8': '32px',
  '--h-space-10': '40px',
  '--h-space-12': '48px',
  '--h-radius-xs': '4px',
  '--h-radius-sm': '6px',
  '--h-radius': '8px',
  '--h-radius-lg': '10px',
  '--h-radius-xl': '12px',
  '--h-text-xs': '11px',
  '--h-text-sm': '12px',
  '--h-text-ui': '13px',
  '--h-text-base': '14px',
  '--h-text-md': '15px',
  '--h-text-lg': '18px',
  '--h-text-xl': '22px',
  '--h-weight-regular': '400',
  '--h-weight-medium': '500',
  '--h-weight-note-title': '700',
  '--h-weight-note-h1': '680',
  '--h-weight-note-h2': '650',
  '--h-weight-note-heading': '600',
  '--h-weight-note-strong': '620',
  '--h-weight-note-label': '550',
  '--h-weight-note-soft': '450',
  '--h-control-sm': '26px',
  '--h-control': '30px',
  '--h-control-lg': '40px',
  '--h-field': '32px',
  '--h-menu-item': '32px',
  '--h-menu-hover': 'color-mix(in srgb, var(--h-text) 9%, var(--h-surface-elevated))',
  '--h-shadow-button': '0 0 0 1px rgb(0 0 0 / 0.07), 0 1px 1px -1px rgb(0 0 0 / 0.08), 0 2px 2px -1px rgb(0 0 0 / 0.08), inset 0 1px 0 rgb(255 255 255 / 0.9)',
  '--h-shadow-button-primary': '0 1px 1px -1px rgb(0 0 0 / 0.12), 0 2px 3px -1px rgb(0 0 0 / 0.14), inset 0 1px 0 rgb(255 255 255 / 0.12)',
  '--h-focus-ring': '0 0 0 1px var(--h-bg), 0 0 0 3px var(--h-focus), 0 0 0 6px color-mix(in srgb, var(--h-focus) 18%, transparent)',
  '--h-ease': 'cubic-bezier(0.2, 0, 0, 1)',
  '--h-dur-1': '100ms',
  '--h-dur-2': '160ms',
}

/** Button shadows tuned for dark themes */
export const FOUNDATION_DARK: Record<string, string> = {
  '--h-shadow-button': '0 0 0 1px rgb(255 255 255 / 0.08), 0 0 0 0.5px rgb(0 0 0 / 0.5), 0 1px 1px -1px rgb(0 0 0 / 0.3), 0 2px 2px -1px rgb(0 0 0 / 0.3), inset 0 0.5px 0 rgb(255 255 255 / 0.06)',
  '--h-shadow-button-primary': '0 0 0 0.5px rgb(0 0 0 / 0.5), 0 1px 2px rgb(0 0 0 / 0.4), inset 0 -4px 8px -4px rgb(0 0 0 / 0.08)',
}

/** Join custom properties into the text of a `style` attribute, like `--h-space-1:4px;--h-space-2:8px`. */
export const cssVars = (vars: Record<string, string>) =>
  Object.entries(vars)
    .map(([k, v]) => `${k}:${v}`)
    .join(';')
