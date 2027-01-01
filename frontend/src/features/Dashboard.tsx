import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Portal } from '../shared/queries'
import type { ScheduleItem, Term } from '../shared/contracts'
import {
  DAY,
  cairoNow,
  clock,
  cover,
  dayNames,
  fmt,
  hoursByPeriod,
  label,
  onDay,
  sectionLabel,
  termRange,
  upcoming,
} from '../shared/academic'
import { Dot, Empty, Filter, Heading, Icon, Result } from '../shared/ui'
import { Updates } from './Feed'

function Classes({ data }: { data: Portal }) {
  const slots = data.schedule.data ?? []
  const [filter, set] = useState('All classes')
  const choices = ['All classes', ...new Set(slots.map((m) => label(m.kind) + 's'))]
  const lessons = slots.filter((m) => filter === choices[0] || label(m.kind) + 's' === filter)
  return (
    <section className="mylist">
      <Heading title="My classes">
        {choices.length > 1 && (
          <Filter label="Filter classes" options={choices} value={filter} onChange={set} />
        )}
      </Heading>
      <Result query={data.schedule}>
        {!lessons.length ? (
          <div className="surface">
            <Empty title="No scheduled classes" icon="calendar">
              Check your enrollment or select a different term.
            </Empty>
          </div>
        ) : (
          <div className={'classes' + (lessons.length < 3 ? ' single' : '')}>
            {lessons.map((slot) => {
              const offering = data.courses.find((o) => o.id === slot.offeringId)
              const instructor =
                slot.section?.assistantNames.join(', ') ||
                (offering ? 'Dr. ' + offering.doctor.nameEn : slot.course.code)
              const image = cover(slot.course.code)
              const color =
                slot.section || slot.kind === 'LAB' ? 'pink' : slots.indexOf(slot) % 2 ? 'lemon' : ''
              const name = slot.course.titleEn,
                day = dayNames[slot.weekday % 7],
                kind = label(slot.kind)
              return (
                <Link
                  key={slot.id}
                  to={'/courses/' + slot.offeringId}
                  className={'route classcard ' + color}
                  aria-label={[name, kind, day, clock(slot), slot.room, 'Open course'].join(', ')}
                >
                  <span className="spread">
                    <strong>
                      {name} <br />
                      {kind}
                    </strong>
                    <Icon name="diag" />
                  </span>
                  <span className="slot">
                    <Icon name="calendar" />
                    {day}
                  </span>
                  <span className="tags">
                    <span>{slot.course.code}</span>
                    <span>{sectionLabel(slot)}</span>
                  </span>
                  <span className="lecturer">
                    {image ? <img src={image} alt="" /> : <Icon name="user" />}
                    {instructor}
                  </span>
                  <span className="classroom">
                    <Icon name="pin" />
                    <span>{slot.room}</span>
                    <Icon name="clock" />
                    <span className="roomtime">{slot.startsAt.slice(0, 5)}</span>
                  </span>
                </Link>
              )
            })}
          </div>
        )}
      </Result>
    </section>
  )
}

function ClassHours({ slots, term }: { slots: ScheduleItem[]; term: Term }) {
  const [mode, set] = useState('Monthly')
  const weekly = mode === 'Weekly',
    bars = hoursByPeriod(slots, term, weekly)
  const total = Number(bars.reduce((sum, x) => sum + x.hours, 0).toFixed(2))
  const largest = Math.max(0, ...bars.map((b) => b.hours))
  const limit = Math.max(4, Math.ceil((largest * 1.12) / 4) * 4)
  const today = new Date(cairoNow().today)
  const current = weekly
    ? dayNames[today.getUTCDay()]
    : fmt(today.getTime(), { month: 'long', year: 'numeric' })
  return (
    <section className="surface graphic hoursview">
      <Heading title="Class hours">
        <Filter
          label="Class hours by period"
          options={['Monthly', 'Weekly']}
          value={mode}
          onChange={set}
        />
      </Heading>
      <div className="hsum">
        <Icon name="chart" />
        <span>
          <b>{total} hours</b>
          <small>{weekly ? 'Scheduled per week' : 'Scheduled for the term'}</small>
        </span>
      </div>
      <div
        className="plot"
        role="img"
        aria-label={bars.map((v) => v.name + ' ' + v.hours + ' hours').join(', ')}
      >
        {[0, 1, 2, 3, 4].map((n) => (
          <div key={n} className="hline" style={{ bottom: n * 25 + '%' }}>
            <span>{(n * limit) / 4}h</span>
          </div>
        ))}
        {bars.map((v) => (
          <div key={v.name} className="barspot">
            <span
              className={'barfill' + (v.name === current ? ' primarybar' : '')}
              style={{ height: (100 * v.hours) / limit + '%' }}
            >
              {v.hours > 0 && <b>{v.hours}</b>}
            </span>
            <span className="plabel">{v.name.slice(0, weekly || bars.length > 7 ? 1 : 3)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function Credits({ data }: { data: Portal }) {
  const preview = data.preview.data
  const used = preview?.enrolledCredits ?? 0
  const remaining = preview?.remainingCredits
  const rows = (data.enrollments.data ?? [])
    .filter((e) => e.status === 'ENROLLED')
    .sort((a, b) => a.course.code.localeCompare(b.course.code))
  const pieces =
    rows.length > 0 && rows.length <= 3 && rows.reduce((n, r) => n + r.credits, 0) === used
      ? rows.map((r, i) => ({
          name: r.course.code,
          value: r.credits,
          color: ['sun', 'berry', 'purple'][i],
        }))
      : [{ name: 'Enrolled', value: used, color: 'sun' }]
  const series = [{ name: 'Unused', value: remaining ?? 0, color: 'navy' }, ...pieces].filter(
    (v) => v.value > 0,
  )
  const total = series.reduce((n, v) => n + v.value, 0)
  let offset = 0
  const arcs = series.map((slice) => {
    const part = (100 * slice.value) / total,
      start = offset
    offset += part
    const angle = ((start + part / 2) * Math.PI) / 50
    return { ...slice, start, part, x: 75 + Math.sin(angle) * 58, y: 75 - Math.cos(angle) * 58 }
  })
  return (
    <section className="surface graphic">
      <Heading title="Credit hours" />
      <Result query={data.preview}>
        <div
          className="dough"
          role="img"
          aria-label={
            used + ' credits enrolled. ' + series.map((v) => v.name + ' ' + v.value).join(', ')
          }
        >
          <svg viewBox="0 0 150 150" aria-hidden="true">
            {!total && (
              <circle cx="75" cy="75" r="58" fill="none" stroke="var(--edge)" strokeWidth="25" />
            )}
            {arcs.map((a) => (
              <circle
                key={a.name}
                cx="75"
                cy="75"
                r="58"
                fill="none"
                stroke={'var(--' + a.color + ')'}
                strokeWidth="25"
                pathLength="100"
                strokeDasharray={Math.max(0, a.part - (arcs.length > 1 ? 1 : 0)) + ' 100'}
                strokeDashoffset={-a.start - (arcs.length > 1 ? 0.5 : 0)}
                transform="rotate(-90 75 75)"
              />
            ))}
            {arcs.map(
              (a) =>
                a.part >= 8 &&
                arcs.length > 1 && (
                  <g key={a.name} transform={'translate(' + a.x + ' ' + a.y + ')'}>
                    <rect
                      x="-12"
                      y="-10"
                      width="24"
                      height="20"
                      rx="10"
                      fill={
                        'var(--' +
                        ({ navy: 'lav', sun: 'banana', berry: 'rose' }[a.color] ?? 'lav') +
                        ')'
                      }
                    />
                    <text textAnchor="middle" y="3.5" fill="var(--ink)" fontSize="10" fontWeight="600">
                      {a.value}
                    </text>
                  </g>
                ),
            )}
          </svg>
          <div className="ringcopy">
            <strong>{used}</strong>
            <small>
              {preview?.creditLimit != null
                ? 'of ' + preview.creditLimit + ' credits'
                : 'credits enrolled'}
            </small>
          </div>
        </div>
        <div className="keyrow">
          {series.map((s) => (
            <span key={s.name}>
              <i style={{ backgroundColor: 'var(--' + s.color + ')' }} />
              {s.name}
            </span>
          ))}
        </div>
      </Result>
    </section>
  )
}

function Calendar({ term, slots }: { term: Term; slots: ScheduleItem[] }) {
  const [now, setNow] = useState(() => cairoNow())
  useEffect(() => {
    const id = setInterval(() => setNow(cairoNow()), 60000)
    return () => clearInterval(id)
  }, [])
  const [selected, select] = useState<number | null>(null)
  const [expanded, expand] = useState(false)
  const { start, end } = termRange(term)
  const clamp = (n: number) => Math.min(end, Math.max(start, n))
  const current = selected ?? clamp(now.today)
  const pointer = new Date(current)
  const month = (change: number) => Date.UTC(pointer.getUTCFullYear(), pointer.getUTCMonth() + change, 1)
  const week = current - pointer.getUTCDay() * DAY
  const first = expanded ? month(0) : week
  const count = expanded ? (month(1) - first) / DAY : 7
  const events = upcoming(slots, term, selected, now)
  function arrow(n: number) {
    const disabled = n === -1 ? first <= start : (expanded ? month(1) : week + 7 * DAY) > end
    const next = expanded ? month(n) : current + n * 7 * DAY
    return (
      <button
        disabled={disabled}
        aria-label={(n < 0 ? 'Previous' : 'Next') + (expanded ? ' month' : ' week')}
        onClick={() => select(clamp(next))}
      >
        <Icon name={n < 0 ? 'left' : 'right'} />
      </button>
    )
  }
  return (
    <div className="surface calendarbox">
      <section className="minical">
        <div className="monthcontrols">
          {arrow(-1)}
          <button
            className="monthname"
            aria-label={expanded ? 'Show week' : 'Show month'}
            onClick={() => expand(!expanded)}
            aria-expanded={expanded}
          >
            {fmt(current, { month: 'long', year: 'numeric' })}
            <Icon name="down" />
          </button>
          {arrow(1)}
        </div>
        <div className={expanded ? 'monthgrid' : 'weekgrid'}>
          {expanded &&
            dayNames.map((d) => (
              <span key={d} className="weekday">
                {d.slice(0, 2)}
              </span>
            ))}
          {expanded &&
            Array.from({ length: new Date(first).getUTCDay() }, (_, i) => (
              <span key={i} aria-hidden="true" />
            ))}
          {Array.from({ length: count }, (_, i) => {
            const t = first + i * DAY,
              valid = t >= start && t <= end,
              day = new Date(t)
            const items = valid ? onDay(slots, t) : []
            const picked = selected === t || (!selected && now.today === t)
            const name =
              fmt(t, { weekday: 'long', day: 'numeric', month: 'long' }) +
              items.map((m) => ', ' + m.course.titleEn + ' ' + label(m.kind)).join('')
            const style = expanded
              ? 'date' +
                (items.length
                  ? ' isclass' + (items[0].course.code.startsWith('MATH') ? ' math' : '')
                  : '')
              : 'weekdate' + (items.length ? ' haslesson' : '')
            return (
              <button
                key={t}
                disabled={!valid}
                aria-label={name}
                aria-pressed={picked}
                aria-current={t === now.today ? 'date' : undefined}
                onClick={() => select(t)}
                className={style + (picked ? ' picked' : '') + (t === now.today ? ' today' : '')}
              >
                {expanded ? (
                  day.getUTCDate()
                ) : (
                  <>
                    <span>{dayNames[day.getUTCDay()][0]}</span>
                    <b>{day.getUTCDate()}</b>
                  </>
                )}
              </button>
            )
          })}
        </div>
      </section>
      <section className="agenda" aria-live="polite">
        <Heading
          title={
            selected
              ? fmt(selected, { weekday: 'short', month: 'short', day: 'numeric' })
              : 'Upcoming classes'
          }
        >
          {selected && (
            <button className="link" onClick={() => select(null)}>
              Upcoming
            </button>
          )}
        </Heading>
        <div className={selected ? '' : 'cardlist'}>
          {events.map(({ slot: m, date }, i) => (
            <div className="agendaEntry" key={m.id + date}>
              {!selected && i < 2 && <span className="category">{i ? 'After that' : 'Next up'}</span>}
              <Link
                to={'/courses/' + m.offeringId}
                className={'route agendaRow' + (i === 0 ? ' upnext' : '')}
              >
                <span className="schedulecopy">
                  <strong>
                    {m.course.titleEn} · {label(m.kind)}
                  </strong>
                  <span className="when">
                    {fmt(date, { weekday: 'short', month: 'short', day: 'numeric' })}
                  </span>
                  <span className="row">
                    {clock(m)}
                    <Dot />
                    {m.room}
                  </span>
                </span>
                <Icon name="diag" />
              </Link>
            </div>
          ))}
          {!events.length && (
            <p className="noevents">
              {selected ? 'No classes scheduled for this day.' : 'No more classes scheduled this term.'}
            </p>
          )}
        </div>
      </section>
      <Link className="route weekbutton" to="/schedule">
        Weekly schedule
        <Icon name="arrow" />
      </Link>
    </div>
  )
}
export function Dashboard({ data, term }: { data: Portal; term: Term }) {
  return (
    <div className="dashboard">
      <div className="workspace">
        <Classes data={data} />
        <div className="insights">
          <Result query={data.schedule}>
            <ClassHours slots={data.schedule.data ?? []} term={term} />
          </Result>
          <Credits data={data} />
        </div>
        <Updates data={data} />
      </div>
      <aside className="planner" aria-label="Class calendar">
        <Heading title="Calendar" />
        <Result query={data.schedule}>
          <Calendar term={term} slots={data.schedule.data ?? []} />
        </Result>
      </aside>
    </div>
  )
}
