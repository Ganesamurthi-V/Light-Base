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
    <div className="fixed inset-0 z-50 flex items-start md:items-center justify-center p-4 bg-black/60 backdrop-blur-[1px] overflow-y-auto" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={e => e.stopPropagation()}
        className={clsx('w-full bg-surface border border-line-strong rounded-lg shadow-2xl shadow-black/50 my-8 overflow-hidden', {
          'max-w-md': size === 'sm', 'max-w-xl': size === 'md', 'max-w-3xl': size === 'lg', 'max-w-5xl': size === 'xl',
        })}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-line">
          <div>
            <h2 className="text-base text-fg">{title}</h2>
            {eyebrow && <p className="hint mt-0.5">{eyebrow.replace(/^\d+\.\s*/, '')}</p>}
          </div>
          <button data-close onClick={onClose} className="btn-ghost btn-sm px-1.5 -mr-1" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="px-5 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 px-5 py-3 border-t border-line bg-surface-2/50">{footer}</div>}
      </div>
    </div>
  )
}
