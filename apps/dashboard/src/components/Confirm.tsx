'use client'
import { useState } from 'react'
import { create } from 'zustand'
import { Modal } from './Modal'

interface ConfirmOptions {
  title: string
  message?: React.ReactNode
  confirmText?: string
  danger?: boolean
  /** require typing this text to enable the confirm button */
  typeToConfirm?: string
}

interface ConfirmState {
  opts: ConfirmOptions | null
  resolve: ((v: boolean) => void) | null
  open: (o: ConfirmOptions) => Promise<boolean>
  close: (v: boolean) => void
}

const useConfirmStore = create<ConfirmState>((set, get) => ({
  opts: null,
  resolve: null,
  open: (opts) => new Promise<boolean>(resolve => set({ opts, resolve })),
  close: (v) => {
    get().resolve?.(v)
    set({ opts: null, resolve: null })
  },
}))

/** await confirm({ title: 'Delete?', danger: true }) */
export const confirm = (opts: ConfirmOptions) => useConfirmStore.getState().open(opts)

export function ConfirmHost() {
  const { opts, close } = useConfirmStore()
  const [typed, setTyped] = useState('')
  if (!opts) return null
  const blocked = !!opts.typeToConfirm && typed !== opts.typeToConfirm
  const done = (v: boolean) => { setTyped(''); close(v) }
  return (
    <Modal
      open
      size="sm"
      onClose={() => done(false)}
      eyebrow={opts.danger ? 'Irreversible action' : 'Confirm'}
      title={opts.title}
      footer={
        <>
          <button className="btn-secondary" onClick={() => done(false)}>Cancel</button>
          <button className={opts.danger ? 'btn-danger' : 'btn-primary'} disabled={blocked} onClick={() => done(true)}>
            {opts.confirmText ?? 'Confirm'}
          </button>
        </>
      }
    >
      {opts.message && <div className="text-sm leading-relaxed">{opts.message}</div>}
      {opts.typeToConfirm && (
        <div className="mt-4">
          <label className="label">Type <span className="code normal-case tracking-normal">{opts.typeToConfirm}</span> to confirm</label>
          <input className="input" value={typed} onChange={e => setTyped(e.target.value)} autoFocus />
        </div>
      )}
    </Modal>
  )
}
