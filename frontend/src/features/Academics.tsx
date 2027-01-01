import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../app/session'
import type { EnrollmentItem, OfferingItem, ScheduleItem } from '../shared/contracts'
import { clock, cover, dayNames, grade, label, termName } from '../shared/academic'
import { rosterList, type Portal } from '../shared/queries'
import { Dot, Empty, Heading, Icon, Pair, Result, Subhead } from '../shared/ui'
import { CourseFeed } from './Feed'
import { isAdmin } from './admin/shared'

function Times({ slots }: { slots: ScheduleItem[] }) {
  return (
    <div className="surface times full">
      {slots.map((m) => {
        const info = (
          <>
            <span className="day">
              <b>{dayNames[m.weekday % 7]}</b>
              {clock(m)}
            </span>
            <span className="occasion">
              <strong>{label(m.kind)}</strong>
              <span className="small row wrap">
                {m.room}
                {m.section && (
                  <>
                    <Dot />
                    Section {m.section.sectionCode}
                  </>
                )}
              </span>
              {m.section?.assistantNames.length ? (
                <span className="small">{m.section.assistantNames.join(', ')}</span>
              ) : null}
            </span>
          </>
        )
        const style = 'event' + (m.course.code.startsWith('MATH') ? ' sea' : '')
        return (
          <div className={style} key={m.id}>
            {info}
          </div>
        )
      })}
      {!slots.length && <Empty title="No scheduled classes" icon="calendar" />}
    </div>
  )
}
function Tile({
  item,
  attempt,
  staff,
}: {
  item: OfferingItem
  attempt?: EnrollmentItem
  staff: boolean
}) {
  const image = cover(item.course.code)
  return (
    <Link
      className={'route tile' + (item.course.code.startsWith('MATH') ? ' sea' : '')}
      to={'/courses/' + item.id}
    >
      <span className="cover">
        {image ? (
          <img src={image} alt="" />
        ) : (
          <span className="cover-code">
            <Icon name="book" />
            {item.course.code}
          </span>
        )}
      </span>
      <span className="tilebody">
        <span className="spread">
          <span className="coursecode">{item.course.code}</span>
          <span className="hours">
            {staff
              ? termName(item.facultyTerm.term)
              : attempt
                ? attempt.credits + ' credits'
                : label(item.state)}
          </span>
        </span>
        <span className="spread">
          <strong className="coursename">{item.course.titleEn}</strong>
          <Icon name="diag" />
        </span>
        <span className="small">
          Dr. {item.doctor.nameEn} · Group {item.code}
          {staff ? ' · ' + label(item.state) : ''}
        </span>
        {item.faculty && <span className="small">{item.faculty.name}</span>}
      </span>
    </Link>
  )
}
export function Courses({ data, term }: { data: Portal; term: string }) {
  const admin = isAdmin(data.user)
  const [search, setSearch] = useState('')
  const [faculty, setFaculty] = useState('')
  const [semester, setSemester] = useState('')
  const [state, setState] = useState('')
  const availableFaculties = new Map(
    data.courses.flatMap((c) => (c.faculty ? [[c.faculty.id, c.faculty.name] as const] : [])),
  )
  const terms = new Map(data.courses.map((c) => [c.termId, termName(c.facultyTerm.term)]))
  const rows = data.enrollments.data ?? []
  const attempts = new Map(rows.map((r) => [r.offeringId, r]))
  const completed = data.courses.filter((c) => attempts.get(c.id)?.status === 'COMPLETED')
  const active = data.courses.filter(
    (c) =>
      !completed.includes(c) &&
      (!admin ||
        ((!faculty || c.faculty?.id === faculty) &&
          (!semester || c.termId === semester) &&
          (!state || c.state === state) &&
          [c.course.code, c.course.titleEn, c.course.titleAr, c.doctor.nameEn, 'Group ' + c.code]
            .join(' ')
            .toLowerCase()
            .includes(search.toLowerCase().trim()))),
  )
  if (!data.student)
    active.sort(
      (a, b) =>
        Number(b.state === 'OPEN') - Number(a.state === 'OPEN') ||
        b.facultyTerm.term.startYear - a.facultyTerm.term.startYear ||
        a.course.code.localeCompare(b.course.code),
    )
  const others = rows.filter((e) => !['ENROLLED', 'COMPLETED'].includes(e.status))
  const credits = rows.filter((r) => r.status === 'ENROLLED').reduce((sum, e) => sum + e.credits, 0)
  const tiles = (items: OfferingItem[]) => (
    <div className="courses">
      {items.map((o) => (
        <Tile key={o.id} item={o} attempt={attempts.get(o.id)} staff={!data.student} />
      ))}
    </div>
  )
  return (
    <>
      <Subhead
        title={admin ? 'Courses' : 'My courses'}
        back={data.student ? '/home' : ''}
        note={
          data.student
            ? term + (data.enrollments.isSuccess ? ' · ' + credits + ' enrolled credits' : '')
            : data.user.role === 'DOCTOR'
              ? 'Select an open group to publish an announcement or material.'
              : 'Courses available to your account'
        }
      />
      {data.student && data.enrollments.isError && <Result query={data.enrollments}>{null}</Result>}
      <Result query={data.offerings}>
        {admin && (
          <div className="admin-view">
            <div className="a-filter a-course-filter">
              <label className="a-search">
                <Icon name="search" />
                <input
                  aria-label="Find course groups"
                  placeholder="Course, group or doctor"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              {data.user.role === 'SUPER_ADMIN' && (
                <select
                  aria-label="Course faculty"
                  value={faculty}
                  onChange={(e) => setFaculty(e.target.value)}
                >
                  <option value="">All faculties</option>
                  {[...availableFaculties].map(([id, name]) => (
                    <option value={id} key={id}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label="Course term"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
              >
                <option value="">All terms</option>
                {[...terms].map(([id, name]) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
              <select aria-label="Group status" value={state} onChange={(e) => setState(e.target.value)}>
                <option value="">All statuses</option>
                {[...new Set(data.courses.map((c) => c.state))].map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </select>
              <button
                className="link"
                onClick={() => {
                  setSearch('')
                  setState('')
                  setFaculty('')
                  setSemester('')
                }}
              >
                Reset
              </button>
            </div>
          </div>
        )}
        {admin && !!data.courses.length && !active.length && <Empty title="No matching groups" />}
        {active.length > 0 && tiles(active)}
        {!!completed.length && (
          <section className="later">
            <Heading title="Completed" />
            {tiles(completed)}
          </section>
        )}
        {!data.courses.length && (
          <div className="surface">
            <Empty title="No courses available" />
          </div>
        )}
      </Result>
      {!!others.length && (
        <section className="later">
          <Heading title="Other registrations" />
          <div className="surface">
            {others.map((e) => (
              <div key={e.id} className="line">
                <span>
                  {e.course.code} · {e.course.titleEn}
                  <span className="small">{e.decisionNote}</span>
                </span>
                <span className="tag neutral">{label(e.status)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.student && (
        <section className="later">
          <Heading title="Academics" />
          <div className="surface">
            <Link className="route quick" to="/registration">
              <span className="row">
                <span className="mini">
                  <Icon name="register" />
                </span>
                Registration
              </span>
              <Icon name="right" />
            </Link>
            <Link className="route quick" to="/grades">
              <span className="row">
                <span className="mini green">
                  <Icon name="grades" />
                </span>
                Grades
              </span>
              <Icon name="right" />
            </Link>
          </div>
        </section>
      )}
    </>
  )
}
type RosterRow = {
  id: string
  sectionId: string | null
  status: string
  studentTerm: { student: { studentNo: string; user: { nameEn: string } } }
}
function Roster({ data, course }: { data: Portal; course: OfferingItem }) {
  const [show, setShow] = useState(false)
  const [group, setGroup] = useState('')
  const [search, setSearch] = useState('')
  const admin = isAdmin(data.user)
  const roster = useQuery({
    queryKey: ['roster', data.user.id, course.termId, course.id],
    enabled: show,
    queryFn: async ({ signal }) => {
      return rosterList<RosterRow>(course.id, signal)
    },
  })
  const students = roster.data?.filter(
    (r) =>
      (!group || r.sectionId === group) &&
      (r.studentTerm.student.user.nameEn + ' ' + r.studentTerm.student.studentNo)
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  )
  return (
    <div className="later">
      <Heading title="Students">
        <button className="link" onClick={() => setShow(!show)} aria-expanded={show}>
          {show ? 'Hide roster' : 'Show roster'}
        </button>
      </Heading>
      {show && (
        <div className="surface">
          <Result query={roster}>
            {admin && !!roster.data?.length && (
              <div className="admin-view">
                <div className="a-filter a-roster">
                  <label className="a-search">
                    <Icon name="search" />
                    <input
                      type="search"
                      aria-label="Search roster"
                      placeholder="Name or student ID"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                  {!!course.sections.length && (
                    <select
                      aria-label="Roster section"
                      value={group}
                      onChange={(e) => setGroup(e.target.value)}
                    >
                      <option value="">All sections</option>
                      {course.sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          Section {s.sectionCode}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            )}
            {students?.length ? (
              students.map((r) => {
                const section = course.sections.find((s) => s.id === r.sectionId)
                return (
                  <div key={r.id} className="line">
                    <span>
                      {r.studentTerm.student.user.nameEn}
                      <span className="small">
                        {admin ? (
                          <Link
                            className="route link"
                            to={'/directory?q=' + encodeURIComponent(r.studentTerm.student.studentNo)}
                          >
                            {r.studentTerm.student.studentNo}
                          </Link>
                        ) : (
                          r.studentTerm.student.studentNo
                        )}
                      </span>
                    </span>
                    <span className="small">
                      {section ? 'Sec. ' + section.sectionCode : label(r.status)}
                    </span>
                  </div>
                )
              })
            ) : (
              <Empty title="No students to show" icon="user" />
            )}
          </Result>
        </div>
      )}
    </div>
  )
}
export function Course({ data }: { data: Portal }) {
  const { offeringId } = useParams()
  const course = data.courses.find((o) => o.id === offeringId)
  const enrollment = data.enrollments.data?.find((e) => e.offeringId === offeringId)
  return (
    <Result query={data.offerings}>
      {course ? (
        <div key={course.id}>
          <Subhead
            title={course.course.titleEn}
            note={
              course.course.code + ' · Group ' + course.code + ' · ' + termName(course.facultyTerm.term)
            }
            back="/courses"
            backLabel={isAdmin(data.user) ? 'Courses' : 'My courses'}
          />
          <div className="grid">
            <CourseFeed course={course} data={data} />
            <aside>
              <Heading title="Course details" />
              <div className="surface">
                <Link className="route tw-course-link" to={'/teaching?group=' + course.id}>
                  {isAdmin(data.user)
                    ? 'Attendance report'
                    : data.student
                      ? 'Coursework & attendance'
                      : 'Assessments & attendance'}{' '}
                  <Icon name="arrow" />
                </Link>
                <Pair name="Instructor">Dr. {course.doctor.nameEn}</Pair>
                {enrollment && (
                  <>
                    <Pair name="Credits">{enrollment.credits}</Pair>
                    <Pair name="Status">{label(enrollment.status)}</Pair>
                  </>
                )}
                {course.sections.length > 0 && (
                  <Pair name="Sections">{course.sections.map((s) => s.sectionCode).join(', ')}</Pair>
                )}
              </div>
              {data.student ? (
                <div className="later">
                  <Heading title="Class times" />
                  <Result query={data.schedule}>
                    <Times
                      slots={(data.schedule.data ?? []).filter((m) => m.offeringId === course.id)}
                    />
                  </Result>
                </div>
              ) : (
                <Roster data={data} course={course} />
              )}
            </aside>
          </div>
        </div>
      ) : (
        <Empty title="This course is unavailable for your account or term.">
          <Link to="/courses">My courses</Link>
        </Empty>
      )}
    </Result>
  )
}
import { lazy, Suspense } from 'react'
const Records = lazy(() => import('./results/Records').then((m) => ({ default: m.Records })))
export function Grades({ data, term }: { data: Portal; term: string }) {
  type Prior = {
    id: string
    startYear: number
    season: string
    sourceCode: string
    credits: string
    percentage: string | null
    band: { code: string; version: number }
    course: { code: string; titleEn: string }
    batch: { version: string }
  }
  const prior = useQuery({
    queryKey: ['prior-attempts', data.user.id],
    queryFn: ({ signal }) => api<{ data: Prior[] }>('/me/prior-attempts', signal),
  })
  const attempts = data.enrollments.data ?? []
  return (
    <>
      <Subhead title="Grades" note={term + ' · Results appear after publication.'} />
      <Suspense fallback={<p>Loading academic record…</p>}>
        <Records data={data} termId={data.term?.id} />
      </Suspense>
      {prior.error && (
        <p className="form-error" role="alert">
          Earlier academic records could not be loaded.{' '}
          <button className="link" onClick={() => void prior.refetch()}>
            Retry
          </button>
        </p>
      )}
      {!!prior.data?.data.length && (
        <details className="surface">
          <summary>Prior academic record ({prior.data.data.length})</summary>
          {prior.data.data.map((a) => (
            <div key={a.id} className="line grade">
              <span>
                <strong>{a.course.titleEn}</strong>
                <span className="small">
                  {label(a.season)} {a.startYear} · {a.sourceCode} → {a.course.code} · {a.credits}{' '}
                  credits · Scale {a.band.version} · {a.batch.version}
                </span>
              </span>
              <span className="tag neutral">
                {a.percentage === null ? '' : a.percentage + ' / 100 · '}
                {a.band.code}
              </span>
            </div>
          ))}
        </details>
      )}
      <div className="surface">
        <Result query={data.enrollments}>
          {attempts.length ? (
            attempts.map((a) => (
              <div key={a.id} className="line grade">
                <span>
                  <strong>{a.course.titleEn}</strong>
                  <span className="small">
                    {a.course.code} · {a.credits} credits · {label(a.status)}
                  </span>
                </span>
                <span className={'tag ' + (a.publishedAt ? 'green' : 'neutral')}>
                  {!a.publishedAt && <Icon name="clock" />}
                  {grade(a)}
                </span>
              </div>
            ))
          ) : (
            <Empty title="No course attempts for this term" icon="grades" />
          )}
        </Result>
      </div>
    </>
  )
}
