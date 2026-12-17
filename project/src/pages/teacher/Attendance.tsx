import { useState } from 'react'
import { lb, must } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import type { Attendance as AttendanceRow, AttendanceStatus, Class, Student } from '../../lib/types'
import { Avatar, Empty, ErrorNote, Field, PageHeader, today, useAction } from '../../components/ui'

const STATUSES: AttendanceStatus[] = ['present', 'late', 'absent']

export function Attendance() {
  const [picked, setPicked] = useState('')
  const [date, setDate] = useState(today())
  const { data: classes, error, loading } = useLiveQuery(() => must(lb.from<Class>('classes').select().order('name')), ['classes'])

  const classId = classes?.find(c => c.id === picked)?.id ?? classes?.[0]?.id
  const dateOk = date !== '' && date <= today()

  return (
    <>
      <PageHeader title="Attendance" />
      <div className="row">
        <Field label="Class">
          <select value={classId ?? ''} onChange={e => setPicked(e.target.value)}>
            {classes?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Date"><input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
      </div>
      <ErrorNote message={error} />
      {loading && <Empty>Loading classes…</Empty>}
      {classes?.length === 0 && <Empty>No classes yet. Add one on the Students page, under Manage classes.</Empty>}
      {!dateOk && <Empty>Pick today or an earlier date.</Empty>}
      {classId && dateOk && <Sheet key={`${classId} ${date}`} classId={classId} date={date} />}
    </>
  )
}

/** One class on one day. Keyed by both, so it never shows rows from another sheet. */
function Sheet({ classId, date }: { classId: string; date: string }) {
  const { run, busy, error: saveError } = useAction()

  const { data, error, loading, reload } = useLiveQuery(async () => {
    const students = await must(lb.from<Student>('students').select().eq('class_id', classId).eq('status', 'active').order('full_name'))
    const rows = await must(lb.from<AttendanceRow>('attendance').select('student_id,status').eq('date', date).in('student_id', students.map(s => s.id)))
    return { students, marked: new Map(rows.map(r => [r.student_id, r.status])) }
  }, ['students', 'attendance'])

  const mark = (student_id: string, status: AttendanceStatus) => run(async () => {
    await must(lb.from<AttendanceRow>('attendance').upsert({ student_id, date, status }, { onConflict: 'student_id,date' }))
    await reload()
  })

  if (loading) return <Empty>Loading students…</Empty>
  if (!data) return <ErrorNote message={error} />
  if (data.students.length === 0) return <Empty>This class has no active students.</Empty>

  const { students, marked } = data
  const unmarked = students.filter(s => !marked.has(s.id))
  const count = (status: AttendanceStatus) => students.filter(s => marked.get(s.id) === status).length

  // ignoreDuplicates: if another teacher has just marked someone, their entry stays
  const markAllPresent = () => run(async () => {
    const rows = unmarked.map(s => ({ student_id: s.id, date, status: 'present' as const }))
    await must(lb.from<AttendanceRow>('attendance').upsert(rows, { onConflict: 'student_id,date', ignoreDuplicates: true }))
    await reload()
  })

  return (
    <>
      <div className="row">
        <button className="btn" disabled={busy || unmarked.length === 0} onClick={markAllPresent}>Mark all present</button>
        <span className="muted" role="status">
          {count('present')} present, {count('late')} late, {count('absent')} absent, {unmarked.length} not marked
        </span>
      </div>
      <ErrorNote message={saveError ?? error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Student</th><th>Roll no</th><th>Attendance</th></tr></thead>
          <tbody>
            {students.map(s => (
              <tr key={s.id}>
                <td><div className="person"><Avatar student={s} />{s.full_name}</div></td>
                <td>{s.roll_no ?? '–'}</td>
                <td>
                  <div className="segmented" role="group" aria-label={`Attendance for ${s.full_name}`}>
                    {STATUSES.map(status => {
                      const on = marked.get(s.id) === status
                      return (
                        <button key={status} type="button" className={on ? `${status} on` : status} aria-pressed={on}
                          onClick={() => { if (!on) void mark(s.id, status) }}>{status}</button>
                      )
                    })}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
