import { useAuth } from './lib/auth'
import { SignIn } from './pages/SignIn'
import { StudentApp } from './pages/student/StudentApp'
import { TeacherApp } from './pages/teacher/TeacherApp'

export function App() {
  const { ready, session, isTeacher } = useAuth()

  if (!ready) return <div className="center"><p className="muted">Loading…</p></div>
  if (!session) return <SignIn />

  // The key gives each user a fresh app, so nothing carries over between accounts.
  const { user } = session
  return isTeacher ? <TeacherApp key={user.id} /> : <StudentApp key={user.id} user={user} />
}
