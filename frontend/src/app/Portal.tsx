import { Teaching } from '../features/teaching/Teaching'
import { lazy, Suspense } from 'react'
import { Security } from '../features/Security'
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { message, signOut } from './session'
import { preference, remember } from '../shared/preferences'
import { Profile } from '../features/Account'
import { Dashboard } from '../features/Dashboard'
import { AdminWorkspace } from '../features/admin/Workspace'
import { isAdmin } from '../features/admin/shared'
import { MaterialsPage } from '../features/Materials'
import { Course, Courses, Grades } from '../features/Academics'
import { Registration } from '../features/Registration'
import { Announcements, FeedState, postPath } from '../features/Feed'
import { Brand, Empty, Icon, Result, ThemeButton, roles } from '../shared/ui'
import type { Glyph } from '../shared/ui'
import { usePortal, type Portal } from '../shared/queries'
import { termName } from '../shared/academic'
import type { UserProfile } from '../shared/contracts'

const Schedule = lazy(() => import('../features/Schedule'))
const Results = lazy(() => import('../features/results/Results').then((m) => ({ default: m.Results })))
const destinations: Record<string, [string, Glyph]> = {
  home: ['Overview', 'home'],
  directory: ['Accounts', 'people'],
  admissions: ['Admissions', 'admit'],
  faculties: ['Faculties', 'campus'],
  academic: ['Academic setup', 'calendar'],
  requests: ['Requests', 'register'],
  courses: ['My courses', 'book'],
  materials: ['Materials', 'file'],
  schedule: ['Schedule', 'calendar'],
  announcements: ['Announcements', 'announce'],
  registration: ['Registration', 'register'],
  teaching: ['Coursework', 'grades'],
  grades: ['Grades', 'grades'],
  results: ['Results', 'grades'],
  security: ['Security', 'shield'],
  profile: ['My profile', 'user'],
}

function TermPick({ data }: { data: Portal }) {
  const navigate = useNavigate()
  const location = useLocation()
  if (!data.term) return null
  if ((data.terms.data?.length ?? 0) < 2) return <strong>{termName(data.term)}</strong>
  return (
    <label className="term-pick">
      <select
        aria-label="Academic term"
        value={data.term.id}
        onChange={(e) => {
          data.selectTerm(e.target.value)
          if (location.pathname.startsWith('/courses/')) navigate('/courses', { replace: true })
        }}
      >
        {data.terms.data!.map((t) => (
          <option value={t.id} key={t.id}>
            {termName(t)}
          </option>
        ))}
      </select>
      <Icon name="down" />
    </label>
  )
}
type SidebarProps = {
  data: Portal
  folded: boolean
  fold: () => void
  open: boolean
  close: () => void
  logout: () => void
}
function Sidebar({ data, folded, fold, open, close, logout }: SidebarProps) {
  const sidebar = useRef<HTMLElement>(null)
  const { student, term, preview, user } = data
  const p = preview.data
  const faculty = user.student?.currentProgram.faculty.name
  useEffect(() => {
    if (!open) return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    sidebar.current?.querySelector<HTMLButtonElement>('.closedrawer')?.focus()
    return () => {
      document.body.style.overflow = before
    }
  }, [open])
  function item(key: string) {
    const [defaultName, icon] = destinations[key]
    const name =
      key === 'teaching' && !student
        ? isAdmin(user)
          ? 'Attendance'
          : 'Teaching'
        : isAdmin(user) && key === 'courses'
          ? 'Courses'
          : key === 'faculties' && user.role === 'FACULTY_ADMIN'
            ? 'My faculty'
            : defaultName
    return (
      <NavLink
        key={key}
        to={'/' + key}
        aria-label={name}
        className={({ isActive }) => 'route' + (isActive ? ' on' : '')}
      >
        <Icon name={icon} />
        <span className="navname">{name}</span>
      </NavLink>
    )
  }
  return (
    <>
      <aside
        ref={sidebar}
        id="student-nav"
        className="sidebar"
        aria-label="Helwan National University"
        role={open ? 'dialog' : undefined}
        aria-modal={open || undefined}
        onKeyDown={(e) => {
          if (!open) return
          if (e.key === 'Escape') close()
          if (e.key !== 'Tab') return
          const buttons = [...sidebar.current!.querySelectorAll<HTMLElement>('a,button,select')].filter(
            (el) => el.getClientRects().length,
          )
          const first = buttons[0],
            last = buttons[buttons.length - 1]
          if (e.shiftKey && e.target === first) {
            e.preventDefault()
            last.focus()
          }
          if (!e.shiftKey && e.target === last) {
            e.preventDefault()
            first.focus()
          }
        }}
      >
        <div className="sidehead">
          <Link className="route homemark" to="/home">
            <Brand student={student} admin={isAdmin(user)} />
          </Link>
          <button
            className="foldside"
            aria-label={folded ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={fold}
            aria-expanded={!folded}
            aria-controls="student-nav"
          >
            <Icon name={folded ? 'unfold' : 'fold'} />
          </button>
          <button className="closedrawer" onClick={close} aria-label="Close navigation">
            <Icon name="close" />
          </button>
        </div>
        <nav className="navigation" aria-label="Workspace">
          {(isAdmin(user)
            ? ['home', 'directory', 'admissions', 'faculties', 'security']
            : student
              ? ['home', 'courses', 'schedule', 'announcements']
              : user.role === 'DOCTOR'
                ? ['courses', 'teaching', 'results', 'materials', 'announcements']
                : ['courses', 'teaching', 'materials', 'announcements']
          ).map(item)}
        </nav>
        {isAdmin(user) && (
          <>
            <div className="menulabel">Academics</div>
            <nav className="navigation" aria-label="Academics">
              {['academic', 'courses', 'teaching', 'results', 'requests', 'announcements'].map(item)}
            </nav>
          </>
        )}
        {student && (
          <>
            <div className="menulabel">Academics</div>
            <nav className="navigation" aria-label="Academics">
              {['teaching', 'registration', 'grades'].map(item)}
            </nav>
          </>
        )}
        <div className="navfoot">
          <nav className="navigation" aria-label="Account">
            {item('profile')}
            <button onClick={logout} aria-label="Sign out">
              <Icon name="logout" />
              <span className="navname">Sign out</span>
            </button>
          </nav>
        </div>
        <div className="sidebottom">
          {student && term ? (
            <Link className="route credits" to="/registration">
              <span className="cap">
                <Icon name="register" />
              </span>
              <strong>{termName(term)}</strong>
              {faculty && <span className="small">Faculty of {faculty}</span>}
              {p && (
                <span className="small">
                  {p.enrolledCredits}
                  {p.creditLimit != null ? ' of ' + p.creditLimit : ''} credits enrolled
                </span>
              )}
              <span className="accountcta">Registration</span>
            </Link>
          ) : (
            <Link className="route credits" to="/profile">
              <span className="cap">
                <Icon name="user" />
              </span>
              <strong>{user.nameEn}</strong>
              <span className="small">{roles[user.role]}</span>
            </Link>
          )}
        </div>
      </aside>
      {open && <div className="shade" aria-hidden="true" onClick={close} />}
    </>
  )
}

function Header({ data, open, logout }: { data: Portal; open: () => void; logout: () => void }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [menu, setMenu] = useState(''),
    [search, setSearch] = useState('')
  const bar = useRef<HTMLElement>(null),
    input = useRef<HTMLInputElement>(null)
  const { user, announcements } = data
  const key = 'hnu.read.' + user.id + '.' + (data.term?.id ?? 'staff')
  const [seen, mark] = useState(() => preference(key))
  const latest = announcements[0]?.id
  const home = location.pathname === '/home'
  useEffect(() => {
    if (latest && (menu === 'news' || location.pathname === '/announcements')) {
      mark(latest)
      remember(key, latest)
    }
  }, [latest, key, location.pathname, menu])
  useEffect(() => {
    setMenu('')
    setSearch('')
  }, [location])
  useEffect(() => {
    const click = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setMenu('')
    }
    const shortcut = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && menu) {
        e.preventDefault()
        setMenu('')
        input.current?.blur()
        bar.current?.querySelector<HTMLButtonElement>('[data-menu="' + menu + '"]')?.focus()
      }
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !bar.current?.closest('[inert]') &&
        !document.querySelector('dialog[open]') &&
        !(e.target as HTMLElement)?.closest('input,select,textarea,[contenteditable]')
      ) {
        e.preventDefault()
        setMenu('search')
        requestAnimationFrame(() => input.current?.focus())
      }
    }
    document.addEventListener('pointerdown', click)
    document.addEventListener('keydown', shortcut)
    return () => {
      document.removeEventListener('pointerdown', click)
      document.removeEventListener('keydown', shortcut)
    }
  }, [menu])
  const toggle = (name: string) => setMenu(menu === name ? '' : name)
  const results = data.courses.filter((o) =>
    [o.course.code, o.course.titleEn, o.course.titleAr, o.doctor.nameEn]
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase().trim()),
  )
  const initials = user.nameEn
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase()
  const welcome = (
    <>
      Welcome back, {user.nameEn.trim().split(/\s+/)[0]} <span aria-hidden="true">👋</span>
    </>
  )
  return (
    <header className="bar" ref={bar}>
      <button
        className="burger"
        aria-label="Open navigation"
        aria-controls="student-nav"
        onClick={() => {
          setMenu('')
          open()
        }}
      >
        <Icon name="menu" />
      </button>
      <Link className="route mobilebrand" to="/home">
        <Brand student={data.student} admin={isAdmin(data.user)} />
      </Link>
      <div className="headline">{home ? <h1>{welcome}</h1> : <h2>Helwan National University</h2>}</div>
      <div className="actions">
        <div className={'searchwrap' + (menu === 'search' ? ' open' : '')}>
          <label className="searchbox">
            <Icon name="search" />
            <input
              ref={input}
              aria-label="Search courses"
              placeholder="Search courses"
              autoComplete="off"
              type="search"
              value={search}
              onFocus={() => setMenu('search')}
              onChange={(e) => {
                setSearch(e.target.value)
                setMenu('search')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && results[0]) navigate('/courses/' + results[0].id)
              }}
            />
            <kbd>/</kbd>
          </label>
          {menu === 'search' && (
            <div className="pop results" aria-live="polite">
              {results.map((c) => (
                <Link key={c.id} className="route" to={'/courses/' + c.id}>
                  <Icon name="book" />
                  <span>
                    {c.course.titleEn}
                    <span className="small">
                      {c.course.code} · Dr. {c.doctor.nameEn} · Group {c.code}
                    </span>
                  </span>
                </Link>
              ))}
              {!results.length && (
                <div className="noresult">
                  {data.offerings.isError ? 'Courses unavailable' : 'No matching courses'}
                </div>
              )}
            </div>
          )}
        </div>
        <button
          className="findmobile"
          data-menu="search"
          aria-expanded={menu === 'search'}
          aria-label="Search courses"
          onClick={() => {
            toggle('search')
            if (menu !== 'search') requestAnimationFrame(() => input.current?.focus())
          }}
        >
          <Icon name={menu === 'search' ? 'close' : 'search'} />
        </button>
        <div onClick={() => setMenu('')} className="theme-control">
          <ThemeButton />
        </div>
        <button
          className={
            'bell' +
            ((!latest || seen === latest) &&
            !data.notices.data?.some((n) => !n.readAt) &&
            !data.learning.data?.some((n) => !n.read)
              ? ' seen'
              : '')
          }
          aria-label="Announcements"
          data-menu="news"
          aria-expanded={menu === 'news'}
          onClick={() => toggle('news')}
        >
          <Icon name="bell" />
        </button>
        <button
          className="account"
          aria-label="Account menu"
          data-menu="account"
          aria-expanded={menu === 'account'}
          onClick={() => toggle('account')}
        >
          <span className="avatar">{initials}</span>
          <Icon name="down" />
        </button>
      </div>
      {menu === 'account' && (
        <nav className="pop" aria-label="Account menu">
          <div className="profilehead">
            <strong>{user.nameEn}</strong>
            <span className="small">{user.student?.studentNo ?? roles[user.role]}</span>
          </div>
          <Link className="route" to="/profile">
            <Icon name="user" />
            My profile
          </Link>
          <button onClick={logout}>
            <Icon name="logout" />
            Sign out
          </button>
        </nav>
      )}
      {menu === 'news' && (
        <div className="pop">
          <div className="profilehead">
            <strong>Announcements</strong>
          </div>
          <FeedState data={data} />
          {data.learning.data
            ?.filter((n) => !n.read)
            .slice(0, 3)
            .map((n) => (
              <Link
                className="route"
                key={n.key}
                to={n.taskId ? '/teaching?group=' + n.offeringId + '&task=' + n.taskId : '/grades'}
              >
                <span>
                  {n.title}
                  <span className="small">
                    {n.course} · {n.kind.replaceAll('_', ' ').toLowerCase()}
                  </span>
                </span>
              </Link>
            ))}
          {data.student && (
            <Link to="/teaching?tab=alerts" className="route link">
              Coursework updates
            </Link>
          )}
          {data.notices.data
            ?.filter((n) => !n.readAt)
            .slice(0, 3)
            .map((n) => (
              <Link key={n.id} className="route" to="/registration">
                <span>
                  {n.enrollment.course.code} · {n.outcome.replaceAll('_', ' ').toLowerCase()}
                  <small className="small">Registration decision</small>
                </span>
              </Link>
            ))}
          {announcements.slice(0, 4).map((p) => (
            <Link className="route" to={postPath(p)} key={p.id}>
              <span>
                {p.title}
                <span className="small">
                  {p.offering.course.code} · Group {p.offering.code}
                </span>
              </span>
            </Link>
          ))}
          {!latest && [data.offerings, ...data.feeds].every((q) => q.isSuccess) && (
            <div className="noresult">No announcements yet</div>
          )}
          <Link className="route link" to="/announcements">
            View all
            <Icon name="arrow" />
          </Link>
        </div>
      )}
    </header>
  )
}

function Screens({ data, logout }: { data: Portal; logout: () => void }) {
  const { term, student, terms } = data
  const { pathname } = useLocation()
  const name = term ? termName(term) : 'All terms'
  if (pathname === '/security' && isAdmin(data.user)) return <Security user={data.user} />
  if (pathname === '/profile') return <Profile user={data.user} logout={logout} />
  if (
    isAdmin(data.user) &&
    ['/home', '/directory', '/faculties', '/requests', '/admissions', '/academic'].includes(pathname)
  )
    return <AdminWorkspace key={pathname} user={data.user} page={pathname} />
  if (student && !term)
    return (
      <Result query={terms}>
        <div className="surface">
          <Empty icon="calendar" title="No academic terms yet">
            Your courses will appear after a term is assigned.
          </Empty>
        </div>
      </Result>
    )
  return (
    <>
      {student && (
        <div className="context-row">
          {pathname === '/home' && (
            <div className="mobilebar">
              <h1>
                Welcome back, {data.user.nameEn.trim().split(/\s+/)[0]}{' '}
                <span aria-hidden="true">👋</span>
              </h1>
            </div>
          )}
          {pathname !== '/schedule' && (terms.data?.length ?? 0) > 1 && <TermPick data={data} />}
        </div>
      )}
      <Routes>
        <Route
          path="/home"
          element={
            student && term ? <Dashboard data={data} term={term} /> : <Navigate to="/courses" replace />
          }
        />
        <Route path="/teaching" element={<Teaching data={data} />} />
        {(isAdmin(data.user) || data.user.role === 'DOCTOR') && (
          <Route
            path="/results"
            element={
              <Suspense fallback={<p>Loading results…</p>}>
                <Results data={data} />
              </Suspense>
            }
          />
        )}
        <Route path="/courses" element={<Courses data={data} term={name} />} />
        {['TA','DOCTOR'].includes(data.user.role) && (
          <Route path="/materials" element={<MaterialsPage data={data} />} />
        )}
        <Route path="/courses/:offeringId" element={<Course data={data} />} />
        <Route path="/announcements" element={<Announcements data={data} term={name} />} />
        {student && (
          <>
            <Route
              path="/schedule"
              element={
                term && (
                  <Suspense fallback={<p role="status">Loading schedule…</p>}>
                    <Schedule
                      key={term.id}
                      data={data}
                      term={term}
                      termPicker={<TermPick data={data} />}
                    />
                  </Suspense>
                )
              }
            />
            <Route
              path="/registration"
              element={<Registration key={term?.id} data={data} term={name} />}
            />
            <Route path="/grades" element={<Grades data={data} term={name} />} />
          </>
        )}
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
    </>
  )
}
export function PortalApp({ user }: { user: UserProfile }) {
  const data = usePortal(user)
  const location = useLocation()
  const [folded, setFolded] = useState(() => preference('hnu.folded') === 'yes')
  const [open, setOpen] = useState(false),
    [error, setError] = useState('')
  const busy = useRef(false)
  const navigate = useNavigate()
  const close = () => {
    setOpen(false)
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.burger')?.focus())
  }
  useEffect(() => {
    setOpen(false)
    window.scrollTo(0, 0)
    document.title = (destinations[location.pathname.split('/')[1]]?.[0] ?? 'Portal') + ' | HNU'
  }, [location])
  useEffect(() => {
    const media = window.matchMedia('(max-width:600px)')
    const reset = () => setOpen(false)
    media.addEventListener('change', reset)
    return () => media.removeEventListener('change', reset)
  }, [])
  async function logout() {
    if (busy.current) return
    busy.current = true
    setError('')
    setOpen(false)
    try {
      await signOut()
      navigate('/login', { replace: true })
    } catch (e) {
      setError(message(e))
    } finally {
      busy.current = false
    }
  }
  const fold = () => {
    remember('hnu.folded', folded ? 'no' : 'yes')
    setFolded(!folded)
  }
  return (
    <div
      className={
        'app' +
        (isAdmin(user) ? ' admin-shell' : '') +
        (folded ? ' folded' : '') +
        (open ? ' drawer-visible' : '')
      }
    >
      <Sidebar data={data} folded={folded} fold={fold} open={open} close={close} logout={logout} />
      <div className="portalbody" inert={open}>
        <Header key={data.term?.id} data={data} open={() => setOpen(true)} logout={logout} />
        <main aria-label="Portal content">
          {error && (
            <p role="alert" className="form-error">
              Sign out failed. {error}
            </p>
          )}
          <Screens key={data.term?.id} data={data} logout={logout} />
        </main>
      </div>
    </div>
  )
}
