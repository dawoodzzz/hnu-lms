import { DAY, fmt, onDay } from './academic.ts'
import type { ScheduleItem } from './contracts.ts'

export const minutes = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + Number(time.slice(6, 8) || 0) / 60

// Keep the calendar on civil dates in Cairo, including weeks crossing a DST boundary.
export const weekStart = (date: number) => date - ((new Date(date).getUTCDay() + 1) % 7) * DAY
export const inRange = (day: number, start: number, end: number) => day >= start && day <= end
export function weekOf(date: number, start: number, end: number, slots: ScheduleItem[]) {
  const first = weekStart(date)
  return Array.from({ length: 7 }, (_, i) => {
    const day = first + i * DAY
    const enabled = inRange(day, start, end)
    const meetings = enabled
      ? onDay(slots, day).sort(
          (a, b) => a.startsAt.localeCompare(b.startsAt) || a.endsAt.localeCompare(b.endsAt),
        )
      : []
    return { day, enabled, meetings }
  })
}
export type Week = ReturnType<typeof weekOf>

export function dateRange(first: number, last: number) {
  const a = new Date(first),
    b = new Date(last)
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear()
  const sameMonth = sameYear && a.getUTCMonth() === b.getUTCMonth()
  const start = fmt(first, {
    month: sameMonth ? 'long' : 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
  })
  return (
    start +
    ' – ' +
    (sameMonth
      ? b.getUTCDate() + ', ' + b.getUTCFullYear()
      : fmt(last, { month: 'short', day: 'numeric', year: 'numeric' }))
  )
}

export function timeWindow(slots: ScheduleItem[]) {
  if (!slots.length) return { first: 8, last: 18 }
  const first = Math.floor(Math.min(...slots.map((s) => minutes(s.startsAt))) / 60)
  const last = Math.ceil(Math.max(...slots.map((s) => minutes(s.endsAt))) / 60)
  return { first, last }
}

// Group connected overlaps and reuse a column as soon as the previous class ends.
export function placeMeetings(slots: ScheduleItem[]) {
  type Block = { slot: ScheduleItem; start: number; end: number; lane: number; columns: number }
  const placed: Block[] = []
  let ends: number[] = []
  let group = 0
  const finish = () => {
    for (let i = group; i < placed.length; i++) placed[i].columns = ends.length
  }
  for (const slot of slots) {
    const start = minutes(slot.startsAt),
      end = minutes(slot.endsAt)
    if (ends.every((time) => time <= start)) {
      finish()
      ends = []
      group = placed.length
    }
    let lane = ends.findIndex((time) => time <= start)
    if (lane < 0) lane = ends.length
    ends[lane] = end
    placed.push({ slot, start, end, lane, columns: 1 })
  }
  finish()
  return placed
}
