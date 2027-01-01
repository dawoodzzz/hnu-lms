import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { queries } from '../../../app/session'
import { label, termName } from '../../../shared/academic'
import { Icon, Empty, Result } from '../../../shared/ui'
import { Title, useAdmin, useRead, adminKey } from '../shared'
import type { Context, Setup, Editor } from './model'
import { catalogFor, days, editable, nameOf, sectionsOf, staffOf } from './model'
import { SetupEditor } from './Editor'
import { Students } from './Students'
import { Imports } from './Imports'
import { Readiness } from './Readiness'
import '../../../styles/academic.css'

const tabs = [
  'Terms',
  'Levels',
  'Catalog',
  'Groups & sections',
  'Timetable',
  'Students',
  'Imports',
  'Readiness & scales',
]
const date = (value: string) => value.slice(0, 10)
export function Academic() {
  const { faculties, root } = useAdmin()
  const [params, change] = useSearchParams()
  const faculty = faculties.find((f) => f.id === params.get('faculty')) ?? faculties[0]
  if (!faculty) return <Empty icon="campus" title="Create a faculty first" />
  return (
    <SetupView
      key={faculty.id}
      faculty={faculty}
      select={(id) =>
        change({ faculty: id, ...(params.get('tab') === 'students' ? { tab: 'students' } : {}) })
      }
      root={root}
    />
  )
}
function SetupView({
  faculty,
  select,
  root,
}: {
  faculty: Context['faculty']
  select: (id: string) => void
  root: boolean
}) {
  const { user, faculties } = useAdmin()
  const [termId, setTerm] = useState('')
  const [params] = useSearchParams()
  const [page, setPage] = useState(
    params.get('tab') === 'imports'
      ? 6
      : params.get('tab') === 'students'
        ? tabs.indexOf('Students')
        : 0,
  )
  const [panel, edit] = useState<Editor | null>(null)
  const [notice, notify] = useState('')
  const query = useRead<Setup>(
    user.id,
    '/admin/academic?facultyId=' + faculty.id + (termId ? '&termId=' + termId : ''),
  )
  const d = query.data
  useEffect(() => {
    if (termId || !d?.terms.length) return
    const today = new Date().toISOString().slice(0, 10)
    const now = d.terms.find((t) => !t.archived && date(t.startsOn) <= today && date(t.endsOn) >= today)
    setTerm((now ?? d.terms.find((t) => !t.archived) ?? d.terms[0]).id)
  }, [termId, d])
  const term = d?.terms.find((t) => t.id === termId)
  const policy = d?.policies.find((p) => p.termId === termId)
  const available = !!policy && !policy.archived && !term?.archived && faculty.active
  const ctx = d
    ? {
        faculty,
        data: d,
        term,
        policy,
        available,
        edit: (p: Editor) => {
          notify('')
          edit(p)
        },
      }
    : undefined
  async function done(id: string, title: string) {
    const createdTerm = panel?.kind === 'terms'
    await Promise.all(
      [adminKey(user.id), ['terms', user.id], ['offerings', user.id], ['roster', user.id]].map(
        (queryKey) => queries.invalidateQueries({ queryKey }),
      ),
    )
    edit(null)
    if (createdTerm) setTerm(id)
    notify(title + ' · Saved')
  }
  return (
    <div className="ac-setup">
      <Title
        title="Academic setup"
        sub={root ? 'University calendar and faculty operations' : 'Faculty of ' + faculty.name}
      >
        <button className="a-outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <Icon name="refresh" />
          Refresh
        </button>
        {root && (
          <button disabled={!ctx} className="primary" onClick={() => ctx?.edit({ kind: 'terms' })}>
            <Icon name="plus" />
            Add term
          </button>
        )}
      </Title>
      <Result query={query}>
        {ctx && (
          <>
            <div className="ac-scope surface">
              <span className="a-code">
                <Icon name="campus" />
              </span>
              {root ? (
                <label>
                  Faculty
                  <select
                    aria-label="Setup faculty"
                    value={faculty.id}
                    onChange={(e) => select(e.target.value)}
                  >
                    {faculties.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div>
                  <small>Faculty</small>
                  <b>{faculty.name}</b>
                </div>
              )}
              <label>
                Academic term
                <select
                  aria-label="Setup term"
                  value={termId}
                  onChange={(e) => {
                    notify('')
                    setTerm(e.target.value)
                  }}
                >
                  {!ctx.data.terms.length && <option value="">No terms</option>}
                  {ctx.data.terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {termName(t)}
                      {t.archived ? ' · Archived' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <span className={'tag ' + (available ? 'ac-ready' : 'neutral')}>
                {available
                  ? 'Configured'
                  : term?.archived || policy?.archived
                    ? 'Archived'
                    : 'Setup pending'}
              </span>
            </div>
            <div className="ac-tabs" role="group" aria-label="Academic setup pages">
              {tabs.map((tab, i) => (
                <button
                  key={tab}
                  aria-pressed={page === i}
                  onClick={() => {
                    setPage(i)
                    notify('')
                  }}
                >
                  {tab}
                </button>
              ))}
            </div>
            {notice && (
              <div className="a-success" role="status">
                <Icon name="check" />
                {notice}
                <button aria-label="Dismiss" onClick={() => notify('')}>
                  <Icon name="close" />
                </button>
              </div>
            )}
            <div key={page + termId}>
              {page === 0 ? (
                <Terms ctx={ctx} />
              ) : page === 1 ? (
                <Levels ctx={ctx} />
              ) : page === 2 ? (
                <Catalog ctx={ctx} />
              ) : page === 6 ? (
                <Imports ctx={ctx} />
              ) : page === 7 ? (
                <Readiness ctx={ctx} />
              ) : !policy ? (
                <section className="surface a-panel">
                  <Empty icon="calendar" title="Set up the faculty term first">
                    Configure registration and credit limits under Terms.
                  </Empty>
                  <button className="a-outline" onClick={() => setPage(0)}>
                    Go to terms
                  </button>
                </section>
              ) : page === 3 ? (
                <Groups ctx={ctx} />
              ) : page === 4 ? (
                <Timetable ctx={ctx} />
              ) : (
                <Students ctx={ctx} />
              )}
            </div>
            {panel && <SetupEditor ctx={ctx} panel={panel} close={() => edit(null)} onSuccess={done} />}
          </>
        )}
      </Result>
    </div>
  )
}
function Terms({ ctx }: { ctx: Context }) {
  const { root } = useAdmin()
  const { term: t, policy: r, edit, faculty } = ctx
  if (!t)
    return (
      <section className="surface">
        <Empty icon="calendar" title="No academic terms yet">
          {root
            ? 'Create a term to start the calendar.'
            : 'A super administrator can create the university calendar.'}
        </Empty>
      </section>
    )
  const metrics = [
    ['Groups', ctx.data.groups.length],
    ['Sections', ctx.data.groups.reduce((n, g) => n + g.sections.length, 0)],
    ['Weekly meetings', ctx.data.groups.reduce((n, g) => n + g.meetings.length, 0)],
  ]
  return (
    <>
      <div className="ac-summary">
        {metrics.map(([key, value]) => (
          <div key={key}>
            <small>{key}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="surface a-panel ac-block">
        <div className="spread wrap">
          <h2>{termName(t)} · University calendar</h2>
          {root && (
            <div className="row wrap">
              {!t.archived && !t.locked && (
                <button className="link" onClick={() => edit({ kind: 'terms', row: t })}>
                  Edit dates
                </button>
              )}
              <button
                className="link"
                onClick={() => edit({ kind: 'archive', entity: 'term', row: t, name: termName(t) })}
              >
                {t.archived ? 'Restore term' : 'Archive term'}
              </button>
            </div>
          )}
        </div>
        <p className="small">
          Academic year {t.startYear} / {t.startYear + 1} · {date(t.startsOn)} to {date(t.endsOn)}
        </p>
      </div>
      <section className="surface a-panel ac-block">
        <div className="spread wrap">
          <h2>{faculty.name} · Registration rules</h2>
          {!t.archived && (
            <div className="row wrap">
              {r && (
                <button
                  className="link"
                  onClick={() =>
                    edit({
                      kind: 'archive',
                      entity: 'facultyTerm',
                      row: r,
                      name: faculty.name + ' · ' + termName(t),
                    })
                  }
                >
                  {r.archived ? 'Restore faculty term' : 'Archive faculty term'}
                </button>
              )}
              {!r?.archived && (
                <button
                  className={r ? 'a-outline' : 'primary'}
                  onClick={() => edit({ kind: 'policies' })}
                >
                  <Icon name={r ? 'edit' : 'plus'} />
                  {r ? 'Edit registration rules' : 'Set up faculty term'}
                </button>
              )}
            </div>
          )}
        </div>
        {r ? (
          <>
            <p className="small">
              All times in Cairo · Grade scale {r.scaleVersion} · Grade improvement{' '}
              {r.allowImprovement ? 'allowed' : 'off'}
            </p>
            <div className="ac-rules">
              {[
                ['Registration', r.registerFrom, r.registerUntil],
                ['Add / drop', r.addDropFrom, r.addDropUntil],
                ['Late deadline', r.lateUntil],
                ['Withdrawal deadline', r.withdrawUntil],
              ].map(([name, a, b]) => (
                <div key={name}>
                  <small>{name}</small>
                  <b>
                    {a?.replace('T', ' ') ?? 'Off'}
                    {b && ' — ' + b.replace('T', ' ')}
                  </b>
                </div>
              ))}
            </div>
            <div className="ac-rules ac-limits">
              {[
                ['GPA below ' + r.lowCutoff, r.lowLimit],
                ['Standard', r.standardLimit],
                ['GPA from ' + r.highCutoff, r.highLimit],
                ['New students', r.entrantLimit],
              ].map(([name, v]) => (
                <div key={name}>
                  <small>{name}</small>
                  <b>{v == null ? 'Not set' : v + ' credits'}</b>
                </div>
              ))}
            </div>
          </>
        ) : (
          <Empty icon="calendar" title="No registration rules yet">
            Set deadlines and credit limits for this faculty.
          </Empty>
        )}
      </section>
    </>
  )
}
function Levels({ ctx }: { ctx: Context }) {
  const { edit, faculty, data } = ctx
  return (
    <>
      <div className="ac-heading">
        <h2>Program levels</h2>
        <button
          className="primary"
          disabled={!faculty.programs.length}
          onClick={() => edit({ kind: 'levels' })}
        >
          <Icon name="plus" />
          Add level
        </button>
      </div>
      {!faculty.programs.length && <Empty title="Create a program in Faculties first" icon="campus" />}
      {faculty.programs.map((p) => (
        <div className="surface a-panel ac-block" key={p.id}>
          <h2>
            {p.code} · {p.name}
          </h2>
          {!data.levels.some((l) => l.programId === p.id) && <Empty title="No levels yet" />}
          {data.levels
            .filter((l) => l.programId === p.id)
            .map((l) => (
              <div key={l.id} className="ac-row">
                <span className="a-code">{l.number}</span>
                <b>{l.label}</b>
                <small>{l.minCredits} credits required</small>
                <button className="link" onClick={() => edit({ kind: 'levels', row: l })}>
                  Edit level
                </button>
              </div>
            ))}
        </div>
      ))}
    </>
  )
}
function Catalog({ ctx }: { ctx: Context }) {
  const { edit, data, faculty } = ctx
  const [q, set] = useState(''),
    [program, select] = useState('')
  const rows = data.courses.filter(
    (c) =>
      (!program || c.plans.some((p) => p.programId === program)) &&
      [c.titleEn, c.titleAr, c.code].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <>
      <div className="a-filter ac-heading">
        <label className="a-search">
          <Icon name="search" />
          <input
            aria-label="Search catalog"
            placeholder="Course code or name"
            type="search"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <select value={program} aria-label="Catalog program" onChange={(e) => select(e.target.value)}>
          <option value="">All programs</option>
          {faculty.programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          className="primary"
          disabled={!faculty.programs.length}
          onClick={() => edit({ kind: 'courses' })}
        >
          <Icon name="plus" />
          Add course
        </button>
      </div>
      {!rows.length && <Empty title="No matching courses" />}
      {rows.map((c) => (
        <section className="surface a-panel ac-block" key={c.id}>
          <div className="spread wrap">
            <h2>
              <span className="ac-code">{c.code}</span> {c.titleEn}
            </h2>
            <div className="row wrap">
              {c.archived && <span className="tag neutral">Archived</span>}
              {c.canEdit ? (
                <>
                  {!c.archived && (
                    <button className="link" onClick={() => edit({ kind: 'courses', row: c })}>
                      Edit course
                    </button>
                  )}
                  <button
                    className="link"
                    onClick={() => edit({ kind: 'archive', entity: 'course', row: c, name: c.code })}
                  >
                    {c.archived ? 'Restore' : 'Archive'}
                  </button>
                </>
              ) : (
                <small>Shared · University managed</small>
              )}
              {!c.archived && c.plans.length < faculty.programs.length && (
                <button className="a-outline" onClick={() => edit({ kind: 'plans', course: c })}>
                  Link program
                </button>
              )}
            </div>
          </div>
          {c.titleAr && (
            <div className="ac-ar" lang="ar">
              {c.titleAr}
            </div>
          )}
          <p className="small">
            {c.credits} credits · Lecture {c.lectureHours} h · Tutorial {c.tutorialHours} h · Lab{' '}
            {c.labHours} h · Workshop {c.workshopHours} h
          </p>
          <p>Prerequisites · {c.requirements.map((v) => v.code).join(', ') || 'None'}</p>
          {c.plans.map((p) => (
            <div className="ac-row" key={p.id}>
              <b>{faculty.programs.find((v) => v.id === p.programId)?.name}</b>
              <small>
                {!p.active ? 'Retired · ' : ''}
                {label(p.category)} · {p.mandatory ? 'Required' : 'Elective'} ·{' '}
                {data.levels.find((l) => l.id === p.levelId)?.label ?? 'Any level'} ·{' '}
                {p.season ? label(p.season) : 'Any season'}
              </small>
              {!c.archived && (
                <button className="link" onClick={() => edit({ kind: 'plans', course: c, row: p })}>
                  Edit plan
                </button>
              )}
            </div>
          ))}
        </section>
      ))}
    </>
  )
}
function Groups({ ctx }: { ctx: Context }) {
  const { data: d, faculty, edit, available } = ctx
  const [q, set] = useState('')
  const filtered = d.groups.filter((g) =>
    [nameOf(g, d), staffOf(d, g.doctorId), d.courses.find((c) => c.id === g.courseId)?.titleEn]
      .join(' ')
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  )
  return (
    <>
      <div className="a-filter ac-heading">
        <label className="a-search">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Find group"
            placeholder="Course, group or doctor"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {available && (
          <button
            className="primary"
            disabled={!catalogFor(d).length}
            onClick={() => edit({ kind: 'groups' })}
          >
            <Icon name="plus" />
            Add group
          </button>
        )}
      </div>
      {!filtered.length && (
        <Empty title="No groups to show">Choose an active course from the faculty catalog.</Empty>
      )}
      {filtered.map((g) => (
        <section key={g.id} className="surface a-panel ac-block">
          <div className="spread wrap">
            <h2>
              {nameOf(g, d)} <span className="ac-code">{label(g.state)}</span>
            </h2>
            <div className="row wrap">
              {available && !d.courses.find((c) => c.id === g.courseId)?.archived && (
                <button className="link" onClick={() => edit({ kind: 'groups', row: g })}>
                  Edit group
                </button>
              )}
              {available && editable(g, d) && (
                <>
                  <button className="a-outline" onClick={() => edit({ kind: 'meetings', group: g })}>
                    Add meeting
                  </button>
                  <button className="a-outline" onClick={() => edit({ kind: 'sections', group: g })}>
                    Add section
                  </button>
                </>
              )}
            </div>
          </div>
          <p>
            {d.courses.find((c) => c.id === g.courseId)?.titleEn} · Dr. {staffOf(d, g.doctorId)}
          </p>
          <p className="small">
            {g._count.enrollments} / {g.capacity} seats filled · {g.meetings.length} weekly meetings
          </p>
          {g.sections.map((s) => (
            <div key={s.id} className="ac-row">
              <b>Section {s.sectionCode}</b>
              <small>
                {faculty.programs.find((p) => p.id === s.programId)?.name ?? 'Shared'} ·{' '}
                {s._count.enrollments} / {s.capacity} seats
              </small>
              <span>{s.assistants.map((a) => staffOf(d, a.taId)).join(', ') || 'No TA assigned'}</span>
              {available && editable(g, d) && (
                <button className="link" onClick={() => edit({ kind: 'sections', group: g, row: s })}>
                  Edit section
                </button>
              )}
            </div>
          ))}
        </section>
      ))}
    </>
  )
}
function Timetable({ ctx }: { ctx: Context }) {
  const { data: d, edit, faculty, available } = ctx
  const [group, select] = useState('')
  const slots = d.groups
    .filter((g) => !group || g.id === group)
    .flatMap((g) => g.meetings.map((m) => ({ m, g })))
    .sort((a, b) => a.m.startsAt.localeCompare(b.m.startsAt))
  return (
    <>
      <div className="a-filter ac-heading">
        <select value={group} aria-label="Timetable group" onChange={(e) => select(e.target.value)}>
          <option value="">All groups · Cairo time</option>
          {d.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {nameOf(g, d)}
            </option>
          ))}
        </select>
        {available && (
          <button
            className="primary"
            disabled={!d.groups.some((g) => editable(g, d))}
            onClick={() =>
              edit({ kind: 'meetings', group: d.groups.find((g) => g.id === group && editable(g, d)) })
            }
          >
            <Icon name="plus" />
            Add meeting
          </button>
        )}
      </div>
      {!slots.length && <Empty title="No scheduled meetings" icon="calendar" />}
      {[7, 1, 2, 3, 4, 5, 6]
        .filter((i) => slots.some(({ m }) => m.weekday === i))
        .map((i) => (
          <section key={i} className="surface a-panel ac-block">
            <h2>{days[i]}</h2>
            {slots
              .filter(({ m }) => m.weekday === i)
              .map(({ g, m }) => (
                <div key={m.id} className="ac-row ac-slot">
                  <span className="ac-code">
                    {m.startsAt} – {m.endsAt}
                  </span>
                  <div>
                    <b>{nameOf(g, d)}</b>
                    <small>
                      {sectionsOf(g, faculty).find((v) => v.value === m.sectionId)?.label ??
                        'Whole group'}{' '}
                      · {label(m.kind)} · {m.room}
                    </small>
                  </div>
                  {available &&
                    editable(g, d) &&
                    (!m._count.attendance && !m._count.sessions ? (
                      <div className="row">
                        <button
                          className="link"
                          onClick={() => edit({ kind: 'meetings', group: g, row: m })}
                        >
                          Edit meeting
                        </button>
                        <button
                          className="link"
                          onClick={() => edit({ kind: 'remove-meeting', group: g, row: m })}
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <small>Attendance recorded · Locked</small>
                    ))}
                </div>
              ))}
          </section>
        ))}
    </>
  )
}
