import type { Fetch, LBError } from './types.js'
import { parseError, networkError, requestJson } from './fetch.js'

export interface Bucket {
  id: string
  name: string
  public: boolean
  file_size_limit: number | null
  allowed_mime_types: string[] | null
  created_at: string
  updated_at: string
}

export interface FileObject {
  id: string
  bucket_id: string
  name: string
  content_type: string
  size: number
  owner_id: string | null
  created_at: string
  updated_at: string
}

type Result<T> = { data: T | null; error: LBError | null }
type Body = Blob | ArrayBuffer | ArrayBufferView | string | FormData

const encodePath = (p: string) => p.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')

export class StorageFileApi {
  constructor(
    private readonly url: string,
    private readonly bucket: string,
    private readonly headers: () => Record<string, string>,
    private readonly fetchImpl: Fetch,
    private readonly apiUrl: string,
  ) {}

  private async send(method: 'POST' | 'PUT', path: string, file: Body, opts: { upsert?: boolean; contentType?: string } = {}): Promise<Result<FileObject & { Key: string }>> {
    const headers = this.headers()
    if (opts.upsert) headers['x-upsert'] = 'true'
    let body: BodyInit
    if (file instanceof FormData) {
      body = file
    } else {
      body = file as BodyInit
      headers['Content-Type'] = opts.contentType ?? (typeof Blob !== 'undefined' && file instanceof Blob && file.type ? file.type : 'application/octet-stream')
    }
    try {
      const res = await this.fetchImpl(`${this.url}/object/${this.bucket}/${encodePath(path)}`, { method, headers, body })
      if (!res.ok) return { data: null, error: await parseError(res) }
      return { data: await res.json(), error: null }
    } catch (e) {
      return { data: null, error: networkError(e) }
    }
  }

  upload(path: string, file: Body, opts?: { upsert?: boolean; contentType?: string }) {
    return this.send('POST', path, file, opts)
  }

  update(path: string, file: Body, opts?: { contentType?: string }) {
    return this.send('PUT', path, file, opts)
  }

  async download(path: string): Promise<Result<Blob>> {
    try {
      const res = await this.fetchImpl(`${this.url}/object/${this.bucket}/${encodePath(path)}`, { headers: this.headers() })
      if (!res.ok) return { data: null, error: await parseError(res) }
      return { data: await res.blob(), error: null }
    } catch (e) {
      return { data: null, error: networkError(e) }
    }
  }

  info(path: string) {
    return requestJson<FileObject>(this.fetchImpl, `${this.url}/object/info/${this.bucket}/${encodePath(path)}`, { headers: this.headers() })
  }

  async remove(paths: string[]): Promise<Result<FileObject[]>> {
    return requestJson<FileObject[]>(this.fetchImpl, `${this.url}/object/${this.bucket}`, {
      method: 'DELETE',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: paths }),
    })
  }

  list(prefix = '', opts: { limit?: number; offset?: number; search?: string } = {}) {
    return requestJson<{ prefix: string; folders: string[]; objects: FileObject[] }>(this.fetchImpl, `${this.url}/list/${this.bucket}`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, ...opts }),
    })
  }

  move(fromPath: string, toPath: string) {
    return requestJson<{ message: string }>(this.fetchImpl, `${this.url}/object/move`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucketId: this.bucket, sourceKey: fromPath, destinationKey: toPath }),
    })
  }

  async createSignedUrl(path: string, expiresIn: number): Promise<Result<{ signedUrl: string }>> {
    const { data, error } = await requestJson<{ signedURL: string }>(this.fetchImpl, `${this.url}/object/sign/${this.bucket}/${encodePath(path)}`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn }),
    })
    if (error || !data) return { data: null, error }
    return { data: { signedUrl: `${this.apiUrl}${data.signedURL}` }, error: null }
  }

  /** URL for objects in public buckets (no key required) */
  getPublicUrl(path: string): { data: { publicUrl: string } } {
    return { data: { publicUrl: `${this.url}/object/public/${this.bucket}/${encodePath(path)}` } }
  }
}

export class StorageClient {
  constructor(
    private readonly url: string,
    private readonly headers: () => Record<string, string>,
    private readonly fetchImpl: Fetch,
    private readonly apiUrl: string,
  ) {}

  from(bucket: string): StorageFileApi {
    return new StorageFileApi(this.url, bucket, this.headers, this.fetchImpl, this.apiUrl)
  }

  private json<T>(method: string, path: string, body?: unknown) {
    return requestJson<T>(this.fetchImpl, `${this.url}${path}`, {
      method,
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  listBuckets() { return this.json<Bucket[]>('GET', '/buckets') }
  getBucket(id: string) { return this.json<Bucket>('GET', `/buckets/${encodeURIComponent(id)}`) }
  createBucket(name: string, opts: { public?: boolean; fileSizeLimit?: number; allowedMimeTypes?: string[] } = {}) {
    return this.json<Bucket>('POST', '/buckets', {
      name, public: opts.public ?? false, file_size_limit: opts.fileSizeLimit, allowed_mime_types: opts.allowedMimeTypes,
    })
  }
  updateBucket(id: string, opts: { public?: boolean; fileSizeLimit?: number | null; allowedMimeTypes?: string[] | null }) {
    return this.json<Bucket>('PUT', `/buckets/${encodeURIComponent(id)}`, {
      public: opts.public, file_size_limit: opts.fileSizeLimit, allowed_mime_types: opts.allowedMimeTypes,
    })
  }
  emptyBucket(id: string) { return this.json<{ message: string }>('POST', `/buckets/${encodeURIComponent(id)}/empty`) }
  deleteBucket(id: string) { return this.json<{ message: string }>('DELETE', `/buckets/${encodeURIComponent(id)}`) }
}
