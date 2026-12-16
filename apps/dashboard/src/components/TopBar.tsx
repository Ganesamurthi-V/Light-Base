'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { BookOpen, KeyRound, LogOut, Menu } from 'lucide-react'
import { useAuthStore } from '@/lib/authStore'
import { Logo } from './ui'

/**
 * The bar across the top of every signed-in page:
 * logo / workspace / project on the left, docs and the account menu on the right.
 */
export function TopBar({ project, onMenu, onAccount }: {
  project?: { id: string; name: string } | null
  onMenu?: () => void
  onAccount?: () => void
}) {
  return (
    <header className="flex items-center h-12 shrink-0 px-3 gap-2 border-b border-line bg-surface">
      {onMenu && (
        <button className="btn-ghost btn-sm px-1.5 lg:hidden" onClick={onMenu} aria-label="Menu"><Menu size={16} /></button>
      )}
      <Link href="/projects" className="flex items-center px-1" aria-label="All projects"><Logo size={22} /></Link>
      <Slash />
      <Link href="/projects" className="text-sm text-fg-light hover:text-fg truncate">Lightbase</Link>
      <span className="badge-gray hidden sm:inline-flex">Self-hosted</span>
      {project && (
        <>
          <Slash />
          <Link href={`/projects/${project.id}`} className="text-sm text-fg hover:text-fg truncate max-w-[40vw]">{project.name}</Link>
        </>
      )}
      <div className="ml-auto flex items-center gap-1">
        {project && (
          <Link href={`/projects/${project.id}/docs`} className="btn-ghost btn-sm hidden sm:inline-flex"><BookOpen size={13} /> Docs</Link>
        )}
        <AccountMenu onAccount={onAccount} />
      </div>
    </header>
  )
}

function Slash() {
  return <span aria-hidden className="text-line-strong text-lg font-light select-none">/</span>
}

function AccountMenu({ onAccount }: { onAccount?: () => void }) {
  const { user, logout } = useAuthStore()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])

  if (!user) return null
  const initial = user.email.charAt(0).toUpperCase()

  return (
    <div className="relative" ref={ref}>
      <button
        className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-3 border border-line-strong text-xs text-fg hover:border-dim"
        onClick={() => setOpen(v => !v)} aria-haspopup="menu" aria-expanded={open} aria-label="Account menu"
      >{initial}</button>
      {open && (
        <div role="menu" className="absolute right-0 top-9 z-50 w-60 rounded-md border border-line-strong bg-surface-2 py-1 shadow-xl shadow-black/50">
          <div className="px-3 py-2 border-b border-line">
            <p className="text-sm text-fg truncate">{user.email}</p>
            <p className="text-xs text-dim">{user.role === 'admin' ? 'Administrator' : 'Member'}</p>
          </div>
          {onAccount && (
            <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-1.5 text-sm text-fg-light hover:bg-surface-3 hover:text-fg"
              onClick={() => { setOpen(false); onAccount() }}><KeyRound size={14} /> Account settings</button>
          )}
          <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-1.5 text-sm text-fg-light hover:bg-surface-3 hover:text-fg"
            onClick={async () => { setOpen(false); await logout(); router.push('/login') }}><LogOut size={14} /> Sign out</button>
        </div>
      )}
    </div>
  )
}
