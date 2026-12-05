/**
 * The player's looks. Sites and notes share them, like the rest of BLOCKS_CSS.
 * The box is always 16:9, so nothing on the page moves when the video loads.
 */
export const VIDEO_CSS = `
.hb-video { --hb-video-bg: #000; --hb-video-scrim: rgb(0 0 0 / 0.55); --hb-video-panel: rgb(20 20 20 / 0.86); --hb-video-fade: linear-gradient(to top, rgb(0 0 0 / 0.62), rgb(0 0 0 / 0.3) 55%, rgb(0 0 0 / 0)); --hb-video-ink: var(--h-on-image, #fff); display: block; position: relative; margin: 1em 0; width: 100%; max-width: 100%; aspect-ratio: 16 / 9; border-radius: 10px; overflow: hidden; background: var(--hb-video-bg); color: var(--hb-video-ink); line-height: 1; font-size: var(--h-text-ui, 13px); user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
.hb-video:focus-visible { outline: 2px solid var(--h-focus, var(--h-accent)); outline-offset: 2px; }
.hb-video video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; display: block; background: var(--hb-video-bg); }
.hb-video.full { border-radius: 0; aspect-ratio: auto; width: 100% !important; height: 100%; }
.hb-video.idle { cursor: none; }
.hb-video.start video { opacity: .6; }
.hb-video-shade { position: absolute; left: 0; right: 0; bottom: 0; height: 112px; max-height: 70%; background: var(--hb-video-fade); pointer-events: none; transition: opacity var(--h-dur-2, 160ms) var(--h-ease, ease); }
.hb-video-btn { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 36px; height: 36px; padding: 0; border: 0; border-radius: var(--h-radius-sm, 6px); background: transparent; color: var(--hb-video-ink); opacity: .88; cursor: pointer; transition: opacity var(--h-dur-1, 100ms) var(--h-ease, ease), transform var(--h-dur-1, 100ms) var(--h-ease, ease); }
.hb-video-btn:active { transform: scale(.97); }
.hb-video-btn:focus-visible { outline: 2px solid var(--hb-video-ink); outline-offset: -2px; opacity: 1; }
.hb-video-btn[aria-expanded=true] { opacity: 1; }
@media (hover: hover) and (pointer: fine) { .hb-video-btn:hover { opacity: 1; } }
.hb-video-big { position: absolute; left: 50%; top: 50%; width: 88px; height: 88px; margin: -44px 0 0 -44px; display: none; opacity: .95; }
.hb-video-big svg { width: 56px; height: 56px; }
.hb-video.start .hb-video-big { display: inline-flex; }
.hb-video.start :is(.hb-video-bar, .hb-video-shade) { opacity: 0; pointer-events: none; }
.hb-video.start:is(:hover, :focus-within) :is(.hb-video-bar, .hb-video-shade) { opacity: 1; }
.hb-video.start:is(:hover, :focus-within) .hb-video-bar { pointer-events: auto; }
.hb-video-bar { position: absolute; left: 0; right: 0; bottom: 0; display: flex; flex-direction: column; padding: 0 10px 4px; transition: opacity var(--h-dur-2, 160ms) var(--h-ease, ease); }
.hb-video.idle :is(.hb-video-bar, .hb-video-shade) { opacity: 0; pointer-events: none; transition-timing-function: var(--h-ease-exit, ease-in); }
.hb-video-track { position: relative; display: block; height: 16px; margin: 0 4px; cursor: pointer; touch-action: none; }
.hb-video-track:focus-visible { outline: 2px solid var(--hb-video-ink); outline-offset: 2px; border-radius: 2px; }
.hb-video-rail { position: absolute; left: 0; right: 0; top: 7px; height: 3px; border-radius: 2px; overflow: hidden; background: color-mix(in srgb, var(--hb-video-ink) 28%, transparent); transition: transform var(--h-dur-1, 100ms) var(--h-ease, ease); }
.hb-video-track:hover .hb-video-rail, .hb-video.scrubbing .hb-video-rail { transform: scaleY(1.67); }
.hb-video-buffered, .hb-video-fill { position: absolute; inset: 0; transform-origin: left; transform: scaleX(0); }
.hb-video-buffered { background: color-mix(in srgb, var(--hb-video-ink) 30%, transparent); }
.hb-video-fill { background: var(--hb-video-ink); }
.hb-video-mark { position: absolute; top: 0; bottom: 0; width: 3px; margin-left: -1px; background: var(--hb-video-bg); }
.hb-video-knob { position: absolute; top: 2px; width: 13px; height: 13px; margin-left: -6.5px; border-radius: 50%; background: var(--hb-video-ink); transform: scale(0); transition: transform var(--h-dur-1, 100ms) var(--h-ease, ease); }
.hb-video-track:is(:hover, :focus-visible) .hb-video-knob, .hb-video.scrubbing .hb-video-knob { transform: scale(1); }
.hb-video-preview { position: absolute; bottom: 22px; left: 0; display: none; flex-direction: column; align-items: center; gap: 6px; transform: translateX(-50%); pointer-events: none; }
.hb-video-preview.on { display: flex; }
.hb-video-frame { display: none; width: 160px; height: 90px; border-radius: var(--h-radius-sm, 6px); border: 2px solid var(--hb-video-ink); background: var(--hb-video-bg); }
.hb-video-preview.framed .hb-video-frame { display: block; }
.hb-video-preview-text { padding: 4px 8px; border-radius: var(--h-radius-xs, 4px); background: var(--hb-video-panel); font-variant-numeric: tabular-nums; white-space: pre; max-width: 240px; overflow: hidden; text-overflow: ellipsis; }
.hb-video-row { display: flex; align-items: center; gap: 2px; min-width: 0; height: 40px; }
.hb-video-volume { display: flex; align-items: center; }
.hb-video-vol { display: block; position: relative; width: 0; height: 36px; overflow: hidden; cursor: pointer; touch-action: none; transition: width var(--h-dur-2, 160ms) var(--h-ease, ease); }
.hb-video-volume:is(:hover, :focus-within) .hb-video-vol, .hb-video-vol:focus-visible { width: 64px; overflow: visible; }
.hb-video-vol:focus-visible { outline: 2px solid var(--hb-video-ink); outline-offset: -2px; border-radius: var(--h-radius-xs, 4px); }
.hb-video-vol-rail { position: absolute; left: 4px; right: 8px; top: 16px; height: 3px; border-radius: 2px; overflow: hidden; background: color-mix(in srgb, var(--hb-video-ink) 28%, transparent); }
.hb-video-vol-fill { position: absolute; inset: 0; background: var(--hb-video-ink); transform-origin: left; transform: scaleX(1); }
.hb-video-time { display: flex; align-items: center; min-width: 0; margin-left: 8px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.hb-video-now, .hb-video-total { white-space: pre; }
.hb-video-total { opacity: .7; }
.hb-video-chapter { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.hb-video-chapter:not(:empty)::before { content: '·'; margin: 0 6px; opacity: .7; }
.hb-video-gap { flex: 1; }
.hb-video-hud, .hb-video-fast { position: absolute; left: 50%; display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: var(--h-radius, 8px); background: var(--hb-video-panel); font-size: var(--h-text-md, 15px); font-variant-numeric: tabular-nums; transform: translateX(-50%); opacity: 0; pointer-events: none; transition: opacity var(--h-dur-2, 160ms) var(--h-ease-exit, ease-in); }
.hb-video-hud { top: 50%; margin-top: -20px; }
.hb-video-hud.back { left: 25%; }
.hb-video-hud.ahead { left: 75%; }
.hb-video-hud.on, .hb-video.fast .hb-video-fast { opacity: 1; transition-duration: var(--h-dur-1, 100ms); }
.hb-video-fast { top: 12px; }
.hb-video-level { display: block; width: 80px; height: 4px; border-radius: 2px; overflow: hidden; background: color-mix(in srgb, var(--hb-video-ink) 28%, transparent); }
.hb-video-level > span { display: block; height: 100%; background: var(--hb-video-ink); transform-origin: left; }
.hb-video-pct { min-width: 4ch; text-align: right; }
.hb-video-keys { position: absolute; right: 12px; bottom: 56px; display: grid; grid-template-columns: auto auto; gap: 6px 14px; padding: 12px 14px; border-radius: var(--h-radius-lg, 10px); background: var(--hb-video-panel); max-height: calc(100% - 72px); overflow: auto; }
.hb-video-keys[hidden] { display: none; }
.hb-video-key-row { display: contents; }
.hb-video .hb-video-kbd { justify-self: start; min-width: 0; height: auto; margin: 0; padding: 2px 6px; border-radius: var(--h-radius-xs, 4px); border: 1px solid color-mix(in srgb, var(--hb-video-ink) 35%, transparent); background: none; box-shadow: none; color: inherit; font: inherit; font-size: var(--h-text-sm, 12px); line-height: 1.3; white-space: nowrap; }
.hb-video-key-what { align-self: center; white-space: nowrap; }
.hb-video-spin { position: absolute; left: 50%; top: 50%; width: 40px; height: 40px; margin: -20px 0 0 -20px; border-radius: 50%; border: 3px solid color-mix(in srgb, var(--hb-video-ink) 30%, transparent); border-top-color: var(--hb-video-ink); display: none; animation: hb-video-spin .8s linear infinite; pointer-events: none; }
.hb-video.loading .hb-video-spin { display: block; }
.hb-video.loading .hb-video-big { display: none; }
@keyframes hb-video-spin { to { transform: rotate(360deg); } }
.hb-video-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (pointer: coarse) { .hb-video-btn { width: 44px; height: 44px; } .hb-video-row { height: 48px; } .hb-video-track { height: 24px; } .hb-video-rail { top: 10px; } .hb-video-knob { top: 5px; } .hb-video-vol, .hb-video-keys-btn { display: none; } }
@media (max-width: 480px) { .hb-video-chapter { display: none; } }
@media (prefers-reduced-motion: reduce) { .hb-video-spin { animation: none; } .hb-video *, .hb-video-bar { transition: none !important; } }
`
