import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LocalDiskPhotoStorage, validateStorageKey, generatePhotoKeys } from './photo-storage'

describe('LocalDiskPhotoStorage', () => {
  let tmpDir: string
  let storage: LocalDiskPhotoStorage

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ay-armory-photos-test-'))
    storage = new LocalDiskPhotoStorage(tmpDir)
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('puts, gets, and deletes a photo atomically', async () => {
    const data = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4])
    await storage.put('u1/test.webp', data, 'image/webp')

    const readBack = await storage.get('u1/test.webp')
    expect(readBack).not.toBeNull()
    expect(Array.from(readBack!)).toEqual(Array.from(data))

    await storage.delete('u1/test.webp')
    expect(await storage.get('u1/test.webp')).toBeNull()
  })

  it('returns null for missing keys and ignores delete on missing keys', async () => {
    expect(await storage.get('u1/does-not-exist.webp')).toBeNull()
    await expect(storage.delete('u1/does-not-exist.webp')).resolves.toBeUndefined()
  })

  it('rejects path traversal and invalid keys', async () => {
    const data = new Uint8Array([1, 2, 3])
    await expect(storage.put('../escape.webp', data, 'image/webp')).rejects.toThrow()
    await expect(storage.put('/abs/path.webp', data, 'image/webp')).rejects.toThrow()
    await expect(storage.put('u1/../../etc/passwd', data, 'image/webp')).rejects.toThrow()
    await expect(storage.get('u1\\win.webp')).rejects.toThrow()
    expect(() => validateStorageKey('')).toThrow()
  })

  it('generates scoped storage and thumb keys', () => {
    const { storageKey, thumbKey } = generatePhotoKeys(42, 'webp')
    expect(storageKey).toMatch(/^u42\/[0-9a-f-]+\.webp$/)
    expect(thumbKey).toMatch(/^u42\/[0-9a-f-]+_thumb\.webp$/)
  })
})
