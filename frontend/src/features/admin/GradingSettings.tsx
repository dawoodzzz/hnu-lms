import { useState, type FormEvent } from 'react'
import { post, useAdmin, useRead, adminError } from './shared'
import { Icon } from '../../shared/ui'

type Status = { configured: boolean; model: string; offline?: boolean }
export function GradingSettings() {
  const { user } = useAdmin()
  const query = useRead<Status>(user.id, '/admin/grading')
  const [busy, setBusy] = useState<'test' | 'replace' | null>(null)
  const [editing, edit] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const status = query.data
  async function run(action: 'replace' | 'test', form?: HTMLFormElement) {
    if (busy) return
    setBusy(action)
    setNotice('')
    setError('')
    try {
      const key = form && String(new FormData(form).get('credential') ?? '').trim()
      form?.reset()
      await post<Status>('grading', key === undefined ? { action } : { action, key })
      edit(false)
      setNotice(
        action === 'test'
          ? 'Gemini answered the connection test.'
          : 'Connection verified. University key saved.',
      )
      await query.refetch()
    } catch (e) {
      setError(adminError(e))
    } finally {
      setBusy(null)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void run('replace', e.currentTarget)
  }
  if (status?.offline)
    return (
      <section className="surface a-panel a-grading" aria-label="AI grading connection">
        <h2>AI grading is offline</h2>
        <p>
          Cloud requests and queued grading are paused in this environment. Manual marking is available.
        </p>
      </section>
    )
  return (
    <section className="surface a-panel a-grading" aria-label="AI grading connection">
      <div className="spread wrap">
        <div>
          <h2>AI grading</h2>
          <p>Google Gemini · One connection for all doctors</p>
        </div>
        <strong className={status?.configured ? 'a-on' : ''}>
          {status?.configured
            ? '••••••••  Key saved'
            : status
              ? 'No key saved'
              : query.isError
                ? 'Unavailable'
                : 'Checking…'}
        </strong>
      </div>
      {status && (
        <p>{status.model} · The connection test uses a fictional example. No student files are sent.</p>
      )}
      {query.isError && <p role="alert">{adminError(query.error)}</p>}
      <div className="a-grade-actions">
        {query.isError && (
          <button type="button" onClick={() => void query.refetch()}>
            Refresh
          </button>
        )}
        {status?.configured && (
          <button type="button" className="primary" disabled={!!busy} onClick={() => void run('test')}>
            <Icon name="check" /> {busy === 'test' ? 'Testing…' : 'Test connection'}
          </button>
        )}
        {status && !editing && (
          <button
            type="button"
            className={status.configured ? 'link' : 'primary'}
            disabled={!!busy}
            onClick={() => {
              edit(true)
              setError('')
              setNotice('')
            }}
          >
            {status.configured ? 'Replace key' : 'Add university key'}
          </button>
        )}
      </div>
      {editing && (
        <form onSubmit={submit}>
          <label>
            Gemini API key
            <input
              name="credential"
              type="password"
              minLength={24}
              maxLength={256}
              autoComplete="new-password"
              required
              disabled={!!busy}
            />
          </label>
          <p>A new key replaces the current one only after a successful test.</p>
          <div className="a-grade-actions">
            <button className="primary" disabled={!!busy}>
              {busy === 'replace' ? 'Verifying…' : 'Test & save'}
            </button>
            <button
              type="button"
              className="link"
              disabled={!!busy}
              onClick={() => {
                edit(false)
                setError('')
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {notice && (
        <p className="a-on" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
