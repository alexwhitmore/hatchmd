import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildVideoJs, file, source } from '../../../scripts/build-video-js.mjs'
import { videoHtml } from './videoMarkup.ts'
import { formatTime, parseChapters, parseTime, VIDEO_FILE, videoType } from './videoText.ts'

describe('video player', () => {
  it('reads times', () => {
    expect(parseTime('0:00')).toBe(0)
    expect(parseTime('4:20')).toBe(260)
    expect(parseTime('1:05:03')).toBe(3903)
    expect(parseTime('4:61')).toBeNull()
    expect(parseTime('soon')).toBeNull()
    expect(formatTime(3903)).toBe('1:05:03')
    expect(formatTime(7.9)).toBe('0:07')
    expect(formatTime(Number.NaN)).toBe('0:00')
  })

  it('reads chapters the way YouTube does', () => {
    expect(parseChapters('0:00 Intro\n1:20 Setup\n- 2:05 - Wiring')).toEqual([
      { time: 0, title: 'Intro' },
      { time: 80, title: 'Setup' },
      { time: 125, title: 'Wiring' },
    ])
    // Not from the start, out of order, one line, or other text: no chapters
    expect(parseChapters('0:10 Intro\n1:20 Setup')).toEqual([])
    expect(parseChapters('0:00 Intro\n0:00 Again')).toEqual([])
    expect(parseChapters('0:00 Intro')).toEqual([])
    expect(parseChapters('0:00 Intro\nSome words')).toEqual([])
  })

  it('knows video files', () => {
    expect(VIDEO_FILE.test('clip.MP4')).toBe(true)
    expect(VIDEO_FILE.test('clip.mov')).toBe(true)
    expect(VIDEO_FILE.test('clip.png')).toBe(false)
    expect(videoType('a/clip.mov')).toBe('video/quicktime')
    expect(videoType('clip.webm')).toBe('video/webm')
  })

  it('plays without its script, and escapes what it is given', () => {
    const html = videoHtml('Note.assets/a "b".mp4', { width: 400, chapters: [{ time: 0, title: '<x>' }] })
    expect(html).toContain('controls')
    expect(html).toContain('aria-label="Video: a &quot;b&quot;.mp4"')
    expect(html).toContain('style="width:400px"')
    expect(html).not.toContain('<x>')
  })

  it("the sites' script is built from the current player", () => {
    expect(readFileSync(file, 'utf8'), 'run node scripts/build-video-js.mjs').toBe(source(buildVideoJs()))
  })
})
