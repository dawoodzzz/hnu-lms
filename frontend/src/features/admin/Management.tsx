import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, patch } from '../../app/session'
import type { AccountDetails, ApiData, DirectoryUser, Role, UserProfile } from '../../shared/contracts'
import { Empty, Icon, Result, roles } from '../../shared/ui'
import { label } from '../../shared/academic'
import {
  AdminDialog,
  adminError,
  adminKey,
  FacultyFields,
  facultyOf,
  field,
  fullDate,
  IdentityFields,
  numberOf,
  Person,
  post,
  programOf,
  roleText,
  StaffButton,
  State,
  Title,
  unit,
  useAdmin,
  useRead,
} from './shared'
import type { Panel } from './shared'
import { RecordEditor, type RecordEntry } from './RecordEditor'

const pageSize = 10
export function Directory() {
  const { user, faculties, root, programs, open } = useAdmin()
  const [params, change] = useSearchParams()
  const [q, search] = useState(params.get('q') ?? '')
  const [term, filter] = useState(q)
  const [page, go] = useState(0)
  const id = root ? (params.get('facultyId') ?? '') : (user.facultyId ?? '')
  const f = faculties.find((v) => v.id === id)
  const options = programs.filter((p) => !id || p.facultyId === id)
  const role = params.get('role') ?? '',
    state = params.get('state') ?? '',
    programId = params.get('programId') ?? ''
  useEffect(() => {
    const timer = setTimeout(() => {
      filter(q.trim())
      go(0)
    }, 250)
    return () => clearTimeout(timer)
  }, [q])
  function set(key: string, val: string) {
    const next = new URLSearchParams(params)
    if (key === 'facultyId') next.delete('programId')
    if (val) next.set(key, val)
    else next.delete(key)
    if (q.trim()) next.set('q', q.trim())
    else next.delete('q')
    change(next, { replace: true })
    go(0)
  }
  const query = new URLSearchParams({ limit: String(pageSize), offset: String(pageSize * page) })
  for (const [k, v] of Object.entries({ role, state, facultyId: id, programId, q: term }))
    if (v) query.set(k, v)
  const url = '/admin/users?' + query.toString()
  const result = useQuery({
    queryKey: [...adminKey(user.id), url],
    queryFn: ({ signal }) => api<ApiData<DirectoryUser[]> & { total: number }>(url, signal),
  })
  const rows = result.data?.data ?? [],
    total = result.data?.total ?? 0
  return (
    <>
      <Title title="Accounts" sub={root ? 'University directory' : 'Faculty of ' + faculties[0]?.name}>
        <StaffButton />
        <Link className="route primary" to="/admissions">
          <Icon name="admit" />
          Admit student
        </Link>
      </Title>
      <div className="surface a-panel">
        <div className="a-filter">
          <label className="a-search">
            <Icon name="search" />
            <input
              type="search"
              aria-label="Search accounts"
              placeholder="Name, email or ID"
              value={q}
              maxLength={254}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {root && (
            <select
              aria-label="Filter by faculty"
              value={id}
              onChange={(e) => set('facultyId', e.target.value)}
            >
              <option value="">All faculties</option>
              {faculties.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Filter by program"
            value={programId}
            onChange={(e) => set('programId', e.target.value)}
          >
            <option value="">All {unit(f).toLowerCase()}s</option>
            {options.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <select aria-label="Filter by role" value={role} onChange={(e) => set('role', e.target.value)}>
            <option value="">All roles</option>
            <option value="TEACHING">Teaching staff</option>
            {(Object.keys(roles) as Role[])
              .filter((key) => root || key !== 'SUPER_ADMIN')
              .map((key) => (
                <option key={key} value={key}>
                  {roles[key]}
                </option>
              ))}
          </select>
          <select
            aria-label="Filter by status"
            value={state}
            onChange={(e) => set('state', e.target.value)}
          >
            <option value="">All statuses</option>
            {['ACTIVE', 'INVITED', 'DISABLED'].map((key) => (
              <option key={key} value={key}>
                {label(key)}
              </option>
            ))}
          </select>
          <button
            className="link"
            onClick={() => {
              change({}, { replace: true })
              search('')
              filter('')
              go(0)
            }}
          >
            Reset
          </button>
          <button
            className="a-square"
            aria-label="Refresh accounts"
            disabled={result.isFetching}
            onClick={() => void result.refetch()}
          >
            <Icon name="refresh" />
          </button>
        </div>
        <Result query={result}>
          {!rows.length ? (
            <Empty icon="people" title="No matching accounts">
              Try another name or clear the filters.
            </Empty>
          ) : (
            <div className="a-table-wrap">
              <table className="a-table a-accounts">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Role &amp; ID</th>
                    <th>Faculty / program</th>
                    <th>Status</th>
                    <th aria-label="Details" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <Person user={u} />
                      </td>
                      <td>
                        {roleText(u)}
                        <small>{numberOf(u)}</small>
                      </td>
                      <td>
                        {faculties.find((f) => f.id === facultyOf(u))?.name ?? 'University-wide'}
                        <small>{programs.find((p) => p.id === programOf(u))?.name}</small>
                      </td>
                      <td>
                        <State value={u.state} />
                      </td>
                      <td>
                        <button
                          className="a-square"
                          aria-label={'View ' + u.nameEn}
                          onClick={() => open({ kind: 'user', id: u.id })}
                        >
                          <Icon name="right" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="spread a-pager">
            <small>
              {total ? page * pageSize + 1 : 0}–{page * pageSize + rows.length} of {total} accounts
            </small>
            <div className="row">
              <button
                className="a-square"
                disabled={!page}
                aria-label="Previous page"
                onClick={() => go(page - 1)}
              >
                <Icon name="left" />
              </button>
              {page + 1} / {Math.max(1, Math.ceil(total / pageSize))}
              <button
                className="a-square"
                disabled={(page + 1) * pageSize >= total}
                aria-label="Next page"
                onClick={() => go(page + 1)}
              >
                <Icon name="right" />
              </button>
            </div>
          </div>
        </Result>
      </div>
    </>
  )
}
export function Structure() {
  const { root, faculties, open } = useAdmin()
  const [editing, edit] = useState<RecordEntry | null>(null)
  const [q, set] = useState('')
  const [copied, copy] = useState('')
  const matches = (v: string) => v.toLowerCase().includes(q.toLowerCase().trim())
  const filtered = faculties
    .map((f) =>
      matches(f.code + ' ' + f.name)
        ? f
        : { ...f, programs: f.programs.filter((p) => matches(p.code + ' ' + p.name)) },
    )
    .filter((f) => f.programs.length || matches(f.code + ' ' + f.name))
  return (
    <>
      <Title
        title={root ? 'Faculties' : 'Faculty of ' + faculties[0]?.name}
        sub={
          root
            ? 'Programs and departments across the university'
            : 'Academic structure and credit requirements'
        }
      >
        {root && (
          <button className="primary" onClick={() => open({ kind: 'faculty' })}>
            <Icon name="plus" />
            Add faculty
          </button>
        )}
      </Title>
      <label className="a-search a-find">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Search by name or code"
          aria-label="Search faculties and programs"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      {editing && <RecordEditor entry={editing} close={() => edit(null)} />}
      {!filtered.length && <Empty icon="campus" title="No matching academic units" />}
      {filtered.map((f) => (
        <section className="surface a-panel a-faculty" key={f.id}>
          <div className="spread wrap">
            <div className="row">
              <span className="a-code">{f.code}</span>
              <div>
                <h2>{f.name}</h2>
                <small>
                  {unit(f)}s · {f.active ? 'Active' : 'Inactive'}
                </small>
              </div>
            </div>
            <div className="row wrap">
              {root && (
                <button className="a-outline" onClick={() => edit(f)}>
                  Edit faculty
                </button>
              )}
              <Link to={'/directory?facultyId=' + f.id} className="route link">
                Accounts
                <Icon name="arrow" />
              </Link>
              {f.active && (
                <button className="a-outline" onClick={() => open({ kind: 'program', facultyId: f.id })}>
                  <Icon name="plus" />
                  Add {unit(f).toLowerCase()}
                </button>
              )}
            </div>
          </div>
          {f.programs.length ? (
            <div className="a-table-wrap">
              <table className="a-table a-programs">
                <thead>
                  <tr>
                    <th>{unit(f)}</th>
                    <th>Graduation credits</th>
                    <th>Elective credits</th>
                    <th>Students</th>
                    <th>Import ID</th>
                  </tr>
                </thead>
                <tbody>
                  {f.programs.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <b>
                          {p.code} · {p.name}
                        </b>
                        {!p.active && <small>Inactive</small>}
                        <div>
                          <button className="link" onClick={() => edit(p)}>
                            Edit {unit(f).toLowerCase()}
                          </button>
                        </div>
                      </td>
                      <td>{p.graduationCredits}</td>
                      <td>{p.electiveCredits}</td>
                      <td>
                        <Link
                          className="route link"
                          to={'/directory?role=STUDENT&facultyId=' + f.id + '&programId=' + p.id}
                        >
                          {p.studentCount}
                          <Icon name="arrow" />
                        </Link>
                      </td>
                      <td>
                        <button
                          className="link"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(p.id)
                              copy(p.id)
                            } catch {
                              copy('show-' + p.id)
                            }
                          }}
                        >
                          <Icon name={copied === p.id ? 'check' : 'copy'} />
                          {copied === p.id ? 'Copied' : 'Copy ID'}
                        </button>
                        {copied === 'show-' + p.id && <small>{p.id}</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon="campus" title={'No ' + unit(f).toLowerCase() + 's yet'} />
          )}
        </section>
      ))}
    </>
  )
}
export function AdminPanel({ panel, close }: { panel: Panel; close: () => void }) {
  const { faculties, root, complete } = useAdmin()
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  const kind = panel.kind
  const [staffRole, selectRole] = useState('')
  if (panel.kind === 'user') return <Details id={panel.id} close={close} />
  if (kind === 'faculty' && !root) return null
  const faculty = faculties.find((f) => f.id === panel.facultyId)
  const title =
    kind === 'staff'
      ? 'Invite staff'
      : kind === 'faculty'
        ? 'Add faculty'
        : 'Add ' + unit(faculty).toLowerCase()
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const d = new FormData(e.currentTarget)
    const get = (key: string) => field(d, key)
    wait(true)
    fail('')
    try {
      if (kind === 'staff') {
        const staff = await post<UserProfile>('staff', {
          nameEn: get('nameEn'),
          nameAr: get('nameAr'),
          email: get('email'),
          employeeNo: get('employeeNo'),
          facultyId: get('facultyId'),
          programId: get('programId') || undefined,
          role: get('role'),
        })
        await complete(
          staff.nameEn +
            ' was added. They can activate their account with ' +
            staff.email +
            ' and employee ID ' +
            staff.employeeNo +
            '.',
        )
      } else {
        const input = { code: get('code'), name: get('name') }
        if (kind === 'faculty') {
          await post('faculties', { ...input, unitLabel: get('unitLabel') })
        } else {
          const graduationCredits = Number(get('graduationCredits')),
            electiveCredits = Number(get('electiveCredits'))
          if (electiveCredits > graduationCredits) {
            fail('Elective credits cannot exceed graduation credits.')
            return
          }
          await post('programs', {
            ...input,
            facultyId: get('facultyId'),
            graduationCredits,
            electiveCredits,
          })
        }
        await complete(input.name + ' was added successfully.')
      }
    } catch (e) {
      fail(adminError(e))
    } finally {
      wait(false)
    }
  }
  return (
    <AdminDialog title={title} close={close} busy={busy}>
      <form onSubmit={submit}>
        <fieldset className="a-fields" disabled={busy}>
          {kind === 'staff' ? (
            <>
              <IdentityFields />
              <label>
                Employee ID
                <input name="employeeNo" required maxLength={64} />
              </label>
              <label>
                Role
                <select
                  name="role"
                  required
                  value={staffRole}
                  onChange={(e) => selectRole(e.target.value)}
                >
                  <option value="">Choose a role</option>
                  <option value="DOCTOR">Doctor</option>
                  <option value="TA">Teaching assistant</option>
                  {root && <option value="FACULTY_ADMIN">Faculty administrator</option>}
                </select>
              </label>
              <FacultyFields program={staffRole === 'FACULTY_ADMIN' ? 'none' : 'optional'} />
              <p className="a-hint wide">
                The account starts as invited. The staff member requests an activation code with their
                university email and employee ID.
              </p>
            </>
          ) : (
            <>
              {kind === 'program' && <input name="facultyId" type="hidden" value={faculty?.id} />}
              {faculty && (
                <p className="a-hint wide">
                  Faculty of {faculty.name} · {faculty.code}
                </p>
              )}
              <label>
                Name
                <input name="name" required maxLength={140} />
              </label>
              <label>
                Code
                <input
                  name="code"
                  inputMode="numeric"
                  placeholder="01–99"
                  required
                  maxLength={2}
                  pattern="0[1-9]|[1-9][0-9]"
                  title="Use two digits from 01 to 99"
                />
              </label>
              {kind === 'faculty' ? (
                <label className="wide">
                  Academic unit
                  <select name="unitLabel">
                    <option value="PROGRAM">Program</option>
                    <option value="DEPARTMENT">Department</option>
                  </select>
                </label>
              ) : (
                <>
                  <label>
                    Graduation credits
                    <input
                      name="graduationCredits"
                      required
                      type="number"
                      min="0.01"
                      max="9999"
                      step="0.01"
                    />
                  </label>
                  <label>
                    Elective credits
                    <input
                      name="electiveCredits"
                      required
                      type="number"
                      defaultValue={0}
                      min="0"
                      max="9999"
                      step="0.01"
                    />
                  </label>
                </>
              )}
            </>
          )}
        </fieldset>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="a-actions">
          <button type="button" className="a-outline" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : title}
          </button>
        </div>
      </form>
    </AdminDialog>
  )
}
function Details({ id, close }: { id: string; close: () => void }) {
  const [editing, edit] = useState(false)
  const { user, faculties, programs, complete } = useAdmin()
  const result = useRead<AccountDetails>(user.id, '/admin/users/' + id)
  const target = result.data
  const [confirm, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const action =
    target?.nextState === 'DISABLED'
      ? 'Disable account'
      : target?.nextState === 'INVITED'
        ? 'Restore invitation'
        : 'Reactivate account'
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !target?.nextState) return
    const reason = field(new FormData(e.currentTarget), 'reason')
    if (!reason) return fail('Enter a reason for this change.')
    wait(true)
    fail('')
    try {
      const updated = await patch<ApiData<UserProfile>>('/admin/users/' + id + '/state', {
        state: target.nextState,
        reason,
      })
      await complete(updated.data.nameEn + ' · ' + label(updated.data.state) + '.')
    } catch (e) {
      fail(adminError(e))
    } finally {
      wait(false)
    }
  }
  const f = faculties.find((f) => target && f.id === facultyOf(target))
  if (editing && target) return <RecordEditor entry={target} close={() => edit(false)} />
  return (
    <AdminDialog title="Account details" busy={busy} close={close}>
      <Result query={result}>
        {target && (
          <>
            <div className="spread a-ident">
              <div>
                <h3>{target.nameEn}</h3>
                <div lang="ar" dir="auto">
                  {target.nameAr}
                </div>
              </div>
              <State value={target.state} />
            </div>
            <dl className="a-details">
              {[
                ['University email', target.email],
                ['Role', roleText(target)],
                [
                  target.student ? 'Student number' : 'Employee ID',
                  target.employeeNo ?? target.student?.studentNo,
                ],
                ['Faculty', f?.name ?? 'University-wide'],
                [unit(f), programs.find((p) => p.id === programOf(target))?.name],
                ['Academic status', target.student && label(target.student.status)],
                ['Created', fullDate(target.createdAt)],
              ].map(([key, val]) =>
                val ? (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{val}</dd>
                  </div>
                ) : null,
              )}
            </dl>
            {target.nextState && !confirm && (
              <div className="a-actions">
                <button className="a-outline" onClick={() => edit(true)}>
                  Edit profile
                </button>
                <button
                  className={'a-outline ' + (target.nextState === 'DISABLED' ? 'danger' : '')}
                  onClick={() => show(true)}
                >
                  <Icon name="shield" />
                  {action}
                </button>
              </div>
            )}
            {target.nextState && confirm && (
              <form onSubmit={submit}>
                <p className="a-hint">
                  {target.nextState === 'DISABLED'
                    ? 'This signs the user out on every device and blocks sign-in. Academic records are kept.'
                    : target.nextState === 'INVITED'
                      ? 'This allows the user to complete activation.'
                      : 'This allows the user to sign in again.'}
                </p>
                <label>
                  Reason for change
                  <textarea required rows={3} maxLength={250} name="reason" disabled={busy} />
                </label>
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <div className="a-actions">
                  <button
                    type="button"
                    className="a-outline"
                    disabled={busy}
                    onClick={() => show(false)}
                  >
                    Cancel
                  </button>
                  <button
                    disabled={busy}
                    className={'primary ' + (target.nextState === 'DISABLED' ? 'danger' : '')}
                  >
                    {busy ? 'Saving…' : 'Confirm change'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </Result>
    </AdminDialog>
  )
}
