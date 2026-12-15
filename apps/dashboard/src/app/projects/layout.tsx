'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuthStore } from '@/lib/authStore'
import { Loading } from '@/components/ui'

/** Guards every /projects page: loads the session and redirects to /login if needed */
export default function ProjectsRootLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const { user, loading, loadFromStorage } = useAuthStore()

  useEffect(() => { loadFromStorage() }, [loadFromStorage])
  useEffect(() => {
    if (!loading && !user) router.replace('/login')
  }, [loading, user, router])

  if (loading || !user) return <div className="min-h-screen"><Loading label="Loading session" /></div>
  return <>{children}</>
}
