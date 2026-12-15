'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuthStore } from '@/lib/authStore'
import { Loading } from '@/components/ui'

export default function RootPage() {
  const router = useRouter()
  const loadSession = useAuthStore(s => s.loadSession)
  useEffect(() => {
    loadSession().then(user => router.replace(user ? '/projects' : '/login'))
  }, [router, loadSession])
  return <Loading />
}
