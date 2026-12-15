'use client'
import { useState } from 'react'
import { Check, Copy, Eye, EyeOff, Loader2 } from 'lucide-react'
import clsx from 'clsx'

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" fill="#000" />
      <rect x="6" y="6" width="9" height="20" fill="#fff" />
      <circle cx="22" cy="21" r="5" fill="#FF3000" />
    </svg>
  )
}

export function PageHeader({
  index, title, description, actions,
}: { index?: string; title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 px-6 md:px-8 pt-8 pb-6 border-b-4 border-black swiss-grid-pattern">
      <div className="min-w-0">
        {index && <p className="eyebrow mb-2">{index}</p>}
        <h1 className="page-title">{title}</h1>
        {description && <p className="mt-3 text-sm text-swiss-dim max-w-2xl">{description}</p>}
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
    <div className="flex items-center gap-3 p-10 text-xs font-bold uppercase tracking-label text-swiss-dim">
      <Spinner /> {label}
    </div>
  )
}

export function EmptyState({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 p-10 swiss-diagonal">
      {icon && <div className="flex h-12 w-12 items-center justify-center border-2 border-black bg-white">{icon}</div>}
      <h3 className="text-lg font-black uppercase tracking-tight">{title}</h3>
      {children && <div className="text-sm text-swiss-dim max-w-md">{children}</div>}
      {action}
    </div>
  )
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  const msg = error instanceof Error ? error.message : String(error)
  return (
    <div role="alert" className="border-2 border-swiss-accent bg-white px-4 py-3 text-sm">
      <span className="font-bold uppercase text-[11px] tracking-label text-swiss-accent-dark mr-2">Error</span>{msg}
    </div>
  )
}

export function StatCard({ label, value, sub, accent }: { label: string; value: React.ReactNode; sub?: React.ReactNode; accent?: boolean }) {
  return (
    <div className={clsx('group p-5 border-2 border-black transition-colors duration-150', accent ? 'bg-black text-white hover:bg-swiss-accent' : 'bg-white hover:bg-swiss-muted')}>
      <p className={clsx('text-[10px] font-bold uppercase tracking-label', accent ? 'text-white/70' : 'text-swiss-dim')}>{label}</p>
      <p className="mt-2 text-4xl font-black tracking-tighter leading-none transition-transform duration-150 group-hover:scale-105 origin-left">{value}</p>
      {sub && <p className={clsx('mt-2 text-xs', accent ? 'text-white/70' : 'text-swiss-dim')}>{sub}</p>}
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
    <button type="button" className="btn-icon btn-secondary shrink-0" onClick={() => copy(value)} aria-label={label} title={label}>
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}

export function CopyField({ value, secret, mono = true }: { value: string; secret?: boolean; mono?: boolean }) {
  const [shown, setShown] = useState(!secret)
  return (
    <div className="flex items-stretch gap-2">
      <div className={clsx('flex-1 min-w-0 h-8 flex items-center border-2 border-black bg-swiss-muted px-3 text-xs truncate', mono && 'font-mono')}>
        {shown ? value : '•'.repeat(Math.min(48, value.length || 48))}
      </div>
      {secret && (
        <button type="button" className="btn-icon btn-secondary" onClick={() => setShown(v => !v)} aria-label={shown ? 'Hide' : 'Reveal'}>
          {shown ? <EyeOff size={14} /> : <Eye size={14} />}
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
        'relative inline-flex h-6 w-11 shrink-0 items-center border-2 border-black transition-colors duration-150 disabled:opacity-40',
        checked ? 'bg-black' : 'bg-white',
      )}
    >
      <span className={clsx('absolute h-3.5 w-3.5 transition-transform duration-150 ease-out', checked ? 'translate-x-[22px] bg-swiss-accent' : 'translate-x-[3px] bg-black')} />
    </button>
  )
}

export function Section({ index, title, description, children, actions, className }: {
  index?: string; title: string; description?: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode; className?: string
}) {
  return (
    <section className={clsx('card', className)}>
      <div className="flex items-start justify-between gap-4 px-5 py-4 border-b-2 border-black">
        <div>
          <h2 className="text-sm font-black uppercase tracking-[0.06em]">
            {index && <span className="text-swiss-accent mr-2">{index}</span>}{title}
          </h2>
          {description && <p className="hint mt-1">{description}</p>}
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
      {hint && <p className="hint mt-1">{hint}</p>}
    </div>
  )
}
