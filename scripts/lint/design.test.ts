import { describe, expect, it } from 'vitest'
import { designApplies, designDiagnostics } from './design.mjs'

const css = (text: string, file = 'packages/app/src/styles/test.css') => designDiagnostics(file, text)
const codes = (text: string, file = 'packages/app/src/styles/test.css') => css(text, file).map((d) => d.code)

describe('design CSS lint checks', () => {
  it('picks app and package CSS while skipping theme definitions and shadcn-demo', () => {
    expect(designApplies('packages/app/src/styles/01-buttons.css')).toBe(true)
    expect(designApplies('apps/team/src/team.css')).toBe(true)
    expect(designApplies('packages/theme/src/tokens.css')).toBe(false)
    expect(designApplies('apps/shadcn-demo/src/index.css')).toBe(false)
  })

  it('catches raw colors and unknown CSS color tokens outside TOKENS', () => {
    const raw = css('.a { color: #123456; background: rgb(10 20 30); }')
    expect(raw.map((d) => d.code)).toEqual(['design/no-raw-color', 'design/no-raw-color'])
    expect(raw[0].message).toContain('docs/design-rules.md')
    expect(raw[0].message).toContain('var(--h-')

    const custom = css('.a { --my-blue: #2563eb; --h-accent: #2563eb; color: var(--h-not-a-token); }')
    expect(custom.map((d) => d.code)).toEqual(['design/unknown-color-token', 'design/unknown-color-token', 'design/unknown-color-token'])
    expect(custom[0].message).toContain('TOKENS')
    expect(custom[2].message).toContain('catalog.ts')

    // Good: catalog tokens, color-mix on tokens, documented data palettes, SVG mask data URIs
    expect(
      codes(`
        :root {
          --h-peer-1: #c4402a;
          --h-canvas-red: #e5484d;
          --hb-c1: #737373;
          --local-bd: color-mix(in srgb, var(--h-text) 20%, transparent);
          --h-callout-icon: url("data:image/svg+xml,%3Csvg stroke='black'%3E%3C/svg%3E");
        }
        .a {
          color: var(--h-text);
          background: var(--h-surface);
          border: 1px solid var(--h-border);
          border-color: var(--h-border-field);
          box-shadow: var(--h-shadow-md);
        }
      `),
    ).toEqual([])
  })

  it('catches raw px spacing not on the spacing tokens', () => {
    const bad = css('.a { padding: 8px 16px; gap: 10px; margin-top: -12px; }')
    expect(bad.map((d) => d.code)).toEqual(['design/spacing', 'design/spacing', 'design/spacing'])
    expect(bad[0].message).toContain('var(--h-space-2)')
    expect(bad[1].message).toContain('var(--h-space-')
    expect(bad[2].message).toContain('calc(var(--h-space-3) * -1)')

    // Good: spacing tokens, fallbacks inside var(), 0, 1px/2px hairlines, em/%, safe area env
    expect(
      codes(`
        .a {
          padding: var(--h-space-2) var(--h-space-4);
          gap: 2px;
          margin-top: -1px;
          margin-bottom: 0;
          padding-inline: var(--h-space-3, 12px);
          padding-bottom: max(var(--h-space-2), env(safe-area-inset-bottom));
          margin-left: auto;
          margin-block: 0.75em;
        }
      `),
    ).toEqual([])
  })

  it('catches raw z-index literals', () => {
    const bad = css('.a { z-index: 60; } .b { z-index: 5; } .c { z-index: 9999; } .d { z-index: var(--h-z-bogus); }')
    expect(bad.map((d) => d.code)).toEqual(['design/z-index', 'design/z-index', 'design/z-index', 'design/z-index'])
    expect(bad[0].message).toContain('var(--h-z-')

    // Good: z-index tokens, calc on tokens, and local stacking (-1, 0, 1, auto)
    expect(
      codes(`
        .a { z-index: var(--h-z-popover); }
        .b { z-index: var(--h-z-popover, 60); }
        .c { z-index: calc(var(--h-z-topbar) + 1); }
        .d { z-index: 1; }
        .e { z-index: 0; }
        .f { z-index: -1; }
        .g { z-index: auto; }
      `),
    ).toEqual([])
  })

  it('catches hardcoded font sizes and font weights', () => {
    const bad = css(`
      .a { font-size: 13px; font-weight: 500; }
      .b { font-weight: 600; font: 500 14px sans-serif; }
      .c { font-size: var(--h-text-huge); }
    `)
    expect(bad.map((d) => d.code)).toEqual(['design/font-size', 'design/font-weight', 'design/font-weight', 'design/font-size', 'design/font-weight', 'design/font-size'])
    expect(bad[0].message).toContain('var(--h-text-')
    expect(bad[1].message).toContain('var(--h-weight-')

    // Good: scale tokens, note weights, relative editor sizes
    expect(
      codes(`
        .a { font-size: var(--h-text-ui); font-weight: var(--h-weight-medium); }
        .b { font-size: var(--h-text-base); font-weight: var(--h-weight-regular); }
        .c { font-size: 1.25em; font-weight: var(--h-weight-note-h1); }
        .d { font-size: var(--h-editor-size); font-weight: var(--h-weight-medium, 500); }
        .e { font: inherit; }
      `),
    ).toEqual([])
  })

  it('catches off-scale and undefined radius tokens', () => {
    expect(codes('.a { border-radius: 5px; } .b { border-radius: var(--h-radius-md); }')).toEqual(['design/radius', 'design/radius'])
    expect(
      codes(`
        .a { border-radius: var(--h-radius-xs); }
        .b { border-radius: var(--h-radius-sm, 6px); }
        .c { border-radius: var(--h-radius); }
        .d { border-radius: var(--h-radius-lg) var(--h-radius-xl) 0 0; }
        .e { border-radius: 50%; }
      `),
    ).toEqual([])
  })

  it('catches slow or raw motion, overshoot easing, caps, gradients, hand-made shadows and ungated hover', () => {
    expect(codes('.a { transition: opacity 150ms; }')).toEqual(['design/motion'])
    expect(codes('.a { transition: opacity 400ms; }')).toEqual(['design/motion'])
    expect(codes('.a { transition: opacity var(--h-dur-1) cubic-bezier(0.2, 1.4, 0.3, 1); }')).toEqual(['design/motion'])
    expect(codes('.a { text-transform: uppercase; }')).toEqual(['design/no-caps'])
    expect(codes('.a { background: linear-gradient(var(--h-bg), var(--h-surface)); }')).toEqual(['design/no-gradient'])
    expect(codes('.a { box-shadow: 0 4px 12px var(--h-border); }')).toEqual(['design/shadow'])
    expect(codes('.a:hover { background: var(--h-surface-hover); }')).toEqual(['design/hover-gate'])

    expect(
      codes(`
        .a {
          transition: opacity var(--h-dur-1) var(--h-ease);
          mask-image: linear-gradient(to bottom, transparent, var(--h-bg));
          box-shadow: var(--h-shadow-button);
        }
        @media (hover: hover) and (pointer: fine) {
          .a:hover { background: var(--h-surface-hover); }
        }
      `),
    ).toEqual([])
  })
})
