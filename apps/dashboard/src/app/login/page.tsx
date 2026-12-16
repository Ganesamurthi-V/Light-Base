'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight } from 'lucide-react'
import { platformAuth, API_URL } from '@/lib/api'
import { useAuthStore } from '@/lib/authStore'
import { ErrorBox, Logo, Spinner } from '@/components/ui'

const FEATURES = [
  ['01', 'Postgres', 'An isolated schema and roles per project'],
  ['02', 'REST', 'Automatic CRUD with filters, embedding and RPC'],
  ['03', 'Auth', 'Users, JWT sessions and row level security'],
  ['04', 'Storage', 'Buckets, signed URLs and public files'],
  ['05', 'Realtime', 'Database changes over WebSockets'],
]

export default function LoginPage() {
  const router = useRouter()
  const { setUser, loadSession } = useAuthStore()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [status, setStatus] = useState<{ signup_enabled: boolean; has_users: boolean } | null>(null)

  useEffect(() => {
    loadSession(true).then(user => { if (user) router.replace('/projects') })
    platformAuth.status().then(s => {
      setStatus(s)
      if (!s.has_users) setMode('register')
    }).catch(setError)
  }, [router, loadSession])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const fn = mode === 'login' ? platformAuth.login : platformAuth.register
      const { user } = await fn(email, password)
      setUser(user)
      router.push('/projects')
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="min-h-screen grid lg:grid-cols-12">
      {/* Composition */}
      <section className="relative lg:col-span-7 border-b-4 lg:border-b-0 lg:border-r-4 border-black swiss-grid-pattern overflow-hidden p-8 md:p-12 flex flex-col justify-between min-h-[46vh]">
        <div className="flex items-center gap-3">
          <Logo />
          <span className="text-sm font-black uppercase tracking-[0.12em]">Lightbase</span>
        </div>

        <div aria-hidden className="pointer-events-none absolute right-[-6rem] top-[12%] h-80 w-80 rounded-full bg-swiss-accent shadow-[0_0_0_16px_rgba(255,48,0,0.1)]" />
        <div aria-hidden className="pointer-events-none absolute right-24 top-[46%] h-40 w-16 bg-black" />
        <div aria-hidden className="pointer-events-none absolute right-0 top-[62%] h-1 w-2/3 bg-black" />

        <div className="relative mt-16">
          <p className="eyebrow mb-4">Open-source backend</p>
          <h1 className="text-6xl md:text-8xl xl:text-[8.5rem] font-black uppercase tracking-tighter leading-[0.85]">
            Build<br />on<br />Postgres.
          </h1>
        </div>

        <ul className="relative mt-12 grid grid-cols-1 sm:grid-cols-5 border-t-2 border-black">
          {FEATURES.map(([n, t, d]) => (
            <li key={n} className="pt-3 pr-3 sm:border-r-2 last:border-r-0 border-black sm:pl-3 first:pl-0">
              <p className="text-[10px] font-bold text-swiss-accent-dark">{n}</p>
              <p className="text-xs font-black uppercase tracking-wide">{t}</p>
              <p className="text-[11px] text-swiss-dim mt-1 leading-snug">{d}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* Form */}
      <section className="lg:col-span-5 flex items-center p-8 md:p-12">
        <div className="w-full max-w-sm">
          <p className="eyebrow mb-2">{mode === 'login' ? 'Dashboard' : status?.has_users === false ? 'First run' : 'New account'}</p>
          <h2 className="text-4xl font-black uppercase tracking-tighter leading-none mb-2">
            {mode === 'login' ? 'Sign in' : 'Register'}
          </h2>
          <p className="text-sm text-swiss-dim mb-8">
            {status?.has_users === false
              ? 'No accounts exist yet. The first account becomes the administrator.'
              : mode === 'login' ? 'Manage your projects, data and users.' : 'Create a dashboard account.'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="label" htmlFor="email">Email</label>
              <input id="email" type="email" className="input" placeholder="you@example.com" value={email}
                onChange={e => setEmail(e.target.value)} required autoFocus autoComplete="email" />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <input id="password" type="password" className="input" placeholder="••••••••" value={password}
                onChange={e => setPassword(e.target.value)} required minLength={mode === 'register' ? 8 : 1}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
              {mode === 'register' && <p className="hint mt-1">At least 8 characters.</p>}
            </div>

            <ErrorBox error={error} />

            <button type="submit" className="btn-primary w-full h-12 justify-between" disabled={loading}>
              <span>{loading ? 'Please wait' : mode === 'login' ? 'Sign in' : 'Create account'}</span>
              {loading ? <Spinner size={14} /> : <ArrowRight size={16} />}
            </button>
          </form>

          {status && (status.signup_enabled || mode === 'register') && status.has_users && (
            <p className="mt-6 text-sm">
              {mode === 'login' ? 'No account? ' : 'Already registered? '}
              <button className="font-bold underline underline-offset-4 decoration-2 hover:text-swiss-accent"
                onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null) }}>
                {mode === 'login' ? 'Register' : 'Sign in'}
              </button>
            </p>
          )}
          <p className="mt-10 text-[11px] text-swiss-dim font-mono break-all">API · {API_URL}</p>
        </div>
      </section>
    </main>
  )
}
