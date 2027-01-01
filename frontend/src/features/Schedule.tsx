import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Portal } from '../shared/queries'
import type { ScheduleItem, Term } from '../shared/contracts'
import { DAY, cairoNow, clock, dayNames, fmt, label, stamp, termRange } from '../shared/academic'
import {
  dateRange,
  inRange,
  minutes,
  placeMeetings,
  timeWindow,
  weekOf,
  weekStart,
  type Week,
} from '../shared/timetable'
import { Empty, Icon, Result } from '../shared/ui'
import '../styles/schedule.css'

const views = { Day: 'dayGrid', Week: 'weekGrid', Agenda: 'agendaList' } as const
type View = keyof typeof views
type Selection = { slot: ScheduleItem; day: number; anchor: DOMRect }
type SelectClass = (selection: Selection) => void
const iso = (date: number) => new Date(date).toISOString().slice(0, 10)
const fullDate = (date: number) =>
  fmt(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
const period = (s: ScheduleItem) => label(s.kind)
const roomLabel = (s: ScheduleItem) => s.room + (s.section ? ' · Section ' + s.section.sectionCode : '')
const speaker = (s: ScheduleItem) => s.section?.assistantNames.join(', ')
const eventLabel = (s: ScheduleItem) =>
  [s.course.titleEn, period(s), clock(s), roomLabel(s), speaker(s)].filter(Boolean).join(', ')
const hue = (index: number) => 'sc-hue-' + (index % 6)

function CourseDialog({
  selected,
  color,
  doctor,
  close,
}: {
  selected: Selection
  color: string
  doctor?: string
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const { slot, day, anchor } = selected
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // Open next to the meeting when there is space. On small screens the same
    // native dialog is a bottom sheet with focus trapping and Escape support.
    const place = () => {
      const w = dialog.offsetWidth,
        h = dialog.offsetHeight
      const left =
        anchor.right + w + 24 < innerWidth
          ? anchor.right + 12
          : anchor.left - w > 24
            ? anchor.left - w - 12
            : (innerWidth - w) / 2
      dialog.style.setProperty('--sc-x', left + 'px')
      dialog.style.setProperty('--sc-y', Math.max(12, Math.min(anchor.top, innerHeight - h - 12)) + 'px')
    }
    place()
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
      dialog.close()
    }
  }, [anchor])
  return (
    <dialog
      className={'sc-dialog ' + color}
      ref={ref}
      aria-labelledby="class-title"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="sc-dialog-body">
        <div className="sc-dialog-head">
          <div className="spread">
            <span className="sc-kind">
              <Icon name={slot.kind === 'LAB' ? 'lab' : 'cap'} />
              {slot.course.code} · {period(slot)}
            </span>
            <button type="button" aria-label="Close class details" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          <h2 id="class-title">{slot.course.titleEn}</h2>
        </div>
        <div className="sc-info">
          <div>
            <Icon name="clock" />
            <span>
              {fullDate(day)}
              <small>{clock(slot)} · Cairo time</small>
            </span>
          </div>
          <div>
            <Icon name="pin" />
            <span>
              {slot.room}
              <small>
                Group {slot.offeringCode}
                {slot.section && ' · Section ' + slot.section.sectionCode}
              </small>
            </span>
          </div>
          {(speaker(slot) || doctor) && (
            <div>
              <Icon name="user" />
              <span>
                {speaker(slot) || 'Dr. ' + doctor}
                <small>{speaker(slot) ? 'Teaching assistant' : 'Instructor'}</small>
              </span>
            </div>
          )}
          <Link className="route sc-open" to={'/courses/' + slot.offeringId}>
            View course <Icon name="arrow" />
          </Link>
        </div>
      </div>
    </dialog>
  )
}

function DayStrip({
  week,
  focus,
  today,
  single,
  pick,
}: {
  week: Week
  focus: number
  today: number
  single: boolean
  pick: (day: number) => void
}) {
  return (
    <div className="sc-strip">
      {!single && (
        <div className="sc-zone">
          <Icon name="clock" />
          <span>Cairo</span>
        </div>
      )}
      {week.map(({ day, enabled, meetings }) => (
        <button
          type="button"
          key={day}
          disabled={!enabled}
          aria-label={'Show ' + fullDate(day)}
          data-focus={day === focus || undefined}
          aria-current={day === today ? 'date' : undefined}
          className={single && day === focus ? 'sc-focus' : ''}
          onClick={() => pick(day)}
        >
          <span>{dayNames[new Date(day).getUTCDay()].slice(0, 3)}</span>
          <strong>{new Date(day).getUTCDate()}</strong>
          {single && (
            <span className="sc-dots" aria-hidden="true">
              {meetings.length > 0 && <i />}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

type BodyProps = { days: Week; color: (slot: ScheduleItem) => string; select: SelectClass }
function Timeline({ days, now, color, select }: BodyProps & { now: ReturnType<typeof cairoNow> }) {
  const { first, last } = timeWindow(days.flatMap((d) => d.meetings))
  const hours = last - first
  const position = (minute: number) => ((minute - first * 60) / (hours * 60)) * 100 + '%'
  const current = minutes(now.time)
  return (
    <div className="sc-track" style={{ '--sc-hours': hours } as CSSProperties}>
      <div className="sc-axis" aria-hidden="true">
        {Array.from({ length: hours + 1 }, (_, i) => (
          <span key={i} style={{ top: (i / hours) * 100 + '%' }}>
            {String(i + first).padStart(2, '0')}:00
          </span>
        ))}
      </div>
      {days.map(({ day, enabled, meetings }) => (
        <div
          className={'sc-column' + (!enabled ? ' sc-off' : day === now.today ? ' sc-today' : '')}
          key={day}
          role="group"
          aria-label={fullDate(day)}
        >
          {placeMeetings(meetings).map(({ slot, start, end, lane, columns }) => (
            <div
              className="sc-block"
              key={slot.id}
              style={{
                top: position(start),
                height: ((end - start) / (hours * 60)) * 100 + '%',
                left: (100 * lane) / columns + '%',
                width: 100 / columns + '%',
              }}
            >
              <button
                className={'event sc-entry ' + color(slot)}
                type="button"
                title={eventLabel(slot)}
                aria-label={eventLabel(slot)}
                aria-haspopup="dialog"
                onClick={(e) => select({ slot, day, anchor: e.currentTarget.getBoundingClientRect() })}
              >
                <span className="sc-kind">
                  <Icon name={slot.kind === 'LAB' ? 'lab' : 'cap'} />
                  {period(slot)}
                </span>
                <strong>{slot.course.titleEn}</strong>
                <span className="sc-time">{clock(slot)}</span>
                <span className="sc-room">
                  <Icon name="pin" />
                  <span>{slot.room}</span>
                </span>
                {speaker(slot) && <span className="sc-speaker">{speaker(slot)}</span>}
              </button>
            </div>
          ))}
          {enabled && day === now.today && current >= first * 60 && current < last * 60 && (
            <div className="sc-now" aria-label={'Now ' + now.time} style={{ top: position(current) }} />
          )}
        </div>
      ))}
    </div>
  )
}

function Agenda({ days, color, select }: BodyProps) {
  return (
    <div className="sc-list">
      {days
        .filter((d) => d.meetings.length)
        .map(({ day, meetings }) => (
          <section key={day}>
            <h2>{fmt(day, { weekday: 'long', day: 'numeric', month: 'short' })}</h2>
            {meetings.map((slot) => (
              <button
                type="button"
                key={slot.id}
                className={'event sc-row ' + color(slot)}
                aria-haspopup="dialog"
                onClick={(e) => select({ slot, day, anchor: e.currentTarget.getBoundingClientRect() })}
              >
                <span className="sc-time">{clock(slot)}</span>
                <span className="sc-type">{period(slot)}</span>
                <span className="sc-row-copy">
                  <strong>{slot.course.titleEn}</strong>
                  <span>
                    {roomLabel(slot)}
                    {speaker(slot) && ' · ' + speaker(slot)}
                  </span>
                </span>
                <Icon name="right" />
              </button>
            ))}
          </section>
        ))}
    </div>
  )
}

function useCalendarClock() {
  const [now, setNow] = useState(() => cairoNow())
  useEffect(() => {
    const tick = () => setNow(cairoNow())
    const timer = setInterval(tick, 30000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return now
}
const compact = '(max-width: 940px)'
function useView() {
  const [small, setSmall] = useState(() => matchMedia(compact).matches)
  const [override, setView] = useState<View>()
  useEffect(() => {
    const media = matchMedia(compact)
    const change = () => setSmall(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  return { view: override ?? (small ? 'Day' : 'Week'), setView }
}

export default function Schedule({
  data,
  term,
  termPicker,
}: {
  data: Portal
  term: Term
  termPicker: ReactNode
}) {
  const now = useCalendarClock()
  const { start, end } = termRange(term)
  const clamp = (date: number) => Math.min(end, Math.max(start, date))
  const [date, setDate] = useState<number>()
  const [filter, setFilter] = useState('')
  const [selected, select] = useState<Selection>()
  const { view, setView } = useView()
  const single = view === 'Day'
  const focus = date ?? clamp(now.today)
  const first = weekStart(focus)
  const last = first + 6 * DAY
  const slots = data.schedule.data ?? []
  const courses = [...new Map(slots.map((s) => [s.offeringId, s.course])).entries()].sort(
    ([, a], [, b]) => a.code.localeCompare(b.code),
  )
  const colors = new Map(courses.map(([id], i) => [id, hue(i)]))
  const color = (s: ScheduleItem) => colors.get(s.offeringId) ?? hue(0)
  const active = colors.has(filter) ? filter : ''
  const filtered = active ? slots.filter((s) => s.offeringId === active) : slots
  const week = weekOf(focus, start, end, filtered)
  const days = single ? week.filter((d) => d.day === focus) : week
  const count = days.reduce((n, d) => n + d.meetings.length, 0)
  const pick = (d: number) => {
    setDate(d)
    setView('Day')
  }
  const nextMeeting = () => {
    for (let n = 1; n <= 7; n++) {
      const next = focus + n * DAY
      if (next <= end && filtered.some((s) => s.weekday === (new Date(next).getUTCDay() || 7)))
        return next
    }
  }
  const next = single && !count ? nextMeeting() : undefined
  const viewport = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const target = el.querySelector<HTMLElement>('[data-focus]')
    el.scrollLeft = target
      ? Math.max(0, target.offsetLeft - (el.clientWidth - target.clientWidth) / 2)
      : 0
    el.scrollTop = 0
  }, [view, focus, active, data.schedule.isSuccess])
  return (
    <section className="sc-schedule" aria-label="Class schedule">
      <div className="sc-bar">
        <div className="sc-title">
          <h1>My schedule</h1>
          {termPicker}
        </div>
        <div className="sc-tools">
          {courses.length > 1 && (
            <label className={'sc-filter' + (active ? ' sc-filtered' : '')}>
              <Icon name="funnel" />
              <span>{active ? courses.find(([id]) => id === active)?.[1].code : 'All courses'}</span>
              <Icon name="down" />
              <select
                aria-label="Filter by course"
                value={active}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="">All courses</option>
                {courses.map(([id, c]) => (
                  <option value={id} key={id}>
                    {c.code} · {c.titleEn}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div role="group" aria-label="Schedule view" className="sc-views">
            {(Object.keys(views) as View[]).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                <Icon name={views[v]} />
                {v}
              </button>
            ))}
          </div>
        </div>
      </div>
      <Result query={data.schedule}>
        <div className="sc-paper">
          {!slots.length ? (
            <Empty title="No scheduled classes" icon="calendar" />
          ) : (
            <>
              <div className="sc-nav">
                <button type="button" className="sc-reset" onClick={() => setDate(undefined)}>
                  {inRange(now.today, start, end)
                    ? 'Today'
                    : now.today < start
                      ? 'Term start'
                      : 'Term end'}
                </button>
                <div className="sc-arrows">
                  {([-1, 1] as const).map((step) => (
                    <button
                      type="button"
                      key={step}
                      aria-label={(step < 0 ? 'Previous ' : 'Next ') + (single ? 'day' : 'week')}
                      disabled={
                        step < 0 ? (single ? focus : first) <= start : (single ? focus : last) >= end
                      }
                      onClick={() => setDate(clamp(focus + step * (single ? 1 : 7) * DAY))}
                    >
                      <Icon name={step < 0 ? 'left' : 'right'} />
                    </button>
                  ))}
                </div>
                <label className="sc-range">
                  <span aria-live="polite">
                    {single
                      ? fmt(focus, { day: 'numeric', month: 'long', year: 'numeric' })
                      : dateRange(first, last)}
                  </span>
                  <Icon name="down" />
                  <input
                    type="date"
                    aria-label="Jump to date"
                    value={iso(focus)}
                    min={iso(start)}
                    max={iso(end)}
                    onClick={(e) => {
                      if (
                        e.isTrusted &&
                        e.currentTarget.showPicker &&
                        navigator.userActivation?.isActive
                      ) {
                        e.currentTarget.showPicker()
                      }
                    }}
                    onChange={(e) => {
                      if (e.target.value && e.target.validity.valid) setDate(stamp(e.target.value))
                    }}
                  />
                </label>
                <span className="sc-count">
                  {count} {count === 1 ? 'class' : 'classes'}
                  <i />
                  Cairo time
                </span>
              </div>
              {view === 'Agenda' && count > 0 && <Agenda days={days} select={select} color={color} />}
              {view !== 'Agenda' && (
                <div className={'sc-viewport' + (single ? ' sc-single' : ' sc-week')} ref={viewport}>
                  <div
                    className="sc-canvas"
                    style={
                      {
                        '--sc-compact-days': week
                          .map((d) => (d.meetings.length ? 'minmax(0,1fr)' : 'minmax(45px,.5fr)'))
                          .join(' '),
                      } as CSSProperties
                    }
                  >
                    <DayStrip week={week} focus={focus} single={single} today={now.today} pick={pick} />
                    {count > 0 && <Timeline days={days} color={color} select={select} now={now} />}
                  </div>
                </div>
              )}
              {!count && (
                <Empty icon="calendar" title={'No classes this ' + (single ? 'day' : 'week')}>
                  {next !== undefined && (
                    <button className="link" onClick={() => pick(next)}>
                      Next class · {fmt(next, { weekday: 'short', day: 'numeric', month: 'short' })}{' '}
                      <Icon name="right" />
                    </button>
                  )}
                </Empty>
              )}
            </>
          )}
        </div>
      </Result>
      {selected && (
        <CourseDialog
          selected={selected}
          close={() => select(undefined)}
          color={color(selected.slot)}
          doctor={data.courses.find((c) => c.id === selected.slot.offeringId)?.doctor.nameEn}
        />
      )}
    </section>
  )
}
