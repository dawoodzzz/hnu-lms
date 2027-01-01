import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, message } from '../../app/session'
import type { ApiData } from '../../shared/contracts'
import { Icon, Result } from '../../shared/ui'
import { fmt, useSave, type Context, type Task } from './shared'
import { AnswerPdf } from './AiGrading'
import { AccuracyCheck } from './AccuracyCheck'
import '../../styles/batch-grading.css'

type Props = { ctx: Context; task: Task }
type Person = {
  enrollmentId: string
  name: string
  studentNo: string
  section: string | null
  submissionId: string | null
  version: number | null
  fileName: string | null
}
type Entry = Person & { reason: string | null; busyRun: string | null; revision: number | null }
type Mark = Person & {
  id: string
  revision: number
  decision: string
  stale: boolean
  attempts: number
  failure: string | null
  issue: string | null
  suggested: number | null
  reviewed: number | null
  previous: { version: number; submission: number; suggested: number; reviewed: number | null } | null
  breakdown: { label: string; points: number; awarded: number; id: string }[]
}
type Run = { id: string; createdAt: string; version: number; scope: string }
type Batch = {
  offline: boolean
  guide: { version: number; id: string } | null
  roster: Entry[]
  history: (Run & { count: number })[]
  run: (Run & { rows: Mark[] }) | null
}
type Preview = {
  action: 'ALL' | 'SELECTED' | 'PUBLISH' | 'RETRY' | 'CANCEL'
  people: (Entry | Mark)[]
  runId?: string
  version: number
  body: object
  excluded: number
}
const active = (r: Mark) => ['QUEUED', 'RUNNING'].includes(r.decision)
const ready = (r: Mark) => r.decision === 'READY' && !r.stale
const eligible = (p: Entry) => !p.reason && !p.busyRun
const ref = (p: Entry) => ({
  enrollmentId: p.enrollmentId,
  submissionId: p.submissionId,
  revision: p.revision,
})
const score = (r: Mark) => r.reviewed ?? r.suggested
const status = (r: Mark) =>
  r.stale
    ? 'Outdated'
    : r.decision === 'READY' && r.reviewed != null
      ? 'Reviewed'
      : r.decision[0] + r.decision.slice(1).toLowerCase()
const summary = (p: Person) => p.studentNo + (p.section ? ' · Sec. ' + p.section : '')
const toggle = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
const endpoint = ({ ctx, task }: Props) => ctx.path + '/items/' + task.id + '/ai'

function Confirm({
  ctx,
  task,
  preview: p,
  done,
  close,
}: Props & { preview: Preview; done: (id: string) => void; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  const [checked, check] = useState(false),
    [discard, setDiscard] = useState(false)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    const el = modal.current!
    el.showModal()
    return () => el.close()
  }, [])
  const publish = p.action === 'PUBLISH',
    cancel = p.action === 'CANCEL',
    count = p.people.length
  const needsConsent = !publish && !cancel
  const heading = publish
    ? 'Review publication'
    : cancel
      ? 'Cancel this batch?'
      : p.action === 'RETRY'
        ? 'Retry failed submissions'
        : 'Review grading selection'
  async function confirm() {
    if (busy || (needsConsent && !checked)) return
    setBusy(true)
    setError('')
    try {
      const result = await api<ApiData<{ id?: string }>>(
        endpoint({ ctx, task }) + '/batches' + (p.runId ? '/' + p.runId : ''),
        undefined,
        {
          ...p.body,
          ...(needsConsent ? { anonymousDemo: true } : {}),
          ...(cancel ? { discard } : {}),
          ...(publish ? { confirmed: true } : {}),
        },
      )
      await ctx.reload()
      done(result.data.id ?? p.runId!)
    } catch (e) {
      setError(message(e))
      setBusy(false)
      await ctx.reload()
    }
  }
  return (
    <dialog
      className="bg-confirm"
      aria-labelledby="bg-confirm-title"
      ref={modal}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="tw-form">
        <div className="spread wrap">
          <h2 id="bg-confirm-title">{heading}</h2>
          <span className="ai-badge">Guide v{p.version}</span>
        </div>
        <div>
          <b>
            {ctx.course.course.code} · Group {ctx.course.code}
          </b>
          <p>{task.title}</p>
        </div>
        {cancel ? (
          <>
            <p>
              Stop waiting and queued submissions. Replies that arrive after cancellation will be
              ignored. Requests already sent to Gemini cannot be recalled.
            </p>
            <label className="bg-check">
              <input type="checkbox" checked={discard} onChange={(e) => setDiscard(e.target.checked)} />
              Discard completed private suggestions in this batch too
            </label>
            <small>Published marks stay unchanged.</small>
          </>
        ) : (
          <>
            <div className="spread wrap">
              <b>
                {count} {publish ? 'marks' : 'submissions'}
              </b>
              <small>{p.excluded} excluded</small>
            </div>
            <div className="bg-scroll">
              {p.people.map((r) => (
                <div key={r.enrollmentId} className="spread bg-person">
                  <div>
                    <b>{r.name}</b>
                    <small>{summary(r)}</small>
                  </div>
                  <b>
                    {publish && 'decision' in r ? score(r) + ' / ' + task.maxScore : 'PDF v' + r.version}
                  </b>
                </div>
              ))}
            </div>
            {publish ? (
              <p className="ai-info">
                Only these scores will be released to students and Excel. Published marks are locked.
                Private notes stay hidden.
              </p>
            ) : (
              <>
                <small>
                  Gemini receives the selected PDFs, your guide and its optional reference PDF. Each
                  answer must contain selectable text, up to 12 pages per PDF and 12 MB combined per
                  student. Each submission uses a separate request and retries can use more tokens. Check
                  images for identifying details. No mark is published automatically.
                </small>
                <label className="bg-check">
                  <input type="checkbox" checked={checked} onChange={(e) => check(e.target.checked)} />I
                  checked that all selected files and the guide contain only anonymous fictional data.
                </label>
              </>
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="row wrap">
          <button
            className="primary"
            disabled={busy || (needsConsent && !checked)}
            onClick={() => void confirm()}
          >
            {busy
              ? 'Please wait…'
              : publish
                ? 'Approve & publish ' + count + (count === 1 ? ' mark' : ' marks')
                : cancel
                  ? 'Confirm cancellation'
                  : p.action === 'RETRY'
                    ? 'Retry ' + count
                    : 'Start grading'}
          </button>
          <button className="tw-light" disabled={busy} onClick={close}>
            Back
          </button>
        </div>
      </div>
    </dialog>
  )
}

function Selection({
  data,
  preview,
  initial,
  ctx,
}: Props & { data: Batch; preview: (p: Preview) => void; initial: string[] }) {
  const [q, search] = useState(''),
    [section, filter] = useState(''),
    [ids, select] = useState(initial)
  const sections = [...new Set(data.roster.map((p) => p.section).filter(Boolean))].sort()
  const visible = data.roster.filter(
    (p) =>
      (!section || p.section === section) &&
      (p.name + ' ' + p.studentNo).toLowerCase().includes(q.trim().toLowerCase()),
  )
  const all = data.roster.filter(eligible),
    picked = all.filter((p) => ids.includes(p.enrollmentId))
  const shown = visible.filter(eligible).map((p) => p.enrollmentId)
  const checked = shown.length > 0 && shown.every((id) => ids.includes(id))
  function start(scope: 'ALL' | 'SELECTED') {
    const people = scope === 'ALL' ? all : picked
    if (!data.guide || !people.length) return
    preview({
      action: scope,
      version: data.guide.version,
      people,
      excluded: data.roster.length - people.length,
      body: { scope, guideId: data.guide.id, requestKey: crypto.randomUUID(), rows: people.map(ref) },
    })
  }
  return (
    <>
      <div className="bg-summary">
        <div>
          <b>{data.roster.length}</b>
          <small>In roster</small>
        </div>
        <div>
          <b>{all.length}</b>
          <small>Eligible PDFs</small>
        </div>
        <div>
          <b>{data.roster.length - all.length}</b>
          <small>Excluded</small>
        </div>
      </div>
      {!data.guide && (
        <p className="ai-info">Save your private grading guide above to enable grading.</p>
      )}
      <div className="bg-tools">
        <input
          type="search"
          aria-label="Find batch student"
          placeholder="Search name or student ID"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Filter batch section"
          value={section}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All sections</option>
          {sections.map((s) => (
            <option key={s} value={s!}>
              Section {s}
            </option>
          ))}
        </select>
      </div>
      <div className="spread wrap">
        <label className="bg-check">
          <input
            type="checkbox"
            checked={checked}
            disabled={!shown.length}
            onChange={() =>
              select(
                checked ? ids.filter((id) => !shown.includes(id)) : [...new Set([...ids, ...shown])],
              )
            }
          />
          Select visible ({shown.length})
        </label>
        {!!ids.length && (
          <button className="tw-link" onClick={() => select([])}>
            Clear selection
          </button>
        )}
      </div>
      <div className="bg-scroll">
        {visible.map((p) => (
          <label key={p.enrollmentId} className="bg-check bg-person">
            <input
              type="checkbox"
              aria-label={'Select ' + p.name}
              disabled={!eligible(p)}
              checked={eligible(p) && ids.includes(p.enrollmentId)}
              onChange={() => select(toggle(ids, p.enrollmentId))}
            />
            <span>
              <b>{p.name}</b>
              <small>{summary(p)}</small>
            </span>
            {eligible(p) ? (
              <span className="tag green">PDF v{p.version}</span>
            ) : (
              <small>{p.reason ?? 'Already in a batch'}</small>
            )}
          </label>
        ))}
        {!visible.length && <p className="bg-person">No matching students</p>}
      </div>
      <div className="row wrap">
        <button
          className="primary"
          disabled={!picked.length || !ctx.plan.writable}
          onClick={() => start('SELECTED')}
        >
          Grade selected ({picked.length})
        </button>
        <button
          className="tw-light"
          disabled={!all.length || !ctx.plan.writable}
          onClick={() => start('ALL')}
        >
          Grade all ({all.length})
        </button>
      </div>
      <small>
        Grade all includes only eligible students in this activity’s roster. New suggestions replace
        earlier suggestions for review. Saved edits carry over for the same PDF.
      </small>
    </>
  )
}

function ReviewRow({
  ctx,
  task,
  row: r,
  selected,
  include,
  edit,
  updateEdit,
}: Props & {
  row: Mark
  selected: boolean
  include: () => void
  edit?: string
  updateEdit: (v?: string) => void
}) {
  const save = useSave()
  const value = edit ?? String(score(r) ?? '')
  const edited = value !== String(score(r) ?? '')
  const valid =
    value.trim() !== '' &&
    +value >= 0 &&
    +value <= task.maxScore &&
    Number((+value).toFixed(3)) === +value
  const canEdit = ready(r) && ctx.plan.writable
  function write(v: string) {
    updateEdit(v !== String(score(r) ?? '') ? v : undefined)
  }
  async function act(action: 'SAVE' | 'REJECT') {
    await save.run(async () => {
      await api(endpoint({ ctx, task }) + '/items/' + r.id, undefined, {
        action,
        revision: r.revision,
        ...(action === 'SAVE' ? { score: Number(value) } : {}),
      })
      await ctx.reload()
      updateEdit()
    })
  }
  return (
    <div className="bg-result">
      <div className="bg-result-line">
        <label className="bg-check">
          <input
            type="checkbox"
            checked={canEdit && selected}
            disabled={!canEdit}
            aria-label={'Include ' + r.name}
            onChange={include}
          />
          <span>
            <b>{r.name}</b>
            <small>{summary(r)}</small>
          </span>
        </label>
        <span className="bg-model">
          <small>Gemini</small>
          <b>{r.suggested ?? '—'}</b>
        </span>
        {canEdit ? (
          <label className="bg-mark">
            <small>Your mark</small>
            <input
              type="number"
              aria-label={'Mark for ' + r.name}
              value={value}
              min={0}
              max={task.maxScore}
              step=".001"
              onChange={(e) => write(e.target.value)}
            />
          </label>
        ) : (
          <span className="bg-final">
            <small>Mark</small>
            <b>{r.reviewed ?? '—'}</b>
          </span>
        )}
        <span
          className={
            'tag ' +
            (r.decision === 'PUBLISHED' || ready(r)
              ? 'green'
              : r.decision === 'FAILED' || r.stale
                ? 'amber'
                : 'neutral')
          }
        >
          {status(r)}
        </span>
      </div>
      {r.stale ? (
        <small>Changed since this run. Check the current guide, PDF or mark.</small>
      ) : (
        r.failure && <small>{r.failure}</small>
      )}
      {r.previous && (
        <small>
          Previous · Guide v{r.previous.version} · PDF v{r.previous.submission} · AI{' '}
          {r.previous.suggested}
          {r.previous.reviewed != null ? ' · Your mark ' + r.previous.reviewed : ''}
        </small>
      )}
      {canEdit && edited && (
        <div className="row wrap">
          <button className="tw-light" disabled={!valid || save.busy} onClick={() => void act('SAVE')}>
            Save edit
          </button>
          <button className="tw-link" onClick={() => write(String(score(r)))}>
            Undo
          </button>
          {!valid && <small>Enter 0–{task.maxScore} with up to three decimal places.</small>}
        </div>
      )}
      {save.feedback}
      <details>
        <summary>Review PDF &amp; points</summary>
        <div className="tw-form">
          <small>
            Submission v{r.version} · {r.attempts} attempts
          </small>
          {r.submissionId && r.fileName && (
            <AnswerPdf url={ctx.path + '/submissions/' + r.submissionId + '/file'} name={r.fileName} />
          )}
          {r.breakdown.map((c) => (
            <div className="spread" key={c.id}>
              <span dir="auto">{c.label}</span>
              <b>
                {c.awarded} / {c.points}
              </b>
            </div>
          ))}
          {canEdit && (
            <div className="row wrap">
              {r.reviewed === null && !edited ? (
                <button className="tw-light" disabled={save.busy} onClick={() => void act('SAVE')}>
                  Accept suggestion
                </button>
              ) : (
                r.reviewed !== r.suggested && (
                  <button className="tw-light" onClick={() => write(String(r.suggested))}>
                    Use AI score
                  </button>
                )
              )}
              <button className="tw-link" disabled={save.busy} onClick={() => void act('REJECT')}>
                Reject suggestion
              </button>
            </div>
          )}
        </div>
      </details>
    </div>
  )
}

function ReviewBatch({
  ctx,
  task,
  data,
  preview,
  rerun,
}: Props & { data: Batch; preview: (p: Preview) => void; rerun: (ids: string[]) => void }) {
  const run = data.run!
  const [exclude, setExcluded] = useState<string[]>([]),
    [edits, setEdits] = useState<Record<string, string | undefined>>({}),
    [filter, setFilter] = useState('ALL')
  const list = run.rows,
    pending = list.filter(active)
  const readyRows = list.filter(ready)
  const chosen = readyRows.filter((i) => !exclude.includes(i.id)),
    failed = list.filter((i) => i.decision === 'FAILED' && !i.stale)
  const retry = failed.map(({ id, revision }) => ({ id, revision }))
  const published = list.filter((i) => i.decision === 'PUBLISHED').length
  const progress = list.length - pending.length
  const eligibleIds = new Set(data.roster.filter(eligible).map((p) => p.enrollmentId))
  const candidates = list.filter((i) => eligibleIds.has(i.enrollmentId) && !exclude.includes(i.id))
  const edited = readyRows.some((i) => edits[i.id + '-' + i.revision] !== undefined)
  function show(action: 'PUBLISH' | 'RETRY' | 'CANCEL') {
    const people = action === 'PUBLISH' ? chosen : action === 'RETRY' ? failed : pending
    const body =
      action === 'CANCEL'
        ? { action }
        : action === 'RETRY'
          ? { action, rows: retry }
          : { action, rows: chosen.map((i) => ({ id: i.id, revision: i.revision, score: score(i) })) }
    preview({
      action,
      people,
      version: run.version,
      runId: run.id,
      body,
      excluded: list.length - people.length,
    })
  }
  const shown = list.filter(
    (i) =>
      filter === 'ALL' ||
      (filter === 'READY'
        ? ready(i)
        : filter === 'ISSUES'
          ? i.stale || ['FAILED', 'STALE', 'CANCELLED'].includes(i.decision)
          : active(i)),
  )
  return (
    <>
      <div className="bg-progress">
        <div className="spread wrap">
          <b>
            {pending.length
              ? 'Grading in progress'
              : list.some((i) => i.decision === 'CANCELLED')
                ? 'Batch cancelled'
                : 'Batch finished'}
          </b>
          <span>
            {progress} of {list.length} · Guide v{run.version}
          </span>
        </div>
        <progress aria-label="Batch progress" value={progress} max={list.length} />
        <div className="spread wrap">
          <span>
            {readyRows.length} ready · {failed.length} failed · {published} published
          </span>
          {pending.length > 0 && (
            <button className="tw-link" onClick={() => show('CANCEL')}>
              Cancel batch
            </button>
          )}
        </div>
        {pending.length > 0 && (
          <small>You can close this page. Grading continues in the background.</small>
        )}
      </div>
      {!pending.length && <AccuracyCheck rows={list} maximum={task.maxScore} version={run.version} />}
      <div className="spread wrap bg-result-tools">
        <label className="bg-check">
          <input
            type="checkbox"
            checked={!!chosen.length && chosen.length === readyRows.length}
            disabled={!readyRows.length}
            onChange={() =>
              setExcluded(chosen.length === readyRows.length ? readyRows.map((i) => i.id) : [])
            }
          />
          Include all ready
        </label>
        <select
          aria-label="Filter batch results"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="ALL">All results</option>
          <option value="READY">Ready</option>
          <option value="ISSUES">Needs attention</option>
          <option value="ACTIVE">In progress</option>
        </select>
      </div>
      <small>
        Check each mark out of {task.maxScore}. Uncheck a student to exclude them from publication.
      </small>
      <div className="bg-scroll bg-list">
        {shown.map((r) => (
          <ReviewRow
            key={r.id + '-' + r.revision}
            ctx={ctx}
            task={task}
            row={r}
            selected={!exclude.includes(r.id)}
            include={() => setExcluded(toggle(exclude, r.id))}
            edit={edits[r.id + '-' + r.revision]}
            updateEdit={(v) => setEdits((prev) => ({ ...prev, [r.id + '-' + r.revision]: v }))}
          />
        ))}
        {!shown.length && <p className="bg-person">No matching results</p>}
      </div>
      {edited && <small>Save or undo your edits before continuing.</small>}
      <div className="row wrap">
        <button
          className="primary"
          disabled={!ctx.plan.writable || !chosen.length || edited}
          onClick={() => show('PUBLISH')}
        >
          Review &amp; publish ({chosen.length})
        </button>
        {!data.offline && !!failed.length && (
          <button
            className="tw-light"
            disabled={edited || !ctx.plan.writable}
            onClick={() => show('RETRY')}
          >
            Retry failed ({failed.length})
          </button>
        )}
        {!data.offline && !!candidates.length && (
          <button
            className="tw-link"
            disabled={edited || !ctx.plan.writable}
            onClick={() => rerun(candidates.map((p) => p.enrollmentId))}
          >
            Regrade with latest guide
          </button>
        )}
      </div>
    </>
  )
}

export function BatchGrading({ ctx, task }: Props) {
  const base = endpoint({ ctx, task }) + '/batches'
  const [run, open] = useState(''),
    [selecting, setSelecting] = useState(false),
    [initial, setInitial] = useState<string[]>([])
  const [preview, show] = useState<Preview | null>(null),
    [notice, notify] = useState('')
  const query = useQuery({
    queryKey: ['teaching', ctx.portal.user.id, base, run],
    queryFn: async ({ signal }) =>
      (await api<ApiData<Batch>>(base + (run ? '?run=' + run : ''), signal)).data,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: (q) =>
      q.state.data?.roster.some((p) => p.busyRun) || q.state.data?.run?.rows.some(active) ? 1800 : false,
  })
  const data = query.data
  function choose(id: string) {
    open(id)
    setSelecting(false)
    notify('')
    setInitial([])
  }
  function select(ids: string[] = []) {
    setSelecting(true)
    setInitial(ids)
    notify('')
  }
  function done(id: string) {
    choose(id)
    const count = preview!.people.length
    notify(
      preview?.action === 'PUBLISH'
        ? count + (count === 1 ? ' mark published.' : ' marks published.')
        : preview?.action === 'CANCEL'
          ? 'Batch cancelled. Late replies will be ignored.'
          : '',
    )
    show(null)
  }
  const selection = selecting || !data?.run
  return (
    <section aria-label="Batch grading" className="bg-board tw-form">
      <div className="spread wrap">
        <h3>Batch grading</h3>
        <button className="tw-link" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <Icon name="clock" /> Refresh batch
        </button>
      </div>
      <Result query={query}>
        {data && (
          <>
            {data.history.length > 0 && (
              <div className="bg-tools">
                <select
                  aria-label="Grading history"
                  value={selection ? '' : data.run?.id}
                  onChange={(e) => (e.target.value ? choose(e.target.value) : select())}
                >
                  {!data.offline && <option value="">New batch</option>}
                  {data.history.map((r, i) => (
                    <option key={r.id} value={r.id}>
                      #{data.history.length - i} · {fmt(r.createdAt)} · v{r.version} · {r.count} PDFs
                    </option>
                  ))}
                </select>
                {data.offline ? null : selection ? (
                  <button className="tw-light" onClick={() => choose(data.history[0].id)}>
                    Latest batch
                  </button>
                ) : (
                  <button className="tw-light" onClick={() => select()}>
                    New batch
                  </button>
                )}
              </div>
            )}
            {notice && (
              <p role="status" className="tw-success">
                {notice}
              </p>
            )}
            {data.offline && (
              <p role="status" className="ai-info">
                Cloud grading is offline. You can review saved results or mark submissions manually.
              </p>
            )}
            {selection ? (
              data.offline ? null : (
                <Selection data={data} ctx={ctx} task={task} initial={initial} preview={show} />
              )
            ) : (
              <ReviewBatch
                key={data.run!.id}
                ctx={ctx}
                task={task}
                data={data}
                preview={show}
                rerun={select}
              />
            )}
          </>
        )}
      </Result>
      {preview && (
        <Confirm ctx={ctx} task={task} preview={preview} close={() => show(null)} done={done} />
      )}
    </section>
  )
}
