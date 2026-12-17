import { promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export interface DocumentStorage {
  put(key: string, data: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array | null>
  delete(key: string): Promise<void>
}

const VALID_KEY_PATTERN = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/

export function validateDocumentStorageKey(key: string): string {
  if (!key || key.includes('..') || key.startsWith('/') || key.includes('\\') || !VALID_KEY_PATTERN.test(key)) {
    throw new Error(`Invalid document storage key: ${key}`)
  }
  return key
}

export function generateDocumentKey(userId: number, ext = 'bin'): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin'
  const id = crypto.randomUUID()
  return `u${userId}/${id}.${safeExt}`
}

export class LocalDiskDocumentStorage implements DocumentStorage {
  private readonly rootDir: string

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(rootDir || process.env.DOCUMENT_UPLOAD_DIR || './data/documents')
  }

  private resolveSafePath(key: string): string {
    const cleanKey = validateDocumentStorageKey(key)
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

let activeStorage: DocumentStorage = new LocalDiskDocumentStorage()

export function getDocumentStorage(): DocumentStorage {
  return activeStorage
}

export function setDocumentStorage(storage: DocumentStorage): void {
  activeStorage = storage
}
