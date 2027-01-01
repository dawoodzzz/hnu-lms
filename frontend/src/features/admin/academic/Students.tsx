import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Result, Empty, Icon } from '../../../shared/ui'
import { useAdmin, useRead } from '../shared'
import type { Context, Learner } from './model'
import { staffOf } from './model'
const size = 20
export function Students({ ctx }: { ctx: Context }) {
  const { user } = useAdmin()
  const { faculty: f, term: t, edit, available, data: d } = ctx
  const [page, setPage] = useState(0),
    [q, setQ] = useState(''),
    [program, setProgram] = useState(''),
    [ids, setIds] = useState<string[]>([])
  const params = new URLSearchParams({
    facultyId: f.id,
    termId: t!.id,
    limit: String(size),
    offset: String(page * size),
  })
  if (program) params.set('programId', program)
  if (q.trim()) params.set('q', q.trim())
  const query = useRead<{ rows: Learner[]; total: number }>(
    user.id,
    '/admin/academic/students?' + params,
  )
  const { rows, total } = query.data ?? { rows: [], total: 0 }
  const selected = rows.filter((s) => ids.includes(s.id) && !s.terms.length)
  const allowed = (s: Learner) =>
    s.user.state !== 'DISABLED' &&
    s.status === 'ACTIVE' &&
    s.admissionYear <= t!.startYear &&
    d.levels.some((l) => l.programId === s.currentProgramId)
  function reset(n = 0) {
    setPage(n)
    setIds([])
  }
  return (
    <section className="surface a-panel">
      <div className="spread wrap">
        <h2>Student terms</h2>
        {available && (
          <button
            className="primary"
            disabled={!selected.length}
            onClick={() => edit({ kind: 'placements', students: selected })}
          >
            <Icon name="admit" />
            Assign selected ({selected.length})
          </button>
        )}
      </div>
      <p className="small">
        Select students in one program for a bulk assignment. Enrollment is a separate step for each
        course.
      </p>
      <div className="a-filter">
        <label className="a-search">
          <Icon name="search" />
          <input
            type="search"
            placeholder="Student name, email or ID"
            aria-label="Find students"
            value={q}
            maxLength={140}
            onChange={(e) => {
              setQ(e.target.value)
              reset()
            }}
          />
        </label>
        <select
          aria-label="Student program"
          value={program}
          onChange={(e) => {
            setProgram(e.target.value)
            reset()
          }}
        >
          <option value="">All programs</option>
          {f.programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <Result query={query}>
        {!rows.length && <Empty icon="people" title="No matching students" />}
        {rows.map((s) => {
          const st = s.terms[0],
            ready = allowed(s),
            groups = (status: string) =>
              st?.enrollments
                .filter((e) => e.status === status)
                .map((e) => e.course.code + ' · Group ' + e.offering.code)
                .join(', '),
            enrolled = groups('ENROLLED'),
            pending = groups('PENDING_REVIEW'),
            waiting = groups('WAITLISTED')
          return (
            <article className="ac-row ac-student" key={s.id}>
              {available && !st && (
                <input
                  type="checkbox"
                  aria-label={'Select ' + s.user.nameEn}
                  disabled={
                    !ready || (!!selected.length && selected[0].currentProgramId !== s.currentProgramId)
                  }
                  checked={ids.includes(s.id)}
                  onChange={(e) =>
                    setIds(e.target.checked ? [...ids, s.id] : ids.filter((id) => id !== s.id))
                  }
                />
              )}
              <div>
                <b>{s.user.nameEn}</b>
                <small>
                  {s.studentNo} · {f.programs.find((p) => p.id === s.currentProgramId)?.name}
                </small>
                {st ? (
                  <>
                    <small>
                      {d.levels.find((l) => l.id === st.levelId)?.label} ·{' '}
                      {st.groupCode
                        ? 'Group ' + st.groupCode + ' / Section ' + st.sectionCode
                        : 'No default section'}{' '}
                      · {st.advisorId ? staffOf(d, st.advisorId) : 'No advisor'}
                    </small>
                    {enrolled && <small>Enrolled · {enrolled}</small>}
                    {waiting && (
                      <small>
                        Waitlist · {waiting}{' '}
                        <Link
                          className="route link"
                          to={'/requests?status=WAITLISTED&q=' + encodeURIComponent(s.studentNo)}
                        >
                          Review waitlist
                        </Link>
                      </small>
                    )}
                    {pending && (
                      <small>
                        Pending · {pending}{' '}
                        <Link
                          className="route link"
                          to={'/requests?q=' + encodeURIComponent(s.studentNo)}
                        >
                          Review requests
                        </Link>
                      </small>
                    )}
                  </>
                ) : (
                  <small>
                    {ready
                      ? 'Not assigned'
                      : !d.levels.some((l) => l.programId === s.currentProgramId)
                        ? 'Create a level for this program first.'
                        : 'Check admission year and account status.'}
                  </small>
                )}
              </div>
              {available && ready && (
                <div className="row wrap">
                  <button className="link" onClick={() => edit({ kind: 'placements', students: [s] })}>
                    {st ? 'Edit student term' : 'Assign to term'}
                  </button>
                  {st && s.user.state === 'ACTIVE' && (
                    <button className="a-outline" onClick={() => edit({ kind: 'enroll', student: s })}>
                      Enroll
                    </button>
                  )}
                </div>
              )}
            </article>
          )
        })}
        <div className="spread a-pager">
          <small>
            {total} students · Page {page + 1}
          </small>
          <div className="row">
            <button
              className="a-square"
              aria-label="Previous students"
              disabled={!page}
              onClick={() => reset(page - 1)}
            >
              <Icon name="left" />
            </button>
            <button
              className="a-square"
              aria-label="Next students"
              disabled={(page + 1) * size >= total}
              onClick={() => reset(page + 1)}
            >
              <Icon name="right" />
            </button>
          </div>
        </div>
      </Result>
    </section>
  )
}
