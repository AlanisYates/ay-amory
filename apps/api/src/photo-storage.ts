import { promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export interface PhotoStorage {
  put(key: string, data: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array | null>
  delete(key: string): Promise<void>
}

const VALID_KEY_PATTERN = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/

export function validateStorageKey(key: string): string {
  if (!key || key.includes('..') || key.startsWith('/') || key.includes('\\') || !VALID_KEY_PATTERN.test(key)) {
    throw new Error(`Invalid photo storage key: ${key}`)
  }
  return key
}

export function generatePhotoKeys(userId: number, ext = 'webp'): { storageKey: string; thumbKey: string } {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'webp'
  const id = crypto.randomUUID()
  return {
    storageKey: `u${userId}/${id}.${safeExt}`,
    thumbKey: `u${userId}/${id}_thumb.${safeExt}`,
  }
}

export class LocalDiskPhotoStorage implements PhotoStorage {
  private readonly rootDir: string

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(rootDir || process.env.UPLOAD_DIR || './data/photos')
  }

  private resolveSafePath(key: string): string {
    const cleanKey = validateStorageKey(key)
    const fullPath = path.resolve(this.rootDir, cleanKey)
    const rel = path.relative(this.rootDir, fullPath)
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Storage key escapes root directory: ${key}`)
    }
    return fullPath
  }

  async put(key: string, data: Uint8Array, _contentType: string): Promise<void> {
    const targetPath = this.resolveSafePath(key)
    const dir = path.dirname(targetPath)
    await fs.mkdir(dir, { recursive: true })
    const tmpPath = `${targetPath}.tmp.${crypto.randomBytes(6).toString('hex')}`
    try {
      await fs.writeFile(tmpPath, data)
      await fs.rename(tmpPath, targetPath)
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {})
      throw err
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    const targetPath = this.resolveSafePath(key)
    try {
      const buf = await fs.readFile(targetPath)
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    } catch (err: any) {
      if (err?.code === 'ENOENT') return null
      throw err
    }
  }

  async delete(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key)
    try {
      await fs.unlink(targetPath)
    } catch (err: any) {
      if (err?.code === 'ENOENT') return
      throw err
    }
  }
}

let activeStorage: PhotoStorage = new LocalDiskPhotoStorage()

export function getPhotoStorage(): PhotoStorage {
  return activeStorage
}

export function setPhotoStorage(storage: PhotoStorage): void {
  activeStorage = storage
}
