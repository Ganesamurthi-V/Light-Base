import { createClient } from '@lightbase/sdk'

const { VITE_LB_URL, VITE_LB_ANON_KEY, VITE_LB_PROJECT_ID } = import.meta.env

if (!VITE_LB_URL || !VITE_LB_ANON_KEY || !VITE_LB_PROJECT_ID) {
  throw new Error('Missing Lightbase settings. Run `npm run setup` to create .env.local.')
}

/** The one Lightbase client for the app: database, auth, storage and realtime. */
export const lb = createClient(VITE_LB_URL, VITE_LB_ANON_KEY, { projectId: VITE_LB_PROJECT_ID })

/** The SDK returns { data, error }. This throws the error so callers can use try/catch. */
export async function must<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data as NonNullable<T>
}

export const avatarUrl = (path: string | null) =>
  path ? lb.storage.from('avatars').getPublicUrl(path).data.publicUrl : null

/** Uploads a photo to the public bucket under a new name and returns its path. */
export async function uploadAvatar(file: File): Promise<string> {
  const path = `${crypto.randomUUID()}/${file.name.replace(/[^\w.-]+/g, '_')}`
  await must(lb.storage.from('avatars').upload(path, file))
  return path
}
