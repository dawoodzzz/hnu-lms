import { useEffect, useState } from 'react'
import { CheckIn, reasons, type RegisterSession } from './CheckIn'
import { SessionControls } from './SessionControls'
import '../../styles/attendance.css'
import { api, ApiError } from '../../app/session'
import { label } from '../../shared/academic'
import { Result, Empty } from '../../shared/ui'
import { type Portal } from '../../shared/queries'
import { fmt, useSave, useTeaching } from './shared'
const marks = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'] as const
type Mark = (typeof marks)[number]
type AttendanceData = {
  sessions: RegisterSession[]
  campus: string
  writable: boolean
  today: string
  startsOn: string
  endsOn: string
  meetings: {
    id: string
    kind: string
    weekday: number
    sectionId: string | null
    section: string | null
    startsAt: string
    room: string
  }[]
  members: {
    status: string
    id: string
    sectionId: string | null
    section: string | null
    name: string
    studentNo: string
    program: string
  }[]
  rows: { id: string; meetingId: string; heldOn: string; enrollmentId: string; mark: Mark }[]
  changes: {
    id: string
    entityId: string
    enrollmentId: string
    heldOn: string
    reason: string
    oldValue: string
    newValue: string
    createdAt: string
    actor: { nameEn: string }
  }[]
}
const weekday = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
function days(day: number, start: string, end: string) {
  const dates = []
  for (let t = +new Date(end); t >= +new Date(start) && dates.length < 366; t -= 86400000) {
    const date = new Date(t)
    if ((date.getUTCDay() || 7) === day) dates.push(date.toISOString().slice(0, 10))
  }
  return dates
}
type Props = { portal: Portal; path: string }
export function Attendance({ portal, path }: Props) {
  const query = useTeaching<AttendanceData>(portal.user.id, path + '/attendance')
  const refresh = query.refetch
  const live = query.data?.sessions.some((s) => s.open)
  useEffect(() => {
    const id = window.setInterval(
      () => {
        if (!document.hidden) void refresh({ cancelRefetch: false })
      },
      live ? 4000 : 15000,
    )
    return () => window.clearInterval(id)
  }, [refresh, live])
  if (!query.data || (query.isError && query.error instanceof ApiError && query.error.status < 500))
    return <Result query={query}>{null}</Result>
  return (
    <>
      {query.isError && (
        <div className="att-alert" role="alert">
          Connection interrupted. Showing the last register. Reconnect before saving.
        </div>
      )}
      <Sheet
        portal={portal}
        path={path}
        data={query.data}
        reload={async () => {
          await query.refetch()
        }}
      />
    </>
  )
}
function Sheet({
  portal,
  path,
  data,
  reload,
}: Props & { data: AttendanceData; reload: () => Promise<void> }) {
  const student = portal.student,
    staff = data.writable && ['DOCTOR', 'TA'].includes(portal.user.role)
  const [choice, pick] = useState(''),
    [date, select] = useState(''),
    [program, filter] = useState(''),
    [reason, setReason] = useState('')
  const [draft, set] = useState<Record<string, Mark | ''>>({})
  const save = useSave()
  const [review, filterReview] = useState(false)
  const [snapshot, setSnapshot] = useState<{ revision: number; previous: Map<string, Mark> }>()
  const open = data.sessions.find((s) => s.open)
  const meeting =
    data.meetings.find((m) => m.id === choice) ??
    (student ? data.meetings.find((m) => m.id === open?.meetingId) : undefined) ??
    data.meetings.find((m) => m.weekday === (new Date(data.today).getUTCDay() || 7)) ??
    data.meetings[0]
  if (!meeting) return <Empty icon="calendar" title="No scheduled meetings" />
  const end = data.today < data.endsOn ? data.today : data.endsOn
  const dates = days(meeting.weekday, data.startsOn, end)
  const day = dates.includes(date) ? date : dates[0]
  const session = data.sessions.find((s) => s.meetingId === meeting.id && s.heldOn === day)
  const skipped = session?.mode === 'SKIPPED'
  const everyone = data.members.filter((p) => !program || p.program === program)
  const roster = everyone.filter((p) => !meeting.sectionId || meeting.sectionId === p.sectionId)
  const enrolled = roster.filter((p) => p.status === 'ENROLLED')
  const rows = data.rows.filter((r) => r.meetingId === meeting.id && r.heldOn === day)
  const latest = new Map(rows.map((r) => [r.enrollmentId, r.mark]))
  const pending = new Map(
    session?.checks
      .filter((c) => !latest.has(c.enrollmentId) && c.decision !== 'VERIFIED')
      .map((c) => [c.enrollmentId, c]),
  )
  const needsReview = enrolled.filter((p) => pending.has(p.id))
  const members = review ? needsReview : roster
  const remember = () => {
    if (!snapshot) setSnapshot({ revision: session?.revision ?? 0, previous: new Map(latest) })
  }
  const changes = roster.flatMap((p) =>
    draft[p.id] && draft[p.id] !== latest.get(p.id)
      ? [
          {
            enrollmentId: p.id,
            previous: (snapshot?.previous ?? latest).get(p.id) ?? null,
            mark: draft[p.id],
          },
        ]
      : [],
  )
  const correction = changes.some((r) => r.previous !== null)
  const totals = (id?: string) => {
    const all = data.rows.filter((r) => !id || r.enrollmentId === id)
    return marks.map((m) => all.filter((r) => r.mark === m).length)
  }
  const attended = (id?: string) => {
    const [present, late] = totals(id)
    return present + late
  }
  const clear = () => {
    setSnapshot(undefined)
    filterReview(false)
    set({})
    setReason('')
  }
  const title = (m: typeof meeting) =>
    weekday[m.weekday] +
    ' ' +
    m.startsAt.slice(0, 5) +
    ' · ' +
    label(m.kind) +
    (m.section ? ' · Section ' + m.section : '') +
    ' · ' +
    m.room
  return (
    <section className="tw-box tw-form">
      <div className="spread wrap">
        <h2>{student ? 'My attendance' : staff ? 'Class register' : 'Attendance report'}</h2>
        <button
          className="tw-link"
          onClick={() => {
            clear()
            void reload()
          }}
        >
          Refresh register
        </button>
      </div>
      <small>
        Attendance counts include present and late marks. Excused, unmarked and skipped classes are
        excluded.
      </small>
      {student && (
        <div className="tw-counts att-stats">
          <div>
            <strong>{attended()}</strong>
            <small>Attended</small>
          </div>
          {totals().map((count, i) => (
            <div key={i}>
              <strong>{count}</strong>
              <small>{label(marks[i])}</small>
            </div>
          ))}
        </div>
      )}
      {!student && (
        <label>
          Program
          <select
            value={program}
            onChange={(e) => {
              filter(e.target.value)
              clear()
            }}
          >
            <option value="">All programs</option>
            {[...new Set(data.members.map((m) => m.program))].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      )}
      <div className="tw-fields">
        <label>
          Meeting
          <select
            aria-label="Meeting"
            value={meeting.id}
            onChange={(e) => {
              pick(e.target.value)
              select('')
              clear()
            }}
          >
            {data.meetings.map((m) => (
              <option key={m.id} value={m.id}>
                {title(m)}
              </option>
            ))}
          </select>
        </label>
        {!student && (
          <label>
            Class date
            <select
              value={day ?? ''}
              onChange={(e) => {
                select(e.target.value)
                clear()
              }}
            >
              {!dates.length && <option value="">No dates yet</option>}
              {dates.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {day && staff && (
        <SessionControls
          key={meeting.id + day}
          path={path}
          meetingId={meeting.id}
          session={session}
          title={
            (portal.courses.find((c) => path === '/teaching/' + c.id)?.course.code ?? 'HNU') +
            ' · ' +
            title(meeting)
          }
          count={
            rows.filter((r) => r.mark === 'PRESENT').length +
            ' present · ' +
            rows.filter((r) => r.mark === 'LATE').length +
            ' late · ' +
            pending.size +
            ' for review'
          }
          today={data.today}
          day={day}
          dirty={!!changes.length}
          campus={data.campus}
          hasMarks={!!rows.length}
          reload={reload}
        />
      )}
      {skipped && (
        <p className="tw-success">
          No attendance required on {day}. This class is excluded from reports.
        </p>
      )}
      {student && open && open.meetingId !== meeting.id && (
        <button className="tw-light" onClick={() => pick(open.meetingId)}>
          Go to open check-in
        </button>
      )}
      {student && session?.open && data.members[0]?.status === 'ENROLLED' && !rows.length && (
        <CheckIn key={session.id + session.openedAt} session={session} path={path} reload={reload} />
      )}
      {student && session?.mode === 'SMART' && rows.length > 0 && (
        <div className="tw-success" role="status">
          Attendance recorded · {label(rows[0].mark)} · {day}
        </div>
      )}
      {student && session?.mode === 'SMART' && !session.open && !rows.length && (
        <small>
          Check-in closed.{' '}
          {pending.size ? 'Your request is awaiting staff review.' : 'Contact your instructor for help.'}
        </small>
      )}
      {student ? (
        <div className="tw-list">
          {dates.map((d) => {
            const skip = data.sessions.some(
              (s) => s.meetingId === meeting.id && s.heldOn === d && s.mode === 'SKIPPED',
            )
            const mark = data.rows.find((r) => r.meetingId === meeting.id && r.heldOn === d)?.mark
            return (
              <div key={d} className="spread">
                <b>{d}</b>
                <span className={'tag ' + (mark === 'ABSENT' ? 'amber' : mark ? 'green' : 'neutral')}>
                  {skip ? 'No attendance' : mark ? label(mark) : 'Not recorded'}
                </span>
              </div>
            )
          })}
          {!dates.length && <small>No class dates yet.</small>}
        </div>
      ) : (
        <>
          {day && !skipped && (
            <>
              <div className="spread wrap">
                <b>
                  {roster.filter((p) => latest.has(p.id)).length} of {roster.length} recorded
                </b>
                {staff && (
                  <button
                    className="tw-light"
                    disabled={session?.open || review}
                    onClick={() => {
                      remember()
                      set((current) => ({
                        ...current,
                        ...Object.fromEntries(
                          members
                            .filter(
                              (p) =>
                                p.status === 'ENROLLED' &&
                                !latest.has(p.id) &&
                                !current[p.id] &&
                                !pending.has(p.id),
                            )
                            .map((p) => [p.id, 'PRESENT'] as const),
                        ),
                      }))
                    }}
                  >
                    Mark unrecorded present
                  </button>
                )}
              </div>
              {(needsReview.length > 0 || review) && (
                <div className="spread wrap att-alert">
                  <span>{needsReview.length} awaiting review · select a mark to resolve</span>
                  <button className="tw-link" onClick={() => filterReview(!review)}>
                    {review ? 'Show all students' : 'Review requests'}
                  </button>
                </div>
              )}
              {staff &&
                !session?.open &&
                enrolled.some((p) => !latest.has(p.id) && !pending.has(p.id)) &&
                !review && (
                  <div>
                    <button
                      className="tw-link"
                      onClick={() => {
                        remember()
                        set((current) => ({
                          ...current,
                          ...Object.fromEntries(
                            enrolled
                              .filter((p) => !latest.has(p.id) && !pending.has(p.id) && !current[p.id])
                              .map((p) => [p.id, 'ABSENT'] as const),
                          ),
                        }))
                      }}
                    >
                      Mark remaining absent
                    </button>
                    <small>
                      Review the highlighted changes and save to confirm. Pending requests stay unmarked.
                    </small>
                  </div>
                )}
              <div className="tw-list">
                {members.map((p) => (
                  <div className={draft[p.id] ? 'spread wrap att-changed' : 'spread wrap'} key={p.id}>
                    <span>
                      <b>{p.name}</b>
                      <small>
                        {p.studentNo} · {p.section ? 'Section ' + p.section : p.program}
                      </small>
                      {pending.has(p.id) && (
                        <small className="att-issue">
                          {reasons[pending.get(p.id)!.decision]} · {fmt(pending.get(p.id)!.checkedAt)}
                        </small>
                      )}
                    </span>
                    {staff && p.status === 'ENROLLED' ? (
                      <select
                        aria-label={'Attendance for ' + p.name}
                        value={draft[p.id] ?? latest.get(p.id) ?? ''}
                        onChange={(e) => {
                          remember()
                          set({ ...draft, [p.id]: e.target.value as Mark | '' })
                        }}
                      >
                        {!latest.has(p.id) && <option value="">Not recorded</option>}
                        {marks.map((m) => (
                          <option key={m} value={m}>
                            {label(m)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span>{latest.has(p.id) ? label(latest.get(p.id)!) : 'Not recorded'}</span>
                    )}
                  </div>
                ))}
              </div>
              {staff && (
                <>
                  {!!changes.length && (
                    <div className="spread wrap">
                      <b>{changes.length} unsaved changes</b>
                      <button className="tw-link" onClick={clear}>
                        Discard edits
                      </button>
                    </div>
                  )}
                  {correction && (
                    <label>
                      Correction reason
                      <input
                        maxLength={500}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                  )}
                  <button
                    className="primary"
                    disabled={!changes.length || save.busy || (correction && reason.trim().length < 3)}
                    onClick={() =>
                      void save.run(async () => {
                        await api(path + '/attendance', undefined, {
                          meetingId: meeting.id,
                          heldOn: day,
                          rows: changes,
                          revision: snapshot?.revision ?? session?.revision ?? 0,
                          ...(correction ? { reason } : {}),
                        })
                        clear()
                        await reload()
                      }, 'Attendance saved.')
                    }
                  >
                    Save attendance
                  </button>
                  {save.feedback}
                </>
              )}
            </>
          )}
          <details open={!staff}>
            <summary>
              Term report · {everyone.length} {everyone.length === 1 ? 'student' : 'students'}
            </summary>
            <div className="tw-table">
              <table>
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Attended</th>
                    {marks.map((m) => (
                      <th key={m}>{label(m)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {everyone.map((p) => (
                    <tr key={p.id}>
                      <td>
                        {p.name}
                        <small>{p.studentNo}</small>
                      </td>
                      <td>{attended(p.id)}</td>
                      {totals(p.id).map((n, i) => (
                        <td key={i}>{n}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {!!data.changes.length && (
            <details>
              <summary>Correction history</summary>
              {data.changes.map((c) => {
                const row = c
                return (
                  <p key={c.id}>
                    {data.members.find((m) => m.id === row?.enrollmentId)?.name} · {row?.heldOn} ·{' '}
                    {label(c.oldValue)} → {label(c.newValue)} · {c.reason}
                    <small>
                      {c.actor?.nameEn} · {fmt(c.createdAt)}
                    </small>
                  </p>
                )
              })}
            </details>
          )}
        </>
      )}
    </section>
  )
}
