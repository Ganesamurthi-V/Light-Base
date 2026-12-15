import { Router, raw } from 'express'
import type { Request, Response, NextFunction } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { v4 as uuidv4 } from 'uuid'
import { pool, queryRows, queryOne } from '../database/pool.js'
import { config } from '../config.js'
import { resolveProject } from '../middleware/resolveProject.js'
import { apiContext, requireRole } from '../middleware/apiContext.js'
import type { RequestContext } from '../middleware/apiContext.js'
import { signStorageToken, verifyStorageToken } from '../auth/tokens.js'
import { storage } from './drivers.js'
import {
  BadRequestError, ConflictError, ForbiddenError, NotFoundError, PayloadTooLargeError, UnauthorizedError,
} from '@supabase-lite/core'
import type { StorageBucket, StorageObject } from '@supabase-lite/core'

export const storageRouter = Router({ mergeParams: true })
storageRouter.use(resolveProject)

// ─── Access rules ─────────────────────────────────────────────────────────────
//  service_role   everything
//  authenticated  read any object in the project, upload new objects,
//                 overwrite/move/delete only objects they uploaded
//  anon           read objects in public buckets only
//  no key         /object/public/... (public buckets) and signed URLs only

function canRead(ctx: RequestContext, bucket: StorageBucket): boolean {
  return ctx.role === 'service_role' || ctx.role === 'authenticated' || bucket.public
}

function assertCanWrite(ctx: RequestContext, existing?: StorageObject | null): void {
  if (ctx.role === 'service_role') return
  if (ctx.role !== 'authenticated') throw new ForbiddenError('Uploads require a signed-in user or the service role key')
  if (existing && existing.owner_id !== ctx.userId) throw new ForbiddenError('You can only modify objects you uploaded')
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/

function objectPath(req: Request): string {
  const p = decodeURIComponent(String((req.params as Record<string, string>)[0] ?? '')).replace(/^\/+/, '')
  if (!p || p.length > 1024) throw new BadRequestError('Invalid object path')
  if (p.split('/').some(seg => seg === '' || seg === '.' || seg === '..')) {
    throw new BadRequestError('Object path must not contain empty, "." or ".." segments')
  }
  if (/[\u0000-\u001f]/.test(p)) throw new BadRequestError('Object path contains control characters')
  return p
}

async function getBucket(projectId: string, name: string): Promise<StorageBucket> {
  const bucket = await queryOne<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 AND name = $2',
    [projectId, name]
  )
  if (!bucket) throw new NotFoundError('Bucket')
  return bucket
}

async function getObject(bucketId: string, name: string): Promise<StorageObject | null> {
  return queryOne<StorageObject>('SELECT * FROM storage_objects WHERE bucket_id = $1 AND name = $2', [bucketId, name])
}

async function streamObject(req: Request, res: Response, obj: StorageObject, cache: string): Promise<void> {
  const stored = await storage.get(obj.storage_key)
  if (!stored) throw new NotFoundError('Object data')
  res.setHeader('Content-Type', obj.content_type)
  res.setHeader('Cache-Control', cache)
  res.setHeader('ETag', `"${obj.id}-${new Date(obj.updated_at).getTime()}"`)
  res.setHeader('Last-Modified', new Date(obj.updated_at).toUTCString())
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (stored.size !== undefined) res.setHeader('Content-Length', String(stored.size))
  const filename = obj.name.split('/').pop() ?? 'download'
  const download = req.query.download
  if (download !== undefined) {
    const name = typeof download === 'string' && download ? download : filename
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
  } else if (!/^(image|video|audio)\/|^text\/plain|^application\/pdf/.test(obj.content_type)) {
    // Never render potentially active content (HTML, SVG, JS) inline from the API origin
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
  }
  if (req.headers['if-none-match'] === res.getHeader('ETag')) {
    stored.stream.destroy()
    res.status(304).end()
    return
  }
  await new Promise<void>((resolve, reject) => {
    stored.stream.on('error', reject)
    res.on('finish', resolve)
    res.on('close', resolve)
    stored.stream.pipe(res)
  })
}

// ─── Unauthenticated routes (public buckets, signed URLs) ────────────────────

storageRouter.get('/object/public/:bucketName/*', async (req, res) => {
  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  if (!bucket.public) throw new NotFoundError('Object')
  const obj = await getObject(bucket.id, objectPath(req))
  if (!obj) throw new NotFoundError('Object')
  await streamObject(req, res, obj, 'public, max-age=3600')
})

storageRouter.get('/object/sign/:bucketName/*', async (req, res) => {
  const token = req.query.token
  if (typeof token !== 'string') throw new UnauthorizedError('Missing token')
  const path = objectPath(req)
  verifyStorageToken(token, req.project!.id, req.params.bucketName, path)
  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  const obj = await getObject(bucket.id, path)
  if (!obj) throw new NotFoundError('Object')
  await streamObject(req, res, obj, 'private, max-age=300')
})

// Everything else needs project credentials
storageRouter.use(apiContext)

// ─── Buckets ──────────────────────────────────────────────────────────────────

const RESERVED_BUCKETS = new Set(['public', 'sign', 'authenticated', 'info', 'move', 'list'])

const bucketBody = z.object({
  name: z.string()
    .regex(BUCKET_NAME_RE, 'Bucket names must be 2-63 chars: lowercase letters, numbers, ".", "_" or "-"')
    .refine(n => !RESERVED_BUCKETS.has(n), 'This bucket name is reserved'),
  public: z.boolean().optional(),
  file_size_limit: z.number().int().positive().nullable().optional(),
  allowed_mime_types: z.array(z.string().min(1).max(255)).nullable().optional(),
})

storageRouter.get('/buckets', async (req, res) => {
  const onlyPublic = req.ctx!.role === 'anon'
  const buckets = await queryRows<StorageBucket & { object_count: number; total_size: number }>(
    `SELECT b.*,
            (SELECT count(*)::int FROM storage_objects o WHERE o.bucket_id = b.id) AS object_count,
            (SELECT coalesce(sum(size), 0)::bigint FROM storage_objects o WHERE o.bucket_id = b.id) AS total_size
     FROM storage_buckets b
     WHERE b.project_id = $1 AND ($2::boolean = false OR b.public)
     ORDER BY b.created_at`,
    [req.project!.id, onlyPublic]
  )
  res.json(buckets)
})

storageRouter.get('/buckets/:bucketId', async (req, res) => {
  const bucket = await queryOne<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 AND (id::text = $2 OR name = $2)',
    [req.project!.id, req.params.bucketId]
  )
  if (!bucket || !canRead(req.ctx!, bucket)) throw new NotFoundError('Bucket')
  res.json(bucket)
})

storageRouter.post('/buckets', requireRole('service_role'), async (req, res) => {
  const body = bucketBody.parse(req.body)
  try {
    const result = await pool.query<StorageBucket>(
      `INSERT INTO storage_buckets (project_id, name, public, file_size_limit, allowed_mime_types)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.project!.id, body.name, body.public ?? false, body.file_size_limit ?? null, body.allowed_mime_types ?? null]
    )
    res.status(201).json(result.rows[0])
  } catch (err: any) {
    if (err?.code === '23505') throw new ConflictError('Bucket already exists')
    throw err
  }
})

storageRouter.put('/buckets/:bucketId', requireRole('service_role'), async (req, res) => {
  const body = bucketBody.omit({ name: true }).parse(req.body)
  const result = await pool.query<StorageBucket>(
    `UPDATE storage_buckets SET
       public = coalesce($3, public),
       file_size_limit = CASE WHEN $4::boolean THEN $5 ELSE file_size_limit END,
       allowed_mime_types = CASE WHEN $6::boolean THEN $7 ELSE allowed_mime_types END
     WHERE project_id = $1 AND (id::text = $2 OR name = $2) RETURNING *`,
    [
      req.project!.id, req.params.bucketId, body.public ?? null,
      body.file_size_limit !== undefined, body.file_size_limit ?? null,
      body.allowed_mime_types !== undefined, body.allowed_mime_types ?? null,
    ]
  )
  if (result.rows.length === 0) throw new NotFoundError('Bucket')
  res.json(result.rows[0])
})

async function emptyBucket(bucketId: string): Promise<number> {
  const objects = await queryRows<{ storage_key: string }>('SELECT storage_key FROM storage_objects WHERE bucket_id = $1', [bucketId])
  await storage.delete(objects.map(o => o.storage_key))
  await pool.query('DELETE FROM storage_objects WHERE bucket_id = $1', [bucketId])
  return objects.length
}

storageRouter.post('/buckets/:bucketId/empty', requireRole('service_role'), async (req, res) => {
  const bucket = await queryOne<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 AND (id::text = $2 OR name = $2)',
    [req.project!.id, req.params.bucketId]
  )
  if (!bucket) throw new NotFoundError('Bucket')
  const count = await emptyBucket(bucket.id)
  res.json({ message: 'Bucket emptied', count })
})

storageRouter.delete('/buckets/:bucketId', requireRole('service_role'), async (req, res) => {
  const bucket = await queryOne<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 AND (id::text = $2 OR name = $2)',
    [req.project!.id, req.params.bucketId]
  )
  if (!bucket) throw new NotFoundError('Bucket')
  await emptyBucket(bucket.id)
  await pool.query('DELETE FROM storage_buckets WHERE id = $1', [bucket.id])
  res.json({ message: 'Bucket deleted' })
})

// ─── Upload ───────────────────────────────────────────────────────────────────

const multipart = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.storageMaxFileSize, files: 1 } })
const rawBody = raw({ type: () => true, limit: config.storageMaxFileSize })

/** Accept multipart/form-data (field "file") or a raw request body */
function receiveFile(req: Request, res: Response, next: NextFunction) {
  if (req.is('multipart/form-data')) return multipart.single('file')(req, res, next)
  return rawBody(req, res, next)
}

function uploadedFile(req: Request): { buffer: Buffer; contentType: string } {
  if (req.file) {
    return { buffer: req.file.buffer, contentType: req.file.mimetype || 'application/octet-stream' }
  }
  if (Buffer.isBuffer(req.body) && req.body.length > 0) {
    const ct = (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0].trim()
    return { buffer: req.body, contentType: ct || 'application/octet-stream' }
  }
  throw new BadRequestError('No file uploaded. Send multipart/form-data with a "file" field, or the raw file as the request body.')
}

function mimeAllowed(allowed: string[] | null, ct: string): boolean {
  if (!allowed || allowed.length === 0) return true
  return allowed.some(a => a === ct || (a.endsWith('/*') && ct.startsWith(a.slice(0, -1))))
}

async function handleUpload(req: Request, res: Response, forceUpsert: boolean) {
  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  const path = objectPath(req)
  const { buffer, contentType: detected } = uploadedFile(req)
  const contentType = (req.headers['x-content-type'] as string | undefined) ?? detected
  const upsert = forceUpsert || String(req.headers['x-upsert'] ?? '').toLowerCase() === 'true'

  if (bucket.file_size_limit && buffer.length > bucket.file_size_limit) {
    throw new PayloadTooLargeError(`File exceeds the bucket limit of ${bucket.file_size_limit} bytes`)
  }
  if (!mimeAllowed(bucket.allowed_mime_types, contentType)) {
    throw new BadRequestError(`Content type ${contentType} is not allowed in this bucket`, 'INVALID_MIME_TYPE')
  }

  const existing = await getObject(bucket.id, path)
  if (existing && !upsert) throw new ConflictError('The object already exists. Set the x-upsert: true header to overwrite it.')
  assertCanWrite(req.ctx!, existing)

  const storageKey = `${req.project!.id}/${bucket.id}/${uuidv4()}`
  await storage.put(storageKey, buffer, contentType)

  const result = await pool.query<StorageObject>(
    `INSERT INTO storage_objects (bucket_id, project_id, name, content_type, size, storage_key, owner_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (bucket_id, name)
     DO UPDATE SET content_type = $4, size = $5, storage_key = $6, updated_at = now()
     RETURNING *`,
    [bucket.id, req.project!.id, path, contentType, buffer.length, storageKey, req.ctx!.userId]
  )
  if (existing) await storage.delete([existing.storage_key]).catch(() => {})

  res.status(existing ? 200 : 201).json({ ...result.rows[0], Key: `${bucket.name}/${path}` })
}


// ─── Signed URLs ──────────────────────────────────────────────────────────────

storageRouter.post('/object/sign/:bucketName/*', async (req, res) => {
  const { expiresIn } = z.object({ expiresIn: z.number().int().min(1).max(60 * 60 * 24 * 365) }).parse(req.body)
  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  if (!canRead(req.ctx!, bucket)) throw new NotFoundError('Object')
  const path = objectPath(req)
  if (!(await getObject(bucket.id, path))) throw new NotFoundError('Object')
  const token = signStorageToken(req.project!.id, bucket.name, path, expiresIn)
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const signedURL = `/v1/projects/${req.project!.id}/storage/object/sign/${bucket.name}/${encoded}?token=${token}`
  res.json({ signedURL, signedUrl: `${config.apiPublicUrl}${signedURL}`, expiresIn })
})

// ─── Download ─────────────────────────────────────────────────────────────────

async function handleDownload(req: Request, res: Response) {
  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  if (!canRead(req.ctx!, bucket)) throw new NotFoundError('Object')
  const obj = await getObject(bucket.id, objectPath(req))
  if (!obj) throw new NotFoundError('Object')
  await streamObject(req, res, obj, 'private, max-age=0')
}

storageRouter.get('/object/authenticated/:bucketName/*', handleDownload)
storageRouter.get('/object/info/:bucketName/*', async (req, res) => {
  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  if (!canRead(req.ctx!, bucket)) throw new NotFoundError('Object')
  const obj = await getObject(bucket.id, objectPath(req))
  if (!obj) throw new NotFoundError('Object')
  res.json(obj)
})
storageRouter.get('/object/:bucketName/*', handleDownload)

// ─── Move / delete ────────────────────────────────────────────────────────────

storageRouter.post('/object/move', async (req, res) => {
  const body = z.object({
    bucketId: z.string().min(1),
    sourceKey: z.string().min(1),
    destinationKey: z.string().min(1).max(1024),
  }).parse(req.body)
  if (body.destinationKey.split('/').some(s => s === '' || s === '.' || s === '..')) {
    throw new BadRequestError('Invalid destination key')
  }
  const bucket = await getBucket(req.project!.id, body.bucketId)
  const obj = await getObject(bucket.id, body.sourceKey)
  if (!obj) throw new NotFoundError('Object')
  assertCanWrite(req.ctx!, obj)
  if (await getObject(bucket.id, body.destinationKey)) throw new ConflictError('Destination already exists')
  await pool.query('UPDATE storage_objects SET name = $1 WHERE id = $2', [body.destinationKey, obj.id])
  res.json({ message: 'Successfully moved' })
})

// Upload routes come after /object/sign and /object/move so those are not captured
storageRouter.post('/object/:bucketName/*', receiveFile, (req, res) => handleUpload(req, res, false))
storageRouter.put('/object/:bucketName/*', receiveFile, (req, res) => handleUpload(req, res, true))

storageRouter.delete('/object/:bucketName', async (req, res) => {
  const { prefixes } = z.object({ prefixes: z.array(z.string().min(1)).min(1).max(1000) }).parse(req.body)
  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  const objects = await queryRows<StorageObject>(
    'SELECT * FROM storage_objects WHERE bucket_id = $1 AND name = ANY($2::text[])',
    [bucket.id, prefixes]
  )
  objects.forEach(o => assertCanWrite(req.ctx!, o))
  await storage.delete(objects.map(o => o.storage_key))
  await pool.query('DELETE FROM storage_objects WHERE id = ANY($1::uuid[])', [objects.map(o => o.id)])
  res.json(objects)
})

storageRouter.delete('/object/:bucketName/*', async (req, res) => {
  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  const obj = await getObject(bucket.id, objectPath(req))
  if (!obj) throw new NotFoundError('Object')
  assertCanWrite(req.ctx!, obj)
  await storage.delete([obj.storage_key])
  await pool.query('DELETE FROM storage_objects WHERE id = $1', [obj.id])
  res.json({ message: 'Object deleted' })
})

// ─── List (folder-aware) ──────────────────────────────────────────────────────

async function handleList(req: Request, res: Response, body: Record<string, unknown>) {
  const opts = z.object({
    prefix: z.string().optional().default(''),
    limit: z.coerce.number().int().min(1).max(1000).optional().default(100),
    offset: z.coerce.number().int().min(0).optional().default(0),
    search: z.string().optional(),
  }).parse(body)

  const bucket = await getBucket(req.project!.id, req.params.bucketName)
  if (!canRead(req.ctx!, bucket)) throw new NotFoundError('Bucket')

  const prefix = opts.prefix ? opts.prefix.replace(/\/*$/, '/') : ''
  const like = prefix.replace(/[\\%_]/g, m => `\\${m}`) + '%'

  // Immediate children: files directly under the prefix, plus first-level "folders"
  const folders = await queryRows<{ name: string }>(
    `SELECT DISTINCT split_part(substr(name, $3::int + 1), '/', 1) AS name
     FROM storage_objects
     WHERE bucket_id = $1 AND name LIKE $2 AND position('/' in substr(name, $3::int + 1)) > 0
     ORDER BY 1`,
    [bucket.id, like, prefix.length]
  )
  const search = opts.search ? `%${opts.search.replace(/[\\%_]/g, m => `\\${m}`)}%` : null
  const objects = await queryRows<StorageObject>(
    `SELECT * FROM storage_objects
     WHERE bucket_id = $1 AND name LIKE $2 AND position('/' in substr(name, $3::int + 1)) = 0
       AND ($4::text IS NULL OR name ILIKE $4)
     ORDER BY name LIMIT $5 OFFSET $6`,
    [bucket.id, like, prefix.length, search, opts.limit, opts.offset]
  )
  res.json({
    prefix,
    folders: folders.map(f => f.name).filter(n => !search || n.toLowerCase().includes(String(opts.search).toLowerCase())),
    objects,
  })
}

storageRouter.get('/list/:bucketName', (req, res) => handleList(req, res, req.query as Record<string, unknown>))
storageRouter.post('/list/:bucketName', (req, res) => handleList(req, res, req.body ?? {}))
