/** Wider than this, a sketch that flows right also brings a version that flows down, shown on narrow screens */
export const SKETCH_NARROW = 520

/**
 * Styles for sketches. Lines use the theme's colors through currentColor, so a sketch
 * follows light and dark without drawing again. Each stroke draws itself in
 * (pathLength 1, dash offset 1 to 0) after its own delay, unless the reader
 * asked for less motion.
 */
export const SKETCH_CSS = `
.hb-sketch { margin: 1.2em 0; container-type: inline-size; color: var(--h-text); }
.hb-sketch svg { display: block; max-width: 100%; height: auto; overflow: visible; }
.hb-sketch path { fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; }
.hb-sketch .hb-sk-ink { stroke-width: 1.8; }
.hb-sketch .hb-sk-thin { stroke-width: 1.2; stroke-opacity: 0.6; }
.hb-sketch .hb-sk-text { stroke-width: 1.7; }
.hb-sketch .hb-sk-line { color: var(--h-text-muted); stroke-width: 1.6; }
.hb-sketch .hb-sk-note { color: var(--h-text-muted); stroke-width: 1.5; }
.hb-sketch .hb-sk-fill { color: var(--h-accent); stroke-width: 1.6; stroke-opacity: 0.85; }
.hb-sketch text { fill: currentColor; font: 500 15px var(--h-font-ui, system-ui, sans-serif); text-anchor: middle; dominant-baseline: central; }
.hb-sketch text.hb-sk-note { fill: var(--h-text-muted); font-size: 13px; }
.hb-sketch.hb-sk-both > .hb-sk-down { display: none; }
.hb-sketch .hb-sk-alt { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@container (max-width: ${SKETCH_NARROW}px) {
  .hb-sketch.hb-sk-both > .hb-sk-right { display: none; }
  .hb-sketch.hb-sk-both > .hb-sk-down { display: block; }
}
@keyframes hb-sk-draw { from { stroke-dashoffset: 1; opacity: 0; } 1% { opacity: 1; } to { stroke-dashoffset: 0; opacity: 1; } }
@keyframes hb-sk-show { from { opacity: 0; } to { opacity: 1; } }
@media screen and (prefers-reduced-motion: no-preference) {
  .hb-sketch:not(.hb-sk-still) path[style] { stroke-dasharray: 1 2; animation: hb-sk-draw var(--t, 0.3s) cubic-bezier(0.3, 0.1, 0.3, 1) var(--d, 0s) both; }
  .hb-sketch .hb-sk-fill[style] { animation-timing-function: linear; }
  .hb-sketch:not(.hb-sk-still) text[style] { animation: hb-sk-show var(--t, 0.25s) ease-out var(--d, 0s) both; }
  .hb-sketch[data-hb-later] :is(path, text) { animation-play-state: paused; }
  .hb-sketch:not(.hb-sk-still) .hb-sk-done[style] { animation: none; stroke-dasharray: none; }
}
`

/**
 * Published pages: a sketch below the fold waits to draw until it scrolls into view.
 * Hand-written script text, like the other block scripts.
 */
export const SKETCH_JS = `(()=>{if(typeof IntersectionObserver==='undefined')return;const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){e.target.removeAttribute('data-hb-later');io.unobserve(e.target)}});document.querySelectorAll('.hb-sketch').forEach(f=>{const r=f.getBoundingClientRect();if(r.top>innerHeight||r.bottom<0){f.setAttribute('data-hb-later','');io.observe(f)}})})();`
