/**
 * Web embeds: `![](https://youtu.be/…)` shows the video, the way Obsidian does
 * it. Only known providers get a frame. Anything else stays an image or a link.
 */

/** A recognised web embed, ready to draw as a frame. */
export interface WebEmbed {
  /** Which service it is, for example "youtube" */
  provider: string
  /** The address the frame loads */
  src: string
  /** Width over height, or a fixed height in pixels */
  aspect: number | null
  /** Fixed height in pixels, when the provider has no fixed shape */
  height: number | null
  /** What a person sees before the frame loads */
  label: string
}

/** Every origin a frame may load from. Hosts add these to their frame-src. */
export const EMBED_ORIGINS = [
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
  'https://www.loom.com',
  'https://embed.figma.com',
  'https://www.figma.com',
  'https://maps.google.com',
  'https://www.google.com',
  'https://codepen.io',
  'https://open.spotify.com',
]

/** The fetch directives a demo frame loads its own files under */
const FETCH = /^(script|style|img|media|font|connect|frame)-src$/

/**
 * The policy for a demo page (frames/): its own site may frame it, and it runs sandboxed.
 * A sandboxed page has an opaque origin, and Safari matches no 'self' source in one, so a
 * frame whose policy says only 'self' loads none of its scripts or styles there and stays
 * blank. Every fetch directive names the site's origin next to 'self', so the frame's own
 * files load in every browser. Without an origin the frame works everywhere but Safari.
 */
export function frameCsp(csp: string, origin?: string): string {
  const named = origin && /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(origin) ? origin : null
  const parts = csp.split(';').map((d) => {
    const [name = '', ...sources] = d.trim().split(/\s+/)
    if (name === 'frame-ancestors') return "frame-ancestors 'self'"
    if (named && FETCH.test(name) && sources.includes("'self'") && !sources.includes(named)) sources.splice(sources.indexOf("'self'") + 1, 0, named)
    return [name, ...sources].join(' ')
  })
  return `${parts.join('; ')}${/(^|;)\s*sandbox\b/.test(csp) ? '' : '; sandbox allow-scripts allow-forms'}`
}

const id = (s: string | null | undefined, re = /^[\w-]{3,64}$/) => (s && re.test(s) ? s : null)

/** Recognise a web address as an embed from a known provider, or return null so it stays a link. */
export function webEmbed(raw: string): WebEmbed | null {
  // A malformed address (bad % escapes, say) is just not an embed
  try {
    return parse(raw)
  } catch {
    return null
  }
}

function parse(raw: string): WebEmbed | null {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.replace(/^(www|m|music)\./, '')
  const parts = u.pathname.split('/').filter(Boolean)

  if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    const v = host === 'youtu.be' ? id(parts[0]) : parts[0] === 'watch' ? id(u.searchParams.get('v')) : ['embed', 'shorts', 'live', 'v'].includes(parts[0] ?? '') ? id(parts[1]) : null
    if (!v) return null
    const t = u.searchParams.get('t') ?? u.searchParams.get('start')
    const secs = t ? seconds(t) : 0
    return {
      provider: 'YouTube',
      src: `https://www.youtube-nocookie.com/embed/${v}${secs ? `?start=${secs}` : ''}`,
      aspect: parts[0] === 'shorts' ? 9 / 16 : 16 / 9,
      height: null,
      label: 'YouTube video',
    }
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const i = parts.findIndex((p) => /^\d{3,15}$/.test(p))
    const v = i >= 0 ? parts[i]! : null
    // Unlisted videos carry a hash after the id: vimeo.com/123/abc
    const h = id(parts[i + 1] ?? u.searchParams.get('h'), /^[a-f0-9]{6,20}$/)
    return v ? { provider: 'Vimeo', src: `https://player.vimeo.com/video/${v}${h ? `?h=${h}` : ''}`, aspect: 16 / 9, height: null, label: 'Vimeo video' } : null
  }
  if (host === 'loom.com' && (parts[0] === 'share' || parts[0] === 'embed')) {
    const v = id(parts[1], /^[a-f0-9]{16,64}$/i)
    return v ? { provider: 'Loom', src: `https://www.loom.com/embed/${v}`, aspect: 16 / 9, height: null, label: 'Loom video' } : null
  }
  if (host === 'figma.com' && ['file', 'design', 'proto', 'board', 'slides'].includes(parts[0] ?? '') && id(parts[1], /^[\w]{8,64}$/)) {
    return { provider: 'Figma', src: `https://www.figma.com/embed?embed_host=hatch&url=${encodeURIComponent(u.href)}`, aspect: 4 / 3, height: null, label: 'Figma file' }
  }
  if ((host === 'google.com' && parts[0] === 'maps') || host === 'maps.google.com') {
    const q = u.searchParams.get('q') ?? (parts[1] === 'place' || parts[1] === 'search' ? decodeURIComponent(parts[2] ?? '').replace(/\+/g, ' ') : null)
    return q ? { provider: 'Google Maps', src: `https://maps.google.com/maps?q=${encodeURIComponent(q)}&output=embed`, aspect: 4 / 3, height: null, label: `Map of ${q}` } : null
  }
  if (host === 'codepen.io' && parts[1] === 'pen' && id(parts[0]) && id(parts[2])) {
    return { provider: 'CodePen', src: `https://codepen.io/${parts[0]}/embed/${parts[2]}?default-tab=result`, aspect: null, height: 420, label: 'CodePen' }
  }
  if (host === 'open.spotify.com' && ['track', 'album', 'playlist', 'episode', 'show', 'artist'].includes(parts[0] ?? '') && id(parts[1], /^[A-Za-z0-9]{10,40}$/)) {
    return {
      provider: 'Spotify',
      src: `https://open.spotify.com/embed/${parts[0]}/${parts[1]}`,
      aspect: null,
      height: parts[0] === 'track' || parts[0] === 'episode' ? 152 : 352,
      label: `Spotify ${parts[0]}`,
    }
  }
  return null
}

/** "1h2m3s", "90" or "1:30" as seconds */
function seconds(t: string): number {
  if (/^\d+$/.test(t)) return Number(t)
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t)
  if (m && (m[1] || m[2] || m[3])) return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
  const c = t.split(':').map(Number)
  return c.every((x) => Number.isFinite(x)) ? c.reduce((a, b) => a * 60 + b, 0) : 0
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The frame, for published pages. Sandboxed, lazy, and without the page's address as referrer path */
export function webEmbedHtml(e: WebEmbed, title: string): string {
  return `<span class="hb-web" style="${webEmbedSize(e)}"><iframe src="${esc(e.src)}" title="${esc(title || e.label)}" loading="lazy" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation allow-forms" allow="fullscreen; picture-in-picture; encrypted-media; clipboard-write" referrerpolicy="strict-origin-when-cross-origin"></iframe></span>`
}

/** The frame's size as inline CSS: tall videos stay narrow */
export function webEmbedSize(e: WebEmbed): string {
  if (!e.aspect) return `height:${e.height}px`
  return `aspect-ratio:${e.aspect.toFixed(4)}${e.aspect < 1 ? ';max-width:340px' : ''}`
}
