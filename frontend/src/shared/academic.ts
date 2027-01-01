import type {
  CoursePost,
  EnrollmentItem,
  OfferingItem,
  ScheduleItem,
  Term,
  TermRef,
} from './contracts.ts'

export const DAY = 86400000
export const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const label = (code: string) =>
  code
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (s) => s.toUpperCase())
export const termName = (term: TermRef) =>
  label(term.season) +
  ' ' +
  ('startsOn' in term
    ? String(term.startsOn).slice(0, 4)
    : term.startYear + (term.season === 'FALL' ? 0 : 1))
export const stamp = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z')
export const fmt = (t: number, options: Intl.DateTimeFormatOptions) =>
  new Date(t).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })
export function cairoNow(now = new Date()) {
  const pieces = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  )
  return {
    today: Date.UTC(+pieces.year, +pieces.month - 1, +pieces.day),
    time: pieces.hour + ':' + pieces.minute,
  }
}
export function termRange(term: Term) {
  return { start: stamp(term.startsOn), end: stamp(term.endsOn) }
}
export function onDay(slots: ScheduleItem[], date: number) {
  return slots.filter((m) => m.weekday === (new Date(date).getUTCDay() || 7))
}
export function upcoming(slots: ScheduleItem[], term: Term, selected: number | null, now = cairoNow()) {
  const { start, end } = termRange(term)
  const rows: { date: number; slot: ScheduleItem }[] = []
  for (let t = selected ?? Math.max(start, now.today); t <= end && t >= start; t += DAY) {
    for (const slot of onDay(slots, t)) {
      if (selected === null && t === now.today && slot.endsAt.slice(0, 5) <= now.time) continue
      rows.push({ date: t, slot })
      if (selected === null && rows.length === 3) return rows
    }
    if (selected !== null) break
  }
  return rows
}
export function hoursByPeriod(slots: ScheduleItem[], term: Term, weekly: boolean) {
  const { start, end } = termRange(term)
  const days = dayNames.map((_, i) =>
    slots
      .filter((m) => m.weekday % 7 === i)
      .reduce((sum, m) => {
        const mins = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
        return sum + Math.max(0, mins(m.endsAt) - mins(m.startsAt))
      }, 0),
  )
  const totals = new Map<string, number>()
  if (weekly) dayNames.forEach((name, i) => totals.set(name, days[i]))
  else
    for (let t = start; t <= end; t += DAY) {
      const date = new Date(t),
        key = fmt(t, { month: 'long', year: 'numeric' })
      totals.set(key, (totals.get(key) ?? 0) + days[date.getUTCDay()])
    }
  return Array.from(totals, ([name, min]) => ({ name, hours: Number((min / 60).toFixed(2)) }))
}
export const clock = (slot: ScheduleItem) => slot.startsAt.slice(0, 5) + ' – ' + slot.endsAt.slice(0, 5)
export const sectionLabel = (slot: ScheduleItem) =>
  slot.section ? 'Sec. ' + slot.section.sectionCode : 'Group ' + slot.offeringCode
export function grade(row: EnrollmentItem) {
  if (row.status === 'WITHDRAWN' && row.band?.code === 'W' && row.publishedAt) return 'W · Withdrawn'
  if (!row.publishedAt)
    return ['COMPLETED', 'ENROLLED'].includes(row.status) ? 'Not published' : label(row.status)
  return (
    [
      row.band?.code,
      row.percentage == null ? null : row.percentage + ' / 100',
      row.band == null ? null : row.band.points.toFixed(2) + ' pts',
    ]
      .filter(Boolean)
      .join(' · ') || 'Published'
  )
}
export function cover(code: string) {
  if (code.startsWith('MATH') || code === 'GEN0002') return '/math.jpg'
  if (code.startsWith('CSE') || code === 'GEN0006') return '/programming.jpg'
  return null
}
export type News = CoursePost & { offering: OfferingItem }
export function groupFeed(posts: News[]) {
  const top = posts
    .filter((p) => p.kind !== 'REPLY')
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
  const children = new Map<string, News[]>()
  for (const p of posts)
    if (p.parentId) {
      const replies = children.get(p.parentId) ?? []
      replies.push(p)
      children.set(p.parentId, replies)
    }
  return top.map((p) => ({
    ...p,
    replies: (children.get(p.id) ?? []).sort((a, b) =>
      (a.publishedAt ?? '').localeCompare(b.publishedAt ?? ''),
    ),
  }))
}
export type FeedItem = ReturnType<typeof groupFeed>[number]
export const postDate = (iso: string | null, long = true) =>
  iso
    ? new Date(iso).toLocaleDateString('en-US', {
        timeZone: 'Africa/Cairo',
        month: 'short',
        day: 'numeric',
        year: long ? 'numeric' : undefined,
      })
    : ''
export function safeLink(url: string | null) {
  try {
    const parsed = new URL(url ?? '')
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : null
  } catch {
    return null
  }
}
