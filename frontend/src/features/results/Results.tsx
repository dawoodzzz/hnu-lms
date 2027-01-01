import { useSearchParams } from 'react-router-dom'
import { useState, type FormEvent } from 'react'
import { api } from '../../app/session'
import { Result, Empty } from '../../shared/ui'
import type { Portal } from '../../shared/queries'
import { label } from '../../shared/academic'
import { useTeaching, useSave, refresh, fmt } from '../teaching/shared'
import { Metrics, Students, type Person } from './Records'
import { Administration } from './Administration'

export type Period = {
  id: string
  termId: string
  facultyId: string
  faculty: string
  season: string
  startYear: number
  archived: boolean
  closed: boolean
}
type Revision = {
  id: string
  version: number
  state: string
  grade: string
  reason?: string
  decision?: string
  previous?: string
  source: string
  createdAt: string
  submittedBy: string
  reviewer?: string
  publisher?: string
}
type Row = {
  id: string
  code: string
  course: string
  groupId: string
  group: string
  student: string
  studentNo: string
  version: number
  scale: number
  closed: boolean
  state: string
  final: string | null
  history: Revision[]
  parts: {
    title: string
    id: string
    score: string | null
    maximum: string
    released: boolean
  }[]
}
type Context = { data: Portal; period: Period }
export function Results({ data }: { data: Portal }) {
  const doctor = data.user.role === 'DOCTOR'
  const q = useTeaching<Period[]>(data.user.id, '/results/terms')
  const [params] = useSearchParams()
  const [selected, change] = useState(''),
    [tab, choose] = useState('Results')
  const list = q.data ?? []
  const p =
    list.find((x) => x.id === selected) ??
    list.find((x) => x.termId === params.get('term')) ??
    list.find((x) => !x.archived) ??
    list[0]
  return (
    <div className="tw ar">
      <div className="spread wrap ar-bar">
        <h1>Academic results</h1>
        <button className="tw-link" onClick={() => void refresh(data.user.id)}>
          Refresh results
        </button>
      </div>
      <Result query={q}>
        {p ? (
          <>
            <div className="tw-top">
              <label>
                Faculty and term
                <select
                  aria-label="Faculty and term"
                  value={p.id}
                  onChange={(e) => change(e.target.value)}
                >
                  {list.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.faculty} · {label(t.season)} {t.startYear + (t.season === 'FALL' ? 0 : 1)}
                      {t.closed ? ' · Closed' : t.archived ? ' · Archived' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div className="tw-switch">
                {(doctor
                  ? ['Results', 'Advisees']
                  : ['Results', 'Records', 'Reports', 'Requirements', 'Close term']
                ).map((t) => (
                  <button key={t} aria-pressed={tab === t} onClick={() => choose(t)}>
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div key={p.id + tab}>
              {tab === 'Results' ? (
                <Gradebook data={data} period={p} />
              ) : doctor ? (
                <Advisees data={data} period={p} />
              ) : (
                <Administration data={data} period={p} tab={tab} />
              )}
            </div>
          </>
        ) : (
          <Empty title="No academic terms available" />
        )}
      </Result>
    </div>
  )
}
function Advisees({ data, period }: Context) {
  const q = useTeaching<Person[]>(
    data.user.id,
    '/results/advisees?termId=' + period.termId + '&facultyId=' + period.facultyId,
  )
  return (
    <Result query={q}>
      <h2>Assigned students</h2>
      <small>Read-only academic records for this term</small>
      <Students people={q.data ?? []} data={data} termId={period.termId} />
    </Result>
  )
}
function Gradebook({ data, period }: Context) {
  const q = useTeaching<Row[]>(
    data.user.id,
    '/results/roster?termId=' + period.termId + '&facultyId=' + period.facultyId,
  )
  const rows = q.data ?? []
  const [params] = useSearchParams()
  const linked = params.get('term') === period.termId
  const [group, pick] = useState(linked ? (params.get('group') ?? '') : ''),
    [id, select] = useState(linked ? (params.get('enrollment') ?? '') : ''),
    [search, find] = useState(''),
    [status, filter] = useState('')
  const groups = [...new Map(rows.map((r) => [r.groupId, r])).values()]
  const filtered = rows.filter(
    (r) =>
      (!group || r.groupId === group) &&
      (!status || r.state === status) &&
      (r.student + ' ' + r.studentNo + ' ' + r.code).toLowerCase().includes(search.toLowerCase()),
  )
  const selected = filtered.find((r) => r.id === id) ?? filtered[0]
  const count = (state: string) => rows.filter((r) => r.state === state).length
  return (
    <Result query={q}>
      <Metrics
        values={[
          ['To review', count('SUBMITTED'), 'Submitted by doctors'],
          ['Approved', count('APPROVED'), 'Awaiting publication'],
          [
            'Published',
            rows.filter((r) => r.final !== null).length,
            rows.length + ' course registrations',
          ],
        ]}
      />
      <div className="tw-fields ar-filters">
        <label>
          Course and group
          <select value={group} onChange={(e) => pick(e.target.value)}>
            <option value="">All groups</option>
            {groups.map((g) => (
              <option key={g.groupId} value={g.groupId}>
                {g.code} · {g.course} · {g.group}
              </option>
            ))}
          </select>
        </label>
        <label>
          Result status
          <select value={status} onChange={(e) => filter(e.target.value)}>
            <option value="">All statuses</option>
            {['DRAFT', 'SUBMITTED', 'APPROVED', 'RETURNED', 'PUBLISHED'].map((v) => (
              <option key={v} value={v}>
                {label(v)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Find a result
          <input
            value={search}
            placeholder="Student, ID or course code"
            type="search"
            onChange={(e) => find(e.target.value)}
          />
        </label>
      </div>
      {selected ? (
        <div className="ar-columns">
          <section className="tw-box tw-side">
            <h2>Students · {filtered.length}</h2>
            <div className="ar-list">
              {filtered.map((r) => (
                <button
                  key={r.id}
                  className="tw-activity"
                  aria-pressed={selected.id === r.id}
                  onClick={() => select(r.id)}
                >
                  <span>
                    <small>
                      {r.code} · Group {r.group}
                    </small>
                    <b>{r.student}</b>
                    <small>
                      {label(r.state)}
                      {r.final ? ' · ' + r.final : ''}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </section>
          <Decision key={selected.id + selected.state + selected.version} row={selected} data={data} />
        </div>
      ) : (
        <Empty title="No matching course results" />
      )}
    </Result>
  )
}
function Decision({ row: r, data }: { row: Row; data: Portal }) {
  const doctor = data.user.role === 'DOCTOR',
    current = r.history[0],
    pending = ['SUBMITTED', 'APPROVED'].includes(r.state)
  const [source, set] = useState('MANUAL'),
    [action, ask] = useState(''),
    save = useSave()
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget),
      reason = String(f.get('reason') ?? '').trim() || undefined
    const body = doctor
      ? {
          action: 'SUBMIT',
          enrollmentId: r.id,
          version: r.version,
          source,
          reason,
          ...(source === 'MANUAL'
            ? { percentage: Number(f.get('percentage')) }
            : source === 'SPECIAL'
              ? { special: f.get('special') }
              : {}),
        }
      : { action, enrollmentId: r.id, revisionId: current.id, reason }
    void save.run(async () => {
      await api('/results/decisions', undefined, body)
      await refresh(data.user.id)
    })
  }
  return (
    <section className="tw-box tw-form">
      <div className="spread wrap">
        <div>
          <h2>{r.student}</h2>
          <small>
            {r.studentNo} · {r.code} · Group {r.group}
          </small>
        </div>
        <span className="tag neutral">{label(r.state)}</span>
      </div>
      <h3>{r.course}</h3>
      <div className="tw-dates">
        <span>
          <small>Published activity grades</small>
          {r.parts.filter((p) => p.released).length} / {r.parts.length}
        </span>
        <span>
          <small>Official grade</small>
          {r.final ?? 'Unpublished'}
        </span>
        <span>
          <small>Grade scale</small>Version {r.scale}
        </span>
      </div>
      {!!r.parts.length && (
        <details>
          <summary>Assessment breakdown</summary>
          {r.parts.map((p) => (
            <div className="ar-row" key={p.id}>
              <span>{p.title}</span>
              <b>
                {p.score ?? '—'} / {p.maximum}
                {p.released ? '' : ' · Unreleased'}
              </b>
            </div>
          ))}
        </details>
      )}
      {pending && current && (
        <div className="tw-note">
          <small>
            {label(current.source)} · Submitted by {current.submittedBy}
          </small>
          <strong>
            {current.previous ? current.previous + ' → ' : ''}
            {current.grade}
          </strong>
          {current.source === 'WEIGHTED' && (
            <small>Return this earlier proposal to the doctor for manual entry.</small>
          )}
          <p dir="auto">{current.reason}</p>
        </div>
      )}
      {current?.state === 'RETURNED' && (
        <div className="tw-note">
          <b>Returned for review</b>
          <p>{current.decision}</p>
        </div>
      )}
      {r.closed ? (
        <small>This academic term is locked.</small>
      ) : doctor && !pending ? (
        <form className="tw-form" onSubmit={send}>
          <label>
            Result source
            <select value={source} onChange={(e) => set(e.target.value)}>
              <option value="MANUAL">Manual mark</option>
              <option value="SPECIAL">Special outcome</option>
            </select>
          </label>
          {source === 'MANUAL' && (
            <label>
              Final mark out of 100
              <input required name="percentage" type="number" min={0} max={100} step=".01" />
            </label>
          )}
          {source === 'SPECIAL' && (
            <label>
              Outcome
              <select name="special">
                <option value="IC">IC · Incomplete</option>
                <option value="Abs">Abs · Absent</option>
                <option value="DE">DE · Denied</option>
                <option value="CO">CO · Continuous</option>
              </select>
            </label>
          )}
          {(r.final || source === 'SPECIAL') && (
            <label>
              Reason
              <textarea name="reason" required minLength={3} maxLength={600} rows={2} dir="auto" />
            </label>
          )}
          <small>Results stay private until the faculty approves and publishes them.</small>
          <div>
            <button className="primary" disabled={save.busy}>
              {r.final ? 'Request correction' : 'Submit for review'}
            </button>
          </div>
        </form>
      ) : !doctor && pending ? (
        <form className="tw-form" onSubmit={send}>
          {!action ? (
            <div className="row wrap">
              <button
                type="button"
                className="primary"
                disabled={current.source === 'WEIGHTED'}
                onClick={() => ask(r.state === 'SUBMITTED' ? 'APPROVE' : 'PUBLISH')}
              >
                {r.state === 'SUBMITTED' ? 'Approve result' : 'Publish result'}
              </button>
              <button type="button" className="tw-light" onClick={() => ask('RETURN')}>
                Return to doctor
              </button>
            </div>
          ) : (
            <>
              {action === 'RETURN' ? (
                <label>
                  Return reason
                  <textarea name="reason" required minLength={3} maxLength={600} dir="auto" />
                </label>
              ) : (
                <p>
                  {action === 'APPROVE' ? 'Approve' : 'Publish'} {current.grade} for {r.student} in{' '}
                  {r.code}?{' '}
                  {action === 'PUBLISH' ? 'The student will be notified and the result locked.' : ''}
                </p>
              )}
              <div className="row wrap">
                <button className="primary" disabled={save.busy}>
                  Confirm {action.toLowerCase()}
                </button>
                <button type="button" className="tw-link" onClick={() => ask('')}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </form>
      ) : (
        <small>
          {pending
            ? 'Awaiting faculty review and publication.'
            : r.final
              ? 'Published results can only change through a reviewed correction.'
              : 'Waiting for the course doctor.'}
        </small>
      )}
      {save.feedback}
      {!!r.history.length && (
        <details>
          <summary>Result history · {r.history.length}</summary>
          {r.history.map((h) => (
            <div className="tw-review" key={h.id}>
              <b>
                {label(h.state)} · {h.previous ? h.previous + ' → ' : ''}
                {h.grade}
              </b>
              <small>
                {fmt(h.createdAt)} · {h.submittedBy}
                {h.reviewer ? ' · Reviewed by ' + h.reviewer : ''}
                {h.publisher ? ' · Published by ' + h.publisher : ''}
              </small>
              <p>{h.reason}</p>
              <p>{h.decision}</p>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
