import { useState } from 'react'
import { lb, must } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import type { Class, Mark, Student } from '../../lib/types'
import { Empty, ErrorNote, Field, PageHeader, formValues, useAction } from '../../components/ui'

interface Exam { classId: string; subject: string; exam: string }

export function Marks() {
  const [open, setOpen] = useState<Exam | null>(null)
  const classes = useLiveQuery(() => must(lb.from<Class>('classes').select().order('name')), ['classes'])
  const used = useLiveQuery(() => must(lb.from<Mark>('marks').select('subject,exam')), ['marks'])
  const subjects = [...new Set(used.data?.map(m => m.subject))].sort()
  const exams = [...new Set(used.data?.map(m => m.exam))].sort()
  const className = classes.data?.find(c => c.id === open?.classId)?.name

  return (
    <>
      <PageHeader title="Marks" />
      {classes.loading && <Empty>Loading classes…</Empty>}
      {classes.data?.length === 0 && <Empty>No classes yet. Add one on the Students page, under Manage classes.</Empty>}
      {!!classes.data?.length && (
        <form className="card stack" onSubmit={e => {
          const { classId, subject, exam } = formValues(e)
          if (subject && exam) setOpen({ classId, subject, exam })
        }}>
          <div className="row">
            <Field label="Class">
              <select name="classId">{classes.data.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            </Field>
            <Field label="Subject"><input name="subject" list="subjects" required /></Field>
            <Field label="Exam"><input name="exam" list="exams" required /></Field>
          </div>
          <datalist id="subjects">{subjects.map(s => <option key={s} value={s} />)}</datalist>
          <datalist id="exams">{exams.map(x => <option key={x} value={x} />)}</datalist>
          <div className="row"><button className="btn primary">Open mark sheet</button></div>
        </form>
      )}
      <ErrorNote message={classes.error ?? used.error} />
      {open && <h2>{open.subject}, {open.exam}{className && `, ${className}`}</h2>}
      {open && <Sheet key={JSON.stringify(open)} {...open} />}
    </>
  )
}

function Sheet({ classId, subject, exam }: Exam) {
  // Only what the teacher has typed. Saved scores stay in `data`, so a live reload cannot overwrite typing.
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [typedMax, setTypedMax] = useState<string | null>(null)
  const { run, busy, error: saveError } = useAction()

  const { data, error, loading, reload } = useLiveQuery(async () => {
    const students = await must(lb.from<Student>('students').select().eq('class_id', classId).eq('status', 'active').order('full_name'))
    const marks = await must(lb.from<Mark>('marks').select().eq('subject', subject).eq('exam', exam).in('student_id', students.map(s => s.id)))
    return { students, saved: new Map(marks.map(m => [m.student_id, { score: Number(m.score), max: Number(m.max_score) }])) }
  }, ['students', 'marks'])

  if (loading) return <Empty>Loading students…</Empty>
  if (!data) return <ErrorNote message={error} />
  if (data.students.length === 0) return <Empty>This class has no active students.</Empty>

  const { students, saved } = data
  const max = typedMax ?? String([...saved.values()][0]?.max ?? 100)
  const scoreOf = (id: string) => typed[id] ?? String(saved.get(id)?.score ?? '')
  const isUnsaved = (id: string) => {
    const s = saved.get(id)
    return scoreOf(id) !== '' && (s?.score !== Number(scoreOf(id)) || s?.max !== Number(max))
  }
  const unsaved = students.filter(s => isUnsaved(s.id))

  const save = () => run(async () => {
    const rows = unsaved.map(s => ({ student_id: s.id, subject, exam, score: Number(scoreOf(s.id)), max_score: Number(max) }))
    await must(lb.from<Mark>('marks').upsert(rows, { onConflict: 'student_id,subject,exam' }))
    await reload()
    // Forget what was saved, but keep anything typed while the request was running
    setTyped(now => Object.fromEntries(Object.entries(now).filter(([id, v]) => v !== typed[id])))
    setTypedMax(now => (now === typedMax ? null : now))
  })

  function rowState(id: string) {
    if (isUnsaved(id)) return 'Not saved'
    const s = saved.get(id)
    if (!s) return 'No score'
    return scoreOf(id) === '' ? `Blank, so ${s.score} is kept` : 'Saved'
  }

  return (
    <>
      <div className="row">
        <Field label="Maximum score">
          <input form="marks" type="number" min="0.01" step="any" required value={max} onChange={e => setTypedMax(e.target.value)} />
        </Field>
      </div>
      {/* The browser checks every score against min and max before onSubmit runs */}
      <form id="marks" className="table-wrap" onSubmit={e => { e.preventDefault(); if (!busy && unsaved.length > 0) void save() }}>
        <table>
          <thead><tr><th>Student</th><th>Roll no</th><th>Score</th><th>State</th></tr></thead>
          <tbody>
            {students.map(s => (
              <tr key={s.id}>
                <td>{s.full_name}</td>
                <td>{s.roll_no ?? '–'}</td>
                <td>
                  <input type="number" min="0" max={max} step="any" aria-label={`Score for ${s.full_name}`}
                    value={scoreOf(s.id)} onChange={e => setTyped({ ...typed, [s.id]: e.target.value })} />
                </td>
                <td className="muted">{rowState(s.id)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </form>
      <ErrorNote message={saveError ?? error} />
      <div className="row">
        <button className="btn primary" form="marks" disabled={busy || unsaved.length === 0}>{busy ? 'Saving…' : 'Save scores'}</button>
        <span className="muted" role="status">
          {unsaved.length > 0 ? `${unsaved.length} not saved. Blank scores are skipped.` : 'Nothing to save.'}
        </span>
      </div>
    </>
  )
}
