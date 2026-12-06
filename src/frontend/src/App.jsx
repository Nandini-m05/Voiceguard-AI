import { lazy, Suspense, useCallback, useMemo, useState } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { ApiError, createApi, endpoint } from './api.js'
import { Session } from './session.jsx'
import { ErrorBox, Icon } from './ui.jsx'
import { Explorer, AuditDetails } from './audits.jsx'
import { Policies, Simulations } from './operations.jsx'

const Overview = lazy(() => import('./overview.jsx'))
const Benchmarks = lazy(() => import('./benchmarks.jsx'))

const navigation = [
  ['/', 'Overview', 'home'],
  ['/calls', 'Call explorer', 'search'],
  ['/policies', 'Policy registry', 'layers'],
  ['/reviews', 'Review queue', 'clipboard'],
  ['/simulations', 'Simulation lab', 'flask'],
  ['/benchmarks', 'Benchmarks', 'chart'],
]

function Brand() {
  return <div className="brand"><Icon name="shield" size={29} /><span>VoiceGuard AI</span></div>
}

function SignIn({ onSignIn, expired }) {
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(false)
  async function submit(event) {
    event.preventDefault()
    const token = new FormData(event.currentTarget).get('token').trim()
    setError(null)
    setPending(true)
    try {
      const session = await createApi(token)(endpoint('/session'))
      if (!session.roles.some(role => ['reader', 'reviewer', 'admin'].includes(role))) {
        throw new ApiError(403, 'FORBIDDEN')
      }
      onSignIn({ ...session, token })
    } catch (failure) { setError(failure) }
    finally { setPending(false) }
  }
  return <main className="login">
    <div className="login-brand"><Brand /><p>Voice agent safety and compliance</p></div>
    <section className="login-card">
      <span className="metric-icon tone-teal"><Icon name="lock" size={24} /></span>
      <h1>Sign in</h1><p>Use the dashboard access token issued by your administrator.</p>
      {expired && <div className="notice" role="status">Your session expired. Sign in again to continue.</div>}
      {error && <ErrorBox error={error} />}
      <form className="stack" onSubmit={submit}>
        <label>Access token<input name="token" type="password" autoComplete="off" required minLength={32} maxLength={256} /></label>
        <button className="button primary" disabled={pending}>{pending ? 'Connecting…' : 'Sign in'}</button>
      </form>
    </section>
  </main>
}

function Layout({ identity, onSignOut }) {
  const [menu, setMenu] = useState(false)
  const { pathname } = useLocation()
  const current = navigation.find(item => item[0] === pathname)?.[1] ??
    (pathname.startsWith('/audits/') ? 'Audit details' : 'Page not found')
  const initials = identity.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase()
  return <div className="workspace">
    <a className="skip" href="#content">Skip to content</a>
    <aside className={`sidebar ${menu ? 'menu-open' : ''}`}>
      <div className="sidebar-top">
        <Link to="/" aria-label="VoiceGuard AI overview" onClick={() => setMenu(false)}><Brand /></Link>
        <button className="menu-toggle icon-button" aria-expanded={menu} aria-controls="main-navigation"
          aria-label="Toggle navigation" onClick={() => setMenu(!menu)}><Icon name="menu" /></button>
      </div>
      <nav id="main-navigation" aria-label="Main navigation">
        {navigation.map(([to, name, icon]) => <NavLink key={to} to={to} end onClick={() => setMenu(false)}>
          <Icon name={icon} /><span>{name}</span>
        </NavLink>)}
      </nav>
      <div className="sidebar-account"><span className="avatar" aria-hidden="true">{initials || 'VG'}</span>
        <div className="account-name"><strong>{identity.id}</strong><small>{identity.roles.join(' · ')}</small></div>
        <button className="icon-button" onClick={onSignOut} aria-label="Sign out" title="Sign out"><Icon name="logout" /></button>
      </div>
    </aside>
    <div className="main-column">
      <div className="topbar">
        <div><span className="muted">Workspace</span><span className="breadcrumb-divider">/</span><strong>{current}</strong></div>
        <span className="connection"><span /> Authenticated</span>
      </div>
      <main id="content" className="content" tabIndex={-1}>
        <Suspense fallback={<div className="loading" role="status"><span className="spinner" /> Loading page…</div>}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/calls" element={<Explorer key="explorer" />} />
            <Route path="/audits/:id" element={<AuditDetails />} />
            <Route path="/policies" element={<Policies />} />
            <Route path="/reviews" element={<Explorer key="reviews" review />} />
            <Route path="/simulations" element={<Simulations />} />
            <Route path="/benchmarks" element={<Benchmarks />} />
            <Route path="/overview" element={<Navigate to="/" replace />} />
            <Route path="*" element={<div className="empty"><h1>Page not found</h1><Link to="/">Return to overview</Link></div>} />
          </Routes>
        </Suspense>
      </main>
    </div>
  </div>
}

export default function App() {
  const [identity, setIdentity] = useState(null)
  const [expired, setExpired] = useState(false)
  const reject = useCallback(() => { setExpired(true); setIdentity(null) }, [])
  const api = useMemo(() => createApi(identity?.token, reject), [identity?.token, reject])
  const session = useMemo(() => ({
    api, identity,
    isAdmin: identity?.roles.includes('admin'),
    canReview: identity?.roles.some(role => role === 'reviewer' || role === 'admin'),
  }), [identity, api])
  return <BrowserRouter>
    {identity ? <Session.Provider value={session}>
      <Layout identity={identity} onSignOut={() => { setIdentity(null); setExpired(false) }} />
    </Session.Provider> : <SignIn onSignIn={setIdentity} expired={expired} />}
  </BrowserRouter>
}
