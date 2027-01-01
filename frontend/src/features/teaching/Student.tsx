import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, uploadMaterial, ApiError, message } from '../../app/session'
import { fmt, manual, Receipts, useSave, type Context, type Task } from './shared'
import { label } from '../../shared/academic'
type Props = { ctx: Context; task: Task }
function Assignment({ ctx, task }: Props) {
  const save = useSave()
  const [key, setKey] = useState(() => crypto.randomUUID()),
    [progress, show] = useState(0)
  const version = task.result?.submissions[0]?.version ?? 0
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fields = new FormData(form)
    fields.set('version', String(version))
    fields.set('requestKey', key)
    if (!(fields.get('file') as File)?.name) fields.delete('file')
    await save.run(async () => {
      show(0)
      await uploadMaterial(
        ctx.path + '/items/' + task.id + '/submit',
        'POST',
        fields,
        new AbortController().signal,
        show,
      )
      setKey(crypto.randomUUID())
      form.reset()
      await ctx.reload()
      show(0)
    }, 'Submission received. Your receipt is saved below.')
  }
  return (
    <form className="tw-form" onSubmit={submit}>
      <label>
        Your response
        <textarea
          dir="auto"
          rows={5}
          name="response"
          maxLength={12000}
          placeholder="Write your answer or attach a file"
        />
      </label>
      <label>
        Attach a file
        <input name="file" type="file" accept=".pdf,.ppt,.pptx,.mp4,.mov,.webm" />
      </label>
      <small>PDF or PowerPoint up to 50 MB · MP4, MOV or WebM up to 512 MB</small>
      {task.kind === 'ASSIGNMENT' && (
        <small>If your doctor requests a PDF, combine all answers in one file.</small>
      )}
      {!!version && (
        <p>
          Submitting a new version keeps your previous receipts. Staff will grade the latest version.
        </p>
      )}
      {save.busy && <progress value={progress} max={100} />}
      <div>
        <button type="submit" disabled={save.busy} className="primary">
          {save.busy ? 'Submitting…' : version ? 'Submit new version' : 'Submit work'}
        </button>
      </div>
      {save.feedback}
    </form>
  )
}
function Attempt({ ctx, task }: Props) {
  const work = task.result!
  const end = Date.parse(work.deadlineAt!)
  const anchor = useRef({ time: performance.now(), server: Date.parse(ctx.plan.now) })
  const left = () =>
    Math.max(
      0,
      Math.ceil((end - anchor.current.server - (performance.now() - anchor.current.time)) / 1000),
    )
  const [seconds, tick] = useState(left)
  useEffect(() => {
    anchor.current = { time: performance.now(), server: Date.parse(ctx.plan.now) }
    tick(left())
  }, [ctx.plan.now])
  const [values, update] = useState<Record<string, string>>(() =>
    Object.fromEntries(work.answers.map((a) => [a.questionId, a.response])),
  )
  const latest = useRef(values),
    version = useRef(work.revision),
    dirty = useRef(false),
    flight = useRef<Promise<boolean> | null>(null),
    blocked = useRef(false)
  const [state, hint] = useState(work.answers.length ? 'Saved on server' : 'Answers save automatically'),
    [err, fail] = useState(''),
    [busy, wait] = useState(false),
    [confirm, ask] = useState(false)
  const path = ctx.path + '/items/' + task.id + '/quiz'
  async function commit(final = false): Promise<boolean> {
    if (flight.current) {
      if (!(await flight.current)) return false
    }
    if (blocked.current || (!final && !dirty.current)) return false
    const snapshot = latest.current
    const action = async () => {
      hint(final ? 'Submitting…' : 'Saving…')
      try {
        const response = await api<{
          data: { revision: number; submittedAt: string | null; closed?: boolean }
        }>(path, undefined, {
          action: final ? 'SUBMIT' : 'SAVE',
          revision: version.current,
          answers: Object.entries(snapshot).map(([questionId, response]) => ({ questionId, response })),
        })
        version.current = response.data.revision
        dirty.current = latest.current !== snapshot
        fail('')
        hint(dirty.current ? 'Saving changes…' : 'Saved on server')
        if (response.data.submittedAt) {
          blocked.current = true
          dirty.current = false
          await ctx.reload()
        }
        return true
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) blocked.current = true
        hint('Changes not saved')
        fail(
          blocked.current ? message(e) : 'Connection interrupted. Keep this page open while we retry.',
        )
        return false
      } finally {
        flight.current = null
      }
    }
    flight.current = action()
    return flight.current
  }
  useEffect(() => {
    if (!dirty.current) return
    const delay = setTimeout(() => void commit(), 500)
    return () => clearTimeout(delay)
  }, [values])
  useEffect(() => {
    const timer = setInterval(() => tick(left()), 500)
    const retry = setInterval(() => {
      if (!flight.current && dirty.current) void commit()
    }, 4000)
    const persist = () => {
      if (!flight.current) void commit()
    }
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    window.addEventListener('online', persist)
    document.addEventListener('visibilitychange', persist)
    return () => {
      clearInterval(timer)
      clearInterval(retry)
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('online', persist)
      document.removeEventListener('visibilitychange', persist)
      persist()
    }
  }, [])
  useEffect(() => {
    if (seconds > 0) return
    const check = () => void ctx.reload()
    check()
    const timer = setInterval(check, 5000)
    return () => clearInterval(timer)
  }, [seconds === 0])
  function change(id: string, value: string) {
    dirty.current = true
    latest.current = { ...latest.current, [id]: value }
    update(latest.current)
    hint('Saving changes…')
  }
  return (
    <div className="tw-form">
      <div className="tw-clock">
        <b>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} left
        </b>
        <small>{seconds ? state : 'Time is up. Checking your receipt…'}</small>
      </div>
      {err && (
        <div role="alert" className="form-error">
          {err}{' '}
          {blocked.current && (
            <button className="tw-link" onClick={() => window.location.reload()}>
              Reload attempt
            </button>
          )}
        </div>
      )}
      {task.questions.map((q, i) => (
        <fieldset key={q.id} disabled={busy || blocked.current || !seconds}>
          <legend>
            {i + 1}. {q.prompt} · {q.points} pts
          </legend>
          {['TRUE_FALSE', 'MULTIPLE_CHOICE'].includes(q.kind) ? (
            (q.kind === 'TRUE_FALSE' ? ['true', 'false'] : q.choices).map((choice) => (
              <label className="tw-radio" key={choice}>
                <input
                  type="radio"
                  name={q.id}
                  value={choice}
                  checked={values[q.id] === choice}
                  onChange={() => change(q.id, choice)}
                />
                {choice}
              </label>
            ))
          ) : (
            <textarea
              dir="auto"
              aria-label={q.prompt}
              maxLength={6000}
              rows={q.kind === 'WRITTEN' ? 5 : 2}
              value={values[q.id] ?? ''}
              onChange={(e) => change(q.id, e.target.value)}
            />
          )}
        </fieldset>
      ))}
      <div className="row wrap">
        {confirm && <p>Submit now? This ends your only attempt.</p>}
        <button
          className="primary"
          disabled={busy || !seconds || blocked.current}
          onClick={async () => {
            if (!confirm) return ask(true)
            wait(true)
            await commit(true)
            wait(false)
          }}
        >
          {confirm ? 'Confirm submission' : 'Submit quiz'}
        </button>
        {confirm && (
          <button className="tw-light" disabled={busy} onClick={() => ask(false)}>
            Continue working
          </button>
        )}
      </div>
    </div>
  )
}
export function StudentTask({ ctx, task }: Props) {
  const save = useSave(),
    work = task.result
  const [now, set] = useState(() => Date.parse(ctx.plan.now))
  useEffect(() => {
    const start = performance.now(),
      server = Date.parse(ctx.plan.now)
    set(server)
    const timer = setInterval(() => set(server + performance.now() - start), 1000)
    return () => clearInterval(timer)
  }, [ctx.plan.now])
  const open =
    task.opensAt && task.closesAt && Date.parse(task.opensAt) <= now && now < Date.parse(task.closesAt)
  const quiz = task.kind === 'QUIZ'
  const active = quiz && work?.startedAt && !work.submittedAt
  return (
    <div className="tw-form">
      {work?.releasedAt ? (
        <div className="tw-note">
          <strong>
            Score · {work.score} / {task.maxScore}
          </strong>
          <p dir="auto">{work.feedback}</p>
          <small>Released {fmt(work.releasedAt)} Cairo</small>
        </div>
      ) : work?.submittedAt ? (
        <p className="tw-success">Submitted {fmt(work.submittedAt)} Cairo · Awaiting release</p>
      ) : null}
      {!task.opensAt || manual(task.kind) ? (
        <small>Your teaching team records this mark.</small>
      ) : ctx.plan.writable && active ? (
        <Attempt key={work.id} ctx={ctx} task={task} />
      ) : !open || !ctx.plan.writable ? (
        <small>
          {task.opensAt && now < Date.parse(task.opensAt)
            ? 'Opens ' + fmt(task.opensAt) + ' Cairo'
            : 'Submissions closed'}
        </small>
      ) : quiz ? (
        !work?.submittedAt && (
          <div className="tw-form">
            <p>
              {task.questionCount} questions · {task.timeLimitMin} minutes · One attempt. The timer
              continues if you leave and stops at the closing time. The server submits your last saved
              answers.
            </p>
            <button
              className="primary"
              disabled={save.busy}
              onClick={() =>
                void save.run(async () => {
                  await api(ctx.path + '/items/' + task.id + '/quiz', undefined, { action: 'START' })
                  await ctx.reload()
                })
              }
            >
              Start quiz
            </button>
            {save.feedback}
          </div>
        )
      ) : work?.locked ? (
        <small>
          {work.releasedAt ? 'Submission closed.' : 'Grading has started. Your work is locked.'}
        </small>
      ) : (
        <Assignment ctx={ctx} task={task} />
      )}
      {work && <Receipts ctx={ctx} task={task} work={work} />}
      {quiz && work?.submittedAt && (
        <>
          <small>Receipt · {work.id}</small>
          {task.questions.map((q, i) => {
            const a = work.answers.find((x) => x.questionId === q.id)
            return (
              <div key={q.id} className="tw-review">
                <b>
                  {i + 1}. {q.prompt}
                </b>
                <p dir="auto">{a?.response || 'No response'}</p>
                {work.releasedAt && (
                  <small>
                    {a?.awarded ?? '—'} / {q.points} pts{' '}
                    {q.answerKey ? ' · Correct answer: ' + q.answerKey : ' · ' + label(q.kind)}
                  </small>
                )}
              </div>
            )
          })}
        </>
      )}
    </div>
  )
}
