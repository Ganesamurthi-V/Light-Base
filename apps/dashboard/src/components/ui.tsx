'use client'
import { useState } from 'react'
import { AlertCircle, Check, Copy, Eye, EyeOff, Loader2 } from 'lucide-react'
import clsx from 'clsx'

/** Lightbase mark: a bar and a dot. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect x="7" y="4" width="8" height="24" rx="2" fill="rgb(var(--brand))" />
      <circle cx="22" cy="22" r="6" fill="rgb(var(--fg))" />
    </svg>
  )
}

/** Page heading. `index` is accepted for older call sites and ignored. */
export function PageHeader({
  title, description, actions,
}: { index?: string; title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 px-6 md:px-10 pt-8 pb-6 border-b border-line">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {description && <p className="mt-1.5 text-sm text-dim max-w-2xl">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </header>
  )
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={clsx('animate-spin', className)} aria-label="Loading" />
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-10 text-sm text-dim">
      <Spinner size={14} /> {label}…
    </div>
  )
}

export function EmptyState({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center gap-2 px-6 py-14">
      {icon && <div className="flex h-10 w-10 items-center justify-center rounded-md border border-line bg-surface-2 text-fg-light mb-1">{icon}</div>}
      <h3 className="text-base text-fg">{title}</h3>
      {children && <div className="text-sm text-dim max-w-md">{children}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  const msg = error instanceof Error ? error.message : String(error)
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2.5 text-sm text-[#ffd0d0]">
      <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger" />
      <span>{msg}</span>
    </div>
  )
}

/** `accent` is accepted for older call sites; all cards look the same. */
export function StatCard({ label, value, sub, icon }: { label: string; value: React.ReactNode; sub?: React.ReactNode; accent?: boolean; icon?: React.ReactNode }) {
  return (
    <div className="card p-5">
      <div className="flex items-center gap-2 text-sm text-fg-light">
        {icon && <span className="text-dim">{icon}</span>}{label}
      </div>
      <p className="mt-3 text-2xl text-fg tabular-nums">{value}</p>
      {sub && <p className="mt-1 text-xs text-dim">{sub}</p>}
    </div>
  )
}

export function useCopy(): [string | null, (text: string, id?: string) => void] {
  const [copied, setCopied] = useState<string | null>(null)
  return [copied, (text: string, id = 'default') => {
    navigator.clipboard?.writeText(text)
    setCopied(id)
    setTimeout(() => setCopied(null), 1500)
  }]
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, copy] = useCopy()
  return (
    <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => copy(value)} aria-label={label} title={label}>
      {copied ? <Check size={13} className="text-brand" /> : <Copy size={13} />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

export function CopyField({ value, secret, mono = true }: { value: string; secret?: boolean; mono?: boolean }) {
  const [shown, setShown] = useState(!secret)
  return (
    <div className="flex items-center gap-1 h-[34px] rounded-md border border-line-strong bg-surface-2 pl-3 pr-1">
      <div className={clsx('flex-1 min-w-0 text-xs text-fg-light truncate', mono && 'font-mono')}>
        {shown ? value : '•'.repeat(Math.min(48, value.length || 48))}
      </div>
      {secret && (
        <button type="button" className="btn-ghost btn-sm px-1.5" onClick={() => setShown(v => !v)} aria-label={shown ? 'Hide' : 'Reveal'}>
          {shown ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
      )}
      <CopyButton value={value} />
    </div>
  )
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 disabled:opacity-50',
        checked ? 'bg-brand-button border-brand/50' : 'bg-surface-3 border-line-strong',
      )}
    >
      <span className={clsx('absolute h-3.5 w-3.5 rounded-full bg-fg transition-transform duration-150 ease-out', checked ? 'translate-x-[18px]' : 'translate-x-[2px]')} />
    </button>
  )
}

/** Titled panel. `index` is accepted for older call sites and ignored. */
export function Section({ title, description, children, actions, className }: {
  index?: string; title: string; description?: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode; className?: string
}) {
  return (
    <section className={clsx('card overflow-hidden', className)}>
      <div className="flex items-start justify-between gap-4 px-5 py-3.5 border-b border-line">
        <div>
          <h2 className="text-sm text-fg">{title}</h2>
          {description && <p className="hint mt-0.5">{description}</p>}
        </div>
        {actions}
      </div>
      <div className="p-5">{children}</div>
    </section>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <p className="hint mt-1.5">{hint}</p>}
    </div>
  )
}
