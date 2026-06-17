import { Router } from 'express'
import multer from 'multer'
import { v4 as uuidv4 } from 'uuid'
import { pool, queryRows, queryOne } from '../database/pool.js'
import { config } from '../config.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { resolveProject } from '../middleware/resolveProject.js'
import { NotFoundError, ConflictError, BadRequestError } from '@supabase-lite/core'
import type { StorageBucket, StorageObject } from '@supabase-lite/core'

// ─── MinIO client (using native fetch to avoid heavy SDK) ─────────────────────
// In production, swap this section for the official @aws-sdk/client-s3 or minio package
// For v1 we keep it dependency-light using pre-signed URLs via MinIO's S3-compatible API

async function putObject(key: string, buffer: Buffer, contentType: string): Promise<void> {
  const url = `${config.storageEndpoint}/${config.storageBucket}/${key}`
  // NOTE: In production use proper S3 signing. This is a simplified version for local MinIO.
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(buffer.length),
    },
    body: buffer,
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Storage PUT failed: ${res.status} ${text}`)
  }
}

async function deleteObject(key: string): Promise<void> {
  const url = `${config.storageEndpoint}/${config.storageBucket}/${key}`
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok && res.status !== 404) {
    throw new Error(`Storage DELETE failed: ${res.status}`)
  }
}

// ─── Router ───────────────────────────────────────────────────────────────────
export const storageRouter = Router({ mergeParams: true })
storageRouter.use(resolveProject)

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
})

// ─── Buckets ──────────────────────────────────────────────────────────────────
storageRouter.get('/buckets', requireAuth, async (req, res) => {
  const buckets = await queryRows<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 ORDER BY created_at',
    [req.params.projectId]
  )
  res.json(buckets)
})

storageRouter.post('/buckets', requireAuth, async (req, res) => {
  const { name, public: isPublic = false } = req.body
  if (!name) throw new BadRequestError('Bucket name required')

  const existing = await queryOne(
    'SELECT id FROM storage_buckets WHERE project_id = $1 AND name = $2',
    [req.params.projectId, name]
  )
  if (existing) throw new ConflictError('Bucket already exists')

  const result = await pool.query<StorageBucket>(
    `INSERT INTO storage_buckets (project_id, name, public) VALUES ($1, $2, $3) RETURNING *`,
    [req.params.projectId, name, isPublic]
  )
  res.status(201).json(result.rows[0])
})

storageRouter.delete('/buckets/:bucketId', requireAuth, async (req, res) => {
  const result = await pool.query(
    'DELETE FROM storage_buckets WHERE id = $1 AND project_id = $2',
    [req.params.bucketId, req.params.projectId]
  )
  if (result.rowCount === 0) throw new NotFoundError('Bucket')
  res.json({ message: 'Bucket deleted' })
})

// ─── Objects ──────────────────────────────────────────────────────────────────
storageRouter.get('/object/:bucketName/*', requireAuth, async (req, res) => {
  const path = (req.params as any)[0]
  const bucket = await queryOne<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 AND name = $2',
    [req.params.projectId, req.params.bucketName]
  )
  if (!bucket) throw new NotFoundError('Bucket')

  const obj = await queryOne<StorageObject>(
    'SELECT * FROM storage_objects WHERE bucket_id = $1 AND name = $2',
    [bucket.id, path]
  )
  if (!obj) throw new NotFoundError('Object')

  // Redirect to MinIO public URL
  const publicUrl = `${config.storagePublicUrl}/${config.storageBucket}/${obj.storage_key}`
  res.redirect(publicUrl)
})

storageRouter.post('/object/:bucketName/*', requireAuth, upload.single('file'), async (req, res) => {
  if (!req.file) throw new BadRequestError('No file uploaded')

  const path = (req.params as any)[0]
  const bucket = await queryOne<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 AND name = $2',
    [req.params.projectId, req.params.bucketName]
  )
  if (!bucket) throw new NotFoundError('Bucket')

  const storageKey = `${req.params.projectId}/${bucket.id}/${uuidv4()}`
  await putObject(storageKey, req.file.buffer, req.file.mimetype)

  const result = await pool.query<StorageObject>(
    `INSERT INTO storage_objects (bucket_id, project_id, name, content_type, size, storage_key)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (bucket_id, name)
     DO UPDATE SET content_type=$4, size=$5, storage_key=$6, updated_at=now()
     RETURNING *`,
    [bucket.id, req.params.projectId, path, req.file.mimetype, req.file.size, storageKey]
  )
  res.status(201).json(result.rows[0])
})

storageRouter.delete('/object/:bucketName/*', requireAuth, async (req, res) => {
  const path = (req.params as any)[0]
  const bucket = await queryOne<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 AND name = $2',
    [req.params.projectId, req.params.bucketName]
  )
  if (!bucket) throw new NotFoundError('Bucket')

  const obj = await queryOne<StorageObject>(
    'SELECT * FROM storage_objects WHERE bucket_id = $1 AND name = $2',
    [bucket.id, path]
  )
  if (!obj) throw new NotFoundError('Object')

  await deleteObject(obj.storage_key)
  await pool.query('DELETE FROM storage_objects WHERE id = $1', [obj.id])
  res.json({ message: 'Object deleted' })
})

storageRouter.get('/list/:bucketName', requireAuth, async (req, res) => {
  const bucket = await queryOne<StorageBucket>(
    'SELECT * FROM storage_buckets WHERE project_id = $1 AND name = $2',
    [req.params.projectId, req.params.bucketName]
  )
  if (!bucket) throw new NotFoundError('Bucket')

  const prefix = (req.query.prefix as string) ?? ''
  const objects = await queryRows<StorageObject>(
    `SELECT * FROM storage_objects WHERE bucket_id = $1 AND name LIKE $2 ORDER BY name`,
    [bucket.id, `${prefix}%`]
  )
  res.json(objects)
})
