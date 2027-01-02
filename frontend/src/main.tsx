import { StrictMode, Component, type ReactNode, useSyncExternalStore } from 'react'
import { preference } from './shared/preferences'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, useLocation } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queries, restore, useProfile } from './app/session'
import { PortalApp } from './app/Portal'
import { Account } from './features/Account'
import { Loading } from './shared/ui'
import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-600.css'
import './styles/portal.css'
import './styles/site.css'
import './styles/account.css'

class PortalBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <main className="surface recovery-panel" role="alert">
        <h1>This page could not load</h1>
        <p>Reload the page, then check whether your last change was saved.</p>
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          Reload page
        </button>
        <a href="/home">Return home</a>
      </main>
    ) : (
      this.props.children
    )
  }
}
function subscribeConnectivity(update: () => void) {
  window.addEventListener('online', update)
  window.addEventListener('offline', update)
  return () => {
    window.removeEventListener('online', update)
    window.removeEventListener('offline', update)
  }
}
function ConnectionNotice() {
  const online = useSyncExternalStore(subscribeConnectivity, () => navigator.onLine)
  return online ? null : (
    <div className="offline-notice" role="status">
      You are offline. Reconnect before saving or submitting work.
    </div>
  )
}
function App() {
  const user = useProfile()
  const location = useLocation()
  const auth = ['/login', '/activate', '/forgot-password'].includes(location.pathname)
  if (user === undefined) return <Loading />
  if (!user)
    return auth ? (
      <Account key={location.pathname} />
    ) : (
      <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
    )
  const from = location.state?.from
  if (auth || location.pathname === '/')
    return (
      <Navigate
        replace
        to={
          typeof from === 'string' && /^\/(?![\\/])/.test(from) && !/[\r\n\t]/.test(from)
            ? from
            : '/home'
        }
      />
    )
  return <PortalApp key={user.id} user={user} />
}

const root = document.getElementById('hnu-portal')!
root.dataset.appearance = preference('hnu.theme') === 'dark' ? 'dark' : 'light'
// A browser history snapshot may predate a sign-out in a different tab.
window.addEventListener('pagehide', (e) => {
  if (e.persisted) root.hidden = true
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) window.location.reload()
})
// Run once outside StrictMode. The server rotates a single-use cookie on refresh.
void restore()
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <BrowserRouter>
        <PortalBoundary>
          <ConnectionNotice />
          <App />
        </PortalBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
