'use client'
import { create } from 'zustand'
import { platformAuth, TOKEN_KEY } from './api'
import type { PlatformUser } from './types'

interface AuthState {
  user: PlatformUser | null
  token: string | null
  loading: boolean
  loaded: boolean
  setAuth: (token: string, user: PlatformUser) => void
  logout: () => void
  loadFromStorage: () => Promise<void>
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  loading: true,
  loaded: false,

  setAuth: (token, user) => {
    localStorage.setItem(TOKEN_KEY, token)
    set({ token, user, loading: false, loaded: true })
  },

  logout: () => {
    localStorage.removeItem(TOKEN_KEY)
    set({ token: null, user: null, loading: false, loaded: true })
  },

  loadFromStorage: async () => {
    if (get().loaded) return
    const token = typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null
    if (!token) {
      set({ loading: false, loaded: true })
      return
    }
    try {
      const user = await platformAuth.me()
      set({ token, user, loading: false, loaded: true })
    } catch {
      localStorage.removeItem(TOKEN_KEY)
      set({ token: null, user: null, loading: false, loaded: true })
    }
  },
}))
