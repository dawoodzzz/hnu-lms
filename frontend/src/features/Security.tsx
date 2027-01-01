import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, changePassword, endSession, endOtherSessions, message } from '../app/session'
import { roles, Subhead } from '../shared/ui'
import type { UserProfile, Role } from '../shared/contracts'
import '../styles/security.css'

type Session = {
  id: string
  current: boolean
  createdAt: string
  expiresAt: string
  mfaVerified: boolean
}
type EventRow = {
  id: string
  createdAt: string
  actor: { nameEn: string; role: Role } | null
  action: string
  entityType: string
}
type Status = {
  pending: number
  service: null | {
    scanner: boolean | null
    storage: { free: number; total: number } | null
    backupAt: string | null
    dbMs: number | null
    faults: string[]
    deployment?: {
      environment: string
      version: string
      smtp: boolean | null
      webExpiry: string | null
      dbExpiry: string | null
      gradingOffline: boolean
    }
  }
}
const when = (value: string) =>
  new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const readable = (value: string) => value.replaceAll('_', ' ')
export function ActiveSessions() {
  const [error, setError] = useState('')
  const sessions = useQuery({
    queryKey: ['my-sessions'],
    queryFn: ({ signal }) => api<{ data: Session[] }>('/auth/sessions', signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [notice, setNotice] = useState('')
  async function remove(id?: string) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (id) await endSession(id)
      else await endOtherSessions()
      setNotice(id ? 'Session ended.' : 'Other sessions ended. You are still signed in here.')
      setConfirm(false)
      await sessions.refetch()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="surface security-panel">
      <div className="security-tools">
        <h3>Active sessions</h3>
        <button
          type="button"
          className="link"
          disabled={busy || sessions.isFetching}
          onClick={() => void sessions.refetch()}
        >
          Refresh sessions
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {sessions.isPending && <p role="status">Loading sessions…</p>}
      {(error || sessions.error) && (
        <p role="alert" className="form-error">
          {error || message(sessions.error)}
        </p>
      )}
      {sessions.data?.data.map((s) => (
        <div className="security-row" key={s.id}>
          <div>
            <strong>{s.current ? 'This session' : 'Signed in ' + when(s.createdAt)}</strong>
            <small>
              Expires {when(s.expiresAt)}
              {s.mfaVerified ? ' · Two-step verification' : ''}
            </small>
          </div>
          {!s.current && (
            <button className="link" disabled={busy} onClick={() => void remove(s.id)}>
              End session
            </button>
          )}
        </div>
      ))}
      {sessions.data?.data.some((s) => !s.current) && (
        <div className="security-row">
          {confirm ? (
            <>
              <p>Sign out all other devices? Unsaved changes on those devices may be lost.</p>
              <button type="button" className="link" disabled={busy} onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void remove()}>
                Confirm sign out
              </button>
            </>
          ) : (
            <button type="button" className="link" disabled={busy} onClick={() => setConfirm(true)}>
              Sign out other devices
            </button>
          )}
        </div>
      )}
      <details className="change-password">
        <summary>Change password</summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (busy) return
            const form = new FormData(e.currentTarget)
            const password = String(form.get('new'))
            if (password !== form.get('repeat')) return setError('The two new passwords do not match.')
            setBusy(true)
            setError('')
            try {
              await changePassword(String(form.get('old')), password)
            } catch (e) {
              setError(message(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          <label>
            Current password
            <input name="old" type="password" required autoComplete="current-password" />
          </label>
          <label>
            New password
            <input
              name="new"
              type="password"
              required
              minLength={12}
              maxLength={128}
              placeholder="At least 12 characters"
              autoComplete="new-password"
            />
          </label>
          <label>
            Repeat new password
            <input
              name="repeat"
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
            />
          </label>
          <button className="primary" disabled={busy}>
            Save and sign out everywhere
          </button>
        </form>
      </details>
    </section>
  )
}
export function Security({ user }: { user: UserProfile }) {
  const [page, setPage] = useState(0)
  const [action, filter] = useState('')
  const status = useQuery({
    queryKey: ['security', user.id],
    queryFn: ({ signal }) => api<{ data: Status }>('/security', signal),
    refetchInterval: 60000,
  })
  const audit = useQuery({
    queryKey: ['audit', user.id, page, action],
    queryFn: ({ signal }) =>
      api<{ data: EventRow[]; total: number }>(
        '/security/audit?limit=12&offset=' + page * 12 + (action ? '&action=' + action : ''),
        signal,
      ),
  })
  const service = status.data?.data.service
  const runtime = service?.deployment
  const error = status.error || audit.error
  return (
    <>
      <Subhead
        title="Security"
        note={
          user.role === 'SUPER_ADMIN'
            ? 'University activity and service health'
            : 'Activity in your faculty'
        }
      />
      <section className="surface security-panel">
        <div className="security-tools">
          <h3>{service ? 'Service health' : 'Registration review'}</h3>
          <button
            className="link"
            onClick={() => {
              void status.refetch()
              void audit.refetch()
            }}
          >
            Refresh
          </button>
        </div>
        {status.isPending && <p role="status">Checking services…</p>}
        {error && (
          <p className="form-error" role="alert">
            {message(error)}
          </p>
        )}
        {runtime && user.role === 'SUPER_ADMIN' && (
          <div className="deployment-summary" aria-label="Deployment details" role="group">
            <div><span>Environment</span><strong>{runtime.environment}</strong></div>
            <div><span>Release</span><strong title={runtime.version}>{runtime.version.slice(0, 14)}</strong></div>
            <div><span>Mail connection</span><strong>{runtime.smtp === null ? 'Not checked' : runtime.smtp ? 'Connected' : 'Unavailable'}</strong></div>
            <div><span>AI grading</span><strong>{runtime.gradingOffline ? 'Offline' : 'Enabled'}</strong></div>
            <div><span>Web server TLS expires</span><strong>{runtime.webExpiry ? when(runtime.webExpiry) : 'Not reported'}</strong></div>
            <div><span>Database TLS expires</span><strong>{runtime.dbExpiry ? when(runtime.dbExpiry) : 'Not reported'}</strong></div>
          </div>
        )}
        {service && service.faults.length > 0 && (
          <p className="notice" role="alert">
            Needs attention · {service.faults.join(', ')}
          </p>
        )}
        {status.data && (
          <div className="health-grid">
            <div>
              Pending requests<strong>{status.data.data.pending}</strong>
            </div>
            {service && (
              <>
                <div>
                  File scanner
                  <strong>
                    {service.scanner === null
                      ? 'Local only'
                      : service.scanner
                        ? 'Online'
                        : 'Unavailable'}
                  </strong>
                </div>
                <div>
                  Database response
                  <strong>{service.dbMs === null ? 'Unavailable' : service.dbMs + ' ms'}</strong>
                </div>
                <div>
                  Storage free
                  <strong>
                    {service.storage
                      ? (service.storage.free / 1073741824).toFixed(1) + ' GB'
                      : 'Unavailable'}
                  </strong>
                </div>
                <div>
                  Latest backup<strong>{service.backupAt ? when(service.backupAt) : 'No report'}</strong>
                </div>
              </>
            )}
          </div>
        )}
      </section>
      <section className="surface security-panel">
        <div className="security-tools">
          <h3>Activity log</h3>
          <select
            aria-label="Activity type"
            value={action}
            onChange={(e) => {
              filter(e.target.value)
              setPage(0)
            }}
          >
            {Object.entries({
              '': 'All activities',
              login: 'Sign-ins',
              mfa: 'Two-step verification',
              password: 'Passwords',
              account: 'Accounts',
              registration: 'Registration',
              material: 'Materials',
              attachment: 'Attachments',
              session: 'Sessions',
            }).map(([value, text]) => (
              <option value={value} key={value}>
                {text}
              </option>
            ))}
          </select>
        </div>
        {audit.isFetching && <p role="status">Updating activity…</p>}
        {audit.data?.data.length === 0 && <p>No matching activity.</p>}
        {audit.data?.data.map((e) => (
          <div className="security-row" key={e.id}>
            <div>
              <strong>{readable(e.action)}</strong>
              <small>
                {e.actor ? e.actor.nameEn + ' · ' + roles[e.actor.role] : 'System'} ·{' '}
                {readable(e.entityType)}
              </small>
            </div>
            <time dateTime={e.createdAt}>{when(e.createdAt)}</time>
          </div>
        ))}
        {audit.data && audit.data.total > 12 && (
          <div className="security-tools pager">
            <button className="link" disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span>
              Page {page + 1} of {Math.ceil(audit.data.total / 12)}
            </span>
            <button
              className="link"
              disabled={(page + 1) * 12 >= audit.data.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </>
  )
}
