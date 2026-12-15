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
              'flex items-start gap-3 border-2 px-4 py-3 text-sm bg-white',
              t.kind === 'error' ? 'border-swiss-accent' : 'border-black',
            )}
          >
            <span className={clsx('mt-1 h-2.5 w-2.5 shrink-0', t.kind === 'error' ? 'bg-swiss-accent' : t.kind === 'success' ? 'bg-black' : 'border-2 border-black')} />
            <p className="flex-1 break-words">{t.message}</p>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="hover:text-swiss-accent"><X size={14} /></button>
          </div>
        ))}
      </div>
    </>
  )
}
