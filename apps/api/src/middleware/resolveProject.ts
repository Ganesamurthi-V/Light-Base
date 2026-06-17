import type { Request, Response, NextFunction } from 'express'
import { queryOne } from '../database/pool.js'
import { NotFoundError, UnauthorizedError } from '@supabase-lite/core'
import type { Project } from '@supabase-lite/core'

declare global {
  namespace Express {
    interface Request {
      project?: Project
    }
  }
}

export async function resolveProject(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const projectId = req.params.projectId
  if (!projectId) {
    next(new NotFoundError('Project'))
    return
  }

  const project = await queryOne<Project>(
    'SELECT * FROM projects WHERE id = $1',
    [projectId]
  )

  if (!project) {
    next(new NotFoundError('Project'))
    return
  }

  req.project = project
  next()
}
