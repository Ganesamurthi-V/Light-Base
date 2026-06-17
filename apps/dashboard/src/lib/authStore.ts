'use client'
import { create } from 'zustand'
import { platformAuth, type PlatformUser } from './api'

interface AuthState {
  user: PlatformUser | null
  token: string | null
  loading: boolean
  setAuth: (token: string, user: PlatformUser) => void
  logout: () => void
  loadFromStorage: () => Promise<void>
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  loading: true,

  setAuth: (token, user) => {
    localStorage.setItem('sl_platform_token', token)
    set({ token, user, loading: false })
  },

  logout: () => {
    localStorage.removeItem('sl_platform_token')
    set({ token: null, user: null, loading: false })
  },

  loadFromStorage: async () => {
    const token = typeof window !== 'undefined'
      ? localStorage.getItem('sl_platform_token')
      : null

    if (!token) {
      set({ loading: false })
      return
    }

    try {
      const user = await platformAuth.me()
      set({ token, user, loading: false })
    } catch {
      localStorage.removeItem('sl_platform_token')
      set({ token: null, user: null, loading: false })
    }
  },
}))
