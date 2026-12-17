import { useState, type FormEvent } from 'react'
import { ErrorNote, Field, formValues, useAction } from '../components/ui'
import { lb, must } from '../lib/lightbase'

const DEMO_LOGINS = [
  { label: 'Teacher', email: 'teacher@school.test' },
  { label: 'Student', email: 'asha@school.test' },
]

export function SignIn() {
  const [creating, setCreating] = useState(false)
  return (
    <div className="center">
      <div className="card stack">
        {creating ? <CreateAccountForm /> : <SignInForm />}
        <p className="muted">
          {creating ? 'Already have an account?' : 'New student?'}{' '}
          <button type="button" className="btn link" onClick={() => setCreating(!creating)}>
            {creating ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      </div>
    </div>
  )
}

function SignInForm() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { run, busy, error } = useAction()

  // On success the SDK emits SIGNED_IN and App swaps this page for the signed-in one.
  function submit(e: FormEvent) {
    e.preventDefault()
    void run(() => must(lb.auth.signInWithPassword({ email: email.trim(), password })))
  }

  return (
    <>
      <form className="stack" onSubmit={submit}>
        <h1>Sign in</h1>
        <Field label="Email">
          <input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
        </Field>
        <ErrorNote message={error} />
        <button className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      {import.meta.env.DEV && (
        <div className="row">
          <span className="muted">Demo logins</span>
          {DEMO_LOGINS.map(d => (
            <button key={d.email} type="button" className="btn small" onClick={() => { setEmail(d.email); setPassword('school123') }}>
              {d.label}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function CreateAccountForm() {
  const [confirmEmail, setConfirmEmail] = useState('')
  const { run, busy, error } = useAction()

  function submit(e: FormEvent<HTMLFormElement>) {
    const { full_name, email } = formValues(e)
    const password = String(new FormData(e.currentTarget).get('password')) // not trimmed
    void run(async () => {
      const { session } = await must(lb.auth.signUp({ email, password, options: { data: { full_name } } }))
      // No session means the project requires email confirmation first.
      if (!session) setConfirmEmail(email)
    })
  }

  if (confirmEmail) {
    return (
      <>
        <h1>Confirm your email</h1>
        <p>We sent a link to {confirmEmail}. Open it to finish creating your account.</p>
      </>
    )
  }
  return (
    <form className="stack" onSubmit={submit}>
      <h1>Create an account</h1>
      <Field label="Full name"><input name="full_name" autoComplete="name" maxLength={120} required /></Field>
      <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
      <Field label="Password" hint="At least 6 characters">
        <input name="password" type="password" autoComplete="new-password" minLength={6} required />
      </Field>
      <ErrorNote message={error} />
      <button className="btn primary" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
    </form>
  )
}
