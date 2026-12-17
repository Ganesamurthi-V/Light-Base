import { useState } from 'react'
import { lb, must, uploadAvatar } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import { STUDENT_SELECT, type Class, type Student, type StudentStatus } from '../../lib/types'
import { Avatar, Badge, Empty, ErrorNote, Field, Modal, PageHeader, formValues, useAction } from '../../components/ui'
import { ApproveModal, DeleteButton, studentError } from './shared'

const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const PHOTO_MAX = 2 * 1024 * 1024

type OpenModal = { kind: 'add' | 'classes' } | { kind: 'edit' | 'approve' | 'delete'; student: Student }

export function Students() {
  const [search, setSearch] = useState('')
  const [classId, setClassId] = useState('')
  const [status, setStatus] = useState('')
  const [modal, setModal] = useState<OpenModal | null>(null)
  const { run, busy, error: actionError } = useAction()
  const close = () => setModal(null)

  const classes = useLiveQuery(() => must(lb.from<Class>('classes').select().order('name')), ['classes'])

  const students = useLiveQuery(() => {
    const query = lb.from<Student>('students').select(STUDENT_SELECT).order('full_name')
    if (classId) query.eq('class_id', classId)
    if (status) query.eq('status', status)
    if (search.trim()) {
      // Escape LIKE wildcards, then quote the value so commas and brackets are safe inside .or()
      const text = search.trim().replace(/[\\%_]/g, '\\$&').replace(/"/g, '\\"')
      query.or(`full_name.ilike."%${text}%",email.ilike."%${text}%",roll_no.ilike."%${text}%"`)
    }
    return must(query)
  }, ['students', 'classes'], [search, classId, status])

  const changeStatus = (student: Student, status: StudentStatus) =>
    run(() => must(lb.from<Student>('students').update({ status }).eq('id', student.id)))

  return (
    <>
      <PageHeader title="Students">
        <button className="btn" onClick={() => setModal({ kind: 'classes' })}>Manage classes</button>
        <button className="btn primary" onClick={() => setModal({ kind: 'add' })}>Add student</button>
      </PageHeader>

      <div className="row">
        <Field label="Search">
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, email or roll no" />
        </Field>
        <Field label="Class">
          <select value={classId} onChange={e => setClassId(e.target.value)}>
            <option value="">All classes</option>
            {classes.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </Field>
      </div>

      <ErrorNote message={actionError ?? students.error ?? classes.error} />
      {students.loading && <Empty>Loading students…</Empty>}
      {students.data?.length === 0 && (
        <Empty>{search || classId || status ? 'No students match these filters.' : 'No students yet. Add the first one.'}</Empty>
      )}

      {!!students.data?.length && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Roll no</th><th>Class</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {students.data.map(s => (
                <tr key={s.id}>
                  <td><div className="person"><Avatar student={s} /><div>{s.full_name}<small>{s.email}</small></div></div></td>
                  <td>{s.roll_no ?? '–'}</td>
                  <td>{s.class?.name ?? '–'}</td>
                  <td><Badge value={s.status} /></td>
                  <td>
                    {s.status === 'pending' && <button className="btn small primary" onClick={() => setModal({ kind: 'approve', student: s })}>Approve</button>}
                    {s.status === 'active' && <button className="btn small" disabled={busy} onClick={() => changeStatus(s, 'inactive')}>Deactivate</button>}
                    {s.status === 'inactive' && <button className="btn small" disabled={busy} onClick={() => changeStatus(s, 'active')}>Reactivate</button>}
                    {' '}<button className="btn small" onClick={() => setModal({ kind: 'edit', student: s })}>Edit</button>
                    {' '}<button className="btn small danger" onClick={() => setModal({ kind: 'delete', student: s })}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal?.kind === 'add' && <StudentForm classes={classes.data ?? []} onClose={close} />}
      {modal?.kind === 'edit' && <StudentForm student={modal.student} classes={classes.data ?? []} onClose={close} />}
      {modal?.kind === 'approve' && <ApproveModal student={modal.student} onClose={close} />}
      {modal?.kind === 'delete' && <DeleteStudent student={modal.student} onClose={close} />}
      {modal?.kind === 'classes' && <ManageClasses classes={classes.data ?? []} onClose={close} />}
    </>
  )
}

function StudentForm({ student, classes, onClose }: { student?: Student; classes: Class[]; onClose: () => void }) {
  const { run, busy, error } = useAction()

  async function save(v: Record<string, string>, photo: File) {
    if (!v.full_name) throw new Error('Enter a full name.')
    const values: Partial<Student> = {
      full_name: v.full_name,
      email: v.email.toLowerCase(),
      roll_no: v.roll_no || null,
      class_id: v.class_id || null,
      phone: v.phone || null,
    }
    if (photo.size > 0) {
      if (!PHOTO_TYPES.includes(photo.type)) throw new Error('The photo must be a PNG, JPEG or WebP image.')
      if (photo.size > PHOTO_MAX) throw new Error('The photo must be 2 MB or smaller.')
      values.avatar_path = await uploadAvatar(photo)
    }

    const { error } = student
      ? await lb.from<Student>('students').update(values).eq('id', student.id)
      : await lb.from<Student>('students').insert({ ...values, status: 'active' })
    if (error) {
      if (values.avatar_path) await lb.storage.from('avatars').remove([values.avatar_path])
      throw studentError(error)
    }
    onClose()
  }

  return (
    <Modal title={student ? `Edit ${student.full_name}` : 'Add student'} onClose={onClose}>
      <form className="stack" onSubmit={e => {
        const photo = new FormData(e.currentTarget).get('photo') as File
        const values = formValues(e)
        void run(() => save(values, photo))
      }}>
        <Field label="Full name"><input name="full_name" defaultValue={student?.full_name} maxLength={120} required /></Field>
        <Field label="Email"><input name="email" type="email" defaultValue={student?.email} required /></Field>
        <Field label="Roll number (optional)"><input name="roll_no" defaultValue={student?.roll_no ?? ''} /></Field>
        <Field label="Class (optional)">
          <select name="class_id" defaultValue={student?.class_id ?? ''}>
            <option value="">No class</option>
            {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Phone (optional)"><input name="phone" type="tel" defaultValue={student?.phone ?? ''} /></Field>
        <Field label="Photo (optional)" hint={`PNG, JPEG or WebP, up to 2 MB.${student?.avatar_path ? ' Leave empty to keep the current photo.' : ''}`}>
          <input name="photo" type="file" accept={PHOTO_TYPES.join()} />
        </Field>
        <ErrorNote message={error} />
        <div className="row"><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save student'}</button></div>
      </form>
    </Modal>
  )
}

function DeleteStudent({ student, onClose }: { student: Student; onClose: () => void }) {
  const { run, busy, error } = useAction()

  async function remove() {
    await must(lb.from('students').delete().eq('id', student.id))
    onClose()
  }

  return (
    <Modal title={`Delete ${student.full_name}?`} onClose={onClose}>
      <div className="stack">
        <p>This also deletes their attendance and marks. It cannot be undone. To keep the records, deactivate the student instead.</p>
        <ErrorNote message={error} />
        <div className="row">
          <button className="btn danger" disabled={busy} onClick={() => run(remove)}>{busy ? 'Deleting…' : 'Delete student'}</button>
        </div>
      </div>
    </Modal>
  )
}

function ManageClasses({ classes, onClose }: { classes: Class[]; onClose: () => void }) {
  const { run, busy, error } = useAction()

  async function add(name: string, form: HTMLFormElement) {
    if (!name) throw new Error('Enter a class name.')
    const { error } = await lb.from<Class>('classes').insert({ name })
    if (error) throw new Error(error.code === '23505' ? 'A class with that name already exists.' : error.message)
    form.reset()
  }

  return (
    <Modal title="Manage classes" onClose={onClose}>
      <div className="stack">
        <form className="stack" onSubmit={e => {
          const form = e.currentTarget
          const { name } = formValues(e)
          void run(() => add(name, form))
        }}>
          <Field label="New class"><input name="name" required /></Field>
          <div className="row"><button className="btn primary" disabled={busy}>Add class</button></div>
        </form>
        <ErrorNote message={error} />
        {classes.length === 0 && <Empty>No classes yet.</Empty>}
        <ul className="list">
          {classes.map(c => (
            <li key={c.id}>
              {c.name}
              <DeleteButton disabled={busy} onDelete={() => run(() => must(lb.from('classes').delete().eq('id', c.id)))} />
            </li>
          ))}
        </ul>
        <p className="muted">Deleting a class keeps its students, but leaves them without a class.</p>
      </div>
    </Modal>
  )
}
