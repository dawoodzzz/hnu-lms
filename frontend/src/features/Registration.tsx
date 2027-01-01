import { useEffect, useState, useRef, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, message, queries } from '../app/session'
import type { EnrollmentItem, RegistrationPreview } from '../shared/contracts'
import { label } from '../shared/academic'
import type { Portal } from '../shared/queries'
import { Empty, Heading, Icon, Result, Subhead } from '../shared/ui'
import '../styles/registration.css'

type Item = RegistrationPreview['offerings'][number]
function canRequest(item: Item) {
  return (
    item.canWaitlist ||
    item.eligible ||
    (item.reasons.length === 1 && item.reasons[0].code === 'LATE_REVIEW_REQUIRED')
  )
}
function description(item: Item) {
  const codes = item.reasons.map((r) => r.code)
  if (item.canWaitlist) return 'Waitlist open'
  if (canRequest(item)) return item.eligible ? 'Available' : 'Late request'
  if (codes.includes('ALREADY_WAITLISTED')) return 'On waitlist'
  if (codes.includes('ALREADY_ENROLLED')) return 'Already enrolled'
  if (codes.includes('PENDING_REVIEW')) return 'Pending approval'
  if (codes.includes('MISSING_PREREQUISITE')) return 'Prerequisite missing'
  return label(
    codes.find((c) => c !== 'WINDOW_CLOSED' && c !== 'LATE_REVIEW_REQUIRED') ??
      codes[0] ??
      'UNAVAILABLE',
  )
}
function priority(item: Item) {
  if (canRequest(item)) return item.canWaitlist ? 0.5 : 0
  if (item.missingPrerequisites.length) return 1
  return item.reasons.some((r) => r.code === 'ALREADY_ENROLLED') ? 3 : 2
}
const date = (s: string) =>
  new Date(s).toLocaleDateString('en-GB', {
    timeZone: 'Africa/Cairo',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
export const cairoTime = (s: string) =>
  new Date(s).toLocaleString('en-GB', {
    timeZone: 'Africa/Cairo',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
export function Deadline({ at }: { at: string | null }) {
  if (!at) return null
  const hours = (Date.parse(at) - Date.now()) / 3600000
  return (
    <span className={'tag ' + (hours <= 48 ? 'amber' : 'neutral')}>
      {hours <= 0 ? 'Closed' : hours <= 48 ? 'Closing soon' : 'Closes'} · {cairoTime(at)} Cairo
    </span>
  )
}
function Status({
  entry: e,
  kind,
  done,
}: {
  entry: EnrollmentItem
  kind: RegistrationPreview['changeKind']
  done: () => Promise<void>
}) {
  const [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const pending = e.changes.find((c) => c.status === 'PENDING_REVIEW')
  const cancel = ['WAITLISTED', 'PENDING_REVIEW'].includes(e.status)
  const action = cancel
    ? e.status === 'WAITLISTED'
      ? 'Leave waitlist'
      : 'Cancel request'
    : kind === 'DROP'
      ? 'Request drop'
      : 'Request withdrawal'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    if (!cancel && !reason) return setErr('Give a reason for this change.')
    setBusy(true)
    setErr('')
    try {
      await api(
        '/me/registration-requests/' + e.id + (cancel ? '/cancel' : '/changes'),
        undefined,
        cancel ? {} : { kind, reason, requestKey: key },
      )
      setEditing(false)
      setKey(crypto.randomUUID())
    } catch (err) {
      setErr(message(err))
    } finally {
      await done()
      setBusy(false)
    }
  }
  const active = e.status === 'ENROLLED',
    waiting = e.status === 'PENDING_REVIEW'
  return (
    <article className="reg-record">
      <div>
        <strong>
          {e.course.code} · {e.course.titleEn}
        </strong>
        <small>
          Group {e.offering.code} · {e.credits} credits · {date(e.reviewedAt ?? e.requestedAt)}
        </small>
        {e.queuePosition && <small>Waitlist position · {e.queuePosition}</small>}
        {e.decisionNote && <p dir="auto">{e.decisionNote}</p>}
        {e.changes.map((c) => (
          <p key={c.id}>
            <b>
              {c.kind === 'DROP' ? 'Drop' : 'Withdrawal'} · {label(c.status)}
            </b>{' '}
            <span dir="auto">{c.decisionNote ?? c.reason}</span>
          </p>
        ))}
        {e.status === 'WITHDRAWN' && <p>W · No percentage awarded</p>}
        {(cancel || (active && kind && !pending)) &&
          (!editing ? (
            <button className="reg-action" onClick={() => setEditing(true)}>
              {action}
            </button>
          ) : (
            <form className="reg-change" onSubmit={submit}>
              <strong>
                {action} for {e.course.code}?
              </strong>
              <p>
                {cancel
                  ? 'This will close your request.'
                  : kind === 'DROP'
                    ? 'You keep your place until your faculty approves the drop.'
                    : 'Approval releases your place and records W on your transcript.'}
              </p>
              {!cancel && (
                <label>
                  Reason for your faculty
                  <textarea rows={2} required name="reason" maxLength={500} dir="auto" />
                </label>
              )}
              <div className="row wrap">
                <button type="submit" className="primary" disabled={busy}>
                  {busy ? 'Saving…' : cancel ? 'Confirm cancellation' : 'Send request'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditing(false)
                    setErr('')
                  }}
                >
                  Go back
                </button>
              </div>
              {err && (
                <p role="alert" className="form-error">
                  {err}
                </p>
              )}
            </form>
          ))}
      </div>
      <span className={'tag ' + (active ? 'green' : waiting ? 'amber' : 'neutral')}>
        {active
          ? e.reviewedAt
            ? 'Approved'
            : 'Enrolled'
          : waiting
            ? 'Pending approval'
            : label(e.status)}
      </span>
    </article>
  )
}
async function refresh(userId: string, termId: string) {
  await Promise.all(
    ['enrollments', 'preview', 'offerings', 'schedule', 'notices'].map((k) =>
      queries.invalidateQueries({ queryKey: [k, userId, termId] }),
    ),
  )
}
export function Registration({ data, term }: { data: Portal; term: string }) {
  const userId = data.user.id,
    termId = data.term!.id
  const p = data.preview.data
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [notice, notify] = useState('')
  const keys = useRef(new Map<string, string>())
  const records = (data.enrollments.data ?? []).filter((r) =>
    [
      'PENDING_REVIEW',
      'REJECTED',
      'ENROLLED',
      'WAITLISTED',
      'DROPPED',
      'CANCELLED',
      'WITHDRAWN',
    ].includes(r.status),
  )
  const waiting = records.filter(
    (r) => r.status === 'PENDING_REVIEW' || r.changes.some((c) => c.status === 'PENDING_REVIEW'),
  ).length
  const items = (p?.offerings ?? []).slice().sort((a, b) => priority(a) - priority(b))
  const choices = items.filter((i) => canRequest(i) && !i.canWaitlist).length
  const queues = items.filter((i) => i.canWaitlist).length
  useEffect(() => {
    const update = () => {
      if (document.visibilityState === 'visible') void refresh(userId, termId)
    }
    update()
    document.addEventListener('visibilitychange', update)
    const timer = window.setInterval(
      () => void queries.invalidateQueries({ queryKey: ['preview', userId, termId] }),
      60000,
    )
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.clearInterval(timer)
    }
  }, [userId, termId, waiting])
  async function submit(e: FormEvent<HTMLFormElement>, item: Item) {
    e.preventDefault()
    if (busy || !p || !canRequest(item)) return
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim()
    notify('')
    setError('')
    if (p.window === 'LATE' && !reason) return setError('Enter a reason for late registration.')
    setBusy(item.offeringId)
    try {
      const key = keys.current.get(item.offeringId) ?? crypto.randomUUID()
      keys.current.set(item.offeringId, key)
      await api('/me/registration-requests', undefined, {
        requestKey: key,
        waitlist: item.canWaitlist,
        termId,
        offeringId: item.offeringId,
        ...(reason ? { reason } : {}),
      })
      keys.current.delete(item.offeringId)
      notify(
        item.canWaitlist
          ? item.course.code + ' · Added to the waiting list. Your faculty must confirm a seat.'
          : item.course.code +
              ' · Group ' +
              item.offeringCode +
              ' was sent to your faculty for approval.',
      )
    } catch (err) {
      setError(message(err))
    } finally {
      await refresh(userId, termId)
      setBusy('')
    }
  }
  const note =
    p?.window === 'CLOSED'
      ? 'The registration window is closed.'
      : p
        ? label(p.window) +
          ' window · ' +
          choices +
          (choices === 1 ? ' group available' : ' groups available') +
          (queues ? ' · ' + queues + ' with waitlist' : '')
        : 'Checking registration dates…'
  return (
    <div className="reg-page">
      <div className="spread wrap reg-title">
        <Subhead title="Course registration" note={term + ' · ' + note} />
        <button
          className="reg-refresh"
          disabled={!!busy || data.preview.isFetching || data.enrollments.isFetching}
          onClick={() => {
            notify('')
            setError('')
            void refresh(userId, termId)
          }}
        >
          <Icon name="refresh" />
          Refresh
        </button>
      </div>
      {p && (
        <div className="surface inset load">
          <strong>
            {p.enrolledCredits}
            {p.creditLimit != null ? ' of ' + p.creditLimit : ''} credits
          </strong>
          {!!p.creditLimit && (
            <progress max={p.creditLimit} value={p.enrolledCredits} aria-label="Enrolled credits" />
          )}
          <span className="small">
            {p.remainingCredits == null
              ? 'Credit limit unavailable'
              : p.remainingCredits + ' credits remaining'}
          </span>
          <span className="tag amber">{waiting} pending</span>
        </div>
      )}
      {p && (
        <div className="reg-dates">
          <Deadline at={p.closesAt} />
          <small>
            Drop · {cairoTime(p.dropFrom)} – {cairoTime(p.dropUntil)} Cairo
          </small>
          <small>
            Withdraw · {cairoTime(p.dropUntil)} – {cairoTime(p.withdrawUntil)} Cairo
          </small>
        </div>
      )}
      {data.notices.data?.some((n) => !n.readAt) && (
        <div className="surface reg-history">
          {data.notices.data
            .filter((n) => !n.readAt)
            .map((n) => (
              <div key={n.id} className="reg-record">
                <div>
                  <strong>
                    {n.enrollment.course.code} · {label(n.outcome)}
                  </strong>
                  <small>{cairoTime(n.createdAt)} Cairo</small>
                  {n.reason && <p dir="auto">{n.reason}</p>}
                </div>
                <button
                  className="reg-action"
                  onClick={async () => {
                    try {
                      await api('/me/registration-requests/notices/' + n.id + '/read', undefined, {})
                      await data.notices.refetch()
                    } catch (err) {
                      setError(message(err))
                    }
                  }}
                >
                  Mark as read
                </button>
              </div>
            ))}
        </div>
      )}
      {notice && (
        <div className="reg-message" role="status">
          <Icon name="check" />
          {notice}
        </div>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {p?.changeKind && (
        <div className="reg-dates">
          {p.changeKind === 'DROP' ? 'Drop requests' : 'Withdrawals'}{' '}
          <Deadline at={p.changeKind === 'DROP' ? p.dropUntil : p.withdrawUntil} />
        </div>
      )}
      <Heading title="My registrations">
        <Link className="route link" to="/schedule">
          View schedule <Icon name="arrow" />
        </Link>
      </Heading>
      <Result query={data.enrollments}>
        <div className="surface reg-history">
          {records.map((e) => (
            <Status
              key={e.id}
              entry={e}
              kind={p?.changeKind ?? null}
              done={() => refresh(userId, termId)}
            />
          ))}
          {!records.length && <Empty title="No registrations yet" icon="register" />}
        </div>
      </Result>
      <Heading title="Course eligibility" />
      <p className="reg-hint">
        Your faculty administrator reviews each request. Seats and credits are confirmed on approval.
      </p>
      <Result query={data.preview}>
        <div className="surface">
          {items.map((item, i) => (
            <details key={item.offeringId} open={i === 0}>
              <summary>
                <span>
                  <strong>
                    {item.course.code} · {item.course.titleEn}
                  </strong>
                  <span className="small">
                    Group {item.offeringCode} · Dr. {item.doctor.nameEn} · {item.course.credits} credits
                  </span>
                </span>
                <span className="row">
                  <span
                    className={
                      'tag ' +
                      (canRequest(item) || priority(item) === 3
                        ? 'green'
                        : priority(item) === 1
                          ? 'amber'
                          : 'neutral')
                    }
                  >
                    {description(item)}
                  </span>
                  <Icon name="down" />
                </span>
              </summary>
              <div className="reasons">
                <p>
                  {item.availableSeats} seats available in group {item.offeringCode}
                  {item.section
                    ? ' · Section ' +
                      item.section.sectionCode +
                      ' has ' +
                      item.section.availableSeats +
                      ' available'
                    : ''}
                </p>
                {!!item.missingPrerequisites.length && (
                  <p>Required first: {item.missingPrerequisites.join(', ')}</p>
                )}
                {item.reasons.map((r) => (
                  <p key={r.code}>{r.message}</p>
                ))}
                {canRequest(item) && (
                  <form className="reg-send" onSubmit={(e) => void submit(e, item)}>
                    {p?.window === 'LATE' && (
                      <label>
                        Reason for late registration
                        <textarea name="reason" maxLength={500} required rows={2} dir="auto" />
                      </label>
                    )}
                    <button type="submit" className="primary" disabled={!!busy}>
                      {busy === item.offeringId
                        ? 'Sending…'
                        : item.canWaitlist
                          ? 'Join waitlist'
                          : 'Request registration'}
                    </button>
                  </form>
                )}
              </div>
            </details>
          ))}
          {!items.length && <Empty title="No offerings available for this term" icon="register" />}
        </div>
      </Result>
    </div>
  )
}
