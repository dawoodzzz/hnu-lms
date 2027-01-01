import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { paths } from './icons'
import { preference, remember } from './preferences'
import { message } from '../app/session'
import type { Role } from './contracts'
export type Glyph = keyof typeof paths
export function Icon({ name }: { name: Glyph }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
export function Brand({ student = true, admin = false }: { student?: boolean; admin?: boolean }) {
  return (
    <span className="brand">
      <img src="/hnu.jpg" alt="Helwan National University" />
      <span>
        <span className="uni">HNU</span>
        <small>{student ? 'Student' : admin ? 'Admin' : 'Staff'} Portal</small>
      </span>
    </span>
  )
}
export const roles: Record<Role, string> = {
  STUDENT: 'Student',
  DOCTOR: 'Doctor',
  TA: 'Teaching assistant',
  FACULTY_ADMIN: 'Faculty administrator',
  SUPER_ADMIN: 'Super administrator',
}
export const Dot = () => <i className="marker" aria-hidden="true" />
export function ThemeButton() {
  const [dark, setDark] = useState(() => preference('hnu.theme') === 'dark')
  useEffect(() => {
    document.getElementById('hnu-portal')!.dataset.appearance = dark ? 'dark' : 'light'
  }, [dark])
  return (
    <button
      type="button"
      className="mode"
      aria-label={'Switch to ' + (dark ? 'light' : 'dark') + ' mode'}
      onClick={() => {
        remember('hnu.theme', dark ? 'light' : 'dark')
        setDark(!dark)
      }}
    >
      <Icon name={dark ? 'sun' : 'moon'} />
    </button>
  )
}
export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="heading">
      <h2>{title}</h2>
      {children}
    </div>
  )
}
export function Subhead({
  title,
  note,
  back = '/home',
  backLabel = 'Overview',
}: {
  title: string
  note: ReactNode
  back?: string
  backLabel?: string
}) {
  return (
    <div className="subhead">
      {back && (
        <Link className="route link back" to={back}>
          <Icon name="back" />
          {backLabel}
        </Link>
      )}
      <h1>{title}</h1>
      <p>{note}</p>
    </div>
  )
}
export function Pair({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="line">
      <span className="small">{name}</span>
      <strong>{children}</strong>
    </div>
  )
}
export function Empty({
  icon = 'book',
  title,
  children,
}: {
  icon?: Glyph
  title: string
  children?: ReactNode
}) {
  return (
    <div className="empty">
      <span className="posticon">
        <Icon name={icon} />
      </span>
      <strong>{title}</strong>
      {children}
    </div>
  )
}
export function Filter({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: string[]
  onChange: (value: string) => void
}) {
  return (
    <label className="filter">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <Icon name="down" />
    </label>
  )
}
export function Loading() {
  return (
    <div className="notice" role="status">
      Loading…
    </div>
  )
}
export function Failure({ error, retry }: { error: unknown; retry: () => unknown }) {
  return (
    <div className="notice" role="alert">
      {message(error)}{' '}
      <button className="link" onClick={() => retry()}>
        Try again
      </button>
    </div>
  )
}
export type QueryStatus = {
  isPending: boolean
  isError: boolean
  error: unknown
  refetch: () => unknown
}
export function Result({ query, children }: { query: QueryStatus; children: ReactNode }) {
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />
  return query.isPending ? <Loading /> : children
}
