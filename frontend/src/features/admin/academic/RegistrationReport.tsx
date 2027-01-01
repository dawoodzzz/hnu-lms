import { useState } from 'react'
import { message } from '../../../app/session'
import { Result } from '../../../shared/ui'
import { post, useAdmin, useRead } from '../shared'
import { cairoTime, Deadline } from '../../Registration'
import '../../../styles/registration.css'
type Report = {
  groups: {
    id: string
    label: string
    active: number
    capacity: number
    waiting: number
    enabled: boolean
    issues: string[]
    sections: string[]
  }[]
  students: number
  credits: number
  exceptions: { student: string; courses: number; credits: number; issues: string[] }[]
  pending: number
  stale: number
  retrying: number
  closesAt: string | null
  deadline: string
  withdrawUntil: string
  archived: boolean
  extensionUntil: string | null
  locks: { samples: number; p95Ms: number; maxMs: number }
}
export function RegistrationReport({ id }: { id: string }) {
  const { user, complete } = useAdmin()
  const path = 'registration-requests/terms/' + id
  const query = useRead<Report>(user.id, '/admin/' + path + '/report')
  const data = query.data
  const [busy, set] = useState(false),
    [err, fail] = useState('')
  async function save(endpoint: string, body: object) {
    set(true)
    fail('')
    try {
      await post(endpoint, body)
      await complete('Registration settings saved.')
      await query.refetch()
    } catch (e) {
      fail(message(e))
    } finally {
      set(false)
    }
  }
  return (
    <section className="surface a-panel reg-audit">
      <div className="ac-heading">
        <h2>Registration checks</h2>
        <button
          className="a-outline"
          disabled={busy || query.isFetching}
          onClick={() => void query.refetch()}
        >
          Run checks
        </button>
      </div>
      <Result query={query}>
        {data && (
          <>
            <div className="reg-dates">
              <Deadline at={data.archived ? null : data.closesAt} />
              <small>
                {data.archived || !data.closesAt ? 'Registration closed · ' : ''}
                {data.students} students · {data.credits} enrolled credits
              </small>
            </div>
            <div className="imp-metrics">
              <div>
                <strong>{data.pending}</strong>
                <span>Awaiting review</span>
              </div>
              <div>
                <strong>{data.stale}</strong>
                <span>Over 24 hours</span>
              </div>
              <div>
                <strong>{data.groups.filter((g) => g.issues.length).length}</strong>
                <span>Groups to check</span>
              </div>
              <div>
                <strong>{data.retrying}</strong>
                <span>Emails retrying</span>
              </div>
            </div>
            {err && (
              <p className="form-error" role="alert">
                {err}
              </p>
            )}
            <details>
              <summary>Seats, sections and waitlists · {data.groups.length}</summary>
              <p>
                Each group has its own queue. The earliest waiting student is reviewed first. Approval
                checks the schedule, prerequisites and available seats again.
              </p>
              {data.groups.map((g) => (
                <div key={g.id} className="reg-record">
                  <div>
                    <strong>{g.label}</strong>
                    <small>
                      {g.active} / {g.capacity} seats · {g.waiting} waiting
                    </small>
                    {!!g.sections.length && <small>Sections · {g.sections.join(' · ')}</small>}
                    {g.issues.map((issue) => (
                      <p key={issue}>{issue}</p>
                    ))}
                  </div>
                  <button
                    className="a-outline"
                    disabled={busy || data.archived || (g.enabled && g.waiting > 0)}
                    onClick={() =>
                      void save('registration-requests/groups/' + g.id + '/waitlist', {
                        enabled: !g.enabled,
                      })
                    }
                  >
                    {g.enabled ? 'Disable' : 'Enable'} waitlist
                  </button>
                </div>
              ))}
            </details>
            <details>
              <summary>Credit, placement and timetable exceptions · {data.exceptions.length}</summary>
              {!data.exceptions.length && <p>No exceptions found.</p>}
              {data.exceptions.map((s) => (
                <div className="reg-record" key={s.student}>
                  <b>
                    {s.student} · {s.courses} courses · {s.credits} credits
                  </b>
                  <small>{s.issues.join(' · ')}</small>
                </div>
              ))}
            </details>
            <details>
              <summary>
                Registration deadline · {cairoTime(data.extensionUntil ?? data.deadline)} Cairo
              </summary>
              {data.extensionUntil ? (
                <p>Extension recorded. Late requests require a reason.</p>
              ) : (
                !data.archived && (
                  <form
                    className="reg-change"
                    onSubmit={(e) => {
                      e.preventDefault()
                      const form = new FormData(e.currentTarget)
                      void save(path + '/extension', {
                        hours: Number(form.get('hours')),
                        reason: form.get('reason'),
                      })
                    }}
                  >
                    <p>
                      Allow late requests once, for up to 7 days after the final registration window. The
                      extension must end by {cairoTime(data.withdrawUntil)} Cairo. Drop and withdrawal
                      dates stay fixed.
                    </p>
                    <label>
                      Extra hours
                      <input type="number" name="hours" min={1} max={168} required defaultValue={24} />
                    </label>
                    <label>
                      Reason for the extension
                      <textarea name="reason" dir="auto" required minLength={3} maxLength={500} />
                    </label>
                    <button className="primary" disabled={busy}>
                      Record extension
                    </button>
                  </form>
                )
              )}
            </details>
            {user.role === 'SUPER_ADMIN' && !!data.locks.samples && (
              <small>
                Academic updates · 95% waited at most {data.locks.p95Ms} ms over {data.locks.samples}{' '}
                operations
              </small>
            )}
          </>
        )}
      </Result>
    </section>
  )
}
