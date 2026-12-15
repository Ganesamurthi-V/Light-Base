import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, pbkdf2Sync, randomBytes } from 'crypto'
import { config } from '../config.js'

/*
 * Encryption for secrets stored in the platform database (project DB passwords).
 * AES-256-GCM; stored as  enc:v1:<iv>:<tag>:<ciphertext>  (base64url parts).
 * The key comes from ENCRYPTION_KEY, or is derived from JWT_SECRET when unset.
 */

const PREFIX = 'enc:v1:'
let cachedKey: Buffer | null = null

function key(): Buffer {
  if (!cachedKey) {
    const ikm = config.encryptionKey || config.jwtSecret
    cachedKey = Buffer.from(hkdfSync('sha256', ikm, 'lightbase', 'lightbase:secrets:v1', 32))
  }
  return cachedKey
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX)
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return PREFIX + [iv, tag, ct].map(b => b.toString('base64url')).join(':')
}

/** Decrypts a stored secret. Values written before encryption existed are returned as-is. */
export function decryptSecret(stored: string): string {
  if (!isEncrypted(stored)) return stored
  const [iv, tag, ct] = stored.slice(PREFIX.length).split(':').map(p => Buffer.from(p, 'base64url'))
  if (!iv || !tag || !ct) throw new Error('Malformed encrypted secret')
  const decipher = createDecipheriv('aes-256-gcm', key(), iv)
  decipher.setAuthTag(tag)
  try {
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('Cannot decrypt stored secret: ENCRYPTION_KEY (or JWT_SECRET) has changed')
  }
}

/**
 * A Postgres SCRAM-SHA-256 verifier for a password, so role passwords are never
 * sent to the server (or written to its statement log) in plain text.
 */
export function scramVerifier(password: string, iterations = 4096): string {
  const salt = randomBytes(16)
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256')
  const clientKey = createHmac('sha256', salted).update('Client Key').digest()
  const storedKey = createHash('sha256').update(clientKey).digest()
  const serverKey = createHmac('sha256', salted).update('Server Key').digest()
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`
}
