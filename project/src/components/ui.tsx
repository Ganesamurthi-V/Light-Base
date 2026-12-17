import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { lb, avatarUrl } from '../lib/lightbase'
import { useAuth } from '../lib/auth'
import type { Student } from '../lib/types'

/** App frame: sidebar navigation, live indicator, sign out. */
export function Shell({ nav, live, children }: { nav: { to: string; label: string; badge?: number }[]; live: boolean; children: ReactNode }) {
  const { session, isTeacher } = useAuth()
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">Student Management</div>
        <nav>
          {nav.map(n => (
            <NavLink key={n.to} to={n.to} end>{n.label}{n.badge ? <span className="count">{n.badge}</span> : null}</NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className={live ? 'live on' : 'live'}>{live ? 'Live' : 'Connecting…'}</div>
          <div className="who">{session?.user.email}<span>{isTeacher ? 'Teacher' : 'Student'}</span></div>
          <button className="btn" onClick={() => lb.auth.signOut()}>Sign out</button>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  )
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return <header className="page-header"><h1>{title}</h1><div className="row">{children}</div></header>
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function ErrorNote({ message }: { message: string | null | undefined }) {
  return message ? <p className="error" role="alert">{message}</p> : null
}

export function Empty({ children }: { children: ReactNode }) { return <p className="empty">{children}</p> }

/** tone by value: active/present green, pending/late amber, inactive/absent red */
export function Badge({ value }: { value: string }) { return <span className={`badge ${value}`}>{value}</span> }

export function Avatar({ student, size = 36 }: { student: Pick<Student, 'full_name' | 'avatar_path'>; size?: number }) {
  const url = avatarUrl(student.avatar_path)
  const style = { width: size, height: size, fontSize: size * 0.38 }
  return url
    ? <img className="avatar" style={style} src={url} alt="" />
    : <span className="avatar" style={style} aria-hidden>{student.full_name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()}</span>
}

/** Native dialog. Render it conditionally: it opens on mount. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className="modal" onClose={onClose}>
      <header><h2>{title}</h2><button type="button" className="btn" onClick={onClose}>Close</button></header>
      {children}
    </dialog>
  )
}

/** Wraps an async action with busy and error state: const { run, busy, error } = useAction() */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError(null)
    try { await action(); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) }
  }
  return { run, busy, error }
}

/** Reads a submitted form as trimmed strings. */
export function formValues(e: FormEvent<HTMLFormElement>): Record<string, string> {
  e.preventDefault()
  const out: Record<string, string> = {}
  new FormData(e.currentTarget).forEach((v, k) => { if (typeof v === 'string') out[k] = v.trim() })
  return out
}

export const formatDate = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** Local date as YYYY-MM-DD */
export const today = () => new Date().toLocaleDateString('en-CA')

export const formatSize = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`)
