import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError, message } from '../../app/session'
import type {
  AdminFaculty,
  AdminOverview,
  AdminProgram,
  ApiData,
  UserProfile,
} from '../../shared/contracts'
import { Icon, roles } from '../../shared/ui'
import { label } from '../../shared/academic'

export const isAdmin = (u: UserProfile) => u.role === 'SUPER_ADMIN' || u.role === 'FACULTY_ADMIN'
export const fullDate = (s: string) =>
  new Date(s).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Cairo',
  })
export const unit = (f?: AdminFaculty) => (f?.unitLabel === 'DEPARTMENT' ? 'Department' : 'Program')
export const numberOf = (u: UserProfile) => u.student?.studentNo ?? u.employeeNo ?? 'University'
export const facultyOf = (u: UserProfile) => u.student?.currentProgram.facultyId ?? u.facultyId
export const programOf = (u: UserProfile) => u.student?.currentProgramId ?? u.programId
export type Panel =
  { kind: 'staff' | 'faculty' | 'program'; facultyId?: string } | { kind: 'user'; id: string }
export const adminKey = (id: string) => ['admin', id]
export function useRead<T>(userId: string, path: string) {
  return useQuery({
    queryKey: [...adminKey(userId), path],
    queryFn: async ({ signal }) => (await api<ApiData<T>>(path, signal)).data,
  })
}
export const AdminContext = createContext<{
  user: UserProfile
  root: boolean
  faculties: AdminFaculty[]
  programs: AdminProgram[]
  overview: AdminOverview
  open: (panel: Panel) => void
  complete: (notice?: string) => Promise<void>
} | null>(null)
export function useAdmin() {
  const value = useContext(AdminContext)
  if (!value) throw new Error('Missing administration workspace')
  return value
}
export function adminError(e: unknown) {
  if (e instanceof ApiError) {
    if (e.status === 409 && e.message.startsWith('Conflicting record'))
      return 'A code, name, email or ID is already in use. Check the details and try again.'
    if (e.status === 404)
      return 'This record is unavailable in your faculty. Refresh and check your selection.'
    if (e.status === 413) return 'File too large. Use a smaller workbook with up to 200 students.'
  }
  return message(e)
}
export async function post<T>(path: string, body: unknown) {
  return (await api<ApiData<T>>('/admin/' + path, undefined, body)).data
}
export const field = (data: FormData, key: string) => String(data.get(key) ?? '').trim()
export function Person({ user }: { user: UserProfile }) {
  const { open } = useAdmin()
  return (
    <button className="a-person" onClick={() => open({ kind: 'user', id: user.id })}>
      <span className={'a-initials ' + user.role}>
        {user.nameEn
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((v) => v[0])
          .join('')
          .toUpperCase()}
      </span>
      <span>
        <b>{user.nameEn}</b>
        <small>{user.email}</small>
      </span>
    </button>
  )
}
export function State({ value }: { value: string }) {
  return <span className={'a-state ' + value}>{label(value)}</span>
}
export function Title({ title, sub, children }: { title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="a-title">
      <div className="subhead">
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <div className="row wrap">{children}</div>
    </div>
  )
}
export function StaffButton() {
  const { open } = useAdmin()
  return (
    <button className="a-outline" onClick={() => open({ kind: 'staff' })}>
      <Icon name="plus" />
      Invite staff
    </button>
  )
}
export function AdminDialog({
  title,
  close,
  busy,
  children,
}: {
  title: string
  close: () => void
  busy: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    el.showModal()
    return () => {
      el.close()
      document.body.style.overflow = prev
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="a-dialog"
      aria-labelledby="admin-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="a-dialog-head spread">
        <h2 id="admin-title">{title}</h2>
        <button
          className="a-square"
          type="button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={close}
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function IdentityFields() {
  const { overview } = useAdmin()
  return (
    <>
      <label>
        Full name in English
        <input name="nameEn" required maxLength={140} autoComplete="off" />
      </label>
      <label>
        Full name in Arabic
        <input name="nameAr" lang="ar" dir="rtl" required maxLength={140} autoComplete="off" />
      </label>
      <label className="wide">
        University email
        <input
          type="email"
          name="email"
          required
          maxLength={254}
          placeholder={'name@' + overview.emailDomains[0]}
          autoComplete="off"
        />
        <small>Accepted domains · {overview.emailDomains.join(', ')}</small>
      </label>
    </>
  )
}
export function FacultyFields({
  preset,
  program = 'required',
}: {
  preset?: string
  program?: 'none' | 'required' | 'optional'
}) {
  const { faculties, root } = useAdmin()
  const available = faculties.filter((f) => f.active)
  const [id, set] = useState(preset ?? (available.length === 1 ? available[0].id : ''))
  const f = available.find((f) => f.id === id)
  return (
    <>
      <label className={program === 'none' ? 'wide' : ''}>
        Faculty
        {root ? (
          <select name="facultyId" value={id} required onChange={(e) => set(e.target.value)}>
            <option value="">Choose a faculty</option>
            {available.map((v) => (
              <option key={v.id} value={v.id}>
                {v.code} · {v.name}
              </option>
            ))}
          </select>
        ) : (
          <>
            <input readOnly value={f?.name ?? 'Unavailable'} />
            <input type="hidden" name="facultyId" value={f?.id ?? ''} />
          </>
        )}
      </label>
      {program !== 'none' && (
        <label>
          {unit(f)}
          {program === 'optional' ? ' (optional)' : ''}
          <select
            name="programId"
            key={id}
            required={program === 'required'}
            disabled={!f}
            defaultValue=""
          >
            <option value="">
              {program === 'required' ? 'Choose a ' + unit(f).toLowerCase() : 'Faculty-wide'}
            </option>
            {f?.programs
              .filter((p) => p.active)
              .map((p) => (
                <option value={p.id} key={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
          </select>
        </label>
      )}
    </>
  )
}
export const roleText = (u: UserProfile) => roles[u.role]
