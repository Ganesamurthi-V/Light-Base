import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { LBSession } from '@lightbase/sdk'
import { lb } from './lightbase'

interface AuthState { ready: boolean; session: LBSession | null; isTeacher: boolean }
const Ctx = createContext<AuthState>({ ready: false, session: null, isTeacher: false })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [session, setSession] = useState<LBSession | null>(null)

  useEffect(() => {
    const { data } = lb.auth.onAuthStateChange((_event, s) => setSession(s))
    lb.auth.getSession().then(r => { setSession(r.data.session); setReady(true) })
    return () => data.subscription.unsubscribe()
  }, [])

  // Only decides which screens to show. The database enforces the role itself, through RLS.
  const isTeacher = session?.user.app_metadata.role === 'teacher'
  return <Ctx.Provider value={{ ready, session, isTeacher }}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)
