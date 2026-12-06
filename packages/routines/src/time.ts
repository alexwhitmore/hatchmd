/**
 * When a routine is due, in its own time zone. Pure: the runner passes the
 * clock, so every rule here is a unit test.
 */
import type { Schedule } from './format.ts'

/** The wall-clock fields of `at` in `timeZone` (the runner's own zone when left out) */
export function wallClock(at: Date, timeZone?: string): { y: number; mo: number; d: number; h: number; mi: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
  }).formatToParts(at)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return {
    y: Number(get('year')),
    mo: Number(get('month')),
    d: Number(get('day')),
    h: Number(get('hour')) % 24,
    mi: Number(get('minute')),
    day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
  }
}

/**
 * A Date whose local fields read as the wall clock in `timeZone`, for formatting
 * dates and daily note names the way someone there would see them. Its fields are built in the
 * host's zone, so a host with daylight saving can shift a wall time in its own gap: the runner runs
 * in UTC for that reason. Offset tokens (Z, X) show the host's zone, not `timeZone`.
 */
export function localDate(at: Date, timeZone?: string): Date {
  const w = wallClock(at, timeZone)
  return new Date(w.y, w.mo - 1, w.d, w.h, w.mi)
}

/**
 * Is a routine due at `now`, given when it last ran (null: never)? An `every` schedule is due once
 * that long has passed. A daily or weekly one is due once its time has come today (in its zone) and it
 * hasn't run since, so a runner that was down at 07:30 catches up when it comes back, once.
 */
export function isDue(schedule: Schedule, lastRun: Date | null, now: Date, timeZone?: string): boolean {
  if ('every' in schedule) return !lastRun || now.getTime() - lastRun.getTime() >= schedule.every * 60_000
  const w = wallClock(now, timeZone)
  if (!schedule.days.includes(w.day)) return false
  const [h, m] = schedule.at.split(':').map(Number) as [number, number]
  if (w.h * 60 + w.mi < h * 60 + m) return false
  if (!lastRun) return true
  // Ran already today, at or after the time?
  const last = wallClock(lastRun, timeZone)
  const sameDay = last.y === w.y && last.mo === w.mo && last.d === w.d
  return !(sameDay && last.h * 60 + last.mi >= h * 60 + m)
}
