import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LocalDiskDocumentStorage, validateDocumentStorageKey, generateDocumentKey } from './document-storage'

describe('LocalDiskDocumentStorage', () => {
  let tmpDir: string
  let storage: LocalDiskDocumentStorage

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ay-armory-docs-test-'))
    storage = new LocalDiskDocumentStorage(tmpDir)
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('puts, gets, and deletes a document atomically', async () => {
    const data = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])
    await storage.put('u1/test.pdf', data, 'application/pdf')

    const readBack = await storage.get('u1/test.pdf')
    expect(readBack).not.toBeNull()
    expect(Array.from(readBack!)).toEqual(Array.from(data))

    await storage.delete('u1/test.pdf')
    expect(await storage.get('u1/test.pdf')).toBeNull()
  })

  it('returns null for missing keys and ignores delete on missing keys', async () => {
    expect(await storage.get('u1/does-not-exist.pdf')).toBeNull()
    await expect(storage.delete('u1/does-not-exist.pdf')).resolves.toBeUndefined()
  })

  it('rejects path traversal and invalid keys', async () => {
    const data = new Uint8Array([1, 2, 3])
    await expect(storage.put('../escape.pdf', data, 'application/pdf')).rejects.toThrow()
    await expect(storage.put('/abs/path.pdf', data, 'application/pdf')).rejects.toThrow()
    await expect(storage.put('u1/../../etc/passwd', data, 'application/pdf')).rejects.toThrow()
    await expect(storage.get('u1\\win.pdf')).rejects.toThrow()
    expect(() => validateDocumentStorageKey('')).toThrow()
  })

  it('generates scoped storage keys', () => {
    const key = generateDocumentKey(42, 'pdf')
    expect(key).toMatch(/^u42\/[0-9a-f-]+\.pdf$/)
  })
})
