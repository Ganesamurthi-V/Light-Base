'use client'
import Link from 'next/link'
import { usePathname, useParams, useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import {
  Home, Table2, SquareTerminal, Users, Archive, ShieldCheck, Radio, List, FileText, Key, Settings, X,
  type LucideIcon,
} from 'lucide-react'
import { projectsApi, type Project } from '@/lib/api'
import { ProjectContext } from '@/components/ProjectContext'
import { TopBar } from '@/components/TopBar'
import { Loading } from '@/components/ui'

type NavItem = { label: string; icon: LucideIcon; href: string }

// Grouped like a product console: home, data, platform features, observability, configuration.
const GROUPS: NavItem[][] = [
  [{ label: 'Project overview', icon: Home, href: '' }],
  [
    { label: 'Table Editor', icon: Table2, href: 'database' },
    { label: 'SQL Editor', icon: SquareTerminal, href: 'editor' },
  ],
  [
    { label: 'Authentication', icon: Users, href: 'auth' },
    { label: 'Storage', icon: Archive, href: 'storage' },
    { label: 'Policies', icon: ShieldCheck, href: 'policies' },
    { label: 'Realtime', icon: Radio, href: 'realtime' },
  ],
  [
    { label: 'Logs', icon: List, href: 'logs' },
    { label: 'API Docs', icon: FileText, href: 'docs' },
  ],
]
const BOTTOM: NavItem[] = [
  { label: 'API Keys', icon: Key, href: 'api-keys' },
  { label: 'Project Settings', icon: Settings, href: 'settings' },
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
  const isActive = (href: string) => href ? pathname.startsWith(`${base}/${href}`) : pathname === base

  /** One navigation entry. In the collapsed rail only the icon shows; labels fade in on hover. */
  const item = ({ label, icon: Icon, href }: NavItem, expanded: boolean) => {
    const active = isActive(href)
    return (
      <Link
        key={href}
        href={href ? `${base}/${href}` : base}
        aria-current={active ? 'page' : undefined}
        aria-label={label}
        title={expanded ? undefined : label}
        className={clsx(
          'flex items-center gap-3 h-9 mx-2 px-[9px] rounded-md text-sm whitespace-nowrap transition-colors duration-150',
          active ? 'bg-surface-3 text-fg' : 'text-dim hover:text-fg hover:bg-surface-2',
        )}
      >
        <Icon size={18} strokeWidth={1.5} className="shrink-0" />
        <span className={clsx('transition-opacity duration-150', expanded ? 'opacity-100' : 'opacity-0 group-hover/rail:opacity-100')}>{label}</span>
      </Link>
    )
  }

  const navBody = (expanded: boolean) => (
    <>
      <nav className="flex-1 overflow-y-auto overflow-x-hidden py-2" aria-label="Project">
        {GROUPS.map((group, i) => (
          <div key={i} className={clsx('space-y-0.5', i > 0 && 'mt-2 pt-2 border-t border-line')}>
            {group.map(g => item(g, expanded))}
          </div>
        ))}
      </nav>
      <div className="py-2 border-t border-line space-y-0.5">
        {BOTTOM.map(g => item(g, expanded))}
      </div>
    </>
  )

  return (
    <ProjectContext.Provider value={{ project, reload }}>
      <div className="flex flex-col h-screen overflow-hidden">
        <TopBar project={project} onMenu={() => setMenuOpen(true)} />

        <div className="flex flex-1 min-h-0">
          {/* Desktop: a 56px icon rail that widens over the content on hover */}
          <aside className="hidden lg:block relative w-14 shrink-0">
            <div className="group/rail absolute inset-y-0 left-0 z-30 flex flex-col w-14 hover:w-52 bg-surface border-r border-line overflow-hidden transition-[width] duration-200 ease-out hover:shadow-2xl hover:shadow-black/60">
              {navBody(false)}
            </div>
          </aside>

          {/* Mobile drawer */}
          {menuOpen && (
            <div className="lg:hidden fixed inset-0 z-40 bg-black/60" onClick={() => setMenuOpen(false)}>
              <aside className="flex flex-col w-64 h-full bg-surface border-r border-line" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between h-12 px-4 border-b border-line">
                  <span className="text-sm text-fg truncate">{project?.name}</span>
                  <button className="btn-ghost btn-sm px-1.5" onClick={() => setMenuOpen(false)} aria-label="Close menu"><X size={16} /></button>
                </div>
                {navBody(true)}
              </aside>
            </div>
          )}

          <main className="flex-1 min-w-0 overflow-auto bg-canvas">
            {project ? children : <Loading label="Loading project" />}
          </main>
        </div>
      </div>
    </ProjectContext.Provider>
  )
}
