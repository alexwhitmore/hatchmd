/**
 * Hatch's video player, for videos in a note and on published sites. It works
 * like YouTube's, since that's what people know:
 *
 * - Hold the video, or Space, to play at 2×. Let go to go back.
 * - Up and Down change the volume and show the level.
 * - Left and Right skip 5 seconds. Quick presses add up, to 15 seconds.
 * - Scrubbing shows a frame preview, and the chapter under the pointer.
 * - It picks up where you left off.
 * - On phones a tap shows the controls, and a double-tap on a side skips 10 seconds.
 * - Double-click for full screen, I for picture in picture.
 * - A spinner shows only when loading takes more than 300ms.
 *
 * Keys only work while the player has focus, so typing in a note never
 * reaches it. Published sites get this file as a script (VIDEO_JS, made by
 * scripts/build-video-js.mjs), so it uses nothing outside itself and
 * videoText.ts.
 */

import { type Chapter, formatTime } from './videoText.ts'
import { pageKeys } from './videoPageKeys.ts'

/** How a player starts: where it remembers its place, and its chapters */
export interface VideoOptions {
  /** Where to remember the position, or null to start at the beginning each time */
  resumeKey?: string | null
  chapters?: Chapter[]
}

/** A player made by wireVideo: change its chapters, or take it apart */
export interface VideoPlayer {
  setChapters(chapters: Chapter[]): void
  destroy(): void
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * The player's markup before its script runs: a plain video with the
 * browser's own controls, so a page without scripts still plays it.
 * A span, so it can sit in a paragraph like a picture.
 */
export function videoHtml(src: string, o: { title?: string; width?: number | null; chapters?: Chapter[] } = {}): string {
  const name = o.title || decodeName(src)
  const chapters = o.chapters?.length ? ` data-hb-chapters="${esc(JSON.stringify(o.chapters))}"` : ''
  return `<span class="hb-video" data-hb-video role="group" aria-label="${esc(`Video: ${name}`)}"${o.width ? ` style="width:${o.width}px"` : ''}${chapters}><video src="${esc(src)}" preload="metadata" playsinline controls></video></span>`
}

function decodeName(src: string): string {
  const last = src.split(/[?#]/)[0]!.split('/').pop() ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

// Icons, drawn in the line style of the app's set
const svg = (body: string) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const ICON = {
  play: svg('<path d="M7.5 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8a.8.8 0 0 0-1.2.7z" fill="currentColor"/>'),
  pause: svg('<path d="M8 5v14M16 5v14" stroke-width="3"/>'),
  volume: svg('<path d="M11 5 6.5 9H4v6h2.5l4.5 4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>'),
  muted: svg('<path d="M11 5 6.5 9H4v6h2.5l4.5 4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>'),
  full: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  exitFull: svg('<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>'),
  keys: svg('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8"/>'),
  pip: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="6" height="4" rx=".5" fill="currentColor"/>'),
}

/** A control's name, and the tooltip Hatch's app draws from it (with the key from aria-keyshortcuts) */
function nameControl(b: HTMLElement, label: string) {
  b.setAttribute('aria-label', label)
  b.dataset.tip = label
}

const STORE = 'hatch:video-positions'
/** Enough for every video someone watches. The oldest go first */
const MAX_POSITIONS = 300
function positions(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, number>) : {}
  } catch {
    return {}
  }
}
function savePosition(key: string, t: number | null) {
  try {
    const all = positions()
    delete all[key]
    if (t !== null) all[key] = Math.round(t)
    const keys = Object.keys(all)
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_POSITIONS))) delete all[k]
    localStorage.setItem(STORE, JSON.stringify(all))
  } catch {
    // Storage full or blocked: the video starts at the beginning next time
  }
}

/** A hold this long turns into 2× */
const HOLD_MS = 350
/** Presses closer than this add up */
const BURST_MS = 700
/** Controls hide after this long without moving, while playing */
const IDLE_MS = 2500
/** The spinner waits this long, so quick loads never flash it */
const SPINNER_MS = 300

/** Make a player of a `videoHtml` span. Safe to call twice: the second call returns the first player */
export function wireVideo(box: HTMLElement, o: VideoOptions = {}): VideoPlayer {
  const known = players.get(box)
  if (known) return known
  const video = box.querySelector('video')
  if (!video) return { setChapters() {}, destroy() {} }
  const doc = box.ownerDocument
  const win = doc.defaultView ?? window
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html = '') => {
    const e = doc.createElement(tag)
    e.className = cls
    if (html) e.innerHTML = html
    return e
  }
  const btn = (cls: string, label: string, icon: string, keys = '') => {
    const b = el('button', `hb-video-btn ${cls}`, icon)
    b.type = 'button'
    nameControl(b, label)
    if (keys) b.setAttribute('aria-keyshortcuts', keys)
    return b
  }

  video.controls = false
  video.playsInline = true
  video.tabIndex = -1
  box.tabIndex = 0
  box.classList.add('hb-video-ready', 'paused', 'start')

  const big = btn('hb-video-big', 'Play', ICON.play, 'k')
  const spin = el('span', 'hb-video-spin')
  spin.setAttribute('aria-hidden', 'true')
  const hud = el('span', 'hb-video-hud')
  hud.setAttribute('aria-hidden', 'true')
  const fast = el('span', 'hb-video-fast', '2×')
  fast.setAttribute('aria-hidden', 'true')
  const live = el('span', 'hb-video-live')
  live.setAttribute('aria-live', 'polite')

  const bar = el('span', 'hb-video-bar')
  const track = el('span', 'hb-video-track')
  track.tabIndex = 0
  track.setAttribute('role', 'slider')
  track.setAttribute('aria-label', 'Seek')
  track.setAttribute('aria-valuemin', '0')
  const rail = el('span', 'hb-video-rail')
  const buffered = el('span', 'hb-video-buffered')
  const fill = el('span', 'hb-video-fill')
  const knob = el('span', 'hb-video-knob')
  rail.append(buffered, fill)
  const preview = el('span', 'hb-video-preview')
  preview.setAttribute('aria-hidden', 'true')
  const canvas = el('canvas', 'hb-video-frame')
  canvas.width = 192
  canvas.height = 108
  const previewText = el('span', 'hb-video-preview-text')
  preview.append(canvas, previewText)
  track.append(rail, knob, preview)

  const row = el('span', 'hb-video-row')
  const play = btn('hb-video-play', 'Play', ICON.play, 'k')
  const mute = btn('hb-video-mute', 'Mute', ICON.volume, 'm')
  const time = el('span', 'hb-video-time')
  const now = el('span', 'hb-video-now', '0:00')
  const total = el('span', 'hb-video-total')
  const chapterLabel = el('span', 'hb-video-chapter')
  time.append(now, total, chapterLabel)
  const gap = el('span', 'hb-video-gap')
  const pipOk = !!(doc as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function'
  const pip = btn('hb-video-pip', 'Picture in picture', ICON.pip, 'i')
  const full = btn('hb-video-full', 'Full screen', ICON.full, 'f')
  // Volume: the button mutes, the slider beside it opens on hover, like YouTube's
  const volGroup = el('span', 'hb-video-volume')
  const vol = el('span', 'hb-video-vol')
  vol.tabIndex = 0
  vol.setAttribute('role', 'slider')
  vol.setAttribute('aria-label', 'Volume')
  vol.setAttribute('aria-valuemin', '0')
  vol.setAttribute('aria-valuemax', '100')
  const volRail = el('span', 'hb-video-vol-rail')
  const volFill = el('span', 'hb-video-vol-fill')
  volRail.append(volFill)
  vol.append(volRail)
  volGroup.append(mute, vol)
  const keysBtn = btn('hb-video-keys-btn', 'Keyboard shortcuts', ICON.keys, '?')
  keysBtn.setAttribute('aria-expanded', 'false')
  row.append(play, volGroup, time, gap, keysBtn)
  if (pipOk) row.append(pip)
  row.append(full)
  bar.append(track, row)
  // A soft fade under the controls, so they read on any picture
  const shade = el('span', 'hb-video-shade')
  shade.setAttribute('aria-hidden', 'true')
  // What the keys do, from the button or the ? key
  const keysPanel = el('span', 'hb-video-keys')
  keysPanel.hidden = true
  keysPanel.setAttribute('role', 'note')
  keysPanel.setAttribute('aria-label', 'Keyboard shortcuts')
  const KEYS: [string, string][] = [
    ['Space', 'Play or pause'],
    ['Hold Space', 'Play at 2×'],
    ['← →', 'Back or ahead 5 seconds'],
    ['↑ ↓', 'Volume'],
    ['M', 'Mute'],
    ['F', 'Full screen'],
    ['I', 'Picture in picture'],
    ['0–9', 'Jump to 0% to 90%'],
  ]
  for (const [k, what] of KEYS) {
    const r = el('span', 'hb-video-key-row')
    const kk = el('kbd', 'hb-video-kbd')
    kk.textContent = k
    const w = el('span', 'hb-video-key-what')
    w.textContent = what
    r.append(kk, w)
    keysPanel.append(r)
  }
  box.append(shade, big, spin, hud, fast, keysPanel, bar, live)

  let chapters: Chapter[] = o.chapters ?? []
  try {
    if (!chapters.length && box.dataset.hbChapters) chapters = (JSON.parse(box.dataset.hbChapters) as Chapter[]).filter((c) => Number.isFinite(c.time) && typeof c.title === 'string')
  } catch {}

  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.delete(t)
      fn()
    }, ms)
    timers.add(t)
    return t
  }
  const cancel = (t: ReturnType<typeof setTimeout> | null) => {
    if (t) {
      clearTimeout(t)
      timers.delete(t)
    }
    return null
  }

  const duration = () => (Number.isFinite(video.duration) ? video.duration : 0)
  const chapterAt = (t: number) => {
    let c: Chapter | null = null
    for (const ch of chapters) if (ch.time <= t) c = ch
    return c
  }
  const say = (text: string) => {
    live.textContent = ''
    live.textContent = text
  }

  // -- Drawing --------------------------------------------------------------

  const drawChapters = () => {
    rail.querySelectorAll('.hb-video-mark').forEach((m) => m.remove())
    const d = duration()
    if (!d) return
    for (const c of chapters) {
      if (c.time <= 0 || c.time >= d) continue
      const m = el('span', 'hb-video-mark')
      m.style.left = `${(c.time / d) * 100}%`
      rail.append(m)
    }
  }
  const drawTime = () => {
    const d = duration()
    const t = video.currentTime
    const p = d ? Math.min(1, t / d) : 0
    fill.style.transform = `scaleX(${p})`
    knob.style.left = `${p * 100}%`
    now.textContent = formatTime(t)
    total.textContent = d ? ` / ${formatTime(d)}` : ''
    const c = chapterAt(t)
    chapterLabel.textContent = c ? c.title : ''
    track.setAttribute('aria-valuemax', String(Math.round(d)))
    track.setAttribute('aria-valuenow', String(Math.round(t)))
    track.setAttribute('aria-valuetext', `${formatTime(t)} of ${formatTime(d)}${c ? `, ${c.title}` : ''}`)
    if (video.buffered.length && d) {
      let end = 0
      for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= t + 0.5) end = Math.max(end, video.buffered.end(i))
      buffered.style.transform = `scaleX(${Math.min(1, end / d)})`
    }
  }
  const drawPlaying = () => {
    const paused = video.paused || video.ended
    box.classList.toggle('paused', paused)
    for (const b of [play, big]) {
      b.innerHTML = paused ? ICON.play : ICON.pause
      nameControl(b, paused ? 'Play' : 'Pause')
    }
  }
  const drawVolume = () => {
    const off = video.muted || video.volume === 0
    mute.innerHTML = off ? ICON.muted : ICON.volume
    nameControl(mute, off ? 'Unmute' : 'Mute')
    volFill.style.transform = `scaleX(${off ? 0 : video.volume})`
    vol.setAttribute('aria-valuenow', String(off ? 0 : Math.round(video.volume * 100)))
    vol.setAttribute('aria-valuetext', off ? 'Muted' : `${Math.round(video.volume * 100)}%`)
  }
  const isFull = () => doc.fullscreenElement === box
  const drawFull = () => {
    full.innerHTML = isFull() ? ICON.exitFull : ICON.full
    nameControl(full, isFull() ? 'Exit full screen' : 'Full screen')
    box.classList.toggle('full', isFull())
  }

  // The level, a skip or "2×" in the middle of the picture, for a moment
  let hudTimer: ReturnType<typeof setTimeout> | null = null
  const flash = (html: string, kind: string) => {
    hud.innerHTML = html
    hud.className = `hb-video-hud on ${kind}`
    hudTimer = cancel(hudTimer)
    hudTimer = later(() => hud.classList.remove('on'), 700)
  }

  // -- Controls showing and hiding ------------------------------------------

  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const wake = () => {
    box.classList.remove('idle')
    idleTimer = cancel(idleTimer)
    idleTimer = later(() => {
      if (!video.paused && !box.contains(doc.activeElement === box ? null : doc.activeElement) && !scrubbing) box.classList.add('idle')
    }, IDLE_MS)
  }

  // -- Playing --------------------------------------------------------------

  const toggle = () => {
    if (video.paused || video.ended) void video.play().catch(() => {})
    else video.pause()
  }

  let rateBefore = 1
  let fastOn = false
  const startFast = () => {
    if (fastOn) return
    fastOn = true
    rateBefore = video.playbackRate
    video.playbackRate = 2
    if (video.paused) void video.play().catch(() => {})
    box.classList.add('fast')
    say('Playing at 2 times speed')
  }
  const stopFast = () => {
    if (!fastOn) return
    fastOn = false
    video.playbackRate = rateBefore
    box.classList.remove('fast')
  }

  // Skips that come quickly add up. Keys stop at 15 seconds, taps keep going
  let burst = 0
  let burstTimer: ReturnType<typeof setTimeout> | null = null
  const skip = (by: number, cap: number | null) => {
    const dir = Math.sign(by)
    if (Math.sign(burst) !== dir) burst = 0
    if (cap !== null && Math.abs(burst) >= cap) by = 0
    else if (cap !== null) by = dir * Math.min(Math.abs(by), cap - Math.abs(burst))
    burst += by
    if (by) video.currentTime = Math.max(0, Math.min(duration() || Infinity, video.currentTime + by))
    burstTimer = cancel(burstTimer)
    burstTimer = later(() => (burst = 0), BURST_MS)
    flash(`${burst < 0 ? '−' : '+'}${Math.abs(burst)}s`, burst < 0 ? 'back' : 'ahead')
    say(`${burst < 0 ? 'Back' : 'Ahead'} ${Math.abs(burst)} seconds`)
    drawTime()
  }

  const setVolume = (v: number) => {
    video.volume = Math.round(Math.max(0, Math.min(1, v)) * 100) / 100
    video.muted = video.volume === 0
    const pct = Math.round(video.volume * 100)
    flash(`${video.muted ? ICON.muted : ICON.volume}<span class="hb-video-level"><span style="transform:scaleX(${video.volume})"></span></span><span class="hb-video-pct">${pct}%</span>`, 'volume')
    say(`Volume ${pct}%`)
  }

  const toggleFull = () => {
    if (isFull()) void doc.exitFullscreen?.().catch(() => {})
    else if (box.requestFullscreen) void box.requestFullscreen().catch(() => {})
    // iPhone Safari only puts the video itself in full screen
    else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.()
  }
  const togglePip = () => {
    if (!pipOk) return
    const d = doc as Document & { pictureInPictureElement?: Element | null; exitPictureInPicture?: () => Promise<void> }
    if (d.pictureInPictureElement === video) void d.exitPictureInPicture?.().catch(() => {})
    else void video.requestPictureInPicture().catch(() => {})
  }

  // -- Resume where you left off -------------------------------------------

  const key = o.resumeKey ?? null
  let lastSaved = 0
  const remember = (force = false) => {
    if (!key) return
    const d = duration()
    const t = video.currentTime
    if (!force && Math.abs(t - lastSaved) < 2) return
    lastSaved = t
    // Near the start or the end means "start over" next time
    savePosition(key, t > 5 && (!d || t < d - 5) ? t : null)
  }
  const resume = () => {
    const t = key ? positions()[key] : undefined
    const d = duration()
    if (typeof t === 'number' && t > 5 && (!d || t < d - 5)) {
      video.currentTime = t
      lastSaved = t
    }
  }

  // -- Spinner, after 300ms of waiting --------------------------------------

  let spinTimer: ReturnType<typeof setTimeout> | null = null
  const waiting = () => {
    if (spinTimer || box.classList.contains('loading')) return
    spinTimer = later(() => {
      spinTimer = null
      box.classList.add('loading')
    }, SPINNER_MS)
  }
  const ready = () => {
    spinTimer = cancel(spinTimer)
    box.classList.remove('loading')
  }

  // -- Frame preview while scrubbing ----------------------------------------

  let shadow: HTMLVideoElement | null = null
  let seekingTo: number | null = null
  let wantAt: number | null = null
  const ctx = canvas.getContext('2d')
  const drawFrame = () => {
    if (!shadow) return
    try {
      ctx?.drawImage(shadow, 0, 0, canvas.width, canvas.height)
      preview.classList.add('framed')
    } catch {
      // A video from another site can't be drawn: the time still shows
    }
    seekingTo = null
    if (wantAt !== null && wantAt !== shadow.currentTime) frameAt(wantAt)
  }
  const frameAt = (t: number) => {
    wantAt = t
    if (!shadow) {
      shadow = doc.createElement('video')
      shadow.muted = true
      shadow.preload = 'auto'
      shadow.playsInline = true
      shadow.src = video.currentSrc || video.src
      shadow.addEventListener('seeked', drawFrame)
      shadow.addEventListener('loadeddata', () => wantAt !== null && frameAt(wantAt))
    }
    // One seek at a time: the newest wish goes next
    if (seekingTo !== null || shadow.readyState < 1) return
    seekingTo = t
    wantAt = null
    shadow.currentTime = t
  }

  const timeAtX = (x: number) => {
    const r = rail.getBoundingClientRect()
    return Math.max(0, Math.min(1, (x - r.left) / (r.width || 1))) * duration()
  }
  const showPreview = (x: number) => {
    const d = duration()
    if (!d) return
    const t = timeAtX(x)
    const c = chapterAt(t)
    previewText.textContent = c ? `${formatTime(t)}  ${c.title}` : formatTime(t)
    const r = track.getBoundingClientRect()
    const w = preview.offsetWidth || 192
    preview.style.left = `${Math.max(w / 2, Math.min(r.width - w / 2, x - r.left))}px`
    preview.classList.add('on')
    frameAt(t)
  }
  const hidePreview = () => preview.classList.remove('on')

  let scrubbing = false
  let wasPlaying = false
  track.addEventListener('pointermove', (e) => showPreview(e.clientX))
  track.addEventListener('pointerleave', () => !scrubbing && hidePreview())
  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    track.setPointerCapture(e.pointerId)
    scrubbing = true
    box.classList.add('scrubbing')
    wasPlaying = !video.paused
    video.pause()
    video.currentTime = timeAtX(e.clientX)
    showPreview(e.clientX)
    drawTime()
    track.focus({ preventScroll: true })
  })
  track.addEventListener('pointermove', (e) => {
    if (!scrubbing) return
    video.currentTime = timeAtX(e.clientX)
    drawTime()
  })
  const endScrub = () => {
    if (!scrubbing) return
    scrubbing = false
    box.classList.remove('scrubbing')
    hidePreview()
    if (wasPlaying) void video.play().catch(() => {})
    wake()
  }
  track.addEventListener('pointerup', endScrub)
  track.addEventListener('pointercancel', endScrub)

  // -- Pointer on the picture -----------------------------------------------

  let holdTimer: ReturnType<typeof setTimeout> | null = null
  let held = false
  let lastTap = 0
  let tapSide = 0
  const onStage = (e: Event) => {
    const t = e.target as Element
    return t === box || t === video || t === hud || t === fast
  }
  box.addEventListener('pointerdown', (e) => {
    wake()
    if (!onStage(e) || e.button !== 0) return
    held = false
    holdTimer = cancel(holdTimer)
    holdTimer = later(() => {
      held = true
      startFast()
    }, HOLD_MS)
  })
  const release = () => {
    holdTimer = cancel(holdTimer)
    if (held) stopFast()
  }
  box.addEventListener('pointerup', (e) => {
    const wasHeld = held
    release()
    if (!onStage(e) || wasHeld || e.button !== 0) return
    if (e.pointerType === 'mouse') return toggle()
    // A finger: a tap shows the controls, a double-tap on a side skips 10 seconds
    const r = box.getBoundingClientRect()
    const x = (e.clientX - r.left) / (r.width || 1)
    const side = x < 0.4 ? -1 : x > 0.6 ? 1 : 0
    const at = Date.now()
    if (side && at - lastTap < 300 && side === tapSide) {
      skip(side * 10, null)
      lastTap = at
      return
    }
    lastTap = at
    tapSide = side
    if (box.classList.contains('idle') || box.classList.contains('touch-hidden')) {
      box.classList.remove('touch-hidden')
      wake()
    } else if (!video.paused) box.classList.add('touch-hidden', 'idle')
  })
  box.addEventListener('pointercancel', release)
  box.addEventListener('pointerleave', (e) => {
    release()
    if (e.pointerType === 'mouse' && !video.paused) box.classList.add('idle')
  })
  box.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && wake())
  // Double-click is for a mouse. A finger's double-tap skips instead
  let lastPointer = 'mouse'
  box.addEventListener('pointerdown', (e) => (lastPointer = e.pointerType), true)
  box.addEventListener('dblclick', (e) => {
    if (!onStage(e) || lastPointer !== 'mouse') return
    e.preventDefault()
    toggleFull()
  })
  // A long press on a phone would open the video's menu
  box.addEventListener('contextmenu', (e) => {
    if (held) e.preventDefault()
  })

  big.addEventListener('click', toggle)
  play.addEventListener('click', toggle)
  mute.addEventListener('click', () => {
    video.muted = !video.muted
    if (!video.muted && video.volume === 0) video.volume = 0.5
  })
  pip.addEventListener('click', togglePip)
  full.addEventListener('click', toggleFull)

  const showKeys = (on: boolean) => {
    keysPanel.hidden = !on
    keysBtn.setAttribute('aria-expanded', String(on))
    box.classList.toggle('keys-open', on)
  }
  keysBtn.addEventListener('click', () => showKeys(keysPanel.hidden === true))
  keysPanel.addEventListener('pointerup', () => showKeys(false))

  // Dragging the volume slider, or its keys
  const volAt = (x: number) => {
    const r = volRail.getBoundingClientRect()
    return Math.max(0, Math.min(1, (x - r.left) / (r.width || 1)))
  }
  let volDrag = false
  vol.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    vol.setPointerCapture(e.pointerId)
    volDrag = true
    vol.focus({ preventScroll: true })
    video.volume = volAt(e.clientX)
    video.muted = video.volume === 0
  })
  vol.addEventListener('pointermove', (e) => {
    if (!volDrag) return
    video.volume = volAt(e.clientX)
    video.muted = video.volume === 0
  })
  const volEnd = () => (volDrag = false)
  vol.addEventListener('pointerup', volEnd)
  vol.addEventListener('pointercancel', volEnd)

  // Any press on the player gives it the keys, until you click back into the note.
  // (Safari doesn't focus a pressed button, so the player takes focus itself)
  box.addEventListener(
    'pointerdown',
    () => {
      if (!box.contains(doc.activeElement)) box.focus({ preventScroll: true })
    },
    true,
  )

  // -- Keys, only while the player has focus --------------------------------

  let spaceTimer: ReturnType<typeof setTimeout> | null = null
  let spaceDown = false
  const keydown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const onButton = (e.target as Element).closest?.('button')
    const k = e.key
    let done = true
    if (k === ' ' || k === 'k' || k === 'K') {
      // A focused button presses itself on Space
      if (onButton && k === ' ') return
      if (k === ' ') {
        if (!e.repeat && !spaceDown) {
          spaceDown = true
          spaceTimer = later(() => {
            spaceTimer = null
            startFast()
          }, HOLD_MS)
        }
      } else toggle()
    } else if ((k === 'ArrowLeft' || k === 'ArrowRight') && e.target === vol) setVolume((video.muted ? 0 : video.volume) + (k === 'ArrowRight' ? 0.1 : -0.1))
    else if (k === 'ArrowLeft' || k === 'ArrowRight') skip(k === 'ArrowLeft' ? -5 : 5, 15)
    else if (k === 'ArrowUp' || k === 'ArrowDown') setVolume((video.muted ? 0 : video.volume) + (k === 'ArrowUp' ? 0.1 : -0.1))
    else if (k === 'Home' && e.target === track) video.currentTime = 0
    else if (k === 'End' && e.target === track) video.currentTime = duration()
    else if (k === 'f' || k === 'F') toggleFull()
    else if (k === 'i' || k === 'I') togglePip()
    else if (k === 'm' || k === 'M') mute.click()
    else if (k === '?' || (k === '/' && e.shiftKey)) showKeys(keysPanel.hidden === true)
    else if (k === 'Escape' && !keysPanel.hidden) showKeys(false)
    else if (/^[0-9]$/.test(k) && duration()) video.currentTime = (Number(k) / 10) * duration()
    else done = false
    if (done) {
      e.preventDefault()
      e.stopPropagation()
      wake()
    }
  }
  const keyup = (e: KeyboardEvent) => {
    if (e.key !== ' ' || !spaceDown) return
    spaceDown = false
    e.preventDefault()
    if (spaceTimer) {
      spaceTimer = cancel(spaceTimer)
      toggle()
    } else stopFast()
  }
  box.addEventListener('keydown', keydown)
  box.addEventListener('keyup', keyup)
  // Focus leaving mid-hold must not leave it fast
  box.addEventListener('focusout', (e) => {
    if (box.contains(e.relatedTarget as Node | null)) return
    spaceDown = false
    spaceTimer = cancel(spaceTimer)
    stopFast()
  })
  box.addEventListener('focusin', wake)

  // K from anywhere on the page, not only from the player (videoPageKeys.ts)
  const page = pageKeys(box, toggle)

  // -- The video's own events -----------------------------------------------

  const on = <K extends keyof HTMLMediaElementEventMap>(type: K, fn: () => void) => video.addEventListener(type, fn)
  on('loadedmetadata', () => {
    resume()
    drawChapters()
    drawTime()
  })
  on('timeupdate', () => {
    drawTime()
    if (!video.paused) remember()
  })
  on('progress', drawTime)
  on('durationchange', () => {
    drawChapters()
    drawTime()
  })
  on('play', () => {
    page.played()
    // The big play button goes away: its focus stays with the player, so the keys keep working
    if (doc.activeElement === big) box.focus({ preventScroll: true })
    box.classList.remove('start')
    drawPlaying()
    wake()
  })
  on('pause', () => {
    drawPlaying()
    box.classList.remove('idle', 'touch-hidden')
    remember(true)
  })
  on('ended', () => {
    drawPlaying()
    if (key) savePosition(key, null)
  })
  on('volumechange', drawVolume)
  on('waiting', waiting)
  on('seeking', waiting)
  on('stalled', () => !video.paused && waiting())
  on('playing', ready)
  on('canplay', ready)
  on('seeked', ready)
  on('error', ready)
  doc.addEventListener('fullscreenchange', drawFull)
  const leave = () => remember(true)
  win.addEventListener('pagehide', leave)

  drawPlaying()
  drawVolume()
  drawTime()
  if (video.readyState >= 1) {
    resume()
    drawChapters()
    drawTime()
  }

  const player: VideoPlayer = {
    setChapters(next) {
      chapters = next
      drawChapters()
      drawTime()
    },
    destroy() {
      remember(true)
      for (const t of timers) clearTimeout(t)
      timers.clear()
      doc.removeEventListener('fullscreenchange', drawFull)
      win.removeEventListener('pagehide', leave)
      if (shadow) {
        shadow.removeAttribute('src')
        shadow.load()
      }
      players.delete(box)
      page.remove()
    },
  }
  players.set(box, player)
  return player
}

const players = new WeakMap<HTMLElement, VideoPlayer>()

/** Every player on a published page. Positions are remembered per page and video */
export function wireVideos(root: Document | HTMLElement = document): void {
  root.querySelectorAll<HTMLElement>('[data-hb-video]').forEach((box) => {
    const src = box.querySelector('video')?.getAttribute('src') ?? ''
    wireVideo(box, { resumeKey: `site:${location.pathname}#${src}` })
  })
}
