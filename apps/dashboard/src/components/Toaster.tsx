'use client'
import { X } from 'lucide-react'
import clsx from 'clsx'
import { useToasts } from '@/lib/toast'
import { ConfirmHost } from './Confirm'

export function Toaster() {
  const { toasts, dismiss } = useToasts()
  return (
    <>
      <ConfirmHost />
      <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 w-[min(380px,calc(100vw-2rem))]" aria-live="polite">
        {toasts.map(t => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={clsx(
              'flex items-start gap-3 rounded-md border px-4 py-3 text-sm bg-surface-2 shadow-xl shadow-black/40',
              t.kind === 'error' ? 'border-danger/50' : 'border-line-strong',
            )}
          >
            <span className={clsx('mt-1.5 h-2 w-2 rounded-full shrink-0', t.kind === 'error' ? 'bg-danger' : t.kind === 'success' ? 'bg-brand' : 'bg-dim')} />
            <p className="flex-1 break-words">{t.message}</p>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="text-dim hover:text-fg"><X size={14} /></button>
          </div>
        ))}
      </div>
    </>
  )
}
