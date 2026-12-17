import { useRef, useState, type FormEvent } from 'react'
import { Avatar, ErrorNote, Field, PageHeader, formValues, useAction } from '../../components/ui'
import { lb, must, uploadAvatar } from '../../lib/lightbase'
import type { Student } from '../../lib/types'

const MAX_PHOTO_BYTES = 2 * 1024 * 1024

export function Profile({ student }: { student: Student }) {
  const photo = useRef<HTMLInputElement>(null)
  const [saved, setSaved] = useState(false)
  const { run, busy, error } = useAction()

  async function submit(e: FormEvent<HTMLFormElement>) {
    const { phone } = formValues(e)
    const file = photo.current?.files?.[0]
    setSaved(false)
    const ok = await run(async () => {
      if (file && file.size > MAX_PHOTO_BYTES) throw new Error('Choose a photo smaller than 2 MB.')
      const new_avatar_path = file ? await uploadAvatar(file) : student.avatar_path
      // Students cannot update their row directly. This database function changes only these two columns.
      await must(lb.rpc('update_my_profile', { new_phone: phone || null, new_avatar_path }))
    })
    if (ok && photo.current) photo.current.value = ''
    setSaved(ok)
  }

  return (
    <>
      <PageHeader title="Profile" />
      <div className="grid-2">
        <form className="card stack" onSubmit={submit}>
          <Avatar student={student} size={88} />
          <Field label="Photo" hint="PNG, JPEG or WebP, up to 2 MB">
            <input ref={photo} type="file" accept="image/png,image/jpeg,image/webp" />
          </Field>
          <Field label="Phone"><input name="phone" type="tel" autoComplete="tel" defaultValue={student.phone ?? ''} /></Field>
          <ErrorNote message={error} />
          <div className="row">
            <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            <span className="muted" role="status">{saved && 'Saved'}</span>
          </div>
        </form>
        <section className="card stack">
          <h2>School record</h2>
          <Field label="Name"><input readOnly value={student.full_name} /></Field>
          <Field label="Email"><input readOnly value={student.email} /></Field>
          <Field label="Roll number"><input readOnly value={student.roll_no ?? 'Not assigned'} /></Field>
          <Field label="Class"><input readOnly value={student.class?.name ?? 'Not assigned'} /></Field>
          <p className="muted">Ask a teacher to correct these.</p>
        </section>
      </div>
    </>
  )
}
