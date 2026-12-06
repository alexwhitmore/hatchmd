/**
 * The video player's markup before its script runs. Apart from the player
 * (video.ts), so an editor can draw a video at once and load the player later.
 */

import type { Chapter } from './videoText.ts'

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
