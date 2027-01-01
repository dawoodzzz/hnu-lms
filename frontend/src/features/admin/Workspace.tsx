import { useState } from 'react'
import { Link } from 'react-router-dom'
import { GradingSettings } from './GradingSettings'
import { Requests } from './Requests'
import { queries } from '../../app/session'
import type { AdminFaculty, AdminOverview, UserProfile } from '../../shared/contracts'
import { Empty, Icon, Result } from '../../shared/ui'
import { label } from '../../shared/academic'
import {
  adminKey,
  AdminContext,
  Person,
  roleText,
  StaffButton,
  State,
  Title,
  useAdmin,
  useRead,
} from './shared'
import type { Panel } from './shared'
import { Directory, AdminPanel, Structure } from './Management'
import { Admissions } from './Admissions'
import { Academic } from './academic/Academic'
import '../../styles/admin.css'

export function AdminWorkspace({ user, page }: { user: UserProfile; page: string }) {
  const root = user.role === 'SUPER_ADMIN'
  const faculties = useRead<AdminFaculty[]>(user.id, '/admin/faculties')
  const stats = useRead<AdminOverview>(user.id, '/admin/overview')
  const [panel, open] = useState<Panel | null>(null)
  const [notice, announce] = useState('')
  const complete = async (text?: string) => {
    await queries.invalidateQueries({ queryKey: adminKey(user.id) })
    if (text) {
      open(null)
      announce(text)
    }
  }
  const scope = faculties.data ?? []
  return (
    <div className="admin-view">
      <Result query={faculties}>
        <Result query={stats}>
          {stats.data && (
            <AdminContext.Provider
              value={{
                user,
                root,
                faculties: scope,
                programs: scope.flatMap((f) => f.programs),
                overview: stats.data,
                open: (p) => {
                  announce('')
                  open(p)
                },
                complete,
              }}
            >
              {notice && (
                <div className="a-success" role="status">
                  <Icon name="check" />
                  <span>{notice}</span>
                  <button aria-label="Dismiss" onClick={() => announce('')}>
                    <Icon name="close" />
                  </button>
                </div>
              )}
              {page === '/academic' ? (
                <Academic />
              ) : page === '/home' ? (
                <Overview />
              ) : page === '/directory' ? (
                <Directory />
              ) : page === '/faculties' ? (
                <Structure />
              ) : page === '/admissions' ? (
                <Admissions />
              ) : (
                <Requests />
              )}
              {panel && <AdminPanel panel={panel} close={() => open(null)} />}
            </AdminContext.Provider>
          )}
        </Result>
      </Result>
    </div>
  )
}
const palette = ['var(--purple)', 'var(--berry)', 'var(--sun)']
function Overview() {
  const { root, overview, faculties, programs } = useAdmin()
  const { roles, states, latest } = overview
  const total = states.ACTIVE + states.INVITED + states.DISABLED
  const groups = root
    ? faculties.map((f) => ({
        id: f.id,
        name: f.name,
        code: f.code,
        count: f.programs.reduce((n, p) => n + p.studentCount, 0),
      }))
    : programs.map((p) => ({ ...p, count: p.studentCount }))
  const cards = [
    {
      name: 'Students',
      count: roles.STUDENT,
      to: '/directory?role=STUDENT',
      icon: 'cap',
      caption: 'Student accounts',
    },
    {
      name: 'Teaching staff',
      count: roles.DOCTOR + roles.TA,
      to: '/directory?role=TEACHING',
      icon: 'people',
      caption: roles.DOCTOR + ' doctors · ' + roles.TA + ' TAs',
    },
    {
      name: root ? 'Faculties' : faculties[0]?.unitLabel === 'DEPARTMENT' ? 'Departments' : 'Programs',
      count: root ? faculties.length : programs.length,
      to: '/faculties',
      icon: 'campus',
      caption: root ? programs.length + ' programs & departments' : 'Academic structure',
    },
  ] as const
  const values = ['ACTIVE', 'INVITED', 'DISABLED'] as const
  let angle = 0
  const gradient = values
    .map((s, i) => {
      const start = angle
      angle += (360 * states[s]) / Math.max(1, total)
      return palette[i] + ' ' + start + 'deg ' + angle + 'deg'
    })
    .join(',')
  return (
    <>
      <Title
        title={root ? 'University overview' : (faculties[0]?.name ?? 'Faculty') + ' overview'}
        sub={
          root
            ? 'Super administrator · All faculties'
            : 'Faculty administrator · Faculty of ' + (faculties[0]?.name ?? '')
        }
      >
        <StaffButton />
        <Link className="route primary" to="/admissions">
          <Icon name="admit" />
          Admit student
        </Link>
      </Title>
      <div className="a-metrics">
        {cards.map((c) => (
          <Link className="route a-metric" key={c.name} to={c.to}>
            <span className="spread">
              <b>{c.name}</b>
              <span className="a-symbol">
                <Icon name={c.icon} />
              </span>
            </span>
            <strong>{c.count.toLocaleString()}</strong>
            <span className="spread">
              {c.caption}
              <Icon name="arrow" />
            </span>
          </Link>
        ))}
      </div>
      {root && <GradingSettings />}
      <div className="a-grid">
        <section className="surface a-panel">
          <div className="spread">
            <h2>
              Students by{' '}
              {root ? 'faculty' : faculties[0]?.unitLabel === 'DEPARTMENT' ? 'department' : 'program'}
            </h2>
            <Link className="route link" to="/faculties">
              View all <Icon name="arrow" />
            </Link>
          </div>
          <div className="a-bars">
            {groups
              .sort((a, b) => b.count - a.count)
              .slice(0, 5)
              .map((g, i) => (
                <Link
                  key={g.id}
                  className="route a-bar"
                  to={'/directory?role=STUDENT&' + (root ? 'facultyId' : 'programId') + '=' + g.id}
                >
                  <span className="spread">
                    <span>{g.name}</span>
                    <b>{g.count}</b>
                  </span>
                  <span className="a-track">
                    <i
                      style={{
                        background: palette[i % 3],
                        width: (g.count / Math.max(1, roles.STUDENT)) * 100 + '%',
                      }}
                    />
                  </span>
                </Link>
              ))}
            {!groups.length && <Empty title="No academic units yet" icon="campus" />}
          </div>
        </section>
        <section className="surface a-panel">
          <div className="spread">
            <h2>Account status</h2>
            <Link to="/directory" className="route link">
              Accounts <Icon name="arrow" />
            </Link>
          </div>
          <div className="a-status-chart">
            <div
              className="a-ring"
              style={{ background: total ? 'conic-gradient(' + gradient + ')' : 'var(--edge)' }}
            >
              <div>
                <strong>{total}</strong>
                <small>Accounts</small>
              </div>
            </div>
            <div>
              {values.map((s, i) => (
                <Link key={s} to={'/directory?state=' + s} className="route a-legend">
                  <i style={{ background: palette[i] }} />
                  {label(s)}
                  <b>{states[s]}</b>
                </Link>
              ))}
            </div>
          </div>
        </section>
      </div>
      <div className="a-grid a-bottom">
        <section className="surface a-panel">
          <div className="spread">
            <h2>Latest accounts</h2>
            <Link className="route link" to="/directory">
              View all <Icon name="arrow" />
            </Link>
          </div>
          {latest.map((u) => (
            <div className="a-latest" key={u.id}>
              <Person user={u} />
              <small>{roleText(u)}</small>
              <State value={u.state} />
            </div>
          ))}
        </section>
        <Requests compact />
      </div>
    </>
  )
}
