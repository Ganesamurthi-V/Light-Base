import { useState } from 'react'
import type { LBError } from '@lightbase/sdk'
import { lb } from '../../lib/lightbase'
import type { Student } from '../../lib/types'
import { ErrorNote, Field, Modal, formValues, useAction } from '../../components/ui'

/** Runs a head-only count query and returns the number. */
export async function countRows(query: PromiseLike<{ count: number | null; error: LBError | null }>): Promise<number> {
  const { count, error } = await query
  if (error) throw new Error(error.message)
  return count ?? 0
}

/** Postgres reports a broken unique constraint as 23505, and the SDK passes the code on. */
export function studentError(error: LBError): Error {
  if (error.code !== '23505') return new Error(error.message)
  return new Error(error.message.includes('roll_no')
    ? 'Another student already has that roll number.'
    : 'A student with that email already exists.')
}

export function ApproveModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const { run, busy, error } = useAction()

  async function approve(roll_no: string) {
    if (!roll_no) throw new Error('Enter a roll number.')
    const { error } = await lb.from<Student>('students').update({ roll_no, status: 'active' }).eq('id', student.id)
    if (error) throw studentError(error)
    onClose()
  }

  return (
    <Modal title={`Approve ${student.full_name}`} onClose={onClose}>
      <form className="stack" onSubmit={e => { const { roll_no } = formValues(e); void run(() => approve(roll_no)) }}>
        <p>{student.email}, {student.class?.name ?? 'no class chosen'}</p>
        <Field label="Roll number" hint="Must be different for every student.">
          <input name="roll_no" defaultValue={student.roll_no ?? ''} required autoFocus />
        </Field>
        <ErrorNote message={error} />
        <div className="row"><button className="btn primary" disabled={busy}>{busy ? 'Approving…' : 'Approve student'}</button></div>
      </form>
    </Modal>
  )
}

/** Asks for a second click before deleting. */
export function DeleteButton({ onDelete, disabled }: { onDelete: () => void; disabled: boolean }) {
  const [sure, setSure] = useState(false)
  return (
    <button type="button" className="btn small danger" disabled={disabled} onBlur={() => setSure(false)}
      onClick={() => { setSure(!sure); if (sure) onDelete() }}>
      {sure ? 'Confirm delete' : 'Delete'}
    </button>
  )
}
