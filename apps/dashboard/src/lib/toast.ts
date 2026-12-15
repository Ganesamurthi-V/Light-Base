'use client'
import { create } from 'zustand'

export interface Toast { id: number; kind: 'success' | 'error' | 'info'; message: string }

interface ToastState {
  toasts: Toast[]
  push: (kind: Toast['kind'], message: string) => void
  dismiss: (id: number) => void
}

let nextId = 1

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (kind, message) => {
    const id = nextId++
    set({ toasts: [...get().toasts, { id, kind, message }] })
    setTimeout(() => get().dismiss(id), kind === 'error' ? 6000 : 3000)
  },
  dismiss: (id) => set({ toasts: get().toasts.filter(t => t.id !== id) }),
}))

export const toast = {
  success: (m: string) => useToasts.getState().push('success', m),
  error: (m: unknown) => useToasts.getState().push('error', m instanceof Error ? m.message : String(m)),
  info: (m: string) => useToasts.getState().push('info', m),
}
