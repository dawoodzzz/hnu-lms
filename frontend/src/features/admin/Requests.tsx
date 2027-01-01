import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, queries, message } from '../../app/session'
import { Deadline } from '../Registration'
import type { RegistrationRequest } from '../../shared/contracts'
import { termName } from '../../shared/academic'
import { Empty, Icon, Result } from '../../shared/ui'
import { AdminDialog, adminKey, fullDate, post, Title, useAdmin } from './shared'
import '../../styles/registration.css'

const types = {
  PENDING_REVIEW: 'Pending',
  ENROLLED: 'Approved',
  REJECTED: 'Rejected',
  WAITLISTED: 'Waitlist',
  CANCELLED: 'Cancelled',
}
type Review = { request: RegistrationRequest; decision: 'APPROVE' | 'REJECT' }
function Decision({ review, close }: { review: Review; close: () => void }) {
  const { request: r, decision } = review
  const change = r.kind !== 'ADD'
  const action = r.kind === 'DROP' ? 'drop' : r.kind === 'WITHDRAW' ? 'withdrawal' : 'registration'
  const approving = decision === 'APPROVE'
  const { user, complete } = useAdmin()
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const note = String(new FormData(e.currentTarget).get('note') ?? '').trim()
    if ((!approving || change) && !note) return fail('Enter a reason for the student.')
    wait(true)
    fail('')
    try {
      await post('registration-requests/' + r.id + (change ? '/change-decision' : '/decision'), {
        decision,
        ...(note ? { note } : {}),
      })
      await Promise.all([
        complete(
          r.course.code +
            ' · ' +
            r.studentTerm.student.user.nameEn +
            (approving
              ? change
                ? ' · ' + action + ' approved.'
                : ' was enrolled.'
              : ' · Request rejected.'),
        ),
        queries.invalidateQueries({ queryKey: ['offerings', user.id] }),
        queries.invalidateQueries({ queryKey: ['roster', user.id] }),
      ])
      close()
    } catch (err) {
      fail(message(err))
      void queries.invalidateQueries({ queryKey: adminKey(user.id) })
    } finally {
      wait(false)
    }
  }
  return (
    <AdminDialog title={(approving ? 'Approve ' : 'Reject ') + action} busy={busy} close={close}>
      <form onSubmit={save}>
        <div className="reg-review">
          <b>{r.studentTerm.student.user.nameEn}</b>
          <small>
            {r.studentTerm.student.studentNo} · {r.faculty.name}
          </small>
          <strong>
            {r.course.code} · {r.course.titleEn}
          </strong>
          <small>
            {termName(r.offering.facultyTerm.term)} · Group {r.offering.code} · {r.credits} credits
          </small>
        </div>
        {approving && change && (
          <p className="reg-hint">
            Approval releases the seat and ends course access.{' '}
            {r.kind === 'WITHDRAW'
              ? 'The transcript will show W.'
              : 'The attempt will remain in registration history.'}
          </p>
        )}
        {approving && !change && (
          <p className="reg-hint">
            The system will recheck eligibility and available seats before adding this course to the
            student’s timetable.
          </p>
        )}
        <label>
          {approving
            ? change
              ? 'Decision reason'
              : 'Note to student (optional)'
            : 'Reason for rejection'}
          <textarea
            name="note"
            rows={3}
            dir="auto"
            maxLength={500}
            disabled={busy}
            required={!approving || change}
          />
        </label>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="a-actions">
          <button type="button" disabled={busy} className="a-outline" onClick={close}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={'primary' + (approving ? '' : ' reg-deny')}>
            {busy
              ? 'Saving…'
              : approving
                ? change
                  ? 'Confirm ' + action
                  : 'Confirm enrollment'
                : 'Confirm rejection'}
          </button>
        </div>
      </form>
    </AdminDialog>
  )
}

export function Requests({ compact = false }: { compact?: boolean }) {
  const { user, root, faculties } = useAdmin()
  const [params, setParams] = useSearchParams()
  const saved = 'hnu.requests.' + user.id
  const [initial] = useState(() => new URLSearchParams(sessionStorage.getItem(saved) ?? ''))
  const filter = (name: string) =>
    compact ? '' : (params.get(name) ?? (params.size ? '' : initial.get(name)) ?? '')
  const kind = ['DROP', 'WITHDRAW'].includes(filter('kind')) ? filter('kind') : 'ADD'
  const statuses = Object.keys(types).filter(
    (k) => kind === 'ADD' || !['WAITLISTED', 'CANCELLED'].includes(k),
  ) as (keyof typeof types)[]
  const status = statuses.find((s) => s === filter('status')) ?? 'PENDING_REVIEW'
  const faculty = root ? filter('faculty') : ''
  const [q, search] = useState(filter('q'))
  const [review, show] = useState<Review | null>(null)
  const page = Math.min(10000, Math.max(0, Number.parseInt(filter('page')) || 0))
  function update(fields: Record<string, string>) {
    const next = new URLSearchParams({ status, kind, faculty, q, page: '0', ...fields })
    setParams(next, { replace: true })
    sessionStorage.setItem(saved, next.toString())
  }
  const term = filter('q')
  useEffect(() => {
    if (compact || q === term) return
    const timer = window.setTimeout(() => update({ q }), 300)
    return () => window.clearTimeout(timer)
  }, [q, term, compact, status, kind, faculty])
  const pending = status === 'PENDING_REVIEW' || status === 'WAITLISTED'
  const path = '/admin/registration-requests'
  const counts = useQuery({
    queryKey: [...adminKey(user.id), 'counts', faculty],
    queryFn: async ({ signal }) =>
      (
        await api<{ data: { add: number; drop: number; withdraw: number; waiting: number } }>(
          path + '/counts' + (faculty ? '?facultyId=' + faculty : ''),
          signal,
        )
      ).data,
    refetchInterval: 20000,
  })
  const size = compact ? 3 : 10
  const query = useQuery({
    queryKey: [...adminKey(user.id), 'requests', status, kind, faculty, term, page, size, counts.data],
    queryFn: ({ signal }) =>
      api<{ data: RegistrationRequest[]; total: number }>(
        path +
          '?' +
          new URLSearchParams({
            status,
            kind,
            q: term,
            limit: String(size),
            offset: String(page * size),
            ...(faculty ? { facultyId: faculty } : {}),
          }),
        signal,
      ),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  })
  const rows = query.data?.data ?? []
  const total = query.data?.total ?? 0
  const c = counts.data
  const select = (status: string) => update({ status })
  const scope = (faculty: string) => update({ faculty })
  return (
    <div className="reg-admin">
      {!compact && (
        <>
          <Title
            title="Registration requests"
            sub="Review student requests or enroll a student directly."
          >
            <button
              className="a-outline"
              disabled={query.isFetching}
              onClick={() => {
                void counts.refetch()
                void query.refetch()
              }}
            >
              <Icon name="refresh" />
              Refresh
            </button>
            <Link
              className="route primary"
              to={'/academic?tab=students' + (faculty ? '&faculty=' + faculty : '')}
            >
              <Icon name="plus" />
              Enroll student
            </Link>
          </Title>
          <div className="reg-tabs reg-kinds" role="group" aria-label="Registration action">
            {(
              [
                ['ADD', 'Registration', c?.add],
                ['DROP', 'Drops', c?.drop],
                ['WITHDRAW', 'Withdrawals', c?.withdraw],
              ] as const
            ).map(([value, text, n]) => (
              <button
                key={value}
                aria-pressed={kind === value}
                onClick={() => update({ kind: value, status: 'PENDING_REVIEW' })}
              >
                {text} <b>{n ?? '…'}</b>
              </button>
            ))}
            {!!c?.waiting && (
              <button onClick={() => update({ kind: 'ADD', status: 'WAITLISTED' })}>
                {c.waiting} waiting
              </button>
            )}
          </div>
          <div className="reg-filters">
            <div role="group" className="reg-tabs" aria-label="Request status">
              {statuses.map((k) => (
                <button key={k} aria-pressed={status === k} onClick={() => select(k)}>
                  {types[k]}
                </button>
              ))}
            </div>
            <label className="a-search">
              <Icon name="search" />
              <input
                type="search"
                aria-label="Search registration requests"
                value={q}
                maxLength={100}
                placeholder="Student, ID, course or year"
                onChange={(e) => search(e.target.value)}
              />
            </label>
            {root && (
              <select
                aria-label="Request faculty"
                value={faculty}
                onChange={(e) => scope(e.target.value)}
              >
                <option value="">All faculties</option>
                {faculties.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </>
      )}
      <section className="surface a-panel">
        <div className="spread wrap">
          <h2>
            {types[status]} requests {query.isSuccess && <span className="a-count">{total}</span>}
          </h2>
          {compact && (
            <Link className="route link" to="/requests">
              View all <Icon name="arrow" />
            </Link>
          )}
        </div>
        {compact && c && !!(c.drop + c.withdraw + c.waiting) && (
          <div className="reg-dates">
            <Link className="route link" to="/requests?kind=DROP">
              Drops · {c.drop}
            </Link>
            <Link className="route link" to="/requests?kind=WITHDRAW">
              Withdrawals · {c.withdraw}
            </Link>
            <Link className="route link" to="/requests?status=WAITLISTED">
              Waitlist · {c.waiting}
            </Link>
          </div>
        )}
        <Result query={query}>
          {!rows.length && (
            <Empty
              icon="check"
              title={q ? 'No matching requests' : 'No ' + types[status].toLowerCase() + ' requests'}
            />
          )}
          {rows.slice(0, compact ? 3 : undefined).map((r) => {
            const student = r.studentTerm.student
            return (
              <article key={r.id} className={'a-request ' + (compact ? '' : 'reg-row ') + status}>
                <div className="spread wrap">
                  <b>{student.user.nameEn}</b>
                  <small>{fullDate(r.reviewedAt ?? r.requestedAt)}</small>
                </div>
                <small>
                  {student.studentNo}
                  {!compact && ' · ' + r.faculty.name + ' · ' + r.program}
                </small>
                <div>
                  {r.course.code} · {r.course.titleEn}
                </div>
                <small>
                  Group {r.offering.code} · {termName(r.offering.facultyTerm.term)}
                  {!compact && ' · Dr. ' + r.doctor + ' · ' + r.credits + ' credits'}
                </small>
                {r.queuePosition && <small>Waitlist position · {r.queuePosition}</small>}
                {compact && pending && <Deadline at={r.closesAt} />}
                {r.exceptionReason && <p dir="auto">{r.exceptionReason}</p>}
                {!compact && (
                  <>
                    {pending && <Deadline at={r.closesAt} />}
                    {!pending && status !== 'CANCELLED' && (
                      <p>
                        {types[status]} by {r.reviewer?.nameEn ?? 'Administration'}
                      </p>
                    )}
                    {r.decisionNote && <p dir="auto">{r.decisionNote}</p>}
                    <div className="reg-row-actions">
                      <Link
                        className="route link"
                        to={'/directory?q=' + encodeURIComponent(student.studentNo)}
                      >
                        Find account <Icon name="arrow" />
                      </Link>
                      {pending && (
                        <div className="row wrap">
                          <small>
                            {r.registrationClosed
                              ? 'Registration closed'
                              : kind !== 'ADD'
                                ? kind === 'DROP'
                                  ? 'Drop course'
                                  : 'Record W'
                                : r.groupState === 'OPEN'
                                  ? r.seats + ' of ' + r.capacity + ' seats left'
                                  : 'Group closed'}
                          </small>
                          <button
                            className="a-outline danger"
                            onClick={() => show({ request: r, decision: 'REJECT' })}
                          >
                            Reject
                          </button>
                          <button
                            className="primary"
                            disabled={
                              r.registrationClosed ||
                              (r.queuePosition ?? 1) > 1 ||
                              (kind === 'ADD' && (r.groupState !== 'OPEN' || !r.seats))
                            }
                            onClick={() => show({ request: r, decision: 'APPROVE' })}
                          >
                            <Icon name="check" />
                            Approve
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </article>
            )
          })}
        </Result>
      </section>
      {!compact && (total > size || page > 0) && (
        <div className="reg-pager">
          <button
            className="a-outline"
            disabled={!page}
            onClick={() => update({ page: String(page - 1) })}
          >
            Previous
          </button>
          <small>
            Page {page + 1} of {Math.max(1, Math.ceil(total / size))}
          </small>
          <button
            className="a-outline"
            disabled={(page + 1) * size >= total}
            onClick={() => update({ page: String(page + 1) })}
          >
            Next
          </button>
        </div>
      )}
      {review && <Decision review={review} close={() => show(null)} />}
    </div>
  )
}
