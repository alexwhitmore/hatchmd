/**
 * Video files, times and chapters as text: what a note writes about a video.
 * The player in video.ts reads them.
 */

/** A chapter: where it starts, in seconds, and its title */
export interface Chapter {
  time: number
  title: string
}

/** Files the player plays */
export const VIDEO_FILE = /\.(mp4|m4v|mov|webm|ogv)$/i

/** The type a video file is served as */
export function videoType(path: string): string {
  const ext = /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ''
  return ext === 'mov' ? 'video/quicktime' : ext === 'ogv' ? 'video/ogg' : ext === 'm4v' ? 'video/mp4' : `video/${ext}`
}

/** "1:05:03", "4:20" or "0:07" as seconds. Null when it isn't a time */
export function parseTime(t: string): number | null {
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(t.trim())
  if (!m || Number(m[3]) > 59 || (m[1] && Number(m[2]) > 59)) return null
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

/** Seconds as "1:05:03" or "4:20" */
export function formatTime(s: number): string {
  const t = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const sec = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/**
 * Chapters written under a video, the way YouTube reads them from a
 * description: lines that start with a time, the first at 0:00, in order.
 * "0:00 Intro", "- 1:20 Setup" and "2:05 - Wiring" all work. Anything else
 * gives no chapters.
 */
export function parseChapters(text: string): Chapter[] {
  const out: Chapter[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const m = /^(?:[-*+]\s+|\d+[.)]\s+)?\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\s*(?:[-–—:|·]\s*)?(.+)$/.exec(line)
    const time = m ? parseTime(m[1]!) : null
    if (!m || time === null) return []
    if (out.length && time <= out[out.length - 1]!.time) return []
    out.push({ time, title: m[2]!.trim() })
  }
  return out.length >= 2 && out[0]!.time === 0 ? out : []
}
