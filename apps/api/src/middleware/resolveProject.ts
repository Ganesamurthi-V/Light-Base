import type { Request, Response, NextFunction } from 'express'
import { queryOne } from '../database/pool.js'
import { NotFoundError } from '@supabase-lite/core'
import type { Project } from '@supabase-lite/core'

declare global {
  namespace Express {
    interface Request {
      project?: Project
    }
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Short-lived cache: every API request needs the project row
const cache = new Map<string, { project: Project; at: number }>()
const TTL_MS = 5_000

export function invalidateProjectCache(projectId: string): void {
  cache.delete(projectId)
}

export async function loadProject(projectId: string): Promise<Project | null> {
  if (!UUID_RE.test(projectId)) return null
  const hit = cache.get(projectId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.project
  const project = await queryOne<Project>('SELECT * FROM projects WHERE id = $1', [projectId])
  if (project) cache.set(projectId, { project, at: Date.now() })
  else cache.delete(projectId)
  return project
}

export async function resolveProject(req: Request, _res: Response, next: NextFunction): Promise<void> {
  if (req.project) return next()
  const project = await loadProject(req.params.projectId ?? '')
  if (!project) return next(new NotFoundError('Project'))
  req.project = project
  next()
}
