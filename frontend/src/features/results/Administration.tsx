import { useState, type FormEvent } from 'react'
import { api } from '../../app/session'
import type { Portal } from '../../shared/queries'
import { label } from '../../shared/academic'
import { Result, Empty } from '../../shared/ui'
import { useTeaching, useSave, refresh, fmt } from '../teaching/shared'
import { Students, Metrics, exportRows, type Person } from './Records'
import type { Period } from './Results'
type Program = {
  id: string
  name: string
  elective: number
  target: number
  rules: { minGpa: number; electives: Record<string, number> }
}
type Stats = {
  closedAt: string | null
  checks: { name: string; count: number }[]
  progress: (Person & { gpa: string | null; risk: string | null; standing: string; programId: string })[]
  programs: Program[]
  seats: { course: string; group: string; used: number; capacity: number; available: number }[]
  attendance: { student: string; course: string; date: string; meeting: string; mark: string }[]
  requests: { student: string; course: string; kind: string }[]
  audit: { at: string; action: string; entity: string; actor: string }[]
  next: Period[]
}
type View = { period: Period; data: Portal; tab: string }
export function Administration({ period, data, tab }: View) {
  const query = useTeaching<Stats>(data.user.id, '/results/reports/' + period.id)
  const report = query.data
  return (
    <Result query={query}>
      {report &&
        (tab === 'Records' ? (
          <Students people={report.progress} data={data} termId={period.termId} />
        ) : tab === 'Reports' ? (
          <Reports report={report} />
        ) : tab === 'Requirements' ? (
          <Rules data={data} programs={report.programs} />
        ) : (
          <Closure data={data} period={period} report={report} />
        ))}
    </Result>
  )
}
function Reports({ report: r }: { report: Stats }) {
  const risk = r.progress.filter((s) => s.risk)
  const options: { name: string; columns: string[]; rows: (string | number)[][] }[] = [
    {
      name: 'Seat usage',
      columns: ['Course', 'Group', 'Used', 'Capacity', 'Free'],
      rows: r.seats.map((s) => [s.course, s.group, s.used, s.capacity, s.available]),
    },
    {
      name: 'Attendance',
      columns: ['Student ID', 'Course', 'Date', 'Meeting', 'Mark'],
      rows: r.attendance.map((a) => [a.student, a.course, a.date, label(a.meeting), label(a.mark)]),
    },
    {
      name: 'At risk',
      columns: ['Student ID', 'CGPA', 'Standing', 'Reason'],
      rows: risk.map((s) => [s.studentNo, s.gpa ?? '—', label(s.standing), s.risk!]),
    },
    {
      name: 'Pending requests',
      columns: ['Student ID', 'Course', 'Request'],
      rows: r.requests.map((a) => [a.student, a.course, label(a.kind)]),
    },
    {
      name: 'Activity log',
      columns: ['Cairo time', 'Action', 'Record', 'By'],
      rows: r.audit.map((a) => [fmt(a.at), label(a.action), label(a.entity), a.actor]),
    },
  ]
  const [index, pick] = useState(0),
    [term, search] = useState(''),
    [limit, more] = useState(50)
  const t = options[index],
    rows = t.rows.filter((row) => row.join(' ').toLowerCase().includes(term.toLowerCase()))
  return (
    <>
      <Metrics
        values={[
          ['Students', r.progress.length, 'In this faculty and term'],
          ['At risk', risk.length, 'Including pending grades'],
          ['Pending requests', r.requests.length, 'Registration and changes'],
        ]}
      />
      <section className="tw-box tw-form">
        <div className="tw-fields">
          <label>
            Report
            <select
              value={index}
              onChange={(e) => {
                pick(Number(e.target.value))
                search('')
                more(50)
              }}
            >
              {options.map((o, i) => (
                <option key={o.name} value={i}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Search report
            <input type="search" value={term} onChange={(e) => search(e.target.value)} />
          </label>
        </div>
        <div className="spread wrap">
          <h2>
            {t.name} · {rows.length}
          </h2>
          <button
            className="tw-light"
            disabled={!rows.length}
            onClick={() => exportRows(t.name, t.columns, rows)}
          >
            Export filtered CSV
          </button>
        </div>
        {rows.length ? (
          <div className="tw-table">
            <table>
              <thead>
                <tr>
                  {t.columns.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No matching records" />
        )}
        {limit < rows.length && (
          <button className="tw-link" onClick={() => more(limit + 50)}>
            Show more
          </button>
        )}
      </section>
    </>
  )
}
function Rules({ programs, data }: { programs: Program[]; data: Portal }) {
  const [id, pick] = useState('')
  const p = programs.find((x) => x.id === id) ?? programs[0]
  return p ? (
    <section className="tw-box tw-form">
      <h2>Graduation requirements</h2>
      <label>
        Program
        <select value={p.id} onChange={(e) => pick(e.target.value)}>
          {programs.map((v) => (
            <option value={v.id} key={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </label>
      <RuleForm key={p.id} p={p} data={data} />
    </section>
  ) : (
    <Empty title="No programs available" />
  )
}
function RuleForm({ p, data }: { p: Program; data: Portal }) {
  const save = useSave()
  const [quotas, set] = useState(p.rules.electives)
  const total = Object.values(quotas).reduce((n, v) => n + v, 0)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void save.run(async () => {
      await api('/results/rules', undefined, {
        id: p.id,
        rules: { minGpa: Number(f.get('minimum')), electives: quotas },
        reason: f.get('reason'),
      })
      await refresh(data.user.id)
    }, 'Program requirements saved.')
  }
  return (
    <form className="tw-form" onSubmit={submit}>
      <p>
        {p.target} degree credits · {p.target - p.elective} required · {p.elective} elective. Required
        courses, training and project completion are checked separately. Changes apply to this program
        across terms.
      </p>
      <label>
        Minimum CGPA
        <input
          type="number"
          min={0}
          max={4}
          step=".01"
          name="minimum"
          defaultValue={p.rules.minGpa}
          required
        />
      </label>
      <h3>
        Elective credits · {+total.toFixed(2)} of {p.elective}
      </h3>
      <div className="tw-fields">
        {Object.entries(quotas).map(([key, value]) => (
          <label key={key}>
            {label(key)}
            <input
              type="number"
              min={0}
              step=".01"
              max={p.elective}
              value={value}
              onChange={(e) => set({ ...quotas, [key]: Number(e.target.value) })}
              required
            />
          </label>
        ))}
      </div>
      <label>
        Reason for change
        <input required minLength={3} maxLength={600} name="reason" dir="auto" />
      </label>
      <div>
        <button className="primary" disabled={save.busy || +total.toFixed(2) !== p.elective}>
          Save requirements
        </button>
      </div>
      {save.feedback}
    </form>
  )
}
function Closure({ report: r, data, period: p }: { report: Stats; data: Portal; period: Period }) {
  const save = useSave()
  const [confirm, ask] = useState(false),
    [ids, select] = useState<string[]>([])
  const ready = r.checks.every((c) => !c.count)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body = r.closedAt
      ? { action: 'PLACE', id: p.id, nextId: f.get('next'), studentIds: ids }
      : { action: 'CLOSE', id: p.id, reason: f.get('reason') }
    void save.run(
      async () => {
        await api('/results/terms', undefined, body)
        await refresh(data.user.id)
        select([])
        ask(false)
      },
      r.closedAt ? 'Students placed in the next term.' : 'Term closed. Published results are locked.',
    )
  }
  return (
    <section className="tw-box tw-form">
      <div className="spread wrap">
        <h2>{r.closedAt ? 'Term closed' : 'Closing checklist'}</h2>
        <span className={'tag ' + (ready ? 'green' : 'amber')}>
          {r.closedAt ? fmt(r.closedAt) : ready ? 'Ready to close' : 'Action required'}
        </span>
      </div>
      {r.checks.map((c) => (
        <div key={c.name} className="ar-row">
          <span>{c.name}</span>
          <b>{c.count || 'Clear'}</b>
        </div>
      ))}
      {r.closedAt ? (
        <>
          <h3>Next-term placement</h3>
          <small>
            Levels use earned credits. Default groups, sections and eligible advisors carry forward.
            Existing placements are protected. Course registration still requires a separate application.
          </small>
          {r.next.length ? (
            <form onSubmit={submit} className="tw-form">
              <label>
                Destination term
                <select name="next">
                  {r.next.map((t) => (
                    <option value={t.id} key={t.id}>
                      {label(t.season)} {t.startYear + (t.season === 'FALL' ? 0 : 1)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Students to place
                <select
                  multiple
                  size={7}
                  value={ids}
                  onChange={(e) => select(Array.from(e.target.selectedOptions, (o) => o.value))}
                >
                  {r.progress.map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.name} · {s.studentNo}
                    </option>
                  ))}
                </select>
              </label>
              <div>
                <button className="primary" disabled={save.busy || !ids.length}>
                  Place selected students ({ids.length})
                </button>
              </div>
            </form>
          ) : (
            <p>Set up a later term in Academic setup first.</p>
          )}
        </>
      ) : p.archived ? (
        <p>This term is archived.</p>
      ) : (
        <>
          <p>
            Closing locks all published attempts and closes teaching groups for {p.faculty} ·{' '}
            {label(p.season)} {p.startYear + (p.season === 'FALL' ? 0 : 1)}. This action cannot be
            undone.
          </p>
          {confirm ? (
            <form className="tw-form" onSubmit={submit}>
              <label>
                Reason for closure
                <input name="reason" minLength={3} maxLength={600} required />
              </label>
              <div className="row wrap">
                <button className="primary" disabled={save.busy || !ready}>
                  Confirm closure
                </button>
                <button className="tw-link" type="button" onClick={() => ask(false)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div>
              <button className="primary" disabled={!ready} onClick={() => ask(true)}>
                Close faculty term
              </button>
            </div>
          )}
        </>
      )}
      {save.feedback}
    </section>
  )
}
