import { useState } from 'react'
import { Link, useSearchParams, useNavigate } from 'react-router-dom'
import { api, downloadTeachingFile } from '../../app/session'
import { Result, Empty, Icon } from '../../shared/ui'
import { type Portal } from '../../shared/queries'
import { label, termName } from '../../shared/academic'
import { fmt, refresh, useTeaching, useSave, type Task, type Plan, type Context } from './shared'
import { Gradebook } from './Gradebook'
import { Attendance } from './Attendance'
import { Marking } from './Marking'
import { PlanEditor } from './PlanEditor'
import { StudentTask } from './Student'
import '../../styles/teaching.css'

function ExportExcel({ course }: { course: Context['course'] }) {
  const download = useSave()
  const name = ['HNU', course.course.code, course.code, termName(course.facultyTerm.term)]
    .join('-')
    .replace(/[^a-z0-9_-]+/gi, '-')
  return (
    <div>
      <button
        className="tw-light"
        title="Download students, grades and attendance for this group"
        disabled={download.busy}
        onClick={() =>
          void download.run(() =>
            downloadTeachingFile(
              '/teaching/' + course.id + '/export.xlsx',
              name + '.xlsx',
              'Could not export this group. Please try again.',
            ),
          )
        }
      >
        <Icon name="download" />
        {download.busy ? 'Preparing Excel…' : 'Export Excel'}
      </button>
      {download.feedback}
    </div>
  )
}

export function Teaching({ data }: { data: Portal }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const admin = data.user.role.endsWith('ADMIN')
  const course =
    data.courses.find((c) => c.id === params.get('group')) ??
    data.courses.find((c) => c.state === 'OPEN') ??
    data.courses[0]
  const path = '/teaching/' + course?.id
  const tab = admin ? 'attendance' : (params.get('tab') ?? 'activities')
  const query = useTeaching<Plan>(
    data.user.id,
    path,
    !!course && !admin,
    data.student && tab === 'activities',
  )
  const notices = data.learning.data ?? []
  const save = useSave()
  const ctx =
    course && query.data
      ? {
          portal: data,
          course,
          path,
          plan: query.data,
          staff: !admin && !data.student,
          student: data.student,
          reload: () => refresh(data.user.id),
        }
      : null
  return (
    <div className="tw">
      <div className="spread wrap tw-head">
        <h1>{admin ? 'Attendance reports' : data.student ? 'Coursework' : 'Teaching & assessment'}</h1>
        {course && (
          <div className="row wrap">
            {!admin && !data.student && <ExportExcel key={course.id} course={course} />}
            <Link className="route tw-link" to={'/courses/' + course.id}>
              Course details <Icon name="arrow" />
            </Link>
          </div>
        )}
      </div>
      <Result query={data.offerings}>
        {!course ? (
          <Empty title="No courses available" />
        ) : (
          <>
            <div className="tw-top">
              <label>
                Course and group
                <select
                  aria-label="Course and group"
                  value={course.id}
                  onChange={(e) => setParams({ group: e.target.value, tab })}
                >
                  {data.courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.course.code} · {c.course.titleEn} · Group {c.code} ·{' '}
                      {termName(c.facultyTerm.term)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="tw-switch" role="group" aria-label="Coursework views">
                {!admin && (
                  <button
                    aria-pressed={tab === 'activities'}
                    onClick={() => setParams({ group: course.id })}
                  >
                    {data.student ? 'Activities' : 'Assessments'}
                  </button>
                )}
                <button
                  aria-pressed={tab === 'attendance'}
                  onClick={() => setParams({ group: course.id, tab: 'attendance' })}
                >
                  Attendance
                </button>
                {!data.student && !admin && (
                  <button
                    aria-pressed={tab === 'gradebook'}
                    onClick={() => setParams({ group: course.id, tab: 'gradebook' })}
                  >
                    Gradebook
                  </button>
                )}
                {data.student && (
                  <button
                    aria-pressed={tab === 'alerts'}
                    onClick={() => setParams({ group: course.id, tab: 'alerts' })}
                  >
                    Updates {notices.filter((n) => !n.read).length || ''}
                  </button>
                )}
                {!admin && (
                  <Link className="route" to={'/courses/' + course.id + '?type=Discussions'}>
                    Discussions
                  </Link>
                )}
              </div>
            </div>
            {tab === 'attendance' ? (
              <Attendance key={course.id} portal={data} path={path} />
            ) : tab === 'gradebook' && !data.student && !admin ? (
              <Gradebook
                key={course.id}
                course={course}
                uid={data.user.id}
                doctor={data.user.role === 'DOCTOR'}
              />
            ) : tab === 'alerts' && data.student ? (
              <section className="tw-box tw-form">
                <h2>Deadlines and results · All courses</h2>
                <Result query={data.learning}>
                  {save.feedback}
                  {!notices.length && <Empty title="No coursework updates yet" />}
                  {notices.map((n) => (
                    <div className="spread wrap tw-review" key={n.key}>
                      <button
                        className="tw-link"
                        onClick={() =>
                          n.taskId
                            ? setParams({ group: n.offeringId, task: n.taskId })
                            : navigate('/grades')
                        }
                      >
                        {n.course} · {n.title}
                        <small>
                          {label(n.kind)} · {fmt(n.at)} Cairo
                        </small>
                      </button>
                      {n.read ? (
                        <small>Read</small>
                      ) : (
                        <button
                          className="tw-light"
                          disabled={save.busy}
                          onClick={() =>
                            void save.run(async () => {
                              await api('/me/teaching-notices/read', undefined, {
                                key: n.key,
                                termId: data.term!.id,
                              })
                              await data.learning.refetch()
                            })
                          }
                        >
                          Mark as read
                        </button>
                      )}
                    </div>
                  ))}
                </Result>
              </section>
            ) : (
              <Result query={query}>{ctx && <Activities key={course.id} ctx={ctx} />}</Result>
            )}
          </>
        )}
      </Result>
    </div>
  )
}
function Activities({ ctx }: { ctx: Context }) {
  const { plan, student, staff, course } = ctx
  const [params, setParams] = useSearchParams()
  const [edit, setEdit] = useState<Task | 'new' | null>(null)
  const [decision, ask] = useState('')
  const save = useSave()
  const selected = plan.items.find((t) => t.id === params.get('task')) ?? plan.items[0]
  const scope = (task: Task) =>
    task.sectionId
      ? 'Section ' + (course.sections.find((s) => s.id === task.sectionId)?.sectionCode ?? '—')
      : 'Group ' + course.code
  const published = plan.items.filter((a) => a.publishedAt).length
  const released = plan.items.filter((a) => a.result?.releasedAt).length
  function choose(id: string) {
    setParams({ group: course.id, task: id }, { replace: true })
    setEdit(null)
    ask('')
  }
  const invoke = async (action: string) => {
    await save.run(
      async () => {
        await api(ctx.path + '/plan', undefined, {
          action,
          revision: plan.revision,
          id: selected?.id,
        })
        ask('')
        await ctx.reload()
      },
      action === 'PUBLISH_ITEM'
        ? 'Published to ' + scope(selected!) + '.'
        : action === 'REMOVE'
          ? 'Draft removed.'
          : 'Returned to draft.',
    )
  }
  return (
    <>
      <div className="tw-summary">
        <div>
          <small>Published activities</small>
          <strong>{published}</strong>
          <span>{student ? 'Available to you' : 'Visible to students'}</span>
        </div>
        <div>
          <small>{student ? 'Published grades' : 'Drafts'}</small>
          <strong>{student ? released : plan.items.length - published}</strong>
          <span>{student ? 'Individual activity scores' : 'Hidden from students'}</span>
        </div>
        <div>
          <small>{student ? 'Submitted' : 'Online activities'}</small>
          <strong>
            {plan.items.filter((t) => (student ? t.result?.submittedAt : t.opensAt)).length}
          </strong>
          <span>Assignments, projects and quizzes</span>
        </div>
      </div>
      {staff && (
        <div className="tw-controls">
          <div className="row wrap">
            {plan.writable && (
              <button
                className="primary"
                disabled={!!edit}
                onClick={() => {
                  setEdit('new')
                  ask('')
                }}
              >
                <Icon name="plus" /> Add activity
              </button>
            )}
            <button className="tw-link" onClick={() => void ctx.reload()}>
              Refresh
            </button>
          </div>
          <small>
            {plan.writable
              ? 'Each activity has its own maximum score. Saved marks stay private until you publish grades.'
              : 'This group is read-only.'}
          </small>
          {decision && (
            <div className="tw-note tw-form">
              {decision === 'REMOVE'
                ? 'Remove the draft “' + selected?.title + '”?'
                : 'Return “' + selected?.title + '” to draft and hide it from students?'}
              <div className="row wrap">
                <button className="primary" disabled={save.busy} onClick={() => void invoke(decision)}>
                  Confirm {decision === 'REMOVE' ? 'remove' : 'unpublish'}
                </button>
                <button className="tw-light" onClick={() => ask('')}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {save.feedback}
        </div>
      )}
      {edit ? (
        <PlanEditor
          ctx={ctx}
          item={edit === 'new' ? undefined : edit}
          close={() => setEdit(null)}
          onSaved={choose}
        />
      ) : !plan.items.length ? (
        <div className="tw-box">
          <Empty
            title={staff ? 'Create your first activity' : 'No activities published yet'}
            icon="grades"
          />
        </div>
      ) : (
        <div className="tw-columns">
          <div className="tw-box tw-side">
            <h2>Activities</h2>
            {plan.items.map((t) => (
              <button
                className="tw-activity"
                key={t.id}
                aria-pressed={t.id === selected?.id}
                onClick={() => choose(t.id)}
              >
                <span>
                  <small>
                    {label(t.kind)} · {t.maxScore} pts · {scope(t)}
                    {staff && (t.publishedAt ? ' · Published' : ' · Draft')}
                  </small>
                  <b>{t.title}</b>
                  <small>
                    {student && t.result?.releasedAt
                      ? 'Score · ' + t.result.score + ' / ' + t.maxScore
                      : student && t.result?.submittedAt
                        ? 'Submitted'
                        : student && t.result?.startedAt
                          ? 'In progress'
                          : t.dueAt
                            ? 'Due ' + fmt(t.dueAt)
                            : 'Staff assessment'}
                  </small>
                </span>
                <Icon name="right" />
              </button>
            ))}
          </div>
          {selected && (
            <section className="tw-box tw-form" key={selected.id}>
              <div className="spread wrap">
                <h2>{selected.title}</h2>
                <span className="tag neutral">
                  {selected.maxScore} pts · {scope(selected)}
                </span>
              </div>
              {selected.instructions && (
                <p className="tw-copy" dir="auto">
                  {selected.instructions}
                </p>
              )}
              {selected.opensAt && (
                <div className="tw-dates">
                  {[
                    ['Opens', selected.opensAt],
                    ['Due', selected.dueAt],
                    ['Closes', selected.closesAt],
                  ].map(([k, v]) => (
                    <span key={k}>
                      <small>{k} · Cairo</small>
                      {fmt(v)}
                    </span>
                  ))}
                </div>
              )}
              {staff && selected.canManage && (
                <div className="tw-note tw-form">
                  <div className="spread wrap">
                    <span className={'tag ' + (selected.publishedAt ? 'green' : 'amber')}>
                      {selected.publishedAt
                        ? 'Published · ' + scope(selected)
                        : 'Draft · Hidden from students'}
                    </span>
                    {plan.writable && !selected.publishedAt && (
                      <button
                        className="primary"
                        disabled={save.busy}
                        onClick={() => void invoke('PUBLISH_ITEM')}
                      >
                        Publish {label(selected.kind).toLowerCase()}
                      </button>
                    )}
                    {plan.writable && selected.publishedAt && !selected.hasResults && (
                      <button
                        className="tw-light"
                        disabled={save.busy}
                        onClick={() => ask('UNPUBLISH_ITEM')}
                      >
                        Unpublish {label(selected.kind).toLowerCase()}
                      </button>
                    )}
                  </div>
                  <small>
                    {!selected.publishedAt
                      ? 'Only this activity will be shared with ' + scope(selected) + '.'
                      : selected.hasResults
                        ? 'Student work has locked this activity.'
                        : 'Unpublish to edit before the first attempt or mark.'}
                  </small>
                </div>
              )}
              {staff && selected.canManage && ctx.plan.writable && !selected.publishedAt && (
                <div className="row wrap">
                  <button
                    className="tw-light"
                    onClick={() => {
                      ask('')
                      setEdit(selected)
                    }}
                  >
                    Edit activity
                  </button>
                  <button className="tw-link" onClick={() => ask('REMOVE')}>
                    Remove draft
                  </button>
                </div>
              )}
              {!student && selected.kind === 'QUIZ' && selected.questionCount > 0 && (
                <details>
                  <summary>
                    Question review · {selected.questionCount} questions · {selected.timeLimitMin} min
                  </summary>
                  {selected.questions.map((q) => (
                    <div className="tw-review" key={q.id}>
                      <b>{q.prompt}</b>
                      <small>
                        {q.points} pts · {q.answerKey ?? 'Manual marking'}
                      </small>
                    </div>
                  ))}
                </details>
              )}
              {student ? (
                <StudentTask ctx={ctx} task={selected} />
              ) : (
                selected.publishedAt && <Marking ctx={ctx} task={selected} />
              )}
            </section>
          )}
        </div>
      )}
      {staff && !!plan.history.length && (
        <details className="tw-box tw-history">
          <summary>Activity history</summary>
          {plan.history.map((h) => (
            <div key={h.id} className="tw-review">
              <b>{label(h.action)}</b> · {h.oldValue} → {h.newValue}
              <p dir="auto">{h.reason}</p>
              <small>{fmt(h.createdAt)} Cairo</small>
            </div>
          ))}
        </details>
      )}
    </>
  )
}
