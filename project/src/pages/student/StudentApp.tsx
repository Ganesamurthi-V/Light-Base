import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import type { LBUser } from '@lightbase/sdk'
import { ErrorNote, Shell } from '../../components/ui'
import { lb, must } from '../../lib/lightbase'
import { useLiveConnection, useLiveQuery } from '../../lib/live'
import { STUDENT_SELECT, type Student } from '../../lib/types'
import { Apply } from '../Apply'
import { Announcements } from './Announcements'
import { Materials } from './Materials'
import { Overview } from './Overview'
import { Profile } from './Profile'

const NAV = [
  { to: '/', label: 'Overview' },
  { to: '/announcements', label: 'Announcements' },
  { to: '/materials', label: 'Materials' },
  { to: '/profile', label: 'Profile' },
]

export function StudentApp({ user }: { user: LBUser }) {
  const live = useLiveConnection()
  // Wrapped in an object because useLiveQuery reads null as "still loading".
  const { data, error, reload } = useLiveQuery(
    async (): Promise<{ student: Student | null }> => ({
      student: await must(lb.from<Student>('students').select(STUDENT_SELECT).eq('user_id', user.id).maybeSingle()),
    }),
    ['students', 'classes'],
  )

  if (!data) {
    if (!error) return <div className="center"><p className="muted">Loading…</p></div>
    return (
      <Notice title="Could not load your record">
        <ErrorNote message={error} />
        <button className="btn primary" onClick={reload}>Try again</button>
      </Notice>
    )
  }

  const { student } = data
  if (!student) return <Apply user={user} onApplied={reload} />

  // When a teacher changes the status, realtime reloads the row and the right screen opens.
  if (student.status === 'pending') {
    return (
      <Notice title="Waiting for approval">
        <p>
          A teacher needs to approve your request{student.class ? ` to join ${student.class.name}` : ''}.
          This page will open by itself when they do.
        </p>
      </Notice>
    )
  }
  if (student.status === 'inactive') {
    return (
      <Notice title="Your account is inactive">
        <p>Ask a teacher to make it active again. This page will open by itself when they do.</p>
      </Notice>
    )
  }

  return (
    <Shell nav={NAV} live={live}>
      <Routes>
        <Route path="/" element={<Overview student={student} />} />
        <Route path="/announcements" element={<Announcements />} />
        <Route path="/materials" element={<Materials />} />
        <Route path="/profile" element={<Profile student={student} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  )
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="center">
      <div className="card stack">
        <h1>{title}</h1>
        {children}
        <button className="btn" onClick={() => lb.auth.signOut()}>Sign out</button>
      </div>
    </div>
  )
}
