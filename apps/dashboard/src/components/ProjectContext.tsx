'use client'
import { createContext, useContext } from 'react'
import type { Project } from '@/lib/types'

export const ProjectContext = createContext<{ project: Project | null; reload: () => Promise<void> }>({
  project: null,
  reload: async () => {},
})

export function useProject() {
  return useContext(ProjectContext)
}
