import { useState } from 'react'
import type { Portal } from '../../shared/queries'
import { Result, Empty } from '../../shared/ui'
import { label } from '../../shared/academic'
import { useTeaching } from '../teaching/shared'
import '../../styles/teaching.css'
import '../../styles/results.css'

export type Person = { id: string; name: string; studentNo: string }
type Entry = {
  code: string
  course: string
  credits: number
  grade: string
  points: number
  mode: string
  scale: number
  percentage: number | null
  imported: boolean
}
type Term = {
  startYear: number
  season: string
  gpa: string | null
  pending: boolean
  credits: number
  attempts: Entry[]
}
type Requirement = {
  category: string
  earned: number
  needed: number
  remaining: number
  optional: number
  quota: number
  missing: string[]
}
type RecordData = {
  name: string
  studentNo: string
  program: string
  edition: string
  cgpa: string | null
  pending: boolean
  countedCredits: number
  terms: Term[]
  graduation: {
    eligible: boolean
    earned: number
    target: number
    remaining: number
    minGpa: number
    elective: number
    needsSplit: boolean
    blocks: string[]
    breakdown: Requirement[]
  }
}
export function exportRows(name: string, columns: string[], rows: (string | number)[][]) {
  const csv = [columns, ...rows]
    .map((line) =>
      line
        .map((value) => {
          const cell = String(value).replaceAll('"', '""')
          return '"' + (/^[\s]*[=+@-]/.test(cell) ? "'" : '') + cell + '"'
        })
        .join(','),
    )
    .join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'HNU-' + name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
export function Metrics({ values }: { values: [string, string | number, string][] }) {
  return (
    <div className="tw-summary">
      {values.map(([title, n, note]) => (
        <div key={title}>
          <small>{title}</small>
          <strong>{n}</strong>
          <span>{note}</span>
        </div>
      ))}
    </div>
  )
}
export function Records({
  data,
  studentId,
  termId,
}: {
  data: Portal
  studentId?: string
  termId?: string
}) {
  const search = new URLSearchParams()
  if (studentId) search.set('studentId', studentId)
  if (termId) search.set('termId', termId)
  const q = useTeaching<RecordData>(data.user.id, '/results/transcript?' + search.toString())
  const [tab, choose] = useState('Graduation')
  const r = q.data,
    g = r?.graduation
  const selected =
    r?.terms.find((t) => t.startYear === data.term?.startYear && t.season === data.term?.season) ??
    (!data.student ? r?.terms[0] : undefined)
  const title = (t: Term) => label(t.season) + ' ' + (t.startYear + (t.season === 'FALL' ? 0 : 1))
  return (
    <div className="tw ar">
      <Result query={q}>
        {r && g && (
          <>
            <div className="spread wrap ar-bar">
              <div>
                <h2>{r.name}</h2>
                <small>
                  {r.studentNo} · {r.program}
                </small>
              </div>
              <button
                className="tw-light"
                onClick={() =>
                  exportRows(
                    'Transcript',
                    [
                      'Term',
                      'Code',
                      'Course',
                      'Credits',
                      'Final mark / 100',
                      'Grade',
                      'Points',
                      'Scale',
                      'GPA treatment',
                    ],
                    r.terms.flatMap((t) =>
                      t.attempts.map((a) => [
                        title(t),
                        a.code,
                        a.course,
                        a.credits,
                        a.percentage ?? '',
                        a.grade,
                        a.points,
                        a.scale,
                        a.mode,
                      ]),
                    ),
                  )
                }
                disabled={!r.terms.length}
              >
                Export transcript
              </button>
            </div>
            <Metrics
              values={[
                [
                  data.student ? 'Term GPA' : 'Latest GPA',
                  selected?.gpa ?? '—',
                  selected?.pending
                    ? 'Pending results'
                    : selected
                      ? title(selected)
                      : 'No published grades',
                ],
                [
                  'Cumulative GPA',
                  r.cgpa ?? '—',
                  r.pending ? 'Pending results' : r.countedCredits + ' GPA credits',
                ],
                ['Degree credits', g.earned + ' / ' + g.target, g.remaining + ' remaining'],
              ]}
            />
            <section className="tw-box tw-form">
              <div className="spread wrap">
                <div className="tw-switch">
                  {['Graduation', 'Transcript'].map((t) => (
                    <button key={t} aria-pressed={tab === t} onClick={() => choose(t)}>
                      {t}
                    </button>
                  ))}
                </div>
                <span className={'tag ' + (g.eligible ? 'green' : 'amber')}>
                  {g.eligible ? 'Requirements met' : 'Requirements outstanding'}
                </span>
              </div>
              {tab === 'Graduation' ? (
                <>
                  <div>
                    <h3>Degree progress</h3>
                    <small>
                      {r.edition} · {g.elective} elective credits{' '}
                      {g.minGpa > 0 ? ' · Minimum CGPA ' + g.minGpa : ''}
                    </small>
                  </div>
                  <div className="ar-grid">
                    {g.breakdown.map((c) => (
                      <div className="ar-category" key={c.category}>
                        <div className="spread">
                          <b>{label(c.category)}</b>
                          <span>
                            {c.earned} / {c.needed}
                          </span>
                        </div>
                        <progress value={c.earned} max={c.needed || 1} />
                        <small>
                          {c.needed ? c.remaining + ' remaining' : 'No credit target'}
                          {c.quota || c.optional
                            ? ' · ' + c.optional + ' elective credits earned, ' + c.quota + ' required'
                            : ''}
                        </small>
                      </div>
                    ))}
                  </div>
                  {g.blocks.length > 0 && (
                    <div className="tw-note">
                      <b>What remains</b>
                      <ul>
                        {g.blocks.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <small>
                    Published results only. The highest counted attempt per course contributes to CGPA. A
                    withdrawal is excluded. An unresolved outcome holds the GPA until resolved.
                  </small>
                  {!r.terms.length && <Empty title="No published grades yet" />}
                  {r.terms.map((t) => (
                    <div key={title(t)}>
                      <div className="spread wrap ar-bar">
                        <h3>{title(t)}</h3>
                        <b>GPA {t.gpa ?? (t.pending ? 'Pending' : '—')}</b>
                      </div>
                      {t.attempts.map((a, i) => (
                        <div className="ar-row" key={a.code + i}>
                          <span>
                            <b>
                              {a.code} · {a.course}
                            </b>
                            <small>
                              {a.credits} credits · Scale {a.scale} · {label(a.mode)}
                              {a.imported ? ' · Imported' : ''}
                            </small>
                          </span>
                          <strong>
                            {a.percentage !== null ? a.percentage + ' / 100 · ' : ''}
                            {a.grade}
                          </strong>
                        </div>
                      ))}
                    </div>
                  ))}
                </>
              )}
            </section>
          </>
        )}
      </Result>
    </div>
  )
}
export function Students({ people, data, termId }: { people: Person[]; data: Portal; termId: string }) {
  const [id, pick] = useState(''),
    [filter, find] = useState('')
  const filtered = people.filter((p) =>
    (p.name + ' ' + p.studentNo).toLowerCase().includes(filter.trim().toLowerCase()),
  )
  const student = filtered.find((p) => p.id === id) ?? filtered[0]
  return (
    <>
      <div className="tw-fields">
        <label>
          Find a student
          <input
            type="search"
            value={filter}
            onChange={(e) => find(e.target.value)}
            placeholder="Student name or ID"
          />
        </label>
        {student && (
          <label>
            Student record
            <select value={student.id} onChange={(e) => pick(e.target.value)}>
              {filtered.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.studentNo}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {student ? (
        <Records data={data} key={student.id} studentId={student.id} termId={termId} />
      ) : (
        <Empty title="No students in your scope" />
      )}
    </>
  )
}
