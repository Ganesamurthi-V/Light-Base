import { useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import type { ChangePayload } from '@lightbase/sdk'
import { lb } from '../../lib/lightbase'
import { useLive, useLiveConnection, useLiveQuery } from '../../lib/live'
import { Shell } from '../../components/ui'
import { Announcements } from './Announcements'
import { Attendance } from './Attendance'
import { Marks } from './Marks'
import { Materials } from './Materials'
import { Overview } from './Overview'
import { Students } from './Students'
import { countRows } from './shared'

export function TeacherApp() {
  const live = useLiveConnection()

  const { data: pending } = useLiveQuery(
    () => countRows(lb.from('students').select('id', { count: 'exact', head: true }).eq('status', 'pending')),
    ['students'],
  )

  // Kept here, not in Overview, so the list survives moving between pages
  const [activity, setActivity] = useState<ChangePayload[]>([])
  useLive(['classes', 'students', 'attendance', 'marks', 'announcements', 'materials'],
    change => setActivity(list => [change, ...list].slice(0, 10)))

  const nav = [
    { to: '/', label: 'Overview' },
    { to: '/students', label: 'Students', badge: pending ?? 0 },
    { to: '/attendance', label: 'Attendance' },
    { to: '/marks', label: 'Marks' },
    { to: '/announcements', label: 'Announcements' },
    { to: '/materials', label: 'Materials' },
  ]

  return (
    <Shell nav={nav} live={live}>
      <Routes>
        <Route path="/" element={<Overview activity={activity} />} />
        <Route path="/students" element={<Students />} />
        <Route path="/attendance" element={<Attendance />} />
        <Route path="/marks" element={<Marks />} />
        <Route path="/announcements" element={<Announcements />} />
        <Route path="/materials" element={<Materials />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  )
}
