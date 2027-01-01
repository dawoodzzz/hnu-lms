import { Link } from 'react-router-dom'
import { useState } from 'react'
import { Empty, Result } from '../../shared/ui'
import { label } from '../../shared/academic'
import { type Context, useTeaching } from './shared'

type Book = {
  items: { id: string; title: string; kind: string; maxScore: number; sectionId: string | null }[]
  students: {
    id: string
    finalMark: number | null
    finalBand: string | null
    name: string
    studentNo: string
    section: string | null
    attended: number
    absent: number
    excused: number
    quizzes: number
    assignments: number
    submitted: number
    grades: { id: string; score: number | null; submitted: boolean; released: boolean }[]
  }[]
}

export function Gradebook({
  course,
  uid,
  doctor,
}: {
  doctor: boolean
  course: Context['course']
  uid: string
}) {
  const query = useTeaching<Book>(uid, '/teaching/' + course.id + '/gradebook')
  const [search, setSearch] = useState('')
  const rows =
    query.data?.students.filter((s) =>
      (s.name + ' ' + s.studentNo).toLowerCase().includes(search.trim().toLowerCase()),
    ) ?? []
  return (
    <section className="tw-box tw-form tw-book">
      <div className="spread wrap">
        <h2>Student gradebook</h2>
        <input
          aria-label="Find a student"
          type="search"
          placeholder="Student name or number"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <small>
        Attended includes late arrivals. Quiz and assignment counts include marked activities.
        Submissions count online activities once.
      </small>
      <Result query={query}>
        {!rows.length ? (
          <Empty title="No matching students" />
        ) : (
          <div
            className="tw-book-scroll"
            tabIndex={0}
            role="region"
            aria-label="Student marks and attendance"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  {doctor && <th scope="col">Final / 100</th>}
                  <th scope="col">Attended</th>
                  <th scope="col">Absent</th>
                  <th scope="col">Excused</th>
                  <th scope="col">Quizzes</th>
                  <th scope="col">Assignments</th>
                  <th scope="col">Submissions</th>
                  {query.data?.items.map((t) => (
                    <th key={t.id} scope="col">
                      {t.title}
                      <small>
                        {label(t.kind)} · {t.maxScore} pts
                        {t.sectionId
                          ? ' · Sec. ' + course.sections.find((s) => s.id === t.sectionId)?.sectionCode
                          : ''}
                      </small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const marks = new Map(s.grades.map((g) => [g.id, g]))
                  return (
                    <tr key={s.id}>
                      <th scope="row">
                        {s.name}
                        <small>
                          {s.studentNo}
                          {s.section ? ' · Sec. ' + s.section : ''}
                        </small>
                      </th>
                      {doctor && (
                        <td>
                          <Link
                            className="route tw-link"
                            to={
                              '/results?term=' +
                              course.termId +
                              '&group=' +
                              course.id +
                              '&enrollment=' +
                              s.id
                            }
                          >
                            {s.finalMark ?? s.finalBand ?? 'Enter mark'}
                          </Link>
                        </td>
                      )}
                      <td>{s.attended}</td>
                      <td>{s.absent}</td>
                      <td>{s.excused}</td>
                      <td>{s.quizzes}</td>
                      <td>{s.assignments}</td>
                      <td>{s.submitted}</td>
                      {query.data?.items.map((t) => {
                        const g = marks.get(t.id)
                        return (
                          <td key={t.id}>
                            {!g ? (
                              'N/A'
                            ) : g.score == null ? (
                              g.submitted ? (
                                'Submitted'
                              ) : (
                                '—'
                              )
                            ) : (
                              <>
                                <b>
                                  {g.score} / {t.maxScore}
                                </b>
                                <small>{g.released ? 'Published' : 'Private'}</small>
                              </>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Result>
      <small>
        — Unmarked · N/A Outside this section · Private marks are visible only to teaching staff.
      </small>
    </section>
  )
}
