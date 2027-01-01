import { useRef, useState } from 'react'
import { api, message, queries } from '../../../app/session'
import { Icon, Result } from '../../../shared/ui'
import { adminKey, fullDate, useAdmin, useRead } from '../shared'
import type { Context } from './model'
import '../../../styles/imports.css'

type Totals = {
  coverage?: string
  courses?: number
  credits?: number
  contactHours?: number
  students?: number
  attempts?: number
}
type Batch = {
  id: string
  source: string
  kind: string
  version: string
  digest: string
  cohort: number
  createdAt: string
  program: { code: string; name: string }
  actor: { nameEn: string } | null
  status: string
  totals: Totals
}
type Row = {
  type: string
  key: string
  state: 'NEW' | 'MATCH' | 'CONFLICT' | 'REJECTED'
  page: number | null
  detail: string
}
type Report = {
  id?: string
  digest: string | null
  preview: string | null
  valid: boolean
  existing: boolean
  applied: boolean
  created: number
  totals: Totals | null
  rows: Row[]
}
type Details = {
  snapshot: { package?: unknown }
  attempts: {
    student: { studentNo: string }
    course: { code: string }
    band: { code: string; version: number }
    sourceCode: string
    startYear: number
    season: string
    sourcePage: number
    percentage: string | null
  }[]
}
const base = '/admin/academic/imports'
const states = { NEW: 'New', MATCH: 'Matching', CONFLICT: 'Conflicting', REJECTED: 'Rejected' }
function download(data: unknown, filename: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  )
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename + '.json'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function template(ctx: Context, history: boolean, programId: string) {
  const f = ctx.faculty,
    p = f.programs.find((p) => p.id === programId)
  const year = ctx.term?.startYear ?? new Date().getFullYear()
  const header = { schemaVersion: 1, status: 'DRAFT_FOR_REVIEW', source: '', cohort: year, version: '' }
  if (history)
    return {
      ...header,
      kind: 'HISTORY',
      facultyCode: f.code,
      programCode: p?.code ?? '',
      target: { startYear: year, season: ctx.term?.season ?? 'FALL' },
      students: [
        {
          studentNo: '',
          expectedAttempts: 1,
          earnedCredits: 0,
          attempts: [
            {
              startYear: year - 1,
              season: 'SPRING',
              sourcePage: 1,
              sourceCode: '',
              courseCode: '',
              credits: 0,
              percentage: null,
              grade: '',
              scaleVersion: 1,
              publishedAt: '',
            },
          ],
        },
      ],
    }
  const levels = ctx.data.levels
    .filter((l) => l.programId === programId)
    .map((l) => ({ number: l.number, label: l.label, minCredits: Number(l.minCredits), sourcePage: 1 }))
  return {
    ...header,
    kind: 'CURRICULUM',
    coverage: 'PARTIAL',
    faculty: { code: f.code, name: f.name, unitLabel: f.unitLabel, sourcePage: 1 },
    program: {
      code: p?.code ?? '',
      name: p?.name ?? '',
      nameAr: '',
      graduationCredits: Number(p?.graduationCredits ?? 0),
      electiveCredits: Number(p?.electiveCredits ?? 0),
      sourcePage: 1,
    },
    levels: levels.length ? levels : [{ number: 0, label: 'Preparatory', minCredits: 0, sourcePage: 1 }],
    courses: [
      {
        code: '',
        titleEn: '',
        titleAr: '',
        credits: 0,
        lectureHours: 0,
        tutorialHours: 0,
        labHours: 0,
        workshopHours: 0,
        sourcePage: 1,
        prerequisites: null,
        plan: { mandatory: true, level: levels[0]?.number ?? 0, season: 'FALL', category: null },
      },
    ],
  }
}
function Summary({ totals: t }: { totals: Totals }) {
  const metrics =
    t.courses !== undefined
      ? [
          [t.courses, 'Courses'],
          [t.credits, 'Credit hours'],
          [t.contactHours, 'Weekly contact hours'],
        ]
      : [
          [t.students, 'Students'],
          [t.attempts, 'Published attempts'],
        ]
  return (
    <div className="imp-metrics">
      {metrics.map(([v, label]) => (
        <div key={label}>
          <strong>{v}</strong>
          <span>{label}</span>
        </div>
      ))}
    </div>
  )
}
function Detail({
  batch,
  onPreview,
}: {
  batch: Batch
  onPreview: (value: unknown, name: string) => void
}) {
  const { user } = useAdmin()
  const query = useRead<Details>(user.id, base + '/' + batch.id)
  const pack = query.data?.snapshot.package
  return (
    <div className="imp-detail">
      <Result query={query}>
        <Summary totals={batch.totals} />
        <p>
          <bdi>{batch.source}</bdi> · {batch.actor?.nameEn ?? 'System'} · {fullDate(batch.createdAt)}
        </p>
        <code>{batch.digest}</code>
        {batch.totals.coverage === 'PARTIAL' && <p>Partial plan. Graduation checks are unavailable.</p>}
        {pack !== undefined ? (
          <div className="row wrap">
            <button className="a-outline" onClick={() => onPreview(pack, batch.version)}>
              Preview saved plan
            </button>
            <button className="link" onClick={() => download(pack, batch.version)}>
              Download JSON
            </button>
          </div>
        ) : (
          <div className="imp-scroll">
            {query.data?.attempts.map((a, i) => (
              <p key={i}>
                {a.student.studentNo} · {a.season} {a.startYear} · {a.sourceCode} → {a.course.code} ·{' '}
                {a.band.code} · Scale {a.band.version} · p. {a.sourcePage}
              </p>
            ))}
          </div>
        )}
      </Result>
    </div>
  )
}
export function Imports({ ctx }: { ctx: Context }) {
  const { user, root } = useAdmin()
  const batches = useRead<Batch[]>(user.id, base + '?facultyId=' + ctx.faculty.id)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const [program, setProgram] = useState(ctx.faculty.programs[0]?.id ?? '')
  const [report, setReport] = useState<Report>(),
    [name, setName] = useState(''),
    [filter, select] = useState(''),
    [confirmed, confirm] = useState(false)
  const [open, expand] = useState<string>()
  const input = useRef<HTMLInputElement>(null),
    file = useRef<unknown>(null),
    head = useRef<HTMLElement>(null)
  const shown = report?.rows.filter((row) => !filter || row.state === filter) ?? []
  async function preview(value: unknown, filename: string) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    confirm(false)
    select('')
    setReport(undefined)
    file.current = value
    setName(filename)
    try {
      const resp = await api<{ data: Report }>(base + '/preview', undefined, { package: value })
      setReport(resp.data)
      requestAnimationFrame(() => head.current?.scrollIntoView({ block: 'start' }))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  async function load(f: File) {
    setReport(undefined)
    setNotice('')
    setError('')
    if (f.size > 1900000 || !f.name.toLowerCase().endsWith('.json'))
      return setError('Choose a JSON package smaller than 1.9 MB.')
    try {
      await preview(JSON.parse((await f.text()).replace(/^\uFEFF/, '')), f.name)
    } catch {
      setError('This file is not valid JSON. Download a template and check the file format.')
    }
  }
  async function apply() {
    if (!report?.valid || !confirmed || busy) return
    setBusy(true)
    setError('')
    try {
      const { data } = await api<{ data: Report }>(base + '/apply', undefined, {
        package: file.current,
        preview: report.preview,
        confirmed,
      })
      setReport(data)
      setNotice(
        data.existing
          ? 'Already imported. No records changed.'
          : 'Version saved. ' + data.created + ' new records.',
      )
      await queries.invalidateQueries({ queryKey: adminKey(user.id) })
    } catch (e) {
      setError(message(e))
      confirm(false)
    } finally {
      setBusy(false)
    }
  }
  const header = file.current as {
    faculty?: { code: string }
    facultyCode?: string
    program?: { code: string }
    programCode?: string
    cohort?: number
    kind?: string
    status?: string
    version?: string
  } | null
  const dest = header?.faculty?.code ?? header?.facultyCode
  return (
    <div className="imp">
      <section className="surface a-panel" ref={head}>
        <div className="ac-heading">
          <h2>Curriculum & records</h2>
          <span className="tag ac-ready">{ctx.faculty.name}</span>
        </div>
        <p>Check a curriculum or a cohort’s published results before saving a version.</p>
        <div className="imp-upload">
          <span className="a-code">
            <Icon name="file" />
          </span>
          <div>
            <strong>Review an academic package</strong>
            <small>JSON · Up to 1.9 MB · Drafts can only be reviewed</small>
          </div>
          <input
            ref={input}
            hidden
            type="file"
            aria-label="Academic package"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void load(f)
            }}
          />
          <button
            type="button"
            disabled={busy}
            className="primary"
            onClick={() => input.current?.click()}
          >
            {busy ? 'Checking…' : 'Choose file'}
          </button>
        </div>
        <details className="imp-help">
          <summary>Templates and file requirements</summary>
          <p>
            Use one version per program and admission year. Include source pages and both course titles.
            Use [] only for a verified absence of prerequisites. Keep unknown fields empty until
            reviewed.
          </p>
          <p>
            For prior results, assign students to the target term first. Include every attempt, the
            original course code, equivalent course, scale version and publication date. Include failures
            and withdrawals in the attempt count.
          </p>
          <p>
            Keep the draft status until the records are verified. Use APPROVED for authorized data or
            PILOT for simulation only. A full plan must reconcile all mandatory and elective credits.
          </p>
          <div className="row wrap">
            <select
              aria-label="Template program"
              value={program}
              onChange={(e) => setProgram(e.target.value)}
            >
              {ctx.faculty.programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="">New program</option>
            </select>
            <button
              className="link"
              onClick={() => download(template(ctx, false, program), 'curriculum-template')}
            >
              Curriculum template
            </button>
            <button
              className="link"
              disabled={!program}
              onClick={() => download(template(ctx, true, program), 'history-template')}
            >
              Prior results template
            </button>
          </div>
        </details>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="a-success">
            {notice}
          </p>
        )}
        {report && (
          <div className="imp-report">
            <div className="ac-heading">
              <h3>{name}</h3>
              <button
                className="link"
                onClick={() => {
                  setReport(undefined)
                  setError('')
                  setNotice('')
                }}
              >
                Close preview
              </button>
            </div>
            {report.totals && (
              <>
                <p>
                  Faculty {dest} · Program {header?.program?.code ?? header?.programCode} · Cohort{' '}
                  {header?.cohort} · {header?.version} · {header?.status}
                </p>
                {root && dest !== ctx.faculty.code && (
                  <p className="notice">
                    This file targets a different faculty. Verify the faculty code before saving.
                  </p>
                )}
                <Summary totals={report.totals} />
              </>
            )}
            {report.digest && (
              <details className="imp-help">
                <summary>Package fingerprint</summary>
                <code>{report.digest}</code>
              </details>
            )}
            <div className="imp-filters">
              <button aria-pressed={!filter} onClick={() => select('')}>
                All {report.rows.length}
              </button>
              {Object.entries(states).map(([key, label]) => (
                <button key={key} aria-pressed={filter === key} onClick={() => select(key)}>
                  {label} {report.rows.filter((r) => r.state === key).length}
                </button>
              ))}
            </div>
            <div className="imp-scroll" tabIndex={0}>
              {shown.map((r, i) => (
                <div key={i} className="imp-line">
                  <div>
                    <b>{r.key}</b>
                    <small>
                      {r.type}
                      {r.page ? ' · p. ' + r.page : ''}
                    </small>
                  </div>
                  <span dir="auto">{r.detail}</span>
                  <strong className={'imp-' + r.state}>{states[r.state]}</strong>
                </div>
              ))}
              {!shown.length && <p>No records in this category.</p>}
            </div>
            {!report.valid ? (
              <p role="alert" className="form-error">
                Nothing was saved. Resolve the issues and preview a corrected file.
              </p>
            ) : report.existing ? (
              <p className="notice">This exact version is already saved. No new records.</p>
            ) : (
              !report.applied && (
                <div className="imp-confirm">
                  <label>
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => confirm(e.target.checked)}
                    />{' '}
                    I checked the source, faculty, program and cohort. I authorize this version.
                  </label>
                  <button className="primary" disabled={!confirmed || busy} onClick={() => void apply()}>
                    Save version
                  </button>
                </div>
              )
            )}
          </div>
        )}
      </section>
      <section className="surface a-panel">
        <div className="ac-heading">
          <h2>Version history</h2>
          <button className="link" onClick={() => void batches.refetch()}>
            Refresh versions
          </button>
        </div>
        <Result query={batches}>
          {!batches.data?.length && <p>No versions saved for this faculty yet.</p>}
          {batches.data?.map((b) => (
            <div key={b.id} className="imp-batch">
              <button
                aria-expanded={open === b.id}
                className="imp-head"
                onClick={() => expand(open === b.id ? undefined : b.id)}
              >
                <span className="a-code">
                  <Icon name={b.kind === 'HISTORY' ? 'grades' : 'book'} />
                </span>
                <span>
                  <strong>{b.version}</strong>
                  <small>
                    {b.program.name} · {b.cohort} ·{' '}
                    {b.kind === 'HISTORY' ? 'Prior results' : 'Curriculum'}
                  </small>
                </span>
                <span className="tag ac-ready">
                  {b.status === 'PILOT' ? 'Pilot · ' : ''}
                  {b.totals.coverage ?? b.totals.attempts + ' attempts'}
                </span>
                <span className="link">{open === b.id ? 'Hide' : 'View'}</span>
              </button>
              {open === b.id && (
                <Detail batch={b} onPreview={(value, title) => void preview(value, title)} />
              )}
            </div>
          ))}
        </Result>
      </section>
    </div>
  )
}
