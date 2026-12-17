import { useState } from 'react'
import type { ChangePayload } from '@lightbase/sdk'
import { lb, must } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import { STUDENT_SELECT, type Student } from '../../lib/types'
import { Empty, ErrorNote, PageHeader, formatDate, today } from '../../components/ui'
import { ApproveModal, countRows } from './shared'

export function Overview({ activity }: { activity: ChangePayload[] }) {
  const [approving, setApproving] = useState<Student | null>(null)

  const stats = useLiveQuery(async () => {
    const students = () => lb.from('students').select('id', { count: 'exact', head: true })
    const attendance = () => lb.from('attendance').select('id', { count: 'exact', head: true }).eq('date', today())
    const [active, pending, present, absent] = await Promise.all([
      countRows(students().eq('status', 'active')),
      countRows(students().eq('status', 'pending')),
      countRows(attendance().in('status', ['present', 'late'])),
      countRows(attendance().eq('status', 'absent')),
    ])
    return { active, pending, present, absent }
  }, ['students', 'attendance'])

  const pending = useLiveQuery(
    () => must(lb.from<Student>('students').select(STUDENT_SELECT).eq('status', 'pending').order('created_at')),
    ['students'],
  )

  // Attendance and marks changes only carry a student id
  const names = useLiveQuery(async () => {
    const students = await must(lb.from<Student>('students').select('id,full_name'))
    return new Map(students.map(s => [s.id, s.full_name]))
  }, ['students'])

  return (
    <>
      <PageHeader title="Overview" />
      <ErrorNote message={stats.error ?? pending.error ?? names.error} />

      <div className="stats">
        <div className="stat"><b>{stats.data?.active ?? '–'}</b><span>Active students</span></div>
        <div className="stat"><b>{stats.data?.pending ?? '–'}</b><span>Waiting for approval</span></div>
        <div className="stat"><b>{stats.data?.present ?? '–'}</b><span>Present today, including late</span></div>
        <div className="stat"><b>{stats.data?.absent ?? '–'}</b><span>Absent today</span></div>
      </div>

      <div className="grid-2">
        <section className="card">
          <h2>Waiting for approval</h2>
          {pending.loading && <Empty>Loading applications…</Empty>}
          {pending.data?.length === 0 && <Empty>No applications are waiting.</Empty>}
          <ul className="list">
            {pending.data?.map(s => (
              <li key={s.id}>
                <div>{s.full_name}<div className="muted">{s.email}, {s.class?.name ?? 'no class chosen'}</div></div>
                <button className="btn small primary" onClick={() => setApproving(s)}>Approve</button>
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <h2>Live activity</h2>
          {activity.length === 0 && <Empty>Changes made by anyone appear here while this app is open.</Empty>}
          <ul className="list" aria-live="polite">
            {activity.map(change => (
              <li key={`${change.table}-${change.new.id ?? change.old.id}-${change.commit_timestamp}`}>
                <span>{describe(change, names.data)}</span>
                <span className="muted">{new Date(change.commit_timestamp).toLocaleTimeString()}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {approving && <ApproveModal student={approving} onClose={() => setApproving(null)} />}
    </>
  )
}

function describe(change: ChangePayload, names: Map<string, string> | null): string {
  const row = change.new as Record<string, any>
  const added = change.type === 'INSERT'

  // With row level security on, a delete only tells us the id of the row
  if (change.type === 'DELETE') {
    const what: Record<string, string> = {
      classes: 'A class', students: 'A student', attendance: 'An attendance record',
      marks: 'A mark', announcements: 'An announcement', materials: 'A material',
    }
    return `${what[change.table]} was deleted`
  }

  const student = names?.get(row.student_id) ?? 'A student'
  switch (change.table) {
    case 'students':
      if (added) return row.status === 'pending' ? `${row.full_name} applied to join` : `${row.full_name} was added`
      if (row.status !== change.old.status) {
        if (row.status === 'inactive') return `${row.full_name} was deactivated`
        return `${row.full_name} was ${change.old.status === 'pending' ? 'approved' : 'reactivated'}`
      }
      return `${row.full_name}'s details were updated`
    case 'attendance':
      return `${student} marked ${row.status}${row.date === today() ? '' : ` for ${formatDate(row.date)}`}`
    case 'marks':
      return `${student} scored ${row.score} out of ${row.max_score} in ${row.subject}, ${row.exam}`
    case 'announcements':
      return `Announcement ${added ? 'posted' : 'updated'}: ${row.title}`
    case 'materials':
      return `Material ${added ? 'uploaded' : 'updated'}: ${row.title}`
    default:
      return `Class ${added ? 'added' : 'updated'}: ${row.name}`
  }
}
