import { customPart } from './custom.ts'
import { customBlocks } from './defs.ts'
import { VIDEO_CSS } from './videoCss.ts'

const CUSTOM_RESET = [
  '.hb-custom.hb-custom :is(blockquote, figure, figcaption, p, ul, ol, dl, dd, h2, h3, h4, h5, h6) { margin: 0; }',
  '.hb-custom.hb-custom blockquote { padding: 0; border: 0; background: none; color: inherit; font: inherit; quotes: none; }',
  '.hb-custom.hb-custom :is(h2, h3, h4, h5, h6) { font-size: 1em; font-weight: 500; line-height: inherit; letter-spacing: normal; }',
  '.hb-custom.hb-custom li { margin: 0; }',
  // Links read as part of the text: the same color, a quiet underline that firms up on hover
  '.hb-custom.hb-custom a { color: inherit; text-decoration: underline; text-decoration-color: var(--h-border-strong); text-underline-offset: 0.2em; transition: text-decoration-color var(--h-dur-1, .12s); }',
  '.hb-custom.hb-custom a:hover { text-decoration-color: currentColor; }',
  // A checkbox (data-hb-check) can only be ticked in a note, where the editor writes it. Elsewhere it only shows
  '.hb-custom [data-hb-at]:not(.h-editor *) { pointer-events: none; cursor: default; }',
  // On touch screens the box takes a finger: a 44px target around it, without changing how it looks
  '@media (pointer: coarse) { .hb-custom [data-hb-at] { position: relative; } .hb-custom [data-hb-at]::before { content: ""; position: absolute; inset: -14px; } }',
  // A long list's items past the first part wait behind Show more (more: in the component's file)
  '@media screen { .hb-custom [data-hb-later] { display: none !important; } }',
  // On paper every item prints and the button doesn't
  '@media print { .hb-custom .hb-more { display: none !important; } }',
  '.hb-custom .hb-more { display: flex; flex-wrap: wrap; align-items: center; gap: var(--h-space-2, 8px) var(--h-space-3, 12px); margin-top: var(--h-space-3, 12px); }',
  '.hb-custom .hb-more[hidden] { display: none; }',
  '.hb-custom .hb-more-count { color: var(--h-text-muted); font-family: var(--h-font-ui); font-size: var(--h-text-sm, 13px); font-variant-numeric: tabular-nums; }',
].join('\n')

/** The CSS of the vault's own components, each scoped to its blocks */
export const customBlocksCss = (): string => {
  const css = customBlocks()
    .map((d) => customPart(d)?.css ?? '')
    .filter(Boolean)
    .join('\n')
  // First, a clean start: the note's own looks for quotes, lists and headings (a bar beside every
  // blockquote) don't reach inside a component. Its own rules come after, so they win.
  // Last, and stronger than anything a component may write: its box stays where it is and clips what it draws
  return customBlocks().some((d) => customPart(d))
    ? `${CUSTOM_RESET}\n${css}\n.hb-custom { position: relative !important; isolation: isolate !important; contain: paint !important; overflow: visible !important; }`
    : ''
}

/**
 * Styles for blocks, shared by the editor and published sites. They only use
 * the theme's --h-* tokens, so blocks follow whatever theme is on. The one
 * place with colors of its own is the chart palette (--hb-c1 to --hb-c8),
 * which is a token definition.
 *
 * Tick boxes use the shared checkbox (`.h-checkbox`, CONTROLS_CSS in
 * @hatch/theme). The page that shows a block brings those rules: the app
 * installs them with its theme, and published sites carry them in site.css.
 */
export const BLOCKS_CSS = `
.hb-chart, .hb-progress, .hb-toc, .hb-tabs, .hb-form, .hb-error, .hb-steps, .hb-columns, .hb-cards, .hb-posts, .hb-preview, .hb-demo, .hb-files, .hb-pages, .hb-prompt { margin: 1.2em 0; }
.hb-steps { list-style: none; padding: 0; counter-reset: none; }
.hb-step { position: relative; display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 0 14px; margin: 0; padding-bottom: 8px; }
.hb-step:not(:last-child)::before { content: ''; position: absolute; left: 13.5px; top: 34px; bottom: 6px; width: 1px; background: var(--h-border); }
.hb-step-n { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--h-surface, var(--h-bg-subtle)); box-shadow: inset 0 0 0 1px var(--h-border); color: var(--h-text); font: 500 13px/1 var(--h-font-ui, system-ui, sans-serif); font-variant-numeric: tabular-nums; }
.hb-step-body { min-width: 0; margin: 0; padding-top: 2px; }
.hb-step-body > :last-child { margin-bottom: 0.5em; }
.hb-step:last-child { padding-bottom: 0; }
.hb-step:last-child > .hb-step-body > :last-child { margin-bottom: 0; }
.hb-step-title { margin: 0 0 0.35em !important; font-weight: 500; line-height: 24px; }
.hb-cards { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(var(--hb-cols, 2), minmax(0, 1fr)); gap: 12px; }
.hb-cards li { margin: 0; min-width: 0; }
.hb-card { position: relative; display: flex; flex-direction: column; gap: 4px; height: 100%; box-sizing: border-box; padding: 16px 40px 16px 18px; border: 1px solid var(--h-border); border-radius: var(--h-radius-xl, 12px); color: var(--h-text) !important; text-decoration: none !important; transition: border-color var(--h-dur-1, .1s) ease, background var(--h-dur-1, .1s) ease; }
@media (hover: hover) and (pointer: fine) { a.hb-card:hover { border-color: var(--h-border-strong, var(--h-border)); background: var(--h-bg-subtle, transparent); } a.hb-card:hover .hb-card-go { color: var(--h-text); transform: translateX(2px); } }
a.hb-card:focus-visible { outline: 2px solid var(--h-focus, var(--h-accent)); outline-offset: 2px; }
.hb-card:not(:has(.hb-card-go)) { padding-right: 18px; }
.hb-card-title { font-weight: 500; line-height: 1.4; overflow-wrap: anywhere; }
.hb-card-text { color: var(--h-text-muted); font-size: 0.9em; line-height: 1.5; overflow-wrap: anywhere; }
.hb-card-go { position: absolute; top: 18px; right: 16px; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; color: var(--h-text-faint); transition: color var(--h-dur-1, .1s) ease, transform var(--h-dur-1, .1s) ease; }
@media (max-width: 640px) { .hb-cards { grid-template-columns: minmax(0, 1fr); } }
.hb-columns { display: grid; grid-template-columns: var(--hb-columns, minmax(0, 1fr) minmax(0, 1fr)); gap: 24px; align-items: start; }
.hb-column { min-width: 0; }
.hb-column > :first-child { margin-top: 0; }
.hb-column > :last-child { margin-bottom: 0; }
.hb-column img { max-width: 100%; height: auto; border-radius: var(--h-radius, 8px); border: 1px solid var(--h-border); }
@media (max-width: 640px) { .hb-columns { grid-template-columns: minmax(0, 1fr); } }
.hb-posts { padding: 12px 16px; border: 1px dashed var(--h-border-strong, var(--h-border)); border-radius: var(--h-radius-lg, 10px); }
.hb-posts > p { margin: 0; }
.hb-cards.list { display: block; margin-inline: -16px; }
.hb-cards.list .hb-card { gap: 0; padding: 12px 16px; border: 0; border-radius: var(--h-radius, 8px); }
.hb-cards.list .hb-card-title { font-weight: inherit; line-height: inherit; }
.hb-cards.list .hb-card-text { font-size: inherit; line-height: inherit; }
@media (hover: hover) and (pointer: fine) { .hb-cards.list a.hb-card:hover { border-color: transparent; } }
@media (max-width: 760px) { .hb-cards.list { margin-inline: -12px; } .hb-cards.list .hb-card { padding-inline: 12px; } }
.hb-codegroup { position: relative; border: 1px solid var(--h-border); border-radius: var(--h-radius-xl, 12px); background: var(--h-code-bg, var(--h-surface)); overflow: hidden; }
/* Tabs that run past Copy fade out under it, and scroll. The line under them sits on the panel so the fade doesn't take it */
.hb-codegroup .hb-tablist { padding: 0 72px 0 8px; box-shadow: none; -webkit-mask-image: linear-gradient(90deg, black calc(100% - 96px), transparent calc(100% - 68px)); mask-image: linear-gradient(90deg, black calc(100% - 96px), transparent calc(100% - 68px)); }
.hb-codegroup [role=tabpanel] { box-shadow: inset 0 1px 0 var(--h-border); }
/* One bar height that Copy centers in: 40px, or the 44px touch target on touch screens */
.hb-codegroup { --cg-bar: 40px; }
.hb-codegroup .hb-tablist [role=tab] { height: var(--cg-bar); padding: 0 8px; font-size: 13px; }
.hb-codegroup [role=tabpanel] { padding-top: 0; }
.hb-codegroup [role=tabpanel] pre { margin: 0 !important; border: 0 !important; border-radius: 0 !important; background: none !important; position: static !important; }
/* Copy sits in the tab bar, clear of the code */
.hb-codegroup [role=tabpanel] .code { position: static !important; }
.hb-codegroup .hb-copy { top: calc((var(--cg-bar) - 24px) / 2) !important; }
.hb-codegroup [role=tabpanel] .code { margin: 0 !important; border: 0 !important; border-radius: 0 !important; }
.hb-chart {
  position: relative;
  --hb-c1: color-mix(in srgb, var(--h-text) 78%, var(--h-bg)); --hb-c2: #3b82c4; --hb-c3: #2f9e74; --hb-c4: #c99a1d;
  --hb-c5: #8a5cc7; --hb-c6: #d0567a; --hb-c7: #4aa3a8; --hb-c8: #7a7a7a;
}
.hb-chart-title { font-weight: 500; margin-bottom: 8px; }
.hb-chart-wait { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: var(--h-text-muted); font-size: var(--h-text-sm); pointer-events: none; }
.hb-svg { display: block; width: 100%; height: auto; overflow: visible; }
.hb-pie { max-width: 220px; margin: 0 auto; }
.hb-svg .hb-grid { stroke: var(--h-border); stroke-width: 1; }
.hb-svg .hb-hit { fill: transparent; transition: fill var(--h-dur-1, .12s); }
.hb-svg .hb-hit:hover { fill: color-mix(in srgb, var(--h-text) 5%, transparent); }
.hb-svg .hb-marks { pointer-events: none; }
.hb-svg .hb-slice { transition: opacity var(--h-dur-1, .12s); }
.hb-pie:has(.hb-slice:hover) .hb-slice:not(:hover) { opacity: .55; }
.hb-tip { position: absolute; z-index: 5; pointer-events: none; min-width: 128px; padding: 6px 10px; border-radius: 8px; background: var(--h-surface-elevated, var(--h-bg)); color: var(--h-text); border: 1px solid var(--h-border); box-shadow: var(--h-shadow-md, var(--h-shadow-lg, none)); font-size: 12px; line-height: 18px; }
.hb-tip-head { font-weight: 500; margin-bottom: 2px; }
.hb-tip-row { display: flex; align-items: center; gap: 8px; }
.hb-tip-swatch { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.hb-tip-name { flex: 1; color: var(--h-text-muted); }
.hb-tip-value { font-variant-numeric: tabular-nums; font-family: var(--h-font-mono, ui-monospace, monospace); }
.hb-svg .hb-tick { fill: var(--h-text-faint); font: 11px var(--h-font-ui, system-ui, sans-serif); }
.hb-svg .hb-val { fill: var(--h-text-muted); font: 500 12px var(--h-font-ui, system-ui, sans-serif); }
/* The chart is drawn 600 wide and scaled to fit: on a narrow screen its words shrink with it, so they're drawn bigger there */
@media (max-width: 680px) { .hb-svg .hb-tick { font-size: 15px; } .hb-svg .hb-val { font-size: 16px; } }
@media (max-width: 520px) { .hb-svg .hb-tick { font-size: 18px; } .hb-svg .hb-val { font-size: 20px; } }
/* In a wide note (width: full) the chart is wider than it is tall: the wider drawing takes over, so bars and words keep their size */
.hb-chart { container-type: inline-size; }
.hb-svg-wide { display: none; }
@container (max-width: 560px) { .hb-svg .hb-tick-alt { display: none; } }
@container (min-width: 800px) { .hb-svg .hb-tick { font-size: 8px; } .hb-svg .hb-val { font-size: 9px; } }
@container (min-width: 900px) {
  .hb-svg:not(.hb-svg-wide, .hb-pie) { display: none; }
  .hb-svg-wide { display: block; }
  .hb-svg-wide .hb-tick { font-size: 13px; } .hb-svg-wide .hb-val { font-size: 14px; }
}
@container (min-width: 1100px) { .hb-svg-wide .hb-tick { font-size: 11px; } .hb-svg-wide .hb-val { font-size: 12px; } }
@container (min-width: 1500px) { .hb-svg-wide .hb-tick { font-size: 9px; } .hb-svg-wide .hb-val { font-size: 10px; } }
.hb-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 14px; list-style: none; padding: 0; margin: 8px 0 0; font-size: 0.85em; color: var(--h-text-muted); }
.hb-legend li { display: flex; align-items: center; gap: 6px; margin: 0; }
.hb-legend span { width: 10px; height: 10px; border-radius: 3px; }
.hb-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.hb-progress-head { display: flex; justify-content: space-between; gap: 12px; font-size: 0.9em; margin-bottom: 6px; }
.hb-progress-head span:last-child { flex: none; white-space: nowrap; color: var(--h-text-muted); font-variant-numeric: tabular-nums; }
.hb-progress-bar { height: 8px; border-radius: 999px; background: var(--h-surface-hover, var(--h-surface)); overflow: hidden; }
.hb-progress-bar span { display: block; height: 100%; border-radius: inherit; background: var(--h-text); }
.hb-button-row { margin: 1.2em 0; }
.hb-button { display: inline-flex; align-items: center; box-sizing: border-box; max-width: 100%; min-height: var(--h-field, 32px); padding: 6px 12px; border-radius: var(--h-radius-sm, 6px); font-family: inherit; font-weight: 500; font-size: var(--h-text-base, 14px); line-height: 1.3; text-decoration: none !important; transition: background var(--h-dur-1, 100ms) ease; }
.hb-button.primary { background: color-mix(in srgb, var(--h-text) 92%, var(--h-bg)); color: var(--h-bg) !important; box-shadow: var(--h-shadow-button-primary, none); }
@media (hover: hover) and (pointer: fine) { .hb-button.primary:hover { background: color-mix(in srgb, var(--h-text) 80%, var(--h-bg)); } }
.hb-button.secondary { background: var(--h-surface-elevated, var(--h-bg)); color: var(--h-text) !important; box-shadow: var(--h-shadow-button, 0 0 0 1px var(--h-border)); }
@media (hover: hover) and (pointer: fine) { .hb-button.secondary:hover { background: color-mix(in srgb, var(--h-surface-elevated, var(--h-bg)) 94%, var(--h-text)); } }
.hb-button:focus-visible { outline: none; box-shadow: var(--site-focus-ring, var(--h-focus-ring, 0 0 0 2px var(--h-focus))); }
.hb-button[aria-disabled=true] { opacity: .6; }
.hb-toc { padding: 12px 16px; border: 1px solid var(--h-border); border-radius: 10px; }
.hb-toc-title { margin: 0 0 6px; font-size: 0.8em; font-weight: 500; color: var(--h-text-faint); }
.hb-toc ul { list-style: none; padding: 0; margin: 0; }
.hb-toc li { margin: 2px 0; padding-left: calc(var(--hb-indent, 0) * 16px); }
.hb-toc a { color: var(--h-text-muted); text-decoration: none; }
@media (hover: hover) and (pointer: fine) { .hb-toc a:hover { color: var(--h-text); text-decoration: underline; } }
.hb-empty { margin: 0; color: var(--h-text-faint); font-size: 0.9em; }
.hb-pages { padding: 12px 16px; border: 1px solid var(--h-border); border-radius: 10px; }
.hb-pages-list { list-style: none; padding: 0; margin: 0; }
.hb-pages-list .hb-pages-list { margin: 2px 0 4px 3px; padding-left: 14px; box-shadow: inset 1px 0 0 var(--h-border); }
.hb-pages-list > li { margin: 6px 0; padding: 0; }
.hb-pages-list > li:first-child { margin-top: 0; }
.hb-pages-list > li:last-child { margin-bottom: 0; }
.hb-pages a { color: var(--h-text); text-decoration: none; font-weight: var(--h-weight-medium, 500); }
@media (hover: hover) and (pointer: fine) { .hb-pages a:hover { text-decoration: underline; } }
.hb-pages-folder { color: var(--h-text-muted); font-weight: var(--h-weight-medium, 500); }
.hb-pages-desc { display: block; color: var(--h-text-muted); font-size: 0.9em; }
.hb-prompt-title { margin: 0 0 8px !important; font-weight: var(--h-weight-medium, 500); }
.hb-prompt-command > :first-child, .hb-prompt-text > :first-child { margin-top: 0; }
.hb-prompt-command > :last-child { margin-bottom: 8px; }
.hb-prompt-text > :last-child { margin-bottom: 0; }
.hb-prompt-text pre > code { display: block; max-height: 18em; overflow-y: auto; overscroll-behavior: contain; padding-right: 64px; box-sizing: border-box; }
.hb-prompt-text .hb-copy { opacity: 1; }
.hb-prompt-open { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0 0 !important; color: var(--h-text-muted); font-size: var(--h-text-ui, 13px); }
.hb-prompt-link { display: inline-flex; align-items: center; min-height: 26px; padding: 0 8px; white-space: nowrap; border-radius: var(--h-radius-sm, 6px); box-shadow: 0 0 0 1px var(--h-border); color: var(--h-text) !important; text-decoration: none !important; transition: background var(--h-dur-1, 100ms) ease; }
@media (hover: hover) and (pointer: fine) { .hb-prompt-link:hover { background: color-mix(in srgb, var(--h-text) 5%, transparent); } }
.hb-prompt-link:focus-visible { outline: none; box-shadow: var(--site-focus-ring, var(--h-focus-ring, 0 0 0 2px var(--h-focus))); }
@media (max-width: 640px) { .hb-prompt-text pre > code { padding-right: 0; padding-top: 28px; } }
@media (pointer: coarse) { .hb-prompt-link { min-height: 44px; } }
@media (hover: none) and (pointer: coarse) { .hb-prompt-app { display: none; } .hb-prompt-open:not(:has(.hb-prompt-link:not(.hb-prompt-app))) { display: none; } }
.hb-files { padding: 10px 12px; border: 1px solid var(--h-border); border-radius: var(--h-radius-xl, 12px); font: var(--h-text-ui, 13px)/1.5 var(--h-font-mono, ui-monospace, monospace); }
.hb-files ul { margin: 0; padding: 0; list-style: none; }
/* A folder's guide line runs straight down from the middle of its icon: row padding 6px + half the 14px icon, less half the line */
.hb-files ul ul { margin-left: 12.5px; padding-left: 8px; box-shadow: inset 1px 0 0 var(--h-border); }
.hb-files summary { list-style: none; cursor: pointer; }
.hb-files summary::-webkit-details-marker { display: none; }
.hb-files summary, .hb-files-row { display: flex; align-items: center; gap: 6px; min-height: 26px; padding: 0 6px; border-radius: var(--h-radius-sm, 6px); }
@media (hover: hover) and (pointer: fine) { .hb-files summary:hover { background: color-mix(in srgb, var(--h-text) 5%, transparent); } }
.hb-files-i { flex: none; width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linejoin: round; color: var(--h-text-faint); }
.hb-files-mark { color: var(--h-accent-text, var(--h-text)); font-weight: var(--h-weight-medium, 500); }
.hb-files-note { margin-left: 8px; color: var(--h-text-faint); font-family: var(--h-font-ui, system-ui); }
.hb-demo { overflow: hidden; border: 1px solid var(--h-border); border-radius: var(--h-radius-xl, 12px); background: var(--h-bg); }
.hb-demo iframe { display: block; width: 100%; border: 0; background: transparent; color-scheme: normal; }
.hb-demo-off { display: grid; place-items: center; background: var(--h-bg-subtle, transparent); color: var(--h-text-muted); font-size: var(--h-text-ui, 13px); }
.hb-demo + .hb-fold, .hb-demo + pre, .hb-demo + .code-block { margin-top: -0.5em; }
.hb-preview { border: 1px solid var(--h-border); border-radius: var(--h-radius-xl, 12px); overflow: hidden; }
.hb-preview-stage { display: grid; place-items: center; min-height: 180px; padding: 40px 24px; box-sizing: border-box; overflow-x: auto; }
.hb-preview-stage > * { max-width: 100%; }
/* Blocks that fill their line in a note fill the stage too, instead of shrinking to their content */
.hb-preview-stage > :is(.hb-chart, .hb-progress, .hb-tabs, .hb-steps, .hb-columns, .hb-files, .hb-cards, figure.code, pre, table) { width: 100%; }
.hb-preview-stage > :first-child { margin-top: 0; }
.hb-preview-stage > :last-child { margin-bottom: 0; }
/* A block that fills the width starts at the top: centering it in the stage's height leaves a gap above short tabs or steps */
.hb-preview-stage:has(> :where(.hb-chart, .hb-progress, .hb-tabs, .hb-steps, .hb-columns, .hb-files, .hb-cards, figure.code, pre, table)) { place-items: start stretch; min-height: 0; padding: 28px 24px; }
@media (max-width: 640px) { .hb-preview > .hb-preview-stage { padding: 24px 16px; } }
.hb-preview-code { border-top: 1px solid var(--h-border); background: var(--h-code-bg, var(--h-bg-subtle)); }
.hb-preview-code > summary { display: flex; align-items: center; justify-content: center; height: 40px; list-style: none; cursor: pointer; font: 500 13px var(--h-font-ui, system-ui, sans-serif); color: var(--h-text-muted); }
.hb-preview-code > summary::-webkit-details-marker { display: none; }
.hb-preview-code > summary:focus-visible { outline: 2px solid var(--h-focus, var(--h-accent)); outline-offset: -2px; }
@media (hover: hover) and (pointer: fine) { .hb-preview-code > summary:hover { color: var(--h-text); } }
.hb-preview-code[open] .hb-preview-show, .hb-preview-code:not([open]) .hb-preview-hide { display: none; }
.hb-preview-code pre { margin: 0 !important; border: 0 !important; border-top: 1px solid var(--h-border) !important; border-radius: 0 !important; background: none !important; }
/* On a site, the copy button wraps the code in a frame of its own. Inside a preview it sits flush: one divider under View code, no second box */
.hb-preview-code > .hb-pre { margin: 0 !important; border: 0 !important; border-top: 1px solid var(--h-border) !important; border-radius: 0 !important; background: none !important; box-shadow: none !important; }
.hb-preview-code > .hb-pre > pre { border-top: 0 !important; }
.hb-fold { position: relative; margin: 1.2em 0; }
.hb-fold > :is(pre, figure) { margin: 0 !important; }
.hb-fold[data-folded] pre { max-height: 240px; overflow: hidden !important; }
.hb-fold[data-folded]::after { content: ''; position: absolute; inset: auto 1px 1px; height: 120px; border-radius: 0 0 var(--h-radius-xl, 12px) var(--h-radius-xl, 12px); background: linear-gradient(to bottom, transparent, var(--h-code-bg, var(--h-bg-subtle)) 80%); pointer-events: none; }
.hb-fold-toggle { position: absolute; left: 50%; bottom: 16px; z-index: 1; transform: translateX(-50%); height: 28px; padding: 0 12px; border: 0; border-radius: var(--h-radius-sm, 6px); background: var(--h-surface-elevated, var(--h-bg)); box-shadow: var(--h-shadow-button, 0 0 0 1px var(--h-border)); color: var(--h-text); font: 500 13px var(--h-font-ui, system-ui, sans-serif); cursor: pointer; }
.hb-fold:not([data-folded]) .hb-fold-toggle { position: static; display: block; margin: 8px auto 0; transform: none; }
.hb-fold-toggle:focus-visible { outline: none; box-shadow: var(--site-focus-ring, var(--h-focus-ring, 0 0 0 2px var(--h-focus))); }
.hb-tablist { display: flex; gap: 2px; box-shadow: inset 0 -1px 0 var(--h-border); overflow: auto hidden; scrollbar-width: none; }
.hb-tablist [role=tab] { appearance: none; border: 0; background: none; font: inherit; font-size: 0.9em; font-weight: 500; color: var(--h-text-muted); padding: 8px 12px; cursor: pointer; white-space: nowrap; flex: none; }
.hb-tablist [role=tab][aria-selected=true] { color: var(--h-text); box-shadow: inset 0 -2px 0 var(--h-text); }
/* Keyboard focus (WAI-ARIA tabs: arrow keys move it and pick the tab): a 2px ring in the focus color round the label, after GitHub's
   underline tabs. It's drawn inside the tab so a scrolling or masked tab bar can't cut it off, and ends 4px above the 2px line
   that marks the open tab, so the two never touch. No gap or halo: inside a code box they'd paint a stripe of the page color.
   scripts/e2e-focus-ring.py measures it in notes and on sites */
.hb-tablist [role=tab] { position: relative; }
.hb-tablist [role=tab]:focus-visible { outline: none; }
.hb-tablist [role=tab]:focus-visible::after { content: ''; position: absolute; inset: 6px 2px 8px; border-radius: var(--h-radius-sm, 6px); box-shadow: 0 0 0 2px var(--h-focus, var(--h-accent)); pointer-events: none; }
@media (forced-colors: active) { .hb-tablist [role=tab]:focus-visible::after { outline: 2px solid Highlight; outline-offset: 0; box-shadow: none; } }
.hb-tabs [role=tabpanel] { padding-top: 4px; }
.hb-tabs [role=tabpanel] > :last-child { margin-bottom: 0; }
.hb-tabs [role=tabpanel]:focus-visible { outline: 2px solid var(--h-focus, var(--h-accent)); outline-offset: 2px; border-radius: 4px; }
.hb-form { display: grid; gap: 12px; max-width: 480px; padding: 16px; border: 1px solid var(--h-border); border-radius: var(--h-radius-xl, 12px); background: var(--h-bg-subtle, transparent); }
.hb-form.hb-align-center { margin-inline: auto; }
.hb-form.hb-align-right { margin-left: auto; }
.hb-form.hb-align-full { max-width: none; }
.hb-form-title { margin: 0; font-weight: 500; }
.hb-form label { display: grid; gap: 4px; font-size: 0.9em; font-weight: 500; }
.hb-form label.hb-check { display: flex; align-items: center; gap: 8px; }
.hb-form .hb-req { color: var(--h-danger); }
.hb-form input:not([type=checkbox], [type=radio]), .hb-form textarea, .hb-form select { box-sizing: border-box; width: 100%; max-width: 100%; min-width: 0; font: inherit; font-size: var(--h-text-base, 14px); font-weight: 400; height: var(--h-field, 32px); padding: 0 10px; border: 1px solid color-mix(in srgb, var(--h-border-strong, var(--h-border)) 70%, var(--h-border-control, var(--h-text-faint))); border-radius: var(--h-radius-sm, 6px); background: var(--h-bg); color: var(--h-text); outline: none; transition: border-color var(--h-dur-1, .12s), box-shadow var(--h-dur-1, .12s); }
@media (hover: hover) and (pointer: fine) { .hb-form :is(input:not([type=checkbox], [type=radio]), textarea, select):hover:not(:focus) { border-color: var(--h-border-control, var(--h-text-faint)); } }
.hb-form :is(input:not([type=checkbox], [type=radio]), textarea, select):focus { border-color: var(--h-focus, var(--h-accent)); box-shadow: 0 0 0 3px color-mix(in srgb, var(--h-focus, var(--h-accent)) 18%, transparent); }
.hb-form textarea { height: auto; min-height: 72px; padding: 7px 10px; resize: vertical; }
.hb-form select { appearance: none; -webkit-appearance: none; padding-right: 30px; background-image: linear-gradient(45deg, transparent 50%, var(--h-text-muted) 50%), linear-gradient(135deg, var(--h-text-muted) 50%, transparent 50%); background-position: calc(100% - 15px) 50%, calc(100% - 11px) 50%; background-size: 4px 4px; background-repeat: no-repeat; }
/* Where the browser allows it, the open list looks like Hatch's menus. Elsewhere it is the system's, and still works on a published page with no JavaScript */
@supports (appearance:base-select){.hb-form select,.hb-form select::picker(select){appearance:base-select}.hb-form select{align-items:center}.hb-form select::picker-icon{display:none}.hb-form select::picker(select){margin-block:4px;padding:5px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg,10px);background:var(--h-surface-elevated,var(--h-bg));color:var(--h-text);box-shadow:var(--h-shadow-md,0 8px 24px color-mix(in srgb,var(--h-text) 14%,transparent))}.hb-form option{display:flex;align-items:center;gap:10px;min-height:var(--h-menu-item,32px);padding:0 8px;border-radius:var(--h-radius-sm,6px);font-size:var(--h-text-base,14px);outline:none}.hb-form option+option{margin-top:2px}.hb-form option:is(:hover,:focus-visible){background:var(--h-menu-hover,color-mix(in srgb,var(--h-text) 9%,transparent))}.hb-form option::checkmark{order:1;margin-inline-start:auto;color:var(--h-text-muted)}}
.hb-form-sent { margin: 0; font-size: 0.85em; color: var(--h-text-muted); }
.hb-form .hb-button { justify-self: start; }
.hb-form-note { margin: 0; font-size: 0.8em; color: var(--h-text-faint); }
.hb-error { padding: 8px 12px; border-radius: 8px; background: var(--h-surface, var(--h-bg-subtle)); color: var(--h-danger); font-size: 0.85em; }
.hb-custom { margin: calc(1.2em - 4px) -4px; padding: 4px; position: relative; isolation: isolate; contain: paint; }
.hb-custom img { max-width: 100%; }
.hb-custom button[data-hb-scroll]:disabled { opacity: .4; cursor: default; }
.hb-custom button[aria-disabled='true'] { opacity: .5; cursor: default; }
.hb-live-problem { margin: -0.6em 0 1.2em; color: var(--h-text-faint); font-size: 0.85em; }
.hb-web { display: block; position: relative; margin: 1.2em 0; width: 100%; max-width: 100%; border-radius: 10px; overflow: hidden; background: var(--h-surface, var(--h-bg-subtle)); border: 1px solid var(--h-border); }
.hb-web iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
@media (pointer: coarse) { .hb-codegroup { --cg-bar: 44px; } .hb-toc li, .hb-pages li { margin: 0; } .hb-pages a { display: inline-flex; align-items: center; min-height: 44px; } .hb-toc a { display: flex; align-items: center; min-height: 44px; overflow-wrap: anywhere; } .hb-tablist [role=tab], .hb-button { min-height: 44px; } .hb-tablist [role=tab] { min-width: 44px; } .hb-form label.hb-check { min-height: 44px; } }
${VIDEO_CSS}
`
