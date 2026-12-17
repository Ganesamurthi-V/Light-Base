import type { FormEvent } from 'react'
import type { LBUser } from '@lightbase/sdk'
import { ErrorNote, Field, formValues, useAction } from '../components/ui'
import { lb, must } from '../lib/lightbase'
import { useLiveQuery } from '../lib/live'
import type { Class, Student } from '../lib/types'

/** Shown to a signed-in user who has no student record yet. */
export function Apply({ user, onApplied }: { user: LBUser; onApplied: () => Promise<void> }) {
  const classes = useLiveQuery(() => must(lb.from<Class>('classes').select().order('name')), ['classes'])
  const { run, busy, error } = useAction()

  function submit(e: FormEvent<HTMLFormElement>) {
    const { full_name, class_id, phone } = formValues(e)
    void run(async () => {
      // RLS only accepts a row for yourself, with your own email and status "pending" (the default).
      const { error } = await lb.from<Student>('students')
        .insert({ user_id: user.id, email: user.email, full_name, class_id, phone: phone || null })
      if (error?.code === '23505') throw new Error('The school already has a student record with this email. Ask a teacher for help.')
      if (error) throw new Error(error.message)
      await onApplied()
    })
  }

  return (
    <div className="center">
      <div className="card stack">
        <h1>Join a class</h1>
        <p className="muted">A teacher reviews your details before you get access.</p>
        <ErrorNote message={classes.error} />
        {classes.loading && <p className="muted">Loading classes…</p>}
        {classes.data?.length === 0 && <p className="empty">There are no classes yet. They will appear here when a teacher adds one.</p>}
        {classes.data && classes.data.length > 0 && (
          <form className="stack" onSubmit={submit}>
            <Field label="Full name">
              <input name="full_name" autoComplete="name" maxLength={120} required defaultValue={String(user.user_metadata.full_name ?? '')} />
            </Field>
            <Field label="Email"><input value={user.email} readOnly /></Field>
            <Field label="Class">
              <select name="class_id" required defaultValue="">
                <option value="" disabled>Choose a class</option>
                {classes.data.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Phone (optional)"><input name="phone" type="tel" autoComplete="tel" /></Field>
            <ErrorNote message={error} />
            <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send for approval'}</button>
          </form>
        )}
        <button className="btn" onClick={() => lb.auth.signOut()}>Sign out</button>
      </div>
    </div>
  )
}
