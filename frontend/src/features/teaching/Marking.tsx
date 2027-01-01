import { useState, type FormEvent } from 'react'
import { api } from '../../app/session'
import { AiGuide, AiReview } from './AiGrading'
import { BatchGrading } from './BatchGrading'
import { Result, Empty } from '../../shared/ui'
import {
  type Context,
  type Task,
  type Work,
  useTeaching,
  useSave,
  fmt,
  Receipts,
  manual,
} from './shared'
type Member = {
  id: string
  locked: boolean
  studentNo: string
  name: string
  section: string | null
  result: Work | null
}
type Props = { ctx: Context; task: Task }
function Review({ ctx, task, person }: { person: Member } & Props) {
  const save = useSave(),
    r = person.result,
    path = ctx.path + '/items/' + task.id
  const canScore =
    !person.locked &&
    ctx.plan.writable &&
    !r?.releasedAt &&
    (!task.opensAt ||
      manual(task.kind) ||
      !!r?.submittedAt ||
      (task.kind !== 'QUIZ' && task.closesAt && Date.parse(task.closesAt) <= Date.now()))
  const quiz = task.kind === 'QUIZ' && task.questionCount > 0
  const [dirty, edit] = useState(false)
  async function grade(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    await save.run(async () => {
      await api(path + '/grade', undefined, {
        enrollmentId: person.id,
        revision: r?.revision ?? 0,
        feedback: f.get('feedback'),
        ...(quiz
          ? { marks: task.questions.map((q) => ({ questionId: q.id, awarded: Number(f.get(q.id)) })) }
          : { score: Number(f.get('score')) }),
      })
      await ctx.reload()
    })
  }
  return (
    <div className="tw-review tw-form">
      <div className="spread wrap">
        <strong>{person.name}</strong>
        <small>{person.studentNo}</small>
      </div>
      {person.locked && <small>Final result submitted. Coursework is locked.</small>}
      {r?.submittedAt && (
        <small>
          Submitted {fmt(r.submittedAt)} Cairo{' '}
          {task.dueAt && r.submittedAt > task.dueAt ? ' · Late' : ''}
        </small>
      )}
      {r && <Receipts ctx={ctx} task={task} work={r} />}
      {!canScore && !r?.releasedAt && task.opensAt && !manual(task.kind) && !r?.submittedAt && (
        <small>{r?.startedAt ? 'Attempt in progress' : 'No submission'}</small>
      )}
      {r?.releasedAt && (
        <div className="tw-success">
          Released {fmt(r.releasedAt)} · {r.score} / {task.maxScore}
          <p dir="auto">{r.feedback}</p>
        </div>
      )}
      {(canScore || r?.releasedAt) && (
        <form onSubmit={grade} onChange={() => edit(true)} className="tw-form">
          {quiz
            ? task.questions.map((q, i) => {
                const a = r?.answers.find((a) => a.questionId === q.id)
                return (
                  <fieldset key={q.id}>
                    <legend>
                      {i + 1}. {q.prompt}
                    </legend>
                    <p dir="auto" className="tw-copy">
                      {a?.response || 'No response'}
                    </p>
                    {q.answerKey && <small>Answer key · {q.answerKey}</small>}
                    <label>
                      Points out of {q.points}
                      <input
                        type="number"
                        min={0}
                        max={q.points}
                        step=".001"
                        name={q.id}
                        defaultValue={a?.awarded ?? ''}
                        required
                        readOnly={!canScore}
                      />
                    </label>
                  </fieldset>
                )
              })
            : !r?.releasedAt && (
                <label>
                  Score out of {task.maxScore}
                  <input
                    name="score"
                    type="number"
                    min={0}
                    max={task.maxScore}
                    required
                    step=".001"
                    defaultValue={r?.score ?? ''}
                  />
                </label>
              )}
          {canScore && (
            <>
              <label>
                Feedback
                <textarea
                  dir="auto"
                  name="feedback"
                  maxLength={3000}
                  rows={3}
                  defaultValue={r?.feedback ?? ''}
                />
              </label>
              <div className="row wrap">
                <button className="primary" disabled={save.busy}>
                  Save mark
                </button>
                {ctx.staff && r && r.score !== null && (
                  <button
                    className="tw-light"
                    disabled={save.busy || dirty}
                    type="button"
                    onClick={() =>
                      void save.run(async () => {
                        await api(path + '/release', undefined, { resultId: r.id, revision: r.revision })
                        await ctx.reload()
                      })
                    }
                  >
                    Publish grades · {r.score} / {task.maxScore}
                  </button>
                )}
              </div>
              <small>Save changes before publishing. Published marks are locked.</small>
            </>
          )}
        </form>
      )}
      {save.feedback}
    </div>
  )
}
function PublishSaved({ ctx, task, people }: { people: Member[] } & Props) {
  const save = useSave()
  const [review, setReview] = useState(false)
  const ready = people.flatMap((p) =>
    !p.locked && p.result?.score != null && !p.result.releasedAt
      ? [{ name: p.name, studentNo: p.studentNo, result: p.result }]
      : [],
  )
  if (!ctx.plan.writable || ready.length < 2) return null
  if (!review)
    return (
      <button className="tw-light" onClick={() => setReview(true)}>
        Review saved grades ({ready.length})
      </button>
    )
  return (
    <div className="tw-note tw-form">
      <b>Publish these saved grades for {task.title}?</b>
      <small>Only the saved marks below will be published and locked. Unsaved edits are excluded.</small>
      {ready.map(({ name, studentNo, result }) => (
        <div key={result.id} className="spread wrap">
          <span>
            {name} · {studentNo}
          </span>
          <b>
            {result.score} / {task.maxScore}
          </b>
        </div>
      ))}
      <div className="row wrap">
        <button
          className="primary"
          disabled={save.busy || ready.length > 800}
          onClick={() =>
            void save.run(async () => {
              await api(ctx.path + '/items/' + task.id + '/publish-grades', undefined, {
                rows: ready.map(({ result: r }) => ({ resultId: r.id, revision: r.revision })),
              })
              await ctx.reload()
              setReview(false)
            })
          }
        >
          Publish grades ({ready.length})
        </button>
        <button className="tw-light" disabled={save.busy} onClick={() => setReview(false)}>
          Cancel
        </button>
      </div>
      {ready.length > 800 && (
        <small>Use student search to narrow the selection to 800 marks or fewer.</small>
      )}
      {save.feedback}
    </div>
  )
}

export function Marking({ ctx, task }: Props) {
  const [assisted, setAssisted] = useState(false)
  const [batch, setBatch] = useState(false)
  const [editingGuide, setEditingGuide] = useState(false)
  const available = ctx.staff && !!task.opensAt && task.kind === 'ASSIGNMENT'
  const ai = available && assisted
  const query = useTeaching<Member[]>(ctx.portal.user.id, ctx.path + '/items/' + task.id + '/roster')
  const [q, search] = useState(''),
    [choice, select] = useState('')
  const members = (query.data ?? []).filter((s) =>
    (s.name + ' ' + s.studentNo).toLowerCase().includes(q.toLowerCase()),
  )
  const selected = members.find((s) => s.id === choice) ?? members[0]
  return (
    <Result query={query}>
      {available && (
        <div className="tw-switch" role="group" aria-label="Grading method">
          <button
            aria-pressed={!ai}
            onClick={() => {
              setEditingGuide(false)
              setBatch(false)
              setAssisted(false)
            }}
          >
            Manual marking
          </button>
          <button
            aria-pressed={ai && !batch}
            onClick={() => {
              setAssisted(true)
              setBatch(false)
            }}
          >
            AI grading
          </button>
          <button
            aria-pressed={ai && batch}
            onClick={() => {
              setAssisted(true)
              setBatch(true)
            }}
          >
            Batch grading
          </button>
        </div>
      )}
      {ai && <AiGuide ctx={ctx} task={task} editing={editingGuide} setEditing={setEditingGuide} />}
      {ai && batch ? (
        editingGuide ? (
          <small>Save or cancel your guide changes to continue.</small>
        ) : (
          <BatchGrading ctx={ctx} task={task} />
        )
      ) : (
        <>
          <div className="spread wrap">
            <h3>{ai ? 'Grade one student' : 'Review work'}</h3>
            <button className="tw-link" disabled={query.isFetching} onClick={() => void ctx.reload()}>
              Refresh roster
            </button>
          </div>
          <input
            type="search"
            aria-label="Find student work"
            placeholder="Student name or number"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {!ai && <PublishSaved key={q} ctx={ctx} task={task} people={members} />}
          {!selected ? (
            <Empty title="No matching students" />
          ) : (
            <>
              <label>
                Student
                <select value={selected.id} onChange={(e) => select(e.target.value)}>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.section ? 'Sec. ' + m.section + ' · ' : ''}
                      {m.result?.releasedAt
                        ? 'Released'
                        : m.result?.score != null
                          ? m.result.score + ' / ' + task.maxScore + ' · Saved'
                          : m.result?.submittedAt
                            ? 'Submitted'
                            : m.result?.startedAt
                              ? 'In progress'
                              : 'Unmarked'}
                    </option>
                  ))}
                </select>
              </label>
              {ai && editingGuide ? (
                <small>Save or cancel your guide changes before reviewing a mark.</small>
              ) : ai ? (
                <AiReview key={selected.id} ctx={ctx} task={task} person={selected} />
              ) : (
                <Review
                  key={selected.id + '-' + selected.result?.revision}
                  ctx={ctx}
                  task={task}
                  person={selected}
                />
              )}
            </>
          )}
        </>
      )}
    </Result>
  )
}
