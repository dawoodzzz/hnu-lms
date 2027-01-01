import { useEffect, useState, type FormEvent } from 'react'
import { api, downloadTeachingFile, message, teachingFile, uploadMaterial } from '../../app/session'
import { Icon, Result } from '../../shared/ui'
import { fmt, useSave, useTeaching, type Context, type Task } from './shared'
import '../../styles/ai-grading.css'

type Props = { ctx: Context; task: Task }
type Person = { id: string; name: string; studentNo: string }
type Part = { label: string; points: number }
type Question = Part & { criteria: Part[] }
type Guide = {
  id: string
  version: number
  instructions: string
  questions: Question[]
  maximum: number
  fileName: string | null
  createdAt: string
}
type Proposal = {
  id: string
  revision: number
  decision: 'READY' | 'PUBLISHED' | 'REJECTED'
  stale: boolean
  submissionVersion: number
  guideVersion: number
  reviewed: number | null
  suggested: number
  breakdown: (Part & { id: string; awarded: number })[]
}
type Review = {
  offline: boolean
  reason: string | null
  guideId: string | null
  revision: number | null
  pdf: { id: string; version: number; name: string } | null
  proposal: Proposal | null
}
const endpoint = ({ ctx, task }: Props) => ctx.path + '/items/' + task.id + '/ai'
const sum = (rows: Part[]) => rows.reduce((v, p) => v + Math.round(p.points * 1000), 0) / 1000
const question = (points: number): Question => ({
  label: 'Complete answer',
  points,
  criteria: [{ label: 'Overall solution', points }],
})
function Points({
  name,
  value,
  onChange,
}: {
  name: string
  value: number
  onChange: (n: number) => void
}) {
  return (
    <label>
      Points
      <input
        aria-label={name}
        type="number"
        required
        step="0.001"
        min="0.001"
        max="999999.999"
        value={value || ''}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}

function GuideEditor({ ctx, task, current, close }: Props & { current?: Guide; close: () => void }) {
  const save = useSave()
  const [rows, setRows] = useState<Question[]>(() => current?.questions ?? [question(task.maxScore)])
  const [confirmed, confirm] = useState(false)
  const [progress, setProgress] = useState(0)
  const [remove, setRemove] = useState(false)
  const valid = sum(rows) === task.maxScore && rows.every((q) => sum(q.criteria) === q.points)
  function update(i: number, patch: Partial<Question>) {
    setRows(rows.map((q, k) => (k === i ? { ...q, ...patch } : q)))
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!valid || !confirmed) return
    const fields = new FormData(e.currentTarget)
    const file = fields.get('file') as File | null
    const payload = {
      version: current?.version ?? 0,
      instructions: fields.get('instructions'),
      questions: rows,
      confirmed,
      removeFile: remove,
    }
    await save.run(async () => {
      const url = endpoint({ ctx, task }) + '/guides'
      if (file?.name) {
        const body = new FormData()
        body.append('payload', JSON.stringify(payload))
        body.append('file', file)
        await uploadMaterial(url, 'POST', body, new AbortController().signal, setProgress)
      } else await api(url, undefined, payload)
      await ctx.reload()
      close()
    })
  }
  return (
    <form
      className="tw-form ai-guide-form"
      onSubmit={submit}
      onChange={(e) => {
        if (e.target.getAttribute('name') !== 'confirmed') confirm(false)
      }}
    >
      <label>
        Answer key and grading instructions
        <textarea
          name="instructions"
          dir="auto"
          rows={5}
          maxLength={12000}
          defaultValue={current?.instructions}
          placeholder="Explain the full solution, alternatives and partial credit in English or Arabic."
        />
      </label>
      <label>
        Reference PDF (optional, up to 50 MB)
        <input type="file" accept=".pdf,application/pdf" name="file" onChange={() => setRemove(false)} />
      </label>
      {current?.fileName && (
        <label className="ai-check">
          <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} />
          Remove {current.fileName} from this version unless replaced
        </label>
      )}
      <div className="spread wrap">
        <b>Point distribution</b>
        <strong className={valid ? 'ai-total' : 'form-error'}>
          {sum(rows)} / {task.maxScore} points
        </strong>
      </div>
      <small>
        Use one overall score for a single message, or divide the marks by question and criterion.
      </small>
      {rows.map((q, i) => {
        const edit = (j: number, patch: Partial<Part>) =>
          update(i, { criteria: q.criteria.map((c, k) => (k === j ? { ...c, ...patch } : c)) })
        return (
          <fieldset key={i} className="tw-form">
            <legend>Question {i + 1}</legend>
            <div className="ai-pair">
              <label>
                Question or topic
                <input
                  required
                  dir="auto"
                  maxLength={500}
                  value={q.label}
                  onChange={(e) => update(i, { label: e.target.value })}
                />
              </label>
              <Points
                name={'Question ' + (i + 1) + ' points'}
                value={q.points}
                onChange={(points) =>
                  update(i, {
                    points,
                    ...(q.criteria.length === 1 ? { criteria: [{ ...q.criteria[0], points }] } : {}),
                  })
                }
              />
            </div>
            {q.criteria.map((c, j) => (
              <div key={j} className="ai-pair">
                <label>
                  Criterion {j + 1}
                  <input
                    required
                    dir="auto"
                    maxLength={500}
                    value={c.label}
                    onChange={(e) => edit(j, { label: e.target.value })}
                  />
                </label>
                <Points
                  name={'Question ' + (i + 1) + ' criterion ' + (j + 1) + ' points'}
                  value={c.points}
                  onChange={(points) => edit(j, { points })}
                />
                {q.criteria.length > 1 && (
                  <button
                    type="button"
                    className="tw-link"
                    onClick={() => {
                      confirm(false)
                      update(i, { criteria: q.criteria.filter((_, k) => k !== j) })
                    }}
                  >
                    Remove criterion {j + 1}
                  </button>
                )}
              </div>
            ))}
            {sum(q.criteria) !== q.points && (
              <p role="alert" className="form-error">
                Criteria add up to {sum(q.criteria)} of {q.points} points.
              </p>
            )}
            <div className="spread wrap">
              <button
                type="button"
                className="tw-link"
                disabled={q.criteria.length >= 40}
                onClick={() => {
                  confirm(false)
                  update(i, { criteria: [...q.criteria, { label: '', points: 0 }] })
                }}
              >
                + Add criterion
              </button>
              {rows.length > 1 && (
                <button
                  type="button"
                  className="tw-link"
                  onClick={() => {
                    confirm(false)
                    setRows(rows.filter((_, k) => k !== i))
                  }}
                >
                  Remove question {i + 1}
                </button>
              )}
            </div>
          </fieldset>
        )
      })}
      <button
        className="tw-light"
        type="button"
        disabled={rows.length >= 50}
        onClick={() => {
          confirm(false)
          setRows([
            ...rows,
            { ...question(Math.max(0, Number((task.maxScore - sum(rows)).toFixed(3)))), label: '' },
          ])
        }}
      >
        <Icon name="plus" />
        Add question
      </button>
      {sum(rows) !== task.maxScore && (
        <p className="form-error" role="alert">
          Question points must add up to {task.maxScore}.
        </p>
      )}
      {current && (
        <small>A new version makes pending suggestions outdated. Published marks stay unchanged.</small>
      )}
      <label className="ai-check">
        <input
          type="checkbox"
          name="confirmed"
          checked={confirmed}
          onChange={(e) => confirm(e.target.checked)}
          required
        />
        I confirm the point distribution for this assignment.
      </label>
      <div className="row wrap">
        <button type="submit" className="primary" disabled={save.busy || !valid || !confirmed}>
          {save.busy ? 'Saving… ' + (progress ? progress + '%' : '') : 'Save private guide'}
        </button>
        {current && (
          <button type="button" className="tw-link" onClick={close} disabled={save.busy}>
            Cancel
          </button>
        )}
      </div>
      {save.feedback}
    </form>
  )
}

function SavedGuide({ guide, path }: { guide: Guide; path: string }) {
  const save = useSave()
  return (
    <details className="ai-guide-details">
      <summary>
        Guide v{guide.version} · {guide.questions.length}{' '}
        {guide.questions.length === 1 ? 'question' : 'questions'} · {guide.maximum} points
      </summary>
      <small>Saved {fmt(guide.createdAt)} Cairo</small>
      <p className="tw-copy" dir="auto">
        {guide.instructions}
      </p>
      {guide.questions.map((q, i) => (
        <div key={i}>
          <b dir="auto">
            {q.label} · {q.points} pts
          </b>
          {q.criteria.map((c, j) => (
            <div key={j} dir="auto">
              {c.label} · {c.points} pts
            </div>
          ))}
        </div>
      ))}
      {guide.fileName && (
        <button
          className="tw-link"
          disabled={save.busy}
          onClick={() =>
            void save.run(() =>
              downloadTeachingFile(
                path + '/' + guide.id + '/file',
                guide.fileName!,
                'Reference PDF unavailable.',
              ),
            )
          }
        >
          Download {guide.fileName}
        </button>
      )}
      {save.feedback}
    </details>
  )
}

export function AiGuide(props: Props & { editing: boolean; setEditing: (editing: boolean) => void }) {
  const path = endpoint(props) + '/guides'
  const query = useTeaching<Guide[]>(props.ctx.portal.user.id, path)
  const { editing, setEditing } = props
  const [current, ...older] = query.data ?? []
  return (
    <div className="ai-panel tw-form">
      <div className="spread wrap">
        <h3>Private grading guide</h3>
        <span className="ai-badge">Private guide</span>
      </div>
      <div className="ai-info">
        <b>Gemini · Private review</b> · Saving the guide sends nothing. Use anonymous fictional PDFs
        only. You decide which marks to publish.
      </div>
      <Result query={query}>
        {current && <SavedGuide guide={current} path={path} />}
        {older.length > 0 && (
          <details>
            <summary>Previous guides ({older.length})</summary>
            {older.map((g) => (
              <SavedGuide key={g.id} guide={g} path={path} />
            ))}
          </details>
        )}
        {props.ctx.plan.writable &&
          (editing || !current ? (
            <GuideEditor
              key={current?.id ?? 'new'}
              {...props}
              current={current}
              close={() => setEditing(false)}
            />
          ) : (
            <button className="tw-light" onClick={() => setEditing(true)}>
              <Icon name="edit" />
              Edit guide
            </button>
          ))}
      </Result>
    </div>
  )
}

export function AnswerPdf({ url, name }: { url: string; name: string }) {
  const [open, toggle] = useState(false)
  const [source, setSource] = useState(''),
    [error, setError] = useState('')
  const download = useSave()
  useEffect(() => {
    if (!open) return
    const ac = new AbortController()
    let link = ''
    setSource('')
    setError('')
    void teachingFile(url, undefined, ac.signal)
      .then((blob) => {
        if (ac.signal.aborted) return
        if (blob.type !== 'application/pdf') throw new Error('No PDF')
        link = URL.createObjectURL(blob)
        setSource(link)
      })
      .catch((e) => {
        if (!ac.signal.aborted) setError(message(e))
      })
    return () => {
      ac.abort()
      if (link) URL.revokeObjectURL(link)
    }
  }, [open, url])
  return (
    <div className="ai-pdf">
      <div className="row wrap">
        <button className="tw-light" onClick={() => toggle(!open)}>
          <Icon name="file" />
          {open ? 'Hide PDF' : 'View submitted PDF'}
        </button>
        <button
          className="tw-link"
          disabled={download.busy}
          onClick={() => void download.run(() => downloadTeachingFile(url, name))}
        >
          Download {name}
        </button>
      </div>
      {download.feedback}
      {open &&
        (error ? (
          <p role="alert" className="form-error">
            {error}
          </p>
        ) : source ? (
          <iframe title="Student answer PDF" src={source} />
        ) : (
          <small>Loading PDF…</small>
        ))}
    </div>
  )
}

function Decision({ ctx, task, person, proposal }: Props & { person: Person; proposal: Proposal }) {
  const save = useSave()
  const [value, setValue] = useState(String(proposal.reviewed ?? proposal.suggested))
  const [confirm, ask] = useState(false)
  const score = Number(value)
  const valid =
    value.trim() !== '' && score >= 0 && score <= task.maxScore && Number(score.toFixed(3)) === score
  const act = (action: 'SAVE' | 'PUBLISH' | 'REJECT') =>
    save.run(async () => {
      await api(endpoint({ ctx, task }) + '/items/' + proposal.id, undefined, {
        action,
        revision: proposal.revision,
        ...(action === 'REJECT' ? {} : { score }),
        ...(action === 'PUBLISH' ? { confirmed: true } : {}),
      })
      await ctx.reload()
    })
  return (
    <div className="tw-form ai-decision">
      <div className="ai-suggestion">
        <small>Gemini suggestion</small>
        <strong>
          {proposal.suggested} / {task.maxScore}
        </strong>
        <small>
          Guide v{proposal.guideVersion} · Submission v{proposal.submissionVersion}
        </small>
      </div>
      {proposal.breakdown.map((b) => (
        <div className="spread ai-line" key={b.id}>
          <span dir="auto">{b.label}</span>
          <b>
            {b.awarded} / {b.points}
          </b>
        </div>
      ))}
      {confirm ? (
        <div role="group" aria-label="Confirm publication" className="ai-info tw-form">
          <p>
            Publish{' '}
            <b>
              {score} / {task.maxScore}
            </b>{' '}
            to{' '}
            <b>
              {person.name} ({person.studentNo})
            </b>{' '}
            for {task.title}?
          </p>
          <small>
            This releases your mark to the student and locks further submission changes. Only the score
            is shared.
          </small>
          <div className="row wrap">
            <button className="primary" disabled={save.busy} onClick={() => void act('PUBLISH')}>
              Confirm &amp; publish
            </button>
            <button className="tw-link" disabled={save.busy} onClick={() => ask(false)}>
              Back to review
            </button>
          </div>
        </div>
      ) : (
        <>
          <label>
            Your mark out of {task.maxScore}
            <input
              type="number"
              min="0"
              max={task.maxScore}
              step="0.001"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          {!valid && (
            <p role="alert" className="form-error">
              Enter a mark from 0 to {task.maxScore} with up to three decimals.
            </p>
          )}
          {proposal.reviewed != null && (
            <small>
              Saved privately · {proposal.reviewed} / {task.maxScore}
            </small>
          )}
          <div className="row wrap">
            <button className="primary" disabled={save.busy || !valid} onClick={() => ask(true)}>
              Review &amp; publish
            </button>
            <button className="tw-light" disabled={save.busy || !valid} onClick={() => void act('SAVE')}>
              Save private mark
            </button>
            <button className="tw-link" disabled={save.busy} onClick={() => void act('REJECT')}>
              Reject suggestion
            </button>
          </div>
        </>
      )}
      {save.feedback}
    </div>
  )
}

export function AiReview({ ctx, task, person }: Props & { person: Person }) {
  const base = endpoint({ ctx, task })
  const query = useTeaching<Review>(ctx.portal.user.id, base + '/review/' + person.id)
  const save = useSave()
  const data = query.data,
    p = data?.proposal,
    pdf = data?.pdf
  const [approved, approve] = useState('')
  const selection = [person.id, pdf?.id, data?.guideId, data?.revision, p?.id].join('/')
  const ready = p?.decision === 'READY' && !p.stale
  const start = () =>
    save.run(async () => {
      if (approved !== selection) return
      await api(base + '/start', undefined, {
        anonymousDemo: true,
        enrollmentId: person.id,
        revision: data?.revision,
        guideId: data?.guideId,
        submissionId: pdf?.id,
        requestKey: crypto.randomUUID(),
      })
      await ctx.reload()
    })
  return (
    <Result query={query}>
      {data && (
        <div className="tw-form ai-review">
          <div>
            <b>
              {person.name} · {person.studentNo}
            </b>
            <small>
              {ctx.course.course.code} · Group {ctx.course.code} · {task.title}
              {pdf ? ' · Submission v' + pdf.version : ''}
            </small>
          </div>
          {p?.decision === 'PUBLISHED' ? (
            <p role="status" className="tw-success">
              Published {p.reviewed} / {task.maxScore} to {person.name}.
            </p>
          ) : data.reason ? (
            <p className="ai-info">{data.reason}</p>
          ) : p?.stale ? (
            <p role="status" className="ai-info">
              The guide or submission changed. Start grading again to review the latest version.
            </p>
          ) : p?.decision === 'REJECTED' ? (
            <p role="status" className="ai-info">
              Suggestion rejected. No mark was released.
            </p>
          ) : null}
          <div className="ai-compare">
            {pdf && (
              <AnswerPdf
                key={pdf.id}
                url={ctx.path + '/submissions/' + pdf.id + '/file'}
                name={pdf.name}
              />
            )}
            {!data.reason &&
              ctx.plan.writable &&
              (ready && p ? (
                <Decision
                  ctx={ctx}
                  task={task}
                  person={person}
                  proposal={p}
                  key={p.id + '-' + p.revision}
                />
              ) : data.offline ? (
                <p className="ai-info">
                  Cloud grading is offline. You can mark this submission manually.
                </p>
              ) : (
                <div className="tw-form ai-info">
                  <b>Grade one submission</b>
                  <p>
                    Gemini receives the answer PDF, your guide and any reference PDF. Use fictional work
                    only. Remove names, IDs and confidential content, including anything in images. Each
                    request uses the university’s API quota.
                  </p>
                  <small>
                    Selectable text on every page · Up to 12 pages per PDF and 12 MB combined.
                  </small>
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={approved === selection}
                      disabled={save.busy}
                      onChange={(e) => approve(e.target.checked ? selection : '')}
                    />
                    I checked that the guide and files contain only anonymous fictional data.
                  </label>
                  <button
                    className="primary"
                    disabled={save.busy || query.isFetching || approved !== selection}
                    onClick={() => void start()}
                  >
                    {save.busy ? 'Grading with Gemini…' : 'Grade with Gemini'}
                  </button>
                  <small>Only you can release a mark. Manual marking remains available.</small>
                </div>
              ))}
          </div>
          {save.feedback}
        </div>
      )}
    </Result>
  )
}
