import { describe, expect, it } from 'vitest'
import { areaOf, buildMap, nameList, type MapNote, type Touch } from './map.ts'

const NOW = new Date(2026, 11, 10, 15, 0).getTime()
const H = 3_600_000
const DAY = 24 * H
const note = (path: string, mtime = NOW - 60 * DAY, frontmatter: Record<string, unknown> = {}): MapNote => ({ path, title: path.split('/').pop()!.replace(/\.md$/, ''), frontmatter, mtime })

describe('attention map', () => {
  it('names the area that led, the agents’ part and the areas that got none', () => {
    const notes = [note('Work/Plan.md'), note('Work/Launch.md'), note('Health/Run.md'), note('Family/Trip.md'), note('Archive/Old.md')]
    const touches: Touch[] = [
      { path: 'Work/Plan.md', at: NOW - 2 * H, by: 'you' },
      { path: 'Work/Plan.md', at: NOW - 30 * H, by: 'you' },
      { path: 'Work/Launch.md', at: NOW - 3 * DAY, by: 'agent', agent: 'claude-code' },
    ]
    const m = buildMap({ notes, touches, now: NOW, days: 7, who: 'all' })
    expect(m.areas.map((a) => [a.name, a.score, a.you, a.agents])).toEqual([['Work', 3, 2, 1]])
    // Archives are never called neglected
    expect(m.quiet).toEqual(['Family', 'Health'])
    expect(m.summary).toBe('All of your week went to Work. Agents did 33% of all the work. Nothing happened in Family and Health.')
  })

  it('splits the work by who, and says it from the agents’ side', () => {
    const notes = [note('Work/A.md'), note('Home/B.md')]
    const touches: Touch[] = [
      { path: 'Work/A.md', at: NOW - H, by: 'agent', agent: 'codex' },
      { path: 'Home/B.md', at: NOW - 3 * H, by: 'you' },
    ]
    const agents = buildMap({ notes, touches, now: NOW, days: 7, who: 'agents' })
    expect(agents.areas.map((a) => a.name)).toEqual(['Work'])
    expect(agents.summary).toBe('Agents only worked in Work. They left Home alone.')
    const you = buildMap({ notes, touches, now: NOW, days: 7, who: 'you' })
    expect(you.areas.map((a) => a.name)).toEqual(['Home'])
    const both = buildMap({ notes, touches, now: NOW, days: 14, who: 'all' })
    expect(both.summary).toBe('The last 2 weeks: Home got the most, 50%. Agents did 50% of all the work.')
  })

  it('counts a save right after an agent’s edit as the agent’s, and an unexplained change as the person’s', () => {
    const notes = [note('Work/A.md', NOW - H + 1000), note('Work/B.md', NOW - 5 * H)]
    const touches: Touch[] = [
      { path: 'Work/A.md', at: NOW - H, by: 'agent', agent: 'Hatch chat' },
      // The editor saving what the chat put in
      { path: 'Work/A.md', at: NOW - H + 800, by: 'you' },
    ]
    const m = buildMap({ notes, touches, now: NOW, days: 7, who: 'all' })
    const dots = Object.fromEntries(m.areas[0]!.notes.map((n) => [n.path, [n.you, n.agents]]))
    expect(dots).toEqual({ 'Work/A.md': [0, 1], 'Work/B.md': [1, 0] })
  })

  it('puts a session’s change at the note’s change time when it falls in the session', () => {
    const notes = [note('Work/A.md', NOW - 4 * H)]
    const m = buildMap({ notes, touches: [], spans: [{ path: 'Work/A.md', from: NOW - 5 * H, to: NOW - 3 * H, agent: 'Claude Code' }], now: NOW, days: 7, who: 'all' })
    expect(m.areas[0]!.notes[0]).toMatchObject({ you: 0, agents: 1, last: NOW - 4 * H, agentNames: ['Claude Code'] })
  })

  it('counts half hours, not saves, and leaves out what is older than the range', () => {
    const notes = [note('Work/A.md')]
    const touches: Touch[] = [0, 5, 10, 40].map((min) => ({ path: 'Work/A.md', at: NOW - 2 * H + min * 60_000, by: 'you' as const }))
    touches.push({ path: 'Work/A.md', at: NOW - 10 * DAY, by: 'you' })
    expect(buildMap({ notes, touches, now: NOW, days: 7, who: 'all' }).areas[0]!.score).toBe(2)
    expect(buildMap({ notes, touches, now: NOW, days: 14, who: 'all' }).areas[0]!.score).toBe(3)
  })

  it('counts the quiet areas past three, since the list names them', () => {
    const notes = ['A', 'B', 'C', 'D', 'E'].map((a) => note(`${a}/x.md`))
    const m = buildMap({ notes, touches: [{ path: 'A/x.md', at: NOW - H, by: 'you' }], now: NOW, days: 7, who: 'all' })
    expect(m.summary).toBe('All of your week went to A. Nothing happened in four areas.')
  })

  it('says so when nothing changed', () => {
    expect(buildMap({ notes: [note('A.md')], touches: [], now: NOW, days: 14, who: 'all' }).summary).toBe('No notes changed in the last 2 weeks.')
  })

  it('takes the area from the area property first', () => {
    expect(areaOf({ path: 'Projects/Run.md', frontmatter: { area: '[[Areas/Health|Health]]' } })).toBe('Health')
    expect(areaOf({ path: 'Projects/Run.md', frontmatter: { area: ['Fitness'] } })).toBe('Fitness')
    expect(areaOf({ path: 'Projects/Run.md', frontmatter: {} })).toBe('Projects')
    expect(areaOf({ path: 'Run.md', frontmatter: {} })).toBe('Unfiled')
  })

  it('lists names the way a person says them', () => {
    expect(nameList(['A', 'B'])).toBe('A and B')
    expect(nameList(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more')
  })
})
