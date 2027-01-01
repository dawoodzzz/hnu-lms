import { useState, type FormEvent } from 'react'
import { api } from '../../app/session'
import { label } from '../../shared/academic'
import { SectionPicker } from './SectionPicker'
import { manual, local, useSave, type Context, type Task, type Question } from './shared'
const kinds = ['ASSIGNMENT', 'PROJECT', 'QUIZ', 'PRACTICAL', 'EXAM', 'ATTENDANCE', 'OTHER']
const newQuestion = (): Question => ({
  id: crypto.randomUUID(),
  kind: 'MULTIPLE_CHOICE',
  prompt: '',
  points: 1,
  choices: ['', ''],
  answerKey: '',
})
export function PlanEditor({
  ctx,
  item,
  close,
  onSaved,
}: {
  ctx: Context
  item?: Task
  close: () => void
  onSaved: (id: string) => void
}) {
  const [kind, choose] = useState(item?.kind ?? 'ASSIGNMENT'),
    [questions, set] = useState<Question[]>(item?.questions.length ? item.questions : [newQuestion()])
  const [online, setOnline] = useState(item ? !!item.opensAt : true)
  const collect = online && !manual(kind)
  const [revision] = useState(ctx.plan.revision)
  const save = useSave()
  const update = (i: number, fields: Partial<Question>) =>
    set((prev) => prev.map((q, j) => (j === i ? { ...q, ...fields } : q)))
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const val = (s: string) => String(form.get(s) ?? '').trim()
    const data = {
      id: item?.id,
      kind,
      title: val('title'),
      instructions: val('instructions'),
      sectionId: item?.sectionId ?? (val('sectionId') || null),
      maxScore: Number(val('maximum')),
      ...(collect ? { opensAt: val('opens'), dueAt: val('due'), closesAt: val('closes') } : {}),
      ...(collect && kind === 'QUIZ'
        ? {
            timeLimitMin: Number(val('minutes')),
            questions: questions.map((q) => ({
              kind: q.kind,
              prompt: q.prompt,
              points: q.points,
              choices: q.choices,
              answerKey: q.kind === 'WRITTEN' ? null : q.answerKey,
            })),
          }
        : {}),
    }
    await save.run(async () => {
      const result = await api<{ data: { itemId: string } }>(ctx.path + '/plan', undefined, {
        action: 'SAVE',
        item: data,
        revision,
      })
      await ctx.reload()
      onSaved(result.data.itemId)
    })
  }
  return (
    <form className="tw-box tw-form" onSubmit={submit}>
      <div className="spread wrap">
        <h2>{item ? 'Edit activity' : 'New activity'}</h2>
        <button type="button" className="tw-link" onClick={close}>
          Cancel
        </button>
      </div>
      <div className="tw-fields">
        <label>
          Activity type
          <select name="kind" value={kind} onChange={(e) => choose(e.target.value)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Title
          <input
            name="title"
            maxLength={120}
            placeholder="e.g. Design review"
            required
            defaultValue={item?.title}
          />
        </label>
        <SectionPicker
          course={ctx.course}
          required={ctx.portal.user.role === 'TA'}
          fixed={item?.sectionId}
        />
        {!manual(kind) && (
          <label>
            Submission method
            <select
              value={online ? 'online' : 'manual'}
              onChange={(e) => setOnline(e.target.value === 'online')}
            >
              <option value="online">{kind === 'QUIZ' ? 'Online quiz' : 'Online submission'}</option>
              <option value="manual">In class · enter marks only</option>
            </select>
          </label>
        )}
        <label>
          Maximum score
          <input
            type="number"
            name="maximum"
            step=".001"
            min=".001"
            max="999999.999"
            required
            defaultValue={item?.maxScore}
          />
        </label>
      </div>
      <label>
        Instructions
        <textarea
          dir="auto"
          name="instructions"
          rows={3}
          maxLength={8000}
          defaultValue={item?.instructions ?? ''}
        />
      </label>
      {collect ? (
        <>
          <small>
            All dates use Cairo time. Work received between the due date and closing is marked late.
          </small>
          <div className="tw-fields">
            {(
              [
                ['opens', 'Opens', item?.opensAt],
                ['due', 'Due', item?.dueAt],
                ['closes', 'Closes', item?.closesAt],
              ] as const
            ).map(([name, title, v]) => (
              <label key={name}>
                {title}
                <input name={name} type="datetime-local" required defaultValue={local(v)} />
              </label>
            ))}
          </div>
        </>
      ) : (
        <small>Staff enter marks for this activity. Students do not submit online.</small>
      )}
      {collect && kind === 'QUIZ' && (
        <>
          <label>
            Time limit (minutes)
            <input
              type="number"
              name="minutes"
              min={1}
              max={1440}
              defaultValue={item?.timeLimitMin ?? 15}
              required
            />
          </label>
          <div className="spread wrap">
            <h3>Questions</h3>
            <span className="tag amber">
              {+questions.reduce((n, q) => n + q.points, 0).toFixed(3)} points
            </span>
          </div>
          {questions.map((q, i) => (
            <fieldset className="tw-form" key={q.id}>
              <legend>Question {i + 1}</legend>
              <div className="tw-fields">
                <label>
                  Question type
                  <select
                    value={q.kind}
                    onChange={(e) =>
                      update(i, {
                        kind: e.target.value,
                        choices: e.target.value === 'MULTIPLE_CHOICE' ? ['', ''] : [],
                        answerKey: '',
                      })
                    }
                  >
                    {['MULTIPLE_CHOICE', 'TRUE_FALSE', 'SHORT_ANSWER', 'WRITTEN'].map((k) => (
                      <option value={k} key={k}>
                        {label(k)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Points
                  <input
                    type="number"
                    required
                    min=".001"
                    step=".001"
                    value={q.points || ''}
                    onChange={(e) => update(i, { points: Number(e.target.value) })}
                  />
                </label>
              </div>
              <label>
                Question text
                <textarea
                  required
                  dir="auto"
                  maxLength={3000}
                  value={q.prompt}
                  onChange={(e) => update(i, { prompt: e.target.value })}
                />
              </label>
              {q.kind === 'MULTIPLE_CHOICE' && (
                <>
                  {q.choices.map((v, j) => (
                    <div key={j} className="tw-option">
                      <label>
                        Option {j + 1}
                        <input
                          required
                          value={v}
                          maxLength={500}
                          dir="auto"
                          onChange={(e) =>
                            update(i, {
                              choices: q.choices.map((c, k) => (k === j ? e.target.value : c)),
                              answerKey: v && q.answerKey === v ? e.target.value : q.answerKey,
                            })
                          }
                        />
                      </label>
                      {q.choices.length > 2 && (
                        <button
                          type="button"
                          className="tw-link"
                          onClick={() =>
                            update(i, { choices: q.choices.filter((_, k) => k !== j), answerKey: '' })
                          }
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  {q.choices.length < 8 && (
                    <button
                      type="button"
                      className="tw-light"
                      onClick={() => update(i, { choices: [...q.choices, ''] })}
                    >
                      Add option
                    </button>
                  )}
                </>
              )}
              {q.kind === 'WRITTEN' ? (
                <small>Staff mark this response manually.</small>
              ) : (
                <label>
                  Correct answer
                  {q.kind === 'SHORT_ANSWER' ? (
                    <input
                      required
                      dir="auto"
                      maxLength={500}
                      value={q.answerKey ?? ''}
                      onChange={(e) => update(i, { answerKey: e.target.value })}
                    />
                  ) : (
                    <select
                      required
                      value={q.answerKey ?? ''}
                      onChange={(e) => update(i, { answerKey: e.target.value })}
                    >
                      <option value="">Choose an answer</option>
                      {(q.kind === 'TRUE_FALSE' ? ['true', 'false'] : q.choices).map((v, j) => (
                        <option key={j} disabled={!v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              )}
              {questions.length > 1 && (
                <button
                  className="tw-link"
                  type="button"
                  onClick={() => set(questions.filter((_, j) => j !== i))}
                >
                  Remove question
                </button>
              )}
            </fieldset>
          ))}
          {questions.length < 100 && (
            <button
              className="tw-light"
              type="button"
              onClick={() => set([...questions, newQuestion()])}
            >
              Add question
            </button>
          )}
        </>
      )}
      {save.feedback}
      <small>Save a private draft, then publish it when you are ready.</small>
      <button className="primary" type="submit" disabled={save.busy}>
        {save.busy ? 'Saving…' : 'Save activity'}
      </button>
    </form>
  )
}
