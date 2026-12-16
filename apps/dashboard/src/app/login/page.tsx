'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Archive, Code2, Database, Radio, ShieldCheck, type LucideIcon } from 'lucide-react'
import { platformAuth, API_URL } from '@/lib/api'
import { useAuthStore } from '@/lib/authStore'
import { ErrorBox, Logo, Spinner } from '@/components/ui'

const FEATURES: [LucideIcon, string, string][] = [
  [Database, 'Postgres database', 'An isolated schema and roles for every project'],
  [Code2, 'Instant REST API', 'CRUD with filters, embedding and RPC'],
  [ShieldCheck, 'Auth and RLS', 'Users, JWT sessions and row level security'],
  [Archive, 'Storage', 'Buckets, signed URLs and public files'],
  [Radio, 'Realtime', 'Database changes over WebSockets'],
]

const SAMPLE = `const { data } = await lb
  .from('todos')
  .select('id, title, done')
  .eq('done', false)`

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

  const isLogin = mode === 'login'
  return (
    <main className="min-h-screen flex">
      {/* Form */}
      <section className="flex flex-col w-full lg:max-w-[520px] shrink-0 border-r border-line bg-surface">
        <div className="flex items-center gap-2 h-16 px-8">
          <Logo size={24} />
          <span className="text-base text-fg">Lightbase</span>
        </div>

        <div className="flex-1 flex items-center px-8 sm:px-16">
          <div className="w-full max-w-sm mx-auto lg:mx-0">
            <h1 className="text-2xl text-fg">{isLogin ? 'Welcome back' : status?.has_users === false ? 'Set up Lightbase' : 'Get started'}</h1>
            <p className="mt-1 text-sm text-dim mb-8">
              {status?.has_users === false
                ? 'No accounts exist yet. The first account becomes the administrator.'
                : isLogin ? 'Sign in to your account' : 'Create a new account'}
            </p>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="label" htmlFor="email">Email</label>
                <input id="email" type="email" className="input h-10" placeholder="you@example.com" value={email}
                  onChange={e => setEmail(e.target.value)} required autoFocus autoComplete="email" />
              </div>
              <div>
                <label className="label" htmlFor="password">Password</label>
                <input id="password" type="password" className="input h-10" placeholder="••••••••" value={password}
                  onChange={e => setPassword(e.target.value)} required minLength={isLogin ? 1 : 8}
                  autoComplete={isLogin ? 'current-password' : 'new-password'} />
                {!isLogin && <p className="hint mt-1.5">At least 8 characters.</p>}
              </div>

              <ErrorBox error={error} />

              <button type="submit" className="btn-primary w-full h-10" disabled={loading}>
                {loading && <Spinner size={14} />}
                {loading ? 'Please wait' : isLogin ? 'Sign in' : 'Create account'}
              </button>
            </form>

            {status && (status.signup_enabled || !isLogin) && status.has_users && (
              <p className="mt-8 text-sm text-dim text-center">
                {isLogin ? 'Don’t have an account? ' : 'Have an account? '}
                <button className="text-fg underline underline-offset-4 decoration-line-strong hover:decoration-fg"
                  onClick={() => { setMode(isLogin ? 'register' : 'login'); setError(null) }}>
                  {isLogin ? 'Register' : 'Sign in'}
                </button>
              </p>
            )}
          </div>
        </div>

        <p className="px-8 py-6 text-xs text-dim font-mono break-all">API · {API_URL}</p>
      </section>

      {/* Product panel */}
      <section className="hidden lg:flex flex-1 items-center justify-center p-16 bg-canvas
        bg-[radial-gradient(rgb(var(--line))_1px,transparent_1px)] [background-size:20px_20px]">
        <div className="w-full max-w-lg">
          <p className="eyebrow mb-3">Open-source backend</p>
          <h2 className="text-4xl text-fg leading-tight">
            A complete backend.<br /><span className="text-brand">Built on Postgres.</span>
          </h2>
          <ul className="mt-10 grid grid-cols-2 gap-x-6 gap-y-5">
            {FEATURES.map(([Icon, t, d]) => (
              <li key={t} className="flex gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-brand"><Icon size={15} /></span>
                <div>
                  <p className="text-sm text-fg">{t}</p>
                  <p className="text-xs text-dim mt-0.5">{d}</p>
                </div>
              </li>
            ))}
          </ul>
          <pre className="mt-10 rounded-md border border-line bg-surface p-4 font-mono text-xs leading-relaxed text-fg-light overflow-x-auto">{SAMPLE}</pre>
        </div>
      </section>
    </main>
  )
}
