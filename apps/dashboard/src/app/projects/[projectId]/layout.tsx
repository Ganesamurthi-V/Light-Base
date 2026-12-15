'use client'
import Link from 'next/link'
import { usePathname, useParams, useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import {
  LayoutGrid, Table2, Code2, Users, HardDrive, ShieldCheck, Radio, ScrollText, BookOpen, Key, Settings,
  ChevronLeft, Menu, X,
} from 'lucide-react'
import { projectsApi, type Project } from '@/lib/api'
import { ProjectContext } from '@/components/ProjectContext'
import { Loading, Logo } from '@/components/ui'

const NAV = [
  { label: 'Overview',     icon: LayoutGrid,  href: '' },
  { label: 'Table Editor', icon: Table2,      href: 'database' },
  { label: 'SQL Editor',   icon: Code2,       href: 'editor' },
  { label: 'Auth',         icon: Users,       href: 'auth' },
  { label: 'Storage',      icon: HardDrive,   href: 'storage' },
  { label: 'Policies',     icon: ShieldCheck, href: 'policies' },
  { label: 'Realtime',     icon: Radio,       href: 'realtime' },
  { label: 'Logs',         icon: ScrollText,  href: 'logs' },
  { label: 'API Docs',     icon: BookOpen,    href: 'docs' },
  { label: 'API Keys',     icon: Key,         href: 'api-keys' },
  { label: 'Settings',     icon: Settings,    href: 'settings' },
]

export default function ProjectLayout({ children }: { children: React.ReactNode }) {
  const { projectId } = useParams<{ projectId: string }>()
  const pathname = usePathname()
  const router = useRouter()
  const [project, setProject] = useState<Project | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const reload = useCallback(async () => {
    try {
      setProject(await projectsApi.get(projectId))
    } catch {
      router.replace('/projects')
    }
  }, [projectId, router])

  useEffect(() => { reload() }, [reload])
  useEffect(() => { setMenuOpen(false) }, [pathname])

  const base = `/projects/${projectId}`

  const nav = (
    <nav className="flex-1 overflow-y-auto py-3" aria-label="Project">
      {NAV.map(({ label, icon: Icon, href }, i) => {
        const fullHref = href ? `${base}/${href}` : base
        const active = href ? pathname.startsWith(fullHref) : pathname === base
        return (
          <Link
            key={href}
            href={fullHref}
            aria-current={active ? 'page' : undefined}
            className={clsx(
              'group relative flex items-center gap-3 h-10 px-5 text-xs font-bold uppercase tracking-[0.08em] transition-colors duration-150',
              active ? 'bg-black text-white' : 'hover:bg-swiss-muted',
            )}
          >
            <span className={clsx('w-5 text-[10px] tabular-nums', active ? 'text-swiss-accent' : 'text-swiss-dim group-hover:text-swiss-accent')}>
              {String(i + 1).padStart(2, '0')}
            </span>
            <Icon size={14} strokeWidth={2.25} />
            {label}
            {active && <span className="absolute right-0 top-0 h-full w-1 bg-swiss-accent" />}
          </Link>
        )
      })}
    </nav>
  )

  const header = (
    <div className="p-5 border-b-4 border-black">
      <Link href="/projects" className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-label text-swiss-dim hover:text-swiss-accent mb-4">
        <ChevronLeft size={12} /> All projects
      </Link>
      <div className="flex items-center gap-3">
        <Logo size={24} />
        <div className="min-w-0">
          <p className="text-sm font-black uppercase tracking-tight truncate">{project?.name ?? '…'}</p>
          <p className="text-[10px] font-mono text-swiss-dim truncate">{projectId.slice(0, 8)}</p>
        </div>
      </div>
    </div>
  )

  return (
    <ProjectContext.Provider value={{ project, reload }}>
      <div className="flex h-screen overflow-hidden">
        {/* Desktop sidebar */}
        <aside className="hidden lg:flex w-[240px] shrink-0 flex-col border-r-4 border-black bg-white">
          {header}
          {nav}
          <div className="px-5 py-3 border-t-2 border-black text-[10px] font-mono text-swiss-dim truncate">{project?.db_schema}</div>
        </aside>

        {/* Mobile drawer */}
        {menuOpen && (
          <div className="lg:hidden fixed inset-0 z-40 bg-black/40" onClick={() => setMenuOpen(false)}>
            <aside className="flex flex-col w-[260px] h-full bg-white border-r-4 border-black" onClick={e => e.stopPropagation()}>
              {header}
              {nav}
            </aside>
          </div>
        )}

        <div className="flex-1 flex flex-col min-w-0">
          <div className="lg:hidden flex items-center justify-between h-14 px-4 border-b-4 border-black">
            <button className="btn-icon btn-secondary" onClick={() => setMenuOpen(v => !v)} aria-label="Menu">
              {menuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
            <span className="text-sm font-black uppercase tracking-tight truncate">{project?.name}</span>
            <Logo size={22} />
          </div>
          <main className="flex-1 overflow-auto">
            {project ? children : <Loading label="Loading project" />}
          </main>
        </div>
      </div>
    </ProjectContext.Provider>
  )
}
