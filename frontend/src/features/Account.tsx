import { ActiveSessions } from './Security'
import { type Factor, verifyFactor, finishLogin } from '../app/session'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { accountRequest, login, message, restorationFailed, restore } from '../app/session'
import { Brand, Icon, Pair, roles, Subhead, ThemeButton } from '../shared/ui'
import { label } from '../shared/academic'
import type { AcceptedResponse, UserProfile } from '../shared/contracts'

export function Account() {
  const { pathname } = useLocation()
  const activating = pathname === '/activate'
  const signin = pathname === '/login'
  const [email, setEmail] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [factor, setFactor] = useState<Factor>()
  const [backup, setBackup] = useState<Awaited<ReturnType<typeof verifyFactor>>>()
  const [reset, setReset] = useState(false)
  const title = backup
    ? 'Save your recovery codes'
    : factor
      ? factor.setup
        ? 'Protect your account'
        : 'Two-step verification'
      : signin
        ? 'Sign in'
        : done
          ? 'Password saved'
          : confirm
            ? 'Set your password'
            : activating
              ? 'Activate account'
              : 'Reset password'
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = new FormData(e.currentTarget)
    const field = (key: string) => String(form.get(key) ?? '')
    const password = field('password')
    setError('')
    setBusy(true)
    try {
      const address = email.trim()
      if (signin) {
        if (factor) {
          const result = await verifyFactor(factor.challenge, field('factor').trim(), reset)
          if (reset) {
            setFactor(undefined)
            setReset(false)
            setInfo('Device removed. Sign in to set up a new authenticator.')
          } else if (result) setBackup(result)
        } else setFactor(await login({ email: address, password }))
        return
      }
      if (confirm) {
        if (password !== field('repeat')) {
          setError('The two passwords do not match.')
          return
        }
        await accountRequest(activating ? 'activation/confirm' : 'password/reset', {
          email: address,
          code: field('code'),
          password,
        })
        setDone(true)
      } else {
        const result = await accountRequest<AcceptedResponse>(
          activating ? 'activation/request' : 'password/forgot',
          { email: address, ...(activating ? { universityId: field('universityId').trim() } : {}) },
        )
        setConfirm(true)
        setInfo(result.message)
      }
    } catch (reason) {
      setError(message(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="auth-page">
      <section className="surface signin">
        <div className="spread">
          <Brand />
          <ThemeButton />
        </div>
        <h1>{title}</h1>
        <p className="small">Helwan National University</p>
        {signin && restorationFailed() && (
          <div role="alert" className="notice">
            Could not restore your session.{' '}
            <button className="link" onClick={() => void restore()}>
              Try again
            </button>
          </div>
        )}
        {signin && info && (
          <p className="notice" role="status">
            {info}
          </p>
        )}
        {backup ? (
          <div className="factor-card">
            <p>
              Save these eight single-use codes somewhere private. Each can replace your authenticator
              once. You won’t see them again.
            </p>
            <div className="recovery-grid">
              {backup.recoveryCodes?.map((c) => (
                <code key={c}>{c}</code>
              ))}
            </div>
            <button type="button" className="primary" onClick={() => finishLogin(backup)}>
              I saved my codes
            </button>
          </div>
        ) : factor ? (
          <form onSubmit={submit} key={factor.challenge} className="factor-card">
            {factor.setup ? (
              <>
                <p>
                  Scan this QR code with your authenticator app. Enter its six-digit code within five
                  minutes.
                </p>
                <img alt="Authenticator setup QR code" width={204} height={204} src={factor.setup.qr} />
                <details>
                  <summary>Use a setup key instead</summary>
                  <code data-testid="setup-key">{factor.setup.secret}</code>
                </details>
              </>
            ) : (
              <>
                <p>
                  {reset
                    ? 'Enter one unused recovery code to remove this device and sign out everywhere. Sign in again to pair a new device.'
                    : 'Enter your six-digit authenticator code or one unused recovery code.'}
                </p>
                <button
                  className="link"
                  type="button"
                  onClick={() => {
                    setReset(!reset)
                    setError('')
                  }}
                >
                  {reset ? 'Use normal verification' : 'Replace lost authenticator'}
                </button>
              </>
            )}
            <label>
              {reset ? 'Recovery code' : 'Security code'}
              <input
                name="factor"
                autoComplete="one-time-code"
                inputMode={factor.setup ? 'numeric' : 'text'}
                required
                minLength={6}
                maxLength={24}
              />
            </label>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            <button className="primary" type="submit" disabled={busy}>
              {busy ? 'Verifying…' : reset ? 'Remove device' : 'Verify'}
            </button>
            <button
              className="link"
              type="button"
              onClick={() => {
                setFactor(undefined)
                setReset(false)
                setError('')
              }}
            >
              Back to sign in
            </button>
          </form>
        ) : done ? (
          <p className="notice" role="status">
            You can now sign in with your new password.
          </p>
        ) : (
          <form onSubmit={submit} key={String(confirm)}>
            {confirm && (
              <p className="notice" role="status">
                {info} Codes expire in 10 minutes.
              </p>
            )}
            <label>
              University email
              <input
                type="email"
                required
                name="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                readOnly={confirm}
                autoComplete="username"
                placeholder="Enter your university email"
                maxLength={254}
              />
            </label>
            {activating && !confirm && (
              <label>
                University ID
                <input required name="universityId" maxLength={64} />
              </label>
            )}
            {confirm && (
              <label>
                Verification code
                <input
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  pattern="[0-9]{8}"
                  maxLength={8}
                  placeholder="8 digits"
                />
              </label>
            )}
            {(signin || confirm) && (
              <label>
                {signin ? 'Password' : 'New password'}
                <input
                  type="password"
                  name="password"
                  required
                  autoComplete={signin ? 'current-password' : 'new-password'}
                  minLength={signin ? 1 : 12}
                  maxLength={signin ? 256 : 128}
                  placeholder={signin ? 'Enter your password' : 'At least 12 characters'}
                />
              </label>
            )}
            {confirm && (
              <label>
                Confirm password
                <input
                  type="password"
                  name="repeat"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  maxLength={128}
                />
              </label>
            )}
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            <button type="submit" className="primary" disabled={busy}>
              {busy
                ? 'Please wait…'
                : signin
                  ? 'Sign in'
                  : confirm
                    ? 'Save password'
                    : 'Send verification code'}
              <Icon name="arrow" />
            </button>
            {activating && !confirm && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  if (!email.trim()) return setError('Enter your university email first.')
                  setInfo('Use the invitation sent to your university email.')
                  setError('')
                  setConfirm(true)
                }}
              >
                I already have an invitation code
              </button>
            )}
            {confirm && (
              <button
                className="link"
                type="button"
                onClick={() => {
                  setConfirm(false)
                  setError('')
                }}
              >
                Request another code
              </button>
            )}
          </form>
        )}
        {!backup && !factor && (
          <div className="spread wrap auth-links">
            {signin ? (
              <>
                <Link to="/activate">Activate account</Link>
                <Link to="/forgot-password">Forgot password?</Link>
              </>
            ) : (
              <Link to="/login">Back to sign in</Link>
            )}
          </div>
        )}
      </section>
    </main>
  )
}
export function Profile({ user, logout }: { user: UserProfile; logout: () => void }) {
  const student = user.student
  return (
    <>
      <Subhead
        title="My profile"
        back={student || user.role.endsWith('_ADMIN') ? '/home' : '/courses'}
        backLabel={student || user.role.endsWith('_ADMIN') ? 'Overview' : 'My courses'}
        note={roles[user.role] + ' account'}
      />
      <div className="surface">
        <Pair name="Full name">{user.nameEn}</Pair>
        {user.nameAr && (
          <Pair name="Name in Arabic">
            <bdi>{user.nameAr}</bdi>
          </Pair>
        )}
        {(student || user.employeeNo) && (
          <Pair name="University ID">{student?.studentNo ?? user.employeeNo}</Pair>
        )}
        <Pair name="University email">{user.email}</Pair>
        {student && (
          <>
            <Pair name="Faculty">{student.currentProgram.faculty.name}</Pair>
            <Pair name="Program">{student.currentProgram.name}</Pair>
          </>
        )}
        <Pair name="Status">{label(student?.status ?? user.state)}</Pair>
      </div>
      <ActiveSessions />
      <div className="later">
        <button className="link" onClick={logout}>
          <Icon name="logout" />
          Sign out
        </button>
      </div>
    </>
  )
}
