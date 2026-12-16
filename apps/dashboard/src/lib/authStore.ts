'use client'
import { create } from 'zustand'
import { platformAuth } from './api'
import type { PlatformUser } from './types'

/*
 * The session itself lives in an HttpOnly cookie the browser sends with every
 * dashboard API call. This store only remembers who is signed in, which is
 * learned from /platform/auth/me.
 */
interface AuthState {
  user: PlatformUser | null
  loading: boolean
  loaded: boolean
  setUser: (user: PlatformUser) => void
  logout: (scope?: 'local' | 'global') => Promise<void>
  loadSession: (force?: boolean) => Promise<PlatformUser | null>
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  loading: true,
  loaded: false,

  setUser: (user) => set({ user, loading: false, loaded: true }),

  logout: async (scope = 'local') => {
    try { await platformAuth.logout(scope) } catch { /* the cookie is cleared server-side when possible */ }
    set({ user: null, loading: false, loaded: true })
  },

  loadSession: async (force = false) => {
    if (get().loaded && !force) return get().user
    try {
      const user = await platformAuth.me()
      set({ user, loading: false, loaded: true })
      return user
    } catch {
      set({ user: null, loading: false, loaded: true })
      return null
    }
  },
}))
