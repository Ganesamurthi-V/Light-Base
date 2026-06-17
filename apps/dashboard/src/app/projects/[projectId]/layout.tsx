'use client'
import Link from 'next/link'
import { usePathname, useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { projectsApi, type Project } from '@/lib/api'
import { useAuthStore } from '@/lib/authStore'
import {
  Database, Code2, Users, HardDrive, Settings, Key,
  ChevronLeft, Zap
} from 'lucide-react'
import clsx from 'clsx'

const NAV = [
  { label: 'SQL Editor',   icon: Code2,     href: 'editor'   },
  { label: 'Database',     icon: Database,  href: 'database' },
  { label: 'Auth',         icon: Users,     href: 'auth'     },
  { label: 'Storage',      icon: HardDrive, href: 'storage'  },
  { label: 'API Keys',     icon: Key,       href: 'api-keys' },
  { label: 'Settings',     icon: Settings,  href: 'settings' },
]

export default function ProjectLayout({ children }: { children: React.ReactNode }) {
  const { projectId } = useParams<{ projectId: string }>()
  const pathname = usePathname()
  const router = useRouter()
  const { user, loadFromStorage } = useAuthStore()
  const [project, setProject] = useState<Project | null>(null)

  useEffect(() => { loadFromStorage() }, [])

  useEffect(() => {
    if (!user) return
    projectsApi.get(projectId).then(setProject).catch(() => router.push('/projects'))
  }, [user, projectId])

  return (
    <div className="flex h-screen overflow-hidden bg-neutral-950">
      {/* Sidebar */}
      <aside className="w-[220px] shrink-0 flex flex-col border-r border-neutral-800 bg-neutral-950">
        {/* Back to projects */}
        <div className="p-4 border-b border-neutral-800">
          <Link
            href="/projects"
            className="flex items-center gap-1.5 text-xs text-neutral-500 hover:text-neutral-300 transition-colors mb-3"
          >
            <ChevronLeft size={14} /> All projects
          </Link>
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded bg-brand-900/60 border border-brand-800 flex items-center justify-center">
              <Database size={14} className="text-brand-400" />
            </div>
            <span className="text-sm font-medium text-white truncate">
              {project?.name ?? '…'}
            </span>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 p-3 space-y-0.5">
          {NAV.map(({ label, icon: Icon, href }) => {
            const fullHref = `/projects/${projectId}/${href}`
            const active = pathname.startsWith(fullHref)
            return (
              <Link
                key={href}
                href={fullHref}
                className={clsx(
                  'flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors',
                  active
                    ? 'bg-brand-900/50 text-brand-300 font-medium'
                    : 'text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200'
                )}
              >
                <Icon size={15} />
                {label}
              </Link>
            )
          })}
        </nav>

        {/* Realtime indicator */}
        <div className="p-4 border-t border-neutral-800">
          <div className="flex items-center gap-2 text-xs text-neutral-500">
            <Zap size={12} className="text-brand-500" />
            Realtime active
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-auto">{children}</main>
    </div>
  )
}
