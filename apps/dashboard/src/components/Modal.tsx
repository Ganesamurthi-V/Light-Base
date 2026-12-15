'use client'
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import clsx from 'clsx'

export function Modal({
  open, onClose, title, eyebrow, children, footer, size = 'md',
}: {
  open: boolean
  onClose: () => void
  title: string
  eyebrow?: string
  children: React.ReactNode
  footer?: React.ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, select, button:not([data-close])')
    first?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-start md:items-center justify-center p-4 bg-black/40 overflow-y-auto" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={e => e.stopPropagation()}
        className={clsx('w-full bg-white border-4 border-black my-8', {
          'max-w-md': size === 'sm', 'max-w-xl': size === 'md', 'max-w-3xl': size === 'lg', 'max-w-5xl': size === 'xl',
        })}
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b-2 border-black swiss-dots">
          <div>
            {eyebrow && <p className="eyebrow mb-1">{eyebrow}</p>}
            <h2 className="text-xl font-black uppercase tracking-tight leading-tight">{title}</h2>
          </div>
          <button data-close onClick={onClose} className="btn-icon btn-ghost -mr-2" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="px-6 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 px-6 py-4 border-t-2 border-black bg-swiss-muted">{footer}</div>}
      </div>
    </div>
  )
}
