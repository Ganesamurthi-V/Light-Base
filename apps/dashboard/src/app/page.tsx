'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { getToken } from '@/lib/api'
import { Loading } from '@/components/ui'

export default function RootPage() {
  const router = useRouter()
  useEffect(() => {
    router.replace(getToken() ? '/projects' : '/login')
  }, [router])
  return <Loading />
}
