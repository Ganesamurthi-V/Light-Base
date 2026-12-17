import { Badge, Empty, ErrorNote, PageHeader, formatDate } from '../../components/ui'
import { lb, must } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import type { Attendance, Mark, Student } from '../../lib/types'

export function Overview({ student }: { student: Student }) {
  return (
    <>
      <PageHeader title="Overview">
        <span className="muted">{student.class?.name ?? 'No class'}{student.roll_no && `, roll no. ${student.roll_no}`}</span>
      </PageHeader>
      <AttendanceSection />
      <MarksSection />
    </>
  )
}

// Neither query filters by student: row level security only returns the signed-in student's rows.

function AttendanceSection() {
  const { data, error, loading } = useLiveQuery(
    () => must(lb.from<Attendance>('attendance').select().order('date', { ascending: false })),
    ['attendance'],
  )
  if (loading) return <p className="muted">Loading attendance…</p>
  if (!data) return <ErrorNote message={error} />

  const count = (status: string) => data.filter(a => a.status === status).length
  const attended = count('present') + count('late')
  return (
    <>
      <ErrorNote message={error} />
      <div className="stats">
        <div className="stat">
          <b>{data.length ? `${Math.round((attended / data.length) * 100)}%` : '–'}</b>
          <span>Attendance (late counts as attended)</span>
        </div>
        <div className="stat"><b>{count('present')}</b><span>Days present</span></div>
        <div className="stat"><b>{count('late')}</b><span>Days late</span></div>
        <div className="stat"><b>{count('absent')}</b><span>Days absent</span></div>
      </div>
      <section className="card">
        <h2>Recent attendance</h2>
        {data.length === 0 && <Empty>No attendance has been recorded yet.</Empty>}
        <ul className="list">
          {data.slice(0, 7).map(a => <li key={a.id}>{formatDate(a.date)}<Badge value={a.status} /></li>)}
        </ul>
      </section>
    </>
  )
}

const percent = (marks: Mark[]) =>
  `${Math.round((marks.reduce((n, m) => n + m.score, 0) / marks.reduce((n, m) => n + m.max_score, 0)) * 100)}%`

function MarksSection() {
  const { data, error, loading } = useLiveQuery(
    () => must(lb.from<Mark>('marks').select()
      .order('created_at', { ascending: false })
      .order('subject')),
    ['marks'],
  )
  if (loading) return <p className="muted">Loading marks…</p>
  if (!data) return <ErrorNote message={error} />

  const exams = [...new Set(data.map(m => m.exam))]
  return (
    <section className="stack">
      <h2>Marks</h2>
      <ErrorNote message={error} />
      {exams.length === 0 && <Empty>No marks have been entered yet.</Empty>}
      <div className="grid-2">
        {exams.map(exam => <ExamTable key={exam} exam={exam} marks={data.filter(m => m.exam === exam)} />)}
      </div>
    </section>
  )
}

function ExamTable({ exam, marks }: { exam: string; marks: Mark[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th>{exam}</th><th className="num">Score</th><th className="num">Percent</th></tr>
        </thead>
        <tbody>
          {marks.map(m => (
            <tr key={m.id}>
              <td>{m.subject}</td>
              <td className="num">{m.score} / {m.max_score}</td>
              <td className="num">{percent([m])}</td>
            </tr>
          ))}
          <tr>
            <td><strong>Overall</strong></td>
            <td />
            <td className="num"><strong>{percent(marks)}</strong></td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}
